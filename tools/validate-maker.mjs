#!/usr/bin/env node
// Story Maker content rules (data/maker/lines.json, maker-lines/1). Zero dependencies.
//
//   node tools/validate-maker.mjs [file]     check data/maker/lines.json (or another file)
//
// Run by tools/validate.mjs (RULE_VALIDATORS). The rules are the app's own: checkLines() in the PURE
// js/modules/maker/lines.js, which the app also uses at runtime (prepareLines skips a bad line), so
// the validator and the app can never disagree.
//   ERRORS    wrong schema / unknown keys; not exactly 3 openers or two the same; a line without a
//             good id (lowercase, dashes, max 24, unique), with an unknown icon, the same text as
//             another line, or text that is empty, over 8 words or 60 characters, has < > { } or an
//             emoji, scolds, or does not end with . ! or ?
//   WARNINGS  not about 30 lines (24-36)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkLines, LINES_FORMAT, LINES_FILE } from '../js/modules/maker/lines.js';

export { LINES_FORMAT };

/** RULE_VALIDATORS entry: (doc) -> { errors, warnings, rows: [{ id, text, icon }] }. */
export function validateMakerLines(doc) {
  return checkLines(doc);
}

/** Report lines for tools/validate.mjs. */
export function formatMakerReport(res) {
  const rows = Array.isArray(res && res.rows) ? res.rows : [];
  if (!rows.length) return [];
  const by = new Map();
  for (const r of rows) by.set(r.icon, (by.get(r.icon) || 0) + 1);
  return [`${rows.length} say line(s); icons: ${[...by].map(([k, n]) => `${k} ${n}`).join(', ')}`];
}

// ---- CLI ---------------------------------------------------------------------------------------
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const file = process.argv[2] ? path.resolve(process.argv[2]) : path.join(root, LINES_FILE);
  let doc = null;
  try { doc = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch (err) { console.log(`ERROR   ${file}: ${err.message}`); process.exit(1); }
  const r = validateMakerLines(doc);
  for (const l of formatMakerReport(r)) console.log(l);
  for (const m of r.warnings) console.log(`WARNING ${m}`);
  for (const m of r.errors) console.log(`ERROR   ${m}`);
  console.log(`\n${r.errors.length} error(s), ${r.warnings.length} warning(s)`);
  process.exit(r.errors.length ? 1 : 0);
}
