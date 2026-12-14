// Loop School — picture bank renderer (PURE: returns SVG markup strings, no DOM). A picture is
// either a Loop Machine picture token (drawn by tokens.js) or a small list of whitelisted shapes
// in a 100 x 100 box (data/school/pictures.json, docs/CONTENT-FORMAT.md section 11). Every number
// is coerced and every color checked here too, so content can never inject markup.
import { tokenSVG, INK, COLORS } from '../machine/tokens.js';

const HEX = /^#[0-9a-fA-F]{6}$/;
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};
const fillOf = (f, fallback = '#FFFFFF') => (typeof f === 'string' && HEX.test(f) ? f : fallback);

function shapeMarkup(s, fill) {
  const f = fillOf(fill || s.fill);
  switch (s.type) {
    case 'circle': return `<circle cx="${num(s.cx)}" cy="${num(s.cy)}" r="${num(s.r)}" fill="${f}"/>`;
    case 'ellipse': return `<ellipse cx="${num(s.cx)}" cy="${num(s.cy)}" rx="${num(s.rx)}" ry="${num(s.ry)}" fill="${f}"/>`;
    case 'rect': return `<rect x="${num(s.x)}" y="${num(s.y)}" width="${num(s.width)}" height="${num(s.height)}" rx="${num(s.rx)}" fill="${f}"/>`;
    case 'polygon': return `<polygon points="${(Array.isArray(s.points) ? s.points : []).map((p) => `${num(p && p[0])},${num(p && p[1])}`).join(' ')}" fill="${f}"/>`;
    default: return '';
  }
}

/**
 * SVG markup (viewBox 0 0 100 100) for a picture. opts.color = a Loop Machine color name
 * ('red', 'blue', ...) that recolors a shape picture (used by turned shape cards); opts.turn =
 * degrees to turn it about the center.
 */
export function pictureSVG(pic, { color = null, turn = 0 } = {}) {
  if (!pic || typeof pic !== 'object') return '';
  if (typeof pic.token === 'string') return tokenSVG(pic.token) || '';
  const fill = color && Object.hasOwn(COLORS, color) ? COLORS[color] : null;
  const body = (Array.isArray(pic.shapes) ? pic.shapes : []).map((s) => shapeMarkup(s || {}, fill)).join('');
  const t = num(turn) ? ` transform="rotate(${num(turn)} 50 50)"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-hidden="true"><g stroke="${INK}" stroke-width="5" stroke-linejoin="round"${t}>${body}</g></svg>`;
}
