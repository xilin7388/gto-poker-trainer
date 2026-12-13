/**
 * Deterministic seedable PRNG (Mulberry32) and categorical sampler for
 * reproducible Monte Carlo flop equity and mixed-strategy bot action sampling.
 */

export type PrngFn = () => number;

/**
 * Creates a deterministic Mulberry32 pseudo-random number generator returning
 * floats uniformly distributed in [0, 1).
 */
export function createPrng(seed: number): PrngFn {
  let state = (Number.isFinite(seed) ? Math.trunc(seed) : 0x6d2b79f5) >>> 0;
  return function nextRandom(): number {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Hashes a string/seed tuple into a deterministic 32-bit unsigned integer seed.
 */
export function hashSeed(baseSeed: number, salt: string): number {
  let h = (baseSeed ^ 0x811c9dc5) >>> 0;
  for (let i = 0; i < salt.length; i++) {
    h ^= salt.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Samples a key from a non-negative probability/weight map using cumulative
 * distribution sampling. Normalizes weights automatically.
 */
export function sampleCategorical<T extends string>(
  weights: Partial<Record<T, number>>,
  rng: PrngFn
): { choice: T; roll: number } {
  const entries: Array<[T, number]> = [];
  let total = 0;

  for (const key of Object.keys(weights) as T[]) {
    const w = weights[key];
    if (typeof w === "number" && Number.isFinite(w) && w > 0) {
      entries.push([key, w]);
      total += w;
    }
  }

  if (entries.length === 0 || total <= 0) {
    throw new Error("sampleCategorical requires at least one positive finite weight.");
  }

  const roll = rng();
  const target = roll * total;
  let cumulative = 0;

  for (let i = 0; i < entries.length; i++) {
    cumulative += entries[i][1];
    if (target < cumulative || i === entries.length - 1) {
      return { choice: entries[i][0], roll };
    }
  }

  return { choice: entries[entries.length - 1][0], roll };
}
