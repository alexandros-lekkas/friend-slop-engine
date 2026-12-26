// What a page may tell the log, field by field. Whatever is not listed is dropped, and nothing here is trusted: anybody can send to /log.
export type Rule = 'number' | 'yes' | 'word' | 'text' | 'numbers';
export type Kinds = Record<string, Record<string, Rule>>;

/** Text without control, direction or invisible characters, and without what follows # or ? in an address: an invitation has the room's code there. */
const text = (v: unknown, most: number): string | undefined => typeof v === 'string'
  ? v.slice(0, most * 2).replace(/\S+/g, (w) => (w.includes('://') ? w.replace(/[?#][^:)]*/g, '') : w)).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]+/gu, ' ')
    .replace(ADDRESS, '(address)').slice(0, most) : undefined;
/** Errors quote others: a server that refuses somebody may say their address. */
const ADDRESS = /\b\d{1,3}(?:\.\d{1,3}){3}\b|(?<![\w:])(?:[0-9a-f]{0,4}:){3,7}[0-9a-f]{0,4}(?![\w:])/gi;
const number = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e13 ? Math.round(v * 1000) / 1000 : undefined);
const RULES: Record<Rule, (v: unknown) => unknown> = {
  number, yes: (v) => (typeof v === 'boolean' ? v : undefined), word: (v) => text(v, 24), text: (v) => text(v, 900),
  numbers: (v) => (Array.isArray(v) ? v.slice(0, 40).map((n) => number(n) ?? 0) : undefined),
};

/** What `playlog` in browser-side `cloud` sends by itself. A game adds its own with `log: { kinds }`. */
export const KINDS: Kinds = {
  device: { device: 'word', os: 'word', browser: 'word', version: 'number', card: 'word', cores: 'number', memory: 'number', window: 'numbers', touch: 'yes', build: 'word' },
  loaded: { ms: 'number', paint: 'number', files: 'number', kb: 'number' },
  smooth: { ms: 'number' },
  speed: { doing: 'word', fps: 'number', mid: 'number', p99: 'number', worst: 'number', slow: 'number', stops: 'number', stood: 'number',
    level: 'word', calls: 'number', triangles: 'number', pixels: 'number', cpu: 'number', gpu: 'number', heap: 'number' },
  stop: { ms: 'number', doing: 'word' },
  error: { text: 'text', where: 'word', stack: 'text' },
  tab: { hidden: 'yes' }, unsent: { status: 'number' }, 'graphics-lost': {}, 'graphics-back': {}, 'mouse-lock-refused': {},
};
export interface Line { t: number; kind: string; [field: string]: unknown }

/** The lines of one report, at most 400, as they may be kept. */
export function clean(lines: unknown[], kinds: Kinds = KINDS): Line[] {
  const out: Line[] = [];
  for (const line of lines.slice(0, 400)) {
    if (!line || typeof line !== 'object') continue;
    const said = line as Record<string, unknown>, kind = said.kind;
    if (typeof kind !== 'string' || !Object.hasOwn(kinds, kind)) continue;
    const kept: Line = { t: number(said.t) ?? 0, kind };
    for (const [field, rule] of Object.entries(kinds[kind]!)) {
      const good = Object.hasOwn(said, field) && field !== 'kind' ? RULES[rule](said[field]) : undefined;
      if (good !== undefined) kept[field] = good;
    }
    out.push(kept);
  }
  return out;
}
