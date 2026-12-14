// Puzzle Box — module entry (see docs/ARCHITECTURE.md, "Module spec: Puzzle Box").
//   #/puzzles                          kind picker: Jigsaw, Picture sudoku, Sliding tiles, Mazes
//   #/puzzles/<kind>                   tier picker: little / big / super
//   #/puzzles/jigsaw/<tier>            picture picker (My painting + the curated pictures)
//   #/puzzles/jigsaw/<tier>/<pic>      a jigsaw (pic = a picture id, or 'mine')
//   #/puzzles/sudoku/<tier>            a picture sudoku (restored if one is unfinished, else new)
//   #/puzzles/sliding/<tier>           sliding tiles (restored if unfinished, else new)
//   #/puzzles/maze/<tier>              a maze (restored if unfinished, else new)
// Anything else redirects with replace: true to the nearest picker. A kind that is not ready
// (KINDS in content.js) redirects to #/puzzles.
// Pure: content.js (settings rules), cuts.js (jigsaw cuts), sudoku.js (grid generator),
// sliding.js (boards, trail, hints), maze.js (maze generator, walking), rng.js, lines.js (spoken
// lines). Screens: picker.js, jigsaw-play.js, sudoku-play.js, sliding-play.js, maze-play.js.
// Saves: save.js.
// Content: data/puzzles/puzzles.json (format puzzles/1).
import { loadParts } from '../coloring/parts.js';
import { FILE, kindById, prepareContent, resolveIds, MINE } from './content.js';
import { mountKinds, mountTiers, mountPictures } from './picker.js';
import { mountJigsaw } from './jigsaw-play.js';
import { mountSudoku } from './sudoku-play.js';
import { mountSliding } from './sliding-play.js';
import { mountMaze } from './maze-play.js';
import { readPainting, loadCurrent } from './save.js';

/**
 * The jigsaw pictures that can be drawn: My painting (when there is one) + the curated ones.
 * With `tierId`: while an unfinished jigsaw of My painting on that tier is saved, My painting is
 * that save's own snapshot (save.js), so a later painting in Coloring never changes it.
 */
async function jigsawPictures(ctx, content, tierId = null) {
  const parts = await loadParts(ctx.loadJSON);
  const out = [];
  const save = tierId ? loadCurrent(ctx.store, 'jigsaw', tierId, MINE) : null;
  const snap = save && save.art && typeof save.art === 'object' && save.art.fills && typeof save.art.fills === 'object'
    && resolveIds(parts, save.art) ? save.art : null;
  const painting = snap || readPainting();
  const add = (id, say, ids, fills) => {
    const resolved = resolveIds(parts, ids);
    if (!resolved) {
      console.warn(`[puzzles] picture ${id}: its Coloring parts are missing, skipped`);
      return;
    }
    out.push({ id, say, parts: resolved, fills: { ...fills }, placement: parts.placement, ids });
  };
  if (painting) add(MINE, null, painting, painting.fills);
  for (const p of content.pictures) add(p.id, p.say, { animal: p.animal, accessory: p.accessory, background: p.background }, p.fills);
  return { parts, pictures: out };
}

async function mountJigsawRoute(root, ctx, content, tier, rest) {
  const base = `#/puzzles/jigsaw/${encodeURIComponent(tier.id)}`;
  if (rest.length > 1) { ctx.navigate(base, { replace: true }); return undefined; }
  const { pictures } = await jigsawPictures(ctx, content, tier.id);
  if (!ctx.isActive()) return undefined;
  if (!rest.length) return mountPictures(root, ctx, tier, pictures);
  const pic = pictures.find((p) => p.id === rest[0]);
  if (!pic) { ctx.navigate(base, { replace: true }); return undefined; }
  ctx.store.set('last.jigsaw', tier.id);
  return mountJigsaw(root, ctx, { tier, pic, pictures });
}

export default {
  id: 'puzzles',

  async mount(root, ctx) {
    const [kindId, tierId, ...rest] = ctx.params;
    const doc = await ctx.loadJSON(FILE);
    if (!ctx.isActive()) return undefined;
    const content = prepareContent(doc, (msg) => console.warn(msg));
    if (kindId == null) return mountKinds(root, ctx, content);
    const kind = kindById(kindId);
    const tiers = kind && kind.ready && content[kind.id] ? content[kind.id].tiers : [];
    if (!tiers.length) { ctx.navigate('#/puzzles', { replace: true }); return undefined; }
    if (tierId == null) return mountTiers(root, ctx, content, kind.id);
    const tier = tiers.find((t) => t.id === tierId);
    if (!tier) { ctx.navigate(`#/puzzles/${kind.id}`, { replace: true }); return undefined; }
    if (kind.id === 'jigsaw') return mountJigsawRoute(root, ctx, content, tier, rest);
    if (rest.length) { ctx.navigate(`#/puzzles/${kind.id}/${encodeURIComponent(tier.id)}`, { replace: true }); return undefined; }
    if (kind.id === 'sudoku') {
      ctx.store.set('last.sudoku', tier.id);
      return mountSudoku(root, ctx, { tier, symbols: content.sudoku.symbols });
    }
    // sliding tiles and mazes draw from the curated pictures (the picture / the animal)
    const { pictures } = await jigsawPictures(ctx, content);
    if (!ctx.isActive()) return undefined;
    const curated = pictures.filter((p) => p.id !== MINE);
    if (!curated.length) { ctx.navigate('#/puzzles', { replace: true }); return undefined; }
    ctx.store.set(`last.${kind.id}`, tier.id);
    if (kind.id === 'sliding') return mountSliding(root, ctx, { tier, pictures: curated });
    return mountMaze(root, ctx, { tier, pictures: curated });
  },
};
