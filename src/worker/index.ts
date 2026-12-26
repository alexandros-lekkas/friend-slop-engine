/**
 * The Cloudflare side of a game: static files, and what little it needs of a server. Runs on the Workers Free plan.
 *
 *   export { PartyRoom, Desk } from 'friend-slop-engine/worker';
 *   import { serve } from 'friend-slop-engine/worker';
 *   export default serve({ party: true });
 */
import { boardDoor, boardOptions, type BoardOptions } from './board.ts';
import { json, none, ownGet, part, sender, share, allowed } from './door.ts';
import { logDoor, logOptions, type LogOptions } from './log.ts';
import { hand, relayLimits, watch, type RelayOptions } from './relay.ts';
import { partyDoor, partyOptions, type PartyOptions } from './room.ts';
import type { Context, Env } from './runtime.ts';

export { PartyRoom } from './room.ts';
export { Desk } from './desk.ts';
export type { BoardOptions, BoardRule } from './board.ts';
export type { Kinds, Rule } from './clean.ts';
export type { Env, LogOptions, PartyOptions, RelayOptions };

export interface ServeOptions {
  /** Rooms for multiplayer at /party/ws. */
  party?: boolean | PartyOptions;
  /** Cloudflare TURN for players without a direct line. IT CAN COST MONEY: see relay.ts. Needs five secrets and a cron trigger. */
  relay?: boolean | RelayOptions;
  /** The anonymous play log at /log. */
  log?: boolean | LogOptions;
  /** Leaderboards at /board. */
  board?: boolean | BoardOptions;
  /** Films that must play in link previews, e.g. ['/cover.mp4']. Static files do not answer requests for a part. Add them to run_worker_first. */
  films?: string[];
}
const missing = (name: string, what: string) => {
  const why = `The binding ${name} is missing. ${what} Copy it from the package's templates/cloudflare/wrangler.jsonc.`;
  console.error(why);
  return new Response(why, { status: 503 });
};

export function serve({ party = false, relay = false, log = false, board = false, films = [] }: ServeOptions = {}): {
  fetch(req: Request, env: Env, ctx: Context): Promise<Response>;
  scheduled(event: unknown, env: Env): Promise<void>;
} {
  // Wrong options fail when the Worker starts, not when somebody plays.
  const rooms = party && partyOptions(party), turn = relay && relayLimits(relay === true ? {} : relay), logs = log && logOptions(log), boards = board && boardOptions(board);
  async function answer(req: Request, env: Env, url: URL): Promise<Response> {
    const { pathname } = url;
    if (rooms && pathname === '/party/ws') return env.PARTY ? partyDoor(req, env, url, rooms) : missing('PARTY', 'It is the Durable Object PartyRoom.');
    if (pathname === '/party/ice') {
      if (req.method !== 'GET') return none(405);
      if (!ownGet(req, url)) return none(403);
      // Both limits have to be there: whatever may cost money fails shut.
      const may = turn && env.DESK && env.EACH && env.ALL && await allowed(env, url, 'ice', sender(req));
      return json({ iceServers: may ? await hand(env, env.DESK!.getByName('relay'), share(req), turn) : [] });
    }
    if (logs && pathname === '/log') return env.DESK ? logDoor(req, env, url, env.DESK.getByName('log'), logs) : missing('DESK', 'It is the Durable Object Desk.');
    if (boards && pathname === '/board') return env.DESK ? boardDoor(req, env, url, env.DESK.getByName('board'), boards) : missing('DESK', 'It is the Durable Object Desk.');
    if (/^\/(party\/|log$|board$)/.test(pathname)) return none(404);
    if (!env.ASSETS) return none(404);
    return films.includes(pathname) ? part(req, await env.ASSETS.fetch(new URL(pathname, url))) : env.ASSETS.fetch(req);
  }
  return {
    async fetch(req, env, ctx) {
      const said = answer(req, env, new URL(req.url)).catch((e: unknown) => {
        // Also when the free day is used up. The game goes on without.
        console.error(e);
        return none(503);
      });
      // A page that closes sends its last report and is gone. Without this Cloudflare drops what is not done yet.
      ctx.waitUntil(said);
      return said;
    },
    async scheduled(_event, env) {
      if (turn && env.DESK) await watch(env, env.DESK.getByName('relay'), turn);
    },
  };
}
