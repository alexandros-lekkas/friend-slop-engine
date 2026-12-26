/** What one part of the engine is worth: the same view with it and without it, in turns, so a busy moment hits both. */
import { card, chrome, measure, open, ready, serve, withQuery } from './browser.js';
import { Stop, busy, load, median, parse, project } from './util.js';

const PARTS = ['still', 'lod', 'shadow', 'settle', 'warm', 'governor'];
const FIELDS = ['ms', 'p95', 'cpuMs', 'calls', 'triangles'];

export async function bench(argv) {
  const { opt } = parse(argv, { flags: ['json', 'phone', 'software', 'dev'], values: ['without', 'rounds', 'seconds', 'shot', 'url'] });
  const without = opt.without ?? 'still';
  const wrong = without.split(',').filter((p) => !PARTS.includes(p));
  if (wrong.length) throw new Stop(`--without takes: ${PARTS.join(', ')}. Not ${wrong.join(', ')}.`);
  const rounds = Number(opt.rounds ?? 3), seconds = Number(opt.seconds ?? 3);
  if (!(rounds >= 1 && seconds > 0)) throw new Stop('--rounds and --seconds are numbers above 0.');
  const { root } = project();
  const server = opt.url ? undefined : await serve(root, { built: !opt.dev });
  let browser;
  try {
    // Without these every fast game would come out at the screen's 60 pictures a second.
    browser = await chrome(root, { software: opt.software, extra: ['--disable-frame-rate-limit', '--disable-gpu-vsync'] });
    const errors = [], runs = { with: [], without: [] }, before = load();
    let gpu, shot = opt.shot;
    const run = async (kind) => {
      const { page, context } = await open(browser, withQuery(opt.url ?? server.url, { test: true, ...(kind === 'without' && { without }) }), { phone: opt.phone, errors });
      await ready(page, errors);
      await page.evaluate(() => window.engine.people?.ready());
      gpu ??= await card(page);
      shot ??= await page.evaluate(() => Object.keys(window.engine.shots ?? {})[0]);
      await page.evaluate((n) => window.engine.shots?.[n]?.(), shot);
      await page.waitForTimeout(1000);
      await page.evaluate(() => window.engine.people?.ready('fine'));
      runs[kind].push(await measure(page, seconds));
      await context.close();
    };
    // with, without, without, with: a machine that slowly gets busier treats both the same.
    for (let i = 0; i < rounds; i++) for (const kind of i % 2 ? ['without', 'with'] : ['with', 'without']) await run(kind);
    const sum = (kind) => Object.fromEntries(FIELDS.map((f) => [f, +median(runs[kind].map((r) => r[f])).toFixed(2)]));
    const result = { gpu, shot, rounds, without, loadBefore: before.load, loadAfter: load().load, threads: before.threads, medians: { with: sum('with'), without: sum('without') }, runs, errors };
    if (opt.json) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(`${gpu}\n${shot ?? 'start'}, medians of ${rounds} runs each, machine load ${before.load} to ${result.loadAfter} on ${before.threads} threads${busy({ load: Math.max(before.load, result.loadAfter), threads: before.threads })}`);
      console.log(`${''.padEnd(11)}${'with'.padStart(12)}${`without ${without}`.padStart(16 + without.length)}`);
      for (const f of FIELDS) console.log(`${f.padEnd(11)}${String(result.medians.with[f]).padStart(12)}${String(result.medians.without[f]).padStart(16 + without.length)}`);
      for (const e of errors) console.log(`ERROR ${e}`);
    }
    return errors.length ? 1 : 0;
  } finally {
    await browser?.close();
    await server?.close();
  }
}
