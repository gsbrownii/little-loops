// Games — original SVG art (strings). Chunky #2B2D42 outlines, bright fills, like the other
// modules. Everything here is fixed markup: nothing from storage or content is interpolated
// (only numbers and the fixed colors below).

const INK = '#2B2D42';
const G = `stroke="${INK}" stroke-linecap="round" stroke-linejoin="round"`;

// Checker colors. The pieces are a true red and a near-black so "Red's turn!" / "Black's turn!"
// match what the child sees. Black gets a light rim so it stands out on the dark squares.
export const PIECE = {
  red: { body: '#E63946', ring: '#B3202D', rim: INK, shine: '#FF9AA2' },
  black: { body: '#2B2D42', ring: '#4A4E69', rim: '#F4F1E8', shine: '#8A8FB0' },
};

const CROWN = 'M30 60 L26 38 L39 48 L50 32 L61 48 L74 38 L70 60 Z';

/** One checker, viewBox 0 0 100 100. color 'red' | 'black'; king adds a gold crown. */
export function checkerSVG(color, king = false) {
  const c = PIECE[color] || PIECE.red;
  return `<svg viewBox="0 0 100 100" aria-hidden="true">`
    + `<circle cx="50" cy="54" r="42" fill="${INK}" opacity="0.25"/>`
    + `<circle cx="50" cy="50" r="42" fill="${c.body}" stroke="${c.rim}" stroke-width="6"/>`
    + `<circle cx="50" cy="50" r="29" fill="none" stroke="${c.ring}" stroke-width="6"/>`
    + `<path d="M26 34 Q32 22 46 18" fill="none" stroke="${c.shine}" stroke-width="6" stroke-linecap="round"/>`
    + (king
      ? `<g ${G}><path d="${CROWN}" fill="#FFD166" stroke-width="5"/><circle cx="50" cy="30" r="4.5" fill="#FFD166" stroke-width="3.5"/></g>`
      : '')
    + '</svg>';
}

/** A small checkerboard with a few checkers (the Checkers tile on the game picker). */
export function checkersTileSVG() {
  let squares = '';
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      squares += `<rect x="${20 + c * 40}" y="${20 + r * 40}" width="40" height="40" fill="${(r + c) % 2 ? '#3A86C8' : '#FFF3D6'}"/>`;
    }
  }
  const piece = (x, y, color, king) => {
    const c = PIECE[color];
    return `<circle cx="${x}" cy="${y + 3}" r="15" fill="${INK}" opacity="0.25"/>`
      + `<circle cx="${x}" cy="${y}" r="15" fill="${c.body}" stroke="${c.rim}" stroke-width="3.5"/>`
      + `<circle cx="${x}" cy="${y}" r="9" fill="none" stroke="${c.ring}" stroke-width="3"/>`
      + (king ? `<path d="M${x - 8} ${y + 5} L${x - 10} ${y - 5} L${x - 4} ${y} L${x} ${y - 8} L${x + 4} ${y} L${x + 10} ${y - 5} L${x + 8} ${y + 5} Z" fill="#FFD166" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/>` : '');
  };
  return `<svg viewBox="0 0 200 200" aria-hidden="true">`
    + `<rect x="16" y="16" width="168" height="168" rx="14" fill="${INK}"/>`
    + squares
    + `<rect x="18" y="18" width="164" height="164" rx="12" fill="none" stroke="${INK}" stroke-width="6"/>`
    + piece(80, 40, 'black') + piece(160, 40, 'black') + piece(120, 80, 'black')
    + piece(40, 160, 'red') + piece(120, 160, 'red') + piece(80, 120, 'red', true)
    + '</svg>';
}

// ---- Chess ----
// Original chunky silhouettes, viewBox 0 0 100 100. White is a true white with an ink outline;
// black is near-black with a light rim (like the black checker), so "White's turn!" /
// "Black's turn!" match what the child sees. The king wears a crown with a ball (no cross).
export const CHESS = {
  white: { body: '#FFFFFF', line: INK, detail: '#B9BCCB' },
  black: { body: '#2B2D42', line: '#F4F1E8', detail: '#8A8FB0' },
};
const BASE = 'M22 88 H78 Q82 88 82 84 V80 Q82 75 77 75 H23 Q18 75 18 80 V84 Q18 88 22 88 Z';
// Piece type (rules.js: 1 pawn .. 6 king) -> [filled shapes, detail lines].
const CHESS_SHAPES = {
  1: [['M38 47 H62 L58 53 Q60 65 70 75 H30 Q40 65 42 53 Z', 'M50 19 A13 13 0 1 1 49.9 19 Z'], []],
  2: [['M32 75 Q31 60 42 50 Q38 47 32 49 Q22 51 20 44 Q18 37 27 31 L42 19 Q44 12 51 11 Q54 15 54 18 Q72 23 74 44 Q76 62 70 75 Z'],
    ['M58 24 Q66 36 64 54', 'M42 31 A3.5 3.5 0 1 1 41.9 31']],
  3: [['M50 19 Q67 32 63 47 Q59 56 50 57 Q41 56 37 47 Q33 32 50 19 Z', 'M43 59 H57 Q57 67 68 75 H32 Q43 67 43 59 Z', 'M50 7 A5.5 5.5 0 1 1 49.9 7 Z'],
    ['M55 30 L46 42', 'M41 58 H59']],
  4: [['M27 23 H38 V31 H45 V23 H55 V31 H62 V23 H73 V40 L66 46 V68 L72 75 H28 L34 68 V46 L27 40 Z'], ['M34 46 H66']],
  5: [['M25 33 L36 55 L40 29 L50 53 L60 29 L64 55 L75 33 L68 66 Q50 61 32 66 Z', 'M32 66 Q50 61 68 66 L71 75 H29 Z',
    'M25 25 A5 5 0 1 1 24.9 25 Z', 'M40 21 A5 5 0 1 1 39.9 21 Z', 'M50 17 A5.5 5.5 0 1 1 49.9 17 Z', 'M60 21 A5 5 0 1 1 59.9 21 Z', 'M75 25 A5 5 0 1 1 74.9 25 Z'], []],
  6: [['M35 48 H65 L61 66 H39 Z', 'M25 48 L22 22 L37 33 L50 15 L63 33 L78 22 L75 48 Z', 'M36 66 H64 L71 75 H29 Z', 'M50 4 A6 6 0 1 1 49.9 4 Z'],
    ['M27 41 H73']],
};

/** One chess piece. type = rules.js type (1 pawn .. 6 king), color 'white' | 'black'. */
export function chessPieceSVG(type, color) {
  const c = CHESS[color] || CHESS.white;
  const [fills, lines] = CHESS_SHAPES[type] || CHESS_SHAPES[1];
  return `<svg viewBox="0 0 100 100" aria-hidden="true">`
    + `<ellipse cx="50" cy="90" rx="32" ry="5" fill="${INK}" opacity="0.22"/>`
    + `<g fill="${c.body}" stroke="${c.line}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round">`
    + [BASE, ...fills].map((d) => `<path d="${d}"/>`).join('')
    + '</g>'
    + (lines.length ? `<g fill="none" stroke="${c.detail}" stroke-width="4" stroke-linecap="round">${lines.map((d) => `<path d="${d}"/>`).join('')}</g>` : '')
    + '</svg>';
}

/** A gold star (lesson boards). */
export function boardStarSVG() {
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><polygon points="50,8 61,36 91,37 67,56 75,86 50,69 25,86 33,56 9,37 39,36" fill="#FFD166" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>`
    + '<path d="M38 40 L44 32" stroke="#FFF6D8" stroke-width="5" stroke-linecap="round"/></svg>';
}

/** A gray rock (lesson boards: pieces cannot stop on it or slide through it). */
export function rockSVG() {
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><g ${G}>`
    + '<path d="M16 78 Q12 60 26 48 Q30 30 48 28 Q66 22 76 40 Q90 50 86 72 Q84 82 72 82 H28 Q18 82 16 78 Z" fill="#A7ADBE" stroke-width="6"/>'
    + '<path d="M34 50 Q40 42 50 42" fill="none" stroke="#D9DCE6" stroke-width="5"/>'
    + '</g></svg>';
}

/** A white knight with two stars (the Lessons card). */
export function lessonsSVG() {
  return '<svg viewBox="0 0 200 200" aria-hidden="true">'
    + `<g transform="translate(40 30) scale(1.4)">${chessPieceSVG(2, 'white').replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g>`
    + `<g transform="translate(130 20) scale(0.5)">${boardStarSVG().replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g>`
    + `<g transform="translate(18 110) scale(0.4)">${boardStarSVG().replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g>`
    + '</svg>';
}

/** A white and a black pawn side by side (the chess "Play a friend" card). */
export function chessFriendsSVG() {
  const inner = (svg) => svg.replace(/^<svg[^>]*>|<\/svg>$/g, '');
  return '<svg viewBox="0 0 200 200" aria-hidden="true">'
    + `<g transform="translate(6 36) scale(1.05)">${inner(chessPieceSVG(1, 'white'))}</g>`
    + `<g transform="translate(90 36) scale(1.05)">${inner(chessPieceSVG(1, 'black'))}</g>`
    + '</svg>';
}

/** A black king in a sparkle (the Puzzles card). */
export function puzzlesSVG() {
  const ray = (a) => `<rect x="96" y="14" width="8" height="26" rx="4" fill="#FFD166" stroke="${INK}" stroke-width="3" transform="rotate(${a} 100 100)"/>`;
  return '<svg viewBox="0 0 200 200" aria-hidden="true">'
    + [0, 45, 90, 135, 180, 225, 270, 315].map(ray).join('')
    + `<g transform="translate(40 34) scale(1.2)">${chessPieceSVG(6, 'black').replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g>`
    + '</svg>';
}

/** A white rook and a black pawn (the Chess tile on the game picker). */
export function chessTileSVG() {
  return `<svg viewBox="0 0 200 200" aria-hidden="true"><g ${G}>`
    + '<ellipse cx="100" cy="182" rx="80" ry="7" fill="#2B2D42" opacity="0.18" stroke="none"/>'
    // rook
    + '<path d="M28 60 H44 V72 H56 V60 H72 V72 H84 V60 H100 V92 L92 100 V150 L104 160 V176 H24 V160 L36 150 V100 L28 92 Z" fill="#FFFFFF" stroke-width="6"/>'
    + '<path d="M36 100 H92" fill="none" stroke-width="5"/>'
    // pawn
    + '<circle cx="146" cy="74" r="20" fill="#2B2D42" stroke-width="6"/>'
    + '<path d="M132 96 H160 L154 108 Q156 136 170 150 L178 160 V176 H114 V160 L122 150 Q136 136 138 108 Z" fill="#2B2D42" stroke-width="6"/>'
    + '<path d="M140 68 Q142 62 148 60" fill="none" stroke="#8A8FB0" stroke-width="4"/>'
    + '</g></svg>';
}

/** Two checkers, side by side, smiling (the "Play a friend" card). */
export function friendsSVG() {
  const face = (x) => `<circle cx="${x - 9}" cy="92" r="4.5" fill="#FFFFFF" stroke="none"/><circle cx="${x + 9}" cy="92" r="4.5" fill="#FFFFFF" stroke="none"/>`
    + `<path d="M${x - 12} 108 Q${x} 120 ${x + 12} 108" fill="none" stroke="#FFFFFF" stroke-width="5"/>`;
  return `<svg viewBox="0 0 200 200" aria-hidden="true"><g ${G}>`
    + '<ellipse cx="100" cy="168" rx="84" ry="8" fill="#2B2D42" opacity="0.18" stroke="none"/>'
    + `<circle cx="60" cy="100" r="44" fill="${PIECE.red.body}" stroke-width="6"/>`
    + `<circle cx="140" cy="100" r="44" fill="${PIECE.black.body}" stroke="${INK}" stroke-width="6"/>`
    + `<circle cx="140" cy="100" r="38" fill="none" stroke="${PIECE.black.rim}" stroke-width="4"/>`
    + face(60) + face(140)
    + '</g></svg>';
}
