/** Knocked over, lying there, and getting up again. */
import type { Posing } from './posing.ts';
import { C, clamp, lerp, step, swell } from './row.ts';

const { exp, max, min, PI, sin } = Math;

/** Seconds until the back is on the floor, and seconds it takes to stand up again. */
export const FALL = 0.42;
export const RISE = 0.95;

/** `t` seconds after the blow. `back`: they fell on their back, or else on their face. */
export function falling(b: Posing, t: number, now: number, back: boolean, own: number): void {
  const { limbs, size, tall } = b, u = clamp(t / FALL), drop = u * u;
  // The seat lands first, then the shoulders, then the head and the heels.
  const chest = step(0.45, 1.15, t / FALL), late = step(0.7, 1.35, t / FALL);
  const thud = max(0, sin((t - FALL) * 15)) * exp(-(t - FALL) * 9) * (t > FALL ? 0.05 : 0);
  const wind = sin(now * 3) * 0.03 * step(FALL, 0.8, t), k = back ? 1 : -1, lie = 0.165 * size;
  b.to(C.hy, lerp(tall, lie + thud, drop));
  b.to(C.hz, lerp(0, back ? -0.3 : 0.02, step(0, 1, u)) * size);
  b.to(C.hp, -k * lerp(0, PI / 2 - 0.05, lerp(u, drop, 0.6)));
  b.to(C.cp, back ? 0.62 * sin(PI * min(1, chest * 0.9 + 0.1 * u)) * (1 - late * 0.85) + wind + 0.06 : -0.3 * swell(t / FALL, 0.2, 0.7, 1, 1.4) - 0.06 + wind);
  b.to(C.hr, 0.1 * (own - 0.5) * u);
  // From upright: it comes down last.
  b.to(C.np, lerp((back ? 0.35 : -0.3) * step(0, 0.5, u), back ? -1.42 : 1.1, late));
  b.to(C.nr, 0.12 * late * (own > 0.5 ? 1 : -1)); b.to(C.nw, 0);
  for (const s of [0, 1]) {
    const side = s ? -1 : 1, kick = swell(t / FALL, 0.15, 0.7, 0.95, 1.5);
    if (back) b.foot(s, side * 0.17 * size, lerp(limbs.ankle.y, 0.085 * size, late) + (s ? 0.42 : 0.3) * size * kick, (lerp(0.02, 0.25, step(0.2, 1, u)) + 0.22 * kick) * size, -0.35 * u - 0.25 * kick);
    else b.foot(s, side * 0.15 * size, lerp(limbs.ankle.y, 0.14 * size, u) + (s ? 0.22 : 0.12) * size * kick, -0.5 * size * step(0.1, 1, u), lerp(0.2, 1.35, u));
    // Arms go up for balance, stay behind, and slap the floor.
    if (back) {
      b.hand(s, side * (limbs.shoulder.x + 0.3 * size), limbs.shoulder.y - lerp(0.02, 0.24, late) * size, lerp(0.34, -0.065, late) * size);
      b.lay(s, late * 0.8, -1.5);
    } else {
      b.reach(s, side * (limbs.shoulder.x + 0.1 * size), lerp(tall + 0.25, 0.05 * size, step(0, 0.95, u)), lerp(0.4, 0.62, u) * size);
      b.lay(s, step(0.6, 1, u), 0, 0.2);
    }
    b.grip(s, 0.1 + 0.15 * late); b.elbow(s, lerp(0.9, 1.2, swell(t / FALL, 0, 0.35, 0.9, 1.35)));
  }
}

/** `t` from 0, lying, to 1, on their feet. */
export function rising(b: Posing, t: number, back: boolean): void {
  const { f, limbs, size, tall } = b, lie = 0.165 * size, up = step(back ? 0.5 : 0.18, 1, t), over = step(0.36, 0.68, t);
  b.to(C.hr, 0.1 * sin(up * PI));
  if (back) {
    b.to(C.hy, lerp(lie, tall - 0.02, up)); b.to(C.hz, lerp(-0.3 * size, 0, over));
    b.to(C.hp, lerp(lerp(-PI / 2 + 0.05, 0, step(0.02, 0.46, t)), lerp(0.7, 0.04, step(0.68, 1, t)), step(0.4, 0.66, t)));
    const elbow = swell(t, 0, 0.2, 0.38, 0.58);
    b.to(C.cp, lerp(0.06, 0.4, step(0, 0.25, t)) * (1 - 0.8 * step(0.7, 1, t)) + 0.1 * elbow); b.to(C.cw, 0.5 * elbow); b.to(C.cr, -0.28 * elbow);
    b.to(C.np, lerp(lerp(-1.2, 0.1, step(0, 0.28, t)), 0.36 * (1 - step(0.75, 1, t)), over));
  } else {
    b.to(C.hy, lerp(lie, tall - 0.02, up)); b.to(C.hz, lerp(0.02, 0, up) * size);
    b.to(C.hp, lerp(lerp(PI / 2 - 0.05, 0.95, step(0, 0.4, t)), 0.04, step(0.45, 1, t)));
    b.to(C.cp, lerp(-0.1, 0.3, step(0, 0.5, t)) * (1 - 0.8 * step(0.7, 1, t))); b.to(C.np, lerp(0.9, 0.1, step(0, 0.8, t)));
  }
  for (const s of [0, 1]) {
    const side = s ? -1 : 1, under = step(s ? 0.34 : 0.04, s ? 0.94 : 0.6, t), { ankle } = limbs, last = s ? 0.35 * (1 - step(0.85, 1, t)) : 0;
    if (back) {
      b.foot(s, side * (ankle.x + 0.03 * (1 - under)), ankle.y + 0.05 * sin(under * PI) * size, lerp(0.22, s ? -0.06 : 0.07, under) * size, lerp(-0.2, last, under));
      // Off the floor, to the knees, and off them again.
      const push = 1 - (s ? step(0.58, 0.84, t) : step(0.42, 0.62, t)), knee = 1 - step(0.78, 1, t);
      b.reach(s, side * lerp(lerp(limbs.shoulder.x + 0.13, 0.19, knee), limbs.shoulder.x + 0.15, push) * size, lerp(lerp(tall - 0.04, f.knee[1] + 0.17 * size, knee), 0.06 * size, push), lerp(lerp(0.06, 0.2, knee), lerp(-0.36, -0.24, step(0.1, 0.5, t)), push) * size);
      b.lay(s, push, -0.15, -0.6);
    } else {
      b.foot(s, side * (ankle.x + 0.04 * (1 - under)), ankle.y + 0.06 * sin(under * PI) * size, lerp(-0.48, s ? -0.06 : 0.07, under) * size, lerp(1.35, last, under));
      const on = 1 - step(s ? 0.55 : 0.42, s ? 0.9 : 0.78, t);
      b.reach(s, side * (limbs.shoulder.x + 0.08) * size, lerp(tall - 0.02, 0.05 * size, on), lerp(0.12, 0.4, on) * size);
      b.lay(s, on, 0, 0.15);
    }
    b.grip(s, 0.18); b.elbow(s, 0.8);
  }
}
