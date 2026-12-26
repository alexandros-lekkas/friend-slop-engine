/**
 * Short notes between browsers that have no line yet, over public Nostr relays (relays.ts). Each note goes to all relays and is read
 * once. It is signed with its sender's key, so nobody can write as somebody else, and sealed with a key made of the room's code, so the
 * relays see that somebody meets but not who or what. Notes can get lost or come in another order: peer.ts sees to that.
 */
import { schnorr, utils } from '@noble/secp256k1';

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(text.match(/../g) ?? [], (b) => parseInt(b, 16));
export const luck = (bytes: number): string => hex(crypto.getRandomValues(new Uint8Array(bytes)));
const SECRET = /^[0-9a-f]{64}$/;

const bytesOf = (text: string) => new TextEncoder().encode(text);
const pack = (bytes: Uint8Array): string => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
};
const unpack = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const aes = (raw: Uint8Array<ArrayBuffer>) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
async function shut(key: CryptoKey, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytesOf(text)));
  const all = new Uint8Array(12 + body.length);
  all.set(iv);
  all.set(body, 12);
  return pack(all);
}
async function unshut(key: CryptoKey, text: string): Promise<string> {
  const all = unpack(text);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12) }, key, all.subarray(12)));
}
/** Seals a text with a new key: one player gets the text, another the key. */
export async function seal(text: string): Promise<{ sealed: string; key: string }> {
  const key = luck(32);
  return { sealed: await shut(await aes(unhex(key)), text), key };
}
export const unseal = async (sealed: string, key: string): Promise<string> => unshut(await aes(unhex(key)), sealed);

interface Note { id: string; pubkey: string; created_at: number; kind: number; tags: string[][]; content: string; sig: string }
interface Reader { filter: object; up(): void; note(n: Note): void }

/** The biggest note that all relays take. */
const MOST = 60_000;
/** A relay stays connected this long after the last room, for whoever leaves and comes back. */
const LINGER = 20_000;

class Relay {
  private readers = new Map<string, Reader>();
  private socket: WebSocket | undefined;
  private fails = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private url: string;
  constructor(url: string) { this.url = url; }
  get open(): boolean { return this.socket?.readyState === 1; }

  add(id: string, reader: Reader): void {
    this.readers.set(id, reader);
    clearTimeout(this.timer);
    if (this.open) this.send(['REQ', id, reader.filter]);
    else this.dial();
  }
  remove(id: string): void {
    this.readers.delete(id);
    this.send(['CLOSE', id]);
    if (this.readers.size) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const { socket } = this;
      this.socket = undefined;
      socket?.close();
    }, LINGER);
  }
  send(m: unknown): void { if (this.open) this.socket!.send(JSON.stringify(m)); }

  private dial(): void {
    if (this.socket || !this.readers.size) return;
    let socket: WebSocket;
    try { socket = this.socket = new WebSocket(this.url); } catch { return; }
    socket.onopen = () => { for (const [id, { filter }] of this.readers) this.send(['REQ', id, filter]); };
    socket.onmessage = ({ data }) => {
      if (this.socket !== socket) return;
      let m: unknown;
      try { m = JSON.parse(data as string); } catch { return; }
      if (!Array.isArray(m)) return;
      const reader = this.readers.get(m[1] as string);
      if (m[0] === 'EVENT') reader?.note(m[2] as Note);
      if (m[0] !== 'EOSE') return;
      this.fails = 0;
      reader?.up();
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      if (this.readers.size) this.timer = setTimeout(() => this.dial(), Math.min(60_000, 1000 * 2 ** this.fails++) * (0.8 + Math.random() * 0.4));
    };
  }
}
const relays = new Map<string, Relay>();
const relayAt = (url: string): Relay => relays.get(url) ?? relays.set(url, new Relay(url)).get(url)!;

export interface PostEvents {
  /** One more relay listens for us. */
  up(): void;
  /** `from` is the public key of whoever wrote it, and that is proven. */
  note(from: string, text: string): void;
}

export class Post {
  readonly secret: string;
  /** My public key: who I am to the others in this room. */
  readonly pub: string;
  private on: PostEvents;
  private urls: string[];
  private id = luck(8);
  private address: string;
  private topic = '';
  private kind = 0;
  private key: CryptoKey | undefined;
  private seen = new Set<string>();
  private closed = false;

  /** `address`: where notes for me alone go. */
  constructor(urls: string[], address: string, secret: string | undefined, on: PostEvents) {
    this.urls = urls;
    this.address = address;
    this.secret = secret && SECRET.test(secret) ? secret : hex(utils.randomSecretKey());
    this.pub = hex(schnorr.getPublicKey(unhex(this.secret)));
    this.on = on;
  }
  get open(): boolean { return this.urls.some((url) => relayAt(url).open); }

  /** `place`: rooms of other games and other sites may have the same code. */
  async start(place: string, code: string): Promise<void> {
    if (!globalThis.crypto?.subtle) throw new Error('A room without a server needs a secure page: https, or localhost.');
    // Slow on purpose: a code has only five letters, and whoever runs a relay could try them all.
    const base = await crypto.subtle.importKey('raw', bytesOf(code), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytesOf(`party ${place}`), iterations: 100_000 }, base, 384));
    this.key = await aes(bits.slice(16));
    this.topic = hex(bits.subarray(0, 16));
    // From 20,000 on relays pass a note on and do not keep it.
    this.kind = 20_000 + ((bits[0] << 8) | bits[1]) % 10_000;
    if (this.closed) return;
    const reader: Reader = { filter: { kinds: [this.kind], '#x': [this.topic, this.topic + this.address] }, up: () => { if (!this.closed) this.on.up(); }, note: (n) => void this.read(n) };
    for (const url of this.urls) relayAt(url).add(this.id, reader);
  }

  /** Without `to` everybody in the room gets it. */
  async send(text: string, to = ''): Promise<void> {
    if (!this.key || !this.open) return;
    const note = { pubkey: this.pub, created_at: Math.floor(Date.now() / 1000), kind: this.kind, tags: [['x', this.topic + to]], content: await shut(this.key, text) };
    const id = await digest(note);
    const sig = hex(await schnorr.signAsync(id, unhex(this.secret)));
    for (const url of this.urls) relayAt(url).send(['EVENT', { ...note, id: hex(id), sig }]);
  }

  private async read(n: Note): Promise<void> {
    try {
      if (this.closed || n.pubkey.length !== 64 || n.content.length > MOST || n.kind !== this.kind || !n.tags.some((t) => t[1].startsWith(this.topic))) return;
      // With the signature: a relay that sends a spoilt copy first must not keep the good one out.
      const mark = n.id + n.sig;
      if (this.seen.has(mark)) return;
      if (this.seen.size > 3000) this.seen.clear();
      this.seen.add(mark);
      const id = await digest(n);
      if (hex(id) !== n.id || !(await schnorr.verifyAsync(unhex(n.sig), id, unhex(n.pubkey)))) return;
      const text = await unshut(this.key!, n.content);
      if (!this.closed) this.on.note(n.pubkey, text);
    } catch {
      // Not one of ours, or spoilt.
    }
  }

  /** What is being sent still goes out. */
  close(): void {
    this.closed = true;
    setTimeout(() => { for (const url of this.urls) relayAt(url).remove(this.id); }, 500);
  }
}
const digest = async (n: Omit<Note, 'id' | 'sig'>): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', bytesOf(JSON.stringify([0, n.pubkey, n.created_at, n.kind, n.tags, n.content]))));
