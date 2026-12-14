// Checkers rules — PURE functions, no DOM.
// Shared by the game (the Games module) and tools/test-checkers.mjs, so the game and the
// tests can never disagree about what a legal move is.
//
// Variant: American checkers / English draughts, 8x8.
//  - Men move 1 square diagonally forward; kings 1 square diagonally any way (no flying kings).
//  - Captures are FORCED. A multi-jump must be finished; the player may pick any capture
//    sequence (no "most pieces" rule). A piece cannot be jumped twice in one move: captured
//    pieces stay on the board until the move ends.
//  - A man that reaches the far row is crowned and the move ENDS, even mid-jump.
//  - A side with no legal move (or no pieces) has finished: the other side wins.
//  - Tie: QUIET_PLIES_TIE plies (40 moves each) with no capture and no man move, or the
//    same position with the same side to move for the 3rd time (only positions since the
//    last capture / man move can repeat, so the list stays short).
//  - Red starts at the bottom and moves first. Official rules have the dark side (Black)
//    move first; "Red first" is our house convention.
//
// Squares: sq = row * 8 + col, row 0 is the BOTTOM row (Red's back row), col 0 is file a.
// Names are algebraic: 'a1' (sq 0, dark) .. 'h8' (sq 63). Only dark squares ((row+col) even)
// are ever used.
//
// Piece values on the board: 0 empty, +1 Red man, +2 Red king, -1 Blue man, -2 Blue king.
//
// State (treat as immutable; applyMove returns a new one):
//   { board: Int8Array(64), turn: RED | BLUE, quiet: plies since a capture or man move,
//     seen: string[] position keys since the last capture / man move (incl. the current) }
//
// Move:
//   { from: sq, path: [sq, ...] landing squares in order (length 1 for a step),
//     captures: [sq, ...] jumped squares in order (empty for a step),
//     taken: [piece, ...] the captured pieces' values, crowns: boolean, piece: moving piece }
// A move is named by its squares: 'c3-d4', 'c3-e5-g7' (moveName / findMove).

export const SIZE = 8;
export const RED = 1;
export const BLUE = -1;
export const MAN = 1;
export const KING = 2;
export const QUIET_PLIES_TIE = 80;
export const REPEAT_TIE = 3;

// Diagonal directions: 0 up-right, 1 up-left (Red men), 2 down-right, 3 down-left (Blue men).
const DIRS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const MAN_DIRS = { [RED]: [0, 1], [BLUE]: [2, 3] };
const KING_DIRS = [0, 1, 2, 3];

/** STEP[sq*4+d] = neighbour square in direction d (or -1); JUMP[sq*4+d] = landing square two away. */
const STEP = new Int8Array(64 * 4).fill(-1);
const JUMP = new Int8Array(64 * 4).fill(-1);
export const DARK = [];
for (let sq = 0; sq < 64; sq++) {
  const r = sq >> 3;
  const c = sq & 7;
  if ((r + c) % 2) continue;
  DARK.push(sq);
  DIRS.forEach(([dr, dc], d) => {
    const r1 = r + dr, c1 = c + dc, r2 = r + 2 * dr, c2 = c + 2 * dc;
    if (r1 >= 0 && r1 < 8 && c1 >= 0 && c1 < 8) STEP[sq * 4 + d] = r1 * 8 + c1;
    if (r2 >= 0 && r2 < 8 && c2 >= 0 && c2 < 8) JUMP[sq * 4 + d] = r2 * 8 + c2;
  });
}

export const rowOf = (sq) => sq >> 3;
export const colOf = (sq) => sq & 7;
export const isDark = (sq) => Number.isInteger(sq) && sq >= 0 && sq < 64 && (rowOf(sq) + colOf(sq)) % 2 === 0;
export const sqName = (sq) => 'abcdefgh'[colOf(sq)] + (rowOf(sq) + 1);
export function sqFromName(name) {
  const m = /^([a-h])([1-8])$/.exec(String(name));
  if (!m) return -1;
  return (Number(m[2]) - 1) * 8 + 'abcdefgh'.indexOf(m[1]);
}

export const sideOf = (piece) => (piece > 0 ? RED : piece < 0 ? BLUE : 0);
export const isKing = (piece) => piece === KING || piece === -KING;
const crownRow = (side) => (side === RED ? 7 : 0);

/** Position key for repetition: board + side to move. */
export const positionKey = (board, turn) => board.join(',') + (turn === RED ? 'r' : 'b');

/** The standard opening position, Red to move. */
export function newGame() {
  const board = new Int8Array(64);
  for (const sq of DARK) {
    if (rowOf(sq) <= 2) board[sq] = RED * MAN;
    else if (rowOf(sq) >= 5) board[sq] = BLUE * MAN;
  }
  return { board, turn: RED, quiet: 0, seen: [positionKey(board, RED)] };
}

/**
 * Build a state from row strings, TOP row (row 8) first, 8 chars each.
 * '.' empty, 'r'/'R' Red man/king, 'b'/'B' Blue man/king. Pieces on light squares are an error.
 * Returns null if the picture is malformed.
 */
export function parsePosition(rows, turn = RED) {
  if (!Array.isArray(rows) || rows.length !== 8) return null;
  const board = new Int8Array(64);
  const VAL = { '.': 0, r: RED * MAN, R: RED * KING, b: BLUE * MAN, B: BLUE * KING };
  for (let i = 0; i < 8; i++) {
    const line = rows[i];
    if (typeof line !== 'string' || line.length !== 8) return null;
    const r = 7 - i;
    for (let c = 0; c < 8; c++) {
      const v = VAL[line[c]];
      if (v === undefined) return null;
      if (v && (r + c) % 2) return null;
      board[r * 8 + c] = v;
    }
  }
  return { board, turn, quiet: 0, seen: [positionKey(board, turn)] };
}

/** The board as row strings, top row first (the inverse of parsePosition). */
export function boardRows(board) {
  const CH = { 0: '.', 1: 'r', 2: 'R', [-1]: 'b', [-2]: 'B' };
  const rows = [];
  for (let r = 7; r >= 0; r--) {
    let s = '';
    for (let c = 0; c < 8; c++) s += CH[board[r * 8 + c]];
    rows.push(s);
  }
  return rows;
}

// Depth-first search over one piece's jump sequences. `board[from]` has been emptied by the
// caller so a king may land back on its start; captured pieces stay put (they cannot be
// jumped twice or landed on).
function jumpsFrom(board, piece, from, at, path, caps, taken, out) {
  const side = sideOf(piece);
  const dirs = isKing(piece) ? KING_DIRS : MAN_DIRS[side];
  let extended = false;
  for (const d of dirs) {
    const mid = STEP[at * 4 + d];
    const land = JUMP[at * 4 + d];
    if (land < 0) continue;
    const victim = board[mid];
    if (!victim || sideOf(victim) === side || board[land] !== 0 || caps.includes(mid)) continue;
    extended = true;
    path.push(land); caps.push(mid); taken.push(victim);
    if (!isKing(piece) && rowOf(land) === crownRow(side)) {
      out.push({ from, path: path.slice(), captures: caps.slice(), taken: taken.slice(), crowns: true, piece });
    } else {
      jumpsFrom(board, piece, from, land, path, caps, taken, out);
    }
    path.pop(); caps.pop(); taken.pop();
  }
  if (!extended && path.length) {
    out.push({ from, path: path.slice(), captures: caps.slice(), taken: taken.slice(), crowns: false, piece });
  }
}

/**
 * Every legal move for `turn` on `board` (captures only, if any capture exists).
 * Low-level form used by the robot's search; most callers want legalMoves(state).
 */
export function generateMoves(board, turn) {
  const jumps = [];
  for (const sq of DARK) {
    const piece = board[sq];
    if (!piece || sideOf(piece) !== turn) continue;
    board[sq] = 0;
    jumpsFrom(board, piece, sq, sq, [], [], [], jumps);
    board[sq] = piece;
  }
  if (jumps.length) return jumps;
  const steps = [];
  for (const sq of DARK) {
    const piece = board[sq];
    if (!piece || sideOf(piece) !== turn) continue;
    const king = isKing(piece);
    for (const d of king ? KING_DIRS : MAN_DIRS[turn]) {
      const to = STEP[sq * 4 + d];
      if (to < 0 || board[to] !== 0) continue;
      const crowns = !king && rowOf(to) === crownRow(turn);
      steps.push({ from: sq, path: [to], captures: [], taken: [], crowns, piece });
    }
  }
  return steps;
}

/** Legal moves for the side to move in `state`. */
export const legalMoves = (state) => generateMoves(state.board, state.turn);

/** Apply a move to a board IN PLACE (the search uses this with unmakeMove). */
export function makeMove(board, move) {
  board[move.from] = 0;
  for (const c of move.captures) board[c] = 0;
  const to = move.path[move.path.length - 1];
  board[to] = move.crowns ? sideOf(move.piece) * KING : move.piece;
}

/** Undo makeMove on the same board. */
export function unmakeMove(board, move) {
  board[move.path[move.path.length - 1]] = 0;
  move.captures.forEach((c, i) => { board[c] = move.taken[i]; });
  board[move.from] = move.piece;
}

/** A move resets the tie counters when it captures or moves a man (it can never be undone). */
export const isIrreversible = (move) => move.captures.length > 0 || !isKing(move.piece);

/** The state after `move` (which must come from legalMoves(state)). Does not change `state`. */
export function applyMove(state, move) {
  const board = state.board.slice();
  makeMove(board, move);
  const turn = -state.turn;
  const key = positionKey(board, turn);
  const reset = isIrreversible(move);
  return {
    board,
    turn,
    quiet: reset ? 0 : state.quiet + 1,
    seen: reset ? [key] : [...state.seen, key],
  };
}

/**
 * Is the game over?
 * Returns { over: false } or { over: true, winner: RED | BLUE | 0 (tie),
 *   reason: 'noPieces' | 'noMoves' | 'quiet' | 'repeat' }.
 * `moves` may be passed in if the caller already has legalMoves(state).
 */
export function gameStatus(state, moves = legalMoves(state)) {
  if (!moves.length) {
    const any = state.board.some((p) => sideOf(p) === state.turn);
    return { over: true, winner: -state.turn, reason: any ? 'noMoves' : 'noPieces' };
  }
  if (state.quiet >= QUIET_PLIES_TIE) return { over: true, winner: 0, reason: 'quiet' };
  const key = state.seen[state.seen.length - 1];
  if (state.seen.filter((k) => k === key).length >= REPEAT_TIE) return { over: true, winner: 0, reason: 'repeat' };
  return { over: false };
}

/** Would playing `move` win the game outright for the side making it? (robot win policy hook) */
export function wouldWin(state, move) {
  const s = gameStatus(applyMove(state, move));
  return s.over && s.winner === state.turn;
}

/** Name of a move: its squares joined by '-', e.g. 'c3-e5-g7'. */
export const moveName = (move) => [move.from, ...move.path].map(sqName).join('-');

/** The legal move called `name` in `state`, or null. */
export function findMove(state, name, moves = legalMoves(state)) {
  return moves.find((m) => moveName(m) === name) || null;
}

/** Rebuild a game from a list of move names (a save). Returns the state, or null if any move is illegal. */
export function replay(names, start = newGame()) {
  let state = start;
  for (const name of names || []) {
    if (gameStatus(state).over) return null;
    const move = findMove(state, name);
    if (!move) return null;
    state = applyMove(state, move);
  }
  return state;
}

// ---- Tap helpers for the board UI ----

/** Squares holding a piece that has a legal move (the pieces that may glow). */
export const movableSquares = (moves) => [...new Set(moves.map((m) => m.from))];

/** Moves of the piece on `from` whose path starts with the squares already hopped (`done`). */
export function movesVia(moves, from, done = []) {
  return moves.filter((m) => m.from === from && done.every((sq, i) => m.path[i] === sq));
}

/** Next landing squares for the piece on `from` after the hops in `done` (no duplicates). */
export function nextHops(moves, from, done = []) {
  return [...new Set(movesVia(moves, from, done).filter((m) => m.path.length > done.length).map((m) => m.path[done.length]))];
}

/** The complete move for the piece on `from` whose path is exactly `path`, or null. */
export function moveFor(moves, from, path) {
  return moves.find((m) => m.from === from && m.path.length === path.length && path.every((sq, i) => m.path[i] === sq)) || null;
}

/** Count of each side's pieces: { red, blue, redKings, blueKings }. */
export function countPieces(board) {
  const n = { red: 0, blue: 0, redKings: 0, blueKings: 0 };
  for (const sq of DARK) {
    const p = board[sq];
    if (p > 0) { n.red++; if (p === KING) n.redKings++; }
    if (p < 0) { n.blue++; if (p === -KING) n.blueKings++; }
  }
  return n;
}
