/** A running game as one browser sees it. The host runs the rules, guests follow. Knows nothing of how messages travel. */
import { idleInput, type Body, type Input } from '../play/input.ts';
import { BODIES, exact, fair, packFast, packInputs, readFast, readInputs, sound, type Fast } from './wire.ts';
import { Playback, SNAP_EVERY, Track, blend, copyBody } from './playback.ts';
import type { Rules, Session, Sim, Who, World } from './types.ts';

const TICK = 1 / 60;
/** Text always arrives and in order. Bytes may get lost, or overtake each other. */
export type Message = string | ArrayBuffer;

// --- The parts of a world that rarely change. A part is `t:score`, `p:3` for a player, `m:12` for a mover, or a list of what there is. ---

type Parts = Map<string, string>;
function slow(b: Body): string {
  const { x: _x, y: _y, z: _z, vx: _vx, vy: _vy, vz: _vz, yaw: _yaw, pitch: _pitch, feet: _feet, ...rest } = b;
  return JSON.stringify(rest);
}
function partsOf(w: World): Parts {
  const parts: Parts = new Map();
  const { clock: _clock, players, movers, ...rest } = w;
  for (const [key, value] of Object.entries(rest)) {
    const text = JSON.stringify(value);
    if (text !== undefined) parts.set(`t:${key}`, text);
  }
  parts.set('keys', JSON.stringify([...parts.keys()].map((k) => k.slice(2))));
  for (const [kind, list] of [['p', players], ['m', movers]] as const) if (list) {
    for (const b of list) parts.set(`${kind}:${b.id}`, slow(b));
    parts.set(kind, JSON.stringify(list.map((b) => b.id)));
  }
  return parts;
}
type Row = [x: number, y: number, z: number, vx: number, vy: number, vz: number, yaw: number, pitch: number, feet: number];
const row = (b: Body): Row => [b.x, b.y, b.z, b.vx, b.vy, b.vz, b.yaw, b.pitch, b.feet ?? 0];

/** A list that nobody reads must not grow for ever. */
const keep = <T>(list: T[], more: T[]) => {
  list.push(...more);
  if (list.length > 500) list.splice(0, list.length - 500);
};

// --- Hosting -------------------------------------------------------------------------------------------------------------------

interface Remote<A> {
  queue: { seq: number; input: Input }[];
  /** The last input that was used. */
  last: number;
  acts: { seq: number; a: A; wait: number }[];
  /** How many inputs may still be used, so that nobody moves faster by sending more. */
  credit: number;
  /** Ticks without any input. */
  quiet: number;
  /** The shortest the queue has been lately, and what that came to the time before: what is left over even then only adds delay. */
  low: number;
  spare: number;
  told: Parts;
  whole: boolean;
  /** How each mover was last sent, and how often it has been sent that way. */
  rests: Map<number, { row: Row; times: number }>;
  yaw: number;
}
/** Without inputs for this long a body no longer waits for them: it falls, slides and stops by the rules. */
const QUIET = 12;
const CREDIT = 30;

export class HostSession<W extends World, A, E> implements Session<W, A, E> {
  readonly hosting = true;
  readonly me: number;
  readonly epoch: number;
  readonly game: Sim<W, A, E>;
  poses = new Map<number, Body>();
  movers = new Map<number, Body>();
  private rules: Rules<W, A, E>;
  private send: (id: number, m: Message) => void;
  private remotes = new Map<number, Remote<A>>();
  private before = [new Map<number, Body>(), new Map<number, Body>()] as const;
  private mine: E[] = [];
  private out: E[] = [];
  private ticks = 0;

  /** `world`: go on from there. `send`: how a message gets to a guest. */
  constructor(rules: Rules<W, A, E>, me: number, who: Who, options: { world?: W; epoch?: number; send?: (id: number, m: Message) => void } = {}) {
    this.rules = rules;
    this.me = me;
    this.epoch = options.epoch ?? 1;
    this.send = options.send ?? (() => {});
    this.game = rules.create(options.world);
    this.seat(me, who);
    this.remember();
    this.frame(1);
  }
  get world(): W { return this.game.world; }
  /** Ticks so far. */
  get count(): number { return this.ticks; }

  /** The rules must give this player exactly this number, or bodies and people get mixed up later in ways that are hard to find. */
  private seat(id: number, who: Who): void {
    const there = this.world.players.find((p) => p.id === id);
    if (there?.here && who.back) return;
    if (there?.here) this.game.leave(id);
    this.game.join(id, who);
    if (!this.world.players.some((p) => p.id === id && p.here)) throw new Error(`Sim.join(${id}) must put a player with id ${id} and here: true into world.players. The number is the seat and is given, not chosen.`);
  }

  /** Somebody is on the line. They get the whole world. With `back` the same person as before, whose body is still there. */
  add(id: number, who: Who): void {
    this.seat(id, who);
    const p = this.world.players.find((p) => p.id === id)!;
    this.remotes.set(id, { queue: [], last: 0, acts: [], credit: 0, quiet: 0, low: 0, spare: 0, told: new Map(), whole: true, rests: new Map(), yaw: p.yaw });
  }
  has(id: number): boolean { return this.remotes.has(id); }
  /** They are gone, on the line or not. */
  drop(id: number): void {
    this.remotes.delete(id);
    if (this.world.players.some((p) => p.id === id && p.here)) this.game.leave(id);
  }

  receive(id: number, m: Message): void {
    const remote = this.remotes.get(id);
    if (!remote) return;
    if (typeof m !== 'string') {
      const got = readInputs(m);
      if (!got || got.epoch !== (this.epoch & 255)) return;
      got.inputs.forEach((input, i) => {
        const seq = got.first + i;
        if (seq > (remote.queue.at(-1)?.seq ?? remote.last) && remote.queue.length < 60) remote.queue.push({ seq, input: fair(input) });
      });
      return;
    }
    try {
      const { t, a, seq } = JSON.parse(m) as { t: string; a: A; seq: number };
      if (t !== 'act' || !a || typeof a !== 'object' || Array.isArray(a) || !Number.isSafeInteger(seq) || remote.acts.length >= 30) return;
      if (this.rules.valid?.(a) !== false) remote.acts.push({ seq, a, wait: 20 });
    } catch {
      // Not ours, or valid() stumbled over it. Either way it does not count.
    }
  }
  act(a: A): void { this.game.act(this.me, a); }

  tick(input: Input): void {
    this.remember();
    this.game.drive(this.me, exact(input));
    for (const [id, remote] of this.remotes) this.drive(id, remote);
    this.game.step();
    const { events } = this.game;
    this.game.events = [];
    keep(this.mine, events);
    if (this.remotes.size) this.out.push(...events);
    if (++this.ticks % SNAP_EVERY === 0) this.broadcast();
  }

  private drive(id: number, remote: Remote<A>): void {
    const { queue, acts } = remote;
    remote.credit = Math.min(remote.credit + 1, CREDIT);
    remote.low = Math.min(remote.low, queue.length);
    if (this.ticks % 30 === 0) { remote.spare = remote.low; remote.low = queue.length; }
    // One a tick. Two when a slow connection delivered a clump, or to work off a delay.
    const spare = remote.spare > 1;
    let used = 0;
    while (used < (queue.length > 10 || spare ? 2 : 1) && remote.credit >= 1 && queue.length) {
      const { seq, input } = queue.shift()!;
      remote.last = seq;
      remote.credit--;
      remote.yaw = input.yaw;
      used++;
      this.game.drive(id, input);
    }
    if (used) remote.quiet = 0;
    // Their clock runs faster than mine, so the queue never empties: now and then one is left out, but none that presses something.
    if (spare && used === 2) remote.spare--;
    else if (spare && this.ticks % 10 === 0 && queue.length > 1 && queue[0].input.buttons === queue[1].input.buttons) {
      remote.last = queue.shift()!.seq;
      remote.spare--;
    }
    if (!used && ++remote.quiet > QUIET) {
      remote.credit = Math.max(0, remote.credit - 1);
      this.game.drive(id, idleInput(remote.yaw));
    }
    // An act waits for the steps that were taken before it, so that they stand where they stood when they pressed. But not for ever: some were lost.
    while (acts.length && (remote.last >= acts[0].seq || --acts[0].wait <= 0)) {
      const { a } = acts.shift()!;
      try { this.game.act(id, a); } catch (e) {
        // One odd message must not end the game for all. It is still a mistake in the rules, so say it.
        console.error('Sim.act threw on an act from another player. Check it in Rules.valid.', a, e);
      }
    }
  }

  private broadcast(): void {
    const { world, ticks: n } = this;
    const { clock } = world;
    let all: Parts | undefined;
    for (const [id, remote] of this.remotes) {
      const seen = this.rules.view ? this.rules.view(world, id) : world;
      const parts = this.rules.view ? partsOf(seen) : (all ??= partsOf(world));
      const news: string[] = [], born: string[] = [];
      for (const [key, text] of parts) {
        const old = remote.told.get(key);
        if (old === text) continue;
        news.push(`[${JSON.stringify(key)},${text}]`);
        if (old !== undefined || key[1] !== ':' || key[0] === 't') continue;
        const b = (key[0] === 'p' ? seen.players : seen.movers!).find((b) => b.id === Number(key.slice(2)))!;
        born.push(`[${JSON.stringify(key)},${JSON.stringify(row(b))}]`);
      }
      remote.told = parts;
      const events = this.rules.hears ? this.out.filter((e) => this.rules.hears!(e, id)) : this.out;
      if (news.length || events.length || remote.whole) {
        this.send(id, `{"t":"w","n":${n},"c":${JSON.stringify(clock)},"all":${remote.whole},"s":[${news}],"b":[${born}],"e":${JSON.stringify(events)}}`);
        remote.whole = false;
      }

      const movers = (seen.movers ?? []).filter((b) => {
        const now = row(b), was = remote.rests.get(b.id);
        if (!was || now.some((x, i) => x !== was.row[i])) {
          remote.rests.set(b.id, { row: now, times: 0 });
          return true;
        }
        // At rest: said a few times over in case one gets lost, and then only now and then.
        return ++was.times < 4 || (n / SNAP_EVERY + b.id) % 40 === 0;
      });
      if (remote.rests.size > 2 * (seen.movers?.length ?? 0) + 50) remote.rests.clear();
      // Their own body goes first, with the players.
      const base = { epoch: this.epoch & 255, n, clock, ack: remote.last };
      let players: Body[] = seen.players;
      do {
        const some = players.slice(0, BODIES);
        players = players.slice(BODIES);
        this.send(id, packFast({ ...base, players: some, movers: movers.splice(0, BODIES - some.length) }));
      } while (players.length || movers.length);
    }
    this.out = [];
  }

  private remember(): void {
    const { players, movers = [] } = this.world;
    [players, movers].forEach((list: Body[], i) => {
      const was = this.before[i];
      if (was.size > list.length) was.clear();
      for (const b of list) was.set(b.id, copyBody(b, was.get(b.id)));
    });
  }
  frame(alpha: number): void {
    const { players, movers = [] } = this.world;
    [players, movers].forEach((list: Body[], i) => {
      const poses = i ? this.movers : this.poses;
      if (poses.size > list.length) poses.clear();
      for (const b of list) {
        let to = poses.get(b.id);
        if (!to) poses.set(b.id, (to = {} as Body));
        blend(this.before[i].get(b.id) ?? b, b, alpha, TICK, to);
      }
    });
  }
  take(): E[] { return this.mine.splice(0); }
}

// --- Joining --------------------------------------------------------------------------------------------------------------------

/** With this many inputs unanswered the host is gone for now, so walking on would only end in a jump back. */
const PENDING = 75;
/** So many of the newest inputs go along each time. A lost message then costs nothing. */
const AGAIN = 12;
const NEVER = new Set(['__proto__', 'constructor', 'prototype']);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) < 2 ** 32;

export class GuestSession<W extends World, A, E> implements Session<W, A, E> {
  readonly hosting = false;
  readonly me: number;
  readonly epoch: number;
  readonly world = { clock: 0, players: [] } as unknown as W;
  poses = new Map<number, Body>();
  movers = new Map<number, Body>();
  /** The whole world has come and I am in it. Before that nothing here can be used. */
  ready = false;
  private rules: Rules<W, A, E>;
  private send: (m: Message) => void;
  private now: () => number;
  /** My own body, moved at once without waiting for the host. */
  private self!: Body;
  private before!: Body;
  /** What a correction still has to make up for on screen. It fades out. */
  private error = { x: 0, y: 0, z: 0 };
  private pending: { seq: number; input: Input }[] = [];
  private seq = 0;
  private ticks = 0;
  private still = false;
  private tracks = [new Map<number, Track>(), new Map<number, Track>()] as const;
  private playback = new Playback();
  /** The newest tick heard of, and the host's clock then. */
  private latest = -1;
  private clock = 0;
  private runs = true;
  private answered = -1;
  private events: E[] = [];
  private lastFrame = 0;
  private from: GuestSession<W, A, E> | undefined;

  /** `from`: the session with the host before, so that my own body goes on from where it is drawn. */
  constructor(rules: Rules<W, A, E>, me: number, send: (m: Message) => void, options: { epoch?: number; from?: Session<W, A, E>; now?: () => number } = {}) {
    this.rules = rules;
    this.me = me;
    this.send = send;
    this.epoch = options.epoch ?? 1;
    this.now = options.now ?? (() => performance.now());
    if (options.from instanceof GuestSession) this.from = options.from;
  }

  receive(m: Message): void {
    if (typeof m !== 'string') {
      const fast = readFast(m);
      if (fast && fast.epoch === (this.epoch & 255)) this.fast(fast);
      return;
    }
    let said: unknown;
    try { said = JSON.parse(m); } catch { return; }
    if (isObject(said) && said.t === 'w') this.learn(said);
  }

  private learn(m: Record<string, unknown>): void {
    const { n, c, s, b, e, all } = m;
    if (!isId(n) || typeof c !== 'number' || !Number.isFinite(c) || !Array.isArray(s) || !Array.isArray(b) || !Array.isArray(e)) return;
    if (!this.ready && all !== true) return;
    const world = this.world as unknown as Record<string, unknown> & World;
    const lists = { p: new Map(world.players.map((p) => [p.id, p as Body])), m: new Map((world.movers ?? []).map((p) => [p.id, p])) };
    const order: { p?: number[]; m?: number[] } = {};
    for (const part of s) {
      if (!Array.isArray(part) || typeof part[0] !== 'string') continue;
      const [key, value] = part as [string, unknown];
      if (key === 'keys' && Array.isArray(value)) {
        for (const old of Object.keys(world)) if (!['clock', 'players', 'movers'].includes(old) && !value.includes(old)) delete world[old];
      } else if ((key === 'p' || key === 'm') && Array.isArray(value) && value.length <= 5000 && value.every(isId)) order[key] = value;
      else if (key.startsWith('t:')) {
        const name = key.slice(2);
        if (!NEVER.has(name) && !['clock', 'players', 'movers'].includes(name)) world[name] = value;
      } else if (/^[pm]:\d+$/.test(key) && isObject(value) && value.id === Number(key.slice(2)) && isId(value.id)) {
        if (key[0] === 'p' && (typeof value.name !== 'string' || typeof value.here !== 'boolean')) continue;
        const list = lists[key[0] as 'p' | 'm'];
        const old = list.get(value.id);
        // The object stays the same, so a game may hold on to it.
        const to = old ?? ({ id: value.id, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0 } as Body);
        const at = copyBody(to);
        for (const gone of Object.keys(to)) if (!(gone in value)) delete (to as unknown as Record<string, unknown>)[gone];
        for (const [k, v] of Object.entries(value)) if (!NEVER.has(k)) (to as unknown as Record<string, unknown>)[k] = v;
        copyBody(at, to);
        list.set(value.id, to);
      }
    }
    for (const one of b) {
      if (!Array.isArray(one) || !/^[pm]:\d+$/.test(one[0]) || !Array.isArray(one[1]) || one[1].length !== 9 || !one[1].every(Number.isFinite)) continue;
      const [x, y, z, vx, vy, vz, yaw, pitch, feet] = one[1] as Row;
      const body = { id: Number(one[0].slice(2)), x, y, z, vx, vy, vz, yaw, pitch, feet };
      if (sound(body)) this.place(one[0][0] === 'p' ? 0 : 1, n, body);
    }
    // Of an entry the host names but never sent nothing can be drawn, so it is left out.
    const inOrder = (kind: 'p' | 'm') => order[kind]!.flatMap((id) => lists[kind].get(id) ?? []);
    if (order.p) world.players = inOrder('p') as World['players'];
    if (order.m) world.movers = inOrder('m');
    [order.p, order.m].forEach((ids, i) => {
      if (!ids) return;
      const here = new Set(ids);
      for (const map of [this.tracks[i], i ? this.movers : this.poses]) for (const id of map.keys()) if (!here.has(id)) map.delete(id);
    });
    for (const [i, list] of [world.players, world.movers ?? []].entries()) for (const to of list) {
      const track = this.tracks[i].get(to.id);
      if (track) copyBody(track.newest, to);
    }
    if (n >= this.latest) this.heard(n, c);
    if (this.ready) keep(this.events, e as E[]);
    if (this.ready) return;
    const me = this.world.players.find((p) => p.id === this.me);
    if (!me?.here) return;
    this.self = copyBody(me);
    this.before = copyBody(me);
    this.still = !!me.still;
    this.ready = true;
    const old = this.from?.ready ? this.from.poses.get(this.me) : undefined;
    this.from = undefined;
    if (old && Math.hypot(old.x - me.x, old.y - me.y, old.z - me.z) < 5) this.error = { x: old.x - me.x, y: old.y - me.y, z: old.z - me.z };
    this.frame(1);
  }

  private place(kind: 0 | 1, n: number, body: Body): void {
    const tracks = this.tracks[kind];
    let track = tracks.get(body.id);
    if (!track) {
      if (tracks.size > 6000) return;
      tracks.set(body.id, (track = new Track()));
    }
    track.add(n, body);
  }

  private heard(n: number, clock: number): void {
    if (n === this.latest) return;
    this.runs = clock > this.clock || this.latest < 0;
    this.latest = n;
    this.clock = clock;
    this.playback.arrived(n, this.now());
  }

  private fast(f: Fast): void {
    // Also before the whole world has come: then it is there already when the names arrive.
    for (const p of f.players) this.place(0, f.n, p);
    for (const p of f.movers) this.place(1, f.n, p);
    if (f.n > this.latest) this.heard(f.n, f.clock);
    if (!this.ready) return;
    const lists = [new Map(f.players.map((b) => [b.id, b])), new Map(f.movers.map((b) => [b.id, b]))];
    [this.world.players, this.world.movers ?? []].forEach((list: Body[], i) => {
      if (lists[i].size) for (const to of list) if (lists[i].has(to.id) && this.tracks[i].get(to.id)?.last === f.n) copyBody(lists[i].get(to.id)!, to);
    });
    const body = lists[0].get(this.me);
    const p = this.world.players.find((q) => q.id === this.me);
    if (!body || !p || f.n <= this.answered) return;
    this.answered = f.n;
    this.pending = this.pending.filter((k) => k.seq > f.ack);
    if (p.still) return;
    // The host's word for where I was, then the inputs it had not seen yet.
    const was = this.self;
    this.self = copyBody(body);
    for (const k of this.pending) this.rules.predict(this.self, p, k.input, this.world.clock);
    this.slide(this.self.x - was.x, this.self.y - was.y, this.self.z - was.z, Math.hypot(was.vx, was.vy, was.vz));
  }
  /** My body was put somewhere else. On screen it gets there in a moment, unless it is a jump that was meant. */
  private slide(x: number, y: number, z: number, speed: number): void {
    const { before, error } = this;
    before.x += x; before.y += y; before.z += z;
    if (Math.hypot(x, y, z) > 3 + speed * 0.3) this.error = { x: 0, y: 0, z: 0 };
    else { error.x -= x; error.y -= y; error.z -= z; }
  }

  tick(input: Input): void {
    if (!this.ready) return;
    const p = this.world.players.find((q) => q.id === this.me);
    if (!p) return;
    if (this.still !== !!p.still) {
      this.still = !!p.still;
      const at = this.tracks[0].get(this.me)?.newest ?? p;
      // Up again: from here on my own keys count, and those from before do not.
      const { x, y, z } = this.self;
      this.self = copyBody(at);
      this.slide(at.x - x, at.y - y, at.z - z, 0);
      this.pending = [];
    }
    copyBody(this.self, this.before);
    if (this.pending.length < PENDING) {
      const mine = exact(input);
      if (p.still) copyBody(this.tracks[0].get(this.me)?.newest ?? p, this.self);
      else this.rules.predict(this.self, p, mine, this.world.clock);
      this.pending.push({ seq: ++this.seq, input: mine });
    }
    if (++this.ticks % 2) return;
    const last = this.pending.slice(-AGAIN);
    if (last.length) this.send(packInputs(this.epoch & 255, last[0].seq, last.map((k) => k.input)));
  }
  act(a: A): void { if (this.ready) this.send(JSON.stringify({ t: 'act', a, seq: this.seq })); }

  frame(alpha: number): void {
    if (!this.ready) return;
    const now = this.now(), dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    // While the host is silent its clock stands still, so that nothing runs out before somebody else goes on with the game.
    const clock = this.clock + (this.runs ? Math.max(0, Math.min(0.25, (this.playback.host(now) - this.latest) * TICK)) : 0);
    if (clock > this.world.clock || this.world.clock - clock > 0.5) this.world.clock = clock;

    const at = this.playback.show(now);
    [this.world.players, this.world.movers ?? []].forEach((list: Body[], i) => {
      const poses = i ? this.movers : this.poses;
      for (const b of list) {
        let to = poses.get(b.id);
        if (!to) poses.set(b.id, (to = copyBody(b)));
        const track = this.tracks[i].get(b.id);
        if (track) track.show(at, this.latest, to);
        else copyBody(b, to);
      }
    });
    const mine = this.poses.get(this.me), { error } = this;
    if (!mine || this.still) return;
    const fade = Math.exp(-dt * 12);
    error.x *= fade; error.y *= fade; error.z *= fade;
    blend(this.before, this.self, alpha, TICK, mine);
    mine.x += error.x; mine.y += error.y; mine.z += error.z;
  }
  take(): E[] { return this.events.splice(0); }

  /** The world for whoever hosts next: the newest there is, with my own body where I have it. */
  handover(): W {
    const world = structuredClone(this.world);
    const me = world.players.find((p) => p.id === this.me);
    if (me && !me.still) copyBody(this.self, me);
    return world;
  }
}
