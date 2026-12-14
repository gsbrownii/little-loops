// Story Maker editor (#/builder/<slot>): the stage on top (or left), the scene's ONE strip of cards,
// the card palette with Step and Play. Built on the pure model (model.js), the converter
// (convert.js) and the Story Movie engine as-is (timeline.js createRunner, stage.js createStage).
//
//   - Tap a palette card: it goes to the end of the strip (inside a trailing repeat with room, like
//     Robot Puzzles). Drag it to put it anywhere (into a repeat too). Drag a strip card to move it,
//     or off the strip to remove it. When the strip scrolls (a long strip on a small screen), an up /
//     down swipe on a card scrolls it instead (drag.js scroller); a sideways move drags.
//   - Who does it: the animal picked on the stage (tap an animal; a yellow ring marks it), shown as
//     a little face on the card. A tap on a strip card opens its sheet: who (the cast's faces), where
//     to walk, what to say, repeat two / three times, "together" (with the card before it), remove.
//   - Walk: after adding one, tap the stage where it should walk (a flag shows the spot).
//   - Say: a menu of the recorded lines (data/maker/lines.json), each with a picture; no typing. A tap
//     picks and says a line and the menu stays open (listen to more); the green check closes it.
//   - A tap on a strip card says what it does (its recorded line) and opens its sheet.
//   - Play runs the scene's cards (no narrator line), lighting up the running card (the runner's step
//     src -> convert.js cardsForBeat); Play turns into Stop while it runs. Step plays one card at a time.
//     Any edit stops the run, so the child can fix a card and play again.
//   - The film button (top bar) opens the scenes: up to 3 places with the same cast, a + to add a
//     place, and Watch to play the whole movie with its narrator lines. A scene's trash (under its
//     picture) takes it out only on a second tap within 3 s (the first tap wobbles it and says so).
//   - Saves itself (ctx.store `movies`, save.js) a moment after every change and when leaving.
//   - No failure screens: an empty strip, a full strip or a confusing tap gets a kind line; after 2
//     confusing taps a hint (the card to tap glows).
import { h, icon, flash, fromMarkup, prefersReducedMotion } from '../../core/dom.js';
import { draggable } from '../../core/drag.js';
import { speech } from '../../core/speech.js';
import { releaseTaps } from '../../core/tapguard.js';
import { sayOf } from '../coloring/parts.js';
import { armRig } from '../coloring/scene.js';
import { createRunner } from '../story/timeline.js';
import { createStage } from '../story/stage.js';
import { initialPoses } from '../story/motion.js';
import { storyThumb } from '../story/cast.js';
import {
  LIMITS, STAGE, WHO_KINDS, REPEAT_TIMES,
  makeCard, addCard, moveCard, removeCard, updateCard, cardAt, isRepeat, startSpot, addScene, removeScene,
} from './model.js';
import { previewProgram, cardsForBeat, toStory } from './convert.js';
import { writeMovies, readMovies, mergeMovie } from './save.js';
import {
  SAY, CARD_SAY, CARD_LABEL, CARD_COLORS, LINE_ICONS, cardGlyph, castThumb, placeThumb,
  TOGETHER_SVG, SPOT_SVG, FILM_SVG, PLUS_SVG, STEP_SVG, byId,
} from './ui.js';

const PALETTE = ['walk', 'jump', 'wave', 'say', 'wait', 'repeat'];
const SAVE_MS = 300; // autosave after the last change
const MENU_CLOSE_MS = 650; // a second tap on the picked say line: the menu closes after this
const TAP_GUARD_MS = 350; // a card that slid into a removed card's place ignores a second tap
const HINT_AFTER = 2; // confusing taps before the hint
const SCENE_DEL_MS = 3000; // a scene's trash: the second tap must come within this

export function mountEditor(root, ctx, env, slot) {
  const { art, cat } = env;
  const movies = env.movies;
  const movie = movies[slot];
  const reduced = prefersReducedMotion();
  const lineList = [...cat.lines.values()];
  const timers = new Set();
  const cleanups = [];
  let alive = true;
  let si = 0; // the scene being edited
  let actor = movie.cast[0].id; // who new cards are for
  let runner = null;
  let runMap = null;
  let runScenes = []; // the movie scene each played scene is (toStory leaves out a scene with an unknown place)
  let runMode = null; // 'play' | 'step' | 'watch' while a runner is live
  let stageState = 'none'; // 'idle' = drawn at the start spots
  let sheetUid = null; // the card whose sheet is open
  let spotUid = null; // the walk card waiting for a spot on the stage
  let menuUid = null; // the say card whose menu is open
  let confused = 0;
  let saveTimer = 0;
  let dirty = false;
  let stripOffs = [];
  let dragging = null;
  let marks = [];
  let lastTap = { uid: null, t: -1e9 };
  let played = false;

  const after = (ms, fn) => {
    const t = setTimeout(() => { timers.delete(t); if (alive && ctx.isActive()) fn(); }, ms);
    timers.add(t);
    return t;
  };
  const scene = () => movie.scenes[si];
  const castOf = (who) => movie.cast.find((c) => c.id === who) || null;
  const animalOf = (who) => byId(art.parts.animals, castOf(who)?.animal);

  // faces for the card badges, drawn once per cast member
  const faces = new Map();
  const faceMarkup = (who) => {
    const c = castOf(who);
    if (!c) return '';
    const key = `${c.animal}|${c.accessory || ''}`;
    if (!faces.has(key)) faces.set(key, castThumb(art, c.animal, c.accessory, { frame: 'face' }));
    return faces.get(key);
  };

  // ---- top bar -----------------------------------------------------------------------------------
  ctx.chrome.setBack({ icon: 'back', to: '#/builder', label: 'My movies' });
  const filmBtn = h('button', { class: 'btn-round mk-film', type: 'button', 'aria-label': 'Scenes and the whole movie' }, // not spoken
    fromMarkup(FILM_SVG), h('span', { class: 'mk-film-num', 'aria-hidden': 'true' }, '1'));
  ctx.chrome.setActions([filmBtn]);

  // ---- layout ----------------------------------------------------------------------------------------
  const stageEl = h('div', { class: 'mk-stage' });
  const ring = h('div', { class: 'mk-ring', hidden: true, 'aria-hidden': 'true' });
  const flag = h('div', { class: 'mk-flag', hidden: true, 'aria-hidden': 'true', html: SPOT_SVG });
  const marksLayer = h('div', { class: 'mk-marks', 'aria-hidden': 'true' }, ring, flag);
  stageEl.append(marksLayer);
  const stripEl = h('div', { class: 'mk-strip', 'aria-label': 'Movie strip' }); // not spoken
  const paletteEls = PALETTE.map((kind) => {
    const el = cardButton({ kind, uid: null }, 'mk-pal');
    el.dataset.pal = kind;
    return el;
  });
  const stepBtn = h('button', { class: 'mk-run mk-step', type: 'button', 'aria-label': 'Play one card' }, fromMarkup(STEP_SVG)); // not spoken
  const playBtn = h('button', { class: 'mk-run mk-play', type: 'button', 'aria-label': 'Play' }, icon('play')); // not spoken
  const dock = h('div', { class: 'mk-dock' }, ...paletteEls, stepBtn, playBtn);
  const sheet = h('div', { class: 'mk-sheet', hidden: true, role: 'group', 'aria-label': 'Change this card' }); // not spoken
  const dockBox = h('div', { class: 'mk-dock-box' }, dock, sheet);
  const panel = h('div', { class: 'mk-panel' }, stripEl, dockBox);
  const editor = h('div', { class: 'mk-editor' }, h('div', { class: 'mk-stage-box' }, stageEl), panel);
  const fx = h('div', { class: 'mk-fx', 'aria-hidden': 'true' });
  root.append(editor, fx);

  const stage = createStage(stageEl, { art, painting: null, reducedMotion: reduced });
  cleanups.push(() => stage.destroy());

  // ---- cards -----------------------------------------------------------------------------------------
  /** A card button. card = a model card (strip) or { kind } (palette: who = the picked animal). */
  function cardButton(card, extra) {
    const kind = card.kind;
    const line = kind === 'say' ? cat.lines.get(card.line) : null;
    const el = h('button', {
      class: `mk-card ${extra}`.trim(), type: 'button',
      dataset: { kind },
      'aria-label': CARD_LABEL[kind] || kind,
      style: { '--mk-c': CARD_COLORS[kind] || '#FFFFFF' },
    });
    el.append(fromMarkup(cardGlyph(kind, { lineIcon: line ? line.icon : null })));
    if (kind === 'repeat') {
      el.append(h('span', { class: 'mk-times', 'aria-hidden': 'true' }, `\u00D7${card.times || 2}`));
      el.append(h('span', { class: 'mk-count', 'aria-hidden': 'true' }));
    }
    if (WHO_KINDS.includes(kind)) {
      const who = card.uid ? card.who : actor;
      el.append(h('span', { class: 'mk-face', 'aria-hidden': 'true', html: faceMarkup(who) }));
    }
    if (card.together) el.append(h('span', { class: 'mk-together', 'aria-hidden': 'true', html: TOGETHER_SVG }));
    return el;
  }

  function refreshPalette() {
    for (const el of paletteEls) {
      const face = el.querySelector('.mk-face');
      if (face) face.innerHTML = faceMarkup(actor);
    }
  }

  // ---- the strip ----------------------------------------------------------------------------------------
  const elForUid = (uid) => stripEl.querySelector(`.mk-card[data-uid="${uid}"]`);
  const blockElFor = (uid) => stripEl.querySelector(`.mk-block[data-uid="${uid}"]`);

  function renderStrip() {
    if (!alive) return;
    stripOffs.forEach((off) => off());
    stripOffs = [];
    const cards = scene().cards;
    const noted = new Set(toStory(movie, cat).notes.filter((n) => n.scene === si).map((n) => n.uid));
    const kids = cards.map((c, i) => {
      if (isRepeat(c)) {
        const badge = cardButton(c, 'mk-badge');
        badge.dataset.uid = c.uid;
        bindDrag(badge, { uid: c.uid, repeat: true }, (ev) => tapStripCard(c.uid, ev));
        const inner = c.body.map((b, j) => {
          const el = cardButton(b, 'mk-inner');
          Object.assign(el.dataset, { uid: b.uid, block: c.uid, inner: String(j) });
          if (noted.has(b.uid)) el.classList.add('has-note');
          bindDrag(el, { uid: b.uid }, (ev) => tapStripCard(b.uid, ev));
          return el;
        });
        if (c.body.length < LIMITS.repeatBody) {
          inner.push(h('div', { class: 'mk-slot mk-inner-slot', dataset: { block: c.uid, inner: String(c.body.length) } }));
        }
        return h('div', { class: 'mk-block', dataset: { uid: c.uid, top: String(i), times: String(c.times) } },
          badge, h('div', { class: 'mk-block-body' }, inner));
      }
      const el = cardButton(c, 'mk-top');
      Object.assign(el.dataset, { uid: c.uid, top: String(i) });
      if (noted.has(c.uid)) el.classList.add('has-note');
      bindDrag(el, { uid: c.uid }, (ev) => tapStripCard(c.uid, ev));
      return el;
    });
    if (!cards.length) kids.push(h('div', { class: 'mk-slot mk-empty' }));
    stripEl.replaceChildren(...kids);
    stripEl.classList.toggle('is-empty', !cards.length);
    stripEl.dataset.count = String(cards.length);
    markSelected();
  }

  function markSelected() {
    stripEl.querySelectorAll('.is-selected').forEach((el) => el.classList.remove('is-selected'));
    const uid = sheetUid || spotUid || menuUid;
    if (!uid) return;
    const el = elForUid(uid);
    if (el) el.classList.add('is-selected');
  }

  // ---- drag and drop (Robot Puzzles' rules: repeats never nest) ---------------------------------
  function bindDrag(el, src, onTap) {
    const off = draggable(el, {
      // a strip card in a strip that scrolls: an up / down swipe scrolls the strip (never lifts the card)
      scroller: src.uid != null ? () => stripEl : null,
      onTap: (ev) => onTap(ev),
      onStart: () => {
        dragging = src;
        ctx.sound.play('pick');
        if (src.repeat) el.closest('.mk-block')?.classList.add('is-lifted');
      },
      onMove: ({ x, y, over }) => showTarget(targetAt(over, x, y, src)),
      onDrop: ({ x, y, over }) => {
        const t = targetAt(over, x, y, src);
        endDrag();
        dropped(src, t, x, y, el);
      },
      onCancel: () => { endDrag(); renderStrip(); },
    });
    if (el.classList.contains('mk-pal')) cleanups.push(off);
    else stripOffs.push(off);
  }

  function endDrag() {
    marks.forEach(([el, cls]) => el.classList.remove(cls));
    marks = [];
    dragging = null;
  }
  function mark(el, cls) {
    if (!el) return;
    el.classList.add(cls);
    marks.push([el, cls]);
  }

  function targetAt(over, x, y, src) {
    const r = stripEl.getBoundingClientRect();
    const m = 16; // forgiving edge for little fingers
    if (!over || !stripEl.contains(over)) {
      if (x < r.left - m || x > r.right + m || y < r.top - m || y > r.bottom + m) return { type: 'out' };
      return { type: 'top', index: scene().cards.length };
    }
    const repeat = src.kind === 'repeat' || !!src.repeat;
    const innerEl = over.closest('[data-inner]');
    if (innerEl && !repeat) return { type: 'inner', blockUid: innerEl.dataset.block, index: Number(innerEl.dataset.inner), el: innerEl };
    const blockEl = over.closest('.mk-block');
    if (blockEl) {
      const i = Number(blockEl.dataset.top);
      const badge = over.closest('.mk-badge');
      if (!repeat && badge) {
        const br = badge.getBoundingClientRect();
        if (x < br.left + br.width / 2) return { type: 'top', index: i }; // the badge's left half: before the repeat
      }
      const blk = scene().cards[i];
      if (!repeat && isRepeat(blk) && blk.body.length < LIMITS.repeatBody) {
        return { type: 'inner', blockUid: blk.uid, index: blk.body.length, el: blockEl.querySelector(`[data-inner="${blk.body.length}"]`) };
      }
      const br = blockEl.getBoundingClientRect();
      return { type: 'top', index: i + (x > br.left + br.width / 2 ? 1 : 0) };
    }
    const topEl = over.closest('[data-top]');
    if (topEl) {
      const tr = topEl.getBoundingClientRect();
      return { type: 'top', index: Number(topEl.dataset.top) + (x > tr.left + tr.width / 2 ? 1 : 0) };
    }
    return { type: 'top', index: scene().cards.length };
  }

  function showTarget(t) {
    endMarksOnly();
    if (!dragging) return;
    if (t.type === 'out') return;
    if (t.type === 'inner') { mark(t.el, 'mk-drop-here'); return; }
    const tops = [...stripEl.children].filter((el) => el.dataset.top != null);
    if (t.index < tops.length) mark(tops[t.index], 'mk-drop-before');
    else if (tops.length) mark(tops[tops.length - 1], 'mk-drop-after');
    else mark(stripEl.querySelector('.mk-empty'), 'mk-drop-here');
  }
  function endMarksOnly() {
    marks.forEach(([el, cls]) => el.classList.remove(cls));
    marks = [];
  }

  function dropped(src, t, x, y, el) {
    if (src.uid == null) {
      // from the palette
      if (t.type === 'out') { ctx.sound.play('tap'); return; }
      added(addCard(movie, si, newCard(src.kind), t), el, { x, y });
      return;
    }
    halt();
    const res = moveCard(movie, si, src.uid, t);
    if (res.action === 'remove') {
      poof(el, { x, y });
      ctx.sound.play('remove');
      if (sheetUid === src.uid || spotUid === src.uid) closeSheet();
      changed();
      return;
    }
    if (res.action === 'full') { renderStrip(); rest(); stripFull(null, res.reason); return; }
    if (res.action === 'none') { renderStrip(); rest(); return; }
    ctx.sound.play('drop');
    changed();
    popIn(src.uid);
  }

  // ---- editing --------------------------------------------------------------------------------------------
  function newCard(kind) {
    const opts = { who: actor };
    if (kind === 'say') opts.line = lineList[0] ? lineList[0].id : null;
    return makeCard(kind, opts);
  }

  function tapPalette(kind, el) {
    added(addCard(movie, si, newCard(kind)), el, null);
  }

  /** After addCard: the strip, a sound, the card's line, and the walk / say pickers. */
  function added(res, el, pt) {
    if (res.action === 'full') { halt(); rest(); stripFull(el, res.reason); return; }
    if (res.action !== 'add') return;
    halt();
    confused = 0;
    clearHint();
    closeSheet();
    ctx.sound.play('drop');
    changed();
    popIn(res.item.uid);
    const card = res.item;
    if (card.kind === 'walk') startSpot_(card.uid);
    else if (card.kind === 'say') openMenu(card.uid);
    else if (card.kind === 'repeat') ctx.say(CARD_SAY[`repeat${card.times}`]); // voice: enumerated (CARD_SAY)
    else if (CARD_SAY[card.kind]) ctx.say(CARD_SAY[card.kind]); // voice: enumerated (CARD_SAY)
    if (!pt && el) flash(el, 'mk-tapped', 300);
  }

  /** Something in the movie changed: stop a run, redraw, save soon. */
  function changed({ redraw = false } = {}) {
    renderStrip();
    if (redraw || stageState !== 'idle') drawIdle();
    else placeMarks();
    scheduleSave();
  }

  function tapStripCard(uid) {
    // a fast double tap opens the sheet once (the second tap would close it again)
    const now = performance.now();
    if (lastTap.uid === uid && now - lastTap.t < TAP_GUARD_MS) return;
    lastTap = { uid, t: now };
    const card = cardAt(movie, si, uid);
    if (!card) return;
    halt();
    rest(); // back to the start spots, so the walk flag and the picked animal's ring show again
    clearHint();
    ctx.sound.play('select');
    if (sheetUid === uid) { closeSheet(); return; }
    openSheet(uid);
    // say what the card does (only recorded lines: the card's own line, or the walk prompt)
    if (card.kind === 'say') { const l = cat.lines.get(card.line); if (l) ctx.say(l.text); } // voice: enumerated (data/maker/lines.json)
    else if (card.kind === 'walk') ctx.instruct(SAY.walkSpot);
    else if (card.kind === 'repeat') ctx.say(CARD_SAY[`repeat${card.times}`]); // voice: enumerated (CARD_SAY)
    else if (CARD_SAY[card.kind]) ctx.say(CARD_SAY[card.kind]); // voice: enumerated (CARD_SAY)
  }

  /** After a run was stopped for an edit: draw the stage at rest again (the start spots). */
  function rest() {
    if (!runner && stageState !== 'idle') drawIdle();
  }

  /**
   * An edit that would break a limit. reason 'actions' (the repeats unroll to too many moves): the
   * repeat blocks shake and the line points at them; else the strip shakes. It counts as a confusing
   * tap: the second one lights a hint (the biggest repeat's badge, or the last card) and says how to
   * make room.
   */
  function stripFull(el, reason) {
    ctx.sound.play('locked');
    if (el && el.isConnected) flash(el, 'wobble', 520);
    const loops = reason === 'actions' ? scene().cards.filter(isRepeat).filter((c) => c.body.length) : [];
    const line = loops.length ? SAY.tooManyMoves : SAY.stripFull;
    if (loops.length) loops.forEach((c) => { const b = blockElFor(c.uid); if (b) flash(b, 'mk-shake', 520); });
    else flash(stripEl, 'mk-shake', 520);
    confused++;
    if (confused < HINT_AFTER) { ctx.say(line); return; }
    confused = 0;
    clearHint();
    let target = null;
    if (loops.length) {
      const big = loops.reduce((a, c) => (c.times * c.body.length > a.times * a.body.length ? c : a));
      target = blockElFor(big.uid)?.querySelector('.mk-badge');
    } else {
      const cards = scene().cards;
      const last = cards[cards.length - 1];
      target = last ? (isRepeat(last) ? blockElFor(last.uid)?.querySelector('.mk-badge') : elForUid(last.uid)) : null;
    }
    if (target) target.classList.add('mk-hint');
    ctx.say([line, loops.length ? SAY.loopSmaller : SAY.makeRoom]);
  }

  // ---- the card sheet -------------------------------------------------------------------------------
  function sheetButton(cls, label, content, onClick) {
    const b = h('button', { class: `mk-sbtn ${cls}`, type: 'button', 'aria-label': label }, content);
    b.addEventListener('click', () => { if (alive) onClick(b); });
    return b;
  }

  function openSheet(uid) {
    const card = cardAt(movie, si, uid);
    if (!card) { closeSheet(); return; }
    sheetUid = uid;
    spotUid = card.kind === 'walk' ? uid : null; // a tap on the stage moves this walk's spot
    const kids = [];
    if (WHO_KINDS.includes(card.kind) && movie.cast.length > 1) {
      for (const c of movie.cast) {
        const b = sheetButton('mk-who', 'Who does it', fromMarkup(`<span class="mk-who-face">${faceMarkup(c.id)}</span>`), () => { // not spoken
          const res = updateCard(movie, si, uid, { who: c.id });
          if (res.action !== 'update') return;
          ctx.sound.play('pick');
          ctx.say(sayOf(animalOf(c.id))); // voice: enumerated (coloring animal say)
          actor = c.id;
          refreshPalette();
          changed();
          openSheet(uid);
        });
        b.classList.toggle('is-on', card.who === c.id);
        b.setAttribute('aria-pressed', card.who === c.id ? 'true' : 'false');
        kids.push(b);
      }
    }
    if (card.kind === 'walk') {
      kids.push(sheetButton('mk-spotbtn', 'Pick a spot', fromMarkup(`<span class="mk-sglyph">${SPOT_SVG}</span>`), () => { // not spoken
        closeSheet();
        startSpot_(uid);
      }));
    }
    if (card.kind === 'say') {
      const line = cat.lines.get(card.line);
      kids.push(sheetButton('mk-linebtn', 'Pick a line', fromMarkup(cardGlyph('say', { lineIcon: line ? line.icon : null })), () => { // not spoken
        closeSheet();
        openMenu(uid);
      }));
    }
    if (card.kind === 'repeat') {
      for (const n of REPEAT_TIMES) {
        const b = sheetButton('mk-timesbtn', `Repeat ${n} times`, h('span', { class: 'mk-times-big' }, `\u00D7${n}`), () => { // not spoken
          const res = updateCard(movie, si, uid, { times: n });
          if (res.action === 'full') { stripFull(b, res.reason); return; }
          if (res.action !== 'update') return;
          ctx.sound.play('pick');
          ctx.say(CARD_SAY[`repeat${n}`]); // voice: enumerated (CARD_SAY)
          changed();
          openSheet(uid);
        });
        b.classList.toggle('is-on', card.times === n);
        kids.push(b);
      }
    } else {
      const b = sheetButton('mk-togbtn', 'Together with the card before', fromMarkup(`<span class="mk-sglyph">${TOGETHER_SVG}</span>`), () => { // not spoken
        const on = !card.together;
        const res = updateCard(movie, si, uid, { together: on });
        if (res.action !== 'update') return;
        ctx.sound.play(on ? 'pick' : 'tap');
        ctx.say(on ? SAY.together : SAY.apart);
        changed();
        openSheet(uid);
      });
      b.classList.toggle('is-on', !!card.together);
      b.setAttribute('aria-pressed', card.together ? 'true' : 'false');
      kids.push(b);
    }
    kids.push(sheetButton('mk-trashbtn', 'Take this card out', icon('trash'), () => { // not spoken
      const el = card.kind === 'repeat' ? blockElFor(uid) : elForUid(uid);
      const res = removeCard(movie, si, uid);
      if (res.action !== 'remove') return;
      poof(el);
      ctx.sound.play('remove');
      closeSheet();
      changed();
    }));
    kids.push(sheetButton('mk-donebtn', 'Done', icon('check'), () => { ctx.sound.play('tap'); closeSheet(); })); // not spoken
    sheet.replaceChildren(...kids);
    sheet.hidden = false;
    sheet.dataset.kind = card.kind;
    markSelected();
    placeMarks();
  }

  /** Close the card sheet (and the walk-spot wait). The caption goes back to the editor's line, unsaid. */
  function closeSheet() {
    const was = sheetUid || spotUid;
    sheetUid = null;
    spotUid = null;
    sheet.hidden = true;
    sheet.replaceChildren();
    stageEl.classList.remove('is-spot');
    markSelected();
    placeMarks();
    if (was) ctx.instruct(SAY.editor, { speak: false });
  }

  // ---- walk spots ------------------------------------------------------------------------------------
  function startSpot_(uid) {
    spotUid = uid;
    stageEl.classList.add('is-spot');
    markSelected();
    placeMarks();
    ctx.instruct(SAY.walkSpot);
  }

  /** Client point -> scene units (600 x 600). */
  function scenePoint(e) {
    const r = stageEl.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * 600, y: ((e.clientY - r.top) / r.height) * 600 };
  }

  function setSpot(e) {
    const uid = spotUid;
    const p = scenePoint(e);
    const res = updateCard(movie, si, uid, { x: p.x, y: p.y });
    if (res.action !== 'update') return;
    ctx.sound.play('drop');
    const keepSheet = sheetUid === uid;
    stageEl.classList.remove('is-spot');
    if (!keepSheet) spotUid = null;
    changed();
    flash(flag, 'mk-flag-pop', 420);
    if (!keepSheet) ctx.instruct(SAY.editor, { speak: false });
  }

  // ---- stage marks: the picked animal's ring, the walk flag ---------------------------------------
  function placeMarks() {
    const idle = stageState === 'idle' && !runner;
    const s = startSpot(movie, actor);
    const showRing = idle && movie.cast.length > 1 && !!s;
    ring.hidden = !showRing;
    if (showRing) {
      ring.style.left = `${(s.x / 600) * 100}%`;
      ring.style.top = `${(STAGE.y / 600) * 100}%`;
      ring.style.width = `${((250 * s.size) / 600) * 100}%`;
    }
    const w = spotUid ? cardAt(movie, si, spotUid) : null;
    const showFlag = idle && !!w && w.kind === 'walk' && Number.isFinite(w.x);
    flag.hidden = !showFlag;
    if (showFlag) {
      flag.style.left = `${(w.x / 600) * 100}%`;
      flag.style.top = `${(w.y / 600) * 100}%`;
    }
    filmBtn.querySelector('.mk-film-num').textContent = String(si + 1);
  }

  function pickActor(who) {
    if (!castOf(who)) return;
    ctx.sound.play('pick');
    stage.flash(who);
    ctx.say(sayOf(animalOf(who))); // voice: enumerated (coloring animal say)
    if (actor === who) return;
    actor = who;
    refreshPalette();
    placeMarks();
  }

  stageEl.addEventListener('click', (e) => {
    if (!alive) return;
    if (runner && runMode) {
      // a tap during the movie: the character hops and says its line; the movie goes on
      const who = stage.whoAt(e.target, { x: e.clientX, y: e.clientY });
      if (who && runner.poke(who, sayOf(animalOf(who)) || null)) ctx.sound.play('pick');
      return;
    }
    if (spotUid) {
      if (stageState !== 'idle') drawIdle();
      setSpot(e);
      return;
    }
    const who = stage.whoAt(e.target, { x: e.clientX, y: e.clientY });
    if (who) {
      if (stageState !== 'idle') drawIdle();
      pickActor(who);
      return;
    }
    confusedTap();
  });

  // ---- drawing the stage at rest ------------------------------------------------------------------------
  function drawIdle() {
    const { program } = previewProgram(movie, cat, { scene: si, narration: false });
    const sc = program.scenes[0];
    if (sc) stage.scene(si, sc, initialPoses(sc));
    stageState = 'idle';
    stageEl.append(marksLayer);
    placeMarks();
  }

  // ---- running -------------------------------------------------------------------------------------------
  const speaker = {
    say: (text) => ctx.instruct(text),
    stop: () => speech.stop(),
    aside: (text) => { if (!speech.speaking) ctx.say(text); },
    waitQuiet: () => (speech.speaking ? new Promise((resolve) => {
      const off = speech.onChange((on) => { if (!on) { off(); resolve(true); } });
    }) : null),
  };

  function clearActive() {
    stripEl.querySelectorAll('.is-active').forEach((el) => el.classList.remove('is-active'));
    stripEl.querySelectorAll('.mk-count.is-on').forEach((el) => { el.classList.remove('is-on'); el.textContent = ''; });
  }

  function lightBeat(beat) {
    clearActive();
    for (const c of cardsForBeat(runMap, beat)) {
      if (c.scene !== si) continue;
      const el = elForUid(c.uid);
      if (el) el.classList.add('is-active');
      if (c.repeatUid) {
        const blk = blockElFor(c.repeatUid);
        if (blk) {
          blk.classList.add('is-active');
          const n = blk.querySelector('.mk-badge .mk-count');
          if (n) { n.textContent = String(c.iteration); n.classList.add('is-on'); }
        }
      }
      if (el && typeof el.scrollIntoView === 'function' && stripEl.scrollHeight > stripEl.clientHeight + 1) {
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
  }

  function onEvent(e) {
    if (!alive || !ctx.isActive()) return;
    if (e.type === 'state') showRunState();
    else if (e.type === 'beat') lightBeat(e.beat);
    else if (e.type === 'scene' && runMode === 'watch') {
      const real = runScenes[e.index];
      if (real != null && real !== si) { si = real; renderStrip(); placeMarks(); }
    } else if (e.type === 'end') {
      const mode = runMode;
      runner = null;
      runMode = null;
      clearActive();
      showRunState();
      stageState = 'ran';
      if (e.complete) {
        ctx.sound.play('success');
        if (mode === 'watch') ctx.celebrate();
        ctx.instruct(SAY.again);
      } else ctx.instruct(SAY.editor, { speak: false });
    }
  }

  function startRun(mode) {
    halt();
    closeSheet();
    closeMenu();
    const whole = mode === 'watch';
    const built = previewProgram(movie, cat, whole ? { scene: null, narration: true } : { scene: si, narration: false });
    const actions = built.map[whole ? 0 : si] || [];
    if (!whole && !actions.length) {
      // nothing to play yet: not a mistake, just show where the cards go
      confusedTap({ line: SAY.empty });
      flash(stripEl, 'mk-shake', 520);
      flash(paletteEls[1], 'wobble', 520);
      return;
    }
    confused = 0;
    clearHint();
    played = true;
    playBtn.classList.remove('mk-nudge');
    runMap = built.map;
    // toStory drops scenes whose place is unknown: remember which movie scene each played scene is
    runScenes = movie.scenes.map((sc, k) => k).filter((k) => cat.backgrounds.includes(movie.scenes[k].background));
    runMode = mode;
    runner = createRunner({
      program: built.program,
      renderer: {
        scene: (i, sc, poses) => { stage.scene(i, sc, poses); stageEl.append(marksLayer); },
        pose: (who, p) => stage.pose(who, p),
        talk: (who, on) => stage.talk(who, on),
        flash: (who) => stage.flash(who),
        end: () => stage.end(),
      },
      speaker,
      reducedMotion: reduced,
      hasArm: (who, c) => !!armRig(byId(art.parts.animals, c.animal)),
      isActive: () => alive && ctx.isActive(),
      isHidden: () => document.hidden === true,
      onEvent,
      stepMode: mode === 'step',
    });
    stageState = 'run';
    placeMarks();
    if (document.hidden) runner.pause('hidden');
    runner.play();
    showRunState();
  }

  /** Stop any run (an edit, a new scene, Stop): the stage is redrawn at rest by the caller. */
  function halt() {
    if (!runner) return;
    const r = runner;
    runner = null;
    runMode = null;
    try { r.stop(); } catch { /* ignore */ }
    clearActive();
    showRunState();
    stageState = 'ran';
  }

  function showRunState() {
    const live = !!runner && (runner.state === 'playing' || runner.state === 'paused');
    const playing = live && runMode !== 'step';
    playBtn.replaceChildren(playing ? icon('stop') : icon('play'));
    playBtn.setAttribute('aria-label', playing ? 'Stop' : 'Play'); // not spoken
    playBtn.classList.toggle('is-stop', playing);
    stepBtn.classList.toggle('is-off', playing);
    editor.dataset.run = live ? runMode : 'idle';
  }

  playBtn.addEventListener('click', () => {
    if (!alive) return;
    ctx.sound.play('tap');
    if (runner && runMode !== 'step') {
      halt();
      drawIdle();
      ctx.instruct(SAY.editor, { speak: false });
      return;
    }
    startRun('play');
  });

  stepBtn.addEventListener('click', () => {
    if (!alive) return;
    if (runner && runMode !== 'step') { flash(stepBtn, 'wobble', 520); return; }
    ctx.sound.play('step');
    if (runner && runMode === 'step') {
      if (runner.state === 'paused') runner.step();
      return;
    }
    startRun('step');
    // the first beat only opens the scene: go straight on to the first card
    if (runner && runMode === 'step') {
      const r = runner;
      const off = { done: false };
      const tick = () => {
        if (off.done || runner !== r || !alive) return;
        if (r.state === 'paused' && r.pauses.includes('step')) { off.done = true; r.step(); return; }
        if (r.state === 'playing' || r.state === 'paused') after(40, tick);
      };
      after(0, tick);
    }
  });

  // ---- confusing taps and the hint --------------------------------------------------------------
  function confusedTap({ line = null } = {}) {
    confused++;
    ctx.sound.play('tryAgain');
    if (confused >= HINT_AFTER) {
      confused = 0;
      showHint(line);
    } else ctx.say(line || SAY.editor);
  }

  function showHint(first) {
    const target = scene().cards.length ? playBtn : paletteEls[1];
    clearHint();
    target.classList.add('mk-hint');
    if (target === playBtn) ctx.say(first ? [first, SAY.editor] : SAY.editor);
    else ctx.say(first ? [first, SAY.hint] : SAY.hint);
  }
  function clearHint() {
    root.querySelectorAll('.mk-hint').forEach((el) => el.classList.remove('mk-hint'));
  }

  stripEl.addEventListener('click', (e) => {
    if (!alive || e.target.closest('.mk-card')) return;
    confusedTap();
  });

  // ---- the say menu ------------------------------------------------------------------------------------
  const menu = h('div', { class: 'mk-overlay mk-menu', hidden: true, role: 'dialog', 'aria-label': 'Pick something to say' }); // not spoken
  root.append(menu);
  let menuTimer = 0;
  let menuPicked = null; // the line tapped last in this menu (a second tap on it closes the menu)

  function openMenu(uid) {
    const card = cardAt(movie, si, uid);
    if (!card || card.kind !== 'say') return;
    menuUid = uid;
    menuPicked = null;
    const close = h('button', { class: 'btn-round mk-close', type: 'button', 'aria-label': 'Close' }, icon('check')); // not spoken
    close.addEventListener('click', () => { ctx.sound.play('tap'); closeMenu(); });
    const tiles = lineList.map((l) => {
      const b = h('button', { class: 'mk-line', type: 'button', dataset: { line: l.id }, 'aria-label': l.text },
        h('span', { class: 'mk-line-icon', html: `<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">${LINE_ICONS[l.icon] || ''}</svg>` }),
        h('span', { class: 'mk-line-text' }, l.text));
      if (card.line === l.id) b.classList.add('is-on');
      b.addEventListener('click', () => pickLine(uid, l, b));
      return b;
    });
    menu.replaceChildren(h('div', { class: 'mk-overlay-bar' }, close), h('div', { class: 'mk-lines' }, tiles));
    menu.hidden = false;
    markSelected();
    releaseTaps(); // a new layer covers the screen: ignore the rest of a double tap
    ctx.instruct(SAY.sayMenu);
    const on = menu.querySelector('.mk-line.is-on');
    if (on && typeof on.scrollIntoView === 'function') on.scrollIntoView({ block: 'nearest' });
  }

  /**
   * A tap on a line picks it and says it; the menu STAYS open, so a child who cannot read can listen
   * to more lines (the last one tapped is the card's). The green check closes it, and so does a second
   * tap on the line just picked (after it is said again). The first pick also says how to finish.
   */
  function pickLine(uid, l, b) {
    if (menuUid !== uid) return;
    if (menuPicked === l.id) {
      ctx.sound.play('tap');
      ctx.say(l.text); // voice: enumerated (data/maker/lines.json)
      clearTimeout(menuTimer);
      timers.delete(menuTimer);
      menuTimer = after(MENU_CLOSE_MS, () => { if (menuUid === uid) closeMenu(); });
      return;
    }
    const res = updateCard(movie, si, uid, { line: l.id });
    if (res.action !== 'update') return;
    clearTimeout(menuTimer);
    timers.delete(menuTimer);
    ctx.sound.play('select');
    menu.querySelectorAll('.mk-line.is-on').forEach((x) => x.classList.remove('is-on'));
    b.classList.add('is-on');
    ctx.say(menuPicked == null ? [l.text, SAY.menuDone] : l.text); // voice: enumerated (data/maker/lines.json, SAY)
    menuPicked = l.id;
    changed();
  }

  /** Close the say menu (the caption goes back to the editor's line, without saying it). */
  function closeMenu() {
    clearTimeout(menuTimer);
    menuPicked = null;
    if (menuUid == null && menu.hidden) return;
    menuUid = null;
    menu.hidden = true;
    menu.replaceChildren();
    markSelected();
    ctx.instruct(SAY.editor, { speak: false });
  }

  // ---- scenes ------------------------------------------------------------------------------------------
  const scenesBox = h('div', { class: 'mk-overlay mk-scenes', hidden: true, role: 'dialog', 'aria-label': 'Scenes' }); // not spoken
  root.append(scenesBox);

  function openScenes() {
    halt();
    closeSheet();
    closeMenu();
    const story = toStory(movie, cat).story;
    const close = h('button', { class: 'btn-round mk-close', type: 'button', 'aria-label': 'Close' }, icon('close')); // not spoken
    close.addEventListener('click', () => { ctx.sound.play('tap'); closeScenes(); });
    const watch = h('button', { class: 'btn-big btn-go mk-watch', type: 'button', 'aria-label': 'Watch my whole movie' }, icon('play')); // not spoken
    watch.addEventListener('click', () => {
      ctx.sound.play('tap');
      closeScenes();
      if (stageState !== 'idle') drawIdle();
      startRun('watch');
    });
    let shown = 0;
    let armed = -1; // the scene whose trash was tapped once (a second tap within SCENE_DEL_MS takes it out)
    const tiles = movie.scenes.map((sc, k) => {
      const known = cat.backgrounds.includes(sc.background);
      const st = known ? { scenes: [story.scenes[shown++]] } : null;
      const b = h('button', { class: 'mk-scene-tile', type: 'button', 'aria-label': `Scene ${k + 1}`, dataset: { scene: String(k) } }, // not spoken
        h('span', { class: 'mk-scene-art', html: st ? storyThumb(art, st, { className: 'mk-thumb' }) : placeThumb(art, sc.background) }),
        h('span', { class: 'mk-scene-num', 'aria-hidden': 'true' }, String(k + 1)));
      if (k === si) b.classList.add('is-on');
      b.addEventListener('click', () => {
        ctx.sound.play('select');
        goScene(k);
        closeScenes();
      });
      const cell = h('div', { class: 'mk-scene-cell' }, b);
      if (movie.scenes.length > 1) {
        const del = h('button', { class: 'btn-round mk-scene-del', type: 'button', 'aria-label': `Take scene ${k + 1} out` }, icon('trash')); // not spoken
        del.addEventListener('click', () => {
          if (armed !== k) {
            // the first tap only asks: the scene wobbles and Emma says to tap again
            armed = k;
            scenesBox.querySelectorAll('.mk-scene-del.is-armed').forEach((x) => x.classList.remove('is-armed'));
            del.classList.add('is-armed');
            ctx.sound.play('tap');
            flash(b, 'wobble', 520);
            ctx.say(SAY.sceneDel);
            after(SCENE_DEL_MS, () => { if (armed === k) { armed = -1; del.classList.remove('is-armed'); } });
            return;
          }
          if (removeScene(movie, k).action !== 'remove') return;
          ctx.sound.play('remove');
          if (si >= movie.scenes.length) si = movie.scenes.length - 1;
          else if (si > k) si--;
          renderStrip();
          drawIdle();
          scheduleSave();
          openScenes();
        });
        cell.append(del);
      }
      return cell;
    });
    if (movie.scenes.length < LIMITS.scenes) {
      const add = h('button', { class: 'mk-scene-tile mk-scene-add', type: 'button', 'aria-label': 'Add a new place' }, fromMarkup(PLUS_SVG)); // not spoken
      add.addEventListener('click', () => { ctx.sound.play('tap'); openPlaces(); });
      tiles.push(h('div', { class: 'mk-scene-cell' }, add));
    }
    scenesBox.replaceChildren(
      h('div', { class: 'mk-overlay-bar' }, watch, close),
      h('div', { class: 'mk-scene-grid', dataset: { count: String(tiles.length) } }, tiles));
    scenesBox.hidden = false;
    releaseTaps();
    ctx.instruct(SAY.scenes);
  }

  function openPlaces() {
    const close = h('button', { class: 'btn-round mk-close', type: 'button', 'aria-label': 'Back' }, icon('back')); // not spoken
    close.addEventListener('click', () => { ctx.sound.play('tap'); openScenes(); });
    let busy = false;
    const tiles = art.parts.backgrounds.filter((b) => cat.backgrounds.includes(b.id)).map((bg) => {
      const b = h('button', { class: 'mk-scene-tile', type: 'button', 'aria-label': bg.name || bg.id, dataset: { place: bg.id } },
        h('span', { class: 'mk-scene-art', html: placeThumb(art, bg.id) }));
      b.addEventListener('click', () => {
        if (busy) return;
        const res = addScene(movie, bg.id);
        if (res.action !== 'add') return;
        busy = true;
        ctx.sound.play('select');
        b.classList.add('is-on');
        ctx.say(sayOf(bg)); // voice: enumerated (coloring background say)
        scheduleSave();
        after(600, () => { goScene(res.index); closeScenes(); });
      });
      return h('div', { class: 'mk-scene-cell' }, b);
    });
    scenesBox.replaceChildren(
      h('div', { class: 'mk-overlay-bar is-start' }, close),
      h('div', { class: 'mk-scene-grid', dataset: { count: String(tiles.length) } }, tiles));
    releaseTaps();
    ctx.instruct(SAY.newPlace);
  }

  function closeScenes() {
    scenesBox.hidden = true;
    scenesBox.replaceChildren();
    ctx.instruct(SAY.editor, { speak: false });
  }

  function goScene(k) {
    if (!movie.scenes[k]) return;
    halt();
    si = k;
    closeSheet();
    renderStrip();
    drawIdle();
  }

  filmBtn.addEventListener('click', () => {
    if (!alive) return;
    ctx.sound.play('tap');
    if (!scenesBox.hidden) { closeScenes(); return; }
    openScenes();
  });

  // ---- effects -----------------------------------------------------------------------------------------
  function poof(el, pt) {
    const r = el && el.isConnected ? el.getBoundingClientRect() : null;
    if (!r || reduced) return;
    const box = h('div', { class: 'mk-fx-box', style: { left: `${pt ? pt.x - r.width / 2 : r.left}px`, top: `${pt ? pt.y - r.height / 2 : r.top}px`, width: `${r.width}px`, height: `${r.height}px` } });
    const clone = el.cloneNode(true);
    clone.classList.remove('is-active', 'is-selected', 'is-pressed', 'is-drag-source');
    box.append(clone);
    fx.append(box);
    box.animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(1.35)', opacity: 0 }], { duration: 380, easing: 'ease-out', fill: 'forwards' });
    after(420, () => box.remove());
  }

  function popIn(uid) {
    if (reduced) return;
    const el = elForUid(uid);
    const target = el && el.classList.contains('mk-badge') ? blockElFor(uid) : el;
    target?.animate([{ transform: 'scale(0.7)' }, { transform: 'scale(1.1)', offset: 0.6 }, { transform: 'scale(1)' }], { duration: 260, easing: 'ease-out' });
  }

  // ---- saving ---------------------------------------------------------------------------------------------
  function save() {
    clearTimeout(saveTimer);
    timers.delete(saveTimer);
    saveTimer = 0;
    if (!dirty) return;
    dirty = false;
    if (!env.canSave) { console.warn('[maker] the art did not load completely: not saving'); return; }
    // re-read the list first: another copy of the app (the installed app and a tab) may have added
    // or deleted a movie since this screen opened; only this movie is written over
    const list = mergeMovie(readMovies(ctx.store, cat).movies, movie);
    const res = writeMovies(ctx.store, list, cat);
    if (!res.ok) console.warn('[maker] could not save the movies');
    if (res.problems.length) console.warn('[maker] a movie did not pass the story check', res.problems);
  }
  function scheduleSave() {
    dirty = true;
    movie.updated = Date.now();
    clearTimeout(saveTimer);
    timers.delete(saveTimer);
    saveTimer = after(SAVE_MS, save);
  }

  // The app in the background: pause the movie (and resume on return), and save now.
  const onVisibility = () => {
    if (document.hidden) { save(); if (runner) runner.pause('hidden'); } else if (runner) runner.resume('hidden');
  };
  window.addEventListener('visibilitychange', onVisibility, true);
  cleanups.push(() => window.removeEventListener('visibilitychange', onVisibility, true));

  // ---- palette and start ---------------------------------------------------------------------------
  paletteEls.forEach((el) => bindDrag(el, { kind: el.dataset.pal }, () => { if (alive) tapPalette(el.dataset.pal, el); }));

  renderStrip();
  drawIdle();
  showRunState();
  // a brand-new movie already has a card: Play does something right away
  if (!played) playBtn.classList.add('mk-nudge');
  ctx.instruct(movie.cast.length > 1 ? [SAY.editor, SAY.who] : SAY.editor);

  return () => {
    alive = false;
    save();
    try { runner?.stop(); } catch { /* ignore */ }
    runner = null;
    stripOffs.forEach((off) => off());
    stripOffs = [];
    timers.forEach((t) => clearTimeout(t));
    timers.clear();
    for (const fn of cleanups.splice(0)) { try { fn(); } catch { /* ignore */ } }
  };
}
