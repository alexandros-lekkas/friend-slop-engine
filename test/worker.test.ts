import { describe, expect, it, vi } from 'vitest';
vi.mock('cloudflare:workers', () => ({ DurableObject: class { ctx: unknown; env: unknown; constructor(ctx: unknown, env: unknown) { this.ctx = ctx; this.env = env; } } }));
import { serve } from '../src/worker/index.ts';
import { LIMITS, may } from '../src/worker/budget.ts';
import { boardOptions, checkEntry } from '../src/worker/board.ts';
import { clean, KINDS } from '../src/worker/clean.ts';
import { body, ownGet, ownPost, ownSocket, part, sender, share } from '../src/worker/door.ts';
import { cleanName, nameKey } from '../src/worker/names.ts';
import { counted, hand, relayLimits, reserve, STALE, TTL, used, watch, type RelayState } from '../src/worker/relay.ts';
import type { Env } from '../src/worker/runtime.ts';

const SITE = 'https://game.example', url = new URL(SITE), now = Date.UTC(2026, 11, 26), DAY = 864e5;
const req = (headers: Record<string, string>, path = '/', init: RequestInit = {}) => new Request(SITE + path, { ...init, headers });
const ctx = { waitUntil() {} };

describe('who may ask', () => {
  it('lets in the own site only', () => {
    expect(ownPost(req({ origin: SITE }), url)).toBe(true);
    expect(ownPost(req({}), url)).toBe(false);
    expect(ownPost(req({ origin: 'https://evil.example' }), url)).toBe(false);
    expect(ownPost(req({ origin: SITE, 'sec-fetch-site': 'cross-site' }), url)).toBe(false);
    expect(ownGet(req({ 'sec-fetch-site': 'same-origin' }), url)).toBe(true);
    expect(ownGet(req({ referer: `${SITE}/x` }), url)).toBe(true);
    expect(ownGet(req({ referer: `${SITE}.evil.example/` }), url)).toBe(false);
    expect(ownGet(req({}), url)).toBe(false);
  });
  it('lets sockets in from named sites too', () => {
    expect(ownSocket(req({ origin: SITE }), url)).toBe(true);
    expect(ownSocket(req({}), url)).toBe(false);
    expect(ownSocket(req({ origin: 'https://a.example' }), url)).toBe(false);
    expect(ownSocket(req({ origin: 'https://a.example' }), url, 'https://b.example, https://a.example')).toBe(true);
    expect(ownSocket(req({ origin: '' }), url, '')).toBe(false);
  });
  it('counts one home network as one', () => {
    const of = (ip: string) => req({ 'cf-connecting-ip': ip });
    expect(sender(of('2001:db8::1'))).toBe(sender(of('2001:db8:0:0:ffff::2')));
    expect(sender(of('2001:db8:1::1'))).not.toBe(sender(of('2001:db8:2::1')));
    const s = share(of('192.0.2.1'));
    expect(s).toBeGreaterThanOrEqual(0);
    expect(s).toBeLessThan(64);
  });
  it('stops reading a body that is too long', async () => {
    const post = (text: string) => req({}, '/', { method: 'POST', body: text });
    expect(new TextDecoder().decode(await body(post('hello'), 5))).toBe('hello');
    expect(await body(post('hello!'), 5)).toBeUndefined();
  });
});

describe('budgets', () => {
  it('leaves a third of the free rows for rooms', () => {
    expect(LIMITS.log.rows + LIMITS.test.rows + LIMITS.board.rows).toBeLessThanOrEqual(67_000);
  });
  it('stops everybody at the day and one share before that', () => {
    const none = { rows: 0, bytes: 0, mine: 0, mineBytes: 0 }, most = { rows: 10, bytes: 100, each: 3, eachBytes: 50 };
    expect(may(none, 10, most)).toBe('ok');
    expect(may({ ...none, rows: 10 }, 10, most)).toBe('day');
    expect(may({ ...none, bytes: 95 }, 10, most)).toBe('day');
    expect(may({ ...none, mine: 3 }, 10, most)).toBe('share');
    expect(may({ ...none, mineBytes: 45 }, 10, most)).toBe('share');
  });
});

describe('what the log keeps', () => {
  it('drops kinds and fields nobody listed', () => {
    expect(clean([{ kind: 'smooth', t: 1, ms: 5, name: 'Ann' }, { kind: 'typed', text: 'x' }, null, { kind: 'constructor' }])).toEqual([{ t: 1, kind: 'smooth', ms: 5 }]);
  });
  it('takes addresses and room codes out of errors', () => {
    const [line] = clean([{ kind: 'error', t: 0, text: 'at https://game.example/a.js?room=ABCDE#x 192.0.2.7 failed\u202e 2001:db8::1:2:3' }]);
    expect(line!.text).not.toMatch(/ABCDE|192|2001|\u202e/);
    expect(line!.text).toContain('https://game.example/a.js');
  });
  it('takes a game\'s own kinds, and no wrong types', () => {
    const kinds = { ...KINDS, match: { map: 'number', won: 'yes', mode: 'word' } } as const;
    expect(clean([{ kind: 'match', t: 2, map: '1', won: true, mode: 'x'.repeat(99) }], kinds)).toEqual([{ t: 2, kind: 'match', won: true, mode: 'x'.repeat(24) }]);
    expect(() => serve({ log: { kinds: { error: {} } } })).toThrow(/already/);
  });
});

describe('the board', () => {
  const options = boardOptions({ boards: { lap: { best: 'low', min: 1000, max: 9000 } }, replay: 10 });
  const good = { board: 'lap', name: ' Ann  B ', value: 2000, detail: [1, 2.5], replay: true };
  it('takes a good entry and says what is wrong with a bad one', () => {
    expect(checkEntry(good, options)).toEqual({ board: 'lap', name: 'Ann B', key: 'ann b', value: 2000, low: true, detail: '[1,2.5]', replay: true });
    for (const [more, why] of [[{ board: 'toString' }, 'board'], [{ name: 'x' }, 'name'], [{ value: 999 }, 'value'], [{ value: 2000.5 }, 'value'], [{ value: '2000' }, 'value'],
      [{ detail: 'hi' }, 'detail'], [{ detail: { a: 'hi' } }, 'detail'], [{ detail: Array(9).fill(1) }, 'detail']] as const) expect(checkEntry({ ...good, ...more }, options)).toBe(why);
    expect(checkEntry(null, options)).toBe('body');
  });
  it('filters names without hitting innocent ones', () => {
    for (const name of ['Grape', 'class act', 'Νίκος', 'Peacock', "O'Neil"]) expect(cleanName(name)).toBe(name);
    for (const name of ['sh1t', 'f u c k', 'ΜΑΛΑΚΑΣ', 'a', 'a\u202eb', '<b>x</b>', 'x'.repeat(17), 5]) expect(cleanName(name)).toBeUndefined();
    expect(nameKey('ANN')).toBe('ann');
  });
  it('refuses options that cannot work', () => {
    expect(() => serve({ board: { replay: 3e6 } })).toThrow(/2 MB/);
    expect(() => serve({ party: { most: 99 } })).toThrow(/16/);
  });
});

describe('the relay', () => {
  const most = relayLimits(), key = 'game';
  const env = { TURN_KEY_ID: key, TURN_KEY_SECRET: 'mock', TURN_WATCH_TOKEN: 'mock', TURN_DELETE_TOKEN: 'mock', CF_ACCOUNT_ID: 'account' };
  const at = (month = 0, day = 0) => counted(undefined, key, { month, day }, now, most);
  const report = (month: unknown, day: unknown) => Response.json({ data: { viewer: { accounts: [{ month: [{ sum: { egressBytes: month } }], day: [{ sum: { egressBytes: day } }] }] } } });
  it('needs a fresh count of this key, below both limits', () => {
    expect(reserve(undefined, key, 1, now, most)).toBeUndefined();
    expect(reserve(at(), 'other', 1, now, most)).toBeUndefined();
    expect(reserve(at(), key, 1, now + STALE, most)).toBeUndefined();
    expect(reserve(at(most.month), key, 1, now, most)).toBeUndefined();
    expect(reserve(at(0, most.day), key, 1, now, most)).toBeUndefined();
    expect(reserve(at(most.month - 1, most.day - 1), key, 1, now, most)).toBeTruthy();
  });
  it('gives only so many a day, a share and a month', () => {
    let s = at(), given = 0;
    const take = (share: number, when: number) => { const next = reserve(s, key, share, when, most); if (next) { s = next; given++; } return !!next; };
    for (let i = 0; i < 100; i++) take(1, now);
    expect(given).toBe(most.grantsShare);
    for (let i = 0; i < 1000; i++) take(2 + (i % 50), now);
    expect(given).toBe(most.grants);
    for (let day = 1; day < 12; day++) {
      s = counted(s, key, { month: 0, day: 0 }, now + day * DAY, most);
      for (let i = 0; i < 400; i++) take(i % 60, now + day * DAY);
    }
    expect(given).toBe(most.grantsMonth);
    s = counted(s, key, { month: 0, day: 0 }, now + 31 * DAY, most);
    expect(take(1, now + 31 * DAY)).toBe(true);
  });
  it('takes no count for a count that is none', async () => {
    for (const n of [null, -1, '0']) await expect(used(env, async () => report(n, 0))).rejects.toThrow();
    await expect(used(env, async () => Response.json({ errors: [{}] }))).rejects.toThrow();
  });
  it('deletes the key at the end, and stays stopped when the usage falls', async () => {
    const get = vi.fn().mockResolvedValueOnce(report(most.end, 0)).mockResolvedValueOnce(new Response());
    await watch(env, { relayCounted: () => { throw new Error('no store'); }, relayReserve: () => false }, most, get, now).catch(() => {});
    expect(get).toHaveBeenLastCalledWith(expect.stringMatching(/turn_keys\/game$/), expect.objectContaining({ method: 'DELETE' }));
    const s: RelayState = counted(at(0, most.endDay), key, { month: 0, day: 0 }, now + 1, most);
    expect(s.stopped).toBe(true);
    expect(counted(s, 'new key', { month: 0, day: 0 }, now + 2, most).stopped).toBe(false);
  });
  it('reserves before it asks for access, and asks for a short one', async () => {
    const order: string[] = [], server = { username: 'u', credential: 'c', urls: ['turn:relay:3478?transport=udp', 'stun:other'] };
    const get = vi.fn(async () => { order.push('ask'); return Response.json({ iceServers: [server] }); });
    const store = (yes: boolean) => ({ relayCounted: () => false, relayReserve: () => { order.push('reserve'); return yes; } });
    expect(await hand({}, store(true), 1, most, get)).toEqual([]);
    expect(await hand(env, store(false), 1, most, get)).toEqual([]);
    expect(get).not.toHaveBeenCalled();
    order.length = 0;
    expect(await hand(env, store(true), 1, most, get)).toEqual([{ ...server, urls: [server.urls[0]] }]);
    expect(order).toEqual(['reserve', 'ask']);
    expect(JSON.parse((get.mock.calls[0] as unknown as [string, { body: string }])[1].body)).toEqual({ ttl: TTL });
  });
  it('fails shut without its bindings', async () => {
    const ask = req({ 'sec-fetch-site': 'same-origin' }, '/party/ice'), ok = { limit: async () => ({ success: true }) };
    const DESK = { getByName: () => { throw new Error('must not be asked'); } };
    for (const e of [{}, { DESK, EACH: ok }, { DESK, ALL: ok }] as Env[]) expect(await (await serve({ relay: true }).fetch(ask, e, ctx)).json()).toEqual({ iceServers: [] });
    expect(await (await serve().fetch(ask, { DESK, EACH: ok, ALL: ok }, ctx)).json()).toEqual({ iceServers: [] });
    expect((await serve({ relay: true }).fetch(req({}, '/party/ice'), {}, ctx)).status).toBe(403);
  });
});

describe('serve', () => {
  it('names a missing binding', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await serve({ party: true }).fetch(req({}, '/party/ws'), {}, ctx);
    expect(res.status).toBe(503);
    expect(await res.text()).toMatch(/PARTY.*wrangler\.jsonc/);
    quiet.mockRestore();
  });
  it('has no door for what is off, and gives files for the rest', async () => {
    const ASSETS = { fetch: async () => new Response('file') };
    for (const path of ['/log', '/board', '/party/ws', '/party/x']) expect((await serve().fetch(req({}, path), { ASSETS }, ctx)).status).toBe(404);
    expect(await (await serve().fetch(req({}, '/play'), { ASSETS }, ctx)).text()).toBe('file');
  });
  it('gives parts of a film', async () => {
    const of = (range: string) => part(req({ range }), new Response('0123456789'));
    expect(await (await of('bytes=2-4')).text()).toBe('234');
    expect((await of('bytes=-3')).headers.get('content-range')).toBe('bytes 7-9/10');
    expect((await of('bytes=20-')).status).toBe(416);
  });
});
