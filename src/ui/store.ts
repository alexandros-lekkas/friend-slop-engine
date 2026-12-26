/**
 * What a player chooses, remembered by the browser. Whatever is stored is checked value by value,
 * so an old, broken or hand-made one falls back to how the game comes instead of breaking it.
 */
export type Check<V> = (value: unknown) => V | undefined;
export type Checks<T> = { [K in keyof T]?: Check<T[K]> };

export interface Store<T extends object> {
  /** The values now. Read them, and change them only with `set`. */
  readonly now: Readonly<T>;
  set<K extends keyof T>(name: K, value: T[K]): void;
  /** Runs at once with every value, and again after each change. Returns what stops it. */
  on(f: (now: Readonly<T>, changed?: PropertyKey) => void): () => void;
  reset(): void;
}

export const within = (low: number, high: number): Check<number> => (v) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(high, Math.max(low, v)) : undefined;
export const oneOf = <const V>(...values: V[]): Check<V> => (v) => values.find((one) => one === v);

/** The browser throws when site data is blocked, so every reader has to cope with nothing. */
function box(): Storage | undefined {
  try { return globalThis.localStorage ?? undefined; } catch { return undefined; }
}

const sameKind = (v: unknown, like: unknown): boolean =>
  typeof v === typeof like && Array.isArray(v) === Array.isArray(like) && (v === null) === (like === null) && (typeof v !== 'number' || Number.isFinite(v));

/** `key` is the name in localStorage: make it the game's own, because games on one address share it. */
export function store<T extends object>(key: string, defaults: T, checks: Checks<NoInfer<T>> = {}): Store<T> {
  const now = structuredClone(defaults);
  const names = Object.keys(defaults) as (keyof T)[];
  const heard = new Set<(now: Readonly<T>, changed?: PropertyKey) => void>();
  const sound = <K extends keyof T>(name: K, v: unknown): T[K] | undefined => {
    const check = checks[name];
    return check ? check(v) : sameKind(v, defaults[name]) ? (v as T[K]) : undefined;
  };
  try {
    const saved: unknown = JSON.parse(box()?.getItem(key) ?? 'null');
    if (saved && typeof saved === 'object') for (const name of names) {
      if (!Object.hasOwn(saved, name)) continue;
      const value = sound(name, (saved as T)[name]);
      if (value !== undefined) now[name] = value;
    }
  } catch { /* Not JSON: as the game comes. */ }
  const keep = () => { try { box()?.setItem(key, JSON.stringify(now)); } catch { /* Full or blocked: it holds until the page closes. */ } };
  return {
    now,
    set(name, value) {
      if (!Object.hasOwn(defaults, name)) throw new Error(`store("${key}") has no "${String(name)}". Add it to the defaults.`);
      const good = sound(name, value);
      if (good === undefined || good === now[name]) return;
      now[name] = good;
      keep();
      for (const f of heard) f(now, name);
    },
    on(f) {
      heard.add(f);
      f(now);
      return () => void heard.delete(f);
    },
    reset() {
      Object.assign(now, structuredClone(defaults));
      keep();
      for (const f of heard) f(now);
    },
  };
}

/** What the pause menu can change, besides the quality, which the stage remembers itself. Spread it into a game's own: `store('garden', { ...BASICS, hat: 0 }, CHECKS)`. */
export interface Basics {
  /** Loudness, from 0 to 1. */
  sounds: number; music: number; voices: number;
  /** How far the view turns, 1 is as the game comes. */
  look: number;
  /** Up is down. */
  flip: boolean;
}
export const BASICS: Basics = { sounds: 0.8, music: 0.6, voices: 1, look: 1, flip: false };
export const CHECKS: Checks<Basics> = {
  sounds: within(0, 1), music: within(0, 1), voices: within(0, 1), look: within(0.2, 3),
};
