/**
 * Things people do with their arms and faces: gestures, a dance, a throw. Each only says where it wants the body to be;
 * blending in and out, planted feet and limbs that keep their length are done by motion.ts. Heights and reaches are measured
 * in this body's own arm, so the same words work for a child and for a giant.
 */
import type { FeelingName } from './feelings.ts';
import type { Posing } from './posing.ts';
import { beat, C, clamp, lerp, snap, step, swell } from './row.ts';

const { abs, cos, exp, floor, max, min, PI, sin, sqrt } = Math;

/** Everybody makes the same gestures, each in their own way. */
export interface Manner {
  /** How far arms and hips swing, and how high a hand is raised. */
  big: number; high: number;
  /** How fast they repeat it, and how many times an arm goes round for `come`. */
  quick: number; rounds: number;
  /** The back: bent forward, or (less than nothing) chest out. */
  stoop: number;
  /** What the other hand does meanwhile. */
  free: '' | 'run' | 'flex' | 'hat' | 'hip' | 'elbow' | 'back' | 'both' | 'pocket';
  /** What the legs do: run on the spot, jump, roll like a deck, or bob in the knees. */
  legs: '' | 'run' | 'jump' | 'roll' | 'bob';
  /** Counts of the music for each pose of the dance. */
  counts: number;
}
export const PLAIN: Manner = { big: 1, high: 1, quick: 1, rounds: 3, stoop: 0, free: '', legs: '', counts: 1 };

export interface Doing {
  /** Seconds since it began, and on a clock that never starts again. */
  t: number; now: number;
  /** What sets this person apart, 0 to 1. */
  own: number;
  manner: Manner;
  /** The hand that does it: 1 is the right one. */
  lead: number;
  /** On a chair. */
  seated: boolean;
  /** Where they look, from the way the body faces, and how far down. */
  way: number; tilt: number;
  /** The middle of the mouth, from the joint of the neck. */
  mouth: { y: number; z: number };
}
interface Act {
  /** Seconds, or 0 for as long as nobody stops it. */
  lasts: number;
  /** It uses the legs too: it ends when they walk off. */
  whole?: boolean;
  face?: FeelingName;
  /** When they say something with it, and how wide the mouth goes: from, to, how much. */
  says?: readonly (readonly [number, number, number])[];
  pose: (b: Posing, d: Doing) => void;
}
/** Seconds for one count of the dance. */
export const COUNT = 0.52;
const side = (s: number) => (s ? -1 : 1);

/** Weight on the leg of the speaking side, a little crooked. */
const settle = (b: Posing, k: number, much: number) => { b.add(C.hx, k * 0.03 * much); b.add(C.hr, k * 0.05 * much); b.add(C.cr, -k * 0.09 * much); };
/** Both feet, `y` metres higher and with the toes hanging. */
const lift = (b: Posing, s: number, y: number, toe: number) => { b.add(C.ankle + s * 3 + 1, y); b.add(C.toe + s, toe); };

/** Both feet off the ground, once a count. */
function jump(b: Posing, d: Doing, count: number, much: number): void {
  if (d.manner.legs !== 'jump' || d.seated) return;
  const u = count % 1, air = max(0, sin(PI * clamp((u - 0.25) / 0.6))) * much;
  // Down before it, and again when they land.
  b.add(C.hy, 0.1 * air - 0.045 * (1 - step(0, 0.25, u) * (1 - step(0.8, 1, u))) * much);
  for (const s of [0, 1]) lift(b, s, 0.1 * air, 0.5 * air);
}
/** The arm that has nothing to say, in their own way. `both`: it does what the other one does. */
function other(b: Posing, d: Doing, much: number, count: number, both?: (s: number) => void): void {
  const { free } = d.manner, s = 1 - d.lead, k = side(s), { limbs, tall, w } = b;
  if (!free || much <= 0) return;
  const hips = w[C.hy] - tall, on = (elbow: number) => b.elbow(s, elbow, much);
  if (free === 'run') { b.arms(s, 0.05, -0.42 + 0.12 * sin(PI * count), 0.34 + 0.26 * sin(PI * count), much); b.grip(s, 0.8, much); on(0.6); }
  // The upper arm level, the fist beside the ear.
  else if (free === 'flex') { b.arms(s, 0.36, 0.44 + 0.05 * sin(PI * count * 2), 0.06, much); on(3); b.say(s, [-0.35, 1, 0], [0.2, 0.2, 1], 1, much); }
  else if (free === 'hat') { b.arms(s, 0.3, 0.42, 0.16, much); on(1.6); }
  else if (free === 'hip') { b.reach(s, k * (limbs.hip.x + 0.13), tall + 0.05 + hips, 0.03, much); on(3); b.grip(s, 0.8, much); }
  else if (free === 'elbow') { b.arms(s, 0.12, -0.42 + 0.14 * sin(2 * PI * count), 0.42, much); on(0.9); }
  else if (free === 'back') { b.reach(s, k * 0.07, tall + 0.09 + hips, -0.2, much); on(2.4); }
  else if (free === 'pocket') { b.reach(s, k * (limbs.hip.x + 0.09), tall - 0.04 + hips, 0.1, much); on(1.6); }
  else if (both) both(s);
}
/** What is their own in a gesture that is made standing: the back, the legs and the other arm. */
function carry(b: Posing, d: Doing, much: number, both?: (s: number) => void): void {
  const { manner: m, t } = d;
  b.add(C.cp, m.stoop * much);
  b.add(C.np, -0.35 * m.stoop * much);
  const count = (t / COUNT) * 1.25, on = d.seated ? 0 : much * step(0, 0.3, t);
  if (m.legs === 'run') {
    for (const s of [0, 1]) { const up = max(0, sin(PI * (count * 1.4 + s))) * on; lift(b, s, 0.13 * up, 0.5 * up); }
    b.add(C.hy, 0.02 * abs(sin(PI * count * 1.4)) * on);
  } else if (m.legs === 'roll') {
    b.add(C.hx, 0.05 * sin(PI * count * 0.6) * on);
    b.add(C.hr, 0.06 * sin(PI * count * 0.6) * on);
    b.add(C.cr, -0.1 * sin(PI * count * 0.6 - 0.4) * on);
  } else if (m.legs === 'bob') b.add(C.hy, -0.03 * sin(PI * count) ** 2 * on);
  jump(b, d, count, on);
  other(b, d, much, count, both);
}
/** A smooth line through moments, for one arm and the trunk behind it: seconds, hips ahead and pitch, chest pitch and yaw, then the wrist: out, up from the neck, ahead. */
function sling(b: Posing, { t, lead, seated }: Doing, line: readonly (readonly number[])[]): void {
  const k = side(lead), { size, f } = b, at = (n: number) => beat(line, t, n), end = line[line.length - 1][0];
  const on = 1 - step(end - 0.3, end, t);
  if (!seated) { b.add(C.hz, at(1) * size * on); b.add(C.hy, -0.03 * size * on); }
  b.add(C.hp, at(2) * on); b.add(C.cp, at(3) * on); b.add(C.cw, -k * at(4) * 0.7 * on); b.add(C.hw, -k * at(4) * (seated ? 0.05 : 0.3) * on);
  b.hand(lead, k * at(5) * size, f.neck + at(6) * size, at(7) * size, on);
  b.elbow(lead, 1.1, on);
  // The other arm goes against it.
  b.hand(1 - lead, -k * (0.3 - 0.12 * at(4)) * size, f.neck - (0.34 + 0.15 * at(4)) * size, (0.2 - 0.3 * at(4)) * size, seated ? 0 : on * 0.8);
}
const THROW = [
  [0, 0, 0, 0, -0.2, 0.26, -0.2, 0.05], [0.09, -0.08, -0.12, -0.18, -0.85, 0.34, 0.2, -0.2], [0.16, 0.03, 0.02, 0.02, -0.1, 0.24, 0.24, 0.2],
  [0.21, 0.1, 0.14, 0.16, 0.5, 0.08, 0, 0.46], [0.33, 0.11, 0.2, 0.26, 0.68, -0.12, -0.42, 0.34], [0.6, 0.05, 0.08, 0.12, 0.3, 0.02, -0.5, 0.22], [0.85, 0, 0, 0, 0, 0.24, -0.56, 0.06],
];
const PUNCH = [
  [0, -0.02, 0, 0, -0.35, 0.24, -0.26, 0.08], [0.07, 0.06, 0.08, 0.06, 0.3, 0.1, -0.12, 0.42], [0.11, 0.08, 0.1, 0.08, 0.5, 0.03, -0.1, 0.52],
  [0.17, 0.07, 0.1, 0.08, 0.45, 0.04, -0.11, 0.49], [0.3, 0.02, 0.04, 0.03, 0.1, 0.18, -0.24, 0.24], [0.5, 0, 0, 0, 0, 0.22, -0.4, 0.12],
];

/** One count of the dance: up to the stars, down to the other hip, eight times, then the arms roll round each other for four. */
function dance(b: Posing, d: Doing): void {
  const { t, manner: m } = d, { limbs, arm: L, f, size } = b;
  const count = t / COUNT / m.counts, n = floor(count), u = count - n;
  const lively = m.counts === 1, begun = step(0, 0.5, t);
  // Hits the pose before the middle of the count, a little past it and back.
  const hit = step(0, m.counts > 1 ? 0.7 : 0.45, u) + 0.09 * sin(PI * clamp((u - 0.3) / 0.6)) ** 2;
  const rolls = (c: number) => (c % 12 >= 8 ? 1 : 0), sideOf = (c: number) => (floor(c / 12) % 2 ? 1 - d.lead : d.lead);
  const pose = (c: number): number[] => {
    const k = side(sideOf(c)), z = c % 2 ? 1 : -1;
    if (rolls(c)) return [0.05 * z, -0.09 - 0.03 * ((c % 12) - 8 < 2 ? 1 : 0), 0.08 * z, -0.1 * z, 0.16 * z, 0.16, 0.12 * z, 0.12, 0];
    return c % 2 ? [0.075 * k, -0.1, 0.14 * k, 0.12 * k, -0.42 * k, 0.24, -0.4 * k, 0.32, 0.1 * k] : [-0.075 * k, -0.045, -0.14 * k, -0.22 * k, 0.16 * k, -0.1, 0.42 * k, -0.24, -0.14 * k];
  };
  const [was, now] = [n ? pose(n - 1) : pose(0).map(() => 0), pose(n)];
  const [hx, hy, hr, cr, cw, cp, nw, np, nr] = now.map((v, i) => lerp(was[i], v, hit) * (i === 1 ? 1 : m.big));
  // A hop into the first pose, wherever the feet stood.
  const hop = 0.12 * (1 - step(0.14, 0.36, t)) * begun, bob = 0.022 * sin(PI * u) ** 2 + (m.legs === 'bob' ? 0.045 * sin(2 * PI * u) ** 2 : 0);
  b.to(C.hx, hx * size * (lively ? 1.15 : 1)); b.to(C.hy, b.tall + (hy * (lively ? 0.65 : 1) - bob) * size * begun + 0.4 * hop); b.to(C.hp, 0.04); b.to(C.hr, hr); b.to(C.hw, 0.35 * cw);
  b.to(C.cr, cr * (lively ? 1.16 : 1)); b.to(C.cw, cw); b.to(C.cp, cp + 0.05 + m.stoop);
  b.to(C.nw, nw); b.to(C.np, np + (m.legs === 'bob' ? 0.16 * sin(2 * PI * u) : 0)); b.to(C.nr, nr);
  const rolling = lerp(n ? rolls(n - 1) : 0, rolls(n), step(0, 0.45, u));
  for (const s of [0, 1]) {
    const k = side(s);
    // One foot after the other goes out to the side. From then on they stay there, and only the free heel comes up.
    const out = step(0.09 + 0.2 * s, 0.27 + 0.2 * s, t), lifted = step(0.2 * s, 0.3 + 0.2 * s, t);
    const march = max(rolling, m.legs === 'run' ? 1.5 * begun : 0) * ((n + s) % 2 ? sin(PI * min(1, u / 0.7)) : 0);
    b.foot(s, k * (limbs.ankle.x * 1.05 + (m.legs === 'roll' ? 0.12 : 0.075 * m.big) * size * out), limbs.ankle.y + 0.1 * sqrt(max(0, sin(PI * lifted))) + 0.07 * march + hop, 0, 0.42 * clamp(-hx * k * 13) * max(0, 1 - march) * begun + 0.3 * march);
    b.to(C.turn + s, k * 0.2);
    const place = (c: number) => (sideOf(c) !== s ? [0.1, -0.78, 0.04] : c % 2 ? (lively ? [-0.48, -0.5, 0.53] : [-0.62, -0.72, 0.4]) : [0.5, 0.92 * m.high, 0.16]);
    const [from, to] = [n ? place(n - 1) : [0.1, -0.9, 0.1], place(n)], points = !rolls(n) && sideOf(n) === s;
    // In front of the body on its way across, never through it.
    const round = 0.3 * sin(PI * step(0, 0.45, u)) * (points ? 1 : 0), spin = count * 3 * PI + s * PI;
    const roll = [-(limbs.shoulder.x - 0.05) / L, -0.32 + 0.2 * sin(spin), 0.62 + 0.16 * cos(spin)];
    const [x, y, z] = to.map((v, i) => lerp(lerp(from[i], v, hit) + (i === 2 ? round : 0), roll[i], rolling));
    b.arms(s, x, y, z);
    b.elbow(s, lerp(points ? 0.9 : 2, 1.6, rolling));
    if (points && t > 0.12) {
      const low = n % 2 ? hit : 1 - hit;
      b.say(s, [lerp(0.5, -0.75, low), lerp(1, -1, low), 0.35 + 0.5 * sin(PI * clamp(low))], [0.2, 0.3, -1], 1, 1 - rolling);
      b.finger(s, 'one', 1 - rolling);
    } else b.grip(s, lerp(0.2, 0.9, rolling));
  }
  if (rolling < 1) other(b, { ...d, lead: sideOf(n) }, begun * (1 - rolling), count);
  jump(b, d, count, begun);

}

export const ACTS = {
  wave: { lasts: 2.4, face: 'smile', says: [[0.3, 0.62, 1]], pose(b, d) {
    // A dip, then up on the toes with the whole arm over the head: three wide swings and a last small one.
    const { t, manner: m, lead: s } = d, k = side(s), on = 1 - step(2.05, 2.4, t);
    const dip = swell(t, 0, 0.12, 0.14, 0.26), up = snap(t - 0.13);
    const swing = sin(max(0, t - 0.34) * 7.4 * m.quick) * min(1, max(0, t - 0.26) * 5) * (1 - 0.65 * step(1.5, 2.2, t)) * m.big;
    const wave = (s: number, z: number) => { b.arms(s, 0.46 + 0.28 * z, lerp(0.1, 0.82 * m.high, up) - 0.09 * abs(z), 0.24, on); b.elbow(s, 1.5, on); b.say(s, [0.1 + 0.65 * z, 1, 0.05], [0, 0.05, -1], 0.05, on); };
    settle(b, k, on);
    b.add(C.hy, (0.03 * up - 0.06 * dip) * on); b.add(C.cr, -k * (0.05 * up + 0.07 * swing) * on);
    b.add(C.nr, k * (0.16 - 0.07 * swing) * on); b.add(C.np, -0.08 * on);
    wave(s, swing);
    carry(b, d, on, (s) => wave(s, -swing));
  } },
  point: { lasts: 2.8, face: 'stern', says: [[0.28, 0.5, 0.9], [1.42, 1.6, 0.6]], pose(b, d) {
    const { t, lead: s, tilt } = d, k = side(s), way = clamp(d.way, -1.1, 1.1), { arm: L, limbs: { shoulder } } = b, on = 1 - step(2.45, 2.8, t);
    // Out fast, held, and once more: there!
    const out = (snap(t - 0.2) - 0.24 * swell(t, 1, 1.16, 1.26, 1.42)) * on;
    // And a look back at the others: did you see?
    const back = swell(t, 1.5, 1.66, 1.99, 2.15), flat = cos(tilt);
    b.add(C.hw, way * 0.25 * on - k * 0.12 * out); b.add(C.cw, way * 0.3 * on - k * 0.34 * out);
    b.add(C.hz, 0.1 * out); b.add(C.hy, -0.035 * out); b.add(C.hp, 0.12 * out); b.add(C.cp, 0.14 * tilt * on);
    b.to(C.nw, way * 0.95 + k * 0.95 * back, on); b.to(C.np, lerp(tilt * 0.7 + 0.05, 0, back), on);
    b.arms(1 - s, 0.24, -0.8, -0.34, on);
    const [x, y, z] = [sin(way) * flat, -sin(tilt), cos(way) * flat];
    b.reach(s, k * shoulder.x * 0.62 + x * L * 0.98 * out, shoulder.y + 0.02 + y * L * 0.98 * out - 0.1 * (1 - out), 0.07 + z * L * 1.02 * out, on * step(0, 0.15, t));
    b.lay(s, on * step(0.05, 0.2, t), Math.asin(-y), -k * way, 0.3);
    b.finger(s, 'one', on * step(0.05, 0.2, t));
  } },
  come: { lasts: 2.5, face: 'calling', says: [[0.45, 0.65, 1], [1.08, 1.28, 0.7], [1.7, 1.9, 0.7]], pose(b, d) {
    // The whole arm goes round: out in front, over the head and down at the side. This way, all of you!
    const { t, manner: m, lead: s } = d, k = side(s), e = 0.14, v = clamp((t - 0.08) / 2.2);
    const even = (v < e ? (v * v) / (2 * e) : v > 1 - e ? 1 - e - (1 - v) ** 2 / (2 * e) : v - e / 2) / (1 - e);
    const a = -PI / 2 + 2 * PI * m.rounds * even, [up, fore] = [sin(a), cos(a)], on = step(0, 0.2, t) * (1 - step(2.2, 2.45, t));
    const round = (s: number) => { b.arms(s, 0.4 + (m.free === 'both' ? 0.25 : 0) + 0.2 * ((1 - fore) / 2) ** 2, 0.06 + 0.9 * (up > 0 ? m.high : 1) * up, 0.22 + 0.49 * fore + 0.2 * fore * fore, on); b.elbow(s, 1.2, on); b.say(s, [0.12, up, fore], [0, -fore, up], 0.1, on); };
    b.add(C.hz, 0.045 * fore * on); b.add(C.hy, (0.03 * up - 0.03) * on); b.add(C.hp, 0.09 * fore * on); b.add(C.cp, 0.12 * fore * on);
    b.add(C.cw, -k * 0.2 * fore * on); b.add(C.cr, -k * 0.13 * up * on); b.add(C.np, -(0.08 + 0.14 * up) * on); b.add(C.nr, k * 0.1 * up * on);
    b.arms(1 - s, 0.3, -0.8, -0.3 * fore, on * 0.8);
    round(s);
    carry(b, d, on, round);
  } },
  hush: { lasts: 2.7, face: 'shh', pose(b, d) {
    // Down a little, a finger on the lips, and held quite still: a head that turns makes it a no.
    const { t, lead: s, manner: m, mouth } = d, k = side(s), on = step(0, 0.2, t) * (1 - step(2.35, 2.7, t)), lean = swell(t, 0.7, 1.2, 1.7, 2.2);
    b.add(C.hy, -0.1 * b.size * on); b.add(C.hp, (0.16 + 0.07 * lean) * on); b.add(C.cp, (0.16 + 0.07 * lean + 0.5 * m.stoop) * on);
    b.to(C.nw, 0, on); b.to(C.np, -0.02, on); b.add(C.nr, k * 0.05 * on);
    lips(b, s, mouth, on);
    b.elbow(s, 1.1, on);
    b.lay(s, on, -1.5, 0.05, 1.45);
    b.finger(s, 'one', on);
    // The free arm pats the air: down, quiet.
    b.arms(1 - s, 0.62, -0.4 - 0.12 * sin(t * 6.5), 0.5, on);
    b.say(1 - s, [0.25, 0.12 - 0.18 * sin(t * 6.5), 1], [0, 1, 0], 0, on);
  } },
  thumb: { lasts: 2.2, face: 'joy', says: [[0.7, 0.85, 0.5], [1.2, 1.4, 0.6]], pose(b, d) {
    const { t, lead: s } = d, k = side(s), on = 1 - step(1.9, 2.2, t), out = snap(t - 0.1), nod = swell(t, 0.5, 0.68, 0.74, 0.92) + swell(t, 1, 1.18, 1.24, 1.42);
    const up = (s: number) => { b.arms(s, lerp(0.1, 0.66, out), 0.12 * out + 0.12 * nod - 0.3 * (1 - out), lerp(0.4, 0.62, out), on); b.elbow(s, 1, on); b.say(s, [-0.25, 0.08, 1], [1, 0.08, 0.2], 1, on * step(0.04, 0.18, t)); b.finger(s, 'up', on * step(0.04, 0.18, t)); };
    b.add(C.cw, -k * 0.2 * out * on); b.add(C.hz, 0.05 * out * on); b.add(C.hp, 0.05 * on); b.add(C.cp, -0.08 * out * on);
    b.add(C.np, (0.32 * nod - 0.08) * on); b.add(C.nr, k * 0.12 * on);
    settle(b, k, 0.8 * on);
    up(s);
    carry(b, d, on * (1 - step(1.7, 2, t)), up);
  } },
  cheer: { lasts: 2.6, face: 'joy', says: [[0.15, 0.9, 1], [1.1, 1.7, 0.8]], pose(b, { t, seated, own }) {
    // Both arms up. On their feet they leave the ground for it.
    const k = swell(t, 0, 0.2, 1.9, 2.5), { size, f } = b, bounce = sin((t * PI) / 0.42), hop = swell(t, 0.1, 0.25, 1.6, 1.9);
    const high = seated ? 0.012 * abs(bounce) * hop : max(0, abs(bounce) - 0.25) * 0.13 * hop - (1 - step(0, 0.3, abs(bounce))) * 0.035 * hop;
    b.add(C.hy, high * size); b.add(C.cp, -0.16 * k); b.add(C.np, -0.3 * k); b.add(C.hr, 0.03 * k * sin(t * 7)); b.add(C.cr, 0.05 * k * sin(t * 7 + 0.6));
    for (const s of [0, 1]) {
      if (!seated) lift(b, s, max(0, high) * size * 0.92, max(0, high) * 5);
      const wave = 0.03 * sin(t * 12 + s * 1.7 + own * 5) * k;
      b.arms(s, 0.3 + wave * 2, 0.86 + 0.06 * abs(bounce), 0.1, k);
      b.say(s, [0.3, 1, 0], [0, 0.1, -1], 1, k); b.elbow(s, 1.1, k);
    }

  } },
  clap: { lasts: 2.4, face: 'smile', pose(b, { t }) {
    const k = swell(t, 0, 0.25, 2, 2.4), open = abs(sin(t * 10.5)), { f, size } = b;
    b.add(C.cp, -0.03 * k); b.add(C.np, (-0.05 + 0.03 * open) * k);
    for (const s of [0, 1]) {
      b.hand(s, side(s) * (0.03 + 0.13 * open) * size, f.neck - (0.21 - (s ? 0.02 : 0)) * size, 0.36 * size, k);
      b.say(s, [-0.12 - 0.1 * open, s ? 0.75 : 0.5, 0.85], [1, 0.1, 0.15], 0.06, k); b.elbow(s, 1.1, k);
    }
  } },
  laugh: { lasts: 2.6, face: 'laugh', pose(b, { t, lead }) {
    // Back first, then folded over with a hand on the belly.
    const k = swell(t, 0, 0.25, 2.1, 2.6), over = step(0.5, 0.9, t) * k, shake = sin(t * 24) * k, { size, tall, f } = b;
    b.add(C.hp, 0.12 * over); b.add(C.cp, (-0.16 + 0.42 * over) * k + 0.022 * shake); b.add(C.np, (-0.25 + 0.35 * over) * k + 0.03 * shake); b.add(C.hy, -0.03 * size * over + 0.006 * shake);
    b.hand(lead, side(lead) * 0.06 * size, tall + 0.22 * size, 0.24 * size, k); b.say(lead, [-1, 0.05, 0.2], [0.1, 0.1, 1], 0.2, k); b.elbow(lead, 1.6, k);
    b.reach(1 - lead, side(1 - lead) * 0.2 * size, f.knee[1] + 0.17 * size, 0.2 * size, over);
    b.elbow(1 - lead, 1, over);
  } },
  shrug: { lasts: 1.5, face: 'doubt', pose(b, { t, lead }) {
    const k = swell(t, 0.05, 0.3, 0.9, 1.4), { shoulder } = b.limbs;
    b.add(C.nr, side(lead) * 0.16 * k); b.add(C.np, -0.05 * k); b.add(C.cp, -0.05 * k); b.add(C.hy, 0.008 * k);
    for (const s of [0, 1]) { b.arms(s, 0.32, -0.42, 0.44, k); b.say(s, [0.75, 0.2, 0.6], [0, -1, 0.15], 0.08, k); b.elbow(s, 0.5, k); }

  } },
  nod: { lasts: 1.2, pose(b, { t }) { b.add(C.np, 0.3 * swell(t, 0, 0.18, 0.22, 0.45) + 0.24 * swell(t, 0.45, 0.63, 0.7, 1)); } },
  no: { lasts: 1.4, face: 'stern', pose(b, { t }) { const k = swell(t, 0, 0.15, 1, 1.35); b.add(C.nw, 0.45 * sin(t * 11) * k); b.add(C.np, 0.06 * k); b.add(C.cw, -0.05 * sin(t * 11 - 0.6) * k); } },
  bow: { lasts: 2.4, pose(b, { t, lead }) {
    // The free hand sweeps out from the heart.
    const bow = step(0.5, 1.1, t) * (1 - step(1.6, 2.3, t)), heart = step(0, 0.4, t) * (1 - step(0.55, 1.1, t)), { size, f } = b;
    b.add(C.hp, 0.62 * bow - 0.05 * heart); b.add(C.cp, 0.36 * bow - 0.08 * heart); b.add(C.hz, -0.11 * size * bow); b.add(C.hy, -0.03 * size * bow); b.add(C.np, 0.75 * bow - 0.1 * heart);
    b.hand(lead, side(lead) * 0.02, f.neck - 0.2 * size, 0.27 * size, heart); b.say(lead, [-1, 0.25, 0.1], [0.1, 0.1, 1], 0.1, heart);
    b.arms(lead, 0.75, -0.35, 0.1, bow); b.say(lead, [1, -0.1, 0.15], [0, 1, 0.2], 0.05, bow);
    b.arms(1 - lead, 0.3, -0.75, -0.35, bow); b.elbow(lead, 1.1, max(heart, bow));
  } },
  sulk: { lasts: 2.6, face: 'sad', pose(b, { t, seated, lead }) {
    // First the ceiling, then a hand over the eyes.
    const { size, f, tall } = b, up = swell(t, 0, 0.22, 0.42, 0.62), k = swell(t, 0.42, 0.75, 2.05, 2.6);
    b.add(C.np, -0.42 * up + 0.42 * k); b.add(C.cp, -0.08 * up + 0.17 * k); b.add(C.hp, 0.03 * k); b.add(C.hy, seated ? 0 : -0.02 * size * k);
    b.add(C.nw, 0.16 * swell(t, 0.8, 0.95, 1.8, 2.1) * sin(t * 6.3));
    b.hand(lead, side(lead) * 0.075 * size, f.neck + 0.05 * size, 0.27 * size, k); b.lay(lead, k, -1.15, 0.85, 0.35); b.grip(lead, 0.2, k); b.elbow(lead, 0.5, k);
    b.hand(1 - lead, side(1 - lead) * 0.21 * size, tall + 0.1 * size, 0.07 * size, seated ? 0 : k); b.elbow(1 - lead, 1.6, k);
  } },
  shiver: { lasts: 3.4, whole: true, face: 'cold', pose(b, { t, seated }) {
    // Fists under the chin, hopping from one foot to the other, and at the end it is shaken off like a wet dog does.
    const { f, arm: L, size } = b, long = 3.4, hops = 6, on = step(0, 0.35, t) * (1 - step(long - 0.3, long, t)), hop = (t / long) * hops * 2 * PI;
    const shed = swell(t, 2.3, 2.5, 3, 3.2), cold = on * (1 - 0.6 * shed), sway = sin(hop), flap = sin((t - 2.3) * 21) * shed;
    const shake = sin(t * 19) * (0.55 + 0.45 * max(0, sin(t * 5.2))) * cold;
    b.add(C.hx, -0.05 * sway * on + 0.004 * shake); b.add(C.hy, (-0.12 * cold + 0.035 * abs(sway) * on) * size); b.add(C.hr, -0.07 * sway * on); b.add(C.hp, 0.2 * cold);
    b.add(C.cp, 0.32 * cold); b.add(C.cr, 0.1 * sway * cold); b.add(C.cw, 0.3 * flap + 0.02 * shake);
    b.to(C.nw, -0.42 * sin((t - 2.3) * 21 - 0.9) * shed + 0.02 * shake, on); b.to(C.np, 0.06, cold); b.add(C.nr, 0.14 * flap - 0.05 * sway * cold);
    for (const s of [0, 1]) {
      const phase = hop - s * PI, up = seated ? 0 : max(0, sin(phase)) * step(0, 0.12, t) * (1 - step(long - 0.05, long, t));
      lift(b, s, 0.13 * up, 0.55 * up);
      if (!seated) b.add(C.turn + s, -side(s) * 0.42 * step(0, PI, phase) * (1 - step(0, PI, phase - (hops - 1) * 2 * PI)));
      b.hand(s, side(s) * lerp(0.062, 0.2, shed), f.neck + (-0.02 - 0.1 * shed) * size - side(s) * 0.02 * sin(t * 15) * cold, L * (0.56 - 0.04 * shed), on);
      b.elbow(s, 0.35, on); b.grip(s, 1, on);
    }
  } },
  dance: { lasts: 0, whole: true, face: 'joy', pose: dance },
  /** On the ground, legs stretched out, leaning back on the hands; now and then the palms go out to the warmth. */
  sit: { lasts: 0, whole: true, face: 'cosy', pose(b, { t, now, own }) {
    const { limbs, arm: L, size, tall, w } = b, leg = limbs.thigh + limbs.shin, down = step(0.05, 0.6, t), back = -leg * 0.42;
    const warm = step(0.45, 0.75, sin((t - 1.9) * 0.8)) * step(1.6, 2.2, t), up = step(0.6, 0.8, sin(now * 0.45 + own * 9)), breath = sin(now * 1.9 + own * 9);
    b.to(C.hy, 0.125 * size + tall - limbs.hip.y + 0.035 + 0.12 * (1 - down)); b.to(C.hz, back);
    b.to(C.hp, lerp(-0.3, -0.12, warm) + 0.35 * (1 - down)); b.to(C.hw, 0.05); b.to(C.hr, 0);
    b.to(C.cp, 0.42 + 0.02 * breath + 0.12 * (1 - down)); b.to(C.cr, 0.04 * sin(now * 0.5 + own * 9)); b.to(C.cw, 0);
    b.add(C.np, lerp(0.2, -0.05, up) + 0.015 * breath);
    for (const s of [0, 1]) {
      // Heels on the ground, toes that cannot keep still, one leg a little shorter than the other. Lifted out in front of them, not pushed along the ground.
      b.foot(s, side(s) * (limbs.ankle.x + 0.03), lerp(limbs.ankle.y, 0.095 * size, down) + 0.14 * (1 - step(0.4, 0.85, t)), back + leg * lerp(0.6, s ? 0.97 : 0.9, down), -1.05 * down + 0.13 * sin(now * 2.6 + s * 1.9) * step(-0.1, 0.5, sin(now * 0.7 + own * 9 + s)) * down);
      b.to(C.turn + s, side(s) * 0.15);
      b.elbow(s, 0.8);
      // Hands flat on the ground beside and behind the hips, or palms to the fire.
      const rub = sin(now * 2.3 + s * 0.7) * 0.02;
      b.reach(s, side(s) * lerp(limbs.shoulder.x + 0.16, 0.13 + rub * 0.5, warm), lerp(0.075, w[C.hy] + 0.3 + rub, warm), back + lerp(-0.12, L * 0.95, warm));
      b.lay(s, down, lerp(0.1, -1.1, warm), lerp(-0.6, 0.1, warm), 0);
      b.grip(s, 0.1);
    }
  } },
  push: { lasts: 0.62, face: 'stern', pose(b, { t }) {
    // Both palms, and the weight behind them. It has landed when others see it, so there is no swing back.
    const k = step(0, 0.06, t) * (1 - step(0.2, 0.6, t)), { size, limbs } = b;
    b.add(C.hz, 0.11 * size * k); b.add(C.hy, -0.045 * size * k); b.add(C.hp, 0.2 * k); b.add(C.cp, 0.14 * k); b.to(C.np, 0.05, k);
    for (const s of [0, 1]) { b.hand(s, side(s) * 0.15 * size, limbs.shoulder.y + 0.06 * size, 0.47 * size, k); b.lay(s, k, -1.25, 0.12); b.grip(s, 0.05, k); b.elbow(s, 0.9, k); }
  } },
  punch: { lasts: 0.5, face: 'stern', pose(b, d) { sling(b, d, PUNCH); const k = 1 - step(0.3, 0.5, d.t); b.lay(d.lead, k, 0, 0.1, 0.2); b.grip(d.lead, 1, k); } },
  throw: { lasts: 0.85, pose(b, d) { sling(b, d, THROW); b.grip(d.lead, 0.8 - 0.75 * step(0.14, 0.2, d.t), 1 - step(0.6, 0.85, d.t)); } },
  /** Something hit them. */
  hit: { lasts: 0.5, face: 'pain', pose(b, { t }) { const k = swell(t, 0, 0.05, 0.1, 0.5); b.add(C.cp, -0.24 * k); b.add(C.np, -0.3 * k); b.add(C.hz, -0.05 * b.size * k); } },
} satisfies Record<string, Act>;
export type ActName = keyof typeof ACTS;
export const ACT_NAMES = Object.keys(ACTS) as ActName[];
export const actOf = (name: ActName): Act => ACTS[name];

/** A hand under the mouth, its first finger across the lips, wherever the head has gone. */
function lips(b: Posing, s: number, mouth: { y: number; z: number }, k: number): void {
  if (!b.phase) return;
  const { w, f, limbs, size } = b;
  // The neck, from the hips up; small angles only, so sums will do.
  const lean = w[C.hp] + w[C.cp], up = f.neck - limbs.chest, low = limbs.chest - limbs.hips;
  const [y, z] = [w[C.hy] + low * cos(w[C.hp]) + up * cos(lean), w[C.hz] + low * sin(w[C.hp]) + up * sin(lean)], p = w[C.np];
  const [my, mz] = [mouth.y - 0.16 * size, mouth.z + 0.045];
  b.reach(s, w[C.hx] + side(s) * 0.045 * size, y + my * cos(p) - mz * sin(p), z + my * sin(p) + mz * cos(p), k);
}
