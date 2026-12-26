import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { PadKeys } from '../src/ui/focus.ts';
import { BASICS, CHECKS, oneOf, store, within, type Basics, type Store } from '../src/ui/store.ts';

let kept: Map<string, string>;
beforeEach(() => {
  kept = new Map();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
});
afterEach(() => void vi.unstubAllGlobals());

test('settings are remembered, and what is broken falls back one by one', () => {
  store('a', { ...BASICS }, CHECKS).set('look', 2);
  expect(store('a', { ...BASICS }, CHECKS).now.look).toBe(2);
  kept.set('a', JSON.stringify({ flip: 'yes', look: 99, sounds: 'loud', music: 0.25, extra: 1 }));
  expect(store('a', { ...BASICS }, CHECKS).now).toEqual({ ...BASICS, look: 3, music: 0.25 });
  kept.set('a', '{not json');
  expect(store('a', { ...BASICS }, CHECKS).now).toEqual(BASICS);
});

test('only a real change is told, and only what is known is taken', () => {
  const s = store('b', { n: 1, side: 'left' as 'left' | 'right' }, { n: within(0, 5), side: oneOf('left', 'right') });
  const heard: unknown[] = [];
  const off = s.on((now, changed) => heard.push([changed, { ...now }]));
  s.set('n', 1);
  s.set('n', 9);
  s.set('n', NaN);
  off();
  s.set('n', 2);
  expect(heard).toEqual([[undefined, { n: 1, side: 'left' }], ['n', { n: 5, side: 'left' }]]);
  expect(() => s.set('m' as 'n', 1)).toThrow(/has no "m"/);
  s.reset();
  expect(s.now.n).toBe(1);
});

test('a browser that forbids storage does not stop the game', () => {
  vi.stubGlobal('localStorage', { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } });
  const s = store('c', { n: 1 });
  s.set('n', 2);
  expect(s.now.n).toBe(2);
});

const pad = (down: number[], axes = [0, 0]) => [{ connected: true, mapping: 'standard', axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i) })) }] as unknown as Gamepad[];
test('a held direction repeats and a held button does not', () => {
  const keys = new PadKeys(), told: string[] = [];
  const read = (t: number, pads: Gamepad[]) => keys.read(t, (k) => told.push(`${t} ${k}`), pads);
  read(0, pad([0, 13]));
  read(300, pad([0, 13]));
  read(410, pad([0, 13]));
  read(450, pad([0], [0, 0.9]));
  read(530, pad([0], [0, 0.9]));
  read(600, pad([]));
  read(610, pad([0]));
  expect(told).toEqual(['0 yes', '0 down', '410 down', '530 down', '610 yes']);
});

test('settings of the game\'s own go with the basic ones, also into the menu', () => {
  const own = store('d', { ...BASICS, best: 0 }, { ...CHECKS, best: within(0, 1e6) });
  own.set('best', 3);
  // The menu asks for a store of the basics. That this compiles is the test.
  const menu: Store<Basics> = own;
  expect([menu.now.look, own.now.best]).toEqual([1, 3]);
});
