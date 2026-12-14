#!/usr/bin/env node
// Check Loop School content (docs/CONTENT-FORMAT.md section 11): data/school/index.json
// (school-index/1), data/school/pictures.json (school-pictures/1) and every subject file such as
// data/school/math.json (school-skills/1). Zero dependencies. Also run by tools/validate.mjs
// (three RULE_VALIDATORS entries, one per format; each loads its sibling files from the app root
// for the cross-file checks).
//
//   node tools/validate-school.mjs [--root DIR] [--seeds N] [--json]   (checks all three formats)
//
// Uses the module's own pure code, so the validator and the screens never disagree:
//   js/modules/school/content.js     index / picture / skill rules (the same checks the screens apply)
//   js/modules/school/generators.js  every case of every step: enough plausible wrong answers
//                                    (a proof over all cases, so every seed works)
//   js/modules/school/engine.js      SEEDS made questions per step: exactly one right answer among
//                                    distinct choices, the answer worked out again from the scene,
//                                    numbers in 0-20, number-line markers a tap target apart,
//                                    every line the question says is in the voice list
// ERRORS: anything the screens would skip, cross-file references that do not resolve (bands,
//   pictures, subject files), a step whose questions cannot all get enough wrong answers, a
//   generated question that breaks a rule, spoken lines over 110 characters, and (stricter than
//   the app-wide check) a scolding word in any Loop School line.
// WARNINGS: spoken lines over 15 words, standards codes that look malformed, a band with fewer
//   than 3 skills of a ready subject, pictures no skill uses, a step with one question only.
// Exports validateSchoolIndex / validateSchoolPictures / validateSchoolSkills (doc, { root, file })
// -> { errors, warnings, rows }, and formatSchoolReport(res).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkIndex, checkPictures, checkSkill, picturesById, prepareContent, FILES, FORMATS, LIMITS,
} from '../js/modules/school/content.js';
import { GENERATORS } from '../js/modules/school/generators.js';
import { makeQuestion, checkQuestion, questionLines, skillLines, allLines } from '../js/modules/school/engine.js';
import { nameSay, nameMid, nameLast, howMany, whichShape } from '../js/modules/school/lines.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
export const SEEDS = 200;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const words = (s) => s.trim().split(/\s+/).filter(Boolean).length;
/** Stricter than the app-wide check: in Loop School these words are always an ERROR. */
const SCOLD = /\b(wrong|fail(?:s|ed|ure)?|bad|lose|loser|game over)\b/i;
const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;

function readDoc(root, rel) {
  try { return JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8').replace(/^﻿/, '')); } catch { return null; }
}

/** Spoken-line checks shared by the three formats. */
function speaker(errors, warnings) {
  const seen = new Set();
  return (text, where) => {
    if (typeof text !== 'string' || seen.has(`${where}|${text}`)) return;
    seen.add(`${where}|${text}`);
    if (text.length > LIMITS.spokenChars) errors.push(`${where} "${text}" is ${text.length} characters; spoken lines must be ${LIMITS.spokenChars} or fewer`);
    else if (words(text) > 15) warnings.push(`${where} "${text}" has ${words(text)} words; keep spoken lines to 15 or fewer`);
    if (/[<>{}]/.test(text) || EMOJI.test(text)) errors.push(`${where} "${text}" must be plain words (no < > { } or emoji): it is read aloud`);
    if (/\d/.test(text)) errors.push(`${where} "${text}" has a digit; write numbers as words ("seven") so the voice says them the US way`);
    const m = text.match(SCOLD);
    if (m) errors.push(`${where} "${text}" uses "${m[0]}": Loop School lines never scold`);
  };
}

/** The subject files named by the index, parsed ({ id: doc | null }). */
function subjectDocs(root, index) {
  const out = {};
  for (const s of isObj(index) && Array.isArray(index.subjects) ? index.subjects : []) {
    if (isObj(s) && typeof s.id === 'string' && typeof s.file === 'string') out[s.id] = readDoc(root, s.file);
  }
  return out;
}

// ---- school-index/1 ------------------------------------------------------------------------------
export function validateSchoolIndex(doc, { root = REPO_ROOT } = {}) {
  const errors = [];
  const warnings = [];
  const rows = [];
  errors.push(...checkIndex(doc));
  if (!isObj(doc)) return { errors, warnings, rows };
  const say = speaker(errors, warnings);
  for (const b of Array.isArray(doc.bands) ? doc.bands : []) {
    if (!isObj(b)) continue;
    say(b.say, `band ${b.id}: "say"`);
    rows.push({ what: 'band', text: `${b.id} (${b.leaves} leaf, ${b.grades}, ages ${b.ages}): ${b.visit} questions a visit` });
  }
  for (const s of Array.isArray(doc.subjects) ? doc.subjects : []) {
    if (!isObj(s)) continue;
    say(s.say, `subject ${s.id}: "say"`);
    const exists = typeof s.file === 'string' && fs.existsSync(path.join(root, s.file));
    if (!exists && s.status === 'ready') errors.push(`subject ${s.id}: file "${s.file}" does not exist, but the subject is ready`);
    if (exists) {
      const d = readDoc(root, s.file);
      if (!isObj(d)) errors.push(`subject ${s.id}: ${s.file} is not valid JSON`);
      else if (d.subject !== s.id) errors.push(`subject ${s.id}: ${s.file} says it is subject ${JSON.stringify(d.subject)}`);
    }
    rows.push({ what: 'subject', text: `${s.id}: ${s.status}${s.status === 'hidden' ? ' (not shown)' : ''}, ${s.file}` });
  }
  if (isObj(doc.jar) && Array.isArray(doc.jar.steps)) rows.push({ what: 'jar', text: `steps fill to ${doc.jar.steps.join(' / ')} marbles; ${doc.jar.daily === null ? 'no daily limit' : `at most ${doc.jar.daily} a day per skill`}` });
  return { errors, warnings, rows };
}

// ---- school-pictures/1 ---------------------------------------------------------------------------
export function validateSchoolPictures(doc, { root = REPO_ROOT } = {}) {
  const errors = [];
  const warnings = [];
  const rows = [];
  errors.push(...checkPictures(doc));
  if (!isObj(doc) || !Array.isArray(doc.items)) return { errors, warnings, rows };
  const say = speaker(errors, warnings);
  const pics = picturesById(doc);
  for (const pic of pics.values()) {
    const w = `picture ${pic.id}:`;
    say(pic.fact, `${w} "fact"`);
    for (const l of [nameSay(pic), nameMid(pic), nameLast(pic)]) say(l, `${w} name line`);
    if (pic.kind === 'counter') say(howMany(pic), `${w} counting question`);
    if (pic.kind === 'shape') say(whichShape(pic), `${w} shape question`);
  }
  // pictures no skill uses (they would still be recorded and shipped)
  const index = readDoc(root, FILES.index);
  const used = new Set();
  for (const d of Object.values(subjectDocs(root, index))) {
    for (const sk of isObj(d) && Array.isArray(d.skills) ? d.skills : []) {
      if (!isObj(sk)) continue;
      for (const id of Array.isArray(sk.objects) ? sk.objects : []) used.add(id);
      for (const st of Array.isArray(sk.steps) ? sk.steps : []) for (const id of isObj(st) && Array.isArray(st.shapes) ? st.shapes : []) used.add(id);
    }
  }
  if (index) for (const id of pics.keys()) if (!used.has(id)) warnings.push(`picture ${id}: no skill uses it (it is still recorded and shipped)`);
  for (const pic of pics.values()) rows.push({ what: pic.kind, text: `${pic.id.padEnd(10)} says "${pic.name}"${pic.plural && pic.plural !== pic.name ? ` / "${pic.plural}"` : ''}, drawn from ${pic.token ? `token ${pic.token}` : `${pic.shapes.length} shape(s)`}` });
  return { errors, warnings, rows };
}

// ---- school-skills/1 -----------------------------------------------------------------------------
export function validateSchoolSkills(doc, { root = REPO_ROOT, file = null, seeds = SEEDS } = {}) {
  const errors = [];
  const warnings = [];
  const rows = [];
  if (!isObj(doc) || !Array.isArray(doc.skills)) return { errors: ['a subject file must be { "schema", "subject", "skills": [...] }'], warnings, rows };
  const index = readDoc(root, FILES.index);
  const pictures = readDoc(root, FILES.pictures);
  const ip = checkIndex(index);
  if (ip.length) return { errors: [`cannot check against ${FILES.index}: ${ip[0]}`], warnings, rows };
  if (!isObj(pictures)) return { errors: [`cannot check against ${FILES.pictures}: missing or not valid JSON`], warnings, rows };
  const entry = index.subjects.find((s) => s.id === doc.subject);
  if (!entry) errors.push(`subject ${JSON.stringify(doc.subject)} is not listed in ${FILES.index}`);
  else if (file && entry.file !== file) errors.push(`${FILES.index} names ${entry.file} for subject ${doc.subject}, not ${file}`);
  const pics = picturesById(pictures);
  const ctx = { bands: new Set(index.bands.map((b) => b.id)), pics, jar: index.jar };
  const say = speaker(errors, warnings);
  const seen = new Set();
  const good = [];
  doc.skills.forEach((sk, i) => {
    const id = isObj(sk) && typeof sk.id === 'string' ? sk.id : `skills[${i}]`;
    const w = `skill ${id}:`;
    if (seen.has(id)) errors.push(`${w} duplicate id (ids are save keys)`);
    seen.add(id);
    const r = checkSkill(sk, ctx);
    errors.push(...r.errors.map((m) => `${w} ${m}`));
    warnings.push(...r.warnings.map((m) => `${w} ${m}`));
    if (r.errors.length) return;
    good.push(sk);
    r.cases.forEach((n, k) => { if (n === 1) warnings.push(`${w} step ${k + 1} can only ask one question`); });
    // generated questions: valid, unambiguous, and every line they say is in the voice list
    const lineSet = new Set(skillLines(sk, pics));
    const gen = GENERATORS[sk.gen];
    let bad = 0;
    let example = '';
    const unlisted = new Set();
    for (let step = 1; step <= sk.steps.length; step++) {
      for (let s = 0; s < seeds; s++) {
        const q = makeQuestion(sk, step, (s * 2654435761 + step * 97 + 13) >>> 0, pics, { subject: doc.subject });
        const probs = checkQuestion(q);
        if (probs.length) { bad++; if (!example) example = `step ${step} seed ${q.seed} (${q.key}): ${probs[0]}`; }
        for (const l of questionLines(q, pics)) if (!lineSet.has(l) && !allLinesBase.has(l)) unlisted.add(l);
      }
    }
    if (bad) errors.push(`${w} ${bad} of ${seeds * sk.steps.length} generated questions break a rule (generator bug), e.g. ${example}`);
    if (unlisted.size) errors.push(`${w} questions say line(s) the voice list does not have (generator lines() bug): ${[...unlisted].slice(0, 3).map((t) => JSON.stringify(t)).join(', ')}`);
    for (const l of lineSet) say(l, `${w} line`);
    rows.push({ what: sk.band, text: `${sk.id.padEnd(16)} ${sk.gen.padEnd(10)} ${gen.kind.padEnd(10)} questions per step ${r.cases.join(' / ')}` });
  });
  if (entry && entry.status === 'ready') {
    for (const b of index.bands) {
      const n = good.filter((sk) => sk.band === b.id).length;
      if (n < LIMITS.skillsPerBand.min) warnings.push(`band ${b.id}: ${n} skill(s); a ready subject is designed for at least ${LIMITS.skillsPerBand.min} per band`);
      if (n > LIMITS.skillsPerBand.max) warnings.push(`band ${b.id}: ${n} skills; the skill map is designed for at most ${LIMITS.skillsPerBand.max}`);
    }
  }
  return { errors, warnings, rows };
}

/** Lines every question may say that do not come from a skill (SAY table and number bank). */
const allLinesBase = new Set(allLines(null));

/** Lines for a report. */
export function formatSchoolReport(res) {
  return (res.rows || []).map((r) => `${String(r.what).padEnd(8)} ${r.text}`);
}

// ---- CLI ---------------------------------------------------------------------------------------
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const ri = args.indexOf('--root');
  const root = ri >= 0 && args[ri + 1] ? path.resolve(args[ri + 1]) : REPO_ROOT;
  const si = args.indexOf('--seeds');
  const seeds = si >= 0 ? Number(args[si + 1]) || SEEDS : SEEDS;
  const index = readDoc(root, FILES.index);
  const results = [['index', FILES.index, validateSchoolIndex(index, { root })], ['pictures', FILES.pictures, validateSchoolPictures(readDoc(root, FILES.pictures), { root })]];
  for (const s of isObj(index) && Array.isArray(index.subjects) ? index.subjects : []) {
    const d = readDoc(root, s.file);
    if (d) results.push([s.id, s.file, validateSchoolSkills(d, { root, file: s.file, seeds })]);
  }
  // the whole module as the screens will see it
  const content = prepareContent({ index, pictures: readDoc(root, FILES.pictures), subjects: subjectDocs(root, index) });
  let errs = 0;
  let warns = 0;
  if (args.includes('--json')) console.log(JSON.stringify(Object.fromEntries(results.map(([k, f, r]) => [k, { file: f, ...r }])), null, 2));
  else {
    for (const [, f, r] of results) {
      console.log(`${f} (${f === FILES.index ? FORMATS.index : f === FILES.pictures ? FORMATS.pictures : FORMATS.skills})`);
      for (const l of formatSchoolReport(r)) console.log(`  ${l}`);
      for (const m of r.warnings) console.log(`  warning ${m}`);
      for (const m of r.errors) console.log(`  ERROR   ${m}`);
    }
    if (content) console.log(`${allLines(content).length} spoken lines in all`);
  }
  for (const [, , r] of results) { errs += r.errors.length; warns += r.warnings.length; }
  if (!args.includes('--json')) console.log(`${errs ? 'FAILED' : 'PASSED'}: ${errs} error(s), ${warns} warning(s)`);
  process.exit(errs ? 1 : 0);
}
