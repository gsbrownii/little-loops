#!/usr/bin/env node
// Story Maker model tests (node, zero deps): the say-line file and its checks, the movie model
// (cards, repeat cards, together, cast, scenes, limits), the story/1 conversion and back, the map
// from a running step to its card (also through the real Story Movie runner with a fake clock),
// saving and loading (repair of corrupted saves), and that EVERY document the model produces passes
// the story/1 JSON Schema and the story validator (js/modules/story/rules.js validateStories).
// Usage: node tools/test-maker.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSchema } from './validate.mjs';
import { validateStoryFile } from './validate-story.mjs';
import { validateMakerLines } from './validate-maker.mjs';
import { expand as robotExpand } from '../js/modules/robot/logic.js';
import { compileStory, createRunner } from '../js/modules/story/timeline.js';
import { validateStories } from '../js/modules/story/rules.js';
import { checkLines, prepareLines, linesToRecord, textProblems, FALLBACK } from '../js/modules/maker/lines.js';
import {
  LIMITS, STAGE, newMovie, makeCard, addCard, moveCard, removeCard, updateCard, clearCards, cardAt,
  cardCount, actionCount, expandCards, overLimit, addScene, removeScene, setBackground, addCast, updateCast,
  removeCast, clampSpot, stageSpots, locateCard, isMovieId,
} from '../js/modules/maker/model.js';
import {
  makeCatalog, toStory, fromStory, previewProgram, cardForSrc, cardsForBeat, checkStoryDoc, movieSeconds,
} from '../js/modules/maker/convert.js';
import {
  SAVE_KEY, serializeMovie, repairRecord, loadMovies, saveMovies, upsertMovie, deleteMovie, readMovies, writeMovies, mergeMovie,
} from '../js/modules/maker/save.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJSON = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const LINES = readJSON('data/maker/lines.json');
const STORY_SCHEMA = readJSON('schemas/story.schema.json');
const LINES_SCHEMA = readJSON('schemas/maker-lines.schema.json');
const STORIES = readJSON('data/stories/stories.json');
const CAT = makeCatalog({
  animals: readJSON('data/coloring/animals.json'),
  accessories: readJSON('data/coloring/accessories.json'),
  backgrounds: readJSON('data/coloring/backgrounds.json'),
  lines: LINES,
});

let failed = 0;
let passed = 0;
function check(name, ok, detail = '') {
  if (ok) passed++;
  else { failed++; console.log(`FAIL ${name}${detail ? ` - ${detail}` : ''}`); }
}
const clone = (v) => JSON.parse(JSON.stringify(v));
/** A movie without the per-load card uids (for comparing). */
const noUids = (m) => JSON.parse(JSON.stringify(m, (k, v) => (k === 'uid' ? undefined : v)));
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}
const pick = (r, list) => list[Math.floor(r() * list.length)];

/** Allowed warnings for a child's movie: it is short and has 1-3 scenes by design. */
const KID_WARNING = /scene\(s\); aim for|runs about \d+ s; aim for/;
function docProblems(doc) {
  const out = [];
  for (const p of checkSchema(STORY_SCHEMA, doc)) out.push(`schema ${p}`);
  const r = checkStoryDoc(doc, CAT);
  out.push(...r.errors.map((e) => `rules ${e}`));
  out.push(...r.warnings.filter((w) => !KID_WARNING.test(w)).map((w) => `warning ${w}`));
  const r2 = validateStoryFile(doc, { root: ROOT }); // the exact tools/validate.mjs entry point
  out.push(...r2.errors.map((e) => `validate.mjs ${e}`));
  return out;
}
let docsChecked = 0;
function expectValid(name, movie) {
  const built = toStory(movie, CAT);
  const probs = docProblems(built.doc);
  docsChecked++;
  check(`${name}: document passes schema + story validator`, !probs.length, probs.slice(0, 3).join(' | '));
  return built;
}

// ---- 1. the say lines --------------------------------------------------------------------------
{
  const r = checkLines(LINES);
  check('lines: shipped file has no errors', !r.errors.length, r.errors.join('; '));
  check('lines: shipped file has no warnings', !r.warnings.length, r.warnings.join('; '));
  check('lines: about 30 lines', r.rows.length >= 24 && r.rows.length <= 36, `${r.rows.length}`);
  check('lines: shipped file conforms to its JSON Schema', !checkSchema(LINES_SCHEMA, LINES).length, checkSchema(LINES_SCHEMA, LINES).join('; '));
  check('lines: validate-maker.mjs uses the same rules', JSON.stringify(validateMakerLines(LINES)) === JSON.stringify(r));
  check('lines: 3 openers', LINES.openers.length === 3);
  check('lines: every text <= 8 words', LINES.lines.every((l) => l.text.split(/\s+/).length <= 8));
  check('lines: linesToRecord has movie + openers + every line', linesToRecord(LINES).length === 1 + 3 + LINES.lines.length);
  check('lines: fallback texts are the shipped ones', FALLBACK.movie === LINES.movie && FALLBACK.opener === LINES.openers[0]);
  const bad = clone(LINES);
  bad.lines.push({ id: 'hello', text: 'Another hello!', icon: 'wave' }); // duplicate id
  bad.lines.push({ id: 'long-one', text: 'This line has far too many words for a small child to pick.', icon: 'star' });
  bad.lines.push({ id: 'emoji', text: 'Hi \u{1F600}!', icon: 'smile' });
  bad.lines.push({ id: 'scold', text: 'That is wrong!', icon: 'star' });
  bad.lines.push({ id: 'icon', text: 'A new line!', icon: 'rocket' });
  bad.lines.push({ id: 'Caps', text: 'Caps id!', icon: 'star' });
  bad.lines.push({ id: 'markup', text: 'Hi <b>there</b>!', icon: 'star' });
  bad.lines.push({ id: 'no-end', text: 'No end mark', icon: 'star' });
  bad.lines.push({ id: 'dup-text', text: 'Hello, friend!', icon: 'wave' });
  bad.openers = ['Once upon a time!', 'Once upon a time!'];
  const rb = checkLines(bad);
  for (const [label, rx] of [['duplicate id', /"hello".*duplicate id/], ['too many words', /long-one.*words/], ['emoji', /emoji.*emoji/], ['scold', /scold.*scolding/],
    ['icon', /"icon".*icon must be/], ['id pattern', /"Caps".*id must be/], ['markup', /markup.*< > \{ \}/], ['end mark', /no-end.*should end/], ['same text', /dup-text.*same text/],
    ['3 openers', /exactly 3/], ['openers differ', /all different/]]) {
    check(`lines: bad file reports ${label}`, rb.errors.some((e) => rx.test(e)), rb.errors.join(' | '));
  }
  check('lines: bad lines are left out of rows', rb.rows.length === LINES.lines.length);
  const warned = [];
  const warn = console.warn;
  console.warn = (...a) => warned.push(a.join(' ')); // prepareLines reports a broken file on the console
  const p = prepareLines(bad);
  const none = prepareLines(null);
  console.warn = warn;
  check('lines: a broken file is reported on the console', warned.length === 2 && warned[0].startsWith('[maker]'));
  check('lines: prepareLines keeps the good lines', p.lines.size === LINES.lines.length && p.lines.get('hello').text === 'Hello, friend!');
  check('lines: prepareLines fills the missing opener', p.openers.length === 3 && p.openers[2] === 'Once upon a time!');
  check('lines: a missing file still gives a movie line and openers', none.lines.size === 0 && none.movie === FALLBACK.movie && none.openers.every((o) => o === FALLBACK.opener));
  check('lines: textProblems accepts a good line', !textProblems('Hello, friend!').length);
  check('lines: a wrong schema id is an error', checkLines({ ...LINES, schema: 'maker-line/1' }).errors.length > 0);
}

// ---- 2. a new movie -------------------------------------------------------------------------------
{
  const m = newMovie({ background: 'meadow', cast: ['cat'], now: 1000, random: () => 0.5 });
  check('new: valid id', isMovieId(m.id) && m.id.startsWith('m-'), m.id);
  check('new: one scene, one animal, one jump card', m.scenes.length === 1 && m.cast.length === 1 && m.scenes[0].cards.length === 1 && m.scenes[0].cards[0].kind === 'jump' && m.scenes[0].cards[0].who === 'a1');
  const built = expectValid('new movie', m);
  check('new: one jump action',built.story.scenes[0].timeline.length === 1 && built.story.scenes[0].timeline[0].action === 'jump');
  check('new: the animal stands on stage (no enter)', built.story.scenes[0].characters.length === 1 && built.story.scenes[0].timeline.every((a) => a.action !== 'enter'));
  check('new: opener is the narration', built.story.scenes[0].narration[0] === LINES.openers[0]);
  check('new: story say is the movie line', built.story.say === LINES.movie);
  const pv = previewProgram(m, CAT, { scene: 0, narration: false });
  check('new: editor Play starts with the card at once (scene beat, then the jump)', pv.program.beats.length === 2 && pv.program.beats[1].steps[0].kind === 'jump', JSON.stringify(pv.program.beats.map((b) => b.steps.map((s) => s.kind))));
  check('new: the jump maps to its card', cardForSrc(pv.map, pv.program.beats[1].steps[0].src).uid === m.scenes[0].cards[0].uid);
  const full = previewProgram(m, CAT);
  check('new: Watch it has the opener before the jump', full.program.beats[1].steps[0].kind === 'narrate' && full.program.beats[2].steps[0].kind === 'jump');
  check('new: a movie of three animals with accessories', expectValid('3 cast', newMovie({ background: 'space', cast: [{ animal: 'dog', accessory: 'crown' }, 'bunny', { animal: 'penguin', accessory: 'balloon' }] })).story.scenes[0].characters.length === 3);
  check('new: stage spots fit inside the scene for 1-3', [1, 2, 3].every((n) => stageSpots(n).every((s) => s.x - 150 * s.size >= 0 && s.x + 150 * s.size <= 600 && s.y - 300 * s.size >= 0)));
  check('new: movieSeconds is small for one card', movieSeconds(m, CAT) > 0 && movieSeconds(m, CAT) < 10);
}

// ---- 3. cards and the strip ------------------------------------------------------------------------
{
  const m = newMovie({ background: 'beach', cast: ['cat', 'dog'] });
  clearCards(m, 0);
  const walk = makeCard('walk', { who: 'a2' });
  check('cards: add by tap', addCard(m, 0, walk).action === 'add');
  check('cards: a walk without a spot gets one on the ground, away from its start', walk.x !== stageSpots(2)[1].x && walk.y === STAGE.y, `${walk.x},${walk.y}`);
  check('cards: kind string works', addCard(m, 0, 'wave').action === 'add' && m.scenes[0].cards[1].who === 'a1');
  check('cards: unknown kind does nothing', addCard(m, 0, 'fly').action === 'none');
  const rep = makeCard('repeat', { times: 3 });
  addCard(m, 0, rep);
  const j = makeCard('jump', { who: 'a1' });
  const r1 = addCard(m, 0, j);
  check('cards: a tapped card goes inside a trailing repeat (robot tapAdd)', r1.block === rep && rep.body[0] === j);
  check('cards: a repeat never goes inside a repeat', addCard(m, 0, makeCard('repeat')).block === undefined && m.scenes[0].cards.length === 4);
  check('cards: counts', cardCount(m.scenes[0].cards) === 5 && actionCount(m.scenes[0].cards) === 2 + 3, `${cardCount(m.scenes[0].cards)} ${actionCount(m.scenes[0].cards)}`);
  // drag: into a repeat, reorder, out
  const say = makeCard('say', { who: 'a2', line: 'hello' });
  check('cards: drop into a repeat slot', addCard(m, 0, say, { type: 'inner', blockUid: rep.uid, index: 0 }).action === 'add' && rep.body[0] === say && rep.body[1] === j);
  check('cards: move within the repeat', moveCard(m, 0, say.uid, { type: 'inner', blockUid: rep.uid, index: 1 }).action === 'move' && rep.body[1] === say);
  check('cards: move out of the repeat to the top', moveCard(m, 0, say.uid, { type: 'top', index: 0 }).action === 'move' && m.scenes[0].cards[0] === say && !rep.body.includes(say));
  check('cards: reorder at the top', moveCard(m, 0, say.uid, { type: 'top', index: 2 }).action === 'move' && m.scenes[0].cards[1] === say);
  check('cards: a repeat dropped into a repeat lands beside it', moveCard(m, 0, m.scenes[0].cards[4].uid, { type: 'inner', blockUid: rep.uid, index: 0 }).action === 'move' && !rep.body.some((c) => c.kind === 'repeat'));
  check('cards: drag out removes', removeCard(m, 0, say.uid).action === 'remove' && !locateCard(m.scenes[0].cards, say.uid));
  check('cards: cardAt finds an inner card', cardAt(m, 0, j.uid) === j);
  // update
  check('cards: change who', updateCard(m, 0, walk.uid, { who: 'a1' }).action === 'update' && walk.who === 'a1');
  check('cards: unknown who ignored', updateCard(m, 0, walk.uid, { who: 'zz' }) && walk.who === 'a1');
  updateCard(m, 0, walk.uid, { x: -50, y: 20 });
  const size = stageSpots(2)[0].size;
  check('cards: a stage tap far outside is kept inside the scene and on the ground', walk.x - 150 * size >= 0 && walk.y >= STAGE.ground[0] && walk.y - 300 * size >= 0, `${walk.x},${walk.y}`);
  updateCard(m, 0, walk.uid, { x: 999, y: 999 });
  check('cards: and on the right edge', walk.x + 150 * size <= 600 && walk.y <= STAGE.ground[1], `${walk.x},${walk.y}`);
  check('cards: repeat times 2', updateCard(m, 0, rep.uid, { times: 2 }).action === 'update' && rep.times === 2);
  check('cards: repeat times 5 ignored', updateCard(m, 0, rep.uid, { times: 5 }) && rep.times === 2);
  check('cards: together on', updateCard(m, 0, j.uid, { together: true }).action === 'update' && j.together === true);
  const far = makeCard('walk', { who: 'a2', x: 5000, y: -5000 });
  addCard(m, 0, far, { type: 'top', index: 0 });
  check('cards: a walk added with a spot outside is kept inside', far.x + 150 * size <= 600 && far.y >= STAGE.ground[0], `${far.x},${far.y}`);
  check('cards: clamp is idempotent',JSON.stringify(clampSpot(walk.x, walk.y, size)) === JSON.stringify({ x: walk.x, y: walk.y }));
  expectValid('cards strip', m);
}

// ---- 4. limits -----------------------------------------------------------------------------------
{
  const m = newMovie({ background: 'farm', cast: ['bear'] });
  for (let i = 1; i < LIMITS.cards; i++) addCard(m, 0, 'jump');
  check('limits: 12 cards fit', cardCount(m.scenes[0].cards) === 12);
  const r = addCard(m, 0, 'wave');
  check('limits: the 13th card is refused (full, cards)', r.action === 'full' && r.reason === 'cards' && cardCount(m.scenes[0].cards) === 12);
  expectValid('12 cards', m);
  // actions: repeat 3 x 3 cards = 9 actions + 3 = 12; one more top card would be 13 actions
  const m2 = newMovie({ background: 'farm', cast: ['bear'] });
  clearCards(m2, 0);
  const rep = makeCard('repeat', { times: 3 });
  addCard(m2, 0, rep);
  for (let i = 0; i < 3; i++) addCard(m2, 0, 'jump', { type: 'inner', blockUid: rep.uid, index: i });
  check('limits: 3 inside a repeat', rep.body.length === 3 && actionCount(m2.scenes[0].cards) === 9);
  const inner4 = addCard(m2, 0, makeCard('wave'), { type: 'inner', blockUid: rep.uid, index: 2 });
  check('limits: a 4th inner card replaces the one in that slot (robot rule)', inner4.action === 'add' && inner4.replaced && rep.body.length === 3);
  for (let i = 0; i < 3; i++) addCard(m2, 0, makeCard('wave'), { type: 'top', index: 99 });
  check('limits: 12 actions fit', actionCount(m2.scenes[0].cards) === 12);
  const r2 = addCard(m2, 0, makeCard('jump'), { type: 'top', index: 0 });
  check('limits: a 13th action is refused (full, actions)', r2.action === 'full' && r2.reason === 'actions' && actionCount(m2.scenes[0].cards) === 12);
  expectValid('12 actions', m2);
  // repeat 2 -> 3 that would go over
  const m3 = newMovie({ background: 'farm', cast: ['bear'] });
  clearCards(m3, 0);
  const rp = makeCard('repeat', { times: 2 });
  addCard(m3, 0, rp);
  for (let i = 0; i < 3; i++) addCard(m3, 0, 'jump');
  for (let i = 0; i < 5; i++) addCard(m3, 0, makeCard('wave'), { type: 'top', index: 99 });
  check('limits: setup 6 + 5 = 11 actions', actionCount(m3.scenes[0].cards) === 11);
  const r3 = updateCard(m3, 0, rp.uid, { times: 3 });
  check('limits: repeat 3 refused when it makes too many actions', r3.action === 'full' && rp.times === 2);
  // tap into a repeat that would overflow: goes after it instead
  const m4 = newMovie({ background: 'farm', cast: ['bear'] });
  clearCards(m4, 0);
  for (let i = 0; i < 4; i++) addCard(m4, 0, makeCard('wave'), { type: 'top', index: 99 });
  const rq = makeCard('repeat', { times: 3 });
  addCard(m4, 0, rq);
  addCard(m4, 0, 'jump'); addCard(m4, 0, 'jump'); // 4 + 6 = 10 actions
  const r4 = addCard(m4, 0, 'jump'); // inside: 4 + 9 = 13 -> after it: 11
  check('limits: a tapped card that overflows the loop goes after it', r4.action === 'add' && !r4.block && rq.body.length === 2 && actionCount(m4.scenes[0].cards) === 11);
  // moving a card into a repeat that would overflow
  const m5 = newMovie({ background: 'farm', cast: ['bear'] });
  clearCards(m5, 0);
  const r5 = makeCard('repeat', { times: 3 });
  addCard(m5, 0, r5); addCard(m5, 0, 'jump'); addCard(m5, 0, 'jump'); // 6 actions
  const tops = [];
  for (let i = 0; i < 6; i++) { const c = makeCard('wave'); tops.push(c); addCard(m5, 0, c, { type: 'top', index: 99 }); } // 12
  const r5b = moveCard(m5, 0, tops[0].uid, { type: 'inner', blockUid: r5.uid, index: 2 }); // 9 + 5 = 14
  check('limits: a move that would make 13+ actions is undone', r5b.action === 'full' && m5.scenes[0].cards.length === 7 && m5.scenes[0].cards[1] === tops[0] && r5.body.length === 2 && overLimit(m5.scenes[0].cards) === null);
  // scenes and cast
  const m6 = newMovie({ background: 'meadow', cast: ['cat'] });
  check('limits: add scene 2, 3', addScene(m6, 'beach').action === 'add' && addScene(m6, 'space').index === 2);
  check('limits: no 4th scene', addScene(m6, 'snowy').action === 'full' && m6.scenes.length === 3);
  check('limits: new scenes have a jump card', m6.scenes.every((s) => s.cards.length === 1));
  check('limits: add cast to 3', addCast(m6, 'dog').id === 'a2' && addCast(m6, 'bear', 'crown').id === 'a3');
  check('limits: no 4th animal', addCast(m6, 'bunny').action === 'full' && m6.cast.length === 3);
  expectValid('3 scenes 3 animals', m6);
  check('limits: remove a scene', removeScene(m6, 1).action === 'remove' && m6.scenes.length === 2 && m6.scenes[1].background === 'space');
  check('limits: set the place', setBackground(m6, 1, 'underwater').action === 'update' && m6.scenes[1].background === 'underwater');
  check('limits: change an accessory', updateCast(m6, 'a3', { accessory: null }).action === 'update' && m6.cast[2].accessory === null);
  addCard(m6, 1, makeCard('say', { who: 'a2', line: 'yay' }));
  const rep6 = makeCard('repeat');
  addCard(m6, 1, rep6); addCard(m6, 1, makeCard('wave', { who: 'a2' }));
  const removed = removeCast(m6, 'a2');
  check('limits: removing an animal removes its cards (also inside repeats)', removed.removed === 2 && m6.scenes.every((s) => expandCards(s.cards).every((e) => e.card.who !== 'a2')));
  check('limits: the last scene and the last animal stay', removeScene(newMovie({ background: 'farm', cast: ['cat'] }), 0).action === 'none' && removeCast(newMovie({ background: 'farm', cast: ['cat'] }), 'a1').action === 'none');
  check('limits: a freed cast slot is reused', addCast(m6, 'penguin').id === 'a2');
  expectValid('after cast edits', m6);
}

// ---- 5. repeat expansion = Robot Puzzles semantics -----------------------------------------------
{
  const ARROW = { walk: 'up', jump: 'down', wave: 'left', say: 'right', wait: 'up' };
  const toRobot = (cards) => cards.map((c) => (c.kind === 'repeat' ? { repeat: c.times, do: c.body.map((b) => ARROW[b.kind]) } : ARROW[c.kind]));
  const r = rng(7);
  let same = 0;
  const N = 300;
  for (let n = 0; n < N; n++) {
    const cards = [];
    const len = 1 + Math.floor(r() * 6);
    for (let i = 0; i < len; i++) {
      if (r() < 0.35) {
        const rep = makeCard('repeat', { times: pick(r, [2, 3]) });
        const k = Math.floor(r() * 4);
        for (let b = 0; b < k; b++) rep.body.push(makeCard(pick(r, ['walk', 'jump', 'wave', 'say', 'wait']), { who: 'a1', line: 'hello', x: 100, y: 560 }));
        cards.push(rep);
      } else cards.push(makeCard(pick(r, ['walk', 'jump', 'wave', 'say', 'wait']), { who: 'a1', line: 'hello', x: 100, y: 560 }));
    }
    const mine = expandCards(cards).map((e) => [ARROW[e.card.kind], e.top, e.inner, e.iteration, e.times]);
    const robot = robotExpand(toRobot(cards)).map((e) => [e.dir, e.top, e.inner, e.iteration, e.times]);
    if (JSON.stringify(mine) === JSON.stringify(robot)) same++;
  }
  check(`repeat: expandCards matches robot/logic.js expand on ${N} random strips`, same === N, `${same}/${N}`);
  const m = newMovie({ background: 'meadow', cast: ['cat'] });
  clearCards(m, 0);
  const rep = makeCard('repeat', { times: 3 });
  addCard(m, 0, rep);
  check('repeat: an empty repeat plays nothing', actionCount(m.scenes[0].cards) === 0);
  const built = toStory(m, CAT);
  check('repeat: an empty repeat is noted, not an error', built.notes.some((x) => x.why === 'empty-repeat' && x.uid === rep.uid) && !docProblems(built.doc).length);
  addCard(m, 0, 'jump'); addCard(m, 0, 'wave');
  const t = toStory(m, CAT).story.scenes[0].timeline.map((a) => a.action).join(',');
  check('repeat: repeat 3 [jump, wave] unrolls in order', t === 'jump,wave,jump,wave,jump,wave', t);
}

// ---- 6. together ("with": "previous") ------------------------------------------------------------
{
  const m = newMovie({ background: 'meadow', cast: ['cat', 'dog'] });
  clearCards(m, 0);
  const first = makeCard('jump', { who: 'a1', together: true });
  addCard(m, 0, first);
  const w2 = makeCard('wave', { who: 'a2', together: true });
  addCard(m, 0, w2);
  const s1 = makeCard('say', { who: 'a1', line: 'hello' });
  addCard(m, 0, s1);
  const s2 = makeCard('say', { who: 'a2', line: 'yay', together: true });
  addCard(m, 0, s2);
  const wk1 = makeCard('walk', { who: 'a1', x: 200, y: 560 });
  addCard(m, 0, wk1);
  const wk2 = makeCard('walk', { who: 'a1', x: 400, y: 560, together: true });
  addCard(m, 0, wk2);
  const wk3 = makeCard('walk', { who: 'a2', x: 450, y: 560, together: true });
  addCard(m, 0, wk3);
  const built = expectValid('together', m);
  const tl = built.story.scenes[0].timeline;
  const why = (uid) => built.notes.filter((n) => n.uid === uid).map((n) => n.why);
  check('together: never on the first action', !('with' in tl[0]) && why(first.uid).includes('together-first'));
  check('together: a wave with the jump', tl[1].with === 'previous');
  check('together: two lines never at once', !('with' in tl[3]) && why(s2.uid).includes('together-two-lines'));
  check('together: one animal never walks two ways at once', !('with' in tl[5]) && why(wk2.uid).includes('together-two-walks'));
  check('together: two animals walk together', tl[6].with === 'previous' && !why(wk3.uid).length);
  const prog = compileStory(built.story);
  check('together: the runner groups them the same way (no compile problems)', !prog.problems.length, prog.problems.join('; '));
  // inside a repeat: first inner card together only the first time round
  const m2 = newMovie({ background: 'meadow', cast: ['cat', 'dog'] });
  clearCards(m2, 0);
  addCard(m2, 0, makeCard('wave', { who: 'a2' }));
  const rep = makeCard('repeat', { times: 3 });
  addCard(m2, 0, rep);
  addCard(m2, 0, makeCard('jump', { who: 'a1', together: true }));
  addCard(m2, 0, makeCard('wave', { who: 'a2', together: true }));
  const tl2 = expectValid('together in a repeat', m2).story.scenes[0].timeline;
  check('together: repeat [jump~, wave~] = wave|jump~ wave~|jump wave~|jump wave~', tl2.map((a) => (a.with ? '~' : '|') + a.action).join(' ') === '|wave ~jump ~wave |jump ~wave |jump ~wave', tl2.map((a) => (a.with ? '~' : '|') + a.action).join(' '));
}

// ---- 7. step src -> card --------------------------------------------------------------------------
function fakeClock() {
  let t = 0;
  let seq = 0;
  const timers = new Map();
  const frames = new Map();
  const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
  return {
    now: () => t,
    setTimeout(fn, ms) { const id = ++seq; timers.set(id, { at: t + Math.max(0, ms), fn }); return id; },
    clearTimeout(id) { timers.delete(id); },
    frame(fn) { const id = ++seq; frames.set(id, fn); return () => frames.delete(id); },
    settle,
    async advance(ms, step = 50) {
      const end = t + ms;
      await settle();
      while (t < end) {
        let next = Math.min(end, t + step);
        for (const tm of timers.values()) next = Math.min(next, Math.max(tm.at, t));
        t = next;
        for (const [id, tm] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (tm.at <= t && timers.has(id)) { timers.delete(id); tm.fn(); }
        const fs2 = [...frames.values()];
        frames.clear();
        for (const f of fs2) f(t);
        await settle();
      }
    },
  };
}
{
  const m = newMovie({ background: 'snowy', cast: ['penguin', 'bear'] });
  addScene(m, 'farm');
  clearCards(m, 1);
  addCard(m, 1, makeCard('walk', { who: 'a2', x: 150, y: 560 }));
  const rep = makeCard('repeat', { times: 2 });
  addCard(m, 1, rep);
  const ij = makeCard('jump', { who: 'a1' });
  const iw = makeCard('wave', { who: 'a2', together: true });
  addCard(m, 1, ij); addCard(m, 1, iw);
  const sy = makeCard('say', { who: 'a1', line: 'the-end' });
  addCard(m, 1, sy, { type: 'top', index: 99 });
  const built = expectValid('step src', m);
  // every timeline action maps to a card of the right kind
  const KIND = { 'move-to': 'walk', jump: 'jump', wave: 'wave', say: 'say', wait: 'wait' };
  let ok = true;
  built.story.scenes.forEach((sc, si) => sc.timeline.forEach((a, ai) => {
    const e = cardForSrc(built.map, { scene: si, action: ai });
    const card = e && cardAt(m, si, e.uid);
    if (!card || KIND[a.action] !== card.kind) ok = false;
  }));
  check('src: every action maps to a card of its kind', ok);
  check('src: narration / intro / scene steps map to no card', cardForSrc(built.map, { scene: 0, narration: 0 }) === null && cardForSrc(built.map, { scene: 0, intro: true }) === null && cardForSrc(built.map, null) === null);
  const e2 = cardForSrc(built.map, { scene: 1, action: 3 });
  check('src: an inner card knows its repeat and time round', e2.uid === ij.uid && e2.repeatUid === rep.uid && e2.iteration === 2 && e2.times === 2 && e2.inner === 0, JSON.stringify(e2));
  // the real runner, scene 2 only, single steps
  const pv = previewProgram(m, CAT, { scene: 1, narration: false });
  check('src: a one-scene preview keeps the real scene index in src', pv.program.beats.filter((b) => b.steps[0].src).every((b) => b.steps.every((s) => s.src.scene === 1)));
  const clock = fakeClock();
  const lit = [];
  const runner = createRunner({
    program: pv.program, clock, stepMode: true,
    speaker: { say: () => Promise.resolve(false), stop() {} },
    onEvent: (e) => { if (e.type === 'beat') lit.push(cardsForBeat(pv.map, e.beat).map((x) => `${x.uid}@${x.iteration ?? '-'}`).join('+')); },
  });
  runner.play();
  for (let i = 0; i < 12 && runner.state !== 'ended'; i++) { await clock.advance(8000); runner.step(); }
  await clock.advance(8000);
  const want = ['', `${built.map[1][0].uid}@-`, `${ij.uid}@1+${iw.uid}@1`, `${ij.uid}@2+${iw.uid}@2`, `${sy.uid}@-`];
  check('src: stepping the real runner lights the cards in order (together = both)', JSON.stringify(lit) === JSON.stringify(want), `${JSON.stringify(lit)} vs ${JSON.stringify(want)}`);
  check('src: the stepped scene ends', runner.state === 'ended');
  // the whole movie with narration, played through
  const whole = previewProgram(m, CAT);
  const c2 = fakeClock();
  const lit2 = [];
  let ended = null;
  const r2 = createRunner({ program: whole.program, clock: c2, speaker: { say: () => Promise.resolve(false), stop() {} }, onEvent: (e) => { if (e.type === 'beat') lit2.push(...cardsForBeat(whole.map, e.beat).map((x) => x.uid)); if (e.type === 'end') ended = e.complete; } });
  r2.play();
  await c2.advance(60000, 100);
  check('src: the whole movie plays to its end', ended === true, String(ended));
  check('src: every card of every scene lit (repeat cards twice)', lit2.length === built.story.scenes.reduce((n, s) => n + s.timeline.length, 0));
}

// ---- 8. round trips --------------------------------------------------------------------------------
/** A random movie built only through the model's own edits. */
function randomMovie(r) {
  const animals = CAT.animals;
  const m = newMovie({ background: pick(r, CAT.backgrounds), cast: [{ animal: pick(r, animals), accessory: r() < 0.5 ? pick(r, CAT.accessories) : null }], now: 1000 + Math.floor(r() * 1e6), random: r });
  const nCast = Math.floor(r() * 3);
  for (let i = 0; i < nCast; i++) addCast(m, pick(r, animals), r() < 0.3 ? pick(r, CAT.accessories) : null);
  const nScenes = Math.floor(r() * 3);
  for (let i = 0; i < nScenes; i++) addScene(m, pick(r, CAT.backgrounds));
  const lineIds = [...CAT.lines.keys()];
  m.scenes.forEach((sc, si) => {
    const ops = Math.floor(r() * 20);
    for (let k = 0; k < ops; k++) {
      const who = pick(r, m.cast).id;
      const roll = r();
      const cards = sc.cards;
      if (roll < 0.55) {
        const kind = pick(r, ['walk', 'jump', 'wave', 'say', 'wait', 'repeat']);
        const card = makeCard(kind, { who, line: pick(r, lineIds), times: pick(r, [2, 3]), together: r() < 0.3, x: Math.floor(r() * 700) - 50, y: Math.floor(r() * 700) - 50 });
        const reps = cards.filter((c) => c.kind === 'repeat');
        const target = r() < 0.3 ? undefined : r() < 0.5 && reps.length ? { type: 'inner', blockUid: pick(r, reps).uid, index: Math.floor(r() * 3) } : { type: 'top', index: Math.floor(r() * (cards.length + 1)) };
        addCard(m, si, card, target);
      } else if (roll < 0.7 && cards.length) {
        const all = expandCards(cards).map((e) => e.card).concat(cards);
        moveCard(m, si, pick(r, all).uid, r() < 0.2 ? { type: 'out' } : { type: 'top', index: Math.floor(r() * cards.length) });
      } else if (roll < 0.9 && cards.length) {
        const all = cards.concat(...cards.filter((c) => c.kind === 'repeat').map((c) => c.body));
        updateCard(m, si, pick(r, all).uid, { who, times: pick(r, [2, 3]), together: r() < 0.5, x: Math.floor(r() * 600), y: Math.floor(r() * 600), line: pick(r, lineIds) });
      } else if (cards.length) removeCard(m, si, pick(r, cards).uid);
    }
  });
  if (r() < 0.2 && m.cast.length > 1) removeCast(m, pick(r, m.cast).id);
  return m;
}
{
  const r = rng(2026);
  const N = 250;
  let valid = 0;
  let inLimits = 0;
  let saved = 0;
  let back = 0;
  let storyTrip = 0;
  let firstBad = '';
  for (let n = 0; n < N; n++) {
    const m = randomMovie(r);
    const built = toStory(m, CAT);
    const probs = docProblems(built.doc);
    docsChecked++;
    if (!probs.length) valid++; else if (!firstBad) firstBad = probs.join(' | ');
    if (m.scenes.every((s) => cardCount(s.cards) <= LIMITS.cards && actionCount(s.cards) <= LIMITS.actions) && m.cast.length <= 3 && m.scenes.length <= 3) inLimits++;
    // save -> JSON -> load gives the same movie
    const { records, problems } = saveMovies([m], CAT);
    const stored = JSON.parse(JSON.stringify(records));
    const loaded = loadMovies(stored, CAT);
    if (!problems.length && records.length === 1) saved++;
    if (loaded.movies.length === 1 && !loaded.fixed.length && JSON.stringify(noUids(loaded.movies[0])) === JSON.stringify(noUids(m))
      && JSON.stringify(toStory(loaded.movies[0], CAT).doc) === JSON.stringify(built.doc)) back++;
    // story -> cards -> story gives the same story (repeats come back unrolled)
    const again = fromStory(built.story, CAT);
    if (again && JSON.stringify(toStory(again, CAT).story) === JSON.stringify(built.story)) storyTrip++;  }
  check(`random: all ${N} random movies give valid documents`, valid === N, `${valid}/${N} ${firstBad}`);
  check(`random: all ${N} stay within the limits`, inLimits === N, `${inLimits}/${N}`);
  check(`random: all ${N} save cleanly`, saved === N, `${saved}/${N}`);
  check(`random: all ${N} load back identical (cards, repeats, together, spots)`, back === N, `${back}/${N}`);
  check(`random: all ${N} story -> cards -> story identical`, storyTrip === N, `${storyTrip}/${N}`);
  // repeats unrolled by fromStory
  const m = newMovie({ background: 'meadow', cast: ['cat'] });
  const rep = makeCard('repeat', { times: 3 });
  addCard(m, 0, rep); addCard(m, 0, 'wave');
  const again = fromStory(toStory(m, CAT).story, CAT);
  check('trip: fromStory unrolls repeats into plain cards', again.scenes[0].cards.length === 4 && again.scenes[0].cards.every((c) => c.kind !== 'repeat'));
  // the shipped stories: what fits comes back as a valid movie
  let shipped = 0;
  for (const st of STORIES.stories) {
    const mv = fromStory(st, CAT);
    if (mv && !docProblems(toStory(mv, CAT).doc).length && mv.scenes.length <= 3 && mv.cast.length <= 3) shipped++;
    docsChecked++;
  }
  check('trip: every shipped story turns into a valid movie (props / enter dropped)', shipped === STORIES.stories.length, `${shipped}/${STORIES.stories.length}`);
  check('trip: fromStory of junk is null', fromStory(null, CAT) === null && fromStory({ scenes: [{ background: 'mars' }] }, CAT) === null);
}

// ---- 9. saving, loading and repair -------------------------------------------------------------
{
  const m = newMovie({ background: 'meadow', cast: ['cat', 'dog'], now: 5000 });
  const rep = makeCard('repeat', { times: 3 });
  addCard(m, 0, rep); addCard(m, 0, makeCard('say', { who: 'a2', line: 'yay', together: true }));
  addScene(m, 'beach');
  const { record, errors } = serializeMovie(m, CAT);
  check('save: a record has the story/1 doc and the editor data', !errors.length && record.doc.schema === 'story/1' && record.maker.scenes[0].cards[1].kind === 'repeat' && record.id === m.id);
  check('save: no uids are stored', !JSON.stringify(record).includes('"uid"'));
  check('save: the stored doc passes the validator', !docProblems(record.doc).length);
  const fresh = (patch) => Object.assign(clone(record), patch);
  const load1 = (rec) => repairRecord(rec, CAT, { now: 9000, random: rng(1) });

  check('repair: not an array -> nothing, counted as dropped', loadMovies({ x: 1 }, CAT).movies.length === 0 && loadMovies({ x: 1 }, CAT).dropped === 1);
  check('repair: null / undefined -> empty', loadMovies(null, CAT).movies.length === 0 && loadMovies(undefined, CAT).dropped === 0);
  check('repair: junk records dropped', loadMovies([1, 'x', null, [], {}], CAT).movies.length === 0);
  let r = load1(fresh({ id: 'Bad Id!' }));
  check('repair: a bad id gets a new one', r.movie && isMovieId(r.movie.id) && r.movie.id !== 'Bad Id!');
  const badCast = clone(record); badCast.maker.cast[1].animal = 'unicorn';
  r = load1(badCast);
  check('repair: an unknown animal is dropped with its cards', r.movie && r.movie.cast.length === 1 && r.movie.scenes.every((s) => expandCards(s.cards).every((e) => e.card.who !== 'a2')) && r.fixes.some((f) => /unknown animal/.test(f)));
  const badAcc = clone(record); badAcc.maker.cast[0].accessory = 'jetpack';
  r = load1(badAcc);
  check('repair: an unknown accessory is taken off', r.movie && r.movie.cast[0].accessory === null);
  const badBg = clone(record); badBg.maker.scenes[0].background = 'mars';
  r = load1(badBg);
  check('repair: a scene with an unknown place is dropped', r.movie && r.movie.scenes.length === 1 && r.movie.scenes[0].background === 'beach');
  const badLine = clone(record); badLine.maker.scenes[0].cards[1].body = [{ kind: 'say', who: 'a1', line: 'not-a-line' }, { kind: 'jump', who: 'a1' }];
  r = load1(badLine);
  check('repair: a say with a line not in the menu is dropped', r.movie && r.movie.scenes[0].cards[1].body.length === 1 && r.movie.scenes[0].cards[1].body[0].kind === 'jump');
  const nested = clone(record); nested.maker.scenes[0].cards[1].body = [{ kind: 'repeat', times: 2, body: [] }, { kind: 'wave', who: 'a2' }];
  nested.maker.scenes[0].cards[1].times = 7;
  r = load1(nested);
  check('repair: a repeat inside a repeat is dropped, a bad count fixed', r.movie && r.movie.scenes[0].cards[1].body.length === 1 && r.movie.scenes[0].cards[1].times === 2);
  const many = clone(record); many.maker.scenes[0].cards = Array.from({ length: 30 }, () => ({ kind: 'jump', who: 'a1' }));
  r = load1(many);
  check('repair: cards over the limit are dropped', r.movie && cardCount(r.movie.scenes[0].cards) === LIMITS.cards);
  const bigLoop = clone(record); bigLoop.maker.scenes[0].cards = [{ kind: 'repeat', times: 3, body: Array.from({ length: 6 }, () => ({ kind: 'jump', who: 'a1' })) }, ...Array.from({ length: 5 }, () => ({ kind: 'wave', who: 'a1' }))];
  r = load1(bigLoop);
  check('repair: a loop with too many cards is cut to 3 and actions kept <= 12', r.movie && r.movie.scenes[0].cards[0].body.length === 3 && actionCount(r.movie.scenes[0].cards) <= LIMITS.actions);
  const badSpot = clone(record); badSpot.maker.scenes[1].cards = [{ kind: 'walk', who: 'a1', x: 'left', y: null }, { kind: 'walk', who: 'a2', x: -500, y: 9000 }];
  r = load1(badSpot);
  check('repair: walk spots are fixed and kept inside', r.movie && r.movie.scenes[1].cards.length === 2 && !docProblems(toStory(r.movie, CAT).doc).length);
  const badKinds = clone(record); badKinds.maker.scenes[1].cards = [{ kind: 'fly', who: 'a1' }, { kind: 'jump', who: 'nobody' }, { kind: 'jump' }, 'jump', { kind: 'wait', together: 'yes' }];
  r = load1(badKinds);
  check('repair: unknown cards and cards of nobody are dropped', r.movie && r.movie.scenes[1].cards.length === 1 && r.movie.scenes[1].cards[0].kind === 'wait' && r.movie.scenes[1].cards[0].together === false);
  const weirdIds = clone(record); weirdIds.maker.cast = [{ id: 'kit', animal: 'cat' }, { id: 'kit', animal: 'dog' }, { id: 'a1', animal: 'bear' }, { id: 'a4', animal: 'bunny' }];
  weirdIds.maker.scenes = [{ background: 'farm', cards: [{ kind: 'jump', who: 'kit' }, { kind: 'wave', who: 'a1' }, { kind: 'jump', who: 'a4' }] }];
  r = load1(weirdIds);
  check('repair: odd cast ids are renumbered, at most 3, cards follow', r.movie && r.movie.cast.length === 3 && new Set(r.movie.cast.map((c) => c.id)).size === 3 && r.movie.cast.every((c) => ['a1', 'a2', 'a3'].includes(c.id))
    && r.movie.scenes[0].cards.length === 2 && !docProblems(toStory(r.movie, CAT).doc).length, JSON.stringify(r.movie && r.movie.cast));
  const noMaker = clone(record); delete noMaker.maker;
  r = load1(noMaker);
  check('repair: no editor data -> rebuilt from the story', r.movie && r.from === 'story' && r.movie.id === record.id && r.movie.scenes.length === 2 && r.movie.cast.length === 2);
  check('repair: ... with the same story (repeats unrolled)', r.movie && JSON.stringify(toStory(r.movie, CAT).story) === JSON.stringify(record.doc.stories[0]));
  const brokenMaker = clone(record); brokenMaker.maker = { cast: 'cat', scenes: 3 };
  r = load1(brokenMaker);
  check('repair: broken editor data -> rebuilt from the story', r.movie && r.from === 'story');
  const both = clone(record); both.maker = null; both.doc = { schema: 'story/1', stories: [{ scenes: [{ background: 'mars', characters: [] }] }] };
  r = load1(both);
  check('repair: both broken -> dropped', r.movie === null);
  const list = loadMovies([record, clone(record), fresh({ id: 'm-other' })], CAT, { now: 1, random: rng(3) });
  check('repair: duplicate ids are made unique', list.movies.length === 3 && new Set(list.movies.map((x) => x.id)).size === 3 && list.fixed.some((f) => f.fixes.includes('duplicate id')));
  const eight = Array.from({ length: 8 }, (_, i) => fresh({ id: `m-x${i}`, updated: 100 + i }));
  const kept = loadMovies(eight, CAT);
  check('repair: more than 6 saved -> the 6 newest kept, in order', kept.movies.length === 6 && kept.dropped === 2 && kept.movies.map((x) => x.id).join() === ['m-x2', 'm-x3', 'm-x4', 'm-x5', 'm-x6', 'm-x7'].join());
  // every repaired movie still passes
  let allOk = true;
  for (const rec of [badCast, badAcc, badBg, badLine, nested, many, bigLoop, badSpot, badKinds, weirdIds, noMaker, brokenMaker]) {
    const rr = load1(rec);
    docsChecked++;
    if (!rr.movie || docProblems(toStory(rr.movie, CAT).doc).length) allOk = false;
  }
  check('repair: every repaired movie passes schema + validator', allOk);
  // random corruption never crashes and never yields an invalid movie
  const rnd = rng(99);
  let survived = 0;
  const M = 300;
  for (let n = 0; n < M; n++) {
    const rec = JSON.parse(JSON.stringify(serializeMovie(randomMovie(rnd), CAT).record));
    const paths = [];
    const walk = (o, p) => { if (o && typeof o === 'object') for (const k of Object.keys(o)) { paths.push([o, k]); walk(o[k], `${p}.${k}`); } };
    walk(rec, '');
    for (let k = 0; k < 1 + Math.floor(rnd() * 4); k++) {
      const [o, key] = pick(rnd, paths);
      o[key] = pick(rnd, [null, 'x', -1, 1e9, [], {}, true, 'a9', 'repeat', NaN]);
    }
    try {
      const res = loadMovies([rec], CAT);
      if (res.movies.every((mv) => !docProblems(toStory(mv, CAT).doc).length)) survived++;
      docsChecked += res.movies.length;
    } catch (err) { console.log(`  corrupt #${n} threw: ${err.message}`); }
  }
  check(`repair: ${M} randomly corrupted saves never crash and only load valid movies`, survived === M, `${survived}/${M}`);
  // save checks too: a movie with an unknown place is not stored as broken
  const bad = newMovie({ background: 'meadow', cast: ['cat'] });
  addScene(bad, 'meadow');
  bad.scenes[1].background = 'mars';
  const sv = saveMovies([bad], CAT);
  check('save: a scene with an unknown place is left out of the stored doc', sv.records.length === 1 && sv.records[0].doc.stories[0].scenes.length === 1 && !docProblems(sv.records[0].doc).length);
  const noScene = newMovie({ background: 'mars', cast: ['cat'] });
  const sv2 = saveMovies([noScene], CAT);
  check('save: a movie with nothing playable is not stored', sv2.records.length === 0 && sv2.problems.length === 1);
}

// ---- 10. the list and the store ----------------------------------------------------------------------
{
  let list = [];
  const ids = [];
  for (let i = 0; i < 6; i++) {
    const m = newMovie({ background: 'meadow', cast: ['cat'], now: i, random: rng(i + 10) });
    ids.push(m.id);
    const r = upsertMovie(list, m);
    check(`list: add movie ${i + 1}`, r.action === 'add');
    list = r.movies;
  }
  check('list: newest first', list[0].id === ids[5]);
  const seventh = upsertMovie(list, newMovie({ background: 'meadow', cast: ['cat'], now: 99, random: rng(77) }));
  check('list: a 7th movie is refused (full)', seventh.action === 'full' && seventh.movies.length === 6);
  const upd = upsertMovie(list, list[3]);
  check('list: saving a known movie updates it and moves it first', upd.action === 'update' && upd.movies.length === 6 && upd.movies[0].id === list[3].id);
  check('list: delete', deleteMovie(list, ids[2]).length === 5 && !deleteMovie(list, ids[2]).some((x) => x.id === ids[2]));
  const mem = new Map();
  const store = { get: (k, d) => (mem.has(k) ? JSON.parse(mem.get(k)) : d), set: (k, v) => mem.set(k, JSON.stringify(v)) };
  const w = writeMovies(store, list, CAT);
  check('store: write ok', w.ok && !w.problems.length && mem.has(SAVE_KEY));
  const rd = readMovies(store, CAT);
  check('store: read back the same 6 movies', rd.movies.length === 6 && rd.movies.every((mv, i) => JSON.stringify(noUids(mv)) === JSON.stringify(noUids(list[i]))));
  check('store: a full storage is reported, not thrown', writeMovies({ set() { throw new Error('quota'); } }, list, CAT).ok === false);
  check('store: a broken storage reads as no movies', readMovies({ get() { throw new Error('denied'); } }, CAT).movies.length === 0);
  // the REAL app storage (js/core/storage.js) whose localStorage refuses the write: it swallows the
  // exception itself, so writeMovies must learn of the failure from store.set's result
  const ls = new Map();
  let refuse = false;
  globalThis.window = {
    addEventListener() {},
    localStorage: {
      getItem: (k) => (ls.has(k) ? ls.get(k) : null),
      setItem: (k, v) => { if (refuse) { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; } ls.set(k, String(v)); },
    },
  };
  const { storage: realStorage } = await import('../js/core/storage.js');
  const scoped = realStorage.scope('builder');
  const okWrite = writeMovies(scoped, list.slice(0, 1), CAT);
  check('store (real storage.js): a write that lands reports ok', okWrite.ok === true && ls.size === 1);
  refuse = true;
  const refused = writeMovies(scoped, list, CAT);
  check('store (real storage.js): a refused write (quota) reports ok false', refused.ok === false, JSON.stringify({ ok: refused.ok }));
  refuse = false;
  delete globalThis.window;
}

// ---- 10b. repaired ids are unique (deterministic now / random) ------------------------------------
{
  const base = serializeMovie(newMovie({ background: 'meadow', cast: ['cat'], now: 5, random: rng(5) }), CAT).record;
  const recs = [0, 1, 2, 3].map(() => ({ ...clone(base), id: 'Not An Id!' }));
  const fixedNow = { now: 1000, random: () => 0.5 };
  const res = loadMovies(recs, CAT, fixedNow);
  const ids = res.movies.map((m) => m.id);
  check('repair: 4 records needing new ids (same now/random) get 4 different ids', res.movies.length === 4 && new Set(ids).size === 4, ids.join());
  const dups = loadMovies([clone(base), clone(base), clone(base)], CAT, fixedNow);
  const ids2 = dups.movies.map((m) => m.id);
  check('repair: 3 records with the same id end up with 3 different ids', dups.movies.length === 3 && new Set(ids2).size === 3 && ids2[0] === base.id, ids2.join());
  check('repair: deleting one of them deletes only that one', deleteMovie(dups.movies, ids2[1]).length === 2);
}

// ---- 10c. two copies of the app: the editor merges its one movie into the list as saved now ---------
{
  const mk = (i) => newMovie({ background: 'meadow', cast: ['cat'], now: 100 + i, random: rng(200 + i) });
  const a = mk(1); const b2 = mk(2); const c = mk(3);
  const edited = { ...b2, updated: 999 };
  const m1 = mergeMovie([c, b2, a], edited);
  check('merge: a known movie is replaced in place, the others kept', m1.length === 3 && m1[1] === edited && m1[0] === c && m1[2] === a);
  const d = mk(4);
  const m2 = mergeMovie([d, c, a], edited); // another copy deleted b2 and added d meanwhile
  check('merge: the other copy\'s new movie is kept (and this one comes back first)', m2.length === 4 && m2[0] === edited && m2.includes(d));
  const six = [0, 1, 2, 3, 4, 5].map((i) => mk(10 + i));
  const m3 = mergeMovie(six, edited);
  check('merge: missing from a full list -> kept, the least recently changed one makes room', m3.length === 6 && m3[0] === edited && !m3.includes(six[0]));
}

// ---- 11. the validator is the shared pure function ----------------------------------------------------
{
  const m = newMovie({ background: 'meadow', cast: ['cat'] });
  const { doc } = toStory(m, CAT);
  const broken = clone(doc);
  broken.stories[0].scenes[0].timeline.push({ action: 'say', who: 'ghost', text: 'Boo!' });
  const a = checkStoryDoc(broken, CAT).errors;
  const b = validateStoryFile(broken, { root: ROOT }).errors;
  check('shared: app-side and tools-side validators agree', a.length === 1 && JSON.stringify(a) === JSON.stringify(b), `${a} / ${b}`);
  check('shared: rules.js is what validate-story re-exports', validateStories === (await import('./validate-story.mjs')).validateStories);
}

console.log(`test-maker: ${passed} passed, ${failed} failed (${docsChecked} documents checked against the story/1 schema and validator)`);
process.exit(failed ? 1 : 0);
