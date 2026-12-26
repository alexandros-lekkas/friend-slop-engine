/** The bones of a person, and which points follow them. Of a pair the first is on the +x side, the person's left. */
import { limb, mix, ramp, type V } from './clay.ts';
import type { Body } from './body.ts';
import type { Part } from './wardrobe.ts';

export const HIPS = 0, CHEST = 1, HEAD = 2, ARM = 3, FORE = 5, THIGH = 7, SHIN = 9, FOOT = 11, SKIRT = 13, TAIL = 14;
/** Halfway between two bones, so that a joint bends round instead of folding flat. */
export const ELBOW = 15, KNEE = 17, SHOULDER = 19, GROIN = 21;
/** Of a hand: all of it, three fingers and their ends, the first finger and its end, the thumb. */
export const HAND = 23, GRIP = 25, TIPS = 27, POINT = 29, POINT_TIP = 31, THUMB = 33;
export const BONES = 35;

const { abs, max, hypot } = Math;

/** Where each bone turns, in rest. */
export function pivots(body: Body): V[] {
  const { f, b, up, axes } = body;
  const p: V[] = Array.from({ length: BONES }, () => [0, 0, 0] as V);
  const pair = (bone: number, [x, y, z]: V) => { p[bone] = [x, y, z]; p[bone + 1] = [-x, y, z]; };
  p[HIPS] = [0, up(0.08), 0];
  p[CHEST] = [0, up(0.26), 0];
  p[HEAD] = [0, f.neck, 0];
  p[SKIRT] = [0, up(0.16), 0];
  p[TAIL] = [0, f.head - 0.1 * b.head[1], -0.9 * b.head[2]];
  for (const [bone, at] of [[ARM, f.shoulder], [SHOULDER, f.shoulder], [FORE, f.elbow], [ELBOW, f.elbow], [THIGH, f.hip], [GROIN, f.hip], [SHIN, f.knee], [KNEE, f.knee], [FOOT, f.ankle]] as const) pair(bone, at);
  const [ax, ay, az] = axes;
  const at = (x: number, y: number, z: number): V => [0, 1, 2].map((k) => f.hand[k] + (ax[k] * x + ay[k] * y + az[k] * z) * b.fist) as unknown as V;
  pair(HAND, at(0, 0, -0.06));
  pair(GRIP, at(0, 0.004, 0.032));
  pair(TIPS, at(0, 0.0, 0.082));
  pair(POINT, at(0.055, 0.004, 0.032));
  pair(POINT_TIP, at(0.055, 0.0, 0.082));
  pair(THUMB, at(0.036, -0.018, -0.04));
  return p;
}

const INDEX = /* @__PURE__ */ limb([0.055, 0.01, 0.0], [0.05, -0.01, 0.17], 0);
const THUMBS = /* @__PURE__ */ limb([0.036, -0.018, -0.045], [0.071, -0.06, 0.056], 0);

/** Says for a point of a part how much it follows each bone. Four at most, and they add up to 1. */
export function follower(body: Body): (part: Part, x: number, y: number, z: number, out: Float32Array) => void {
  const { f, b, up } = body;
  const trunk = body.trunk(0), arm = body.arm(0);
  const [sh, el, ha, hip, kn, an] = [f.shoulder, f.elbow, f.hand, f.hip, f.knee, f.ankle];
  /** How far a point is past a joint, along the mean of the two bones that meet there. */
  const past = (at: V, from: V, to: V) => {
    const [a, c] = [hypot(at[0] - from[0], at[1] - from[1]), hypot(to[0] - at[0], to[1] - at[1])];
    const w = [(at[0] - from[0]) / a + (to[0] - at[0]) / c, (at[1] - from[1]) / a + (to[1] - at[1]) / c];
    const l = hypot(w[0], w[1]);
    return (x: number, y: number) => ((x - at[0]) * w[0] + (y - at[1]) * w[1]) / l;
  };
  const elbow = past(el, sh, ha), knee = past(kn, hip, an);
  const wrist: V = [mix(el[0], ha[0], 0.8), mix(el[1], ha[1], 0.8), 0];
  const atWrist = past(wrist, el, ha);
  const [bendA, bendK] = [b.arm[2] * 1.15, b.leg[1] * 1.15];
  const w = new Float64Array(BONES);
  /** Hands `much` on from one bone to the next, by way of the one between them. */
  const joint = (from: number, half: number, to: number, share: number, much: number) => {
    if (much < 0.5) { w[from] += share * (1 - 2 * much); w[half] += share * 2 * much; } else { w[half] += share * (2 - 2 * much); w[to] += share * (2 * much - 1); }
  };
  const armOf = (s: number, share: number, x: number, y: number, z: number) => {
    const e = ramp(-bendA, bendA, elbow(x, y));
    if (e < 1) joint(ARM + s, ELBOW + s, FORE + s, share, e);
    else {
      const h = ramp(-0.035 * b.fist, 0.03 * b.fist, atWrist(x, y));
      w[FORE + s] += share * (1 - h);
      if (h <= 0) return;
      const [a, c, d] = body.palm(x, y, z);
      const thumb = d < 0.1 ? ramp(-0.006, 0.014, INDEX(a, c, d) - THUMBS(a, c, d)) * ramp(0.02, 0.045, a - 0.35 * c) * ramp(-0.05, -0.01, d) : 0;
      const [grip, tip] = [ramp(0.012, 0.05, d) * (1 - thumb), ramp(0.064, 0.1, d)];
      const first = ramp(0.033, 0.043, a);
      const on = share * h;
      w[THUMB + s] += on * thumb;
      w[HAND + s] += on * (1 - thumb - grip);
      w[GRIP + s] += on * grip * (1 - first) * (1 - tip);
      w[TIPS + s] += on * grip * (1 - first) * tip;
      w[POINT + s] += on * grip * first * (1 - tip);
      w[POINT_TIP + s] += on * grip * first * tip;
    }
  };
  const legOf = (s: number, share: number, x: number, y: number) => {
    const k = ramp(-bendK, bendK, knee(x, y));
    const foot = ramp(an[1] + 0.06 * b.foot, an[1] - 0.005, y);
    if (foot > 0) { w[SHIN + s] += share * (1 - foot); w[FOOT + s] += share * foot; } else joint(THIGH + s, KNEE + s, SHIN + s, share, k);
  };
  return (part, px, y, z, out) => {
    w.fill(0);
    const [x, s] = [abs(px), px < 0 ? 1 : 0];
    const on = part.on;
    if (on === 'head') w[HEAD] = 1;
    else if (on === 'hips') w[HIPS] = 1;
    else if (on === 'chest') w[CHEST] = 1;
    else if (on === 'feet') {
      const up1 = ramp(an[1] + 0.02 * b.foot, an[1] + 0.1 * b.foot, y);
      w[FOOT + s] = 1 - up1;
      w[SHIN + s] = up1;
    } else if (on === 'tail') {
      // What hangs lower than the ears and behind them swings.
      const t = ramp(f.head + 0.1 * b.head[1], f.neck - 0.04, y) * ramp(0.1 * b.head[2], -0.5 * b.head[2], z);
      w[HEAD] = 1 - t;
      w[TAIL] = t;
    } else if (on === 'skirt') {
      const t = ramp(up(0.2), up(-0.18), y);
      const l = ramp(-0.13, 0.13, px);
      w[HIPS] = 1 - t;
      w[SKIRT] = t * 0.45;
      w[THIGH] = t * 0.55 * l;
      w[THIGH + 1] = t * 0.55 * (1 - l);
    } else {
      let a = 0;
      if (on === 'arms') a = 1;
      else if (on !== 'legs' && y < sh[1] + 0.2) {
        const [dt, da] = part.split ? [part.split[0](px, y, z), part.split[1](px, y, z)] : [trunk(px, y, z), arm(x, y, z)];
        // Cloth without a sleeve only gives a little when the arm goes up. Below the armpit body and arm are two things.
        const loose = part.layer && !part.split, two = loose ? 1 : 1 - 0.98 * ramp(body.pit, body.pit - 0.05, y);
        a = loose ? 0.4 * ramp(-0.05, 0.09, dt - da) : ramp(-0.012 * two, 0.052 * two, dt - da);
        // A hand is nobody's belly, however near.
        if (!loose && !part.split && x > el[0] - 0.02 && y < el[1] + 0.05) a = max(a, ramp(0.0, 0.02, dt - da));
        if (!part.layer && y < el[1] && body.fist(x, y, z) < 0.006) a = 1;
      }
      if (a > 0) {
        if (y < el[1] + 0.07 || a >= 1) armOf(s, a, x, y, z);
        else joint(CHEST, SHOULDER + s, ARM + s, 1, a);
      }
      const rest = y < el[1] + 0.07 || a >= 1 || on === 'arms' ? 1 - a : a > 0 ? 0 : 1;
      if (rest > 0) {
        // Trousers go with the leg; a coat that hangs over it only half as much.
        const [top, low] = [hip[1] + 0.055, hip[1] - 0.1];
        const coat = !!part.split || part.wrap === 'top';
        const leg = on === 'legs' ? 1 : ramp(top, low, y - 0.2 * (x - hip[0])) * (coat ? 0.55 : 1);
        if (leg > 0 && coat) {
          const side = ramp(-0.1, 0.1, px);
          w[HIPS] += rest * (1 - leg);
          w[THIGH] += rest * leg * side;
          w[THIGH + 1] += rest * leg * (1 - side);
        } else if (leg > 0) {
          const side = on === 'legs' ? 1 : ramp(-0.03, 0.03, x);
          for (const [q, m] of [[s, side], [1 - s, 1 - side]]) if (m > 0) {
            if (y < hip[1] - 0.14) legOf(q, rest * leg * m, x, y);
            else { w[GROIN + q] += rest * m * (leg < 0.5 ? 2 * leg : 2 - 2 * leg); w[THIGH + q] += rest * m * max(0, 2 * leg - 1); w[HIPS] += rest * m * max(0, 1 - 2 * leg); }
          }
          if (y < hip[1] - 0.14) w[HIPS] += rest * (1 - leg);
        } else {
          const chest = ramp(up(0.1), up(0.5), y), head = part.layer ? 0 : ramp(f.neck - 0.025, f.neck + 0.07, y);
          w[HIPS] += rest * (1 - chest);
          w[CHEST] += rest * chest * (1 - head);
          w[HEAD] += rest * head;
        }
      }
    }
    // The four that count.
    out.fill(0);
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      let best = -1;
      for (let i = 0; i < BONES; i++) if (w[i] > 0.004 && (best < 0 || w[i] > w[best])) best = i;
      if (best < 0) break;
      out[k] = best;
      out[4 + k] = w[best];
      sum += w[best];
      w[best] = 0;
    }
    if (sum <= 0) { out[0] = CHEST; out[4] = sum = 1; }
    for (let k = 4; k < 8; k++) out[k] /= sum;
  };
}
