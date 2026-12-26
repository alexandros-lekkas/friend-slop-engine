import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { engine, packageName } from '../src/vite/index.ts';
import { lean } from '../src/vite/lean.ts';
import { headersFor, readHeaders, scriptHashes } from '../src/vite/policy.ts';

// In the repository and not in the system's temporary folder, so that `three` is found.
let root: string;
beforeAll(async () => {
  mkdirSync('.scratch', { recursive: true });
  root = mkdtempSync(join('.scratch', 'vite-'));
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, 'public'));
  writeFileSync(join(root, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  writeFileSync(join(root, 'public', 'long film.mp4'), 'x');
  writeFileSync(join(root, 'public', '_headers'), '/film/*\n  X-Mine: 1\n');
  writeFileSync(join(root, 'index.html'), '<!doctype html><html><head><title>x</title></head><body><script>window.early=1</script><script type="module" src="/src/main.js"></script></body></html>');
  writeFileSync(join(root, 'src', 'main.js'), 'document.title = "y";');
  await build({ root, logLevel: 'silent', plugins: [engine({ party: true, offline: { skip: /\.mp4$/ }, policy: { connect: ['https://api.example.com'] } })] });
}, 60000);
afterAll(() => rmSync(root, { recursive: true, force: true }));
const out = (f: string) => readFileSync(join(root, 'dist', f), 'utf8');

test('the build has the icon, and headers that fit the page', () => {
  expect(out('favicon.svg')).toContain('<svg');
  const headers = out('_headers'), hashes = scriptHashes(out('index.html'));
  expect(hashes).toHaveLength(2);
  for (const h of hashes) expect(headers).toContain(h);
  expect(headers).toContain('microphone=(self)');
  expect(headers).toContain('blob: https://api.example.com;');
  expect(headers).toContain('X-Mine: 1');
  const rules = readHeaders(headers);
  expect(rules.filter((r) => r.test('/assets/a-1.js')).flatMap((r) => r.headers.map(([n]) => n))).toContain('Cache-Control');
  expect(rules.filter((r) => r.test('/')).flatMap((r) => r.headers.map(([n]) => n))).not.toContain('Cache-Control');
});

test('without multiplayer there is no microphone', () => {
  expect(headersFor({ scripts: [], party: false, connect: [], base: '/', assets: 'assets' })).toContain('microphone=()');
});

test('the worker saves the page and the files, and serves them without a network', async () => {
  const code = out('sw.js');
  const files = JSON.parse(/const FILES = (.*);/.exec(code)![1]) as string[];
  expect(files).toContain('/');
  expect(files).toContain('/favicon.svg');
  expect(files.some((f) => /^\/assets\/.+\.js$/.test(f))).toBe(true);
  expect(files.join()).not.toMatch(/mp4|_headers|sw\.js/);

  const heard: Record<string, (e: unknown) => void> = {}, saved = new Map<string, string>();
  let online = true;
  const path = (r: string | { url: string }) => new URL(typeof r === 'string' ? r : r.url, 'http://game.test').pathname;
  const cache = { match: async (r: string) => saved.get(path(r)), addAll: async (l: { url: string }[]) => l.forEach((r) => saved.set(path(r), `saved ${path(r)}`)), keys: async () => [], delete: async () => true };
  class Request { url: string; constructor(url: string) { this.url = new URL(url, 'http://game.test').href; } }
  const fetched: string[] = [];
  vm.runInNewContext(code, {
    self: { addEventListener: (n: string, f: (e: unknown) => void) => { heard[n] = f; }, skipWaiting: async () => undefined, clients: { claim: async () => undefined } },
    caches: { open: async () => cache, keys: async () => [], match: cache.match }, URL, Request, location: { origin: 'http://game.test' }, setTimeout: () => 0,
    fetch: async (r: { url: string }) => { fetched.push(path(r)); if (!online) throw new Error('offline'); return `fresh ${path(r)}`; },
  });
  await new Promise<void>((done) => heard.install({ waitUntil: (p: Promise<void>) => void p.then(done) }));
  const ask = async (at: string, mode = 'cors') => {
    let answer: unknown = 'left to the browser';
    heard.fetch({ request: { url: `http://game.test${at}`, method: 'GET', mode, headers: new Map() }, respondWith: (a: unknown) => { answer = a; } });
    return await answer;
  };
  const asset = files.find((f) => f.startsWith('/assets/'))!;
  expect(await ask('/?test', 'navigate')).toBe('fresh /');
  expect(await ask(asset)).toBe(`saved ${asset}`);
  expect(fetched).not.toContain(asset);
  online = false;
  expect(await ask('/', 'navigate')).toBe('saved /');
  expect(await ask('/party/ice')).toBe('left to the browser');
});

test('the name comes from package.json', () => expect(packageName()).toBe(JSON.parse(readFileSync('package.json', 'utf8')).name));

/** Two exported functions, each calling one of its own: `keep` gives 7, `drop` gives 9. */
const wasm = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 127, 3, 5, 4, 0, 0, 0, 0, 7, 15, 2, 4, 107, 101, 101, 112, 0, 2, 4, 100, 114, 111, 112, 0, 3,
  10, 21, 4, 4, 0, 65, 7, 11, 4, 0, 65, 9, 11, 4, 0, 16, 0, 11, 4, 0, 16, 1, 11);
test('lean() empties what nothing reaches and leaves the rest working', async () => {
  const small = lean(wasm, [/^drop$/]);
  expect(small.length).toBeLessThan(wasm.length);
  const { instance } = await WebAssembly.instantiate(small);
  const { keep, drop } = instance.exports as Record<string, () => number>;
  expect(keep()).toBe(7);
  expect(drop).toThrow(/unreachable/);
  expect(() => lean(wasm, [/^gone$/])).toThrow(/nothing in it is called/);
});

// Last, because it builds the game above once more.
test('the relays are allowed, and their code kept for offline, only in a game that uses them', async () => {
  const peer = join(root, 'src', 'party');
  mkdirSync(peer);
  writeFileSync(join(peer, 'peer.js'), 'export const x = 1;');
  writeFileSync(join(root, 'src', 'main.js'), 'import("./party/peer.js").then((m) => { document.title = m.x; });');
  for (const party of [true, { server: false }, { server: false, relays: ['wss://mine.example.com'] }]) {
    const direct = party !== true, dist = join(root, 'dist');
    await build({ root, logLevel: 'silent', plugins: [engine({ party })] });
    const headers = readFileSync(join(dist, '_headers'), 'utf8');
    expect(headers.includes('wss://relay.primal.net')).toBe(direct && !('relays' in party));
    expect(headers.includes('wss://mine.example.com')).toBe(direct && 'relays' in party);
    expect(headers).toContain('microphone=(self)');
    expect(/assets\/peer-/.test(readFileSync(join(dist, 'sw.js'), 'utf8'))).toBe(direct);
  }
});
