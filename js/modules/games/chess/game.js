// Games — the chess game screen (#/games/chess/<mode>). Mirrors checkers/game.js.
// <mode> is a robot level id (robot.js LEVELS; the child is White at the bottom and moves first)
// or 'friend' (pass and play on one device: White, then Black; the board is never rotated).
//
// Every rule comes from rules.js; the robot's move and its win policy from flow.js (robot.js
// underneath); the tap help from checkers/tap.js (every square playable). The board view (layout,
// cards) is board.js. Top bar: Back + Undo. The turn chip, Hint and New game sit beside / under
// the board. The game is saved after every move (and on Undo / New game) and replayed on mount.
import { h, icon, flash, fromMarkup, prefersReducedMotion } from '../../../core/dom.js';
import {
  WHITE, KING, ROOK, QUEEN, BISHOP, KNIGHT, CASTLE, EN_PASSANT, sideOf, typeOf, findKing,
  newGame, legalMoves, applyMove, gameStatus, movableSquares, targetsOf, movesBetween,
} from './rules.js';
import { levelById, hintMove } from './robot.js';
import { robotReply, undoLength, doOverLength, doOverHint, saveOf, loadSave } from './flow.js';
import { resolveTap } from '../checkers/tap.js';
import { chessPieceSVG } from '../art.js';
import { boardView } from './board.js';

const HOP_MS = 260; // one slide of a piece (CSS transition; see games.css --ck-hop)
const THINK_MS = 700; // the robot "thinks" at least this long, so the child sees whose turn it is
const SPEAK_TURNS = 3; // "Your turn!" / "Now tap where it should go!" are spoken this many times per visit
const ARM_MS = 4000; // New game asks for a second tap within this time
const allSquares = () => true;

const SAY = {
  startRobot: ['You are white!', 'Tap a glowing piece to move it!'],
  startFriend: ['White goes first!', 'Tap a glowing piece to move it!'],
  resume: 'Let’s keep playing!',
  yourTurn: 'Your turn!',
  whiteTurn: 'White’s turn!',
  blackTurn: 'Black’s turn!',
  where: 'Now tap where it should go!',
  check: 'Check!',
  checkYou: 'Check! Keep your king safe!',
  castle: 'Castling! The rook hops over the king.',
  enPassant: 'A sneaky pawn capture!',
  promote: ['Your pawn reached the end!', 'Pick a new piece!'],
  thinking: 'The robot is thinking.',
  cantMove: 'That piece can’t move right now.',
  saveKing: 'Keep your king safe! Tap a glowing piece.',
  glowSpot: 'Tap a glowing spot!',
  tapGlowing: 'Tap a glowing piece to move it!',
  pickOne: 'Tap the one you want!',
  robotPiece: 'That’s the robot’s piece.',
  whitePiece: 'That’s White’s piece.',
  blackPiece: 'That’s Black’s piece.',
  hint: 'Here’s a hint! Move the glowing piece to the green spot.',
  tryThis: 'Try this one!',
  newAsk: 'Tap again for a new game!',
  won: 'Checkmate! You won! Great game!',
  goodGame: ['Good game!', 'Play again?'],
  playAgain: 'Play again?',
  doOver: ['Whoops! Let’s try a different move.', 'Tap the green button!'],
  whiteWins: 'Checkmate! White wins! Great game!',
  blackWins: 'Checkmate! Black wins! Great game!',
  tie: 'It’s a tie! Great game!',
  stalemate: 'The king can’t move, but it is not in check.',
  material: 'There are not enough pieces left to win.',
  fifty: 'Nobody took a piece for a long time.',
  repeat: 'The same moves keep coming back.',
};
/** The spoken name of each promotion choice (also the promotion buttons' labels). */
export const PIECE_SAY = { [QUEEN]: 'Queen!', [ROOK]: 'Rook!', [BISHOP]: 'Bishop!', [KNIGHT]: 'Knight!' };
const PIECE_LABEL = { [QUEEN]: 'Queen', [ROOK]: 'Rook', [BISHOP]: 'Bishop', [KNIGHT]: 'Knight' };

const colorOf = (side) => (side === WHITE ? 'white' : 'black');

/** Rook squares of a castling move (the king's move): [from, to]. */
export function castleRook(m) {
  const row = m.from - (m.from % 8);
  return m.to % 8 === 6 ? [row + 7, row + 5] : [row, row + 3];
}

/**
 * The piece elements of a chess board view: build / sync / slide. Shared by game.js and
 * puzzle.js. `view` from board.js; `pop` makes a promoted piece pop in.
 */
export function chessPieces(view, { reduced }) {
  const els = new Map(); // square -> element
  function pieceEl(p) {
    const el = h('div', { class: 'ck-piece cs-piece', dataset: { p: String(p) } });
    el.append(fromMarkup(chessPieceSVG(typeOf(p), colorOf(sideOf(p)))));
    return el;
  }
  /** Make the piece elements match `board` (new ones pop in, taken ones go). */
  function sync(board, pop = true) {
    view.piecesLayer.querySelectorAll('.is-taken').forEach((el) => el.remove());
    for (const [sq, el] of els) {
      if (String(board[sq]) !== el.dataset.p) { el.remove(); els.delete(sq); }
    }
    for (let sq = 0; sq < 64; sq++) {
      const p = board[sq];
      if (!p || els.has(sq)) continue;
      const el = pieceEl(p);
      if (pop && !reduced) el.classList.add('pop-in');
      view.place(el, sq);
      view.piecesLayer.append(el);
      els.set(sq, el);
    }
  }
  function rebuild(board) {
    view.piecesLayer.replaceChildren();
    els.clear();
    sync(board, false);
  }
  function slideOne(from, to) {
    const el = els.get(from);
    if (!el) return;
    els.delete(from);
    els.set(to, el);
    view.place(el, to);
  }
  /** Show move `m` on the board: the taken piece fades, the piece (and a castling rook) slides. */
  function slide(m) {
    if (m.capSq >= 0) {
      const cap = els.get(m.capSq);
      if (cap) { cap.classList.add('is-taken'); els.delete(m.capSq); }
    }
    slideOne(m.from, m.to);
    if (m.flag === CASTLE) slideOne(...castleRook(m));
  }
  return { els, sync, rebuild, slide };
}

export function mountChess(root, ctx, mode) {
  const level = mode === 'friend' ? null : levelById(mode);
  const human = level ? WHITE : 0; // the child's side against a robot; 0 = two players
  const saveKey = `chess.game.${mode}`;
  const reduced = prefersReducedMotion();
  const hopMs = reduced ? 40 : HOP_MS;

  // ---------- lifecycle ----------
  let alive = true;
  const timers = new Set();
  const ok = () => alive && ctx.isActive();
  const later = (ms) => new Promise((resolve) => {
    const t = setTimeout(() => { timers.delete(t); resolve(); }, ms);
    timers.add(t);
  });

  // ---------- game state ----------
  const loaded = loadSave(ctx.store.get(saveKey, null));
  let states = loaded ? loaded.states : [newGame()];
  let moves = loaded ? loaded.moves : [];
  let legal = []; // legal moves in the current position
  let sel = -1; // the lifted piece's square
  let promo = null; // { from, to, options }: a pawn waiting for its new piece
  let misses = 0; // per turn
  let hint = null; // the move shown as a hint
  let busy = false; // a piece is moving or the robot is thinking
  let seq = 0; // bumped by Undo / New game / do-over: stale animations and robot turns stop
  let ended = null; // gameStatus() once the game is over
  let cardKind = null; // 'promo' | 'doover' | an end card
  let turnsSpoken = 0;
  let selectsSpoken = 0;
  let thinkSpoken = false;
  let armT = 0;
  const cur = () => states[states.length - 1];
  const humanTurn = () => !level || cur().turn === human;

  // ---------- top bar ----------
  const undoBtn = h('button', { class: 'btn-round ck-undo', type: 'button', 'aria-label': 'Undo' }, icon('undo'));
  ctx.chrome.setBack({ icon: 'back', to: '#/games/chess', label: 'All players' });
  ctx.chrome.setActions([undoBtn]);

  // ---------- board, turn chip, Hint, New game ----------
  const chip = h('div', { class: 'ck-turn', role: 'img' });
  const hintBtn = h('button', { class: 'btn-round ck-hint', type: 'button', 'aria-label': 'Hint' }, icon('star'));
  const newBtn = h('button', { class: 'btn-round ck-new', type: 'button', 'aria-label': 'New game' }, icon('retry'));
  const view = boardView(root, { size: 8, label: 'Chess board', panel: [chip, hintBtn, newBtn], hopMs, onTap });
  const { sqEls } = view;
  const pieces = chessPieces(view, { reduced });

  // ---------- marks: glows, targets, last move, check, hint ----------
  function marks() {
    sqEls.forEach((el) => el.classList.remove('is-last', 'is-target', 'is-capture', 'is-hint', 'is-check'));
    pieces.els.forEach((el) => el.classList.remove('is-movable', 'is-lifted', 'is-hinted'));
    const b = cur().board;
    const last = moves[moves.length - 1];
    if (last && !promo) [last.from, last.to].forEach((sq) => sqEls[sq].classList.add('is-last'));
    if (!promo && gameStatus(cur(), legal).check) sqEls[findKing(b, cur().turn)].classList.add('is-check');
    const live = humanTurn() && !busy && !ended && !cardKind;
    if (live) {
      if (sel < 0) movableSquares(legal).forEach((sq) => pieces.els.get(sq)?.classList.add('is-movable'));
      else {
        pieces.els.get(sel)?.classList.add('is-lifted');
        movableSquares(legal).filter((sq) => sq !== sel).forEach((sq) => pieces.els.get(sq)?.classList.add('is-movable'));
        targetsOf(legal, sel).forEach((sq) => sqEls[sq].classList.add(b[sq] ? 'is-capture' : 'is-target'));
      }
      if (hint) {
        pieces.els.get(hint.from)?.classList.add('is-hinted');
        sqEls[hint.to].classList.add('is-hint', ...(b[hint.to] ? ['is-capture'] : []));
      }
    }
    undoBtn.classList.toggle('is-off', states.length < 2 && !promo);
    hintBtn.classList.toggle('is-off', !live);
  }

  function updateChip() {
    const side = cur().turn;
    const robotTurn = !!level && side !== human;
    chip.dataset.side = colorOf(side);
    chip.classList.toggle('is-robot', robotTurn);
    chip.classList.toggle('is-thinking', robotTurn && busy && !ended);
    chip.setAttribute('aria-label', robotTurn ? 'Robot’s turn' : side === WHITE ? 'White’s turn' : 'Black’s turn');
    const piece = h('span', { class: 'ck-turn-piece' }, fromMarkup(chessPieceSVG(KING, colorOf(side))));
    if (robotTurn) chip.replaceChildren(h('img', { class: 'ck-turn-robot', src: ctx.asset('art/robot.svg'), alt: '', draggable: 'false' }), piece);
    else chip.replaceChildren(piece);
  }

  function render() {
    marks();
    updateChip();
  }

  const save = () => ctx.store.set(saveKey, saveOf(moves));

  // ---------- turns ----------
  const turnLine = () => (level ? SAY.yourTurn : cur().turn === WHITE ? SAY.whiteTurn : SAY.blackTurn);

  /**
   * Start the turn of whoever is to move. `intro` (speech parts) replaces the usual turn line
   * (a new game, a resumed one); `quiet` sets the caption without speaking (after a do-over).
   */
  function startTurn({ intro = null, quiet = false } = {}) {
    sel = -1;
    promo = null;
    misses = 0;
    hint = null;
    legal = legalMoves(cur());
    const status = gameStatus(cur(), legal);
    if (status.over) {
      finish(status, { fresh: true });
      return;
    }
    if (!humanTurn()) {
      robotTurn();
      return;
    }
    busy = false;
    const check = status.check ? [SAY.checkYou] : [];
    if (intro) ctx.instruct([...intro, ...check]);
    else {
      ctx.instruct([turnLine(), ...check], { speak: false });
      if (!quiet) {
        // Queued, so a "Check!" or "Castling!" that is still playing is never cut off.
        if (!level || turnsSpoken < SPEAK_TURNS) ctx.say(turnLine(), { interrupt: false });
        turnsSpoken++;
      }
    }
    render();
  }

  async function robotTurn() {
    const mySeq = seq;
    busy = true;
    render();
    ctx.instruct(SAY.thinking, { speak: false });
    if (!thinkSpoken) {
      thinkSpoken = true;
      ctx.say(SAY.thinking, { interrupt: false });
    }
    await later(THINK_MS);
    if (!ok() || mySeq !== seq) return;
    const reply = robotReply(cur(), level);
    if (!reply) { startTurn(); return; } // no move: startTurn reports the end
    if (reply.doOver) {
      busy = false;
      showDoOver();
      return;
    }
    const m = reply.move;
    pieces.slide(m);
    ctx.sound.play(m.captured ? 'remove' : 'drop');
    await later(hopMs + 80);
    if (!ok() || mySeq !== seq) return;
    if (m.promo) ctx.sound.play('unlock');
    commit(m);
  }

  /** The move is finished on the board: record it, save, say check, and hand over the turn. */
  function commit(m) {
    const next = applyMove(cur(), m);
    states.push(next);
    moves.push(m);
    save();
    sel = -1;
    promo = null;
    closeCard();
    pieces.sync(next.board);
    const st = gameStatus(next);
    if (!st.over && st.check) ctx.say(level && next.turn !== human ? SAY.check : SAY.checkYou, { interrupt: false });
    startTurn();
  }

  // ---------- the child's taps ----------
  function miss(line, el) {
    misses++;
    ctx.sound.play('tryAgain');
    if (el) flash(el, 'wobble');
    ctx.say(line);
    if (misses >= 2 && !hint) showHint(true);
  }

  function select(sq) {
    sel = sq;
    if (hint && hint.from !== sq) hint = null;
    ctx.sound.play('pick');
    ctx.instruct(SAY.where, { speak: false });
    if (selectsSpoken < SPEAK_TURNS) {
      selectsSpoken++;
      ctx.say(SAY.where);
    }
    marks();
  }

  function deselect() {
    sel = -1;
    ctx.sound.play('tap');
    ctx.instruct(SAY.tapGlowing, { speak: false });
    marks();
  }

  /** A tap on a piece that is not one the child can lift right now. */
  function pieceTap(sq) {
    const p = cur().board[sq];
    const el = pieces.els.get(sq);
    if (sideOf(p) !== cur().turn) {
      // The other side's piece: say whose it is and what to tap instead (not a miss).
      ctx.sound.play('tap');
      if (el) flash(el, 'wobble');
      ctx.say([level ? SAY.robotPiece : sideOf(p) === WHITE ? SAY.whitePiece : SAY.blackPiece, SAY.tapGlowing]);
      return;
    }
    miss(gameStatus(cur(), legal).check ? SAY.saveKing : SAY.cantMove, el);
  }

  /** The child's move: slide, the event line, then commit. */
  async function play(m, { slid = false } = {}) {
    const mySeq = seq;
    busy = true;
    hint = null;
    if (!slid) pieces.slide(m);
    marks();
    ctx.sound.play(m.captured ? 'remove' : 'drop');
    if (m.flag === CASTLE) ctx.say(SAY.castle, { interrupt: false });
    else if (m.flag === EN_PASSANT) ctx.say(SAY.enPassant, { interrupt: false });
    if (m.promo) ctx.sound.play('unlock');
    await later(slid ? 60 : hopMs);
    if (!ok() || mySeq !== seq) return;
    busy = false;
    commit(m);
  }

  function moveTo(to) {
    const options = movesBetween(legal, sel, to);
    if (!options.length) return;
    if (options.length === 1) { play(options[0]); return; }
    // A pawn reaches the last row: it slides there and waits for the child to pick its new piece.
    pieces.slide(options[0]);
    ctx.sound.play(options[0].captured ? 'remove' : 'drop');
    promo = { from: sel, to, options };
    showPromo();
  }

  function onTap({ x, y }) {
    if (!humanTurn() || busy || ended || cardKind) return;
    const b = cur().board;
    const tg = sel < 0 ? [] : targetsOf(legal, sel);
    const res = resolveTap(x, y, { targets: tg, occupied: (sq) => b[sq] !== 0, playable: allSquares });

    if (res.kind === 'ambiguous') {
      ctx.sound.play('select');
      res.sqs.forEach((sq) => flash(sqEls[sq], 'wobble'));
      ctx.say(SAY.pickOne);
      return;
    }
    if (res.kind === 'snap' || (res.kind === 'square' && tg.includes(res.sq))) {
      moveTo(res.sq);
      return;
    }
    const sq = res.kind === 'square' ? res.sq : -1;
    if (sq < 0) {
      if (sel >= 0) miss(SAY.glowSpot, res.sq >= 0 ? sqEls[res.sq] : null);
      else miss(SAY.tapGlowing, null);
      return;
    }
    if (sq === sel) { deselect(); return; }
    if (movableSquares(legal).includes(sq)) { select(sq); return; }
    pieceTap(sq);
  }

  // ---------- hint ----------
  function showHint(auto, { doOver = false } = {}) {
    hint = doOver ? doOverHint(cur()) : hintMove(cur());
    if (!hint) return;
    if (sel >= 0 && sel !== hint.from) sel = -1;
    marks();
    if (auto) ctx.say(SAY.hint, { interrupt: false });
    else ctx.say(SAY.tryThis);
  }
  hintBtn.addEventListener('click', () => {
    if (!humanTurn() || busy || ended || cardKind) { flash(hintBtn, 'wobble'); return; }
    ctx.sound.play('select');
    showHint(false);
  });

  // ---------- undo, new game, do-over ----------
  function resetTo(n) {
    seq++;
    busy = false;
    ended = null;
    closeCard();
    states = states.slice(0, n);
    moves = moves.slice(0, n - 1);
    save();
    pieces.rebuild(cur().board);
  }

  undoBtn.addEventListener('click', () => {
    disarm();
    if (promo) {
      // The pawn waiting for its new piece goes back (that move was not made yet).
      seq++;
      ctx.sound.play('whoosh');
      closeCard();
      pieces.rebuild(cur().board);
      startTurn({ quiet: true });
      return;
    }
    const n = undoLength(states, human);
    if (n === states.length) {
      ctx.sound.play('tap');
      flash(undoBtn, 'wobble');
      return;
    }
    ctx.sound.play('whoosh');
    resetTo(n);
    startTurn();
  });

  function startNew() {
    disarm();
    seq++;
    busy = false;
    ended = null;
    closeCard();
    states = [newGame()];
    moves = [];
    save();
    pieces.rebuild(cur().board);
    ctx.sound.play('whoosh');
    startTurn({ intro: level ? SAY.startRobot : SAY.startFriend });
  }

  function disarm() {
    if (armT) clearTimeout(armT);
    timers.delete(armT);
    armT = 0;
    newBtn.classList.remove('is-armed');
  }
  newBtn.addEventListener('click', () => {
    if (!moves.length || ended) { startNew(); return; }
    if (armT) { startNew(); return; }
    // A game in progress: a second tap is needed, so a stray tap never throws a game away.
    ctx.sound.play('tap');
    newBtn.classList.add('is-armed');
    ctx.say(SAY.newAsk);
    armT = setTimeout(() => { if (ok()) disarm(); }, ARM_MS);
    timers.add(armT);
  });

  // ---------- cards: promotion, do-over, end of game ----------
  function closeCard() {
    view.closeCard();
    cardKind = null;
  }

  function showCard(kind, art, btns, label) {
    const card = h('div', { class: `ck-card is-${kind}`, role: 'dialog', 'aria-label': label },
      art ? h('div', { class: 'ck-card-art' }, art) : null, h('div', { class: 'ck-card-btns' }, btns));
    view.showCard(card);
    cardKind = kind;
    return card;
  }

  function showPromo() {
    const side = cur().turn;
    const btns = promo.options.map((m) => {
      const b = h('button', {
        class: `cs-promo-btn${hint && hint.from === promo.from && hint.to === promo.to && hint.promo === m.promo ? ' is-hint' : ''}`,
        type: 'button',
        dataset: { promo: String(m.promo) },
        'aria-label': PIECE_LABEL[m.promo],
      }, fromMarkup(chessPieceSVG(m.promo, colorOf(side))));
      b.addEventListener('click', () => {
        if (!promo || busy) return;
        ctx.sound.play('select');
        ctx.say(PIECE_SAY[m.promo]);
        play(m, { slid: true });
      });
      return b;
    });
    const card = showCard('promo', null, btns, 'Pick a new piece');
    card.classList.add('cs-promo');
    ctx.instruct(SAY.promote, { speak: false });
    ctx.say(SAY.promote, { interrupt: false });
    render();
  }

  function showDoOver() {
    const back = h('button', { class: 'ck-card-go', type: 'button', 'aria-label': 'Try a different move' }, icon('undo'));
    back.addEventListener('click', () => {
      ctx.sound.play('whoosh');
      resetTo(doOverLength(states, human));
      startTurn({ quiet: true });
      if (humanTurn() && !ended) showHint(false, { doOver: true });
    });
    showCard('doover', [h('img', { class: 'ck-card-robot', src: ctx.asset('art/robot.svg'), alt: '', draggable: 'false' })], [back, playersBtn()], 'Do-over');
    // Queued, so a "Check!" or "The robot is thinking." still playing is not cut off.
    ctx.instruct(SAY.doOver, { speak: false });
    ctx.say(SAY.doOver, { interrupt: false });
    render();
  }

  function playersBtn() {
    const players = h('button', { class: 'btn-round ck-card-btn', type: 'button', 'aria-label': 'All players' }, icon('grid'));
    players.addEventListener('click', () => { ctx.sound.play('tap'); ctx.navigate('#/games/chess'); });
    return players;
  }

  function finish(status, { fresh }) {
    ended = status;
    busy = false;
    const winner = status.winner;
    // Right after a move the end line is queued, so the last "Castling!" is not cut off.
    const announce = (parts) => {
      if (!fresh) { ctx.instruct(parts); return; }
      ctx.instruct(parts, { speak: false });
      ctx.say(parts, { interrupt: false });
    };
    const star = () => h('span', { class: 'ck-card-star' }, icon('star'));
    const king = (color) => h('span', { class: 'ck-card-piece' }, fromMarkup(chessPieceSVG(KING, color)));
    const again = h('button', { class: 'ck-card-go', type: 'button', 'aria-label': 'Play again' }, icon('retry'));
    again.addEventListener('click', startNew);
    const btns = [again];
    let kind;
    let art;
    let parts;
    if (!winner) {
      kind = 'tie';
      art = [king('white'), king('black')];
      parts = [SAY[status.reason] || SAY.stalemate, SAY.tie, SAY.playAgain];
    } else if (level && winner === human) {
      kind = 'win';
      art = [star(), king('white'), star()];
      parts = [ctx.praise(), SAY.won, SAY.playAgain];
    } else if (level) {
      // A robot that may win (mayWin): a kind card, no dance, and Undo still takes moves back.
      kind = 'good';
      art = [h('img', { class: 'ck-card-robot', src: ctx.asset('art/robot.svg'), alt: '', draggable: 'false' })];
      parts = SAY.goodGame;
      const back = h('button', { class: 'btn-round ck-card-btn', type: 'button', 'aria-label': 'Go back' }, icon('undo'));
      back.addEventListener('click', () => undoBtn.click());
      btns.push(back);
    } else {
      kind = winner === WHITE ? 'white' : 'black';
      art = [star(), king(kind), star()];
      parts = [winner === WHITE ? SAY.whiteWins : SAY.blackWins, SAY.playAgain];
    }
    btns.push(playersBtn());
    showCard(kind, art, btns, 'Game finished');
    render();
    announce(parts);
    if (fresh && kind !== 'good') ctx.celebrate(kind === 'tie' ? {} : { big: true });
  }

  // ---------- start ----------
  pieces.rebuild(cur().board);
  legal = legalMoves(cur());
  const status = gameStatus(cur(), legal);
  if (status.over) {
    finish(status, { fresh: false });
  } else if (moves.length) {
    if (humanTurn()) startTurn({ intro: [SAY.resume, turnLine()] });
    else {
      ctx.instruct(SAY.resume);
      startTurn();
    }
  } else {
    startTurn({ intro: level ? SAY.startRobot : SAY.startFriend });
  }

  return () => {
    alive = false;
    seq++;
    view.destroy();
    timers.forEach((t) => clearTimeout(t));
    timers.clear();
  };
}
