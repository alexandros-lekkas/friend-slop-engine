// Three Chromes with a profile each, over the real relays, and the built game on the plainest server there is. Run it in a built --party game: node <here>/tools/friends.mjs
// Joining, voices, a guest's reload, a host whose page stands still and wakes up, a guest who claims to host, a crash, a goodbye, a full stop.
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.cwd() + '/package.json')('playwright-core');
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const PORT = 5439, server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', 'dist'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
const homes = [], all = [], errors = [];
let bad = 0;
const say = (ok, what, more = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'BAD '} ${what}  ${more}`); };
const chrome = async (name) => {
  const home = mkdtempSync(join(tmpdir(), 'friend-'));
  homes.push(home);
  const context = await chromium.launchPersistentContext(home, { channel: 'chrome', headless: true, viewport: { width: 400, height: 260 }, args: ['--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const page = context.pages()[0];
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  all.push(context);
  return { name, context, page };
};
const go = (p, q) => p.page.goto(`http://127.0.0.1:${PORT}/${q}`);
const until = (p, f, arg, timeout = 30000) => p.page.waitForFunction(f, arg, { timeout, polling: 30 }).then(() => true, () => false);
const table = async (...ps) => (await Promise.all(ps.map((p) => until(p, (n) => engine?.room?.session?.world.players.filter((q) => q.here).length === n && engine.room.peers.length === n - 1, ps.length)))).every(Boolean);
const hosts = (...ps) => Promise.all(ps.map((p) => p.page.evaluate(() => [engine.room.me, engine.room.host])));
const one = (h) => new Set(h.map(([, host]) => host)).size === 1;
const hears = (p, id) => until(p, async (i) => {
  let energy = 0;
  (await engine.room.links.get(i).pc.getStats()).forEach((s) => { if (s.type === 'inbound-rtp' && s.kind === 'audio') energy += s.totalAudioEnergy; });
  return energy > 0.001;
}, id, 10000);
try {
  const a = await chrome('a'), b = await chrome('b'), c = await chrome('c');
  let t = Date.now();
  await go(a, '?test&host&quality=low');
  await until(a, () => engine?.room?.session);
  const code = await a.page.evaluate(() => engine.room.code);
  say(true, 'a room is made', `${code} ${Date.now() - t} ms`);
  for (const [p, ...more] of [[b, a], [c, a, b]]) { t = Date.now(); await go(p, `?test&quality=low#${code}`); say(await table(p, ...more), `${p.name} joins`, `${Date.now() - t} ms, the page's loading included`); }
  await b.page.evaluate(async () => engine.room.speak(await navigator.mediaDevices.getUserMedia({ audio: true })));
  say(await hears(a, 1) && await hears(c, 1), 'both hear b');

  t = Date.now();
  await c.page.reload();
  say(await table(a, b, c) && (await hosts(c))[0][0] === 2, 'c loads the page again and has the same place', `${Date.now() - t} ms`);

  await b.page.evaluate(() => { const d = engine.room.socket, table = d.table(); table.state = { ...table.state, host: 1, epoch: 99 }; d.shout({ k: 'host', epoch: 99, reign: 0, alone: false }); for (const x of d.peers.values()) d.give(x.page, { k: 'claim', table }); });
  await c.page.waitForTimeout(5000);
  let h = await hosts(a, b, c);
  say(one(h) && h[0][1] === 0 && await table(a, b, c), 'b claims to host and nobody follows', JSON.stringify(h));

  const cdp = await a.context.newCDPSession(a.page);
  await cdp.send('Debugger.enable');
  await cdp.send('Debugger.pause');
  t = Date.now();
  say(await until(b, () => engine.room.hosting), "the host's page stands still and b goes on", `${Date.now() - t} ms`);
  // The line to a sleeping page may live on, so only its player goes.
  say(await until(c, () => engine.room.host === 1 && !engine.room.session.world.players[0].here), 'c follows, and the player is gone', `${Date.now() - t} ms`);
  await b.page.waitForTimeout(4000);
  await cdp.send('Debugger.resume');
  await cdp.send('Debugger.disable');
  t = Date.now();
  say(await table(a, b, c) && one(h = await hosts(a, b, c)) && h[0][1] === 1, 'it wakes up and is a guest', `${Date.now() - t} ms ${JSON.stringify(h)}`);

  void b.context.newCDPSession(b.page).then((s) => s.send('Page.crash')).catch(() => undefined);
  t = Date.now();
  say(await until(a, () => engine.room.hosting), 'b crashes and a goes on', `${Date.now() - t} ms`);
  say(await table(a, c) && one(await hosts(a, c)), 'c follows', `${Date.now() - t} ms`);
  t = Date.now();
  await a.context.close();
  say(await until(c, () => engine.room.hosting), 'a closes the browser and c goes on', `${Date.now() - t} ms`);
  const d = await chrome('d');
  t = Date.now();
  await go(d, '?test#QQQQQ');
  say(await until(d, () => document.getElementById('why')?.textContent), 'a wrong code', `${Date.now() - t} ms: ${await d.page.evaluate(() => document.getElementById('why').textContent)}`);
  say(!errors.length, 'no errors', errors.join('\n'));
} finally { for (const x of all) await x.close().catch(() => undefined); server.kill(); for (const x of homes) rmSync(x, { recursive: true, force: true }); process.exitCode = bad ? 1 : 0; }
