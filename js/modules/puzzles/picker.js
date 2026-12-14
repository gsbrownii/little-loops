// Puzzle Box — the picker screens.
//   #/puzzles                 four kind tiles: Jigsaw, Picture sudoku, Sliding tiles, Mazes
//                             (a kind that is not ready yet is grayed with a lock: "coming soon")
//   #/puzzles/<kind>          three tier cards: Little / Big / Super (1-3 stars), each with a small
//                             board drawn from the tier's real size, a done count and, for the
//                             tier of an unfinished puzzle, a play badge. The last tier played pulses.
//   #/puzzles/jigsaw/<tier>   the pictures: "My painting" first (when Coloring has a colored one),
//                             then the curated pictures, each with a check mark once done
import { h, icon, fromMarkup, flash } from '../../core/dom.js';
import { renderScene } from '../coloring/scene.js';
import { KINDS } from './content.js';
import { kindArt, tierArt, starSVG } from './art.js';
import { SAY } from './lines.js';
import { leaver } from './common.js';
import { inProgress, paintingKey, isDoneMark } from './save.js';

const TITLES = { jigsaw: 'Jigsaw', sudoku: 'Picture sudoku', sliding: 'Sliding tiles', maze: 'Mazes' }; // not spoken

/** `content.<kind>.tiers` non-empty? (a kind whose settings are broken is "resting") */
const hasTiers = (content, id) => !!(content[id] && Array.isArray(content[id].tiers) && content[id].tiers.length);

export function mountKinds(root, ctx, content) {
  const nav = leaver(ctx);
  ctx.chrome.setBack({ icon: 'home', to: '#/', label: 'Home' });
  ctx.chrome.setActions([]);
  ctx.instruct(SAY.pickKind);
  const tiles = KINDS.map((k) => {
    const ready = k.ready && hasTiers(content, k.id);
    const btn = h('button', {
      class: `pz-kind${ready ? '' : ' is-locked'}`,
      type: 'button',
      dataset: { kind: k.id, status: ready ? 'ready' : 'locked' },
      'aria-label': ready ? TITLES[k.id] : `${TITLES[k.id]} (coming soon)`,
    },
      h('span', { class: 'pz-kind-art' }, fromMarkup(kindArt(k.id))),
      h('span', { class: 'pz-kind-label' }, TITLES[k.id]),
      ready ? null : h('span', { class: 'pz-lock' }, icon('lock')),
      ready && inProgress(ctx.store, k.id) ? h('span', { class: 'pz-saved', 'aria-hidden': 'true' }, icon('play')) : null);
    btn.addEventListener('click', () => {
      if (nav.leaving) return;
      if (!ready) {
        ctx.sound.play('locked');
        flash(btn, 'wobble');
        ctx.say(k.ready ? SAY.resting : SAY.soon[k.id] || SAY.resting);
        return;
      }
      ctx.say(SAY.kind[k.id]);
      nav.go(btn, `#/puzzles/${k.id}`, { delay: 500 });
    });
    return btn;
  });
  root.append(h('div', { class: 'pz-kinds' }, tiles));
  return nav.cleanup;
}

export function mountTiers(root, ctx, content, kind) {
  const nav = leaver(ctx);
  ctx.chrome.setBack({ icon: 'back', to: '#/puzzles', label: 'All puzzles' });
  ctx.chrome.setActions([]);
  ctx.instruct(SAY.pickTier);
  const tiers = content[kind].tiers;
  const last = ctx.store.get(`last.${kind}`, null);
  const saved = inProgress(ctx.store, kind);
  const doneCount = (t) => {
    if (kind === 'jigsaw') {
      const done = ctx.store.get(`done.jigsaw.${t.id}`, {});
      return done && typeof done === 'object' ? Object.values(done).filter(isDoneMark).length : 0;
    }
    const n = Number(ctx.store.get(`solved.${kind}.${t.id}`, 0));
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  };
  const cards = tiers.map((t, i) => {
    const count = doneCount(t);
    const btn = h('button', {
      class: `pz-tier${t.id === last ? ' is-last' : ''}`,
      type: 'button',
      dataset: { tier: t.id, index: String(i) },
      'aria-label': `${t.name}, ages ${t.ages}${count ? `, ${count} done` : ''}`,
    },
      h('span', { class: 'pz-tier-art' }, fromMarkup(tierArt(kind, t))),
      h('span', { class: 'pz-tier-info' },
        h('span', { class: 'pz-tier-stars' }, Array.from({ length: t.stars }, () => h('span', { class: 'pz-star' }, fromMarkup(starSVG())))),
        h('span', { class: 'pz-tier-name' }, t.name),
        h('span', { class: 'pz-tier-ages' }, `Ages ${t.ages}`)),
      count ? h('span', { class: 'pz-count', 'aria-hidden': 'true' }, icon('check'), h('span', null, String(count))) : null,
      saved && saved.tier === t.id ? h('span', { class: 'pz-saved', 'aria-hidden': 'true' }, icon('play')) : null);
    btn.addEventListener('click', () => {
      if (nav.leaving) return;
      ctx.say(t.say); // voice: enumerated (data/puzzles/puzzles.json tier say)
      nav.go(btn, `#/puzzles/${kind}/${encodeURIComponent(t.id)}`, { delay: 600 });
    });
    return btn;
  });
  root.append(h('div', { class: 'pz-tiers' }, cards));
  return nav.cleanup;
}

/**
 * The jigsaw picture list. pictures: [{ id, say, parts: { animal, accessory, background },
 * fills, placement }], the painting first when there is one (id 'mine').
 */
export function mountPictures(root, ctx, tier, pictures) {
  const nav = leaver(ctx);
  ctx.chrome.setBack({ icon: 'back', to: '#/puzzles/jigsaw', label: 'Sizes' });
  ctx.chrome.setActions([]);
  ctx.instruct(SAY.pickPicture);
  const done = ctx.store.get(`done.jigsaw.${tier.id}`, {}) || {};
  const saved = inProgress(ctx.store, 'jigsaw');
  const tiles = pictures.map((p, i) => {
    const svg = renderScene({ ...p.parts, accessory: p.parts.accessory || undefined, placement: p.placement, fills: p.fills, mode: 'thumb', className: 'pz-pic-svg' });
    // My painting: done only when THIS painting was finished (its key, save.js paintingKey)
    const isDone = p.id === 'mine' ? done.mine === paintingKey({ ...p.ids, fills: p.fills }) : done[p.id] === true;
    const btn = h('button', {
      class: `pz-pic${p.id === 'mine' ? ' is-mine' : ''}`,
      type: 'button',
      dataset: { pic: p.id, index: String(i) },
      'aria-label': p.id === 'mine' ? 'My painting' : p.say,
    },
      fromMarkup(svg),
      p.id === 'mine' ? h('span', { class: 'pz-pic-mine', 'aria-hidden': 'true' }, icon('brush')) : null,
      isDone ? h('span', { class: 'pz-pic-done', 'aria-hidden': 'true' }, icon('check')) : null,
      saved && saved.tier === tier.id && saved.pic === p.id ? h('span', { class: 'pz-saved', 'aria-hidden': 'true' }, icon('play')) : null);
    btn.addEventListener('click', () => {
      if (nav.leaving) return;
      ctx.say(p.id === 'mine' ? SAY.myPainting : p.say); // voice: enumerated (picture say)
      nav.go(btn, `#/puzzles/jigsaw/${encodeURIComponent(tier.id)}/${encodeURIComponent(p.id)}`, { delay: 600 });
    });
    return btn;
  });
  root.append(h('div', { class: 'pz-pics', dataset: { count: String(tiles.length) } }, tiles));
  return nav.cleanup;
}
