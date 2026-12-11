import { SPATIAL_CELL_SIZE } from '../constants.js';
import type { AABB } from '../types.js';

export interface SpatialItem {
  readonly id: number | string;
  x: number;
  y: number;
  radius: number;
}

interface GridEntry<T extends SpatialItem> {
  item: T;
  minCx: number;
  maxCx: number;
  minCy: number;
  maxCy: number;
  stamp: number;
}

const CELL_COORD_OFFSET = 0x800000;
const CELL_COORD_STRIDE = 0x1000000;

/**
 * 2D uniform spatial hash grid for fast broad-phase circle, AABB, and nearest-neighbor queries.
 * Uses integer-packed cell keys and stamp-based deduplication to avoid per-query allocations.
 */
export class SpatialHashGrid<T extends SpatialItem> {
  public readonly cellSize: number;
  private readonly invCellSize: number;
  private readonly cells = new Map<number, Set<GridEntry<T>>>();
  private readonly entries = new Map<number | string, GridEntry<T>>();
  private queryStamp = 0;

  constructor(cellSize: number = SPATIAL_CELL_SIZE) {
    if (!Number.isFinite(cellSize) || cellSize <= 0) {
      throw new RangeError(`SpatialHashGrid cellSize must be a positive finite number, got ${cellSize}`);
    }
    this.cellSize = cellSize;
    this.invCellSize = 1 / cellSize;
  }

  public get size(): number {
    return this.entries.size;
  }

  /**
   * Inserts an item into all cells overlapped by its bounding box `[x - r, x + r] × [y - r, y + r]`.
   * If an item with the same `id` already exists in the grid, updates it cleanly.
   */
  public insert(item: T): void {
    const existing = this.entries.get(item.id);
    if (existing !== undefined) {
      this.updateEntry(existing, item);
      return;
    }

    const r = Math.max(0, item.radius);
    const minCx = Math.floor((item.x - r) * this.invCellSize);
    const maxCx = Math.floor((item.x + r) * this.invCellSize);
    const minCy = Math.floor((item.y - r) * this.invCellSize);
    const maxCy = Math.floor((item.y + r) * this.invCellSize);

    const entry: GridEntry<T> = {
      item,
      minCx,
      maxCx,
      minCy,
      maxCy,
      stamp: 0,
    };

    this.entries.set(item.id, entry);
    this.addEntryToCells(entry);
  }

  /**
   * Removes an item from its tracked cells in O(cells overlapped).
   * Returns `true` if the item was present and removed, `false` otherwise.
   */
  public remove(item: T): boolean {
    const entry = this.entries.get(item.id);
    if (entry === undefined) {
      return false;
    }

    this.removeEntryFromCells(entry);
    this.entries.delete(item.id);
    return true;
  }

  /**
   * Updates an item's cell placement after its coordinates or radius changed.
   * Fast path: does nothing if its overlapped cell bounds are unchanged.
   * If the item is not yet in the grid, inserts it.
   */
  public update(item: T): void {
    const existing = this.entries.get(item.id);
    if (existing === undefined) {
      this.insert(item);
      return;
    }
    this.updateEntry(existing, item);
  }

  /**
   * Removes all items and cells from the grid.
   */
  public clear(): void {
    this.cells.clear();
    this.entries.clear();
  }

  /**
   * Returns unique items whose circle intersects the query circle `(x, y, radius)` (inclusive boundary).
   * Pass a reusable `out` array to avoid allocations in hot loops.
   */
  public queryCircle(x: number, y: number, radius: number, out?: T[]): T[] {
    const result = out ?? [];
    result.length = 0;

    if (radius < 0 || this.entries.size === 0) {
      return result;
    }

    const stamp = this.nextStamp();
    const minCx = Math.floor((x - radius) * this.invCellSize);
    const maxCx = Math.floor((x + radius) * this.invCellSize);
    const minCy = Math.floor((y - radius) * this.invCellSize);
    const maxCy = Math.floor((y + radius) * this.invCellSize);

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const cell = this.cells.get(this.cellKey(cx, cy));
        if (cell === undefined) continue;

        for (const entry of cell) {
          if (entry.stamp === stamp) continue;
          entry.stamp = stamp;

          const item = entry.item;
          const rSum = radius + Math.max(0, item.radius);
          const dx = item.x - x;
          const dy = item.y - y;
          if (dx * dx + dy * dy <= rSum * rSum) {
            result.push(item);
          }
        }
      }
    }

    return result;
  }

  /**
   * Returns unique items whose bounding box `[x - r, x + r] × [y - r, y + r]`
   * intersects `box` (inclusive boundary). Pass a reusable `out` array to avoid allocations.
   */
  public queryAabb(box: AABB, out?: T[]): T[] {
    const result = out ?? [];
    result.length = 0;

    if (box.w < 0 || box.h < 0 || this.entries.size === 0) {
      return result;
    }

    const boxMaxX = box.x + box.w;
    const boxMaxY = box.y + box.h;
    const stamp = this.nextStamp();

    const minCx = Math.floor(box.x * this.invCellSize);
    const maxCx = Math.floor(boxMaxX * this.invCellSize);
    const minCy = Math.floor(box.y * this.invCellSize);
    const maxCy = Math.floor(boxMaxY * this.invCellSize);

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const cell = this.cells.get(this.cellKey(cx, cy));
        if (cell === undefined) continue;

        for (const entry of cell) {
          if (entry.stamp === stamp) continue;
          entry.stamp = stamp;

          const item = entry.item;
          const r = Math.max(0, item.radius);
          if (
            item.x + r >= box.x &&
            item.x - r <= boxMaxX &&
            item.y + r >= box.y &&
            item.y - r <= boxMaxY
          ) {
            result.push(item);
          }
        }
      }
    }

    return result;
  }

  /**
   * Finds the nearest item whose center is within `maxRadius` of `(x, y)` (inclusive),
   * optionally filtered by `predicate`. Returns `null` if no matching item is in range.
   */
  public queryNearest(
    x: number,
    y: number,
    maxRadius: number,
    predicate?: (item: T) => boolean,
  ): T | null {
    if (maxRadius < 0 || this.entries.size === 0) {
      return null;
    }

    const stamp = this.nextStamp();
    const minCx = Math.floor((x - maxRadius) * this.invCellSize);
    const maxCx = Math.floor((x + maxRadius) * this.invCellSize);
    const minCy = Math.floor((y - maxRadius) * this.invCellSize);
    const maxCy = Math.floor((y + maxRadius) * this.invCellSize);

    let bestItem: T | null = null;
    let bestDistSq = maxRadius * maxRadius;

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const cell = this.cells.get(this.cellKey(cx, cy));
        if (cell === undefined) continue;

        for (const entry of cell) {
          if (entry.stamp === stamp) continue;
          entry.stamp = stamp;

          const item = entry.item;
          const dx = item.x - x;
          const dy = item.y - y;
          const dSq = dx * dx + dy * dy;
          if (dSq > bestDistSq) continue;
          if (predicate !== undefined && !predicate(item)) continue;

          bestDistSq = dSq;
          bestItem = item;
        }
      }
    }

    return bestItem;
  }

  private updateEntry(entry: GridEntry<T>, item: T): void {
    const r = Math.max(0, item.radius);
    const minCx = Math.floor((item.x - r) * this.invCellSize);
    const maxCx = Math.floor((item.x + r) * this.invCellSize);
    const minCy = Math.floor((item.y - r) * this.invCellSize);
    const maxCy = Math.floor((item.y + r) * this.invCellSize);

    if (
      entry.item === item &&
      entry.minCx === minCx &&
      entry.maxCx === maxCx &&
      entry.minCy === minCy &&
      entry.maxCy === maxCy
    ) {
      return;
    }

    this.removeEntryFromCells(entry);
    entry.item = item;
    entry.minCx = minCx;
    entry.maxCx = maxCx;
    entry.minCy = minCy;
    entry.maxCy = maxCy;
    this.addEntryToCells(entry);
  }

  private addEntryToCells(entry: GridEntry<T>): void {
    for (let cx = entry.minCx; cx <= entry.maxCx; cx++) {
      for (let cy = entry.minCy; cy <= entry.maxCy; cy++) {
        const key = this.cellKey(cx, cy);
        let cell = this.cells.get(key);
        if (cell === undefined) {
          cell = new Set<GridEntry<T>>();
          this.cells.set(key, cell);
        }
        cell.add(entry);
      }
    }
  }

  private removeEntryFromCells(entry: GridEntry<T>): void {
    for (let cx = entry.minCx; cx <= entry.maxCx; cx++) {
      for (let cy = entry.minCy; cy <= entry.maxCy; cy++) {
        const key = this.cellKey(cx, cy);
        const cell = this.cells.get(key);
        if (cell === undefined) continue;
        cell.delete(entry);
        if (cell.size === 0) {
          this.cells.delete(key);
        }
      }
    }
  }

  private cellKey(cx: number, cy: number): number {
    return (cx + CELL_COORD_OFFSET) * CELL_COORD_STRIDE + (cy + CELL_COORD_OFFSET);
  }

  private nextStamp(): number {
    if (this.queryStamp >= Number.MAX_SAFE_INTEGER) {
      for (const entry of this.entries.values()) {
        entry.stamp = 0;
      }
      this.queryStamp = 0;
    }
    this.queryStamp += 1;
    return this.queryStamp;
  }
}
