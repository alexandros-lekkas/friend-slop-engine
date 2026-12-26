/** What the address says about measuring and testing. Safe to import where there is no page. */

/** Techniques that can be turned off one by one, to measure what each brings: `?without=still,lod`. */
export type Technique = 'still' | 'lod' | 'shadow' | 'settle' | 'warm' | 'governor';

let from: string | undefined;
let params = new URLSearchParams();
/** One value from the address, or null. */
export function param(name: string): string | null {
  const search = (globalThis as { location?: { search?: string } }).location?.search ?? '';
  if (search !== from) params = new URLSearchParams((from = search));
  return params.get(name);
}

export const without = (name: Technique): boolean => !!param('without')?.split(',').includes(name);

/** `?test`: fixed high quality, controls without a mouse lock, and `window.engine` for scripts. */
export const testing = (): boolean => param('test') !== null;

/** Adds to `window.engine`, only under `?test`: players should not find handles to the game there. */
export function expose(parts: Record<string, unknown>): void {
  if (!testing()) return;
  const page = globalThis as { engine?: Record<string, unknown> };
  page.engine = Object.assign(page.engine ?? {}, parts);
}
