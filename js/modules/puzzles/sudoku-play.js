// Puzzle Box — the picture sudoku screen (#/puzzles/sudoku/<tier>).
//
// A generated grid (sudoku.js makePuzzle; the seed is saved, so a reload brings the same grid
// back with the child's answers). Pick a picture in the palette (it says its name: "Red circle!"),
// then tap an empty spot; a palette picture can also be dragged onto a spot (the drop is tested
// at the ghost's center). Pictures already in the grid say their name when tapped.
//   the answer        pops in and stays (fill sound), saved
//   a picture already in that row / column / box   tryAgain, that picture flashes, and
//                     "That picture is already in this row." (column / box) = a miss
//   allowed but not the answer   tryAgain + "Not that one here. Try another picture!" = a miss
//   no picture picked yet        the palette wobbles, "Tap a picture first!" (not a miss)
//   2 misses in a row (or 2 on one spot) -> hint: a spot where only one picture fits glows, its
//                     row / column / box are tinted and that picture pulses in the palette:
//                     "Only one picture fits here!" (sudoku.js hintCell; there always is one).
// Win: celebrate, praise + "Tap the green arrow for a new puzzle!", card with Sizes and Next.
// Board exception (docs/ARCHITECTURE.md rule 2): the Super 6 x 6 grid's cells are about 43 px at
// 640 x 360 (plain <div>s, audited at BOARD_TAP_MIN); 3 x 3 and 4 x 4 cells stay >= 64 px.
import { h, fromMarkup, flash, wait } from '../../core/dom.js';
import { draggable, isDragging } from '../../core/drag.js';
import { watchSize } from '../coloring/fit.js';
import { tokenSVG } from '../machine/tokens.js';
import { makePuzzle, placementProblem, hintCell, peerTable, boxOf } from './sudoku.js';
import { newSeed } from './rng.js';
import { SAY, symbolLine } from './lines.js';
import { loadCurrent, saveCurrent, clearCurrent } from './save.js';
import { splitLayout, showWinCard, idleNudge } from './common.js';

const PROBLEM_LINE = { row: SAY.sudokuRow, column: SAY.sudokuColumn, box: SAY.sudokuBox, legal: SAY.sudokuLegal };

export function mountSudoku(root, ctx, { tier, symbols }) {
  const store = ctx.store;
  const n = tier.size;
  const syms = symbols.slice(0, n);
  const save = loadCurrent(store, 'sudoku', tier.id, null);
  const seed = save ? save.seed : newSeed();
  const puzzle = makePuzzle(tier, seed);
  const { solution } = puzzle;
  const given = puzzle.grid.map((v) => v >= 0);
  const grid = [...puzzle.grid];
  if (save) for (const i of save.filled) if (i < grid.length && !given[i]) grid[i] = solution[i];
  const peers = peerTable(tier);
  root.dataset.seed = String(seed);

  ctx.chrome.setBack({ icon: 'back', to: '#/puzzles/sudoku', label: 'Sizes' });
  ctx.chrome.setActions([]);

  // ---- grid -------------------------------------------------------------------------------
  const [br, bc] = Array.isArray(tier.box) && tier.rules === 'rows-cols-boxes' ? tier.box : [0, 0];
  const cells = grid.map((v, i) => {
    const r = Math.floor(i / n);
    const c = i % n;
    const edges = [bc && c < n - 1 && (c + 1) % bc === 0 ? 'b-r' : '', br && r < n - 1 && (r + 1) % br === 0 ? 'b-b' : ''].filter(Boolean).join(' ');
    return h('div', { class: `pz-cell ${edges}${given[i] ? ' is-given' : ''}`, dataset: { cell: String(i), row: String(r), col: String(c) } });
  });
  const drawCell = (i, pop = false) => {
    const el = cells[i];
    el.replaceChildren();
    if (grid[i] >= 0) {
      el.append(h('span', { class: `pz-sym${pop ? ' pop-in' : ''}` }, fromMarkup(tokenSVG(syms[grid[i]]))));
      el.classList.add('is-filled');
    }
  };
  cells.forEach((_, i) => drawCell(i));
  const gridEl = h('div', { class: 'pz-grid', style: { '--n': String(n) }, dataset: { size: String(n) } }, cells);
  const boardWrap = h('div', { class: 'pz-board pz-board-grid' }, gridEl);

  // ---- palette ----------------------------------------------------------------------------
  let selected = -1;
  const palette = h('div', { class: 'pz-palette' });
  const swatches = syms.map((t, v) => {
    const btn = h('button', { class: 'pz-swatch', type: 'button', dataset: { sym: String(v), token: t }, 'aria-label': symbolLine(t) },
      fromMarkup(tokenSVG(t)));
    let centre = null;
    draggable(btn, {
      onTap: () => pick(v),
      onStart: () => { pick(v, false); centre = null; },
      onMove: ({ x, y }) => {
        const g = document.querySelector('.drag-ghost.pz-swatch');
        const r = g ? g.getBoundingClientRect() : null;
        centre = r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x, y };
      },
      onDrop: ({ x, y }) => {
        const pt = centre || { x, y };
        const hit = document.elementFromPoint(pt.x, pt.y);
        const cell = hit && hit.closest ? hit.closest('.pz-cell') : null;
        if (cell && gridEl.contains(cell)) tapCell(Number(cell.dataset.cell));
        afterDrag();
      },
      onCancel: () => afterDrag(),
    });
    palette.append(btn);
    return btn;
  });
  const panel = h('div', { class: 'pz-panel' }, palette);
  const play = h('div', { class: 'pz-play pz-sudoku', dataset: { tier: tier.id, size: String(n) } }, boardWrap, panel);
  root.append(play);

  function pick(v, speak = true) {
    nudge.poke();
    if (won) return;
    selected = v;
    swatches.forEach((b, k) => b.classList.toggle('is-selected', k === v));
    ctx.sound.play('select');
    if (speak) ctx.say(symbolLine(syms[v])); // voice: enumerated (tools/voice-lines.mjs puzzles symbols)
  }

  // ---- play -------------------------------------------------------------------------------
  let won = false;
  let missRun = 0;
  const cellMisses = new Map();
  let hint = null; // { cell, value }

  function tapCell(i) {
    nudge.poke();
    if (won) return;
    if (grid[i] >= 0) {
      ctx.sound.play('tap');
      flash(cells[i], 'pz-boop', 350);
      ctx.say(symbolLine(syms[grid[i]])); // voice: enumerated
      return;
    }
    if (selected < 0) {
      ctx.sound.play('tap');
      flash(palette, 'wobble');
      ctx.say(SAY.sudokuPickFirst);
      return;
    }
    const problem = placementProblem(grid, solution, tier, i, selected);
    if (!problem) {
      grid[i] = selected;
      drawCell(i, true);
      ctx.sound.play('fill');
      missRun = 0;
      cellMisses.delete(i);
      if (hint && hint.cell === i) clearHint();
      if (grid.every((v) => v >= 0)) { win(); return; }
      saveCurrent(store, 'sudoku', { tier: tier.id, pic: null, seed, filled: grid.map((v, k) => (v >= 0 && !given[k] ? k : -1)).filter((k) => k >= 0) });
      return;
    }
    // a miss: the picture shows for a moment and bounces out
    ctx.sound.play('tryAgain');
    const ghost = h('span', { class: 'pz-sym pz-sym-wrong' }, fromMarkup(tokenSVG(syms[selected])));
    cells[i].append(ghost);
    flash(cells[i], 'wobble');
    setTimeout(() => ghost.remove(), 650);
    if (problem !== 'legal') {
      const clash = peers[i].find((j) => grid[j] === selected && sameUnit(i, j, problem));
      if (clash !== undefined) flash(cells[clash], 'pz-clash', 1000);
    }
    missRun++;
    const m = (cellMisses.get(i) || 0) + 1;
    cellMisses.set(i, m);
    ctx.say(PROBLEM_LINE[problem]);
    if ((missRun >= 2 || m >= 2) && !hint) {
      hint = hintCell(grid, tier, i, peers);
      if (hint) {
        markHint();
        ctx.say(SAY.sudokuHint, { interrupt: false });
      }
    }
  }

  function sameUnit(i, j, unit) {
    const r = (k) => Math.floor(k / n);
    const c = (k) => k % n;
    if (unit === 'row') return r(i) === r(j);
    if (unit === 'column') return c(i) === c(j);
    return boxOf(tier, r(i), c(i)) === boxOf(tier, r(j), c(j));
  }

  function markHint() {
    cells.forEach((el) => el.classList.remove('is-hint', 'is-zone'));
    swatches.forEach((b) => b.classList.remove('is-hinted'));
    if (!hint) return;
    peers[hint.cell].forEach((j) => cells[j].classList.add('is-zone'));
    cells[hint.cell].classList.add('is-hint');
    swatches[hint.value]?.classList.add('is-hinted');
  }
  function clearHint() {
    hint = null;
    markHint();
  }

  gridEl.addEventListener('click', (e) => {
    const cell = e.target instanceof Element ? e.target.closest('.pz-cell') : null;
    if (cell) tapCell(Number(cell.dataset.cell));
  });

  // ---- layout -----------------------------------------------------------------------------
  let pendingLayout = false;
  function layout(w, hgt) {
    if (isDragging()) { pendingLayout = true; return; }
    const { side, board: bs } = splitLayout(w, hgt, { panelMin: n > 4 ? 160 : 100 });
    play.classList.toggle('is-side', side);
    play.style.setProperty('--bs', `${bs}px`);
    // palette: the biggest buttons (64-104 px) for the best column count
    const pw = side ? w - bs - 36 : w - 16;
    const ph = side ? hgt - 16 : hgt - bs - 36;
    const gap = 12;
    let best = { s: 64, cols: side ? 1 : n };
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const s = Math.min(104, Math.floor((pw - (cols - 1) * gap) / cols), Math.floor((ph - (rows - 1) * gap) / rows));
      if (s > best.s || (s === best.s && cols === n)) best = { s, cols };
    }
    play.style.setProperty('--ps', `${Math.max(64, best.s)}px`);
    play.style.setProperty('--pc', String(best.cols));
  }
  function afterDrag() {
    if (pendingLayout) {
      pendingLayout = false;
      layout(root.clientWidth, root.clientHeight);
    }
  }

  // ---- win --------------------------------------------------------------------------------
  async function win() {
    won = true;
    nudge.stop();
    clearHint();
    clearCurrent(store, 'sudoku');
    const prev = Number(store.get(`solved.sudoku.${tier.id}`, 0));
    store.set(`solved.sudoku.${tier.id}`, (Number.isFinite(prev) && prev > 0 ? Math.floor(prev) : 0) + 1);
    play.classList.add('is-done');
    await wait(450);
    if (!ctx.isActive()) return;
    palette.remove();
    ctx.celebrate();
    ctx.instruct([ctx.praise(), SAY.nextPuzzle]);
    showWinCard(panel, ctx, [
      { id: 'list', icon: 'grid', label: 'Sizes', onTap: () => ctx.navigate('#/puzzles/sudoku') },
      { id: 'next', icon: 'next', label: 'New puzzle', kind: 'next', onTap: () => { clearCurrent(store, 'sudoku'); ctx.navigate(`#/puzzles/sudoku/${encodeURIComponent(tier.id)}`); } },
    ]);
  }

  // ---- start ------------------------------------------------------------------------------
  const nudge = idleNudge(ctx, () => {
    if (hint) flash(cells[hint.cell], 'wobble');
    else if (selected < 0) flash(palette, 'wobble');
  });
  ctx.onCleanup(watchSize(root, layout));
  ctx.instruct([SAY.sudokuRules[tier.rules], SAY.sudokuHow]);
  return undefined;
}
