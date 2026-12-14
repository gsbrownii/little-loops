// Story Maker - saved movies (ctx.store, localStorage only). PURE apart from the store passed in.
//
// ctx.store key `movies` (i.e. localStorage `builder.movies` under the module id "builder"):
// an array of at most LIMITS.movies (6) records, newest first:
//   { v: 1, id, created, updated,
//     doc:   { schema: 'story/1', stories: [story] }   the movie as a plain story/1 file (what plays)
//     maker: { cast: [...], scenes: [{ background, cards: [card without uid] }] } }   editor data
// `doc` is rebuilt from `maker` on every save (convert.js toStory) and both are checked with the
// story validator (js/modules/story/rules.js validateStories, the same function tools/validate.mjs
// runs on the shipped stories); `maker` keeps what story/1 cannot (repeat cards, card order). On
// load, `maker` is cleaned card by card (unknown animals, places, lines, cards and anything over a
// limit are dropped); when it is unusable, the movie is rebuilt from `doc` (fromStory); when both
// are unusable the movie is dropped. A scene the validator still rejects is dropped. Never throws.
import {
  LIMITS, MOVIE_VERSION, CAST_IDS, CARD_KINDS, WHO_KINDS, REPEAT_TIMES,
  nextUid, newMovieId, isMovieId, stageSpots, clampSpot, overLimit, isRepeat,
} from './model.js';
import { toStory, fromStory, checkStoryDoc } from './convert.js';

export const SAVE_KEY = 'movies';
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** A card as saved (no uid). */
function stripCard(c) {
  const out = { kind: c.kind };
  if (isRepeat(c)) { out.times = c.times; out.body = c.body.map(stripCard); return out; }
  if (WHO_KINDS.includes(c.kind)) out.who = c.who;
  if (c.kind === 'walk') { out.x = c.x; out.y = c.y; }
  if (c.kind === 'say') out.line = c.line;
  if (c.together) out.together = true;
  return out;
}

/**
 * A movie -> its save record, checked with the story validator.
 * @returns {{ record, errors: string[] }} errors = what validateStories still rejects (normally none)
 */
export function serializeMovie(movie, catalog) {
  const { doc } = toStory(movie, catalog);
  const res = checkStoryDoc(doc, catalog);
  const record = {
    v: MOVIE_VERSION, id: doc.stories[0].id, created: num(movie.created, 0), updated: num(movie.updated, 0), doc,
    maker: {
      cast: movie.cast.map((c) => ({ id: c.id, animal: c.animal, accessory: c.accessory ?? null })),
      scenes: movie.scenes.map((s) => ({ background: s.background, cards: s.cards.map(stripCard) })),
    },
  };
  const errors = [...res.errors];
  if (!doc.stories[0].scenes.length) errors.push('no scene left to play');
  return { record, errors };
}

/** Clean the editor data of a record into a movie (fresh uids), or null if nothing usable is left. */
function sanitizeMaker(m, catalog, meta, fixes) {
  if (!isObj(m)) { fixes.push('no editor data'); return null; }
  // cast: known animals only, at most 3, ids a1..a3 (cards follow their animal to its new id)
  const valid = arr(m.cast).filter((c) => {
    const ok = isObj(c) && catalog.animals.includes(c.animal);
    if (!ok) fixes.push('dropped an unknown animal');
    return ok;
  });
  if (valid.length > LIMITS.cast) fixes.push('more than 3 animals');
  const members = valid.slice(0, LIMITS.cast);
  const idMap = new Map();
  const cast = [];
  const keep = members.filter((c) => CAST_IDS.includes(c.id) && members.filter((o) => o.id === c.id).length === 1);
  for (const c of members) {
    let id = keep.includes(c) ? c.id : null;
    if (!id) {
      id = CAST_IDS.find((k) => !keep.some((o) => o.id === k) && !cast.some((o) => o.id === k));
      fixes.push('renumbered an animal');
    }
    if (typeof c.id === 'string' && !idMap.has(c.id)) idMap.set(c.id, id);
    let accessory = null;
    if (typeof c.accessory === 'string') {
      if (catalog.accessories.includes(c.accessory)) accessory = c.accessory;
      else fixes.push('dropped an unknown accessory');
    }
    cast.push({ id, animal: c.animal, accessory });
  }
  if (!cast.length) { fixes.push('no animal left'); return null; }
  const size = stageSpots(cast.length)[0].size;
  const cleanCard = (c, inRepeat) => {
    if (!isObj(c) || !CARD_KINDS.includes(c.kind)) { fixes.push('dropped an unknown card'); return null; }
    if (isRepeat(c)) {
      if (inRepeat) { fixes.push('dropped a repeat inside a repeat'); return null; }
      if (!REPEAT_TIMES.includes(c.times)) fixes.push('fixed a repeat count');
      const body = arr(c.body).map((b) => cleanCard(b, true)).filter(Boolean);
      if (body.length > LIMITS.repeatBody) fixes.push('too many cards inside a repeat');
      return { uid: nextUid(), kind: 'repeat', times: REPEAT_TIMES.includes(c.times) ? c.times : REPEAT_TIMES[0], body: body.slice(0, LIMITS.repeatBody) };
    }
    const card = { uid: nextUid(), kind: c.kind };
    if (WHO_KINDS.includes(c.kind)) {
      card.who = idMap.get(c.who);
      if (!card.who) { fixes.push('dropped a card of a missing animal'); return null; }
    }
    if (c.kind === 'walk') {
      if (typeof c.x !== 'number' || typeof c.y !== 'number' || !Number.isFinite(c.x) || !Number.isFinite(c.y)) fixes.push('fixed a walk spot');
      Object.assign(card, clampSpot(c.x, c.y, size));
    }
    if (c.kind === 'say') {
      if (!catalog.lines.has(c.line)) { fixes.push('dropped a line that is not in the menu'); return null; }
      card.line = c.line;
    }
    card.together = c.together === true;
    return card;
  };
  const scenes = [];
  const rawScenes = arr(m.scenes);
  if (rawScenes.length > LIMITS.scenes) fixes.push('more than 3 scenes');
  for (const sc of rawScenes.slice(0, LIMITS.scenes)) {
    if (!isObj(sc) || !catalog.backgrounds.includes(sc.background)) { fixes.push('dropped a scene with an unknown place'); continue; }
    const cards = [];
    for (const raw of arr(sc.cards)) {
      const c = cleanCard(raw, false);
      if (!c) continue;
      cards.push(c);
      if (overLimit(cards)) { cards.pop(); fixes.push('dropped cards over the limit'); }
    }
    scenes.push({ background: sc.background, cards });
  }
  if (!scenes.length) { fixes.push('no scene left'); return null; }
  return { v: MOVIE_VERSION, ...meta, cast, scenes };
}

/**
 * One saved record -> { movie | null, fixes: string[], from: 'maker' | 'story' | null }.
 * fixes lists what was repaired (for tests and console warnings, never shown to the child).
 */
export function repairRecord(raw, catalog, { now = Date.now(), random = Math.random } = {}) {
  const fixes = [];
  if (!isObj(raw)) return { movie: null, fixes: ['not a saved movie'], from: null };
  const id = isMovieId(raw.id) ? raw.id : null;
  if (!id) fixes.push('new id');
  const created = num(raw.created, now);
  const meta = { id: id || newMovieId(now, random), created, updated: num(raw.updated, created) };
  let movie = sanitizeMaker(raw.maker, catalog, meta, fixes);
  let from = movie ? 'maker' : null;
  if (!movie) {
    const story = isObj(raw.doc) && Array.isArray(raw.doc.stories) ? raw.doc.stories[0] : null;
    movie = fromStory(story, catalog, { now, random });
    if (movie) { Object.assign(movie, meta); from = 'story'; fixes.push('rebuilt from the story'); }
  }
  if (!movie) return { movie: null, fixes, from: null };
  // the last word is the story validator: drop any scene it still rejects
  if (checkStoryDoc(toStory(movie, catalog).doc, catalog).errors.length) {
    movie.scenes = movie.scenes.filter((sc) => !checkStoryDoc(toStory({ ...movie, scenes: [sc] }, catalog).doc, catalog).errors.length);
    fixes.push('dropped a scene the story check rejects');
    if (!movie.scenes.length) return { movie: null, fixes, from: null };
  }
  return { movie, fixes, from };
}

/**
 * The value stored under SAVE_KEY -> { movies, dropped, fixed: [{ id, fixes }] }. At most 6 movies
 * (the most recently changed ones), unique ids, every one passing the story validator.
 */
export function loadMovies(raw, catalog, opts = {}) {
  const list = Array.isArray(raw) ? raw : [];
  let dropped = raw != null && !Array.isArray(raw) ? 1 : 0;
  const movies = [];
  const fixed = [];
  const taken = (id) => movies.some((m) => m.id === id);
  let tries = 0;
  for (const rec of list) {
    const r = repairRecord(rec, catalog, opts);
    if (!r.movie) { dropped++; continue; }
    const fresh = !r.fixes.includes('new id');
    if (taken(r.movie.id)) {
      if (fresh) r.fixes.push('duplicate id');
      // a new id that no other movie has (with an injected clock / random, step the clock each try)
      const now = opts.now ?? Date.now();
      do r.movie.id = newMovieId(now + tries++, opts.random); while (taken(r.movie.id));
    }
    if (r.fixes.length) fixed.push({ id: r.movie.id, fixes: r.fixes });
    movies.push(r.movie);
  }
  if (movies.length > LIMITS.movies) {
    const keep = new Set(movies.slice().sort((a, b) => b.updated - a.updated).slice(0, LIMITS.movies));
    dropped += movies.length - LIMITS.movies;
    return { movies: movies.filter((m) => keep.has(m)), dropped, fixed };
  }
  return { movies, dropped, fixed };
}

/** Movies -> the records to store (each validated; a movie that fails is repaired or left out). */
export function saveMovies(movies, catalog) {
  const records = [];
  const problems = [];
  for (const m of arr(movies).slice(0, LIMITS.movies)) {
    let { record, errors } = serializeMovie(m, catalog);
    if (errors.length) {
      const r = repairRecord(record, catalog);
      if (!r.movie) { problems.push({ id: m && m.id, errors }); continue; }
      ({ record, errors } = serializeMovie(r.movie, catalog));
      if (errors.length) { problems.push({ id: m.id, errors }); continue; }
    }
    records.push(record);
  }
  return { records, problems };
}

/**
 * Put a movie into the list (newest first). A new movie when 6 are saved: { action: 'full' }
 * (the UI asks a grown-up to delete one first). Returns { movies (a new array), action }.
 */
export function upsertMovie(movies, movie) {
  const list = arr(movies).filter((m) => m && m.id !== movie.id);
  const known = list.length !== arr(movies).length;
  if (!known && list.length >= LIMITS.movies) return { movies: arr(movies).slice(), action: 'full' };
  return { movies: [movie, ...list], action: known ? 'update' : 'add' };
}

/** The list without that movie. */
export function deleteMovie(movies, id) {
  return arr(movies).filter((m) => m && m.id !== id);
}

/** Read the saved movies from a ctx.store ({ get, set }). */
export function readMovies(store, catalog, opts) {
  let raw = null;
  try { raw = store.get(SAVE_KEY, []); } catch { raw = null; }
  return loadMovies(raw, catalog, opts);
}

/**
 * Write the movies to a ctx.store. Returns { ok, problems }: ok false when storage refused (the app
 * store's set() returns false then, js/core/storage.js; a store that throws counts too).
 */
export function writeMovies(store, movies, catalog) {
  const { records, problems } = saveMovies(movies, catalog);
  try { return { ok: store.set(SAVE_KEY, records) !== false, problems }; } catch { return { ok: false, problems }; }
}

/**
 * Put this one movie into the list as it is saved NOW (another copy of the app may have added or
 * deleted movies since this screen read it): replace it in place by id, or, if it is not there,
 * put it first (dropping the least recently changed one when 6 are saved). Returns a new array.
 */
export function mergeMovie(saved, movie) {
  const all = arr(saved).filter((m) => m);
  const i = all.findIndex((m) => m.id === movie.id);
  if (i >= 0) { all[i] = movie; return all; }
  const list = all;
  if (list.length >= LIMITS.movies) {
    const oldest = list.reduce((a, b) => (num(b.updated, 0) < num(a.updated, 0) ? b : a));
    return [movie, ...list.filter((m) => m !== oldest)];
  }
  return [movie, ...list];
}
