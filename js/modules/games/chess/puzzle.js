// Games — a checkmate puzzle (#/games/chess/puzzle/<n>, 1-based).
// A position from data/games/chess.json, White to move (the child). Any move that checkmates
// solves it (content.js checkPuzzle: the validator proves at least one exists). Any other move
// slides there and back with a kind line: a miss. After 2 misses (or the Hint button) the
// solution's piece glows and its landing square turns green ("Move the glowing piece to the green
// spot." and the puzzle's hint are spoken).
// Solved without the hint = gold star, else silver (ctx.store chess.puzzle.<id>).
import { h, icon, flash, fromMarkup, prefersReducedMotion } from '../../../core/dom.js';
import { WHITE, KING, findKing, inCheck, legalMoves, movableSquares, targetsOf, movesBetween, sideOf, wouldMate, applyMove } from './rules.js';
import { resolveTap } from '../checkers/tap.js';
import { chessPieceSVG } from '../art.js';
import { bestOf } from '../picker.js';
import { boardView } from './board.js';
import { chessPieces, PIECE_SAY } from './game.js';

const HOP_MS = 260;
const BACK_MS = 650; // a move that does not checkmate stays this long before it slides back
const allSquares = () => true;

const SAY = {
  intro: 'Can you checkmate the king in one move?',
  where: 'Now tap where it should go!',
  mate: 'Checkmate! You did it!',
  notYet: 'Almost! The king can still get away. Try another move!',
  glowSpot: 'Tap a glowing spot!',
  tapGlowing: 'Tap a glowing piece to move it!',
  cantMove: 'That piece can’t move right now.',
  blackPiece: 'That’s Black’s piece.',
  pickOne: 'Tap the one you want!',
  hint: 'Here’s a hint! Move the glowing piece to the green spot.',
  pickPiece: 'Pick a new piece!',
  next: 'Tap the green arrow for the next puzzle!',
  lastAll: 'You solved every puzzle!',
  last: 'You solved the last puzzle!',
};
const PIECE_LABEL = { 5: 'Queen', 4: 'Rook', 3: 'Bishop', 2: 'Knight' };

export function mountPuzzle(root, ctx, puzzles, index) {
  const puzzle = puzzles[index];
  const start = puzzle.state;
  const reduced = prefersReducedMotion();
  const hopMs = reduced ? 40 : HOP_MS;
  const doneKey = `chess.puzzle.${puzzle.id}`;
  const legal = legalMoves(start);

  let alive = true;
  const timers = new Set();
  const ok = () => alive && ctx.isActive();
  const later = (ms) => new Promise((resolve) => {
    const t = setTimeout(() => { timers.delete(t); resolve(); }, ms);
    timers.add(t);
  });

  let sel = -1;
  let misses = 0;
  let hint = null;
  let hintUsed = false;
  let busy = false;
  let solved = false;
  let promo = null; // { to, options }
  let seq = 0;

  ctx.chrome.setBack({ icon: 'back', to: '#/games/chess/puzzle', label: 'All puzzles' });
  ctx.chrome.setActions([]);

  const chip = h('div', { class: 'ck-turn', role: 'img', 'aria-label': 'White to move', dataset: { side: 'white' } },
    h('span', { class: 'ck-turn-piece' }, fromMarkup(chessPieceSVG(KING, 'white'))));
  const hintBtn = h('button', { class: 'btn-round ck-hint', type: 'button', 'aria-label': 'Hint' }, icon('star'));
  const view = boardView(root, { size: 8, label: 'Puzzle board', panel: [chip, hintBtn], hopMs, onTap });
  const pieces = chessPieces(view, { reduced });
  const check = inCheck(start);

  function marks() {
    view.sqEls.forEach((el) => el.classList.remove('is-target', 'is-capture', 'is-hint', 'is-check', 'is-last'));
    pieces.els.forEach((el) => el.classList.remove('is-movable', 'is-lifted', 'is-hinted'));
    if (check && !solved) view.sqEls[findKing(start.board, WHITE)].classList.add('is-check');
    const live = !busy && !solved && !promo;
    hintBtn.classList.toggle('is-off', !live);
    if (!live) return;
    if (sel < 0) movableSquares(legal).forEach((sq) => pieces.els.get(sq)?.classList.add('is-movable'));
    else {
      pieces.els.get(sel)?.classList.add('is-lifted');
      movableSquares(legal).filter((sq) => sq !== sel).forEach((sq) => pieces.els.get(sq)?.classList.add('is-movable'));
      targetsOf(legal, sel).forEach((sq) => view.sqEls[sq].classList.add(start.board[sq] ? 'is-capture' : 'is-target'));
    }
    if (hint) {
      pieces.els.get(hint.from)?.classList.add('is-hinted');
      view.sqEls[hint.to].classList.add('is-hint', ...(start.board[hint.to] ? ['is-capture'] : []));
    }
  }

  function miss(line, el) {
    misses++;
    ctx.sound.play('tryAgain');
    if (el) flash(el, 'wobble');
    ctx.say(line);
    if (misses >= 2 && !hint) showHint(true);
  }

  function showHint(auto) {
    hint = puzzle.solution;
    hintUsed = true;
    if (sel >= 0 && sel !== hint.from) sel = -1;
    marks();
    ctx.say([SAY.hint, puzzle.hint].filter(Boolean), { interrupt: !auto });
  }
  hintBtn.addEventListener('click', () => {
    if (busy || solved || promo) { flash(hintBtn, 'wobble'); return; }
    ctx.sound.play('select');
    showHint(false);
  });

  async function tryMove(m, { slid = false } = {}) {
    const mySeq = seq;
    busy = true;
    if (!slid) pieces.slide(m);
    ctx.sound.play(m.captured ? 'remove' : 'drop');
    marks();
    await later(slid ? 60 : hopMs);
    if (!ok() || mySeq !== seq) return;
    if (wouldMate(start, m)) { win(m); return; }
    // Not checkmate: show the move a moment, then put everything back.
    pieces.sync(applyMove(start, m).board, false);
    await later(BACK_MS);
    if (!ok() || mySeq !== seq) return;
    view.closeCard();
    promo = null;
    pieces.rebuild(start.board);
    busy = false;
    sel = -1;
    ctx.instruct(puzzle.say || SAY.intro, { speak: false });
    miss(SAY.notYet, null);
    marks();
  }

  function moveTo(to) {
    const options = movesBetween(legal, sel, to);
    if (!options.length) return;
    if (options.length === 1) { tryMove(options[0]); return; }
    // A pawn reaches the last row: pick its new piece first.
    pieces.slide(options[0]);
    ctx.sound.play('drop');
    promo = { to, options };
    const btns = options.map((m) => {
      const b = h('button', {
        class: `cs-promo-btn${hint && hint.to === to && hint.promo === m.promo ? ' is-hint' : ''}`,
        type: 'button',
        dataset: { promo: String(m.promo) },
        'aria-label': PIECE_LABEL[m.promo],
      }, fromMarkup(chessPieceSVG(m.promo, 'white')));
      b.addEventListener('click', () => {
        if (!promo || busy) return;
        ctx.sound.play('select');
        ctx.say(PIECE_SAY[m.promo]);
        tryMove(m, { slid: true });
      });
      return b;
    });
    view.showCard(h('div', { class: 'ck-card is-promo cs-promo', role: 'dialog', 'aria-label': 'Pick a new piece' }, h('div', { class: 'ck-card-btns' }, btns)));
    ctx.say(SAY.pickPiece, { interrupt: false });
    marks();
  }

  function onTap({ x, y }) {
    if (busy || solved || promo) return;
    const b = start.board;
    const tg = sel < 0 ? [] : targetsOf(legal, sel);
    const res = resolveTap(x, y, { targets: tg, occupied: (sq) => b[sq] !== 0, playable: allSquares });
    if (res.kind === 'ambiguous') {
      ctx.sound.play('select');
      res.sqs.forEach((sq) => flash(view.sqEls[sq], 'wobble'));
      ctx.say(SAY.pickOne);
      return;
    }
    if (res.kind === 'snap' || (res.kind === 'square' && tg.includes(res.sq))) { moveTo(res.sq); return; }
    const sq = res.kind === 'square' ? res.sq : -1;
    if (sq < 0) {
      if (sel >= 0) miss(SAY.glowSpot, res.sq >= 0 ? view.sqEls[res.sq] : null);
      else miss(SAY.tapGlowing, null);
      return;
    }
    if (sq === sel) { sel = -1; ctx.sound.play('tap'); marks(); return; }
    if (movableSquares(legal).includes(sq)) {
      sel = sq;
      ctx.sound.play('pick');
      ctx.say(SAY.where);
      marks();
      return;
    }
    if (sideOf(b[sq]) !== WHITE) {
      ctx.sound.play('tap');
      flash(pieces.els.get(sq), 'wobble');
      ctx.say([SAY.blackPiece, SAY.tapGlowing]);
      return;
    }
    miss(SAY.cantMove, pieces.els.get(sq));
  }

  function win(m) {
    solved = true;
    busy = false;
    view.closeCard();
    promo = null;
    const after = applyMove(start, m);
    pieces.sync(after.board);
    marks();
    view.sqEls[findKing(after.board, -WHITE)].classList.add('is-check');
    [m.from, m.to].forEach((sq) => view.sqEls[sq].classList.add('is-last'));
    const result = hintUsed ? 'silver' : 'gold';
    ctx.store.set(doneKey, bestOf(ctx.store.get(doneKey, null), result));
    const isLast = index === puzzles.length - 1;
    const allDone = puzzles.every((p) => ctx.store.get(`chess.puzzle.${p.id}`, null));

    const list = h('button', { class: 'btn-round ck-card-btn', type: 'button', 'aria-label': 'All puzzles' }, icon('grid'));
    list.addEventListener('click', () => { ctx.sound.play('tap'); ctx.navigate('#/games/chess/puzzle'); });
    const again = h('button', { class: 'btn-round ck-card-btn', type: 'button', 'aria-label': 'Again' }, icon('retry'));
    again.addEventListener('click', restart);
    const btns = [list, again];
    if (!isLast) {
      const next = h('button', { class: 'ck-card-go', type: 'button', 'aria-label': 'Next puzzle' }, icon('next'));
      next.addEventListener('click', () => { ctx.sound.play('select'); ctx.navigate(`#/games/chess/puzzle/${index + 2}`); });
      btns.push(next);
    }
    view.showCard(h('div', { class: `ck-card is-win cs-win is-${result}`, role: 'dialog', 'aria-label': 'Puzzle solved' },
      h('div', { class: 'ck-card-art' }, h('span', { class: 'ck-card-star' }, icon('star')), h('span', { class: 'ck-card-piece' }, fromMarkup(chessPieceSVG(KING, 'black'))), h('span', { class: 'ck-card-star' }, icon('star'))),
      h('div', { class: 'ck-card-btns' }, btns)));
    ctx.instruct([ctx.praise(), SAY.mate, !isLast ? SAY.next : allDone ? SAY.lastAll : SAY.last]);
    ctx.celebrate(isLast ? { big: true } : {});
  }

  function restart() {
    seq++;
    ctx.sound.play('whoosh');
    view.closeCard();
    sel = -1;
    misses = 0;
    hint = null;
    hintUsed = false;
    busy = false;
    solved = false;
    promo = null;
    pieces.rebuild(start.board);
    ctx.instruct(puzzle.say || SAY.intro);
    marks();
  }

  pieces.rebuild(start.board);
  ctx.instruct(puzzle.say || SAY.intro);
  marks();

  return () => {
    alive = false;
    seq++;
    view.destroy();
    timers.forEach((t) => clearTimeout(t));
    timers.clear();
  };
}
