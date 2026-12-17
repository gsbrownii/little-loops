#!/usr/bin/env node
// Loop Band unit tests (the PURE js/modules/music/model.js; no browser). Zero dependencies.
//   node tools/test-music.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as M from '../js/modules/music/model.js';
import { NOTE_HZ } from '../js/modules/music/synth.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passes = 0;
let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passes++; console.log(`  PASS  ${name}`); } else { failures++; console.log(`  FAIL  ${name}${detail ? ` -- ${detail}` : ''}`); }
};
const clone = (v) => JSON.parse(JSON.stringify(v));
const seq = (...xs) => { let i = 0; return () => xs[i++ % xs.length]; };

const doc = JSON.parse(fs.readFileSync(path.join(root, M.BAND_FILE), 'utf8'));

console.log('\nband.json');
{
  const r = M.checkBand(doc);
  check('the shipped band.json passes', r.errors.length === 0 && r.warnings.length === 0, r.errors.concat(r.warnings).join('; '));
  check('it lists drum, clap, bass, bells', r.rows.map((x) => x.id).join() === 'drum,clap,bass,bells');
  const bad = (mut, rx, name) => { const d = clone(doc); mut(d); const res = M.checkBand(d); check(name, res.errors.some((e) => rx.test(e)), res.errors.join('; ')); };
  bad((d) => { d.schema = 'x'; }, /schema/, 'wrong schema is an error');
  bad((d) => { d.instruments.reverse(); }, /must be "drum"/, 'instruments out of order is an error');
  bad((d) => { d.instruments[0].presets[0] = [1, 0, 0]; }, /exactly 8 steps/, 'a short pattern is an error');
  bad((d) => { d.instruments[0].presets[0][1] = 2; }, /0 \(rest\) or 1 \(hit\)/, 'a drum "note" is an error');
  bad((d) => { d.instruments[3].presets[0][1] = 6; }, /1-5/, 'a note above the scale is an error');
  bad((d) => { d.instruments[2].presets[0] = [0, 0, 0, 0, 0, 0, 0, 0]; }, /silent/, 'a silent pattern is an error');
  bad((d) => { d.instruments[1].presets[1] = d.instruments[1].presets[0].slice(); }, /same as another/, 'a repeated pattern is an error');
  bad((d) => { d.instruments[1].color = 'red'; }, /color/, 'a bad color is an error');
  bad((d) => { d.extra = 1; }, /unknown key/, 'an unknown key is an error');
  const busy = clone(doc); busy.instruments[3].presets[0] = [1, 2, 3, 4, 5, 4, 3, 0];
  check('a busy note pattern is a warning', M.checkBand(busy).warnings.length === 1);
  const prep = M.prepareBand(doc);
  check('prepareBand uses the file when it passes', prep.ok && prep.band.bells.presets.length === doc.instruments[3].presets.length);
  const fb = M.prepareBand({ schema: 'nope' });
  check('a broken file falls back to the built-in band', !fb.ok && fb.band === M.FALLBACK_BAND);
  check('the built-in band passes its own rules', M.checkBand({ schema: M.BAND_FORMAT, instruments: M.LAYER_IDS.map((id) => M.FALLBACK_BAND[id]) }).errors.length === 0);
}

console.log('\nsteps');
{
  let s = Array(8).fill(0);
  s = M.tapStep('drum', s, 2);
  check('a drum tap adds a hit', s[2] === 1);
  s = M.tapStep('drum', s, 2);
  check('a second drum tap takes it away', s[2] === 0);
  let n = Array(8).fill(0);
  const seen = [];
  for (let k = 0; k < 7; k++) { n = M.tapStep('bells', n, 5); seen.push(n[5]); }
  check('a note tap goes up the scale, then back to a rest', seen.join() === '1,2,3,4,5,0,1', seen.join());
  check('a tap off the grid changes nothing', M.tapStep('bass', [1, 0, 0, 0, 0, 0, 0, 0], 9).join() === '1,0,0,0,0,0,0,0');
  check('cleanSteps pads, trims and clamps', M.cleanSteps('drum', [1, 2, -1, 'x', 1]).join() === '1,0,0,0,1,0,0,0' && M.cleanSteps('bass', [1, 2, 3, 4, 5, 6, 7, 8, 9]).length === 8);
}

console.log('\nscale and speed');
{
  const ratios = NOTE_HZ.bells.map((f) => Math.round(1200 * Math.log2(f / NOTE_HZ.bells[0])));
  check('the notes are C D E G A (a pentatonic scale: no half steps)', ratios.join() === '0,200,400,700,900', ratios.join());
  check('bass and bells play the same scale', NOTE_HZ.bass.every((f, i) => Math.abs(Math.log2(NOTE_HZ.bells[i] / f) - Math.round(Math.log2(NOTE_HZ.bells[i] / f))) < 1e-4));
  check('three speeds, slow < medium < fast', M.stepSeconds('slow') > M.stepSeconds('medium') && M.stepSeconds('medium') > M.stepSeconds('fast'));
  check('an unknown speed plays at medium', M.stepSeconds('zoom') === M.stepSeconds('medium'));
  check('the speed button cycles slow -> medium -> fast -> slow', ['slow', 'medium', 'fast'].map(M.nextTempo).join() === 'medium,fast,slow');
}

console.log('\nthe loop clock');
{
  const d = 0.3;
  const r = M.advance({ time: 1.0, step: 6 }, 1.65, d);
  check('advance returns every step before the horizon, in order', r.due.map((x) => x.step).join() === '6,7,0', JSON.stringify(r.due));
  check('the loop wraps from step 7 to step 0', r.next.step === 1 && Math.abs(r.next.time - 1.9) < 1e-9);
  const none = M.advance({ time: 2, step: 3 }, 1.9, d);
  check('nothing is due before its time', none.due.length === 0 && none.next.step === 3);
  check('a frozen or huge horizon is bounded', M.advance({ time: 0, step: 0 }, 1e9, 0.1).due.length === 64);
  // steps stay exactly on the grid however the ticks fall
  let next = { time: 0, step: 0 };
  const times = [];
  for (const until of [0.05, 0.31, 0.32, 0.9, 1.21, 2.0]) { const a = M.advance(next, until, 0.25); next = a.next; times.push(...a.due.map((x) => x.time)); }
  check('uneven ticks still give an even beat', times.every((t, i) => Math.abs(t - i * 0.25) < 1e-9) && times.length === 8, times.join());
}

console.log('\nsongs');
{
  const { band } = M.prepareBand(doc);
  const song = M.newSong(band, { now: 1000, rnd: seq(0.1, 0.5, 0.9, 0.3, 0.7) });
  check('a new song: only the drum is on', M.layersOn(song).join() === 'drum');
  check('a new song: every layer has a ready-made pattern', M.LAYER_IDS.every((id) => band[id].presets.some((p) => p.join() === song.layers[id].steps.join())));
  check('a new song has a good id and the medium speed', /^s-[a-z0-9]{4,20}$/.test(song.id) && song.tempo === 'medium');
  const hits = M.hitsAt(song, song.layers.drum.steps.indexOf(1));
  check('hitsAt: only layers that are on play', hits.length === 1 && hits[0].id === 'drum');
  const rolled = M.rollPreset(band, 'bells', song.layers.bells.steps, () => 0);
  check('the dice always gives a different pattern', rolled.join() !== song.layers.bells.steps.join() && band.bells.presets.some((p) => p.join() === rolled.join()));
  const c = M.cleanSong(song);
  check('a good song is unchanged by cleanSong', JSON.stringify(c.song) === JSON.stringify(song) && c.fixed.length === 0);
  const broken = clone(song);
  broken.id = 'Not An Id';
  broken.tempo = 'warp';
  broken.layers.bass.steps = [9, 1];
  delete broken.layers.clap;
  const fixed = M.cleanSong(broken, { now: 5 });
  check('cleanSong repairs id, speed and steps and adds a missing layer', fixed.song.id !== broken.id && fixed.song.tempo === 'medium'
    && fixed.song.layers.bass.steps.join() === '0,1,0,0,0,0,0,0' && fixed.song.layers.clap.on === false && fixed.fixed.includes('clap'));
  check('cleanSong: not a song at all is null', M.cleanSong(null) === null && M.cleanSong({ layers: 3 }) === null);
  const many = Array.from({ length: 9 }, () => clone(song));
  const loaded = M.loadSongs([...many, 'junk']);
  check('loadSongs keeps at most 6, with unique ids', loaded.songs.length === M.LIMITS.songs && new Set(loaded.songs.map((s) => s.id)).size === M.LIMITS.songs && loaded.dropped === 4);
  check('loadSongs of anything odd is empty', M.loadSongs({}).songs.length === 0 && M.loadSongs(undefined).songs.length === 0);
  let list = [];
  for (let i = 0; i < 6; i++) list = M.upsertSong(list, { ...song, id: `s-abcd${i}` }).songs;
  check('upsert: new songs go first', list[0].id === 's-abcd5' && list.length === 6);
  check('upsert: the 7th song is refused (full), nothing changes', M.upsertSong(list, { ...song, id: 's-zzzzz' }).action === 'full');
  const re = M.upsertSong(list, { ...list[3], tempo: 'fast' });
  check('upsert: a saved song is replaced in place', re.action === 'replaced' && re.songs[3].tempo === 'fast' && re.songs.length === 6);
  check('deleteSong removes only that one', M.deleteSong(list, 's-abcd2').length === 5 && !M.deleteSong(list, 's-abcd2').some((s) => s.id === 's-abcd2'));
  const mem = new Map();
  const store = { get: (k, f) => (mem.has(k) ? mem.get(k) : f), set: (k, v) => { mem.set(k, v); return true; } };
  check('writeSongs / readSongs round trip', M.writeSongs(store, list).ok && M.readSongs(store).songs.length === 6);
  check('a refused write is reported, not thrown', M.writeSongs({ set: () => false }, list).ok === false && M.writeSongs({ set: () => { throw new Error('quota'); } }, list).ok === false);
  check('a broken store reads as no songs', M.readSongs({ get: () => { throw new Error('denied'); } }).songs.length === 0);
}

console.log(`\n${failures ? 'FAILED' : 'PASSED'}: ${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
