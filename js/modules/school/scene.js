// Loop School — drawing a question (DOM): the scene above / beside the answers, and the answer
// cards. Numbers are always numerals plus objects (counters, dots, a ten-frame, cubes).
//
// buildScene(q, pics) -> { el, mode, countables, fit(w, h), hint(cue), placeMarkers(buttons) }
//   mode 'split'  scene + answer cards (count, add, take away, tens, pattern, sequence, ten-frame)
//        'cards'  the answer cards ARE the picture (more / fewer groups, shapes, compare numbers)
//        'line'   the number line; the answer markers sit on it
//   countables    the object buttons a child can tap to count aloud ({ el, weight }), in order
// cardEl(choice, q, pics) -> the answer button (>= 64 px; sized by the screen with --cs)
// Every object that is a button stays >= 64 px (fit() never draws one smaller); objects that are
// only pictures (inside a group card, a pattern, the ten-frame) may be smaller.
import { h, fromMarkup } from '../../core/dom.js';
import { pictureSVG } from './pictures.js';
import { rng, shuffle } from './rng.js';
import { lineLength } from './generators.js';

export const TAP = 64;
const GAP = 8;

const px = (n) => `${Math.floor(n)}px`;
const picEl = (pic, opts) => fromMarkup(pictureSVG(pic, opts) || '<svg viewBox="0 0 100 100"></svg>');

/** The biggest square size for n items in w x h with `gap` between (at most maxCols columns). */
export function bestGrid(n, w, h, gap = GAP, maxCols = n) {
  let best = { cols: 1, rows: Math.max(1, n), s: 0 };
  for (let cols = 1; cols <= Math.max(1, Math.min(n, maxCols)); cols++) {
    const rows = Math.ceil(n / cols);
    const s = Math.min((w - gap * (cols - 1)) / cols, (h - gap * (rows - 1)) / rows);
    if (s > best.s + 0.01) best = { cols, rows, s };
  }
  best.s = Math.max(0, Math.floor(best.s));
  return best;
}

/** Dots for a number card (0-20): up to two ten-frames (5 x 2). */
function dotsEl(n) {
  const frames = [];
  for (let f = 0; f < Math.max(1, Math.ceil(n / 10)); f++) {
    const cells = [];
    for (let k = 0; k < 10; k++) cells.push(h('span', { class: `sc-dot${f * 10 + k < n ? ' is-on' : ''}` }));
    frames.push(h('span', { class: 'sc-dots-frame' }, cells));
  }
  return h('span', { class: 'sc-dots', dataset: { frames: String(frames.length) } }, frames);
}

/** One answer card. */
export function cardEl(c, q, pics) {
  const base = { type: 'button', dataset: { value: String(c.value), card: c.card } };
  if (c.card === 'number') {
    const withDots = q.scene.type === 'numbers';
    return h('button', { ...base, class: `sc-card is-number${withDots ? ' has-dots' : ''}`, 'aria-label': String(c.value) },
      h('span', { class: 'sc-num' }, String(c.value)), withDots ? dotsEl(c.value) : null);
  }
  if (c.card === 'picture') {
    const pic = pics.get(c.value);
    return h('button', { ...base, class: 'sc-card is-picture', 'aria-label': pic ? pic.name : String(c.value) },
      picEl(pic, { color: c.color, turn: c.turn }));
  }
  if (c.card === 'group') {
    const pic = pics.get(c.picture);
    const objs = Array.from({ length: c.count }, () => h('span', { class: 'sc-gobj' }, picEl(pic)));
    return h('button', { ...base, class: 'sc-card is-group', dataset: { ...base.dataset, count: String(c.count) }, 'aria-label': `${c.count}` },
      h('span', { class: 'sc-grow' }, objs));
  }
  // marker: placed on the number line by the scene
  return h('button', { ...base, class: 'sc-marker', 'aria-label': `marker ${c.value}` }, h('span', { class: 'sc-marker-head' }));
}

// ---- scenes ------------------------------------------------------------------------------------
export function buildScene(q, pics) {
  const s = q.scene;
  switch (s.type) {
    case 'group': return groupScene(q, pics);
    case 'two-groups': return clusterScene(q, pics, [s.a, s.b], [true, true], 'plus');
    case 'take-away': return clusterScene(q, pics, [s.start - s.away, s.away], [true, false], 'away');
    case 'tens': return tensScene(q);
    case 'ten-frame': return tenFrameScene(q);
    case 'sequence': return sequenceScene(q);
    case 'pattern': return patternScene(q, pics);
    case 'line': return lineScene(q);
    default: return { el: h('div', { class: 'sc-scene is-empty' }), mode: 'cards', countables: [], fit() {}, hint() {} };
  }
}

function objButton(pic) {
  return h('button', { class: 'sc-obj', type: 'button', 'aria-label': pic ? pic.name : 'object' },
    picEl(pic), h('span', { class: 'sc-badge' }));
}

/** Count badges on every countable (the count-all / count-left / tens hint): running totals. */
function badgeAll(countables) {
  let total = 0;
  countables.forEach(({ el, weight }, i) => {
    total += weight;
    const b = el.querySelector('.sc-badge');
    if (b) b.textContent = String(total);
    el.style.setProperty('--k', String(i));
    el.classList.add('is-hint-count');
  });
}

function groupScene(q, pics) {
  const s = q.scene;
  const pic = pics.get(s.picture);
  const objs = Array.from({ length: s.count }, () => objButton(pic));
  const countables = objs.map((el) => ({ el, weight: 1 }));
  const box = h('div', { class: `sc-group is-${s.layout}` });
  const el = h('div', { class: 'sc-scene', dataset: { type: 'group', layout: s.layout } }, box);
  let cells = [];
  if (s.layout === 'frame') {
    cells = Array.from({ length: 10 }, (_, i) => h('div', { class: 'sc-fcell' }, objs[i] || null));
    box.append(...cells);
  } else box.append(...objs);
  const random = rng(q.seed ^ 0x5eed);
  return {
    el, mode: 'split', countables,
    fit(w, hh) {
      if (s.layout === 'frame') {
        const c = Math.floor(Math.min((w - 18) / 5, (hh - 9) / 2, 120));
        box.style.setProperty('--s', px(Math.max(TAP, c)));
        return;
      }
      if (s.layout === 'rows') {
        // rows read left to right: the most columns (up to 5) that keep the biggest useful size
        const g = bestGrid(s.count, w, hh, GAP, 5);
        const target = Math.min(130, g.s);
        let cols = g.cols;
        let sz = g.s;
        for (let c = Math.min(s.count, 5); c > g.cols; c--) {
          const r = Math.ceil(s.count / c);
          const t = Math.floor(Math.min((w - GAP * (c - 1)) / c, (hh - GAP * (r - 1)) / r));
          if (t >= target) { cols = c; sz = t; break; }
        }
        box.style.setProperty('--s', px(Math.max(TAP, Math.min(130, sz))));
        box.style.setProperty('--cols', String(cols));
        return;
      }
      // scatter: pick spots on a looser grid (seeded), each object jittered inside its spot
      let g = null;
      let m = Math.ceil(s.count * 1.5);
      for (; m >= s.count; m--) {
        g = bestGrid(m, w, hh, 4);
        if (g.s * 0.86 >= TAP) break;
      }
      const cell = Math.max(TAP, g.s);
      const o = Math.max(TAP, Math.min(120, Math.floor(cell * 0.86)));
      const spots = shuffle(Array.from({ length: g.cols * g.rows }, (_, i) => i), rng(q.seed ^ 0x51a7)).slice(0, s.count);
      const bw = g.cols * cell + (g.cols - 1) * 4;
      const bh = g.rows * cell + (g.rows - 1) * 4;
      box.style.width = px(bw);
      box.style.height = px(bh);
      box.style.setProperty('--s', px(o));
      objs.forEach((ob, i) => {
        const k = spots[i];
        const jx = (cell - o) * random();
        const jy = (cell - o) * random();
        ob.style.left = px((k % g.cols) * (cell + 4) + jx);
        ob.style.top = px(Math.floor(k / g.cols) * (cell + 4) + jy);
      });
    },
    hint(cue) { if (cue === 'count-all') badgeAll(countables); },
  };
}

/**
 * Two groups side by side (or stacked): add (both countable, a plus between) or take away (the
 * ones that stay are countable; the ones leaving are faded in a dashed tray with an arrow).
 */
function clusterScene(q, pics, counts, countable, kind) {
  const pic = pics.get(q.scene.picture);
  const trays = counts.map((n, t) => {
    const objs = Array.from({ length: n }, () => (countable[t] ? objButton(pic) : h('div', { class: 'sc-obj is-gone' }, picEl(pic))));
    return { n, objs, el: h('div', { class: `sc-tray${countable[t] ? '' : ' is-away'}`, dataset: { tray: String(t) } }, objs) };
  });
  const joiner = h('div', { class: `sc-join is-${kind}`, 'aria-hidden': 'true' });
  const el = h('div', { class: 'sc-scene', dataset: { type: q.scene.type } }, trays[0].el, joiner, trays[1].el);
  const countables = trays.flatMap((t, i) => (countable[i] ? t.objs.map((o) => ({ el: o, weight: 1 })) : []));
  const PAD = 10; // tray padding
  const JOIN = 28 + 2 * 6 + 2; // the plus / arrow and the scene's two 6 px gaps (+ rounding)
  // objects that only leave (take away) are drawn smaller, as if walking off; they are not buttons
  const k = countable.map((c) => (c ? 1 : 0.6));
  return {
    el, mode: 'split', countables,
    fit(w, hh) {
      let best = { s: 0 };
      for (const row of [true, false]) {
        const along = row ? w : hh;
        const across = row ? hh : w;
        for (let c0 = 1; c0 <= Math.max(1, counts[0]); c0++) {
          for (let c1 = 1; c1 <= Math.max(1, counts[1]); c1++) {
            // c = the count of objects ALONG the main axis in each tray
            const r0 = Math.ceil(Math.max(1, counts[0]) / c0);
            const r1 = Math.ceil(Math.max(1, counts[1]) / c1);
            const sAlong = (along - JOIN - 4 * PAD - GAP * (c0 - 1 + c1 - 1)) / (c0 * k[0] + c1 * k[1]);
            const sAcross = Math.min((across - 2 * PAD - GAP * (r0 - 1)) / (r0 * k[0]), (across - 2 * PAD - GAP * (r1 - 1)) / (r1 * k[1]));
            const sz = Math.min(sAlong, sAcross, 120);
            if (sz > best.s + 0.01) best = { s: sz, row, c: [c0, c1] };
          }
        }
      }
      const sz = Math.max(TAP, Math.floor(best.s));
      el.classList.toggle('is-row', best.row);
      el.classList.toggle('is-col', !best.row);
      trays.forEach((t, i) => {
        t.el.style.setProperty('--s', px(Math.floor(sz * k[i])));
        t.el.style.setProperty('--cols', String(best.row ? best.c[i] : Math.ceil(Math.max(1, t.n) / best.c[i])));
        t.el.classList.toggle('is-empty', t.n === 0);
      });
    },
    hint(cue) { if (cue === 'count-all' || cue === 'count-left') badgeAll(countables); },
  };
}

function tensScene(q) {
  const { tens, ones } = q.scene;
  const bars = Array.from({ length: tens }, () => h('button', { class: 'sc-bar', type: 'button', 'aria-label': 'ten' },
    h('span', { class: 'sc-bar-cubes' }, Array.from({ length: 10 }, () => h('span', { class: 'sc-cube' }))), h('span', { class: 'sc-badge' })));
  const cubes = Array.from({ length: ones }, () => h('button', { class: 'sc-obj sc-one', type: 'button', 'aria-label': 'one' }, h('span', { class: 'sc-cube' }), h('span', { class: 'sc-badge' })));
  const barBox = h('div', { class: 'sc-bars' }, bars);
  const oneBox = h('div', { class: 'sc-ones' }, cubes);
  const el = h('div', { class: 'sc-scene', dataset: { type: 'tens' } }, barBox, ones ? oneBox : null);
  const countables = [...bars.map((b) => ({ el: b, weight: 10 })), ...cubes.map((c) => ({ el: c, weight: 1 }))];
  return {
    el, mode: 'split', countables,
    fit(w, hh) {
      const bw = Math.max(TAP, Math.min(88, Math.floor(hh / 3.4)));
      const bh = Math.max(TAP * 2, Math.min(hh - 8, bw * 3.4));
      el.style.setProperty('--bw', px(bw));
      el.style.setProperty('--bh', px(bh));
      if (!ones) return;
      const g = bestGrid(ones, w - tens * (bw + GAP) - 24, hh, GAP, 5);
      oneBox.style.setProperty('--s', px(Math.max(TAP, Math.min(100, g.s))));
      oneBox.style.setProperty('--cols', String(g.cols));
    },
    hint(cue) { if (cue === 'count-tens') badgeAll(countables); },
  };
}

function tenFrameScene(q) {
  const cells = Array.from({ length: 10 }, (_, i) => h('div', { class: `sc-fcell${i < q.scene.filled ? ' is-filled' : ' is-open'}` },
    i < q.scene.filled ? h('span', { class: 'sc-fdot' }) : null));
  const box = h('div', { class: 'sc-group is-frame is-dots' }, cells);
  return {
    el: h('div', { class: 'sc-scene', dataset: { type: 'ten-frame' } }, box), mode: 'split', countables: [],
    fit(w, hh) { box.style.setProperty('--s', px(Math.min((w - 18) / 5, (hh - 9) / 2, 100))); },
    hint(cue) { if (cue === 'empty-spots') cells.forEach((c) => c.classList.contains('is-open') && c.classList.add('is-hint')); },
  };
}

function sequenceScene(q) {
  const boxes = q.scene.numbers.map((n) => h('div', { class: `sc-seq${n === null ? ' is-hole' : ''}` }, n === null ? '?' : String(n)));
  const parts = [];
  boxes.forEach((b, i) => {
    if (i) parts.push(h('span', { class: 'sc-hop', 'aria-hidden': 'true' }, '+1'));
    parts.push(b);
  });
  const row = h('div', { class: 'sc-seqrow' }, parts);
  const el = h('div', { class: 'sc-scene', dataset: { type: 'sequence' } }, row);
  return {
    el, mode: 'split', countables: [],
    fit(w, hh) { row.style.setProperty('--s', px(Math.min((w - 3 * 30) / 4, hh * 0.8, 120))); },
    hint(cue) { if (cue === 'count-up') el.classList.add('is-hint'); },
  };
}

function patternScene(q, pics) {
  const items = q.scene.items;
  const shown = items.slice(0, -1);
  let period = shown.length;
  for (let p = 1; p <= shown.length / 2; p++) if (shown.every((v, i) => i < p || v === shown[i - p])) { period = p; break; }
  const els = items.map((id, i) => h('div', { class: `sc-pat${id === null ? ' is-hole' : ''}`, dataset: { unit: String(Math.floor(i / period) % 2) } },
    id === null ? '?' : picEl(pics.get(id))));
  const row = h('div', { class: 'sc-patrow' }, els);
  const el = h('div', { class: 'sc-scene', dataset: { type: 'pattern' } }, row);
  return {
    el, mode: 'split', countables: [],
    fit(w, hh) {
      const g = bestGrid(items.length, w, hh, 6, items.length);
      // prefer one row; two rows only when a row would be much smaller
      const one = Math.min((w - 6 * (items.length - 1)) / items.length, hh);
      const useOne = one >= 48 || one >= g.s * 0.75;
      row.style.setProperty('--s', px(Math.min(110, useOne ? one : g.s)));
      row.style.setProperty('--cols', String(useOne ? items.length : g.cols));
    },
    hint(cue) { if (cue === 'pattern') el.classList.add('is-hint'); },
  };
}

function lineScene(q) {
  const { from, to, labels } = q.scene;
  const ticks = [];
  for (let n = from; n <= to; n++) {
    const lab = labels.includes(n);
    ticks.push(h('span', { class: `sc-tick${lab ? ' is-label' : ''}`, dataset: { n: String(n) } }, lab ? h('span', { class: 'sc-tick-num' }, String(n)) : null));
  }
  const track = h('div', { class: 'sc-track' }, h('span', { class: 'sc-rule' }), ticks);
  const el = h('div', { class: 'sc-scene', dataset: { type: 'line' } }, track);
  let markers = [];
  let L = 280;
  const place = () => {
    ticks.forEach((t, i) => { t.style.left = px(((from + i - from) / (to - from)) * L); });
    markers.forEach((m) => { m.style.left = px(((Number(m.dataset.value) - from) / (to - from)) * L); });
  };
  return {
    el, mode: 'line', countables: [],
    placeMarkers(buttons) { markers = buttons; track.append(...buttons); place(); },
    fit(w) {
      L = lineLength(w, to); // the same length the validator's marker-spacing proof uses
      track.style.width = px(L);
      place();
    },
    hint(cue) { if (cue === 'jumps') el.classList.add('is-hint'); },
  };
}
