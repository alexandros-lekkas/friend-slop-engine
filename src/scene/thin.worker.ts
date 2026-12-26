/** Makes simpler versions of shapes, off to the side, so the page never waits. Also run directly by tests and tools. */
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';
import { weld } from './weld.ts';

export interface Task {
  id: number;
  position: Float32Array;
  /** Whatever else a point shows (normal, colour, uv), `wide` numbers for each. */
  extra: Float32Array;
  wide: number;
  /** How many metres of error a change of 1 in each of those numbers counts as: `fixed` metres, plus `share` of the error allowed. */
  fixed: number[];
  share: number[];
  index: Uint32Array;
  /** How far each version may stray from the full one, in the shape's own units, from fine to coarse. */
  errors: number[];
  /** One metre in the shape's own units. */
  metre: number;
  /** Open edges stay where they are, for a shape that is cut from a larger one. */
  lock: boolean;
}
export interface Done { id: number; lists: Uint32Array[] }

/** Below this error (metres) parts and seams are kept as they are; above it nobody can tell and far more can go. */
const LOOSE = 0.006;

export function thin({ id, position, extra, wide, fixed, share, index, errors, metre, lock }: Task): Done {
  const lists: Uint32Array[] = [];
  let last = weld(index, position, extra, wide);
  for (const error of errors) {
    const flags: ('ErrorAbsolute' | 'Sparse' | 'LockBorder' | 'Prune' | 'Permissive')[] = ['ErrorAbsolute', 'Sparse'];
    if (lock) flags.push('LockBorder');
    // Pruning would eat a cut-out piece from its edge, and leave a hole beside its neighbour.
    if (error > LOOSE * metre) flags.push('Permissive', ...(lock ? [] : ['Prune' as const]));
    const weights = fixed.map((f, i) => f + share[i] * error);
    // Each version starts from the one before it, which is much faster.
    last = MeshoptSimplifier.simplifyWithAttributes(last, position, 3, extra, wide, weights, null, 0, error, flags)[0] as Uint32Array;
    lists.push(last);
  }
  return { id, lists: lists.map((l) => l.slice()) };
}
export const ready: Promise<unknown> = MeshoptSimplifier.supported ? MeshoptSimplifier.ready : Promise.reject(new Error('No WebAssembly here'));
ready.catch(() => undefined);

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) self.onmessage = async ({ data }: MessageEvent<Task>) => {
  let done: Done = { id: data.id, lists: [] };
  try {
    await ready;
    done = thin(data);
  } catch { /* An empty answer: the full shape goes on being drawn. */ }
  (self as unknown as Worker).postMessage(done, done.lists.map((l) => l.buffer as ArrayBuffer));
};
