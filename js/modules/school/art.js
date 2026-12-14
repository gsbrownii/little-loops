// Loop School — original picker art (PURE: SVG markup strings, no DOM). Simple shapes only.
import { INK } from '../machine/tokens.js';

const svg = (body, vb = '0 0 100 100') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" aria-hidden="true"><g stroke="${INK}" stroke-width="4" stroke-linejoin="round" stroke-linecap="round">${body}</g></svg>`;

const dot = (x, y, r, fill) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
const leaf = (x, y, rot, fill = '#3DDC97') =>
  `<path d="M0 0 C10 -14 30 -14 36 0 C30 12 10 12 0 0 Z" transform="translate(${x} ${y}) rotate(${rot})" fill="${fill}"/>`;

/** A band's plant: 1 leaf = a seed just sprouting, 2+ leaves = a sprout. */
export function bandArt(leaves) {
  const soil = '<path d="M8 82 Q50 66 92 82 L92 94 L8 94 Z" fill="#B5793C"/>';
  if (leaves <= 1) {
    return svg(`${soil}<ellipse cx="50" cy="74" rx="14" ry="10" fill="#E0A92E"/>`
      + '<path d="M50 66 Q50 54 54 46" fill="none" stroke-width="5"/>'
      + leaf(54, 46, -40));
  }
  return svg(`${soil}<path d="M50 80 Q50 50 50 22" fill="none" stroke-width="5"/>`
    + leaf(50, 50, -150) + leaf(50, 40, -30) + (leaves > 2 ? leaf(50, 26, -80) : '')
    + dot(50, 20, 7, '#FF8FAB'));
}

const ICONS = {
  count: () => [20, 50, 80].map((x) => dot(x, 52, 13, '#FF4D4D')).join('')
    + [20, 50, 80].map((x) => `<path d="M${x} 39 Q${x + 3} 31 ${x + 8} 29" fill="none" stroke-width="3"/>`).join(''),
  more: () => [14, 36, 58, 80].map((x) => dot(x, 32, 9, '#4CC9F0')).join('') + [14, 36].map((x) => dot(x, 70, 9, '#FF9F1C')).join(''),
  shapes: () => '<polygon points="26,18 46,54 6,54" fill="#2DBE60"/>' + dot(72, 36, 18, '#3A7BFF')
    + '<rect x="32" y="62" width="34" height="30" rx="3" fill="#FF4D4D"/>',
  add: () => dot(16, 50, 11, '#FF8FAB') + dot(40, 50, 11, '#FF8FAB')
    + '<path d="M56 50 H72 M64 42 V58" fill="none" stroke-width="6"/>' + dot(86, 50, 11, '#9B5DE5'),
  pattern: () => dot(14, 50, 10, '#FF4D4D') + '<rect x="28" y="40" width="20" height="20" rx="3" fill="#3A7BFF"/>'
    + dot(62, 50, 10, '#FF4D4D') + '<rect x="76" y="40" width="20" height="20" rx="3" fill="#3A7BFF" stroke-dasharray="5 5" fill-opacity="0.25"/>',
  sequence: () => [6, 38].map((x, i) => `<rect x="${x}" y="34" width="26" height="32" rx="6" fill="#FFFFFF"/>${dot(x + 13, 50, 4 + i, INK)}`).join('')
    + '<rect x="70" y="34" width="26" height="32" rx="6" fill="#FFD166" stroke-dasharray="6 5"/>',
  sub: () => dot(16, 50, 11, '#FF9F1C') + dot(40, 50, 11, '#FF9F1C') + `<g opacity="0.4">${dot(64, 50, 11, '#FF9F1C')}</g>`
    + '<path d="M72 30 L90 18 M82 16 L90 18 L88 26" fill="none" stroke-width="4"/>',
  maketen: () => {
    let out = '<rect x="6" y="28" width="88" height="44" rx="4" fill="#FFFFFF"/>';
    for (let i = 0; i < 10; i++) {
      const x = 6 + 8.8 + (i % 5) * 17.6;
      const y = 28 + 11 + Math.floor(i / 5) * 22;
      out += i < 7 ? dot(x, y, 6, '#FF4D4D') : '';
    }
    return out + '<path d="M41.2 28 V72 M58.8 28 V72 M23.6 28 V72 M76.4 28 V72 M6 50 H94" fill="none" stroke-width="2"/>';
  },
  compare: () => [0, 1, 2, 3, 4].map((i) => dot(22, 86 - i * 17, 7, '#4CC9F0')).join('')
    + [0, 1].map((i) => dot(72, 86 - i * 17, 7, '#FF8FAB')).join(''),
  numberline: () => '<path d="M6 66 H94" fill="none" stroke-width="5"/>'
    + [10, 30, 50, 70, 90].map((x) => `<path d="M${x} 58 V74" fill="none" stroke-width="3"/>`).join('')
    + '<path d="M70 50 L62 34 A12 12 0 1 1 78 34 Z" fill="#FFD166"/>',
  tens: () => {
    let out = '';
    for (let i = 0; i < 5; i++) out += `<rect x="14" y="${10 + i * 16}" width="22" height="16" fill="#3DDC97"/>`;
    for (let i = 0; i < 3; i++) out += `<rect x="${50 + i * 15}" y="74" width="14" height="14" fill="#FFD166"/>`;
    return out;
  },
};

/** The small picture on a skill card (by generator). */
export function skillArt(gen) {
  return svg((ICONS[gen] || ICONS.count)());
}

/** A marble (filled) or an empty slot. */
export function marbleSVG(color) {
  return svg(color
    ? `${dot(50, 50, 40, color)}<circle cx="36" cy="36" r="11" fill="#FFFFFF" fill-opacity="0.65" stroke="none"/>`
    : '<circle cx="50" cy="50" r="38" fill="#FFFFFF" fill-opacity="0.55" stroke-dasharray="10 8" stroke-width="5"/>');
}

/** The sticker earned for a full jar. */
export function stickerSVG() {
  return svg('<circle cx="50" cy="50" r="44" fill="#FFD166"/><polygon points="50,18 59,40 82,41 64,56 70,79 50,66 30,79 36,56 18,41 41,40" fill="#FF9F1C"/>');
}

/** Marble colors, one per jar step. */
export const MARBLE_COLORS = ['#4CC9F0', '#B58CF5', '#FF8FAB'];
