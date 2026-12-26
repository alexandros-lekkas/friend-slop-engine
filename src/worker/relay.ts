// Cloudflare's relay (TURN) for friends whose networks allow no direct line, and the guard that bounds what it may cost.
// IT CAN COST MONEY. Cloudflare's TURN page lists $0.05 per GB sent to players and calls it free only together with its SFU; its billing FAQ
// speaks of 1,000 GB a month free for both. Read your own bill, not this comment. Cloudflare offers no cap of its own, so here
// whatever is not known counts as no: no fresh count, no limit binding, no secret, no reservation, then no relay. Direct lines still work.
import type { Env } from './runtime.ts';

const GB = 1e9, MINUTE = 60_000, DAY = 864e5;
export interface RelayOptions {
  /** GB in 31 days from which nobody gets access any more. Default 20, about one dollar. The whole account's relay traffic counts. */
  month?: number;
  /** The same for one UTC day. Default a fifth of `month`. */
  day?: number;
}
export interface RelayLimits { month: number; day: number; end: number; endDay: number; grants: number; grantsMonth: number; grantsShare: number }
/** From `end` on the key itself is deleted, which also cuts off access already given. */
export function relayLimits({ month = 20, day = month / 5 }: RelayOptions = {}): RelayLimits {
  if (!(month > 0 && day > 0)) throw new Error('relay: `month` and `day` are gigabytes above zero. To turn the relay off, use relay: false.');
  return { month: month * GB, day: day * GB, end: month * 1.25 * GB, endDay: day * 2 * GB, grants: 300, grantsMonth: 3000, grantsShare: 60 };
}
/** A count older than this is none: with the five-minute schedule, two in a row may fail. */
export const STALE = 12 * MINUTE;
/** Seconds one access lasts. The browser asks again before that. */
export const TTL = 1800;

export interface Used { month: number; day: number }
export interface RelayState extends Used {
  key: string; at: number; stopped: boolean;
  /** Accesses given, by UTC day number, and today's by share of the senders. */
  issued: Record<string, number>; shares: { day: number; given: Record<string, number> };
}
/** Takes in what Cloudflare counted. A stop stays with the key even when the usage falls again. */
export function counted(state: RelayState | undefined, key: string, { month, day }: Used, at: number, most: RelayLimits): RelayState {
  if (state && state.key === key && state.at > at) return state;
  const stopped = (state?.key === key && state.stopped) || month >= most.end || day >= most.endDay;
  return { key, month, day, at, stopped, issued: state?.issued ?? {}, shares: state?.shares ?? { day: 0, given: {} } };
}
/** May one more access be given? The new state if so: it is counted before it is made, so a failure costs one and never gives one too many. */
export function reserve(state: RelayState | undefined, key: string, share: number, now: number, most: RelayLimits): RelayState | undefined {
  if (!state || state.key !== key || state.stopped || now < state.at || now - state.at >= STALE || !(state.month < most.month && state.day < most.day)) return undefined;
  const today = Math.floor(now / DAY);
  const issued = Object.fromEntries(Object.entries(state.issued).filter(([d]) => Number(d) >= today - 30));
  const given = state.shares.day === today ? state.shares.given : {};
  const total = Object.values(issued).reduce((a, n) => a + n, 0);
  if ((issued[today] ?? 0) >= most.grants || total >= most.grantsMonth || (given[share] ?? 0) >= most.grantsShare) return undefined;
  return { ...state, issued: { ...issued, [today]: (issued[today] ?? 0) + 1 }, shares: { day: today, given: { ...given, [share]: (given[share] ?? 0) + 1 } } };
}

export interface RelayStore {
  /** Says whether the relay has to end. */
  relayCounted(key: string, used: Used, at: number, most: RelayLimits): boolean | Promise<boolean>;
  relayReserve(key: string, share: number, most: RelayLimits): boolean | Promise<boolean>;
}
type Get = (url: string, init: RequestInit) => Promise<Response>;
const ask: Get = (url, init) => fetch(url, init);
const API = 'https://api.cloudflare.com/client/v4';
const soon = () => AbortSignal.timeout(5000);
const configured = (env: Env) => !!(env.TURN_KEY_ID && env.TURN_KEY_SECRET && env.TURN_WATCH_TOKEN && env.TURN_DELETE_TOKEN && env.CF_ACCOUNT_ID);

/** The last 31 days, so it does not matter on which day the bill's month begins. */
const USED = `query($account: String!, $from: Date!, $today: Date!) { viewer { accounts(filter: { accountTag: $account }) {
  month: callsTurnUsageAdaptiveGroups(limit: 1, filter: { date_geq: $from }) { sum { egressBytes } }
  day: callsTurnUsageAdaptiveGroups(limit: 1, filter: { date_geq: $today }) { sum { egressBytes } }
} } }`;
const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10);

/** What Cloudflare counted in 31 days and today, in bytes. Throws when it does not say. */
export async function used(env: Env, get: Get = ask, now = Date.now()): Promise<Used> {
  const res = await get(`${API}/graphql`, {
    method: 'POST', signal: soon(), headers: { authorization: `Bearer ${env.TURN_WATCH_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query: USED, variables: { account: env.CF_ACCOUNT_ID, from: dayOf(now - 30 * DAY), today: dayOf(now) } }),
  });
  type Rows = { sum?: { egressBytes?: unknown } }[];
  const { data, errors } = await res.json() as { data?: { viewer?: { accounts?: { month?: Rows; day?: Rows }[] } }; errors?: unknown[] };
  const account = data?.viewer?.accounts?.[0];
  if (!res.ok || errors?.length || !Array.isArray(account?.month) || !Array.isArray(account.day)) throw new Error('relay: Cloudflare gave no count. Check TURN_WATCH_TOKEN (Account Analytics read) and CF_ACCOUNT_ID.');
  const sum = (rows: Rows) => rows.reduce((all, r) => {
    const n = r?.sum?.egressBytes;
    if (!Number.isSafeInteger(n) || (n as number) < 0) throw new Error('relay: Cloudflare gave a count that is none');
    return all + (n as number);
  }, 0);
  return { month: sum(account.month), day: sum(account.day) };
}
/** The end of the relay: the game's own key goes, and nothing else. */
export async function deleteKey(env: Env, get: Get = ask): Promise<void> {
  const said: number[] = [];
  // The second is the old name of the first, until September 2027.
  for (const at of ['realtime', 'calls']) {
    const res = await get(`${API}/accounts/${env.CF_ACCOUNT_ID}/${at}/turn_keys/${env.TURN_KEY_ID}`, { method: 'DELETE', signal: soon(), headers: { authorization: `Bearer ${env.TURN_DELETE_TOKEN}` } });
    if (res.ok) return;
    said.push(res.status);
  }
  // Both 404: it is gone already.
  if (said.some((s) => s !== 404)) throw new Error(`relay: the key is still there (${said}). Delete it by hand in the dashboard.`);
}
/** On a schedule. An error shows in the Worker's own list, and after twelve minutes of them nobody gets access. */
export async function watch(env: Env, store: RelayStore, most: RelayLimits, get: Get = ask, now = Date.now()): Promise<void> {
  if (!configured(env)) return;
  const bytes = await used(env, get, now);
  let stop = bytes.month >= most.end || bytes.day >= most.endDay;
  // The key goes even when the store cannot be reached.
  try { stop = await store.relayCounted(env.TURN_KEY_ID!, bytes, now, most) || stop; } finally { if (stop) await deleteKey(env, get); }
}

/** Few servers, because every one more makes the search slower: the quick way, one through walls that let only the web pass, and one that looks like the web. */
const WAYS = [/^turn:[^?]+:3478\?transport=udp$/, /^turn:[^?]+:(80|443)\?transport=tcp$/, /^turns:[^?]+:443\?transport=tcp$/];
export interface IceServer { urls: string[]; username: string; credential: string }
const few = (servers: unknown): IceServer[] => ([servers].flat() as (Partial<IceServer> | undefined)[]).filter((s) => s?.username && s.credential).slice(0, 1).map((s) => ({
  urls: WAYS.map((way) => [s!.urls ?? []].flat().find((u) => way.test(u))).filter((u) => u !== undefined), username: s!.username!, credential: s!.credential!,
})).filter((s) => s.urls.length);

/** The servers for one page, or none: then it plays as it would without a relay. */
export async function hand(env: Env, store: RelayStore, share: number, most: RelayLimits, get: Get = ask): Promise<IceServer[]> {
  if (!configured(env)) return [];
  try {
    if (!await store.relayReserve(env.TURN_KEY_ID!, share, most)) return [];
    const res = await get(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: 'POST', signal: soon(), headers: { authorization: `Bearer ${env.TURN_KEY_SECRET}`, 'content-type': 'application/json' }, body: JSON.stringify({ ttl: TTL }),
    });
    return res.ok ? few((await res.json() as { iceServers?: unknown }).iceServers) : [];
  } catch { return []; }
}
