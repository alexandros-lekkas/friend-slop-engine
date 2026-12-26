import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Room as AnyRoom, RoomOptions } from '../src/party/room.ts';
import type { Player, Rules, Session, World } from '../src/party/types.ts';
import { Tab, busy, crash, network, part, pass, setUp, tearDown, until } from './fakes.ts';

interface W extends World { players: (Player & { coins: number })[]; deck?: string }
const rules: Rules<W, { k: 'coin' }, never> = {
  create(world = { clock: 0, players: [], deck: 'ace' }) {
    const at = (id: number) => world.players.find((p) => p.id === id);
    return {
      world, events: [],
      join(id, { name, look, back }) {
        const fresh = { id, name, look, here: true, coins: 0, x: id, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0 };
        const old = at(id);
        if (!old) world.players.push(fresh);
        else Object.assign(old, back ? { here: true } : fresh);
      },
      leave(id) { at(id)!.here = false; },
      drive: () => undefined,
      act(id) { at(id)!.coins++; },
      step() { world.clock += 1 / 60; },
    };
  },
  predict: () => undefined,
  valid: (a) => a.k === 'coin',
};
const secret: typeof rules = { ...rules, view: ({ deck: _, ...world }) => world };

const everybody: Someone[] = [];
/** Every tab loads the code for itself, or they would share what it remembers. */
async function person(name: string, options: RoomOptions, r = rules, tab = new Tab()): Promise<Someone> {
  vi.resetModules();
  const { Room } = await import('../src/party/room.ts');
  return new Someone(name, options, r, tab, Room);
}
async function people(names: string[], options: RoomOptions, r = rules): Promise<Someone[]> {
  const all: Someone[] = [];
  for (const name of names) all.push(await person(name, options, r));
  return all;
}
/** A player: a tab, and the room it is in. */
class Someone {
  room!: AnyRoom<W, { k: 'coin' }, never>;
  session: Session<W, { k: 'coin' }, never> | undefined;
  closed = '';
  starts = 0;
  private clock: ReturnType<typeof setInterval>;
  constructor(public name: string, public options: RoomOptions, public rules_: typeof rules, public tab: Tab, private Room: typeof AnyRoom) {
    everybody.push(this);
    this.clock = setInterval(() => this.tab.run(() => {
      this.session?.tick({ mx: 0, mz: 0, yaw: 0, pitch: 0, buttons: 0 });
      this.session?.frame(1);
    }), 1000 / 60);
  }
  go(code?: string, more: RoomOptions = {}): this {
    this.closed = '';
    // Room loads the rest when it needs it, and here that has to be a copy for this tab too.
    vi.resetModules();
    void busy(import('../src/party/peer.ts'));
    const on = { start: (s: Session<W, { k: 'coin' }, never>) => { this.session = s; this.starts++; }, closed: (_: string, kind: string) => { this.closed = kind; this.session = undefined; } };
    const options = { ...this.options, ...more };
    this.tab.run(() => { this.room = code ? this.Room.join(code, this.rules_, { name: this.name, look: 0 }, on, options) : this.Room.create(this.rules_, { name: this.name, look: 0 }, on, options); });
    return this;
  }
  leave(): void { this.tab.run(() => this.room.close()); }
  /** The page is gone at once and says nothing. */
  crash(): void {
    clearInterval(this.clock);
    crash(this.tab);
  }
  /** The same tab after a reload. */
  async again(): Promise<Someone> {
    const tab = new Tab();
    tab.store = new Map(this.tab.store);
    return person(this.name, this.options, this.rules_, tab);
  }
  stop(): void { clearInterval(this.clock); if (this.room && !this.closed) this.leave(); }
  /** Names of who is here, as this one sees it. */
  get sees(): string { return this.session?.world.players.filter((p) => p.here).map((p) => p.name).join() ?? ''; }
  get mine() { return this.session!.world.players.find((p) => p.id === this.session!.me)!; }
}
const agree = (who: Someone[], names = who.map((p) => p.name).join()) => () =>
  who.every((p) => p.sees === names && p.room.peers.length === who.length - 1) && who.filter((p) => p.room.hosting).length === 1;

beforeEach(() => { vi.resetModules(); setUp(); });
afterEach(async () => { for (const p of everybody.splice(0)) p.stop(); await pass(500); tearDown(); });

describe.each<[string, RoomOptions]>([['with a server', {}], ['without a server', { server: false }]])('%s', (_, way) => {
  const direct = way.server === false;
  /** Ann hosts, and the others come one after the other. */
  async function table(names: string[], options = way, r = rules): Promise<Someone[]> {
    const [ann, ...rest] = await people(names, options, r);
    ann.go();
    await until(() => ann.session);
    const all = [ann];
    for (const p of rest) { p.go(ann.room.code); all.push(p); await until(agree(all)); }
    return all;
  }

  async function gaveUp(options?: RoomOptions): Promise<number> {
    network.relays = network.server = false;
    const from = performance.now(), p = (await person('Ann', { ...way, ...options })).go();
    await until(() => p.closed);
    expect(p.closed).toBe('offline');
    return performance.now() - from;
  }
  test('offline a room gives up, as soon as the game wants', async () => {
    const usual = await gaveUp(), soon = await gaveUp({ patience: 4000 });
    expect(usual).toBeGreaterThan(29_000);
    expect(usual).toBeLessThan(32_000);
    expect(soon).toBeGreaterThan(3900);
    expect(soon).toBeLessThan(5000);
  });

  test('one can turn round while still at the door', async () => {
    const ann = await person('Ann', way);
    for (const code of [undefined, 'ABCDE']) for (const wait of [25, 100, 700]) {
      ann.go(code);
      await pass(wait);
      ann.leave();
      ann.leave();
      // A server says at once that nobody is there.
      expect(ann.closed).toBe(code && wait === 700 && !direct ? 'none' : 'left');
    }
    ann.closed = '';
    await pass(15_000);
    expect(ann.closed).toBe('');
  });

  test('three play, a guest acts, and leaves and comes back to the same place', async () => {
    const [ann, ben, cat] = await table(['Ann', 'Ben', 'Cat']);
    expect([ann.room.me, ben.room.me, cat.room.me]).toEqual([0, 1, 2]);
    expect(cat.room.host).toBe(0);
    ben.tab.run(() => ben.session!.act({ k: 'coin' }));
    await until(() => cat.session!.world.players[1].coins === 1);
    ben.leave();
    await until(agree([ann, cat]));
    ben.go(ann.room.code);
    await until(agree([ann, ben, cat]));
    expect([ben.room.me, ben.mine.coins]).toEqual([1, 1]);
    // And without a goodbye.
    ben.crash();
    const back = (await ben.again()).go(ann.room.code);
    await until(agree([ann, back, cat]));
    expect([back.room.me, back.mine.coins]).toEqual([1, 1]);
  });

  test('the host leaves, the next goes on, and the old one comes back as a guest', async () => {
    const [ann, ben, cat] = await table(['Ann', 'Ben', 'Cat']);
    ann.tab.run(() => ann.session!.act({ k: 'coin' }));
    await until(() => ben.session!.world.players[0].coins === 1);
    ann.leave();
    expect(await until(() => ben.room.hosting)).toBeLessThan(300);
    await until(agree([ben, cat]));
    const { clock } = cat.session!.world;
    await until(() => cat.session!.world.clock > clock + 0.5);
    ann.go(ben.room.code);
    await until(agree([ann, ben, cat]));
    expect(ben.room.hosting).toBe(true);
    expect([ann.room.me, ann.mine.coins]).toEqual([0, 1]);
    // Again and again, so that everybody has hosted.
    for (const p of [ben, ann, cat, ann]) {
      if (!p.room.hosting) continue;
      p.leave();
      await until(() => [ann, ben, cat].some((q) => q !== p && q.room.hosting));
      p.go(cat.room.code);
      await until(agree([ann, ben, cat]));
    }
  });

  test('the host crashes and the next goes on, also when that one is gone too', async () => {
    const [ann, ben, cat, dan] = await table(['Ann', 'Ben', 'Cat', 'Dan']);
    ann.crash();
    expect(await until(() => ben.room.hosting)).toBeLessThan(9000);
    await until(agree([ben, cat, dan]));
    ben.crash();
    cat.crash();
    await until(() => dan.room.hosting);
    await until(agree([dan]));
    const back = (await ann.again()).go(dan.room.code);
    await until(agree([back, dan]));
    expect(back.room.me).toBe(0);
  });

  test('alone after a reload, the game goes on', async () => {
    const [ann, ben] = await table(['Ann', 'Ben']);
    const { code } = ann.room;
    ann.tab.run(() => ann.session!.act({ k: 'coin' }));
    ben.leave();
    await until(agree([ann]));
    await pass(300);
    ann.leave();
    await pass(1000);
    const back = (await ann.again()).go(code);
    expect(await until(() => back.session)).toBeLessThan(3000);
    expect([back.room.me, back.room.code, back.mine.coins, back.room.hosting]).toEqual([0, code, 1, true]);
    ben.go(code);
    await until(agree([back, ben]));
    expect(ben.room.me).toBe(1);
  });

  test('nobody there, full, another version', async () => {
    const lost = (await person('Lost', way)).go('QQQQQ');
    await until(() => lost.closed);
    expect(lost.closed).toBe('none');
    const [ann] = await table(['Ann', 'Ben'], way, { ...rules, most: 2 });
    const cat = (await person('Cat', way)).go(ann.room.code);
    await until(() => cat.closed);
    expect(cat.closed).toBe('full');
    const [dan] = await table(['Dan'], { ...way, version: '2' });
    const eve = (await person('Eve', { ...way, version: '1' })).go(dan.room.code);
    await until(() => eve.closed);
    expect(eve.closed).toBe('version');
  });

  test('a code that is taken gives another room', async () => {
    const [ann] = await table(['Ann']);
    const ben = (await person('Ben', way)).go(undefined, { code: ann.room.code });
    await until(() => ben.session);
    expect(ben.room.code).not.toBe(ann.room.code);
  });

  test('two tabs with one seat: the older one ends', async () => {
    const [ann, ben] = await table(['Ann', 'Ben']);
    const twin = (await ben.again()).go(ann.room.code);
    await until(() => ben.closed);
    expect(ben.closed).toBe('twin');
    await until(agree([ann, twin]));
    expect(twin.room.me).toBe(1);
  });

  test('what guests may not see reaches only the next host', async () => {
    const all = await table(['Ann', 'Ben', 'Cat'], way, secret);
    await pass(11_000);
    const [ann, ben, cat] = all;
    expect(ben.session!.world.deck).toBeUndefined();
    ann.crash();
    await until(agree([ben, cat]));
    expect(ben.session!.world.deck).toBe('ace');
    expect(cat.session!.world.deck).toBeUndefined();
    ben.leave();
    await until(agree([cat]));
    expect(cat.session!.world.deck).toBe('ace');
  });

  if (!direct) return;

  const oneHost = (all: Someone[]) => async () => {
    await until(agree(all), 90_000);
    expect(new Set(all.map((p) => p.room.host)).size).toBe(1);
  };
  test('one who is cut off comes back to the game of the others', async () => {
    const all = await table(['Ann', 'Ben', 'Cat', 'Dan']), [ann, ben, cat, dan] = all;
    // The host alone: the others go on, and it joins them.
    part([ann.tab], 1);
    await until(agree([ben, cat, dan]));
    part([ann.tab], 0);
    await oneHost(all)();
    expect(ben.room.hosting).toBe(true);
    // A guest alone: nothing changes for the others.
    part([cat.tab], 1);
    await until(() => cat.room.hosting || cat.closed);
    await pass(3000);
    expect(ben.room.hosting).toBe(true);
    part([cat.tab], 0);
    if (!cat.closed) await oneHost(all)();
    expect(ben.room.hosting).toBe(true);
  });
  test('after a split in the middle one host is left', async () => {
    const all = await table(['Ann', 'Ben', 'Cat', 'Dan']), [ann, ben, cat, dan] = all;
    part([cat.tab, dan.tab], 1);
    await until(() => agree([ann, ben])() && agree([cat, dan])());
    part([cat.tab, dan.tab], 0);
    await oneHost(all)();
    expect(ann.room.hosting).toBe(true);
    expect(all.map((p) => p.room.me)).toEqual([0, 1, 2, 3]);
  });
  test('two who both went on for a host that is gone settle it', async () => {
    const all = await table(['Ann', 'Ben', 'Cat', 'Dan', 'Eve']), [ann, ben, cat, dan, eve] = all;
    ann.crash();
    part([dan.tab, eve.tab], 1);
    await until(() => ben.room.hosting && dan.room.hosting);
    part([dan.tab, eve.tab], 0);
    await oneHost([ben, cat, dan, eve])();
    expect(ben.room.hosting).toBe(true);
  });
  test('a line that breaks is made anew while the host stays', async () => {
    const all = await table(['Ann', 'Ben', 'Cat']), [ann, ben] = all;
    ben.tab.run(() => { for (const [, l] of (ben.room as any).links) l.close(); (ben.room as any).links.clear(); });
    await pass(1000);
    await oneHost(all)();
    expect(ann.room.hosting).toBe(true);
    expect(ben.room.me).toBe(1);
  });

  test('a stranger with the code can neither host nor take a seat, and the relays read nothing', async () => {
    const { Post } = await import('../src/party/post.ts');
    const all = await table(['Ann', 'Ben', 'Cat']), [ann, ben, cat] = all;
    const { code } = ann.room, mallory = new Tab(), heard: any[] = [];
    const door = (p: Someone) => (p.room as any).socket;
    const seats = door(ben).state.seats as { token: string }[], secrets = all.map((p) => door(p).post.secret as string);
    // Nobody has anybody else's secret.
    for (const p of all) for (const s of secrets) if (s !== door(p).post.secret) expect(JSON.stringify([door(p).state, [...door(p).peers.values()].map(({ timer: _, ...rest }: any) => rest)])).not.toContain(s);
    const post = mallory.run(() => new Post(['wss://relay.snort.social'], 'f'.repeat(16), undefined, { up: () => undefined, note: (_from, text) => heard.push(JSON.parse(text)) }));
    await mallory.run(() => post.start('localhost/', code));
    await pass(200);
    const from = 'f'.repeat(16), claim = { state: { ...door(ben).state, host: 1, epoch: 99 }, at: [[1, from]], reigns: [], now: Date.now() };
    const shout = (m: object, to?: string) => mallory.run(() => post.send(JSON.stringify({ from, to, ...m }), to));
    await shout({ say: { k: 'seek' } });
    await until(() => heard.length);
    for (const p of all) {
      const to = door(p).page as string;
      await shout({ say: { k: 'host', epoch: 99, reign: 0, alone: false } }, to);
      await shout({ frames: [[1, { k: 'claim', table: claim }], [2, { k: 'follow', page: from, seat: 1 }], [3, { k: 'close', code: 4401 }], [4, { k: 'text', text: '{"t":"here"}' }], [5, null], [6, { k: 'enter' }]] }, to);
      // Under somebody else's page name.
      await shout({ from: door(ann).page, frames: [[99, { k: 'close', code: 4401 }]] }, to);
    }
    await pass(8000);
    expect(ann.room.hosting).toBe(true);
    expect(all.map((p) => [p.closed, p.room.me, p.room.host])).toEqual([['', 0, 0], ['', 1, 0], ['', 2, 0]]);
    // With their own key they are a player like any other, on a seat of their own.
    expect(door(ann).referee.state.seats.length).toBeLessThanOrEqual(4);
    expect(seats.map((s) => s.token)).not.toContain(post.pub);
    // A guest who claims to host while all is well is not followed either.
    cat.tab.run(() => door(cat).shout({ k: 'host', epoch: 99, reign: 0, alone: false }));
    cat.tab.run(() => door(cat).give(door(ben).page, { k: 'claim', table: { ...claim, state: { ...claim.state, host: 2 } } }));
    await pass(5000);
    expect(ben.room.host).toBe(0);
    for (const p of all) for (const n of p.tab.notes) expect(n).not.toMatch(new RegExp(`${code}|Ann|sdp`));
  });
}, 60_000);
