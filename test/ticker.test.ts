import { afterEach, expect, it, vi } from 'vitest';
import { startTicker } from '../src/core/ticker.ts';

afterEach(() => vi.unstubAllGlobals());

it('looks in now and then while pictures come, and takes over at once when they stop', () => {
  const asked: number[] = [];
  let worker!: { onmessage(): void };
  let hidden = () => {};
  let now = 0, every = 10, needed = false, over = false;
  vi.stubGlobal('performance', { now: () => now });
  vi.stubGlobal('Worker', class { constructor() { worker = this as never; } onmessage() {} postMessage(ms: number) { asked.push(every = ms); } terminate() { over = true; } });
  const page = { hidden: false, addEventListener: (_: string, f: () => void) => { hidden = f; }, removeEventListener() {} };
  vi.stubGlobal('document', page);
  const go = (ms: number) => { for (const end = now + ms; now < end;) { now += every; worker.onmessage(); } };
  const stop = startTicker(10, () => needed);
  go(1500);
  expect(asked).toEqual([10, 40]);
  // One late picture.
  needed = true; go(40); needed = false; go(3000);
  expect(asked).toEqual([10, 40]);
  // No more pictures: at full pace within an eighth of a second, and for as long as it lasts.
  needed = true; go(120);
  expect(asked).toEqual([10, 40, 10]);
  go(5000);
  expect(asked).toEqual([10, 40, 10]);
  needed = false; go(1100);
  expect(asked).toEqual([10, 40, 10, 40]);
  page.hidden = true;
  hidden();
  expect(asked).toEqual([10, 40, 10, 40, 10]);
  stop();
  expect(over).toBe(true);
});

it('goes on with a timer of the page where a worker cannot be made', () => {
  vi.useFakeTimers();
  vi.stubGlobal('Worker', class { constructor() { throw new DOMException('from the disk', 'SecurityError'); } });
  vi.stubGlobal('document', { hidden: false, addEventListener() {}, removeEventListener() {} });
  let ticks = 0;
  const stop = startTicker(10, () => { ticks++; });
  vi.advanceTimersByTime(100);
  stop();
  vi.advanceTimersByTime(100);
  vi.useRealTimers();
  expect(ticks).toBe(10);
});
