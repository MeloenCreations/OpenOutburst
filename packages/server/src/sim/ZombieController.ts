import {
  COLORS,
  ZOMBIE_DEFS,
  clamp,
  clampCircleToWorld,
  dist,
  distSq,
  normalize,
  resolveCircleObstacle,
  type BossArchetype,
  type DifficultyModifiers,
  type MapObstacle,
  type Prng,
  type SimEvent,
  type ZombieArchetype,
} from '@openoutburst/shared';
import type { SpatialHashGrid, SpatialItem } from '@openoutburst/shared';

export type ZombieAIState = 'chase' | 'telegraph' | 'charge' | 'recover';

export interface SimZombie extends SpatialItem {
  readonly id: number;
  readonly archetype: ZombieArchetype | BossArchetype;
  readonly isBoss: boolean;
  readonly isMiniBoss: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  hp: number;
  maxHp: number;
  radius: number;
  speed: number;
  contactDamage: number;
  scorePoints: number;
  xpValue: number;
  slowFactor: number;
  slowTimerSec: number;
  attackCooldownSec: number;
  state: ZombieAIState;
  stateTimerSec: number;
  chargeDirX: number;
  chargeDirY: number;
  spiralAngle: number;
  summonCooldownSec: number;
  contactCooldownSec: number;
  bossPhase?: 1 | 2;
  patternIndex?: number;
  patternStep?: number;
  patternTimerSec?: number;
  patternSubTimerSec?: number;
  blinkTargetX?: number;
  blinkTargetY?: number;
  pendingSpawnSpots?: Array<{ x: number; y: number }>;
}

export interface PendingMortar {
  x: number;
  y: number;
  radius: number;
  damage: number;
  remainingSec: number;
  ownerId: string;
}

export interface ObstacleSpatialItem extends SpatialItem {
  readonly id: number;
  readonly obstacle: MapObstacle;
}

export interface ZombieTargetPlayer {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
}

export interface ZombieBulletSpawn {
  readonly ownerId: string;
  readonly faction: 'zombie' | 'boss';
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly radius: number;
  readonly damage: number;
  readonly color: number;
  readonly range: number;
}

export interface ZombieStepContext {
  readonly dt: number;
  readonly wave: number;
  readonly difficulty: DifficultyModifiers;
  readonly worldSize: number;
  readonly obstacleGrid: SpatialHashGrid<ObstacleSpatialItem>;
  readonly zombieGrid: SpatialHashGrid<SimZombie>;
  readonly alivePlayers: readonly ZombieTargetPlayer[];
  readonly activeZombieCount: number;
  readonly maxActiveZombies: number;
  readonly prng: Prng;
  emitEvent(event: SimEvent): void;
  spawnBullet(bullet: ZombieBulletSpawn): void;
  spawnMortar(mortar: PendingMortar): void;
  summonZombie(archetype: ZombieArchetype, x: number, y: number): void;
  detonateBloater(zombie: SimZombie): void;
}

const BRUTE_ENGAGE_RANGE = 340;
const BRUTE_TELEGRAPH_SEC = 0.8;
const BRUTE_TELEGRAPH_LENGTH = 380;
const BRUTE_CHARGE_SEC = 0.55;
const BRUTE_CHARGE_SPEED_MULT = 4.2;
const BRUTE_COOLDOWN_SEC = 2.8;

const SPITTER_MIN_RANGE = 240;
const SPITTER_MAX_RANGE = 380;
const SPITTER_FIRE_RANGE = 560;
const SPITTER_COOLDOWN_SEC = 2.1;
const SPITTER_BULLET_SPEED = 390;
const SPITTER_BULLET_RADIUS = 7;
const SPITTER_BULLET_DAMAGE = 14;
const SPITTER_BULLET_RANGE = 680;

const BLOATER_DETONATE_RANGE = 48;

const MORTAR_MIN_RANGE = 320;
const MORTAR_MAX_RANGE = 480;
const MORTAR_FIRE_RANGE = 760;
const MORTAR_COOLDOWN_SEC = 3.2;
const MORTAR_TELEGRAPH_SEC = 1.2;
const MORTAR_RADIUS = 68;
const MORTAR_DAMAGE = 28;

const LICH_MIN_RANGE = 280;
const LICH_MAX_RANGE = 430;
const LICH_FIRE_RANGE = 640;
const LICH_FIRE_COOLDOWN_SEC = 1.5;
const LICH_SUMMON_COOLDOWN_SEC = 9.0;
const LICH_BULLET_SPEED = 310;
const LICH_BULLET_RADIUS = 7;
const LICH_BULLET_DAMAGE = 14;
const LICH_BULLET_RANGE = 680;
const LICH_SPIRAL_STEP_RAD = 0.38;

const neighborScratch: SimZombie[] = [];
const obstacleScratch: ObstacleSpatialItem[] = [];

export function resolveZombieObstaclesAndBounds(
  zombie: SimZombie,
  obstacleGrid: SpatialHashGrid<ObstacleSpatialItem>,
  worldSize: number,
): boolean {
  let hitObstacle = false;
  for (let pass = 0; pass < 2; pass++) {
    let collided = false;
    const candidates = obstacleGrid.queryCircle(
      zombie.x,
      zombie.y,
      zombie.radius + 2,
      obstacleScratch,
    );
    for (const item of candidates) {
      const res = resolveCircleObstacle(
        { x: zombie.x, y: zombie.y, r: zombie.radius },
        item.obstacle,
      );
      if (res !== null) {
        zombie.x = res.x;
        zombie.y = res.y;
        collided = true;
        hitObstacle = true;
      }
    }
    if (!collided) {
      break;
    }
  }

  const clamped = clampCircleToWorld(
    { x: zombie.x, y: zombie.y, r: zombie.radius },
    worldSize,
  );
  zombie.x = clamped.x;
  zombie.y = clamped.y;
  return hitObstacle;
}

function findNearestPlayer(
  zombie: SimZombie,
  players: readonly ZombieTargetPlayer[],
): { player: ZombieTargetPlayer; distance: number } | null {
  let best: ZombieTargetPlayer | null = null;
  let bestDistSq = Infinity;

  for (const p of players) {
    const dSq = distSq(zombie.x, zombie.y, p.x, p.y);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = p;
    }
  }

  if (best === null) {
    return null;
  }
  return { player: best, distance: Math.sqrt(bestDistSq) };
}

function computeSeparation(
  zombie: SimZombie,
  zombieGrid: SpatialHashGrid<SimZombie>,
  searchRadius: number,
): { x: number; y: number } {
  const neighbors = zombieGrid.queryCircle(
    zombie.x,
    zombie.y,
    searchRadius,
    neighborScratch,
  );
  let sepX = 0;
  let sepY = 0;

  for (const other of neighbors) {
    if (other.id === zombie.id) continue;
    const dx = zombie.x - other.x;
    const dy = zombie.y - other.y;
    const dSq = dx * dx + dy * dy;
    const desired = zombie.radius + other.radius + 6;
    if (dSq === 0) {
      sepX += zombie.id % 2 === 0 ? 1 : -1;
      sepY += zombie.id % 3 === 0 ? 1 : -1;
      continue;
    }
    if (dSq < desired * desired) {
      const d = Math.sqrt(dSq);
      const strength = (desired - d) / desired;
      sepX += (dx / d) * strength;
      sepY += (dy / d) * strength;
    }
  }

  return { x: sepX, y: sepY };
}

function moveAndResolve(
  zombie: SimZombie,
  ctx: ZombieStepContext,
): boolean {
  zombie.x += zombie.vx * ctx.dt;
  zombie.y += zombie.vy * ctx.dt;
  const hit = resolveZombieObstaclesAndBounds(zombie, ctx.obstacleGrid, ctx.worldSize);
  ctx.zombieGrid.update(zombie);
  return hit;
}

function stepShambler(
  zombie: SimZombie,
  target: ZombieTargetPlayer,
  effectiveSpeed: number,
  ctx: ZombieStepContext,
): void {
  const dir = normalize(target.x - zombie.x, target.y - zombie.y);
  const sep = computeSeparation(zombie, ctx.zombieGrid, zombie.radius * 3);
  const move = normalize(dir.x + sep.x * 0.9, dir.y + sep.y * 0.9);
  zombie.vx = move.x * effectiveSpeed;
  zombie.vy = move.y * effectiveSpeed;
  if (dir.x !== 0 || dir.y !== 0) {
    zombie.angle = Math.atan2(dir.y, dir.x);
  }
  moveAndResolve(zombie, ctx);
}

function stepSprinter(
  zombie: SimZombie,
  target: ZombieTargetPlayer,
  distance: number,
  effectiveSpeed: number,
  ctx: ZombieStepContext,
): void {
  zombie.attackCooldownSec = Math.max(0, zombie.attackCooldownSec - ctx.dt);

  if (zombie.state === 'charge') {
    zombie.stateTimerSec -= ctx.dt;
    if (zombie.stateTimerSec <= 0) {
      zombie.state = 'chase';
      zombie.attackCooldownSec = 3.0;
    }
  } else if (zombie.attackCooldownSec <= 0 && distance < 360) {
    zombie.state = 'charge';
    zombie.stateTimerSec = 0.65;
  }

  let aimX = target.x;
  let aimY = target.y;
  if (distance > 90) {
    const leadSec = clamp(distance / Math.max(1, effectiveSpeed), 0, 0.55);
    aimX += target.vx * leadSec;
    aimY += target.vy * leadSec;

    const toTarget = normalize(target.x - zombie.x, target.y - zombie.y);
    const flankSide = zombie.id % 2 === 0 ? 1 : -1;
    const flankDist = Math.min(75, distance * 0.25);
    aimX += -toTarget.y * flankSide * flankDist;
    aimY += toTarget.x * flankSide * flankDist;
  }

  const dir = normalize(aimX - zombie.x, aimY - zombie.y);
  const sep = computeSeparation(zombie, ctx.zombieGrid, zombie.radius * 2.4);
  const move = normalize(dir.x + sep.x * 0.6, dir.y + sep.y * 0.6);
  const burstMult = zombie.state === 'charge' ? 1.45 : 1.0;

  zombie.vx = move.x * effectiveSpeed * burstMult;
  zombie.vy = move.y * effectiveSpeed * burstMult;
  if (dir.x !== 0 || dir.y !== 0) {
    zombie.angle = Math.atan2(dir.y, dir.x);
  }
  moveAndResolve(zombie, ctx);
}

function stepBrute(
  zombie: SimZombie,
  target: ZombieTargetPlayer,
  distance: number,
  effectiveSpeed: number,
  ctx: ZombieStepContext,
): void {
  if (zombie.state === 'telegraph') {
    zombie.vx = 0;
    zombie.vy = 0;
    zombie.stateTimerSec -= ctx.dt;
    if (zombie.stateTimerSec <= 0) {
      zombie.state = 'charge';
      zombie.stateTimerSec = BRUTE_CHARGE_SEC;
    }
    return;
  }

  if (zombie.state === 'charge') {
    const chargeSpeed = effectiveSpeed * BRUTE_CHARGE_SPEED_MULT;
    zombie.vx = zombie.chargeDirX * chargeSpeed;
    zombie.vy = zombie.chargeDirY * chargeSpeed;
    zombie.stateTimerSec -= ctx.dt;

    const prevX = zombie.x;
    const prevY = zombie.y;
    const hitObstacle = moveAndResolve(zombie, ctx);
    const moved = dist(prevX, prevY, zombie.x, zombie.y);
    const expected = chargeSpeed * ctx.dt;

    if (zombie.stateTimerSec <= 0 || (hitObstacle && moved < expected * 0.35)) {
      zombie.state = 'chase';
      zombie.attackCooldownSec = BRUTE_COOLDOWN_SEC;
      zombie.vx = 0;
      zombie.vy = 0;
    }
    return;
  }

  zombie.attackCooldownSec = Math.max(0, zombie.attackCooldownSec - ctx.dt);
  const dir = normalize(target.x - zombie.x, target.y - zombie.y);

  if (distance <= BRUTE_ENGAGE_RANGE && zombie.attackCooldownSec <= 0 && (dir.x !== 0 || dir.y !== 0)) {
    zombie.state = 'telegraph';
    zombie.stateTimerSec = BRUTE_TELEGRAPH_SEC;
    zombie.chargeDirX = dir.x;
    zombie.chargeDirY = dir.y;
    zombie.angle = Math.atan2(dir.y, dir.x);
    zombie.vx = 0;
    zombie.vy = 0;

    const tx = clamp(zombie.x + dir.x * BRUTE_TELEGRAPH_LENGTH, 0, ctx.worldSize);
    const ty = clamp(zombie.y + dir.y * BRUTE_TELEGRAPH_LENGTH, 0, ctx.worldSize);
    ctx.emitEvent({
      kind: 'bossTelegraph',
      shape: 'line',
      x: Math.round(zombie.x),
      y: Math.round(zombie.y),
      tx: Math.round(tx),
      ty: Math.round(ty),
      durationSec: BRUTE_TELEGRAPH_SEC,
    });
    return;
  }

  const sep = computeSeparation(zombie, ctx.zombieGrid, zombie.radius * 2.5);
  const move = normalize(dir.x + sep.x * 0.5, dir.y + sep.y * 0.5);
  zombie.vx = move.x * effectiveSpeed;
  zombie.vy = move.y * effectiveSpeed;
  if (dir.x !== 0 || dir.y !== 0) {
    zombie.angle = Math.atan2(dir.y, dir.x);
  }
  moveAndResolve(zombie, ctx);
}

function stepRangedSpacing(
  zombie: SimZombie,
  dirX: number,
  dirY: number,
  distance: number,
  minRange: number,
  maxRange: number,
  effectiveSpeed: number,
  ctx: ZombieStepContext,
): void {
  let desiredX = 0;
  let desiredY = 0;

  if (distance < minRange) {
    desiredX = -dirX;
    desiredY = -dirY;
  } else if (distance > maxRange) {
    desiredX = dirX;
    desiredY = dirY;
  } else {
    const strafeSign = zombie.id % 2 === 0 ? 1 : -1;
    desiredX = -dirY * strafeSign * 0.45;
    desiredY = dirX * strafeSign * 0.45;
  }

  const sep = computeSeparation(zombie, ctx.zombieGrid, zombie.radius * 2.8);
  const move = normalize(desiredX + sep.x * 0.75, desiredY + sep.y * 0.75);
  zombie.vx = move.x * effectiveSpeed;
  zombie.vy = move.y * effectiveSpeed;
  if (dirX !== 0 || dirY !== 0) {
    zombie.angle = Math.atan2(dirY, dirX);
  }
  moveAndResolve(zombie, ctx);
}

function stepSpitter(
  zombie: SimZombie,
  target: ZombieTargetPlayer,
  distance: number,
  effectiveSpeed: number,
  ctx: ZombieStepContext,
): void {
  const dir = normalize(target.x - zombie.x, target.y - zombie.y);
  stepRangedSpacing(
    zombie,
    dir.x,
    dir.y,
    distance,
    SPITTER_MIN_RANGE,
    SPITTER_MAX_RANGE,
    effectiveSpeed,
    ctx,
  );

  zombie.attackCooldownSec = Math.max(0, zombie.attackCooldownSec - ctx.dt);
  if (zombie.attackCooldownSec <= 0 && distance <= SPITTER_FIRE_RANGE) {
    zombie.attackCooldownSec = SPITTER_COOLDOWN_SEC;

    const baseFan = ctx.wave >= 4 ? 5 : 3;
    const scaled = Math.round(baseFan * ctx.difficulty.enemyProjectileMultiplier);
    const count = ctx.difficulty.id !== 'normal' ? Math.max(5, scaled) : baseFan;
    const totalSpread = count <= 3 ? 0.46 : 0.76 + Math.max(0, count - 5) * 0.1;
    const stepRad = totalSpread / Math.max(1, count - 1);
    const startAngle = zombie.angle - totalSpread * 0.5;
    const muzzleDist = zombie.radius + 6;

    for (let i = 0; i < count; i++) {
      const a = count === 1 ? zombie.angle : startAngle + i * stepRad;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      ctx.spawnBullet({
        ownerId: `zombie:${zombie.id}`,
        faction: 'zombie',
        x: zombie.x + cos * muzzleDist,
        y: zombie.y + sin * muzzleDist,
        vx: cos * SPITTER_BULLET_SPEED,
        vy: sin * SPITTER_BULLET_SPEED,
        radius: SPITTER_BULLET_RADIUS,
        damage: SPITTER_BULLET_DAMAGE,
        color: COLORS.zombieAcidLime,
        range: SPITTER_BULLET_RANGE,
      });
    }
  }
}

function stepBloater(
  zombie: SimZombie,
  target: ZombieTargetPlayer,
  distance: number,
  effectiveSpeed: number,
  ctx: ZombieStepContext,
): void {
  if (distance <= BLOATER_DETONATE_RANGE) {
    ctx.detonateBloater(zombie);
    return;
  }

  const dir = normalize(target.x - zombie.x, target.y - zombie.y);
  const sep = computeSeparation(zombie, ctx.zombieGrid, zombie.radius * 2.6);
  const move = normalize(dir.x + sep.x * 0.65, dir.y + sep.y * 0.65);
  zombie.vx = move.x * effectiveSpeed;
  zombie.vy = move.y * effectiveSpeed;
  if (dir.x !== 0 || dir.y !== 0) {
    zombie.angle = Math.atan2(dir.y, dir.x);
  }
  moveAndResolve(zombie, ctx);

  if (dist(zombie.x, zombie.y, target.x, target.y) <= BLOATER_DETONATE_RANGE) {
    ctx.detonateBloater(zombie);
  }
}

function stepMortarHusk(
  zombie: SimZombie,
  target: ZombieTargetPlayer,
  distance: number,
  effectiveSpeed: number,
  ctx: ZombieStepContext,
): void {
  const dir = normalize(target.x - zombie.x, target.y - zombie.y);
  stepRangedSpacing(
    zombie,
    dir.x,
    dir.y,
    distance,
    MORTAR_MIN_RANGE,
    MORTAR_MAX_RANGE,
    effectiveSpeed,
    ctx,
  );

  zombie.attackCooldownSec = Math.max(0, zombie.attackCooldownSec - ctx.dt);
  if (zombie.attackCooldownSec <= 0 && distance <= MORTAR_FIRE_RANGE) {
    zombie.attackCooldownSec = MORTAR_COOLDOWN_SEC;
    const tx = clamp(target.x, MORTAR_RADIUS, ctx.worldSize - MORTAR_RADIUS);
    const ty = clamp(target.y, MORTAR_RADIUS, ctx.worldSize - MORTAR_RADIUS);

    ctx.emitEvent({
      kind: 'bossTelegraph',
      shape: 'circle',
      x: Math.round(tx),
      y: Math.round(ty),
      radius: MORTAR_RADIUS,
      durationSec: MORTAR_TELEGRAPH_SEC,
    });

    ctx.spawnMortar({
      x: tx,
      y: ty,
      radius: MORTAR_RADIUS,
      damage: MORTAR_DAMAGE,
      remainingSec: MORTAR_TELEGRAPH_SEC,
      ownerId: `zombie:${zombie.id}`,
    });
  }
}

function stepNecroLich(
  zombie: SimZombie,
  target: ZombieTargetPlayer,
  distance: number,
  effectiveSpeed: number,
  ctx: ZombieStepContext,
): void {
  const dir = normalize(target.x - zombie.x, target.y - zombie.y);
  stepRangedSpacing(
    zombie,
    dir.x,
    dir.y,
    distance,
    LICH_MIN_RANGE,
    LICH_MAX_RANGE,
    effectiveSpeed,
    ctx,
  );

  zombie.attackCooldownSec = Math.max(0, zombie.attackCooldownSec - ctx.dt);
  if (zombie.attackCooldownSec <= 0 && distance <= LICH_FIRE_RANGE) {
    zombie.attackCooldownSec = LICH_FIRE_COOLDOWN_SEC;

    const count = clamp(
      Math.round(4 * ctx.difficulty.enemyProjectileMultiplier),
      4,
      6,
    );
    const stepRad = (Math.PI * 2) / count;
    const muzzleDist = zombie.radius + 6;

    for (let i = 0; i < count; i++) {
      const a = zombie.spiralAngle + i * stepRad;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      ctx.spawnBullet({
        ownerId: `zombie:${zombie.id}`,
        faction: 'zombie',
        x: zombie.x + cos * muzzleDist,
        y: zombie.y + sin * muzzleDist,
        vx: cos * LICH_BULLET_SPEED,
        vy: sin * LICH_BULLET_SPEED,
        radius: LICH_BULLET_RADIUS,
        damage: LICH_BULLET_DAMAGE,
        color: COLORS.zombieNecroViolet,
        range: LICH_BULLET_RANGE,
      });
    }

    zombie.spiralAngle = (zombie.spiralAngle + LICH_SPIRAL_STEP_RAD) % (Math.PI * 2);
  }

  zombie.summonCooldownSec = Math.max(0, zombie.summonCooldownSec - ctx.dt);
  if (zombie.summonCooldownSec <= 0) {
    zombie.summonCooldownSec = LICH_SUMMON_COOLDOWN_SEC;
    const available = ctx.maxActiveZombies - ctx.activeZombieCount;
    const summonCount = Math.min(2, Math.max(0, available));
    const shamblerRadius = ZOMBIE_DEFS.shambler.radius;

    for (let i = 0; i < summonCount; i++) {
      const a = zombie.angle + (i === 0 ? -Math.PI * 0.45 : Math.PI * 0.45);
      const offsetDist = zombie.radius + shamblerRadius + 24;
      const sx = clamp(
        zombie.x + Math.cos(a) * offsetDist,
        shamblerRadius + 8,
        ctx.worldSize - shamblerRadius - 8,
      );
      const sy = clamp(
        zombie.y + Math.sin(a) * offsetDist,
        shamblerRadius + 8,
        ctx.worldSize - shamblerRadius - 8,
      );
      ctx.summonZombie('shambler', sx, sy);
    }
  }
}

export function stepZombieAI(zombie: SimZombie, ctx: ZombieStepContext): void {
  if (zombie.hp <= 0) {
    return;
  }

  if (zombie.slowTimerSec > 0) {
    zombie.slowTimerSec = Math.max(0, zombie.slowTimerSec - ctx.dt);
    if (zombie.slowTimerSec === 0) {
      zombie.slowFactor = 1.0;
    }
  }

  if (zombie.contactCooldownSec > 0) {
    zombie.contactCooldownSec = Math.max(0, zombie.contactCooldownSec - ctx.dt);
  }

  const nearest = findNearestPlayer(zombie, ctx.alivePlayers);
  if (!nearest) {
    zombie.vx = 0;
    zombie.vy = 0;
    return;
  }

  const effectiveSpeed = zombie.speed * (zombie.slowTimerSec > 0 ? zombie.slowFactor : 1.0);
  const { player: target, distance } = nearest;

  switch (zombie.archetype) {
    case 'shambler':
      stepShambler(zombie, target, effectiveSpeed, ctx);
      break;
    case 'sprinter':
      stepSprinter(zombie, target, distance, effectiveSpeed, ctx);
      break;
    case 'brute':
      stepBrute(zombie, target, distance, effectiveSpeed, ctx);
      break;
    case 'spitter':
      stepSpitter(zombie, target, distance, effectiveSpeed, ctx);
      break;
    case 'bloater':
      stepBloater(zombie, target, distance, effectiveSpeed, ctx);
      break;
    case 'mortar_husk':
      stepMortarHusk(zombie, target, distance, effectiveSpeed, ctx);
      break;
    case 'necro_lich':
      stepNecroLich(zombie, target, distance, effectiveSpeed, ctx);
      break;
    default:
      stepShambler(zombie, target, effectiveSpeed, ctx);
      break;
  }
}

export function getBloaterBulletCount(difficultyId: DifficultyModifiers['id']): number {
  if (difficultyId === 'nightmare') return 12;
  if (difficultyId === 'hard') return 10;
  return 8;
}
