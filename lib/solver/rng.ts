/**
 * Seeded pseudo-random number generator.
 *
 * The whole solver draws from this and nothing else. `Math.random()` and
 * `Date.now()` are banned in `lib/solver/` — reproducibility is what makes the
 * golden-snapshot tests meaningful and lets a user share a plan by seed.
 */

export interface Rng {
  /** Uniform in [0, 1). */
  next(): number;
  /** Uniform integer in [0, n). */
  int(n: number): number;
  /** Uniform in [lo, hi). */
  range(lo: number, hi: number): number;
  /** Uniformly picks an element. Throws on an empty array. */
  pick<T>(items: readonly T[]): T;
}

/**
 * mulberry32 — small, fast, and good enough for layout search. Not
 * cryptographic, and it does not need to be.
 */
export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  // A zero seed degenerates into a constant stream.
  if (a === 0) a = 0x9e3779b9;

  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const int = (n: number): number => Math.floor(next() * n);

  return {
    next,
    int,
    range: (lo, hi) => lo + next() * (hi - lo),
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) throw new Error('pick() on an empty array');
      return items[int(items.length)];
    },
  };
}

/** Fisher-Yates, in place, using the supplied generator. */
export function shuffle<T>(items: T[], rng: Rng): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
  return items;
}
