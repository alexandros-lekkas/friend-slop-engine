/** What somebody looks like, in a few plain words, checked before anybody is made from it. */
import type { Manner } from './acts.ts';
import { WARDROBE, type Name, type Worn } from './names.ts';


/** One piece of clothing: which, and its colours as `#rrggbb`. What is left out gets a colour that suits it. */
export interface Wear<K extends string = string> { kind: K; color?: string; trim?: string }
export interface Cloth<K extends string = string> extends Wear<K> { print?: Name<'print'> }

/** A person in plain words. JSON, so it can be saved and sent. Everything but `build` may be left out. */
export interface Looks {
  build: Name<'build'> | readonly [Name<'build'>, Name<'build'>, number];
  /** Against the usual size, 0.85 to 1.15. */
  tall?: number;
  skin?: string;
  hair?: { kind: Name<'hair'>; color?: string };
  beard?: Name<'beard'>;
  top?: Cloth<Name<'top'>>;
  bottom?: Cloth<Name<'bottom'>>;
  shoes?: Wear<Name<'shoes'>>;
  hat?: Cloth<Name<'hat'>>;
  glasses?: Wear<Name<'glasses'>>;
  extras?: readonly Wear<Name<'extras'>>[];
  /** How they make their gestures. */
  manner?: Partial<Manner>;
}

const DYES: Record<string, readonly [string, string]> = {
  vest: ['#dad8d4', '#a9a7a2'], tee: ['#d9d5cc', '#c4bfb4'], shirt: ['#8cd5d0', '#46505a'], jumper: ['#a8473f', '#8c3833'], hoodie: ['#5d7fa3', '#f1efe9'], jacket: ['#46618c', '#e9e4d8'], raincoat: ['#d8992f', '#e2d8c4'], dress: ['#ffe0c9', '#d95580'],
  shorts: ['#5c6f86', '#e9e4d8'], cargo: ['#a08a66', '#5e3d28'], trousers: ['#5a5148', '#4a3024'], jeans: ['#41587c', '#5e3d28'], joggers: ['#54585f', '#3d4046'], dungarees: ['#46618c', '#c9a24d'], skirt: ['#b4505a', '#8c3833'],
  trainers: ['#f1efe9', '#e4574d'], canvas: ['#c7443d', '#f1efe9'], boots: ['#7a4d33', '#c9a274'], walkers: ['#6d5f4c', '#2b2a2a'], sandals: ['#6b5049', '#c9b594'], barefoot: ['#ffffff', '#ffffff'],
  cap: ['#33698a', '#33698a'], backwards: ['#c26a35', '#c26a35'], beanie: ['#33406f', '#3d4c82'], straw: ['#e0c48e', '#7a4032'], bucket: ['#a8987a', '#8b7b67'], visor: ['#f3f3f1', '#e2e0da'], headband: ['#a5e02c', '#a5e02c'], helmet: ['#e7c23c', '#3a3d43'],
  round: ['#3b342e', '#3b342e'], square: ['#2c2b2d', '#2c2b2d'], sun: ['#2c2b2d', '#262c31'], up: ['#2c2b2d', '#3b4850'],
  backpack: ['#8f5d51', '#66413a'], hipbag: ['#8c7d5b', '#6b5d43'], camera: ['#333336', '#48484c'], scarf: ['#c04a3e', '#efe2c8'], watch: ['#3a3d43', '#4fc79a'], whistle: ['#4a3b34', '#b9bcc0'], bow: ['#c23b4b', '#9c2c3b'],
};
/** Its colours, chosen or usual. */
export const dye = (wear: Cloth | undefined, print?: string): { color: string; trim: string; print?: string } => {
  const [color, trim] = DYES[wear?.kind ?? ''] ?? ['#ffffff', '#ffffff'];
  return { color: wear?.color ?? color, trim: wear?.trim ?? (wear?.color ? shadeOf(wear.color, trim, color) : trim), print: wear?.print ?? print };
};
/** A trim nobody chose: the usual one where it is a colour of its own, else a little darker than the cloth. */
const shadeOf = (color: string, trim: string, usual: string) => (['#5e3d28', '#4a3024'].includes(trim) || trim === '#f1efe9' ? trim : trim === usual ? color : darker(color));
const darker = (c: string) => `#${[1, 3, 5].map((i) => Math.round(parseInt(c.slice(i, i + 2), 16) * 0.8).toString(16).padStart(2, '0')).join('')}`;
/** What a shape is made from: how tall they are and how they move is not in it, so it is not made twice. */
export const shapeOf = ({ manner: _, tall: __, ...looks }: Looks): Looks => looks;
export const SKIN = '#c79a7a';
export const HAIR_COLOR = '#5a4038';

const known = (what: Worn, kind: string): void => {
  if (!(WARDROBE[what] as readonly string[]).includes(kind)) throw new Error(`There is no ${what} "${kind}". Use one of: ${WARDROBE[what].join(', ')}.`);
};
/** Says what is wrong with a description before a worker chokes on it. */
export function check(looks: Looks): Looks {
  if (!looks || !looks.build) throw new Error(`A person needs at least a build: ${WARDROBE.build.join(', ')}.`);
  for (const name of typeof looks.build === 'string' ? [looks.build] : looks.build.slice(0, 2)) known('build', String(name));
  if (looks.beard) known('beard', looks.beard);
  for (const what of ['hair', 'top', 'bottom', 'shoes', 'hat', 'glasses'] as const) { const it = looks[what]; if (it) known(what, it.kind); }
  for (const e of looks.extras ?? []) known('extras', e.kind);
  for (const w of [looks.top, looks.bottom, looks.hat]) if (w?.print) known('print', w.print);
  if (looks.tall !== undefined && !(looks.tall >= 0.7 && looks.tall <= 1.3)) throw new Error(`tall is ${looks.tall}. It says how tall somebody is against the usual, from 0.7 to 1.3.`);
  const colors = [looks.skin, looks.hair?.color, ...[looks.top, looks.bottom, looks.shoes, looks.hat, looks.glasses, ...(looks.extras ?? [])].flatMap((w) => [w?.color, w?.trim])];
  for (const c of colors) if (c !== undefined && !/^#[0-9a-f]{6}$/i.test(c)) throw new Error(`"${c}" is no colour a person can wear. Write it as #rrggbb.`);
  return looks;
}
