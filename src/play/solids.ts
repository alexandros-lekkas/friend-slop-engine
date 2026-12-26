/**
 * What bodies bump into: boxes that stand upright and may be turned, round posts, and the ground. Thousands of them are fine: a
 * grid of squares finds the few that are near. The host and the guests both use it, so every answer depends only on what was added.
 */
import { clamp, cos, hypot, sin } from './exact.ts';

export interface Point { x: number; y: number; z: number }

export interface Solid {
  /** Number in the order they were added. Of two that touch a body, the older one always pushes first. */
  readonly id: number;
  x: number; z: number;
  /** Bottom and top. */
  y0: number; y1: number;
  /** Radius of a round one. 0 for a box. */
  r: number;
  /** Half the width and half the depth of a box. */
  hx: number; hz: number;
  sin: number; cos: number;
  /** Off: nothing touches it. See Solids.set(). */
  on: boolean;
  /** Can be seen through and shot through: glass, a fence, an invisible wall. */
  glass: boolean;
  /** Whatever the game wants to find again: 'ice', a door number... */
  tag?: unknown;
}

interface More {
  /** Bottom. Default: far down, so it stands on any ground. */
  y0?: number;
  /** Top. */
  y1: number;
  glass?: boolean;
  tag?: unknown;
}
/** x and z are the middle, w and d the whole width (along x) and depth (along z). yaw turns it like rotation.y in Three.js. */
export interface BoxPlan extends More { x: number; z: number; w: number; d: number; yaw?: number }
export interface RoundPlan extends More { x: number; z: number; r: number }

/** The highest step that is walked up without a jump. */
export const STEP = 0.42;
/** One that covers more squares than this is kept in a list of its own instead. */
const WIDE = 900;

/** Is the solid allowed to matter for this question? */
export type Sift = (o: Solid) => boolean;

/** With the number of the last question that has looked at it already. */
interface Kept extends Solid { asked: number }

export class Solids {
  /** Has the game given a ground height? Without one the ground is flat, at 0. */
  hills = false;
  private cells = new Map<number, Kept[]>();
  private wide: Kept[] = [];
  private all = new Map<number, Solid>();
  private next = 0;
  private asked = 0;
  private near: Kept[] = [];
  private height: (x: number, z: number) => number = () => 0;
  private readonly size: number;

  /** `size` of a square in metres. About twice a usual solid is best. */
  constructor(size = 4) { this.size = size; }

  get count(): number { return this.all.size; }

  box(b: BoxPlan): Solid {
    if (!(b.w >= 0 && b.d >= 0)) throw new Error(`solids.box(): w and d must be widths in metres, got w=${b.w}, d=${b.d}.`);
    const yaw = b.yaw ?? 0;
    return this.add(b, { r: 0, hx: b.w / 2, hz: b.d / 2, sin: sin(yaw), cos: cos(yaw) });
  }
  round(b: RoundPlan): Solid {
    if (!(b.r > 0)) throw new Error(`solids.round(): r must be more than 0, got ${b.r}.`);
    return this.add(b, { r: b.r, hx: b.r, hz: b.r, sin: 0, cos: 1 });
  }
  private add(b: More & { x: number; z: number }, shape: Pick<Solid, 'r' | 'hx' | 'hz' | 'sin' | 'cos'>): Solid {
    const y0 = b.y0 ?? -1e6;
    if (!Number.isFinite(b.x) || !Number.isFinite(b.z) || !(b.y1 >= y0)) throw new Error(`solids: x, z and y1 (the top) must be numbers and y1 above y0, got x=${b.x}, z=${b.z}, y0=${y0}, y1=${b.y1}.`);
    const o: Kept = { id: this.next++, asked: 0, x: b.x, z: b.z, y0, y1: b.y1, ...shape, on: true, glass: b.glass ?? false, tag: b.tag };
    this.all.set(o.id, o);
    this.put(o);
    return o;
  }

  /** Doors: off, and one walks and sees through it. Cheaper than removing, and the order stays the same on every computer. */
  set(o: Solid, on: boolean): void { o.on = on; }
  remove(o: Solid): void {
    if (this.all.delete(o.id)) this.take(o as Kept);
  }
  /** Lifts, sliding doors, crates. */
  move(o: Solid, to: { x?: number; z?: number; y0?: number; y1?: number; yaw?: number }): void {
    if (!this.all.has(o.id)) throw new Error('solids.move(): this solid was removed. Add a new one.');
    const { yaw, ...rest } = to;
    this.take(o as Kept);
    Object.assign(o, rest);
    if (yaw !== undefined && !o.r) [o.sin, o.cos] = [sin(yaw), cos(yaw)];
    this.put(o as Kept);
  }
  clearAll(): void {
    this.cells.clear();
    this.all.clear();
    this.wide = [];
  }

  /** The height of the ground at a place. Must give the same answer on every computer: use exact.ts, not Math.sin. */
  ground(height: (x: number, z: number) => number): void {
    this.height = height;
    this.hills = true;
  }
  groundAt(x: number, z: number): number { return this.height(x, z); }

  // --- The grid -----------------------------------------------------------------------------------

  private lists(o: Kept): Kept[][] | undefined {
    const ax = o.r || Math.abs(o.cos) * o.hx + Math.abs(o.sin) * o.hz;
    const az = o.r || Math.abs(o.sin) * o.hx + Math.abs(o.cos) * o.hz;
    const [x0, x1, z0, z1] = [this.cell(o.x - ax), this.cell(o.x + ax), this.cell(o.z - az), this.cell(o.z + az)];
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > WIDE) return undefined;
    const out: Kept[][] = [];
    for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) {
      const k = this.key(i, j);
      let list = this.cells.get(k);
      if (!list) this.cells.set(k, (list = []));
      out.push(list);
    }
    return out;
  }
  private cell(v: number): number { return Math.floor(v / this.size); }
  private key(i: number, j: number): number { return (i + 1048576) * 2097152 + j + 1048576; }
  private put(o: Kept): void {
    for (const list of this.lists(o) ?? [this.wide]) {
      // By age, so that removing and adding things in between never changes who pushes first.
      let at = list.length;
      while (at && list[at - 1].id > o.id) at--;
      list.splice(at, 0, o);
    }
  }
  private take(o: Kept): void {
    for (const list of this.lists(o) ?? [this.wide]) {
      const at = list.indexOf(o);
      if (at >= 0) list.splice(at, 1);
    }
  }

  /** Everything whose square touches this rectangle, each once. The list is used again by the next question. */
  private around(x0: number, z0: number, x1: number, z1: number): Solid[] {
    const { near } = this;
    near.length = 0;
    for (const o of this.wide) if (o.on) near.push(o);
    const [i0, i1, j0, j1] = [this.cell(x0), this.cell(x1), this.cell(z0), this.cell(z1)];
    if (i0 === i1 && j0 === j1) {
      const list = this.cells.get(this.key(i0, j0));
      if (list) for (let n = 0; n < list.length; n++) if (list[n].on) near.push(list[n]);
      return near;
    }
    const stamp = ++this.asked;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const list = this.cells.get(this.key(i, j));
      if (list) for (let n = 0; n < list.length; n++) {
        const o = list[n];
        if (!o.on || o.asked === stamp) continue;
        o.asked = stamp;
        near.push(o);
      }
    }
    // Few enough that sorting costs nothing. Pushing goes by age, whatever square one stands in.
    if (near.length > 1) near.sort((a, b) => a.id - b.id);
    return near;
  }
  /** Everything within `reach` of a place, in a list of your own. */
  within(x: number, z: number, reach: number): Solid[] {
    return this.around(x - reach, z - reach, x + reach, z + reach).filter((o) => gapTo(o, x, z) <= reach);
  }

  // --- Bodies -------------------------------------------------------------------------------------

  /** What a body would stand on, coming from height `y`, or undefined for the ground. `feet` is how wide it stands. */
  under(x: number, z: number, y: number, feet = 0.2, step = STEP): Solid | undefined {
    let high = this.height(x, z);
    let found: Solid | undefined;
    for (const o of this.around(x - feet, z - feet, x + feet, z + feet)) {
      if (o.y1 > y + step || o.y1 <= high || gapTo(o, x, z) >= feet) continue;
      high = o.y1;
      found = o;
    }
    return found;
  }
  /** The height a body stands at here, coming from height `y`. */
  floor(x: number, z: number, y = 1e6, feet = 0.2, step = STEP): number {
    return this.under(x, z, y, feet, step)?.y1 ?? this.height(x, z);
  }
  /** The lowest thing overhead, from height `y` up. Infinity under the sky. */
  roof(x: number, z: number, y: number, wide = 0.2): number {
    let low = Infinity;
    for (const o of this.around(x - wide, z - wide, x + wide, z + wide)) if (o.y0 >= y && o.y0 < low && gapTo(o, x, z) < wide) low = o.y0;
    return low;
  }
  /** Is there room for a body here? */
  fits(x: number, y: number, z: number, r: number, height = 1.7, step = STEP): boolean {
    for (const o of this.around(x - r, z - r, x + r, z + r)) if (o.y1 > y + step && o.y0 < y + height && gapTo(o, x, z) < r) return false;
    return true;
  }

  /**
   * Pushes an upright body of radius `r` out of everything it overlaps. Things no higher than `step` above its feet do not push: it
   * steps onto them. Returns the way the last wall faces, or undefined when it touched nothing.
   */
  push(body: Point, r: number, height = 1.7, step = STEP): { x: number; z: number } | undefined {
    let wall: { x: number; z: number } | undefined;
    const [low, high] = [body.y + step, body.y + height];
    for (const o of this.around(body.x - r, body.z - r, body.x + r, body.z + r)) {
      if (o.y1 <= low || o.y0 >= high) continue;
      const [dx, dz] = [body.x - o.x, body.z - o.z];
      if (o.r) {
        const min = o.r + r;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2);
        // Right in the middle: any way out, but the same one everywhere.
        wall = d > 1e-6 ? { x: dx / d, z: dz / d } : { x: 1, z: 0 };
        body.x = o.x + wall.x * min;
        body.z = o.z + wall.z * min;
        continue;
      }
      const lx = dx * o.cos - dz * o.sin, lz = dx * o.sin + dz * o.cos;
      let ox = lx - clamp(lx, -o.hx, o.hx), oz = lz - clamp(lz, -o.hz, o.hz);
      const d = hypot(ox, oz);
      if (d >= r) continue;
      let out = r - d;
      if (d > 1e-6) {
        ox /= d;
        oz /= d;
      } else {
        // The middle is inside: out through the nearest side.
        const px = o.hx - Math.abs(lx), pz = o.hz - Math.abs(lz);
        ox = px < pz ? (lx < 0 ? -1 : 1) : 0;
        oz = px < pz ? 0 : lz < 0 ? -1 : 1;
        out = r + Math.min(px, pz);
      }
      wall = { x: ox * o.cos + oz * o.sin, z: -ox * o.sin + oz * o.cos };
      body.x += wall.x * out;
      body.z += wall.z * out;
    }
    return wall;
  }

  // --- Lines --------------------------------------------------------------------------------------

  /** Can one see from `a` to `b`? Glass does not count, hills do. */
  clear(a: Point, b: Point): boolean {
    return this.cast(a, b, 0, 0, 0, solidOnly) >= 1 && !this.hilly(a, b);
  }
  /**
   * How far a ball of radius `pad` gets from `a` to `b`: 0 is not at all, 1 the whole way. For cameras, shots and feelers. `sift` picks
   * what counts. The ground does not.
   */
  ray(a: Point, b: Point, pad = 0, sift?: Sift): number {
    return this.cast(a, b, pad, pad, pad, sift);
  }
  /** What a line meets first, and where on it (0 to 1). */
  hit(a: Point, b: Point, sift?: Sift): { solid: Solid; at: number } | undefined {
    const at = this.cast(a, b, 0, 0, 0, sift);
    return this.met && at < 1 ? { solid: this.met, at } : undefined;
  }
  /** Can a body walk straight from here to there on about one level? The points are where its feet are. */
  walkable(a: Point, b: Point, r = 0.35, height = 1.7, step = STEP): boolean {
    return this.cast(a, b, r, height, -step) >= 1;
  }

  private met?: Solid;
  private cast(a: Point, b: Point, pad: number, above: number, below: number, sift?: Sift): number {
    const [dx, dy, dz] = [b.x - a.x, b.y - a.y, b.z - a.z];
    let best = 1;
    this.met = undefined;
    const grown = pad;
    const look = (o: Solid) => {
      if (!o.on || (sift && !sift(o))) return;
      const t = enter(o, a, dx, dy, dz, grown, o.y0 - above, o.y1 + below);
      if (t < best) {
        best = t;
        this.met = o;
      }
    };
    for (const o of this.wide) look(o);
    const stamp = ++this.asked;
    const { size } = this;
    // A turned box grown by `pad` reaches further out at its corners.
    pad *= Math.SQRT2;
    // Column by column along x: which squares does the line, as wide as the ball, pass there?
    const [i0, i1] = [this.cell(Math.min(a.x, b.x) - pad), this.cell(Math.max(a.x, b.x) + pad)];
    const back = dx < 0;
    for (let n = 0; n <= i1 - i0; n++) {
      const i = back ? i1 - n : i0 + n;
      let [t0, t1] = [0, 1];
      if (Math.abs(dx) > 1e-9) {
        const [p, q] = [(i * size - pad - a.x) / dx, ((i + 1) * size + pad - a.x) / dx];
        t0 = Math.max(0, Math.min(p, q));
        t1 = Math.min(1, Math.max(p, q));
        // Everything from here on is further away than what was met already.
        if (t0 > best) break;
        if (t0 > t1) continue;
      }
      const [za, zb] = [a.z + dz * t0, a.z + dz * t1];
      const [j0, j1] = [this.cell(Math.min(za, zb) - pad), this.cell(Math.max(za, zb) + pad)];
      for (let j = j0; j <= j1; j++) {
        const list = this.cells.get(this.key(i, j));
        if (list) for (let m = 0; m < list.length; m++) {
          const o = list[m];
          if (o.asked === stamp) continue;
          o.asked = stamp;
          look(o);
        }
      }
    }
    return best;
  }
  /** A hill in the way. Looked at every 70 cm: the ground is a function, it cannot be asked where a line meets it. */
  private hilly(a: Point, b: Point): boolean {
    if (!this.hills) return false;
    const n = Math.min(400, Math.ceil(hypot(b.x - a.x, b.z - a.z) / 0.7));
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (this.height(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t) > a.y + (b.y - a.y) * t) return true;
    }
    return false;
  }
}

const solidOnly: Sift = (o) => !o.glass;

/** Metres from a place to a solid, seen from above. 0 inside. */
export function gapTo(o: Solid, x: number, z: number): number {
  const [dx, dz] = [x - o.x, z - o.z];
  if (o.r) return Math.max(0, hypot(dx, dz) - o.r);
  return hypot(Math.max(0, Math.abs(dx * o.cos - dz * o.sin) - o.hx), Math.max(0, Math.abs(dx * o.sin + dz * o.cos) - o.hz));
}

/** Where a line enters a solid made bigger by `pad`: 0 when it starts inside, 2 when it never does. */
function enter(o: Solid, a: Point, dx: number, dy: number, dz: number, pad: number, y0: number, y1: number): number {
  let [from, to] = [0, 1];
  const slab = (p: number, d: number, low: number, high: number): boolean => {
    if (Math.abs(d) < 1e-12) return p > low && p < high;
    const [s, t] = [(low - p) / d, (high - p) / d];
    from = Math.max(from, Math.min(s, t));
    to = Math.min(to, Math.max(s, t));
    return from < to;
  };
  if (!slab(a.y, dy, y0, y1)) return 2;
  const [px, pz] = [a.x - o.x, a.z - o.z];
  if (o.r) {
    const r = o.r + pad;
    const [A, B, C] = [dx * dx + dz * dz, px * dx + pz * dz, px * px + pz * pz - r * r];
    if (A < 1e-18) return C < 0 ? from : 2;
    const D = B * B - A * C;
    if (D <= 0) return 2;
    const root = Math.sqrt(D);
    from = Math.max(from, (-B - root) / A);
    to = Math.min(to, (-B + root) / A);
    return from < to ? from : 2;
  }
  if (!slab(px * o.cos - pz * o.sin, dx * o.cos - dz * o.sin, -o.hx - pad, o.hx + pad)) return 2;
  if (!slab(px * o.sin + pz * o.cos, dx * o.sin + dz * o.cos, -o.hz - pad, o.hz + pad)) return 2;
  return from;
}
