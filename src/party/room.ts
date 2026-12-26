/**
 * Friends in one game. The referee (referee.ts) gives everybody a seat and names the host. Then the browsers talk directly: everybody
 * has a line to everybody, for voices and so that the next host can go on at once, but the game itself goes only between guests and host.
 */
import { CLOSE } from './close.ts';
import { askIceAt, iceConfig } from './ice.ts';
import { Link } from './link.ts';
import { cleanCode, cleanName, isCode, newCode } from './names.ts';
import type { Door, Lines, PeerDoor } from './peer.ts';
import { copyBody } from './playback.ts';
import type { FromReferee, SignalData, ToReferee } from './referee.ts';
import { freeSeat, keepSeat, keepWorld, keptWorld, mySeat } from './seat.ts';
import { GuestSession, HostSession, type Message } from './session.ts';
import type { Rules, Session, World } from './types.ts';
export { cleanCode, cleanName, newCode } from './names.ts';

/** Why a room closed, for a game that wants to do something about it. The text next to it is for people. */
export type Closed = 'left' | 'none' | 'full' | 'version' | 'twin' | 'old' | 'offline' | 'line' | 'lost';
const WHY: Record<Closed, string> = {
  left: '',
  none: 'Nobody is in there. Check the code.',
  full: 'The room is full.',
  version: 'You and the host have different versions of the game. Reload the page, both of you.',
  twin: 'The game goes on in another tab.',
  old: 'This room was open for twelve hours and has closed. Start a new one.',
  offline: 'No connection to the server.',
  line: 'Your network lets no direct connection through. Try another one.',
  lost: 'Lost the others.',
};

export interface RoomEvents<W extends World, A, E> {
  /** Play with this session from now on. Called again when somebody else has taken over as the host, or you have. */
  start(session: Session<W, A, E>): void;
  closed(why: string, kind: Closed): void;
  /** The voice of player `id`. There from the start, and silent until they speak. */
  stream?(id: number, stream: MediaStream): void;
  /** No line to player `id` any more. */
  gone?(id: number): void;
}
export interface RoomOptions {
  /**
   * Is there a server that brings players together: the Worker, or Vite in dev? Default true. With false the game needs none and runs
   * from plain files anywhere. Browsers find each other over public relays, and the host's browser does the rest. All else is the same.
   */
  server?: boolean;
  /** Where that server is. Default `/party` on the page's own one. */
  at?: string;
  /** An address that answers with TURN servers, for players whose networks let no direct line through. Default `/party/ice`, and none with `server: false`. */
  ice?: string;
  /** With `server: false`: other relays than the package's own (Nostr, `wss://…`). Name them in the Vite plugin too. */
  relays?: string[];
  /** Only pages with the same one play together. Change it with the rules: old pages stay open for days after a release. */
  version?: string;
  /** For create(): a code of your own, five letters without I and O. */
  code?: string;
  /** Milliseconds to try to reach the server before it closes as 'offline'. Default 30,000. Give less to a game that then goes on with solo(). */
  patience?: number;
}
type Me = { name: string; look: number };

/** What the rooms themselves say to each other on the sure channel. All else there is the session's. */
type Word =
  | { r: 'hello'; me: Me; v: string; epoch: number }
  | { r: 'no'; why: 'full' | 'version' }
  /** Whom each player in the world belongs to, so that the next host gives nobody the things of somebody else. */
  | { r: 'owners'; list: [seat: number, owner: number][] }
  /** For somebody who cannot hear the referee just now. */
  | { r: 'lead'; epoch: number; host: number }
  /** Without a server: what would go through it. */
  | { r: 'peer'; m: Parameters<PeerDoor['hear']>[1] };

/** Silence from the host for so long is odd: it speaks twenty times a second. */
const SILENT = 4000;
/** Then the referee is asked, and again after this. */
const ASK = 8200;
/** After so long without a host there is no use in waiting. Phones and far friends get the time they need. */
const PATIENCE = 30_000;
/** The place of somebody whose line broke is kept in the game for this long. */
const AWAY = 8000;
const SAVE_EVERY = 10_500, SAVE_MOST = 100 * 1024;

export class Room<W extends World = World, A = unknown, E = unknown> {
  /** Known at once, but until `start` a created room may still have to change it because somebody has it already. */
  code: string;
  session: Session<W, A, E> | undefined;
  /** My seat, which is my player's id. -1 until the referee has given me one. */
  me = -1;
  /** The seat of whoever hosts, for a list of players. Read it, never write to it. -1 until the referee has said. */
  host = -1;

  private rules: Rules<W, A, E>;
  private who: Me;
  private on: RoomEvents<W, A, E>;
  private base: string;
  private server: boolean;
  private relays: string[] | undefined;
  private ice: string | undefined;
  private version: string;
  private fresh: boolean;
  private making: boolean;
  private patience: number;

  private socket: Door | undefined;
  private token: string | undefined;
  private failures = 0;
  private reopen: ReturnType<typeof setTimeout> | undefined;
  private refused = '';
  /** The referee has forgotten this room. The game goes on without it for as long as the lines hold. */
  private adrift = false;
  private pinged = 0;
  private ponged = 0;

  private epoch = 0;
  private here = new Map<number, number>();
  private save: string | undefined;
  private stay = false;

  private links = new Map<number, Link>();
  private tries = new Map<number, { n: number; timer?: ReturnType<typeof setTimeout> }>();
  private hearing = Promise.resolve();
  /** The session with a new host, until it has the whole world. */
  private next: GuestSession<W, A, E> | undefined;
  private hellos = new Map<number, Word & { r: 'hello' }>();
  private owners = new Map<number, number>();
  /** Players whose line is gone, and until when they count as here. */
  private away = new Map<number, number>();

  private began = performance.now();
  private heard = 0;
  private asked = 0;
  /** When each player was last heard. Only without a server: there it is the only sign of life. */
  private spoke = new Map<number, number>();
  private looked = performance.now();
  private saved = 0;
  private ticked = { count: 0, at: 0 };
  private timer: ReturnType<typeof setInterval>;
  private mic: MediaStreamTrack | null = null;
  private deaf = new Set<number>();
  private shut = false;

  /** Opens a new room and hosts it. */
  static create<W extends World, A, E>(rules: Rules<W, A, E>, me: Me, on: RoomEvents<W, A, E>, options: RoomOptions = {}): Room<W, A, E> {
    return new Room(true, options.code ?? newCode(), rules, me, on, options);
  }
  /** Goes into a room. After a reload of the page, call it with the same code: the seat, and alone also the game, are still there. */
  static join<W extends World, A, E>(code: string, rules: Rules<W, A, E>, me: Me, on: RoomEvents<W, A, E>, options: RoomOptions = {}): Room<W, A, E> {
    return new Room(false, cleanCode(code), rules, me, on, options);
  }
  private constructor(making: boolean, code: string, rules: Rules<W, A, E>, me: Me, on: RoomEvents<W, A, E>, options: RoomOptions) {
    this.code = code;
    this.rules = rules;
    this.who = { name: cleanName(me.name), look: Number.isSafeInteger(me.look) ? Math.abs(me.look) : 0 };
    this.on = on;
    this.making = this.fresh = making;
    this.base = options.at ?? '/party';
    this.server = options.server ?? true;
    this.relays = options.relays;
    this.ice = options.ice ?? (this.server ? `${this.base}/ice` : undefined);
    this.version = options.version ?? '';
    this.patience = options.patience ?? PATIENCE;
    this.timer = setInterval(() => this.watch(), 500);
    if (!isCode(code)) {
      if (making) throw new Error(`Room.create: '${code}' is no code. It takes five letters without I and O; leave it out to get one.`);
      queueMicrotask(() => this.end('none'));
      return;
    }
    addEventListener('pagehide', this.hide);
    addEventListener('pageshow', this.show);
    void askIceAt(this.ice);
    void this.connect();
  }

  get hosting(): boolean { return this.host >= 0 && this.host === this.me; }
  /** Players there is a line to. */
  get peers(): number[] { return [...this.links].filter(([, l]) => l.open).map(([id]) => id); }
  /** Milliseconds to a player and back, for showing. */
  async ping(id: number): Promise<number | undefined> { return this.links.get(id)?.ping(); }

  /** Everybody hears this microphone. Without one, nobody hears anything. */
  speak(mic: MediaStream | undefined): void {
    this.mic = mic?.getAudioTracks()[0] ?? null;
    for (const [id, link] of this.links) link.speak(this.deaf.has(id) ? null : this.mic);
  }
  /** Whether one player gets my voice at all. Whoever is too far away to hear it need not get it. */
  speakTo(id: number, on: boolean): void {
    if (on !== this.deaf.has(id)) return;
    if (on) this.deaf.delete(id);
    else this.deaf.add(id);
    this.links.get(id)?.speak(on ? this.mic : null);
  }

  /** Leaves. The others go on, and the seat is still there for a while. */
  close(): void { this.end('left'); }
  private end(kind: Closed): void {
    if (this.shut) return;
    this.part();
    this.shut = true;
    clearInterval(this.timer);
    clearTimeout(this.reopen);
    removeEventListener('pagehide', this.hide);
    removeEventListener('pageshow', this.show);
    if (this.token) freeSeat(this.token);
    this.on.closed(WHY[kind], kind);
  }

  // --- The referee -----------------------------------------------------------------------------------------------------------

  private async connect(): Promise<void> {
    clearTimeout(this.reopen);
    if (!this.token && !this.making) this.token = await mySeat(this.code);
    if (this.shut || this.socket) return;
    let socket: Door;
    try { socket = this.server ? this.dial() : await this.meet(); } catch { return this.lost(1006); }
    if (this.shut || this.socket) return socket.close();
    this.socket = socket;
    this.refused = '';
    this.pinged = this.ponged = performance.now();
    socket.onmessage = ({ data }) => {
      if (this.socket !== socket) return;
      this.ponged = performance.now();
      if (data === 'pong') return;
      let m: FromReferee;
      try { m = JSON.parse(data as string); } catch { return; }
      this.told(m);
    };
    socket.onclose = ({ code }) => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      this.lost(code);
    };
  }
  /** Without a server. Only here, so that no other game loads it. */
  private async meet(): Promise<Door> {
    const { PeerDoor } = await import('./peer.ts');
    const lines: Lines = {
      send: (seat, m) => this.word(seat, { r: 'peer', m } as Word),
      open: (seat) => !!this.links.get(seat)?.open,
      quiet: (seat) => performance.now() - (this.spoke.get(seat) ?? -Infinity),
    };
    return new PeerDoor({ code: this.code, fresh: this.fresh, token: this.token, most: this.rules.most, relays: this.relays }, lines);
  }
  private dial(): Door {
    const url = new URL(`${this.base}/ws`, location.href);
    url.protocol = url.protocol.replace('http', 'ws');
    url.searchParams.set('room', this.code);
    if (this.fresh) {
      url.searchParams.set('new', '1');
      if (this.rules.most) url.searchParams.set('most', String(this.rules.most));
    }
    if (this.token) url.searchParams.set('token', this.token);
    return new WebSocket(url);
  }
  private say(m: ToReferee): boolean {
    if (this.socket?.readyState !== 1) return false;
    this.socket.send(JSON.stringify(m));
    return true;
  }

  private lost(code: number): void {
    if (this.shut) return;
    const why = this.refused || Object.entries(CLOSE).find(([, c]) => c === code)?.[0];
    let wait = Math.min(8000, 400 * 2 ** this.failures++) * (0.8 + Math.random() * 0.4);
    if (why === 'none') {
      // The game does not need the referee while the lines hold. Only nobody new can come in.
      if (this.session) return void (this.adrift = true);
      // I was alone in there, so what I kept is all there is of it.
      if (this.fresh || !keptWorld(this.code)) return this.end('none');
      this.fresh = true;
      this.token = undefined;
      wait = 0;
    } else if (why === 'taken') {
      if (!this.making || this.failures > 6) return this.end('none');
      this.code = newCode();
      wait = 0;
    } else if (why === 'empty') {
      // Whoever made it may be loading the page again, or be in another app to send the link.
      if (performance.now() - this.began > PATIENCE) return this.end('none');
      wait = 1000;
    } else if (why === 'full' || why === 'twin' || why === 'old') return this.end(why);
    else if (why) return this.end('lost');
    this.reopen = setTimeout(() => void this.connect(), wait);
  }

  private told(m: FromReferee): void {
    switch (m.t) {
      case 'hi': {
        // Another seat than I play on: the room is another one by now.
        if (this.me >= 0 && this.me !== m.seat) return this.end('lost');
        this.me = m.seat;
        this.token = m.token;
        this.failures = 0;
        this.fresh = this.making = false;
        keepSeat(this.code, m.token);
        this.learn(m);
        // Whoever comes makes the lines. Those who are here wait for them.
        for (const id of this.here.keys()) if (id !== this.me && !this.links.has(id)) void this.offer(id);
        break;
      }
      case 'seats': this.learn(m); break;
      case 'signal': {
        const { from, line, data } = m;
        // One after the other: the first word of a line may have to wait for the relay's address.
        this.hearing = this.hearing.then(() => this.hear(from, line, data));
        break;
      }
      // A page that answers but has stopped playing is no host. One that has not begun yet is still loading.
      case 'alive': {
        this.look();
        if (!this.ticked.count || performance.now() - this.ticked.at < 5000) this.say({ t: 'here' });
        break;
      }
      case 'stay':
        this.stay = true;
        this.settle();
        break;
      case 'anew':
        this.heard = performance.now();
        this.down(m.with, true);
        break;
      case 'no': this.refused = m.why; break;
    }
  }

  private learn({ host, epoch, here, save }: { host: number; epoch: number; here: [number, number][]; save?: string }): void {
    const old = this.here;
    this.here = new Map(here);
    if (save !== undefined) this.save = save;
    if (epoch !== this.epoch) {
      this.heard = performance.now();
      this.asked = 0;
      this.stay = false;
    }
    [this.host, this.epoch] = [host, epoch];
    for (const [id, owner] of old) {
      // Somebody else sits there now, or nobody and the line is dead too. A line that lives says more than a socket that dropped.
      if ((this.here.has(id) && this.here.get(id) !== owner) || (!this.here.has(id) && !this.links.get(id)?.open)) this.down(id, true);
    }
    this.settle();
  }

  // --- Who hosts ----------------------------------------------------------------------------------------------------------------

  private get running(): HostSession<W, A, E> | undefined {
    return this.session instanceof HostSession && this.session.epoch === this.epoch && this.hosting ? this.session : undefined;
  }
  /** Brings my part in line with what the referee said. */
  private settle(): void {
    if (this.shut || this.me < 0) return;
    if (this.host !== this.me) {
      if (this.next?.epoch === this.epoch || (this.session instanceof GuestSession && this.session.epoch === this.epoch)) return;
      const { host, epoch } = this;
      this.next = new GuestSession<W, A, E>(this.rules, this.me, (m) => { if (this.epoch === epoch) this.links.get(host)?.send(m); }, { epoch, from: this.session });
      this.hellos.clear();
      this.away.clear();
      return this.hello();
    }
    if (this.running) return;
    this.next = undefined;
    const others = this.here.size > 1;
    const { session } = this;
    // My page was opened anew, or others have played on without me: rather somebody who has the game as it is.
    if (others && !this.stay && this.save === undefined && !(session instanceof GuestSession) && this.say({ t: 'pass' })) return;
    const seen = session instanceof GuestSession ? session.handover() : session?.world;
    const kept = seen ? undefined : keptWorld(this.code);
    let world = seen ?? (kept?.world as W | undefined);
    for (const [seat, owner] of kept?.owners ?? []) if (!this.owners.has(seat)) this.owners.set(seat, owner);
    if (this.save !== undefined) {
      try { world = merge(JSON.parse(this.save) as W, seen); } catch { /* Then what I saw myself has to do. */ }
      this.save = undefined;
    }
    this.lead(world, kept?.me);
  }

  private lead(world: W | undefined, was = this.me): void {
    const mine = this.here.get(this.me) ?? 1;
    const back = was === this.me && this.owners.has(this.me) && this.owners.get(this.me) === mine && !!world?.players.some((p) => p.id === this.me);
    const { epoch } = this;
    const game = new HostSession<W, A, E>(this.rules, this.me, { ...this.who, back }, { world, epoch, send: (id, m) => { if (this.epoch === epoch) this.links.get(id)?.send(m); } });
    this.owners.set(this.me, mine);
    this.session = game;
    this.away.clear();
    this.ticked = { count: 0, at: performance.now() };
    keepWorld(this.code, undefined);
    for (const p of [...game.world.players]) {
      if (!p.here || p.id === this.me) continue;
      if (this.here.has(p.id) || this.links.get(p.id)?.open) this.away.set(p.id, performance.now() + AWAY);
      else game.drop(p.id);
    }
    for (const id of this.peers) this.word(id, { r: 'lead', epoch, host: this.me });
    this.on.start(game);
    for (const [id, hello] of this.hellos) this.admit(id, hello);
    this.hellos.clear();
  }

  private hello(): void {
    if (this.host !== this.me) this.word(this.host, { r: 'hello', me: this.who, v: this.version, epoch: this.epoch });
  }
  private admit(id: number, m: Word & { r: 'hello' }): void {
    const game = this.running;
    if (!game || m.epoch !== this.epoch) return void (m.epoch >= this.epoch && this.hellos.set(id, m));
    if (m.v !== this.version) return this.word(id, { r: 'no', why: 'version' });
    const there = game.world.players.find((p) => p.id === id);
    if (!there?.here && game.world.players.filter((p) => p.here).length >= (this.rules.most ?? 8)) return this.word(id, { r: 'no', why: 'full' });
    const owner = this.here.get(id) ?? this.owners.get(id) ?? 1;
    const back = !!there && this.owners.get(id) === owner;
    this.owners.set(id, owner);
    this.away.delete(id);
    game.add(id, { name: cleanName(m.me?.name), look: Number.isSafeInteger(m.me?.look) ? Math.abs(m.me.look) : 0, back });
    for (const peer of this.peers) this.word(peer, { r: 'owners', list: [...this.owners] });
  }

  // --- The lines ------------------------------------------------------------------------------------------------------------------

  private word(id: number, m: Word): void { this.links.get(id)?.send(JSON.stringify(m)); }

  private async offer(id: number): Promise<void> {
    const config = await iceConfig(this.ice);
    if (this.shut || this.links.has(id) || !this.here.has(id) || this.socket?.readyState !== 1) return;
    this.wire(id, Math.random().toString(36).slice(2, 12) || 'a', true, config);
  }
  private async hear(from: number, line: string, data: SignalData): Promise<void> {
    if (!('sdp' in data) || data.sdp.type !== 'offer') {
      const link = this.links.get(from);
      if (link?.name === line) void link.hear(data);
      return;
    }
    const config = await iceConfig(this.ice);
    const now = this.links.get(from);
    // Both offered at once: the one of the higher seat counts.
    if (this.shut || (now?.mine && !now.open && this.me > from)) return;
    this.down(from);
    this.wire(from, line, false, config);
    void this.links.get(from)!.hear(data);
  }
  private wire(id: number, name: string, mine: boolean, config: RTCConfiguration): void {
    const link: Link = new Link(name, mine, config, {
      signal: (data) => { if (this.links.get(id) === link) this.say({ t: 'signal', to: id, line: name, data }); },
      open: () => {
        this.tries.delete(id);
        if (id === this.host) this.hello();
        else if (this.running) this.word(id, { r: 'lead', epoch: this.epoch, host: this.me });
      },
      message: (m) => this.message(id, m),
      stream: (stream) => this.on.stream?.(id, stream),
      down: () => this.down(id, true),
    });
    this.links.set(id, link);
    link.speak(this.deaf.has(id) ? null : this.mic);
  }
  /** Takes a line away. `again`: and makes a new one, if they are still here. */
  private down(id: number, again = false): void {
    const link = this.links.get(id);
    this.links.delete(id);
    link?.close();
    if (link) this.on.gone?.(id);
    const { running } = this;
    if (running?.has(id) || this.away.has(id)) {
      if (this.here.has(id)) { if (!this.away.has(id)) this.away.set(id, performance.now() + AWAY); }
      else {
        this.away.delete(id);
        running?.drop(id);
      }
    }
    if (!again || this.shut || !this.here.has(id)) return;
    // The higher seat tries first. If its network is the trouble the other one does, a little later.
    const t = this.tries.get(id) ?? { n: 0 };
    clearTimeout(t.timer);
    t.timer = setTimeout(() => { if (!this.links.has(id)) void this.offer(id); }, Math.min(15_000, 300 * 2 ** t.n) + (this.me > id ? 0 : 4000));
    t.n++;
    this.tries.set(id, t);
  }

  private message(from: number, m: Message): void {
    if (from === this.host) this.heard = performance.now();
    if (!this.server) this.spoke.set(from, performance.now());
    if (typeof m === 'string' && m.startsWith('{"r":')) {
      let word: Word;
      try { word = JSON.parse(m); } catch { return; }
      return this.hearWord(from, word);
    }
    if (this.hosting) return this.running?.receive(from, m);
    if (from !== this.host) return;
    const guest = this.next ?? this.session;
    if (!(guest instanceof GuestSession)) return;
    guest.receive(m);
    if (guest !== this.next || !guest.ready) return;
    this.next = undefined;
    this.session = guest;
    this.on.start(guest);
  }
  private hearWord(from: number, m: Word): void {
    if (m.r === 'hello') return this.admit(from, m);
    if (m.r === 'peer') return void (this.socket as Partial<PeerDoor> | undefined)?.hear?.(from, m.m);
    // The referee's word counts. Only while I cannot hear it do I take somebody else's.
    if (m.r === 'lead' && this.server && this.socket?.readyState !== 1 && Number.isSafeInteger(m.epoch) && m.epoch > this.epoch && m.host === from) return this.learn({ host: from, epoch: m.epoch, here: [...this.here] });
    if (from !== this.host) return;
    if (m.r === 'no' && (m.why === 'full' || m.why === 'version')) return this.end(m.why);
    if (m.r === 'owners' && Array.isArray(m.list)) this.owners = new Map(m.list.filter((p) => Array.isArray(p) && p.every(Number.isSafeInteger)));
  }

  // --- Twice a second ---------------------------------------------------------------------------------------------------------------

  private look(): void {
    const { running } = this;
    if (running && running.count !== this.ticked.count) this.ticked = { count: running.count, at: performance.now() };
  }
  private watch(): void {
    if (this.shut) return;
    const now = performance.now();
    // My own page stood still, as in a phone's pocket. So nobody else is to blame for the silence.
    if (now - this.looked > 2500) this.heard = this.ponged = now;
    this.looked = now;
    this.look();
    const { socket } = this;
    if (socket?.readyState === 1 && now - this.pinged > 20_000) {
      this.pinged = now;
      socket.send('ping');
    }
    // A socket can be dead for minutes before the browser says so.
    if (socket && now - this.ponged > 32_000) {
      this.socket = undefined;
      socket.close();
      this.lost(1006);
    }
    if (this.me < 0) {
      // Without a server there is a way to the others as soon as it seeks them, and it says itself when nobody is there.
      if (now - this.began > this.patience && !(socket as Partial<PeerDoor> | undefined)?.up) this.end('offline');
      return;
    }
    for (const [id, until] of this.away) if (now > until) {
      this.away.delete(id);
      this.running?.drop(id);
    }
    const { running } = this;
    if (running && this.rules.view && this.here.size > 1 && now - this.saved > SAVE_EVERY) this.store();
    if (this.hosting || this.host < 0) return;
    const silent = now - this.heard;
    if (silent > SILENT && now - this.asked > ASK && this.say({ t: 'lost' })) this.asked = now;
    // Without a referee nobody will name another host.
    if (silent > (this.adrift ? 12_000 : PATIENCE)) this.end(this.session ? 'lost' : 'line');
  }

  /** For whoever hosts next: guests do not know what `view` keeps from them. */
  private store(last = false): void {
    const { running } = this;
    if (!running) return;
    this.saved = performance.now();
    const text = JSON.stringify(running.world);
    if (text.length > SAVE_MOST) console.warn(`This world is ${Math.round(text.length / 1024)} KB as JSON, more than the 100 KB the referee keeps. If the host leaves, the secrets that Rules.view hides are lost.`);
    else this.say({ t: 'save', text, ...(last && { last }) });
  }

  // --- The page goes, and may come back ------------------------------------------------------------------------------------------------

  /** Says goodbye to all, and keeps what nobody else can. */
  private part(): void {
    const { running } = this;
    if (running) {
      if (this.here.size < 2) keepWorld(this.code, { me: this.me, world: running.world, owners: [...this.owners] });
      else if (this.rules.view) this.store(true);
    }
    const { socket } = this;
    this.socket = undefined;
    socket?.close(1000);
    const gone = [...this.links];
    this.links.clear();
    for (const { timer } of this.tries.values()) clearTimeout(timer);
    this.tries.clear();
    for (const [id, link] of gone) {
      link.close();
      this.on.gone?.(id);
    }
  }
  private hide = (): void => { this.part(); };
  /** Safari brings a page back as it was, but its lines are gone. */
  private show = (e: PageTransitionEvent): void => {
    if (!e.persisted || this.shut) return;
    this.heard = this.looked = performance.now();
    void this.connect();
  };
}

/** The last save has the secrets, what I saw is newer: so everybody stands where I saw them. */
function merge<W extends World>(saved: W, seen: W | undefined): W {
  if (!seen) return saved;
  for (const [to, from] of [[saved.players, seen.players], [saved.movers ?? [], seen.movers ?? []]]) {
    for (const b of to) {
      const now = from.find((s) => s.id === b.id);
      if (now) copyBody(now, b);
    }
  }
  saved.clock = Math.max(saved.clock, seen.clock);
  return saved;
}
