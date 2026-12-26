/** The line between two browsers: one connection with a sure channel, a fast one, and room for a voice each way. */
import type { SignalData } from './referee.ts';
import type { Message } from './session.ts';

export interface LinkEvents {
  signal(data: SignalData): void;
  open(): void;
  message(m: Message): void;
  stream(stream: MediaStream): void;
  /** It is over, or never came about. Called once, and not after close(). */
  down(): void;
}

/** A busy phone takes ten seconds to make a line. After this it is more likely that a network does not allow it. */
const SLOW = 15_000;
/** Lines often come back by themselves within a moment, as when a phone goes from Wi-Fi to mobile data. */
const LAPSE = 3000;
/** This much still waiting on the fast channel means the line is full. The next message replaces this one anyway. */
const FULL = 24_000;
/** Letters in one piece on the sure channel. At three bytes each it is just under 60 KB, which every browser takes. */
export const PIECE = 20_000;
/** The biggest message that is put together again. */
const MOST = 8_000_000;
/** More messages a second than this, two seconds running, is no game. */
const LOUD = 700;

/** Cuts a long text. Every piece but the last begins with `+`, the last with `=`. */
export function cut(text: string): string[] {
  const pieces: string[] = [];
  let at = 0;
  while (text.length - at > PIECE) {
    // Not through the middle of an emoji: half of one does not survive the channel.
    const end = at + PIECE - Number((text.charCodeAt(at + PIECE - 1) & 0xfc00) === 0xd800);
    pieces.push(`+${text.slice(at, end)}`);
    at = end;
  }
  pieces.push(`=${text.slice(at)}`);
  return pieces;
}
/** Puts the pieces together. The channel keeps their order. */
export class Whole {
  private parts: string[] = [];
  private size = 0;
  /** The text once it is whole, false when somebody sends what no honest page does. */
  add(piece: string): string | undefined | false {
    this.size += piece.length;
    if (piece.length > PIECE + 1 || this.size > MOST || (piece[0] !== '+' && piece[0] !== '=')) return false;
    this.parts.push(piece.slice(1));
    if (piece[0] === '+') return undefined;
    const text = this.parts.join('');
    this.parts = [];
    this.size = 0;
    return text;
  }
}
/**
 * Tells a line that sends without end from a page that was frozen and gets all it missed at once. Such a clump is over in a
 * moment, and nothing of it may be lost. The seconds begin with a message, so no clump falls into two of them.
 */
export class Loud {
  private since = -Infinity;
  private count = 0;
  private before = false;
  ok(now: number): boolean {
    if (now - this.since >= 1000) {
      this.before = this.count > LOUD && now - this.since < 2000;
      this.since = now;
      this.count = 0;
    }
    return ++this.count <= LOUD || !this.before;
  }
}

export class Link {
  /** Made up by whoever offers. Words with another one are about a line that is no more. */
  readonly name: string;
  /** Did I offer? */
  readonly mine: boolean;
  open = false;
  private on: LinkEvents;
  private pc: RTCPeerConnection;
  private sure: RTCDataChannel;
  private quick: RTCDataChannel;
  private voice: RTCRtpTransceiver | undefined;
  private mic: MediaStreamTrack | null = null;
  private early: (RTCIceCandidateInit | null)[] = [];
  private told = false;
  private whole = new Whole();
  private loud = new Loud();
  private over = false;
  private timer: ReturnType<typeof setTimeout>;

  constructor(name: string, mine: boolean, config: RTCConfiguration, on: LinkEvents) {
    this.name = name;
    this.mine = mine;
    this.on = on;
    const pc = (this.pc = new RTCPeerConnection(config));
    this.sure = pc.createDataChannel('sure', { negotiated: true, id: 0 });
    this.quick = pc.createDataChannel('fast', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
    this.timer = setTimeout(() => this.fail(), SLOW);
    pc.onicecandidate = (e) => { if (!this.over) on.signal({ candidate: e.candidate?.toJSON() ?? null }); };
    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      if (state === 'failed' || state === 'closed') return this.fail();
      if (!this.open) return;
      clearTimeout(this.timer);
      if (state === 'disconnected') this.timer = setTimeout(() => this.fail(), LAPSE);
    };
    for (const channel of [this.sure, this.quick]) {
      channel.binaryType = 'arraybuffer';
      channel.onclose = () => this.fail();
      channel.onopen = () => {
        if (this.open || this.over || this.sure.readyState !== 'open' || this.quick.readyState !== 'open') return;
        this.open = true;
        clearTimeout(this.timer);
        on.open();
        if (this.voice && !this.over) on.stream(new MediaStream([this.voice.receiver.track]));
      };
    }
    this.sure.onmessage = ({ data }) => {
      if (this.over) return;
      const text = typeof data === 'string' && this.loud.ok(performance.now()) && this.whole.add(data);
      if (text === false) this.fail();
      else if (text !== undefined) on.message(text);
    };
    this.quick.onmessage = ({ data }) => {
      if (this.over) return;
      if (!(data instanceof ArrayBuffer) || data.byteLength > 16_384 || !this.loud.ok(performance.now())) return this.fail();
      on.message(data);
    };
    if (mine) {
      // Asked for once and for all, so that turning a microphone on never needs a new round of offers.
      this.voice = pc.addTransceiver('audio', { direction: 'sendrecv' });
      void this.describe();
    }
  }

  private async describe(): Promise<void> {
    try {
      await this.pc.setLocalDescription();
      const { type, sdp } = this.pc.localDescription!;
      if (!this.over) this.on.signal({ sdp: { type: type as 'offer' | 'answer', sdp } });
    } catch {
      this.fail();
    }
  }

  async hear(data: SignalData): Promise<void> {
    if (this.over) return;
    const { pc } = this;
    try {
      if ('candidate' in data) {
        if (!this.told) return void this.early.push(data.candidate);
        // One that does not fit is no reason to give up: others may.
        return await pc.addIceCandidate(data.candidate ?? undefined).catch(() => undefined);
      }
      if (data.sdp.type !== (this.mine ? 'answer' : 'offer') || pc.signalingState === 'stable' === this.mine) return;
      await pc.setRemoteDescription(data.sdp);
      if (!this.mine) {
        this.voice = pc.getTransceivers()[0];
        if (this.voice) this.voice.direction = 'sendrecv';
        this.speak(this.mic);
        await this.describe();
      }
      this.told = true;
      for (const c of this.early.splice(0)) await pc.addIceCandidate(c ?? undefined).catch(() => undefined);
    } catch {
      this.fail();
    }
  }

  send(m: Message): void {
    if (!this.open || this.over) return;
    try {
      if (typeof m === 'string') for (const piece of cut(m)) this.sure.send(piece);
      else if (this.quick.bufferedAmount < FULL) this.quick.send(m);
    } catch {
      // The browser's own buffer is full, or the line is closing. What is sure would have a hole now.
      if (typeof m === 'string') this.fail();
    }
  }
  /** What they hear from me. Null is nothing at all, not silence. */
  speak(mic: MediaStreamTrack | null): void {
    this.mic = mic;
    if (this.voice && this.voice.sender.track !== mic) void this.voice.sender.replaceTrack(mic).catch(() => undefined);
  }
  /** Milliseconds there and back, once known. */
  async ping(): Promise<number | undefined> {
    let ms: number | undefined;
    (await this.pc.getStats()).forEach((s) => { if (s.type === 'candidate-pair' && s.nominated && s.currentRoundTripTime !== undefined) ms = Math.round(s.currentRoundTripTime * 1000); });
    return ms;
  }

  private fail(): void {
    if (this.over) return;
    this.close();
    this.on.down();
  }
  close(): void {
    this.over = true;
    this.open = false;
    clearTimeout(this.timer);
    this.pc.close();
  }
}
