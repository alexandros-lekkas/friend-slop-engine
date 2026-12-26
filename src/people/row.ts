/** A pose as a row of numbers, which can be mixed where joint angles cannot, and the small sums everything that moves shares. */
const { exp, floor, max, min, sin, cos, PI } = Math;

/** Angles are radians, turned in the order yaw, pitch, roll. Places are metres from the feet: left at +x, ahead at +z. Pairs are left, then right. */
export const C = {
  /** Hips: place, then pitch, yaw, roll. Leaning forward is a positive pitch. */
  hx: 0, hy: 1, hz: 2, hp: 3, hw: 4, hr: 5,
  /** Chest, turned on top of the hips. */
  cp: 6, cw: 7, cr: 8,
  /** Head, turned from upright and not from the chest, so it stays level. */
  np: 9, nw: 10, nr: 11,
  /** Wrists, as places on a body standing straight: they follow the chest. */
  wrist: 12,
  ankle: 18,
  /** Feet: toes down, then toes out. */
  toe: 24, turn: 26,
  /** How far the elbows stick out. */
  elbow: 28,
  /** How far the hand is shut, 0 to 1, and how much the first finger or the thumb stays out of it. */
  grip: 30, one: 32, up: 34,
  /** 0: the hand goes on from the arm. 1: its fingers point along `ahead` and its back looks along `back`, as the chest sees it. */
  say: 36, ahead: 38, back: 44,
} as const;
export const CHANNELS = 50;
export type Row = Float64Array;

export const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const step = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
/** Up from `a` to `b`, down again from `c` to `d`. */
export const swell = (v: number, a: number, b: number, c: number, d: number) => step(a, b, v) * (1 - step(c, d, v));
/** Past the mark and back: the snap at the end of a gesture. */
export const snap = (t: number) => (t <= 0 ? 0 : 1 - exp(-9 * t) * cos(11 * t));
export const ease = (rate: number, dt: number) => 1 - exp(-rate * dt);
export const frac = (v: number) => v - floor(v);
/** Luck that is the same for everybody. */
export const hash = (n: number) => frac(sin(n * 127.1 + 11.7) * 43758.5453);
/** From one direction to another the short way round. */
export const between = (from: number, to: number) => { const d = to - from; return d - PI * 2 * Math.round(d / (PI * 2)); };

/** Follows a target with weight. `bounce` below 1 overshoots. */
export class Spring {
  x = 0;
  v = 0;
  private quick: number;
  private bounce: number;
  constructor(quick = 12, bounce = 0.7) { this.quick = quick; this.bounce = bounce; }
  step(to: number, dt: number): number {
    for (let left = min(dt, 0.1); left > 1e-5; left -= 0.012) {
      const h = min(left, 0.012);
      this.v += ((to - this.x) * this.quick * this.quick - 2 * this.bounce * this.quick * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

/** A smooth line through moments: seconds first, then one number a channel. */
export function beat(list: readonly (readonly number[])[], t: number, n: number): number {
  let i = 0;
  while (i < list.length - 2 && list[i + 1][0] < t) i++;
  const [a, b, before, after] = [list[i], list[i + 1], list[max(0, i - 1)], list[min(list.length - 1, i + 2)]];
  const h = b[0] - a[0], u = clamp((t - a[0]) / h);
  const slope = (p: readonly number[], q: readonly number[]) => ((q[n] - p[n]) / (q[0] - p[0] || 1)) * h * 0.8;
  const [m0, m1, u2, u3] = [slope(before, b), slope(a, after), u * u, u * u * u];
  return (2 * u3 - 3 * u2 + 1) * a[n] + (u3 - 2 * u2 + u) * m0 + (3 * u2 - 2 * u3) * b[n] + (u3 - u2) * m1;
}
