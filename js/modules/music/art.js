// Loop Band - pictures, as <svg> strings (original art; colors come from data/music/band.json).
// DOM-free: the screens turn them into elements.
import { STEPS, LAYERS, NOTES } from './model.js';

const INK = '#2B2D42';
const S = `stroke="${INK}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"`;
const svg = (body, cls = '') => `<svg class="${cls}" viewBox="0 0 64 64" aria-hidden="true" focusable="false">${body}</svg>`;

/** The instrument pictures (64 x 64), drawn in the instrument's color. */
export function instrumentSVG(id, color, cls = 'lb-inst-art') {
  switch (id) {
    case 'drum':
      return svg(`<path d="M44 8 L33 26 M20 8 L31 26" ${S} stroke-width="4.5"/><circle cx="44" cy="8" r="4" fill="#FFFFFF" ${S}/><circle cx="20" cy="8" r="4" fill="#FFFFFF" ${S}/>
        <path d="M10 30 V48 C10 54 20 58 32 58 C44 58 54 54 54 48 V30" fill="${color}" ${S}/>
        <path d="M10 34 L20 52 L32 36 L44 52 L54 34" fill="none" stroke="#FFFFFF" stroke-width="3" stroke-linejoin="round"/>
        <ellipse cx="32" cy="30" rx="22" ry="8" fill="#FFF6E0" ${S}/>`, cls);
    case 'clap':
      return svg(`<g transform="rotate(-18 24 36)"><rect x="12" y="16" width="20" height="36" rx="10" fill="${color}" ${S}/></g>
        <g transform="rotate(18 40 36)"><rect x="32" y="16" width="20" height="36" rx="10" fill="${color}" ${S}/></g>
        <path d="M32 4 V11 M18 8 L22 14 M46 8 L42 14" ${S}/>`, cls);
    case 'bass':
      return svg(`<path d="M24 46 V12 L52 6 V40" fill="none" ${S} stroke-width="5"/><path d="M24 14 L52 8 V16 L24 22 Z" fill="${INK}"/>
        <ellipse cx="17" cy="47" rx="9" ry="7" fill="${color}" ${S} transform="rotate(-20 17 47)"/>
        <ellipse cx="45" cy="41" rx="9" ry="7" fill="${color}" ${S} transform="rotate(-20 45 41)"/>`, cls);
    case 'bells':
      return svg(`<path d="M32 6 V10" ${S}/><path d="M14 46 C18 40 16 22 22 16 C26 12 38 12 42 16 C48 22 46 40 50 46 Z" fill="${color}" ${S}/>
        <rect x="10" y="45" width="44" height="7" rx="3.5" fill="${color}" ${S}/><circle cx="32" cy="56" r="4.5" fill="#FFD166" ${S}/>
        <path d="M24 22 C22 28 22 34 22 38" fill="none" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round" opacity="0.8"/>`, cls);
    default:
      return svg(`<circle cx="32" cy="32" r="22" fill="${color}" ${S}/>`, cls);
  }
}

/** Speed button pictures: one, two or three arrows. */
export function tempoSVG(tempo) {
  const n = tempo === 'slow' ? 1 : tempo === 'fast' ? 3 : 2;
  const w = 12;
  const x0 = 24 - ((n - 1) * w) / 2;
  const arrows = Array.from({ length: n }, (_, i) => `<path d="M${x0 + i * w - 5} 12 L${x0 + i * w + 5} 24 L${x0 + i * w - 5} 36" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
  return `<svg class="icon" viewBox="0 0 48 48" aria-hidden="true" focusable="false">${arrows}</svg>`;
}

export const PLUS_SVG = `<svg class="icon" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><path d="M24 8 V40 M8 24 H40" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round"/></svg>`;
export const EDIT_SVG = `<svg class="icon" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><g fill="currentColor"><rect x="4" y="10" width="11" height="11" rx="3"/><rect x="18.5" y="10" width="11" height="11" rx="3" opacity="0.35"/><rect x="33" y="10" width="11" height="11" rx="3"/><rect x="4" y="27" width="11" height="11" rx="3" opacity="0.35"/><rect x="18.5" y="27" width="11" height="11" rx="3"/><rect x="33" y="27" width="11" height="11" rx="3" opacity="0.35"/></g></svg>`;

/** Rainbow note colors (1 = lowest ... 5 = highest), so a higher note also looks different. */
export const NOTE_COLORS = ['#FF6B6B', '#FF9F1C', '#FFD166', '#3DDC97', '#4CC9F0'];

/** A song as a little picture: one row of 8 dots per instrument (dim when the instrument is off). */
export function songThumb(song, band, cls = 'lb-thumb') {
  const cw = 100 / STEPS;
  const rh = 100 / LAYERS.length;
  let body = '';
  LAYERS.forEach(({ id }, r) => {
    const l = song.layers[id];
    const color = (band[id] && band[id].color) || '#CCCCCC';
    for (let i = 0; i < STEPS; i++) {
      const v = l ? l.steps[i] : 0;
      const cx = cw * i + cw / 2;
      const cy = rh * r + rh / 2;
      const rad = v ? 4.6 : 1.8;
      const fill = v ? color : INK;
      const op = v ? (l.on ? 1 : 0.3) : 0.18;
      body += `<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${rad}" fill="${fill}" fill-opacity="${op}"/>`;
    }
  });
  return `<svg class="${cls}" viewBox="0 0 100 100" aria-hidden="true" focusable="false">${body}</svg>`;
}

/** The inside of one step pad: a hit is a big dot; a note is a dot that sits higher for higher notes. */
export function padSVG(kind, v, color) {
  if (!v) return '<svg class="lb-pad-art" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><circle cx="24" cy="24" r="4" fill="#2B2D42" fill-opacity="0.18"/></svg>';
  if (kind === 'hit') return `<svg class="lb-pad-art" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><circle cx="24" cy="24" r="15" fill="${color}" stroke="${INK}" stroke-width="3.5"/></svg>`;
  const y = 40 - ((v - 1) / (NOTES - 1)) * 32;
  return `<svg class="lb-pad-art" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><circle cx="24" cy="${y.toFixed(1)}" r="10" fill="${NOTE_COLORS[v - 1]}" stroke="${INK}" stroke-width="3.5"/></svg>`;
}
