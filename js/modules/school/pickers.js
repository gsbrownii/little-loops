// Loop School — the picker screens.
//   #/school                     subjects (only with 2+ subjects; one tile each, tap says "Math!")
//   #/school/<subject>           bands: Seed and Sprout, plant art with 1 / 2 leaves, the number of
//                                full jars (stickers) for grown-ups; the band played last pulses
//   #/school/<subject>/<band>    skills: a card per skill (small art, the name for grown-ups, its
//                                marble jar); the suggested skill (first without a full jar) pulses
import { h, fromMarkup } from '../../core/dom.js';
import { leaver } from '../puzzles/common.js';
import { SAY } from './lines.js';
import { progressKey, readProgress, suggestSkill } from './progress.js';
import { bandArt, skillArt, stickerSVG } from './art.js';
import { skillsOf } from './content.js';
import { jarEl } from './jar.js';

const SUBJECT_ART = { math: 'count' }; // not spoken

export const progressOf = (ctx, content, subjectId) => (skill) =>
  readProgress(ctx.store.get(progressKey(subjectId, skill.id), null), content.jar);

export function mountSubjects(root, ctx, content) {
  const nav = leaver(ctx);
  ctx.chrome.setBack({ icon: 'home', to: '#/', label: 'Home' });
  ctx.chrome.setActions([]);
  ctx.instruct([SAY.ui.welcome, SAY.ui.pickSubject]);
  const tiles = content.subjects.map((s, i) => {
    const btn = h('button', { class: 'sc-subject', type: 'button', dataset: { subject: s.id, index: String(i) }, 'aria-label': s.name },
      h('span', { class: 'sc-subject-art' }, fromMarkup(skillArt(SUBJECT_ART[s.id] || 'count'))),
      h('span', { class: 'sc-label' }, s.name));
    btn.addEventListener('click', () => {
      if (nav.leaving) return;
      ctx.say(s.say); // voice: enumerated (data/school/index.json subject say)
      nav.go(btn, `#/school/${s.id}`, { delay: 600 });
    });
    return btn;
  });
  root.append(h('div', { class: 'sc-subjects', dataset: { count: String(tiles.length) } }, tiles));
  return nav.cleanup;
}

export function mountBands(root, ctx, content, subject, bands, single) {
  const nav = leaver(ctx);
  ctx.chrome.setBack(single ? { icon: 'home', to: '#/', label: 'Home' } : { icon: 'back', to: '#/school', label: 'Subjects' });
  ctx.chrome.setActions([]);
  ctx.instruct(single ? [SAY.ui.welcome, SAY.ui.pickBand] : SAY.ui.pickBand);
  const last = ctx.store.get(`band.${subject.id}`, null);
  const of = progressOf(ctx, content, subject.id);
  const cards = bands.map((b, i) => {
    const skills = skillsOf(content, subject.id, b.id);
    const stickers = skills.filter((s) => of(s).done).length;
    const btn = h('button', {
      class: `sc-band${b.id === last ? ' is-last' : ''}`,
      type: 'button',
      dataset: { band: b.id, index: String(i) },
      'aria-label': `${b.name}, ages ${b.ages}`,
    },
      h('span', { class: 'sc-band-art' }, fromMarkup(bandArt(b.leaves))),
      h('span', { class: 'sc-band-info' },
        h('span', { class: 'sc-label' }, b.name),
        h('span', { class: 'sc-small' }, `Ages ${b.ages}`),
        h('span', { class: 'sc-small' }, b.grades)),
      stickers ? h('span', { class: 'sc-count', 'aria-hidden': 'true' }, fromMarkup(stickerSVG()), h('span', null, String(stickers))) : null);
    btn.addEventListener('click', () => {
      if (nav.leaving) return;
      ctx.say(b.say); // voice: enumerated (data/school/index.json band say)
      ctx.store.set(`band.${subject.id}`, b.id);
      nav.go(btn, `#/school/${subject.id}/${b.id}`, { delay: 600 });
    });
    return btn;
  });
  root.append(h('div', { class: 'sc-bands', dataset: { count: String(cards.length) } }, cards));
  return nav.cleanup;
}

export function mountSkills(root, ctx, content, subject, band, skills) {
  const nav = leaver(ctx);
  ctx.chrome.setBack({ icon: 'back', to: `#/school/${subject.id}`, label: 'Levels' });
  ctx.chrome.setActions([]);
  ctx.instruct(SAY.ui.pickSkill);
  ctx.store.set(`band.${subject.id}`, band.id);
  const of = progressOf(ctx, content, subject.id);
  const next = suggestSkill(skills, of);
  const cards = skills.map((s, i) => {
    const p = of(s);
    const btn = h('button', {
      class: `sc-skill${next && next.id === s.id ? ' is-next' : ''}${p.done ? ' is-done' : ''}`,
      type: 'button',
      dataset: { skill: s.id, gen: s.gen, index: String(i) },
      'aria-label': s.name,
    },
      h('span', { class: 'sc-skill-art' }, fromMarkup(skillArt(s.gen))),
      h('span', { class: 'sc-skill-name' }, s.name),
      jarEl(p, content.jar).el);
    btn.addEventListener('click', () => {
      if (nav.leaving) return;
      // the practice screen speaks the skill's intro, so the tap itself only clicks
      nav.go(btn, `#/school/${subject.id}/${band.id}/${s.id}`, { delay: 300 });
    });
    return btn;
  });
  root.append(h('div', { class: 'sc-skills', dataset: { count: String(cards.length) } }, cards));
  return nav.cleanup;
}
