/** Eight builds, measured on people that were sculpted by hand, and everything between them. From numbers to a body to lay clothes on. */
import type { Name } from './names.ts';
import { apart, once, ramp, egg, facing, hand, limb, loft, melt, mirror, mix, muscle, tube, type Rows, type Shape, type V } from './clay.ts';

/**
 * Metres. `wide` and `deep`: half the trunk at six heights from the seat to the armpits. `arm`: thickness at the shoulder, upper
 * arm, elbow, forearm, wrist. `leg`: thigh, knee, calf, ankle. `head`: half width, height and depth, then of the jaw, then how
 * far the middle is above the neck and the jaw below that. `eyes`: apart, up, wide, tall, as shares of the head.
 */
export interface Build {
  hip: number; trunk: number; neck: number;
  wide: number[]; deep: number[]; fore: number[];
  shoulder: number[]; elbow: number[]; hand: number[]; arm: number[]; fist: number;
  legs: number[]; leg: number[]; foot: number; turn: number;
  head: number[]; eyes: number[]; ear: number;
  /** 0 or 1: a chest and an upper arm that show; chubby fingers; a nose. */
  brawn: number; fat: number; nose: number;
}
export const BUILDS = {
  regular: {
    hip: 0.62, trunk: 0.59, neck: 0.08, wide: [0.195, 0.199, 0.193, 0.185, 0.179, 0.173], deep: [0.137, 0.144, 0.138, 0.132, 0.128, 0.116], fore: [0, 0.004, 0.004, 0.004, 0.004, 0],
    shoulder: [0.2, 0.12], elbow: [0.29, 0.33], hand: [0.35, 0.56], arm: [0.078, 0.071, 0.067, 0.06, 0.047], fist: 0.86,
    legs: [0.115, 0.14, 0.145], leg: [0.091, 0.08, 0.074, 0.063], foot: 1.1, turn: 0.36,
    head: [0.172, 0.19, 0.17, 0.15, 0.135, 0.15, 0.22, 0.08], eyes: [0.384, -0.05, 0.134, 0.215], ear: 1, brawn: 0, fat: 0.3, nose: 0,
  },
  strong: {
    hip: 0.6, trunk: 0.73, neck: 0.122, wide: [0.195, 0.193, 0.193, 0.222, 0.25, 0.25], deep: [0.137, 0.133, 0.13, 0.147, 0.165, 0.14], fore: [0, 0, 0.002, 0.006, 0.01, 0.006],
    shoulder: [0.305, 0.19], elbow: [0.372, 0.44], hand: [0.44, 0.73], arm: [0.128, 0.11, 0.089, 0.095, 0.054], fist: 1.06,
    legs: [0.115, 0.134, 0.14], leg: [0.093, 0.084, 0.09, 0.057], foot: 1.1, turn: 0.29,
    head: [0.125, 0.17, 0.138, 0.121, 0.118, 0.131, 0.152, 0.075], eyes: [0.39, 0.16, 0.156, 0.228], ear: 0.82, brawn: 1, fat: 0.2, nose: 0,
  },
  slight: {
    hip: 0.54, trunk: 0.625, neck: 0.072, wide: [0.196, 0.209, 0.203, 0.186, 0.176, 0.172], deep: [0.144, 0.158, 0.152, 0.137, 0.126, 0.114], fore: [0, 0.006, 0.006, 0.004, 0, 0],
    shoulder: [0.18, 0.105], elbow: [0.284, 0.32], hand: [0.362, 0.565], arm: [0.06, 0.061, 0.057, 0.05, 0.04], fist: 0.78,
    legs: [0.11, 0.125, 0.13], leg: [0.073, 0.065, 0.06, 0.053], foot: 0.98, turn: 0.33,
    head: [0.151, 0.175, 0.15, 0.135, 0.12, 0.134, 0.195, 0.06], eyes: [0.424, 0.034, 0.146, 0.209], ear: 0.92, brawn: 0, fat: 0.1, nose: 0,
  },
  broad: {
    hip: 0.49, trunk: 0.59, neck: 0.09, wide: [0.235, 0.247, 0.241, 0.232, 0.219, 0.2], deep: [0.165, 0.185, 0.181, 0.172, 0.158, 0.144], fore: [0, 0.006, 0.006, 0.004, 0, 0],
    shoulder: [0.25, 0.095], elbow: [0.338, 0.28], hand: [0.408, 0.525], arm: [0.09, 0.088, 0.089, 0.085, 0.064], fist: 0.98,
    legs: [0.13, 0.143, 0.152], leg: [0.105, 0.097, 0.085, 0.074], foot: 1.2, turn: 0.29,
    head: [0.222, 0.24, 0.212, 0.213, 0.188, 0.205, 0.295, 0.11], eyes: [0.486, -0.196, 0.142, 0.216], ear: 1.38, brawn: 0, fat: 0.7, nose: 1,
  },
  tall: {
    hip: 0.62, trunk: 0.66, neck: 0.075, wide: [0.21, 0.222, 0.214, 0.2, 0.198, 0.19], deep: [0.147, 0.158, 0.154, 0.145, 0.13, 0.116], fore: [0, 0.004, 0.006, 0.004, 0, 0],
    shoulder: [0.215, 0.145], elbow: [0.306, 0.39], hand: [0.356, 0.65], arm: [0.06, 0.061, 0.057, 0.05, 0.045], fist: 0.92,
    legs: [0.113, 0.12, 0.125], leg: [0.085, 0.072, 0.063, 0.053], foot: 1.02, turn: 0.22,
    head: [0.15, 0.178, 0.152, 0.139, 0.114, 0.142, 0.198, 0.068], eyes: [0.367, 0.045, 0.137, 0.194], ear: 0.95, brawn: 0, fat: 0.1, nose: 0,
  },
  small: {
    hip: 0.47, trunk: 0.52, neck: 0.064, wide: [0.176, 0.172, 0.166, 0.161, 0.156, 0.139], deep: [0.148, 0.143, 0.138, 0.133, 0.122, 0.104], fore: [0, 0, 0.004, 0.004, 0, 0],
    shoulder: [0.158, 0.075], elbow: [0.228, 0.27], hand: [0.296, 0.48], arm: [0.057, 0.06, 0.057, 0.05, 0.042], fist: 0.82,
    legs: [0.096, 0.1, 0.106], leg: [0.086, 0.075, 0.068, 0.058], foot: 1.03, turn: 0.18,
    head: [0.19, 0.205, 0.186, 0.17, 0.132, 0.17, 0.215, 0.075], eyes: [0.384, -0.14, 0.129, 0.193], ear: 1, brawn: 0, fat: 0.5, nose: 0.7,
  },
  stout: {
    hip: 0.39, trunk: 0.48, neck: 0.098, wide: [0.206, 0.213, 0.216, 0.216, 0.205, 0.188], deep: [0.18, 0.187, 0.19, 0.183, 0.166, 0.146], fore: [0, 0, 0.004, 0.004, 0, 0],
    shoulder: [0.223, 0.098], elbow: [0.326, 0.249], hand: [0.374, 0.423], arm: [0.08, 0.088, 0.09, 0.083, 0.072], fist: 1.14,
    legs: [0.122, 0.152, 0.18], leg: [0.112, 0.097, 0.084, 0.074], foot: 1.22, turn: 0.26,
    head: [0.262, 0.262, 0.252, 0.248, 0.194, 0.236, 0.288, 0.092], eyes: [0.392, -0.122, 0.152, 0.23], ear: 1.3, brawn: 0, fat: 1, nose: 0.7,
  },
  big: {
    hip: 0.42, trunk: 0.62, neck: 0.115, wide: [0.25, 0.262, 0.266, 0.264, 0.25, 0.232], deep: [0.222, 0.236, 0.24, 0.228, 0.205, 0.18], fore: [0, 0.006, 0.01, 0.008, 0.002, 0],
    shoulder: [0.28, 0.115], elbow: [0.41, 0.31], hand: [0.482, 0.52], arm: [0.1, 0.108, 0.106, 0.098, 0.08], fist: 1.3,
    legs: [0.145, 0.176, 0.2], leg: [0.128, 0.11, 0.098, 0.086], foot: 1.28, turn: 0.28,
    head: [0.272, 0.268, 0.258, 0.262, 0.2, 0.242, 0.288, 0.094], eyes: [0.376, -0.04, 0.15, 0.218], ear: 1.36, brawn: 0, fat: 1, nose: 1.2,
  },
} satisfies Record<Name<'build'>, Build>;


const between = (a: Build, b: Build, t: number): Build => {
  const out = {} as Record<string, number | number[]>;
  for (const k of Object.keys(a) as (keyof Build)[]) {
    const [p, q] = [a[k], b[k]];
    out[k] = Array.isArray(p) ? p.map((v, i) => mix(v, (q as number[])[i], t)) : mix(p, q as number, t);
  }
  return out as unknown as Build;
};
export const buildOf = (name: Name<'build'> | readonly [Name<'build'>, Name<'build'>, number]): Build => (typeof name === 'string' ? BUILDS[name] : between(BUILDS[name[0]], BUILDS[name[1]], name[2]));

/** Where the joints are: of the +x side, in rest, standing on the ground. */
export interface Frame { hip: V; knee: V; ankle: V; shoulder: V; elbow: V; hand: V; waist: number; neck: number; head: number }

export interface Body {
  b: Build;
  f: Frame;
  /** The head without ears. */
  skull: Shape;
  /** Neck, trunk and arms; legs and head are apart. */
  flesh: Shape; legs: Shape; ears: Shape;
  /** The trunk alone, thicker by so many metres, with straight sides if it hangs: 0 to 1. `low` is how far down a coat goes on. */
  trunk(by: number, hang?: number, p?: number, low?: number): Shape;
  /** An arm of the +x side with cloth `by` thick round it. */
  arm(by: number, end?: number, flare?: number): Shape;
  /** How high the armpits are. */
  pit: number;
  /** The +x hand alone. */
  fist: Shape;
  /** A point near the +x hand as that hand has it: across towards the thumb, up out of its back, along the fingers. */
  palm(x: number, y: number, z: number): V;
  /** Past this it is no longer sleeve: 1 is the elbow and 2 the wrist. */
  past(at: number): (x: number, y: number) => number;
  leg(by: number, wide?: number): Shape;
  /** Those three ways. */
  axes: readonly [V, V, V];
  /** Height on the trunk: 0 the hip, 1 the neck. */
  up(t: number): number;
}
const LEVELS = [0.05, 0.18, 0.32, 0.5, 0.66, 0.81];

export function bodyOf(b: Build): Body {
  const neck = b.hip + b.trunk;
  const up = (t: number) => b.hip + b.trunk * t;
  const f: Frame = {
    hip: [b.legs[0], b.hip, 0], knee: [b.legs[1], b.hip * 0.54 + 0.02, 0.006], ankle: [b.legs[2], 0.075 * b.foot + 0.03, -0.006],
    shoulder: [b.shoulder[0], neck - b.shoulder[1], 0], elbow: [b.elbow[0], neck - b.elbow[1], 0.004], hand: [b.hand[0], neck - b.hand[1], 0.034],
    waist: up(0.18), neck, head: neck + b.head[6],
  };
  const [w, h, d, jw, jh, jd, , drop] = b.head;
  const skull = melt(0.055, egg([0, f.head, 0], [w, h, d]), egg([0, f.head - drop, 0.012], [jw, jh, jd]),
    ...(b.nose > 0.3 ? [egg([0, f.head - drop * 0.86 + 0.01, d * 0.985], [0.13 * w * b.nose, 0.1 * w * b.nose, 0.12 * w])] : []));
  const s = b.ear;
  const ears = mirror((x, y, z) => {
    const [px, py, pz] = [(x - w * 1.065) / s, (y - f.head + h * 0.22) / s, (z + 0.006) / s];
    return s * Math.max(melt(0.02, EAR[0], EAR[1])(px, py, pz), -EAR[2](px, py, pz));
  });
  const slices = (by: number, hang: number): number[][] => {
    const rows = LEVELS.map((t, i) => [up(t), b.wide[i] + by, b.deep[i] + by, 0, b.fore[i]]);
    // Cloth that hangs goes straight down from the widest place above.
    if (hang) for (let i = rows.length - 2; i >= 0; i--) for (const k of [1, 2]) rows[i][k] = Math.max(rows[i][k], mix(rows[i][k], rows[i + 1][k] + 0.003, hang));
    return rows;
  };
  const trunk = (by: number, hang = 0, p = 2.2, low = 0): Shape => {
    const [last, deep] = [b.wide[5], b.deep[5]];
    const rows = slices(by, hang);
    const [, w0, d0] = rows[0];
    return loft([...(low ? [[up(low - 0.08), w0 + 0.02, d0 + 0.02], [up(low * 0.5), w0 + 0.012, d0 + 0.012]] : [[up(-0.12), b.wide[0] * 0.8 + by, b.deep[0] * 0.84 + by]]), ...rows,
      [up(0.905), mix(b.neck, last, 0.76) + by, mix(b.neck, deep, 0.62) + by], [up(0.975), mix(b.neck, last, 0.24) + by, mix(b.neck, deep, 0.2) + by], [up(1.05), b.neck + by, b.neck + by], [up(1.2), b.neck * 0.98 + by, b.neck * 0.98 + by]], p, 0.02);
  };
  const [sh, el, ha] = [f.shoulder, f.elbow, f.hand];
  const wrist: V = [mix(el[0], ha[0], 0.8), mix(el[1], ha[1], 0.8), 0.024];
  const armRows = (by: number, end = 2, flare = 1): Rows => {
    const at = (t: number): V => (t < 1 ? [mix(sh[0], el[0], t), mix(sh[1], el[1], t), mix(sh[2], el[2], t)] : [mix(el[0], wrist[0], t - 1), mix(el[1], wrist[1], t - 1), mix(el[2], wrist[2], t - 1)]);
    const r = (t: number) => { const i = Math.min(3, t * 2) | 0; return mix(b.arm[i], b.arm[i + 1], t * 2 - i); };
    const rows: number[][] = [[sh[0] - 0.06, sh[1] + 0.028, 0, b.arm[0] * 0.9 + by]];
    for (let t = 0; t < end; t += 0.5) rows.push([...at(t), r(t) + by * mix(1, flare, t / end)]);
    if (end - (rows.length - 2) * 0.5 < 0.2 && rows.length > 3) rows.pop();
    rows.push([...at(end), r(Math.min(2, end)) + by * flare]);
    return rows;
  };
  const arm = (by: number, end = 2, flare = 1) => muscle(armRows(by, end, flare));
  const past = (t: number) => {
    const [a, c] = t < 1 ? [sh, el] : [el, wrist];
    const k = t < 1 ? t : t - 1;
    const at: V = [mix(a[0], c[0], k), mix(a[1], c[1], k), 0];
    const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
    const [dx, dy] = [(c[0] - a[0]) / l, (c[1] - a[1]) / l];
    return (x: number, y: number) => (Math.abs(x) - at[0]) * dx + (y - at[1]) * dy;
  };
  // The hand goes on where the forearm ends; its back looks out and a little ahead.
  const l = Math.hypot(ha[0] - el[0], ha[1] - el[1], ha[2] - el[2]);
  const z: V = [(ha[0] - el[0]) / l, (ha[1] - el[1]) / l, (ha[2] - el[2]) / l];
  const k = 0.97 * z[0] + 0.24 * z[2];
  const y0 = [0.97 - z[0] * k, -z[1] * k, 0.24 - z[2] * k];
  const n = Math.hypot(...y0);
  const y: V = [y0[0] / n, y0[1] / n, y0[2] / n];
  const x: V = [y[1] * z[2] - y[2] * z[1], y[2] * z[0] - y[0] * z[2], y[0] * z[1] - y[1] * z[0]];
  const open = hand(b.fat);
  const palm = facing((a, c, e) => open(-a, c, e), ha, x, y, z, b.fist);
  const chest: Shape[] = b.brawn > 0.3 ? [mirror(egg([0.11, up(0.67), 0.092], [0.12, 0.08, 0.055 + 0.025 * b.brawn])), mirror(limb([0.06, up(0.96), -0.01], [0.25, up(0.8), 0], 0.076, 0.085))] : [];
  const leg = (by: number, wide = 0): Shape => mirror(loft([
    [f.ankle[1] - 0.05, b.leg[3] + by + wide, b.leg[3] * 1.05 + by + wide, f.ankle[0], -0.012], [f.ankle[1] + 0.03, b.leg[3] + by + wide * 0.9, b.leg[3] * 1.05 + by + wide * 0.9, f.ankle[0], -0.012],
    [mix(f.ankle[1], f.knee[1], 0.62), b.leg[2] + by + wide * 0.4, b.leg[2] * 1.06 + by + wide * 0.4, mix(f.ankle[0], f.knee[0], 0.5), -0.009], [f.knee[1], b.leg[1] + by, b.leg[1] * 1.04 + by, f.knee[0], 0.0],
    [mix(f.knee[1], f.hip[1], 0.55), mix(b.leg[1], b.leg[0], 0.7) + by, mix(b.leg[1], b.leg[0], 0.75) * 1.06 + by, mix(f.knee[0], f.hip[0], 0.6), 0.002], [f.hip[1] + 0.02, b.leg[0] + by, b.leg[0] * 1.06 + by, f.hip[0]],
  ], 2, 0.02));
  const palmAt = (px: number, py: number, pz: number): V => {
    const [dx, dy, dz] = [(px - ha[0]) / b.fist, (py - ha[1]) / b.fist, (pz - ha[2]) / b.fist];
    return [-(dx * x[0] + dy * x[1] + dz * x[2]), dx * y[0] + dy * y[1] + dz * y[2], dx * z[0] + dy * z[1] + dz * z[2]];
  };
  const pit = sh[1] - b.arm[0] * 1.1 - 0.02;
  return { b, f, skull, ears, trunk, arm, past, leg, up, palm: palmAt, fist: palm, axes: [[-x[0], -x[1], -x[2]], y, z], legs: leg(0), pit, flesh: apart(melt(0.045, trunk(0), ...chest, mirror(melt(0.03, arm(0), palm))), once(trunk(0)), mirror(melt(0.03, arm(0), palm)), pit) };
}
const EAR = [egg([0, 0, 0], [0.026, 0.047, 0.034]), egg([-0.022, -0.004, 0.004], [0.024, 0.034, 0.024]), egg([0.022, 0.002, 0.018], [0.013, 0.027, 0.017])];

/** The chest and yoke somebody's cloth lies on: the trunk with the shoulders melted in. */
export const yoke = (body: Body, by: number, hang = 0, out = 1, low = 0): Shape => {
  const { f, b } = body;
  const [sx, sy] = f.shoulder;
  const ball = mirror(tube([[sx - 0.06, sy + 0.028, 0, b.arm[0] * 0.9], [sx, sy, 0, b.arm[0]]]));
  const base = b.brawn > 0.3 ? melt(0.045, body.trunk(0, hang, 2.3, low), mirror(egg([0.115, body.up(0.68), 0.094], [0.128, 0.1, 0.06 + 0.026 * b.brawn])), mirror(limb([0.06, body.up(0.96), -0.01], [0.25, body.up(0.8), 0], 0.076, 0.085))) : body.trunk(0, hang, 2.3, low);
  // Below the armholes the arms are left out.
  const whole = melt(0.045, base, (x, y, z) => ball(x, y, z) + Math.max(0, sy - y) * 0.8);
  const [bulge, flat] = [body.up(0.16), body.up(0.36)];
  // Room over a waistband, or it would show through.
  return (x, y, z) => Math.max(whole(x, y, z) - by - 0.013 * ramp(flat, bulge, y), Math.abs(x) - sx * out - 3 * Math.max(0, sy - 0.06 - y));
};
export { ramp };
