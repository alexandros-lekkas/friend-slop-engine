/**
 * Music that follows the game. `Score` writes it one step at a time, so it can turn on the next step and not at the end of a file; it has no sound and no clock,
 * and a test can print it. `Band` plays what it writes, a fifth of a second ahead, on the sound clock.
 *
 *   const band = new Band(sound, new Score(wander(7)));
 *   band.start();
 *   band.score.tension = 0.8;   // somebody is behind you
 */
import { clamp01, seeded, type Rng } from './dsp.ts';
import type { Playing, Sound } from './sound.ts';

export interface Note {
  /** A sound of the bank, or an instrument that has notes: `wood` for `wood-62` and its like. */
  play: string;
  /** Which note (MIDI), for instruments that have several. */
  note?: number;
  /** Seconds after the start of the step. */
  wait: number;
  gain: number;
  layer: string;
  /** Damped after this many seconds. When it is fast, long tails are only mud, and work for a phone. */
  ring?: number;
}
export interface Step { seconds: number; notes: Note[]; /** Layers to end now, in the middle of whatever they were saying. */ cut?: string[]; /** How loud each steady loop is now. */ pads: Record<string, number> }
/** Whoever can say what comes next. A game with a mind of its own may write one instead of a Score. */
export interface Composer { next(): Step }

/** [step, MIDI note, steps long, strength]. */
export type Tune = readonly (readonly [at: number, note: number, long: number, strong?: number])[];
interface Voiced {
  /** Which channel of the band it goes through. Default: the instrument's name. */
  layer?: string;
  gain?: number;
  /** It joins at this tension and leaves at that one, both softly. Default: always there. */
  from?: number;
  to?: number;
  /** Heard in the first `on` of every `of` bars. */
  every?: readonly [on: number, of: number];
}
/** One player of the band: a tune on an instrument, or bars of drums. */
export type Part = Voiced & ({
  play: string;
  tune: Tune;
  /** Bars until the tune starts over. */
  bars: number;
  /** Semitones up. */
  up?: number;
} | {
  /** Bars, one letter a step: a capital is an accent, a dot is nothing. One is picked for a few bars at a time. */
  beat: readonly string[];
  /** What each letter is. Default KIT. */
  kit?: Record<string, readonly [play: string, gain: number]>;
});
export interface Sheet {
  /** Steps in a bar. Seven limps, eight walks. */
  bar: number;
  /** Seconds a step lasts when nothing is wrong, and when everything is. */
  step: readonly [calm: number, hot: number];
  parts: readonly Part[];
  /** Loops that never stop, such as `mist`. */
  pads?: readonly (Voiced & { play: string })[];
}

/** d deep, l low, m middle, s slap, o low log, i high log, x seeds. */
export const KIT: Record<string, readonly [string, number]> = { d: ['skin-deep', 0.8], l: ['skin-low', 0.7], m: ['skin-mid', 0.42], s: ['slap', 0.3], o: ['log-low', 0.36], i: ['log-high', 0.32], x: ['seeds', 0.3] };

/** How much of a part is there at a tension: it fades over a seventh of the way, not from one step to the next. */
export function present({ from = -1, to = 2 }: { from?: number; to?: number }, tension: number): number {
  const wide = 0.14;
  return clamp01((tension - from) / wide + (from <= 0 ? 1 : 0)) * clamp01((to - tension) / wide + (to >= 1 ? 1 : 0));
}

export class Score implements Composer {
  /** Where the game is: 0 nothing wrong, 1 run. The music leaps up at once and takes a while to calm down. */
  tension = 0;
  /** What the music is at by now. */
  felt = 0;
  sheet: Sheet;
  private rng: Rng;
  private n = 0;
  private bar = 0;
  private cues: { at: number; note: Note }[] = [];
  private aside = 0;
  private patterns = new Map<Part, string>();

  constructor(sheet: Sheet, seed = 1) {
    this.sheet = sheet;
    this.rng = seeded(seed);
    for (const p of sheet.parts) if ('beat' in p) for (const b of p.beat) if (b.length !== sheet.bar) throw new Error(`The bar "${b}" has ${b.length} steps, but this sheet has ${sheet.bar} to a bar.`);
  }

  /** Another piece, from the next bar's beginning. */
  turn(sheet: Sheet): void { this.sheet = sheet; this.n = this.bar = 0; this.patterns.clear(); }

  /** Something happened: a few notes, written in seconds from now, dropped into whichever steps they fall in. Everything else keeps out of the way for `aside` seconds. */
  sting(notes: { after: number; play: string; note?: number; gain?: number; layer?: string }[], aside = 1): void {
    for (const { after, play, note, gain = 0.8, layer = 'sting' } of notes) this.cues.push({ at: after, note: { play, note, gain, layer, wait: 0 } });
    this.aside = Math.max(this.aside, aside);
  }

  next(): Step {
    const { sheet, rng, n, bar } = this;
    const want = clamp01(this.tension);
    this.felt += (want - this.felt) * (want > this.felt ? 0.5 : 0.07);
    const long = sheet.step[0] + (sheet.step[1] - sheet.step[0]) * this.felt;
    const out: Step = { seconds: long, notes: [], pads: {} };
    for (const p of sheet.pads ?? []) out.pads[p.play] = present(p, this.felt) * (p.gain ?? 1);
    if (this.aside > 0) for (const k in out.pads) out.pads[k] *= 0.5;
    else for (const p of sheet.parts) {
      const here = present(p, this.felt);
      const [on, of] = p.every ?? [1, 1];
      if (here < 0.02 || bar % of >= on) continue;
      const loud = here * (p.gain ?? 1);
      if ('beat' in p) {
        if (n === 0 && (!this.patterns.has(p) || rng() < 0.4)) this.patterns.set(p, p.beat[Math.floor(rng() * p.beat.length)]);
        const c = (this.patterns.get(p) ?? p.beat[0])[n];
        const hit = (p.kit ?? KIT)[c.toLowerCase()];
        if (hit) out.notes.push({ play: hit[0], layer: p.layer ?? 'drum', wait: 0, gain: hit[1] * loud * (c === c.toUpperCase() ? 1.25 : 1) });
      } else {
        const at = (bar % p.bars) * sheet.bar + n;
        for (const [when, note, , strong = 1] of p.tune) if (when === at) out.notes.push({ play: p.play, note: note + (p.up ?? 0), layer: p.layer ?? p.play, wait: 0, gain: loud * strong });
      }
    }
    if (long < 0.22) for (const m of out.notes) m.ring = Math.max(0.35, long * 3.5);
    const rest: typeof this.cues = [];
    for (const c of this.cues) if (c.at < long) out.notes.push({ ...c.note, wait: Math.max(0, c.at) }); else rest.push({ at: c.at - long, note: c.note });
    this.cues = rest;
    this.aside = Math.max(0, this.aside - long);
    if (++this.n >= sheet.bar) { this.n = 0; this.bar++; }
    // Nobody in a band plays exactly on the beat, or exactly as loud twice.
    for (const m of out.notes) { m.wait += rng() * 0.012; m.gain *= 0.9 + 0.2 * rng(); }
    return out;
  }
}

/** A piece out of a number: a call and its answer over four bars, in wood and thumb piano, with drums that join as it gets tense. The same number is the same piece. */
export function wander(seed = 1, { bar = 7, step = [0.285, 0.16] as readonly [number, number], home = 50, scale = [0, 2, 3, 5, 7, 9, 10] as readonly number[] } = {}): Sheet {
  const rng = seeded(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(rng() * list.length)];
  const note = (k: number) => home + 12 * Math.floor(k / scale.length) + scale[((k % scale.length) + scale.length) % scale.length];
  const roots = [0, pick([0, -2, 3]), pick([-2, -3, 3]), pick([-3, 4 - scale.length])];
  // Where the notes of a bar fall. The call has more to say than the answer.
  const rhythm = (many: number) => { const at = new Set([0]); while (at.size < many) at.add(1 + Math.floor(rng() * (bar - 2))); return [...at].sort((a, b) => a - b); };
  const [call, answer] = [rhythm(4), rhythm(3)];
  const tune: [number, number, number, number][] = [];
  let k = pick([2, 4, 5]);
  [call, answer, call, answer].forEach((places, b) => places.forEach((at, i) => {
    // Mostly the next step of the scale, now and then a leap, and back towards the middle from too far out.
    k += i || b ? pick([-1, 1, 1, -1, 2, -2, 3]) - Math.sign(k - 4) * (Math.abs(k - 4) > 3 ? 2 : 0) : 0;
    const end = b === 3 && i === places.length - 1;
    if (end) k = 0;
    tune.push([b * bar + at, note(k), (places[i + 1] ?? bar) - at, i === 0 ? 0.95 : 0.8]);
  }));
  const half = Math.ceil(bar / 2);
  // As low as a bass goes, whatever key it is in.
  const deep = (r: number) => { let n = note(r) - 12; while (n > 44) n -= 12; while (n < 28) n += 12; return n; };
  const low = roots.flatMap((r, b): [number, number, number, number][] => [[b * bar, deep(r), half, 1], [b * bar + half, deep(r), bar - half, 0.6]]);
  const inner = roots.flatMap((r, b): [number, number, number, number][] => [[b * bar + 2, note(r + 2), 1, 1], [b * bar + bar - 2, note(r + 4), 1, 0.8]]);
  const drums = (letters: string, many: number) => Array.from({ length: 4 }, () => { const x = Array.from({ length: bar }, () => '.'); x[0] = 'D'; for (let i = 0; i < many; i++) x[1 + Math.floor(rng() * (bar - 1))] = pick([...letters]); return x.join(''); });
  return {
    bar, step,
    pads: [{ play: 'mist', gain: 0.5, to: 0.5 }, { play: 'mist-dark', gain: 0.6, from: 0.35 }],
    parts: [
      { play: 'tine', tune, bars: 4, up: 12, gain: 0.42, to: 0.75, every: [4, 6] },
      { play: 'wood', tune, bars: 4, gain: 0.7, every: [4, 6] },
      { play: 'wood', layer: 'inner', tune: inner, bars: 4, gain: 0.26 },
      { play: 'bass', layer: 'low', tune: low, bars: 4, gain: 0.55 },
      { beat: drums('mox', 2), gain: 0.55, to: 0.55 },
      { beat: drums('lmsio', 4), gain: 0.8, from: 0.4 },
      { play: 'wood', layer: 'inner', tune: tune.map(([at, n, long, g]) => [at, n + 12, long, g] as const), bars: 4, gain: 0.4, from: 0.7 },
    ],
  };
}

export interface Channel { gain?: number; pan?: number }
export interface BandOptions {
  /** Where each layer sits, and how loud. One that is not named sits in the middle. */
  layers?: Record<string, Channel>;
  /** All the music. */
  gain?: number;
  /** Notes a phone plays at once; the quiet ones are left out beyond that. Default 16. */
  most?: number;
}
interface Strip { into: GainNode; pan: StereoPannerNode; gain: number }
const LAYERS: Record<string, Channel> = { drum: { gain: 0.66, pan: 0.06 }, low: { gain: 0.56, pan: -0.05 }, wood: { gain: 0.8, pan: -0.2 }, tine: { gain: 0.8, pan: 0.22 }, inner: { gain: 0.7, pan: 0.12 } };

/** Which recorded note to use for one that is wanted, and how fast to play it. */
export function voicing(names: readonly string[], play: string, note?: number): { name: string; rate: number } {
  if (note === undefined || names.includes(play)) return { name: play, rate: 1 };
  let best = Infinity;
  for (const name of names) if (name.startsWith(`${play}-`)) { const n = Number(name.slice(play.length + 1)); if (Math.abs(n - note) < Math.abs(best - note)) best = n; }
  return best === Infinity ? { name: play, rate: 1 } : { name: `${play}-${best}`, rate: 2 ** ((note - best) / 12) };
}

export class Band<S extends Composer = Score> {
  score: S;
  private sound: Sound;
  private options: BandOptions;
  private master?: GainNode;
  private strips = new Map<string, Strip>();
  private pads = new Map<string, Playing>();
  private next = -1;
  private sounding: number[] = [];
  private timer?: ReturnType<typeof setInterval>;

  constructor(sound: Sound, score: S, options: BandOptions = {}) { this.sound = sound; this.score = score; this.options = options; }

  get playing(): boolean { return !!this.timer; }
  start(): void {
    if (this.timer) return;
    this.next = -1;
    this.master?.gain.setTargetAtTime(this.options.gain ?? 1.2, this.sound.now, 0.1);
    this.timer = setInterval(() => this.update(), 60);
  }
  stop(seconds = 1): void {
    clearInterval(this.timer);
    this.timer = undefined;
    for (const p of this.pads.values()) p.stop(seconds);
    this.pads.clear();
    this.master?.gain.setTargetAtTime(0, this.sound.now, seconds / 4);
  }
  /** All of it, for when a results page is talking over it. */
  loud(to: number, seconds = 1): void { this.master?.gain.setTargetAtTime((this.options.gain ?? 1.2) * to, this.sound.now, seconds / 3); }
  /** Moves a layer to one side, -1 to 1: the chase comes from there. */
  lean(layer: string, side: number): void { this.strip(layer)?.pan.pan.setTargetAtTime(side, this.sound.now, 0.15); }

  private strip(layer: string): Strip | undefined {
    const { sound } = this;
    const { ctx } = sound;
    const out = sound.bus('music');
    if (!ctx || !out) return undefined;
    if (!this.master) (this.master = new GainNode(ctx, { gain: this.options.gain ?? 1.2 })).connect(out);
    let s = this.strips.get(layer);
    if (!s) {
      const { gain = 0.7, pan = 0 } = { ...LAYERS[layer], ...this.options.layers?.[layer] };
      s = { into: new GainNode(ctx, { gain }), pan: new StereoPannerNode(ctx, { pan }), gain };
      s.into.connect(s.pan).connect(this.master);
      this.strips.set(layer, s);
    }
    return s;
  }

  /** Runs by itself every 60 ms. */
  update(): void {
    const { sound } = this;
    if (!sound.live) return;
    const { now } = sound;
    // After a hitch, or a while in another tab, go on from here instead of catching up.
    if (this.next < now) this.next = now + 0.03;
    while (this.next < now + 0.25) this.step();
  }

  private step(): void {
    const { sound, next } = this;
    const ctx = sound.ctx!;
    const step = this.score.next();
    step.cut?.forEach((layer) => this.cut(layer, next));
    this.sounding = this.sounding.filter((t) => t > next);
    const { names } = sound;
    for (const m of step.notes) {
      if (sound.light && this.sounding.length >= (this.options.most ?? 16) && m.gain < 0.3) continue;
      const { name, rate } = voicing(names, m.play, m.note);
      const buffer = sound.sample(name);
      // Instruments may be rare in the bank: the first bars are thinner until they are made.
      if (!buffer) { sound.need(name); continue; }
      const src = new AudioBufferSourceNode(ctx, { buffer, playbackRate: rate });
      const gain = new GainNode(ctx, { gain: m.gain });
      src.connect(gain).connect(this.strip(m.layer)!.into);
      src.onended = () => { src.disconnect(); gain.disconnect(); };
      const at = next + m.wait;
      src.start(at);
      let long = buffer.duration / rate;
      if (m.ring && m.ring + 0.25 < long) { long = m.ring + 0.25; gain.gain.setTargetAtTime(0, at + m.ring, 0.05); src.stop(at + long); }
      this.sounding.push(at + long);
    }
    for (const [name, level] of Object.entries(step.pads)) {
      let pad = this.pads.get(name);
      if (!pad && level < 0.01) continue;
      if (!pad) this.pads.set(name, (pad = sound.play(name, { loop: true, bus: 'music', gain: 0 })));
      pad.fade(level, 2);
    }
    this.next += step.seconds;
  }

  /** Lets go of everything a layer is playing, while its next note starts clean. */
  cut(layer: string, at = this.sound.now): void {
    const s = this.strips.get(layer);
    if (!s) return;
    const old = s.into;
    s.into = new GainNode(this.sound.ctx!, { gain: s.gain });
    s.into.connect(s.pan);
    old.gain.setTargetAtTime(0, at, 0.09);
    setTimeout(() => old.disconnect(), 2500);
  }
}
