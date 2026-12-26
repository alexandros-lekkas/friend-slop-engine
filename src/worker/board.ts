// Leaderboards: what a page may post, checked before the store is woken.
//   GET    /board?board=lap&top=20          the best
//   GET    /board?board=lap&around=Name     the places round a name, or round &value=N; &each=5
//   GET    /board?replay=ID                 a run's recording
//   POST   /board                           { board, name, value, detail?, replay? }
//   POST   /board?board=lap&name=N&replay=ID   the recording itself, when the answer to the score asked for it
//   DELETE /board?board=lap&name=N          for the owner, with DESK_KEY
// A score is what the page says it is: min and max keep out nonsense, not cheats.
import { cleanName, nameKey } from './names.ts';
import { allowed, body, json, jsonBody, locked, none, ownPost, sender, share } from './door.ts';
import type { Env } from './runtime.ts';
import type { DeskApi } from './desk.ts';

export interface BoardRule {
  /** 'high' for points, 'low' for times. */
  best: 'high' | 'low';
  /** The range a real run can reach, in whole numbers (milliseconds, points). Default 0 to 2^53 - 1. */
  min?: number; max?: number;
}
export interface BoardOptions {
  /** One entry for each leaderboard. Default one called `main`, the highest first. */
  boards?: Record<string, BoardRule>;
  /** Bytes a recording may have, at most 1,000,000. Default 0: no recordings. */
  replay?: number;
}
export const TOP = 100, REPLAY_ID = /^[0-9a-f]{32}$/;
const BODY = 1024, DETAIL = 200, NUMBERS = 8;
/** One answer serves everybody at a location for so long. */
const FRESH = 10_000;

export function boardOptions(option: true | BoardOptions): Required<BoardOptions> {
  const { boards = { main: { best: 'high' as const } }, replay = 0 } = option === true ? {} : option;
  const names = Object.keys(boards);
  if (!names.length || names.length > 50 || !names.every((n) => /^[a-z0-9-]{1,40}$/.test(n))) throw new Error('board: give 1 to 50 boards named with a-z, 0-9 and -.');
  if (!(replay >= 0 && replay <= 1e6)) throw new Error('board: `replay` is a number of bytes, at most 1,000,000 (a Durable Object row holds 2 MB).');
  return { boards, replay };
}

export interface Entry { board: string; name: string; key: string; value: number; low: boolean; detail: string | null; replay: boolean }
/** Splits or counts to show beside the score: a list of up to 8 numbers, or up to 8 named ones. */
function detail(v: unknown): string | null | undefined {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'object') return undefined;
  const names = Array.isArray(v) ? [] : Object.keys(v), numbers = Object.values(v);
  if (numbers.length > NUMBERS || !numbers.every((n) => Number.isFinite(n)) || !names.every((n) => /^[a-z][A-Za-z0-9]{0,15}$/.test(n))) return undefined;
  const text = JSON.stringify(v);
  return text.length <= DETAIL ? text : undefined;
}
/** The entry, or which part of it is wrong. */
export function checkEntry(said: unknown, { boards, replay }: Required<BoardOptions>): Entry | string {
  if (!said || typeof said !== 'object') return 'body';
  const s = said as Record<string, unknown>;
  const rule = typeof s.board === 'string' && Object.hasOwn(boards, s.board) ? boards[s.board]! : undefined;
  if (!rule) return 'board';
  const name = cleanName(s.name);
  if (!name) return 'name';
  const value = s.value as number;
  if (!Number.isSafeInteger(value) || value < (rule.min ?? 0) || value > (rule.max ?? Number.MAX_SAFE_INTEGER)) return 'value';
  const more = detail(s.detail);
  if (more === undefined) return 'detail';
  return { board: s.board as string, name, key: nameKey(name), value, low: rule.best === 'low', detail: more, replay: s.replay === true && replay > 0 };
}

/** The last lists here. Keys come only from the game's own boards, so this stays small. */
const seen = new Map<string, { until: number; rows: unknown }>();
/** Until when the store need not be asked for a post, because it said it is full: for all, or for one share. */
const full = new Map<string | number, number>();
const isFull = (key: string | number, now: number) => (full.get(key) ?? 0) > now;
const refused = (why: string, status: number) => json({ refused: why }, status);
const whole = (v: string | null, or: number, most: number) => (v && /^\d{1,3}$/.test(v) ? Math.min(most, Math.max(1, Number(v))) : or);

export async function boardDoor(req: Request, env: Env, url: URL, desk: DeskApi, options: Required<BoardOptions>): Promise<Response> {
  const q = url.searchParams, who = sender(req, 3), now = Date.now();
  if (req.method === 'DELETE') {
    const no = await locked(req, env, url);
    if (no) return no;
    for (const key of seen.keys()) if (key.startsWith(`${q.get('board')} `)) seen.delete(key);
    return none(await desk.boardRemove(q.get('board') ?? '', nameKey(q.get('name') ?? '')) ? 204 : 404);
  }
  if (req.method === 'GET') {
    if (!await allowed(env, url, 'look', who)) return none(429);
    const id = q.get('replay');
    if (id !== null) {
      const bytes = REPLAY_ID.test(id) ? await desk.boardReplay(id) : undefined;
      // A recording never changes, so each browser asks once.
      return bytes ? new Response(bytes, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' } }) : none(404);
    }
    const board = q.get('board') ?? 'main', rule = Object.hasOwn(options.boards, board) ? options.boards[board]! : undefined;
    if (!rule) return refused('board', 400);
    const low = rule.best === 'low';
    if (q.has('around') || q.has('value')) {
      const value = q.has('value') ? Number(q.get('value')) : undefined;
      if (value !== undefined && !Number.isSafeInteger(value)) return refused('value', 400);
      return json(await desk.boardAround(board, low, value ?? nameKey(q.get('around')!.slice(0, 64)), whole(q.get('each'), 5, 20)));
    }
    const top = whole(q.get('top'), 20, TOP), key = `${board} ${top}`, had = seen.get(key);
    if (had && had.until > now) return json(had.rows);
    const rows = { rows: await desk.boardTop(board, low, top) };
    seen.set(key, { until: now + FRESH, rows });
    return json(rows);
  }
  if (req.method !== 'POST') return none(405);
  if (!ownPost(req, url)) return none(403);
  const group = share(req);
  if (isFull('day', now) || isFull(group, now)) return refused('busy', 429);
  if (!await allowed(env, url, 'board', who)) return refused('busy', 429);
  const heard = (answer: string) => { if (answer === 'day' || answer === 'share') full.set(answer === 'day' ? 'day' : group, now + 300_000); };

  if (q.has('replay')) {
    const id = q.get('replay')!, board = q.get('board') ?? '';
    if (!options.replay || !REPLAY_ID.test(id) || !Object.hasOwn(options.boards, board)) return refused('replay', 400);
    const bytes = await body(req, options.replay);
    if (!bytes?.length) return refused('size', 413);
    const answer = await desk.boardKeep(board, nameKey(q.get('name') ?? ''), id, bytes, group);
    heard(answer);
    return answer === 'ok' ? none(204) : answer === 'unknown' ? refused('replay', 404) : refused('busy', 429);
  }
  const { value, status } = await jsonBody(req, BODY);
  if (status) return refused('body', status);
  const entry = checkEntry(value, options);
  if (typeof entry === 'string') return refused(entry, 400);
  const answer = await desk.boardSubmit(entry, group);
  if (typeof answer === 'string') { heard(answer); return refused('busy', 429); }
  // Whoever posted wants to see it, at least from the same place.
  if (answer.improved) for (const key of seen.keys()) if (key.startsWith(`${entry.board} `)) seen.delete(key);
  return json(answer);
}
