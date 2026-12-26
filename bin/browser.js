/** A headless Chrome with the machine's graphics card, and the game's own Vite to serve it. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Stop, freePort, theirs } from './util.js';

const SOFTWARE = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

/** NVIDIA or AMD on Linux. A virtual machine often has a device that draws nothing. */
function linuxCard() {
  if (existsSync('/dev/nvidia0')) return true;
  try {
    return readdirSync('/sys/class/drm').some((d) => /^renderD/.test(d) && /0x(1002|10de)/.test(readFileSync(`/sys/class/drm/${d}/device/vendor`, 'utf8')));
  } catch { return false; }
}

export function drawing() {
  if (process.platform === 'darwin') return ['--use-angle=metal'];
  if (process.platform === 'win32') return ['--use-angle=d3d11'];
  return linuxCard() ? ['--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface', '--enable-gpu'] : SOFTWARE;
}

export async function chrome(root, { software = false, extra = [] } = {}) {
  const { chromium } = (await theirs(root, 'playwright-core')).default ?? await theirs(root, 'playwright-core');
  const args = [...(software ? SOFTWARE : drawing()), '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=no-user-gesture-required',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', ...extra];
  let why;
  for (const how of [{ channel: 'chrome' }, { channel: 'chromium' }, ...['/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(existsSync).map((executablePath) => ({ executablePath }))]) {
    try { return await chromium.launch({ headless: true, args, ...how }); } catch (e) { why ??= e; }
  }
  throw new Stop(`No Chrome could be started: ${String(why?.message).split('\n')[0]}\nInstall Google Chrome, or run: npx playwright-core install chromium`);
}

/** Starts the game's own Vite. `built` makes a build and serves that, with the headers it will have when it is live. */
export async function serve(root, { built = false } = {}) {
  const vite = await theirs(root, 'vite');
  const port = await freePort();
  const at = { host: '127.0.0.1', port, strictPort: true };
  let server;
  if (built) {
    await vite.build({ root, logLevel: 'error' });
    server = await vite.preview({ root, logLevel: 'error', preview: { ...at, open: false } });
  } else {
    // No watching: somebody who saves a file meanwhile must not reload the page that is being looked at.
    server = await vite.createServer({ root, logLevel: 'error', server: { ...at, open: false, watch: null } });
    await server.listen();
  }
  return { url: `http://127.0.0.1:${port}/`, close: () => server.close() };
}

/** Opens a page and writes down everything that goes wrong on it. */
export async function open(browser, url, { phone = false, size = { width: 1280, height: 720 }, name = '', errors = [] } = {}) {
  const context = await browser.newContext(phone
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36' }
    : { viewport: size });
  const page = await context.newPage();
  const say = (text) => errors.push(name ? `${name}: ${text}` : text);
  page.on('pageerror', (e) => say(String(e.stack ?? e).slice(0, 800)));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const { url: from } = m.location();
    say(m.text().slice(0, 500) + (/Failed to load/.test(m.text()) ? ` ${from}` : ''));
  });
  page.setDefaultTimeout(90000);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  return { page, context, errors };
}

export const withQuery = (url, query) => {
  const u = new URL(url);
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== false) u.searchParams.set(k, v === true ? '' : v);
  return u.href;
};

/** Until the game runs: it has a world, and a picture was drawn. */
export async function ready(page, errors, timeout = 90000) {
  try {
    await page.waitForFunction(() => window.engine?.stage && (window.engine.session === null || window.engine.session?.world) && window.engine.stage.stats.calls > 0, null, { timeout, polling: 100 });
  } catch (e) {
    if (!/Timeout/i.test(e.message)) throw e;
    const has = await page.evaluate(() => Object.keys(window.engine ?? {})).catch(() => []);
    throw new Stop(`The game did not start in ${timeout / 1000} seconds. window.engine has: ${has.join(', ') || 'nothing'}. It needs stage and session, set with expose() when the address has ?test. A game without a session sets session to null.${errors.length ? `\n${errors.join('\n')}` : ''}`);
  }
}

export const card = (page) => page.evaluate(() => {
  const gl = window.engine.stage.renderer.getContext();
  return String(gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER));
});

/** Frame times for a while, measured in the page itself. */
export const measure = (page, seconds) => page.evaluate(async (ms) => {
  const { stage } = window.engine, times = [], calls = [], triangles = [], cpu = [];
  let last = performance.now();
  const end = last + ms;
  while (last < end) {
    const now = await new Promise(requestAnimationFrame);
    if (now > last) times.push(now - last);
    last = Math.max(last, now);
    calls.push(stage.stats.calls); triangles.push(stage.stats.triangles); cpu.push(stage.stats.cpuMs);
  }
  const pick = (l, q) => l.sort((a, b) => a - b)[Math.floor((l.length - 1) * q)] ?? 0;
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  return { fps: +(1000 / mean).toFixed(1), ms: +pick(times, 0.5).toFixed(2), p95: +pick(times, 0.95).toFixed(2), cpuMs: +pick(cpu, 0.5).toFixed(2), calls: pick(calls, 0.5), triangles: pick(triangles, 0.5) };
}, seconds * 1000);
