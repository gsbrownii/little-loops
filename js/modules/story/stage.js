// Story Movie stage: the DOM side of the runner's `renderer` (timeline.js). It draws a scene once
// with scene.js renderStage (background + cast, painted by cast.js) and then only changes
// attributes: the character group's transform for walking / hopping / tilting / turning, the arm
// group's rotate for waving, a speech bubble over whoever talks plus a glowing spot at their feet
// (a cue that is not motion, so it also works with reduced motion). It never re-renders the SVG per
// frame. Scene changes fade in over FADE_MS with the Web Animations API (instant with reduced
// motion). The runner drives every frame; the stage's only timer is flash()'s (cleared on a scene
// change and on destroy).
//
//   const stage = createStage(hostEl, { art, painting, reducedMotion, strokeWidth });
//   createRunner({ program, renderer: stage, ... });
//   stage.whoAt(event.target, { x: clientX, y: clientY })  -> the id a tap is for, or null
//   stage.hitBox(who)  -> its tap box in client px (at least TAP_MIN_PX square)
//   stage.destroy()
import { renderStage, characterTransform, armTransform, propTransform } from '../coloring/scene.js';
import { sceneCast } from './cast.js';
import { FADE_MS, sizeOf, propSize } from './motion.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SCENE = 600;
// scene units; `up` = above the feet and `nudge` = sideways, per unit of size
const BUBBLE = { w: 74, h: 50, up: 300, nudge: 15 };
export const FLASH_MS = 450; // a tap with reduced motion: how long the spot shows
export const TAP_MIN_PX = 64; // a character or prop answers taps within at least this box (CSS px)

/** The glow under whoever talks: an ellipse at the feet (scaled by the character's size). */
function makeSpot() {
  const e = document.createElementNS(SVG_NS, 'ellipse');
  e.setAttribute('class', 'sm-spot');
  e.setAttribute('cx', '0');
  e.setAttribute('cy', '0');
  e.setAttribute('rx', '125');
  e.setAttribute('ry', '26');
  e.setAttribute('fill', '#FFE14D');
  e.setAttribute('fill-opacity', '0.75');
  e.setAttribute('stroke', '#FFFFFF');
  e.setAttribute('stroke-width', '6');
  e.setAttribute('visibility', 'hidden');
  e.setAttribute('pointer-events', 'none');
  return e;
}

/** A speech bubble (three dots, no text) as an SVG group, hidden until a character talks. */
function makeBubble() {
  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('class', 'sm-bubble');
  g.setAttribute('visibility', 'hidden');
  g.setAttribute('pointer-events', 'none');
  g.innerHTML = `<path d="M${-BUBBLE.w / 2} ${-BUBBLE.h} h${BUBBLE.w} a10 10 0 0 1 10 10 v${BUBBLE.h - 20} a10 10 0 0 1 -10 10 h${-BUBBLE.w / 2 + 12} l-12 14 l-2 -14 h${-BUBBLE.w / 2 + 2} a10 10 0 0 1 -10 -10 v${-(BUBBLE.h - 20)} a10 10 0 0 1 10 -10 Z" fill="#FFFFFF" stroke="#2B2D42" stroke-width="4" stroke-linejoin="round"/>`
    + [-20, 0, 20].map((dx) => `<circle cx="${dx}" cy="${-BUBBLE.h / 2}" r="6" fill="#2B2D42"/>`).join('');
  return g;
}

export function createStage(host, { art, painting = null, reducedMotion = false, strokeWidth } = {}) {
  let svg = null;
  let refs = new Map(); // who -> { g, size, arms: [{ el, pivot }], pose }
  let bubble = null;
  let spot = null;
  let talker; // who has the bubble
  let flashWho; // who has the spot after a reduced-motion tap
  let flashTimer = 0;
  const fades = new Set();

  // The bubble sits over the speaker's head (its tail points down at it), nudged a little AWAY from
  // the nearest other character, so in a dialogue it never floats between the two.
  function placeBubble() {
    if (!bubble) return;
    const r = talker != null ? refs.get(talker) : null;
    if (!r || !r.pose) { bubble.setAttribute('visibility', 'hidden'); placeSpot(); return; }
    let near = null;
    for (const [id, o] of refs) {
      if (id === talker || o.prop || !o.pose) continue;
      if (!near || Math.abs(o.pose.x - r.pose.x) < Math.abs(near.pose.x - r.pose.x)) near = o;
    }
    const away = near ? (near.pose.x > r.pose.x ? -1 : 1) : (r.pose.facing === 'left' ? -1 : 1);
    const half = BUBBLE.w / 2 + 12;
    const x = Math.max(half, Math.min(SCENE - half, r.pose.x + away * BUBBLE.nudge * r.size));
    const y = r.pose.y - r.pose.lift - BUBBLE.up * r.size;
    bubble.setAttribute('transform', `translate(${Math.round(x)} ${Math.round(Math.max(BUBBLE.h + 4, y))})`);
    bubble.setAttribute('visibility', 'visible');
    placeSpot();
  }

  // The "who is talking" spot: a soft glow on the ground under the speaker (or, for a moment, under
  // a character tapped with reduced motion). Not motion, so it also works with reduced motion.
  function placeSpot() {
    if (!spot) return;
    const who = talker != null ? talker : flashWho;
    const r = who != null ? refs.get(who) : null;
    if (!r || !r.pose || (r.prop && !(Number(r.pose.show) > 0))) { spot.setAttribute('visibility', 'hidden'); return; }
    const s = r.prop ? 0.5 * r.size : r.size;
    spot.setAttribute('transform', `translate(${Math.round(r.pose.x)} ${Math.round(r.pose.y)}) scale(${Math.round(s * 100) / 100})`);
    spot.setAttribute('visibility', 'visible');
  }
  function clearFlash() {
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = 0;
    flashWho = undefined;
  }

  const stage = {
    /** Draw scene `scene` (a compiled program scene) with its characters at `poses`. */
    scene(index, scene, poses) {
      const cast = sceneCast(art, scene, painting);
      const byWho = new Map((scene.characters || []).map((c) => [c.id, c]));
      const propOf = new Map((scene.props || []).map((p) => [p.id, p]));
      const markup = renderStage({
        background: cast.background || undefined,
        fills: cast.fills,
        mode: 'thumb',
        ...(strokeWidth ? { strokeWidth } : {}),
        className: 'sm-scene',
        characters: cast.characters.map((c) => ({ ...c, size: sizeOf(byWho.get(c.who)), pose: poses[c.who] })),
        props: cast.props.map((p) => ({ ...p, size: propSize(propOf.get(p.who)), pose: poses[p.who] })),
      });
      const wrap = document.createElement('div');
      wrap.innerHTML = markup;
      const next = wrap.firstElementChild;
      const old = svg;
      svg = next;
      host.appendChild(next);
      refs = new Map();
      for (const g of next.querySelectorAll('g.ch[data-who]')) {
        const who = g.getAttribute('data-who');
        const prop = g.classList.contains('ch-prop');
        const arms = [...g.querySelectorAll('.ch-arm, .ch-hand')].map((el) => {
          const [x, y] = (el.getAttribute('data-pivot') || '0 0').split(' ').map(Number);
          return { el, pivot: { x, y } };
        });
        const size = prop ? propSize(propOf.get(who)) : sizeOf(byWho.get(who));
        refs.set(who, { g, prop, size, arms, pose: poses[who] ? { ...poses[who] } : null, mine: false });
        if (prop) g.style.visibility = poses[who] && !(Number(poses[who].show) > 0) ? 'hidden' : '';
      }
      for (const c of cast.characters) if (refs.has(c.who)) refs.get(c.who).mine = c.mine;
      bubble = makeBubble();
      next.appendChild(bubble);
      spot = makeSpot();
      const firstCh = next.querySelector('g.ch');
      if (firstCh) firstCh.parentNode.insertBefore(spot, firstCh);
      else next.appendChild(spot);
      talker = undefined;
      clearFlash();
      if (old) {
        if (reducedMotion || typeof next.animate !== 'function') old.remove();
        else {
          next.style.position = 'absolute';
          next.style.inset = '0';
          const a = next.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: 'ease-out' });
          fades.add(a);
          const done = () => { fades.delete(a); old.remove(); next.style.position = ''; next.style.inset = ''; };
          a.onfinish = done;
          a.oncancel = done;
        }
      }
    },
    /** Move one character (motion.js pose). */
    pose(who, pose) {
      const r = refs.get(who);
      if (!r) return;
      r.pose = pose;
      if (r.prop) {
        r.g.setAttribute('transform', propTransform(pose, r.size));
        r.g.style.visibility = Number(pose.show) > 0 ? '' : 'hidden';
        return;
      }
      r.g.setAttribute('transform', characterTransform(pose, r.size));
      for (const a of r.arms) a.el.setAttribute('transform', armTransform(pose.arm, a.pivot));
      if (talker === who) placeBubble();
      else if (flashWho === who) placeSpot();
    },
    /** Show or hide the speech bubble and the spot (who = null: the narrator, neither). */
    talk(who, on) {
      for (const [id, r] of refs) if (!r.prop) r.g.classList.toggle('is-talking', !!on && id === who);
      talker = on && who != null ? who : undefined;
      if (talker !== undefined) clearFlash();
      placeBubble();
    },
    /** A tap with reduced motion (no hop): the spot shows under `who` for FLASH_MS. */
    flash(who) {
      if (!refs.has(who) || talker !== undefined) return;
      clearFlash();
      flashWho = who;
      placeSpot();
      flashTimer = setTimeout(() => { flashTimer = 0; flashWho = undefined; placeSpot(); }, FLASH_MS);
    },
    end() {
      stage.talk(null, false);
    },
    /**
     * The character (or prop) id a tap is for, or null. A tap ON a drawing picks it; a tap next to
     * one picks the nearest drawing whose box, grown to at least TAP_MIN_PX square around its
     * middle, holds the tap (small props and characters on small screens). point = { x, y } in
     * client px (the click's clientX / clientY).
     */
    whoAt(target, point) {
      const g = target && typeof target.closest === 'function' ? target.closest('g.ch[data-who]') : null;
      if (g && svg && svg.contains(g)) return g.getAttribute('data-who');
      if (!svg || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
      let best = null;
      let bestD = Infinity;
      for (const who of refs.keys()) {
        const box = stage.hitBox(who);
        if (!box || point.x < box.left || point.x > box.right || point.y < box.top || point.y > box.bottom) continue;
        const d = Math.hypot(point.x - (box.left + box.right) / 2, point.y - (box.top + box.bottom) / 2);
        if (d < bestD) { bestD = d; best = who; }
      }
      return best;
    },
    /** The tap box of `who` in client px ({ left, top, right, bottom, width, height }), or null when not shown. */
    hitBox(who) {
      const r = refs.get(who);
      if (!r || !r.g.isConnected || r.g.style.visibility === 'hidden') return null;
      const b = r.g.getBoundingClientRect();
      if (!(b.width > 0 && b.height > 0)) return null;
      const w = Math.max(TAP_MIN_PX, b.width);
      const h = Math.max(TAP_MIN_PX, b.height);
      const cx = b.left + b.width / 2;
      const cy = b.top + b.height / 2;
      return { left: cx - w / 2, top: cy - h / 2, right: cx + w / 2, bottom: cy + h / 2, width: w, height: h };
    },
    /** True when that character wears the child's own colors. */
    isMine(who) { return !!refs.get(who)?.mine; },
    /** True when `who` is a prop (not a character). */
    isProp(who) { return !!refs.get(who)?.prop; },
    get svg() { return svg; },
    destroy() {
      clearFlash();
      for (const a of fades) { try { a.cancel(); } catch { /* ignore */ } }
      fades.clear();
      if (svg) svg.remove();
      svg = null;
      refs = new Map();
      bubble = null;
      spot = null;
    },
  };
  return stage;
}
