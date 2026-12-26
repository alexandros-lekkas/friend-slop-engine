// Where everything in the garden stands, and what bodies bump into. Numbers only: no Three.js, no page.
// To add a kind of thing: say here how solid it is, put it in THINGS, and give it a shape in garden.ts.
import { Solids, rng } from 'friend-slop-engine';

/** Half the width of the garden, wall to wall, in metres. x grows to the left when you look along +z; y is up. */
export const HALF = 25;
export const WALL = 3.2;
/** The terrace at the far end: its height, its front edge and half its width. */
export const TERRACE = { y: 1.2, z: 15.5, half: 11 };
const STEPS = 4;

export type Kind = 'cypress' | 'orange' | 'lamp' | 'bench' | 'hedge' | 'pot' | 'flowers' | 'column';
export interface Thing { kind: Kind; x: number; z: number; y: number; yaw: number; size: number }

export const THINGS: Thing[] = [];
const put = (kind: Kind, x: number, z: number, yaw = 0, size = 1, y = 0) => void THINGS.push({ kind, x, z, y, yaw, size });

// The same seed gives the same garden in every browser. Math.random would not.
const luck = rng('garden');
for (let i = 0; i < 9; i++) for (const side of [-1, 1]) {
  put('cypress', side * luck.range(22.2, 22.9), -21.5 + i * 5.1, luck.range(0, 6), luck.range(0.85, 1.25));
  if (Math.abs(i - 4) > 1) put('cypress', -21.5 + i * 5.1, -luck.range(22.2, 22.9), luck.range(0, 6), luck.range(0.85, 1.25));
}
for (const x of [-1, 1]) for (const z of [-1, 1]) {
  for (const [a, b] of [[8.5, 13.5], [14.5, 13], [18.5, 8], [13, 7]]) put('orange', x * (a + luck.near(0, 0.6)), z * b * (z > 0 ? 0.85 : 1) + luck.near(0, 0.5), luck.range(0, 6), luck.range(0.85, 1.15));
  for (const n of [9, 14, 19]) { put('lamp', x * 2.6, z * n * (z > 0 ? 0.72 : 1)); if (n < 19) put('lamp', x * n, z * 2.6, Math.PI / 2); }
  put('bench', x * 6.6, z * 6.6, Math.atan2(-x, -z));
  put('hedge', x * 11.5, z * 3.6, 0, 5);
  for (let n = 0; n < 4; n++) put('flowers', x * (5.2 + n * 2.6), z * 4.7, luck.range(0, 6), luck.range(0.8, 1.2));
  put('pot', x * 2.7, z * 7.3, 0, 1);
}
for (const x of [-1, 1]) put('hedge', x * 3.6, -11.5, Math.PI / 2, 5);
for (const x of [-9, -5.4, 5.4, 9]) for (const z of [17.5, 22.5]) put('column', x, z, 0, 1, TERRACE.y);
for (const x of [-10, -3.4, 3.4, 10]) put('pot', x, TERRACE.z + 0.9, 0, 1.1, TERRACE.y);

/** Where a star may appear. */
export const SPOTS: [x: number, y: number, z: number][] = [
  [0, 0, -20], [0, 0, 11], [17, 0, 0], [-17, 0, 0], [10, 0, -10], [-10, 0, -10], [10, 0, 10], [-10, 0, 10],
  [19, 0, -17], [-19, 0, -17], [19.5, 0, 12], [-19.5, 0, 12], [11.5, 0.95, 3.6], [-11.5, 0.95, -3.6], [3.6, 0.95, -11.5],
  [0, TERRACE.y, 20], [7.2, TERRACE.y, 20], [-7.2, TERRACE.y, 20], [6, 0, -18], [-6, 0, -18], [5, 0, 5.4], [-5, 0, -5.4], [17, 0, -6], [-17, 0, 5],
];

export const SOLIDS = new Solids();
for (const s of [-1, 1]) {
  SOLIDS.box({ x: s * HALF, z: 0, w: 1, d: HALF * 2, y1: WALL });
  SOLIDS.box({ x: 0, z: s * HALF, w: HALF * 2, d: 1, y1: WALL });
}
SOLIDS.round({ x: 0, z: 0, r: 3, y1: 0.6 });
SOLIDS.round({ x: 0, z: 0, r: 0.5, y1: 2.2 });
SOLIDS.box({ x: 0, z: (TERRACE.z + HALF) / 2, w: TERRACE.half * 2, d: HALF - TERRACE.z, y1: TERRACE.y });
export const STAIRS = Array.from({ length: STEPS - 1 }, (_, i) => ({ y: (TERRACE.y / STEPS) * (i + 1), z: TERRACE.z - (STEPS - 1 - i) * 0.4 }));
for (const s of STAIRS) SOLIDS.box({ x: 0, z: (s.z + TERRACE.z) / 2, w: 5, d: TERRACE.z - s.z, y1: s.y });
for (const { kind, x, z, y, yaw, size } of THINGS) {
  if (kind === 'cypress') SOLIDS.round({ x, z, r: 0.6 * size, y1: 7 });
  if (kind === 'orange') SOLIDS.round({ x, z, r: 0.22, y1: 3 });
  if (kind === 'lamp') SOLIDS.round({ x, z, r: 0.12, y1: 3 });
  if (kind === 'column') SOLIDS.round({ x, z, r: 0.28, y0: y, y1: y + 3 });
  if (kind === 'pot') SOLIDS.round({ x, z, r: 0.42 * size, y0: y, y1: y + 0.7 * size });
  if (kind === 'bench') SOLIDS.box({ x, z, w: 1.9, d: 0.6, y1: 0.48, yaw });
  if (kind === 'hedge') SOLIDS.box({ x, z, w: size, d: 0.9, y1: 0.95, yaw });
}
