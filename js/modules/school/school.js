// Loop School — module entry (docs/ARCHITECTURE.md, "Module spec: Loop School").
//   #/school                                subject picker. With only ONE subject shown (v1: Math)
//                                           it is skipped: #/school redirects (replace) to the band
//                                           picker, so a 4-year-old never taps through a one-tile
//                                           screen. With 2+ subjects it shows one big tile each.
//   #/school/<subject>                      band picker (Seed, Sprout)
//   #/school/<subject>/<band>               skill picker (each skill with its marble jar)
//   #/school/<subject>/<band>/<skill>       practice: a visit of the band's `visit` questions
// Anything else redirects with replace: true to the nearest picker.
// Pure: numbers.js, rng.js, lines.js, generators.js, content.js, engine.js, progress.js,
// pictures.js, art.js. Screens: pickers.js, practice.js (+ scene.js, jar.js).
// Content: data/school/index.json, pictures.json and one file per ready subject (math.json).
import { FILES, prepareContent, skillsOf } from './content.js';
import { mountSubjects, mountBands, mountSkills } from './pickers.js';
import { mountPractice } from './practice.js';

let cache = { key: null, content: null };

/** Load and prepare the content once (loadJSON caches the files, so the docs keep their identity). */
async function loadContent(ctx) {
  const [index, pictures] = await Promise.all([ctx.loadJSON(FILES.index), ctx.loadJSON(FILES.pictures)]);
  const subjects = {};
  const ready = index && Array.isArray(index.subjects) ? index.subjects.filter((s) => s && s.status === 'ready' && typeof s.file === 'string') : [];
  await Promise.all(ready.map(async (s) => {
    try { subjects[s.id] = await ctx.loadJSON(s.file); } catch (e) { subjects[s.id] = null; console.warn(`[school] ${s.file} did not load`, e); }
  }));
  const key = [index, pictures, ...ready.map((s) => subjects[s.id])];
  if (cache.key && cache.key.length === key.length && cache.key.every((d, i) => d === key[i])) return cache.content;
  const content = prepareContent({ index, pictures, subjects }, (msg) => console.warn(msg));
  cache = { key, content };
  return content;
}

export default {
  id: 'school',

  async mount(root, ctx) {
    const [subjectId, bandId, skillId, ...rest] = ctx.params;
    const content = await loadContent(ctx);
    if (!ctx.isActive()) return undefined;
    if (!content || !content.subjects.length) { ctx.navigate('#/', { replace: true }); return undefined; }
    const single = content.subjects.length === 1;
    if (subjectId == null) {
      if (single) { ctx.navigate(`#/school/${content.subjects[0].id}`, { replace: true }); return undefined; }
      return mountSubjects(root, ctx, content);
    }
    const subject = content.subjects.find((s) => s.id === subjectId);
    if (!subject) { ctx.navigate('#/school', { replace: true }); return undefined; }
    const bands = content.bands.filter((b) => skillsOf(content, subject.id, b.id).length);
    if (bandId == null) return mountBands(root, ctx, content, subject, bands, single);
    const band = bands.find((b) => b.id === bandId);
    if (!band) { ctx.navigate(`#/school/${subject.id}`, { replace: true }); return undefined; }
    const skills = skillsOf(content, subject.id, band.id);
    if (skillId == null) return mountSkills(root, ctx, content, subject, band, skills);
    const skill = skills.find((s) => s.id === skillId);
    if (!skill || rest.length) { ctx.navigate(`#/school/${subject.id}/${band.id}`, { replace: true }); return undefined; }
    return mountPractice(root, ctx, { content, subject, band, skill, skills });
  },
};
