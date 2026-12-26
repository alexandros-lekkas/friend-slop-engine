/**
 * An engine that turns at any speed: harmonics of the crankshaft through an exhaust that opens with the throttle, with rasp, breath and overrun.
 * In the racing game it came from, recordings of a real engine sounded better, and replaced it. For that way, play a recorded loop and call `tune(rpm / recordedRpm)`.
 */
import { clamp01 } from './dsp.ts';
import type { Place, PlayOptions, Sound } from './sound.ts';

const smooth = (x: number) => { x = clamp01(x); return x * x * (3 - 2 * x); };
const approach = (x: number, y: number, dt: number, tau: number) => x + (y - x) * -Math.expm1(-dt / tau);

export interface GearboxOptions {
  /** Engine turns for one turn of the wheel, first gear first. */
  gears?: readonly number[];
  /** Metres the car goes for one turn of the wheel. */
  wheel?: number;
  idle?: number;
  limit?: number;
}
/** Engine speed out of road speed: an automatic gearbox that slips from rest, changes up later with more throttle, and cuts for a moment as it changes. No sound in it. */
export class Gearbox {
  gear = 0;
  rpm: number;
  /** The throttle as the engine feels it, with the cut of a change. */
  load = 0;
  private from = 0;
  private shift = 0;
  private hold = 0;
  private gears: readonly number[];
  private per: number;
  readonly idle: number;
  readonly limit: number;
  constructor({ gears = [15, 10, 7, 5.2, 4.1, 3.4], wheel = 2, idle = 800, limit = 7000 }: GearboxOptions = {}) {
    this.gears = gears; this.per = 60 / wheel; this.idle = idle; this.limit = limit;
    this.rpm = idle;
  }
  get changing(): boolean { return this.shift > 0; }

  /** `speed` in metres a second, `gas` 0 to 1. */
  update(speed: number, gas: number, dt: number): void {
    const { gears, idle, limit } = this;
    const wheel = Math.abs(speed) * this.per;
    gas = clamp01(gas);
    this.load = approach(this.load, gas, dt, 0.075);
    this.shift = Math.max(0, this.shift - dt);
    // It holds a gear for a moment, or it would hunt between two.
    this.hold = Math.max(0, this.hold - dt);
    if (!this.shift && !this.hold) {
      const range = limit - idle;
      const up = idle + range * (0.3 + 0.62 * gas ** 1.4);
      const now = wheel * gears[this.gear];
      let to = this.gear;
      if (now > up && to < gears.length - 1) to++;
      else while (to > 0 && wheel * gears[to] < idle + range * (0.08 + 0.3 * gas) && wheel * gears[to - 1] < up - range * 0.06) to--;
      if (to !== this.gear) { this.from = this.gear; this.gear = to; this.shift = 0.26; this.hold = 0.85; }
    }
    // The converter slips from rest, so it does not sag as it pulls away.
    const least = idle + (limit - idle) * 0.32 * this.load * clamp01(1 - Math.abs(speed) / 25);
    const target = Math.max(least, wheel * gears[this.gear]);
    if (this.shift) { const old = Math.max(least, wheel * gears[this.from]); this.rpm = old + (target - old) * smooth((1 - this.shift / 0.26 - 0.2) / 0.7); }
    else this.rpm = approach(this.rpm, target, dt, 0.07);
    this.rpm = Math.min(limit, this.rpm);
  }
  /** What to give the motor for `load`: nothing much in the middle of a change up. */
  get pull(): number { return this.shift && this.gear > this.from ? this.load * 0.25 : this.load; }
}

export interface MotorOptions extends Pick<PlayOptions, 'at' | 'gain' | 'bus' | 'near' | 'far' | 'pan'> {
  /** 1 a moped, 2 a motorbike, 4, 6 and 8 cars. Default 4. */
  cylinders?: number;
  idle?: number;
  limit?: number;
  /** 0 a silencer that works, 1 none. Default 0.5. */
  loud?: number;
  /** Bangs on the overrun, 0 to 1. Default 0.3. */
  pops?: number;
}

/** Strengths by crank order. Index k of the wave is order k / 2, as a four-stroke engine takes two turns for a cycle. */
function wave(ctx: BaseAudioContext, orders: [order: number, strength: number][]): PeriodicWave {
  const top = Math.max(2, ...orders.map(([o]) => Math.round(2 * o)));
  const [re, im] = [new Float32Array(top + 1), new Float32Array(top + 1)];
  // Scattered phases, or all of them would peak together and it would click.
  for (const [o, a] of orders) { const k = Math.round(2 * o); if (k < 1) continue; re[k] += a * Math.cos(k * k * 0.071); im[k] += a * Math.sin(k * k * 0.071); }
  return new PeriodicWave(ctx, { real: re, imag: im });
}
const row = (from: number, to: number, f: (n: number) => number): [number, number][] => Array.from({ length: to - from + 1 }, (_, i) => [from + i, f(from + i)]);

/** Sparse pops for the overrun: each a short crack and a low thump, mostly quiet with a few loud ones. */
function bangs(seconds: number): AudioBuffer {
  const rate = 32000;
  const x = new Float32Array(Math.round(seconds * rate));
  const tail = Math.round(0.025 * rate);
  for (let t = 300; t < x.length - tail; t += Math.round((0.016 - 0.06 * Math.log(1 - Math.random() * 0.98)) * rate)) {
    const [g, crack, body, w] = [0.15 + 0.85 * Math.random() ** 2, (0.7 + 3.5 * Math.random()) * 32, (4 + 6 * Math.random()) * 32, (6.283 * (55 + 130 * Math.random())) / rate];
    let low = 0;
    for (let i = 0; i < tail; i++) { low += (Math.random() * 2 - 1 - low) * 0.6; x[t + i] += g * Math.min(1, i / 8, (tail - i) / 128) * (low * Math.exp(-i / crack) + 0.6 * Math.sin(w * i) * Math.exp(-i / body)); }
  }
  let top = 0;
  for (const v of x) top = Math.max(top, Math.abs(v));
  for (let i = 0; i < x.length; i++) x[i] /= top || 1;
  const b = new AudioBuffer({ length: x.length, sampleRate: rate, numberOfChannels: 1 });
  b.copyToChannel(x, 0);
  return b;
}

/** The voice of one engine. It starts by itself as soon as sound is allowed. Give it `rpm` and `load` with every picture. */
export class Motor {
  private sound: Sound;
  private o: Required<Pick<MotorOptions, 'cylinders' | 'idle' | 'limit' | 'loud' | 'pops'>> & MotorOptions;
  private place?: Place;
  private params: Record<string, AudioParam> = {};
  private pitches: AudioParam[] = [];
  private sources: AudioScheduledSourceNode[] = [];
  private last = 0;
  private heat = 0;
  private over = 0;
  private lifted = true;
  private stopped = false;
  rpm: number;

  constructor(sound: Sound, options: MotorOptions = {}) {
    this.sound = sound;
    this.o = { cylinders: 4, idle: 800, limit: 7000, loud: 0.5, pops: 0.3, ...options };
    this.rpm = this.o.idle;
    sound.onOpen((ctx) => { if (!this.stopped) this.build(ctx); });
  }

  private build(ctx: AudioContext): void {
    const { cylinders, idle, loud } = this.o;
    const place = (this.place = this.sound.place(this.o));
    if (!place) return;
    const p = this.params;
    const gain = (level: number, out?: AudioNode | AudioParam) => { const g = new GainNode(ctx, { gain: level }); if (out) g.connect(out as AudioNode); return g; };
    const filter = (type: BiquadFilterType, frequency: number, Q: number, out: AudioNode) => { const f = new BiquadFilterNode(ctx, { type, frequency, Q }); try { f.frequency.automationRate = 'k-rate'; } catch { /* It only costs more. */ } f.connect(out); return f; };
    const start = <T extends AudioScheduledSourceNode>(s: T) => { s.start(); this.sources.push(s); return s; };
    // So many bangs in one turn of the crank. All else hangs on this.
    const fire = cylinders / 2;
    const jitter = gain(0);
    p.jitter = jitter.gain;
    const voice = (orders: [number, number][], out: AudioNode | AudioParam) => {
      const osc = start(new OscillatorNode(ctx, { periodicWave: wave(ctx, orders), frequency: idle / 120 }));
      osc.connect(out as AudioNode);
      jitter.connect(osc.detune);
      this.pitches.push(osc.frequency);
    };
    const mixed = filter('highpass', 32, 0.72, place.into);
    const silencer = filter('lowpass', 1500 + 7500 * loud, 0.6, mixed);
    const manifold = filter('lowpass', 500, 1, silencer);
    p.manifold = manifold.frequency;
    // Under load the firing order leads with a long bright tail. Off it, it is hollow, and the cylinders are no longer alike.
    const loaded = gain(0, manifold);
    const light = gain(0, manifold);
    p.loaded = loaded.gain;
    p.light = light.gain;
    const at = (list: [number, number][]): [number, number][] => list.map(([n, a]) => [n * fire, a]);
    const uneven: [number, number][] = [[0.5, 0.05], [1, 0.03]];
    voice([...uneven, ...at([[1, 1], [2, 0.5], [3, 0.33], ...row(4, 20, (n) => 0.16 * (4 / n) ** 1.5)])], loaded);
    voice([...uneven.map(([o, a]): [number, number] => [o, a * 3]), ...at([[1, 1], [1.5, 0.2], [2, 0.42], [3, 0.2], [4, 0.12], [5, 0.1], ...row(6, 14, (n) => 0.07 * (6 / n) ** 1.4)])], light);
    const induction = gain(0, filter('lowpass', 2200, 0.7, mixed));
    p.induction = induction.gain;
    voice(at([[1, 0.7], [2, 0.36], [3, 0.24], ...row(4, 10, (n) => 0.8 / n)]), induction);

    const noise = new AudioBuffer({ length: 64000, sampleRate: 32000, numberOfChannels: 1 });
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const air = start(new AudioBufferSourceNode(ctx, { buffer: noise, loop: true }));
    // No two bangs are quite alike, least of all at idle.
    air.connect(filter('lowpass', 14, 0.68, jitter));
    // Noise that comes in puffs, one a bang: rasp under load, a gurgle when the foot is off.
    const pulse = gain(1);
    voice(at([[1, 1], [2, 0.85], [3, 0.65], [4, 0.45], [5, 0.28]]), pulse);
    for (const [name, hz, q] of [['rasp', 1500, 0.5], ['gurgle', 220, 0.9]] as const) {
      const out = gain(0, silencer);
      const depth = gain(0, out.gain);
      pulse.connect(depth);
      p[name] = depth.gain;
      air.connect(filter('bandpass', hz, q, out));
    }
    const roar = gain(0, mixed);
    p.roar = roar.gain;
    air.connect(filter('bandpass', 700, 0.7, roar));
    const pops = gain(0, silencer);
    p.pops = pops.gain;
    start(new AudioBufferSourceNode(ctx, { buffer: bangs(4.3), loop: true })).connect(pops);
    // At the limit the fuel is cut fifteen times a second.
    const wobble = gain(0);
    p.limit = wobble.gain;
    start(new OscillatorNode(ctx, { frequency: 15 })).connect(wobble);
    wobble.connect(loaded.gain);
    this.last = 0;
    this.set(this.rpm, 0);
  }

  /** `rpm` as the engine turns, `load` how hard it pulls, 0 to 1. */
  set(rpm: number, load: number): void {
    this.rpm = rpm;
    const { idle, limit, loud, pops } = this.o;
    const now = this.sound.now;
    if (!this.place || !this.sound.live || (this.last && now - this.last < 0.015)) return;
    const dt = this.last ? Math.min(0.1, now - this.last) : 0.016;
    this.last = now;
    load = clamp01(load);
    const rev = clamp01((rpm - idle) / (limit - idle));
    // It gets hot pulling at high revs, and lets that out when the foot comes off.
    this.heat = approach(this.heat, load > 0.45 && rev > 0.35 ? rev : 0, dt, load > 0.45 ? 0.35 : 2);
    if (load > 0.25) this.lifted = false;
    if (!this.lifted && load < 0.15) { this.lifted = true; this.over = Math.max(this.over, this.heat); }
    this.over = approach(this.over, 0, dt, load > 0.25 ? 0.05 : 1.1);
    const all = 0.25 + 0.06 * rev + 0.42 * load * (0.35 + 0.65 * rev);
    const drive = (load * (0.8 + 0.2 * rev)) ** 0.75;
    const set = (name: string, v: number, tau = 0.025) => this.params[name].setTargetAtTime(v, now, tau);
    for (const f of this.pitches) f.setTargetAtTime(Math.max(1, rpm / 120), now, 0.012);
    set('loaded', all * drive);
    set('light', all * (1 - drive) * 0.7);
    set('manifold', 420 + 260 * rev + load * (300 + 1150 * rev) * (0.6 + 0.8 * loud));
    set('rasp', (0.04 + 0.12 * loud) * load * (0.2 + rev) + 0.03 * (1 - rev) ** 2);
    set('gurgle', 2 * this.over * loud);
    set('induction', 0.03 + 0.1 * load * (0.3 + rev));
    set('roar', 0.12 * load * (0.1 + rev));
    set('pops', 0.8 * pops * this.over, 0.015);
    set('limit', rpm > limit * 0.985 && load > 0.3 ? 0.28 * all : 0);
    set('jitter', 120 + 330 * (1 - rev) * (1 - 0.6 * load));
  }
  fade(to: number, seconds = 0.2): void { this.place?.fade(to, seconds); }
  move(at: { x: number; y?: number; z: number }): void { this.o.at = at; this.place?.move(at); }
  stop(seconds = 0.4): void {
    this.stopped = true;
    this.place?.stop(seconds);
    const at = this.sound.now + seconds * 1.4;
    for (const s of this.sources.splice(0)) s.stop(at);
  }
}
