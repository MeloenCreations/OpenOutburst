import { describe, expect, it } from 'vitest';
import {
  COLORS,
  COOP_BLEEDOUT_SEC,
  COOP_COMBO_DECAY_SEC,
  COOP_RESPAWN_HP_RATIO,
  COOP_REVIVE_DURATION_SEC,
  COOP_REVIVE_HP_RATIO,
  COOP_WAVE_BREATHER_SEC,
  DIFFICULTY_PRESETS,
  FIXED_DT,
  PLAYER_BASE_HP,
  PLAYER_BASE_SPEED,
  WORLD_SIZE,
  ZOMBIE_DEFS,
  type GeneratedMap,
  type MatchOverMessage,
  type SimEvent,
} from '@openoutburst/shared';
import { GameSimulation } from './GameSimulation.js';

function makeFlatMap(overrides: Partial<GeneratedMap> = {}): GeneratedMap {
  return {
    seed: 1,
    worldSize: WORLD_SIZE,
    obstacles: [],
    hazards: [],
    coopSpawnCenter: { x: 1500, y: 1500 },
    brSpawns: [
      { x: 400, y: 1500 },
      { x: 2600, y: 1500 },
      { x: 1500, y: 400 },
      { x: 1500, y: 2600 },
    ],
    ...overrides,
  };
}

describe('Zombie Archetypes & Co-op Mode', () => {
  it('runs Juggernaut Brute 0.8s line telegraph and high-speed charge with obstacle stop', () => {
    const map = makeFlatMap({
      obstacles: [
        { id: 1, kind: 'barricade', shape: 'rect', x: 1400, y: 1400, w: 40, h: 200 },
      ],
    });
    const sim = new GameSimulation({
      seed: 10,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: map,
    });
    sim.addPlayer('p1', 'Runner', 'pulse_ar');
    sim.setPlayerPosition('p1', 1500, 1500);

    // Brute within 340px triggers telegraph immediately
    const brute = sim.spawnZombie('brute', 1750, 1500);
    sim.step(FIXED_DT);

    expect(brute.state).toBe('telegraph');
    const telegraph = sim.getEvents().find((e) => e.kind === 'bossTelegraph');
    expect(telegraph).toBeDefined();
    expect(telegraph).toMatchObject({
      kind: 'bossTelegraph',
      shape: 'line',
      x: 1750,
      y: 1500,
      tx: 1370,
      ty: 1500,
      durationSec: 0.8,
    });

    // Remains stationary during 0.8s telegraph
    for (let i = 0; i < 20; i++) {
      sim.step(FIXED_DT);
    }
    expect(brute.state).toBe('telegraph');
    expect(brute.x).toBe(1750);
    expect(brute.y).toBe(1500);

    // Advances past 0.8s -> charges at 4.2x speed toward -X
    for (let i = 0; i < 6; i++) {
      sim.step(FIXED_DT);
    }
    expect(brute.state).toBe('charge');
    expect(brute.x).toBeLessThan(1740);

    // Step until obstacle hit / charge ends -> stops cleanly without tunneling past barricade (x=1440)
    for (let i = 0; i < 25; i++) {
      sim.step(FIXED_DT);
    }
    expect(brute.x).toBeGreaterThanOrEqual(1440 + brute.radius - 0.1);
    expect(brute.state).toBe('chase');
    expect(brute.attackCooldownSec).toBeGreaterThan(2.0);
  });

  it('fires Acid Spitter 3-way fan on Normal Wave 1 and 5-way fan on Hard and Wave 4+', () => {
    // Normal Wave 1 -> 3 projectiles
    const simNormal = new GameSimulation({
      seed: 20,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });
    simNormal.addPlayer('p1', 'Target', 'pulse_ar');
    simNormal.setPlayerPosition('p1', 1500, 1500);
    simNormal.spawnZombie('spitter', 1820, 1500, { attackCooldownSec: 0.02 });

    simNormal.step(FIXED_DT);
    const normalBullets = simNormal.getBullets().filter((b) => b.faction === 'zombie');
    expect(normalBullets).toHaveLength(3);
    expect(normalBullets[0]!.color).toBe(COLORS.zombieAcidLime);
    expect(normalBullets[0]!.damage).toBe(14);
    expect(Math.hypot(normalBullets[0]!.vx, normalBullets[0]!.vy)).toBeCloseTo(390, 1);

    // Hard Wave 1 -> 5 projectiles
    const simHard = new GameSimulation({
      seed: 21,
      mode: 'coop',
      difficulty: 'hard',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });
    simHard.addPlayer('p1', 'Target', 'pulse_ar');
    simHard.setPlayerPosition('p1', 1500, 1500);
    simHard.spawnZombie('spitter', 1820, 1500, { attackCooldownSec: 0.02 });

    simHard.step(FIXED_DT);
    const hardBullets = simHard.getBullets().filter((b) => b.faction === 'zombie');
    expect(hardBullets).toHaveLength(5);

    // Normal Wave 4 -> 5 projectiles
    const simWave4 = new GameSimulation({
      seed: 22,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      initialWave: 4,
      mapOverride: makeFlatMap(),
    });
    simWave4.addPlayer('p1', 'Target', 'pulse_ar');
    simWave4.setPlayerPosition('p1', 1500, 1500);
    simWave4.spawnZombie('spitter', 1820, 1500, { attackCooldownSec: 0.02 });

    simWave4.step(FIXED_DT);
    expect(simWave4.getBullets().filter((b) => b.faction === 'zombie')).toHaveLength(5);
  });

  it('detonates Bloater on death/proximity into 8-12 acid bullets and temporary toxic puddle', () => {
    // 1. Killed on Normal -> 8 bullets + explosion + 6s toxic puddle
    const sim = new GameSimulation({
      seed: 30,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });
    sim.addPlayer('p1', 'Sniper', 'rail_lance');
    sim.setPlayerPosition('p1', 1500, 1500);
    const bloater = sim.spawnZombie('bloater', 1700, 1500, { hpScale: 0.5 }); // ~48 HP, dies in 1 Rail Lance shot

    sim.queueInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });

    let explosionSeen = false;
    for (let i = 0; i < 8; i++) {
      sim.step(FIXED_DT);
      if (sim.getEvents().some((e) => e.kind === 'explosion' && e.radius === 75)) {
        explosionSeen = true;
      }
      if (sim.getZombies().length === 0) {
        break;
      }
    }

    expect(sim.getZombies()).toHaveLength(0);
    expect(explosionSeen).toBe(true);
    const bloaterBullets = sim.getBullets().filter((b) => b.faction === 'zombie');
    expect(bloaterBullets).toHaveLength(8);
    expect(bloaterBullets[0]!.color).toBe(COLORS.zombieAcidLime);
    expect(sim.getTempHazards()).toHaveLength(1);
    expect(sim.getTempHazards()[0]!.kind).toBe('toxic_puddle');
    expect(sim.getTempHazards()[0]!.r).toBe(70);

    // Puddle expires after 6.0s
    for (let i = 0; i < 185; i++) {
      sim.step(FIXED_DT);
    }
    expect(sim.getTempHazards()).toHaveLength(0);

    // 2. Nightmare proximity self-detonation -> 12 bullets
    const simNightmare = new GameSimulation({
      seed: 31,
      mode: 'coop',
      difficulty: 'nightmare',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });
    simNightmare.addPlayer('p1', 'Bait', 'pulse_ar');
    simNightmare.setPlayerPosition('p1', 1500, 1500);
    simNightmare.spawnZombie('bloater', 1520, 1500);
    // Dash perpendicularly so p1 stays within 48px detonation range while i-frames keep all 12 bullets alive
    simNightmare.queueInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: -1,
      aimAngle: -Math.PI / 2,
      firing: false,
      dashPressed: true,
    });
    simNightmare.step(FIXED_DT);

    expect(simNightmare.getZombies()).toHaveLength(0);
    expect(simNightmare.getBullets().filter((b) => b.faction === 'zombie')).toHaveLength(12);
    expect(simNightmare.getTempHazards()).toHaveLength(1);
  });

  it('telegraphs Mortar Husk 1.2s circle and deals 28 AoE damage unless dashed', () => {
    const sim = new GameSimulation({
      seed: 40,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });
    sim.addPlayer('p1', 'Victim', 'pulse_ar');
    sim.setPlayerPosition('p1', 1500, 1500);
    sim.spawnZombie('mortar_husk', 1920, 1500, { attackCooldownSec: 0.02 });

    sim.step(FIXED_DT);
    const telegraph = sim.getEvents().find((e) => e.kind === 'bossTelegraph');
    expect(telegraph).toMatchObject({
      kind: 'bossTelegraph',
      shape: 'circle',
      x: 1500,
      y: 1500,
      radius: 68,
      durationSec: 1.2,
    });
    expect(sim.getPendingMortars()).toHaveLength(1);

    // Not exploded yet at 1.0s
    for (let i = 0; i < 30; i++) {
      sim.step(FIXED_DT);
    }
    expect(sim.getPlayer('p1')!.hp).toBe(PLAYER_BASE_HP);

    // Explodes after 1.2s -> deals 28 damage
    let exploded = false;
    for (let i = 0; i < 10; i++) {
      sim.step(FIXED_DT);
      if (sim.getEvents().some((e) => e.kind === 'explosion' && e.color === COLORS.zombieNecroViolet)) {
        exploded = true;
      }
    }
    expect(exploded).toBe(true);
    expect(sim.getPlayer('p1')!.hp).toBe(PLAYER_BASE_HP - 28);

    // Dash i-frames avoid mortar impact damage
    const simDash = new GameSimulation({
      seed: 41,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });
    simDash.addPlayer('p1', 'Dodger', 'pulse_ar');
    simDash.setPlayerPosition('p1', 1500, 1500);
    simDash.spawnZombie('mortar_husk', 1920, 1500, { attackCooldownSec: 0.02 });
    simDash.step(FIXED_DT);

    for (let i = 0; i < 33; i++) {
      simDash.step(FIXED_DT);
    }
    simDash.queueInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: true,
    });
    for (let i = 0; i < 6; i++) {
      simDash.step(FIXED_DT);
    }
    expect(simDash.getPlayer('p1')!.hp).toBe(PLAYER_BASE_HP);
  });

  it('fires rotating Necro-Lich spiral bursts and summons 2 Shamblers every 9.0s (capped at 150)', () => {
    const sim = new GameSimulation({
      seed: 50,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });
    sim.addPlayer('p1', 'Target', 'pulse_ar');
    sim.setPlayerPosition('p1', 1500, 1500);
    const lich = sim.spawnZombie('necro_lich', 1860, 1500, {
      attackCooldownSec: 0.02,
      summonCooldownSec: 9.0,
      spiralAngle: 0,
    });

    // First spiral volley
    sim.step(FIXED_DT);
    const volley1 = sim.getBullets().filter((b) => b.faction === 'zombie');
    expect(volley1).toHaveLength(4);
    expect(volley1[0]!.color).toBe(COLORS.zombieNecroViolet);
    const angle1 = Math.atan2(volley1[0]!.vy, volley1[0]!.vx);
    expect(lich.spiralAngle).toBeGreaterThan(0);

    // Second spiral volley rotates further
    for (let i = 0; i < 48; i++) {
      sim.step(FIXED_DT);
    }
    const volley2 = sim.getBullets().filter((b) => b.faction === 'zombie');
    const newest = volley2[volley2.length - 4]!;
    const angle2 = Math.atan2(newest.vy, newest.vx);
    expect(angle2).not.toBeCloseTo(angle1, 2);

    // Advance past 9.0s total -> summons 2 Shamblers
    for (let i = 0; i < 230; i++) {
      sim.step(FIXED_DT);
    }
    const shamblers = sim.getZombies().filter((z) => z.archetype === 'shambler');
    expect(shamblers.length).toBeGreaterThanOrEqual(2);

    // Respects 150 active zombie cap when summoning
    while (sim.getZombies().length < 150) {
      sim.spawnZombie('shambler', 2200, 2200);
    }
    expect(sim.getZombies()).toHaveLength(150);
    lich.summonCooldownSec = 0.01;
    sim.step(FIXED_DT);
    expect(sim.getZombies()).toHaveLength(150);
  });

  it('supports Rail Lance piercing, Cryo-Plasma slow on zombies, and forgiving 12px player hitbox', () => {
    const sim = new GameSimulation({
      seed: 60,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });
    sim.addPlayer('rail', 'Rail', 'rail_lance');
    sim.addPlayer('cryo', 'Cryo', 'cryo_plasma');
    sim.setPlayerPosition('rail', 500, 1500);
    sim.setPlayerPosition('cryo', 500, 2200);

    const z1 = sim.spawnZombie('brute', 600, 1500, { attackCooldownSec: 99 });
    const z2 = sim.spawnZombie('brute', 670, 1500, { attackCooldownSec: 99 });
    const z3 = sim.spawnZombie('brute', 740, 1500, { attackCooldownSec: 99 });
    const sprinter = sim.spawnZombie('sprinter', 580, 2200);

    sim.queueInput('rail', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    sim.queueInput('cryo', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    sim.step(FIXED_DT);

    sim.queueInput('rail', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });
    sim.queueInput('cryo', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });

    for (let i = 0; i < 8; i++) {
      sim.step(FIXED_DT);
    }

    const bruteHp = ZOMBIE_DEFS.brute.maxHp;
    expect(z1.hp).toBe(bruteHp - 62);
    expect(z2.hp).toBe(bruteHp - 62);
    expect(z3.hp).toBe(bruteHp - 62);

    expect(sprinter.slowTimerSec).toBeGreaterThan(0);
    expect(sprinter.slowFactor).toBe(0.75);
    const snap = sim.buildSnapshot('rail');
    expect(snap.zombies.find((z) => z.id === sprinter.id)!.slowed).toBe(true);

    // Forgiving 12px hitbox check: Spitter bullet (radius 7) passing 21px off-center
    // overlaps 18px visual sprite (18+7=25 > 21) but misses 12px hitbox (12+7=19 < 21)!
    const simHitbox = new GameSimulation({
      seed: 61,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });
    simHitbox.addPlayer('p1', 'Weaver', 'pulse_ar');
    simHitbox.setPlayerPosition('p1', 1500, 1500);
    // Spitter at (1820, 1521) aiming slightly above/level; simpler: shoot straight along y=1521
    // Wait: let's test direct contact vs bullet: spawn spitter at (1820, 1521) -> center bullet aims at p1,
    // while outer fan bullets spread +-0.23 rad; at 320px distance an outer bullet misses.
    // Even better: check player position slightly offset after spitter fires horizontally when player steps aside 21px!
    simHitbox.spawnZombie('spitter', 1820, 1500, { attackCooldownSec: 0.01 });
    for (let i = 0; i < 5 && simHitbox.getBullets().length === 0; i++) {
      simHitbox.step(FIXED_DT);
    }
    const firedBullets = simHitbox.getBullets();
    expect(firedBullets.length).toBeGreaterThanOrEqual(3);
    // Find the horizontal center bullet (smallest |vy|) and place Weaver exactly 21px off its trajectory
    // (inside 18px visual radius + 7px bullet = 25px, outside 12px hitbox + 7px bullet = 19px)
    const centerBullet = [...firedBullets].sort((a, b) => Math.abs(a.vy) - Math.abs(b.vy))[0]!;
    simHitbox.setPlayerPosition('p1', 1500, centerBullet.y + 21);
    for (let i = 0; i < 28; i++) {
      simHitbox.step(FIXED_DT);
    }
    expect(simHitbox.getPlayer('p1')!.hp).toBe(PLAYER_BASE_HP);
  });

  it('handles Co-op downed crawl, 3.0s proximity revive, post-revive shield, bleed-out, and wave-clear respawn', () => {
    const sim = new GameSimulation({
      seed: 70,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });
    sim.addPlayer('p1', 'DownedOne', 'pulse_ar');
    sim.addPlayer('p2', 'Medic', 'pulse_ar');
    sim.setPlayerPosition('p1', 1500, 1500);
    sim.setPlayerPosition('p2', 2000, 1500);

    // Down p1 using a Mortar Husk impact (place Mortar Husk closer to p1 than p2 so it targets p1)
    sim.getPlayer('p1')!.hp = 20;
    sim.spawnZombie('mortar_husk', 1120, 1500, { attackCooldownSec: 0.01 });
    for (let i = 0; i < 45; i++) {
      sim.step(FIXED_DT);
      if (sim.getPlayer('p1')!.lifeState === 'downed') break;
    }

    const p1 = sim.getPlayer('p1')!;
    const p2 = sim.getPlayer('p2')!;
    expect(p1.lifeState).toBe('downed');
    expect(p1.hp).toBe(0);
    expect(p1.bleedoutRemainingSec).toBeCloseTo(COOP_BLEEDOUT_SEC, 0);

    // Downed player crawls at ~32% speed and cannot fire
    const beforeX = p1.x;
    sim.queueInput('p1', {
      seq: 1,
      moveX: -1,
      moveY: 0,
      aimAngle: Math.PI,
      firing: true,
      dashPressed: true,
    });
    sim.step(FIXED_DT);
    expect(beforeX - p1.x).toBeCloseTo(PLAYER_BASE_SPEED * 0.32 * FIXED_DT, 2);
    expect(sim.getBullets().filter((b) => b.ownerId === 'p1')).toHaveLength(0);

    // Snapshot exposes bleedout & reviveProgress for downed players
    const downedSnap = sim.buildSnapshot('p2').players.find((p) => p.id === 'p1')!;
    expect(downedSnap.bleedoutRemainingSec).toBeGreaterThan(0);
    expect(downedSnap.reviveProgress).toBeDefined();

    // Stop p1 crawling, move Medic within 75px, and hold for 3.0s -> revives p1 at 50% HP + 1.5s shield + 250 score
    sim.queueInput('p1', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: Math.PI,
      firing: false,
      dashPressed: false,
    });
    sim.setPlayerPosition('p2', p1.x + 50, p1.y);
    const scoreBeforeRevive = sim.getScoreState().teamScore;
    let reviveEvent: SimEvent | undefined;
    for (let i = 0; i < Math.ceil(COOP_REVIVE_DURATION_SEC / FIXED_DT) + 2; i++) {
      sim.step(FIXED_DT);
      const ev = sim.getEvents().find((e) => e.kind === 'revive');
      if (ev) {
        reviveEvent = ev;
        break;
      }
    }

    expect(reviveEvent).toEqual({
      kind: 'revive',
      revivedPlayerId: 'p1',
      reviverPlayerId: 'p2',
    });
    expect(p1.lifeState).toBe('alive');
    expect(p1.hp).toBe(Math.round(PLAYER_BASE_HP * COOP_REVIVE_HP_RATIO));
    expect(p1.invulnTimerSec).toBeGreaterThan(1.0);
    expect(p2.revives).toBe(1);
    expect(sim.getScoreState().teamScore).toBe(scoreBeforeRevive + 250);

    // Post-revive 1.5s shield blocks zombie contact damage
    sim.spawnZombie('shambler', p1.x, p1.y);
    sim.step(FIXED_DT);
    expect(p1.hp).toBe(Math.round(PLAYER_BASE_HP * COOP_REVIVE_HP_RATIO));

    // Wait out shield, down p1 again, and let 20s bleed-out expire -> spectating
    for (let i = 0; i < 60; i++) {
      sim.step(FIXED_DT);
    }
    sim.setPlayerPosition('p2', 2500, 2500);
    p1.hp = 5;
    for (let i = 0; i < 30; i++) {
      sim.step(FIXED_DT);
      if (p1.lifeState === 'downed') break;
    }
    expect(p1.lifeState).toBe('downed');

    for (let i = 0; i < Math.ceil(COOP_BLEEDOUT_SEC / FIXED_DT) + 5; i++) {
      // Keep Medic alive far away so Team Wipe does not end the match before p1 bleeds out
      p2.hp = PLAYER_BASE_HP;
      sim.step(FIXED_DT);
    }
    expect(p1.lifeState).toBe('spectating');
  });

  it('progresses Co-op waves, awards combo + wave/no-down bonuses, respawns spectators, and ends on Full Team Wipe', () => {
    const matchOverEvents: MatchOverMessage[] = [];
    const sim = new GameSimulation({
      seed: 80,
      mode: 'coop',
      difficulty: 'hard',
      autoWaves: true,
      mapOverride: makeFlatMap(),
      onMatchOver: (msg) => matchOverEvents.push(msg),
    });

    sim.addPlayer('p1', 'Alpha', 'rail_lance');
    sim.addPlayer('p2', 'Bravo', 'pulse_ar');
    sim.addLateJoinPlayer('p3', 'LateJoiner', 'cryo_plasma');
    expect(sim.getPlayer('p3')!.lifeState).toBe('spectating');

    // Step 1.5s so Wave 1 spawns initial zombies
    for (let i = 0; i < 45; i++) {
      sim.step(FIXED_DT);
    }
    expect(sim.getWaveState().wave).toBe(1);
    expect(sim.getZombies().length).toBeGreaterThan(0);

    // Kill zombies rapidly to build combo multiplier (> 1.0) and earn Hard 1.3x score
    let maxCombo = 1.0;
    for (let t = 0; t < 2000; t++) {
      // Keep shooters healthy so this phase specifically exercises wave clear & no-down bonus
      sim.getPlayer('p1')!.hp = PLAYER_BASE_HP;
      sim.getPlayer('p2')!.hp = PLAYER_BASE_HP;
      const zombies = sim.getZombies();
      if (zombies.length > 0) {
        const z = zombies[0]!;
        const offset1 = z.x > 350 ? -200 : 200;
        const offset2 = z.x > 350 ? -160 : 160;
        sim.setPlayerPosition('p1', z.x + offset1, z.y);
        sim.setPlayerPosition('p2', z.x + offset2, z.y);
        const aim1 = Math.atan2(z.y - sim.getPlayer('p1')!.y, z.x - sim.getPlayer('p1')!.x);
        const aim2 = Math.atan2(z.y - sim.getPlayer('p2')!.y, z.x - sim.getPlayer('p2')!.x);
        sim.queueInput('p1', {
          seq: t + 1,
          moveX: 0,
          moveY: 0,
          aimAngle: aim1,
          firing: true,
          dashPressed: false,
        });
        sim.queueInput('p2', {
          seq: t + 1,
          moveX: 0,
          moveY: 0,
          aimAngle: aim2,
          firing: true,
          dashPressed: false,
        });
      }
      sim.step(FIXED_DT);
      maxCombo = Math.max(maxCombo, sim.getScoreState().comboMultiplier);
      if (sim.getWaveState().inBreather) {
        break;
      }
    }

    expect(maxCombo).toBeGreaterThan(1.0);
    expect(sim.getWaveState().inBreather).toBe(true);
    expect(sim.getWaveState().breatherRemainingSec).toBeCloseTo(COOP_WAVE_BREATHER_SEC, 0);
    // Late joiner respawned at 75% HP on wave clear!
    const p3 = sim.getPlayer('p3')!;
    expect(p3.lifeState).toBe('alive');
    expect(p3.hp).toBe(Math.round(PLAYER_BASE_HP * COOP_RESPAWN_HP_RATIO));

    // Score includes wave clear (500) + no-down (500) scaled by Hard (1.3x) = at least 1300 + kill scores
    const hardMult = DIFFICULTY_PRESETS.hard.coopScoreMultiplier;
    expect(sim.getScoreState().teamScore).toBeGreaterThanOrEqual(Math.round(1000 * hardMult));
    expect(sim.getPlayer('p1')!.damageDealt).toBeGreaterThan(0);

    // Wait out 4.0s+ combo decay & 8s breather -> combo decays to 1.0 and Wave 2 begins
    for (let i = 0; i < Math.ceil((COOP_WAVE_BREATHER_SEC + COOP_COMBO_DECAY_SEC) / FIXED_DT); i++) {
      sim.step(FIXED_DT);
      if (sim.getWaveState().wave === 2) break;
    }
    expect(sim.getWaveState().wave).toBe(2);
    expect(sim.getScoreState().comboMultiplier).toBe(1.0);

    // Trigger Full Team Wipe: down all 3 players simultaneously
    for (const id of ['p1', 'p2', 'p3']) {
      const p = sim.getPlayer(id)!;
      p.hp = 1;
      p.invulnTimerSec = 0;
      sim.spawnZombie('shambler', p.x, p.y);
    }
    sim.step(FIXED_DT);

    expect(sim.isMatchOver()).toBe(true);
    expect(matchOverEvents).toHaveLength(1);
    const over = sim.getMatchOverMessage()!;
    expect(over.mode).toBe('coop');
    expect(over.victory).toBe(false);
    expect(over.summary.waveReached).toBe(2);
    expect(over.summary.difficulty).toBe('hard');
    expect(over.summary.teamScore).toBe(sim.getScoreState().teamScore);
    expect(over.summary.players).toHaveLength(3);
    expect(over.summary.players[0]!.zombieKills).toBeGreaterThanOrEqual(
      over.summary.players[1]!.zombieKills,
    );
  });
});
