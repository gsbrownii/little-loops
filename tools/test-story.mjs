#!/usr/bin/env node
// Story Movie engine tests (node, zero deps): the timeline runner with a fake clock, speaker and
// renderer (beat order, "with" groups, pause / resume, hidden app, cancel, skip / replay, single
// steps, taps on characters, voice-off / failed / hung lines, reduced motion), the pose math, the
// default colors (every Coloring region has one), the child's-painting colors, the multi-character
// renderer, and that Coloring still renders byte-for-byte as before (frozen reference renderer).
// Usage: node tools/test-story.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as scene from '../js/modules/coloring/scene.js';
import * as reference from './fixtures/coloring-scene-reference.mjs';
import { compileStory, createRunner, estimateMs, stepMs, withIntro } from '../js/modules/story/timeline.js';
import {
  initialPoses, walkMotion, waveMotion, hopMotion, composePose, lineMs, offstageX,
  FADE_MS, LINE_GAP_MS, HOP_MS, WAVE_MS, WAVE_UP, REDUCED_BEAT_MS, LINE_MIN_MS, LINE_MAX_MS, POP_MS,
} from '../js/modules/story/motion.js';
import {
  flattenColors, yoursLines, partKeys, defaultFills, characterFills, readPainting, sceneCast, yoursLine, storyThumb, FALLBACK_FILL, cleanProps, wearsPainting,
} from '../js/modules/story/cast.js';
import { validateStories, validateStoryColors, STORY_FORMAT } from './validate.mjs';
import { validateStoryFile, storyArt, storyIds } from './validate-story.mjs';
import { validateProps } from './validate-art.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJSON = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const ANIMALS = readJSON('data/coloring/animals.json');
const ACCESSORIES = readJSON('data/coloring/accessories.json');
const BACKGROUNDS = readJSON('data/coloring/backgrounds.json');
const COLORS = readJSON('data/stories/colors.json');
const PROPS = readJSON('data/stories/props.json');
const STORIES = readJSON('data/stories/stories.json');

let failed = 0;
let passed = 0;
function check(name, ok, detail = '') {
  if (ok) passed++;
  else { failed++; console.log(`FAIL ${name}${detail ? ` - ${detail}` : ''}`); }
}
const near = (a, b, tol = 20) => Math.abs(a - b) <= tol;

// ---- fakes -------------------------------------------------------------------------------------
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
    get frames() { return frames.size; },
    get pending() { return timers.size; },
    settle,
    /** Move time forward in frame-sized steps, firing timers and frames, letting promises settle. */
    async advance(ms, step = 16) {
      const end = t + ms;
      await settle();
      while (t < end) {
        let next = Math.min(end, t + step);
        for (const tm of timers.values()) next = Math.min(next, Math.max(tm.at, t));
        t = next;
        for (const [id, tm] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
          if (tm.at <= t && timers.has(id)) { timers.delete(id); tm.fn(); }
        }
        const fs2 = [...frames.values()];
        frames.clear();
        for (const f of fs2) f(t);
        await settle();
      }
    },
  };
}

/**
 * mode: 'off' = resolves false at once (voice off) | 'ok' = true after lineMs / 2 | 'never' = hangs
 * | 'reject' = rejects | 'throw' = throws synchronously
 */
function fakeSpeaker(clock, mode = 'off') {
  const log = [];
  let current = null;
  return {
    log,
    asides: [],
    stops: 0,
    say(text, opts) {
      log.push({ text, who: opts.who, at: clock.now() });
      if (mode === 'throw') throw new Error('boom');
      if (mode === 'reject') return Promise.reject(new Error('clip failed'));
      if (mode === 'off') return Promise.resolve(false);
      return new Promise((resolve) => {
        current = resolve;
        if (mode === 'ok') clock.setTimeout(() => { if (current === resolve) { current = null; resolve(true); } }, lineMs(text) / 2);
      });
    },
    stop() { this.stops++; if (current) { const c = current; current = null; c(false); } },
    aside(text) { this.asides.push(text); },
  };
}

function fakeRenderer() {
  const log = [];
  const poses = {};
  return {
    log, poses,
    scene(i, sc, p) { log.push(['scene', i]); for (const [k, v] of Object.entries(p)) poses[k] = { ...v }; },
    pose(who, p) { poses[who] = p; },
    talk(who, on) { log.push(['talk', who, on]); },
    flash(who) { log.push(['flash', who]); },
    end() { log.push(['end']); },
  };
}

function setup(story, { mode = 'off', ...opts } = {}) {
  const clock = fakeClock();
  const speaker = fakeSpeaker(clock, mode);
  const renderer = fakeRenderer();
  const events = [];
  const runner = createRunner({ story, clock, speaker, renderer, onEvent: (e) => events.push({ ...e, at: clock.now() }), ...opts });
  return { clock, speaker, renderer, events, runner };
}

// A small two-scene story used throughout.
const STORY = {
  id: 'picnic', title: 'The Picnic', say: 'A story about a picnic!',
  scenes: [
    {
      background: 'meadow',
      narration: ['One sunny day, Kit went to the meadow.', 'Bo came to play.'],
      characters: [
        { id: 'kit', animal: 'cat', accessory: 'balloon', x: 200, y: 560 },
        { id: 'bo', animal: 'bear', x: 420, y: 560, facing: 'left' },
      ],
      timeline: [
        { action: 'enter', who: 'bo', from: 'right' },
        { action: 'wave', who: 'kit' },
        { action: 'say', who: 'kit', text: 'Hi, Bo! Do you want to play?' },
        { action: 'jump', who: 'bo', times: 2, with: 'previous' },
        { action: 'move-to', who: 'kit', x: 320 },
        { action: 'move-to', who: 'bo', x: 470, with: 'previous' },
        { action: 'wait', seconds: 1 },
      ],
    },
    {
      background: 'farm',
      narration: ['Then they went to the farm.'],
      characters: [{ id: 'kit', animal: 'cat', x: 300, y: 560 }],
      timeline: [{ action: 'jump', who: 'kit' }],
    },
  ],
};

// ---- compile -----------------------------------------------------------------------------------
{
  const p = compileStory(STORY);
  check('compile: no problems', p.problems.length === 0, p.problems.join('; '));
  check('compile: 2 scenes', p.scenes.length === 2);
  const kinds = p.beats.map((b) => b.steps.map((s) => s.kind).join('+'));
  check('compile: beat order', kinds.join(',') === 'scene,narrate,narrate,enter,wave,say+jump,move-to+move-to,wait,scene,narrate,jump', kinds.join(','));
  check('compile: scene starts', p.scenes[0].start === 0 && p.scenes[1].start === 8);
  check('compile: src kept', p.beats[5].steps[1].src.scene === 0 && p.beats[5].steps[1].src.action === 3 && p.beats[1].steps[0].src.narration === 0);
  check('compile: steps carry no "action"/"with"', p.beats.every((b) => b.steps.every((s) => !('action' in s) && !('with' in s))));
  const bad = compileStory({
    scenes: [{
      background: 'meadow', narration: ['Hi.'], characters: [{ id: 'a', animal: 'cat', x: 300, y: 560 }, { id: 'b', animal: 'dog', x: 400, y: 560 }],
      timeline: [
        { action: 'jump', who: 'a', with: 'previous' }, // first action: cannot join the narration
        { action: 'say', who: 'a', text: 'One.' },
        { action: 'say', who: 'b', text: 'Two.', with: 'previous' }, // two lines at once: split
        { action: 'dance', who: 'a' },
        { action: 'wave', who: 'zed' },
      ],
    }],
  });
  const bk = bad.beats.map((b) => b.steps.map((s) => s.kind).join('+')).join(',');
  check('compile: with on first action starts its own beat; two says never share one', bk === 'scene,narrate,jump,say,say', bk);
  check('compile: problems listed', bad.problems.length === 3, bad.problems.join('; '));
  check('compile: junk never throws', compileStory(null).beats.length === 0 && compileStory({ scenes: [null, 5] }).problems.length === 2);
}

// ---- voice off: order and timing ---------------------------------------------------------------
{
  const { clock, speaker, renderer, events, runner } = setup(STORY);
  runner.play();
  await clock.advance(120000);
  check('voice off: ended', runner.state === 'ended', runner.state);
  check('voice off: every line said once, in order', speaker.log.map((l) => l.text).join('|') === 'One sunny day, Kit went to the meadow.|Bo came to play.|Hi, Bo! Do you want to play?|Then they went to the farm.', speaker.log.map((l) => l.text).join('|'));
  check('voice off: narrator has no who, say has who', speaker.log[0].who === null && speaker.log[2].who === 'kit');
  const lineStart = speaker.log.map((l) => l.at);
  check('voice off: first line after the fade', near(lineStart[0], FADE_MS));
  check('voice off: next line after lineMs + gap', near(lineStart[1] - lineStart[0], lineMs(STORY.scenes[0].narration[0]) + LINE_GAP_MS));
  const total = events.find((e) => e.type === 'end').at;
  const est = estimateMs(compileStory(STORY)).total;
  check('voice off: estimateMs matches the real run', near(total, est, 120), `ran ${total}, estimated ${est}`);
  check('voice off: renderer saw both scenes and the end', renderer.log.filter((l) => l[0] === 'scene').map((l) => l[1]).join() === '0,1' && renderer.log.at(-1)[0] === 'end');
  check('voice off: talk bubbles balanced', renderer.log.filter((l) => l[0] === 'talk' && l[2]).length === renderer.log.filter((l) => l[0] === 'talk' && !l[2]).length);
  check('voice off: no frames left running', clock.frames === 0);
}

// ---- positions, "with" groups, facing ----------------------------------------------------------
{
  const { clock, renderer, events, runner } = setup(STORY);
  runner.play();
  await clock.settle();
  check('start: bo starts off-stage right, facing left', renderer.poses.bo.x === offstageX({ size: 0.6 }, 'right') && renderer.poses.bo.facing === 'left');
  check('start: kit visible at its spot', renderer.poses.kit.x === 200 && renderer.poses.kit.y === 560);
  // run to the end of the "say + jump" beat (pc 5) and the move-to pair (pc 6)
  const beatAt = async (pc) => { for (let i = 0; i < 4000 && !events.some((e) => e.type === 'beat' && e.pc === pc); i++) await clock.advance(16); return events.find((e) => e.type === 'beat' && e.pc === pc).at; };
  await beatAt(4);
  check('enter: bo walked to its spot and turned to its facing', renderer.poses.bo.x === 420 && renderer.poses.bo.facing === 'left' && renderer.poses.bo.lift === 0);
  const t5 = await beatAt(5);
  const t6 = await beatAt(6);
  const sayLen = lineMs('Hi, Bo! Do you want to play?') + LINE_GAP_MS;
  check('with: say + jump beat lasts as long as the slower step', near(t6 - t5, Math.max(sayLen, HOP_MS * 2)), `${t6 - t5}`);
  await clock.advance(400);
  check('with: both walk at once', renderer.poses.kit.x > 200 && renderer.poses.kit.x < 320 && renderer.poses.bo.x > 420 && renderer.poses.bo.x < 470, JSON.stringify([renderer.poses.kit.x, renderer.poses.bo.x]));
  check('walk: faces the way it goes (bo turns right)', renderer.poses.bo.facing === 'right' && renderer.poses.kit.facing === 'right');
  const t7 = await beatAt(7);
  check('with: two 1.5 s walks take 1.5 s together', near(t7 - t6, 1500), `${t7 - t6}`);
  check('move-to: ends on target', runner.poseOf('kit').x === 320 && runner.poseOf('bo').x === 470);
  runner.stop();
}

// ---- pause / resume ------------------------------------------------------------------------------
{
  const { clock, renderer, speaker, events, runner } = setup(STORY);
  runner.play();
  while (!events.some((e) => e.type === 'beat' && e.pc === 3)) await clock.advance(16);
  await clock.advance(500); // bo is walking in
  runner.pause();
  check('pause: state paused', runner.state === 'paused' && runner.pauses.join() === 'user');
  const frozen = renderer.poses.bo.x;
  await clock.advance(5000);
  check('pause: nothing moves', renderer.poses.bo.x === frozen && !events.some((e) => e.type === 'beat' && e.pc === 4));
  check('pause: no frames requested while paused', clock.frames === 0);
  runner.resume();
  check('resume: playing', runner.state === 'playing');
  await clock.advance(1100);
  check('resume: the walk finishes', runner.poseOf('bo').x === 420, String(runner.poseOf('bo').x));
  // hidden app: a 'hidden' pause holds even if the user presses play
  runner.pause('hidden');
  runner.play();
  check('hidden: play() does not override the hidden pause', runner.state === 'paused' && runner.pauses.join() === 'hidden');
  const n = speaker.log.length;
  await clock.advance(10000);
  check('hidden: nothing is said while hidden', speaker.log.length === n);
  runner.resume('hidden');
  await clock.advance(60000);
  check('hidden: resumes and finishes', runner.state === 'ended');
}
{
  // pause while a line is being spoken: the voice stops; on resume the whole line is said again
  const { clock, speaker, runner } = setup(STORY, { mode: 'ok' });
  runner.play();
  await clock.advance(FADE_MS + 300);
  check('speech pause: first line playing', speaker.log.length === 1);
  runner.pause();
  check('speech pause: voice stopped', speaker.stops === 1);
  await clock.advance(8000);
  check('speech pause: not repeated while paused', speaker.log.length === 1);
  runner.resume();
  await clock.advance(50);
  check('speech pause: the line is said again after resume', speaker.log.length === 2 && speaker.log[1].text === speaker.log[0].text);
  await clock.advance(120000);
  check('speech pause: finishes', runner.state === 'ended' && speaker.log.length === 5);
}

// ---- cancel / unmount ----------------------------------------------------------------------------
{
  const { clock, speaker, renderer, runner } = setup(STORY, { mode: 'ok' });
  runner.play();
  await clock.advance(3000);
  runner.stop();
  check('stop: voice stopped', speaker.stops >= 1);
  const said = speaker.log.length;
  const drawn = renderer.log.length;
  await clock.advance(60000);
  check('stop: silent and still afterwards', speaker.log.length === said && renderer.log.length === drawn && runner.state === 'stopped');
  runner.play();
  runner.nextScene();
  check('stop: controls are dead after stop', runner.state === 'stopped' && runner.poke('kit', 'A cat!') === false);
}
{
  let active = true;
  const { clock, speaker, runner } = setup(STORY, { isActive: () => active });
  runner.play();
  await clock.advance(2500);
  active = false; // the screen was left (ctx.isActive() false)
  const said = speaker.log.length;
  await clock.advance(30000);
  check('unmount: runner stops itself once isActive() is false', runner.state === 'stopped' && speaker.log.length === said);
}

// ---- skip / replay / restart ---------------------------------------------------------------------
{
  const { clock, speaker, renderer, events, runner } = setup(STORY);
  runner.play();
  await clock.advance(1000);
  runner.nextScene();
  await clock.advance(10);
  check('next scene: scene 1 drawn', runner.scene === 1 && renderer.log.filter((l) => l[0] === 'scene').map((l) => l[1]).join() === '0,1');
  await clock.advance(30000);
  check('next scene: scene 0 lines skipped', !speaker.log.some((l) => l.text === 'Bo came to play.') && speaker.log.some((l) => l.text === 'Then they went to the farm.'));
  check('next scene: then the end', runner.state === 'ended' && events.filter((e) => e.type === 'end').length === 1);
  runner.replayScene();
  check('replay after the end: plays the last scene again', runner.state === 'playing' && runner.scene === 1);
  await clock.advance(30000);
  check('replay: its narration said again', speaker.log.filter((l) => l.text === 'Then they went to the farm.').length === 2);
  runner.nextScene();
  check('next on the last scene: ends', runner.state === 'ended');
  runner.play();
  check('play after the end: starts over', runner.scene === 0 && runner.state === 'playing');
  runner.stop();
}
{
  // replay mid-scene: poses reset, lines start over; a paused movie plays again
  const { clock, speaker, renderer, runner } = setup(STORY);
  runner.play();
  while (runner.pc < 6) await clock.advance(16);
  await clock.advance(700); // kit is walking
  runner.pause();
  runner.replayScene();
  check('replay: un-pauses', runner.state === 'playing');
  check('replay: poses back to the start', renderer.poses.kit.x === 200 && renderer.poses.bo.x === offstageX({ size: 0.6 }, 'right'));
  await clock.advance(FADE_MS + 50);
  check('replay: narration starts over', speaker.log.at(-1).text === 'One sunny day, Kit went to the meadow.');
  runner.stop();
}

// ---- single steps (Story Maker) --------------------------------------------------------------------
{
  const { clock, events, runner } = setup(STORY, { stepMode: true });
  runner.play();
  await clock.advance(2000);
  check('step mode: stops after the first beat', runner.pc === 1 && runner.state === 'paused' && runner.pauses.join() === 'step');
  runner.step();
  await clock.advance(10000);
  check('step mode: one beat per step()', runner.pc === 2 && events.filter((e) => e.type === 'beat').length === 2);
  runner.stop();
}

// ---- timing fallbacks --------------------------------------------------------------------------------
{
  for (const mode of ['reject', 'throw']) {
    const { clock, speaker, events, runner } = setup(STORY, { mode });
    runner.play();
    await clock.advance(120000);
    const end = events.find((e) => e.type === 'end');
    check(`failed clip (${mode}): movie still ends on time`, !!end && near(end.at, estimateMs(compileStory(STORY)).total, 120), end && String(end.at));
    check(`failed clip (${mode}): each line once`, speaker.log.length === 4);
  }
  const { clock, speaker, events, runner } = setup(STORY, { mode: 'never' });
  runner.play();
  await clock.advance(400000);
  check('hung line: cut by the safety limit, movie ends', runner.state === 'ended' && speaker.stops >= 4, `${runner.state} stops ${speaker.stops}`);
  const first = speaker.log[0];
  const second = speaker.log[1];
  check('hung line: limit = 3 x lineMs + 4 s', near(second.at - first.at, lineMs(first.text) * 3 + 4000 + LINE_GAP_MS, 60), `${second.at - first.at}`);
  check('hung line: never repeated', events.filter((e) => e.type === 'line').length === 4);
  check('lineMs: bounded', lineMs('') === LINE_MIN_MS && lineMs('word '.repeat(40)) === LINE_MAX_MS && lineMs('One two three four five six.') === 600 + 380 * 6);
  const ok = setup(STORY, { mode: 'ok' });
  ok.runner.play();
  await ok.clock.advance(120000);
  const okEnd = ok.events.find((e) => e.type === 'end').at;
  check('voice on: lines heard to the end move on sooner than the voice-off timing', okEnd < estimateMs(compileStory(STORY)).total, String(okEnd));
}

// ---- taps on characters ---------------------------------------------------------------------------------
{
  const { clock, speaker, renderer, runner } = setup(STORY, { mode: 'ok' });
  runner.play();
  await clock.advance(FADE_MS + 100); // narration playing
  check('poke: unknown character', runner.poke('zed', 'Hi!') === false);
  const pc = runner.pc;
  check('poke: kit hops', runner.poke('kit', 'A cute kitty cat!') === true);
  check('poke: no aside over a line being spoken', speaker.asides.length === 0);
  await clock.advance(150);
  check('poke: hop lifts kit', renderer.poses.kit.lift > 5, String(renderer.poses.kit.lift));
  await clock.advance(600);
  check('poke: lands again, timeline untouched', renderer.poses.kit.lift === 0 && runner.pc === pc && runner.state === 'playing');
  runner.pause();
  runner.poke('kit', 'A cute kitty cat!');
  await clock.advance(150);
  check('poke while paused: still hops and speaks (no line is playing)', renderer.poses.kit.lift > 5 && speaker.asides.length === 1);
  runner.stop();
}

// ---- reduced motion -----------------------------------------------------------------------------------------
{
  const { clock, renderer, events, runner } = setup(STORY, { reducedMotion: true });
  runner.play();
  await clock.advance(5);
  check('reduced: no fade before the first line', events.some((e) => e.type === 'line'));
  while (runner.pc < 4) await clock.advance(16);
  check('reduced: enter is one jump to the spot', renderer.poses.bo.x === 420 && renderer.poses.bo.lift === 0);
  let maxLift = 0;
  let minArm = 0;
  while (runner.state === 'playing') {
    await clock.advance(16);
    maxLift = Math.max(maxLift, renderer.poses.kit.lift, renderer.poses.bo.lift);
    minArm = Math.min(minArm, renderer.poses.kit.arm);
  }
  check('reduced: no hops or bounces', maxLift === 0);
  check('reduced: wave holds the paw up', minArm === WAVE_UP);
  const end = events.find((e) => e.type === 'end').at;
  check('reduced: estimate matches', near(end, estimateMs(compileStory(STORY), { reduced: true }).total, 120));
  check('reduced: step times', stepMs({ kind: 'scene' }, { reduced: true }) === 0 && stepMs({ kind: 'jump', times: 3 }, { reduced: true }) === REDUCED_BEAT_MS);
}

// ---- motion math -----------------------------------------------------------------------------------------------
{
  const poses = initialPoses(STORY.scenes[0]);
  check('initialPoses: enterer off-stage, others at their spot', poses.bo.x > 600 && poses.kit.x === 200 && poses.kit.facing === 'right');
  const nearSide = initialPoses({ characters: [{ id: 'a', animal: 'cat', x: 100, y: 500 }], timeline: [{ action: 'enter', who: 'a' }] });
  check('initialPoses: default entry side is the nearer one', nearSide.a.x < 0 && nearSide.a.facing === 'right');
  const w = walkMotion({ x: 100, y: 500, facing: 'right' }, 300, 520, { duration: 1000, size: 0.6 });
  check('walk: starts and ends exactly', w.at(0).x === 100 && w.at(1).x === 300 && w.at(1).y === 520 && !w.at(1).lift);
  check('walk: bobs on the way', [0.1, 0.2, 0.3, 0.4].some((t) => w.at(t).lift > 1));
  const back = walkMotion({ x: 300, y: 500, facing: 'right' }, 100, 500, { duration: 1000 });
  check('walk: flips to face left', back.at(0.5).facing === 'left' && back.at(1).facing === 'left');
  const wave = waveMotion(2);
  const arms = Array.from({ length: 40 }, (_, i) => wave.at(i / 40).arm);
  check('wave: paw goes up and down, ends at rest', Math.min(...arms) <= WAVE_UP + 1 && Math.max(...arms) > 5 && !wave.at(1).arm && wave.duration === 2 * WAVE_MS);
  const tilt = waveMotion(1, { hasArm: false });
  check('wave without an arm rig: the body rocks', Math.abs(tilt.at(0.25).tilt) > 5 && tilt.at(0.25).arm === undefined);
  const hop = hopMotion(2, { size: 1 });
  check('hop: two hops, back on the ground', hop.at(0.25).lift > 60 && hop.at(0.5).lift < 1 && hop.at(0.75).lift > 60 && hop.at(1).lift === 0);
  const pose = composePose({ x: 10, y: 20, facing: 'right', lift: 0, tilt: 0, arm: 0 }, [{ at: () => ({ x: 50, lift: 3 }), t: 0.5 }, { at: () => ({ lift: 4, arm: -10 }), t: 0.5 }]);
  check('composePose: absolute x, summed offsets', pose.x === 50 && pose.y === 20 && pose.lift === 7 && pose.arm === -10);
}

// ---- default colors: every region of every Coloring part ---------------------------------------------------------
{
  const flat = flattenColors(COLORS);
  const kinds = [[ANIMALS, 'animal'], [ACCESSORIES, 'accessory'], [BACKGROUNDS, 'background'], [PROPS, 'prop']];
  let regions = 0;
  let propRegions = 0;
  const missing = [];
  for (const [doc, kind] of kinds) {
    for (const part of doc.items) {
      for (const k of partKeys(part, kind)) { regions++; if (kind === 'prop') propRegions++; if (!flat[k]) missing.push(k); }
    }
  }
  check('colors: every region of every animal, accessory, background and prop has a default color', missing.length === 0, missing.join(', '));
  check('colors: 210 Coloring regions + 39 prop regions today', regions - propRegions === 210 && propRegions === 39, `${regions - propRegions} + ${propRegions}`);
  check('colors: no stray colors', Object.keys(flat).length === regions, `${Object.keys(flat).length} colors for ${regions} regions`);
  const yours = yoursLines(COLORS);
  check('colors: a "yours" line for every animal', ANIMALS.items.every((a) => /^Your [a-z]+ is in the movie!$/.test(yours[a.id] || '') && yours[a.id].includes(a.id)));
  const v = validateStoryColors(COLORS, { animals: ANIMALS, accessories: ACCESSORIES, backgrounds: BACKGROUNDS, props: PROPS });
  check('colors: validator clean', v.errors.length === 0 && v.warnings.length === 0 && v.colored === 249, v.errors.join('; '));
  const broken = JSON.parse(JSON.stringify(COLORS));
  delete broken.colors.animal.cat.belly;
  broken.colors.animal.cat.wing = '#FFFFFF';
  broken.colors.background.moon = { sky: '#000000' };
  delete broken.yours.dog;
  delete broken.colors.prop.ball.stripe;
  broken.colors.prop.boat = { hull: '#000000' };
  const vb = validateStoryColors(broken, { animals: ANIMALS, accessories: ACCESSORIES, backgrounds: BACKGROUNDS, props: PROPS });
  check('colors: validator catches a missing region, a stray region, an unknown part, a missing line, and the same for props', vb.errors.length === 6, vb.errors.join(' | '));
  check('colors: prop keys use the prop layer', partKeys(PROPS.items.find((p) => p.id === 'ball'), 'prop').join() === 'prop:ball:ball,prop:ball:stripe');
  const fills = defaultFills({}, [[ANIMALS.items[0], 'animal']]);
  check('colors: a region without a color gets the pale fallback', Object.values(fills).every((c) => c === FALLBACK_FILL) && Object.keys(fills).length > 5);
  const accKeys = partKeys(ACCESSORIES.items.find((a) => a.id === 'balloon'), 'accessory');
  check('colors: accessory keys use the acc layer', accKeys.join() === 'acc:balloon:balloon', accKeys.join());
}

// ---- the child's painting ----------------------------------------------------------------------------------------
{
  const store = (data) => ({ get: (k, d) => (Object.hasOwn(data, k) ? data[k] : d) });
  const painted = { animal: 'cat', accessory: 'balloon', background: 'beach', fills: { 'animal:cat:body': '#3a7bff', 'acc:balloon:balloon': '#9B5DE5', 'animal:cat:belly': '#FFFFFF', 'bg:beach:sky': '#FF4D4D' } };
  check('painting: none saved', readPainting(store({})) === null && readPainting(null) === null);
  check('painting: an uncolored picture does not count', readPainting(store({ picture: { animal: 'cat', fills: { 'animal:cat:body': '#FFFFFF' } } })) === null);
  const p = readPainting(store({ picture: painted }));
  check('painting: current picture, white dropped, upper-cased', p.animal === 'cat' && p.fills['animal:cat:body'] === '#3A7BFF' && !p.fills['animal:cat:belly']);
  const prev = readPainting(store({ picture: { animal: 'dog', fills: {} }, previous: painted }));
  check('painting: falls back to the previous colored picture', prev && prev.animal === 'cat');
  const colors = flattenColors(COLORS);
  const cat = ANIMALS.items.find((a) => a.id === 'cat');
  const dog = ANIMALS.items.find((a) => a.id === 'dog');
  const balloon = ACCESSORIES.items.find((a) => a.id === 'balloon');
  const crown = ACCESSORIES.items.find((a) => a.id === 'crown');
  const mineFills = characterFills(colors, cat, balloon, { animal: 'cat' }, p);
  check('painting: the painted animal wears the child\'s colors', mineFills['animal:cat:body'] === '#3A7BFF' && mineFills['acc:balloon:balloon'] === '#9B5DE5');
  check('painting: regions the child left white keep the defaults', mineFills['animal:cat:belly'] === colors['animal:cat:belly']);
  check('painting: background fills of the painting are not used on characters', !('bg:beach:sky' in mineFills));
  const otherAcc = characterFills(colors, cat, crown, { animal: 'cat' }, p);
  check('painting: a different accessory keeps its defaults', otherAcc['acc:crown:crown'] === colors['acc:crown:crown'] && otherAcc['animal:cat:body'] === '#3A7BFF');
  const dogFills = characterFills(colors, dog, null, { animal: 'dog' }, p);
  check('painting: other animals keep the defaults', dogFills['animal:dog:body'] === colors['animal:dog:body']);
  const art = { parts: { animals: ANIMALS.items, accessories: ACCESSORIES.items, backgrounds: BACKGROUNDS.items }, colors, yours: yoursLines(COLORS) };
  const cast = sceneCast(art, STORY.scenes[0], p);
  check('painting: sceneCast marks the painted character', cast.characters.find((c) => c.who === 'kit').mine === true && cast.characters.find((c) => c.who === 'bo').mine === false);
  check('painting: yoursLine when the story has that animal', yoursLine(art.yours, p, STORY) === 'Your cat is in the movie!');
  check('painting: no yoursLine otherwise', yoursLine(art.yours, { ...p, animal: 'penguin' }, STORY) === null && yoursLine(art.yours, null, STORY) === null);
  const thumb = storyThumb(art, STORY);
  check('thumb: first scene with every character at its spot', thumb.startsWith('<svg') && (thumb.match(/class="ch"/g) || []).length === 2 && thumb.includes('translate(420 560)') && !thumb.includes(`translate(${offstageX({ size: 0.6 }, 'right')}`));
}

// ---- renderer: Coloring unchanged ------------------------------------------------------------------------------------
{
  let compared = 0;
  let diff = null;
  const PAL = ['#FF4D4D', '#2DBE60', '#3A7BFF', '#FFE14D'];
  for (const mode of ['color', 'print', 'thumb']) {
    for (const bg of [undefined, ...BACKGROUNDS.items]) {
      for (const an of [undefined, ...ANIMALS.items]) {
        for (const acc of [undefined, ...ACCESSORIES.items]) {
          const parts = { background: bg, animal: an, accessory: acc };
          const keys = scene.regionKeys(parts);
          const fills = {};
          keys.forEach((k, i) => { if (i % 3) fills[k] = PAL[i % 4]; });
          const opts = [{ ...parts, placement: ANIMALS.placement, mode, fills }, { ...parts, mode, className: 'paint-art x' }];
          for (const o of opts) {
            compared++;
            if (!diff && scene.renderScene(o) !== reference.renderScene(o)) diff = `${mode} ${bg?.id} ${an?.id} ${acc?.id}`;
          }
          if (!diff && keys.join() !== reference.regionKeys(parts).join()) diff = `regionKeys ${bg?.id} ${an?.id} ${acc?.id}`;
        }
      }
    }
    for (const [doc, kind] of [[ANIMALS, 'animal'], [ACCESSORIES, 'accessory'], [BACKGROUNDS, 'background']]) {
      for (const p of doc.items) {
        compared++;
        if (!diff && scene.renderPart(p, kind, { mode }) !== reference.renderPart(p, kind, { mode })) diff = `renderPart ${kind} ${p.id} ${mode}`;
        if (!diff && JSON.stringify(scene.validatePart(p, kind)) !== JSON.stringify(reference.validatePart(p, kind))) diff = `validatePart ${p.id}`;
      }
    }
  }
  check(`coloring unchanged: ${compared} renders identical to the frozen reference`, !diff, diff || '');
}

// ---- renderer: characters ----------------------------------------------------------------------------------------------
{
  const shapesOf = (svg) => svg.match(/<(path|circle|ellipse|rect|polygon|polyline|line) [^>]*\/>/g) || [];
  let same = true;
  for (const an of ANIMALS.items) {
    for (const acc of [undefined, ...ACCESSORIES.items]) {
      const a = scene.renderScene({ animal: an, accessory: acc, placement: ANIMALS.placement, mode: 'thumb' });
      const b = scene.renderStage({ characters: [{ animal: an, accessory: acc, size: 1.2, pose: { x: 300, y: 570 } }] });
      if (shapesOf(a).join() !== shapesOf(b).join()) { same = false; check(`character = coloring placement for ${an.id} + ${acc?.id}`, false); }
    }
  }
  check('character at (300, 570) size 1.2 draws exactly the Coloring picture\'s shapes', same);
  for (const an of ANIMALS.items) {
    const rig = scene.armRig(an);
    check(`arm rig: ${an.id}`, !!rig && rig.to - rig.from + 1 === an.arm.shapes.length);
    const g = scene.renderCharacter({ animal: an, accessory: ACCESSORIES.items.find((x) => x.id === 'balloon'), who: 'kit', pose: { x: 200, y: 560, arm: -20 } });
    const arm = g.match(/<g class="ch-arm"[^>]*>(.*?)<\/g>/);
    check(`arm group holds exactly the arm shapes: ${an.id}`, !!arm && shapesOf(arm[1]).length === an.arm.shapes.length && arm[0].includes(`rotate(-20 ${an.arm.pivot.x} ${an.arm.pivot.y})`));
    check(`hand accessory turns with the arm: ${an.id}`, /<g class="ch-hand" data-pivot="[\d.]+ [\d.]+" transform="rotate\(-20 /.test(g));
  }
  const left = scene.renderCharacter({ animal: ANIMALS.items[0], who: 'a', pose: { x: 100, y: 500, facing: 'left', lift: 10, tilt: 5 }, size: 0.5 });
  check('character transform: feet, lift, tilt, mirror', left.includes('transform="translate(100 490) rotate(5) scale(-0.5 0.5)"') && left.includes('data-who="a"'));
  check('character: bad who is dropped', !scene.renderCharacter({ animal: ANIMALS.items[0], who: '"><script>' }).includes('data-who'));
  check('character: crown does not follow the arm', !scene.renderCharacter({ animal: ANIMALS.items[0], accessory: ACCESSORIES.items.find((x) => x.id === 'crown') }).includes('ch-hand'));
  const noRig = { ...ANIMALS.items[0], arm: { shapes: ['arm-right', 'body'], pivot: { x: 1, y: 1 } } };
  check('arm rig: not one run in draw order -> none (no arm group)', scene.armRig(noRig) === null && !scene.renderCharacter({ animal: noRig }).includes('ch-arm'));
  check('arm rig: unknown id -> none', scene.armRig({ ...ANIMALS.items[0], arm: { shapes: ['wing'], pivot: { x: 1, y: 1 } } }) === null);
  const strokes = scene.renderCharacter({ animal: ANIMALS.items[0], size: 0.5 }).match(/class="layer-animal" stroke="#2B2D42" stroke-width="([\d.]+)"/);
  check('character: outline width compensated for size', strokes && Number(strokes[1]) === 10);
}

// ---- story validator rules ---------------------------------------------------------------------------------------
{
  const ids = { animals: new Set(ANIMALS.items.map((a) => a.id)), accessories: new Set(ACCESSORIES.items.map((a) => a.id)), backgrounds: new Set(BACKGROUNDS.items.map((a) => a.id)) };
  check('validator: format id is story/1', STORY_FORMAT === 'story/1');
  const ok = validateStories({ schema: 'story/1', stories: [STORY] }, ids);
  check('validator: sample story has no errors', ok.errors.length === 0, ok.errors.join('; '));
  check('validator: short sample story gets a running-time warning', ok.warnings.some((w) => /runs about \d+ s/.test(w)), ok.warnings.join('; '));
  check('validator: the draft format id is rejected', validateStories({ schema: 'story-draft/1', stories: [STORY] }, ids).errors.length === 1);
  const bad = JSON.parse(JSON.stringify(STORY));
  bad.scenes[0].timeline[0].with = 'previous';
  bad.scenes[0].timeline[3] = { action: 'say', who: 'bo', text: 'Yes!', with: 'previous' };
  bad.scenes[1].characters[0].animal = 'dog';
  const r = validateStories({ schema: 'story/1', stories: [bad] }, ids);
  check('validator: "with" on the first action and two says at once are errors', r.errors.length === 2 && r.errors.some((e) => e.includes('first action')) && r.errors.some((e) => e.includes('two say')), r.errors.join(' | '));
  check('validator: one character id, two animals -> warning', r.warnings.some((w) => w.includes('same animal')));
}

// ---- props: compile, runner, renderer, validator -----------------------------------------------------------
const PROP_STORY = {
  id: 'props', title: 'Props', say: 'A story with props!',
  scenes: [{
    background: 'beach',
    narration: ['A ball!'],
    characters: [{ id: 'max', animal: 'dog', x: 200, y: 565 }],
    props: [{ id: 'ball', prop: 'ball', x: 300, y: 568 }, { id: 'gift', prop: 'present', x: 450, y: 568, hidden: true }],
    timeline: [
      { action: 'move-to', who: 'ball', x: 400, y: 450, duration: 1 },
      { action: 'jump', who: 'max', with: 'previous' },
      { action: 'appear', who: 'gift' },
      { action: 'jump', who: 'ball', times: 2 },
      { action: 'disappear', who: 'ball' },
    ],
  }],
};
{
  const p = compileStory(PROP_STORY);
  check('props: compile clean, scene keeps its props', p.problems.length === 0 && p.scenes[0].props.length === 2, p.problems.join('; '));
  const bad = compileStory({ scenes: [{ background: 'beach', narration: ['x'], characters: [{ id: 'a', animal: 'cat', x: 200, y: 560 }], props: [{ id: 'b', prop: 'ball', x: 300, y: 560 }],
    timeline: [{ action: 'say', who: 'b', text: 'Hi.' }, { action: 'wave', who: 'b' }, { action: 'appear', who: 'a' }] }] });
  check('props: a prop cannot say or wave; a character cannot appear', bad.problems.length === 3, bad.problems.join('; '));
  const poses = initialPoses(PROP_STORY.scenes[0]);
  check('props: initial poses (hidden = show 0)', poses.ball.x === 300 && poses.ball.show === 1 && poses.gift.show === 0);
  check('props: appear / disappear step time', stepMs({ kind: 'appear' }) === POP_MS && stepMs({ kind: 'disappear' }, { reduced: true }) === REDUCED_BEAT_MS);

  const { clock, renderer, events, runner } = setup(PROP_STORY);
  runner.play();
  await clock.settle();
  check('props: poke on a hidden prop does nothing', runner.poke('gift', 'A surprise present!') === false);
  while (!events.some((e) => e.type === 'beat' && e.pc === 2)) await clock.advance(16);
  await clock.advance(500);
  check('props: move-to glides the ball (no facing flip)', renderer.poses.ball.x > 300 && renderer.poses.ball.x < 400 && renderer.poses.ball.facing === 'right');
  while (!events.some((e) => e.type === 'beat' && e.pc === 3)) await clock.advance(16);
  check('props: ball arrived', runner.poseOf('ball').x === 400 && runner.poseOf('ball').y === 450);
  while (!events.some((e) => e.type === 'beat' && e.pc === 4)) await clock.advance(16);
  check('props: gift appeared', runner.poseOf('gift').show === 1 && renderer.poses.gift.show === 1);
  check('props: poke on a prop hops it', runner.poke('ball', 'A bouncy ball!') === true);
  await clock.advance(20000);
  check('props: ball disappeared, movie ended', runner.state === 'ended' && runner.poseOf('ball').show === 0, `${runner.state} ${runner.poseOf('ball') && runner.poseOf('ball').show}`);
  const est = estimateMs(compileStory(PROP_STORY)).total;
  const end = events.find((e) => e.type === 'end').at;
  check('props: estimate matches the run', near(end, est, 120), `${end} vs ${est}`);

  // renderer
  const ball = PROPS.items.find((x) => x.id === 'ball');
  const g = scene.renderProp({ prop: ball, who: 'ball', pose: { x: 300, y: 560, lift: 10, show: 0.5 }, size: 2, fills: { 'prop:ball:ball': '#3A7BFF' } });
  check('props: renderProp group, transform (size x show) and fills', g.startsWith('<g class="ch ch-prop" data-who="ball" transform="translate(300 550) rotate(0) scale(1)"') && g.includes('fill="#3A7BFF"'), g.slice(0, 120));
  check('props: hidden prop scales to 0', scene.propTransform({ x: 1, y: 2, show: 0 }, 1) === 'translate(1 2) rotate(0) scale(0)');
  const stageSvg = scene.renderStage({ characters: [{ animal: ANIMALS.items[0], who: 'a', pose: { x: 100, y: 500 } }], props: [{ prop: ball, who: 'front', pose: { x: 1, y: 1 } }, { prop: ball, who: 'back', behind: true, pose: { x: 1, y: 1 } }] });
  check('props: behind props before the characters, others after', stageSvg.indexOf('data-who="back"') < stageSvg.indexOf('data-who="a"') && stageSvg.indexOf('data-who="a"') < stageSvg.indexOf('data-who="front"'));
  const art = { parts: { animals: ANIMALS.items, accessories: ACCESSORIES.items, backgrounds: BACKGROUNDS.items, props: cleanProps(PROPS) }, colors: flattenColors(COLORS), yours: yoursLines(COLORS) };
  const cast = sceneCast(art, PROP_STORY.scenes[0]);
  check('props: sceneCast resolves props with their colors', cast.props.length === 2 && cast.props[0].fills['prop:ball:stripe'] === '#FFE14D');
  const thumb = storyThumb(art, PROP_STORY);
  check('props: thumbnail shows the props that are there at the start only', thumb.includes('data-who="ball"') && !thumb.includes('data-who="gift"'));
  check('props: cleanProps keeps every shipped prop', cleanProps(PROPS).length === PROPS.items.length && cleanProps({ items: [null, { id: 'x' }] }).length === 0);

  // validators
  const pv = validateProps(PROPS, { file: 'props.json' });
  check('props: props.json passes the prop validator clean', pv.errors.length === 0 && pv.warnings.length === 0, [...pv.errors, ...pv.warnings].join(' | '));
  const ids = storyIds(storyArt(ROOT));
  const ok = validateStories({ schema: 'story/1', stories: [PROP_STORY] }, ids);
  check('props: sample prop story has no errors', ok.errors.length === 0, ok.errors.join('; '));
  const badStory = JSON.parse(JSON.stringify(PROP_STORY));
  badStory.scenes[0].props.push({ id: 'max', prop: 'boat', x: 590, y: 560 });
  badStory.scenes[0].timeline.push({ action: 'say', who: 'ball', text: 'Hi.' }, { action: 'appear', who: 'max' }, { action: 'appear', who: 'ball' });
  const r = validateStories({ schema: 'story/1', stories: [badStory] }, ids);
  check('props: validator catches a reused id, an unknown prop, a prop that talks', r.errors.some((e) => e.includes('already used')) && r.errors.some((e) => e.includes('"boat"')) && r.errors.some((e) => e.includes('props can only')), r.errors.join(' | '));
  check('props: appear on a prop that is already there is a warning', r.warnings.some((w) => w.includes('already there')), r.warnings.join(' | '));
  const far = JSON.parse(JSON.stringify(PROP_STORY));
  far.scenes[0].timeline.push({ action: 'move-to', who: 'gift', x: 590 });
  check('props: a move-to target outside the scene is a warning', validateStories({ schema: 'story/1', stories: [far] }, ids).warnings.some((w) => w.includes('sticks out')));
}

// ---- the shipped stories -------------------------------------------------------------------------------------
{
  const r = validateStoryFile(STORIES, { root: ROOT });
  check('stories: data/stories/stories.json has no errors or warnings', r.errors.length === 0 && r.warnings.length === 0, [...r.errors, ...r.warnings].join(' | '));
  check('stories: six stories, one per background, 3-5 scenes, 30-90 s', STORIES.stories.length === 6
    && new Set(STORIES.stories.map((s) => s.scenes[0].background)).size === 6
    && STORIES.stories.every((s) => s.scenes.length >= 3 && s.scenes.length <= 5 && s.scenes.every((sc) => sc.background === s.scenes[0].background))
    && r.rows.every((row) => row.seconds >= 30 && row.seconds <= 90), JSON.stringify(r.rows));
  for (const st of STORIES.stories) {
    const p = compileStory(st);
    check(`stories: ${st.id} compiles clean`, p.problems.length === 0, p.problems.join('; '));
    const run = setup(st);
    run.runner.play();
    await run.clock.advance(120000);
    check(`stories: ${st.id} plays to the end with the voice off`, run.runner.state === 'ended' && run.speaker.log.length === p.beats.filter((b) => b.steps.some((s) => s.kind === 'say' || s.kind === 'narrate')).length);
  }
  const animalsUsed = new Set(STORIES.stories.flatMap((s) => s.scenes.flatMap((sc) => sc.characters.map((c) => c.animal))));
  check('stories: every animal is in a story (so "Your <animal> is in the movie!" can happen)', ANIMALS.items.every((a) => animalsUsed.has(a.id)));
}

// ---- intro line ("Your cat is in the movie!") ------------------------------------------------------------------
{
  const p = withIntro(compileStory(STORY), 'Your cat is in the movie!');
  check('withIntro: a narrator beat right after the first scene opens', p.beats[1].steps[0].kind === 'narrate' && p.beats[1].steps[0].text === 'Your cat is in the movie!' && p.scenes[1].start === 9);
  check('withIntro: no line, no change', withIntro(compileStory(STORY), null).beats.length === compileStory(STORY).beats.length);
  const { clock, speaker, runner } = setup(STORY, { program: p });
  runner.play();
  await clock.advance(120000);
  check('withIntro: said first, once', speaker.log[0].text === 'Your cat is in the movie!' && speaker.log.filter((l) => l.text === 'Your cat is in the movie!').length === 1);
  runner.restart();
  await clock.advance(2000);
  runner.nextScene();
  await clock.advance(60);
  check('withIntro: next scene skips to scene 1', runner.scene === 1);
  runner.stop();
}

// ---- review fixes (2026-12-12) -----------------------------------------------------------------------------------
// The top bar's "Say it again" cuts a movie line: the movie waits for the replay instead of talking over it.
{
  const clock = fakeClock();
  const log = [];
  let current = null;
  let busyUntil = -1;
  const quiet = [];
  const speaker = {
    say(t) {
      log.push({ text: t, at: clock.now() });
      // Emma takes a little longer than the voice-off time
      return new Promise((res) => { current = res; clock.setTimeout(() => { if (current === res) { current = null; res(true); } }, lineMs(t) + 600); });
    },
    stop() { if (current) { const c = current; current = null; c(false); } },
    waitQuiet() { return clock.now() < busyUntil ? new Promise((r) => quiet.push(r)) : null; },
  };
  // "Say it again": cuts the current clip (like speech.say's interrupt) and talks for `ms`
  const replay = (ms) => { busyUntil = clock.now() + ms; speaker.stop(); clock.setTimeout(() => { for (const r of quiet.splice(0)) r(true); }, ms); };
  const story = { id: 'r', scenes: [{ background: 'meadow', narration: ['One two three four.', 'Hello there my friend.', 'Bye now.'], characters: [], timeline: [] }] };
  const events = [];
  const runner = createRunner({ story, clock, speaker, renderer: fakeRenderer(), onEvent: (e) => events.push(e) });
  runner.play();
  await clock.advance(2500 - clock.now(), 4);
  check('replay cut: the first line is still playing at 2.5 s', log.length === 1 && log[0].at === FADE_MS, JSON.stringify(log));
  replay(3000); // the child taps "Say it again" at 2.5 s; Emma talks until 5.5 s
  await clock.advance(5400 - clock.now(), 4);
  check('replay cut: the movie does not start the next line over the replay', log.length === 1, JSON.stringify(log));
  await clock.advance(1000, 4);
  check('replay cut: the next line starts once the replay is done (+ the gap)', log.length === 2 && near(log[1].at, 5500 + LINE_GAP_MS, 20), JSON.stringify(log));
  // "Say it again" tapped in the gap between two lines: the next line waits for it too
  const end2 = log[1].at + lineMs('Hello there my friend.') + 600; // the second clip ends here
  await clock.advance(end2 + 100 - clock.now(), 4);
  const tap = clock.now();
  replay(2000);
  await clock.advance(1800, 4);
  check('replay in the gap: the next line waits', log.length === 2, JSON.stringify(log));
  await clock.advance(1000, 4);
  check('replay in the gap: then it is said', log.length === 3 && near(log[2].at, tap + 2000, 20), JSON.stringify(log));
  runner.stop();
}

// The watched star: only for a movie played to its end, not one skipped with Next.
{
  const endOf = (ev) => ev.filter((e) => e.type === 'end').at(-1);
  const a = setup(STORY);
  a.runner.play();
  await a.clock.advance(120000);
  check('end: watched to the end -> complete', endOf(a.events).complete === true);
  const b = setup(STORY);
  b.runner.play();
  await b.clock.advance(1000);
  b.runner.nextScene();
  await b.clock.advance(20);
  b.runner.nextScene();
  check('end: Next past the last scene -> ended but not complete', b.runner.state === 'ended' && endOf(b.events).complete === false);
  const c = setup(STORY);
  c.runner.play();
  await c.clock.advance(1000);
  c.runner.nextScene();
  await c.clock.advance(60000);
  check('end: a skipped first scene, then the last one watched -> not complete', c.runner.state === 'ended' && endOf(c.events).complete === false);
  c.runner.restart();
  await c.clock.advance(120000);
  check('end: Again, watched in full -> complete', endOf(c.events).complete === true);
}

// A painting counts only when its ANIMAL is colored ("Your cat is in the movie!" must be true).
{
  const store = (data) => ({ get: (k, d) => (Object.hasOwn(data, k) ? data[k] : d) });
  const yours = yoursLines(COLORS);
  const moon = STORIES.stories.find((s) => s.id === 'moon-party');
  const skyOnly = readPainting(store({ picture: { animal: 'cat', background: 'meadow', fills: { 'bg:meadow:sky': '#3A7BFF' } } }));
  check('painting: only the sky colored -> no painting, no "Your cat" line', skyOnly === null && yoursLine(yours, skyOnly, moon) === null);
  check('painting: only the accessory colored -> no painting', readPainting(store({ picture: { animal: 'cat', accessory: 'balloon', fills: { 'acc:balloon:balloon': '#3A7BFF' } } })) === null);
  check('painting: another animal\'s keys do not count', readPainting(store({ picture: { animal: 'cat', fills: { 'animal:dog:body': '#3A7BFF' } } })) === null);
  const fb = readPainting(store({ picture: { animal: 'cat', fills: { 'bg:meadow:sky': '#3A7BFF' } }, previous: { animal: 'bunny', fills: { 'animal:bunny:body': '#FF4D4D' } } }));
  check('painting: an animal-less current picture falls back to the previous one', !!fb && fb.animal === 'bunny');
}

// Two walks of one character in one "with" group: the compiler splits them, the validator reports it.
{
  const sc = {
    background: 'meadow', narration: ['Hi.'],
    characters: [{ id: 'kit', animal: 'cat', x: 200, y: 560 }, { id: 'bo', animal: 'bear', x: 400, y: 560 }],
    timeline: [{ action: 'enter', who: 'kit' }, { action: 'move-to', who: 'kit', x: 450, with: 'previous' }, { action: 'move-to', who: 'bo', x: 300, with: 'previous' }],
  };
  const p = compileStory({ scenes: [sc] });
  const kinds = p.beats.map((b) => b.steps.map((s) => `${s.kind}:${s.who || ''}`).join('+')).join(',');
  check('compile: a second walk of kit in a with group starts its own beat', kinds === 'scene:,narrate:,enter:kit,move-to:kit+move-to:bo' && p.problems.length === 1, `${kinds} | ${p.problems.join('; ')}`);
  const { clock, renderer, runner } = setup({ scenes: [sc] });
  runner.play();
  let maxX = -Infinity;
  while (runner.pc < 3 && runner.state === 'playing') { await clock.advance(16); maxX = Math.max(maxX, renderer.poses.kit.x); }
  check('runner: kit walks in to its spot first (never toward 450 while entering)', maxX <= 200.5, String(maxX));
  await clock.advance(10000);
  check('runner: then it walks on to 450', runner.poseOf('kit').x === 450);
  const ids = storyIds(storyArt(ROOT));
  const r = validateStories({ schema: 'story/1', stories: [{ id: 't', title: 'T', say: 'A test!', scenes: [sc] }] }, ids);
  check('validator: one character walking twice in a with group is an error', r.errors.length === 1 && r.errors[0].includes('already moves'), r.errors.join(' | '));
  const prop = JSON.parse(JSON.stringify(PROP_STORY));
  prop.scenes[0].timeline.push({ action: 'move-to', who: 'gift', x: 300 }, { action: 'move-to', who: 'gift', x: 350, with: 'previous' });
  check('validator: a prop moving twice in a with group too', validateStories({ schema: 'story/1', stories: [prop] }, ids).errors.some((e) => e.includes('already moves')));
  const empty = { schema: 'story/1', stories: [{ id: 'e', title: 'E', say: 'A test!', scenes: [{ background: 'meadow', narration: ['Kit went out.'], characters: [{ id: 'kit', animal: 'cat', x: 200, y: 560 }], timeline: [{ action: 'enter', who: 'kit' }] }] }] };
  check('validator: narration over an empty stage (everyone walks in later) is a warning', validateStories(empty, ids).warnings.some((w) => w.includes('empty stage')));
}

// A tap hop's real-time timer is cancelled on stop (no timer left after unmount).
{
  const { clock, runner } = setup(STORY);
  runner.play();
  await clock.advance(FADE_MS + 100);
  runner.pause();
  check('poke timer: nothing pending while paused', clock.pending === 0, String(clock.pending));
  runner.poke('kit', null);
  check('poke timer: the hop has its timer', clock.pending === 1, String(clock.pending));
  runner.stop();
  check('poke timer: stop() clears it', clock.pending === 0, String(clock.pending));
}

// Reduced motion: a tap flashes the character (no hop).
{
  const { clock, renderer, runner } = setup(STORY, { reducedMotion: true });
  runner.play();
  await clock.advance(100);
  check('reduced poke: flash instead of a hop', runner.poke('kit', null) === true && renderer.log.some((l) => l[0] === 'flash' && l[1] === 'kit') && renderer.poses.kit.lift === 0);
  runner.stop();
}

// The app hidden in a real browser: speech.js stops the voice (and the stop settles) BEFORE the
// movie's pause arrives. The cut line must still be said again on return.
{
  const vis = { hidden: false };
  const { clock, speaker, runner } = setup(STORY, { mode: 'ok', isHidden: () => vis.hidden });
  runner.play();
  await clock.advance(FADE_MS + 300);
  const first = speaker.log[0] && speaker.log[0].text;
  vis.hidden = true;
  speaker.stop(); // speech.js's visibilitychange listener
  await clock.settle(); // the browser's microtask checkpoint between listeners
  runner.pause('hidden'); // story.js's listener (a no-op if the runner already paused itself)
  await clock.advance(6000);
  check('hidden (real order): paused, nothing said while away', runner.state === 'paused' && speaker.log.length === 1, `${runner.state} ${speaker.log.length}`);
  vis.hidden = false;
  runner.resume('hidden');
  await clock.advance(50);
  check('hidden (real order): back -> the cut line is said again', speaker.log.length === 2 && speaker.log[1].text === first, JSON.stringify(speaker.log.map((l) => l.text)));
  runner.stop();
}

// "Your <animal> is in the movie!" is said while that animal is on stage, for every shipped story and animal.
{
  const yours = yoursLines(COLORS);
  let pairs = 0;
  const bad = [];
  for (const st of STORIES.stories) {
    for (const a of ANIMALS.items) {
      const painting = { animal: a.id, fills: { [`animal:${a.id}:body`]: '#3A7BFF' } };
      const line = yoursLine(yours, painting, st);
      if (!line) continue;
      pairs++;
      const mine = (c) => wearsPainting(c, painting);
      const program = withIntro(compileStory(st), line, { mine });
      const { clock, speaker, renderer, runner } = setup(st, { program });
      runner.play();
      for (let i = 0; i < 8000 && !speaker.log.some((l) => l.text === line) && runner.state === 'playing'; i++) await clock.advance(16);
      const sc = program.scenes[runner.scene];
      const onStage = sc && sc.characters.filter(mine).some((c) => renderer.poses[c.id] && renderer.poses[c.id].x >= 0 && renderer.poses[c.id].x <= 600);
      if (!onStage) bad.push(`${st.id}/${a.id} (scene ${runner.scene + 1})`);
      if (speaker.log.filter((l) => l.text === line).length !== 1) bad.push(`${st.id}/${a.id} said ${speaker.log.filter((l) => l.text === line).length}x`);
      runner.stop();
    }
  }
  check(`intro: "Your <animal> is in the movie!" while it is on stage (${pairs} story/animal pairs)`, pairs >= 12 && bad.length === 0, bad.join(', '));
  const p = withIntro(compileStory(STORY), 'Your bear is in the movie!', { mine: (c) => c.animal === 'bear' });
  const at = p.beats.findIndex((b) => b.steps.some((s) => s.src && s.src.intro));
  check('intro: after the beat in which the painted animal walks in', p.beats[at - 1].steps.some((s) => s.kind === 'enter' && s.who === 'bo') && p.scenes[1].start === 9);
  const k = withIntro(compileStory(STORY), 'Your cat is in the movie!', { mine: (c) => c.animal === 'cat' });
  check('intro: right after the scene opens when the animal stands there from the start', k.beats[1].steps[0].src.intro === true);
  check('intro: no painted character -> unchanged', withIntro(compileStory(STORY), 'Your fox is in the movie!', { mine: () => false }).beats.length === compileStory(STORY).beats.length);
}

console.log(`test-story: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
