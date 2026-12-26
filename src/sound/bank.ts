/** What a game writes down about its sounds, and what the page and the worker say to each other. */
import type { Rng, Wave } from './dsp.ts';

/** `world` has a place, `body` is your own (steps, breath), `music` steps back for loud things, `ui` is never muffled or paused. */
export type Bus = 'world' | 'body' | 'music' | 'ui';

export interface About {
  /** How loud it is at `near` metres or closer, in LUFS. Around -36 for a soft step, -29 for a click, -20 for a hit, -14 for a bang. Default -23. */
  lufs?: number;
  /** How many different takes, so nothing repeats exactly. A phone makes half of them, but at least two. Default 1. */
  takes?: number;
  /** Heard at full strength up to here, in metres. Default 4. */
  near?: number;
  /** Silent from here. Default 40. */
  far?: number;
  /** It repeats for ever. Its end must run into its beginning: make it with `looped`. */
  loop?: boolean;
  /** Default `world` when it is played at a place, else `body`. */
  bus?: Bus;
}
/** A sound made in code, in the worker. */
export interface MadeSound extends About {
  /** Mono, at RATE samples a second. Its loudness is set afterwards, so only the balance inside it matters. Use `rng`, not Math.random, or it differs at every visit. */
  make(rng: Rng, take: number): Wave;
  /** Smaller is made sooner. Default 1. What the first seconds need is 0. */
  rank?: number;
  /** Each take is a different note or stage, so a phone needs all of them. */
  all?: boolean;
  /** Nothing in it above 5 kHz, so it is kept at half the speed in half the memory. Without this the worker finds out by itself. */
  dull?: boolean;
  /** Made only when `sound.need(name)` or `sound.play` asks for it. For what few matches have. */
  rare?: boolean;
}
/** A recording. The page fetches it when it is first asked for. In a worker file: `url: new URL('./door.mp3', import.meta.url).href`. */
export interface FileSound extends About {
  url: string;
  /** Seconds at both ends that a loop leaves out. MP3 adds silence there: export with 0.2 s of the loop's own sound on each side and say 0.2. */
  pad?: number;
}
export type Recipe = MadeSound | FileSound;
export type Bank = Record<string, Recipe>;

/** What the page needs to know of a sound. */
export interface Info extends About { url?: string; pad?: number; rare?: boolean }

export type Ask = { t: 'start'; small: boolean } | { t: 'need'; name: string } | { t: 'ease'; on: boolean };
export type Told =
  | { t: 'bank'; about: Record<string, Info> }
  | { t: 'sound'; name: string; take: number; rate: number; wave: Wave }
  | { t: 'broken'; name: string; why: string }
  /** Nothing is left to do. `made` this time, `kept` from an earlier visit, `more`: rare ones could still be asked for. */
  | { t: 'done'; made: number; kept: number; more: boolean };

export const isFile = (r: Recipe): r is FileSound => 'url' in r;
export const takesOf = (r: Recipe, small: boolean): number => {
  const n = Math.max(1, r.takes ?? 1);
  return isFile(r) ? 1 : small && !r.all ? Math.min(n, Math.max(2, Math.ceil(n / 2))) : n;
};

/** Every take in the order to make them: by rank, one take of everything first, then the second of everything. */
export function order(bank: Bank, small: boolean): [name: string, take: number][] {
  const names = Object.keys(bank).filter((n) => { const r = bank[n]; return !isFile(r) && !r.rare; });
  const rank = (n: string) => (bank[n] as MadeSound).rank ?? 1;
  names.sort((a, b) => rank(a) - rank(b));
  const list: [string, number][] = [];
  const most = Math.max(0, ...names.map((n) => takesOf(bank[n], small)));
  for (let take = 0; take < most; take++) for (const n of names) if (take < takesOf(bank[n], small)) list.push([n, take]);
  return list;
}

export const about = (bank: Bank): Record<string, Info> => Object.fromEntries(Object.entries(bank).map(([name, r]) => {
  const { lufs, takes, near, far, loop, bus } = r;
  return [name, { lufs, takes, near, far, loop, bus, ...(isFile(r) ? { url: r.url, pad: r.pad } : { rare: r.rare }) }];
}));
