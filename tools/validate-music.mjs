#!/usr/bin/env node
// Loop Band content rules (data/music/band.json, music-band/1). Zero dependencies.
//
//   node tools/validate-music.mjs [file]     check data/music/band.json (or another file)
//
// Run by tools/validate.mjs (RULE_VALIDATORS). The rules are the app's own: checkBand() in the PURE
// js/modules/music/model.js, which the app also uses at runtime (a file that fails them is replaced
// by the built-in instruments), so the validator and the app can never disagree.
//   ERRORS    wrong schema / unknown keys; not exactly drum, clap, bass, bells in this order; a name
//             that is empty or over 12 characters; a color that is not #RRGGBB; fewer than 2 or more
//             than 12 presets; a preset that is not 8 steps, has a value the instrument cannot play,
//             is silent, or repeats another one
//   WARNINGS  a note preset with more than 6 notes (busy)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkBand, BAND_FORMAT, BAND_FILE } from '../js/modules/music/model.js';

export { BAND_FORMAT };

/** RULE_VALIDATORS entry: (doc) -> { errors, warnings, rows: [{ id, name, presets }] }. */
export function validateMusicBand(doc) {
  return checkBand(doc);
}

/** Report lines for tools/validate.mjs. */
export function formatMusicReport(res) {
  const rows = Array.isArray(res && res.rows) ? res.rows : [];
  return rows.length ? [rows.map((r) => `${r.id} ${r.presets} pattern(s)`).join(', ')] : [];
}

// ---- CLI ---------------------------------------------------------------------------------------
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const file = process.argv[2] ? path.resolve(process.argv[2]) : path.join(root, BAND_FILE);
  let doc = null;
  try { doc = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch (err) { console.log(`ERROR   ${file}: ${err.message}`); process.exit(1); }
  const r = validateMusicBand(doc);
  for (const l of formatMusicReport(r)) console.log(l);
  for (const m of r.warnings) console.log(`WARNING ${m}`);
  for (const m of r.errors) console.log(`ERROR   ${m}`);
  console.log(`\n${r.errors.length} error(s), ${r.warnings.length} warning(s)`);
  process.exit(r.errors.length ? 1 : 0);
}
