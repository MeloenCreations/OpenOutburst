import {
  BOSS_DEFS,
  COLORS,
  WORLD_EDGE_PADDING,
  ZOMBIE_DEFS,
  clamp,
  dist,
  distSq,
  normalize,
  resolveCircleObstacle,
  type BossArchetype,
} from '@openoutburst/shared';
import {
  resolveZombieObstaclesAndBounds,
  type ObstacleSpatialItem,
  type SimZombie,
  type ZombieStepContext,
  type ZombieTargetPlayer,
} from './ZombieController.js';

export interface PendingBeam {
  ownerId: string;
  bossId: number;
  x: number;
  y: number;
  startAngle: number;
  sweepRad: number;
  length: number;
  width: number;
  damage: number;
  elapsedSec: number;
  durationSec: number;
  tickDamageCooldownByPlayer: Map<string, number>;
}

export interface BossStepContext extends ZombieStepContext {
  spawnBeam(beam: PendingBeam): void;
}

const PHASE2_SPEED_MULT = 1.18;
const PHASE2_COOLDOWN_SCALE = 1 / 1.35;
const PHASE2_EXPLOSION_RADIUS = 130;

// Broodmother constants
const BROOD_SPIRAL_DURATION_SEC = 2.1;
const BROOD_SPIRAL_INTERVAL_P1 = 0.18;
const BROOD_SPIRAL_INTERVAL_P2 = 0.13;
const BROOD_SPIRAL_BULLET_SPEED = 320;
const BROOD_SPIRAL_BULLET_RADIUS = 7;
const BROOD_SPIRAL_BULLET_DAMAGE = 15;
const BROOD_SPIRAL_STEP_RAD = 0.28;
const BROOD_SPAWN_TELEGRAPH_SEC = 0.7;
const BROOD_SPAWN_TELEGRAPH_RADIUS = 36;
const BROOD_FAN_TELEGRAPH_SEC = 0.5;
const BROOD_FAN_SPREAD_RAD = 1.65;
const BROOD_FAN_BULLET_SPEED = 370;
const BROOD_FAN_BULLET_RADIUS = 7;
const BROOD_FAN_BULLET_DAMAGE = 15;
const BROOD_FAN_P2_DELAY_SEC = 0.35;

// Siege Behemoth constants
const BEHEMOTH_CHARGE_TELEGRAPH_P1 = 0.7;
const BEHEMOTH_CHARGE_TELEGRAPH_P2 = 0.5;
const BEHEMOTH_CHARGE_LENGTH = 460;
const BEHEMOTH_CHARGE_SPEED_MULT = 4.6;
const BEHEMOTH_CHARGE_DURATION_SEC = 0.55;
const BEHEMOTH_ORANGE = 0xf97316;
const BEHEMOTH_RING_BULLET_SPEED = 350;
const BEHEMOTH_RING_BULLET_RADIUS = 8;
const BEHEMOTH_RING_BULLET_DAMAGE = 18;
const BEHEMOTH_SHOCKWAVE_TELEGRAPH_SEC = 0.75;
const BEHEMOTH_SHOCKWAVE_RADIUS = 140;
const BEHEMOTH_MORTAR_RADIUS = 72;
const BEHEMOTH_MORTAR_DURATION_SEC = 1.2;
const BEHEMOTH_MORTAR_DAMAGE = 30;

// Plague Archon constants
const ARCHON_BLINK_MIN_DIST = 260;
const ARCHON_BLINK_MAX_DIST = 400;
const ARCHON_BLINK_RADIUS = 56;
const ARCHON_BLINK_DURATION_P1 = 0.75;
const ARCHON_BLINK_DURATION_P2 = 0.55;
const ARCHON_BLINK_BURST_SPEED = 340;
const ARCHON_RING_SLOTS = 20;
const ARCHON_RING_SPEED = 310;
const ARCHON_BEAM_WARN_SEC = 0.85;
const ARCHON_BEAM_SWEEP_SEC = 1.35;
const ARCHON_BEAM_SWEEP_RAD = 1.15;
const ARCHON_BEAM_LENGTH = 680;
const ARCHON_BEAM_WIDTH = 22;
const ARCHON_BEAM_DAMAGE = 18;
const ARCHON_BEAM_OFFSET = 0.55;

const obstacleScratch: ObstacleSpatialItem[] = [];

function findNearestAlivePlayer(
  boss: SimZombie,
  players: readonly ZombieTargetPlayer[],
): { player: ZombieTargetPlayer; distance: number } | null {
  let best: ZombieTargetPlayer | null = null;
  let bestDistSq = Infinity;
  for (const p of players) {
    const dSq = distSq(boss.x, boss.y, p.x, p.y);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = p;
    }
  }
  if (!best) return null;
  return { player: best, distance: Math.sqrt(bestDistSq) };
}

function moveBossAndResolve(boss: SimZombie, ctx: BossStepContext): boolean {
  boss.x += boss.vx * ctx.dt;
  boss.y += boss.vy * ctx.dt;
  const hit = resolveZombieObstaclesAndBounds(boss, ctx.obstacleGrid, ctx.worldSize);
  ctx.zombieGrid.update(boss);
  return hit;
}

function chasePlayer(
  boss: SimZombie,
  target: ZombieTargetPlayer,
  speed: number,
  ctx: BossStepContext,
): void {
  const dir = normalize(target.x - boss.x, target.y - boss.y);
  boss.vx = dir.x * speed;
  boss.vy = dir.y * speed;
  if (dir.x !== 0 || dir.y !== 0) {
    boss.angle = Math.atan2(dir.y, dir.x);
  }
  moveBossAndResolve(boss, ctx);
}

function scaledCooldown(boss: SimZombie, baseSec: number): number {
  return boss.bossPhase === 2 ? baseSec * PHASE2_COOLDOWN_SCALE : baseSec;
}

function finishPattern(
  boss: SimZombie,
  nextPatternIndex: number,
  baseCooldownSec: number,
): void {
  boss.patternIndex = nextPatternIndex;
  boss.patternStep = 0;
  boss.patternTimerSec = 0;
  boss.patternSubTimerSec = 0;
  boss.attackCooldownSec = scaledCooldown(boss, baseCooldownSec);
}

function isSpotClear(
  x: number,
  y: number,
  radius: number,
  ctx: BossStepContext,
): boolean {
  const margin = radius + 8;
  if (
    x < margin ||
    x > ctx.worldSize - margin ||
    y < margin ||
    y > ctx.worldSize - margin
  ) {
    return false;
  }
  const hits = ctx.obstacleGrid.queryCircle(x, y, radius + 6, obstacleScratch);
  for (const item of hits) {
    if (resolveCircleObstacle({ x, y, r: radius + 4 }, item.obstacle) !== null) {
      return false;
    }
  }
  return true;
}

function findClearRingSpots(
  originX: number,
  originY: number,
  count: number,
  ringDist: number,
  entityRadius: number,
  baseAngle: number,
  ctx: BossStepContext,
): Array<{ x: number; y: number }> {
  const spots: Array<{ x: number; y: number }> = [];
  const margin = Math.max(entityRadius + 12, Math.min(WORLD_EDGE_PADDING, ctx.worldSize * 0.1));

  for (let i = 0; i < count; i++) {
    const targetAngle = baseAngle + (i * Math.PI * 2) / count;
    let chosenX = clamp(originX + Math.cos(targetAngle) * ringDist, margin, ctx.worldSize - margin);
    let chosenY = clamp(originY + Math.sin(targetAngle) * ringDist, margin, ctx.worldSize - margin);

    for (let attempt = 0; attempt < 10; attempt++) {
      const angleOffset = attempt === 0 ? 0 : (attempt % 2 === 0 ? 1 : -1) * Math.ceil(attempt / 2) * 0.35;
      const distOffset = attempt < 6 ? ringDist : ringDist * 0.72;
      const a = targetAngle + angleOffset;
      const cx = clamp(originX + Math.cos(a) * distOffset, margin, ctx.worldSize - margin);
      const cy = clamp(originY + Math.sin(a) * distOffset, margin, ctx.worldSize - margin);
      if (isSpotClear(cx, cy, entityRadius, ctx)) {
        chosenX = cx;
        chosenY = cy;
        break;
      }
    }

    spots.push({ x: chosenX, y: chosenY });
  }

  return spots;
}

function spawnRadialBossRing(
  boss: SimZombie,
  count: number,
  angleOffset: number,
  speed: number,
  radius: number,
  damage: number,
  color: number,
  range: number,
  ctx: BossStepContext,
): void {
  const step = (Math.PI * 2) / count;
  const muzzleDist = boss.radius + 6;
  for (let i = 0; i < count; i++) {
    const a = angleOffset + i * step;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    ctx.spawnBullet({
      ownerId: `boss:${boss.id}`,
      faction: 'boss',
      x: boss.x + cos * muzzleDist,
      y: boss.y + sin * muzzleDist,
      vx: cos * speed,
      vy: sin * speed,
      radius,
      damage,
      color,
      range,
    });
  }
}

function spawnBossFan(
  boss: SimZombie,
  centerAngle: number,
  count: number,
  spreadRad: number,
  speed: number,
  radius: number,
  damage: number,
  color: number,
  range: number,
  ctx: BossStepContext,
): void {
  const step = spreadRad / Math.max(1, count - 1);
  const start = centerAngle - spreadRad * 0.5;
  const muzzleDist = boss.radius + 6;
  for (let i = 0; i < count; i++) {
    const a = count === 1 ? centerAngle : start + i * step;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    ctx.spawnBullet({
      ownerId: `boss:${boss.id}`,
      faction: 'boss',
      x: boss.x + cos * muzzleDist,
      y: boss.y + sin * muzzleDist,
      vx: cos * speed,
      vy: sin * speed,
      radius,
      damage,
      color,
      range,
    });
  }
}

// ---------------------------------------------------------------------------
// Boss 1: The Broodmother
// ---------------------------------------------------------------------------

function stepBroodmother(
  boss: SimZombie,
  target: ZombieTargetPlayer,
  effectiveSpeed: number,
  ctx: BossStepContext,
): void {
  const pattern = (boss.patternIndex ?? 0) % 3;
  const phase = boss.bossPhase ?? 1;

  if (pattern === 0) {
    // Pattern 0: Dual Counter-Rotating Acid Spirals
    if (boss.patternStep === 0) {
      boss.patternStep = 1;
      boss.patternTimerSec = BROOD_SPIRAL_DURATION_SEC;
      boss.patternSubTimerSec = 0;
    }

    chasePlayer(boss, target, effectiveSpeed * 0.45, ctx);

    boss.patternSubTimerSec = (boss.patternSubTimerSec ?? 0) - ctx.dt;
    if (boss.patternSubTimerSec <= 0) {
      const interval = phase === 2 ? BROOD_SPIRAL_INTERVAL_P2 : BROOD_SPIRAL_INTERVAL_P1;
      boss.patternSubTimerSec += interval;

      const arms = phase === 2 ? 3 : 2;
      const armStep = (Math.PI * 2) / arms;
      const muzzleDist = boss.radius + 6;
      const ccwOffset = Math.PI / arms;

      for (let i = 0; i < arms; i++) {
        const cwAngle = boss.spiralAngle + i * armStep;
        const cwCos = Math.cos(cwAngle);
        const cwSin = Math.sin(cwAngle);
        ctx.spawnBullet({
          ownerId: `boss:${boss.id}`,
          faction: 'boss',
          x: boss.x + cwCos * muzzleDist,
          y: boss.y + cwSin * muzzleDist,
          vx: cwCos * BROOD_SPIRAL_BULLET_SPEED,
          vy: cwSin * BROOD_SPIRAL_BULLET_SPEED,
          radius: BROOD_SPIRAL_BULLET_RADIUS,
          damage: BROOD_SPIRAL_BULLET_DAMAGE,
          color: COLORS.zombieAcidLime,
          range: 920,
        });

        const ccwAngle = -boss.spiralAngle + i * armStep + ccwOffset;
        const ccwCos = Math.cos(ccwAngle);
        const ccwSin = Math.sin(ccwAngle);
        ctx.spawnBullet({
          ownerId: `boss:${boss.id}`,
          faction: 'boss',
          x: boss.x + ccwCos * muzzleDist,
          y: boss.y + ccwSin * muzzleDist,
          vx: ccwCos * BROOD_SPIRAL_BULLET_SPEED,
          vy: ccwSin * BROOD_SPIRAL_BULLET_SPEED,
          radius: BROOD_SPIRAL_BULLET_RADIUS,
          damage: BROOD_SPIRAL_BULLET_DAMAGE,
          color: COLORS.zombieAcidLime,
          range: 920,
        });
      }

      boss.spiralAngle = (boss.spiralAngle + BROOD_SPIRAL_STEP_RAD) % (Math.PI * 2);
    }

    boss.patternTimerSec = (boss.patternTimerSec ?? 0) - ctx.dt;
    if (boss.patternTimerSec <= 0) {
      finishPattern(boss, 1, 1.1);
    }
    return;
  }

  if (pattern === 1) {
    // Pattern 1: Bloater Brood Spawn (3 telegraphed Bloaters)
    if (boss.patternStep === 0) {
      const bloaterRadius = ZOMBIE_DEFS.bloater.radius;
      const spots = findClearRingSpots(
        boss.x,
        boss.y,
        3,
        boss.radius + bloaterRadius + 46,
        bloaterRadius,
        boss.angle,
        ctx,
      );
      boss.pendingSpawnSpots = spots;
      for (const spot of spots) {
        ctx.emitEvent({
          kind: 'bossTelegraph',
          shape: 'circle',
          x: Math.round(spot.x),
          y: Math.round(spot.y),
          radius: BROOD_SPAWN_TELEGRAPH_RADIUS,
          durationSec: BROOD_SPAWN_TELEGRAPH_SEC,
        });
      }
      boss.patternStep = 1;
      boss.patternTimerSec = BROOD_SPAWN_TELEGRAPH_SEC;
      boss.vx = 0;
      boss.vy = 0;
      return;
    }

    chasePlayer(boss, target, effectiveSpeed * 0.35, ctx);
    boss.patternTimerSec = (boss.patternTimerSec ?? 0) - ctx.dt;
    if (boss.patternTimerSec <= 0) {
      const spots = boss.pendingSpawnSpots ?? [];
      let activeCount = ctx.activeZombieCount;
      for (const spot of spots) {
        if (activeCount < ctx.maxActiveZombies) {
          ctx.summonZombie('bloater', spot.x, spot.y);
          activeCount += 1;
        }
      }
      boss.pendingSpawnSpots = undefined;
      finishPattern(boss, 2, 1.2);
    }
    return;
  }

  // Pattern 2: Sweeping 12-Bullet Fan (+ staggered 14-bullet fan in Phase 2)
  if (boss.patternStep === 0) {
    const dir = normalize(target.x - boss.x, target.y - boss.y);
    const aimAngle = dir.x !== 0 || dir.y !== 0 ? Math.atan2(dir.y, dir.x) : boss.angle;
    boss.angle = aimAngle;
    const cos = Math.cos(aimAngle);
    const sin = Math.sin(aimAngle);
    const tx = clamp(boss.x + cos * 440, 0, ctx.worldSize);
    const ty = clamp(boss.y + sin * 440, 0, ctx.worldSize);

    ctx.emitEvent({
      kind: 'bossTelegraph',
      shape: 'line',
      x: Math.round(boss.x),
      y: Math.round(boss.y),
      tx: Math.round(tx),
      ty: Math.round(ty),
      durationSec: BROOD_FAN_TELEGRAPH_SEC,
    });

    boss.patternStep = 1;
    boss.patternTimerSec = BROOD_FAN_TELEGRAPH_SEC;
    boss.vx = 0;
    boss.vy = 0;
    return;
  }

  boss.vx = 0;
  boss.vy = 0;
  boss.patternTimerSec = (boss.patternTimerSec ?? 0) - ctx.dt;

  if (boss.patternStep === 1 && boss.patternTimerSec <= 0) {
    spawnBossFan(
      boss,
      boss.angle,
      12,
      BROOD_FAN_SPREAD_RAD,
      BROOD_FAN_BULLET_SPEED,
      BROOD_FAN_BULLET_RADIUS,
      BROOD_FAN_BULLET_DAMAGE,
      COLORS.zombieAcidLime,
      860,
      ctx,
    );

    if (phase === 2) {
      boss.patternStep = 2;
      boss.patternTimerSec = BROOD_FAN_P2_DELAY_SEC;
    } else {
      finishPattern(boss, 0, 1.1);
    }
    return;
  }

  if (boss.patternStep === 2 && boss.patternTimerSec <= 0) {
    const dir = normalize(target.x - boss.x, target.y - boss.y);
    const aimAngle = dir.x !== 0 || dir.y !== 0 ? Math.atan2(dir.y, dir.x) : boss.angle + 0.08;
    boss.angle = aimAngle;
    spawnBossFan(
      boss,
      aimAngle,
      14,
      BROOD_FAN_SPREAD_RAD + 0.1,
      BROOD_FAN_BULLET_SPEED,
      BROOD_FAN_BULLET_RADIUS,
      BROOD_FAN_BULLET_DAMAGE,
      COLORS.zombieAcidLime,
      860,
      ctx,
    );
    finishPattern(boss, 0, 1.1);
  }
}

// ---------------------------------------------------------------------------
// Boss 2: Siege Behemoth
// ---------------------------------------------------------------------------

function emitBehemothChargeTelegraph(
  boss: SimZombie,
  target: ZombieTargetPlayer,
  phase: 1 | 2,
  ctx: BossStepContext,
): void {
  const dir = normalize(target.x - boss.x, target.y - boss.y);
  const cx = dir.x !== 0 || dir.y !== 0 ? dir.x : 1;
  const cy = dir.x !== 0 || dir.y !== 0 ? dir.y : 0;
  boss.chargeDirX = cx;
  boss.chargeDirY = cy;
  boss.angle = Math.atan2(cy, cx);
  boss.vx = 0;
  boss.vy = 0;

  const telegraphDur = phase === 2 ? BEHEMOTH_CHARGE_TELEGRAPH_P2 : BEHEMOTH_CHARGE_TELEGRAPH_P1;
  const tx = clamp(boss.x + cx * BEHEMOTH_CHARGE_LENGTH, 0, ctx.worldSize);
  const ty = clamp(boss.y + cy * BEHEMOTH_CHARGE_LENGTH, 0, ctx.worldSize);

  ctx.emitEvent({
    kind: 'bossTelegraph',
    shape: 'line',
    x: Math.round(boss.x),
    y: Math.round(boss.y),
    tx: Math.round(tx),
    ty: Math.round(ty),
    durationSec: telegraphDur,
  });

  boss.patternStep = 1;
  boss.patternTimerSec = telegraphDur;
}

function stepSiegeBehemoth(
  boss: SimZombie,
  target: ZombieTargetPlayer,
  effectiveSpeed: number,
  ctx: BossStepContext,
): void {
  const pattern = (boss.patternIndex ?? 0) % 3;
  const phase = boss.bossPhase ?? 1;

  if (pattern === 0) {
    // Pattern 0: Triple-Telegraphed Arena Charge
    if (boss.patternStep === 0) {
      emitBehemothChargeTelegraph(boss, target, phase, ctx);
      return;
    }

    if (boss.patternStep === 1) {
      boss.vx = 0;
      boss.vy = 0;
      boss.patternTimerSec = (boss.patternTimerSec ?? 0) - ctx.dt;
      if (boss.patternTimerSec <= 0) {
        boss.patternStep = 2;
        boss.patternTimerSec = BEHEMOTH_CHARGE_DURATION_SEC;
      }
      return;
    }

    // patternStep === 2: charging
    const chargeSpeed = effectiveSpeed * BEHEMOTH_CHARGE_SPEED_MULT;
    boss.vx = boss.chargeDirX * chargeSpeed;
    boss.vy = boss.chargeDirY * chargeSpeed;

    const prevX = boss.x;
    const prevY = boss.y;
    const hitObstacle = moveBossAndResolve(boss, ctx);
    const moved = dist(prevX, prevY, boss.x, boss.y);
    const expected = chargeSpeed * ctx.dt;

    boss.patternTimerSec = (boss.patternTimerSec ?? 0) - ctx.dt;
    if (boss.patternTimerSec <= 0 || (hitObstacle && moved < expected * 0.35)) {
      boss.vx = 0;
      boss.vy = 0;
      ctx.emitEvent({
        kind: 'explosion',
        x: Math.round(boss.x),
        y: Math.round(boss.y),
        radius: 110,
        color: BEHEMOTH_ORANGE,
      });
      spawnRadialBossRing(
        boss,
        phase === 2 ? 16 : 12,
        boss.angle,
        BEHEMOTH_RING_BULLET_SPEED,
        BEHEMOTH_RING_BULLET_RADIUS,
        BEHEMOTH_RING_BULLET_DAMAGE,
        BEHEMOTH_ORANGE,
        820,
        ctx,
      );

      const chargesDone = Math.round(boss.patternSubTimerSec ?? 0) + 1;
      if (chargesDone < 3) {
        boss.patternSubTimerSec = chargesDone;
        boss.patternStep = 0;
      } else {
        finishPattern(boss, 1, 1.2);
      }
    }
    return;
  }

  if (pattern === 1) {
    // Pattern 1: Radial Impact Shockwave (2 staggered concentric rings)
    if (boss.patternStep === 0) {
      boss.vx = 0;
      boss.vy = 0;
      ctx.emitEvent({
        kind: 'bossTelegraph',
        shape: 'circle',
        x: Math.round(boss.x),
        y: Math.round(boss.y),
        radius: BEHEMOTH_SHOCKWAVE_RADIUS,
        durationSec: BEHEMOTH_SHOCKWAVE_TELEGRAPH_SEC,
      });
      boss.patternStep = 1;
      boss.patternTimerSec = BEHEMOTH_SHOCKWAVE_TELEGRAPH_SEC;
      return;
    }

    boss.vx = 0;
    boss.vy = 0;
    boss.patternTimerSec = (boss.patternTimerSec ?? 0) - ctx.dt;
    const ringCount = phase === 2 ? 18 : 14;

    if (boss.patternStep === 1 && boss.patternTimerSec <= 0) {
      ctx.emitEvent({
        kind: 'explosion',
        x: Math.round(boss.x),
        y: Math.round(boss.y),
        radius: BEHEMOTH_SHOCKWAVE_RADIUS,
        color: BEHEMOTH_ORANGE,
      });
      spawnRadialBossRing(
        boss,
        ringCount,
        0,
        BEHEMOTH_RING_BULLET_SPEED,
        BEHEMOTH_RING_BULLET_RADIUS,
        BEHEMOTH_RING_BULLET_DAMAGE,
        BEHEMOTH_ORANGE,
        860,
        ctx,
      );
      boss.patternStep = 2;
      boss.patternTimerSec = 0.25;
      return;
    }

    if (boss.patternStep === 2 && boss.patternTimerSec <= 0) {
      spawnRadialBossRing(
        boss,
        ringCount,
        Math.PI / ringCount,
        BEHEMOTH_RING_BULLET_SPEED - 30,
        BEHEMOTH_RING_BULLET_RADIUS,
        BEHEMOTH_RING_BULLET_DAMAGE,
        BEHEMOTH_ORANGE,
        860,
        ctx,
      );
      finishPattern(boss, 2, 1.1);
    }
    return;
  }

  // Pattern 2: Mortar Barrage Rings
  if (boss.patternStep === 0) {
    const mortarCount = phase === 2 ? 6 : 4;
    const minBound = BEHEMOTH_MORTAR_RADIUS;
    const maxBound = Math.max(minBound + 10, ctx.worldSize - BEHEMOTH_MORTAR_RADIUS);

    for (let i = 0; i < mortarCount; i++) {
      const anchor =
        i === 0
          ? target
          : (ctx.alivePlayers[i % ctx.alivePlayers.length] ?? target);

      let mx = anchor.x;
      let my = anchor.y;
      if (i > 0) {
        const ringAngle = ((i - 1) * Math.PI * 2) / Math.max(1, mortarCount - 1) + ctx.prng.next() * 0.35;
        const ringRadius = 115 + ctx.prng.next() * 75;
        mx += Math.cos(ringAngle) * ringRadius;
        my += Math.sin(ringAngle) * ringRadius;
      }

      mx = clamp(mx, minBound, maxBound);
      my = clamp(my, minBound, maxBound);

      ctx.emitEvent({
        kind: 'bossTelegraph',
        shape: 'circle',
        x: Math.round(mx),
        y: Math.round(my),
        radius: BEHEMOTH_MORTAR_RADIUS,
        durationSec: BEHEMOTH_MORTAR_DURATION_SEC,
      });

      ctx.spawnMortar({
        x: mx,
        y: my,
        radius: BEHEMOTH_MORTAR_RADIUS,
        damage: BEHEMOTH_MORTAR_DAMAGE,
        remainingSec: BEHEMOTH_MORTAR_DURATION_SEC,
        ownerId: `boss:${boss.id}`,
      });
    }

    boss.patternStep = 1;
    boss.patternTimerSec = 1.0;
    return;
  }

  chasePlayer(boss, target, effectiveSpeed * 0.6, ctx);
  boss.patternTimerSec = (boss.patternTimerSec ?? 0) - ctx.dt;
  if (boss.patternTimerSec <= 0) {
    finishPattern(boss, 0, 1.2);
  }
}

// ---------------------------------------------------------------------------
// Boss 3: Plague Archon
// ---------------------------------------------------------------------------

function pickArchonBlinkTarget(
  boss: SimZombie,
  target: ZombieTargetPlayer,
  ctx: BossStepContext,
): { x: number; y: number } {
  const margin = boss.radius + 16;
  const maxBound = Math.max(margin + 10, ctx.worldSize - margin);
  const baseAngle = Math.atan2(boss.y - target.y, boss.x - target.x) + Math.PI * 0.65;

  for (let i = 0; i < 16; i++) {
    const a = baseAngle + (i * Math.PI * 2) / 16;
    const d =
      ARCHON_BLINK_MIN_DIST +
      ctx.prng.next() * (ARCHON_BLINK_MAX_DIST - ARCHON_BLINK_MIN_DIST);
    const cx = clamp(target.x + Math.cos(a) * d, margin, maxBound);
    const cy = clamp(target.y + Math.sin(a) * d, margin, maxBound);
    if (isSpotClear(cx, cy, boss.radius, ctx)) {
      return { x: cx, y: cy };
    }
  }

  const fallbackDist = (ARCHON_BLINK_MIN_DIST + ARCHON_BLINK_MAX_DIST) * 0.5;
  return {
    x: clamp(target.x + Math.cos(baseAngle) * fallbackDist, margin, maxBound),
    y: clamp(target.y + Math.sin(baseAngle) * fallbackDist, margin, maxBound),
  };
}

function stepPlagueArchon(
  boss: SimZombie,
  target: ZombieTargetPlayer,
  effectiveSpeed: number,
  ctx: BossStepContext,
): void {
  const pattern = (boss.patternIndex ?? 0) % 3;
  const phase = boss.bossPhase ?? 1;

  if (pattern === 0) {
    // Pattern 0: Short-Range Blink Teleport + 8-bullet violet burst
    if (boss.patternStep === 0) {
      const dest = pickArchonBlinkTarget(boss, target, ctx);
      boss.blinkTargetX = dest.x;
      boss.blinkTargetY = dest.y;
      const telegraphDur = phase === 2 ? ARCHON_BLINK_DURATION_P2 : ARCHON_BLINK_DURATION_P1;

      ctx.emitEvent({
        kind: 'bossTelegraph',
        shape: 'blink',
        x: Math.round(dest.x),
        y: Math.round(dest.y),
        radius: ARCHON_BLINK_RADIUS,
        durationSec: telegraphDur,
      });

      boss.vx = 0;
      boss.vy = 0;
      boss.patternStep = 1;
      boss.patternTimerSec = telegraphDur;
      return;
    }

    boss.vx = 0;
    boss.vy = 0;
    boss.patternTimerSec = (boss.patternTimerSec ?? 0) - ctx.dt;
    if (boss.patternTimerSec <= 0) {
      boss.x = boss.blinkTargetX ?? boss.x;
      boss.y = boss.blinkTargetY ?? boss.y;
      boss.blinkTargetX = undefined;
      boss.blinkTargetY = undefined;
      resolveZombieObstaclesAndBounds(boss, ctx.obstacleGrid, ctx.worldSize);
      ctx.zombieGrid.update(boss);

      const dir = normalize(target.x - boss.x, target.y - boss.y);
      if (dir.x !== 0 || dir.y !== 0) {
        boss.angle = Math.atan2(dir.y, dir.x);
      }

      spawnRadialBossRing(
        boss,
        8,
        boss.angle,
        ARCHON_BLINK_BURST_SPEED,
        7,
        16,
        COLORS.zombieNecroViolet,
        760,
        ctx,
      );
      finishPattern(boss, 1, 0.9);
    }
    return;
  }

  if (pattern === 1) {
    // Pattern 1: Geometric Concentric Bullet Rings with Guaranteed Safe Gaps
    if (boss.patternStep === 0) {
      boss.spiralAngle = Math.atan2(target.y - boss.y, target.x - boss.x);
      boss.patternStep = 1;
      boss.patternSubTimerSec = 0;
      boss.patternTimerSec = 0;
    }

    chasePlayer(boss, target, effectiveSpeed * 0.4, ctx);
    boss.patternTimerSec = (boss.patternTimerSec ?? 0) - ctx.dt;
    if (boss.patternTimerSec <= 0) {
      const ringIndex = Math.round(boss.patternSubTimerSec ?? 0);
      const totalRings = phase === 2 ? 3 : 2;
      const slotStep = (Math.PI * 2) / ARCHON_RING_SLOTS;
      const ringBase = boss.spiralAngle + ringIndex * 0.2;
      const muzzleDist = boss.radius + 6;

      for (let i = 0; i < ARCHON_RING_SLOTS; i++) {
        // Two opposite 2-slot safe gaps: slots {0,1} and {10,11} -> 16 bullets per ring
        if (i === 0 || i === 1 || i === 10 || i === 11) {
          continue;
        }
        const a = ringBase + i * slotStep;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        ctx.spawnBullet({
          ownerId: `boss:${boss.id}`,
          faction: 'boss',
          x: boss.x + cos * muzzleDist,
          y: boss.y + sin * muzzleDist,
          vx: cos * ARCHON_RING_SPEED,
          vy: sin * ARCHON_RING_SPEED,
          radius: 7,
          damage: 16,
          color: COLORS.zombieNecroViolet,
          range: 880,
        });
      }

      const nextRing = ringIndex + 1;
      if (nextRing >= totalRings) {
        finishPattern(boss, 2, 1.1);
      } else {
        boss.patternSubTimerSec = nextRing;
        boss.patternTimerSec = phase === 2 ? 0.35 : 0.45;
      }
    }
    return;
  }

  // Pattern 2: Twin Sweeping Plasma Beams
  if (boss.patternStep === 0) {
    const baseAngle = Math.atan2(target.y - boss.y, target.x - boss.x);
    boss.angle = baseAngle;
    boss.spiralAngle = baseAngle;
    boss.vx = 0;
    boss.vy = 0;

    const warnAngles = [baseAngle - ARCHON_BEAM_OFFSET, baseAngle + Math.PI - ARCHON_BEAM_OFFSET];
    for (const a of warnAngles) {
      ctx.emitEvent({
        kind: 'bossTelegraph',
        shape: 'beam',
        x: Math.round(boss.x),
        y: Math.round(boss.y),
        angle: Number(a.toFixed(4)),
        sweepRad: 0,
        length: ARCHON_BEAM_LENGTH,
        durationSec: ARCHON_BEAM_WARN_SEC,
      });
    }

    boss.patternStep = 1;
    boss.patternTimerSec = ARCHON_BEAM_WARN_SEC;
    return;
  }

  boss.vx = 0;
  boss.vy = 0;
  boss.patternTimerSec = (boss.patternTimerSec ?? 0) - ctx.dt;

  if (boss.patternStep === 1 && boss.patternTimerSec <= 0) {
    const baseAngle = boss.spiralAngle;
    const sweepAngles = [
      baseAngle - ARCHON_BEAM_OFFSET,
      baseAngle + Math.PI - ARCHON_BEAM_OFFSET,
    ];

    for (const startAngle of sweepAngles) {
      ctx.emitEvent({
        kind: 'bossTelegraph',
        shape: 'beam',
        x: Math.round(boss.x),
        y: Math.round(boss.y),
        angle: Number(startAngle.toFixed(4)),
        sweepRad: ARCHON_BEAM_SWEEP_RAD,
        length: ARCHON_BEAM_LENGTH,
        durationSec: ARCHON_BEAM_SWEEP_SEC,
      });

      ctx.spawnBeam({
        ownerId: `boss:${boss.id}`,
        bossId: boss.id,
        x: boss.x,
        y: boss.y,
        startAngle,
        sweepRad: ARCHON_BEAM_SWEEP_RAD,
        length: ARCHON_BEAM_LENGTH,
        width: ARCHON_BEAM_WIDTH,
        damage: ARCHON_BEAM_DAMAGE,
        elapsedSec: 0,
        durationSec: ARCHON_BEAM_SWEEP_SEC,
        tickDamageCooldownByPlayer: new Map<string, number>(),
      });
    }

    boss.patternStep = 2;
    boss.patternTimerSec = ARCHON_BEAM_SWEEP_SEC;
    return;
  }

  if (boss.patternStep === 2 && boss.patternTimerSec <= 0) {
    finishPattern(boss, 0, 1.2);
  }
}

// ---------------------------------------------------------------------------
// Public Entry Point
// ---------------------------------------------------------------------------

export function stepBossAI(boss: SimZombie, ctx: BossStepContext): void {
  if (boss.hp <= 0) {
    return;
  }

  if (boss.slowTimerSec > 0) {
    boss.slowTimerSec = Math.max(0, boss.slowTimerSec - ctx.dt);
    if (boss.slowTimerSec === 0) {
      boss.slowFactor = 1.0;
    }
  }

  if (boss.contactCooldownSec > 0) {
    boss.contactCooldownSec = Math.max(0, boss.contactCooldownSec - ctx.dt);
  }

  if (boss.bossPhase === undefined) {
    boss.bossPhase = 1;
  }

  if (boss.bossPhase === 1 && boss.hp <= boss.maxHp * 0.5) {
    boss.bossPhase = 2;
    const bossDef = BOSS_DEFS[boss.archetype as BossArchetype];
    ctx.emitEvent({
      kind: 'explosion',
      x: Math.round(boss.x),
      y: Math.round(boss.y),
      radius: PHASE2_EXPLOSION_RADIUS,
      color: bossDef.accentColor,
    });
  }

  const nearest = findNearestAlivePlayer(boss, ctx.alivePlayers);
  if (!nearest) {
    boss.vx = 0;
    boss.vy = 0;
    return;
  }

  const phaseSpeedMult = boss.bossPhase === 2 ? PHASE2_SPEED_MULT : 1.0;
  const slowMult = boss.slowTimerSec > 0 ? boss.slowFactor : 1.0;
  const effectiveSpeed = boss.speed * phaseSpeedMult * slowMult;

  if (boss.patternIndex === undefined) boss.patternIndex = 0;
  if (boss.patternStep === undefined) boss.patternStep = 0;
  if (boss.patternTimerSec === undefined) boss.patternTimerSec = 0;
  if (boss.patternSubTimerSec === undefined) boss.patternSubTimerSec = 0;

  if (boss.patternStep === 0 && boss.attackCooldownSec > 0) {
    boss.attackCooldownSec = Math.max(0, boss.attackCooldownSec - ctx.dt);
    chasePlayer(boss, nearest.player, effectiveSpeed, ctx);
    if (boss.attackCooldownSec > 0) {
      return;
    }
  }

  switch (boss.archetype) {
    case 'broodmother':
      stepBroodmother(boss, nearest.player, effectiveSpeed, ctx);
      break;
    case 'siege_behemoth':
      stepSiegeBehemoth(boss, nearest.player, effectiveSpeed, ctx);
      break;
    case 'plague_archon':
      stepPlagueArchon(boss, nearest.player, effectiveSpeed, ctx);
      break;
    default:
      chasePlayer(boss, nearest.player, effectiveSpeed, ctx);
      break;
  }
}
