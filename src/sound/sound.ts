/**
 * Plays a game's sounds at places in the world.
 *
 *   world -> muffle -> \
 *   steady -> --------> \
 *   body  -------------> each at its chosen volume -> limiter -> ceiling -> volume -> speakers
 *   music -------------> /
 *   ui ----------------> /
 *
 * A sound here is one buffer through a filter, a volume and a place between the ears, which a slow phone can do twenty times over.
 * Browsers allow sound only after a click or a key, so nothing is opened before that. Without sound in the browser, or in Node, every call does nothing.
 */
import type { Ask, Bus, FileSound, Info, Told } from './bank.ts';
import { RATE, db, loudness, peak, pitched, type Wave } from './dsp.ts';
import { Seat, ears, type Ears } from './ears.ts';
import { CLOSE, FLOOR, OPEN, ceiling, ducked, hear, loudest, nextTake, room, slider, type Duck, type Ear, type Spot } from './place.ts';

export interface SoundOptions {
  /** The game's own sounds: `() => new Worker(new URL('./sounds.worker.ts', import.meta.url), { type: 'module' })`. Left out, the ready ones of presets.ts are made. `false`: no worker, only `files` and `add`. */
  worker?: (() => Worker) | false;
  /** Recordings, by name. They may also be in the worker's bank. */
  files?: Record<string, FileSound>;
  /** Whether nothing stands between two places. `true` is clear, `false` is a wall, a number is in between. Asked four times a second for each sound that is playing. `solids.clear` fits. */
  clear?: (from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }) => boolean | number;
  /** Fewer voices, fewer takes, no two-ear model. Default: a phone, or four cores or less. */
  light?: boolean;
  /** Starting volumes, 0 to 1. The game remembers them, not this. */
  volumes?: Partial<Record<Bus | 'all', number>>;
  /** Making the sounds is seconds of work, so it can wait for this, such as the first picture. */
  after?: Promise<unknown>;
  /** Goes on in a hidden tab. Default false. */
  background?: boolean;
}

export interface PlayOptions {
  /** Where it is. A one-off stays where it began. A loop follows the object given here, so pass the thing itself, not a copy. */
  at?: Spot;
  gain?: number;
  /** Speed, and pitch with it. */
  rate?: number;
  loop?: boolean;
  bus?: Bus;
  /** Seconds from now. */
  wait?: number;
  /** Start so many seconds inside. A loop with a place starts anywhere. */
  from?: number;
  fadeIn?: number;
  near?: number;
  far?: number;
  /** Which take. Otherwise any but the last ones. */
  take?: number;
  /** Left or right, -1 to 1, for something without a place. */
  pan?: number;
  /** Let go after this many seconds, however long the take is. */
  hold?: number;
  /** Nothing much above this many hertz, wherever it is. */
  dull?: number;
  /** If it is not made yet, or nothing was clicked yet, how many seconds it is still worth hearing. Default 0.5. Loops wait for ever. */
  late?: number;
}

export interface Playing {
  readonly name: string;
  /** It has ended, was stopped, or could not be heard at all. */
  readonly over: boolean;
  /** Turns it up or down over about `seconds`. */
  fade(to: number, seconds?: number): void;
  /** Changes speed and pitch, for engines and wheels. */
  tune(rate: number, seconds?: number): void;
  move(at: Spot): void;
  stop(seconds?: number): void;
}
/** A place in the world for sound that does not come from a buffer: an engine, a friend's voice. Connect to `into`. */
export interface Place extends Playing { readonly into: GainNode }

interface Nodes { src?: AudioBufferSourceNode; tune?: BiquadFilterNode; gain: GainNode; pan?: StereoPannerNode; seat?: Seat; send?: GainNode }

const MOST = 30;
const MOST_LIGHT = 18;
const LOOPS = 20;
const LOOPS_LIGHT = 8;

/** A filter that moves is worked out anew for every single sample, unless told that 375 times a second will do. That was a fifth of all the work. */
const filter = (ctx: BaseAudioContext, o: BiquadFilterOptions): BiquadFilterNode => {
  const f = new BiquadFilterNode(ctx, o);
  for (const p of [f.frequency, f.Q]) try { p.automationRate = 'k-rate'; } catch { /* It only costs more. */ }
  return f;
};
const seconds = () => performance.now() / 1000;

class Voice implements Place {
  readonly name: string;
  readonly o: PlayOptions;
  readonly bus: Bus;
  readonly loop: boolean;
  over = false;
  /** Its own volume before distance. */
  own: number;
  rate: number;
  at?: Spot;
  near = 4;
  far = 40;
  lufs = -23;
  /** Loudness here and now, to decide who gives way. */
  heard = -99;
  wall = 0;
  wallAt = -1;
  nodes?: Nodes;
  outside?: GainNode;
  ends = Infinity;
  /** When it is let go early. */
  held = Infinity;
  /** How slowly its volume is changing, and until when. */
  slow = 0.04;
  slowUntil = 0;
  /** It has been heard before, so a loop that comes back into earshot does not wait again. */
  begun = false;
  private sound: Sound;

  constructor(sound: Sound, name: string, o: PlayOptions, info?: Info) {
    this.sound = sound;
    this.name = name;
    this.o = o;
    this.loop = o.loop ?? info?.loop ?? false;
    this.at = o.at && !this.loop ? { x: o.at.x, y: o.at.y, z: o.at.z } : o.at;
    this.bus = o.bus ?? info?.bus ?? (o.at ? 'world' : 'body');
    // Nothing that happens twice is ever quite as loud. Notes and layers are left alone.
    this.own = (o.gain ?? 1) * (this.loop || this.bus === 'music' || this.bus === 'ui' ? 1 : 0.9 + 0.2 * Math.random());
    this.rate = o.rate ?? 1;
    this.about(info);
  }
  /** The worker may tell of a sound only after somebody asked for it. */
  about(info?: Info): void {
    this.near = this.o.near ?? info?.near ?? 4;
    this.far = this.o.far ?? info?.far ?? 40;
    this.lufs = info?.lufs ?? -23;
  }
  get live(): boolean { return !!this.nodes; }
  get into(): GainNode { return this.outside!; }
  fade(to: number, seconds = 0.1): void {
    if (this.over || Math.abs(to - this.own) < 0.002) return;
    this.own = to;
    this.sound.faded(this, seconds);
  }
  tune(rate: number, seconds = 0.05): void {
    this.rate = rate;
    this.nodes?.src?.playbackRate.setTargetAtTime(rate, this.sound.now, seconds / 3);
  }
  move(at: Spot): void { this.at = at; }
  stop(seconds = 0.05): void { if (!this.over) this.sound.end(this, seconds, true); }
}

/** One layer of the air around you: the same loop twice, started far apart, one for each ear. That is wide and costs one buffer. */
export class Bed {
  private sound: Sound;
  private pair: Playing[];
  private side = 0;
  level = 0;
  constructor(sound: Sound, name: string) {
    this.sound = sound;
    this.pair = [-0.75, 0.75].map((pan, i) => this.sound.play(name, { bus: 'world', gain: 0, loop: true, pan, take: i, from: i * 4.3 }));
  }
  /** `side`: -1 when it lies to the left, 1 to the right, as the sea does. */
  set(level: number, seconds = 1.5, side = 0): void {
    if (Math.abs(level - this.level) + Math.abs(side - this.side) * level < 0.015 && level !== 0) return;
    this.level = level;
    this.side = side;
    this.pair.forEach((v, i) => v.fade(level * (1 + (i ? 0.45 : -0.45) * side), seconds));
  }
  stop(seconds = 0.5): void { for (const v of this.pair) v.stop(seconds); }
}

interface Desk {
  ctx: AudioContext;
  bus: Record<Bus, GainNode>;
  chosen: Record<Bus, GainNode>;
  /** World loops and the air. They step back with the music. */
  steady: GainNode;
  /** Down while a friend speaks. */
  below: GainNode;
  whole: AudioNode;
  volume: GainNode;
  muffle: BiquadFilterNode;
  thin: BiquadFilterNode;
  ears?: Ears;
  echo?: { name: string; into: GainNode; wet: GainNode; node?: ConvolverNode };
}

export class Sound {
  readonly light: boolean;
  /** Where you listen from. Set it with `listen`. */
  readonly ear: Ear = { x: 0, y: 0, z: 0, yaw: 0 };
  /** For looking at: the most one-offs at once, how many gave way to louder ones, and what the worker did. */
  readonly tally = { played: 0, most: 0, stolen: 0, made: 0, kept: 0 };
  /** Every sound of the worker is there. Also settles when there is no worker, so it can be waited for. */
  readonly ready: Promise<void>;
  private options: SoundOptions;
  private able = typeof window !== 'undefined' && typeof AudioContext !== 'undefined';
  private desk?: Desk;
  private info: Record<string, Info> = {};
  /** The worker has said what there is. */
  private known = false;
  private buffers = new Map<string, AudioBuffer[]>();
  private takes = new Map<string, number[]>();
  private voices: Voice[] = [];
  private waiting: Voice[] = [];
  private asked = new Set<string>();
  /** Asked for before it was known what there is. */
  private wished = new Set<string>();
  private warned = new Set<string>();
  private worker?: Worker;
  private isReady!: () => void;
  private levels: Record<Bus | 'all', number>;
  private ducks: Duck[] = [];
  private under = 1;
  private paused = false;
  private wanted?: { name: string; wet: number };
  private openers: ((ctx: AudioContext) => void)[] = [];
  private tended = 0;
  private undo: (() => void)[] = [];

  constructor(options: SoundOptions = {}) {
    this.options = options;
    this.levels = { all: 1, world: 1, body: 1, music: 1, ui: 1, ...options.volumes };
    this.ready = new Promise((yes) => (this.isReady = yes));
    this.light = options.light ?? (this.able && (matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency ?? 8) <= 4));
    for (const [name, f] of Object.entries(options.files ?? {})) this.info[name] = f;
    if (!this.able) { this.isReady(); return; }
    if (options.worker === false) { this.known = true; this.isReady(); }
    else void Promise.resolve(options.after).catch(() => undefined).then(() => this.hire(true));
    // Browsers only allow sound after a click or a key, and an iPhone takes it away again for a call. So this listens for ever.
    const wake = () => this.resume();
    for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown']) {
      addEventListener(type, wake, { capture: true, passive: true });
      this.undo.push(() => removeEventListener(type, wake, { capture: true }));
    }
    const seen = () => this.settle();
    document.addEventListener('visibilitychange', seen);
    this.undo.push(() => document.removeEventListener('visibilitychange', seen));
    if (navigator.userActivation?.hasBeenActive) this.resume();
  }

  // --- The worker ------------------------------------------------------------------------------------

  private hire(again: boolean): void {
    if (!this.able) return;
    try {
      const make = this.options.worker || (() => new Worker(new URL('./presets.worker.js', import.meta.url), { type: 'module' }));
      const w = (this.worker = make());
      w.onmessage = ({ data }: MessageEvent<Told>) => this.told(data);
      // One that breaks is replaced, once.
      w.onerror = (e) => {
        w.terminate();
        if (again) return this.hire(false);
        this.lost(`the worker stopped (${e.message || 'it did not load'}).`);
      };
      w.postMessage({ t: 'start', small: this.light } satisfies Ask);
      for (const name of this.asked) this.ask({ t: 'need', name });
    } catch (e) { this.lost(`there is no worker (${e instanceof Error ? e.message : e}).`); }
  }
  /** The game goes on without the sounds that were still to come. */
  private lost(why: string): void {
    this.worker = undefined;
    this.known = true;
    console.warn(`sound: ${why} Sounds made in code stay silent.`);
    this.isReady();
  }
  private ask(m: Ask): void { this.worker?.postMessage(m); }

  private told(m: Told): void {
    if (m.t === 'bank') {
      this.info = { ...m.about, ...this.info };
      this.known = true;
      for (const v of this.waiting) v.about(this.info[v.name]);
      for (const name of this.wished) this.fetch(name);
      for (const v of [...this.waiting]) if (!this.fetch(v.name)) this.missing(v);
      this.echo();
    } else if (m.t === 'sound') this.add(m.name, m.wave, { rate: m.rate, take: m.take });
    else if (m.t === 'broken') console.error(`sound: ${m.why}`);
    else {
      Object.assign(this.tally, { made: m.made, kept: m.kept });
      if (!m.more) { this.worker?.terminate(); this.worker = undefined; }
      this.isReady();
    }
  }

  /** Whether there is, or will be, such a sound. Starts loading a recording. */
  private fetch(name: string): boolean {
    const info = this.info[name];
    if (!info) return this.buffers.has(name) || !this.known;
    if (this.buffers.has(name) || this.asked.has(name)) return true;
    this.asked.add(name);
    if (!info.url) { this.ask({ t: 'need', name }); return true; }
    void (async () => {
      const got = await fetch(info.url!);
      if (!got.ok) throw new Error(`${got.status}`);
      const data = await got.arrayBuffer();
      // This clock only decodes, so it needs no click. Recordings come out at a rate every speaker has.
      const buffer = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(data);
      if (info.lufs !== undefined) level(buffer, info.lufs);
      this.store(name, 0, buffer);
    })().catch((e) => console.error(`sound: "${name}" could not be loaded from ${info.url} (${e instanceof Error ? e.message : e}).`));
    return true;
  }

  /** Puts a sound in by hand, such as a line of speech made just now. `lufs` is how loud it already is. */
  add(name: string, wave: Wave | AudioBuffer, o: Info & { rate?: number; take?: number } = {}): void {
    if (!this.able) return;
    if (!this.info[name]) { const { rate: _, take: __, ...info } = o; this.info[name] = info; }
    if (wave instanceof AudioBuffer) return this.store(name, o.take ?? 0, wave);
    const buffer = new AudioBuffer({ length: wave.length, sampleRate: o.rate ?? RATE, numberOfChannels: 1 });
    buffer.copyToChannel(wave as Float32Array<ArrayBuffer>, 0);
    this.store(name, o.take ?? 0, buffer);
  }
  private store(name: string, take: number, buffer: AudioBuffer): void {
    let list = this.buffers.get(name);
    if (!list) this.buffers.set(name, (list = []));
    list[take] = buffer;
    this.flush();
    if (this.wanted?.name === name) this.echo();
  }

  /** Asks for sounds before they are needed: rare ones, and recordings. */
  need(...names: string[]): void {
    if (!this.able) return;
    for (const name of names) if (this.known) this.fetch(name); else this.wished.add(name);
  }
  has(name: string): boolean { return !!this.buffers.get(name)?.some(Boolean); }
  /** What the bank holds, once the worker has told. */
  get names(): string[] { return Object.keys(this.info); }
  /** A match goes on, on a weak machine: the worker rests in between. */
  ease(on: boolean): void { this.ask({ t: 'ease', on }); }
  /** One take, for whoever plays it themselves: the band. */
  sample(name: string): AudioBuffer | undefined {
    const takes = this.buffers.get(name)?.filter(Boolean);
    return takes?.[Math.floor(Math.random() * takes.length)];
  }

  // --- The desk --------------------------------------------------------------------------------------

  /** The audio clock. There is none before the first click, nor in a browser without sound: see `onOpen`. */
  get ctx(): AudioContext | undefined { return this.desk?.ctx; }
  get now(): number { return this.desk?.ctx.currentTime ?? 0; }
  /** Whether the clock is going. Nothing may be started on a stopped one, or it would all come out at once later. */
  get live(): boolean { return this.desk?.ctx.state === 'running'; }
  /** The way in for nodes of your own, once open. For something with a place use `place`. */
  bus(bus: Bus): GainNode | undefined { return this.desk?.bus[bus]; }
  /** Runs `f` as soon as there is a clock: at once, or at the first click. */
  onOpen(f: (ctx: AudioContext) => void): void { if (this.desk) f(this.desk.ctx); else this.openers.push(f); }

  /** Starts sound. Called by itself at the first click or key; call it from a "Play" button that swallows its events. */
  resume(): void {
    if (!this.able) return;
    if (!this.desk) {
      try { this.desk = this.open(); } catch (e) { this.able = false; console.warn(`sound: this browser gives none (${e instanceof Error ? e.message : e}).`); return; }
      const { ctx } = this.desk;
      ctx.onstatechange = () => { if (ctx.state === 'running') this.flush(); };
      this.echo();
      for (const f of this.openers.splice(0)) f(ctx);
    }
    this.settle();
  }

  private open(): Desk {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    const gain = (v = 1) => new GainNode(ctx, { gain: v });
    const each = (f: (b: Bus) => GainNode): Record<Bus, GainNode> => ({ world: f('world'), body: f('body'), music: f('music'), ui: f('ui') });
    const bus = each(() => gain());
    const chosen = each((b) => gain(slider(this.levels[b])));
    const muffle = filter(ctx, { type: 'lowpass', frequency: OPEN, Q: 0.5 });
    const thin = filter(ctx, { type: 'highpass', frequency: 20, Q: 0.5 });
    const steady = gain();
    steady.connect(bus.world);
    bus.world.connect(muffle).connect(thin).connect(chosen.world);
    bus.body.connect(chosen.body);
    // Below this a small speaker only shakes.
    bus.music.connect(filter(ctx, { type: 'highpass', frequency: 45, Q: 0.6 })).connect(chosen.music);
    bus.ui.connect(chosen.ui);
    const limit = new DynamicsCompressorNode(ctx, { threshold: -14, knee: 8, ratio: 14, attack: 0.002, release: 0.16 });
    for (const b of Object.values(chosen)) b.connect(limit);
    // Chrome does not move a volume on a path that carries nothing: it starts to move when the next sound comes, so the first
    // sound behind a pause menu was heard at full level. A hum far below anything audible (-180 dB) keeps the paths going.
    const awake = new ConstantSourceNode(ctx, { offset: 1e-9 });
    for (const b of [steady, ...Object.values(bus)]) awake.connect(b);
    awake.start();
    // The browser's compressor turns itself up to make good what it takes away. This undoes that.
    const trim = gain(db(-3));
    // Behind the limiter: before it, a blow that is held down anyway would hardly become quieter.
    const below = gain(this.under);
    const whole = new WaveShaperNode(ctx, { curve: ceiling(), oversample: this.light ? 'none' : '2x' });
    const volume = gain(0);
    limit.connect(trim).connect(below).connect(whole).connect(volume).connect(ctx.destination);
    return { ctx, bus, chosen, steady, below, whole, volume, muffle, thin, ears: this.light ? undefined : ears(ctx, bus.world) };
  }

  /** Whether anything may be heard at all right now. When not, the clock stops, so a silent game costs nothing. */
  private settle(): void {
    const d = this.desk;
    if (!d || d.ctx.state === 'closed') return;
    const loud = slider(this.levels.all);
    const on = () => loud > 0 && (this.options.background || !document.hidden);
    // Never at once, because a jump is a click.
    d.volume.gain.setTargetAtTime(on() ? loud : 0, d.ctx.currentTime, 0.03);
    if (!on()) { setTimeout(() => { if (this.desk === d && (slider(this.levels.all) === 0 || (!this.options.background && document.hidden))) void d.ctx.suspend().catch(() => undefined); }, 250); return; }
    // Without this an iPhone with its ringer off plays nothing. Voice chat asks for more, so leave that alone.
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    try { if (session?.type === 'auto') session.type = 'playback'; } catch { /* Older Safari. */ }
    if (d.ctx.state !== 'running') void d.ctx.resume().catch(() => undefined);
  }

  /** From 0 to 1, as a slider feels. `all` is everything; at 0 the clock stops too. The game remembers what was chosen. */
  volume(bus: Bus | 'all', v: number): void {
    if (!(bus in this.levels)) throw new Error(`There is no bus "${bus}". Use all, world, body, music or ui.`);
    this.levels[bus] = v;
    if (bus === 'all') this.settle();
    else this.mind();
  }
  get volumes(): Readonly<Record<Bus | 'all', number>> { return this.levels; }
  /** World and body fall silent behind a pause menu. Music and ui stay. */
  pause(on: boolean): void { this.paused = on; this.mind(0.08); }
  private mind(slow = 0.03): void {
    if (this.desk) for (const [b, g] of Object.entries(this.desk.chosen) as [Bus, GainNode][]) g.gain.setTargetAtTime(this.paused && (b === 'world' || b === 'body') ? 0 : slider(this.levels[b]), this.now, slow);
  }

  /** Music and everything steady step back for a moment, so one loud thing can be loud without being louder. */
  duck(to: number, hold: number, wait = 0): void {
    const d = this.desk;
    if (!d) return;
    const { now } = this;
    this.ducks = this.ducks.filter((k) => k.until > now);
    this.ducks.push({ to, from: now + wait, until: now + wait + hold });
    const turns = this.ducks.flatMap((k) => [k.from, k.until]).filter((t) => t > now).sort((a, b) => a - b);
    for (const { gain } of [d.bus.music, d.steady]) {
      gain.cancelScheduledValues(now);
      let was = ducked(this.ducks, now);
      gain.setTargetAtTime(was, now, 0.015);
      for (const t of turns) { const next = ducked(this.ducks, t); if (next !== was) gain.setTargetAtTime(next, t, next < was ? 0.05 : 0.3); was = next; }
    }
  }
  /** All of the game under a friend's voice: 0.4 while somebody speaks, 1 when nobody does. Down at once, up again slowly, so it does not pump between two words. */
  beneath(to: number): void {
    this.desk?.below.gain.setTargetAtTime(to, this.now, to < this.under ? 0.05 : 1);
    this.under = to;
  }
  /** The whole world heard from inside a barrel (`colour(640, 20, 0.35, 2.4)`), under water (`colour(400)`), through a wall. Without arguments it is clear again. */
  colour(low = OPEN, high = 20, seconds = 0.35, ring = 0.5): void {
    const d = this.desk;
    if (!d) { this.onOpen(() => this.colour(low, high, seconds, ring)); return; }
    d.muffle.Q.setTargetAtTime(ring, this.now, seconds / 3);
    d.muffle.frequency.setTargetAtTime(low, this.now, seconds / 3);
    d.thin.frequency.setTargetAtTime(high, this.now, seconds / 3);
  }

  /** The room the world is in: a sound of the bank made with `impulse`, takes 0 and 1 for left and right (`echo-room` and `echo-open` are ready). Without a name there is no echo, which costs least. */
  space(name?: string, wet = 1): void {
    this.wanted = name ? { name, wet } : undefined;
    if (name) this.need(name);
    this.echo();
  }
  private echo(): void {
    const { desk: d, wanted } = this;
    if (!d) return;
    if (d.echo && d.echo.name !== wanted?.name) {
      const old = d.echo;
      d.echo = undefined;
      old.wet.gain.setTargetAtTime(0, this.now, 0.1);
      setTimeout(() => { old.into.disconnect(); old.node?.disconnect(); old.wet.disconnect(); }, 600);
    }
    if (!wanted) return;
    if (d.echo) { d.echo.wet.gain.setTargetAtTime(wanted.wet, this.now, 0.1); return; }
    const takes = this.buffers.get(wanted.name);
    const [left, right = left] = takes ?? [];
    if (!left || (!takes![1] && (this.info[wanted.name]?.takes ?? 1) > 1)) return;
    // The convolver wants its echo at the speed the speakers run at.
    const ratio = left.sampleRate / d.ctx.sampleRate;
    const length = Math.floor(((this.light ? 0.55 : 1) * Math.min(left.length, right.length)) / ratio);
    const both = new AudioBuffer({ length, sampleRate: d.ctx.sampleRate, numberOfChannels: 2 });
    [left, right].forEach((b, side) => {
      const [from, to] = [b.getChannelData(0), both.getChannelData(side)];
      for (let i = 0; i < length; i++) {
        const p = i * ratio;
        const n = Math.floor(p);
        to[i] = (from[n] + ((from[n + 1] ?? 0) - from[n]) * (p - n)) * Math.min(1, (length - i) / 2000);
      }
    });
    const [into, wet, node] = [new GainNode(d.ctx), new GainNode(d.ctx, { gain: 0 }), new ConvolverNode(d.ctx, { buffer: both })];
    into.connect(node).connect(wet).connect(d.bus.world);
    wet.gain.setTargetAtTime(wanted.wet, this.now, 0.1);
    d.echo = { name: wanted.name, into, wet, node };
  }

  /** A second way out, for recording. Music and all, at full volume. */
  tap(): { stream: MediaStream; end(): void } | undefined {
    const d = this.desk;
    if (!d) return undefined;
    const out = d.ctx.createMediaStreamDestination();
    d.whole.connect(out);
    return { stream: out.stream, end: () => d.whole.disconnect(out) };
  }

  // --- Playing --------------------------------------------------------------------------------------

  /** Plays a sound. What is not made yet is made next and plays if that is soon enough. Always returns something to hold on to, also when nothing is heard. */
  play(name: string, o: PlayOptions = {}): Playing {
    const v = new Voice(this, name, o, this.info[name]);
    if (!this.able) { v.over = true; return v; }
    if (this.known && !this.fetch(name)) { this.missing(v); return v; }
    if (this.live && this.has(name)) { this.begin(v); return v; }
    if (!this.known) this.wished.add(name);
    this.waiting.push(v);
    if (!v.loop) setTimeout(() => { const i = this.waiting.indexOf(v); if (i >= 0) { this.waiting.splice(i, 1); v.over = true; } }, ((o.late ?? 0.5) + (o.wait ?? 0)) * 1000);
    return v;
  }
  /** A place in the world for sound of your own. Undefined before the first click: see `onOpen`. */
  place(o: Pick<PlayOptions, 'at' | 'gain' | 'bus' | 'near' | 'far' | 'pan' | 'dull'> = {}): Place | undefined {
    const d = this.desk;
    if (!d) return undefined;
    const v = new Voice(this, 'place', { ...o, loop: true });
    v.outside = new GainNode(d.ctx);
    // It is as loud as whatever comes in, which nobody here knows.
    v.lufs = -10;
    this.voices.push(v);
    this.tend(true);
    return v;
  }
  private missing(v: Voice): void {
    v.over = true;
    this.waiting = this.waiting.filter((w) => w !== v);
    if (this.warned.has(v.name)) return;
    this.warned.add(v.name);
    console.warn(`sound: there is no "${v.name}". The bank has: ${this.names.join(', ') || 'nothing'}.`);
  }
  private flush(): void {
    if (!this.live) return;
    const list = this.waiting;
    this.waiting = [];
    for (const v of list) if (v.over) continue; else if (this.has(v.name)) this.begin(v); else this.waiting.push(v);
  }
  private begin(v: Voice): void {
    v.about(this.info[v.name]);
    if (v.loop) { this.voices.push(v); this.tend(true); return; }
    const p = this.where(v);
    v.heard = v.lufs + 20 * Math.log10(v.own * p.gain + 1e-6);
    const least = v.heard >= FLOOR && (v.bus === 'music' || room(this.voices.filter((w) => !w.over && !w.loop && w.bus !== 'music'), v.heard, this.light ? MOST_LIGHT : MOST));
    if (!least) { v.over = true; return; }
    if (least !== true) { this.end(least, 0.02, true); this.tally.stolen++; }
    this.voices.push(v);
    this.wire(v, p);
    this.tally.played++;
    this.tally.most = Math.max(this.tally.most, this.voices.filter((w) => !w.loop && !w.over).length);
  }

  /** Builds the way from a sound to its bus and lets it go. */
  private wire(v: Voice, p = this.where(v)): void {
    const d = this.desk!;
    const { ctx } = d;
    const { o } = v;
    const now = ctx.currentTime;
    const n: Nodes = (v.nodes = { gain: new GainNode(ctx, { gain: 0 }) });
    const at = now + (v.begun ? 0 : o.wait ?? 0);
    v.begun = true;
    let head: AudioNode;
    if (v.outside) head = v.outside;
    else {
      const takes = this.buffers.get(v.name)!.filter(Boolean);
      let last = this.takes.get(v.name);
      if (!last) this.takes.set(v.name, (last = []));
      const buffer = takes[o.take !== undefined ? o.take % takes.length : nextTake(last, takes.length)];
      const pad = v.loop ? this.info[v.name]?.pad ?? 0 : 0;
      const src = (n.src = new AudioBufferSourceNode(ctx, { buffer, loop: v.loop, playbackRate: v.rate, loopStart: pad, loopEnd: buffer.duration - pad }));
      const long = buffer.duration - 2 * pad;
      src.start(at, pad + ((o.from ?? (v.loop && v.at ? Math.random() * long : 0)) % long));
      if (!v.loop) v.ends = at + buffer.duration / v.rate + 0.1;
      if (o.hold && at + o.hold < v.ends - 0.1) { v.held = at + o.hold; v.ends = v.held + 0.3; src.stop(v.held + 0.2); }
      src.onended = () => { if (v.nodes === n) this.end(v, 0, true); };
      head = src;
    }
    // Volume may only move at the start for loops: a struck sound must keep its edge.
    const fadeIn = o.fadeIn ?? (v.loop ? 0.1 : 0);
    if (fadeIn) { n.gain.gain.setTargetAtTime(v.own * p.gain, at, fadeIn / 3); v.slow = fadeIn / 3; v.slowUntil = at + fadeIn; }
    else n.gain.gain.value = v.own * p.gain;
    if (v.held < Infinity) n.gain.gain.setTargetAtTime(0, v.held, 0.03);
    const out = v.bus === 'world' && v.loop ? d.steady : d.bus[v.bus];
    if (v.at || o.dull) {
      n.tune = filter(ctx, { type: 'lowpass', frequency: Math.min(p.tune, o.dull ?? OPEN), Q: 0.4 });
      head.connect(n.tune).connect(n.gain);
    } else head.connect(n.gain);
    if (v.at && d.ears && v.bus === 'world' && !v.loop) {
      n.seat = new Seat(ctx, d.ears);
      n.seat.to(-p.side, p.ahead, now, 0.0001);
      n.gain.connect(n.seat.into);
    } else if (v.at || o.pan !== undefined) n.gain.connect((n.pan = new StereoPannerNode(ctx, { pan: v.at ? 0.8 * p.side : o.pan! }))).connect(out);
    else n.gain.connect(out);
    if (v.at && !v.loop && d.echo) { n.send = new GainNode(ctx, { gain: p.send }); n.gain.connect(n.send).connect(d.echo.into); }
  }

  /** What distance, direction and walls do to it now. */
  private where(v: Voice) {
    if (!v.at) return CLOSE;
    const { ear } = this;
    const { clear } = this.options;
    const now = seconds();
    const { x, z } = v.at;
    const y = v.at.y ?? ear.y;
    const d = Math.hypot(x - ear.x, y - ear.y, z - ear.z);
    if (clear && d > 1 && d < v.far && (v.wallAt < 0 || now - v.wallAt > 0.25)) {
      const free = Number(clear({ x: ear.x, y: ear.y, z: ear.z }, { x, y, z }));
      // Nobody steps out from behind a wall in no time.
      v.wall = v.wallAt < 0 ? 1 - free : v.wall + (1 - free - v.wall) * 0.6;
      v.wallAt = now;
    }
    return hear(ear, { x, y, z }, v.near, v.far, v.wall, v.loop);
  }

  /** Internal: a voice has a new volume. */
  faded(v: Voice, over: number): void {
    v.slow = over / 3;
    v.slowUntil = this.now + over;
    if (v.nodes) v.nodes.gain.gain.setTargetAtTime(v.own * this.where(v).gain, this.now, over / 3);
    else if (v.loop) this.tend(true);
  }
  /** Internal: lets a voice go. `whole`: for good; otherwise a loop is only out of earshot, and comes back. */
  end(v: Voice, over: number, whole: boolean): void {
    const n = v.nodes;
    v.nodes = undefined;
    if (whole) { v.over = true; this.waiting = this.waiting.filter((w) => w !== v); }
    if (!n) return;
    const t = this.now;
    const drop = () => { for (const k of [n.src, n.tune, n.gain, n.pan, n.send]) k?.disconnect(); n.seat?.end(); if (v.outside) try { v.outside.disconnect(n.tune ?? n.gain); } catch { /* It was let go with the rest. */ } };
    if (!over || !this.live) { if (n.src) { n.src.onended = null; try { n.src.stop(); } catch { /* It had ended. */ } } drop(); return; }
    n.gain.gain.cancelScheduledValues(t);
    n.gain.gain.setTargetAtTime(0, t, over / 5);
    if (n.src) { n.src.onended = drop; n.src.stop(t + over * 1.4); }
    else setTimeout(drop, over * 1400);
  }

  /** Where you are and which way you look. Call it with every picture: moving sounds are followed from here, twenty times a second. */
  listen(x: number, y: number, z: number, yaw: number): void {
    Object.assign(this.ear, { x, y, z, yaw });
    this.tend(false);
  }

  private tend(now: boolean): void {
    const t = seconds();
    if (!this.live || (!now && t - this.tended < 0.05)) return;
    this.tended = t;
    const clock = this.now;
    this.voices = this.voices.filter((v) => !v.over && v.ends > clock);
    const loops: Voice[] = [];
    const places = new Map<Voice, ReturnType<Sound['where']>>();
    for (const v of this.voices) {
      const p = this.where(v);
      v.heard = v.lufs + 20 * Math.log10(v.own * p.gain + 1e-6);
      if (v.loop) { loops.push(v); places.set(v, p); }
      if (v.nodes) this.follow(v, p, clock);
    }
    // A hundred torches cost no more than the few you can hear.
    const chosen = loudest(loops, this.light ? LOOPS_LIGHT : LOOPS);
    for (const v of loops) {
      if (chosen.has(v)) { if (!v.nodes) this.wire(v, places.get(v)); }
      else if (v.nodes && clock > v.slowUntil + 0.3) this.end(v, 0.2, false);
    }
  }
  private follow(v: Voice, p: ReturnType<Sound['where']>, now: number): void {
    const n = v.nodes!;
    if (!v.at) return;
    if (now < v.held - 0.06) n.gain.gain.setTargetAtTime(v.own * p.gain, now, now < v.slowUntil ? v.slow : 0.04);
    n.pan?.pan.setTargetAtTime(0.8 * p.side, now, 0.04);
    n.seat?.to(-p.side, p.ahead, now, 0.04);
    n.tune?.frequency.setTargetAtTime(Math.min(p.tune, v.o.dull ?? OPEN), now, 0.05);
    n.send?.gain.setTargetAtTime(p.send, now, 0.05);
  }

  /** A layer of the air around you, such as wind or crickets: wide, without a place. It starts silent; use `set`. */
  bed(name: string): Bed { return new Bed(this, name); }

  /** Ends everything that belongs to a match: all but music and ui. */
  clear(over = 0.4): void { for (const v of [...this.voices, ...this.waiting]) if (v.bus === 'world' || v.bus === 'body') v.stop(over); }

  /** Every <button> under `root` clicks, and ticks as the mouse comes over it. Returns a function that ends that. */
  buttons(root: Document | HTMLElement = document, click = 'click', hover = 'hover'): () => void {
    let last = 0;
    const over = (e: Event) => (e.target as Element | null)?.closest?.('button') ?? undefined;
    const press = (e: Event) => { if (over(e)) this.play(click, { bus: 'ui' }); };
    const enter = (e: Event) => {
      const b = over(e);
      const p = e as PointerEvent;
      if (p.pointerType !== 'mouse' || !b || b.contains(p.relatedTarget as Node | null) || seconds() - last < 0.075) return;
      last = seconds();
      this.play(hover, { bus: 'ui' });
    };
    root.addEventListener('click', press, { capture: true });
    root.addEventListener('pointerover', enter, { capture: true });
    return () => { root.removeEventListener('click', press, { capture: true }); root.removeEventListener('pointerover', enter, { capture: true }); };
  }

  /** For a log or a test page: whether sound comes out at all, and how often it had holes (only newer browsers count them). */
  get about(): { state: string; voices: number; loops: number; waiting: number; made: number; gaps?: number } {
    const live = this.voices.filter((v) => v.nodes && !v.over);
    const stats = (this.ctx as { playbackStats?: { underrunEvents: number } } | undefined)?.playbackStats;
    return { state: !this.able ? 'none' : this.ctx?.state ?? 'closed until a click', voices: live.filter((v) => !v.loop).length, loops: live.filter((v) => v.loop).length, waiting: this.waiting.length, made: this.buffers.size, gaps: stats?.underrunEvents };
  }

  dispose(): void {
    for (const f of this.undo.splice(0)) f();
    this.worker?.terminate();
    for (const v of [...this.voices, ...this.waiting]) v.over = true;
    this.voices = [];
    this.waiting = [];
    this.able = false;
    void this.desk?.ctx.close().catch(() => undefined);
    this.desk = undefined;
    this.isReady();
  }
}

/** Brings a recording to a loudness, as far as its peaks allow. Ten seconds of it tell enough. */
function level(b: AudioBuffer, lufs: number): void {
  const data = b.getChannelData(0);
  const had = loudness(pitched(data.subarray(0, Math.floor(b.sampleRate * 10)), b.sampleRate / RATE));
  let top = 1e-6;
  for (let c = 0; c < b.numberOfChannels; c++) top = Math.max(top, peak(b.getChannelData(c)));
  const by = Math.min(db(lufs - had), 0.94 / top);
  for (let c = 0; c < b.numberOfChannels; c++) { const x = b.getChannelData(c); for (let i = 0; i < x.length; i++) x[i] *= by; }
}
