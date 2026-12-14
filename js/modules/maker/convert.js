// Story Maker - from the child's movie (model.js) to a plain story/1 story and back, plus the map
// from a running step back to the card to light up. PURE, no DOM.
//
// toStory(movie, catalog) -> { doc, story, map, notes }
//   doc    a complete story/1 file { schema: 'story/1', stories: [story] }: what the Story Movie
//          player and tools/validate-story.mjs read. It holds nothing editor-only (the editor data
//          is kept beside it by save.js), so it passes the same schema and rules as shipped stories.
//   story  doc.stories[0]: one scene per movie scene, the cast standing at stageSpots(), the scene's
//          opener as narration, the strip unrolled into timeline actions (walk = move-to, jump,
//          wave, say = the line's text, wait = 1 s; a repeat card = its inner cards `times` times;
//          `together` = "with": "previous").
//   map    map[scene][action index] = { uid, top, inner, iteration, times, repeatUid }: the card that
//          made each timeline action (the runner's step src is { scene, action }).
//   notes  [{ scene, uid, why }] cards that play nothing or lost their `together`, so the UI can show
//          it gently (never an error): why = 'no-who' | 'no-line' | 'empty-repeat' | 'over-limit'
//          | 'together-first' (nothing before it) | 'together-two-lines' (two say at once)
//          | 'together-two-walks' (one animal cannot walk two ways at once)
// fromStory(story, catalog) -> movie   any story/1 story back into cards (repeats come back unrolled)
// previewProgram(movie, catalog, { scene, narration }) -> { program, story, map, notes }  for the runner
// cardsForBeat(map, beat) / cardForSrc(map, src)   the runner's 'beat' event -> cards to light up
import { compileStory, estimateMs } from '../story/timeline.js';
import { validateStories, STORY_FORMAT } from '../story/rules.js';
import { prepareLines } from './lines.js';
import {
  LIMITS, MOVIE_VERSION, CAST_IDS, WHO_KINDS, WAIT_SECONDS,
  expandCards, stageSpots, clampSpot, makeCard, overLimit, isRepeat, newMovieId, isMovieId,
} from './model.js';

/** The story's title (for grown-ups and screen readers only). */
export const MOVIE_TITLE = 'My movie';
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);

/** Ids from a list of ids, a list of parts ({ id }) or a coloring-parts file ({ items }). */
function idList(v) {
  const list = isObj(v) && Array.isArray(v.items) ? v.items : arr(v);
  const out = [];
  for (const x of list) {
    const id = typeof x === 'string' ? x : isObj(x) && typeof x.id === 'string' ? x.id : null;
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * What a movie may use. animals / accessories / backgrounds: ids, parts or coloring-parts files
 * (e.g. coloring/parts.js loadParts() lists); lines: a maker-lines/1 file or prepareLines()'s result.
 * @returns {{ animals: string[], accessories: string[], backgrounds: string[], lines: Map, movie: string, openers: string[] }}
 */
export function makeCatalog({ animals, accessories, backgrounds, lines } = {}) {
  const L = isObj(lines) && lines.lines instanceof Map ? lines : prepareLines(lines);
  return {
    animals: idList(animals), accessories: idList(accessories), backgrounds: idList(backgrounds),
    lines: L.lines, movie: L.movie, openers: L.openers,
  };
}

/** The id sets validateStories() needs. */
export function storyIdsOf(catalog) {
  return { animals: new Set(catalog.animals), accessories: new Set(catalog.accessories), backgrounds: new Set(catalog.backgrounds), props: new Set() };
}

/** validateStories() on a story/1 file, with the catalog's ids. */
export function checkStoryDoc(doc, catalog) {
  return validateStories(doc, storyIdsOf(catalog));
}

/** The story/1 version of a movie (see the header). Never throws on a sanitized movie. */
export function toStory(movie, catalog) {
  const notes = [];
  const map = [];
  const note = (scene, uid, why) => { if (!notes.some((n) => n.scene === scene && n.uid === uid && n.why === why)) notes.push({ scene, uid, why }); };
  const cast = arr(movie && movie.cast).filter((c) => isObj(c) && catalog.animals.includes(c.animal)).slice(0, LIMITS.cast);
  const spots = stageSpots(cast.length);
  const characters = cast.map((c, i) => {
    const ch = { id: c.id, animal: c.animal };
    if (typeof c.accessory === 'string' && catalog.accessories.includes(c.accessory)) ch.accessory = c.accessory;
    return { ...ch, x: spots[i].x, y: spots[i].y, size: spots[i].size, facing: spots[i].facing };
  });
  const who = new Map(characters.map((c) => [c.id, c]));
  const scenes = [];
  arr(movie && movie.scenes).slice(0, LIMITS.scenes).forEach((sc) => {
    if (!isObj(sc) || !catalog.backgrounds.includes(sc.background)) return;
    const si = scenes.length;
    const timeline = [];
    const smap = [];
    let says = 0; // say actions in the current "with" group
    let walkers = new Set(); // who walks in the current "with" group
    for (const c of arr(sc.cards)) if (isRepeat(c) && !c.body.length) note(si, c.uid, 'empty-repeat');
    for (const it of expandCards(arr(sc.cards))) {
      const c = it.card;
      if (WHO_KINDS.includes(c.kind) && !who.has(c.who)) { note(si, c.uid, 'no-who'); continue; }
      let a;
      if (c.kind === 'walk') {
        const p = clampSpot(c.x, c.y, who.get(c.who).size);
        a = { action: 'move-to', who: c.who, x: p.x, y: p.y };
      } else if (c.kind === 'jump') a = { action: 'jump', who: c.who };
      else if (c.kind === 'wave') a = { action: 'wave', who: c.who };
      else if (c.kind === 'wait') a = { action: 'wait', seconds: WAIT_SECONDS };
      else if (c.kind === 'say') {
        const line = catalog.lines.get(c.line);
        if (!line) { note(si, c.uid, 'no-line'); continue; }
        a = { action: 'say', who: c.who, text: line.text };
      } else continue;
      if (timeline.length >= LIMITS.actions) { note(si, c.uid, 'over-limit'); continue; }
      // together: on the first inner card of a repeat only the first time round
      let together = c.together === true && !(it.inner === 0 && it.iteration > 1);
      if (together && !timeline.length) { together = false; note(si, c.uid, 'together-first'); }
      if (together && a.action === 'say' && says) { together = false; note(si, c.uid, 'together-two-lines'); }
      if (together && a.action === 'move-to' && walkers.has(c.who)) { together = false; note(si, c.uid, 'together-two-walks'); }
      if (together) a.with = 'previous';
      else { says = 0; walkers = new Set(); }
      if (a.action === 'say') says++;
      if (a.action === 'move-to') walkers.add(c.who);
      timeline.push(a);
      smap.push({ uid: c.uid, top: it.top, inner: it.inner, iteration: it.iteration, times: it.times, repeatUid: it.repeat ? it.repeat.uid : null });
    }
    scenes.push({
      background: sc.background,
      characters: characters.map((c) => ({ ...c })),
      narration: [catalog.openers[Math.min(si, catalog.openers.length - 1)]],
      timeline,
    });
    map.push(smap);
  });
  const story = { id: isMovieId(movie && movie.id) ? movie.id : newMovieId(), title: MOVIE_TITLE, say: catalog.movie, scenes };
  return { doc: { schema: STORY_FORMAT, stories: [story] }, story, map, notes };
}

/**
 * Any story/1 story back into an editable movie: its first 3 characters (by id, across scenes) become
 * the cast, its first 3 scenes with a known background the scenes, and every action the strip can
 * show becomes one card (enter, appear, disappear and props are left out; a say line that is not in
 * the menu is left out). Repeats come back unrolled. Returns null when no animal or no scene is left.
 */
export function fromStory(story, catalog, { now = Date.now(), random = Math.random } = {}) {
  if (!isObj(story)) return null;
  const byText = new Map([...catalog.lines.values()].map((l) => [l.text, l.id]));
  const idMap = new Map(); // story character id -> cast id
  const cast = [];
  const makerIds = new Set(arr(story.scenes).flatMap((sc) => arr(isObj(sc) ? sc.characters : null)).map((c) => isObj(c) && c.id).filter((k) => CAST_IDS.includes(k)));
  for (const sc of arr(story.scenes)) {
    for (const ch of arr(isObj(sc) ? sc.characters : null)) {
      if (!isObj(ch) || typeof ch.id !== 'string' || idMap.has(ch.id) || cast.length >= LIMITS.cast) continue;
      if (!catalog.animals.includes(ch.animal)) continue;
      // a maker id (a1..a3) is kept, so a saved movie comes back with the same ids; others are numbered
      const free = (k) => !cast.some((c) => c.id === k);
      const id = CAST_IDS.includes(ch.id) && free(ch.id) ? ch.id : CAST_IDS.find((k) => free(k) && !makerIds.has(k)) || CAST_IDS.find(free);
      idMap.set(ch.id, id);
      cast.push({ id, animal: ch.animal, accessory: typeof ch.accessory === 'string' && catalog.accessories.includes(ch.accessory) ? ch.accessory : null });
    }
  }
  if (!cast.length) return null;
  const size = stageSpots(cast.length)[0].size;
  const scenes = [];
  for (const sc of arr(story.scenes)) {
    if (scenes.length >= LIMITS.scenes) break;
    if (!isObj(sc) || !catalog.backgrounds.includes(sc.background)) continue;
    const feetY = new Map(arr(sc.characters).filter(isObj).map((c) => [c.id, c.y]));
    const cards = [];
    for (const a of arr(sc.timeline)) {
      if (!isObj(a)) continue;
      const w = idMap.get(a.who);
      let card = null;
      if (a.action === 'move-to' && w) card = makeCard('walk', { who: w, ...clampSpot(a.x, typeof a.y === 'number' ? a.y : feetY.get(a.who), size) });
      else if ((a.action === 'jump' || a.action === 'wave') && w) card = makeCard(a.action, { who: w });
      else if (a.action === 'say' && w && byText.has(typeof a.text === 'string' ? a.text.trim() : '')) card = makeCard('say', { who: w, line: byText.get(a.text.trim()) });
      else if (a.action === 'wait') card = makeCard('wait');
      if (!card) continue;
      card.together = a.with === 'previous';
      cards.push(card);
      if (overLimit(cards)) { cards.pop(); break; }
    }
    scenes.push({ background: sc.background, cards });
  }
  if (!scenes.length) return null;
  return { v: MOVIE_VERSION, id: isMovieId(story.id) ? story.id : newMovieId(now, random), created: now, updated: now, cast, scenes };
}

/**
 * A runner program for the editor or the finished movie.
 *   scene      null = the whole movie; a scene index = only that scene (its steps' src.scene stay
 *              the real index, so cardsForBeat works the same)
 *   narration  false = leave the scene openers out (the editor's Play starts the cards at once)
 * Returns { program, story, map, notes } (program for createRunner({ program })).
 */
export function previewProgram(movie, catalog, { scene = null, narration = true } = {}) {
  const built = toStory(movie, catalog);
  let story = built.story;
  if (scene != null) story = { ...story, scenes: story.scenes[scene] ? [story.scenes[scene]] : [] };
  const program = compileStory(story);
  if (scene != null) {
    for (const b of program.beats) for (const s of b.steps) if (s.src) s.src = { ...s.src, scene };
  }
  if (!narration) {
    program.beats = program.beats.filter((b) => !b.steps.every((s) => s.kind === 'narrate'));
    for (const s of program.scenes) s.start = program.beats.findIndex((b) => b.scene === s.index);
  }
  return { program, story: built.story, map: built.map, notes: built.notes };
}

/** The card behind one runner step src ({ scene, action }), or null (narration, intro, scene steps). */
export function cardForSrc(map, src) {
  if (!src || src.action == null) return null;
  const e = map[src.scene] && map[src.scene][src.action];
  return e ? { scene: src.scene, ...e } : null;
}

/** Every card a runner beat ({ steps }) is playing: [{ scene, uid, top, inner, iteration, times, repeatUid }]. */
export function cardsForBeat(map, beat) {
  const out = [];
  for (const s of arr(beat && beat.steps)) {
    const e = cardForSrc(map, s.src);
    if (e) out.push(e);
  }
  return out;
}

/** About how long the movie plays (seconds, every line at its voice-off length). */
export function movieSeconds(movie, catalog) {
  return Math.round(estimateMs(compileStory(toStory(movie, catalog).story)).total / 1000);
}
