// Story Maker - shared screen helpers: every fixed line the screens say, the card pictures and the
// cast / place thumbnails (drawn by scene.js renderStage with the Story Movie default colors).
// DOM-free strings only (the screens turn them into elements), so nothing here touches the page.
import { renderStage } from '../coloring/scene.js';
import { sceneCast } from '../story/cast.js';

/** Every fixed line the Story Maker screens say (the say menu and openers come from data/maker/lines.json). */
export const SAY = {
  pick: 'Make a new movie, or pick one of yours!',
  full: 'No room for a new movie. Ask a grown-up!',
  deleteMode: 'Tap a movie to delete it.',
  place: 'Pick a place!',
  animal: 'Pick an animal!',
  wear: 'Pick something to wear!',
  nothing: 'Nothing to wear!',
  more: 'Pick another animal, or tap the green arrow!',
  editor: 'Add cards, then tap the green play button!',
  who: 'Tap an animal to pick who moves!',
  walkSpot: 'Tap where to walk!',
  sayMenu: 'Pick something to say!',
  stripFull: 'The strip is full!',
  makeRoom: 'Tap the glowing card, then the trash!',
  tooManyMoves: 'Too many moves! Make the repeat smaller.',
  loopSmaller: 'Tap the glowing card to change it!',
  menuDone: 'Tap the green check when you are done!',
  sceneDel: 'Tap the trash again to take this part out!',
  notReady: 'Ask a grown-up for help!',
  empty: 'Put a card in the strip first!',
  hint: 'Try this! Tap the glowing card.',
  again: 'Change the cards and play again!',
  together: 'Together!',
  apart: 'One after the other!',
  scenes: 'Pick a part, or add a new place!',
  newPlace: 'Pick a place for the next part!',
};

/** What a card says when it lands in the strip (walk and say open their own pickers instead). */
export const CARD_SAY = {
  jump: 'Jump!',
  wave: 'Wave!',
  wait: 'Wait!',
  repeat2: 'Repeat two times!',
  repeat3: 'Repeat three times!',
};

/** Accessible names (grown-ups and screen readers; never spoken). */
export const CARD_LABEL = {
  walk: 'Walk to a spot', // not spoken
  jump: 'Jump', // not spoken
  wave: 'Wave', // not spoken
  say: 'Say something', // not spoken
  wait: 'Wait', // not spoken
  repeat: 'Repeat', // not spoken
};

export const CARD_COLORS = {
  walk: '#7FD8F6', jump: '#7FE0B5', wave: '#FFE08A', say: '#FFB3C7', wait: '#D9CCF5', repeat: '#FFD5A1',
};

const INK = '#2B2D42';
const S = `fill="none" stroke="${INK}" stroke-linecap="round" stroke-linejoin="round"`;

/** Small pictures for the say lines (data/maker/lines.json `icon`), drawn in a 48 x 48 box. */
export const LINE_ICONS = {
  wave: `<path d="M17 40 C11 36 9 29 10 22 L12 14 C12.6 11.4 16.4 11.8 16.3 14.5 L16 22 L18 9 C18.5 6.3 22.5 6.6 22.4 9.4 L21.8 21 L24.5 7.5 C25 4.8 29 5.3 28.8 8 L27.6 21.5 L31 11 C31.8 8.4 35.6 9.3 35 12 L32 25 L36 20.5 C38 18.4 41 20.5 39.6 23 L33 34 C30 39 23 43 17 40 Z" fill="#FFD9B0" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`,
  smile: `<circle cx="24" cy="24" r="18" fill="#FFD166" stroke="${INK}" stroke-width="3.5"/><circle cx="18" cy="20" r="2.6" fill="${INK}"/><circle cx="30" cy="20" r="2.6" fill="${INK}"/><path d="M15 28 Q24 37 33 28" ${S} stroke-width="3.5"/>`,
  heart: `<path d="M24 41 C9 31 5 21 10 14 C14 8.5 21 9.5 24 15.5 C27 9.5 34 8.5 38 14 C43 21 39 31 24 41 Z" fill="#FF6B6B" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>`,
  question: `<circle cx="24" cy="24" r="19" fill="#4CC9F0" stroke="${INK}" stroke-width="3.5"/><path d="M17.5 18.5 C17.5 11 30.5 11 30.5 18.5 C30.5 23.5 24 23.5 24 29" ${S} stroke-width="4.5"/><circle cx="24" cy="35.5" r="2.8" fill="${INK}"/>`,
  star: `<polygon points="24,4 29.6,16.6 43.4,17.9 33,27.1 36,40.6 24,33.6 12,40.6 15,27.1 4.6,17.9 18.4,16.6" fill="#FFD166" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>`,
  food: `<path d="M24 15 C18 10 8 12 8 24 C8 35 16 43 24 39 C32 43 40 35 40 24 C40 12 30 10 24 15 Z" fill="#FF6B6B" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/><path d="M24 15 C24 11 25 8 28 5" ${S} stroke-width="3.5"/><path d="M27 9 C31 5 36 6 37 8 C34 11 30 11 27 9 Z" fill="#3DDC97" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/>`,
  ball: `<circle cx="24" cy="24" r="18" fill="#FFFFFF"/><path d="M24 6 C14 12 14 36 24 42 C18 34 18 14 24 6 Z" fill="#FF6B6B"/><path d="M24 6 C34 12 34 36 24 42 C30 34 30 14 24 6 Z" fill="#4CC9F0"/><path d="M7.5 19 C17 23 31 23 40.5 19" fill="none" stroke="#FFD166" stroke-width="4"/><circle cx="24" cy="24" r="18" fill="none" stroke="${INK}" stroke-width="3.5"/>`,
  moon: `<path d="M30 6 C18 7 10 16 10 26 C10 36 19 43 29 42 C35 41.6 39.6 38.8 42 35 C30 37 21 30 21 20 C21 13 25 8 30 6 Z" fill="#FFE08A" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/><circle cx="37" cy="12" r="2.5" fill="${INK}"/>`,
  music: `<path d="M19 33 V11 L37 7 V29" ${S} stroke-width="4"/><ellipse cx="14" cy="34" rx="6" ry="5" fill="#9B5DE5" stroke="${INK}" stroke-width="3"/><ellipse cx="32" cy="30" rx="6" ry="5" fill="#9B5DE5" stroke="${INK}" stroke-width="3"/><path d="M19 15 L37 11" ${S} stroke-width="4"/>`,
  sun: `<g stroke="${INK}" stroke-width="3.5" stroke-linecap="round">${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<path d="M24 3 V9" transform="rotate(${a} 24 24)"/>`).join('')}</g><circle cx="24" cy="24" r="11" fill="#FFD166" stroke="${INK}" stroke-width="3.5"/>`,
};

/** The big picture on each card kind (48 x 48 box). */
const GLYPHS = {
  walk: `<g transform="rotate(-12 24 24)"><ellipse cx="15" cy="31" rx="5.5" ry="8" fill="${INK}"/><circle cx="11.5" cy="20" r="2.1" fill="${INK}"/><circle cx="15.5" cy="19" r="2.1" fill="${INK}"/><circle cx="19.3" cy="20.5" r="2.1" fill="${INK}"/>`
    + `<ellipse cx="32" cy="22" rx="5.5" ry="8" fill="${INK}"/><circle cx="28.5" cy="11" r="2.1" fill="${INK}"/><circle cx="32.5" cy="10" r="2.1" fill="${INK}"/><circle cx="36.3" cy="11.5" r="2.1" fill="${INK}"/></g>`,
  jump: `<path d="M6 43 H42" ${S} stroke-width="4"/><path d="M10 40 Q24 -4 38 40" ${S} stroke-width="3.5" stroke-dasharray="1 7"/><circle cx="24" cy="13" r="7" fill="#FFFFFF" stroke="${INK}" stroke-width="3.5"/><path d="M24 26 V36 M18 31 L24 25 L30 31" ${S} stroke-width="4"/>`,
  wave: LINE_ICONS.wave + `<path d="M5 14 Q3 20 5 26 M41 5 Q45 8 46 13" ${S} stroke-width="3"/>`,
  say: `<path d="M8 8 H40 A5 5 0 0 1 45 13 V31 A5 5 0 0 1 40 36 H22 L13 44 L14 36 H8 A5 5 0 0 1 3 31 V13 A5 5 0 0 1 8 8 Z" fill="#FFFFFF" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>`,
  wait: `<circle cx="24" cy="25" r="18" fill="#FFFFFF" stroke="${INK}" stroke-width="3.5"/><path d="M24 14 V25 L31 30" ${S} stroke-width="4"/><path d="M19 4 H29" ${S} stroke-width="4"/>`,
  repeat: `<path d="M12 22 A12 12 0 0 1 34 15" ${S} stroke-width="4.5"/><path d="M36 7 V16 H27" ${S} stroke-width="4.5"/><path d="M36 26 A12 12 0 0 1 14 33" ${S} stroke-width="4.5"/><path d="M12 41 V32 H21" ${S} stroke-width="4.5"/>`,
};

/** A card glyph as SVG markup. Say cards carry their line's small picture inside the bubble. */
export function cardGlyph(kind, { lineIcon } = {}) {
  let body = GLYPHS[kind] || GLYPHS.wait;
  if (kind === 'say' && LINE_ICONS[lineIcon]) body += `<g transform="translate(13 9.5) scale(0.46)">${LINE_ICONS[lineIcon]}</g>`;
  return `<svg class="mk-glyph" viewBox="0 0 48 48" aria-hidden="true" focusable="false">${body}</svg>`;
}

/** The "together" mark: two little friends side by side. */
export const TOGETHER_SVG = `<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false"><circle cx="16" cy="15" r="7" fill="#FFD166" stroke="${INK}" stroke-width="3.5"/><circle cx="32" cy="15" r="7" fill="#7FD8F6" stroke="${INK}" stroke-width="3.5"/><path d="M5 42 C5 31 11 26 16 26 C21 26 24 30 24 34 C24 30 27 26 32 26 C37 26 43 31 43 42 Z" fill="#FF8FAB" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/></svg>`;

/** A spot marker (where a walk card goes): a ring with a little flag. */
export const SPOT_SVG = `<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false"><ellipse cx="24" cy="40" rx="18" ry="6" fill="#FFE14D" fill-opacity="0.85" stroke="#FFFFFF" stroke-width="3"/><path d="M24 40 V6" ${S} stroke-width="3.5"/><path d="M24 7 L40 12 L24 18 Z" fill="#FF6B6B" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/></svg>`;

/** The film icon for the scenes button. */
export const FILM_SVG = `<svg class="icon" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><rect x="4" y="9" width="40" height="30" rx="5" fill="currentColor"/><g fill="#FFFFFF">${[9, 19, 29, 39].map((x) => `<rect x="${x - 2.5}" y="12" width="5" height="4" rx="1"/><rect x="${x - 2.5}" y="32" width="5" height="4" rx="1"/>`).join('')}</g><rect x="10" y="19" width="12" height="10" rx="2" fill="#FFD166"/><rect x="26" y="19" width="12" height="10" rx="2" fill="#4CC9F0"/></svg>`;

/** A plus sign (new movie, add a place). */
export const PLUS_SVG = `<svg class="icon" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><path d="M24 8 V40 M8 24 H40" ${S.replace(INK, 'currentColor')} stroke-width="8"/></svg>`;

/** Pause icon (same as Story Movie's). */
export const PAUSE_SVG = '<svg class="icon" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><rect x="10" y="8" width="10" height="32" rx="3" fill="currentColor"/><rect x="28" y="8" width="10" height="32" rx="3" fill="currentColor"/></svg>';

/** Step icon: play one card (a small play triangle and a bar). */
export const STEP_SVG = '<svg class="icon" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><path d="M8 10 L30 24 L8 38 Z" fill="currentColor" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/><rect x="33" y="9" width="8" height="30" rx="3" fill="currentColor"/></svg>';

// ---- thumbnails ------------------------------------------------------------------------------------

const byId = (list, id) => (typeof id === 'string' ? list.find((x) => x.id === id) || null : null);

/**
 * One animal (optionally wearing an accessory) in the Story Movie default colors, as an <svg> string.
 * frame: 'body' (the whole animal, for big picker tiles) or 'face' (the head, for card badges).
 */
export function castThumb(art, animal, accessory = null, { frame = 'body', className = '' } = {}) {
  const sc = sceneCast(art, { characters: [{ id: 'x', animal, accessory, size: 1 }] });
  const c = sc.characters[0];
  if (!c) return '';
  const markup = renderStage({
    className,
    characters: [{ ...c, pose: { x: 300, y: 560, facing: 'right' } }],
  });
  // feet at (300, 560), size 1: the animal box is x 150..450, y 260..560 (hats and balloons go higher)
  let vb = '110 170 380 400';
  if (frame === 'face') {
    const eyes = c.animal.anchors && c.animal.anchors.eyes;
    const ey = 260 + (eyes && Number.isFinite(Number(eyes.y)) ? Number(eyes.y) : 105);
    vb = `200 ${Math.round(ey - 118)} 200 200`;
  }
  // no paper behind the animal: the tile's own color shows
  return markup.replace(/viewBox="[^"]*"/, `viewBox="${vb}"`).replace(/<rect x="0" y="0" width="600" height="600"[^>]*\/>/, '');
}

/** A place on its own (default colors), as an <svg> string. */
export function placeThumb(art, background, { className = '' } = {}) {
  const sc = sceneCast(art, { background });
  return renderStage({ background: sc.background || undefined, fills: sc.fills, className });
}

/** Frame an inserted cast thumbnail around what is actually drawn (call once it is in the page). */
export function frameToContent(svg, pad = 1.08) {
  if (!svg || typeof svg.getBBox !== 'function') return;
  const g = svg.querySelector('g.ch');
  let b = null;
  try { b = (g || svg).getBBox(); } catch { b = null; }
  if (!b || !(b.width > 1 && b.height > 1)) return;
  // the box is in the group's own units: map its corners through the group transform
  const m = g && g.getCTM && svg.getCTM ? svg.getCTM().inverse().multiply(g.getCTM()) : null;
  const pt = (x, y) => (m ? { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f } : { x, y });
  const p1 = pt(b.x, b.y);
  const p2 = pt(b.x + b.width, b.y + b.height);
  const x0 = Math.min(p1.x, p2.x);
  const y0 = Math.min(p1.y, p2.y);
  const w = Math.abs(p2.x - p1.x);
  const hgt = Math.abs(p2.y - p1.y);
  const side = Math.max(w, hgt) * pad + 10;
  const r = (v) => Math.round(v * 10) / 10;
  svg.setAttribute('viewBox', `${r(x0 + w / 2 - side / 2)} ${r(y0 + hgt / 2 - side / 2)} ${r(side)} ${r(side)}`);
}

export { byId };
