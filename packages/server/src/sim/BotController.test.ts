import { describe, expect, it } from 'vitest';
import {
  BR_MEDKIT_HEAL_RATIO,
  FIXED_DT,
  MAX_PLAYERS_PER_ROOM,
  PLAYER_BASE_HP,
  SPATIAL_CELL_SIZE,
  SpatialHashGrid,
  UPGRADE_DEFS,
  WORLD_SIZE,
  createPrng,
  dist,
  type GeneratedMap,
  type StormState,
  type UpgradeCard,
} from '@openoutburst/shared';
import {
  BOT_CALLSIGNS,
  chooseBotUpgradeIndex,
  computeBotInput,
  type BotContext,
} from './BotController.js';
import {
  GameSimulation,
  type SimPickup,
  type SimPlayer,
  type SimProjectile,
  type SimXpOrb,
} from './GameSimulation.js';
import type { StormPhaseSpec } from './StormController.js';
import type { ObstacleSpatialItem, SimZombie } from './ZombieController.js';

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

function makeCard(id: keyof typeof UPGRADE_DEFS): UpgradeCard {
  const def = UPGRADE_DEFS[id];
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

describe('Battle Royale AI Bot Controller (Milestone 4.2)', () => {
  it('spawns bots with [BOT] callsigns, isBot=true, and clamps total combatants at MAX_PLAYERS_PER_ROOM', () => {
    const sim = new GameSimulation({
      seed: 4201,
      mode: 'br',
      difficulty: 'normal',
      autoWaves: false,
      supplyDropIntervalSec: 0,
    });

    sim.addPlayer('human_1', 'HumanAce', 'pulse_ar');
    sim.addBots(7);

    const players = sim.getPlayers();
    expect(players).toHaveLength(8);
    const bots = players.filter((p) => p.isBot);
    expect(bots).toHaveLength(7);
    for (const bot of bots) {
      expect(bot.id.startsWith('bot_')).toBe(true);
      expect(bot.nickname.startsWith('[BOT]')).toBe(true);
      expect(BOT_CALLSIGNS as readonly string[]).toContain(bot.nickname);
    }

    // Clamp further addBots calls to MAX_PLAYERS_PER_ROOM = 12
    sim.addBots(15);
    expect(sim.getPlayers()).toHaveLength(MAX_PLAYERS_PER_ROOM);
    expect(sim.getPlayers().filter((p) => p.isBot)).toHaveLength(
      MAX_PLAYERS_PER_ROOM - 1,
    );

    // Negative / zero count is a safe no-op
    sim.addBots(-3);
    expect(sim.getPlayers()).toHaveLength(MAX_PLAYERS_PER_ROOM);
  });

  it('steers bots outside the storm inward toward the safe circle until inside', () => {
    const fastStorm: readonly StormPhaseSpec[] = [
      { phase: 1, waitSec: 0, shrinkSec: 0.2, targetRadius: 400, dps: 2 },
      { phase: 2, waitSec: 30, shrinkSec: 30, targetRadius: 150, dps: 5 },
    ];
    const sim = new GameSimulation({
      seed: 4202,
      mode: 'br',
      difficulty: 'normal',
      autoWaves: false,
      autoSpawns: false,
      supplyDropIntervalSec: 0,
      stormPhases: fastStorm,
      mapOverride: makeFlatMap(),
    });

    sim.addPlayer('anchor', 'Anchor', 'pulse_ar');
    sim.setPlayerPosition('anchor', 1500, 1500);
    sim.addBots(1);

    // Let storm shrink to 400px radius
    for (let i = 0; i < 8; i++) {
      sim.step(FIXED_DT);
    }

    const storm = sim.getStormController()!;
    const circle = storm.getCurrentCircle();
    expect(circle.radius).toBeLessThanOrEqual(410);

    const bot = sim.getPlayers().find((p) => p.isBot)!;
    // Place bot clearly outside the safe circle
    sim.setPlayerPosition(bot.id, circle.x + circle.radius + 260, circle.y);
    bot.maxHp = 5000;
    bot.hp = 5000;
    expect(storm.isOutsideStorm(bot.x, bot.y)).toBe(true);

    const startDist = dist(bot.x, bot.y, circle.x, circle.y);
    for (let i = 0; i < 60; i++) {
      sim.step(FIXED_DT);
    }

    const endDist = dist(bot.x, bot.y, circle.x, circle.y);
    expect(endDist).toBeLessThan(startDist - 250);
    expect(storm.isOutsideStorm(bot.x, bot.y)).toBe(false);
  });

  it('seeks Medkits when damaged to heal and moves toward landed Supply Drops', () => {
    const medkitSim = new GameSimulation({
      seed: 4203,
      mode: 'br',
      difficulty: 'normal',
      pvpGraceSec: 60,
      autoWaves: false,
      autoSpawns: false,
      supplyDropIntervalSec: 0,
      mapOverride: makeFlatMap(),
    });
    medkitSim.addBots(1);
    const bot = medkitSim.getPlayers()[0]!;
    medkitSim.setPlayerPosition(bot.id, 1400, 1500);
    bot.hp = 45; // < 75% of 100
    medkitSim.spawnPickup('medkit', 1640, 1500);

    for (let i = 0; i < 45; i++) {
      medkitSim.step(FIXED_DT);
    }

    expect(medkitSim.getPickups()).toHaveLength(0);
    expect(bot.hp).toBe(45 + Math.round(PLAYER_BASE_HP * BR_MEDKIT_HEAL_RATIO));

    // Supply Drop seeking
    const dropSim = new GameSimulation({
      seed: 4204,
      mode: 'br',
      difficulty: 'normal',
      pvpGraceSec: 60,
      autoWaves: false,
      autoSpawns: false,
      supplyDropIntervalSec: 0,
      mapOverride: makeFlatMap(),
    });
    dropSim.addBots(1);
    const dropBot = dropSim.getPlayers()[0]!;
    dropSim.setPlayerPosition(dropBot.id, 1300, 1500);
    const drop = dropSim.spawnSupplyDrop(1650, 1500);
    drop.state = 'landed';
    drop.countdownSec = 0;

    const initialDist = dist(dropBot.x, dropBot.y, drop.x, drop.y);
    for (let i = 0; i < 45; i++) {
      dropSim.step(FIXED_DT);
    }

    const finalDist = dist(dropBot.x, dropBot.y, drop.x, drop.y);
    expect(finalDist).toBeLessThan(initialDist - 200);
    expect(drop.captureProgress).toBeGreaterThan(0);
  });

  it('triggers dashPressed perpendicular to an incoming threatening bullet trajectory', () => {
    const sim = new GameSimulation({
      seed: 4205,
      mode: 'br',
      difficulty: 'normal',
      pvpGraceSec: 0,
      autoWaves: false,
      autoSpawns: false,
      supplyDropIntervalSec: 0,
      mapOverride: makeFlatMap(),
    });
    sim.addBots(1);
    const bot = sim.getPlayers()[0]!;
    sim.setPlayerPosition(bot.id, 1500, 1500);

    const playerGrid = new SpatialHashGrid<SimPlayer>(SPATIAL_CELL_SIZE);
    playerGrid.insert(bot);
    const zombieGrid = new SpatialHashGrid<SimZombie>(SPATIAL_CELL_SIZE);
    const obstacleGrid = new SpatialHashGrid<ObstacleSpatialItem>(SPATIAL_CELL_SIZE);
    const pickupGrid = new SpatialHashGrid<SimPickup>(SPATIAL_CELL_SIZE);
    const xpOrbGrid = new SpatialHashGrid<SimXpOrb>(SPATIAL_CELL_SIZE);
    const bulletGrid = new SpatialHashGrid<SimProjectile>(SPATIAL_CELL_SIZE);

    // Bullet 80px to the left heading straight east (+X) at 700 px/s
    const incomingBullet: SimProjectile = {
      id: 99,
      ownerId: 'zombie:1',
      faction: 'zombie',
      x: 1420,
      y: 1500,
      vx: 700,
      vy: 0,
      radius: 6,
      damage: 20,
      color: 0x4ade80,
      remainingRange: 400,
      pierceRemaining: 0,
      ricochetRemaining: 0,
      knockback: 0,
      slowFactor: 1,
      slowDurationSec: 0,
      hitTargetIds: new Set<string>(),
      homingStacks: 0,
      explosiveStacks: 0,
      splitStacks: 0,
      critStacks: 0,
      isSplitChild: false,
      isNovaChild: false,
    };
    bulletGrid.insert(incomingBullet);

    const storm: StormState = {
      phase: 1,
      currentX: 1500,
      currentY: 1500,
      currentRadius: 1200,
      nextX: 1500,
      nextY: 1500,
      nextRadius: 1000,
      shrinking: false,
      phaseTimeRemainingSec: 20,
      dps: 5,
    };

    const ctx: BotContext = {
      worldSize: WORLD_SIZE,
      mode: 'br',
      graceRemainingSec: 0,
      storm,
      playerGrid,
      zombieGrid,
      obstacleGrid,
      pickupGrid,
      xpOrbGrid,
      bulletGrid,
      supplyDrops: [],
      prng: createPrng(123),
      tick: 10,
    };

    const input = computeBotInput(bot, ctx);
    expect(input.dashPressed).toBe(true);
    // Movement must be perpendicular to bullet velocity (700, 0) -> moveX ~ 0, |moveY| ~ 1
    expect(Math.abs(input.moveX)).toBeLessThan(0.15);
    expect(Math.abs(input.moveY)).toBeGreaterThan(0.9);
  });

  it('kites and shoots zombies during grace without hurting rivals, then engages rivals once grace expires', () => {
    const sim = new GameSimulation({
      seed: 4206,
      mode: 'br',
      difficulty: 'normal',
      pvpGraceSec: 1.0,
      autoWaves: false,
      autoSpawns: false,
      supplyDropIntervalSec: 0,
      mapOverride: makeFlatMap(),
    });

    sim.addPlayer('rival', 'RivalHuman', 'pulse_ar');
    sim.addBots(1);
    const bot = sim.getPlayers().find((p) => p.isBot)!;
    const rival = sim.getPlayer('rival')!;
    bot.weaponId = 'pulse_ar';

    sim.setPlayerPosition(bot.id, 1500, 1500);
    sim.setPlayerPosition('rival', 1740, 1500);

    const zombie = sim.spawnZombie('brute', 1500, 1380, {
      hpScale: 3,
      attackCooldownSec: 99,
    });
    zombie.speed = 0;

    // During 1.0s grace period: bot kites away from close zombie and shoots zombie, rival untouched
    const initialBotY = bot.y;
    for (let i = 0; i < 20; i++) {
      sim.step(FIXED_DT);
    }

    expect(sim.getGraceRemainingSec()).toBeGreaterThan(0);
    expect(bot.y).toBeGreaterThan(initialBotY); // kiting south away from zombie at y=1380
    expect(zombie.hp).toBeLessThan(zombie.maxHp);
    expect(rival.hp).toBe(PLAYER_BASE_HP);

    // Advance past grace period and remove zombie; bot engages and damages rival
    zombie.hp = 1;
    sim.setPlayerPosition(bot.id, 1500, 1500);
    sim.setPlayerPosition('rival', 1760, 1500);
    for (let i = 0; i < 60; i++) {
      sim.step(FIXED_DT);
      if (rival.hp < PLAYER_BASE_HP) break;
    }

    expect(sim.getGraceRemainingSec()).toBe(0);
    expect(rival.hp).toBeLessThan(PLAYER_BASE_HP);
  });

  it('glides around blocking obstacles instead of getting stuck', () => {
    const obstacleMap = makeFlatMap({
      obstacles: [
        {
          id: 1,
          kind: 'pillar',
          shape: 'circle',
          x: 1500,
          y: 1500,
          r: 60,
        },
      ],
    });
    const sim = new GameSimulation({
      seed: 4207,
      mode: 'br',
      difficulty: 'normal',
      pvpGraceSec: 60,
      autoWaves: false,
      autoSpawns: false,
      supplyDropIntervalSec: 0,
      mapOverride: obstacleMap,
    });
    sim.addBots(1);
    const bot = sim.getPlayers()[0]!;
    // Medkit directly across the central pillar
    bot.hp = 40;
    sim.setPlayerPosition(bot.id, 1360, 1500);
    sim.spawnPickup('medkit', 1640, 1500);

    for (let i = 0; i < 75; i++) {
      sim.step(FIXED_DT);
    }

    // Bot slid around the pillar and collected the medkit
    expect(sim.getPickups()).toHaveLength(0);
    expect(bot.hp).toBeGreaterThan(40);
  });

  it('scores upgrade cards accurately and auto-picks queued upgrades in simulation', () => {
    expect(
      chooseBotUpgradeIndex([
        makeCard('stim_pack'),
        makeCard('weapon_evolution'),
        makeCard('multishot'),
      ]),
    ).toBe(1);
    expect(
      chooseBotUpgradeIndex([
        makeCard('adrenaline_boots'),
        makeCard('orbiting_sawblades'),
        makeCard('weapon_tier'),
      ]),
    ).toBe(2);
    expect(
      chooseBotUpgradeIndex([
        makeCard('homing_guidance'),
        makeCard('auto_turret_drone'),
        makeCard('ricochet'),
      ]),
    ).toBe(0);

    const sim = new GameSimulation({
      seed: 4208,
      mode: 'br',
      difficulty: 'normal',
      pvpGraceSec: 60,
      autoWaves: false,
      autoSpawns: false,
      supplyDropIntervalSec: 0,
      mapOverride: makeFlatMap(),
    });
    sim.addBots(1);
    const bot = sim.getPlayers()[0]!;

    // Grant enough XP for multiple level-ups
    sim.grantXp(bot.id, 220);
    expect(bot.level).toBeGreaterThanOrEqual(3);
    const queuedAtStart = bot.upgradeQueue.length;
    expect(queuedAtStart).toBeGreaterThanOrEqual(2);

    // Step 1.5s (~45 ticks) -> 0.4s per pick drains queue cleanly
    for (let i = 0; i < 45; i++) {
      sim.step(FIXED_DT);
    }

    expect(bot.upgradeQueue).toHaveLength(0);
    const modSum = Object.values(bot.mods).reduce((a, b) => a + b, 0);
    const survSum = Object.values(bot.survivalStacks).reduce((a, b) => a + b, 0);
    const totalUpgradesApplied =
      (bot.weaponLevel - 1) +
      (bot.evolvedWeaponId ? 1 : 0) +
      bot.subWeapons.length +
      modSum +
      survSum;
    expect(totalUpgradesApplied).toBeGreaterThanOrEqual(queuedAtStart);
  });

  it('runs a 1 human + 7 bots Battle Royale match for 180 ticks well under 10ms avg tick time', () => {
    const sim = new GameSimulation({
      seed: 4209,
      mode: 'br',
      difficulty: 'normal',
      pvpGraceSec: 2,
      autoWaves: true,
      supplyDropIntervalSec: 15,
    });

    sim.addPlayer('human_solo', 'SoloRunner', 'pulse_ar');
    sim.addBots(7);
    expect(sim.getPlayers()).toHaveLength(8);

    const startMs = performance.now();
    for (let i = 0; i < 180; i++) {
      sim.queueInput('human_solo', {
        seq: i + 1,
        moveX: Math.cos(i * 0.05),
        moveY: Math.sin(i * 0.05),
        aimAngle: i * 0.1,
        firing: i % 2 === 0,
        dashPressed: false,
      });
      sim.step(FIXED_DT);
      if (sim.isMatchOver()) break;
    }
    const elapsedMs = performance.now() - startMs;
    const avgTickMs = elapsedMs / Math.max(1, sim.getTick());

    expect(sim.getTick()).toBeGreaterThan(0);
    expect(avgTickMs).toBeLessThan(10);
  });
});
