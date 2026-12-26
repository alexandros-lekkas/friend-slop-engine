/** Paints the cloth of one person: everything with a print lies on one picture, front and back side by side. */
import { rand } from './clay.ts';
import { shade, type Dye } from './wardrobe.ts';
import type { Body } from './body.ts';

const { abs, atan2, cos, hypot, max, min, round, sin, PI } = Math;
type Brush = OffscreenCanvasRenderingContext2D;
/** `top` and `low` are cloth above and below the waist, `badge` the front of a cap, `straw` a woven hat. */
export type Region = 'top' | 'low' | 'badge' | 'straw';

/** The picture is this wide and high at full size, in pixels; the numbers under it are shares of that. */
export const PICTURE = 1024;
const TOP = 0.5, LOW = 0.332;
/** Metres of cloth across half the picture. */
const ACROSS = 1.16;
/** Metres of a cap across its badge. */
const BADGE = 0.27;

/** Where a point of the cloth lies on the picture, 0 to 1. `back`: which half its triangle belongs to. Sleeves are unrolled along their own line, so a print goes round them instead of smearing. */
export function spotOf(region: Region, who: Body, x: number, y: number, z: number, back: boolean): [number, number] {
  const { f, b } = who;
  if (region === 'straw') {
    const s = b.head[0] / 0.172, r = hypot(x, z);
    const v = r > 0.2 * s ? r / (0.45 * s) : (y - f.head) / (0.45 * s) - 0.1;
    return [0.004 + (abs(atan2(x, z)) / PI) * 0.58, 1 - 0.004 - clamp(v) * 0.158];
  }
  if (region === 'badge') {
    const s = b.head[0] / 0.172;
    const u = z < 0.02 ? 0 : clamp(x / (BADGE * s) + 0.5), v = clamp((y - f.head) / (BADGE * s) - 0.12);
    return [0.602 + u * 0.156, 1 - 0.004 - v * 0.156];
  }
  const [ax, az] = [abs(x), abs(z) * 1.25];
  const a = atan2(ax, az);
  let across = hypot(ax, az) * (a - sin(a)) * 0.9, high = 0;
  if (region === 'top') {
    const [s, e] = [f.shoulder, f.elbow];
    // On top of the shoulders cloth lies flat, so there the print goes on from front to back.
    high = ramp(s[1], s[1] + 0.1, y) * max(0, 0.12 - abs(z)) * 0.9;
    const l = hypot(e[0] - s[0], e[1] - s[1]);
    const px = -(e[1] - s[1]) / l, py = (e[0] - s[0]) / l;
    const u = (ax - s[0]) * px + (y - s[1]) * py, turn = atan2(u, abs(z));
    const more = hypot(u, z) * (turn - sin(turn));
    const w = ramp(s[0] - 0.01, s[0] + 0.05, ax);
    across = across * (1 - w) + (u > 0 ? more * px * w : 0);
    high = high * (1 - w) + (u > 0 ? more * py * w : 0);
  }
  const u = clamp(0.5 + ((x < 0 === back ? 1 : -1) * (ax + across)) / ACROSS, 0.004) * 0.5 + (back ? 0.5 : 0);
  if (region === 'top') return [u, clamp(TOP - ((y + high - floorOf(who)) / ACROSS) * 0.5, 0.004, TOP - 0.004)];
  return [u, clamp(TOP + LOW - ((y - 0.06) / ACROSS) * 0.5, TOP + 0.004, TOP + LOW - 0.004)];
}
const clamp = (v: number, a = 0, b = 1 - a) => max(a, min(b, v));
const ramp = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
/** The lowest cloth above the waist that is painted. */
const floorOf = (who: Body) => who.f.neck + 0.06 - ACROSS * 0.98;

// --- Brushes -------------------------------------------------------------------------------------------------------

const rect = (c: Brush, color: string, x0: number, y0: number, x1: number, y1: number) => {
  c.fillStyle = color;
  c.fillRect(x0, y0, x1 - x0, y1 - y0);
};
const floorMod = (a: number, b: number) => a - Math.floor(a / b) * b;
function scatter(c: Brush, step: number, draw: (i: number) => void, turn = 1.6): void {
  let i = 0;
  for (let y = 0; y < ACROSS; y += step * 0.86) for (let x = -0.6 + (i % 2) * step * 0.5; x < 0.62; x += step) {
    i++;
    c.save();
    c.translate(x + (rand(i) - 0.5) * step * 0.4, y + (rand(i + 50) - 0.5) * step * 0.4);
    c.rotate((rand(i + 99) - 0.5) * turn);
    draw(i);
    c.restore();
  }
}
const blob = (c: Brush, color: string, points: readonly (readonly [number, number])[]): void => {
  c.fillStyle = color;
  c.beginPath();
  const n = points.length;
  const mid = (i: number) => [(points[i % n][0] + points[(i + 1) % n][0]) / 2, (points[i % n][1] + points[(i + 1) % n][1]) / 2] as const;
  c.moveTo(...mid(n - 1));
  for (let i = 0; i < n; i++) c.quadraticCurveTo(...points[i], ...mid(i));
  c.fill();
};
/** One petal or leaf from the origin along +x, darker or lighter towards its foot. */
const petal = (c: Brush, turn: number, long: number, wide: number, tip: string, foot: string): void => {
  c.save();
  c.rotate(turn);
  const g = c.createLinearGradient(0, 0, long, 0);
  g.addColorStop(0, foot);
  g.addColorStop(0.7, tip);
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(0, 0);
  c.bezierCurveTo(long * 0.35, wide, long * 0.95, wide * 1.1, long, 0);
  c.bezierCurveTo(long * 0.95, -wide * 1.1, long * 0.35, -wide, 0, 0);
  c.fill();
  c.restore();
};
const blossom = (c: Brush, x: number, y: number, r: number, [tip, foot, heart]: readonly string[], turn: number, n = 5, fat = 0.42): void => {
  c.save();
  c.translate(x, y);
  for (let i = 0; i < n; i++) petal(c, turn + (i * PI * 2) / n, r * (0.94 + 0.1 * sin(i * 2.3 + turn * 9)), r * fat, tip, foot);
  c.fillStyle = heart;
  c.beginPath();
  for (let i = 0; i < 6; i++) c.ellipse(cos(i * 1.047) * r * 0.13, sin(i * 1.047) * r * 0.13, r * 0.075, r * 0.075, 0, 0, 7);
  c.fill();
  c.restore();
};
const twig = (c: Brush, x: number, y: number, r: number, turn: number, light: string, dark: string, n = 3): void => {
  c.save();
  c.translate(x, y);
  for (let i = 0; i < n; i++) petal(c, turn + (i - (n - 1) / 2) * 0.62, r * (1 - abs(i - (n - 1) / 2) * 0.16), r * 0.24, i % 2 ? dark : light, dark);
  c.restore();
};

/** A palm standing on (x, y) on a thin leaning trunk, its leaves hanging in feathers. */
function palmTree(c: Brush, x: number, y: number, h: number, lean: number): void {
  c.save();
  c.translate(x, y);
  c.lineCap = 'round';
  for (const [color, wide] of [['#6a4029', 0.05], ['#a87048', 0.026]] as const) {
    c.strokeStyle = color;
    c.lineWidth = h * wide;
    c.beginPath();
    c.moveTo(0, 0);
    c.quadraticCurveTo(lean * h * 0.1, h * 0.5, lean * h * 0.3, h * 0.72);
    c.stroke();
  }
  c.translate(lean * h * 0.3, h * 0.72);
  for (let i = 0; i < 11; i++) {
    const a = -0.62 + (((i * 7) % 11) / 10) * (PI + 1.24);
    const long = h * (0.255 + 0.035 * sin(i * 4.1));
    const [mx, my] = [cos(a) * long * 0.62, sin(a) * long * 0.6 + h * 0.07];
    const [ex, ey] = [cos(a) * long, sin(a) * long * 0.78 - h * 0.075];
    const [light, dark] = i % 3 ? ['#558f48', '#2f6a3b'] : ['#8dab52', '#477a3c'];
    for (let k = 1; k <= 11; k++) {
      const u = k / 11;
      const [qx, qy] = [2 * (1 - u) * u * mx + u * u * ex, 2 * (1 - u) * u * my + u * u * ey];
      const dir = atan2(my + (ey - 2 * my) * u, mx + (ex - 2 * mx) * u);
      for (const s of [-1, 1]) {
        c.save();
        c.translate(qx, qy);
        petal(c, dir + s * (0.95 - u * 0.5), h * 0.085 * (1.1 - u * 0.5), h * 0.0145, (k + i) % 2 ? light : dark, dark);
        c.restore();
      }
    }
    c.strokeStyle = '#b9bf68';
    c.lineWidth = h * 0.008;
    c.beginPath();
    c.moveTo(0, 0);
    c.quadraticCurveTo(mx, my, ex, ey);
    c.stroke();
  }
  blob(c, '#8a5a30', [[-h * 0.025, 0], [0, h * 0.02], [h * 0.025, 0], [0, -h * 0.025]]);
  c.restore();
}
/** Hibiscus: wide ruffled petals round a dark throat, with a long stamen. */
function hibiscus(c: Brush, x: number, y: number, r: number, colors: readonly string[], turn: number): void {
  blossom(c, x, y, r, [colors[0], colors[1], colors[1]], turn, 5, 0.52);
  c.save();
  c.translate(x, y);
  c.rotate(turn + 0.5);
  c.strokeStyle = '#ffe28a';
  c.lineWidth = r * 0.09;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(r * 0.62, r * 0.05);
  c.stroke();
  c.fillStyle = '#fff0b0';
  for (let i = 0; i < 4; i++) { c.beginPath(); c.arc(r * (0.48 + i * 0.06), r * (i % 2 ? 0.11 : -0.03), r * 0.045, 0, 7); c.fill(); }
  c.restore();
}
const SEA = ['#2e9cc4', '#46abcb', '#86cbd0', '#2a86b6', '#5fb8cf', '#349fc4'];
/** Sea in loose brush strokes, palms, and hibiscus at their feet. */
function palms(c: Brush, back: boolean): void {
  const seed = back ? 400 : 0;
  for (let i = 0; i < 330; i++) {
    const y = (i % 50) * 0.0165;
    const x = -0.52 + rand(i + seed) * 1.04;
    const band = floorMod(y + 0.03 * sin(x * 13 + seed) + 0.018 * sin(x * 29 + 2), 0.19) / 0.19;
    if (band > 0.74) continue;
    const l = (0.05 + rand(i * 3 + seed) * 0.15) * (band > 0.1 && band < 0.6 ? 1.25 : 0.7);
    const h = 0.008 + rand(i * 7) * 0.007;
    blob(c, SEA[(i * 5) % 6], [[x - l, y], [x - l * 0.7, y + h * 0.5], [x - l * 0.4, y + h], [x, y + h * 0.7], [x + l * 0.6, y + h * 1.1], [x + l, y + h * 0.1], [x + l * 0.5, y - h], [x - l * 0.2, y - h * 0.6], [x - l * 0.6, y - h]]);
  }
  for (let row = 4; row >= 0; row--) for (let col = -3; col < 3; col++) {
    const x = (col + 0.5 + (row % 2) * 0.5) * 0.215 + (back ? 0.04 : -0.02);
    const y = 0.06 + row * 0.178 + (((col + 6) * 5 + row * 3) % 3 - 1) * 0.036;
    const s = (row + col) & 1 ? 1 : -1;
    palmTree(c, x - s * 0.02, y, 0.21 + 0.03 * rand(row * 5 + col + 9), s * 0.35);
    palmTree(c, x + s * 0.062, y - 0.012, 0.145, s * 0.7);
    for (const [a, l] of [[2.7, 0.06], [3.5, 0.054], [0.45, 0.06], [-0.35, 0.054], [1.6, 0.05]]) twig(c, x, y, l, a, '#57823b', '#28502c', 3);
    hibiscus(c, x - 0.019, y + 0.002, 0.036, ['#dd4a5c', '#a3243c'], row + col);
    hibiscus(c, x + 0.024, y - 0.003, 0.033, ['#efb145', '#d9702c'], row * 2 - col);
  }
}
/** Loose watercolour flowers and leaves. */
function garden(c: Brush, back: boolean): void {
  const COLORS = [['#d95580', '#b02f5c', '#f3c64a'], ['#e6b63e', '#cf9029', '#8a4d22'], ['#e8857a', '#cf5f58', '#f4d070'], ['#a583bd', '#7f5ca2', '#f0c850'], ['#9a70b8', '#6d4a9a', '#f0c850'], ['#4a7cc6', '#345ca6', '#f3d064'], ['#cf4a5c', '#a62c42', '#f0bc48']];
  const step = 0.113;
  for (const pass of [0, 1, 2]) for (let j = 0; j < 13; j++) for (let i = -6; i < 6; i++) {
    const k = (j * 31 + i * 17 + (back ? 500 : 9)) & 1023;
    const x = (i + 0.5 + (j % 2) * 0.5) * step + (rand(k) - 0.5) * 0.034;
    const y = j * step * 0.82 + (rand(k + 40) - 0.5) * 0.03;
    const turn = rand(k + 80) * 6.3;
    if (pass === 0) for (const t of [0, 2.2, 4]) twig(c, x + cos(turn + t) * 0.034, y + sin(turn + t) * 0.034, 0.052, turn + t, ['#5f9a68', '#7fae6c', '#4f8a72'][k % 3], '#35735a', 2);
    if (pass === 1 && k % 3) blossom(c, x + step / 2, y + step * 0.34, 0.015, k % 5 ? COLORS[(k * 7 + 2) % 7] : ['#6d95cb', '#4a70b0', '#f3d064'], turn, 5, 0.5);
    if (pass === 2) {
      const [r, n, fat] = [0.038 + rand(k + 3) ** 2 * 0.041, rand(k) < 0.3 ? 6 : 5, rand(k) < 0.35 ? 0.34 : 0.48];
      const color = COLORS[Math.floor(rand(k + 11) * 7)];
      blossom(c, x, y, r, color, turn, n, fat);
      // A second wash, and veins, as if the paint had run.
      c.save();
      c.translate(x, y);
      c.globalAlpha = 0.55;
      for (let q = 0; q < n; q++) { petal(c, turn + 0.12 + (q * PI * 2) / n, r * 0.8, r * fat * 0.45, color[0], '#fff6e8'); petal(c, turn - 0.1 + (q * PI * 2) / n, r * 0.62, r * 0.07, color[1], color[1]); }
      c.restore();
    }
  }
}

function pineapple(c: Brush, r: number): void {
  for (let i = 0; i < 9; i++) {
    const a = ((i % 5) - 2) * 0.42 + (i > 4 ? 0.2 : 0);
    const l = r * (i > 4 ? 0.55 : 0.85) * (1 - abs(a) * 0.25);
    c.save();
    c.translate(0, r * 0.1);
    c.rotate(a);
    c.fillStyle = i > 4 ? '#6f8f52' : '#54753f';
    c.beginPath();
    c.moveTo(-r * 0.1, 0);
    c.quadraticCurveTo(-r * 0.12, l * 0.6, 0, l);
    c.quadraticCurveTo(r * 0.12, l * 0.6, r * 0.1, 0);
    c.fill();
    c.restore();
  }
  const g = c.createLinearGradient(-r * 0.5, 0, r * 0.5, 0);
  g.addColorStop(0, '#d9a04c'); g.addColorStop(0.45, '#cf9038'); g.addColorStop(1, '#ad6f28');
  c.fillStyle = g;
  c.save();
  c.beginPath();
  c.ellipse(0, -r * 0.42, r * 0.45, r * 0.62, 0, 0, 7);
  c.fill();
  c.clip();
  c.strokeStyle = 'rgba(112,68,24,0.75)';
  c.lineWidth = r * 0.045;
  for (let i = -6; i < 7; i++) for (const s of [-1, 1]) {
    c.beginPath();
    c.moveTo(-r, -r * 0.42 + i * r * 0.24 - s * r);
    c.lineTo(r, -r * 0.42 + i * r * 0.24 + s * r);
    c.stroke();
  }
  c.restore();
}
/** Woven straw: rows of slanted stitches, every other row leaning the other way. `at` gives a point `along` a row that is `off` from the first. */
function weave(c: Brush, step: number, rows: number, long: (row: number) => number, at: (row: number, along: number) => [number, number], dark: string): void {
  c.strokeStyle = dark;
  for (const [wide, alpha] of [[step * 0.26, 0.42], [step * 0.18, 0.3]]) {
    c.lineWidth = wide;
    c.globalAlpha = alpha;
    c.beginPath();
    for (let i = 0; i < rows; i++) {
      const n = round(long(i) / step);
      for (let k = 0; k < n; k++) {
        const u = (k / n) * long(i);
        const lean = step * (i % 2 ? 0.68 : -0.68);
        if (alpha > 0.4) { c.moveTo(...at(i, u)); c.lineTo(...at(i + 1, u + lean)); } else { c.moveTo(...at(i, u)); c.lineTo(...at(i, u + step * 1.12)); }
      }
    }
    c.stroke();
  }
  c.globalAlpha = 1;
}

// --- Prints --------------------------------------------------------------------------------------------------------

/** Each draws on cloth of its colour already: half a person, x from -0.58 to 0.58 and y from nought up, in metres. `mid` is the height of the breast. */
type Print = (c: Brush, dye: Dye, back: boolean, mid: number) => void;
export const PRINTS = {
  plain: () => {},
  stripes: (c, { trim }) => { for (let x = -0.61; x < 0.6; x += 0.044) rect(c, trim, x, 0, x + 0.014, 2); },
  hoops: (c, { trim }) => { for (let y = 0; y < 1.2; y += 0.074) rect(c, trim, -1, y, 1, y + 0.034); },
  /** One broad band across the chest. */
  band: (c, { trim }, _back, mid) => { rect(c, trim, -1, mid - 0.055, 1, mid + 0.045); rect(c, shade(trim, 0.45), -1, mid + 0.062, 1, mid + 0.074); },
  checks: (c, { trim }) => {
    c.globalAlpha = 0.5;
    for (let i = -0.6; i < 1.2; i += 0.088) { rect(c, trim, i, 0, i + 0.044, 2); rect(c, trim, -1, i, 1, i + 0.044); }
    c.globalAlpha = 0.75;
    for (let i = -0.6; i < 1.2; i += 0.088) { rect(c, shade(trim, -0.35), i + 0.064, 0, i + 0.0685, 2); rect(c, shade(trim, -0.35), -1, i + 0.064, 1, i + 0.0685); }
    c.globalAlpha = 1;
  },
  dots: (c, { trim }) => { c.fillStyle = trim; for (let j = 0; j < 22; j++) for (let i = -9; i < 10; i++) { c.beginPath(); c.arc((i + (j % 2) * 0.5) * 0.066, j * 0.056, 0.0135, 0, 7); c.fill(); } },
  stars: (c, { trim }) => scatter(c, 0.1, (i) => {
    c.fillStyle = trim;
    c.beginPath();
    for (let k = 0; k < 10; k++) { const r = (k % 2 ? 0.0115 : 0.026) * (0.8 + 0.4 * rand(i)); c.lineTo(sin((k * PI) / 5) * r, cos((k * PI) / 5) * r); }
    c.fill();
  }),
  /** Darker towards the bottom, like something dipped in dye. */
  fade: (c, { trim }, _back, mid) => { const g = c.createLinearGradient(0, mid + 0.1, 0, mid - 0.42); g.addColorStop(0, `${trim}00`); g.addColorStop(1, trim); c.fillStyle = g; c.fillRect(-1, 0, 2, 2); },
  /** A round sun with waves over it, on the breast. */
  sun: (c, { trim }, back, mid) => {
    if (back) return;
    c.save();
    c.beginPath();
    c.arc(0, mid - 0.03, 0.085, 0, 7);
    c.clip();
    rect(c, trim, -0.1, 0, 0.1, 2);
    c.strokeStyle = shade(trim, -0.42);
    c.lineWidth = 0.013;
    for (let k = 0; k < 4; k++) { c.beginPath(); for (let x = -0.1; x <= 0.1; x += 0.005) c.lineTo(x, mid - 0.055 - k * 0.024 + 0.0055 * sin(x * 70 + k)); c.stroke(); }
    c.restore();
  },
  /** A lifebuoy on the breast. */
  buoy: (c, { trim }, back, mid) => {
    if (back) return;
    c.lineWidth = 0.034;
    for (let k = 0; k < 8; k++) { c.strokeStyle = k % 2 ? '#f6f1e6' : trim; c.beginPath(); c.arc(0, mid - 0.05, 0.056, k * 0.785 + 0.39, k * 0.785 + 1.19); c.stroke(); }
    c.strokeStyle = shade(trim, -0.35);
    c.lineWidth = 0.005;
    for (const r of [0.037, 0.075]) { c.beginPath(); c.arc(0, mid - 0.05, r, 0, 7); c.stroke(); }
  },
  /** Something to run in: a number, on both sides. */
  number: (c, { trim }, back, mid) => {
    c.save();
    c.translate(0, mid - 0.03);
    c.scale(back ? 0.0019 : 0.0013, back ? -0.0019 : -0.0013);
    c.fillStyle = trim;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = '900 100px "Arial Black", Arial, sans-serif';
    c.fillText('7', 0, 0);
    c.restore();
  },
  palms: (c, _dye, back) => palms(c, back),
  garden: (c, _dye, back) => garden(c, back),
  fruit: (c) => scatter(c, 0.155, (i) => { c.rotate((i * 2.4) % 6.283); pineapple(c, 0.08); }, 0.5),
} satisfies Record<string, Print>;
export type PrintName = keyof typeof PRINTS;

/** Rows of thread just over a hem, and slow light and dark, so that plain cloth is not dead. */
function sewn(c: Brush, color: string, ys: readonly number[]): void {
  c.strokeStyle = shade(color, -0.24);
  c.lineWidth = 0.0026;
  c.setLineDash([0.008, 0.005]);
  for (const y of ys) { c.beginPath(); c.moveTo(-0.7, y); c.lineTo(0.7, y); c.stroke(); }
  c.setLineDash([]);
}

export interface Dyes { top: Dye; low: Dye; hat: Dye }
/** The whole picture, `size` pixels wide. */
export function painting(who: Body, { top, low, hat }: Dyes, size: number): OffscreenCanvas {
  const canvas = new OffscreenCanvas(size, size);
  const c = canvas.getContext('2d')!;
  const half = (x: number, y0: number, y1: number, draw: () => void) => {
    c.save();
    c.beginPath();
    c.rect(x * size, y0 * size, size / 2, (y1 - y0) * size);
    c.clip();
    c.translate((x + 0.25) * size, y1 * size);
    c.scale(size / 2 / ACROSS, -size / 2 / ACROSS);
    draw();
    c.restore();
  };
  const print = (d: Dye): Print => (PRINTS as Record<string, Print>)[d.print ?? 'plain'] ?? PRINTS.plain;
  const from = floorOf(who);
  for (const back of [false, true]) {
    half(back ? 0.5 : 0, 0, TOP, () => { rect(c, top.color, -1, 0, 1, 2); print(top)(c, top, back, who.up(0.66) - from); });
    half(back ? 0.5 : 0, TOP, TOP + LOW, () => { rect(c, low.color, -1, 0, 1, 2); print(low)(c, low, back, who.b.hip - 0.2); sewn(c, low.color, [who.up(0.13) - 0.06]); });
  }
  // The strip below: straw, then a badge.
  const y = (TOP + LOW) * size;
  c.save();
  c.beginPath();
  c.rect(0, y, size * 0.6, size);
  c.clip();
  c.translate(0, size);
  c.scale(size, -size);
  rect(c, hat.color, 0, 0, 1, 1);
  weave(c, 0.0074, 26, () => 0.6, (i, u) => [u, i * 0.0068], shade(hat.color, -0.45));
  c.restore();
  c.save();
  c.beginPath();
  c.rect(size * 0.6, y, size, size);
  c.clip();
  rect(c, hat.color, size * 0.6, y, size, size);
  c.translate(size * 0.68, size * 0.994);
  c.scale((size * 0.156) / BADGE, (-size * 0.156) / BADGE);
  badge(c, hat);
  c.restore();
  // Whatever has no print looks here.
  rect(c, '#ffffff', size * 0.78, y + 2, size, size);
  return canvas;
}
/** The front of a cap: a pale panel with a hill and a sun, or only its colour. */
function badge(c: Brush, { color, trim, print }: Dye): void {
  if (print !== 'sun') return;
  const light = shade(trim, 0.72);
  c.fillStyle = light;
  c.beginPath();
  c.moveTo(-0.088, -0.03); c.lineTo(0.088, -0.03); c.quadraticCurveTo(0.08, 0.06, 0.05, 0.128); c.quadraticCurveTo(0, 0.142, -0.05, 0.128); c.quadraticCurveTo(-0.08, 0.06, -0.088, -0.03);
  c.fill();
  c.fillStyle = trim;
  c.beginPath(); c.arc(0, 0.066, 0.036, 0, 7); c.fill();
  c.fillStyle = light;
  c.beginPath(); c.moveTo(-0.04, 0.034); c.quadraticCurveTo(-0.01, 0.09, 0.036, 0.034); c.fill();
  c.fillStyle = shade(color, -0.3);
  c.beginPath(); c.moveTo(-0.044, 0.028); c.quadraticCurveTo(-0.01, 0.078, 0.042, 0.028); c.fill();
}
