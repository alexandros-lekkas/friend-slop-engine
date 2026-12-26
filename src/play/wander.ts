/**
 * People out for a walk. They keep to the right of a path, round corners, mostly carry on straight at a crossing, step round each
 * other and the player, and some go in pairs. Whoever is far away or left over goes, and comes back where nobody looks.
 */
import { angleBetween, atan2, clamp, cos, exp, hypot, sin } from './exact.ts';
import type { Node, Paths } from './paths.ts';
import { rng, type Rng } from './rng.ts';
import type { Solids } from './solids.ts';

export interface Wanderer {
  readonly id: number;
  /** Is this one there now? */
  on: boolean;
  x: number; y: number; z: number;
  yaw: number;
  /** Metres a second. */
  speed: number;
  /** Metres walked, for the legs: a walk cycle that goes by this never slides. */
  travel: number;
  /** How fast this one likes to walk. */
  pace: number;
  /** Walks beside this one. */
  friend?: Wanderer;
  /** Of two friends, the one who picks the way. Also true for whoever walks alone. */
  leads: boolean;
  /** Seconds left of a talk with the friend: both stand still, face to face. */
  talk: number;
  /** Never walks with a friend: joggers. Set it as you like. */
  alone: boolean;
}
interface Walker extends Wanderer {
  from: Node; to: Node;
  wx: number; wz: number;
  lane: number;
  stuck: number;
  shared: number;
  /** Seconds until they stop to talk. */
  next: number;
}
export interface WanderOptions {
  count: number;
  /** A Solids, or anything that answers the same two questions. */
  solids?: Ground;
  rng?: Rng;
  /** They live within this distance of the player. */
  reach?: number;
  radius?: number;
  /** Slowest and quickest pace, m/s. */
  pace?: readonly [number, number];
  /** Share who walk with a friend. */
  pairs?: number;
  /** Friends stop to talk about every so many seconds. Default 0: never. */
  talks?: number;
}
export type Ground = Pick<Solids, 'fits' | 'floor'>;
/** The player, or anyone else to step round. */
export interface Other { x: number; z: number; y?: number; radius?: number }

export class Wanderers {
  readonly list: readonly Wanderer[];
  /** How many should be about. Lower it on slow machines: those left over go once nobody looks. */
  count: number;
  private people: Walker[];
  private paths: Paths;
  private solids?: Ground;
  private luck: Rng;
  /** As in the options. Both may change at any time: less reach on slow machines, more pairs where it is busy. */
  reach: number;
  pairs: number;
  private radius: number;
  private talks: number;
  private last = { x: NaN, z: NaN };
  private sweep = 0;

  constructor(paths: Paths, options: WanderOptions) {
    if (!paths.nodes.some((n) => n.links.size)) throw new Error('Wanderers: these Paths have no lines to walk on. Add some with paths.line([[x, z], ...]).');
    this.paths = paths;
    this.solids = options.solids;
    this.luck = options.rng ?? rng('wanderers');
    this.reach = options.reach ?? 90;
    this.radius = options.radius ?? 0.27;
    this.pairs = options.pairs ?? 0.3;
    this.talks = options.talks ?? 0;
    this.count = options.count;
    const [slow, quick] = options.pace ?? [1.15, 1.55];
    const none = paths.nodes[0];
    this.list = this.people = Array.from({ length: options.count }, (_, id) => ({
      id, on: false, x: 0, y: 0, z: 0, yaw: 0, speed: 0, travel: 0, pace: this.luck.range(slow, quick),
      from: none, to: none, wx: 0, wz: 0, lane: 0.34 + ((id * 7) % 5) * 0.06, leads: true, stuck: 0, shared: 0, talk: 0, next: 0, alone: false,
    }));
  }

  /** `seen` says whether the player sees a place: nobody comes or goes there. `others` are stepped round like the player. */
  update(dt: number, player: Other, seen: (x: number, z: number) => boolean = () => false, others: readonly Other[] = []): void {
    const { people } = this;
    // At the start, or put down somewhere else: everybody at once.
    const jumped = !(hypot(player.x - this.last.x, player.z - this.last.z) < 30);
    this.last = { x: player.x, z: player.z };
    if (jumped) for (const a of people) if (a.on) this.retire(a);
    if ((this.sweep -= dt) <= 0 || jumped) {
      this.sweep = 0.5;
      let here = 0;
      for (const a of people) {
        if (!a.on) continue;
        const d = hypot(a.x - player.x, a.z - player.z);
        if (d > this.reach + 12 || (here >= this.count && (!seen(a.x, a.z) || d > this.reach * 0.65))) this.retire(a);
        else here++;
      }
      let tries = jumped ? people.length : 2;
      for (const a of people) {
        if (here >= this.count || tries <= 0) break;
        if (a.on) continue;
        tries--;
        if (this.spawn(a, player, seen, jumped)) here += a.friend ? 2 : 1;
      }
    }
    for (const a of people) if (a.on) this.steer(a, dt, player, others);
  }

  private blocked(x: number, z: number, y: number, r = 0.24): boolean {
    return !!this.solids && !this.solids.fits(x, y, z, r);
  }
  private height(a: Walker, x: number, z: number, y: number): number {
    if (this.solids) return this.solids.floor(x, z, y);
    const [ex, ez] = [a.to.x - a.from.x, a.to.z - a.from.z];
    const t = clamp(((x - a.from.x) * ex + (z - a.from.z) * ez) / (ex * ex + ez * ez || 1), 0, 1);
    return a.from.y + (a.to.y - a.from.y) * t;
  }
  private way(a: Walker): { dx: number; dz: number; long: number } {
    const [x, z] = [a.to.x - a.from.x, a.to.z - a.from.z];
    const long = hypot(x, z) || 1;
    return { dx: x / long, dz: z / long, long };
  }
  /** Right of the middle of the path, where there is room. */
  private waypoint(a: Walker): void {
    const { dx, dz } = this.way(a);
    [a.wx, a.wz] = [a.to.x - dz * a.lane, a.to.z + dx * a.lane];
    if (this.blocked(a.wx, a.wz, a.to.y)) [a.wx, a.wz] = [a.to.x, a.to.z];
  }
  private onward(a: Walker, player: Other): void {
    const { dx, dz } = this.way(a);
    let [best, score] = [undefined as Node | undefined, -Infinity];
    for (const [n, long] of a.to.links) {
      if (n === a.from) continue;
      // Mostly straight on, sometimes round a corner, and rather towards the player than away over the edge.
      let w = ((n.x - a.to.x) * dx + (n.z - a.to.z) * dz) / long + 1.2 + this.luck() * 0.95;
      if (hypot(n.x - player.x, n.z - player.z) > this.reach * 0.55) w -= 0.9;
      if (w > score) [score, best] = [w, n];
    }
    [a.from, a.to] = [a.to, best ?? a.from];
    this.waypoint(a);
  }
  private place(a: Walker, n: Node, share: number): void {
    a.from = n;
    a.to = this.luck.pick([...n.links.keys()]);
    const { dx, dz, long } = this.way(a);
    [a.x, a.z] = [n.x + dx * share * long - dz * a.lane, n.z + dz * share * long + dx * a.lane];
    a.y = n.y + (a.to.y - n.y) * share;
    if (this.blocked(a.x, a.z, a.y)) [a.x, a.z] = [n.x + dx * share * long, n.z + dz * share * long];
    a.y = this.height(a, a.x, a.z, a.y);
    a.yaw = atan2(dx, dz);
    a.speed = a.pace;
    a.travel = this.luck() * 10;
    a.stuck = a.shared = a.talk = 0;
    a.next = this.talks * (0.3 + 0.7 * this.luck());
    a.leads = true;
    a.friend = undefined;
    this.waypoint(a);
  }
  private retire(a: Walker): void {
    a.on = false;
    const b = a.friend as Walker | undefined;
    if (!b) return;
    // The friend goes on alone.
    if (!b.leads) {
      [b.from, b.to] = [a.from, a.to];
      this.waypoint(b);
    }
    b.leads = true;
    a.talk = b.talk = 0;
    a.friend = b.friend = undefined;
  }
  private spawn(a: Walker, player: Other, seen: (x: number, z: number) => boolean, jumped: boolean): boolean {
    const low = jumped ? 7 : Math.min(26, this.reach * 0.4);
    // Rather near, so that the crowd stays round the player.
    const high = low + (this.reach - low) * (0.3 + 0.7 * this.luck());
    const pool = this.paths.around(player.x, player.z, high);
    if (!pool.length) return false;
    for (let k = 0; k < 14; k++) {
      const n = this.luck.pick(pool);
      const d = hypot(n.x - player.x, n.z - player.z);
      if (!n.links.size || d < low || d > high || (!jumped && d < this.reach * 0.65 && seen(n.x, n.z))) continue;
      this.place(a, n, this.luck());
      if (this.blocked(a.x, a.z, a.y)) continue;
      a.on = true;
      const b = this.luck() < this.pairs && !a.alone ? this.people.find((o) => !o.on && !o.alone) : undefined;
      if (b) {
        const at = this.leftOf(a);
        if (!this.blocked(at.x, at.z, a.y)) {
          this.place(b, a.from, 0);
          Object.assign(b, { on: true, x: at.x, y: a.y, z: at.z, yaw: a.yaw, from: a.from, to: a.to, leads: false, friend: a });
          a.friend = b;
          a.shared = b.shared = Math.min(a.pace, b.pace, 1.28);
        }
      }
      return true;
    }
    return false;
  }
  private leftOf(a: Walker): { x: number; z: number } {
    const [s, c] = [sin(a.yaw), cos(a.yaw)];
    return { x: a.x + c * 0.72 - s * 0.12, z: a.z - s * 0.72 - c * 0.12 };
  }

  private steer(a: Walker, dt: number, player: Other, others: readonly Other[]): void {
    const { radius } = this;
    const pace = a.shared || a.pace;
    const [ox, oz] = [a.x, a.z];
    let [target, ux, uz] = [pace, 0, 0];
    if (!a.leads && a.friend) {
      // At the other one's left shoulder, at their pace.
      const l = a.friend, at = this.leftOf(l as Walker);
      const [vx, vz] = [sin(l.yaw) * l.speed + (at.x - a.x) * 1.6, cos(l.yaw) * l.speed + (at.z - a.z) * 1.6];
      const v = hypot(vx, vz);
      target = Math.min(v, pace * 1.45);
      [ux, uz] = v > 0.05 ? [vx / v, vz / v] : [sin(l.yaw), cos(l.yaw)];
    } else {
      const { dx: ex, dz: ez } = this.way(a);
      let [dx, dz] = [a.wx - a.x, a.wz - a.z];
      if (hypot(dx, dz) < 0.85 || dx * ex + dz * ez < 0) {
        this.onward(a, player);
        [dx, dz] = [a.wx - a.x, a.wz - a.z];
      }
      const d = hypot(dx, dz) || 1;
      [ux, uz] = [dx / d, dz / d];
      if (a.friend && this.talks) {
        // Not under the player's feet.
        if (a.talk > 0) a.talk = Math.max(0, a.talk - dt);
        else if ((a.next -= dt) < 0 && hypot(player.x - a.x, player.z - a.z) > 4) {
          a.talk = 3.5 + 3 * this.luck();
          a.next = this.talks * (0.6 + 0.8 * this.luck());
        }
        a.friend.talk = a.talk;
      }
    }
    // Both, or the friend would go round to a shoulder that has turned away.
    if (a.talk > 0) target = 0;
    // Step round whoever comes, on the right when they come straight at each other, and slow down rather than walk through them.
    let [sx, sz, brake] = [0, 0, 1];
    const avoid = (o: Other, r: number) => {
      const [rx, rz] = [o.x - a.x, o.z - a.z];
      if (Math.abs(rx) > 4.5 || Math.abs(rz) > 4.5 || (o.y !== undefined && Math.abs(o.y - a.y) > 2)) return;
      const d = hypot(rx, rz);
      const ahead = rx * ux + rz * uz;
      if (d > 4.5 || d < 1e-4 || ahead < -0.2) return;
      const beside = rx * -uz + rz * ux, clear = radius + r + 0.3;
      if (Math.abs(beside) < clear + 0.3) {
        const away = (beside > 0.04 ? -1 : 1) * (1 - d / 4.5) * 1.7;
        sx += away * -uz;
        sz += away * ux;
      }
      // Enough speed is left to turn and step past.
      if (ahead > 0 && d < clear + 0.25) brake = Math.min(brake, clamp((d - clear) / 0.25, 0.6, 1));
    };
    avoid(player, player.radius ?? 0.35);
    for (const b of this.people) if (b.on && b !== a && b !== a.friend) avoid(b, radius);
    for (const o of others) avoid(o, o.radius ?? radius);
    const f = a.talk > 0 ? a.friend : undefined;
    const off = angleBetween(a.yaw, f ? atan2(f.x - a.x, f.z - a.z) : atan2(ux + sx, uz + sz));
    // Slow into sharp turns, and turn faster when standing.
    target *= brake * clamp(cos(off) * 0.7 + 0.45, 0.3, 1);
    const rate = (a.speed < 0.3 ? 3.2 : 2.4 + a.speed * 0.9) * dt;
    a.yaw += clamp(off, -rate, rate);
    a.speed += (target - a.speed) * (1 - exp(-dt * (target < a.speed ? 5 : 2.4)));

    const [x, z] = [a.x + sin(a.yaw) * a.speed * dt, a.z + cos(a.yaw) * a.speed * dt];
    if (!this.blocked(x, z, a.y, 0.22)) {
      [a.x, a.z] = [x, z];
      a.stuck = 0;
    } else if (!this.blocked(x, a.z, a.y, 0.22)) a.x = x;
    else if (!this.blocked(a.x, z, a.y, 0.22)) a.z = z;
    else {
      a.speed *= 0.5;
      a.stuck += dt;
      if (a.stuck > 2.5 && a.leads) {
        // Turn back rather than press against a wall.
        [a.from, a.to] = [a.to, a.from];
        this.waypoint(a);
        a.stuck = 0;
      }
    }
    // Never inside the player, whatever came of the steering.
    const gap = hypot(a.x - player.x, a.z - player.z), least = radius + (player.radius ?? 0.35) + 0.02;
    if (gap < least && gap > 1e-4 && (player.y === undefined || Math.abs(player.y - a.y) < 2)) {
      const [px, pz] = [player.x + ((a.x - player.x) * least) / gap, player.z + ((a.z - player.z) * least) / gap];
      if (!this.blocked(px, pz, a.y, 0.22)) [a.x, a.z] = [px, pz];
    }
    a.y = this.height(a, a.x, a.z, a.y);
    // Along the body, so a step back plays the legs backwards.
    a.travel += (a.x - ox) * sin(a.yaw) + (a.z - oz) * cos(a.yaw);
  }
}
