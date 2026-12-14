#!/usr/bin/env node
// Loop School engine tests (node, zero deps): number words, the SAY table and built lines, the
// content rules (index, pictures, skills, with negative cases), every generator over many seeds
// per step (exactly one right answer, distinct choices, numbers in range, the answer worked out
// again from the scene, distractors from the plausible pool with the nearest tier first, every
// case reachable, deterministic seeds, every spoken part in the fixed line list), the miss ladder,
// the jar (marbles per step, daily cap, never lower), visits, the picture renderer, the
// validator (shipped content clean, broken content caught), the schemas and the voice collector.
// Usage: node tools/test-school.mjs [--seeds N]   (default 2000 seeds per skill step)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { numberWord, numberSay, numberMid, numberLast, MAX_NUMBER } from '../js/modules/school/numbers.js';
import { SAY, sayLines, factAdd, factSub, whereGoes, whichShape, howMany, nameSay, nameMid } from '../js/modules/school/lines.js';
import {
  prepareContent, checkIndex, checkPicture, checkPictures, checkSkill, picturesById, skillsOf, skillCases, FORMATS,
} from '../js/modules/school/content.js';
import { GENERATORS, GEN_IDS, TAP_PX, LINE_MIN_W, LINE_EDGE, lineLength, lineMinPx, lineLabels, pickDistractors, SHAPE_COLORS } from '../js/modules/school/generators.js';
import {
  makeQuestion, checkQuestion, solve, missResponse, choiceParts, cardLine, questionLines, skillLines, allLines, newVisit, nextQuestion,
} from '../js/modules/school/engine.js';
import {
  newProgress, readProgress, applyAnswer, outcomeOf, questionStep, jarView, suggestSkill, progressKey, JAR_DEFAULT,
} from '../js/modules/school/progress.js';
import { pictureSVG } from '../js/modules/school/pictures.js';
import { rng, hashSeed } from '../js/modules/school/rng.js';
import { validateSchoolIndex, validateSchoolPictures, validateSchoolSkills } from './validate-school.mjs';
import { checkSchema, schoolLoaded, contentPlace, placeLoaded } from './validate.mjs';
import { collectLines } from './voice-lines.mjs';
import { speechKey } from '../js/core/speech.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const INDEX = read('data/school/index.json');
const PICTURES = read('data/school/pictures.json');
const MATH = read('data/school/math.json');
const argSeeds = process.argv.indexOf('--seeds');
const SEEDS = argSeeds > 0 ? Number(process.argv[argSeeds + 1]) || 2000 : 2000;
const clone = (v) => JSON.parse(JSON.stringify(v));

let failed = 0;
let passed = 0;
function check(name, ok, detail = '') {
  if (ok) passed++;
  else { failed++; console.log(`FAIL ${name}${detail ? ` - ${detail}` : ''}`); }
}
const seedOf = (s) => (s * 2246822519 + 3266489917) >>> 0;
const SCOLD = /\b(wrong|fail(?:s|ed|ure)?|bad|lose|loser|game over)\b/i;

// ---- numbers ---------------------------------------------------------------------------------------
{
  const want = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
  check('number words 0-20 (US)', want.every((w, n) => numberWord(n) === w), want.map((_, n) => numberWord(n)).join(' '));
  check('number words: twenty-one, forty, ninety-nine', numberWord(21) === 'twenty-one' && numberWord(40) === 'forty' && numberWord(99) === 'ninety-nine');
  check('number words: -1, 100 and 1.5 throw', [-1, 100, 1.5].every((n) => { try { numberWord(n); return false; } catch { return true; } }));
  check('number forms', numberSay(7) === 'Seven!' && numberMid(7) === 'seven,' && numberLast(7) === 'or seven?' && numberSay(0) === 'Zero!');
  check('MAX_NUMBER is 20', MAX_NUMBER === 20);
}

// ---- lines -----------------------------------------------------------------------------------------
{
  const lines = sayLines();
  const listPart = (l) => l === SAY.isIt || l === SAY.blank; // read-aloud list parts
  check('SAY: every line is a short sentence (or a list part)', lines.every((l) => listPart(l) || /^[A-Z].*[.!?]$/.test(l)), lines.filter((l) => !listPart(l) && !/^[A-Z].*[.!?]$/.test(l)).join(' | '));
  check('SAY: no digits, no scolding, at most 15 words', lines.every((l) => !/\d/.test(l) && !SCOLD.test(l) && l.split(/\s+/).length <= 15));
  check('SAY: two retry lines', Array.isArray(SAY.retry) && SAY.retry.length === 2);
  check('fact lines', factAdd(2, 3) === 'Two and three make five!' && factSub(7, 3) === 'Seven take away three is four!' && factAdd(10, 4) === 'Ten and four make fourteen!');
  check('where line', whereGoes(14) === 'Where does fourteen go?');
  const pics = picturesById(PICTURES);
  check('picture lines use the spoken name, not the id', howMany(pics.get('fish')) === 'How many fish?' && howMany(pics.get('apple')) === 'How many apples?' && whichShape(pics.get('hexagon')) === 'Which one is a hexagon?' && nameSay(pics.get('ladybug')) === 'Ladybug!');
  check('article: an before a vowel', whichShape({ name: 'oval' }) === 'Which one is an oval?');
}

// ---- content ---------------------------------------------------------------------------------------
const warnings = [];
const content = prepareContent({ index: INDEX, pictures: PICTURES, subjects: { math: MATH } }, (m) => warnings.push(m));
check('shipped content loads with nothing skipped', !!content && warnings.length === 0, warnings.join(' | '));
const pics = content.pics;
const skills = content.subjects[0].skills;
check('one subject (math) shown', content.subjects.length === 1 && content.subjects[0].id === 'math');
check('two bands: seed, sprout', content.bands.map((b) => b.id).join() === 'seed,sprout');
check('13 math skills: 6 seed + 7 sprout', skills.length === 13 && skillsOf(content, 'math', 'seed').length === 6 && skillsOf(content, 'math', 'sprout').length === 7);
check('every generator is used by a shipped skill', GEN_IDS.every((g) => skills.some((s) => s.gen === g)), GEN_IDS.filter((g) => !skills.some((s) => s.gen === g)).join());
check('jar from the index', content.jar.steps.join() === '4,7,10' && content.jar.daily === 6);
{
  const hidden = clone(INDEX);
  hidden.subjects.push({ id: 'reading', name: 'Reading', status: 'hidden', file: 'data/school/reading.json', say: 'Reading!' });
  const c = prepareContent({ index: hidden, pictures: PICTURES, subjects: { math: MATH } });
  check('a hidden subject is not shown (and not even loaded)', c.subjects.map((s) => s.id).join() === 'math');
  check('a hidden subject is a valid index entry', checkIndex(hidden).length === 0);
  const broken = clone(MATH);
  broken.skills[0].band = 'tree';
  const w = [];
  const c2 = prepareContent({ index: INDEX, pictures: PICTURES, subjects: { math: broken } }, (m) => w.push(m));
  check('prepareContent drops a broken skill, keeps the rest', c2.subjects[0].skills.length === 12 && w.length === 1);
  check('prepareContent: an unusable index gives null', prepareContent({ index: { schema: 'x' }, pictures: PICTURES, subjects: {} }) === null);
}
{ // index rules
  const bad = (mut) => { const d = clone(INDEX); mut(d); return checkIndex(d).length > 0; };
  check('index: shipped one fine', checkIndex(INDEX).length === 0);
  check('index: leaves out of order rejected', bad((d) => { d.bands[1].leaves = 3; }));
  check('index: duplicate band rejected', bad((d) => { d.bands[1].id = 'seed'; }));
  check('index: jar steps must grow', bad((d) => { d.jar.steps = [4, 4, 10]; }));
  check('index: jar over 20 rejected', bad((d) => { d.jar.steps = [4, 7, 21]; }));
  check('index: daily 0 rejected (null is the way to say no limit)', bad((d) => { d.jar.daily = 0; }) && !bad((d) => { d.jar.daily = null; }));
  check('index: no ready subject rejected', bad((d) => { d.subjects[0].status = 'hidden'; }));
  check('index: subject file must be in data/school/', bad((d) => { d.subjects[0].file = 'data/math.json'; }) && bad((d) => { d.subjects[0].file = 'data/school/index.json'; }));
  check('index: visit 2 rejected', bad((d) => { d.bands[0].visit = 2; }));
  check('index: ids with a dot rejected', bad((d) => { d.bands[0].id = 'seed.1'; }));
}
{ // picture rules
  const apple = PICTURES.items[0];
  const tri = PICTURES.items.find((p) => p.id === 'triangle');
  check('pictures: shipped ones fine', checkPictures(PICTURES).length === 0);
  check('picture: counter without plural rejected', checkPicture({ ...apple, plural: undefined }).length > 0);
  check('picture: token and shapes both rejected', checkPicture({ ...tri, token: 'apple' }).length > 0);
  check('picture: neither token nor shapes rejected', checkPicture({ id: 'x', kind: 'shape', name: 'x' }).length > 0);
  check('picture: unknown token rejected', checkPicture({ ...apple, token: 'duck' }).length > 0);
  check('picture: capitalized name rejected', checkPicture({ ...apple, name: 'Apple' }).length > 0);
  check('picture: hyphenated spoken name rejected (name is words)', checkPicture({ ...apple, name: 'red-apple' }).length > 0);
  check('picture: rect outside the box rejected', checkPicture({ ...tri, shapes: [{ type: 'rect', x: 50, y: 0, width: 60, height: 10 }] }).length > 0);
  check('picture: bad fill rejected', checkPicture({ ...tri, shapes: [{ ...tri.shapes[0], fill: 'red' }] }).length > 0);
  check('pictures: duplicate id rejected', checkPictures({ items: [apple, apple] }).length > 0);
}
{ // skill rules
  const ctx = { bands: new Set(['seed', 'sprout']), pics, jar: INDEX.jar };
  const sk = (id) => clone(MATH.skills.find((s) => s.id === id));
  const errs = (s) => checkSkill(s, ctx).errors;
  check('skills: every shipped skill fine', MATH.skills.every((s) => errs(s).length === 0 && checkSkill(s, ctx).warnings.length === 0));
  check('skill: unknown gen rejected', errs({ ...sk('count-5'), gen: 'divide' }).length > 0);
  check('skill: unknown band rejected', errs({ ...sk('count-5'), band: 'tree' }).length > 0);
  check('skill: object not in the bank rejected', errs({ ...sk('count-5'), objects: ['duck'] }).length > 0);
  check('skill: a shape as a counter rejected', errs({ ...sk('count-5'), objects: ['circle'] }).length > 0);
  check('skill: objects on a gen without objects rejected', errs({ ...sk('make-10'), objects: ['apple'] }).length > 0);
  check('skill: 2 steps rejected (jar has 3)', errs({ ...sk('count-5'), steps: sk('count-5').steps.slice(0, 2) }).length > 0);
  { const s = sk('count-5'); s.steps[0].gap = 3; check('skill: a step key of another gen rejected', errs(s).length > 0); }
  { const s = sk('count-10'); s.steps[0].range = [4, 12]; check('skill: a ten-frame over 10 rejected', errs(s).length > 0); }
  { const s = sk('count-5'); s.steps[0].range = [1, 21]; check('skill: a number over 20 rejected', errs(s).length > 0); }
  { const s = sk('more-fewer'); s.steps[0].choices = 3; check('skill: more with 3 choices rejected', errs(s).length > 0); }
  { const s = sk('compare-numbers'); s.steps[2].ask = ['bigger']; check('skill: compare 3 cards asking "bigger" rejected', errs(s).length > 0); }
  { const s = sk('number-line'); s.steps[2].gap = 4; check('skill: number-line markers closer than a tap target rejected (0-20, gap 4)', errs(s).some((m) => /px apart/.test(m))); }
  { const s = sk('number-line'); s.steps[0] = { to: 10, range: [5, 5], choices: 4, gap: 4 }; check('skill: the distractor proof catches a step without enough markers', errs(s).some((m) => /cannot get/.test(m)), errs(s).join(' | ')); }
  { const s = sk('patterns'); s.objects = ['apple', 'fish']; check('skill: ABC pattern with 2 objects rejected', errs(s).length > 0); }
  { const s = sk('shapes'); s.steps[0].choices = 4; check('skill: more shape choices than shapes rejected', errs(s).length > 0); }
  { const s = sk('shapes'); s.steps[0].shapes = ['circle', 'apple']; check('skill: a counter as a shape rejected', errs(s).length > 0); }
  { const s = sk('sub-10'); s.steps[0].range = [1, 5]; check('skill: subtract from 1 rejected', errs(s).length > 0); }
  { const s = sk('count-5'); s.standards = ['IXL A.1']; check('skill: a code that is not a standard warns', checkSkill(s, ctx).warnings.length > 0); }
  check('skill: standards are optional (patterns)', !MATH.skills.find((s) => s.id === 'patterns').standards && errs(sk('patterns')).length === 0);
  check('number line: shipped steps keep markers a tap target apart', MATH.skills.filter((s) => s.gen === 'numberline').every((s) => s.steps.every((st) => st.gap * (lineMinPx(st.to) / st.to) >= TAP_PX)));
  // the proof's line is the line scene.js draws (lineLength), and that line fits its scene: the
  // markers' heads (never on 0 or `to`, so at least one number in) hang past the ends by at most
  // the room left there
  const fits = (w, to) => { const L = lineLength(w, to); return L + 2 * Math.max(LINE_EDGE, TAP_PX / 2 - L / to) <= w + 1; };
  check('lineLength: the line and its markers fit the scene (320-1400 px, 0-10 and 0-20)', [10, 20].every((to) => Array.from({ length: 109 }, (_, i) => 304 + 10 * i).every((w) => fits(w, to))));
  check('lineLength: at a 320 px phone 0-20 gap 5 markers are a tap target apart, gap 4 are not', LINE_MIN_W === 304 && 5 * lineMinPx(20) / 20 >= TAP_PX && 4 * lineMinPx(20) / 20 < TAP_PX, `${lineMinPx(20)} px`);
  check('scene.js draws the line with lineLength (one shared formula)', /L = lineLength\(w, to\)/.test(fs.readFileSync(path.join(ROOT, 'js/modules/school/scene.js'), 'utf8')));
}

// ---- generators --------------------------------------------------------------------------------------
const ALL = new Set(allLines(content));
{
  const inRange = {
    count: (q, st) => q.scene.count >= st.range[0] && q.scene.count <= st.range[1],
    more: (q, st) => q.choices.every((c) => c.count >= st.range[0] && c.count <= st.range[1]) && Math.abs(q.choices[0].count - q.choices[1].count) >= (st.minDiff || 1) && st.ask.includes(q.scene.ask),
    // recolored on every step (color is never the cue), turned only on `turn` steps
    shapes: (q, st) => q.choices.every((c) => st.shapes.includes(c.value) && SHAPE_COLORS.includes(c.color)) && new Set(q.choices.map((c) => c.color)).size === q.choices.length && (st.turn || q.choices.every((c) => c.turn === 0)),
    pattern: (q, st) => q.scene.items.length <= 9 && q.scene.items.filter(Boolean).length >= 4,
    sequence: (q, st) => q.scene.numbers.filter((n) => n !== null).concat(q.answer).every((n) => n >= st.range[0] && n <= st.range[1]),
    add: (q, st) => q.scene.a >= 1 && q.scene.b >= 1 && q.answer >= st.range[0] && q.answer <= st.range[1],
    sub: (q, st) => q.scene.start >= st.range[0] && q.scene.start <= st.range[1] && q.scene.away >= 1 && (st.zero || q.answer >= 1),
    maketen: (q, st) => q.scene.filled >= st.range[0] && q.scene.filled <= st.range[1],
    compare: (q, st) => q.choices.every((c) => c.value >= st.range[0] && c.value <= st.range[1]) && Math.max(...q.choices.map((c) => c.value)) - Math.min(...q.choices.map((c) => c.value)) <= st.spread,
    numberline: (q, st) => q.answer >= st.range[0] && q.answer <= st.range[1] && !lineLabels(st).includes(q.answer) && q.choices.every((c) => c.value >= 0 && c.value <= st.to),
    tens: (q, st) => q.answer >= st.range[0] && q.answer <= st.range[1],
  };
  for (const sk of skills) {
    const g = GENERATORS[sk.gen];
    for (let step = 1; step <= sk.steps.length; step++) {
      const st = sk.steps[step - 1];
      const cases = skillCases(sk, step);
      const byKey = new Map(cases.map((c) => [g.key(c), c]));
      const seenKeys = new Set();
      const answerSpots = new Set();
      let bad = 0; let badEx = '';
      let range = 0; let count = 0; let pool = 0; let tier1 = 0; let unlisted = new Set(); let kinds = 0;
      for (let s = 0; s < SEEDS; s++) {
        const seed = seedOf(s + step * 100003);
        const q = makeQuestion(sk, step, seed, pics);
        const probs = checkQuestion(q);
        if (probs.length) { bad++; if (!badEx) badEx = `${q.key}: ${probs.join('; ')}`; }
        if (q.choices.length !== st.choices) count++;
        if (!inRange[sk.gen](q, st)) range++;
        if (q.kind !== g.kind || q.choices.some((c) => c.card !== g.card)) kinds++;
        seenKeys.add(q.key);
        answerSpots.add(q.choices.findIndex((c) => c.value === q.answer));
        // distractors come from the plausible pool, and the nearest tier is used first
        const c = byKey.get(q.key);
        if (sk.gen !== 'pattern' && c) {
          const tiers = g.distractors(c, st, sk);
          const wrong = q.choices.map((x) => x.value).filter((v) => v !== q.answer);
          if (!wrong.every((v) => tiers.flat().includes(v))) pool++;
          if (tiers[0].length && !wrong.some((v) => tiers[0].includes(v))) tier1++;
        }
        for (const l of questionLines(q, pics)) if (!ALL.has(l)) unlisted.add(l);
      }
      const w = `${sk.id} step ${step}`;
      check(`${w}: ${SEEDS} questions valid (one right answer, distinct, solvable from the scene)`, bad === 0, `${bad} bad, e.g. ${badEx}`);
      check(`${w}: ${st.choices} choices every time`, count === 0);
      check(`${w}: numbers inside the step's settings`, range === 0, `${range}`);
      check(`${w}: kind ${g.kind} with ${g.card} cards`, kinds === 0);
      check(`${w}: distractors come from the plausible pool`, pool === 0, `${pool}`);
      check(`${w}: the nearest wrong answers are used first`, tier1 === 0, `${tier1}`);
      check(`${w}: every case is reached`, seenKeys.size === cases.length || cases.length > SEEDS / 4, `${seenKeys.size} of ${cases.length}`);
      check(`${w}: the answer is not always in the same spot`, answerSpots.size > 1, [...answerSpots].join());
      check(`${w}: every spoken part is a fixed recorded line`, unlisted.size === 0, [...unlisted].slice(0, 4).join(' | '));
      const a = makeQuestion(sk, step, 12345, pics);
      const b = makeQuestion(sk, step, 12345, pics);
      check(`${w}: the same seed makes the same question`, JSON.stringify(a) === JSON.stringify(b));
    }
    check(`${sk.id}: skillLines are all in allLines`, skillLines(sk, pics).every((l) => ALL.has(l)));
  }
  // pattern: the choices hold the other pattern pictures first
  const pat = skills.find((s) => s.gen === 'pattern');
  let others = 0;
  for (let s = 0; s < 500; s++) {
    const q = makeQuestion(pat, 2, seedOf(s), pics);
    const inPattern = new Set(q.scene.items.filter(Boolean));
    const wrong = q.choices.map((c) => c.value).filter((v) => v !== q.answer);
    if (inPattern.size >= 2 && !wrong.some((v) => inPattern.has(v))) others++;
  }
  check('pattern: a wrong card is another picture of the pattern', others === 0, `${others}`);
  // number line: markers sorted left to right, at least `gap` apart
  const nl = skills.find((s) => s.gen === 'numberline');
  let order = 0;
  for (let s = 0; s < 500; s++) {
    const q = makeQuestion(nl, 3, seedOf(s), pics);
    const v = q.choices.map((c) => c.value);
    if (v.some((x, i) => i && x - v[i - 1] < q.scene.gap)) order++;
  }
  check('number line: markers left to right, a gap apart', order === 0);
  // no marker on a labeled spot (its printed number would give the answer away by elimination),
  // over every case of every step and many seeds
  let onLabel = 0; let onEx = '';
  for (let step = 1; step <= nl.steps.length; step++) {
    for (let s = 0; s < SEEDS; s++) {
      const q = makeQuestion(nl, step, seedOf(s + 7 * step), pics);
      const hit = q.choices.filter((c) => q.scene.labels.includes(c.value));
      if (hit.length) { onLabel++; if (!onEx) onEx = `step ${step} ${q.key}: ${q.choices.map((c) => c.value)}`; }
    }
  }
  check('number line: no marker ever sits on a labeled spot', onLabel === 0, `${onLabel}, e.g. ${onEx}`);
  { const st = nl.steps[2]; const t5 = makeQuestion({ ...nl, steps: [st, st, st] }, 3, 1, pics, { avoid: skillCases(nl, 3).map((c) => GENERATORS.numberline.key(c)).filter((k) => k !== 'line:5') });
    check('number line: 0-20 with a middle label, "five" gets 11 and 16 (the lattice is all labels)', t5.answer === 5 && t5.choices.map((c) => c.value).join() === '5,11,16', t5.choices.map((c) => c.value).join()); }
  check('number line: every case of every shipped step has enough unlabeled, spaced markers', nl.steps.every((st) => skillCases({ ...nl, steps: [st] }, 1).every((c) => {
    const d = GENERATORS.numberline.distractors(c, st).flat();
    const all = [c.target, ...d];
    return d.length >= st.choices - 1 && d.every((v) => !lineLabels(st).includes(v)) && all.every((a, i) => all.every((b, j) => i === j || Math.abs(a - b) >= st.gap));
  })));
  check('pickDistractors: nearest tier first', pickDistractors([[1, 2], [3, 4]], 2, rng(1)).sort().join() === '1,2' && pickDistractors([[1], [3, 4]], 2, rng(1)).includes(1));
}
{ // solve() is an independent check: a tampered question is caught
  const add = skills.find((s) => s.id === 'add-10');
  const q = makeQuestion(add, 2, 99, pics);
  const other = q.choices.find((c) => c.value !== q.answer).value;
  check('checkQuestion: a wrong answer key is caught', checkQuestion({ ...q, answer: other }).length > 0);
  check('checkQuestion: a repeated choice is caught', checkQuestion({ ...q, choices: [q.choices[0], q.choices[0], ...q.choices.slice(1)] }).length > 0);
  check('checkQuestion: a number over 20 is caught', checkQuestion({ ...q, choices: [...q.choices.slice(0, -1), { value: 25, card: 'number' }] }).length > 0);
  check('checkQuestion: a scene that disagrees is caught', checkQuestion({ ...q, scene: { ...q.scene, a: q.scene.a + 1 } }).length > 0);
  check('solve: pattern AAB', solve({ scene: { type: 'pattern', items: ['a', 'a', 'b', 'a', 'a', 'b', 'a', null] }, choices: [] }) === 'a');
  check('solve: pattern ABC', solve({ scene: { type: 'pattern', items: ['a', 'b', 'c', 'a', 'b', 'c', 'a', 'b', null] }, choices: [] }) === 'c');
  check('solve: sequence before', solve({ scene: { type: 'sequence', numbers: [null, 8, 9, 10] }, choices: [] }) === 7);
  check('solve: groups with a tie give null', solve({ scene: { type: 'two-groups-compare', ask: 'more' }, choices: [{ value: 0, count: 3 }, { value: 1, count: 3 }] }) === null);
  const nl = skills.find((s) => s.gen === 'numberline');
  const ql = makeQuestion(nl, 3, 7, pics);
  { const lab = ql.scene.labels.find((v) => v !== 0) ?? ql.scene.to;
    const far = ql.choices.filter((c) => c.value !== ql.answer && Math.abs(c.value - lab) >= ql.scene.gap);
    const tampered = { ...ql, choices: [...ql.choices.filter((c) => c.value === ql.answer || far.slice(0, 1).includes(c)), { value: lab, card: 'marker' }] };
    check('checkQuestion: a marker on a labeled spot is caught', checkQuestion(tampered).some((m) => /labeled spot/.test(m)), JSON.stringify(tampered.choices)); }
  check('checkQuestion: markers too close are caught',checkQuestion({ ...ql, choices: [{ value: ql.answer, card: 'marker' }, { value: ql.answer + 1 > 20 ? ql.answer - 1 : ql.answer + 1, card: 'marker' }, ...ql.choices.filter((c) => c.value !== ql.answer).slice(1)] }).length > 0);
}

// ---- miss ladder -------------------------------------------------------------------------------------
{
  const pick = (gen, step) => makeQuestion(skills.find((s) => s.gen === gen), step, 4242, pics);
  const two = pick('more', 1);
  const three = pick('count', 2);
  const q4 = makeQuestion(skills.find((s) => s.id === 'count-10'), 3, 4242, pics);
  const wrongOf = (q, k) => q.choices.map((c) => c.value).filter((v) => v !== q.answer).slice(0, k);
  const r2 = missResponse(two, wrongOf(two, 1));
  check('ladder, 2 cards: the first miss already shows the way (only the answer is left)', r2.action === 'show' && r2.glow === two.answer && r2.say.includes(SAY.tapGlow));
  const r31 = missResponse(three, wrongOf(three, 1));
  const r32 = missResponse(three, wrongOf(three, 2));
  check('ladder, 3 cards: 1st miss = gentle retry line', r31.action === 'retry' && SAY.retry.includes(r31.say[0]) && r31.glow === null);
  check('ladder, 3 cards: 2nd miss = hint showing the way + the answer glows', r32.action === 'show' && r32.cue === three.hint.cue && r32.glow === three.answer && r32.say[0] === three.hint.say[0]);
  check('ladder, 4 cards: 1st retry, 2nd shows (2 cards still left)', q4.choices.length === 4 && missResponse(q4, wrongOf(q4, 1)).action === 'retry' && missResponse(q4, wrongOf(q4, 2)).action === 'show');
  check('ladder: never a scolding word', [r2, r31, r32].every((r) => r.say.every((l) => !SCOLD.test(l))));
  check('ladder: every hint line is recorded', [r2, r31, r32].every((r) => r.say.every((l) => ALL.has(l))));
  check('outcomeOf', outcomeOf(0, false) === 'first' && outcomeOf(1, false) === 'retry' && outcomeOf(1, true) === 'shown' && outcomeOf(0, true) === 'shown');
  // the hint does what it says: the voice counts along, says the pattern, counts the row up
  const mq = (id, step, seed = 4242) => makeQuestion(skills.find((s) => s.id === id), step, seed, pics);
  const showSay = (q) => missResponse(q, q.choices.map((c) => c.value).filter((v) => v !== q.answer).slice(0, 2)).say;
  const nums = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => numberSay(from + i));
  { const q = mq('count-10', 2); check('hint, count: "Let\'s count them all together!" then the voice counts One! .. N!, then Tap the glowing one', JSON.stringify(showSay(q)) === JSON.stringify([SAY.hint.countAll, ...nums(1, q.scene.count), SAY.tapGlow]), showSay(q).join(' ')); }
  { const q = mq('add-10', 3); check('hint, add: counts both groups together', JSON.stringify(showSay(q)) === JSON.stringify([SAY.hint.countAll, ...nums(1, q.scene.a + q.scene.b), SAY.tapGlow])); }
  { const q = mq('sub-10', 2); check('hint, take away: counts the ones that stay', JSON.stringify(showSay(q)) === JSON.stringify([SAY.hint.countLeft, ...nums(1, q.scene.start - q.scene.away), SAY.tapGlow])); }
  { const q = mq('tens-ones', 3, 9); const want = [...Array.from({ length: q.scene.tens }, (_, i) => 10 * (i + 1)), ...Array.from({ length: q.scene.ones }, (_, i) => 10 * q.scene.tens + i + 1)].map(numberSay);
    check('hint, tens: the badges\' running totals ("Ten! Eleven! ...")', JSON.stringify(showSay(q)) === JSON.stringify([SAY.hint.tens, ...want, SAY.tapGlow]), showSay(q).join(' ')); }
  { const q = mq('patterns', 2); const say = showSay(q);
    check('hint, pattern: "Say the pattern with me!" then the voice says the shown pictures', JSON.stringify(say) === JSON.stringify([SAY.hint.pattern, ...q.scene.items.slice(0, -1).map((id) => nameMid(pics.get(id))), SAY.tapGlow]), say.join(' ')); }
  { const q = mq('next-number', 3, 77); const start = q.scene.numbers[0] ?? q.scene.numbers[1] - 1;
    check('sequence: the row is read aloud with the question ("blank," for the "?")', JSON.stringify(q.ask.slice(1)) === JSON.stringify(q.scene.numbers.map((n) => (n === null ? SAY.blank : numberMid(n)))), q.ask.join(' '));
    check('hint, sequence: the voice counts the row up', JSON.stringify(showSay(q)) === JSON.stringify([SAY.hint.countUp, ...nums(start, start + 3), SAY.tapGlow]), showSay(q).join(' ')); }
  for (const shape of ['circle', 'triangle']) {
    const sk = skills.find((s) => s.id === 'shapes');
    const q = makeQuestion(sk, 2, 1, pics, { avoid: sk.steps[1].shapes.filter((x) => x !== shape).map((x) => `shapes:${x}`) });
    check(`hint, shapes (${shape}): the target's own fact, never "sides and corners" for a circle`, q.answer === shape && q.hint.cue === 'shape' && q.hint.say[0] === pics.get(shape).fact, q.hint.say.join(' '));
  }
  check('choiceParts: numbers read as words', (() => {
    const q = { choices: [{ value: 6, card: 'number' }, { value: 7, card: 'number' }, { value: 8, card: 'number' }] };
    return choiceParts(q, pics).join('|') === 'Is it|six,|seven,|or eight?';
  })());
  check('choiceParts: groups and markers are not read', choiceParts(two, pics).length === 0);
  check('cardLine: a number card says its word', cardLine({ value: 12, card: 'number' }, pics) === 'Twelve!' && cardLine({ value: 'square', card: 'picture' }, pics) === 'Square!');
}

// ---- the jar -----------------------------------------------------------------------------------------
{
  const J = INDEX.jar;
  let p = newProgress();
  const firsts = (n, day) => { const out = []; for (let i = 0; i < n; i++) { const r = applyAnswer(p, 'first', day, J); p = r.progress; out.push(r); } return out; };
  let rs = firsts(4, '2026-12-12');
  check('jar: 4 first-try answers fill step 1 and move up', p.m === 4 && p.step === 2 && rs[3].stepUp && rs.every((r) => r.marble));
  rs = firsts(2, '2026-12-12');
  check('jar: the daily cap (6) stops marbles for today', p.m === 6 && p.dayM === 6);
  rs = firsts(1, '2026-12-12');
  check('jar: past the cap = a "tomorrow" marble, nothing lost', !rs[0].marble && rs[0].tomorrow && p.m === 6);
  rs = firsts(1, '2026-12-13');
  check('jar: a new day earns again; 7 ends step 2', rs[0].marble && p.m === 7 && p.step === 3 && rs[0].stepUp);
  rs = firsts(3, '2026-12-13');
  check('jar: 10 on the last step = mastered, once', p.m === 10 && p.done && rs[2].mastered && rs.filter((r) => r.mastered).length === 1);
  rs = firsts(2, '2026-12-14');
  check('jar: a full jar stays full (no more marbles, no new sticker)', p.m === 10 && rs.every((r) => !r.marble && !r.mastered && !r.tomorrow));
  let q = newProgress();
  const r1 = applyAnswer(q, 'retry', 'd', J); const r2 = applyAnswer(r1.progress, 'shown', 'd', J);
  check('jar: answers after a miss or a hint earn nothing', !r1.marble && !r2.marble && r2.progress.m === 0);
  q = applyAnswer(applyAnswer({ ...newProgress(), m: 5, step: 2 }, 'shown', 'd', J).progress, 'shown', 'd', J).progress;
  check('jar: 2 hinted in a row make the next question one step easier', questionStep(q) === 1 && q.step === 2 && q.m === 5);
  q = applyAnswer(q, 'first', 'd', J).progress;
  check('jar: one first-try answer ends the easing', questionStep(q) === 2 && q.hinted === 0);
  // property: random answers over random days never lower the marbles or the step
  const random = rng(7);
  let prog = newProgress();
  let never = true;
  let day = 0;
  for (let i = 0; i < 5000; i++) {
    if (random() < 0.05) day++;
    const out = ['first', 'retry', 'shown'][Math.floor(random() * 3)];
    const next = applyAnswer(prog, out, `2026-01-${String(1 + (day % 28)).padStart(2, '0')}`, J).progress;
    if (next.m < prog.m || next.step < prog.step || next.m > 10) never = false;
    prog = next;
  }
  check('jar: 5000 random answers never lower marbles or step', never && prog.m === 10 && prog.done);
  check('jar: no daily limit with daily null', (() => { let x = newProgress(); for (let i = 0; i < 10; i++) x = applyAnswer(x, 'first', 'd', { steps: [4, 7, 10], daily: null }).progress; return x.done; })());
  check('readProgress: garbage starts fresh', JSON.stringify(readProgress('x')) === JSON.stringify(newProgress()) && readProgress({ v: 2, m: 5 }).m === 0);
  check('readProgress: the step follows the marbles', readProgress({ v: 1, m: 7, step: 1 }).step === 3 && readProgress({ v: 1, m: 3, step: 3 }).step === 1 && readProgress({ v: 1, m: -1 }).m === 0 && readProgress({ v: 1, m: 2.5 }).m === 0);
  { const r = readProgress({ v: 1, m: 9, step: 3, done: false }, { steps: [3, 6, 8], daily: 6 });
    check('readProgress: a smaller jar (content update) clamps the marbles, never wipes them', r.m === 8 && r.step === 3 && r.done, JSON.stringify(r)); }
  { // 2-card questions: a first-try right earns only after a first-try right (a guess is right half the time)
    const two = (p, out) => applyAnswer(p, out, 'd', J, { choices: 2 });
    const a = two(newProgress(), 'first');
    check('jar, 2 cards: the very first answer earns (nothing slipped before it)', a.marble && a.progress.m === 1);
    const b = two(two(a.progress, 'shown').progress, 'first');
    check('jar, 2 cards: a first-try right just after a miss earns nothing (and takes nothing)', !b.marble && b.progress.m === 1 && !b.progress.slip);
    const c = two(b.progress, 'first');
    check('jar, 2 cards: the next first-try right earns again', c.marble && c.progress.m === 2);
    const d = applyAnswer(applyAnswer(newProgress(), 'retry', 'd', J, { choices: 3 }).progress, 'first', 'd', J, { choices: 3 });
    check('jar, 3+ cards: a first-try right always earns', d.marble && d.progress.m === 1);
    check('readProgress keeps slip', readProgress({ v: 1, m: 2, slip: true }).slip === true && readProgress({ v: 1, m: 2, slip: 'x' }).slip === false);
    // a random tapper on 2 cards (right half the time, else the hint): about a quarter of answers
    // earn, against about half before (no daily cap here, to count every one)
    const rr = rng(11); let gp = newProgress(); let earned = 0;
    for (let i = 0; i < 4000; i++) { const r = applyAnswer(gp, rr() < 0.5 ? 'first' : 'shown', 'd', { steps: [4000, 4001, 4002], daily: null }, { choices: 2 }); gp = r.progress; if (r.marble) earned++; }
    check('jar, 2 cards: a random tapper earns about 1 in 4 answers, not 1 in 2', earned > 850 && earned < 1150, `${earned} of 4000`);
  }
  const view = jarView({ m: 5 }, J);
  check('jarView: marbles per step', JSON.stringify(view) === JSON.stringify([{ step: 1, size: 4, filled: 4 }, { step: 2, size: 3, filled: 1 }, { step: 3, size: 3, filled: 0 }]));
  check('progressKey', progressKey('math', 'count-5') === 's.math.count-5');
  const seedSkills = skillsOf(content, 'math', 'seed');
  check('suggestSkill: the first skill without a full jar', suggestSkill(seedSkills, (s) => ({ done: s.id === 'count-5' })).id === 'count-10' && suggestSkill(seedSkills, () => ({ done: true })).id === 'count-5');
  check('JAR_DEFAULT matches the shipped index', JSON.stringify(JAR_DEFAULT) === JSON.stringify(INDEX.jar));
}

// ---- visits ------------------------------------------------------------------------------------------
{
  const run = (sk, n, seed, progress = newProgress()) => {
    let v = newVisit(sk, n, seed);
    const qs = [];
    for (let r = nextQuestion(sk, v, progress, pics); r; r = nextQuestion(sk, v, progress, pics)) { qs.push(r.question); v = r.visit; }
    return qs;
  };
  let repeats = 0;
  for (const sk of skills) {
    const n = content.bands.find((b) => b.id === sk.band).visit;
    for (let s = 0; s < 50; s++) {
      for (const step of [1, 2, 3]) {
        const qs = run(sk, n, seedOf(s), { ...newProgress(), step, m: [0, 4, 7][step - 1] });
        const pool = skillCases(sk, step).length;
        const keys = qs.map((q) => q.key);
        const firstPart = keys.slice(0, Math.min(pool, n));
        if (qs.length !== n || new Set(firstPart).size !== firstPart.length || qs.some((q) => q.step !== step)) repeats++;
      }
    }
  }
  check('visits: n questions, none repeated while the step has more', repeats === 0, `${repeats}`);
  // a step with fewer questions than the visit repeats them, but never the one just asked
  let twice = 0; let twiceEx = '';
  for (const sk2 of skills) {
    const n = content.bands.find((b) => b.id === sk2.band).visit;
    for (const step of [1, 2, 3]) {
      if (skillCases(sk2, step).length < 2) continue;
      for (let s = 0; s < 400; s++) {
        const keys = run(sk2, n, seedOf(s + 31), { ...newProgress(), step, m: [0, 4, 7][step - 1] }).map((q) => q.key);
        if (keys.some((k, i) => i && k === keys[i - 1])) { twice++; if (!twiceEx) twiceEx = `${sk2.id} step ${step}: ${keys.join(' ')}`; }
      }
    }
  }
  check('visits: never the same question twice in a row (steps with fewer questions than the visit)', twice === 0, `${twice}, e.g. ${twiceEx}`);
  const sk = skills[0];
  check('visits: the same seed gives the same visit', JSON.stringify(run(sk, 5, 77)) === JSON.stringify(run(sk, 5, 77)));
  check('visits: eased after 2 hinted questions', run(sk, 3, 5, { ...newProgress(), m: 5, step: 2, hinted: 2 }).every((q) => q.step === 1));
  check('visits: over after n', nextQuestion(sk, { ...newVisit(sk, 2, 1), i: 2 }, newProgress(), pics) === null);
  check('hashSeed: stable and spread', hashSeed('a', 1) === hashSeed('a', 1) && hashSeed('a', 1) !== hashSeed('a', 2));
}

// ---- every line ----------------------------------------------------------------------------------------
{
  const lines = [...ALL];
  const part = (l) => l === SAY.isIt || /^[a-z][a-z -]*,$/.test(l) || /^or [a-z][a-z -]*\?$/.test(l);
  check('allLines: every line is a sentence or a list part', lines.every((l) => part(l) || /^[A-Z].*[.!?]$/.test(l)), lines.filter((l) => !(part(l) || /^[A-Z].*[.!?]$/.test(l))).slice(0, 3).join(' | '));
  check('allLines: at most 15 words and 110 characters', lines.every((l) => l.length <= 110 && l.split(/\s+/).length <= 15));
  check('allLines: numbers are words, never digits', lines.every((l) => !/\d/.test(l)));
  check('allLines: never scolding', lines.every((l) => !SCOLD.test(l)));
  check('allLines: the number bank 0-20 in three forms', [0, 7, 20].every((n) => ALL.has(numberSay(n)) && ALL.has(numberMid(n)) && ALL.has(numberLast(n))));
  check('allLines: a few hundred clips (bounded)', lines.length > 200 && lines.length < 450, `${lines.length}`);
  const keys = new Set(collectLines(ROOT).map((l) => l.key));
  check('voice-lines.mjs collects every Loop School line', lines.every((l) => keys.has(speechKey(l))), lines.filter((l) => !keys.has(speechKey(l))).slice(0, 3).join(' | '));
}

// ---- pictures ------------------------------------------------------------------------------------------
{
  const svg = pictureSVG(pics.get('triangle'));
  check('pictureSVG: a shape picture draws its polygon', svg.startsWith('<svg') && svg.includes('<polygon points="50,12 90,84 10,84" fill="#2DBE60"/>'));
  check('pictureSVG: a token picture uses the Loop Machine art', pictureSVG(pics.get('apple')).includes('#FF4D4D'));
  check('pictureSVG: recolor and turn', (() => { const s = pictureSVG(pics.get('square'), { color: 'blue', turn: 45 }); return s.includes('#3A7BFF') && s.includes('rotate(45 50 50)'); })());
  const evil = pictureSVG({ shapes: [{ type: 'circle', cx: '1"/><script>', cy: 5, r: 3, fill: '"/><script>' }] });
  check('pictureSVG: content cannot inject markup', !evil.includes('<script') && evil.includes('cx="0"') && evil.includes('fill="#FFFFFF"'));
  check('pictureSVG: an unknown color is ignored', pictureSVG(pics.get('square'), { color: 'toString' }).includes('#FF4D4D'));
}

// ---- validator and schemas -----------------------------------------------------------------------------
{
  const vi = validateSchoolIndex(INDEX, { root: ROOT });
  const vp = validateSchoolPictures(PICTURES, { root: ROOT });
  const vs = validateSchoolSkills(MATH, { root: ROOT, file: 'data/school/math.json', seeds: 50 });
  check('validator: shipped content has no errors or warnings', [vi, vp, vs].every((r) => !r.errors.length && !r.warnings.length), [vi, vp, vs].flatMap((r) => [...r.errors, ...r.warnings]).slice(0, 3).join(' | '));
  const scold = clone(MATH); scold.skills[0].say = 'That was wrong, try again!';
  check('validator: a scolding word is an ERROR in Loop School', validateSchoolSkills(scold, { root: ROOT, seeds: 5 }).errors.some((m) => /scold/.test(m)));
  const digit = clone(MATH); digit.skills[0].say = 'Count to 5!';
  check('validator: a digit in a spoken line is an ERROR (numbers as words)', validateSchoolSkills(digit, { root: ROOT, seeds: 5 }).errors.some((m) => /digit/.test(m)));
  const other = clone(MATH); other.subject = 'reading';
  check('validator: a subject the index does not list is an ERROR', validateSchoolSkills(other, { root: ROOT, seeds: 5 }).errors.length > 0);
  check('validator: the index must name this file', validateSchoolSkills(MATH, { root: ROOT, file: 'data/school/other.json', seeds: 5 }).errors.length > 0);
  const missing = clone(INDEX); missing.subjects[0].file = 'data/school/nothing.json';
  check('validator: a ready subject whose file is missing is an ERROR', validateSchoolIndex(missing, { root: ROOT }).errors.some((m) => /does not exist/.test(m)));
  const extra = clone(PICTURES); extra.items.push({ id: 'star', kind: 'counter', name: 'star', plural: 'stars', token: 'star-yellow' });
  check('validator: a picture no skill uses warns', validateSchoolPictures(extra, { root: ROOT }).warnings.some((m) => /no skill uses/.test(m)));
  const thin = clone(MATH); thin.skills = thin.skills.filter((s) => s.band !== 'sprout' || s.id === 'add-10');
  check('validator: a band with under 3 skills warns', validateSchoolSkills(thin, { root: ROOT, seeds: 5 }).warnings.some((m) => /band sprout/.test(m)));
  { // validate.mjs: the subject files the app loads come from index.json, not a hard-coded list
    const two = clone(INDEX);
    two.subjects.push({ id: 'reading', name: 'Reading', status: 'ready', file: 'data/school/reading.json', say: 'Reading!' }, { id: 'science', name: 'Science', status: 'hidden', file: 'data/school/science.json', say: 'Science!' });
    const docs = new Map([['data/school/index.json', two]]);
    const loaded = placeLoaded(contentPlace('data/school/reading.json'), docs);
    check('validate.mjs: a ready subject file counts as loaded, a hidden one does not', loaded.includes('data/school/reading.json') && loaded.includes('data/school/math.json') && !loaded.includes('data/school/science.json'), loaded.join());
    check('validate.mjs: schoolLoaded of the shipped index', schoolLoaded(INDEX).join() === 'data/school/math.json');
  }
  const schema = (n) => read(`schemas/${n}.schema.json`);
  check('schema: index conforms', checkSchema(schema('school-index'), INDEX).length === 0, checkSchema(schema('school-index'), INDEX).join(' | '));
  check('schema: pictures conform', checkSchema(schema('school-pictures'), PICTURES).length === 0, checkSchema(schema('school-pictures'), PICTURES).join(' | '));
  check('schema: math conforms', checkSchema(schema('school-skills'), MATH).length === 0, checkSchema(schema('school-skills'), MATH).join(' | '));
  check('schema: an unknown step key is rejected', checkSchema(schema('school-skills'), (() => { const d = clone(MATH); d.skills[0].steps[0].widht = 3; return d; })()).length > 0);
  check('schema: format ids', schema('school-index').properties.schema.const === FORMATS.index && schema('school-pictures').properties.schema.const === FORMATS.pictures && schema('school-skills').properties.schema.const === FORMATS.skills);
  check('schema: gen enum matches the generators', JSON.stringify(schema('school-skills').$defs.skill.properties.gen.enum) === JSON.stringify(GEN_IDS));
}

console.log(`${failed ? 'FAILED' : 'PASSED'}: ${passed} passed, ${failed} failed (${SEEDS} seeds per skill step)`);
process.exit(failed ? 1 : 0);
