/**
 * Shapes as formulas: how far a point is from a surface, below nought inside it. A person is sculpted from these, in a
 * worker, so nothing in here knows three.js. Metres; +y up, +z is where the face looks, +x its left.
 */
export type V = readonly [number, number, number];
export type Shape = (x: number, y: number, z: number) => number;
export type Rows = readonly (readonly number[])[];

const { abs, atan2, cos, exp, max, min, sin, sqrt, PI } = Math;
/** Math.hypot is many times slower. */
const hyp = (a: number, b: number, c = 0) => sqrt(a * a + b * b + c * c);
export const ramp = (a: number, b: number, v: number) => {
  const t = max(0, min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const blend = (a: V, b: V, t: number): V => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
/** The same number for the same `i`, 0 to 1. */
export const rand = (i: number) => {
  const s = sin(i * 127.1 + 11.7) * 43758.5453;
  return s - Math.floor(s);
};

// --- Lumps ---------------------------------------------------------------------------------------------------------

export const orb = ([a, b, c]: V, r: number): Shape => (x, y, z) => hyp(x - a, y - b, z - c) - r;
export const egg = ([a, b, c]: V, [rx, ry, rz]: V): Shape => {
  const s = min(rx, ry, rz);
  return (x, y, z) => {
    const [px, py, pz] = [(x - a) / rx, (y - b) / ry, (z - c) / rz];
    const k = hyp(px, py, pz);
    const g = hyp(px / rx, py / ry, pz / rz);
    return g < 1e-6 ? -s : max(-s, (k * (k - 1)) / g);
  };
};
/** A sausage whose thickness changes from one end to the other. */
export const limb = (a: V, b: V, ra: number, rb = ra): Shape => {
  const [ax, ay, az] = a;
  const [dx, dy, dz] = [b[0] - ax, b[1] - ay, b[2] - az];
  const l = dx * dx + dy * dy + dz * dz || 1e-9;
  return (x, y, z) => {
    const px = x - ax, py = y - ay, pz = z - az;
    const t = max(0, min(1, (px * dx + py * dy + pz * dz) / l));
    return hyp(px - dx * t, py - dy * t, pz - dz * t) - ra - (rb - ra) * t;
  };
};
export const brick = ([cx, cy, cz]: V, [hx, hy, hz]: V, r = 0.01): Shape => (x, y, z) => {
  const a = abs(x - cx) - hx + r, b = abs(y - cy) - hy + r, d = abs(z - cz) - hz + r;
  return hyp(max(a, 0), max(b, 0), max(d, 0)) + min(max(a, b, d), 0) - r;
};
/** An upright drum that may widen towards one end. */
export const drum = ([cx, cy, cz]: V, h: number, bottom: number, top: number, r = 0.01): Shape => (x, y, z) => {
  const t = max(0, min(1, (y - cy + h) / (2 * h)));
  const a = hyp(x - cx, z - cz) - bottom - (top - bottom) * t + r, b = abs(y - cy) - h + r;
  return hyp(max(a, 0), max(b, 0)) + min(max(a, b), 0) - r;
};
/** A ring lying flat. */
export const ring = ([cx, cy, cz]: V, big: number, small: number): Shape => (x, y, z) => hyp(hyp(x - cx, z - cz) - big, y - cy) - small;

// --- Putting them together -----------------------------------------------------------------------------------------

export const join = (...s: Shape[]): Shape => (x, y, z) => {
  let d = 1e9;
  for (let i = 0; i < s.length; i++) d = min(d, s[i](x, y, z));
  return d;
};
/** Joins shapes as if they were clay. */
export const melt = (k: number, ...s: Shape[]): Shape => (x, y, z) => {
  let d = s[0](x, y, z);
  for (let i = 1; i < s.length; i++) {
    const e = s[i](x, y, z);
    const h = max(k - abs(d - e), 0) / k;
    d = min(d, e) - h * h * k * 0.25;
  }
  return d;
};
/** The larger of two distances, with the edge between them rounded by about `k`. */
export const soft = (a: number, b: number, k = 0.012) => {
  const h = max(k - abs(a - b), 0);
  return max(a, b) + (h * h) / (4 * k);
};
export const both = (a: Shape, b: Shape, k = 0.012): Shape => (x, y, z) => soft(a(x, y, z), b(x, y, z), k);
export const cut = (a: Shape, b: Shape, k = 0.012): Shape => (x, y, z) => soft(a(x, y, z), -b(x, y, z), k);
/** Leaves air between body and arm from the armpit down. They are sculpted close together, and what touches melts into one skin that hangs between them like a web once the arm goes up. */
export const apart = (a: Shape, body: Shape, arm: Shape, pit: number, gap = 0.0125): Shape => (x, y, z) => {
  const d = a(x, y, z);
  if (y > pit + 0.01 || d > 0.03) return d;
  return soft(d, gap * ramp(pit + 0.01, pit - 0.015, y) - abs(body(x, y, z) - arm(x, y, z)) * 0.5, 0.008);
};
export const mirror = (a: Shape): Shape => (x, y, z) => a(abs(x), y, z);
export const grow = (a: Shape, by: number | Shape): Shape => (typeof by === 'number' ? (x, y, z) => a(x, y, z) - by : (x, y, z) => a(x, y, z) - by(x, y, z));
/** Moves, turns (about x, then y, then z of what is turned already, as three.js does) and sizes a shape. */
export const put = (a: Shape, [px, py, pz]: V, [rx, ry, rz]: V = [0, 0, 0], size = 1): Shape => {
  const [cx, sx, cy, sy, cz, sz] = [cos(rx), sin(rx), cos(ry), sin(ry), cos(rz), sin(rz)];
  const m = [cy * cz, cx * sz + sx * cz * sy, sx * sz - cx * cz * sy, -cy * sz, cx * cz - sx * sz * sy, sx * cz + cx * sz * sy, sy, -sx * cy, cx * cy].map((v) => v / size);
  return (x, y, z) => {
    const a0 = x - px, b = y - py, c = z - pz;
    return size * a(m[0] * a0 + m[1] * b + m[2] * c, m[3] * a0 + m[4] * b + m[5] * c, m[6] * a0 + m[7] * b + m[8] * c);
  };
};
/** Nothing further away than its box is worth working out: there the distance to the box will do. */
export const boxed = (a: Shape, [x0, y0, z0]: V, [x1, y1, z1]: V, skip = 0.06): Shape => (x, y, z) => {
  const d = hyp(max(0, x0 - x, x - x1), max(0, y0 - y, y - y1), max(0, z0 - z, z - z1));
  return d > skip ? d : a(x, y, z);
};

/** Remembers its last answer. For a shape that several others are made from, which all ask it about the same point. */
export const once = (a: Shape): Shape => {
  let [px, py, pz, d] = [NaN, 0, 0, 0];
  return (x, y, z) => {
    if (x !== px || y !== py || z !== pz) [px, py, pz, d] = [x, y, z, a(x, y, z)];
    return d;
  };
};

// --- Shapes through measured points --------------------------------------------------------------------------------

const spline = (a: number, b: number, c: number, d: number, t: number) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
/** Points between points, on a smooth line through them. */
export const smooth = (rows: Rows, each: number): number[][] => {
  const at = (i: number) => rows[max(0, min(rows.length - 1, i))];
  const out: number[][] = [];
  for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < each; j++) out.push(at(i).map((_, k) => spline(at(i - 1)[k], at(i)[k], at(i + 1)[k], at(i + 2)[k], j / each)));
  out.push([...at(rows.length - 1)]);
  return out;
};
/** A body or a piece of cloth from slices going up: [height, half width, half depth, middle x, middle z]. `p` 2 is round, more is squarer. */
export const loft = (rows: Rows, p = 2.2, edge = 0.014): Shape => {
  const line = smooth(rows.map((r) => [r[0], r[1], r[2], r[3] ?? 0, r[4] ?? 0]), 12);
  const [lo, hi] = [line[0][0], line[line.length - 1][0]];
  const N = 160;
  const t = new Float64Array((N + 2) * 4);
  for (let i = 0, k = 0; i <= N; i++) {
    const y = lo + ((hi - lo) * i) / N;
    while (k < line.length - 2 && line[k + 1][0] < y) k++;
    const u = max(0, min(1, (y - line[k][0]) / (line[k + 1][0] - line[k][0] || 1)));
    for (let j = 0; j < 4; j++) t[i * 4 + j] = mix(line[k][j + 1], line[k + 1][j + 1], u);
  }
  const per = N / (hi - lo);
  return (x, y, z) => {
    const f = max(0, min(N - 1e-6, (y - lo) * per));
    const i = (f | 0) * 4, u = f - (f | 0);
    const w = t[i] + (t[i + 4] - t[i]) * u, d = t[i + 1] + (t[i + 5] - t[i + 1]) * u;
    const a = abs(x - t[i + 2] - (t[i + 6] - t[i + 2]) * u) / w, b = abs(z - t[i + 3] - (t[i + 7] - t[i + 3]) * u) / d;
    let side: number;
    if (p === 2) {
      const k = hyp(a, b);
      side = k < 0.05 ? -min(w, d) * 0.95 : ((k - 1) * k) / hyp(a / w, b / d);
    } else {
      const ap = a ** (p - 1), bp = b ** (p - 1);
      const k = (ap * a + bp * b) ** (1 / p);
      side = k < 0.05 ? -min(w, d) * 0.95 : ((k - 1) * k ** (p - 1)) / hyp(ap / w, bp / d);
    }
    return soft(side, max(lo - y, y - hi), edge) * 0.95;
  };
};
/** A soft tube through points: [x, y, z, radius]. */
export const tube = (rows: Rows, each = 6): Shape => {
  const p = smooth(rows, rows.length > 2 ? each : 1);
  const all = join(...p.slice(1).map((b, i) => limb([p[i][0], p[i][1], p[i][2]], [b[0], b[1], b[2]], p[i][3], b[3])));
  const [lo, hi] = [-1, 1].map((s) => [0, 1, 2].map((k) => max(...p.map((q) => s * q[k] + q[3])) * s) as unknown as V);
  return boxed(all, lo, hi, 0.08);
};
/**
 * An arm. The first row leads into the ball of the shoulder; from there it is sliced straight across, so it can narrow
 * between two muscles without a crease.
 */
export const muscle = (all: Rows): Shape => {
  const ball = tube(all.slice(0, 2));
  const line = smooth(all.slice(1), 14);
  const [a, b] = [line[0], line[line.length - 1]];
  const [wx, wy, wz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const long = wx * wx + wy * wy + wz * wz;
  const N = 128;
  const t = new Float64Array((N + 2) * 4);
  const at = line.map((r) => ((r[0] - a[0]) * wx + (r[1] - a[1]) * wy + (r[2] - a[2]) * wz) / long);
  for (let i = 0, k = 0; i <= N; i++) {
    const s = i / N;
    while (k < line.length - 2 && at[k + 1] < s) k++;
    const u = max(0, min(1, (s - at[k]) / (at[k + 1] - at[k] || 1)));
    for (let j = 0; j < 4; j++) t[i * 4 + j] = mix(line[k][j], line[k + 1][j], u);
  }
  const tubeOf: Shape = (x, y, z) => {
    const s = max(0, min(N - 1e-6, (((x - a[0]) * wx + (y - a[1]) * wy + (z - a[2]) * wz) / long) * N));
    const i = (s | 0) * 4, u = s - (s | 0);
    const c = (j: number) => t[i + j] + (t[i + 4 + j] - t[i + j]) * u;
    return (hyp(x - c(0), y - c(1), z - c(2)) - c(3)) * 0.9;
  };
  const [lo, hi] = [-1, 1].map((s) => [0, 1, 2].map((k) => max(...line.map((q) => s * q[k] + q[3])) * s) as unknown as V);
  const long2 = boxed(tubeOf, lo, hi, 0.09);
  return (x, y, z) => min(ball(x, y, z), long2(x, y, z));
};
/** A thin sheet turned round the upright axis, given as [distance out, height]. `wave` shifts it by angle: a quarter turn is the front. */
export const sheet = (points: Rows, thick: number, deep = 1, wave?: (a: number, r: number, y: number) => readonly [number, number]): Shape => {
  const line = smooth(points, points.length > 2 ? 4 : 1);
  return (x, y, z) => {
    let r = hyp(x, z / deep);
    if (wave) {
      const [dr, dy] = wave(atan2(z / deep, x), r, y);
      r -= dr;
      y -= dy;
    }
    let best = 9;
    for (let i = 1; i < line.length; i++) {
      const [ar, ay] = line[i - 1];
      const br = line[i][0] - ar, by = line[i][1] - ay;
      const t = max(0, min(1, ((r - ar) * br + (y - ay) * by) / (br * br + by * by || 1)));
      best = min(best, hyp(r - ar - br * t, y - ay - by * t));
    }
    return (best - thick) * min(1, deep) * 0.94;
  };
};
/** A flat plate with round corners, facing forward. */
export const plate = (wide: number, high: number, thick: number, corner: number): Shape => (x, y, z) => {
  const a = abs(x) - wide + corner, b = abs(y) - high + corner;
  return soft(hyp(max(a, 0), max(b, 0)) + min(max(a, b), 0) - corner, abs(z) - thick, 0.004);
};
/** Distance to a flat outline, seen from the front. */
export const outline = (points: Rows): ((x: number, y: number) => number) => (x, y) => {
  let d = 9, inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i];
    const bx = points[j][0] - ax, by = points[j][1] - ay;
    const t = max(0, min(1, ((x - ax) * bx + (y - ay) * by) / (bx * bx + by * by)));
    d = min(d, hyp(x - ax - bx * t, y - ay - by * t));
    if (ay > y !== points[j][1] > y && x < (bx * (y - ay)) / by + ax) inside = !inside;
  }
  return inside ? -d : d;
};
/** Cloth lying on the front of something: an outline, `off` above its surface. Behind it the distance goes on growing, or the search for the surface would look everywhere. */
export const patch = (under: Shape, points: Rows, off: number, thick: number, corner = 0.004): Shape => {
  const o = outline(points);
  return (x, y, z) => (z < 0 ? 0.05 - z : soft(abs(under(x, y, z) - off) - thick, o(x, y) - corner, thick * 1.6));
};
/** Where the front of something is, `out` metres before it. */
export const front = (a: Shape, x: number, y: number, out = 0): V => {
  let z = 0.6;
  for (let i = 0; i < 60; i++) z -= (a(x, y, z) - out) * 0.8;
  return [x, y, z];
};
/** The line where a surface meets another, as a round cord: hems, piping, necklines. */
export const cord = (a: Shape, across: Shape, r: number, inside = 0.003): Shape => (x, y, z) => hyp(a(x, y, z) + inside, across(x, y, z)) - r;

// --- Cloth ---------------------------------------------------------------------------------------------------------

/** Folds: from `at` to `to`, how wide and how deep. Raised when `deep` is above nought. */
export const folds = (a: Shape, list: readonly (readonly [at: V, to: V, wide: number, deep: number])[]): Shape => {
  const lines = list.map(([at, to, wide, deep]) => [limb(at, to, 0), wide, deep] as const);
  return (x, y, z) => {
    const d = a(x, y, z);
    if (d > 0.05 || d < -0.05) return d;
    let by = 0;
    for (const [line, wide, deep] of lines) {
      const k = line(x, y, z) / wide;
      if (k < 3) by += deep * exp(-k * k);
    }
    return (d - by) * 0.9;
  };
};
/** Slow, broad waves, strongest where cloth hangs: never noise. */
export const drape = (a: Shape, deep: number, low: number, high: number): Shape => (x, y, z) => {
  const d = a(x, y, z);
  if (d > 0.05 || d < -0.05) return d;
  const t = ramp(high, low, y);
  return d - deep * ((0.35 + 0.65 * t) * sin(atan2(x, z) * 4 + y * 5) * sin(y * 11 + x * 6 + 0.8) + 0.45 * sin(x * 17 - y * 20 + z * 5));
};
/**
 * Cloth with openings. `ends` are shapes that are below nought where there is cloth: over a hem, outside a neck. Near an
 * end it is a little thicker, as a turned hem is, and hollow behind it, so that an arm comes out of a sleeve and not out of a wall.
 */
export const garment = (a: Shape, ends: readonly Shape[], { thick = 0.0155, deep = 0.035, hem = 0.0035 } = {}): Shape => (x, y, z) => {
  let d = a(x, y, z);
  if (d > 0.08) return d;
  let e = -9;
  for (let i = 0; i < ends.length; i++) e = max(e, ends[i](x, y, z));
  const near = e + 0.016;
  if (near > 0) d -= hem * min(1, near / 0.006);
  return max(soft(d, e, 0.007), -max(d + thick, -e - deep));
};
/** The inside of a garment, for what it hides: well under the cloth and well away from its openings. */
export const covered = (a: Shape, ends: readonly Shape[], under = 0.007, away = 0.026): Shape => (x, y, z) => {
  let e = a(x, y, z) + under;
  for (let i = 0; i < ends.length; i++) e = max(e, ends[i](x, y, z) + away);
  return e;
};
export const over = (h: number, tilt?: (x: number, z: number) => number): Shape => (tilt ? (x, y, z) => h + tilt(x, z) - y : (_x, y) => h - y);

// --- Hands ---------------------------------------------------------------------------------------------------------

const LONG = [0.97, 1, 0.96, 0.84];
/** A finger bent smoothly along its joints. */
const bow = (p: V[], ra: number, rb: number): Shape => {
  const line = smooth(p, 3);
  const n = line.length - 1;
  return join(...line.slice(1).map((b, i) => limb(line[i] as unknown as V, b as unknown as V, mix(ra, rb, i / n), mix(ra, rb, (i + 1) / n))));
};
/** Stands a shape on three directions at right angles. */
export const facing = (a: Shape, at: V, x: V, y: V, z: V, size = 1): Shape => (px, py, pz) => {
  const dx = (px - at[0]) / size, dy = (py - at[1]) / size, dz = (pz - at[2]) / size;
  return size * a(dx * x[0] + dy * x[1] + dz * x[2], dx * y[0] + dy * y[1] + dz * y[2], dx * z[0] + dy * z[1] + dz * z[2]);
};
/**
 * A soft right hand, open: the middle of the grip at nought, fingers along +z, its back up, the thumb at +x. `fat` makes it chubby.
 * The first finger stands a little apart, because it can point on its own.
 */
export const hand = (fat = 0): Shape => {
  const fingers = [0, 1, 2, 3].map((i): Shape => {
    const x = 0.057 - i * 0.0365 + (i ? 0 : 0.003);
    const r = (0.0245 + 0.004 * fat) * [0.98, 1.04, 1, 0.9][i];
    const l = LONG[i] * (1 - 0.14 * fat);
    return bow([[x * 0.94, 0.008, 0.02], [x * 0.96, 0.012, 0.03 + 0.055 * l], [x * 0.93, 0.0, 0.03 + 0.106 * l], [x * 0.88, -0.018, 0.03 + 0.138 * l]], r, r * 0.84);
  });
  const thumb = bow([[0.03, -0.012, -0.052], [0.062, -0.034, -0.01], [0.074, -0.052, 0.034], [0.071, -0.06, 0.056]], 0.031 + 0.003 * fat, 0.0235);
  const palm = melt(0.035, brick([0, 0.003, -0.012], [0.072, 0.044 + 0.006 * fat, 0.054], 0.036), egg([0, 0.004, -0.058], [0.056, 0.044, 0.05]));
  return boxed(melt(0.014, palm, join(fingers[0], melt(0.007, fingers[1], fingers[2], fingers[3])), thumb), [-0.1, -0.1, -0.12], [0.12, 0.07, 0.2], 0.05);
};
export { PI };
