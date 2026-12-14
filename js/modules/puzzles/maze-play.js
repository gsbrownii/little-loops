// Puzzle Box — the maze screen (#/puzzles/maze/<tier>).
//
// A generated perfect maze (maze.js makeMaze; the seed is saved). An animal from the curated
// pictures (with its colors, picked by the seed) starts in one corner; a treat waits in the
// opposite one. The child drags the animal along the corridors (it follows the finger cell by
// cell and never goes through a wall: maze.js followFinger), or taps the next spot (or a spot
// further along a straight open corridor). The path walked so far is drawn as a trail; walking
// back shortens it.
//   a wall in the way   bump sound, the animal wobbles, "Bump! That is a wall. Try another way."
//                       = a bump (never a failure). The maze's outer edge is not a bump.
//   a tap far away      tryAgain, the animal wobbles, "Start from the animal!" (a miss, like a bump)
//   2 misses (bumps / far taps), or 8 s idle -> hint: the next few cells of the way glow
//   (tier.hint), "Follow the glowing path!"; they go out as the animal walks over them, or all at
//   once when it leaves the way. The wall sound is `bump` (the collision itself, as in Robot Puzzles).
// Win: the treat is eaten, celebrate, praise + "Yum! You found the treat!" + "Tap the green arrow
// for a new puzzle!", card with Sizes and Next.
// Board exception (docs/ARCHITECTURE.md rule 2): the maze is one <svg>, not a grid of buttons; the
// cells are smaller than 64 px on phones (about 60 / 41 / 31 px at 640 x 360), which works
// because the animal is dragged along corridors with snapping, not aimed at.
import { h, fromMarkup, flash, wait } from '../../core/dom.js';
import { watchSize } from '../coloring/fit.js';
import { renderScene } from '../coloring/scene.js';
import { tokenSVG } from '../machine/tokens.js';
import { makeMaze, followFinger, tapTarget, stepTrail, validTrail, hintCells } from './maze.js';
import { mazeWallsPath } from './art.js';
import { newSeed } from './rng.js';
import { SAY } from './lines.js';
import { loadCurrent, saveCurrent, clearCurrent } from './save.js';
import { splitLayout, showWinCard, idleNudge } from './common.js';

const U = 10;                       // SVG units per cell
const TREATS = ['cupcake', 'apple'];
const GRAB = 1.0;                   // a press this close (in cells) to the animal picks it up
const WALL_LINE_MS = 1500;          // say the wall line at most this often

/** The animal of a picture (with its colors) as SVG markup for a 300 x 300 box, no paper behind it. */
function animalMarkup(pic) {
  const svg = renderScene({ animal: pic.parts.animal, accessory: pic.parts.accessory || undefined, placement: { x: 0, y: 0, scale: 1 }, fills: pic.fills, mode: 'thumb' });
  return svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '').replace(/^<rect[^>]*\/>/, '');
}
const inner = (markup) => markup.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');

export function mountMaze(root, ctx, { tier, pictures }) {
  const store = ctx.store;
  const save = loadCurrent(store, 'maze', tier.id, null);
  const seed = save ? save.seed : newSeed();
  const maze = makeMaze(tier, seed);
  const { n } = maze;
  let trail = save && validTrail(maze, save.filled) && save.filled[save.filled.length - 1] !== maze.goal ? [...save.filled] : [maze.start];
  let pos = trail[trail.length - 1];
  const pic = pictures[seed % pictures.length];
  const treat = TREATS[Math.floor(seed / 7) % TREATS.length];
  root.dataset.seed = String(seed);

  ctx.chrome.setBack({ icon: 'back', to: '#/puzzles/maze', label: 'Sizes' });
  ctx.chrome.setActions([]);

  // ---- board ------------------------------------------------------------------------------
  const animal = animalMarkup(pic);
  const W = n * U;
  const xy = (cell) => [(cell % n) * U, Math.floor(cell / n) * U];
  const [gx, gy] = xy(maze.goal);
  const [sx, sy] = xy(maze.start);
  const wall = Math.max(1.1, 2.2 - n * 0.12);
  const board = fromMarkup(`<svg xmlns="http://www.w3.org/2000/svg" class="pz-maze-svg" viewBox="${-wall / 2} ${-wall / 2} ${W + wall} ${W + wall}" aria-hidden="true" focusable="false">`
    + `<rect class="pz-maze-floor" x="0" y="0" width="${W}" height="${W}"/>`
    + `<rect class="pz-maze-home" x="${sx + 1}" y="${sy + 1}" width="${U - 2}" height="${U - 2}" rx="2"/>`
    + '<g class="pz-maze-hints"></g>'
    + `<polyline class="pz-maze-trail" points="" style="stroke-width:${U * 0.34}px"/>`
    + `<path class="pz-maze-walls" d="${mazeWallsPath(maze, U)}" style="stroke-width:${wall}px"/>`
    + `<g class="pz-maze-treat"><svg x="${gx + 1}" y="${gy + 1}" width="${U - 2}" height="${U - 2}" viewBox="0 0 100 100" overflow="visible">${inner(tokenSVG(treat))}</svg></g>`
    + `<g class="pz-maze-walker"><g class="pz-maze-body"><svg x="${-0.5}" y="${-1}" width="${U + 1}" height="${U + 1}" viewBox="-20 -50 340 350" overflow="visible">${animal}</svg></g></g>`
    + '</svg>');
  const hintLayer = board.querySelector('.pz-maze-hints');
  const trailEl = board.querySelector('.pz-maze-trail');
  const walker = board.querySelector('.pz-maze-walker');
  const body = board.querySelector('.pz-maze-body');
  const treatEl = board.querySelector('.pz-maze-treat');
  const boardWrap = h('div', { class: 'pz-board pz-board-maze', dataset: { size: String(n) } }, board);

  function draw() {
    const [x, y] = xy(pos);
    walker.style.transform = `translate(${x}px, ${y}px)`;
    trailEl.setAttribute('points', trail.map((c) => { const [cx, cy] = xy(c); return `${cx + U / 2},${cy + U / 2}`; }).join(' '));
    board.dataset.pos = String(pos);
  }
  draw();

  // ---- panel: the goal (animal -> treat) --------------------------------------------------
  const goalCard = fromMarkup(`<svg xmlns="http://www.w3.org/2000/svg" class="pz-goal" viewBox="0 0 300 120" aria-hidden="true" focusable="false">`
    + `<svg x="0" y="4" width="110" height="110" viewBox="-20 -50 340 350" overflow="visible">${animal}</svg>`
    + '<path d="M128 60 H182 M166 42 L184 60 L166 78" fill="none" stroke="#2B2D42" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>'
    + `<svg x="200" y="12" width="96" height="96" viewBox="0 0 100 100">${inner(tokenSVG(treat))}</svg></svg>`);
  const panel = h('div', { class: 'pz-panel' }, goalCard);
  const play = h('div', { class: 'pz-play pz-maze', dataset: { tier: tier.id, size: String(n) } }, boardWrap, panel);
  root.append(play);

  // ---- play -------------------------------------------------------------------------------
  let won = false;
  let bumps = 0;
  let hint = [];            // cells lit by the hint, in walking order
  let bumpKey = '';         // one bump per wall until the animal moves
  let wallSaidAt = -Infinity;

  function persist() {
    saveCurrent(store, 'maze', { tier: tier.id, pic: null, seed, filled: trail });
  }

  function walk(cells) {
    if (!cells.length || won) return;
    for (const cell of cells) {
      trail = stepTrail(trail, cell);
      pos = cell;
      bumpKey = '';
      if (hint.length) {
        if (hint[0] === cell) hint.shift();
        else hint = [];
      }
      if (pos === maze.goal) break;
    }
    markHint();
    draw();
    ctx.sound.play('step');
    if (pos === maze.goal) { win(); return; }
    persist();
  }

  /** Count a miss (a bump or a far tap); the 2nd lights the hint. True when the hint just lit. */
  function countMiss() {
    bumps++;
    if (bumps < 2 || hint.length) return false;
    showHint();
    bumps = 0;
    return true;
  }
  function showHint() {
    hint = hintCells(maze, pos, tier.hint);
    markHint();
  }

  function bump(dir) {
    const key = `${pos}:${dir.id}`;
    if (key === bumpKey) return;
    bumpKey = key;
    ctx.sound.play('bump');
    flash(body, 'wobble');
    const now = performance.now();
    if (countMiss()) {
      ctx.say(SAY.mazeWall);
      ctx.say(SAY.mazeHint, { interrupt: false });
      wallSaidAt = now;
      return;
    }
    if (now - wallSaidAt > WALL_LINE_MS) {
      wallSaidAt = now;
      ctx.say(SAY.mazeWall);
    }
  }

  function farTap() {
    ctx.sound.play('tryAgain');
    flash(body, 'wobble');
    ctx.say(SAY.mazeFromAnimal);
    if (countMiss()) ctx.say(SAY.mazeHint, { interrupt: false });
  }

  function markHint() {
    hintLayer.replaceChildren(...hint.map((cell, k) => {
      const [x, y] = xy(cell);
      return fromMarkup(`<svg xmlns="http://www.w3.org/2000/svg"><rect class="pz-maze-hint" x="${x + 1.5}" y="${y + 1.5}" width="${U - 3}" height="${U - 3}" rx="2.5" style="animation-delay:${k * 0.15}s"/></svg>`).firstChild;
    }));
  }

  // ---- pointer: drag the animal, or tap a spot --------------------------------------------
  const toCells = (e) => {
    const r = board.getBoundingClientRect();
    const k = (W + wall) / U;
    return { fx: ((e.clientX - r.left) / r.width) * k - wall / (2 * U), fy: ((e.clientY - r.top) / r.height) * k - wall / (2 * U) };
  };
  let press = null; // { id, x, y, drag, moved }
  board.addEventListener('pointerdown', (e) => {
    if (won) return;
    if (press) {
      if (press.id !== e.pointerId) return; // a second finger while the first is still down
      press = null;                          // the same pointer again: its release was missed
      board.classList.remove('is-dragging');
    }
    nudge.poke();
    const { fx, fy } = toCells(e);
    const near = Math.max(Math.abs(fx - ((pos % n) + 0.5)), Math.abs(fy - (Math.floor(pos / n) + 0.5))) <= GRAB;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, drag: near, moved: false };
    // capture every press, so its release always comes back here (even off the board)
    try { board.setPointerCapture(e.pointerId); } catch { /* old browsers: moves still arrive while over the board */ }
    if (near) {
      board.classList.add('is-dragging');
      ctx.sound.play('pick');
    }
  });
  board.addEventListener('pointermove', (e) => {
    if (!press || press.id !== e.pointerId || !press.drag || won) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 6) press.moved = true;
    const { fx, fy } = toCells(e);
    const res = followFinger(maze, pos, fx, fy);
    walk(res.cells);
    if (res.bump) bump(res.bump);
  });
  const endPress = (e, cancelled) => {
    if (!press || press.id !== e.pointerId) return;
    const p = press;
    press = null;
    board.classList.remove('is-dragging');
    if (cancelled || won) return;
    nudge.poke();
    if (p.drag && p.moved) return;
    // a tap
    const { fx, fy } = toCells(e);
    const c = Math.floor(fx);
    const r = Math.floor(fy);
    if (c < 0 || r < 0 || c >= n || r >= n) return;
    const res = tapTarget(maze, pos, r * n + c);
    if (res.bump) bump(res.bump);
    else if (res.far) farTap();
    else walk(res.cells);
  };
  board.addEventListener('pointerup', (e) => endPress(e, false));
  board.addEventListener('pointercancel', (e) => endPress(e, true));
  board.addEventListener('lostpointercapture', (e) => endPress(e, true)); // after pointerup press is already null

  // ---- layout -----------------------------------------------------------------------------
  function layout(w, hgt) {
    const { side, board: bs } = splitLayout(w, hgt, { panelMin: 110 });
    play.classList.toggle('is-side', side);
    play.style.setProperty('--bs', `${bs}px`);
    const pw = side ? w - bs - 36 : w - 16;
    const ph = side ? hgt - 16 : hgt - bs - 36;
    play.style.setProperty('--pv', `${Math.max(60, Math.min(280, pw, ph * 2.5))}px`);
  }

  // ---- win --------------------------------------------------------------------------------
  async function win() {
    won = true;
    nudge.stop();
    hint = [];
    markHint();
    clearCurrent(store, 'maze');
    const prev = Number(store.get(`solved.maze.${tier.id}`, 0));
    store.set(`solved.maze.${tier.id}`, (Number.isFinite(prev) && prev > 0 ? Math.floor(prev) : 0) + 1);
    treatEl.classList.add('is-eaten');
    play.classList.add('is-done');
    await wait(450);
    if (!ctx.isActive()) return;
    goalCard.remove();
    ctx.celebrate();
    ctx.instruct([ctx.praise(), SAY.mazeYum, SAY.nextPuzzle]);
    showWinCard(panel, ctx, [
      { id: 'list', icon: 'grid', label: 'Sizes', onTap: () => ctx.navigate('#/puzzles/maze') },
      { id: 'next', icon: 'next', label: 'New puzzle', kind: 'next', onTap: () => { clearCurrent(store, 'maze'); ctx.navigate(`#/puzzles/maze/${encodeURIComponent(tier.id)}`); } },
    ]);
  }

  // ---- start ------------------------------------------------------------------------------
  // idle: the hint lights (like sliding tiles); while it shows, the animal wobbles
  const nudge = idleNudge(ctx, () => {
    flash(body, 'wobble');
    if (hint.length) return;
    showHint();
    if (hint.length) ctx.say(SAY.mazeHint);
  });
  ctx.onCleanup(watchSize(root, layout));
  ctx.instruct([SAY.mazeGoal, SAY.mazeHow]);
  return undefined;
}
