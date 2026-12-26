/** Showing others smoothly although news of them comes unevenly. */
import type { Body } from '../play/input.ts';

const TICK_MS = 1000 / 60;
export const SNAP_EVERY = 3;
const SNAP_MS = SNAP_EVERY * TICK_MS;
/** About how many messages are looked back on to judge the connection. */
const WINDOW = 100;
/** When nothing newer has come, everybody carries on for this many milliseconds in the same direction. */
const ONWARD = 80;

/**
 * Decides which moment of the host's game to show. A little in the past, so that the next message has usually arrived, and further
 * in the past on a shaky connection.
 */
export class Playback {
  /** Milliseconds between a moment on the host's clock and showing it here. */
  private shift = NaN;
  private late: number[] = [];
  private needed: { now: number; ms: number }[] = [];
  private last = 0;
  private at = 0;

  arrived(tick: number, now: number): void {
    const time = tick * TICK_MS;
    this.late.push(now - time);
    // Until this one came, the one before had to do. What a stop held up comes in one clump, and is one delay, not ten.
    if (this.last && !(now - (this.needed.at(-1)?.now ?? -Infinity) < 5)) this.needed.push({ now, ms: now - this.last });
    this.last = time;
    if (this.late.length > WINDOW) this.late.shift();
    while (this.needed.length && now - this.needed[0].now > WINDOW * SNAP_MS) this.needed.shift();
  }

  /** The tick to show, with a fraction. */
  show(now: number): number {
    const best = this.best;
    const sorted = this.needed.map((n) => n.ms).sort((a, b) => a - b);
    const want = best + Math.min(400, Math.max(SNAP_MS, (sorted[Math.floor(sorted.length * 0.97)] ?? best + 2 * SNAP_MS) - best) + 12);
    const passed = Math.min(100, now - this.at);
    this.at = now;
    const off = want - this.shift;
    // Going a little faster or slower is not seen. Jumping is.
    if (!(Math.abs(off) < 1200)) this.shift = want;
    else this.shift += Math.sign(off) * Math.min(Math.abs(off), passed * (off > 0 ? 0.12 : Math.min(0.3, Math.max(0.08, -off / 1000))));
    // The host has stopped for a moment: the picture waits where it is and goes on from there.
    if (now - this.shift > this.last + ONWARD) this.shift = now - this.last - ONWARD;
    return (now - this.shift) / TICK_MS;
  }

  /** The tick the host is at now, as far as anybody here can know. */
  host(now: number): number { return (now - this.best) / TICK_MS; }

  /** The quickest arrival of the last second: how a message fares when nothing holds it up. */
  private get best(): number { return Math.min(...this.late.slice(-20)); }
}

export const turn = (a: number, b: number, t: number): number => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
export const copyBody = (b: Body, to = {} as Body): Body => {
  to.id = b.id;
  to.x = b.x; to.y = b.y; to.z = b.z;
  to.vx = b.vx; to.vy = b.vy; to.vz = b.vz;
  to.yaw = b.yaw; to.pitch = b.pitch;
  if (b.feet !== undefined) to.feet = b.feet;
  return to;
};
/** `to` becomes what lies between `a` and `b`. Further than their speed can explain in `seconds` is a jump to another place, and is not slid through. */
export function blend(a: Body, b: Body, t: number, seconds: number, to: Body): void {
  copyBody(b, to);
  const far = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  const fast = Math.max(Math.hypot(a.vx, a.vy, a.vz), Math.hypot(b.vx, b.vy, b.vz));
  if (far > 3 + fast * seconds * 2) {
    if (t < 1) copyBody(a, to);
    return;
  }
  to.x = a.x + (b.x - a.x) * t;
  to.y = a.y + (b.y - a.y) * t;
  to.z = a.z + (b.z - a.z) * t;
  to.yaw = turn(a.yaw, b.yaw, t);
  to.pitch = a.pitch + (b.pitch - a.pitch) * t;
}

/** Where one body was lately. */
export class Track {
  private list: { n: number; b: Body }[] = [];
  get newest(): Body { return this.list.at(-1)!.b; }
  get last(): number { return this.list.at(-1)?.n ?? -1; }

  add(n: number, b: Body): void {
    const last = this.list.at(-1);
    if (last && n <= last.n) return;
    // Bodies at rest are hardly told of. It stood there until just now and has not crept here all the time.
    if (last && n - last.n > SNAP_EVERY * 5) this.list.push({ n: n - SNAP_EVERY, b: last.b });
    this.list.push({ n, b });
    if (this.list.length > 40) this.list.splice(0, this.list.length - 40);
  }
  /** Writes into `to` where it was at tick `at`. `latest`: the newest tick heard of at all. */
  show(at: number, latest: number, to: Body): void {
    const { list } = this;
    let i = list.length - 1;
    while (i > 0 && list[i - 1].n >= at) i--;
    const b = list[i], a = list[Math.max(0, i - 1)];
    if (a === b || at <= a.n) return void copyBody(a.b, to);
    const t = (at - a.n) / (b.n - a.n);
    // Past the end it goes on a little, unless the others have been told of since: then it rests.
    blend(a.b, b.b, t <= 1 ? t : latest > b.n ? 1 : Math.min(t, 1 + ONWARD / TICK_MS / (b.n - a.n)), (b.n - a.n) / 60, to);
  }
}
