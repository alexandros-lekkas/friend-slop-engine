/**
 * Gives the package another name, everywhere: node tools/rename.mjs <new-name> [--write]
 * Without --write it only says what would change. Short command names (bin) are left for you to choose.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2), write = args.includes('--write');
const at = args.indexOf('--root');
const root = at < 0 ? fileURLToPath(new URL('..', import.meta.url)) : args[at + 1];
const name = args.find((a, i) => !a.startsWith('--') && (at < 0 || i !== at + 1));
if (!name || !/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/.test(name) || name.length > 214) {
  console.error('Usage: node tools/rename.mjs <new-name> [--write]\nThe name must be one npm takes: small letters, digits and dashes, or @scope/name.');
  process.exit(1);
}
const old = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).name;
if (old === name) { console.log(`It is called ${name} already.`); process.exit(0); }

const LEAVE = new Set(['node_modules', '.git', 'dist', '.wrangler', '.shots', '.scratch']);
const TEXT = /\.(ts|js|mjs|cjs|json|jsonc|md|html|css|svg|txt|ya?ml)$|(^|[\\/])(gitignore|LICENSE)$/;
const plain = (s) => s.replace(/^@[^/]+\//, '');
const escaped = old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Not as a part of a longer name.
const whole = new RegExp(`(?<![\\w-]|@[\\w.-]*/|@)${escaped}(?![\\w-])`, 'g');
let files = 0, times = 0;
for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
  const path = join(entry.parentPath, entry.name), from = relative(root, path);
  if (!entry.isFile() || !TEXT.test(from) || from.split(/[\\/]/).some((part) => LEAVE.has(part))) continue;
  const text = readFileSync(path, 'utf8');
  let n = 0;
  let next = text.replace(whole, () => (n++, name));
  if (!n) continue;
  // A command cannot have a scope.
  if (from === 'package.json' && plain(name) !== name) next = next.replace(`"${name}": "bin/`, `"${plain(name)}": "bin/`);
  files++; times += n;
  console.log(`${String(n).padStart(4)}  ${from}`);
  if (write) writeFileSync(path, next);
}
console.log(`${old} -> ${name}: ${times} places in ${files} files${write ? '. Now run npm install and npm run build.' : '. Nothing was written: add --write.'}`);
