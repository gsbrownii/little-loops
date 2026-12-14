// Loop School — seeded random numbers (PURE). Reuses Puzzle Box's mulberry32 helpers and adds
// hashSeed, so a visit's questions are fully decided by (skill, visit seed, question number):
// a test, the validator or a saved visit can rebuild any question exactly.
export { rng, randInt, shuffle, newSeed, isSeed } from '../puzzles/rng.js';

/** A 32-bit seed from any mix of strings and numbers (FNV-1a over "a|b|c"). */
export function hashSeed(...parts) {
  let h = 2166136261;
  const s = parts.map(String).join('|');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
