#!/usr/bin/env node
// End-to-end smoke test in headless Chrome (tools/cdp.mjs). Zero dependencies.
//
//   node tools/smoke-test.mjs            # everything (~7 min)
//   node tools/smoke-test.mjs --quick    # skip the layout sweep and the offline/sub-path checks
//   node tools/smoke-test.mjs --only voice   # only the sections whose function name contains "voice"
//
// Covers: start screen + home, parent gate -> settings, Robot Puzzles (drag, tap, repeat blocks,
// a miss + hint, success, progress), Coloring (wizard, fill, undo, print via the gate), Loop Machine
// (a full 10-round session in every tier incl. word-order rounds, wrong answers + hint), Games
// (picker, checkers vs a robot: tap moves, hint, undo, resume; friend turns; the do-over and end
// cards on phones in both orientations; chess: a robot game, hint, undo, checkmate, promotion,
// castling, a lesson and puzzles solved by taps, bad routes, cards on phones), the home grid at 7
// sizes (8 big tiles, its capacity), Puzzle Box (jigsaw, picture sudoku, sliding tiles and a
// maze each solved end to end; hints after 2 misses, reload restore, a fresh puzzle), Loop School
// (home tile -> band and skill pickers -> whole visits by taps: counting aloud, marbles, two misses
// -> the hint and the glowing answer, the daily cap, the end card and green arrow, the number line,
// bad routes), double-taps
// across screen changes, recovery from failed downloads (registry, game code, stylesheet), a layout
// sweep (no page scroll, every touch target >= 64px, an instruction on every screen) at phone and
// tablet sizes in both orientations, offline mode via the service worker (incl. Range answers and
// the voice index cached with the app), the GitHub Pages sub-path, and no console errors anywhere.
// Voice: every line said (and what the speaker button repeats) has a recording, read-aloud on,
// nothing speaks while hidden, and the speech engine under stubbed failures (interrupts during
// loading, stalled clips, refused <audio>, a suspended AudioContext, decoded-clip memory).
// Exit code 1 on any failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './cdp.mjs';
import { APP_ROOT } from './serve.mjs';
import { speechKey } from '../js/core/speech.js';
import { collectLines } from './voice-lines.mjs';
import { wordsParts } from '../js/modules/machine/tokens.js';
import { readSW } from './precache.mjs';
import * as ck from '../js/modules/games/checkers/rules.js';
import * as ckFlow from '../js/modules/games/checkers/flow.js';
import * as cs from '../js/modules/games/chess/rules.js';
import * as csContent from '../js/modules/games/chess/content.js';
import { prepareContent as pzPrepare } from '../js/modules/puzzles/content.js';
import { makePuzzle as sudokuPuzzle } from '../js/modules/puzzles/sudoku.js';
import * as mkModel from '../js/modules/maker/model.js';
import { makeCatalog as mkCatalog } from '../js/modules/maker/convert.js';
import { saveMovies as mkSave } from '../js/modules/maker/save.js';

const QUICK = process.argv.includes('--quick');
const ONLY = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] || '' : null; // e.g. --only Voice
const readJSON = (p) => JSON.parse(fs.readFileSync(path.join(APP_ROOT, p), 'utf8').replace(/^﻿/, ''));
const registry = readJSON('data/app.json');
const levels = readJSON('data/robot/levels.json').levels;
const machine = readJSON('data/machine/rounds.json');
const voicePackPath = (await import(pathToFileURL(path.join(APP_ROOT, 'js/config.js')).href)).APP.voicePack;
const packLines = readJSON(voicePackPath).lines || {};
const SPEECH = "import(new URL('js/core/speech.js', document.baseURI).href).then((m) => m.speech)";
const notSpeaking = (b, timeout = 15000) => b.waitFor(`${SPEECH}.then((s) => !s.speaking)`, { timeout }).catch(() => {});

let failures = 0;
let passes = 0;
const pass = (msg) => { passes++; console.log(`  PASS  ${msg}`); };
const fail = (msg) => { failures++; console.log(`  FAIL  ${msg}`); };
const check = (ok, msg, detail = '') => (ok ? pass(msg) : fail(detail ? `${msg} -- ${detail}` : msg));
const section = (t) => console.log(`\n${t}`);

// Console noise we accept (none expected today; keep the list explicit).
const BENIGN = [/favicon\.ico/];
/**
 * Recorded voice: no line passed to speech (spoken, queued or dropped by an interrupt) lacks a
 * recording, and clips really played. First taps the speaker button, so what replay says (the
 * screen's instruction) is covered too.
 */
async function voiceCheck(b, where, { expectClips = true, replay = true } = {}) {
  if (replay) {
    await b.waitFor(TAPS_OK, { timeout: 5000 }).catch(() => {});
    const can = await b.eval("(() => { const r = document.querySelector('.topbar-replay'); return !!r && !r.hidden && r.getBoundingClientRect().width > 0; })()");
    if (can) {
      await b.tap('.topbar-replay', { wait: 300 });
      await notSpeaking(b);
    }
  }
  await b.sleep(400);
  const v = await b.eval(`import(new URL('js/core/speech.js', document.baseURI).href).then((m) => ({
    pack: !!m.speech.packInfo(), missing: [...m.speech.missing], unrecorded: [...m.speech.unrecorded], stats: { ...m.speech.stats } }))`);
  if (!v.pack) { fail(`voice pack loaded (${where})`); return; }
  const gaps = [...new Set([...v.missing, ...v.unrecorded])];
  check(gaps.length === 0, `every spoken line has a recording (${where})`, gaps.slice(0, 4).map((t) => JSON.stringify(t)).join(', '));
  if (expectClips) check(v.stats.started > 0 && v.stats.clipErrors === 0 && v.stats.device === 0, `recorded voice plays (${where})`, JSON.stringify(v.stats));
}

function checkErrors(b, where) {
  const errs = b.errors.filter((e) => !BENIGN.some((re) => re.test(e)));
  check(errs.length === 0, `no console errors (${where})`, errs.slice(0, 5).join(' | '));
  b.errors.length = 0;
}

// After every screen change the app ignores taps for a moment (js/core/tapguard.js: a double-tap
// must not act on the next screen). A test tap that follows a route change waits for it to end.
const TAPS_OK = '!document.body.dataset.tapGuard';
const tapsOk = (b) => b.waitFor(TAPS_OK, { timeout: 5000 });

async function start(b, where = '') {
  await b.goto(where);
  await b.tap('.splash-play');
  await b.waitFor("document.body.dataset.screen === 'home' || (location.hash.length > 2 && !!document.body.dataset.screen)");
  await tapsOk(b);
}

async function go(b, hash, screen) {
  await b.eval(`location.hash = ${JSON.stringify(hash)}`);
  await b.waitFor(`document.body.dataset.screen === ${JSON.stringify(screen)} && !!document.querySelector('.screen-root')`);
  await b.sleep(500);
  await tapsOk(b);
}

const storage = (b) => b.eval("JSON.parse(localStorage.getItem('littleloops:v1') || '{}')");

// Pretend the app went to the background / came back (speech.js only reads document.hidden).
const HIDE_PAGE = `(() => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
  return true;
})()`;
const SHOW_PAGE = `(() => {
  delete document.hidden;
  delete document.visibilityState;
  document.dispatchEvent(new Event('visibilitychange'));
  return true;
})()`;

// A puzzle stays locked until the one before it is solved, also when opened by URL. Tests that
// jump straight to a later level turn on the grown-up setting "Unlock all puzzle levels" first.
const unlockAllPuzzles = (b) => b.eval("import('./js/core/storage.js').then((m) => { m.storage.set('robot.unlockAll', true); return true; })");

/**
 * Story Maker saves (builder.movies) made with the app's own model and save code. big: the first
 * movie has 3 animals, 3 scenes and a full first strip (12 cards incl. two repeats); the others
 * are small default movies on other places.
 */
const makerLine = (id) => (readJSON('data/maker/lines.json').lines.find((l) => l.id === id) || {}).text;
function makerSeed({ big = false, count = 1, loop = false } = {}) {
  const cat = mkCatalog({
    animals: readJSON('data/coloring/animals.json'), accessories: readJSON('data/coloring/accessories.json'),
    backgrounds: readJSON('data/coloring/backgrounds.json'), lines: readJSON('data/maker/lines.json'),
  });
  const movies = [];
  for (let i = 0; i < count; i++) {
    const bg = cat.backgrounds[i % cat.backgrounds.length];
    const m = mkModel.newMovie({ background: bg, cast: big && i === 0 ? [{ animal: 'cat', accessory: 'crown' }, 'dog', { animal: 'penguin', accessory: 'balloon' }] : ['bunny'], now: 1765584000000 - i * 1000 });
    if (big && i === 0) {
      // a FULL strip: 12 cards (the card limit) that also unroll to 12 actions (the action limit)
      const top = () => ({ type: 'top', index: m.scenes[0].cards.length });
      const add = (card, target) => { if (mkModel.addCard(m, 0, card, target).action !== 'add') throw new Error(`makerSeed: ${card.kind} not added`); };
      add(mkModel.makeCard('walk', { who: 'a2', x: 420, y: 520 }), top());
      add(mkModel.makeCard('say', { who: 'a3', line: 'hello', together: true }), top());
      add(mkModel.makeCard('repeat', { times: 2 }), top());
      add(mkModel.makeCard('wave', { who: 'a3' })); // a tap: goes inside the trailing repeat
      add(mkModel.makeCard('wait'), top());
      add(mkModel.makeCard('repeat', { times: 2 }), top());
      add(mkModel.makeCard('jump', { who: 'a2' }));
      add(mkModel.makeCard('wave', { who: 'a1' }), top());
      add(mkModel.makeCard('say', { who: 'a2', line: 'hello' }), top());
      add(mkModel.makeCard('walk', { who: 'a1', x: 200, y: 560 }), top());
      add(mkModel.makeCard('jump', { who: 'a3' }), top());
      const cards = m.scenes[0].cards;
      if (mkModel.cardCount(cards) !== mkModel.LIMITS.cards || mkModel.actionCount(cards) > mkModel.LIMITS.actions) throw new Error(`makerSeed: strip not full (${mkModel.cardCount(cards)} cards, ${mkModel.actionCount(cards)} actions)`);
      mkModel.addScene(m, 'beach');
      mkModel.addScene(m, 'space');
    }
    if (loop && i === 0) {
      // 7 cards that unroll to the 12-action limit: jump, repeat x3 [jump, wave, jump], wave, wave
      const add = (card, target) => { if (mkModel.addCard(m, 0, card, target).action !== 'add') throw new Error(`makerSeed: ${card.kind} not added`); };
      add(mkModel.makeCard('repeat', { times: 3 }), { type: 'top', index: 1 });
      for (const k of ['jump', 'wave', 'jump']) add(mkModel.makeCard(k, { who: 'a1' }));
      add(mkModel.makeCard('wave', { who: 'a1' }), { type: 'top', index: 2 });
      add(mkModel.makeCard('wave', { who: 'a1' }), { type: 'top', index: 3 });
      if (mkModel.actionCount(m.scenes[0].cards) !== mkModel.LIMITS.actions) throw new Error('makerSeed: loop movie is not at the action limit');
    }
    movies.push(m);
  }
  const { records, problems } = mkSave(movies, cat);
  if (problems.length) throw new Error(`makerSeed: ${JSON.stringify(problems)}`);
  return records;
}
const seedMovies = (b, records) => b.eval(`import('./js/core/storage.js').then((m) => { m.storage.set('builder.movies', ${JSON.stringify(records)}); return true; })`);

/**
 * Game-board squares and pieces (8x8 boards, docs/ARCHITECTURE.md rule 2, board exception) may be
 * smaller than 64 px on phones; the board's tap help covers the gap. They are still audited, at
 * this smaller size: about 42 px at 360x640 and 32 px at 640x360 today, so a layout change that
 * shrinks the board further fails here.
 */
const BOARD_TAP_MIN = 30;
const BOARD_SEL = '.ck-sq, .ck-piece, .pz-cell, .pz-tile'; // .pz-cell: Puzzle Box sudoku grids (6x6 Super = ~42 px at 640x360); .pz-tile: sliding tiles (4x4 Super = ~63 px at 640x360)
// Puzzle Box targets held to the full 64 px: tray pieces, palette pictures, win buttons, and the
// cells of the grids that are NOT under the board exception (sudoku 3x3 / 4x4, sliding 2x2 / 3x3).
const PZ_TAP_SEL = '.pz-tpiece, .pz-swatch, .pz-win-btn, .pz-win-next, .pz-sudoku:not([data-size="6"]) .pz-cell, .pz-sliding:not([data-size="4"]) .pz-tile';

/** Page-side audit: page scroll, touch-target sizes (board squares/pieces: BOARD_TAP_MIN), instruction caption. */
const AUDIT = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !el.closest('[hidden]'); };
  const sel = 'button, [role="button"], .rb-pal, .rb-slot, .mc-ans, .mc-word, .swatch, .wiz-tile, .tile';
  const measure = (s, min) => [...document.querySelectorAll('#app ' + s.split(', ').join(', #app '))]
    .filter((el) => vis(el) && !el.closest('.settings') && !el.closest('.rb-block-body') && !el.classList.contains('is-taken'))
    .map((el) => { const r = el.getBoundingClientRect(); return { el, w: r.width, h: r.height }; })
    .filter((x) => x.w < min - 0.5 || x.h < min - 0.5)
    .map((x) => (x.el.className.baseVal ?? x.el.className) + ' ' + Math.round(x.w) + 'x' + Math.round(x.h));
  const small = [...measure(sel, 64), ...measure(${JSON.stringify(PZ_TAP_SEL)}, 64),
    ...measure(${JSON.stringify(BOARD_SEL)}, ${BOARD_TAP_MIN}).map((s) => 'board: ' + s)];
  // Puzzle boards drawn as one <svg> (no element per cell): jigsaw spots stay >= 64 px; maze cells
  // use the board exception (the animal is dragged, never aimed).
  document.querySelectorAll('#app .pz-jigsaw .pz-board').forEach((el) => {
    const r = el.querySelector('.pz-board-svg').getBoundingClientRect();
    const w = r.width / Number(el.dataset.cols); const h = r.height / Number(el.dataset.rows);
    if (r.width > 0 && (w < 63.5 || h < 63.5)) small.push('jigsaw spot ' + Math.round(w) + 'x' + Math.round(h));
  });
  document.querySelectorAll('#app .pz-board-maze').forEach((el) => {
    const f = el.querySelector('.pz-maze-floor'); const r = (f || el).getBoundingClientRect(); const n = Number(el.dataset.size);
    if (r.width > 0 && (r.width / n < ${BOARD_TAP_MIN} - 0.5 || r.height / n < ${BOARD_TAP_MIN} - 0.5)) small.push('board: maze cell ' + Math.round(r.width / n) + 'x' + Math.round(r.height / n));
  });
  const se = document.scrollingElement;
  const root = document.querySelector('.screen-root');
  return {
    pageScroll: se.scrollHeight - innerHeight,
    pageScrollX: se.scrollWidth - innerWidth,
    small: [...new Set(small)].slice(0, 6),
    caption: (document.querySelector('.topbar-caption') || {}).textContent || '',
    oops: !!document.querySelector('.oops'),
  };
})()`;

// ---------------------------------------------------------------------------------------------
async function testCore() {
  section('Start screen, home, parent gate, settings');
  const b = await launch({ width: 390, height: 844, touch: true });
  try {
    await b.goto();
    check(await b.eval("!!document.querySelector('.splash-play') && document.body.classList.contains('is-splash')"), 'start screen shows the play button');
    await b.tap('.splash-play');
    await b.waitFor("document.body.dataset.screen === 'home'");
    await tapsOk(b);
    const tiles = await b.eval("[...document.querySelectorAll('.tile')].map(t => t.dataset.id + ':' + t.dataset.status)");
    check(tiles.length === registry.modules.length, `home shows ${registry.modules.length} tiles`, tiles.join(','));
    const art404 = await b.eval("[...document.querySelectorAll('.tile img')].filter(i => !i.complete || !i.naturalWidth).length");
    check(art404 === 0, 'all home tile art loads');
    check((await b.eval(AUDIT)).caption.length > 0, 'home speaks an instruction (caption set)');
    // locked tile: stays home (when the registry still has one)
    if (registry.modules.some((m) => m.status !== 'ready')) {
      await b.tap('.tile[data-status="locked"]');
      check(await b.eval("document.body.dataset.screen") === 'home', 'locked tile stays on home');
    }
    // parent gate: cancel, then a short hold, then a full hold
    await b.tap('.btn-gear');
    check(await b.eval("!!document.querySelector('.gate')"), 'gear opens the parent gate');
    await b.hold('.gate-hold', 1200);
    check(await b.eval("!!document.querySelector('.gate') && document.body.dataset.screen === 'home'"), 'a 1.2 s hold does not open settings');
    await b.hold('.gate-hold', 3400);
    await b.sleep(500);
    check(await b.eval("document.body.dataset.screen") === 'settings', '3 s hold opens settings (and the release does not click through)');
    const st = await storage(b);
    check(!st.settings, 'gate release did not flip any setting', JSON.stringify(st));
    // The page appears at once; each game's section arrives with its code (in any order).
    await b.waitFor("(() => { const s = document.querySelector('.settings'); return !!s && /Unlock all puzzle levels/i.test(s.innerText) && /Read word answers aloud/i.test(s.innerText); })()", { timeout: 10000 }).catch(() => {});
    const sectionsText = await b.eval("(document.querySelector('.settings') || {}).innerText || ''");
    check(/Unlock all puzzle levels/i.test(sectionsText), 'robot setting listed');
    check(/Read word answers aloud/i.test(sectionsText), 'Loop Machine setting listed');
    // direct #/settings without the gate is refused
    await b.eval("location.hash = '#/'"); await b.waitFor("document.body.dataset.screen === 'home'");
    await b.eval("location.hash = '#/settings'"); await b.sleep(600);
    check(await b.eval("document.body.dataset.screen") === 'home', 'typing #/settings without the gate goes home');
    await voiceCheck(b, 'core');
    checkErrors(b, 'core');
  } finally { await b.close(); }
}

// ---------------------------------------------------------------------------------------------
async function buildProgram(b, program) {
  for (const step of program) {
    if (typeof step === 'string') {
      await b.tap(`.rb-pal[data-card="${step}"]`, { wait: 220 });
    } else {
      await b.tap(`.rb-pal[data-card="repeat${step.repeat}"]`, { wait: 220 });
      for (const d of step.do) await b.tap(`.rb-pal[data-card="${d}"]`, { wait: 220 });
    }
  }
}

async function testRobot() {
  section('Robot Puzzles');
  const b = await launch({ width: 1024, height: 768, touch: true });
  try {
    await start(b);
    await go(b, '#/robot', 'robot');
    check(await b.eval("document.querySelectorAll('.rb-lvl-num').length") === levels.length, `level select shows ${levels.length} levels`);
    // Level 1 by DRAGGING the card into the strip
    await go(b, '#/robot/1', 'robot');
    const card = levels[0].solution[0];
    await b.drag(`.rb-pal[data-card="${card}"]`, '.rb-strip', { steps: 14, wait: 400 });
    const placed = await b.eval("document.querySelectorAll('.rb-strip [data-card]').length");
    check(placed === 1, 'drag a card into the strip');
    await b.tap('.rb-play');
    await b.waitFor("!!document.querySelector('.rb-win')", { timeout: 15000 }).then(() => pass('level 1 solved by dragging'), () => fail('level 1 solved by dragging'));
    check((await storage(b)).robot?.done?.[levels[0].id] === true, 'level 1 progress saved');
    // The speaker button after a win repeats "<praise> Tap the green arrow for the next puzzle!"
    // as its two recordings (never one joined line for the device voice).
    await notSpeaking(b);
    const winCaption = await b.eval("document.querySelector('.topbar-caption').textContent");
    const before = await b.eval(`${SPEECH}.then((s) => ({ ...s.stats }))`);
    await tapsOk(b);
    await b.tap('.topbar-replay', { wait: 300 });
    await notSpeaking(b);
    const after = await b.eval(`${SPEECH}.then((s) => ({ stats: { ...s.stats }, unrecorded: [...s.unrecorded] }))`);
    check(/Tap the green arrow/.test(winCaption) && after.stats.started >= before.started + 2 && after.stats.device === before.device
      && !after.unrecorded.some((k) => /green arrow/.test(k)), 'replay after a win plays the recorded praise + next-puzzle lines', `${winCaption} ${JSON.stringify({ before, after })}`);
    // Nothing talks while the app is hidden: lines a game timer asks for then are dropped, and
    // the instruction is said again on return.
    await go(b, '#/robot', 'robot');
    await go(b, '#/robot/1', 'robot');
    await b.tap(`.rb-pal[data-card="${card}"]`, { wait: 250 });
    check(!(await b.eval("!!document.querySelector('.rb-win')")), 'level 1 opens fresh (no win card yet)');
    await b.tap('.rb-play', { wait: 0 });
    await b.eval(HIDE_PAGE);
    const hidden0 = await b.eval(`${SPEECH}.then((s) => ({ ...s.stats }))`);
    const won = await b.waitFor("!!document.querySelector('.rb-win')", { timeout: 15000 }).then(() => true, () => false);
    await b.sleep(3000); // the win line (after ~0.75 s) and the queued next-puzzle line
    const hidden1 = await b.eval(`${SPEECH}.then((s) => ({ ...s.stats }))`);
    check(won && hidden1.started === hidden0.started && hidden1.device === hidden0.device && hidden1.hidden >= hidden0.hidden + 2,
      'nothing speaks while the app is hidden (the win lines are dropped)', JSON.stringify({ won, hidden0, hidden1 }));
    await b.eval(SHOW_PAGE);
    await b.sleep(800);
    const shown = await b.eval(`${SPEECH}.then((s) => ({ ...s.stats }))`);
    check(shown.started > hidden1.started, 'back from hidden: the instruction is said again', JSON.stringify({ hidden1, shown }));
    await notSpeaking(b);
    // A wrong program twice -> robot stays put, then the hint appears (level 2)
    await go(b, '#/robot/2', 'robot');
    const wrongCard = ['up', 'down', 'left', 'right'].find((c) => levels[1].cards.includes(c) && c !== levels[1].solution[0]) || levels[1].cards[0];
    for (let i = 0; i < 2; i++) {
      await b.eval("(() => { const c = [...document.querySelectorAll('#topbar button')].find(x => /clear/i.test(x.getAttribute('aria-label') || '')); if (c) c.click(); })()");
      await b.sleep(250);
      await b.tap(`.rb-pal[data-card="${wrongCard}"]`, { wait: 250 });
      await b.tap('.rb-play');
      await b.waitFor("!document.querySelector('.rb-play.is-running')", { timeout: 12000 });
      await b.sleep(900);
    }
    check(!(await b.eval("!!document.querySelector('.rb-win')")), 'a wrong program does not win');
    const hintDots = await b.eval("(() => { const l = document.querySelector('.rb-hint-layer'); return l ? l.querySelectorAll('*').length : 0; })()");
    check(hintDots > 0, 'hint path appears after 2 misses');
    // Loop levels by TAPPING their reference solution (first loop level, first 2-arrow-body level, finale)
    await unlockAllPuzzles(b);
    const loopIdx = levels.findIndex((l) => l.cards.some((c) => c.startsWith('repeat')));
    const twoBodyIdx = levels.findIndex((l) => (l.solution || []).some((s) => typeof s === 'object' && s.do.length >= 2));
    for (const idx of [...new Set([loopIdx, twoBodyIdx, levels.length - 1])].filter((i) => i >= 0)) {
      await go(b, `#/robot/${idx + 1}`, 'robot');
      await buildProgram(b, levels[idx].solution);
      await b.tap('.rb-play');
      const ok = await b.waitFor("!!document.querySelector('.rb-win')", { timeout: 25000 }).then(() => true, () => false);
      check(ok, `level ${idx + 1} (${levels[idx].id}) solved with its reference program`);
    }
    await voiceCheck(b, 'robot');
    checkErrors(b, 'robot');
  } finally { await b.close(); }
}

// ---------------------------------------------------------------------------------------------
async function testColoring() {
  section('Coloring');
  const b = await launch({ width: 390, height: 844, touch: true });
  try {
    await start(b);
    await go(b, '#/coloring', 'coloring');
    for (let step = 1; step <= 3; step++) {
      await b.waitFor("document.querySelectorAll('.wiz-tile').length > 0");
      await b.sleep(400);
      await b.tap(`.wiz-tile:nth-of-type(${step + 1})`, { wait: 1200 });
    }
    const onPaint = await b.waitFor("!!document.querySelector('.paint-stage [data-region]')", { timeout: 8000 }).then(() => true, () => false);
    check(onPaint, 'wizard (animal -> accessory -> place) leads to the paint screen');
    await tapsOk(b);
    await b.tap('.swatch[data-color]:first-child');
    const target = await b.eval(`(() => {
      const regs = [...document.querySelectorAll('.paint-stage [data-region]')].map(el => ({ el, r: el.getBoundingClientRect() }))
        .filter(x => x.r.width > 40 && x.r.height > 40).sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height);
      const x = regs[Math.min(3, regs.length - 1)]; if (!x) return null;
      // a point that really hits this region
      for (let i = 1; i < 10; i++) for (let j = 1; j < 10; j++) {
        const px = x.r.left + x.r.width * i / 10, py = x.r.top + x.r.height * j / 10;
        if (document.elementFromPoint(px, py) === x.el) return { id: x.el.dataset.region, x: px, y: py, before: x.el.getAttribute('fill') };
      }
      return null;
    })()`);
    if (!target) { fail('found a tappable region'); } else {
      await b.tap({ x: target.x, y: target.y }, { wait: 400 });
      const after = await b.eval(`document.querySelector('[data-region="${target.id}"]').getAttribute('fill')`);
      check(after.toUpperCase() !== target.before.toUpperCase(), 'tapping a region fills it', `${target.before} -> ${after}`);
      await b.tap('.paint-undo', { wait: 400 });
      const undone = await b.eval(`document.querySelector('[data-region="${target.id}"]').getAttribute('fill')`);
      check(undone.toUpperCase() === target.before.toUpperCase(), 'undo restores the colour');
      await b.tap({ x: target.x, y: target.y }, { wait: 600 });
    }
    // Print behind the parent gate (window.print stubbed)
    await b.eval("window.print = () => { window.__printed = (window.__printed || 0) + 1; window.__printSVG = document.querySelector('#print-root svg') ? document.querySelector('#print-root svg').outerHTML : ''; }");
    await b.tap('.col-print');
    check(await b.eval("!!document.querySelector('.gate')"), 'print asks for the parent gate');
    await b.hold('.gate-hold', 3400);
    await b.sleep(900);
    check(await b.eval('window.__printed') === 1, 'print runs after the gate');
    const printOk = await b.eval(`(() => { const s = window.__printSVG || ''; const fills = [...s.matchAll(/class="region"[^>]*fill="([^"]+)"|fill="([^"]+)"[^>]*data-region/g)];
      return s.length > 1000 && !/data-region/.test(s) ? 'clean' : (s.length ? 'has-data-region' : 'empty'); })()`);
    check(printOk === 'clean', 'print output is a clean outline svg', printOk);
    // Fills survive a reload
    await b.reload();
    await b.tap('.splash-play');
    await b.waitFor("!!document.body.dataset.screen");
    await go(b, '#/coloring/paint', 'coloring');
    if (target) {
      const kept = await b.eval(`(() => { const el = document.querySelector('[data-region="${target.id}"]'); return el && el.getAttribute('fill'); })()`);
      check(kept && kept.toUpperCase() !== target.before.toUpperCase(), 'colours are saved across a reload', String(kept));
    }
    await voiceCheck(b, 'coloring');
    checkErrors(b, 'coloring');
  } finally { await b.close(); }
}

// ---------------------------------------------------------------------------------------------
async function answerRound(b, { wrongFirst = false } = {}) {
  await b.waitFor("(() => { const p = document.querySelector('.mc-play'); return p && (p.dataset.state === 'ready' || p.dataset.state === 'done'); })()", { timeout: 20000 });
  await tapsOk(b);
  const st = await b.eval("(() => { const p = document.querySelector('.mc-play'); return { id: p.dataset.roundId, state: p.dataset.state }; })()");
  if (st.state === 'done') return { done: true };
  const round = machine.rounds.find((r) => r.id === st.id);
  if (!round) return { error: `unknown round id ${st.id}` };
  let hinted = null;
  if (round.type === 'order') {
    for (const w of round.words) {
      const ok = await b.eval(`(() => { const el = [...document.querySelectorAll('.mc-tray .mc-word')].find(e => e.dataset.word === ${JSON.stringify(w)}); if (!el) return false; el.id = '__w'; return true; })()`);
      if (!ok) return { error: `word card not found: ${w} (${round.id})` };
      await b.tap('#__w', { wait: 260 });
      await b.eval("(() => { const e = document.getElementById('__w'); if (e) e.removeAttribute('id'); })()");
    }
  } else {
    const key = JSON.stringify(round.answer);
    if (wrongFirst) {
      const before = await b.eval("[...document.querySelectorAll('.mc-ans')].filter(a => !a.disabled).length");
      for (let i = 0; i < 2; i++) {
        const wrong = await b.eval(`(() => { const el = [...document.querySelectorAll('.mc-ans')].find(a => !a.disabled && a.dataset.choice !== ${JSON.stringify(key)}); if (!el) return false; el.id = '__x'; return true; })()`);
        if (!wrong) break;
        await b.tap('#__x', { wait: 900 });
        await b.eval("(() => { const e = document.getElementById('__x'); if (e) e.removeAttribute('id'); })()");
        await b.waitFor("document.querySelector('.mc-play').dataset.state === 'ready'", { timeout: 8000 }).catch(() => {});
      }
      const after = await b.eval("[...document.querySelectorAll('.mc-ans')].filter(a => !a.disabled).length");
      hinted = { before, after };
    }
    const found = await b.eval(`(() => { const el = [...document.querySelectorAll('.mc-ans')].find(a => a.dataset.choice === ${JSON.stringify(key)}); if (!el) return false; el.id = '__a'; return true; })()`);
    if (!found) return { error: `answer button not found for ${round.id}` };
    await b.tap('#__a', { wait: 200 });
  }
  await b.waitFor(`(() => { const p = document.querySelector('.mc-play'); return !p || p.dataset.roundId !== ${JSON.stringify(st.id)} || p.dataset.state === 'done'; })()`, { timeout: 20000 });
  return { id: st.id, type: round.type, hinted };
}

async function testMachine() {
  section('Loop Machine');
  const b = await launch({ width: 390, height: 844, touch: true });
  try {
    await start(b);
    // "Read word answers aloud" on: the read-aloud lines (answer choices, and word-order cards in
    // their scrambled order) are said too, so the voice check covers them.
    await b.eval("import('./js/core/storage.js').then((m) => { m.storage.set('machine.readAloud', true); return true; })");
    const tiers = machine.tiers.map((t) => t.id);
    for (let i = 0; i < tiers.length; i++) {
      await go(b, '#/machine', 'machine');
      check(await b.eval("document.querySelectorAll('.mc-tier').length") === tiers.length, `tier picker shows ${tiers.length} machines`);
      await b.tap(`.mc-tier:nth-of-type(${i + 1})`, { wait: 600 });
      const types = new Set();
      let rounds = 0;
      let error = null;
      let hintInfo = null;
      for (let k = 0; k < machine.sessionLength + 2; k++) {
        // Two wrong taps on the first answer-button round from round 2 on (word-order rounds have
        // no answer buttons, so a session that opens with one tries the next round instead).
        const r = await answerRound(b, { wrongFirst: k >= 1 && !hintInfo });
        if (r.done) break;
        if (r.error) { error = r.error; break; }
        rounds++;
        types.add(r.type);
        if (r.hinted) hintInfo = r.hinted;
      }
      const done = await b.waitFor("document.querySelector('.mc-play') && document.querySelector('.mc-play').dataset.state === 'done'", { timeout: 15000 }).then(() => true, () => false);
      check(!error && done && rounds === machine.sessionLength, `${tiers[i]} machine: full ${machine.sessionLength}-round session completes`, error || `rounds=${rounds} done=${done}`);
      // The wrong answers tapped (2, or the only one in a 2-choice round) grey out and stay visible.
      check(!!hintInfo && hintInfo.before - hintInfo.after >= Math.min(2, hintInfo.before - 1), `${tiers[i]}: 2 wrong answers grey out`, hintInfo ? JSON.stringify(hintInfo) : 'no answer-button round after round 1');
      console.log(`        round types played: ${[...types].join(', ')}`);
      const best = (await storage(b)).machine?.best?.[tiers[i]];
      check(best != null, `${tiers[i]}: best score saved`, String(best));
    }
    await voiceCheck(b, 'machine');
    checkErrors(b, 'machine');
  } finally { await b.close(); }
}

// ---------------------------------------------------------------------------------------------
// Records every line passed to speech.say (the spy keeps the original behaviour).
const SAID_SPY = `${SPEECH}.then((s) => {
  if (!window.__said) {
    window.__said = [];
    const say = s.say;
    s.say = function (text, opts) { window.__said.push(...[].concat(text)); return say.call(this, text, opts); };
  }
  window.__said.length = 0;
  return true;
})`;
const said = (b) => b.eval('window.__said ? [...window.__said] : []');

/** Tap the centre of the element `js` (a page expression) finds; false if there is none. */
async function tapAt(b, js, wait = 300) {
  const p = await b.eval(`(() => { const el = ${js}; if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!p) return false;
  await b.tap(p, { wait });
  return true;
}

const ckSaved = (b, mode) => b.eval(`import('./js/core/storage.js').then((m) => m.storage.get('games.checkers.game.${mode}', null))`);
const ckPieces = (b) => b.eval("[...document.querySelectorAll('.ck-piece:not(.is-taken)')].map((el) => el.dataset.p + '@' + el.style.left + ',' + el.style.top).sort().join(' ')");
const ckSide = (b) => b.eval("(document.querySelector('.ck-turn') || {}).dataset?.side || ''");
// The child can act: no move sliding, no robot thinking, glowing pieces showing.
const CK_READY = "(() => { const c = document.querySelector('.ck-turn'); return !!c && !c.classList.contains('is-robot') && document.querySelectorAll('.ck-piece.is-movable').length > 0; })()";

/** One legal move by tapping: the first glowing checker, then its first glowing spot (and any further jumps). */
async function ckTapMove(b) {
  await b.waitFor(CK_READY, { timeout: 15000 });
  if (!(await tapAt(b, "document.querySelector('.ck-piece.is-movable')"))) return false;
  for (let i = 0; i < 8; i++) {
    const ok = await tapAt(b, "document.querySelector('.ck-sq.is-target')", 450);
    if (!ok) break;
  }
  return true;
}

async function testGames() {
  section('Games: picker, checkers against a robot and a friend');
  const b = await launch({ width: 390, height: 844, touch: true });
  try {
    await start(b);
    await b.eval(SAID_SPY);
    // Home tile -> game picker: Checkers and Chess ready (chess has its own section below).
    await b.tap('.tile[data-id="games"]', { wait: 600 });
    await b.waitFor("document.body.dataset.screen === 'games' && document.querySelectorAll('.gm-game').length > 0");
    await tapsOk(b);
    const games = await b.eval("[...document.querySelectorAll('.gm-game')].map((g) => g.dataset.game + ':' + g.dataset.status).join(',')");
    check(games === 'checkers:ready,chess:ready', 'game picker: checkers and chess ready', games);
    // Checkers -> opponent picker -> the easiest robot.
    await b.tap('.gm-game[data-game="checkers"]', { wait: 600 });
    await b.waitFor("location.hash === '#/games/checkers' && document.querySelectorAll('.gm-opp').length > 0");
    await tapsOk(b);
    const opps = await b.eval("[...document.querySelectorAll('.gm-opp')].map((o) => o.dataset.mode).join(',')");
    check(opps === 'sleepy,playful,clever,brainy,friend', 'opponent picker: four robots + play a friend', opps);
    await b.tap('.gm-opp[data-mode="sleepy"]', { wait: 600 });
    await b.waitFor("location.hash === '#/games/checkers/sleepy' && document.querySelectorAll('.ck-piece').length === 24");
    await tapsOk(b);
    await notSpeaking(b);

    // A legal move by tapping, then the robot replies.
    const start0 = await ckPieces(b);
    check(await ckTapMove(b), 'tap a glowing checker, then a glowing spot');
    const replied = await b.waitFor(`(async () => { const s = await import('./js/core/storage.js').then((m) => m.storage.get('games.checkers.game.sleepy', null)); return !!s && s.moves.length === 2 && ${CK_READY}; })()`, { timeout: 15000 }).then(() => true, () => false);
    const sv1 = await ckSaved(b, 'sleepy');
    check(replied, 'the move is played and the robot replies (both saved)', JSON.stringify(sv1));
    const afterReply = await ckPieces(b);
    check(afterReply !== start0, 'the board changed');

    // Two taps on the child's own checker that cannot move -> the hint shows (a piece and dots).
    await notSpeaking(b);
    await b.eval('window.__said.length = 0');
    const stuck = "[...document.querySelectorAll('.ck-piece')].find((el) => Number(el.dataset.p) > 0 && !el.classList.contains('is-movable'))";
    await tapAt(b, stuck, 500);
    const hint1 = await b.eval("document.querySelectorAll('.ck-piece.is-hinted, .ck-sq.is-hint').length");
    await tapAt(b, stuck, 700);
    const hint2 = await b.eval("({ piece: document.querySelectorAll('.ck-piece.is-hinted').length, dots: document.querySelectorAll('.ck-sq.is-hint').length })");
    const missSaid = await said(b);
    check(hint1 === 0 && hint2.piece === 1 && hint2.dots >= 1, 'two taps on a checker that cannot move -> the hint appears', JSON.stringify({ hint1, hint2, missSaid }));
    // (If the robot's reply left a jump, the miss line is the forced-jump one.)
    check((missSaid.includes('That checker can’t move right now.') || missSaid.includes('You have to jump! Tap the glowing checker.')) && missSaid.includes('Here’s a hint! Follow the sparkly dots.'), 'the misses and the hint are spoken', JSON.stringify(missSaid));
    check((await ckSaved(b, 'sleepy')).moves.length === 2, 'a tap on a checker that cannot move does not change the game');

    // Undo against a robot takes back the robot's reply and the child's move.
    await b.tap('.ck-undo', { wait: 500 });
    const undone = { moves: (await ckSaved(b, 'sleepy')).moves.length, pieces: await ckPieces(b), side: await ckSide(b) };
    check(undone.moves === 0 && undone.pieces === start0 && undone.side === 'red', 'undo takes back the robot reply and the child move', JSON.stringify({ moves: undone.moves, side: undone.side }));

    // Play again, then a reload resumes the saved game exactly.
    await ckTapMove(b);
    await b.waitFor(`(async () => { const s = await import('./js/core/storage.js').then((m) => m.storage.get('games.checkers.game.sleepy', null)); return !!s && s.moves.length === 2 && ${CK_READY}; })()`, { timeout: 15000 }).catch(() => {});
    const before = { save: await ckSaved(b, 'sleepy'), pieces: await ckPieces(b) };
    await b.reload();
    await b.tap('.splash-play');
    await b.waitFor("document.body.dataset.screen === 'games' && document.querySelectorAll('.ck-piece').length > 0", { timeout: 10000 }).catch(() => {});
    if (await b.eval("location.hash") !== '#/games/checkers/sleepy') await go(b, '#/games/checkers/sleepy', 'games');
    await b.waitFor(CK_READY, { timeout: 10000 }).catch(() => {});
    const resumed = { save: await ckSaved(b, 'sleepy'), pieces: await ckPieces(b), caption: await b.eval("document.querySelector('.topbar-caption').textContent") };
    check(before.save?.moves.length === 2 && JSON.stringify(resumed.save) === JSON.stringify(before.save) && resumed.pieces === before.pieces,
      'a reload resumes the saved game (same moves, same board)', JSON.stringify({ before: before.save, after: resumed.save }));
    check(/keep playing/i.test(resumed.caption), 'the resumed game says "Let’s keep playing!"', resumed.caption);
    await b.eval(SAID_SPY);

    // Friend mode: Red, then Black, then Red again (one device, the board never turns).
    await go(b, '#/games/checkers/friend', 'games');
    const turns = [await ckSide(b)];
    for (let i = 0; i < 2; i++) {
      await ckTapMove(b);
      await b.waitFor(`(document.querySelector('.ck-turn') || {}).dataset?.side === ${JSON.stringify(i ? 'red' : 'black')}`, { timeout: 8000 }).catch(() => {});
      await b.sleep(300);
      turns.push(await ckSide(b));
    }
    const glowRed = await b.eval("(() => { const g = [...document.querySelectorAll('.ck-piece.is-movable')]; return g.length > 0 && g.every((el) => Number(el.dataset.p) > 0); })()");
    check(turns.join(',') === 'red,black,red' && glowRed, 'friend mode: turns alternate red, black, red (only red glows again)', `${turns.join(',')} glowRed=${glowRed}`);
    check((await ckSaved(b, 'friend'))?.moves.length === 2, 'friend game saved separately');
    await voiceCheck(b, 'games');
    checkErrors(b, 'games');
  } finally { await b.close(); }
}

/**
 * A checkers save (rules.js move names from the opening) that ends where `want` happens:
 * 'doover' (Blue to move and every Blue move wins: an easy robot offers the do-over),
 * 'redWins' or 'blueWins' (the game is over). Seeded random games, the winning side greedy.
 */
function ckScenario(want) {
  for (let seed = 1; seed < 2000; seed++) {
    let x = seed;
    const random = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
    const winner = want === 'redWins' ? ck.RED : -ck.RED;
    let s = ck.newGame();
    const moves = [];
    for (let ply = 0; ply < 400; ply++) {
      const legal = ck.legalMoves(s);
      const st = ck.gameStatus(s, legal);
      if (want === 'doover' && !st.over && s.turn !== ck.RED && legal.every((m) => ck.wouldWin(s, m))) return ckFlow.saveOf(moves);
      if (st.over) {
        if (want !== 'doover' && st.winner === winner) return ckFlow.saveOf(moves);
        break;
      }
      // The winning side takes the most pieces it can; the other side plays at random.
      const pool = s.turn === winner ? legal.filter((m) => m.captures.length === Math.max(...legal.map((n) => n.captures.length))) : legal;
      const m = pool[Math.floor(random() * pool.length)];
      moves.push(m);
      s = ck.applyMove(s, m);
    }
  }
  throw new Error(`no checkers ${want} game found`);
}

async function testGameCards() {
  section('Games: checkers do-over and end cards (placement, 64px buttons, no scroll)');
  const b = await launch({ width: 360, height: 640, touch: true });
  const setSave = (mode, save) => b.eval(`import('./js/core/storage.js').then((m) => { m.storage.set('games.checkers.game.${mode}', ${JSON.stringify(save)}); return true; })`);
  const cardInfo = () => b.eval(`(() => { const c = document.querySelector('.ck-card'); if (!c) return null; const r = c.getBoundingClientRect();
    return { cls: c.className, inView: r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 }; })()`);
  const saves = { doover: ckScenario('doover'), win: ckScenario('redWins'), good: ckScenario('blueWins') };
  try {
    await start(b);
    for (const [w, h] of [[360, 640], [640, 360]]) {
      await b.setViewport(w, h);
      for (const [kind, mode] of [['win', 'clever'], ['good', 'clever'], ['doover', 'sleepy']]) {
        await go(b, '#/games', 'games');
        await setSave(mode, saves[kind]);
        await go(b, `#/games/checkers/${mode}`, 'games');
        await b.waitFor(`!!document.querySelector('.ck-card.is-${kind}')`, { timeout: 10000 }).catch(() => {});
        await b.sleep(300);
        const card = await cardInfo();
        const a = await b.eval(AUDIT);
        const placed = card ? (/is-over/.test(card.cls) ? 'over' : /is-compact/.test(card.cls) ? 'compact' : 'beside') : 'none';
        check(!!card && card.cls.includes(`is-${kind}`) && card.inView && !a.small.length && a.pageScroll <= 1 && a.pageScrollX <= 1 && !!a.caption.trim() && !a.oops,
          `${w}x${h}: the ${kind} card shows (${placed}), in view, 64px buttons, no scroll`, JSON.stringify({ card, a }));
        if (kind === 'doover') {
          // The green button goes back to a child turn with a hint, the card gone.
          await b.tap('.ck-card-go', { wait: 600 });
          await b.waitFor(CK_READY, { timeout: 5000 }).catch(() => {});
          const after = { card: !!(await cardInfo()), hinted: await b.eval("document.querySelectorAll('.ck-piece.is-hinted').length"),
            moves: (await ckSaved(b, 'sleepy'))?.moves.length, side: await ckSide(b) };
          check(!after.card && after.hinted === 1 && after.side === 'red' && after.moves < saves.doover.moves.length,
            `${w}x${h}: the do-over button goes back to the child's turn with a hint`, JSON.stringify(after));
        }
      }
    }
    checkErrors(b, 'game cards');
  } finally { await b.close(); }
}

// ---------------------------------------------------------------------------------------------
// Chess (js/modules/games/chess/): the picker, a robot game, friend games (checkmate end card,
// promotion picker, castling), a lesson and puzzles solved by taps, bad routes, cards in view.
const csSaved = (b, mode) => b.eval(`import('./js/core/storage.js').then((m) => m.storage.get('games.chess.game.${mode}', null))`);
const csStore = (b, key) => b.eval(`import('./js/core/storage.js').then((m) => m.storage.get('games.${key}', null))`);
const csSetSave = (b, mode, moves) => b.eval(`import('./js/core/storage.js').then((m) => { m.storage.set('games.chess.game.${mode}', ${JSON.stringify({ v: 1, moves })}); return true; })`);
const CS_READY = "(() => { const c = document.querySelector('.ck-turn'); return !!c && !c.classList.contains('is-robot') && document.querySelectorAll('.ck-piece.is-movable').length > 0; })()";
const csPieces = (b) => b.eval("[...document.querySelectorAll('.ck-piece:not(.is-taken)')].map((el) => el.dataset.p + '@' + el.style.left + ',' + el.style.top).sort().join(' ')");
const csTap = (b, sq, wait = 350) => tapAt(b, `document.querySelector('.ck-sq[data-sq="${sq}"]')`, wait);
const sqOf = (name) => cs.sqFromName(name);

/** Move names from the opening to a position where White (to move) can promote a pawn. Seeded random games. */
function csPromotionSave() {
  for (let seed = 1; seed < 4000; seed++) {
    let x = seed;
    const random = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
    let s = cs.newGame();
    const names = [];
    for (let ply = 0; ply < 300; ply++) {
      const legal = cs.legalMoves(s);
      if (cs.gameStatus(s, legal).over) break;
      const promo = legal.find((m) => m.promo && m.promo === cs.QUEEN);
      if (s.turn === cs.WHITE && promo) return { moves: names, from: promo.from, to: promo.to };
      // White pushes pawns and takes; Black plays at random.
      const pushes = legal.filter((m) => s.turn === cs.WHITE && (cs.typeOf(m.piece) === cs.PAWN || m.captured));
      const pool = pushes.length && random() < 0.8 ? pushes : legal;
      const m = pool[Math.floor(random() * pool.length)];
      names.push(cs.moveName(m));
      s = cs.applyMove(s, m);
    }
  }
  throw new Error('no chess promotion game found');
}

/**
 * Chess saves (UCI names from the opening) for the end and do-over cards. 'doover': a hand-built
 * game (random play never finds one) ending with White's Rf1-e1+, where Black's only legal move,
 * ...Qxe1, checkmates on the back rank, so an easy robot offers the do-over. 'win': Scholar's
 * mate (White, the child, wins). 'good': Fool's mate (the robot wins). 'tie': a 10-move stalemate.
 */
const CS_CARD_SAVES = {
  doover: ['e2e4', 'e7e5', 'd2d4', 'e5d4', 'g1h3', 'g8h6', 'f1a6', 'b8a6', 'd1f3', 'b7b5', 'e1g1', 'c8b7',
    'f3g3', 'b7d5', 'e4d5', 'f8a3', 'b2a3', 'c7c5', 'g3f3', 'd8a5', 'g1h1', 'a8d8', 'h1g1', 'h8f8', 'f1e1'],
  win: ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7'],
  good: ['f2f3', 'e7e5', 'g2g4', 'd8h4'],
  tie: ['e2e3', 'a7a5', 'd1h5', 'a8a6', 'h5a5', 'h7h5', 'h2h4', 'a6h6', 'a5c7', 'f7f6', 'c7d7', 'e8f7',
    'd7b7', 'd8d3', 'b7b8', 'd3h7', 'b8c8', 'f7g6', 'c8e6'],
};

async function testChessCards() {
  section('Games: chess do-over and end cards (placement, 64px buttons, no scroll)');
  // The saves must do what they claim (checked with the rules, so a bad save fails here, not as a missing card).
  const st = Object.fromEntries(Object.entries(CS_CARD_SAVES).map(([k, names]) => [k, cs.replay(names)]));
  const onlyMates = !!st.doover && cs.legalMoves(st.doover).every((m) => cs.wouldMate(st.doover, m));
  const ends = ['win', 'good', 'tie'].map((k) => (st[k] ? cs.gameStatus(st[k]) : {}));
  check(onlyMates && ends[0].winner === cs.WHITE && ends[1].winner === cs.BLACK && ends[2].over && ends[2].winner === 0 && ends[2].reason === 'stalemate',
    'chess card saves: every Black move mates (do-over), White mates, Black mates, stalemate', JSON.stringify(ends));
  const b = await launch({ width: 360, height: 640, touch: true });
  const cardInfo = () => b.eval(`(() => { const c = document.querySelector('.ck-card'); if (!c) return null; const r = c.getBoundingClientRect();
    return { cls: c.className, inView: r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 }; })()`);
  try {
    await start(b);
    for (const [w, h] of [[360, 640], [640, 360]]) {
      await b.setViewport(w, h);
      for (const [kind, mode] of [['win', 'clever'], ['good', 'brainy'], ['tie', 'friend'], ['doover', 'sleepy'], ['doover', 'playful']]) {
        await go(b, '#/games', 'games');
        await csSetSave(b, mode, CS_CARD_SAVES[kind]);
        await go(b, `#/games/chess/${mode}`, 'games');
        await b.waitFor(`!!document.querySelector('.ck-card.is-${kind}')`, { timeout: 10000 }).catch(() => {});
        await b.sleep(300);
        const card = await cardInfo();
        const a = await b.eval(AUDIT);
        const placed = card ? (/is-over/.test(card.cls) ? 'over' : /is-compact/.test(card.cls) ? 'compact' : 'beside') : 'none';
        check(!!card && card.cls.includes(`is-${kind}`) && card.inView && !a.small.length && a.pageScroll <= 1 && a.pageScrollX <= 1 && !!a.caption.trim() && !a.oops,
          `${w}x${h}: the chess ${kind} card shows (${mode}, ${placed}), in view, 64px buttons, no scroll`, JSON.stringify({ card, a }));
        if (kind === 'doover') {
          // The robot never finished the win: nothing was played; the green button goes back to
          // the child's turn (before Rf1-e1) with a hint, the card gone.
          const kept = (await csSaved(b, mode))?.moves.length;
          await b.tap('.ck-card-go', { wait: 600 });
          await b.waitFor(CS_READY, { timeout: 5000 }).catch(() => {});
          const after = { kept, card: !!(await cardInfo()), hinted: await b.eval("document.querySelectorAll('.ck-piece.is-hinted').length"),
            moves: (await csSaved(b, mode))?.moves.length, side: await b.eval("(document.querySelector('.ck-turn') || {}).dataset?.side || ''") };
          check(after.kept === CS_CARD_SAVES.doover.length && !after.card && after.hinted === 1 && after.side === 'white' && after.moves < CS_CARD_SAVES.doover.length,
            `${w}x${h}: ${mode}: the robot does not win; the do-over button goes back to the child's turn with a hint`, JSON.stringify(after));
        }
      }
    }
    checkErrors(b, 'chess end cards');
  } finally { await b.close(); }
}

async function testChess() {
  section('Games: chess (picker, robot game, friend: checkmate, promotion, castling; lessons, puzzles)');
  const b = await launch({ width: 390, height: 844, touch: true });
  try {
    await start(b);
    await b.eval(SAID_SPY);
    await go(b, '#/games', 'games');
    await b.tap('.gm-game[data-game="chess"]', { wait: 600 });
    await b.waitFor("location.hash === '#/games/chess' && document.querySelectorAll('.gm-opp').length > 0");
    await tapsOk(b);
    const opps = await b.eval("[...document.querySelectorAll('.gm-opp')].map((o) => o.dataset.mode).join(',')");
    check(opps === 'sleepy,playful,clever,brainy,friend,lesson,puzzle', 'chess picker: four robots, a friend, lessons, puzzles', opps);

    // A robot game: e2-e4 by taps, the robot replies, both saved.
    await b.tap('.gm-opp[data-mode="sleepy"]', { wait: 600 });
    await b.waitFor("location.hash === '#/games/chess/sleepy' && document.querySelectorAll('.ck-piece').length === 32");
    await tapsOk(b);
    await b.waitFor(CS_READY, { timeout: 10000 });
    await csTap(b, sqOf('e2'));
    const targets = await b.eval("[...document.querySelectorAll('.ck-sq.is-target')].map((el) => el.dataset.sq).sort().join(',')");
    check(targets === [sqOf('e3'), sqOf('e4')].sort().join(','), 'a lifted pawn shows its two landing squares', targets);
    await csTap(b, sqOf('e4'));
    const replied = await b.waitFor(`(async () => { const s = await import('./js/core/storage.js').then((m) => m.storage.get('games.chess.game.sleepy', null)); return !!s && s.moves.length === 2 && ${CS_READY}; })()`, { timeout: 15000 }).then(() => true, () => false);
    const sv = await csSaved(b, 'sleepy');
    check(replied && sv.moves[0] === 'e2e4', 'the move is played and the robot replies (both saved)', JSON.stringify(sv));

    // Two taps on the child's own piece that cannot move -> the hint shows.
    await notSpeaking(b);
    await b.eval('window.__said.length = 0');
    await csTap(b, sqOf('a1'), 500);
    await csTap(b, sqOf('a1'), 900);
    const hint = await b.eval("({ piece: document.querySelectorAll('.ck-piece.is-hinted').length, spot: document.querySelectorAll('.ck-sq.is-hint').length })");
    const missSaid = await said(b);
    check(hint.piece === 1 && hint.spot === 1 && missSaid.includes('That piece can’t move right now.') && missSaid.includes('Here’s a hint! Move the glowing piece to the green spot.'),
      'two taps on a piece that cannot move -> the hint appears and is spoken', JSON.stringify({ hint, missSaid }));

    // Undo takes back the robot's reply and the child's move; the picker shows a saved game.
    await b.tap('.ck-undo', { wait: 500 });
    check((await csSaved(b, 'sleepy')).moves.length === 0 && await b.eval("document.querySelector('.ck-turn').dataset.side") === 'white', 'undo takes back the robot reply and the child move');
    await csTap(b, sqOf('d2'));
    await csTap(b, sqOf('d4'));
    await b.waitFor(`(async () => { const s = await import('./js/core/storage.js').then((m) => m.storage.get('games.chess.game.sleepy', null)); return !!s && s.moves.length === 2 && ${CS_READY}; })()`, { timeout: 15000 }).catch(() => {});

    // A reload resumes the saved game exactly.
    const before = { save: await csSaved(b, 'sleepy'), pieces: await csPieces(b) };
    await b.reload();
    await b.tap('.splash-play');
    await b.waitFor("document.body.dataset.screen === 'games' && document.querySelectorAll('.ck-piece').length > 0", { timeout: 10000 }).catch(() => {});
    if (await b.eval('location.hash') !== '#/games/chess/sleepy') await go(b, '#/games/chess/sleepy', 'games');
    await b.waitFor(CS_READY, { timeout: 10000 }).catch(() => {});
    const resumed = { save: await csSaved(b, 'sleepy'), pieces: await csPieces(b), caption: await b.eval("document.querySelector('.topbar-caption').textContent") };
    check(before.save?.moves.length === 2 && before.save.moves[0] === 'd2d4' && JSON.stringify(resumed.save) === JSON.stringify(before.save) && resumed.pieces === before.pieces,
      'chess: a reload resumes the saved game (same moves, same board)', JSON.stringify({ before: before.save, after: resumed.save }));
    check(/keep playing/i.test(resumed.caption), 'chess: the resumed game says "Let’s keep playing!"', resumed.caption);
    await b.eval(SAID_SPY);
    await go(b, '#/games/chess', 'games');
    check(await b.eval("!!document.querySelector('.gm-opp[data-mode=\"sleepy\"] .gm-saved')"), 'the picker marks the game in progress');

    // Friend: White, then Black, then White again (one device, the board never turns), and the turns are spoken.
    await csSetSave(b, 'friend', []);
    await go(b, '#/games/chess/friend', 'games');
    await b.waitFor(CS_READY, { timeout: 8000 }).catch(() => {});
    await notSpeaking(b);
    await b.eval('window.__said.length = 0');
    const fturns = [await b.eval("document.querySelector('.ck-turn').dataset.side")];
    for (const [from, to, next] of [['e2', 'e4', 'black'], ['e7', 'e5', 'white']]) {
      await csTap(b, sqOf(from));
      await csTap(b, sqOf(to), 500);
      await b.waitFor(`(document.querySelector('.ck-turn') || {}).dataset?.side === '${next}' && ${CS_READY}`, { timeout: 8000 }).catch(() => {});
      fturns.push(await b.eval("document.querySelector('.ck-turn').dataset.side"));
    }
    const glowWhite = await b.eval("(() => { const g = [...document.querySelectorAll('.ck-piece.is-movable')]; return g.length > 0 && g.every((el) => Number(el.dataset.p) > 0); })()");
    await notSpeaking(b);
    const turnSaid = await said(b);
    check(fturns.join(',') === 'white,black,white' && glowWhite && (await csSaved(b, 'friend'))?.moves.join(',') === 'e2e4,e7e5',
      'friend mode: turns alternate white, black, white (only white glows again)', `${fturns.join(',')} glowWhite=${glowWhite}`);
    check(turnSaid.includes('Black’s turn!') && turnSaid.includes('White’s turn!'), 'friend mode: "Black’s turn!" and "White’s turn!" are spoken', JSON.stringify(turnSaid));

    // Friend: Fool's mate -> "Black wins" end card.
    await csSetSave(b, 'friend', ['f2f3', 'e7e5', 'g2g4']);
    await go(b, '#/games/chess', 'games'); // a new hash, so the friend game remounts from the save
    await go(b, '#/games/chess/friend', 'games');
    await b.waitFor(CS_READY, { timeout: 8000 }).catch(() => {});
    await b.eval('window.__said.length = 0');
    check(await b.eval("document.querySelector('.ck-turn').dataset.side") === 'black', 'friend: a resumed game, Black to move');
    await csTap(b, sqOf('d8'));
    await csTap(b, sqOf('h4'));
    await b.waitFor("!!document.querySelector('.ck-card.is-black')", { timeout: 8000 }).catch(() => {});
    await notSpeaking(b);
    const mateSaid = await said(b);
    check(await b.eval("!!document.querySelector('.ck-card.is-black') && !!document.querySelector('.ck-sq.is-check')") && mateSaid.includes('Checkmate! Black wins! Great game!'),
      'friend: checkmate shows the Black wins card and says so', JSON.stringify(mateSaid));

    // Friend: promotion picker (4 big buttons, queen first); pick a knight.
    const promo = csPromotionSave();
    await csSetSave(b, 'friend', promo.moves);
    await go(b, '#/games/chess', 'games'); // a new hash, so the friend game remounts from the save
    await go(b, '#/games/chess/friend', 'games');
    await b.waitFor(CS_READY, { timeout: 8000 }).catch(() => {});
    await csTap(b, promo.from);
    await csTap(b, promo.to, 600);
    const pc = await b.eval("[...document.querySelectorAll('.cs-promo .cs-promo-btn')].map((el) => { const r = el.getBoundingClientRect(); return el.dataset.promo + ':' + Math.round(Math.min(r.width, r.height)); })");
    check(pc.length === 4 && pc[0].startsWith('5:') && pc.every((x) => Number(x.split(':')[1]) >= 64), 'promotion: 4 piece buttons, queen first, each 64px or more', JSON.stringify(pc));
    await tapAt(b, "document.querySelector('.cs-promo-btn[data-promo=\"2\"]')", 700);
    const afterPromo = await csSaved(b, 'friend');
    check(afterPromo.moves.length === promo.moves.length + 1 && afterPromo.moves[afterPromo.moves.length - 1].endsWith('n')
      && await b.eval(`[...document.querySelectorAll('.ck-piece')].some((el) => el.dataset.p === '2' && el.style.left === '${(promo.to % 8) * 12.5}%' && el.style.top === '0%')`),
      'promotion: the pawn becomes a knight', JSON.stringify(afterPromo.moves.slice(-2)));

    // Friend: castling by moving the king two squares; the rook jumps over.
    await csSetSave(b, 'friend', ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'g8f6']);
    await go(b, '#/games/chess', 'games');
    await go(b, '#/games/chess/friend', 'games');
    await b.waitFor(CS_READY, { timeout: 8000 }).catch(() => {});
    await csTap(b, sqOf('e1'));
    await csTap(b, sqOf('g1'), 700);
    const castled = await b.eval("[...document.querySelectorAll('.ck-piece')].some((el) => el.dataset.p === '4' && el.style.left === '62.5%' && el.style.top === '87.5%')");
    check(castled && (await csSaved(b, 'friend')).moves.slice(-1)[0] === 'e1g1', 'castling: the king moves two squares and the rook jumps over');

    // A lesson solved by taps along the shortest path (gold), then a puzzle (gold), then one with misses (hint, silver).
    const content = csContent.prepareContent(readJSON('data/games/chess.json'));
    await go(b, '#/games/chess/lesson/1', 'games');
    const lesson = content.lessons[0];
    for (let i = 0; i < lesson.boards.length; i++) {
      await b.waitFor(`document.querySelectorAll('.ck-sq').length === ${lesson.boards[i].size ** 2} && !!document.querySelector('.ck-piece.is-lifted')`, { timeout: 6000 }).catch(() => {});
      await tapsOk(b);
      for (const sq of lesson.boards[i].path) {
        await b.waitFor('!!document.querySelector(".ck-piece.is-lifted")', { timeout: 4000 }).catch(() => {});
        await csTap(b, sq, 450);
      }
    }
    await b.waitFor("!!document.querySelector('.ck-card.is-win')", { timeout: 8000 }).catch(() => {});
    check(await csStore(b, `chess.lesson.${lesson.id}`) === 'gold', 'lesson 1 solved in par moves by taps: gold star');
    await go(b, '#/games/chess/puzzle/1', 'games');
    const p1 = content.puzzles[0];
    await csTap(b, p1.solution.from);
    await csTap(b, p1.solution.to, 700);
    await b.waitFor("!!document.querySelector('.ck-card.is-win')", { timeout: 6000 }).catch(() => {});
    check(await csStore(b, `chess.puzzle.${p1.id}`) === 'gold', 'puzzle 1 solved by taps: gold star');
    await go(b, '#/games/chess/puzzle/2', 'games');
    const p2 = content.puzzles[1];
    const wrong = cs.legalMoves(p2.state).find((m) => m.from === p2.solution.from && !cs.wouldMate(p2.state, m));
    for (let k = 0; k < 2; k++) {
      await b.waitFor("document.querySelectorAll('.ck-piece.is-movable').length > 0", { timeout: 4000 }).catch(() => {});
      await csTap(b, wrong.from);
      await csTap(b, wrong.to, 1300);
    }
    const p2hint = await b.eval("({ piece: document.querySelectorAll('.ck-piece.is-hinted').length, spot: document.querySelectorAll('.ck-sq.is-hint').length })");
    check(p2hint.piece === 1 && p2hint.spot === 1, 'puzzle: two moves that do not checkmate -> the hint appears', JSON.stringify(p2hint));
    await csTap(b, p2.solution.from);
    await csTap(b, p2.solution.to, 700);
    await b.waitFor("!!document.querySelector('.ck-card.is-win')", { timeout: 6000 }).catch(() => {});
    check(await csStore(b, `chess.puzzle.${p2.id}`) === 'silver', 'puzzle solved after the hint: silver star');

    // Bad routes go to the nearest list (replacing the history entry).
    for (const [bad, want] of [['#/games/chess/lesson/99', '#/games/chess/lesson'], ['#/games/chess/puzzle/x', '#/games/chess/puzzle'], ['#/games/chess/nope', '#/games/chess'], ['#/games/chess/sleepy/2', '#/games/chess']]) {
      await b.eval(`location.hash = ${JSON.stringify(bad)}`);
      await b.waitFor(`location.hash === ${JSON.stringify(want)}`, { timeout: 5000 }).catch(() => {});
      check(await b.eval('location.hash') === want, `${bad} redirects to ${want}`);
    }
    await voiceCheck(b, 'chess');
    checkErrors(b, 'chess');

    // Cards in view at the smallest phone sizes: the promotion picker and an end card.
    for (const [w, h] of [[360, 640], [640, 360]]) {
      await b.setViewport(w, h);
      for (const [kind, moves] of [['promo', promo.moves], ['black', ['f2f3', 'e7e5', 'g2g4', 'd8h4']]]) {
        await csSetSave(b, 'friend', moves);
        await go(b, '#/games', 'games');
        await go(b, '#/games/chess/friend', 'games');
        if (kind === 'promo') {
          await b.waitFor(CS_READY, { timeout: 8000 }).catch(() => {});
          await csTap(b, promo.from);
          await csTap(b, promo.to, 600);
        }
        await b.waitFor(`!!document.querySelector('.ck-card.is-${kind}')`, { timeout: 6000 }).catch(() => {});
        await b.sleep(300);
        const card = await b.eval(`(() => { const c = document.querySelector('.ck-card'); if (!c) return null; const r = c.getBoundingClientRect();
          return { cls: c.className, inView: r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 }; })()`);
        const a = await b.eval(AUDIT);
        check(!!card && card.cls.includes(`is-${kind}`) && card.inView && !a.small.length && a.pageScroll <= 1 && a.pageScrollX <= 1 && !!a.caption.trim(),
          `${w}x${h}: the chess ${kind} card shows, in view, 64px buttons, no scroll`, JSON.stringify({ card, a }));
      }
    }
    checkErrors(b, 'chess cards');
  } finally { await b.close(); }
}

// ---------------------------------------------------------------------------------------------
// Puzzle Box sliding tiles and mazes (js/modules/puzzles/): played by taps and a drag to the win.
const pzStore = (b) => storage(b).then((s) => s.puzzles || {});
const pzSeed = (b) => b.eval("(document.querySelector('.screen-root') || { dataset: {} }).dataset.seed || ''");
/** On a win card: tap a button (default the green arrow); true when a NEW puzzle (another seed) is on screen. */
async function pzFresh(b, sel = '.pz-win .pz-win-next') {
  const old = await pzSeed(b);
  await tapsOk(b).catch(() => {}); // the win card's buttons arrive with a short tap guard (releaseTaps)
  await b.tap(sel, { wait: 300 });
  return b.waitFor(`(() => { const r = document.querySelector('.screen-root'); return !!r && !!r.dataset.seed && r.dataset.seed !== ${JSON.stringify(old)}
    && !!document.querySelector('.pz-play') && !document.querySelector('.pz-win'); })()`, { timeout: 8000 }).then(() => true, () => false);
}
/** Reload the page (start screen -> play) and come back to `hash`. */
async function pzReload(b, hash) {
  await b.reload();
  await b.tap('.splash-play');
  await b.waitFor("!!document.body.dataset.screen && !!document.querySelector('.screen-root')", { timeout: 10000 }).catch(() => {});
  if (await b.eval('location.hash') !== hash) await go(b, hash, 'puzzles');
  await b.waitFor("!!document.querySelector('.pz-play')", { timeout: 10000 }).catch(() => {});
  await b.sleep(400);
  await tapsOk(b).catch(() => {});
}
const pzContent = pzPrepare(readJSON('data/puzzles/puzzles.json'));

async function testPuzzleKinds() {
  section('Puzzle Box: sliding tiles and mazes (taps, a drag, hints, restore, win)');
  const b = await launch({ width: 390, height: 844, touch: true });
  try {
    await start(b);
    // Sliding tiles, little: two taps on a tile that cannot slide show the hint; then slide home
    // along the saved trail (every step back is a legal slide).
    await go(b, '#/puzzles/sliding/little', 'puzzles');
    await b.waitFor("document.querySelectorAll('.pz-tile').length === 3");
    const gapCell = () => b.eval("(() => { const cells = [...document.querySelectorAll('.pz-tile')].map((t) => Number(t.dataset.cell)); return [0, 1, 2, 3].find((c) => !cells.includes(c)); })()");
    const g0 = await gapCell();
    const far = [0, 1, 2, 3].find((c) => c !== g0 && Math.abs((c % 2) - (g0 % 2)) + Math.abs(Math.floor(c / 2) - Math.floor(g0 / 2)) === 2);
    await b.tap(`.pz-tile[data-cell="${far}"]`, { wait: 300 });
    await b.tap(`.pz-tile[data-cell="${far}"]`, { wait: 300 });
    check(await b.eval("!!document.querySelector('.pz-tile.is-hint') && document.querySelector('.pz-slide-gap').classList.contains('is-hint')"), 'sliding: two taps on a stuck tile show the hint');
    const hinted = await b.eval("Number(document.querySelector('.pz-tile.is-hint').dataset.cell)");
    await b.tap(`.pz-tile[data-cell="${hinted}"]`, { wait: 400 });
    let cur = (await pzStore(b)).current?.sliding;
    check(!!cur && cur.count === 1 && Array.isArray(cur.moves), 'sliding: a slide is counted and saved', JSON.stringify(cur));
    await go(b, '#/puzzles/sliding', 'puzzles');
    await go(b, '#/puzzles/sliding/little', 'puzzles');
    check(await b.eval(`document.querySelector('.pz-play').closest('.screen-root').dataset.seed === ${JSON.stringify(String(cur.seed))}`), 'sliding: the unfinished puzzle comes back');
    for (let k = 0; k < 12 && cur; k++) {
      const back = cur.moves.length >= 2 ? cur.moves[cur.moves.length - 2] : 3;
      await b.tap(`.pz-tile[data-cell="${back}"]`, { wait: 250 });
      cur = (await pzStore(b)).current?.sliding;
    }
    await b.waitFor("!!document.querySelector('.pz-win .pz-win-next')", { timeout: 5000 });
    const ps = await pzStore(b);
    check(!ps.current?.sliding && ps.solved?.sliding?.little === 1, 'sliding: solved, counted, save cleared', JSON.stringify(ps.solved));
    check(await pzFresh(b), 'sliding: the green arrow deals a fresh puzzle');

    // Maze, little: drag the animal one corridor step, bump a wall twice (hint), then tap along the
    // one way to the treat.
    await go(b, '#/puzzles/maze/little', 'puzzles');
    const seed = Number(await b.eval("document.querySelector('.screen-root').dataset.seed"));
    const tier = readJSON('data/puzzles/puzzles.json').maze.tiers[0];
    const mz = await import(pathToFileURL(path.join(APP_ROOT, 'js/modules/puzzles/maze.js')).href);
    const maze = mz.makeMaze(tier, seed);
    const n = maze.n;
    const cellAt = (cell) => b.eval(`(() => { const r = document.querySelector('.pz-maze-floor').getBoundingClientRect();
      return { x: r.left + (${cell % n} + 0.5) * r.width / ${n}, y: r.top + (${Math.floor(cell / n)} + 0.5) * r.height / ${n} }; })()`);
    const way = mz.pathBetween(maze, maze.start, maze.goal);
    await b.drag(await cellAt(way[0]), await cellAt(way[1]), { steps: 10, wait: 400 });
    check(Number(await b.eval("document.querySelector('.pz-maze-svg').dataset.pos")) === way[1], 'maze: dragging the animal walks it along the corridor');
    const wall = mz.DIRS.map((d) => ({ d, c: mz.cellToward(n, way[1], d) })).find(({ d, c }) => c >= 0 && !mz.canGo(maze, way[1], d));
    if (wall) {
      await b.tap(await cellAt(wall.c), { wait: 300 });
      await b.tap(await cellAt(wall.c), { wait: 300 }); // the same wall again: not a second bump
      check(await b.eval("document.querySelectorAll('.pz-maze-hint').length === 0"), 'maze: bumping the same wall twice counts once');
      await b.tap(await cellAt(way[0]), { wait: 300 });
      await b.tap(await cellAt(way[1]), { wait: 300 });
      await b.tap(await cellAt(wall.c), { wait: 400 });
      check(await b.eval(`document.querySelectorAll('.pz-maze-hint').length === ${Math.min(tier.hint, way.length - 2)}`), 'maze: after 2 bumps the next cells of the way glow');
    }
    for (const c of way.slice(2)) await b.tap(await cellAt(c), { wait: 180 });
    await b.waitFor("!!document.querySelector('.pz-win .pz-win-next')", { timeout: 5000 });
    const pm = await pzStore(b);
    check(!pm.current?.maze && pm.solved?.maze?.little === 1, 'maze: the treat is reached, counted, save cleared', JSON.stringify(pm.solved));
    check(await pzFresh(b), 'maze: the green arrow deals a fresh maze');
    checkErrors(b, 'puzzle kinds');
  } finally { await b.close(); }
}

// ---------------------------------------------------------------------------------------------
// Puzzle Box jigsaw and picture sudoku: solved end to end by taps (jigsaw: each tray piece onto its
// own spot, read from the board; sudoku: the grid regenerated here from the screen's seed), with
// the hint after 2 misses, restore after a reload, and Again / New puzzle dealing a fresh one.
async function testPuzzles() {
  section('Puzzle Box: jigsaw and picture sudoku (solved by taps, hint, reload restore, a fresh puzzle)');
  const b = await launch({ width: 390, height: 844, touch: true });
  try {
    await start(b);
    await go(b, '#/puzzles', 'puzzles');
    check(await b.eval("document.querySelectorAll('.screen-root button').length") >= 4, 'kind picker shows the four kinds');

    // ---- jigsaw, little (3x2) ----
    const JIG = '#/puzzles/jigsaw/little/cat-meadow';
    await go(b, JIG, 'puzzles');
    await b.waitFor("document.querySelectorAll('.pz-tpiece').length > 1", { timeout: 10000 });
    const spot = (s) => b.eval(`(() => { const w = document.querySelector('.pz-jigsaw .pz-board'); const r = w.querySelector('.pz-board-svg').getBoundingClientRect();
      const cols = Number(w.dataset.cols); const rows = Number(w.dataset.rows);
      return { x: r.left + ((${s} % cols) + 0.5) * r.width / cols, y: r.top + (Math.floor(${s} / cols) + 0.5) * r.height / rows }; })()`);
    const placed = () => b.eval("document.querySelectorAll('.pz-placed .pz-piece-on').length");
    // Two misses with one piece: tap it, then twice a spot of a piece that looks different.
    const pair = await b.eval(`(() => { const t = [...document.querySelectorAll('.pz-tpiece')].map((el) => ({ p: Number(el.dataset.piece), c: el.dataset.cls }));
      const a = t[0]; const o = t.find((x) => x.c !== a.c); return o ? { a: a.p, b: o.p } : null; })()`);
    if (!pair) fail('jigsaw: two different-looking pieces in the tray (for the miss test)');
    else {
      await b.tap(`.pz-tpiece[data-piece="${pair.a}"]`, { wait: 250 });
      await b.tap(await spot(pair.b), { wait: 400 });
      check(await placed() === 0 && await b.eval("!document.querySelector('.pz-slot.is-hint')"), 'jigsaw: a wrong spot is a miss (nothing placed, no hint yet)');
      await b.tap(await spot(pair.b), { wait: 400 });
      check(await b.eval("!!document.querySelector('.pz-slot.is-hint') && !!document.querySelector('.pz-tpiece.is-hinted')"), 'jigsaw: after 2 misses a spot glows for that piece');
      const hs = Number(await b.eval("document.querySelector('.pz-slot.is-hint').dataset.slot"));
      await b.tap(await spot(hs), { wait: 400 });
      check(await placed() === 1 && await b.eval("!document.querySelector('.pz-slot.is-hint')"), 'jigsaw: the piece goes into the glowing spot and the hint ends');
    }
    // One more piece, then a reload brings the same puzzle back with its placed pieces.
    const placeOne = async () => {
      const p = await b.eval("(() => { const el = document.querySelector('.pz-tpiece'); return el ? Number(el.dataset.piece) : -1; })()");
      if (p < 0) return false;
      await b.tap(`.pz-tpiece[data-piece="${p}"]`, { wait: 200 });
      await b.tap(await spot(p), { wait: 300 });
      return true;
    };
    await placeOne();
    const jSeed = await pzSeed(b);
    const jSave = (await pzStore(b)).current?.jigsaw;
    check(!!jSave && String(jSave.seed) === jSeed && jSave.filled.length === await placed(), 'jigsaw: placed pieces are saved', JSON.stringify(jSave));
    const nPlaced = await placed();
    await pzReload(b, JIG);
    await b.waitFor(`document.querySelectorAll('.pz-placed .pz-piece-on').length === ${nPlaced}`, { timeout: 8000 }).catch(() => {});
    check(await pzSeed(b) === jSeed && await placed() === nPlaced, 'jigsaw: a reload restores the same puzzle and its placed pieces', `${await pzSeed(b)} vs ${jSeed}, ${await placed()} vs ${nPlaced}`);
    for (let k = 0; k < 12 && await placeOne(); k++);
    await b.waitFor("!!document.querySelector('.pz-win [data-win=\"again\"]')", { timeout: 6000 }).catch(() => {});
    const pj = await pzStore(b);
    check(!pj.current?.jigsaw && pj.done?.jigsaw?.little?.['cat-meadow'] === true && await placed() === 6, 'jigsaw: solved by taps, marked done, save cleared', JSON.stringify(pj));
    await b.sleep(500); // the card's entrance pop (scale 0.6 -> 1) is over
    const wa = await b.eval(AUDIT);
    check(wa.small.length === 0 && wa.pageScroll <= 1 && await b.eval("document.querySelectorAll('.pz-win button').length") === 3, 'jigsaw: win card has 3 buttons >= 64px, no scroll', JSON.stringify(wa));
    check(await pzFresh(b, '.pz-win [data-win="again"]') && await placed() === 0, 'jigsaw: Again deals a fresh puzzle (new seed, empty board)');
    check(!(await pzStore(b)).current?.jigsaw, 'jigsaw: Again starts without a save');

    // ---- picture sudoku, big (4x4 with boxes) ----
    const SUD = '#/puzzles/sudoku/big';
    const tier = pzContent.sudoku.tiers.find((t) => t.id === 'big');
    await go(b, SUD, 'puzzles');
    await b.waitFor("document.querySelectorAll('.pz-cell').length === 16");
    let sSeed = await pzSeed(b);
    const grid = () => sudokuPuzzle(tier, Number(sSeed));
    let pz = grid();
    const blanks = pz.grid.map((v, i) => (v < 0 ? i : -1)).filter((i) => i >= 0);
    check(await b.eval("document.querySelectorAll('.pz-cell.is-given').length") === 16 - blanks.length, 'sudoku: the screen shows the grid generated from its seed');
    const put = async (i, v, wait = 250) => {
      await b.tap(`.pz-swatch[data-sym="${v}"]`, { wait: 150 });
      await b.tap(`.pz-cell[data-cell="${i}"]`, { wait });
    };
    const wrong = (pz.solution[blanks[0]] + 1) % tier.size;
    await put(blanks[0], wrong, 400);
    check(await b.eval("!document.querySelector('.pz-cell.is-hint')"), 'sudoku: one miss, no hint yet');
    await b.tap(`.pz-cell[data-cell="${blanks[0]}"]`, { wait: 400 });
    check(await b.eval("!!document.querySelector('.pz-cell.is-hint') && !!document.querySelector('.pz-swatch.is-hinted') && document.querySelectorAll('.pz-cell.is-zone').length > 0"),
      'sudoku: after 2 misses a spot glows, its zone is tinted and its picture pulses');
    const userFilled = () => b.eval("document.querySelectorAll('.pz-cell.is-filled:not(.is-given)').length");
    await put(blanks[0], pz.solution[blanks[0]]);
    await put(blanks[1], pz.solution[blanks[1]]);
    check(await userFilled() === 2, 'sudoku: right pictures stay in their spots');
    await pzReload(b, SUD);
    await b.waitFor("document.querySelectorAll('.pz-cell').length === 16", { timeout: 8000 }).catch(() => {});
    check(await pzSeed(b) === sSeed && await userFilled() === 2, 'sudoku: a reload restores the same grid and the answers', `${await pzSeed(b)} vs ${sSeed}, ${await userFilled()}`);
    for (const i of blanks.slice(2)) await put(i, pz.solution[i], 200);
    await b.waitFor("!!document.querySelector('.pz-win .pz-win-next')", { timeout: 6000 }).catch(() => {});
    const psd = await pzStore(b);
    check(!psd.current?.sudoku && psd.solved?.sudoku?.big === 1, 'sudoku: solved by taps, counted, save cleared', JSON.stringify(psd.solved));
    check(await pzFresh(b) && await userFilled() === 0, 'sudoku: New puzzle deals a fresh grid');
    sSeed = await pzSeed(b);
    pz = grid();
    check(await b.eval("document.querySelectorAll('.pz-cell.is-given').length") === pz.grid.filter((v) => v >= 0).length, 'sudoku: the fresh grid matches its seed');
    await voiceCheck(b, 'puzzles');
    checkErrors(b, 'puzzles');
  } finally { await b.close(); }
}

// ---------------------------------------------------------------------------------------------
// Loop School (js/modules/school/): the home tile -> band picker (the one-subject picker is
// skipped) -> skill picker -> a whole visit by taps: counting aloud, a first-try answer (a marble),
// two misses (the hint shows, the answer glows, never a fail screen), the end card and the green
// arrow; the number line answered by a marker; bad routes redirect to the nearest picker.
const SC_PRACTICE = /^#\/school\/[\w-]+\/\w+\/[\w-]+$/;
const scIndex = readJSON('data/school/index.json');
// every skill of every ready subject (the app loads only those), so a new subject is swept too
const scSkills = scIndex.subjects.filter((x) => x.status === 'ready')
  .flatMap((x) => readJSON(x.file).skills.map((s) => ({ subject: x.id, id: s.id, band: s.band, steps: s.steps.length })));
const scVisit = Object.fromEntries(scIndex.bands.map((x) => [x.id, x.visit]));
const scJar = scIndex.jar;
const scTop = scJar.steps[scJar.steps.length - 1];
/** The step a marble count is on (progress.js readProgress: the first step whose count is not reached). */
const scStepOf = (m) => { const i = scJar.steps.findIndex((cap) => m < cap); return i < 0 ? scJar.steps.length : i + 1; };
/** Marbles after `n` more first-try answers today, from `m` (the daily cap and the jar's top). */
const scAfter = (m, n, dayM = 0) => Math.min(scTop, m + Math.max(0, Math.min(n, scJar.daily == null ? n : scJar.daily - dayM)));
/** The number line's markers: the smallest space between two (negative = they overlap) and any off screen. */
const SC_MARKERS = `(() => { const r = [...document.querySelectorAll('.sc-play .sc-marker')].map((e) => e.getBoundingClientRect()).sort((a, b) => a.left - b.left);
  let space = Infinity; for (let i = 1; i < r.length; i++) space = Math.min(space, r[i].left - r[i - 1].right);
  return { n: r.length, space: Math.round(space), off: r.some((x) => x.left < -0.5 || x.right > innerWidth + 0.5) }; })()`;
const scProg = (b, id) => storage(b).then((s) => (((s.school || {}).s || {}).math || {})[id] || null);
const SC_Q = `(() => { const p = document.querySelector('.sc-play'); if (!p) return null;
  return { state: p.dataset.state, q: p.dataset.q, kind: p.dataset.kind, answer: p.dataset.answer, mode: p.dataset.mode || '',
    hinting: p.classList.contains('is-hinting'),
    cards: [...p.querySelectorAll('[data-value]')].map((e) => ({ v: e.dataset.value, out: e.classList.contains('is-out'), glow: e.classList.contains('is-glow') })) }; })()`;
/** Wait for a question other than `notQ` to be ready to tap, or for the end of the visit. */
const scReady = (b, notQ = null) => b.waitFor(`(() => { const p = document.querySelector('.sc-play');
  return !!p && (p.dataset.state === 'done' || (p.dataset.state === 'ready' && p.dataset.q !== ${JSON.stringify(notQ)})); })()`, { timeout: 20000 });
const scCard = (v) => `.sc-play [data-value=${JSON.stringify(String(v))}]`;
/** Tap the right card of the question on screen; returns that question once the next one (or the end) is up. */
async function scAnswer(b) {
  const s = await b.eval(SC_Q);
  await tapsOk(b).catch(() => {});
  await b.tap(scCard(s.answer), { wait: 200 });
  await scReady(b, s.q);
  return s;
}
/** Open a practice screen by URL and wait for its first question. */
async function scOpen(b, hash) {
  await go(b, hash, 'school');
  await b.waitFor(`(() => { const p = document.querySelector('.sc-play'); return !!p && p.dataset.skill === ${JSON.stringify(hash.split('/').pop())} && p.dataset.state === 'ready'; })()`, { timeout: 15000 });
  await tapsOk(b).catch(() => {});
}
/** Set the hash and wait for the redirect (replace) to land on `want` with its screen drawn. */
async function scRoute(b, hash, want, ready) {
  await b.eval(`location.hash = ${JSON.stringify(hash)}`);
  return b.waitFor(`location.hash === ${JSON.stringify(want)} && (${ready})`, { timeout: 8000 }).then(() => true, () => false);
}

async function testSchool() {
  section('Loop School: home tile, pickers, a visit by taps (count aloud, a marble, 2 misses -> hint, end card), number line, bad routes');
  const b = await launch({ width: 390, height: 844, touch: true });
  try {
    await start(b);
    await b.tap('.tile[data-id="school"]');
    await b.waitFor("document.body.dataset.screen === 'school' && document.querySelectorAll('.sc-band').length > 0", { timeout: 10000 });
    await b.sleep(500);
    await tapsOk(b);
    check(await b.eval('location.hash') === '#/school/math', 'the school tile skips the one-subject picker and opens the band picker', await b.eval('location.hash'));
    check(await b.eval("document.querySelectorAll('.sc-subject').length === 0 && document.querySelectorAll('.sc-band').length === 2"),
      'Seed and Sprout show; no subject tiles (only Math is ready, other subjects are hidden)');
    check((await b.eval(AUDIT)).caption.trim().length > 0, 'the band picker speaks an instruction');

    await b.tap('.sc-band[data-band="seed"]');
    await b.waitFor("document.querySelectorAll('.sc-skill').length > 0", { timeout: 8000 });
    await b.sleep(500);
    await tapsOk(b);
    const nSeed = scSkills.filter((s) => s.band === 'seed').length;
    check(await b.eval('location.hash') === '#/school/math/seed' && await b.eval("document.querySelectorAll('.sc-skill').length") === nSeed,
      `the Seed band shows its ${nSeed} skills`);
    check((((await storage(b)).school || {}).band || {}).math === 'seed', 'the band played last is saved');
    check(await b.eval("!!document.querySelector('.sc-skill.is-next[data-skill=\"count-5\"]')"), 'the first skill without a full jar is suggested');

    // A visit of Count to 10 (3+ cards from the first step, so two misses are possible).
    await b.tap('.sc-skill[data-skill="count-10"]');
    await b.waitFor("!!document.querySelector('.sc-play')", { timeout: 8000 });
    await scReady(b);
    check(await b.eval('location.hash') === '#/school/math/seed/count-10', 'a skill card opens practice');
    let s = await b.eval(SC_Q);
    check(s.kind === 'count' && s.cards.length >= 3 && s.cards.some((c) => c.v === s.answer), 'a counting question with 3+ number cards, one of them right', JSON.stringify(s));
    await tapsOk(b).catch(() => {});
    await b.tap('.sc-play button.sc-obj:not(.is-counted)', { wait: 250 });
    await b.tap('.sc-play button.sc-obj:not(.is-counted)', { wait: 250 });
    const badges = await b.eval("[...document.querySelectorAll('.sc-play .sc-obj.is-counted .sc-badge')].map((x) => x.textContent).join(',')");
    check(badges === '1,2', 'tapping objects counts them aloud with running badges', badges);
    await scAnswer(b);
    let p = await scProg(b, 'count-10');
    check(!!p && p.m === 1 && p.answered === 1, 'a first-try answer drops a marble (saved)', JSON.stringify(p));

    // Two misses: the first grays its card out (no hint yet), the second shows the hint + glow.
    s = await b.eval(SC_Q);
    const wrong = s.cards.filter((c) => c.v !== s.answer).map((c) => c.v);
    if (wrong.length < 2) fail('count-10: two wrong cards to miss with', JSON.stringify(s));
    else {
      await tapsOk(b).catch(() => {});
      await b.tap(scCard(wrong[0]), { wait: 400 });
      let m = await b.eval(SC_Q);
      check(m.state === 'ready' && m.cards.find((c) => c.v === wrong[0]).out && !m.hinting && !m.cards.some((c) => c.glow) && !(await b.eval(AUDIT)).oops,
        'first miss: the card grays out, no hint yet, no fail screen', JSON.stringify(m));
      await b.tap(scCard(wrong[1]), { wait: 400 });
      m = await b.eval(SC_Q);
      check(m.state === 'ready' && m.hinting && m.cards.find((c) => c.v === m.answer).glow && m.cards.filter((c) => c.glow).length === 1,
        'second miss: the hint shows and the answer glows', JSON.stringify(m));
      check(await b.eval("document.querySelectorAll('.sc-play .sc-obj.is-counted .sc-badge').length > 0"), 'the count hint puts number badges on the objects');
      await b.tap(scCard(wrong[0]), { wait: 300 });
      check((await b.eval(SC_Q)).state === 'ready', 'tapping a grayed card again does nothing');
      await scAnswer(b);
      p = await scProg(b, 'count-10');
      check(p.m === 1 && p.hinted === 1 && p.answered === 2, 'an answer after the hint earns no marble and takes none away', JSON.stringify(p));
    }
    for (let k = 0; k < 10 && (await b.eval(SC_Q)).state !== 'done'; k++) await scAnswer(b);
    const end = await b.eval(SC_Q);
    p = await scProg(b, 'count-10');
    // the visit: 1 first-try marble, 1 hinted answer (nothing), then the rest first-try (jar numbers from index.json)
    const m1 = scAfter(1, scVisit.seed - 2, 1);
    check(end.state === 'done' && p.answered === scVisit.seed && p.m === m1 && p.step === scStepOf(m1),
      `the visit ends after ${scVisit.seed} questions; ${m1} marbles, on step ${scStepOf(m1)}`, JSON.stringify({ end: end.state, p }));
    await b.sleep(600);
    const ea = await b.eval(AUDIT);
    const endBtns = await b.eval("[...document.querySelectorAll('.sc-endbtns button')].map((x) => x.dataset.end).join(',')");
    check(endBtns === 'list,again,next' && ea.small.length === 0 && ea.pageScroll <= 1 && ea.pageScrollX <= 1 && !!ea.caption.trim(),
      'end card: All skills, Again and the green arrow, 64px, no scroll', JSON.stringify({ endBtns, ea }));
    check(await b.eval("document.querySelector('.sc-play').dataset.endLine") === 'more' && /green arrow/.test(ea.caption),
      'end card with a next skill: the voice says to tap the green arrow', ea.caption);
    await tapsOk(b).catch(() => {});
    await b.tap('.sc-endbtns [data-end="again"]', { wait: 300 });
    await scReady(b);
    check((await b.eval(SC_Q)).state === 'ready' && await b.eval("!document.querySelector('.sc-endbtns')"), 'Again starts a new visit in place');
    // The second visit, all first-try: the daily cap (jar.daily, when set) stops the marbles today.
    for (let k = 0; k < 10 && (await b.eval(SC_Q)).state !== 'done'; k++) await scAnswer(b);
    p = await scProg(b, 'count-10');
    const m2 = scAfter(m1, scVisit.seed, m1);
    check((await b.eval(SC_Q)).state === 'done' && p.m === m2 && p.dayM === m2 && p.answered === 2 * scVisit.seed,
      `a second visit: ${m2} marbles${scJar.daily == null ? '' : ` (the daily cap is ${scJar.daily})`}, nothing is taken away`, JSON.stringify(p));
    await voiceCheck(b, 'school practice');

    // The green arrow: the next skill of the band (More or fewer: answered by a group card).
    await tapsOk(b).catch(() => {});
    await b.tap('.sc-endbtns [data-end="next"]', { wait: 300 });
    await b.waitFor("location.hash === '#/school/math/seed/more-fewer' && !!document.querySelector('.sc-play')", { timeout: 8000 }).catch(() => {});
    await scReady(b).catch(() => {});
    check(await b.eval('location.hash') === '#/school/math/seed/more-fewer', 'the green arrow opens the next skill of the band', await b.eval('location.hash'));
    s = await b.eval(SC_Q);
    check(await b.eval(`!!document.querySelector(${JSON.stringify(scCard(s.answer))}).closest('.sc-card.is-group')`), 'more or fewer: the answers are group cards');
    await scAnswer(b);
    check((await scProg(b, 'more-fewer'))?.m === 1, 'more or fewer: a group card answers it (a marble)');
    await scOpen(b, '#/school/math/seed/patterns');
    for (let k = 0; k < 10 && (await b.eval(SC_Q)).state !== 'done'; k++) await scAnswer(b);
    check(await b.eval("!!document.querySelector('.sc-endbtns') && !document.querySelector('.sc-endbtns [data-end=\"next\"]')"), 'no green arrow after the last skill of the band');
    await b.sleep(400);
    const lastCap = (await b.eval(AUDIT)).caption;
    check(await b.eval("document.querySelector('.sc-play').dataset.endLine") === 'again' && /yellow button/.test(lastCap) && !/green arrow/.test(lastCap),
      'last skill of the band: the voice says to tap the yellow Again button (never a green arrow that is not there)', lastCap);

    // Number line (Sprout): a marker tap answers it.
    await scOpen(b, '#/school/math/sprout/number-line');
    s = await b.eval(SC_Q);
    const markers = await b.eval("document.querySelectorAll('.sc-play .sc-marker').length");
    check(s.kind === 'numberline' && s.mode === 'line' && markers >= 3 && markers <= 4, 'number line: 3-4 markers to tap', JSON.stringify({ s, markers }));
    await scAnswer(b);
    p = await scProg(b, 'number-line');
    check(!!p && p.m === 1, 'number line: the right marker drops a marble', JSON.stringify(p));
    await voiceCheck(b, 'school number line');

    // Bad routes go to the nearest picker (replace).
    const BANDS = "document.querySelectorAll('.sc-band').length === 2";
    const SKILLS = "document.querySelectorAll('.sc-skill').length > 0";
    const bad = [];
    for (const [hash, want, ready] of [['#/school', '#/school/math', BANDS], ['#/school/art', '#/school/math', BANDS],
      ['#/school/math/tree', '#/school/math', BANDS], ['#/school/math/seed/number-line', '#/school/math/seed', SKILLS],
      ['#/school/math/seed/nope', '#/school/math/seed', SKILLS], ['#/school/math/seed/count-5/x', '#/school/math/seed', SKILLS]]) {
      if (!(await scRoute(b, hash, want, ready))) bad.push(`${hash} -> ${await b.eval('location.hash')}`);
    }
    check(bad.length === 0, 'bad school routes redirect to the nearest picker', bad.join(', '));
    await b.sleep(400);
    await tapsOk(b).catch(() => {});
    await b.tap('.topbar-back', { wait: 400 });
    await b.waitFor("location.hash === '#/school/math' && document.querySelectorAll('.sc-band').length === 2", { timeout: 5000 }).catch(() => {});
    await b.sleep(400);
    await tapsOk(b).catch(() => {});
    await b.tap('.topbar-back', { wait: 400 });
    check(await b.waitFor("document.body.dataset.screen === 'home'", { timeout: 5000 }).then(() => true, () => false), 'Back: skill picker -> band picker -> home (one subject)');
    checkErrors(b, 'school');
  } finally { await b.close(); }
}

// ---------------------------------------------------------------------------------------------
// Home grid: every tile visible with its whole label and >= 64 px, no page scroll, at the 7 sizes
// of docs/ARCHITECTURE.md "Home screen capacity" -- with today's tiles and, while fewer than 8 are
// ready, also at the capacity limit (big tiles cloned in up to 8 big + the small "coming soon" row).
const HOME_TILE_MIN = 64;
const HOME_BIG = 8; // tools/validate.mjs HOME.big
async function testHome() {
  section(`Home grid (tile count, sizes, labels, no scroll; capacity ${HOME_BIG} big tiles)`);
  const viewports = [[360, 640], [390, 844], [640, 360], [844, 390], [768, 1024], [1024, 768], [1366, 768]];
  const HOME_AUDIT = `(() => {
    const tiles = [...document.querySelectorAll('#app .tile')];
    const bad = [];
    for (const t of tiles) {
      const r = t.getBoundingClientRect();
      const id = t.dataset.id;
      if (r.width < ${HOME_TILE_MIN} - 0.5 || r.height < ${HOME_TILE_MIN} - 0.5) bad.push(id + ' small ' + Math.round(r.width) + 'x' + Math.round(r.height));
      if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) bad.push(id + ' off screen');
      const l = t.querySelector('.tile-label');
      if (l && getComputedStyle(l.closest('.tile-text') || l).display === 'none') continue; // small tiles on narrow phones: picture + lock only (css/base.css)
      if (!l || l.scrollWidth > l.clientWidth + 1 || l.scrollHeight > l.clientHeight + 1) bad.push(id + ' label cut');
      else { const lr = l.getBoundingClientRect(); if (lr.right > r.right + 0.5 || lr.bottom > r.bottom + 0.5 || lr.left < r.left - 0.5) bad.push(id + ' label outside'); }
    }
    const se = document.scrollingElement;
    return { n: tiles.length, big: document.querySelectorAll('#app .home-main .tile').length, bad,
      scroll: Math.max(se.scrollHeight - innerHeight, se.scrollWidth - innerWidth) };
  })()`;
  const ready = registry.modules.filter((m) => m.status === 'ready').length;
  const b = await launch({ width: 360, height: 640, touch: true });
  try {
    await start(b);
    for (const [w, h] of viewports) {
      await b.setViewport(w, h);
      await go(b, '#/games', 'games');
      await go(b, '#/', 'home');
      const a = await b.eval(HOME_AUDIT);
      check(a.n === registry.modules.length && a.big === ready && a.scroll <= 1 && a.bad.length === 0,
        `home ${w}x${h}: ${a.n} tiles, all >= ${HOME_TILE_MIN}px with whole labels, no scroll`, JSON.stringify(a));
      // capacity: big tiles up to the limit in tools/validate.mjs HOME (8 big); with 8 ready the
      // check above already is the capacity check
      const extra = HOME_BIG - ready;
      if (extra <= 0) continue;
      await b.eval(`(() => { const m = document.querySelector('.home-main'); const t = m.querySelector('.tile');
        for (let k = 0; k < ${extra}; k++) { const c = t.cloneNode(true); c.dataset.id = 'clone' + k; m.append(c); }
        m.dataset.count = String(m.querySelectorAll('.tile').length); return true; })()`);
      await b.sleep(150);
      const c = await b.eval(HOME_AUDIT);
      check(c.big === HOME_BIG && c.scroll <= 1 && c.bad.length === 0, `home ${w}x${h} at capacity (${HOME_BIG} big + ${registry.modules.length - ready} small)`, JSON.stringify(c));
    }
    checkErrors(b, 'home grid');
  } finally { await b.close(); }
}

// ---------------------------------------------------------------------------------------------
async function testLayouts() {
  section('Layout sweep (no page scroll, touch targets >= 64px, an instruction on every screen)');
  const screens = [
    ['#/', 'home'], ['#/robot', 'robot'], ['#/robot/1', 'robot'], [`#/robot/${levels.length}`, 'robot'],
    ['#/coloring', 'coloring'], ['#/coloring/paint', 'coloring'], ['#/machine', 'machine'], ['#/machine/super', 'machine'],
    ['#/games', 'games'], ['#/games/checkers', 'games'], ['#/games/checkers/sleepy', 'games'], ['#/games/checkers/friend', 'games'],
    ['#/games/chess', 'games'], ['#/games/chess/brainy', 'games'], ['#/games/chess/friend', 'games'], ['#/games/chess/lesson', 'games'],
    ['#/games/chess/lesson/3', 'games'], ['#/games/chess/puzzle', 'games'], ['#/games/chess/puzzle/12', 'games'],
    // Puzzle Box: the kind picker, every kind's tier picker and all 4 kinds x 3 tiers.
    ['#/puzzles', 'puzzles'], ['#/puzzles/jigsaw', 'puzzles'], ['#/puzzles/jigsaw/super', 'puzzles'], ['#/puzzles/jigsaw/little/cat-meadow', 'puzzles'],
    ['#/puzzles/jigsaw/big/dog-beach', 'puzzles'], ['#/puzzles/jigsaw/super/dino-farm', 'puzzles'],
    ['#/puzzles/sudoku', 'puzzles'], ['#/puzzles/sudoku/little', 'puzzles'], ['#/puzzles/sudoku/big', 'puzzles'], ['#/puzzles/sudoku/super', 'puzzles'],
    ['#/puzzles/sliding', 'puzzles'], ['#/puzzles/sliding/little', 'puzzles'], ['#/puzzles/sliding/big', 'puzzles'], ['#/puzzles/sliding/super', 'puzzles'],
    ['#/puzzles/maze', 'puzzles'], ['#/puzzles/maze/little', 'puzzles'], ['#/puzzles/maze/big', 'puzzles'], ['#/puzzles/maze/super', 'puzzles'],
    // Loop School: the band picker, each band's skill picker and the practice screen of every
    // skill (a fresh visit each time, so a different question at each size). These are step-1
    // questions (fresh progress); the pass after the sweep puts every skill on its last step.
    ['#/school/math', 'school'], ['#/school/math/seed', 'school'], ['#/school/math/sprout', 'school'],
    ...scSkills.map((s) => [`#/school/${s.subject}/${s.band}/${s.id}`, 'school']),
    // Story Movie: the picker and two movies (four characters and props on the stage).
    ['#/story', 'story'], ['#/story/kite-day', 'story'], ['#/story/rainy-farm', 'story'],
    // Story Maker: my movies (6 saved: the full picker), the cast wizard, and a big movie in the
    // editor (3 animals, 3 scenes, a full strip with repeats) plus its sheet, say menu and scenes.
    ['#/builder', 'builder'], ['#/builder/new', 'builder'], ['#/builder/1', 'builder'],
    // Loop Band: my songs (6 saved: the full picker) and a song with every instrument on, plus its
    // step pads (a notes layer: the tallest pads).
    ['#/music', 'music'], ['#/music/1', 'music'],
    // Players: "Who is playing?" with the most players (4).
    ['#/players', 'players'],
  ];
  // Story Maker editor layers, audited on top of #/builder/1: [what, selector to tap, layer shown]
  const makerLayers = [
    ['card sheet', '.mk-strip .mk-card[data-kind="say"]', '.mk-sheet:not([hidden])'],
    ['say menu', '.mk-sheet .mk-linebtn', '.mk-menu:not([hidden])'],
    ['scenes', '.mk-film', '.mk-scenes:not([hidden])'],
  ];
  const viewports = [[360, 640], [640, 360], [390, 844], [844, 390], [768, 1024], [1024, 768], [1366, 1024]];
  const b = await launch({ width: 360, height: 640, touch: true });
  try {
    await start(b);
    await unlockAllPuzzles(b);
    await seedMovies(b, makerSeed({ big: true, count: 6 }));
    await seedSongs(b, 6);
    await b.eval("import('./js/core/storage.js').then((m) => { for (const a of ['dog', 'bunny', 'dinosaur']) m.storage.players.add(a); return m.storage.players.list().length; })");
    for (const [w, h] of viewports) {
      await b.setViewport(w, h);
      const problems = [];
      for (const [hash, screen] of screens) {
        await go(b, hash, screen);
        if (hash === `#/robot/${levels.length}`) await buildProgram(b, levels[levels.length - 1].solution);
        if (hash === '#/machine/super') {
          // Measure the answers at rest: wait until the round's intro is over (belt tokens slide in
          // one by one, ~2 s for a long loop) and the answers' entrance pop (scale 0.5 -> 1) has
          // finished. A fixed sleep can land mid-pop, where a 100x118 button measures 50x59.
          await b.waitFor("(() => { const p = document.querySelector('.mc-play'); return !!p && p.dataset.state === 'ready'; })()", { timeout: 15000 });
          await b.waitFor("!document.getAnimations().some((a) => a.playState === 'running' && a.effect && a.effect.target && a.effect.target.closest && !!a.effect.target.closest('.mc-panel') && Number.isFinite(a.effect.getComputedTiming().endTime))", { timeout: 5000 });
        }
        if (SC_PRACTICE.test(hash)) {
          // the first question is drawn and fitted; measure at rest
          await b.waitFor(`(() => { const p = document.querySelector('.sc-play'); return !!p && p.dataset.skill === ${JSON.stringify(hash.split('/').pop())} && p.dataset.state === 'ready'; })()`, { timeout: 15000 })
            .catch(() => problems.push(`${hash}: no question`));
          await b.sleep(300);
        }
        const a = await b.eval(AUDIT);
        if (a.oops) problems.push(`${hash}: error screen`);
        if (a.pageScroll > 1 || a.pageScrollX > 1) problems.push(`${hash}: page scrolls ${a.pageScrollX}x${a.pageScroll}`);
        if (a.small.length) problems.push(`${hash}: small targets ${a.small.join('; ')}`);
        if (!a.caption.trim()) problems.push(`${hash}: no instruction`);
        if (hash === '#/music/1') {
          await b.tap('.lb-inst[data-id="bells"] .lb-edit', { wait: 500 });
          await tapsOk(b);
          if (!(await b.eval("!!document.querySelector('.lb-editor:not([hidden])')"))) problems.push(`${hash} step pads: did not open`);
          else {
            const l = await b.eval(AUDIT);
            if (l.pageScroll > 1 || l.pageScrollX > 1) problems.push(`${hash} step pads: page scrolls ${l.pageScrollX}x${l.pageScroll}`);
            if (l.small.length) problems.push(`${hash} step pads: small targets ${l.small.join('; ')}`);
          }
        }
        if (hash === '#/builder/1') {
          for (const [what, sel, shown] of makerLayers) {
            await b.tap(sel, { wait: 700 });
            await tapsOk(b);
            if (!(await b.eval(`!!document.querySelector(${JSON.stringify(shown)})`))) { problems.push(`${hash} ${what}: did not open`); continue; }
            const l = await b.eval(AUDIT);
            if (l.pageScroll > 1 || l.pageScrollX > 1) problems.push(`${hash} ${what}: page scrolls ${l.pageScrollX}x${l.pageScroll}`);
            if (l.small.length) problems.push(`${hash} ${what}: small targets ${l.small.join('; ')}`);
          }
        }
      }
      check(problems.length === 0, `${w}x${h}`, problems.join(' || '));
    }
    // Loop School's hardest questions: every skill's jar is set to its last step (the marble count
    // that ends the step before it, from data/school/index.json), then every practice screen is
    // swept again at the same sizes (the most objects, cards and the 0-20 number line), plus the
    // number line at 320x568 (the narrowest phone the marker-spacing proof covers).
    const lastM = scJar.steps.length > 1 ? scJar.steps[scJar.steps.length - 2] : 0;
    await b.eval(`import('./js/core/storage.js').then((m) => { for (const [sub, id] of ${JSON.stringify(scSkills.map((s) => [s.subject, s.id]))})
      m.storage.set('school.s.' + sub + '.' + id, { v: 1, m: ${lastM}, step: ${scJar.steps.length}, day: '', dayM: 0, hinted: 0, done: false, answered: 0, slip: false }); return true; })`);
    const hard = scSkills.map((s) => [`#/school/${s.subject}/${s.band}/${s.id}`, s]);
    for (const [w, h] of [...viewports, [320, 568]]) {
      await b.setViewport(w, h);
      const problems = [];
      for (const [hash, s] of hard) {
        if (w === 320 && s.id !== 'number-line') continue;
        await go(b, hash, 'school');
        const ok = await b.waitFor(`(() => { const p = document.querySelector('.sc-play'); return !!p && p.dataset.skill === ${JSON.stringify(s.id)} && p.dataset.state === 'ready'; })()`, { timeout: 15000 }).then(() => true, () => false);
        if (!ok) { problems.push(`${hash}: no question`); continue; }
        await b.sleep(300);
        const step = await b.eval("document.querySelector('.sc-play').dataset.step");
        if (step !== String(s.steps)) problems.push(`${hash}: step ${step}, not the last step ${s.steps}`);
        const a = await b.eval(AUDIT);
        if (a.oops) problems.push(`${hash}: error screen`);
        if (a.pageScroll > 1 || a.pageScrollX > 1) problems.push(`${hash}: page scrolls ${a.pageScrollX}x${a.pageScroll}`);
        if (a.small.length) problems.push(`${hash}: small targets ${a.small.join('; ')}`);
        if (!a.caption.trim()) problems.push(`${hash}: no instruction`);
        if (await b.eval("!!document.querySelector('.sc-play .sc-marker')")) {
          const mk = await b.eval(SC_MARKERS);
          if (mk.space < 0 || mk.off) problems.push(`${hash}: number-line markers overlap or leave the screen ${JSON.stringify(mk)}`);
        }
      }
      check(problems.length === 0, `Loop School last steps ${w}x${h}`, problems.join(' || '));
    }
    checkErrors(b, 'layout sweep');
  } finally { await b.close(); }
}

// ---------------------------------------------------------------------------------------------
async function testOffline() {
  section('Offline (service worker) and GitHub Pages sub-path');
  for (const base of ['/', '/little-loops/']) {
    const b = await launch({ width: 1024, height: 768, touch: true, base });
    try {
      await b.goto();
      const ready = await b.eval("navigator.serviceWorker.ready.then(() => true)");
      await b.reload();
      await b.waitFor('!!navigator.serviceWorker.controller', { timeout: 15000 });
      check(ready, `service worker installs (${base})`);
      await b.offline(true);
      await b.reload();
      await b.tap('.splash-play');
      await b.waitFor("document.body.dataset.screen === 'home'");
      await seedMovies(b, makerSeed({ big: true, count: 1 })); // Story Maker: one saved movie for #/builder/1
      const bad = [];
      for (const [hash, screen] of [['#/robot/1', 'robot'], ['#/coloring/paint', 'coloring'], ['#/machine/little', 'machine'],
        ['#/games', 'games'], ['#/games/checkers', 'games'], ['#/games/checkers/sleepy', 'games'], ['#/games/checkers/friend', 'games'],
        ['#/games/chess/sleepy', 'games'], ['#/games/chess/lesson/1', 'games'], ['#/games/chess/puzzle/1', 'games'],
        ['#/puzzles', 'puzzles'], ['#/puzzles/jigsaw', 'puzzles'], ['#/puzzles/jigsaw/little', 'puzzles'],
        ['#/puzzles/jigsaw/little/cat-meadow', 'puzzles'], ['#/puzzles/jigsaw/super/bunny-space', 'puzzles'], ['#/puzzles/sudoku/little', 'puzzles'],
        ['#/puzzles/sudoku/super', 'puzzles'], ['#/puzzles/sliding/big', 'puzzles'], ['#/puzzles/maze/big', 'puzzles'],
        ['#/school/math', 'school'], ['#/school/math/seed', 'school'], ['#/school/math/sprout', 'school'], ['#/school/math/seed/count-5', 'school'],
        ['#/school/math/seed/shapes', 'school'], ['#/school/math/sprout/number-line', 'school'], ['#/school/math/sprout/tens-ones', 'school'],
        ['#/story', 'story'], ['#/story/kite-day', 'story'], ['#/story/rainy-farm', 'story'],
        ['#/builder', 'builder'], ['#/builder/new', 'builder'], ['#/builder/1', 'builder']]) {
        await go(b, hash, screen);
        await b.sleep(400);
        const a = await b.eval(AUDIT);
        if (a.oops) bad.push(hash);
        else if (/^#\/puzzles\/(jigsaw\/[\w-]+\/[\w-]+|(sudoku|sliding|maze)\/[\w-]+)$/.test(hash)) { // a play screen, not a picker
          const board = { jigsaw: "!!document.querySelector('.pz-board-svg') && document.querySelectorAll('.pz-tpiece').length > 0",
            sudoku: "document.querySelectorAll('.pz-cell').length >= 9", sliding: "document.querySelectorAll('.pz-tile').length >= 3",
            maze: "!!document.querySelector('.pz-maze-svg')" }[hash.split('/')[2]];
          if (!(await b.waitFor(board, { timeout: 5000 }).then(() => true, () => false))) bad.push(`${hash} (no board)`);
        }
        else if (SC_PRACTICE.test(hash)) { // a practice screen: a question with its answer cards
          const q = "(() => { const p = document.querySelector('.sc-play'); return !!p && p.dataset.state === 'ready' && p.querySelectorAll('[data-value]').length >= 2; })()";
          if (!(await b.waitFor(q, { timeout: 5000 }).then(() => true, () => false))) bad.push(`${hash} (no question)`);
        }
        else if (/^#\/school\//.test(hash) && !(await b.eval("document.querySelectorAll('.sc-band, .sc-skill').length > 0"))) bad.push(`${hash} (no picker)`);
        else if (/^#\/games\/checkers\//.test(hash) && !(await b.eval("document.querySelectorAll('.ck-piece').length === 24"))) bad.push(`${hash} (no board)`);
        else if (/^#\/games\/chess\//.test(hash) && !(await b.eval("document.querySelectorAll('.ck-piece').length > 0"))) bad.push(`${hash} (no board)`);
        else if (hash === '#/story' && !(await b.eval("document.querySelectorAll('.sm-tile svg').length > 0"))) bad.push(`${hash} (no tiles)`);
        else if (/^#\/story\//.test(hash) && !(await b.waitFor("document.querySelectorAll('.sm-scene g.ch').length > 0", { timeout: 5000 }).then(() => true, () => false))) bad.push(`${hash} (no movie)`);
        else if (hash === '#/builder' && !(await b.waitFor("document.querySelectorAll('.mk-new').length === 1 && document.querySelectorAll('.mk-movie svg').length > 0", { timeout: 5000 }).then(() => true, () => false))) bad.push(`${hash} (no movies)`);
        else if (hash === '#/builder/new' && !(await b.waitFor("document.querySelectorAll('.mk-wiz-tile').length > 0", { timeout: 5000 }).then(() => true, () => false))) bad.push(`${hash} (no wizard)`);
        else if (hash === '#/builder/1' && !(await b.waitFor("document.querySelectorAll('.mk-stage g.ch').length === 3 && document.querySelectorAll('.mk-strip .mk-card').length > 0", { timeout: 5000 }).then(() => true, () => false))) bad.push(`${hash} (no editor)`);
      }
      check(bad.length === 0, `all games open offline (${base})`, bad.join(','));
      await voiceCheck(b, `offline ${base}`); // clips must play from the offline cache (range requests)
      // The voice pack's index and the unlock clip are cached with the app (core, no ?v=), and
      // the worker answers lookups exactly (a ?query on a core file still finds it).
      const sample = Object.values(packLines)[0];
      const errorsBefore = b.errors.length;
      const sw = await b.eval(`(async () => {
        const names = (await caches.keys()).filter((n) => n.startsWith('little-loops-'));
        const keys = names.length ? (await (await caches.open(names[0])).keys()).map((r) => r.url) : [];
        const abs = (p) => new URL(p, document.baseURI).href;
        const q = await fetch(abs('data/app.json?x=1')).then((r) => r.status, () => 0);
        const clip = abs(${JSON.stringify(`${path.posix.dirname(voicePackPath)}/${sample}`)});
        const size = (await (await fetch(clip)).arrayBuffer()).byteLength;
        const range = {};
        for (const h of ['bytes=0-', 'Bytes=0-1', 'bytes=-100', 'bytes=0-1,5-6', 'items=0-1', 'bytes=100-50', 'bytes=' + size + '-', 'bytes=-0']) {
          const r = await fetch(clip, { headers: { Range: h } });
          range[h] = r.status + ':' + (await r.arrayBuffer()).byteLength;
        }
        return { index: keys.includes(abs(${JSON.stringify(voicePackPath)})), silence: keys.includes(abs('audio/silence.mp3')), q, size, range };
      })()`);
      check(sw.index && sw.silence, `voice index + silence.mp3 are cached with the app (${base})`, JSON.stringify(sw));
      check(sw.q === 200, `a core file with a ?query is served offline (${base})`, String(sw.q));
      const want = { 'bytes=0-': `206:${sw.size}`, 'Bytes=0-1': '206:2', 'bytes=-100': '206:100', 'bytes=0-1,5-6': `200:${sw.size}`, 'items=0-1': `200:${sw.size}`, 'bytes=100-50': `200:${sw.size}`, [`bytes=${sw.size}-`]: '416:0', 'bytes=-0': '416:0' };
      const wrong = Object.entries(want).filter(([h, v]) => sw.range[h] !== v).map(([h, v]) => `${h} -> ${sw.range[h]} (want ${v})`);
      check(wrong.length === 0, `offline Range requests answered like the web server (${base})`, wrong.join('; '));
      // The two 416 answers above are logged by Chrome as failed loads; they were asked for.
      await b.sleep(300);
      for (let i = b.errors.length - 1; i >= errorsBefore; i--) if (/status of 416/.test(b.errors[i])) b.errors.splice(i, 1);
      await b.offline(false);
      checkErrors(b, `offline ${base}`);
    } finally { await b.close(); }
  }
}

// ---------------------------------------------------------------------------------------------
async function testRobustness() {
  section('Robustness: double-taps across screen changes, recovering from failed downloads');
  const where = (b) => b.eval("({ hash: location.hash, screen: document.body.dataset.screen || '' })");
  // Two quick taps on the same spot (a child's double-tap): the second must not act on the new screen.
  const dbl = async (b, sel, gap = 100) => {
    const { x, y } = await b.point(sel);
    for (let i = 0; i < 2; i++) {
      if (i) await b.sleep(gap);
      await b.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
      await b.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    await b.sleep(1000);
  };
  let w;
  let b = await launch({ width: 390, height: 844, touch: true });
  try {
    await b.goto();
    await dbl(b, '.splash-play');
    w = await where(b);
    check(w.screen === 'home', 'double-tap on Start stays on home', JSON.stringify(w));
    await tapsOk(b);
    await dbl(b, '.tile[data-id="machine"]');
    w = await where(b);
    check(w.hash === '#/machine' && await b.eval("document.querySelectorAll('.mc-tier').length > 0"), 'double-tap on a home tile opens only that game', JSON.stringify(w));
    await go(b, '#/robot/1', 'robot');
    await dbl(b, '.topbar-back');
    w = await where(b);
    check(w.hash === '#/robot', 'double-tap on Back goes back one screen only', JSON.stringify(w));
    await tapsOk(b);
    await b.tap('.topbar-back', { wait: 800 });
    check((await where(b)).screen === 'home', 'a single tap once the screen has settled still works');
    await voiceCheck(b, 'double-taps');
    checkErrors(b, 'double-taps');
  } finally { await b.close(); }

  // Failed downloads on a first visit (before the service worker has cached anything).
  b = await launch({ width: 1024, height: 768, touch: true });
  const block = (urls) => b.send('Network.setBlockedURLs', { urls });
  const EXPECTED = [/ERR_BLOCKED_BY_CLIENT|ERR_INTERNET_DISCONNECTED|Failed to fetch|failed\b|Could not load|robot\.js|machine\.css|app\.json/i];
  try {
    await b.send('Page.addScriptToEvaluateOnNewDocument', { source: 'delete Navigator.prototype.serviceWorker;' });
    // Registry (data/app.json) blocked during boot: a retry button, then the games once it loads.
    await block(['*data/app.json']);
    await b.goto();
    await b.tap('.splash-play');
    await b.waitFor("document.body.dataset.screen === 'home'");
    const retry = await b.eval("!!document.querySelector('.home-retry .btn-go') && document.querySelectorAll('.tile').length === 0 && /try again/i.test(document.querySelector('.topbar-caption').textContent)");
    check(retry, 'home without data/app.json shows a spoken retry button (no empty grid)');
    await block([]);
    await tapsOk(b);
    await b.tap('.home-retry .btn-go');
    await b.waitFor("document.querySelectorAll('.tile').length > 0", { timeout: 8000 }).then(() => pass('retry loads the games'), () => fail('retry loads the games'));
    // A game's code blocked: Oops (with no stale game buttons), then a reload once it is back.
    await block(['*robot/robot.js']);
    await tapsOk(b);
    await b.tap('.tile[data-id="robot"]');
    await b.waitFor("!!document.querySelector('.oops')", { timeout: 8000 }).catch(() => {});
    check(await b.eval("!!document.querySelector('.oops') && document.querySelectorAll('.topbar-actions > *').length === 0"), 'a game that fails to download shows Oops, without its top-bar buttons');
    await b.offline(true);
    await tapsOk(b);
    await b.tap('.oops .btn-go', { wait: 1500 });
    w = await where(b);
    check(w.screen === 'home' && /^https?:/.test(await b.eval('location.href')), 'Oops while still offline goes home (no reload into an error page)', JSON.stringify(w));
    await b.offline(false);
    await block([]);
    await tapsOk(b);
    await b.tap('.tile[data-id="robot"]');
    await b.waitFor("!!document.querySelector('.oops')", { timeout: 8000 }).catch(() => {});
    await tapsOk(b);
    await b.tap('.oops .btn-go');
    await b.waitFor("document.body.classList.contains('is-splash') && !!document.querySelector('.splash-play')", { timeout: 15000 }).catch(() => {});
    await b.sleep(300);
    await b.tap('.splash-play');
    await b.waitFor("document.body.dataset.screen === 'home'", { timeout: 8000 }).catch(() => {});
    await tapsOk(b);
    await b.tap('.tile[data-id="robot"]');
    const recovered = await b.waitFor("document.querySelectorAll('.rb-lvl-num').length > 0", { timeout: 8000 }).then(() => true, () => false);
    check(recovered, 'once the network is back, Oops reloads the app and the game opens');
    // A game's stylesheet blocked: Oops (never an unstyled game), then styled on the next try.
    await go(b, '#/', 'home');
    await block(['*machine/machine.css']);
    await b.tap('.tile[data-id="machine"]');
    await b.waitFor("!!document.querySelector('.oops')", { timeout: 8000 }).then(() => pass('a missing stylesheet shows Oops'), () => fail('a missing stylesheet shows Oops'));
    await block([]);
    await tapsOk(b);
    await b.tap('.oops .btn-go');
    await b.waitFor("document.body.dataset.screen === 'home'");
    await tapsOk(b);
    await b.tap('.tile[data-id="machine"]');
    const styled = await b.waitFor("(() => { const l = [...document.querySelectorAll('link[rel=stylesheet]')].find((x) => /machine\\.css/.test(x.href)); try { return !!l && l.sheet.cssRules.length > 0 && document.querySelectorAll('.mc-tier').length > 0; } catch { return false; } })()", { timeout: 8000 }).then(() => true, () => false);
    check(styled, 'the stylesheet loads on the next try');
    const errs = b.errors.filter((e) => !BENIGN.some((re) => re.test(e)) && !EXPECTED.some((re) => re.test(e)));
    check(errs.length === 0, 'no unexpected console errors (failed downloads)', errs.slice(0, 5).join(' | '));
    b.errors.length = 0;
  } finally { await b.close(); }
}

// ---------------------------------------------------------------------------------------------
async function testVoiceStatic() {
  section('Voice coverage (static)');
  // Word-order read-aloud lists the cards in scrambled order: every word mid-list and last.
  const gaps = [];
  for (const r of machine.rounds) {
    if (r.type !== 'order' || !Array.isArray(r.words)) continue;
    const [intro, ...listed] = wordsParts(r.words);
    for (const t of [intro, ...listed.flatMap((p) => [`${p.slice(0, -1)},`, `${p.slice(0, -1)}.`])]) {
      if (!packLines[speechKey(t)]) gaps.push(`${r.id}: ${t}`);
    }
  }
  check(gaps.length === 0, 'every word-order card is recorded mid-list and last', gaps.slice(0, 6).join(', '));
  // A coloring item without `say` is spoken as "<name>!" (parts.js sayOf): the collector must agree.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'll-voice-'));
  try {
    fs.cpSync(path.join(APP_ROOT, 'data'), path.join(tmp, 'data'), { recursive: true });
    fs.cpSync(path.join(APP_ROOT, 'js'), path.join(tmp, 'js'), { recursive: true });
    const f = path.join(tmp, 'data/coloring/animals.json');
    const doc = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));
    delete doc.items[0].say;
    fs.writeFileSync(f, JSON.stringify(doc));
    const keys = new Set(collectLines(tmp).map((l) => l.key));
    const want = speechKey(`${doc.items[0].name}!`);
    check(keys.has(want), 'a coloring item without "say" is collected as "<name>!"', want);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  // The service worker caches the pack index and the unlock clip with the app (all-or-nothing).
  const listed = readSW(fs.readFileSync(path.join(APP_ROOT, 'sw.js'), 'utf8')).urls;
  check(listed.includes(voicePackPath) && listed.includes('audio/silence.mp3'), 'sw.js precaches the voice index and silence.mp3 as core files', voicePackPath);
}

// Page-side probes for the voice engine: which clip each Web Audio source / <audio> play() was
// for, when the fallback fetched a clip, decoded buffers (weakly), and an optional refusal of
// <audio> play() (the iOS NotAllowedError case) via window.__blockPlay.
const VOICE_HOOK = `(() => {
  if (window.__vt) return true;
  const T = window.__vt = { starts: [], plays: [], fetches: [], decodes: 0, refs: [], els: new Set() };
  const tag = new WeakMap();
  const file = (u) => String(u || '').split('?')[0].split('/').pop();
  const origFetch = window.fetch;
  window.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : input.url;
    if (!/\\.mp3/.test(url)) return origFetch.call(this, input, init);
    T.fetches.push(file(url));
    if (window.__onClipFetch) window.__onClipFetch(file(url));
    const res = await origFetch.call(this, input, init);
    const buf = await res.arrayBuffer();
    tag.set(buf, file(url));
    return { ok: res.ok, status: res.status, arrayBuffer: () => Promise.resolve(buf) };
  };
  const BAC = window.BaseAudioContext || window.AudioContext;
  const origDecode = BAC.prototype.decodeAudioData;
  BAC.prototype.decodeAudioData = function (buf, ok, bad) {
    const f = tag.get(buf);
    return origDecode.call(this, buf, (ab) => { if (f) tag.set(ab, f); T.decodes++; T.refs.push(new WeakRef(ab)); if (ok) ok(ab); }, bad);
  };
  const origStart = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...a) {
    T.starts.push({ file: (this.buffer && tag.get(this.buffer)) || '', t: performance.now() });
    return origStart.apply(this, a);
  };
  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    T.els.add(this);
    T.plays.push({ file: file(this.src), t: performance.now() });
    if (window.__blockPlay && !/silence/.test(this.src)) return Promise.reject(new DOMException('refused', 'NotAllowedError'));
    return origPlay.call(this);
  };
  T.audible = () => [...T.els].filter((el) => !el.paused && !el.ended).map((el) => file(el.src));
  return true;
})()`;

async function testVoiceEngine() {
  section('Voice engine: interrupts, stalls and fallbacks (stubbed, deterministic)');
  // Distinct recorded lines nobody else says during this test (Loop Machine round questions).
  const seen = new Set();
  const spare = [];
  for (const r of machine.rounds) {
    const k = r.say && speechKey(r.say);
    if (!k || seen.has(k) || !packLines[k]) continue;
    seen.add(k);
    spare.push({ text: r.say, file: packLines[k] });
  }
  const take = (n) => spare.splice(0, n);
  if (spare.length < 45) { fail(`enough spare recorded lines for the voice engine test (${spare.length})`); return; }
  const J = JSON.stringify;
  const b = await launch({ width: 1024, height: 768, touch: true });
  // Clip requests can be held back (a stalled network) with the DevTools Fetch domain.
  const paused = [];
  b.on('Fetch.requestPaused', (p) => paused.push(p.requestId));
  const hold = (files) => b.send('Fetch.enable', { patterns: files.map((f) => ({ urlPattern: `*${f}*`, requestStage: 'Request' })) });
  const release = async () => {
    for (const id of paused.splice(0)) await b.send('Fetch.continueRequest', { requestId: id }).catch(() => {});
    await b.send('Fetch.disable').catch(() => {});
  };
  try {
    // No service worker and no HTTP cache: every clip load really goes to the (holdable) network.
    await b.send('Page.addScriptToEvaluateOnNewDocument', { source: 'delete Navigator.prototype.serviceWorker;' });
    await b.send('Network.setCacheDisabled', { cacheDisabled: true });
    await start(b);
    await b.eval(VOICE_HOOK);
    await b.waitFor(`${SPEECH}.then((s) => !!s.packInfo())`, { timeout: 10000 });
    await notSpeaking(b);

    // 1. Web Audio fallback (<audio> refused): a line interrupted while its clip is being fetched
    //    and decoded never starts afterwards, and the new line starts at once.
    for (const mode of ['say', 'stop']) {
      const [A, B] = take(2);
      const r = await b.eval(`(async () => {
        const sp = await ${SPEECH}; const T = window.__vt; T.starts.length = 0;
        window.__blockPlay = true;
        let tInt = 0;
        window.__onClipFetch = (f) => {
          if (f !== ${J(A.file)} || tInt) return;
          setTimeout(() => { tInt = performance.now(); ${mode === 'say' ? `sp.say(${J(B.text)})` : 'sp.stop()'}; }, 0);
        };
        await sp.say(${J(A.text)});
        await new Promise((r) => setTimeout(r, 2500));
        window.__onClipFetch = null;
        window.__blockPlay = false;
        const startA = T.starts.find((s) => s.file === ${J(A.file)});
        const startB = T.starts.find((s) => s.file === ${J(B.file)});
        const res = { interrupted: tInt > 0, aStartedAfter: startA ? Math.round(startA.t - tInt) : null, bAfter: startB ? Math.round(startB.t - tInt) : null, speaking: sp.speaking };
        sp.stop();
        return res;
      })()`);
      if (mode === 'say') check(r.interrupted && r.aStartedAfter === null && r.bAfter !== null && r.bAfter < 500, 'Web Audio fallback: an interrupted line never starts later; the new line starts at once', J(r));
      else check(r.interrupted && r.aStartedAfter === null, 'Web Audio fallback: stop() during fetch/decode keeps the line silent', J(r));
    }

    // 2. <audio> clip that never loads: stop() + the next screen's line starts at once (not after
    //    the 4 s load timeout) and the speaker glows while it plays.
    {
      const [A, B] = take(2);
      await hold([A.file]);
      const r = await b.eval(`(async () => {
        const sp = await ${SPEECH}; const T = window.__vt; T.plays.length = 0;
        sp.say(${J(A.text)});
        await new Promise((r) => setTimeout(r, 300));
        const t0 = performance.now();
        sp.stop();
        const pB = sp.say(${J(B.text)});
        await new Promise((r) => setTimeout(r, 250));
        const speaking = sp.speaking;
        const glow = !!document.querySelector('.topbar-replay.is-speaking');
        const end = performance.now() + 6000;
        while (!T.plays.some((p) => p.file === ${J(B.file)}) && performance.now() < end) await new Promise((r) => setTimeout(r, 20));
        const playB = T.plays.find((p) => p.file === ${J(B.file)});
        await pB;
        return { bAfter: playB ? Math.round(playB.t - t0) : null, speaking, glow };
      })()`);
      await release();
      check(r.bAfter !== null && r.bAfter < 500 && r.speaking && r.glow, 'a clip stuck loading does not hold up the next line (stop + say)', J(r));
    }

    // 3. <audio> clip whose data never comes: after the time limits the device voice says the
    //    line, and when the data does arrive later the clip stays silent (no double speech), and
    //    stop() + the next line leave exactly one clip playing.
    {
      const [A, B] = take(2);
      await hold([A.file]);
      const before = await b.eval(`${SPEECH}.then((s) => s.stats.clipErrors)`);
      await b.eval(`${SPEECH}.then((s) => { s.say(${J(A.text)}); return true; })`);
      const gaveUp = await b.waitFor(`${SPEECH}.then((s) => s.stats.clipErrors > ${before})`, { timeout: 12000 }).then(() => true, () => false);
      await release();
      await b.sleep(1500);
      const late = await b.eval('window.__vt.audible()');
      await b.eval(`${SPEECH}.then((s) => { s.stop(); s.say(${J(B.text)}); return true; })`);
      await b.sleep(500);
      const next = await b.eval('window.__vt.audible()');
      check(gaveUp && !late.includes(A.file), 'a clip that loads too late never plays over the fallback', J({ gaveUp, late }));
      check(next.length === 1 && next[0] === B.file, 'stop() + the next line: only that line plays', J(next));
      await b.eval(`${SPEECH}.then((s) => { s.stop(); return true; })`);
    }

    // 4. Web Audio fallback on a context that can't run (iOS 'interrupted' after a call, or a
    //    refused resume): no line hangs, queued lines still get their turn, the glow goes off.
    {
      const [A, B] = take(2);
      const r = await b.eval(`(async () => {
        const sp = await ${SPEECH}; const T = window.__vt; T.starts.length = 0;
        const ac = (await import(new URL('js/core/sound.js', document.baseURI).href)).audioContext();
        const proto = Object.getPrototypeOf(ac);
        const resume = proto.resume;
        proto.resume = function () { return new Promise(() => {}); };
        window.__blockPlay = true;
        try {
          await ac.suspend();
          const before = { ...sp.stats };
          const t0 = performance.now();
          const all = Promise.all([sp.say(${J(A.text)}), sp.say(${J(B.text)}, { interrupt: false })]);
          const settled = await Promise.race([all.then(() => true), new Promise((r) => setTimeout(() => r(false), 25000))]);
          await new Promise((r) => setTimeout(r, 100));
          return { settled, ms: Math.round(performance.now() - t0), speaking: sp.speaking, glow: !!document.querySelector('.topbar-replay.is-speaking'),
            clipErrors: sp.stats.clipErrors - before.clipErrors, sourcesStarted: T.starts.filter((s) => s.file === ${J(A.file)} || s.file === ${J(B.file)}).length };
        } finally {
          proto.resume = resume;
          window.__blockPlay = false;
          await ac.resume().catch(() => {});
          sp.stop();
        }
      })()`);
      check(r.settled && !r.speaking && !r.glow && r.clipErrors >= 1 && r.sourcesStarted === 0, 'Web Audio fallback on a suspended context: lines finish (device voice), nothing hangs', J(r));
    }

    // 5. Web Audio fallback memory: only a few decoded clips are kept, and a replay of the last
    //    one is instant (no new download).
    {
      const lines = take(30);
      const n = await b.eval(`(async () => {
        const sp = await ${SPEECH}; const T = window.__vt; T.refs.length = 0;
        window.__blockPlay = true;
        for (const t of ${J(lines.map((l) => l.text))}) {
          const d0 = T.decodes;
          sp.say(t);
          const end = performance.now() + 5000;
          while (T.decodes === d0 && performance.now() < end) await new Promise((r) => setTimeout(r, 15));
        }
        sp.stop();
        return T.refs.length;
      })()`);
      await b.sleep(300);
      await b.send('HeapProfiler.collectGarbage').catch(() => {});
      await b.sleep(200);
      await b.send('HeapProfiler.collectGarbage').catch(() => {});
      const last = lines[lines.length - 1];
      const r = await b.eval(`(async () => {
        const sp = await ${SPEECH}; const T = window.__vt;
        const alive = T.refs.filter((w) => !!w.deref()).length;
        const fetched = T.fetches.filter((f) => f === ${J(last.file)}).length;
        T.starts.length = 0;
        const p = sp.say(${J(last.text)});
        const end = performance.now() + 3000;
        while (!T.starts.some((s) => s.file === ${J(last.file)}) && performance.now() < end) await new Promise((r) => setTimeout(r, 15));
        const replayed = T.starts.some((s) => s.file === ${J(last.file)});
        const refetched = T.fetches.filter((f) => f === ${J(last.file)}).length - fetched;
        sp.stop();
        window.__blockPlay = false;
        await p;
        return { alive, replayed, refetched };
      })()`);
      check(n === lines.length && r.alive <= 18, 'Web Audio fallback keeps at most ~16 decoded clips', J({ decoded: n, ...r }));
      check(r.replayed && r.refetched === 0, 'Web Audio fallback replays a recent clip without downloading it again', J(r));
    }
    const errs = b.errors.filter((e) => !BENIGN.some((re) => re.test(e)) && !/ERR_|net::|Failed to load resource/.test(e));
    check(errs.length === 0, 'no console errors (voice engine)', errs.slice(0, 5).join(' | '));
    b.errors.length = 0;
  } finally {
    await release().catch(() => {});
    await b.close();
  }
}

// ---------------------------------------------------------------------------------------------
// Story Movie: the home tile, the picker (thumbnails, the child's painted animal), a movie by taps
// (the tile's line heard first, plays by itself, pause / big play, "Your cat is in the movie!" once
// the cat is on stage, the bubble and spot, a tap on a character, next / replay scene, the app
// hidden in a real browser's event order), the end card (Again, Stories), no star after skipping,
// a whole movie to the watched star, the end line not cut by a tap, a tap beside a small prop, the
// 360x640 subtitle, the reduced-motion tap spot, bad routes.
async function testStory() {
  section('Story Movie: home tile, picker, a movie by taps (pause, tap a character, next / replay, hidden app, the painted cat), end card, watched star, bad routes');
  const b = await launch({ width: 390, height: 844, touch: true });
  const P = (k) => `document.querySelector('.sm-player') && document.querySelector('.sm-player').dataset.${k}`;
  const lift = (who) => `(() => { const g = document.querySelector('.sm-scene:last-of-type g.ch[data-who="${who}"]'); return g ? g.getAttribute('transform') : null; })()`;
  try {
    await start(b);
    // A painted blue cat in Coloring (Story Movie only reads it): the cat in a story wears it.
    await b.eval("import('./js/core/storage.js').then((m) => { m.storage.set('coloring.picture', { animal: 'cat', accessory: 'balloon', background: 'beach', fills: { 'animal:cat:body': '#3A7BFF' }, done: false }); return true; })");
    await b.tap('.tile[data-id="story"]');
    await b.waitFor("document.querySelectorAll('.sm-tile').length > 0", { timeout: 10000 });
    await b.sleep(500);
    await tapsOk(b);
    const nStories = readJSON('data/stories/stories.json').stories.length;
    check(await b.eval('location.hash') === '#/story' && await b.eval("document.querySelectorAll('.sm-tile').length") === nStories, `the story tile opens the picker with ${nStories} stories`);
    check((await b.eval(AUDIT)).caption === 'Pick a story to watch!', 'the picker speaks its instruction');
    // (snow-sled: Kit the cat is on stage in the first scene; in moon-party Kit only arrives later)
    check(await b.eval("document.querySelector('.sm-tile[data-story=\"snow-sled\"] svg').outerHTML.includes('#3A7BFF') && !document.querySelector('.sm-tile[data-story=\"kite-day\"] svg').outerHTML.includes('#3A7BFF')"), 'the painted cat shows in the thumbnail of a story it starts in (and only there)');
    check(await b.eval("document.querySelectorAll('.sm-watched').length") === 0, 'no watched stars yet');

    // Every line said, with how it ended (speech.say wrapped in the page).
    await b.eval(`${SPEECH}.then((s) => { if (!window.__sayLog) { const orig = s.say.bind(s); window.__sayLog = [];
      s.say = (t, o) => { const e = { text: [].concat(t).join(' '), at: performance.now() }; window.__sayLog.push(e);
        const p = orig(t, o); p.then((ok) => { e.ok = ok; e.end = performance.now(); }); return p; }; } return true; })`);
    const sayLog = () => b.eval('window.__sayLog');
    const tx = (sel) => `(() => { const el = document.querySelector('.sm-scene:last-of-type ${sel}'); const m = el && /translate\\(([-\\d.]+)/.exec(el.getAttribute('transform') || ''); return m ? Number(m[1]) : null; })()`;

    await b.tap('.sm-tile[data-story="moon-party"]');
    await b.waitFor(`${P('story')} === 'moon-party'`, { timeout: 10000 });
    await tapsOk(b);
    check(await b.eval(P('state')) === 'playing', 'the movie plays by itself');
    // the tile's line is heard to the end (leaving the picker used to cut it after 0.7 s)
    await b.waitFor("window.__sayLog.some((e) => e.text === \"Today is Dot's birthday!\")", { timeout: 10000 }).catch(() => {});
    {
      const log = await sayLog();
      const tileLine = log.find((e) => e.text === 'A story about a birthday on the moon!');
      const firstLine = log.find((e) => e.text === "Today is Dot's birthday!");
      check(!!tileLine && tileLine.ok === true && !!firstLine && tileLine.end <= firstLine.at + 1, 'the tile\'s line is heard to the end before the movie talks', JSON.stringify(log.slice(-3)));
    }

    // pause: nothing moves, the big play button shows; it plays on
    await b.tap('.sm-playpause', { wait: 300 });
    check(await b.eval(P('state')) === 'paused' && await b.eval("!document.querySelector('.sm-big-play').hidden"), 'the pause button pauses and shows the big play button');
    const caption = await b.eval("document.querySelector('.topbar-caption').textContent");
    await b.sleep(2500);
    check(await b.eval(P('state')) === 'paused' && await b.eval("document.querySelector('.topbar-caption').textContent") === caption, 'paused: the movie waits');
    await b.tap('.sm-big-play', { wait: 300 });
    check(await b.eval(P('state')) === 'playing' && await b.eval("document.querySelector('.sm-big-play').hidden"), 'the big play button plays on');

    // next scene: the cat walks in wearing the child's color; THEN Emma says it is theirs
    await b.tap('.sm-next', { wait: 400 });
    check(await b.eval(P('scene')) === '1', 'next scene skips to scene 2');
    check(await b.eval("document.querySelector('.sm-scene:last-of-type g.ch[data-who=\"kit\"]').innerHTML.includes('#3A7BFF')"), 'the cat in the movie wears the child\'s blue');
    const yoursSaid = await b.waitFor("document.querySelector('.topbar-caption').textContent === 'Your cat is in the movie!'", { timeout: 12000 }).then(() => true, () => false);
    const kitX = await b.eval(tx('g.ch[data-who="kit"]'));
    check(yoursSaid && kitX >= 0 && kitX <= 600, 'Emma says "Your cat is in the movie!" once the painted cat is on stage', `said=${yoursSaid} x=${kitX}`);
    // who talks: the bubble over the speaker's head, a glowing spot at its feet (also without motion)
    await b.waitFor("document.querySelector('.topbar-caption').textContent.startsWith('Happy birthday, Dot!')", { timeout: 10000 }).catch(() => {});
    {
      const cue = await b.eval(`(() => { const s = document.querySelector('.sm-scene:last-of-type');
        const x = (el) => { const m = el && /translate\\(([-\\d.]+)/.exec(el.getAttribute('transform') || ''); return m ? Number(m[1]) : null; };
        const spot = s.querySelector('.sm-spot'); const bub = s.querySelector('.sm-bubble');
        return { spot: spot && spot.getAttribute('visibility'), spotX: x(spot), bubble: bub && bub.getAttribute('visibility'), bubX: x(bub), kitX: x(s.querySelector('g.ch[data-who="kit"]')) }; })()`);
      check(cue.spot === 'visible' && Math.abs(cue.spotX - cue.kitX) <= 1 && cue.bubble === 'visible' && Math.abs(cue.bubX - cue.kitX) <= 12,
        'who talks: the bubble sits over the speaker (not between two characters) and a spot glows at its feet', JSON.stringify(cue));
    }
    // a tap on Dot: it hops, the movie goes on
    const before = await b.eval(lift('dot'));
    await b.tap('.sm-scene:last-of-type g.ch[data-who="dot"]', { wait: 150 });
    const during = await b.eval(lift('dot'));
    check(before && during && before !== during && await b.eval(P('scene')) === '1' && await b.eval(P('state')) === 'playing', 'a tap on a character makes it hop; the movie goes on', `${before} -> ${during}`);
    // replay scene
    await b.sleep(600);
    await b.tap('.sm-replay', { wait: 400 });
    check(await b.eval(P('scene')) === '1' && await b.eval(P('state')) === 'playing', 'replay scene starts the scene again');
    // The app hidden while a line plays, in a real browser's order: speech.js stops the voice and
    // that settles BEFORE the movie hears of the hide. The cut line is said again on return.
    await b.waitFor(`${SPEECH}.then((s) => s.speaking)`, { timeout: 5000 }).catch(() => {});
    const cut = await b.eval("document.querySelector('.topbar-caption').textContent");
    const hideAt = await b.eval(`${SPEECH}.then(async (s) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      s.stop(); // speech.js's own visibilitychange listener
      await new Promise((r) => setTimeout(r, 0)); // the voice's stop settles before the next listener
      document.dispatchEvent(new Event('visibilitychange'));
      return performance.now(); })`);
    await b.sleep(200);
    check(await b.eval(P('state')) === 'paused' && await b.eval("document.querySelector('.sm-big-play').hidden"), 'the app in the background pauses the movie (no big play button)');
    await b.tap('.sm-playpause', { wait: 200 });
    check(await b.eval(P('state')) === 'paused', 'play cannot override the hidden pause');
    await b.eval(SHOW_PAGE);
    await b.sleep(200);
    check(await b.eval(P('state')) === 'playing', 'back from the background: it plays on');
    const again = await b.waitFor(`window.__sayLog.some((e) => e.at > ${hideAt} && e.text === ${JSON.stringify(cut)})`, { timeout: 6000 }).then(() => true, () => false);
    check(again, 'back from the background: the line the hide cut is said again', cut);

    // skip to the end with Next: the end card, but no star (it means "watched to the end")
    for (let i = 0; i < 6 && await b.eval(P('state')) !== 'ended'; i++) await b.tap('.sm-next', { wait: 400 });
    check(await b.eval(P('state')) === 'ended' && await b.eval("!document.querySelector('.sm-end').hidden && document.querySelector('.sm-controls').hidden"), 'after the last scene: the end card (Again, Stories)');
    check(await b.eval("document.querySelector('.topbar-caption').textContent") === 'The end! Watch it again, or pick another story!', 'the end line');
    const watched = () => b.eval("import('./js/core/storage.js').then((m) => m.storage.get('story.watched.moon-party', false))");
    check(await watched() === false, 'skipping to the end with Next does not earn the watched star');
    await notSpeaking(b);
    await voiceCheck(b, 'story movie');
    // Again, and this time watched to the end
    await b.tap('.sm-again', { wait: 400 });
    check(await b.eval(P('state')) === 'playing' && await b.eval(P('scene')) === '0' && await b.eval("document.querySelector('.sm-end').hidden"), 'Again plays the movie from the start');
    const ended = await b.waitFor(`${P('state')} === 'ended'`, { timeout: 180000, interval: 50 }).then(() => true, () => false);
    // a tap on a character right away must not cut the end line
    if (ended) await b.tap('.sm-scene:last-of-type g.ch[data-who="dot"]', { wait: 100 });
    check(ended && await watched() === true, 'watched to the end: the star is saved (story.watched.moon-party)');
    await notSpeaking(b);
    {
      const log = await sayLog();
      const end = log.filter((e) => e.text === 'The end! Watch it again, or pick another story!').at(-1);
      check(!!end && end.ok === true && !log.some((e) => e.at > end.at && e.at < end.end), 'a tap on a character does not cut the end line', JSON.stringify(log.slice(-3)));
    }
    // small things answer taps in a box of at least 64 px: a tap just beside the present hops it
    {
      const near = await b.eval(`(() => { const g = document.querySelector('.sm-scene:last-of-type g.ch[data-who="gift"]'); const r = g.getBoundingClientRect();
        const x = r.right + Math.max(3, (64 - r.width) / 2 - 3); const y = r.top + r.height / 2; const hit = document.elementFromPoint(x, y);
        return { w: r.width, h: r.height, x, y, off: !hit || !hit.closest('g.ch'), t: g.getAttribute('transform') }; })()`);
      await b.tap({ x: near.x, y: near.y }, { wait: 150 });
      const t2 = await b.eval("document.querySelector('.sm-scene:last-of-type g.ch[data-who=\"gift\"]').getAttribute('transform')");
      check(near.w < 64 && near.off && t2 !== near.t, `a tap beside a small prop (the present, ${Math.round(near.w)}x${Math.round(near.h)} px) still hops it`, JSON.stringify({ ...near, t2 }));
    }
    // portrait phones: the whole line shows under the stage (the top-bar caption is too narrow)
    {
      const st = readJSON('data/stories/stories.json').stories;
      const yours = Object.values(readJSON('data/stories/colors.json').yours);
      const lines = [...new Set([...st.flatMap((s) => s.scenes.flatMap((sc) => [...sc.narration, ...sc.timeline.filter((a) => a.action === 'say').map((a) => a.text)])), ...yours, 'The end! Watch it again, or pick another story!'])];
      await b.setViewport(360, 640);
      await b.sleep(500);
      const res = await b.eval(`(() => { const el = document.querySelector('.sm-sub'); if (!el || !(el.getBoundingClientRect().height > 0)) return { bad: ['no subtitle'] };
        const bad = []; const keep = el.textContent;
        for (const t of ${JSON.stringify(lines)}) { el.textContent = t; const rg = document.createRange(); rg.selectNodeContents(el); const r = rg.getBoundingClientRect();
          if (r.height > el.clientHeight + 0.5 || r.width > el.clientWidth + 0.5) bad.push(t); }
        el.textContent = keep;
        const se = document.scrollingElement; return { bad, scroll: se.scrollHeight - innerHeight }; })()`);
      check(res.bad.length === 0 && res.scroll <= 0, `every story line (${lines.length}) fits the subtitle under the stage at 360x640, no page scroll`, JSON.stringify(res));
      await b.setViewport(390, 844);
      await b.sleep(300);
    }
    await b.tap('.topbar-back');
    await b.waitFor("document.querySelectorAll('.sm-tile').length > 0", { timeout: 8000 });
    check(await b.eval("!!document.querySelector('.sm-tile[data-story=\"moon-party\"] .sm-watched') && document.querySelectorAll('.sm-watched').length === 1"), 'Back -> the picker, with a star on the watched story');

    // bad routes go to the picker (replace)
    const bad = [];
    for (const h of ['#/story/nope', '#/story/kite-day/2']) {
      await b.eval(`location.hash = ${JSON.stringify(h)}`);
      await b.sleep(900);
      if (await b.eval('location.hash') !== '#/story') bad.push(h);
    }
    check(bad.length === 0, 'bad story routes redirect to the picker', bad.join(', '));

    // reduced motion: a tap on a character does not hop it; a spot glows at its feet for a moment
    await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await go(b, '#/story/snow-sled', 'story');
    await b.waitFor("document.querySelectorAll('.sm-scene g.ch[data-who=\"bo\"]').length > 0", { timeout: 5000 }).catch(() => {});
    {
      const t0 = await b.eval(lift('bo'));
      await b.tap('.sm-scene:last-of-type g.ch[data-who="bo"]', { wait: 80 });
      const spot = await b.eval(`(() => { const s = document.querySelector('.sm-scene:last-of-type .sm-spot'); const m = s && /translate\\(([-\\d.]+)/.exec(s.getAttribute('transform') || '');
        return { vis: s && s.getAttribute('visibility'), x: m ? Number(m[1]) : null, t: ${lift('bo')} }; })()`);
      await b.sleep(700);
      const later = await b.eval("document.querySelector('.sm-scene:last-of-type .sm-spot').getAttribute('visibility')");
      check(spot.vis === 'visible' && spot.x === 170 && spot.t === t0 && later === 'hidden', 'reduced motion: a tap lights a spot under the character for a moment (no hop)', JSON.stringify({ spot, later, t0 }));
    }
    await b.send('Emulation.setEmulatedMedia', { features: [] });
    checkErrors(b, 'story movie');
  } finally { await b.close(); }
}

// ---------------------------------------------------------------------------------------------
async function testMaker() {
  section('Story Maker: home tile, a new movie through the wizard, one-card Play, walk / say / repeat cards, Step, a 2nd scene, reload, delete behind the gate, full list, bad routes');
  const b = await launch({ width: 390, height: 844, touch: true });
  const saved = () => b.eval("import('./js/core/storage.js').then((m) => m.storage.get('builder.movies', []))");
  const strip = () => b.eval("JSON.stringify([...document.querySelector('.mk-strip').children].map((el) => el.classList.contains('mk-block') ? 'R' + el.dataset.times + '[' + [...el.querySelectorAll('.mk-inner')].map((c) => c.dataset.kind).join(',') + ']' : el.dataset.kind))");
  const run = () => b.eval("document.querySelector('.mk-editor').dataset.run");
  const caption = () => b.eval("document.querySelector('.topbar-caption').textContent");
  const wizStep = async (kind) => { await b.waitFor(`document.querySelector('.mk-wiz-grid') && document.querySelector('.mk-wiz-grid').dataset.kind === ${JSON.stringify(kind)}`, { timeout: 6000 }); await tapsOk(b); await b.sleep(150); };
  try {
    await start(b);
    await b.tap('.tile[data-id="builder"]');
    await b.waitFor("!!document.querySelector('.mk-picker')", { timeout: 10000 });
    await tapsOk(b);
    check(await b.eval("document.querySelectorAll('.mk-new').length === 1 && document.querySelectorAll('.mk-movie').length === 0"), 'the Story Maker tile opens my movies: a New movie tile, nothing saved yet');
    check(await caption() === 'Make a new movie, or pick one of yours!', 'the picker speaks its instruction');

    // the wizard: a place, an animal, something to wear, then the green arrow
    await b.tap('.mk-new');
    await wizStep('place');
    check(await b.eval("location.hash") === '#/builder/new' && await caption() === 'Pick a place!', 'New movie opens the wizard: pick a place');
    await b.tap('.mk-wiz-tile[data-id="meadow"]');
    await wizStep('animal');
    await b.tap('.mk-wiz-tile[data-id="cat"]');
    await wizStep('wear');
    check(await caption() === 'Pick something to wear!' && await b.eval("!!document.querySelector('.mk-wiz-tile[data-id=\"none\"]')"), 'then something to wear (or nothing)');
    await b.tap('.mk-wiz-tile[data-id="party-hat"]');
    await wizStep('animal');
    check(await caption() === 'Pick another animal, or tap the green arrow!' && await b.eval("!!document.querySelector('.mk-wiz-go') && document.querySelectorAll('.mk-wiz-face').length === 1"), 'then another animal or the green arrow (the cat so far shows on top)');
    await b.tap('.mk-wiz-go');
    await b.waitFor("location.hash === '#/builder/1' && !!document.querySelector('.mk-editor')", { timeout: 8000 });
    await tapsOk(b);
    let s = await saved();
    check(s.length === 1 && s[0].maker.cast.length === 1 && s[0].maker.cast[0].accessory === 'party-hat' && s[0].doc.schema === 'story/1', 'the new movie is saved (story/1 doc + editor data) and opens in the editor', JSON.stringify(s).slice(0, 200));
    check(await strip() === '["jump"]' && await b.eval("!!document.querySelector('.mk-stage g.ch[data-who=\"a1\"]') && document.querySelector('.mk-play').classList.contains('mk-nudge')"), 'a new movie starts with the animal on stage, one jump card and a pulsing Play');

    // a one-card movie plays: the card lights up, then the editor says to play again
    await b.tap('.mk-play', { wait: 100 });
    const lit = await b.waitFor("!!document.querySelector('.mk-strip .mk-card.is-active')", { timeout: 3000 }).then(() => true, () => false);
    await b.waitFor("document.querySelector('.mk-editor').dataset.run === 'idle'", { timeout: 8000 }).catch(() => {});
    check(lit && await caption() === 'Change the cards and play again!', 'Play runs the one-card movie, lighting up the card', `lit=${lit}`);

    // walk: tap the card, then a spot on the stage
    await b.tap('.mk-pal[data-pal="walk"]', { wait: 300 });
    check(await b.eval("document.querySelector('.mk-stage').classList.contains('is-spot')") && await caption() === 'Tap where to walk!', 'a walk card asks where to walk');
    const st = await b.center('.mk-stage');
    await b.tap({ x: st.x - st.w * 0.3, y: st.y + st.h * 0.3 }, { wait: 600 });
    s = await saved();
    const walk = s[0].maker.scenes[0].cards[1];
    check(walk && walk.kind === 'walk' && walk.x < 250 && walk.y >= 440 && !(await b.eval("document.querySelector('.mk-stage').classList.contains('is-spot')")), 'a tap on the stage sets the walk spot (kept on the ground)', JSON.stringify(walk));

    // say: the menu of recorded lines
    await b.tap('.mk-pal[data-pal="say"]', { wait: 500 });
    await tapsOk(b);
    check(await b.eval("!document.querySelector('.mk-menu').hidden && document.querySelectorAll('.mk-line').length") >= 24 && await caption() === 'Pick something to say!', 'a say card opens the menu of lines');
    await b.eval(SAID_SPY);
    await b.tap('.mk-line[data-line="bye"]', { wait: 500 });
    await b.tap('.mk-line[data-line="yay"]', { wait: 700 });
    s = await saved();
    const menuSaid = await said(b);
    check(!(await b.eval("document.querySelector('.mk-menu').hidden")) && s[0].maker.scenes[0].cards[2].line === 'yay' && menuSaid.includes(makerLine('bye')) && menuSaid.includes(makerLine('yay')) && menuSaid.includes('Tap the green check when you are done!'),
      'a tap on a line says it and picks it, and the menu stays open to listen to more', JSON.stringify(menuSaid));
    await b.tap('.mk-menu .mk-close', { wait: 500 });
    check(await b.eval("document.querySelector('.mk-menu').hidden") && (await saved())[0].maker.scenes[0].cards[2].line === 'yay', 'the green check closes the menu; the last line tapped is the card\'s');

    // repeat: a tapped card goes inside the trailing repeat
    await b.tap('.mk-pal[data-pal="repeat"]', { wait: 300 });
    await b.tap('.mk-pal[data-pal="wave"]', { wait: 300 });
    check(await strip() === '["jump","walk","say","R2[wave]"]', 'repeat card + wave: the wave goes inside the repeat', await strip());
    await b.tap('.mk-play', { wait: 100 });
    const round2 = await b.waitFor("(() => { const c = document.querySelector('.mk-block .mk-count.is-on'); return !!c && c.textContent === '2' && !!document.querySelector('.mk-inner.is-active'); })()", { timeout: 15000 }).then(() => true, () => false);
    check(round2, 'Play lights the card inside the repeat with its time-round counter (2)');
    const ended = await b.waitFor("document.querySelector('.mk-editor').dataset.run === 'idle'", { timeout: 15000 }).then(() => true, () => false);
    check(ended && await caption() === 'Change the cards and play again!' && await b.eval("!document.querySelector('.mk-strip .is-active')"), 'the 4-card movie plays to the end, then the lights go off and it says to play again');
    // after a run, a tap on the walk card brings the stage back to rest and shows the walk's spot
    await b.eval(SAID_SPY);
    await b.tap('.mk-strip .mk-card[data-kind="wave"]', { wait: 400 });
    check((await said(b)).includes('Wave!'), 'a tap on a strip card says what it does', JSON.stringify(await said(b)));
    await b.tap('.mk-sheet .mk-donebtn', { wait: 300 });
    await b.tap('.mk-strip .mk-card[data-kind="walk"]', { wait: 400 });
    check(await b.eval("!document.querySelector('.mk-flag').hidden && !document.querySelector('.mk-sheet').hidden") && await caption() === 'Tap where to walk!',
      'after Play, a tap on the walk card shows its spot (the flag) on the stage at rest and says where to walk');
    await b.tap('.mk-sheet .mk-donebtn', { wait: 300 });

    // Step: one card at a time
    await b.tap('.mk-step', { wait: 1200 });
    const first = await b.eval("[...document.querySelectorAll('.mk-strip .mk-card.is-active')].map((e) => e.dataset.kind).join()");
    check(await run() === 'step' && first === 'jump', 'Step plays the first card and waits', `${await run()} ${first}`);
    await b.tap('.mk-step', { wait: 2200 });
    const second = await b.eval("[...document.querySelectorAll('.mk-strip .mk-card.is-active')].map((e) => e.dataset.kind).join()");
    check(second === 'walk', 'the next Step plays the next card', second);
    await b.tap('.mk-play', { wait: 300 }); // Play from a step: the whole scene from the start
    check(await run() === 'play' && await b.eval("document.querySelector('.mk-play').getAttribute('aria-label')") === 'Stop', 'Play during steps plays the scene; Play turns into Stop');
    await b.tap('.mk-play', { wait: 300 });
    check(await run() === 'idle', 'Stop stops it');

    // two confusing taps (the empty sky) light the hint; dragging a card in and out of the strip
    const sky = await b.center('.mk-stage');
    await b.tap({ x: sky.x - sky.w * 0.4, y: sky.y - sky.h * 0.4 }, { wait: 300 });
    await b.tap({ x: sky.x - sky.w * 0.4, y: sky.y - sky.h * 0.4 }, { wait: 300 });
    check(await b.eval("document.querySelector('.mk-play').classList.contains('mk-hint')"), 'two confusing taps light the hint (Play glows)');
    await b.drag('.mk-pal[data-pal="wait"]', '.mk-strip .mk-card[data-kind="jump"]', { steps: 14, wait: 600 });
    const dragged = JSON.parse(await strip());
    check(dragged.length === 5 && dragged.includes('wait') && !(await b.eval("!!document.querySelector('.mk-hint')")), 'a palette card dragged onto the strip goes in (and the hint goes out)', JSON.stringify(dragged));
    await b.drag('.mk-strip .mk-card[data-kind="wait"]', await b.center('.mk-stage'), { steps: 14, wait: 600 });
    check(await strip() === '["jump","walk","say","R2[wave]"]', 'a strip card dragged off the strip is taken out', await strip());

    // the card sheet: together, then a 2nd scene on the beach
    await b.tap('.mk-strip .mk-card[data-kind="say"]', { wait: 400 });
    await b.tap('.mk-sheet .mk-togbtn', { wait: 300 });
    await b.tap('.mk-sheet .mk-donebtn', { wait: 400 });
    s = await saved();
    check(s[0].maker.scenes[0].cards[2].together === true && s[0].doc.stories[0].scenes[0].timeline[2].with === 'previous', 'the sheet turns on "together" (with: previous in the story)');
    await b.tap('.mk-film', { wait: 500 });
    await tapsOk(b);
    await b.tap('.mk-scene-add', { wait: 500 });
    await tapsOk(b);
    await b.tap('.mk-scene-tile[data-place="beach"]', { wait: 1200 });
    await tapsOk(b);
    s = await saved();
    check(await b.eval("document.querySelector('.mk-film-num').textContent") === '2' && s[0].maker.scenes.length === 2 && s[0].maker.scenes[1].background === 'beach' && await strip() === '["jump"]', 'a second scene: a new place, the same cast, its own strip');

    // Watch: the whole movie with its openers, the film number following the scene
    await b.tap('.mk-film', { wait: 500 });
    await tapsOk(b);
    await b.eval(SAID_SPY);
    await b.tap('.mk-watch', { wait: 200 });
    const watchOne = await b.waitFor("document.querySelector('.mk-editor').dataset.run === 'watch' && document.querySelector('.mk-film-num').textContent === '1'", { timeout: 6000 }).then(() => true, () => false);
    const watchTwo = await b.waitFor("document.querySelector('.mk-editor').dataset.run === 'watch' && document.querySelector('.mk-film-num').textContent === '2'", { timeout: 40000 }).then(() => true, () => false);
    const watched = await b.waitFor("document.querySelector('.mk-editor').dataset.run === 'idle'", { timeout: 40000 }).then(() => true, () => false);
    const openers = readJSON('data/maker/lines.json').openers || {};
    const openerTexts = Object.values(openers).flat().map((o) => (typeof o === 'string' ? o : o && o.text)).filter(Boolean);
    const watchSaid = await said(b);
    check(watchOne && watchTwo && watched && await caption() === 'Change the cards and play again!' && (!openerTexts.length || watchSaid.some((t) => openerTexts.includes(t))),
      'Watch plays the whole movie (scene 1, then scene 2, with the opener lines) to the end', `one=${watchOne} two=${watchTwo} end=${watched} said=${JSON.stringify(watchSaid).slice(0, 300)}`);
    await b.sleep(1500);
    await tapsOk(b);

    // a scene's trash: the first tap only asks, the second takes the scene out
    await b.tap('.mk-film', { wait: 500 });
    await tapsOk(b);
    await b.tap('.mk-scene-cell:nth-child(2) .mk-scene-del', { wait: 600 });
    s = await saved();
    check(s[0].maker.scenes.length === 2 && await b.eval("!!document.querySelector('.mk-scene-del.is-armed')"), 'one tap on a scene\'s trash only asks (the scene stays)');
    await b.tap('.mk-scene-cell:nth-child(2) .mk-scene-del', { wait: 700 });
    s = await saved();
    check(s[0].maker.scenes.length === 1 && await b.eval("document.querySelector('.mk-film-num').textContent") === '1', 'a second tap takes it out');
    await tapsOk(b);
    await b.tap('.mk-scenes .mk-close', { wait: 400 });

    // reload: it is all still there
    await b.eval("location.hash = '#/builder'");
    await b.sleep(600);
    await b.reload();
    await b.tap('.splash-play');
    await b.waitFor("!!document.querySelector('.mk-picker')", { timeout: 10000 });
    await tapsOk(b);
    check(await b.eval("document.querySelectorAll('.mk-movie').length") === 1, 'after a reload the movie is in my movies');
    await b.tap('.mk-movie');
    await b.waitFor("location.hash === '#/builder/1' && !!document.querySelector('.mk-editor')", { timeout: 8000 });
    await tapsOk(b);
    check(await strip() === '["jump","walk","say","R2[wave]"]', 'and opens with its cards', await strip());

    // delete: only behind the parent gate
    await b.tap('.topbar-back');
    await b.waitFor("!!document.querySelector('.mk-picker')", { timeout: 8000 });
    await tapsOk(b);
    await b.tap('.mk-del', { wait: 400 });
    check(await b.eval("!!document.querySelector('.gate')"), 'the trash button asks for a grown-up (parent gate)');
    await b.hold('.gate-hold', 3400);
    // the gate eats a click within 700 ms of the release (the lifting finger must not also tap
    // what is under it), so the delete tap comes well after that
    await b.sleep(1000);
    check(await b.eval("document.querySelector('.mk-picker').classList.contains('is-deleting')") && await caption() === 'Tap a movie to delete it.', 'after the gate: tap a movie to delete it');
    await b.tap('.mk-movie', { wait: 400 });
    await b.waitFor("document.querySelectorAll('.mk-movie').length === 0", { timeout: 3000 }).catch(() => {});
    s = await saved();
    check(s.length === 0 && await b.eval("document.querySelectorAll('.mk-movie').length") === 0, 'the movie is deleted', JSON.stringify(s).slice(0, 100));

    // full: 6 saved movies, New says to ask a grown-up and #/builder/new goes back
    await seedMovies(b, makerSeed({ count: 6 }));
    await go(b, '#/', 'home');
    await go(b, '#/builder', 'builder');
    check(await b.eval("document.querySelectorAll('.mk-movie').length") === 6, 'six saved movies show');
    await b.tap('.mk-new', { wait: 500 });
    check(await b.eval('location.hash') === '#/builder', 'with 6 movies New stays on my movies');
    const bad = [];
    for (const hsh of ['#/builder/new', '#/builder/7', '#/builder/0', '#/builder/abc', '#/builder/1/x', '#/builder/new/x']) {
      await b.eval(`location.hash = ${JSON.stringify(hsh)}`);
      await b.sleep(900);
      if (await b.eval('location.hash') !== '#/builder') bad.push(hsh);
    }
    check(bad.length === 0, 'bad routes (and New when full) redirect to my movies', bad.join(', '));
    await voiceCheck(b, 'story maker');
    checkErrors(b, 'story maker');
  } finally { await b.close(); }
}

// ---------------------------------------------------------------------------------------------
async function testMakerMore() {
  section('Story Maker: a long strip scrolls (a swipe never lifts a card), the repeat-limit line and hint, two copies of the app, one delete per gate, Back while the wizard finishes, no New without the say lines');
  const b = await launch({ width: 360, height: 640, touch: true });
  const saved = () => b.eval("import('./js/core/storage.js').then((m) => m.storage.get('builder.movies', []))");
  const editor = async (n = 1) => {
    await go(b, '#/', 'home');
    await go(b, `#/builder/${n}`, 'builder');
    await b.waitFor("!!document.querySelector('.mk-editor .mk-strip .mk-card')", { timeout: 8000 });
    await tapsOk(b);
  };
  try {
    await start(b);
    // 1. a full strip on small phones: an up / down swipe on a card scrolls the strip, the card stays
    await seedMovies(b, makerSeed({ big: true, count: 3 }));
    for (const [w, h] of [[360, 640], [640, 360]]) {
      await b.setViewport(w, h);
      await editor(1);
      const pt = await b.eval(`(() => { const s = document.querySelector('.mk-strip'); s.scrollTop = 0; const r = s.getBoundingClientRect();
        const over = s.scrollHeight > s.clientHeight + 1;
        const vis = [...s.querySelectorAll('.mk-card')].map((c) => c.getBoundingClientRect()).filter((c) => c.top >= r.top - 0.5 && c.bottom <= r.bottom + 0.5);
        const c = vis[vis.length - 1]; return c ? { x: c.left + c.width / 2, y: c.top + c.height / 2, over, n: s.querySelectorAll('.mk-card').length, vis: vis.length } : null; })()`);
      if (!pt || !pt.over) {
        check(!!pt && pt.vis === pt.n, `${w}x${h}: the full strip shows all ${pt && pt.n} cards`, JSON.stringify(pt));
        continue;
      }
      await b.drag(pt, { x: pt.x + 4, y: pt.y - 120 }, { steps: 12, wait: 500 });
      const after = await b.eval("(() => { const s = document.querySelector('.mk-strip'); return { n: s.querySelectorAll('.mk-card').length, top: s.scrollTop, drag: !!document.querySelector('.drag-ghost') }; })()");
      const sv = await saved();
      check(after.n === pt.n && after.top > 0 && !after.drag && mkModel.cardCount(sv[0].maker.scenes[0].cards) === mkModel.LIMITS.cards,
        `${w}x${h}: a swipe up on a strip card scrolls the strip (${pt.vis} of ${pt.n} cards in view) and never lifts or removes the card`, JSON.stringify(after));
      // the last card scrolls into view and is fully inside the strip
      const lastIn = await b.eval(`(() => { const s = document.querySelector('.mk-strip'); s.scrollTop = s.scrollHeight; const r = s.getBoundingClientRect();
        const cs = [...s.querySelectorAll('.mk-card')]; const c = cs[cs.length - 1].getBoundingClientRect(); return c.top >= r.top - 0.5 && c.bottom <= r.bottom + 0.5; })()`);
      check(lastIn, `${w}x${h}: scrolled to the end, the last card is fully in view`);
    }
    await b.setViewport(360, 640);

    // 2. the action limit (a repeat x3): its own line, the repeat shakes; the 2nd refusal lights the repeat
    await seedMovies(b, makerSeed({ count: 1, loop: true }));
    await editor(1);
    await b.eval(SAID_SPY);
    const n0 = await b.eval("document.querySelectorAll('.mk-strip .mk-card').length");
    await b.tap('.mk-pal[data-pal="jump"]', { wait: 500 });
    const said1 = await said(b);
    check(await b.eval("document.querySelectorAll('.mk-strip .mk-card').length") === n0 && said1.includes('Too many moves! Make the repeat smaller.') && !said1.includes('The strip is full!'),
      'a card over the 12-move limit (a repeat x3 in a half-empty strip) says to make the repeat smaller, not "full"', JSON.stringify(said1));
    await b.tap('.mk-pal[data-pal="jump"]', { wait: 500 });
    check(await b.eval("!!document.querySelector('.mk-block .mk-badge.mk-hint')") && (await said(b)).includes('Tap the glowing card to change it!'), 'the second refusal lights the repeat card and says to change it');

    // 3. two copies of the app: a movie the other copy saved is not lost when this editor saves
    await seedMovies(b, makerSeed({ count: 2 }));
    await editor(1);
    const other = makerSeed({ count: 3 })[2];
    await b.eval(`import('./js/core/storage.js').then((m) => { m.storage.set('builder.movies', [...m.storage.get('builder.movies', []), ${JSON.stringify(other)}]); return true; })`);
    await b.tap('.mk-pal[data-pal="wave"]', { wait: 800 });
    const both = await saved();
    check(both.length === 3 && both.some((r) => r.id === other.id) && both[0].maker.scenes[0].cards.some((c) => c.kind === 'wave'),
      'an edit saves this movie without dropping one another copy of the app saved meanwhile', JSON.stringify(both.map((r) => r.id)));

    // 4. one gate, one delete: delete mode ends after a movie is deleted
    await go(b, '#/builder', 'builder');
    await b.tap('.mk-del', { wait: 400 });
    await b.hold('.gate-hold', 3400);
    await b.sleep(1000);
    await b.tap('.mk-movie[data-slot="2"]', { wait: 600 });
    check(await b.eval("document.querySelectorAll('.mk-movie').length") === 2 && (await saved()).length === 2 && await b.eval("!document.querySelector('.mk-picker').classList.contains('is-deleting')"),
      'after a grown-up deletes one movie, delete mode ends (the next tap opens a movie, it does not delete it)');
    await b.tap('.mk-movie[data-slot="1"]', { wait: 300 });
    await b.waitFor("location.hash === '#/builder/1'", { timeout: 6000 }).catch(() => {});
    check(await b.eval('location.hash') === '#/builder/1' && (await saved()).length === 2, 'and a tap on a movie opens it');

    // 5. the wizard: Back while the last pick finishes -> stays in the wizard, nothing saved
    await go(b, '#/', 'home');
    await go(b, '#/builder/new', 'builder');
    const wizStep = async (kind) => { await b.waitFor(`document.querySelector('.mk-wiz-grid') && document.querySelector('.mk-wiz-grid').dataset.kind === ${JSON.stringify(kind)}`, { timeout: 6000 }); await tapsOk(b); await b.sleep(150); };
    await wizStep('place');
    await b.tap('.mk-wiz-tile[data-id="meadow"]');
    for (const a of ['cat', 'dog', 'bunny']) {
      await wizStep('animal');
      await b.tap(`.mk-wiz-tile[data-id="${a}"]`);
      await wizStep('wear');
      if (a !== 'bunny') await b.tap('.mk-wiz-tile[data-id="none"]');
    }
    await b.tap('.mk-wiz-tile[data-id="crown"]', { wait: 850 }); // the 3rd animal's last pick: the wizard finishes ~0.6 s + the line later
    await b.tap('.topbar-back', { wait: 2600 });
    check(await b.eval("location.hash") === '#/builder/new' && await b.eval("document.querySelector('.mk-wiz-grid') && document.querySelector('.mk-wiz-grid').dataset.kind") === 'animal' && (await saved()).length === 2,
      'Back while the wizard finishes: it stays in the wizard (pick animal 3) and no movie is made', `${await b.eval('location.hash')} ${(await saved()).length}`);

    // 6. the say lines did not load: no New movie (it could not be saved), the saved ones still open
    await b.eval("location.hash = '#/'");
    await b.sleep(400);
    await b.reload();
    await b.eval(`(() => { const f = window.fetch; window.fetch = function (input, init) { const u = String(input && input.url || input);
      return /maker\\/lines\\.json/.test(u) ? Promise.reject(new TypeError('Failed to fetch')) : f.call(this, input, init); }; return true; })()`);
    await b.tap('.splash-play');
    await b.waitFor("document.body.dataset.screen === 'home'", { timeout: 8000 });
    await tapsOk(b);
    await go(b, '#/builder', 'builder');
    await b.tap('.mk-new', { wait: 600 });
    check(await b.eval('location.hash') === '#/builder' && await b.eval("document.querySelector('.mk-new').dataset.full") === '1', 'without the say lines, New stays on my movies');
    await b.eval("location.hash = '#/builder/new'");
    await b.sleep(900);
    check(await b.eval('location.hash') === '#/builder' && (await saved()).length === 2, 'and #/builder/new goes back to my movies; nothing is saved');
    b.errors.splice(0, b.errors.length, ...b.errors.filter((e) => !/lines\.json|Failed to fetch|no say lines/.test(e)));
    await voiceCheck(b, 'story maker more', { expectClips: false });
    checkErrors(b, 'story maker more');
  } finally { await b.close(); }
}

// ---------------------------------------------------------------------------------------------
const musicSongs = (b) => b.eval("import('./js/core/storage.js').then((m) => m.storage.get('music.songs', []))");
/** n saved Loop Band songs (all four layers on, so every dot and pad has something to show). */
const seedSongs = (b, n) => b.eval(`import('./js/modules/music/model.js').then(async (M) => {
  const band = M.prepareBand(await fetch('data/music/band.json').then((r) => r.json())).band;
  const songs = Array.from({ length: ${n} }, (_, i) => { const s = M.newSong(band, { now: 1000 + i, rnd: () => (i * 0.17) % 1 });
    for (const id of M.LAYER_IDS) s.layers[id].on = true; return s; });
  const st = await import('./js/core/storage.js'); st.storage.set('music.songs', songs); return songs.length; })`);

async function testMusic() {
  section('Loop Band: home tile, a new song, layers on and off, Play / Stop with the beat light, speed, the step pads, dice, saving, delete behind the gate, full list, bad routes');
  const b = await launch({ width: 390, height: 844, touch: true });
  const caption = () => b.eval("document.querySelector('.topbar-caption').textContent");
  const on = () => b.eval("[...document.querySelectorAll('.lb-inst')].filter((t) => t.dataset.on === '1').map((t) => t.dataset.id).join()");
  try {
    await start(b);
    await b.tap('.tile[data-id="music"]');
    await b.waitFor("!!document.querySelector('.lb-picker')", { timeout: 10000 });
    await tapsOk(b);
    check(await b.eval("document.querySelectorAll('.lb-new').length === 1 && document.querySelectorAll('.lb-song').length === 0"), 'the Loop Band tile opens my songs: a New song tile, nothing saved yet');
    check(await caption() === 'Make a new song, or pick one of yours!', 'my songs speaks its instruction');

    await b.tap('.lb-new');
    await b.waitFor("location.hash === '#/music/1' && !!document.querySelector('.lb-band')", { timeout: 8000 });
    await tapsOk(b);
    let songs = await musicSongs(b);
    check(songs.length === 1 && await on() === 'drum', 'New song saves a song and opens the band: only the drum is on', JSON.stringify(songs).slice(0, 200));
    check(await caption() === 'Tap a sound to turn it on. Then press play!', 'the band speaks its instruction');

    // nothing on: Play asks for a sound, the second time the drum glows
    await b.tap('.lb-inst[data-id="drum"] .lb-toggle', { wait: 300 });
    check(await on() === '', 'a tap turns an instrument off');
    await b.tap('.lb-play', { wait: 300 });
    await b.tap('.lb-play', { wait: 300 });
    check(await b.eval("!document.querySelector('.lb-play').classList.contains('is-playing') && document.querySelector('.lb-inst[data-id=\"drum\"]').classList.contains('is-hint')"), 'Play with nothing on does not start; the second time the drum glows');
    await b.tap('.lb-inst[data-id="drum"] .lb-toggle', { wait: 300 });
    await b.tap('.lb-inst[data-id="bells"] .lb-toggle', { wait: 300 });
    check(await on() === 'drum,bells' && !(await b.eval("document.querySelector('.lb-inst[data-id=\"drum\"]').classList.contains('is-hint')")), 'tapping turns instruments on (the glow goes)');

    // play: the beat light runs round the 8 steps
    await b.tap('.lb-play', { wait: 200 });
    const seen = new Set();
    for (let k = 0; k < 14; k++) {
      const st = await b.eval("(() => { const d = document.querySelector('.lb-inst[data-id=\"drum\"] .lb-dot.is-now'); return d ? d.dataset.step : null; })()");
      if (st != null) seen.add(st);
      await b.sleep(150);
    }
    check(await b.eval("document.querySelector('.lb-play').classList.contains('is-playing')") && seen.size >= 5, 'Play loops the song: the beat light moves along the steps', [...seen].join());
    // the speed button cycles and is saved
    await b.tap('.lb-tempo', { wait: 500 });
    check(await b.eval("document.querySelector('.lb-tempo').dataset.tempo") === 'fast' && await caption() === 'Tap a sound to turn it on. Then press play!', 'the speed button goes faster (the instruction stays)');

    // the step pads: a note goes higher with each tap, the music keeps playing
    await b.tap('.lb-inst[data-id="bells"] .lb-edit', { wait: 400 });
    await tapsOk(b);
    check(await b.eval("!document.querySelector('.lb-editor').hidden && document.querySelector('.lb-band').hidden && document.querySelectorAll('.lb-pad').length === 8"), 'the pattern button opens 8 step pads');
    check(await caption() === 'Tap a square. Tap again to go higher!', 'the bell pads explain going higher');
    const before = await b.eval("document.querySelector('.lb-pad[data-step=\"7\"]').dataset.v");
    await b.tap('.lb-pad[data-step="7"]', { wait: 150 });
    const after = await b.eval("document.querySelector('.lb-pad[data-step=\"7\"]').dataset.v");
    check(Number(after) === (Number(before) + 1) % 6, 'a tap on a pad makes that note one higher (after the top: a rest)', `${before} -> ${after}`);
    check(await b.eval("document.querySelector('.lb-play').classList.contains('is-playing')") && await b.eval("document.querySelectorAll('.lb-pad.is-now').length") <= 1, 'the music keeps playing while the pads are open');
    await b.tap('.lb-ed-clear', { wait: 200 });
    check(await b.eval("[...document.querySelectorAll('.lb-pad')].every((p) => p.dataset.v === '0')"), 'the trash clears the pattern');
    await b.tap('.lb-ed-dice', { wait: 300 });
    check(await b.eval("[...document.querySelectorAll('.lb-pad')].some((p) => p.dataset.v !== '0')"), 'the dice gives a new ready-made pattern');
    await b.tap('.lb-ed-done', { wait: 300 });
    check(await b.eval("document.querySelector('.lb-editor').hidden && !document.querySelector('.lb-band').hidden"), 'the green check goes back to the band');
    await tapsOk(b);
    await b.tap('.lb-play', { wait: 400 });
    check(!(await b.eval("document.querySelector('.lb-play').classList.contains('is-playing')")) && await b.eval("document.querySelectorAll('.lb-dot.is-now').length") === 0, 'Stop stops the loop and the beat light');

    // saved (300 ms later), and back after a reload
    await b.sleep(500);
    songs = await musicSongs(b);
    const padSteps = songs[0] && songs[0].layers.bells.steps.join();
    check(songs.length === 1 && songs[0].tempo === 'fast' && songs[0].layers.drum.on && songs[0].layers.bells.on && !songs[0].layers.clap.on, 'every change is saved', JSON.stringify(songs[0] || null).slice(0, 240));
    await b.reload();
    await b.tap('.splash-play');
    await b.waitFor("location.hash === '#/music/1' && !!document.querySelector('.lb-band')", { timeout: 10000 });
    await tapsOk(b);
    check(await on() === 'drum,bells' && await b.eval("[...document.querySelectorAll('.lb-inst[data-id=\"bells\"] .lb-dot')].map((d) => d.dataset.v).join()") === padSteps, 'after a reload the song is back');

    // delete: only behind the parent gate
    await b.tap('.topbar-back');
    await b.waitFor("!!document.querySelector('.lb-picker')", { timeout: 8000 });
    await tapsOk(b);
    check(await b.eval("document.querySelectorAll('.lb-song svg circle').length") === 32, 'my songs shows the song as a dot picture');
    await b.tap('.lb-del', { wait: 400 });
    check(await b.eval("!!document.querySelector('.gate')"), 'the trash button asks for a grown-up (parent gate)');
    await b.hold('.gate-hold', 3400);
    await b.sleep(1000);
    check(await b.eval("document.querySelector('.lb-picker').classList.contains('is-deleting')") && await caption() === 'Tap a song to throw it away.', 'after the gate: tap a song to throw it away');
    await b.tap('.lb-song', { wait: 500 });
    check((await musicSongs(b)).length === 0 && await b.eval("document.querySelectorAll('.lb-song').length") === 0, 'the song is deleted');

    // full: 6 songs, New says to ask a grown-up; bad routes go back to my songs
    await seedSongs(b, 6);
    await go(b, '#/', 'home');
    await go(b, '#/music', 'music');
    check(await b.eval("document.querySelectorAll('.lb-song').length") === 6, 'six saved songs show');
    await b.tap('.lb-new', { wait: 500 });
    check(await b.eval('location.hash') === '#/music' && (await musicSongs(b)).length === 6, 'with 6 songs New stays on my songs');
    const bad = [];
    for (const hsh of ['#/music/7', '#/music/0', '#/music/abc', '#/music/1/x', '#/music/new']) {
      await b.eval(`location.hash = ${JSON.stringify(hsh)}`);
      await b.sleep(900);
      if (await b.eval('location.hash') !== '#/music') bad.push(hsh);
    }
    check(bad.length === 0, 'bad routes redirect to my songs', bad.join(', '));
    // a broken save never crashes: it is repaired
    await b.eval("import('./js/core/storage.js').then((m) => { m.storage.set('music.songs', [{ id: 'bad id', tempo: 'warp', layers: { drum: { on: true, steps: [1, 9] } } }, 'junk']); return true; })");
    await go(b, '#/', 'home');
    await go(b, '#/music/1', 'music');
    songs = await musicSongs(b);
    check(songs.length === 1 && /^s-/.test(songs[0].id) && songs[0].tempo === 'medium' && songs[0].layers.drum.steps.join() === '1,0,0,0,0,0,0,0' && await on() === 'drum', 'a broken save is repaired and opens', JSON.stringify(songs).slice(0, 200));
    await voiceCheck(b, 'loop band');
    checkErrors(b, 'loop band');
  } finally { await b.close(); }
}

// ---------------------------------------------------------------------------------------------
async function testPlayers() {
  section('Players: one player as before; with two, "Who is playing?" at the start, the face on home switches, progress is kept apart, settings shared; the Players and Backup sections');
  const b = await launch({ width: 390, height: 844, touch: true });
  const ST = "import('./js/core/storage.js').then((m) => m.storage)";
  try {
    await start(b);
    check(await b.eval("document.body.dataset.screen") === 'home' && !(await b.eval("!!document.querySelector('.pl-me')")), 'one player: Start goes straight home, no player button');
    await b.eval(`${ST}.then((s) => { s.set('robot.done.r01', true); s.set('settings.rate', 'slow'); s.players.add('dinosaur'); return true; })`);
    await b.reload();
    await b.tap('.splash-play');
    await b.waitFor("document.body.dataset.screen === 'players'", { timeout: 8000 });
    await tapsOk(b);
    check(await b.eval("document.querySelectorAll('.pl-pick').length") === 2 && await b.eval("document.querySelector('.topbar-caption').textContent") === 'Who is playing? Tap your animal.', 'two players: Start asks "Who is playing?" with two faces');
    await b.waitFor("document.querySelectorAll('.pl-pick svg').length === 2", { timeout: 8000 }).catch(() => {});
    check(await b.eval("document.querySelectorAll('.pl-pick svg').length") === 2, 'each player is an animal face');
    await b.tap('.pl-pick[data-id="p2"]');
    await b.waitFor("document.body.dataset.screen === 'home'", { timeout: 8000 });
    await tapsOk(b);
    const p2 = await b.eval(`${ST}.then((s) => ({ cur: s.players.current().id, done: s.get('robot.done', null), rate: s.get('settings.rate') }))`);
    check(p2.cur === 'p2' && p2.done === null && p2.rate === 'slow', 'the dinosaur plays: their own (empty) progress, the shared settings', JSON.stringify(p2));
    check(await b.eval("!!document.querySelector('.pl-me[aria-label*=\"Dinosaur\"]')"), 'home shows the player’s face');
    await go(b, '#/robot', 'robot');
    await b.tap('.topbar-back');
    await b.waitFor("document.body.dataset.screen === 'home'");
    await tapsOk(b);
    await b.tap('.pl-me');
    await b.waitFor("document.body.dataset.screen === 'players'");
    await tapsOk(b);
    check(await b.eval("document.querySelector('.pl-pick.is-current').dataset.id") === 'p2', 'the face switches player: the one playing now is marked');
    await b.tap('.pl-pick[data-id="p1"]');
    await b.waitFor("document.body.dataset.screen === 'home'");
    await tapsOk(b);
    check(await b.eval(`${ST}.then((s) => s.get('robot.done.r01', false))`) === true, 'back to the cat: their progress is still there');
    // settings: the Players and Backup sections
    await b.tap('.btn-gear');
    await b.hold('.gate-hold', 3400);
    await b.sleep(500);
    check(await b.eval("document.querySelectorAll('.pl-row').length") === 2 && await b.eval("!!document.querySelector('.pl-add') && !!document.querySelector('.pl-save') && !!document.querySelector('.pl-restore')"), 'grown-up settings list the players, Add player, Save a backup and Restore');
    await b.eval("window.confirm = () => true; true");
    await b.tap('.pl-row[data-id="p2"] .pl-remove', { wait: 300 });
    check(await b.eval("document.querySelectorAll('.pl-row').length") === 1 && await b.eval(`${ST}.then((s) => s.players.list().length)`) === 1 && !(await b.eval("localStorage.getItem('littleloops:v1:p2')")), 'Remove deletes that player and their progress');
    await b.eval("location.hash = '#/players'");
    await b.sleep(700);
    check(await b.eval("document.body.dataset.screen") === 'home', 'with one player #/players goes home');
    await voiceCheck(b, 'players');
    checkErrors(b, 'players');
  } finally { await b.close(); }
}

// ---------------------------------------------------------------------------------------------
const t0 = Date.now();
console.log('Little Loops smoke test');
const ALL = [testVoiceStatic, testCore, testHome, testRobot, testColoring, testMachine, testGames, testGameCards, testChess, testChessCards, testPuzzles, testPuzzleKinds, testSchool, testStory, testMaker, testMakerMore, testMusic, testPlayers, testRobustness, testVoiceEngine, ...(QUICK ? [] : [testLayouts, testOffline])];
for (const t of ONLY != null ? ALL.filter((x) => x.name.toLowerCase().includes(ONLY.toLowerCase())) : ALL) {
  try { await t(); } catch (err) { fail(`${t.name} crashed: ${err.message}`); }
}
console.log(`\n${failures ? 'FAILED' : 'PASSED'}: ${passes} passed, ${failures} failed (${Math.round((Date.now() - t0) / 1000)} s)`);
process.exit(failures ? 1 : 0);
