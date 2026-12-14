// Puzzle Box — helpers shared by the pickers and every play screen (jigsaw, sudoku; sliding and
// maze follow the same pattern).
import { h, icon } from '../../core/dom.js';
import { releaseTaps } from '../../core/tapguard.js';

/** "tap -> short pause -> go" for picker cards (a second tap is ignored). Returns { go, leaving, cleanup }. */
export function leaver(ctx, pause = 260) {
  const timers = new Set();
  let leaving = false;
  return {
    go(btn, hash, { sound = 'select', delay = pause } = {}) {
      if (leaving) return;
      leaving = true;
      if (sound) ctx.sound.play(sound);
      btn.classList.add('is-chosen');
      const t = setTimeout(() => {
        timers.delete(t);
        if (ctx.isActive()) ctx.navigate(hash);
      }, delay);
      timers.add(t);
    },
    get leaving() { return leaving; },
    cleanup: () => { timers.forEach((t) => clearTimeout(t)); timers.clear(); },
  };
}

/**
 * Board + panel split for a play area of w x h px: landscape-ish areas put the panel on the
 * right (side: true), portrait ones below. `panelMin` = the panel's smallest useful thickness.
 * Returns { side, board } (board = the square board's side in px).
 */
export function splitLayout(w, h, { panelMin = 150, gap = 12, pad = 8, maxBoard = 720 } = {}) {
  const side = w > h * 1.05;
  const along = side ? w : h;
  const across = side ? h : w;
  const board = Math.max(120, Math.floor(Math.min(across - 2 * pad, along - 2 * pad - gap - panelMin, maxBoard)));
  return { side, board };
}

/**
 * The win card, shown in `host` (the panel beside / under the board, so the finished board stays
 * visible). buttons: [{ icon, label, kind: 'round' | 'yellow' | 'next', onTap }]. Returns the card.
 */
export function showWinCard(host, ctx, buttons) {
  const els = buttons.map((b) => {
    const cls = b.kind === 'next' ? 'pz-win-next' : `btn-round pz-win-btn${b.kind === 'yellow' ? ' pz-win-yellow' : ''}`;
    const btn = h('button', { class: cls, type: 'button', 'aria-label': b.label, dataset: { win: b.id || '' } }, icon(b.icon));
    btn.addEventListener('click', () => {
      ctx.sound.play('tap');
      b.onTap();
    });
    return btn;
  });
  const card = h('div', { class: 'pz-win', role: 'dialog', 'aria-label': 'Puzzle solved' },
    h('div', { class: 'pz-win-btns' }, els));
  host.append(card);
  releaseTaps(); // a new set of buttons appeared without a route change
  return card;
}

/**
 * Idle nudges: `fn()` after `first` ms with nothing happening, then every `every` ms, at most `max`
 * times. poke() restarts the wait (call it on every touch); stop() ends it for good.
 */
export function idleNudge(ctx, fn, { first = 8000, every = 10000, max = 3 } = {}) {
  let t = 0;
  let count = 0;
  let stopped = false;
  const arm = (ms) => {
    clearTimeout(t);
    if (stopped || count >= max) return;
    t = setTimeout(() => {
      if (stopped || !ctx.isActive()) return;
      count++;
      fn();
      arm(every);
    }, ms);
  };
  arm(first);
  const api = {
    poke: () => arm(first),
    stop: () => { stopped = true; clearTimeout(t); },
  };
  ctx.onCleanup(api.stop);
  return api;
}
