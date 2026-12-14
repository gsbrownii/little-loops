// Puzzle Box — picker art (original SVG markup strings; pure, no DOM).
//   kindArt(id)          the picture on each kind tile (jigsaw, sudoku, sliding, maze)
//   tierArt(kind, tier)  a small board drawn from the tier's real size (cols x rows / size)
//   mazeWallsPath(...)   a maze's walls as one SVG path (also drawn by maze-play.js)
//   starSVG()            a gold star
import { tokenSVG } from '../machine/tokens.js';
import { makeMaze } from './maze.js';

const INK = '#2B2D42';
const SVG = (vb, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" aria-hidden="true" focusable="false"><g stroke="${INK}" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`;

// A 60 x 60 jigsaw piece with a tab on top and right, a hole on the left.
const PIECE = 'M0 0 H22 C20 -14 40 -14 38 0 H60 V22 C74 20 74 40 60 38 V60 H0 V38 C14 40 14 20 0 22 Z';

const KIND_ART = {
  jigsaw: () => SVG('0 0 200 160',
    '<rect x="24" y="22" width="112" height="112" rx="10" fill="#FFF3D6" stroke-width="5" stroke-dasharray="10 9"/>'
    + `<path transform="translate(28 26)" d="M0 0 H52 V52 H0 Z" fill="#7FD8FF" stroke-width="5"/>`
    + `<path transform="translate(80 26)" d="M0 0 H52 V52 H0 Z" fill="#FFE14D" stroke-width="5"/>`
    + `<path transform="translate(28 78)" d="M0 0 H52 V52 H0 Z" fill="#9BE564" stroke-width="5"/>`
    + `<circle cx="104" cy="50" r="13" fill="#FF9F1C" stroke-width="4"/>`
    + `<g transform="translate(118 72) rotate(16 30 30)"><path d="${PIECE}" fill="#FF8FC8" stroke-width="5"/><path d="M10 12 Q14 7 21 7" fill="none" stroke="#FFFFFF" stroke-width="4"/></g>`),
  sudoku: () => {
    const cells = [['circle-red', 'square-blue', 'star-yellow'], ['star-yellow', null, 'square-blue'], ['square-blue', 'star-yellow', 'circle-red']];
    let body = '<rect x="38" y="10" width="140" height="140" rx="12" fill="#FFFFFF" stroke-width="6"/>'
      + '<path d="M84.7 12 V148 M131.3 12 V148 M40 56.7 H176 M40 103.3 H176" fill="none" stroke-width="4"/>';
    cells.forEach((row, r) => row.forEach((t, c) => {
      const x = 38 + c * 46.7 + 6;
      const y = 10 + r * 46.7 + 6;
      body += t ? `<g transform="translate(${x} ${y}) scale(0.347)">${tokenSVG(t).replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g>`
        : `<rect x="${x + 4}" y="${y + 4}" width="27" height="27" rx="6" fill="#FFD166" stroke-width="3" stroke-dasharray="5 5"/>`;
    }));
    return SVG('0 0 216 160', body);
  },
  sliding: () => {
    const colors = ['#FF8FC8', '#7FD8FF', '#FFE14D', '#9BE564', '#FF9F1C', '#C9A7F5', '#FF4D4D', '#3A7BFF'];
    let body = '<rect x="36" y="8" width="144" height="144" rx="14" fill="#5C5F7A" stroke-width="6"/>';
    for (let k = 0; k < 8; k++) {
      const c = k % 3;
      const r = Math.floor(k / 3);
      const x = c === 2 && r === 2 ? 0 : 42 + c * 46;
      body += x ? `<rect x="${x}" y="${14 + r * 46}" width="40" height="40" rx="8" fill="${colors[k]}" stroke-width="4"/>` : '';
    }
    body += '<path d="M150 108 h-14 m6 -7 l-7 7 l7 7" fill="none" stroke="#FFFFFF" stroke-width="5"/>';
    return SVG('0 0 216 160', body);
  },
  maze: () => SVG('0 0 216 160',
    '<rect x="36" y="8" width="144" height="144" rx="14" fill="#E8FFF3" stroke-width="6"/>'
    + '<path d="M60 8 V56 H84 M108 32 V80 H60 V104 M84 104 H132 V56 M156 32 V128 M84 128 V152 M108 128 H132" fill="none" stroke-width="7"/>'
    + '<circle cx="48" cy="140" r="10" fill="#FF8FC8" stroke-width="4"/>'
    + '<polygon points="168,14 171.5,22.5 180.5,23 173.6,28.8 175.8,37.6 168,32.8 160.2,37.6 162.4,28.8 155.5,23 164.5,22.5" fill="#FFD166" stroke-width="3"/>'),
};

export function kindArt(id) {
  return (KIND_ART[id] || KIND_ART.jigsaw)();
}

const TIER_COLORS = ['#7FD8FF', '#FFE14D', '#9BE564', '#FF8FC8', '#FF9F1C', '#C9A7F5'];

/** The walls of a maze as one path (cells of side s, top left at x0, y0). */
export function mazeWallsPath(maze, s, x0 = 0, y0 = 0) {
  const { n, open } = maze;
  let d = '';
  for (let cell = 0; cell < n * n; cell++) {
    const x = x0 + (cell % n) * s;
    const y = y0 + Math.floor(cell / n) * s;
    if (!(open[cell] & 1)) d += `M${x} ${y}H${x + s}`;
    if (!(open[cell] & 8)) d += `M${x} ${y}V${y + s}`;
    if ((cell % n) === n - 1 && !(open[cell] & 2)) d += `M${x + s} ${y}V${y + s}`;
    if (Math.floor(cell / n) === n - 1 && !(open[cell] & 4)) d += `M${x} ${y + s}H${x + s}`;
  }
  return d;
}

/** A small board for a tier: the jigsaw's cols x rows, the sudoku's size x size with its boxes,
 * the sliding board with its empty spot, or a real little maze of the tier's size. */
export function tierArt(kind, tier) {
  if (kind === 'sliding') {
    const n = tier.size;
    const s = 100 / n;
    let body = `<rect x="4" y="4" width="100" height="100" rx="8" fill="#5C5F7A" stroke-width="4"/>`;
    for (let k = 0; k < n * n - 1; k++) {
      const x = 4 + (k % n) * s;
      const y = 4 + Math.floor(k / n) * s;
      body += `<rect x="${x + 3}" y="${y + 3}" width="${s - 6}" height="${s - 6}" rx="${s * 0.12}" fill="${TIER_COLORS[(k * 5 + 1) % TIER_COLORS.length]}" stroke-width="2.5"/>`;
    }
    return SVG('0 0 108 108', body);
  }
  if (kind === 'maze') {
    const maze = makeMaze(tier, 20261212 + tier.size);
    const n = maze.n;
    const s = 100 / n;
    const at = (cell) => [4 + ((cell % n) + 0.5) * s, 4 + (Math.floor(cell / n) + 0.5) * s];
    const [sx, sy] = at(maze.start);
    const [gx, gy] = at(maze.goal);
    return SVG('0 0 108 108', '<rect x="4" y="4" width="100" height="100" rx="8" fill="#E8FFF3" stroke-width="4"/>'
      + `<path d="${mazeWallsPath(maze, s, 4, 4)}" fill="none" stroke-width="${Math.max(2, 9 - n)}"/>`
      + `<circle cx="${sx}" cy="${sy}" r="${s * 0.28}" fill="#FF8FC8" stroke-width="2"/>`
      + `<circle cx="${gx}" cy="${gy}" r="${s * 0.28}" fill="#FFD166" stroke-width="2"/>`);
  }
  if (kind === 'sudoku') {
    const n = tier.size;
    const s = 100 / n;
    let body = '<rect x="4" y="4" width="100" height="100" rx="8" fill="#FFFFFF" stroke-width="4"/>';
    for (let k = 1; k < n; k++) {
      const thickC = tier.box && k % tier.box[1] === 0;
      const thickR = tier.box && k % tier.box[0] === 0;
      body += `<path d="M${4 + k * s} 6 V102" fill="none" stroke-width="${thickC ? 4 : 2}"/><path d="M6 ${4 + k * s} H102" fill="none" stroke-width="${thickR ? 4 : 2}"/>`;
    }
    for (let k = 0; k < n; k++) {
      const c = (k * 2 + 1) % n;
      body += `<circle cx="${4 + (c + 0.5) * s}" cy="${4 + (k + 0.5) * s}" r="${s * 0.28}" fill="${TIER_COLORS[k % TIER_COLORS.length]}" stroke-width="2"/>`;
    }
    return SVG('0 0 108 108', body);
  }
  const { cols, rows } = tier;
  const w = 100 / Math.max(cols, rows);
  const W = w * cols;
  const H = w * rows;
  const x0 = 4 + (100 - W) / 2;
  const y0 = 4 + (100 - H) / 2;
  let body = '';
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      body += `<rect x="${x0 + c * w}" y="${y0 + r * w}" width="${w}" height="${w}" fill="${TIER_COLORS[(r * cols + c) % TIER_COLORS.length]}" stroke-width="3"/>`;
    }
  }
  if (tier.knobs) {
    // little round tabs on the inner edges
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols - 1; c++) body += `<circle cx="${x0 + (c + 1) * w}" cy="${y0 + (r + 0.5) * w}" r="${w * 0.13}" fill="${TIER_COLORS[(r * cols + c) % TIER_COLORS.length]}" stroke-width="2.5"/>`;
  }
  body += `<rect x="${x0}" y="${y0}" width="${W}" height="${H}" rx="4" fill="none" stroke-width="4"/>`;
  return SVG('0 0 108 108', body);
}

export function starSVG() {
  return SVG('0 0 48 48', '<polygon points="24,3 29.6,16.6 44.2,17.7 33,27.1 36.5,41.4 24,33.6 11.5,41.4 15,27.1 3.8,17.7 18.4,16.6" fill="#FFD166" stroke-width="3"/>');
}
