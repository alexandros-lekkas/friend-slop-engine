/**
 * Eyes, lids and a mouth. At rest everybody has two blank ovals and nothing else. A feeling reshapes them and adds lids and a
 * mouth in the skin of that person. All of it is one mesh laid on a small map of the head (`chart` in mould.ts), worked out
 * again only while it changes and somebody is near enough to see it.
 */
import * as THREE from 'three';
import { alike, bold, REST, type Look } from './feelings.ts';
import { ACROSS, DOWN, type Mould } from './mould.ts';
import { clamp } from './row.ts';

const { abs, cos, floor, hypot, max, min, sin, sqrt, PI } = Math;
/** Further off than this a face is two pale dots, and stays so. */
const NEAR = 15;
/** Half as deep as this, and turned out by this much, the eyes lie on the head. */
const [DEEP, OUT] = [0.016, 0.32];
const [COS, SIN] = [cos(OUT), sin(OUT)];

/** An eye: columns across, rows from the lower to the upper rim. */
const [WIDE, HIGH] = [17, 9];
const DOTS = WIDE * HIGH;
/** Lids: columns across an eye, and rows from the inside of the edge up over the eye and into the skin. */
const [COLS, ROWS] = [13, [-1, 0, 0.1, 0.35, 0.7, 1, 2]];
const LID = COLS * ROWS.length;
/** Mouth: steps round it, and rings: the dark inside, then the lip. */
const [ROUND, RINGS] = [28, [0, 0.5, 0.85, 1, 1, 2, 3]];
const [LIDS, LIPS] = [DOTS * 2, DOTS * 2 + LID * 4];
const POINTS = LIPS + ROUND * RINGS.length;

const [INDEX, RESTING] = (() => {
  const list: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, turn: boolean) => (turn ? list.push(a, c, b, b, c, d) : list.push(a, b, c, b, d, c));
  for (const e of [0, 1]) for (let r = 0; r < HIGH - 1; r++) for (let c = 0; c < WIDE - 1; c++) { const at = e * DOTS + r * WIDE + c; quad(at, at + 1, at + WIDE, at + WIDE + 1, false); }
  const resting = list.length;
  // Upper lids grow upwards and lower ones down, so they are wound the other way round.
  for (let l = 0; l < 4; l++) for (let r = 0; r < ROWS.length - 1; r++) for (let c = 0; c < COLS - 1; c++) { const at = LIDS + l * LID + r * COLS + c; quad(at, at + 1, at + COLS, at + COLS + 1, l % 2 === 1); }
  for (let r = 0; r < RINGS.length - 1; r++) if (r !== 3) for (let i = 0; i < ROUND; i++) {
    const j = (i + 1) % ROUND;
    quad(LIPS + r * ROUND + i, LIPS + (r + 1) * ROUND + i, LIPS + r * ROUND + j, LIPS + (r + 1) * ROUND + j, false);
  }
  return [new Uint16Array(list), resting];
})();

const closed = (l: Look) => clamp((l.lid + l.low - 1.2) / 0.6);
/** The line the lids shut in. */
const line = (l: Look, x: number) => -0.12 + l.arch * (0.5 - x * x) * 0.8;
/** The slope of a sad or an angry lid. `side` tells which end is the inner one. */
const tilt = (l: Look, x: number, side: number) => l.slant * -side * x * 0.6 * min(1, l.lid * 4) * (1 - 0.4 * l.lid);
/** How far down the upper lid is, and how far up the lower one, on an eye that reaches from -1 to 1. */
const upper = (l: Look, x: number, side: number) => min(1.12 + (line(l, x) - 1.12) * l.lid + tilt(l, x, side) + 0.5 * (0.4 - x * x) * min(1, l.lid * 3) * (1 - l.lid), 1.12);
const lower = (l: Look, x: number, side: number) => min(-1.12 + (line(l, x) + 1.12) * l.low + tilt(l, x, side) * closed(l) - 0.6 * (0.4 - x * x) * min(1, l.low * 3) * (1 - l.low), upper(l, x, side) - 0.01);

const SPOT = new Float32Array(5), SLOPE = [0, 0, 1], FLESH = [0, 0, 0, 0];
/** Kind and openness of plain skin in full light, as mould.ts writes it. */
const SKINNY = 60 / 255;

export class Face {
  readonly mesh: THREE.Mesh;
  private m: Mould;
  private far = 0;
  private drawn = 9;
  private made?: Look;
  private madeAt = 0;
  private neck: number;
  /** How much larger a mouth is on a small face, or nobody could read it from a few steps away. */
  private big: number;

  constructor(m: Mould, material: THREE.Material) {
    this.m = m;
    this.neck = m.frame.neck;
    this.big = clamp(0.066 / m.eyes.x, 1, 1.3);
    const g = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['color', 4], ['uv', 2]] as const) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(POINTS * size), size));
    for (const name of ['position', 'normal', 'color']) (g.getAttribute(name) as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
    (g.getAttribute('uv').array as Float32Array).fill(0.995);
    g.setIndex(new THREE.BufferAttribute(INDEX, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, m.eyes.y - this.neck, m.eyes.z), m.eyes.x * 4);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.receiveShadow = true;
    this.mesh.onBeforeRender = (_r, _s, camera) => {
      const [a, b] = [camera.matrixWorld.elements, this.mesh.matrixWorld.elements];
      this.far = hypot(a[12] - b[12], a[13] - b[13], a[14] - b[14]);
      this.drawn = 6;
    };
    this.draw(REST);
  }

  /** `turn` is true once in some frames for somebody far off: working out a face takes a fifth of a millisecond. */
  update(look: Look, turn: boolean): void {
    if (this.drawn-- <= 0 || (this.far > NEAR && this.made === REST)) return;
    if (this.far > NEAR) return this.draw(REST);
    look = bold(look, this.far);
    if (this.made && abs(this.madeAt - this.far) <= 0.1 * this.far && alike(look, this.made, min(0.02, 0.003 * this.far))) return;
    if (this.far > 2.5 && !turn) return;
    this.draw(look);
  }

  /** Wears exactly this look. */
  draw(look: Look): void {
    this.made = look === REST ? REST : { ...look };
    this.madeAt = this.far;
    this.eyes(look);
    const more = look.lid > 0.02 || look.low > 0.02 || look.mouth > 0.02, g = this.mesh.geometry;
    if (more) this.flesh(look);
    g.setDrawRange(0, more ? Infinity : RESTING);
    for (const name of ['position', 'normal', 'color']) g.getAttribute(name).needsUpdate = true;
  }

  /** How far ahead the skin is at a place, then its paint. */
  private spot(x: number, y: number): Float32Array {
    const { x: w, y0, y1, data: d } = this.m.chart;
    const u = clamp(((x + w) / (2 * w)) * (ACROSS - 1), 0, ACROSS - 1.001), v = clamp(((y - y0) / (y1 - y0)) * (DOWN - 1), 0, DOWN - 1.001);
    const [i, j] = [floor(u), floor(v)], [a, b] = [u - i, v - j], at = (j * ACROSS + i) * 5;
    for (let n = 0; n < 5; n++) SPOT[n] = (d[at + n] * (1 - a) + d[at + 5 + n] * a) * (1 - b) + (d[at + ACROSS * 5 + n] * (1 - a) + d[at + ACROSS * 5 + 5 + n] * a) * b;
    return SPOT;
  }
  /** Which way the face looks at a place. */
  private slope(x: number, y: number): void {
    const r = this.m.chart.x * 0.1;
    const dx = (this.spot(x + r, y)[0] - this.spot(x - r, y)[0]) / (2 * r), dy = (this.spot(x, y + r)[0] - this.spot(x, y - r)[0]) / (2 * r);
    const [a, b] = [clamp(dx, -0.7, 0.7), clamp(dy, -0.7, 0.7)], long = hypot(a, b, 1);
    SLOPE[0] = -a / long; SLOPE[1] = -b / long; SLOPE[2] = 1 / long;
  }
  /** An eye that slides to one side goes round the head with it. */
  private follow(side: number, ox: number, oy: number): number {
    if (ox === 0 && oy === 0) return 0;
    const { x, y } = this.m.eyes, from = this.spot(side * x, y)[0];
    return clamp(this.spot(side * x + ox, y + oy)[0] - from, -0.02, 0.02) + 0.001;
  }

  private eyes(look: Look): void {
    const { eyes: e } = this.m, a = this.mesh.geometry.attributes;
    const [pos, nor, col] = [a.position.array, a.normal.array, a.color.array];
    const [w, h, ox, oy] = [e.w * look.wide, e.h * look.tall, look.dx * e.w, look.dy * e.h], shut = closed(look), flat = 1 - 0.6 * shut;
    let n = 0;
    for (const side of [-1, 1]) {
      const slid = this.follow(side, ox, oy);
      for (let r = 0; r < HIGH; r++) for (let c = 0; c < WIDE; c++, n++) {
        const x = sin(((c / (WIDE - 1)) * 2 - 1) * (PI / 2)), v = sin(((r / (HIGH - 1)) * 2 - 1) * (PI / 2)), rim = sqrt(max(0, 1 - x * x));
        // What the lids leave open: the whole column is squeezed between them, so the mesh never folds.
        const [hi, lo] = [clamp(upper(look, x, side), -rim, rim), clamp(lower(look, x, side), -rim, rim)], y = lo + ((v + 1) / 2) * max(0, hi - lo);
        const gone = hi - lo < 0.02 && rim > 0.1 || shut > 0.85, z = gone ? -2 : sqrt(max(0, 1 - x * x - y * y));
        const [px, pz] = [x * w, z * DEEP * flat], X = side * e.x + ox + px * COS + side * pz * SIN, Y = e.y + y * h + oy;
        let Z = pz * COS - side * px * SIN + e.z + slid;
        // Stretched, an eye must not sink into the cheek.
        if (!gone) Z = max(Z, this.spot(X, Y)[0] + 0.0012);
        pos[n * 3] = X; pos[n * 3 + 1] = Y - this.neck; pos[n * 3 + 2] = Z;
        // An even white: all of it takes the light of its middle, or one half goes grey like a bead.
        nor[n * 3] = side * SIN; nor[n * 3 + 1] = 0; nor[n * 3 + 2] = COS;
        col[n * 4] = 0.985; col[n * 4 + 1] = 0.965; col[n * 4 + 2] = 0.925; col[n * 4 + 3] = 0;
      }
    }
  }

  /** Lids over the eyes, and the mouth, in the paint of the skin they lie on. */
  private flesh(look: Look): void {
    const { eyes: e, chart } = this.m, a = this.mesh.geometry.attributes;
    const [pos, nor, col] = [a.position.array, a.normal.array, a.color.array];
    const put = (n: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, shade: number) => {
      const c = this.spot(x, y), long = hypot(nx, ny, nz) || 1;
      pos[n * 3] = x; pos[n * 3 + 1] = y - this.neck; pos[n * 3 + 2] = z;
      nor[n * 3] = nx / long; nor[n * 3 + 1] = ny / long; nor[n * 3 + 2] = nz / long;
      col[n * 4] = c[1] * shade; col[n * 4 + 1] = c[2] * shade * (0.75 + 0.25 * shade); col[n * 4 + 2] = c[3] * shade * (0.75 + 0.25 * shade); col[n * 4 + 3] = c[4];
    };
    // Further off the head itself is drawn more simply, so all of this has to lie a little higher.
    const lift = 0.0014 + this.far * 0.0007, done = closed(look);

    // --- Lids ---
    const [w, h, deep] = [e.w * look.wide * 1.07, e.h * look.tall * 1.05, (DEEP * 1.16 + lift * 0.5) * (1 - 0.8 * done)];
    let n = LIDS;
    for (const side of [-1, 1]) for (const low of [false, true]) {
      const shut = low ? look.low : look.lid, slid = this.follow(side, look.dx * e.w, look.dy * e.h);
      // The clearest skin round this eye: right at it the paint is in the shade of the eye, which made lids look bruised.
      let best = -1;
      for (let k = 0; k < 8; k++) {
        const near = this.spot(side * e.x + cos(k * 0.785) * e.w * 1.7, e.y + sin(k * 0.785) * e.h * 1.45), bright = near[1] + near[2] + near[3];
        if (near[4] * 255 > 63 || bright <= best) continue;
        best = bright;
        for (let i = 0; i < 3; i++) FLESH[i] = near[i + 1];
      }
      for (const row of ROWS) for (let c = 0; c < COLS; c++, n++) {
        const x = sin(((c / (COLS - 1)) * 2 - 1) * (PI / 2)), rim = sqrt(max(0, 1 - x * x)) * (low ? -1 : 1);
        const [top, bottom] = [upper(look, x, side), lower(look, x, side)];
        // An open lid is folded away at the rim. Shut, the lower one leaves room for the line between them, and the inside of
        // the upper one fills it: a strip with a width of its own, or it would break into dots.
        const gap = 0.09 * done * sqrt(max(0, 1 - x * x)), edge = low ? max(min(bottom, top) - gap, rim) : min(max(top, -abs(rim)), rim);
        const y = edge + (rim - edge) * clamp(row) - (!low && row < 0 ? gap * 1.15 : 0);
        let z = sqrt(max(0, 1 - x * x - y * y));
        if (row < 0) z *= low ? 0.62 : 0.62 + 0.36 * done;
        if (shut < 0.02) z = -0.45;
        const out = row > 1 ? 1.2 : 1, [px, pz] = [x * w * out, z * deep];
        // The fold where two lids meet is the only line on the whole face.
        const shade = row < 0 ? 0.88 - 0.5 * done : row === 0 ? 0.88 - (low ? 0.1 : 0.25) * done : row < 0.2 ? 0.97 - 0.05 * done : 1;
        const [X, Y] = [side * e.x + look.dx * e.w + px * COS + side * pz * SIN, e.y + y * h * out + look.dy * e.h];
        let Z = e.z + slid + pz * COS - side * px * SIN;
        // Half shut, a lid keeps some roundness of its own: lit just like the face, the eye looked cut instead of closing.
        const melt = shut < 0.02 ? 1 : max(0.4, 0.8 * done, clamp(row) ** 2);
        this.slope(X, Y);
        const skin = this.spot(X, Y)[0];
        // Never over what grows there: a beard, a brow, a fringe.
        if (shut >= 0.02 && row >= 1) Z = min(skin, e.z + slid - side * px * SIN) + (row > 1 ? -0.0025 : max(lift, 0.0022));
        else if (shut >= 0.02) Z = max(Z, skin + 0.0024);
        // Shut, both lie flat in the face, without a ring round them, and the upper one over the lower one.
        if (shut >= 0.02 && row <= 1) Z += (skin + 0.0026 - Z) * done;
        if (low && row <= 0) Z -= 0.0012 * done;
        const [ax, ay, az] = [(x / w) * COS + side * (max(z, 0.1) / deep) * SIN, (y / h) * 0.7, (max(z, 0.1) / deep) * COS - side * (x / w) * SIN];
        const m = (1 - melt) / (hypot(ax, ay, az) || 1);
        put(n, X, Y, Z, ax * m + SLOPE[0] * melt, ay * m + SLOPE[1] * melt, az * m + SLOPE[2] * melt, shade);
        for (let k = 0; k < 3; k++) col[n * 4 + k] = FLESH[k] * shade;
        col[n * 4 + 3] = SKINNY;
      }
    }

    // --- Mouth ---
    const u = e.x, my = e.y + (chart.chin - e.y) * e.mouth, { beard } = e, gone = look.mouth <= 0.02;
    const W = max(look.mouth, 0.001) * u * this.big, there = clamp((look.up + look.down - 0.04) / 0.16);
    // Under a beard a lower lip shows below the dark, or nobody could find the mouth.
    const down = look.down + (beard ? 0.13 : 0);
    const [U, D] = [max(look.up, 0.016) * u * this.big, min(max(down, 0.016) * u * this.big, (my - chart.chin) * 0.86)];
    const bend = (c: number) => look.smile * W * (c * c - 0.4);
    for (const [r, ring] of RINGS.entries()) for (let i = 0; i < ROUND; i++, n++) {
      // Rounder than an egg: full at the bottom and at the corners.
      const c = cos((i / ROUND) * PI * 2), sa = sin((i / ROUND) * PI * 2), s = Math.sign(sa) * abs(sa) ** 0.86, t = min(ring, 1), tall = s > 0 ? U : D;
      // Open, the jaw goes down and takes the corners in a little.
      let x = c * W * t * (1 - 0.07 * max(0, -s) * clamp(D / W)), y = my + bend(c * t) + s * tall * t;
      if (r < 4) {
        const skin = this.spot(x, y);
        put(n, x, y, skin[0] + (gone ? -0.03 : lift), 0, 0, 1, 1);
        // A hollow: black under the upper lip, and further down and out the light still finds a little warm red. Shut it is a crease in the skin, not a stroke of ink.
        const lit = (beard ? 0 : there) * clamp(t * 1.5 - 0.5) * clamp(0.35 - s * 0.75), crease = (1 - there) * (0.1 + 0.16 * t * t);
        col[n * 4] = 0.03 + 0.3 * lit + skin[1] ** 2 * crease; col[n * 4 + 1] = 0.01 + 0.075 * lit + skin[2] ** 2 * crease * 0.75; col[n * 4 + 2] = 0.009 + 0.06 * lit + skin[3] ** 2 * crease * 0.7; col[n * 4 + 3] = 0;
        if (beard) { const lip = clamp((-s * t - 0.12 - 0.3 * there) * 3.5) * (0.3 - 0.16 * t ** 3); for (let k = 0; k < 3; k++) col[n * 4 + k] = col[n * 4 + k] * (1 - lip) + FLESH[k] ** 2 * lip; }
        continue;
      }
      // Its edge: skin that turns inwards, darker right at the dark, and nothing at all a finger further out.
      const [gx, gy] = [c / W, s / max(tall, W * 0.3)], long = hypot(gx, gy) || 1, off = [0, 0.045, 0.15][r - 4] * u * there;
      x += (gx / long) * off;
      y += (gy / long) * off;
      const z = this.spot(x, y)[0] + (gone ? -0.03 : r < 6 ? lift : -0.0015), tip = [-0.55, -0.2, 0][r - 4] * there;
      this.slope(x, y);
      put(n, x, y, z, SLOPE[0] + (gx / long) * tip, SLOPE[1] + (gy / long) * tip, SLOPE[2], [0.72, 0.94, 1][r - 4]);
    }
  }

  dispose(): void { this.mesh.geometry.dispose(); }
}
