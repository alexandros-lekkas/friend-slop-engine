import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Room, type RoomOptions } from '../src/party/room.ts';
import type { Rules } from '../src/party/types.ts';

const rules: Rules = { create: () => { throw new Error('nobody hosts here'); }, predict: () => undefined };

/** A server that is not there: every socket closes at once. */
class Dead {
  readyState = 3;
  onclose?: (e: { code: number }) => void;
  constructor() { queueMicrotask(() => this.onclose?.({ code: 1006 })); }
  close(): void { /* It is closed. */ }
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', Dead);
  vi.stubGlobal('location', new URL('http://localhost/'));
  vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
  vi.stubGlobal('addEventListener', () => undefined);
  vi.stubGlobal('removeEventListener', () => undefined);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

async function gaveUp(options?: RoomOptions): Promise<number> {
  const from = performance.now();
  let after = 0;
  Room.create(rules, { name: 'Ann', look: 0 }, { start: () => undefined, closed: (_why, kind) => { expect(kind).toBe('offline'); after = performance.now() - from; } }, options);
  await vi.advanceTimersByTimeAsync(60_000);
  return after;
}

test('without a server a room gives up, as soon as the game wants', async () => {
  const usual = await gaveUp(), soon = await gaveUp({ patience: 4000 });
  expect(usual).toBeGreaterThan(29_000);
  expect(usual).toBeLessThan(32_000);
  expect(soon).toBeGreaterThan(3900);
  expect(soon).toBeLessThan(5000);
});

test('one can turn round while still at the door', async () => {
  const said: string[] = [];
  const on = { start: () => said.push('start'), closed: (why: string, kind: string) => said.push(kind + why) };
  for (const room of [Room.create(rules, { name: 'Ann', look: 0 }, on), Room.join('ABCDE', rules, { name: 'Ann', look: 0 }, on)]) {
    await vi.advanceTimersByTimeAsync(700);
    room.close();
    room.close();
  }
  await vi.advanceTimersByTimeAsync(60_000);
  expect(said).toEqual(['left', 'left']);
});
