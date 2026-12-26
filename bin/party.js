/** Two browsers in one room: joining, moving, the host leaving or crashing, the other one carrying on, and one coming back after a reload. */
import { chrome, open, ready, serve, withQuery } from './browser.js';
import { parse, project } from './util.js';

export async function party(argv) {
  const { opt } = parse(argv, { flags: ['json', 'built', 'software', 'crash'], values: ['url', 'key'] });
  const { root } = project();
  const server = opt.url ? undefined : await serve(root, { built: opt.built });
  const url = opt.url ?? server.url, key = opt.key ?? 'w';
  const steps = [], errors = [];
  let browser;
  const say = (ok, what, more = '') => { steps.push({ ok, what, more }); if (!opt.json) console.log(`${ok ? 'ok  ' : 'BAD '} ${what}${more && `  ${more}`}`); return ok; };
  const until = (page, f, arg, timeout = 30000) => page.waitForFunction(f, arg, { timeout, polling: 50 }).then(() => true, () => false);
  const small = { size: { width: 640, height: 400 }, errors };
  const spot = (page, id) => page.evaluate((i) => { const p = window.engine.session.world.players.find((q) => q.id === i); return p && [p.x, p.y, p.z]; }, id);
  const far = (a, b) => (a && b ? Math.hypot(...a.map((v, i) => v - b[i])) : Infinity);
  const hold = async (page, ms) => { await page.keyboard.down(key); await page.waitForTimeout(ms); await page.keyboard.up(key); };
  try {
    browser = await chrome(root, { software: opt.software });
    const host = await open(browser, withQuery(url, { test: true, host: true }), { ...small, name: 'host' });
    await ready(host.page, errors);
    const made = await until(host.page, () => !!window.engine.room?.code);
    const code = await host.page.evaluate(() => window.engine.room?.code);
    if (!say(made, 'a room is made', code ?? 'window.engine.room has no code. Is this game made with --party?')) return 1;

    let from = Date.now();
    const guest = await open(browser, `${withQuery(url, { test: true })}#${code}`, { ...small, name: 'guest' });
    await ready(guest.page, errors);
    const both = () => window.engine.session.world.players.filter((p) => p.here).length === 2;
    const joined = await until(host.page, both) && await until(guest.page, both);
    if (!say(joined, 'a guest joins and both see two players', `${Date.now() - from} ms`)) return 1;
    const roles = [await host.page.evaluate(() => window.engine.session.hosting), await guest.page.evaluate(() => window.engine.session.hosting)];
    say(roles[0] && !roles[1], 'one is the host');

    const id = await guest.page.evaluate(() => window.engine.session.me);
    const start = await spot(host.page, id);
    await hold(guest.page, 900);
    await guest.page.waitForTimeout(900);
    const [seen, own] = [await spot(host.page, id), await spot(guest.page, id)];
    say(far(seen, start) > 0.5, 'the host sees the guest move', `${far(seen, start).toFixed(2)} m`);
    say(far(seen, own) < 0.3, 'both agree where the guest is', `${far(seen, own).toFixed(3)} m apart`);
    const mine = await host.page.evaluate(() => window.engine.session.me), before = await spot(guest.page, mine);
    await hold(host.page, 900);
    say(await until(guest.page, ([i, x, z]) => { const p = window.engine.session.world.players.find((q) => q.id === i); return Math.hypot(p.x - x, p.z - z) > 0.5; }, [mine, before[0], before[2]]), 'the guest sees the host move');

    const clock = await guest.page.evaluate(() => window.engine.session.world.clock);
    from = Date.now();
    // A crash says nothing to anybody. The command never answers, because the page that should is gone.
    if (opt.crash) await Promise.race([host.context.newCDPSession(host.page).then((s) => s.send('Page.crash')).catch(() => undefined), new Promise((done) => setTimeout(done, 300))]);
    else await host.context.close();
    const took = await until(guest.page, () => window.engine.session?.hosting, null, 45000);
    say(took, `the host ${opt.crash ? 'crashes' : 'leaves'} and the guest takes over`, `${Date.now() - from} ms`);
    if (took) {
      const on = await until(guest.page, (t) => window.engine.session.world.clock > t + 0.5, clock);
      say(on, 'the world goes on', `clock ${clock.toFixed(1)} to ${(await guest.page.evaluate(() => window.engine.session.world.clock)).toFixed(1)}`);
      say(await until(guest.page, () => window.engine.session.world.players.filter((p) => p.here).length === 1), 'who left is gone');
      const at = await spot(guest.page, id);
      await hold(guest.page, 700);
      say(far(await spot(guest.page, id), at) > 0.3, 'the new host can move');
      const second = await open(browser, `${withQuery(url, { test: true })}#${code}`, { ...small, name: 'second guest' });
      await ready(second.page, errors);
      say(await until(guest.page, both), 'somebody else joins the same room');
      const seat = await second.page.evaluate(() => window.engine.session.me);
      from = Date.now();
      await second.page.reload({ waitUntil: 'domcontentloaded' });
      await ready(second.page, errors);
      say(await until(second.page, both) && await second.page.evaluate(() => window.engine.session.me) === seat, 'they load the page again and have the same place', `${Date.now() - from} ms`);
      await second.context.close();
      say(await until(guest.page, () => window.engine.session.world.players.filter((p) => p.here).length === 1), 'they leave');
      const alone = await guest.page.evaluate(() => window.engine.session.world.clock);
      from = Date.now();
      await guest.page.reload({ waitUntil: 'domcontentloaded' });
      await ready(guest.page, errors);
      say(await until(guest.page, (t) => window.engine.session?.hosting && window.engine.session.world.clock >= t, alone), 'alone after a reload the game goes on', `${Date.now() - from} ms`);
    }
    if (errors.length) say(false, 'no errors on the pages', `\n${errors.join('\n')}`);
    return steps.every((s) => s.ok) ? 0 : 1;
  } finally {
    if (opt.json) console.log(JSON.stringify({ ok: steps.length > 0 && steps.every((s) => s.ok), steps, errors }, null, 2));
    await browser?.close();
    await server?.close();
  }
}
