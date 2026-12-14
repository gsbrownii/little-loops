#!/usr/bin/env node
// Puzzle Box generator tests (node, zero deps): picture sudoku (every generated grid is unique,
// solvable by naked singles, inside its tier's blanks range; the hint always has a cell; the
// miss reasons), jigsaw cuts (tabs meet holes, paths stay in their boxes, interchangeable
// classes, dealing, drop slots, content signatures), sliding tiles (always solvable, never
// solved, in the tier's range; every hint brings the board one step closer to solved), mazes
// (perfect, start reaches goal, dragging never crosses a wall, taps, hints), the content rules
// and the save format.
// Usage: node tools/test-puzzles.mjs [--seeds N]   (default 1000 seeds per sudoku / maze tier)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  makePuzzle, makeSolution, solveSingles, countSolutions, isValidSolution, peerTable, candidates,
  placementProblem, hintCell, boxOf, MAX_ATTEMPTS,
} from '../js/modules/puzzles/sudoku.js';
import {
  makeCuts, pieceSides, piecePath, pieceBox, cellRect, edgePath, pieceClasses, fits, dealOrder, slotAt,
  cellSignature, overhang, shapeKey, PICTURE,
} from '../js/modules/puzzles/cuts.js';
import { rng, shuffle, isSeed, newSeed } from '../js/modules/puzzles/rng.js';
import {
  prepareContent, checkJigsawTier, checkSudokuTier, checkSlidingTier, checkMazeTier, checkPicture, resolveIds, TIER_IDS, KINDS,
} from '../js/modules/puzzles/content.js';
import {
  makeSliding, tracker, slide, isSolved, isSolvable, gapOf, neighbors, distance, distanceTable, hintMove, manhattan, solvedBoard, MAX_EXACT,
} from '../js/modules/puzzles/sliding.js';
import {
  makeMaze, isPerfect, pathBetween, stepTrail, validTrail, hintCells, followFinger, tapTarget, canGo, dirBetween, openNeighbors, DIRS,
} from '../js/modules/puzzles/maze.js';
import { symbolLine, SAY } from '../js/modules/puzzles/lines.js';
import { loadCurrent, saveCurrent, clearCurrent, inProgress } from '../js/modules/puzzles/save.js';
import { validatePuzzles } from './validate-puzzles.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DOC = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'data', 'puzzles', 'puzzles.json'), 'utf8'));
const argSeeds = process.argv.indexOf('--seeds');
const SEEDS = argSeeds > 0 ? Number(process.argv[argSeeds + 1]) || 1000 : 1000;

let failed = 0;
let passed = 0;
function check(name, ok, detail = '') {
  if (ok) passed++;
  else { failed++; console.log(`FAIL ${name}${detail ? ` - ${detail}` : ''}`); }
}
const seedOf = (s) => (s * 2246822519 + 3266489917) >>> 0;

// ---- content ---------------------------------------------------------------------------------
const content = prepareContent(DOC, (m) => check('shipped content has nothing skipped', false, m));
check('jigsaw has 3 tiers', content.jigsaw.tiers.length === 3);
check('sudoku has 3 tiers', content.sudoku.tiers.length === 3);
check('pictures load', content.pictures.length === DOC.pictures.length);
check('tiers are little, big, super', content.sudoku.tiers.map((t) => t.id).join() === TIER_IDS.join() && content.jigsaw.tiers.map((t) => t.id).join() === TIER_IDS.join());
check('kinds: all four ready', KINDS.map((k) => `${k.id}:${k.ready}`).join() === 'jigsaw:true,sudoku:true,sliding:true,maze:true');
check('sliding has 3 tiers', content.sliding.tiers.length === 3);
check('maze has 3 tiers', content.maze.tiers.length === 3);
{
  const sl = DOC.sliding.tiers;
  check('sliding tier: shipped ones fine', sl.every((t, i) => checkSlidingTier(t, i).length === 0));
  check('sliding tier: 5 x 5 rejected', checkSlidingTier({ ...sl[2], size: 5 }, 2).length > 0);
  check('sliding tier: 2 x 2 asking for 7 moves rejected (most is 6)', checkSlidingTier({ ...sl[0], moves: [3, 7] }, 0).length > 0);
  check('sliding tier: min > max rejected', checkSlidingTier({ ...sl[1], moves: [9, 8] }, 1).length > 0);
  check('sliding tier: numbers must be a boolean', checkSlidingTier({ ...sl[2], numbers: 'yes' }, 2).length > 0);
  const mt = DOC.maze.tiers;
  check('maze tier: shipped ones fine', mt.every((t, i) => checkMazeTier(t, i).length === 0));
  check('maze tier: 9 x 9 rejected (cells too small at 640x360)', checkMazeTier({ ...mt[2], size: 9 }, 2).length > 0);
  check('maze tier: hint 0 rejected', checkMazeTier({ ...mt[0], hint: 0 }, 0).length > 0);
  check('prepareContent: a broken maze block leaves sliding working', (() => {
    const c = prepareContent({ ...DOC, maze: { tiers: [] } });
    return c.maze.tiers.length === 0 && c.sliding.tiers.length === 3;
  })());
  check('sliding and maze lines exist', ['slidingGoal', 'slidingHow', 'slidingStuck', 'slidingHint', 'mazeGoal', 'mazeHow', 'mazeWall', 'mazeHint', 'mazeYum', 'mazeFromAnimal'].every((k) => typeof SAY[k] === 'string'));
}
const jt = DOC.jigsaw.tiers[0];
check('jigsaw tier: 5 columns rejected', checkJigsawTier({ ...jt, cols: 5 }, 0).length > 0);
check('jigsaw tier: wrong order rejected', checkJigsawTier({ ...jt, id: 'big' }, 0).length > 0);
check('jigsaw tier: shipped one fine', checkJigsawTier(jt, 0).length === 0);
const st = DOC.sudoku.tiers[2];
check('sudoku tier: box that does not multiply to size rejected', checkSudokuTier({ ...st, box: [2, 2] }, 2, DOC.sudoku.symbols).length > 0);
check('sudoku tier: blanks max >= cells rejected', checkSudokuTier({ ...st, blanks: [3, 36] }, 2, DOC.sudoku.symbols).length > 0);
check('sudoku tier: too few symbols rejected', checkSudokuTier(st, 2, ['circle-red', 'square-blue']).length > 0);
check('sudoku tier: box without box rules rejected', checkSudokuTier({ ...DOC.sudoku.tiers[0], box: [1, 3] }, 0, DOC.sudoku.symbols).length > 0);
check('picture: id "mine" is reserved', checkPicture({ ...DOC.pictures[0], id: 'mine' }).length > 0);
check('picture: bad fill color rejected', checkPicture({ ...DOC.pictures[0], fills: { 'bg:meadow:sky': 'blue' } }).length > 0);
check('picture: shipped one fine', checkPicture(DOC.pictures[0]).length === 0);
const parts = { animals: [{ id: 'cat' }], accessories: [{ id: 'crown' }], backgrounds: [{ id: 'beach' }] };
check('resolveIds: all known', !!resolveIds(parts, { animal: 'cat', accessory: 'crown', background: 'beach' }));
check('resolveIds: no accessory is fine', !!resolveIds(parts, { animal: 'cat', accessory: null, background: 'beach' }));
check('resolveIds: unknown id skips (never substitutes)', resolveIds(parts, { animal: 'dog', accessory: null, background: 'beach' }) === null);
check('prepareContent: a broken sudoku block leaves jigsaw working', (() => {
  const c = prepareContent({ ...DOC, sudoku: { symbols: ['nope'], tiers: [] } });
  return c.sudoku.tiers.length === 0 && c.jigsaw.tiers.length === 3;
})());
check('symbolLine', symbolLine('circle-red') === 'Red circle!' && symbolLine('apple') === 'Apple!');
check('every rules value has an instruction', ['rows', 'rows-cols', 'rows-cols-boxes'].every((r) => typeof SAY.sudokuRules[r] === 'string'));
{
  const res = validatePuzzles(DOC, { seeds: 100 });
  check('validator: shipped file has no errors', res.errors.length === 0, res.errors.join(' | '));
  const bad = JSON.parse(JSON.stringify(DOC));
  bad.sudoku.tiers[1].blanks = [13, 15]; // a 4 x 4 grid needs at least 4 pictures
  const res2 = validatePuzzles(bad, { seeds: 30 });
  check('validator: unreachable blanks range is an error', res2.errors.some((e) => /blanks outside/.test(e)), res2.errors.join(' | '));
  const bad2 = JSON.parse(JSON.stringify(DOC));
  bad2.pictures[0].fills['bg:nowhere:sky'] = '#FFFFFF';
  check('validator: unknown fill region is an error', validatePuzzles(bad2, { seeds: 10 }).errors.some((e) => /not in this picture/.test(e)));
}

// ---- rng -------------------------------------------------------------------------------------
{
  const a = rng(42);
  const b = rng(42);
  check('rng is repeatable', Array.from({ length: 5 }, a).join() === Array.from({ length: 5 }, b).join());
  const sh = shuffle([1, 2, 3, 4, 5, 6], rng(7));
  check('shuffle keeps every item', [...sh].sort().join() === '1,2,3,4,5,6');
  check('seeds', isSeed(0) && isSeed(0xffffffff) && !isSeed(-1) && !isSeed(1.5) && isSeed(newSeed()));
}

// ---- sudoku ----------------------------------------------------------------------------------
const peersSize = (t) => peerTable(t)[0].length;
check('peers 3x3 rows-cols = 4', peersSize({ size: 3, rules: 'rows-cols' }) === 4);
check('peers 4x4 boxes = 7', peersSize({ size: 4, rules: 'rows-cols-boxes', box: [2, 2] }) === 7);
check('peers 6x6 boxes 2x3 = 12', peersSize({ size: 6, rules: 'rows-cols-boxes', box: [2, 3] }) === 12);
check('peers 4 rows only = 3', peersSize({ size: 4, rules: 'rows' }) === 3);
check('boxOf 6x6 2x3', boxOf({ size: 6, rules: 'rows-cols-boxes', box: [2, 3] }, 3, 4) === 3 && boxOf({ size: 6, rules: 'rows-cols-boxes', box: [2, 3] }, 5, 0) === 4);

const extraTiers = [
  { id: 'rows4', size: 4, rules: 'rows', blanks: [2, 4] },
  { id: 'rc4', size: 4, rules: 'rows-cols', blanks: [4, 8] },
  { id: 'rc5', size: 5, rules: 'rows-cols', blanks: [5, 10] },
];
for (const t of [...content.sudoku.tiers, ...extraTiers]) {
  const peers = peerTable(t);
  let bad = { solution: 0, givens: 0, range: 0, singles: 0, unique: 0, repeat: 0, hint: 0 };
  let min = Infinity;
  let max = -Infinity;
  let attempts = 0;
  const n = t.id.startsWith('rows4') || t.id.startsWith('rc') ? Math.min(SEEDS, 300) : SEEDS;
  for (let s = 0; s < n; s++) {
    const seed = seedOf(s);
    const p = makePuzzle(t, seed);
    attempts = Math.max(attempts, p.attempts);
    min = Math.min(min, p.blanks);
    max = Math.max(max, p.blanks);
    if (!isValidSolution(p.solution, t, peers)) bad.solution++;
    if (p.grid.some((v, i) => v >= 0 && v !== p.solution[i]) || p.grid.filter((v) => v < 0).length !== p.blanks) bad.givens++;
    if (p.blanks < t.blanks[0] || p.blanks > t.blanks[1]) bad.range++;
    const solved = solveSingles(p.grid, t, peers);
    if (!solved.solved || solved.grid.some((v, i) => v !== p.solution[i])) bad.singles++;
    if (countSolutions(p.grid, t, 2, peers) !== 1) bad.unique++;
    if (s < 40 && JSON.stringify(makePuzzle(t, seed)) !== JSON.stringify(p)) bad.repeat++;
    // Play it in a random order: at every point the hint names an empty cell where exactly one
    // picture fits, and that picture is the answer.
    if (s < 200) {
      const g = [...p.grid];
      const r = rng(seed ^ 0xabcdef);
      const empties = shuffle(g.map((v, i) => (v < 0 ? i : -1)).filter((i) => i >= 0), r);
      for (const i of empties) {
        const hnt = hintCell(g, t, i, peers);
        if (!hnt || g[hnt.cell] >= 0 || hnt.value !== p.solution[hnt.cell] || candidates(g, hnt.cell, peers, t.size).length !== 1) { bad.hint++; break; }
        g[i] = p.solution[i];
      }
      if (hintCell(g, t, -1, peers) !== null) bad.hint++;
    }
  }
  for (const [k, v] of Object.entries(bad)) check(`sudoku ${t.id}: ${k} (${n} seeds)`, v === 0, `${v} bad`);
  console.log(`sudoku ${t.id.padEnd(6)} ${t.size}x${t.size} ${t.rules.padEnd(15)} blanks ${min}-${max} (range ${t.blanks.join('-')}), at most ${attempts} attempt(s)`);
}
{
  // rows only: a unique, singles-solvable grid never has two blanks in a row
  const t = extraTiers[0];
  let ok = true;
  for (let s = 0; s < 200; s++) {
    const p = makePuzzle(t, seedOf(s));
    for (let r = 0; r < t.size; r++) if (p.grid.slice(r * t.size, r * t.size + t.size).filter((v) => v < 0).length > 1) ok = false;
  }
  check('rows-only grids have at most one blank per row', ok);
}
{
  // a range the generator can never reach: it keeps its best attempt and stays below the minimum
  const t = { size: 4, rules: 'rows-cols-boxes', box: [2, 2], blanks: [15, 15] };
  const p = makePuzzle(t, 5);
  check('unreachable range: best of the attempts, below the minimum', p.blanks < 15 && p.blanks >= 10 && p.attempts <= MAX_ATTEMPTS);
  check('unreachable range: still unique and singles-solvable', solveSingles(p.grid, t).solved && countSolutions(p.grid, t) === 1);
}
{
  // makeSolution is valid for many seeds and every rules setting (incl. the transposed branch)
  let ok = true;
  for (const t of [{ size: 3, rules: 'rows-cols' }, { size: 4, rules: 'rows-cols-boxes', box: [2, 2] }, { size: 6, rules: 'rows-cols-boxes', box: [2, 3] }, { size: 6, rules: 'rows-cols-boxes', box: [3, 2] }, { size: 5, rules: 'rows' }]) {
    const r = rng(99);
    for (let k = 0; k < 300; k++) if (!isValidSolution(makeSolution(t, r), t)) ok = false;
  }
  check('makeSolution always valid', ok);
}
{
  // placementProblem: row, column, box, legal, and null for the answer
  const t = { size: 4, rules: 'rows-cols-boxes', box: [2, 2] };
  const solution = [0, 1, 2, 3, 2, 3, 0, 1, 1, 0, 3, 2, 3, 2, 1, 0];
  const g = [0, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1];
  check('placement: the answer', placementProblem(g, solution, t, 1, 1) === null);
  check('placement: already in the row', placementProblem(g, solution, t, 2, 0) === 'row');
  check('placement: already in the column', placementProblem(g, solution, t, 8, 0) === 'column');
  check('placement: already in the box', placementProblem(g, solution, t, 5, 0) === 'box');
  check('placement: allowed but not the answer', placementProblem(g, solution, t, 5, 1) === 'legal');
  check('placement: rows-cols has no box', placementProblem(g, solution, { size: 4, rules: 'rows-cols' }, 5, 0) === 'legal');
  check('hint prefers the asked cell when it is a single', (() => {
    const g2 = [...solution];
    g2[5] = -1; g2[10] = -1;
    return hintCell(g2, t, 10).cell === 10 && hintCell(g2, t, 5).cell === 5;
  })());
}

// ---- jigsaw cuts -----------------------------------------------------------------------------
const NUM = /-?\d+(?:\.\d+)?/g;
for (const t of content.jigsaw.tiers) {
  let meet = 0;
  let border = 0;
  let inBox = 0;
  let knobs = 0;
  for (let s = 0; s < 200; s++) {
    const cuts = makeCuts(t, seedOf(s));
    if (cuts.count !== t.cols * t.rows) meet++;
    for (let i = 0; i < cuts.count; i++) {
      const [top, right, bottom, left] = pieceSides(cuts, i);
      const r = Math.floor(i / cuts.cols);
      const c = i % cuts.cols;
      if (c < cuts.cols - 1 && pieceSides(cuts, i + 1)[3] !== -right) meet++;
      if (r < cuts.rows - 1 && pieceSides(cuts, i + cuts.cols)[0] !== -bottom) meet++;
      if ((r === 0 && top) || (c === 0 && left) || (r === cuts.rows - 1 && bottom) || (c === cuts.cols - 1 && right)) border++;
      if (!t.knobs && (top || right || bottom || left)) knobs++;
      if (t.knobs && ((r > 0 && !top) || (c > 0 && !left))) knobs++;
      const b = pieceBox(cuts, i);
      const nums = (piecePath(cuts, i).match(NUM) || []).map(Number);
      for (let k = 0; k < nums.length; k += 2) {
        if (nums[k] < b.x - 0.2 || nums[k] > b.x + b.w + 0.2 || nums[k + 1] < b.y - 0.2 || nums[k + 1] > b.y + b.h + 0.2) { inBox++; break; }
      }
    }
  }
  check(`jigsaw ${t.id}: every tab meets a hole`, meet === 0, `${meet}`);
  check(`jigsaw ${t.id}: the picture's border stays straight`, border === 0, `${border}`);
  check(`jigsaw ${t.id}: knobs only when the tier has them, on every inner edge`, knobs === 0, `${knobs}`);
  check(`jigsaw ${t.id}: piece paths stay inside their boxes`, inBox === 0, `${inBox}`);
  check(`jigsaw ${t.id}: pieces of 64 px fit a 262 px board`, (262 / Math.max(t.cols, t.rows)) >= 64);
}
{
  // the knob drawn from either side is the same curve (the template is symmetric)
  const pts = (d) => new Set((d.match(/-?\d+(?:\.\d+)?\s-?\d+(?:\.\d+)?/g) || []).map((p) => p.replace(/\s+/, ',')));
  const a = pts(edgePath(100, 50, 250, 50, 1));
  const b = pts(edgePath(250, 50, 100, 50, -1));
  b.add('250,50');
  a.add('100,50');
  check('a knob looks the same from both sides', a.size === b.size && [...a].every((p) => b.has(p)), `${[...a].join(' ')} / ${[...b].join(' ')}`);
  check('a straight side is a line', edgePath(0, 0, 10, 0, 0) === 'L10 0');
  check('overhang is 0 without knobs', overhang(makeCuts({ cols: 3, rows: 2, knobs: false }, 1)) === 0);
}
{
  const cuts = makeCuts({ cols: 4, rows: 4, knobs: true }, 1234);
  check('classes: no signatures = every piece unique', pieceClasses(cuts, null).every((c, i) => c === i));
  const same = Array(16).fill('sky');
  const cls = pieceClasses(cuts, same);
  check('classes: same look AND same outline share a class', cls.every((c, i) => shapeKey(cuts, c) === shapeKey(cuts, i) && c <= i));
  check('classes: a different look is never interchangeable', pieceClasses(cuts, same.map((v, i) => `${v}${i}`)).every((c, i) => c === i));
  const flat = makeCuts({ cols: 3, rows: 2, knobs: false }, 1);
  check('classes: plain pieces that look alike are all one class', pieceClasses(flat, Array(6).fill('x')).every((c) => c === 0));
  check('classes: fits()', fits(pieceClasses(flat, ['a', 'a', 'b', 'a', 'b', 'c']), 0, 3) && !fits(pieceClasses(flat, ['a', 'a', 'b', 'a', 'b', 'c']), 0, 2));
  // Interchangeable placing never strands a piece: with any classes, putting each tray piece in
  // ANY empty slot of its class fills the board exactly.
  let stuck = 0;
  for (let s = 0; s < 300; s++) {
    const r = rng(s);
    const sigs = Array.from({ length: 16 }, () => (r() < 0.6 ? 'plain' : `x${Math.floor(r() * 4)}`));
    const k = pieceClasses(cuts, sigs);
    const empty = new Set(Array.from({ length: 16 }, (_, i) => i));
    for (const p of shuffle([...empty], r)) {
      const spots = [...empty].filter((q) => fits(k, p, q));
      if (!spots.length) { stuck++; break; }
      empty.delete(spots[Math.floor(r() * spots.length)]);
    }
  }
  check('interchangeable placing always fills the board', stuck === 0, `${stuck}`);
  const order = dealOrder(16, 77);
  check('dealOrder is a repeatable permutation', [...order].sort((a, b) => a - b).join() === Array.from({ length: 16 }, (_, i) => i).join() && dealOrder(16, 77).join() === order.join());
  check('dealOrder differs by seed', dealOrder(16, 78).join() !== order.join());
  // drop slots
  const c3 = makeCuts({ cols: 3, rows: 2, knobs: false }, 1);
  let centres = true;
  for (let i = 0; i < 6; i++) { const rc = cellRect(c3, i); if (slotAt(c3, rc.x + rc.w / 2, rc.y + rc.h / 2) !== i) centres = false; }
  check('slotAt: every cell center is that cell', centres);
  check('slotAt: just outside the border snaps to the edge cell', slotAt(c3, -40, 10) === 0 && slotAt(c3, 640, 590) === 5);
  check('slotAt: far away is no slot', slotAt(c3, -200, 300) === -1 && slotAt(c3, 300, 800) === -1);
  // content signatures from pixels
  const size = 60;
  const uniform = new Uint8ClampedArray(size * size * 4).fill(200);
  const sigU = Array.from({ length: 6 }, (_, i) => cellSignature(c3, i, uniform, size));
  check('signature: a plain picture gives equal signatures', sigU.every((s) => s === sigU[0]));
  const grad = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const o = (y * size + x) * 4; grad[o] = x * 4; grad[o + 1] = y * 4; grad[o + 2] = 100; grad[o + 3] = 255; }
  const sigG = Array.from({ length: 6 }, (_, i) => cellSignature(c3, i, grad, size));
  check('signature: different content gives different signatures', new Set(sigG).size === 6);
  // A tiny detail (a 2 x 2 px star) that falls between the points of a coarse 10 x 10 lattice
  // must still make its piece look different (240 px picture, like the screen's).
  {
    const S = 240;
    const plain = new Uint8ClampedArray(S * S * 4).fill(200);
    const starred = new Uint8ClampedArray(plain);
    for (const [x, y] of [[8, 12], [9, 12], [8, 13], [9, 13]]) { const o = (y * S + x) * 4; starred[o] = 255; starred[o + 1] = 230; starred[o + 2] = 0; }
    check('signature: a coarse lattice would miss the tiny star (test is meaningful)', cellSignature(c3, 0, starred, S, 10) === cellSignature(c3, 1, starred, S, 10));
    const sigS = Array.from({ length: 6 }, (_, i) => cellSignature(c3, i, starred, S));
    check('signature: a tiny star makes its piece unique', sigS.slice(1).every((s) => s !== sigS[0]) && sigS.slice(1).every((s) => s === sigS[1]));
    const k = pieceClasses(c3, sigS);
    check('classes: the starred piece is not interchangeable with plain ones', k[0] === 0 && k.slice(1).every((c) => c === 1));
  }
  check('PICTURE is the coloring scene size', PICTURE === 600);
}

// ---- sliding tiles ---------------------------------------------------------------------------
{
  check('distance table 2 x 2 has the 12 solvable boards', distanceTable(2).size === 12 && Math.max(...distanceTable(2).values()) === 6);
  const t0 = Date.now();
  const d3 = distanceTable(3);
  check('distance table 3 x 3 has the 181,440 solvable boards, at most 31 moves', d3.size === 181440 && [...d3.values()].reduce((a, b) => Math.max(a, b), 0) === 31, `${d3.size}`);
  console.log(`sliding 3x3 distance table built in ${Date.now() - t0} ms`);
  check('no table above 3 x 3', distanceTable(4) === null && distance(solvedBoard(4), 4) === null);
  check('parity: a swapped pair cannot be solved', !isSolvable([1, 0, 2, 3, 4, 5, 6, 7, 8], 3) && isSolvable(solvedBoard(4), 4) && !isSolvable([1, 0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], 4));
  check('slide: only next to the empty spot', slide(solvedBoard(3), 3, 0) === null && slide(solvedBoard(3), 3, 5).join() === '0,1,2,3,4,8,6,7,5');
  // the trail cuts loops: going round a 2 x 2 block 12 times comes back to the start
  const tr = tracker(3);
  for (let k = 0; k < 12; k++) tr.step([5, 4, 7, 8][k % 4]);
  check('trail: a loop back to the solved board leaves an empty trail', isSolved(tr.board) && tr.length === 0);
  check('trail: a broken move list is refused', tracker(3, [0]) === null && tracker(3, [5, 'x']) === null);
}
for (const t of content.sliding.tiers) {
  const n = t.size;
  const bad = { range: 0, solved: 0, unsolvable: 0, replay: 0, repeat: 0, exact: 0, hint: 0, home: 0 };
  let dmin = Infinity;
  let dmax = -Infinity;
  const count = Math.min(SEEDS, 400);
  for (let s = 0; s < count; s++) {
    const seed = seedOf(s);
    const p = makeSliding(t, seed);
    if (p.measure < t.moves[0] || p.measure > t.moves[1] || p.moves.length !== p.measure) bad.range++;
    if (isSolved(p.board)) bad.solved++;
    if (!isSolvable(p.board, n)) bad.unsolvable++;
    const tr = tracker(n, p.moves);
    if (!tr || tr.board.join() !== p.board.join()) { bad.replay++; continue; }
    if (s < 40 && JSON.stringify(makeSliding(t, seed)) !== JSON.stringify(p)) bad.repeat++;
    if (n <= MAX_EXACT) {
      const d = distance(p.board, n);
      dmin = Math.min(dmin, d);
      dmax = Math.max(dmax, d);
      if (d === 255 || d > tr.length || d < 1) bad.exact++;
    }
    // The child wanders (random slides), then follows the hint every time: each hint slides a tile
    // next to the empty spot and brings the board strictly closer to solved (exact distance - 1 up
    // to 3 x 3; the trail one shorter on 4 x 4), until it is solved.
    if (s < 150) {
      const r = rng(seed ^ 0x5151);
      for (let k = 0; k < 25; k++) {
        const opts = neighbors(n, gapOf(tr.board));
        tr.step(opts[Math.floor(r() * opts.length)]);
      }
      let guard = 0;
      while (!isSolved(tr.board) && guard++ < 400) {
        const c = hintMove(tr.board, n, tr);
        const before = n <= MAX_EXACT ? distance(tr.board, n) : tr.length;
        if (c < 0 || !neighbors(n, gapOf(tr.board)).includes(c)) { bad.hint++; break; }
        tr.step(c);
        const after = n <= MAX_EXACT ? distance(tr.board, n) : tr.length;
        if (after !== before - 1) { bad.hint++; break; }
        if (n > MAX_EXACT && manhattan(tr.board, n) > tr.length) { bad.hint++; break; }
      }
      if (!isSolved(tr.board) || hintMove(tr.board, n, tr) !== -1) bad.home++;
    }
  }
  for (const [k, v] of Object.entries(bad)) check(`sliding ${t.id}: ${k} (${count} seeds)`, v === 0, `${v} bad`);
  console.log(`sliding ${t.id.padEnd(6)} ${n}x${n} trail ${t.moves.join('-')}${Number.isFinite(dmin) ? `, exact moves needed ${dmin}-${dmax}` : ''}`);
}
{
  // a 4 x 4 trail always beats the lower bound, also after long wandering
  const tr = tracker(4);
  const r = rng(4242);
  let ok = true;
  for (let k = 0; k < 3000; k++) {
    const opts = neighbors(4, gapOf(tr.board));
    tr.step(opts[Math.floor(r() * opts.length)]);
    if (manhattan(tr.board, 4) > tr.length) ok = false;
  }
  check('4 x 4 trail: never shorter than the tiles\' distance from home', ok);
  const replay = tracker(4, tr.moves);
  check('4 x 4 trail: replaying it gives the same board', !!replay && replay.board.join() === tr.board.join());
}

// ---- mazes -----------------------------------------------------------------------------------
for (const t of content.maze.tiers) {
  const n = t.size;
  const bad = { perfect: 0, path: 0, corners: 0, repeat: 0, hint: 0, follow: 0, tap: 0, trail: 0 };
  let lo = Infinity;
  let hi = -Infinity;
  for (let s = 0; s < SEEDS; s++) {
    const seed = seedOf(s);
    const m = makeMaze(t, seed);
    if (!isPerfect(m)) bad.perfect++;
    const p = pathBetween(m, m.start, m.goal);
    if (!p || p[0] !== m.start || p[p.length - 1] !== m.goal) { bad.path++; continue; }
    lo = Math.min(lo, p.length);
    hi = Math.max(hi, p.length);
    const corners = [0, n - 1, n * n - n, n * n - 1];
    if (!corners.includes(m.start) || corners.indexOf(m.goal) !== 3 - corners.indexOf(m.start)) bad.corners++;
    if (s < 40 && JSON.stringify(makeMaze(t, seed)) !== JSON.stringify(m)) bad.repeat++;
    if (s >= 200) continue;
    // hint: the next cells of the one way to the goal, from anywhere
    const r = rng(seed ^ 0x77);
    const anywhere = Math.floor(r() * n * n);
    const hc = hintCells(m, anywhere, t.hint);
    const way = pathBetween(m, anywhere, m.goal);
    if (hc.join() !== way.slice(1, 1 + t.hint).join()) bad.hint++;
    // dragging: a finger wandering over the board never takes the animal through a wall, and the
    // trail stays a real walk from the start
    let pos = m.start;
    let trail = [m.start];
    for (let k = 0; k < 200 && pos !== m.goal; k++) {
      const fx = r() * n;
      const fy = r() * n;
      const res = followFinger(m, pos, fx, fy);
      let prev = pos;
      for (const c of res.cells) {
        const d = dirBetween(n, prev, c);
        if (!d || !canGo(m, prev, d)) { bad.follow++; break; }
        trail = stepTrail(trail, c);
        prev = c;
      }
      pos = prev;
      if (res.bump && canGo(m, pos, res.bump)) bad.follow++;
      if (!validTrail(m, trail) || trail[trail.length - 1] !== pos) { bad.trail++; break; }
    }
    // following the finger along the solution reaches the goal
    pos = m.start;
    for (const c of p.slice(1)) {
      const res = followFinger(m, pos, (c % n) + 0.5, Math.floor(c / n) + 0.5);
      if (res.cells[res.cells.length - 1] !== c) { bad.follow++; break; }
      pos = c;
    }
    // taps: a neighbor behind a wall bumps; an open neighbor walks one step
    for (const d of DIRS) {
      const c = m.start + (d.dc + d.dr * n);
      const inside = Math.floor(m.start / n) + d.dr >= 0 && Math.floor(m.start / n) + d.dr < n && (m.start % n) + d.dc >= 0 && (m.start % n) + d.dc < n;
      if (!inside) continue;
      const res = tapTarget(m, m.start, c);
      if (canGo(m, m.start, d) ? res.cells?.join() !== String(c) : res.bump !== d) bad.tap++;
    }
  }
  for (const [k, v] of Object.entries(bad)) check(`maze ${t.id}: ${k} (${SEEDS} seeds)`, v === 0, `${v} bad`);
  console.log(`maze    ${t.id.padEnd(6)} ${n}x${n} way to the treat ${lo}-${hi} cells`);
}
{
  const m = makeMaze({ size: 5 }, 31337);
  const k = m.open.findIndex((v) => v & 2);
  const walled = [...m.open];
  walled[k] &= ~2;
  walled[k + 1] &= ~8;
  check('maze: closing a passage cuts it in two (not perfect)', !isPerfect({ ...m, open: walled }));
  const j = m.open.findIndex((v, i) => (i % 5) < 4 && !(v & 2));
  const looped = [...m.open];
  looped[j] |= 2;
  looped[j + 1] |= 8;
  check('maze: opening a wall makes a loop (not perfect)', !isPerfect({ ...m, open: looped }));
  check('maze: a one-sided wall is not perfect', !isPerfect({ ...m, open: m.open.map((v, i) => (i === j ? v | 2 : v)) }));
  check('maze: a trail that jumps is refused', !validTrail(m, [m.start, m.goal]));
  check('maze: a trail must start at the start', !validTrail(m, [m.goal]));
  const nb = openNeighbors(m, m.start)[0];
  check('maze: stepping back shortens the trail', stepTrail(stepTrail([m.start], nb), m.start).join() === String(m.start));
  check('maze: a tap far away is not a step', tapTarget(m, m.start, m.goal).far === true);
  check('maze: a finger on the animal does not move it', followFinger(m, m.start, (m.start % 5) + 0.5, Math.floor(m.start / 5) + 0.5).cells.length === 0);
}

// ---- save format -----------------------------------------------------------------------------
{
  const mem = {};
  const store = { get: (k, d) => (k in mem ? mem[k] : d), set: (k, v) => { mem[k] = JSON.parse(JSON.stringify(v)); }, remove: (k) => { delete mem[k]; } };
  check('no save', loadCurrent(store, 'jigsaw', 'big', 'dog-beach') === null && inProgress(store, 'jigsaw') === null);
  saveCurrent(store, 'jigsaw', { tier: 'big', pic: 'dog-beach', seed: 99, filled: [3, 1, 3] });
  check('restore: same kind + tier + picture', loadCurrent(store, 'jigsaw', 'big', 'dog-beach')?.filled.join() === '3,1');
  check('restore: another picture does not get it', loadCurrent(store, 'jigsaw', 'big', 'cat-meadow') === null);
  check('restore: another tier does not get it', loadCurrent(store, 'jigsaw', 'super', 'dog-beach') === null);
  check('in progress', JSON.stringify(inProgress(store, 'jigsaw')) === JSON.stringify({ tier: 'big', pic: 'dog-beach' }));
  check('one slot per kind', loadCurrent(store, 'sudoku', 'big', null) === null);
  saveCurrent(store, 'sudoku', { tier: 'little', seed: 5, filled: [] });
  check('sudoku save has pic null', loadCurrent(store, 'sudoku', 'little', null)?.seed === 5 && inProgress(store, 'sudoku') === null);
  mem['current.jigsaw'].v = 2;
  check('another version is ignored', loadCurrent(store, 'jigsaw', 'big', 'dog-beach') === null);
  mem['current.jigsaw'].v = 1;
  mem['current.jigsaw'].seed = -4;
  check('a bad seed is ignored', loadCurrent(store, 'jigsaw', 'big', 'dog-beach') === null);
  clearCurrent(store, 'jigsaw');
  check('cleared', !('current.jigsaw' in mem));
  saveCurrent(store, 'sliding', { tier: 'big', seed: 7, filled: [], moves: [5, 4, 4], image: 'dog-beach', count: 3 });
  const sl = loadCurrent(store, 'sliding', 'big', null);
  check('sliding save keeps the trail in order (moves repeat cells)', sl?.moves.join() === '5,4,4' && sl.image === 'dog-beach' && sl.count === 3);
  check('sliding save with moves is in progress', JSON.stringify(inProgress(store, 'sliding')) === JSON.stringify({ tier: 'big', pic: null }));
  saveCurrent(store, 'maze', { tier: 'little', seed: 9, filled: [12, 13, 14] });
  check('maze save keeps the trail', loadCurrent(store, 'maze', 'little', null)?.filled.join() === '12,13,14' && inProgress(store, 'maze') !== null);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
