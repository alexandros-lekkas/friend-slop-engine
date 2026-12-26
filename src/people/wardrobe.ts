/** Everything somebody can wear, cut to measure for whoever wears it. Each piece is a few shapes; prints.ts paints the cloth. */
import { apart, boxed, both, brick, cord, covered, cut, drape, drum, egg, folds, front, garment, grow, join, limb, loft, melt, mirror, mix, once, orb, over, patch, plate, put, ramp, rand, ring, sheet, soft, tube, type Rows, type Shape, type V } from './clay.ts';
import { yoke, type Body } from './body.ts';
import type { Region } from './prints.ts';

const { abs, atan2, cos, hypot, max, min, sin, sqrt, PI } = Math;

export type Stuff = 'skin' | 'cloth' | 'leather' | 'metal' | 'glow' | 'hair' | 'gloss';
export interface Part {
  shape: Shape;
  color: string;
  stuff?: Stuff;
  /** What it moves with. Left out, it follows whatever body is under it. */
  on?: 'head' | 'chest' | 'hips' | 'legs' | 'arms' | 'feet' | 'skirt' | 'tail';
  /** Size of its cells against the usual, for small things. */
  fine?: number;
  /** Which part of the painting it shows. Without one it is plain. */
  wrap?: Region;
  /** Cloth with sleeves: its trunk and its arms, so that no belly follows an arm. */
  split?: readonly [trunk: Shape, arm: Shape];
  /** 0 skin, then what lies over it: a cover hides whatever has a lower number. */
  layer?: number;
  /** So thin that far away it would be eaten first: it stays finer than the rest. */
  thin?: boolean;
  belt?: boolean;
}
export interface Cover { shape: Shape; layer: number }
export interface Worn {
  parts: Part[]; covers?: Cover[];
  /** The surface of a top, for straps to lie on. */
  cloth?: Shape;
  /** A top that is open or tucked in, so that a belt shows. */
  belt?: boolean;
}
/** Colours of one piece: the cloth, and its trim. */
export interface Dye { color: string; trim: string; print?: string }
/** `cloth` is the surface things hang on: what is worn on the upper body. */
export type Make = (who: Body, dye: Dye, cloth: Shape) => Worn;

export const shade = (color: string, by: number): string => {
  const n = parseInt(color.slice(1), 16);
  const to = by < 0 ? 0 : 255;
  return `#${[16, 8, 0].map((s) => Math.round(mix((n >> s) & 255, to, abs(by))).toString(16).padStart(2, '0')).join('')}`;
};
const not = (a: Shape): Shape => (x, y, z) => -a(x, y, z);

// --- On the upper body ---------------------------------------------------------------------------------------------

interface Cut {
  /** Cloth over the skin, how straight it hangs, and where it ends on the trunk (0 the hip, 1 the neck). */
  by?: number; hang?: number; hem?: number;
  /** Where a sleeve ends (1 the elbow, 2 the wrist), how loose it is, how much wider at its end. None for a vest. */
  sleeve?: number; loose?: number; flare?: number;
  neck?: 'crew' | 'scoop' | 'open' | 'high';
  drape?: number;
  /** Open down the front. */
  open?: boolean;
  layer?: number;
}
interface Top { body: Shape; sleeves?: Shape; tube?: Shape; ends: Shape[]; neck: Shape; pits?: Shape; hem: number; cloth: Shape; covers: Cover[]; past?: (x: number, y: number) => number; split?: Part['split'] }

/** What tops have in common. */
function topOf(who: Body, { by = 0.014, hang = 0.7, hem = 0.02, sleeve = 0, loose = 0.016, flare = 1.5, neck = 'crew', drape: deep = 0.004, open = false, layer = 2 }: Cut): Top {
  const { f, b, up } = who;
  const [sx, sy] = f.shoulder;
  const at = up(hem);
  const r = b.neck, n = f.neck;
  const hole = {
    crew: egg([0, n + 0.035, 0.018], [r + 0.034, 0.095, r + 0.05]),
    high: egg([0, n + 0.085, 0.012], [r + 0.02, 0.09, r + 0.03]),
    scoop: join(egg([0, n + 0.09, 0.11], [r + 0.036, 0.2, 0.2]), egg([0, n + 0.055, -0.035], [r + 0.044, 0.1, 0.15])),
    open: join(egg([0, n + 0.03, 0.02], [r + 0.02, 0.085, r + 0.036]), (x: number, y: number, z: number) => max((abs(x) - (y - up(0.76)) * 0.46) * 0.9, 0.02 - z)),
  }[neck];
  const low = up(0.12), high = up(0.6);
  const [wx, dz] = [b.wide[2], b.deep[2]];
  // Cloth is pulled at the waist and under the arms, and never the same on both sides.
  const creased = (a: Shape) => folds(a, ([
    [[-wx, up(0.2), dz * 0.6], [0, up(0.13), dz + 0.02], 0.022, 0.011], [[wx, up(0.3), dz * 0.55], [0.04, up(0.2), dz + 0.02], 0.022, 0.011], [[-wx, up(0.42), dz * 0.5], [-0.08, up(0.35), dz], 0.022, 0.007],
    [[-wx, up(0.28), -dz * 0.7], [0.1, up(0.2), -dz - 0.02], 0.028, 0.008], [[wx, up(0.58), 0.06], [wx * 0.55, up(0.5), dz], 0.026, 0.005], [[-wx, up(0.6), 0.06], [-wx * 0.55, up(0.52), dz], 0.026, 0.005],
  ] as [V, V, number, number][]));
  // A vest leaves the shoulder bare.
  const inner = 0.83 * sx;
  const rx = 0.32 * sx + 0.012;
  const arms = mirror(egg([inner + rx, sy + 0.015, 0], [rx, 0.105 + 0.85 * b.arm[0], 0.35]));
  const chest = once(yoke(who, by, hang, sleeve ? 1 : 0.92, hem < -0.1 ? hem : 0));
  let whole = chest, sleeves: Shape | undefined, pipe: Shape | undefined, past: Top['past'];
  const covers: Cover[] = [];
  if (sleeve) {
    past = who.past(sleeve);
    const p = past;
    const wide = loose + 0.004;
    pipe = who.arm(wide, min(2, sleeve + 0.25), flare);
    if (sleeve > 1.2) pipe = drape(pipe, 0.0045, -9, 9);
    pipe = once(pipe);
    const end: Shape = (x, y) => p(x, y);
    sleeves = mirror(garment(pipe, [end]));
    covers.push({ layer, shape: mirror(covered(pipe, [end], 0.006)) });
    const c = chest, s = sleeves;
    whole = apart(melt(0.045, c, s), c, mirror(pipe), who.pit);
  }
  let cloth = once(creased(drape(once(whole), deep, low, high)));
  // Nothing is left of it above the collar: that would come out through the chin of whoever looks down.
  const ends: Shape[] = [over(at), not(hole), (_x, y) => y - n - 0.05];
  if (!sleeve) ends.push(not(arms));
  if (open) ends.push((x, y, z) => (z < 0 ? -0.2 : gapOf(who)(y) - abs(x)));
  covers.push({ layer, shape: covered(chest, ends) });
  if (sleeve) cloth = once(cut(cloth, hole, 0.007));
  return { body: garment(cloth, ends), sleeves, tube: pipe, ends, neck: hole, pits: sleeve ? undefined : arms, hem: at, cloth, covers, past, split: pipe && [chest, mirror(pipe)] };
}
const gapOf = (who: Body) => (y: number) => 0.052 + 0.03 * ramp(who.up(0.35), who.up(-0.3), y) + 0.03 * ramp(who.up(0.5), who.up(0.85), y);
/** A round trim along a neckline. */
const rib = (t: Top, r: number): Shape => cord(t.cloth, t.neck, r, 0.001);
/** Cloth that hangs from the waist: slices of [height, half width, half depth] from low to high, in pleats that grow downwards. */
const hanging = (rows: Rows, n: number, deep: number): { shape: Shape; inside: Shape } => {
  const [low, high] = [rows[0][0], rows[rows.length - 1][0]];
  const [a, b] = [rows[0], rows[rows.length - 1]];
  const solid = loft([[low - 0.06, a[1], a[2]], ...rows, [high + 0.06, b[1], b[2]]], 2, 0.004);
  const cloth: Shape = (x, y, z) => solid(x, y, z) - deep * ramp(high - 0.03, low, y) * (0.75 * sin(atan2(z, x) * n + 0.7) + 0.25 * sin(atan2(z, x) * 4));
  return { shape: (x, y, z) => { const d = cloth(x, y, z); return d > 0.1 ? d * 0.8 : soft((abs(d) - 0.0085 - 0.003 * ramp(low + 0.018, low + 0.012, y)) * 0.8, max(low - y, y - high), 0.008); }, inside: (x, y, z) => max(solid(x, y, z) - 0.002 + (deep + 0.014) * ramp(high - 0.03, high - 0.08, y), low + 0.05 - y, y - high + 0.012) };
};
const buttons = (cloth: Shape, ys: readonly number[], x = 0, r = 0.0105): Shape => join(...ys.map((y) => egg(front(cloth, x, y, 0.004), [r, r, 0.006])));
const hemOf = (t: Top, r = 0.0075): Shape => cord(t.cloth, (_x, y) => y - t.hem - 0.005, r);
const cuffsOf = (t: Top, r = 0.0075): Shape => mirror(cord(t.tube!, (x, y) => t.past!(x, y) + 0.005, r));
/** The soft roll of cloth at a cuff or a waistband. */
const cuffRoll = (t: Top, back: number, r: number): Shape => mirror((x, y, z) => {
  const p = t.past!(x, y);
  return soft(abs(t.tube!(x, y, z) - 0.001) - r, abs(p + back) - back + 0.004, 0.012);
});

export const TOPS = {
  vest: (who, { color }) => {
    const t = topOf(who, { hem: 0.12, neck: 'scoop', by: 0.013 });
    return { parts: [{ color, shape: melt(0.004, t.body, hemOf(t, 0.006)), wrap: 'top', fine: 0.7, layer: 2 }, { color: shade(color, -0.06), shape: join(rib(t, 0.0068), cord(t.cloth, t.pits!, 0.0068, 0.001)), fine: 0.55, layer: 2 }], covers: t.covers, cloth: t.cloth };
  },
  tee: (who, { color, trim }) => {
    const t = topOf(who, { hem: 0.06, sleeve: 0.72, loose: 0.017, flare: 1.35 });
    return { parts: [{ color, shape: melt(0.004, t.body, hemOf(t, 0.006)), wrap: 'top', fine: 0.7, layer: 2, split: t.split }, { color: trim, shape: rib(t, 0.0085), fine: 0.6, layer: 2 }], covers: t.covers, cloth: t.cloth };
  },
  shirt: (who, { color, trim }) => {
    const t = topOf(who, { hem: 0.04, by: 0.02, hang: 0.9, sleeve: 0.68, loose: 0.018, flare: 1.4, neck: 'open' });
    const { f, b, up } = who;
    const n = f.neck, r = b.neck;
    const flaps = mirror(patch(t.cloth, [[0.044, n + 0.0], [r - 0.004, n + 0.014], [r + 0.024, n + 0.0], [r + 0.062, n - 0.056], [r + 0.04, n - 0.088], [r + 0.012, n - 0.072], [0.05, n - 0.104], [0.008, up(0.76) + 0.006], [0.0, up(0.76) + 0.02], [0.028, n - 0.07]], 0.013, 0.0065));
    const collar = both(sheet([[r + 0.012, n - 0.018], [r + 0.024, n + 0.004], [r + 0.036, n - 0.008], [r + 0.058, n - 0.05]], 0.0068, 0.92), (_x, _y, z) => z - 0.04);
    return {
      parts: [
        { color, shape: melt(0.004, t.body, hemOf(t), cuffsOf(t)), wrap: 'top', fine: 0.66, layer: 2, split: t.split }, { color, shape: join(flaps, collar), wrap: 'top', on: 'chest', fine: 0.55, layer: 3 },
        { color: trim, shape: buttons(t.cloth, [0.67, 0.52, 0.37, 0.22].map(up), 0.004), fine: 0.42, layer: 2 },
      ],
      covers: t.covers, cloth: t.cloth,
    };
  },
  jumper: (who, { color, trim }) => {
    const t = topOf(who, { hem: 0.03, by: 0.022, hang: 0.5, sleeve: 1.92, loose: 0.02, flare: 0.8, neck: 'crew', drape: 0.005 });
    const waist = soft2(t.cloth, t.hem + 0.022, 0.024, 0.004);
    return { parts: [{ color, shape: t.body, wrap: 'top', fine: 0.74, layer: 2, split: t.split }, { color: trim, shape: join(rib(t, 0.013), cuffRoll(t, 0.024, 0.0085), waist), fine: 0.6, layer: 2, split: t.split }], covers: t.covers, cloth: t.cloth };
  },
  hoodie: (who, { color, trim }) => {
    const { f, up } = who;
    const t = topOf(who, { hem: 0.02, by: 0.026, hang: 0.6, sleeve: 1.92, loose: 0.024, flare: 0.8, neck: 'crew', drape: 0.006 });
    const n = f.neck;
    const waist = soft2(t.cloth, t.hem + 0.022, 0.024, 0.004);
    // The hood lies down round the neck: a fat roll, deep behind and open in front.
    const hood = hoodOf(who, t.cloth, 0.05);
    const pocket = patch(t.cloth, [[-0.1, up(0.12)], [0.1, up(0.12)], [0.1, up(0.2)], [0.07, up(0.35)], [-0.07, up(0.35)], [-0.1, up(0.2)]], 0.004, 0.008);
    const string = mirror(tube([front(t.cloth, 0.04, n - 0.06, 0.012), front(t.cloth, 0.044, n - 0.1, 0.008), front(t.cloth, 0.041, n - 0.16, 0.008), front(t.cloth, 0.045, n - 0.2, 0.008)].map((p, i) => [...p, i === 3 ? 0.0085 : 0.0055])));
    return {
      parts: [
        { color, shape: t.body, wrap: 'top', fine: 0.74, layer: 2, split: t.split }, { color, shape: melt(0.004, hood), on: 'chest', fine: 0.7, layer: 3 }, { color, shape: melt(0.006, pocket), fine: 0.6, layer: 3 },
        { color: shade(color, -0.12), shape: join(cuffRoll(t, 0.026, 0.0085), waist), fine: 0.6, layer: 2, split: t.split }, { color: trim, shape: string, on: 'chest', fine: 0.42, layer: 3 },
      ],
      covers: t.covers, cloth: t.cloth,
    };
  },
  /** Open, over a plain tee. */
  jacket: (who, dye) => open(who, dye, 0.0),
  raincoat: (who, dye) => open(who, dye, -0.34, true),
  dress: (who, { color }) => {
    const { f, up, b } = who;
    const t = topOf(who, { hem: 0.12, by: 0.01, hang: 0, neck: 'scoop', drape: 0.002 });
    const [w, d, h] = [b.wide[1] + 0.012, b.deep[1] + 0.012, up(0.22)];
    const low = f.knee[1] + 0.035, tall = h - low, flare = max(0.055, tall * 0.3);
    const skirt = hanging([[low, 1, 1], [h - tall * 0.52, 0.55, 0.62], [h - tall * 0.2, 0.2, 0.25], [h + 0.012, 0, 0]].map(([y, p, q]) => [y, w + flare * p, d + flare * 1.15 * q]), 7, 0.019);
    const band = soft2(t.cloth, up(0.2), 0.016, 0.006);
    return {
      parts: [{ color, shape: t.body, wrap: 'top', fine: 0.66, layer: 2 }, { color, shape: skirt.shape, wrap: 'top', on: 'skirt', fine: 0.72, layer: 3 }, { color: shade(color, -0.18), shape: band, on: 'hips', fine: 0.6, layer: 3 }],
      covers: [...t.covers, { layer: 3, shape: skirt.inside }],
      cloth: t.cloth,
    };
  },
} satisfies Record<string, Make>;
/** A band round a body, `h` high to each side of `y`. */
const soft2 = (a: Shape, y: number, h: number, by: number): Shape => (x, yy, z) => soft(abs(a(x, yy, z) - by * 0.4) - 0.007, abs(yy - y) - h, 0.012);

/** A hood that lies down: a fat roll where a slanting plane meets the cloth, deep behind and open in front. */
const hoodOf = (who: Body, cloth: Shape, fat: number): Shape => {
  const { f, b } = who;
  const [n, r] = [f.neck, b.neck];
  const at = (x: number, z: number, up: number, thick: number): number[] => { const [, y] = topAt(cloth, x, z, n + 0.06); return [x, y + up, z, fat * thick]; };
  const roll = mirror(tube([at(0, -r - 0.055, 0, 1.12), at((r + 0.05) * 0.76, -(r + 0.05) * 0.66, 0, 1.06), at(r + 0.05, 0.0, 0.0, 0.8), at(r * 0.86 + 0.02, r * 0.7 + 0.012, -0.004, 0.62), [...front(cloth, 0.045, n - 0.075, 0.004), fat * 0.4]], 8));
  return melt(0.03, roll, egg([0, n - 0.085, front2(cloth, n - 0.085) - 0.004], [0.1 + r * 0.62, 0.1, 0.054]));
};
/** The back of something, as `front` is its front. */
const front2 = (a: Shape, y: number): number => -front((x, yy, z) => a(x, yy, -z), 0, y)[2];
/** How far out something is on the +x side at a height. */
const sideAt = (a: Shape, y: number, z = 0): number => { let x = 0.6; for (let i = 0; i < 60; i++) x -= a(x, y, z) * 0.8; return x; };
/** Where the top of something is over a point. */
const topAt = (a: Shape, x: number, z: number, from: number, out = 0): V => {
  let y = from;
  for (let i = 0; i < 40; i++) y -= max(0, a(x, y, z) - out) * 0.8;
  return [x, y, z];
};
/** A strap over the shoulder of the +x side, from behind over the cloth to so many heights in front. */
const strapOver = (who: Body, cloth: Shape, x: number, r: number, down: readonly (readonly [number, number])[], out = 0.002): number[][] => [
  ...[-0.06, -0.03, 0, 0.035].map((z) => [...topAt(cloth, x, z, who.f.neck + 0.1, out), r]), ...down.map(([at, y]) => [...front(cloth, at, y, out), r]),
];

function open(who: Body, { color, trim }: Dye, hem: number, long = false): Worn {
  const { f, b, up } = who;
  const t = topOf(who, { hem, by: 0.032, hang: 0.95, sleeve: 1.88, loose: 0.026, flare: 1.15, neck: 'high', open: true, drape: 0.0042, layer: 3 });
  const under = topOf(who, { hem: 0.17, by: 0.013, hang: 0.4, neck: 'crew' });
  // The tee under it has no sleeves to show, and its shoulders are hidden.
  const tee = garment(under.cloth, [over(under.hem), not(under.neck), (x) => abs(x) - f.shoulder[0] * 0.8]);
  const gap = gapOf(who), n = f.neck, r = b.neck;
  const edge = mirror((x, y, z) => (z < 0.03 ? 0.08 - z : soft(hypot(t.cloth(x, y, z) + 0.002, x - gap(y) - 0.002) - 0.0105, max(t.hem + 0.004 - y, y - n + 0.05), 0.01)));
  const collar = long
    ? hoodOf(who, t.cloth, 0.056)
    : melt(0.012, both(sheet([[r + 0.03, n - 0.045], [r + 0.028, n - 0.005], [r + 0.026, n + 0.03]], 0.0125, 0.98), (x, _y, z) => z - 0.05 - 0.4 * abs(x)));
  const y0 = long ? up(-0.02) : up(0.2);
  const lid = mirror(patch(t.cloth, [[gap(y0) + 0.028, y0 + 0.014], [gap(y0) + 0.1, y0 + 0.014], [gap(y0) + 0.1, y0 - 0.02], [gap(y0) + 0.028, y0 - 0.02]], 0.003, 0.0075));
  const ys = (long ? [0.7, 0.5, 0.3, 0.08] : [0.6, 0.42, 0.24]).map(up);
  const small = ys.map((y) => { const [x, yy, z] = front(t.cloth, -gap(y) - 0.026, y, 0.005); return put(cut(drum([0, 0, 0], 0.005, 0.0145, 0.0145, 0.004), mirror(drum([0.005, 0.006, 0], 0.005, 0.003, 0.003, 0.001))), [x, yy, z], [PI / 2, 0, 0.3]); });
  return {
    cloth: t.cloth, belt: true,
    parts: [
      { color: trim, shape: tee, fine: 0.8, layer: 1 }, { color: shade(trim, -0.1), shape: rib(under, 0.008), fine: 0.6, layer: 1 },
      { color, shape: melt(0.006, t.body, edge, hemOf(t, 0.009), cuffsOf(t, 0.009)), wrap: 'top', fine: 0.74, layer: 3, split: t.split }, { color, shape: collar, on: 'chest', fine: 0.66, layer: 4 }, { color, shape: lid, fine: 0.55, layer: 4 },
      { color: long ? '#4a3328' : shade(color, -0.45), stuff: 'gloss', shape: join(...small), fine: 0.42, layer: 4 },
    ],
    covers: [...t.covers, { layer: 1, shape: covered(yoke(who, 0.013, 0.4, 0.92), [over(under.hem), not(under.neck), (x) => abs(x) - f.shoulder[0] * 0.8]) }],
  };
}

// --- Legs ----------------------------------------------------------------------------------------------------------

interface Trousers { shape: Shape; legs: Shape; seat: Shape; low: number; covers: Cover[]; by: number }
/** `to` is where a leg ends: 0 the ankle, 1 the knee, 2 the hip. `wide` is how much wider it is there. */
function trousers(who: Body, to: number, by = 0.016, wide = 0, layer = 1): Trousers {
  const { f, b, up } = who;
  const [hx, hy] = f.hip;
  const low = to < 1 ? mix(f.ankle[1], f.knee[1], to) : mix(f.knee[1], hy, to - 1);
  const seat = loft([[up(-0.13), b.wide[0] * 0.72 + by, b.deep[0] * 0.8 + by], [up(-0.05), b.wide[0] * 0.95 + by, b.deep[0] * 0.98 + by], [up(0.05), b.wide[0] + by, b.deep[0] + by], [up(0.18), b.wide[1] + by * 0.7, b.deep[1] + by * 0.7, 0, b.fore[1]], [up(0.24), b.wide[1] + by * 0.55, b.deep[1] + by * 0.55, 0, b.fore[1]]], 2.3, 0.02);
  const [ka, kk] = [f.ankle, f.knee];
  const at = (y: number): [number, number, number] => (y < kk[1] ? [mix(ka[0], kk[0], (y - ka[1]) / (kk[1] - ka[1])), mix(b.leg[3], b.leg[1], ramp(ka[1], kk[1], y)), -0.006] : [mix(kk[0], hx, (y - kk[1]) / (hy - kk[1])), mix(b.leg[1], b.leg[0], (y - kk[1]) / (hy - kk[1])), 0]);
  const top = up(0.1);
  const rows = Array.from({ length: 6 }, (_, i) => {
    const t = i / 5, y = mix(low - 0.01, top, t);
    const [x, r, z] = at(min(y, hy));
    // Not into the other leg: what is wider goes outwards.
    const more = by + wide * (1 - t);
    const w = r + more * 1.05;
    return [y, w * (t > 0.9 ? 0.96 : 1), r * 1.08 + more * 1.15, max(x + wide * (1 - t) * 0.4, w * (t > 0.5 ? 0.86 : 0.98) + 0.004), z];
  });
  const legs = once(mirror(loft(rows, 2.3, 0.01)));
  const crotch = up(-0.09), d = b.deep[0] + by;
  const cloth = folds(once(melt(0.03, seat, legs)), [
    [[0, up(0.2), d], [0, crotch + 0.03, d], 0.005, -0.005], [[0, up(0.2), -d], [0, crotch + 0.03, -d], 0.005, -0.004],
    ...[-1, 1].flatMap((s): [V, V, number, number][] => [
      [[s * 0.03, crotch + 0.03, d], [s * b.wide[0] * 0.6, crotch + 0.065, d], 0.02, -0.009], [[s * 0.03, crotch + 0.005, d], [s * b.wide[0] * 0.55, crotch - 0.03, d], 0.02, -0.007],
      [[s * 0.03, crotch + 0.025, -d], [s * b.wide[0] * 0.65, crotch + 0.06, -d], 0.021, -0.01], [[s * b.wide[0] * 0.62, up(0.17), d * 0.85], [s * b.wide[0] * 0.98, up(0.06), d * 0.3], 0.005, -0.004],
      ...(to < 1 ? [[[s * (kk[0] - 0.05), kk[1] + 0.02, 0.1], [s * (kk[0] + 0.06), kk[1] - 0.012, 0.1], 0.018, -0.006], [[s * (kk[0] - 0.05), kk[1] - 0.03, -0.1], [s * (kk[0] + 0.06), kk[1] + 0.01, -0.1], 0.02, -0.008], [[s * (ka[0] - 0.06), low + 0.05, 0.08], [s * (ka[0] + 0.08), low + 0.07, 0.06], 0.014, 0.008]] as [V, V, number, number][] : []),
    ]),
  ]);
  const top2 = up(0.2);
  const ends: Shape[] = [over(low), (_x, y) => y - top2];
  return { shape: garment(cloth, ends, { thick: 0.012 }), legs, seat: melt(0.03, seat, legs), low, by, covers: [{ layer, shape: covered(melt(0.03, seat, legs), ends, 0.007) }] };
}
const turnUp = (t: Trousers, h: number, by: number): Shape => (x, y, z) => soft(abs(t.legs(x, y, z) - by * 0.5) - by, abs(y - t.low - h) - h, 0.008);
const fly = (who: Body, t: Trousers): Shape => join(egg(front(t.seat, 0, who.up(0.165), 0.003), [0.011, 0.011, 0.006]));
/** A belt lies over trousers, and hides under whatever hangs over it. */
const beltOf = (who: Body, t: Trousers, color = '#5e3d28', buckle = '#c2a05a'): Part[] => {
  const y = who.up(0.165);
  return [
    { color, stuff: 'leather', on: 'hips', fine: 0.62, layer: 1.5, belt: true, shape: soft2(t.seat, y, 0.018, 0.008) },
    { color: buckle, stuff: 'metal', on: 'hips', fine: 0.42, layer: 1.5, belt: true, shape: put(cut(brick([0, 0, 0], [0.028, 0.024, 0.008], 0.008), brick([0, 0, 0], [0.016, 0.013, 0.03], 0.004)), front(t.seat, 0, y, 0.016)) },
  ];
};

export const BOTTOMS = {
  shorts: (who, { color, trim }) => {
    const t = trousers(who, 1.38, 0.018, 0.012);
    return { parts: [{ color, shape: melt(0.004, t.shape, cord(t.legs, (_x, y) => y - t.low - 0.005, 0.0075)), wrap: 'low', fine: 0.72, layer: 1 }, { color: trim, shape: fly(who, t), fine: 0.4, layer: 1.2 }], covers: t.covers };
  },
  cargo: (who, { color, trim }) => {
    const t = trousers(who, 1.06, 0.02, 0.016);
    const { f, b } = who;
    const y = mix(f.knee[1], f.hip[1], 0.52);
    const k = b.hip / 0.6, side = t.legs;
    // How far out the leg is at its side there.
    let out = f.knee[0];
    for (let i = 0; i < 40; i++) out -= side(out, y, 0) * 0.8;
    const pocket = mirror(put(melt(0.006, brick([0, 0, 0], [0.026, 0.058, 0.058], 0.016), brick([0.005, 0.046, 0], [0.027, 0.02, 0.062], 0.011)), [out - 0.006, y, 0.002], [0, 0, 0.04], k));
    return { parts: [{ color, shape: melt(0.004, t.shape, turnUp(t, 0.016, 0.006)), wrap: 'low', fine: 0.72, layer: 1 }, { color: shade(color, -0.07), shape: pocket, on: 'legs', fine: 0.7, layer: 1.2 }, ...beltOf(who, t, trim)], covers: t.covers };
  },
  trousers: (who, { color, trim }) => {
    const t = trousers(who, 0.06, 0.017, 0.012);
    return { parts: [{ color, shape: t.shape, wrap: 'low', fine: 0.8, layer: 1 }, ...beltOf(who, t, trim)], covers: t.covers };
  },
  jeans: (who, { color, trim }) => {
    const t = trousers(who, 0.2, 0.015, 0.012);
    return { parts: [{ color, shape: t.shape, wrap: 'low', fine: 0.8, layer: 1 }, { color: shade(color, 0.42), shape: turnUp(t, 0.022, 0.006), on: 'legs', fine: 0.66, layer: 1.2 }, ...beltOf(who, t, trim)], covers: t.covers };
  },
  joggers: (who, { color, trim }) => {
    const t = trousers(who, 0.12, 0.021, 0.006);
    const cuff: Shape = (x, y, z) => soft(who.leg(0.013)(x, y, z), abs(y - t.low - 0.012) - 0.026, 0.014);
    const line = cuff;
    return { parts: [{ color, shape: t.shape, wrap: 'low', fine: 0.8, layer: 1 }, { color: trim, shape: line, on: 'legs', fine: 0.66, layer: 1.1 }], covers: t.covers };
  },
  dungarees: (who, { color, trim }) => {
    const t = trousers(who, 0.1, 0.022, 0.014);
    const { up, b, f } = who;
    // Lies over whatever is worn under it, and is held up by two straps.
    const chest = yoke(who, 0.032, 0.6);
    const w = b.wide[3] * 0.62;
    const bib = garment(chest, [over(up(-0.16)), (_x, y, z) => max((y - up(0.7)) * 1, -z * 0.7 - (y > up(0.3) ? 0 : 1)), (x, y, z) => (z > 0 ? (abs(x) - mix(b.wide[1] + 0.1, w, ramp(up(0.22), up(0.42), y))) : y - up(0.36))], { thick: 0.016 });
    const sx = min(w - 0.02, f.shoulder[0] * 0.62);
    const strap = mirror(both((x, y, z) => abs(chest(x, y, z) - 0.002) - 0.0075, (x, y, z) => max(abs(x - mix(sx, sx * 1.12, ramp(up(0.7), up(0.95), y)) + (z < 0 ? (up(1) - y) * 0.28 : 0)) - 0.019, up(z > 0 ? 0.64 : 0.32) - y), 0.006));
    const pocket = patch(chest, [[-w * 0.5, up(0.6)], [w * 0.5, up(0.6)], [w * 0.5, up(0.46)], [0, up(0.41)], [-w * 0.5, up(0.46)]], 0.003, 0.007);
    const knob = mirror(egg(front(chest, sx, up(0.665), 0.013), [0.014, 0.014, 0.007]));
    return {
      parts: [{ color, shape: t.shape, wrap: 'low', fine: 0.8, layer: 1 }, { color, shape: melt(0.006, bib, strap), fine: 0.66, layer: 2.5 }, { color: shade(color, -0.08), shape: pocket, fine: 0.55, layer: 2.6 }, { color: trim, stuff: 'metal', shape: knob, on: 'chest', fine: 0.42, layer: 2.7 }, { color: shade(color, 0.35), shape: turnUp(t, 0.02, 0.006), on: 'legs', fine: 0.66, layer: 1.2 }],
      covers: [...t.covers, { layer: 2.5, shape: covered(chest, [over(up(-0.1)), (_x, y, z) => (z > 0 ? y - up(0.62) : y - up(0.32)), (x, y) => abs(x) - mix(b.wide[1] + 0.1, w, ramp(up(0.22), up(0.42), y))], 0.004) }],
    };
  },
  /** Everything above it is tucked in. */
  skirt: (who, { color, trim }, cloth) => {
    const { f, up } = who;
    const [h, low] = [up(0.24), f.knee[1] + 0.05];
    // Measured on the trunk: a wide sleeve at that height is not a waist.
    const [w, d] = [sideAt(who.trunk(0.02), h) + 0.012, front(cloth, 0, h)[2] + 0.008];
    const tall = h - low, flare = max(0.035, tall * 0.2);
    const skirt = hanging([[low, 1, 1], [h - tall * 0.6, 0.72, 0.76], [h - tall * 0.25, 0.3, 0.34], [h, 0, 0]].map(([y, p, q]) => [y, w + flare * p, d + flare * 1.12 * q]), 9, 0.015);
    const t = trousers(who, 1.6, 0.012);
    return {
      parts: [{ color: shade(color, -0.4), shape: t.shape, fine: 1, layer: 0.5 }, { color, shape: skirt.shape, wrap: 'low', on: 'skirt', fine: 0.74, layer: 2.6 }, { color: trim, shape: both(grow(skirt.shape, 0.003), (_x, y) => h - 0.034 - y), on: 'hips', fine: 0.62, layer: 2.7 }],
      covers: [...t.covers, { layer: 2.6, shape: skirt.inside }],
    };
  },
} satisfies Record<string, Make>;

// --- Feet ----------------------------------------------------------------------------------------------------------

const feet = (who: Body, a: Shape, bare = 0): Shape => mirror(put(a, [who.f.ankle[0] + 0.007, 0, bare], [0, who.b.turn, 0], who.b.foot));
/** The print of a shoe, from heel to toe, between two heights. */
const print = (y0: number, y1: number, toe: number, heel: number, long: number, r = 0.012): Shape => {
  const flat = limb([0, 0, -0.035], [0, 0, long], heel, toe);
  return (x, y, z) => soft(flat(x, 0, z), max(y0 - y, y - y1), r);
};
const bareFoot = melt(0.011, melt(0.05, egg([0, 0.062, 0.05], [0.066, 0.036, 0.08]), egg([0, 0.062, -0.03], [0.054, 0.045, 0.056]), limb([0, 0.07, -0.02], [0, 0.13, -0.014], 0.05, 0.047)),
  ...[[-0.038, 0.13, 0.0245], [-0.002, 0.137, 0.0205], [0.027, 0.129, 0.019], [0.05, 0.114, 0.0175], [0.067, 0.094, 0.016]].map(([x, z, r]) => egg([x, 0.034 + r * 0.8, z], [r, r * 0.95, r * 1.35])));
const upper = (by = 0): Shape => {
  const a = melt(0.045, egg([0, 0.066, 0.09], [0.09, 0.06, 0.09]), egg([0, 0.07, -0.02], [0.066, 0.075, 0.078]), limb([0, 0.08, -0.014], [0, 0.17, -0.014], 0.064, 0.062), limb([0, 0.092, 0.075], [0, 0.128, 0.026], 0.052, 0.05));
  return (x, y, z) => soft(a(x, y, z) - by, max(0.028 - y, y - 0.158 - by));
};
const lace = (n = 4, r = 0.0062): Shape => join(...Array.from({ length: n }, (_, i) => {
  const [y, z, w] = [0.184 - i * 0.0165, 0.06 + i * 0.0205, 0.034 + i * 0.0015];
  return tube([[-w, y - 0.012, z - 0.004, r], [-w * 0.5, y - 0.003, z + 0.004, r], [w * 0.5, y - 0.003, z + 0.004, r], [w, y - 0.012, z - 0.004, r]], 3);
}));
const collarOf = put(ring([0, 0, 0], 0.058, 0.014), [0, 0.157, -0.014], [0.08, 0, 0]);
const tongue = put(egg([0, 0, 0], [0.038, 0.038, 0.016]), [0, 0.176, 0.05], [-0.5, 0, 0]);
/** What a shoe hides of the leg in it. */
const shod = (who: Body, high: number): Cover => { const a = feet(who, limb([0, 0.02, -0.014], [0, high, -0.014], 0.066)); return { layer: 1, shape: (x, y, z) => max(a(x, y, z), y - high * who.b.foot + 0.02) }; };
const sockOf = (who: Body, color: string, high: number): Part => {
  const leg = who.leg(0.008);
  const edge = who.leg(0.012);
  return { color, on: 'legs', fine: 0.8, layer: 0.5, shape: melt(0.008, both(leg, (_x, y) => max(y - high, 0.1 * who.b.foot - y)), both(edge, (_x, y) => abs(y - high + 0.012) - 0.013)) };
};

export const SHOES = {
  trainers: (who, { color, trim }) => {
    const on = (a: Shape) => feet(who, a);
    const up = upper();
    return {
      parts: [
        { color, shape: on(up), on: 'feet', fine: 0.72, layer: 1 }, { color: trim, on: 'feet', fine: 0.62, layer: 1.1, shape: on(join(both(grow(up, 0.006), egg([0, 0.01, 0.2], [0.15, 0.1, 0.15])), both(grow(up, 0.006), egg([0, 0.07, -0.1], [0.12, 0.1, 0.1])))) },
        { color: shade(trim, 0.25), on: 'feet', fine: 0.55, layer: 1.2, shape: on(join(both(grow(up, 0.0075), mirror(put(brick([0, 0, 0], [0.017, 0.05, 0.056], 0.01), [0.046, 0.118, 0.054], [-0.7, 0, 0.35]))), collarOf, tongue)) },
        { color: '#f4f1ea', on: 'feet', fine: 0.5, layer: 1.3, shape: on(lace()) }, { color: '#f1efe9', on: 'feet', fine: 0.72, layer: 1.1, shape: on(print(0.018, 0.058, 0.093, 0.073, 0.099, 0.014)) }, { color: shade(color, -0.45), on: 'feet', fine: 0.75, layer: 1.1, shape: on(print(0, 0.024, 0.097, 0.076, 0.099, 0.01)) },
        sockOf(who, '#f0eee8', who.f.ankle[1] + 0.085 * who.b.foot),
      ],
      covers: [shod(who, 0.17)],
    };
  },
  canvas: (who, { color, trim }) => {
    const on = (a: Shape) => feet(who, a);
    const up = upper();
    return {
      parts: [
        { color, shape: on(up), on: 'feet', fine: 0.72, layer: 1 }, { color: trim, on: 'feet', fine: 0.62, layer: 1.1, shape: on(join(both(grow(up, 0.006), egg([0, 0.01, 0.2], [0.15, 0.1, 0.1])), put(egg([0, 0, 0], [0.004, 0.022, 0.022]), [0.068, 0.11, -0.016]))) },
        { color, on: 'feet', fine: 0.6, layer: 1.1, shape: on(join(put(ring([0, 0, 0], 0.056, 0.011), [0, 0.157, -0.014], [0.08, 0, 0]), tongue)) }, { color: trim, on: 'feet', fine: 0.5, layer: 1.3, shape: on(lace(4, 0.0068)) }, { color: trim, on: 'feet', fine: 0.72, layer: 1.1, shape: on(print(0, 0.044, 0.089, 0.071, 0.099, 0.012)) },
      ],
      covers: [shod(who, 0.17)],
    };
  },
  boots: (who, { color, trim }) => {
    const on = (a: Shape) => feet(who, a);
    // Not up to the knees of somebody with short legs.
    const h = min(0.2, (who.f.knee[1] - 0.04) / who.b.foot);
    const boot = both(melt(0.05, egg([0, 0.062, 0.062], [0.088, 0.078, 0.118]), limb([0, 0.07, -0.016], [0, h, -0.016], 0.08, 0.077)), (_x, y) => max(0.02 - y, y - h));
    return {
      parts: [
        { color, stuff: 'leather', on: 'feet', fine: 0.76, layer: 1, shape: on(melt(0.01, boot, put(ring([0, 0, 0], 0.073, 0.0155), [0, h, -0.016]), both(grow(boot, 0.006), (_x, y, z) => max(0.115 - z, y - 0.1)))) },
        { color: shade(color, -0.42), stuff: 'leather', on: 'feet', fine: 0.78, layer: 1.1, shape: on(print(0, 0.034, 0.094, 0.082, 0.098)) },
        { color: trim, on: 'feet', fine: 0.5, layer: 1.2, shape: on(join(...[0, 1, 2, 3].map((i) => { const y = h - 0.022 - i * (h - 0.08) * 0.19; const z = front(boot, 0, y, 0.004)[2]; return tube([[-0.036, y, z - 0.012, 0.0075], [0, y, z, 0.0075], [0.036, y, z - 0.012, 0.0075]], 3); }))) },
      ],
      covers: [shod(who, h)],
    };
  },
  walkers: (who, { color, trim }) => {
    const on = (a: Shape) => feet(who, a);
    const shoe = both(melt(0.045, egg([0, 0.058, 0.07], [0.08, 0.072, 0.112]), limb([0, 0.07, -0.012], [0, 0.112, -0.012], 0.074, 0.07)), (_x, y) => 0.022 - y);
    const strap = (z: number, tilt: number) => both(grow(shoe, 0.0085), put(brick([0, 0, 0], [0.2, 0.2, 0.017], 0.004), [0, 0.1, z], [tilt, 0, 0]));
    return {
      parts: [
        { color, stuff: 'leather', on: 'feet', fine: 0.7, layer: 1, shape: on(melt(0.006, shoe, put(ring([0, 0, 0], 0.066, 0.0135), [0, 0.146, -0.014], [0.2, 0, 0]))) }, { color: shade(color, -0.12), stuff: 'leather', on: 'feet', fine: 0.6, layer: 1.1, shape: on(join(strap(0.062, 0.45), strap(0.106, 0.6))) },
        { color: trim, stuff: 'leather', on: 'feet', fine: 0.76, layer: 1.1, shape: on(print(0, 0.032, 0.085, 0.078, 0.1)) },
      ],
      covers: [shod(who, 0.15)],
    };
  },
  sandals: (who, { color, trim }) => {
    const on = (a: Shape) => feet(who, a);
    return {
      parts: [
        { color: 'skin', stuff: 'skin', on: 'feet', fine: 0.68, layer: 0.5, shape: on(bareFoot) },
        { color: trim, stuff: 'leather', on: 'feet', fine: 0.7, layer: 1, shape: on(print(0.013, 0.031, 0.089, 0.068, 0.104, 0.008)) }, { color: shade(trim, -0.5), stuff: 'leather', on: 'feet', fine: 0.7, layer: 1, shape: on(print(0, 0.0175, 0.09, 0.069, 0.104, 0.008)) },
        { color, stuff: 'leather', on: 'feet', fine: 0.5, layer: 1.1, shape: on(join(tube([[-0.017, 0.036, 0.156, 0.006], [-0.016, 0.074, 0.138, 0.0065], [-0.014, 0.096, 0.106, 0.0085]]), tube([[-0.014, 0.096, 0.106, 0.0085], [-0.05, 0.088, 0.08, 0.0112], [-0.073, 0.062, 0.055, 0.0112], [-0.076, 0.03, 0.034, 0.011]]), tube([[-0.014, 0.096, 0.106, 0.0085], [0.03, 0.09, 0.08, 0.0112], [0.066, 0.064, 0.055, 0.0112], [0.077, 0.03, 0.034, 0.011]]))) },
      ],
    };
  },
  barefoot: (who) => ({ parts: [{ color: 'skin', stuff: 'skin', on: 'feet', fine: 0.68, layer: 0.5, shape: put2(feet(who, bareFoot), -0.026 * who.b.foot) }] }),
} satisfies Record<string, Make>;
const put2 = (a: Shape, y: number): Shape => (x, yy, z) => a(x, yy - y, z);

// --- Hair ----------------------------------------------------------------------------------------------------------

/** Where things on a head go: shares of it, so that they fit any. */
const headOf = ({ b, f, skull }: Body) => {
  const [w, h, d] = b.head;
  const size = (w + d) / 0.342;
  return { w, h, d, y: f.head, skull, size, at: (x: number, y: number, z: number): V => [x * w, f.head + y * h, z * d] };
};
/** Hair that follows a skull above a line: over the face, at the ears and behind. In shares of the head's height. */
const mop = (who: Body, by: number, brow: number, ear: number, nape: number): Shape => {
  const { skull, h, d, w, y: mid } = headOf(who);
  const [p, q, r] = [mid + brow * h, mid + ear * h, mid + nape * h];
  return both(grow(skull, by), (x, y, z) => (r + ((x * x) / w) * 0.45 * ramp(0.12 * d, -0.4 * d, z) + (q - r) * ramp(-0.53 * d, -0.12 * d, z) + (p - q) * ramp(0.26 * d, 0.5 * d, z) - y) * 0.55);
};
const lumps = (list: Rows, k = 0.01): Shape => melt(k, ...list.map(([x, y, z, r]) => orb([x, y, z], r)));
type Hair = (who: Body, color: string) => Part[];
const hairs = (color: string, shape: Shape, fine = 0.8, on: Part['on'] = 'head'): Part => ({ color, stuff: 'hair', on, fine, shape, layer: 1 });

export const HAIR = {
  none: () => [],
  /** Cut close all round. */
  buzz: (who, color) => [hairs(color, mop(who, 0.008, 0.42, -0.12, -0.55), 0.9)],
  /** Short sides under a soft top. */
  short: (who, color) => {
    const { at, size: s } = headOf(who);
    return [hairs(color, melt(0.012 * s, mop(who, 0.012 * s, 0.34, -0.2, -0.76), lumps(([[0, 0.86, 0.27, 0.088], [-0.55, 0.79, 0.2, 0.072], [0.55, 0.79, 0.2, 0.072], [-0.78, 0.62, -0.06, 0.055], [0.78, 0.62, -0.06, 0.055], [-0.52, 0.8, -0.3, 0.075], [0.52, 0.8, -0.3, 0.075], [0, 0.88, -0.18, 0.082], [-0.32, 0.62, -0.65, 0.075], [0.32, 0.62, -0.65, 0.075]] as Rows).map(([x, y, z, r]) => [...at(x, y, z), r * s]), 0.008)))];
  },
  /** Combed over from a parting, with a wave in front. */
  parted: (who, color) => {
    const { at, size: s } = headOf(who);
    const lock = (rows: Rows) => tube(rows.map(([x, y, z, r]) => [...at(x, y, z), r * s]));
    return [hairs(color, melt(0.01 * s, mop(who, 0.013 * s, 0.4, -0.28, -0.8),
      lock([[0.45, 0.86, 0.5, 0.032], [0.1, 0.96, 0.62, 0.042], [-0.36, 0.86, 0.62, 0.046], [-0.8, 0.5, 0.4, 0.034]]), lock([[0.47, 0.92, 0.25, 0.034], [0.05, 1.05, 0.32, 0.05], [-0.48, 0.92, 0.3, 0.05], [-0.93, 0.42, 0.08, 0.034]]),
      lock([[0.47, 0.95, -0.05, 0.034], [0.05, 1.08, -0.02, 0.05], [-0.5, 0.92, -0.05, 0.05], [-0.98, 0.32, -0.2, 0.032]]), lock([[0.4, 0.92, -0.36, 0.036], [0, 1.0, -0.38, 0.052], [-0.5, 0.82, -0.4, 0.052], [-0.88, 0.25, -0.46, 0.036]]),
      lock([[0.5, 0.84, 0.4, 0.028], [0.8, 0.62, 0.32, 0.028], [0.97, 0.28, 0.1, 0.024]]), lock([[0.5, 0.88, 0.05, 0.034], [0.85, 0.6, -0.02, 0.034], [1.0, 0.2, -0.18, 0.026]])), 0.72)];
  },
  /** Locks standing up all over. */
  spiky: (who, color) => {
    const { at, size: s, y: mid } = headOf(who);
    const spikes = Array.from({ length: 26 }, (_, i) => {
      const y = 0.98 - (0.78 * (i + 0.5)) / 26, q = sqrt(1 - y * y), a = i * 2.39996 + 0.3;
      const [x, z] = [cos(a) * q, sin(a) * q - 0.12];
      if (z > 0.3 && y < 0.55) return undefined;
      const from = at(x * 0.9, y * 0.92, z * 0.9), k = 1.18 + rand(i) * 0.14;
      return limb(from, [from[0] * k, mid + (from[1] - mid) * k + 0.04 * s, from[2] * k + 0.022 * s], 0.044 * s, 0.011 * s);
    }).filter((v) => !!v);
    return [hairs(color, melt(0.014 * s, mop(who, 0.013 * s, 0.4, -0.2, -0.74), ...spikes), 0.72)];
  },
  /** Big soft curls all over, none before the face. */
  curls: (who, color) => {
    const { at, size: s, skull, h, d, y: mid } = headOf(who);
    const list: number[][] = [];
    for (let i = 0; i < 46; i++) {
      const y = 0.97 - (1.72 * (i + 0.5)) / 46, q = sqrt(1 - y * y), a = i * 2.39996 + 0.9;
      const p = [cos(a) * q * 1.15, 0.38 + y * 0.95, -0.18 + sin(a) * q * 1.05];
      if ((p[2] > 0.24 && p[1] < 0.78) || (p[2] > -0.27 && p[1] < 0 && p[1] > -0.55 && abs(p[0]) > 0.75) || (p[1] < -0.4 && abs(p[0]) > 0.86)) continue;
      list.push([...at(p[0], p[1], p[2]), (0.071 + rand(i) * 0.012) * s]);
    }
    // The fringe, from ear to ear.
    for (let i = -4; i <= 4; i++) { const a = i * 0.325; list.push([...at(sin(a) * 1.02, 0.6 - 0.24 * (1 - cos(a * 1.25)) - (i % 2 ? 0.02 : 0.06), cos(a) * 0.99), 0.045 * s]); }
    const cap = both(grow(skull, 0.02 * s), (_x, y, z) => max(z + 0.05 * d - max(0, y - mid - 0.45 * h) * 2, mid - 0.9 * h - y));
    return [hairs(color, melt(0.008 * s, cap, ...list.map(([x, y, z, r]) => orb([x, y, z], r)), ...([[1.05, 0.28, 0.35, 0.031], [1.12, 0.08, 0.24, 0.028], [1.15, -0.52, -0.1, 0.031], [1.01, -0.69, -0.05, 0.031], [1.31, -0.22, -0.27, 0.04], [1.17, -0.51, -0.32, 0.04], [0.93, -0.72, -0.38, 0.044], [0.68, -0.76, -0.65, 0.05], [0.24, -0.78, -0.85, 0.052]] as const).map(([x, y, z, r]) => mirror(orb(at(x, y, z), r * s)))), 0.86)];
  },
  /** A round cloud. */
  afro: (who, color) => {
    const { at, size: s, d, h, y: mid } = headOf(who);
    const list = Array.from({ length: 70 }, (_, i) => {
      const y = 0.98 - (1.62 * (i + 0.5)) / 70, q = sqrt(1 - y * y), a = i * 2.39996;
      return [cos(a) * q * 1.2, 0.36 + y * 1.06, -0.2 + sin(a) * q * 1.14, 0.056 + rand(i) * 0.012];
    }).filter(([x, y, z]) => !(z > 0.36 && y < 0.74) && !(z > -0.3 && y < 0.05 && abs(x) > 0.6));
    const ball = both(egg([0, mid + 0.36 * h, -0.2 * d], at(1.27, 0, 0).map((v, i) => (i === 1 ? 1.1 * h : i === 2 ? 1.2 * d : v)) as unknown as V), (_x, y, z) => soft(mid - 0.6 * h - y, z - 0.42 * d - max(0, y - mid - 0.62 * h) * 3, 0.05));
    return [hairs(color, melt(0.012 * s, ball, mop(who, 0.014 * s, 0.46, -0.05, -0.8), ...list.map(([x, y, z, r]) => orb(at(x, y, z), r * s))), 0.95)];
  },
  /** To the chin, with a fringe. */
  bob: (who, color) => {
    const { at, size: s, d, h, w, y: mid } = headOf(who);
    const shell = loft([[mid - 1.0 * h, 1.1 * w, 0.98 * d, 0, -0.2 * d], [mid - 0.55 * h, 1.2 * w, 1.08 * d, 0, -0.14 * d], [mid, 1.19 * w, 1.12 * d, 0, -0.06 * d], [mid + 0.5 * h, 1.08 * w, 1.08 * d, 0, 0], [mid + 0.88 * h, 0.74 * w, 0.78 * d], [mid + 1.1 * h, 0.3 * w, 0.34 * d]], 2.1, 0.03 * s);
    // Open before the face; a soft curtain to each side.
    const face: Shape = (x, y, z) => max((abs(x) - (0.8 + 0.1 * ramp(mid, mid - 0.8 * h, y)) * w) * 0.9, y - mid - (0.4 - 0.12 * abs(x / w)) * h, 0.12 * d - z);
    const strands: Shape = (x, y, z) => 0.0055 * s * sin(atan2(x, z) * 15 + y * 6 / s) * ramp(mid + 1.05 * h, mid + 0.4 * h, y);
    return [hairs(color, grow(cut(melt(0.02 * s, shell, tube([[...at(-0.72, 0.56, 0.72), 0.036 * s], [...at(-0.25, 0.63, 1.02), 0.04 * s], [...at(0.28, 0.62, 1.02), 0.04 * s], [...at(0.72, 0.56, 0.72), 0.036 * s]])), face, 0.03 * s), strands), 0.8)];
  },
  /** Down the back, over the shoulders behind. */
  long: (who, color) => {
    const { at, size: s, d, h, w, y: mid, skull } = headOf(who);
    const { f, b } = who;
    const strands: Shape = (x, y, z) => 0.0055 * s * sin(atan2(x, z + 0.4 * d) * 14 + y * 4 / s) * ramp(mid + 1.05 * h, mid + 0.4 * h, y);
    const crown = both(grow(skull, 0.03 * s), (x, y, z) => (mid + (0.42 - 0.22 * (x / w) ** 2) * h - y) * 0.7 * ramp(0.02, 0.1, z) + (z < 0.1 ? -0.06 * (1 - ramp(0.02, 0.1, z)) : 0));
    const back = -b.deep[4];
    const low = f.neck - 0.2;
    const fall = loft([[low, 0.62 * w, 0.03 * s + 0.012, 0, back - 0.05], [low + 0.08, 0.86 * w, 0.042 * s, 0, back - 0.036], [f.neck - 0.02, 0.98 * w, 0.055 * s, 0, back * 0.72 - 0.05], [mid - 0.45 * h, 1.07 * w, 0.62 * d, 0, -0.5 * d], [mid, 1.12 * w, 0.8 * d, 0, -0.34 * d], [mid + 0.5 * h, 0.98 * w, 0.8 * d, 0, -0.24 * d]], 2.3, 0.02 * s);
    const lock = mirror(tube([[...at(0.3, 0.98, 0.42), 0.03 * s], [...at(0.86, 0.6, 0.52), 0.036 * s], [...at(1.1, 0.05, 0.3), 0.036 * s], [...at(1.13, -0.5, 0.08), 0.036 * s], [...at(1.05, -0.95, -0.12), 0.03 * s]]));
    return [hairs(color, grow(melt(0.02 * s, crown, fall, lock), strands), 0.82, 'tail')];
  },
  /** Tied up high behind; it swings. */
  ponytail: (who, color) => {
    const { at, size: s } = headOf(who);
    const tail = tube([[...at(0, 0.62, -0.98), 0.036 * s], [...at(0, 0.66, -1.4), 0.056 * s], [...at(0, 0.2, -1.72), 0.066 * s], [...at(0, -0.4, -1.74), 0.054 * s], [...at(0, -0.9, -1.6), 0.018 * s]], 8);
    return [
      hairs(color, melt(0.014 * s, mop(who, 0.017 * s, 0.44, -0.02, -0.72), tube([[...at(-0.6, 0.62, 0.62), 0.03 * s], [...at(-0.1, 0.84, 0.72), 0.034 * s], [...at(0.45, 0.74, 0.66), 0.03 * s]])), 0.8),
      hairs(color, grow(tail, (x, y) => 0.005 * s * sin(x * 160 / s + y * 9)), 0.74, 'tail'), { color: '#d8485a', on: 'head', fine: 0.5, layer: 2, shape: put(ring([0, 0, 0], 0.036 * s, 0.013 * s), at(0, 0.635, -1.12), [PI / 2, 0, 0]) },
    ];
  },
  /** A knot on top. */
  bun: (who, color) => {
    const { at, size: s } = headOf(who);
    const [, y, z] = at(0, 1.12, -0.42);
    const knot = grow(egg([0, y, z], [0.072 * s, 0.062 * s, 0.07 * s]), (x, yy, zz) => 0.006 * s * sin(atan2(yy - y, x) * 3 + (zz - z) * 60 / s));
    return [hairs(color, melt(0.012 * s, mop(who, 0.017 * s, 0.44, -0.08, -0.74), tube([[...at(-0.75, 0.52, 0.5), 0.028 * s], [...at(-0.2, 0.8, 0.72), 0.033 * s], [...at(0.35, 0.8, 0.7), 0.033 * s], [...at(0.8, 0.48, 0.45), 0.026 * s]]), knot), 0.78), { color: '#e6b84a', on: 'head', fine: 0.5, layer: 2, shape: put(ring([0, 0, 0], 0.05 * s, 0.01 * s), at(0, 0.93, -0.34), [-0.35, 0, 0]) }];
  },
  /** What is left round the ears. */
  balding: (who, color) => {
    const { skull, h, d, y: mid, size: s } = headOf(who);
    return [hairs(color, both(grow(skull, 0.014 * s), (x, y, z) => max(z - 0.2 * d, y - mid - (0.32 + 0.12 * sin(x * 30)) * h, mid - 0.66 * h - y), 0.02), 0.74)];
  },
} satisfies Record<string, Hair>;

/** From just under a skull to a line across the face: what hair of the face has in common. */
export const BEARDS = {
  none: () => [],
  full: (who, color) => {
    const { skull, h, w, d, size: s, y: mid } = headOf(who);
    const at = (x: number, y: number, out: number) => front(skull, x * w, mid + y * h, out * s);
    const jaw: Shape = (x, y, z) => soft(skull(x, y, z) - 0.013 * s - 0.01 * s * ramp(mid - 0.3 * h, mid - 0.95 * h, y), max(y - mid + (0.44 + 0.12 * ramp(0.36, 0.6, abs(x) / w) - 0.55 * ramp(0.76, 1.0, abs(x) / w)) * h, -0.2 * d - z, mid - 1.16 * h - y), 0.03 * s);
    const lip = at(0, -0.56, 0.022);
    return [hairs(color, melt(0.01 * s, cut(melt(0.02 * s, jaw, egg([0, mid - 0.86 * h, 0.66 * d], [0.46 * w, 0.26 * h, 0.26 * d])), egg([0, lip[1], lip[2] + 0.01], [0.17 * w, 0.028 * h, 0.022])), mirror(tube([[...at(0.02, -0.4, 0.009), 0.016 * s], [...at(0.2, -0.41, 0.01), 0.018 * s], [...at(0.42, -0.5, 0.007), 0.012 * s]]))), 0.74)];
  },
  moustache: (who, color) => {
    const { skull, h, w, size: s, y: mid } = headOf(who);
    const at = (x: number, y: number, out: number) => front(skull, x * w, mid + y * h, out * s);
    return [hairs(color, mirror(tube([[...at(0.0, -0.4, 0.007), 0.015 * s], [...at(0.17, -0.4, 0.009), 0.019 * s], [...at(0.36, -0.47, 0.007), 0.014 * s], [...at(0.47, -0.44, 0.005), 0.006 * s]])), 0.5)];
  },
  goatee: (who, color) => {
    const { skull, h, w, d, size: s, y: mid } = headOf(who);
    return [hairs(color, both(grow(skull, 0.012 * s), (x, y, z) => max(hypot(x / (0.34 * w), (y - mid + 0.94 * h) / (0.26 * h)) * 0.06 * s - 0.06 * s, 0.1 * d - z), 0.02 * s), 0.6)];
  },
} satisfies Record<string, Hair>;

// --- On the head ---------------------------------------------------------------------------------------------------

/** A hat, and the room inside it: hair goes on below its edge and not through it. */
export interface Hat extends Worn { room: Shape }
type MakeHat = (who: Body, dye: Dye) => Hat;
/** Sits on a head: `a` is drawn on one 0.172 wide with the middle at nought. */
const worn = (who: Body, tilt: number, up: number, back = 0) => {
  const { w, h, d, y } = headOf(who);
  const s = max(w / 0.172, d / 0.17) * 0.985;
  return { s, on: (a: Shape): Shape => put(a, [0, y + up * h, back * d], [tilt, 0, 0], s), };
};
/** The room of a hat that is `r` wide: all over its edge, and a little lower further out, so that hair puffs out from under it. */
const roomOf = (r: number, at = 0.006): Shape => (x, y, z) => (at - y - max(0, hypot(x, z) - r) * 0.7) * 0.8;
const dome = melt(0.02, egg([0, 0, 0], [0.194, 0.178, 0.19]), egg([0, 0, 0.02], [0.182, 0.172, 0.176]));
const peak = (half: number, long: number, drop: number): Shape => (x, y, z) => {
  const r = hypot(x / half, (z - 0.05) / long);
  return soft((abs(y - 0.01 + x * x * 1.7 + max(0, z - 0.18) * drop) - 0.0085) * 0.8, max((r - 1) * half, 0.1 - z), 0.01) * 0.85;
};
const cap = (turned: boolean): MakeHat => (who, { color, trim }) => {
  const { on } = worn(who, turned ? -0.06 : -0.13, 0.33, -0.03);
  const shell = both(cut(dome, grow(dome, -0.014)), (_x, y) => 0.004 - y);
  const spin = (a: Shape): Shape => (turned ? (x, y, z) => a(-x, y, -z) : a);
  return {
    parts: [
      { color, on: 'head', fine: 0.62, layer: 3, wrap: 'badge', shape: on(shell) },
      { color: trim, on: 'head', fine: 0.6, layer: 3, shape: on(join(spin(cut(peak(0.165, 0.27, 0.3), grow(dome, -0.004))), orb([0, 0.178, 0], 0.0145), ...(turned ? [cord(dome, (x, y, z) => (z < 0 ? 0.05 : hypot(x, y - 0.004) - 0.062), 0.005)] : []))) },
    ],
    room: on(roomOf(0.186)),
  };
};
export const HATS = {
  cap: cap(false),
  backwards: cap(true),
  beanie: (who, { color, trim }) => {
    const { on } = worn(who, -0.22, 0.3, -0.08);
    const ribs = (n: number, deep: number) => (x: number, z: number) => deep * abs(cos((atan2(z, x) * n) / 2)) ** 14;
    const [fineRib, wide] = [ribs(24, 0.0055), ribs(24, 0.0038)];
    const ball = melt(0.03, egg([0, 0.008, 0], [0.19, 0.166, 0.186]), egg([0, 0.066, 0], [0.162, 0.13, 0.16]));
    const fold = sheet([[0.187, -0.016], [0.196, 0.01], [0.195, 0.042], [0.184, 0.066]], 0.0125, 0.98);
    return {
      parts: [{ color, on: 'head', fine: 0.72, layer: 3, shape: on((x, y, z) => soft(ball(x, y, z) + fineRib(x, z), 0.012 - y)) }, { color: trim, on: 'head', fine: 0.68, layer: 3, shape: on(join((x, y, z) => fold(x, y, z) + wide(x, z), grow(orb([0, 0.206, -0.02], 0.046), (x, y, z) => 0.004 * sin(x * 130) * sin(y * 120) * sin(z * 125)))) }],
      room: on(roomOf(0.186, -0.008)),
    };
  },
  straw: (who, { color, trim }) => {
    const { on } = worn(who, -0.05, 0.36);
    const wave = (a: number, r: number) => { const m = max(0, r - 0.18) / 0.2; const [x, z] = [cos(a), sin(a)]; return [0, m ** 1.15 * (-0.052 + 0.022 * x + 0.05 * z + 0.05 * x * z - 0.02 * z * z + 0.007 * sin(a * 3 + 1))] as const; };
    const crown = loft([[-0.02, 0.198, 0.193], [0.06, 0.19, 0.186], [0.12, 0.168, 0.165], [0.158, 0.132, 0.13], [0.186, 0.075, 0.075]], 2, 0.02);
    const brim: Shape = (x, y, z) => { const r = hypot(x, z); const [, dy] = wave(atan2(z, x), r); return soft(abs(y - dy) - 0.0105, max(r - 0.36, 0.17 - r), 0.01) * 0.76; };
    return {
      parts: [
        { color, on: 'head', fine: 0.62, layer: 3, wrap: 'straw', shape: on(both(crown, (_x, y) => -0.004 - y)) }, { color, on: 'head', fine: 0.62, layer: 3, wrap: 'straw', shape: on(brim) },
        { color: trim, on: 'head', fine: 0.6, layer: 3.2, shape: on((x, y, z) => soft(crown(x, y, z) - 0.0045, abs(y - 0.026) - 0.019, 0.004)) },
      ],
      room: on(roomOf(0.19, -0.002)),
    };
  },
  bucket: (who, { color, trim }) => {
    const { on } = worn(who, -0.08, 0.34);
    const pts: Rows = [[0, 0.176], [0.09, 0.174], [0.132, 0.16], [0.156, 0.11], [0.178, 0.05], [0.196, 0.004]];
    const wave = (a: number, r: number) => [0, ramp(0.2, 0.28, r) * 0.007 * cos(a * 3 + 0.6)] as const;
    return {
      parts: [{ color, on: 'head', fine: 0.66, layer: 3, shape: on(melt(0.012, sheet(pts, 0.0075, 0.985), sheet([[0.194, 0.008], [0.232, -0.028], [0.268, -0.068]], 0.0078, 0.985, wave))) }, { color: trim, on: 'head', fine: 0.6, layer: 3.2, shape: on(sheet([[0.1795, 0.052], [0.193, 0.014]], 0.0102, 0.985)) }],
      room: on(roomOf(0.186, -0.008)),
    };
  },
  visor: (who, { color, trim }) => {
    const { on } = worn(who, -0.12, 0.42);
    const band = sheet([[0.184, -0.018], [0.182, 0.024]], 0.0095, 0.985);
    return { parts: [{ color, on: 'head', fine: 0.62, layer: 3, shape: on(cut(peak(0.17, 0.25, 0.34), grow(dome, -0.004))) }, { color: trim, on: 'head', fine: 0.6, layer: 3, shape: on(band) }], room: () => 1 };
  },
  headband: (who, { color }) => {
    const { skull, h, d, y } = headOf(who);
    return { parts: [{ color, on: 'head', fine: 0.7, layer: 3, shape: both(grow(skull, 0.027 * (who.b.head[0] / 0.172)), put(brick([0, 0, 0], [0.6, 0.2 * h, 0.6], 0.014), [0, y + 0.36 * h, 0], [-0.24 * (d / 0.17), 0, 0])) }], room: () => 1 };
  },
  helmet: (who, { color, trim }) => {
    const { on } = worn(who, -0.08, 0.26);
    const shell = both(melt(0.03, egg([0, 0.02, 0], [0.206, 0.192, 0.214]), egg([0, 0.02, -0.03], [0.2, 0.18, 0.2])), (_x, y) => 0.012 - y);
    return {
      parts: [{ color, stuff: 'gloss', on: 'head', fine: 0.7, layer: 3, shape: on(cut(shell, egg([0, 0, 0], [0.19, 0.17, 0.196]))) }, { color: trim, on: 'head', fine: 0.55, layer: 3.2, shape: on(join(cord(shell, (_x, y) => y - 0.018, 0.0105, 0), both(grow(shell, 0.004), (x) => abs(x) - 0.028))) }],
      room: on(roomOf(0.198)),
    };
  },
} satisfies Record<string, MakeHat>;

/** Two frames round two lenses. `place` is where between the eyes they sit. */
const frames = (who: Body, lens: { wide: number; high: number; corner: number; rim: number }, color: string, glass: string, high = 0, dark = true): Part[] => {
  const { w, h, d, y: mid, skull } = headOf(who);
  const [ex, ey, ew] = who.b.eyes;
  const s = max(0.8, (ew * w) / 0.025);
  const y = mid + ey * h + high * h;
  const x = max(ex * w, lens.wide * s + 0.008);
  const [, , z] = front(skull, x * 0.95, y, (high ? 0.046 : 0.017) * s);
  const tilt = high ? -0.3 : -0.04;
  const side = (a: Shape): Shape => mirror(put(a, [x, y, z], [tilt, 0.2, 0], s));
  const { wide, high: tall, corner, rim } = lens;
  const bridge = [x - wide * s, y + 0.008 * s, z + 0.004] as const;
  const ear: V = [w * 1.045, y - 0.01 + (high ? -0.02 : 0), -0.08 * d];
  const outer: V = [x + wide * s * 0.98, y + 0.01 * s, z - 0.016 * s];
  return [
    { color, stuff: 'gloss', on: 'head', fine: 0.42, layer: 4, shape: melt(0.004, side(cut(plate(wide + rim, tall + rim, 0.0065, corner + rim), plate(wide - rim * 0.4, tall - rim * 0.4, 0.05, corner))), tube([[-bridge[0], bridge[1], bridge[2], 0.0058 * s], [0, bridge[1] + 0.006 * s, bridge[2] + 0.004, 0.0056 * s], [bridge[0], bridge[1], bridge[2], 0.0058 * s]]), mirror(tube([[...outer, 0.0062 * s], [max(outer[0] + 0.012, w * 0.97), y + 0.006, z * 0.62, 0.006 * s], [...ear, 0.006 * s]]))) },
    { color: glass, stuff: 'gloss', on: 'head', fine: 0.55, layer: 4, shape: dark ? side(plate(wide, tall, 0.0038, corner)) : side((a, b, c) => cut(plate(wide, tall, 0.003, corner), plate(wide - 0.0025, tall - 0.0025, 0.05, corner))(a, b, c)) },
  ];
};
export const GLASSES = {
  none: () => [],
  /** The eyes show through them: only frames. */
  round: (who, { color }) => frames(who, { wide: 0.041, high: 0.041, corner: 0.04, rim: 0.0052 }, color, shade(color, 0.25), 0, false),
  square: (who, { color }) => frames(who, { wide: 0.045, high: 0.035, corner: 0.014, rim: 0.0072 }, color, shade(color, 0.2), 0, false),
  sun: (who, { color, trim }) => frames(who, { wide: 0.05, high: 0.034, corner: 0.024, rim: 0.006 }, color, trim),
  /** Pushed up into the hair. */
  up: (who, { color, trim }) => frames(who, { wide: 0.05, high: 0.032, corner: 0.024, rim: 0.006 }, color, trim, 0.52),
} satisfies Record<string, (who: Body, dye: Dye) => Part[]>;

// --- And the rest --------------------------------------------------------------------------------------------------

export const EXTRAS = {
  backpack: (who, { color, trim }, cloth) => {
    const { b, f, up } = who;
    const k = b.trunk / 0.56, sx = f.shoulder[0];
    const at = (a: Shape): Shape => put(a, [0, up(0.52), front2(cloth, up(0.52)) - 0.098 * k], [0, 0, 0], k);
    const sack = loft([[-0.17, 0.13, 0.09], [-0.12, 0.15, 0.112], [0, 0.155, 0.116], [0.1, 0.148, 0.11], [0.17, 0.12, 0.08]], 2.6, 0.03);
    // Under the arm the strap goes round the trunk, not round the sleeve.
    const x = sx * 0.6, trunk = who.trunk(0.03);
    return {
      parts: [
        { color, stuff: 'leather', on: 'chest', fine: 0.85, layer: 5, shape: at(drape(melt(0.014, sack, brick([0, -0.055, -0.115], [0.1, 0.072, 0.03], 0.024), mirror(brick([0.15, -0.06, 0], [0.032, 0.066, 0.05], 0.026))), 0.004, -0.17, 0.1)) },
        { color: trim, stuff: 'leather', on: 'chest', fine: 0.62, layer: 5, shape: join(at(join(both(grow(sack, 0.011), (_x, y, z) => max(0.07 - y, z - 0.02)), mirror(both(grow(sack, 0.018), (a) => abs(a - 0.066) - 0.013)))), mirror(tube([...strapOver(who, cloth, x, 0.0165, [[x + 0.008, up(0.8)], [x + 0.014, up(0.62)], [x + 0.03, up(0.44)]]), [sideAt(trunk, up(0.36), 0.05) * 0.94, up(0.36), 0.06, 0.015], [sideAt(trunk, up(0.33), -0.04) + 0.004, up(0.33), -0.05, 0.015], [b.wide[2] * 0.5, up(0.32), front2(cloth, up(0.32)) - 0.01, 0.015]], 5))) },
      ],
    };
  },
  hipbag: (who, { color, trim }, cloth) => {
    const { up } = who;
    const y = up(0.14);
    const at = front(cloth, 0.06, y, 0.03);
    const on = (a: Shape): Shape => put(a, at, [-0.06, 0.35, -0.04]);
    const pouch = melt(0.01, brick([0, 0, 0], [0.1, 0.052, 0.042], 0.034), brick([0, -0.012, 0.038], [0.07, 0.03, 0.018], 0.016));
    return { parts: [{ color, stuff: 'leather', on: 'hips', fine: 0.62, layer: 5, shape: on(pouch) }, { color: trim, stuff: 'leather', on: 'hips', fine: 0.6, layer: 5, shape: join(both(soft2(cloth, y + 0.012, 0.016, 0.01), who.trunk(0.055)), on(brick([0, 0.026, 0.041], [0.076, 0.0045, 0.006], 0.004))) }] };
  },
  camera: (who, { color, trim }, cloth) => {
    const { f, up } = who;
    const at = front(cloth, 0, up(0.54), 0.034);
    const on = (a: Shape): Shape => put(a, at, [0, 0, 0], 0.92);
    const x = f.shoulder[0] * 0.5;
    return {
      parts: [
        { color, stuff: 'gloss', on: 'chest', fine: 0.55, layer: 5, shape: on(melt(0.01, brick([0, 0, 0], [0.095, 0.052, 0.03], 0.018), brick([0.012, 0.052, 0], [0.034, 0.024, 0.026], 0.012), put(drum([0, 0, 0], 0.042, 0.052, 0.048, 0.008), [0.02, -0.002, 0.05], [PI / 2, 0, 0]))) },
        { color: '#59595d', stuff: 'metal', on: 'chest', fine: 0.42, layer: 5, shape: on(join(put(ring([0, 0, 0], 0.042, 0.006), [0.02, -0.002, 0.092], [PI / 2, 0, 0]), drum([-0.066, 0.055, 0.006], 0.009, 0.013, 0.013, 0.004))) }, { color: '#15161c', stuff: 'gloss', on: 'chest', fine: 0.45, layer: 5, shape: on(egg([0.02, -0.002, 0.082], [0.0355, 0.0355, 0.011])) },
        { color: trim, stuff: 'leather', on: 'chest', fine: 0.5, layer: 4.5, shape: mirror(tube([...strapOver(who, cloth, x, 0.0075, [[x, up(0.84)], [x * 0.98, up(0.7)]], 0.004), [0.08, at[1] + 0.02, at[2], 0.0072]])) },
      ],
    };
  },
  scarf: (who, { color, trim }, cloth) => {
    const { f, b } = who;
    const n = f.neck, r = b.neck;
    const wind: Shape = (x, y, z) => 0.0035 * sin(atan2(x, z) * 9 + y * 70);
    const wrap = grow(join(put(ring([0, 0, 0], r + 0.03, 0.036), [0, n - 0.012, 0.008], [0.16, 0, 0.05]), put(ring([0, 0, 0], r + 0.024, 0.031), [0, n + 0.026, 0.006], [0.1, 0, -0.06])), wind);
    const end = grow(patch(cloth, [[0.012, n - 0.03], [0.072, n - 0.03], [0.094, n - 0.21], [0.03, n - 0.215]], 0.02, 0.0125, 0.01), (x, y) => 0.0035 * sin(x * 190 + y * 12));
    return { parts: [{ color, on: 'chest', fine: 0.72, layer: 5, shape: melt(0.01, wrap, end) }, { color: trim, on: 'chest', fine: 0.6, layer: 5, shape: both(grow(end, 0.003), (_x, y) => min(abs(y - n + 0.2) - 0.009, abs(y - n + 0.172) - 0.005), 0.004) }] };
  },
  watch: (who, { color, trim }) => {
    const p = who.past(1.86);
    const arm = who.arm(0.0);
    const { f, b } = who;
    const at: V = [mix(f.elbow[0], f.hand[0], 0.688) + b.arm[4] * 1.0, mix(f.elbow[1], f.hand[1], 0.688) + 0.012, 0.022];
    const face = (r: number, t: number): Shape => put(drum([0, 0, 0], t, r, r, 0.004), at, [0, 0, -PI / 2 + 0.26]);
    return { parts: [{ color, stuff: 'gloss', on: 'arms', fine: 0.5, layer: 1, shape: melt(0.004, (x, y, z) => (x < 0 ? 0.1 - x : soft(arm(x, y, z) - 0.008, abs(p(x, y)) - 0.014, 0.006)), face(0.024, 0.011)) }, { color: trim, stuff: 'gloss', on: 'arms', fine: 0.42, layer: 1, shape: face(0.0185, 0.0135) }] };
  },
  whistle: (who, { color, trim }, cloth) => {
    const { f, up } = who;
    const x = f.shoulder[0] * 0.46;
    const at = front(cloth, 0, up(0.62), 0.016);
    return {
      parts: [
        { color, stuff: 'leather', on: 'chest', fine: 0.5, layer: 4, shape: mirror(tube([...strapOver(who, cloth, x, 0.0065, [[x * 0.95, up(0.86)], [x * 0.5, up(0.72)]], 0.003), [0, at[1] + 0.034, at[2] - 0.006, 0.0065]])) },
        { color: trim, stuff: 'metal', on: 'chest', fine: 0.42, layer: 4, shape: put(join(cut(join(brick([0, 0.013, 0], [0.025, 0.02, 0.017], 0.006), orb([0.004, -0.014, 0], 0.024)), brick([0, 0.016, 0.02], [0.015, 0.0065, 0.014], 0.002)), put(ring([0, 0, 0], 0.011, 0.004), [0, 0.042, -0.006], [PI / 2, 0, 0])), at) },
      ],
    };
  },
  bow: (who, { color, trim }, cloth) => {
    const at = front(cloth, 0, who.f.neck - 0.055, 0.014);
    return { parts: [{ color, on: 'chest', fine: 0.55, layer: 5, shape: put(join(mirror(boxed(grow(limb([0.012, 0, 0], [0.058, 0, 0], 0.012, 0.031), (_x, y, z) => -0.55 * abs(z) + 0.003 * cos(y * 210)), [0, -0.05, -0.05], [0.1, 0.05, 0.05]))), at) }, { color: trim, on: 'chest', fine: 0.45, layer: 5, shape: put(brick([0, 0, 0.004], [0.013, 0.015, 0.012], 0.008), at) }] };
  },
} satisfies Record<string, Make>;
