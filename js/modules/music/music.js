// Loop Band module entry (see "Module spec: Loop Band" in docs/ARCHITECTURE.md). Children make a
// music loop: four instruments (drum, clap, bass, bells), each an 8-step pattern. A tap turns an
// instrument on or off (layering), the dice gives it a new ready-made pattern, and the pattern button
// opens its 8 step pads. Everything is in one scale on one beat grid, so it always sounds like music.
//   #/music        my songs: a New song tile and up to 6 saved songs (a dot picture each). The top-bar
//                  trash asks for a grown-up (ctx.parentGate), then a tap deletes ONE song.
//   #/music/<n>    saved song n (1-6, newest first): the band, Play / Stop, the speed
// Anything else redirects (replace) to #/music.
// Saves: ctx.store `songs` (model.js; repaired on every read, never a crash). Content: data/music/band.json.
import { h, icon, flash, fromMarkup } from '../../core/dom.js';
import { releaseTaps } from '../../core/tapguard.js';
import { audioContext } from '../../core/sound.js';
import {
  BAND_FILE, LAYERS, STEPS, LIMITS, kindOf, prepareBand, rollPreset, newSong, readSongs, writeSongs,
  upsertSong, deleteSong, layersOn, hitsAt, tapStep, stepSeconds, nextTempo, advance,
} from './model.js';
import { createSynth } from './synth.js';
import { instrumentSVG, tempoSVG, PLUS_SVG, EDIT_SVG, songThumb, padSVG } from './art.js';

/** Every fixed line Loop Band says. */
export const SAY = {
  pick: 'Make a new song, or pick one of yours!',
  full: 'No room for a new song. Ask a grown-up!',
  deleteMode: 'Tap a song to throw it away.',
  band: 'Tap a sound to turn it on. Then press play!',
  editHit: 'Tap the squares to make your own beat!',
  editNotes: 'Tap a square. Tap again to go higher!',
  nothingOn: 'Turn on a sound first!',
  hintOn: 'Tap the glowing drum!',
  whole: 'The whole band is playing!',
  noSound: 'This device cannot play music here.',
  on: { drum: 'Drum!', clap: 'Clap!', bass: 'Bass!', bells: 'Bells!' },
  tempo: { slow: 'Slow and steady!', medium: 'Just right!', fast: 'Super fast!' },
};

const SAVE_MS = 300;
const LOOKAHEAD = 0.12; // seconds of music scheduled ahead of the audio clock
const TICK_MS = 25;

/** The loop player: schedules the song on the audio clock and reports the step being heard. */
function createPlayer(synth, getSong, onStep) {
  let timer = null;
  let raf = 0;
  let next = null;
  let queue = [];
  const tick = () => {
    const song = getSong();
    const r = advance(next, synth.now + LOOKAHEAD, stepSeconds(song.tempo));
    next = r.next;
    for (const d of r.due) {
      for (const hit of hitsAt(song, d.step)) synth.play(hit.id, hit.value, d.time);
      queue.push(d);
    }
  };
  const frame = () => {
    const now = synth.now;
    let last = null;
    while (queue.length && queue[0].time <= now) last = queue.shift();
    if (last) onStep(last.step);
    raf = requestAnimationFrame(frame);
  };
  return {
    get playing() { return !!timer; },
    start() {
      if (timer) return;
      synth.resume();
      next = { time: synth.now + 0.08, step: 0 };
      queue = [];
      tick();
      timer = setInterval(tick, TICK_MS);
      raf = requestAnimationFrame(frame);
    },
    stop() {
      if (!timer) return;
      clearInterval(timer);
      cancelAnimationFrame(raf);
      timer = null;
      queue = [];
      onStep(-1);
    },
  };
}

// ---- my songs -----------------------------------------------------------------------------------

function mountPicker(root, ctx, env) {
  let songs = env.songs;
  let leaving = false;
  let deleting = false;
  ctx.chrome.setBack({ icon: 'home', to: '#/', label: 'Home' });
  const trash = h('button', { class: 'btn-round lb-del', type: 'button', 'aria-label': 'Delete a song (grown-ups)' }, icon('trash')); // not spoken
  const grid = h('div', { class: 'lb-picker' });
  root.append(grid);

  function render() {
    const full = songs.length >= LIMITS.songs;
    const add = h('button', { class: 'lb-tile lb-new', type: 'button', 'aria-label': 'New song', dataset: { full: full ? '1' : '0' } }, // not spoken
      h('span', { class: 'lb-new-plus' }, fromMarkup(PLUS_SVG)));
    add.addEventListener('click', () => {
      if (leaving || deleting) return;
      if (songs.length >= LIMITS.songs) {
        ctx.sound.play('locked');
        flash(add, 'wobble', 520);
        ctx.say(SAY.full);
        return;
      }
      const song = newSong(env.band);
      const res = upsertSong(readSongs(ctx.store).songs, song);
      if (res.action === 'full') { songs = res.songs; render(); ctx.say(SAY.full); return; }
      leaving = true;
      env.songs = res.songs;
      if (!writeSongs(ctx.store, res.songs).ok) console.warn('[music] could not save the songs');
      ctx.sound.play('pick');
      ctx.navigate(`#/music/${res.songs.indexOf(song) + 1}`);
    });
    const tiles = [add, ...songs.map((s, i) => {
      const t = h('button', { class: 'lb-tile lb-song', type: 'button', 'aria-label': `My song ${i + 1}`, dataset: { slot: String(i + 1), id: s.id } }, // not spoken
        h('span', { class: 'lb-tile-art', html: songThumb(s, env.band) }),
        h('span', { class: 'lb-tile-del', 'aria-hidden': 'true' }, icon('trash')));
      t.addEventListener('click', () => {
        if (leaving) return;
        if (deleting) { remove(s, t); return; }
        leaving = true;
        ctx.sound.play('select');
        ctx.navigate(`#/music/${i + 1}`);
      });
      return t;
    })];
    grid.replaceChildren(...tiles);
    grid.dataset.count = String(tiles.length);
    grid.classList.toggle('is-deleting', deleting);
    trash.replaceChildren(icon(deleting ? 'check' : 'trash'));
    trash.setAttribute('aria-label', deleting ? 'Done deleting' : 'Delete a song (grown-ups)'); // not spoken
    ctx.chrome.setActions(songs.length || deleting ? [trash] : []);
  }

  /** One gate, one delete (like Story Maker): delete mode ends after a song is deleted. */
  function remove(s, t) {
    songs = deleteSong(readSongs(ctx.store).songs, s.id);
    env.songs = songs;
    if (!writeSongs(ctx.store, songs).ok) console.warn('[music] could not save the songs');
    ctx.sound.play('remove');
    flash(t, 'lb-poof', 380);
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
}

// ---- the band -----------------------------------------------------------------------------------

function mountBand(root, ctx, env, index) {
  const { band } = env;
  let song = env.songs[index];
  const synth = createSynth(audioContext());
  let saveTimer = null;
  let editing = null; // the layer id whose pads are open
  let misses = 0; // Play with nothing on, in a row (the second one lights the drum)

  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = null;
    // replace this song by id in the list as saved now (another copy of the app may have changed it)
    const res = upsertSong(readSongs(ctx.store).songs, song);
    if (res.action === 'full') return;
    env.songs = res.songs;
    if (!writeSongs(ctx.store, res.songs).ok) console.warn('[music] could not save the song');
  };
  const change = (next) => {
    song = { ...next, updated: Date.now() };
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, SAVE_MS);
  };

  // --- top bar: Play / Stop and the speed
  const playBtn = h('button', { class: 'btn-round lb-play', type: 'button', 'aria-label': 'Play' }, icon('play')); // not spoken
  const tempoBtn = h('button', { class: 'btn-round lb-tempo', type: 'button', 'aria-label': 'Speed', dataset: { tempo: song.tempo } }, fromMarkup(tempoSVG(song.tempo))); // not spoken
  ctx.chrome.setBack({ icon: 'back', to: '#/music', label: 'My songs' }); // not spoken
  ctx.chrome.setActions([playBtn, tempoBtn]);

  // --- the four instruments
  const view = h('div', { class: 'lb-stage' });
  root.append(view);
  const tiles = new Map();
  const bandEl = h('div', { class: 'lb-band' }, ...LAYERS.map(({ id }) => {
    const it = band[id];
    const dots = Array.from({ length: STEPS }, (_, i) => h('span', { class: 'lb-dot', dataset: { step: String(i) } }));
    const toggle = h('button', { class: 'lb-toggle', type: 'button', 'aria-label': it.name, 'aria-pressed': 'false' },
      h('span', { class: 'lb-inst-pic', html: instrumentSVG(id, it.color) }),
      h('span', { class: 'lb-name' }, it.name),
      h('span', { class: 'lb-dots' }, ...dots));
    const dice = h('button', { class: 'btn-round lb-dice', type: 'button', 'aria-label': `New ${it.name} pattern` }, icon('dice')); // not spoken
    const edit = h('button', { class: 'btn-round lb-edit', type: 'button', 'aria-label': `Change the ${it.name} pattern` }, fromMarkup(EDIT_SVG)); // not spoken
    const tile = h('div', { class: 'lb-inst', dataset: { id }, style: { '--inst-color': it.color } }, toggle, h('div', { class: 'lb-inst-tools' }, dice, edit));
    tiles.set(id, { tile, toggle, dots });
    toggle.addEventListener('click', () => toggleLayer(id));
    dice.addEventListener('click', () => roll(id, tile));
    edit.addEventListener('click', () => openEditor(id));
    return tile;
  }));
  view.append(bandEl);

  const paintBand = () => {
    for (const { id } of LAYERS) {
      const t = tiles.get(id);
      const l = song.layers[id];
      t.tile.dataset.on = l.on ? '1' : '0';
      t.toggle.setAttribute('aria-pressed', String(l.on));
      t.dots.forEach((d, i) => { d.dataset.v = String(l.steps[i]); });
    }
  };

  function toggleLayer(id) {
    const l = song.layers[id];
    const on = !l.on;
    change({ ...song, layers: { ...song.layers, [id]: { ...l, on } } });
    tiles.get(id).tile.classList.remove('is-hint');
    misses = 0;
    paintBand();
    if (on) {
      ctx.sound.play('pick');
      if (!player.playing) synth?.play(id, l.steps.find((v) => v) || 1);
      ctx.say(layersOn(song).length === LAYERS.length ? [SAY.on[id], SAY.whole] : SAY.on[id]); // voice: enumerated (SAY.on)
    } else {
      ctx.sound.play('remove');
    }
  }

  function roll(id, tile) {
    const l = song.layers[id];
    const steps = rollPreset(band, id, l.steps);
    change({ ...song, layers: { ...song.layers, [id]: { on: true, steps } } });
    ctx.sound.play('whoosh');
    flash(tile, 'lb-shake', 420);
    paintBand();
    if (editing === id) paintPads();
  }

  // --- the step pads of one instrument (opened over the band, same route)
  const pads = Array.from({ length: STEPS }, (_, i) => {
    const p = h('button', { class: 'lb-pad', type: 'button', 'aria-label': `Step ${i + 1}`, dataset: { step: String(i) } }); // not spoken
    p.addEventListener('click', () => tapPad(i));
    return p;
  });
  const edPic = h('span', { class: 'lb-ed-pic' });
  const edDice = h('button', { class: 'btn-round lb-ed-dice', type: 'button', 'aria-label': 'New pattern' }, icon('dice')); // not spoken
  const edClear = h('button', { class: 'btn-round lb-ed-clear', type: 'button', 'aria-label': 'Clear the pattern' }, icon('trash')); // not spoken
  const edDone = h('button', { class: 'btn-big btn-go lb-ed-done', type: 'button', 'aria-label': 'Done' }, icon('check')); // not spoken
  const editor = h('div', { class: 'lb-editor', hidden: true },
    h('div', { class: 'lb-ed-head' }, edPic, edDice, edClear, edDone),
    h('div', { class: 'lb-pads' }, ...pads));
  view.append(editor);

  function paintPads() {
    if (!editing) return;
    const l = song.layers[editing];
    const kind = kindOf(editing);
    const color = band[editing].color;
    pads.forEach((p, i) => {
      p.dataset.v = String(l.steps[i]);
      p.innerHTML = padSVG(kind, l.steps[i], color); // our own SVG
    });
  }
  function openEditor(id) {
    editing = id;
    ctx.sound.play('select');
    const it = band[id];
    editor.style.setProperty('--inst-color', it.color);
    editor.dataset.id = id;
    edPic.innerHTML = instrumentSVG(id, it.color, 'lb-ed-art');
    // editing an instrument turns it on: the child hears every change at once
    if (!song.layers[id].on) { change({ ...song, layers: { ...song.layers, [id]: { ...song.layers[id], on: true } } }); paintBand(); }
    paintPads();
    bandEl.hidden = true;
    editor.hidden = false;
    releaseTaps();
    ctx.instruct(kindOf(id) === 'notes' ? SAY.editNotes : SAY.editHit);
  }
  function closeEditor() {
    editing = null;
    editor.hidden = true;
    bandEl.hidden = false;
    paintBand();
    releaseTaps();
    ctx.instruct(SAY.band, { speak: false });
  }
  function tapPad(i) {
    if (!editing) return;
    const id = editing;
    const steps = tapStep(id, song.layers[id].steps, i);
    change({ ...song, layers: { ...song.layers, [id]: { on: true, steps } } });
    paintPads();
    flash(pads[i], 'lb-bump', 200);
    if (steps[i]) synth?.play(id, steps[i]);
    else ctx.sound.play('tap');
  }
  edDone.addEventListener('click', () => { ctx.sound.play('tap'); closeEditor(); });
  edDice.addEventListener('click', () => editing && roll(editing, editor));
  edClear.addEventListener('click', () => {
    if (!editing) return;
    const id = editing;
    change({ ...song, layers: { ...song.layers, [id]: { ...song.layers[id], steps: Array(STEPS).fill(0) } } });
    ctx.sound.play('remove');
    paintPads();
  });

  // --- playing
  let lit = -1;
  const showStep = (step) => {
    if (step === lit) return;
    lit = step;
    for (const t of tiles.values()) t.dots.forEach((d, i) => d.classList.toggle('is-now', i === step));
    pads.forEach((p, i) => p.classList.toggle('is-now', i === step));
    if (step >= 0) for (const { id } of hitsAt(song, step)) flash(tiles.get(id).tile, 'lb-beat', 140);
  };
  const player = synth ? createPlayer(synth, () => song, showStep) : { playing: false, start() {}, stop() {} };
  const paintPlay = () => {
    playBtn.replaceChildren(icon(player.playing ? 'stop' : 'play'));
    playBtn.setAttribute('aria-label', player.playing ? 'Stop' : 'Play'); // not spoken
    playBtn.classList.toggle('is-playing', player.playing);
    root.classList.toggle('is-playing', player.playing);
  };
  playBtn.addEventListener('click', () => {
    if (!synth) { ctx.sound.play('locked'); ctx.say(SAY.noSound); return; }
    if (player.playing) { player.stop(); paintPlay(); return; }
    if (!layersOn(song).length) {
      misses++;
      ctx.sound.play('tryAgain');
      flash(playBtn, 'wobble', 520);
      if (misses >= 2) {
        tiles.get('drum').tile.classList.add('is-hint');
        ctx.say(SAY.hintOn);
      } else {
        ctx.say(SAY.nothingOn);
      }
      return;
    }
    misses = 0;
    player.start();
    paintPlay();
  });
  tempoBtn.addEventListener('click', () => {
    const tempo = nextTempo(song.tempo);
    change({ ...song, tempo });
    tempoBtn.dataset.tempo = tempo;
    tempoBtn.replaceChildren(fromMarkup(tempoSVG(tempo)));
    ctx.sound.play('tap');
    ctx.say(SAY.tempo[tempo]); // voice: enumerated (SAY.tempo)
  });

  // the app went to the background: stop the music and save now
  const onVis = () => {
    if (!document.hidden) return;
    player.stop();
    paintPlay();
    if (saveTimer) save();
  };
  document.addEventListener('visibilitychange', onVis);

  paintBand();
  paintPlay();
  ctx.instruct(SAY.band);
  return () => {
    document.removeEventListener('visibilitychange', onVis);
    player.stop();
    if (saveTimer) save();
    // let the last notes ring out before the bus goes away
    if (synth) setTimeout(() => synth.close(), 800);
  };
}

async function loadEnv(ctx) {
  const doc = await ctx.loadJSON(BAND_FILE).catch((err) => { console.warn('[music] no band.json (using the built-in band)', err); return null; });
  const prep = prepareBand(doc);
  if (doc && !prep.ok) console.warn('[music] band.json has problems (using the built-in band)', prep.errors);
  const saved = readSongs(ctx.store);
  if ((saved.dropped || saved.fixed.length) && ctx.isActive()) {
    console.warn('[music] repaired the saved songs', saved);
    if (!writeSongs(ctx.store, saved.songs).ok) console.warn('[music] could not save the repaired songs');
  }
  return { band: prep.band, songs: saved.songs };
}

export default {
  id: 'music',
  async mount(root, ctx) {
    const [first, ...rest] = ctx.params;
    const env = await loadEnv(ctx);
    if (!ctx.isActive()) return undefined;
    const home = () => { ctx.navigate('#/music', { replace: true }); return undefined; };
    if (first == null) return mountPicker(root, ctx, env);
    const n = !rest.length && /^[1-9]$/.test(first) ? Number(first) : 0;
    if (!n || !env.songs[n - 1]) return home();
    return mountBand(root, ctx, env, n - 1);
  },
};
