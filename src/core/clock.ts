/** How long the graphics card works on a picture. */

type Timer = { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number };
type Tell = (seconds: number, exact: boolean, id: number) => void;
/** Pictures that may wait for their answer at once. */
const MANY = 8;

export class CardClock {
  private gl: WebGL2RenderingContext;
  private tell: Tell;
  private watch: Timer | null;
  private open?: { query?: WebGLQuery; from: number; id: number };
  private waiting: { query?: WebGLQuery; mark?: WebGLSync; from: number; sent: number; id: number }[] = [];
  private looking = false;

  /** `coarse`: do not trust the card's own stopwatch. Phones draw in tiles, where it says little. */
  constructor(gl: WebGL2RenderingContext, coarse: boolean, tell: Tell) {
    this.gl = gl;
    this.tell = tell;
    this.watch = coarse ? null : (gl.getExtension('EXT_disjoint_timer_query_webgl2') as Timer | null);
  }
  /** Whether the numbers come from the card itself. */
  get exact(): boolean { return !!this.watch; }

  /** Before anything of this picture is sent. */
  begin(id = 0): void {
    const { gl, watch } = this;
    if (this.open || gl.isContextLost() || this.waiting.length >= (watch ? MANY : 1)) return;
    const from = performance.now();
    if (!watch) return void (this.open = { from, id });
    // The game measures something itself.
    if (gl.getQuery(watch.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)) return;
    const query = gl.createQuery();
    if (!query) return;
    gl.beginQuery(watch.TIME_ELAPSED_EXT, query);
    this.open = { query, from, id };
  }

  /** After everything is sent. The answer comes later: asking for it now would make the page wait for the card. */
  end(): void {
    const { gl, watch, open } = this;
    this.open = undefined;
    if (!open || gl.isContextLost()) return;
    const sent = performance.now();
    if (watch) gl.endQuery(watch.TIME_ELAPSED_EXT);
    const mark = watch ? undefined : gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) ?? undefined;
    if (!watch && !mark) return;
    if (mark) gl.flush();
    this.waiting.push({ ...open, sent, mark });
    if (!this.looking) this.later();
  }

  private later(): void {
    this.looking = true;
    setTimeout(() => {
      this.looking = false;
      this.look();
      if (this.waiting.length) this.later();
    }, this.watch ? 8 : 1);
  }
  private look(): void {
    const { gl, watch } = this;
    if (gl.isContextLost()) return void (this.waiting = []);
    // Another program or a change of the card's speed can spoil them. Asking also clears it, so once for all of them.
    const spoilt = watch && gl.getParameter(watch.GPU_DISJOINT_EXT);
    while (this.waiting.length) {
      const it = this.waiting[0];
      const now = performance.now();
      const done = it.query ? gl.getQueryParameter(it.query, gl.QUERY_RESULT_AVAILABLE) : gl.getSyncParameter(it.mark!, gl.SYNC_STATUS) === gl.SIGNALED;
      if (!done && !spoilt && now - it.sent < 1000) return;
      this.waiting.shift();
      if (done && !spoilt && !document.hidden) {
        if (it.query) this.tell(gl.getQueryParameter(it.query, gl.QUERY_RESULT) / 1e9, true, it.id);
        // The card starts while the page is still sending, so half of that counts.
        else this.tell((now - it.sent + (it.sent - it.from) / 2) / 1000, false, it.id);
      }
      if (it.query) gl.deleteQuery(it.query);
      if (it.mark) gl.deleteSync(it.mark);
    }
  }

  /** The card has lost everything, these too. */
  forget(): void {
    this.open = undefined;
    this.waiting = [];
    // A new context has to be asked for its stopwatch again.
    if (this.watch && !this.gl.isContextLost()) this.watch = this.gl.getExtension('EXT_disjoint_timer_query_webgl2') as Timer | null;
  }
}
