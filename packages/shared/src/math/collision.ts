import { WORLD_SIZE } from '../constants.js';
import type { AABB, Circle, MapObstacle, Vec2 } from '../types.js';

export interface CollisionResolution {
  /** Resolved center X coordinate for the moving circle. */
  x: number;
  /** Resolved center Y coordinate for the moving circle. */
  y: number;
  /** Unit push-out normal X component pointing away from the fixed collider. */
  nx: number;
  /** Unit push-out normal Y component pointing away from the fixed collider. */
  ny: number;
  /** Positive penetration depth along (nx, ny). */
  penetration: number;
}

/**
 * Clamps `value` to the inclusive range `[min, max]`.
 */
export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Returns the squared Euclidean distance between `(ax, ay)` and `(bx, by)`.
 */
export function distSq(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

/**
 * Returns the Euclidean distance between `(ax, ay)` and `(bx, by)`.
 */
export function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.sqrt(distSq(ax, ay, bx, by));
}

/**
 * Returns the unit vector in the direction of `(x, y)`, or `{ x: 0, y: 0 }` for a zero-length vector.
 */
export function normalize(x: number, y: number): Vec2 {
  const lenSq = x * x + y * y;
  if (lenSq === 0) {
    return { x: 0, y: 0 };
  }
  const invLen = 1 / Math.sqrt(lenSq);
  return { x: x * invLen, y: y * invLen };
}

/**
 * Returns `true` when two circles have positive overlap (`distance < a.r + b.r`).
 */
export function circleCircleIntersects(a: Circle, b: Circle): boolean {
  const rSum = a.r + b.r;
  if (rSum <= 0) return false;
  return distSq(a.x, a.y, b.x, b.y) < rSum * rSum;
}

/**
 * Resolves overlap between a `moving` circle and a `fixed` circle.
 * Returns `null` when the circles do not strictly overlap (`penetration <= 0`).
 * Exact center overlap resolves deterministically along `(1, 0)`.
 */
export function resolveCircleCircle(moving: Circle, fixed: Circle): CollisionResolution | null {
  const rSum = moving.r + fixed.r;
  if (rSum <= 0) return null;

  const dx = moving.x - fixed.x;
  const dy = moving.y - fixed.y;
  const dSq = dx * dx + dy * dy;
  if (dSq >= rSum * rSum) return null;

  if (dSq === 0) {
    return {
      x: moving.x + rSum,
      y: moving.y,
      nx: 1,
      ny: 0,
      penetration: rSum,
    };
  }

  const d = Math.sqrt(dSq);
  const nx = dx / d;
  const ny = dy / d;
  const penetration = rSum - d;

  return {
    x: moving.x + nx * penetration,
    y: moving.y + ny * penetration,
    nx,
    ny,
    penetration,
  };
}

/**
 * Returns `true` when circle `c` strictly overlaps axis-aligned bounding box `box`.
 */
export function circleAabbIntersects(c: Circle, box: AABB): boolean {
  if (c.r <= 0 || box.w < 0 || box.h < 0) return false;
  const closestX = clamp(c.x, box.x, box.x + box.w);
  const closestY = clamp(c.y, box.y, box.y + box.h);
  return distSq(c.x, c.y, closestX, closestY) < c.r * c.r;
}

/**
 * Resolves overlap between a circle `c` and an axis-aligned bounding box `box`.
 * Handles both standard edge/corner overlaps and deep overlaps where the circle center
 * lies inside or on the boundary of `box` (pushing out along the shortest axis).
 * Returns `null` when there is no positive overlap.
 */
export function resolveCircleAabb(c: Circle, box: AABB): CollisionResolution | null {
  if (c.r <= 0 || box.w < 0 || box.h < 0) return null;

  const minX = box.x;
  const maxX = box.x + box.w;
  const minY = box.y;
  const maxY = box.y + box.h;

  const closestX = clamp(c.x, minX, maxX);
  const closestY = clamp(c.y, minY, maxY);

  const dx = c.x - closestX;
  const dy = c.y - closestY;
  const dSq = dx * dx + dy * dy;

  if (dSq >= c.r * c.r) return null;

  if (dSq > 0) {
    const d = Math.sqrt(dSq);
    const nx = dx / d;
    const ny = dy / d;
    const penetration = c.r - d;

    return {
      x: c.x + nx * penetration,
      y: c.y + ny * penetration,
      nx,
      ny,
      penetration,
    };
  }

  // Deep overlap: circle center is inside or on an edge of the AABB.
  const distLeft = c.x - minX;
  const distRight = maxX - c.x;
  const distTop = c.y - minY;
  const distBottom = maxY - c.y;

  let minDist = distLeft;
  let nx = -1;
  let ny = 0;

  if (distRight < minDist) {
    minDist = distRight;
    nx = 1;
    ny = 0;
  }
  if (distTop < minDist) {
    minDist = distTop;
    nx = 0;
    ny = -1;
  }
  if (distBottom < minDist) {
    minDist = distBottom;
    nx = 0;
    ny = 1;
  }

  const penetration = minDist + c.r;
  return {
    x: c.x + nx * penetration,
    y: c.y + ny * penetration,
    nx,
    ny,
    penetration,
  };
}

/**
 * Returns `true` when two axis-aligned bounding boxes have positive-area overlap.
 */
export function aabbAabbIntersects(a: AABB, b: AABB): boolean {
  if (a.w <= 0 || a.h <= 0 || b.w <= 0 || b.h <= 0) return false;
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

/**
 * Returns the non-negative Euclidean gap distance between two AABBs (`0` if touching or overlapping).
 */
export function distanceBetweenAabbs(a: AABB, b: AABB): number {
  const dx = Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w));
  const dy = Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h));
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Returns the non-negative Euclidean gap distance between circle `c`'s perimeter
 * and `box` (`0` if touching or overlapping).
 */
export function distanceCircleToAabb(c: Circle, box: AABB): number {
  const closestX = clamp(c.x, box.x, box.x + box.w);
  const closestY = clamp(c.y, box.y, box.y + box.h);
  const centerToBoxDist = Math.sqrt(distSq(c.x, c.y, closestX, closestY));
  return Math.max(0, centerToBoxDist - c.r);
}

/**
 * Returns the non-negative Euclidean gap distance between two circles' perimeters
 * (`0` if touching or overlapping).
 */
export function distanceBetweenCircles(a: Circle, b: Circle): number {
  return Math.max(0, dist(a.x, a.y, b.x, b.y) - a.r - b.r);
}

/**
 * Returns the exact non-negative Euclidean gap distance between any two map obstacles
 * (circle-circle, circle-rect, or rect-rect), returning `0` if touching or overlapping.
 */
export function obstacleGapDistance(a: MapObstacle, b: MapObstacle): number {
  if (a.shape === 'circle') {
    if (b.shape === 'circle') {
      return distanceBetweenCircles(a, b);
    }
    return distanceCircleToAabb(a, b);
  }
  if (b.shape === 'circle') {
    return distanceCircleToAabb(b, a);
  }
  return distanceBetweenAabbs(a, b);
}

/**
 * Resolves overlap between circle `c` and a map obstacle (circle or rect).
 */
export function resolveCircleObstacle(c: Circle, obstacle: MapObstacle): CollisionResolution | null {
  if (obstacle.shape === 'circle') {
    return resolveCircleCircle(c, obstacle);
  }
  return resolveCircleAabb(c, obstacle);
}

/**
 * Clamps circle `c`'s center coordinates so the circle remains inside `[0, worldSize] × [0, worldSize]`.
 */
export function clampCircleToWorld(c: Circle, worldSize: number = WORLD_SIZE): Vec2 {
  const min = c.r;
  const max = worldSize - c.r;
  if (min > max) {
    const center = worldSize * 0.5;
    return { x: center, y: center };
  }
  return {
    x: clamp(c.x, min, max),
    y: clamp(c.y, min, max),
  };
}
