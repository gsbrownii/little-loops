// Loop Band - the song model. PURE (no DOM, no audio): shared with tools/test-music.mjs and
// tools/validate-music.mjs.
//
// A song is one loop of 8 steps played by 4 instruments (layers) that a child turns on and off:
//   drum, clap  ("hit" layers: each step is 0 = rest or 1 = hit)
//   bass, bells ("notes" layers: each step is 0 = rest or 1..5 = a note of the scale)
// Why it always sounds good (the design limits, not a filter):
//   - every note is from ONE pentatonic scale (C D E G A, no half steps), so any two notes go together;
//   - every sound starts exactly on the beat grid (8 steps, the loop repeats), so nothing is off time;
//   - three fixed speeds; at most 4 layers, pre-balanced volumes and a limiter (synth.js).
//
// data/music/band.json (music-band/1, schemas/music-band.schema.json) holds the instruments' look and
// their ready-made patterns ("presets": what the dice picks).
//
// Saved songs (ctx.store `songs`, newest first, up to LIMITS.songs):
//   { v: 1, id: 's-…', created, updated, tempo: 'slow'|'medium'|'fast',
//     layers: { drum: { on, steps: [8 x 0|1] }, clap: {…}, bass: { on, steps: [8 x 0..5] }, bells: {…} } }

export const BAND_FILE = 'data/music/band.json';
export const BAND_FORMAT = 'music-band/1';
export const STEPS = 8;
export const NOTES = 5; // the pentatonic scale: C D E G A
export const LIMITS = { songs: 6 };
/** The instruments, in order, with the kind of steps each one takes. */
export const LAYERS = [
  { id: 'drum', kind: 'hit' },
  { id: 'clap', kind: 'hit' },
  { id: 'bass', kind: 'notes' },
  { id: 'bells', kind: 'notes' },
];
export const LAYER_IDS = LAYERS.map((l) => l.id);
export const kindOf = (id) => (LAYERS.find((l) => l.id === id) || {}).kind || null;
export const maxValue = (id) => (kindOf(id) === 'notes' ? NOTES : 1);

/** Beats per minute; one step is an eighth note. */
export const TEMPOS = { slow: 84, medium: 100, fast: 120 };
export const TEMPO_ORDER = ['slow', 'medium', 'fast'];
export const stepSeconds = (tempo) => 60 / (TEMPOS[tempo] || TEMPOS.medium) / 2;
export const nextTempo = (tempo) => TEMPO_ORDER[(TEMPO_ORDER.indexOf(tempo) + 1) % TEMPO_ORDER.length] || 'medium';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const HEX = /^#[0-9A-Fa-f]{6}$/;
const ID_RX = /^s-[a-z0-9]{4,20}$/;

/** One step value, clamped to what the layer takes (anything odd becomes a rest). */
export function cleanStep(id, v) {
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= maxValue(id) ? n : 0;
}

/** Exactly STEPS clean step values. */
export function cleanSteps(id, steps) {
  const src = Array.isArray(steps) ? steps : [];
  return Array.from({ length: STEPS }, (_, i) => cleanStep(id, src[i]));
}

/** A tap on step i: hits toggle; notes go one higher each tap, and after the top note, back to a rest. */
export function tapStep(id, steps, i) {
  const out = cleanSteps(id, steps);
  if (!Number.isInteger(i) || i < 0 || i >= STEPS) return out;
  out[i] = (out[i] + 1) % (maxValue(id) + 1);
  return out;
}

// ---- band.json ----------------------------------------------------------------------------------

/**
 * Check data/music/band.json. Returns { errors, warnings, rows } (rows: one per instrument).
 * The app uses the same rules at runtime (prepareBand skips nothing: a bad file means built-ins).
 */
export function checkBand(doc) {
  const errors = [];
  const warnings = [];
  const rows = [];
  if (!isObj(doc)) return { errors: ['the file is not a JSON object'], warnings, rows };
  if (doc.schema !== BAND_FORMAT) errors.push(`"schema" must be "${BAND_FORMAT}"`);
  for (const k of Object.keys(doc)) if (!['$schema', 'schema', 'instruments'].includes(k)) errors.push(`unknown key "${k}"`);
  const list = Array.isArray(doc.instruments) ? doc.instruments : [];
  if (list.length !== LAYERS.length) errors.push(`"instruments" must list exactly ${LAYERS.length}: ${LAYER_IDS.join(', ')}`);
  LAYERS.forEach((layer, i) => {
    const it = list[i];
    const where = `instruments[${i}]`;
    if (!isObj(it)) { errors.push(`${where} is missing`); return; }
    if (it.id !== layer.id) errors.push(`${where}.id must be "${layer.id}" (the instruments are fixed, in this order)`);
    for (const k of Object.keys(it)) if (!['id', 'name', 'color', 'presets'].includes(k)) errors.push(`${where}: unknown key "${k}"`);
    if (typeof it.name !== 'string' || !it.name.trim() || it.name.length > 12) errors.push(`${where}.name must be 1-12 characters`);
    if (typeof it.color !== 'string' || !HEX.test(it.color)) errors.push(`${where}.color must be a #RRGGBB color`);
    const presets = Array.isArray(it.presets) ? it.presets : [];
    if (presets.length < 2 || presets.length > 12) errors.push(`${where}.presets: need 2-12 patterns (the dice picks one)`);
    const seen = new Set();
    presets.forEach((p, k) => {
      const pw = `${where}.presets[${k}]`;
      if (!Array.isArray(p) || p.length !== STEPS) { errors.push(`${pw} must have exactly ${STEPS} steps`); return; }
      if (p.some((v) => cleanStep(layer.id, v) !== v)) errors.push(`${pw}: each step must be ${layer.kind === 'notes' ? `0 (rest) or 1-${NOTES} (a note)` : '0 (rest) or 1 (hit)'}`);
      if (p.every((v) => v === 0)) errors.push(`${pw} is silent (every step a rest)`);
      const key = p.join(',');
      if (seen.has(key)) errors.push(`${pw} is the same as another pattern`);
      seen.add(key);
      if (layer.kind === 'notes' && p.filter((v) => v).length > 6) warnings.push(`${pw} is very busy (more than 6 notes in 8 steps)`);
    });
    rows.push({ id: layer.id, name: it.name, presets: presets.length });
  });
  return { errors, warnings, rows };
}

/** Built-in instruments, used when band.json cannot be loaded (the app still works). */
export const FALLBACK_BAND = {
  drum: { id: 'drum', name: 'Drum', color: '#FF6B6B', presets: [[1, 0, 0, 0, 1, 0, 0, 0], [1, 0, 1, 0, 1, 0, 1, 0]] },
  clap: { id: 'clap', name: 'Clap', color: '#FFD166', presets: [[0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 0, 1, 0, 1, 0, 1]] },
  bass: { id: 'bass', name: 'Bass', color: '#4CC9F0', presets: [[1, 0, 0, 1, 0, 0, 4, 0], [1, 0, 1, 0, 4, 0, 4, 0]] },
  bells: { id: 'bells', name: 'Bells', color: '#B58CF5', presets: [[3, 0, 4, 0, 5, 0, 4, 0], [5, 4, 3, 0, 2, 0, 1, 0]] },
};

/** The band the app plays: band.json when it passes checkBand, else the built-ins. Keyed by layer id. */
export function prepareBand(doc) {
  const res = checkBand(doc);
  if (res.errors.length) return { band: FALLBACK_BAND, ok: false, errors: res.errors };
  const band = {};
  for (const it of doc.instruments) band[it.id] = { id: it.id, name: it.name, color: it.color, presets: it.presets.map((p) => p.slice()) };
  return { band, ok: true, errors: [] };
}

/** A preset for layer `id` other than the current steps (the dice). rnd() in [0, 1). */
export function rollPreset(band, id, current, rnd = Math.random) {
  const presets = (band[id] && band[id].presets) || [];
  const now = cleanSteps(id, current).join(',');
  const others = presets.filter((p) => p.join(',') !== now);
  const pool = others.length ? others : presets;
  if (!pool.length) return cleanSteps(id, current);
  return cleanSteps(id, pool[Math.min(pool.length - 1, Math.floor(rnd() * pool.length))]);
}

// ---- songs --------------------------------------------------------------------------------------

export function newId(now = Date.now(), rnd = Math.random) {
  return `s-${now.toString(36)}${Math.floor(rnd() * 36 ** 4).toString(36).padStart(4, '0')}`;
}

/** A new song: every layer gets a ready-made pattern; only the drum is on, so Play makes a beat at once. */
export function newSong(band, { now = Date.now(), rnd = Math.random } = {}) {
  const layers = {};
  for (const { id } of LAYERS) {
    const presets = (band[id] && band[id].presets) || [];
    const pick = presets.length ? presets[Math.min(presets.length - 1, Math.floor(rnd() * presets.length))] : [];
    layers[id] = { on: id === 'drum', steps: cleanSteps(id, pick) };
  }
  return { v: 1, id: newId(now, rnd), created: now, updated: now, tempo: 'medium', layers };
}

/** A clean copy of a saved song, or null when it is not a song at all. `fixed` lists what was repaired. */
export function cleanSong(raw, { now = Date.now(), rnd = Math.random } = {}) {
  if (!isObj(raw) || !isObj(raw.layers)) return null;
  const fixed = [];
  const layers = {};
  for (const { id } of LAYERS) {
    const l = raw.layers[id];
    const steps = cleanSteps(id, isObj(l) ? l.steps : null);
    if (!isObj(l) || !Array.isArray(l.steps) || l.steps.length !== STEPS || steps.some((v, i) => v !== l.steps[i])) fixed.push(id);
    layers[id] = { on: isObj(l) && l.on === true, steps };
  }
  const id = typeof raw.id === 'string' && ID_RX.test(raw.id) ? raw.id : null;
  if (!id) fixed.push('id');
  const tempo = TEMPOS[raw.tempo] ? raw.tempo : 'medium';
  if (tempo !== raw.tempo) fixed.push('tempo');
  const t = (v) => (Number.isFinite(v) && v > 0 ? v : now);
  return { song: { v: 1, id: id || newId(now, rnd), created: t(raw.created), updated: t(raw.updated), tempo, layers }, fixed };
}

/** The saved songs, repaired: { songs, dropped, fixed } (ids unique, at most LIMITS.songs). */
export function loadSongs(raw, opts = {}) {
  const src = Array.isArray(raw) ? raw : [];
  const songs = [];
  const ids = new Set();
  let dropped = 0;
  const fixed = [];
  let k = 0;
  for (const r of src) {
    const c = cleanSong(r, { ...opts, rnd: opts.rnd || (() => ((k++ * 0.6180339887) % 1)) });
    if (!c || songs.length >= LIMITS.songs) { dropped++; continue; }
    let { song } = c;
    let guard = 0;
    while (ids.has(song.id) && guard++ < 50) song = { ...song, id: newId((opts.now || Date.now()) + guard, () => ((guard * 0.37 + k * 0.11) % 1)) };
    if (song.id !== c.song.id) c.fixed.push('id');
    ids.add(song.id);
    songs.push(song);
    if (c.fixed.length) fixed.push(song.id);
  }
  return { songs, dropped, fixed };
}

/** Read the songs from a store ({ get }). Never throws. */
export function readSongs(store, opts) {
  let raw = null;
  try { raw = store.get('songs', []); } catch { raw = []; }
  return loadSongs(raw, opts);
}

/** Write the songs. { ok: false } when the browser refused it (storage full or blocked). */
export function writeSongs(store, songs) {
  try {
    const ok = store.set('songs', songs.slice(0, LIMITS.songs));
    return { ok: ok !== false };
  } catch {
    return { ok: false };
  }
}

/**
 * Put `song` into the list as saved now: replace it by id; new songs go first. When it is not there
 * and the list is full: { action: 'full' } (nothing changes). Otherwise { action, songs }.
 */
export function upsertSong(list, song) {
  const i = list.findIndex((s) => s.id === song.id);
  if (i >= 0) { const out = list.slice(); out[i] = song; return { action: 'replaced', songs: out }; }
  if (list.length >= LIMITS.songs) return { action: 'full', songs: list };
  return { action: 'added', songs: [song, ...list] };
}

export const deleteSong = (list, id) => list.filter((s) => s.id !== id);

/** The layers that are on. */
export const layersOn = (song) => LAYERS.filter(({ id }) => song.layers[id] && song.layers[id].on).map(({ id }) => id);

/** What plays on step i: [{ id, value }] for every layer that is on and not resting there. */
export function hitsAt(song, i) {
  const out = [];
  for (const { id } of LAYERS) {
    const l = song.layers[id];
    if (l && l.on && l.steps[i]) out.push({ id, value: l.steps[i] });
  }
  return out;
}

/**
 * The loop clock (PURE; the player in music.js feeds it the audio clock). Given the time of the next
 * step and its index, returns every step that starts before `until`, with its time:
 *   advance({ time: 1.0, step: 7 }, 1.2, 0.3) -> { due: [{ step: 7, time: 1.0 }], next: { time: 1.3, step: 0 } }
 */
export function advance(next, until, stepDur) {
  const due = [];
  let { time, step } = next;
  let guard = 0;
  while (time < until && guard++ < 64) {
    due.push({ step, time });
    time += stepDur;
    step = (step + 1) % STEPS;
  }
  return { due, next: { time, step } };
}
