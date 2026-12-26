/**
 * Choosing what to draw of many pieces that never move. A list of pieces is made with a margin and kept until something
 * in view is missing or too coarse, or far too much is in it: making the list is what costs, not having a little extra.
 */
import * as THREE from 'three';

/** Versions of one piece, the full one included. */
export const MOST = 6;

const both = new THREE.Matrix4();
const frustum = new THREE.Frustum();
const wider = new THREE.Matrix4();

/** A camera or the sun: what it sees, and how large things are in its picture. */
export class View {
  /** Six planes each: exactly what is seen, and with the margin. Without them it sees everything. */
  tight = new Float64Array(24);
  wide = new Float64Array(24);
  all = false;
  x = 0;
  y = 0;
  z = 0;
  /** Things are the same size at any distance. */
  flat = false;
  /** Pixels that a metre takes, a metre away. */
  sharp = 1;
  /** How many pixels a shape may stray, and how many it needs to be drawn at all. */
  miss = 1;
  small = 1.5;
  private was = new Float64Array(20);

  /** Returns whether anything is different from last time. `aside`: how much wider, as a share, and `more` metres on top. */
  from(camera: THREE.Camera, sharp: number, miss: number, small: number, aside: number, more: number): boolean {
    both.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const { was } = this;
    let same = !this.all;
    for (let i = 0; i < 16; i++) if (was[i] !== both.elements[i]) { was[i] = both.elements[i]; same = false; }
    if (was[16] !== sharp || was[17] !== miss || was[18] !== small) same = false;
    if (same) return false;
    was[16] = sharp; was[17] = miss; was[18] = small;
    this.all = false;
    this.sharp = sharp;
    this.miss = miss;
    this.small = small;
    this.flat = 'isOrthographicCamera' in camera;
    const e = camera.matrixWorld.elements;
    this.x = e[12]; this.y = e[13]; this.z = e[14];
    planes(both, camera, this.tight, 0);
    planes(both.premultiply(wider.makeScale(1 / (1 + aside), 1 / (1 + aside), 1)), camera, this.wide, more);
    return true;
  }
  /** For lamps that nobody told us about: everything, good enough for a shadow. */
  everything(): boolean {
    if (this.all) return false;
    this.all = this.flat = true;
    this.sharp = 1;
    this.miss = 0.02;
    this.small = 0.04;
    return true;
  }
  /** From here to the nearest point of a box. */
  away(b: Float32Array, o: number): number {
    if (this.flat) return 1;
    const { x, y, z } = this;
    const dx = x < b[o] ? b[o] - x : x > b[o + 3] ? x - b[o + 3] : 0;
    const dy = y < b[o + 1] ? b[o + 1] - y : y > b[o + 4] ? y - b[o + 4] : 0;
    const dz = z < b[o + 2] ? b[o + 2] - z : z > b[o + 5] ? z - b[o + 5] : 0;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  sees(p: Float64Array, b: Float32Array, o: number): boolean {
    if (this.all) return true;
    for (let k = 0; k < 24; k += 4) {
      const nx = p[k], ny = p[k + 1], nz = p[k + 2];
      if (nx * (nx >= 0 ? b[o + 3] : b[o]) + ny * (ny >= 0 ? b[o + 4] : b[o + 1]) + nz * (nz >= 0 ? b[o + 5] : b[o + 2]) + p[k + 3] < 0) return false;
    }
    return true;
  }
}
function planes(m: THREE.Matrix4, camera: THREE.Camera, to: Float64Array, more: number): void {
  frustum.setFromProjectionMatrix(m, camera.coordinateSystem, camera.reversedDepth);
  frustum.planes.forEach(({ normal: n, constant }, i) => to.set([n.x, n.y, n.z, constant + more], i * 4));
}

/** What is drawn now for one view. */
export class Choice {
  /** Which version of each piece, or -1. */
  at: Int8Array;
  /** Triangles that were needed when the list was made. */
  need = 0;
  /** Pieces in the list. */
  count = 0;
  fresh = false;
  constructor(n: number) { this.at = new Int8Array(n); }
}

export abstract class Patch {
  readonly n: number;
  /** Lowest and highest corner of each piece in the world. */
  readonly box: Float32Array;
  readonly whole = new Float32Array([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
  /** Across each piece. */
  private size: Float32Array;
  /** How far each version strays, in metres, and its triangles. */
  readonly errors: Float32Array;
  readonly counts: Uint32Array;
  readonly seen: Choice;
  readonly cast: Choice | undefined;

  constructor(n: number, casts: boolean) {
    this.n = n;
    this.box = new Float32Array(n * 6);
    this.size = new Float32Array(n);
    this.errors = new Float32Array(n * MOST).fill(Infinity);
    this.counts = new Uint32Array(n * MOST);
    this.seen = new Choice(n);
    this.cast = casts ? new Choice(n) : undefined;
  }
  protected place(i: number, box: THREE.Box3, triangles: number): void {
    const { min, max } = box;
    this.box.set([min.x, min.y, min.z, max.x, max.y, max.z], i * 6);
    // Rounded to 32 bits, a box could lose a hair of what is in it.
    for (let k = 0; k < 3; k++) {
      const slip = 1e-6 * (1 + Math.abs(this.box[i * 6 + k]) + Math.abs(this.box[i * 6 + k + 3]));
      this.box[i * 6 + k] -= slip;
      this.box[i * 6 + k + 3] += slip;
      this.whole[k] = Math.min(this.whole[k], this.box[i * 6 + k]);
      this.whole[k + 3] = Math.max(this.whole[k + 3], this.box[i * 6 + k + 3]);
    }
    this.size[i] = Math.hypot(max.x - min.x, max.y - min.y, max.z - min.z);
    this.errors[i * MOST] = 0;
    this.counts[i * MOST] = triangles;
  }
  /** The coarsest version that nobody can tell from the full one. */
  private pick(i: number, miss: number): number {
    const { errors } = this;
    let best = 0;
    for (let l = 1, o = i * MOST; l < MOST && errors[o + l] <= miss; l++) best = l;
    return best;
  }
  protected abstract fill(c: Choice): void;

  look(v: View, c: Choice): void {
    const { box, size, counts, errors, n } = this;
    const { sharp } = v;
    if (!v.sees(v.wide, this.whole, 0)) {
      if (c.fresh && !c.count) return;
      c.at.fill(-1);
      c.need = c.count = 0;
      c.fresh = true;
      return this.fill(c);
    }
    let must = !c.fresh, need = 0;
    for (let i = 0; i < n; i++) {
      if (!v.sees(v.tight, box, i * 6)) continue;
      const away = v.away(box, i * 6);
      if (size[i] * sharp < v.small * away) continue;
      need += counts[i * MOST + this.pick(i, (v.miss * away) / sharp)];
      const at = c.at[i];
      if (at < 0 || errors[i * MOST + at] * sharp > v.miss * away) must = true;
    }
    if (!must && need >= c.need * 0.6 - 500 && (need || !c.need)) return;
    c.need = need;
    c.count = 0;
    c.fresh = true;
    for (let i = 0; i < n; i++) {
      c.at[i] = -1;
      if (!v.sees(v.wide, box, i * 6)) continue;
      const away = v.away(box, i * 6);
      // A bit finer and smaller than need be, so the next steps forward ask for nothing new.
      if (size[i] * sharp < v.small * 0.8 * away) continue;
      c.at[i] = this.pick(i, (v.miss * (v.flat ? 1 : 0.7) * away) / sharp);
      c.count++;
    }
    this.fill(c);
  }
  /** Triangles in the list for a view. */
  drawn(c: Choice | undefined): number {
    let sum = 0;
    if (c) for (let i = 0; i < this.n; i++) if (c.at[i] >= 0) sum += this.counts[i * MOST + c.at[i]];
    return sum;
  }
}
