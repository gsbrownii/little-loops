// Games — the picker screens.
//   #/games                 Checkers + Chess
//   #/games/checkers        four robots (1-4 stars, bigger robot = trickier) + Play a friend
//   #/games/chess           the same four-robot + friend picker, plus Lessons and Puzzles cards
//   #/games/chess/lesson    the six piece lessons (piece pictures, a gold / silver star when done)
//   #/games/chess/puzzle    the checkmate puzzles (numbers, a gold / silver star when solved)
import { h, icon, fromMarkup, flash } from '../../core/dom.js';
import { LEVELS as CHECKERS_LEVELS } from './checkers/robot.js';
import { gameStatus as checkersStatus } from './checkers/rules.js';
import { loadSave as checkersSave } from './checkers/flow.js';
import { LEVELS as CHESS_LEVELS } from './chess/robot.js';
import { gameStatus as chessStatus, KNIGHT, BISHOP, ROOK, QUEEN, KING, PAWN } from './chess/rules.js';
import { loadSave as chessSave } from './chess/flow.js';
import { checkersTileSVG, chessTileSVG, friendsSVG, chessFriendsSVG, lessonsSVG, puzzlesSVG, chessPieceSVG } from './art.js';

const GAMES = [
  { id: 'checkers', title: 'Checkers', ready: true, art: checkersTileSVG },
  { id: 'chess', title: 'Chess', ready: true, art: chessTileSVG },
];

const ROBOT_SCALE = [0.5, 0.64, 0.8, 0.96]; // share of the art box, by level
/** Lesson piece name -> rules.js piece type (for the lesson pictures). */
export const PIECE_TYPE = { pawn: PAWN, knight: KNIGHT, bishop: BISHOP, rook: ROOK, queen: QUEEN, king: KING };
export const CHESS_CONTENT = 'data/games/chess.json';

/** Shared "tap -> short pause -> go" behavior; returns the cleanup. */
function leaver(ctx) {
  const timers = new Set();
  let leaving = false;
  return {
    go(btn, hash) {
      if (leaving) return;
      leaving = true;
      ctx.sound.play('select');
      btn.classList.add('is-chosen');
      const t = setTimeout(() => {
        timers.delete(t);
        if (ctx.isActive()) ctx.navigate(hash);
      }, 260);
      timers.add(t);
    },
    get leaving() { return leaving; },
    cleanup: () => { timers.forEach((t) => clearTimeout(t)); timers.clear(); },
  };
}

export function mountGamePicker(root, ctx) {
  const nav = leaver(ctx);
  ctx.chrome.setBack({ icon: 'home', to: '#/', label: 'Home' });
  ctx.chrome.setActions([]);
  ctx.instruct('Pick a game to play!');

  const tiles = GAMES.map((g) => {
    const btn = h('button', {
      class: `gm-game${g.ready ? '' : ' is-locked'}`,
      type: 'button',
      dataset: { game: g.id, status: g.ready ? 'ready' : 'locked' },
      'aria-label': g.ready ? g.title : `${g.title} (coming soon)`,
    },
      h('span', { class: 'gm-game-art' }, fromMarkup(g.art())),
      h('span', { class: 'gm-game-label' }, g.title),
      g.ready ? null : h('span', { class: 'gm-lock' }, icon('lock')));
    btn.addEventListener('click', () => {
      if (nav.leaving) return;
      if (!g.ready) {
        ctx.sound.play('locked');
        flash(btn, 'wobble');
        ctx.say(g.say);
        return;
      }
      nav.go(btn, `#/games/${g.id}`);
    });
    return btn;
  });

  root.append(h('div', { class: 'gm-games' }, tiles));
  return nav.cleanup;
}

/**
 * The opponent picker of one game: a card per robot level, a wide Play a friend card, and
 * `extra` cards ({ id, label, art, to }) on the friend row. A game in progress (not a finished
 * one: `inProgress(mode)`) shows a small play badge; tapping resumes it. `friendArt` draws the
 * Play a friend card.
 */
function mountOpponents(root, ctx, { game, levels, inProgress, instruction, friendArt = friendsSVG, extra = [] }) {
  const nav = leaver(ctx);
  ctx.chrome.setBack({ icon: 'back', to: '#/games', label: 'All games' });
  ctx.chrome.setActions([]);
  ctx.instruct(instruction);
  const badge = (mode) => (inProgress(mode) ? h('span', { class: 'gm-saved', 'aria-hidden': 'true' }, icon('play')) : null);

  const robots = levels.map((lv, i) => {
    const pct = `${Math.round((ROBOT_SCALE[i] ?? 1) * 100)}%`;
    const btn = h('button', {
      class: 'gm-opp',
      type: 'button',
      dataset: { mode: lv.id, index: String(i) },
      'aria-label': `${lv.name}, ages ${lv.ages}${inProgress(lv.id) ? ', game saved' : ''}`,
    },
      h('span', { class: 'gm-opp-art' },
        h('img', { class: 'gm-opp-robot', src: ctx.asset('art/robot.svg'), alt: '', draggable: 'false', style: { height: pct, maxWidth: pct } })),
      h('span', { class: 'gm-opp-info' },
        h('span', { class: 'gm-opp-stars' }, Array.from({ length: lv.stars }, () => h('span', { class: 'gm-star' }, icon('star')))),
        h('span', { class: 'gm-opp-name' }, lv.name),
        h('span', { class: 'gm-opp-ages' }, `Ages ${lv.ages}`)),
      badge(lv.id));
    btn.addEventListener('click', () => nav.go(btn, `#/games/${game}/${encodeURIComponent(lv.id)}`));
    return btn;
  });

  const friend = h('button', {
    class: 'gm-opp gm-friend',
    type: 'button',
    dataset: { mode: 'friend' },
    'aria-label': `Play a friend${inProgress('friend') ? ', game saved' : ''}`,
  },
    h('span', { class: 'gm-opp-art' }, fromMarkup(friendArt())),
    h('span', { class: 'gm-opp-info' }, h('span', { class: 'gm-opp-name' }, 'Play a friend')),
    badge('friend'));
  friend.addEventListener('click', () => nav.go(friend, `#/games/${game}/friend`));

  const extras = extra.map((x) => {
    const btn = h('button', { class: 'gm-opp gm-friend gm-extra', type: 'button', dataset: { mode: x.id }, 'aria-label': x.label },
      h('span', { class: 'gm-opp-art' }, fromMarkup(x.art())),
      h('span', { class: 'gm-opp-info' }, h('span', { class: 'gm-opp-name' }, x.label)));
    btn.addEventListener('click', () => nav.go(btn, x.to));
    return btn;
  });

  root.append(h('div', { class: `gm-opps${extras.length ? ' has-extra' : ''}` }, robots, friend, extras));
  return nav.cleanup;
}

export function mountCheckersPicker(root, ctx) {
  return mountOpponents(root, ctx, {
    game: 'checkers',
    levels: CHECKERS_LEVELS,
    instruction: 'Pick a robot, or play with a friend!',
    inProgress: (mode) => {
      const g = checkersSave(ctx.store.get(`checkers.game.${mode}`, null));
      return !!(g && g.moves.length && !checkersStatus(g.states[g.states.length - 1]).over);
    },
  });
}

export function mountChessPicker(root, ctx) {
  return mountOpponents(root, ctx, {
    game: 'chess',
    levels: CHESS_LEVELS,
    friendArt: chessFriendsSVG,
    instruction: ['Pick a robot, or play with a friend!', 'Or learn the pieces and try puzzles!'],
    inProgress: (mode) => {
      const g = chessSave(ctx.store.get(`chess.game.${mode}`, null));
      return !!(g && g.moves.length && !chessStatus(g.states[g.states.length - 1]).over);
    },
    extra: [
      { id: 'lesson', label: 'Lessons', art: lessonsSVG, to: '#/games/chess/lesson' },
      { id: 'puzzle', label: 'Puzzles', art: puzzlesSVG, to: '#/games/chess/puzzle' },
    ],
  });
}

/**
 * A grid of numbered cards (lessons or puzzles), each with a gold / silver star once done.
 * items: [{ id, label, art? }]; `done(id)` -> 'gold' | 'silver' | null; card i opens `${base}/${i + 1}`.
 */
function mountChessList(root, ctx, { items, done, base, instruction, kind }) {
  const nav = leaver(ctx);
  ctx.chrome.setBack({ icon: 'back', to: '#/games/chess', label: 'Chess' });
  ctx.chrome.setActions([]);
  ctx.instruct(instruction);
  const firstOpen = items.findIndex((it) => !done(it.id));
  const cards = items.map((it, i) => {
    const got = done(it.id);
    const btn = h('button', {
      class: `gm-item${got ? ` is-${got}` : ''}${i === firstOpen ? ' is-next' : ''}`,
      type: 'button',
      dataset: { [kind]: it.id, index: String(i + 1) },
      'aria-label': `${it.label}${got ? ', done' : ''}`,
    },
      it.art ? h('span', { class: 'gm-item-art' }, fromMarkup(it.art())) : h('span', { class: 'gm-item-num' }, String(i + 1)),
      got ? h('span', { class: 'gm-item-star' }, icon('star')) : null);
    btn.addEventListener('click', () => nav.go(btn, `${base}/${i + 1}`));
    return btn;
  });
  root.append(h('div', { class: `gm-items is-${kind}` }, cards));
  return nav.cleanup;
}

/** Best result kept in the store: 'gold' beats 'silver'. */
export const bestOf = (a, b) => (a === 'gold' || b === 'gold' ? 'gold' : a || b || null);

export function mountChessLessons(root, ctx, lessons) {
  return mountChessList(root, ctx, {
    kind: 'lesson',
    base: '#/games/chess/lesson',
    instruction: 'Pick a piece to learn!',
    items: lessons.map((l) => ({ id: l.id, label: l.piece, art: () => chessPieceSVG(PIECE_TYPE[l.piece], 'white') })),
    done: (id) => ctx.store.get(`chess.lesson.${id}`, null),
  });
}

export function mountChessPuzzles(root, ctx, puzzles) {
  return mountChessList(root, ctx, {
    kind: 'puzzle',
    base: '#/games/chess/puzzle',
    instruction: 'Pick a puzzle!',
    items: puzzles.map((p, i) => ({ id: p.id, label: `Puzzle ${i + 1}` })),
    done: (id) => ctx.store.get(`chess.puzzle.${id}`, null),
  });
}
