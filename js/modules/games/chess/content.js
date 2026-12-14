// Chess lessons and puzzles — PURE content rules (no DOM), shared by the lesson and puzzle
// screens and tools/validate-chess.mjs, so the game and the validator can never disagree.
//
// LESSONS (format chess-content/1, docs/CONTENT-FORMAT.md section 9): one piece on a small board
// (4x4 to 8x8) collects stars. This file has its own tiny single-piece movement helper; the real
// engine (rules.js) needs kings and a full 8x8 board, so it is only used for puzzles.
//   - Squares are named like chess squares on the small board ('a1' bottom-left, 'e5' top-right
//     of a 5x5 board), index sq = row * size + col with row 0 at the bottom.
//   - Rocks block: no piece lands on a rock, sliders (rook, bishop, queen) stop in front of one.
//     Only the knight jumps over them.
//   - Stars are flat stickers on the floor: a piece collects a star by LANDING on it. Sliding
//     over a star does not collect it (and does not stop the slide).
//   - The pawn walks straight up one square, or two from the second row (both squares free of
//     rocks). It never moves sideways or back.
//   - par = the fewest moves that collect every star (breadth-first search over (square, stars
//     left)). The validator requires every board to be solvable, from the start AND from every
//     state the child can reach (deadEnd: a pawn that skips a star can never go back for it),
//     and reports par; the lesson
//     screen gives a gold star when every board is finished in par moves.
//
// PUZZLES: a FEN position, White to move, and `solution`, one move (UCI, 'a1a8') that checkmates.
// Any checkmating move solves the puzzle; `solution` is the hint.
import { WHITE, parseFEN, legalMoves, gameStatus, findMove, wouldMate, matingMoves } from './rules.js';

export const LESSON_PIECES = ['rook', 'bishop', 'queen', 'king', 'knight', 'pawn'];
export const MIN_SIZE = 4;
export const MAX_SIZE = 8;
export const MAX_STARS = 6;
export const MAX_PAR = 10; // longer boards are too long for the youngest players (validator error)

const STRAIGHT = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAGONAL = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const DIRS = {
  rook: { steps: STRAIGHT, slide: true },
  bishop: { steps: DIAGONAL, slide: true },
  queen: { steps: [...STRAIGHT, ...DIAGONAL], slide: true },
  king: { steps: [...STRAIGHT, ...DIAGONAL], slide: false },
  knight: { steps: KNIGHT, slide: false, jumps: true },
};

/** 'c3' on a board of `size` -> square index, or -1 when it is not on that board. */
export function squareOf(name, size) {
  const m = /^([a-h])([1-8])$/.exec(String(name));
  if (!m) return -1;
  const col = 'abcdefgh'.indexOf(m[1]);
  const row = Number(m[2]) - 1;
  return col < size && row < size ? row * size + col : -1;
}

/** Square index -> 'c3'. */
export const nameOf = (sq, size) => 'abcdefgh'[sq % size] + (Math.floor(sq / size) + 1);

/**
 * The squares `piece` on `from` can move to on a size x size board; `rock(sq)` is true for rocks.
 * (No other pieces: a lesson board has one piece.)
 */
export function pieceMoves(piece, from, size, rock = () => false) {
  const out = [];
  const r = Math.floor(from / size);
  const c = from % size;
  const inside = (rr, cc) => rr >= 0 && rr < size && cc >= 0 && cc < size;
  if (piece === 'pawn') {
    for (let k = 1; k <= (r === 1 ? 2 : 1); k++) {
      if (!inside(r + k, c) || rock((r + k) * size + c)) break;
      out.push((r + k) * size + c);
    }
    return out;
  }
  const d = DIRS[piece];
  if (!d) return out;
  for (const [dr, dc] of d.steps) {
    for (let k = 1; ; k++) {
      const rr = r + dr * k;
      const cc = c + dc * k;
      if (!inside(rr, cc) || rock(rr * size + cc)) break;
      out.push(rr * size + cc);
      if (!d.slide) break;
    }
  }
  return out;
}

/**
 * Shortest way to collect every star. board = { size, start, stars: [sq], rocks: [sq] } (indices).
 * `from` / `left` (indices of the stars still on the board) default to the start.
 * Returns the list of squares to move to (its length is par), or null if impossible.
 */
export function solveBoard(piece, board, from = board.start, left = board.stars) {
  const { size } = board;
  const rocks = new Set(board.rocks || []);
  const rock = (sq) => rocks.has(sq);
  const bit = new Map(left.map((sq, i) => [sq, 1 << i]));
  const full = (1 << left.length) - 1;
  const key = (sq, mask) => mask * size * size + sq;
  const prev = new Map([[key(from, 0), null]]);
  let frontier = [[from, 0]];
  while (frontier.length) {
    const next = [];
    for (const [sq, mask] of frontier) {
      if (mask === full) {
        const path = [];
        for (let k = key(sq, mask); prev.get(k) !== null; k = prev.get(k)) path.push(k % (size * size));
        return path.reverse();
      }
      for (const t of pieceMoves(piece, sq, size, rock)) {
        const m = mask | (bit.get(t) || 0);
        const k = key(t, m);
        if (prev.has(k)) continue;
        prev.set(k, key(sq, mask));
        next.push([t, m]);
      }
    }
    frontier = next;
  }
  return null;
}

/**
 * A state the child can reach from the start (by any moves, not just shortest ones) from which
 * the stars still left can no longer all be collected (a pawn that skipped a star), or null.
 * Returns { sq, left: [sq] }.
 */
export function deadEnd(piece, board) {
  const { size, stars } = board;
  const rocks = new Set(board.rocks || []);
  const rock = (sq) => rocks.has(sq);
  const seen = new Set([`${board.start}|`]);
  const todo = [[board.start, []]];
  while (todo.length) {
    const [sq, got] = todo.pop();
    const left = stars.filter((s) => !got.includes(s));
    if (!left.length) continue;
    if (!solveBoard(piece, board, sq, left)) return { sq, left };
    for (const t of pieceMoves(piece, sq, size, rock)) {
      const g = stars.includes(t) && !got.includes(t) ? [...got, t].sort((x, y) => x - y) : got;
      const k = `${t}|${g.join(',')}`;
      if (seen.has(k)) continue;
      seen.add(k);
      todo.push([t, g]);
    }
  }
  return null;
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Check one lesson and turn its boards into indices.
 * Returns { problems: [messages], boards: [{ size, start, stars, rocks, say, par, path }] }.
 */
export function checkLesson(lesson) {
  const problems = [];
  const boards = [];
  if (!isObj(lesson)) return { problems: ['a lesson must be an object'], boards };
  if (!LESSON_PIECES.includes(lesson.piece)) problems.push(`piece must be one of ${LESSON_PIECES.join(', ')}`);
  const list = Array.isArray(lesson.boards) ? lesson.boards : [];
  if (!list.length || list.length > 4) problems.push('needs 1 to 4 boards');
  list.forEach((b, i) => {
    const at = `board ${i + 1}`;
    if (!isObj(b)) { problems.push(`${at} must be an object`); return; }
    const size = b.size;
    if (!Number.isInteger(size) || size < MIN_SIZE || size > MAX_SIZE) { problems.push(`${at}: size must be ${MIN_SIZE} to ${MAX_SIZE}`); return; }
    const sq = (name, what) => {
      const s = squareOf(name, size);
      if (s < 0) problems.push(`${at}: ${what} ${JSON.stringify(name)} is not a square of a ${size}x${size} board`);
      return s;
    };
    const start = sq(b.start, 'start');
    const stars = (Array.isArray(b.stars) ? b.stars : []).map((n) => sq(n, 'star'));
    const rocks = (Array.isArray(b.rocks) ? b.rocks : []).map((n) => sq(n, 'rock'));
    if (!stars.length || stars.length > MAX_STARS) problems.push(`${at}: needs 1 to ${MAX_STARS} stars`);
    const all = [start, ...stars, ...rocks].filter((s) => s >= 0);
    if (new Set(all).size !== all.length) problems.push(`${at}: start, stars and rocks must all be on different squares`);
    if (lesson.piece === 'pawn' && start >= 0 && Math.floor(start / size) === size - 1) problems.push(`${at}: a pawn cannot start on the top row`);
    if (problems.length) return;
    const board = { size, start, stars, rocks, say: typeof b.say === 'string' ? b.say : '' };
    const path = solveBoard(lesson.piece, board);
    if (!path) { problems.push(`${at}: the ${lesson.piece} cannot collect every star`); return; }
    if (path.length > MAX_PAR) problems.push(`${at}: needs ${path.length} moves; keep boards to ${MAX_PAR} or fewer`);
    const stuck = deadEnd(lesson.piece, board);
    if (stuck) problems.push(`${at}: the ${lesson.piece} can get stuck on ${nameOf(stuck.sq, size)} with a star left (${stuck.left.map((s) => nameOf(s, size)).join(', ')}); a pawn never moves back`);
    boards.push({ ...board, par: path.length, path });
  });
  return { problems, boards };
}

/**
 * Check one puzzle against the real rules.
 * Returns { problems, state, solution (the move), mates (number of checkmating moves) }.
 */
export function checkPuzzle(puzzle) {
  const problems = [];
  if (!isObj(puzzle)) return { problems: ['a puzzle must be an object'], state: null, solution: null, mates: 0 };
  const state = parseFEN(puzzle.fen);
  if (!state) return { problems: ['fen is not a legal chess position'], state: null, solution: null, mates: 0 };
  if (state.turn !== WHITE) problems.push('White must be the side to move (the child plays White)');
  const moves = legalMoves(state);
  if (gameStatus(state, moves).over) problems.push('the game is already over in this position');
  const solution = findMove(state, puzzle.solution, moves);
  if (!solution) problems.push(`solution ${JSON.stringify(puzzle.solution)} is not a legal move here`);
  else if (!wouldMate(state, solution)) problems.push(`solution ${puzzle.solution} does not checkmate`);
  const mates = matingMoves(state, moves).length;
  return { problems, state, solution, mates };
}

/**
 * The lessons and puzzles the screens can use: anything broken is left out (with warn(message)),
 * so one bad item never breaks the screen. tools/validate-chess.mjs reports the same problems as
 * errors.
 */
export function prepareContent(doc, warn = () => {}) {
  const lessons = [];
  const puzzles = [];
  for (const l of isObj(doc) && Array.isArray(doc.lessons) ? doc.lessons : []) {
    const { problems, boards } = checkLesson(l);
    if (problems.length || typeof l.id !== 'string') { warn(`chess lesson ${l && l.id}: ${problems.join('; ')}`); continue; }
    lessons.push({ id: l.id, piece: l.piece, say: String(l.say || ''), hint: String(l.hint || ''), boards });
  }
  for (const p of isObj(doc) && Array.isArray(doc.puzzles) ? doc.puzzles : []) {
    const res = checkPuzzle(p);
    if (res.problems.length || typeof p.id !== 'string') { warn(`chess puzzle ${p && p.id}: ${res.problems.join('; ')}`); continue; }
    puzzles.push({ id: p.id, fen: p.fen, state: res.state, solution: res.solution, say: String(p.say || ''), hint: String(p.hint || '') });
  }
  return { lessons, puzzles };
}
