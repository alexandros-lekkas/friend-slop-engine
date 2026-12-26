// The door of the play log. POST /log takes a report from a page (`playlog` in cloud), GET /log?since=N&days=7 gives them back to whoever has DESK_KEY.
import { KINDS, clean, type Kinds } from './clean.ts';
import { allowed, json, jsonBody, locked, none, ownPost, sender, share } from './door.ts';
import type { Env } from './runtime.ts';
import type { DeskApi } from './desk.ts';

export interface LogOptions {
  /** What the game itself may write with `log.note(kind, fields)`, field by field. Never let it carry what somebody typed. */
  kinds?: Kinds;
  /** Days a report is kept, at most 90. Default 30. */
  days?: number;
}
export function logOptions(option: true | LogOptions): Required<LogOptions> {
  const { kinds = {}, days = 30 } = option === true ? {} : option;
  if (!(days >= 1 && days <= 90)) throw new Error('log: `days` is 1 to 90.');
  const own = Object.keys(kinds).find((k) => Object.hasOwn(KINDS, k));
  if (own) throw new Error(`log: the engine has a kind "${own}" already. Choose another name.`);
  return { kinds: { ...KINDS, ...kinds }, days };
}
const TOO_MUCH = 60_000;
/** Until when the store need not be asked, because it said it is full: for all, or for one share. */
const full = new Map<string | number, number>();
const isFull = (key: string | number, now: number) => (full.get(key) ?? 0) > now;

export async function logDoor(req: Request, env: Env, url: URL, desk: DeskApi, { kinds, days }: Required<LogOptions>): Promise<Response> {
  if (req.method === 'GET') {
    const no = await locked(req, env, url);
    return no ?? json(await desk.logSince(Number(url.searchParams.get('since')) || 0, Number(url.searchParams.get('days')) || 0));
  }
  if (req.method !== 'POST') return none(405);
  if (!ownPost(req, url)) return none(403);
  if (!/^(text\/plain|application\/json)\b/.test(req.headers.get('content-type') ?? '')) return none(415);
  const now = Date.now(), group = share(req);
  if (isFull('day', now) || isFull(group, now) || !await allowed(env, url, 'log', sender(req))) return none(429);
  const { value, status } = await jsonBody(req, TOO_MUCH);
  if (status) return none(status);
  const { id, n, lines, test } = (value ?? {}) as Record<string, unknown>;
  if (typeof id !== 'string' || !/^[a-z0-9]{6,20}$/.test(id) || !Array.isArray(lines)) return none(400);
  const kept = clean(lines, kinds);
  if (!kept.length) return none(400);
  const tested = test === true || /Headless/.test(req.headers.get('user-agent') ?? '');
  const answer = await desk.logAdd({ visit: id, test: tested, share: group, days, body: JSON.stringify({ n: Math.min(1e6, Math.max(0, Math.trunc(Number(n)) || 0)), lines: kept }) });
  if (answer === 'ok') return none(204);
  if (!tested) full.set(answer === 'day' ? 'day' : group, now + 300_000);
  return none(429);
}
