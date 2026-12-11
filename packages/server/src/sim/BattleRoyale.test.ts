import { describe, expect, it } from 'vitest';
import {
  BR_MEDKIT_HEAL_RATIO,
  BR_PVP_GRACE_SEC,
  COLORS,
  FIXED_DT,
  PICKUP_COLLECT_RADIUS,
  PLAYER_BASE_HP,
  UPGRADE_DEFS,
  WORLD_SIZE,
  createPrng,
  dist,
  type GeneratedMap,
  type MatchOverMessage,
  type SimEvent,
  type UpgradeCard,
  type UpgradeOfferMessage,
} from '@openoutburst/shared';
import { GameSimulation } from './GameSimulation.js';
import {
  BR_STORM_PHASES,
  StormController,
  type StormPhaseSpec,
} from './StormController.js';
import { applyUpgradeCard } from './UpgradeSystem.js';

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

function makeUpgradeCard(id: UpgradeCard['id']): UpgradeCard {
  const def = UPGRADE_DEFS[id as keyof typeof UPGRADE_DEFS];
  return {
    id: def.id,
    category: def.category,
    rarity: def.rarity,
    title: def.title,
    description: def.description,
    statDelta: def.statDelta,
    icon: def.icon,
  };
}

describe('Battle Royale Mode (Milestone 4.1)', () => {
  it('blocks primary bullets, explosive splash, and all 4 sub-weapons during 20s PvP grace, then enables PvP', () => {
    const graceSim = new GameSimulation({
      seed: 4101,
      mode: 'br',
      difficulty: 'normal',
      autoWaves: false,
      supplyDropIntervalSec: 0,
      mapOverride: makeFlatMap(),
    });
    expect(graceSim.getGraceRemainingSec()).toBe(BR_PVP_GRACE_SEC);

    graceSim.addPlayer('p1', 'Attacker', 'rail_lance');
    graceSim.addPlayer('p2', 'Target', 'pulse_ar');
    const p1 = graceSim.getPlayer('p1')!;
    const p2 = graceSim.getPlayer('p2')!;
    applyUpgradeCard(p1, makeUpgradeCard('explosive_rounds'));
    applyUpgradeCard(p1, makeUpgradeCard('orbiting_sawblades'));
    applyUpgradeCard(p1, makeUpgradeCard('auto_turret_drone'));
    applyUpgradeCard(p1, makeUpgradeCard('pulse_nova'));
    applyUpgradeCard(p1, makeUpgradeCard('toxic_mortar_pod'));

    graceSim.setPlayerPosition('p1', 1500, 1500);
    graceSim.setPlayerPosition('p2', 1574, 1500); // within sawblade orbit (74px), pulse nova (145px), and splash (72px)
    const brute = graceSim.spawnZombie('brute', 1550, 1500, {
      hpScale: 5,
      attackCooldownSec: 99,
    });
    brute.speed = 0;

    for (let i = 0; i < 30; i++) {
      graceSim.queueInput('p1', {
        seq: i + 1,
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        firing: true,
        dashPressed: false,
      });
      graceSim.step(FIXED_DT);
    }

    expect(graceSim.getGraceRemainingSec()).toBeCloseTo(BR_PVP_GRACE_SEC - 1.0, 2);
    expect(brute.hp).toBeLessThan(brute.maxHp);
    expect(p2.hp).toBe(PLAYER_BASE_HP);

    // After grace expires, primary bullets, explosive splash, and sub-weapons damage enemy players
    const liveSim = new GameSimulation({
      seed: 4102,
      mode: 'br',
      difficulty: 'normal',
      pvpGraceSec: 0.1,
      autoWaves: false,
      supplyDropIntervalSec: 0,
      mapOverride: makeFlatMap(),
    });
    liveSim.addPlayer('shooter', 'Shooter', 'pulse_ar');
    liveSim.addPlayer('bystander', 'Bystander', 'pulse_ar');
    liveSim.addPlayer('sawTarget', 'SawTarget', 'pulse_ar');
    liveSim.addPlayer('droneTarget', 'DroneTarget', 'pulse_ar');
    liveSim.addPlayer('mortarTarget', 'MortarTarget', 'pulse_ar');

    const shooter = liveSim.getPlayer('shooter')!;
    applyUpgradeCard(shooter, makeUpgradeCard('explosive_rounds'));
    liveSim.setPlayerPosition('shooter', 500, 1500);
    liveSim.setPlayerPosition('bystander', 595, 1530);
    const zTarget = liveSim.spawnZombie('brute', 575, 1500, {
      hpScale: 5,
      attackCooldownSec: 99,
    });
    zTarget.speed = 0;

    // Position isolated sub-weapon duelists
    liveSim.setPlayerPosition('sawTarget', 2574, 500);
    liveSim.addPlayer('sawOwner', 'SawOwner', 'pulse_ar');
    applyUpgradeCard(liveSim.getPlayer('sawOwner')!, makeUpgradeCard('orbiting_sawblades'));
    liveSim.setPlayerPosition('sawOwner', 2500, 500);

    liveSim.setPlayerPosition('droneTarget', 2650, 1500);
    liveSim.addPlayer('droneOwner', 'DroneOwner', 'pulse_ar');
    applyUpgradeCard(liveSim.getPlayer('droneOwner')!, makeUpgradeCard('auto_turret_drone'));
    liveSim.setPlayerPosition('droneOwner', 2500, 1500);

    liveSim.setPlayerPosition('mortarTarget', 2500, 2550);
    liveSim.addPlayer('mortarOwner', 'MortarOwner', 'pulse_ar');
    applyUpgradeCard(liveSim.getPlayer('mortarOwner')!, makeUpgradeCard('toxic_mortar_pod'));
    liveSim.setPlayerPosition('mortarOwner', 2500, 2400);

    liveSim.addPlayer('novaOwner', 'NovaOwner', 'pulse_ar');
    liveSim.addPlayer('novaTarget', 'NovaTarget', 'pulse_ar');
    liveSim.setPlayerPosition('novaOwner', 500, 2500);
    liveSim.setPlayerPosition('novaTarget', 590, 2500);

    // Advance past 0.1s grace
    for (let i = 0; i < 4; i++) {
      liveSim.step(FIXED_DT);
    }
    expect(liveSim.getGraceRemainingSec()).toBe(0);

    // Grant pulse_nova once grace expires so its first pulse fires with PvP active
    applyUpgradeCard(liveSim.getPlayer('novaOwner')!, makeUpgradeCard('pulse_nova'));

    // Fire shooter into zombie to trigger explosive splash on bystander
    liveSim.queueInput('shooter', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    for (let i = 0; i < 30; i++) {
      liveSim.step(FIXED_DT);
      liveSim.queueInput('shooter', {
        seq: i + 2,
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        firing: false,
        dashPressed: false,
      });
    }

    expect(liveSim.getPlayer('bystander')!.hp).toBeLessThan(PLAYER_BASE_HP);
    expect(liveSim.getPlayer('sawTarget')!.hp).toBeLessThan(PLAYER_BASE_HP);
    expect(liveSim.getPlayer('droneTarget')!.hp).toBeLessThan(PLAYER_BASE_HP);
    expect(liveSim.getPlayer('novaTarget')!.hp).toBeLessThan(PLAYER_BASE_HP);
    expect(liveSim.getPlayer('mortarTarget')!.hp).toBeLessThan(PLAYER_BASE_HP);
  });

  it('steps 5-phase StormController deterministically, keeps nextCircle inside currentCircle, and applies storm DoT bypassing dash', () => {
    expect(BR_STORM_PHASES).toEqual([
      { phase: 1, waitSec: 25, shrinkSec: 35, targetRadius: 1150, dps: 5 },
      { phase: 2, waitSec: 20, shrinkSec: 35, targetRadius: 720, dps: 10 },
      { phase: 3, waitSec: 18, shrinkSec: 35, targetRadius: 380, dps: 18 },
      { phase: 4, waitSec: 15, shrinkSec: 32, targetRadius: 140, dps: 24 },
      { phase: 5, waitSec: 12, shrinkSec: 35, targetRadius: 0, dps: 30 },
    ]);

    const stormA = new StormController(WORLD_SIZE, createPrng(777));
    const stormB = new StormController(WORLD_SIZE, createPrng(777));
    expect(stormA.getFinalCenter()).toEqual(stormB.getFinalCenter());

    const finalCenter = stormA.getFinalCenter();
    expect(finalCenter.x).toBeGreaterThanOrEqual(WORLD_SIZE * 0.22);
    expect(finalCenter.x).toBeLessThanOrEqual(WORLD_SIZE * 0.78);
    expect(finalCenter.y).toBeGreaterThanOrEqual(WORLD_SIZE * 0.22);
    expect(finalCenter.y).toBeLessThanOrEqual(WORLD_SIZE * 0.78);

    const init = stormA.getState();
    expect(init.phase).toBe(1);
    expect(init.currentX).toBe(1500);
    expect(init.currentY).toBe(1500);
    expect(init.currentRadius).toBe(Math.round(WORLD_SIZE * 0.72));
    expect(init.shrinking).toBe(false);
    expect(init.dps).toBe(5);

    const observedDps: number[] = [init.dps];
    const observedRadii: number[] = [];

    for (const spec of BR_STORM_PHASES) {
      const cur = stormA.getCurrentCircle();
      const nxt = stormA.getNextCircle();
      expect(dist(cur.x, cur.y, nxt.x, nxt.y) + nxt.radius).toBeLessThanOrEqual(
        cur.radius + 1e-4,
      );

      // Step waitSec in FIXED_DT ticks
      let sawShrinkStart = false;
      const waitTicks = Math.round(spec.waitSec / FIXED_DT);
      for (let t = 0; t < waitTicks; t++) {
        const res = stormA.step(FIXED_DT);
        if (res.shrinkStarted) sawShrinkStart = true;
      }
      expect(sawShrinkStart).toBe(true);
      expect(stormA.isShrinking()).toBe(true);

      // Step shrinkSec in FIXED_DT ticks
      let sawPhaseChange = false;
      const shrinkTicks = Math.round(spec.shrinkSec / FIXED_DT);
      for (let t = 0; t < shrinkTicks; t++) {
        const res = stormA.step(FIXED_DT);
        if (res.phaseChanged) sawPhaseChange = true;
      }

      const afterShrink = stormA.getCurrentCircle();
      observedRadii.push(Math.round(afterShrink.radius));
      if (spec.phase < 5) {
        expect(sawPhaseChange).toBe(true);
        observedDps.push(stormA.getDps());
      } else {
        expect(stormA.isCompleted()).toBe(true);
        expect(stormA.getDps()).toBe(30);
      }
    }

    expect(observedDps).toEqual([5, 10, 18, 24, 30]);
    expect(observedRadii).toEqual([1150, 720, 380, 140, 0]);
    expect(stormA.isOutsideStorm(100, 100)).toBe(true);

    // Out-of-storm damage in GameSimulation: bypasses dash i-frames, emits 'burn', eliminates player
    const fastPhases: readonly StormPhaseSpec[] = [
      { phase: 1, waitSec: 0, shrinkSec: 0.2, targetRadius: 300, dps: 20 },
      { phase: 2, waitSec: 10, shrinkSec: 10, targetRadius: 0, dps: 30 },
    ];
    const sim = new GameSimulation({
      seed: 4103,
      mode: 'br',
      difficulty: 'normal',
      autoWaves: false,
      supplyDropIntervalSec: 0,
      stormPhases: fastPhases,
      mapOverride: makeFlatMap(),
    });
    sim.addPlayer('runner', 'StormVictim', 'pulse_ar');
    sim.addPlayer('safe', 'SafePlayer', 'pulse_ar');
    sim.setPlayerPosition('runner', 2600, 1500);
    sim.setPlayerPosition('safe', 1500, 1500);
    const runner = sim.getPlayer('runner')!;
    applyUpgradeCard(runner, makeUpgradeCard('nano_shield')); // 20 shield + 100 HP

    // Advance 0.2s so storm shrinks to 300px around ~center
    for (let i = 0; i < 6; i++) {
      sim.step(FIXED_DT);
    }
    const snap = sim.buildSnapshot('safe');
    expect(snap.storm).toBeDefined();
    expect(snap.storm!.currentRadius).toBeLessThanOrEqual(310);

    // Runner dashes while outside storm -> storm STILL deals damage (bypasses dash i-frames)
    const poolBeforeDash = runner.hp + runner.shield;
    sim.queueInput('runner', {
      seq: 1,
      moveX: 1,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: true,
    });
    sim.step(FIXED_DT);
    expect(runner.dashTimeRemainingSec).toBeGreaterThan(0);
    expect(runner.hp + runner.shield).toBeLessThan(poolBeforeDash);
    expect(runner.timeSinceDamageSec).toBe(0);

    // Step until burn event + lethal storm elimination (start runner at 15 HP so Phase 1 5 DPS eliminates cleanly)
    runner.hp = 15;
    runner.shield = 0;
    let burnEvents = 0;
    let stormKills = 0;
    for (let i = 0; i < 240; i++) {
      sim.queueInput('runner', {
        seq: i + 2,
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        firing: false,
        dashPressed: false,
      });
      sim.step(FIXED_DT);
      for (const ev of sim.getEvents()) {
        if (ev.kind === 'hit' && ev.style === 'burn' && ev.targetId === 'runner') {
          burnEvents += 1;
        }
        if (ev.kind === 'kill' && ev.victimId === 'runner') {
          stormKills += 1;
        }
      }
      if (sim.isMatchOver()) break;
    }

    expect(burnEvents).toBeGreaterThanOrEqual(1);
    expect(stormKills).toBe(1);
    expect(runner.lifeState).toBe('spectating');
    expect(runner.hp).toBe(0);
    expect(sim.isMatchOver()).toBe(true);
    expect(sim.getMatchOverMessage()!.winnerId).toBe('safe');
  });

  it('spawns starter shamblers on tick 1, escalates zombie archetypes across storm phases 1-4, spawns Phase 4 Mini-Boss, and decays far zombies', () => {
    const fastPhases: readonly StormPhaseSpec[] = [
      { phase: 1, waitSec: 1.5, shrinkSec: 1.5, targetRadius: 1150, dps: 5 },
      { phase: 2, waitSec: 1.5, shrinkSec: 1.5, targetRadius: 720, dps: 10 },
      { phase: 3, waitSec: 1.5, shrinkSec: 1.5, targetRadius: 380, dps: 18 },
      { phase: 4, waitSec: 5.0, shrinkSec: 5.0, targetRadius: 140, dps: 24 },
      { phase: 5, waitSec: 5.0, shrinkSec: 5.0, targetRadius: 0, dps: 30 },
    ];

    const sim = new GameSimulation({
      seed: 4104,
      mode: 'br',
      difficulty: 'normal',
      autoWaves: true,
      supplyDropIntervalSec: 0,
      stormPhases: fastPhases,
    });
    sim.addPlayer('p1', 'One', 'pulse_ar');
    sim.addPlayer('p2', 'Two', 'pulse_ar');
    const p1 = sim.getPlayer('p1')!;
    const p2 = sim.getPlayer('p2')!;
    // Give both players big HP so zombies don't kill them during the phase test
    p1.maxHp = 5000;
    p1.hp = 5000;
    p2.maxHp = 5000;
    p2.hp = 5000;

    // Tick 1: 2 starter shamblers per player (4 total)
    sim.step(FIXED_DT);
    const starterZombies = sim.getZombies();
    expect(starterZombies).toHaveLength(4);
    expect(starterZombies.every((z) => z.archetype === 'shambler')).toBe(true);

    // Verify distance from nearest player is roughly 260-340px (before 1 step of movement ~3.5px)
    for (const z of starterZombies) {
      const minD = Math.min(dist(z.x, z.y, p1.x, p1.y), dist(z.x, z.y, p2.x, p2.y));
      expect(minD).toBeGreaterThanOrEqual(245);
      expect(minD).toBeLessThanOrEqual(355);
    }

    const phase1Seen = new Set<string>();
    const phase2Seen = new Set<string>();
    const phase3Seen = new Set<string>();
    const phase4Seen = new Set<string>();
    const knownIds = new Set<number>(starterZombies.map((z) => z.id));
    let maxZombiesSeen = starterZombies.length;

    // Step through Phases 1 -> 4 (~13s = 390 ticks)
    for (let i = 0; i < 400; i++) {
      sim.step(FIXED_DT);
      const phase = sim.getStormState()!.phase;
      const zombies = sim.getZombies();
      maxZombiesSeen = Math.max(maxZombiesSeen, zombies.length);

      for (const z of zombies) {
        if (knownIds.has(z.id)) continue;
        knownIds.add(z.id);
        if (phase === 1) phase1Seen.add(z.archetype);
        else if (phase === 2) phase2Seen.add(z.archetype);
        else if (phase === 3) phase3Seen.add(z.archetype);
        else if (phase >= 4 && !z.isMiniBoss) phase4Seen.add(z.archetype);
      }
    }

    expect(sim.getStormState()!.phase).toBeGreaterThanOrEqual(4);
    expect(maxZombiesSeen).toBeLessThanOrEqual(85);

    // Phase 1 only spawns shambler / sprinter
    expect(phase1Seen.size).toBeGreaterThan(0);
    for (const arch of phase1Seen) {
      expect(['shambler', 'sprinter']).toContain(arch);
    }
    // Phase 2 never spawns Phase 3+ elites
    expect(phase2Seen.size).toBeGreaterThan(0);
    for (const arch of phase2Seen) {
      expect(['shambler', 'sprinter', 'spitter', 'bloater']).toContain(arch);
    }
    // Phase 3 spawns from full mid-to-late pool
    expect(phase3Seen.size).toBeGreaterThan(0);
    for (const arch of phase3Seen) {
      expect([
        'shambler',
        'sprinter',
        'spitter',
        'bloater',
        'brute',
        'mortar_husk',
        'necro_lich',
      ]).toContain(arch);
    }
    // Phase 4 elite pool excludes shambler & sprinter
    expect(phase4Seen.size).toBeGreaterThan(0);
    for (const arch of phase4Seen) {
      expect(['brute', 'spitter', 'bloater', 'mortar_husk', 'necro_lich']).toContain(arch);
    }

    // Phase 4 spawns a roaming Mini-Boss
    expect(sim.getZombies().some((z) => z.isMiniBoss)).toBe(true);

    // Far-outside-storm zombie takes rapid storm decay and despawns
    const stormCircle = sim.getStormController()!.getCurrentCircle();
    const farX = stormCircle.x + stormCircle.radius + 500 > WORLD_SIZE
      ? stormCircle.x - stormCircle.radius - 400
      : stormCircle.x + stormCircle.radius + 400;
    const farZombie = sim.spawnZombie('shambler', Math.max(50, Math.min(WORLD_SIZE - 50, farX)), stormCircle.y);
    const farId = farZombie.id;
    for (let i = 0; i < 60; i++) {
      sim.step(FIXED_DT);
      if (!sim.getZombie(farId)) break;
    }
    expect(sim.getZombie(farId)).toBeUndefined();
  });

  it('drops Kill-Bounty Loot Piñata (7 XP gems, Medkit +45% heal, Upgrade Orb) on BR elimination', () => {
    const offers: Array<{ playerId: string; offer: UpgradeOfferMessage }> = [];
    const sim = new GameSimulation({
      seed: 4105,
      mode: 'br',
      difficulty: 'normal',
      pvpGraceSec: 0,
      autoWaves: false,
      supplyDropIntervalSec: 0,
      mapOverride: makeFlatMap(),
      onUpgradeOffer: (playerId, offer) => {
        offers.push({ playerId, offer });
      },
    });

    sim.addPlayer('killer', 'Killer', 'rail_lance');
    sim.addPlayer('victim', 'Victim', 'pulse_ar');
    sim.addPlayer('third', 'Third', 'pulse_ar'); // keep match alive after victim dies

    const killer = sim.getPlayer('killer')!;
    const victim = sim.getPlayer('victim')!;
    victim.level = 3; // Expected piñata XP = round(60 + 3 * 28) = 144

    sim.setPlayerPosition('killer', 1320, 1500);
    sim.setPlayerPosition('victim', 1500, 1500);
    sim.setPlayerPosition('third', 2600, 1500);

    let killEv: Extract<SimEvent, { kind: 'kill' }> | undefined;
    let burstEv: Extract<SimEvent, { kind: 'explosion' }> | undefined;

    for (let i = 0; i < 60; i++) {
      sim.queueInput('killer', {
        seq: i + 1,
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        firing: true,
        dashPressed: false,
      });
      sim.step(FIXED_DT);
      for (const ev of sim.getEvents()) {
        if (ev.kind === 'kill' && ev.victimId === 'victim') killEv = ev;
        if (ev.kind === 'explosion' && ev.radius === 90 && ev.color === COLORS.playerAmber) {
          burstEv = ev;
        }
      }
      if (victim.lifeState === 'spectating') break;
    }

    expect(victim.lifeState).toBe('spectating');
    expect(victim.placement).toBe(3);
    expect(killEv).toBeDefined();
    expect(killEv!.isPlayerKill).toBe(true);
    expect(killEv!.killerId).toBe('killer');
    expect(burstEv).toBeDefined();

    // 7 XP gems scattered 35-70px totaling 144 XP
    const orbs = sim.getXpOrbs();
    expect(orbs).toHaveLength(7);
    expect(orbs.reduce((sum, o) => sum + o.value, 0)).toBe(144);
    for (const orb of orbs) {
      const d = dist(orb.x, orb.y, victim.x, victim.y);
      expect(d).toBeGreaterThanOrEqual(34);
      expect(d).toBeLessThanOrEqual(71);
    }

    // 1 Medkit (-26, 0) & 1 Upgrade Orb (+26, 0) in pickups & snapshot
    const pickups = sim.getPickups();
    expect(pickups).toHaveLength(2);
    const medkit = pickups.find((p) => p.kind === 'medkit')!;
    const orbPickup = pickups.find((p) => p.kind === 'upgrade_orb')!;
    expect(medkit).toBeDefined();
    expect(orbPickup).toBeDefined();
    expect(medkit.x).toBeCloseTo(victim.x - 26, 1);
    expect(orbPickup.x).toBeCloseTo(victim.x + 26, 1);

    const snap = sim.buildSnapshot('killer');
    expect(snap.pickups).toHaveLength(2);

    // Stop firing and collect Medkit with damaged killer
    sim.queueInput('killer', {
      seq: 99,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });
    killer.hp = 40;
    sim.setPlayerPosition('killer', medkit.x, medkit.y);
    sim.step(FIXED_DT);

    const expectedHeal = Math.round(killer.maxHp * BR_MEDKIT_HEAL_RATIO);
    expect(killer.hp).toBe(40 + expectedHeal);
    expect(
      sim.getEvents().some(
        (e) => e.kind === 'hit' && e.style === 'heal' && e.targetId === 'killer' && e.amount === expectedHeal,
      ),
    ).toBe(true);
    expect(sim.getPickups().some((p) => p.kind === 'medkit')).toBe(false);

    // Collect Upgrade Orb within PICKUP_COLLECT_RADIUS -> immediate upgrade offer + levelUp burst
    // (Clear scattered XP orbs first so we isolate the Upgrade Orb's own +1 queued offer)
    killer.xp = 0;
    killer.xpToNext = 9999;
    const offersBefore = offers.length;
    const queueBefore = killer.upgradeQueue.length;
    sim.setPlayerPosition('killer', orbPickup.x + PICKUP_COLLECT_RADIUS - 2, orbPickup.y);
    sim.step(FIXED_DT);

    expect(killer.upgradeQueue.length).toBe(queueBefore + 1);
    expect(offers.length).toBe(offersBefore + 1);
    expect(
      sim.getEvents().some((e) => e.kind === 'levelUp' && e.playerId === 'killer'),
    ).toBe(true);
    expect(sim.getPickups()).toHaveLength(0);
  });

  it('detects Victory Royale as last survivor stands, assigns exact #3/#2/#1 placements, and fires match_over', () => {
    const matchOverCalls: MatchOverMessage[] = [];
    const sim = new GameSimulation({
      seed: 4106,
      mode: 'br',
      difficulty: 'normal',
      pvpGraceSec: 0,
      autoWaves: false,
      supplyDropIntervalSec: 0,
      mapOverride: makeFlatMap(),
      onMatchOver: (msg) => {
        matchOverCalls.push(msg);
      },
    });

    sim.addPlayer('p1', 'Champ', 'rail_lance');
    sim.addPlayer('p2', 'RunnerUp', 'pulse_ar');
    sim.addPlayer('p3', 'ThirdPlace', 'pulse_ar');

    sim.setPlayerPosition('p1', 1000, 1500);
    sim.setPlayerPosition('p2', 1200, 1500);
    sim.setPlayerPosition('p3', 1070, 1500);

    // Step once to lock combatants, then eliminate p3 (#3)
    for (let i = 0; i < 40; i++) {
      sim.queueInput('p1', {
        seq: i + 1,
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        firing: true,
        dashPressed: false,
      });
      sim.step(FIXED_DT);
      if (sim.getPlayer('p3')!.lifeState === 'spectating') break;
    }

    expect(sim.getPlayer('p3')!.placement).toBe(3);
    expect(sim.isMatchOver()).toBe(false);
    expect(matchOverCalls).toHaveLength(0);

    // Now eliminate p2 (#2) -> p1 wins (#1) Victory Royale!
    sim.setPlayerPosition('p1', 1000, 1700);
    sim.setPlayerPosition('p2', 1070, 1700);
    for (let i = 0; i < 65; i++) {
      sim.queueInput('p1', {
        seq: 100 + i,
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        firing: true,
        dashPressed: false,
      });
      sim.step(FIXED_DT);
      if (sim.isMatchOver()) break;
    }

    expect(sim.isMatchOver()).toBe(true);
    expect(matchOverCalls).toHaveLength(1);
    const msg = matchOverCalls[0]!;
    expect(msg.type).toBe('match_over');
    expect(msg.mode).toBe('br');
    expect(msg.victory).toBe(true);
    expect(msg.winnerId).toBe('p1');
    expect(msg.leaderboardUpdated).toBe(false);
    expect(msg.summary.players.map((p) => [p.id, p.placement])).toEqual([
      ['p1', 1],
      ['p2', 2],
      ['p3', 3],
    ]);

    const endedTick = sim.getTick();
    sim.step(FIXED_DT);
    expect(sim.getTick()).toBe(endedTick);
    expect(matchOverCalls).toHaveLength(1);
  });
});
