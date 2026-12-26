/** Makes a new game out of the templates, and adds parts to one that exists. */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { HOME, Stop, own, parse, project } from './util.js';

const PARTS = ['party', 'cloudflare'];
/** For a game with both. */
const BOTH = 'party-cloudflare';
/** What a game needs to be built and tested. The versions are the ones this package was tested with. */
const TOOLS = ['@types/three', 'playwright-core', 'typescript', 'vite', 'vitest'];

const template = (part) => join(HOME, 'templates', part);
/** Every file of a template as text, by the name it has in a game. npm leaves out .gitignore, so it is stored without the dot. */
function filesOf(part, name) {
  const from = template(part), out = new Map();
  if (!existsSync(from)) throw new Stop(`This version has no template for ${part}.`);
  for (const f of readdirSync(from, { recursive: true, withFileTypes: true })) {
    if (!f.isFile()) continue;
    const path = relative(from, join(f.parentPath, f.name)).replaceAll('\\', '/');
    out.set(path.replace(/(^|\/)gitignore$/, '$1.gitignore'), readFileSync(join(from, path), 'utf8').replaceAll('{{name}}', name).replaceAll('{{title}}', titleOf(name)).replaceAll('__NAME__', workerName(name)));
  }
  return out;
}
/** Cloudflare takes small letters, digits and dashes. */
const workerName = (name) => name.replace(/^@[^/]+\//, '').replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'game';
const titleOf = (name) => name.replace(/^@[^/]+\//, '').split(/[-_.]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

/** Adds what the part's package.json has to the game's. What the game says itself stays. */
function mergePack(pack, more) {
  const out = structuredClone(pack);
  for (const field of ['scripts', 'dependencies', 'devDependencies']) if (more[field]) out[field] = { ...more[field], ...out[field] };
  return out;
}
const json = (o) => `${JSON.stringify(o, null, 2)}\n`;
/** Notes for agents are added to the end, once. */
const mergeNotes = (text, more) => (text.includes(more.trim().split('\n')[0]) ? text : `${text.trimEnd()}\n\n${more.trimStart()}`);
const MERGED = { 'package.json': (a, b) => json(mergePack(JSON.parse(a), JSON.parse(b))), 'AGENTS.md': mergeNotes, '.gitignore': (a, b) => `${[...new Set([...a.trimEnd().split('\n'), ...b.trimEnd().split('\n')])].join('\n')}\n` };

/** Lays a part over files. The later one wins, except where both are kept. */
function lay(files, part) {
  for (const [path, text] of part) files.set(path, files.has(path) && MERGED[path] ? MERGED[path](files.get(path), text) : text);
  return files;
}

const REPO = own.repository.url.replace(/^git\+|\.git$/g, '');
const release = (version) => `${REPO}/releases/download/v${version}/${own.name}.tgz`;
export const newer = (a, b) => { const [x, y] = [a, b].map((v) => v.split('.').map(Number)); const i = x.findIndex((n, k) => n !== y[k]); return i >= 0 && x[i] > y[i]; };
/** npx keeps what it once got from an address for good, so "latest" may be an old one. Undefined: this is the latest, or nobody answers. */
async function latest() {
  if (!/[\\/]_npx[\\/]/.test(HOME)) return;
  try {
    const answer = await fetch(`${REPO}/releases/latest`, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(4000) });
    const version = /\/v(\d+\.\d+\.\d+)$/.exec(answer.headers.get('location') ?? '')?.[1];
    return version && newer(version, own.version) ? version : undefined;
  } catch { /* Offline: this one does. */ }
}

export async function make(argv) {
  const { rest, opt } = parse(argv, { flags: ['party', 'cloudflare', 'no-install', 'json'], values: ['engine'] });
  if (rest.length !== 1) throw new Stop('Which folder? Try: new my-game');
  const version = opt.engine ? undefined : await latest();
  // An address with the version in it is a new one to npx.
  if (version) return spawnSync('npx', ['--yes', release(version), 'new', ...argv], { stdio: 'inherit', shell: process.platform === 'win32' }).status ?? 1;
  const root = resolve(rest[0]);
  if (existsSync(root) && readdirSync(root).some((f) => f !== '.git')) throw new Stop(`${root} is not empty. Choose a new folder, or run "add" in a game that exists.`);
  const name = basename(root).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[._-]+|-+$/g, '') || 'game';
  const parts = PARTS.filter((p) => opt[p]);
  if (parts.length === PARTS.length) parts.push(BOTH);
  const files = parts.reduce((all, p) => lay(all, filesOf(p, name)), filesOf('base', name));

  const pack = JSON.parse(files.get('package.json'));
  pack.dependencies = { [own.name]: engineFor(opt.engine), three: own.devDependencies.three, ...pack.dependencies };
  pack.devDependencies = Object.fromEntries(Object.entries({ ...Object.fromEntries(TOOLS.map((t) => [t, own.devDependencies[t]])), ...pack.devDependencies }).sort(([a], [b]) => (a < b ? -1 : 1)));
  files.set('package.json', json(pack));

  for (const [path, text] of files) write(root, path, text);
  // Claude reads CLAUDE.md, the others AGENTS.md. A link does not survive npm, and Windows may not allow one.
  try { symlinkSync('AGENTS.md', join(root, 'CLAUDE.md')); } catch { write(root, 'CLAUDE.md', '@AGENTS.md\n'); }

  let installed = false;
  if (!opt['no-install']) {
    if (!opt.json) console.log('Installing...');
    installed = spawnSync('npm', ['install', '--no-fund', '--no-audit', '--loglevel=error'], { cwd: root, stdio: opt.json ? 'ignore' : 'inherit', shell: process.platform === 'win32' }).status === 0;
    if (!installed) throw new Stop(`The files are in ${root}, but npm install failed. Run it there again.`);
  }
  const cd = relative(process.cwd(), root) || '.';
  if (opt.json) console.log(json({ ok: true, folder: root, installed, files: [...files.keys(), 'CLAUDE.md'].sort() }));
  else console.log(`${titleOf(name)} is in ${cd}\n\n  cd ${cd}\n${installed ? '' : '  npm install\n'}  npm run dev\n\nAGENTS.md there says where things go.`);
  return 0;
}

/** The package is not on npm: a game gets it from the release this command came from. A path becomes absolute, because npm reads it from the new folder. */
const engineFor = (spec) => {
  if (!spec) return release(own.version);
  const path = spec.replace(/^file:/, '');
  return /^(file:|\.|\/|[a-z]:\\)|\.tgz$/i.test(spec) && !/^https?:/.test(spec) ? `file:${resolve(path)}` : spec;
};
const write = (root, path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };

export async function add(argv) {
  const { rest, opt } = parse(argv, { flags: ['keep', 'json'] });
  const [part] = rest;
  if (rest.length !== 1 || !PARTS.includes(part)) throw new Stop(`Add what? Try: ${PARTS.map((p) => `add ${p}`).join(' or ')}`);
  const { root, pack } = project();
  if (!pack.dependencies?.[own.name] && !pack.devDependencies?.[own.name]) throw new Stop(`${root} is not a game made with ${own.name}: package.json does not name it.`);
  const name = pack.name ?? basename(root);
  const wanted = filesOf(part, name);
  if (existsSync(join(root, { party: 'worker.js', cloudflare: 'src/server.ts' }[part]))) lay(wanted, filesOf(BOTH, name));
  /** Every way a template has written a file before. Whoever still has one of these has not changed it. */
  const known = [filesOf('base', name), ...[...PARTS, BOTH].filter((p) => p !== part).map((p) => filesOf(p, name))];
  const done = [], same = [], changed = [];
  const plan = new Map();
  for (const [path, text] of wanted) {
    const file = join(root, path), now = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
    const next = now !== undefined && MERGED[path] ? MERGED[path](now, text) : text;
    if (now === next) same.push(path);
    else if (now === undefined || MERGED[path] || known.some((k) => k.get(path) === now)) { plan.set(path, next); done.push(path); }
    else changed.push(path);
  }
  if (changed.length && !opt.keep) {
    throw new Stop([`Nothing was written, because these files are not as the template made them:`, ...changed.map((f) => `  ${f}`),
      `Compare each with ${relative(root, template(part)) || template(part)}/ and take over what is missing.`,
      `Then run "add ${part} --keep": it writes everything else and leaves these alone.`].join('\n'));
  }
  for (const [path, text] of plan) write(root, path, text);
  if (opt.json) console.log(json({ ok: true, written: done, same, kept: changed }));
  else {
    console.log(done.length ? `Written: ${done.join(', ')}` : 'Everything was there already.');
    if (changed.length) console.log(`Left alone: ${changed.join(', ')}`);
    if (plan.has('package.json')) console.log('Run npm install.');
  }
  return 0;
}
