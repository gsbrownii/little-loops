// Puzzle Box — the jigsaw screen (#/puzzles/jigsaw/<tier>/<pic>).
//
// The picture is a Coloring scene (renderScene, mode 'thumb') rasterized ONCE to a PNG blob
// (canvas.toBlob; CSP allows blob:), so every piece is a cheap clipped <image> of one bitmap. The
// same canvas gives each cell a content signature, so look-alike pieces are interchangeable
// (cuts.js pieceClasses). If rasterizing fails the SVG blob is used and every piece is unique.
//
// Board: the picture's slots (dashed outlines; little tiers show the faint picture underneath).
// Tray: a hand of pieces dealt in a seeded order (4-6 in portrait, up to 8 beside the board);
// placing one deals the next into its place. Drag a piece onto its spot (the drop is tested at
// the CENTER OF THE GHOST the child sees, not under the finger, with a little leniency next to a
// spot it fits), or tap a piece and then tap its spot.
//   right spot      snaps in (drop sound), saved
//   wrong spot      tryAgain + "That piece goes somewhere else!" = a miss for that piece
//   off the board / a filled spot   just goes back, not a miss
//   a tap on the board with no piece lifted   a tray piece wobbles, "Tap a piece first!", not a miss
//   2 misses with one piece -> hint: a spot it fits glows (with the faint picture under it) and
//   "Look for the glowing spot!"; it stays until a piece of that kind is placed.
// Win: celebrate, praise + "Tap the green arrow for a new puzzle!", card beside / under the board
// with Pictures, Again and Next. The save is cleared on a win (and by Again / Next; Again on My
// painting writes a fresh save of the same snapshot instead, so the painting stays the same).
import { h, fromMarkup, flash, wait } from '../../core/dom.js';
import { draggable, isDragging } from '../../core/drag.js';
import { watchSize } from '../coloring/fit.js';
import { renderScene } from '../coloring/scene.js';
import {
  makeCuts, piecePath, pieceBox, cellRect, pieceClasses, fits, dealOrder, slotAt, cellSignature, PICTURE,
} from './cuts.js';
import { newSeed } from './rng.js';
import { SAY } from './lines.js';
import { MINE } from './content.js';
import { loadCurrent, saveCurrent, clearCurrent, paintingKey } from './save.js';
import { splitLayout, showWinCard, idleNudge } from './common.js';

let uid = 0; // clip-path ids must be unique in the whole document (tray, ghost and board copies)
const LENIENCY = 0.25; // a drop this far (share of a cell) outside a spot the piece fits still counts

/**
 * Draw the scene once into a PNG blob. Returns { url, pixels, revoke }: pixels = { data, size }
 * of a small copy for the content signatures, or null when the canvas can't be read.
 * Also used by sliding-play.js.
 */
export async function rasterize(svg, px) {
  const urls = [];
  const revoke = () => { urls.splice(0).forEach((u) => URL.revokeObjectURL(u)); };
  const sized = svg.replace('<svg ', `<svg width="${px}" height="${px}" `);
  const svgUrl = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }));
  urls.push(svgUrl);
  try {
    const img = new Image();
    img.src = svgUrl;
    await Promise.race([img.decode(), wait(4000).then(() => { throw new Error('picture took too long'); })]);
    const canvas = document.createElement('canvas');
    canvas.width = px;
    canvas.height = px;
    const g = canvas.getContext('2d');
    g.fillStyle = '#FFFFFF';
    g.fillRect(0, 0, px, px);
    g.drawImage(img, 0, 0, px, px);
    let pixels = null;
    try {
      const S = 240;
      const small = document.createElement('canvas');
      small.width = S;
      small.height = S;
      const sg = small.getContext('2d');
      sg.drawImage(canvas, 0, 0, S, S);
      pixels = { data: sg.getImageData(0, 0, S, S).data, size: S };
    } catch { pixels = null; }
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('no PNG');
    const pngUrl = URL.createObjectURL(blob);
    urls.push(pngUrl);
    return { url: pngUrl, pixels, revoke };
  } catch (err) {
    console.warn('[puzzles] could not rasterize the picture; using the SVG', err);
    return { url: svgUrl, pixels: null, revoke };
  }
}

/** Parse SVG child markup into SVG-namespace nodes. */
function svgNodes(markup) {
  return [...fromMarkup(`<svg xmlns="http://www.w3.org/2000/svg">${markup}</svg>`).childNodes];
}

export async function mountJigsaw(root, ctx, { tier, pic, pictures }) {
  const store = ctx.store;
  const save = loadCurrent(store, 'jigsaw', tier.id, pic.id);
  const seed = save ? save.seed : newSeed();
  const cuts = makeCuts(tier, seed);
  const paths = Array.from({ length: cuts.count }, (_, i) => piecePath(cuts, i));
  const order = dealOrder(cuts.count, seed);
  const filled = new Set(save ? save.filled.filter((i) => i < cuts.count) : []);
  root.dataset.seed = String(seed);

  ctx.chrome.setBack({ icon: 'back', to: `#/puzzles/jigsaw/${encodeURIComponent(tier.id)}`, label: 'Pictures' });
  ctx.chrome.setActions([]);

  // The picture, rasterized once (at about the board's size on this screen).
  const scene = renderScene({ ...pic.parts, accessory: pic.parts.accessory || undefined, placement: pic.placement, fills: pic.fills, mode: 'thumb' });
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const px = Math.round(Math.min(1200, Math.max(600, Math.min(root.clientWidth || 600, root.clientHeight || 600) * dpr)));
  const raster = await rasterize(scene, px);
  ctx.onCleanup(raster.revoke);
  if (!ctx.isActive()) return undefined;
  const url = raster.url;
  const sigs = raster.pixels ? Array.from({ length: cuts.count }, (_, i) => cellSignature(cuts, i, raster.pixels.data, raster.pixels.size)) : null;
  const cls = pieceClasses(cuts, sigs);

  const pieceSVG = (i, cl) => {
    const b = pieceBox(cuts, i);
    const id = `pzc${++uid}`;
    return `<svg xmlns="http://www.w3.org/2000/svg" class="${cl}" viewBox="${b.x} ${b.y} ${b.w} ${b.h}" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">`
      + `<defs><clipPath id="${id}"><path d="${paths[i]}"/></clipPath></defs>`
      + `<image href="${url}" x="0" y="0" width="${PICTURE}" height="${PICTURE}" preserveAspectRatio="none" clip-path="url(#${id})"/>`
      + `<path class="pz-edge" d="${paths[i]}"/></svg>`;
  };

  // ---- board ------------------------------------------------------------------------------
  const slotsMarkup = paths.map((d, i) => `<path class="pz-slot" data-slot="${i}" d="${d}"/>`).join('');
  const board = fromMarkup(`<svg xmlns="http://www.w3.org/2000/svg" class="pz-board-svg" viewBox="0 0 ${PICTURE} ${PICTURE}" aria-hidden="true" focusable="false">`
    + `<rect class="pz-board-bg" x="0" y="0" width="${PICTURE}" height="${PICTURE}"/>`
    + (tier.ghost === 'always' ? `<image class="pz-ghost" href="${url}" x="0" y="0" width="${PICTURE}" height="${PICTURE}" preserveAspectRatio="none"/>` : '')
    + `<g class="pz-slots">${slotsMarkup}</g><g class="pz-hintlayer"></g><g class="pz-placed"></g></svg>`);
  const slotEl = (i) => board.querySelector(`.pz-slot[data-slot="${i}"]`);
  const placedLayer = board.querySelector('.pz-placed');
  const hintLayer = board.querySelector('.pz-hintlayer');
  const boardWrap = h('div', { class: 'pz-board', dataset: { cols: String(cuts.cols), rows: String(cuts.rows) } }, board);

  const drawPlaced = (slot, pop) => {
    const id = `pzc${++uid}`;
    const nodes = svgNodes(`<g class="pz-piece-on${pop ? ' pz-snap' : ''}" data-slot="${slot}"><defs><clipPath id="${id}"><path d="${paths[slot]}"/></clipPath></defs>`
      + `<image href="${url}" x="0" y="0" width="${PICTURE}" height="${PICTURE}" preserveAspectRatio="none" clip-path="url(#${id})"/><path class="pz-edge" d="${paths[slot]}"/></g>`);
    placedLayer.append(...nodes);
    slotEl(slot)?.classList.add('is-filled');
  };
  filled.forEach((s) => drawPlaced(s, false));

  // ---- tray -------------------------------------------------------------------------------
  const tray = h('div', { class: 'pz-tray' });
  const panel = h('div', { class: 'pz-panel' }, tray);
  const play = h('div', { class: 'pz-play pz-jigsaw', dataset: { tier: tier.id } }, boardWrap, panel);
  root.append(play);

  let hand = [];         // piece ids shown in the tray, by tray position
  let handSize = 6;
  let selected = -1;     // tap-to-place: the lifted piece
  let hint = null;       // { cls, slot }
  let won = false;
  let pendingLayout = false;
  const misses = new Map();
  const offs = new Map(); // tray element -> draggable off()
  const pool = () => order.filter((i) => !filled.has(i) && !hand.includes(i));

  const art = () => ({ animal: pic.ids.animal, accessory: pic.ids.accessory, background: pic.ids.background, fills: pic.fills });
  function persist() {
    saveCurrent(store, 'jigsaw', {
      tier: tier.id, pic: pic.id, seed, filled: [...filled],
      ...(pic.id === MINE ? { art: art() } : {}),
    });
  }

  function select(i) {
    selected = i;
    tray.querySelectorAll('.pz-tpiece').forEach((el) => el.classList.toggle('is-selected', Number(el.dataset.piece) === i));
    board.classList.toggle('is-choosing', i >= 0);
  }

  function makeTrayPiece(i) {
    const el = h('button', { class: 'pz-tpiece', type: 'button', dataset: { piece: String(i), cls: String(cls[i]) }, 'aria-label': 'Puzzle piece' },
      fromMarkup(pieceSVG(i, 'pz-tpiece-svg')));
    let centre = null;
    const ghostFor = () => {
      const b = pieceBox(cuts, Number(el.dataset.shape ?? el.dataset.piece));
      const scale = boardWrap.getBoundingClientRect().width / PICTURE;
      const inner = fromMarkup(pieceSVG(Number(el.dataset.shape ?? el.dataset.piece), 'pz-ghost-svg'));
      inner.style.width = `${b.w * scale}px`;
      inner.style.height = `${b.h * scale}px`;
      return h('div', { class: 'pz-ghost-wrap' }, inner);
    };
    const off = draggable(el, {
      ghost: ghostFor,
      onTap: () => {
        nudge.poke();
        if (won) return;
        const p = Number(el.dataset.piece);
        if (selected === p) { select(-1); ctx.sound.play('tap'); return; }
        ctx.sound.play('pick');
        select(p);
      },
      onStart: () => { nudge.poke(); select(-1); ctx.sound.play('pick'); centre = null; },
      onMove: ({ x, y }) => {
        const g = document.querySelector('.drag-ghost.pz-ghost-wrap');
        const r = g ? g.getBoundingClientRect() : null;
        centre = r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x, y };
        markOver(centre);
      },
      onDrop: ({ x, y }) => {
        markOver(null);
        tryPlace(Number(el.dataset.piece), centre || { x, y }, true, el);
        afterDrag();
      },
      onCancel: () => { markOver(null); afterDrag(); },
    });
    offs.set(el, off);
    return el;
  }

  function removeTrayPiece(el) {
    offs.get(el)?.();
    offs.delete(el);
    el.remove();
  }

  /** (Re)build the tray from `hand`, keeping elements that are already there. */
  function renderTray() {
    const existing = new Map([...tray.querySelectorAll('.pz-tpiece')].map((el) => [Number(el.dataset.piece), el]));
    while (hand.length < handSize && pool().length) hand.push(pool()[0]);
    while (hand.length > handSize) hand.pop();
    for (const [p, el] of existing) if (!hand.includes(p)) removeTrayPiece(el);
    if (selected >= 0 && !hand.includes(selected)) select(-1); // the lifted piece left the tray (a smaller hand)
    hand.forEach((p, k) => {
      let el = existing.get(p);
      if (!el || !el.isConnected) el = makeTrayPiece(p);
      if (tray.children[k] !== el) tray.insertBefore(el, tray.children[k] || null);
    });
    if (hint) markHint();
  }

  function layout(w, hgt) {
    if (isDragging()) { pendingLayout = true; return; }
    const { side, board: bs } = splitLayout(w, hgt, { panelMin: side0(w, hgt) ? 170 : 150 });
    play.classList.toggle('is-side', side);
    play.style.setProperty('--bs', `${bs}px`);
    // Tray: pieces as big as on the board when they fit, never under 64 px.
    const pw = side ? w - bs - 36 : w - 16;
    const ph = side ? hgt - 16 : hgt - bs - 36;
    const b = pieceBox(cuts, 0);
    const big = Math.max(64, Math.floor((Math.max(b.w, b.h) / PICTURE) * bs));
    const remaining = cuts.count - filled.size;
    const want = Math.min(remaining, side ? 8 : 6);
    const gap = 10;
    const cap = (s) => Math.max(0, Math.floor((pw + gap) / (s + gap))) * Math.max(0, Math.floor((ph + gap) / (s + gap)));
    let s = big;
    while (s > 64 && cap(s) < want) s -= 2;
    if (cap(s) < Math.min(want, 4)) s = 64;
    handSize = Math.max(1, Math.min(want, cap(s) || 1));
    play.style.setProperty('--ps', `${s}px`);
    renderTray();
  }
  const side0 = (w, hgt) => w > hgt * 1.05;
  function afterDrag() {
    if (pendingLayout) {
      pendingLayout = false;
      layout(root.clientWidth, root.clientHeight);
    }
  }

  // ---- placing ----------------------------------------------------------------------------
  const toPicture = (pt) => {
    const r = board.getBoundingClientRect();
    return { x: ((pt.x - r.left) / r.width) * PICTURE, y: ((pt.y - r.top) / r.height) * PICTURE };
  };
  let overSlot = -1;
  function markOver(pt) {
    const s = pt ? slotAt(cuts, toPicture(pt).x, toPicture(pt).y, 0.5) : -1;
    const next = s >= 0 && !filled.has(s) ? s : -1;
    if (next === overSlot) return;
    if (overSlot >= 0) slotEl(overSlot)?.classList.remove('is-over');
    overSlot = next;
    if (overSlot >= 0) slotEl(overSlot)?.classList.add('is-over');
  }

  /** The slot a drop at picture point q means for piece p: a fitting empty spot nearby first. */
  function slotFor(p, q, lenient) {
    if (lenient) {
      for (let s = 0; s < cuts.count; s++) {
        if (filled.has(s) || !fits(cls, p, s)) continue;
        const r = cellRect(cuts, s);
        const mx = r.w * LENIENCY;
        const my = r.h * LENIENCY;
        if (q.x >= r.x - mx && q.x <= r.x + r.w + mx && q.y >= r.y - my && q.y <= r.y + r.h + my) return s;
      }
    }
    return slotAt(cuts, q.x, q.y, 0.5);
  }

  function tryPlace(p, pt, lenient, el) {
    if (won || filled.has(p) && !hand.includes(p)) return;
    nudge.poke();
    const q = toPicture(pt);
    const s = slotFor(p, q, lenient);
    if (s < 0 || filled.has(s)) {
      // off the board, or a spot that is already done: it just goes back
      ctx.sound.play('tap');
      if (el) flash(el, 'pz-back', 400);
      return;
    }
    if (!fits(cls, p, s)) {
      ctx.sound.play('tryAgain');
      if (el) flash(el, 'wobble');
      const n = (misses.get(cls[p]) || 0) + 1;
      misses.set(cls[p], n);
      if (n >= 2 && !(hint && hint.cls === cls[p])) {
        showHint(p);
        ctx.say(SAY.jigsawWrong);
        ctx.say(SAY.jigsawHint, { interrupt: false });
      } else ctx.say(SAY.jigsawWrong);
      return;
    }
    place(p, s);
  }

  function place(p, s) {
    filled.add(s);
    // Interchangeable pieces: p went into s. If the tray holds s's own piece (it looks exactly
    // like p), that one now stands for p's empty spot.
    const k = hand.indexOf(p);
    const els = [...tray.querySelectorAll('.pz-tpiece')];
    const pEl = els.find((el) => Number(el.dataset.piece) === p);
    if (p !== s && hand.includes(s)) {
      const sEl = els.find((el) => Number(el.dataset.piece) === s);
      if (sEl) {
        sEl.dataset.shape = sEl.dataset.shape ?? String(s);
        sEl.dataset.piece = String(p);
      }
      hand[hand.indexOf(s)] = p;
      hand.splice(k, 1);
    } else if (k >= 0) {
      hand.splice(k, 1);
    }
    if (pEl) removeTrayPiece(pEl);
    if (selected === p) select(-1);
    drawPlaced(s, true);
    ctx.sound.play('drop');
    if (hint && hint.cls === cls[s]) clearHint();
    misses.delete(cls[s]);
    if (filled.size === cuts.count) { win(); return; }
    persist();
    // the next piece is dealt into the place the placed one left
    const next = pool()[0];
    if (next !== undefined && hand.length < handSize) hand.splice(Math.max(0, Math.min(k, hand.length)), 0, next);
    renderTray();
  }

  // ---- hint -------------------------------------------------------------------------------
  function showHint(p) {
    const slot = [...Array(cuts.count).keys()].find((s) => !filled.has(s) && fits(cls, p, s));
    if (slot === undefined) return;
    hint = { cls: cls[p], slot };
    markHint();
  }
  function markHint() {
    board.querySelectorAll('.pz-slot.is-hint').forEach((el) => el.classList.remove('is-hint'));
    hintLayer.replaceChildren();
    tray.querySelectorAll('.pz-tpiece').forEach((el) => el.classList.toggle('is-hinted', !!hint && Number(el.dataset.cls) === hint.cls));
    if (!hint) return;
    slotEl(hint.slot)?.classList.add('is-hint');
    if (tier.ghost !== 'always') {
      const id = `pzc${++uid}`;
      hintLayer.append(...svgNodes(`<defs><clipPath id="${id}"><path d="${paths[hint.slot]}"/></clipPath></defs>`
        + `<image class="pz-hint-ghost" href="${url}" x="0" y="0" width="${PICTURE}" height="${PICTURE}" preserveAspectRatio="none" clip-path="url(#${id})"/>`));
    }
  }
  function clearHint() {
    hint = null;
    markHint();
  }

  // ---- tap a spot (tap-to-place) ------------------------------------------------------------
  boardWrap.addEventListener('click', (e) => {
    if (won) return;
    nudge.poke();
    if (selected < 0) {
      // no piece lifted: not a miss, just say how
      const first = tray.querySelector('.pz-tpiece');
      if (first) flash(first, 'wobble');
      ctx.say(SAY.jigsawPickFirst);
      return;
    }
    tryPlace(selected, { x: e.clientX, y: e.clientY }, false, tray.querySelector(`.pz-tpiece[data-piece="${selected}"]`));
  });

  // ---- win --------------------------------------------------------------------------------
  async function win() {
    won = true;
    nudge.stop();
    select(-1);
    clearCurrent(store, 'jigsaw');
    // My painting: the check mark belongs to THIS painting (a later one has another key)
    store.set(`done.jigsaw.${tier.id}.${pic.id}`, pic.id === MINE ? paintingKey(art()) : true);
    board.classList.add('is-done');
    tray.replaceChildren();
    tray.remove();
    await wait(450);
    if (!ctx.isActive()) return;
    const done = store.get(`done.jigsaw.${tier.id}`, {}) || {};
    const curated = pictures.filter((p) => p.id !== MINE);
    const allDone = curated.length > 0 && curated.every((p) => done[p.id] === true);
    ctx.celebrate({ big: allDone });
    ctx.instruct([ctx.praise(), ...(allDone ? [SAY.jigsawLast] : []), SAY.nextPuzzle]);
    const idx = pictures.findIndex((p) => p.id === pic.id);
    const next = pictures[(idx + 1) % pictures.length];
    const here = `#/puzzles/jigsaw/${encodeURIComponent(tier.id)}`;
    showWinCard(panel, ctx, [
      { id: 'list', icon: 'grid', label: 'Pictures', onTap: () => ctx.navigate(here) },
      { id: 'again', icon: 'retry', label: 'Play again', kind: 'yellow', onTap: () => {
        // My painting: a fresh save (new seed, nothing placed) keeps this painting's snapshot, so
        // Again is the same painting even when Coloring no longer has it.
        if (pic.id === MINE) saveCurrent(store, 'jigsaw', { tier: tier.id, pic: MINE, seed: newSeed(), filled: [], art: art() });
        else clearCurrent(store, 'jigsaw');
        ctx.navigate(`${here}/${encodeURIComponent(pic.id)}`);
      } },
      { id: 'next', icon: 'next', label: 'Next picture', kind: 'next', onTap: () => { clearCurrent(store, 'jigsaw'); ctx.navigate(`${here}/${encodeURIComponent(next.id)}`); } },
    ]);
  }

  // ---- start ------------------------------------------------------------------------------
  const nudge = idleNudge(ctx, () => {
    const el = hint ? tray.querySelector('.pz-tpiece.is-hinted') : tray.querySelector('.pz-tpiece');
    if (el) flash(el, 'wobble');
  });
  const stopWatch = watchSize(root, layout);
  ctx.onCleanup(stopWatch);
  ctx.onCleanup(() => { offs.forEach((off) => off()); offs.clear(); });
  ctx.instruct(tier.id === 'little' ? [SAY.jigsawIntro, SAY.jigsawTapToo] : SAY.jigsawIntro);
  if (filled.size === cuts.count) win(); // a save that was already complete
  return undefined;
}
