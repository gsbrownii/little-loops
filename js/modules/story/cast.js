// Story Movie cast: the Coloring art painted with the default story colors, and the child's own
// painting. PURE (no DOM, no storage import): the caller passes loadJSON and the Coloring store, so
// tools/test-story.mjs runs it in Node.
//
// data/stories/colors.json (story-colors/1, schemas/story-colors.schema.json):
//   { "colors": { "animal": { "cat": { "body": "#F4A259", ... } }, "accessory": {...}, "background": {...} },
//     "yours": { "cat": "Your cat is in the movie!", ... } }
// Region ids are Coloring's (shape `id`, else its index), so a color is keyed exactly like a saved
// Coloring fill: "<layer>:<partId>:<regionId>" with layer animal | acc | bg (scene.js regionKey).
//
// Cross-module read (docs/ARCHITECTURE.md "Cross-module reads"): the child's painting is read from
// the Coloring module's store (coloring.picture when its animal has a color, else coloring.previous),
// READ ONLY. When it shows the same animal as a character, that character wears the child's colors
// (and the accessory's too when it wears the same one); everything else keeps the defaults.
//
// Props (data/stories/props.json, coloring-parts/1 kind "prop": ball, kite, cake ...) are Story
// Movie's own line art; colors.json colors them too (`colors.prop`, layer "prop").
import { loadParts } from '../coloring/parts.js';
import { regionKeys, renderStage, partRegionKeys, validatePart } from '../coloring/scene.js';

export const COLORS_FILE = 'data/stories/colors.json';
export const STORIES_FILE = 'data/stories/stories.json';
export const PROPS_FILE = 'data/stories/props.json';
export const COLORS_FORMAT = 'story-colors/1';
/** Part kind in colors.json -> layer prefix of a region key (scene.js). */
export const LAYERS = { animal: 'animal', accessory: 'acc', background: 'bg', prop: 'prop' };
/** Drawn where a region has no default color (validate.mjs reports the gap as an error). */
export const FALLBACK_FILL = '#F2EEE6';

const HEX = /^#[0-9a-fA-F]{6}$/;
const ID = /^[a-z0-9][a-z0-9-]*$/;
const WHITE = '#FFFFFF';
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** colors.json -> { regionKey: '#RRGGBB' } (bad entries are skipped). */
export function flattenColors(doc) {
  const out = {};
  const colors = isObj(doc) && isObj(doc.colors) ? doc.colors : {};
  for (const [kind, layer] of Object.entries(LAYERS)) {
    const parts = isObj(colors[kind]) ? colors[kind] : {};
    for (const [partId, regions] of Object.entries(parts)) {
      if (!ID.test(partId) || !isObj(regions)) continue;
      for (const [region, hex] of Object.entries(regions)) {
        if (ID.test(region) && typeof hex === 'string' && HEX.test(hex)) out[`${layer}:${partId}:${region}`] = hex.toUpperCase();
      }
    }
  }
  return out;
}

/** colors.json `yours` -> { animalId: line } (non-empty strings only). */
export function yoursLines(doc) {
  const out = {};
  const y = isObj(doc) && isObj(doc.yours) ? doc.yours : {};
  for (const [k, v] of Object.entries(y)) if (ID.test(k) && typeof v === 'string' && v.trim()) out[k] = v.trim();
  return out;
}

/** The usable props of a props file (validatePart; broken or duplicate ones skipped with a warning). */
export function cleanProps(doc) {
  const out = [];
  const seen = new Set();
  (isObj(doc) && Array.isArray(doc.items) ? doc.items : []).forEach((item, i) => {
    let errs;
    try { errs = validatePart(item, 'prop'); } catch { errs = ['could not check it']; }
    if (errs.length || seen.has(item.id)) { console.warn(`[story] skipping prop #${i}: ${errs.join('; ') || 'duplicate id'}`); return; }
    seen.add(item.id);
    out.push(item);
  });
  return out;
}

/**
 * Load the Coloring art, the props and the story colors. Resolves { parts, colors, yours }; parts as
 * coloring/parts.js loadParts (validated; throws only when there is no art at all) plus `props`. A
 * missing or broken colors file leaves colors empty (everything then uses FALLBACK_FILL); missing
 * props leave `props` empty (a story's props are then left out).
 */
export async function loadArt(loadJSON) {
  const [parts, doc, props] = await Promise.all([
    loadParts(loadJSON),
    loadJSON(COLORS_FILE).catch((err) => { console.warn('[story] no default colors', err); return null; }),
    loadJSON(PROPS_FILE).catch((err) => { console.warn('[story] no props', err); return null; }),
  ]);
  return { parts: { ...parts, props: cleanProps(props) }, colors: flattenColors(doc), yours: yoursLines(doc) };
}

/** Every region key of a part, as Coloring keys it (layer animal | acc | bg | prop). */
export function partKeys(part, kind) {
  if (!part) return [];
  if (kind === 'prop') return partRegionKeys(part, LAYERS.prop);
  if (kind === 'background') return regionKeys({ background: part });
  if (kind === 'animal') return regionKeys({ animal: part });
  // an accessory's keys come out of regionKeys only when worn: give it a stand-in host
  return regionKeys({ animal: { id: '-', shapes: [], anchors: { [part.anchor]: { x: 0, y: 0 } } }, accessory: part })
    .filter((k) => k.startsWith('acc:'));
}

/** Defaults for the given parts: every region gets its story color, else FALLBACK_FILL. */
export function defaultFills(colors, list) {
  const out = {};
  for (const [part, kind] of list) for (const k of partKeys(part, kind)) out[k] = colors[k] || FALLBACK_FILL;
  return out;
}

/**
 * The child's painting from the Coloring store (READ ONLY): { animal, accessory, background, fills }
 * of coloring.picture when its ANIMAL has a color, else coloring.previous (same rule), else null.
 * A picture where only the sky or the hat is colored does not count: the character would look
 * like everyone else's, so "Your cat is in the movie!" would not ring true.
 * @param {{ get(key, fallback) }} coloringStore  storage.scope('coloring')
 */
export function readPainting(coloringStore) {
  if (!coloringStore || typeof coloringStore.get !== 'function') return null;
  for (const key of ['picture', 'previous']) {
    let raw = null;
    try { raw = coloringStore.get(key, null); } catch { raw = null; }
    if (!isObj(raw) || !isObj(raw.fills) || typeof raw.animal !== 'string') continue;
    const fills = {};
    for (const [k, v] of Object.entries(raw.fills)) if (typeof v === 'string' && HEX.test(v) && v.toUpperCase() !== WHITE) fills[k] = v.toUpperCase();
    if (!Object.keys(fills).some((k) => k.startsWith(`animal:${raw.animal}:`))) continue;
    return {
      animal: raw.animal,
      accessory: typeof raw.accessory === 'string' ? raw.accessory : null,
      background: typeof raw.background === 'string' ? raw.background : null,
      fills,
    };
  }
  return null;
}

/** Does this character show the painted animal? */
export const wearsPainting = (character, painting) => !!painting && !!character && !!painting.animal && character.animal === painting.animal;

/**
 * Fills for one character: the defaults of its animal (+ accessory), with the child's own colors on
 * top when it is the painted animal (only regions the child colored; white counts as uncolored).
 * @param {object} animal, accessory  resolved parts (accessory may be null)
 */
export function characterFills(colors, animal, accessory, character, painting) {
  const fills = defaultFills(colors, [[animal, 'animal'], [accessory, 'accessory']]);
  if (wearsPainting(character, painting)) {
    const mine = (prefix) => {
      for (const [k, v] of Object.entries(painting.fills)) if (k.startsWith(prefix) && Object.hasOwn(fills, k)) fills[k] = v;
    };
    mine(`animal:${animal.id}:`);
    if (accessory && painting.accessory === accessory.id) mine(`acc:${accessory.id}:`);
  }
  return fills;
}

const byId = (list, id) => (typeof id === 'string' ? list.find((x) => x.id === id) || null : null);

/**
 * A scene ready for scene.js renderStage / the stage: { background, fills, characters: [{ who,
 * animal, accessory, size, fills, mine }] } with parts resolved (unknown ids: the character or
 * background is left out) and colors applied. `mine` = wears the child's colors.
 */
export function sceneCast(art, scene, painting = null) {
  const { parts, colors } = art;
  const background = byId(parts.backgrounds, scene && scene.background);
  const characters = [];
  for (const c of Array.isArray(scene && scene.characters) ? scene.characters : []) {
    const animal = byId(parts.animals, c && c.animal);
    if (!animal) continue;
    const accessory = byId(parts.accessories, c.accessory);
    characters.push({
      who: c.id, animal, accessory, size: c.size,
      fills: characterFills(colors, animal, accessory, c, painting),
      mine: wearsPainting(c, painting),
    });
  }
  const props = [];
  for (const p of Array.isArray(scene && scene.props) ? scene.props : []) {
    const prop = byId(parts.props || [], p && p.prop);
    if (!prop) continue;
    props.push({ who: p.id, prop, size: p.size, behind: p.behind === true, fills: defaultFills(colors, [[prop, 'prop']]) });
  }
  return { background, fills: defaultFills(colors, [[background, 'background']]), characters, props };
}

/**
 * Picker tile picture: the story's first scene with every character standing at its own spot
 * (also the ones that walk in later) and its props that are there from the start, as an <svg> string.
 */
export function storyThumb(art, story, { painting = null, strokeWidth, className = 'sm-thumb' } = {}) {
  const scene = story && Array.isArray(story.scenes) ? story.scenes[0] : null;
  const cast = sceneCast(art, scene || {}, painting);
  const byWho = new Map((scene && Array.isArray(scene.characters) ? scene.characters : []).map((c) => [c.id, c]));
  const propOf = new Map((scene && Array.isArray(scene.props) ? scene.props : []).map((p) => [p.id, p]));
  return renderStage({
    background: cast.background || undefined,
    fills: cast.fills,
    mode: 'thumb',
    className,
    ...(strokeWidth ? { strokeWidth } : {}),
    characters: cast.characters.map((c) => {
      const s = byWho.get(c.who);
      return { ...c, pose: { x: s.x, y: s.y, facing: s.facing } };
    }),
    props: cast.props.filter((p) => propOf.get(p.who).hidden !== true).map((p) => {
      const s = propOf.get(p.who);
      return { ...p, pose: { x: s.x, y: s.y } };
    }),
  });
}

/** The line to say before a story that features the child's painted animal, or null. */
export function yoursLine(yours, painting, story) {
  if (!painting || !painting.animal || !yours[painting.animal]) return null;
  const scenes = story && Array.isArray(story.scenes) ? story.scenes : [];
  const inIt = scenes.some((sc) => sc && Array.isArray(sc.characters) && sc.characters.some((c) => wearsPainting(c, painting)));
  return inIt ? yours[painting.animal] : null;
}
