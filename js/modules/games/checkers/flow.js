// Checkers game flow — PURE helpers (no DOM), shared with tools/test-checkers.mjs:
// the robot win policy, how far Undo and the do-over go back, and the save format.
//
// A game is kept as `states`: states[0] is the opening, states[i + 1] = applyMove(states[i], ...).
// The save is { v: 1, moves: ['c3-d4', ...] } (move names, rules.js moveName); loading replays
// them, which also checks them: a save with any illegal move is dropped.
import { RED, QUIET_PLIES_TIE, newGame, legalMoves, applyMove, gameStatus, wouldWin, findMove, moveName } from './rules.js';
import { chooseMove, hintMove } from './robot.js';

export const SAVE_VERSION = 1;
// No legal game is longer: at most 24 men x 7 steps + 24 captures plies that reset the quiet
// count, each with fewer than QUIET_PLIES_TIE quiet plies around it. Longer = damaged data.
const MAX_PLIES = (24 * 7 + 24 + 1) * QUIET_PLIES_TIE;

/**
 * The robot's reply for the side to move, following the win policy (ARCHITECTURE rule 4):
 * a level with mayWin: false never finishes a win. It plays another move when it has one;
 * when every move would win, it returns { doOver: true } and the UI offers a do-over.
 * Returns { move }, { doOver: true }, or null when the robot has no legal move.
 */
export function robotReply(state, level, { random = Math.random, maxMs } = {}) {
  const res = chooseMove(state, level, maxMs == null ? { random } : { random, maxMs });
  if (!res) return null;
  if (level.mayWin || !res.wouldWin) return { move: res.move };
  const safe = legalMoves(state).filter((m) => !wouldWin(state, m));
  if (safe.length) return { move: safe[Math.floor(random() * safe.length)] };
  return { doOver: true };
}

/**
 * How many states to keep after Undo. `human` is the child's side against a robot, or 0 in
 * pass-and-play (one move back). Against a robot it goes back to the child's previous turn,
 * so the robot's reply is taken back too. Returns states.length when there is nothing to undo.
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
 * only winning replies: the game ends, the robot has no move, or it has one that does not win.
 */
export function escapeMoves(state) {
  return legalMoves(state).filter((m) => {
    const next = applyMove(state, m);
    const replies = legalMoves(next);
    if (gameStatus(next, replies).over) return true;
    return replies.some((r) => !wouldWin(next, r));
  });
}

/**
 * The do-over (an easy robot could only win): back to the child's previous turn, and further
 * back while that turn has no escape move (every choice would bring the do-over back).
 */
export function doOverLength(states, human = RED) {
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
 * Rebuild { states, moves } from a save. Null if it is missing, from another version, or has
 * an illegal move (a damaged save starts a new game instead of breaking the screen).
 */
export function loadSave(save) {
  if (!save || typeof save !== 'object' || save.v !== SAVE_VERSION || !Array.isArray(save.moves) || save.moves.length > MAX_PLIES) return null;
  const states = [newGame()];
  const moves = [];
  for (const name of save.moves) {
    const s = states[states.length - 1];
    if (typeof name !== 'string' || gameStatus(s).over) return null;
    const m = findMove(s, name);
    if (!m) return null;
    moves.push(m);
    states.push(applyMove(s, m));
  }
  return { states, moves };
}
