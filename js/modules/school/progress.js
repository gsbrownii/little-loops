// Loop School — the jar (mastery and progress), PURE. Saved per skill with ctx.store as
// `s.<subject>.<skillId>` (i.e. school.s.math.count-5); written once per answer, never per tap.
//
// The jar fills with marbles, ONE STEP AT A TIME, and never empties (there is no score):
//   - jar.steps (index.json, e.g. [4, 7, 10]) are the marble counts that end each step: step 1
//     fills the jar to 4, step 2 to 7, step 3 to 10. Reaching a step's count moves the skill up a
//     step (trickier questions); a full jar on the last step = mastered (a sticker).
//   - a marble is earned only by a right answer on the FIRST try. An answer found after a miss or
//     a hint earns nothing, and nothing is ever taken away. On a 2-card question (a guess is right
//     half the time) the answer before it must also have been a first-try right (applyAnswer).
//   - jar.daily (or null) caps the marbles one skill earns per day, so mastery takes a few short
//     visits; a first-try answer past the cap shows a "tomorrow" marble outline instead.
//   - after 2 questions in a row that needed the hint, the next question is made one step easier
//     (questionStep), without touching the jar; one first-try answer ends that.
// The day is passed in by the screen (the device's local date, 'YYYY-MM-DD'), so this stays pure.

export const PROGRESS_VERSION = 1;
export const JAR_DEFAULT = { steps: [4, 7, 10], daily: 6 };

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The store key of a skill's progress (ids have no dots, so the path is safe). */
export const progressKey = (subjectId, skillId) => `s.${subjectId}.${skillId}`;

/**
 * A fresh jar: { v, m (marbles), step (1-based), day, dayM (marbles that day), hinted, done,
 * answered, slip (the last answer was not right on the first try) }.
 */
export function newProgress() {
  return { v: PROGRESS_VERSION, m: 0, step: 1, day: '', dayM: 0, hinted: 0, done: false, answered: 0, slip: false };
}

/** A saved progress cleaned up (anything broken or from another version starts fresh). */
export function readProgress(raw, jar = JAR_DEFAULT) {
  const fresh = newProgress();
  if (!isObj(raw) || raw.v !== PROGRESS_VERSION) return fresh;
  const steps = jar.steps;
  const top = steps[steps.length - 1];
  // a count above the jar (a later content update made the jar smaller) is clamped, never wiped
  const m = Number.isInteger(raw.m) && raw.m >= 0 ? Math.min(raw.m, top) : 0;
  // the step always matches the marbles: the first step whose count is not reached yet
  let step = steps.findIndex((cap) => m < cap) + 1;
  if (step === 0) step = steps.length;
  return {
    v: PROGRESS_VERSION,
    m,
    step,
    day: typeof raw.day === 'string' && DAY.test(raw.day) ? raw.day : '',
    dayM: isInt(raw.dayM, 0, 1000) ? raw.dayM : 0,
    hinted: isInt(raw.hinted, 0, 1000) ? raw.hinted : 0,
    done: m >= top,
    answered: isInt(raw.answered, 0, 1e9) ? raw.answered : 0,
    slip: raw.slip === true,
  };
}

/** 'first' (right on the first try), 'retry' (right after a miss, no hint), 'shown' (after the hint). */
export function outcomeOf(missCount, hintShown) {
  if (hintShown) return 'shown';
  return missCount > 0 ? 'retry' : 'first';
}

/**
 * Apply one answered question. `choices` = the question's card count. Returns { progress (a new
 * object), marble, tomorrow, stepUp, mastered }: marble = a marble dropped in; tomorrow = a
 * first-try answer past the daily cap (show an outline); stepUp = the skill moved up a step;
 * mastered = the jar just became full (show the sticker).
 * On a 2-card question a lucky tap is right half the time, so there a first-try answer earns a
 * marble only when the answer before it (same skill) was right on the first try too: a child
 * who knows it barely notices, a child tapping at random earns about half as often.
 */
export function applyAnswer(progress, outcome, today, jar = JAR_DEFAULT, { choices = 0 } = {}) {
  const p = { ...readProgress(progress, jar) };
  const steps = jar.steps;
  const top = steps[steps.length - 1];
  const res = { progress: p, marble: false, tomorrow: false, stepUp: false, mastered: false };
  const slipped = p.slip;
  p.slip = outcome !== 'first';
  p.answered++;
  if (p.day !== today) { p.day = today; p.dayM = 0; }
  if (outcome === 'shown') { p.hinted++; return res; }
  p.hinted = 0;
  if (outcome !== 'first' || p.m >= top) return res;
  if (choices === 2 && slipped) return res;
  if (jar.daily !== null && jar.daily !== undefined && p.dayM >= jar.daily) { res.tomorrow = true; return res; }
  p.m++;
  p.dayM++;
  res.marble = true;
  if (p.m >= steps[p.step - 1]) {
    if (p.step < steps.length) { p.step++; res.stepUp = true; } else if (p.m >= top && !p.done) { p.done = true; res.mastered = true; }
  }
  return res;
}

/** The step the next question is made at: one easier after 2 hinted questions in a row. */
export function questionStep(progress) {
  return progress.hinted >= 2 ? Math.max(1, progress.step - 1) : progress.step;
}

/** The jar as segments for drawing: [{ step, size, filled }] (marbles per step, never a score). */
export function jarView(progress, jar = JAR_DEFAULT) {
  let from = 0;
  return jar.steps.map((cap, i) => {
    const seg = { step: i + 1, size: cap - from, filled: Math.max(0, Math.min(cap, progress.m) - from) };
    from = cap;
    return seg;
  });
}

/** The skill to suggest next: the first one without a full jar, else the first one. */
export function suggestSkill(skills, progressOf) {
  if (!skills.length) return null;
  return skills.find((s) => !progressOf(s).done) || skills[0];
}
