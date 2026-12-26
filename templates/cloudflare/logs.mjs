// Prints what the play log holds, one block for each page that was open.
//   DESK_KEY=... node logs.mjs https://your-game.workers.dev [--days 7] [--tests] [--json]
const args = process.argv.slice(2), site = args.find((a) => a.startsWith('http'));
const { DESK_KEY } = process.env;
if (!site || !DESK_KEY) throw new Error('Usage: DESK_KEY=... node logs.mjs https://your-game.workers.dev [--days 7] [--tests] [--json]');
const days = args.includes('--days') ? Number(args[args.indexOf('--days') + 1]) : 7;
const visits = new Map();
for (let since = 0; ;) {
  const res = await fetch(new URL(`/log?since=${since}&days=${days}`, site), { headers: { authorization: `Bearer ${DESK_KEY}` } });
  if (res.status === 429) { await new Promise((r) => setTimeout(r, 20_000)); continue; }
  if (!res.ok) throw new Error(`The site answered ${res.status}. 404 means a wrong DESK_KEY, or \`log\` is off in worker.js.`);
  const rows = await res.json();
  if (!rows.length) break;
  for (const { n, visit, test, body } of rows) {
    if (!!test !== args.includes('--tests')) continue;
    if (!visits.has(visit)) visits.set(visit, { at: new Date(n).toISOString(), visit, lines: [] });
    visits.get(visit).lines.push(...JSON.parse(body).lines);
  }
  since = rows.at(-1).n;
}
// Anybody can send to the log, so nothing in it may steer the terminal.
const plain = (v) => String(v).replace(/[\p{C}]+/gu, ' ');
if (args.includes('--json')) console.log(JSON.stringify([...visits.values()], null, 1));
else for (const { at, lines } of visits.values()) {
  const of = (kind) => lines.filter((l) => l.kind === kind), [d = {}] = of('device'), speed = of('speed'), stops = of('stop');
  const fps = speed.map((l) => l.fps).sort((a, b) => a - b);
  console.log(plain(`${at.slice(0, 16)}  ${d.device ?? '?'} ${d.os ?? ''} ${d.browser ?? ''} ${d.version ?? ''}  ${d.card ?? ''}  ${d.build ?? ''}`));
  console.log(plain(`  ${fps.length ? `${fps[fps.length >> 1]} fps, worst ten seconds ${fps[0]}, level ${speed.at(-1).level ?? '?'}` : 'no frames'}; load ${of('loaded')[0]?.ms ?? '?'} ms, smooth ${of('smooth')[0]?.ms ?? 'never'} ms; stops ${stops.length}${stops.length ? `, longest ${Math.max(...stops.map((l) => l.ms))} ms` : ''}`));
  for (const text of new Set(of('error').map((e) => `${e.text} (${e.where ?? ''})`))) console.log(plain(`  ! ${text}`));
}
