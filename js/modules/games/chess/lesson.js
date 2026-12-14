// Games — a chess piece lesson (#/games/chess/lesson/<n>, 1-based).
// One piece on a small board collects every star (content.js: the single-piece movement helper,
// stars and rocks, par by breadth-first search). The piece is always lifted: its landing squares
// glow. A tap that is not a landing square is a miss; after 2 misses the next square of a
// shortest path glows green ("Tap the green spot." and the lesson's hint are spoken). If the stars
// left can no longer be collected (ruled out by the validator) the board starts over. A lesson has 1-4 boards; finishing
// every board in par moves earns a gold star, otherwise silver (ctx.store chess.lesson.<id>).
import { h, icon, flash, fromMarkup, prefersReducedMotion } from '../../../core/dom.js';
import { pieceMoves, solveBoard } from './content.js';
import { resolveTap } from '../checkers/tap.js';
import { chessPieceSVG, boardStarSVG, rockSVG } from '../art.js';
import { PIECE_TYPE, bestOf } from '../picker.js';
import { boardView } from './board.js';

const HOP_MS = 300;
const NEXT_BOARD_MS = 1100; // pause between two boards of a lesson
const allSquares = () => true;

const SAY = {
  more: 'Now catch these stars!',
  where: 'Tap a glowing spot to move!',
  glowSpot: 'Tap a glowing spot!',
  pickOne: 'Tap the one you want!',
  hint: 'Here’s a hint! Tap the green spot.',
  stuck: 'Whoops! Let’s try a different move.',
  boardDone: 'You got them all!',
  next: 'Tap the green arrow for the next lesson!',
  lastAll: 'You finished every lesson!',
  last: 'You finished the last lesson!',
};

export function mountLesson(root, ctx, lessons, index) {
  const lesson = lessons[index];
  const type = PIECE_TYPE[lesson.piece];
  const reduced = prefersReducedMotion();
  const hopMs = reduced ? 40 : HOP_MS;
  const doneKey = `chess.lesson.${lesson.id}`;

  let alive = true;
  const timers = new Set();
  const ok = () => alive && ctx.isActive();
  const later = (ms) => new Promise((resolve) => {
    const t = setTimeout(() => { timers.delete(t); resolve(); }, ms);
    timers.add(t);
  });

  let b = 0; // board index
  let board = null;
  let pos = -1; // the piece's square
  let left = []; // stars still on the board (squares)
  let used = 0; // moves on this board
  let allPar = true; // every board so far in par moves
  let misses = 0;
  let hint = -1; // the green square
  let busy = false;
  let finished = false;
  let seq = 0;
  let view = null;
  let pieceEl = null;
  const starEls = new Map();

  const againBtn = h('button', { class: 'btn-round cs-again', type: 'button', 'aria-label': 'Start again' }, icon('retry'));
  ctx.chrome.setBack({ icon: 'back', to: '#/games/chess/lesson', label: 'All lessons' });
  ctx.chrome.setActions([againBtn]);

  const rock = (sq) => board.rocks.includes(sq);
  const targets = () => pieceMoves(lesson.piece, pos, board.size, rock);

  function marks() {
    if (!view) return;
    view.sqEls.forEach((el) => el.classList.remove('is-target', 'is-hint'));
    starEls.forEach((el) => el.classList.remove('is-target', 'is-hint'));
    const live = !busy && !finished;
    pieceEl.classList.toggle('is-lifted', live);
    if (!live) return;
    // A star covers its square's dot, so the star itself glows too.
    targets().forEach((sq) => { view.sqEls[sq].classList.add('is-target'); if (left.includes(sq)) starEls.get(sq)?.classList.add('is-target'); });
    if (hint >= 0) { view.sqEls[hint].classList.add('is-hint'); if (left.includes(hint)) starEls.get(hint)?.classList.add('is-hint'); }
  }

  /** Build board `i` of the lesson (a fresh board view: lessons may change the board size). */
  function showBoard(i, { intro = true } = {}) {
    seq++;
    b = i;
    board = lesson.boards[i];
    pos = board.start;
    left = board.stars.slice();
    used = 0;
    misses = 0;
    hint = -1;
    busy = false;
    finished = false;
    if (view) view.destroy();
    root.replaceChildren();
    const chip = h('div', { class: 'ck-turn cs-lesson-chip', role: 'img', 'aria-label': lesson.piece, dataset: { side: 'white' } },
      h('span', { class: 'ck-turn-piece' }, fromMarkup(chessPieceSVG(type, 'white'))));
    const hintBtn = h('button', { class: 'btn-round ck-hint', type: 'button', 'aria-label': 'Hint' }, icon('star'));
    hintBtn.addEventListener('click', () => {
      if (busy || finished) { flash(hintBtn, 'wobble'); return; }
      ctx.sound.play('select');
      showHint(false);
    });
    const dots = h('div', { class: 'cs-progress', 'aria-hidden': 'true' },
      lesson.boards.map((_, k) => h('span', { class: `cs-progress-dot${k < i ? ' is-done' : k === i ? ' is-now' : ''}` })));
    view = boardView(root, { size: board.size, label: 'Lesson board', panel: [chip, hintBtn, lesson.boards.length > 1 ? dots : null], hopMs, onTap });
    view.game.classList.add('cs-lesson');
    starEls.clear();
    for (const sq of board.rocks) {
      const el = h('div', { class: 'cs-thing cs-rock' }, fromMarkup(rockSVG()));
      view.place(el, sq);
      view.piecesLayer.append(el);
    }
    for (const sq of board.stars) {
      const el = h('div', { class: 'cs-thing cs-star' }, fromMarkup(boardStarSVG()));
      view.place(el, sq);
      view.piecesLayer.append(el);
      starEls.set(sq, el);
    }
    pieceEl = h('div', { class: 'ck-piece cs-piece', dataset: { p: String(type) } }, fromMarkup(chessPieceSVG(type, 'white')));
    view.place(pieceEl, pos);
    view.piecesLayer.append(pieceEl);
    if (intro) ctx.instruct(i === 0 ? lesson.say || SAY.where : board.say || SAY.more);
    marks();
  }

  function miss(el) {
    misses++;
    ctx.sound.play('tryAgain');
    if (el) flash(el, 'wobble');
    ctx.say(SAY.glowSpot);
    if (misses >= 2 && hint < 0) showHint(true);
  }

  function showHint(auto) {
    const path = solveBoard(lesson.piece, board, pos, left);
    if (!path || !path.length) { stuck(); return; }
    hint = path[0];
    marks();
    ctx.say([SAY.hint, lesson.hint].filter(Boolean), { interrupt: !auto });
  }

  /** The stars left can no longer be collected (the validator rules this out): a gentle do-over. */
  function stuck() {
    allPar = false;
    ctx.sound.play('tryAgain');
    ctx.say(SAY.stuck);
    showBoard(b, { intro: false });
  }

  async function move(to) {
    const mySeq = seq;
    busy = true;
    hint = -1;
    used++;
    pos = to;
    view.place(pieceEl, to);
    ctx.sound.play('drop');
    marks();
    await later(hopMs);
    if (!ok() || mySeq !== seq) return;
    const star = starEls.get(to);
    if (star && left.includes(to)) {
      left = left.filter((sq) => sq !== to);
      star.classList.add('is-collected');
      ctx.sound.play('pick');
    }
    busy = false;
    if (left.length) {
      if (solveBoard(lesson.piece, board, pos, left)) marks();
      else stuck();
      return;
    }
    boardDone();
  }

  async function boardDone() {
    const mySeq = seq;
    finished = true;
    if (used > board.par) allPar = false;
    marks();
    if (b + 1 < lesson.boards.length) {
      ctx.sound.play('success');
      ctx.say(SAY.boardDone);
      await later(NEXT_BOARD_MS);
      if (!ok() || mySeq !== seq) return;
      showBoard(b + 1);
      return;
    }
    // The whole lesson is done.
    const result = allPar ? 'gold' : 'silver';
    ctx.store.set(doneKey, bestOf(ctx.store.get(doneKey, null), result));
    const isLast = index === lessons.length - 1;
    const allDone = lessons.every((l) => ctx.store.get(`chess.lesson.${l.id}`, null));
    const line = !isLast ? SAY.next : allDone ? SAY.lastAll : SAY.last;
    showWin(result, isLast);
    ctx.instruct([ctx.praise(), line]);
    ctx.celebrate(isLast ? { big: true } : {});
  }

  function showWin(result, isLast) {
    const list = h('button', { class: 'btn-round ck-card-btn', type: 'button', 'aria-label': 'All lessons' }, icon('grid'));
    list.addEventListener('click', () => { ctx.sound.play('tap'); ctx.navigate('#/games/chess/lesson'); });
    const again = h('button', { class: 'btn-round ck-card-btn', type: 'button', 'aria-label': 'Again' }, icon('retry'));
    again.addEventListener('click', restart);
    const btns = [list, again];
    if (!isLast) {
      const next = h('button', { class: 'ck-card-go', type: 'button', 'aria-label': 'Next lesson' }, icon('next'));
      next.addEventListener('click', () => { ctx.sound.play('select'); ctx.navigate(`#/games/chess/lesson/${index + 2}`); });
      btns.push(next);
    }
    const card = h('div', { class: `ck-card is-win cs-win is-${result}`, role: 'dialog', 'aria-label': 'Lesson finished' },
      h('div', { class: 'ck-card-art' }, h('span', { class: 'ck-card-star' }, icon('star')), h('span', { class: 'ck-card-piece' }, fromMarkup(chessPieceSVG(type, 'white')))),
      h('div', { class: 'ck-card-btns' }, btns));
    view.showCard(card);
  }

  function restart() {
    ctx.sound.play('whoosh');
    allPar = true;
    showBoard(0);
  }
  againBtn.addEventListener('click', () => {
    if (!used && !finished) { ctx.sound.play('tap'); flash(againBtn, 'wobble'); return; }
    // Again starts the board the child is on (the whole lesson once it is finished).
    if (finished && b === lesson.boards.length - 1 && !left.length) { restart(); return; }
    ctx.sound.play('whoosh');
    showBoard(b, { intro: false });
  });

  function onTap({ x, y }) {
    if (busy || finished) return;
    const tg = targets();
    const res = resolveTap(x, y, { targets: tg, occupied: (sq) => sq === pos || rock(sq), playable: allSquares, size: board.size });
    if (res.kind === 'ambiguous') {
      ctx.sound.play('select');
      res.sqs.forEach((sq) => flash(view.sqEls[sq], 'wobble'));
      ctx.say(SAY.pickOne);
      return;
    }
    if (res.kind === 'snap' || (res.kind === 'square' && tg.includes(res.sq))) { move(res.sq); return; }
    if (res.kind === 'square' && res.sq === pos) {
      // The piece itself: it is already lifted, so just say what to do (not a miss).
      ctx.sound.play('tap');
      flash(pieceEl, 'wobble');
      ctx.say(SAY.where);
      return;
    }
    miss(res.sq >= 0 ? view.sqEls[res.sq] : null);
  }

  showBoard(0);

  return () => {
    alive = false;
    seq++;
    if (view) view.destroy();
    timers.forEach((t) => clearTimeout(t));
    timers.clear();
  };
}
