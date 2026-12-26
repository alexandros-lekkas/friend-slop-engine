// What this package uses of Cloudflare's runtime, and no more. See cloudflare.d.ts for why.
export interface Cursor { toArray(): Record<string, SqlValue>[]; readonly rowsRead: number; readonly rowsWritten: number }
export type SqlValue = string | number | null | ArrayBuffer;
export interface Sql { exec(query: string, ...values: (SqlValue | Uint8Array)[]): Cursor; readonly databaseSize: number }
export interface Storage {
  sql: Sql;
  kv: { get<T>(key: string): T | undefined; put(key: string, value: unknown): void; delete(key: string): boolean };
  transactionSync<T>(f: () => T): T;
  getAlarm(): Promise<number | null>;
  setAlarm(at: number): Promise<void>;
  deleteAlarm(): Promise<void>;
  deleteAll(): Promise<void>;
}
export interface Socket {
  readonly readyState: number;
  accept(): void;
  send(data: string | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}
export interface State {
  storage: Storage;
  acceptWebSocket(ws: Socket, tags?: string[]): void;
  getWebSockets(tag?: string): Socket[];
  setWebSocketAutoResponse(pair?: unknown): void;
  waitUntil(p: Promise<unknown>): void;
}
export interface Context { waitUntil(p: Promise<unknown>): void }
export interface Limiter { limit(options: { key: string; delta?: number }): Promise<{ success: boolean }> }
export interface Namespace<T> { getByName(name: string): T }
export interface Fetcher { fetch(request: Request | URL | string): Promise<Response> }

/** What wrangler.jsonc binds. All of it is optional here: a part whose binding is missing says so when it is asked. */
export interface Env {
  ASSETS?: Fetcher;
  PARTY?: Namespace<Fetcher>;
  DESK?: Namespace<import('./desk.ts').DeskApi>;
  /** Rate limits: one sender, and everybody at one Cloudflare location. */
  EACH?: Limiter;
  ALL?: Limiter;
  /** Other sites that may open a party socket here, separated by commas. The game's own site always may. */
  ORIGINS?: string;
  /** Secret for reading the log and for removing a score. */
  DESK_KEY?: string;
  TURN_KEY_ID?: string;
  TURN_KEY_SECRET?: string;
  TURN_WATCH_TOKEN?: string;
  TURN_DELETE_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
}

declare const WebSocketPair: new () => { 0: Socket; 1: Socket };
export function socketPair(): [client: Socket, server: Socket] {
  const pair = new WebSocketPair();
  return [pair[0], pair[1]];
}
/** The answer that turns a request into a socket. The browser's Response type knows no `webSocket`. */
export const upgraded = (client: Socket): Response => new Response(null, { status: 101, webSocket: client } as ResponseInit);
