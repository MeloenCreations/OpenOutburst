import {
  PLAYER_VISUAL_RADIUS,
  SpatialHashGrid,
  clamp,
  dist,
  distSq,
  getWeaponProfile,
  normalize,
  resolveCircleObstacle,
  type GameMode,
  type Prng,
  type StormState,
  type UpgradeCard,
} from '@openoutburst/shared';
import type {
  SimPickup,
  SimPlayer,
  SimPlayerInput,
  SimProjectile,
  SimXpOrb,
} from './GameSimulation.js';
import type { SimSupplyDrop } from './SupplyDropController.js';
import type { ObstacleSpatialItem, SimZombie } from './ZombieController.js';

export const BOT_CALLSIGNS = [
  '[BOT] Viper',
  '[BOT] Rook',
  '[BOT] Nova',
  '[BOT] Ghost',
  '[BOT] Surge',
  '[BOT] Kestrel',
  '[BOT] Talon',
  '[BOT] Ash',
  '[BOT] Blitz',
  '[BOT] Echo',
  '[BOT] Specter',
] as const;

const STORM_EDGE_MARGIN_PX = 120;
const BULLET_DODGE_SCAN_RADIUS_PX = 115;
const BULLET_DODGE_MIN_DOT = 0.65;
const BULLET_DODGE_PERP_MISS_PX = 32;
const MEDKIT_HP_THRESHOLD = 0.75;
const MEDKIT_SEEK_RADIUS_PX = 480;
const UPGRADE_ORB_SEEK_RADIUS_PX = 420;
const SUPPLY_DROP_SEEK_RADIUS_PX = 650;
const XP_ORB_SEEK_RADIUS_PX = 260;
const ZOMBIE_TARGET_RADIUS_PX = 480;
const RIVAL_SCAN_RADIUS_PX = 620;
const RIVAL_PREFER_RADIUS_PX = 520;
const ZOMBIE_DANGER_CLOSE_PX = 135;
const ZOMBIE_KITE_RADIUS_PX = 155;
const OBSTACLE_PROBE_DIST_PX = 36;
const OBSTACLE_PROBE_RADIUS_PX = PLAYER_VISUAL_RADIUS + 8;

const defaultObstacleScratch: ObstacleSpatialItem[] = [];
const defaultBulletScratch: SimProjectile[] = [];

export interface BotContext {
  readonly worldSize: number;
  readonly mode: GameMode;
  readonly graceRemainingSec: number;
  readonly storm: StormState | null;
  readonly playerGrid: SpatialHashGrid<SimPlayer>;
  readonly zombieGrid: SpatialHashGrid<SimZombie>;
  readonly obstacleGrid: SpatialHashGrid<ObstacleSpatialItem>;
  readonly pickupGrid: SpatialHashGrid<SimPickup>;
  readonly xpOrbGrid: SpatialHashGrid<SimXpOrb>;
  readonly bulletGrid: SpatialHashGrid<SimProjectile>;
  readonly supplyDrops: readonly SimSupplyDrop[];
  readonly prng: Prng;
  readonly tick: number;
  readonly obstacleScratch?: ObstacleSpatialItem[];
  readonly bulletScratch?: SimProjectile[];
}

function hashBotId(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function isInsideSafeZone(x: number, y: number, storm: StormState | null): boolean {
  if (!storm) return true;
  if (storm.currentRadius <= 0) return false;
  return (
    distSq(x, y, storm.currentX, storm.currentY) <=
    storm.currentRadius * storm.currentRadius
  );
}

function isBlockedByObstacleOrWall(
  x: number,
  y: number,
  worldSize: number,
  obstacleGrid: SpatialHashGrid<ObstacleSpatialItem>,
  scratch: ObstacleSpatialItem[],
): boolean {
  const r = OBSTACLE_PROBE_RADIUS_PX;
  if (x < r || x > worldSize - r || y < r || y > worldSize - r) {
    return true;
  }
  const candidates = obstacleGrid.queryCircle(x, y, r, scratch);
  for (const item of candidates) {
    if (resolveCircleObstacle({ x, y, r }, item.obstacle) !== null) {
      return true;
    }
  }
  return false;
}

function findFirstBlockingNormal(
  x: number,
  y: number,
  obstacleGrid: SpatialHashGrid<ObstacleSpatialItem>,
  scratch: ObstacleSpatialItem[],
): { nx: number; ny: number } | null {
  const r = OBSTACLE_PROBE_RADIUS_PX;
  const candidates = obstacleGrid.queryCircle(x, y, r, scratch);
  for (const item of candidates) {
    const res = resolveCircleObstacle({ x, y, r }, item.obstacle);
    if (res !== null) {
      return { nx: res.nx, ny: res.ny };
    }
  }
  return null;
}

function applyObstacleAvoidance(
  bot: SimPlayer,
  dirX: number,
  dirY: number,
  tangentSign: 1 | -1,
  ctx: BotContext,
): { x: number; y: number } {
  const dir = normalize(dirX, dirY);
  if (dir.x === 0 && dir.y === 0) {
    return dir;
  }

  const obsScratch = ctx.obstacleScratch ?? defaultObstacleScratch;
  const probeX = bot.x + dir.x * OBSTACLE_PROBE_DIST_PX;
  const probeY = bot.y + dir.y * OBSTACLE_PROBE_DIST_PX;

  const blockNormal = findFirstBlockingNormal(
    probeX,
    probeY,
    ctx.obstacleGrid,
    obsScratch,
  );
  const outOfBounds =
    probeX < OBSTACLE_PROBE_RADIUS_PX ||
    probeX > ctx.worldSize - OBSTACLE_PROBE_RADIUS_PX ||
    probeY < OBSTACLE_PROBE_RADIUS_PX ||
    probeY > ctx.worldSize - OBSTACLE_PROBE_RADIUS_PX;

  if (!blockNormal && !outOfBounds) {
    return dir;
  }

  // Try progressively wider clear steering angles favoring the bot's consistent tangent side
  // so bots glide smoothly around circular pillars, cars, and L-barricades without oscillating.
  const baseAngle = Math.atan2(dir.y, dir.x);
  const candidateOffsets = [
    tangentSign * 0.65,  // ~37 deg
    tangentSign * 1.15,  // ~66 deg
    tangentSign * 1.65,  // ~95 deg
    -tangentSign * 0.65,
    -tangentSign * 1.15,
    -tangentSign * 1.65,
    tangentSign * 2.15,  // ~123 deg
    -tangentSign * 2.15,
  ];

  for (const offset of candidateOffsets) {
    const a = baseAngle + offset;
    const cx = Math.cos(a);
    const cy = Math.sin(a);
    if (
      !isBlockedByObstacleOrWall(
        bot.x + cx * OBSTACLE_PROBE_DIST_PX,
        bot.y + cy * OBSTACLE_PROBE_DIST_PX,
        ctx.worldSize,
        ctx.obstacleGrid,
        obsScratch,
      )
    ) {
      return { x: cx, y: cy };
    }
  }

  // Fallback if boxed in tightly: push directly along the blocking surface normal
  if (blockNormal) {
    return normalize(blockNormal.nx, blockNormal.ny);
  }
  return { x: -dir.y * tangentSign, y: dir.x * tangentSign };
}

function findThreateningBulletDodge(
  bot: SimPlayer,
  pvpActive: boolean,
  tangentSign: 1 | -1,
  ctx: BotContext,
): { moveX: number; moveY: number } | null {
  if (bot.dashCooldownSec > 0 || bot.dashTimeRemainingSec > 0) {
    return null;
  }

  const bulletScratch = ctx.bulletScratch ?? defaultBulletScratch;
  const nearbyBullets = ctx.bulletGrid.queryCircle(
    bot.x,
    bot.y,
    BULLET_DODGE_SCAN_RADIUS_PX,
    bulletScratch,
  );

  let bestScore = Infinity;
  let bestDodge: { moveX: number; moveY: number } | null = null;
  const scanSq = BULLET_DODGE_SCAN_RADIUS_PX * BULLET_DODGE_SCAN_RADIUS_PX;
  const obsScratch = ctx.obstacleScratch ?? defaultObstacleScratch;

  for (const b of nearbyBullets) {
    const isHostile = b.faction !== 'player' || (pvpActive && b.ownerId !== bot.id);
    if (!isHostile) continue;

    const toBotX = bot.x - b.x;
    const toBotY = bot.y - b.y;
    const dSq = toBotX * toBotX + toBotY * toBotY;
    if (dSq > scanSq || dSq < 1e-6) continue;

    const bSpeed = Math.hypot(b.vx, b.vy);
    if (bSpeed < 1e-6) continue;

    const d = Math.sqrt(dSq);
    const bDirX = b.vx / bSpeed;
    const bDirY = b.vy / bSpeed;
    const dot = (bDirX * toBotX + bDirY * toBotY) / d;
    if (dot <= BULLET_DODGE_MIN_DOT) continue;

    const cross = bDirX * toBotY - bDirY * toBotX;
    const perpDist = Math.abs(cross);
    if (perpDist >= BULLET_DODGE_PERP_MISS_PX) continue;

    const timeToImpact = d / bSpeed;
    if (timeToImpact < bestScore) {
      bestScore = timeToImpact;
      const sideSign = Math.abs(cross) > 1 ? (cross >= 0 ? 1 : -1) : tangentSign;
      let dodgeX = -bDirY * sideSign;
      let dodgeY = bDirX * sideSign;

      if (
        isBlockedByObstacleOrWall(
          bot.x + dodgeX * OBSTACLE_PROBE_DIST_PX,
          bot.y + dodgeY * OBSTACLE_PROBE_DIST_PX,
          ctx.worldSize,
          ctx.obstacleGrid,
          obsScratch,
        )
      ) {
        dodgeX = -dodgeX;
        dodgeY = -dodgeY;
      }

      bestDodge = { moveX: dodgeX, moveY: dodgeY };
    }
  }

  return bestDodge;
}

export function computeBotInput(bot: SimPlayer, ctx: BotContext): SimPlayerInput {
  const idHash = hashBotId(bot.id);
  const tangentSign: 1 | -1 = (idHash & 1) === 0 ? 1 : -1;
  const pvpActive = ctx.mode === 'br' && ctx.graceRemainingSec <= 0;

  // Priority 4 scans (shared for combat, aiming, and kiting checks)
  const nearestZombie = ctx.zombieGrid.queryNearest(
    bot.x,
    bot.y,
    ZOMBIE_TARGET_RADIUS_PX,
    (z) => z.hp > 0,
  );
  const zDist = nearestZombie
    ? dist(bot.x, bot.y, nearestZombie.x, nearestZombie.y)
    : Infinity;

  const nearestRival = pvpActive
    ? ctx.playerGrid.queryNearest(
        bot.x,
        bot.y,
        RIVAL_SCAN_RADIUS_PX,
        (p) => p.id !== bot.id && p.lifeState === 'alive',
      )
    : null;
  const rDist = nearestRival
    ? dist(bot.x, bot.y, nearestRival.x, nearestRival.y)
    : Infinity;

  // Target selection & aiming
  let targetX = 0;
  let targetY = 0;
  let targetVx = 0;
  let targetVy = 0;
  let targetDist = Infinity;
  let hasTarget = false;

  if (
    nearestRival !== null &&
    rDist <= RIVAL_PREFER_RADIUS_PX &&
    zDist >= ZOMBIE_DANGER_CLOSE_PX
  ) {
    hasTarget = true;
    targetX = nearestRival.x;
    targetY = nearestRival.y;
    targetVx = nearestRival.vx;
    targetVy = nearestRival.vy;
    targetDist = rDist;
  } else if (nearestZombie !== null) {
    hasTarget = true;
    targetX = nearestZombie.x;
    targetY = nearestZombie.y;
    targetVx = nearestZombie.vx;
    targetVy = nearestZombie.vy;
    targetDist = zDist;
  } else if (nearestRival !== null) {
    hasTarget = true;
    targetX = nearestRival.x;
    targetY = nearestRival.y;
    targetVx = nearestRival.vx;
    targetVy = nearestRival.vy;
    targetDist = rDist;
  }

  const profile = getWeaponProfile(
    bot.weaponId,
    bot.weaponLevel,
    Boolean(bot.evolvedWeaponId),
  );

  let moveX = 0;
  let moveY = 0;
  let dashPressed = false;

  // Priority 1 — Storm Avoidance
  const storm = ctx.storm;
  let urgentStorm = false;
  if (storm) {
    const distCur = dist(bot.x, bot.y, storm.currentX, storm.currentY);
    const distNext = dist(bot.x, bot.y, storm.nextX, storm.nextY);
    const outsideCurrent = distCur > storm.currentRadius;
    const nearEdge = distCur > Math.max(0, storm.currentRadius - STORM_EDGE_MARGIN_PX);
    const outsideNextWhileShrinking = storm.shrinking && distNext > storm.nextRadius;

    if (outsideCurrent || nearEdge || outsideNextWhileShrinking) {
      urgentStorm = true;
      const inward =
        distNext > 1e-3
          ? normalize(storm.nextX - bot.x, storm.nextY - bot.y)
          : normalize(storm.currentX - bot.x, storm.currentY - bot.y);
      moveX = inward.x;
      moveY = inward.y;

      if (nearestZombie !== null && zDist < ZOMBIE_DANGER_CLOSE_PX && !outsideCurrent) {
        const away = normalize(bot.x - nearestZombie.x, bot.y - nearestZombie.y);
        const blended = normalize(inward.x + away.x * 0.35, inward.y + away.y * 0.35);
        moveX = blended.x;
        moveY = blended.y;
      }
    }
  }

  // Priority 2 — Bullet-Dodge Dash
  const bulletDodge = findThreateningBulletDodge(bot, pvpActive, tangentSign, ctx);
  if (bulletDodge !== null) {
    dashPressed = true;
    moveX = bulletDodge.moveX;
    moveY = bulletDodge.moveY;
  } else if (!urgentStorm) {
    // Priority 3 — Pickups, Supply Drops & XP Gems
    const needsMedkit = bot.hp < bot.maxHp * MEDKIT_HP_THRESHOLD;
    const medkit = needsMedkit
      ? ctx.pickupGrid.queryNearest(
          bot.x,
          bot.y,
          MEDKIT_SEEK_RADIUS_PX,
          (p) => p.kind === 'medkit' && isInsideSafeZone(p.x, p.y, storm),
        )
      : null;

    if (medkit !== null) {
      const toMedkit = normalize(medkit.x - bot.x, medkit.y - bot.y);
      if (nearestZombie !== null && zDist < 120) {
        const away = normalize(bot.x - nearestZombie.x, bot.y - nearestZombie.y);
        const blended = normalize(toMedkit.x + away.x * 0.45, toMedkit.y + away.y * 0.45);
        moveX = blended.x;
        moveY = blended.y;
      } else {
        moveX = toMedkit.x;
        moveY = toMedkit.y;
      }
    } else if (nearestZombie !== null && zDist < ZOMBIE_KITE_RADIUS_PX) {
      // Priority 4 Kiting: melee swarm avoidance
      const away =
        zDist > 1e-3
          ? normalize(bot.x - nearestZombie.x, bot.y - nearestZombie.y)
          : { x: tangentSign, y: 0 };
      const strafeX = -away.y * tangentSign;
      const strafeY = away.x * tangentSign;
      const blended = normalize(away.x + strafeX * 0.35, away.y + strafeY * 0.35);
      moveX = blended.x;
      moveY = blended.y;
    } else {
      const upgradeOrb = ctx.pickupGrid.queryNearest(
        bot.x,
        bot.y,
        UPGRADE_ORB_SEEK_RADIUS_PX,
        (p) => p.kind === 'upgrade_orb' && isInsideSafeZone(p.x, p.y, storm),
      );

      let bestDrop: SimSupplyDrop | null = null;
      let bestDropDistSq = SUPPLY_DROP_SEEK_RADIUS_PX * SUPPLY_DROP_SEEK_RADIUS_PX;
      for (const drop of ctx.supplyDrops) {
        if (drop.state !== 'landed' || drop.contested) continue;
        if (!isInsideSafeZone(drop.x, drop.y, storm)) continue;
        const dSq = distSq(bot.x, bot.y, drop.x, drop.y);
        if (dSq <= bestDropDistSq) {
          bestDropDistSq = dSq;
          bestDrop = drop;
        }
      }

      if (upgradeOrb !== null) {
        const toOrb = normalize(upgradeOrb.x - bot.x, upgradeOrb.y - bot.y);
        moveX = toOrb.x;
        moveY = toOrb.y;
      } else if (bestDrop !== null) {
        const dropDist = Math.sqrt(bestDropDistSq);
        if (dropDist > 24) {
          const toDrop = normalize(bestDrop.x - bot.x, bestDrop.y - bot.y);
          moveX = toDrop.x;
          moveY = toDrop.y;
        }
      } else {
        const xpOrb = ctx.xpOrbGrid.queryNearest(
          bot.x,
          bot.y,
          XP_ORB_SEEK_RADIUS_PX,
          (o) => isInsideSafeZone(o.x, o.y, storm),
        );
        if (xpOrb !== null) {
          const toXp = normalize(xpOrb.x - bot.x, xpOrb.y - bot.y);
          moveX = toXp.x;
          moveY = toXp.y;
        } else if (hasTarget) {
          const idealRange = clamp(profile.range * 0.55, 170, 360);
          const toTarget = normalize(targetX - bot.x, targetY - bot.y);
          const strafeX = -toTarget.y * tangentSign;
          const strafeY = toTarget.x * tangentSign;

          if (targetDist > idealRange + 40) {
            const blended = normalize(
              toTarget.x + strafeX * 0.35,
              toTarget.y + strafeY * 0.35,
            );
            moveX = blended.x;
            moveY = blended.y;
          } else if (targetDist < idealRange - 40) {
            const blended = normalize(
              -toTarget.x + strafeX * 0.5,
              -toTarget.y + strafeY * 0.5,
            );
            moveX = blended.x;
            moveY = blended.y;
          } else {
            moveX = strafeX;
            moveY = strafeY;
          }
        } else {
          // Roam steadily toward safe zone center / arena center
          const anchorX = storm ? storm.nextX : ctx.worldSize * 0.5;
          const anchorY = storm ? storm.nextY : ctx.worldSize * 0.5;
          const anchorDist = dist(bot.x, bot.y, anchorX, anchorY);
          if (anchorDist > 160) {
            const toAnchor = normalize(anchorX - bot.x, anchorY - bot.y);
            const strafeX = -toAnchor.y * tangentSign;
            const strafeY = toAnchor.x * tangentSign;
            const blended = normalize(
              toAnchor.x * 0.85 + strafeX * 0.3,
              toAnchor.y * 0.85 + strafeY * 0.3,
            );
            moveX = blended.x;
            moveY = blended.y;
          }
        }
      }
    }
  }

  // Obstacle avoidance & wall-slide tangent blending
  if (moveX !== 0 || moveY !== 0) {
    const steered = applyObstacleAvoidance(bot, moveX, moveY, tangentSign, ctx);
    moveX = steered.x;
    moveY = steered.y;
  }

  // Aim & fire decision
  let aimAngle = bot.aimAngle;
  let firing = false;
  if (hasTarget) {
    const travelSec = Math.min(
      0.35,
      targetDist / Math.max(1, profile.projectileSpeed),
    );
    const leadX = targetX + targetVx * travelSec * 0.65;
    const leadY = targetY + targetVy * travelSec * 0.65;
    const jitter =
      Math.sin(ctx.tick * 0.25 + (idHash % 97)) * 0.02 +
      (ctx.prng.next() - 0.5) * 0.03;
    aimAngle = Math.atan2(leadY - bot.y, leadX - bot.x) + jitter;
    firing = targetDist <= profile.range;
  } else if (moveX !== 0 || moveY !== 0) {
    aimAngle = Math.atan2(moveY, moveX);
  }

  return {
    seq: ctx.tick,
    moveX,
    moveY,
    aimAngle,
    firing,
    dashPressed,
  };
}

function scoreUpgradeCard(card: UpgradeCard): number {
  if (card.id === 'weapon_evolution') return 100;
  if (card.id === 'weapon_tier') return 80;
  if (
    card.id === 'multishot' ||
    card.id === 'homing_guidance' ||
    card.id === 'explosive_rounds'
  ) {
    return 65;
  }
  if (card.category === 'sub_weapon') return 58;
  if (card.category === 'modifier') return 50;
  if (card.id === 'stim_pack' || card.id === 'nano_shield') return 45;
  if (card.category === 'survival') return 35;
  return 0;
}

export function chooseBotUpgradeIndex(choices: readonly UpgradeCard[]): 0 | 1 | 2 {
  let bestIdx: 0 | 1 | 2 = 0;
  let bestScore = -Infinity;
  const count = Math.min(3, choices.length);

  for (let i = 0; i < count; i++) {
    const card = choices[i];
    if (!card) continue;
    const score = scoreUpgradeCard(card);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i as 0 | 1 | 2;
    }
  }

  return bestIdx;
}
