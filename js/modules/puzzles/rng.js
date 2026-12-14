// Puzzle Box — seeded random numbers. PURE (no DOM), shared with tools/test-puzzles.mjs.
// A puzzle is fully decided by its seed, so a saved puzzle (or a test) can rebuild it exactly.

/** mulberry32: a small, fast 32-bit generator. Returns () => number in [0, 1). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Integer in [lo, hi] (both included). */
export const randInt = (random, lo, hi) => lo + Math.floor(random() * (hi - lo + 1));

/** A shuffled copy (Fisher-Yates). */
export function shuffle(list, random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A fresh seed for a new puzzle (any 32-bit unsigned integer). */
export function newSeed() {
  return (Math.floor(Math.random() * 4294967296) ^ (Date.now() & 0xffffffff)) >>> 0;
}

/** Is `v` a usable seed (an integer 0 .. 2^32 - 1)? */
export const isSeed = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
