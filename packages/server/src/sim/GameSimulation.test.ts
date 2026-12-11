import { describe, expect, it } from 'vitest';
import {
  BIO_SLUDGE_SPEED_MULTIPLIER,
  BR_PVP_GRACE_SEC,
  FIXED_DT,
  PLAYER_BASE_HP,
  PLAYER_BASE_SPEED,
  PLAYER_DASH_SPEED_MULTIPLIER,
  TOXIC_PUDDLE_DPS,
  WORLD_SIZE,
  type GeneratedMap,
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

describe('GameSimulation', () => {
  it('moves players deterministically and latches dashPressed between ticks', () => {
    const sim = new GameSimulation({
      seed: 101,
      mode: 'coop',
      difficulty: 'normal',
      mapOverride: makeFlatMap(),
    });
    sim.addPlayer('p1', 'Runner', 'pulse_ar');

    const startX = sim.getPlayer('p1')!.x;

    // Quick dash tap latched by a non-dash input before the next tick
    sim.queueInput('p1', {
      seq: 1,
      moveX: 1,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: true,
    });
    sim.queueInput('p1', {
      seq: 2,
      moveX: 1,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });

    sim.step(FIXED_DT);

    const p1 = sim.getPlayer('p1')!;
    expect(p1.lastProcessedSeq).toBe(2);
    expect(p1.dashTimeRemainingSec).toBeGreaterThan(0);
    expect(p1.x - startX).toBeCloseTo(
      PLAYER_BASE_SPEED * PLAYER_DASH_SPEED_MULTIPLIER * FIXED_DT,
      3,
    );
  });

  it('applies bio-sludge slow and toxic puddle DoT, while dash i-frames protect from toxic puddle', () => {
    const map = makeFlatMap({
      hazards: [
        { id: 1, kind: 'toxic_puddle', x: 1500, y: 1500, r: 120 },
        { id: 2, kind: 'bio_sludge', x: 2000, y: 1500, r: 120 },
      ],
    });
    const sim = new GameSimulation({
      seed: 202,
      mode: 'coop',
      difficulty: 'normal',
      mapOverride: map,
    });

    sim.addPlayer('p1', 'Walker', 'pulse_ar');
    sim.addPlayer('p2', 'Dasher', 'pulse_ar');
    sim.addPlayer('p3', 'Sludger', 'pulse_ar');

    sim.setPlayerPosition('p1', 1500, 1500);
    sim.setPlayerPosition('p2', 1500, 1500);
    sim.setPlayerPosition('p3', 2000, 1500);

    sim.queueInput('p2', {
      seq: 1,
      moveX: 0,
      moveY: 1,
      aimAngle: 0,
      firing: false,
      dashPressed: true,
    });
    sim.queueInput('p3', {
      seq: 1,
      moveX: 1,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });

    // Step 15 ticks (0.5s) -> p1 takes toxic DoT, p2 dashes across without taking damage on dash ticks
    // First test 1 tick for dash i-frame & bio-sludge slow
    sim.step(FIXED_DT);
    expect(sim.getPlayer('p1')!.hp).toBeCloseTo(
      PLAYER_BASE_HP - TOXIC_PUDDLE_DPS * FIXED_DT,
      4,
    );
    expect(sim.getPlayer('p2')!.hp).toBe(PLAYER_BASE_HP);
    expect(sim.getPlayer('p3')!.x - 2000).toBeCloseTo(
      PLAYER_BASE_SPEED * BIO_SLUDGE_SPEED_MULTIPLIER * FIXED_DT,
      4,
    );

    // Step 14 more ticks so p1 crosses 0.5s toxic puddle event interval
    let sawBurnEvent = false;
    for (let i = 0; i < 14; i++) {
      sim.step(FIXED_DT);
      if (sim.getEvents().some((e) => e.kind === 'hit' && e.style === 'burn')) {
        sawBurnEvent = true;
      }
    }
    expect(sawBurnEvent).toBe(true);
    expect(sim.getPlayer('p1')!.hp).toBeCloseTo(
      PLAYER_BASE_HP - TOXIC_PUDDLE_DPS * (15 * FIXED_DT),
      3,
    );
  });

  it('fires all 4 starter weapons with expected projectile counts and properties', () => {
    const sim = new GameSimulation({
      seed: 303,
      mode: 'coop',
      difficulty: 'normal',
      mapOverride: makeFlatMap(),
    });

    sim.addPlayer('ar', 'AR', 'pulse_ar');
    sim.addPlayer('sg', 'SG', 'breacher_shotgun');
    sim.addPlayer('rl', 'RL', 'rail_lance');
    sim.addPlayer('cp', 'CP', 'cryo_plasma');

    sim.setPlayerPosition('ar', 500, 500);
    sim.setPlayerPosition('sg', 500, 1000);
    sim.setPlayerPosition('rl', 500, 1500);
    sim.setPlayerPosition('cp', 500, 2000);

    for (const id of ['ar', 'sg', 'rl', 'cp']) {
      sim.queueInput(id, {
        seq: 1,
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        firing: true,
        dashPressed: false,
      });
    }

    sim.step(FIXED_DT);

    const bullets = sim.getBullets();
    const byOwner = (id: string) => bullets.filter((b) => b.ownerId === id);

    expect(byOwner('ar')).toHaveLength(1);
    expect(byOwner('sg')).toHaveLength(6);
    expect(byOwner('rl')).toHaveLength(1);
    expect(byOwner('rl')[0]!.pierceRemaining).toBe(3);
    expect(byOwner('cp')).toHaveLength(1);
    expect(byOwner('cp')[0]!.slowFactor).toBe(0.75);
    expect(byOwner('cp')[0]!.slowDurationSec).toBe(2.0);
  });

  it('pierces multiple aligned targets with Rail Lance without double-hitting the same target', () => {
    const sim = new GameSimulation({
      seed: 404,
      mode: 'br',
      difficulty: 'normal',
      pvpGraceSec: 0,
      mapOverride: makeFlatMap(),
    });

    sim.addPlayer('shooter', 'Sniper', 'rail_lance');
    sim.addPlayer('t1', 'Target1', 'pulse_ar');
    sim.addPlayer('t2', 'Target2', 'pulse_ar');
    sim.addPlayer('t3', 'Target3', 'pulse_ar');

    sim.setPlayerPosition('shooter', 500, 1500);
    sim.setPlayerPosition('t1', 590, 1500);
    sim.setPlayerPosition('t2', 660, 1500);
    sim.setPlayerPosition('t3', 730, 1500);

    sim.queueInput('shooter', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    sim.step(FIXED_DT);

    // Stop firing after initial shot so only 1 lance flies through all targets
    sim.queueInput('shooter', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });

    for (let i = 0; i < 10; i++) {
      sim.step(FIXED_DT);
    }

    // Rail Lance Lv1 deals 62 damage per hit; each target is hit exactly once (100 - 62 = 38)
    expect(sim.getPlayer('t1')!.hp).toBe(38);
    expect(sim.getPlayer('t2')!.hp).toBe(38);
    expect(sim.getPlayer('t3')!.hp).toBe(38);
  });

  it('applies Cryo-Plasma 25% slow debuff on hit and slows target movement', () => {
    const sim = new GameSimulation({
      seed: 505,
      mode: 'br',
      difficulty: 'normal',
      pvpGraceSec: 0,
      mapOverride: makeFlatMap(),
    });

    sim.addPlayer('cryo', 'Cryo', 'cryo_plasma');
    sim.addPlayer('victim', 'Victim', 'pulse_ar');

    sim.setPlayerPosition('cryo', 500, 1500);
    sim.setPlayerPosition('victim', 550, 1500);

    sim.queueInput('cryo', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    sim.step(FIXED_DT);

    // Stop firing and step a few ticks until plasma bolt hits victim
    sim.queueInput('cryo', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });
    for (let i = 0; i < 4; i++) {
      sim.step(FIXED_DT);
    }

    const victim = sim.getPlayer('victim')!;
    expect(victim.hp).toBeLessThan(PLAYER_BASE_HP);
    expect(victim.slowFactor).toBe(0.75);
    expect(victim.slowTimerSec).toBeGreaterThan(0);

    const beforeX = victim.x;
    sim.queueInput('victim', {
      seq: 1,
      moveX: 1,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });
    sim.step(FIXED_DT);
    expect(victim.x - beforeX).toBeCloseTo(PLAYER_BASE_SPEED * 0.75 * FIXED_DT, 3);
  });

  it('stops normal and fast Rail Lance (1550 px/s) bullets on solid obstacles without tunneling', () => {
    const map = makeFlatMap({
      obstacles: [
        // 28px thick barricade right in front of the shooter
        { id: 1, kind: 'barricade', shape: 'rect', x: 560, y: 1400, w: 28, h: 200 },
        // Circle pillar blocking a second lane
        { id: 2, kind: 'pillar', shape: 'circle', x: 580, y: 1000, r: 40 },
      ],
    });
    const sim = new GameSimulation({
      seed: 606,
      mode: 'br',
      difficulty: 'normal',
      pvpGraceSec: 0,
      mapOverride: map,
    });

    sim.addPlayer('s1', 'Rail', 'rail_lance');
    sim.addPlayer('v1', 'BehindBarricade', 'pulse_ar');
    sim.addPlayer('s2', 'Pulse', 'pulse_ar');
    sim.addPlayer('v2', 'BehindPillar', 'pulse_ar');

    sim.setPlayerPosition('s1', 515, 1500);
    sim.setPlayerPosition('v1', 625, 1500);
    sim.setPlayerPosition('s2', 500, 1000);
    sim.setPlayerPosition('v2', 660, 1000);

    sim.queueInput('s1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    sim.queueInput('s2', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });

    sim.step(FIXED_DT);

    // Stop firing and advance several ticks so bullets would definitely cross target if not stopped
    sim.queueInput('s1', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });
    sim.queueInput('s2', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });

    for (let i = 0; i < 6; i++) {
      sim.step(FIXED_DT);
    }

    expect(sim.getBullets()).toHaveLength(0);
    expect(sim.getPlayer('v1')!.hp).toBe(PLAYER_BASE_HP);
    expect(sim.getPlayer('v2')!.hp).toBe(PLAYER_BASE_HP);
  });

  it('disables friendly fire in Co-op, blocks BR PvP during grace, enables PvP after grace, and respects dash i-frames', () => {
    // 1. Co-op friendly fire disabled
    const coopSim = new GameSimulation({
      seed: 707,
      mode: 'coop',
      difficulty: 'normal',
      mapOverride: makeFlatMap(),
    });
    coopSim.addPlayer('c1', 'Coop1', 'rail_lance');
    coopSim.addPlayer('c2', 'Coop2', 'pulse_ar');
    coopSim.setPlayerPosition('c1', 1500, 1500);
    coopSim.setPlayerPosition('c2', 1560, 1500);
    coopSim.queueInput('c1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    for (let i = 0; i < 4; i++) {
      coopSim.step(FIXED_DT);
    }
    expect(coopSim.getPlayer('c2')!.hp).toBe(PLAYER_BASE_HP);

    // 2. BR PvP blocked during grace period
    const brGraceSim = new GameSimulation({
      seed: 808,
      mode: 'br',
      difficulty: 'normal',
      mapOverride: makeFlatMap(),
    });
    expect(brGraceSim.getGraceRemainingSec()).toBe(BR_PVP_GRACE_SEC);
    brGraceSim.addPlayer('b1', 'BR1', 'rail_lance');
    brGraceSim.addPlayer('b2', 'BR2', 'pulse_ar');
    brGraceSim.setPlayerPosition('b1', 1000, 1500);
    brGraceSim.setPlayerPosition('b2', 1060, 1500);
    brGraceSim.queueInput('b1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    for (let i = 0; i < 4; i++) {
      brGraceSim.step(FIXED_DT);
    }
    expect(brGraceSim.getPlayer('b2')!.hp).toBe(PLAYER_BASE_HP);

    // 3. BR PvP enabled after grace; dash i-frames block bullets; lethal shot emits kill event
    const brLiveSim = new GameSimulation({
      seed: 909,
      mode: 'br',
      difficulty: 'normal',
      pvpGraceSec: 0.1,
      mapOverride: makeFlatMap(),
    });
    brLiveSim.addPlayer('k1', 'Killer', 'rail_lance');
    brLiveSim.addPlayer('v1', 'Dodger', 'pulse_ar');
    brLiveSim.setPlayerPosition('k1', 1000, 1500);
    brLiveSim.setPlayerPosition('v1', 1060, 1500);

    // Advance past 0.1s grace
    for (let i = 0; i < 4; i++) {
      brLiveSim.step(FIXED_DT);
    }
    expect(brLiveSim.getGraceRemainingSec()).toBe(0);

    // Dodger dashes while Killer shoots -> i-frames protect Dodger
    brLiveSim.queueInput('v1', {
      seq: 1,
      moveX: 0,
      moveY: 1,
      aimAngle: 0,
      firing: false,
      dashPressed: true,
    });
    brLiveSim.queueInput('k1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    brLiveSim.step(FIXED_DT);
    expect(brLiveSim.getPlayer('v1')!.hp).toBe(PLAYER_BASE_HP);

    // Stop Dodger moving and let dash i-frames expire before lining up lethal Rail Lance shots
    brLiveSim.queueInput('v1', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });
    brLiveSim.queueInput('k1', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });
    for (let i = 0; i < 8; i++) {
      brLiveSim.step(FIXED_DT);
    }

    // Place Dodger back in line of fire without dash and deal lethal damage (2 Rail Lance shots = 124 > 100)
    brLiveSim.setPlayerPosition('v1', 1060, 1500);
    let killEvents = 0;
    for (let i = 0; i < 60; i++) {
      brLiveSim.queueInput('k1', {
        seq: i + 3,
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        firing: true,
        dashPressed: false,
      });
      brLiveSim.step(FIXED_DT);
      killEvents += brLiveSim.getEvents().filter((e) => e.kind === 'kill').length;
      if (brLiveSim.getPlayer('v1')!.lifeState === 'spectating') {
        break;
      }
    }

    expect(brLiveSim.getPlayer('v1')!.hp).toBe(0);
    expect(brLiveSim.getPlayer('v1')!.lifeState).toBe('spectating');
    expect(brLiveSim.getPlayer('k1')!.playerKills).toBe(1);
    expect(killEvents).toBe(1);

    const snap = brLiveSim.buildSnapshot('k1', 123456);
    expect(snap.type).toBe('snapshot');
    expect(snap.serverTime).toBe(123456);
    expect(snap.graceRemainingSec).toBe(0);
    for (const p of snap.players) {
      expect(Number.isInteger(p.x)).toBe(true);
      expect(Number.isInteger(p.y)).toBe(true);
      expect(Number.isInteger(p.hp)).toBe(true);
    }
  });
});
