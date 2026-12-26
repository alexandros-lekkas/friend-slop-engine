import { configDefaults, defineConfig } from 'vitest/config';

// Long time limits, because the machine may be busy with other things.
// A template's tests run inside the game made from it, where the package has its name.
export default defineConfig({ test: { testTimeout: 30_000, exclude: [...configDefaults.exclude, 'templates/**', 'examples/**'] } });
