import {
  BR_PVP_GRACE_SEC,
  FIXED_DT,
  MAX_PLAYERS_PER_ROOM,
  PLAYER_BASE_HP,
  PLAYER_DASH_COOLDOWN_SEC,
  PLAYER_HITBOX_RADIUS,
  PLAYER_VISUAL_RADIUS,
  SPATIAL_CELL_SIZE,
  TOXIC_PUDDLE_DPS,
  WORLD_SIZE,
  clamp,
  circleCircleIntersects,
  createPrng,
  generateMap,
  getWeaponProfile,
  normalize,
  resolveCircleObstacle,
  clampCircleToWorld,
  sanitizeNickname,
  stepPlayerMovement,
  type Difficulty,
  type EvolvedWeaponId,
  type GeneratedMap,
  type GameMode,
  type MapObstacle,
  type PlayerLifeState,
  type PlayerMoveState,
  type Prng,
  type ProjectileFaction,
  type SimEvent,
  type SnapshotBullet,
  type SnapshotMessage,
  type SnapshotPlayer,
  type SubWeaponId,
  type WeaponId,
  type WeaponProfile,
} from '@openoutburst/shared';
import { SpatialHashGrid, type SpatialItem } from '@openoutburst/shared';

const MAX_PROJECTILE_SUBSTEP = 14;
const COOP_SPAWN_RING_RADIUS = 60;
const TOXIC_EVENT_INTERVAL_SEC = 0.5;
const MUZZLE_OFFSET = PLAYER_VISUAL_RADIUS + 6;
const MAX_KNOCKBACK_PUSH_PX = 32;
const KNOCKBACK_IMPULSE_SCALE = 0.08;

export interface GameSimulationConfig {
  seed: number;
  mode: GameMode;
  difficulty: Difficulty;
  worldSize?: number;
  pvpGraceSec?: number;
  mapOverride?: GeneratedMap;
}

export interface SimPlayerInput {
  seq: number;
  moveX: number;
  moveY: number;
  aimAngle: number;
  firing: boolean;
  dashPressed: boolean;
}

export interface SimPlayer extends PlayerMoveState, SpatialItem {
  readonly id: string;
  nickname: string;
  isBot: boolean;
  aimAngle: number;
  hp: number;
  maxHp: number;
  shield: number;
  lifeState: PlayerLifeState;
  weaponId: WeaponId;
  weaponLevel: number;
  evolvedWeaponId?: EvolvedWeaponId;
  level: number;
  xp: number;
  xpToNext: number;
  kills: number;
  playerKills: number;
  subWeapons: Array<{ id: SubWeaponId; level: number }>;
  fireCooldownSec: number;
  lastProcessedSeq: number;
  queuedInput: SimPlayerInput;
  toxicEventAccumSec: number;
  toxicDamageAccum: number;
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
}

interface ObstacleSpatialItem extends SpatialItem {
  readonly id: number;
  readonly obstacle: MapObstacle;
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
  };
  private readonly map: GeneratedMap;
  private readonly prng: Prng;
  private readonly playerGrid: SpatialHashGrid<SimPlayer>;
  private readonly obstacleGrid: SpatialHashGrid<ObstacleSpatialItem>;
  private readonly players = new Map<string, SimPlayer>();
  private readonly playerScratch: SimPlayer[] = [];
  private readonly obstacleScratch: ObstacleSpatialItem[] = [];

  private bullets: SimProjectile[] = [];
  private events: SimEvent[] = [];
  private tick = 0;
  private graceRemainingSec: number;
  private nextBulletId = 1;
  private nextSpawnIndex = 0;

  constructor(config: GameSimulationConfig) {
    const worldSize = config.worldSize ?? config.mapOverride?.worldSize ?? WORLD_SIZE;
    this.config = {
      seed: config.seed,
      mode: config.mode,
      difficulty: config.difficulty,
      worldSize,
    };
    this.map = config.mapOverride ?? generateMap(config.seed, worldSize);
    this.prng = createPrng((config.seed ^ 0x9e3779b9) >>> 0);
    this.graceRemainingSec =
      config.pvpGraceSec ?? (config.mode === 'br' ? BR_PVP_GRACE_SEC : 0);

    this.playerGrid = new SpatialHashGrid<SimPlayer>(SPATIAL_CELL_SIZE);
    this.obstacleGrid = new SpatialHashGrid<ObstacleSpatialItem>(SPATIAL_CELL_SIZE);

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

  public getBullets(): ReadonlyArray<SimProjectile> {
    return this.bullets;
  }

  public getEvents(): readonly SimEvent[] {
    return this.events;
  }

  public setPlayerPosition(id: string, x: number, y: number): void {
    const player = this.players.get(id);
    if (!player) return;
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

    const player: SimPlayer = {
      id,
      radius: PLAYER_HITBOX_RADIUS,
      nickname: sanitizeNickname(nickname),
      isBot,
      x: spawn.x,
      y: spawn.y,
      aimAngle: 0,
      hp: PLAYER_BASE_HP,
      maxHp: PLAYER_BASE_HP,
      shield: 0,
      lifeState: 'alive',
      weaponId,
      weaponLevel: 1,
      level: 1,
      xp: 0,
      xpToNext: 100,
      kills: 0,
      playerKills: 0,
      subWeapons: [],
      dashTimeRemainingSec: 0,
      dashCooldownSec: 0,
      dashDirX: 1,
      dashDirY: 0,
      slowFactor: 1.0,
      slowTimerSec: 0,
      speedMultiplier: 1.0,
      dashMaxCooldownSec: PLAYER_DASH_COOLDOWN_SEC,
      fireCooldownSec: 0,
      lastProcessedSeq: 0,
      queuedInput: createEmptyInput(),
      toxicEventAccumSec: 0,
      toxicDamageAccum: 0,
    };

    this.resolvePlayerObstaclesAndBounds(player);
    this.players.set(id, player);
    this.playerGrid.insert(player);
  }

  public removePlayer(id: string): void {
    const player = this.players.get(id);
    if (!player) return;
    this.playerGrid.remove(player);
    this.players.delete(id);
  }

  public queueInput(playerId: string, input: SimPlayerInput): void {
    const player = this.players.get(playerId);
    if (!player) return;

    const q = player.queuedInput;
    if (Number.isFinite(input.seq)) {
      q.seq = input.seq;
    }
    q.moveX = Number.isFinite(input.moveX) ? clamp(input.moveX, -1, 1) : 0;
    q.moveY = Number.isFinite(input.moveY) ? clamp(input.moveY, -1, 1) : 0;
    if (Number.isFinite(input.aimAngle)) {
      q.aimAngle = input.aimAngle;
    }
    q.firing = Boolean(input.firing);
    q.dashPressed = q.dashPressed || Boolean(input.dashPressed);
  }

  public step(dt: number = FIXED_DT): void {
    this.tick += 1;
    if (this.graceRemainingSec > 0) {
      this.graceRemainingSec = Math.max(0, this.graceRemainingSec - dt);
    }
    this.events = [];

    for (const player of this.players.values()) {
      const input = player.queuedInput;
      const dashPressed = input.dashPressed;
      input.dashPressed = false;
      player.lastProcessedSeq = input.seq;

      if (player.lifeState !== 'alive') {
        continue;
      }

      player.aimAngle = input.aimAngle;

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
        this.map.hazards,
        this.map.worldSize,
      );
      this.playerGrid.update(player);

      this.applyToxicPuddleDamage(player, stepResult.inToxicPuddle, dt);
      if (player.lifeState !== 'alive') {
        continue;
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

    this.stepProjectiles(dt);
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
        lifeState: p.lifeState,
        weaponId: p.weaponId,
        weaponLevel: p.weaponLevel,
        level: p.level,
        xp: p.xp,
        xpToNext: p.xpToNext,
        dashCooldownSec: Number(p.dashCooldownSec.toFixed(2)),
        dashMaxCooldownSec: p.dashMaxCooldownSec ?? PLAYER_DASH_COOLDOWN_SEC,
        dashing: p.dashTimeRemainingSec > 0,
        kills: p.kills,
        playerKills: p.playerKills,
        subWeapons: p.subWeapons.map((sw) => ({ ...sw })),
      };
      if (p.evolvedWeaponId !== undefined) {
        snapPlayer.evolvedWeaponId = p.evolvedWeaponId;
      }
      players.push(snapPlayer);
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
      zombies: [],
      bullets,
      xpOrbs: [],
      pickups: [],
      supplyDrops: [],
      events: this.events,
    };

    if (this.config.mode === 'br') {
      snapshot.graceRemainingSec = Number(this.graceRemainingSec.toFixed(2));
    }

    return snapshot;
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

  private applyToxicPuddleDamage(
    player: SimPlayer,
    inToxicPuddle: boolean,
    dt: number,
  ): void {
    if (!inToxicPuddle || player.dashTimeRemainingSec > 0) {
      player.toxicEventAccumSec = 0;
      player.toxicDamageAccum = 0;
      return;
    }

    const dmg = TOXIC_PUDDLE_DPS * dt;
    player.hp = Math.max(0, player.hp - dmg);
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
      player.lifeState = this.config.mode === 'coop' ? 'downed' : 'spectating';
    }
  }

  private spawnWeaponProjectiles(
    player: SimPlayer,
    profile: WeaponProfile,
  ): void {
    if (profile.pellets <= 1) {
      const jitter = (this.prng.next() - 0.5) * profile.spreadRad;
      const angle = player.aimAngle + jitter;
      this.spawnSingleProjectile(player, profile, angle);
      return;
    }

    const count = profile.pellets;
    const step = profile.spreadRad / Math.max(1, count - 1);
    const start = -profile.spreadRad * 0.5;
    const jitterScale = step * 0.2;

    for (let i = 0; i < count; i++) {
      const jitter = (this.prng.next() - 0.5) * jitterScale;
      const angle = player.aimAngle + start + i * step + jitter;
      this.spawnSingleProjectile(player, profile, angle);
    }
  }

  private spawnSingleProjectile(
    player: SimPlayer,
    profile: WeaponProfile,
    angle: number,
  ): void {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const bullet: SimProjectile = {
      id: this.nextBulletId++,
      ownerId: player.id,
      faction: 'player',
      x: player.x + cos * MUZZLE_OFFSET,
      y: player.y + sin * MUZZLE_OFFSET,
      vx: cos * profile.projectileSpeed,
      vy: sin * profile.projectileSpeed,
      radius: profile.projectileRadius,
      damage: profile.damage,
      color: profile.color,
      remainingRange: profile.range,
      pierceRemaining: profile.pierce,
      ricochetRemaining: profile.ricochet,
      knockback: profile.knockback,
      slowFactor: profile.slowFactor,
      slowDurationSec: profile.slowDurationSec,
      hitTargetIds: new Set<string>(),
    };

    // Guard against spawning inside an obstacle when pressed flush against cover
    if (this.checkObstacleHit(bullet)) {
      return;
    }

    this.bullets.push(bullet);
  }

  private stepProjectiles(dt: number): void {
    const pvpEnabled = this.config.mode === 'br' && this.graceRemainingSec <= 0;
    const worldSize = this.map.worldSize;
    const surviving: SimProjectile[] = [];

    for (const bullet of this.bullets) {
      const totalDist = Math.hypot(bullet.vx * dt, bullet.vy * dt);
      const subSteps = Math.max(1, Math.ceil(totalDist / MAX_PROJECTILE_SUBSTEP));
      const subDt = dt / subSteps;
      const stepDist = totalDist / subSteps;

      let destroyed = false;

      for (let s = 0; s < subSteps; s++) {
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

        if (pvpEnabled && this.checkPlayerHits(bullet)) {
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

    this.bullets = surviving;
  }

  /**
   * Returns `true` if the projectile was destroyed by world bounds; `false` if inside or bounced.
   */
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

  /**
   * Returns `true` if the projectile was destroyed by an obstacle; `false` if clear or bounced.
   */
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

  /**
   * Checks PvP player collisions using `SpatialHashGrid`.
   * Returns `true` if the projectile was consumed (no pierce remaining).
   */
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
      if (target.dashTimeRemainingSec > 0) continue;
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
      target.hp = Math.max(0, target.hp - bullet.damage);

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

      this.events.push({
        kind: 'hit',
        x: Math.round(target.x),
        y: Math.round(target.y),
        amount: Math.round(bullet.damage),
        style: 'pvp',
        targetId: target.id,
      });

      if (target.hp <= 0) {
        target.hp = 0;
        target.lifeState = 'spectating';
        const killer = this.players.get(bullet.ownerId);
        if (killer) {
          killer.playerKills += 1;
        }
        this.events.push({
          kind: 'kill',
          x: Math.round(target.x),
          y: Math.round(target.y),
          victimId: target.id,
          victimName: target.nickname,
          killerId: bullet.ownerId,
          killerName: killer?.nickname,
          isPlayerKill: true,
        });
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
