/** Getting shapes ready to be merged or repeated: only what shows, points shared, and copies of one shape found to be one. */
import * as THREE from 'three';
import { weld } from './weld.ts';

export type Attribute = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
export interface Shape {
  /** With a list of triangles that covers all of it. */
  g: THREE.BufferGeometry;
  triangles: number;
  /** Cut from a larger shape, so its edges must stay where they are. */
  lock: boolean;
}

const plain = (a: Attribute): a is THREE.BufferAttribute => a instanceof THREE.BufferAttribute;

/** The part of a shape that is drawn, with only the lists in `names`. Shares the lists with the original where it can. */
export function tidy(g: THREE.BufferGeometry, start: number, count: number, names: readonly string[], lock = false): Shape {
  const out = new THREE.BufferGeometry();
  if (g.index && start === 0 && count === g.index.count) {
    for (const name of names) out.setAttribute(name, g.attributes[name]);
    out.setIndex(g.index);
    return { g: out, triangles: Math.floor(count / 3), lock };
  }
  let list: Uint32Array;
  if (g.index) list = Uint32Array.from(g.index.array.subarray(start, start + count));
  else {
    list = Uint32Array.from({ length: count }, (_, i) => start + i);
    // Without a list of triangles every corner is a point of its own. Sharing the equal ones saves the card work, and
    // simpler versions cannot be made without it.
    const rest = names.filter((n) => n !== 'position');
    const wide = rest.reduce((n, name) => n + g.attributes[name].itemSize, 0);
    const all = g.attributes.position.count;
    const extra = new Float32Array(all * wide);
    let at = 0;
    for (const name of rest) {
      const a = g.attributes[name];
      for (let i = 0; i < all; i++) for (let k = 0; k < a.itemSize; k++) extra[i * wide + at + k] = a.getComponent(i, k);
      at += a.itemSize;
    }
    list = weld(list, floats(g.attributes.position, 3), extra, wide);
  }
  return pick(g, list, names, lock);
}
/** Only these triangles, and only the points they use. */
export function pick(g: THREE.BufferGeometry, list: Uint32Array, names: readonly string[], lock: boolean): Shape {
  const out = new THREE.BufferGeometry();
  const now = new Int32Array(g.attributes.position.count).fill(-1);
  const old: number[] = [];
  const index = new Uint32Array(list.length - (list.length % 3));
  for (let k = 0; k < index.length; k++) {
    if (now[list[k]] < 0) now[list[k]] = old.push(list[k]) - 1;
    index[k] = now[list[k]];
  }
  for (const name of names) {
    const a = g.attributes[name];
    const size = a.itemSize;
    if (plain(a)) {
      const from = a.array;
      const to = new (from.constructor as new (n: number) => THREE.TypedArray)(old.length * size);
      for (let i = 0; i < old.length; i++) for (let k = 0; k < size; k++) to[i * size + k] = from[old[i] * size + k];
      const next = new THREE.BufferAttribute(to, size, a.normalized);
      next.gpuType = a.gpuType;
      out.setAttribute(name, next);
    } else {
      const to = new Float32Array(old.length * size);
      for (let i = 0; i < old.length; i++) for (let k = 0; k < size; k++) to[i * size + k] = a.getComponent(old[i], k);
      out.setAttribute(name, new THREE.BufferAttribute(to, size));
    }
  }
  out.setIndex(new THREE.BufferAttribute(index, 1));
  return { g: out, triangles: index.length / 3, lock };
}
export function floats(a: Attribute, size: number): Float32Array {
  if (plain(a) && a.array instanceof Float32Array && a.itemSize === size) return a.array;
  const out = new Float32Array(a.count * size);
  for (let i = 0; i < a.count; i++) for (let k = 0; k < size; k++) out[i * size + k] = a.getComponent(i, k);
  return out;
}

const BLOCK = 2000;
/** A shape as wide as a hillside is never wholly out of view, so it is cut into blocks of about 2,000 triangles that can be. */
export function cut(shape: Shape, matrix: THREE.Matrix4): Shape[] {
  if (shape.triangles < BLOCK * 4) return [shape];
  const { g } = shape;
  const p = floats(g.attributes.position, 3);
  const index = g.index!.array;
  const e = matrix.elements;
  const x = new Float32Array(shape.triangles), z = new Float32Array(shape.triangles);
  let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let t = 0; t < shape.triangles; t++) {
    let [a, b, c] = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const i = index[t * 3 + k] * 3;
      a += p[i] / 3; b += p[i + 1] / 3; c += p[i + 2] / 3;
    }
    const X = x[t] = e[0] * a + e[4] * b + e[8] * c, Z = z[t] = e[2] * a + e[6] * b + e[10] * c;
    if (X < x0) x0 = X; if (X > x1) x1 = X; if (Z < z0) z0 = Z; if (Z > z1) z1 = Z;
  }
  const wide = Math.max(x1 - x0, z1 - z0);
  if (wide < 40) return [shape];
  const cell = Math.max(12, Math.sqrt((Math.max(1, x1 - x0) * Math.max(1, z1 - z0)) / (shape.triangles / BLOCK)));
  const across = Math.floor((x1 - x0) / cell) + 1;
  const cells = new Map<number, number[]>();
  for (let t = 0; t < shape.triangles; t++) {
    const key = Math.floor((x[t] - x0) / cell) + across * Math.floor((z[t] - z0) / cell);
    let list = cells.get(key);
    if (!list) cells.set(key, (list = []));
    list.push(index[t * 3], index[t * 3 + 1], index[t * 3 + 2]);
  }
  const names = Object.keys(g.attributes);
  return [...cells.values()].map((list) => pick(g, Uint32Array.from(list), names, true));
}

const equal = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};
/** Games often make the same box a thousand times. This finds the first one that is equal in every number. */
export function twins(): (g: THREE.BufferGeometry) => THREE.BufferGeometry {
  const known = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
  const byHash = new Map<string, THREE.BufferGeometry[]>();
  const same = (a: THREE.BufferGeometry, b: THREE.BufferGeometry) => {
    const names = Object.keys(a.attributes);
    return names.length === Object.keys(b.attributes).length && !a.index === !b.index && (!a.index || equal(a.index.array, b.index!.array))
      && a.drawRange.start === b.drawRange.start && a.drawRange.count === b.drawRange.count
      && a.groups.length === b.groups.length && a.groups.every((x, i) => x.start === b.groups[i].start && x.count === b.groups[i].count && x.materialIndex === b.groups[i].materialIndex)
      && names.every((name) => {
        const [x, y] = [a.attributes[name], b.attributes[name]];
        return y && plain(x) && plain(y) && x.itemSize === y.itemSize && x.normalized === y.normalized && x.array.constructor === y.array.constructor && equal(x.array, y.array);
      });
  };
  return (g) => {
    const first = known.get(g);
    if (first) return first;
    let found = g;
    const p = g.attributes.position;
    if (plain(p)) {
      let h = 0x811c9dc5;
      const { array } = p;
      if (array instanceof Float32Array) {
        const bits = new Uint32Array(array.buffer, array.byteOffset, array.length);
        for (let i = 0; i < bits.length; i++) h = Math.imul(h ^ bits[i], 16777619);
      } else for (let i = 0; i < array.length; i++) h = Math.imul(h ^ array[i], 16777619);
      const key = `${h}:${array.length}:${g.index?.count}`;
      const list = byHash.get(key) ?? [];
      const twin = list.find((other) => same(other, g));
      if (twin) found = twin;
      else byHash.set(key, [...list, g]);
    }
    known.set(g, found);
    return found;
  };
}

/** Everything about a material that shows, as text. Undefined when that cannot be known, as with shader code of its own. */
export function looks(m: THREE.Material): string | undefined {
  if (m.userData.own) return undefined;
  const out = [m.type];
  for (const [key, v] of Object.entries(m) as [string, unknown][]) {
    if (key === 'uuid' || key === 'name' || key === 'version' || key === 'userData' || key === '_listeners') continue;
    if (v === null || v === undefined || typeof v !== 'object') {
      if (typeof v === 'function') return undefined;
      out.push(`${key}=${String(v)}`);
    } else if ('isTexture' in v) out.push(`${key}=${(v as THREE.Texture).uuid}`);
    else if ('toArray' in v) out.push(`${key}=${(v as THREE.Color).toArray().join()}`);
    else out.push(`${key}=${JSON.stringify(v)}`);
  }
  return out.join(';');
}

const KNOWN = /^Mesh(Basic|Lambert|Phong|Standard|Physical|Toon|Matcap)Material$/;
/** Shader code of the game's own, which may use where points are in the shape itself. */
export const custom = (m: THREE.Material) => 'isShaderMaterial' in m || m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile;
/** The lists of a shape that this material looks at. Leaving out the rest lets more be merged and saves memory. */
export function needs(m: THREE.Material, g: THREE.BufferGeometry): string[] {
  const all = Object.keys(g.attributes).sort();
  if (custom(m) || !KNOWN.test(m.type)) return all;
  const want = new Set(['position', 'normal']);
  if (m.vertexColors) want.add('color');
  for (const v of Object.values(m) as unknown[]) if (v && typeof v === 'object' && 'isTexture' in v) want.add((v as THREE.Texture).channel ? `uv${(v as THREE.Texture).channel}` : 'uv');
  if ('normalMap' in m && m.normalMap) want.add('tangent');
  return all.filter((name) => want.has(name));
}
