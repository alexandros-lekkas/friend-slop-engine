/** Simpler versions of a shape, as lists of triangles over the same points, so they cost next to no memory. thin.worker.ts makes them. */
import * as THREE from 'three';
import type { Done, Task } from './thin.worker.ts';

type Attribute = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
export interface SimplifyOptions {
  /** Keeps open edges where they are, for a piece cut from a larger shape. */
  lock?: boolean;
  /** How large the shape's own unit is in the world, when it is not a metre. `errors` are in metres of the world. */
  scale?: number;
}

/** Smaller shapes are not worth asking about, in triangles. */
export const LEAST = 200;

let worker: Worker | undefined;
/** Set when workers do not work here: everything is then drawn in full, which looks right and is only slower. */
let broken = false;
let count = 0;
const waiting = new Map<number, (lists: Uint32Array[]) => void>();
function give(id: number, lists: Uint32Array[]): void {
  waiting.get(id)?.(lists);
  waiting.delete(id);
}
function start(): Worker | undefined {
  if (worker || broken) return worker;
  const fail = () => {
    broken = true;
    worker?.terminate();
    worker = undefined;
    for (const id of [...waiting.keys()]) give(id, []);
  };
  if (typeof Worker === 'undefined') return void (broken = true);
  try {
    worker = new Worker(new URL('./thin.worker.js', import.meta.url), { type: 'module', name: 'thin' });
    worker.onmessage = ({ data }: MessageEvent<Done>) => give(data.id, data.lists);
    worker.onerror = worker.onmessageerror = fail;
  } catch { fail(); }
  return worker;
}

function read(a: Attribute, out: Float32Array, wide: number, at: number, size: number): void {
  if (a instanceof THREE.BufferAttribute && !a.normalized && a.itemSize >= size) {
    const { array, itemSize } = a;
    for (let i = 0, n = a.count; i < n; i++) for (let k = 0; k < size; k++) out[i * wide + at + k] = array[i * itemSize + k];
  } else for (let i = 0, n = a.count; i < n; i++) for (let k = 0; k < size; k++) out[i * wide + at + k] = a.getComponent(i, k);
}

/** What the worker needs to know about a shape. */
export function task(g: THREE.BufferGeometry, errors: readonly number[], { lock = false, scale = 1 }: SimplifyOptions = {}): Task {
  const { position: p, normal, color, uv, uv1 } = g.attributes as Record<string, Attribute>;
  const position = new Float32Array(p.count * 3);
  read(p, position, 3, 0, 3);
  const index = g.index ? Uint32Array.from(g.index.array) : Uint32Array.from({ length: p.count }, (_, i) => i);
  const from = Math.max(0, g.drawRange.start);
  const list = index.subarray(from, Math.min(index.length, from + g.drawRange.count));
  const used = list.slice(0, list.length - (list.length % 3));
  const parts: { a: Attribute; size: number; fixed: number; share: number }[] = [];
  // Half a turn of light or a third of a colour is worth all the error there is. Looser, and flat shading shows its new triangles from afar.
  if (normal) parts.push({ a: normal, size: 3, fixed: 0, share: 2 });
  if (color) parts.push({ a: color, size: Math.min(4, color.itemSize), fixed: 0, share: 3 });
  // A picture that slides counts by how far it slides, so its weight is how much of the shape one picture covers.
  for (const a of [uv, uv1]) if (a) parts.push({ a, size: 2, fixed: spread(position, a, used), share: 0 });
  const wide = parts.reduce((n, { size }) => n + size, 0) || 1;
  const extra = new Float32Array(p.count * wide);
  const fixed: number[] = [];
  const share: number[] = [];
  for (const part of parts) {
    read(part.a, extra, wide, fixed.length, part.size);
    for (let k = 0; k < part.size; k++) {
      fixed.push(part.fixed);
      share.push(part.share);
    }
  }
  if (!parts.length) {
    fixed.push(0);
    share.push(0);
  }
  return { id: 0, position, extra, wide, fixed, share, index: used, errors: errors.map((e) => e / scale), metre: 1 / scale, lock };
}
/** Units of the shape for one unit of its picture. */
function spread(p: Float32Array, uv: Attribute, index: Uint32Array): number {
  let [area, flat] = [0, 0];
  const step = Math.max(1, Math.floor(index.length / 3 / 500)) * 3;
  for (let t = 0; t + 2 < index.length; t += step) {
    const [a, b, c] = [index[t], index[t + 1], index[t + 2]];
    const [ax, ay, az] = [p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]];
    const [bx, by, bz] = [p[c * 3] - p[a * 3], p[c * 3 + 1] - p[a * 3 + 1], p[c * 3 + 2] - p[a * 3 + 2]];
    area += Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
    flat += Math.abs((uv.getX(b) - uv.getX(a)) * (uv.getY(c) - uv.getY(a)) - (uv.getX(c) - uv.getX(a)) * (uv.getY(b) - uv.getY(a)));
  }
  return flat > 0 ? Math.sqrt(area / flat) : 0;
}

/**
 * Asks for versions of a shape that stray at most so many metres from it, given from fine to coarse. The lists count the
 * shape's own points. An empty answer means there are none, for whatever reason: go on drawing the full shape.
 */
export function simplify(g: THREE.BufferGeometry, errors: number[], options?: SimplifyOptions): Promise<Uint32Array[]> {
  const p = g.attributes.position;
  if (!p || !errors.length || (g.index?.count ?? p.count) < LEAST * 3) return Promise.resolve([]);
  const to = start();
  if (!to) return Promise.resolve([]);
  const job = task(g, errors, options);
  job.id = ++count;
  return new Promise((done) => {
    waiting.set(job.id, done);
    to.postMessage(job, [job.position.buffer, job.extra.buffer, job.index.buffer] as ArrayBuffer[]);
  });
}
