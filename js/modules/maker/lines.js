// Story Maker's fixed say lines (data/maker/lines.json, maker-lines/1). PURE, no DOM.
// Children never type: a say card picks one of these pre-recorded lines by its id. The same
// checkLines() is the content validator (tools/validate-maker.mjs) and the runtime loader
// (prepareLines skips a broken line instead of failing), so the two never disagree.
//
//   { "schema": "maker-lines/1",
//     "movie":   "My very own movie!",                 the saved movie tile's spoken line (story say)
//     "openers": ["Once upon a time!", ...3],          narrator line opening scene 1 / 2 / 3
//     "lines":   [{ "id": "hello", "text": "Hello, friend!", "icon": "wave" }, ...] }   the menu
export const LINES_FILE = 'data/maker/lines.json';
export const LINES_FORMAT = 'maker-lines/1';
/** Pictures a line can show (the child cannot read the text). */
export const ICONS = ['wave', 'smile', 'heart', 'question', 'star', 'food', 'ball', 'moon', 'music', 'sun'];
/** Spoken-line limits for Story Maker (stricter than story/1: these are picked by small children). */
export const LINE_LIMITS = { words: 8, chars: 60, openers: 3, minLines: 6, maxLines: 40, designed: [24, 36] };
/** Used only when lines.json is missing or broken (the same texts as the shipped file, so recorded). */
export const FALLBACK = { movie: 'My very own movie!', opener: 'Once upon a time!' };

const ID = /^[a-z0-9][a-z0-9-]*$/;
const MARKUP = /[<>{}]/;
const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;
const SCOLD = /\b(wrong|fail(?:s|ed|ure)?|bad|lose|loser|game over|stupid|dumb)\b/i;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const words = (s) => s.trim().split(/\s+/).filter(Boolean).length;

/** Problems with one spoken text ([] = fine). */
export function textProblems(text) {
  if (typeof text !== 'string' || !text.trim()) return ['must be a non-empty string'];
  const out = [];
  if (text !== text.trim()) out.push('has spaces at the start or end');
  if ([...text].length > LINE_LIMITS.chars) out.push(`is longer than ${LINE_LIMITS.chars} characters`);
  if (words(text) > LINE_LIMITS.words) out.push(`has ${words(text)} words; Story Maker lines have at most ${LINE_LIMITS.words}`);
  if (MARKUP.test(text)) out.push('contains < > { } (it is read aloud: plain words only)');
  if (EMOJI.test(text)) out.push('contains an emoji (it is read aloud: plain words only)');
  if (SCOLD.test(text)) out.push('uses a scolding word; lines are always kind');
  if (!/[.!?]$/.test(text)) out.push('should end with . ! or ? (one finished sentence, so the voice pack finds it)');
  return out;
}

/**
 * Check a maker-lines/1 document. Never throws.
 * @returns {{ errors: string[], warnings: string[], rows: [{ id, text, icon }] }} rows = the good lines
 */
export function checkLines(doc) {
  const errors = [];
  const warnings = [];
  const rows = [];
  if (!isObj(doc)) return { errors: [`must be { "schema": "${LINES_FORMAT}", "movie", "openers", "lines" }`], warnings, rows };
  if (doc.schema !== LINES_FORMAT) errors.push(`"schema" must be "${LINES_FORMAT}", got ${JSON.stringify(doc.schema)}`);
  for (const k of Object.keys(doc)) if (!['$schema', 'schema', 'movie', 'openers', 'lines'].includes(k)) errors.push(`unknown key "${k}"`);
  for (const p of textProblems(doc.movie)) errors.push(`movie: ${p}`);
  const openers = Array.isArray(doc.openers) ? doc.openers : [];
  if (openers.length !== LINE_LIMITS.openers) errors.push(`openers: needs exactly ${LINE_LIMITS.openers} lines (one per scene), has ${openers.length}`);
  openers.forEach((t, i) => { for (const p of textProblems(t)) errors.push(`openers[${i}]: ${p}`); });
  if (new Set(openers).size !== openers.length) errors.push('openers: all different, please (each scene opens with its own line)');
  if (!Array.isArray(doc.lines)) { errors.push('"lines" must be an array'); return { errors, warnings, rows }; }
  const n = doc.lines.length;
  if (n < LINE_LIMITS.minLines || n > LINE_LIMITS.maxLines) errors.push(`lines: ${n}; have ${LINE_LIMITS.minLines}-${LINE_LIMITS.maxLines}`);
  else if (n < LINE_LIMITS.designed[0] || n > LINE_LIMITS.designed[1]) warnings.push(`lines: ${n}; the menu is designed for about 30 (${LINE_LIMITS.designed.join('-')})`);
  const ids = new Set();
  const texts = new Map();
  doc.lines.forEach((l, i) => {
    const at = `lines[${i}]${isObj(l) && typeof l.id === 'string' ? ` "${l.id}"` : ''}`;
    if (!isObj(l)) { errors.push(`${at}: must be { "id", "text", "icon" }`); return; }
    const errs = [];
    for (const k of Object.keys(l)) if (!['id', 'text', 'icon'].includes(k)) errs.push(`unknown key "${k}"`);
    if (typeof l.id !== 'string' || !ID.test(l.id) || l.id.length > 24) errs.push('id must be lowercase letters, digits and dashes (max 24)');
    else if (ids.has(l.id)) errs.push('duplicate id');
    for (const p of textProblems(l.text)) errs.push(`text ${p}`);
    if (typeof l.text === 'string' && texts.has(l.text.toLowerCase())) errs.push(`same text as "${texts.get(l.text.toLowerCase())}"`);
    if (!ICONS.includes(l.icon)) errs.push(`icon must be one of ${ICONS.join(', ')}`);
    if (typeof l.id === 'string') ids.add(l.id);
    if (typeof l.text === 'string') texts.set(l.text.toLowerCase(), l.id);
    if (errs.length) { errors.push(...errs.map((e) => `${at}: ${e}`)); return; }
    rows.push({ id: l.id, text: l.text, icon: l.icon });
  });
  return { errors, warnings, rows };
}

/**
 * Runtime: the usable lines of a (possibly broken) file. A bad line is skipped with a console
 * warning; bad openers / movie lines fall back to the first good opener / line. Never throws.
 * @returns {{ movie: string, openers: string[3], lines: Map<id, { id, text, icon }> }}
 */
export function prepareLines(doc) {
  const res = checkLines(doc);
  if (res.errors.length && typeof console !== 'undefined') console.warn(`[maker] ${LINES_FILE}: ${res.errors.join('; ')}`);
  const lines = new Map(res.rows.map((r) => [r.id, r]));
  const good = (t) => typeof t === 'string' && !textProblems(t).length;
  const d = isObj(doc) ? doc : {};
  const ops = Array.isArray(d.openers) ? d.openers.filter(good) : [];
  const movie = good(d.movie) ? d.movie : FALLBACK.movie;
  const openers = [0, 1, 2].map((i) => (good(d.openers && d.openers[i]) ? d.openers[i] : ops[0] || FALLBACK.opener));
  return { movie, openers, lines };
}

/** Every text this file makes the app speak (for tools/voice-lines.mjs). */
export function linesToRecord(doc) {
  const d = isObj(doc) ? doc : {};
  return [d.movie, ...(Array.isArray(d.openers) ? d.openers : []), ...(Array.isArray(d.lines) ? d.lines.map((l) => isObj(l) && l.text) : [])]
    .filter((t) => typeof t === 'string' && t.trim());
}
