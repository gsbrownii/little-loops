// Story Maker - the movie a child builds (PURE, no DOM; shared with tools/test-maker.mjs).
//
// A child picks a place (a Coloring background) and up to 3 animals (each optionally wearing a
// Coloring accessory), then builds each scene as ONE strip of big action cards, Robot Puzzles
// style. convert.js turns the movie into a plain story/1 story for the Story Movie runner;
// save.js keeps up to 6 movies in ctx.store.
//
// Movie (in memory; save.js stores the same fields minus the card uids):
//   { v: 1, id: 'm-...', created: ms, updated: ms,
//     cast:   [{ id: 'a1' | 'a2' | 'a3', animal: 'cat', accessory: 'party-hat' | null }]   1-3, same in every scene
//     scenes: [{ background: 'meadow', cards: [Card] }] }                                   1-3
// Card (one strip item; `uid` is stable while editing, so the UI can drag it and light it up):
//   { uid, kind: 'walk',   who, x, y, together }    walk to a spot (scene units: 600 x 600, y down)
//   { uid, kind: 'jump',   who, together }          a happy hop
//   { uid, kind: 'wave',   who, together }          wave the paw (two waves)
//   { uid, kind: 'say',    who, line, together }    say one fixed line (data/maker/lines.json id)
//   { uid, kind: 'wait',   together }               a one-second pause (nobody acts)
//   { uid, kind: 'repeat', times: 2 | 3, body: [Card] }   a loop: its 0-3 inner cards run `times`
//                                                    times (Robot Puzzles semantics, logic.js expand:
//                                                    no nesting; an empty repeat does nothing)
// `together` = "with": "previous": the card starts with the action before it (older kids). Inside a
// repeat, `together` on the FIRST inner card applies to the first time round only (it joins what
// came before the repeat); on a later inner card it applies every time round.
//
// Limits (LIMITS): 3 animals, 3 scenes, 12 cards per scene (a repeat card and each card inside it
// count one each) AND 12 actions once the repeats are unrolled (story/1 allows 12 per scene), 3
// cards inside a repeat, 6 saved movies. An edit that would break a limit changes nothing and
// returns { action: 'full', reason: 'cards' | 'actions' | ... } (never an error screen).
//
// Edits mutate the movie in place (like robot/program.js) and return a result object.

export const MOVIE_VERSION = 1;
export const LIMITS = { cast: 3, scenes: 3, cards: 12, actions: 12, repeatBody: 3, movies: 6 };
export const CARD_KINDS = ['walk', 'jump', 'wave', 'say', 'wait', 'repeat'];
/** Which cards name who does them. */
export const WHO_KINDS = ['walk', 'jump', 'wave', 'say'];
export const REPEAT_TIMES = [2, 3];
export const CAST_IDS = ['a1', 'a2', 'a3'];
export const WAIT_SECONDS = 1;
/** Where the cast stands when a scene opens, by cast size (feet x, size, facing); feet y = STAGE.y. */
export const STAGE = {
  y: 560,
  ground: [440, 585], // walk targets are kept on the ground band
  spots: {
    1: [{ x: 300, size: 0.75, facing: 'right' }],
    2: [{ x: 190, size: 0.65, facing: 'right' }, { x: 410, size: 0.65, facing: 'left' }],
    3: [{ x: 120, size: 0.55, facing: 'right' }, { x: 300, size: 0.55, facing: 'right' }, { x: 480, size: 0.55, facing: 'left' }],
  },
};
const ID = /^[a-z0-9][a-z0-9-]*$/;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

let uidSeq = 0;
/** A new card uid (unique for this page load; save.js strips them and load makes new ones). */
export const nextUid = () => `c${++uidSeq}`;

/** A new movie id (a valid story id). `now` and `random` can be injected (tests). */
export function newMovieId(now = Date.now(), random = Math.random) {
  const r = Math.floor(random() * 36 ** 4).toString(36).padStart(4, '0');
  return `m-${Math.max(0, Math.floor(now)).toString(36)}-${r}`;
}
export const isMovieId = (id) => typeof id === 'string' && ID.test(id) && id.length <= 40;

// ---- the stage ---------------------------------------------------------------------------------

/** Start spots of a cast of `n` (1-3): [{ x, y, size, facing }]. */
export function stageSpots(n) {
  const k = Math.max(1, Math.min(LIMITS.cast, n | 0));
  return STAGE.spots[k].map((s) => ({ ...s, y: STAGE.y }));
}

/** Keep a walk target where a character of `size` stays whole inside the scene, on the ground. */
export function clampSpot(x, y, size = 0.6) {
  const half = 150 * size;
  const nx = Number.isFinite(Number(x)) ? Number(x) : 300;
  const ny = Number.isFinite(Number(y)) ? Number(y) : STAGE.y;
  const lo = Math.max(STAGE.ground[0], Math.ceil(300 * size));
  return {
    x: Math.round(Math.max(Math.ceil(half) + 2, Math.min(600 - Math.ceil(half) - 2, nx))),
    y: Math.round(Math.max(lo, Math.min(STAGE.ground[1], ny))),
  };
}

/** Where `who` stands when a scene opens, or null. */
export function startSpot(movie, who) {
  const i = movie.cast.findIndex((c) => c.id === who);
  return i < 0 ? null : stageSpots(movie.cast.length)[i];
}

// ---- cards -------------------------------------------------------------------------------------

export const isRepeat = (c) => !!c && c.kind === 'repeat';

/**
 * A new card. opts: who, x, y (walk), line (say), times (repeat, default 2), together.
 * Returns null for an unknown kind. A walk card without a spot gets one from addCard().
 */
export function makeCard(kind, opts = {}) {
  if (!CARD_KINDS.includes(kind)) return null;
  const card = { uid: nextUid(), kind };
  if (kind === 'repeat') {
    card.times = REPEAT_TIMES.includes(opts.times) ? opts.times : 2;
    card.body = [];
    return card;
  }
  if (WHO_KINDS.includes(kind)) card.who = typeof opts.who === 'string' ? opts.who : null;
  if (kind === 'walk') {
    card.x = Number.isFinite(opts.x) ? opts.x : null;
    card.y = Number.isFinite(opts.y) ? opts.y : null;
  }
  if (kind === 'say') card.line = typeof opts.line === 'string' ? opts.line : null;
  card.together = opts.together === true;
  return card;
}

/** Cards in a strip: every card counts one, a repeat card and each card inside it too. */
export function cardCount(cards) {
  return (cards || []).reduce((n, c) => n + 1 + (isRepeat(c) ? c.body.length : 0), 0);
}

/**
 * Unroll the repeats (Robot Puzzles semantics, robot/logic.js expand):
 * [{ card, top, inner: index in the repeat | null, iteration: 1..times | null, times | null, repeat: the repeat card | null }]
 */
export function expandCards(cards) {
  const out = [];
  (cards || []).forEach((card, top) => {
    if (isRepeat(card)) {
      for (let k = 1; k <= card.times; k++) {
        card.body.forEach((c, inner) => out.push({ card: c, top, inner, iteration: k, times: card.times, repeat: card }));
      }
    } else if (card && CARD_KINDS.includes(card.kind)) out.push({ card, top, inner: null, iteration: null, times: null, repeat: null });
  });
  return out;
}

/** Actions a strip plays once the repeats are unrolled. */
export const actionCount = (cards) => expandCards(cards).length;

/** null when the strip is within the limits, else 'cards' | 'actions' | 'repeat'. */
export function overLimit(cards) {
  if (cardCount(cards) > LIMITS.cards) return 'cards';
  if (actionCount(cards) > LIMITS.actions) return 'actions';
  if ((cards || []).some((c) => isRepeat(c) && c.body.length > LIMITS.repeatBody)) return 'repeat';
  return null;
}

/** Where the card with this uid is: { top, inner } (inner null for strip cards), or null. */
export function locateCard(cards, uid) {
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    if (c.uid === uid) return { top: i, inner: null };
    if (isRepeat(c)) {
      const j = c.body.findIndex((b) => b.uid === uid);
      if (j >= 0) return { top: i, inner: j };
    }
  }
  return null;
}

/** The card with this uid in scene `si`, or null. */
export function cardAt(movie, si, uid) {
  const cards = sceneCards(movie, si);
  const loc = cards ? locateCard(cards, uid) : null;
  if (!loc) return null;
  return loc.inner == null ? cards[loc.top] : cards[loc.top].body[loc.inner];
}

function sceneCards(movie, si) {
  const sc = movie && Array.isArray(movie.scenes) ? movie.scenes[si] : null;
  return sc ? sc.cards : null;
}

/** Run `edit` on the strip; if the result breaks a limit, undo it and report 'full'. */
function guarded(movie, cards, edit) {
  const top = cards.slice();
  const bodies = new Map(cards.filter(isRepeat).map((c) => [c, c.body.slice()]));
  const res = edit();
  if (!res || res.action === 'none' || res.action === 'full') return res;
  const over = overLimit(cards);
  if (over) {
    cards.splice(0, cards.length, ...top);
    for (const [c, body] of bodies) c.body.splice(0, c.body.length, ...body);
    return { action: 'full', reason: over, item: res.item };
  }
  touch(movie);
  return res;
}

function touch(movie, now = Date.now()) { movie.updated = now; }

/** Give a fresh card its defaults from the movie (who, walk spot). */
function fillDefaults(movie, card) {
  if (WHO_KINDS.includes(card.kind) && !movie.cast.some((c) => c.id === card.who)) card.who = movie.cast[0] ? movie.cast[0].id : null;
  if (card.kind === 'walk') {
    const s = startSpot(movie, card.who) || { x: 300, size: 0.6 };
    // no spot yet: somewhere visible, across the stage from where it starts
    const p = card.x == null || card.y == null ? clampSpot(s.x <= 300 ? s.x + 220 : s.x - 220, STAGE.y, s.size) : clampSpot(card.x, card.y, s.size);
    card.x = p.x;
    card.y = p.y;
  }
  return card;
}

/**
 * Add a card to scene `si`.
 *   card:   a card from makeCard() (or a kind string)
 *   target: undefined = a TAP: append it; a non-repeat card goes inside a trailing repeat that has
 *           room (like Robot Puzzles tapAdd)
 *           { type: 'top', index } insert in the strip; { type: 'inner', blockUid, index } into a repeat
 * Returns { action: 'add', item, block? } | { action: 'full', reason, item } | { action: 'none' }.
 */
export function addCard(movie, si, card, target) {
  const cards = sceneCards(movie, si);
  const item = typeof card === 'string' ? makeCard(card) : card;
  if (!cards || !item || !CARD_KINDS.includes(item.kind)) return { action: 'none' };
  if (!item.uid) item.uid = nextUid();
  fillDefaults(movie, item);
  if (target) return guarded(movie, cards, () => drop(cards, null, item, target));
  const last = cards[cards.length - 1];
  if (!isRepeat(item) && isRepeat(last) && last.body.length < LIMITS.repeatBody) {
    const inside = guarded(movie, cards, () => { last.body.push(item); return { action: 'add', item, block: last }; });
    if (inside.action === 'add') return inside;
    // that loop would run too many actions: the card goes after it instead (if that fits)
  }
  return guarded(movie, cards, () => { cards.push(item); return { action: 'add', item }; });
}

/**
 * Move a card of scene `si` (drag): target { type: 'top', index } | { type: 'inner', blockUid, index }
 * | { type: 'out' } (dropped outside the strip = removed). Same rules as Robot Puzzles applyDrop:
 * repeats never nest, a full repeat swaps the card in that slot out.
 * Returns { action: 'move' | 'remove' | 'full' | 'none', item, replaced? }.
 */
export function moveCard(movie, si, uid, target) {
  const cards = sceneCards(movie, si);
  const loc = cards ? locateCard(cards, uid) : null;
  if (!loc) return { action: 'none' };
  const item = loc.inner == null ? cards[loc.top] : cards[loc.top].body[loc.inner];
  return guarded(movie, cards, () => drop(cards, loc, item, target));
}

/** Remove a card (a repeat goes with the cards inside it). Returns { action: 'remove', item } | { action: 'none' }. */
export function removeCard(movie, si, uid) {
  return moveCard(movie, si, uid, { type: 'out' });
}

/** Empty scene `si`'s strip. */
export function clearCards(movie, si) {
  const cards = sceneCards(movie, si);
  if (!cards || !cards.length) return { action: 'none' };
  cards.length = 0;
  touch(movie);
  return { action: 'clear' };
}

function removeAt(cards, loc) {
  if (loc.inner == null) return cards.splice(loc.top, 1)[0];
  return cards[loc.top].body.splice(loc.inner, 1)[0];
}

function drop(cards, loc, item, target) {
  if (!target || target.type === 'out') {
    if (!loc) return { action: 'none', item };
    removeAt(cards, loc);
    return { action: 'remove', item };
  }
  if (target.type === 'inner') {
    const bi = cards.findIndex((x) => x.uid === target.blockUid);
    const block = cards[bi];
    if (!isRepeat(block) || block === item) return { action: 'none', item };
    if (isRepeat(item)) return drop(cards, loc, item, { type: 'top', index: bi }); // never nest
    const body = block.body;
    let idx = Math.max(0, Math.min(LIMITS.repeatBody - 1, target.index | 0));
    if (loc && loc.inner != null && cards[loc.top] === block) {
      if (idx >= body.length) idx = body.length - 1;
      if (idx === loc.inner) return { action: 'none', item };
      body.splice(loc.inner, 1);
      body.splice(idx, 0, item);
      return { action: 'move', item };
    }
    if (body.length < LIMITS.repeatBody) {
      if (loc) removeAt(cards, loc);
      body.splice(Math.min(idx, body.length), 0, item);
      return { action: loc ? 'move' : 'add', item };
    }
    if (loc) removeAt(cards, loc);
    const replaced = body[idx];
    body[idx] = item;
    return { action: loc ? 'move' : 'add', item, replaced };
  }
  let index = Math.max(0, Math.min(cards.length, target.index | 0));
  if (loc && loc.inner == null) {
    const from = loc.top;
    if (index > from) index -= 1;
    if (index === from) return { action: 'none', item };
    cards.splice(from, 1);
    cards.splice(index, 0, item);
    return { action: 'move', item };
  }
  if (loc) removeAt(cards, loc);
  cards.splice(index, 0, item);
  return { action: loc ? 'move' : 'add', item };
}

/**
 * Change a card: patch { who, x, y, line, times, together }. Unknown who / times are ignored.
 * x / y (a tap on the stage, scene units) are kept on the ground and inside the scene.
 * Returns { action: 'update', item } | { action: 'full', reason } (repeat 3 would make too many actions)
 * | { action: 'none' }.
 */
export function updateCard(movie, si, uid, patch = {}) {
  const cards = sceneCards(movie, si);
  const item = cardAt(movie, si, uid);
  if (!item || !isObj(patch)) return { action: 'none' };
  const before = { ...item };
  if (WHO_KINDS.includes(item.kind) && typeof patch.who === 'string' && movie.cast.some((c) => c.id === patch.who)) item.who = patch.who;
  if (item.kind === 'walk' && (patch.x !== undefined || patch.y !== undefined)) {
    const s = startSpot(movie, item.who) || { size: 0.6 };
    const p = clampSpot(patch.x ?? item.x, patch.y ?? item.y, s.size);
    item.x = p.x;
    item.y = p.y;
  }
  if (item.kind === 'say' && typeof patch.line === 'string') item.line = patch.line;
  if (item.kind === 'repeat' && REPEAT_TIMES.includes(patch.times)) item.times = patch.times;
  if (item.kind !== 'repeat' && typeof patch.together === 'boolean') item.together = patch.together;
  const over = overLimit(cards);
  if (over) { Object.assign(item, before); return { action: 'full', reason: over, item }; }
  touch(movie);
  return { action: 'update', item };
}

// ---- cast and scenes ---------------------------------------------------------------------------

/**
 * A new movie. opts: background (id), cast ([{ animal, accessory }] or animal ids, 1-3),
 * id, now, random. A new movie is never empty: the first animal already has a jump card, so
 * Play does something right away (one-card movies are fine).
 */
export function newMovie({ background, cast = [], id, now = Date.now(), random = Math.random } = {}) {
  const list = (Array.isArray(cast) ? cast : [cast]).slice(0, LIMITS.cast).map((c, i) => ({
    id: CAST_IDS[i],
    animal: typeof c === 'string' ? c : isObj(c) ? c.animal : null,
    accessory: isObj(c) && typeof c.accessory === 'string' ? c.accessory : null,
  })).filter((c) => typeof c.animal === 'string');
  const movie = {
    v: MOVIE_VERSION, id: isMovieId(id) ? id : newMovieId(now, random), created: now, updated: now,
    cast: list, scenes: [],
  };
  movie.scenes.push(newScene(movie, background));
  return movie;
}

function newScene(movie, background) {
  const cards = movie.cast.length ? [makeCard('jump', { who: movie.cast[0].id })] : [];
  return { background: typeof background === 'string' ? background : null, cards };
}

/** Add a scene (a new place, the same cast) after the last one. Returns { action: 'add', index } | { action: 'full', reason: 'scenes' }. */
export function addScene(movie, background) {
  if (movie.scenes.length >= LIMITS.scenes) return { action: 'full', reason: 'scenes' };
  movie.scenes.push(newScene(movie, background));
  touch(movie);
  return { action: 'add', index: movie.scenes.length - 1 };
}

/** Remove scene `si` (a movie keeps at least one). */
export function removeScene(movie, si) {
  if (movie.scenes.length <= 1 || !movie.scenes[si]) return { action: 'none' };
  movie.scenes.splice(si, 1);
  touch(movie);
  return { action: 'remove' };
}

export function setBackground(movie, si, background) {
  if (!movie.scenes[si] || typeof background !== 'string') return { action: 'none' };
  movie.scenes[si].background = background;
  touch(movie);
  return { action: 'update' };
}

/** Add an animal (up to 3). Returns { action: 'add', id } | { action: 'full', reason: 'cast' }. */
export function addCast(movie, animal, accessory = null) {
  if (typeof animal !== 'string') return { action: 'none' };
  if (movie.cast.length >= LIMITS.cast) return { action: 'full', reason: 'cast' };
  const id = CAST_IDS.find((k) => !movie.cast.some((c) => c.id === k));
  movie.cast.push({ id, animal, accessory: typeof accessory === 'string' ? accessory : null });
  touch(movie);
  return { action: 'add', id };
}

/** Change an animal's animal and / or accessory (null = nothing to wear). */
export function updateCast(movie, id, { animal, accessory } = {}) {
  const c = movie.cast.find((x) => x.id === id);
  if (!c) return { action: 'none' };
  if (typeof animal === 'string') c.animal = animal;
  if (accessory === null || typeof accessory === 'string') c.accessory = accessory;
  touch(movie);
  return { action: 'update' };
}

/** Remove an animal and every card it does, in every scene (a movie keeps at least one animal). */
export function removeCast(movie, id) {
  if (movie.cast.length <= 1 || !movie.cast.some((c) => c.id === id)) return { action: 'none', removed: 0 };
  movie.cast = movie.cast.filter((c) => c.id !== id);
  let removed = 0;
  for (const sc of movie.scenes) {
    const keep = (c) => { const ok = !(WHO_KINDS.includes(c.kind) && c.who === id); if (!ok) removed++; return ok; };
    sc.cards = sc.cards.filter(keep);
    for (const c of sc.cards) if (isRepeat(c)) c.body = c.body.filter(keep);
  }
  // fewer animals stand bigger: keep every walk spot inside the scene for the new size
  const size = stageSpots(movie.cast.length)[0].size;
  for (const sc of movie.scenes) {
    for (const c of sc.cards.flatMap((x) => (isRepeat(x) ? x.body : [x]))) if (c.kind === 'walk') Object.assign(c, clampSpot(c.x, c.y, size));
  }
  touch(movie);
  return { action: 'remove', removed };
}
