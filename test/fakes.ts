/**
 * Browsers, a server, relays and lines that are not there, so rooms can be tested in Node in a moment and without a network.
 * Each `Tab` has its own storage and place in the network. Time is vitest's: `pass(ms)` lets it go by.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { vi } from 'vitest';
import { Referee, isClean, refusal, type Effects } from '../src/party/referee.ts';

export class Tab {
  store = new Map<string, string>();
  /** Only tabs with the same one reach each other. */
  net = 0;
  /** Everything it sent over relays. */
  notes: string[] = [];
  run<T>(f: () => T): T { return tabs.run(this, f); }
}
const tabs = new AsyncLocalStorage<Tab>();
const here = () => tabs.getStore()!;
/** Runs what a browser would call by itself, in the tab it belongs to. */
const soon = (tab: Tab, ms: number, f: () => void) => void setTimeout(() => tab.run(f), ms);

let working = 0;
/** Counts what the ciphers are busy with. */
const counted = new Proxy(crypto.subtle, { get: (subtle, name) => async (...args: unknown[]) => {
  working++;
  try { return await (subtle[name as 'digest'] as (...a: unknown[]) => unknown).apply(subtle, args); } finally { working--; }
} });

/** Time stands still until this is done. */
export async function busy(work: Promise<unknown>): Promise<void> {
  working++;
  await work.finally(() => { working--; });
}

export async function pass(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 25) {
    await vi.advanceTimersByTimeAsync(Math.min(25, left));
    // Ciphers and signatures are made on real threads, in real time.
    for (let calm = 0; calm < 3; calm = working ? 0 : calm + 1) await new Promise((done) => setImmediate(done));
  }
}
export async function until(f: () => unknown, ms = 40_000): Promise<number> {
  const from = performance.now();
  while (!f()) {
    if (performance.now() - from > ms) throw new Error(`Not within ${ms} ms: ${f}`);
    await pass(25);
  }
  return performance.now() - from;
}

// --- Sockets: to the relays, and to the server ---------------------------------------------------------------------------------

const sockets = new Set<Socket>();
const rooms = new Map<string, { referee: Referee; at: Map<number, Socket>; timer?: ReturnType<typeof setTimeout> }>();
export const network = { relays: true, server: true };

class Socket {
  readyState = 0;
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: (e: { code: number }) => void;
  tab = here();
  url: URL;
  filter: { id: string; kinds: number[]; topics: string[] } | undefined;
  heard: (text: string) => void = () => undefined;
  gone: (code: number) => void = () => undefined;
  constructor(url: string | URL) {
    this.url = new URL(url);
    const relay = this.url.protocol === 'wss:';
    if (!(relay ? network.relays : network.server)) return void soon(this.tab, 20, () => this.end(1006));
    sockets.add(this);
    soon(this.tab, 40, () => {
      if (this.readyState) return;
      this.readyState = 1;
      this.onopen?.();
      if (!relay) serve(this);
    });
  }
  send(text: string): void {
    const { net } = this.tab;
    if (this.url.protocol !== 'wss:') return void setTimeout(() => { if (this.tab.net === net && net === 0) this.heard(text); }, 20);
    const [what, a, b] = JSON.parse(text);
    if (what === 'REQ') { this.filter = { id: a, kinds: b.kinds, topics: b['#x'] }; this.give(['EOSE', a]); }
    if (what === 'CLOSE') this.filter = undefined;
    if (what !== 'EVENT') return;
    this.tab.notes.push(text);
    for (const s of sockets) {
      if (s.url.href !== this.url.href || s.tab.net !== net || !s.filter?.kinds.includes(a.kind) || !s.filter.topics.includes(a.tags[0][1])) continue;
      s.give(['EVENT', s.filter.id, a]);
    }
  }
  give(m: unknown): void {
    soon(this.tab, 20 + Math.random() * 30, () => { if (this.readyState === 1) this.onmessage?.({ data: typeof m === 'string' ? m : JSON.stringify(m) }); });
  }
  close(code = 1000): void { this.gone(code); this.readyState = 3; sockets.delete(this); }
  end(code: number): void { soon(this.tab, 20, () => { this.readyState = 3; sockets.delete(this); this.onclose?.({ code }); }); }
}
/** The server as in local.ts, without a network. */
function serve(s: Socket): void {
  const q = s.url.searchParams, code = q.get('room')!;
  const room = rooms.get(code) ?? rooms.set(code, { referee: new Referee(undefined), at: new Map() }).get(code)!;
  const apply = (fx: Effects, seat = -1) => {
    for (const c of fx.close) { room.at.get(c.seat)?.end(c.code); room.at.delete(c.seat); }
    if (seat >= 0) room.at.set(seat, s);
    for (const m of fx.send) room.at.get(m.to)?.give(m.text);
    clearTimeout(room.timer);
    if (!room.referee.state) rooms.delete(code);
    else if (fx.wake !== undefined) room.timer = setTimeout(() => apply(room.referee.wake(Date.now())), Math.max(0, fx.wake - Date.now()) + 5);
  };
  const got = room.referee.enter(q.get('token') ?? undefined, q.has('new'), Date.now(), Number(q.get('most')) || undefined);
  if (got.no) { const no = refusal(got.no); s.give(no.text); setTimeout(() => s.end(no.code), 60); return apply(got); }
  const seat = got.ok;
  apply(got, seat);
  s.heard = (text) => { if (room.at.get(seat) === s) apply(room.referee.message(seat, text, Date.now())); };
  s.gone = (code) => { if (room.at.get(seat) === s) { room.at.delete(seat); apply(room.referee.left(seat, isClean(code), Date.now())); } };
}
/** A tab that is gone without a word. The server notices, as a system closes the sockets of a dead program. */
export function crash(tab: Tab): void {
  part([tab], Math.random());
  for (const s of [...sockets]) if (s.tab === tab) { s.gone(1006); sockets.delete(s); }
}

// --- Lines ----------------------------------------------------------------------------------------------------------------------

const lines = new Map<string, Connection>();
class Channel {
  readyState = 'connecting';
  bufferedAmount = 0;
  onopen?: () => void;
  onclose?: () => void;
  onmessage?: (e: { data: unknown }) => void;
  pc: Connection; id: number;
  constructor(pc: Connection, id: number) { this.pc = pc; this.id = id; }
  send(data: unknown): void {
    const { other, tab } = this.pc;
    if (other && other.tab.net === tab.net) soon(other.tab, 10, () => { const c = other.channels[this.id]; if (c.readyState === 'open') c.onmessage?.({ data }); });
  }
}
let count = 0;
class Connection {
  tab = here();
  name = `line${++count}`;
  other: Connection | undefined;
  channels: Channel[] = [];
  connectionState = 'new';
  signalingState = 'stable';
  localDescription: { type: string; sdp: string } | undefined;
  onicecandidate?: unknown;
  onconnectionstatechange?: () => void;
  constructor() { lines.set(this.name, this); }
  createDataChannel(_: string, { id }: { id: number }): Channel { return (this.channels[id] = new Channel(this, id)); }
  addTransceiver(): undefined { return undefined; }
  getTransceivers(): [] { return []; }
  async setLocalDescription(): Promise<void> {
    const type = this.other ? 'answer' : 'offer';
    this.localDescription = { type, sdp: this.name };
    this.signalingState = type === 'offer' ? 'have-local-offer' : 'stable';
  }
  async setRemoteDescription({ type, sdp }: { type: string; sdp: string }): Promise<void> {
    const other = (this.other = lines.get(sdp)!);
    this.signalingState = type === 'offer' ? 'have-remote-offer' : 'stable';
    if (type !== 'answer' || other.tab.net !== this.tab.net) return;
    for (const pc of [this, other]) soon(pc.tab, 60, () => {
      if (pc.connectionState === 'closed') return;
      pc.turn('connected');
      for (const c of pc.channels) { c.readyState = 'open'; c.onopen?.(); }
    });
  }
  async addIceCandidate(): Promise<void> { /* There is only one way. */ }
  turn(state: string): void { this.connectionState = state; this.onconnectionstatechange?.(); }
  close(): void {
    if (this.connectionState === 'closed') return;
    this.connectionState = 'closed';
    for (const c of this.channels) c.readyState = 'closed';
    const { other } = this;
    if (other && other.tab.net === this.tab.net) soon(other.tab, 15, () => { for (const c of other.channels) if (c.readyState === 'open') { c.readyState = 'closed'; c.onclose?.(); } });
  }
}
/** Takes tabs out of the reach of the others. What was between them fails after a while, as real lines do. */
export function part(group: Tab[], net: number): void {
  for (const tab of group) tab.net = net;
  setTimeout(() => {
    for (const pc of lines.values()) if (pc.connectionState === 'connected' && pc.other && pc.other.tab.net !== pc.tab.net) pc.tab.run(() => pc.turn('failed'));
  }, 5000);
}

export function setUp(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] });
  // Vitest's timers forget who set them.
  for (const name of ['setTimeout', 'setInterval'] as const) {
    const fake = globalThis[name] as (f: () => void, ms?: number) => unknown;
    vi.stubGlobal(name, (f: () => void, ms?: number) => fake(AsyncLocalStorage.bind(f), ms));
  }
  sockets.clear(); rooms.clear(); lines.clear();
  network.relays = network.server = true;
  vi.spyOn(crypto, 'subtle', 'get').mockReturnValue(counted);
  vi.stubGlobal('WebSocket', Socket);
  vi.stubGlobal('RTCPeerConnection', Connection);
  vi.stubGlobal('location', new URL('http://localhost/'));
  vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
  // Without locks, so a copied tab takes the seat over. Each tab has its own modules, so none knows what another holds.
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('addEventListener', () => undefined);
  vi.stubGlobal('removeEventListener', () => undefined);
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => here().store.get(k) ?? null,
    setItem: (k: string, v: string) => void here().store.set(k, v),
    removeItem: (k: string) => void here().store.delete(k),
  });
}
export function tearDown(): void { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); }
