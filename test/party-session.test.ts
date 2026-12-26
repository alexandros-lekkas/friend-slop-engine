import { expect, test, vi } from 'vitest';
import { GuestSession, HostSession, solo, type Message } from '../src/party/light.ts';
import type { Body, Input, Player, Rules, Sim, World } from '../src/party/types.ts';
import { packFast, packInputs, readFast, readInputs, exact } from '../src/party/wire.ts';

// --- A small game: people run and jump, a ball rolls when kicked, cards are secret. ---
interface P extends Player { card: number; coins: number }
interface W extends World { players: P[]; movers: (Body & { colour?: string })[]; score: number; deck?: number[]; round?: string }
type A = { k: 'coin' } | { k: 'kick' } | { k: 'boom' };
type E = { k: 'coin' | 'secret'; id: number; n: number };
const JUMP = 1;
function run(b: Body, i: Input): void {
  b.vx += (i.mx * 6 - b.vx) * 0.2;
  b.vz += (i.mz * 6 - b.vz) * 0.2;
  if (i.buttons & JUMP && b.y === 0) b.vy = 5;
  b.vy -= 15 / 60;
  b.x += b.vx / 60; b.z += b.vz / 60; b.y = Math.max(0, b.y + b.vy / 60);
  if (b.y === 0) b.vy = 0;
  b.yaw = i.yaw; b.pitch = i.pitch;
}
const drives = new Map<number, number>();
const rules: Rules<W, A, E> = {
  create(world = { clock: 0, players: [], movers: [{ id: 0, x: 5, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, colour: 'red' }], score: 0, deck: [1, 2, 3] }): Sim<W, A, E> {
    return {
      world, events: [],
      join(id, { name, look, back }) {
        const old = world.players.find((p) => p.id === id);
        if (old && back) return void Object.assign(old, { here: true });
        const p: P = { id, name, look, here: true, x: id, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, card: 10 + id, coins: 0 };
        if (old) Object.assign(old, p);
        else world.players.push(p);
      },
      leave(id) { world.players.find((p) => p.id === id)!.here = false; },
      drive(id, input) { drives.set(id, (drives.get(id) ?? 0) + 1); run(world.players.find((p) => p.id === id)!, input); },
      act(id, a) {
        const p = world.players.find((p) => p.id === id)!;
        if (a.k === 'boom') throw new Error('boom');
        if (a.k === 'coin') { p.coins++; this.events.push({ k: 'coin', id, n: p.coins }, { k: 'secret', id, n: p.card }); }
        if (a.k === 'kick') world.movers[0].vx = 4;
      },
      step() {
        world.clock += 1 / 60;
        for (const m of world.movers) { m.x += m.vx / 60; m.vx = Math.abs(m.vx) < 0.05 ? 0 : m.vx * 0.97; }
      },
    };
  },
  predict: (body, _me, input) => run(body, input),
  valid: (a) => ['coin', 'kick', 'boom'].includes(a.k),
};
const secret: Rules<W, A, E> = {
  ...rules,
  view: ({ deck: _deck, ...w }, id) => ({ ...w, players: w.players.map((p) => (p.id === id ? p : { ...p, card: 0 })) }) as W,
  hears: (e, id) => e.k !== 'secret' || e.id === id,
};
const still: Input = { mx: 0, mz: 0, yaw: 0, pitch: 0, buttons: 0 };

/** Two or more browsers in memory, with a clock of their own and a line as bad as asked. */
class Net {
  now = 0;
  private seed = 7;
  private wires: { at: number; to: () => void }[] = [];
  private lastSure = new Map<string, number>();
  bytes = 0;
  loss: number; delay: number; jitter: number;
  constructor(loss = 0, delay = 40, jitter = 0) { this.loss = loss; this.delay = delay; this.jitter = jitter; }
  private luck(): number { return (this.seed = (this.seed * 16807) % 2147483647) / 2147483647; }
  /** Bytes may be lost and overtake each other, text may not. */
  send(line: string, m: Message, to: (m: Message) => void): void {
    this.bytes += typeof m === 'string' ? m.length : m.byteLength;
    let at = this.now + this.delay + this.luck() * this.jitter;
    if (typeof m === 'string') this.lastSure.set(line, (at = Math.max(at, this.lastSure.get(line) ?? 0)));
    else if (this.luck() < this.loss) return;
    this.wires.push({ at, to: () => to(m) });
  }
  step(): void {
    this.now += 1000 / 60;
    const due = this.wires.filter((w) => w.at <= this.now).sort((a, b) => a.at - b.at);
    this.wires = this.wires.filter((w) => w.at > this.now);
    for (const w of due) w.to();
  }
}
function table(net: Net, n: number, r = rules, world?: W, me = 0) {
  const guests = new Map<number, GuestSession<W, A, E>>();
  const host = new HostSession(r, me, { name: 'Host', look: 0, back: !!world }, { world, epoch: 1 + me, send: (id, m) => net.send(`h${id}`, m, (m) => guests.get(id)?.receive(m)) });
  const join = (id: number, from?: GuestSession<W, A, E>, back = false) => {
    guests.set(id, new GuestSession(r, id, (m) => net.send(`g${id}`, m, (m) => host.receive(id, m)), { epoch: host.epoch, from, now: () => net.now }));
    host.add(id, { name: `G${id}`, look: id, back });
    return guests.get(id)!;
  };
  for (let id = 1; id < n; id++) join(id);
  const go = (ticks: number, input: (id: number, t: number) => Input = () => still, each?: () => void) => {
    for (let t = 0; t < ticks; t++) {
      net.step();
      host.tick(input(host.me, t));
      for (const [id, g] of guests) { g.tick(input(id, t)); g.frame(1); }
      host.frame(1);
      each?.();
    }
  };
  return { host, guests, join, go };
}
const apart = (a: Body, b: Body) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

test('bytes come back as they went, and broken ones do not count', () => {
  const b: Body = { id: 3, x: 1.5, y: -2, z: 1e5, vx: 1, vy: 2, vz: 3, yaw: 7, pitch: -1, feet: -5 };
  const f = { epoch: 9, n: 70000, clock: 12.345, ack: 5, players: [b], movers: [{ ...b, id: 4e9 }] };
  expect(readFast(packFast(f))).toEqual(f);
  expect(readFast(packFast({ ...f, players: [{ ...b, x: NaN }] }))).toBeUndefined();
  expect(readFast(packFast(f).slice(0, 50))).toBeUndefined();
  expect(readFast(new ArrayBuffer(0))).toBeUndefined();
  const input = exact({ mx: 0.6, mz: 0.9, yaw: 1.1, pitch: 0.2, buttons: 2 ** 29 });
  expect(Math.hypot(input.mx, input.mz)).toBeLessThanOrEqual(1);
  expect(readInputs(packInputs(1, 8, [input]))).toEqual({ epoch: 1, first: 8, inputs: [input] });
  expect(readInputs(new ArrayBuffer(9))).toBeUndefined();
});

test('solo plays by the same rules', () => {
  const s = solo(rules, { name: 'Ann' });
  for (let i = 0; i < 60; i++) s.tick({ ...still, mz: 1 });
  s.act({ k: 'coin' });
  s.tick(still);
  s.frame(0.5);
  expect(s.world.players[0]).toMatchObject({ name: 'Ann', here: true, coins: 1 });
  expect(s.poses.get(0)!.z).toBeGreaterThan(5);
  expect(s.poses.get(0)!.z).toBeLessThan(s.world.players[0].z);
  expect(s.take()).toHaveLength(2);
  expect(s.take()).toHaveLength(0);
});

test('my own body moves at once and the host agrees', () => {
  const net = new Net(0, 60);
  const { host, guests, go } = table(net, 2);
  const g = guests.get(1)!;
  go(20);
  expect(g.ready).toBe(true);
  const from = g.poses.get(1)!.z;
  go(1, () => ({ ...still, mz: 1 }));
  expect(g.poses.get(1)!.z).toBeGreaterThan(from);
  expect(host.world.players[1].z).toBe(from);
  let most = 0;
  go(200, (id, t) => (id ? { mx: Math.sin(t / 20), mz: Math.cos(t / 33), yaw: t / 50, pitch: 0, buttons: t % 70 < 5 ? 1 : 0 } : still), () => (most = Math.max(most, Math.hypot(...Object.values((g as any).error as object)))));
  // Nothing was lost, so there is nothing to correct but the rounding.
  expect(most).toBeLessThan(0.02);
});

test.each([[0.05, 30, 20], [0.2, 80, 120], [0.35, 150, 60]])('with %d lost, %d ms and %d ms of jitter all agree in the end', (loss, delay, jitter) => {
  const net = new Net(loss, delay, jitter);
  const { host, guests, go } = table(net, 3);
  go(30);
  let jump = 0;
  const g = guests.get(2)!;
  let last = { ...g.poses.get(1)! };
  const plan = (id: number, t: number): Input => ({ mx: Math.sin(t / 25 + id), mz: Math.cos(t / 40 + id), yaw: t / 50, pitch: 0, buttons: t % 90 < 3 ? JUMP : 0 });
  go(100, plan);
  last = { ...g.poses.get(1)! };
  go(400, plan, () => {
    const now = g.poses.get(1)!;
    jump = Math.max(jump, Math.hypot(now.x - last.x, now.z - last.z));
    last = { ...now };
  });
  // Six metres a second are 0.1 m a frame. Others are drawn without leaps.
  expect(jump).toBeLessThan(loss > 0.3 ? 0.5 : 0.3);
  go(120);
  for (const s of [...guests.values()]) for (const p of host.world.players) expect(apart(s.poses.get(p.id)!, p)).toBeLessThan(0.01);
});

test('every event once, every act once, and a mover that stops is where it stopped', () => {
  const net = new Net(0.4, 50, 80);
  const { host, guests, go } = table(net, 3);
  go(20);
  for (let i = 0; i < 10; i++) { guests.get(1)!.act({ k: 'coin' }); go(3); }
  guests.get(2)!.act({ k: 'kick' });
  go(500);
  expect(host.world.players[1].coins).toBe(10);
  for (const s of [host, ...guests.values()]) expect(s.take().filter((e) => e.k === 'coin').map((e) => e.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  expect(host.world.movers[0].x).toBeGreaterThan(6);
  for (const g of guests.values()) {
    expect(apart(g.movers.get(0)!, host.world.movers[0])).toBeLessThan(0.001);
    expect(g.world.movers[0].colour).toBe('red');
  }
});

test('only what changed is sent, and what goes away goes away', () => {
  const net = new Net();
  const { host, guests, go } = table(net, 2);
  const g = guests.get(1)!;
  host.world.round = 'one';
  host.world.deck = Array.from({ length: 5000 }, (_, i) => i);
  go(30);
  const hold = g.world.players[0];
  expect(g.world).toMatchObject({ round: 'one', score: 0 });
  net.bytes = 0;
  host.world.score = 5;
  host.world.players[0].coins = 3;
  delete host.world.round;
  host.world.movers = [];
  go(30);
  expect(net.bytes).toBeLessThan(6000);
  expect(g.world.score).toBe(5);
  expect('round' in g.world).toBe(false);
  expect(g.world.movers).toEqual([]);
  expect(g.movers.size).toBe(0);
  expect(g.world.players[0]).toBe(hold);
  expect(hold.coins).toBe(3);
  expect(g.world.clock).toBeCloseTo(host.world.clock, 0);
});

test('the fast channel may come first', () => {
  const sent: Message[] = [];
  const host = new HostSession(rules, 0, { name: 'A', look: 0 }, { send: (_, m) => void sent.push(m) });
  const g = new GuestSession(rules, 1, () => {});
  host.add(1, { name: 'B', look: 0 });
  for (let i = 0; i < 6; i++) host.tick({ ...still, mx: 1 });
  for (const m of sent.filter((m) => typeof m !== 'string')) g.receive(m);
  g.tick(still); g.frame(1); g.act({ k: 'coin' });
  expect(g.ready).toBe(false);
  for (const m of sent.filter((m) => typeof m === 'string')) g.receive(m);
  expect(g.ready).toBe(true);
  expect(apart(g.world.players[0], host.world.players[0])).toBeLessThan(1e-5);
});

test('secrets stay with whom they belong to', () => {
  const said: string[] = [];
  const net = new Net();
  const { host, guests, go } = table(net, 3, secret);
  const send = (host as any).send;
  (host as any).send = (id: number, m: Message) => { if (id === 1 && typeof m === 'string') said.push(m); send(id, m); };
  go(20);
  guests.get(2)!.act({ k: 'coin' });
  go(20);
  expect(guests.get(1)!.world.players.map((p) => p.card)).toEqual([0, 11, 0]);
  expect(guests.get(1)!.take().map((e) => e.k)).toEqual(['coin']);
  expect(guests.get(2)!.take().map((e) => e.k)).toEqual(['coin', 'secret']);
  expect(said.join()).not.toMatch(/deck|"card":1[02]/);
});

test('a guest who sends more inputs is no faster', () => {
  const net = new Net();
  const { host, go } = table(net, 2);
  let seq = 0;
  drives.clear();
  go(300, () => still, () => {
    host.receive(1, packInputs(1, (seq += 6) - 5, Array(6).fill({ ...still, mz: 1 })));
  });
  expect(drives.get(1)).toBeLessThanOrEqual(332);
  // Nor by asking for more than a whole step.
  const { host: other } = table(net, 2);
  other.receive(1, packInputs(1, 1, [{ ...still, mx: 1, mz: 1 }]));
  other.tick(still);
  expect(Math.hypot(other.world.players[1].vx, other.world.players[1].vz)).toBeCloseTo(1.2, 3);
});

test('nonsense from another browser changes nothing', () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
  const net = new Net();
  const { host, guests, go } = table(net, 2);
  go(20);
  const g = guests.get(1)!, before = JSON.stringify(g.world.players);
  for (const m of ['', '{', 'null', '[]', '{"t":"act"}', '{"t":"act","a":[],"seq":1}', '{"t":"act","a":{"k":"fly"},"seq":1}', '{"t":"act","a":{"k":"boom"},"seq":1}', new ArrayBuffer(3), new Uint8Array(40).fill(255).buffer]) {
    host.receive(1, m);
    host.receive(99, m);
    g.receive(m);
  }
  const w = (s: unknown, b: unknown = []) => g.receive(JSON.stringify({ t: 'w', n: 1e6, c: 1, all: false, s, b, e: [] }));
  w([['t:__proto__', { evil: 1 }], ['t:players', 5], ['p:1', { id: 2 }], ['p:x', {}], ['m', 'all'], null, 5]);
  w([], [['p:0', [1, 2]], ['p:0', Array(9).fill(1e300)]]);
  w('x');
  expect(({} as any).evil).toBeUndefined();
  expect((g.world as any).evil).toBeUndefined();
  expect(JSON.stringify(g.world.players)).toBe(before);
  expect(() => host.tick(still)).not.toThrow();
  quiet.mockRestore();
});

test('a guest goes on with the game when the host is gone', () => {
  const net = new Net(0.1, 40, 30);
  const a = table(net, 3);
  a.go(120, (id) => ({ ...still, mx: id === 1 ? 1 : 0, mz: 1 }));
  a.host.world.score = 9;
  a.go(20);
  const heir = a.guests.get(1)!, other = a.guests.get(2)!;
  other.take();
  const world = heir.handover(), clock = world.clock;
  const was = { me: { ...heir.poses.get(1)! }, other: { ...other.poses.get(2)! } };
  world.players[0].here = false;
  const b = table(net, 0, rules, world, 1);
  const again = b.join(2, other, true);
  expect(b.host.world.score).toBe(9);
  expect(apart(b.host.poses.get(1)!, was.me)).toBeLessThan(0.3);
  let ready = false;
  b.go(30, () => still, () => {
    if (!ready && again.ready) { ready = true; expect(apart(again.poses.get(2)!, was.other)).toBeLessThan(0.5); }
  });
  expect(ready).toBe(true);
  expect(again.world).toMatchObject({ score: 9 });
  expect(again.world.players.map((p) => p.here)).toEqual([false, true, true]);
  expect(again.world.clock).toBeGreaterThan(clock);
  b.go(60, () => ({ ...still, mz: 1 }));
  b.go(60);
  expect(apart(again.poses.get(2)!, b.host.world.players[2])).toBeLessThan(0.01);
});

test('somebody else in an old seat begins anew, the same person does not', () => {
  const { host } = table(new Net(), 2);
  host.world.players[1].coins = 4;
  host.drop(1);
  expect(host.world.players[1].here).toBe(false);
  host.add(1, { name: 'G1', look: 0, back: true });
  expect(host.world.players[1]).toMatchObject({ here: true, coins: 4 });
  host.add(1, { name: 'New', look: 0 });
  expect(host.world.players[1]).toMatchObject({ here: true, coins: 0, name: 'New' });
  expect(() => new HostSession({ ...rules, create: (w) => ({ ...rules.create(w), join() {} }) }, 0, { name: '', look: 0 })).toThrow(/Sim\.join\(0\)/);
});
