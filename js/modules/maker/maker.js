// Story Maker module entry (home tile id "builder", see "Module spec: Story Maker" in
// docs/ARCHITECTURE.md). Children make their own Story Movie: pick a place and up to 3 animals,
// build each scene as one strip of action cards, press Play. Loaded through the thin
// js/modules/builder/builder.js (the module id is "builder"; ctx.store is builder.*).
//   #/builder          my movies: a New movie tile and up to 6 saved movies (a thumbnail each). The
//                      top-bar trash asks for a grown-up (ctx.parentGate), then a tap deletes ONE movie
//                      (delete mode ends after it).
//   #/builder/new      the cast wizard (wizard.js), then the new movie opens in the editor. Not when
//                      6 are saved or the say lines / art did not load (nothing could be saved).
//   #/builder/<n>      saved movie n (1-6, newest first) in the editor (editor.js)
// Anything else redirects (replace) to #/builder.
// Saves: ctx.store `movies` (save.js; every movie checked with the Story Movie validator on save and
// on load, repaired or dropped, never a crash). Content: data/maker/lines.json, the Coloring art and
// the Story Movie default colors (story/cast.js loadArt).
import { h, icon, flash, fromMarkup, wait } from '../../core/dom.js';
import { releaseTaps } from '../../core/tapguard.js';
import { loadArt, storyThumb } from '../story/cast.js';
import { LINES_FILE, prepareLines } from './lines.js';
import { LIMITS, newMovie } from './model.js';
import { makeCatalog, toStory } from './convert.js';
import { readMovies, writeMovies, upsertMovie, deleteMovie } from './save.js';
import { mountWizard } from './wizard.js';
import { mountEditor } from './editor.js';
import { SAY, PLUS_SVG } from './ui.js';

const TILE_MIN_MS = 700; // a tapped movie opens once its line is heard: at least this (the pulse) ...
const TILE_MAX_MS = 4000; // ... at most this

function mountPicker(root, ctx, env) {
  const { art, cat } = env;
  let movies = env.movies;
  let leaving = false;
  let deleting = false;
  const timers = new Set();
  const pause = (ms) => new Promise((resolve) => {
    const t = setTimeout(() => { timers.delete(t); resolve(); }, ms);
    timers.add(t);
  });
  ctx.chrome.setBack({ icon: 'home', to: '#/', label: 'Home' });

  const trash = h('button', { class: 'btn-round mk-del', type: 'button', 'aria-label': 'Delete a movie (grown-ups)' }, icon('trash')); // not spoken
  const grid = h('div', { class: 'mk-picker' });
  root.append(grid);

  function render() {
    const tiles = [];
    const add = h('button', { class: 'mk-tile mk-new', type: 'button', 'aria-label': 'New movie', dataset: { full: movies.length >= LIMITS.movies || !env.canSave ? '1' : '0' } }, // not spoken
      h('span', { class: 'mk-new-plus' }, fromMarkup(PLUS_SVG)));
    add.addEventListener('click', () => {
      if (leaving || deleting) return;
      if (movies.length >= LIMITS.movies || !env.canSave) {
        // full, or the say lines / art did not load (a new movie could not be saved): stay here
        ctx.sound.play('locked');
        flash(add, 'wobble', 520);
        ctx.say(env.canSave ? SAY.full : SAY.notReady);
        return;
      }
      leaving = true;
      ctx.sound.play('tap');
      ctx.navigate('#/builder/new');
    });
    tiles.push(add);
    movies.forEach((m, i) => {
      const story = toStory(m, cat).story;
      const t = h('button', { class: 'mk-tile mk-movie', type: 'button', 'aria-label': `My movie ${i + 1}`, dataset: { slot: String(i + 1), id: m.id } }, // not spoken
        h('span', { class: 'mk-tile-art', html: storyThumb(art, story, { className: 'mk-thumb' }) }),
        h('span', { class: 'mk-tile-del', 'aria-hidden': 'true' }, icon('trash')));
      t.addEventListener('click', () => (deleting ? remove(m, t) : open(i, t)));
      tiles.push(t);
    });
    grid.replaceChildren(...tiles);
    grid.dataset.count = String(tiles.length);
    grid.classList.toggle('is-deleting', deleting);
    trash.replaceChildren(icon(deleting ? 'check' : 'trash'));
    trash.setAttribute('aria-label', deleting ? 'Done deleting' : 'Delete a movie (grown-ups)'); // not spoken
    ctx.chrome.setActions(movies.length || deleting ? [trash] : []);
  }

  async function open(i, t) {
    if (leaving) return;
    leaving = true;
    ctx.sound.play('select');
    t.classList.add('is-chosen');
    const said = ctx.say(cat.movie); // voice: enumerated (data/maker/lines.json movie)
    await Promise.all([Promise.race([said, pause(TILE_MAX_MS)]), pause(TILE_MIN_MS)]);
    if (ctx.isActive()) ctx.navigate(`#/builder/${i + 1}`);
  }

  /** One gate, one delete: delete mode ends after a movie is deleted (a child's next tap opens a movie). */
  function remove(m, t) {
    // delete from the list as saved now (another copy of the app may have changed it meanwhile)
    movies = deleteMovie(env.canSave ? readMovies(ctx.store, cat).movies : movies, m.id);
    env.movies = movies;
    if (env.canSave && !writeMovies(ctx.store, movies, cat).ok) console.warn('[maker] could not save the movies');
    ctx.sound.play('remove');
    flash(t, 'mk-poof', 380);
    deleting = false;
    render();
    ctx.instruct(SAY.pick, { speak: false });
  }

  trash.addEventListener('click', async () => {
    if (leaving) return;
    ctx.sound.play('tap');
    if (deleting) {
      deleting = false;
      render();
      ctx.instruct(SAY.pick, { speak: false });
      return;
    }
    const ok = await ctx.parentGate();
    if (!ctx.isActive() || !ok) return;
    deleting = true;
    render();
    releaseTaps();
    ctx.instruct(SAY.deleteMode);
  });

  render();
  ctx.instruct(SAY.pick);
  return () => { timers.forEach((t) => clearTimeout(t)); timers.clear(); };
}

/**
 * The art, the say lines and the saved movies (repaired). A repaired list is written back once, so a
 * repaired movie keeps the id it got (the editor's save re-reads the list and matches by id) --
 * never with a half-loaded catalog.
 */
async function loadEnv(ctx) {
  const [art, linesDoc] = await Promise.all([
    loadArt(ctx.loadJSON),
    ctx.loadJSON(LINES_FILE).catch((err) => { console.warn('[maker] no say lines', err); return null; }),
  ]);
  const lines = prepareLines(linesDoc);
  const cat = makeCatalog({ animals: art.parts.animals, accessories: art.parts.accessories, backgrounds: art.parts.backgrounds, lines });
  const saved = readMovies(ctx.store, cat);
  // Never write over the saves with a half-loaded catalog (it would drop every movie it cannot check).
  const canSave = cat.animals.length > 0 && cat.backgrounds.length > 0 && cat.accessories.length > 0 && cat.lines.size > 0;
  if (saved.dropped || saved.fixed.length) {
    console.warn('[maker] repaired the saved movies', saved);
    if (canSave && ctx.isActive() && !writeMovies(ctx.store, saved.movies, cat).ok) console.warn('[maker] could not save the repaired movies');
  }
  return { art, cat, lines, movies: saved.movies, canSave };
}

export default {
  id: 'builder',

  async mount(root, ctx) {
    const [first, ...rest] = ctx.params;
    const env = await loadEnv(ctx);
    if (!ctx.isActive()) return undefined;
    const home = () => { ctx.navigate('#/builder', { replace: true }); return undefined; };
    if (first == null) return mountPicker(root, ctx, env);
    if (rest.length) return home();
    if (first === 'new') {
      // !canSave: the new movie could not be stored, and #/builder/1 would open another one
      if (env.movies.length >= LIMITS.movies || !env.canSave) return home();
      let done = false;
      mountWizard(root, ctx, env, async (choice) => {
        if (done || !ctx.isActive()) return;
        done = true;
        const movie = newMovie(choice);
        const res = upsertMovie(readMovies(ctx.store, env.cat).movies, movie);
        if (res.action === 'full') { home(); return; }
        env.movies = res.movies;
        if (!writeMovies(ctx.store, env.movies, env.cat).ok) console.warn('[maker] could not save the movies');
        await wait(0);
        if (ctx.isActive()) ctx.navigate(`#/builder/${env.movies.indexOf(movie) + 1}`, { replace: true });
      });
      return undefined;
    }
    const n = /^[1-9]$/.test(first) ? Number(first) : 0;
    if (!n || !env.movies[n - 1]) return home();
    return mountEditor(root, ctx, env, n - 1);
  },
};
