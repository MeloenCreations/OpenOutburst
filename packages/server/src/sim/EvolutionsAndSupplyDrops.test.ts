import { describe, expect, it } from 'vitest';
import {
  COLORS,
  FIXED_DT,
  STARTER_WEAPONS,
  SUPPLY_DROP_CAPTURE_RADIUS,
  SUPPLY_DROP_CAPTURE_SEC,
  SUPPLY_DROP_TELEGRAPH_SEC,
  WORLD_EDGE_PADDING,
  WORLD_SIZE,
  createPrng,
  dist,
  resolveCircleObstacle,
  type ClientMessage,
  type GeneratedMap,
  type ServerMessage,
  type SimEvent,
  type UpgradeOfferMessage,
} from '@openoutburst/shared';
import { SpatialHashGrid } from '@openoutburst/shared';
import { RoomManager, type RoomConnection } from '../room/RoomManager.js';
import { GameSimulation } from './GameSimulation.js';
import { pickSupplyDropLocation } from './SupplyDropController.js';
import type { ObstacleSpatialItem } from './ZombieController.js';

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

function createMockConnection(id: string): RoomConnection & { messages: ServerMessage[] } {
  const messages: ServerMessage[] = [];
  return {
    id,
    messages,
    send(msg: ServerMessage) {
      messages.push(msg);
    },
  };
}

describe('Weapon Evolutions (SPEC §7.1)', () => {
  it('ricochet_minigun fires 2 dual-barrel bolts per shot at 15/s with 2 wall bounces', () => {
    const wallMap = makeFlatMap({
      obstacles: [
        {
          id: 1,
          kind: 'barricade',
          shape: 'rect',
          x: 1620,
          y: 1350,
          w: 40,
          h: 300,
        },
      ],
    });
    const sim = new GameSimulation({
      seed: 42,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      supplyDropIntervalSec: 0,
      mapOverride: wallMap,
    });

    sim.addPlayer('p1', 'Gunner', 'pulse_ar');
    const player = sim.getPlayer('p1')!;
    player.weaponLevel = 5;
    player.evolvedWeaponId = 'ricochet_minigun';
    sim.setPlayerPosition('p1', 1500, 1500);

    sim.queueInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    sim.step(FIXED_DT);

    const bullets = sim.getBullets();
    expect(bullets).toHaveLength(2);
    expect(bullets[0]!.ricochetRemaining).toBe(2);
    expect(bullets[1]!.ricochetRemaining).toBe(2);
    expect(Math.abs(bullets[0]!.y - bullets[1]!.y)).toBeGreaterThanOrEqual(8);
    expect(player.fireCooldownSec).toBeCloseTo(1 / 15, 5);

    // Stop firing and advance so bullets hit the barricade and bounce back (vx < 0)
    sim.queueInput('p1', {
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

    const bounced = sim.getBullets();
    expect(bounced).toHaveLength(2);
    expect(bounced[0]!.ricochetRemaining).toBe(1);
    expect(bounced[0]!.vx).toBeLessThan(0);

    // Stacks with multishot and ricochet mods
    player.mods.multishot = 1;
    player.mods.ricochet = 1;
    player.fireCooldownSec = 0;
    sim.queueInput('p1', {
      seq: 3,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    sim.step(FIXED_DT);

    const moddedBullets = sim.getBullets().slice(-3);
    expect(moddedBullets).toHaveLength(3);
    expect(moddedBullets[0]!.ricochetRemaining).toBe(3);
  });

  it("hellfire_dragons_breath fires 10 pellets and spawns burn_pool damaging zombies without hurting Co-op allies", () => {
    const sim = new GameSimulation({
      seed: 101,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      supplyDropIntervalSec: 0,
      mapOverride: makeFlatMap(),
    });

    sim.addPlayer('p1', 'Pyro', 'breacher_shotgun');
    sim.addPlayer('p2', 'Ally', 'pulse_ar');
    const pyro = sim.getPlayer('p1')!;
    const ally = sim.getPlayer('p2')!;
    pyro.weaponLevel = 5;
    pyro.evolvedWeaponId = 'hellfire_dragons_breath';

    sim.setPlayerPosition('p1', 1400, 1500);
    sim.setPlayerPosition('p2', 1560, 1500);

    const brute = sim.spawnZombie('brute', 1560, 1500, {
      hpScale: 3,
      attackCooldownSec: 99,
    });
    brute.speed = 0;
    const hpBeforeShot = brute.hp;

    sim.queueInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    sim.step(FIXED_DT);

    // 10 pellets spawned initially (some may hit on later ticks)
    // Advance until pellets reach brute at 1560
    sim.queueInput('p1', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });

    let sawBurnPool = false;
    for (let i = 0; i < 10; i++) {
      sim.step(FIXED_DT);
      if (sim.getTempHazards().some((h) => h.kind === 'burn_pool')) {
        sawBurnPool = true;
        break;
      }
    }

    expect(sawBurnPool).toBe(true);
    const burnPools = sim.getTempHazards().filter((h) => h.kind === 'burn_pool');
    expect(burnPools).toHaveLength(1);
    expect(burnPools[0]!.r).toBe(56);

    const snap = sim.buildSnapshot('p1');
    expect(snap.tempHazards?.some((h) => h.kind === 'burn_pool')).toBe(true);

    const hpAfterImpact = brute.hp;
    expect(hpAfterImpact).toBeLessThan(hpBeforeShot);

    // Step 1.0s: burn_pool deals ~28 DPS DoT to brute and emits throttled 'burn' hit events,
    // while NEVER damaging Pyro or Co-op Ally standing right inside the pool.
    brute.contactDamage = 0; // isolate burn_pool DoT from melee contact punches
    const allyHpBefore = ally.hp;
    const pyroHpBefore = pyro.hp;
    sim.setPlayerPosition('p1', burnPools[0]!.x, burnPools[0]!.y);
    sim.setPlayerPosition('p2', burnPools[0]!.x + 15, burnPools[0]!.y);
    const burnEvents: SimEvent[] = [];
    for (let i = 0; i < 30; i++) {
      sim.step(FIXED_DT);
      for (const ev of sim.getEvents()) {
        if (ev.kind === 'hit' && ev.style === 'burn') {
          burnEvents.push(ev);
        }
      }
    }

    expect(brute.hp).toBeLessThan(hpAfterImpact - 20);
    expect(burnEvents.length).toBeGreaterThanOrEqual(1);
    expect(burnEvents.length).toBeLessThanOrEqual(4);
    expect(burnEvents.every((e) => e.kind === 'hit' && e.targetId === brute.id)).toBe(true);
    expect(ally.hp).toBe(allyHpBefore);
    expect(pyro.hp).toBe(pyroHpBefore);

    // Check 10-pellet spread when firing away from zombies
    const simFan = new GameSimulation({
      seed: 102,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      supplyDropIntervalSec: 0,
      mapOverride: makeFlatMap(),
    });
    simFan.addPlayer('p1', 'Pyro2', 'breacher_shotgun');
    simFan.getPlayer('p1')!.evolvedWeaponId = 'hellfire_dragons_breath';
    simFan.setPlayerPosition('p1', 1500, 1500);
    simFan.queueInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    simFan.step(FIXED_DT);
    expect(simFan.getBullets()).toHaveLength(10);
  });

  it('storm_chain_railgun chains lightning across up to 4 zombies within 260px and emits chainLightning', () => {
    const sim = new GameSimulation({
      seed: 202,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      supplyDropIntervalSec: 0,
      mapOverride: makeFlatMap(),
    });

    sim.addPlayer('p1', 'Sniper', 'rail_lance');
    const sniper = sim.getPlayer('p1')!;
    sniper.weaponLevel = 5;
    sniper.evolvedWeaponId = 'storm_chain_railgun';
    sim.setPlayerPosition('p1', 1200, 1500);

    // Line up 5 zombies in a vertical chain spaced 140px apart (well within 260px hop)
    // and 1 zombie 700px away (outside chain range).
    const z0 = sim.spawnZombie('brute', 1350, 1500, { hpScale: 4, attackCooldownSec: 99 });
    const z1 = sim.spawnZombie('brute', 1350, 1360, { hpScale: 4, attackCooldownSec: 99 });
    const z2 = sim.spawnZombie('brute', 1350, 1220, { hpScale: 4, attackCooldownSec: 99 });
    const z3 = sim.spawnZombie('brute', 1350, 1080, { hpScale: 4, attackCooldownSec: 99 });
    const z4 = sim.spawnZombie('brute', 1350, 940, { hpScale: 4, attackCooldownSec: 99 });
    const z5TooMany = sim.spawnZombie('brute', 1350, 800, { hpScale: 4, attackCooldownSec: 99 });
    const zFar = sim.spawnZombie('brute', 2200, 1500, { hpScale: 4, attackCooldownSec: 99 });

    for (const z of [z0, z1, z2, z3, z4, z5TooMany, zFar]) {
      z.speed = 0;
    }

    const expectedChainDamage = Math.round(
      STARTER_WEAPONS.rail_lance.evolution.profile.damage * 0.55,
    );
    const initialHp = z1.hp;

    sim.queueInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });

    let chainEvent: Extract<SimEvent, { kind: 'chainLightning' }> | undefined;
    for (let i = 0; i < 6; i++) {
      sim.step(FIXED_DT);
      const found = sim.getEvents().find(
        (ev): ev is Extract<SimEvent, { kind: 'chainLightning' }> =>
          ev.kind === 'chainLightning',
      );
      if (found) {
        chainEvent = found;
        break;
      }
    }

    expect(chainEvent).toBeDefined();
    expect(chainEvent!.points).toHaveLength(5); // initial target + 4 hops
    expect(z0.hp).toBe(initialHp - STARTER_WEAPONS.rail_lance.evolution.profile.damage);
    expect(z1.hp).toBe(initialHp - expectedChainDamage);
    expect(z2.hp).toBe(initialHp - expectedChainDamage);
    expect(z3.hp).toBe(initialHp - expectedChainDamage);
    expect(z4.hp).toBe(initialHp - expectedChainDamage);
    expect(z5TooMany.hp).toBe(initialHp);
    expect(zFar.hp).toBe(initialHp);
  });

  it('bio_nova_projector slows 0.65x and detonates into a 6-bullet cryo ring without infinite recursion', () => {
    const sim = new GameSimulation({
      seed: 303,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      supplyDropIntervalSec: 0,
      mapOverride: makeFlatMap(),
    });

    sim.addPlayer('p1', 'Chemist', 'cryo_plasma');
    const chemist = sim.getPlayer('p1')!;
    chemist.weaponLevel = 5;
    chemist.evolvedWeaponId = 'bio_nova_projector';
    sim.setPlayerPosition('p1', 1400, 1500);

    const target = sim.spawnZombie('brute', 1490, 1500, {
      hpScale: 4,
      attackCooldownSec: 99,
    });
    const bystander = sim.spawnZombie('brute', 1490, 1565, {
      hpScale: 4,
      attackCooldownSec: 99,
    });
    target.speed = 0;
    bystander.speed = 0;
    const bystanderInitialHp = bystander.hp;

    sim.queueInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    sim.step(FIXED_DT);
    sim.queueInput('p1', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });

    let novaChildrenCount = 0;
    for (let i = 0; i < 8; i++) {
      sim.step(FIXED_DT);
      const children = sim.getBullets().filter((b) => b.isNovaChild);
      if (children.length > 0) {
        novaChildrenCount = children.length;
        break;
      }
    }

    expect(novaChildrenCount).toBe(6);
    expect(target.slowFactor).toBeCloseTo(0.65, 3);
    expect(target.slowTimerSec).toBeGreaterThan(2.0);

    // Let nova children fly out and hit bystander — should NOT spawn more nova children
    for (let i = 0; i < 15; i++) {
      sim.step(FIXED_DT);
    }
    expect(bystander.hp).toBeLessThan(bystanderInitialHp);
    expect(bystander.slowFactor).toBeCloseTo(0.75, 3);
    expect(sim.getBullets().length).toBeLessThanOrEqual(6);
  });
});

describe('Contested Supply Drops', () => {
  it('pickSupplyDropLocation avoids obstacles and stays within inset bounds', () => {
    const grid = new SpatialHashGrid<ObstacleSpatialItem>(128);
    const obstacle = {
      id: 1,
      kind: 'pillar' as const,
      shape: 'circle' as const,
      x: 1500,
      y: 1500,
      r: 180,
    };
    grid.insert({
      id: obstacle.id,
      x: obstacle.x,
      y: obstacle.y,
      radius: obstacle.r,
      obstacle,
    });

    const prng = createPrng(999);
    const minBound = WORLD_EDGE_PADDING + 120;
    const maxBound = WORLD_SIZE - WORLD_EDGE_PADDING - 120;

    for (let i = 0; i < 20; i++) {
      const pos = pickSupplyDropLocation(WORLD_SIZE, grid, prng);
      expect(pos.x).toBeGreaterThanOrEqual(minBound);
      expect(pos.x).toBeLessThanOrEqual(maxBound);
      expect(pos.y).toBeGreaterThanOrEqual(minBound);
      expect(pos.y).toBeLessThanOrEqual(maxBound);
      expect(resolveCircleObstacle({ x: pos.x, y: pos.y, r: 44 }, obstacle)).toBeNull();
    }
  });

  it('progresses from 8s incoming -> landed explosion -> 3.0s capture -> claimed -> cleanup', () => {
    const sim = new GameSimulation({
      seed: 500,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      supplyDropIntervalSec: 0,
      mapOverride: makeFlatMap(),
    });

    sim.addPlayer('p1', 'Capturer', 'pulse_ar');
    sim.setPlayerPosition('p1', 1500, 1500);

    const drop = sim.spawnSupplyDrop(1500, 1500);
    expect(drop.state).toBe('incoming');
    expect(drop.countdownSec).toBe(SUPPLY_DROP_TELEGRAPH_SEC);
    expect(sim.getEvents()).toContainEqual({
      kind: 'supplyDrop',
      phase: 'announced',
      x: 1500,
      y: 1500,
    });

    // Step 8.0s (240 ticks) -> transitions to landed + explosion
    let landedEventSeen = false;
    let landingBlastSeen = false;
    for (let i = 0; i < 245; i++) {
      sim.step(FIXED_DT);
      for (const ev of sim.getEvents()) {
        if (ev.kind === 'supplyDrop' && ev.phase === 'landed') {
          landedEventSeen = true;
        }
        if (ev.kind === 'explosion' && ev.radius === 110 && ev.color === COLORS.playerAmber) {
          landingBlastSeen = true;
        }
      }
      if (drop.state === 'landed') break;
    }

    expect(drop.state).toBe('landed');
    expect(landedEventSeen).toBe(true);
    expect(landingBlastSeen).toBe(true);

    // Step 3.0s (90 ticks) inside capture radius -> transitions to claimed
    let claimedEventSeen = false;
    for (let i = 0; i < 95; i++) {
      sim.step(FIXED_DT);
      for (const ev of sim.getEvents()) {
        if (ev.kind === 'supplyDrop' && ev.phase === 'claimed') {
          claimedEventSeen = true;
          expect(ev.claimedBy).toBe('Capturer');
        }
      }
      if (drop.state === 'claimed') break;
    }

    expect(drop.state).toBe('claimed');
    expect(claimedEventSeen).toBe(true);

    // Snapshot reflects supply drop before cleanup
    expect(sim.buildSnapshot('p1').supplyDrops).toHaveLength(1);

    // Step 2.1s -> claimed drop is removed
    for (let i = 0; i < 63; i++) {
      sim.step(FIXED_DT);
    }
    expect(sim.getSupplyDrops()).toHaveLength(0);
  });

  it('pauses capture in BR when 2 opposing alive players contest the ring simultaneously', () => {
    const sim = new GameSimulation({
      seed: 501,
      mode: 'br',
      difficulty: 'normal',
      supplyDropIntervalSec: 0,
      mapOverride: makeFlatMap(),
    });

    sim.addPlayer('p1', 'Alpha', 'pulse_ar');
    sim.addPlayer('p2', 'Bravo', 'rail_lance');
    sim.setPlayerPosition('p1', 1500, 1500);
    sim.setPlayerPosition('p2', 2200, 1500);

    const drop = sim.spawnSupplyDrop(1500, 1500);
    // Advance past 8s countdown
    for (let i = 0; i < Math.ceil(SUPPLY_DROP_TELEGRAPH_SEC / FIXED_DT) + 1; i++) {
      sim.step(FIXED_DT);
    }
    expect(drop.state).toBe('landed');

    // Solo Alpha captures halfway (1.5s)
    for (let i = 0; i < Math.round((SUPPLY_DROP_CAPTURE_SEC * 0.5) / FIXED_DT); i++) {
      sim.step(FIXED_DT);
    }
    expect(drop.contested).toBe(false);
    expect(drop.capturingPlayerId).toBe('p1');
    const progressBeforeContest = drop.captureProgress;
    expect(progressBeforeContest).toBeGreaterThan(0.4);

    // Bravo steps inside the 85px capture radius -> contested, capture pauses!
    sim.setPlayerPosition('p2', 1500 + SUPPLY_DROP_CAPTURE_RADIUS - 10, 1500);
    for (let i = 0; i < 30; i++) {
      sim.step(FIXED_DT);
    }
    expect(drop.contested).toBe(true);
    expect(drop.capturingPlayerId).toBeUndefined();
    expect(drop.captureProgress).toBeCloseTo(progressBeforeContest, 5);

    // Bravo leaves the ring -> capture resumes and finishes
    sim.setPlayerPosition('p2', 2000, 1500);
    for (let i = 0; i < 60; i++) {
      sim.step(FIXED_DT);
      if (drop.state === 'claimed') break;
    }
    expect(drop.state).toBe('claimed');
    expect(drop.contested).toBe(false);
  });

  it('grants Reward A (instant Weapon Evolution + 35% heal + levelUp) when primary weapon is Lv 4+ and unevolved', () => {
    const sim = new GameSimulation({
      seed: 502,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      supplyDropIntervalSec: 0,
      mapOverride: makeFlatMap(),
    });

    sim.addPlayer('p1', 'Veteran', 'rail_lance');
    const player = sim.getPlayer('p1')!;
    player.weaponLevel = 4;
    player.hp = 40;
    sim.setPlayerPosition('p1', 1500, 1500);

    const drop = sim.spawnSupplyDrop(1500, 1500);
    drop.state = 'landed';
    drop.countdownSec = 0;

    let sawLevelUp = false;
    let sawHeal = false;
    for (let i = 0; i < 95; i++) {
      sim.step(FIXED_DT);
      for (const ev of sim.getEvents()) {
        if (ev.kind === 'levelUp' && ev.playerId === 'p1') sawLevelUp = true;
        if (ev.kind === 'hit' && ev.style === 'heal' && ev.targetId === 'p1') sawHeal = true;
      }
      if (drop.state === 'claimed') break;
    }

    expect(player.evolvedWeaponId).toBe('storm_chain_railgun');
    expect(player.hp).toBe(75);
    expect(sawLevelUp).toBe(true);
    expect(sawHeal).toBe(true);
  });

  it('grants Reward B (Legendary Upgrade Roll + Full Medkit heal) when weapon Lv < 4 or already evolved', () => {
    const offers: Array<{ playerId: string; offer: UpgradeOfferMessage }> = [];
    const sim = new GameSimulation({
      seed: 503,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      supplyDropIntervalSec: 0,
      mapOverride: makeFlatMap(),
      onUpgradeOffer: (playerId, offer) => {
        offers.push({ playerId, offer });
      },
    });

    sim.addPlayer('p1', 'Rookie', 'pulse_ar');
    const player = sim.getPlayer('p1')!;
    player.weaponLevel = 2;
    player.hp = 30;
    sim.setPlayerPosition('p1', 1500, 1500);

    const drop = sim.spawnSupplyDrop(1500, 1500);
    drop.state = 'landed';
    drop.countdownSec = 0;

    let sawHeal = false;
    for (let i = 0; i < 95; i++) {
      sim.step(FIXED_DT);
      for (const ev of sim.getEvents()) {
        if (ev.kind === 'hit' && ev.style === 'heal' && ev.targetId === 'p1') {
          sawHeal = true;
        }
      }
      if (drop.state === 'claimed') break;
    }

    expect(player.evolvedWeaponId).toBeUndefined();
    expect(player.hp).toBe(player.maxHp);
    expect(sawHeal).toBe(true);
    expect(player.upgradeQueue).toHaveLength(1);
    expect(offers).toHaveLength(1);
    expect(offers[0]!.playerId).toBe('p1');
    expect(
      offers[0]!.offer.choices.some(
        (c) => c.rarity === 'legendary' || c.rarity === 'epic',
      ),
    ).toBe(true);

    // Already-evolved Lv 5 player also receives Reward B
    player.weaponLevel = 5;
    player.evolvedWeaponId = 'ricochet_minigun';
    player.hp = 50;
    const drop2 = sim.spawnSupplyDrop(1500, 1500);
    drop2.state = 'landed';
    drop2.countdownSec = 0;
    for (let i = 0; i < 95; i++) {
      sim.step(FIXED_DT);
      if (drop2.state === 'claimed') break;
    }
    expect(player.hp).toBe(player.maxHp);
    expect(player.upgradeQueue).toHaveLength(2);
    expect(offers).toHaveLength(2);
  });

  it('spawns periodic supply drops up to 2 active and honors RoomManager fastSupplyDrop only outside production', () => {
    const sim = new GameSimulation({
      seed: 504,
      mode: 'br',
      difficulty: 'normal',
      supplyDropIntervalSec: 2,
      mapOverride: makeFlatMap(),
    });
    sim.addPlayer('p1', 'Runner', 'pulse_ar');

    for (let i = 0; i < 200; i++) {
      sim.step(FIXED_DT);
    }
    // Over 6.6s with 2s interval, capped at 2 active non-claimed drops
    expect(sim.getSupplyDrops()).toHaveLength(2);

    const rm = new RoomManager({
      roomCodeGenerator: () => 'DROPS',
      seedGenerator: () => 777,
    });
    const host = createMockConnection('c1');
    rm.handleMessage(host, {
      type: 'create_room',
      nickname: 'Host',
      mode: 'coop',
      difficulty: 'normal',
      botCount: 0,
      weaponId: 'pulse_ar',
    });

    const prevEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'test';
      rm.handleMessage(host, {
        type: 'start_match',
        fastSupplyDrop: true,
      } as ClientMessage);
      const room = rm.getRoom('DROPS')!;
      for (let i = 0; i < 125; i++) {
        room.sim!.step(FIXED_DT);
      }
      expect(room.sim!.getSupplyDrops()).toHaveLength(1);
    } finally {
      process.env.NODE_ENV = prevEnv;
      rm.disposeAll();
    }

    const rmProd = new RoomManager({
      roomCodeGenerator: () => 'PRODR',
      seedGenerator: () => 778,
    });
    const prodHost = createMockConnection('c2');
    rmProd.handleMessage(prodHost, {
      type: 'create_room',
      nickname: 'ProdHost',
      mode: 'coop',
      difficulty: 'normal',
      botCount: 0,
      weaponId: 'pulse_ar',
    });
    const prevEnv2 = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      rmProd.handleMessage(prodHost, {
        type: 'start_match',
        fastSupplyDrop: true,
      } as ClientMessage);
      const room = rmProd.getRoom('PRODR')!;
      for (let i = 0; i < 150; i++) {
        room.sim!.step(FIXED_DT);
      }
      expect(room.sim!.getSupplyDrops()).toHaveLength(0);
    } finally {
      process.env.NODE_ENV = prevEnv2;
      rmProd.disposeAll();
    }

    // Verify dist helper check doesn't complain about unused import
    expect(dist(0, 0, 3, 4)).toBe(5);
  });
});
