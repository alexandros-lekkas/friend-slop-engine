// A page that is open during a release still asks for its own files. This takes the built files of the last day along with each new version.
//   node keep.mjs https://your-game.workers.dev [dist]      after the build, before the deploy
// Whatever goes wrong here, the release goes on without them.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const LAST = 24 * 3600_000, MOST = 1500, NAME = /^[\w.-]+\.\w+$/;
/** `had`: the live version's kept.json, file to time of its end, 0 for its own files. What to take along, and until when. */
export function choose(had, mine, now) {
  return Object.entries(had && typeof had === 'object' ? had : {}).filter(([file, end]) => NAME.test(file) && !mine.has(file) && (end === 0 || end > now))
    .map(([file, end]) => [file, Math.min(end || Infinity, now + LAST)]).sort((a, b) => b[1] - a[1]).slice(0, MOST);
}
export async function keep(site, dir = 'dist', get = fetch, now = Date.now()) {
  const signal = AbortSignal.timeout(90_000), assets = join(dir, 'assets');
  mkdirSync(assets, { recursive: true });
  const mine = new Set(readdirSync(assets)), done = Object.fromEntries([...mine].map((file) => [file, 0]));
  const live = await get(new URL('/kept.json', site), { signal }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  const queue = choose(live, mine, now);
  await Promise.all(Array.from({ length: 12 }, async () => {
    for (let next; (next = queue.shift());) {
      try {
        const res = await get(new URL(`/assets/${next[0]}`, site), { signal });
        // A site that answers everything with its front page would give us that.
        if (!res.ok || /text\/html/.test(res.headers.get('content-type') ?? '')) continue;
        if (!existsSync(join(assets, next[0]))) writeFileSync(join(assets, next[0]), Buffer.from(await res.arrayBuffer()));
        done[next[0]] = next[1];
      } catch { /* One less. */ }
    }
  }));
  writeFileSync(join(dir, 'kept.json'), JSON.stringify(done));
  return Object.values(done).filter(Boolean).length;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (!process.argv[2]) throw new Error('Usage: node keep.mjs https://your-game.workers.dev [dist]');
  console.log('Files kept from earlier versions:', await keep(process.argv[2], process.argv[3]).catch((e) => `none (${e})`));
}
