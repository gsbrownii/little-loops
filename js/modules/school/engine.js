// Loop School — questions, visits, the miss ladder and the line list (PURE, no DOM). This is the
// API the practice screen uses; tools/validate-school.mjs, tools/test-school.mjs and
// tools/voice-lines.mjs use the same functions.
//
// A question (makeQuestion) is plain data the screen draws:
//   { v, subject, skill, gen, kind, step, seed, key,
//     scene,     what to draw above the answers (type: group | two-groups | take-away |
//                two-groups-compare | shapes | pattern | sequence | ten-frame | numbers | line | tens)
//     ask,       the instruction as fixed line parts: ctx.instruct(q.ask)
//     choices,   [{ value, card: 'number' | 'group' | 'picture' | 'marker', ...card fields }] in
//                display order (2-4; group cards carry picture + count, picture cards turn + color)
//     answer,    the value of the one right card
//     hint,      { cue, say }: what the hint shows (cue) and says
//     explain }  parts said once the answer is found ("Two and three make five!")
// Numbers are always shown as numerals plus objects (dots, a ten-frame, cubes) by the screen.
import { GENERATORS } from './generators.js';
import { MAX_NUMBER, numberSay, numberMid, numberLast, inNumberRange } from './numbers.js';
import { SAY, sayLines, numberLines, nameSay, nameMid, nameLast, howMany, whichShape } from './lines.js';
import { rng, hashSeed } from './rng.js';
import { questionStep } from './progress.js';

export const QUESTION_VERSION = 1;

/**
 * One question of `skill` at `step` (1-based), fully decided by `seed`. `avoid` = case keys asked
 * already, oldest first: they are skipped while another case is left (a visit never repeats a
 * question while it can help it); once every case was asked, any case but the last one asked
 * (never the same question twice in a row when the step has 2 or more).
 */
export function makeQuestion(skill, step, seed, pics, { subject = 'math', avoid = [] } = {}) {
  const g = GENERATORS[skill.gen];
  const st = skill.steps[step - 1];
  const random = rng(seed);
  const all = g.cases(st, skill);
  const fresh = all.filter((c) => !avoid.includes(g.key(c)));
  const notLast = all.filter((c) => g.key(c) !== avoid[avoid.length - 1]);
  const pool = fresh.length ? fresh : notLast.length ? notLast : all;
  const c = pool[Math.floor(random() * pool.length)];
  const body = g.build(c, st, skill, random, pics);
  return {
    v: QUESTION_VERSION, subject, skill: skill.id, gen: skill.gen, kind: g.kind, step, seed: seed >>> 0, key: g.key(c),
    scene: body.scene, ask: body.ask, choices: body.choices, answer: body.answer, hint: body.hint, explain: body.explain,
  };
}

// ---- visits --------------------------------------------------------------------------------------
/** A visit of `n` questions (the band's `visit`); save it to resume, it is plain data. */
export function newVisit(skill, n, seed) {
  return { v: 1, skill: skill.id, seed: seed >>> 0, n, i: 0, used: [] };
}

/**
 * The next question of a visit, made at questionStep(progress) (one easier after 2 hinted
 * questions in a row). Returns { question, visit } with the visit moved on, or null when the
 * visit is over. A question never repeats one from the same visit while the step has another;
 * a step with fewer questions than the visit repeats them (with new pictures and order), never
 * the one just asked.
 */
export function nextQuestion(skill, visit, progress, pics, { subject = 'math' } = {}) {
  if (visit.i >= visit.n) return null;
  const question = makeQuestion(skill, questionStep(progress), hashSeed(visit.seed, visit.i), pics, { subject, avoid: visit.used });
  return { question, visit: { ...visit, i: visit.i + 1, used: [...visit.used, question.key] } };
}

// ---- answers and misses --------------------------------------------------------------------------
/**
 * Work the answer out again from what the screen shows (a different route from the generator),
 * or null when the question cannot be solved from its scene. Used by tests and the validator.
 */
export function solve(q) {
  const s = q.scene || {};
  const vals = (q.choices || []).map((c) => c.value);
  switch (s.type) {
    case 'group': return s.count;
    case 'two-groups': return s.a + s.b;
    case 'take-away': return s.start - s.away;
    case 'ten-frame': return 10 - s.filled;
    case 'tens': return 10 * s.tens + s.ones;
    case 'line': return s.target;
    case 'shapes': return s.target;
    case 'two-groups-compare': {
      const counts = q.choices.map((c) => c.count);
      const want = s.ask === 'more' ? Math.max(...counts) : Math.min(...counts);
      const hits = q.choices.filter((c) => c.count === want);
      return hits.length === 1 ? hits[0].value : null;
    }
    case 'numbers': {
      const big = s.ask === 'bigger' || s.ask === 'biggest';
      return big ? Math.max(...vals) : Math.min(...vals);
    }
    case 'sequence': {
      const i = s.numbers.indexOf(null);
      if (i < 0) return null;
      return i > 0 ? s.numbers[i - 1] + 1 : s.numbers[i + 1] - 1;
    }
    case 'pattern': {
      // the shortest repeat that fits everything shown; the "?" continues it
      const items = s.items.slice(0, -1);
      for (let p = 1; p <= items.length / 2; p++) {
        if (items.every((v, i) => i < p || v === items[i - p])) return items[items.length - p];
      }
      return null;
    }
    default: return null;
  }
}

/** Problems with a made question (empty = a valid, unambiguous question). */
export function checkQuestion(q) {
  const p = [];
  const ch = Array.isArray(q.choices) ? q.choices : [];
  if (ch.length < 2 || ch.length > 4) p.push(`has ${ch.length} choices (2-4)`);
  const vals = ch.map((c) => c.value);
  if (new Set(vals).size !== vals.length) p.push(`choices repeat: ${vals.join(', ')}`);
  const right = vals.filter((v) => v === q.answer).length;
  if (right !== 1) p.push(`${right} choices are the answer ${q.answer}`);
  const solved = solve(q);
  if (solved !== q.answer) p.push(`the scene gives ${solved}, not the answer ${q.answer}`);
  for (const c of ch) {
    if ((c.card === 'number' || c.card === 'marker') && !inNumberRange(c.value)) p.push(`choice ${c.value} is not a whole number 0-${MAX_NUMBER}`);
    if (c.card === 'group' && !(Number.isInteger(c.count) && c.count >= 1 && c.count <= 10)) p.push(`a group of ${c.count}`);
  }
  if (q.scene && q.scene.type === 'line') {
    const m = [...vals].sort((a, b) => a - b);
    for (let i = 1; i < m.length; i++) if (m[i] - m[i - 1] < q.scene.gap) p.push(`markers ${m[i - 1]} and ${m[i]} are closer than ${q.scene.gap}`);
    if (m.some((v) => v > q.scene.to)) p.push('a marker is off the line');
    // a marker over a printed number gives the answer away by elimination
    const onLabel = m.filter((v) => q.scene.labels.includes(v));
    if (onLabel.length) p.push(`marker(s) ${onLabel.join(', ')} sit on a labeled spot`);
  }
  const nums = sceneNumbers(q.scene);
  if (nums.some((n) => !inNumberRange(n))) p.push(`the scene shows a number outside 0-${MAX_NUMBER}: ${nums.join(', ')}`);
  for (const k of ['ask', 'explain']) if (!Array.isArray(q[k]) || !q[k].length || !q[k].every((t) => typeof t === 'string' && t.trim())) p.push(`${k} must be a list of lines`);
  if (!q.hint || !Array.isArray(q.hint.say) || !q.hint.say.length || typeof q.hint.cue !== 'string') p.push('hint must be { cue, say }');
  return p;
}

function sceneNumbers(s) {
  if (!s) return [];
  switch (s.type) {
    case 'group': return [s.count];
    case 'two-groups': return [s.a, s.b, s.a + s.b];
    case 'take-away': return [s.start, s.away];
    case 'ten-frame': return [s.filled];
    case 'tens': return [10 * s.tens + s.ones];
    case 'sequence': return s.numbers.filter((n) => n !== null);
    case 'line': return [s.from, s.to, s.target, ...s.labels];
    default: return [];
  }
}

/**
 * The miss ladder (never a failure screen). `missed` = the values tapped wrongly so far in this
 * question, this one included. 1st miss: a gentle try-again line, the tapped card grays out but
 * stays. 2nd miss, or a miss that leaves only the answer (any 2-choice question): the hint shows
 * the way (q.hint.cue) and the answer glows; the child then taps it. Returns
 * { action: 'retry' | 'show', say: [parts], cue, glow }.
 */
export function missResponse(q, missed) {
  const left = q.choices.filter((c) => !missed.includes(c.value)).length;
  if (missed.length >= 2 || left <= 1) return { action: 'show', say: [...q.hint.say, SAY.tapGlow], cue: q.hint.cue, glow: q.answer };
  return { action: 'retry', say: [SAY.retry[(Math.max(1, missed.length) - 1) % SAY.retry.length]], cue: null, glow: null };
}

/** What a card says when tapped ("Seven!", "Triangle!"), or null (groups and markers say nothing). */
export function cardLine(card, pics) {
  if (card.card === 'number') return numberSay(card.value);
  if (card.card === 'picture') return pics.get(card.value) ? nameSay(pics.get(card.value)) : null;
  return null;
}

/** Read-aloud of the cards as parts: ['Is it', 'six,', 'or seven?'] ([] for groups and markers). */
export function choiceParts(q, pics) {
  const ch = q.choices;
  if (!ch.every((c) => c.card === 'number' || c.card === 'picture')) return [];
  const mid = (c) => (c.card === 'number' ? numberMid(c.value) : nameMid(pics.get(c.value)));
  const last = (c) => (c.card === 'number' ? numberLast(c.value) : nameLast(pics.get(c.value)));
  return [SAY.isIt, ...ch.slice(0, -1).map(mid), last(ch[ch.length - 1])];
}

/** Every line this question can say: ask, misses, hint, explain, card taps, read-aloud, counting. */
export function questionLines(q, pics) {
  const out = [...q.ask, ...SAY.retry, ...q.hint.say, SAY.tapGlow, ...q.explain, ...choiceParts(q, pics)];
  for (const c of q.choices) { const l = cardLine(c, pics); if (l) out.push(l); }
  const most = q.kind === 'count' ? Math.max(0, ...sceneNumbers(q.scene)) : 0;
  for (let n = 1; n <= Math.min(most, MAX_NUMBER); n++) out.push(numberSay(n)); // counting aloud
  return out;
}

// ---- every spoken line -------------------------------------------------------------------------
/** Every line one skill can say, over every case of every step and every picture. */
export function skillLines(skill, pics) {
  const g = GENERATORS[skill.gen];
  const out = [skill.say];
  skill.steps.forEach((st) => { for (const c of g.cases(st, skill)) out.push(...g.lines(c, st, skill, pics)); });
  return out;
}

/**
 * Every line Loop School can say, for the voice pack (tools/voice-lines.mjs) and the tests:
 * the SAY table, the number bank 0..MAX_NUMBER in its three forms, band / subject lines, picture
 * names and their questions, and every skill's lines. `content` comes from prepareContent().
 */
export function allLines(content) {
  const out = new Set([...sayLines(SAY), ...numberLines(MAX_NUMBER)]);
  const add = (t) => { if (typeof t === 'string' && t.trim()) out.add(t); };
  if (!content) return [...out].sort();
  for (const b of content.bands) add(b.say);
  for (const s of content.subjects) add(s.say);
  for (const pic of content.pics.values()) {
    add(nameSay(pic)); add(nameMid(pic)); add(nameLast(pic));
    if (pic.kind === 'counter') add(howMany(pic));
    if (pic.kind === 'shape') add(whichShape(pic));
    add(pic.fact);
  }
  for (const s of content.subjects) for (const sk of s.skills) skillLines(sk, content.pics).forEach(add);
  return [...out].sort();
}
