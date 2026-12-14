// Story Movie motion: PURE pose math (no DOM, no timers), shared by the runner (timeline.js), the
// stage (stage.js) and tools/test-story.mjs.
//
// A pose is { x, y, facing, lift, tilt, arm } in scene units (600 x 600, y down):
//   x, y    where the feet are;  facing 'left' | 'right' (right = as drawn)
//   lift    how far the body is raised (hops, walking bob)   tilt  body rock in degrees
//   arm     raised-paw angle in degrees about the shoulder (negative = up / back)
// A motion is { duration (ms), at(t) } where t runs 0..1 and at(t) returns
//   { x, y, facing }  absolute values (only motions that move the character), plus
//   { lift, tilt, arm }  offsets that are ADDED to whatever else the character is doing,
// so two motions of one character in a "with" group combine (e.g. walk + wave).
// Reduced motion: walks become an instant move after a short beat, hops and bounces stay still,
// a wave just holds the paw up; the beats keep the story's pacing.
//
// Props (ball, kite, cake ...; scene `props`) use the same poses plus `show` (0 = hidden, 1 = there;
// absolute, like x and y): move-to glides them (no steps, no turning), jump bounces them, appear /
// disappear pop them in and out.

export const DEFAULT_SIZE = 0.6;
export const PROP_SIZE = 1; // props are drawn in scene units
export const POP_MS = 360; // appear / disappear
export const PROP_HOP_SIZE = 0.6; // a prop's hop is as high as a size-0.6 character's
export const WALK_S = 1.5; // default enter / move-to time
export const HOP_MS = 520; // one hop
export const HOP_UP = 70; // hop height at size 1 (scene units)
export const WAVE_MS = 620; // one wave
export const WAVE_UP = -30; // paw up (degrees)
export const WAVE_DOWN = 12; // paw down
export const TILT_WAVE = 7; // whole-body rock when an animal has no arm rig
export const BOUNCE_MS = 380; // the little bounce when a character starts talking
export const BOUNCE_UP = 22;
export const REDUCED_BEAT_MS = 400; // reduced motion: how long a still "motion" lasts
export const FADE_MS = 300; // scene change (0 with reduced motion)
export const OFFSTAGE_GAP = 20; // characters that enter start this far past the scene edge

const SCENE_W = 600;
const n = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t)); // ease in-out

export function sizeOf(character) {
  const s = n(character && character.size, DEFAULT_SIZE);
  return s > 0 ? s : DEFAULT_SIZE;
}

/** The side a character walks in from: its `from`, else the side nearer to its x. */
export function enterSide(character, action) {
  if (action && (action.from === 'left' || action.from === 'right')) return action.from;
  return n(character && character.x, 300) < SCENE_W / 2 ? 'left' : 'right';
}

/** Feet x just past the scene edge on `side`, so the whole box is hidden. */
export function offstageX(character, side) {
  const half = 150 * sizeOf(character) + OFFSTAGE_GAP;
  return side === 'left' ? -half : SCENE_W + half;
}

export const restPose = (x, y, facing) => ({ x, y, facing: facing === 'left' ? 'left' : 'right', lift: 0, tilt: 0, arm: 0 });

/**
 * Starting poses of a scene's characters: { who: pose }. A character whose timeline has an
 * `enter` starts off-stage on its entry side, facing the way it will walk.
 */
export function initialPoses(scene) {
  const out = {};
  const timeline = Array.isArray(scene && scene.timeline) ? scene.timeline : [];
  for (const c of Array.isArray(scene && scene.characters) ? scene.characters : []) {
    if (!c || typeof c.id !== 'string') continue;
    const enter = timeline.find((a) => a && a.action === 'enter' && a.who === c.id);
    if (enter) {
      const side = enterSide(c, enter);
      out[c.id] = restPose(offstageX(c, side), n(c.y), side === 'left' ? 'right' : 'left');
    } else out[c.id] = restPose(n(c.x), n(c.y), c.facing);
  }
  for (const p of Array.isArray(scene && scene.props) ? scene.props : []) {
    if (!p || typeof p.id !== 'string') continue;
    out[p.id] = { ...restPose(n(p.x), n(p.y), 'right'), show: p.hidden === true ? 0 : 1 };
  }
  return out;
}

export function propSize(prop) {
  const s = n(prop && prop.size, PROP_SIZE);
  return s > 0 ? s : PROP_SIZE;
}

/** A prop glides to (x, y): eased, no steps, a little sway. */
export function glideMotion(from, x, y, { duration, reduced = false } = {}) {
  if (reduced) return { duration: REDUCED_BEAT_MS, at: (t) => (t >= 1 ? { x, y } : { x: from.x, y: from.y }) };
  return {
    duration,
    at(t) {
      t = clamp01(t);
      if (t >= 1) return { x, y };
      const e = ease(t);
      return { x: from.x + (x - from.x) * e, y: from.y + (y - from.y) * e, tilt: Math.sin(2 * Math.PI * t) * 6 };
    },
  };
}

/** A prop pops in (show 0 -> 1, a small overshoot) or out (1 -> 0). */
export function popMotion(appear, { reduced = false } = {}) {
  const end = appear ? 1 : 0;
  if (reduced) return { duration: REDUCED_BEAT_MS, at: (t) => (t >= 1 ? { show: end } : {}) };
  return {
    duration: POP_MS,
    at(t) {
      t = clamp01(t);
      if (t >= 1) return { show: end };
      if (!appear) return { show: 1 - ease(t) };
      return { show: t < 0.7 ? (t / 0.7) * 1.15 : 1.15 - ((t - 0.7) / 0.3) * 0.15 };
    },
  };
}

/** Walking time in ms for enter / move-to. */
export const walkMs = (action) => Math.round(Math.max(0.2, Math.min(5, n(action && action.duration, WALK_S))) * 1000);
const times = (action, d) => Math.max(1, Math.min(3, Math.round(n(action && action.times, d))));

/** Walk from pose `from` to (x, y), facing the way it goes; ends facing `endFacing` (default: that way). */
export function walkMotion(from, x, y, { duration, size = DEFAULT_SIZE, endFacing, reduced = false } = {}) {
  const dir = x > from.x ? 'right' : x < from.x ? 'left' : from.facing;
  const end = endFacing || dir;
  if (reduced) {
    return { duration: REDUCED_BEAT_MS, at: (t) => (t >= 1 ? { x, y, facing: end } : { x: from.x, y: from.y, facing: from.facing }) };
  }
  const dist = Math.hypot(x - from.x, y - from.y);
  const steps = Math.max(1, Math.round(dist / (90 * size))); // about one step per box width
  return {
    duration,
    at(t) {
      t = clamp01(t);
      if (t >= 1) return { x, y, facing: end };
      const e = ease(t);
      const phase = Math.sin(Math.PI * steps * t);
      return {
        x: from.x + (x - from.x) * e,
        y: from.y + (y - from.y) * e,
        facing: dir,
        lift: Math.abs(phase) * 9 * size,
        tilt: phase * 3,
      };
    },
  };
}

/** `times` happy hops in place. */
export function hopMotion(count = 1, { size = DEFAULT_SIZE, reduced = false } = {}) {
  if (reduced) return { duration: REDUCED_BEAT_MS, at: () => ({}) };
  return {
    duration: HOP_MS * count,
    at(t) {
      t = clamp01(t);
      const k = (t * count) % 1;
      return { lift: t >= 1 ? 0 : Math.sin(Math.PI * k) * HOP_UP * size };
    },
  };
}

/** Wave the raised paw `count` times (arm rig), or rock the whole body (no rig). */
export function waveMotion(count = 2, { hasArm = true, reduced = false } = {}) {
  if (reduced) return { duration: REDUCED_BEAT_MS, at: (t) => (hasArm && t < 1 ? { arm: WAVE_UP } : {}) };
  return {
    duration: WAVE_MS * count,
    at(t) {
      t = clamp01(t);
      if (t >= 1) return {};
      const s = Math.sin(2 * Math.PI * count * t);
      if (!hasArm) return { tilt: -s * TILT_WAVE };
      return { arm: s > 0 ? s * WAVE_UP : -s * WAVE_DOWN };
    },
  };
}

/** The little bounce when a character starts to talk (also a tap on a character: a hop). */
export function bounceMotion({ size = DEFAULT_SIZE, reduced = false } = {}) {
  if (reduced) return { duration: 0, at: () => ({}) };
  return { duration: BOUNCE_MS, at: (t) => ({ lift: t >= 1 ? 0 : Math.sin(Math.PI * clamp01(t)) * BOUNCE_UP * size }) };
}

/**
 * The motion of one timeline step for character `c` (its scene entry) currently at `pose`.
 * Returns null for steps that do not move anyone (say, wait, narrate).
 */
export function motionFor(step, c, pose, { hasArm = true, reduced = false } = {}) {
  if (c && c.prop) {
    switch (step.kind) {
      case 'move-to':
        return glideMotion(pose, n(step.x, pose.x), step.y == null ? pose.y : n(step.y, pose.y), { duration: walkMs(step), reduced });
      case 'jump':
        return hopMotion(times(step, 1), { size: PROP_HOP_SIZE, reduced });
      case 'appear':
      case 'disappear':
        return popMotion(step.kind === 'appear', { reduced });
      default:
        return null;
    }
  }
  const size = sizeOf(c);
  switch (step.kind) {
    case 'enter':
      return walkMotion(pose, n(c.x), n(c.y), { duration: walkMs(step), size, endFacing: c.facing === 'left' ? 'left' : 'right', reduced });
    case 'move-to':
      return walkMotion(pose, n(step.x, pose.x), step.y == null ? pose.y : n(step.y, pose.y), { duration: walkMs(step), size, reduced });
    case 'jump':
      return hopMotion(times(step, 1), { size, reduced });
    case 'wave':
      return waveMotion(times(step, 2), { hasArm, reduced });
    default:
      return null;
  }
}

/** Base pose + the outputs of the motions running now ([{ at, t }]) -> the pose to draw. */
export function composePose(base, running = []) {
  const p = { ...base, lift: n(base.lift), tilt: n(base.tilt), arm: n(base.arm) };
  for (const { at, t } of running) {
    const o = at(t) || {};
    if (o.x != null) p.x = o.x;
    if (o.y != null) p.y = o.y;
    if (o.facing) p.facing = o.facing;
    if (o.show != null) p.show = o.show;
    p.lift += n(o.lift);
    p.tilt += n(o.tilt);
    p.arm += n(o.arm);
  }
  return p;
}

// ---- timing of spoken lines ------------------------------------------------------------------
export const LINE_MIN_MS = 1500;
export const LINE_MAX_MS = 7000;
export const LINE_GAP_MS = 300; // breath after every line

/**
 * How long a line takes when it cannot be heard (voice off, clip failed, app muted): about the
 * time Emma needs to say it, so the movie never races through. Based on the word count.
 */
export function lineMs(text) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean).length;
  return Math.max(LINE_MIN_MS, Math.min(LINE_MAX_MS, 600 + 380 * words));
}
