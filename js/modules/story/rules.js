// Story Movie content rules a JSON Schema cannot express (story/1). PURE, zero dependencies, no
// node: imports, so the app can run them too: tools/validate-story.mjs (and through it
// tools/validate.mjs) checks the shipped stories with them, and Story Maker
// (js/modules/maker/) checks every movie a child saves or loads with the very same function.
//
//   ERRORS    unknown background / animal / accessory / prop ids; `who` not in the scene, or an action
//             the thing cannot do (a prop cannot enter, wave or say; only props appear / disappear);
//             duplicate ids among a scene's characters and props; enter not first or twice;
//             "with": "previous" on a scene's first action; two say actions in one "with" group;
//             one character or prop walking twice (enter / move-to) in one "with" group
//   WARNINGS  a scene with narration whose characters all walk in later (an empty stage while the
//             narrator talks); a character or prop (or a move-to target) partly outside the 600 x 600 scene; one
//             character id used for two animals; a line over 15 words; appear on a prop that is
//             already there (or disappear on one that is not); not 3-5 scenes; a running time
//             (estimated with every line at its voice-off length) outside 30-90 s
import { compileStory, estimateMs, PROP_ACTIONS } from './timeline.js';

export const STORY_FORMAT = 'story/1';
/** Running time a story should have (ms, estimated with every line at its voice-off length). */
export const STORY_TIME = { min: 30000, max: 90000 };
/** Scenes a launch story should have (Story Maker movies may have fewer: a warning only). */
export const STORY_SCENES = { min: 3, max: 5 };
export const SCENE_SIZE = 600;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const words = (s) => s.trim().split(/\s+/).filter(Boolean).length;
const arr = (v) => (Array.isArray(v) ? v : []);

/**
 * @param {object} doc parsed story file
 * @param {{animals, accessories, backgrounds, props: Set<string>, propBoxes?: Map<string, number[]>}} ids
 *        the Coloring ids and the prop ids (props.json); propBoxes = each prop's box at size 1
 * @returns {{ errors, warnings, scenes, stories, rows: [{ id, title, scenes, seconds }] }}
 */
export function validateStories(doc, ids) {
  const errors = [];
  const warnings = [];
  const rows = [];
  let scenes = 0;
  const shape = `story file must be { "schema": "${STORY_FORMAT}", "stories": [...] }`;
  if (!isObj(doc)) return { errors: [shape], warnings, scenes, stories: 0, rows };
  if (doc.schema !== STORY_FORMAT) errors.push(`"schema" must be "${STORY_FORMAT}", got ${JSON.stringify(doc.schema)}`);
  if (!Array.isArray(doc.stories)) {
    errors.push(`"stories" must be an array of stories (${shape})`);
    return { errors, warnings, scenes, stories: 0, rows };
  }
  const given = isObj(ids) ? ids : {};
  ids = Object.fromEntries(['animals', 'accessories', 'backgrounds', 'props'].map((k) => [k, given[k] instanceof Set ? given[k] : new Set()]));
  const boxes = given.propBoxes instanceof Map ? given.propBoxes : new Map();
  const storyIds = new Set();
  const speak = (txt, where) => {
    if (typeof txt === 'string' && words(txt) > 15) warnings.push(`${where}: ${words(txt)} words; keep spoken lines to 15 or fewer`);
  };
  /** Warning text when a prop at (x, y) and `size` leaves the scene, else null. */
  const propOut = (propId, x, y, size) => {
    const b = boxes.get(propId);
    if (!b || typeof x !== 'number' || typeof y !== 'number') return null;
    const s = typeof size === 'number' ? size : 1;
    const box = [x + b[0] * s, y + b[1] * s, x + b[2] * s, y + b[3] * s];
    const out = box[0] < -0.5 || box[1] < -0.5 || box[2] > SCENE_SIZE + 0.5 || box[3] > SCENE_SIZE + 0.5;
    return out ? `its drawing (${box.map((v) => Math.round(v)).join(',')}) sticks out of the ${SCENE_SIZE}x${SCENE_SIZE} scene` : null;
  };
  doc.stories.forEach((st, si) => {
    if (!isObj(st)) return;
    const sid = typeof st.id === 'string' ? st.id : `stories[${si}]`;
    if (storyIds.has(st.id)) errors.push(`${sid}: duplicate story id`);
    storyIds.add(st.id);
    speak(st.say, `${sid} say`);
    const animalOf = new Map(); // character id -> animal, across the story's scenes
    const list = arr(st.scenes);
    list.forEach((sc, ci) => {
      if (!isObj(sc)) return;
      scenes++;
      const w = `${sid} scene ${ci + 1}`;
      if (typeof sc.background === 'string' && !ids.backgrounds.has(sc.background)) errors.push(`${w}: background "${sc.background}" is not in data/coloring/backgrounds.json (have: ${[...ids.backgrounds].join(', ')})`);
      const cast = new Map();
      const things = new Map(); // prop id -> placement
      arr(sc.characters).forEach((c, k) => {
        if (!isObj(c)) return;
        const cw = `${w} character "${c.id ?? k}"`;
        if (cast.has(c.id)) errors.push(`${cw}: duplicate character id in this scene`);
        cast.set(c.id, c);
        if (typeof c.id === 'string' && typeof c.animal === 'string') {
          if (animalOf.has(c.id) && animalOf.get(c.id) !== c.animal) warnings.push(`${cw}: "${c.id}" is a ${c.animal} here but a ${animalOf.get(c.id)} in an earlier scene; use the same animal for the same character (or another id)`);
          else animalOf.set(c.id, c.animal);
        }
        if (typeof c.animal === 'string' && !ids.animals.has(c.animal)) errors.push(`${cw}: animal "${c.animal}" is not in data/coloring/animals.json (have: ${[...ids.animals].join(', ')})`);
        if (c.accessory !== undefined && typeof c.accessory === 'string' && !ids.accessories.has(c.accessory)) errors.push(`${cw}: accessory "${c.accessory}" is not in data/coloring/accessories.json (have: ${[...ids.accessories].join(', ')})`);
        const size = typeof c.size === 'number' ? c.size : 0.6;
        if (typeof c.x === 'number' && typeof c.y === 'number') {
          const half = 150 * size;
          if (c.x - half < 0 || c.x + half > SCENE_SIZE || c.y - 300 * size < 0) warnings.push(`${cw}: its ${300 * size}-unit box at feet (${c.x},${c.y}) sticks out of the 600x600 scene`);
        }
      });
      arr(sc.props).forEach((p, k) => {
        if (!isObj(p)) return;
        const pw = `${w} prop "${p.id ?? k}"`;
        if (cast.has(p.id) || things.has(p.id)) errors.push(`${pw}: id already used by a character or prop in this scene`);
        things.set(p.id, p);
        if (typeof p.prop === 'string' && !ids.props.has(p.prop)) errors.push(`${pw}: prop "${p.prop}" is not in data/stories/props.json (have: ${[...ids.props].join(', ') || 'none'})`);
        const out = propOut(p.prop, p.x, p.y, p.size);
        if (out) warnings.push(`${pw}: ${out}`);
      });
      const acted = new Set();
      const entered = new Set();
      const shown = new Map([...things].map(([id, p]) => [id, p.hidden !== true]));
      let groupSays = 0; // say actions in the current "with" group
      let groupMovers = new Set(); // who walks (enter / move-to) in the current "with" group
      arr(sc.timeline).forEach((a, ai) => {
        if (!isObj(a)) return;
        const aw = `${w} timeline[${ai}] ${a.action}`;
        if (a.with === 'previous') {
          if (ai === 0) errors.push(`${aw}: "with": "previous" on the scene's first action (there is nothing before it to go with)`);
        } else { groupSays = 0; groupMovers = new Set(); }
        if (a.action === 'say' && ++groupSays > 1) errors.push(`${aw}: two say actions in one "with" group; characters never talk at the same time (drop "with" here)`);
        if (a.action === 'enter' || a.action === 'move-to') {
          if (groupMovers.has(a.who)) errors.push(`${aw}: "${a.who}" already moves in this "with" group; one thing cannot walk two ways at once (drop "with" here)`);
          groupMovers.add(a.who);
        }
        if (a.action === 'wait') return;
        if (things.has(a.who)) {
          const p = things.get(a.who);
          if (!PROP_ACTIONS.includes(a.action)) { errors.push(`${aw}: "${a.who}" is a prop; props can only ${PROP_ACTIONS.join(', ')}`); return; }
          if (a.action === 'appear') {
            if (shown.get(a.who)) warnings.push(`${aw}: "${a.who}" is already there (give it "hidden": true to make it appear)`);
            shown.set(a.who, true);
          }
          if (a.action === 'disappear') {
            if (!shown.get(a.who)) warnings.push(`${aw}: "${a.who}" is not there to disappear`);
            shown.set(a.who, false);
          }
          if (a.action === 'move-to') {
            const out = propOut(p.prop, a.x, typeof a.y === 'number' ? a.y : p.y, p.size);
            if (out) warnings.push(`${aw}: at the target ${out}`);
          }
          return;
        }
        if (!cast.has(a.who)) { errors.push(`${aw}: who "${a.who}" is not a character or prop in this scene (have: ${[...cast.keys(), ...things.keys()].join(', ') || 'none'})`); return; }
        if (a.action === 'appear' || a.action === 'disappear') { errors.push(`${aw}: only props ${a.action}; characters walk in with enter`); return; }
        if (a.action === 'enter') {
          if (entered.has(a.who)) errors.push(`${aw}: "${a.who}" enters twice`);
          else if (acted.has(a.who)) errors.push(`${aw}: "${a.who}" already acted on stage; enter must be its first action`);
          entered.add(a.who);
        }
        acted.add(a.who);
        if (a.action === 'say') speak(a.text, aw);
        if (a.action === 'move-to' && typeof a.x === 'number') {
          const size = typeof cast.get(a.who).size === 'number' ? cast.get(a.who).size : 0.6;
          const half = 150 * size;
          if (a.x - half < 0 || a.x + half > SCENE_SIZE) warnings.push(`${aw}: target x ${a.x} puts "${a.who}" partly outside the scene`);
          if (typeof a.y === 'number' && a.y - 300 * size < 0) warnings.push(`${aw}: target y ${a.y} puts the top of "${a.who}" above the scene`);
        }
      });
      arr(sc.narration).forEach((n, k) => speak(n, `${w} narration[${k}]`));
      // The narration plays before the timeline: if every character walks in later, it talks over an empty stage.
      if (arr(sc.narration).length && cast.size && [...cast.keys()].every((id) => entered.has(id))) {
        warnings.push(`${w}: every character walks in (enter) after the narration, so the narration plays over an empty stage; start one of them on stage`);
      }
    });
    if (list.length && (list.length < STORY_SCENES.min || list.length > STORY_SCENES.max)) warnings.push(`${sid}: ${list.length} scene(s); aim for ${STORY_SCENES.min}-${STORY_SCENES.max}`);
    // running time, with every line at its voice-off length (js/modules/story/motion.js lineMs)
    if (list.length) {
      const ms = estimateMs(compileStory(st)).total;
      rows.push({ id: sid, title: typeof st.title === 'string' ? st.title : '', scenes: list.length, seconds: Math.round(ms / 1000) });
      if (ms < STORY_TIME.min || ms > STORY_TIME.max) warnings.push(`${sid}: runs about ${Math.round(ms / 1000)} s; aim for ${STORY_TIME.min / 1000}-${STORY_TIME.max / 1000} s`);
    }
  });
  return { errors, warnings, scenes, stories: doc.stories.length, rows };
}
