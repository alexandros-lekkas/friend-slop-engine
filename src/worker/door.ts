// The questions asked of every request before anything that costs is woken. The cheap ones come first.
import type { Env, Limiter } from './runtime.ts';

const SAFE = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
export const none = (status: number): Response => new Response(null, { status, headers: SAFE });
export const json = (data: unknown, status = 200, cache = 'no-store'): Response => Response.json(data, { status, headers: { ...SAFE, 'cache-control': cache } });

/** Whom a limit counts as one: an address, or one home's network where there are endless addresses. For counting only, never stored. */
export function sender(req: Request, groups = 4): string {
  const ip = req.headers.get('cf-connecting-ip') ?? '';
  if (!ip.includes(':')) return ip || 'unknown';
  const [a, b] = ip.split('::'), left = a ? a.split(':') : [], right = b ? b.split(':') : [];
  const all = b === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return all.slice(0, groups).map((g) => Number.parseInt(g, 16).toString(16)).join(':');
}
/** One of 64 shares of all senders. Budgets count by share, so one sender cannot use up the day, and a share says nothing about who it was. */
export function share(req: Request): number {
  let h = 2166136261;
  for (const c of sender(req, 3)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h ^ (h >>> 15)) >>> 26;
}

/** A page's own POST. Browsers say where it comes from; other programs can lie, so this keeps out only other websites. */
export function ownPost(req: Request, url: URL): boolean {
  return req.headers.get('origin') === url.origin && (req.headers.get('sec-fetch-site') ?? 'same-origin') === 'same-origin';
}
/** A page's own GET carries no Origin. Browsers without Sec-Fetch-Site still say which page it was. */
export function ownGet(req: Request, url: URL): boolean {
  const site = req.headers.get('sec-fetch-site');
  return (req.headers.get('origin') ?? url.origin) === url.origin
    && (site ? site === 'same-origin' : !!req.headers.get('referer')?.startsWith(`${url.origin}/`));
}
/** Sockets always carry an Origin, and no other rule protects them: a socket from another site is let in only if ORIGINS names it. */
export function ownSocket(req: Request, url: URL, also = ''): boolean {
  const origin = req.headers.get('origin');
  return !!origin && (origin === url.origin || also.split(',').some((o) => o.trim() === origin));
}

/** The keys carry the site, so two games whose made-up namespace ids are equal do not count together. Without a binding there is no limit. */
const passes = async (limiter: Limiter | undefined, key: string, delta?: number) =>
  !limiter || (await limiter.limit(delta ? { key, delta } : { key })).success;
export async function allowed(env: Env, url: URL, part: string, who: string, delta?: number): Promise<boolean> {
  return await passes(env.EACH, `${url.host} ${part} ${who}`, delta) && await passes(env.ALL, `${url.host} ${part}`);
}

/** The body, or nothing once it is longer than it may be. It is not trusted to say its own length, nor to ever end. */
export async function body(req: Request, most: number): Promise<Uint8Array<ArrayBuffer> | undefined> {
  if (Number(req.headers.get('content-length') ?? 0) > most) return undefined;
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader(), chunks: Uint8Array<ArrayBuffer>[] = [];
  const late = setTimeout(() => void reader.cancel().catch(() => {}), 15_000);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > most) { void reader.cancel().catch(() => {}); return undefined; }
      chunks.push(value as Uint8Array<ArrayBuffer>);
    }
  } finally { clearTimeout(late); }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}
export async function jsonBody(req: Request, most: number): Promise<{ value?: unknown; status?: number }> {
  const raw = await body(req, most);
  if (!raw) return { status: 413 };
  try { return { value: JSON.parse(new TextDecoder().decode(raw)) }; } catch { return { status: 400 }; }
}

/** Compares without telling by the time it takes how much of the key was right. */
async function same(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([a, b].map(async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))));
  return x!.reduce((off, v, i) => off | (v ^ y![i]!), 0) === 0;
}
/** For the owner of the game: nothing when the key is right, else the refusal. A wrong key counts for twelve requests, and without DESK_KEY there is no such door. */
export async function locked(req: Request, env: Env, url: URL): Promise<Response | undefined> {
  if (!env.DESK_KEY) return none(404);
  if (!await allowed(env, url, 'key', sender(req))) return none(429);
  if (await same(req.headers.get('authorization') ?? '', `Bearer ${env.DESK_KEY}`)) return undefined;
  await allowed(env, url, 'key', sender(req), 11);
  return none(404);
}

/** Static files answer a request for part of a file with the whole of it, and Apple's link preview then drops the film. */
export async function part(req: Request, file: Response): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } });
  const headers = new Headers(file.headers), head = req.method === 'HEAD';
  headers.set('x-content-type-options', 'nosniff'); // The site's _headers file does not reach what comes from here.
  headers.set('accept-ranges', 'bytes');
  const [, a, b] = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') ?? '') ?? [];
  if (file.status !== 200 || !(a || b)) return new Response(head ? null : file.body, { status: file.status, headers });
  const all = await file.arrayBuffer(), size = all.byteLength;
  const from = a ? Number(a) : Math.max(0, size - Number(b)), to = a && b ? Math.min(Number(b), size - 1) : size - 1;
  headers.delete('content-length');
  if (from > to) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
  headers.set('content-range', `bytes ${from}-${to}/${size}`);
  return new Response(head ? null : all.slice(from, to + 1), { status: 206, headers });
}
