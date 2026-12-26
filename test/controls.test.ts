import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Controls, buttons } from '../src/play/index.ts';

const B = buttons({ jump: { keys: ['Space'] }, use: { keys: ['KeyE'] } });
let page: EventTarget, surface: EventTarget & { style: object };
const key = (type: string, code: string, more = {}) => {
  const e = Object.assign(new Event(type, { cancelable: true }), { code, repeat: false, metaKey: false, ctrlKey: false, altKey: false, ...more });
  page.dispatchEvent(e);
  return e;
};
beforeEach(() => {
  page = new EventTarget();
  surface = Object.assign(new EventTarget(), { style: {} });
  const document = Object.assign(new EventTarget(), {
    pointerLockElement: null as unknown, hasFocus: () => false, exitPointerLock() { this.pointerLockElement = null; this.dispatchEvent(new Event('pointerlockchange')); },
  });
  vi.stubGlobal('window', page);
  vi.stubGlobal('document', document);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('navigator', { getGamepads: () => [] });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => vi.unstubAllGlobals());

const caught = () => { (document as { pointerLockElement: unknown }).pointerLockElement = surface; };

test('keys are the game\'s while one plays, or when it says so', () => {
  const controls = new Controls(surface as unknown as HTMLElement, B), said: string[] = [];
  controls.onButton = (name, down) => { if (down) said.push(name); };
  // A menu: the page keeps its keys.
  expect(key('keydown', 'KeyE').defaultPrevented).toBe(false);
  // At a table the mouse is free.
  let menu = false;
  controls.owns = () => !menu;
  expect(key('keydown', 'KeyE').defaultPrevented).toBe(true);
  key('keyup', 'KeyE');
  expect(key('keydown', 'Tab').defaultPrevented).toBe(true);
  // Copying a code is the page's.
  expect(key('keydown', 'KeyE', { ctrlKey: true }).defaultPrevented).toBe(false);
  key('keydown', 'Space');
  key('keyup', 'Space');
  expect(said).toEqual(['use', 'jump']);
  // Standing up does not jump because of a Space before.
  caught();
  expect(controls.read().buttons).toBe(0);
  menu = true;
  expect(key('keydown', 'KeyE').defaultPrevented).toBe(false);
  controls.dispose();
});

test('it knows what the player has tried', () => {
  const controls = new Controls(surface as unknown as HTMLElement, B);
  caught();
  controls.read();
  expect(controls.tried).toEqual({ walk: false, look: false });
  key('keydown', 'KeyW');
  controls.read();
  expect(controls.tried).toEqual({ walk: true, look: false });
  const move = Object.assign(new Event('mousemove'), { movementX: 12, movementY: 0 });
  for (const at of [page, document]) at.dispatchEvent(move);
  expect(controls.tried.look).toBe(true);
  controls.dispose();
});
