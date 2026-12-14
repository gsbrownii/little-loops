// Loop School — the math question generators (PURE, no DOM). Shared with
// tools/validate-school.mjs and tools/test-school.mjs, so the screens, the validator and the
// tests always agree.
//
// A skill in data/school/math.json names one generator (`gen`) and gives it 3 `steps` of
// settings (docs/CONTENT-FORMAT.md section 11). Each generator:
//   kind      how the child answers: 'count' (objects can be tapped to count aloud, then a number
//             card is picked), 'choose' (tap one of 2-4 cards), 'numberline' (tap one of 3-4
//             markers on a number line; never a tick per number: 64 px markers must fit)
//   card      what the answer cards show: 'number' | 'group' | 'picture' | 'marker'
//   needs     what the skill's `objects` must be: 'counters' (pictures with a plural), or null
//   checkStep(step, skill, ctx)  problems with one step's settings (empty = fine)
//   cases(step, skill)           EVERY question the step can ask, as small case objects; a question
//                                is one case plus pictures and the shuffle picked by the seed. The
//                                validator proves each case has enough distractors, so every seed
//                                works (not just the seeds a test happened to try).
//   key(c)                       the case's identity (a visit avoids repeating one)
//   distractors(c, step, skill)  the wrong answers it may use, best (most plausible) tier first
//   build(c, step, skill, random, pics)  { scene, ask, hint, explain, choices, answer }
//   lines(c, step, skill, pics)  every line this case can say, under any seed
// Numbers stay within 0..MAX_NUMBER (20): every one is a recorded clip (numbers.js).
import { MAX_NUMBER, numberSay, numberMid } from './numbers.js';
import { SAY, howMany, whichShape, whereGoes, factAdd, factSub, nameSay, nameMid, nameLast } from './lines.js';
import { shuffle } from './rng.js';

const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const isRange = (r, lo, hi) => Array.isArray(r) && r.length === 2 && isInt(r[0], lo, hi) && isInt(r[1], lo, hi) && r[0] <= r[1];
const span = (lo, hi) => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
const pick = (list, random) => list[Math.floor(random() * list.length)];
const choicesOk = (n, lo = 2, hi = 4) => isInt(n, lo, hi);
const subsetOf = (v, allowed) => Array.isArray(v) && v.length > 0 && new Set(v).size === v.length && v.every((x) => allowed.includes(x));

/** The shapes a turned / recolored shape card may take (Loop Machine colors). */
export const SHAPE_COLORS = ['red', 'blue', 'yellow', 'green', 'purple', 'orange'];
export const SHAPE_TURNS = [0, 15, 30, 45];
/** Shapes that are easy to mix up: offered first as distractors. */
const CONFUSED = { square: ['rectangle'], rectangle: ['square'], hexagon: ['circle'], circle: ['hexagon'], triangle: [] };
/** Pattern units: letters stand for different pictures. */
export const PATTERN_UNITS = ['AB', 'AAB', 'ABB', 'ABC'];
export const TAP_PX = 64;
/** The narrowest scene the number line proof covers: a 320 px wide phone minus the practice
 *  screen's padding (practice.js PAD, 8 px each side). */
export const LINE_MIN_W = 320 - 2 * 8;
/** Room kept past each end of the line (the rule's 10 px overhang and half an end label). */
export const LINE_EDGE = 16;
/**
 * The length (px) of a 0..`to` line drawn in a scene `w` px wide. scene.js draws exactly this, and
 * checkStep proves markers `gap` apart are a tap target apart at LINE_MIN_W, so the two can never
 * drift. Markers are never on 0 or `to` (both are always labeled, and labeled spots are never a
 * marker), so the nearest a marker gets to an end is one number in; its 64 px head may hang past
 * the end by TAP/2 - L/to, which the scene must leave room for.
 */
export function lineLength(w, to) {
  const flat = w - 2 * LINE_EDGE;
  const L = TAP_PX / 2 - flat / to <= LINE_EDGE ? flat : (w - TAP_PX) / (1 - 2 / to);
  return Math.max(0, Math.min(760, Math.floor(L)));
}
/** The shortest line the proof allows for: lineLength(LINE_MIN_W, to). */
export const lineMinPx = (to) => lineLength(LINE_MIN_W, to);
export const LINE_ENDS = [10, 20];
/** Most cases one step may have (a bigger range is a sign of a typo). */
export const MAX_CASES = 5000;

/** Wrong answers from tiers of candidates: integers in [lo, hi], not the answer, no repeats. */
function numberTiers(answer, tiers, lo, hi) {
  const seen = new Set([answer]);
  return tiers.map((tier) => tier.filter((v) => {
    if (!isInt(v, lo, hi) || seen.has(v)) return false;
    seen.add(v);
    return true;
  }));
}

/** Pick `need` wrong answers, the most plausible tier first (random inside a tier). */
export function pickDistractors(tiers, need, random) {
  const out = [];
  for (const tier of tiers) {
    for (const v of shuffle(tier, random)) {
      if (out.length >= need) return out;
      out.push(v);
    }
  }
  return out;
}

/** Number cards: the answer plus wrong answers, shuffled. */
function numberChoices(answer, tiers, n, random) {
  const values = shuffle([answer, ...pickDistractors(tiers, n - 1, random)], random);
  return values.map((value) => ({ value, card: 'number' }));
}

const numbersUpTo = (n) => span(0, Math.min(n, MAX_NUMBER)).map(numberSay);
/** The count hint's spoken part: "One!", "Two!", ... up to n (in time with the number badges). */
const countAloud = (n) => span(1, Math.min(n, MAX_NUMBER)).map(numberSay);

function counterLines(skill, pics) {
  return (skill.objects || []).map((id) => pics.get(id)).filter(Boolean).map(howMany);
}

// =================================================================================================
export const GENERATORS = {
  // How many? A group of one kind of picture (in rows, a ten-frame or scattered).
  count: {
    kind: 'count', card: 'number', needs: 'counters', stepKeys: ['range', 'choices', 'layout'],
    checkStep(st) {
      const p = [];
      if (!isRange(st.range, 1, MAX_NUMBER)) p.push(`range must be [min, max] objects, 1-${MAX_NUMBER}`);
      if (!choicesOk(st.choices)) p.push('choices must be 2-4');
      if (st.layout !== undefined && !['rows', 'frame', 'scatter'].includes(st.layout)) p.push('layout must be "rows", "frame" or "scatter"');
      if (st.layout === 'frame' && isRange(st.range, 1, MAX_NUMBER) && st.range[1] > 10) p.push('a ten-frame holds at most 10');
      return p;
    },
    cases: (st) => span(st.range[0], st.range[1]).map((count) => ({ count })),
    key: (c) => `count:${c.count}`,
    distractors: (c) => numberTiers(c.count, [[c.count - 1, c.count + 1], [c.count - 2, c.count + 2], [c.count + 3, c.count - 3]], 1, MAX_NUMBER),
    build(c, st, skill, random, pics) {
      const picture = pick(skill.objects, random);
      return {
        scene: { type: 'group', picture, count: c.count, layout: st.layout || 'rows' },
        ask: [howMany(pics.get(picture))],
        hint: { cue: 'count-all', say: [SAY.hint.countAll, ...countAloud(c.count)] },
        explain: [numberSay(c.count)],
        choices: numberChoices(c.count, this.distractors(c), st.choices, random),
        answer: c.count,
      };
    },
    lines: (c, st, skill, pics) => [...counterLines(skill, pics), SAY.hint.countAll, ...numbersUpTo(c.count)],
  },

  // Which group has more (or fewer)? Two groups of the same picture, never the same size.
  more: {
    kind: 'choose', card: 'group', needs: 'counters', stepKeys: ['range', 'choices', 'ask', 'minDiff'],
    checkStep(st) {
      const p = [];
      if (!isRange(st.range, 1, 10)) p.push('range must be [min, max] objects per group, 1-10');
      if (st.choices !== 2) p.push('choices must be 2 (the two groups)');
      if (!subsetOf(st.ask, ['more', 'fewer'])) p.push('ask must list "more" and/or "fewer"');
      if (st.minDiff !== undefined && !isInt(st.minDiff, 1, 9)) p.push('minDiff must be 1-9');
      return p;
    },
    cases(st) {
      const out = [];
      const min = st.minDiff || 1;
      for (const a of span(st.range[0], st.range[1])) {
        for (const b of span(st.range[0], st.range[1])) {
          if (Math.abs(a - b) < min) continue;
          for (const ask of st.ask) out.push({ a, b, ask });
        }
      }
      return out;
    },
    key: (c) => `more:${c.a}-${c.b}:${c.ask}`,
    distractors: () => [[0, 1]], // the other group (one of two; checked by the proof)
    build(c, st, skill, random) {
      const picture = pick(skill.objects, random);
      const more = c.ask === 'more';
      return {
        scene: { type: 'two-groups-compare', picture, ask: c.ask },
        ask: [more ? SAY.ask.moreGroup : SAY.ask.fewerGroup],
        hint: { cue: 'match', say: [more ? SAY.hint.matchMore : SAY.hint.matchFewer] },
        explain: [more ? SAY.explain.more : SAY.explain.fewer],
        choices: [{ value: 0, card: 'group', picture, count: c.a }, { value: 1, card: 'group', picture, count: c.b }],
        answer: (more ? c.a > c.b : c.a < c.b) ? 0 : 1,
      };
    },
    lines: (c) => (c.ask === 'more' ? [SAY.ask.moreGroup, SAY.hint.matchMore, SAY.explain.more] : [SAY.ask.fewerGroup, SAY.hint.matchFewer, SAY.explain.fewer]),
  },

  // Which one is a triangle? Shape pictures, recolored on every step (so a color never stands in
  // for a shape); on a `turn` step they are also turned.
  shapes: {
    kind: 'choose', card: 'picture', needs: null, stepKeys: ['shapes', 'choices', 'turn'],
    checkStep(st, skill, ctx) {
      const p = [];
      if (!Array.isArray(st.shapes) || st.shapes.length < 2 || new Set(st.shapes).size !== st.shapes.length) p.push('shapes must list 2 or more different shape pictures');
      else {
        for (const id of st.shapes) {
          const pic = ctx.pics.get(id);
          if (!pic) p.push(`shape "${id}" is not in data/school/pictures.json`);
          else if (pic.kind !== 'shape') p.push(`"${id}" is a ${pic.kind}, not a shape picture`);
          else if (!Object.hasOwn(CONFUSED, id)) p.push(`"${id}" is not a shape this generator knows (${Object.keys(CONFUSED).join(', ')})`);
        }
      }
      if (!choicesOk(st.choices)) p.push('choices must be 2-4');
      else if (Array.isArray(st.shapes) && st.choices > st.shapes.length) p.push('choices cannot be more than the shapes listed');
      if (st.turn !== undefined && typeof st.turn !== 'boolean') p.push('turn must be true or false');
      return p;
    },
    cases: (st) => st.shapes.map((shape) => ({ shape })),
    key: (c) => `shapes:${c.shape}`,
    distractors(c, st) {
      const others = st.shapes.filter((s) => s !== c.shape);
      const near = others.filter((s) => (CONFUSED[c.shape] || []).includes(s));
      return [near, others.filter((s) => !near.includes(s))];
    },
    build(c, st, skill, random, pics) {
      const values = shuffle([c.shape, ...pickDistractors(this.distractors(c, st), st.choices - 1, random)], random);
      const colors = shuffle(SHAPE_COLORS, random);
      const pic = pics.get(c.shape);
      return {
        scene: { type: 'shapes', target: c.shape },
        ask: [whichShape(pic)],
        // the hint is the target's own fact ("A circle is round. It has no corners!"); the cards'
        // sides and corners pulse (practice.js, cue 'shape')
        hint: { cue: 'shape', say: [pic.fact || nameSay(pic)] },
        explain: [pic.fact || nameSay(pic)],
        choices: values.map((value, i) => ({
          value, card: 'picture',
          turn: st.turn ? pick(SHAPE_TURNS, random) : 0,
          color: colors[i],
        })),
        answer: c.shape,
      };
    },
    lines(c, st, skill, pics) {
      const pic = pics.get(c.shape);
      return [whichShape(pic), pic.fact || nameSay(pic), ...st.shapes.flatMap((id) => [nameSay(pics.get(id)), nameMid(pics.get(id)), nameLast(pics.get(id))])];
    },
  },

  // What comes next in the pattern? Two full repeats of the unit are always shown.
  pattern: {
    kind: 'choose', card: 'picture', needs: 'counters', stepKeys: ['units', 'choices'],
    checkStep(st, skill) {
      const p = [];
      if (!subsetOf(st.units, PATTERN_UNITS)) p.push(`units must list some of ${PATTERN_UNITS.join(', ')}`);
      if (!choicesOk(st.choices, 2, 3)) p.push('choices must be 2-3');
      const letters = Array.isArray(st.units) ? Math.max(0, ...st.units.map((u) => new Set(u).size)) : 0;
      if (Array.isArray(skill.objects) && skill.objects.length < Math.max(letters, st.choices || 0)) p.push(`needs at least ${Math.max(letters, st.choices || 0)} objects`);
      return p;
    },
    cases: (st) => st.units.flatMap((unit) => span(0, unit.length - 1).map((k) => ({ unit, k }))),
    key: (c) => `pattern:${c.unit}:${c.k}`,
    // tiers of LETTERS: another letter of the unit first, then a picture not in the pattern
    distractors(c) {
      const letters = [...new Set(c.unit)];
      return [letters.filter((l) => l !== c.unit[c.k]), ['X']];
    },
    build(c, st, skill, random, pics) {
      const letters = [...new Set(c.unit)];
      const objs = shuffle(skill.objects, random);
      const of = Object.fromEntries(letters.map((l, i) => [l, objs[i]]));
      const extras = objs.slice(letters.length);
      const L = c.unit.length;
      const items = span(0, 2 * L + c.k - 1).map((i) => of[c.unit[i % L]]);
      const answer = of[c.unit[c.k]];
      const others = letters.filter((l) => l !== c.unit[c.k]).map((l) => of[l]);
      const values = shuffle([answer, ...pickDistractors([others, extras], st.choices - 1, random)], random);
      return {
        scene: { type: 'pattern', items: [...items, null] },
        ask: [SAY.ask.pattern],
        // "Say the pattern with me!", then the voice says it: "apple, fish, apple, fish,"
        hint: { cue: 'pattern', say: [SAY.hint.pattern, ...items.map((id) => nameMid(pics.get(id)))] },
        explain: [SAY.explain.pattern],
        choices: values.map((value) => ({ value, card: 'picture', turn: 0, color: null })),
        answer,
      };
    },
    lines: (c, st, skill, pics) => [SAY.ask.pattern, SAY.hint.pattern, SAY.explain.pattern,
      ...skill.objects.flatMap((id) => [nameSay(pics.get(id)), nameMid(pics.get(id)), nameLast(pics.get(id))])],
  },

  // What number comes next / before / is missing? Four numbers in a row, one is a "?".
  sequence: {
    kind: 'choose', card: 'number', needs: null, stepKeys: ['range', 'choices', 'ask'],
    checkStep(st) {
      const p = [];
      if (!isRange(st.range, 0, MAX_NUMBER) || st.range[1] - st.range[0] < 3) p.push(`range must be [min, max] within 0-${MAX_NUMBER}, at least 4 numbers wide`);
      if (!choicesOk(st.choices)) p.push('choices must be 2-4');
      if (!subsetOf(st.ask, ['next', 'before', 'missing'])) p.push('ask must list some of "next", "before", "missing"');
      return p;
    },
    cases(st) {
      const out = [];
      for (let s = st.range[0]; s + 3 <= st.range[1]; s++) {
        for (const ask of st.ask) {
          if (ask === 'next') out.push({ start: s, ask, hole: 3 });
          if (ask === 'before') out.push({ start: s, ask, hole: 0 });
          if (ask === 'missing') out.push({ start: s, ask, hole: 1 }, { start: s, ask, hole: 2 });
        }
      }
      return out;
    },
    key: (c) => `sequence:${c.start}:${c.hole}`,
    distractors(c) {
      const a = c.start + c.hole;
      return numberTiers(a, [[a - 1, a + 1], [a - 2, a + 2], [a + 3, a - 3]], 0, MAX_NUMBER);
    },
    build(c, st, skill, random) {
      const answer = c.start + c.hole;
      const numbers = span(c.start, c.start + 3).map((n, i) => (i === c.hole ? null : n));
      return {
        scene: { type: 'sequence', numbers },
        // the row is read aloud too, so a child who cannot read teen numerals hears it:
        // "What number comes before? blank, fifteen, sixteen, seventeen,"
        ask: [SAY.ask[c.ask], ...numbers.map((n) => (n === null ? SAY.blank : numberMid(n)))],
        // "Count up, one at a time!", then the voice counts the row up: "Fourteen! Fifteen! ..."
        hint: { cue: 'count-up', say: [SAY.hint.countUp, ...span(c.start, c.start + 3).map(numberSay)] },
        explain: [numberSay(answer)],
        choices: numberChoices(answer, this.distractors(c), st.choices, random),
        answer,
      };
    },
    lines: (c) => [SAY.ask[c.ask], SAY.blank, SAY.hint.countUp, ...span(c.start, c.start + 3).flatMap((n) => [numberMid(n), numberSay(n)])],
  },

  // Two groups: how many in all? (addends >= 1, the sum in `range`)
  add: {
    kind: 'count', card: 'number', needs: 'counters', stepKeys: ['range', 'choices'],
    checkStep(st) {
      const p = [];
      if (!isRange(st.range, 2, MAX_NUMBER)) p.push(`range must be [min, max] sums, 2-${MAX_NUMBER}`);
      if (!choicesOk(st.choices)) p.push('choices must be 2-4');
      return p;
    },
    cases(st) {
      const out = [];
      for (let a = 1; a < st.range[1]; a++) for (let b = 1; a + b <= st.range[1]; b++) if (a + b >= st.range[0]) out.push({ a, b });
      return out;
    },
    key: (c) => `add:${c.a}+${c.b}`,
    distractors(c) {
      const s = c.a + c.b;
      return numberTiers(s, [[s - 1, s + 1], [s - 2, s + 2, c.a, c.b], [s + 3, s - 3]], 1, MAX_NUMBER);
    },
    build(c, st, skill, random, pics) {
      const picture = pick(skill.objects, random);
      return {
        scene: { type: 'two-groups', picture, a: c.a, b: c.b },
        ask: [SAY.ask.inAll],
        hint: { cue: 'count-all', say: [SAY.hint.countAll, ...countAloud(c.a + c.b)] },
        explain: [factAdd(c.a, c.b)],
        choices: numberChoices(c.a + c.b, this.distractors(c), st.choices, random),
        answer: c.a + c.b,
      };
    },
    lines: (c) => [SAY.ask.inAll, SAY.hint.countAll, factAdd(c.a, c.b), ...numbersUpTo(c.a + c.b)],
  },

  // Some go away: how many are left? (start in `range`; zero: true allows "none left")
  sub: {
    kind: 'count', card: 'number', needs: 'counters', stepKeys: ['range', 'choices', 'zero'],
    checkStep(st) {
      const p = [];
      if (!isRange(st.range, 2, MAX_NUMBER)) p.push(`range must be [min, max] starting numbers, 2-${MAX_NUMBER}`);
      if (!choicesOk(st.choices)) p.push('choices must be 2-4');
      if (st.zero !== undefined && typeof st.zero !== 'boolean') p.push('zero must be true or false');
      return p;
    },
    cases(st) {
      const out = [];
      for (let a = st.range[0]; a <= st.range[1]; a++) for (let b = 1; b <= (st.zero ? a : a - 1); b++) out.push({ a, b });
      return out;
    },
    key: (c) => `sub:${c.a}-${c.b}`,
    distractors(c, st) {
      const d = c.a - c.b;
      return numberTiers(d, [[d - 1, d + 1], [d - 2, d + 2, c.b, c.a], [c.a + c.b, d + 3, d - 3]], st && st.zero ? 0 : 1, MAX_NUMBER);
    },
    build(c, st, skill, random) {
      const picture = pick(skill.objects, random);
      return {
        scene: { type: 'take-away', picture, start: c.a, away: c.b },
        ask: [SAY.ask.left],
        // none left (zero steps): the voice says "Zero!" instead of counting
        hint: { cue: 'count-left', say: [SAY.hint.countLeft, ...(c.a > c.b ? countAloud(c.a - c.b) : [numberSay(0)])] },
        explain: [factSub(c.a, c.b)],
        choices: numberChoices(c.a - c.b, this.distractors(c, st), st.choices, random),
        answer: c.a - c.b,
      };
    },
    lines: (c) => [SAY.ask.left, SAY.hint.countLeft, factSub(c.a, c.b), ...numbersUpTo(c.a)],
  },

  // A ten-frame with some dots: how many more make ten?
  maketen: {
    kind: 'choose', card: 'number', needs: null, stepKeys: ['range', 'choices'],
    checkStep(st) {
      const p = [];
      if (!isRange(st.range, 1, 9)) p.push('range must be [min, max] filled spots, 1-9');
      if (!choicesOk(st.choices)) p.push('choices must be 2-4');
      return p;
    },
    cases: (st) => span(st.range[0], st.range[1]).map((filled) => ({ filled })),
    key: (c) => `maketen:${c.filled}`,
    distractors(c) {
      const a = 10 - c.filled;
      return numberTiers(a, [[a - 1, a + 1], [c.filled, a - 2, a + 2], [a + 3, a - 3]], 1, 10);
    },
    build(c, st, skill, random) {
      const answer = 10 - c.filled;
      return {
        scene: { type: 'ten-frame', filled: c.filled },
        ask: [SAY.ask.makeTen],
        hint: { cue: 'empty-spots', say: [SAY.hint.emptySpots] },
        explain: [factAdd(c.filled, answer)],
        choices: numberChoices(answer, this.distractors(c), st.choices, random),
        answer,
      };
    },
    lines: (c) => [SAY.ask.makeTen, SAY.hint.emptySpots, factAdd(c.filled, 10 - c.filled), ...numbersUpTo(10)],
  },

  // Which number is bigger / smaller (2 cards) or the biggest / smallest (3-4 cards)?
  compare: {
    kind: 'choose', card: 'number', needs: null, stepKeys: ['range', 'choices', 'ask', 'spread'],
    checkStep(st) {
      const p = [];
      if (!isRange(st.range, 0, MAX_NUMBER)) p.push(`range must be [min, max] within 0-${MAX_NUMBER}`);
      if (!choicesOk(st.choices)) p.push('choices must be 2-4');
      const asks = st.choices === 2 ? ['bigger', 'smaller'] : ['biggest', 'smallest'];
      if (!subsetOf(st.ask, asks)) p.push(`with ${st.choices} choices, ask must list some of ${asks.join(', ')}`);
      if (!isInt(st.spread, Math.max(1, (st.choices || 2) - 1), MAX_NUMBER)) p.push('spread (biggest minus smallest number shown) must be at least choices - 1');
      return p;
    },
    cases(st) {
      const out = [];
      const nums = span(st.range[0], st.range[1]);
      const walk = (from, picked) => {
        if (picked.length === st.choices) {
          if (picked[picked.length - 1] - picked[0] <= st.spread) for (const ask of st.ask) out.push({ nums: picked, ask });
          return;
        }
        for (let i = from; i < nums.length; i++) {
          if (picked.length && nums[i] - picked[0] > st.spread) break;
          walk(i + 1, [...picked, nums[i]]);
        }
      };
      walk(0, []);
      return out;
    },
    key: (c) => `compare:${c.nums.join('-')}:${c.ask}`,
    distractors: (c) => [c.nums.filter((n) => n !== compareAnswer(c))],
    build(c, st, skill, random) {
      const answer = compareAnswer(c);
      const big = c.ask === 'bigger' || c.ask === 'biggest';
      return {
        scene: { type: 'numbers', ask: c.ask },
        ask: [SAY.ask[c.ask]],
        hint: { cue: 'dots', say: [big ? SAY.hint.moreDots : SAY.hint.fewerDots] },
        explain: [numberSay(answer)],
        choices: shuffle(c.nums, random).map((value) => ({ value, card: 'number' })),
        answer,
      };
    },
    lines: (c) => [SAY.ask[c.ask], c.ask === 'bigger' || c.ask === 'biggest' ? SAY.hint.moreDots : SAY.hint.fewerDots],
  },

  // Where does seven go? A line from 0 to `to`, labeled at the ends (and the middle), with 3-4
  // markers spaced `gap` apart: the child taps the marker where the number goes.
  numberline: {
    kind: 'numberline', card: 'marker', needs: null, stepKeys: ['range', 'choices', 'to', 'gap', 'mid'],
    checkStep(st) {
      const p = [];
      if (!LINE_ENDS.includes(st.to)) p.push(`to must be one of ${LINE_ENDS.join(', ')}`);
      else if (!isRange(st.range, 0, st.to)) p.push(`range must be [min, max] targets within 0-${st.to}`);
      if (!choicesOk(st.choices, 3, 4)) p.push('choices must be 3-4 markers');
      if (!isInt(st.gap, 1, 10)) p.push('gap must be 1-10');
      else if (LINE_ENDS.includes(st.to) && st.gap * (lineMinPx(st.to) / st.to) < TAP_PX) {
        const L = lineMinPx(st.to);
        p.push(`gap ${st.gap} puts markers ${Math.round(st.gap * (L / st.to))} px apart on the ${L} px line of a 320 px phone; they must be ${TAP_PX} px apart (gap >= ${Math.ceil(TAP_PX / (L / st.to))})`);
      }
      if (st.mid !== undefined && typeof st.mid !== 'boolean') p.push('mid must be true or false');
      return p;
    },
    // Labeled spots are never asked (the label would give the answer away).
    cases: (st) => span(st.range[0], st.range[1]).filter((t) => !lineLabels(st).includes(t)).map((target) => ({ target })),
    key: (c) => `line:${c.target}`,
    // A wrong marker never sits on a labeled spot either (its printed number would let the child
    // rule it out, so the only bare marker would be the answer). First choice: a lattice of `gap`
    // around the target (any two at least `gap` apart). When the labels leave the lattice short
    // (0-20 with mid: target 5 has only 15), the closest set of unlabeled spots that are `gap` apart
    // from the target and from each other, as one tier (5 -> 11, 16).
    distractors(c, st) {
      const labels = lineLabels(st);
      const tiers = [];
      for (let k = 1; k * st.gap <= st.to; k++) tiers.push([c.target - k * st.gap, c.target + k * st.gap].filter((v) => !labels.includes(v)));
      const lattice = numberTiers(c.target, tiers, 0, st.to).filter((t) => t.length);
      const need = st.choices - 1;
      if (lattice.flat().length >= need) return lattice;
      const spaced = spacedSet(c.target, need, st.gap, span(0, st.to).filter((v) => !labels.includes(v)));
      return spaced ? [spaced] : lattice;
    },
    build(c, st, skill, random) {
      const values = [c.target, ...pickDistractors(this.distractors(c, st), st.choices - 1, random)].sort((a, b) => a - b);
      return {
        scene: { type: 'line', from: 0, to: st.to, labels: lineLabels(st), target: c.target, gap: st.gap },
        ask: [whereGoes(c.target)],
        hint: { cue: 'jumps', say: [SAY.hint.line] },
        explain: [numberSay(c.target)],
        choices: values.map((value) => ({ value, card: 'marker' })),
        answer: c.target,
      };
    },
    lines: (c, st) => [whereGoes(c.target), SAY.hint.line, ...numbersUpTo(st.to)],
  },

  // Ten-bars and ones: how many cubes in all? (10-20)
  tens: {
    kind: 'count', card: 'number', needs: null, stepKeys: ['range', 'choices'],
    checkStep(st) {
      const p = [];
      if (!isRange(st.range, 10, MAX_NUMBER)) p.push(`range must be [min, max] within 10-${MAX_NUMBER}`);
      if (!choicesOk(st.choices)) p.push('choices must be 2-4');
      return p;
    },
    cases: (st) => span(st.range[0], st.range[1]).map((n) => ({ tens: Math.floor(n / 10), ones: n % 10 })),
    key: (c) => `tens:${c.tens}:${c.ones}`,
    distractors(c) {
      const n = c.tens * 10 + c.ones;
      return numberTiers(n, [[n - 1, n + 1], [c.ones, c.tens + c.ones, n - 2, n + 2], [n + 3, n - 3]], 1, MAX_NUMBER);
    },
    build(c, st, skill, random) {
      const answer = c.tens * 10 + c.ones;
      return {
        scene: { type: 'tens', tens: c.tens, ones: c.ones },
        ask: [SAY.ask.tens],
        // the running totals the badges show: "Ten! Eleven! Twelve!" (a bar adds ten)
        hint: { cue: 'count-tens', say: [SAY.hint.tens, ...[...span(1, c.tens).map((t) => 10 * t), ...span(1, c.ones).map((o) => 10 * c.tens + o)].map(numberSay)] },
        explain: [tensFact(c)],
        choices: numberChoices(answer, this.distractors(c), st.choices, random),
        answer,
      };
    },
    lines: (c) => [SAY.ask.tens, SAY.hint.tens, tensFact(c), ...numbersUpTo(c.tens * 10 + c.ones)],
  },
};

function compareAnswer(c) {
  return c.ask === 'bigger' || c.ask === 'biggest' ? Math.max(...c.nums) : Math.min(...c.nums);
}

/**
 * `need` values from `pool`, each at least `gap` from `target` and from each other, as close to
 * the target as possible (the smallest total distance from it), or null.
 */
function spacedSet(target, need, gap, pool) {
  const cand = pool.filter((v) => Math.abs(v - target) >= gap).sort((a, b) => Math.abs(a - target) - Math.abs(b - target) || a - b);
  let best = null;
  let bestCost = Infinity;
  const walk = (from, picked, cost) => {
    if (cost >= bestCost) return;
    if (picked.length === need) { best = picked; bestCost = cost; return; }
    for (let i = from; i < cand.length; i++) {
      if (picked.every((p) => Math.abs(p - cand[i]) >= gap)) walk(i + 1, [...picked, cand[i]], cost + Math.abs(cand[i] - target));
    }
  };
  walk(0, [], 0);
  return best;
}

/** The labeled spots of a number line step: both ends, plus the middle when `mid`. */
export function lineLabels(st) {
  return st.mid ? [0, st.to / 2, st.to] : [0, st.to];
}

/** "Ten and four make fourteen!" (or "Ten!" for one bar alone). */
function tensFact(c) {
  if (c.tens === 1 && c.ones === 0) return numberSay(10);
  return factAdd(10, c.tens * 10 + c.ones - 10);
}

export const GEN_IDS = Object.keys(GENERATORS);
