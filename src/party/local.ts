/** The referee behind Node's own server, for `vite dev`, `vite preview` and tests. Rooms live in memory only. */
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Http2SecureServer } from 'node:http2';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { isCode } from './names.ts';
import { Referee, isClean, refusal, type Effects } from './referee.ts';

interface Room { referee: Referee; sockets: Map<number, WebSocket>; timer?: NodeJS.Timeout }

export interface LocalOptions {
  /** At most so many seats in any room. Default 16. */
  most?: number;
  /** What `/party/ice` answers. Default none: on one network a direct line works. */
  ice?: RTCIceServer[];
}

/** Answers `/party/ws` and `/party/ice` on this server, before anybody else gets to see them. Leaves all other requests alone. */
export function attach(server: Server | Http2SecureServer, options: LocalOptions = {}): void {
  const rooms = new Map<string, Room>();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });

  const apply = (code: string, room: Room, fx: Effects, seat = -1, ws?: WebSocket) => {
    for (const c of fx.close) {
      const old = room.sockets.get(c.seat);
      room.sockets.delete(c.seat);
      old?.close(c.code, c.reason);
    }
    if (ws) room.sockets.set(seat, ws);
    for (const m of fx.send) room.sockets.get(m.to)?.send(m.text);
    clearTimeout(room.timer);
    if (!room.referee.state) rooms.delete(code);
    else if (fx.wake !== undefined) {
      room.timer = setTimeout(() => apply(code, room, room.referee.wake(Date.now())), Math.max(0, fx.wake - Date.now()) + 5);
      // A room must not keep the dev server from ending.
      room.timer.unref();
    }
  };

  const enter = (ws: WebSocket, query: URLSearchParams) => {
    ws.on('error', () => ws.terminate());
    const code = query.get('room');
    if (!isCode(code)) return ws.close(4400, 'bad');
    let room = rooms.get(code);
    if (!room) rooms.set(code, (room = { referee: new Referee(undefined, { most: options.most }), sockets: new Map() }));
    const mine = room;
    const got = mine.referee.enter(query.get('token') ?? undefined, query.get('new') === '1', Date.now(), Number(query.get('most')) || undefined);
    if (got.no) {
      const { text, code: why } = refusal(got.no);
      ws.send(text);
      ws.close(why, got.no);
      return apply(code, mine, got);
    }
    const seat = got.ok;
    apply(code, mine, got, seat, ws);
    ws.on('message', (data, binary) => {
      if (mine.sockets.get(seat) === ws) apply(code, mine, mine.referee.message(seat, binary ? undefined : String(data), Date.now()));
    });
    ws.on('close', (why) => {
      if (mine.sockets.get(seat) !== ws) return;
      mine.sockets.delete(seat);
      apply(code, mine, mine.referee.left(seat, isClean(why), Date.now()));
    });
  };

  const emitter = server as Server;
  emitter.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(request.url ?? '/', 'http://x');
    if (url.pathname !== '/party/ws') return;
    // Another website open in the same browser has no business here.
    const { origin, host } = request.headers;
    if (origin && URL.parse(origin)?.host !== (request.headers['x-forwarded-host'] ?? host)) return void socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    wss.handleUpgrade(request, socket, head, (ws) => enter(ws, url.searchParams));
  });

  // Vite has a listener of its own that answers everything, so ours has to come first and be the only one for this address.
  const emit = emitter.emit;
  emitter.emit = function (this: Server, name: string | symbol, ...args: unknown[]) {
    if (name === 'request') {
      const [request, response] = args as [IncomingMessage, ServerResponse];
      if (request.url?.split('?')[0] === '/party/ice') {
        response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        response.end(JSON.stringify(options.ice ?? []));
        return true;
      }
    }
    return Reflect.apply(emit, this, [name, ...args]) as boolean;
  } as typeof emit;
}
