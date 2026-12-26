import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';

const cli = resolve('bin/cli.js');
const own = JSON.parse(readFileSync('package.json', 'utf8')) as { name: string; version: string };
let temp: string;
beforeAll(() => { temp = mkdtempSync(join(tmpdir(), 'cli-')); });
afterAll(() => rmSync(temp, { recursive: true, force: true }));
const run = (cwd: string, ...args: string[]) => { const r = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' }); return { code: r.status, out: r.stdout, err: r.stderr }; };
const read = (...path: string[]) => readFileSync(join(temp, ...path), 'utf8');

test('a new game is whole and has its own name', () => {
  const { code, out } = run(temp, 'new', 'My Star Game', '--no-install', '--json');
  expect(code).toBe(0);
  expect((JSON.parse(out) as { files: string[] }).files).toEqual(expect.arrayContaining(['.gitignore', 'AGENTS.md', 'CLAUDE.md', 'index.html', 'src/rules.ts', 'test/rules.test.ts']));
  const pack = JSON.parse(read('My Star Game', 'package.json'));
  expect(pack.name).toBe('my-star-game');
  expect(pack.dependencies[own.name]).toBe(`https://github.com/alexandros-lekkas/friend-slop-engine/releases/download/v${own.version}/${own.name}.tgz`);
  expect(pack.dependencies.three).toBeTruthy();
  expect(Object.keys(pack.devDependencies)).toEqual(expect.arrayContaining(['playwright-core', 'typescript', 'vite', 'vitest']));
  expect(read('My Star Game', 'index.html')).toContain('<title>My Star Game</title>');
  expect(read('My Star Game', 'CLAUDE.md')).toBe(read('My Star Game', 'AGENTS.md'));
  expect(lstatSync(join(temp, 'My Star Game', 'CLAUDE.md')).isSymbolicLink()).toBe(true);
  for (const f of ['index.html', 'src/main.ts', 'AGENTS.md', 'package.json']) expect(read('My Star Game', f)).not.toMatch(/\{\{|__NAME__/);
  const again = run(temp, 'new', 'My Star Game', '--no-install');
  expect(again.code).toBe(1);
  expect(again.err).toMatch(/not empty/);
});

test('--engine takes a local package, from wherever it is', () => {
  expect(run(temp, 'new', 'local', '--no-install', '--engine', './engine.tgz').code).toBe(0);
  expect(JSON.parse(read('local', 'package.json')).dependencies[own.name]).toBe(`file:${join(temp, 'engine.tgz')}`);
});

test('adding a part later gives the same as asking for it at once', () => {
  run(temp, 'new', 'one', '--no-install', '--party', '--cloudflare');
  mkdirSync(join(temp, 'two'));
  run(join(temp, 'two'), 'new', 'one', '--no-install');
  const game = join(temp, 'two', 'one');
  expect(run(game, 'add', 'party').code).toBe(0);
  expect(run(game, 'add', 'cloudflare').code).toBe(0);
  for (const f of ['src/start.ts', 'src/server.ts', 'src/main.ts', 'index.html', 'vite.config.ts', 'AGENTS.md', 'wrangler.jsonc', 'worker.js', '.gitignore']) expect(readFileSync(join(game, f), 'utf8'), f).toBe(read('one', f));
  expect(JSON.parse(readFileSync(join(game, 'package.json'), 'utf8')).scripts).toEqual(JSON.parse(read('one', 'package.json')).scripts);
  expect(run(game, 'add', 'party').out).toMatch(/there already/);
  // Friends alone need no server, and the Worker is one, whichever came first.
  run(temp, 'new', 'three', '--no-install', '--party');
  expect(read('three', 'src', 'server.ts')).toContain('server = false');
  expect(run(join(temp, 'three'), 'add', 'cloudflare').code).toBe(0);
  expect(read('three', 'src', 'server.ts')).toBe(read('one', 'src', 'server.ts'));
  expect(read('one', 'src', 'server.ts')).toContain('server = true');
}, 20000);

test('a file somebody changed is not overwritten', () => {
  run(temp, 'new', 'mine', '--no-install');
  const game = join(temp, 'mine');
  writeFileSync(join(game, 'src', 'start.ts'), '// mine\n');
  const no = run(game, 'add', 'party');
  expect(no.code).toBe(1);
  expect(no.err).toMatch(/src\/start\.ts[\s\S]*--keep/);
  expect(read('mine', 'vite.config.ts')).not.toContain('party:');
  expect(existsSync(join(game, 'src', 'party.css'))).toBe(false);
  expect(run(game, 'add', 'party', '--keep').code).toBe(0);
  expect(read('mine', 'src', 'start.ts')).toBe('// mine\n');
  expect(read('mine', 'vite.config.ts')).toContain('party: { server }');
});

test('mistakes are said in one line and end with 1', () => {
  for (const args of [['nope'], ['add', 'party'], ['new'], ['look', '--fast'], ['look', '--quality'], ['bench', '--without', 'trees']]) {
    const { code, err } = run(temp, ...args);
    expect(code, args.join(' ')).toBe(1);
    expect(err).not.toMatch(/\n\s+at /);
  }
  expect(JSON.parse(run(temp, 'look', '--json').out)).toMatchObject({ ok: false });
  expect(run(temp, 'help').out).toContain(own.version);
});

test('renaming says what it would do, and does it only with --write', () => {
  const copy = join(temp, 'copy');
  mkdirSync(copy);
  for (const f of ['package.json', 'templates', 'bin']) cpSync(f, join(copy, f), { recursive: true });
  const rename = (...args: string[]) => spawnSync(process.execPath, ['tools/rename.mjs', ...args, '--root', copy], { encoding: 'utf8' });
  const before = read('copy', 'package.json');
  const dry = rename('other-name');
  expect(dry.stdout).toMatch(/package\.json[\s\S]*Nothing was written/);
  expect(read('copy', 'package.json')).toBe(before);
  expect(rename('Not A Name').status).toBe(1);
  expect(rename('@me/other-name', '--write').status).toBe(0);
  const pack = JSON.parse(read('copy', 'package.json'));
  expect(pack.name).toBe('@me/other-name');
  expect(pack.bin['other-name']).toBe('bin/cli.js');
  expect(read('copy', 'templates', 'base', 'src', 'rules.ts')).toContain("from '@me/other-name'");
  expect(rename('last').stdout).toMatch(/@me\/other-name -> last: \d\d+ places/);
});

test('knows which of two versions is newer', async () => {
  const { newer } = await import('../bin/new.js' as string) as { newer(a: string, b: string): boolean };
  expect([newer('0.3.1', '0.3.0'), newer('0.10.0', '0.9.9'), newer('1.0.0', '0.9.9'), newer('0.3.0', '0.3.0'), newer('0.2.9', '0.3.0')]).toEqual([true, true, true, false, false]);
});
