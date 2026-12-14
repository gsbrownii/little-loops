// Puzzle Box — sliding tiles. PURE (no DOM), shared with tools/test-puzzles.mjs and
// tools/validate-puzzles.mjs.
//
// A board of size n: cells 0 .. n*n-1 row by row; board[cell] = the tile in that cell; tile t
// belongs in cell t; the last tile (n*n-1) is the EMPTY SPOT (its home is the bottom-right cell).
// Solved: board[i] === i for every cell. A move = a tile next to the empty spot slides into it
// (named by the cell the tile was in, which becomes the empty spot).
//
// Always solvable: a puzzle is made by sliding tiles from the solved board (a seeded random walk),
// never by shuffling.
//
// The TRAIL is the list of empty-spot cells from the solved board to now, with every loop cut out
// (a board seen before ends the loop), so it is a path of distinct boards. Sliding back along it
// always solves the puzzle, and every step back shortens it by one. It is what a save stores.
//
// Hints: boards up to 3 x 3 have an exact distance table (breadth-first search over every board,
// built once: 12 boards for 2 x 2, 181,440 for 3 x 3), so the hint is always a move that brings the
// board one move closer to solved. A 4 x 4 board has too many boards for that: its hint is the
// trail's step back, which always shortens the way home by one.
import { rng, randInt } from './rng.js';

/** Boards up to this size get exact distances (and exact hints). */
export const MAX_EXACT = 3;
/** The random walk gives up after this many slides (never reached with sane tier settings). */
export const MAX_STEPS = 20000;

export const solvedBoard = (n) => Array.from({ length: n * n }, (_, i) => i);
export const gapOf = (board) => board.indexOf(board.length - 1);
export const isSolved = (board) => board.every((v, i) => v === i);

/** The cells next to `cell` (up, right, down, left order). */
export function neighbors(n, cell) {
  const r = Math.floor(cell / n);
  const c = cell % n;
  const out = [];
  if (r > 0) out.push(cell - n);
  if (c < n - 1) out.push(cell + 1);
  if (r < n - 1) out.push(cell + n);
  if (c > 0) out.push(cell - 1);
  return out;
}

export const isNext = (n, a, b) => neighbors(n, a).includes(b);

/** A new board with the tile in `cell` slid into the empty spot, or null when it is not next to it. */
export function slide(board, n, cell) {
  const g = gapOf(board);
  if (!isNext(n, g, cell)) return null;
  const out = [...board];
  out[g] = out[cell];
  out[cell] = board.length - 1;
  return out;
}

/** Can this board be solved at all (the usual inversion-parity rule)? */
export function isSolvable(board, n) {
  const m = board.length;
  let inv = 0;
  for (let i = 0; i < m; i++) {
    if (board[i] === m - 1) continue;
    for (let j = i + 1; j < m; j++) if (board[j] !== m - 1 && board[j] < board[i]) inv++;
  }
  if (n % 2) return inv % 2 === 0;
  const fromBottom = n - Math.floor(gapOf(board) / n); // 1 = the bottom row
  return (inv + fromBottom) % 2 === 1;
}

/** Sum of every tile's distance from home (a lower bound on the moves left). */
export function manhattan(board, n) {
  let d = 0;
  board.forEach((t, cell) => {
    if (t === board.length - 1) return;
    d += Math.abs(Math.floor(t / n) - Math.floor(cell / n)) + Math.abs((t % n) - (cell % n));
  });
  return d;
}

// ---- exact distances (boards up to 3 x 3) -----------------------------------------------------
// A board is coded as one number: sum of board[i] * m^i (m = n * n; at most 9^9, a safe integer).
// Swapping the empty spot with a neighbor is then plain arithmetic, so the breadth-first search
// over all 181,440 boards of a 3 x 3 takes a few tens of milliseconds.
const code = (board) => board.reduce((v, t, i) => v + t * board.length ** i, 0);
const tables = new Map();

/** Moves-to-solved for every solvable board of size n (Map code -> moves), or null above MAX_EXACT. */
export function distanceTable(n) {
  if (n > MAX_EXACT || n < 2) return null;
  if (tables.has(n)) return tables.get(n);
  const m = n * n;
  const P = Array.from({ length: m }, (_, i) => m ** i);
  const near = Array.from({ length: m }, (_, g) => neighbors(n, g));
  const dist = new Map();
  const start = code(solvedBoard(n));
  dist.set(start, 0);
  let level = [[start, m - 1]];
  let d = 0;
  while (level.length) {
    d++;
    const next = [];
    for (const [v, g] of level) {
      for (const c of near[g]) {
        const t = Math.floor(v / P[c]) % m; // the tile that slides from c into g
        const v2 = v + (t - (m - 1)) * P[g] + ((m - 1) - t) * P[c];
        if (!dist.has(v2)) { dist.set(v2, d); next.push([v2, c]); }
      }
    }
    level = next;
  }
  tables.set(n, dist);
  return dist;
}

/** Exact moves to solved (boards up to 3 x 3), or null for bigger boards. 255 = not solvable. */
export function distance(board, n) {
  const t = distanceTable(n);
  if (!t) return null;
  const d = t.get(code(board));
  return d === undefined ? 255 : d;
}

// ---- the trail -------------------------------------------------------------------------------
/**
 * A trail tracker starting at the solved board, replaying `moves` (empty-spot cells). Returns null
 * when a move is not a legal slide (a broken save). API: board, gaps (trail incl. the start), length
 * (slides on the trail), step(cell) -> bool, back() -> the cell to slide to go one step home (-1 when solved).
 */
export function tracker(n, moves = []) {
  const board = solvedBoard(n);
  const gaps = [n * n - 1];
  const keys = [board.join(',')];
  const seen = new Map([[keys[0], 0]]);
  const t = {
    n,
    board,
    gaps,
    get length() { return gaps.length - 1; },
    get moves() { return gaps.slice(1); },
    step(cell) {
      const g = gaps[gaps.length - 1];
      if (!Number.isInteger(cell) || !isNext(n, g, cell)) return false;
      board[g] = board[cell];
      board[cell] = n * n - 1;
      const key = board.join(',');
      const k = seen.get(key);
      if (k !== undefined) {
        for (let i = k + 1; i < keys.length; i++) seen.delete(keys[i]);
        keys.length = k + 1;
        gaps.length = k + 1;
      } else {
        seen.set(key, keys.length);
        keys.push(key);
        gaps.push(cell);
      }
      return true;
    },
    back() { return gaps.length >= 2 ? gaps[gaps.length - 2] : -1; },
  };
  for (const c of moves) if (!t.step(c)) return null;
  return t;
}

/**
 * The tile to slide next (its cell), or -1 when the board is solved. Up to 3 x 3: a move that is
 * exactly one closer to solved. 4 x 4: the trail's step back (`trail` = a tracker at this board).
 */
export function hintMove(board, n, trail = null) {
  if (isSolved(board)) return -1;
  if (n <= MAX_EXACT) {
    const d = distance(board, n);
    const g = gapOf(board);
    for (const c of neighbors(n, g)) if (distance(slide(board, n, c), n) === d - 1) return c;
    return -1; // not solvable (never happens for generated boards)
  }
  return trail ? trail.back() : -1;
}

/**
 * The puzzle for `tier` ({ size, moves: [lo, hi] }) and `seed`: a random walk of slides from the
 * solved board (never straight back) until the trail is at least `target` slides long (target is
 * picked in [lo, hi]; never above hi) and the board really needs at least lo moves (up to 3 x 3:
 * the exact distance table, built once on the first call, about 150 ms for 3 x 3; 4 x 4: the
 * tiles are at least 0.6 x lo steps from home in total). The trail is a way home, so the puzzle
 * never needs more moves than its length.
 * Returns { n, board, moves (the trail), target, steps, measure (= the trail's length) }.
 */
export function makeSliding(tier, seed) {
  const n = tier.size;
  const random = rng(seed);
  const [lo, hi] = tier.moves;
  const target = randInt(random, lo, hi);
  // A trail can hide a shortcut (a 3 x 3 trail of 10 slides may be solved in 3). Up to 3 x 3 the
  // exact distance must be at least lo; a 4 x 4 has no table, so its tiles must be well spread
  // out instead (their distance from home is a lower bound on the moves needed).
  const spread = Math.min(Math.floor(lo * 0.6), lo);
  const exact = n <= MAX_EXACT;
  let t = tracker(n);
  let prev = -1;
  let steps = 0;
  const ok = () => t.length >= target && t.length <= hi
    && (exact ? distance(t.board, n) >= lo : manhattan(t.board, n) >= spread);
  while (!ok() && steps < MAX_STEPS) {
    if (t.length > hi) { t = tracker(n); prev = -1; } // overshot: start again from solved
    const g = t.gaps[t.gaps.length - 1];
    const options = neighbors(n, g).filter((c) => c !== prev);
    const c = options[Math.floor(random() * options.length)];
    prev = g;
    t.step(c);
    steps++;
  }
  return { n, board: [...t.board], moves: t.moves, target, steps, measure: t.length };
}
