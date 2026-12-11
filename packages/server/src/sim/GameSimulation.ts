import {
  BOSS_DEFS,
  BR_MEDKIT_HEAL_RATIO,
  BR_PVP_GRACE_SEC,
  COLORS,
  COOP_BLEEDOUT_SEC,
  COOP_COMBO_DECAY_SEC,
  COOP_RESPAWN_HP_RATIO,
  COOP_REVIVE_DURATION_SEC,
  COOP_REVIVE_HP_RATIO,
  COOP_REVIVE_RADIUS,
  COOP_WAVE_BREATHER_SEC,
  DIFFICULTY_PRESETS,
  FIXED_DT,
  MAX_PLAYERS_PER_ROOM,
  MINI_BOSS_CANDIDATES,
  MINI_BOSS_HP_MULTIPLIER,
  MINI_BOSS_RADIUS_MULTIPLIER,
  MINI_BOSS_SCORE_MULTIPLIER,
  PICKUP_COLLECT_RADIUS,
  PLAYER_BASE_HP,
  PLAYER_BASE_PICKUP_RADIUS,
  PLAYER_DASH_COOLDOWN_SEC,
  PLAYER_HITBOX_RADIUS,
  PLAYER_VISUAL_RADIUS,
  SPATIAL_CELL_SIZE,
  STARTER_WEAPONS,
  STARTER_WEAPON_IDS,
  SUPPLY_DROP_TELEGRAPH_SEC,
  TOXIC_PUDDLE_DPS,
  WORLD_EDGE_PADDING,
  WORLD_SIZE,
  ZOMBIE_ARCHETYPES,
  ZOMBIE_DEFS,
  clamp,
  clampCircleToWorld,
  circleCircleIntersects,
  createPrng,
  distSq,
  generateMap,
  getBossForWave,
  getCoopPlayerScale,
  getWeaponProfile,
  getXpToNextLevel,
  normalize,
  resolveCircleObstacle,
  sanitizeNickname,
  stepPlayerMovement,
  type BossArchetype,
  type DamageEventStyle,
  type Difficulty,
  type DifficultyModifiers,
  type EvolvedWeaponId,
  type GeneratedMap,
  type GameMode,
  type MapHazard,
  type MatchOverMessage,
  type ModifierUpgradeId,
  type PickupKind,
  type PlayerLifeState,
  type PlayerMatchSummary,
  type PlayerMoveState,
  type Prng,
  type ProjectileFaction,
  type ScoreState,
  type SimEvent,
  type SnapshotBullet,
  type SnapshotMessage,
  type SnapshotPickup,
  type SnapshotPlayer,
  type SnapshotSupplyDrop,
  type SnapshotXpOrb,
  type SnapshotZombie,
  type StormState,
  type SubWeaponId,
  type SurvivalUpgradeId,
  type UpgradeCard,
  type UpgradeOfferMessage,
  type WaveState,
  type WeaponId,
  type WeaponProfile,
  type ZombieArchetype,
} from '@openoutburst/shared';
import { SpatialHashGrid, type SpatialItem } from '@openoutburst/shared';
import {
  stepBossAI,
  type BossStepContext,
  type PendingBeam,
} from './BossController.js';
import {
  BOT_CALLSIGNS,
  chooseBotUpgradeIndex,
  computeBotInput,
  type BotContext,
} from './BotController.js';
import { StormController, type StormPhaseSpec } from './StormController.js';
import {
  createSubWeaponRuntimeState,
  stepPlayerSubWeapons,
  type PendingFriendlyMortar,
  type SubWeaponRuntimeState,
  type SubWeaponStepContext,
} from './SubWeaponController.js';
import {
  pickSupplyDropLocation,
  stepSupplyDrops,
  type SimSupplyDrop,
} from './SupplyDropController.js';
import {
  applyUpgradeCard,
  createInitialMods,
  createInitialSurvivalStacks,
  rollUpgradeOffer,
  type PlayerUpgradeState,
} from './UpgradeSystem.js';
import {
  getBloaterBulletCount,
  resolveZombieObstaclesAndBounds,
  stepZombieAI,
  type ObstacleSpatialItem,
  type PendingMortar,
  type SimZombie,
  type ZombieBulletSpawn,
  type ZombieTargetPlayer,
} from './ZombieController.js';

const MAX_PROJECTILE_SUBSTEP = 14;
const COOP_SPAWN_RING_RADIUS = 60;
const TOXIC_EVENT_INTERVAL_SEC = 0.5;
const MUZZLE_OFFSET = PLAYER_VISUAL_RADIUS + 6;
const MAX_KNOCKBACK_PUSH_PX = 32;
const KNOCKBACK_IMPULSE_SCALE = 0.08;
const DOWNED_CRAWL_SPEED_MULTIPLIER = 0.32;
const REVIVE_DECAY_PER_SEC = 0.25;
const POST_REVIVE_INVULN_SEC = 1.5;
const COOP_REVIVE_SCORE_BONUS = 250;
const MAX_ACTIVE_ZOMBIES = 150;
const BLOATER_EXPLOSION_RADIUS = 75;
const BLOATER_PUDDLE_RADIUS = 70;
const BLOATER_PUDDLE_LIFETIME_SEC = 6.0;
const BLOATER_BULLET_SPEED = 340;
const BLOATER_BULLET_RADIUS = 7;
const BLOATER_BULLET_DAMAGE = 16;
const BLOATER_BULLET_RANGE = 520;
const ZOMBIE_CONTACT_COOLDOWN_SEC = 0.65;
const XP_ORB_RADIUS = 8;
const XP_ORB_MAGNET_SPEED = 560;
const XP_ORB_BREATHER_MAGNET_SPEED = 900;
const NANO_SHIELD_REGEN_DELAY_SEC = 5.0;
const NANO_SHIELD_REGEN_PER_SEC = 12;
const EXPLOSIVE_ROUNDS_RADIUS = 72;
const HOMING_RANGE = 360;
const SPLIT_SHOT_ANGLE_RAD = 0.6109;
const DEFAULT_SUPPLY_DROP_INTERVAL_SEC = 65;
const MAX_ACTIVE_SUPPLY_DROPS = 2;
const RICOCHET_MINIGUN_BARREL_OFFSET_PX = 7;
const BURN_POOL_RADIUS = 56;
const BURN_POOL_LIFETIME_SEC = 4.5;
const BURN_POOL_DEDUP_RADIUS = 44;
const MAX_ACTIVE_BURN_POOLS = 14;
const BURN_EVENT_INTERVAL_SEC = 0.5;
const CHAIN_LIGHTNING_RANGE_PX = 260;
const CHAIN_LIGHTNING_DAMAGE_RATIO = 0.55;
const BIO_NOVA_CHILD_DAMAGE = 16;
const BIO_NOVA_CHILD_SPEED = 440;
const BIO_NOVA_CHILD_RANGE = 190;
const BIO_NOVA_CHILD_RADIUS = 6;
const BIO_NOVA_CHILD_SLOW_FACTOR = 0.75;
const BIO_NOVA_CHILD_SLOW_SEC = 1.8;
const STORM_EVENT_INTERVAL_SEC = 0.5;
const BR_MAX_ACTIVE_ZOMBIES = 85;
const BR_STARTER_SHAMBLERS_PER_PLAYER = 2;
const BR_ZOMBIE_STORM_DECAY_BUFFER_PX = 240;
const BR_ZOMBIE_STORM_DECAY_DPS = 45;
const BR_LOOT_PINATA_GEM_COUNT = 7;
const BOT_UPGRADE_DELAY_SEC = 0.4;

const BR_PHASE_1_POOL: readonly ZombieArchetype[] = ['shambler', 'sprinter'];
const BR_PHASE_2_POOL: readonly ZombieArchetype[] = [
  'shambler',
  'sprinter',
  'spitter',
  'bloater',
];
const BR_PHASE_3_POOL: readonly ZombieArchetype[] = [
  'shambler',
  'sprinter',
  'spitter',
  'bloater',
  'brute',
  'mortar_husk',
  'necro_lich',
];
const BR_PHASE_4_ELITE_POOL: readonly ZombieArchetype[] = [
  'brute',
  'spitter',
  'bloater',
  'mortar_husk',
  'necro_lich',
];

export interface GameSimulationConfig {
  seed: number;
  mode: GameMode;
  difficulty: Difficulty;
  worldSize?: number;
  pvpGraceSec?: number;
  mapOverride?: GeneratedMap;
  autoWaves?: boolean;
  autoSpawns?: boolean;
  stormPhases?: readonly StormPhaseSpec[];
  initialWave?: number;
  supplyDropIntervalSec?: number;
  onMatchOver?: (msg: MatchOverMessage) => void;
  onUpgradeOffer?: (playerId: string, offer: UpgradeOfferMessage) => void;
}

export interface SimPickup extends SpatialItem {
  readonly id: number;
  readonly kind: PickupKind;
  x: number;
  y: number;
  readonly radius: number;
}

export interface SimXpOrb extends SpatialItem {
  readonly id: number;
  x: number;
  y: number;
  readonly radius: number;
  readonly value: number;
}

export interface SpawnZombieOptions {
  isMiniBoss?: boolean;
  hpScale?: number;
  attackCooldownSec?: number;
  summonCooldownSec?: number;
  spiralAngle?: number;
}

export interface TempHazard extends MapHazard {
  remainingSec: number;
  ownerId?: string;
  dps?: number;
  burnEventAccumSec?: number;
  burnDamageAccumByTarget?: Map<string | number, number>;
}

export interface SimPlayerInput {
  seq: number;
  moveX: number;
  moveY: number;
  aimAngle: number;
  firing: boolean;
  dashPressed: boolean;
}

export interface SimPlayer extends PlayerMoveState, SpatialItem, PlayerUpgradeState {
  readonly id: string;
  nickname: string;
  isBot: boolean;
  vx: number;
  vy: number;
  aimAngle: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  lifeState: PlayerLifeState;
  weaponId: WeaponId;
  weaponLevel: number;
  evolvedWeaponId?: EvolvedWeaponId;
  level: number;
  xp: number;
  xpToNext: number;
  pickupRadius: number;
  timeSinceDamageSec: number;
  kills: number;
  playerKills: number;
  damageDealt: number;
  revives: number;
  bleedoutRemainingSec: number;
  reviveProgress: number;
  invulnTimerSec: number;
  subWeapons: Array<{ id: SubWeaponId; level: number }>;
  mods: Record<ModifierUpgradeId, number>;
  survivalStacks: Record<SurvivalUpgradeId, number>;
  upgradeQueue: Array<[UpgradeCard, UpgradeCard, UpgradeCard]>;
  subWeaponState: SubWeaponRuntimeState;
  fireCooldownSec: number;
  lastProcessedSeq: number;
  queuedInput: SimPlayerInput;
  toxicEventAccumSec: number;
  toxicDamageAccum: number;
  stormEventAccumSec: number;
  stormDamageAccum: number;
  botUpgradeDelaySec: number;
  placement?: number;
}

export interface SimProjectile {
  readonly id: number;
  readonly ownerId: string;
  readonly faction: ProjectileFaction;
  x: number;
  y: number;
  vx: number;
  vy: number;
  readonly radius: number;
  readonly damage: number;
  readonly color: number;
  remainingRange: number;
  pierceRemaining: number;
  ricochetRemaining: number;
  readonly knockback: number;
  readonly slowFactor: number;
  readonly slowDurationSec: number;
  readonly hitTargetIds: Set<string>;
  readonly homingStacks: number;
  readonly explosiveStacks: number;
  splitStacks: number;
  readonly critStacks: number;
  readonly isSplitChild: boolean;
  readonly evolvedWeaponId?: EvolvedWeaponId;
  readonly isNovaChild: boolean;
}

function createEmptyInput(): SimPlayerInput {
  return {
    seq: 0,
    moveX: 0,
    moveY: 0,
    aimAngle: 0,
    firing: false,
    dashPressed: false,
  };
}

function reflectVelocity(
  bullet: SimProjectile,
  nx: number,
  ny: number,
): void {
  const dot = bullet.vx * nx + bullet.vy * ny;
  if (dot < 0) {
    bullet.vx -= 2 * dot * nx;
    bullet.vy -= 2 * dot * ny;
  }
}

export class GameSimulation {
  private readonly config: {
    readonly seed: number;
    readonly mode: GameMode;
    readonly difficulty: Difficulty;
    readonly worldSize: number;
    readonly autoWaves: boolean;
    readonly supplyDropIntervalSec: number;
  };
  private readonly difficultyMods: DifficultyModifiers;
  private readonly autoBrSpawns: boolean;
  private readonly storm: StormController | null = null;
  private readonly map: GeneratedMap;
  private readonly prng: Prng;
  private readonly playerGrid: SpatialHashGrid<SimPlayer>;
  private readonly zombieGrid: SpatialHashGrid<SimZombie>;
  private readonly obstacleGrid: SpatialHashGrid<ObstacleSpatialItem>;
  private readonly xpOrbGrid: SpatialHashGrid<SimXpOrb>;
  private readonly pickupGrid: SpatialHashGrid<SimPickup>;
  private readonly botBulletGrid: SpatialHashGrid<SimProjectile>;
  private readonly players = new Map<string, SimPlayer>();
  private readonly zombies = new Map<number, SimZombie>();
  private readonly xpOrbs = new Map<number, SimXpOrb>();
  private readonly pickups = new Map<number, SimPickup>();
  private readonly detonatedZombieIds = new Set<number>();
  private readonly playerScratch: SimPlayer[] = [];
  private readonly zombieScratch: SimZombie[] = [];
  private readonly obstacleScratch: ObstacleSpatialItem[] = [];
  private readonly xpOrbScratch: SimXpOrb[] = [];
  private readonly pickupScratch: SimPickup[] = [];
  private readonly botBulletScratch: SimProjectile[] = [];
  private readonly splashZombieScratch: SimZombie[] = [];
  private readonly splashPlayerScratch: SimPlayer[] = [];
  private readonly chainZombieScratch: SimZombie[] = [];
  private readonly chainPlayerScratch: SimPlayer[] = [];
  private readonly burnZombieScratch: SimZombie[] = [];
  private readonly burnPlayerScratch: SimPlayer[] = [];
  private readonly combinedHazardsScratch: MapHazard[] = [];
  private readonly alivePlayersScratch: ZombieTargetPlayer[] = [];
  private readonly onMatchOver?: (msg: MatchOverMessage) => void;
  private readonly onUpgradeOffer?: (playerId: string, offer: UpgradeOfferMessage) => void;

  private bullets: SimProjectile[] = [];
  private spawnedSplitProjectiles: SimProjectile[] = [];
  private pendingMortars: PendingMortar[] = [];
  private pendingFriendlyMortars: PendingFriendlyMortar[] = [];
  private pendingBeams: PendingBeam[] = [];
  private tempHazards: TempHazard[] = [];
  private supplyDrops: SimSupplyDrop[] = [];
  private events: SimEvent[] = [];
  private tick = 0;
  private elapsedSec = 0;
  private graceRemainingSec: number;
  private nextBulletId = 1;
  private nextZombieId = 1;
  private nextXpOrbId = 1;
  private nextPickupId = 1;
  private nextTempHazardId = 100000;
  private nextSupplyDropId = 1;
  private supplyDropTimerSec: number;
  private nextSpawnIndex = 0;
  private nextBotIndex = 1;

  // Battle Royale state
  private brSpawnsInitialized = false;
  private brSpawnTimerSec = 2.0;
  private brFinalMiniBossSpawned = false;
  private brCombatantsCaptured = false;
  private totalCombatantsAtStart = 0;

  // Co-op wave & scoring state
  private wave = 1;
  private inBreather = false;
  private breatherRemainingSec = 0;
  private zombiesToSpawnInWave = 0;
  private spawnTimerSec = 0.5;
  private waveHadDown = false;
  private waveInitialized = false;

  private teamScore = 0;
  private comboMultiplier = 1.0;
  private comboTimerSec = 0;
  private comboKills = 0;

  private matchEnded = false;
  private matchOverMessage: MatchOverMessage | null = null;

  constructor(config: GameSimulationConfig) {
    const worldSize = config.worldSize ?? config.mapOverride?.worldSize ?? WORLD_SIZE;
    const supplyDropIntervalSec = Math.max(
      0,
      config.supplyDropIntervalSec ?? DEFAULT_SUPPLY_DROP_INTERVAL_SEC,
    );
    this.config = {
      seed: config.seed,
      mode: config.mode,
      difficulty: config.difficulty,
      worldSize,
      autoWaves: config.autoWaves ?? config.mode === 'coop',
      supplyDropIntervalSec,
    };
    this.autoBrSpawns =
      config.autoSpawns ??
      config.autoWaves ??
      (config.mode === 'br' && config.mapOverride === undefined);
    this.supplyDropTimerSec = supplyDropIntervalSec;
    this.difficultyMods = DIFFICULTY_PRESETS[config.difficulty];
    this.onMatchOver = config.onMatchOver;
    this.onUpgradeOffer = config.onUpgradeOffer;
    if (config.initialWave !== undefined && config.initialWave >= 1) {
      this.wave = Math.floor(config.initialWave);
    }
    this.map = config.mapOverride ?? generateMap(config.seed, worldSize);
    this.prng = createPrng((config.seed ^ 0x9e3779b9) >>> 0);
    this.graceRemainingSec =
      config.pvpGraceSec ?? (config.mode === 'br' ? BR_PVP_GRACE_SEC : 0);

    if (config.mode === 'br') {
      this.storm = new StormController(worldSize, this.prng, config.stormPhases);
    }

    this.playerGrid = new SpatialHashGrid<SimPlayer>(SPATIAL_CELL_SIZE);
    this.zombieGrid = new SpatialHashGrid<SimZombie>(SPATIAL_CELL_SIZE);
    this.obstacleGrid = new SpatialHashGrid<ObstacleSpatialItem>(SPATIAL_CELL_SIZE);
    this.xpOrbGrid = new SpatialHashGrid<SimXpOrb>(SPATIAL_CELL_SIZE);
    this.pickupGrid = new SpatialHashGrid<SimPickup>(SPATIAL_CELL_SIZE);
    this.botBulletGrid = new SpatialHashGrid<SimProjectile>(SPATIAL_CELL_SIZE);

    for (const obs of this.map.obstacles) {
      if (obs.shape === 'circle') {
        this.obstacleGrid.insert({
          id: obs.id,
          x: obs.x,
          y: obs.y,
          radius: obs.r,
          obstacle: obs,
        });
      } else {
        const halfW = obs.w * 0.5;
        const halfH = obs.h * 0.5;
        this.obstacleGrid.insert({
          id: obs.id,
          x: obs.x + halfW,
          y: obs.y + halfH,
          radius: Math.hypot(halfW, halfH),
          obstacle: obs,
        });
      }
    }
  }

  public getMap(): GeneratedMap {
    return this.map;
  }

  public getTick(): number {
    return this.tick;
  }

  public getGraceRemainingSec(): number {
    return this.graceRemainingSec;
  }

  public getPlayers(): ReadonlyArray<SimPlayer> {
    return Array.from(this.players.values());
  }

  public getPlayer(id: string): SimPlayer | undefined {
    return this.players.get(id);
  }

  public getZombies(): ReadonlyArray<SimZombie> {
    return Array.from(this.zombies.values());
  }

  public getZombie(id: number): SimZombie | undefined {
    return this.zombies.get(id);
  }

  public getBullets(): ReadonlyArray<SimProjectile> {
    return this.bullets;
  }

  public getXpOrbs(): ReadonlyArray<SimXpOrb> {
    return Array.from(this.xpOrbs.values());
  }

  public getPickups(): ReadonlyArray<SimPickup> {
    return Array.from(this.pickups.values());
  }

  public spawnPickup(kind: PickupKind, x: number, y: number): SimPickup {
    const pad = 20;
    const minBound = pad;
    const maxBound = Math.max(minBound + 4, this.map.worldSize - pad);
    const pickup: SimPickup = {
      id: this.nextPickupId++,
      kind,
      x: clamp(x, minBound, maxBound),
      y: clamp(y, minBound, maxBound),
      radius: 0,
    };
    this.pickups.set(pickup.id, pickup);
    this.pickupGrid.insert(pickup);
    return pickup;
  }

  public getStormState(): StormState | undefined {
    return this.storm?.getState();
  }

  public getStormController(): StormController | null {
    return this.storm;
  }

  public getPendingFriendlyMortars(): ReadonlyArray<PendingFriendlyMortar> {
    return this.pendingFriendlyMortars;
  }

  public grantXp(playerId: string, amount: number): void {
    const player = this.players.get(playerId);
    if (!player || amount <= 0) return;

    player.xp += amount;
    while (player.xp >= player.xpToNext) {
      player.xp -= player.xpToNext;
      player.level += 1;
      player.xpToNext = getXpToNextLevel(player.level);

      this.events.push({
        kind: 'levelUp',
        playerId: player.id,
        level: player.level,
      });

      const offer = rollUpgradeOffer(player, this.prng);
      player.upgradeQueue.push(offer);
      this.onUpgradeOffer?.(player.id, {
        type: 'upgrade_offer',
        queueCount: player.upgradeQueue.length,
        choices: player.upgradeQueue[0]!,
      });
    }
  }

  public pickUpgrade(
    playerId: string,
    optionIndex: number,
  ): { ok: boolean; error?: string; nextOffer?: UpgradeOfferMessage } {
    const player = this.players.get(playerId);
    if (!player) {
      return { ok: false, error: 'Player not found.' };
    }

    if (
      typeof optionIndex !== 'number' ||
      !Number.isInteger(optionIndex) ||
      (optionIndex !== 0 && optionIndex !== 1 && optionIndex !== 2)
    ) {
      return { ok: false, error: 'Invalid upgrade option index.' };
    }

    const headOffer = player.upgradeQueue[0];
    if (!headOffer) {
      return { ok: false, error: 'No pending upgrade offer.' };
    }

    const chosenCard = headOffer[optionIndex];
    if (!chosenCard) {
      return { ok: false, error: 'Upgrade choice unavailable.' };
    }

    const result = applyUpgradeCard(player, chosenCard);
    if (result.healAmount && result.healAmount > 0) {
      this.events.push({
        kind: 'hit',
        x: Math.round(player.x),
        y: Math.round(player.y),
        amount: result.healAmount,
        style: 'heal',
        targetId: player.id,
      });
    }

    player.upgradeQueue.shift();

    if (player.upgradeQueue.length > 0) {
      const nextOffer: UpgradeOfferMessage = {
        type: 'upgrade_offer',
        queueCount: player.upgradeQueue.length,
        choices: player.upgradeQueue[0]!,
      };
      this.onUpgradeOffer?.(player.id, nextOffer);
      return { ok: true, nextOffer };
    }

    return { ok: true };
  }

  public getTempHazards(): ReadonlyArray<TempHazard> {
    return this.tempHazards;
  }

  public getSupplyDrops(): ReadonlyArray<SimSupplyDrop> {
    return this.supplyDrops;
  }

  public spawnSupplyDrop(x?: number, y?: number): SimSupplyDrop {
    const pos =
      x !== undefined && y !== undefined
        ? { x, y }
        : pickSupplyDropLocation(this.map.worldSize, this.obstacleGrid, this.prng);

    const drop: SimSupplyDrop = {
      id: this.nextSupplyDropId++,
      x: pos.x,
      y: pos.y,
      state: 'incoming',
      countdownSec: SUPPLY_DROP_TELEGRAPH_SEC,
      captureProgress: 0,
      contested: false,
      claimedAgeSec: 0,
    };
    this.supplyDrops.push(drop);
    this.events.push({
      kind: 'supplyDrop',
      phase: 'announced',
      x: Math.round(drop.x),
      y: Math.round(drop.y),
    });
    return drop;
  }

  public getPendingMortars(): ReadonlyArray<PendingMortar> {
    return this.pendingMortars;
  }

  public getPendingBeams(): ReadonlyArray<PendingBeam> {
    return this.pendingBeams;
  }

  public getEvents(): readonly SimEvent[] {
    return this.events;
  }

  public getEntityCounts(): {
    players: number;
    zombies: number;
    bullets: number;
    xpOrbs: number;
    pickups: number;
    tempHazards: number;
    events: number;
  } {
    return {
      players: this.players.size,
      zombies: this.zombies.size,
      bullets: this.bullets.length,
      xpOrbs: this.xpOrbs.size,
      pickups: this.pickups.size,
      tempHazards: this.tempHazards.length,
      events: this.events.length,
    };
  }

  public spawnStressProjectile(spec: {
    ownerId: string;
    faction: ProjectileFaction;
    x: number;
    y: number;
    vx: number;
    vy: number;
    radius?: number;
    damage?: number;
    color?: number;
    range?: number;
    pierceRemaining?: number;
    ricochetRemaining?: number;
  }): void {
    const bullet: SimProjectile = {
      id: this.nextBulletId++,
      ownerId: spec.ownerId,
      faction: spec.faction,
      x: clamp(spec.x, 4, this.map.worldSize - 4),
      y: clamp(spec.y, 4, this.map.worldSize - 4),
      vx: spec.vx,
      vy: spec.vy,
      radius: spec.radius ?? 5,
      damage: spec.damage ?? 12,
      color: spec.color ?? COLORS.playerCyan,
      remainingRange: spec.range ?? 900,
      pierceRemaining: spec.pierceRemaining ?? 0,
      ricochetRemaining: spec.ricochetRemaining ?? 1,
      knockback: 0,
      slowFactor: 1.0,
      slowDurationSec: 0,
      hitTargetIds: new Set<string>(),
      homingStacks: 0,
      explosiveStacks: 0,
      splitStacks: 0,
      critStacks: 0,
      isSplitChild: false,
      isNovaChild: false,
    };
    if (!this.checkObstacleHit(bullet)) {
      this.bullets.push(bullet);
    }
  }

  public getWaveState(): WaveState {
    const state: WaveState = {
      wave: this.wave,
      inBreather: this.inBreather,
      breatherRemainingSec: Number(this.breatherRemainingSec.toFixed(2)),
      zombiesRemaining: this.zombies.size + this.zombiesToSpawnInWave,
    };

    for (const z of this.zombies.values()) {
      if (z.isBoss && z.hp > 0) {
        const def = BOSS_DEFS[z.archetype as BossArchetype];
        state.bossName = def.name;
        state.bossArchetype = z.archetype as BossArchetype;
        state.bossHp = Math.round(z.hp);
        state.bossMaxHp = Math.round(z.maxHp);
        state.bossPhase = z.bossPhase ?? 1;
        break;
      }
    }

    return state;
  }

  public getScoreState(): ScoreState {
    return {
      teamScore: this.teamScore,
      comboMultiplier: this.comboMultiplier,
      comboTimerSec: Number(this.comboTimerSec.toFixed(2)),
    };
  }

  public isMatchOver(): boolean {
    return this.matchEnded;
  }

  public getMatchOverMessage(): MatchOverMessage | null {
    return this.matchOverMessage;
  }

  public setPlayerPosition(id: string, x: number, y: number): void {
    const player = this.players.get(id);
    if (!player || !Number.isFinite(x) || !Number.isFinite(y)) return;
    player.x = x;
    player.y = y;
    this.resolvePlayerObstaclesAndBounds(player);
    this.playerGrid.update(player);
  }

  public addPlayer(
    id: string,
    nickname: string,
    weaponId: WeaponId,
    isBot = false,
  ): void {
    if (this.players.has(id)) {
      this.removePlayer(id);
    }

    const spawnIndex = this.nextSpawnIndex;
    this.nextSpawnIndex += 1;
    const spawn = this.computeSpawnPosition(spawnIndex);

    const player = this.createSimPlayer(id, nickname, weaponId, isBot, spawn.x, spawn.y, 'alive', 1);
    this.resolvePlayerObstaclesAndBounds(player);
    this.players.set(id, player);
    this.playerGrid.insert(player);
  }

  public addBots(count: number): void {
    const slotsAvailable = Math.max(0, MAX_PLAYERS_PER_ROOM - this.players.size);
    const toSpawn = Math.min(Math.max(0, Math.trunc(count)), slotsAvailable);

    for (let i = 0; i < toSpawn; i++) {
      let botNum = this.nextBotIndex++;
      let botId = `bot_${botNum}`;
      while (this.players.has(botId)) {
        botNum = this.nextBotIndex++;
        botId = `bot_${botNum}`;
      }
      const callsign =
        BOT_CALLSIGNS[(botNum - 1) % BOT_CALLSIGNS.length] ?? '[BOT] Viper';
      const weaponId = this.prng.pick(STARTER_WEAPON_IDS);
      this.addPlayer(botId, callsign, weaponId, true);
    }
  }

  public addLateJoinPlayer(
    id: string,
    nickname: string,
    weaponId: WeaponId,
  ): void {
    if (this.players.has(id)) {
      this.removePlayer(id);
    }

    let levelSum = 0;
    for (const p of this.players.values()) {
      levelSum += p.level;
    }
    const avgLevel = this.players.size > 0 ? levelSum / this.players.size : 1;
    const startLevel = Math.max(1, Math.floor(avgLevel) - 1);

    const center = this.map.coopSpawnCenter;
    const player = this.createSimPlayer(
      id,
      nickname,
      weaponId,
      false,
      center.x,
      center.y,
      'spectating',
      startLevel,
    );
    player.hp = 0;
    this.players.set(id, player);
    this.playerGrid.insert(player);
  }

  public removePlayer(id: string): void {
    const player = this.players.get(id);
    if (!player) return;
    this.playerGrid.remove(player);
    this.players.delete(id);
  }

  public spawnZombie(
    archetype: ZombieArchetype,
    x: number,
    y: number,
    options: SpawnZombieOptions = {},
  ): SimZombie {
    const def = ZOMBIE_DEFS[archetype];
    const isMiniBoss = Boolean(options.isMiniBoss);
    const hpScale = options.hpScale ?? 1;

    const maxHp = Math.max(
      1,
      Math.round(
        def.maxHp *
          this.difficultyMods.zombieHpMultiplier *
          (isMiniBoss ? MINI_BOSS_HP_MULTIPLIER : 1) *
          hpScale,
      ),
    );
    const radius = isMiniBoss
      ? Math.round(def.radius * MINI_BOSS_RADIUS_MULTIPLIER)
      : def.radius;
    const scorePoints = isMiniBoss
      ? Math.round(def.scorePoints * MINI_BOSS_SCORE_MULTIPLIER)
      : def.scorePoints;

    const zombie: SimZombie = {
      id: this.nextZombieId++,
      archetype,
      isBoss: false,
      isMiniBoss,
      x,
      y,
      vx: 0,
      vy: 0,
      angle: 0,
      hp: maxHp,
      maxHp,
      radius,
      speed: def.speed * this.difficultyMods.zombieSpeedMultiplier,
      contactDamage: def.contactDamage,
      scorePoints,
      xpValue: def.xpValue,
      slowFactor: 1.0,
      slowTimerSec: 0,
      attackCooldownSec:
        options.attackCooldownSec ?? (archetype === 'brute' ? 0 : 0.45),
      state: 'chase',
      stateTimerSec: 0,
      chargeDirX: 1,
      chargeDirY: 0,
      spiralAngle: options.spiralAngle ?? 0,
      summonCooldownSec: options.summonCooldownSec ?? 9.0,
      contactCooldownSec: 0,
    };

    resolveZombieObstaclesAndBounds(zombie, this.obstacleGrid, this.map.worldSize);
    this.zombies.set(zombie.id, zombie);
    this.zombieGrid.insert(zombie);
    return zombie;
  }

  public spawnBoss(
    archetype: BossArchetype,
    x: number,
    y: number,
    options: { hpScale?: number; attackCooldownSec?: number } = {},
  ): SimZombie {
    const def = BOSS_DEFS[archetype];
    const playerScale = getCoopPlayerScale(Math.max(1, this.players.size));
    const waveTierScale = 1 + Math.max(0, Math.floor(this.wave / 5) - 1) * 0.25;
    const hpScale = options.hpScale ?? 1;
    const maxHp = Math.max(
      1,
      Math.round(
        def.maxHp *
          playerScale *
          this.difficultyMods.zombieHpMultiplier *
          waveTierScale *
          hpScale,
      ),
    );

    const boss: SimZombie = {
      id: this.nextZombieId++,
      archetype,
      isBoss: true,
      isMiniBoss: false,
      x,
      y,
      vx: 0,
      vy: 0,
      angle: 0,
      hp: maxHp,
      maxHp,
      radius: def.radius,
      speed: def.speed * this.difficultyMods.zombieSpeedMultiplier,
      contactDamage: def.contactDamage,
      scorePoints: 0,
      xpValue: def.xpValue,
      slowFactor: 1.0,
      slowTimerSec: 0,
      attackCooldownSec: options.attackCooldownSec ?? 0.5,
      state: 'chase',
      stateTimerSec: 0,
      chargeDirX: 1,
      chargeDirY: 0,
      spiralAngle: 0,
      summonCooldownSec: 0,
      contactCooldownSec: 0,
      bossPhase: 1,
      patternIndex: 0,
      patternStep: 0,
      patternTimerSec: 0,
      patternSubTimerSec: 0,
    };

    resolveZombieObstaclesAndBounds(boss, this.obstacleGrid, this.map.worldSize);
    this.zombies.set(boss.id, boss);
    this.zombieGrid.insert(boss);
    return boss;
  }

  public queueInput(playerId: string, input: SimPlayerInput): void {
    const player = this.players.get(playerId);
    if (!player) return;

    const q = player.queuedInput;
    if (typeof input.seq === 'number' && Number.isFinite(input.seq)) {
      q.seq = Math.max(0, Math.trunc(input.seq));
    }
    q.moveX =
      typeof input.moveX === 'number' && Number.isFinite(input.moveX)
        ? clamp(input.moveX, -1, 1)
        : 0;
    q.moveY =
      typeof input.moveY === 'number' && Number.isFinite(input.moveY)
        ? clamp(input.moveY, -1, 1)
        : 0;
    if (typeof input.aimAngle === 'number' && Number.isFinite(input.aimAngle)) {
      q.aimAngle =
        Math.abs(input.aimAngle) > 1e6
          ? Math.atan2(Math.sin(input.aimAngle), Math.cos(input.aimAngle))
          : input.aimAngle;
    }
    q.firing = input.firing === true;
    q.dashPressed = q.dashPressed || input.dashPressed === true;
  }

  public step(dt: number = FIXED_DT): void {
    if (this.matchEnded) {
      return;
    }

    this.tick += 1;
    this.elapsedSec += dt;
    if (this.graceRemainingSec > 0) {
      this.graceRemainingSec = Math.max(0, this.graceRemainingSec - dt);
    }
    this.events = [];

    if (this.config.mode === 'br' && !this.brCombatantsCaptured && this.players.size > 0) {
      this.brCombatantsCaptured = true;
      this.totalCombatantsAtStart = this.players.size;
    }

    if (this.config.mode === 'coop' && !this.waveInitialized && this.players.size > 0) {
      this.waveInitialized = true;
      if (this.config.autoWaves) {
        this.startCoopWave();
      }
    }

    if (
      this.config.mode === 'br' &&
      this.autoBrSpawns &&
      !this.brSpawnsInitialized &&
      this.players.size > 0
    ) {
      this.brSpawnsInitialized = true;
      this.spawnBrStarterZombies();
    }

    this.stepTempHazards(dt);
    this.stepBurnPools(dt);
    const activeHazards = this.getActiveHazards();

    this.stepBots(dt);
    this.stepPlayers(dt, activeHazards);
    this.stepPickups();
    if (this.config.mode === 'br') {
      this.stepBrStorm(dt);
    }
    this.stepSubWeapons(dt);
    this.stepProximityRevives(dt);
    this.stepZombies(dt);
    this.stepPendingMortars(dt);
    this.stepPendingFriendlyMortars(dt);
    this.stepPendingBeams(dt);
    this.stepProjectiles(dt);
    this.stepXpOrbs(dt);
    this.stepSupplyDropSpawner(dt);
    this.stepSupplyDropLifecycle(dt);

    if (this.config.mode === 'coop') {
      this.stepComboDecay(dt);
      if (this.config.autoWaves) {
        this.stepCoopWaves(dt);
      }
      this.checkCoopTeamWipe();
    } else if (this.config.mode === 'br') {
      this.stepBrZombies(dt);
      this.checkBrVictoryRoyale();
    }
  }

  public buildSnapshot(
    forPlayerId: string,
    serverTime: number = Date.now(),
  ): SnapshotMessage {
    const viewer = this.players.get(forPlayerId);
    const players: SnapshotPlayer[] = [];

    for (const p of this.players.values()) {
      const snapPlayer: SnapshotPlayer = {
        id: p.id,
        nickname: p.nickname,
        isBot: p.isBot,
        x: Math.round(p.x),
        y: Math.round(p.y),
        aimAngle: Number(p.aimAngle.toFixed(4)),
        hp: Math.round(p.hp),
        maxHp: Math.round(p.maxHp),
        shield: Math.round(p.shield),
        maxShield: Math.round(p.maxShield),
        lifeState: p.lifeState,
        weaponId: p.weaponId,
        weaponLevel: p.weaponLevel,
        level: p.level,
        xp: p.xp,
        xpToNext: p.xpToNext,
        dashCooldownSec: Number(p.dashCooldownSec.toFixed(2)),
        dashMaxCooldownSec: p.dashMaxCooldownSec ?? PLAYER_DASH_COOLDOWN_SEC,
        dashing: p.dashTimeRemainingSec > 0,
        speedMultiplier: Number((p.speedMultiplier ?? 1).toFixed(3)),
        dashDistanceMultiplier: Number((p.dashDistanceMultiplier ?? 1).toFixed(3)),
        kills: p.kills,
        playerKills: p.playerKills,
        subWeapons: p.subWeapons.map((sw) => ({ ...sw })),
        mods: { ...p.mods },
      };
      if (p.evolvedWeaponId !== undefined) {
        snapPlayer.evolvedWeaponId = p.evolvedWeaponId;
      }
      if (p.lifeState === 'downed') {
        snapPlayer.bleedoutRemainingSec = Number(p.bleedoutRemainingSec.toFixed(2));
        snapPlayer.reviveProgress = Number(p.reviveProgress.toFixed(2));
      }
      players.push(snapPlayer);
    }

    const zombies: SnapshotZombie[] = [];
    for (const z of this.zombies.values()) {
      zombies.push({
        id: z.id,
        archetype: z.archetype,
        isBoss: z.isBoss,
        isMiniBoss: z.isMiniBoss,
        x: Math.round(z.x),
        y: Math.round(z.y),
        angle: Number(z.angle.toFixed(3)),
        hp: Math.round(z.hp),
        maxHp: Math.round(z.maxHp),
        radius: Math.round(z.radius),
        slowed: z.slowTimerSec > 0 && z.slowFactor < 1,
      });
    }

    const bullets: SnapshotBullet[] = this.bullets.map((b) => ({
      id: b.id,
      ownerId: b.ownerId,
      faction: b.faction,
      x: Math.round(b.x),
      y: Math.round(b.y),
      vx: Math.round(b.vx),
      vy: Math.round(b.vy),
      radius: b.radius,
      color: b.color,
      piercing: b.pierceRemaining > 0,
    }));

    const snapshot: SnapshotMessage = {
      type: 'snapshot',
      tick: this.tick,
      serverTime,
      lastSeq: viewer ? viewer.lastProcessedSeq : 0,
      players,
      zombies,
      bullets,
      xpOrbs: Array.from(this.xpOrbs.values(), (o): SnapshotXpOrb => ({
        id: o.id,
        x: Math.round(o.x),
        y: Math.round(o.y),
        value: o.value,
      })),
      pickups: Array.from(this.pickups.values(), (p): SnapshotPickup => ({
        id: p.id,
        kind: p.kind,
        x: Math.round(p.x),
        y: Math.round(p.y),
      })),
      supplyDrops: this.supplyDrops.map((d): SnapshotSupplyDrop => {
        const snap: SnapshotSupplyDrop = {
          id: d.id,
          x: Math.round(d.x),
          y: Math.round(d.y),
          state: d.state,
          countdownSec: Number(d.countdownSec.toFixed(2)),
          captureProgress: Number(d.captureProgress.toFixed(2)),
          contested: d.contested,
        };
        if (d.capturingPlayerId !== undefined) {
          snap.capturingPlayerId = d.capturingPlayerId;
        }
        return snap;
      }),
      events: this.events,
    };

    if (this.tempHazards.length > 0) {
      snapshot.tempHazards = this.tempHazards.map((h) => ({
        id: h.id,
        kind: h.kind,
        x: Math.round(h.x),
        y: Math.round(h.y),
        r: Math.round(h.r),
      }));
    }

    if (this.config.mode === 'coop') {
      snapshot.wave = this.getWaveState();
      snapshot.score = this.getScoreState();
    } else if (this.config.mode === 'br') {
      snapshot.graceRemainingSec = Number(this.graceRemainingSec.toFixed(2));
      if (this.storm) {
        snapshot.storm = this.storm.getState();
      }
    }

    return snapshot;
  }

  private createSimPlayer(
    id: string,
    nickname: string,
    weaponId: WeaponId,
    isBot: boolean,
    x: number,
    y: number,
    lifeState: PlayerLifeState,
    level: number,
  ): SimPlayer {
    return {
      id,
      radius: PLAYER_HITBOX_RADIUS,
      nickname: sanitizeNickname(nickname),
      isBot,
      x,
      y,
      vx: 0,
      vy: 0,
      aimAngle: 0,
      hp: PLAYER_BASE_HP,
      maxHp: PLAYER_BASE_HP,
      shield: 0,
      maxShield: 0,
      lifeState,
      weaponId,
      weaponLevel: 1,
      level,
      xp: 0,
      xpToNext: getXpToNextLevel(level),
      pickupRadius: PLAYER_BASE_PICKUP_RADIUS,
      timeSinceDamageSec: NANO_SHIELD_REGEN_DELAY_SEC,
      kills: 0,
      playerKills: 0,
      damageDealt: 0,
      revives: 0,
      bleedoutRemainingSec: lifeState === 'downed' ? COOP_BLEEDOUT_SEC : 0,
      reviveProgress: 0,
      invulnTimerSec: 0,
      subWeapons: [],
      mods: createInitialMods(),
      survivalStacks: createInitialSurvivalStacks(),
      upgradeQueue: [],
      subWeaponState: createSubWeaponRuntimeState(),
      dashTimeRemainingSec: 0,
      dashCooldownSec: 0,
      dashDirX: 1,
      dashDirY: 0,
      slowFactor: 1.0,
      slowTimerSec: 0,
      speedMultiplier: 1.0,
      dashDistanceMultiplier: 1.0,
      dashMaxCooldownSec: PLAYER_DASH_COOLDOWN_SEC,
      fireCooldownSec: 0,
      lastProcessedSeq: 0,
      queuedInput: createEmptyInput(),
      toxicEventAccumSec: 0,
      toxicDamageAccum: 0,
      stormEventAccumSec: 0,
      stormDamageAccum: 0,
      botUpgradeDelaySec: BOT_UPGRADE_DELAY_SEC,
    };
  }

  private stepTempHazards(dt: number): void {
    if (this.tempHazards.length === 0) return;
    const surviving: TempHazard[] = [];
    for (const h of this.tempHazards) {
      h.remainingSec -= dt;
      if (h.remainingSec > 0) {
        surviving.push(h);
      }
    }
    this.tempHazards = surviving;
  }

  private getActiveHazards(): readonly MapHazard[] {
    if (this.tempHazards.length === 0) {
      return this.map.hazards;
    }
    this.combinedHazardsScratch.length = 0;
    for (const h of this.map.hazards) {
      this.combinedHazardsScratch.push(h);
    }
    for (const h of this.tempHazards) {
      if (h.kind !== 'burn_pool') {
        this.combinedHazardsScratch.push(h);
      }
    }
    return this.combinedHazardsScratch;
  }

  private stepSupplyDropSpawner(dt: number): void {
    if (this.players.size === 0 || this.config.supplyDropIntervalSec <= 0) {
      return;
    }

    let activeCount = 0;
    for (const d of this.supplyDrops) {
      if (d.state !== 'claimed') {
        activeCount += 1;
      }
    }
    if (activeCount >= MAX_ACTIVE_SUPPLY_DROPS) {
      return;
    }

    this.supplyDropTimerSec -= dt;
    if (this.supplyDropTimerSec <= 0) {
      this.supplyDropTimerSec = this.config.supplyDropIntervalSec;
      this.spawnSupplyDrop();
    }
  }

  private stepSupplyDropLifecycle(dt: number): void {
    if (this.supplyDrops.length === 0) {
      return;
    }

    stepSupplyDrops(this.supplyDrops, this.players.values(), this.config.mode, dt, {
      emitEvent: (event) => {
        this.events.push(event);
      },
      onClaimed: (_drop, capturer) => {
        if (capturer.weaponLevel >= 4 && !capturer.evolvedWeaponId) {
          capturer.evolvedWeaponId = STARTER_WEAPONS[capturer.weaponId].evolution.id;
          const healTarget = Math.round(capturer.maxHp * 0.35);
          const prevHp = capturer.hp;
          capturer.hp = Math.min(capturer.maxHp, capturer.hp + healTarget);
          const healed = Math.max(0, Math.round(capturer.hp - prevHp));
          if (healed > 0) {
            this.events.push({
              kind: 'hit',
              x: Math.round(capturer.x),
              y: Math.round(capturer.y),
              amount: healed,
              style: 'heal',
              targetId: capturer.id,
            });
          }
          this.events.push({
            kind: 'levelUp',
            playerId: capturer.id,
            level: capturer.level,
          });
          return;
        }

        const offer = rollUpgradeOffer(capturer, this.prng, { legendaryOnly: true });
        capturer.upgradeQueue.push(offer);
        this.onUpgradeOffer?.(capturer.id, {
          type: 'upgrade_offer',
          queueCount: capturer.upgradeQueue.length,
          choices: capturer.upgradeQueue[0]!,
        });

        const prevHp = capturer.hp;
        capturer.hp = capturer.maxHp;
        const healed = Math.max(0, Math.round(capturer.hp - prevHp));
        if (healed > 0) {
          this.events.push({
            kind: 'hit',
            x: Math.round(capturer.x),
            y: Math.round(capturer.y),
            amount: healed,
            style: 'heal',
            targetId: capturer.id,
          });
        }
      },
    });
  }

  private stepBurnPools(dt: number): void {
    if (this.tempHazards.length === 0) return;

    const pvpEnabled = this.config.mode === 'br' && this.graceRemainingSec <= 0;

    for (const h of this.tempHazards) {
      if (h.kind !== 'burn_pool') continue;

      const ownerId = h.ownerId ?? '';
      const owner = this.players.get(ownerId);
      const dps = h.dps ?? STARTER_WEAPONS.breacher_shotgun.evolution.burnPoolDps ?? 28;
      const dmg = dps * dt;
      if (dmg <= 0) continue;

      let accumMap = h.burnDamageAccumByTarget;
      if (!accumMap) {
        accumMap = new Map<string | number, number>();
        h.burnDamageAccumByTarget = accumMap;
      }

      h.burnEventAccumSec = (h.burnEventAccumSec ?? 0) + dt;
      const emitReady = h.burnEventAccumSec + 1e-6 >= BURN_EVENT_INTERVAL_SEC;

      const zombieCandidates = this.zombieGrid.queryCircle(
        h.x,
        h.y,
        h.r,
        this.burnZombieScratch,
      );
      for (const zombie of zombieCandidates) {
        if (zombie.hp <= 0 || !this.zombies.has(zombie.id)) continue;

        const actualDamage = Math.min(zombie.hp, dmg);
        zombie.hp -= dmg;
        if (owner) {
          owner.damageDealt += actualDamage;
        }

        const key = `z:${zombie.id}`;
        const totalAccum = (accumMap.get(key) ?? 0) + dmg;
        if (emitReady || zombie.hp <= 0) {
          this.events.push({
            kind: 'hit',
            x: Math.round(zombie.x),
            y: Math.round(zombie.y),
            amount: Math.max(1, Math.round(totalAccum)),
            style: 'burn',
            targetId: zombie.id,
          });
          accumMap.delete(key);
        } else {
          accumMap.set(key, totalAccum);
        }

        if (zombie.hp <= 0) {
          this.handleZombieKilled(zombie, ownerId);
        }
      }

      if (pvpEnabled) {
        const playerCandidates = this.playerGrid.queryCircle(
          h.x,
          h.y,
          h.r,
          this.burnPlayerScratch,
        );
        const rSq = h.r * h.r;
        for (const target of playerCandidates) {
          if (target.id === ownerId || target.lifeState !== 'alive') continue;
          if (target.dashTimeRemainingSec > 0 || target.invulnTimerSec > 0) continue;
          if (distSq(h.x, h.y, target.x, target.y) > rSq) continue;

          const prevPool = target.hp + target.shield;
          const eliminated = this.damagePlayer(target, dmg, 'burn', false);
          if (owner) {
            owner.damageDealt += Math.min(prevPool, dmg);
          }

          const key = `p:${target.id}`;
          const totalAccum = (accumMap.get(key) ?? 0) + dmg;
          if (emitReady || eliminated) {
            this.events.push({
              kind: 'hit',
              x: Math.round(target.x),
              y: Math.round(target.y),
              amount: Math.max(1, Math.round(totalAccum)),
              style: 'burn',
              targetId: target.id,
            });
            accumMap.delete(key);
          } else {
            accumMap.set(key, totalAccum);
          }

          if (eliminated) {
            if (owner) {
              owner.playerKills += 1;
            }
            this.handleBrPlayerEliminated(target, ownerId, owner?.nickname);
          }
        }
      }

      if (emitReady) {
        h.burnEventAccumSec = 0;
      }
    }
  }

  private stepBots(dt: number): void {
    let hasAliveBot = false;
    for (const p of this.players.values()) {
      if (p.isBot && p.lifeState === 'alive') {
        hasAliveBot = true;
        break;
      }
    }
    if (!hasAliveBot) {
      return;
    }

    if (this.botBulletGrid.size > 0) {
      this.botBulletGrid.clear();
    }
    for (const bullet of this.bullets) {
      this.botBulletGrid.insert(bullet);
    }

    const botCtx: BotContext = {
      worldSize: this.map.worldSize,
      mode: this.config.mode,
      graceRemainingSec: this.graceRemainingSec,
      storm: this.storm ? this.storm.getState() : null,
      playerGrid: this.playerGrid,
      zombieGrid: this.zombieGrid,
      obstacleGrid: this.obstacleGrid,
      pickupGrid: this.pickupGrid,
      xpOrbGrid: this.xpOrbGrid,
      bulletGrid: this.botBulletGrid,
      supplyDrops: this.supplyDrops,
      prng: this.prng,
      tick: this.tick,
      obstacleScratch: this.obstacleScratch,
      bulletScratch: this.botBulletScratch,
    };

    for (const bot of this.players.values()) {
      if (!bot.isBot || bot.lifeState !== 'alive') continue;

      const botInput = computeBotInput(bot, botCtx);
      this.queueInput(bot.id, botInput);

      if (bot.upgradeQueue.length > 0) {
        bot.botUpgradeDelaySec -= dt;
        if (bot.botUpgradeDelaySec <= 0) {
          const headOffer = bot.upgradeQueue[0];
          if (headOffer) {
            const idx = chooseBotUpgradeIndex(headOffer);
            this.pickUpgrade(bot.id, idx);
          }
          bot.botUpgradeDelaySec = BOT_UPGRADE_DELAY_SEC;
        }
      } else {
        bot.botUpgradeDelaySec = BOT_UPGRADE_DELAY_SEC;
      }
    }
  }

  private stepPlayers(dt: number, hazards: readonly MapHazard[]): void {
    const safeDt = dt > 0 ? dt : FIXED_DT;

    for (const player of this.players.values()) {
      const input = player.queuedInput;
      const dashPressed = input.dashPressed;
      input.dashPressed = false;
      player.lastProcessedSeq = input.seq;

      if (player.invulnTimerSec > 0) {
        player.invulnTimerSec = Math.max(0, player.invulnTimerSec - dt);
      }

      if (player.lifeState === 'spectating') {
        player.vx = 0;
        player.vy = 0;
        continue;
      }

      if (player.lifeState === 'downed') {
        player.aimAngle = input.aimAngle;
        const prevX = player.x;
        const prevY = player.y;
        const savedMult = player.speedMultiplier ?? 1.0;
        player.speedMultiplier = savedMult * DOWNED_CRAWL_SPEED_MULTIPLIER;

        stepPlayerMovement(
          player,
          {
            moveX: input.moveX,
            moveY: input.moveY,
            aimAngle: input.aimAngle,
            dashPressed: false,
          },
          dt,
          this.map.obstacles,
          hazards,
          this.map.worldSize,
        );
        player.speedMultiplier = savedMult;
        player.vx = (player.x - prevX) / safeDt;
        player.vy = (player.y - prevY) / safeDt;
        this.playerGrid.update(player);

        player.bleedoutRemainingSec = Math.max(0, player.bleedoutRemainingSec - dt);
        if (player.bleedoutRemainingSec <= 0) {
          player.lifeState = 'spectating';
          player.reviveProgress = 0;
        }
        continue;
      }

      player.aimAngle = input.aimAngle;
      const prevX = player.x;
      const prevY = player.y;

      const stepResult = stepPlayerMovement(
        player,
        {
          moveX: input.moveX,
          moveY: input.moveY,
          aimAngle: input.aimAngle,
          dashPressed,
        },
        dt,
        this.map.obstacles,
        hazards,
        this.map.worldSize,
      );
      player.vx = (player.x - prevX) / safeDt;
      player.vy = (player.y - prevY) / safeDt;
      this.playerGrid.update(player);

      this.applyToxicPuddleDamage(player, stepResult.inToxicPuddle, dt);
      if (player.lifeState !== 'alive') {
        continue;
      }

      player.timeSinceDamageSec += dt;
      if (
        player.maxShield > 0 &&
        player.shield < player.maxShield &&
        player.timeSinceDamageSec >= NANO_SHIELD_REGEN_DELAY_SEC
      ) {
        player.shield = Math.min(
          player.maxShield,
          player.shield + NANO_SHIELD_REGEN_PER_SEC * dt,
        );
      }

      if (player.fireCooldownSec > 0) {
        player.fireCooldownSec = Math.max(0, player.fireCooldownSec - dt);
      }

      if (input.firing && player.fireCooldownSec <= 0) {
        const profile = getWeaponProfile(
          player.weaponId,
          player.weaponLevel,
          Boolean(player.evolvedWeaponId),
        );
        this.spawnWeaponProjectiles(player, profile);
        player.fireCooldownSec = 1 / profile.fireRate;
      }
    }
  }

  private stepProximityRevives(dt: number): void {
    if (this.config.mode !== 'coop') return;

    const radiusSq = COOP_REVIVE_RADIUS * COOP_REVIVE_RADIUS;
    for (const downed of this.players.values()) {
      if (downed.lifeState !== 'downed') continue;

      const nearby = this.playerGrid.queryCircle(
        downed.x,
        downed.y,
        COOP_REVIVE_RADIUS,
        this.playerScratch,
      );

      let reviver: SimPlayer | null = null;
      for (const candidate of nearby) {
        if (candidate.id === downed.id || candidate.lifeState !== 'alive') continue;
        if (distSq(downed.x, downed.y, candidate.x, candidate.y) <= radiusSq) {
          reviver = candidate;
          break;
        }
      }

      if (reviver !== null) {
        downed.reviveProgress = Math.min(
          1,
          downed.reviveProgress + dt / COOP_REVIVE_DURATION_SEC,
        );
        if (downed.reviveProgress >= 1) {
          downed.lifeState = 'alive';
          downed.hp = Math.round(downed.maxHp * COOP_REVIVE_HP_RATIO);
          downed.invulnTimerSec = POST_REVIVE_INVULN_SEC;
          downed.bleedoutRemainingSec = 0;
          downed.reviveProgress = 0;
          reviver.revives += 1;
          this.teamScore += COOP_REVIVE_SCORE_BONUS;
          this.events.push({
            kind: 'revive',
            revivedPlayerId: downed.id,
            reviverPlayerId: reviver.id,
          });
        }
      } else {
        downed.reviveProgress = Math.max(0, downed.reviveProgress - dt * REVIVE_DECAY_PER_SEC);
      }
    }
  }

  private stepZombies(dt: number): void {
    if (this.zombies.size === 0) return;

    this.alivePlayersScratch.length = 0;
    for (const p of this.players.values()) {
      if (p.lifeState === 'alive') {
        this.alivePlayersScratch.push({
          id: p.id,
          x: p.x,
          y: p.y,
          vx: p.vx,
          vy: p.vy,
        });
      }
    }

    const ctx: BossStepContext = {
      dt,
      wave: this.wave,
      difficulty: this.difficultyMods,
      worldSize: this.map.worldSize,
      obstacleGrid: this.obstacleGrid,
      zombieGrid: this.zombieGrid,
      alivePlayers: this.alivePlayersScratch,
      activeZombieCount: this.zombies.size,
      maxActiveZombies: MAX_ACTIVE_ZOMBIES,
      prng: this.prng,
      emitEvent: (event) => {
        this.events.push(event);
      },
      spawnBullet: (bullet) => {
        this.spawnZombieProjectile(bullet);
      },
      spawnMortar: (mortar) => {
        this.pendingMortars.push(mortar);
      },
      spawnBeam: (beam) => {
        this.pendingBeams.push(beam);
      },
      summonZombie: (archetype, sx, sy) => {
        if (this.zombies.size < MAX_ACTIVE_ZOMBIES) {
          this.spawnZombie(archetype, sx, sy);
        }
      },
      detonateBloater: (zombie) => {
        this.detonateBloater(zombie);
      },
    };

    const currentZombies = Array.from(this.zombies.values());
    for (const zombie of currentZombies) {
      if (zombie.hp <= 0 || !this.zombies.has(zombie.id)) {
        continue;
      }

      if (zombie.isBoss) {
        stepBossAI(zombie, ctx);
      } else {
        stepZombieAI(zombie, ctx);
      }

      if (zombie.hp <= 0 || !this.zombies.has(zombie.id)) {
        continue;
      }

      this.checkZombieContactDamage(zombie);
    }
  }

  private checkZombieContactDamage(zombie: SimZombie): void {
    if (zombie.contactCooldownSec > 0) return;

    const candidates = this.playerGrid.queryCircle(
      zombie.x,
      zombie.y,
      zombie.radius + PLAYER_HITBOX_RADIUS,
      this.playerScratch,
    );

    for (const player of candidates) {
      if (player.lifeState !== 'alive') continue;
      if (player.dashTimeRemainingSec > 0 || player.invulnTimerSec > 0) continue;

      if (
        circleCircleIntersects(
          { x: zombie.x, y: zombie.y, r: zombie.radius },
          { x: player.x, y: player.y, r: PLAYER_HITBOX_RADIUS },
        )
      ) {
        zombie.contactCooldownSec = ZOMBIE_CONTACT_COOLDOWN_SEC;
        const eliminated = this.damagePlayer(player, zombie.contactDamage, 'normal');
        if (eliminated && this.config.mode === 'br') {
          const killerName = zombie.isBoss
            ? BOSS_DEFS[zombie.archetype as BossArchetype].name
            : ZOMBIE_DEFS[zombie.archetype as ZombieArchetype].name;
          this.handleBrPlayerEliminated(player, `zombie:${zombie.id}`, killerName);
        }
        break;
      }
    }
  }

  private stepPendingMortars(dt: number): void {
    if (this.pendingMortars.length === 0) return;

    const surviving: PendingMortar[] = [];
    for (const mortar of this.pendingMortars) {
      mortar.remainingSec -= dt;
      if (mortar.remainingSec > 0) {
        surviving.push(mortar);
        continue;
      }

      this.events.push({
        kind: 'explosion',
        x: Math.round(mortar.x),
        y: Math.round(mortar.y),
        radius: mortar.radius,
        color: COLORS.zombieNecroViolet,
      });

      const candidates = this.playerGrid.queryCircle(
        mortar.x,
        mortar.y,
        mortar.radius,
        this.playerScratch,
      );
      const rSq = mortar.radius * mortar.radius;
      for (const player of candidates) {
        if (player.lifeState !== 'alive') continue;
        if (player.dashTimeRemainingSec > 0 || player.invulnTimerSec > 0) continue;
        if (distSq(mortar.x, mortar.y, player.x, player.y) <= rSq) {
          if (this.damagePlayer(player, mortar.damage, 'normal') && this.config.mode === 'br') {
            this.handleBrPlayerEliminated(player, 'zombie:mortar', 'Mortar Husk');
          }
        }
      }
    }
    this.pendingMortars = surviving;
  }

  private stepSubWeapons(dt: number): void {
    let hasAnySubWeapon = false;
    for (const player of this.players.values()) {
      if (player.lifeState === 'alive' && player.subWeapons.length > 0) {
        hasAnySubWeapon = true;
        break;
      }
    }
    if (!hasAnySubWeapon) return;

    const pvpEnabled = this.config.mode === 'br' && this.graceRemainingSec <= 0;
    const ctx: SubWeaponStepContext<SimPlayer> = {
      worldSize: this.map.worldSize,
      pvpEnabled,
      zombieGrid: this.zombieGrid,
      playerGrid: this.playerGrid,
      damageZombie: (zombie, amount, ownerId, knockbackPx, kbDirX, kbDirY) => {
        this.applyDirectDamageToZombie(
          zombie,
          amount,
          ownerId,
          'normal',
          knockbackPx,
          kbDirX,
          kbDirY,
        );
      },
      damageEnemyPlayer: (target, amount, ownerId, knockbackPx, kbDirX, kbDirY) => {
        this.applyDirectDamageToEnemyPlayer(
          target,
          amount,
          ownerId,
          'pvp',
          knockbackPx,
          kbDirX,
          kbDirY,
        );
      },
      spawnProjectile: (spec) => {
        const bullet: SimProjectile = {
          id: this.nextBulletId++,
          ownerId: spec.ownerId,
          faction: 'player',
          x: spec.x,
          y: spec.y,
          vx: spec.vx,
          vy: spec.vy,
          radius: spec.radius,
          damage: spec.damage,
          color: spec.color,
          remainingRange: spec.range,
          pierceRemaining: 0,
          ricochetRemaining: 0,
          knockback: 0,
          slowFactor: 1.0,
          slowDurationSec: 0,
          hitTargetIds: new Set<string>(),
          homingStacks: 0,
          explosiveStacks: 0,
          splitStacks: 0,
          critStacks: 0,
          isSplitChild: false,
          isNovaChild: false,
        };
        if (!this.checkObstacleHit(bullet)) {
          this.bullets.push(bullet);
        }
      },
      clearEnemyBulletsInRadius: (cx, cy, radius) => {
        const rSq = radius * radius;
        this.bullets = this.bullets.filter(
          (b) => b.faction === 'player' || distSq(b.x, b.y, cx, cy) > rSq,
        );
      },
      spawnFriendlyMortar: (mortar) => {
        this.pendingFriendlyMortars.push(mortar);
      },
      emitEvent: (event) => {
        this.events.push(event);
      },
    };

    for (const player of this.players.values()) {
      if (player.lifeState === 'alive' && player.subWeapons.length > 0) {
        stepPlayerSubWeapons(player, dt, ctx);
      }
    }
  }

  private stepPendingFriendlyMortars(dt: number): void {
    if (this.pendingFriendlyMortars.length === 0) return;

    const pvpEnabled = this.config.mode === 'br' && this.graceRemainingSec <= 0;
    const surviving: PendingFriendlyMortar[] = [];

    for (const mortar of this.pendingFriendlyMortars) {
      mortar.remainingSec -= dt;
      if (mortar.remainingSec > 0) {
        surviving.push(mortar);
        continue;
      }

      this.events.push({
        kind: 'explosion',
        x: Math.round(mortar.x),
        y: Math.round(mortar.y),
        radius: mortar.radius,
        color: COLORS.zombieAcidLime,
      });

      const zombieCandidates = this.zombieGrid.queryCircle(
        mortar.x,
        mortar.y,
        mortar.radius,
        this.zombieScratch,
      );
      for (const zombie of zombieCandidates) {
        if (zombie.hp <= 0) continue;
        this.applyDirectDamageToZombie(zombie, mortar.damage, mortar.ownerId, 'normal');
      }

      if (pvpEnabled) {
        const playerCandidates = this.playerGrid.queryCircle(
          mortar.x,
          mortar.y,
          mortar.radius,
          this.playerScratch,
        );
        for (const target of playerCandidates) {
          if (target.id === mortar.ownerId || target.lifeState !== 'alive') continue;
          this.applyDirectDamageToEnemyPlayer(target, mortar.damage, mortar.ownerId, 'pvp');
        }
      }
    }

    this.pendingFriendlyMortars = surviving;
  }

  private stepXpOrbs(dt: number): void {
    if (this.xpOrbs.size === 0) return;

    const alivePlayers: SimPlayer[] = [];
    for (const p of this.players.values()) {
      if (p.lifeState === 'alive') {
        alivePlayers.push(p);
      }
    }
    if (alivePlayers.length === 0) return;

    const collectRadius = PLAYER_VISUAL_RADIUS + XP_ORB_RADIUS;
    const collectRadiusSq = collectRadius * collectRadius;
    const breatherMagnet = this.config.mode === 'coop' && this.inBreather;
    const orbTargets = new Map<number, { orb: SimXpOrb; player: SimPlayer; dSq: number }>();

    if (breatherMagnet) {
      for (const orb of this.xpOrbs.values()) {
        let bestPlayer: SimPlayer | null = null;
        let bestDistSq = Infinity;
        for (const p of alivePlayers) {
          const dSq = distSq(orb.x, orb.y, p.x, p.y);
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestPlayer = p;
          }
        }
        if (bestPlayer) {
          orbTargets.set(orb.id, { orb, player: bestPlayer, dSq: bestDistSq });
        }
      }
    } else {
      for (const player of alivePlayers) {
        const pickupSq = player.pickupRadius * player.pickupRadius;
        const queryRadius = Math.max(player.pickupRadius, collectRadius);
        const nearby = this.xpOrbGrid.queryCircle(
          player.x,
          player.y,
          queryRadius,
          this.xpOrbScratch,
        );
        for (const orb of nearby) {
          const dSq = distSq(orb.x, orb.y, player.x, player.y);
          if (dSq > pickupSq && dSq > collectRadiusSq) continue;
          const existing = orbTargets.get(orb.id);
          if (!existing || dSq < existing.dSq) {
            orbTargets.set(orb.id, { orb, player, dSq });
          }
        }
      }
    }

    const speed = breatherMagnet ? XP_ORB_BREATHER_MAGNET_SPEED : XP_ORB_MAGNET_SPEED;
    const maxMove = speed * dt;

    for (const { orb, player, dSq } of orbTargets.values()) {
      if (dSq <= collectRadiusSq) {
        this.xpOrbs.delete(orb.id);
        this.xpOrbGrid.remove(orb);
        this.grantXp(player.id, orb.value);
        continue;
      }

      const d = Math.sqrt(dSq);
      if (d - maxMove <= collectRadius) {
        this.xpOrbs.delete(orb.id);
        this.xpOrbGrid.remove(orb);
        this.grantXp(player.id, orb.value);
        continue;
      }

      orb.x += ((player.x - orb.x) / d) * maxMove;
      orb.y += ((player.y - orb.y) / d) * maxMove;
      this.xpOrbGrid.update(orb);
    }
  }

  private stepPendingBeams(dt: number): void {
    if (this.pendingBeams.length === 0) return;

    const surviving: PendingBeam[] = [];
    for (const beam of this.pendingBeams) {
      const boss = this.zombies.get(beam.bossId);
      if (!boss || boss.hp <= 0) {
        continue;
      }

      beam.elapsedSec += dt;
      const progress = clamp(beam.elapsedSec / Math.max(0.001, beam.durationSec), 0, 1);
      const angle = beam.startAngle + beam.sweepRad * progress;
      const endX = beam.x + Math.cos(angle) * beam.length;
      const endY = beam.y + Math.sin(angle) * beam.length;

      for (const [playerId, cd] of beam.tickDamageCooldownByPlayer) {
        const nextCd = cd - dt;
        if (nextCd <= 0) {
          beam.tickDamageCooldownByPlayer.delete(playerId);
        } else {
          beam.tickDamageCooldownByPlayer.set(playerId, nextCd);
        }
      }

      const abx = endX - beam.x;
      const aby = endY - beam.y;
      const abLenSq = abx * abx + aby * aby;
      const hitRadius = PLAYER_HITBOX_RADIUS + beam.width * 0.5;
      const hitRadiusSq = hitRadius * hitRadius;

      for (const player of this.players.values()) {
        if (player.lifeState !== 'alive') continue;
        if (player.dashTimeRemainingSec > 0 || player.invulnTimerSec > 0) continue;
        if (beam.tickDamageCooldownByPlayer.has(player.id)) continue;

        let t = 0;
        if (abLenSq > 0) {
          t = clamp(((player.x - beam.x) * abx + (player.y - beam.y) * aby) / abLenSq, 0, 1);
        }
        const closestX = beam.x + abx * t;
        const closestY = beam.y + aby * t;
        if (distSq(player.x, player.y, closestX, closestY) <= hitRadiusSq) {
          beam.tickDamageCooldownByPlayer.set(player.id, 0.25);
          if (this.damagePlayer(player, beam.damage, 'normal') && this.config.mode === 'br') {
            const bossName = BOSS_DEFS[boss.archetype as BossArchetype]?.name ?? 'Boss';
            this.handleBrPlayerEliminated(player, `boss:${boss.id}`, bossName);
          }
        }
      }

      if (beam.elapsedSec < beam.durationSec) {
        surviving.push(beam);
      }
    }
    this.pendingBeams = surviving;
  }

  private stepComboDecay(dt: number): void {
    if (this.comboTimerSec > 0) {
      this.comboTimerSec = Math.max(0, this.comboTimerSec - dt);
      if (this.comboTimerSec === 0) {
        this.comboKills = 0;
        this.comboMultiplier = 1.0;
      }
    }
  }

  private startCoopWave(): void {
    if (this.wave % 5 === 0) {
      const bossArchetype = getBossForWave(this.wave);
      const bossRadius = BOSS_DEFS[bossArchetype].radius;
      const pos = this.findClearWaveSpawnPosition(bossRadius);
      this.spawnBoss(bossArchetype, pos.x, pos.y);
      this.zombiesToSpawnInWave = Math.round(this.computeWaveTotal(this.wave) * 0.45);
      this.spawnTimerSec = 1.2;
      return;
    }

    if (this.wave % 3 === 0) {
      const candidateIndex = Math.floor(this.prng.next() * MINI_BOSS_CANDIDATES.length);
      const miniArch = MINI_BOSS_CANDIDATES[candidateIndex] ?? 'brute';
      const miniRadius = Math.round(
        ZOMBIE_DEFS[miniArch].radius * MINI_BOSS_RADIUS_MULTIPLIER,
      );
      const pos = this.findClearWaveSpawnPosition(miniRadius);
      this.spawnZombie(miniArch, pos.x, pos.y, {
        isMiniBoss: true,
        hpScale: getCoopPlayerScale(Math.max(1, this.players.size)),
      });
    }

    this.zombiesToSpawnInWave = this.computeWaveTotal(this.wave);
    this.spawnTimerSec = 0.5;
  }

  private stepCoopWaves(dt: number): void {
    if (this.inBreather) {
      this.breatherRemainingSec = Math.max(0, this.breatherRemainingSec - dt);
      if (this.breatherRemainingSec <= 0) {
        this.inBreather = false;
        this.wave += 1;
        this.waveHadDown = false;
        this.startCoopWave();
      }
      return;
    }

    if (this.zombiesToSpawnInWave > 0) {
      this.spawnTimerSec -= dt;
      if (this.spawnTimerSec <= 0 && this.zombies.size < MAX_ACTIVE_ZOMBIES) {
        const batch = Math.min(
          this.zombiesToSpawnInWave,
          2 + Math.floor(this.wave / 2),
          MAX_ACTIVE_ZOMBIES - this.zombies.size,
        );
        for (let i = 0; i < batch; i++) {
          this.spawnWaveZombie();
          this.zombiesToSpawnInWave -= 1;
        }
        this.spawnTimerSec = clamp(1.5 - this.wave * 0.08, 0.55, 1.5);
      }
      return;
    }

    if (this.zombies.size === 0 && this.waveInitialized) {
      this.inBreather = true;
      this.breatherRemainingSec = COOP_WAVE_BREATHER_SEC;

      const waveBonus = this.wave * 500;
      const noDownBonus = this.waveHadDown ? 0 : 500;
      this.teamScore += Math.round(
        (waveBonus + noDownBonus) * this.difficultyMods.coopScoreMultiplier,
      );

      this.reviveAndRespawnWaveClear();
    }
  }

  private reviveAndRespawnWaveClear(): void {
    let anchor: { x: number; y: number } = this.map.coopSpawnCenter;
    for (const p of this.players.values()) {
      if (p.lifeState === 'alive') {
        anchor = { x: p.x, y: p.y };
        break;
      }
    }

    let respawnIndex = 0;
    for (const p of this.players.values()) {
      if (p.lifeState === 'downed') {
        p.lifeState = 'alive';
        p.hp = Math.round(p.maxHp * COOP_REVIVE_HP_RATIO);
        p.invulnTimerSec = POST_REVIVE_INVULN_SEC;
        p.bleedoutRemainingSec = 0;
        p.reviveProgress = 0;
      } else if (p.lifeState === 'spectating') {
        p.lifeState = 'alive';
        p.hp = Math.round(p.maxHp * COOP_RESPAWN_HP_RATIO);
        p.invulnTimerSec = POST_REVIVE_INVULN_SEC;
        p.bleedoutRemainingSec = 0;
        p.reviveProgress = 0;
        const angle = (respawnIndex * Math.PI * 2) / 6;
        respawnIndex += 1;
        p.x = anchor.x + Math.cos(angle) * 45;
        p.y = anchor.y + Math.sin(angle) * 45;
        this.resolvePlayerObstaclesAndBounds(p);
        this.playerGrid.update(p);
      }
    }
  }

  private checkCoopTeamWipe(): void {
    if (this.players.size === 0 || this.matchEnded) return;

    let aliveCount = 0;
    for (const p of this.players.values()) {
      if (p.lifeState === 'alive') {
        aliveCount += 1;
        break;
      }
    }

    if (aliveCount > 0) return;

    this.matchEnded = true;
    const sortedPlayers = Array.from(this.players.values())
      .sort((a, b) => b.kills - a.kills || b.damageDealt - a.damageDealt)
      .map((p, idx): PlayerMatchSummary => {
        const entry: PlayerMatchSummary = {
          id: p.id,
          nickname: p.nickname,
          isBot: p.isBot,
          placement: idx + 1,
          weaponId: p.weaponId,
          level: p.level,
          zombieKills: p.kills,
          playerKills: p.playerKills,
          damageDealt: Math.round(p.damageDealt),
          revives: p.revives,
        };
        if (p.evolvedWeaponId !== undefined) {
          entry.evolvedWeaponId = p.evolvedWeaponId;
        }
        return entry;
      });

    this.matchOverMessage = {
      type: 'match_over',
      mode: 'coop',
      victory: false,
      summary: {
        durationSec: Math.round(this.elapsedSec),
        waveReached: this.wave,
        teamScore: this.teamScore,
        difficulty: this.config.difficulty,
        players: sortedPlayers,
      },
      leaderboardUpdated: false,
    };

    this.onMatchOver?.(this.matchOverMessage);
  }

  private stepPickups(): void {
    if (this.pickups.size === 0) return;

    const collectRadiusSq = PICKUP_COLLECT_RADIUS * PICKUP_COLLECT_RADIUS;
    for (const player of this.players.values()) {
      if (player.lifeState !== 'alive') continue;

      const candidates = this.pickupGrid.queryCircle(
        player.x,
        player.y,
        PICKUP_COLLECT_RADIUS,
        this.pickupScratch,
      );
      for (const pickup of candidates) {
        if (!this.pickups.has(pickup.id)) continue;
        if (distSq(player.x, player.y, pickup.x, pickup.y) > collectRadiusSq) {
          continue;
        }

        this.pickups.delete(pickup.id);
        this.pickupGrid.remove(pickup);

        if (pickup.kind === 'medkit') {
          const healTarget = Math.round(player.maxHp * BR_MEDKIT_HEAL_RATIO);
          const prevHp = player.hp;
          player.hp = Math.min(player.maxHp, player.hp + healTarget);
          const healed = Math.max(0, Math.round(player.hp - prevHp));
          if (healed > 0) {
            this.events.push({
              kind: 'hit',
              x: Math.round(player.x),
              y: Math.round(player.y),
              amount: healed,
              style: 'heal',
              targetId: player.id,
            });
          }
        } else if (pickup.kind === 'upgrade_orb') {
          const offer = rollUpgradeOffer(player, this.prng);
          player.upgradeQueue.push(offer);
          this.onUpgradeOffer?.(player.id, {
            type: 'upgrade_offer',
            queueCount: player.upgradeQueue.length,
            choices: player.upgradeQueue[0]!,
          });
          this.events.push({
            kind: 'levelUp',
            playerId: player.id,
            level: player.level,
          });
        }
      }
    }
  }

  private stepBrStorm(dt: number): void {
    if (!this.storm) return;

    this.storm.step(dt);
    const dps = this.storm.getDps();
    if (dps <= 0) return;

    for (const player of this.players.values()) {
      if (player.lifeState !== 'alive') continue;

      if (!this.storm.isOutsideStorm(player.x, player.y)) {
        player.stormEventAccumSec = 0;
        player.stormDamageAccum = 0;
        continue;
      }

      // Storm DoT intentionally bypasses dash i-frames so the storm cannot be cheesed
      player.timeSinceDamageSec = 0;
      const dmg = dps * dt;
      let remaining = dmg;
      if (player.shield > 0) {
        const absorbed = Math.min(player.shield, remaining);
        player.shield -= absorbed;
        remaining -= absorbed;
      }
      if (remaining > 0) {
        player.hp = Math.max(0, player.hp - remaining);
      }

      player.stormEventAccumSec += dt;
      player.stormDamageAccum += dmg;

      if (player.stormEventAccumSec + 1e-6 >= STORM_EVENT_INTERVAL_SEC || player.hp <= 0) {
        this.events.push({
          kind: 'hit',
          x: Math.round(player.x),
          y: Math.round(player.y),
          amount: Math.max(1, Math.round(player.stormDamageAccum)),
          style: 'burn',
          targetId: player.id,
        });
        player.stormEventAccumSec = 0;
        player.stormDamageAccum = 0;
      }

      if (player.hp <= 0) {
        this.handleBrPlayerEliminated(player, 'storm', 'Toxic Storm');
      }
    }
  }

  private handleBrPlayerEliminated(
    victim: SimPlayer,
    killerId: string,
    killerName?: string,
  ): void {
    if (this.config.mode !== 'br') {
      victim.hp = 0;
      victim.lifeState = 'spectating';
      return;
    }
    if (victim.placement !== undefined) {
      return;
    }

    let otherAliveCount = 0;
    for (const p of this.players.values()) {
      if (p.id !== victim.id && p.lifeState === 'alive') {
        otherAliveCount += 1;
      }
    }

    victim.placement = otherAliveCount + 1;
    victim.hp = 0;
    victim.lifeState = 'spectating';

    const rx = Math.round(victim.x);
    const ry = Math.round(victim.y);
    this.events.push({
      kind: 'kill',
      x: rx,
      y: ry,
      victimId: victim.id,
      victimName: victim.nickname,
      killerId,
      killerName,
      isPlayerKill: true,
    });

    // Kill-Bounty Loot Piñata (SPEC §6.2)
    const totalXp = Math.round(60 + victim.level * 28);
    const gemCount = BR_LOOT_PINATA_GEM_COUNT;
    const baseValue = Math.floor(totalXp / gemCount);
    const remainder = totalXp % gemCount;
    const orbMin = XP_ORB_RADIUS + 4;
    const orbMax = Math.max(orbMin + 4, this.map.worldSize - XP_ORB_RADIUS - 4);

    for (let i = 0; i < gemCount; i++) {
      const value = baseValue + (i < remainder ? 1 : 0);
      if (value <= 0) continue;
      const angle = (i * Math.PI * 2) / gemCount + this.prng.range(-0.18, 0.18);
      const distPx = this.prng.range(35, 70);
      const orb: SimXpOrb = {
        id: this.nextXpOrbId++,
        x: clamp(victim.x + Math.cos(angle) * distPx, orbMin, orbMax),
        y: clamp(victim.y + Math.sin(angle) * distPx, orbMin, orbMax),
        radius: XP_ORB_RADIUS,
        value,
      };
      this.xpOrbs.set(orb.id, orb);
      this.xpOrbGrid.insert(orb);
    }

    this.spawnPickup('medkit', victim.x - 26, victim.y);
    this.spawnPickup('upgrade_orb', victim.x + 26, victim.y);

    this.events.push({
      kind: 'explosion',
      x: rx,
      y: ry,
      radius: 90,
      color: COLORS.playerAmber,
    });
  }

  private spawnBrStarterZombies(): void {
    for (const player of this.players.values()) {
      if (player.lifeState !== 'alive') continue;
      for (let i = 0; i < BR_STARTER_SHAMBLERS_PER_PLAYER; i++) {
        if (this.zombies.size >= BR_MAX_ACTIVE_ZOMBIES) return;
        const pos = this.findClearRingPositionAround(
          player.x,
          player.y,
          260,
          340,
          ZOMBIE_DEFS.shambler.radius,
        );
        this.spawnZombie('shambler', pos.x, pos.y);
      }
    }
  }

  private stepBrZombies(dt: number): void {
    if (!this.storm) return;

    const circle = this.storm.getCurrentCircle();
    const decayRadius = circle.radius + BR_ZOMBIE_STORM_DECAY_BUFFER_PX;
    const decayRadiusSq = decayRadius * decayRadius;
    const decayDmg = BR_ZOMBIE_STORM_DECAY_DPS * dt;

    for (const zombie of Array.from(this.zombies.values())) {
      if (zombie.hp <= 0) continue;
      if (distSq(zombie.x, zombie.y, circle.x, circle.y) > decayRadiusSq) {
        zombie.hp -= decayDmg;
        if (zombie.hp <= 0) {
          this.zombieGrid.remove(zombie);
          this.zombies.delete(zombie.id);
          zombie.hp = 0;
        }
      }
    }

    if (!this.autoBrSpawns) {
      return;
    }

    const stormPhase = this.storm.getPhase();
    if (stormPhase >= 4 && !this.brFinalMiniBossSpawned) {
      this.brFinalMiniBossSpawned = true;
      const candidateIndex = Math.floor(this.prng.next() * MINI_BOSS_CANDIDATES.length);
      const miniArch = MINI_BOSS_CANDIDATES[candidateIndex] ?? 'brute';
      const miniRadius = Math.round(
        ZOMBIE_DEFS[miniArch].radius * MINI_BOSS_RADIUS_MULTIPLIER,
      );
      const nextCircle = this.storm.getNextCircle();
      const pos = this.findClearBrCircleSpawnPosition(
        nextCircle.x,
        nextCircle.y,
        Math.max(80, Math.min(200, Math.max(nextCircle.radius, circle.radius * 0.5))),
        miniRadius,
        false,
      );
      this.spawnZombie(miniArch, pos.x, pos.y, { isMiniBoss: true });
    }

    this.brSpawnTimerSec -= dt;
    if (this.brSpawnTimerSec > 0) {
      return;
    }
    this.brSpawnTimerSec = clamp(2.6 - (stormPhase - 1) * 0.3, 1.3, 2.6);

    if (this.zombies.size >= BR_MAX_ACTIVE_ZOMBIES) {
      return;
    }

    let aliveCount = 0;
    for (const p of this.players.values()) {
      if (p.lifeState === 'alive') {
        aliveCount += 1;
      }
    }
    if (aliveCount === 0) return;

    const batch = Math.min(
      Math.max(2, Math.min(4, Math.ceil(aliveCount * 0.5) + (stormPhase >= 3 ? 1 : 0))),
      BR_MAX_ACTIVE_ZOMBIES - this.zombies.size,
    );
    const spawnRadius = Math.max(120, circle.radius * 0.9);

    for (let i = 0; i < batch; i++) {
      const arch = this.pickBrPhaseArchetype(stormPhase);
      const def = ZOMBIE_DEFS[arch];
      const pos = this.findClearBrCircleSpawnPosition(
        circle.x,
        circle.y,
        spawnRadius,
        def.radius,
        true,
      );
      this.spawnZombie(arch, pos.x, pos.y);
    }
  }

  private pickBrPhaseArchetype(phase: number): ZombieArchetype {
    const pool =
      phase <= 1
        ? BR_PHASE_1_POOL
        : phase === 2
          ? BR_PHASE_2_POOL
          : phase === 3
            ? BR_PHASE_3_POOL
            : BR_PHASE_4_ELITE_POOL;

    let totalWeight = 0;
    for (const arch of pool) {
      totalWeight += ZOMBIE_DEFS[arch].spawnWeight;
    }

    let roll = this.prng.next() * totalWeight;
    for (const arch of pool) {
      roll -= ZOMBIE_DEFS[arch].spawnWeight;
      if (roll <= 0) {
        return arch;
      }
    }
    return pool[0] ?? 'shambler';
  }

  private isPositionClearOfObstacles(x: number, y: number, entityRadius: number): boolean {
    const hits = this.obstacleGrid.queryCircle(x, y, entityRadius + 10, this.obstacleScratch);
    for (const item of hits) {
      if (resolveCircleObstacle({ x, y, r: entityRadius + 6 }, item.obstacle) !== null) {
        return false;
      }
    }
    return true;
  }

  private findClearRingPositionAround(
    cx: number,
    cy: number,
    minDist: number,
    maxDist: number,
    entityRadius: number,
  ): { x: number; y: number } {
    const minBound = WORLD_EDGE_PADDING;
    const maxBound = Math.max(minBound + 10, this.map.worldSize - WORLD_EDGE_PADDING);

    let fallbackX = clamp(cx + minDist, minBound, maxBound);
    let fallbackY = clamp(cy, minBound, maxBound);

    for (let attempt = 0; attempt < 12; attempt++) {
      const angle = this.prng.next() * Math.PI * 2;
      const distPx = this.prng.range(minDist, maxDist);
      const px = clamp(cx + Math.cos(angle) * distPx, minBound, maxBound);
      const py = clamp(cy + Math.sin(angle) * distPx, minBound, maxBound);
      if (attempt === 0) {
        fallbackX = px;
        fallbackY = py;
      }
      if (this.isPositionClearOfObstacles(px, py, entityRadius)) {
        return { x: px, y: py };
      }
    }

    return { x: fallbackX, y: fallbackY };
  }

  private findClearBrCircleSpawnPosition(
    cx: number,
    cy: number,
    maxRadius: number,
    entityRadius: number,
    avoidPlayers: boolean,
  ): { x: number; y: number } {
    const minBound = WORLD_EDGE_PADDING;
    const maxBound = Math.max(minBound + 10, this.map.worldSize - WORLD_EDGE_PADDING);

    let fallbackX = clamp(cx, minBound, maxBound);
    let fallbackY = clamp(cy, minBound, maxBound);
    let obstacleClearFallback: { x: number; y: number } | null = null;

    for (let attempt = 0; attempt < 14; attempt++) {
      const angle = this.prng.next() * Math.PI * 2;
      const distPx = Math.sqrt(this.prng.next()) * maxRadius;
      const px = clamp(cx + Math.cos(angle) * distPx, minBound, maxBound);
      const py = clamp(cy + Math.sin(angle) * distPx, minBound, maxBound);
      if (attempt === 0) {
        fallbackX = px;
        fallbackY = py;
      }

      if (!this.isPositionClearOfObstacles(px, py, entityRadius)) {
        continue;
      }
      obstacleClearFallback = { x: px, y: py };

      if (avoidPlayers) {
        const nearPlayers = this.playerGrid.queryCircle(px, py, 200, this.playerScratch);
        const hasAliveNear = nearPlayers.some((p) => p.lifeState === 'alive');
        if (hasAliveNear) {
          continue;
        }
      }

      return { x: px, y: py };
    }

    return obstacleClearFallback ?? { x: fallbackX, y: fallbackY };
  }

  private checkBrVictoryRoyale(): void {
    if (!this.brCombatantsCaptured || this.matchEnded) {
      return;
    }

    let aliveCount = 0;
    let survivor: SimPlayer | undefined;
    for (const p of this.players.values()) {
      if (p.lifeState === 'alive') {
        aliveCount += 1;
        survivor = p;
      }
    }

    const shouldEnd =
      (this.totalCombatantsAtStart >= 2 && aliveCount <= 1) ||
      (this.totalCombatantsAtStart === 1 && aliveCount === 0);
    if (!shouldEnd) {
      return;
    }

    let winnerId: string | undefined;
    if (aliveCount === 1 && survivor) {
      survivor.placement = 1;
      winnerId = survivor.id;
    }

    const sortedPlayers = Array.from(this.players.values())
      .sort(
        (a, b) =>
          (a.placement ?? Number.MAX_SAFE_INTEGER) -
          (b.placement ?? Number.MAX_SAFE_INTEGER),
      )
      .map((p): PlayerMatchSummary => {
        const entry: PlayerMatchSummary = {
          id: p.id,
          nickname: p.nickname,
          isBot: p.isBot,
          placement: p.placement ?? this.players.size,
          weaponId: p.weaponId,
          level: p.level,
          zombieKills: p.kills,
          playerKills: p.playerKills,
          damageDealt: Math.round(p.damageDealt),
          revives: p.revives,
        };
        if (p.evolvedWeaponId !== undefined) {
          entry.evolvedWeaponId = p.evolvedWeaponId;
        }
        return entry;
      });

    const msg: MatchOverMessage = {
      type: 'match_over',
      mode: 'br',
      victory: Boolean(winnerId),
      summary: {
        durationSec: Math.round(this.elapsedSec),
        difficulty: this.config.difficulty,
        players: sortedPlayers,
      },
      leaderboardUpdated: false,
    };
    if (winnerId !== undefined) {
      msg.winnerId = winnerId;
    }

    this.matchEnded = true;
    this.matchOverMessage = msg;
    this.onMatchOver?.(msg);
  }

  private computeWaveTotal(wave: number): number {
    return Math.round((8 + wave * 4) * getCoopPlayerScale(Math.max(1, this.players.size)));
  }

  private pickWaveArchetype(): ZombieArchetype {
    let totalWeight = 0;
    for (const arch of ZOMBIE_ARCHETYPES) {
      const def = ZOMBIE_DEFS[arch];
      if (def.minWave <= this.wave) {
        totalWeight += def.spawnWeight;
      }
    }

    let roll = this.prng.next() * totalWeight;
    for (const arch of ZOMBIE_ARCHETYPES) {
      const def = ZOMBIE_DEFS[arch];
      if (def.minWave <= this.wave) {
        roll -= def.spawnWeight;
        if (roll <= 0) {
          return arch;
        }
      }
    }
    return 'shambler';
  }

  private findClearWaveSpawnPosition(entityRadius: number): { x: number; y: number } {
    const aliveList: SimPlayer[] = [];
    for (const p of this.players.values()) {
      if (p.lifeState === 'alive') {
        aliveList.push(p);
      }
    }

    const anchor =
      aliveList.length > 0
        ? aliveList[Math.floor(this.prng.next() * aliveList.length)]!
        : this.map.coopSpawnCenter;

    const minBound = WORLD_EDGE_PADDING;
    const maxBound = Math.max(minBound + 10, this.map.worldSize - WORLD_EDGE_PADDING);

    let spawnX = clamp(anchor.x + 500, minBound, maxBound);
    let spawnY = clamp(anchor.y, minBound, maxBound);

    for (let attempt = 0; attempt < 8; attempt++) {
      const angle = this.prng.next() * Math.PI * 2;
      const distPx = 460 + this.prng.next() * 420;
      const cx = clamp(anchor.x + Math.cos(angle) * distPx, minBound, maxBound);
      const cy = clamp(anchor.y + Math.sin(angle) * distPx, minBound, maxBound);

      const hits = this.obstacleGrid.queryCircle(cx, cy, entityRadius + 10, this.obstacleScratch);
      let blocked = false;
      for (const item of hits) {
        if (resolveCircleObstacle({ x: cx, y: cy, r: entityRadius + 6 }, item.obstacle) !== null) {
          blocked = true;
          break;
        }
      }
      spawnX = cx;
      spawnY = cy;
      if (!blocked) {
        break;
      }
    }

    return { x: spawnX, y: spawnY };
  }

  private spawnWaveZombie(): void {
    const archetype = this.pickWaveArchetype();
    const def = ZOMBIE_DEFS[archetype];
    const pos = this.findClearWaveSpawnPosition(def.radius);
    this.spawnZombie(archetype, pos.x, pos.y);
  }

  private computeSpawnPosition(index: number): { x: number; y: number } {
    if (this.config.mode === 'br' && this.map.brSpawns.length > 0) {
      const brSpawn = this.map.brSpawns[index % this.map.brSpawns.length];
      if (brSpawn) {
        return { x: brSpawn.x, y: brSpawn.y };
      }
    }

    const center = this.map.coopSpawnCenter;
    if (index === 0) {
      return { x: center.x, y: center.y };
    }

    const ringSlots = Math.max(1, MAX_PLAYERS_PER_ROOM - 1);
    const angle = ((index - 1) * Math.PI * 2) / ringSlots;
    return {
      x: center.x + Math.cos(angle) * COOP_SPAWN_RING_RADIUS,
      y: center.y + Math.sin(angle) * COOP_SPAWN_RING_RADIUS,
    };
  }

  private resolvePlayerObstaclesAndBounds(player: SimPlayer): void {
    const r = PLAYER_VISUAL_RADIUS;
    for (let pass = 0; pass < 2; pass++) {
      let collided = false;
      for (const obstacle of this.map.obstacles) {
        const res = resolveCircleObstacle({ x: player.x, y: player.y, r }, obstacle);
        if (res !== null) {
          player.x = res.x;
          player.y = res.y;
          collided = true;
        }
      }
      if (!collided) {
        break;
      }
    }
    const clamped = clampCircleToWorld({ x: player.x, y: player.y, r }, this.map.worldSize);
    player.x = clamped.x;
    player.y = clamped.y;
  }

  private damagePlayer(
    player: SimPlayer,
    amount: number,
    style: DamageEventStyle,
    emitHit = true,
  ): boolean {
    if (player.lifeState !== 'alive') return false;
    if (player.dashTimeRemainingSec > 0 || player.invulnTimerSec > 0) return false;

    player.timeSinceDamageSec = 0;

    let remaining = amount;
    if (player.shield > 0) {
      const absorbed = Math.min(player.shield, remaining);
      player.shield -= absorbed;
      remaining -= absorbed;
    }
    if (remaining > 0) {
      player.hp = Math.max(0, player.hp - remaining);
    }

    if (emitHit) {
      this.events.push({
        kind: 'hit',
        x: Math.round(player.x),
        y: Math.round(player.y),
        amount: Math.max(1, Math.round(amount)),
        style,
        targetId: player.id,
      });
    }

    if (player.hp <= 0) {
      player.hp = 0;
      if (this.config.mode === 'coop') {
        player.lifeState = 'downed';
        player.bleedoutRemainingSec = COOP_BLEEDOUT_SEC;
        player.reviveProgress = 0;
        this.waveHadDown = true;
      } else {
        player.lifeState = 'spectating';
      }
      return true;
    }

    return false;
  }

  private applyToxicPuddleDamage(
    player: SimPlayer,
    inToxicPuddle: boolean,
    dt: number,
  ): void {
    if (!inToxicPuddle || player.dashTimeRemainingSec > 0 || player.invulnTimerSec > 0) {
      player.toxicEventAccumSec = 0;
      player.toxicDamageAccum = 0;
      return;
    }

    player.timeSinceDamageSec = 0;

    const dmg = TOXIC_PUDDLE_DPS * dt;
    let remaining = dmg;
    if (player.shield > 0) {
      const absorbed = Math.min(player.shield, remaining);
      player.shield -= absorbed;
      remaining -= absorbed;
    }
    if (remaining > 0) {
      player.hp = Math.max(0, player.hp - remaining);
    }
    player.toxicEventAccumSec += dt;
    player.toxicDamageAccum += dmg;

    if (player.toxicEventAccumSec + 1e-6 >= TOXIC_EVENT_INTERVAL_SEC || player.hp <= 0) {
      this.events.push({
        kind: 'hit',
        x: Math.round(player.x),
        y: Math.round(player.y),
        amount: Math.max(1, Math.round(player.toxicDamageAccum)),
        style: 'burn',
        targetId: player.id,
      });
      player.toxicEventAccumSec = 0;
      player.toxicDamageAccum = 0;
    }

    if (player.hp <= 0) {
      player.hp = 0;
      if (this.config.mode === 'coop') {
        player.lifeState = 'downed';
        player.bleedoutRemainingSec = COOP_BLEEDOUT_SEC;
        player.reviveProgress = 0;
        this.waveHadDown = true;
      } else {
        this.handleBrPlayerEliminated(player, 'hazard', 'Toxic Puddle');
      }
    }
  }

  private spawnWeaponProjectiles(
    player: SimPlayer,
    profile: WeaponProfile,
  ): void {
    const multishotStacks = player.mods.multishot ?? 0;
    const totalPellets = profile.pellets + multishotStacks;
    const damageScale = multishotStacks > 0 ? 1 / (1 + 0.14 * multishotStacks) : 1;
    const scaledDamage = Math.max(1, Math.round(profile.damage * damageScale));

    if (totalPellets <= 1) {
      const jitter = (this.prng.next() - 0.5) * profile.spreadRad;
      const angle = player.aimAngle + jitter;
      this.spawnSingleProjectile(player, profile, angle, scaledDamage);
      return;
    }

    const spreadRad =
      multishotStacks > 0
        ? Math.max(profile.spreadRad, 0.08 * (totalPellets - 1))
        : profile.spreadRad;
    const step = spreadRad / Math.max(1, totalPellets - 1);
    const start = -spreadRad * 0.5;
    const jitterScale = step * 0.2;

    for (let i = 0; i < totalPellets; i++) {
      const jitter = (this.prng.next() - 0.5) * jitterScale;
      const angle = player.aimAngle + start + i * step + jitter;
      const lateralOffset =
        player.evolvedWeaponId === 'ricochet_minigun'
          ? i % 2 === 0
            ? -RICOCHET_MINIGUN_BARREL_OFFSET_PX
            : RICOCHET_MINIGUN_BARREL_OFFSET_PX
          : 0;
      this.spawnSingleProjectile(
        player,
        profile,
        angle,
        scaledDamage,
        lateralOffset,
      );
    }
  }

  private spawnSingleProjectile(
    player: SimPlayer,
    profile: WeaponProfile,
    angle: number,
    damageOverride?: number,
    lateralOffsetPx = 0,
  ): void {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const bullet: SimProjectile = {
      id: this.nextBulletId++,
      ownerId: player.id,
      faction: 'player',
      x: player.x + cos * MUZZLE_OFFSET - sin * lateralOffsetPx,
      y: player.y + sin * MUZZLE_OFFSET + cos * lateralOffsetPx,
      vx: cos * profile.projectileSpeed,
      vy: sin * profile.projectileSpeed,
      radius: profile.projectileRadius,
      damage: damageOverride ?? profile.damage,
      color: profile.color,
      remainingRange: profile.range,
      pierceRemaining: profile.pierce + (player.mods.piercing ?? 0),
      ricochetRemaining: profile.ricochet + (player.mods.ricochet ?? 0),
      knockback: profile.knockback,
      slowFactor: profile.slowFactor,
      slowDurationSec: profile.slowDurationSec,
      hitTargetIds: new Set<string>(),
      homingStacks: player.mods.homing_guidance ?? 0,
      explosiveStacks: player.mods.explosive_rounds ?? 0,
      splitStacks: player.mods.split_shot ?? 0,
      critStacks: player.mods.overclocked_crits ?? 0,
      isSplitChild: false,
      evolvedWeaponId: player.evolvedWeaponId,
      isNovaChild: false,
    };

    // Guard against spawning inside an obstacle when pressed flush against cover
    if (this.checkObstacleHit(bullet)) {
      return;
    }

    this.bullets.push(bullet);
  }

  private spawnZombieProjectile(spec: ZombieBulletSpawn): void {
    const bullet: SimProjectile = {
      id: this.nextBulletId++,
      ownerId: spec.ownerId,
      faction: spec.faction,
      x: spec.x,
      y: spec.y,
      vx: spec.vx,
      vy: spec.vy,
      radius: spec.radius,
      damage: spec.damage,
      color: spec.color,
      remainingRange: spec.range,
      pierceRemaining: 0,
      ricochetRemaining: 0,
      knockback: 0,
      slowFactor: 1.0,
      slowDurationSec: 0,
      hitTargetIds: new Set<string>(),
      homingStacks: 0,
      explosiveStacks: 0,
      splitStacks: 0,
      critStacks: 0,
      isSplitChild: false,
      isNovaChild: false,
    };

    if (
      bullet.x < 0 ||
      bullet.x > this.map.worldSize ||
      bullet.y < 0 ||
      bullet.y > this.map.worldSize ||
      this.checkObstacleHit(bullet)
    ) {
      return;
    }

    this.bullets.push(bullet);
  }

  private stepProjectiles(dt: number): void {
    const pvpEnabled = this.config.mode === 'br' && this.graceRemainingSec <= 0;
    const worldSize = this.map.worldSize;
    const surviving: SimProjectile[] = [];
    this.spawnedSplitProjectiles = [];

    for (const bullet of this.bullets) {
      const totalDist = Math.hypot(bullet.vx * dt, bullet.vy * dt);
      const subSteps = Math.max(1, Math.ceil(totalDist / MAX_PROJECTILE_SUBSTEP));
      const subDt = dt / subSteps;
      const stepDist = totalDist / subSteps;

      let destroyed = false;

      for (let s = 0; s < subSteps; s++) {
        if (bullet.faction === 'player' && bullet.homingStacks > 0) {
          this.steerHomingProjectile(bullet, subDt, pvpEnabled);
        }

        bullet.x += bullet.vx * subDt;
        bullet.y += bullet.vy * subDt;
        bullet.remainingRange -= stepDist;

        if (this.checkWorldBoundsHit(bullet, worldSize)) {
          destroyed = true;
          break;
        }

        if (this.checkObstacleHit(bullet)) {
          destroyed = true;
          break;
        }

        if (bullet.faction === 'player') {
          if (this.checkZombieHits(bullet, pvpEnabled)) {
            destroyed = true;
            break;
          }
          if (pvpEnabled && this.checkPlayerHits(bullet)) {
            destroyed = true;
            break;
          }
        } else if (this.checkEnemyBulletPlayerHits(bullet)) {
          destroyed = true;
          break;
        }

        if (bullet.remainingRange <= 0) {
          destroyed = true;
          break;
        }
      }

      if (!destroyed) {
        surviving.push(bullet);
      }
    }

    for (const shard of this.spawnedSplitProjectiles) {
      surviving.push(shard);
    }
    this.spawnedSplitProjectiles = [];
    this.bullets = surviving;
  }

  private steerHomingProjectile(
    bullet: SimProjectile,
    subDt: number,
    pvpEnabled: boolean,
  ): void {
    const nearestZombie = this.zombieGrid.queryNearest(
      bullet.x,
      bullet.y,
      HOMING_RANGE,
      (z) => z.hp > 0 && !bullet.hitTargetIds.has(`z:${z.id}`),
    );

    let targetX: number | null = nearestZombie ? nearestZombie.x : null;
    let targetY: number | null = nearestZombie ? nearestZombie.y : null;
    let bestDistSq = nearestZombie
      ? distSq(bullet.x, bullet.y, nearestZombie.x, nearestZombie.y)
      : Infinity;

    if (pvpEnabled) {
      const nearestPlayer = this.playerGrid.queryNearest(
        bullet.x,
        bullet.y,
        HOMING_RANGE,
        (p) =>
          p.id !== bullet.ownerId &&
          p.lifeState === 'alive' &&
          !bullet.hitTargetIds.has(p.id),
      );
      if (nearestPlayer) {
        const pDistSq = distSq(bullet.x, bullet.y, nearestPlayer.x, nearestPlayer.y);
        if (pDistSq < bestDistSq) {
          targetX = nearestPlayer.x;
          targetY = nearestPlayer.y;
        }
      }
    }

    if (targetX === null || targetY === null) return;

    const desiredAngle = Math.atan2(targetY - bullet.y, targetX - bullet.x);
    const currentAngle = Math.atan2(bullet.vy, bullet.vx);
    let diff = desiredAngle - currentAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    const maxTurn = (2.6 + (bullet.homingStacks - 1) * 1.0) * subDt;
    const turn = clamp(diff, -maxTurn, maxTurn);
    const nextAngle = currentAngle + turn;
    const speed = Math.hypot(bullet.vx, bullet.vy);
    bullet.vx = Math.cos(nextAngle) * speed;
    bullet.vy = Math.sin(nextAngle) * speed;
  }

  private checkWorldBoundsHit(bullet: SimProjectile, worldSize: number): boolean {
    const outX = bullet.x < 0 || bullet.x > worldSize;
    const outY = bullet.y < 0 || bullet.y > worldSize;
    if (!outX && !outY) {
      return false;
    }

    if (bullet.ricochetRemaining <= 0) {
      return true;
    }

    if (bullet.x < 0) {
      bullet.x = 0;
      bullet.vx = Math.abs(bullet.vx);
    } else if (bullet.x > worldSize) {
      bullet.x = worldSize;
      bullet.vx = -Math.abs(bullet.vx);
    }

    if (bullet.y < 0) {
      bullet.y = 0;
      bullet.vy = Math.abs(bullet.vy);
    } else if (bullet.y > worldSize) {
      bullet.y = worldSize;
      bullet.vy = -Math.abs(bullet.vy);
    }

    bullet.ricochetRemaining -= 1;
    return false;
  }

  private checkObstacleHit(bullet: SimProjectile): boolean {
    const candidates = this.obstacleGrid.queryCircle(
      bullet.x,
      bullet.y,
      bullet.radius,
      this.obstacleScratch,
    );

    for (const item of candidates) {
      const res = resolveCircleObstacle(
        { x: bullet.x, y: bullet.y, r: bullet.radius },
        item.obstacle,
      );
      if (res === null) {
        continue;
      }

      if (bullet.ricochetRemaining > 0) {
        bullet.x = res.x;
        bullet.y = res.y;
        reflectVelocity(bullet, res.nx, res.ny);
        bullet.ricochetRemaining -= 1;
        return false;
      }

      return true;
    }

    return false;
  }

  private rollProjectileHitDamage(
    bullet: SimProjectile,
    baseStyle: DamageEventStyle,
  ): { damage: number; style: DamageEventStyle } {
    if (bullet.critStacks > 0) {
      const critChance = Math.min(0.85, bullet.critStacks * 0.15);
      if (this.prng.next() < critChance) {
        const critMult = 1.5 + bullet.critStacks * 0.4;
        return {
          damage: Math.round(bullet.damage * critMult),
          style: 'crit',
        };
      }
    }
    return { damage: bullet.damage, style: baseStyle };
  }

  private applyDirectDamageToZombie(
    zombie: SimZombie,
    amount: number,
    ownerId: string,
    style: DamageEventStyle,
    knockbackPx = 0,
    kbDirX = 0,
    kbDirY = 0,
  ): void {
    if (zombie.hp <= 0 || !this.zombies.has(zombie.id)) return;

    const actualDamage = Math.min(zombie.hp, amount);
    zombie.hp -= amount;

    const owner = this.players.get(ownerId);
    if (owner) {
      owner.damageDealt += actualDamage;
    }

    if (knockbackPx > 0 && zombie.hp > 0 && (kbDirX !== 0 || kbDirY !== 0)) {
      zombie.x += kbDirX * knockbackPx;
      zombie.y += kbDirY * knockbackPx;
      resolveZombieObstaclesAndBounds(zombie, this.obstacleGrid, this.map.worldSize);
      this.zombieGrid.update(zombie);
    }

    this.events.push({
      kind: 'hit',
      x: Math.round(zombie.x),
      y: Math.round(zombie.y),
      amount: Math.round(amount),
      style,
      targetId: zombie.id,
    });

    if (zombie.hp <= 0) {
      this.handleZombieKilled(zombie, ownerId);
    }
  }

  private applyDirectDamageToEnemyPlayer(
    target: SimPlayer,
    amount: number,
    ownerId: string,
    style: DamageEventStyle,
    knockbackPx = 0,
    kbDirX = 0,
    kbDirY = 0,
  ): void {
    if (target.lifeState !== 'alive') return;
    if (target.dashTimeRemainingSec > 0 || target.invulnTimerSec > 0) return;

    const owner = this.players.get(ownerId);
    const prevHp = target.hp + target.shield;
    const eliminated = this.damagePlayer(target, amount, style);
    if (owner) {
      owner.damageDealt += Math.min(prevHp, amount);
    }

    if (knockbackPx > 0 && !eliminated && (kbDirX !== 0 || kbDirY !== 0)) {
      target.x += kbDirX * knockbackPx;
      target.y += kbDirY * knockbackPx;
      this.resolvePlayerObstaclesAndBounds(target);
      this.playerGrid.update(target);
    }

    if (eliminated) {
      if (owner) {
        owner.playerKills += 1;
      }
      this.handleBrPlayerEliminated(target, ownerId, owner?.nickname);
    }
  }

  private triggerExplosiveSplash(
    bullet: SimProjectile,
    hitDamage: number,
    struckTargetKey: string,
    pvpEnabled: boolean,
  ): void {
    const splashDamage = Math.max(
      1,
      Math.round(hitDamage * (0.35 + 0.12 * (bullet.explosiveStacks - 1))),
    );

    this.events.push({
      kind: 'explosion',
      x: Math.round(bullet.x),
      y: Math.round(bullet.y),
      radius: EXPLOSIVE_ROUNDS_RADIUS,
      color: COLORS.playerAmber,
    });

    const zombieCandidates = this.zombieGrid.queryCircle(
      bullet.x,
      bullet.y,
      EXPLOSIVE_ROUNDS_RADIUS,
      this.splashZombieScratch,
    );
    for (const other of zombieCandidates) {
      if (other.hp <= 0) continue;
      if (`z:${other.id}` === struckTargetKey) continue;
      this.applyDirectDamageToZombie(other, splashDamage, bullet.ownerId, 'normal');
    }

    if (pvpEnabled) {
      const playerCandidates = this.playerGrid.queryCircle(
        bullet.x,
        bullet.y,
        EXPLOSIVE_ROUNDS_RADIUS,
        this.splashPlayerScratch,
      );
      for (const other of playerCandidates) {
        if (other.id === bullet.ownerId || other.id === struckTargetKey) continue;
        if (other.lifeState !== 'alive') continue;
        this.applyDirectDamageToEnemyPlayer(other, splashDamage, bullet.ownerId, 'pvp');
      }
    }
  }

  private spawnSplitShards(bullet: SimProjectile, struckTargetKey: string): void {
    const shardDamage = Math.max(
      1,
      Math.round(bullet.damage * (0.45 + 0.1 * (bullet.splitStacks - 1))),
    );
    const baseAngle = Math.atan2(bullet.vy, bullet.vx);
    const speed = Math.hypot(bullet.vx, bullet.vy);
    const shardRadius = Math.max(3, Math.round(bullet.radius * 0.75));
    const shardRange = Math.max(200, bullet.remainingRange);

    for (const offset of [-SPLIT_SHOT_ANGLE_RAD, SPLIT_SHOT_ANGLE_RAD]) {
      const a = baseAngle + offset;
      const shard: SimProjectile = {
        id: this.nextBulletId++,
        ownerId: bullet.ownerId,
        faction: bullet.faction,
        x: bullet.x,
        y: bullet.y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        radius: shardRadius,
        damage: shardDamage,
        color: bullet.color,
        remainingRange: shardRange,
        pierceRemaining: 0,
        ricochetRemaining: bullet.ricochetRemaining,
        knockback: bullet.knockback * 0.5,
        slowFactor: bullet.slowFactor,
        slowDurationSec: bullet.slowDurationSec,
        hitTargetIds: new Set<string>([struckTargetKey]),
        homingStacks: bullet.homingStacks,
        explosiveStacks: 0,
        splitStacks: 0,
        critStacks: bullet.critStacks,
        isSplitChild: true,
        isNovaChild: false,
      };
      if (!this.checkObstacleHit(shard)) {
        this.spawnedSplitProjectiles.push(shard);
      }
    }
  }

  private triggerWeaponEvolutionOnHit(
    bullet: SimProjectile,
    targetX: number,
    targetY: number,
    struckBulletTargetKey: string,
    struckChainKey: string,
    pvpEnabled: boolean,
  ): void {
    if (bullet.evolvedWeaponId === 'hellfire_dragons_breath') {
      this.spawnBurnPool(bullet.ownerId, targetX, targetY);
    } else if (bullet.evolvedWeaponId === 'storm_chain_railgun') {
      this.triggerChainLightning(
        bullet,
        targetX,
        targetY,
        struckChainKey,
        pvpEnabled,
      );
    } else if (
      bullet.evolvedWeaponId === 'bio_nova_projector' &&
      !bullet.isNovaChild
    ) {
      this.spawnBioNovaRing(bullet, struckBulletTargetKey);
    }
  }

  private spawnBurnPool(ownerId: string, x: number, y: number): void {
    const worldSize = this.map.worldSize;
    const rx = Math.round(clamp(x, 0, worldSize));
    const ry = Math.round(clamp(y, 0, worldSize));
    const dedupSq = BURN_POOL_DEDUP_RADIUS * BURN_POOL_DEDUP_RADIUS;

    let activeBurnPools = 0;
    for (const h of this.tempHazards) {
      if (h.kind !== 'burn_pool') continue;
      activeBurnPools += 1;
      if (activeBurnPools >= MAX_ACTIVE_BURN_POOLS) {
        return;
      }
      if (h.ownerId === ownerId && distSq(h.x, h.y, rx, ry) <= dedupSq) {
        return;
      }
    }

    this.tempHazards.push({
      id: this.nextTempHazardId++,
      kind: 'burn_pool',
      x: rx,
      y: ry,
      r: BURN_POOL_RADIUS,
      remainingSec: BURN_POOL_LIFETIME_SEC,
      ownerId,
      dps: STARTER_WEAPONS.breacher_shotgun.evolution.burnPoolDps ?? 28,
      burnEventAccumSec: 0,
      burnDamageAccumByTarget: new Map<string | number, number>(),
    });
  }

  private triggerChainLightning(
    bullet: SimProjectile,
    startX: number,
    startY: number,
    initialChainKey: string,
    pvpEnabled: boolean,
  ): void {
    const maxTargets =
      STARTER_WEAPONS.rail_lance.evolution.chainLightningTargets ?? 4;
    const chainDamage = Math.max(
      1,
      Math.round(bullet.damage * CHAIN_LIGHTNING_DAMAGE_RATIO),
    );
    const chainRangeSq = CHAIN_LIGHTNING_RANGE_PX * CHAIN_LIGHTNING_RANGE_PX;

    const points: Array<{ x: number; y: number }> = [
      { x: Math.round(startX), y: Math.round(startY) },
    ];
    const visited = new Set<string>([initialChainKey]);

    let curX = startX;
    let curY = startY;

    for (let hop = 0; hop < maxTargets; hop++) {
      let bestZombie: SimZombie | null = null;
      let bestPlayer: SimPlayer | null = null;
      let bestDistSq = chainRangeSq;

      const zombieCandidates = this.zombieGrid.queryCircle(
        curX,
        curY,
        CHAIN_LIGHTNING_RANGE_PX,
        this.chainZombieScratch,
      );
      for (const z of zombieCandidates) {
        if (z.hp <= 0 || !this.zombies.has(z.id)) continue;
        if (visited.has(`z:${z.id}`)) continue;
        const dSq = distSq(curX, curY, z.x, z.y);
        if (dSq <= bestDistSq) {
          bestDistSq = dSq;
          bestZombie = z;
          bestPlayer = null;
        }
      }

      if (pvpEnabled) {
        const playerCandidates = this.playerGrid.queryCircle(
          curX,
          curY,
          CHAIN_LIGHTNING_RANGE_PX,
          this.chainPlayerScratch,
        );
        for (const p of playerCandidates) {
          if (p.id === bullet.ownerId || p.lifeState !== 'alive') continue;
          if (p.dashTimeRemainingSec > 0 || p.invulnTimerSec > 0) continue;
          if (visited.has(`p:${p.id}`)) continue;
          const dSq = distSq(curX, curY, p.x, p.y);
          if (dSq <= bestDistSq) {
            bestDistSq = dSq;
            bestPlayer = p;
            bestZombie = null;
          }
        }
      }

      if (bestZombie !== null) {
        visited.add(`z:${bestZombie.id}`);
        curX = bestZombie.x;
        curY = bestZombie.y;
        points.push({ x: Math.round(curX), y: Math.round(curY) });
        this.applyDirectDamageToZombie(
          bestZombie,
          chainDamage,
          bullet.ownerId,
          'normal',
        );
      } else if (bestPlayer !== null) {
        visited.add(`p:${bestPlayer.id}`);
        curX = bestPlayer.x;
        curY = bestPlayer.y;
        points.push({ x: Math.round(curX), y: Math.round(curY) });
        this.applyDirectDamageToEnemyPlayer(
          bestPlayer,
          chainDamage,
          bullet.ownerId,
          'pvp',
        );
      } else {
        break;
      }
    }

    if (points.length >= 2) {
      this.events.push({
        kind: 'chainLightning',
        points,
      });
    }
  }

  private spawnBioNovaRing(
    bullet: SimProjectile,
    struckTargetKey: string,
  ): void {
    const count = STARTER_WEAPONS.cryo_plasma.evolution.novaRingBullets ?? 6;
    const angleStep = (Math.PI * 2) / count;

    for (let i = 0; i < count; i++) {
      const a = i * angleStep;
      const child: SimProjectile = {
        id: this.nextBulletId++,
        ownerId: bullet.ownerId,
        faction: bullet.faction,
        x: bullet.x,
        y: bullet.y,
        vx: Math.cos(a) * BIO_NOVA_CHILD_SPEED,
        vy: Math.sin(a) * BIO_NOVA_CHILD_SPEED,
        radius: BIO_NOVA_CHILD_RADIUS,
        damage: BIO_NOVA_CHILD_DAMAGE,
        color: bullet.color,
        remainingRange: BIO_NOVA_CHILD_RANGE,
        pierceRemaining: 0,
        ricochetRemaining: 0,
        knockback: 0,
        slowFactor: BIO_NOVA_CHILD_SLOW_FACTOR,
        slowDurationSec: BIO_NOVA_CHILD_SLOW_SEC,
        hitTargetIds: new Set<string>([struckTargetKey]),
        homingStacks: 0,
        explosiveStacks: 0,
        splitStacks: 0,
        critStacks: bullet.critStacks,
        isSplitChild: true,
        evolvedWeaponId: bullet.evolvedWeaponId,
        isNovaChild: true,
      };
      if (!this.checkObstacleHit(child)) {
        this.spawnedSplitProjectiles.push(child);
      }
    }
  }

  private checkZombieHits(bullet: SimProjectile, pvpEnabled: boolean): boolean {
    const candidates = this.zombieGrid.queryCircle(
      bullet.x,
      bullet.y,
      bullet.radius + 32,
      this.zombieScratch,
    );

    for (const zombie of candidates) {
      if (zombie.hp <= 0) continue;
      const targetKey = `z:${zombie.id}`;
      if (bullet.hitTargetIds.has(targetKey)) continue;

      if (
        !circleCircleIntersects(
          { x: bullet.x, y: bullet.y, r: bullet.radius },
          { x: zombie.x, y: zombie.y, r: zombie.radius },
        )
      ) {
        continue;
      }

      bullet.hitTargetIds.add(targetKey);
      const hitRoll = this.rollProjectileHitDamage(bullet, 'normal');

      if (bullet.knockback > 0 && zombie.hp - hitRoll.damage > 0) {
        const dir = normalize(bullet.vx, bullet.vy);
        const kbScale = zombie.archetype === 'brute' || zombie.isBoss ? 0.35 : 1.0;
        const pushDist = clamp(
          bullet.knockback * KNOCKBACK_IMPULSE_SCALE * kbScale,
          0,
          MAX_KNOCKBACK_PUSH_PX,
        );
        if (pushDist > 0 && (dir.x !== 0 || dir.y !== 0)) {
          zombie.x += dir.x * pushDist;
          zombie.y += dir.y * pushDist;
          resolveZombieObstaclesAndBounds(zombie, this.obstacleGrid, this.map.worldSize);
          this.zombieGrid.update(zombie);
        }
      }

      if (bullet.slowDurationSec > 0 && zombie.hp - hitRoll.damage > 0) {
        zombie.slowFactor = Math.min(zombie.slowFactor, bullet.slowFactor);
        zombie.slowTimerSec = Math.max(zombie.slowTimerSec, bullet.slowDurationSec);
      }

      this.applyDirectDamageToZombie(
        zombie,
        hitRoll.damage,
        bullet.ownerId,
        hitRoll.style,
      );

      this.triggerWeaponEvolutionOnHit(
        bullet,
        zombie.x,
        zombie.y,
        targetKey,
        targetKey,
        pvpEnabled,
      );

      if (bullet.explosiveStacks > 0) {
        this.triggerExplosiveSplash(bullet, hitRoll.damage, targetKey, pvpEnabled);
      }

      if (!bullet.isSplitChild && bullet.splitStacks > 0) {
        this.spawnSplitShards(bullet, targetKey);
        bullet.splitStacks = 0;
      }

      if (bullet.pierceRemaining > 0) {
        bullet.pierceRemaining -= 1;
      } else {
        return true;
      }
    }

    return false;
  }

  private handleZombieKilled(zombie: SimZombie, killerId: string): void {
    if (!this.zombies.has(zombie.id)) return;

    this.zombieGrid.remove(zombie);
    this.zombies.delete(zombie.id);
    zombie.hp = 0;

    this.spawnZombieXpOrbs(zombie);

    const killer = this.players.get(killerId);
    if (killer) {
      killer.kills += 1;
    }

    if (zombie.isBoss && this.pendingBeams.length > 0) {
      this.pendingBeams = this.pendingBeams.filter((b) => b.bossId !== zombie.id);
    }

    if (this.config.mode === 'coop') {
      this.comboTimerSec = COOP_COMBO_DECAY_SEC;
      this.comboKills += 1;
      this.comboMultiplier = Math.min(
        5.0,
        Number((1 + Math.floor(this.comboKills / 3) * 0.25).toFixed(2)),
      );
      this.teamScore += Math.round(
        zombie.scorePoints * this.comboMultiplier * this.difficultyMods.coopScoreMultiplier,
      );
      if (zombie.isBoss) {
        this.teamScore += Math.round(
          this.wave * 1500 * this.difficultyMods.coopScoreMultiplier,
        );
      }
    }

    this.events.push({
      kind: 'kill',
      x: Math.round(zombie.x),
      y: Math.round(zombie.y),
      victimId: zombie.id,
      killerId,
      killerName: killer?.nickname,
      isPlayerKill: false,
    });

    if (zombie.archetype === 'bloater') {
      this.detonateBloater(zombie);
    }
  }

  private spawnZombieXpOrbs(zombie: SimZombie): void {
    if (zombie.xpValue <= 0) return;

    const minBound = XP_ORB_RADIUS + 4;
    const maxBound = Math.max(minBound + 4, this.map.worldSize - XP_ORB_RADIUS - 4);

    if (zombie.isBoss || zombie.isMiniBoss) {
      const gemCount = 6;
      const baseValue = Math.floor(zombie.xpValue / gemCount);
      const remainder = zombie.xpValue % gemCount;
      for (let i = 0; i < gemCount; i++) {
        const value = baseValue + (i < remainder ? 1 : 0);
        if (value <= 0) continue;
        const angle = (i * Math.PI * 2) / gemCount;
        const ox = clamp(zombie.x + Math.cos(angle) * 24, minBound, maxBound);
        const oy = clamp(zombie.y + Math.sin(angle) * 24, minBound, maxBound);
        const orb: SimXpOrb = {
          id: this.nextXpOrbId++,
          x: ox,
          y: oy,
          radius: XP_ORB_RADIUS,
          value,
        };
        this.xpOrbs.set(orb.id, orb);
        this.xpOrbGrid.insert(orb);
      }
      return;
    }

    const orb: SimXpOrb = {
      id: this.nextXpOrbId++,
      x: clamp(zombie.x, minBound, maxBound),
      y: clamp(zombie.y, minBound, maxBound),
      radius: XP_ORB_RADIUS,
      value: zombie.xpValue,
    };
    this.xpOrbs.set(orb.id, orb);
    this.xpOrbGrid.insert(orb);
  }

  private detonateBloater(zombie: SimZombie): void {
    if (this.detonatedZombieIds.has(zombie.id)) {
      return;
    }
    this.detonatedZombieIds.add(zombie.id);

    if (this.zombies.has(zombie.id)) {
      this.zombieGrid.remove(zombie);
      this.zombies.delete(zombie.id);
    }
    zombie.hp = 0;

    const bulletCount = getBloaterBulletCount(this.difficultyMods.id);
    const angleStep = (Math.PI * 2) / bulletCount;
    for (let i = 0; i < bulletCount; i++) {
      const a = i * angleStep;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      this.spawnZombieProjectile({
        ownerId: `zombie:${zombie.id}`,
        faction: 'zombie',
        x: zombie.x + cos * (zombie.radius + 4),
        y: zombie.y + sin * (zombie.radius + 4),
        vx: cos * BLOATER_BULLET_SPEED,
        vy: sin * BLOATER_BULLET_SPEED,
        radius: BLOATER_BULLET_RADIUS,
        damage: BLOATER_BULLET_DAMAGE,
        color: COLORS.zombieAcidLime,
        range: BLOATER_BULLET_RANGE,
      });
    }

    this.events.push({
      kind: 'explosion',
      x: Math.round(zombie.x),
      y: Math.round(zombie.y),
      radius: BLOATER_EXPLOSION_RADIUS,
      color: COLORS.zombieAcidLime,
    });

    this.tempHazards.push({
      id: this.nextTempHazardId++,
      kind: 'toxic_puddle',
      x: Math.round(zombie.x),
      y: Math.round(zombie.y),
      r: BLOATER_PUDDLE_RADIUS,
      remainingSec: BLOATER_PUDDLE_LIFETIME_SEC,
    });
  }

  private checkEnemyBulletPlayerHits(bullet: SimProjectile): boolean {
    const candidates = this.playerGrid.queryCircle(
      bullet.x,
      bullet.y,
      bullet.radius + PLAYER_HITBOX_RADIUS,
      this.playerScratch,
    );

    for (const target of candidates) {
      if (target.lifeState !== 'alive') continue;
      if (target.dashTimeRemainingSec > 0 || target.invulnTimerSec > 0) continue;

      if (
        !circleCircleIntersects(
          { x: bullet.x, y: bullet.y, r: bullet.radius },
          { x: target.x, y: target.y, r: PLAYER_HITBOX_RADIUS },
        )
      ) {
        continue;
      }

      if (this.damagePlayer(target, bullet.damage, 'normal') && this.config.mode === 'br') {
        this.handleBrPlayerEliminated(target, bullet.ownerId, 'Zombie');
      }
      return true;
    }

    return false;
  }

  private checkPlayerHits(bullet: SimProjectile): boolean {
    const candidates = this.playerGrid.queryCircle(
      bullet.x,
      bullet.y,
      bullet.radius + PLAYER_HITBOX_RADIUS,
      this.playerScratch,
    );

    for (const target of candidates) {
      if (target.id === bullet.ownerId) continue;
      if (target.lifeState !== 'alive') continue;
      if (target.dashTimeRemainingSec > 0 || target.invulnTimerSec > 0) continue;
      if (bullet.hitTargetIds.has(target.id)) continue;

      if (
        !circleCircleIntersects(
          { x: bullet.x, y: bullet.y, r: bullet.radius },
          { x: target.x, y: target.y, r: PLAYER_HITBOX_RADIUS },
        )
      ) {
        continue;
      }

      bullet.hitTargetIds.add(target.id);
      const hitRoll = this.rollProjectileHitDamage(bullet, 'pvp');

      if (bullet.knockback > 0) {
        const dir = normalize(bullet.vx, bullet.vy);
        const pushDist = clamp(
          bullet.knockback * KNOCKBACK_IMPULSE_SCALE,
          0,
          MAX_KNOCKBACK_PUSH_PX,
        );
        if (pushDist > 0 && (dir.x !== 0 || dir.y !== 0)) {
          target.x += dir.x * pushDist;
          target.y += dir.y * pushDist;
          this.resolvePlayerObstaclesAndBounds(target);
          this.playerGrid.update(target);
        }
      }

      if (bullet.slowDurationSec > 0) {
        target.slowFactor = Math.min(target.slowFactor, bullet.slowFactor);
        target.slowTimerSec = Math.max(target.slowTimerSec, bullet.slowDurationSec);
      }

      this.applyDirectDamageToEnemyPlayer(
        target,
        hitRoll.damage,
        bullet.ownerId,
        hitRoll.style,
      );

      this.triggerWeaponEvolutionOnHit(
        bullet,
        target.x,
        target.y,
        target.id,
        `p:${target.id}`,
        true,
      );

      if (bullet.explosiveStacks > 0) {
        this.triggerExplosiveSplash(bullet, hitRoll.damage, target.id, true);
      }

      if (!bullet.isSplitChild && bullet.splitStacks > 0) {
        this.spawnSplitShards(bullet, target.id);
        bullet.splitStacks = 0;
      }

      if (bullet.pierceRemaining > 0) {
        bullet.pierceRemaining -= 1;
      } else {
        return true;
      }
    }

    return false;
  }
}
