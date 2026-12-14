// Puzzle Box — progress in ctx.store (localStorage "puzzles.*"), and the read-only look at the
// child's Coloring painting.
//
//   current.<kind>              the unfinished puzzle of that kind, ONE per kind:
//                               { v: 1, tier, pic, seed, filled: [...], art? }
//                               jigsaw: filled = slot indices; art = the painting's ids + fills
//                               (pic 'mine' only, so a later painting never changes it: while
//                               this save exists, "My painting" on its tier IS this snapshot)
//                               sudoku: pic = null, filled = cell indices the child filled
//                               sliding: pic = null, filled = [], moves = the trail (empty-spot
//                               cells from the solved board, sliding.js tracker), image = picture id
//                               maze: pic = null, filled = the trail (cells from the start to the
//                               animal, in order; never repeats a cell)
//                               Written after every placement / move; restored only when the child opens
//                               the same kind + tier + picture; cleared on a win, Again and Next.
//                               Starting a different tier or picture of that kind replaces it at
//                               its first placement (opening one without placing keeps the old one).
//   done.jigsaw.<tier>.<pic>    true once that picture was finished on that tier; for 'mine' the
//                               paintingKey() of the painting that was finished (a later
//                               painting has another key, so it gets no check mark)
//   solved.<kind>.<tier>        how many puzzles were finished on that tier (sudoku, sliding, maze)
//   last.<kind>                 the tier played last (it pulses in the tier picker)
// "Reset progress" (grown-up settings) wipes the whole "puzzles" scope.
//
// Cross-module read (docs/ARCHITECTURE.md, Puzzle Box): "My painting" reads the Coloring module's
// saved picture through storage.scope('coloring') — READ ONLY, never written. The current picture
// (coloring.picture) when it has any color, else the kept previous one (coloring.previous).
import { storage } from '../../core/storage.js';
import { isSeed } from './rng.js';

export const SAVE_VERSION = 1;
const HEX = /^#[0-9a-fA-F]{6}$/;
const WHITE = '#FFFFFF';

/** The saved puzzle of `kind` when it belongs to tier + pic, else null. */
export function loadCurrent(store, kind, tier, pic = null) {
  const s = store.get(`current.${kind}`, null);
  if (!s || typeof s !== 'object' || s.v !== SAVE_VERSION || s.tier !== tier || (s.pic ?? null) !== pic || !isSeed(s.seed)) return null;
  const filled = Array.isArray(s.filled) ? s.filled.filter((i) => Number.isInteger(i) && i >= 0) : [];
  return { ...s, filled: [...new Set(filled)] };
}

export function saveCurrent(store, kind, data) {
  store.set(`current.${kind}`, { v: SAVE_VERSION, pic: null, ...data, filled: [...data.filled] });
}

export function clearCurrent(store, kind) {
  store.remove(`current.${kind}`);
}

/** { tier, pic } of the unfinished puzzle of `kind` with at least one placement (or move), or null. */
export function inProgress(store, kind) {
  const s = store.get(`current.${kind}`, null);
  const placed = (Array.isArray(s?.filled) && s.filled.length) || (Array.isArray(s?.moves) && s.moves.length);
  if (!s || typeof s !== 'object' || s.v !== SAVE_VERSION || !placed) return null;
  return { tier: s.tier, pic: s.pic ?? null };
}

/** A short stable key for a painting ({ animal, accessory, background, fills }): FNV-1a, 8 hex digits. */
export function paintingKey(art) {
  const fills = art && art.fills && typeof art.fills === 'object' ? art.fills : {};
  const text = [art?.animal ?? '', art?.accessory ?? '', art?.background ?? '',
    ...Object.keys(fills).sort().map((k) => `${k}=${String(fills[k]).toUpperCase()}`)].join('|');
  let x = 0x811C9DC5;
  for (let i = 0; i < text.length; i++) x = Math.imul(x ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `p${x.toString(16).padStart(8, '0')}`;
}

/** Is `done.jigsaw.<tier>` entry `v` a finished picture? (true, or a painting key for 'mine') */
export const isDoneMark = (v) => v === true || (typeof v === 'string' && v.length > 0);

const colored = (raw) => !!raw && typeof raw === 'object' && !!raw.fills && typeof raw.fills === 'object'
  && Object.values(raw.fills).some((v) => typeof v === 'string' && HEX.test(v) && v.toUpperCase() !== WHITE);

/**
 * The child's painting as stored by Coloring ({ animal, accessory, background, fills }), or null
 * when there is no colored one. Read only.
 */
export function readPainting() {
  const coloring = storage.scope('coloring');
  for (const key of ['picture', 'previous']) {
    const raw = coloring.get(key, null);
    if (colored(raw)) {
      return {
        animal: typeof raw.animal === 'string' ? raw.animal : null,
        accessory: typeof raw.accessory === 'string' ? raw.accessory : null,
        background: typeof raw.background === 'string' ? raw.background : null,
        fills: { ...raw.fills },
      };
    }
  }
  return null;
}
