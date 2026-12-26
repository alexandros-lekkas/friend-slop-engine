// Cloudflare's free day is for the whole account: 100,000 rows written, 5 million read, 5 GB kept. So each part gets a share of it, and
// each 64th of the senders a share of that. What is counted is what SQLite says it wrote, not an estimate.
export interface Limits {
  /** Rows one UTC day may write. */ rows: number;
  /** Bytes taken in a day. */ bytes: number;
  /** Posts a day of one 64th of the senders (`share` in door.ts). */ each: number;
  /** Bytes a day of one 64th of the senders. */ eachBytes: number;
}
export const MB = 1e6;
export const LIMITS = {
  /** A report writes two rows and one more when it goes: about 13,000 reports, or 100 hours of play a day. 30 days are at most 600 MB. */
  log: { rows: 40_000, bytes: 20 * MB, each: 3000, eachBytes: 6 * MB },
  /** The game's own test browsers, which must not use up the players' day. */
  test: { rows: 3000, bytes: 3 * MB, each: 1000, eachBytes: 3 * MB },
  board: { rows: 20_000, bytes: 60 * MB, each: 300, eachBytes: 10 * MB },
} satisfies Record<string, Limits>;
export type Part = keyof typeof LIMITS;
/** Rows a day the board may read for ranks. Above it, lists have no ranks. */
export const READS = 1_500_000;
/** Above this file size nothing is taken in. */
export const FILE = 1500 * MB;

export interface Spent { rows: number; bytes: number; mine: number; mineBytes: number }
export type Answer = 'ok' | 'day' | 'share';
/** May a post of `size` bytes come in? 'day': full for everybody until midnight UTC. 'share': this part of the senders had enough. */
export function may(spent: Spent, size: number, most: Limits): Answer {
  if (spent.rows >= most.rows || spent.bytes + size > most.bytes) return 'day';
  return spent.mine >= most.each || spent.mineBytes + size > most.eachBytes ? 'share' : 'ok';
}
