import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ACT_NAMES, ACTS } from '../src/people/acts.ts';
import { CAST, CAST_NAMES } from '../src/people/cast.ts';
import { FEELING_NAMES, FEELINGS } from '../src/people/feelings.ts';
import { check, type Looks } from '../src/people/looks.ts';
import { Motion, type Moves, type Stance } from '../src/people/motion.ts';
import { mould, type Mould } from '../src/people/mould.ts';
import { looksOf } from '../src/people/people.ts';
import { someone } from '../src/people/random.ts';
import { FOOT } from '../src/people/bones.ts';

/** So coarse that one takes a seventh of a second. */
const COARSE = { cell: 0.045, errors: [0.004, 0.01, 0.02], shade: false };
const sound = (m: Mould, name: string) => {
  const points = m.position.length / 3;
  expect(points, name).toBeGreaterThan(400);
  expect(m.position.every(Number.isFinite), name).toBe(true);
  const box = new THREE.Box3().setFromArray(m.position), size = box.getSize(new THREE.Vector3());
  // Feet on the ground, the middle in the middle, and nothing further out than a hat or a hand.
  expect(Math.abs(box.min.y), name).toBeLessThan(0.04);
  expect(size.y, name).toBeGreaterThan(1);
  expect(size.y, name).toBeLessThan(2);
  expect(size.x, name).toBeLessThan(1.5);
  expect(size.z, name).toBeLessThan(1);
  expect(Math.abs(box.min.x + box.max.x), name).toBeLessThan(0.12);
  let off = 0, bone = 0;
  for (let i = 0; i < points; i++) {
    let sum = 0;
    for (let k = 0; k < 4; k++) { sum += m.weight[i * 4 + k]; bone = Math.max(bone, m.bone[i * 4 + k]); }
    if (sum !== 255) off++;
  }
  expect(off, name).toBe(0);
  expect(bone, name).toBeLessThan(m.pivots.length);
  expect(m.lists.length).toBe(3);
  for (const list of m.lists) { expect(list.length % 3).toBe(0); expect(list.every((i) => i < points), name).toBe(true); }
  expect(m.lists[2].length, name).toBeLessThanOrEqual(m.lists[0].length);
  expect([m.eyes.x, m.eyes.y, m.eyes.z, m.chart.chin].every(Number.isFinite), name).toBe(true);
};

describe('the cast', () => {
  it.each(CAST_NAMES)('%s is whole', (name) => sound(mould(CAST[name], COARSE), name), 30000);
  it('has at least ten, and no two in the same clothes', () => {
    expect(CAST_NAMES.length).toBeGreaterThanOrEqual(10);
    expect(new Set(CAST_NAMES.map((n) => JSON.stringify([CAST[n].build, CAST[n].top, CAST[n].hair]))).size).toBe(CAST_NAMES.length);
  });
});

describe('strangers', () => {
  it('are always the same for the same number, and others for another', () => {
    expect(someone(7)).toEqual(someone(7));
    expect(new Set(Array.from({ length: 200 }, (_, i) => JSON.stringify(someone(i)))).size).toBe(200);
  });
  it('are all whole', () => { for (let seed = 0; seed < 200; seed++) sound(mould(check(someone(seed)), COARSE), `stranger ${seed}`); }, 240000);
});

describe('a description', () => {
  it('says what is wrong with it', () => {
    expect(() => looksOf('nobody' as never)).toThrow(/jogger/);
    expect(() => looksOf({ build: 'tall', top: { kind: 'cape' } } as unknown as Looks)).toThrow(/cape[\s\S]*hoodie/);
  });
  it('makes the same shape every time', () => {
    const [a, b] = [0, 1].map(() => mould(CAST.painter, COARSE));
    expect(a.position).toEqual(b.position);
    expect(a.lists).toEqual(b.lists);
  }, 20000);
});

const body = (o: Partial<Moves> = {}): Moves => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, ...o });
const STANCE: Stance = { air: false, low: false, glide: false, down: false, faces: 'way', talks: 0 };
const well = (m: Motion) => m.rig.bones.every((b) => b.matrixWorld.elements.every(Number.isFinite));

describe('movement', () => {
  const jogger = mould(CAST.jogger, COARSE), step = 1 / 60;
  it.each([[1.6, 0], [4.6, 0], [7.4, 0], [1.6, Math.PI], [2.5, Math.PI / 2]])('feet do not slide at %f m/s, going %f from where they look', (speed, way) => {
    const m = new Motion(jogger, 0.3), b = body({ vx: Math.sin(way) * speed, vz: Math.cos(way) * speed }), at = new THREE.Vector3(), before = [new THREE.Vector3(), new THREE.Vector3()], down = [false, false];
    let slid = 0, planted = 0, highest = 0;
    for (let i = 0; i < 360; i++) {
      b.x += b.vx * step; b.z += b.vz * step;
      m.update(step, b, { ...STANCE, faces: way ? 'look' : 'way' });
      for (const s of [0, 1]) {
        // An ankle in the world: the body's place, turned by the way it faces.
        at.copy(m.rig.at[FOOT + s]).applyAxisAngle(new THREE.Vector3(0, 1, 0), m.heading).add(new THREE.Vector3(b.x, 0, b.z));
        highest = Math.max(highest, at.y);
        const flat = at.y < jogger.pivots[FOOT][1] + 0.004;
        if (i > 120 && flat && down[s]) { planted++; slid += Math.hypot(at.x - before[s].x, at.z - before[s].z); }
        down[s] = flat;
        before[s].copy(at);
      }
    }
    expect(planted).toBeGreaterThan(15);
    // Metres a second under a foot that stands, against how fast the body goes.
    expect(slid / (planted * step) / speed).toBeLessThan(0.08);
    expect(highest).toBeLessThan(0.75);
  });
  it('nothing breaks in any emote, standing, sitting, carrying or cut short', () => {
    for (const act of ACT_NAMES) for (const more of [{}, { sit: 0.45 }, { hold: { how: 'both', wide: 0.4, tall: 0.3, deep: 0.3 } }, { hold: { how: 'hand', wide: 0.1, tall: 0.5, deep: 0.1 } }] as Partial<Stance>[]) {
      const m = new Motion(jogger, 0.6), b = body();
      for (let i = 0; i < 60; i++) { if (i === 5) m.does(act); if (i === 50) m.does(undefined); m.update(step, b, { ...STANCE, ...more }); expect(well(m), act).toBe(true); }
    }
  });
  it('falls, lies, gets up, jumps and lands, and survives a page that slept', () => {
    const m = new Motion(jogger, 0.1), b = body({ vz: 3 });
    for (let i = 0; i < 400; i++) {
      const air = i > 300 && i < 340;
      b.y = air ? 0.4 : 0; b.vy = air ? (320 - i) * 0.16 : 0;
      m.update(i % 97 ? step : 3, b, { ...STANCE, down: i > 40 && i < 160, air });
      expect(well(m)).toBe(true);
      if (i === 150) expect(m.lying).toBeGreaterThan(0.6);
    }
    expect(m.lying).toBeLessThan(0.1);
  });
});

it('every emote and every face has what it needs', () => {
  for (const act of ACT_NAMES) { expect(ACTS[act].pose).toBeTypeOf('function'); if (ACTS[act].face) expect(FEELING_NAMES).toContain(ACTS[act].face); }
  for (const name of FEELING_NAMES) expect(Object.values(FEELINGS[name]).every(Number.isFinite), name).toBe(true);
});
