/** Opens the game in Chrome, goes to its viewpoints, saves pictures and says how fast it was. */
import { mkdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { card, chrome, measure, open, ready, serve, withQuery } from './browser.js';
import { Stop, busy, load, parse, project } from './util.js';

export async function look(argv) {
  const { opt } = parse(argv, { flags: ['phone', 'json', 'built', 'software'], values: ['quality', 'shots', 'url', 'query'] });
  const { root } = project();
  if (opt.quality && !['low', 'medium', 'high'].includes(opt.quality)) throw new Stop('--quality is low, medium or high.');
  const folder = join(root, '.shots');
  mkdirSync(folder, { recursive: true });
  const server = opt.url ? undefined : await serve(root, { built: opt.built });
  let browser;
  try {
    browser = await chrome(root, { software: opt.software });
    const errors = [];
    const { page } = await open(browser, withQuery(opt.url ?? server.url, { test: true, ...Object.fromEntries(new URLSearchParams(opt.query ?? '')) }), { phone: opt.phone, errors });
    await ready(page, errors);
    await page.evaluate(() => window.engine.people?.ready());
    if (opt.quality) await page.evaluate((q) => window.engine.stage.quality.choose(q), opt.quality);
    const names = await page.evaluate(() => Object.keys(window.engine.shots ?? {}));
    const want = opt.shots?.split(',') ?? (names.length ? names : ['now']);
    const missing = want.filter((n) => names.length && !names.includes(n));
    if (missing.length) throw new Stop(`No viewpoint called ${missing.join(', ')}. There are: ${names.join(', ')}. They are in window.engine.shots.`);
    const shots = [];
    for (const name of want) {
      await page.evaluate((n) => window.engine.shots?.[n]?.(), name);
      // Level of detail, shadows and exposure need a moment after a jump.
      await page.waitForTimeout(700);
      // Whoever is in sight is made finer now.
      await page.evaluate(() => window.engine.people?.ready('fine'));
      const numbers = await measure(page, 1.5);
      const file = join(folder, `${name}${opt.phone ? '-phone' : ''}${opt.quality ? `-${opt.quality}` : ''}.png`);
      await page.screenshot({ path: file });
      shots.push({ name, file: relative(root, file), ...numbers });
    }
    const result = { ok: !errors.length, gpu: await card(page), quality: await page.evaluate(() => window.engine.stage.quality.level), ...load(), shots, errors };
    if (opt.json) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(`${result.gpu}\nquality ${result.quality}, machine load ${result.load} on ${result.threads} threads${busy(result)}`);
      for (const s of shots) console.log(`${s.file}  ${s.fps} fps, p95 ${s.p95} ms, ${s.calls} calls, ${Math.round(s.triangles / 1000)}k triangles`);
      for (const e of errors) console.log(`ERROR ${e}`);
    }
    return errors.length ? 1 : 0;
  } finally {
    await browser?.close();
    await server?.close();
  }
}
