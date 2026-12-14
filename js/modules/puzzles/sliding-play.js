// Puzzle Box — the sliding tiles screen (#/puzzles/sliding/<tier>).
//
// A curated picture (picked by the seed) cut into size x size tiles, the bottom-right one missing.
// The board is made by sliding tiles from the solved picture (sliding.js makeSliding), so it can
// always be solved. Tap a tile next to the empty spot (or swipe it toward the spot): it slides.
//   a tile next to the empty spot   slides (step sound), saved
//   any other tile / the empty spot  tryAgain, the tile wobbles, "Only a tile next to the empty
//                                    spot can slide." = a miss (not a failure)
//   2 misses in a row, 8 s idle, or 6 slides that never bring the picture closer
//                                    hint: the tile to slide next glows, "Slide the glowing tile!"
//                                    (up to 3 x 3 always one move closer to solved; on 4 x 4 the
//                                    trail's step back, which always shortens the way home)
// The panel shows the whole picture (the goal) and, on big / super, how many slides so far (never
// a score). Win: the missing tile pops in, celebrate, praise + "Tap the green arrow for a new
// puzzle!", card with Sizes and Next.
// Board exception (docs/ARCHITECTURE.md rule 2): the Super 4 x 4 tiles are about 63 px at
// 640 x 360 (plain <div>s, audited at BOARD_TAP_MIN); 2 x 2 and 3 x 3 tiles stay >= 64 px.
import { h, icon, flash, wait } from '../../core/dom.js';
import { watchSize } from '../coloring/fit.js';
import { renderScene } from '../coloring/scene.js';
import { makeSliding, tracker, isNext, isSolved, gapOf, hintMove, distance, distanceTable, MAX_EXACT } from './sliding.js';
import { newSeed } from './rng.js';
import { SAY } from './lines.js';
import { loadCurrent, saveCurrent, clearCurrent } from './save.js';
import { splitLayout, showWinCard, idleNudge } from './common.js';
import { rasterize } from './jigsaw-play.js';

const SWIPE = 24; // px a finger must travel for a swipe
const STUCK_MOVES = 6; // slides in a row that never bring the picture closer -> the hint

export async function mountSliding(root, ctx, { tier, pictures }) {
  const store = ctx.store;
  const n = tier.size;
  const save = loadCurrent(store, 'sliding', tier.id, null);
  let trail = save && Array.isArray(save.moves) ? tracker(n, save.moves) : null;
  if (trail && isSolved(trail.board)) trail = null;
  const restored = !!trail;
  const seed = restored ? save.seed : newSeed();
  if (!trail) trail = tracker(n, makeSliding(tier, seed).moves);
  const pic = (restored && pictures.find((p) => p.id === save.image)) || pictures[seed % pictures.length];
  let count = restored && Number.isInteger(save.count) && save.count >= 0 ? save.count : 0;
  root.dataset.seed = String(seed);

  ctx.chrome.setBack({ icon: 'back', to: '#/puzzles/sliding', label: 'Sizes' });
  ctx.chrome.setActions([]);

  // The picture, rasterized once like the jigsaw's (a PNG blob; every tile shows a part of it).
  const scene = renderScene({ ...pic.parts, accessory: pic.parts.accessory || undefined, placement: pic.placement, fills: pic.fills, mode: 'thumb' });
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const px = Math.round(Math.min(1200, Math.max(600, Math.min(root.clientWidth || 600, root.clientHeight || 600) * dpr)));
  const raster = await rasterize(scene, px);
  ctx.onCleanup(raster.revoke);
  if (!ctx.isActive()) return undefined;
  const url = raster.url;

  // ---- board ------------------------------------------------------------------------------
  const GAP = n * n - 1;
  const tileEl = (t) => {
    const r = Math.floor(t / n);
    const c = t % n;
    const img = h('span', {
      class: 'pz-tile-img',
      style: {
        backgroundImage: `url("${url}")`,
        backgroundSize: `${n * 100}% ${n * 100}%`,
        backgroundPosition: `${n > 1 ? (c * 100) / (n - 1) : 0}% ${n > 1 ? (r * 100) / (n - 1) : 0}%`,
      },
    });
    return h('div', { class: 'pz-tile', dataset: { tile: String(t) } }, img,
      tier.numbers && t !== GAP ? h('span', { class: 'pz-tile-num', 'aria-hidden': 'true' }, String(t + 1)) : null);
  };
  const tiles = Array.from({ length: n * n }, (_, t) => tileEl(t));
  const slots = h('div', { class: 'pz-slide-gap' });
  const slideEl = h('div', { class: 'pz-slide', style: { '--n': String(n) }, dataset: { size: String(n) } }, slots, tiles.slice(0, GAP));
  const boardWrap = h('div', { class: 'pz-board pz-board-slide' }, slideEl);

  function placeTiles() {
    trail.board.forEach((t, cell) => {
      const el = tiles[t];
      el.style.setProperty('--r', String(Math.floor(cell / n)));
      el.style.setProperty('--c', String(cell % n));
      el.dataset.cell = String(cell);
    });
    const g = gapOf(trail.board);
    slots.style.setProperty('--r', String(Math.floor(g / n)));
    slots.style.setProperty('--c', String(g % n));
  }
  placeTiles();

  // ---- panel: the goal picture and the slide counter -----------------------------------------
  const preview = h('img', { class: 'pz-preview', src: url, alt: '' });
  const countNum = h('span', { class: 'pz-moves-num' }, String(count));
  const counter = tier.counter ? h('div', { class: 'pz-moves', 'aria-label': 'Slides' }, icon('next'), countNum) : null;
  const side = h('div', { class: 'pz-side' }, preview, counter);
  const panel = h('div', { class: 'pz-panel' }, side);
  const play = h('div', { class: 'pz-play pz-sliding', dataset: { tier: tier.id, size: String(n) } }, boardWrap, panel);
  root.append(play);

  // ---- play -------------------------------------------------------------------------------
  let won = false;
  let missRun = 0;
  let hint = -1; // the cell of the tile to slide next, while the hint shows
  // How far from solved (up to 3 x 3 the exact moves left; 4 x 4 the trail, the way home).
  const away = () => (n <= MAX_EXACT ? distance(trail.board, n) : trail.length);
  let best = null; // the closest the board has been (measured lazily at the first slide)
  let drift = 0;   // slides since the board last got closer

  function persist() {
    saveCurrent(store, 'sliding', { tier: tier.id, pic: null, seed, filled: [], moves: trail.moves, image: pic.id, count });
  }

  function tryMove(cell) {
    nudge.poke();
    if (won) return;
    const g = gapOf(trail.board);
    if (cell >= 0 && cell !== g && isNext(n, g, cell)) {
      if (best === null) best = away();
      trail.step(cell);
      count++;
      countNum.textContent = String(count);
      placeTiles();
      ctx.sound.play('step');
      missRun = 0;
      clearHint();
      if (isSolved(trail.board)) { win(); return; }
      persist();
      // legal slides that never bring the picture closer: after STUCK_MOVES of them, the hint
      const d = away();
      if (d < best) { best = d; drift = 0; } else if (++drift >= STUCK_MOVES) {
        drift = 0;
        showHint();
        if (hint >= 0) ctx.say(SAY.slidingHint);
      }
      return;
    }
    // a tile that cannot slide (or the empty spot): not a failure, just a nudge
    ctx.sound.play('tryAgain');
    const t = cell >= 0 ? trail.board[cell] : -1;
    if (t >= 0 && t !== GAP) flash(tiles[t], 'wobble');
    missRun++;
    ctx.say(SAY.slidingStuck);
    if (missRun >= 2 && hint < 0) {
      showHint();
      if (hint >= 0) ctx.say(SAY.slidingHint, { interrupt: false });
    }
  }

  function showHint() {
    hint = hintMove(trail.board, n, trail);
    markHint();
  }
  function markHint() {
    tiles.forEach((el) => el.classList.remove('is-hint'));
    slots.classList.toggle('is-hint', hint >= 0);
    if (hint >= 0) tiles[trail.board[hint]].classList.add('is-hint');
  }
  function clearHint() {
    hint = -1;
    markHint();
  }

  // Taps (click) and swipes (pointer down + up on a tile, toward the empty spot).
  let press = null;
  let swallowClick = false;
  slideEl.addEventListener('pointerdown', (e) => {
    const el = e.target instanceof Element ? e.target.closest('.pz-tile') : null;
    press = el ? { x: e.clientX, y: e.clientY, cell: Number(el.dataset.cell) } : null;
  });
  slideEl.addEventListener('pointerup', (e) => {
    if (!press) return;
    const dx = e.clientX - press.x;
    const dy = e.clientY - press.y;
    const cell = press.cell;
    press = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE) return; // a tap: the click handles it
    swallowClick = true;
    setTimeout(() => { swallowClick = false; }, 400);
    const g = gapOf(trail.board);
    const toward = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? cell + 1 : cell - 1) : (dy > 0 ? cell + n : cell - n);
    if (toward === g && isNext(n, g, cell)) tryMove(cell);
    else if (isNext(n, g, cell)) { nudge.poke(); flash(tiles[trail.board[cell]], 'wobble'); } // swiped the wrong way: no miss
    else tryMove(cell);
  });
  slideEl.addEventListener('pointercancel', () => { press = null; });
  slideEl.addEventListener('click', (e) => {
    if (swallowClick) { swallowClick = false; return; }
    const el = e.target instanceof Element ? e.target.closest('.pz-tile') : null;
    if (el) { tryMove(Number(el.dataset.cell)); return; }
    // the empty spot (or a gutter): which cell was it?
    const r = slideEl.getBoundingClientRect();
    const c = Math.floor(((e.clientX - r.left) / r.width) * n);
    const rr = Math.floor(((e.clientY - r.top) / r.height) * n);
    if (c >= 0 && c < n && rr >= 0 && rr < n) tryMove(rr * n + c);
  });

  // ---- layout -----------------------------------------------------------------------------
  function layout(w, hgt) {
    const { side: isSide, board: bs } = splitLayout(w, hgt, { panelMin: 110 });
    play.classList.toggle('is-side', isSide);
    play.style.setProperty('--bs', `${bs}px`);
    const pw = isSide ? w - bs - 36 : w - 16;
    const ph = (isSide ? hgt - 16 : hgt - bs - 36) - (counter ? 56 : 0);
    play.style.setProperty('--pv', `${Math.max(48, Math.min(220, pw, ph))}px`);
  }

  // ---- win --------------------------------------------------------------------------------
  async function win() {
    won = true;
    nudge.stop();
    clearHint();
    clearCurrent(store, 'sliding');
    const prev = Number(store.get(`solved.sliding.${tier.id}`, 0));
    store.set(`solved.sliding.${tier.id}`, (Number.isFinite(prev) && prev > 0 ? Math.floor(prev) : 0) + 1);
    await wait(260); // let the last tile finish sliding
    if (!ctx.isActive()) return;
    const last = tiles[GAP];
    last.classList.add('pop-in');
    slideEl.append(last);
    placeTiles();
    play.classList.add('is-done');
    await wait(450);
    if (!ctx.isActive()) return;
    side.remove();
    ctx.celebrate();
    ctx.instruct([ctx.praise(), SAY.nextPuzzle]);
    showWinCard(panel, ctx, [
      { id: 'list', icon: 'grid', label: 'Sizes', onTap: () => ctx.navigate('#/puzzles/sliding') },
      { id: 'next', icon: 'next', label: 'New puzzle', kind: 'next', onTap: () => { clearCurrent(store, 'sliding'); ctx.navigate(`#/puzzles/sliding/${encodeURIComponent(tier.id)}`); } },
    ]);
  }

  // ---- start ------------------------------------------------------------------------------
  const nudge = idleNudge(ctx, () => {
    if (hint >= 0) { flash(tiles[trail.board[hint]], 'wobble'); return; }
    showHint();
    if (hint >= 0) ctx.say(SAY.slidingHint);
  });
  if (n === MAX_EXACT) {
    // build the 3 x 3 distance table (a few tens of ms) while the child looks at the board,
    // so the first hint is instant
    const t = setTimeout(() => { if (ctx.isActive()) distanceTable(n); }, 900);
    ctx.onCleanup(() => clearTimeout(t));
  }
  ctx.onCleanup(watchSize(root, layout));
  ctx.instruct([SAY.slidingGoal, SAY.slidingHow]);
  return undefined;
}
