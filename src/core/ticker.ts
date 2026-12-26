/** Milliseconds between two looks while pictures come. */
const IDLE = 40;

/**
 * A steady clock that keeps running when the tab is hidden, so a host can switch tabs. `onTick` may say whether it was needed (`false`
 * if not): while pictures come it hardly is, and then the clock only looks in now and then, as each call costs a weak machine time.
 */
export function startTicker(everyMs: number, onTick: () => boolean | void): () => void {
  let idle = false, needed = 0, since = performance.now(), stopped = false;
  let spare: ReturnType<typeof setInterval> | undefined;
  let worker: Worker | undefined;
  // A page opened from the disk throws here, where other pages hear of it later.
  try { worker = new Worker(new URL('./ticker.worker.js', import.meta.url), { type: 'module' }); } catch { /* The page's own timer has to do. */ }
  const send = (ms: number) => {
    if (worker && spare === undefined) return worker.postMessage(ms);
    clearInterval(spare);
    spare = setInterval(look, ms);
  };
  const pace = (slow: boolean) => {
    if (slow !== idle) send(slow ? IDLE : everyMs);
    idle = slow;
    needed = 0;
    since = performance.now();
  };
  function look(): void {
    if (stopped) return;
    if (onTick() !== false) needed++;
    // One late picture is no reason to hurry, a machine that draws too few is.
    if (idle && needed > 2) pace(false);
    else if (performance.now() - since >= 1000) pace(needed <= (idle ? 2 : 100 / everyMs));
  }
  const seen = () => { if (document.hidden) pace(false); };
  if (worker) worker.onmessage = look;
  // The site's rules forbid workers, or the file is missing: a timer of the page is slow in a hidden tab, but better than none.
  if (worker) worker.onerror = () => { if (spare === undefined && !stopped) spare = setInterval(look, idle ? IDLE : everyMs); };
  send(everyMs);
  document.addEventListener('visibilitychange', seen);
  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', seen);
    worker?.terminate();
    clearInterval(spare);
  };
}
