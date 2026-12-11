import { describe, expect, it } from 'vitest';
import {
  BOSS_DEFS,
  COLORS,
  DIFFICULTY_PRESETS,
  FIXED_DT,
  MINI_BOSS_CANDIDATES,
  PLAYER_BASE_HP,
  WORLD_SIZE,
  type GeneratedMap,
  type ServerMessage,
  type SimEvent,
} from '@openoutburst/shared';
import { RoomManager, type RoomConnection } from '../room/RoomManager.js';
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

function createMockRoomConnection(id: string): RoomConnection & { messages: ServerMessage[] } {
  const messages: ServerMessage[] = [];
  return {
    id,
    messages,
    send(msg: ServerMessage) {
      messages.push(msg);
    },
  };
}

describe('Mini-Bosses & Multi-Phase Bullet-Hell Bosses', () => {
  it('spawns Mini-Boss on Wave 3 and cycles Broodmother (W5), Siege Behemoth (W10), and Plague Archon (W15)', () => {
    const simW3 = new GameSimulation({
      seed: 101,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: true,
      initialWave: 3,
      mapOverride: makeFlatMap(),
    });
    simW3.addPlayer('p1', 'Solo', 'pulse_ar');
    simW3.step(FIXED_DT);

    const w3Zombies = simW3.getZombies();
    const miniBoss = w3Zombies.find((z) => z.isMiniBoss);
    expect(miniBoss).toBeDefined();
    expect(miniBoss!.isBoss).toBe(false);
    expect(MINI_BOSS_CANDIDATES).toContain(miniBoss!.archetype);

    const bossWaves = [
      { wave: 5, expected: 'broodmother' },
      { wave: 10, expected: 'siege_behemoth' },
      { wave: 15, expected: 'plague_archon' },
    ] as const;

    for (const { wave, expected } of bossWaves) {
      const sim = new GameSimulation({
        seed: 200 + wave,
        mode: 'coop',
        difficulty: 'normal',
        autoWaves: true,
        initialWave: wave,
        mapOverride: makeFlatMap(),
      });
      sim.addPlayer('p1', 'Hero', 'pulse_ar');
      sim.step(FIXED_DT);

      const boss = sim.getZombies().find((z) => z.isBoss);
      expect(boss).toBeDefined();
      expect(boss!.archetype).toBe(expected);
      expect(boss!.bossPhase).toBe(1);

      const snap = sim.buildSnapshot('p1');
      expect(snap.wave?.bossArchetype).toBe(expected);
      expect(snap.wave?.bossName).toBe(BOSS_DEFS[expected].name);
      expect(snap.wave?.bossPhase).toBe(1);
    }
  });

  it('allows dev start_match wave override when NODE_ENV !== production and ignores it in production', () => {
    const prevEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'test';
      const mgrDev = new RoomManager({ seedGenerator: () => 555 });
      const hostDev = createMockRoomConnection('h1');
      mgrDev.handleMessage(hostDev, {
        type: 'create_room',
        nickname: 'DevHost',
        mode: 'coop',
        difficulty: 'normal',
        botCount: 0,
        weaponId: 'pulse_ar',
      });
      const codeDev = (hostDev.messages[0] as Extract<ServerMessage, { type: 'room_state' }>).roomCode;
      mgrDev.handleMessage(hostDev, { type: 'start_match', wave: 10 } as never);
      const roomDev = mgrDev.getRoom(codeDev)!;
      roomDev.sim!.step(FIXED_DT);
      expect(roomDev.sim!.getWaveState().wave).toBe(10);
      expect(roomDev.sim!.getWaveState().bossArchetype).toBe('siege_behemoth');
      mgrDev.disposeAll();

      process.env.NODE_ENV = 'production';
      const mgrProd = new RoomManager({ seedGenerator: () => 556 });
      const hostProd = createMockRoomConnection('h2');
      mgrProd.handleMessage(hostProd, {
        type: 'create_room',
        nickname: 'ProdHost',
        mode: 'coop',
        difficulty: 'normal',
        botCount: 0,
        weaponId: 'pulse_ar',
      });
      const codeProd = (hostProd.messages[0] as Extract<ServerMessage, { type: 'room_state' }>).roomCode;
      mgrProd.handleMessage(hostProd, { type: 'start_match', wave: 10 } as never);
      const roomProd = mgrProd.getRoom(codeProd)!;
      roomProd.sim!.step(FIXED_DT);
      expect(roomProd.sim!.getWaveState().wave).toBe(1);
      expect(roomProd.sim!.getWaveState().bossArchetype).toBeUndefined();
      mgrProd.disposeAll();
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  it('transitions all 3 Bosses to Phase 2 below 50% HP with shockwave explosion and WaveState update', () => {
    for (const archetype of ['broodmother', 'siege_behemoth', 'plague_archon'] as const) {
      const sim = new GameSimulation({
        seed: 300,
        mode: 'coop',
        difficulty: 'normal',
        autoWaves: false,
        initialWave: 5,
        mapOverride: makeFlatMap(),
      });
      sim.addPlayer('p1', 'Runner', 'pulse_ar');
      sim.setPlayerPosition('p1', 1500, 1500);
      const boss = sim.spawnBoss(archetype, 2000, 1500, { attackCooldownSec: 5 });

      const snapP1 = sim.buildSnapshot('p1');
      expect(snapP1.wave).toMatchObject({
        bossName: BOSS_DEFS[archetype].name,
        bossArchetype: archetype,
        bossHp: boss.maxHp,
        bossMaxHp: boss.maxHp,
        bossPhase: 1,
      });

      boss.hp = Math.floor(boss.maxHp * 0.45);
      sim.step(FIXED_DT);

      expect(boss.bossPhase).toBe(2);
      const explosion = sim.getEvents().find(
        (e) =>
          e.kind === 'explosion' &&
          e.radius === 130 &&
          e.color === BOSS_DEFS[archetype].accentColor,
      );
      expect(explosion).toBeDefined();

      const snapP2 = sim.buildSnapshot('p1');
      expect(snapP2.wave?.bossPhase).toBe(2);
      expect(snapP2.wave?.bossHp).toBe(Math.floor(boss.maxHp * 0.45));
    }
  });

  it('runs The Broodmother spirals, 3 telegraphed Bloater spawns, and 12/14-bullet fans', () => {
    const sim = new GameSimulation({
      seed: 401,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      initialWave: 5,
      mapOverride: makeFlatMap(),
    });
    sim.addPlayer('p1', 'Weaver', 'pulse_ar');
    sim.setPlayerPosition('p1', 1200, 1500);
    const boss = sim.spawnBoss('broodmother', 1900, 1500, { attackCooldownSec: 0 });

    // Pattern 0: Dual counter-rotating spirals (2 CW + 2 CCW = 4 bullets per burst in P1)
    sim.step(FIXED_DT);
    const spiralVolley1 = sim.getBullets().filter((b) => b.faction === 'boss');
    expect(spiralVolley1).toHaveLength(4);
    expect(spiralVolley1[0]!.color).toBe(COLORS.zombieAcidLime);
    expect(spiralVolley1[0]!.damage).toBe(15);
    expect(Math.hypot(spiralVolley1[0]!.vx, spiralVolley1[0]!.vy)).toBeCloseTo(320, 1);

    // Pattern 1: 3 telegraphed Bloater spawns
    boss.patternIndex = 1;
    boss.patternStep = 0;
    boss.patternTimerSec = 0;
    boss.patternSubTimerSec = 0;
    boss.attackCooldownSec = 0;

    sim.step(FIXED_DT);
    const broodTelegraphs = sim.getEvents().filter(
      (e) => e.kind === 'bossTelegraph' && e.shape === 'circle' && e.radius === 36,
    );
    expect(broodTelegraphs).toHaveLength(3);

    for (let i = 0; i < 24; i++) {
      sim.step(FIXED_DT);
    }
    const bloaters = sim.getZombies().filter((z) => z.archetype === 'bloater');
    expect(bloaters).toHaveLength(3);

    // Pattern 2: Sweeping 12-bullet fan (and 14-bullet follow-up in Phase 2)
    const simFan = new GameSimulation({
      seed: 402,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      initialWave: 5,
      mapOverride: makeFlatMap(),
    });
    simFan.addPlayer('p1', 'Target', 'pulse_ar');
    simFan.setPlayerPosition('p1', 1000, 1500);
    const fanBoss = simFan.spawnBoss('broodmother', 1900, 1500, { attackCooldownSec: 0 });
    fanBoss.hp = Math.floor(fanBoss.maxHp * 0.4); // Phase 2
    fanBoss.patternIndex = 2;
    fanBoss.patternStep = 0;

    simFan.step(FIXED_DT);
    const lineTel = simFan.getEvents().find(
      (e) => e.kind === 'bossTelegraph' && e.shape === 'line',
    );
    expect(lineTel).toBeDefined();

    // Wait 0.5s telegraph -> 12-bullet fan fires
    for (let i = 0; i < 16; i++) {
      simFan.step(FIXED_DT);
    }
    const firstFan = simFan.getBullets().filter((b) => b.faction === 'boss');
    expect(firstFan).toHaveLength(12);
    expect(Math.hypot(firstFan[0]!.vx, firstFan[0]!.vy)).toBeCloseTo(370, 1);

    // Wait 0.35s -> second staggered 14-bullet fan fires in Phase 2
    for (let i = 0; i < 12; i++) {
      simFan.step(FIXED_DT);
    }
    const bothFans = simFan.getBullets().filter((b) => b.faction === 'boss');
    expect(bothFans).toHaveLength(26);
  });

  it('runs Siege Behemoth triple charge, radial shockwave rings, and mortar barrage', () => {
    const sim = new GameSimulation({
      seed: 501,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      initialWave: 10,
      mapOverride: makeFlatMap(),
    });
    sim.addPlayer('p1', 'Tank', 'pulse_ar');
    sim.setPlayerPosition('p1', 1000, 1500);
    const boss = sim.spawnBoss('siege_behemoth', 2000, 1500, { attackCooldownSec: 0 });

    // Pattern 0: 3 charges with line telegraphs + explosion + 12 orange shockwave bullets each
    let lineTelegraphs = 0;
    let chargeExplosions = 0;
    for (let t = 0; t < 160; t++) {
      sim.getPlayer('p1')!.hp = PLAYER_BASE_HP;
      sim.step(FIXED_DT);
      for (const ev of sim.getEvents()) {
        if (ev.kind === 'bossTelegraph' && ev.shape === 'line') lineTelegraphs += 1;
        if (ev.kind === 'explosion' && ev.color === 0xf97316) chargeExplosions += 1;
      }
      if (boss.patternIndex !== 0) break;
    }
    expect(lineTelegraphs).toBe(3);
    expect(chargeExplosions).toBe(3);
    const shockBullets = sim.getBullets().filter((b) => b.faction === 'boss' && b.color === 0xf97316);
    expect(shockBullets.length).toBeGreaterThanOrEqual(24);
    expect(shockBullets[0]!.damage).toBe(18);

    // Pattern 1: Radial Impact Shockwave (circle 140px telegraph + 2 staggered 14-bullet rings)
    const simRing = new GameSimulation({
      seed: 502,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      initialWave: 10,
      mapOverride: makeFlatMap(),
    });
    simRing.addPlayer('p1', 'Runner', 'pulse_ar');
    simRing.setPlayerPosition('p1', 1000, 1500);
    const ringBoss = simRing.spawnBoss('siege_behemoth', 2000, 1500, { attackCooldownSec: 0 });
    ringBoss.patternIndex = 1;
    ringBoss.patternStep = 0;

    simRing.step(FIXED_DT);
    expect(
      simRing.getEvents().find((e) => e.kind === 'bossTelegraph' && e.shape === 'circle' && e.radius === 140),
    ).toBeDefined();

    for (let i = 0; i < 36; i++) {
      simRing.step(FIXED_DT);
    }
    const ringBullets = simRing.getBullets().filter((b) => b.faction === 'boss');
    expect(ringBullets).toHaveLength(28);

    // Pattern 2: Mortar Barrage Rings (4 mortars in P1, radius 72, damage 30)
    const simMortar = new GameSimulation({
      seed: 503,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      initialWave: 10,
      mapOverride: makeFlatMap(),
    });
    simMortar.addPlayer('p1', 'Victim', 'pulse_ar');
    simMortar.setPlayerPosition('p1', 1500, 1500);
    const mortarBoss = simMortar.spawnBoss('siege_behemoth', 2100, 1500, { attackCooldownSec: 0 });
    mortarBoss.patternIndex = 2;
    mortarBoss.patternStep = 0;

    simMortar.step(FIXED_DT);
    const mortarTelegraphs = simMortar.getEvents().filter(
      (e) => e.kind === 'bossTelegraph' && e.shape === 'circle' && e.radius === 72,
    );
    expect(mortarTelegraphs).toHaveLength(4);
    expect(simMortar.getPendingMortars()).toHaveLength(4);

    for (let i = 0; i < 40; i++) {
      simMortar.step(FIXED_DT);
    }
    expect(simMortar.getPlayer('p1')!.hp).toBe(PLAYER_BASE_HP - 30);
  });

  it('runs Plague Archon telegraphed blink, safe-gap concentric rings, and twin sweeping plasma beams', () => {
    // Pattern 0: Blink teleport
    const simBlink = new GameSimulation({
      seed: 601,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      initialWave: 15,
      mapOverride: makeFlatMap(),
    });
    simBlink.addPlayer('p1', 'Target', 'pulse_ar');
    simBlink.setPlayerPosition('p1', 1500, 1500);
    const blinkBoss = simBlink.spawnBoss('plague_archon', 2200, 1500, { attackCooldownSec: 0 });

    simBlink.step(FIXED_DT);
    const blinkTel = simBlink.getEvents().find(
      (e): e is Extract<SimEvent, { kind: 'bossTelegraph' }> =>
        e.kind === 'bossTelegraph' && e.shape === 'blink',
    );
    expect(blinkTel).toBeDefined();
    expect(blinkTel!.radius).toBe(56);

    for (let i = 0; i < 25; i++) {
      simBlink.step(FIXED_DT);
    }
    const distFromPlayer = Math.hypot(blinkBoss.x - 1500, blinkBoss.y - 1500);
    expect(distFromPlayer).toBeGreaterThanOrEqual(258);
    expect(distFromPlayer).toBeLessThanOrEqual(402);
    expect(simBlink.getBullets().filter((b) => b.faction === 'boss')).toHaveLength(8);

    // Pattern 1: Concentric rings with safe gaps (16 bullets per ring)
    const simRings = new GameSimulation({
      seed: 602,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      initialWave: 15,
      mapOverride: makeFlatMap(),
    });
    simRings.addPlayer('p1', 'Dodger', 'pulse_ar');
    simRings.setPlayerPosition('p1', 1500, 1500);
    const ringBoss = simRings.spawnBoss('plague_archon', 2000, 1500, { attackCooldownSec: 0 });
    ringBoss.patternIndex = 1;
    ringBoss.patternStep = 0;

    simRings.step(FIXED_DT);
    const ring1 = simRings.getBullets().filter((b) => b.faction === 'boss');
    expect(ring1).toHaveLength(16);
    expect(ring1[0]!.color).toBe(COLORS.zombieNecroViolet);

    // Verify 2 opposite safe angular gaps (~3*2*PI/20 = 0.942 rad between adjacent bullets across gap)
    const angles = ring1
      .map((b) => {
        const a = Math.atan2(b.vy, b.vx);
        return a < 0 ? a + Math.PI * 2 : a;
      })
      .sort((a, b) => a - b);
    const gaps: number[] = [];
    for (let i = 0; i < angles.length; i++) {
      const next = i + 1 < angles.length ? angles[i + 1]! : angles[0]! + Math.PI * 2;
      gaps.push(next - angles[i]!);
    }
    const bigGaps = gaps.filter((g) => g > (Math.PI * 2) / 20 * 2.5);
    expect(bigGaps).toHaveLength(2);

    // Pattern 2: Twin sweeping plasma beams + dash i-frame avoidance
    const simBeams = new GameSimulation({
      seed: 603,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      initialWave: 15,
      mapOverride: makeFlatMap(),
    });
    simBeams.addPlayer('hit', 'BeamTarget', 'pulse_ar');
    simBeams.addPlayer('dasher', 'Dasher', 'pulse_ar');
    // Place 'hit' directly along beam initial edge (baseAngle - 0.55)
    simBeams.setPlayerPosition('hit', 1700, 1500);
    simBeams.setPlayerPosition('dasher', 2300, 1500);
    const beamBoss = simBeams.spawnBoss('plague_archon', 2000, 1500, { attackCooldownSec: 0 });
    beamBoss.patternIndex = 2;
    beamBoss.patternStep = 0;

    simBeams.step(FIXED_DT);
    const warnBeams = simBeams.getEvents().filter(
      (e): e is Extract<SimEvent, { kind: 'bossTelegraph' }> =>
        e.kind === 'bossTelegraph' && e.shape === 'beam' && e.sweepRad === 0,
    );
    expect(warnBeams).toHaveLength(2);
    expect(simBeams.getPendingBeams()).toHaveLength(0);

    // Wait 0.85s warning -> sweeping beams activate
    for (let i = 0; i < 27; i++) {
      simBeams.step(FIXED_DT);
    }
    expect(simBeams.getPendingBeams()).toHaveLength(2);

    // Move 'hit' right onto the live sweeping beam angle, and dash 'dasher' onto the opposite beam angle
    const beam0 = simBeams.getPendingBeams()[0]!;
    const beam1 = simBeams.getPendingBeams()[1]!;
    const nextAngle0 = beam0.startAngle + beam0.sweepRad * ((beam0.elapsedSec + FIXED_DT) / beam0.durationSec);
    const nextAngle1 = beam1.startAngle + beam1.sweepRad * ((beam1.elapsedSec + FIXED_DT) / beam1.durationSec);
    simBeams.setPlayerPosition('hit', beam0.x + Math.cos(nextAngle0) * 260, beam0.y + Math.sin(nextAngle0) * 260);
    simBeams.setPlayerPosition('dasher', beam1.x + Math.cos(nextAngle1) * 260, beam1.y + Math.sin(nextAngle1) * 260);
    simBeams.queueInput('dasher', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: true,
    });
    simBeams.step(FIXED_DT);

    expect(simBeams.getPlayer('hit')!.hp).toBe(PLAYER_BASE_HP - 18);
    expect(simBeams.getPlayer('dasher')!.hp).toBe(PLAYER_BASE_HP);
  });

  it('awards wave * 1500 * difficultyMultiplier score bonus on Boss kill', () => {
    const sim = new GameSimulation({
      seed: 701,
      mode: 'coop',
      difficulty: 'hard',
      autoWaves: false,
      initialWave: 5,
      mapOverride: makeFlatMap(),
    });
    sim.addPlayer('p1', 'Slayer', 'rail_lance');
    sim.setPlayerPosition('p1', 1500, 1500);
    const boss = sim.spawnBoss('broodmother', 1620, 1500, { attackCooldownSec: 99 });
    boss.hp = 20;

    sim.queueInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });

    for (let i = 0; i < 6; i++) {
      sim.step(FIXED_DT);
      if (sim.getZombies().length === 0) break;
    }

    expect(sim.getZombies()).toHaveLength(0);
    const expectedBonus = Math.round(5 * 1500 * DIFFICULTY_PRESETS.hard.coopScoreMultiplier);
    expect(sim.getScoreState().teamScore).toBe(expectedBonus);
    expect(sim.buildSnapshot('p1').wave?.bossName).toBeUndefined();
  });

  it('stays well under the 10ms tick budget with 1 active Boss + 40 zombies + 4 firing players', () => {
    const sim = new GameSimulation({
      seed: 801,
      mode: 'coop',
      difficulty: 'nightmare',
      autoWaves: false,
      initialWave: 15,
      mapOverride: makeFlatMap(),
    });

    for (let i = 0; i < 4; i++) {
      const id = `p${i + 1}`;
      sim.addPlayer(id, `Player${i + 1}`, 'pulse_ar');
      sim.setPlayerPosition(id, 1350 + i * 100, 1500);
    }

    const boss = sim.spawnBoss('plague_archon', 1500, 1100, { attackCooldownSec: 0 });
    boss.hp = 100000;

    for (let i = 0; i < 40; i++) {
      const angle = (i * Math.PI * 2) / 40;
      sim.spawnZombie(i % 2 === 0 ? 'shambler' : 'spitter', 1500 + Math.cos(angle) * 450, 1500 + Math.sin(angle) * 450);
    }

    const startMs = performance.now();
    for (let t = 0; t < 120; t++) {
      for (let i = 0; i < 4; i++) {
        const id = `p${i + 1}`;
        const p = sim.getPlayer(id)!;
        p.hp = PLAYER_BASE_HP;
        sim.queueInput(id, {
          seq: t + 1,
          moveX: Math.cos(t * 0.1 + i),
          moveY: Math.sin(t * 0.1 + i),
          aimAngle: -Math.PI / 2,
          firing: true,
          dashPressed: false,
        });
      }
      sim.step(FIXED_DT);
    }
    const elapsedMs = performance.now() - startMs;
    const avgTickMs = elapsedMs / 120;
    expect(avgTickMs).toBeLessThan(10);
  });
});
