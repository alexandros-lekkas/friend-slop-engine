/**
 * The referee without a server. It runs in the browser of whoever hosts the game and moves on with it, so for Room this is a socket
 * like the one to a real server. Notes go over the players' own lines, and over public relays (post.ts) to whoever has no line yet.
 *
 * - A seat belongs to a key. Its public half is the seat's token, so the host can give everybody the whole table: any guest can go on
 *   with it, and nobody can sit on a seat that is not theirs.
 * - A host that goes names the next one. If it vanishes, each guest first asks the others whether they still hear it. Then the lowest
 *   seat goes on, and the others follow only somebody who sits at the table, and only once they have lost the old host themselves.
 * - After a split there may be two hosts for a while. They find each other over the relays, both reckon in the same way which of them
 *   goes on (`yields`), and the other one brings its guests along.
 */
import { luck, Post, seal, unseal } from './post.ts';
import { CLOSE, LIMITS, Referee, type Effects, type RefereeState } from './referee.ts';
import { RELAYS } from './relays.ts';

/** What Room needs of a socket, be it a WebSocket or this. */
export interface Door {
  readonly readyState: number;
  send(text: string): void;
  close(code?: number): void;
  onmessage: ((e: any) => void) | null;
  onclose: ((e: any) => void) | null;
}
/** What this needs of the room: its lines to the other players. */
export interface Lines {
  send(seat: number, packet: unknown): void;
  open(seat: number): boolean;
  /** Milliseconds since that player's game was last heard. */
  quiet(seat: number): number;
}
export interface Ask {
  code: string;
  /** Make the room. */
  fresh: boolean;
  /** My secret from last time. */
  token?: string;
  most?: number;
  relays?: string[];
}

/** What all may know, so that anybody can go on. `at`: which page sits where. `reigns`: hosts that did not hand over, and may come back. */
interface Table { state: RefereeState; at: [seat: number, page: string][]; reigns: [epoch: number, key: string][]; now: number }
/** These arrive, once and in order. */
type Frame =
  | { k: 'enter' } | { k: 'bye' }
  /** To the referee, or from it. */
  | { k: 'text'; text: string }
  | { k: 'close'; code: number }
  | { k: 'table'; table: Table }
  /** From the host: go on in my place. */
  | { k: 'lead'; table: Table; save?: string }
  /** From the host: that page hosts now. `enter`: it may not know you. */
  | { k: 'follow'; page: string; seat: number; enter?: boolean }
  /** The host is gone and I go on. */
  | { k: 'claim'; table: Table }
  /** Half of the host's save: neither half says anything alone. */
  | { k: 'half'; sealed?: string; key?: string }
  | { k: 'ping' };
/** These may get lost. */
type Shout =
  | { k: 'seek' } | { k: 'host'; epoch: number; reign: number; alone: boolean }
  /** Do you hear that page? */
  | { k: 'hear'; page: string } | { k: 'heard'; page: string }
  | { k: 'half?' } | { k: 'half'; key: string }
  /** You are at no table of mine. */
  | { k: 'who' };
/** `host`: who hosts, as far as the sender knows. `first`: the oldest number that may still come. Those before it were given up. */
interface Packet { from: string; to?: string; host?: string; ack?: number; first?: number; frames?: [n: number, frame: Frame][]; say?: Shout }

interface Peer {
  page: string;
  key: string;
  out: { n: number; frame: Frame; born: number; at: number }[];
  sent: number;
  got: number;
  early: Map<number, Frame>;
  /** What came before I followed them. */
  held: Frame[];
  owes: boolean;
  timer?: ReturnType<typeof setTimeout>;
  heard: number;
  /** When I last heard them as my guest. */
  mine: number;
  met: number;
  who: number;
}

const TICK = 250;
/** Over a relay, what is said within this goes in one note. */
const GATHER = 40;
/** Without an answer it is sent again. */
const AGAIN = 1200;
/** Nobody hosts here: so long after the first relay is there, one's own new room is opened, one's old one opened again, or it is over. */
const FREE = 700, MINE = 1500, NOBODY = 12_000;
/** The host is asked for an answer after so much silence, and is gone when none comes. Over an open line it would come at once. */
const QUIET = 3000, GONE = 3500, GONE_LINE = 2000;
/** A guest without a line who does not answer for this long has left. */
const LEFT = 5000;
/** The next in line gets so long to say that it goes on. */
const TURN = 3000;
const BEACON = 25_000;
/** A page that wakes up first gets all it missed. For so long it cannot tell who is still its guest. */
const DAZED = 3000;
const KEPT = 40 * 60_000;

const keptAt = (code: string) => `party table ${code}`;
const storage = () => { try { return globalThis.sessionStorage; } catch { return undefined; } };

export class PeerDoor implements Door {
  readyState = 0;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;

  private ask: Ask;
  private lines: Lines;
  private post: Post;
  /** This page, which is another one after a reload. */
  private page = luck(8);
  private me = -1;
  private referee: Referee | undefined;
  /** The page that hosts. */
  private host = '';
  private state: RefereeState | undefined;
  private at = new Map<number, string>();
  private reigns: [number, string][] = [];
  /** The epoch in which I began to host, and the last one of the host that vanished before me. */
  private reign = 0;
  private before = 0;
  /** Who has been my guest since: their keys. */
  private had = new Set<string>();
  private peers = new Map<string, Peer>();
  private kept: Table | undefined;

  private timer: ReturnType<typeof setInterval>;
  private wake = Infinity;
  /** Since when a relay listens, or 0. */
  up = 0;
  private sought = -Infinity;
  private entered = 0;
  private beaconed = -Infinity;
  private looked = performance.now();
  /** When this page last woke up. */
  private woke = -Infinity;
  private asked = 0;
  /** When somebody else last heard the host that I do not hear. */
  private vouched = -Infinity;
  private gone = false;
  private turn = { seat: -1, since: 0 };
  private skipped = new Set<number>();
  private sealed: string | undefined;
  private half: string | undefined;
  private opening = false;
  private over = false;

  constructor(ask: Ask, lines: Lines) {
    this.ask = ask;
    this.lines = lines;
    this.post = new Post(ask.relays ?? RELAYS, this.page, ask.token, { up: () => this.reached(), note: (from, text) => this.note(from, text) });
    try {
      const kept = JSON.parse(storage()?.getItem(keptAt(ask.code)) ?? 'null') as Table | null;
      if (kept && Date.now() - kept.now < KEPT && kept.state.seats[kept.state.host]?.token === this.post.pub) this.kept = kept;
      storage()?.removeItem(keptAt(ask.code));
    } catch { /* Then a new one has to do. */ }
    this.timer = setInterval(() => this.tick(), TICK);
    // Without the page's search and hash: the same place for everybody who has the link.
    const { host, pathname } = new URL('.', location.href);
    this.post.start(host + pathname, ask.code).catch((e) => console.error(String(e)));
  }

  // --- As a socket ------------------------------------------------------------------------------------------------------------

  send(text: string): void {
    if (this.readyState !== 1) return;
    // Whether the host still hears me is seen to here, and not by asking a server for a sign of life.
    if (text === 'ping') return this.tell('pong');
    if (!this.referee) return this.give(this.host, { k: 'text', text });
    const { save } = this.referee.state ?? {};
    this.apply(this.referee.message(this.me, text, Date.now()));
    const now = this.referee?.state?.save;
    if (now !== undefined && now !== save) void this.halve(now);
  }
  close(): void {
    if (this.over) return;
    if (this.referee) {
      const { me } = this, alone = !this.others().length;
      if (alone) this.keep(this.table());
      else this.apply(this.referee.left(me, true, Date.now()), true);
    } else if (this.host) this.give(this.host, { k: 'bye' });
    else this.keep(this.kept);
    this.end();
  }
  private end(code?: number): void {
    if (this.over) return;
    for (const p of this.peers.values()) this.flush(p, true);
    this.over = true;
    this.readyState = 3;
    clearInterval(this.timer);
    for (const p of this.peers.values()) clearTimeout(p.timer);
    this.post.close();
    if (code !== undefined) this.onclose?.({ code });
  }
  /** Later, so that Room never hears an answer while it is still asking. */
  private tell(text: string): void { queueMicrotask(() => { if (!this.over) this.onmessage?.({ data: text }); }); }
  private hears(text: string): void {
    const m = JSON.parse(text) as { t?: string; seat: number; token: string };
    if (m.t !== 'hi') return this.tell(text);
    this.me = m.seat;
    this.readyState = 1;
    // The table has only the public half. Room keeps the other one for after a reload.
    this.tell(JSON.stringify({ ...m, token: this.post.secret }));
  }

  // --- Notes and lines --------------------------------------------------------------------------------------------------------

  private table(): Table | undefined {
    const state = this.referee?.state ?? this.state;
    if (!state) return;
    const { save: _, ...open } = state;
    return { state: open, at: [...this.at], reigns: this.reigns, now: Date.now() };
  }
  private seats() { return (this.referee?.state ?? this.state)?.seats ?? []; }
  private seatOf(page: string): number { return [...this.at].find(([, p]) => p === page)?.[0] ?? -1; }
  private lineTo(p: Peer): number {
    const seat = this.seatOf(p.page);
    return seat >= 0 && this.lines.open(seat) ? seat : -1;
  }
  private peer(page: string, key: string): Peer | undefined {
    let p = this.peers.get(page);
    if (!p && this.peers.size > 200) return;
    if (!p) this.peers.set(page, (p = { page, key, out: [], sent: 0, got: 0, early: new Map(), held: [], owes: false, heard: performance.now(), mine: -Infinity, met: -Infinity, who: -Infinity }));
    return p.key === key ? p : undefined;
  }
  /** Whoever sits there, also when we have never spoken. */
  private sitter(seat: number): Peer | undefined {
    const page = this.at.get(seat), key = this.seats()[seat]?.token;
    return page && key && page !== this.page ? this.peer(page, key) : undefined;
  }
  private others(): number[] { return this.seats().flatMap((x, i) => (x.here && i !== this.me ? [i] : [])); }

  private give(page: string | undefined, frame: Frame): void {
    const p = page ? this.peers.get(page) : undefined;
    if (!p) return;
    p.out.push({ n: ++p.sent, frame, born: performance.now(), at: -Infinity });
    if (this.lineTo(p) >= 0) return this.flush(p);
    p.timer ??= setTimeout(() => this.flush(p), GATHER);
  }
  private flush(p: Peer, all = false): void {
    clearTimeout(p.timer);
    p.timer = undefined;
    if (this.over) return;
    const now = performance.now(), due = p.out.filter((o) => (all ? o.at < 0 : now - o.at > AGAIN));
    if (!due.length && !p.owes) return;
    for (const o of due) o.at = now;
    p.owes = false;
    this.pass({ from: this.page, to: p.page, host: this.host, ack: p.got, first: p.out[0]?.n ?? p.sent + 1, ...(due.length && { frames: due.map((o) => [o.n, o.frame]) }) }, p);
  }
  private pass(packet: Packet, p?: Peer): void {
    const seat = p ? this.lineTo(p) : -1;
    if (seat >= 0) this.lines.send(seat, packet);
    else void this.post.send(JSON.stringify(packet), p?.page).catch(() => undefined);
  }
  private shout(say: Shout, p?: Peer): void { this.pass({ from: this.page, ...(p && { to: p.page }), say }, p); }

  private note(from: string, text: string): void {
    let m: Packet;
    try { m = JSON.parse(text) as Packet; } catch { return; }
    this.packet(m, from);
  }
  /** What a player sent over our line. */
  hear(seat: number, m: Packet): void {
    // Lines are made through the host, so whoever is at the other end sits there. A newcomer has no table yet, but knows the host.
    const key = this.seats()[seat]?.token ?? this.peers.get(this.host)?.key;
    if (key) this.packet(m, key);
  }
  private packet(m: Packet, key: string): void {
    if (this.over || typeof m?.from !== 'string' || m.from.length !== 16 || m.from === this.page || (m.to !== undefined && m.to !== this.page)) return;
    this.awake();
    const p = this.peer(m.from, key);
    if (!p) return;
    p.heard = performance.now();
    if (p.page === this.host) this.gone = false;
    if (m.host === this.page) {
      p.mine = p.heard;
      if (this.referee) this.had.add(p.key);
    }
    if (Number.isInteger(m.ack)) p.out = p.out.filter((o) => o.n > m.ack!);
    try {
      if (m.say) this.heard(p, m.say, m.to !== undefined);
      if (Number.isInteger(m.first) && m.first! > p.got + 1) p.got = m.first! - 1;
      if (this.referee && this.seatOf(p.page) < 0) this.stray(p, m);
      if (!Array.isArray(m.frames)) return;
      for (const [n, frame] of m.frames) if (Number.isInteger(n) && n > p.got && n < p.got + 500) p.early.set(n, frame);
      p.owes = true;
      for (let next; (next = p.early.get(p.got + 1));) {
        p.early.delete(++p.got);
        this.frame(p, next);
      }
    } catch (e) {
      // From a changed page, or a very different version.
      console.warn('A note in this room makes no sense.', e);
    }
    if (p.owes && !this.over) p.timer ??= setTimeout(() => this.flush(p), GATHER);
  }

  /** Somebody whom I gave up is back, after their page stood still, and does not know that they are out. */
  private stray(p: Peer, { frames, host }: Packet): void {
    const now = performance.now();
    if (host !== this.page || now - p.who < 2000 || frames?.some(([, f]) => f.k === 'enter' || f.k === 'bye' || f.k === 'claim') || !this.seats().some((s) => s.token === p.key)) return;
    p.who = now;
    this.shout({ k: 'who' }, p);
  }

  // --- Whoever comes and goes ----------------------------------------------------------------------------------------------------

  private reached(): void {
    this.up ||= performance.now();
    if (!this.host && performance.now() - this.sought > 150) this.seek();
  }
  private seek(): void {
    this.sought = performance.now();
    this.shout({ k: 'seek' });
  }
  private beacon(p?: Peer): void {
    if (!this.referee?.state || performance.now() - this.woke < DAZED) return;
    if (!p) this.beaconed = performance.now();
    this.shout({ k: 'host', epoch: this.referee.state.epoch, reign: this.reign, alone: this.alone(p) }, p);
  }
  /** Is there no guest that I hear, but them? */
  private alone(but?: Peer): boolean { return !this.others().some((seat) => this.at.get(seat) !== but?.page && this.hearsGuest(seat)); }
  private hearsGuest(seat: number): boolean {
    return (this.lines.open(seat) && this.lines.quiet(seat) < 2500) || performance.now() - (this.sitter(seat)?.mine ?? -Infinity) < 2500;
  }

  private open(): void {
    const { kept } = this, now = Date.now();
    this.kept = undefined;
    if (kept) this.at = new Map();
    this.referee = new Referee(kept && { ...rebase(kept), empty: now }, { keys: true });
    this.reigns = kept?.reigns ?? [];
    this.host = this.page;
    const got = this.referee.enter(this.post.pub, true, now, this.ask.most);
    if (got.no) return this.end(CLOSE[got.no]);
    this.reign = this.before = this.referee.state!.epoch;
    this.reigns.push([this.reign, this.post.pub]);
    this.apply(got, false, got.ok, this.page);
    this.beacon();
  }
  private enter(p: Peer): void {
    this.host = p.page;
    this.entered = performance.now();
    this.gone = false;
    this.give(p.page, { k: 'enter' });
  }

  /** `leaving`: I go myself. */
  private apply(fx: Effects, leaving = false, seat = -1, page = ''): void {
    const { referee } = this;
    if (!referee) return;
    for (const c of fx.close) {
      const old = this.at.get(c.seat);
      this.at.delete(c.seat);
      if (old === this.page) return this.end(c.code);
      this.give(old, { k: 'close', code: c.code });
    }
    if (seat >= 0) this.at.set(seat, page);
    const { state } = referee;
    if (!state) return this.end(CLOSE.old);
    this.wake = fx.wake ?? Infinity;
    if (this.me >= 0 && state.host !== this.me) return this.handOver(state.host, leaving);
    for (const m of fx.send) if (this.at.get(m.to) === this.page) this.hears(m.text); else this.give(this.at.get(m.to), { k: 'text', text: m.text });
    if (!fx.save) return;
    const table = this.table()!;
    for (const seat of this.others()) this.give(this.at.get(seat), { k: 'table', table });
  }
  /** The referee has named somebody else, so it goes to them, and what it had to say they say. */
  private handOver(seat: number, leaving: boolean): void {
    const next = this.sitter(seat), { save } = this.referee!.state!;
    this.reigns = this.reigns.filter(([, key]) => key !== this.post.pub);
    if (leaving) this.at.delete(this.me);
    const table = this.table()!;
    this.state = table.state;
    this.referee = undefined;
    this.wake = Infinity;
    if (!next) return;
    this.host = next.page;
    this.entered = next.heard = performance.now();
    // Its secrets are for nobody else, and too big for a relay.
    this.give(next.page, { k: 'lead', table, ...(save !== undefined && this.lineTo(next) >= 0 && { save }) });
    for (const other of this.others()) if (other !== seat) this.give(this.at.get(other), { k: 'follow', page: next.page, seat });
  }
  /** I go on with the game. */
  private lead(table: Table, save?: string): void {
    this.settled();
    this.before = this.state?.epoch ?? 0;
    this.had.clear();
    this.referee = new Referee({ ...rebase(table), ...(save !== undefined && { save }) }, { keys: true });
    this.at = new Map(table.at);
    this.at.set(this.me, this.page);
    this.host = this.page;
    this.reign = table.state.epoch;
    this.reigns = [...table.reigns, [this.reign, this.post.pub] as [number, string]].slice(-8);
    const mine = this.table()!;
    for (const seat of this.others()) {
      const p = this.sitter(seat);
      if (p) p.heard = p.mine = performance.now();
      this.give(p?.page, { k: 'claim', table: mine });
    }
    this.apply(this.referee.lead(Date.now()));
    this.beacon();
  }
  private settled(): void {
    this.gone = this.opening = false;
    this.skipped.clear();
    this.turn = { seat: -1, since: 0 };
    this.sealed = this.half = undefined;
  }
  private follow(p: Peer): void {
    this.settled();
    this.referee = undefined;
    this.wake = Infinity;
    this.host = p.page;
    this.entered = p.heard = performance.now();
    for (const frame of p.held.splice(0)) this.frame(p, frame);
  }
  /** Lets go of my own game: another host goes on. */
  private yield(p: Peer): void {
    const seat = this.seats().findIndex((s) => s.token === p.key);
    for (const other of this.others()) if (other !== seat) this.give(this.at.get(other), { k: 'follow', page: p.page, seat, enter: true });
    this.state = this.table()!.state;
    this.at.set(seat, p.page);
    this.follow(p);
    this.enter(p);
  }

  /** Another page says that it hosts this room too. Both sides must come to the same answer. */
  private meet(p: Peer, epoch: number, reign: number, alone: boolean): void {
    const { state } = this.referee ?? {};
    const seat = this.seats().findIndex((s) => s.token === p.key), now = performance.now();
    // Not at my table: another room, which has the same code by chance or by malice.
    if (!state || seat < 0 || seat === this.me || !Number.isInteger(reign) || now - this.woke < DAZED) return;
    // I hear them as my guest, so this is a trick.
    if (this.at.get(seat) === p.page && this.lineTo(p) >= 0 && this.lines.quiet(seat) < 2500) return;
    const mine = this.alone(p);
    // Whoever has people goes first, then whoever began first. That one either hosted before me and never handed over, or went on at the
    // same time as I did. A guest of mine can have done neither, whatever they say.
    const elder = reign === this.reign ? seat < this.me : reign < this.reign;
    const honest = this.reigns.some(([e, key]) => e === reign && key === p.key) || (reign > this.before && !this.had.has(p.key));
    if (mine !== alone ? mine : elder && honest) return this.yield(p);
    if (now - p.met < 2000) return;
    p.met = now;
    // Rooms tell one host from another by this number.
    if (epoch === state.epoch) this.apply(this.referee!.lead(Date.now(), true));
    this.beacon(p);
  }

  // --- What the others say --------------------------------------------------------------------------------------------------------

  private frame(p: Peer, f: Frame): void {
    if (f.k === 'ping') return;
    if (this.referee) {
      const seat = this.seatOf(p.page);
      if (f.k === 'enter') {
        // My own key, but I am still here.
        if (p.key === this.post.pub) return;
        const got = this.referee.enter(p.key, false, Date.now());
        if (got.no) {
          this.give(p.page, { k: 'text', text: JSON.stringify({ t: 'no', why: got.no }) });
          this.give(p.page, { k: 'close', code: CLOSE[got.no] });
        }
        // The same page once more: its seat's old page is itself.
        if (seat >= 0) got.close = got.close.filter((c) => c.seat !== seat);
        this.apply(got, false, got.ok, p.page);
      } else if (f.k === 'claim') this.beacon(p);
      else if (seat < 0) return;
      else if (f.k === 'text') this.apply(this.referee.message(seat, f.text, Date.now()));
      else if (f.k === 'bye') {
        this.at.delete(seat);
        this.apply(this.referee.left(seat, true, Date.now()));
      }
      return;
    }
    // We let go for each other at the same moment. The lower seat takes it up again.
    if (f.k === 'enter' && p.page === this.host && this.state && this.me < this.seats().findIndex((s) => s.token === p.key)) {
      const table = this.table()!;
      return this.lead({ ...table, state: { ...table.state, host: this.me, epoch: table.state.epoch + 1 } });
    }
    if (p.page !== this.host) {
      if (f.k === 'enter' || f.k === 'bye' || p.held.length > 50) return;
      const seat = this.seats().findIndex((s) => s.token === p.key);
      if (f.k !== 'claim') return void (p.held.length && p.held.push(f));
      if (seat < 0) return;
      p.held = [f];
      // I have lost the host as well, or shall soon. If not, they are the one who is cut off.
      if (this.gone) return this.follow(p);
      this.doubt();
      if (this.lines.open(this.state?.host ?? -1) && this.lines.quiet(this.state!.host) < 1000) this.shout({ k: 'heard', page: this.host }, p);
      return;
    }
    switch (f.k) {
      case 'text': this.hears(f.text); break;
      case 'close': this.end(f.code); break;
      case 'claim':
      case 'table': this.learn(f.table); break;
      case 'lead':
        this.learn(f.table);
        if (this.me >= 0) this.lead(f.table, typeof f.save === 'string' ? f.save : undefined);
        break;
      case 'follow': {
        const next = this.peer(f.page, this.seats()[f.seat]?.token ?? '');
        if (!next || f.page === this.page) break;
        this.at.set(f.seat, f.page);
        this.follow(next);
        if (f.enter) this.enter(next);
        break;
      }
      case 'half': if (f.sealed) [this.sealed, this.half] = [f.sealed, undefined]; else [this.sealed, this.half] = [undefined, f.key]; break;
    }
  }
  private learn(table: Table): void {
    if (!Array.isArray(table?.at) || !Array.isArray(table.reigns) || !Array.isArray(table.state?.seats)) throw new Error('no table');
    this.state = rebase(table);
    this.at = new Map(table.at);
    this.reigns = table.reigns;
  }

  /** `mine`: it was for me alone. */
  private heard(p: Peer, m: Shout, mine: boolean): void {
    switch (m.k) {
      case 'seek': if (this.referee) this.beacon(p); break;
      case 'host':
        if (this.referee) this.meet(p, m.epoch, m.reign, m.alone === true);
        else if (this.host) break;
        // Some relays keep notes for a while, also those of a host that is long gone. Only an answer to me is surely new.
        else if (!mine) { if (this.up && performance.now() - this.sought > 150) this.seek(); }
        else if (this.ask.fresh) this.end(CLOSE.taken);
        else this.enter(p);
        break;
      case 'who': if (p.page === this.host) this.enter(p); break;
      case 'hear': if (m.page === this.host && !this.referee && this.idle() < 1500) this.shout({ k: 'heard', page: m.page }, p); break;
      case 'heard':
        if (m.page === this.host) this.vouched = performance.now();
        // I went on though the old host is there. Now it hears of me, and one of us yields.
        else if (this.referee && this.peers.has(m.page)) this.beacon(this.peers.get(m.page));
        break;
      // Only somebody who has lost the host too gives its secrets away.
      case 'half?': if (this.half && this.idle() > 1500) this.shout({ k: 'half', key: this.half }, p); break;
      case 'half': if (this.opening) void this.take(m.key); break;
    }
  }

  // --- When the host is gone -------------------------------------------------------------------------------------------------------

  /** Milliseconds without a sign of the host. */
  private idle(): number {
    const p = this.peers.get(this.host), seat = this.state?.host ?? -1;
    return Math.min(performance.now() - (p?.heard ?? 0), this.lines.open(seat) ? this.lines.quiet(seat) : Infinity);
  }
  private doubt(): void {
    const p = this.peers.get(this.host);
    if (p && !p.out.length) this.give(p.page, { k: 'ping' });
  }
  private lost(): void {
    // Without any connection it is I who am gone.
    if (!this.state || this.me < 0 || (!this.post.open && !this.others().some((seat) => this.lines.open(seat)))) return;
    this.gone = true;
    const now = performance.now();
    const claims = [...this.peers.values()].filter((p) => p.held[0]?.k === 'claim').sort((a, b) => this.seatOf(a.page) - this.seatOf(b.page));
    if (claims.length) return this.follow(claims[0]);
    const { state, at, reigns } = this.table()!;
    const after = new Referee(structuredClone(state), { keys: true });
    const dead = (seat: number) => seat !== this.me && (this.skipped.has(seat) || !this.lines.open(seat));
    do {
      const { host } = after.state!;
      after.left(host, true, Date.now());
      if (after.state!.host === host) break;
    } while (dead(after.state!.host));
    const { host } = after.state!;
    if (host === this.me) {
      if (this.opening) return;
      this.opening = true;
      this.plan = { state: after.state!, at: at.filter(([seat]) => after.state!.seats[seat]?.here), reigns, now: Date.now() };
      if (!this.sealed) return this.lead(this.plan);
      // Somebody else has the key to the host's secrets.
      for (const seat of this.others()) if (this.lines.open(seat)) this.shout({ k: 'half?' }, this.sitter(seat));
      setTimeout(() => { if (this.opening && this.gone && this.plan) this.lead(this.plan); }, 700);
    } else if (this.turn.seat !== host) this.turn = { seat: host, since: now };
    else if (now - this.turn.since > TURN) this.skipped.add(host);
  }
  private plan: Table | undefined;

  /** For whoever goes on if I vanish. One gets my save sealed and the others the key, so nobody can look into it while I am here. */
  private async halve(save: string): Promise<void> {
    const heir = this.referee?.next() ?? -1, rest = this.others().filter((seat) => seat !== heir && this.lines.open(seat));
    if (heir < 0 || !this.lines.open(heir) || !rest.length || !globalThis.crypto?.subtle) return;
    const { sealed, key } = await seal(save);
    if (!this.referee || this.over || !this.lines.open(heir)) return;
    this.give(this.at.get(heir), { k: 'half', sealed });
    for (const seat of rest) if (this.lines.open(seat)) this.give(this.at.get(seat), { k: 'half', key });
  }
  private async take(key: string): Promise<void> {
    const save = this.sealed && await unseal(this.sealed, key).catch(() => undefined);
    if (save && this.opening && this.gone && this.plan) this.lead(this.plan, save);
  }

  // --- Four times a second ----------------------------------------------------------------------------------------------------------

  private awake(): void {
    const now = performance.now(), still = now - this.looked;
    this.looked = now;
    if (still < 2500) return;
    // This page stood still, so nobody else is to blame for the silence. And they may have replaced me.
    for (const p of this.peers.values()) { p.heard += still; p.mine += still; for (const o of p.out) o.born += still; }
    this.woke = now;
    this.beaconed = now - BEACON + DAZED;
  }
  private tick(): void {
    this.awake();
    const now = performance.now();
    if (this.referee) {
      if (Date.now() >= this.wake) this.apply(this.referee.wake(Date.now()));
      this.watchGuests(now);
      if (now - this.beaconed > BEACON) this.beacon();
    } else if (this.host) this.watchHost(now);
    else if (this.up) {
      const waited = now - this.up;
      if (this.kept ? waited > MINE : this.ask.fresh && waited > FREE) return this.open();
      if (waited > NOBODY) return this.end(CLOSE.none);
      if (now - this.sought > 1000) this.seek();
    }
    for (const p of this.peers.values()) if (p.out.length) this.flush(p);
  }
  private watchGuests(now: number): void {
    for (const seat of this.others()) {
      const p = this.sitter(seat);
      if (p && this.lineTo(p) < 0 && !p.out.length && now - p.heard > 2500) this.give(p.page, { k: 'ping' });
      // They answer, but play with another host.
      if (p && now - (p.out[0]?.born ?? now) < LEFT && p.heard - p.mine < LEFT) continue;
      this.at.delete(seat);
      if (p) p.out = [];
      this.apply(this.referee!.left(seat, false, Date.now()));
      if (!this.referee) return;
    }
    // Nobody waits for the answers of those who left.
    for (const p of this.peers.values()) if (p.out.length && this.seatOf(p.page) < 0 && now - p.out[0].born > LEFT) p.out = [];
  }
  private watchHost(now: number): void {
    const p = this.peers.get(this.host);
    if (!p) return;
    if (this.me < 0) {
      if (now - this.entered < LEFT) return;
      // It said it was there and does not let me in: look again.
      p.out = [];
      this.host = '';
      return;
    }
    if (this.idle() > QUIET) this.doubt();
    const waited = p.out.length ? now - p.out[0].born : 0;
    if (waited > 1000 && now - this.asked > 1000) {
      this.asked = now;
      for (const seat of this.others()) if (this.at.get(seat) !== this.host && this.lines.open(seat)) this.shout({ k: 'hear', page: this.host }, this.sitter(seat));
    }
    if (waited > (this.lineTo(p) >= 0 ? GONE_LINE : GONE) && now - this.vouched > 3000) this.lost();
  }

  /** I am alone here, so after a reload nobody else can tell me how things stood. */
  private keep(table: Table | undefined): void {
    if (!table) return;
    try { storage()?.setItem(keptAt(this.ask.code), JSON.stringify({ ...table, at: [] })); } catch { /* Then a reload begins anew. */ }
  }
}

/** Every computer's clock is a little different. */
function rebase({ state, now }: Table): RefereeState {
  const by = Date.now() - now, moved = structuredClone(state);
  const shift = (t: number | undefined) => (t === undefined ? undefined : t + by);
  Object.assign(moved, { born: moved.born + by, hostGone: shift(moved.hostGone), empty: shift(moved.empty), savedAt: shift(moved.savedAt) });
  if (moved.asked) moved.asked.at += by;
  for (const s of moved.seats) s.at += by;
  return moved;
}
