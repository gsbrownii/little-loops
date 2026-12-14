// Loop School — the practice screen (#/school/<subject>/<band>/<skill>).
//
// A visit = the band's `visit` questions (engine.js newVisit / nextQuestion; never the same
// question twice while the step has another). Each question is spoken (ctx.instruct: the skill's
// intro on the first one, the question, then the cards read aloud: "Is it six, or seven?"); the
// replay button repeats it. Answers are taps only (no number pad):
//   count kinds   the objects are buttons: tapping one counts it aloud ("One!", "Two!"; a ten-bar
//                 adds ten), then the child taps a number card
//   choose        2-4 cards (numbers, groups, pictures)
//   number line   3-4 markers on the line
// The miss ladder (engine.js missResponse; never a failure screen): 1st miss = tryAgain, the card
// grays out (it stays) and a gentle line; 2nd miss, or a miss that leaves only the answer = the
// hint shows the way (count badges, the extras of the bigger group, the empty ten-frame spots, the
// +1 hops, the pattern's repeats, every tick of the line, the dots) and the answer glows: "Tap the
// glowing one!". A right answer: success sound, the card turns green, the explain line ("Two and
// three make five!"), and a marble drops into the jar when it was the first try.
// The jar (progress.js, saved as ctx.store `s.<subject>.<skill>` after every answer): marbles per
// step, a "tomorrow" line once per visit past the daily cap, "Here come trickier ones" on a step
// up, a sticker + big celebration when it becomes full. End of the visit: celebrate, praise +
// "Tap the green arrow to keep learning!" ("Tap the yellow button to play again!" after the last
// skill of the band, where there is no green arrow), the big jar, and Skills / Again / Next (the
// next skill of the band; none after the last).
import { h, icon, flash, wait, prefersReducedMotion } from '../../core/dom.js';
import { releaseTaps } from '../../core/tapguard.js';
import { watchSize } from '../coloring/fit.js';
import { idleNudge } from '../puzzles/common.js';
import { newVisit, nextQuestion, missResponse, choiceParts } from './engine.js';
import { progressKey, readProgress, applyAnswer, outcomeOf } from './progress.js';
import { numberSay, MAX_NUMBER } from './numbers.js';
import { newSeed } from './rng.js';
import { SAY } from './lines.js';
import { buildScene, cardEl, bestGrid, TAP } from './scene.js';
import { jarEl } from './jar.js';

const GAP = 12;
const PAD = 8;
const JAR_H = 30;

/** The device's local date, 'YYYY-MM-DD' (the jar's daily cap). */
function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function mountPractice(root, ctx, { content, subject, band, skill, skills }) {
  const { pics, jar } = content;
  const store = ctx.store;
  const key = progressKey(subject.id, skill.id);
  const reduced = prefersReducedMotion();
  let progress = readProgress(store.get(key, null), jar);
  store.set(`band.${subject.id}`, band.id);

  ctx.chrome.setBack({ icon: 'back', to: `#/school/${subject.id}/${band.id}`, label: 'All skills' });
  ctx.chrome.setActions([]);

  const jarV = jarEl(progress, jar);
  const sceneHost = h('div', { class: 'sc-scenehost' });
  const cardsBox = h('div', { class: 'sc-cards' });
  const panel = h('div', { class: 'sc-panel' }, jarV.el, cardsBox);
  const play = h('div', { class: 'sc-play', dataset: { skill: skill.id, gen: skill.gen, state: 'loading' } }, sceneHost, panel);
  root.append(play);

  // ---- state ----------------------------------------------------------------------------------
  let visit = null;
  let q = null;
  let view = null;
  let cards = [];
  let missed = [];
  let hintShown = false;
  let busy = false;
  let finished = false;
  let first = true;
  let total = 0; // counted aloud so far
  let toldTomorrow = false;
  let masteredNow = false;
  let size = { w: 0, h: 0 };
  let seq = 0; // bumps on every new question / visit, so late timers of an old one do nothing
  const live = (my) => ctx.isActive() && my === seq;

  // ---- layout ---------------------------------------------------------------------------------
  function layout(w, hgt) {
    size = { w, h: hgt };
    if (!view || finished) { layoutEnd(w, hgt); return; }
    const n = cards.length;
    const mode = view.mode;
    play.dataset.mode = mode;
    let side = false;
    let sceneW = w - 2 * PAD;
    let sceneH = hgt - 2 * PAD;
    let panelW = w - 2 * PAD;
    if (mode === 'split') {
      side = w > hgt * 1.05;
      if (side) {
        const maxW = Math.min(300, Math.floor(w * 0.4));
        const g = bestGrid(n, maxW - 2 * PAD, hgt - JAR_H - 4 * PAD, GAP, 2);
        const cs = Math.max(TAP, Math.min(120, g.s));
        panelW = Math.max(150, g.cols * cs + (g.cols - 1) * GAP + 2 * PAD);
        play.style.setProperty('--cs', `${cs}px`);
        play.style.setProperty('--cc', String(g.cols));
        sceneW = w - panelW - GAP - 3 * PAD;
      } else {
        const cs = Math.max(TAP, Math.min(110, Math.floor((w - 2 * PAD - GAP * (n - 1)) / n)));
        play.style.setProperty('--cs', `${cs}px`);
        play.style.setProperty('--cc', String(n));
        sceneH = hgt - (JAR_H + cs + 3 * PAD) - GAP - 2 * PAD;
      }
    } else if (mode === 'cards') {
      const avH = hgt - JAR_H - 4 * PAD;
      if (q.choices[0].card === 'group') {
        play.style.setProperty('--gh', `${Math.max(TAP, Math.min(150, Math.floor((avH - GAP) / 2)))}px`);
        play.style.setProperty('--gc', String(Math.max(4, ...q.choices.map((c) => c.count))));
      } else {
        const g = bestGrid(n, w - 4 * PAD, avH, 16);
        play.style.setProperty('--cs', `${Math.max(TAP, Math.min(180, g.s))}px`);
        play.style.setProperty('--cc', String(g.cols));
      }
    } else {
      sceneH = hgt - JAR_H - 4 * PAD;
    }
    play.classList.toggle('is-side', side);
    play.style.setProperty('--pw', `${panelW}px`);
    const ms = Math.max(10, Math.min(24, Math.floor((panelW - 2 * PAD - 24) / (jar.steps[jar.steps.length - 1] + 2)) - 4));
    play.style.setProperty('--ms', `${ms}px`);
    view.fit(Math.max(120, sceneW), Math.max(100, sceneH));
  }

  function layoutEnd(w, hgt) {
    const side = w > hgt * 1.05;
    play.classList.toggle('is-side', side);
    play.dataset.mode = 'end';
    // the big jar: rows of at most 4 marbles, one row per step (+ the sticker on top)
    const rows = jar.steps.length + (progress.done ? 1 : 0);
    const availW = (side ? w - 260 : w) - 2 * PAD - 60;
    const availH = (side ? hgt : hgt - 150) - 2 * PAD - 50;
    const ms = Math.max(18, Math.min(56, Math.floor(Math.min(availW / 5.2, availH / (rows * 1.6)))));
    play.style.setProperty('--msb', `${ms}px`);
  }

  // ---- a question -----------------------------------------------------------------------------
  function startQuestion() {
    const r = nextQuestion(skill, visit, progress, pics, { subject: subject.id });
    if (!r) { finish(); return; }
    seq++;
    visit = r.visit;
    q = r.question;
    missed = [];
    hintShown = false;
    busy = false;
    total = 0;
    view = buildScene(q, pics);
    sceneHost.replaceChildren(view.el);
    cards = q.choices.map((c) => {
      const el = cardEl(c, q, pics);
      el.addEventListener('click', () => tapCard(c, el));
      return { c, el };
    });
    if (view.mode === 'line') { view.placeMarkers(cards.map((k) => k.el)); cardsBox.replaceChildren(); } else cardsBox.replaceChildren(...cards.map((k) => k.el));
    view.countables.forEach((ob) => ob.el.addEventListener('click', () => tapCount(ob)));
    play.dataset.state = 'ready';
    play.dataset.kind = q.kind;
    play.dataset.step = String(q.step);
    play.dataset.answer = String(q.answer); // for tests and grown-ups' dev tools; never shown
    play.dataset.q = String(visit.i);
    play.classList.remove('is-end');
    if (size.w) layout(size.w, size.h);
    const intro = first ? [skill.say] : [];
    first = false;
    ctx.instruct([...intro, ...q.ask, ...choiceParts(q, pics)]);
    nudge.poke();
    releaseTaps(); // new cards appeared without a route change
  }

  function tapCount(ob) {
    nudge.poke();
    if (busy || finished) return;
    const badge = ob.el.querySelector('.sc-badge');
    if (ob.el.classList.contains('is-counted')) {
      ctx.sound.play('tap');
      flash(ob.el, 'sc-boop', 350);
      const n = Number(badge && badge.textContent);
      if (Number.isInteger(n) && n >= 1 && n <= MAX_NUMBER) ctx.say(numberSay(n)); // voice: enumerated (numbers.js bank)
      return;
    }
    total += ob.weight;
    ob.el.classList.add('is-counted');
    if (badge) badge.textContent = String(total);
    ctx.sound.play('pick');
    flash(ob.el, 'sc-boop', 350);
    if (total <= MAX_NUMBER) ctx.say(numberSay(total)); // voice: enumerated (numbers.js bank)
  }

  function tapCard(c, el) {
    nudge.poke();
    if (busy || finished) return;
    if (el.classList.contains('is-out')) {
      ctx.sound.play('tap');
      flash(el, 'wobble');
      return;
    }
    if (c.value === q.answer) { right(el); return; }
    // a miss (never a failure): gray the card, then the ladder
    missed.push(c.value);
    el.classList.add('is-out');
    ctx.sound.play('tryAgain');
    flash(el, 'wobble');
    const r = missResponse(q, missed);
    if (r.action === 'show') showHint(r.cue);
    ctx.say(r.say);
  }

  function showHint(cue) {
    hintShown = true;
    view.hint(cue);
    if (cue === 'count-all' || cue === 'count-left' || cue === 'count-tens') view.countables.forEach((ob) => ob.el.classList.add('is-counted'));
    if (cue === 'match') {
      const small = Math.min(...q.choices.map((c) => c.count));
      cards.forEach(({ el }) => el.querySelectorAll('.sc-gobj').forEach((o, i) => o.classList.toggle('is-extra', i >= small)));
    }
    if (cue === 'dots') cards.forEach(({ el }) => el.classList.add('is-dots-hint'));
    if (cue === 'shape') cards.forEach(({ el }) => el.classList.add('is-shape-hint')); // sides and corners pulse
    play.classList.add('is-hinting');
    const ans = cards.find((k) => k.c.value === q.answer);
    if (ans) ans.el.classList.add('is-glow');
  }

  async function right(el) {
    busy = true;
    const my = seq;
    ctx.sound.play('success');
    el.classList.remove('is-glow');
    el.classList.add('is-right');
    cards.forEach((k) => { if (k.el !== el) k.el.classList.add('is-dim'); });
    play.dataset.state = 'answered';
    const res = applyAnswer(progress, outcomeOf(missed.length, hintShown), today(), jar, { choices: q.choices.length });
    progress = res.progress;
    store.set(key, progress);
    const lines = [...q.explain];
    if (res.stepUp) lines.push(SAY.jar.stepUp);
    if (res.tomorrow && !toldTomorrow) { toldTomorrow = true; lines.push(SAY.jar.tomorrow); }
    if (res.mastered) masteredNow = true;
    const said = ctx.say(lines);
    const chars = lines.join(' ').length;
    await wait(reduced ? 80 : 350);
    if (!live(my)) return;
    if (res.marble) {
      jarV.update(progress);
      const slot = jarV.slot(progress.m - 1);
      if (slot) flash(slot, 'sc-drop', 700);
      ctx.sound.play('drop');
    } else if (res.tomorrow) flash(jarV.el, 'wobble');
    await Promise.all([Promise.race([said, wait(Math.min(9000, 1500 + 90 * chars))]), wait(reduced ? 700 : 1300)]);
    if (!live(my)) return;
    startQuestion();
  }

  // ---- end of the visit -----------------------------------------------------------------------
  function finish() {
    seq++;
    finished = true;
    view = null;
    nudge.stop();
    play.dataset.state = 'done';
    play.classList.add('is-end');
    const big = jarEl(progress, jar, { size: 'big' });
    sceneHost.replaceChildren(h('div', { class: 'sc-end' }, big.el));
    const idx = skills.findIndex((s) => s.id === skill.id);
    const next = idx >= 0 && idx < skills.length - 1 ? skills[idx + 1] : null;
    const base = `#/school/${subject.id}/${band.id}`;
    const btn = (id, ic, label, cls, onTap) => {
      const b = h('button', { class: cls, type: 'button', 'aria-label': label, dataset: { end: id } }, icon(ic));
      b.addEventListener('click', () => { ctx.sound.play('tap'); onTap(); });
      return b;
    };
    cardsBox.replaceChildren(h('div', { class: 'sc-endbtns' },
      btn('list', 'grid', 'All skills', 'btn-round sc-endbtn', () => ctx.navigate(base)),
      btn('again', 'retry', 'Again', 'btn-round sc-endbtn is-yellow', () => startVisit()),
      next ? btn('next', 'next', 'Next skill', 'sc-endnext', () => ctx.navigate(`${base}/${next.id}`)) : null));
    jarV.el.hidden = true;
    if (size.w) layout(size.w, size.h);
    ctx.celebrate({ big: masteredNow });
    // the spoken way on matches the buttons: the green arrow, or (last skill of the band) Again
    play.dataset.endLine = next ? 'more' : 'again';
    ctx.instruct([ctx.praise(), ...(masteredNow ? [SAY.jar.full] : []), next ? SAY.ui.more : SAY.ui.again]);
    releaseTaps();
  }

  function startVisit() {
    visit = newVisit(skill, band.visit, newSeed());
    finished = false;
    first = true;
    toldTomorrow = false;
    masteredNow = false;
    jarV.el.hidden = false;
    jarV.update(progress);
    nudge.restart();
    startQuestion();
  }

  // ---- idle nudge: wobble the first uncounted object (count kinds) or the cards --------------
  let nudge = makeNudge();
  function makeNudge() {
    let inner = null;
    const api = {
      poke: () => inner && inner.poke(),
      stop: () => inner && inner.stop(),
      restart: () => {
        if (inner) inner.stop();
        inner = idleNudge(ctx, () => {
          if (busy || finished || !view) return;
          const glow = cards.find((k) => k.el.classList.contains('is-glow'));
          const ob = view.countables.find((o) => !o.el.classList.contains('is-counted'));
          flash(glow ? glow.el : ob ? ob.el : cardsBox.firstElementChild || sceneHost, 'wobble');
        });
      },
    };
    return api;
  }

  ctx.onCleanup(watchSize(root, layout));
  ctx.onCleanup(() => { seq++; });
  startVisit();
  return undefined;
}
