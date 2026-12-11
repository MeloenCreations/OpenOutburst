import {
  BIO_SLUDGE_SPEED_MULTIPLIER,
  PLAYER_BASE_SPEED,
  PLAYER_DASH_COOLDOWN_SEC,
  PLAYER_DASH_DURATION_SEC,
  PLAYER_DASH_SPEED_MULTIPLIER,
  PLAYER_VISUAL_RADIUS,
  WORLD_SIZE,
} from '../constants.js';
import {
  clampCircleToWorld,
  distSq,
  normalize,
  resolveCircleObstacle,
} from '../math/collision.js';
import type { MapHazard, MapObstacle } from '../types.js';

export interface PlayerMoveState {
  x: number;
  y: number;
  dashTimeRemainingSec: number;
  dashCooldownSec: number;
  dashDirX: number;
  dashDirY: number;
  /** External slow multiplier (e.g. 0.75 from Cryo-Plasma, 1.0 = normal) */
  slowFactor: number;
  slowTimerSec: number;
  /** Multiplier from upgrades (default 1.0) */
  speedMultiplier?: number;
  /** Dash speed multiplier from Phase Thrusters (default 1.0) */
  dashDistanceMultiplier?: number;
  /** Dash cooldown max (default PLAYER_DASH_COOLDOWN_SEC) */
  dashMaxCooldownSec?: number;
}

export interface PlayerMoveInput {
  moveX: number;
  moveY: number;
  aimAngle: number;
  dashPressed: boolean;
}

export interface PlayerStepResult {
  startedDash: boolean;
  inToxicPuddle: boolean;
  inBioSludge: boolean;
}

/**
 * Shared deterministic player movement + i-frame dash + hazard slow + obstacle collision step.
 * Executed identically on both the authoritative 30Hz server and client-side prediction.
 */
export function stepPlayerMovement(
  state: PlayerMoveState,
  input: PlayerMoveInput,
  dt: number,
  obstacles: readonly MapObstacle[],
  hazards: readonly MapHazard[],
  worldSize: number = WORLD_SIZE,
): PlayerStepResult {
  const safeDt = Math.max(0, Math.min(0.1, dt));
  const moveDir = normalize(
    Number.isFinite(input.moveX) ? input.moveX : 0,
    Number.isFinite(input.moveY) ? input.moveY : 0,
  );

  // Tick slow debuff timer
  if (state.slowTimerSec > 0) {
    state.slowTimerSec = Math.max(0, state.slowTimerSec - safeDt);
    if (state.slowTimerSec === 0) {
      state.slowFactor = 1.0;
    }
  }

  // Tick dash cooldown
  if (state.dashCooldownSec > 0) {
    state.dashCooldownSec = Math.max(0, state.dashCooldownSec - safeDt);
  }

  let startedDash = false;
  const maxDashCd = state.dashMaxCooldownSec ?? PLAYER_DASH_COOLDOWN_SEC;

  // Trigger dash if requested and off cooldown
  if (input.dashPressed && state.dashCooldownSec <= 0 && state.dashTimeRemainingSec <= 0) {
    startedDash = true;
    state.dashTimeRemainingSec = PLAYER_DASH_DURATION_SEC;
    state.dashCooldownSec = maxDashCd;

    if (moveDir.x !== 0 || moveDir.y !== 0) {
      state.dashDirX = moveDir.x;
      state.dashDirY = moveDir.y;
    } else {
      const aim = Number.isFinite(input.aimAngle) ? input.aimAngle : 0;
      state.dashDirX = Math.cos(aim);
      state.dashDirY = Math.sin(aim);
    }
  }

  // Check ground hazard overlap at current position
  let inToxicPuddle = false;
  let inBioSludge = false;
  for (const hazard of hazards) {
    const r = hazard.r;
    if (distSq(state.x, state.y, hazard.x, hazard.y) <= r * r) {
      if (hazard.kind === 'toxic_puddle') {
        inToxicPuddle = true;
      } else if (hazard.kind === 'bio_sludge') {
        inBioSludge = true;
      }
    }
  }

  const baseSpeed = PLAYER_BASE_SPEED * (state.speedMultiplier ?? 1.0);
  const isDashing = state.dashTimeRemainingSec > 0;

  let vx = 0;
  let vy = 0;

  if (isDashing) {
    const dashSpeed =
      baseSpeed * PLAYER_DASH_SPEED_MULTIPLIER * (state.dashDistanceMultiplier ?? 1.0);
    vx = state.dashDirX * dashSpeed;
    vy = state.dashDirY * dashSpeed;
    state.dashTimeRemainingSec = Math.max(0, state.dashTimeRemainingSec - safeDt);
  } else {
    let speed = baseSpeed;
    if (inBioSludge) {
      speed *= BIO_SLUDGE_SPEED_MULTIPLIER;
    }
    if (state.slowTimerSec > 0 && state.slowFactor < 1) {
      speed *= state.slowFactor;
    }
    vx = moveDir.x * speed;
    vy = moveDir.y * speed;
  }

  state.x += vx * safeDt;
  state.y += vy * safeDt;

  // Resolve solid obstacle collisions (2 passes for crisp corner sliding)
  const collisionRadius = PLAYER_VISUAL_RADIUS;
  for (let pass = 0; pass < 2; pass++) {
    let collided = false;
    for (const obstacle of obstacles) {
      const res = resolveCircleObstacle(
        { x: state.x, y: state.y, r: collisionRadius },
        obstacle,
      );
      if (res !== null) {
        state.x = res.x;
        state.y = res.y;
        collided = true;
      }
    }
    if (!collided) {
      break;
    }
  }

  // Clamp strictly inside perimeter walls
  const clamped = clampCircleToWorld(
    { x: state.x, y: state.y, r: collisionRadius },
    worldSize,
  );
  state.x = clamped.x;
  state.y = clamped.y;

  // Re-evaluate hazards at final position for damage tick accuracy
  inToxicPuddle = false;
  inBioSludge = false;
  for (const hazard of hazards) {
    const r = hazard.r;
    if (distSq(state.x, state.y, hazard.x, hazard.y) <= r * r) {
      if (hazard.kind === 'toxic_puddle') {
        inToxicPuddle = true;
      } else if (hazard.kind === 'bio_sludge') {
        inBioSludge = true;
      }
    }
  }

  return {
    startedDash,
    inToxicPuddle,
    inBioSludge,
  };
}
