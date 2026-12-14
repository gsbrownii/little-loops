// Chess game flow — PURE helpers (no DOM), shared with tools/test-chess.mjs: the robot win
// policy, how far Undo and the do-over go back, and the save format. Mirrors checkers/flow.js.
//
// A game is kept as `states`: states[0] is the opening, states[i + 1] = applyMove(states[i], ...).
// The save is { v: 1, moves: ['e2e4', ...] } (UCI names, rules.js moveName); loading replays them
// through rules.js, which also checks them: a save with any illegal move is dropped.
import { WHITE, FIFTY_PLIES, newGame, legalMoves, applyMove, gameStatus, wouldMate, findMove, moveName } from './rules.js';
import { chooseMove, hintMove } from './robot.js';

export const SAVE_VERSION = 1;
// No legal game is longer: 32 pieces and 16 pawns x 6 steps can each reset the 50-move count at
// most once, with fewer than FIFTY_PLIES plies around each. Longer = damaged data.
const MAX_PLIES = (32 + 16 * 6 + 1) * FIFTY_PLIES;

/**
 * The robot's reply for the side to move, following the win policy (ARCHITECTURE rule 4).
 * robot.js already makes a mayWin: false level play a move that does not checkmate whenever it
 * has one; when every move it has would checkmate, this returns { doOver: true } and the UI
 * offers a do-over. Returns { move }, { doOver: true }, or null when there is no legal move.
 */
export function robotReply(state, level, { random = Math.random, maxMs } = {}) {
  const res = chooseMove(state, level, maxMs == null ? { random } : { random, maxMs });
  if (!res) return null;
  if (level.mayWin || !res.wouldWin) return { move: res.move };
  return { doOver: true };
}

/**
 * How many states to keep after Undo. `human` is the child's side against a robot, or 0 in
 * pass-and-play (one move back). Against a robot it goes back to the child's previous turn, so
 * the robot's reply is taken back too. Returns states.length when there is nothing to undo.
 */
export function undoLength(states, human) {
  const last = states.length - 1;
  if (last < 1) return states.length;
  if (!human) return last;
  for (let k = last - 1; k >= 0; k--) if (states[k].turn === human) return k + 1;
  return states.length;
}

/**
 * The child's moves (in `state`, the child to move) after which an easy robot is not stuck with
 * only checkmating replies: the game ends, or the robot has a reply that does not checkmate.
 */
export function escapeMoves(state) {
  return legalMoves(state).filter((m) => {
    const next = applyMove(state, m);
    const replies = legalMoves(next);
    if (gameStatus(next, replies).over) return true;
    return replies.some((r) => !wouldMate(next, r));
  });
}

/**
 * The do-over (an easy robot could only win): back to the child's previous turn, and further
 * back while that turn has no escape move (every choice would bring the do-over back).
 */
export function doOverLength(states, human = WHITE) {
  let n = undoLength(states, human);
  while (n > 1 && !escapeMoves(states[n - 1]).length) {
    const m = undoLength(states.slice(0, n), human);
    if (m === n) break;
    n = m;
  }
  return n;
}

/** The hint after a do-over: the usual hint when it escapes, else the first escape move. */
export function doOverHint(state, opts = {}) {
  const escapes = escapeMoves(state);
  const h = hintMove(state, opts);
  if (!h || !escapes.length) return h;
  return escapes.find((m) => moveName(m) === moveName(h)) || escapes[0];
}

/** The save for the moves played so far. */
export function saveOf(moves) {
  return { v: SAVE_VERSION, moves: moves.map(moveName) };
}

/**
 * Rebuild { states, moves } from a save. Null if it is missing, from another version, or has an
 * illegal move (a damaged save starts a new game instead of breaking the screen).
 */
export function loadSave(save) {
  if (!save || typeof save !== 'object' || save.v !== SAVE_VERSION || !Array.isArray(save.moves) || save.moves.length > MAX_PLIES) return null;
  const states = [newGame()];
  const moves = [];
  for (const name of save.moves) {
    const s = states[states.length - 1];
    if (typeof name !== 'string') return null;
    const legal = legalMoves(s);
    if (gameStatus(s, legal).over) return null;
    const m = findMove(s, name, legal);
    if (!m) return null;
    moves.push(m);
    states.push(applyMove(s, m));
  }
  return { states, moves };
}
