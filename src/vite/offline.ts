/** Writes the service worker, so a game that was opened once can be played without a network and be installed. */

export function offlineWorker({ base, files, assets, build }: { base: string; files: string[]; assets: string; build: string }): string {
  const root = base.startsWith('/') ? base : '/';
  return `// Written by the build. The page comes from the network first, files with a hash in their name from the cache first.
const ROOT = ${JSON.stringify(root)}, HASHED = ${JSON.stringify(`${root}${assets}/`)}, FAMILY = 'game:' + ROOT + ':', CACHE = FAMILY + ${JSON.stringify(build)};
const FILES = ${JSON.stringify([root, ...files.map((f) => root + f)])};

self.addEventListener('install', (e) => e.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  // Hashed files may come from the browser's own cache. The others may have changed under the same name.
  await cache.addAll(FILES.map((f) => new Request(f, { cache: f.startsWith(HASHED) ? 'default' : 'reload' })));
  await self.skipWaiting();
})()));

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const [last, ...older] = (await caches.keys()).filter((name) => name.startsWith(FAMILY) && name !== CACHE).reverse();
  for (const name of older) await caches.delete(name);
  // A page of the version before may be open still, and ask for more of its code, which the server no longer has.
  const before = last && await caches.open(last);
  for (const file of before ? await before.keys() : []) if (!new URL(file.url).pathname.startsWith(HASHED)) await before.delete(file);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const { request } = e, url = new URL(request.url);
  // Half a file cannot come out of the cache whole.
  if (request.method !== 'GET' || url.origin !== location.origin || request.headers.has('range')) return;
  const page = request.mode === 'navigate';
  if (!page && !url.pathname.startsWith(HASHED) && !FILES.includes(url.pathname)) return;
  e.respondWith((async () => {
    const as = { ignoreSearch: true, ignoreVary: true };
    const saved = await (await caches.open(CACHE)).match(page ? ROOT : request, as) ?? await caches.match(request, as);
    if (saved && url.pathname.startsWith(HASHED)) return saved;
    if (!saved) return fetch(request);
    // A network that answers nothing must not hold up a game that is here already.
    const late = new Promise((done) => setTimeout(done, 4000));
    const fresh = fetch(request).catch(() => undefined);
    return await Promise.race([fresh, late]) ?? saved;
  })());
});
`;
}
