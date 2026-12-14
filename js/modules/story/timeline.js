// Story Movie timeline: a story/1 story compiled into a PROGRAM of beats, and a RUNNER that plays
// it step by step. PURE and UI-free: time, speech and drawing are injected, so tools/test-story.mjs
// runs it with a fake clock, and Story Maker (planned) can reuse it for children's own movies.
//
// Props (scene `props`: a ball, a kite ...) share the `who` names with the characters; they can
// move-to, jump, appear and disappear (PROP_ACTIONS); enter, wave and say are for characters.
//
// Program: { id, scenes: [{ index, id, background, characters, props, narration, timeline, start }],
//            beats: [{ scene, steps: [step, ...] }], problems: [string] }
//   Each scene starts with a beat holding one { kind: 'scene' } step, then one beat per narration
//   line ({ kind: 'narrate', text }), then one beat per timeline action; an action with
//   "with": "previous" joins the beat before it (all its steps start together; the beat ends when
//   the slowest one does). A beat never holds two spoken lines, nor two walks (enter / move-to) of
//   one character or prop: such an action starts its own beat (and is listed in `problems`). Every step keeps `src`
//   ({ scene, action } or { scene, narration }) so a builder can light up the card that is running.
//
// Runner: createRunner({ story | program, renderer, speaker, clock, ... }) -> runner (see below).
//   renderer (all optional):  scene(index, scene, poses)  draw a scene's background + cast at poses
//                             pose(who, pose)             move one character (motion.js poses)
//                             talk(who | null, on)        speech bubble on/off (null = narrator)
//                             end()                       the movie finished
//                             flash(who)                  a tap under reduced motion (no hop): a still highlight
//   speaker:  say(text, { who, kind }) -> Promise<boolean>  true = heard to the end
//             stop()                                     cut the current line (pause, skip)
//             aside(text)                                a tap-on-a-character line (optional)
//             waitQuiet() -> Promise | null              (optional) when another voice is talking
//                         (the top bar's "say it again", a tap's line): resolves once it is quiet;
//                         null = quiet now. Asked before every line (the runner waits, up to
//                         LINE_MAX_MS) and when a line ends unheard without a pause (cut by that
//                         voice: the runner waits for it instead of talking over it).
//   clock:    { now(), setTimeout(fn, ms), clearTimeout(id), frame(fn) -> cancel }  (browserClock())
// Timing never depends on the voice: a line that is not heard (voice off, clip failed, app hidden)
// still takes lineMs(text); a line that never ends is cut after a safety limit. Pausing stops the
// voice and freezes every walk, hop and wait; on resume the interrupted line is said again. A line
// cut by another voice (speaker.waitQuiet) waits for that voice to finish before the movie goes on.
import {
  initialPoses, motionFor, bounceMotion, hopMotion, composePose, lineMs, walkMs,
  FADE_MS, LINE_GAP_MS, LINE_MAX_MS, HOP_MS, WAVE_MS, REDUCED_BEAT_MS, POP_MS, PROP_HOP_SIZE,
} from './motion.js';

export const FORMAT = 'story/1';
export const ACTIONS = ['enter', 'move-to', 'jump', 'wave', 'say', 'wait', 'appear', 'disappear'];
/** Which actions a prop (scene `props`) can do; the others are for characters only. */
export const PROP_ACTIONS = ['move-to', 'jump', 'appear', 'disappear'];
const SPOKEN = new Set(['say', 'narrate']);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const text = (v) => (typeof v === 'string' ? v.trim() : '');

/** Compile one story (an item of a story/1 file's `stories`) into a program. Never throws. */
export function compileStory(story) {
  const problems = [];
  const scenes = [];
  const beats = [];
  const st = isObj(story) ? story : {};
  arr(st.scenes).forEach((sc, si) => {
    if (!isObj(sc)) { problems.push(`scene ${si + 1}: not an object`); return; }
    const index = scenes.length;
    const characters = arr(sc.characters).filter((c) => isObj(c) && typeof c.id === 'string' && typeof c.animal === 'string');
    const props = arr(sc.props).filter((p) => isObj(p) && typeof p.id === 'string' && typeof p.prop === 'string');
    const cast = new Set(characters.map((c) => c.id));
    const things = new Set(props.map((p) => p.id));
    const scene = {
      index, id: typeof sc.id === 'string' ? sc.id : null, background: typeof sc.background === 'string' ? sc.background : null,
      characters, props, narration: arr(sc.narration).map(text).filter(Boolean), timeline: arr(sc.timeline).filter(isObj), start: beats.length,
    };
    scenes.push(scene);
    beats.push({ scene: index, steps: [{ kind: 'scene', scene: index }] });
    scene.narration.forEach((t, k) => beats.push({ scene: index, steps: [{ kind: 'narrate', text: t, src: { scene: index, narration: k } }] }));
    let first = true;
    const MOVES = new Set(['enter', 'move-to']);
    arr(sc.timeline).forEach((a, ai) => {
      const where = `scene ${si + 1} timeline[${ai}]`;
      if (!isObj(a) || !ACTIONS.includes(a.action)) { problems.push(`${where}: unknown action`); return; }
      if (a.action !== 'wait') {
        const isProp = things.has(a.who);
        if (!cast.has(a.who) && !isProp) { problems.push(`${where}: who "${a.who}" is not in the scene`); return; }
        if (isProp && !PROP_ACTIONS.includes(a.action)) { problems.push(`${where}: a prop cannot ${a.action}`); return; }
        if (!isProp && (a.action === 'appear' || a.action === 'disappear')) { problems.push(`${where}: only props can ${a.action}`); return; }
      }
      if (a.action === 'say' && !text(a.text)) { problems.push(`${where}: say without text`); return; }
      const step = { ...a, kind: a.action, src: { scene: index, action: ai } };
      delete step.action;
      delete step.with;
      if (step.kind === 'say') step.text = text(a.text);
      const prev = beats[beats.length - 1];
      const joins = a.with === 'previous' && !first;
      const twoLines = step.kind === 'say' && prev.steps.some((s) => SPOKEN.has(s.kind));
      // two walks of one character (or one prop) at once would fight over its x / y: the second waits
      const twoWalks = MOVES.has(step.kind) && prev.steps.some((s) => MOVES.has(s.kind) && s.who === step.who);
      if (joins && twoLines) problems.push(`${where}: two lines at once; the second waits its turn`);
      if (joins && twoWalks) problems.push(`${where}: "${step.who}" already moves in this group; this move waits its turn`);
      if (joins && !twoLines && !twoWalks) prev.steps.push(step);
      else beats.push({ scene: index, steps: [step] });
      first = false;
    });
  });
  return { id: typeof st.id === 'string' ? st.id : null, scenes, beats, problems };
}

/** How long one step takes when nothing is heard (the voice-off running time). */
export function stepMs(step, { reduced = false } = {}) {
  switch (step.kind) {
    case 'scene': return reduced ? 0 : FADE_MS;
    case 'narrate': case 'say': return lineMs(step.text) + LINE_GAP_MS;
    case 'wait': return Math.round(Math.max(0, Number(step.seconds) || 0) * 1000);
    case 'enter': case 'move-to': return reduced ? REDUCED_BEAT_MS : walkMs(step);
    case 'jump': return reduced ? REDUCED_BEAT_MS : HOP_MS * Math.max(1, Math.min(3, Math.round(Number(step.times) || 1)));
    case 'wave': return reduced ? REDUCED_BEAT_MS : WAVE_MS * Math.max(1, Math.min(3, Math.round(Number(step.times) || 2)));
    case 'appear': case 'disappear': return reduced ? REDUCED_BEAT_MS : POP_MS;
    default: return 0;
  }
}

/**
 * The program with one extra narrator line (e.g. "Your cat is in the movie!"). Pure: returns a new
 * program; the starts of the scenes after it shift by one beat.
 * Without `mine` the line comes right after the first scene opens. With `mine(character)` it comes
 * when the first such character is on stage: right after its scene opens (before the narration)
 * when it stands there from the start, else right after the beat in which it walks in (enter).
 * No character matches -> the program unchanged.
 */
export function withIntro(program, line, { mine } = {}) {
  const t = text(line);
  if (!t || !program || !program.scenes.length) return program;
  let scene = program.scenes[0];
  let at = scene.start + 1;
  if (typeof mine === 'function') {
    scene = program.scenes.find((s) => s.characters.some((c) => mine(c)));
    if (!scene) return program;
    const end = program.scenes[scene.index + 1] ? program.scenes[scene.index + 1].start : program.beats.length;
    const ids = scene.characters.filter((c) => mine(c)).map((c) => c.id);
    const enterAt = (id) => {
      for (let k = scene.start; k < end; k++) if (program.beats[k].steps.some((s) => s.kind === 'enter' && s.who === id)) return k;
      return -1;
    };
    const entries = ids.map(enterAt);
    at = entries.some((k) => k < 0) ? scene.start + 1 : Math.min(...entries) + 1;
  }
  const beats = program.beats.slice();
  beats.splice(at, 0, { scene: scene.index, steps: [{ kind: 'narrate', text: t, src: { scene: scene.index, intro: true } }] });
  const scenes = program.scenes.map((s) => (s.index <= scene.index ? s : { ...s, start: s.start + 1 }));
  return { ...program, scenes, beats };
}

/** Estimated running time: { total, scenes: [ms per scene] } (lines timed by lineMs). */
export function estimateMs(program, opts = {}) {
  const scenes = program.scenes.map(() => 0);
  for (const b of program.beats) scenes[b.scene] += Math.max(0, ...b.steps.map((s) => stepMs(s, opts)));
  return { total: scenes.reduce((a, b) => a + b, 0), scenes };
}

/** The real clock (browser). */
export function browserClock() {
  return {
    now: () => performance.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
    frame: (fn) => {
      const id = requestAnimationFrame(fn);
      return () => cancelAnimationFrame(id);
    },
  };
}

/**
 * Play a story. Options:
 *   story | program   a story/1 story, or compileStory()'s result
 *   renderer, speaker, clock   see the header
 *   reducedMotion     still poses, no fades (prefers-reduced-motion)
 *   hasArm(who, c)    false when that character's animal has no arm rig (waving then rocks the body)
 *   isActive()        false once the screen is gone: the runner stops itself (checked after every await)
 *   isHidden()        true while the app is in the background: a line that ends unheard then counts
 *                     as cut by the hide (pause 'hidden'; said again on return), whichever of the
 *                     voice stop and the pause comes first
 *   onEvent(e)        { type: 'state', state } | { type: 'scene', index } | { type: 'beat', pc, beat }
 *                     | { type: 'line', who, text } | { type: 'end', complete }
 *                     complete = every scene was played to its end (not skipped with nextScene)
 *   stepMode          pause (reason 'step') after every beat; step() plays the next one
 *
 * Runner: play() start / resume / replay after the end   pause(reason) / resume(reason)
 *   ('user' = the pause button, 'hidden' = app in the background; it plays only with no reason left)
 *   replayScene()  nextScene()  goToScene(i)  restart()  step()  poke(who, text)  stop()
 *   read-only: state ('idle' | 'playing' | 'paused' | 'ended' | 'stopped'), scene, pc, program,
 *   pauses (reasons), poseOf(who)
 */
export function createRunner({
  story, program, renderer = {}, speaker = {}, clock = browserClock(), reducedMotion = false,
  hasArm = () => true, isActive = () => true, isHidden = () => false, onEvent = () => {}, stepMode = false,
} = {}) {
  const prog = program || compileStory(story);
  const R = renderer || {};
  const S = speaker || {};
  let state = 'idle';
  let gen = 0;
  let pc = 0;
  let sceneIndex = -1;
  const pauses = new Set();
  let played = 0; // ms of unpaused time before `since`
  let since = 0;
  let epoch = 0; // bumped by every pause: a line spoken across a pause is said again
  let waiters = new Set(); // { target, resolve }
  let resumeWaiters = new Set();
  let timer = null;
  let frameCancel = null;
  let chars = new Map(); // who -> { c, base, running: Set<{ at, start, dur, real }> }
  let talking; // who (or null = narrator) whose bubble is on; undefined = nobody
  let lineOn = false;
  const realTimers = new Map(); // tap hops (real time): timer id -> resolve
  const doneScenes = new Set(); // scenes played to their last beat (the 'end' event's `complete`)

  const emit = (type, data = {}) => { try { onEvent({ type, ...data }); } catch { /* a listener never breaks the movie */ } };
  const running = () => state === 'playing' && pauses.size === 0;
  const ptime = () => (running() ? played + (clock.now() - since) : played);
  const setState = (s) => { if (state !== s) { state = s; emit('state', { state: s }); } };

  function live(myGen) {
    if (myGen !== gen || state === 'stopped') return false;
    if (!isActive()) { stop(); return false; }
    return true;
  }

  // ---- pausable time -------------------------------------------------------------------------
  function arm() {
    if (timer != null) { clock.clearTimeout(timer); timer = null; }
    if (!running() || !waiters.size) return;
    let min = Infinity;
    for (const w of waiters) min = Math.min(min, w.target);
    const wait = min - ptime();
    if (wait <= 0) { flush(); return; }
    timer = clock.setTimeout(() => { timer = null; flush(); }, Math.ceil(wait));
  }
  function flush() {
    const now = ptime();
    for (const w of [...waiters]) if (w.target <= now + 0.5) { waiters.delete(w); w.resolve(true); }
    arm();
  }
  /** Resolves true after `ms` of PLAYING time (pauses stretch it), false if cancelled. */
  function sleepHandle(ms) {
    let w;
    const promise = new Promise((resolve) => { w = { target: ptime() + Math.max(0, ms), resolve }; });
    waiters.add(w);
    arm();
    return { promise, cancel: () => { if (waiters.delete(w)) w.resolve(false); } };
  }
  const sleep = (ms) => sleepHandle(ms).promise;
  const sleepUntil = (t) => sleep(t - ptime());
  /** Resolves true when playing (at once if already), false if cancelled first. */
  function whenRunning(myGen) {
    if (!live(myGen)) return Promise.resolve(false);
    if (running()) return Promise.resolve(true);
    return new Promise((resolve) => resumeWaiters.add(resolve)).then((ok) => ok && live(myGen));
  }
  function cancelAll() {
    gen++;
    if (timer != null) { clock.clearTimeout(timer); timer = null; }
    const ws = waiters;
    const rs = resumeWaiters;
    waiters = new Set();
    resumeWaiters = new Set();
    for (const w of ws) w.resolve(false);
    for (const r of rs) r(false);
    for (const [id, resolve] of [...realTimers]) { clock.clearTimeout(id); resolve(false); }
    realTimers.clear();
    for (const ch of chars.values()) ch.running.clear();
    if (talking !== undefined) { try { R.talk?.(talking, false); } catch { /* ignore */ } talking = undefined; }
    if (lineOn) { lineOn = false; try { S.stop?.(); } catch { /* ignore */ } }
  }

  // ---- drawing ---------------------------------------------------------------------------------
  function renderWho(who) {
    const ch = chars.get(who);
    if (!ch) return;
    const now = clock.now();
    const pt = ptime();
    const list = [...ch.running].map((r) => ({ at: r.at, t: Math.min(0.999, Math.max(0, ((r.real ? now : pt) - r.start) / r.dur)) }));
    try { R.pose?.(who, composePose(ch.base, list)); } catch { /* the renderer never breaks the movie */ }
  }
  function ensureFrames() {
    if (frameCancel || state === 'stopped') return;
    let need = false;
    for (const ch of chars.values()) for (const r of ch.running) if (r.real || running()) need = true;
    if (!need) return;
    frameCancel = clock.frame(() => {
      frameCancel = null;
      if (state === 'stopped') return;
      if (!isActive()) { stop(); return; }
      for (const [who, ch] of chars) if (ch.running.size) renderWho(who);
      ensureFrames();
    });
  }
  /** Run a motion on a character; resolves when it ends (false if cancelled). Commits x, y, facing. */
  async function animate(who, motion, { real = false } = {}) {
    const ch = chars.get(who);
    if (!ch || !motion) return true;
    const commit = () => {
      const o = motion.at(1) || {};
      if (o.x != null) ch.base.x = o.x;
      if (o.y != null) ch.base.y = o.y;
      if (o.facing) ch.base.facing = o.facing;
      if (o.show != null) ch.base.show = o.show;
    };
    if (!(motion.duration > 0)) { commit(); renderWho(who); return true; }
    const r = { at: motion.at, start: real ? clock.now() : ptime(), dur: motion.duration, real };
    ch.running.add(r);
    ensureFrames();
    let ok;
    if (real) {
      ok = await new Promise((resolve) => {
        const id = clock.setTimeout(() => { realTimers.delete(id); resolve(true); }, motion.duration);
        realTimers.set(id, resolve);
      });
    } else ok = await sleep(motion.duration);
    if (!ch.running.delete(r)) return false; // cancelled (scene change, stop)
    if (ok) commit();
    if (chars.get(who) === ch) renderWho(who);
    return ok;
  }

  // ---- steps -------------------------------------------------------------------------------------
  function enterScene(i) {
    sceneIndex = i;
    const scene = prog.scenes[i];
    const poses = initialPoses(scene);
    chars = new Map([
      ...scene.characters.map((c) => [c.id, { c, base: { ...poses[c.id] }, running: new Set() }]),
      ...(scene.props || []).map((p) => [p.id, { c: { ...p, prop: true }, base: { ...poses[p.id] }, running: new Set() }]),
    ]);
    try { R.scene?.(i, scene, poses); } catch { /* ignore */ }
    emit('scene', { index: i });
  }

  /** speaker.waitQuiet() as a promise that never rejects, or null when nobody else is talking. */
  function quietPromise() {
    let q = null;
    try { q = S.waitQuiet ? S.waitQuiet() : null; } catch { q = null; }
    return q ? Promise.resolve(q).then(() => true, () => true) : null;
  }

  async function speak(step, myGen) {
    const who = step.kind === 'say' ? step.who : null;
    let waited = false;
    for (;;) {
      if (!(await whenRunning(myGen))) return false;
      // Another voice is talking ("say it again" tapped between lines, a tap's line): let it
      // finish (up to LINE_MAX_MS of playing time) rather than cut it off.
      if (!waited) {
        waited = true;
        const busy = quietPromise();
        if (busy) {
          const cap = sleepHandle(LINE_MAX_MS);
          await Promise.race([busy, cap.promise]);
          cap.cancel();
          if (!live(myGen)) return false;
          continue;
        }
      }
      const myEpoch = epoch;
      const t0 = ptime();
      const min = lineMs(step.text);
      talking = who;
      lineOn = true;
      try { R.talk?.(who, true); } catch { /* ignore */ }
      emit('line', { who, text: step.text });
      if (who) animate(who, bounceMotion({ size: chars.get(who)?.c.size, reduced: reducedMotion }));
      const guard = sleepHandle(min * 3 + 4000); // a line that never ends is cut here
      let said;
      try {
        said = Promise.resolve(S.say ? S.say(step.text, { who, kind: step.kind }) : false).then((v) => v === true, () => false);
      } catch { said = Promise.resolve(false); }
      const limit = guard.promise.then((g) => (g ? 'timeout' : false));
      let ok = await Promise.race([said, limit]);
      if (!live(myGen)) { guard.cancel(); return false; }
      // Cut while the app went to the background (the voice may stop before the pause arrives):
      // a pause like any other, so the line is said again on return.
      if (ok !== true && epoch === myEpoch && running() && isHidden()) pause('hidden');
      // Cut by another voice (the top bar's "say it again"): let it finish before going on.
      if (ok === false && epoch === myEpoch && running()) {
        const quiet = quietPromise();
        if (quiet) {
          ok = await Promise.race([quiet.then(() => true), limit]);
          if (!live(myGen)) { guard.cancel(); return false; }
        }
      }
      guard.cancel();
      lineOn = false;
      if (ok === 'timeout') { try { S.stop?.(); } catch { /* ignore */ } ok = false; }
      if (epoch !== myEpoch) { // paused while speaking: say the whole line again after resume
        try { R.talk?.(who, false); } catch { /* ignore */ }
        talking = undefined;
        continue;
      }
      if (!ok && !(await sleepUntil(t0 + min))) return false; // not heard: still give it its time
      try { R.talk?.(who, false); } catch { /* ignore */ }
      talking = undefined;
      return sleep(LINE_GAP_MS);
    }
  }

  async function exec(step, myGen) {
    switch (step.kind) {
      case 'scene':
        enterScene(step.scene);
        return sleep(reducedMotion ? 0 : FADE_MS);
      case 'narrate':
      case 'say':
        return speak(step, myGen);
      case 'wait':
        return sleep(stepMs(step));
      default: {
        const ch = chars.get(step.who);
        if (!ch) return true;
        const m = motionFor(step, ch.c, ch.base, { hasArm: ch.c.prop || hasArm(step.who, ch.c) !== false, reduced: reducedMotion });
        return animate(step.who, m);
      }
    }
  }

  // The first beat starts synchronously when playing, so play() / replayScene() / nextScene() draw
  // the scene at once.
  async function run(myGen) {
    while (pc < prog.beats.length) {
      if (running() ? !live(myGen) : !(await whenRunning(myGen))) return;
      const beat = prog.beats[pc];
      emit('beat', { pc, beat });
      await Promise.all(beat.steps.map((s) => exec(s, myGen)));
      if (!live(myGen)) return;
      pc++;
      if (pc >= prog.beats.length || prog.beats[pc].scene !== beat.scene) doneScenes.add(beat.scene);
      if (stepMode && pc < prog.beats.length) pause('step');
    }
    finish();
  }

  function finish() {
    cancelAll();
    pc = prog.beats.length;
    setState('ended');
    try { R.end?.(); } catch { /* ignore */ }
    emit('end', { complete: prog.scenes.every((s) => doneScenes.has(s.index)) });
  }

  // ---- controls ----------------------------------------------------------------------------------
  // Internal state is idle | playing | ended | stopped; "paused" = playing with a pause reason left
  // (the `state` getter and the 'state' events report it as 'paused').
  function start(beat) {
    const t = ptime();
    cancelAll();
    pauses.delete('user');
    pauses.delete('step');
    played = t;
    since = clock.now();
    pc = Math.max(0, Math.min(beat, prog.beats.length));
    state = 'playing';
    emit('state', { state: pauses.size ? 'paused' : 'playing' });
    run(gen);
  }

  function pause(reason = 'user') {
    if (state === 'ended' || state === 'stopped') return;
    const was = running();
    if (was) played = ptime();
    pauses.add(reason); // also before play(): e.g. the app is already hidden
    if (!was) return;
    epoch++;
    if (timer != null) { clock.clearTimeout(timer); timer = null; }
    if (lineOn) { lineOn = false; try { S.stop?.(); } catch { /* ignore */ } }
    emit('state', { state: 'paused' });
  }

  function resume(reason = 'user') {
    if (!pauses.delete(reason) || state !== 'playing' || pauses.size) return;
    since = clock.now();
    const rs = resumeWaiters;
    resumeWaiters = new Set();
    for (const r of rs) r(true);
    arm();
    ensureFrames();
    emit('state', { state: 'playing' });
  }

  function goToScene(i) {
    if (state === 'stopped' || !prog.scenes.length) return;
    if (i >= prog.scenes.length) { finish(); return; }
    start(prog.scenes[Math.max(0, i)].start);
  }

  function stop() {
    if (state === 'stopped') return;
    cancelAll();
    if (frameCancel) { frameCancel(); frameCancel = null; }
    chars = new Map();
    setState('stopped');
  }

  return {
    get state() { return state === 'playing' && pauses.size ? 'paused' : state; },
    get scene() { return sceneIndex; },
    get pc() { return pc; },
    get pauses() { return [...pauses]; },
    get program() { return prog; },
    /** Start (or, when paused, resume; after the end, play again from the start). */
    play() {
      if (state === 'idle' || state === 'ended') start(0);
      else if (state === 'playing') { resume('user'); resume('step'); }
    },
    pause,
    resume,
    /** Single-step mode: play the next beat, then pause again. */
    step() { if (state === 'playing') resume('step'); },
    replayScene() { goToScene(Math.max(0, sceneIndex)); },
    nextScene() { goToScene(sceneIndex + 1); },
    goToScene,
    restart() { goToScene(0); },
    /**
     * A tap on a character (or a prop): it hops, and says `text` (aside) unless a line is being
     * spoken. Never changes the timeline. Returns false when it is not on stage (or a hidden prop).
     * Reduced motion: no hop; renderer.flash(who) shows a still highlight instead.
     */
    poke(who, line) {
      if (state === 'stopped' || !chars.has(who)) return false;
      const ch = chars.get(who);
      if (ch.c.prop && !(Number(ch.base.show) > 0)) return false;
      if (reducedMotion) { try { R.flash?.(who); } catch { /* ignore */ } } else animate(who, hopMotion(1, { size: ch.c.prop ? PROP_HOP_SIZE : ch.c.size }), { real: true });
      if (line && !lineOn) { try { S.aside?.(line); } catch { /* ignore */ } }
      return true;
    },
    stop,
    poseOf(who) {
      const ch = chars.get(who);
      return ch ? { ...ch.base } : null;
    },
  };
}
