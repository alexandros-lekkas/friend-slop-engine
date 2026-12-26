/**
 * How feet sound. Four steps a second at one level are a rattle, so here one foot carries and the other nearly vanishes, and steady walking
 * sinks away until something changes. Tell it where somebody is; it says when a step is due and how to play it.
 *
 *   const s = gait.walk(body.x, body.z, clock, { ground: 'grass', mine: true });
 *   if (s) sound.play(`step-${s.ground}`, { ...s, at: mine ? undefined : body });
 */
import { clamp01 } from './dsp.ts';

/** Seconds without a step after which somebody has stopped. */
const STOPPED = 0.75;

export interface Tread { gain: number; rate: number; dull: number; fadeIn: number; ground: string; /** The foot that carries. */ strong: boolean; left: boolean }
export interface Going {
  ground?: string;
  /** Your own feet are close to your ears: duller, softer, and they sink away. */
  mine?: boolean;
  /** False in the air, in water, or seated: no steps. */
  grounded?: boolean;
  /** Metres a second at a run. Default 6. */
  fast?: number;
  /** Metres from one foot to the next at a speed. */
  stride?: (speed: number) => number;
}
export class Gait {
  private last = -99;
  private woke = -99;
  private ground = '';
  private fast = false;
  private strong = false;
  private left = false;
  /** Steps until the other foot leads. */
  private swap = 9;
  private gone = 0;
  private was?: { x: number; z: number; at: number };
  private rng: () => number;
  constructor(rng: () => number = Math.random) { this.rng = rng; }

  /** Something happened to the feet, such as a landing: they are heard afresh. */
  wake(now: number): void { this.woke = now; }

  /** Call with every picture or tick. `now` in seconds. */
  walk(x: number, z: number, now: number, { ground = 'dirt', mine = false, grounded = true, fast = 6, stride = (v) => 0.45 + 0.17 * Math.min(8, Math.max(1.5, v)) }: Going = {}): Tread | undefined {
    const { was } = this;
    this.was = { x, z, at: now };
    if (!was || !grounded) { this.gone = 0; return undefined; }
    const moved = Math.hypot(x - was.x, z - was.z);
    const speed = moved / Math.max(now - was.at, 1e-3);
    // A jump between places is not a step.
    if (moved > 3) { this.gone = 0; return undefined; }
    this.gone += moved;
    if (speed < 0.4 || this.gone < stride(speed)) return undefined;
    this.gone = 0;
    return this.step(now, ground, clamp01(speed / fast), mine);
  }

  /** One step now, for feet that are driven by an animation. `run` is 0 at a walk and 1 at full speed. */
  step(now: number, ground: string, run: number, mine: boolean): Tread {
    const between = (a: number, b: number) => a + (b - a) * this.rng();
    const fast = run > 0.6;
    const starts = now - this.last > STOPPED;
    if (starts || ground !== this.ground || fast !== this.fast) this.woke = now;
    // The first step after a stop is one you hear.
    this.strong = starts || !this.strong;
    if (--this.swap <= 0) { this.swap = 7 + Math.floor(this.rng() * 9); this.strong = !this.strong; }
    Object.assign(this, { last: now, ground, fast, left: !this.left });
    const { strong, left } = this;
    const hurry = clamp01((run - 0.25) / 0.6);
    const vary = 10 ** (between(-2.5, 2.5) / 20);
    const rate = (strong ? 0.95 : 1.04) * between(0.93, 1.07);
    if (!mine) return { gain: (0.8 + 0.4 * hurry) * (strong ? 1 : 0.45) * vary, dull: between(3500, 9000), fadeIn: 0, rate, ground, strong, left };
    const sunk = clamp01((now - this.woke - 3) / 5) * (0.5 - 0.15 * hurry);
    const gain = (strong ? 0.65 + 0.35 * hurry : 0.26 + 0.26 * hurry) * (1 - sunk);
    return { gain: gain * vary, dull: (strong ? between(1300, 2500) : between(800, 1500)) * (1 + 1.1 * hurry), fadeIn: 0.04 - 0.026 * hurry, rate, ground, strong, left };
  }
}

/** Which of many walkers are worth hearing: the `most` nearest, and whoever is heard already stays a little longer. Give it the same Set every time. */
export function nearest<T>(walkers: Iterable<T>, away: (w: T) => number, most: number, heard: Set<T>): Set<T> {
  const score = new Map([...walkers].map((w) => [w, away(w) - (heard.has(w) ? 2 : 0)]));
  heard.clear();
  for (const [w] of [...score].sort((a, b) => a[1] - b[1]).slice(0, most)) heard.add(w);
  return heard;
}

/** Keeps a beat on the sound clock, which never drifts or stutters: a heart, a ticking bomb, an alarm. `gap` may change with every call. */
export class Beat {
  private last = 0;
  private n = 0;
  private clock: { readonly now: number };
  constructor(clock: { readonly now: number }) { this.clock = clock; }
  /** Call it with every picture. It calls `hit` a little ahead of each beat with how long to wait. */
  run(on: boolean, gap: number, hit: (n: number, wait: number) => void): void {
    const { now } = this.clock;
    if (!on) { this.last = this.n = 0; return; }
    // Counted from the last beat, so when it gets faster nobody sits out the rest of a slow one.
    let next = this.last + gap;
    if (next < now - 0.1) next = now + 0.03;
    if (next > now + 0.2) return;
    hit(this.n++, Math.max(0, next - now));
    this.last = next;
  }
}
