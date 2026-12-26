/** Voices between players: louder when close, and from the right side. Sound goes straight from browser to browser. */
import type { Body } from './types.ts';

/** What Voice needs of a room. */
interface Line { speak(mic: MediaStream | undefined): void; speakTo?(id: number, on: boolean): void }
export interface VoiceOptions {
  /** Within `near` metres a voice is as loud as it gets, from `far` on there is silence. Default 3 and 22. */
  near?: number;
  far?: number;
  /**
   * Where voices go: a volume of your own. Or one node for each player, such as `(id) => places.get(id).into`: then which side it
   * comes from is yours to do, and Voice only sees to how loud it is. Default: the speakers, through a limiter.
   */
  out?: AudioNode | ((id: number) => AudioNode);
  /** How much wall is between two players, 0 to 1. It makes a voice dull. */
  wall?(ear: Body, mouth: Body): number;
}
interface Friend {
  tag: HTMLAudioElement; source: MediaStreamAudioSourceNode; tap: AnalyserNode; tune: BiquadFilterNode; gain: GainNode; pan?: StereoPannerNode;
  mouth: Mouth; on: boolean; heardAt: number; toldAt: number;
}

/** As loud as a good microphone hears somebody who talks. */
const SPOKEN = 10 ** (-24 / 20);

/** Tells speech from a quiet room, and from one with a fan in it, and learns how loud somebody's microphone is. */
export class Mouth {
  /** 0 at a whisper, 1 at a shout. For lips, and for a picture of who talks. */
  level = 0;
  talking = false;
  /** The same as it is, without any smoothing: RMS from 0 to 1. */
  rms = 0;
  /** Brings a quiet microphone up and a loud one down, by what is heard while its owner speaks. */
  gain = 1;
  private until = 0;
  private floor = 0;
  private last = 0;
  private mean = SPOKEN ** 2;
  private heard = 0.7;

  hear(wave: Float32Array, now: number): void {
    let sum = 0;
    for (const v of wave) sum += v * v;
    const rms = (this.rms = Math.sqrt(sum / wave.length));
    const level = Math.min(1, Math.max(0, (20 * Math.log10(rms + 1e-6) + 46) / 34));
    this.level += (level - this.level) * (level > this.level ? 0.6 : 0.2);
    const seconds = Math.min(0.25, (now - this.last) / 1000);
    this.last = now;
    // Down at once, up by two decibels a second: any pause for breath brings it down again.
    this.floor = Math.max(0.002, Math.min(rms, this.floor * 1.26 ** seconds));
    if (rms > Math.max(this.talking ? 0.005 : 0.008, this.floor * 3)) {
      this.until = now + 350;
      this.heard += seconds;
      this.mean += (rms * rms - this.mean) * Math.min(1, seconds / Math.min(6, this.heard));
      this.gain = Math.min(4, Math.max(0.5, SPOKEN / Math.sqrt(this.mean + 1e-9)));
    }
    this.talking = now < this.until;
  }
}

/** How loud, and from which side, somebody at `mouth` is for whoever stands at `ear`. */
export function placed(ear: Body, mouth: Body, near = 3, far = 22): { gain: number; pan: number } {
  const dx = mouth.x - ear.x, dz = mouth.z - ear.z;
  // Height counts for more: a voice through a floor would be mistaken for one in the room.
  const flat = Math.hypot(dx, dz), d = Math.hypot(flat, (mouth.y - ear.y) * 1.5);
  const share = Math.max(0, Math.min(1, (far - d) / (far - near)));
  // Right is (-cos yaw, sin yaw).
  return { gain: share * share, pan: flat < 0.3 ? 0 : (0.75 * (dz * Math.sin(ear.yaw) - dx * Math.cos(ear.yaw))) / flat };
}

/**
 * const voice = new Voice(sound.ctx);
 * Room.create(rules, me, { stream: (id, s) => voice.add(id, s), gone: (id) => voice.drop(id), ... });
 * button.onclick = () => voice.turnOn(room);          // Browsers want a click or a key first
 * voice.frame(session.poses, session.me);             // every frame
 */
export class Voice {
  /** Why there is no microphone. Others can still be heard. */
  problem: '' | 'refused' | 'missing' = '';
  muted = false;
  /** How loud everybody else is, 0 to 1. For the settings. */
  volume = 1;
  /** Whom I do not want to hear. See silence(). */
  readonly quiet: ReadonlySet<number> = new Set<number>();
  private ctx: AudioContext;
  private options: VoiceOptions;
  private out: AudioNode | ((id: number) => AudioNode);
  private limiter: DynamicsCompressorNode | undefined;
  private friends = new Map<number, Friend>();
  private room: Line | undefined;
  private mic: MediaStreamTrack | undefined;
  private device: string | undefined;
  private asking = 0;
  private tap: { source: MediaStreamAudioSourceNode; node: AnalyserNode } | undefined;
  private mine = new Mouth();
  private push = false;
  private down = false;
  private closing: ReturnType<typeof setTimeout> | undefined;
  private wave = new Float32Array(1024);
  private closed = false;

  constructor(ctx: AudioContext, options: VoiceOptions = {}) {
    this.ctx = ctx;
    this.options = options;
    if (options.out) this.out = options.out;
    else {
      // Five people who shout at once must not crackle.
      this.out = this.limiter = new DynamicsCompressorNode(ctx, { threshold: -10, ratio: 12, attack: 0.003, release: 0.2 });
      this.limiter.connect(ctx.destination);
    }
    navigator.mediaDevices?.addEventListener('devicechange', this.changed);
  }

  get on(): boolean { return this.mic?.readyState === 'live'; }
  /** How loud my microphone was at the last frame(), as RMS from 0 to 1, and 0 while it is muted. For a monster that listens. */
  get loud(): number { return this.tap && !this.silent ? this.mine.rms : 0; }

  /** Asks for the microphone, from a click or a key. False when there is none or the player said no: see `problem`. `mic`: one of mics(). */
  async turnOn(room: Line, mic = this.device): Promise<boolean> {
    this.room = room;
    this.device = mic;
    const ask = ++this.asking;
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => undefined);
    // iPhones give no microphone while the page only plays.
    session('play-and-record');
    try {
      const got = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, ...(mic && { deviceId: { ideal: mic } }) },
      });
      const track = got.getAudioTracks()[0];
      if (ask !== this.asking || this.closed) {
        got.getTracks().forEach((t) => t.stop());
        return false;
      }
      this.letGo();
      this.mic = track;
      track.contentHint = 'speech';
      // Unplugged: then another one, if there is any.
      track.onended = () => { if (this.mic === track && this.room) void this.turnOn(this.room); };
      this.problem = '';
      const source = this.ctx.createMediaStreamSource(got), node = new AnalyserNode(this.ctx, { fftSize: 1024 });
      source.connect(node);
      this.tap = { source, node };
      this.gate();
      room.speak(got);
      return true;
    } catch (e) {
      if (ask !== this.asking) return false;
      this.letGo();
      room.speak(undefined);
      // Whoever only listens hears it all as music again and not as a phone call.
      session('playback');
      const name = (e as DOMException)?.name;
      this.problem = name === 'NotAllowedError' || name === 'SecurityError' ? 'refused' : 'missing';
      return false;
    }
  }
  /** Lets the microphone go, so that the browser's red dot goes out. Others are still heard. */
  turnOff(): void {
    this.asking++;
    this.letGo();
    this.room?.speak(undefined);
    session('playback');
  }
  private letGo(): void {
    if (this.mic) {
      this.mic.onended = null;
      this.mic.stop();
    }
    this.mic = undefined;
    this.tap?.source.disconnect();
    this.tap = undefined;
    this.mine = new Mouth();
  }

  mute(on: boolean): void { this.muted = on; this.gate(); }
  /** Push to talk: only while hold(true) is anything sent. */
  pushToTalk(on: boolean): void { this.push = on; this.gate(); }
  hold(on: boolean): void {
    clearTimeout(this.closing);
    // Opens at once and closes a moment late, so that no word loses its end.
    if (on) { this.down = true; this.gate(); } else this.closing = setTimeout(() => { this.down = false; this.gate(); }, 250);
  }
  private get silent(): boolean { return this.muted || (this.push && !this.down); }
  private gate(): void { if (this.mic) this.mic.enabled = !this.silent; }

  /** The microphones there are. They have names only after the player has allowed one. */
  async mics(): Promise<{ id: string; name: string }[]> {
    const all = (await navigator.mediaDevices?.enumerateDevices().catch(() => [])) ?? [];
    return all.filter((d) => d.kind === 'audioinput' && d.deviceId).map((d, i) => ({ id: d.deviceId, name: d.label || `Microphone ${i + 1}` }));
  }
  private changed = async (): Promise<void> => {
    // Headphones went in or out. Not where the browser would ask again in the middle of a game.
    if (!this.on || !this.room) return;
    const state = await navigator.permissions?.query({ name: 'microphone' as PermissionName }).then((p) => p.state, () => 'prompt');
    if (state === 'granted' && this.on && this.room) void this.turnOn(this.room);
  };

  /** For Room's `stream`. */
  add(id: number, stream: MediaStream): void {
    if (this.closed || !stream.getAudioTracks().length) return;
    this.cut(id);
    // Chrome gives Web Audio nothing from a friend unless an element plays the stream too. It stays silent.
    const tag = new Audio();
    tag.muted = true;
    tag.srcObject = stream;
    void tag.play().catch(() => undefined);
    const { ctx } = this;
    const source = ctx.createMediaStreamSource(stream), tap = new AnalyserNode(ctx, { fftSize: 1024 });
    const tune = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 14_000, Q: 0.4 }), gain = new GainNode(ctx, { gain: 0 });
    const pan = typeof this.out === 'function' ? undefined : new StereoPannerNode(ctx);
    source.connect(tap);
    tune.connect(gain);
    if (typeof this.out === 'function') gain.connect(this.out(id));
    else gain.connect(pan!).connect(this.out);
    this.friends.set(id, { tag, source, tap, tune, gain, pan, mouth: new Mouth(), on: false, heardAt: 0, toldAt: 0 });
  }
  /** For Room's `gone`. */
  drop(id: number): void {
    this.silence(id, false);
    this.cut(id);
  }
  private cut(id: number): void {
    const f = this.friends.get(id);
    if (!f) return;
    for (const node of [f.source, f.tap, f.tune, f.gain, f.pan]) node?.disconnect();
    f.tag.srcObject = null;
    this.friends.delete(id);
  }
  /** I do not want to hear this one, also if they turn on their microphone later. They are not told. It ends when they leave: somebody else may get the seat. */
  silence(id: number, on: boolean): void {
    const quiet = this.quiet as Set<number>;
    if (on) quiet.add(id);
    else quiet.delete(id);
  }

  /** Puts every voice where its player stands. Returns who is talking and how loud, 0 to 1. Without a pose for me, all are equally loud. */
  frame(poses: ReadonlyMap<number, Body>, me: number): Map<number, number> {
    const talking = new Map<number, number>();
    const now = performance.now(), t = this.ctx.currentTime, { near = 3, far = 22, wall } = this.options;
    const listen = (mouth: Mouth, tap: AnalyserNode) => {
      tap.getFloatTimeDomainData(this.wave);
      mouth.hear(this.wave, now);
    };
    if (this.tap && !this.silent) {
      listen(this.mine, this.tap.node);
      if (this.mine.talking) talking.set(me, this.mine.level);
    }
    const ear = poses.get(me);
    for (const [id, f] of this.friends) {
      const p = poses.get(id);
      const { gain, pan } = !ear ? { gain: 0.7, pan: 0 } : p ? placed(ear, p, near, far) : { gain: 0, pan: 0 };
      const loud = this.quiet.has(id) ? 0 : gain * this.volume;
      // Nothing is sent to anybody too far away. It starts a little before they could hear it, so that no word loses its beginning.
      if (ear && p) this.room?.speakTo?.(id, Math.hypot(p.x - ear.x, (p.y - ear.y) * 1.5, p.z - ear.z) < far + 3);
      if (loud > 0) f.heardAt = now;
      // Somebody out of earshot goes through nothing at all, once the last of them has faded.
      const on = loud > 0 || now - f.heardAt < 600;
      if (on !== f.on) {
        f.on = on;
        if (on) f.source.connect(f.tune);
        else f.source.disconnect(f.tune);
      }
      if (!on) continue;
      listen(f.mouth, f.tap);
      if (f.mouth.talking && loud > 0) talking.set(id, f.mouth.level);
      // Each step takes fifty thousandths of a second to arrive, so more than twenty a second are for nothing.
      if (now - f.toldAt < 45) continue;
      f.toldAt = now;
      f.gain.gain.setTargetAtTime(loud * f.mouth.gain, t, 0.05);
      f.pan?.pan.setTargetAtTime(pan, t, 0.05);
      if (wall && ear && p && loud > 0) f.tune.frequency.setTargetAtTime(14_000 * 0.05 ** Math.min(1, Math.max(0, wall(ear, p))), t, 0.06);
    }
    return talking;
  }

  close(): void {
    if (this.closed) return;
    this.turnOff();
    this.closed = true;
    session('auto');
    clearTimeout(this.closing);
    navigator.mediaDevices?.removeEventListener('devicechange', this.changed);
    for (const id of [...this.friends.keys()]) this.drop(id);
    this.limiter?.disconnect();
  }
}

/** iPhones play everything through the wrong speaker unless told what is going on. */
function session(type: string): void {
  const s = (globalThis.navigator as { audioSession?: { type: string } } | undefined)?.audioSession;
  try { if (s) s.type = type; } catch { /* Older Safari. */ }
}
