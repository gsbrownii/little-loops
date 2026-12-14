#!/usr/bin/env node
// Check the Puzzle Box settings and pictures (format puzzles/1, docs/CONTENT-FORMAT.md section 10).
// Zero dependencies. Also run by tools/validate.mjs (RULE_VALIDATORS).
//
//   node tools/validate-puzzles.mjs [file] [--json]     (default file: data/puzzles/puzzles.json)
//
// Uses the module's own pure code, so the validator and the screens never disagree:
//   js/modules/puzzles/content.js  tier and picture rules (the same checks the screens apply)
//   js/modules/puzzles/sudoku.js   the grid generator: SEEDS seeds per tier must reach the tier's
//                                  blanks range, be solvable by naked singles alone and have one answer
//   js/modules/puzzles/cuts.js     jigsaw cuts: every inner edge's tab meets a hole
//   js/modules/puzzles/sliding.js  sliding boards: in the tier's moves range, never solved, solvable
//   js/modules/puzzles/maze.js     mazes: perfect (one way between any two cells), start reaches goal
//   js/modules/coloring/scene.js   region keys of each picture's combination
// ERRORS: anything the screens would skip (a bad tier, a picture whose ids or fill keys do not
//   exist), a blanks range the generator cannot reach, a generator that breaks its promise,
//   spoken lines over 110 characters.
// WARNINGS: spoken lines over 15 words, regions a picture leaves white, fewer than 3 pictures.
// Exports validatePuzzles(doc, { root }) -> { errors, warnings, rows }.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkJigsawTier, checkSudokuTier, checkSlidingTier, checkMazeTier, checkPicture, resolveIds, TIER_IDS, LIMITS,
} from '../js/modules/puzzles/content.js';
import { makePuzzle, solveSingles, countSolutions, peerTable } from '../js/modules/puzzles/sudoku.js';
import { makeSliding, isSolved, isSolvable, distance } from '../js/modules/puzzles/sliding.js';
import { makeMaze, isPerfect, pathBetween } from '../js/modules/puzzles/maze.js';
import { makeCuts, pieceSides } from '../js/modules/puzzles/cuts.js';
import { isPicture } from '../js/modules/machine/tokens.js';
import { regionKeys, DEFAULT_PLACEMENT } from '../js/modules/coloring/scene.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
const DEFAULT_FILE = path.join(REPO_ROOT, 'data', 'puzzles', 'puzzles.json');
export const SEEDS = 300;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const words = (s) => s.trim().split(/\s+/).filter(Boolean).length;

function readColoring(root) {
  const read = (n) => {
    try { return JSON.parse(fs.readFileSync(path.join(root, 'data', 'coloring', `${n}.json`), 'utf8').replace(/^﻿/, '')); } catch { return null; }
  };
  const [a, c, b] = [read('animals'), read('accessories'), read('backgrounds')];
  const items = (d) => (isObj(d) && Array.isArray(d.items) ? d.items : []);
  return { animals: items(a), accessories: items(c), backgrounds: items(b), placement: isObj(a) && isObj(a.placement) ? a.placement : DEFAULT_PLACEMENT, ok: !!(a && c && b) };
}

/** Generate `seeds` puzzles for one tier: { min, max, below, notSingles, notUnique, ms }. */
export function sweepSudoku(tier, seeds = SEEDS) {
  const peers = peerTable(tier);
  const t0 = Date.now();
  const out = { min: Infinity, max: -Infinity, below: 0, notSingles: 0, notUnique: 0, badGivens: 0, ms: 0 };
  for (let s = 0; s < seeds; s++) {
    const seed = (s * 2654435761 + 12345) >>> 0;
    const p = makePuzzle(tier, seed);
    out.min = Math.min(out.min, p.blanks);
    out.max = Math.max(out.max, p.blanks);
    if (p.blanks < tier.blanks[0] || p.blanks > tier.blanks[1]) out.below++;
    if (p.grid.some((v, i) => v >= 0 && v !== p.solution[i])) out.badGivens++;
    if (!solveSingles(p.grid, tier, peers).solved) out.notSingles++;
    if (countSolutions(p.grid, tier, 2, peers) !== 1) out.notUnique++;
  }
  out.ms = Date.now() - t0;
  return out;
}

/**
 * Make `seeds` sliding puzzles for one tier: { outside, solved, unsolvable, easy, exact: 'lo-hi' | '', ms }.
 * easy = boards (up to 3 x 3, exact distances) that need fewer than tier.moves[0] moves.
 */
export function sweepSliding(tier, seeds = 200) {
  const t0 = Date.now();
  const out = { outside: 0, solved: 0, unsolvable: 0, easy: 0, exact: '', ms: 0 };
  let lo = Infinity;
  let hi = -Infinity;
  for (let s = 0; s < seeds; s++) {
    const p = makeSliding(tier, (s * 2654435761 + 777) >>> 0);
    if (p.measure < tier.moves[0] || p.measure > tier.moves[1]) out.outside++;
    if (isSolved(p.board)) out.solved++;
    if (!isSolvable(p.board, p.n)) out.unsolvable++;
    const d = distance(p.board, p.n);
    if (d !== null) {
      if (d === 255) out.unsolvable++;
      else if (d < tier.moves[0]) out.easy++;
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
    }
  }
  if (Number.isFinite(lo)) out.exact = `${lo}-${hi}`;
  out.ms = Date.now() - t0;
  return out;
}

/**
 * A maze cell's side in px at 640 x 360 (report only): board --bs 262 px, .pz-board-maze padding
 * 6 px, and the <svg> viewBox adds one wall width (maze-play.js: max(1.1, 2.2 - 0.12 n) units of
 * 10 per cell) around the n x n cells.
 */
const mazeCellPx = (n) => Math.round(((262 - 12) * (n * 10)) / (n * 10 + Math.max(1.1, 2.2 - n * 0.12)) / n);

/** Make `seeds` mazes for one tier: { imperfect, noPath, min, max } (min / max = cells on the way). */
export function sweepMaze(tier, seeds = SEEDS) {
  const out = { imperfect: 0, noPath: 0, min: Infinity, max: -Infinity };
  for (let s = 0; s < seeds; s++) {
    const m = makeMaze(tier, (s * 2654435761 + 99) >>> 0);
    if (!isPerfect(m)) out.imperfect++;
    const p = pathBetween(m, m.start, m.goal);
    if (!p) { out.noPath++; continue; }
    out.min = Math.min(out.min, p.length);
    out.max = Math.max(out.max, p.length);
  }
  return out;
}

/** Check a parsed puzzles/1 document. options.root = the app folder (for data/coloring). */
export function validatePuzzles(doc, { root = REPO_ROOT, seeds = SEEDS } = {}) {
  const errors = [];
  const warnings = [];
  const rows = [];
  if (!isObj(doc)) return { errors: ['the file must be a JSON object { "schema", "jigsaw", "sudoku", "sliding", "maze", "pictures" }'], warnings, rows };
  const spoken = (text, where) => {
    if (typeof text !== 'string') return;
    if (text.length > 110) errors.push(`${where} is ${text.length} characters; spoken lines must be 110 or fewer`);
    else if (words(text) > 15) warnings.push(`${where} has ${words(text)} words; keep spoken lines to 15 or fewer`);
  };

  // Jigsaw tiers ---------------------------------------------------------------------------
  const jt = isObj(doc.jigsaw) && Array.isArray(doc.jigsaw.tiers) ? doc.jigsaw.tiers : [];
  if (jt.length !== TIER_IDS.length) errors.push(`jigsaw: needs exactly ${TIER_IDS.length} tiers (little, big, super)`);
  TIER_IDS.forEach((_, i) => {
    const probs = checkJigsawTier(jt[i], i);
    errors.push(...probs.map((p) => `jigsaw ${p}`));
    if (probs.length || !isObj(jt[i])) return;
    const t = jt[i];
    spoken(t.say, `jigsaw tier ${t.id}: "say"`);
    // Every inner edge: the tab on one side meets the hole on the other (for a few seeds).
    for (let seed = 1; seed <= 20; seed++) {
      const cuts = makeCuts(t, seed);
      for (let k = 0; k < cuts.count; k++) {
        const [top, right] = pieceSides(cuts, k);
        const r = Math.floor(k / cuts.cols);
        const c = k % cuts.cols;
        if (c < cuts.cols - 1 && pieceSides(cuts, k + 1)[3] !== -right) errors.push(`jigsaw tier ${t.id}: seed ${seed} cell ${k} right edge does not meet its neighbor`);
        if (r > 0 && pieceSides(cuts, k - cuts.cols)[2] !== -top) errors.push(`jigsaw tier ${t.id}: seed ${seed} cell ${k} top edge does not meet its neighbor`);
      }
    }
    if (i > 0 && isObj(jt[i - 1]) && t.cols * t.rows < jt[i - 1].cols * jt[i - 1].rows) warnings.push(`jigsaw tier ${t.id} has fewer pieces than the tier before it`);
    rows.push({ kind: 'jigsaw', tier: t.id, text: `${t.cols}x${t.rows} = ${t.cols * t.rows} pieces, knobs ${t.knobs ? 'yes' : 'no'}, faint picture ${t.ghost}` });
  });

  // Picture sudoku ------------------------------------------------------------------------
  const su = isObj(doc.sudoku) ? doc.sudoku : {};
  const symbols = Array.isArray(su.symbols) ? su.symbols : [];
  if (!symbols.length) errors.push('sudoku: symbols must be a non-empty array of picture tokens');
  symbols.forEach((s, k) => { if (!isPicture(s)) errors.push(`sudoku: symbols[${k}] "${s}" is not a picture token (see js/modules/machine/tokens.js)`); });
  if (new Set(symbols).size !== symbols.length) errors.push('sudoku: symbols must be unique');
  const st = Array.isArray(su.tiers) ? su.tiers : [];
  if (st.length !== TIER_IDS.length) errors.push(`sudoku: needs exactly ${TIER_IDS.length} tiers (little, big, super)`);
  TIER_IDS.forEach((_, i) => {
    const probs = checkSudokuTier(st[i], i, symbols);
    errors.push(...probs.map((p) => `sudoku ${p}`));
    if (probs.length || !isObj(st[i])) return;
    const t = st[i];
    spoken(t.say, `sudoku tier ${t.id}: "say"`);
    const r = sweepSudoku(t, seeds);
    if (r.below) errors.push(`sudoku tier ${t.id}: ${r.below} of ${seeds} generated puzzles have blanks outside [${t.blanks.join(', ')}] (got ${r.min}-${r.max}); lower the range`);
    if (r.notSingles) errors.push(`sudoku tier ${t.id}: ${r.notSingles} of ${seeds} puzzles cannot be finished by naked singles (generator bug)`);
    if (r.notUnique) errors.push(`sudoku tier ${t.id}: ${r.notUnique} of ${seeds} puzzles have more than one answer (generator bug)`);
    if (r.badGivens) errors.push(`sudoku tier ${t.id}: ${r.badGivens} of ${seeds} puzzles show a picture that is not the answer (generator bug)`);
    rows.push({ kind: 'sudoku', tier: t.id, text: `${t.size}x${t.size} ${t.rules}${t.box ? ` box ${t.box.join('x')}` : ''}, blanks ${t.blanks.join('-')} (generated ${r.min}-${r.max} over ${seeds} seeds, ${r.ms} ms)` });
  });

  // Sliding tiles -------------------------------------------------------------------------
  const sl = isObj(doc.sliding) && Array.isArray(doc.sliding.tiers) ? doc.sliding.tiers : [];
  if (sl.length !== TIER_IDS.length) errors.push(`sliding: needs exactly ${TIER_IDS.length} tiers (little, big, super)`);
  TIER_IDS.forEach((_, i) => {
    const probs = checkSlidingTier(sl[i], i);
    errors.push(...probs.map((p) => `sliding ${p}`));
    if (probs.length || !isObj(sl[i])) return;
    const t = sl[i];
    spoken(t.say, `sliding tier ${t.id}: "say"`);
    const r = sweepSliding(t, Math.min(seeds, 200));
    if (r.outside) errors.push(`sliding tier ${t.id}: ${r.outside} puzzles are not [${t.moves.join(', ')}] slides from solved (generator bug)`);
    if (r.solved) errors.push(`sliding tier ${t.id}: ${r.solved} puzzles start solved (generator bug)`);
    if (r.unsolvable) errors.push(`sliding tier ${t.id}: ${r.unsolvable} puzzles cannot be solved (generator bug)`);
    if (r.easy) errors.push(`sliding tier ${t.id}: ${r.easy} puzzles can be solved in fewer than ${t.moves[0]} moves (generator bug)`);
    if (i > 0 && isObj(sl[i - 1]) && t.size < sl[i - 1].size) warnings.push(`sliding tier ${t.id} is smaller than the tier before it`);
    rows.push({ kind: 'sliding', tier: t.id, text: `${t.size}x${t.size}, ${t.moves.join('-')} slides from solved${r.exact ? ` (exactly ${r.exact} moves needed)` : ''}, numbers ${t.numbers ? 'yes' : 'no'}, counter ${t.counter ? 'yes' : 'no'} (${r.ms} ms)` });
  });

  // Mazes ---------------------------------------------------------------------------------
  const mz = isObj(doc.maze) && Array.isArray(doc.maze.tiers) ? doc.maze.tiers : [];
  if (mz.length !== TIER_IDS.length) errors.push(`maze: needs exactly ${TIER_IDS.length} tiers (little, big, super)`);
  TIER_IDS.forEach((_, i) => {
    const probs = checkMazeTier(mz[i], i);
    errors.push(...probs.map((p) => `maze ${p}`));
    if (probs.length || !isObj(mz[i])) return;
    const t = mz[i];
    spoken(t.say, `maze tier ${t.id}: "say"`);
    const r = sweepMaze(t, seeds);
    if (r.imperfect) errors.push(`maze tier ${t.id}: ${r.imperfect} of ${seeds} mazes are not perfect (generator bug)`);
    if (r.noPath) errors.push(`maze tier ${t.id}: ${r.noPath} of ${seeds} mazes have no way to the treat (generator bug)`);
    if (i > 0 && isObj(mz[i - 1]) && t.size < mz[i - 1].size) warnings.push(`maze tier ${t.id} is smaller than the tier before it`);
    rows.push({ kind: 'maze', tier: t.id, text: `${t.size}x${t.size}, way to the treat ${r.min}-${r.max} cells, hint lights ${t.hint} (about ${mazeCellPx(t.size)} px cells at 640x360)` });
  });

  // Pictures ------------------------------------------------------------------------------
  const pics = Array.isArray(doc.pictures) ? doc.pictures : [];
  if (!Array.isArray(doc.pictures) || !pics.length) errors.push('pictures must be a non-empty array');
  if (pics.length > LIMITS.pictures.max) errors.push(`${pics.length} pictures; at most ${LIMITS.pictures.max} (the picture list is one screen)`);
  else if (pics.length && pics.length < 3) warnings.push(`${pics.length} picture(s); the picture list is designed for 3-${LIMITS.pictures.max}`);
  const art = readColoring(root);
  if (!art.ok) warnings.push('could not read data/coloring/*.json: picture ids and fills not checked');
  const seen = new Set();
  pics.forEach((p, k) => {
    const id = isObj(p) && typeof p.id === 'string' ? p.id : `pictures[${k}]`;
    errors.push(...checkPicture(p).map((m) => `picture ${id}: ${m}`));
    if (seen.has(id)) errors.push(`picture ${id}: duplicate id (ids are save keys)`);
    seen.add(id);
    if (!isObj(p)) return;
    spoken(p.say, `picture ${id}: "say"`);
    if (!art.ok) return;
    const parts = resolveIds(art, { animal: p.animal, accessory: p.accessory ?? null, background: p.background });
    if (!parts) {
      errors.push(`picture ${id}: animal "${p.animal}", accessory "${p.accessory}" or background "${p.background}" is not in data/coloring/*.json`);
      return;
    }
    const keys = regionKeys({ animal: parts.animal, accessory: parts.accessory || undefined, background: parts.background });
    const fills = isObj(p.fills) ? p.fills : {};
    const unknown = Object.keys(fills).filter((key) => !keys.includes(key));
    if (unknown.length) errors.push(`picture ${id}: fills name region(s) that are not in this picture: ${unknown.slice(0, 5).join(', ')}${unknown.length > 5 ? ', ...' : ''}`);
    const white = keys.filter((key) => !fills[key] || String(fills[key]).toUpperCase() === '#FFFFFF');
    if (white.length > keys.length / 3) warnings.push(`picture ${id}: ${white.length} of ${keys.length} regions are white; plain pictures make look-alike jigsaw pieces`);
    rows.push({ kind: 'picture', tier: '', text: `${id}: ${p.animal} + ${p.accessory ?? 'nothing'} + ${p.background}, ${keys.length - white.length}/${keys.length} regions colored` });
  });
  return { errors, warnings, rows };
}

/** Lines for a report: one per tier and picture. */
export function formatPuzzlesReport(res) {
  return (res.rows || []).map((r) => `${r.kind.padEnd(7)} ${String(r.tier).padEnd(6)} ${r.text}`);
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
  const res = validatePuzzles(doc);
  if (args.includes('--json')) console.log(JSON.stringify(res, null, 2));
  else {
    for (const l of formatPuzzlesReport(res)) console.log(l);
    for (const w of res.warnings) console.log(`warning ${w}`);
    for (const e of res.errors) console.log(`ERROR   ${e}`);
    console.log(`${res.errors.length ? 'FAILED' : 'PASSED'}: ${res.errors.length} error(s), ${res.warnings.length} warning(s)`);
  }
  process.exit(res.errors.length ? 1 : 0);
}
