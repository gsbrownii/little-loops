// Puzzle Box — picture sudoku rules and generator. PURE (no DOM), shared with
// tools/test-puzzles.mjs and tools/validate-puzzles.mjs.
//
// A grid is a flat array of n*n cells, row by row; a cell holds a symbol index 0..n-1, or -1 when
// it is empty. A tier ({ size, box, rules } from data/puzzles/puzzles.json) decides the rules:
//   rules 'rows'             each row has every picture once
//         'rows-cols'        ... and each column
//         'rows-cols-boxes'  ... and each box (box = [rows, cols] per box, rows * cols = size)
//
// The generator (makePuzzle) starts from a full grid (a pattern, then seeded shuffles that keep it
// valid) and empties cells in a seeded random order, keeping a cell empty only while the puzzle
// can still be finished by NAKED SINGLES alone (some empty cell always has exactly one picture
// that fits). That implies a unique answer, and it guarantees the hint ("Only one picture fits
// here!") always has a cell to show, at any point of play (adding right answers only removes
// candidates). It stops at a blank count drawn from the tier's `blanks` range, and starts over
// with the next attempt if it got stuck below the minimum (the last attempt is kept as it is).
import { rng, shuffle, randInt } from './rng.js';

export const RULES = ['rows', 'rows-cols', 'rows-cols-boxes'];
export const MAX_ATTEMPTS = 40;

const hasCols = (t) => t.rules === 'rows-cols' || t.rules === 'rows-cols-boxes';
const hasBoxes = (t) => t.rules === 'rows-cols-boxes' && Array.isArray(t.box);

/** Box index of cell (r, c), or -1 without boxes. */
export function boxOf(tier, r, c) {
  if (!hasBoxes(tier)) return -1;
  const [br, bc] = tier.box;
  return Math.floor(r / br) * (tier.size / bc) + Math.floor(c / bc);
}

/** For every cell, the other cells that may not hold the same picture: [[...], ...]. */
export function peerTable(tier) {
  const n = tier.size;
  const peers = [];
  for (let i = 0; i < n * n; i++) {
    const r = Math.floor(i / n);
    const c = i % n;
    const b = boxOf(tier, r, c);
    const set = [];
    for (let j = 0; j < n * n; j++) {
      if (j === i) continue;
      const r2 = Math.floor(j / n);
      const c2 = j % n;
      if (r2 === r || (hasCols(tier) && c2 === c) || (b >= 0 && boxOf(tier, r2, c2) === b)) set.push(j);
    }
    peers.push(set);
  }
  return peers;
}

/** Pictures (indices) that still fit in empty cell i. */
export function candidates(grid, i, peers, n) {
  const used = new Set();
  for (const j of peers[i]) if (grid[j] >= 0) used.add(grid[j]);
  const out = [];
  for (let v = 0; v < n; v++) if (!used.has(v)) out.push(v);
  return out;
}

/**
 * Fill by naked singles only. Returns { grid, order, solved }: order = the cells filled, in turn.
 * Sound: every filled value is forced, so `solved` means the answer is unique.
 */
export function solveSingles(grid, tier, peers = peerTable(tier)) {
  const n = tier.size;
  const g = [...grid];
  const order = [];
  let progress = true;
  while (progress) {
    progress = false;
    for (let i = 0; i < g.length; i++) {
      if (g[i] >= 0) continue;
      const cand = candidates(g, i, peers, n);
      if (cand.length === 0) return { grid: g, order, solved: false };
      if (cand.length === 1) {
        g[i] = cand[0];
        order.push(i);
        progress = true;
      }
    }
  }
  return { grid: g, order, solved: g.every((v) => v >= 0) };
}

/** Number of answers (stops counting at `limit`). Plain backtracking: fine for grids up to 6x6. */
export function countSolutions(grid, tier, limit = 2, peers = peerTable(tier)) {
  const n = tier.size;
  const g = [...grid];
  let count = 0;
  const step = () => {
    if (count >= limit) return;
    let best = -1;
    let bestCand = null;
    for (let i = 0; i < g.length; i++) {
      if (g[i] >= 0) continue;
      const cand = candidates(g, i, peers, n);
      if (!cand.length) return;
      if (!bestCand || cand.length < bestCand.length) { best = i; bestCand = cand; }
    }
    if (best < 0) { count++; return; }
    for (const v of bestCand) {
      g[best] = v;
      step();
      g[best] = -1;
      if (count >= limit) return;
    }
  };
  step();
  return count;
}

/** Does a full grid follow the tier's rules? */
export function isValidSolution(grid, tier, peers = peerTable(tier)) {
  const n = tier.size;
  if (!Array.isArray(grid) || grid.length !== n * n) return false;
  return grid.every((v, i) => Number.isInteger(v) && v >= 0 && v < n && peers[i].every((j) => grid[j] !== v));
}

/** A full, valid grid for the tier, shuffled by `random`. */
export function makeSolution(tier, random) {
  const n = tier.size;
  const boxes = hasBoxes(tier);
  const [br, bc] = boxes ? tier.box : [1, 1];
  const base = (r, c) => (boxes ? (bc * (r % br) + Math.floor(r / br) + c) % n : (r + c) % n);
  // Row order: shuffle the rows inside each band of `br` rows, then the bands. Without boxes every
  // row is its own band (any row order keeps a Latin square). Same for columns and stacks.
  const order = (count, group) => {
    const groups = shuffle(Array.from({ length: count / group }, (_, k) => k), random);
    return groups.flatMap((k) => shuffle(Array.from({ length: group }, (_, m) => k * group + m), random));
  };
  const rows = order(n, boxes ? br : 1);
  const cols = order(n, boxes ? bc : 1);
  const syms = shuffle(Array.from({ length: n }, (_, k) => k), random);
  const transpose = (!boxes || br === bc) && random() < 0.5;
  const grid = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const [rr, cc] = transpose ? [cols[c], rows[r]] : [rows[r], cols[c]];
      grid.push(syms[base(rr, cc)]);
    }
  }
  return grid;
}

/**
 * The puzzle for a tier and a seed (same seed, same puzzle).
 * @returns {{ size, solution: number[], grid: number[], blanks: number, attempts: number, target: number }}
 *   grid = the starting grid (-1 = empty).
 */
export function makePuzzle(tier, seed) {
  const random = rng(seed);
  const peers = peerTable(tier);
  const [lo, hi] = tier.blanks;
  let best = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const solution = makeSolution(tier, random);
    const target = randInt(random, lo, hi);
    const grid = [...solution];
    let blanks = 0;
    for (const i of shuffle(Array.from({ length: grid.length }, (_, k) => k), random)) {
      if (blanks >= target) break;
      grid[i] = -1;
      if (solveSingles(grid, tier, peers).solved) blanks++;
      else grid[i] = solution[i];
    }
    const res = { size: tier.size, solution, grid, blanks, attempts: attempt, target };
    if (blanks >= lo) return res;
    if (!best || blanks > best.blanks) best = res;
  }
  return best;
}

/**
 * Why `v` may not go in cell i of `grid` (the child's current grid), when it is not the answer:
 * 'row' | 'column' | 'box' (that picture is already there), or 'legal' (allowed by the rules so far,
 * but not the answer). null when v is the answer.
 */
export function placementProblem(grid, solution, tier, i, v) {
  if (solution[i] === v) return null;
  const n = tier.size;
  const r = Math.floor(i / n);
  const c = i % n;
  const b = boxOf(tier, r, c);
  for (let j = 0; j < grid.length; j++) {
    if (j === i || grid[j] !== v) continue;
    if (Math.floor(j / n) === r) return 'row';
  }
  if (hasCols(tier)) for (let j = 0; j < grid.length; j++) if (j !== i && grid[j] === v && j % n === c) return 'column';
  if (b >= 0) for (let j = 0; j < grid.length; j++) if (j !== i && grid[j] === v && boxOf(tier, Math.floor(j / n), j % n) === b) return 'box';
  return 'legal';
}

/**
 * A hint: an empty cell where only one picture fits (preferring `prefer`, e.g. the cell the child
 * just missed), as { cell, value }, or null when the grid is full. With a singles-solvable puzzle
 * and only right answers placed there is always one (see the header).
 */
export function hintCell(grid, tier, prefer = -1, peers = peerTable(tier)) {
  const n = tier.size;
  const single = (i) => {
    if (grid[i] >= 0) return null;
    const cand = candidates(grid, i, peers, n);
    return cand.length === 1 ? { cell: i, value: cand[0] } : null;
  };
  if (prefer >= 0 && prefer < grid.length) {
    const s = single(prefer);
    if (s) return s;
  }
  for (let i = 0; i < grid.length; i++) {
    const s = single(i);
    if (s) return s;
  }
  return null;
}
