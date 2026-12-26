/**
 * The Vite plugin of a game: `export default defineConfig({ plugins: [engine()] })`.
 * In dev and preview it introduces players to each other, and in a build it adds what a host needs:
 * the icon, a worker for playing offline, and headers with a strict content policy.
 */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin, PreviewServer, ResolvedConfig, ViteDevServer } from 'vite';
import { RELAYS } from '../party/relays.ts';
import { offlineWorker } from './offline.ts';
import { headersFor, readHeaders, scriptHashes } from './policy.ts';

export { rapier, type RapierOptions } from './rapier.ts';
export { lean } from './lean.ts';

export interface EngineOptions {
  /**
   * Multiplayer: runs the referee at /party in dev and preview, and lets the page use the microphone.
   * `{ server: false }`, as in the options of Room: no referee, and the page may call the public relays (`relays`: others than the package's own).
   */
  party?: boolean | { server?: boolean; relays?: string[] };
  /** Writes sw.js, so one visit is enough to play without a network. `skip` names files that are not kept. Default true. */
  offline?: boolean | { skip?: RegExp };
  /** Writes _headers with a strict content policy. `connect` lists other addresses the page may call, like 'https://api.example.com'. Default true. */
  policy?: boolean | { connect?: string[] };
}

const own = fileURLToPath(new URL('../../package.json', import.meta.url));

/** The package's name may change, so it is read and not written here. */
export const packageName = (): string => (JSON.parse(readFileSync(own, 'utf8')) as { name: string }).name;

/** Which three/addons the built package uses. Vite has to prepare them together with `three`, or there would be two copies of it. */
export function addons(folder = join(dirname(own), 'dist')): string[] {
  if (!existsSync(folder)) return [];
  const found = new Set<string>();
  for (const file of readdirSync(folder, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.js') || /^(vite|worker)\b/.test(file)) continue;
    for (const [, name] of readFileSync(join(folder, file), 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"](three\/[^'"]+)['"]/g)) found.add(name);
  }
  return [...found].sort();
}

const REGISTER = "if('serviceWorker'in navigator)addEventListener('load',function(){navigator.serviceWorker.register('BASEsw.js').catch(function(){})})";

export function engine(options: EngineOptions = {}): Plugin[] {
  const { party = false, offline = true, policy = true } = options;
  const direct = typeof party === 'object' && party.server === false;
  const connect = [...(typeof policy === 'object' ? policy.connect ?? [] : []), ...(direct ? party.relays ?? RELAYS : [])];
  /** Code that is only for rooms without a server. Vite cannot know that a game has one, so it is built, but nobody should keep it. */
  const unused = new Set<string>();
  let config: ResolvedConfig;

  const attach = async (server: ViteDevServer | PreviewServer) => {
    if (!party || direct || !server.httpServer) return;
    // Only here, so that a game for one never loads it.
    const local = await import('../party/local.ts');
    local.attach(server.httpServer);
  };

  const out = () => join(config.root, config.build.outDir);
  return [{
    name: 'engine',
    config: () => ({
      // Workers are found by an address next to the file that starts them. Pre-bundling moves the file and loses them.
      // So does the package's one dependency in the browser, or Vite would find it only when somebody opens a room, and load the page anew.
      optimizeDeps: { exclude: [packageName(), '@noble/secp256k1'], include: ['three', ...addons()] },
      resolve: { dedupe: ['three'] },
      worker: { format: 'es' },
      build: { target: 'es2023', chunkSizeWarningLimit: 1500 },
    }),
    configResolved: (c) => void (config = c),
    configureServer: attach,
    async configurePreviewServer(server) {
      await attach(server);
      // `vite preview` does not read _headers. Sending them here shows before going live what the policy would stop.
      const file = join(out(), '_headers');
      if (!existsSync(file)) return;
      const rules = readHeaders(readFileSync(file, 'utf8'));
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '/').split('?')[0];
        for (const rule of rules) if (rule.test(path)) for (const [name, value] of rule.headers) res.setHeader(name, value);
        next();
      });
    },
  }, {
    name: 'engine:files',
    apply: 'build',
    generateBundle(_, bundle) {
      if (!direct) for (const [file, chunk] of Object.entries(bundle)) if (chunk.type === 'chunk' && chunk.facadeModuleId?.endsWith('/party/peer.js')) unused.add(file);
    },
    transformIndexHtml: { order: 'post', handler: () => (offline ? [{ tag: 'script', children: REGISTER.replace('BASE', config.base), injectTo: 'body' as const }] : []) },
    // After every other plugin has written its files.
    closeBundle: { order: 'post', sequential: true, handler() {
      const dist = out();
      // A failed build leaves no page. Say nothing, so the real error shows.
      if (!existsSync(join(dist, 'index.html'))) return;
      for (const icon of ['favicon.svg', 'favicon.png', 'favicon.ico']) {
        const from = join(config.root, icon);
        if (existsSync(from) && !existsSync(join(dist, icon))) cpSync(from, join(dist, icon));
      }
      if (policy) {
        const mine = join(dist, '_headers');
        const theirs = existsSync(mine) ? readFileSync(mine, 'utf8') : '';
        const text = headersFor({ scripts: scriptHashes(readFileSync(join(dist, 'index.html'), 'utf8')), party: !!party, connect, base: config.base, assets: config.build.assetsDir });
        const long = text.split('\n').find((line) => line.length > 2000);
        if (long) return this.error(`_headers has a line of ${long.length} letters and Cloudflare takes 2000. Move inline scripts of index.html into files.`);
        writeFileSync(mine, theirs ? `${text}\n${theirs}` : text);
      }
      if (offline) {
        const skip = typeof offline === 'object' ? offline.skip : undefined;
        const files = readdirSync(dist, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
          .map((f) => join(f.parentPath, f.name).slice(dist.length + 1).replaceAll('\\', '/'))
          .filter((f) => !/^(index\.html|sw\.js|_headers|_redirects)$|\.map$/.test(f) && !skip?.test(f) && !unused.has(f)).sort();
        const hash = createHash('sha256');
        for (const f of [...files, 'index.html']) hash.update(f).update(readFileSync(join(dist, f)));
        writeFileSync(join(dist, 'sw.js'), offlineWorker({ base: config.base, files, assets: config.build.assetsDir, build: hash.digest('hex').slice(0, 12) }));
      }
    } },
  }];
}
