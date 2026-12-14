// Board tap help — PURE (no DOM), shared with tools/test-checkers.mjs and tools/test-chess.mjs.
// Used by the checkers board, and (with the options below) by the chess board and the chess
// lesson boards.
//
// On a phone an 8x8 board has squares under 64px (ARCHITECTURE rule 2, board-game exception),
// so a tap is resolved in this order:
//  1. A tap ON a playable square that holds a piece, or on a target square, is that square.
//     Always: a piece the child did not touch is never picked, and never moved.
//  2. Any other tap (a light square, an empty square that is not a target, the board's frame)
//     snaps to the nearest TARGET within SNAP squares of the tap (measured to the target
//     square's edge). Targets are only ever landing squares of the piece the child already
//     lifted, so a snap can only finish a move the child started.
//  3. Two targets about equally near (within TIE squares) -> 'ambiguous': the UI wiggles both
//     and asks "Tap the one you want!" (not a miss).
//
// Coordinates: x = columns from the left edge (0..size), y = rows from the TOP edge (0..size), in
// squares (the board is never rotated). Square numbers are row * size + col with row 0 = bottom
// (rules.js's numbering for 8x8).
//
// Options: `size` (default 8) and `playable(sq)`: the squares pieces stand on. Checkers plays on
// the dark squares only (the default); chess and the chess lessons pass () => true.

export const SNAP = 0.6;
export const TIE = 0.15;

const darkSquare = (sq) => ((sq >> 3) + (sq & 7)) % 2 === 0;

/** Distance (in squares) from the point to the nearest edge of square `sq` (0 inside it). */
export function distToSquare(x, y, sq, size = 8) {
  const left = sq % size;
  const top = size - 1 - Math.floor(sq / size);
  const dx = Math.max(left - x, 0, x - (left + 1));
  const dy = Math.max(top - y, 0, y - (top + 1));
  return Math.hypot(dx, dy);
}

/** The square under the point, or -1 off the board. */
export function squareAt(x, y, size = 8) {
  if (!(x >= 0 && x < size && y >= 0 && y < size)) return -1;
  return (size - 1 - Math.floor(y)) * size + Math.floor(x);
}

/**
 * Resolve a tap.
 *   targets   landing squares that may be snapped to ([] when no piece is lifted)
 *   occupied  sq -> true when a piece stands there
 *   playable  sq -> true for squares pieces can stand on (default: the dark squares, checkers)
 *   size      squares per side (default 8)
 * Returns one of
 *   { kind: 'square', sq }            the tap is on this square (a piece, or a target)
 *   { kind: 'snap', sq }              a near miss that finishes on this target
 *   { kind: 'ambiguous', sqs: [a,b] } two targets equally near
 *   { kind: 'none', sq }              nothing to act on; sq = the square under the tap or -1
 */
export function resolveTap(x, y, { targets = [], occupied = () => false, playable = darkSquare, size = 8 } = {}) {
  const under = squareAt(x, y, size);
  if (under >= 0 && playable(under) && (occupied(under) || targets.includes(under))) return { kind: 'square', sq: under };
  const near = targets
    .map((sq) => ({ sq, d: distToSquare(x, y, sq, size) }))
    .filter((t) => t.d <= SNAP)
    .sort((a, b) => a.d - b.d);
  if (!near.length) return { kind: 'none', sq: under };
  if (near.length > 1 && near[1].d - near[0].d < TIE) return { kind: 'ambiguous', sqs: [near[0].sq, near[1].sq] };
  return { kind: 'snap', sq: near[0].sq };
}
