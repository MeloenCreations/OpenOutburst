import { describe, expect, it } from 'vitest';
import { SpatialHashGrid, type SpatialItem } from './SpatialHashGrid.js';

interface TestEntity extends SpatialItem {
  tag: string;
}

describe('SpatialHashGrid', () => {
  it('validates cellSize and tracks size across insert/remove/clear', () => {
    expect(() => new SpatialHashGrid(0)).toThrow();
    expect(() => new SpatialHashGrid(-64)).toThrow();
    expect(() => new SpatialHashGrid(Number.NaN)).toThrow();

    const grid = new SpatialHashGrid<TestEntity>(128);
    const a: TestEntity = { id: 1, x: 50, y: 50, radius: 10, tag: 'enemy' };
    const b: TestEntity = { id: 2, x: 200, y: 200, radius: 15, tag: 'ally' };

    grid.insert(a);
    grid.insert(b);
    expect(grid.size).toBe(2);

    expect(grid.remove(a)).toBe(true);
    expect(grid.remove(a)).toBe(false);
    expect(grid.size).toBe(1);
    expect(grid.queryCircle(50, 50, 30)).toEqual([]);

    grid.clear();
    expect(grid.size).toBe(0);
    expect(grid.queryCircle(200, 200, 50)).toEqual([]);
  });

  it('deduplicates multi-cell spanning items in circle and AABB queries', () => {
    const grid = new SpatialHashGrid<TestEntity>(100);
    // Centered right at (100, 100) with radius 30 -> spans 4 cells (0,0), (1,0), (0,1), (1,1)
    const bigItem: TestEntity = { id: 'big', x: 100, y: 100, radius: 30, tag: 'boss' };
    const outside: TestEntity = { id: 'far', x: 350, y: 350, radius: 10, tag: 'mob' };

    grid.insert(bigItem);
    grid.insert(outside);

    const circleHits = grid.queryCircle(100, 100, 60);
    expect(circleHits).toHaveLength(1);
    expect(circleHits[0]).toBe(bigItem);

    const aabbHits = grid.queryAabb({ x: 50, y: 50, w: 100, h: 100 });
    expect(aabbHits).toHaveLength(1);
    expect(aabbHits[0]).toBe(bigItem);

    // Supports reusable out buffer without retaining stale results
    const out: TestEntity[] = [outside];
    const returned = grid.queryCircle(100, 100, 5, out);
    expect(returned).toBe(out);
    expect(out).toEqual([bigItem]);
  });

  it('updates positions both within the same cell and across cell boundaries', () => {
    const grid = new SpatialHashGrid<TestEntity>(128);
    const entity: TestEntity = { id: 42, x: 40, y: 40, radius: 10, tag: 'player' };
    grid.insert(entity);

    // Move within same cell (0, 0)
    entity.x = 60;
    entity.y = 60;
    grid.update(entity);
    expect(grid.queryCircle(60, 60, 15)).toEqual([entity]);

    // Move across cell boundaries into negative coordinates
    entity.x = -260;
    entity.y = 420;
    grid.update(entity);
    expect(grid.queryCircle(60, 60, 40)).toEqual([]);
    expect(grid.queryCircle(-260, 420, 15)).toEqual([entity]);
    expect(grid.queryAabb({ x: -275, y: 405, w: 30, h: 30 })).toEqual([entity]);
  });

  it('finds nearest matching item with predicate and respects maxRadius', () => {
    const grid = new SpatialHashGrid<TestEntity>(128);
    const nearAlly: TestEntity = { id: 1, x: 110, y: 100, radius: 10, tag: 'ally' };
    const midEnemy: TestEntity = { id: 2, x: 150, y: 100, radius: 10, tag: 'enemy' };
    const farEnemy: TestEntity = { id: 3, x: 260, y: 100, radius: 10, tag: 'enemy' };

    grid.insert(nearAlly);
    grid.insert(midEnemy);
    grid.insert(farEnemy);

    expect(grid.queryNearest(100, 100, 100)).toBe(nearAlly);
    expect(grid.queryNearest(100, 100, 100, (item) => item.tag === 'enemy')).toBe(midEnemy);
    expect(grid.queryNearest(100, 100, 40, (item) => item.tag === 'enemy')).toBeNull();
    expect(grid.queryNearest(100, 100, -5)).toBeNull();
  });

  it('handles 1,000 items accurately against brute-force reference', () => {
    const grid = new SpatialHashGrid<TestEntity>(128);
    const items: TestEntity[] = [];

    for (let i = 0; i < 1000; i++) {
      const item: TestEntity = {
        id: i,
        x: ((i * 73) % 2900) + 50,
        y: ((i * 137) % 2900) + 50,
        radius: 10 + (i % 15),
        tag: i % 2 === 0 ? 'even' : 'odd',
      };
      items.push(item);
      grid.insert(item);
    }

    expect(grid.size).toBe(1000);

    const qx = 1500;
    const qy = 1500;
    const qr = 260;

    const gridHits = grid
      .queryCircle(qx, qy, qr)
      .map((it) => it.id)
      .sort((a, b) => Number(a) - Number(b));

    const bruteHits = items
      .filter((it) => {
        const dx = it.x - qx;
        const dy = it.y - qy;
        const rSum = qr + it.radius;
        return dx * dx + dy * dy <= rSum * rSum;
      })
      .map((it) => it.id)
      .sort((a, b) => Number(a) - Number(b));

    expect(gridHits).toEqual(bruteHits);
  });
});
