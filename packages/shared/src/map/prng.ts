export interface Prng {
  /** Returns a deterministic pseudo-random float in [0, 1). */
  next(): number;
  /** Returns a deterministic pseudo-random float in [min, max). */
  range(min: number, max: number): number;
  /** Returns a deterministic pseudo-random integer in [min, maxInclusive]. */
  int(min: number, maxInclusive: number): number;
  /** Returns a deterministic pseudo-random element from a non-empty array. */
  pick<T>(items: readonly T[]): T;
  /** Returns true with the given probability in [0, 1]. */
  chance(probability: number): boolean;
}

/**
 * Creates a deterministic 32-bit Mulberry32 PRNG stream.
 * Normalizes any numeric seed (including negative, float, or zero) via `seed >>> 0`.
 */
export function createPrng(seed: number): Prng {
  let state = seed >>> 0;

  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const range = (min: number, max: number): number => {
    return min + next() * (max - min);
  };

  const int = (min: number, maxInclusive: number): number => {
    const lo = Math.ceil(min);
    const hi = Math.floor(maxInclusive);
    if (hi < lo) {
      throw new RangeError(`Invalid integer range [${min}, ${maxInclusive}]`);
    }
    return lo + Math.floor(next() * (hi - lo + 1));
  };

  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) {
      throw new RangeError('Cannot pick from an empty array');
    }
    const index = Math.floor(next() * items.length);
    const item = items[index];
    if (item === undefined) {
      // Unreachable for valid dense arrays within [0, items.length), satisfies noUncheckedIndexedAccess.
      throw new RangeError(`Picked index ${index} out of bounds`);
    }
    return item;
  };

  const chance = (probability: number): boolean => {
    return next() < probability;
  };

  return { next, range, int, pick, chance };
}
