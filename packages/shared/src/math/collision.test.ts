import { describe, expect, it } from 'vitest';
import { WORLD_SIZE } from '../constants.js';
import type { AABB, Circle, MapObstacle } from '../types.js';
import {
  aabbAabbIntersects,
  clamp,
  clampCircleToWorld,
  circleAabbIntersects,
  circleCircleIntersects,
  dist,
  distanceBetweenAabbs,
  distanceBetweenCircles,
  distanceCircleToAabb,
  distSq,
  normalize,
  obstacleGapDistance,
  resolveCircleAabb,
  resolveCircleCircle,
  resolveCircleObstacle,
} from './collision.js';

describe('collision math helpers', () => {
  it('computes clamp, distSq, dist, and normalize including zero vector', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-3, 0, 10)).toBe(0);
    expect(clamp(15, 0, 10)).toBe(10);

    expect(distSq(1, 2, 4, 6)).toBe(25);
    expect(dist(1, 2, 4, 6)).toBe(5);

    expect(normalize(0, 0)).toEqual({ x: 0, y: 0 });
    const unit = normalize(3, 4);
    expect(unit.x).toBeCloseTo(0.6);
    expect(unit.y).toBeCloseTo(0.8);
  });

  it('detects and resolves circle-circle collisions including exact center overlap', () => {
    const a: Circle = { x: 100, y: 100, r: 20 };
    const b: Circle = { x: 130, y: 100, r: 15 };
    const far: Circle = { x: 150, y: 100, r: 20 };
    const tangent: Circle = { x: 135, y: 100, r: 15 };

    expect(circleCircleIntersects(a, b)).toBe(true);
    expect(circleCircleIntersects(a, far)).toBe(false);
    expect(circleCircleIntersects(a, tangent)).toBe(false);
    expect(resolveCircleCircle(a, tangent)).toBeNull();

    const res = resolveCircleCircle(a, b);
    expect(res).not.toBeNull();
    expect(res!.nx).toBeCloseTo(-1);
    expect(res!.ny).toBeCloseTo(0);
    expect(res!.penetration).toBeCloseTo(5);
    expect(res!.x).toBeCloseTo(95);
    expect(res!.y).toBeCloseTo(100);
    expect(circleCircleIntersects({ x: res!.x, y: res!.y, r: a.r }, b)).toBe(false);

    // Exact center overlap resolves deterministically along (1, 0)
    const sameCenterA: Circle = { x: 200, y: 250, r: 12 };
    const sameCenterB: Circle = { x: 200, y: 250, r: 18 };
    const centerRes = resolveCircleCircle(sameCenterA, sameCenterB);
    expect(centerRes).toEqual({
      x: 230,
      y: 250,
      nx: 1,
      ny: 0,
      penetration: 30,
    });
  });

  it('detects and resolves circle-AABB edge and corner overlaps', () => {
    const box: AABB = { x: 100, y: 100, w: 80, h: 60 };

    // Left edge overlap
    const edgeCircle: Circle = { x: 92, y: 130, r: 12 };
    expect(circleAabbIntersects(edgeCircle, box)).toBe(true);
    const edgeRes = resolveCircleAabb(edgeCircle, box);
    expect(edgeRes).not.toBeNull();
    expect(edgeRes!.nx).toBeCloseTo(-1);
    expect(edgeRes!.ny).toBeCloseTo(0);
    expect(edgeRes!.penetration).toBeCloseTo(4);
    expect(edgeRes!.x).toBeCloseTo(88);
    expect(edgeRes!.y).toBeCloseTo(130);

    // Corner overlap at (180, 160) with offset (3, 4) -> dist 5, r=10 -> penetration 5
    const cornerCircle: Circle = { x: 183, y: 164, r: 10 };
    expect(circleAabbIntersects(cornerCircle, box)).toBe(true);
    const cornerRes = resolveCircleAabb(cornerCircle, box);
    expect(cornerRes).not.toBeNull();
    expect(cornerRes!.nx).toBeCloseTo(0.6);
    expect(cornerRes!.ny).toBeCloseTo(0.8);
    expect(cornerRes!.penetration).toBeCloseTo(5);
    expect(cornerRes!.x).toBeCloseTo(186);
    expect(cornerRes!.y).toBeCloseTo(168);

    // Tangent circle should not intersect or resolve
    const tangentCircle: Circle = { x: 90, y: 130, r: 10 };
    expect(circleAabbIntersects(tangentCircle, box)).toBe(false);
    expect(resolveCircleAabb(tangentCircle, box)).toBeNull();
  });

  it('resolves deep circle-inside-AABB overlap along shortest exit axis', () => {
    const box: AABB = { x: 100, y: 100, w: 100, h: 80 };

    // Closest to left edge (distLeft=12)
    const nearLeft = resolveCircleAabb({ x: 112, y: 140, r: 10 }, box);
    expect(nearLeft).toEqual({ x: 90, y: 140, nx: -1, ny: 0, penetration: 22 });

    // Closest to right edge (distRight=8)
    const nearRight = resolveCircleAabb({ x: 192, y: 140, r: 10 }, box);
    expect(nearRight).toEqual({ x: 210, y: 140, nx: 1, ny: 0, penetration: 18 });

    // Closest to top edge (distTop=5)
    const nearTop = resolveCircleAabb({ x: 150, y: 105, r: 10 }, box);
    expect(nearTop).toEqual({ x: 150, y: 90, nx: 0, ny: -1, penetration: 15 });

    // Closest to bottom edge (distBottom=6)
    const nearBottom = resolveCircleAabb({ x: 150, y: 174, r: 10 }, box);
    expect(nearBottom).toEqual({ x: 150, y: 190, nx: 0, ny: 1, penetration: 16 });
  });

  it('computes AABB intersection, Euclidean gap distances, and obstacle helpers', () => {
    const a: AABB = { x: 0, y: 0, w: 20, h: 20 };
    const b: AABB = { x: 10, y: 10, w: 20, h: 20 };
    const adjacent: AABB = { x: 20, y: 0, w: 20, h: 20 };
    const diagonal: AABB = { x: 23, y: 24, w: 10, h: 10 };

    expect(aabbAabbIntersects(a, b)).toBe(true);
    expect(aabbAabbIntersects(a, adjacent)).toBe(false);
    expect(distanceBetweenAabbs(a, b)).toBe(0);
    expect(distanceBetweenAabbs(a, adjacent)).toBe(0);
    expect(distanceBetweenAabbs(a, diagonal)).toBeCloseTo(5);

    expect(distanceBetweenCircles({ x: 0, y: 0, r: 10 }, { x: 25, y: 0, r: 5 })).toBeCloseTo(10);
    expect(distanceBetweenCircles({ x: 0, y: 0, r: 10 }, { x: 12, y: 0, r: 5 })).toBe(0);

    expect(distanceCircleToAabb({ x: 30, y: 10, r: 4 }, a)).toBeCloseTo(6);
    expect(distanceCircleToAabb({ x: 10, y: 10, r: 4 }, a)).toBe(0);

    const pillar: MapObstacle = { id: 1, kind: 'pillar', shape: 'circle', x: 50, y: 50, r: 20 };
    const car: MapObstacle = { id: 2, kind: 'car', shape: 'rect', x: 100, y: 50, w: 60, h: 30 };
    const crate: MapObstacle = { id: 3, kind: 'barricade', shape: 'rect', x: 100, y: 110, w: 40, h: 20 };

    expect(obstacleGapDistance(pillar, car)).toBeCloseTo(30);
    expect(obstacleGapDistance(car, pillar)).toBeCloseTo(30);
    expect(obstacleGapDistance(car, crate)).toBeCloseTo(30);

    const hitPillar = resolveCircleObstacle({ x: 75, y: 50, r: 10 }, pillar);
    expect(hitPillar).not.toBeNull();
    expect(hitPillar!.x).toBeCloseTo(80);

    const hitCar = resolveCircleObstacle({ x: 95, y: 65, r: 10 }, car);
    expect(hitCar).not.toBeNull();
    expect(hitCar!.x).toBeCloseTo(90);
  });

  it('clamps circles to world bounds', () => {
    expect(clampCircleToWorld({ x: -10, y: 50, r: 12 })).toEqual({ x: 12, y: 50 });
    expect(clampCircleToWorld({ x: WORLD_SIZE + 20, y: WORLD_SIZE - 5, r: 12 })).toEqual({
      x: WORLD_SIZE - 12,
      y: WORLD_SIZE - 12,
    });
    expect(clampCircleToWorld({ x: 150, y: 150, r: 20 }, 500)).toEqual({ x: 150, y: 150 });
  });
});
