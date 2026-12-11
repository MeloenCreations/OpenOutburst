import {
  BR_SPAWN_COUNT,
  BR_SPAWN_RING_RADIUS,
  MIN_OBSTACLE_GAP,
  MIN_SPAWN_CLEARANCE,
  WORLD_EDGE_PADDING,
  WORLD_SIZE,
} from '../constants.js';
import type {
  CircleObstacle,
  GeneratedMap,
  HazardKind,
  MapHazard,
  MapObstacle,
  RectObstacle,
  Vec2,
} from '../types.js';
import { createPrng, type Prng } from './prng.js';

type StructureArchetype =
  | 'circle_pillar'
  | 'square_pillar'
  | 'car'
  | 'straight_barricade'
  | 'l_barricade';

const SECTOR_GRID_DIM = 4;
const MIN_HAZARD_SPAWN_CLEARANCE = 140;
const MIN_HAZARD_SEPARATION_GAP = 48;
const MIN_HAZARD_CENTER_OBSTACLE_GAP = 12;
const L_BARRICADE_THICKNESS = 28;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function shuffleInPlace<T>(items: T[], prng: Prng): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = prng.int(0, i);
    const a = items[i];
    const b = items[j];
    if (a !== undefined && b !== undefined) {
      items[i] = b;
      items[j] = a;
    }
  }
  return items;
}

/**
 * Signed Euclidean distance from a point to a rectangle's boundary.
 * Positive outside, zero on edge, negative inside.
 */
function pointToRectGap(px: number, py: number, rect: RectObstacle): number {
  const rx2 = rect.x + rect.w;
  const ry2 = rect.y + rect.h;
  if (px >= rect.x && px <= rx2 && py >= rect.y && py <= ry2) {
    return -Math.min(px - rect.x, rx2 - px, py - rect.y, ry2 - py);
  }
  const dx = Math.max(0, rect.x - px, px - rx2);
  const dy = Math.max(0, rect.y - py, py - ry2);
  return Math.hypot(dx, dy);
}

/**
 * Signed Euclidean distance from a point to an obstacle's boundary.
 */
function pointToObstacleGap(point: Vec2, obstacle: MapObstacle): number {
  if (obstacle.shape === 'circle') {
    return Math.hypot(point.x - obstacle.x, point.y - obstacle.y) - obstacle.r;
  }
  return pointToRectGap(point.x, point.y, obstacle);
}

function circleToRectGap(circle: CircleObstacle, rect: RectObstacle): number {
  return pointToRectGap(circle.x, circle.y, rect) - circle.r;
}

function rectToRectGap(a: RectObstacle, b: RectObstacle): number {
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

function obstacleGap(a: MapObstacle, b: MapObstacle): number {
  if (a.shape === 'circle' && b.shape === 'circle') {
    return Math.hypot(a.x - b.x, a.y - b.y) - (a.r + b.r);
  }
  if (a.shape === 'circle' && b.shape === 'rect') {
    return circleToRectGap(a, b);
  }
  if (a.shape === 'rect' && b.shape === 'circle') {
    return circleToRectGap(b, a);
  }
  return rectToRectGap(a as RectObstacle, b as RectObstacle);
}

function isObstacleWithinBounds(obstacle: MapObstacle, worldSize: number): boolean {
  const minBound = WORLD_EDGE_PADDING;
  const maxBound = worldSize - WORLD_EDGE_PADDING;

  if (obstacle.shape === 'circle') {
    return (
      obstacle.x - obstacle.r >= minBound &&
      obstacle.x + obstacle.r <= maxBound &&
      obstacle.y - obstacle.r >= minBound &&
      obstacle.y + obstacle.r <= maxBound
    );
  }

  return (
    obstacle.x >= minBound &&
    obstacle.x + obstacle.w <= maxBound &&
    obstacle.y >= minBound &&
    obstacle.y + obstacle.h <= maxBound
  );
}

function isClearOfSpawns(obstacle: MapObstacle, spawns: readonly Vec2[]): boolean {
  for (const spawn of spawns) {
    if (pointToObstacleGap(spawn, obstacle) < MIN_SPAWN_CLEARANCE) {
      return false;
    }
  }
  return true;
}

function canPlaceStructure(
  candidates: readonly MapObstacle[],
  existingObstacles: readonly MapObstacle[],
  spawns: readonly Vec2[],
  worldSize: number,
): boolean {
  for (const candidate of candidates) {
    if (!isObstacleWithinBounds(candidate, worldSize)) {
      return false;
    }
    if (!isClearOfSpawns(candidate, spawns)) {
      return false;
    }
    for (const existing of existingObstacles) {
      if (
        candidate.groupId !== undefined &&
        existing.groupId !== undefined &&
        candidate.groupId === existing.groupId
      ) {
        continue;
      }
      if (obstacleGap(candidate, existing) < MIN_OBSTACLE_GAP) {
        return false;
      }
    }
  }
  return true;
}

interface SectorBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function getSectorBounds(sectorIndex: number, worldSize: number): SectorBounds {
  const usableMin = WORLD_EDGE_PADDING;
  const usableMax = worldSize - WORLD_EDGE_PADDING;
  const usableSpan = Math.max(1, usableMax - usableMin);
  const cellSize = usableSpan / SECTOR_GRID_DIM;
  const col = sectorIndex % SECTOR_GRID_DIM;
  const row = Math.floor(sectorIndex / SECTOR_GRID_DIM);

  return {
    minX: Math.round(usableMin + col * cellSize),
    maxX: Math.round(usableMin + (col + 1) * cellSize),
    minY: Math.round(usableMin + row * cellSize),
    maxY: Math.round(usableMin + (row + 1) * cellSize),
  };
}

function buildStructureCandidate(
  archetype: StructureArchetype,
  anchorX: number,
  anchorY: number,
  nextId: number,
  nextGroupId: number,
  prng: Prng,
): { obstacles: MapObstacle[]; usedGroupId: boolean } {
  switch (archetype) {
    case 'circle_pillar': {
      const r = prng.int(32, 52);
      const circle: CircleObstacle = {
        id: nextId,
        kind: 'pillar',
        shape: 'circle',
        x: anchorX,
        y: anchorY,
        r,
      };
      return { obstacles: [circle], usedGroupId: false };
    }
    case 'square_pillar': {
      const size = prng.int(64, 92);
      const rect: RectObstacle = {
        id: nextId,
        kind: 'pillar',
        shape: 'rect',
        x: Math.round(anchorX - size / 2),
        y: Math.round(anchorY - size / 2),
        w: size,
        h: size,
      };
      return { obstacles: [rect], usedGroupId: false };
    }
    case 'car': {
      const horizontal = prng.chance(0.5);
      const length = prng.int(124, 138);
      const width = prng.int(60, 68);
      const w = horizontal ? length : width;
      const h = horizontal ? width : length;
      const rect: RectObstacle = {
        id: nextId,
        kind: 'car',
        shape: 'rect',
        x: Math.round(anchorX - w / 2),
        y: Math.round(anchorY - h / 2),
        w,
        h,
      };
      return { obstacles: [rect], usedGroupId: false };
    }
    case 'straight_barricade': {
      const horizontal = prng.chance(0.5);
      const length = prng.int(135, 165);
      const thickness = prng.int(26, 30);
      const w = horizontal ? length : thickness;
      const h = horizontal ? thickness : length;
      const rect: RectObstacle = {
        id: nextId,
        kind: 'barricade',
        shape: 'rect',
        x: Math.round(anchorX - w / 2),
        y: Math.round(anchorY - h / 2),
        w,
        h,
      };
      return { obstacles: [rect], usedGroupId: false };
    }
    case 'l_barricade': {
      const t = L_BARRICADE_THICKNESS;
      const lenH = prng.int(110, 145);
      const lenV = prng.int(110, 145);
      const bx = Math.round(anchorX - lenH / 2);
      const by = Math.round(anchorY - lenV / 2);
      const orientation = prng.int(0, 3);

      let hArm: RectObstacle;
      let vArm: RectObstacle;

      if (orientation === 0) {
        // Top-left corner
        hArm = { id: nextId, kind: 'barricade', shape: 'rect', x: bx, y: by, w: lenH, h: t, groupId: nextGroupId };
        vArm = { id: nextId + 1, kind: 'barricade', shape: 'rect', x: bx, y: by + t, w: t, h: lenV - t, groupId: nextGroupId };
      } else if (orientation === 1) {
        // Top-right corner
        hArm = { id: nextId, kind: 'barricade', shape: 'rect', x: bx, y: by, w: lenH, h: t, groupId: nextGroupId };
        vArm = { id: nextId + 1, kind: 'barricade', shape: 'rect', x: bx + lenH - t, y: by + t, w: t, h: lenV - t, groupId: nextGroupId };
      } else if (orientation === 2) {
        // Bottom-left corner
        hArm = { id: nextId, kind: 'barricade', shape: 'rect', x: bx, y: by + lenV - t, w: lenH, h: t, groupId: nextGroupId };
        vArm = { id: nextId + 1, kind: 'barricade', shape: 'rect', x: bx, y: by, w: t, h: lenV - t, groupId: nextGroupId };
      } else {
        // Bottom-right corner
        hArm = { id: nextId, kind: 'barricade', shape: 'rect', x: bx, y: by + lenV - t, w: lenH, h: t, groupId: nextGroupId };
        vArm = { id: nextId + 1, kind: 'barricade', shape: 'rect', x: bx + lenH - t, y: by, w: t, h: lenV - t, groupId: nextGroupId };
      }

      return { obstacles: [hArm, vArm], usedGroupId: true };
    }
  }
}

function buildArchetypeDeck(targetCount: number, prng: Prng): StructureArchetype[] {
  const deck: StructureArchetype[] = [
    ...Array<StructureArchetype>(8).fill('l_barricade'),
    ...Array<StructureArchetype>(10).fill('straight_barricade'),
    ...Array<StructureArchetype>(10).fill('car'),
    ...Array<StructureArchetype>(8).fill('circle_pillar'),
    ...Array<StructureArchetype>(6).fill('square_pillar'),
  ];

  const pool: readonly StructureArchetype[] = [
    'circle_pillar',
    'square_pillar',
    'car',
    'straight_barricade',
    'l_barricade',
  ];

  while (deck.length < targetCount) {
    deck.push(prng.pick(pool));
  }

  return shuffleInPlace(deck.slice(0, targetCount), prng);
}

function buildSectorSchedule(count: number, prng: Prng): number[] {
  const totalSectors = SECTOR_GRID_DIM * SECTOR_GRID_DIM;
  const schedule: number[] = [];
  while (schedule.length < count) {
    const batch = Array.from({ length: totalSectors }, (_, idx) => idx);
    shuffleInPlace(batch, prng);
    schedule.push(...batch);
  }
  return schedule.slice(0, count);
}

function canPlaceHazard(
  candidate: MapHazard,
  existingHazards: readonly MapHazard[],
  obstacles: readonly MapObstacle[],
  spawns: readonly Vec2[],
  worldSize: number,
): boolean {
  const minBound = WORLD_EDGE_PADDING;
  const maxBound = worldSize - WORLD_EDGE_PADDING;

  if (
    candidate.x - candidate.r < minBound ||
    candidate.x + candidate.r > maxBound ||
    candidate.y - candidate.r < minBound ||
    candidate.y + candidate.r > maxBound
  ) {
    return false;
  }

  for (const spawn of spawns) {
    if (Math.hypot(candidate.x - spawn.x, candidate.y - spawn.y) - candidate.r < MIN_HAZARD_SPAWN_CLEARANCE) {
      return false;
    }
  }

  for (const obstacle of obstacles) {
    if (pointToObstacleGap({ x: candidate.x, y: candidate.y }, obstacle) < MIN_HAZARD_CENTER_OBSTACLE_GAP) {
      return false;
    }
  }

  for (const existing of existingHazards) {
    if (
      Math.hypot(candidate.x - existing.x, candidate.y - existing.y) <
      candidate.r + existing.r + MIN_HAZARD_SEPARATION_GAP
    ) {
      return false;
    }
  }

  return true;
}

/**
 * Generates a deterministic tactical arena from `seed` with strict clearance invariants.
 */
export function generateMap(seed: number, worldSize = WORLD_SIZE): GeneratedMap {
  const prng = createPrng(seed);
  const center = Math.round(worldSize / 2);
  const coopSpawnCenter: Vec2 = { x: center, y: center };

  const ringRadius = Math.min(BR_SPAWN_RING_RADIUS, worldSize * 0.39);
  const baseAngle = prng.range(0, Math.PI * 2);
  const brSpawns: Vec2[] = [];
  for (let i = 0; i < BR_SPAWN_COUNT; i++) {
    const angle = baseAngle + (i * Math.PI * 2) / BR_SPAWN_COUNT;
    brSpawns.push({
      x: Math.round(coopSpawnCenter.x + Math.cos(angle) * ringRadius),
      y: Math.round(coopSpawnCenter.y + Math.sin(angle) * ringRadius),
    });
  }

  const allSpawns: readonly Vec2[] = [coopSpawnCenter, ...brSpawns];
  const obstacles: MapObstacle[] = [];
  let nextObstacleId = 1;
  let nextGroupId = 1;

  const targetStructures = prng.int(42, 50);
  const archetypeDeck = buildArchetypeDeck(targetStructures, prng);
  const sectorSchedule = buildSectorSchedule(targetStructures, prng);

  const usableMin = WORLD_EDGE_PADDING;
  const usableMax = Math.max(usableMin + 1, worldSize - WORLD_EDGE_PADDING);

  const tryPlaceInBounds = (
    archetype: StructureArchetype,
    bounds: SectorBounds,
    attempts: number,
  ): boolean => {
    for (let attempt = 0; attempt < attempts; attempt++) {
      const ax = prng.int(bounds.minX, bounds.maxX);
      const ay = prng.int(bounds.minY, bounds.maxY);
      const { obstacles: candidates, usedGroupId } = buildStructureCandidate(
        archetype,
        ax,
        ay,
        nextObstacleId,
        nextGroupId,
        prng,
      );
      if (canPlaceStructure(candidates, obstacles, allSpawns, worldSize)) {
        obstacles.push(...candidates);
        nextObstacleId += candidates.length;
        if (usedGroupId) {
          nextGroupId += 1;
        }
        return true;
      }
    }
    return false;
  };

  const fullArenaBounds: SectorBounds = {
    minX: usableMin,
    maxX: usableMax,
    minY: usableMin,
    maxY: usableMax,
  };

  for (let i = 0; i < archetypeDeck.length; i++) {
    const archetype = archetypeDeck[i];
    const sectorIndex = sectorSchedule[i];
    if (archetype === undefined || sectorIndex === undefined) {
      continue;
    }

    const sectorBounds = getSectorBounds(sectorIndex, worldSize);
    let placed = tryPlaceInBounds(archetype, sectorBounds, 18);

    if (!placed) {
      placed = tryPlaceInBounds(archetype, fullArenaBounds, 24);
    }

    if (!placed && archetype !== 'circle_pillar') {
      const fallbackArchetype: StructureArchetype = prng.chance(0.5)
        ? 'circle_pillar'
        : 'square_pillar';
      placed = tryPlaceInBounds(fallbackArchetype, sectorBounds, 16);
      if (!placed) {
        tryPlaceInBounds(fallbackArchetype, fullArenaBounds, 20);
      }
    }
  }

  // Ground hazards (walkable)
  const hazards: MapHazard[] = [];
  const targetHazards = prng.int(16, 20);
  const toxicCount = Math.floor(targetHazards / 2);
  const hazardKinds: HazardKind[] = [
    ...Array<HazardKind>(toxicCount).fill('toxic_puddle'),
    ...Array<HazardKind>(targetHazards - toxicCount).fill('bio_sludge'),
  ];
  shuffleInPlace(hazardKinds, prng);
  const hazardSectors = buildSectorSchedule(targetHazards, prng);

  let nextHazardId = 1;
  for (let i = 0; i < hazardKinds.length; i++) {
    const kind = hazardKinds[i];
    const sectorIndex = hazardSectors[i];
    if (kind === undefined || sectorIndex === undefined) {
      continue;
    }

    const sectorBounds = getSectorBounds(sectorIndex, worldSize);
    let placedHazard = false;

    for (let attempt = 0; attempt < 24; attempt++) {
      const r = kind === 'toxic_puddle' ? prng.int(55, 95) : prng.int(75, 125);
      const minX = clamp(sectorBounds.minX, usableMin + r, usableMax - r);
      const maxX = clamp(sectorBounds.maxX, usableMin + r, usableMax - r);
      const minY = clamp(sectorBounds.minY, usableMin + r, usableMax - r);
      const maxY = clamp(sectorBounds.maxY, usableMin + r, usableMax - r);
      if (maxX < minX || maxY < minY) {
        continue;
      }

      const candidate: MapHazard = {
        id: nextHazardId,
        kind,
        x: prng.int(minX, maxX),
        y: prng.int(minY, maxY),
        r,
      };

      if (canPlaceHazard(candidate, hazards, obstacles, allSpawns, worldSize)) {
        hazards.push(candidate);
        nextHazardId += 1;
        placedHazard = true;
        break;
      }
    }

    if (!placedHazard) {
      for (let attempt = 0; attempt < 30; attempt++) {
        const r = kind === 'toxic_puddle' ? prng.int(55, 95) : prng.int(75, 125);
        if (usableMax - r < usableMin + r) {
          continue;
        }
        const candidate: MapHazard = {
          id: nextHazardId,
          kind,
          x: prng.int(usableMin + r, usableMax - r),
          y: prng.int(usableMin + r, usableMax - r),
          r,
        };
        if (canPlaceHazard(candidate, hazards, obstacles, allSpawns, worldSize)) {
          hazards.push(candidate);
          nextHazardId += 1;
          break;
        }
      }
    }
  }

  return {
    seed: Number.isFinite(seed) ? seed : 0,
    worldSize,
    obstacles,
    hazards,
    coopSpawnCenter,
    brSpawns,
  };
}
