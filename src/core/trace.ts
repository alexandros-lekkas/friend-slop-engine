/** Writes down every frame, for benchmarks. Costs nothing until it is started. */
import type { Stage } from './stage.ts';

export interface Row {
  /** Milliseconds: when it began, since the picture before, the page's own work, and the card's (only from its own stopwatch). */
  at: number;
  gap: number;
  cpu: number;
  gpu?: number;
  calls: number;
  triangles: number;
  /** Pictures sent to the card, and lists of numbers. Either in play is a likely hitch. */
  textures: number;
  buffers: number;
  /** The shadow map was drawn. */
  shadow: boolean;
  /** Quality step, so that a change can be told from a hitch. */
  step: number;
}
export interface Spread { mean: number; p50: number; p95: number; p99: number; worst: number }

/** `sorted`: numbers from small to large. */
export const share = (sorted: ArrayLike<number>, part: number): number => sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(sorted.length * part) - 1))] ?? 0;
export function spread(values: readonly number[]): Spread {
  const v = Float64Array.from(values).sort();
  const round = (x: number) => +x.toFixed(3);
  return { mean: round(v.reduce((a, b) => a + b, 0) / Math.max(1, v.length)), p50: round(share(v, 0.5)), p95: round(share(v, 0.95)), p99: round(share(v, 0.99)), worst: round(v.at(-1) ?? 0) };
}
/** One set of numbers for the whole trace. `gpu` only where the card could be timed. */
export function summary(rows: readonly Row[]) {
  const gpu = rows.flatMap((r) => (r.gpu === undefined ? [] : [r.gpu]));
  const seconds = rows.reduce((a, r) => a + r.gap, 0) / 1000;
  return {
    frames: rows.length, fps: seconds ? +(rows.length / seconds).toFixed(1) : 0,
    frame: spread(rows.map((r) => r.gap)), cpu: spread(rows.map((r) => r.cpu)), gpu: gpu.length ? spread(gpu) : undefined,
    calls: spread(rows.map((r) => r.calls)), triangles: spread(rows.map((r) => r.triangles)),
    textures: rows.reduce((a, r) => a + r.textures, 0), buffers: rows.reduce((a, r) => a + r.buffers, 0),
    steps: rows.filter((r, i) => i && r.step !== rows[i - 1].step).length,
  };
}

const TEXTURES = ['texImage2D', 'texSubImage2D', 'texImage3D', 'texSubImage3D', 'compressedTexImage2D', 'compressedTexSubImage2D'] as const;
const BUFFERS = ['bufferData', 'bufferSubData'] as const;

/** Starts at once. `stop()` gives back all rows; answers from the card may still come in for a few frames after it, into the same rows. */
export function trace(stage: Stage, most = 36000): { readonly rows: Row[]; stop(): Row[] } {
  const rows: Row[] = [];
  const count = { textures: 0, buffers: 0 };
  const gl = stage.renderer.getContext() as unknown as Record<string, (...args: unknown[]) => unknown>;
  // Laid over the context's own functions, so taking them off again is a deletion.
  for (const [kind, names] of [['textures', TEXTURES], ['buffers', BUFFERS]] as const) for (const name of names) {
    const send = gl[name];
    gl[name] = function (this: unknown, ...args: unknown[]) {
      // Room without content is no upload.
      if (args.some((a) => typeof a === 'object' && a !== null)) count[kind]++;
      return send.apply(gl, args);
    };
  }
  const stop = stage.watch({
    frame(row) {
      if (rows.length < most) rows.push(Object.assign(row, count));
      count.textures = count.buffers = 0;
    },
  });
  return {
    rows,
    stop() {
      stop();
      for (const name of [...TEXTURES, ...BUFFERS]) delete gl[name];
      return rows;
    },
  };
}
