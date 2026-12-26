import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { Loud, PIECE, Whole, cut } from '../src/party/link.ts';
import { cleanCode, cleanName, isCode, newCode } from '../src/party/names.ts';
import { Mouth, placed } from '../src/party/voice.ts';
import * as party from '../src/party/index.ts';

test('a long text goes in pieces and comes out whole', () => {
  const whole = new Whole();
  for (const text of ['', '+', 'x'.repeat(PIECE), 'αβγ😀'.repeat(20_000), 'a' + '😀'.repeat(30_000)]) {
    const pieces = cut(text), got = pieces.map((p) => whole.add(p));
    expect(pieces.every((p) => new TextEncoder().encode(p).length <= 61_000)).toBe(true);
    expect(pieces.every((p) => p.isWellFormed())).toBe(true);
    expect(got.at(-1)).toBe(text);
    expect(got.slice(0, -1).every((x) => x === undefined)).toBe(true);
  }
  expect(new Whole().add('?')).toBe(false);
  expect(new Whole().add('+' + 'x'.repeat(PIECE + 1))).toBe(false);
  const greedy = new Whole();
  expect(Array.from({ length: 500 }, () => greedy.add('+' + 'x'.repeat(PIECE))).includes(false)).toBe(true);
});

test('a clump after a freeze is fine, a stream without end is not', () => {
  const clump = new Loud(), flood = new Loud();
  expect(Array.from({ length: 3000 }, () => clump.ok(0)).every(Boolean)).toBe(true);
  expect(clump.ok(5000)).toBe(true);
  expect(Array.from({ length: 3000 }, (_, i) => flood.ok(i)).every(Boolean)).toBe(false);
});

test('codes and names', () => {
  for (let i = 0; i < 50; i++) expect(isCode(newCode())).toBe(true);
  expect(cleanCode(' ab-cdeF')).toBe('ABCDE');
  expect(isCode('ABCDO')).toBe(false);
  expect(cleanName('  Ann \n\u202e Lee ')).toBe('Ann Lee');
  expect(cleanName('😀'.repeat(20))).toBe('😀'.repeat(14));
  expect(cleanName({})).toBe('Nobody');
});

test('voices come from the right side and fade', () => {
  const at = (x: number, z: number, y = 0, yaw = 0) => ({ id: 0, x, y, z, vx: 0, vy: 0, vz: 0, yaw, pitch: 0 });
  // Yaw 0 looks along +z, so right is -x.
  expect(placed(at(0, 0), at(-5, 0)).pan).toBeGreaterThan(0.5);
  expect(placed(at(0, 0, 0, Math.PI / 2), at(0, 5)).pan).toBeGreaterThan(0.5);
  expect(placed(at(0, 0), at(0, 2)).gain).toBe(1);
  expect(placed(at(0, 0), at(0, 22)).gain).toBe(0);
  expect(placed(at(0, 0), at(0, 5, 6)).gain).toBeLessThan(placed(at(0, 0), at(0, 8)).gain);
});

test('speech is told from a fan', () => {
  const m = new Mouth();
  const wave = (loud: number) => Float32Array.from({ length: 1024 }, (_, i) => Math.sin(i) * loud);
  for (let t = 1; t < 700; t++) m.hear(wave(0.012), t * 16);
  expect(m.talking).toBe(false);
  m.hear(wave(0.2), 11_300);
  expect(m.talking).toBe(true);
  for (let t = 0; t < 40; t++) m.hear(wave(0.012), 11_320 + t * 16);
  expect(m.talking).toBe(false);
});

test('the light part knows nothing of networks', () => {
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const [, to] of readFileSync(new URL(`../src/party/${file}`, import.meta.url), 'utf8').matchAll(/from '\.\/([\w.]+)'/g)) walk(to);
  };
  walk('light.ts');
  expect([...seen].sort()).toEqual(['light.ts', 'playback.ts', 'session.ts', 'solo.ts', 'types.ts', 'wire.ts']);
  expect(Object.keys(party).sort()).toEqual(['GuestSession', 'HostSession', 'Room', 'Voice', 'askIce', 'cleanCode', 'cleanName', 'newCode', 'solo']);
});
