/** People nobody has met: the same seed always gives the same person, on every computer. */
import { rng } from '../play/rng.ts';
import type { Manner } from './acts.ts';
import type { Name } from './names.ts';
import type { Looks } from './looks.ts';

const SKINS = ['#f3cdb0', '#e8b896', '#dba882', '#c99470', '#b97f58', '#a06a45', '#85532f', '#6b4329', '#553421'];
/** Hair that goes with the skin: what is pale stays with pale. */
const HAIRS = ['#1f1714', '#2f211b', '#46291f', '#5b382a', '#7a4a2c', '#96452a', '#b98048', '#d9b45c'], GREY = ['#8c8a88', '#b3b4b6', '#dad6d1'];
/** Colours that are worn together: two for the top, the bottom, the shoes, and one that stands out. */
const SETS = [
  ['#3f7f8c', '#f1e6cf', '#3d4a5c', '#f1efe9', '#e4774d'], ['#c9583e', '#f3e3c0', '#41587c', '#6d4a33', '#f0b64a'], ['#e3ab3d', '#8c4a26', '#4b5a3c', '#5e382a', '#c7443d'],
  ['#6f8f5a', '#efe7d0', '#7a684f', '#5a3a2c', '#e8b23f'], ['#4a5f94', '#e9edf2', '#3a3d43', '#f1efe9', '#e0554f'], ['#d9728a', '#fbe9e4', '#46618c', '#f1efe9', '#4fa79a'],
  ['#2f3440', '#e4574d', '#5a5f68', '#f1efe9', '#e4574d'], ['#efe7d8', '#33507f', '#33507f', '#7a4d33', '#c04a3e'], ['#7a5a94', '#f0e2c8', '#3f434b', '#c7b7dd', '#e9a63a'],
  ['#8cc4b8', '#2f5b62', '#8a7150', '#efe7d8', '#e4774d'], ['#a8473f', '#efe2c8', '#2f3b4d', '#4a3024', '#d8a23c'], ['#dad8d4', '#5b6b7a', '#4d6b57', '#6d5f4c', '#d9728a'],
] as const;

export function someone(seed: string | number): Looks & { build: readonly [Name<'build'>, Name<'build'>, number] } {
  const r = rng(`person ${seed}`), [main, second, low, shoe, accent] = r.pick(SETS);
  const a = r.weigh({ regular: 4, slight: 3, tall: 3, small: 3, broad: 2, strong: 1.4, stout: 1.6, big: 1 });
  // Between two bodies there is always another one. Never quite halfway from one end to the other, or everybody would be alike.
  const b = r.pick((['regular', 'slight', 'tall', 'small', 'broad', 'stout'] as const).filter((n) => n !== a));
  const skin = r.pick(SKINS), pale = SKINS.indexOf(skin), old = r.chance(0.16);
  const color = old ? r.pick(GREY) : r.pick(HAIRS.slice(0, pale < 3 ? 8 : pale < 5 ? 5 : 3));
  const hat = r.chance(0.34) ? r.weigh({ cap: 4, backwards: 3, beanie: 4, straw: 2, bucket: 2, visor: 1, headband: 1.5 }) : undefined;
  // Under a hat only hair that leaves room for one.
  const hair = hat ? r.weigh({ buzz: 1, short: 5, curls: 2, bob: 1.5, long: 1.5 }) : old ? r.weigh({ short: 3, parted: 3, balding: 4, bun: 2, curls: 2, bob: 1 }) : r.weigh({ buzz: 1, short: 3, parted: 3, spiky: 2, curls: 3, afro: 2, bob: 3, long: 3, ponytail: 3, bun: 3 });
  const falls = hair === 'long' || hair === 'bob', heavy = a === 'big' || a === 'stout' || a === 'strong' || a === 'broad';
  const beard = !falls && hair !== 'ponytail' && hair !== 'bun' && r.chance(heavy ? 0.4 : 0.22) ? r.weigh({ full: 3, moustache: 2, goatee: 2 }) : undefined;
  const top = r.weigh({ tee: 5, shirt: 3, jumper: 3, hoodie: falls ? 0 : 3, jacket: 1.5, vest: 1, raincoat: 0.7, dress: beard ? 0 : 1.6 });
  const print = top === 'dress' ? r.pick(['garden', 'dots', 'plain', 'checks'] as const)
    : top === 'shirt' ? r.pick(['palms', 'checks', 'stars', 'plain', 'fruit'] as const)
      : top === 'tee' ? r.pick(['plain', 'stripes', 'sun', 'plain', 'fade', 'hoops', 'fruit'] as const)
        : top === 'jumper' ? r.pick(['hoops', 'band', 'plain'] as const) : top === 'vest' ? r.pick(['number', 'plain', 'stripes'] as const) : 'plain';
  const cold = top === 'jacket' || top === 'raincoat' || top === 'jumper' || hat === 'beanie';
  const bottom = cold ? r.weigh({ trousers: 3, jeans: 4, joggers: 1.5, skirt: beard || top !== 'jumper' ? 0 : 1 }) : r.weigh({ shorts: 4, cargo: 2, trousers: 1, jeans: 3, joggers: 2, dungarees: top === 'tee' ? 2 : 0, skirt: beard || top === 'vest' ? 0 : 1 });
  const shoes = cold ? r.weigh({ boots: 3, canvas: 2, walkers: 2, trainers: 2 }) : r.weigh({ trainers: 4, canvas: 4, sandals: 1, walkers: 1 });
  const glasses = r.chance(0.24) ? r.weigh({ round: 3, square: 3, sun: hat ? 1.5 : 2 }) : undefined;
  const more: NonNullable<Looks['extras']>[number][] = [];
  if (!falls && top !== 'hoodie' && r.chance(0.2)) more.push({ kind: 'backpack', color: accent });
  else if (top !== 'raincoat' && top !== 'jacket' && bottom !== 'dungarees' && bottom !== 'skirt' && r.chance(0.12)) more.push({ kind: 'hipbag', color: accent });
  if (cold && top !== 'raincoat' && r.chance(0.25)) more.push({ kind: 'scarf', color: accent });
  if (r.chance(0.22)) more.push({ kind: 'watch' });
  const manner: Partial<Manner> = {
    big: r.near(1, 0.3), high: r.near(0.95, 0.15), quick: r.near(1, 0.3), rounds: r.int(2, 4), stoop: old ? 0.16 : r.near(0, 0.1),
    free: old ? 'back' : r.pick(['', '', 'run', 'hip', 'elbow', 'both', 'pocket'] as const), legs: old ? '' : r.pick(['', '', '', 'run', 'jump', 'roll', 'bob'] as const), counts: old ? 2 : 1,
  };
  return {
    build: [a, b, Math.round(r() * 45) / 100], tall: Math.round((r.near(1, 0.06)) * 100) / 100, skin, hair: { kind: hair, color }, ...(beard && { beard }),
    top: { kind: top, color: main, trim: second, print }, ...(top !== 'dress' && { bottom: { kind: bottom, color: bottom === 'jeans' || bottom === 'dungarees' ? r.pick(['#41587c', '#56708f', '#33415c', '#6b7f95']) : low } }),
    shoes: { kind: shoes, color: shoes === 'boots' || shoes === 'walkers' ? r.pick(['#5a3a2c', '#7a4d33', '#4a3a34', '#66564a']) : shoe, ...(shoes === 'trainers' && { trim: accent }) },
    ...(hat && { hat: { kind: hat, ...(hat !== 'straw' && { color: accent }) } }), ...(glasses && { glasses: { kind: glasses } }), ...(more.length && { extras: more }), manner,
  };
}
