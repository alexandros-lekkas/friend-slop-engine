import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BODY_TRACKS, Chase, FirstPerson, Paths, Solids, Tape, ThirdPerson, Tilt, Wanderers, buttons, crouching, exact, feel, fit, idleInput, jostle, newBody, rng, sliding, standing, walk, wish, type Body, type Input, type WalkOptions } from '../src/play/index.ts';

const B = buttons({ jump: { keys: ['Space'], pad: 0 }, sprint: { keys: ['ShiftLeft'], pad: 10 }, crouch: { keys: ['KeyC'] }, use: { keys: ['KeyE', 'Click'], pad: 2 } });
const O: WalkOptions = { speed: 4, sprint: 7, jump: 1.1, crouch: 2, slide: true, buttons: B };
const go = (mx: number, mz: number, bits = 0): Input => ({ mx, mz, yaw: 0, pitch: 0, buttons: bits });
const run = (b: Body, input: Input | ((i: number) => Input), s: Solids, ticks: number, o = O, dt = 1 / 60) => {
  for (let i = 0; i < ticks; i++) walk(b, typeof input === 'function' ? input(i) : input, s, o, dt);
  return b;
};
const settled = (s: Solids, x = 0, z = 0, y = 0) => run(newBody(0, x, y, z), idleInput(), s, 5);

describe('buttons', () => {
  it('gives every button a bit of its own', () => {
    expect([B.bit.jump, B.bit.sprint, B.bit.crouch, B.bit.use]).toEqual([1, 2, 4, 8]);
    const now = go(0, 0, B.of('jump', 'use'));
    expect(B.down(now, 'use')).toBe(true);
    expect(B.down(now, 'sprint')).toBe(false);
    expect(B.pressed(now, go(0, 0, B.of('use')), 'jump')).toBe(true);
    expect(B.pressed(now, go(0, 0, B.of('use')), 'use')).toBe(false);
  });
  it('takes 30 and stays positive, refuses 31, and explains wrong key names', () => {
    const many = (n: number) => buttons(Object.fromEntries(Array.from({ length: n }, (_, i) => [`b${i}`, { keys: [] }])));
    const all = many(30);
    expect(all.of(...all.names)).toBe(2 ** 30 - 1);
    expect(() => many(31)).toThrow(/only 30/);
    expect(() => buttons({ use: { keys: ['e'] } })).toThrow(/KeyE/);
    expect(() => buttons({ use: { keys: ['1'] } })).toThrow(/Digit1/);
  });
  it('turns a world direction back into ahead and side', () => {
    const yaw = 0.8, [ahead, side] = [0.6, 0.3];
    const w = wish({ mx: Math.sin(yaw) * ahead - Math.cos(yaw) * side, mz: Math.cos(yaw) * ahead + Math.sin(yaw) * side, yaw, pitch: 0, buttons: 0 });
    expect(w.ahead).toBeCloseTo(ahead);
    expect(w.side).toBeCloseTo(side);
  });
});

describe('exact and rng', () => {
  it('is close to Math', () => {
    for (let x = -20; x < 20; x += 0.37) {
      expect(exact.sin(x)).toBeCloseTo(Math.sin(x), 9);
      expect(exact.cos(x)).toBeCloseTo(Math.cos(x), 9);
      expect(exact.exp(x) / Math.exp(x)).toBeCloseTo(1, 12);
      expect(exact.atan2(x, 3)).toBeCloseTo(Math.atan2(x, 3), 9);
      expect(exact.atan2(3, x)).toBeCloseTo(Math.atan2(3, x), 9);
    }
    expect(exact.angleBetween(3, -3)).toBeCloseTo(2 * Math.PI - 6);
  });
  it('gives the same row for the same seed', () => {
    const [a, b] = [rng('map'), rng('map')];
    const row = Array.from({ length: 5 }, a);
    expect(Array.from({ length: 5 }, b)).toEqual(row);
    const at = a.state, next = a();
    a.state = at;
    expect(a()).toBe(next);
    expect(rng(7).fork('trees')()).not.toBe(rng(7).fork('rocks')());
    const r = rng(1);
    for (let i = 0; i < 500; i++) {
      expect(r.int(1, 6)).toBeGreaterThanOrEqual(1);
      expect(r.int(1, 6)).toBeLessThanOrEqual(6);
      expect(Math.abs(r.near(5, 2) - 5)).toBeLessThanOrEqual(2);
    }
    expect(r.shuffle([1, 2, 3, 4]).sort()).toEqual([1, 2, 3, 4]);
    expect(r.weigh({ never: 0, always: 1 })).toBe('always');
  });
});

describe('solids', () => {
  it('pushes out of boxes, turned boxes and posts', () => {
    const s = new Solids();
    s.box({ x: 0, z: 0, w: 4, d: 0.2, y1: 3 });
    const b = { x: 0.5, y: 0, z: 0.2 };
    expect(s.push(b, 0.35)).toEqual({ x: 0, z: 1 });
    expect(b.z).toBeCloseTo(0.45);
    s.box({ x: 20, z: 0, w: 4, d: 0.2, y1: 3, yaw: Math.PI / 2 });
    // Turned a quarter, it is long along z.
    expect(s.fits(20, 0, 1.8, 0.1)).toBe(false);
    expect(s.fits(21.8, 0, 0, 0.1)).toBe(true);
    s.round({ x: 40, z: 0, r: 0.5, y1: 3 });
    const p = { x: 40.6, y: 0, z: 0 };
    s.push(p, 0.35);
    expect(p.x).toBeCloseTo(40.85);
  });
  it('turns a box the way Three.js does', () => {
    const s = new Solids(), yaw = 0.5;
    s.box({ x: 0, z: 0, w: 6, d: 0.4, y1: 2, yaw });
    const end = new THREE.Vector3(2.9, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    expect(s.fits(end.x, 0, end.z, 0.05)).toBe(false);
    expect(s.fits(end.x, 0, -end.z, 0.05)).toBe(true);
  });
  it('sees past low things, through glass and open doors, and not through walls or hills', () => {
    const s = new Solids();
    const [a, b] = [{ x: 0, y: 1.5, z: -9 }, { x: 0.3, y: 1.5, z: 9 }];
    s.box({ x: 0, z: 0, w: 20, d: 0.1, y1: 1 });
    expect(s.clear(a, b)).toBe(true);
    s.box({ x: 0, z: 2, w: 20, d: 0.1, y1: 3, glass: true });
    expect(s.clear(a, b)).toBe(true);
    expect(s.ray(a, b)).toBeCloseTo((2 - 0.05 + 9) / 18);
    const door = s.box({ x: 0, z: 4, w: 2, d: 0.1, y1: 3, tag: 'door' });
    expect(s.clear(a, b)).toBe(false);
    expect(s.hit(a, b, (o) => !o.glass)?.solid.tag).toBe('door');
    s.set(door, false);
    expect(s.clear(a, b)).toBe(true);
    s.set(door, true);
    s.move(door, { x: 5 });
    expect(s.clear(a, b)).toBe(true);
    s.move(door, { x: 0 });
    expect(s.clear(a, b)).toBe(false);
    s.remove(door);
    expect(s.clear(a, b)).toBe(true);
    expect(s.count).toBe(2);
    s.ground((_, z) => 3 * exact.exp(-z * z));
    expect(s.clear(a, b)).toBe(false);
  });
  it('agrees with looking at every solid, for thousands of random lines', () => {
    const s = new Solids(), r = rng(3), all: Parameters<Solids['box']>[0][] = [];
    for (let i = 0; i < 300; i++) {
      const b = { x: r.range(-50, 50), z: r.range(-50, 50), w: r.range(0.1, 6), d: r.range(0.1, 6), y1: r.range(0.5, 4), yaw: r.range(0, 6) };
      s.box(b);
      all.push(b);
    }
    // One huge square holds everything: no grid to go wrong.
    const plain = new Solids(1000);
    for (const b of all) plain.box(b);
    for (let i = 0; i < 3000; i++) {
      const p = () => ({ x: r.range(-60, 60), y: r.range(0, 4), z: r.range(-60, 60) });
      const [a, b, pad] = [p(), p(), r.pick([0, 0.2, 1])];
      expect(s.ray(a, b, pad)).toBe(plain.ray(a, b, pad));
      expect(s.floor(a.x, a.z, a.y)).toBe(plain.floor(a.x, a.z, a.y));
      const [c, d] = [{ ...a }, { ...a }];
      s.push(c, 0.35);
      plain.push(d, 0.35);
      expect(c).toEqual(d);
    }
  });
  it('copes with 5,000 solids', () => {
    const s = new Solids(), r = rng(5);
    for (let i = 0; i < 5000; i++) s.box({ x: r.range(-200, 200), z: r.range(-200, 200), w: r.range(0.3, 4), d: r.range(0.3, 4), y1: 3, yaw: r.range(0, 3) });
    const people = Array.from({ length: 50 }, (_, i) => newBody(i, r.range(-190, 190), 0, r.range(-190, 190)));
    const start = process.cpuUsage().user;
    for (let t = 0; t < 60; t++) for (const p of people) walk(p, go(0.7, 0.7, B.bit.sprint), s, O);
    const ms = (process.cpuUsage().user - start) / 1000 / 60;
    // 50 bodies, one tick. Usually well below 1 ms: a wide margin for a busy machine.
    expect(ms).toBeLessThan(6);
  });
  it('says what is wrong with a box', () => {
    expect(() => new Solids().box({ x: 0, z: 0, w: 1, d: 1, y0: 2, y1: 1 })).toThrow(/y1 above y0/);
    expect(() => new Solids().round({ x: 0, z: 0, r: 0, y1: 1 })).toThrow(/r must be/);
  });
});

describe('walk', () => {
  it('does the same twice, and nearly the same at 30, 60 and 144 ticks', () => {
    const s = new Solids();
    s.box({ x: 0, z: 9, w: 4, d: 0.2, y1: 3, yaw: 0.4 });
    const play = (rate: number, jump = 0) => run(newBody(), (i) => (i / rate < 1.5 ? go(0.2, 0.9, B.bit.sprint) : i / rate < 2 ? go(-1, 0, jump) : go(0, 0)), s, rate * 3, O, 1 / rate);
    expect(play(60, B.bit.jump)).toEqual(play(60, B.bit.jump));
    // Speeding up and stopping in the open are exact.
    const open = (rate: number) => run({ ...newBody(), feet: 1 }, (i) => (i < rate ? go(0, 1) : go(0, 0)), new Solids(), rate * 2, O, 1 / rate);
    expect(open(30).z).toBeCloseTo(open(60).z, 9);
    expect(open(144).z).toBeCloseTo(open(60).z, 9);
    expect(Math.abs(play(30).x - play(144).x)).toBeLessThan(0.15);
    expect(open(60).z).toBeCloseTo(4, 0);
  });
  it('jumps as high as it says at any rate, lower when let go early', () => {
    const top = (rate: number, hold: number) => {
      const b = settled(new Solids());
      let high = 0;
      for (let i = 0; i < rate; i++) { walk(b, go(0, 0, i / rate < hold ? B.bit.jump : 0), new Solids(), O, 1 / rate); high = Math.max(high, b.y); }
      expect(b.y).toBe(0);
      expect(standing(b)).toBe(true);
      return high;
    };
    expect(top(240, 1)).toBeCloseTo(1.1, 2);
    expect(top(60, 1)).toBeCloseTo(1.1, 1);
    expect(top(30, 1)).toBeGreaterThan(1.05);
    expect(top(60, 0.05)).toBeLessThan(0.9);
  });
  it('jumps a moment after the edge and a moment before the ground, and not in mid-air', () => {
    const s = new Solids();
    s.box({ x: 0, z: 0, w: 4, d: 4, y0: 0, y1: 2 });
    const edge = (late: number) => {
      const b = settled(s, 0, 1, 2);
      while (standing(b)) walk(b, go(0, 1), s, O);
      run(b, go(0, 1), s, late);
      walk(b, go(0, 1, B.bit.jump), s, O);
      return b.vy > 0;
    };
    expect([edge(3), edge(20)]).toEqual([true, false]);
    const flat = new Solids();
    const early = (y: number) => {
      const b = newBody(0, 0, y, 0);
      b.vy = -5;
      walk(b, go(0, 0, B.bit.jump), flat, O);
      let jumped = false;
      for (let i = 0; i < 40; i++) { walk(b, go(0, 0), flat, O); jumped ||= b.vy > 0; }
      return jumped;
    };
    expect([early(0.4), early(3)]).toEqual([true, false]);
    // Held down it jumps once.
    const b = settled(flat);
    let jumps = 0;
    for (let i = 0; i < 200; i++) { const was = b.vy; walk(b, go(0, 0, B.bit.jump), flat, O); if (was <= 0 && b.vy > 0) jumps++; }
    expect(jumps).toBe(1);
  });
  it('sends all it remembers in one number', () => {
    const s = new Solids();
    s.box({ x: 0, z: 0, w: 4, d: 4, y0: 0, y1: 2 });
    const input = (i: number) => go(0, 1, i % 37 < 4 ? B.bit.jump | B.bit.sprint : i % 50 > 40 ? B.bit.crouch : B.bit.sprint);
    const [host, guest] = [settled(s, 0, 1, 2), settled(s, 0, 1, 2)];
    let copy = guest;
    for (let i = 0; i < 300; i++) {
      walk(host, input(i), s, O);
      // The guest gets everything through JSON, every tick.
      copy = JSON.parse(JSON.stringify(copy));
      walk(copy, input(i), s, O);
      expect(host.feet).toBeLessThan(2 ** 30);
    }
    expect(copy).toEqual(host);
  });
  it('never passes a thin wall, at a sprint, from any side, at 10 ticks a second too', () => {
    const s = new Solids();
    for (const yaw of [0, 0.7]) s.box({ x: yaw * 100, z: 0, w: 60, d: 0.02, y1: 3, yaw });
    for (const dt of [1 / 60, 0.1]) for (const cx of [0, 70]) for (let a = 0; a < 6.28; a += 0.2) {
      const yaw = cx ? 0.7 : 0;
      const side = (b: Body) => Math.sign((b.x - cx) * Math.sin(yaw) + b.z * Math.cos(yaw));
      const b = newBody(0, cx, 0, 2);
      const was = side(b);
      run(b, go(Math.sin(a), Math.cos(a), B.bit.sprint), s, 0.8 / dt, { ...O, sprint: 14 }, dt);
      expect(side(b)).toBe(was);
    }
  });
  it('stays inside a sharp corner', () => {
    const s = new Solids();
    s.box({ x: 0, z: 0, w: 20, d: 0.1, y1: 3, yaw: 0.25 });
    s.box({ x: 0, z: 0, w: 20, d: 0.1, y1: 3, yaw: -0.25 });
    const b = run(newBody(0, 9, 0, 0), go(-1, 0.02, B.bit.sprint), s, 300);
    expect(b.x).toBeGreaterThan(0.5);
    expect(Math.abs(b.z)).toBeLessThan(b.x * 0.26);
  });
  it('slides along a wall and loses only the speed that goes into it', () => {
    const s = new Solids();
    s.box({ x: 0, z: 2, w: 100, d: 0.2, y1: 3 });
    const b = run(newBody(), go(Math.SQRT1_2, Math.SQRT1_2), s, 120);
    expect(b.z).toBeCloseTo(1.9 - 0.35, 2);
    expect(b.vx).toBeCloseTo(4 * Math.SQRT1_2, 1);
  });
  it('steps up kerbs and stairs, not walls, and follows stairs down', () => {
    const s = new Solids();
    for (let i = 0; i < 10; i++) s.box({ x: 0, z: 2 + i * 0.35, w: 4, d: 0.35, y0: 0, y1: 0.18 * (i + 1) });
    const b = settled(s);
    let air = 0;
    run(b, go(0, 1), s, 78);
    expect(b.y).toBeCloseTo(1.8, 1);
    for (let i = 0; i < 90; i++) { walk(b, go(0, -1), s, O); if (!standing(b)) air++; }
    expect([b.y, air]).toEqual([0, 0]);
    const wall = new Solids();
    wall.box({ x: 0, z: 3, w: 4, d: 2, y0: 0, y1: 0.6 });
    expect(run(settled(wall), go(0, 1), wall, 120).y).toBe(0);
    expect(run(settled(wall), (i) => go(0, 1, i % 60 < 20 ? B.bit.jump : 0), wall, 88).y).toBeGreaterThan(0.5);
  });
  it('bumps its head, and stays low until there is room', () => {
    const s = new Solids();
    s.box({ x: 0, z: 0, w: 6, d: 6, y0: 2.2, y1: 2.4 });
    const b = settled(s);
    let high = 0;
    run(b, () => { high = Math.max(high, b.y); return go(0, 0, B.bit.jump); }, s, 60);
    expect(high).toBeLessThan(0.5);
    const low = new Solids();
    low.box({ x: 0, z: 3, w: 4, d: 2, y0: 1.2, y1: 3 });
    const c = settled(low);
    expect(run(c, go(0, 1), low, 90).z).toBeLessThan(2);
    run(c, go(0, 1, B.bit.crouch), low, 50);
    expect(c.z).toBeGreaterThan(2);
    run(c, go(0, 0), low, 10);
    expect(crouching(c)).toBe(true);
    run(c, go(0, 1), low, 90);
    expect(crouching(c)).toBe(false);
  });
  it('walks over hills, not up cliffs', () => {
    const s = new Solids();
    s.ground((x) => (x < 5 ? 0 : x < 15 ? (x - 5) * 0.5 : 5 + (x - 15) * 3));
    const b = settled(s);
    run(b, go(1, 0), s, 200);
    expect(b.x).toBeGreaterThan(9);
    expect(b.y).toBeCloseTo((b.x - 5) * 0.5, 5);
    run(b, (i) => go(1, 0, i % 40 < 20 ? B.bit.jump : 0), s, 900);
    expect(b.x).toBeLessThan(16.5);
  });
  it('slides on after a crouch in a running jump, and a brake ends it', () => {
    const s = new Solids();
    const b = settled(s);
    run(b, go(0, 1, B.bit.sprint), s, 60);
    run(b, go(0, 1, B.bit.sprint | B.bit.jump), s, 10);
    while (!standing(b)) walk(b, go(0, 1, B.bit.crouch), s, O);
    walk(b, go(0, 1, B.bit.crouch), s, O);
    expect(sliding(b)).toBe(true);
    expect(b.vz).toBeGreaterThan(5);
    walk(b, go(0, -1, B.bit.crouch), s, O);
    expect(sliding(b)).toBe(false);
  });
  it('flies, and lands on roofs', () => {
    const s = new Solids();
    s.box({ x: 0, z: 0, w: 4, d: 4, y0: 0, y1: 3 });
    const fly = { ...O, fly: { speed: 10, fast: 30 } };
    const b = newBody(0, 0, 8, 0);
    run(b, go(0, 0, B.bit.crouch), s, 120, fly);
    expect(b.y).toBeCloseTo(3);
    expect(standing(b)).toBe(true);
    run(b, go(0, 0, B.bit.jump), s, 60, fly);
    expect(b.y).toBeGreaterThan(6);
  });
  it('explains missing buttons, and eases bodies apart', () => {
    expect(() => walk(newBody(), idleInput(), new Solids(), { speed: 4, jump: 1 })).toThrow(/buttons/);
    const two = [newBody(0), newBody(1)];
    for (let i = 0; i < 60; i++) jostle(two);
    expect(Math.abs(two[0].x - two[1].x)).toBeCloseTo(0.75, 1);
  });
});

describe('feel', () => {
  it('reads sticks and thumbs', () => {
    expect(feel.padStick(0.1, 0.1)).toEqual({ x: 0, y: 0 });
    expect(feel.padStick(1, 0).x).toBe(1);
    const d = feel.padStick(0.8, 0.8);
    expect(Math.hypot(d.x, d.y)).toBeCloseTo(1);
    const t = new feel.ThumbStick();
    t.land(100, 100);
    t.steer(104, 100);
    expect(t.x).toBe(0);
    t.steer(200, 100);
    expect([t.x, t.y, t.rim, t.knobX]).toEqual([1, 0, true, 54]);
    // It was pulled along, so a small move back already turns.
    t.steer(110, 100);
    expect(t.x).toBeLessThan(0);
  });
  it('drops one huge jump of the mouse and keeps a quick hand', () => {
    const wrong = feel.falseJumps();
    expect([wrong(5, 0, 0), wrong(900, 0, 16), wrong(6, 0, 32), wrong(100, 0, 48), wrong(500, 0, 64)]).toEqual([false, true, false, false, false]);
  });
  it('keeps thumb buttons apart', () => {
    const slots = feel.thumbSlots(9);
    slots.forEach((a, i) => slots.slice(i + 1).forEach((b) => {
      const d = Math.hypot(a.right + a.size / 2 - b.right - b.size / 2, a.bottom + a.size / 2 - b.bottom - b.size / 2);
      expect(d).toBeGreaterThan((a.size + b.size) / 2);
    }));
  });
  it('steers by tilt', () => {
    expect(feel.tiltAngle(0, 0, 0)).toBeUndefined();
    expect(feel.tiltAngle(60, 0, 0)).toBeCloseTo(0);
    expect(Math.abs(feel.tiltAngle(0, -60, 90)!)).toBeCloseTo(0);
    expect(feel.tiltSteer(1)).toBe(0);
    expect(feel.tiltSteer(-45)).toBe(-1);
  });
  it('has springs that do not care about the frame rate', () => {
    const at = (rate: number) => { const f = feel.follow(9); let x = 0; for (let i = 0; i <= rate; i++) x = f((i / rate) * 10, i ? 1 / rate : 0); return x; };
    expect(at(30)).toBeCloseTo(at(144), 6);
    const w = (rate: number) => { const s = new feel.Wobble(24, 0.3); s.kick(2); let x = 0; for (let i = 0; i < rate / 5; i++) x = s.step(1 / rate); return x; };
    expect(w(30)).toBeCloseTo(w(120), 4);
  });
  it('lands a kick when it happened, whatever the frame rate', () => {
    // A hit at 0.05 s, looked at after 0.2 s.
    const at = (rate: number) => {
      const s = new feel.Wobble(24, 0.3);
      let hit = false, x = 0;
      for (let i = 1; i <= rate / 5; i++) {
        const ago = i / rate - 0.05;
        if (!hit && ago >= 0) { s.kick(2, ago); hit = true; }
        x = s.step(1 / rate);
      }
      return x;
    };
    expect(Math.abs(at(120))).toBeGreaterThan(0.001);
    expect(at(30)).toBeCloseTo(at(120), 6);
    const s = new feel.Wobble(24, 0.3);
    s.kick(2, 0.01);
    s.rest();
    expect(s.step(1 / 60)).toBe(0);
  });
  it('steers by tilt on an iPhone that only knows window.orientation', async () => {
    const g = globalThis as Record<string, unknown>, page = new EventTarget();
    const had = ['window', 'screen', 'orientation', 'DeviceOrientationEvent'].map((k) => [k, Object.getOwnPropertyDescriptor(g, k)] as const);
    Object.assign(g, { window: page, screen: {}, orientation: 90, DeviceOrientationEvent: class {} });
    try {
      const tilt = new Tilt(), started = tilt.start();
      await Promise.resolve();
      // Lying on its side, top to the left, and turned 30 degrees on from there.
      const e = (turn: number) => Object.assign(new Event('deviceorientation'), { beta: Math.asin(Math.cos(((turn - 90) * Math.PI) / 180)) * (180 / Math.PI), gamma: turn - 90 < 0 ? -90 : 90 });
      page.dispatchEvent(e(30));
      expect(await started).toBe(true);
      for (let i = 0; i < 60; i++) tilt.steer(1 / 60);
      expect(tilt.steer(1 / 60)).toBeCloseTo(1, 2);
      expect(tilt.held).toBe(true);
      // Both ways on its side, leaned back: level is 0 and clockwise is right, also when an iPhone tells the same pose the other way round.
      const pose = (turn: number, lean: number) => {
        const [t, l] = [(turn * Math.PI) / 180, (lean * Math.PI) / 180], beta = Math.asin(Math.cos(t) * Math.cos(l));
        return { beta: (beta * 180) / Math.PI, gamma: (Math.asin(Math.max(-1, Math.min(1, (Math.sin(t) * Math.cos(l)) / Math.cos(beta)))) * 180) / Math.PI };
      };
      for (const lean of [0, 30, 50]) for (const side of [90, 270]) for (const more of [-12, 0, 12]) {
        const p = pose(more - side, lean);
        expect(feel.tiltAngle(p.beta, p.gamma, side)).toBeCloseTo(more, 5);
        expect(feel.tiltAngle(180 - p.beta, -p.gamma, side)).toBeCloseTo(more, 5);
      }
      // A turn of 10 degrees arrives within 50 ms; the shake of a still hand is cut to less than half.
      tilt.stop();
      const again = tilt.start(), hold = (turn: number) => page.dispatchEvent(Object.assign(new Event('deviceorientation'), pose(turn - 90, 30)));
      await Promise.resolve();
      hold(10);
      await again;
      for (let i = 0; i < 2; i++) tilt.steer(1 / 60);
      expect(tilt.steer(1 / 60)).toBeGreaterThan(0.9 * feel.tiltSteer(10));
      let [low, high] = [1, -1];
      for (let i = 0; i < 300; i++) {
        hold(5 + 0.6 * Math.sin((i / 60) * 54));
        const x = tilt.steer(1 / 60);
        if (i > 60) [low, high] = [Math.min(low, x), Math.max(high, x)];
      }
      expect(high - low).toBeLessThan(0.45 * (feel.tiltSteer(5.6) - feel.tiltSteer(4.4)));
      page.dispatchEvent(Object.assign(new Event('deviceorientation'), { beta: 0, gamma: 0 }));
      expect(tilt.held).toBe(false);
      tilt.stop();
    } finally {
      for (const [k, d] of had) if (d) Object.defineProperty(g, k, d); else delete g[k];
    }
  });
});

describe('cameras', () => {
  const lens = () => new THREE.PerspectiveCamera(70, 16 / 9, 0.06, 500);
  const front = (c: THREE.Camera) => c.getWorldDirection(new THREE.Vector3());
  it('looks where the player looks', () => {
    const c = lens(), first = new FirstPerson(c, { motion: 0 });
    first.update(newBody(0, 3, 1, 4), { yaw: 0.7, pitch: 0.3 }, 1 / 60);
    c.updateMatrixWorld();
    expect(c.position.toArray()).toEqual([3, 2.6, 4]);
    const f = front(c);
    expect(f.x).toBeCloseTo(Math.sin(0.7) * Math.cos(0.3));
    expect(f.y).toBeCloseTo(-Math.sin(0.3));
    expect(f.z).toBeCloseTo(Math.cos(0.7) * Math.cos(0.3));
  });
  it('steps by the ground covered, and holds the head still when asked', () => {
    const steps = (motion: number) => {
      const c = lens(), first = new FirstPerson(c, { motion }), b = { ...newBody(), vz: 1.4, feet: 1 };
      let [n, low, high] = [0, 9, 0];
      first.head.onStep = () => n++;
      for (let i = 0; i < 600; i++) { b.z += 1.4 / 60; first.update(b, { yaw: 0, pitch: 0 }, 1 / 60); low = Math.min(low, c.position.y); high = Math.max(high, c.position.y); }
      return { n, moved: high - low };
    };
    expect(steps(1).n).toBeGreaterThan(16);
    expect(steps(1).n).toBeLessThan(23);
    expect(steps(1).moved).toBeGreaterThan(0.01);
    expect(steps(1).moved).toBeLessThan(0.06);
    expect(steps(0)).toEqual({ n: steps(1).n, moved: 0 });
  });
  it('over the shoulder is never inside anything and does not flutter', () => {
    const s = new Solids(), r = rng(11);
    for (let i = 0; i < 160; i++) {
      const at = { x: r.range(-20, 20), z: r.range(-20, 20) };
      if (Math.hypot(at.x, at.z) < 1.5) continue;
      if (r.chance(0.5)) s.round({ ...at, r: r.range(0.05, 0.5), y1: 4 });
      else s.box({ ...at, w: r.range(0.1, 4), d: r.range(0.1, 0.5), y1: 3, yaw: r.range(0, 3) });
    }
    const c = lens(), third = new ThirdPerson(c, { solids: s }), b = newBody();
    const look = { yaw: 0, pitch: 0.1 };
    const reach: number[] = [];
    for (let i = 0; i < 6000; i++) {
      look.yaw += 0.02 * Math.sin(i / 90) + (i % 700 === 0 ? 1.2 : 0);
      look.pitch = 0.5 * Math.sin(i / 230);
      walk(b, { mx: Math.sin(look.yaw), mz: Math.cos(look.yaw), yaw: look.yaw, pitch: 0, buttons: 0 }, s, { speed: 4 });
      if (Math.hypot(b.x, b.z) > 18) look.yaw += 0.1;
      third.update(b, look, 1 / 60);
      const e = c.position;
      expect(s.within(e.x, e.z, 0.1).filter((o) => e.y < o.y1 + 0.1 && e.y > o.y0 - 0.1)).toEqual([]);
      reach.push(Math.hypot(e.x - b.x, e.z - b.z));
    }
    // In and out again within a quarter of a second, by a hand's width or more, is flutter.
    let flutter = 0;
    for (let i = 15; i < reach.length - 15; i++) if (Math.min(reach[i - 15], reach[i + 15]) - reach[i] > 0.4 && reach[i] < reach[i - 1] && reach[i] < reach[i + 1]) flutter++;
    expect(flutter).toBeLessThan(6);
  });
  it('comes nearer before a wall, goes out again slowly, and its dot is true', () => {
    const s = new Solids();
    s.box({ x: 0, z: -1.5, w: 40, d: 0.2, y1: 5 });
    s.box({ x: 0, z: 10, w: 40, d: 0.2, y1: 9 });
    const c = lens(), third = new ThirdPerson(c, { solids: s }), b = newBody();
    for (let i = 0; i < 90; i++) third.update(b, { yaw: 0, pitch: 0 }, 1 / 60);
    expect(c.position.z).toBeGreaterThan(-1.4 + 0.1);
    expect(c.position.x).toBeLessThan(-0.4);
    b.z = 3;
    const z = b.z - c.position.z;
    third.update(b, { yaw: 0, pitch: 0 }, 1 / 60);
    expect(b.z - c.position.z).toBeLessThan(z + 0.2);
    for (let i = 0; i < 200; i++) third.update(b, { yaw: 0, pitch: 0 }, 1 / 60);
    expect(b.z - c.position.z).toBeCloseTo(3.2, 1);
    // From the head along yaw + lead one meets the wall where the dot is.
    const hit = b.x + Math.tan(third.lead.yaw) * (9.9 - b.z);
    expect(hit).toBeCloseTo(c.position.x, 1);
  });
  it('chases a car the same way at 30 and 120 frames, and behind it in reverse', () => {
    const drive = (rate: number, v: number) => {
      const c = lens(), chase = new Chase(c);
      chase.motion = 0;
      const car = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: v, yaw: 0 };
      for (let i = 0; i <= rate * 3; i++) { car.z = (v * i) / rate; chase.update(car, i ? 1 / rate : 0); }
      return { back: car.z - c.position.z, up: c.position.y };
    };
    expect(drive(30, 20).back).toBeCloseTo(drive(120, 20).back, 2);
    expect(drive(60, 20).back).toBeGreaterThan(5.5);
    expect(drive(60, -4).back).toBeGreaterThan(6);
  });
  it('fits points into the free part of the screen', () => {
    const c = lens();
    c.position.set(2, 3, 6);
    const points = [[-1, 0, 0], [1, 0, 0], [1, 2, 0], [-1, 2, 0.5]].map(([x, y, z]) => new THREE.Vector3(x, y, z));
    fit(c, points, { x: 0, y: 1, z: 0 }, { width: 1200, height: 800, right: 800, top: 60 });
    c.updateMatrixWorld();
    const at = points.map((p) => p.clone().project(c)).map((p) => [(p.x + 1) * 600, (1 - p.y) * 400]);
    for (const [x, y] of at) {
      expect(x).toBeGreaterThan(0); expect(x).toBeLessThan(800);
      expect(y).toBeGreaterThan(60); expect(y).toBeLessThan(800);
    }
    const mid = (Math.min(...at.map((p) => p[0])) + Math.max(...at.map((p) => p[0]))) / 2;
    expect(mid).toBeCloseTo(400, 0);
  });
});

describe('paths and wanderers', () => {
  it('finds the shortest way and joins lines that meet', () => {
    const p = new Paths().line([[0, 0], [10, 0], [10, 10]]).line([[0, 0], [0, 30], [10, 30], [10, 10]]);
    const way = p.route({ x: 0, z: 0 }, { x: 10, z: 10 });
    expect(way.some((n) => n.x === 10 && n.z === 0)).toBe(true);
    expect(way.every((n) => n.z <= 10)).toBe(true);
    const field = p.to({ x: 10, z: 10 });
    expect(field.way({ x: 0, z: 0 }).distance).toBeCloseTo(20);
    expect(field.way({ x: 4, z: 0.2 }).line[0].x).toBeGreaterThan(4);
  });
  it('makes its own grid, goes round walls and cuts corners', () => {
    const s = new Solids();
    s.box({ x: 0, z: 0, w: 10, d: 0.3, y1: 3 });
    const p = Paths.grid(s, { x0: -10, z0: -10, x1: 10, z1: 10 });
    const way = p.route({ x: 0, z: -4 }, { x: 0, z: 4 }, s);
    expect(way.length).toBeLessThan(6);
    let at = { x: 0, y: 0, z: -4 }, long = 0;
    for (const n of way) { expect(s.walkable(at, n, 0.3)).toBe(true); long += Math.hypot(n.x - at.x, n.z - at.z); at = n; }
    expect(at.z).toBe(4);
    expect(long).toBeLessThan(15);
    expect(p.route({ x: 6, z: -4 }, { x: 6, z: 4 }, s)).toHaveLength(1);
  });
  it('cuts lines through walls and forgets islands', () => {
    const p = new Paths().line([[0, 0], [30, 0]]).line([[100, 0], [130, 0]]);
    const s = new Solids();
    s.box({ x: 12, z: 0, w: 0.2, d: 9, y1: 3 });
    expect(p.survey(s)).toBe(1);
    p.keep({ x: 0, z: 0 });
    expect(p.nodes.every((n) => n.x < 12)).toBe(true);
    expect(p.route({ x: 0, z: 0 }, { x: 7, z: 0 }).length).toBeGreaterThan(0);
  });
  it('lets people walk on the right, without going through each other, the player or walls', () => {
    const p = new Paths();
    for (let i = 0; i <= 4; i++) p.line([[i * 20, 0], [i * 20, 80]]).line([[0, i * 20], [80, i * 20]]);
    const s = new Solids();
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) s.box({ x: i * 20 + 10, z: j * 20 + 10, w: 15, d: 15, y1: 5 });
    const crowd = () => {
      const w = new Wanderers(p, { count: 24, solids: s, rng: rng(2) });
      let [right, all, close, inside, walked] = [0, 0, 9, 0, 0];
      const me = { x: 40, z: 40 };
      for (let t = 0; t < 1800; t++) {
        w.update(1 / 30, me);
        const on = w.list.filter((a) => a.on);
        for (const a of on) {
          walked += a.speed / 30;
          close = Math.min(close, Math.hypot(a.x - me.x, a.z - me.z));
          if (!s.fits(a.x, 0, a.z, 0.2)) inside++;
          // On a line along z, going up it: the right is -x.
          const off = a.x - Math.round(a.x / 20) * 20;
          if (Math.abs(off) < 1.5 && Math.abs(Math.sin(a.yaw)) < 0.2 && !a.friend) { all++; if (off * Math.cos(a.yaw) < 0) right++; }
        }
      }
      return { on: w.list.filter((a) => a.on).length, right: right / all, close, inside, walked, end: w.list.map((a) => [a.x, a.z]) };
    };
    const c = crowd();
    expect(c.on).toBeGreaterThan(18);
    expect(c.right).toBeGreaterThan(0.75);
    expect(c.close).toBeGreaterThan(0.6);
    expect(c.inside).toBe(0);
    expect(c.walked).toBeGreaterThan(24 * 60 * 0.6);
    expect(crowd().end).toEqual(c.end);
  });
  it('lets friends stop and talk face to face, but not those who go alone', () => {
    const p = new Paths().line([[0, -200], [0, 200]]).line([[-200, 0], [200, 0]]);
    const w = new Wanderers(p, { count: 10, rng: rng(5), pairs: 1, talks: 10 });
    for (const a of w.list.slice(0, 4)) a.alone = true;
    let [talks, faced, still] = [0, 0, 0];
    for (let t = 0; t < 1800; t++) {
      w.update(1 / 30, { x: 0, z: 0 });
      for (const a of w.list) {
        if (!a.on || !a.friend) continue;
        expect(a.alone).toBe(false);
        // Two seconds in they have turned.
        if (!a.leads || a.talk <= 0 || a.talk > 1.5) continue;
        talks++;
        const f = a.friend, to = Math.atan2(f.x - a.x, f.z - a.z);
        if (Math.cos(a.yaw - to) > 0.8 && Math.cos(f.yaw - to) < -0.8) faced++;
        if (a.speed < 0.1 && f.speed < 0.35) still++;
      }
    }
    expect(talks).toBeGreaterThan(50);
    expect(faced / talks).toBeGreaterThan(0.9);
    expect(still / talks).toBeGreaterThan(0.9);
  });
  it('comes nearer when its reach shrinks', () => {
    const w = new Wanderers(new Paths().line([[0, -200], [0, 200]]), { count: 8, rng: rng(5) });
    w.update(0.1, { x: 0, z: 0 });
    w.reach = 40;
    for (let t = 0; t < 600; t++) w.update(1 / 30, { x: 0, z: 0 });
    for (const a of w.list) if (a.on) expect(Math.hypot(a.x, a.z)).toBeLessThan(55);
  });
});

describe('tape', () => {
  it('repeats a walk exactly after a trip through bytes', async () => {
    const s = new Solids();
    s.box({ x: 0, z: 6, w: 9, d: 0.2, y1: 3 });
    const tape = Tape.inputs({ seed: 7 }), live = newBody(), r = rng(4);
    let input = go(0, 1);
    for (let i = 0; i < 1200; i++) {
      if (i % 40 === 0) { const a = r.range(-9, 9); input = { mx: Math.sin(a), mz: Math.cos(a), yaw: a, pitch: r.range(-1, 1), buttons: r.int(0, 15) }; }
      if (i === 100) tape.mark('door', { id: 3 });
      walk(live, tape.add(input), s, O);
    }
    const packed = await tape.pack();
    expect(packed.length).toBeLessThan(4000);
    const again = await Tape.unpack<Input>(packed);
    expect(again.length).toBe(1200);
    expect(again.meta).toEqual({ seed: 7 });
    expect(again.marks).toEqual([{ at: 100, type: 'door', id: 3 }]);
    const copy = newBody();
    for (let i = 0; i < again.length; i++) walk(copy, again.read(i), s, O);
    expect(copy).toEqual(live);
  });
  it('blends a ghost, angles the short way and buttons not at all', () => {
    const t = Tape.bodies(10);
    t.add({ ...newBody(0, 0, 0, 0, 3), feet: 1 });
    t.add({ ...newBody(0, 1, 0, 0, -3), feet: 0 });
    const mid = t.at(0.049);
    expect(mid.x).toBeCloseTo(0.49);
    expect(Math.abs(mid.yaw)).toBeGreaterThan(3);
    expect(mid.feet).toBe(1);
    expect(t.at(9).x).toBe(1);
    expect(t.seconds).toBeCloseTo(0.1);
    expect(BODY_TRACKS.length).toBe(9);
  });
  it('keeps 30 buttons, and refuses rubbish', () => {
    const t = Tape.inputs();
    for (const b of [2 ** 30 - 1, 0, 2 ** 29, 1]) t.add(go(0, 0, b));
    const back = Tape.from<Input>(t.bytes());
    expect([0, 1, 2, 3].map((i) => back.read(i).buttons)).toEqual([2 ** 30 - 1, 0, 2 ** 29, 1]);
    expect(() => Tape.from(new Uint8Array(20))).toThrow(/no tape/);
    expect(() => Tape.from(t.bytes().slice(0, -1))).toThrow(/cut off|damaged/);
    expect(() => t.add(go(NaN, 0))).toThrow(/mx/);
  });
});

describe('a thumb near the rim of the glass', () => {
  const at = (x: number, y: number) => { const s = new feel.ThumbStick(); Object.assign(s, { wide: 390, tall: 844 }); s.land(x, y); return s; };
  it('stands still where it lands, and goes where it is pushed', () => {
    const s = at(12, 830);
    expect([s.x, s.y, s.rim]).toEqual([0, 0, false]);
    s.steer(12, 818);
    expect(s.x).toBeCloseTo(0);
    expect(s.y).toBeLessThan(0);
  });
  it('can still walk and run towards the rim', () => {
    const s = at(24, 600);
    s.steer(1, 600);
    expect(s.x).toBeCloseTo(-1);
    expect(s.rim).toBe(true);
    // The other way there is room, and the push is as long as ever.
    const other = at(24, 600);
    other.steer(24 + 23, 600);
    expect(other.x).toBeLessThan(0.6);
    expect(other.rim).toBe(false);
  });
});
