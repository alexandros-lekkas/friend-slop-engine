/**
 * Who sits where and who hosts, for one room. Pure logic: no sockets and no clock of its own, so a Durable Object, the dev
 * server and a test all run the same rules. It passes WebRTC signals on and never sees the game, except for an optional small
 * save. Because one referee names the host, a room can never have two for long, which happens when players elect one.
 *
 * Whoever wraps it does this:
 *   - Every call gives `Effects`. Do `close` first (to the sockets it had before), then tie the new socket to its seat, then `send`.
 *   - A socket named in `close` counts no more: never call `left` for it.
 *   - `save`: write `referee.state` down. When that is undefined the room is over: delete it.
 *   - `wake`: call `wake(now)` at that time. It replaces the time from the call before.
 *   - After a restart, call `present(seats)` with the sockets that are still there.
 *
 * Without a server it runs in the host's own browser and moves on with the game: see peer.ts.
 *
 * All times are in milliseconds.
 */
import { CLOSE } from './close.ts';
export { CLOSE };

export const LIMITS = {
  /** Players in a room, unless its maker asks for another number. */
  most: 8,
  /** A host whose line dropped without a goodbye has so long to come back. */
  grace: 4000,
  /** A host that a guest no longer hears must answer within this time. */
  answer: 3000,
  /** One guest may ask about the host this often. */
  lost: 8000,
  /** Nobody else gets a seat this soon after its owner went: they may only be loading the page again. */
  seat: 10_000,
  /** An empty room waits this long for anybody with a token. */
  empty: 10 * 60_000,
  life: 12 * 3600_000,
  frame: 20 * 1024,
  /** Room for `save`, whose text may have 100 KB. */
  save: 100 * 1024,
  saveEvery: 10_000,
  /** Messages from one socket in `window`. Seven new lines with all their candidates stay well below. */
  frames: 300,
  window: 10_000,
} as const;

export type Refused = 'none' | 'taken' | 'full' | 'empty';

/** The player's seat, its secret, and how often it has changed owners. */
interface Seat { token: string; owner: number; here: boolean; /** When they came or went. */ at: number; slow?: boolean; blank?: boolean }
export interface RefereeState {
  born: number;
  most: number;
  host: number;
  epoch: number;
  seats: Seat[];
  /** Since when the host has been gone without a goodbye. */
  hostGone?: number;
  /** Since when nobody is here. */
  empty?: number;
  /** The host was asked for a sign of life, because of these seats. */
  asked?: { at: number; by: number[] };
  save?: string;
  savedAt?: number;
  /** This host has used its one save outside the usual rhythm. */
  lastSave?: boolean;
}

export interface Effects {
  send: { to: number; text: string }[];
  close: { seat: number; code: number; reason: string }[];
  save: boolean;
  wake?: number;
}
export type Entered = Effects & ({ ok: number; token: string; no?: undefined } | { no: Refused; ok?: undefined });

/** One line between two players. `line` is a name that whoever offers makes up, so late words of an older one are known. */
export type SignalData = { sdp: { type: 'offer' | 'answer'; sdp: string } } | { candidate: RTCIceCandidateInit | null };
export type ToReferee =
  | { t: 'signal'; to: number; line: string; data: SignalData }
  /** A guest hears nothing from the host. */
  | { t: 'lost' }
  /** The host's answer to `alive`. */
  | { t: 'here' }
  /** The host has no world (its page crashed) and asks somebody who has one to go on. */
  | { t: 'pass' }
  /** Only for the next host. `last`: my page is closing. */
  | { t: 'save'; text: string; last?: boolean };
export type FromReferee =
  | { t: 'hi'; seat: number; token: string; host: number; epoch: number; here: [seat: number, owner: number][]; save?: string }
  | { t: 'seats'; host: number; epoch: number; here: [seat: number, owner: number][]; save?: string }
  | { t: 'signal'; from: number; line: string; data: SignalData }
  | { t: 'alive' }
  /** Nobody else has a world either: begin a new one. */
  | { t: 'stay' }
  /** You two cannot hear each other: make a new line. */
  | { t: 'anew'; with: number }
  | { t: 'no'; why: Refused };

/** What to tell a socket that may not come in, and the code to close it with. Browsers cannot read the status of a refused upgrade, so accept, say this, close. */
export const refusal = (why: Refused): { text: string; code: number } => ({ text: JSON.stringify({ t: 'no', why } satisfies FromReferee), code: CLOSE[why] });
/** Did they close it themselves? 1001 is a page that goes, 1005 a close without a reason. */
export const isClean = (code: number): boolean => code === 1000 || code === 1001 || code === 1005;

const text = (v: unknown, most: number): v is string => typeof v === 'string' && v.length <= most;
/** One description or one candidate, and nothing else: whatever gets through goes to somebody's browser. */
export function checkSignal(data: unknown): data is SignalData {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const [key, ...more] = Object.keys(data);
  if (more.length) return false;
  if (key === 'sdp') {
    const d = (data as { sdp: Record<string, unknown> | null }).sdp;
    return !!d && typeof d === 'object' && (d.type === 'offer' || d.type === 'answer') && text(d.sdp, 16_000) && Object.keys(d).length === 2;
  }
  if (key !== 'candidate') return false;
  const c = (data as { candidate: Record<string, unknown> | null }).candidate;
  if (c === null) return true;
  if (typeof c !== 'object' || !text(c.candidate, 1000)) return false;
  if (Object.keys(c).some((k) => !['candidate', 'sdpMid', 'sdpMLineIndex', 'usernameFragment'].includes(k))) return false;
  return (c.sdpMid == null || text(c.sdpMid, 32)) && (c.sdpMLineIndex == null || Number.isInteger(c.sdpMLineIndex)) && (c.usernameFragment == null || text(c.usernameFragment, 256));
}

const secret = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
/** Takes as long whether the first letter is wrong or the last. */
function same(a: string, b: string): boolean {
  let off = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) off |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return off === 0;
}

export class Referee {
  /** Undefined when there is no room. Plain JSON. */
  state: RefereeState | undefined;
  private cap: number;
  private keys: boolean;
  private fx: Effects = { send: [], close: [], save: false };
  /** How much each seat has sent lately, and when it last asked about the host. Only here: after a sleep all start anew. */
  private sent = new Map<number, { since: number; n: number }>();
  private lost = new Map<number, number>();
  /** The host changed during this call, so the new one gets the save. */
  private moved = false;

  /**
   * `most`: no room gets more seats than this, whatever its maker asks for. `keys`: a token is the public half of a key, and whoever
   * wraps this has checked that the player has the other half. So all may see the state, and any of them can go on with it.
   */
  constructor(state: RefereeState | undefined, options: { most?: number; keys?: boolean } = {}) {
    this.state = state;
    this.keys = options.keys ?? false;
    this.cap = options.most ?? 16;
  }

  /** `fresh`: make the room if there is none. `most`: how many seats it gets then. */
  enter(token: string | undefined, fresh: boolean, now: number, most: number = LIMITS.most): Entered {
    this.expire(now);
    let s = this.state;
    if (!s) {
      if (!fresh) return { no: 'none', ...this.done() };
      s = this.state = { born: now, most: Math.max(1, Math.min(this.cap, Math.trunc(most) || LIMITS.most)), host: 0, epoch: 1, seats: [], empty: now };
    } else {
      const known = token ? s.seats.findIndex((x) => same(x.token, token)) : -1;
      if (known >= 0) return this.sit(known, now);
      if (fresh) return { no: 'taken', ...this.done() };
      // Only those who were here know whether it is still theirs. The maker may just be loading the page again.
      if (s.empty !== undefined) return { no: 'empty', ...this.done() };
    }
    let seat = s.seats.length;
    if (seat >= s.most) {
      const free = s.seats.map((x, i) => ({ i, ...x })).filter((x) => !x.here && now - x.at >= LIMITS.seat && x.i !== s.host);
      if (!free.length) return { no: 'full', ...this.done() };
      seat = free.reduce((a, b) => (b.at < a.at ? b : a)).i;
    }
    s.seats[seat] = { token: this.keys && token ? token : secret(), owner: (s.seats[seat]?.owner ?? 0) + 1, here: false, at: now };
    return this.sit(seat, now);
  }

  private sit(seat: number, now: number): Entered {
    const s = this.state!;
    const mine = s.seats[seat];
    if (mine.here) this.fx.close.push({ seat, code: CLOSE.twin, reason: 'twin' });
    Object.assign(mine, { here: true, at: now, slow: undefined, blank: undefined });
    this.sent.delete(seat);
    s.empty = undefined;
    if (seat === s.host) s.hostGone = undefined;
    // Whoever hosted is long gone, and this is the first to come back.
    else if (!s.seats[s.host].here && now >= (s.hostGone ?? 0) + LIMITS.grace) this.move(seat, now);
    this.fx.send = this.fx.send.filter((m) => m.to !== seat);
    this.tell(seat, { t: 'hi', seat, token: mine.token, ...this.table(seat, true) });
    this.tellAll(seat);
    this.fx.save = true;
    return { ok: seat, token: mine.token, ...this.done() };
  }

  /** `raw` is whatever the socket gave. */
  message(seat: number, raw: unknown, now: number): Effects {
    this.expire(now);
    const s = this.state;
    if (!s?.seats[seat]?.here) return this.done();
    const flow = this.sent.get(seat);
    if (!flow || now - flow.since > LIMITS.window) this.sent.set(seat, { since: now, n: 1 });
    else if (++flow.n > LIMITS.frames) return this.expel(seat, 'limit', now);
    if (raw === 'ping') {
      this.fx.send.push({ to: seat, text: 'pong' });
      return this.done();
    }
    if (typeof raw !== 'string' || raw.length > LIMITS.save * 2) return this.expel(seat, 'bad', now);
    let m: Record<string, unknown> | null;
    try { m = JSON.parse(raw); } catch { m = null; }
    if (!m || typeof m !== 'object' || (raw.length > LIMITS.frame && m.t !== 'save')) return this.expel(seat, 'bad', now);
    // Whoever speaks is awake.
    if (s.seats[seat].slow) { s.seats[seat].slow = undefined; this.fx.save = true; }
    switch (m.t) {
      case 'signal': {
        const to = m.to as number;
        if (!Number.isInteger(to) || to < 0 || to >= s.most || to === seat || typeof m.line !== 'string' || !/^[a-z0-9]{1,16}$/.test(m.line) || !checkSignal(m.data)) return this.expel(seat, 'bad', now);
        if (s.seats[to]?.here) this.tell(to, { t: 'signal', from: seat, line: m.line, data: m.data });
        break;
      }
      case 'lost': {
        if (seat === s.host || !s.seats[s.host].here || now - (this.lost.get(seat) ?? -Infinity) < LIMITS.lost) break;
        this.lost.set(seat, now);
        if (!s.asked) {
          s.asked = { at: now, by: [] };
          this.tell(s.host, { t: 'alive' });
        }
        if (!s.asked.by.includes(seat)) s.asked.by.push(seat);
        this.fx.save = true;
        break;
      }
      case 'here': {
        if (seat !== s.host || !s.asked) break;
        for (const by of s.asked.by) if (s.seats[by].here) {
          this.tell(by, { t: 'anew', with: seat });
          this.tell(seat, { t: 'anew', with: by });
        }
        s.asked = undefined;
        this.fx.save = true;
        break;
      }
      case 'pass': {
        if (seat !== s.host) break;
        s.seats[seat].blank = true;
        this.fx.save = true;
        const next = s.seats.findIndex((x, i) => i !== seat && x.here && !x.blank && !x.slow);
        if (next < 0) this.tell(seat, { t: 'stay' });
        else {
          this.move(next, now);
          this.tellAll();
        }
        break;
      }
      case 'save': {
        if (typeof m.text !== 'string') return this.expel(seat, 'bad', now);
        // A guest that hosted a moment ago may still send one.
        if (seat !== s.host || m.text.length > LIMITS.save) break;
        const early = now - (s.savedAt ?? -Infinity) < LIMITS.saveEvery;
        if (early && (m.last !== true || s.lastSave)) break;
        if (early) s.lastSave = true;
        s.save = m.text;
        s.savedAt = now;
        this.fx.save = true;
        break;
      }
      default: return this.expel(seat, 'bad', now);
    }
    return this.done();
  }

  /** Their socket is gone. `clean`: they closed it (see `isClean`), so nobody waits for them. */
  left(seat: number, clean: boolean, now: number): Effects {
    this.expire(now);
    this.leave(seat, clean, now);
    return this.done();
  }

  private leave(seat: number, clean: boolean, now: number): void {
    const s = this.state;
    if (!s?.seats[seat]?.here) return;
    Object.assign(s.seats[seat], { here: false, at: now });
    this.sent.delete(seat);
    this.fx.save = true;
    if (seat === s.host) {
      s.asked = undefined;
      s.hostGone = now;
      if (clean) this.move(this.next(), now);
    }
    if (!s.seats.some((x) => x.here)) s.empty = now;
    this.tellAll();
  }

  /** After a restart of the server: these seats still have a socket. The others dropped. */
  present(seats: number[], now: number): Effects {
    this.expire(now);
    this.state?.seats.forEach((x, i) => { if (x.here && !seats.includes(i)) this.leave(i, false, now); });
    return this.done();
  }

  /** Call it at the time that `wake` gave. Too early does no harm. */
  wake(now: number): Effects {
    this.expire(now);
    const s = this.state;
    if (!s) return this.done();
    if (s.asked && now >= s.asked.at + LIMITS.answer) {
      s.seats[s.host].slow = true;
      s.asked = undefined;
      this.fx.save = true;
      this.move(this.next(), now);
      this.tellAll();
    }
    if (s.hostGone !== undefined && now >= s.hostGone + LIMITS.grace && s.empty === undefined) {
      this.move(this.next(), now);
      this.tellAll();
    }
    return this.done();
  }

  /** This referee has come from another browser: everybody hears where things stand. `anew`: the same host, but its reign counts as a new one. */
  lead(now: number, anew = false): Effects {
    this.expire(now);
    if (!this.state) return this.done();
    if (anew) this.move(this.state.host, now);
    this.moved = true;
    this.tellAll();
    return this.done();
  }

  /** Who hosts after this one, or -1. The lowest seat, but rather somebody with a world and a page that answers. */
  next(): number {
    const s = this.state!;
    let best = -1, least = Infinity;
    s.seats.forEach((x, i) => {
      const cost = Number(!!x.blank) + 2 * Number(!!x.slow);
      if (x.here && i !== s.host && cost < least) { best = i; least = cost; }
    });
    return best;
  }

  private move(to: number, now: number): void {
    const s = this.state!;
    if (to < 0) return;
    s.host = to;
    s.epoch++;
    this.moved = true;
    s.hostGone = s.seats[to].here ? undefined : now;
    s.asked = s.lastSave = undefined;
    for (const [i, x] of s.seats.entries()) if (i !== to && x.here) x.blank = undefined;
    this.fx.save = true;
  }

  private expel(seat: number, why: 'bad' | 'limit', now: number): Effects {
    this.fx.close.push({ seat, code: CLOSE[why], reason: why });
    this.leave(seat, true, now);
    this.fx.send = this.fx.send.filter((m) => m.to !== seat);
    return this.done();
  }

  private expire(now: number): void {
    const s = this.state;
    if (!s || !(now >= s.born + LIMITS.life || (s.empty !== undefined && s.seats.length && now >= s.empty + LIMITS.empty))) return;
    s.seats.forEach((x, seat) => {
      if (x.here) this.fx.close.push({ seat, code: CLOSE.old, reason: 'old' });
    });
    this.state = undefined;
    this.fx.save = true;
  }

  private table(to: number, save = this.moved) {
    const s = this.state!;
    const here = s.seats.flatMap((x, i): [number, number][] => (x.here ? [[i, x.owner]] : []));
    return { host: s.host, epoch: s.epoch, here, ...(save && to === s.host && s.save !== undefined && { save: s.save }) };
  }
  private tell(to: number, m: FromReferee): void { this.fx.send.push({ to, text: JSON.stringify(m) }); }
  private tellAll(but = -1): void {
    this.fx.send = this.fx.send.filter((m) => !m.text.startsWith('{"t":"seats"'));
    this.state!.seats.forEach((x, i) => { if (x.here && i !== but) this.tell(i, { t: 'seats', ...this.table(i) }); });
  }

  private done(): Effects {
    const { fx, state: s } = this;
    this.fx = { send: [], close: [], save: false };
    this.moved = false;
    if (s) {
      const times = [s.born + LIMITS.life];
      if (s.empty !== undefined) times.push(s.empty + LIMITS.empty);
      else if (s.hostGone !== undefined) times.push(s.hostGone + LIMITS.grace);
      if (s.asked) times.push(s.asked.at + LIMITS.answer);
      fx.wake = Math.min(...times);
    }
    return fx;
  }
}
