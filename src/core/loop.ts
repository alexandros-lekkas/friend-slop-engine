/** How many ticks are due. No clock of its own, so it can be tested. */

/** Seconds of the game in one tick. */
export const TICK = 1 / 60;
/** So much is made good at once, in seconds: a few late pictures. More would make a slow machine slower still. */
const AT_ONCE = 0.25;
/** So much faster than the clock a game runs while it makes good a longer stop. */
const FASTER = 0.25;

export class Loop {
  paused = false;
  /** Seconds that are due and not yet played. */
  private owed = 0;
  private missed = 0;
  private clock: number;
  private tick: () => void;
  private crowd: () => boolean;

  /** `now` in milliseconds. `crowd`: others play in the game this page runs. Then a stop of up to a second is made good bit by bit, or the game would run slow for all; in one go everybody would race. */
  constructor(now: number, tick: () => void, crowd: () => boolean = () => false) {
    this.clock = now;
    this.tick = tick;
    this.crowd = crowd;
  }

  /** Brings the game up to this moment. Pictures and the worker's clock may both ask, in any order. Returns the number of ticks. */
  to(now: number): number {
    if (now <= this.clock) return 0;
    const passed = (now - this.clock) / 1000;
    this.clock = now;
    if (this.paused) return 0;
    const owed = this.owed + passed;
    this.owed = Math.min(owed, AT_ONCE);
    this.missed = this.crowd() ? Math.min(1, this.missed + owed - this.owed) : 0;
    const back = Math.min(this.missed, passed * FASTER, AT_ONCE - this.owed);
    this.missed -= back;
    this.owed += back;
    let n = 0;
    // A hair less than a tick will do: sixty sixtieths do not add up to one.
    while (this.owed >= TICK - 1e-9 && !this.paused) {
      this.owed = Math.max(0, this.owed - TICK);
      this.tick();
      n++;
    }
    return n;
  }

  /** How far this moment is between the last tick and the next, 0 to 1. The worker's clock may already be a little further. */
  alpha(now: number): number {
    return Math.max(0, Math.min(1, (this.owed + Math.min(0, now - this.clock) / 1000) / TICK));
  }

  /** Nothing is made good: somebody paused, or the game has only just been loaded. */
  forget(now: number): void {
    this.owed = this.missed = 0;
    this.clock = Math.max(this.clock, now);
  }
}
