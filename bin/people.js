/** Pictures of everybody in the cast, every emote, every other movement, every face and thirty strangers, to look at in one go. */
import { mkdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { chrome, serve } from './browser.js';
import { HOME, Stop, parse, project } from './util.js';

const SIZES = { cast: [1800, 2160], acts: [2100, 1400], moves: [2100, 1000], faces: [2000, 950], strangers: [2000, 1300] };

export async function people(argv) {
  const { rest, opt } = parse(argv, { flags: ['json', 'software'], values: ['who', 'seed', 'quality'] });
  const wrong = rest.filter((s) => !Object.hasOwn(SIZES, s));
  if (wrong.length) throw new Stop(`No picture called ${wrong.join(', ')}. There are: ${Object.keys(SIZES).join(', ')}.`);
  const { root } = project();
  mkdirSync(join(root, '.shots'), { recursive: true });
  const server = await serve(root, {});
  let browser;
  try {
    browser = await chrome(root, { software: opt.software });
    const files = [], errors = [];
    for (const sheet of rest.length ? rest : Object.keys(SIZES)) {
      const [width, height] = SIZES[sheet], page = await browser.newPage({ viewport: { width, height } });
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
      const at = new URL('/__people', server.url), html = `<!doctype html><link rel="icon" href="data:,"><script type="module" src="/@fs${HOME.startsWith('/') ? '' : '/'}${HOME.replaceAll('\\', '/')}/bin/people.page.js"></script>`;
      for (const [k, v] of Object.entries({ sheet, who: opt.who, seed: opt.seed, level: opt.quality })) if (v) at.searchParams.set(k, v);
      await page.route('**/__people*', (r) => r.fulfill({ contentType: 'text/html', body: html }));
      await page.goto(at.href);
      await page.waitForFunction(() => window.done, null, { timeout: 120000, polling: 100 }).catch((e) => { throw new Stop(`${sheet}: ${errors[0] ?? e.message}`); });
      const file = join(root, '.shots', `people-${sheet}.png`);
      await page.screenshot({ path: file });
      await page.close();
      files.push(relative(root, file));
    }
    if (opt.json) console.log(JSON.stringify({ ok: !errors.length, files, errors }, null, 2));
    else console.log([...files, ...errors.map((e) => `ERROR ${e}`)].join('\n'));
    return errors.length ? 1 : 0;
  } finally {
    await browser?.close();
    await server?.close();
  }
}
