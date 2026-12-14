// Story Movie module entry (see "Module spec: Story Movie" in docs/ARCHITECTURE.md). Ages 4-12;
// watching needs no reading.
//   #/story        story picker: one tile per story (a thumbnail of its first scene, a star once
//                  watched to the end). Tapping says the story's `say`, then opens it once heard.
//   #/story/<id>   the movie: plays by itself (timeline.js runner, stage.js renderer). Top bar:
//                  Back (-> #/story) and play / pause. Panel: replay scene (yellow), the scene dots,
//                  next scene (green). Tapping a character (or a prop) makes it hop and say its
//                  line without touching the timeline. At the end: a card with Again and Stories.
// Anything else redirects (replace) to #/story.
// Content: data/stories/stories.json (story/1), colors.json (story-colors/1), props.json (props);
// the Coloring art (data/coloring). Progress: ctx.store `watched.<storyId>` = true (story.watched.*).
// Reads the child's Coloring painting READ ONLY (cast.js readPainting; ARCHITECTURE "Cross-module
// reads"): the painted animal wears the child's colors and Emma says "Your cat is in the movie!".
import { h, icon, fromMarkup, prefersReducedMotion } from '../../core/dom.js';
import { speech } from '../../core/speech.js';
import { storage } from '../../core/storage.js';
import { releaseTaps } from '../../core/tapguard.js';
import { sayOf } from '../coloring/parts.js';
import { armRig } from '../coloring/scene.js';
import { compileStory, createRunner, withIntro } from './timeline.js';
import { loadArt, readPainting, storyThumb, yoursLine, wearsPainting, STORIES_FILE } from './cast.js';
import { createStage } from './stage.js';

/** Every fixed line this module says (the stories' own lines come from the data). */
export const SAY = {
  pick: 'Pick a story to watch!',
  end: 'The end! Watch it again, or pick another story!',
};

/** Picker: a tapped tile opens its movie after its line is heard, within these bounds (ms). */
export const TILE_MIN_MS = 700;
export const TILE_MAX_MS = 4000;

const PAUSE_ICON = '<svg class="icon" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><rect x="10" y="8" width="10" height="32" rx="3" fill="currentColor"/><rect x="28" y="8" width="10" height="32" rx="3" fill="currentColor"/></svg>';
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** The stories that can be shown: an id, a `say` and at least one scene with a known background. */
export function playableStories(doc, art) {
  const bgs = new Set(art.parts.backgrounds.map((b) => b.id));
  const seen = new Set();
  const out = [];
  for (const st of isObj(doc) && Array.isArray(doc.stories) ? doc.stories : []) {
    if (!isObj(st) || typeof st.id !== 'string' || seen.has(st.id) || !Array.isArray(st.scenes)) continue;
    const program = compileStory(st);
    if (!program.scenes.length || program.scenes.some((s) => !bgs.has(s.background))) {
      console.warn(`[story] skipping story "${st.id}": a scene has no known background`);
      continue;
    }
    if (program.problems.length) console.warn(`[story] ${st.id}: ${program.problems.join('; ')}`);
    seen.add(st.id);
    out.push(st);
  }
  return out;
}

function mountPicker(root, ctx, { art, stories, painting }) {
  ctx.chrome.setBack({ icon: 'home', to: '#/', label: 'Home' });
  ctx.chrome.setActions([]);
  ctx.instruct(SAY.pick);
  let leaving = false;
  const timers = new Set();
  /** Resolves after ms (never, once the picker is gone: cleanup clears the timer). */
  const wait = (ms) => new Promise((resolve) => {
    const t = setTimeout(() => { timers.delete(t); resolve(); }, ms);
    timers.add(t);
  });
  const tiles = stories.map((st, i) => {
    const watched = ctx.store.get(`watched.${st.id}`, false) === true;
    const btn = h('button', {
      class: 'sm-tile', type: 'button', 'aria-label': `${st.title || st.id}${watched ? ' (watched)' : ''}`,
      dataset: { story: st.id, index: String(i), watched: watched ? '1' : '0' },
    },
      h('span', { class: 'sm-tile-art' }, fromMarkup(storyThumb(art, st, { painting }))),
      h('span', { class: 'sm-tile-title' }, st.title || ''),
      watched ? h('span', { class: 'sm-watched', 'aria-hidden': 'true' }, icon('star')) : null);
    btn.addEventListener('click', async () => {
      if (leaving) return;
      leaving = true;
      ctx.sound.play('select');
      btn.classList.add('is-chosen');
      // The movie opens once the line is heard (leaving the screen stops the voice): at least
      // TILE_MIN_MS for the pulse, at most TILE_MAX_MS. Voice off: after TILE_MIN_MS.
      const said = ctx.say(st.say); // voice: enumerated (data/stories/stories.json say)
      await Promise.all([Promise.race([said, wait(TILE_MAX_MS)]), wait(TILE_MIN_MS)]);
      if (ctx.isActive()) ctx.navigate(`#/story/${encodeURIComponent(st.id)}`);
    });
    return btn;
  });
  root.append(h('div', { class: 'sm-picker', dataset: { count: String(tiles.length) } }, tiles));
  return () => { timers.forEach((t) => clearTimeout(t)); timers.clear(); };
}

function mountPlayer(root, ctx, { art, story, painting }) {
  const reduced = prefersReducedMotion();
  const cleanups = [];
  ctx.chrome.setBack({ icon: 'back', to: '#/story', label: 'All stories' });

  // ---- top bar: play / pause --------------------------------------------------------------------
  const playBtn = h('button', { class: 'btn-round sm-playpause', type: 'button', 'aria-label': 'Pause' });
  ctx.chrome.setActions([playBtn]);

  // ---- stage + panel ----------------------------------------------------------------------------------
  const stageEl = h('div', { class: 'sm-stage' });
  const bigPlay = h('button', { class: 'btn-big btn-go sm-big-play', type: 'button', 'aria-label': 'Play', hidden: true }, icon('play'));
  stageEl.append(bigPlay);
  const replayBtn = h('button', { class: 'btn-round sm-btn sm-replay', type: 'button', 'aria-label': 'Replay this part' }, icon('retry'));
  const nextBtn = h('button', { class: 'btn-round sm-btn sm-next', type: 'button', 'aria-label': 'Next part' }, icon('next'));
  const dots = h('div', { class: 'sm-dots', 'aria-hidden': 'true' }, story.scenes.map(() => h('span', { class: 'sm-dot' })));
  const controls = h('div', { class: 'sm-controls' }, replayBtn, dots, nextBtn);
  const againBtn = h('button', { class: 'btn-round sm-btn sm-again', type: 'button', 'aria-label': 'Watch again' }, icon('retry'));
  const listBtn = h('button', { class: 'btn-round sm-btn sm-list', type: 'button', 'aria-label': 'All stories' }, icon('grid'));
  const endCard = h('div', { class: 'sm-end', hidden: true, role: 'group', 'aria-label': 'The end' }, againBtn, listBtn);
  // Subtitle (portrait only, story.css): the whole current line, for readers and grown-ups reading
  // aloud with the voice off. The top-bar caption beside the play button is too narrow for it on phones.
  const subtitle = h('div', { class: 'sm-sub', 'aria-hidden': 'true' });
  const player = h('div', { class: 'sm-player', dataset: { story: story.id, state: 'idle', scene: '0' } },
    h('div', { class: 'sm-stage-box' }, stageEl),
    subtitle,
    h('div', { class: 'sm-panel' }, controls, endCard));
  root.append(player);

  const stage = createStage(stageEl, { art, painting, reducedMotion: reduced });
  cleanups.push(() => stage.destroy());

  // ---- the runner ---------------------------------------------------------------------------------------
  const partOf = (list, id) => list.find((p) => p.id === id) || null;
  const speaker = {
    say: (text) => ctx.instruct(text),
    stop: () => speech.stop(),
    // a tap's line never cuts what Emma is saying (a story line, the end line)
    aside: (text) => { if (!speech.speaking) ctx.say(text); },
    // the top bar's "Say it again" cut the line: the movie waits until Emma is done
    waitQuiet: () => (speech.speaking ? new Promise((resolve) => {
      const off = speech.onChange((on) => { if (!on) { off(); resolve(true); } });
    }) : null),
  };
  let program = compileStory(story);
  // "Your cat is in the movie!" once the painted cat is on stage (not over an empty meadow)
  program = withIntro(program, yoursLine(art.yours, painting, story), { mine: (c) => wearsPainting(c, painting) });
  const runner = createRunner({
    program,
    renderer: {
      scene: (i, sc, poses) => { stage.scene(i, sc, poses); stageEl.append(bigPlay); },
      pose: (who, p) => stage.pose(who, p),
      talk: (who, on) => stage.talk(who, on),
      flash: (who) => stage.flash(who),
      end: () => stage.end(),
    },
    speaker,
    reducedMotion: reduced,
    hasArm: (who, c) => !!armRig(partOf(art.parts.animals, c.animal)),
    isActive: ctx.isActive,
    isHidden: () => document.hidden === true,
    onEvent,
  });
  cleanups.push(() => runner.stop());

  function showState(state) {
    player.dataset.state = state;
    const playing = state === 'playing';
    playBtn.replaceChildren(playing ? fromMarkup(PAUSE_ICON) : icon('play'));
    playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    // the big play button shows only when the child paused the movie
    bigPlay.hidden = !(state === 'paused' && runner.pauses.includes('user'));
  }

  function onEvent(e) {
    if (!ctx.isActive()) return;
    if (e.type === 'state') showState(e.state);
    else if (e.type === 'scene') {
      player.dataset.scene = String(e.index);
      [...dots.children].forEach((d, k) => { d.classList.toggle('is-on', k === e.index); d.classList.toggle('is-done', k < e.index); });
      controls.hidden = false;
      endCard.hidden = true;
    } else if (e.type === 'line') {
      subtitle.textContent = e.text;
    } else if (e.type === 'end') {
      // the star means "watched to the end": skipping a scene with Next does not earn it
      if (e.complete) ctx.store.set(`watched.${story.id}`, true);
      player.dataset.complete = e.complete ? '1' : '0';
      controls.hidden = true;
      endCard.hidden = false;
      releaseTaps(); // new buttons appeared without a route change
      ctx.celebrate();
      subtitle.textContent = SAY.end;
      ctx.instruct(SAY.end);
    }
  }

  // ---- controls -----------------------------------------------------------------------------------------
  const tap = (fn) => () => { ctx.sound.play('tap'); fn(); };
  playBtn.addEventListener('click', tap(() => {
    if (runner.state === 'playing') runner.pause('user');
    else runner.play();
  }));
  bigPlay.addEventListener('click', tap(() => runner.play()));
  replayBtn.addEventListener('click', tap(() => runner.replayScene()));
  nextBtn.addEventListener('click', tap(() => runner.nextScene()));
  againBtn.addEventListener('click', tap(() => runner.restart()));
  listBtn.addEventListener('click', tap(() => ctx.navigate('#/story')));

  // A tap on a character (or prop): it hops and says its line; the movie goes on.
  // A tap next to a small drawing counts too (stage.whoAt: tap boxes of at least 64 px).
  stageEl.addEventListener('click', (e) => {
    const who = stage.whoAt(e.target, { x: e.clientX, y: e.clientY });
    if (!who) return;
    const sc = program.scenes[Math.max(0, runner.scene)];
    if (!sc) return;
    let line = null;
    if (stage.isProp(who)) {
      const p = sc.props.find((x) => x.id === who);
      line = p ? sayOf(partOf(art.parts.props, p.prop)) : null;
    } else {
      const c = sc.characters.find((x) => x.id === who);
      if (c && wearsPainting(c, painting) && art.yours[c.animal]) line = art.yours[c.animal];
      else if (c) line = sayOf(partOf(art.parts.animals, c.animal));
    }
    if (runner.poke(who, line || null)) ctx.sound.play('pick');
  });

  // The app in the background pauses the movie (its own pause reason: the play button cannot undo
  // it); coming back resumes it and says the interrupted line again. screen.js repeats the caption
  // on return only for a line dropped while hidden, which the pause prevents.
  // Capture phase on window: this runs BEFORE speech.js's own document listener stops the voice,
  // so the runner knows the line was cut by the hide (a real browser lets the voice's stop settle
  // between listeners). The runner's isHidden() covers any other order.
  const onVisibility = () => {
    if (document.hidden) runner.pause('hidden');
    else runner.resume('hidden');
  };
  window.addEventListener('visibilitychange', onVisibility, true);
  cleanups.push(() => window.removeEventListener('visibilitychange', onVisibility, true));
  if (document.hidden) runner.pause('hidden');

  runner.play();
  showState(runner.state);
  return () => { for (const fn of cleanups.splice(0)) { try { fn(); } catch { /* ignore */ } } };
}

export default {
  id: 'story',

  async mount(root, ctx) {
    const [id, ...rest] = ctx.params;
    const [art, doc] = await Promise.all([loadArt(ctx.loadJSON), ctx.loadJSON(STORIES_FILE)]);
    if (!ctx.isActive()) return undefined;
    const stories = playableStories(doc, art);
    const painting = readPainting(storage.scope('coloring')); // READ ONLY
    if (id == null) return mountPicker(root, ctx, { art, stories, painting });
    const story = stories.find((s) => s.id === id);
    if (!story || rest.length) {
      ctx.navigate('#/story', { replace: true });
      return undefined;
    }
    return mountPlayer(root, ctx, { art, story, painting });
  },
};
