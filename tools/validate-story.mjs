#!/usr/bin/env node
// Story Movie content rules a JSON Schema cannot express. Zero dependencies.
//
//   node tools/validate-story.mjs        check data/stories/stories.json + colors.json of this app
//
// Run by tools/validate.mjs (RULE_VALIDATORS: validateStoryFile on every story/1 file,
// validateStoryColorsFile on data/stories/colors.json); the props file (data/stories/props.json,
// coloring-parts/1 kind "prop") is checked with the Coloring art (validate-art.mjs validateProps).
//
// story/1 (docs/CONTENT-FORMAT.md section 8): the rules themselves (validateStories, its ERRORS and
//   WARNINGS listed in its header) live in the PURE js/modules/story/rules.js, so Story Maker checks
//   children's saved movies in the app with the very same function; re-exported here.
// story-colors/1: every region of every animal, accessory, background and prop has a color, every
//   color names a real part and region, every animal has its "Your <animal> is in the movie!" line.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateStories, STORY_FORMAT } from '../js/modules/story/rules.js';
import { partKeys, FALLBACK_FILL } from '../js/modules/story/cast.js';
import { shapeBBox } from './validate-art.mjs';

export { validateStories, STORY_FORMAT, STORY_TIME, STORY_SCENES, SCENE_SIZE } from '../js/modules/story/rules.js';
export const STORY_COLORS_FORMAT = 'story-colors/1';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const words = (s) => s.trim().split(/\s+/).filter(Boolean).length;
const arr = (v) => (Array.isArray(v) ? v : []);

/** A prop's drawing box at size 1 ([x0, y0, x1, y1] around its bottom-center), or null. */
export function propBox(prop) {
  let box = null;
  for (const s of arr(prop && prop.shapes)) {
    let b = null;
    try { b = shapeBBox(s); } catch { b = null; }
    if (!b) continue;
    box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : b;
  }
  return box;
}

/**
 * data/stories/colors.json: every region of every Coloring part (and of every prop, when `art.props`
 * is given) has a color, every color names a real part and region, and every animal has its line.
 * @param {object} doc parsed colors file
 * @param {{animals?: object, accessories?: object, backgrounds?: object, props?: object}} art parsed part files
 * @returns {{ errors, warnings, regions: number, colored: number }}
 */
export function validateStoryColors(doc, art) {
  const errors = [];
  const warnings = [];
  if (!isObj(doc)) return { errors: [`must be { "schema": "${STORY_COLORS_FORMAT}", "colors", "yours" }`], warnings, regions: 0, colored: 0 };
  if (doc.schema !== STORY_COLORS_FORMAT) errors.push(`"schema" must be "${STORY_COLORS_FORMAT}", got ${JSON.stringify(doc.schema)}`);
  const colors = isObj(doc.colors) ? doc.colors : {};
  const items = (d) => (isObj(d) && Array.isArray(d.items) ? d.items.filter((x) => isObj(x) && typeof x.id === 'string') : []);
  const kinds = { animal: items(art && art.animals), accessory: items(art && art.accessories), background: items(art && art.backgrounds) };
  if (art && art.props !== undefined) kinds.prop = items(art.props);
  const home = { animal: 'data/coloring', accessory: 'data/coloring', background: 'data/coloring', prop: 'data/stories/props.json' };
  let regions = 0;
  let colored = 0;
  for (const [kind, parts] of Object.entries(kinds)) {
    const given = isObj(colors[kind]) ? colors[kind] : {};
    const known = new Map(parts.map((p) => [p.id, p]));
    for (const id of Object.keys(given)) if (!known.has(id)) errors.push(`colors.${kind}.${id}: no ${kind} "${id}" in ${home[kind]} (have: ${[...known.keys()].join(', ')})`);
    for (const part of parts) {
      const keys = partKeys(part, kind).map((k) => k.slice(k.indexOf(':', k.indexOf(':') + 1) + 1)); // region ids
      const mine = isObj(given[part.id]) ? given[part.id] : {};
      const missing = keys.filter((k) => !Object.hasOwn(mine, k));
      regions += keys.length;
      colored += keys.length - missing.length;
      if (missing.length) errors.push(`colors.${kind}.${part.id}: no color for ${missing.length} region(s): ${missing.join(', ')} (they would show in the pale fallback ${FALLBACK_FILL})`);
      for (const k of Object.keys(mine)) if (!keys.includes(k)) errors.push(`colors.${kind}.${part.id}.${k}: ${part.id} has no region "${k}" (regions: ${keys.join(', ')})`);
    }
  }
  const yours = isObj(doc.yours) ? doc.yours : {};
  for (const a of kinds.animal) if (typeof yours[a.id] !== 'string') errors.push(`yours.${a.id}: missing; every animal needs its line, e.g. "Your ${a.id} is in the movie!"`);
  for (const k of Object.keys(yours)) if (!kinds.animal.some((a) => a.id === k)) errors.push(`yours.${k}: no animal "${k}" in data/coloring/animals.json`);
  for (const [k, v] of Object.entries(yours)) if (typeof v === 'string' && words(v) > 15) warnings.push(`yours.${k}: ${words(v)} words; keep spoken lines to 15 or fewer`);
  return { errors, warnings, regions, colored };
}

// ---- tools/validate.mjs adapters (RULE_VALIDATORS): they read the sibling files from `root` ----

function readDoc(root, rel) {
  try {
    const text = fs.readFileSync(path.join(root, rel), 'utf8').replace(/^﻿/, '');
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The Coloring files and the props file of the app at `root` (null where missing or broken). */
export function storyArt(root) {
  return {
    animals: readDoc(root, 'data/coloring/animals.json'),
    accessories: readDoc(root, 'data/coloring/accessories.json'),
    backgrounds: readDoc(root, 'data/coloring/backgrounds.json'),
    props: readDoc(root, 'data/stories/props.json'),
  };
}

/** Ids (and prop boxes) for validateStories from storyArt(). */
export function storyIds(art) {
  const ids = (d) => new Set(isObj(d) && Array.isArray(d.items) ? d.items.filter(isObj).map((x) => x.id) : []);
  const propItems = isObj(art.props) && Array.isArray(art.props.items) ? art.props.items.filter(isObj) : [];
  return {
    animals: ids(art.animals), accessories: ids(art.accessories), backgrounds: ids(art.backgrounds), props: ids(art.props),
    propBoxes: new Map(propItems.map((p) => [p.id, propBox(p)]).filter(([, b]) => b)),
  };
}

/** RULE_VALIDATORS entry for story/1 files. */
export function validateStoryFile(doc, { root } = {}) {
  return validateStories(doc, storyIds(storyArt(root)));
}

/** RULE_VALIDATORS entry for data/stories/colors.json. */
export function validateStoryColorsFile(doc, { root } = {}) {
  const art = storyArt(root);
  const r = validateStoryColors(doc, { ...art, props: art.props || { items: [] } });
  return { ...r, rows: [{ regions: r.regions, colored: r.colored }] };
}

/** Report lines for tools/validate.mjs: one row per story. */
export function formatStoryReport(res) {
  const rows = Array.isArray(res && res.rows) ? res.rows.filter((r) => r && r.id) : [];
  if (!rows.length) return [];
  const w = Math.max(2, ...rows.map((r) => r.id.length));
  return ['id'.padEnd(w) + '  scenes  ~seconds  title', ...rows.map((r) => `${r.id.padEnd(w)}  ${String(r.scenes).padStart(6)}  ${String(r.seconds).padStart(8)}  ${r.title}`)];
}

// ---- CLI ---------------------------------------------------------------------------------------
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const stories = readDoc(root, 'data/stories/stories.json');
  const colors = readDoc(root, 'data/stories/colors.json');
  const r1 = validateStoryFile(stories, { root });
  const r2 = validateStoryColorsFile(colors, { root });
  for (const l of formatStoryReport(r1)) console.log(l);
  for (const m of [...r1.warnings, ...r2.warnings]) console.log(`WARNING ${m}`);
  for (const m of [...r1.errors, ...r2.errors]) console.log(`ERROR   ${m}`);
  console.log(`\n${r1.stories} story(ies), ${r1.scenes} scene(s); colors ${r2.colored} of ${r2.regions} region(s); ${r1.errors.length + r2.errors.length} error(s), ${r1.warnings.length + r2.warnings.length} warning(s)`);
  process.exit(r1.errors.length + r2.errors.length ? 1 : 0);
}
