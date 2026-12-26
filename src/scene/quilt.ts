/**
 * Many pieces that never move and share a material, drawn in one call. All their points lie in one shape, where they
 * stand in the world. Its list of triangles is put together from the pieces in view, and a second one behind it from
 * those that throw shadows, which are often others: a tower behind you darkens the street before you.
 */
import * as THREE from 'three';
import { MOST, Patch, type Choice } from './patch.ts';
import type { Shape } from './shape.ts';

export interface Piece { shape: Shape; matrix: THREE.Matrix4 }
/** Called when a lamp throws shadows, with its camera. */
export type OnShadow = (camera: THREE.Camera) => void;

const v = new THREE.Vector3();
const normal = new THREE.Matrix3();
const room = new THREE.Box3();

export class Quilt extends Patch {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  /** For each piece its versions, as numbers of the quilt's own points, so that a new list is only copying. */
  private lists: (Uint32Array | undefined)[];
  private first: Uint32Array;
  private flipped: Uint8Array;
  /** Where the list for shadows starts. */
  private half: number;
  private counted = { seen: 0, cast: 0 };
  private changed = { seen: false, cast: false };

  constructor(pieces: readonly Piece[], material: THREE.Material, casts: boolean, onShadow?: OnShadow) {
    super(pieces.length, casts);
    const points = pieces.reduce((n, { shape }) => n + shape.g.attributes.position.count, 0);
    const corners = pieces.reduce((n, { shape }) => n + shape.triangles * 3, 0);
    this.half = corners;
    this.lists = new Array<Uint32Array | undefined>(pieces.length * MOST);
    this.first = new Uint32Array(pieces.length);
    this.flipped = new Uint8Array(pieces.length);
    const g = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(pieces[0].shape.g.attributes)) {
      const moves = name === 'position' || name === 'normal' || name === 'tangent';
      const array = moves || !(a instanceof THREE.BufferAttribute) ? new Float32Array(points * a.itemSize) : new (a.array.constructor as new (n: number) => THREE.TypedArray)(points * a.itemSize);
      const list = new THREE.BufferAttribute(array, a.itemSize, moves || !(a instanceof THREE.BufferAttribute) ? false : a.normalized);
      if (a instanceof THREE.BufferAttribute) list.gpuType = a.gpuType;
      g.setAttribute(name, list);
    }
    let at = 0;
    pieces.forEach(({ shape, matrix }, i) => {
      this.first[i] = at;
      this.flipped[i] = matrix.determinant() < 0 ? 1 : 0;
      const n = shape.g.attributes.position.count;
      for (const name of Object.keys(g.attributes)) sew(name, shape.g.attributes[name], g.attributes[name].array as Float32Array, at, matrix);
      const p = g.attributes.position.array;
      room.makeEmpty();
      for (let k = at * 3; k < (at + n) * 3; k += 3) room.expandByPoint(v.set(p[k], p[k + 1], p[k + 2]));
      this.lists[i * MOST] = this.own(i, shape.g.index!.array);
      this.place(i, room, shape.triangles);
      at += n;
    });
    const index = new THREE.BufferAttribute(new Uint32Array(corners * (casts ? 2 : 1)), 1).setUsage(THREE.DynamicDrawUsage);
    index.onUploadCallback = () => { this.changed.seen = this.changed.cast = false; };
    g.setIndex(index);
    g.boundingBox = new THREE.Box3(new THREE.Vector3(...this.whole.slice(0, 3)), new THREE.Vector3(...this.whole.slice(3)));
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.castShadow = casts;
    // Its pieces are looked at one by one.
    this.mesh.frustumCulled = false;
    if (casts) {
      this.mesh.onBeforeShadow = (_r, _o, _c, camera) => {
        onShadow?.(camera);
        g.setDrawRange(this.half, this.counted.cast || -1);
      };
      this.mesh.onAfterShadow = () => this.range();
    }
    // All of it, until someone says from where it is seen.
    this.seen.count = pieces.length;
    this.fill(this.seen);
    if (this.cast) {
      this.cast.count = pieces.length;
      this.fill(this.cast);
    }
  }
  /** A list as numbers of the quilt's points. In a mirror, triangles turn the other way. */
  private own(i: number, list: ArrayLike<number>): Uint32Array {
    const out = new Uint32Array(list.length);
    const from = this.first[i];
    const [b, c] = this.flipped[i] ? [2, 1] : [1, 2];
    for (let k = 0; k + 2 < list.length; k += 3) {
      out[k] = list[k] + from;
      out[k + 1] = list[k + b] + from;
      out[k + 2] = list[k + c] + from;
    }
    return out;
  }
  /** Simpler versions of a piece have come, from fine to coarse, with how far they stray in metres. */
  give(i: number, lists: readonly Uint32Array[], errors: readonly number[]): void {
    let l = 0;
    lists.forEach((list, k) => {
      // One that saves next to nothing is not worth its memory.
      if (l + 1 >= MOST || list.length / 3 > this.counts[i * MOST + l] * 0.85) return;
      l++;
      this.lists[i * MOST + l] = this.own(i, list);
      this.counts[i * MOST + l] = list.length / 3;
      this.errors[i * MOST + l] = errors[k];
    });
  }
  protected fill(c: Choice): void {
    const index = this.mesh.geometry.index!;
    const array = index.array as Uint32Array;
    const which = c === this.cast ? 'cast' : 'seen';
    const start = c === this.cast ? this.half : 0;
    let at = start;
    for (let i = 0; i < this.n; i++) {
      if (c.at[i] < 0) continue;
      const list = this.lists[i * MOST + c.at[i]]!;
      array.set(list, at);
      at += list.length;
    }
    this.counted[which] = at - start;
    // Both halves may wait to be sent, one of them since an earlier picture.
    this.changed[which] = true;
    index.clearUpdateRanges();
    if (this.changed.seen && this.counted.seen) index.addUpdateRange(0, this.counted.seen);
    if (this.changed.cast && this.counted.cast) index.addUpdateRange(this.half, this.counted.cast);
    if (index.updateRanges.length) index.needsUpdate = true;
    this.mesh.visible = this.counted.seen + this.counted.cast > 0;
    this.range();
  }
  /** With nothing in view, a count below zero makes three.js leave before the draw. */
  private range(): void {
    this.mesh.geometry.setDrawRange(0, this.counted.seen || -1);
  }
}

function sew(name: string, from: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, to: Float32Array, at: number, matrix: THREE.Matrix4): void {
  const { count, itemSize } = from;
  let o = at * itemSize;
  if (name === 'position') {
    for (let i = 0; i < count; i++, o += 3) v.fromBufferAttribute(from, i).applyMatrix4(matrix).toArray(to, o);
  } else if (name === 'normal') {
    normal.getNormalMatrix(matrix);
    for (let i = 0; i < count; i++, o += 3) v.fromBufferAttribute(from, i).applyMatrix3(normal).normalize().toArray(to, o);
  } else if (name === 'tangent') {
    for (let i = 0; i < count; i++, o += itemSize) {
      v.fromBufferAttribute(from, i).transformDirection(matrix).toArray(to, o);
      if (itemSize > 3) to[o + 3] = from.getW(i);
    }
  } else if (from instanceof THREE.BufferAttribute) to.set(from.array.subarray(0, count * itemSize) as Float32Array, o);
  else for (let i = 0; i < count; i++) for (let k = 0; k < itemSize; k++) to[o++] = from.getComponent(i, k);
}
