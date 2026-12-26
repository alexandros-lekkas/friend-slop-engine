// One Durable Object for each room code. All rules are in party/referee.ts; this ties seats to sockets and keeps the room over a sleep.
import { DurableObject } from 'cloudflare:workers';
import { LIMITS, Referee, isClean, refusal, type Effects, type RefereeState } from '../party/referee.ts';
import { isCode } from '../party/names.ts';
import { allowed, none, ownSocket, sender } from './door.ts';
import { socketPair, upgraded, type Env, type Socket, type State } from './runtime.ts';

export interface PartyOptions { /** Players in a room. Default 8, at most 16. */ most?: number }
export function partyOptions(option: true | PartyOptions): Required<PartyOptions> {
  const { most = LIMITS.most } = option === true ? {} : option;
  if (!(Number.isInteger(most) && most >= 1 && most <= 16)) throw new Error('party: `most` is 1 to 16 players.');
  return { most };
}
const TOKEN = /^[0-9a-f]{32}$/;

/** A browser cannot read why an upgrade was refused, so it is let in, told, and shown out. */
function turnAway(why: { text: string; code: number }): Response {
  const [client, server] = socketPair();
  server.accept();
  server.send(why.text);
  server.close(why.code, 'no');
  return upgraded(client);
}
/** GET /party/ws?room=ABCDE&new=1, or &token=... for a seat one had. Nothing wakes a room before all of this is right. */
export async function partyDoor(req: Request, env: Env, url: URL, { most }: Required<PartyOptions>): Promise<Response> {
  if (req.method !== 'GET') return none(405);
  if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return none(426);
  if (!ownSocket(req, url, env.ORIGINS)) return none(403);
  const q = url.searchParams, room = q.get('room'), token = q.get('token');
  if (!isCode(room) || (token !== null && !TOKEN.test(token))) return none(400);
  if (!await allowed(env, url, 'party', sender(req))) return turnAway({ text: '{"t":"no","why":"limit"}', code: 4429 });
  const to = new URL('/', url);
  to.searchParams.set('most', String(most));
  if (token) to.searchParams.set('token', token);
  if (q.get('new') === '1') to.searchParams.set('new', '1');
  return env.PARTY!.getByName(room).fetch(new Request(to, { headers: { upgrade: 'websocket' } }));
}

export class PartyRoom extends DurableObject<Env> {
  private referee: Referee;
  private alarmAt: number | undefined;

  constructor(ctx: State, env: Env) {
    super(ctx, env);
    // Answered without waking the room, so somebody who sits in it for an evening costs nothing.
    const Pair = (globalThis as { WebSocketRequestResponsePair?: new (ask: string, answer: string) => unknown }).WebSocketRequestResponsePair;
    if (Pair) ctx.setWebSocketAutoResponse(new Pair('ping', 'pong'));
    this.alarmAt = ctx.storage.kv.get<number>('wake');
    this.referee = new Referee(ctx.storage.kv.get<RefereeState>('room'));
    // After a sleep everybody is still here. After a move to another machine nobody is.
    if (this.referee.state) this.apply(this.referee.present(ctx.getWebSockets().flatMap((ws) => this.seat(ws) ?? []), Date.now()));
  }

  /** The seat of a socket, or nothing once it was shown out. */
  private seat(ws: Socket): number | undefined {
    const seat = ws.deserializeAttachment();
    return typeof seat === 'number' ? seat : undefined;
  }
  private apply(fx: Effects, seated?: () => void): void {
    const now = this.ctx.getWebSockets();
    for (const { seat, code, reason } of fx.close) for (const ws of now) if (this.seat(ws) === seat) {
      // What was still to be said to them ("the room is too old") goes before the door shuts.
      for (const m of fx.send) if (m.to === seat && !seated) this.say(ws, m.text);
      ws.serializeAttachment(null);
      try { ws.close(code, reason); } catch { /* Gone already. */ }
    }
    seated?.();
    if (fx.send.length) {
      const by = new Map<number, Socket>();
      for (const ws of this.ctx.getWebSockets()) { const seat = this.seat(ws); if (seat !== undefined) by.set(seat, ws); }
      for (const { to, text } of fx.send) { const ws = by.get(to); if (ws) this.say(ws, text); }
    }
    const { kv } = this.ctx.storage;
    if (fx.save) {
      if (this.referee.state) kv.put('room', this.referee.state);
      else kv.delete('room');
    }
    // An alarm that is already set for then, or earlier, is left: each one set is a row, and a call too early does no harm.
    if (fx.wake === undefined || (this.alarmAt !== undefined && this.alarmAt <= fx.wake && this.alarmAt > Date.now())) return;
    this.alarmAt = fx.wake;
    kv.put('wake', fx.wake);
    this.ctx.waitUntil(this.ctx.storage.setAlarm(fx.wake));
  }
  private say(ws: Socket, text: string): void {
    try { ws.send(text); } catch { /* Its close comes as an event of its own. */ }
  }

  async fetch(req: Request): Promise<Response> {
    const q = new URL(req.url).searchParams;
    const came = this.referee.enter(q.get('token') ?? undefined, q.get('new') === '1', Date.now(), Number(q.get('most')));
    const { ok } = came;
    if (ok === undefined) {
      this.apply(came);
      return turnAway(refusal(came.no));
    }
    const [client, server] = socketPair();
    this.apply(came, () => {
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment(ok);
    });
    return upgraded(client);
  }
  webSocketMessage(ws: Socket, raw: unknown): void {
    const seat = this.seat(ws);
    if (seat !== undefined) this.apply(this.referee.message(seat, raw, Date.now()));
  }
  webSocketClose(ws: Socket, code: number): void {
    const seat = this.seat(ws);
    ws.serializeAttachment(null);
    try { ws.close(1000); } catch { /* The runtime may have answered already. */ }
    if (seat !== undefined) this.apply(this.referee.left(seat, isClean(code), Date.now()));
  }
  webSocketError(ws: Socket): void { this.webSocketClose(ws, 1006); }
  async alarm(): Promise<void> {
    this.alarmAt = undefined;
    this.apply(this.referee.wake(Date.now()));
    // Nothing of an old room stays behind, not even an empty table.
    if (!this.referee.state) await this.ctx.storage.deleteAll();
  }
}
