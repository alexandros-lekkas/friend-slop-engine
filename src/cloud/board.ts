/** One line of a leaderboard. `rank` is missing below place 500. `replay`: ask `board.replay(id)` for the recording. */
export interface Place { rank?: number; name: string; value: number; detail?: number[] | Record<string, number>; replay?: string }
export interface Score {
  /** 2 to 16 letters, digits, spaces and . _ ' - */
  name: string;
  /** A whole number: points, or milliseconds. */
  value: number;
  /** Up to 8 numbers to show beside it, such as splits. */
  detail?: number[] | Record<string, number>;
  /** A recording of the run (see Tape). Kept only for the first hundred places. */
  replay?: Uint8Array<ArrayBuffer> | Blob;
}
/** Which part the board did not take, `busy` (slow down, or full for today), or `offline`. The game goes on either way. */
export type Refused = 'name' | 'value' | 'detail' | 'board' | 'busy' | 'offline';
export type Submitted = { refused: Refused; rank?: undefined } | { refused?: undefined; /** Their best, which may be an older one. */ value: number; improved: boolean; rank?: number; replayKept: boolean };

/**
 * A leaderboard on the game's own Worker: `serve({ board: { boards: { lap: { best: 'low', min: 20_000 } } } })`.
 * One place for each name, kept only when better. Names are not accounts: anybody can post under any name.
 */
export class Board {
  readonly name: string;
  private url: string;
  constructor(name = 'main', { url = '/board' }: { url?: string } = {}) { this.name = name; this.url = url; }

  async submit({ name, value, detail, replay }: Score): Promise<Submitted> {
    const res = await this.post('', JSON.stringify({ board: this.name, name, value, detail, replay: !!replay }));
    const said = await res?.json().catch(() => undefined) as { refused?: Refused; value: number; improved: boolean; rank?: number; replay?: string } | undefined;
    if (!res?.ok || !said) return { refused: said?.refused ?? (res?.status === 429 ? 'busy' : 'offline') };
    // The score stands already. The recording follows, and only if somebody will ever look at it.
    const kept = replay && said.replay ? await this.post(`?${new URLSearchParams({ board: this.name, name, replay: said.replay })}`, replay) : undefined;
    return { value: said.value, improved: said.improved, ...(said.rank !== undefined && { rank: said.rank }), replayKept: !!kept?.ok };
  }
  /** The best, at most 100. Empty when the board cannot be reached. Everybody gets the same answer for ten seconds. */
  async top(count = 20): Promise<Place[]> { return (await this.get({ top: count })).rows; }
  /** The places round a name, or round a value nobody posted yet: `rank` is the place it has or would have. */
  around(at: string | number, each = 5): Promise<{ rank?: number; rows: Place[] }> {
    return this.get(typeof at === 'number' ? { value: at, each } : { around: at, each });
  }
  async replay(id: string): Promise<Uint8Array<ArrayBuffer> | undefined> {
    const res = await fetch(`${this.url}?replay=${encodeURIComponent(id)}`).catch(() => undefined);
    return res?.ok ? new Uint8Array(await res.arrayBuffer()) : undefined;
  }
  private async get(ask: Record<string, string | number>): Promise<{ rank?: number; rows: Place[] }> {
    const q = new URLSearchParams({ board: this.name });
    for (const [key, value] of Object.entries(ask)) q.set(key, String(value));
    try {
      const res = await fetch(`${this.url}?${q}`, { signal: AbortSignal.timeout(8000) });
      const said = res.ok ? await res.json() as { rank?: number; rows?: Place[] } : {};
      return { ...said, rows: Array.isArray(said.rows) ? said.rows : [] };
    } catch { return { rows: [] }; }
  }
  private post(query: string, body: BodyInit): Promise<Response | undefined> {
    return fetch(this.url + query, { method: 'POST', body, signal: AbortSignal.timeout(15_000) }).catch(() => undefined);
  }
}
