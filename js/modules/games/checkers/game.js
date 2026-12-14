// Games — the checkers game screen (#/games/checkers/<mode>).
// <mode> is a robot level id (robot.js LEVELS; the child is Red at the bottom and moves first)
// or 'friend' (pass and play on one device: Red, then Black; the board is never rotated).
//
// Every rule comes from rules.js; the robot's move and its win policy from flow.js (robot.js
// underneath); the tap help from tap.js. Squares are plain <div>s smaller than 64px on phones
// (ARCHITECTURE rule 2, board-game exception): one listener on the board resolves each tap.
// Top bar: Back + Undo. Hint and New game sit beside / under the board with the turn chip.
// The game is saved after every move (and on Undo / New game) and replayed on every mount.
import { h, icon, flash, fromMarkup, prefersReducedMotion } from '../../../core/dom.js';
import {
  RED, DARK, rowOf, colOf, sideOf, isKing, newGame, legalMoves, applyMove, gameStatus,
  movableSquares, nextHops, movesVia, moveFor,
} from './rules.js';
import { levelById, hintMove } from './robot.js';
import { robotReply, undoLength, doOverLength, doOverHint, saveOf, loadSave } from './flow.js';
import { resolveTap } from './tap.js';
import { checkerSVG, friendsSVG } from '../art.js';

const HOP_MS = 260; // one hop of a piece (CSS transition; see games.css --ck-hop)
const THINK_MS = 700; // the robot "thinks" at least this long, so the child sees whose turn it is
const SPEAK_TURNS = 3; // "Your turn!" / "Now tap where it should go!" are spoken this many times per visit
const ARM_MS = 4000; // New game asks for a second tap within this time
const PANEL = 80; // the turn chip / Hint / New game strip: 64px buttons + padding
const GAP = 12;
const PAD = 8;

const SAY = {
  startRobot: ['You are red!', 'Tap a glowing checker to move it!'],
  startFriend: ['Red goes first!', 'Tap a glowing checker to move it!'],
  resume: 'Let’s keep playing!',
  yourTurn: 'Your turn!',
  redTurn: 'Red’s turn!',
  blackTurn: 'Black’s turn!',
  mustJump: 'You have to jump! Tap the glowing checker.',
  where: 'Now tap where it should go!',
  jump: 'Jump!',
  jumpAgain: 'Jump again!',
  king: 'King me!',
  kingTip: 'Kings can move backward too!',
  thinking: 'The robot is thinking.',
  cantMove: 'That checker can’t move right now.',
  glowSpot: 'Tap a glowing spot!',
  keepJumping: 'Keep jumping! Tap a glowing spot.',
  tapGlowing: 'Tap a glowing checker to move it!',
  pickOne: 'Tap the one you want!',
  robotPiece: 'That’s the robot’s checker.',
  redPiece: 'That’s Red’s checker.',
  blackPiece: 'That’s Black’s checker.',
  hint: 'Here’s a hint! Follow the sparkly dots.',
  tryThis: 'Try this one!',
  newAsk: 'Tap again for a new game!',
  won: 'You won! Great game!',
  goodGame: ['Good game!', 'Play again?'],
  playAgain: 'Play again?',
  doOver: ['Whoops! Let’s try a different move.', 'Tap the green button!'],
  redWins: 'Red wins! Great game!',
  blackWins: 'Black wins! Great game!',
  tie: 'It’s a tie! Great game!',
};

export function mountCheckers(root, ctx, mode) {
  const level = mode === 'friend' ? null : levelById(mode);
  const human = level ? RED : 0; // the child's side against a robot; 0 = two players
  const saveKey = `checkers.game.${mode}`;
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
  let sel = -1; // the lifted piece's start square
  let done = []; // landing squares already hopped in the move being made (multi-jump)
  let misses = 0; // per turn
  let hint = null; // the move shown as a hint
  let busy = false; // a piece is moving or the robot is thinking
  let seq = 0; // bumped by Undo / New game / do-over: stale animations and robot turns stop
  let ended = null; // gameStatus() once the game is over
  let card = null; // the end-of-game / do-over card
  let turnsSpoken = 0;
  let selectsSpoken = 0;
  let mustSpoken = 0;
  let thinkSpoken = false;
  let armT = 0;
  const cur = () => states[states.length - 1];
  const humanTurn = () => !level || cur().turn === human;

  // ---------- top bar ----------
  const undoBtn = h('button', { class: 'btn-round ck-undo', type: 'button', 'aria-label': 'Undo' }, icon('undo'));
  ctx.chrome.setBack({ icon: 'back', to: '#/games/checkers', label: 'All players' });
  ctx.chrome.setActions([undoBtn]);

  // ---------- board ----------
  const sqEls = new Array(64);
  const squares = [];
  for (let r = 7; r >= 0; r--) {
    for (let c = 0; c < 8; c++) {
      const sq = r * 8 + c;
      const el = h('div', { class: `ck-sq${(r + c) % 2 ? '' : ' is-dark'}`, dataset: { sq: String(sq) } });
      sqEls[sq] = el;
      squares.push(el);
    }
  }
  const piecesLayer = h('div', { class: 'ck-pieces' });
  const board = h('div', { class: 'ck-board', role: 'img', 'aria-label': 'Checkers board' },
    h('div', { class: 'ck-squares' }, squares), piecesLayer);
  const boardWrap = h('div', { class: 'ck-board-wrap', style: { '--ck-hop': `${hopMs}ms` } }, board);

  // ---------- turn chip, Hint, New game ----------
  const chip = h('div', { class: 'ck-turn', role: 'img' });
  const hintBtn = h('button', { class: 'btn-round ck-hint', type: 'button', 'aria-label': 'Hint' }, icon('star'));
  const newBtn = h('button', { class: 'btn-round ck-new', type: 'button', 'aria-label': 'New game' }, icon('retry'));
  const panel = h('div', { class: 'ck-panel' }, chip, hintBtn, newBtn);
  const game = h('div', { class: 'ck-game' }, boardWrap, panel);
  root.append(game);

  // ---------- pieces ----------
  const pieceEls = new Map(); // square -> element
  const place = (el, sq) => {
    el.style.left = `${colOf(sq) * 12.5}%`;
    el.style.top = `${(7 - rowOf(sq)) * 12.5}%`;
  };
  function pieceEl(p) {
    const el = h('div', { class: 'ck-piece', dataset: { p: String(p) } });
    el.append(fromMarkup(checkerSVG(p > 0 ? 'red' : 'black', isKing(p))));
    return el;
  }
  /** Make the piece elements match the current board (new kings pop in, taken pieces go). */
  function syncPieces(pop = true) {
    const b = cur().board;
    for (const [sq, el] of pieceEls) {
      if (String(b[sq]) !== el.dataset.p) { el.remove(); pieceEls.delete(sq); }
    }
    for (const sq of DARK) {
      const p = b[sq];
      if (!p || pieceEls.has(sq)) continue;
      const el = pieceEl(p);
      if (pop && isKing(p) && !reduced) el.classList.add('pop-in');
      place(el, sq);
      piecesLayer.append(el);
      pieceEls.set(sq, el);
    }
  }
  function rebuildPieces() {
    pieceEls.forEach((el) => el.remove());
    pieceEls.clear();
    syncPieces(false);
  }
  /** Slide the piece standing on `from` to `to`; the piece on `cap` (if any) fades out. */
  function slide(from, to, cap) {
    const el = pieceEls.get(from);
    if (el) {
      pieceEls.delete(from);
      pieceEls.set(to, el);
      place(el, to);
    }
    if (cap >= 0) pieceEls.get(cap)?.classList.add('is-taken');
  }

  // ---------- marks: glows, targets, last move, hint ----------
  const targets = () => (sel < 0 ? [] : nextHops(legal, sel, done));
  function marks() {
    sqEls.forEach((el) => el.classList.remove('is-last', 'is-target', 'is-hint'));
    pieceEls.forEach((el) => el.classList.remove('is-movable', 'is-lifted', 'is-hinted'));
    const last = moves[moves.length - 1];
    if (last && !done.length) [last.from, ...last.path].forEach((sq) => sqEls[sq].classList.add('is-last'));
    const live = humanTurn() && !busy && !ended && !card;
    if (live) {
      if (sel < 0) movableSquares(legal).forEach((sq) => pieceEls.get(sq)?.classList.add('is-movable'));
      else {
        pieceEls.get(done.length ? done[done.length - 1] : sel)?.classList.add('is-lifted');
        if (!done.length) movableSquares(legal).filter((sq) => sq !== sel).forEach((sq) => pieceEls.get(sq)?.classList.add('is-movable'));
        targets().forEach((sq) => sqEls[sq].classList.add('is-target'));
      }
      if (hint) {
        if (!done.length) pieceEls.get(hint.from)?.classList.add('is-hinted');
        hint.path.slice(done.length).forEach((sq) => sqEls[sq].classList.add('is-hint'));
      }
    }
    undoBtn.classList.toggle('is-off', states.length < 2 && !done.length);
    hintBtn.classList.toggle('is-off', !live);
  }

  function updateChip() {
    const side = cur().turn;
    const robotTurn = !!level && side !== human;
    chip.dataset.side = side === RED ? 'red' : 'black';
    chip.classList.toggle('is-robot', robotTurn);
    chip.classList.toggle('is-thinking', robotTurn && busy && !ended);
    chip.setAttribute('aria-label', robotTurn ? 'Robot’s turn' : side === RED ? 'Red’s turn' : 'Black’s turn');
    const piece = h('span', { class: 'ck-turn-piece' }, fromMarkup(checkerSVG(side === RED ? 'red' : 'black')));
    if (robotTurn) chip.replaceChildren(h('img', { class: 'ck-turn-robot', src: ctx.asset('art/robot.svg'), alt: '', draggable: 'false' }), piece);
    else chip.replaceChildren(piece);
  }

  function render() {
    marks();
    updateChip();
  }

  // ---------- saving ----------
  function save() {
    ctx.store.set(saveKey, saveOf(moves));
  }

  // ---------- turns ----------
  const turnLine = () => (level ? SAY.yourTurn : cur().turn === RED ? SAY.redTurn : SAY.blackTurn);

  /**
   * Start the turn of whoever is to move. `intro` (speech parts) replaces the usual turn line
   * (a new game, a resumed one); `quiet` sets the caption without speaking (after a do-over).
   */
  function startTurn({ intro = null, quiet = false } = {}) {
    sel = -1;
    done = [];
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
    const must = legal[0].captures.length > 0;
    if (intro) {
      if (must) mustSpoken++;
      ctx.instruct(must ? [...intro, SAY.mustJump] : intro);
    } else {
      ctx.instruct(must ? [turnLine(), SAY.mustJump] : [turnLine()], { speak: false });
      if (!quiet) {
        // Queued, so a "Jump!" or "King me!" that is still playing is never cut off.
        if (!level || turnsSpoken < SPEAK_TURNS) ctx.say(turnLine(), { interrupt: false });
        turnsSpoken++;
      }
      if (must && mustSpoken < SPEAK_TURNS) {
        mustSpoken++;
        ctx.say(SAY.mustJump, { interrupt: false });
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
      showCard('doover');
      return;
    }
    const m = reply.move;
    let at = m.from;
    for (let i = 0; i < m.path.length; i++) {
      slide(at, m.path[i], i < m.captures.length ? m.captures[i] : -1);
      ctx.sound.play(m.captures.length ? 'remove' : 'drop');
      at = m.path[i];
      await later(hopMs + 80);
      if (!ok() || mySeq !== seq) return;
    }
    if (m.crowns) ctx.sound.play('unlock');
    commit(m);
  }

  /** The move is finished on the board: record it, save, and hand over the turn. */
  function commit(m) {
    states.push(applyMove(cur(), m));
    moves.push(m);
    save();
    sel = -1;
    done = [];
    syncPieces();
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
    done = [];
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
    const el = pieceEls.get(sq);
    if (sideOf(p) !== cur().turn) {
      // The other side's checker: say whose it is and what to tap instead (not a miss).
      ctx.sound.play('tap');
      if (el) flash(el, 'wobble');
      ctx.say([level ? SAY.robotPiece : sideOf(p) === RED ? SAY.redPiece : SAY.blackPiece, SAY.tapGlowing]);
      return;
    }
    miss(legal[0].captures.length ? SAY.mustJump : SAY.cantMove, el);
  }

  async function hop(to) {
    const mySeq = seq;
    const via = movesVia(legal, sel, done).find((m) => m.path[done.length] === to);
    if (!via) return;
    const i = done.length;
    const cap = i < via.captures.length ? via.captures[i] : -1;
    busy = true;
    if (hint && hint.path[i] !== to) hint = null;
    slide(i ? done[i - 1] : sel, to, cap);
    done.push(to);
    marks();
    if (cap >= 0) {
      ctx.sound.play('remove');
      if (i === 0) ctx.say(SAY.jump, { interrupt: false });
    } else ctx.sound.play('drop');
    await later(hopMs);
    if (!ok() || mySeq !== seq) return;
    const m = moveFor(legal, sel, done);
    if (m) {
      busy = false;
      if (m.crowns) {
        ctx.sound.play('unlock');
        const tip = !ctx.store.get('checkers.seen.king', false);
        ctx.say(tip ? [SAY.king, SAY.kingTip] : SAY.king, { interrupt: false });
        if (tip) ctx.store.set('checkers.seen.king', true);
      }
      commit(m);
      return;
    }
    // More jumps to make with the same piece.
    busy = false;
    misses = 0;
    ctx.instruct(SAY.jumpAgain, { speak: false });
    ctx.say(SAY.jumpAgain, { interrupt: false });
    marks();
  }

  function onBoardTap(ev) {
    if (!humanTurn() || busy || ended || card) return;
    const r = board.getBoundingClientRect();
    if (!r.width) return;
    const x = ((ev.clientX - r.left) / r.width) * 8;
    const y = ((ev.clientY - r.top) / r.height) * 8;
    const b = cur().board;
    const at = done.length ? done[done.length - 1] : sel;
    // Mid multi-jump the lifted piece stands on its last landing square, not on its start.
    const occupied = (sq) => {
      if (done.length && sq === at) return true;
      if (done.length && sq === sel) return false;
      return b[sq] !== 0;
    };
    const tg = targets();
    const res = resolveTap(x, y, { targets: tg, occupied });

    if (res.kind === 'ambiguous') {
      ctx.sound.play('select');
      res.sqs.forEach((sq) => flash(sqEls[sq], 'wobble'));
      ctx.say(SAY.pickOne);
      return;
    }
    if (res.kind === 'snap' || (res.kind === 'square' && tg.includes(res.sq))) {
      hop(res.sq);
      return;
    }
    const sq = res.kind === 'square' ? res.sq : -1;

    if (done.length) {
      // In the middle of a multi-jump: only the next landing squares count.
      if (sq === at) { ctx.sound.play('tap'); ctx.say(SAY.keepJumping); return; }
      miss(SAY.keepJumping, pieceEls.get(at));
      return;
    }
    if (sq < 0) {
      if (sel >= 0) miss(SAY.glowSpot, res.sq >= 0 ? sqEls[res.sq] : null);
      else miss(SAY.tapGlowing, null);
      return;
    }
    if (sq === sel) { deselect(); return; }
    if (movableSquares(legal).includes(sq)) { select(sq); return; }
    pieceTap(sq);
  }
  boardWrap.addEventListener('click', onBoardTap);

  // ---------- hint ----------
  function showHint(auto, { doOver = false } = {}) {
    if (done.length) hint = movesVia(legal, sel, done)[0] || null;
    else hint = doOver ? doOverHint(cur()) : hintMove(cur());
    if (!hint) return;
    if (!done.length && sel >= 0 && sel !== hint.from) sel = -1;
    marks();
    if (auto) ctx.say(SAY.hint, { interrupt: false });
    else ctx.say(SAY.tryThis);
  }
  hintBtn.addEventListener('click', () => {
    if (!humanTurn() || busy || ended || card) { flash(hintBtn, 'wobble'); return; }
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
    rebuildPieces();
  }

  undoBtn.addEventListener('click', () => {
    disarm();
    if (done.length) {
      // Take back the hops of an unfinished move (a multi-jump, or a hop still sliding).
      seq++;
      busy = false;
      ctx.sound.play('whoosh');
      done = [];
      sel = -1;
      rebuildPieces();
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
    rebuildPieces();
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

  // ---------- end of game, do-over ----------
  function finish(status, { fresh }) {
    ended = status;
    busy = false;
    render();
    const winner = status.winner;
    // Right after a move the end line is queued, so the last "Jump!" / "King me!" is not cut off.
    const announce = (parts) => {
      if (!fresh) { ctx.instruct(parts); return; }
      ctx.instruct(parts, { speak: false });
      ctx.say(parts, { interrupt: false });
    };
    if (!winner) {
      showCard('tie');
      announce([SAY.tie, SAY.playAgain]);
      if (fresh) ctx.celebrate();
    } else if (level && winner === human) {
      showCard('win');
      announce([ctx.praise(), SAY.won, SAY.playAgain]);
      if (fresh) ctx.celebrate({ big: true });
    } else if (level) {
      // A robot that may win (mayWin): a kind card, no dance.
      showCard('good');
      announce(SAY.goodGame);
    } else {
      showCard(winner === RED ? 'red' : 'black');
      announce([winner === RED ? SAY.redWins : SAY.blackWins, SAY.playAgain]);
      if (fresh) ctx.celebrate({ big: true });
    }
  }

  function closeCard() {
    if (card) card.remove();
    card = null;
    panel.classList.remove('is-hidden');
  }

  function showCard(kind) {
    closeCard();
    const robotImg = () => h('img', { class: 'ck-card-robot', src: ctx.asset('art/robot.svg'), alt: '', draggable: 'false' });
    const star = () => h('span', { class: 'ck-card-star' }, icon('star'));
    const art = {
      win: [star(), h('span', { class: 'ck-card-piece' }, fromMarkup(checkerSVG('red'))), star()],
      red: [star(), h('span', { class: 'ck-card-piece' }, fromMarkup(checkerSVG('red', true))), star()],
      black: [star(), h('span', { class: 'ck-card-piece' }, fromMarkup(checkerSVG('black', true))), star()],
      tie: [h('span', { class: 'ck-card-friends' }, fromMarkup(friendsSVG()))],
      good: [robotImg()],
      doover: [robotImg()],
    }[kind];
    const btns = [];
    if (kind === 'doover') {
      const back = h('button', { class: 'ck-card-go', type: 'button', 'aria-label': 'Try a different move' }, icon('undo'));
      back.addEventListener('click', () => {
        ctx.sound.play('whoosh');
        resetTo(doOverLength(states, human));
        startTurn({ quiet: true });
        if (humanTurn() && !ended) showHint(false, { doOver: true });
      });
      btns.push(back);
    } else {
      const again = h('button', { class: 'ck-card-go', type: 'button', 'aria-label': 'Play again' }, icon('retry'));
      again.addEventListener('click', startNew);
      btns.push(again);
      if (kind === 'good') {
        const back = h('button', { class: 'btn-round ck-card-btn', type: 'button', 'aria-label': 'Go back' }, icon('undo'));
        back.addEventListener('click', () => undoBtn.click());
        btns.push(back);
      }
    }
    const players = h('button', { class: 'btn-round ck-card-btn', type: 'button', 'aria-label': 'All players' }, icon('grid'));
    players.addEventListener('click', () => { ctx.sound.play('tap'); ctx.navigate('#/games/checkers'); });
    btns.push(players);
    card = h('div', { class: `ck-card is-${kind}`, role: 'dialog', 'aria-label': kind === 'doover' ? 'Do-over' : 'Game finished' },
      h('div', { class: 'ck-card-art' }, art), h('div', { class: 'ck-card-btns' }, btns));
    root.append(card);
    panel.classList.add('is-hidden');
    if (kind === 'doover') {
      // Queued, so a "King me!" or "The robot is thinking." still playing is not cut off.
      ctx.instruct(SAY.doOver, { speak: false });
      ctx.say(SAY.doOver, { interrupt: false });
      render();
    }
    placeCard();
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
  /** The card goes in the free space beside / under the board; over the board only if there is none. */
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
  const scheduleLayout = () => { if (!raf) raf = requestAnimationFrame(layout); };
  const ro = new ResizeObserver(scheduleLayout);
  ro.observe(root);
  layout();

  // ---------- start ----------
  rebuildPieces();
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
    ro.disconnect();
    if (raf) cancelAnimationFrame(raf);
    timers.forEach((t) => clearTimeout(t));
    timers.clear();
  };
}
