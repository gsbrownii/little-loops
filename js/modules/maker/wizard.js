// Story Maker cast wizard (#/builder/new), Coloring-wizard style: big picture tiles, a tap speaks the
// item and moves on ~600 ms later. Steps: a place -> an animal -> something to wear (or nothing) ->
// another animal (or the green arrow to start) ... up to 3 animals. Back goes one step back (the
// first step -> #/builder). Finishing makes the movie (model.js newMovie: the first animal already
// has a jump card), saves it and opens the editor.
import { h, icon, flash, wait } from '../../core/dom.js';
import { releaseTaps } from '../../core/tapguard.js';
import { sayOf } from '../coloring/parts.js';
import { watchSize } from '../coloring/fit.js';
import { LIMITS } from './model.js';
import { SAY, castThumb, placeThumb, frameToContent } from './ui.js';

const TILE_BG = ['#FFE3EC', '#DDF3FF', '#FFF3C4', '#DDF7E3', '#ECE2FF', '#FFE6D2'];
const ADVANCE_MS = 600;

/** The biggest square tiles for n tiles in a w x h box: { cols, size }. */
export function tileGrid(w, h, n, gap) {
  let best = { cols: 1, size: 0 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const size = Math.floor(Math.min((w - (cols - 1) * gap) / cols, (h - (rows - 1) * gap) / rows));
    if (size > best.size) best = { cols, size };
  }
  return best;
}

/**
 * @param {object} env  { art, cat }
 * @param {(choice: { background, cast: [{ animal, accessory }] }) => void} onDone
 */
export function mountWizard(root, ctx, env, onDone) {
  const { art, cat } = env;
  const animals = art.parts.animals.filter((a) => cat.animals.includes(a.id));
  const accessories = art.parts.accessories.filter((a) => cat.accessories.includes(a.id));
  const places = art.parts.backgrounds.filter((b) => cat.backgrounds.includes(b.id));
  const draft = { background: null, cast: [] };
  const history = []; // steps shown before this one (for Back)
  let step = null; // { kind: 'place' | 'animal' | 'wear', k }
  let busy = false;
  let token = 0;
  const timers = new Set();
  let size = { w: 0, h: 0 };

  const grid = h('div', { class: 'mk-wiz-grid' });
  const castRow = h('div', { class: 'mk-wiz-cast', 'aria-hidden': 'true' });
  const box = h('div', { class: 'mk-wiz-box' }, grid);
  const wiz = h('div', { class: 'mk-wiz' }, castRow, box);
  root.append(wiz);
  ctx.chrome.setActions([]);

  const after = (ms, fn) => {
    const my = token;
    const t = setTimeout(() => { timers.delete(t); if (ctx.isActive() && my === token) fn(); }, ms);
    timers.add(t);
  };
  ctx.onCleanup(() => { token++; timers.forEach((t) => clearTimeout(t)); timers.clear(); });

  function layout() {
    const n = grid.children.length;
    if (!size.w || !n) return;
    const gap = size.w < 500 || size.h < 420 ? 10 : 16;
    const g = tileGrid(size.w, size.h, n, gap);
    grid.style.setProperty('--cols', String(g.cols));
    grid.style.setProperty('--tile', `${Math.max(64, g.size)}px`);
    grid.style.setProperty('--gap', `${gap}px`);
  }
  ctx.onCleanup(watchSize(box, (w, hh) => { size = { w, h: hh }; layout(); }));

  /** The animals picked so far, as small pictures above the grid. */
  function showCast() {
    castRow.replaceChildren(...draft.cast.map((c) => h('span', { class: 'mk-wiz-face', html: castThumb(art, c.animal, c.accessory, { frame: 'face' }) })));
    castRow.hidden = !draft.cast.length;
  }

  function tile({ id, label, markup, index, cls = '' }) {
    return h('button', {
      class: `mk-wiz-tile ${cls}`.trim(), type: 'button', 'aria-label': label,
      dataset: { id }, style: { '--tile-bg': TILE_BG[index % TILE_BG.length] },
    }, h('span', { class: 'mk-wiz-art', html: markup }), h('span', { class: 'mk-wiz-check' }, icon('check')));
  }

  function show(next, { queued = false } = {}) {
    token++;
    busy = false;
    step = next;
    // drop what this step and the ones after it had picked (Back)
    if (step.kind === 'place') draft.cast = [];
    if (step.kind === 'animal') draft.cast = draft.cast.slice(0, step.k);
    if (step.kind === 'wear' && draft.cast[step.k]) draft.cast[step.k].accessory = null;
    showCast();
    ctx.chrome.setBack({
      icon: 'back', label: 'Back',
      to: () => { ctx.sound.play('tap'); if (history.length) show(history.pop()); else ctx.navigate('#/builder'); },
    });
    let tiles = [];
    let line = SAY.place;
    if (step.kind === 'place') {
      tiles = places.map((p, i) => tile({ id: p.id, label: p.name || p.id, markup: placeThumb(art, p.id), index: i, cls: 'is-place' }));
      tiles.forEach((t, i) => t.addEventListener('click', () => pick(t, sayOf(places[i]), () => { draft.background = places[i].id; return { kind: 'animal', k: 0 }; })));
    } else if (step.kind === 'animal') {
      line = step.k ? SAY.more : SAY.animal;
      tiles = animals.map((a, i) => tile({ id: a.id, label: a.name || a.id, markup: castThumb(art, a.id), index: i }));
      tiles.forEach((t, i) => t.addEventListener('click', () => pick(t, sayOf(animals[i]), () => {
        draft.cast[step.k] = { animal: animals[i].id, accessory: null };
        return { kind: 'wear', k: step.k };
      })));
      if (step.k) {
        const go = h('button', { class: 'mk-wiz-tile mk-wiz-go', type: 'button', 'aria-label': 'Start my movie' }, icon('next')); // not spoken
        go.addEventListener('click', () => finish(go));
        tiles.unshift(go);
      }
    } else {
      const me = draft.cast[step.k];
      line = SAY.wear;
      const none = tile({ id: 'none', label: 'Nothing to wear', markup: castThumb(art, me.animal), index: 0, cls: 'is-none' }); // not spoken
      none.addEventListener('click', () => pick(none, SAY.nothing, () => next_()));
      tiles = [none, ...accessories.map((a, i) => {
        const t = tile({ id: a.id, label: a.name || a.id, markup: castThumb(art, me.animal, a.id), index: i + 1 });
        t.addEventListener('click', () => pick(t, sayOf(a), () => { me.accessory = a.id; return next_(); }));
        return t;
      })];
    }
    grid.replaceChildren(...tiles);
    grid.dataset.kind = step.kind;
    if (step.kind !== 'place') grid.querySelectorAll('.mk-wiz-art svg').forEach((svg) => frameToContent(svg));
    layout();
    releaseTaps(); // a new step replaced the screen: ignore the rest of a double tap
    flash(grid, 'mk-wiz-enter', 450);
    if (queued) {
      ctx.instruct(line, { speak: false });
      ctx.say(line, { interrupt: false });
    } else ctx.instruct(line);
  }

  /** After an animal is dressed: another animal (while there is room), else the editor. */
  function next_() {
    return draft.cast.length < LIMITS.cast ? { kind: 'animal', k: draft.cast.length } : 'done';
  }

  function pick(el, line, apply) {
    if (busy) return;
    busy = true;
    ctx.sound.play('select');
    el.classList.add('is-picked');
    grid.classList.add('is-picking');
    const said = ctx.say(line); // voice: enumerated (coloring say lines, SAY.nothing)
    after(ADVANCE_MS, async () => {
      const next = apply();
      if (next === 'done') {
        const my = token;
        await Promise.race([said, wait(1400)]);
        if (!ctx.isActive() || my !== token) return; // Back during the wait: the child is not done
        onDone({ background: draft.background, cast: draft.cast.slice() });
        return;
      }
      history.push(step);
      show(next, { queued: true });
    });
  }

  function finish(el) {
    if (busy || !draft.cast.length) return;
    busy = true;
    ctx.sound.play('whoosh');
    el.classList.add('is-picked');
    onDone({ background: draft.background, cast: draft.cast.slice() });
  }

  show({ kind: 'place', k: 0 });
}
