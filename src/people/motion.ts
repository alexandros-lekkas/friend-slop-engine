/**
 * How a person moves: from what a body does to where the bones are. Every frame a pose is written as a row of numbers (row.ts).
 * When somebody starts doing something else, the gap between the old pose and the new one is kept and shrinks away on its own,
 * so nothing snaps. Feet are placed in the world (steps.ts). Gestures are in acts.ts, falling in floor.ts.
 */
import * as THREE from 'three';
import { ACTS, actOf, PLAIN, type ActName, type Doing, type Manner } from './acts.ts';
import type { Mould } from './mould.ts';
import { FALL, falling, RISE, rising } from './floor.ts';
import { Posing } from './posing.ts';
import { Rig } from './rig.ts';
import { between, C, CHANNELS, clamp, ease, frac, hash, lerp, Spring, step, swell, type Row } from './row.ts';
import { Steps, W, type Ground, type Walk } from './steps.ts';

const { abs, atan2, cos, exp, floor, hypot, max, min, PI, sin, tanh } = Math;

/** Where somebody is and how they go, as `Body` in the engine has it. */
export interface Moves { x: number; y: number; z: number; vx: number; vy: number; vz: number; yaw: number; pitch: number }
/** `hand`: upright in the fist. `low`: hanging from the hand. `both`: a box before the belly. `over`: up over the head. */
export type Hold = 'hand' | 'low' | 'both' | 'over';
/** What they do besides. */
export interface Stance {
  air: boolean;
  low: boolean;
  glide: boolean;
  /** The height of what they sit on. */
  sit?: number;
  down: boolean;
  /** Which way the body faces: where they go, or where they look. */
  faces: 'way' | 'look';
  look?: { x: number; y: number; z: number };
  hold?: { how: Hold; wide: number; tall: number; deep: number };
  talks: number;
}
type Mode = '' | 'foot' | 'seat' | 'air' | 'glide' | 'fall' | 'rise' | 'act';
/** Channels that are angles and go the short way round. */
const ROUND = new Set<number>([C.hp, C.hw, C.hr, C.np, C.nw, C.nr, C.toe, C.toe + 1, C.turn, C.turn + 1]);
const Q = new THREE.Quaternion();

export class Motion {
  /** Which way the body faces. The head turns first. */
  heading = NaN;
  readonly rig: Rig;
  readonly steps: Steps;
  /** The body goes up a stair at once, whoever walks on it a little later. */
  rise = 0;
  /** The hardest landing since this was last looked at, metres a second. */
  landed = 0;
  /** Where eyes go before the head has turned, -1 to 1. */
  readonly gaze = { x: 0, y: 0 };
  /** The middle of what is held, from the feet, and how it is turned. */
  readonly held = { at: new THREE.Vector3(), turn: new THREE.Quaternion() };
  manner: Manner = PLAIN;
  private b: Posing;
  private pose: Row = new Float64Array(CHANNELS);
  private gap: Row = new Float64Array(CHANNELS);
  private gapV: Row = new Float64Array(CHANNELS);
  private speedOf: Row = new Float64Array(CHANNELS);
  private blend = 12;
  private carries = false;
  private mode: Mode = '';
  private act?: ActName;
  private since = 0;
  private how = '';
  private turning = false;
  private spin = 0;
  private calm = 0;
  private going = 0;
  private lowered = 0;
  private talk = 0;
  private fell = 0;
  private lies = false;
  private back = true;
  private along = 0;
  private lastY = NaN;
  private lastVy = 0;
  private time: number;
  private lean = new Spring(14, 0.7);
  private roll = new Spring(11, 0.62);
  private dip = new Spring(14, 0.62);
  private lookW = new Spring(9, 0.88);
  private lookP = new Spring(9, 0.9);
  private cloth = [new Spring(11, 0.32), new Spring(11, 0.32)];
  private hair = [new Spring(15, 0.26), new Spring(15, 0.26)];
  private slow = { x: 0, z: 0 };
  private wide: number;
  private deep: number;
  private top: number;
  private mouth: { y: number; z: number };
  private own: number;

  /** `own`, 0 to 1, sets apart how people fidget. */
  constructor(m: Pick<Mould, 'frame' | 'pivots' | 'axes' | 'build' | 'eyes' | 'chart' | 'tall'>, own: number) {
    this.own = own;
    this.time = own * 60;
    this.rig = new Rig(m.frame, m.pivots, m.axes, m.build.fist);
    this.b = new Posing(m.frame, this.rig.limbs);
    this.steps = new Steps(this.b, own);
    this.wide = max(...m.build.wide.slice(1, 4)) + 0.03;
    this.top = m.tall;
    this.deep = max(...m.build.deep.slice(1, 4)) + 0.03;
    this.mouth = { y: m.eyes.y + (m.chart.chin - m.eyes.y) * m.eyes.mouth - m.frame.neck, z: m.eyes.z };
  }

  /** Feet stand on this. */
  set ground(g: Ground | undefined) { this.steps.ground = g; }
  /** Starts something, or ends it. */
  does(act: ActName | undefined): void {
    if (act === this.act && act && !actOf(act).lasts) return;
    this.act = act;
    this.since = 0;
    this.carry(act === 'push' || act === 'throw' || act === 'punch' || act === 'hit' ? 30 : 13);
  }
  get doing(): ActName | undefined { return this.act; }
  get age(): number { return this.since; }
  /** Lying down, 0 to 1. */
  get lying(): number { return this.mode === 'fall' || this.mode === 'rise' ? clamp(1 - this.pose[C.hy] / this.b.tall) : 0; }
  /** How far shut a hand is, for whoever draws it elsewhere. */
  get row(): Readonly<Row> { return this.pose; }

  /** Forget the past, as after a jump to another place. */
  restart(): void { this.mode = ''; }

  update(dt: number, m: Moves, s: Stance): void {
    const { b, steps } = this, { w, size } = b;
    this.time += dt;
    if (dt > 0.25) this.mode = '';
    const fresh = !this.mode, pace = hypot(m.vx, m.vz);
    if (fresh) { this.heading = m.yaw; this.slow = { x: m.vx, z: m.vz }; this.lastY = m.y; this.rise = 0; this.lies = false; }

    // --- What they are at ---
    const was = this.mode, whole = this.act && actOf(this.act).whole;
    if (this.act) {
      this.since += dt;
      const { lasts } = actOf(this.act);
      if ((lasts && this.since > lasts) || s.down || (whole && (pace > 0.6 || s.air))) this.does(undefined);
    }
    if (s.down && !this.lies) { this.lies = true; this.fell = 0; }
    else if (this.lies && !s.down && this.fell < 100 && this.fell > FALL + 0.1) this.fell = 100;
    if (this.lies) { this.fell += dt; if (this.fell > 100 + RISE) this.lies = false; }
    const mode: Mode = this.lies ? (this.fell >= 100 ? 'rise' : 'fall') : s.sit !== undefined ? 'seat' : s.air ? 'air' : s.glide ? 'glide' : this.act === 'sit' || this.act === 'dance' ? 'act' : 'foot';
    const speed = mode === 'foot' ? pace : 0;
    const how = s.hold?.how ?? '';
    if (how !== this.how) { this.how = how; this.carry(11); }
    // A step up a stair comes a little later to the body than to the feet.
    const jumped = m.y - this.lastY - m.vy * dt;
    this.rise = (this.rise - (mode === 'foot' && was === 'foot' && abs(jumped) < 0.6 ? jumped : 0)) * exp(-13 * dt);
    if (mode === 'air') this.rise *= exp(-20 * dt);
    this.lastY = m.y;
    this.face(m, s, mode, was, pace, dt);
    const [s0, c0] = [sin(this.heading), cos(this.heading)];
    const walk: Walk = { x: m.x, y: m.y + this.rise, z: m.z, vx: speed ? m.vx : 0, vz: speed ? m.vz : 0, yaw: this.heading, spin: this.spin };
    if (fresh) steps.restart(walk);
    steps.find(speed, dt);
    this.going += (min(1, speed / 0.9) - this.going) * ease(13, dt);
    this.lowered += ((mode === 'foot' && s.low ? 1 : 0) - this.lowered) * ease(12, dt);
    const idle = (mode === 'foot' ? speed < 0.4 : mode === 'seat') && !this.act && !s.low;
    this.calm = idle ? min(1, this.calm + dt * 1.4) : max(0, this.calm - dt * 6);
    this.talk += (min(1, s.talks * 3) - this.talk) * ease(7, dt);
    // How hard they are pushed, seen from the body.
    this.slow.x += (m.vx - this.slow.x) * ease(8, dt);
    this.slow.z += (m.vz - this.slow.z) * ease(8, dt);
    const [px, pz] = [m.vx - this.slow.x, m.vz - this.slow.z];
    const pushA = clamp(px * s0 + pz * c0, -5, 5), pushS = clamp(px * c0 - pz * s0, -5, 5);
    if (was === 'air' && mode !== 'air') { this.landed = max(this.landed, -this.lastVy); this.dip.v += clamp(-this.lastVy, 0, 9) * 0.24; }
    if (mode === 'air') this.lastVy = m.vy;
    const lean = this.lean.step(clamp(pushA * 0.035, -0.17, 0.17), dt), roll = this.roll.step(clamp(-pushS * 0.022 - this.spin * speed * 0.004, -0.13, 0.13), dt), dip = this.dip.step(0, dt);

    // --- The pose ---
    const one = s.hold && s.hold.how !== 'both' && s.hold.how !== 'over', full = s.hold && !one;
    const doing: Doing = { t: this.since, now: this.time, own: this.own, manner: this.manner, lead: one ? 0 : 1, seated: mode === 'seat', way: between(this.heading, m.yaw), tilt: clamp(m.pitch, -1, 1), mouth: this.mouth };
    b.phase = 0;
    b.stand();
    steps.stand[0] = steps.stand[1] = 0;
    if (mode === 'foot') {
      // A step into a throw or a shove.
      const into = this.act === 'push' ? this.since < 0.36 : this.act === 'throw' ? this.since < 0.6 : this.act === 'punch' && this.since < 0.3;
      if (into) { steps.stand[1 - doing.lead] = 0.2 * size; steps.stand[doing.lead] = -0.1 * size; }
      if (was !== 'foot' && !fresh) steps.land(walk, this.pose);
      steps.update(walk, dt, w);
    }
    for (b.phase = 0; b.phase < 2; b.phase++) {
      if (mode === 'fall') falling(b, this.fell, this.time, this.back, this.own);
      else if (mode === 'rise') rising(b, clamp((this.fell - 100) / RISE), this.back);
      else {
        if (mode === 'air') this.fly(m.vy);
        else if (mode === 'glide') this.slide();
        else if (mode === 'seat') this.sit(s.sit!);
        else if (mode === 'foot') this.walk(lean, roll, dip);
        if (mode === 'foot' && !s.hold) this.fidget();
        if (this.talk > 0.02 && !this.act && !full) this.chat(doing.lead);
        if (this.act && !(full && b.phase)) ACTS[this.act].pose(b, doing);
        if (s.hold) this.hold(s.hold);
        if (!b.phase) this.look(m, s, dt);
      }
      if (!b.phase && mode === 'foot') steps.settle(w, dt);
    }
    if (mode !== was) {
      this.mode = mode;
      if (fresh) { this.pose.set(w); this.gap.fill(0); this.gapV.fill(0); } else this.carry(mode === 'fall' ? 26 : was === 'air' ? 20 : 11);
    }
    this.settle(dt, mode === 'foot' && was === 'foot');
    this.loose(pushA, pushS, m, dt, mode);
    this.clear();
    this.rig.knees += ((mode === 'seat' || mode === 'fall' || mode === 'rise' || this.act === 'sit' || mode === 'glide' ? 1 : 0) - this.rig.knees) * ease(12, dt);
    this.rig.level = mode === 'fall' || (mode === 'rise' && this.fell < 100.3) ? 1 : 0;
    this.rig.apply(this.pose);
    if (s.hold) this.keep(s.hold);
  }

  // --- Which way they face ---

  private face(m: Moves, s: Stance, mode: Mode, was: Mode, speed: number, dt: number): void {
    const from = this.heading;
    if (mode === 'fall') {
      if (was !== 'fall') {
        // The way they were pushed, on their back or on their face, whichever is nearer.
        const way = speed > 0.4 ? atan2(m.vx, m.vz) : this.heading + PI;
        this.back = cos(between(this.heading, way)) < 0.25;
        this.along = this.back ? way + PI : way;
      }
      this.heading += between(this.heading, this.along) * ease(9, dt);
    } else if (mode === 'seat') this.heading += between(this.heading, m.yaw) * ease(14, dt);
    else if (speed > 0.5 && (mode === 'foot' || mode === 'air' || mode === 'glide')) {
      const way = between(m.yaw, atan2(m.vx, m.vz));
      // Whoever aims goes sideways and backwards, and the hips turn some of the way there.
      const bias = abs(way) < PI / 2 ? way : between(PI, way);
      const to = s.faces === 'way' ? m.yaw + way : m.yaw + clamp(bias * 0.75, -0.75, 0.75) * step(0.5, 2, speed);
      this.heading += between(this.heading, to) * ease(mode === 'foot' ? 11 : 4, dt);
      this.turning = false;
    } else if (mode !== 'rise') {
      const off = between(this.heading, m.yaw);
      if (abs(off) > 0.75 || (this.calm > 0.95 && abs(off) > 0.3)) this.turning = true;
      if (abs(off) < 0.04) this.turning = false;
      if (this.turning) this.heading += off * ease(abs(off) > 1.1 ? 14 : 7, dt);
      // A neck turns only so far.
      const over = abs(between(this.heading, m.yaw)) - 1.15;
      if (over > 0 && s.faces === 'look') this.heading += Math.sign(off) * over;
    }
    this.spin += (clamp(between(from, this.heading) / max(dt, 0.004), -12, 12) - this.spin) * ease(14, dt);
  }

  private look(m: Moves, s: Stance, dt: number): void {
    const { b } = this;
    const own = between(this.heading, m.yaw), gone = this.act === 'point' || this.act === 'dance' ? 0 : 1;
    // Running towards the one who watches, they do not look over their shoulder at where the camera points.
    const mine = s.faces === 'way' && this.going > 0.5 && abs(own) > 1.3 ? 0 : 1;
    let to = clamp(own, -1.15, 1.15) * mine, tip = clamp(m.pitch * 0.75, -0.7, 0.7) * mine;
    if (s.look) {
      const [dx, dz] = [s.look.x - m.x, s.look.z - m.z], way = between(this.heading, atan2(dx, dz)), far = max(0.3, hypot(dx, dz));
      if (abs(way) < 2.1) { to = clamp(way, -1.15, 1.15); tip = clamp(atan2(m.y + b.w[C.hy] + b.f.neck - b.tall + 0.2 - s.look.y, far), -0.7, 0.7); }
    }
    this.gaze.x = clamp((to - this.lookW.x) * 2.2, -1, 1);
    this.gaze.y = clamp((this.lookP.x - tip) * 2.2, -1, 1);
    const [yaw, pitch] = [this.lookW.step(to, dt), this.lookP.step(tip, dt)];
    b.add(C.nw, yaw * gone);
    b.add(C.np, pitch * gone);
    // The chest goes some of the way.
    b.add(C.cw, yaw * 0.24 * (1 - this.going) * gone);
  }

  // --- What the body does ---

  /** Standing, walking and running, from the moments of a real step: contact, down, passing, up. */
  private walk(lean: number, roll: number, dip: number): void {
    const { b, steps, going: g, lowered: low } = this, { w, size, tall } = b, { way } = steps;
    const duty = way[W.duty], a = steps.cycle * PI * 2, still = 1 - g, soar = step(0.5, 0.36, duty);
    const breath = sin(this.time * 1.9);
    if (!b.phase) {
      const lead = cos(a) * g;
      // 0 when the body passes over a foot, half way to the next at 0.5. Weight drops fast and rises slowly.
      const q = frac(2 * steps.cycle - duty + 0.06), q2 = q - 0.045 * sin(PI * 2 * q);
      // As high as a body falls in that time, so nobody floats and nobody bounces.
      const flight = (max(0, 0.5 - duty) * way[W.stride]) / max(steps.pace, 0.6);
      const bob = 0.68 * g * size * (soar > 0 ? -cos(PI * 2 * q2) * lerp(-0.008, min(0.027, 0.75 * flight * flight) + 0.007, soar) : cos(PI * 2 * q2) * 0.008);
      const over = cos(a - PI * duty) * g;
      w[C.hx] = over * lerp(0.024, 0.0096, soar) * size - roll * 0.12;
      w[C.hy] = tall - way[W.crouch] * size + bob - dip + breath * 0.003 * still - 0.42 * b.limbs.hip.y * low;
      w[C.hz] = -dip * 0.15 - 0.1 * size * low * still;
      w[C.hp] = way[W.lean] * g + lean + dip * 0.45 + 0.32 * low;
      w[C.hw] = -lead * way[W.hips] - this.spin * 0.024;
      w[C.hr] = over * 0.03 + roll;
      w[C.cp] = way[W.hunch] + breath * 0.02 + dip * 1.2 - bob * 0.5 + 0.24 * low;
      w[C.cw] = lead * (way[W.hips] + way[W.chest] * 0.6) + this.spin * 0.026;
      w[C.cr] = -over * 0.032 - roll * 0.4;
      // The head stays level and looks where it looks.
      w[C.np] = lean * 0.25 + dip * 0.6 + breath * 0.006;
      w[C.nw] = this.spin * 0.06;
      w[C.nr] = roll * 0.2;
      return;
    }
    const run = step(4.8, 6.8, steps.pace);
    for (const s of [0, 1]) {
      // An arm swings with the other leg, a little late, and the forearm later still.
      const swing = (late: number) => -cos(a - late) * (s ? -1 : 1) * g;
      b.dangle(s, way[W.rest] * g + 0.02 * still + swing(0.35) * way[W.arm] + 0.35 * low, lerp(0.24, way[W.elbow], g) + (0.1 + way[W.elbow] * 0.16) * swing(0.95) + breath * 0.02 + 0.9 * low, lerp(0.42, 0.3, soar * g) + dip * 0.8);
      b.elbow(s, lerp(0.6, 0.35, soar)); b.grip(s, lerp(0.16, 0.85, run));
    }
  }

  private sit(seat: number): void {
    const { b, own } = this, { w, limbs, size } = b, breath = sin(this.time * 1.7), hip = seat + 0.085 * size;
    if (!b.phase) {
      w[C.hy] = hip + b.tall - limbs.hip.y; w[C.hz] = -0.05 * size;
      w[C.hp] = 0.02; w[C.cp] = 0.07 + breath * 0.018 + 0.03 * sin(this.time * 0.43) * this.calm; w[C.cr] = 0.025 * sin(this.time * 0.7) * this.calm; w[C.np] = 0.02;
      for (const s of [0, 1]) {
        // Thighs level and shins straight down, or as far as they reach. On something low the feet go out ahead.
        const drop = hip - limbs.ankle.y, y = max(limbs.ankle.y, hip - limbs.shin * 0.96 - limbs.thigh * 0.12);
        const out = limbs.thigh * 0.92 + max(0, limbs.shin - drop) * 1.1 + 0.05 * size * hash(own * 9 + s);
        b.foot(s, (s ? -1 : 1) * (limbs.ankle.x + 0.02 * own) * 1.05, y, out - 0.05 * size, y > limbs.ankle.y + 0.02 ? 0.25 + 0.08 * sin(this.time * 1.3 + s) : 0);
        w[C.turn + s] = (s ? -1 : 1) * 0.08;
      }
      return;
    }
    for (const s of [0, 1]) {
      // On the thigh, near the knee.
      const k = s ? -1 : 1;
      b.reach(s, k * (limbs.hip.x + 0.045 * size), hip + 0.15 * size, limbs.thigh * 0.55);
      b.lay(s, 1, 0.12, 0.3, 0.12); b.grip(s, 0.28); b.elbow(s, 1.05);
    }
  }

  private fly(vy: number): void {
    const { b } = this, { size, tall, limbs } = b, up = clamp(vy / 5.6, -1, 1);
    b.to(C.hy, tall); b.to(C.hp, 0.12 - 0.08 * up); b.to(C.cp, 0.1 - 0.12 * up);
    for (const s of [0, 1]) {
      // One knee leads. Coming down, both legs reach for the floor.
      b.foot(s, (s ? -1 : 1) * limbs.ankle.x, limbs.ankle.y + lerp(0.05, s ? 0.2 : 0.12, step(-0.9, 0.3, up)) * size, (s ? -0.13 : 0.1) * size * step(-1, 0.2, up), lerp(0.25, 0.7, step(-0.6, 0.6, up)));
      b.arms(s, lerp(0.5, 0.3, step(-0.4, 0.8, up)), -lerp(0.22, 0.55, step(-0.4, 0.8, up)), 0.24);
      b.elbow(s, 1); b.grip(s, 0.2);
    }
  }
  /** One leg out in front, the other folded under, a hand behind. */
  private slide(): void {
    const { b } = this, { size, tall, limbs } = b, leg = limbs.thigh + limbs.shin, hip = 0.13 * size;
    b.to(C.hy, hip + tall - limbs.hip.y + 0.02); b.to(C.hz, -0.2 * size); b.to(C.hp, -0.5); b.to(C.cp, 0.3); b.to(C.hr, 0.1); b.to(C.np, 0.06);
    b.foot(0, limbs.ankle.x, 0.1 * size, leg * 0.92 - 0.2 * size, -0.75);
    b.foot(1, -limbs.ankle.x * 0.6, 0.1 * size, leg * 0.36 - 0.2 * size, 0.5);
    b.arms(0, 0.5, -0.1, 0.4); b.reach(1, -(limbs.shoulder.x + 0.2 * size), 0.08 * size, -0.42 * size); b.lay(1, 1, -0.2, -0.9);
    b.elbow(1, 0.6); b.grip(0, 0.15); b.grip(1, 0.05);
  }

  /** While nothing happens: weight from one leg to the other, and now and then something for the hands. */
  private fidget(): void {
    const { b, calm: c, own, time } = this, { size, f, tall } = b;
    if (c <= 0) return;
    const sway = time * 0.8, shift = tanh(2 * sin(sway + 0.9 * sin(sway * 0.37))) * c;
    b.add(C.hx, shift * 0.05 * size); b.add(C.hy, -abs(shift) * 0.014 * size); b.add(C.hr, shift * 0.07); b.add(C.cw, shift * 0.06); b.add(C.cr, -shift * 0.095); b.add(C.nr, -shift * 0.02);
    if (this.talk > 0.1) return;
    const n = time / 4.6 + own * 17, slot = floor(n), u = frac(n) * 4.6, kind = hash(slot * 7 + own * 31), lead = hash(slot * 3 + own * 13) > 0.5 ? 1 : 0, side = lead ? -1 : 1;
    const k = c * swell(u, 0.15, 0.75, 3.4, 4.2), one = c * swell(u, 0.2, 0.7, 1.9, 2.5);
    if (kind < 0.18) {
      // A hand on the hip.
      b.add(C.hx, -side * 0.03 * size * k); b.add(C.hr, -side * 0.05 * k); b.add(C.cr, side * 0.06 * k);
      b.hand(lead, side * (this.wide + 0.035 * size), tall + 0.1 * size, 0.03 * size, k); b.elbow(lead, 2.2, k); b.grip(lead, 0.6, k);
    } else if (kind < 0.3) {
      // The back of the head.
      b.add(C.np, 0.16 * one); b.add(C.nr, side * 0.1 * one); b.add(C.cr, -side * 0.05 * one);
      b.hand(lead, side * 0.17 * size, f.neck + (0.13 + 0.012 * sin(u * 17)) * size, -0.1 * size, one); b.elbow(lead, 2.6, one); b.grip(lead, 0.5 + 0.15 * sin(u * 17), one);
    } else if (kind < 0.46) {
      // A long breath.
      const [full, out] = [c * swell(u, 0.1, 1.1, 1.4, 2), c * swell(u, 1.5, 2.1, 2.5, 3.5)];
      b.add(C.cp, -0.12 * full + 0.11 * out); b.add(C.np, -0.13 * full + 0.12 * out); b.add(C.hy, (0.007 * full - 0.018 * out) * size);
    } else if (kind < 0.6) {
      // On their heels and back.
      const rock = c * swell(u, 0.2, 0.6, 2.4, 3) * sin(u * 4.2);
      b.add(C.hz, 0.032 * rock * size); b.add(C.hp, 0.045 * rock); b.add(C.cp, -0.03 * rock);
    } else if (kind < 0.72) { b.add(C.nw, side * 0.5 * swell(u, 0.2, 0.8, 1.5, 2.1) - side * 0.35 * swell(u, 1.8, 2.4, 3, 3.6)); }
  }

  /** Voice chat hears them: hands go along with it. */
  private chat(lead: number): void {
    const { b, time, own, talk: k } = this, { size, tall } = b;
    const say = sin(time * 5.1) + 0.6 * sin(time * 7.7), u = frac(time / 2.7) * 2.7;
    b.add(C.np, 0.035 * say * k); b.add(C.nr, 0.04 * sin(time * 2.3) * k); b.add(C.cw, 0.05 * sin(time * 1.7) * k);
    const s = this.how ? lead : hash(floor(time / 2.7) + own * 5) > 0.4 ? 1 : 0, m = k * swell(u, 0.1, 0.4, 1.8, 2.4);
    b.hand(s, (s ? -1 : 1) * (0.25 + 0.02 * say) * size, tall + (0.3 + 0.035 * say) * size, 0.28 * size, m);
    b.say(s, [0.2, 0.35 - 0.12 * say, 1], [0.8, -0.3, 0], 0.12, m);
  }

  // --- What they hold ---

  /** From the chest of a body standing straight to the middle of what both hands hold. */
  private load(h: NonNullable<Stance['hold']>): [number, number, number] {
    const { limbs, arm, size, f } = this.b;
    if (h.how === 'over') return [0, max(this.top, f.head + 0.2 * size) + h.tall / 2 + 0.005, 0.02];
    return [0, max(limbs.shoulder.y - 0.62 * arm + min(h.tall * 0.2, 0.1), limbs.hips + 0.03 + h.tall * 0.2), max(this.deep + h.deep / 2 + 0.015, 0.3 * size)];
  }
  private hold(h: NonNullable<Stance['hold']>): void {
    const { b, going, steps } = this, { arm, size, limbs } = b;
    if (h.how === 'hand') {
      const sway = 0.03 * sin(steps.cycle * PI * 2) * going;
      b.arms(1, 0.1, -0.5 + sway, 0.62); b.elbow(1, 0.35); b.say(1, [-0.12, 0.05, 1], [1, 0.06, 0.1], 0.62);
      return;
    }
    if (h.how === 'low') { b.arms(1, 0.16, -0.94, 0.1 + 0.08 * sin(steps.cycle * PI * 2) * going); b.elbow(1, 0.5); b.say(1, [0.05, -1, 0.05], [1, 0, 0], 0.8); return; }
    // The more there is of it, the further back they lean.
    b.add(C.cp, -0.05); b.add(C.hp, -0.03);
    const [, y, z] = this.load(h), over = h.how === 'over';
    // As wide as arms go; a wider thing is held from below, near its front.
    const reach = limbs.shoulder.x + 0.62 * arm, wide = min(h.wide / 2, reach), under = h.wide / 2 > reach || over;
    for (const s of [0, 1]) {
      if (under) { b.hand(s, (s ? -1 : 1) * min(wide, 0.3 * size) * 0.85, y - h.tall / 2 - 0.02, z - (over ? 0.05 : h.deep * 0.2)); b.say(s, [0.25, over ? 0.3 : 0, 1], [0, -1, 0.1], 0.12); }
      else { b.hand(s, (s ? -1 : 1) * (wide + 0.022 * size), y - min(0.05, h.tall * 0.2), z - 0.05 * size); b.say(s, [-0.1, 0.12, 1], [1, -0.12, 0], 0.1); }
      b.elbow(s, over ? 1.4 : 1);
    }
  }
  /** Where it is now that the bones are done. */
  private keep(h: NonNullable<Stance['hold']>): void {
    const { rig: { at, turn, limbs }, held } = this;
    if (h.how === 'both' || h.how === 'over') {
      const [x, y, z] = this.load(h);
      held.at.set(x, y - limbs.chest, z).applyQuaternion(turn[1]).add(at[1]);
      held.turn.copy(turn[1]);
      return;
    }
    this.rig.palm(1, held.at, held.turn);
    if (h.how !== 'low') return;
    // It hangs, whatever the hand does.
    held.turn.slerp(Q.identity(), 0.85);
    held.at.y -= h.tall / 2;
  }

  // --- Blending ---

  /** Keeps the gap between where the body was and where it should now be. */
  private carry(rate: number): void { this.carries = true; this.blend = rate; }
  private settle(dt: number, planted: boolean): void {
    const { pose, gap, gapV, speedOf, b: { w } } = this, k = this.blend, drop = exp(-k * dt);
    for (let i = 0; i < CHANNELS; i++) {
      if (this.carries) {
        const d = pose[i] - w[i];
        gap[i] = ROUND.has(i) ? between(0, d) : d;
        gapV[i] = clamp(speedOf[i], -6, 6) * 0.5;
      }
      // A foot on the ground is where it is.
      if (planted && i >= C.ankle && i < C.elbow) gap[i] = gapV[i] = 0;
      // Exact answer for something pulled back as fast as it can be without swinging past.
      const v = gapV[i] + k * gap[i], x = (gap[i] + v * dt) * drop;
      gapV[i] = (gapV[i] - k * v * dt) * drop;
      gap[i] = x;
      const now = w[i] + x;
      speedOf[i] = (now - pose[i]) / max(dt, 0.004);
      pose[i] = now;
    }
    this.carries = false;
  }

  /** Cloth and hair come a little after the body. */
  private loose(pushA: number, pushS: number, m: Moves, dt: number, mode: Mode): void {
    const { speedOf: v, heading, cloth, hair, pose, rig } = this;
    const ahead = m.vx * sin(heading) + m.vz * cos(heading), aside = m.vx * cos(heading) - m.vz * sin(heading), bob = v[C.hy];
    const [a, b] = [cloth[0].step(clamp(ahead * 0.03 + pushA * 0.06 + bob * 0.12, -0.4, 0.45), dt), cloth[1].step(clamp(-aside * 0.03 - pushS * 0.06 - v[C.hx] * 0.25, -0.35, 0.35), dt)];
    // Cloth hangs down whatever the hips do, except over knees.
    const flat = mode === 'seat' || this.act === 'sit' ? 1 : 0;
    rig.skirt[0] = lerp(-pose[C.hp] * 0.5 + a, -0.5, flat);
    rig.skirt[1] = -pose[C.hr] * 0.7 + b;
    // Positive swings what hangs behind the head out and up.
    rig.tail[0] = hair[0].step(clamp(ahead * 0.045 + pushA * 0.05 - m.vy * 0.04 - bob * 0.25 - pose[C.np] * 0.35, -0.12, 0.85), dt);
    rig.tail[1] = hair[1].step(clamp(-aside * 0.02 - pushS * 0.05 + v[C.nw] * 0.035, -0.4, 0.4), dt);
  }

  /** Keeps wrists out of the body they hang beside. In the room of a body standing straight. */
  private clear(): void {
    const { pose: w, b: { limbs, size } } = this, r = 0.045 * size;
    for (const s of [0, 1]) {
      const h = C.wrist + s * 3;
      if (w[h + 1] > limbs.shoulder.y || w[h + 1] < limbs.hips - 0.18 * size) continue;
      const far = hypot(w[h] / (this.wide + r), w[h + 2] / (this.deep + r));
      if (far >= 1) continue;
      if (far < 0.05) w[h] = (s ? -1 : 1) * (this.wide + r);
      else { w[h] /= far; w[h + 2] /= far; }
    }
  }
}
