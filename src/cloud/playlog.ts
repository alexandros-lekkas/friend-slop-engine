// Tells the game's own Worker how it runs on this device: what kind of device, frame times, long stops, errors. Off unless a game calls it.
// Nothing in it knows anybody again: the number is made anew for each page and never kept, there is no cookie, no user agent, no exact
// graphics card, no address, and nothing that was typed. The game does not need it: refused once, or three times without an answer, it is quiet.

import { deviceOf as kindOf } from '../core/device.ts';

export interface PlaylogOptions {
  /** Marks this page as one of your own tests, which are kept apart. By itself: automated browsers and `?test` in the address. */
  test?: boolean;
  /** The version of the game, up to 24 letters, to compare before and after. */
  build?: string;
  /** `() => stage.stats`: adds draw calls, triangles and quality to the frame times. */
  stats?: () => { calls?: number; triangles?: number; pixels?: number; cpuMs?: number; gpuMs?: number; quality?: unknown };
  /** What the game is doing, in one word (`menu`, `match`), so that a slow menu and a slow match are told apart. */
  doing?: () => string;
  /** Default '/log'. */
  url?: string;
}
export interface Playlog {
  /** A line of the game's own. The Worker keeps only the kinds and fields named in `serve({ log: { kinds } })`. */
  note(kind: string, fields?: Record<string, unknown>): void;
  /** Sends now what has gathered. */
  send(): void;
  stop(): void;
}

/** Device, system and browser in a few words, from what the browser says of itself. */
export function describe(nav: { userAgent: string; maxTouchPoints: number; userAgentData?: { mobile?: boolean } }): { device: string; os: string; browser: string; version: number } {
  const { userAgent: agent, maxTouchPoints: touch } = nav, device = kindOf(nav);
  const os = /Android/.test(agent) ? 'android' : /iPhone|iPad|iPod/.test(agent) || (/Mac OS X/.test(agent) && touch > 1) ? 'ios'
    : /Windows/.test(agent) ? 'windows' : /CrOS/.test(agent) ? 'chromeos' : /Mac OS X/.test(agent) ? 'macos' : /Linux/.test(agent) ? 'linux' : 'other';
  // Most browsers also name the ones they come from, so the order matters.
  const found = ([['edge', /Edg\w*\/(\d+)/], ['opera', /OPR\/(\d+)/], ['samsung', /SamsungBrowser\/(\d+)/], ['firefox', /(?:Firefox|FxiOS)\/(\d+)/],
    ['chrome', /(?:Chrome|CriOS)\/(\d+)/], ['safari', /Version\/(\d+).*Safari/]] as const).map(([name, form]) => [name, form.exec(agent)?.[1]] as const).find(([, v]) => v);
  return { device, os, browser: found?.[0] ?? 'other', version: Number(found?.[1] ?? 0) };
}
/** The graphics card's family. The exact model, with all else, could tell one person from another. */
export function cardOf(name: string): string {
  if (/SwiftShader|llvmpipe|Basic Render|Software/i.test(name)) return 'software';
  // The closer names first: a card's full name also holds its maker's.
  const m = [/Apple M\d/, /RTX [2-9]0/, /GTX 1[06]/, /RX [5-9](?=\d{3})/, /Adreno\D*[4-9](?=\d\d)/, /Iris Xe|Iris|Arc|UHD/, /Radeon|GeForce|Adreno|Mali|Immortalis|Xclipse|PowerVR|Apple/, /NVIDIA|AMD|Intel/i]
    .map((form) => form.exec(name.replace(/\((TM|R)\)/gi, ''))?.[0]).find(Boolean);
  return !m ? 'unknown' : /^RX/.test(m) ? `${m}000` : /^Adreno.*\d$/.test(m) ? `Adreno ${m.at(-1)}00` : m;
}
/** The middle, the 99th of a hundred and the worst of these frames, in milliseconds. */
export function framesOf(gaps: number[]): { fps: number; mid: number; p99: number; worst: number; slow: number } {
  const f = [...gaps].sort((a, b) => a - b), one = (v: number) => Math.round(v * 10) / 10;
  return { fps: Math.round((f.length * 1000) / f.reduce((a, b) => a + b, 0)), mid: one(f[f.length >> 1]!), p99: one(f[Math.floor(f.length * 0.99)]!), worst: Math.round(f.at(-1)!), slow: f.filter((v) => v > 50).length };
}

const safe = <T>(f: () => T): T | undefined => { try { return f(); } catch { return undefined; } };
/** A context of one's own costs a moment, so it is asked for once, late, and given back. */
const card = () => safe(() => {
  const gl = document.createElement('canvas').getContext('webgl2')!;
  const more = gl.getExtension('WEBGL_debug_renderer_info');
  const name = cardOf(String(gl.getParameter(more ? more.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return name;
}) ?? 'no webgl2';

const EVERY = 30_000, SPEED = 10_000, STOP = 250;

/** Begins to log. Call it once, as early as you like. */
export function playlog({ test, build, stats, doing = () => '', url = '/log' }: PlaylogOptions = {}): Playlog {
  // Six letters by luck beside the time: enough to keep the reports of one page together.
  const id = Date.now().toString(36) + Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join('');
  const tested = test ?? (navigator.webdriver === true || /[?&]test\b/.test(location.search));
  const over = new AbortController(), { signal } = over;
  let lines: Record<string, unknown>[] = [], quiet = false, lost = 0, errors = 0, n = 0;

  const note = (kind: string, fields: Record<string, unknown> = {}, at = performance.now()) => {
    if (!quiet && lines.length < 300) lines.push({ ...fields, t: Math.round(at / 100) / 10, kind });
  };
  const send = (last = false) => {
    if (quiet || !lines.length) return;
    const report = (some: typeof lines) => JSON.stringify({ id, n, test: tested || undefined, lines: some });
    let body = report(lines);
    // More than the Worker takes at once is only ever a heap of errors.
    if (body.length > 40_000) body = report(lines.filter((l) => l.kind !== 'error').slice(0, 150));
    n++;
    lines = [];
    if (last && navigator.sendBeacon?.(url, body)) return;
    fetch(url, { method: 'POST', body, keepalive: true, signal: AbortSignal.timeout(18_000) }).then((r) => {
      if (r.status >= 500) throw r;
      lost = 0;
      if (!r.ok) stop();
    }).catch((r: unknown) => {
      if (++lost > 2) stop();
      else note('unsent', { status: r instanceof Response ? r.status : 0 });
    });
  };
  const stop = () => { quiet = true; lines = []; over.abort(); clearInterval(speeding); clearInterval(sending); clearTimeout(first); cancelAnimationFrame(next); };

  // Errors, each one once, and no more than fifty: a fault in the frame loop would come sixty times a second.
  const told = new Set<string>();
  const fault = (text: string, where?: string, stack?: string) => {
    if (told.has(text + where) || ++errors > 50) return;
    told.add(text + where);
    note('error', { text: text.slice(0, 400), where, stack: stack?.slice(0, 900) });
  };
  addEventListener('error', (e) => fault(e.message, `${String(e.filename).split('/').pop()?.split(/[?#]/)[0]?.slice(-12)}:${e.lineno}:${e.colno}`, (e.error as Error | undefined)?.stack), { signal });
  addEventListener('unhandledrejection', (e) => { const r = e.reason as Error | undefined; fault(`promise: ${r?.message ?? String(r)}`, undefined, r?.stack); }, { signal });
  addEventListener('webglcontextlost', () => note('graphics-lost'), { capture: true, signal });
  addEventListener('webglcontextrestored', () => note('graphics-back'), { capture: true, signal });
  addEventListener('pointerlockerror', () => note('mouse-lock-refused'), { capture: true, signal });
  document.addEventListener('visibilitychange', () => {
    before = 0; // Hidden tabs draw nothing: the time away is not a stop.
    note('tab', { hidden: document.hidden });
    if (document.hidden) send(true);
  }, { signal });
  addEventListener('pagehide', () => send(true), { signal });

  let gaps: number[] = [], before = 0, calm = 0, smooth = false, stops = 0, stood = 0, next = 0;
  const word = () => String(safe(doing) ?? '');
  const frame = (now: number) => {
    next = requestAnimationFrame(frame);
    const gap = before && !document.hidden ? now - before : 0;
    before = document.hidden ? 0 : now;
    if (!gap) return;
    gaps.push(gap);
    if (gap > STOP) {
      stops++;
      stood += gap;
      if (stops <= 60) note('stop', { ms: Math.round(gap), doing: word() }, now);
    }
    // Smooth for the first time: two seconds without a stop anybody sees.
    calm = gap > 50 ? 0 : calm + gap;
    if (!smooth && calm > 2000) { smooth = true; note('smooth', { ms: Math.round(now - calm) }, now); }
  };
  next = requestAnimationFrame(frame);

  const speeding = setInterval(() => {
    if (gaps.length < 5) return;
    const s = safe(() => stats?.()), q = s?.quality, heap = (performance as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
    note('speed', { ...framesOf(gaps), doing: word(), stops, stood: Math.round(stood), calls: s?.calls, triangles: s?.triangles, pixels: s?.pixels, cpu: s?.cpuMs, gpu: s?.gpuMs,
      level: typeof q === 'string' ? q : (q as { level?: string } | undefined)?.level, heap: heap && Math.round(heap / 1e6) });
    gaps = [];
  }, SPEED);
  const sending = setInterval(() => send(), EVERY);
  const first = setTimeout(() => {
    const files = performance.getEntriesByType('resource') as PerformanceResourceTiming[], page = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    note('device', {
      ...describe(navigator), card: card(), cores: navigator.hardwareConcurrency,
      memory: (navigator as { deviceMemory?: number }).deviceMemory, window: [innerWidth, innerHeight, devicePixelRatio], touch: navigator.maxTouchPoints > 0, build,
    });
    note('loaded', { ms: Math.round(page?.loadEventEnd ?? 0), paint: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0), files: files.length, kb: Math.round(files.reduce((a, f) => a + (f.transferSize || 0), 0) / 1000) });
    send();
  }, 4000);
  return { note, send: () => send(), stop };
}
