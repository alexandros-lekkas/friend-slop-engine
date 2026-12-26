import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { Board, cardOf, describe as describeNav, framesOf } from '../src/cloud/index.ts';
// @ts-expect-error plain JavaScript, copied into games as it is
import { choose, keep } from '../templates/cloudflare/keep.mjs';

afterEach(() => vi.unstubAllGlobals());
const nav = (userAgent: string, maxTouchPoints = 0) => ({ userAgent, maxTouchPoints });

it('tells devices apart in a few words', () => {
  expect(describeNav(nav('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605 Version/19.0 Mobile/15E148 Safari/604.1', 5))).toEqual({ device: 'phone', os: 'ios', browser: 'safari', version: 19 });
  expect(describeNav(nav('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0'))).toEqual({ device: 'desktop', os: 'windows', browser: 'edge', version: 143 });
  expect(describeNav(nav('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/19.0 Safari/605', 5))).toMatchObject({ device: 'tablet', os: 'ios' });
});
it('says only the family of a card', () => {
  expect(cardOf('ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Laptop GPU (0x2820) Direct3D11)')).toBe('RTX 40');
  expect(cardOf('Adreno (TM) 740')).toBe('Adreno 700');
  expect(cardOf('ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro)')).toBe('Apple M3');
  expect(cardOf('ANGLE (AMD, AMD Radeon RX 6700 XT)')).toBe('RX 6000');
  expect(cardOf('Intel(R) UHD Graphics 620')).toBe('UHD');
  expect(cardOf('Google SwiftShader')).toBe('software');
  expect(cardOf('Something')).toBe('unknown');
});
it('sums up frames', () => expect(framesOf([...Array<number>(98).fill(10), 60, 300])).toEqual({ fps: 75, mid: 10, p99: 300, worst: 300, slow: 2 }));

it('sends the recording only when the board wants it', async () => {
  const asked: string[] = [];
  let answer: object = { value: 5, improved: true, rank: 1, replay: 'a'.repeat(32) };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => { asked.push(url); return url.includes('replay=') ? new Response(null, { status: 204 }) : Response.json(answer); }));
  const board = new Board('lap'), score = { name: 'Ann', value: 5, replay: new Uint8Array(3) };
  expect(await board.submit(score)).toEqual({ value: 5, improved: true, rank: 1, replayKept: true });
  expect(asked[1]).toBe(`/board?board=lap&name=Ann&replay=${'a'.repeat(32)}`);
  answer = { value: 5, improved: false };
  expect(await board.submit(score)).toEqual({ value: 5, improved: false, replayKept: false });
  expect(asked.length).toBe(3);
});
it('never throws when there is no board', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
  const board = new Board();
  expect(await board.submit({ name: 'Ann', value: 1 })).toEqual({ refused: 'offline' });
  expect(await board.top()).toEqual([]);
  expect(await board.replay('x')).toBeUndefined();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ refused: 'name' }, { status: 400 })));
  expect(await board.submit({ name: 'A', value: 1 })).toEqual({ refused: 'name' });
});

it('keeps the files of the last version for a day', async () => {
  const now = 1e12, hour = 3600_000;
  expect(choose({ 'a.js': 0, 'b.js': now + hour, 'old.js': now - 1, 'same.js': 0, '../x.js': 0 }, new Set(['same.js']), now)).toEqual([['a.js', now + 24 * hour], ['b.js', now + hour]]);
  const dir = mkdtempSync(join(tmpdir(), 'keep-'));
  try {
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'assets/new.js'), 'new');
    const get = async (url: URL) => (url.pathname === '/kept.json' ? Response.json({ 'a.js': 0, 'gone.js': 0 }) : url.pathname === '/assets/a.js' ? new Response('a') : new Response('', { status: 404 }));
    expect(await keep('https://game.example', dir, get, now)).toBe(1);
    expect(readdirSync(join(dir, 'assets')).sort()).toEqual(['a.js', 'new.js']);
    expect(JSON.parse(readFileSync(join(dir, 'kept.json'), 'utf8'))).toEqual({ 'new.js': 0, 'a.js': now + 24 * hour });
  } finally { rmSync(dir, { recursive: true }); }
});
