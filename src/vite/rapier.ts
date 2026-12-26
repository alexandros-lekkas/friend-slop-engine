/**
 * For games that use the physics engine `@dimforge/rapier3d-compat`. It comes as megabytes of text inside its script.
 * In the build this makes a file of its own out of it, which is a quarter less to download and nothing to decode.
 *
 *   plugins: [engine(), rapier({ unused: [/^rawdebugrenderpipeline_(?!new$)/, /^rawvehicle/] })]
 *
 * `unused` is the game's own choice: patterns for the engine's exported names it never needs. Calling one of them
 * later stops the game, so test every rule of the game on a build after changing the list.
 */
import type { Plugin } from 'vite';
import { lean } from './lean.ts';

export interface RapierOptions { unused?: RegExp[] }

export function rapier({ unused = [] }: RapierOptions = {}): Plugin {
  const file: Plugin = {
    name: 'engine:rapier',
    apply: 'build',
    transform(code, id) {
      if (!/@dimforge[\\/]rapier\dd(-\w+)*-compat/.test(id)) return;
      const found = /[\w$]+\.toByteArray\("(AGFzbQ[^"]+)"\)\.buffer/.exec(code);
      // Other files of the package pass here too; only the one that names the text may complain.
      if (!found) return code.includes('AGFzbQ') ? this.error('Rapier is packed in another way now. Take rapier() out of vite.config.ts, or update this package.') : undefined;
      const raw = Buffer.from(found[1], 'base64');
      const ref = this.emitFile({ type: 'asset', name: 'physics.wasm', source: unused.length ? lean(raw, unused) : raw });
      return { code: code.replace(found[0], () => `fetch(import.meta.ROLLUP_FILE_URL_${ref}).then(function(r){if(!r.ok)throw Error('physics.wasm: '+r.status);return r})`), map: null };
    },
  };
  // The simulation often runs in a worker, which Vite builds with plugins of its own.
  return { ...file, config: () => ({ worker: { plugins: () => [file] } }) };
}
