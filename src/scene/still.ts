/**
 * Takes a tree of ordinary meshes that never move and makes it cheap to draw, looking the same. Shapes that repeat
 * become instances, everything else is merged by material, and only what is in view is drawn, as finely as its distance
 * asks for. The meshes themselves leave the scene, but a raycast against `group` still hits them.
 */
import * as THREE from 'three';
import { testing, without } from '../core/flags.ts';
import { View } from './patch.ts';
import { Quilt, type Piece } from './quilt.ts';
import { cut, custom, looks, needs, tidy, twins, type Shape } from './shape.ts';
import { LEAST, simplify } from './simplify.ts';
import { Stand } from './stand.ts';
import { stow, unstow } from './stow.ts';

export interface StillContext {
  camera: THREE.Camera;
  renderer?: { getDrawingBufferSize(to: THREE.Vector2): THREE.Vector2 };
  /** `reach` 1 is the best quality; below that, detail and small things go earlier. */
  quality?: { readonly now: { readonly reach: number }; readonly phone?: boolean };
}
export interface StillOptions {
  /** How often a shape must repeat to become instances. Small shapes are merged all the same. */
  repeat?: number;
  /** Materials with shader code of their own (`onBeforeCompile`) may be merged as well. Say so when that code does not use where a point is within its shape. */
  custom?: boolean;
  /** How many pixels a shape may stray. Lower is finer. */
  miss?: number;
  /** Things smaller than so many pixels are not drawn. */
  small?: number;
  /** Drops the page's copy of merged shapes once the card has them. Phones do unless told not to. */
  stow?: boolean;
}
export interface Still {
  /** What is drawn. A raycast against it gives hits on the original meshes. */
  readonly group: THREE.Group;
  /** The meshes that were taken in. They are not in the scene any more. */
  readonly originals: readonly THREE.Mesh[];
  /** Call once a frame before drawing (Stage does). `sun` is the light that casts shadows; without it all casters are drawn into shadow maps. */
  update(camera: THREE.Camera, sun?: THREE.DirectionalLight): void;
  /** Settles when all simpler versions are there. Nothing has to wait for it. */
  readonly ready: Promise<void>;
  /** `pieces`: meshes taken in. `meshes`: how many draw them now. `triangles`: in the lists for the view now, `shadows` for the sun, `full` as they were made. */
  readonly about: { pieces: number; meshes: number; triangles: number; shadows: number; full: number; left: Record<string, number> };
  /** Frees the merged shapes and puts the original meshes back where they were. */
  dispose(): void;
}

/** How far the simpler versions may stray, in metres. */
const ERRORS = [0.004, 0.012, 0.035, 0.1, 0.25];
/** Triangles in one quilt. Larger ones take too long to put together anew when you turn round. */
const FULL = 120_000;
/** Metres beyond the sun's box and the view that are kept in the lists. */
const SLACK = 6;

const none = () => undefined;
const size = new THREE.Vector2();
const hit = new THREE.Box3();

/** Why a mesh stays as it is, if it does. */
function why(o: THREE.Mesh, free: boolean, uses: Map<THREE.BufferGeometry, number>): string | undefined {
  const proto = THREE.Object3D.prototype;
  const { geometry: g } = o;
  if ('isSkinnedMesh' in o) return 'skinned';
  if ('isInstancedMesh' in o || 'isBatchedMesh' in o) return 'instanced already';
  if (!g?.attributes?.position || 'isInstancedBufferGeometry' in g) return 'no plain shape';
  if (Object.keys(g.morphAttributes).length) return 'morphed';
  if (o.onBeforeRender !== proto.onBeforeRender || o.onAfterRender !== proto.onAfterRender || o.onBeforeShadow !== proto.onBeforeShadow || o.onAfterShadow !== proto.onAfterShadow) return 'onBeforeRender';
  for (const m of [o.material].flat()) {
    if (!m || !m.visible) return 'invisible material';
    // These are drawn from far to near, one by one, or they would hide each other.
    if (m.transparent || !m.depthWrite || !m.depthTest || ('transmission' in m && (m.transmission as number) > 0)) return 'transparent';
    if ('isShaderMaterial' in m) return 'ShaderMaterial';
    // As instances it still knows where a point is within its shape. Alone there is nothing to gain.
    if (custom(m) && !free && (Array.isArray(o.material) || uses.get(o.geometry)! < 2)) return 'own shader code';
    if ('displacementMap' in m && m.displacementMap) return 'displacementMap';
  }
  return undefined;
}

interface Entry { shape: Shape; matrix: THREE.Matrix4; material: THREE.Material; mesh: THREE.Mesh; scale: number; free: boolean; skewed: boolean }

export function still(root: THREE.Object3D, ctx: StillContext, options: StillOptions = {}): Still {
  const { repeat = 12, custom: free = false, miss = 1, small = 1.5 } = options;
  const group = new THREE.Group();
  group.name = 'still';
  // Everything in it is where it stands in the world, whatever it hangs on.
  group.matrixAutoUpdate = group.matrixWorldAutoUpdate = false;
  let top = root;
  while (top.parent) top = top.parent;
  root.updateWorldMatrix(true, true);
  if (top === root && !('isScene' in root)) group.add(root);
  else top.add(group);

  const originals: THREE.Mesh[] = [];
  const left: Record<string, number> = {};
  if (without('still')) return { group, originals, update: none, ready: Promise.resolve(), get about() { return { pieces: 0, meshes: 0, triangles: 0, shadows: 0, full: 0, left }; }, dispose: () => void group.removeFromParent() };
  const lod = !without('lod');

  // Which meshes are taken in, and which branches of the tree hold nothing else.
  const uses = new Map<THREE.BufferGeometry, number>();
  root.traverse((o) => { if (o instanceof THREE.Mesh) uses.set(o.geometry, (uses.get(o.geometry) ?? 0) + 1); });
  const taken = new Set<THREE.Mesh>();
  const gone: { o: THREE.Object3D; parent: THREE.Object3D }[] = [];
  const masked: { o: THREE.Object3D; mask: number }[] = [];
  const leave = (reason: string) => { left[reason] = (left[reason] ?? 0) + 1; return false; };
  function walk(o: THREE.Object3D): boolean {
    if (o === group) return false;
    if (!o.visible) return leave('hidden');
    if (o.userData.still === false) return leave('userData.still = false');
    if ('isLOD' in o || 'isBone' in o) return leave(o.type);
    if ('isGroup' in o && o.renderOrder) return leave('group with renderOrder');
    let clean = o.type === 'Object3D' || o.type === 'Group';
    if ('isMesh' in o) {
      const reason = why(o as THREE.Mesh, free, uses);
      if (reason) leave(reason);
      // What hangs on a body moves with it.
      if (reason === 'skinned') return false;
      clean = !reason;
      if (clean) taken.add(o as THREE.Mesh);
    } else if (!o.children.length) return false;
    const whole = o.children.filter((c) => walk(c));
    if (o !== root && clean && whole.length === o.children.length) return true;
    for (const c of whole) gone.push({ o: c, parent: o });
    // It must stay for what hangs on it, but not be drawn.
    if (taken.has(o as THREE.Mesh)) masked.push({ o, mask: o.layers.mask });
    return false;
  }
  walk(root);

  // One entry for each part with one material.
  const twin = twins();
  const byLook = new Map<string, THREE.Material>();
  const shared = new Map<THREE.Material, THREE.Material>();
  const one = (m: THREE.Material) => {
    let first = shared.get(m);
    if (!first) {
      const key = looks(m);
      first = (key && byLook.get(key)) || m;
      if (key) byLook.set(key, first);
      shared.set(m, first);
    }
    return first;
  };
  const shapes = new Map<string, Shape>();
  const wants = new Map<string, string[]>();
  const groups = new Map<string, Entry[]>();
  const v = new THREE.Vector3();
  let full = 0;
  const ids = new Map<object, number>();
  const id = (o: object) => { let n = ids.get(o); if (n === undefined) ids.set(o, (n = ids.size)); return n; };
  for (const mesh of taken) {
    const g = twin(mesh.geometry);
    const all = g.index?.count ?? g.attributes.position.count;
    const start = Math.max(0, g.drawRange.start), end = Math.min(all, g.drawRange.start + g.drawRange.count);
    const parts = Array.isArray(mesh.material)
      ? g.groups.map((p) => ({ start: Math.max(start, p.start), end: Math.min(end, p.start + p.count), material: (mesh.material as THREE.Material[])[p.materialIndex ?? 0] }))
      : [{ start, end, material: mesh.material }];
    const matrix = mesh.matrixWorld;
    const e = matrix.elements;
    const scale = Math.max(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10]));
    // Instances get their light wrong when they are pulled askew.
    const askew = (a: number, b: number) => Math.abs(e[a] * e[b] + e[a + 1] * e[b + 1] + e[a + 2] * e[b + 2]) > 1e-3 * scale * scale;
    const skewed = askew(0, 4) || askew(0, 8) || askew(4, 8);
    originals.push(mesh);
    for (const p of parts) {
      const count = Math.floor((p.end - p.start) / 3) * 3;
      if (count <= 0 || !p.material || !(scale > 0)) continue;
      const material = one(p.material);
      const pair = `${id(g)}/${id(material)}`;
      let names = wants.get(pair);
      if (!names) wants.set(pair, (names = needs(material, g)));
      const key = `${id(g)}|${p.start}|${count}|${names.join()}`;
      let shape = shapes.get(key);
      if (!shape) shapes.set(key, (shape = tidy(g, p.start, count, names)));
      full += shape.triangles;
      const flags = [id(material), mesh.castShadow, mesh.receiveShadow, mesh.renderOrder, mesh.layers.mask, mesh.customDepthMaterial ? id(mesh.customDepthMaterial) : '', mesh.customDistanceMaterial ? id(mesh.customDistanceMaterial) : ''].join();
      const to = `${flags}|${id(shape)}|${matrix.determinant() < 0}`;
      let list = groups.get(to);
      if (!list) groups.set(to, (list = []));
      list.push({ shape, matrix, material, mesh, scale, free: free || !custom(material), skewed });
    }
  }

  const quilts: Quilt[] = [];
  const stands: Stand[] = [];
  /** Who uses a shape, and gets its simpler versions. */
  const users = new Map<Shape, { scale: number; uses: number; give: (lists: Uint32Array[], errors: number[]) => void }[]>();
  const use = (shape: Shape, scale: number, uses: number, give: (lists: Uint32Array[], errors: number[]) => void) => {
    if (!users.has(shape)) users.set(shape, []);
    users.get(shape)!.push({ scale, uses, give });
  };
  const finish = (mesh: THREE.Mesh, like: THREE.Mesh) => {
    mesh.receiveShadow = like.receiveShadow;
    mesh.renderOrder = like.renderOrder;
    mesh.layers.mask = like.layers.mask;
    mesh.customDepthMaterial = like.customDepthMaterial;
    mesh.customDistanceMaterial = like.customDistanceMaterial;
    mesh.matrixAutoUpdate = false;
    // The group answers for them, with the originals.
    mesh.raycast = none;
    group.add(mesh);
  };
  let sunCamera: THREE.Camera | undefined;
  /** Set when a lamp other than the sun throws shadows. */
  let lamps = false;
  const onShadow = (camera: THREE.Camera) => { if (camera !== sunCamera) lamps = true; };
  let dirty = true;

  const quilted = new Map<string, Entry[]>();
  const repeated: Entry[][] = [];
  for (const [key, list] of groups) {
    const [{ shape, free: mergeable }] = list;
    // A handful of triangles is cheaper merged: a draw of its own costs more than a few points twice.
    const often = list.length >= repeat && (shape.triangles >= 100 || shape.triangles * list.length >= 20_000) && !list.some((x) => x.skewed);
    if (often || !mergeable) repeated.push(list);
    else {
      const layout = Object.entries(shape.g.attributes).map(([name, a]) => `${name}:${a.itemSize}:${a instanceof THREE.BufferAttribute ? `${a.array.constructor.name}:${a.normalized}:${a.gpuType}` : ''}`).join();
      const to = `${key.split('|')[0]}|${layout}`;
      quilted.set(to, [...(quilted.get(to) ?? []), ...list]);
    }
  }
  for (const list of quilted.values()) {
    const pieces = list.flatMap((x) => cut(x.shape, x.matrix).map((shape) => ({ ...x, shape })));
    const rooms = new Map<Entry, number>();
    for (const p of pieces) {
      if (!p.shape.g.boundingBox) p.shape.g.computeBoundingBox();
      p.shape.g.boundingBox!.getCenter(v).applyMatrix4(p.matrix);
      rooms.set(p, curve(v.x, v.z));
    }
    // Neighbours next to each other, so that one quilt covers one quarter of the town and can be skipped whole.
    pieces.sort((a, b) => rooms.get(a)! - rooms.get(b)!);
    for (let from = 0, to = 0; from < pieces.length; from = to) {
      for (let sum = 0; to < pieces.length && (to === from || sum + pieces[to].shape.triangles <= FULL); to++) sum += pieces[to].shape.triangles;
      const some = pieces.slice(from, to);
      const [{ mesh: like, material }] = some;
      const quilt = new Quilt(some satisfies Piece[], material, like.castShadow, onShadow);
      quilts.push(quilt);
      finish(quilt.mesh, like);
      if (options.stow ?? ctx.quality?.phone) stow(quilt.mesh.geometry);
      some.forEach(({ shape, scale }, i) => use(shape, scale, 1, (lists, errors) => quilt.give(i, lists, errors.map((x) => x * scale))));
    }
  }
  for (const list of repeated) {
    const [{ shape, material, mesh: like }] = list;
    const stand = new Stand(shape, list.map((x) => x.matrix), material, like.castShadow, onShadow);
    stands.push(stand);
    finish(stand.meshes[0], like);
    if (stand.shadow) finish(stand.shadow, like);
    const scales = list.map((x) => x.scale);
    use(shape, scales.reduce((a, b) => Math.max(a, b)), list.length, (lists, errors) => { for (const mesh of stand.give(lists, errors, scales)) finish(mesh, like); });
  }
  // Off their tree, three.js would put them back where they stand within it when somebody asks, so that is written down.
  const frozen: THREE.Object3D[] = [];
  for (const { o, parent } of gone) {
    o.traverse((c) => { if (c.matrixWorldAutoUpdate) { c.matrixWorldAutoUpdate = false; frozen.push(c); } });
    if (o.parent === parent) parent.remove(o);
  }
  for (const { o } of masked) o.layers.mask = 0;

  const bounds = originals.map((o) => {
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    return o.geometry.boundingBox!.clone().applyMatrix4(o.matrixWorld);
  });
  const masks = new Map(masked.map(({ o, mask }) => [o, mask]));
  group.raycast = (ray, hits) => {
    originals.forEach((o, i) => {
      if (!((masks.get(o) ?? o.layers.mask) & ray.layers.mask) || !ray.ray.intersectsBox(hit.copy(bounds[i]))) return;
      o.raycast(ray, hits);
    });
  };
  if (testing() && Object.keys(left).length) console.info('still: left as they are', left);

  // The largest savings first, a few at a time, so the page never has to copy the whole town at once.
  let over = false;
  const jobs = lod ? [...users].filter(([s]) => s.triangles >= LEAST).sort(([a, x], [b, y]) => b.triangles * sum(y) - a.triangles * sum(x)) : [];
  const ready = Promise.all([0, 1, 2].map(async () => {
    for (let job = jobs.shift(); job && !over; job = jobs.shift()) {
      const [shape, all] = job;
      const scale = all.reduce((n, x) => Math.max(n, x.scale), 0);
      const lists = await simplify(shape.g, ERRORS, { lock: shape.lock, scale });
      if (over || !lists.length) continue;
      const errors = ERRORS.map((x) => x / scale);
      for (const { give } of all) give(lists, errors);
      dirty = true;
    }
  })).then(none);

  const view = new View();
  const sunView = new View();
  const patches = [...quilts, ...stands];
  function update(camera: THREE.Camera, sun?: THREE.DirectionalLight): void {
    camera.updateWorldMatrix(true, false);
    const height = ctx.renderer?.getDrawingBufferSize(size).y || 1080;
    const reach = ctx.quality?.now.reach || 1;
    const seen = view.from(camera, (camera.projectionMatrix.elements[5] * height) / 2, miss / reach, lod ? small / reach : 0, 0.25, SLACK / 2);
    let cast: boolean;
    if (sun?.castShadow && !lamps) {
      // What three.js does itself just before it draws the shadows.
      sun.updateWorldMatrix(true, false);
      sun.target.updateWorldMatrix(true, false);
      sun.shadow.updateMatrices(sun);
      const c = sunCamera = sun.shadow.camera;
      const pixel = ((c.right - c.left) / c.zoom || 1) / sun.shadow.mapSize.x;
      cast = sunView.from(c, 1 / pixel, 0.8, lod ? 1 : 0, 0, SLACK);
    } else cast = sunView.everything();
    for (const p of patches) {
      if (seen || dirty) p.look(view, p.seen);
      if (p.cast && (cast || dirty)) p.look(sunView, p.cast);
    }
    dirty = false;
  }
  return {
    group, originals, update, ready,
    get about() {
      let [meshes, triangles, shadows] = [0, 0, 0];
      for (const c of group.children) if (c.visible && 'isMesh' in c) meshes++;
      for (const p of patches) {
        triangles += p.drawn(p.seen);
        shadows += p.drawn(p.cast);
      }
      return { pieces: originals.length, meshes, triangles, shadows, full, left };
    },
    dispose() {
      if (over) return;
      over = true;
      for (const { mesh } of quilts) {
        unstow(mesh.geometry);
        mesh.geometry.dispose();
      }
      for (const s of stands) s.dispose();
      for (const { o, mask } of masked) o.layers.mask = mask;
      for (const o of frozen) o.matrixWorldAutoUpdate = true;
      for (const { o, parent } of gone) if (!o.parent) parent.add(o);
      const { parent } = group;
      group.removeFromParent();
      // It hung on the group only because it hung on nothing.
      if (root.parent === group) parent ? parent.add(root) : root.removeFromParent();
      group.clear();
    },
  };
}
const sum = (list: { uses: number }[]) => list.reduce((n, x) => n + x.uses, 0);
/** A number that is close for places that are close: the way a Z runs through squares in squares of 16 m. */
function curve(x: number, z: number): number {
  let [a, b, out] = [Math.floor(x / 16) + 32768, Math.floor(z / 16) + 32768, 0];
  for (let k = 0, bit = 1; k < 16; k++, bit *= 4) {
    out += ((a & 1) + (b & 1) * 2) * bit;
    a >>= 1;
    b >>= 1;
  }
  return out;
}
