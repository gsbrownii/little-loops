// Puzzle Box — jigsaw cuts. PURE (no DOM), shared with tools/test-puzzles.mjs.
//
// The picture is the 600 x 600 Coloring scene, cut into cols x rows cells. Cell i = r * cols + c.
// Every inner edge gets a knob (a tab on one side, the matching hole on the other) pointing a
// seeded random way, or stays straight when the tier has no knobs. All coordinates are picture
// units (0..600), so the same path draws a tray piece, the drag ghost and the board slot.
//
// Interchangeable pieces: two cells whose pieces have the same outline (same four sides) AND look
// the same (same content signature, measured from the rasterized picture by jigsaw.js) are one
// class: a piece may go in any empty slot of its class (a plain blue sky piece fits any matching
// sky slot), so a drop that looks right is never bounced.
import { rng, shuffle } from './rng.js';

export const PICTURE = 600;
/** Knob height as a share of the edge it sits on, and the overhang every piece box gets. */
export const KNOB = 0.25;
export const OVERHANG = 0.27;

// One knob along an edge from (0,0) to (1,0), bulging to +v ("outward"). Symmetric about u = 0.5,
// so walking the edge backwards (the neighbor's side) draws exactly the same curve.
const KNOB_PATH = [
  ['L', [0.35, 0]],
  ['C', [0.40, 0], [0.42, 0.06], [0.39, 0.10]],
  ['C', [0.34, 0.17], [0.40, 0.25], [0.50, 0.25]],
  ['C', [0.60, 0.25], [0.66, 0.17], [0.61, 0.10]],
  ['C', [0.58, 0.06], [0.60, 0], [0.65, 0]],
  ['L', [1, 0]],
];

const r1 = (v) => Math.round(v * 10) / 10;

/**
 * The cuts for a tier ({ cols, rows, knobs }) and a seed.
 * h[r][c] (r < rows-1): the edge under cell (r, c); +1 = the upper piece has the tab.
 * v[r][c] (c < cols-1): the edge right of cell (r, c); +1 = the left piece has the tab.
 * Straight (0) everywhere when the tier has no knobs.
 */
export function makeCuts(tier, seed) {
  const { cols, rows } = tier;
  const random = rng(seed);
  const pick = () => (tier.knobs ? (random() < 0.5 ? 1 : -1) : 0);
  const h = Array.from({ length: Math.max(0, rows - 1) }, () => Array.from({ length: cols }, pick));
  const v = Array.from({ length: rows }, () => Array.from({ length: Math.max(0, cols - 1) }, pick));
  return { cols, rows, cw: PICTURE / cols, ch: PICTURE / rows, knobs: !!tier.knobs, h, v, count: cols * rows };
}

/** [top, right, bottom, left] of cell i: 0 straight (or the picture's border), +1 tab, -1 hole. */
export function pieceSides(cuts, i) {
  const r = Math.floor(i / cuts.cols);
  const c = i % cuts.cols;
  const top = r > 0 ? -cuts.h[r - 1][c] : 0;
  const bottom = r < cuts.rows - 1 ? cuts.h[r][c] : 0;
  const left = c > 0 ? -cuts.v[r][c - 1] : 0;
  const right = c < cuts.cols - 1 ? cuts.v[r][c] : 0;
  return [top, right, bottom, left];
}

/** The cell's rectangle (no knobs) in picture units. */
export function cellRect(cuts, i) {
  const r = Math.floor(i / cuts.cols);
  const c = i % cuts.cols;
  return { x: c * cuts.cw, y: r * cuts.ch, w: cuts.cw, h: cuts.ch };
}

/** How far a tab can stick out of its cell, in picture units (0 without knobs). */
export function overhang(cuts) {
  return cuts.knobs ? OVERHANG * Math.max(cuts.cw, cuts.ch) : 0;
}

/** The box a piece is drawn in: its cell grown by the overhang on every side. */
export function pieceBox(cuts, i) {
  const k = overhang(cuts);
  const { x, y, w, h } = cellRect(cuts, i);
  return { x: x - k, y: y - k, w: w + 2 * k, h: h + 2 * k };
}

/** Path data (no M) for one side from (px, py) to (qx, qy): straight, or a knob (s = +1 out, -1 in). */
export function edgePath(px, py, qx, qy, s) {
  if (!s) return `L${r1(qx)} ${r1(qy)}`;
  const dx = qx - px;
  const dy = qy - py;
  // outward normal of a clockwise walk (y down) is (dy, -dx); s = -1 turns a tab into a hole
  const at = ([u, w]) => `${r1(px + u * dx + w * s * dy)} ${r1(py + u * dy - w * s * dx)}`;
  return KNOB_PATH.map(([cmd, ...pts]) => `${cmd}${pts.map(at).join(' ')}`).join('');
}

/** The piece outline as SVG path data (picture units), walked clockwise from the top-left corner. */
export function piecePath(cuts, i) {
  const { x, y, w, h } = cellRect(cuts, i);
  const [top, right, bottom, left] = pieceSides(cuts, i);
  return `M${r1(x)} ${r1(y)}${edgePath(x, y, x + w, y, top)}${edgePath(x + w, y, x + w, y + h, right)}`
    + `${edgePath(x + w, y + h, x, y + h, bottom)}${edgePath(x, y + h, x, y, left)}Z`;
}

/** Text key of a piece's outline: equal keys = the same shape. */
export const shapeKey = (cuts, i) => pieceSides(cuts, i).join(',');

/**
 * Interchangeable classes: cls[i] = the smallest cell index with the same outline and the same
 * content signature as cell i. `sigs` = one string per cell (null / missing = every piece unique).
 */
export function pieceClasses(cuts, sigs) {
  const cls = [];
  const first = new Map();
  for (let i = 0; i < cuts.count; i++) {
    const sig = Array.isArray(sigs) && typeof sigs[i] === 'string' && sigs[i] ? sigs[i] : null;
    if (sig === null) { cls.push(i); continue; }
    const key = `${shapeKey(cuts, i)}|${sig}`;
    if (!first.has(key)) first.set(key, i);
    cls.push(first.get(key));
  }
  return cls;
}

/** May piece `piece` go into slot `slot`? (the slot must also be empty; the screen checks that) */
export const fits = (cls, piece, slot) => cls[piece] === cls[slot];

/** The order the tray deals pieces in (seeded, so a restored puzzle deals the same way). */
export function dealOrder(count, seed) {
  return shuffle(Array.from({ length: count }, (_, k) => k), rng((seed ^ 0x9E3779B9) >>> 0));
}

/**
 * The slot a drop at picture point (x, y) means: the cell under it, or, just outside the picture,
 * the nearest edge cell when within `tolerance` cells of the border. -1 when too far away.
 */
export function slotAt(cuts, x, y, tolerance = 0.5) {
  const tx = tolerance * cuts.cw;
  const ty = tolerance * cuts.ch;
  if (x < -tx || y < -ty || x > PICTURE + tx || y > PICTURE + ty) return -1;
  const c = Math.min(cuts.cols - 1, Math.max(0, Math.floor(x / cuts.cw)));
  const r = Math.min(cuts.rows - 1, Math.max(0, Math.floor(y / cuts.ch)));
  return r * cuts.cols + c;
}

/**
 * A cell's content signature from RGBA pixels of the whole picture (`data`, `size` x `size`):
 * EVERY pixel of the piece box (so a small star or bubble is never missed; `grid` > 0 samples a
 * coarser grid x grid lattice instead), each color rounded to steps of `step`, hashed into a
 * short string (two independent 32-bit hashes + the sample count). Pixels outside the picture
 * count as transparent. Every box of a tier has the same size, so equal content = equal signature.
 */
export function cellSignature(cuts, i, data, size, grid = 0, step = 24) {
  const box = pieceBox(cuts, i);
  const scale = size / PICTURE;
  const nx = grid > 0 ? grid : Math.max(1, Math.ceil(box.w * scale));
  const ny = grid > 0 ? grid : Math.max(1, Math.ceil(box.h * scale));
  let a = 0x811C9DC5;
  let b = 0x9747B28C;
  const mix = (v) => {
    a = Math.imul(a ^ v, 0x01000193) >>> 0;
    b = Math.imul(b ^ v, 0x5BD1E995) >>> 0;
    b = (b ^ (b >>> 15)) >>> 0;
  };
  for (let gy = 0; gy < ny; gy++) {
    const py = Math.floor((box.y + (gy + 0.5) * (box.h / ny)) * scale);
    for (let gx = 0; gx < nx; gx++) {
      const px = Math.floor((box.x + (gx + 0.5) * (box.w / nx)) * scale);
      if (px < 0 || py < 0 || px >= size || py >= size) { mix(0x1000000); continue; }
      const o = (py * size + px) * 4;
      const q = (k) => Math.round(data[o + k] / step);
      mix((q(0) << 16) | (q(1) << 8) | q(2));
    }
  }
  return `${nx}x${ny}:${a.toString(16)}:${b.toString(16)}`;
}
