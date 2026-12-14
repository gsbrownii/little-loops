// Chess rules — PURE functions, no DOM.
// Shared by the game (the Games module) and tools/test-chess.mjs, so the game and the tests
// can never disagree about what a legal move is. Written from scratch for Little Loops.
//
// Rules: FIDE movement rules, all of them: castling (the right is still held, the squares
// between are empty, the king is not in check and does not pass through or land on an attacked
// square), en passant (only right after the double step), promotion to queen, rook, bishop or
// knight (also with a capture), check, checkmate and stalemate.
// Draws are AUTOMATIC (children cannot "claim"; a documented simplification of FIDE 9.2/9.3):
//  - stalemate,
//  - insufficient material: no pawns, rooks or queens, and at most one knight or bishop on the
//    board, or only bishops that all stand on the same square color,
//  - 50 moves each (FIFTY_PLIES plies) with no capture and no pawn move,
//  - the same position for the 3rd time (same pieces, side to move, castling rights, and the
//    en passant square only when an en passant capture is really legal).
// A checkmate on the move that reaches 50 moves still wins (it is checked first).
//
// Squares: sq = row * 8 + col, row 0 is the BOTTOM row (White's back row), col 0 is file a,
// the same numbering as checkers/rules.js. Names are algebraic: 'a1' (sq 0) .. 'h8' (sq 63).
//
// Piece values on the board: 0 empty, +type White, -type Black, with the types
// PAWN 1, KNIGHT 2, BISHOP 3, ROOK 4, QUEEN 5, KING 6.
//
// State (treat as immutable; applyMove returns a new one):
//   { board: Int8Array(64), turn: WHITE | BLACK, castle: bits (1 White short, 2 White long,
//     4 Black short, 8 Black long), ep: the square a pawn just skipped (or -1),
//     half: plies since a capture or pawn move, full: move number (FEN),
//     seen: string[] position keys since the last capture / pawn move / castling-right change
//       (incl. the current one) }
// A state is also a "position" for the low-level functions (they only use board, turn, castle,
// ep), which the robot's search changes in place with makeMove / unmakeMove.
//
// Move:
//   { from, to, piece: moving piece value, captured: captured piece value (0 for none),
//     capSq: square of the captured piece (-1 for none; differs from `to` for en passant),
//     promo: new piece TYPE (0 for none), flag: QUIET | DOUBLE | EN_PASSANT | CASTLE }
// A move is named in UCI style: 'e2e4', 'e1g1' (castling is the king's move), 'e7e8q'.

export const SIZE = 8;
export const WHITE = 1;
export const BLACK = -1;
export const PAWN = 1;
export const KNIGHT = 2;
export const BISHOP = 3;
export const ROOK = 4;
export const QUEEN = 5;
export const KING = 6;
export const FIFTY_PLIES = 100;
export const REPEAT_DRAW = 3;

export const QUIET = 0;
export const DOUBLE = 1;
export const EN_PASSANT = 2;
export const CASTLE = 3;

/** The pieces a pawn may become, queen first (the order of the promotion picker). */
export const PROMOTIONS = [QUEEN, ROOK, BISHOP, KNIGHT];
const PROMO_CHAR = { [KNIGHT]: 'n', [BISHOP]: 'b', [ROOK]: 'r', [QUEEN]: 'q' };
const FEN_CHAR = ['', 'p', 'n', 'b', 'r', 'q', 'k'];

export const rowOf = (sq) => sq >> 3;
export const colOf = (sq) => sq & 7;
export const sqName = (sq) => 'abcdefgh'[colOf(sq)] + (rowOf(sq) + 1);
export function sqFromName(name) {
  const m = /^([a-h])([1-8])$/.exec(String(name));
  if (!m) return -1;
  return (Number(m[2]) - 1) * 8 + 'abcdefgh'.indexOf(m[1]);
}
/** Square color: true on light squares (h1 is light, a1 is dark). */
export const isLightSquare = (sq) => (rowOf(sq) + colOf(sq)) % 2 === 1;

export const sideOf = (piece) => (piece > 0 ? WHITE : piece < 0 ? BLACK : 0);
export const typeOf = (piece) => (piece < 0 ? -piece : piece);

// ---- Lookup tables ----

const KNIGHT_STEPS = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KING_STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
// Ray directions: 0-3 straight (rook), 4-7 diagonal (bishop).
const RAY_DIRS = KING_STEPS;

/** KNIGHT_TO[sq] / KING_TO[sq]: the squares a knight / king on sq reaches. RAYS[sq][d]: squares along direction d, nearest first. */
const KNIGHT_TO = [];
const KING_TO = [];
const RAYS = [];
for (let sq = 0; sq < 64; sq++) {
  const r = rowOf(sq), c = colOf(sq);
  const inside = (rr, cc) => rr >= 0 && rr < 8 && cc >= 0 && cc < 8;
  KNIGHT_TO.push(KNIGHT_STEPS.filter(([dr, dc]) => inside(r + dr, c + dc)).map(([dr, dc]) => (r + dr) * 8 + c + dc));
  KING_TO.push(KING_STEPS.filter(([dr, dc]) => inside(r + dr, c + dc)).map(([dr, dc]) => (r + dr) * 8 + c + dc));
  RAYS.push(RAY_DIRS.map(([dr, dc]) => {
    const ray = [];
    for (let k = 1; inside(r + dr * k, c + dc * k); k++) ray.push((r + dr * k) * 8 + c + dc * k);
    return ray;
  }));
}
const STRAIGHT = [0, 1, 2, 3];
const DIAGONAL = [4, 5, 6, 7];
const ALL_DIRS = [0, 1, 2, 3, 4, 5, 6, 7];

// Castling: bit -> [king from, king to, rook from, rook to, squares that must be empty, squares the king crosses].
const CASTLES = [
  { bit: 1, side: WHITE, kFrom: 4, kTo: 6, rFrom: 7, rTo: 5, empty: [5, 6], safe: [4, 5, 6] },
  { bit: 2, side: WHITE, kFrom: 4, kTo: 2, rFrom: 0, rTo: 3, empty: [1, 2, 3], safe: [4, 3, 2] },
  { bit: 4, side: BLACK, kFrom: 60, kTo: 62, rFrom: 63, rTo: 61, empty: [61, 62], safe: [60, 61, 62] },
  { bit: 8, side: BLACK, kFrom: 60, kTo: 58, rFrom: 56, rTo: 59, empty: [57, 58, 59], safe: [60, 59, 58] },
];
/** castle &= CASTLE_KEEP[from] & CASTLE_KEEP[to]: a king or rook leaving home, or a rook taken at home, ends the right. */
const CASTLE_KEEP = new Uint8Array(64).fill(15);
CASTLE_KEEP[4] = 15 & ~3; CASTLE_KEEP[0] = 15 & ~2; CASTLE_KEEP[7] = 15 & ~1;
CASTLE_KEEP[60] = 15 & ~12; CASTLE_KEEP[56] = 15 & ~8; CASTLE_KEEP[63] = 15 & ~4;

// ---- Attacks ----

/** Is square `sq` attacked by a piece of side `by`? */
export function isAttacked(board, sq, by) {
  // Pawns: a pawn of `by` attacks diagonally forward, so it stands one row "behind" sq.
  const r = rowOf(sq), c = colOf(sq);
  const pr = r - by;
  if (pr >= 0 && pr < 8) {
    if (c > 0 && board[pr * 8 + c - 1] === by * PAWN) return true;
    if (c < 7 && board[pr * 8 + c + 1] === by * PAWN) return true;
  }
  for (const t of KNIGHT_TO[sq]) if (board[t] === by * KNIGHT) return true;
  for (const t of KING_TO[sq]) if (board[t] === by * KING) return true;
  const rays = RAYS[sq];
  for (let d = 0; d < 8; d++) {
    const slider = d < 4 ? by * ROOK : by * BISHOP;
    for (const t of rays[d]) {
      const p = board[t];
      if (!p) continue;
      if (p === slider || p === by * QUEEN) return true;
      break;
    }
  }
  return false;
}

/** The square of `side`'s king, or -1. */
export function findKing(board, side) {
  const k = side * KING;
  for (let sq = 0; sq < 64; sq++) if (board[sq] === k) return sq;
  return -1;
}

/** Is the side to move in check? */
export const inCheck = (pos) => isAttacked(pos.board, findKing(pos.board, pos.turn), -pos.turn);

// ---- Move generation ----

const mk = (from, to, piece, captured, capSq, promo, flag) => ({ from, to, piece, captured, capSq, promo, flag });

function addPawnMove(out, from, to, piece, captured, promoRow) {
  const capSq = captured ? to : -1;
  if (rowOf(to) === promoRow) {
    for (const t of PROMOTIONS) out.push(mk(from, to, piece, captured, capSq, t, QUIET));
  } else out.push(mk(from, to, piece, captured, capSq, 0, QUIET));
}

/**
 * Pseudo-legal moves for the side to move (they may leave the own king in check; castling is
 * already fully checked). `noisy` = only captures and promotions (the robot's quiescence search).
 * Low-level: most callers want legalMoves(state).
 */
export function pseudoMoves(pos, noisy = false) {
  const { board, turn, ep } = pos;
  const out = [];
  const promoRow = turn === WHITE ? 7 : 0;
  const startRow = turn === WHITE ? 1 : 6;
  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq];
    if (p * turn <= 0) continue;
    const type = p * turn;
    if (type === PAWN) {
      const fwd = sq + 8 * turn;
      const c = colOf(sq);
      if (board[fwd] === 0 && (!noisy || rowOf(fwd) === promoRow)) {
        addPawnMove(out, sq, fwd, p, 0, promoRow);
        if (!noisy && rowOf(sq) === startRow && board[fwd + 8 * turn] === 0) out.push(mk(sq, fwd + 8 * turn, p, 0, -1, 0, DOUBLE));
      }
      for (const dc of [-1, 1]) {
        if (c + dc < 0 || c + dc > 7) continue;
        const t = fwd + dc;
        if (board[t] * turn < 0) addPawnMove(out, sq, t, p, board[t], promoRow);
        else if (t === ep && board[t] === 0 && board[sq + dc] === -p) out.push(mk(sq, t, p, -p, sq + dc, 0, EN_PASSANT));
      }
    } else if (type === KNIGHT || type === KING) {
      for (const t of (type === KNIGHT ? KNIGHT_TO : KING_TO)[sq]) {
        const q = board[t];
        if (q * turn > 0 || (noisy && !q)) continue;
        out.push(mk(sq, t, p, q, q ? t : -1, 0, QUIET));
      }
      if (type === KING && !noisy) addCastles(pos, sq, out);
    } else {
      const dirs = type === ROOK ? STRAIGHT : type === BISHOP ? DIAGONAL : ALL_DIRS;
      const rays = RAYS[sq];
      for (const d of dirs) {
        for (const t of rays[d]) {
          const q = board[t];
          if (q * turn > 0) break;
          if (q || !noisy) out.push(mk(sq, t, p, q, q ? t : -1, 0, QUIET));
          if (q) break;
        }
      }
    }
  }
  return out;
}

function addCastles(pos, sq, out) {
  const { board, turn, castle } = pos;
  for (const cs of CASTLES) {
    if (cs.side !== turn || !(castle & cs.bit) || sq !== cs.kFrom || board[cs.rFrom] !== turn * ROOK) continue;
    if (!cs.empty.every((t) => board[t] === 0)) continue;
    if (cs.safe.some((t) => isAttacked(board, t, -turn))) continue;
    out.push(mk(cs.kFrom, cs.kTo, turn * KING, 0, -1, 0, CASTLE));
  }
}

const castleOf = (m) => CASTLES.find((cs) => cs.kTo === m.to && cs.kFrom === m.from);

/** Move the pieces on `board` IN PLACE (no turn / castling / en passant bookkeeping). */
export function movePieces(board, m) {
  board[m.from] = 0;
  if (m.capSq >= 0) board[m.capSq] = 0;
  board[m.to] = m.promo ? sideOf(m.piece) * m.promo : m.piece;
  if (m.flag === CASTLE) {
    const cs = castleOf(m);
    board[cs.rFrom] = 0;
    board[cs.rTo] = sideOf(m.piece) * ROOK;
  }
}

/** Undo movePieces on the same board. */
export function unmovePieces(board, m) {
  if (m.flag === CASTLE) {
    const cs = castleOf(m);
    board[cs.rTo] = 0;
    board[cs.rFrom] = sideOf(m.piece) * ROOK;
  }
  board[m.to] = 0;
  if (m.capSq >= 0) board[m.capSq] = m.captured;
  board[m.from] = m.piece;
}

/** Would `m` (pseudo-legal for pos.turn) leave the mover's own king attacked? `kingSq` = that king before the move. */
export function leavesKingAttacked(board, m, kingSq) {
  movePieces(board, m);
  const side = sideOf(m.piece);
  const k = m.piece === side * KING ? m.to : kingSq;
  const bad = isAttacked(board, k, -side);
  unmovePieces(board, m);
  return bad;
}

/** Legal moves of a position (low-level form of legalMoves; also used by the robot). */
export function generateMoves(pos, noisy = false) {
  const kingSq = findKing(pos.board, pos.turn);
  return pseudoMoves(pos, noisy).filter((m) => !leavesKingAttacked(pos.board, m, kingSq));
}

/** Legal moves for the side to move in `state`. */
export const legalMoves = (state) => generateMoves(state);

/**
 * Play `m` on a position IN PLACE (the search uses this with unmakeMove).
 * Returns what unmakeMove needs.
 */
export function makeMove(pos, m) {
  const undo = { castle: pos.castle, ep: pos.ep };
  movePieces(pos.board, m);
  pos.castle &= CASTLE_KEEP[m.from] & CASTLE_KEEP[m.to];
  pos.ep = m.flag === DOUBLE ? (m.from + m.to) >> 1 : -1;
  pos.turn = -pos.turn;
  return undo;
}

/** Undo makeMove on the same position. */
export function unmakeMove(pos, m, undo) {
  pos.turn = -pos.turn;
  pos.castle = undo.castle;
  pos.ep = undo.ep;
  unmovePieces(pos.board, m);
}

// ---- Positions ----

/** Can the side to move really capture en passant? (Only then does the ep square count for repetition.) */
function epCapturable(pos) {
  if (pos.ep < 0) return false;
  const kingSq = findKing(pos.board, pos.turn);
  return pseudoMoves(pos, true).some((m) => m.flag === EN_PASSANT && !leavesKingAttacked(pos.board, m, kingSq));
}

/** Position key for repetition: pieces, side to move, castling rights, and a capturable en passant square. */
export const positionKey = (pos) => `${pos.board.join(',')}|${pos.turn}|${pos.castle}|${epCapturable(pos) ? pos.ep : -1}`;

function makeState(board, turn, castle, ep, half, full) {
  const s = { board, turn, castle, ep, half, full, seen: [] };
  s.seen = [positionKey(s)];
  return s;
}

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/**
 * Build a state from FEN. Returns null for a malformed or impossible position: not exactly one
 * king each, a pawn on the first or last row, the side not to move in check, a castling right
 * without its king and rook at home, or an en passant square with no pawn that just moved two.
 */
export function parseFEN(fen) {
  const parts = String(fen).trim().split(/\s+/);
  if (parts.length < 4 || parts.length > 6) return null;
  const [place, side, rights, epName, halfS = '0', fullS = '1'] = parts;
  const rows = place.split('/');
  if (rows.length !== 8) return null;
  const board = new Int8Array(64);
  for (let i = 0; i < 8; i++) {
    const r = 7 - i;
    let c = 0;
    for (const ch of rows[i]) {
      if (/[1-8]/.test(ch)) { c += Number(ch); continue; }
      const t = FEN_CHAR.indexOf(ch.toLowerCase());
      if (t < 1 || c > 7) return null;
      board[r * 8 + c] = ch === ch.toLowerCase() ? -t : t;
      c++;
    }
    if (c !== 8) return null;
  }
  if (side !== 'w' && side !== 'b') return null;
  const turn = side === 'w' ? WHITE : BLACK;
  if (board.filter((p) => p === KING).length !== 1 || board.filter((p) => p === -KING).length !== 1) return null;
  for (let c = 0; c < 8; c++) if (typeOf(board[c]) === PAWN || typeOf(board[56 + c]) === PAWN) return null;
  if (isAttacked(board, findKing(board, -turn), turn)) return null;
  if (!/^(-|K?Q?k?q?)$/.test(rights) || rights === '') return null;
  let castle = 0;
  for (const [ch, bit] of [['K', 1], ['Q', 2], ['k', 4], ['q', 8]]) {
    if (!rights.includes(ch)) continue;
    const cs = CASTLES.find((x) => x.bit === bit);
    if (board[cs.kFrom] !== cs.side * KING || board[cs.rFrom] !== cs.side * ROOK) return null;
    castle |= bit;
  }
  let ep = -1;
  if (epName !== '-') {
    ep = sqFromName(epName);
    if (ep < 0 || rowOf(ep) !== (turn === WHITE ? 5 : 2)) return null;
    // The pawn that just moved two stands in front of ep (seen from its side), the squares it crossed are empty.
    if (board[ep - 8 * turn] !== -turn * PAWN || board[ep] !== 0 || board[ep + 8 * turn] !== 0) return null;
  }
  const half = Number(halfS), full = Number(fullS);
  if (!Number.isInteger(half) || half < 0 || !Number.isInteger(full) || full < 1) return null;
  return makeState(board, turn, castle, ep, half, full);
}

/** FEN of a state (the en passant square is written whenever a pawn just moved two). */
export function toFEN(state) {
  const rows = [];
  for (let r = 7; r >= 0; r--) {
    let s = '';
    let gap = 0;
    for (let c = 0; c < 8; c++) {
      const p = state.board[r * 8 + c];
      if (!p) { gap++; continue; }
      if (gap) { s += gap; gap = 0; }
      const ch = FEN_CHAR[typeOf(p)];
      s += p > 0 ? ch.toUpperCase() : ch;
    }
    if (gap) s += gap;
    rows.push(s);
  }
  const rights = [['K', 1], ['Q', 2], ['k', 4], ['q', 8]].filter(([, b]) => state.castle & b).map(([ch]) => ch).join('') || '-';
  return `${rows.join('/')} ${state.turn === WHITE ? 'w' : 'b'} ${rights} ${state.ep >= 0 ? sqName(state.ep) : '-'} ${state.half} ${state.full}`;
}

/** The standard opening position, White to move. */
export const newGame = () => parseFEN(START_FEN);

/** A move resets the repetition list when it can never be undone: a capture, a pawn move, or a lost castling right. */
function isIrreversible(state, m, castleAfter) {
  return m.captured !== 0 || typeOf(m.piece) === PAWN || castleAfter !== state.castle;
}

/** The state after `move` (which must come from legalMoves(state)). Does not change `state`. */
export function applyMove(state, move) {
  const pos = { board: state.board.slice(), turn: state.turn, castle: state.castle, ep: state.ep };
  makeMove(pos, move);
  const reset = move.captured !== 0 || typeOf(move.piece) === PAWN;
  const key = positionKey(pos);
  return {
    ...pos,
    half: reset ? 0 : state.half + 1,
    full: state.full + (state.turn === BLACK ? 1 : 0),
    seen: isIrreversible(state, move, pos.castle) ? [key] : [...state.seen, key],
  };
}

/** True when neither side can ever checkmate (see the header). */
export function insufficientMaterial(board) {
  const minors = [];
  for (let sq = 0; sq < 64; sq++) {
    const t = typeOf(board[sq]);
    if (t === PAWN || t === ROOK || t === QUEEN) return false;
    if (t === KNIGHT || t === BISHOP) minors.push({ t, light: isLightSquare(sq) });
  }
  if (minors.length <= 1) return true;
  return minors.every((m) => m.t === BISHOP && m.light === minors[0].light);
}

/**
 * Is the game over?
 * Returns { over: false, check } or { over: true, winner: WHITE | BLACK | 0 (draw), check,
 *   reason: 'checkmate' | 'stalemate' | 'material' | 'fifty' | 'repeat' }.
 * `moves` may be passed in if the caller already has legalMoves(state).
 */
export function gameStatus(state, moves = legalMoves(state)) {
  const check = inCheck(state);
  if (!moves.length) {
    return check
      ? { over: true, winner: -state.turn, reason: 'checkmate', check }
      : { over: true, winner: 0, reason: 'stalemate', check };
  }
  if (insufficientMaterial(state.board)) return { over: true, winner: 0, reason: 'material', check };
  if (state.half >= FIFTY_PLIES) return { over: true, winner: 0, reason: 'fifty', check };
  const key = state.seen[state.seen.length - 1];
  if (state.seen.filter((k) => k === key).length >= REPEAT_DRAW) return { over: true, winner: 0, reason: 'repeat', check };
  return { over: false, check };
}

/** Does `move` checkmate (the robot win policy hook: the only way to win at chess)? */
export function wouldMate(state, move) {
  const pos = { board: state.board.slice(), turn: state.turn, castle: state.castle, ep: state.ep };
  makeMove(pos, move);
  return generateMoves(pos).length === 0 && inCheck(pos);
}

/** Same as wouldMate, named like checkers/rules.js wouldWin so the shared game flow reads the same. */
export const wouldWin = wouldMate;

/** Every move that checkmates at once (puzzle validator, robot filter). */
export const matingMoves = (state, moves = legalMoves(state)) => moves.filter((m) => wouldMate(state, m));

/** Name of a move: 'e2e4', 'e7e8q'. */
export const moveName = (m) => sqName(m.from) + sqName(m.to) + (m.promo ? PROMO_CHAR[m.promo] : '');

/** The legal move called `name` in `state`, or null. */
export function findMove(state, name, moves = legalMoves(state)) {
  return moves.find((m) => moveName(m) === name) || null;
}

/** Rebuild a game from a list of move names (a save). Returns the state, or null if any move is illegal. */
export function replay(names, start = newGame()) {
  let state = start;
  for (const name of names || []) {
    if (typeof name !== 'string') return null;
    const moves = legalMoves(state);
    if (gameStatus(state, moves).over) return null;
    const move = findMove(state, name, moves);
    if (!move) return null;
    state = applyMove(state, move);
  }
  return state;
}

// ---- Tap helpers for the board UI ----

/** Squares holding a piece that has a legal move (the pieces that may glow). */
export const movableSquares = (moves) => [...new Set(moves.map((m) => m.from))];

/** Squares the piece on `from` may go to (each once, also when there are 4 promotion moves). */
export const targetsOf = (moves, from) => [...new Set(moves.filter((m) => m.from === from).map((m) => m.to))];

/** The legal moves from `from` to `to`: one, or the 4 promotion choices (queen first), or none. */
export const movesBetween = (moves, from, to) => moves.filter((m) => m.from === from && m.to === to);

/** The pieces each side has captured so far, from the start position: { white: [types], black: [types] } (for the player strips). */
export function capturedPieces(moves) {
  const out = { white: [], black: [] };
  for (const m of moves) if (m.captured) (m.piece > 0 ? out.white : out.black).push(typeOf(m.captured));
  return out;
}
