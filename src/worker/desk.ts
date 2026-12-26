import { DurableObject } from 'cloudflare:workers';
import { FILE, LIMITS, READS, may, type Answer, type Part } from './budget.ts';
import { counted, reserve, type RelayLimits, type RelayState, type RelayStore, type Used } from './relay.ts';
import { TOP, type Entry } from './board.ts';
import type { Env, SqlValue, State } from './runtime.ts';

export interface Report { visit: string; test: boolean; share: number; days: number; body: string }
export interface Kept { n: number; visit: string; test: number; body: string }
export interface Place { rank?: number; name: string; value: number; detail?: unknown; replay?: string }
export interface Submitted { value: number; improved: boolean; rank?: number; /** Send the recording to this id. */ replay?: string }
type Wait<T> = T | Promise<T>;
/** What the doors ask of the store. Through Cloudflare every answer is a promise. */
export interface DeskApi extends RelayStore {
  logAdd(report: Report): Wait<Answer>;
  logSince(n: number, days: number): Wait<Kept[]>;
  boardSubmit(entry: Entry, share: number): Wait<Submitted | 'day' | 'share'>;
  boardKeep(board: string, key: string, id: string, bytes: Uint8Array<ArrayBuffer>, share: number): Wait<Answer | 'unknown'>;
  boardTop(board: string, low: boolean, top: number): Wait<Place[]>;
  boardAround(board: string, low: boolean, at: string | number, each: number): Wait<{ rank?: number; rows: Place[] }>;
  boardReplay(id: string): Wait<ArrayBuffer | undefined>;
  boardRemove(board: string, key: string): Wait<boolean>;
}

const DAY = 864e5, SCAN = 500, KEEP = 1000, PRUNE = 50;
const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10);

/**
 * The store of the log, the leaderboards and the relay's budget. `serve` uses one object for each of the three, so a flood of one does not
 * hold up the others. D1 would do as well, but needs a database made by hand and its number in the config; this one makes itself.
 */
export class Desk extends DurableObject<Env> implements DeskApi {
  private wrote = 0;
  private reads = { day: '', rows: 0, kept: 0 };

  constructor(ctx: State, env: Env) {
    super(ctx, env);
    const { sql } = ctx.storage;
    sql.exec('CREATE TABLE IF NOT EXISTS spent (day TEXT, part TEXT, share INTEGER, rows INTEGER, bytes INTEGER, posts INTEGER, PRIMARY KEY (day, part, share)) WITHOUT ROWID');
    // `n` is the time in milliseconds, or the next free number: order, age and place in one, with no index to pay for.
    sql.exec('CREATE TABLE IF NOT EXISTS reports (n INTEGER PRIMARY KEY, visit TEXT, test INTEGER, body TEXT)');
    // `sort` is the value with the sign turned for boards where high is best, so that the smallest is first everywhere.
    sql.exec('CREATE TABLE IF NOT EXISTS scores (board TEXT, key TEXT, name TEXT, sort INTEGER, detail TEXT, at INTEGER, replay TEXT, PRIMARY KEY (board, key)) WITHOUT ROWID');
    sql.exec('CREATE INDEX IF NOT EXISTS places ON scores (board, sort, at)');
    sql.exec('CREATE TABLE IF NOT EXISTS replays (id TEXT PRIMARY KEY, bytes BLOB)');
  }
  private run<T = Record<string, SqlValue>>(query: string, ...values: (SqlValue | Uint8Array)[]): T[] {
    const cursor = this.ctx.storage.sql.exec(query, ...values), rows = cursor.toArray();
    this.wrote += cursor.rowsWritten;
    this.reads.rows += cursor.rowsRead;
    return rows as T[];
  }
  /** Lets one post in, does it, and counts what it wrote. All or nothing. */
  private post<T>(part: Part, share: number, size: number, tidy: (day: string) => void, work: (posts: number) => T): T | 'day' | 'share' {
    return this.ctx.storage.transactionSync(() => {
      const day = dayOf(Date.now());
      this.wrote = 0;
      if (this.ctx.storage.sql.databaseSize > FILE) return 'day';
      const [s] = this.run<{ n: number; rows: number; bytes: number; posts: number; mine: number; mineBytes: number }>(
        `SELECT COUNT(*) AS n, COALESCE(SUM(rows), 0) AS rows, COALESCE(SUM(bytes), 0) AS bytes, COALESCE(SUM(posts), 0) AS posts,
        COALESCE(SUM(CASE WHEN share = ?3 THEN posts END), 0) AS mine, COALESCE(SUM(CASE WHEN share = ?3 THEN bytes END), 0) AS mineBytes FROM spent WHERE day = ?1 AND part = ?2`, day, part, share);
      const answer = may(s!, size, LIMITS[part]);
      if (answer !== 'ok') return answer;
      if (!s!.n) {
        this.run('DELETE FROM spent WHERE day < ?', day);
        tidy(day);
      }
      const done = work(s!.posts + 1);
      this.run('INSERT INTO spent VALUES (?1, ?2, ?3, ?4, ?5, 1) ON CONFLICT (day, part, share) DO UPDATE SET rows = rows + ?4, bytes = bytes + ?5, posts = posts + 1', day, part, share, this.wrote + 1, size);
      return done;
    });
  }

  // --- The play log
  logAdd({ visit, test, share, days, body }: Report): Answer {
    const now = Date.now(), size = new TextEncoder().encode(body).length;
    return this.post(test ? 'test' : 'log', share, size, () => this.run('DELETE FROM reports WHERE n < ?', now - days * DAY), () => {
      const last = this.run<{ n: number | null }>('SELECT MAX(n) AS n FROM reports')[0]!.n ?? 0;
      this.run('INSERT INTO reports VALUES (?, ?, ?, ?)', Math.max(now, last + 1), visit, test ? 1 : 0, body);
      return 'ok' as const;
    });
  }
  /** Up to 200 reports after number n. Ask again with the last one's number until none come. */
  logSince(n: number, days: number): Kept[] {
    const from = days > 0 ? Math.max(n, Date.now() - days * DAY) : n, out: Kept[] = [];
    let size = 0;
    for (const row of this.run<Kept>('SELECT * FROM reports WHERE n > ? ORDER BY n LIMIT 200', Math.floor(from))) {
      out.push(row);
      if ((size += row.body.length) > 8e6) break;
    }
    return out;
  }

  // --- Leaderboards
  boardSubmit(e: Entry, share: number): Submitted | 'day' | 'share' {
    const sort = e.low ? e.value : -e.value, now = Date.now();
    return this.post('board', share, 0, () => this.prune(), (posts) => {
      const [had] = this.run<{ sort: number; at: number; replay: string | null }>('SELECT sort, at, replay FROM scores WHERE board = ? AND key = ?', e.board, e.key);
      if (had && had.sort <= sort) return { value: (e.low ? had.sort : -had.sort) + 0, improved: false, ...this.rank(e.board, had.sort, had.at) };
      const place = this.rank(e.board, sort, now);
      // Recordings only for places somebody will look at.
      const replay = e.replay && place.rank !== undefined && place.rank <= TOP ? crypto.randomUUID().replaceAll('-', '') : null;
      if (had?.replay) this.run('DELETE FROM replays WHERE id = ?', had.replay);
      this.run('INSERT INTO scores VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT (board, key) DO UPDATE SET name = ?3, sort = ?4, detail = ?5, at = ?6, replay = ?7', e.board, e.key, e.name, sort, e.detail, now, replay);
      if (posts % PRUNE === 0) this.prune();
      return { value: e.value, improved: true, ...place, ...(replay && { replay }) };
    });
  }
  boardKeep(board: string, key: string, id: string, bytes: Uint8Array<ArrayBuffer>, share: number): Answer | 'unknown' {
    // Only the score's own answer said this id, and lists show it only once the recording is there.
    if (!this.run('SELECT 1 FROM scores WHERE board = ? AND key = ? AND replay = ?', board, key, id).length || this.run('SELECT 1 FROM replays WHERE id = ?', id).length) return 'unknown';
    return this.post('board', share, bytes.length, () => this.prune(), () => {
      this.run('INSERT INTO replays VALUES (?, ?)', id, bytes);
      return 'ok' as const;
    });
  }
  /** Each board keeps its best thousand, and recordings of its best hundred. */
  private prune(): void {
    const places = 'SELECT board, key, replay, ROW_NUMBER() OVER (PARTITION BY board ORDER BY sort, at) AS n FROM scores';
    this.run(`DELETE FROM scores WHERE (board, key) IN (SELECT board, key FROM (${places}) WHERE n > ${KEEP})`);
    this.run(`DELETE FROM replays WHERE id NOT IN (SELECT replay FROM (${places}) WHERE n <= ${TOP} AND replay IS NOT NULL)`);
  }
  /** Counting is what reads rows, so it stops at 500 and, after a day of very many questions, altogether. */
  private rank(board: string, sort: number, at: number): { rank?: number } {
    const day = dayOf(Date.now());
    if (this.reads.day !== day) {
      const kept = this.ctx.storage.kv.get<{ day: string; rows: number }>('reads');
      this.reads = { day, rows: this.reads.day ? 0 : kept?.day === day ? kept.rows : 0, kept: 0 };
      this.reads.kept = this.reads.rows;
    }
    if (this.reads.rows > READS) return {};
    // Written down now and then, because this object is put away when it is quiet.
    if (this.reads.rows - this.reads.kept > 20_000) this.ctx.storage.kv.put('reads', { day, rows: this.reads.kept = this.reads.rows });
    const [{ n }] = this.run<{ n: number }>(`SELECT COUNT(*) AS n FROM (SELECT 1 FROM scores WHERE board = ? AND (sort, at) < (?, ?) LIMIT ${SCAN})`, board, sort, at) as [{ n: number }];
    return n < SCAN ? { rank: n + 1 } : {};
  }
  private places(board: string, low: boolean, rest: string, ...values: (string | number)[]): Place[] {
    return this.run<{ name: string; sort: number; detail: string | null; id: string | null }>(
      `SELECT s.name, s.sort, s.detail, r.id FROM scores s LEFT JOIN replays r ON r.id = s.replay WHERE s.board = ? ${rest}`, board, ...values)
      // `+ 0`: minus zero is no score.
      .map((r) => ({ name: r.name, value: (low ? r.sort : -r.sort) + 0, ...(r.detail && { detail: JSON.parse(r.detail) as unknown }), ...(r.id && { replay: r.id }) }));
  }
  boardTop(board: string, low: boolean, top: number): Place[] {
    return this.places(board, low, 'ORDER BY s.sort, s.at LIMIT ?', top).map((r, i) => ({ rank: i + 1, ...r }));
  }
  /** `at`: a name's key, or a value nobody posted yet. */
  boardAround(board: string, low: boolean, at: string | number, each: number): { rank?: number; rows: Place[] } {
    let sort: number, when = Date.now();
    if (typeof at === 'number') sort = low ? at : -at;
    else {
      const [mine] = this.run<{ sort: number; at: number }>('SELECT sort, at FROM scores WHERE board = ? AND key = ?', board, at);
      if (!mine) return { rows: [] };
      ({ sort, at: when } = mine);
    }
    const { rank } = this.rank(board, sort, when);
    const above = this.places(board, low, 'AND (s.sort, s.at) < (?, ?) ORDER BY s.sort DESC, s.at DESC LIMIT ?', sort, when, each).reverse();
    const rows = [...above, ...this.places(board, low, 'AND (s.sort, s.at) >= (?, ?) ORDER BY s.sort, s.at LIMIT ?', sort, when, each + 1)];
    return rank === undefined ? { rows } : { rank, rows: rows.map((r, i) => ({ rank: rank - above.length + i, ...r })) };
  }
  boardReplay(id: string): ArrayBuffer | undefined {
    return this.run<{ bytes: ArrayBuffer }>('SELECT bytes FROM replays WHERE id = ?', id)[0]?.bytes;
  }
  boardRemove(board: string, key: string): boolean {
    this.run('DELETE FROM replays WHERE id = (SELECT replay FROM scores WHERE board = ? AND key = ?)', board, key);
    return this.run('DELETE FROM scores WHERE board = ? AND key = ? RETURNING key', board, key).length > 0;
  }

  // --- The relay's budget. No awaits in here, so two askers never see the same count.
  relayCounted(key: string, used: Used, at: number, most: RelayLimits): boolean {
    const state = counted(this.ctx.storage.kv.get<RelayState>('relay'), key, used, at, most);
    this.ctx.storage.kv.put('relay', state);
    return state.stopped;
  }
  relayReserve(key: string, share: number, most: RelayLimits): boolean {
    const state = reserve(this.ctx.storage.kv.get<RelayState>('relay'), key, share, Date.now(), most);
    if (state) this.ctx.storage.kv.put('relay', state);
    return !!state;
  }
}
