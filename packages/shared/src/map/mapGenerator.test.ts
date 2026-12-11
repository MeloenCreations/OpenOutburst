import { describe, expect, it } from 'vitest';
import {
  BR_SPAWN_COUNT,
  BR_SPAWN_RING_RADIUS,
  MIN_OBSTACLE_GAP,
  MIN_SPAWN_CLEARANCE,
  WORLD_EDGE_PADDING,
  WORLD_SIZE,
} from '../constants.js';
import type { CircleObstacle, MapObstacle, RectObstacle, Vec2 } from '../types.js';
import { generateMap } from './mapGenerator.js';
import { createPrng } from './prng.js';

function testPointToRectGap(px: number, py: number, rect: RectObstacle): number {
  const rx2 = rect.x + rect.w;
  const ry2 = rect.y + rect.h;
  if (px >= rect.x && px <= rx2 && py >= rect.y && py <= ry2) {
    return -Math.min(px - rect.x, rx2 - px, py - rect.y, ry2 - py);
  }
  const dx = Math.max(0, rect.x - px, px - rx2);
  const dy = Math.max(0, rect.y - py, py - ry2);
  return Math.hypot(dx, dy);
}

function testPointToObstacleGap(point: Vec2, obstacle: MapObstacle): number {
  if (obstacle.shape === 'circle') {
    return Math.hypot(point.x - obstacle.x, point.y - obstacle.y) - obstacle.r;
  }
  return testPointToRectGap(point.x, point.y, obstacle);
}

function testCircleToRectGap(circle: CircleObstacle, rect: RectObstacle): number {
  return testPointToRectGap(circle.x, circle.y, rect) - circle.r;
}

function testRectToRectGap(a: RectObstacle, b: RectObstacle): number {
  const ax2 = a.x + a.w;
  const ay2 = a.y + a.h;
  const bx2 = b.x + b.w;
  const by2 = b.y + b.h;
  const gapX = Math.max(0, b.x - ax2, a.x - bx2);
  const gapY = Math.max(0, b.y - ay2, a.y - by2);
  if (gapX === 0 && gapY === 0) {
    const overlapX = Math.min(ax2 - b.x, bx2 - a.x);
    const overlapY = Math.min(ay2 - b.y, by2 - a.y);
    return overlapX > 0 && overlapY > 0 ? -Math.min(overlapX, overlapY) : 0;
  }
  return Math.hypot(gapX, gapY);
}

function testObstacleGap(a: MapObstacle, b: MapObstacle): number {
  if (a.shape === 'circle' && b.shape === 'circle') {
    return Math.hypot(a.x - b.x, a.y - b.y) - (a.r + b.r);
  }
  if (a.shape === 'circle' && b.shape === 'rect') {
    return testCircleToRectGap(a, b);
  }
  if (a.shape === 'rect' && b.shape === 'circle') {
    return testCircleToRectGap(b, a);
  }
  return testRectToRectGap(a as RectObstacle, b as RectObstacle);
}

function countStructures(obstacles: readonly MapObstacle[]): number {
  const seenGroups = new Set<number>();
  let count = 0;
  for (const obs of obstacles) {
    if (obs.groupId !== undefined) {
      if (!seenGroups.has(obs.groupId)) {
        seenGroups.add(obs.groupId);
        count += 1;
      }
    } else {
      count += 1;
    }
  }
  return count;
}

describe('createPrng', () => {
  it('produces identical deterministic streams for the same seed and normalizes via >>> 0', () => {
    const a = createPrng(42);
    const b = createPrng(42);
    for (let i = 0; i < 20; i++) {
      expect(a.next()).toBe(b.next());
    }

    const neg = createPrng(-1);
    const uintMax = createPrng(0xffffffff);
    for (let i = 0; i < 20; i++) {
      expect(neg.next()).toBe(uintMax.next());
    }

    const zeroA = createPrng(0);
    const zeroB = createPrng(0.9);
    for (let i = 0; i < 10; i++) {
      expect(zeroA.next()).toBe(zeroB.next());
    }
  });

  it('respects range, int, pick, and chance bounds', () => {
    const prng = createPrng(1337);
    for (let i = 0; i < 100; i++) {
      const r = prng.range(10, 20);
      expect(r).toBeGreaterThanOrEqual(10);
      expect(r).toBeLessThan(20);

      const n = prng.int(3, 7);
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(7);

      const picked = prng.pick(['a', 'b', 'c'] as const);
      expect(['a', 'b', 'c']).toContain(picked);
    }

    expect(prng.chance(0)).toBe(false);
    expect(prng.chance(1)).toBe(true);
  });
});

describe('generateMap', () => {
  it('is strictly deterministic for a given seed and distinct across different seeds', () => {
    const mapA = generateMap(42);
    const mapB = generateMap(42);
    const mapC = generateMap(43);

    expect(mapA).toEqual(mapB);
    expect(mapA.obstacles).not.toEqual(mapC.obstacles);
    expect(mapA.hazards).not.toEqual(mapC.hazards);
  });

  it('generates valid co-op center and 12 evenly spaced BR ring spawns', () => {
    const map = generateMap(2026);
    expect(map.worldSize).toBe(WORLD_SIZE);
    expect(map.coopSpawnCenter).toEqual({ x: WORLD_SIZE / 2, y: WORLD_SIZE / 2 });
    expect(map.brSpawns).toHaveLength(BR_SPAWN_COUNT);

    const expectedRadius = Math.min(BR_SPAWN_RING_RADIUS, WORLD_SIZE * 0.39);
    const angles = map.brSpawns.map((spawn) => {
      const dist = Math.hypot(
        spawn.x - map.coopSpawnCenter.x,
        spawn.y - map.coopSpawnCenter.y,
      );
      expect(Math.abs(dist - expectedRadius)).toBeLessThanOrEqual(2);
      return Math.atan2(
        spawn.y - map.coopSpawnCenter.y,
        spawn.x - map.coopSpawnCenter.x,
      );
    });

    const sortedAngles = [...angles].sort((a, b) => a - b);
    const expectedStep = (Math.PI * 2) / BR_SPAWN_COUNT;
    for (let i = 0; i < sortedAngles.length; i++) {
      const curr = sortedAngles[i]!;
      const next =
        i + 1 < sortedAngles.length
          ? sortedAngles[i + 1]!
          : sortedAngles[0]! + Math.PI * 2;
      expect(Math.abs(next - curr - expectedStep)).toBeLessThan(0.01);
    }
  });

  it('generates rich obstacle variety, L-shaped grouped barricades, and both hazard kinds', () => {
    const map = generateMap(123456);

    const circlePillars = map.obstacles.filter(
      (o) => o.kind === 'pillar' && o.shape === 'circle',
    );
    const squarePillars = map.obstacles.filter(
      (o) => o.kind === 'pillar' && o.shape === 'rect',
    );
    const cars = map.obstacles.filter((o) => o.kind === 'car');
    const straightBarricades = map.obstacles.filter(
      (o) => o.kind === 'barricade' && o.groupId === undefined,
    );
    const groupedBarricades = map.obstacles.filter(
      (o) => o.kind === 'barricade' && o.groupId !== undefined,
    );

    expect(circlePillars.length).toBeGreaterThanOrEqual(4);
    expect(squarePillars.length).toBeGreaterThanOrEqual(4);
    expect(cars.length).toBeGreaterThanOrEqual(6);
    expect(straightBarricades.length).toBeGreaterThanOrEqual(6);
    expect(groupedBarricades.length).toBeGreaterThanOrEqual(8);

    const groupMap = new Map<number, RectObstacle[]>();
    for (const obs of groupedBarricades) {
      if (obs.shape === 'rect' && obs.groupId !== undefined) {
        const list = groupMap.get(obs.groupId) ?? [];
        list.push(obs);
        groupMap.set(obs.groupId, list);
      }
    }
    expect(groupMap.size).toBeGreaterThanOrEqual(4);
    for (const arms of groupMap.values()) {
      expect(arms).toHaveLength(2);
      const [a, b] = arms;
      expect(a).toBeDefined();
      expect(b).toBeDefined();
      // The two L-arms should touch flush at their joint (gap === 0).
      expect(testRectToRectGap(a!, b!)).toBe(0);
    }

    const structureCount = countStructures(map.obstacles);
    expect(structureCount).toBeGreaterThanOrEqual(38);
    expect(structureCount).toBeLessThanOrEqual(55);

    const toxicPuddles = map.hazards.filter((h) => h.kind === 'toxic_puddle');
    const bioSludges = map.hazards.filter((h) => h.kind === 'bio_sludge');
    expect(map.hazards.length).toBeGreaterThanOrEqual(14);
    expect(map.hazards.length).toBeLessThanOrEqual(22);
    expect(toxicPuddles.length).toBeGreaterThanOrEqual(5);
    expect(bioSludges.length).toBeGreaterThanOrEqual(5);

    // Ensure all 4 quadrants have obstacles (no big empty dead zones)
    const mid = map.worldSize / 2;
    const quadrantCounts = [0, 0, 0, 0];
    for (const obs of map.obstacles) {
      const cx = obs.shape === 'circle' ? obs.x : obs.x + obs.w / 2;
      const cy = obs.shape === 'circle' ? obs.y : obs.y + obs.h / 2;
      const qIdx = (cx >= mid ? 1 : 0) + (cy >= mid ? 2 : 0);
      quadrantCounts[qIdx] = (quadrantCounts[qIdx] ?? 0) + 1;
    }
    for (const qCount of quadrantCounts) {
      expect(qCount).toBeGreaterThanOrEqual(6);
    }
  });

  const STRESS_SEEDS = [
    0,
    1,
    2,
    7,
    42,
    99,
    256,
    1337,
    9999,
    123456,
    987654,
    -1,
    -42,
    -999,
    -123456,
    0.5,
    3.14159,
    65535,
    1000003,
    7777777,
    99999999,
    0xdeadbeef,
    2 ** 31 - 1,
    2 ** 32 - 1,
    42424242,
  ];

  it.each(STRESS_SEEDS)(
    'enforces all spatial, clearance, gap, hazard, and quantization invariants for seed %s',
    (seed) => {
      const map = generateMap(seed);
      const minBound = WORLD_EDGE_PADDING;
      const maxBound = map.worldSize - WORLD_EDGE_PADDING;
      const allSpawns: readonly Vec2[] = [map.coopSpawnCenter, ...map.brSpawns];

      // Clean integer coordinates on spawns
      for (const spawn of allSpawns) {
        expect(Number.isInteger(spawn.x)).toBe(true);
        expect(Number.isInteger(spawn.y)).toBe(true);
      }

      // Structure count and hazard count sanity
      const structures = countStructures(map.obstacles);
      expect(structures).toBeGreaterThanOrEqual(38);
      expect(structures).toBeLessThanOrEqual(55);
      expect(map.hazards.length).toBeGreaterThanOrEqual(14);
      expect(map.hazards.length).toBeLessThanOrEqual(22);

      // 1. Obstacles strictly inside edge padding + quantized + clear of all spawns
      for (const obs of map.obstacles) {
        expect(Number.isInteger(obs.x)).toBe(true);
        expect(Number.isInteger(obs.y)).toBe(true);

        if (obs.shape === 'circle') {
          expect(Number.isInteger(obs.r)).toBe(true);
          expect(obs.x - obs.r).toBeGreaterThanOrEqual(minBound);
          expect(obs.x + obs.r).toBeLessThanOrEqual(maxBound);
          expect(obs.y - obs.r).toBeGreaterThanOrEqual(minBound);
          expect(obs.y + obs.r).toBeLessThanOrEqual(maxBound);
        } else {
          expect(Number.isInteger(obs.w)).toBe(true);
          expect(Number.isInteger(obs.h)).toBe(true);
          expect(obs.x).toBeGreaterThanOrEqual(minBound);
          expect(obs.x + obs.w).toBeLessThanOrEqual(maxBound);
          expect(obs.y).toBeGreaterThanOrEqual(minBound);
          expect(obs.y + obs.h).toBeLessThanOrEqual(maxBound);
        }

        for (const spawn of allSpawns) {
          expect(testPointToObstacleGap(spawn, obs)).toBeGreaterThanOrEqual(
            MIN_SPAWN_CLEARANCE,
          );
        }
      }

      // 2. Every pair of non-grouped obstacles has Euclidean gap >= MIN_OBSTACLE_GAP
      for (let i = 0; i < map.obstacles.length; i++) {
        const a = map.obstacles[i]!;
        for (let j = i + 1; j < map.obstacles.length; j++) {
          const b = map.obstacles[j]!;
          if (
            a.groupId !== undefined &&
            b.groupId !== undefined &&
            a.groupId === b.groupId
          ) {
            continue;
          }
          expect(testObstacleGap(a, b)).toBeGreaterThanOrEqual(MIN_OBSTACLE_GAP);
        }
      }

      // 3. Hazards inside bounds, quantized, clear of spawns, non-overlapping, centers outside obstacles
      for (let i = 0; i < map.hazards.length; i++) {
        const h = map.hazards[i]!;
        expect(Number.isInteger(h.x)).toBe(true);
        expect(Number.isInteger(h.y)).toBe(true);
        expect(Number.isInteger(h.r)).toBe(true);

        expect(h.x - h.r).toBeGreaterThanOrEqual(minBound);
        expect(h.x + h.r).toBeLessThanOrEqual(maxBound);
        expect(h.y - h.r).toBeGreaterThanOrEqual(minBound);
        expect(h.y + h.r).toBeLessThanOrEqual(maxBound);

        for (const spawn of allSpawns) {
          const edgeDist = Math.hypot(h.x - spawn.x, h.y - spawn.y) - h.r;
          expect(edgeDist).toBeGreaterThanOrEqual(140);
        }

        for (const obs of map.obstacles) {
          expect(testPointToObstacleGap({ x: h.x, y: h.y }, obs)).toBeGreaterThan(0);
        }

        for (let j = i + 1; j < map.hazards.length; j++) {
          const other = map.hazards[j]!;
          const centerDist = Math.hypot(h.x - other.x, h.y - other.y);
          expect(centerDist).toBeGreaterThan(h.r + other.r);
        }
      }
    },
  );
});
