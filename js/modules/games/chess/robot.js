// Chess robot player — PURE functions, no DOM. Runs on the main thread like the checkers robot:
// every search is capped by a NODE budget (that sets the strength, the same on every device)
// and by a time cap (only a safety net for slow phones, default 150 ms). No worker, no
// transposition table.
//
// Levels (easy -> hard). `mayWin: false` levels are for young kids: they never play a
// checkmating move while they have another move (a hard filter, ARCHITECTURE rule 4). When
// every move they have mates, chooseMove returns one with `wouldWin: true` and the UI offers a
// friendly do-over instead of finishing the win. (So these robots can never finish K+Q v K
// either: such games end in a tie by the 50-move rule. Accepted, see chess-critique item 8.)
//   sleepy   random legal move
//   playful  greedy: each move scored by a short capture search, plus noise, sometimes random
//   clever   alpha-beta to depth 3, picks among moves close to the best
//   brainy   alpha-beta, iterative deepening to depth 6, capture search at the leaves
//
// Search: negamax with alpha-beta, root ordering from the previous iteration, captures first
// (most valuable victim, least valuable attacker), and a quiescence search over captures and
// promotions. The evaluation is material plus piece-square tables computed from simple
// formulas below, and in the endgame a "mop-up" term that drives a lone king to the edge, so
// the robot finishes won games instead of shuffling into a 50-move tie. At the root, a move
// that repeats an earlier position or ends the game as a draw scores 0.
// Written from scratch for Little Loops.

import {
  WHITE, PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING, rowOf, colOf, typeOf,
  pseudoMoves, makeMove, unmakeMove, isAttacked, findKing, legalMoves, applyMove, gameStatus,
  wouldMate, positionKey,
} from './rules.js';

export { wouldMate };

export const LEVELS = [
  { id: 'sleepy', name: 'Sleepy Robot', stars: 1, ages: '4-6', mayWin: false, kind: 'random' },
  { id: 'playful', name: 'Playful Robot', stars: 2, ages: '6-8', mayWin: false, kind: 'greedy', nodes: 3000, noise: 60, blunder: 0.2 },
  { id: 'clever', name: 'Clever Robot', stars: 3, ages: '8-10', mayWin: true, kind: 'search', depth: 3, nodes: 8000, margin: 40, blunder: 0.05 },
  { id: 'brainy', name: 'Brainy Robot', stars: 4, ages: '10-12', mayWin: true, kind: 'search', depth: 6, nodes: 25000, margin: 0, blunder: 0 },
];

/** The level with this id, or undefined. */
export const levelById = (id) => LEVELS.find((l) => l.id === id);

/** Settings for the Hint button: a solid search for the side to move. */
export const HINT = { kind: 'search', mayWin: true, depth: 5, nodes: 15000, margin: 0, blunder: 0 };

export const DEFAULT_MAX_MS = 150;
const TIME_SAFETY_MS = 20; // the search stops this much before maxMs
const MATE = 100000;
const QDEPTH = 8;
const now = () => (globalThis.performance ? globalThis.performance.now() : Date.now());

// ---- Evaluation (score for the side to move; 100 = one pawn) ----

export const VALUE = [0, 100, 300, 320, 500, 900, 0];
const ENDGAME_MATERIAL = 2600; // both sides' knights..queens together at or below this = endgame

// Piece-square tables from formulas, for White (Black reads them mirrored). `center` is 3 on
// the 4 middle squares, 0 on the edge ring.
const PST_MID = [];
const PST_END = [];
{
  const PAWN_ADV = [0, 0, 4, 10, 18, 30, 50, 0];
  for (let t = 0; t <= KING; t++) { PST_MID.push(new Int16Array(64)); PST_END.push(new Int16Array(64)); }
  for (let sq = 0; sq < 64; sq++) {
    const r = rowOf(sq), c = colOf(sq);
    const center = 3.5 - Math.max(Math.abs(c - 3.5), Math.abs(r - 3.5));
    const pawn = PAWN_ADV[r] + ((c === 3 || c === 4) && r >= 2 && r <= 4 ? 10 : 0);
    PST_MID[PAWN][sq] = pawn;
    PST_END[PAWN][sq] = PAWN_ADV[r] * 2;
    PST_MID[KNIGHT][sq] = PST_END[KNIGHT][sq] = center * 10 - 15;
    PST_MID[BISHOP][sq] = PST_END[BISHOP][sq] = center * 5 - 5;
    PST_MID[ROOK][sq] = PST_END[ROOK][sq] = r === 6 ? 15 : 0;
    PST_MID[QUEEN][sq] = PST_END[QUEEN][sq] = center * 3;
    PST_MID[KING][sq] = r === 0 ? (c <= 2 || c >= 6 ? 20 : 0) : -15 * Math.min(r, 3);
    PST_END[KING][sq] = center * 10 - 10;
  }
}
const mirror = (sq) => (7 - rowOf(sq)) * 8 + colOf(sq);
const centerDist = (sq) => Math.max(3 - rowOf(sq), rowOf(sq) - 4, 0) + Math.max(3 - colOf(sq), colOf(sq) - 4, 0);
const kingGap = (a, b) => Math.abs(rowOf(a) - rowOf(b)) + Math.abs(colOf(a) - colOf(b));

export function evaluate(board, turn) {
  let mat = 0, mid = 0, end = 0, heavy = 0; // from White's view
  let wk = -1, bk = -1;
  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq];
    if (!p) continue;
    const t = typeOf(p);
    if (t === KING) { if (p > 0) wk = sq; else bk = sq; }
    else if (t !== PAWN) heavy += VALUE[t];
    if (p > 0) { mat += VALUE[t]; mid += PST_MID[t][sq]; end += PST_END[t][sq]; }
    else { const m = mirror(sq); mat -= VALUE[t]; mid -= PST_MID[t][m]; end -= PST_END[t][m]; }
  }
  let score = mat;
  if (heavy <= ENDGAME_MATERIAL) {
    score += end;
    // Mop-up: the side ahead pushes the other king to the edge and walks its own king close.
    if (Math.abs(mat) >= 300 && wk >= 0 && bk >= 0) {
      const lead = mat > 0 ? 1 : -1;
      const loser = lead > 0 ? bk : wk;
      score += lead * (10 * centerDist(loser) + 4 * (14 - kingGap(wk, bk)));
    }
  } else score += mid;
  return turn === WHITE ? score : -score;
}

// ---- Search ----

const ABORT = Symbol('abort');

/** Captures first, most valuable victim / least valuable attacker; promotions with them. */
const orderKey = (m) => (m.captured ? 10 * VALUE[typeOf(m.captured)] - VALUE[typeOf(m.piece)] + 10000 : 0) + (m.promo ? VALUE[m.promo] + 5000 : 0);
function order(moves) {
  if (moves.length > 1) moves.sort((a, b) => orderKey(b) - orderKey(a));
  return moves;
}

// The search works on a scratch copy of the position; an abort throws out of the recursion
// and simply drops that copy, so no unmake is needed on the way out.
function makeSearch(state, { nodes: nodeBudget, maxMs }) {
  const pos = { board: state.board.slice(), turn: state.turn, castle: state.castle, ep: state.ep };
  const board = pos.board;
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
  /** Is the side that just moved (now -pos.turn) left in check? Then the move was illegal. */
  function illegal(m, kingSq) {
    const side = -pos.turn;
    return isAttacked(board, typeOf(m.piece) === KING ? m.to : kingSq, -side);
  }
  function quiesce(alpha, beta, qd) {
    check();
    const stand = evaluate(board, pos.turn);
    if (stand >= beta || qd >= QDEPTH) return stand;
    if (stand > alpha) alpha = stand;
    const kingSq = findKing(board, pos.turn);
    for (const m of order(pseudoMoves(pos, true))) {
      const u = makeMove(pos, m);
      if (illegal(m, kingSq)) { unmakeMove(pos, m, u); continue; }
      const s = -quiesce(-beta, -alpha, qd + 1);
      unmakeMove(pos, m, u);
      if (s >= beta) return s;
      if (s > alpha) alpha = s;
    }
    return alpha;
  }
  function negamax(depth, alpha, beta, ply) {
    if (depth <= 0) return quiesce(alpha, beta, 0);
    check();
    const kingSq = findKing(board, pos.turn);
    let best = -Infinity;
    for (const m of order(pseudoMoves(pos))) {
      const u = makeMove(pos, m);
      if (illegal(m, kingSq)) { unmakeMove(pos, m, u); continue; }
      const s = -negamax(depth - 1, -beta, -alpha, ply + 1);
      unmakeMove(pos, m, u);
      if (s > best) best = s;
      if (s > alpha) alpha = s;
      if (alpha >= beta) break;
    }
    if (best === -Infinity) return isAttacked(board, kingSq, -pos.turn) ? -MATE + ply : 0; // mated / stalemate
    return best;
  }
  /** Score of one root move searched to `depth` (full window unless a window is given). */
  function rootScore(m, depth, alpha = -Infinity, beta = Infinity) {
    const u = makeMove(pos, m);
    const s = -negamax(depth - 1, -beta, -alpha, 1);
    unmakeMove(pos, m, u);
    return s;
  }
  /** Score of one root move by the capture search only (the playful robot). */
  function captureScore(m) {
    const u = makeMove(pos, m);
    const s = -quiesce(-Infinity, Infinity, 0);
    unmakeMove(pos, m, u);
    return s;
  }
  /** Static score after one root move (when the budget is spent). */
  function staticScore(m) {
    const u = makeMove(pos, m);
    const s = -evaluate(board, pos.turn);
    unmakeMove(pos, m, u);
    return s;
  }
  return { ctx, rootScore, captureScore, staticScore };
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
 * Root moves that end the game at once get a fixed score: a mate wins, a draw (stalemate,
 * material, 50 moves, repetition) or a move back into an earlier position scores 0.
 * Returns Map(move -> score).
 */
function rootFixed(state, moves) {
  const fixed = new Map();
  for (const m of moves) {
    const next = applyMove(state, m);
    const st = gameStatus(next);
    if (st.over) fixed.set(m, st.winner ? MATE : 0);
    else if (state.seen.includes(positionKey(next))) fixed.set(m, 0);
  }
  return fixed;
}

/**
 * Search `moves` (legal in `state`) for the side to move.
 * margin 0: iterative-deepening alpha-beta, best move of the deepest finished iteration.
 * margin > 0: every root move gets an exact score; pick at random among those within margin.
 */
function searchMove(state, moves, level, random, maxMs) {
  const { ctx, rootScore } = makeSearch(state, { nodes: level.nodes, maxMs });
  const fixed = rootFixed(state, moves);
  const score = (m, depth, alpha) => (fixed.has(m) ? fixed.get(m) : rootScore(m, depth, alpha, Infinity));
  let ordered = order(shuffle(moves, random));
  let chosen = ordered[0];
  let depthDone = 0;
  for (let depth = 1; depth <= level.depth; depth++) {
    try {
      if (level.margin > 0) {
        const scored = ordered.map((m) => ({ m, s: score(m, depth, -Infinity) }));
        const top = Math.max(...scored.map((x) => x.s));
        const near = scored.filter((x) => x.s >= top - level.margin).map((x) => x.m);
        chosen = near[Math.floor(random() * near.length)];
        ordered = scored.sort((a, b) => b.s - a.s).map((x) => x.m);
        depthDone = depth;
        if (top >= MATE - 100) break;
      } else {
        let alpha = -Infinity;
        let best = ordered[0];
        for (const m of ordered) {
          const s = score(m, depth, alpha);
          if (s > alpha) { alpha = s; best = m; }
        }
        chosen = best;
        ordered = [best, ...ordered.filter((m) => m !== best)];
        depthDone = depth;
        if (alpha >= MATE - 100) break; // a forced mate was found; deeper adds nothing
      }
    } catch (e) {
      if (e !== ABORT) throw e;
      break; // keep the last finished iteration's choice
    }
  }
  return { move: chosen, depth: depthDone, nodes: ctx.nodes };
}

function greedyMove(state, moves, level, random, maxMs) {
  const { ctx, captureScore, staticScore } = makeSearch(state, { nodes: level.nodes, maxMs });
  let best = null;
  let bestScore = -Infinity;
  let spent = false;
  for (const m of shuffle(moves, random)) {
    let s;
    if (!spent) {
      try { s = captureScore(m); } catch (e) { if (e !== ABORT) throw e; spent = true; }
    }
    if (spent) s = staticScore(m);
    s += (random() * 2 - 1) * level.noise;
    if (s > bestScore) { bestScore = s; best = m; }
  }
  return { move: best, depth: 1, nodes: ctx.nodes };
}

/**
 * Pick the robot's move for the side to move in `state`.
 *   level   a LEVELS entry or its id (or HINT)
 *   opts    { random = Math.random, maxMs = 150 }
 * Returns null if there is no legal move (the game is over), else
 *   { move, wouldWin: boolean (this move checkmates), depth, nodes, ms }.
 * A level with mayWin: false only returns a mating move when every legal move mates.
 */
export function chooseMove(state, level, { random = Math.random, maxMs = DEFAULT_MAX_MS } = {}) {
  const lv = typeof level === 'string' ? levelById(level) : level;
  if (!lv) throw new Error(`unknown chess level ${level}`);
  const t0 = now();
  const all = legalMoves(state);
  if (!all.length) return null;
  let moves = all;
  if (!lv.mayWin) {
    const kind = all.filter((m) => !wouldMate(state, m));
    if (kind.length) moves = kind;
  }
  let res;
  if (moves.length === 1) res = { move: moves[0], depth: 0, nodes: 0 };
  else if (lv.kind === 'random' || (lv.blunder && random() < lv.blunder)) {
    res = { move: moves[Math.floor(random() * moves.length)], depth: 0, nodes: 0 };
  } else if (lv.kind === 'greedy') res = greedyMove(state, moves, lv, random, maxMs);
  else res = searchMove(state, moves, lv, random, maxMs);
  return { ...res, wouldWin: wouldMate(state, res.move), ms: now() - t0 };
}

/** A good move for the side to move (the Hint button). Null if there is none. */
export function hintMove(state, opts = {}) {
  const res = chooseMove(state, HINT, opts);
  return res && res.move;
}
