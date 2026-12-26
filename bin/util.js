/** Small things every command needs. */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { cpus, loadavg } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const HOME = fileURLToPath(new URL('..', import.meta.url));
export const own = JSON.parse(readFileSync(join(HOME, 'package.json'), 'utf8'));

/** A mistake the user can put right: printed without a stack. */
export class Stop extends Error {}

/** `flags` take no value, `values` take the word after them. Anything else that starts with -- is a mistake. */
export function parse(argv, { flags = [], values = [] } = {}) {
  const rest = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    const [name, inline] = argv[i].startsWith('--') ? argv[i].slice(2).split(/=(.*)/s) : [];
    if (name === undefined) rest.push(argv[i]);
    else if (flags.includes(name)) opt[name] = true;
    else if (values.includes(name)) {
      opt[name] = inline ?? argv[++i];
      if (opt[name] === undefined || (inline === undefined && opt[name].startsWith('--'))) throw new Stop(`--${name} needs a value.`);
    } else throw new Stop(`There is no --${name} here. Try: ${[...flags, ...values].map((f) => `--${f}`).join(' ')}`);
  }
  return { rest, opt };
}

/** The game in this folder. */
export function project(root = process.cwd()) {
  const file = join(root, 'package.json');
  if (!existsSync(file)) throw new Stop(`No package.json in ${root}. Run this in the folder of a game.`);
  return { root, pack: JSON.parse(readFileSync(file, 'utf8')) };
}

/** Loads a module the game has installed, not one of ours, so both use the same version. */
export async function theirs(root, name) {
  try {
    return await import(pathToFileURL(createRequire(join(root, 'package.json')).resolve(name)).href);
  } catch (e) {
    if (e.code !== 'MODULE_NOT_FOUND' && e.code !== 'ERR_MODULE_NOT_FOUND') throw e;
    throw new Stop(`${name} is not installed here. Run: npm install${name === 'vite' ? '' : ` --save-dev ${name}`}`);
  }
}

export const freePort = () => new Promise((done, fail) => {
  const s = createServer().once('error', fail).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); });
});

export const median = (list) => {
  const l = [...list].sort((a, b) => a - b), m = l.length >> 1;
  return l.length ? (l.length % 2 ? l[m] : (l[m - 1] + l[m]) / 2) : NaN;
};
/** How busy the machine is: numbers taken on a busy one say little. */
export const load = () => ({ load: +loadavg()[0].toFixed(1), threads: cpus().length });
export const busy = ({ load: l, threads }) => (l > threads * 0.5 ? ` (busy: times are not to be trusted)` : '');
