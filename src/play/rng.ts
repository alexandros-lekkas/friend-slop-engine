/** Random numbers from a seed: the same seed gives the same numbers on every computer. */
export interface Rng {
  /** 0 up to, but not including, 1. */
  (): number;
  /** Where it is in its row. Keep it in the world and set it again, and the row goes on after a save or a new host. */
  state: number;
  range(from: number, to: number): number;
  /** A whole number, both ends included. */
  int(from: number, to: number): number;
  chance(share: number): boolean;
  pick<T>(list: readonly T[]): T;
  /** Picks by weight: { common: 6, rare: 1 }. */
  weigh<K extends string>(weights: Readonly<Record<K, number>>): K;
  /** A new list in another order. */
  shuffle<T>(list: readonly T[]): T[];
  /** Mostly near `middle`, never further off than `spread`. */
  near(middle: number, spread: number): number;
  /** A row of its own for one part of the game, so that a change there does not move everything after it. Does not use up a number. */
  fork(name: string | number): Rng;
}

/** Any text or number to a seed. */
export function seedOf(from: string | number): number {
  if (typeof from === 'number' && Number.isInteger(from)) return from >>> 0;
  let h = 0x811c9dc5;
  for (const c of String(from)) h = Math.imul(h ^ c.codePointAt(0)!, 0x01000193);
  return h >>> 0;
}

export function rng(seed: string | number): Rng {
  const start = seedOf(seed);
  let a = start;
  const next = (() => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }) as Rng;
  Object.defineProperty(next, 'state', { get: () => a, set: (v: number) => { a = v >>> 0; } });
  next.range = (from, to) => from + (to - from) * next();
  next.int = (from, to) => from + Math.floor(next() * (to - from + 1));
  next.chance = (share) => next() < share;
  next.pick = (list) => {
    if (!list.length) throw new Error('rng.pick(): the list is empty.');
    return list[Math.floor(next() * list.length)];
  };
  next.weigh = <K extends string>(weights: Readonly<Record<K, number>>) => {
    const keys = Object.keys(weights) as K[];
    let left = next() * keys.reduce((sum, k) => sum + weights[k], 0);
    for (const k of keys) if ((left -= weights[k]) < 0) return k;
    return keys[keys.length - 1];
  };
  next.shuffle = (list) => {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  // Three throws added up: nearly a bell, without log and cos, which differ between browsers.
  next.near = (middle, spread) => middle + spread * ((next() + next() + next()) * (2 / 3) - 1);
  next.fork = (name) => rng(`${start}/${name}`);
  return next;
}
