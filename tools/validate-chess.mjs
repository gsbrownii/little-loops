#!/usr/bin/env node
// Check chess lessons and puzzles (format chess-content/1, docs/CONTENT-FORMAT.md section 9).
// Zero dependencies. Also run by tools/validate.mjs (RULE_VALIDATORS).
//
//   node tools/validate-chess.mjs [file] [--json]     (default file: data/games/chess.json)
//
// Uses the game's own pure code, so the validator and the screens never disagree:
//   js/modules/games/chess/content.js  checkLesson (single-piece movement, par by breadth-first
//                                      search), checkPuzzle (the real rules: legal FEN, White to
//                                      move, solution legal and checkmating, how many moves mate)
// ERRORS: anything the screens would drop (a lesson board that cannot be solved or needs more
//   than MAX_PAR moves, squares off the board, a bad puzzle), duplicate ids, spoken lines over
//   110 characters.
// WARNINGS: spoken lines over 15 words, a lesson or puzzle count the lists are not designed for,
//   the same puzzle position twice.
// Exports validateChess(doc) -> { errors, warnings, rows }.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkLesson, checkPuzzle, nameOf, MAX_PAR } from '../js/modules/games/chess/content.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_FILE = path.join(HERE, '..', 'data', 'games', 'chess.json');
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const words = (s) => s.trim().split(/\s+/).filter(Boolean).length;

/** Check a parsed chess-content/1 document. */
export function validateChess(doc) {
  const errors = [];
  const warnings = [];
  const rows = [];
  if (!isObj(doc)) return { errors: ['the file must be a JSON object { "schema", "lessons", "puzzles" }'], warnings, rows };
  const lessons = Array.isArray(doc.lessons) ? doc.lessons : [];
  const puzzles = Array.isArray(doc.puzzles) ? doc.puzzles : [];
  if (!Array.isArray(doc.lessons)) errors.push('"lessons" must be an array');
  if (!Array.isArray(doc.puzzles)) errors.push('"puzzles" must be an array');

  const spoken = (text, where) => {
    if (text === undefined) return;
    if (typeof text !== 'string' || !text.trim()) { errors.push(`${where} must be a non-empty string`); return; }
    if (text.length > 110) errors.push(`${where} is ${text.length} characters; spoken lines must be 110 or fewer`);
    else if (words(text) > 15) warnings.push(`${where} has ${words(text)} words; keep spoken lines to 15 or fewer`);
  };
  const seen = new Set();
  const idOf = (item, kind, i) => {
    const id = isObj(item) && typeof item.id === 'string' ? item.id : `${kind}s[${i}]`;
    if (seen.has(`${kind}:${id}`)) errors.push(`${kind} ${id}: duplicate id (ids are save keys)`);
    seen.add(`${kind}:${id}`);
    return id;
  };

  lessons.forEach((l, i) => {
    const id = idOf(l, 'lesson', i);
    const { problems, boards } = checkLesson(l);
    errors.push(...problems.map((p) => `lesson ${id}: ${p}`));
    if (!isObj(l)) return;
    spoken(l.say, `lesson ${id}: "say"`);
    spoken(l.hint, `lesson ${id}: "hint"`);
    (Array.isArray(l.boards) ? l.boards : []).forEach((b, k) => { if (isObj(b)) spoken(b.say, `lesson ${id} board ${k + 1}: "say"`); });
    rows.push({
      kind: 'lesson', id, piece: l.piece,
      boards: boards.map((b) => ({ size: b.size, stars: b.stars.length, rocks: b.rocks.length, par: b.par, path: b.path.map((sq) => nameOf(sq, b.size)).join(' ') })),
    });
  });

  const fens = new Map();
  puzzles.forEach((p, i) => {
    const id = idOf(p, 'puzzle', i);
    const res = checkPuzzle(p);
    errors.push(...res.problems.map((m) => `puzzle ${id}: ${m}`));
    if (!isObj(p)) return;
    spoken(p.say, `puzzle ${id}: "say"`);
    spoken(p.hint, `puzzle ${id}: "hint"`);
    const place = typeof p.fen === 'string' ? p.fen.split(' ').slice(0, 2).join(' ') : '';
    if (place && fens.has(place)) warnings.push(`puzzle ${id}: same position as puzzle ${fens.get(place)}`);
    fens.set(place, id);
    rows.push({ kind: 'puzzle', id, mates: res.mates, solution: typeof p.solution === 'string' ? p.solution : '' });
  });

  if (lessons.length && lessons.length !== 6) warnings.push(`${lessons.length} lessons; the lesson list is designed for 6 (one per piece)`);
  if (puzzles.length && (puzzles.length < 10 || puzzles.length > 12)) warnings.push(`${puzzles.length} puzzles; the puzzle list is designed for 10-12`);
  return { errors, warnings, rows };
}

/** Lines for a report: one per lesson board and puzzle. */
export function formatChessReport(res) {
  const out = [];
  for (const r of res.rows || []) {
    if (r.kind === 'lesson') r.boards.forEach((b, k) => out.push(`lesson ${r.id.padEnd(7)} board ${k + 1}: ${b.size}x${b.size} ${b.stars} star(s) ${b.rocks} rock(s), par ${b.par} (max ${MAX_PAR}): ${b.path}`));
    else out.push(`puzzle ${r.id.padEnd(8)} ${r.solution.padEnd(6)} ${r.mates} checkmating move(s)`);
  }
  return out;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--')) || DEFAULT_FILE;
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch (err) {
    console.error(`${file}: ${err.message}`);
    process.exit(1);
  }
  const res = validateChess(doc);
  if (args.includes('--json')) console.log(JSON.stringify(res, null, 2));
  else {
    for (const l of formatChessReport(res)) console.log(l);
    for (const w of res.warnings) console.log(`warning ${w}`);
    for (const e of res.errors) console.log(`ERROR   ${e}`);
    console.log(`${res.errors.length ? 'FAILED' : 'PASSED'}: ${res.errors.length} error(s), ${res.warnings.length} warning(s)`);
  }
  process.exit(res.errors.length ? 1 : 0);
}
