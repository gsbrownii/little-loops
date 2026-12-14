// Loop School — content rules for data/school/*.json (docs/CONTENT-FORMAT.md section 11).
// PURE (no DOM), shared with tools/validate-school.mjs and tools/test-school.mjs, so the screens
// and the validator never disagree.
//
// Three formats:
//   data/school/index.json     school-index/1     the jar, the bands, the subjects (+ their files)
//   data/school/pictures.json  school-pictures/1  the picture bank (counters and shapes), each with
//                                                 a spoken name separate from its id
//   data/school/<subject>.json school-skills/1    one subject's skills (v1: math.json only)
// A subject whose status is "hidden" is not shown at all (v1 shows Math only); adding a subject
// later = a new school-skills/1 file + one entry in index.json.
import { GENERATORS, GEN_IDS, MAX_CASES } from './generators.js';
import { isPicture } from '../machine/tokens.js';

export const FORMATS = { index: 'school-index/1', pictures: 'school-pictures/1', skills: 'school-skills/1' };
export const FILES = { index: 'data/school/index.json', pictures: 'data/school/pictures.json' };
export const ID_OK = /^[a-z][a-z0-9-]*$/;       // ids are save keys: no dots
export const STANDARD_OK = /^(K|[1-8])\.[A-Z]{1,4}\.[A-Z]\.\d{1,2}[a-z]?$/; // e.g. K.CC.B.5, 1.OA.C.6
const HEX = /^#[0-9a-fA-F]{6}$/;
const AGES = /^\d{1,2}-\d{1,2}$/;
const NAME_WORD = /^[a-z][a-z ]{0,23}$/;        // spoken picture names: lowercase plain words
export const LIMITS = {
  bands: { min: 1, max: 4 },
  visit: { min: 3, max: 10 },
  jarMax: 20,
  skillsPerBand: { min: 3, max: 12 },
  pictures: { max: 80 },
  shapesPerPicture: 12,
  spokenChars: 110,
};
export const SHAPE_TYPES = ['circle', 'ellipse', 'rect', 'polygon'];

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const isNum = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const spoken = (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= LIMITS.spokenChars;
const label = (v, max = 30) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

// ---- index ---------------------------------------------------------------------------------------
/** Problems with data/school/index.json (empty = fine). */
export function checkIndex(doc) {
  const p = [];
  if (!isObj(doc)) return ['index must be an object { "schema", "jar", "bands", "subjects" }'];
  const jar = doc.jar;
  if (!isObj(jar)) p.push('jar must be { "steps": [...], "daily": n | null }');
  else {
    const s = jar.steps;
    if (!Array.isArray(s) || s.length < 1 || s.length > 3 || !s.every((v, i) => isInt(v, 1, LIMITS.jarMax) && (i === 0 || v > s[i - 1]))) {
      p.push(`jar.steps must be 1-3 growing marble counts (the jar size is the last, at most ${LIMITS.jarMax}), e.g. [4, 7, 10]`);
    }
    if (jar.daily !== null && !isInt(jar.daily, 1, LIMITS.jarMax)) p.push('jar.daily must be the most marbles a skill can earn in one day (1-20), or null for no limit');
  }
  const bands = Array.isArray(doc.bands) ? doc.bands : [];
  if (bands.length < LIMITS.bands.min || bands.length > LIMITS.bands.max) p.push(`bands must list ${LIMITS.bands.min}-${LIMITS.bands.max} bands`);
  const ids = new Set();
  bands.forEach((b, i) => {
    const w = `band ${isObj(b) && typeof b.id === 'string' ? b.id : i + 1}`;
    if (!isObj(b)) { p.push(`${w} must be an object`); return; }
    if (typeof b.id !== 'string' || !ID_OK.test(b.id)) p.push(`${w}: id must be lowercase letters, digits and dashes`);
    else if (ids.has(b.id)) p.push(`${w}: duplicate id`);
    ids.add(b.id);
    if (!label(b.name, 16)) p.push(`${w}: name must be 1-16 characters`);
    if (!label(b.grades, 24)) p.push(`${w}: grades must be 1-24 characters (shown small for grown-ups)`);
    if (typeof b.ages !== 'string' || !AGES.test(b.ages)) p.push(`${w}: ages must look like "4-5"`);
    if (b.leaves !== i + 1) p.push(`${w}: leaves must be ${i + 1} (bands go from youngest to oldest)`);
    if (!isInt(b.visit, LIMITS.visit.min, LIMITS.visit.max)) p.push(`${w}: visit must be ${LIMITS.visit.min}-${LIMITS.visit.max} questions`);
    if (!spoken(b.say)) p.push(`${w}: say must be a short spoken sentence (1-110 characters)`);
  });
  const subjects = Array.isArray(doc.subjects) ? doc.subjects : [];
  if (!subjects.length) p.push('subjects must list at least one subject');
  const sids = new Set();
  subjects.forEach((s, i) => {
    const w = `subject ${isObj(s) && typeof s.id === 'string' ? s.id : i + 1}`;
    if (!isObj(s)) { p.push(`${w} must be an object`); return; }
    if (typeof s.id !== 'string' || !ID_OK.test(s.id)) p.push(`${w}: id must be lowercase letters, digits and dashes`);
    else if (sids.has(s.id)) p.push(`${w}: duplicate id`);
    sids.add(s.id);
    if (!label(s.name, 20)) p.push(`${w}: name must be 1-20 characters`);
    if (!['ready', 'hidden'].includes(s.status)) p.push(`${w}: status must be "ready" or "hidden"`);
    if (typeof s.file !== 'string' || !/^data\/school\/[a-z][a-z0-9-]*\.json$/.test(s.file) || Object.values(FILES).includes(s.file)) {
      p.push(`${w}: file must be "data/school/<name>.json" (not index.json or pictures.json)`);
    }
    if (!spoken(s.say)) p.push(`${w}: say must be a short spoken sentence (1-110 characters)`);
  });
  if (subjects.length && !subjects.some((s) => isObj(s) && s.status === 'ready')) p.push('no subject is "ready": Loop School would be empty');
  return p;
}

// ---- pictures ------------------------------------------------------------------------------------
function shapeProblem(s) {
  if (!isObj(s) || !SHAPE_TYPES.includes(s.type)) return `type must be one of ${SHAPE_TYPES.join(', ')}`;
  if (s.fill !== undefined && (typeof s.fill !== 'string' || !HEX.test(s.fill))) return 'fill must be "#RRGGBB"';
  const c = (v) => isNum(v, 0, 100);
  if (s.type === 'circle' && !(c(s.cx) && c(s.cy) && isNum(s.r, 1, 50))) return 'circle needs cx, cy (0-100) and r (1-50)';
  if (s.type === 'ellipse' && !(c(s.cx) && c(s.cy) && isNum(s.rx, 1, 50) && isNum(s.ry, 1, 50))) return 'ellipse needs cx, cy (0-100), rx and ry (1-50)';
  if (s.type === 'rect' && !(c(s.x) && c(s.y) && isNum(s.width, 1, 100) && isNum(s.height, 1, 100) && s.x + s.width <= 100 && s.y + s.height <= 100 && (s.rx === undefined || isNum(s.rx, 0, 50)))) return 'rect needs x, y, width, height inside the 100 x 100 box (rx optional)';
  if (s.type === 'polygon' && !(Array.isArray(s.points) && s.points.length >= 3 && s.points.length <= 16 && s.points.every((pt) => Array.isArray(pt) && pt.length === 2 && c(pt[0]) && c(pt[1])))) return 'polygon needs 3-16 points [x, y] inside 0-100';
  return null;
}

/** Problems with one picture (empty = fine). */
export function checkPicture(pic) {
  const p = [];
  if (!isObj(pic)) return ['must be an object'];
  if (typeof pic.id !== 'string' || !ID_OK.test(pic.id)) p.push('id must be lowercase letters, digits and dashes');
  if (!['counter', 'shape'].includes(pic.kind)) p.push('kind must be "counter" or "shape"');
  if (typeof pic.name !== 'string' || !NAME_WORD.test(pic.name)) p.push('name must be the spoken name in lowercase plain words, e.g. "apple"');
  if (pic.kind === 'counter' && (typeof pic.plural !== 'string' || !NAME_WORD.test(pic.plural))) p.push('a counter needs plural, the spoken plural in lowercase words, e.g. "apples"');
  if (pic.fact !== undefined && !spoken(pic.fact)) p.push('fact must be a short spoken sentence (1-110 characters)');
  const hasToken = pic.token !== undefined;
  const hasShapes = pic.shapes !== undefined;
  if (hasToken === hasShapes) p.push('needs exactly one of token (a Loop Machine picture token) or shapes (drawing)');
  if (hasToken && !isPicture(pic.token)) p.push(`token "${pic.token}" is not a Loop Machine picture token (js/modules/machine/tokens.js)`);
  if (hasShapes) {
    if (!Array.isArray(pic.shapes) || !pic.shapes.length || pic.shapes.length > LIMITS.shapesPerPicture) p.push(`shapes must list 1-${LIMITS.shapesPerPicture} shapes`);
    else pic.shapes.forEach((s, k) => { const m = shapeProblem(s); if (m) p.push(`shapes[${k}]: ${m}`); });
  }
  return p;
}

/** Problems with data/school/pictures.json as a whole (per picture, plus duplicates). */
export function checkPictures(doc) {
  const p = [];
  if (!isObj(doc) || !Array.isArray(doc.items) || !doc.items.length) return ['pictures must be { "schema", "items": [...] } with at least one picture'];
  if (doc.items.length > LIMITS.pictures.max) p.push(`${doc.items.length} pictures; at most ${LIMITS.pictures.max}`);
  const seen = new Set();
  doc.items.forEach((pic, i) => {
    const id = isObj(pic) && typeof pic.id === 'string' ? pic.id : `items[${i}]`;
    for (const m of checkPicture(pic)) p.push(`picture ${id}: ${m}`);
    if (seen.has(id)) p.push(`picture ${id}: duplicate id`);
    seen.add(id);
  });
  return p;
}

/** Map id -> picture of the pictures that pass checkPicture. */
export function picturesById(doc, warn = () => {}) {
  const out = new Map();
  for (const pic of isObj(doc) && Array.isArray(doc.items) ? doc.items : []) {
    const probs = checkPicture(pic);
    if (probs.length) { warn(`school picture skipped: ${probs[0]}`); continue; }
    if (!out.has(pic.id)) out.set(pic.id, pic);
  }
  return out;
}

// ---- skills --------------------------------------------------------------------------------------
/** Every case a skill's step can ask (step is 1-based). */
export function skillCases(skill, step) {
  return GENERATORS[skill.gen].cases(skill.steps[step - 1], skill);
}

/**
 * Check one skill. ctx = { bands: Set<string>, pics: Map, jar: { steps } }.
 * Returns { errors, warnings, cases: [n per step] }. Never throws for bad content.
 */
export function checkSkill(skill, ctx) {
  const errors = [];
  const warnings = [];
  const cases = [];
  if (!isObj(skill)) return { errors: ['must be an object'], warnings, cases };
  if (typeof skill.id !== 'string' || !ID_OK.test(skill.id)) errors.push('id must be lowercase letters, digits and dashes (it is a save key)');
  if (!ctx.bands.has(skill.band)) errors.push(`band "${skill.band}" is not a band in data/school/index.json`);
  if (!label(skill.name, 30)) errors.push('name must be 1-30 characters (shown small for grown-ups)');
  if (!spoken(skill.say)) errors.push('say must be a short spoken sentence (1-110 characters)');
  // standards are optional tags for grown-ups (some early skills, such as patterns, are in state
  // pre-K standards but have no Common Core code)
  if (skill.standards !== undefined && !Array.isArray(skill.standards)) errors.push('standards must be a list of codes such as "K.CC.B.5"');
  else for (const s of skill.standards || []) if (typeof s !== 'string' || !STANDARD_OK.test(s)) warnings.push(`standards: "${s}" does not look like a standard code such as "K.CC.B.5"`);
  const g = Object.hasOwn(GENERATORS, skill.gen) ? GENERATORS[skill.gen] : null;
  if (!g) { errors.push(`gen must be one of ${GEN_IDS.join(', ')}`); return { errors, warnings, cases }; }
  if (g.needs === 'counters') {
    const objs = skill.objects;
    if (!Array.isArray(objs) || objs.length < 1 || new Set(objs).size !== objs.length) errors.push('objects must list 1 or more different counter pictures');
    else {
      for (const id of objs) {
        const pic = ctx.pics.get(id);
        if (!pic) errors.push(`object "${id}" is not in data/school/pictures.json`);
        else if (pic.kind !== 'counter') errors.push(`object "${id}" is a ${pic.kind}, not a counter`);
      }
    }
  } else if (skill.objects !== undefined) errors.push(`gen "${skill.gen}" does not use objects`);
  if (errors.length) return { errors, warnings, cases };
  const want = ctx.jar && Array.isArray(ctx.jar.steps) ? ctx.jar.steps.length : 3;
  if (!Array.isArray(skill.steps) || skill.steps.length !== want) { errors.push(`steps must list exactly ${want} steps (one per jar step)`); return { errors, warnings, cases }; }
  skill.steps.forEach((st, i) => {
    const w = `step ${i + 1}`;
    if (!isObj(st)) { errors.push(`${w} must be an object`); return; }
    for (const k of Object.keys(st)) if (!g.stepKeys.includes(k)) errors.push(`${w}: unknown key "${k}" for gen "${skill.gen}" (allowed: ${g.stepKeys.join(', ')})`);
    const probs = g.checkStep(st, skill, ctx);
    errors.push(...probs.map((m) => `${w}: ${m}`));
    if (probs.length) return;
    const list = g.cases(st, skill);
    cases[i] = list.length;
    if (!list.length) { errors.push(`${w}: these settings can make no question`); return; }
    if (list.length > MAX_CASES) { errors.push(`${w}: ${list.length} different questions; at most ${MAX_CASES} (check the ranges)`); return; }
    // The proof: every case has enough wrong answers, so every seed can build its choices.
    const short = list.filter((c) => g.distractors(c, st, skill).flat().length < st.choices - 1);
    if (short.length) errors.push(`${w}: ${short.length} question(s) cannot get ${st.choices - 1} different wrong answers, e.g. ${g.key(short[0])}; lower choices or widen the range`);
  });
  return { errors, warnings, cases };
}

// ---- runtime -------------------------------------------------------------------------------------
/**
 * Everything the screens need, with broken parts dropped (warn() says what): {
 *   jar: { steps, daily }, bands: [...], pics: Map,
 *   subjects: [{ id, name, say, skills: [...] }]   (ready subjects with at least one good skill)
 * }. `subjects` maps a subject id to its parsed school-skills/1 file (or null if it failed to load).
 * Returns null when the index itself is unusable.
 */
export function prepareContent({ index, pictures, subjects = {} }, warn = () => {}) {
  const ip = checkIndex(index);
  if (ip.length) { warn(`data/school/index.json is unusable: ${ip[0]}`); return null; }
  const pics = picturesById(pictures, warn);
  const bands = index.bands.map((b) => ({ ...b }));
  const ctx = { bands: new Set(bands.map((b) => b.id)), pics, jar: index.jar };
  const out = { jar: { steps: [...index.jar.steps], daily: index.jar.daily }, bands, pics, subjects: [] };
  for (const s of index.subjects) {
    if (s.status !== 'ready') continue; // hidden subjects are not shown at all
    const doc = subjects[s.id];
    if (!isObj(doc) || doc.subject !== s.id || !Array.isArray(doc.skills)) { warn(`school subject ${s.id} skipped: ${s.file} did not load or is not subject "${s.id}"`); continue; }
    const seen = new Set();
    const skills = [];
    for (const sk of doc.skills) {
      const r = checkSkill(sk, ctx);
      if (r.errors.length) { warn(`school skill ${isObj(sk) ? sk.id : '?'} skipped: ${r.errors[0]}`); continue; }
      if (seen.has(sk.id)) { warn(`school skill ${sk.id} skipped: duplicate id`); continue; }
      seen.add(sk.id);
      skills.push(sk);
    }
    if (skills.length) out.subjects.push({ id: s.id, name: s.name, say: s.say, skills });
  }
  return out;
}

/** The skills of one subject in one band, in file order (the order of the skill map). */
export function skillsOf(content, subjectId, bandId) {
  const s = content && content.subjects.find((x) => x.id === subjectId);
  return s ? s.skills.filter((k) => k.band === bandId) : [];
}
