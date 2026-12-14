// Chess — the board view shared by the chess screens (game.js, lesson.js, puzzle.js).
// Same layout as the checkers game (games.css "ck-" classes): the board as big as possible at
// the top (portrait) or on the left (landscape), a panel of 64px buttons in the rest, and an
// end / do-over / promotion card beside or under the board (over it only when there is no room).
// Squares are plain <div>s (ARCHITECTURE rule 2, board-game exception); one listener on the
// board turns a tap into board coordinates for the tap help (checkers/tap.js resolveTap).
import { h } from '../../../core/dom.js';

const PANEL = 80; // the panel strip: 64px buttons + padding
const GAP = 12;
const PAD = 8;

/**
 * Build the board screen in `root`.
 *   size      squares per side (8 for games and puzzles, 4..8 for lessons)
 *   label     aria-label of the board
 *   panel     elements for the panel (turn chip, Hint, New game, ...)
 *   hopMs     piece slide time (CSS --ck-hop)
 *   onTap({ x, y, ev })  x = columns from the left, y = rows from the top, in squares
 * Returns helpers; call destroy() on unmount.
 */
export function boardView(root, { size = 8, label, panel = [], hopMs = 260, onTap }) {
  const sqEls = new Array(size * size);
  const squares = [];
  for (let r = size - 1; r >= 0; r--) {
    for (let c = 0; c < size; c++) {
      const sq = r * size + c;
      const el = h('div', { class: `ck-sq${(r + c) % 2 ? '' : ' is-dark'}`, dataset: { sq: String(sq) } });
      sqEls[sq] = el;
      squares.push(el);
    }
  }
  const piecesLayer = h('div', { class: 'ck-pieces' });
  const board = h('div', { class: 'ck-board', role: 'img', 'aria-label': label },
    h('div', { class: 'ck-squares', style: { gridTemplateColumns: `repeat(${size}, 1fr)`, gridTemplateRows: `repeat(${size}, 1fr)` } }, squares),
    piecesLayer);
  const boardWrap = h('div', { class: 'ck-board-wrap cs-board-wrap', style: { '--ck-hop': `${hopMs}ms`, '--cs-n': String(size) } }, board);
  const panelEl = h('div', { class: 'ck-panel' }, panel);
  const game = h('div', { class: 'ck-game cs-game' }, boardWrap, panelEl);
  root.append(game);

  const pct = 100 / size;
  /** Put a piece / star / rock element on square `sq`. */
  const place = (el, sq) => {
    el.style.width = `${pct}%`;
    el.style.height = `${pct}%`;
    el.style.left = `${(sq % size) * pct}%`;
    el.style.top = `${(size - 1 - Math.floor(sq / size)) * pct}%`;
  };

  boardWrap.addEventListener('click', (ev) => {
    const r = board.getBoundingClientRect();
    if (!r.width) return;
    onTap({ x: ((ev.clientX - r.left) / r.width) * size, y: ((ev.clientY - r.top) / r.height) * size, ev });
  });

  // ---------- cards ----------
  let card = null;
  function closeCard() {
    if (card) card.remove();
    card = null;
    panelEl.classList.remove('is-hidden');
  }
  /** Show `el` (a .ck-card) beside / under the board; the panel hides while it shows. */
  function showCard(el) {
    closeCard();
    card = el;
    root.append(card);
    panelEl.classList.add('is-hidden');
    placeCard();
  }
  function placeCard() {
    if (!card) return;
    const rr = root.getBoundingClientRect();
    const br = boardWrap.getBoundingClientRect();
    const isSide = game.classList.contains('is-side');
    const free = isSide
      ? { x: br.right - rr.left + GAP, y: 0, w: rr.right - br.right - GAP, h: rr.height }
      : { x: 0, y: br.bottom - rr.top + GAP, w: rr.width, h: rr.bottom - br.bottom - GAP };
    // Full card, else the buttons only (is-compact), else over the board.
    const fitsNow = () => free.w >= card.offsetWidth && free.h >= card.offsetHeight;
    card.classList.remove('is-compact');
    let fits = fitsNow();
    if (!fits) {
      card.classList.add('is-compact');
      fits = fitsNow();
      if (!fits) card.classList.remove('is-compact');
    }
    const box = fits ? free : { x: br.left - rr.left, y: br.top - rr.top, w: br.width, h: br.height };
    card.classList.toggle('is-over', !fits);
    card.style.left = `${Math.round(box.x + box.w / 2)}px`;
    card.style.top = `${Math.round(box.y + box.h / 2)}px`;
  }

  // ---------- layout ----------
  let raf = 0;
  function layout() {
    raf = 0;
    const w = root.clientWidth;
    const H = root.clientHeight;
    if (!w || !H) return;
    const below = Math.min(w - 2 * PAD, H - PANEL - GAP - 2 * PAD);
    const side = Math.min(H - 2 * PAD, w - PANEL - GAP - 2 * PAD);
    const isSide = side > below;
    const bs = Math.max(160, Math.floor(isSide ? side : below));
    game.classList.toggle('is-side', isSide);
    game.style.setProperty('--bs', `${bs}px`);
    placeCard();
  }
  const scheduleLayout = () => { if (!raf) raf = requestAnimationFrame(layout); };
  const ro = new ResizeObserver(scheduleLayout);
  ro.observe(root);
  layout();

  return {
    size, sqEls, piecesLayer, board, boardWrap, panel: panelEl, game,
    place, showCard, closeCard, placeCard,
    get card() { return card; },
    destroy() {
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    },
  };
}
