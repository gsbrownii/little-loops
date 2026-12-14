// Checkers robot player — PURE functions, no DOM. Runs on the main thread: every search is
// capped by a NODE budget (that sets the strength, the same on every device) and by a time
// cap (only a safety net for slow phones, default 150 ms).
//
// Levels (easy -> hard). `mayWin: false` levels are for young kids: when chooseMove reports
// `wouldWin`, the UI must not play that move to the end; it offers a friendly do-over instead.
//   sleepy   random legal move (captures are still forced)
//   playful  greedy: best-looking move one ply ahead, sometimes a random one
//   clever   alpha-beta to depth 4, picks among moves close to the best
//   brainy   alpha-beta, iterative deepening to depth 8, capture extension
//
// Search: negamax with alpha-beta, root ordering from the previous iteration, captures first,
// and a capture extension (a leaf where the side to move must jump keeps searching jumps, up
// to QUIESCENCE extra plies) so the robot does not walk into an obvious double jump.
// Written from scratch for Little Loops.

import {
  RED, MAN, KING, DARK, rowOf, colOf, sideOf,
  generateMoves, makeMove, unmakeMove, legalMoves, wouldWin,
} from './rules.js';

export const LEVELS = [
  { id: 'sleepy', name: 'Sleepy Robot', stars: 1, ages: '4-6', mayWin: false, kind: 'random' },
  { id: 'playful', name: 'Playful Robot', stars: 2, ages: '6-8', mayWin: false, kind: 'greedy', blunder: 0.2 },
  { id: 'clever', name: 'Clever Robot', stars: 3, ages: '8-10', mayWin: true, kind: 'search', depth: 4, nodes: 6000, margin: 30, blunder: 0.05 },
  { id: 'brainy', name: 'Brainy Robot', stars: 4, ages: '10-12', mayWin: true, kind: 'search', depth: 8, nodes: 30000, margin: 0, blunder: 0 },
];

/** The level with this id, or undefined. */
export const levelById = (id) => LEVELS.find((l) => l.id === id);

/** Settings for the Hint button: a solid search for the side to move. */
export const HINT = { kind: 'search', depth: 6, nodes: 20000, margin: 0, blunder: 0 };

export const DEFAULT_MAX_MS = 150;
const TIME_SAFETY_MS = 20; // the search stops this much before maxMs
const WIN = 100000;
const QUIESCENCE = 8;
const now = () => (globalThis.performance ? globalThis.performance.now() : Date.now());

// ---- Evaluation (score for the side to move; 100 = one man) ----

const MAN_VALUE = 100;
const KING_VALUE = 150;
const ADVANCE = 3;
const BACK_ROW = 8;
const CENTER = 4;
const isCenter = (sq) => { const r = rowOf(sq), c = colOf(sq); return r >= 3 && r <= 4 && c >= 2 && c <= 5; };

export function evaluate(board, turn) {
  let score = 0; // from Red's view
  let redMen = 0, blueMen = 0, redMat = 0, blueMat = 0, redBack = 0, blueBack = 0, pieces = 0;
  for (const sq of DARK) {
    const p = board[sq];
    if (!p) continue;
    pieces++;
    const r = rowOf(sq);
    const center = isCenter(sq) ? CENTER : 0;
    if (p === MAN) { redMen++; redMat += MAN_VALUE; score += MAN_VALUE + ADVANCE * r + center; if (r === 0) redBack++; }
    else if (p === -MAN) { blueMen++; blueMat += MAN_VALUE; score -= MAN_VALUE + ADVANCE * (7 - r) + center; if (r === 7) blueBack++; }
    else if (p === KING) { redMat += KING_VALUE; score += KING_VALUE + center; }
    else { blueMat += KING_VALUE; score -= KING_VALUE + center; }
  }
  if (blueMen) score += BACK_ROW * redBack;
  if (redMen) score -= BACK_ROW * blueBack;
  if (redMat !== blueMat) {
    // Ahead: trade down (fewer pieces = bigger lead) and in the endgame chase with kings,
    // otherwise the winning side shuffles kings into a tie.
    const lead = redMat > blueMat ? RED : -RED;
    score += lead * (24 - pieces) * 4;
    if (pieces <= 8) score += lead * chase(board, lead);
  }
  return turn === RED ? score : -score;
}

/** Bonus for the leading side's kings being near enemy pieces (endgame only). */
function chase(board, lead) {
  let bonus = 0;
  for (const sq of DARK) {
    if (board[sq] !== lead * KING) continue;
    let best = 8;
    for (const t of DARK) {
      if (sideOf(board[t]) !== -lead) continue;
      const d = Math.max(Math.abs(rowOf(t) - rowOf(sq)), Math.abs(colOf(t) - colOf(sq)));
      if (d < best) best = d;
    }
    bonus += (8 - best) * 3;
  }
  return bonus;
}

// ---- Search ----

const ABORT = Symbol('abort');

function makeSearch(board, turn, { nodes: nodeBudget, maxMs }) {
  const start = now();
  // Stop a little early and look at the clock often, so the whole move (with the work around
  // the search) stays within maxMs.
  const stopMs = Math.max(0, maxMs - TIME_SAFETY_MS);
  const ctx = { nodes: 0, timedOut: false };
  function check() {
    ctx.nodes++;
    if (ctx.nodes >= nodeBudget) throw ABORT;
    if ((ctx.nodes & 63) === 0 && now() - start > stopMs) { ctx.timedOut = true; throw ABORT; }
  }
  function negamax(side, depth, alpha, beta, ply, ext) {
    check();
    const moves = generateMoves(board, side);
    if (!moves.length) return -WIN + ply;
    if (depth <= 0) {
      if (!moves[0].captures.length || ext >= QUIESCENCE) return evaluate(board, side);
      ext++;
    }
    if (moves.length > 1) moves.sort((a, b) => b.captures.length - a.captures.length || b.crowns - a.crowns);
    let best = -Infinity;
    for (const m of moves) {
      makeMove(board, m);
      let s;
      try { s = -negamax(-side, depth - 1, -beta, -alpha, ply + 1, ext); } finally { unmakeMove(board, m); }
      if (s > best) best = s;
      if (s > alpha) alpha = s;
      if (alpha >= beta) break;
    }
    return best;
  }
  /** Score of one root move searched to `depth` (full window unless a window is given). */
  function rootScore(m, depth, alpha = -Infinity, beta = Infinity) {
    makeMove(board, m);
    try { return -negamax(-turn, depth - 1, -beta, -alpha, 1, 0); } finally { unmakeMove(board, m); }
  }
  return { ctx, rootScore, start };
}

function shuffle(list, random) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Search `moves` (legal in `state`) for the side to move.
 * margin 0: iterative-deepening alpha-beta, best move of the deepest finished iteration.
 * margin > 0: every root move gets an exact score; pick at random among those within margin.
 */
function searchMove(state, moves, level, random, maxMs) {
  const board = state.board.slice();
  const { ctx, rootScore } = makeSearch(board, state.turn, { nodes: level.nodes, maxMs });
  let order = shuffle(moves, random);
  let chosen = order[0];
  let depthDone = 0;
  for (let depth = 1; depth <= level.depth; depth++) {
    try {
      if (level.margin > 0) {
        const scored = order.map((m) => ({ m, s: rootScore(m, depth) }));
        const top = Math.max(...scored.map((x) => x.s));
        const near = scored.filter((x) => x.s >= top - level.margin).map((x) => x.m);
        chosen = near[Math.floor(random() * near.length)];
        order = scored.sort((a, b) => b.s - a.s).map((x) => x.m);
      } else {
        let alpha = -Infinity;
        let best = order[0];
        for (const m of order) {
          const s = rootScore(m, depth, alpha, Infinity);
          if (s > alpha) { alpha = s; best = m; }
        }
        chosen = best;
        order = [best, ...order.filter((m) => m !== best)];
        if (alpha >= WIN - 100) { depthDone = depth; break; } // a forced win was found; deeper adds nothing
      }
      depthDone = depth;
    } catch (e) {
      if (e !== ABORT) throw e;
      break; // keep the last finished iteration's choice
    }
  }
  return { move: chosen, depth: depthDone, nodes: ctx.nodes };
}

function greedyMove(state, moves, random) {
  const board = state.board.slice();
  let best = null;
  let bestScore = -Infinity;
  for (const m of moves) {
    makeMove(board, m);
    const s = -evaluate(board, -state.turn) + random() * 20;
    unmakeMove(board, m);
    if (s > bestScore) { bestScore = s; best = m; }
  }
  return best;
}

/**
 * Pick the robot's move for the side to move in `state`.
 *   level   a LEVELS entry or its id (or HINT)
 *   opts    { random = Math.random, maxMs = 150 }
 * Returns null if there is no legal move (the game is over), else
 *   { move, wouldWin: boolean (this move ends the game as a robot win), depth, nodes, ms }
 */
export function chooseMove(state, level, { random = Math.random, maxMs = DEFAULT_MAX_MS } = {}) {
  const lv = typeof level === 'string' ? levelById(level) : level;
  if (!lv) throw new Error(`unknown checkers level ${level}`);
  const t0 = now();
  const moves = legalMoves(state);
  if (!moves.length) return null;
  let res;
  if (moves.length === 1) res = { move: moves[0], depth: 0, nodes: 0 };
  else if (lv.kind === 'random' || (lv.blunder && random() < lv.blunder)) {
    res = { move: moves[Math.floor(random() * moves.length)], depth: 0, nodes: 0 };
  } else if (lv.kind === 'greedy') res = { move: greedyMove(state, moves, random), depth: 1, nodes: moves.length };
  else res = searchMove(state, moves, lv, random, maxMs);
  return { ...res, wouldWin: wouldWin(state, res.move), ms: now() - t0 };
}

/** A good move for the side to move (the Hint button). Null if there is none. */
export function hintMove(state, opts = {}) {
  const res = chooseMove(state, HINT, opts);
  return res && res.move;
}
