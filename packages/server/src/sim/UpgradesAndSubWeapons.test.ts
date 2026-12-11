import { describe, expect, it } from 'vitest';
import {
  COLORS,
  FIXED_DT,
  MAX_PRIMARY_WEAPON_LEVEL,
  MAX_SUB_WEAPON_LEVEL,
  MAX_SUB_WEAPON_SLOTS,
  MODIFIER_UPGRADE_IDS,
  PLAYER_BASE_HP,
  PLAYER_BASE_PICKUP_RADIUS,
  PLAYER_BASE_SPEED,
  PLAYER_DASH_COOLDOWN_SEC,
  PLAYER_DASH_SPEED_MULTIPLIER,
  STARTER_WEAPONS,
  SUB_WEAPON_IDS,
  SURVIVAL_UPGRADE_IDS,
  UPGRADE_DEFS,
  WORLD_SIZE,
  ZOMBIE_DEFS,
  createPrng,
  getXpToNextLevel,
  type GeneratedMap,
  type ServerMessage,
  type SimEvent,
  type UpgradeCard,
  type UpgradeOfferMessage,
} from '@openoutburst/shared';
import { RoomManager, type RoomConnection } from '../room/RoomManager.js';
import { GameSimulation } from './GameSimulation.js';
import {
  applyUpgradeCard,
  createInitialMods,
  createInitialSurvivalStacks,
  rollUpgradeOffer,
  type SimPlayerUpgradeTarget,
} from './UpgradeSystem.js';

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

describe('XP Gems, Upgrades, Modifiers & Sub-Weapons', () => {
  it('drops XP gems on zombie & boss death, magnetizes within pickupRadius, and pulls map-wide during Co-op breather', () => {
    const sim = new GameSimulation({
      seed: 1001,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });

    sim.addPlayer('p1', 'Collector', 'rail_lance');
    sim.setPlayerPosition('p1', 1500, 1500);

    // Spawn a shambler nearby within pickup radius and kill it
    const shambler = sim.spawnZombie('shambler', 1555, 1500);
    sim.queueInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });

    // Rail lance deals 62 dmg > shambler 45 HP -> kills on hit, drops 1 XP gem
    for (let i = 0; i < 4; i++) {
      sim.step(FIXED_DT);
      if (shambler.hp <= 0) break;
    }
    expect(shambler.hp).toBe(0);
    expect(sim.getXpOrbs().length).toBeGreaterThanOrEqual(1);
    const snapWithOrbs = sim.buildSnapshot('p1');
    expect(snapWithOrbs.xpOrbs.length).toBeGreaterThanOrEqual(1);

    // Step enough ticks for magnetic pickup inside 90px pickupRadius
    sim.queueInput('p1', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });
    for (let i = 0; i < 12; i++) {
      sim.step(FIXED_DT);
    }

    expect(sim.getXpOrbs()).toHaveLength(0);
    expect(sim.getPlayer('p1')!.xp).toBe(ZOMBIE_DEFS.shambler.xpValue);

    // Mini-boss drops 6 gems splitting xpValue
    const mini = sim.spawnZombie('brute', 2200, 1500, { isMiniBoss: true });
    mini.hp = 10;
    sim.setPlayerPosition('p1', 2130, 1500);
    sim.queueInput('p1', {
      seq: 3,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    for (let i = 0; i < 40; i++) {
      sim.step(FIXED_DT);
      if (mini.hp <= 0) break;
    }
    // Wait until orbs exist and move player far away
    expect(mini.hp).toBe(0);
    expect(sim.getXpOrbs()).toHaveLength(6);
    const totalMiniXp = sim.getXpOrbs().reduce((sum, o) => sum + o.value, 0);
    expect(totalMiniXp).toBe(ZOMBIE_DEFS.brute.xpValue);

    // Test Co-op wave breather global magnet across the map
    const breatherSim = new GameSimulation({
      seed: 1002,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: true,
      mapOverride: makeFlatMap(),
    });
    breatherSim.addPlayer('p1', 'BreatherPlayer', 'rail_lance');
    breatherSim.setPlayerPosition('p1', 2200, 2400);

    // Step until all Wave 1 zombies spawn at/move to (2400, 2400) and get killed from 200px away
    // (outside 90px pickupRadius so XP orbs remain on the ground until breather activates).
    for (let i = 0; i < 400; i++) {
      for (const z of breatherSim.getZombies()) {
        z.x = 2400;
        z.y = 2400;
        z.hp = 1;
      }
      breatherSim.queueInput('p1', {
        seq: i + 1,
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        firing: breatherSim.getZombies().length > 0,
        dashPressed: false,
      });
      breatherSim.step(FIXED_DT);
      if (breatherSim.getWaveState().inBreather) {
        break;
      }
    }

    expect(breatherSim.getWaveState().inBreather).toBe(true);
    const orbsAtBreatherStart = breatherSim.getXpOrbs();
    expect(orbsAtBreatherStart.length).toBeGreaterThan(0);

    // Move player far across the map and verify global breather magnet pulls orbs toward player
    breatherSim.setPlayerPosition('p1', 400, 400);
    breatherSim.queueInput('p1', {
      seq: 999,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });
    const startDist = Math.hypot(
      orbsAtBreatherStart[0]!.x - 400,
      orbsAtBreatherStart[0]!.y - 400,
    );
    breatherSim.step(FIXED_DT);
    if (breatherSim.getXpOrbs().length > 0) {
      const nextDist = Math.hypot(
        breatherSim.getXpOrbs()[0]!.x - 400,
        breatherSim.getXpOrbs()[0]!.y - 400,
      );
      expect(nextDist).toBeLessThan(startDist);
    }
  });

  it('levels up along XP curve, queues multi-level offers, and enforces server-side pick_upgrade validation', () => {
    const offers: UpgradeOfferMessage[] = [];
    const sim = new GameSimulation({
      seed: 1003,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap(),
      onUpgradeOffer: (_playerId, offer) => {
        offers.push(offer);
      },
    });
    sim.addPlayer('p1', 'Leveler', 'pulse_ar');

    const lv1Need = getXpToNextLevel(1);
    const lv2Need = getXpToNextLevel(2);
    expect(sim.getPlayer('p1')!.xpToNext).toBe(lv1Need);

    // Grant enough XP for 2 level-ups at once
    sim.grantXp('p1', lv1Need + lv2Need + 5);

    const p1 = sim.getPlayer('p1')!;
    expect(p1.level).toBe(3);
    expect(p1.xp).toBe(5);
    expect(p1.xpToNext).toBe(getXpToNextLevel(3));
    expect(p1.upgradeQueue).toHaveLength(2);
    expect(offers).toHaveLength(2);
    expect(offers[0]!.queueCount).toBe(1);
    expect(offers[1]!.queueCount).toBe(2);

    // Reject invalid option index
    expect(sim.pickUpgrade('p1', 3).ok).toBe(false);
    expect(sim.pickUpgrade('p1', -1).ok).toBe(false);
    expect(p1.upgradeQueue).toHaveLength(2);

    // Valid pick advances queue and emits nextOffer
    const firstPick = sim.pickUpgrade('p1', 0);
    expect(firstPick.ok).toBe(true);
    expect(firstPick.nextOffer).toBeDefined();
    expect(firstPick.nextOffer!.queueCount).toBe(1);
    expect(p1.upgradeQueue).toHaveLength(1);

    const secondPick = sim.pickUpgrade('p1', 1);
    expect(secondPick.ok).toBe(true);
    expect(secondPick.nextOffer).toBeUndefined();
    expect(p1.upgradeQueue).toHaveLength(0);

    // Empty queue rejected
    expect(sim.pickUpgrade('p1', 0).ok).toBe(false);
  });

  it('wires RoomManager upgrade_offer and pick_upgrade validation end-to-end', () => {
    const mgr = new RoomManager({ seedGenerator: () => 777 });
    const host = createMockConnection('host');

    mgr.handleMessage(host, {
      type: 'create_room',
      nickname: 'Host',
      mode: 'coop',
      difficulty: 'normal',
      botCount: 0,
      weaponId: 'pulse_ar',
    });
    const code = (host.messages.find((m) => m.type === 'room_state') as { roomCode: string })
      .roomCode;

    // Picking before match starts returns INVALID_UPGRADE
    mgr.handleMessage(host, { type: 'pick_upgrade', optionIndex: 0 });
    expect(host.messages.some((m) => m.type === 'error' && m.code === 'INVALID_UPGRADE')).toBe(
      true,
    );

    mgr.handleMessage(host, { type: 'start_match' });
    const room = mgr.getRoom(code)!;

    // Empty queue pick returns INVALID_UPGRADE
    host.messages.length = 0;
    mgr.handleMessage(host, { type: 'pick_upgrade', optionIndex: 0 });
    expect(host.messages.some((m) => m.type === 'error' && m.code === 'INVALID_UPGRADE')).toBe(
      true,
    );

    // Grant XP -> sends upgrade_offer -> valid pick_upgrade clears queue without error
    host.messages.length = 0;
    room.sim!.grantXp('host', getXpToNextLevel(1));
    const offerMsg = host.messages.find((m) => m.type === 'upgrade_offer');
    expect(offerMsg).toBeDefined();

    host.messages.length = 0;
    mgr.handleMessage(host, { type: 'pick_upgrade', optionIndex: 1 });
    expect(host.messages.some((m) => m.type === 'error')).toBe(false);
    expect(room.sim!.getPlayer('host')!.upgradeQueue).toHaveLength(0);

    mgr.disposeAll();
  });

  it('respects upgrade roll caps: 3 sub-weapon slots, Lv 5 primary cap, evolution at Lv 5, and legendaryOnly fallback', () => {
    const prng = createPrng(999);
    const target: SimPlayerUpgradeTarget = {
      weaponId: 'pulse_ar',
      weaponLevel: 1,
      subWeapons: [
        { id: 'orbiting_sawblades', level: 1 },
        { id: 'auto_turret_drone', level: 1 },
        { id: 'pulse_nova', level: 1 },
      ],
      mods: createInitialMods(),
      survivalStacks: createInitialSurvivalStacks(),
      upgradeQueue: [],
      hp: PLAYER_BASE_HP,
      maxHp: PLAYER_BASE_HP,
      shield: 0,
      maxShield: 0,
      speedMultiplier: 1,
      dashMaxCooldownSec: PLAYER_DASH_COOLDOWN_SEC,
      dashDistanceMultiplier: 1,
      pickupRadius: PLAYER_BASE_PICKUP_RADIUS,
    };

    // With 3 sub-weapons owned, toxic_mortar_pod must never be offered, while existing ones show Lv 2
    expect(target.subWeapons).toHaveLength(MAX_SUB_WEAPON_SLOTS);
    for (let i = 0; i < 40; i++) {
      const offer = rollUpgradeOffer(target, prng);
      const ids = offer.map((c) => c.id);
      expect(new Set(ids).size).toBe(3);
      expect(ids).not.toContain('toxic_mortar_pod');
      expect(ids).not.toContain('weapon_evolution');
      for (const card of offer) {
        if (card.id === 'weapon_tier') {
          expect(card.title).toBe('Pulse AR Lv 2');
        }
        if (card.id === 'orbiting_sawblades') {
          expect(card.title).toBe('Orbiting Sawblades Lv 2');
        }
      }
    }

    // At Lv 5 primary without evolution, weapon_tier is gone and weapon_evolution is eligible
    target.weaponLevel = MAX_PRIMARY_WEAPON_LEVEL;
    let sawEvolution = false;
    for (let i = 0; i < 40; i++) {
      const offer = rollUpgradeOffer(target, prng, { legendaryOnly: true });
      expect(offer.some((c) => c.id === 'weapon_tier')).toBe(false);
      const evo = offer.find((c) => c.id === 'weapon_evolution');
      if (evo) {
        sawEvolution = true;
        expect(evo.rarity).toBe('legendary');
        expect(evo.title).toBe(STARTER_WEAPONS.pulse_ar.evolution.name);
        expect(evo.description).toBe(STARTER_WEAPONS.pulse_ar.evolution.summary);
      }
    }
    expect(sawEvolution).toBe(true);

    // Max everything -> legendaryOnly falls back cleanly to stim_pack
    target.evolvedWeaponId = 'ricochet_minigun';
    for (const sw of target.subWeapons) {
      sw.level = MAX_SUB_WEAPON_LEVEL;
    }
    for (const modId of MODIFIER_UPGRADE_IDS) {
      target.mods[modId] = UPGRADE_DEFS[modId].maxStacks;
    }
    for (const survId of SURVIVAL_UPGRADE_IDS) {
      target.survivalStacks[survId] = UPGRADE_DEFS[survId].maxStacks;
    }
    const maxedOffer = rollUpgradeOffer(target, prng, { legendaryOnly: true });
    expect(maxedOffer).toHaveLength(3);
    expect(maxedOffer.every((c) => c.id === 'stim_pack')).toBe(true);
    // Ensure SUB_WEAPON_IDS referenced cleanly
    expect(SUB_WEAPON_IDS).toHaveLength(4);
  });

  it('applies all 7 bullet-hell modifiers correctly in simulation', () => {
    // 1. Multishot + Overclocked Crits
    const sim = new GameSimulation({
      seed: 2001,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });
    sim.addPlayer('p1', 'Modder', 'pulse_ar');
    const p1 = sim.getPlayer('p1')!;
    applyUpgradeCard(p1, makeUpgradeCard('multishot'));
    applyUpgradeCard(p1, makeUpgradeCard('multishot'));
    applyUpgradeCard(p1, makeUpgradeCard('overclocked_crits'));
    applyUpgradeCard(p1, makeUpgradeCard('overclocked_crits'));
    applyUpgradeCard(p1, makeUpgradeCard('overclocked_crits'));
    applyUpgradeCard(p1, makeUpgradeCard('overclocked_crits')); // 4 stacks -> 60% crit, 3.1x

    sim.setPlayerPosition('p1', 500, 1500);
    sim.queueInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    sim.step(FIXED_DT);

    // Pulse AR base 1 pellet + 2 multishot = 3 pellets, damage scaled by 1 / (1 + 0.14 * 2)
    const fired = sim.getBullets().filter((b) => b.ownerId === 'p1');
    expect(fired).toHaveLength(3);
    expect(fired[0]!.damage).toBe(Math.round(18 / 1.28));

    // Check crit event against high-HP brute
    const brute = sim.spawnZombie('brute', 650, 1500, { hpScale: 10 });
    let sawCrit = false;
    for (let i = 0; i < 45; i++) {
      sim.queueInput('p1', {
        seq: i + 2,
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        firing: true,
        dashPressed: false,
      });
      sim.step(FIXED_DT);
      if (sim.getEvents().some((e) => e.kind === 'hit' && e.style === 'crit')) {
        sawCrit = true;
        break;
      }
    }
    expect(sawCrit).toBe(true);
    expect(brute.hp).toBeLessThan(brute.maxHp);

    // 2. Ricochet + Piercing
    const ricSim = new GameSimulation({
      seed: 2002,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap({
        obstacles: [
          { id: 1, kind: 'barricade', shape: 'rect', x: 640, y: 1400, w: 30, h: 200 },
        ],
      }),
    });
    ricSim.addPlayer('p1', 'Bouncer', 'pulse_ar');
    applyUpgradeCard(ricSim.getPlayer('p1')!, makeUpgradeCard('ricochet'));
    applyUpgradeCard(ricSim.getPlayer('p1')!, makeUpgradeCard('piercing'));
    ricSim.setPlayerPosition('p1', 560, 1500);
    ricSim.queueInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    ricSim.step(FIXED_DT);
    const bounceBullet = ricSim.getBullets()[0]!;
    expect(bounceBullet.ricochetRemaining).toBe(1);
    expect(bounceBullet.pierceRemaining).toBe(1);
    ricSim.queueInput('p1', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });
    for (let i = 0; i < 6; i++) {
      ricSim.step(FIXED_DT);
    }
    // Bullet bounced back off barricade (vx < 0) and is still alive
    expect(ricSim.getBullets()).toHaveLength(1);
    expect(ricSim.getBullets()[0]!.vx).toBeLessThan(0);

    // Piercing hits 2 aligned zombies
    const zA = ricSim.spawnZombie('brute', 480, 1500);
    const zB = ricSim.spawnZombie('brute', 420, 1500);
    for (let i = 0; i < 12; i++) {
      ricSim.step(FIXED_DT);
    }
    expect(zA.hp).toBeLessThan(zA.maxHp);
    expect(zB.hp).toBeLessThan(zB.maxHp);

    // 3. Explosive Rounds
    const expSim = new GameSimulation({
      seed: 2003,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });
    expSim.addPlayer('p1', 'Bomber', 'pulse_ar');
    applyUpgradeCard(expSim.getPlayer('p1')!, makeUpgradeCard('explosive_rounds'));
    expSim.setPlayerPosition('p1', 500, 1500);
    const targetZ = expSim.spawnZombie('brute', 570, 1500);
    const nearbyZ = expSim.spawnZombie('brute', 610, 1520);
    expSim.queueInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    let sawExplosion = false;
    for (let i = 0; i < 6; i++) {
      expSim.step(FIXED_DT);
      if (expSim.getEvents().some((e) => e.kind === 'explosion')) {
        sawExplosion = true;
      }
      expSim.queueInput('p1', {
        seq: i + 2,
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        firing: false,
        dashPressed: false,
      });
    }
    expect(sawExplosion).toBe(true);
    expect(targetZ.hp).toBe(targetZ.maxHp - 18);
    expect(nearbyZ.hp).toBe(nearbyZ.maxHp - Math.round(18 * 0.35));

    // 4. Homing Guidance
    const homSim = new GameSimulation({
      seed: 2004,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });
    homSim.addPlayer('p1', 'Seeker', 'pulse_ar');
    applyUpgradeCard(homSim.getPlayer('p1')!, makeUpgradeCard('homing_guidance'));
    applyUpgradeCard(homSim.getPlayer('p1')!, makeUpgradeCard('homing_guidance'));
    homSim.setPlayerPosition('p1', 500, 1500);
    // Zombie offset vertically by 65px (straight shot misses by >34px) while player aims straight right (angle = 0)
    const offAxisZombie = homSim.spawnZombie('brute', 760, 1435);
    homSim.queueInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    homSim.step(FIXED_DT);
    homSim.queueInput('p1', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });
    for (let i = 0; i < 18; i++) {
      homSim.step(FIXED_DT);
      if (offAxisZombie.hp < offAxisZombie.maxHp) break;
    }
    expect(offAxisZombie.hp).toBeLessThan(offAxisZombie.maxHp);

    // 5. Split-Shot
    const splitSim = new GameSimulation({
      seed: 2005,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });
    splitSim.addPlayer('p1', 'Splitter', 'rail_lance');
    applyUpgradeCard(splitSim.getPlayer('p1')!, makeUpgradeCard('split_shot'));
    splitSim.setPlayerPosition('p1', 500, 1500);
    const primaryTarget = splitSim.spawnZombie('brute', 600, 1500, { hpScale: 5 });
    splitSim.queueInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
      dashPressed: false,
    });
    splitSim.step(FIXED_DT);
    splitSim.queueInput('p1', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });
    for (let i = 0; i < 4; i++) {
      splitSim.step(FIXED_DT);
      if (primaryTarget.hp < primaryTarget.maxHp) break;
    }
    // Struck once for 62, spawned 2 split shards that do NOT re-hit primaryTarget
    expect(primaryTarget.hp).toBe(primaryTarget.maxHp - 62);
    const splitShards = splitSim.getBullets().filter((b) => b.isSplitChild);
    expect(splitShards).toHaveLength(2);
    expect(splitShards[0]!.damage).toBe(Math.round(62 * 0.45));
    expect(splitShards[0]!.hitTargetIds.has(`z:${primaryTarget.id}`)).toBe(true);
  });

  it('runs all 4 auto-firing sub-weapons accurately', () => {
    // 1. Orbiting Sawblades
    const sawSim = new GameSimulation({
      seed: 3001,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });
    sawSim.addPlayer('p1', 'Sawer', 'pulse_ar');
    applyUpgradeCard(sawSim.getPlayer('p1')!, makeUpgradeCard('orbiting_sawblades'));
    sawSim.setPlayerPosition('p1', 1500, 1500);
    const sawZombie = sawSim.spawnZombie('brute', 1574, 1500);
    for (let i = 0; i < 15; i++) {
      sawSim.step(FIXED_DT);
    }
    expect(sawZombie.hp).toBeLessThan(sawZombie.maxHp);

    // 2. Auto-Turret Drone
    const droneSim = new GameSimulation({
      seed: 3002,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });
    droneSim.addPlayer('p1', 'Droner', 'pulse_ar');
    applyUpgradeCard(droneSim.getPlayer('p1')!, makeUpgradeCard('auto_turret_drone'));
    droneSim.setPlayerPosition('p1', 1500, 1500);
    const droneZombie = droneSim.spawnZombie('brute', 1750, 1500);
    droneSim.step(FIXED_DT);
    expect(droneSim.getBullets().some((b) => b.color === COLORS.playerCyan)).toBe(true);
    for (let i = 0; i < 12; i++) {
      droneSim.step(FIXED_DT);
    }
    expect(droneZombie.hp).toBe(droneZombie.maxHp - 14);

    // 3. Pulse Nova (damages zombies, knocks back 75px, clears enemy bullets, emits pulseNova)
    const novaSim = new GameSimulation({
      seed: 3004,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });
    novaSim.addPlayer('p1', 'Nova', 'pulse_ar');
    novaSim.setPlayerPosition('p1', 1500, 1500);
    const spitter = novaSim.spawnZombie('spitter', 1590, 1500, { attackCooldownSec: 0 });
    novaSim.step(FIXED_DT);
    expect(novaSim.getBullets().some((b) => b.faction !== 'player')).toBe(true);

    applyUpgradeCard(novaSim.getPlayer('p1')!, makeUpgradeCard('pulse_nova'));
    const startZombieX = spitter.x;
    novaSim.step(FIXED_DT);

    const pulseEvents = novaSim
      .getEvents()
      .filter((e): e is Extract<SimEvent, { kind: 'pulseNova' }> => e.kind === 'pulseNova');
    expect(pulseEvents).toHaveLength(1);
    expect(pulseEvents[0]!.radius).toBe(145);
    expect(spitter.hp).toBe(spitter.maxHp - 24);
    expect(spitter.x).toBeGreaterThan(startZombieX + 50);
    expect(novaSim.getBullets().filter((b) => b.faction !== 'player')).toHaveLength(0);

    // 4. Toxic Mortar Pod
    const mortarSim = new GameSimulation({
      seed: 3005,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });
    mortarSim.addPlayer('p1', 'Mortarer', 'pulse_ar');
    applyUpgradeCard(mortarSim.getPlayer('p1')!, makeUpgradeCard('toxic_mortar_pod'));
    mortarSim.setPlayerPosition('p1', 1500, 1500);
    const soloZ = mortarSim.spawnZombie('brute', 1750, 1500);
    // Cluster of 3 zombies within mortar radius
    const c1 = mortarSim.spawnZombie('brute', 1500, 1800);
    const c2 = mortarSim.spawnZombie('brute', 1525, 1810);
    const c3 = mortarSim.spawnZombie('brute', 1480, 1790);

    mortarSim.step(FIXED_DT);
    expect(mortarSim.getPendingFriendlyMortars()).toHaveLength(1);

    let sawAcidExplosion = false;
    for (let i = 0; i < 25; i++) {
      mortarSim.step(FIXED_DT);
      if (
        mortarSim
          .getEvents()
          .some((e) => e.kind === 'explosion' && e.color === COLORS.zombieAcidLime)
      ) {
        sawAcidExplosion = true;
      }
    }
    expect(sawAcidExplosion).toBe(true);
    expect(c1.hp).toBe(c1.maxHp - 36);
    expect(c2.hp).toBe(c2.maxHp - 36);
    expect(c3.hp).toBe(c3.maxHp - 36);
    expect(soloZ.hp).toBe(soloZ.maxHp);
  });

  it('applies all 5 survival upgrades and Nano-Shield 5s regeneration', () => {
    const sim = new GameSimulation({
      seed: 4001,
      mode: 'coop',
      difficulty: 'normal',
      autoWaves: false,
      mapOverride: makeFlatMap(),
    });
    sim.addPlayer('p1', 'Survivor', 'pulse_ar');
    const p1 = sim.getPlayer('p1')!;
    p1.hp = 50;

    // 1. Stim Pack: +25 maxHp (125) and heal 35% of new maxHp (round(125 * 0.35) = 44 -> hp = 94)
    const stimRes = applyUpgradeCard(p1, makeUpgradeCard('stim_pack'));
    expect(p1.maxHp).toBe(PLAYER_BASE_HP + 25);
    expect(p1.hp).toBe(50 + Math.round(125 * 0.35));
    expect(stimRes.healAmount).toBe(Math.round(125 * 0.35));

    // 2. Adrenaline Boots: speedMultiplier *= 1.12
    applyUpgradeCard(p1, makeUpgradeCard('adrenaline_boots'));
    expect(p1.speedMultiplier).toBeCloseTo(1.12, 5);
    const startX = p1.x;
    sim.queueInput('p1', {
      seq: 1,
      moveX: 1,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });
    sim.step(FIXED_DT);
    expect(p1.x - startX).toBeCloseTo(PLAYER_BASE_SPEED * 1.12 * FIXED_DT, 3);

    // 3. Phase Thrusters: dashMaxCooldownSec *= 0.8 & dashDistanceMultiplier *= 1.15
    applyUpgradeCard(p1, makeUpgradeCard('phase_thrusters'));
    expect(p1.dashMaxCooldownSec).toBeCloseTo(PLAYER_DASH_COOLDOWN_SEC * 0.8, 5);
    expect(p1.dashDistanceMultiplier).toBeCloseTo(1.15, 5);
    const beforeDashX = p1.x;
    sim.queueInput('p1', {
      seq: 2,
      moveX: 1,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: true,
    });
    sim.step(FIXED_DT);
    expect(p1.dashCooldownSec).toBeCloseTo(PLAYER_DASH_COOLDOWN_SEC * 0.8, 4);
    expect(p1.x - beforeDashX).toBeCloseTo(
      PLAYER_BASE_SPEED * 1.12 * PLAYER_DASH_SPEED_MULTIPLIER * 1.15 * FIXED_DT,
      3,
    );

    // 4. Graviton Magnet: pickupRadius = round(pickupRadius * 1.45)
    applyUpgradeCard(p1, makeUpgradeCard('graviton_magnet'));
    expect(p1.pickupRadius).toBe(Math.round(PLAYER_BASE_PICKUP_RADIUS * 1.45));

    // 5. Nano-Shield: +20 maxShield & +20 shield, regens at 12/s after 5.0s without taking damage
    applyUpgradeCard(p1, makeUpgradeCard('nano_shield'));
    expect(p1.maxShield).toBe(20);
    expect(p1.shield).toBe(20);

    // Verify snapshot includes new fields
    const snap = sim.buildSnapshot('p1').players[0]!;
    expect(snap.maxShield).toBe(20);
    expect(snap.speedMultiplier).toBeCloseTo(1.12, 3);
    expect(snap.dashDistanceMultiplier).toBeCloseTo(1.15, 3);
    expect(snap.mods).toBeDefined();

    // Wait out dash i-frames then take zombie hit to break shield and reset timer
    sim.queueInput('p1', {
      seq: 3,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });
    for (let i = 0; i < 10; i++) {
      sim.step(FIXED_DT);
    }
    const hitter = sim.spawnZombie('brute', p1.x, p1.y);
    sim.step(FIXED_DT);
    expect(p1.shield).toBe(0);
    expect(p1.timeSinceDamageSec).toBeCloseTo(0, 5);

    // Move zombie away so player takes no damage for 4.5s -> still 0 shield
    hitter.x = 2900;
    hitter.y = 2900;
    for (let i = 0; i < 135; i++) {
      sim.step(FIXED_DT);
    }
    expect(p1.shield).toBe(0);

    // Advance 1.0s more (past 5.0s delay -> ~0.5s of regen at 12/s)
    for (let i = 0; i < 30; i++) {
      sim.step(FIXED_DT);
    }
    expect(p1.shield).toBeGreaterThan(4);
    expect(p1.shield).toBeLessThanOrEqual(20);

    // Advance 2.0s more -> capped at maxShield (20)
    for (let i = 0; i < 60; i++) {
      sim.step(FIXED_DT);
    }
    expect(p1.shield).toBe(20);
  });
});
