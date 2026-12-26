/**
 * Records samples and plays them back: replays, ghosts to race against, and tests that repeat a real game. Numbers are rounded to
 * small steps and stored as differences, so ten minutes of a player are some tens of kilobytes.
 */
import type { Body, Input } from './input.ts';

export interface TapeTrack {
  /** The field of the sample. */
  name: string;
  /** Steps in one unit: 100 keeps centimetres. */
  scale: number;
  /** `angle` blends the short way round, `hold` does not blend at all: buttons, states. */
  kind?: 'angle' | 'hold';
}
export const INPUT_TRACKS: readonly TapeTrack[] = [
  { name: 'mx', scale: 1000 }, { name: 'mz', scale: 1000 }, { name: 'yaw', scale: 10000, kind: 'angle' }, { name: 'pitch', scale: 10000 }, { name: 'buttons', scale: 1, kind: 'hold' },
];
export const BODY_TRACKS: readonly TapeTrack[] = [
  { name: 'x', scale: 200 }, { name: 'y', scale: 200 }, { name: 'z', scale: 200 }, { name: 'vx', scale: 100 }, { name: 'vy', scale: 100 }, { name: 'vz', scale: 100 },
  { name: 'yaw', scale: 4000, kind: 'angle' }, { name: 'pitch', scale: 2000 }, { name: 'feet', scale: 1, kind: 'hold' },
];

export interface TapeMark { at: number; type: string; [more: string]: unknown }
export interface TapeOptions { tracks: readonly TapeTrack[]; rate?: number; meta?: Record<string, unknown> }

const MAGIC = [66, 71, 84, 1];
/** For anything that comes from a stranger. */
const LIMITS = { bytes: 8e6, samples: 2e6, tracks: 200 };
const BIGGEST = Number.MAX_SAFE_INTEGER / 8;

export class Tape<T extends object = Record<string, number>> {
  readonly tracks: readonly TapeTrack[];
  /** Samples a second. */
  readonly rate: number;
  /** Anything to keep with it: the seed, the map, the time. Plain JSON. */
  meta: Record<string, unknown>;
  /** What happened along the way, by the number of the sample. */
  readonly marks: TapeMark[] = [];
  private columns: number[][];

  constructor(options: TapeOptions) {
    if (!options.tracks.length) throw new Error('Tape: it needs at least one track, for example INPUT_TRACKS.');
    this.tracks = options.tracks;
    this.rate = options.rate ?? 60;
    this.meta = options.meta ?? {};
    this.columns = this.tracks.map(() => []);
  }
  /** One sample a tick, for repeating a game exactly. */
  static inputs(meta?: Record<string, unknown>): Tape<Input> { return new Tape<Input>({ tracks: INPUT_TRACKS, meta }); }
  /** 20 samples a second are enough for a ghost: at() blends. */
  static bodies(rate = 20, meta?: Record<string, unknown>): Tape<Body> { return new Tape<Body>({ tracks: BODY_TRACKS, rate, meta }); }

  get length(): number { return this.columns[0].length; }
  get seconds(): number { return Math.max(0, this.length - 1) / this.rate; }

  /**
   * Adds a sample and returns it as it will be played back, rounded. To repeat a game exactly, give the rules what this returns
   * and not what went in.
   */
  add(sample: T): T {
    const from = sample as Record<string, number | undefined>;
    this.tracks.forEach(({ name, scale }, k) => {
      const v = Math.round((from[name] ?? 0) * scale);
      if (!(Math.abs(v) < BIGGEST)) throw new Error(`Tape.add(): "${name}" is ${from[name]}, which cannot be recorded.`);
      this.columns[k].push(v);
    });
    return { ...sample, ...this.read(this.length - 1) };
  }
  /** Something that happens at the sample added next. */
  mark(type: string, more: Record<string, unknown> = {}): void {
    this.marks.push({ ...more, at: this.length, type });
  }

  /** One sample, as recorded. */
  read(i: number): T {
    if (!(i >= 0 && i < this.length)) throw new Error(`Tape.read(${i}): it has ${this.length} samples.`);
    const out: Record<string, number> = {};
    // + 0 turns -0 into 0.
    this.tracks.forEach(({ name, scale }, k) => { out[name] = this.columns[k][i] / scale + 0; });
    return out as T;
  }
  /** What it was at a time in seconds, blended between two samples. */
  at(seconds: number): T {
    const last = this.length - 1;
    const t = Math.min(last, Math.max(0, seconds * this.rate));
    const i = Math.min(Math.floor(t + 1e-9), Math.max(0, last - 1)), u = Math.min(1, Math.max(0, t - i));
    const a = this.read(i) as Record<string, number>;
    if (!u || i >= last) return a as T;
    const b = this.read(i + 1) as Record<string, number>;
    for (const { name, kind } of this.tracks) {
      const by = b[name] - a[name];
      if (kind === 'hold') { if (u >= 0.5) a[name] = b[name]; }
      else a[name] += (kind === 'angle' ? by - 2 * Math.PI * Math.round(by / (2 * Math.PI)) : by) * u;
    }
    return a as T;
  }

  /** The whole tape as bytes, uncompressed. */
  bytes(): Uint8Array<ArrayBuffer> {
    const head = new TextEncoder().encode(JSON.stringify({ n: this.length, rate: this.rate, tracks: this.tracks, meta: this.meta, marks: this.marks }));
    const out: number[] = [...MAGIC];
    varint(out, head.length);
    const body: number[] = [];
    for (const column of this.columns) {
      // A thing that moves evenly packs best as changes of its changes, a button as plain changes.
      const [one, two] = [differences(column, 1), differences(column, 2)];
      const best = two.length < one.length ? two : one;
      body.push(best === two ? 2 : 1);
      for (const b of best) body.push(b);
    }
    const all = new Uint8Array(out.length + head.length + body.length);
    all.set(out);
    all.set(head, out.length);
    all.set(body, out.length + head.length);
    return all;
  }
  /** Reads bytes() again. Throws when they are damaged. */
  static from<T extends object = Record<string, number>>(bytes: Uint8Array): Tape<T> {
    if (bytes.length > LIMITS.bytes) throw new Error('Tape.from(): too big.');
    if (MAGIC.some((b, i) => bytes[i] !== b)) throw new Error('Tape.from(): this is no tape. Use Tape.unpack() for what pack() made.');
    const at = { i: MAGIC.length };
    const size = read(bytes, at);
    if (!(size > 0 && at.i + size <= bytes.length)) throw new Error('Tape.from(): the tape is cut off.');
    const head = JSON.parse(new TextDecoder().decode(bytes.subarray(at.i, at.i + size)));
    at.i += size;
    const good = Number.isSafeInteger(head?.n) && head.n >= 0 && head.n <= LIMITS.samples && head.rate > 0 && Array.isArray(head.tracks) && head.tracks.length > 0
      && head.tracks.length <= LIMITS.tracks && head.tracks.every((t: TapeTrack) => typeof t?.name === 'string' && t.name !== '__proto__' && t.scale > 0) && Array.isArray(head.marks);
    if (!good) throw new Error('Tape.from(): the tape is damaged.');
    const tape = new Tape<T>({ tracks: head.tracks, rate: head.rate, meta: head.meta ?? {} });
    tape.marks.push(...head.marks);
    for (const column of tape.columns) {
      const order = bytes[at.i++];
      if (order !== 1 && order !== 2) throw new Error('Tape.from(): the tape is damaged.');
      let [p, q] = [0, 0];
      for (let j = 0; j < head.n; j++) {
        const d = read(bytes, at);
        const v = d + (order === 2 ? 2 * p - q : p);
        if (!Number.isSafeInteger(v)) throw new Error('Tape.from(): the tape is damaged.');
        column.push(v);
        [q, p] = [p, v];
      }
    }
    if (at.i !== bytes.length) throw new Error('Tape.from(): the tape is damaged.');
    return tape;
  }

  /** Small enough to store or send: usually a half to a tenth of bytes(). */
  async pack(): Promise<Uint8Array<ArrayBuffer>> {
    return new Uint8Array(await new Response(new Blob([this.bytes()]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  }
  static async unpack<T extends object = Record<string, number>>(packed: Uint8Array<ArrayBuffer>): Promise<Tape<T>> {
    const parts: Uint8Array[] = [];
    let size = 0;
    const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      // A small file must not blow up without bound.
      if ((size += value.length) > LIMITS.bytes) {
        void reader.cancel();
        throw new Error('Tape.unpack(): too big.');
      }
      parts.push(value);
    }
    const all = new Uint8Array(size);
    let i = 0;
    for (const part of parts) { all.set(part, i); i += part.length; }
    return Tape.from<T>(all);
  }
}

function varint(out: number[], v: number): void {
  v = v < 0 ? -v * 2 - 1 : v * 2;
  while (v >= 128) {
    out.push((v % 128) | 128);
    v = Math.floor(v / 128);
  }
  out.push(v);
}
function read(bytes: Uint8Array, at: { i: number }): number {
  let [v, by, b] = [0, 1, 0];
  do {
    if (at.i >= bytes.length) throw new Error('Tape.from(): the tape is cut off.');
    b = bytes[at.i++];
    v += (b & 127) * by;
    by *= 128;
    if (by > 2 ** 56) throw new Error('Tape.from(): the tape is damaged.');
  } while (b & 128);
  return v % 2 ? -(v + 1) / 2 : v / 2;
}
function differences(column: number[], order: 1 | 2): number[] {
  const out: number[] = [];
  let [p, q] = [0, 0];
  for (const v of column) {
    varint(out, order === 2 ? v - 2 * p + q : v - p);
    [q, p] = [p, v];
  }
  return out;
}
