/** The sums behind the mixer, without any Web Audio: what distance and direction do, which take comes next, and who gives way. */
import { clamp01 } from './dsp.ts';

export interface Spot { x: number; y?: number; z: number }
/** Where you listen from. `yaw` is the game's: 0 looks along +z, and forward is (sin yaw, cos yaw). */
export interface Ear { x: number; y: number; z: number; yaw: number }

/** Above this nothing is taken away. */
export const OPEN = 15000;
/** Quieter than this at the ear, in LUFS, is not worth a voice. */
export const FLOOR = -62;

export interface Heard {
  gain: number;
  /** -1 left, 1 right. */
  side: number;
  /** 1 ahead, -1 behind. */
  ahead: number;
  /** Nothing above this many hertz. */
  tune: number;
  /** How much of it goes into the echo. */
  send: number;
}
export const CLOSE: Heard = { gain: 1, side: 0, ahead: 1, tune: OPEN, send: 0 };

/** What distance, direction and walls do to a sound. `wall` is 0 in the open and 1 behind a wall. */
export function hear(ear: Ear, at: Spot, near: number, far: number, wall = 0, steady = false): Heard {
  const dx = at.x - ear.x;
  const dz = at.z - ear.z;
  const d = Math.hypot(dx, dz, ((at.y ?? ear.y) - ear.y) * 1.5);
  const edge = clamp01((far - d) / (far * 0.35));
  let gain = (near / Math.max(near, d)) ** 1.15 * edge * edge * (3 - 2 * edge);
  // The high end goes first, as it does through air.
  let tune = OPEN / (1 + (d / 9) ** 1.9);
  gain *= 1 - 0.5 * wall;
  tune = Math.min(tune, OPEN * (1 - wall) + 850 * wall);
  const flat = Math.hypot(dx, dz) || 1;
  const across = (-dx * Math.cos(ear.yaw) + dz * Math.sin(ear.yaw)) / flat;
  const ahead = (dx * Math.sin(ear.yaw) + dz * Math.cos(ear.yaw)) / flat;
  // Right beside you a sound is on both sides at once. A head never leaves one ear with nothing, and on headphones that would feel broken:
  // what never stops is given less of it, or a fire at your elbow would press on one ear for minutes.
  const side = across * (steady ? 0.7 * clamp01(flat / 6) : clamp01(flat / 2));
  // Behind you it is duller and a little quieter, as ears make it.
  if (ahead < 0) { const back = -ahead * clamp01(flat / 3); tune = Math.min(tune * (1 - 0.78 * back), OPEN * 0.1 ** back); gain *= 1 - 0.4 * back; }
  return { gain, side, ahead: 1 + (ahead - 1) * clamp01(flat / 2), tune: Math.max(200, tune), send: 0.12 + 1.15 * clamp01(d / 40) + 0.2 * wall };
}

/** Which of `n` takes: any but the ones heard last. `last` holds those, newest first, and is updated. */
export function nextTake(last: number[], n: number, rng: () => number = Math.random): number {
  last.length = Math.min(last.length, Math.floor(n / 2));
  let k = Math.floor(rng() * n) % n;
  while (last.includes(k)) k = (k + 1) % n;
  last.unshift(k);
  return k;
}

/** Whether a new sound may start among `live` ones: `true` if there is room, the quietest one if that is quieter than the new one, `false` if all are louder. */
export function room<T extends { heard: number }>(live: readonly T[], heard: number, most: number): T | boolean {
  if (live.length < most) return true;
  const least = live.reduce((a, b) => (b.heard < a.heard ? b : a));
  return least.heard < heard ? least : false;
}

/** The loops worth playing now: the loudest `most` that can be heard at all. One that plays already stays until another is clearly louder. */
export function loudest<T extends { heard: number; live: boolean }>(loops: readonly T[], most: number): Set<T> {
  const score = (v: T) => v.heard + (v.live ? 3 : 0);
  return new Set(loops.filter((v) => score(v) > FLOOR).sort((a, b) => score(b) - score(a)).slice(0, most));
}

/** As a slider feels: half of it sounds about half as loud. */
export const slider = (v: number): number => clamp01(Number.isFinite(v) ? v : 1) ** 1.7;

/** Leaves everything below about -4 dB alone and bends the rest so it can never pass -1 dB. */
export function ceiling(): Float32Array<ArrayBuffer> {
  const n = 4097;
  const curve = new Float32Array(n);
  const [knee, top] = [0.62, 0.89];
  for (let i = 0; i < n; i++) {
    const v = (i / (n - 1)) * 2 - 1;
    const m = Math.abs(v);
    curve[i] = m <= knee ? v : Math.sign(v) * (knee + (top - knee) * Math.tanh((m - knee) / (top - knee)));
  }
  return curve;
}

/** Several ducks at once: the deepest counts, and each ends when it is due. How loud the steady things are at `t`. */
export interface Duck { to: number; from: number; until: number }
export const ducked = (ducks: readonly Duck[], t: number): number => Math.min(1, ...ducks.filter((d) => d.from <= t && t < d.until).map((d) => d.to));
