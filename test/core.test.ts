import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { capOf, deviceOf, levelOf } from '../src/core/device.ts';
import { expose, testing, without } from '../src/core/flags.ts';
import { Governor } from '../src/core/governor.ts';
import { Loop, TICK } from '../src/core/loop.ts';
import { Quality, check, ladder } from '../src/core/quality.ts';
import { settling } from '../src/core/settle.ts';
import { Sun, snap } from '../src/core/sun.ts';
import { spread, summary, type Row } from '../src/core/trace.ts';
import { Warmer, alike } from '../src/core/warm.ts';

describe('warmer', () => {
  it('tries things out in a picture with the same depth as the real one', () => {
    const depthTexture = new THREE.DepthTexture(9, 9, THREE.UnsignedInt248Type);
    depthTexture.format = THREE.DepthStencilFormat;
    const { samples, stencilBuffer, texture, depthTexture: depth } = alike(new THREE.WebGLRenderTarget(9, 9, { samples: 4, stencilBuffer: true, type: THREE.HalfFloatType, depthTexture }));
    expect([samples, stencilBuffer, texture.type, depth?.type, depth?.format]).toEqual([4, true, THREE.HalfFloatType, THREE.UnsignedInt248Type, THREE.DepthStencilFormat]);
    expect(alike(new THREE.WebGLRenderTarget(9, 9)).depthTexture).toBeNull();
  });
  it('leaves the shadow of a lamp that is drawn once to the first real picture', () => {
    const lamps = [true, true, false].map((due) => {
      const lamp = new THREE.PointLight();
      lamp.shadow.autoUpdate = false;
      lamp.shadow.needsUpdate = due;
      return lamp;
    });
    lamps[0].shadow.autoUpdate = true;
    const nothing = () => new THREE.Vector4();
    // As three.js: whatever was due is drawn, and is not due any more.
    const render = vi.fn(() => lamps.forEach((lamp) => { lamp.shadow.needsUpdate = false; }));
    const renderer = { shadowMap: {}, render, getRenderTarget: () => null, setRenderTarget: nothing, getViewport: nothing, getScissor: nothing, getScissorTest: () => false } as unknown as THREE.WebGLRenderer;
    const warmer = new Warmer(renderer) as unknown as { draw(...all: unknown[]): void };
    warmer.draw(new THREE.Scene(), new THREE.PerspectiveCamera(), [], lamps, new THREE.WebGLRenderTarget(4, 4));
    expect(render).toHaveBeenCalledOnce();
    expect(lamps.map((lamp) => lamp.shadow.needsUpdate)).toEqual([false, true, false]);
  });
  it('hands over each picture once, unpacked, those of shaders too, and not those still on their way', async () => {
    const sent: string[] = [], unpacked: string[] = [];
    const picture = (name: string, complete = true) => {
      const t = new THREE.Texture({ complete, decode: async () => void unpacked.push(name) } as unknown as HTMLImageElement);
      t.name = name;
      t.needsUpdate = true;
      return t;
    };
    const wall = picture('wall'), box = new THREE.BoxGeometry(), scene = new THREE.Scene();
    const add = (m: THREE.Material) => scene.add(new THREE.Mesh(box, m));
    add(new THREE.MeshBasicMaterial({ map: wall }));
    add(new THREE.MeshBasicMaterial({ map: wall, alphaMap: picture('late', false) }));
    add(new THREE.ShaderMaterial({ uniforms: { sky: { value: picture('sky') }, none: { value: null } } }));
    const renderer = { initTexture: (t: THREE.Texture) => { expect(unpacked).toContain(t.name); sent.push(t.name); } } as unknown as THREE.WebGLRenderer;
    await new Warmer(renderer).pictures(scene);
    expect(sent).toEqual(['wall', 'sky']);
  });
});

describe('governor', () => {
  const sizes = [1, 0.87, 0.76, 0.76, 0.76, 0.67, 0.67, 0.58, 0.5];
  const steps = sizes.map((size, i) => ({ size, gone: Math.max(0, i - 1) }));
  /** Plays on a pretend computer. `ms` is what the best picture costs the card, `held` the most frames a second the browser allows. */
  const play = (g: Governor, seconds: number, { ms = 4, held = 60, page = 4, fence = true, jitter = 0 }) => {
    const seen = [g.step];
    for (let t = 0, i = 0; t < seconds; i++) {
      const card = ms * (0.2 + 0.8 * sizes[g.step] ** 2) * (1 - 0.03 * g.step);
      const beat = 1000 / held;
      // The next picture waits for the screen, unless `jitter` says it comes when it likes.
      const long = jitter ? Math.max(beat, card, page) * (1 + jitter * Math.sin(i * 1.7)) : Math.ceil(Math.max(card, page) / beat - 1e-6) * beat;
      if (fence && i % 12 === 0) g.card(card / 1000);
      if (g.frame(long / 1000, page / 1000)) seen.push(g.step);
      t += long / 1000;
    }
    return seen;
  };
  const make = (step = 0) => new Governor(step, steps, 1 / 44);

  for (const fence of [true, false]) for (const held of [30, 50, 60]) it(`leaves a steady ${held} alone, ${fence ? 'with' : 'without'} knowing the card`, () => {
    expect(play(make(), 600, { held, fence })).toEqual([0]);
    const g = make(5);
    play(g, 240, { held, fence });
    expect(g.step).toBe(0);
  });
  it('comes back after one bad minute, and remembers nothing of it', () => {
    for (const fence of [true, false]) {
      const g = make();
      expect(Math.max(...play(g, 60, { ms: 34, fence, jitter: 0.3 }))).toBeGreaterThan(0);
      const back = play(g, 300, { fence });
      expect(back).toEqual([...back].sort((a, b) => b - a));
      expect([g.step, g.settled]).toEqual([0, 0]);
    }
  });
  it('does not react to hitches', () => {
    const g = make();
    for (let i = 0; i < 6000; i++) expect(g.frame(i % 80 ? 1 / 60 : 0.233, 0.004)).toBe(false);
  });
  it('finds a step for a truly weak card, and stays there', () => {
    for (const fence of [true, false]) {
      const g = make();
      play(g, 60, { ms: 40, fence, jitter: 0.2 });
      expect(g.step).toBeGreaterThan(1);
      expect(play(g, 1200, { ms: 40, fence, jitter: 0.2 }).length).toBeLessThan(12);
      expect(g.settled).toBeGreaterThan(1);
    }
  });
  it('says when even the last step is too much, and never goes past it', () => {
    const g = make();
    play(g, 200, { ms: 200, jitter: 0.1 });
    expect(g.step).toBe(steps.length - 1);
    expect(g.hopeless).toBeGreaterThan(60);
    for (const [wrong, right] of [[99, steps.length - 1], [-3, 0], [NaN, 0]]) {
      g.step = wrong;
      expect(g.step).toBe(right);
    }
  });
  it('dares to go up again and again, and never past the last step when that goes wrong', () => {
    const last = steps.length - 1;
    for (const fence of [true, false]) {
      const g = make();
      play(g, 200, { ms: 200, fence, jitter: 0.1 });
      for (let k = 0; k < 12; k++) {
        for (let s = 0; s < 900 && g.step === last; s++) play(g, 1, { fence });
        expect(g.step).toBeLessThan(last);
        expect(Math.max(...play(g, 40, { ms: 200, fence, jitter: 0.1 }))).toBe(last);
        expect(g.step).toBe(last);
      }
    }
  });
  it('gives nothing up when the picture is not what takes long', () => {
    const g = make();
    play(g, 300, { held: 25, jitter: 0.4 });
    expect(g.step).toBe(0);
  });
  it('ignores loading and hidden tabs', () => {
    const g = make();
    for (let k = 0; k < 40; k++) {
      play(g, 2, { ms: 60, jitter: 0.2 });
      g.calm(4);
    }
    expect([g.step, g.settled]).toEqual([0, 0]);
  });
});

describe('quality', () => {
  const store = new Map<string, string>();
  const listeners = new Map<string, () => void>();
  const page = { hidden: false, addEventListener: (k: string, f: () => void) => void listeners.set(k, f), removeEventListener: () => undefined, createElement: () => ({ getContext: () => null }) };
  const nav = { userAgent: 'X11; Linux', deviceMemory: 8, hardwareConcurrency: 8 };
  const visit = (search = '') => {
    vi.stubGlobal('location', { search });
    return new Quality();
  };
  beforeEach(() => {
    store.clear();
    listeners.clear();
    page.hidden = false;
    for (const [name, value] of Object.entries({
      window: {}, document: page, devicePixelRatio: 1, innerWidth: 1366, innerHeight: 768, navigator: nav,
      addEventListener: (k: string, f: () => void) => void listeners.set(k, f), removeEventListener: () => undefined,
      localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
    })) vi.stubGlobal(name, value);
    return () => { vi.unstubAllGlobals(); };
  });

  /** A pretend machine behind the real frame loop: `still` ms a picture takes the card whatever its size, `each` for a million pixels. */
  const play = (q: Quality, seconds: number, { still = 1, each = 2, page = 4, hz = 60, noise = 0, start = 0 } = {}) => {
    const beat = 1000 / hz, gaps: number[] = [];
    let changes = 0, now = start, drew = start;
    for (let i = 0; now < start + seconds * 1000;) {
      now += beat;
      q.turn(now);
      const wild = 1 + noise * Math.sin(i * 1.7);
      const card = (still + (each * 1366 * 768 * q.ratio(1366, 768, 1) ** 2) / 1e6) * wild;
      if (now - drew < Math.ceil(Math.max(card, page) / beat - 1e-6) * beat - 1 || q.skips(now)) continue;
      if (i++ % 12 === 0) q.card(card / 1000);
      const { version } = q;
      q.frame((now - drew) / 1000, page / 1000);
      if (q.version !== version) changes++;
      gaps.push(now - drew);
      drew = now;
    }
    return { gaps: gaps.slice(-60), changes, now };
  };

  it('needs no page', () => {
    vi.unstubAllGlobals();
    expect(new Quality().about).toMatchObject({ level: 'high', step: 0 });
  });
  it('gives a fast machine everything, at once and for good', () => {
    const q = visit();
    expect(play(q, 200).changes).toBe(0);
    expect(q.about).toMatchObject({ level: 'high', step: 0 });
  });
  it('finds a steady rate on slow machines, within seconds', () => {
    // Pixels alone, pixels until nothing is left but every second picture, and a slow processor.
    for (const [machine, even] of [[{ still: 4, each: 13 }, false], [{ still: 6, each: 40 }, true], [{ page: 24 }, true]] as const) {
      store.clear();
      const q = visit();
      const first = play(q, 15, machine);
      const { gaps, changes } = play(q, 30, { ...machine, start: first.now });
      expect(q.about.even, JSON.stringify(machine)).toBe(even);
      expect(changes).toBe(0);
      expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(1);
      expect(1000 / gaps[0]).toBeGreaterThan(even ? 28 : 55);
    }
  });
  it('leaves a browser that holds it at 30 alone', () => {
    const q = visit();
    play(q, 120, { hz: 30 });
    expect(q.about).toMatchObject({ step: 0, level: 'high' });
  });
  it('does not swing on a noisy machine', () => {
    const q = visit();
    const { now } = play(q, 60, { still: 3, each: 11, noise: 0.35 });
    expect(play(q, 600, { still: 3, each: 11, noise: 0.35, start: now }).changes).toBeLessThan(6);
  });
  it('knows the screen', () => {
    const q = visit();
    play(q, 5, { hz: 144 });
    expect(q.about).toMatchObject({ hz: 144, rate: 144 });
  });
  it('learns from a step how much of a picture goes with its pixels', () => {
    const machine = { still: 12, each: 8 };
    const q = visit();
    play(q, 20, machine);
    // 12 of 20.4 ms stay: much more than the 0.2 it began with.
    expect(q.about.fixed).toBeGreaterThan(0.3);
    expect(visit().about.fixed).toBe(q.about.fixed);
  });
  it('begins the next visit where this one settled', () => {
    let q = visit();
    play(q, 100, { still: 4, each: 13 });
    const { step } = q.about;
    expect(step).toBeGreaterThan(0);
    q = visit();
    expect(q.about.step).toBe(step);
    expect(play(q, 30, { still: 4, each: 13 }).changes).toBe(0);
  });
  it('a level that cannot do it goes down for the next visit', () => {
    const q = visit();
    play(q, 100, { still: 25, each: 30 });
    expect(q.about.level).toBe('high');
    expect(visit().about.level).toBe('medium');
  });

  it('gives up looks before pictures, in an order that suits every screen', () => {
    const rates = (hz: number) => [...new Set(ladder(hz).map((r) => Math.round(hz / r.turns)))];
    expect([50, 60, 75, 90, 120, 144].map(rates)).toEqual([[50, 25], [60, 30], [75, 38], [90, 45, 30], [120, 60, 40, 30], [144, 72, 48, 36, 29]]);
    expect(ladder(120, true).every((r) => r.less === 0)).toBe(true);
  });
  it('keeps what somebody chose, and leaves out only pictures', () => {
    const q = visit();
    q.choose('medium');
    play(q, 20, { still: 6, each: 40 });
    expect(q.about).toMatchObject({ level: 'medium', size: 1, density: 0.8, even: true });
    expect(visit().choice).toBe('medium');
    expect(() => q.choose('best' as never)).toThrow(/'low', 'medium', 'high' or 'auto'/);
  });
  it('never goes under a readable picture, nor over the real one', () => {
    const q = visit();
    q.choose('low');
    play(q, 60, { still: 50, each: 100 });
    expect(q.ratio(1366, 768, 1) ** 2 * 1366 * 768).toBeGreaterThan(q.now.few ? 235000 : 390000);
    expect(q.ratio(400, 300, 1)).toBe(1);
    // A 4K screen stays under what a card can hold.
    expect(new Quality().ratio(3840, 2160, 2) ** 2 * 3840 * 2160).toBeLessThan(4.3e6);
  });

  it('believes nothing in storage that cannot be', () => {
    for (const raw of [null, 7, 'x', [], { v: 1, choice: 'ultra', level: 9, step: [99, 60], loose: ['0', 1], fixed: 'NaN', failed: 'high', best: {} }, { v: 1, step: [1.5, 60] }, { v: 1, step: [1, null], fixed: 7 }]) {
      expect(check(raw)).toEqual({ v: 1, choice: 'auto', failed: [] });
    }
    // From another version only what somebody chose, and what went wrong.
    expect(check({ v: 0, choice: 'low', level: 'low', step: [3, 60], failed: ['high', 'nonsense'] })).toEqual({ v: 1, choice: 'low', failed: ['high'] });
    store.set('engine:quality', '{broken');
    expect(visit().about).toMatchObject({ level: 'high', step: 0 });
  });

  it('does not choose a level again by itself that killed the page', () => {
    visit();
    // No farewell, no eight seconds: the page is simply gone.
    expect(visit().about).toMatchObject({ level: 'medium', failed: ['high'] });
    listeners.get('pagehide')!();
    expect(visit().about.level).toBe('medium');
    listeners.get('pagehide')!();
    const q = visit();
    q.choose('auto');
    expect(q.level).toBe('medium');
    // By hand it may be tried, and is undone if it fails again.
    q.choose('high');
    expect(q.level).toBe('high');
    expect(visit()).toMatchObject({ choice: 'auto', level: 'medium' });
  });
  it('takes a level back when the card gives up on it, but not one that has proven itself', () => {
    let q = visit();
    expect(q.lost()).toBe(true);
    expect(q.level).toBe('medium');
    store.clear();
    q = visit();
    play(q, 10);
    expect(q.trying).toBe(false);
    expect(q.lost()).toBe(false);
    expect(q.level).toBe('high');
  });
  it('blames no level for a page closed in the background', () => {
    visit();
    page.hidden = true;
    listeners.get('visibilitychange')!();
    page.hidden = false;
    expect(visit().about.failed).toEqual([]);
  });
  it('learns nothing while hidden', () => {
    const q = visit();
    page.hidden = true;
    play(q, 60, { still: 50 });
    expect(q.about.step).toBe(0);
  });
  it('stands still under ?test, ?quality and ?without=governor', () => {
    for (const [search, level] of [['?test', 'high'], ['?quality=low', 'low'], ['?test&quality=medium&step=2', 'medium'], ['?without=lod,governor', 'high']]) {
      const q = visit(search);
      const { step } = q.about;
      expect(step).toBe(search.includes('step') ? 2 : 0);
      expect(play(q, 30, { still: 30, each: 30 }).changes, search).toBe(0);
      expect(q.about).toMatchObject({ level, step });
    }
  });
});

describe('devices', () => {
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15';
  it('sees through an iPad that says it is a Mac', () => {
    expect(deviceOf({ userAgent: MAC, maxTouchPoints: 5 })).toBe('tablet');
    expect(deviceOf({ userAgent: MAC, maxTouchPoints: 0 })).toBe('desktop');
    expect(deviceOf({ userAgent: MAC, maxTouchPoints: 5, userAgentData: { mobile: false } })).toBe('desktop');
    expect(deviceOf({ userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 9) Mobile Safari' })).toBe('phone');
    expect(deviceOf({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', maxTouchPoints: 10 })).toBe('desktop');
  });
  it('is careful with little memory', () => {
    expect(capOf({ userAgent: 'iPhone; CPU iPhone OS 15_8 like Mac OS X' })).toBe('low');
    expect(capOf({ userAgent: MAC, maxTouchPoints: 5 })).toBe('medium');
    expect(capOf({ deviceMemory: 4 })).toBe('medium');
    expect(capOf({ userAgent: MAC })).toBe('high');
  });
  it('knows weak and strong cards by name', () => {
    for (const [card, level] of [
      ['ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11)', 'low'], ['ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)', 'medium'],
      ['ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Ti Direct3D11)', 'high'], ['ANGLE (NVIDIA, NVIDIA GeForce MX150 Direct3D11)', 'medium'],
      ['ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)', 'high'], ['Adreno (TM) 610', 'low'], ['Mali-G78', 'high'],
      ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)', 'low'], ['Something New 9000', undefined],
    ]) expect(levelOf(card!), card).toBe(level);
  });
});

describe('loop', () => {
  it('ticks sixty times a second on any screen', () => {
    for (const hz of [30, 60, 75, 144, 240]) {
      let n = 0;
      const loop = new Loop(0, () => n++);
      for (let i = 1; i <= hz * 10; i++) loop.to((i * 1000) / hz);
      expect(Math.abs(n - 600), `${hz}`).toBeLessThanOrEqual(1);
    }
  });
  it('places a picture evenly between two ticks', () => {
    let n = 0;
    const loop = new Loop(0, () => n++);
    const at: number[] = [];
    for (let i = 1; i <= 288; i++) {
      loop.to((i * 1000) / 144);
      at.push(n + loop.alpha((i * 1000) / 144));
    }
    for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeCloseTo(60 / 144, 6);
  });
  it('forgets a long stop alone, and makes it good bit by bit with others', () => {
    let n = 0;
    const alone = new Loop(0, () => n++);
    alone.to(5000);
    expect(n).toBe(15);
    n = 0;
    const host = new Loop(0, () => n++, () => true);
    host.to(5000);
    expect(n).toBe(15);
    let most = 0;
    for (let i = 1; i <= 600; i++) most = Math.max(most, host.to(5000 + (i * 1000) / 60));
    // Ten seconds, and one of the five that were missed.
    expect(n - 15).toBeGreaterThanOrEqual(659);
    expect(n - 15).toBeLessThanOrEqual(661);
    expect(most).toBeLessThanOrEqual(2);
  });
  it('takes two clocks, and stands still when paused', () => {
    let n = 0;
    const loop = new Loop(0, () => n++);
    loop.to(100);
    expect(loop.to(80)).toBe(0);
    expect(loop.alpha(80)).toBe(0);
    loop.paused = true;
    loop.to(9000);
    const was = n;
    loop.paused = false;
    loop.to(9000 + TICK * 1000);
    expect(n - was).toBeLessThanOrEqual(2);
  });
});

describe('settling', () => {
  const tree = () => {
    const scene = new THREE.Scene(), a = new THREE.Group(), b = new THREE.Group(), c = new THREE.Mesh();
    scene.add(a.add(b.add(c)));
    return { scene, a, b, c };
  };
  it('makes the same matrices as three.js, whatever moves', () => {
    const mine = tree(), theirs = tree();
    settling(mine.scene);
    const moves: ((t: ReturnType<typeof tree>) => void)[] = [
      () => undefined, (t) => t.a.position.set(1, 2, 3), (t) => t.b.rotateY(1), (t) => t.c.scale.setScalar(2),
      (t) => { t.a.position.x = 9; t.c.getWorldPosition(new THREE.Vector3()); },
      (t) => t.scene.add(t.c), (t) => t.b.add(t.c), (t) => t.scene.position.setY(4),
      (t) => { t.b.matrixAutoUpdate = false; t.b.matrix.makeTranslation(0, 0, 7); t.b.matrixWorldNeedsUpdate = true; t.b.getWorldPosition(new THREE.Vector3()); },
    ];
    moves.forEach((move, i) => {
      for (const t of [mine, theirs]) move(t);
      mine.scene.updateMatrixWorld();
      theirs.scene.updateMatrixWorld(true);
      for (const k of ['a', 'b', 'c'] as const) expect(mine[k].matrixWorld.elements, `${i} ${k}`).toEqual(theirs[k].matrixWorld.elements);
    });
  });
  it('does nothing for what stands still, and catches up what was hidden', () => {
    const { scene, a, c } = tree();
    settling(scene);
    scene.updateMatrixWorld();
    const sums = vi.spyOn(THREE.Matrix4.prototype, 'multiplyMatrices');
    scene.updateMatrixWorld();
    expect(sums).not.toHaveBeenCalled();
    sums.mockRestore();
    a.visible = false;
    a.position.x = 5;
    scene.updateMatrixWorld();
    expect(c.matrixWorld.elements[12]).toBe(0);
    a.visible = true;
    scene.updateMatrixWorld();
    expect(c.matrixWorld.elements[12]).toBe(5);
  });
});

describe('sun', () => {
  it('moves its shadow by whole pixels only', () => {
    const way = new THREE.Vector3(0.6, 1, 0.4).normalize(), texel = 80 / 2048;
    const across = new THREE.Vector3(0, 1, 0).cross(way).normalize(), rise = way.clone().cross(across);
    for (let i = 0; i < 50; i++) {
      const at = new THREE.Vector3(i * 0.137, i * 0.01, -i * 0.071);
      const out = snap(at, way, texel, new THREE.Vector3());
      expect(out.distanceTo(at)).toBeLessThan(texel);
      for (const axis of [across, rise]) expect(Math.abs((out.dot(axis) / texel) - Math.round(out.dot(axis) / texel))).toBeLessThan(1e-6);
    }
  });
  it('draws every few frames, at once after a jump, and turns in small steps', () => {
    const sun = new Sun({ from: [0, 1, 0] }), camera = new THREE.PerspectiveCamera();
    sun.resize(1024);
    const look = () => { camera.updateMatrixWorld(); return sun.update(camera, undefined, 3); };
    expect(Array.from({ length: 6 }, look)).toEqual([true, false, false, true, false, false]);
    look();
    camera.position.x = 100;
    expect(look()).toBe(true);
    const dir = () => sun.light.position.clone().sub(sun.light.target.position).normalize();
    expect(dir().y).toBeCloseTo(1, 3);
    const before = dir();
    sun.from.set(0.002, 1, 0);
    for (let i = 0; i < 3; i++) look();
    expect(dir().distanceTo(before)).toBeLessThan(1e-6);
    sun.from.set(1, 1, 0);
    for (let i = 0; i < 3; i++) look();
    expect(dir().x).toBeCloseTo(Math.SQRT1_2, 5);
  });
});

describe('flags and trace', () => {
  it('reads the address, and shows handles only under ?test', () => {
    expect([testing(), without('still')]).toEqual([false, false]);
    vi.stubGlobal('location', { search: '?without=still,lod' });
    expect([without('still'), without('lod'), without('warm')]).toEqual([true, true, false]);
    expose({ a: 1 });
    expect('engine' in globalThis).toBe(false);
    vi.stubGlobal('location', { search: '?test' });
    expose({ a: 1 });
    expose({ b: 2 });
    expect((globalThis as { engine?: unknown }).engine).toEqual({ a: 1, b: 2 });
    delete (globalThis as { engine?: unknown }).engine;
    vi.unstubAllGlobals();
  });
  it('sums a trace up', () => {
    expect(spread(Array.from({ length: 100 }, (_, i) => i + 1))).toEqual({ mean: 50.5, p50: 50, p95: 95, p99: 99, worst: 100 });
    expect(spread([])).toEqual({ mean: 0, p50: 0, p95: 0, p99: 0, worst: 0 });
    const row = (step: number, gpu?: number): Row => ({ at: 0, gap: 20, cpu: 5, gpu, calls: 10, triangles: 100, textures: 1, buffers: 2, shadow: false, step });
    expect(summary([row(0), row(1, 3), row(1, 5)])).toMatchObject({ frames: 3, fps: 50, gpu: { mean: 4 }, textures: 3, buffers: 6, steps: 1 });
    expect(summary([row(0)]).gpu).toBeUndefined();
  });
});
