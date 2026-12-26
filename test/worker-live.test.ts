// The template on Cloudflare's own runtime, on this machine. Slow, and it needs a build, so it runs only when asked:
//   npm run build && LIVE=1 npx vitest run test/worker-live.test.ts
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';

const root = resolve(import.meta.dirname, '..'), KEY = 'only for this test';
let dir: string, site: string, server: ChildProcess, said = '';

type Said = { t: string; [k: string]: unknown };
class Client {
  heard: Said[] = [];
  code?: number;
  private ws: WebSocket;
  constructor(query: string, origin = site) {
    this.ws = new WebSocket(`${site.replace('http', 'ws')}/party/ws?${query}`, { origin });
    this.ws.on('message', (m) => { const text = String(m); this.heard.push(text === 'pong' ? { t: 'pong' } : JSON.parse(text) as Said); });
    this.ws.on('close', (code) => { this.code = code; });
    this.ws.on('unexpected-response', (_q, r) => { this.code = r.statusCode; });
    this.ws.on('error', () => {});
  }
  say(m: object | string) { this.ws.send(typeof m === 'string' ? m : JSON.stringify(m)); }
  close(code = 1000) { this.ws.close(code); }
  /** The line is cut, with no goodbye. */
  cut() { this.ws.terminate(); }
  /** Takes the next message of this kind, whether it came already or not. */
  async next(t: string, also: (m: Said) => boolean = () => true): Promise<Said> {
    return until(() => { const i = this.heard.findIndex((m) => m.t === t && also(m)); return i < 0 ? undefined : this.heard.splice(i, 1)[0]; }, `${t}, had ${JSON.stringify(this.heard)}`);
  }
}
async function until<T>(f: () => T | undefined, what: string, ms = 12_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) { const v = f(); if (v !== undefined) return v; }
  throw new Error(`Waited for ${what}\n${said.slice(-2000)}`);
}
const post = (path: string, body: BodyInit, headers: Record<string, string> = {}) => fetch(site + path, { method: 'POST', body, headers: { origin: site, 'sec-fetch-site': 'same-origin', ...headers } });

describe.skipIf(!process.env.LIVE)('on workerd', () => {
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'worker-live-'));
    mkdirSync(join(dir, 'dist'));
    mkdirSync(join(dir, 'node_modules'));
    const { name } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name: string };
    symlinkSync(process.env.PACKAGE ?? root, join(dir, 'node_modules', name));
    writeFileSync(join(dir, 'dist/index.html'), 'the game');
    writeFileSync(join(dir, '.dev.vars'), `DESK_KEY="${KEY}"`);
    const template = (file: string) => readFileSync(join(root, 'templates/cloudflare', file), 'utf8');
    writeFileSync(join(dir, 'wrangler.jsonc'), template('wrangler.jsonc').replaceAll('__NAME__', 'worker-live'));
    writeFileSync(join(dir, 'worker.js'), template('worker.js').replace('relay: false', 'relay: true').replace('log: false', "log: { kinds: { match: { won: 'yes' } } }")
      .replace('board: false', "board: { boards: { main: { best: 'high' }, lap: { best: 'low' } }, replay: 100_000 }"));
    const port = await new Promise<number>((done) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => done(port)); }); });
    site = `http://127.0.0.1:${port}`;
    server = spawn(process.execPath, [join(root, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--local', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', '0', '--show-interactive-dev-session=false'],
      { cwd: dir, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    server.stdout!.on('data', (d) => { said += d; });
    server.stderr!.on('data', (d) => { said += d; });
    await until(() => (/Ready on/.test(said) ? true : server.exitCode !== null ? (() => { throw new Error(said); })() : undefined), 'wrangler', 50_000);
  }, 55_000);
  afterAll(async () => {
    if (server && server.exitCode === null) { server.kill('SIGINT'); await new Promise((r) => { server.once('exit', r); setTimeout(r, 5000); }); }
    if (dir) rmSync(dir, { recursive: true, force: true });
  }, 10_000);

  it('gives files, and nobody a relay without its secrets', async () => {
    expect(await (await fetch(site)).text()).toBe('the game');
    expect(await (await fetch(`${site}/party/ice`, { headers: { 'sec-fetch-site': 'same-origin' } })).json()).toEqual({ iceServers: [] });
  });
  it('runs a room: join, signal, host leaves, another takes over, the seat comes back', async () => {
    const a = new Client('room=ABCDE&new=1'), hiA = await a.next('hi');
    expect(hiA).toMatchObject({ seat: 0, host: 0, epoch: 1 });
    const b = new Client('room=ABCDE'), hiB = await b.next('hi');
    expect(hiB).toMatchObject({ seat: 1, host: 0 });
    await a.next('seats', (m) => (m.here as unknown[]).length === 2);
    b.say({ t: 'signal', to: 0, line: 'x1', data: { sdp: { type: 'offer', sdp: 'v=0' } } });
    expect(await a.next('signal')).toEqual({ t: 'signal', from: 1, line: 'x1', data: { sdp: { type: 'offer', sdp: 'v=0' } } });
    a.say({ t: 'signal', to: 1, line: 'x1', data: { sdp: { type: 'answer', sdp: 'v=0' } } });
    expect(await b.next('signal')).toMatchObject({ from: 0 });
    a.say('ping');
    await a.next('pong');
    // A goodbye: at once. A cut line: after the grace, which is an alarm.
    a.close();
    expect(await b.next('seats', (m) => m.host === 1)).toMatchObject({ epoch: 2 });
    const again = new Client(`room=ABCDE&token=${hiA.token as string}`);
    expect(await again.next('hi')).toMatchObject({ seat: 0, host: 1, epoch: 2, token: hiA.token });
    b.cut();
    expect(await again.next('seats', (m) => m.host === 0)).toMatchObject({ epoch: 3, here: [[0, 1]] });
    // The same seat in a second tab shows the first one out, and only that.
    const twin = new Client(`room=ABCDE&token=${hiA.token as string}`);
    expect(await twin.next('hi')).toMatchObject({ seat: 0, host: 0 });
    await until(() => (again.code === 4401 ? true : undefined), 'the first tab to close');
    const c = new Client('room=ABCDE');
    expect(await c.next('hi')).toMatchObject({ seat: 2, host: 0, epoch: 3 });
    twin.close();
    c.close();
  }, 40_000);
  it('keeps seats and host over a sleep', async () => {
    const a = new Client('room=SLEEP&new=1'), hi = await a.next('hi'), b = new Client('room=SLEEP');
    await b.next('hi');
    await new Promise((r) => setTimeout(r, 12_000)); // Workerd puts a quiet object away after ten seconds.
    b.say({ t: 'signal', to: 0, line: 'x', data: { candidate: null } });
    expect(await a.next('signal')).toMatchObject({ from: 1 });
    a.close();
    expect(await b.next('seats', (m) => m.host === 1)).toMatchObject({ epoch: (hi.epoch as number) + 1 });
    b.close();
  }, 40_000);
  it('says why somebody may not come in', async () => {
    const none = new Client('room=ZZZZZ');
    expect(await none.next('no')).toEqual({ t: 'no', why: 'none' });
    await until(() => (none.code === 4404 ? true : undefined), 'the close');
    const other = new Client('room=ABCDE&new=1', 'https://evil.example');
    expect(await until(() => other.code, 'the refusal')).toBe(403);
    const bad = new Client('room=nope!&new=1');
    expect(await until(() => bad.code, 'the refusal')).toBe(400);
  });

  it('keeps a leaderboard', async () => {
    const submit = async (body: object) => (await post('/board', JSON.stringify({ board: 'lap', ...body }))).json() as Promise<{ rank?: number; improved?: boolean; replay?: string; refused?: string; value?: number }>;
    expect(await submit({ name: 'Ann', value: 300 })).toEqual({ value: 300, improved: true, rank: 1 });
    expect(await submit({ name: 'Bob', value: 200, detail: [1, 2] })).toMatchObject({ rank: 1 });
    expect(await submit({ name: 'ANN', value: 400 })).toEqual({ value: 300, improved: false, rank: 2 });
    const c = await submit({ name: 'Cleo', value: 250, replay: true });
    expect(c).toMatchObject({ rank: 2, improved: true });
    expect(await submit({ name: 'Cleo', value: -1 })).toEqual({ refused: 'value' });
    const list = async (q: string) => (await fetch(`${site}/board?board=lap&${q}`)).json() as Promise<{ rank?: number; rows: { name: string; rank: number; replay?: string }[] }>;
    expect((await list('top=10')).rows).toEqual([{ rank: 1, name: 'Bob', value: 200, detail: [1, 2] }, { rank: 2, name: 'Cleo', value: 250 }, { rank: 3, name: 'Ann', value: 300 }]);
    const tape = new Uint8Array([1, 2, 3]);
    expect((await post(`/board?board=lap&name=Cleo&replay=${'0'.repeat(32)}`, tape)).status).toBe(404);
    expect((await post(`/board?board=lap&name=Cleo&replay=${c.replay}`, tape)).status).toBe(204);
    expect((await post(`/board?board=lap&name=Cleo&replay=${c.replay}`, tape)).status).toBe(404);
    expect((await post(`/board?board=lap&name=Cleo&replay=${c.replay}`, new Uint8Array(100_001))).status).toBe(413);
    expect(new Uint8Array(await (await fetch(`${site}/board?replay=${c.replay}`)).arrayBuffer())).toEqual(tape);
    const near = await list('around=cleo&each=1');
    expect(near.rank).toBe(2);
    expect(near.rows.map((r) => [r.rank, r.name, r.replay])).toEqual([[1, 'Bob', undefined], [2, 'Cleo', c.replay], [3, 'Ann', undefined]]);
    expect(await list('value=260&each=1')).toMatchObject({ rank: 3, rows: [{ rank: 2, name: 'Cleo' }, { rank: 3, name: 'Ann' }] });
    // Highest first on the other board.
    for (const [name, value] of [['Ann', 1], ['Bob', 9], ['Cleo', 0]] as const) await submit({ board: 'main', name, value });
    expect((await (await fetch(`${site}/board?board=main`)).json() as { rows: object[] }).rows).toEqual([{ rank: 1, name: 'Bob', value: 9 }, { rank: 2, name: 'Ann', value: 1 }, { rank: 3, name: 'Cleo', value: 0 }]);
    // The owner takes one off.
    const remove = (key: string) => fetch(`${site}/board?board=lap&name=Bob`, { method: 'DELETE', headers: { authorization: `Bearer ${key}` } });
    expect((await remove('wrong')).status).toBe(404);
    expect((await remove(KEY)).status).toBe(204);
    expect((await list('top=10')).rows.map((r) => r.name)).toEqual(['Cleo', 'Ann']);
  });
  it('keeps a log, for its owner only', async () => {
    const lines = [{ kind: 'match', t: 1, won: true, who: 'Ann' }, { kind: 'typed', text: 'secret' }];
    expect((await post('/log', JSON.stringify({ id: 'abcdef12', n: 0, lines }))).status).toBe(204);
    expect((await post('/log', '{}', { origin: 'https://evil.example' })).status).toBe(403);
    expect((await fetch(`${site}/log`)).status).toBe(404);
    const rows = await (await fetch(`${site}/log?days=1`, { headers: { authorization: `Bearer ${KEY}` } })).json() as { n: number; visit: string; test: number; body: string }[];
    expect(rows.map(({ visit, test, body }) => ({ visit, test, ...JSON.parse(body) as object }))).toEqual([{ visit: 'abcdef12', test: 0, n: 0, lines: [{ kind: 'match', t: 1, won: true }] }]);
    expect(await (await fetch(`${site}/log?since=${rows[0]!.n}`, { headers: { authorization: `Bearer ${KEY}` } })).json()).toEqual([]);
  });
});
