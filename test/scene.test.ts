import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { town } from '../bench/town.ts';
import { Herd, Kit, Sight, Particles, finishes, particle, simplify, sparks, still } from '../src/scene/index.ts';
import { ready, thin } from '../src/scene/thin.worker.ts';
import { task } from '../src/scene/simplify.ts';

const camera = (from: [number, number, number], to: [number, number, number]) => {
  const c = new THREE.PerspectiveCamera(60, 1.5, 0.1, 500);
  c.position.set(...from);
  c.lookAt(...to);
  c.updateMatrixWorld();
  return c;
};
const quality = { now: { reach: 1 } };
const box = (m: THREE.Material, x: number, y: number, z: number, to: THREE.Object3D, size = 1) => {
  const o = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), m);
  o.position.set(x, y, z);
  o.castShadow = o.receiveShadow = true;
  to.add(o);
  return o;
};
const meshes = (g: THREE.Object3D) => g.children.filter((c): c is THREE.Mesh => c instanceof THREE.Mesh && !(c instanceof THREE.InstancedMesh));
const instances = (g: THREE.Object3D) => g.children.filter((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh);
/** Corners of what a quilt draws now, three.js's own way of reading it. */
const drawn = (m: THREE.Mesh) => {
  const { index, attributes: { position }, drawRange: { start, count } } = m.geometry;
  return Array.from({ length: Math.max(0, Math.min(count, index!.count - start)) }, (_, k) => new THREE.Vector3().fromBufferAttribute(position, index!.getX(start + k)));
};
const inShadow = (m: THREE.Mesh, sun: THREE.DirectionalLight, f: () => void) => {
  const args = [null, m, null, sun.shadow.camera, m.geometry, m.material, null] as unknown as Parameters<THREE.Object3D['onBeforeShadow']>;
  m.onBeforeShadow(...args);
  f();
  m.onAfterShadow(...args);
};
const signed = (p: THREE.Vector3[], n = new THREE.Vector3()) => n.crossVectors(p[1].clone().sub(p[0]), p[2].clone().sub(p[0]));
const sunAt = (x: number, y: number, z: number, area = 60) => {
  const sun = new THREE.DirectionalLight();
  sun.castShadow = true;
  sun.position.set(x, y, z);
  Object.assign(sun.shadow.camera, { left: -area, right: area, top: area, bottom: -area, near: 1, far: 400 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.mapSize.set(2048, 2048);
  return sun;
};

afterEach(() => vi.unstubAllGlobals());

describe('still', () => {
  it('merges by material, where things stand in the world', () => {
    const scene = new THREE.Scene(), root = new THREE.Group();
    scene.add(root);
    root.position.set(5, 0, 0);
    const red = new THREE.MeshStandardMaterial({ color: 'red' }), blue = new THREE.MeshStandardMaterial({ color: 'blue' });
    const a = box(red, 0, 0, 0, root);
    a.rotation.y = 1;
    a.scale.set(1, 2, 3);
    box(new THREE.MeshStandardMaterial({ color: 'red' }), 3, 0, 0, root);
    box(blue, 0, 0, 4, root);
    const s = still(root, { camera: camera([0, 0, 20], [0, 0, 0]), quality });
    // Two reds that look the same are one.
    expect(meshes(s.group)).toHaveLength(2);
    expect(s.about).toMatchObject({ pieces: 3, triangles: 36, full: 36 });
    expect(root.children).toHaveLength(0);
    expect(root.parent).toBe(scene);
    const all = new THREE.Box3().setFromPoints(meshes(s.group).flatMap(drawn));
    const want = new THREE.Box3();
    for (const o of s.originals) want.union(new THREE.Box3().setFromObject(o, true));
    expect(all.min.distanceTo(want.min) + all.max.distanceTo(want.max)).toBeLessThan(1e-4);
    // The picture is not needed by a plain red, so its place on it is not kept.
    expect(Object.keys(meshes(s.group)[0].geometry.attributes).sort()).toEqual(['normal', 'position']);
  });

  it('turns triangles the right way in a mirror', () => {
    const root = new THREE.Group();
    box(new THREE.MeshStandardMaterial(), 0, 0, 0, root).scale.set(-1, 1, 1);
    const s = still(root, { camera: camera([0, 0, 9], [0, 0, 0]), quality });
    const [quilt] = meshes(s.group);
    const p = drawn(quilt), { normal } = quilt.geometry.attributes, index = quilt.geometry.index!;
    for (let t = 0; t < p.length; t += 3) {
      const out = signed(p.slice(t, t + 3));
      expect(out.dot(p[t])).toBeGreaterThan(0);
      expect(out.dot(new THREE.Vector3().fromBufferAttribute(normal, index.getX(t)))).toBeGreaterThan(0);
    }
  });

  it('draws only what is in view, but throws the shadows of the rest', () => {
    const root = new THREE.Group();
    const m = new THREE.MeshStandardMaterial();
    box(m, 0, 0, -10, root);
    box(m, 0, 0, 40, root);
    box(m, 0, 0, 1000, root);
    const s = still(root, { camera: new THREE.Camera(), quality });
    const sun = sunAt(0, 100, 0);
    s.update(camera([0, 0, 0], [0, 0, -1]), sun);
    const [quilt] = meshes(s.group);
    expect(drawn(quilt)).toHaveLength(36);
    expect(drawn(quilt).every((p) => p.z < 0)).toBe(true);
    inShadow(quilt, sun, () => {
      const z = drawn(quilt).map((p) => Math.round(p.z));
      expect(z).toHaveLength(72);
      expect(Math.max(...z)).toBeGreaterThan(30);
      expect(Math.max(...z)).toBeLessThan(50);
    });
    expect(drawn(quilt)).toHaveLength(36);
    // Nothing in view: no draw, and shadows all the same.
    s.update(camera([0, 0, 0], [0, 1, 0]), sun);
    expect(quilt.geometry.drawRange.count).toBe(-1);
    inShadow(quilt, sun, () => expect(drawn(quilt)).toHaveLength(72));
    // Turned round.
    s.update(camera([0, 0, 0], [0, 0, 1]), sun);
    expect(drawn(quilt).every((p) => p.z > 0)).toBe(true);
  });

  it('throws all shadows for a lamp it was not told about', () => {
    const root = new THREE.Group();
    box(new THREE.MeshStandardMaterial(), 0, 0, -10, root);
    box(new THREE.MeshStandardMaterial(), 0, 0, 1000, root);
    const s = still(root, { camera: new THREE.Camera(), quality });
    const sun = sunAt(0, 100, 0), other = sunAt(0, 100, 1000), eye = camera([0, 0, 0], [0, 0, -1]);
    s.update(eye, sun);
    const [quilt] = meshes(s.group);
    inShadow(quilt, other, () => undefined);
    s.update(eye, sun);
    inShadow(quilt, other, () => expect(drawn(quilt)).toHaveLength(72));
  });

  it('makes instances of what repeats often and has some triangles', () => {
    const root = new THREE.Group();
    const m = new THREE.MeshStandardMaterial();
    for (let i = 0; i < 20; i++) {
      // Each with a shape of its own that is equal to the others.
      const o = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), m);
      o.position.set(i * 3 - 30, 0, i < 10 ? -20 : 20);
      if (i % 2) o.scale.x = -1;
      o.castShadow = true;
      root.add(o);
      box(m, i * 3 - 30, 5, -20, root);
    }
    const s = still(root, { camera: new THREE.Camera(), quality }, { repeat: 10 });
    // One set for each way round, and a mesh for its shadows. The boxes are too simple for it.
    expect(instances(s.group)).toHaveLength(4);
    expect(meshes(s.group)).toHaveLength(1);
    const sun = sunAt(0, 100, 0);
    s.update(camera([0, 0, 0], [0, 0, -1]), sun);
    const shown = instances(s.group).filter((x) => !x.castShadow), shadow = instances(s.group).filter((x) => x.castShadow);
    const at = new THREE.Matrix4(), seen: number[] = [];
    for (const x of shown) for (let i = 0; i < x.count; i++) {
      x.getMatrixAt(i, at);
      expect(at.determinant()).toBeGreaterThan(0);
      const p = new THREE.Vector3().setFromMatrixPosition(at.premultiply(x.matrixWorld));
      expect(p.z).toBe(-20);
      seen.push(p.x);
    }
    expect(seen.length).toBeGreaterThan(5);
    expect(shown.map((x) => Math.sign(x.matrixWorld.determinant())).sort()).toEqual([-1, 1]);
    for (const x of shadow) {
      expect(x.count).toBe(0);
      inShadow(x, sun, () => expect(x.count).toBe(10));
      expect(x.count).toBe(0);
    }
  });

  it('keeps parts with several materials apart, and points shared', () => {
    const root = new THREE.Group();
    const six = Array.from({ length: 6 }, (_, i) => new THREE.MeshStandardMaterial({ color: i < 3 ? 'red' : 'blue' }));
    root.add(new THREE.Mesh(new THREE.BoxGeometry(), six));
    root.add(new THREE.Mesh(new THREE.BoxGeometry().toNonIndexed(), new THREE.MeshStandardMaterial({ color: 'green' })));
    const s = still(root, { camera: new THREE.Camera(), quality });
    expect(meshes(s.group).map((m) => [m.geometry.attributes.position.count, drawn(m).length])).toEqual([[12, 18], [12, 18], [24, 36]]);
  });

  it('leaves alone what it must not touch', () => {
    const root = new THREE.Group();
    const m = new THREE.MeshStandardMaterial();
    const glass = box(new THREE.MeshStandardMaterial({ transparent: true }), 0, 0, 0, root);
    const hidden = box(m, 0, 0, 0, root);
    hidden.visible = false;
    const own = box(m, 0, 0, 0, root);
    own.onBeforeRender = () => undefined;
    const morphed = box(m, 0, 0, 0, root);
    morphed.geometry.morphAttributes.position = [morphed.geometry.attributes.position];
    const told = box(m, 0, 0, 0, root);
    told.userData.still = false;
    // The wall is taken in, the pane that hangs on it stays, and so must its place.
    const wall = box(m, 0, 0, 0, root), pane = box(new THREE.MeshStandardMaterial({ transparent: true }), 0, 0, 1, wall);
    const s = still(root, { camera: new THREE.Camera(), quality });
    expect(root.children).toEqual([glass, hidden, own, morphed, told, wall]);
    expect(wall.children).toEqual([pane]);
    expect(wall.layers.mask).toBe(0);
    expect(s.originals).toEqual([wall]);
    s.dispose();
    expect(wall.layers.mask).toBe(1);
  });

  it('answers a raycast with the meshes as they were', () => {
    const scene = new THREE.Scene(), root = new THREE.Group();
    scene.add(root);
    const a = box(new THREE.MeshStandardMaterial(), 0, 0, -10, root);
    box(new THREE.MeshStandardMaterial(), 0, 0, -20, root);
    const s = still(root, { camera: new THREE.Camera(), quality });
    const hits = () => new THREE.Raycaster(new THREE.Vector3(0.1, 0.2, 0), new THREE.Vector3(0, 0, -1)).intersectObject(scene).map((h) => [h.object, h.distance]);
    expect(hits()).toHaveLength(2);
    expect(hits()[0]).toEqual([a, 9.5]);
    s.dispose();
    expect(a.parent).toBe(root);
    expect(scene.children).toEqual([root]);
    expect(hits()).toHaveLength(2);
  });

  it('cuts wide ground into blocks, without losing a triangle', () => {
    const root = new THREE.Group();
    root.add(new THREE.Mesh(new THREE.PlaneGeometry(400, 400, 100, 100).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial()));
    const s = still(root, { camera: new THREE.Camera(), quality });
    expect(s.about).toMatchObject({ pieces: 1, triangles: 20000, full: 20000 });
    s.update(camera([0, 2, 0], [0, 2, -1]));
    expect(s.about.triangles).toBeLessThan(14000);
    expect(s.about.triangles).toBeGreaterThan(2000);
  });

  it('can be turned off from the address', () => {
    vi.stubGlobal('location', { search: '?without=still' });
    const root = new THREE.Group();
    const a = box(new THREE.MeshStandardMaterial(), 0, 0, 0, root);
    const s = still(root, { camera: new THREE.Camera(), quality });
    expect(a.parent).toBe(root);
    expect(root.parent).toBe(s.group);
  });

  it('draws simpler versions once they come, and only from afar', async () => {
    await ready;
    vi.stubGlobal('Worker', class {
      onmessage?: (e: unknown) => void;
      postMessage(job: Parameters<typeof thin>[0]) { queueMicrotask(() => this.onmessage?.({ data: thin(job) })); }
      terminate() { /* Nothing runs. */ }
    });
    vi.resetModules();
    const { still: fresh } = await import('../src/scene/still.ts');
    const root = new THREE.Group();
    root.add(new THREE.Mesh(new THREE.SphereGeometry(1, 64, 48), new THREE.MeshStandardMaterial()));
    const s = fresh(root, { camera: new THREE.Camera(), quality });
    const { full } = s.about;
    await s.ready;
    s.update(camera([0, 0, 1.2], [0, 0, 0]));
    expect(s.about.triangles).toBe(full);
    s.update(camera([0, 0, 100], [0, 0, 0]));
    expect(s.about.triangles).toBeLessThan(full / 5);
    expect(s.about.triangles).toBeGreaterThan(20);
    s.update(camera([0, 0, 1.2], [0, 0, 0]));
    expect(s.about.triangles).toBe(full);
  });
});

describe('simplify', () => {
  it('answers with nothing where workers do not work', async () => {
    expect(await simplify(new THREE.SphereGeometry(1, 40, 30), [0.1])).toEqual([]);
  });
  it('stays within the error, also without shared points', async () => {
    await ready;
    for (const g of [new THREE.SphereGeometry(1, 64, 48), new THREE.SphereGeometry(1, 64, 48).toNonIndexed()]) {
      const { lists } = thin(task(g, [0.004, 0.03, 0.1]));
      expect(lists[0].length).toBeLessThan(6000 * 3);
      expect(lists[1].length).toBeLessThan(lists[0].length);
      expect(lists[2].length).toBeLessThan(lists[1].length);
      const mid = new THREE.Vector3(), v = new THREE.Vector3();
      for (let t = 0; t < lists[1].length; t += 3) {
        mid.set(0, 0, 0);
        for (let k = 0; k < 3; k++) mid.addScaledVector(v.fromBufferAttribute(g.attributes.position, lists[1][t + k]), 1 / 3);
        expect(mid.length()).toBeGreaterThan(0.93);
      }
    }
  });
});

describe('herd', () => {
  it('fills levels by distance and leaves out what is behind', () => {
    const of = (n: number) => new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), n);
    const near = of(2), far = of(5);
    const herd = new Herd([{ meshes: [near], until: 20 }, { meshes: [far], until: 100 }]);
    herd.begin(camera([0, 0, 0], [0, 0, -1]), 1);
    const add = (z: number) => herd.add(new THREE.Matrix4().makeTranslation(0, 0, z), 0, 0, z, 1);
    expect([-5, 5, -50, -200, -6, -7].map(add)).toEqual([0, -1, 1, -1, 0, -1]);
    herd.end();
    expect([near.count, far.count, near.visible]).toEqual([2, 1, true]);
    herd.begin(camera([0, 0, 0], [0, 0, -1]), 0.5);
    expect(add(-15)).toBe(1);
    expect(add(-60)).toBe(-1);
  });
  it('paints only the parts that have colours, and counts for lists of your own', () => {
    const of = () => new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 3);
    const body = of(), glass = of(), red = new THREE.Color('red'), got = new THREE.Color();
    body.setColorAt(0, red);
    const herd = new Herd([{ meshes: [body, glass], until: 50 }]);
    herd.begin(camera([0, 0, 0], [0, 0, -1]));
    for (const z of [-5, -9]) herd.add(new THREE.Matrix4(), 0, 0, z, 1, red);
    expect(herd.levels[0].count).toBe(2);
    body.getColorAt(1, got);
    expect(got.getHex()).toBe(red.getHex());
    expect(glass.instanceColor).toBeNull();
    const plain = of();
    new Herd([{ meshes: [plain], until: 50 }]).add(new THREE.Matrix4(), 0, 0, -5, 1, red);
    expect(plain.instanceColor).not.toBeNull();
  });
  it('tells what a camera sees', () => {
    const sight = new Sight().look(camera([0, 2, 0], [0, 2, -1]));
    expect(sight.away(0, 2, -7)).toBe(7);
    expect([sight.sees(0, 2, -7, 1), sight.sees(0, 2, 7, 1), sight.sees(0, 2, -7, 1, 5), sight.sees(0, 2, 0.5, 1)]).toEqual([true, false, false, true]);
  });
});

describe('kit', () => {
  it('makes one mesh for each finish', () => {
    const g = new Kit().from(1, 0, 0).box('matte', 0xff0000, 1, 1, 1).ball('matte', 0x00ff00, 1, { y: 2, sx: -1 }).tube('glow', 0xffffff, 1, 1, 1).build();
    expect(g.children).toHaveLength(2);
    const [matte, glow] = g.children as THREE.Mesh[];
    expect([matte.castShadow, glow.castShadow]).toEqual([true, false]);
    expect(matte.geometry.attributes.color.getX(0)).toBeCloseTo(1);
    // The mirrored ball still faces outwards.
    const p = drawn(matte).slice(-3), mid = p[0].clone().sub(new THREE.Vector3(1, 2, 0));
    if (signed(p).length() > 1e-9) expect(signed(p).dot(mid)).toBeGreaterThan(0);
  });
  it('lays a picture over parts in metres, along a plank', () => {
    expect(() => finishes({ bark: { make: () => new THREE.MeshStandardMaterial({ vertexColors: true }), repeat: 0 } })).toThrow(/metres/);
    finishes({ oak: { make: () => new THREE.MeshStandardMaterial({ vertexColors: true }), repeat: 0.5, along: true } });
    // Two metres of plank, one lying along z and one standing. Both are four repeats long and none wider than its side.
    for (const [w, h, d] of [[0.1, 0.2, 2], [0.1, 2, 0.2]]) {
      const { uv, position } = (new Kit().box('oak', 0xffffff, w, h, d, {}, 0).build().children[0] as THREE.Mesh).geometry.attributes;
      const long = d === 2 ? 2 : 1;
      let [low, high] = [Infinity, -Infinity];
      for (let i = 0; i < uv.count; i++) {
        low = Math.min(low, uv.getX(i));
        high = Math.max(high, uv.getX(i));
        if (Math.abs(uv.getX(i)) > 0.5) expect(uv.getX(i)).toBeCloseTo(position.getComponent(i, long) / 0.5);
        expect(Math.abs(uv.getY(i))).toBeLessThanOrEqual(0.2 + 1e-6);
      }
      expect(high - low).toBeCloseTo(4);
    }
    // Together with other parts, and turned.
    const { uv } = (new Kit().ball('oak', 0, 1).box('oak', 0, 1, 1, 1, { rx: 1 }).build().children[0] as THREE.Mesh).geometry.attributes;
    expect([...uv.array].every(Number.isFinite)).toBe(true);
  });
  it('builds coarser for weak phones, and glass throws no shadow', () => {
    const build = () => new Kit().tube('matte', 0, 1, 1, 1).ball('matte', 0, 1).box('matte', 0, 0.1, 0.1, 0.1).build().children[0] as THREE.Mesh;
    const fine = build().geometry.index!.count;
    Kit.coarse = true;
    const coarse = build().geometry.index!.count;
    Kit.coarse = false;
    expect(coarse).toBeLessThan(fine * 0.5);
    finishes({ pane: () => new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 0.5 }) });
    expect(new Kit().box('pane', 0, 1, 1, 1).build().children[0].castShadow).toBe(false);
  });
  it('takes finishes of the game, and says what is wrong', () => {
    expect(() => new Kit().box('jelly', 0, 1, 1, 1).build()).toThrow(/finishes/);
    finishes({ jelly: () => new THREE.MeshPhysicalMaterial({ vertexColors: true }) });
    expect((new Kit().box('jelly', 0, 1, 1, 1).build().children[0] as THREE.Mesh).material).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(() => finishes({ jelly: () => new THREE.MeshBasicMaterial() })).toThrow(/in use/);
  });
});

describe('particles', () => {
  it('sends only what is new', () => {
    const p = new Particles(10);
    const buffer = (p.mesh.geometry.attributes.born as THREE.InterleavedBufferAttribute).data;
    const sent = () => { const r = buffer.updateRanges.map(({ start, count }) => [start / 24, count / 24]); buffer.onUploadCallback(); return r; };
    expect(sent()).toEqual([[0, 10]]);
    p.burst(sparks(), { x: 0, y: 1, z: 0 }, 4);
    p.frame(0.1);
    expect(sent()).toEqual([[0, 4]]);
    expect(p.mesh.visible).toBe(true);
    for (let i = 0; i < 8; i++) p.spawn(particle(0, 'red'), 0, 0, 0);
    p.frame(0.1);
    expect(sent()).toEqual([[0, 2], [4, 6]]);
    p.frame(60);
    expect(p.mesh.visible).toBe(false);
  });
});

it('the town is the same every time, and heavy', () => {
  let [n, triangles] = [0, 0];
  const materials = new Set<unknown>();
  const t = town(2), again = town(2);
  t.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    n++;
    materials.add(o.material);
    triangles += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3;
  });
  expect(n).toBeGreaterThan(600);
  expect(triangles).toBeGreaterThan(200_000);
  expect(materials.size).toBeGreaterThan(14);
  expect(again.children.map((o) => o.position.x)).toEqual(t.children.map((o) => o.position.x));
});
