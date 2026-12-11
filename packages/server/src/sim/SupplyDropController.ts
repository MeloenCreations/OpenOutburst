import {
  COLORS,
  SUPPLY_DROP_CAPTURE_RADIUS,
  SUPPLY_DROP_CAPTURE_SEC,
  WORLD_EDGE_PADDING,
  clamp,
  distSq,
  resolveCircleObstacle,
  type GameMode,
  type PlayerLifeState,
  type Prng,
  type SimEvent,
  type SpatialHashGrid,
} from '@openoutburst/shared';
import type { ObstacleSpatialItem } from './ZombieController.js';

export interface SimSupplyDrop {
  id: number;
  x: number;
  y: number;
  state: 'incoming' | 'landed' | 'claimed';
  countdownSec: number;
  captureProgress: number;
  capturingPlayerId?: string;
  contested: boolean;
  claimedAgeSec: number;
}

export interface SupplyDropPlayer {
  readonly id: string;
  readonly nickname: string;
  readonly x: number;
  readonly y: number;
  readonly lifeState: PlayerLifeState;
}

export interface SupplyDropCallbacks<TPlayer extends SupplyDropPlayer = SupplyDropPlayer> {
  emitEvent(event: SimEvent): void;
  onClaimed(drop: SimSupplyDrop, capturer: TPlayer): void;
}

const SUPPLY_DROP_EDGE_INSET = 120;
const SUPPLY_DROP_OBSTACLE_CLEARANCE = 44;
const SUPPLY_DROP_LANDING_EXPLOSION_RADIUS = 110;
const SUPPLY_DROP_CAPTURE_DECAY_PER_SEC = 0.2;
const SUPPLY_DROP_CLAIMED_LINGER_SEC = 2.0;

const obstacleQueryScratch: ObstacleSpatialItem[] = [];

function isLocationClear(
  x: number,
  y: number,
  obstacleGrid: SpatialHashGrid<ObstacleSpatialItem>,
): boolean {
  const hits = obstacleGrid.queryCircle(
    x,
    y,
    SUPPLY_DROP_OBSTACLE_CLEARANCE + 6,
    obstacleQueryScratch,
  );
  for (const item of hits) {
    if (
      resolveCircleObstacle(
        { x, y, r: SUPPLY_DROP_OBSTACLE_CLEARANCE },
        item.obstacle,
      ) !== null
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Picks an obstacle-clear drop position inside
 * `[WORLD_EDGE_PADDING + 120, worldSize - WORLD_EDGE_PADDING - 120]`.
 */
export function pickSupplyDropLocation(
  worldSize: number,
  obstacleGrid: SpatialHashGrid<ObstacleSpatialItem>,
  prng: Prng,
): { x: number; y: number } {
  const minBound = WORLD_EDGE_PADDING + SUPPLY_DROP_EDGE_INSET;
  const maxBound = worldSize - WORLD_EDGE_PADDING - SUPPLY_DROP_EDGE_INSET;
  if (minBound >= maxBound) {
    const center = worldSize * 0.5;
    return { x: center, y: center };
  }

  const span = maxBound - minBound;
  let fallbackX = clamp(worldSize * 0.5, minBound, maxBound);
  let fallbackY = clamp(worldSize * 0.5, minBound, maxBound);

  for (let attempt = 0; attempt < 32; attempt++) {
    const cx = minBound + prng.next() * span;
    const cy = minBound + prng.next() * span;
    if (attempt === 0) {
      fallbackX = cx;
      fallbackY = cy;
    }
    if (isLocationClear(cx, cy, obstacleGrid)) {
      return { x: cx, y: cy };
    }
  }

  const centerX = clamp(worldSize * 0.5, minBound, maxBound);
  const centerY = clamp(worldSize * 0.5, minBound, maxBound);
  if (isLocationClear(centerX, centerY, obstacleGrid)) {
    return { x: centerX, y: centerY };
  }

  return { x: fallbackX, y: fallbackY };
}

/**
 * Advances all active supply drops (telegraph countdown, landing blast, capture/contest,
 * and claimed cleanup) and removes claimed drops after 2.0s.
 */
export function stepSupplyDrops<TPlayer extends SupplyDropPlayer>(
  drops: SimSupplyDrop[],
  players: Iterable<TPlayer>,
  mode: GameMode,
  dt: number,
  callbacks: SupplyDropCallbacks<TPlayer>,
): void {
  if (drops.length === 0) {
    return;
  }

  const alivePlayers: TPlayer[] = [];
  for (const p of players) {
    if (p.lifeState === 'alive') {
      alivePlayers.push(p);
    }
  }

  const captureRadiusSq = SUPPLY_DROP_CAPTURE_RADIUS * SUPPLY_DROP_CAPTURE_RADIUS;
  const insidePlayers: TPlayer[] = [];

  for (let i = drops.length - 1; i >= 0; i--) {
    const drop = drops[i];
    if (!drop) continue;

    if (drop.state === 'incoming') {
      drop.countdownSec -= dt;
      if (drop.countdownSec <= 0) {
        drop.countdownSec = 0;
        drop.state = 'landed';
        const rx = Math.round(drop.x);
        const ry = Math.round(drop.y);
        callbacks.emitEvent({
          kind: 'supplyDrop',
          phase: 'landed',
          x: rx,
          y: ry,
        });
        callbacks.emitEvent({
          kind: 'explosion',
          x: rx,
          y: ry,
          radius: SUPPLY_DROP_LANDING_EXPLOSION_RADIUS,
          color: COLORS.playerAmber,
        });
      }
      continue;
    }

    if (drop.state === 'landed') {
      insidePlayers.length = 0;
      for (const player of alivePlayers) {
        if (distSq(drop.x, drop.y, player.x, player.y) <= captureRadiusSq) {
          insidePlayers.push(player);
        }
      }

      if (mode === 'br' && insidePlayers.length >= 2) {
        drop.contested = true;
        drop.capturingPlayerId = undefined;
        continue;
      }

      if (insidePlayers.length >= 1) {
        let capturer = insidePlayers[0]!;
        if (drop.capturingPlayerId !== undefined) {
          const existing = insidePlayers.find((p) => p.id === drop.capturingPlayerId);
          if (existing) {
            capturer = existing;
          }
        }

        drop.contested = false;
        drop.capturingPlayerId = capturer.id;
        drop.captureProgress = Math.min(
          1,
          drop.captureProgress + dt / SUPPLY_DROP_CAPTURE_SEC,
        );

        if (drop.captureProgress >= 1) {
          drop.captureProgress = 1;
          drop.state = 'claimed';
          drop.claimedAgeSec = 0;
          callbacks.emitEvent({
            kind: 'supplyDrop',
            phase: 'claimed',
            x: Math.round(drop.x),
            y: Math.round(drop.y),
            claimedBy: capturer.nickname,
          });
          callbacks.onClaimed(drop, capturer);
        }
      } else {
        drop.contested = false;
        drop.capturingPlayerId = undefined;
        drop.captureProgress = Math.max(
          0,
          drop.captureProgress - dt * SUPPLY_DROP_CAPTURE_DECAY_PER_SEC,
        );
      }
      continue;
    }

    // drop.state === 'claimed'
    drop.claimedAgeSec += dt;
    if (drop.claimedAgeSec >= SUPPLY_DROP_CLAIMED_LINGER_SEC) {
      drops.splice(i, 1);
    }
  }
}
