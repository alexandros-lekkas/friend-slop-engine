/**
 * From formulas to a mesh: every part of a person cut out of a fine grid, what is hidden left out, shade worked out for each
 * point, bones tied on, and simpler versions for further away. Some tenths of a second to a second for one, so it runs in a worker.
 */
import { thin } from '../scene/thin.worker.ts';
import { front, ramp, rand, type Shape, type V } from './clay.ts';
import { bodyOf, buildOf, type Body, type Build, type Frame } from './body.ts';
import { ARM, ELBOW, follower, FORE, HAND, pivots } from './bones.ts';
import { dressed } from './dress.ts';
import type { Looks } from './looks.ts';
import { spotOf } from './prints.ts';
import type { Cover, Part, Stuff } from './wardrobe.ts';

const { abs, ceil, floor, hypot, max, min, sqrt } = Math;
export const KINDS: Record<Stuff, number> = { skin: 1, cloth: 2, leather: 3, metal: 4, glow: 5, hair: 6, gloss: 7 };

/** The front of a head as a small map, for lids and a mouth to lie on: how far ahead it is, then its paint. */
export const [ACROSS, DOWN] = [44, 60];
export interface Chart { x: number; y0: number; y1: number; data: Float32Array; chin: number }
export interface Eyes { x: number; y: number; z: number; w: number; h: number; mouth: number; beard: boolean }

export interface Mould {
  position: Float32Array; normal: Int8Array; color: Uint8Array; uv: Uint16Array; bone: Uint8Array; weight: Uint8Array;
  /** Triangles from fine to coarse, each a list over the same points. */
  lists: Uint32Array[];
  /** Only arms, sleeves and hands, for whoever sees their own. */
  arms: Uint32Array;
  pivots: V[]; frame: Frame; build: Build; axes: readonly [V, V, V];
  chart: Chart; eyes: Eyes;
  /** How tall, hat and all. */
  tall: number;
}

// --- Out of the grid -----------------------------------------------------------------------------------------------

/** Cells along one side of the smallest block. */
const B = 4;
const [LO, SIDE] = [[-0.96, -0.06, -0.96], 1.92 + 0.6];
let field = new Float32Array(0), which = new Int32Array(0);

interface Skin { position: Float32Array; normal: Float32Array; index: Uint32Array; lo: V; hi: V }
/** Surface nets: a point in each cell the surface passes through, joined to its neighbours, then laid exactly on the surface. */
export function carve(shape: Shape, cell: number): Skin | undefined {
  // First where the surface is: a block is halved for as long as it may hold some of it.
  const blocks: number[] = [];
  let deep = 0;
  while (B * cell * 2 ** deep < SIDE) deep++;
  const seek = (i: number, j: number, k: number, level: number) => {
    const size = B * 2 ** level, h = (size * cell) / 2;
    const d = shape(LO[0] + i * cell + h, LO[1] + j * cell + h, LO[2] + k * cell + h);
    if (abs(d) > h * 1.732 * 1.35 + 0.001) return;
    if (!level) return void blocks.push(i, j, k);
    const s = size / 2;
    for (let q = 0; q < 8; q++) seek(i + (q & 1) * s, j + ((q >> 1) & 1) * s, k + (q >> 2) * s, level - 1);
  };
  seek(0, 0, 0, deep);
  if (!blocks.length) return undefined;
  const from = [1e9, 1e9, 1e9], to = [-1, -1, -1];
  for (let q = 0; q < blocks.length; q++) { from[q % 3] = min(from[q % 3], blocks[q]); to[q % 3] = max(to[q % 3], blocks[q] + B); }
  const [nx, ny, nz] = [0, 1, 2].map((a) => to[a] - from[a] + 1);
  const all = nx * ny * nz;
  if (field.length < all) [field, which] = [new Float32Array(all), new Int32Array(all)];
  field.fill(9, 0, all);
  which.fill(-1, 0, all);
  const [ox, oy, oz] = [0, 1, 2].map((a) => LO[a] + from[a] * cell);
  for (let q = 0; q < blocks.length; q += 3) {
    const [bi, bj, bk] = [blocks[q] - from[0], blocks[q + 1] - from[1], blocks[q + 2] - from[2]];
    for (let k = bk; k <= bk + B; k++) for (let j = bj; j <= bj + B; j++) for (let i = bi, at = (k * ny + j) * nx + bi; i <= bi + B; i++, at++) if (field[at] === 9) field[at] = shape(ox + i * cell, oy + j * cell, oz + k * cell);
  }
  const step = [1, nx, nx * ny];
  const corner = [0, 1, nx, nx + 1, step[2], step[2] + 1, step[2] + nx, step[2] + nx + 1];
  const points: number[] = [], faces: number[] = [];
  for (let q = 0; q < blocks.length; q += 3) {
    const [bi, bj, bk] = [blocks[q] - from[0], blocks[q + 1] - from[1], blocks[q + 2] - from[2]];
    for (let k = bk; k < bk + B; k++) for (let j = bj; j < bj + B; j++) for (let i = bi, at = (k * ny + j) * nx + bi; i < bi + B; i++, at++) {
      let mask = 0;
      for (let c = 0; c < 8; c++) if (field[at + corner[c]] < 0) mask |= 1 << c;
      if (mask === 0 || mask === 255) continue;
      let sx = 0, sy = 0, sz = 0, n = 0;
      for (let e = 0; e < 24; e += 2) {
        const a = EDGES[e], b = EDGES[e + 1];
        const da = field[at + corner[a]], db = field[at + corner[b]];
        if (da < 0 === db < 0) continue;
        const t = da / (da - db);
        sx += (a & 1) + ((b & 1) - (a & 1)) * t;
        sy += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
        sz += (a >> 2) + ((b >> 2) - (a >> 2)) * t;
        n++;
      }
      which[at] = points.length / 3;
      points.push(ox + (i + sx / n) * cell, oy + (j + sy / n) * cell, oz + (k + sz / n) * cell);
    }
  }
  for (let q = 0; q < blocks.length; q += 3) {
    const [bi, bj, bk] = [blocks[q] - from[0], blocks[q + 1] - from[1], blocks[q + 2] - from[2]];
    for (let k = max(1, bk); k < bk + B; k++) for (let j = max(1, bj); j < bj + B; j++) for (let i = max(1, bi), at = (k * ny + j) * nx + i; i < bi + B; i++, at++) {
      const inside = field[at] < 0;
      for (let a = 0; a < 3; a++) {
        const next = field[at + step[a]];
        if (next === 9 || inside === next < 0) continue;
        const u = step[(a + 1) % 3], v = step[(a + 2) % 3];
        const [p, q1, r, s] = [which[at], which[at - u], which[at - u - v], which[at - v]];
        if (p < 0 || q1 < 0 || r < 0 || s < 0) continue;
        if (inside) faces.push(p, q1, r, p, r, s);
        else faces.push(p, r, q1, p, s, r);
      }
    }
  }
  const position = new Float32Array(points), normal = new Float32Array(points.length);
  const lo = [9, 9, 9], hi = [-9, -9, -9];
  const e = cell * 0.4;
  for (let i = 0; i < position.length; i += 3) {
    let [x, y, z] = [position[i], position[i + 1], position[i + 2]];
    const a = shape(x + e, y - e, z - e), b = shape(x - e, y - e, z + e), c = shape(x - e, y + e, z - e), d = shape(x + e, y + e, z + e);
    let [gx, gy, gz] = [a - b - c + d, c + d - a - b, b + d - a - c];
    const l = hypot(gx, gy, gz) || 1;
    gx /= l; gy /= l; gz /= l;
    // The mean of the four is how far it is; how steep the formula is here keeps it from overshooting.
    const off = max(-cell, min(cell, (a + b + c + d) / 4 / max(0.5, l / (4 * e))));
    x -= gx * off; y -= gy * off; z -= gz * off;
    position[i] = x; position[i + 1] = y; position[i + 2] = z;
    normal[i] = gx; normal[i + 1] = gy; normal[i + 2] = gz;
    for (let a = 0; a < 3; a++) { lo[a] = min(lo[a], position[i + a]); hi[a] = max(hi[a], position[i + a]); }
  }
  return { position, normal, index: new Uint32Array(faces), lo: lo as unknown as V, hi: hi as unknown as V };
}
const EDGES = [0, 1, 0, 2, 0, 4, 1, 3, 1, 5, 2, 3, 2, 6, 3, 7, 4, 5, 4, 6, 5, 7, 6, 7];

// --- Shade ---------------------------------------------------------------------------------------------------------

/** A coarse grid of how far everything is: enough to tell how much sky a point sees. */
const VOX = 0.022, FAR = 0.13;
class Air {
  private readonly d: Float32Array;
  private readonly n: number[];
  private readonly lo: V;
  constructor(lo: V, hi: V) {
    this.lo = lo;
    this.n = [0, 1, 2].map((a) => ceil((hi[a] - lo[a]) / VOX) + 1);
    this.d = new Float32Array(this.n[0] * this.n[1] * this.n[2]).fill(FAR);
  }
  add(shape: Shape, lo: V, hi: V): void {
    const { d, n, lo: o } = this;
    const [a, b] = [[0, 1, 2].map((k) => max(0, floor((lo[k] - FAR - o[k]) / VOX))), [0, 1, 2].map((k) => min(n[k] - 1, ceil((hi[k] + FAR - o[k]) / VOX)))];
    // Every second one along x first: far from it the ones between need no asking.
    for (let k = a[2]; k <= b[2]; k++) for (let j = a[1]; j <= b[1]; j++) for (let i = a[0], at = (k * n[1] + j) * n[0] + a[0]; i <= b[0]; i++, at++) {
      const v = shape(o[0] + i * VOX, o[1] + j * VOX, o[2] + k * VOX);
      if (v < d[at]) d[at] = v;
      const skip = floor((v - FAR) / VOX);
      if (skip > 0) { i += skip; at += skip; }
    }
  }
  at(x: number, y: number, z: number): number {
    const { d, n, lo } = this;
    const fx = (x - lo[0]) / VOX, fy = (y - lo[1]) / VOX, fz = (z - lo[2]) / VOX;
    const i = fx | 0, j = fy | 0, k = fz | 0;
    if (fx < 0 || fy < 0 || fz < 0 || i >= n[0] - 1 || j >= n[1] - 1 || k >= n[2] - 1) return FAR;
    const u = fx - i, v = fy - j, w = fz - k, q = (k * n[1] + j) * n[0] + i, r = q + n[0], s = q + n[0] * n[1], t = s + n[0];
    const a = d[q] + (d[q + 1] - d[q]) * u, b = d[r] + (d[r + 1] - d[r]) * u, c = d[s] + (d[s + 1] - d[s]) * u, e = d[t] + (d[t + 1] - d[t]) * u;
    return a + (b - a) * v + (c + (e - c) * v - a - (b - a) * v) * w;
  }
  /** How open it is there, 0 to 1. */
  open(x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
    // Two directions at right angles to the way it looks.
    const l = abs(nx) > 0.6 ? hypot(ny, nx) : hypot(nz, ny);
    const [ax, ay, az] = abs(nx) > 0.6 ? [-ny / l, nx / l, 0] : [0, -nz / l, ny / l];
    const [bx, by, bz] = [ny * az - nz * ay, nz * ax - nx * az, nx * ay - ny * ax];
    let sum = 0, all = 0;
    for (let q = 0; q < RAYS.length; q += 4) {
      const p = RAYS[q], r = RAYS[q + 1], s = RAYS[q + 2], much = RAYS[q + 3];
      const dx = nx * s + ax * p + bx * r, dy = ny * s + ay * p + by * r, dz = nz * s + az * p + bz * r;
      let clear = 1;
      for (const t of STEPS) clear = min(clear, (this.at(x + nx * 0.008 + dx * t, y + ny * 0.008 + dy * t, z + nz * 0.008 + dz * t) + 0.012) / (t * 0.52));
      // The ground takes some of it as well.
      if (dy < 0) clear *= 1 + dy * 0.35;
      sum += max(0, clear) * much;
      all += much;
    }
    return min(1, (sum / all) * 1.06);
  }
}
const STEPS = [0.026, 0.055, 0.1, 0.165];
const RAYS = (() => {
  const out = [0, 0, 1, 1];
  for (const [tilt, n] of [[0.62, 5], [1.12, 7]]) for (let i = 0; i < n; i++) { const a = ((i + tilt) / n) * Math.PI * 2; out.push(Math.cos(a) * Math.sin(tilt), Math.sin(a) * Math.sin(tilt), Math.cos(tilt), Math.cos(tilt)); }
  return out;
})();

// --- One person ----------------------------------------------------------------------------------------------------

const rgb = (hex: string): V => {
  const n = parseInt(hex.slice(1), 16);
  return [16, 8, 0].map((s) => { const v = ((n >> s) & 255) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }) as unknown as V;
};
const ofArm = (bone: number): boolean => (bone >= ARM && bone < FORE + 2) || bone === ELBOW || bone === ELBOW + 1 || bone >= HAND;
const RIGID = new Set(['head', 'hips', 'chest', 'feet']);
/** `cell` is the size of the grid in metres; `errors` how far each version may stray, from fine to coarse; without `shade` nothing darkens its neighbours, which tests do not need. */
export interface MouldOptions { cell?: number; errors?: readonly number[]; shade?: boolean }

export function mould(looks: Looks, { cell = 0.0098, errors = [0.0009, 0.0028, 0.0085], shade = true }: MouldOptions = {}): Mould {
  const body = bodyOf(buildOf(looks.build));
  // As many points for somebody big as for somebody small.
  const size = cell * max(0.9, sqrt((body.b.wide[2] * body.b.trunk + body.b.head[0] ** 2 * 2) / 0.17));
  const { parts, covers, skin } = dressed(looks, body);
  const made = parts.map((part) => ({ part, skin: carve(part.shape, size * (part.fine ?? 1)) })).filter((m): m is { part: Part; skin: Skin } => !!m.skin);
  const [lo, hi] = [[9, 9, 9], [-9, -9, -9]];
  for (const { skin: s } of made) for (let a = 0; a < 3; a++) { lo[a] = min(lo[a], s.lo[a] - 0.1); hi[a] = max(hi[a], s.hi[a] + 0.1); }
  const air = new Air(lo as unknown as V, hi as unknown as V);
  if (shade) for (const { part, skin: s } of made) air.add(part.shape, s.lo, s.hi);
  if (shade) for (const c of covers) air.add(c.shape, lo.map((v) => v + 0.1 + FAR) as unknown as V, hi.map((v) => v - 0.1 - FAR) as unknown as V);

  const position: number[] = [], normal: number[] = [], color: number[] = [], uv: number[] = [], bones: number[] = [], index: number[] = [], frail: number[] = [];
  const follow = follower(body);
  const tied = new Float32Array(8);
  /** How much of a point goes with an arm. */
  const armed = (i: number): number => { let sum = 0; for (let k = 0; k < 4; k++) if (ofArm(bones[i * 8 + k])) sum += bones[i * 8 + 4 + k]; return sum; };
  for (const { part, skin: s } of made) {
    const hidden = conceal(part, s, made, covers);
    const kind = KINDS[part.stuff ?? 'cloth'];
    const paint = part.wrap ? [1, 1, 1] : rgb(part.color === 'skin' ? skin : part.color);
    const n = s.position.length / 3;
    // A point on the line between front and back of a painting is in both halves of it.
    const mine = new Int32Array(n * 2).fill(-1);
    const use = (i: number, back: boolean): number => {
      const slot = i * 2 + (back ? 1 : 0);
      if (mine[slot] >= 0) return mine[slot];
      const [x, y, z] = [s.position[i * 3], s.position[i * 3 + 1], s.position[i * 3 + 2]];
      const [nx, ny, nz] = [s.normal[i * 3], s.normal[i * 3 + 1], s.normal[i * 3 + 2]];
      position.push(x, y, z);
      normal.push(nx, ny, nz);
      // Sides and arms part when somebody moves, so what is dark now may not be black.
      const seen = air.open(x, y, z, nx, ny, nz), open = part.on ? seen : 0.32 + 0.68 * seen;
      color.push(sqrt(paint[0]), sqrt(paint[1]), sqrt(paint[2]), (kind * 32 + max(0, min(1, open)) * 30) / 255);
      if (part.wrap) uv.push(...spotOf(part.wrap, body, x, y, z, back));
      // Nothing is painted there: a white corner of the picture.
      else uv.push(0.995, 0.995);
      follow(part, x, y, z, tied);
      bones.push(...tied);
      return (mine[slot] = position.length / 3 - 1);
    };
    for (let t = 0; t < s.index.length; t += 3) {
      const [a, b, c] = [s.index[t], s.index[t + 1], s.index[t + 2]];
      if (hidden[a] && hidden[b] && hidden[c]) continue;
      const back = !!part.wrap && s.position[a * 3 + 2] + s.position[b * 3 + 2] + s.position[c * 3 + 2] < 0;
      const three = [use(a, back), use(b, back), use(c, back)];
      // Whatever still joins an arm to the side of the body would be drawn out into a string.
      if (!part.on && s.position[a * 3 + 1] < body.pit - 0.045) { const [p, q, r] = three.map(armed); if (max(p, q, r) - min(p, q, r) > 0.12) continue; }
      (part.thin ? frail : index).push(...three);
    }
  }
  return finish(body, looks, parts, air, skin, { position, normal, color, uv, bones, index, frail }, errors);
}

/** Which points nobody can see: under cloth, or inside something that always moves with them. */
function conceal(part: Part, s: Skin, made: readonly { part: Part; skin: Skin }[], covers: readonly Cover[]): Uint8Array {
  const n = s.position.length / 3;
  const hidden = new Uint8Array(n);
  const over = covers.filter((c) => c.layer > (part.layer ?? 0)).map((c) => c.shape);
  const with_ = RIGID.has(part.on ?? '') ? made.filter((m) => m.part !== part && m.part.on === part.on && [0, 1, 2].every((a) => m.skin.lo[a] < s.hi[a] && m.skin.hi[a] > s.lo[a])) : [];
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [s.position[i * 3], s.position[i * 3 + 1], s.position[i * 3 + 2]];
    hidden[i] = over.some((c) => c(x, y, z) < 0) || with_.some(({ part: p, skin: k }) => x > k.lo[0] && x < k.hi[0] && y > k.lo[1] && y < k.hi[1] && z > k.lo[2] && z < k.hi[2] && p.shape(x, y, z) < -0.004) ? 1 : 0;
  }
  return hidden;
}

interface Raw { position: number[]; normal: number[]; color: number[]; uv: number[]; bones: number[]; index: number[]; frail: number[] }
function finish(body: Body, looks: Looks, parts: readonly Part[], air: Air, skin: string, raw: Raw, errors: readonly number[]): Mould {
  const n = raw.position.length / 3;
  const position = new Float32Array(raw.position);
  // Shade and what it is made of count as much as shape does, so that a fold stays a fold.
  const extra = new Float32Array(n * 9);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) extra[i * 9 + k] = raw.normal[i * 3 + k];
    for (let k = 0; k < 3; k++) extra[i * 9 + 3 + k] = raw.color[i * 4 + k];
    extra[i * 9 + 6] = (raw.color[i * 4 + 3] * 255) / 30;
    for (let k = 0; k < 2; k++) extra[i * 9 + 7 + k] = raw.uv[i * 2 + k];
  }
  const fewer = (index: number[], much: number) => thin({ id: 0, position, extra, wide: 9, fixed: [0, 0, 0, 0, 0, 0, 0, 1.2, 1.2], share: [1.7, 1.7, 1.7, 1, 1, 1, 4, 0, 0], index: new Uint32Array(index), errors: errors.map((e) => e * much), metre: 1, lock: false }).lists;
  // Frames of glasses and the band of a hat are thinner than what a coarse version may be wrong by.
  const [most, rest] = [fewer(raw.index, 1), raw.frail.length ? fewer(raw.frail, 0.4) : []];
  const lists = most.map((l, i) => (rest[i] ? new Uint32Array([...l, ...rest[i]]) : l));
  // Points the finest version no longer uses are gone, and the rest stand in the order they are drawn.
  const to = new Int32Array(n).fill(-1), order: number[] = [];
  for (const list of lists) for (let k = 0; k < list.length; k++) { if (to[list[k]] < 0) { to[list[k]] = order.length; order.push(list[k]); } list[k] = to[list[k]]; }
  const m = order.length;
  const out = { position: new Float32Array(m * 3), normal: new Int8Array(m * 4), color: new Uint8Array(m * 4), uv: new Uint16Array(m * 2), bone: new Uint8Array(m * 4), weight: new Uint8Array(m * 4) };
  let tall = 0;
  order.forEach((i, at) => {
    for (let k = 0; k < 3; k++) { out.position[at * 3 + k] = raw.position[i * 3 + k]; out.normal[at * 4 + k] = Math.round(raw.normal[i * 3 + k] * 127); }
    tall = max(tall, raw.position[i * 3 + 1]);
    for (let k = 0; k < 4; k++) out.color[at * 4 + k] = Math.round(raw.color[i * 4 + k] * 255);
    for (let k = 0; k < 2; k++) out.uv[at * 2 + k] = Math.round(max(0, min(1, raw.uv[i * 2 + k])) * 65535);
    // They have to come to 255 exactly, or a point drifts towards the ground.
    let left = 255;
    for (let k = 3; k >= 0; k--) { const w = k ? Math.round(raw.bones[i * 8 + 4 + k] * 255) : left; out.bone[at * 4 + k] = raw.bones[i * 8 + k]; out.weight[at * 4 + k] = w; left -= w; }
  });
  const arms: number[] = [], [near] = lists;
  const isArm = (i: number) => ofArm(out.bone[i * 4]);
  for (let i = 0; i < near.length; i += 3) if (isArm(near[i]) && isArm(near[i + 1]) && isArm(near[i + 2])) arms.push(near[i], near[i + 1], near[i + 2]);
  const { b, f, skull } = body;
  const [w, h] = b.head;
  const [ex, ey, ew, eh] = b.eyes;
  const eyes: Eyes = { x: ex * w, y: f.head + ey * h, z: 0, w: ew * w, h: eh * w, mouth: looks.beard === 'full' ? 0.64 : looks.beard === 'moustache' ? 0.8 : 0.6, beard: looks.beard === 'full' };
  eyes.z = front(skull, eyes.x, eyes.y)[2] + 0.001;
  return { ...out, lists, arms: new Uint32Array(arms), pivots: pivots(body), frame: f, build: b, axes: body.axes, eyes, tall, chart: chartOf(body, parts, air, eyes, skin) };
}

function chartOf({ skull, f }: Body, parts: readonly Part[], air: Air, eyes: Eyes, skin: string): Chart {
  const c: Chart = { x: eyes.x * 2.1, y0: f.neck + 0.01, y1: eyes.y + eyes.h * 1.8, data: new Float32Array(ACROSS * DOWN * 5), chin: f.neck };
  const flesh = rgb(skin);
  const hairs = parts.filter((p) => p.on === 'head' && p.stuff === 'hair' && (p.layer ?? 0) <= 1);
  const deep = (shape: Shape, x: number, y: number): number => {
    let z = eyes.z + 0.16;
    for (let i = 0; i < 26; i++) { const d = shape(x, y, z); if (d < 0.0004) return z; z -= max(d * 0.9, 0.0006); if (z < -0.02) break; }
    return -1;
  };
  for (let j = 0; j < DOWN; j++) for (let k = 0; k < ACROSS; k++) {
    // From the middle outwards: past the side of the head it goes on as the last skin did.
    const i = (ACROSS >> 1) + (k % 2 ? -(k + 1) >> 1 : k >> 1);
    if (i < 0 || i >= ACROSS) continue;
    const x = -c.x + (2 * c.x * i) / (ACROSS - 1), y = c.y0 + ((c.y1 - c.y0) * j) / (DOWN - 1);
    let z = deep(skull, x, y), paint = flesh, kind = 1;
    for (const p of hairs) { const q = deep(p.shape, x, y); if (q > z) [z, paint, kind] = [q, rgb(p.color), 6]; }
    const at = (j * ACROSS + i) * 5;
    if (z < 0) { if (k > 1) c.data.copyWithin(at, at + (i < ACROSS >> 1 ? 5 : -5), at + (i < ACROSS >> 1 ? 10 : 0)); continue; }
    const e = 0.004;
    const [gx, gy, gz] = [skull(x + e, y, z) - skull(x - e, y, z), skull(x, y + e, z) - skull(x, y - e, z), skull(x, y, z + e) - skull(x, y, z - e)];
    const l = hypot(gx, gy, gz) || 1;
    c.data.set([z, sqrt(paint[0]), sqrt(paint[1]), sqrt(paint[2]), (kind * 32 + air.open(x, y, z, gx / l, gy / l, gz / l) * 30) / 255], at);
  }
  // Rows under the chin that found nothing take the one above.
  for (let j = DOWN - 2; j >= 0; j--) for (let i = 0; i < ACROSS; i++) { const at = (j * ACROSS + i) * 5; if (c.data[at] <= 0) c.data.copyWithin(at, at + ACROSS * 5, at + ACROSS * 5 + 5); }
  let most = 0;
  for (let j = DOWN - 1; j >= 0; j--) {
    const y = c.y0 + ((c.y1 - c.y0) * j) / (DOWN - 1), z = c.data[(j * ACROSS + (ACROSS >> 1)) * 5];
    if (y > eyes.y) continue;
    most = max(most, z);
    if (z < most - eyes.x * 0.55) break;
    c.chin = y;
  }
  return c;
}
