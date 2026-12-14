// Puzzle Box — content rules for data/puzzles/puzzles.json (format puzzles/1, docs/CONTENT-FORMAT.md
// section 10). PURE (no DOM), shared with tools/validate-puzzles.mjs and tools/test-puzzles.mjs,
// so the screens and the validator never disagree.
//
// The file holds one block per puzzle kind ({ tiers: [...] } plus kind-specific fields) and the
// curated jigsaw pictures. Every kind has exactly the three tiers little / big / super, in that
// order (1 / 2 / 3 stars). Shared tier fields: id, name, stars, ages, say.
import { isPicture } from '../machine/tokens.js';
import { RULES } from './sudoku.js';

export const FILE = 'data/puzzles/puzzles.json';
export const FORMAT = 'puzzles/1';
export const TIER_IDS = ['little', 'big', 'super'];
/** The reserved picture id for the child's own Coloring painting (never in the JSON). */
export const MINE = 'mine';
export const ID_OK = /^[a-z0-9][a-z0-9-]*$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
const AGES = /^\d{1,2}-\d{1,2}$/;

/** The kinds in the picker, in order. `ready: false` = shown as "coming soon". */
export const KINDS = [
  { id: 'jigsaw', ready: true },
  { id: 'sudoku', ready: true },
  { id: 'sliding', ready: true },
  { id: 'maze', ready: true },
];
export const kindById = (id) => KINDS.find((k) => k.id === id) || null;

/** Limits that keep every board inside a 640 x 360 phone (docs/ARCHITECTURE.md, Puzzle Box). */
export const LIMITS = {
  jigsaw: { minCells: 2, maxCells: 4 },     // cols and rows: a 4 x 4 board keeps 64 px cells at 640x360
  sudoku: { minSize: 3, maxSize: 6 },       // 6 x 6 uses the board exception (about 43 px cells at 640x360)
  sliding: { minSize: 2, maxSize: 4, maxMoves: 80 }, // 4 x 4 tiles are about 64 px at 640x360 (board exception)
  maze: { minSize: 3, maxSize: 8, maxHint: 8 },      // 8 x 8 cells are about 32 px at 640x360 (traced, board exception)
  pictures: { min: 1, max: 12 },
};
/** The most moves a sliding board of that size can ever need (2 x 2: 6, 3 x 3: 31). */
const SLIDING_MAX_DISTANCE = { 2: 6, 3: 31 };

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

/** Problems with the shared tier fields (empty = fine). */
function tierBase(t, i) {
  const p = [];
  if (!isObj(t)) return [`tier ${i + 1} must be an object`];
  if (t.id !== TIER_IDS[i]) p.push(`tier ${i + 1} must have id "${TIER_IDS[i]}" (tiers are little, big, super in that order), got ${JSON.stringify(t.id)}`);
  if (typeof t.name !== 'string' || !t.name.trim() || t.name.length > 12) p.push(`tier ${t.id}: name must be a short word (1-12 characters)`);
  if (t.stars !== i + 1) p.push(`tier ${t.id}: stars must be ${i + 1}`);
  if (typeof t.ages !== 'string' || !AGES.test(t.ages)) p.push(`tier ${t.id}: ages must look like "4-6"`);
  if (typeof t.say !== 'string' || !t.say.trim() || t.say.length > 110) p.push(`tier ${t.id}: say must be a short spoken sentence (1-110 characters)`);
  return p;
}

/** Problems with one jigsaw tier. */
export function checkJigsawTier(t, i) {
  const p = tierBase(t, i);
  if (!isObj(t)) return p;
  const { minCells: lo, maxCells: hi } = LIMITS.jigsaw;
  if (!isInt(t.cols, lo, hi)) p.push(`tier ${t.id}: cols must be a whole number ${lo}-${hi}`);
  if (!isInt(t.rows, lo, hi)) p.push(`tier ${t.id}: rows must be a whole number ${lo}-${hi}`);
  if (typeof t.knobs !== 'boolean') p.push(`tier ${t.id}: knobs must be true or false`);
  if (!['always', 'hint'].includes(t.ghost)) p.push(`tier ${t.id}: ghost must be "always" or "hint"`);
  return p;
}

/** Problems with one picture sudoku tier. */
export function checkSudokuTier(t, i, symbols = []) {
  const p = tierBase(t, i);
  if (!isObj(t)) return p;
  const { minSize: lo, maxSize: hi } = LIMITS.sudoku;
  if (!isInt(t.size, lo, hi)) { p.push(`tier ${t.id}: size must be a whole number ${lo}-${hi}`); return p; }
  if (!RULES.includes(t.rules)) p.push(`tier ${t.id}: rules must be one of ${RULES.join(', ')}`);
  if (t.rules === 'rows-cols-boxes') {
    if (!Array.isArray(t.box) || t.box.length !== 2 || !t.box.every((v) => isInt(v, 1, t.size)) || t.box[0] * t.box[1] !== t.size) {
      p.push(`tier ${t.id}: box must be [rows, cols] of one box, with rows x cols = size (${t.size})`);
    }
  } else if (t.box !== undefined && t.box !== null) p.push(`tier ${t.id}: box is only used with rules "rows-cols-boxes"`);
  const cells = t.size * t.size;
  if (!Array.isArray(t.blanks) || t.blanks.length !== 2 || !isInt(t.blanks[0], 1, cells - 1) || !isInt(t.blanks[1], 1, cells - 1) || t.blanks[0] > t.blanks[1]) {
    p.push(`tier ${t.id}: blanks must be [min, max] empty cells, 1 <= min <= max < ${cells}`);
  }
  if (Array.isArray(symbols) && symbols.length < t.size) p.push(`tier ${t.id}: needs ${t.size} symbols, the file has ${symbols.length}`);
  return p;
}

/** Problems with one sliding tiles tier. */
export function checkSlidingTier(t, i) {
  const p = tierBase(t, i);
  if (!isObj(t)) return p;
  const { minSize: lo, maxSize: hi, maxMoves } = LIMITS.sliding;
  if (!isInt(t.size, lo, hi)) { p.push(`tier ${t.id}: size must be a whole number ${lo}-${hi}`); return p; }
  const most = Math.min(maxMoves, SLIDING_MAX_DISTANCE[t.size] ?? maxMoves);
  if (!Array.isArray(t.moves) || t.moves.length !== 2 || !isInt(t.moves[0], 1, most) || !isInt(t.moves[1], 1, most) || t.moves[0] > t.moves[1]) {
    p.push(`tier ${t.id}: moves must be [min, max] slides from solved, 1 <= min <= max <= ${most} for a ${t.size} x ${t.size} board`);
  }
  if (typeof t.numbers !== 'boolean') p.push(`tier ${t.id}: numbers must be true or false`);
  if (typeof t.counter !== 'boolean') p.push(`tier ${t.id}: counter must be true or false`);
  return p;
}

/** Problems with one maze tier. */
export function checkMazeTier(t, i) {
  const p = tierBase(t, i);
  if (!isObj(t)) return p;
  const { minSize: lo, maxSize: hi, maxHint } = LIMITS.maze;
  if (!isInt(t.size, lo, hi)) p.push(`tier ${t.id}: size must be a whole number ${lo}-${hi}`);
  if (!isInt(t.hint, 1, maxHint)) p.push(`tier ${t.id}: hint must be a whole number 1-${maxHint} (cells lit by a hint)`);
  return p;
}

/** Problems with one curated picture (structure only; ids are checked against the Coloring art separately). */
export function checkPicture(pic) {
  const p = [];
  if (!isObj(pic)) return ['must be an object'];
  if (typeof pic.id !== 'string' || !ID_OK.test(pic.id) || pic.id.length > 24) p.push('id must be lowercase letters, digits and dashes (max 24)');
  else if (pic.id === MINE) p.push(`id "${MINE}" is reserved for the child's own painting`);
  if (typeof pic.say !== 'string' || !pic.say.trim() || pic.say.length > 110) p.push('say must be a short spoken sentence (1-110 characters)');
  if (typeof pic.animal !== 'string' || !ID_OK.test(pic.animal)) p.push('animal must be a Coloring animal id');
  if (pic.accessory !== undefined && pic.accessory !== null && (typeof pic.accessory !== 'string' || !ID_OK.test(pic.accessory))) p.push('accessory must be a Coloring accessory id or null');
  if (typeof pic.background !== 'string' || !ID_OK.test(pic.background)) p.push('background must be a Coloring background id');
  if (!isObj(pic.fills)) p.push('fills must be an object { regionKey: "#RRGGBB" }');
  else for (const [k, v] of Object.entries(pic.fills)) if (typeof v !== 'string' || !HEX.test(v)) p.push(`fills["${k}"] must be "#RRGGBB"`);
  return p;
}

/**
 * The parts of a picture resolved against the loaded Coloring parts ({ animals, accessories,
 * backgrounds }), or null when an id does not exist (the picture is then skipped, never swapped
 * for another one).
 */
export function resolveIds(parts, ids) {
  const find = (list, id) => (Array.isArray(list) ? list.find((x) => x && x.id === id) || null : null);
  const animal = find(parts.animals, ids.animal);
  const background = find(parts.backgrounds, ids.background);
  const accessory = ids.accessory == null ? null : find(parts.accessories, ids.accessory);
  if (!animal || !background || (ids.accessory != null && !accessory)) return null;
  return { animal, accessory, background };
}

/**
 * Clean content for the screens: { jigsaw: { tiers }, sudoku: { symbols, tiers }, sliding: { tiers },
 * maze: { tiers }, pictures }. A broken kind block leaves that kind without tiers (its tile says it
 * is resting); a broken picture is skipped. `warn(msg)` hears about everything that was dropped.
 */
export function prepareContent(doc, warn = () => {}) {
  const out = { jigsaw: { tiers: [] }, sudoku: { symbols: [], tiers: [] }, sliding: { tiers: [] }, maze: { tiers: [] }, pictures: [] };
  if (!isObj(doc)) { warn('puzzles: the file is not an object'); return out; }
  const tiersOf = (block, check, name) => {
    const list = isObj(block) && Array.isArray(block.tiers) ? block.tiers : [];
    const problems = TIER_IDS.flatMap((_, i) => check(list[i], i));
    if (list.length !== TIER_IDS.length) problems.push(`needs exactly ${TIER_IDS.length} tiers`);
    if (problems.length) { warn(`puzzles: ${name} skipped: ${problems.join('; ')}`); return []; }
    return list.map((t) => ({ ...t }));
  };
  out.jigsaw.tiers = tiersOf(doc.jigsaw, checkJigsawTier, 'jigsaw');
  const symbols = isObj(doc.sudoku) && Array.isArray(doc.sudoku.symbols) ? doc.sudoku.symbols : [];
  if (symbols.length && symbols.every(isPicture) && new Set(symbols).size === symbols.length) {
    out.sudoku.symbols = [...symbols];
    out.sudoku.tiers = tiersOf(doc.sudoku, (t, i) => checkSudokuTier(t, i, symbols), 'sudoku');
  } else warn('puzzles: sudoku skipped: symbols must be unique picture tokens');
  out.sliding.tiers = tiersOf(doc.sliding, checkSlidingTier, 'sliding');
  out.maze.tiers = tiersOf(doc.maze, checkMazeTier, 'maze');
  const seen = new Set();
  for (const pic of Array.isArray(doc.pictures) ? doc.pictures : []) {
    const problems = checkPicture(pic);
    if (!problems.length && seen.has(pic.id)) problems.push('duplicate id');
    if (problems.length) { warn(`puzzles: picture ${isObj(pic) ? pic.id : '?'} skipped: ${problems.join('; ')}`); continue; }
    seen.add(pic.id);
    out.pictures.push({ ...pic, accessory: pic.accessory ?? null, fills: { ...pic.fills } });
  }
  return out;
}
