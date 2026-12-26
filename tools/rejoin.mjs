// Leaves and rejoins a room on the same page, as guest and as host, and cancels while joining. Works with and without a server. Run it in a built --party game: node <here>/tools/rejoin.mjs
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.cwd() + '/package.json')('playwright-core');
import { spawn } from 'node:child_process';
const server = spawn('node', ['node_modules/vite/bin/vite.js', 'preview', '--port', '5438', '--strictPort'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1500));
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface', '--enable-gpu', '--ignore-gpu-blocklist'] });
const open = async (q) => { const p = await (await b.newContext({ viewport: { width: 500, height: 320 } })).newPage(); p.errors = []; p.on('pageerror', (e) => p.errors.push(e.message)); await p.goto('http://localhost:5438/' + q); await p.waitForFunction(() => window.engine?.room?.session?.world, null, { timeout: 40000 }); return p; };
const both = (p) => p.waitForFunction(() => engine.room?.session?.world.players.filter((q) => q.here).length === 2 && engine.room.peers.length === 1, null, { timeout: 15000 }).then(() => true, () => false);
const state = (p) => p.evaluate(() => ({ why: document.getElementById('why')?.textContent, code: engine.room?.code, me: engine.room?.me, hosting: engine.room?.hosting, peers: engine.room?.peers, here: engine.room?.session?.world.players.map((q) => q.here) }));
const join = (p, code) => p.evaluate((c) => { location.hash = c; setTimeout(() => document.getElementById('start').requestSubmit()); }, code);
let bad = 0; const times = [];
try {
  const a = await open('?test&host&quality=low'), code = await a.evaluate(() => engine.room.code), g = await open(`?test&quality=low#${code}`);
  console.log('first join', await both(a) && await both(g));
  const round = async (who, other, wait, label) => {
    const seat = await who.evaluate(() => engine.room.me);
    await who.evaluate(() => engine.room.close()); await who.waitForTimeout(wait);
    const t = Date.now(); await join(who, code);
    const ok = (await both(who)) && (await both(other)), now = await who.evaluate(() => engine.room.me);
    times.push(Date.now() - t);
    const hosts = [await who.evaluate(() => engine.room.hosting), await other.evaluate(() => engine.room.hosting)];
    if (!ok || now !== seat || hosts[0] === hosts[1]) { bad++; console.log('BAD', label, wait, { ok, seat, now, hosts }, await state(who), await state(other)); }
  };
  for (let i = 0; i < 24; i++) await round(g, a, [0, 30, 150, 600][i % 4], `guest ${i}`);
  console.log('guest rejoins: 24, bad so far', bad);
  for (let i = 0; i < 12; i++) { const h = (await a.evaluate(() => engine.room.hosting)) ? a : g; await round(h, h === a ? g : a, [0, 150, 600][i % 3], `host ${i}`); }
  console.log('host leaves and rejoins: 12, bad so far', bad);
  for (const wait of [0, 20, 60, 120, 250]) { await g.evaluate(() => engine.room.close()); await join(g, code); await g.waitForTimeout(wait); await g.evaluate(() => engine.room.close()); await join(g, code); const ok = await both(g) && await both(a); if (!ok) { bad++; console.log('BAD cancel', wait, await state(g), await state(a)); } }
  console.log('cancel while joining, then join: 5, bad so far', bad, 'errors', a.errors, g.errors);
  times.sort((x, y) => x - y); console.log('ms median', times[times.length >> 1], 'worst', times.at(-1));
} finally { await b.close(); server.kill(); process.exitCode = bad ? 1 : 0; }
