// Puzzle Box — mazes. PURE (no DOM), shared with tools/test-puzzles.mjs and
// tools/validate-puzzles.mjs.
//
// A maze of size n: cells 0 .. n*n-1 row by row; open[cell] = the sides with no wall, as bits
// (N 1, E 2, S 4, W 8). Made by a seeded recursive backtracker (depth-first carving with an
// explicit stack), so every maze is PERFECT: exactly one path between any two cells, no loops,
// no closed-off parts. Start and goal are opposite corners (which pair comes from the seed).
//
// The child's TRAIL is the path from the start to the animal. In a perfect maze it never repeats
// a cell: stepping to the cell before the last one walks back (the trail gets shorter), any other
// open neighbor walks on.
import { rng, randInt } from './rng.js';

export const DIRS = [
  { id: 'n', bit: 1, dr: -1, dc: 0, opp: 4 },
  { id: 'e', bit: 2, dr: 0, dc: 1, opp: 8 },
  { id: 's', bit: 4, dr: 1, dc: 0, opp: 1 },
  { id: 'w', bit: 8, dr: 0, dc: -1, opp: 2 },
];

/** The cell one step from `cell` in direction `d` (a DIRS entry), or -1 outside the maze. */
export function cellToward(n, cell, d) {
  const r = Math.floor(cell / n) + d.dr;
  const c = (cell % n) + d.dc;
  return r < 0 || c < 0 || r >= n || c >= n ? -1 : r * n + c;
}

/** The direction from a to b when they are side by side, else null. */
export function dirBetween(n, a, b) {
  return DIRS.find((d) => cellToward(n, a, d) === b) || null;
}

/** Can the animal walk from `cell` one step in direction d (no wall, not outside)? */
export const canGo = (maze, cell, d) => (maze.open[cell] & d.bit) !== 0 && cellToward(maze.n, cell, d) >= 0;

/** Open neighbors of a cell. */
export const openNeighbors = (maze, cell) => DIRS.filter((d) => canGo(maze, cell, d)).map((d) => cellToward(maze.n, cell, d));

/** The maze for `tier` ({ size }) and `seed`: { n, open: [bits per cell], start, goal }. */
export function makeMaze(tier, seed) {
  const n = tier.size;
  const random = rng(seed);
  const open = Array(n * n).fill(0);
  const seen = Array(n * n).fill(false);
  const first = randInt(random, 0, n * n - 1);
  const stack = [first];
  seen[first] = true;
  while (stack.length) {
    const cur = stack[stack.length - 1];
    const options = DIRS.filter((d) => { const nx = cellToward(n, cur, d); return nx >= 0 && !seen[nx]; });
    if (!options.length) { stack.pop(); continue; }
    const d = options[Math.floor(random() * options.length)];
    const nx = cellToward(n, cur, d);
    open[cur] |= d.bit;
    open[nx] |= d.opp;
    seen[nx] = true;
    stack.push(nx);
  }
  const corners = [0, n - 1, n * n - n, n * n - 1];
  const k = randInt(random, 0, 3);
  return { n, open, start: corners[k], goal: corners[3 - k] };
}

/** The cells from a to b (both included), or null when there is no way (never in a perfect maze). */
export function pathBetween(maze, a, b) {
  const prev = new Map([[a, -1]]);
  const queue = [a];
  for (let k = 0; k < queue.length; k++) {
    const cur = queue[k];
    if (cur === b) break;
    for (const nx of openNeighbors(maze, cur)) if (!prev.has(nx)) { prev.set(nx, cur); queue.push(nx); }
  }
  if (!prev.has(b)) return null;
  const out = [];
  for (let c = b; c !== -1; c = prev.get(c)) out.push(c);
  return out.reverse();
}

/**
 * Is the maze perfect? Walls agree on both sides, nothing opens to the outside, every cell can be
 * reached from the start, and there are exactly n*n - 1 openings (a tree: no loops).
 */
export function isPerfect(maze) {
  const { n, open } = maze;
  if (!Array.isArray(open) || open.length !== n * n) return false;
  let edges = 0;
  for (let cell = 0; cell < n * n; cell++) {
    for (const d of DIRS) {
      if (!(open[cell] & d.bit)) continue;
      const nx = cellToward(n, cell, d);
      if (nx < 0 || !(open[nx] & d.opp)) return false;
      if (d.id === 'e' || d.id === 's') edges++;
    }
  }
  if (edges !== n * n - 1) return false;
  const seen = new Set([maze.start]);
  const queue = [maze.start];
  for (let k = 0; k < queue.length; k++) for (const nx of openNeighbors(maze, queue[k])) if (!seen.has(nx)) { seen.add(nx); queue.push(nx); }
  return seen.size === n * n;
}

/** The trail after stepping onto `cell` (which must be an open neighbor of its last cell). */
export function stepTrail(trail, cell) {
  return trail.length >= 2 && trail[trail.length - 2] === cell ? trail.slice(0, -1) : [...trail, cell];
}

/** Is `trail` a real walk from the start (side by side, no walls, no repeats)? */
export function validTrail(maze, trail) {
  if (!Array.isArray(trail) || !trail.length || trail[0] !== maze.start) return false;
  if (new Set(trail).size !== trail.length) return false;
  for (let k = 1; k < trail.length; k++) {
    const d = dirBetween(maze.n, trail[k - 1], trail[k]);
    if (!d || !canGo(maze, trail[k - 1], d)) return false;
  }
  return true;
}

/** The next `count` cells on the way from `pos` to the goal (the hint), not counting pos. */
export function hintCells(maze, pos, count) {
  const p = pathBetween(maze, pos, maze.goal);
  return p ? p.slice(1, 1 + count) : [];
}

/**
 * Dragging: the animal follows a finger at (fx, fy) (in cells; the cell (r, c) spans c..c+1 and
 * r..r+1) along the corridors, one cell at a time, never through a wall. It steps toward the
 * finger along the bigger distance first; when a wall blocks that way it tries the other one (so a
 * finger cutting a corner still turns it). Returns { cells: [cells walked, in order], bump: a DIRS
 * entry when a wall stopped it (or null) }. `reach` = how far (in cells) past the center the
 * finger must be before the animal steps.
 */
export function followFinger(maze, pos, fx, fy, { reach = 0.6, max = 64 } = {}) {
  const { n } = maze;
  const cells = [];
  let cur = pos;
  let bump = null;
  for (let k = 0; k < max; k++) {
    const dx = fx - ((cur % n) + 0.5);
    const dy = fy - (Math.floor(cur / n) + 0.5);
    if (Math.max(Math.abs(dx), Math.abs(dy)) < reach) break;
    const horiz = dx >= 0 ? DIRS[1] : DIRS[3];
    const vert = dy >= 0 ? DIRS[2] : DIRS[0];
    const [main, other, otherDist] = Math.abs(dx) >= Math.abs(dy) ? [horiz, vert, Math.abs(dy)] : [vert, horiz, Math.abs(dx)];
    let d = null;
    if (canGo(maze, cur, main)) d = main;
    else if (otherDist >= 0.5 && canGo(maze, cur, other)) d = other;
    if (!d) {
      if (cellToward(n, cur, main) >= 0) bump = main; // the edge of the maze is not a bump
      break;
    }
    cur = cellToward(n, cur, d);
    cells.push(cur);
    if (cur === maze.goal) break;
  }
  return { cells, bump };
}

/**
 * Tapping a cell: { cells } to walk (a cell next to the animal with no wall between, or further
 * along a straight open corridor), { bump: dir } for a cell next to it behind a wall, or
 * { far: true } for anything else (the child is told to start from the animal; the screen counts
 * it as a miss toward the hint, like a bump).
 */
export function tapTarget(maze, pos, target) {
  const { n } = maze;
  if (target === pos) return { cells: [] };
  const r0 = Math.floor(pos / n);
  const c0 = pos % n;
  const r1 = Math.floor(target / n);
  const c1 = target % n;
  if (r0 !== r1 && c0 !== c1) return { far: true };
  const d = r0 === r1 ? (c1 > c0 ? DIRS[1] : DIRS[3]) : (r1 > r0 ? DIRS[2] : DIRS[0]);
  const cells = [];
  let cur = pos;
  while (cur !== target) {
    if (!canGo(maze, cur, d)) return cells.length || cellToward(n, pos, d) !== target ? { far: true } : { bump: d };
    cur = cellToward(n, cur, d);
    cells.push(cur);
    if (cur === maze.goal && cur !== target) return { far: true };
  }
  return { cells };
}
