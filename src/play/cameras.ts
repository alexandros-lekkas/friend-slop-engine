/** Where the player looks from: their own eyes, over the shoulder, behind a car, or a view that fits something into the picture. */
import * as THREE from 'three';
import { angleBetween, clamp, mix, smooth } from './exact.ts';
import { Wobble, ease, follow } from './feel.ts';
import { standing, crouching } from './walk.ts';
import { gapTo, type Solid, type Solids } from './solids.ts';

/** What a camera needs to know of a body. A Body has it all. */
export interface Pose { x: number; y: number; z: number; vx: number; vy: number; vz: number; yaw: number; feet?: number }
export interface View { yaw: number; pitch: number }

/** Has the player asked the system for less movement? */
export const reducedMotion = (): boolean => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Nothing solid comes nearer to the eye than this, or the picture would be cut open: the camera's `near` must be below 0.1. */
const SKIN = 0.14;
/** A body that moves further than this in one frame was put somewhere else, and the camera is simply there. */
const JUMPED = 4;

/** A knock that dies away. Made of sines, not of luck, so it is a shake and not a flicker. */
class Shake {
  private left = 0;
  private time = 0;
  readonly now = { x: 0, y: 0, roll: 0 };
  add(amount: number): void { this.left = Math.max(this.left, clamp(amount, 0, 1)); }
  step(dt: number, share: number): void {
    this.left = Math.max(0, this.left - dt * 1.6);
    this.time += dt;
    const a = this.left * this.left * 0.1 * share, t = this.time;
    this.now.x = a * (0.6 * Math.sin(t * 61) + 0.4 * Math.sin(t * 97));
    this.now.y = a * (0.6 * Math.sin(t * 73) + 0.4 * Math.sin(t * 113));
    this.now.roll = a * 0.5 * Math.sin(t * 53);
  }
}

/** Points a camera the way the player looks. */
function aim(camera: THREE.Camera, yaw: number, pitch: number, roll = 0): void {
  camera.rotation.set(-pitch, yaw + Math.PI, roll, 'YXZ');
}

export interface Footfall { foot: 'left' | 'right'; /** 0.3 for a stroll to about 2 for a sprint. */ weight: number }

/**
 * The head of somebody who walks. It rides on a clock that goes by the ground really covered, so that steps, sway and the sound of
 * feet stay together at any speed, and walking against a wall does not nod.
 */
export class HeadMotion {
  /** Metres to the right and up, and radians. */
  readonly now = { x: 0, y: 0, pitch: 0, roll: 0 };
  onStep?: (step: Footfall) => void;
  /** 0 is a still head, 1 is all of it. Steps are heard either way. */
  amount = 1;
  private cycle = 0.55;
  private gait = 0;
  private run = 0;
  private pace = 0;
  private foot = 1;
  private turnRoll = 0;
  private yaw?: number;
  private fell = 0;
  private flew = false;
  private readonly drop = new Wobble(17, 0.72);
  private readonly nod = new Wobble(14, 0.7);

  step(body: Pose, yaw: number, dt: number): void {
    if (!(dt > 0)) return;
    const onGround = body.feet === undefined || standing(body);
    const speed = onGround ? Math.hypot(body.vx, body.vz) : 0;
    this.pace += (speed - this.pace) * ease(18, dt);
    this.gait += (Math.min(1.15, this.pace / 1.4) - this.gait) * ease(this.pace > this.gait * 1.4 ? 7 : 9, dt);
    this.run += (smooth((this.pace - 2.2) / 2.6) - this.run) * ease(4, dt);

    // About 1.8 steps a second at a stroll, 2.7 to 3.3 when running: longer strides more than quicker ones.
    const walks = 1.2 + 0.55 * Math.min(this.pace, 2), runs = 2.4 + 0.08 * this.pace;
    const before = Math.floor(this.cycle);
    const rest = this.cycle - before;
    let go = this.pace > 0.05 ? mix(walks, runs, smooth((this.pace - 1.8) / 1.4)) * dt : 0;
    // Stopping in the middle of a stride, the foot still comes down.
    if (this.gait > 0.06 && this.pace < 0.35 && rest > 0.5) go = Math.max(go, 1.7 * dt);
    this.cycle += go;
    if (Math.floor(this.cycle) !== before && this.gait > 0.05 && onGround) {
      this.foot = -this.foot;
      const weight = Math.min(1, this.gait) * (1 + 1.2 * this.run);
      this.drop.kick(-0.04 * weight);
      this.nod.kick(-0.04 * weight);
      this.onStep?.({ foot: this.foot < 0 ? 'left' : 'right', weight });
    }
    if (this.gait < 0.01 && this.pace < 0.01) this.cycle = Math.floor(this.cycle) + 0.55;

    // Landing: knees give way by how fast it came down, then a slower way up.
    if (!onGround) this.fell = Math.min(this.fell, body.vy);
    else if (this.flew) {
      this.drop.kick(clamp(this.fell * 0.2, -2.2, 0));
      if (this.fell < -2) this.onStep?.({ foot: 'left', weight: Math.min(2.5, -this.fell / 4) });
      this.fell = 0;
    }
    this.flew = !onGround;
    this.drop.step(dt);
    this.nod.step(dt);

    const rate = this.yaw === undefined ? 0 : clamp(angleBetween(this.yaw, yaw) / dt, -8, 8);
    this.yaw = yaw;
    this.turnRoll += (0.008 * Math.tanh(rate * 0.6) * Math.min(1, this.gait) - this.turnRoll) * ease(7, dt);

    const s = this.cycle - Math.floor(this.cycle), g = this.gait * this.amount;
    // Highest in the middle of a step, lowest where the heel lands, and even on the whole.
    const shape = 0.55 * (Math.sin(Math.PI * s) - 2 / Math.PI) - 0.225 * Math.cos(2 * Math.PI * s);
    const sway = g * (0.0054 - 0.0016 * this.run) * Math.sin(Math.PI * this.cycle);
    this.now.x = sway;
    this.now.y = g * (0.017 + 0.018 * this.run) * shape - g * 0.012 * this.run + this.drop.x * this.amount;
    this.now.roll = (-0.42 * sway) / (1 + this.run) + this.turnRoll * this.amount;
    this.now.pitch = -this.nod.x * this.amount;
  }
}

/** Steps and kerbs lift a body at once. The eye comes after, softly. */
class Rise {
  private off = 0;
  private y?: number;
  step(body: Pose, dt: number, snap: boolean): number {
    const by = this.y === undefined || snap ? 0 : body.y - this.y;
    this.y = body.y;
    if (snap) this.off = 0;
    // In the air the eye goes with the body, or a jump would feel like rubber.
    if (body.feet === undefined || standing(body)) this.off = clamp(this.off - by, -0.45, 0.45);
    this.off *= 1 - ease(14, dt);
    return body.y + this.off;
  }
}

export interface FirstPersonOptions {
  /** Height of the eyes, standing and crouched. */
  eye?: number;
  low?: number;
  /** How much the head moves, 0 to 1. Default 1, or 0 for players who asked their system for less movement. */
  motion?: number;
}
export class FirstPerson {
  readonly camera: THREE.PerspectiveCamera;
  readonly head = new HeadMotion();
  eye: number;
  low: number;
  /** How far aimed: 0 to 1 narrows the view. Glides by itself. */
  zoom = 0;
  /** Field of view without aiming, in degrees. */
  fov: number;
  private rise = new Rise();
  private shake = new Shake();
  private crouch = 0;
  private aimed = 0;
  private at = new THREE.Vector3(1e9, 0, 0);

  constructor(camera: THREE.PerspectiveCamera, options: FirstPersonOptions = {}) {
    this.camera = camera;
    this.eye = options.eye ?? 1.6;
    this.low = options.low ?? 0.85;
    this.fov = camera.fov;
    this.motion = options.motion ?? (reducedMotion() ? 0 : 1);
  }
  get motion(): number { return this.head.amount; }
  set motion(share: number) { this.head.amount = clamp(share, 0, 1); }
  /** A blow or a blast, 0 to 1. */
  jolt(amount: number): void { this.shake.add(amount); }

  /** Once for every picture. `body` is the drawn pose, between two ticks. `look` is Controls itself, which is newer than the last tick. */
  update(body: Pose, look: View, dt: number): void {
    const { camera, head } = this;
    const snap = Math.hypot(body.x - this.at.x, body.z - this.at.z) > JUMPED;
    this.at.set(body.x, body.y, body.z);
    head.step(body, look.yaw, dt);
    this.shake.step(dt, this.motion);
    this.crouch += (Number(crouching(body)) - this.crouch) * (snap ? 1 : ease(16, dt));
    const { x, y, pitch, roll } = head.now;
    camera.position.set(body.x - Math.cos(look.yaw) * x, this.rise.step(body, dt, snap) + mix(this.eye, this.low, this.crouch) + y, body.z + Math.sin(look.yaw) * x);
    aim(camera, look.yaw + this.shake.now.x, look.pitch + pitch + this.shake.now.y, roll + this.shake.now.roll);
    this.aimed += (this.zoom - this.aimed) * ease(16, dt);
    lens(camera, this.fov * (1 - 0.35 * this.aimed));
  }
}

function lens(camera: THREE.PerspectiveCamera, fov: number): void {
  if (Math.abs(camera.fov - fov) < 1e-3) return;
  camera.fov = fov;
  camera.updateProjectionMatrix();
}

/** Thinner than this it hides nobody for long, so the camera does not come in for it, but it does not stand in it either. */
const THIN = 0.45;
const thick = (o: Solid) => (o.r ? o.r * 2 : 2 * Math.max(o.hx, o.hz)) > THIN;

export interface ThirdPersonOptions {
  solids?: Solids;
  /** Metres behind the head. */
  distance?: number;
  /** Height of the point beside the head that it circles. */
  height?: number;
  /** Metres to the right of the body, so that it does not cover what is ahead. Less than 0 is over the left shoulder. */
  side?: number;
}
/**
 * Over the shoulder. It never stands in anything solid: the last step of every frame makes sure. It comes in quickly and goes out
 * slowly, and only after a moment, so that a fence or a row of trees does not make it flutter.
 */
export class ThirdPerson {
  readonly camera: THREE.PerspectiveCamera;
  solids?: Solids;
  distance: number;
  height: number;
  side: number;
  /** 0 to 1: nearer and narrower, for aiming. Glides by itself. */
  zoom = 0;
  fov: number;
  motion = reducedMotion() ? 0 : 1;
  /** So near that one would look into one's own head: do not draw the body. */
  inside = false;
  /**
   * What the dot in the middle of the picture points at is not where the body looks, as the camera is beside it. Give this to
   * controls.lead, and shots go where the dot is.
   */
  readonly lead = { yaw: 0, pitch: 0 };
  private rise = new Rise();
  private shake = new Shake();
  private pivot = new THREE.Vector3(1e9, 0, 0);
  private shoulder = new THREE.Vector3();
  private back = 0;
  private beside = 0;
  private aimed = 0;
  private crouch = 0;
  private wait = 0;
  private lift = 0;
  private reach = 12;
  private eye = new THREE.Vector3();

  constructor(camera: THREE.PerspectiveCamera, options: ThirdPersonOptions = {}) {
    this.camera = camera;
    this.fov = camera.fov;
    this.solids = options.solids;
    this.distance = options.distance ?? 3.2;
    this.height = options.height ?? 1.66;
    this.side = options.side ?? 0.6;
  }
  jolt(amount: number): void { this.shake.add(amount); }

  update(body: Pose, look: View, dt: number): void {
    const { camera, pivot, shoulder, solids, eye } = this;
    const snap = Math.hypot(body.x - pivot.x, body.z - pivot.z) > JUMPED;
    const glide = (was: number, to: number, rate: number) => (snap ? to : was + (to - was) * ease(rate, dt));
    this.aimed = glide(this.aimed, this.zoom, 12);
    this.crouch = glide(this.crouch, Number(crouching(body)), 12);

    // The point beside the head that it circles: right on the body from side to side, softly up and down.
    let top = this.rise.step(body, dt, snap) + this.height - 0.6 * this.crouch;
    if (solids) top = Math.max(body.y + 0.5, Math.min(top, solids.roof(body.x, body.z, body.y + 0.9, SKIN) - 0.25));
    pivot.set(body.x, top, body.z);
    const [fx, fy, fz] = [Math.sin(look.yaw) * Math.cos(look.pitch), -Math.sin(look.pitch), Math.cos(look.yaw) * Math.cos(look.pitch)];
    const [rx, rz] = [-Math.cos(look.yaw), Math.sin(look.yaw)];

    // To the side as far as there is room. On an upright phone the body would leave the picture.
    const wide = this.side * clamp(0.3 + camera.aspect * 0.55, 0.5, 1);
    const free = (to: number) => (solids && to ? to * solids.ray(pivot, set(shoulder, pivot, rx * to, 0, rz * to), SKIN + 0.04) : to);
    const room = free(wide);
    this.beside = glide(this.beside, room, Math.abs(room) < Math.abs(this.beside) ? 7 : 2.5);
    if (Math.abs(this.beside) > Math.abs(room) && this.beside * room >= 0) this.beside = room;
    set(shoulder, pivot, rx * this.beside, 0, rz * this.beside);

    // Back, until something thick is in the way. A wider feeler notices a wall before the camera is there.
    const far = this.distance * (1 - 0.44 * this.aimed);
    let most = far, want = far;
    if (solids) {
      set(eye, shoulder, -fx * far, -fy * far, -fz * far);
      most = far * solids.ray(shoulder, eye, SKIN, thick);
      const soon = far * solids.ray(shoulder, eye, 0.5, (o) => thick(o) && gapTo(o, shoulder.x, shoulder.z) > 0.5);
      want = Math.min(most, 0.55 * most + 0.45 * soon);
    }
    if (snap) this.back = want;
    if (want < this.back) {
      this.back = Math.min(most, glide(this.back, want, 14));
      this.wait = 0.25;
    } else if ((this.wait -= dt) <= 0) this.back = glide(this.back, want, 2.6 + 9 * Math.abs(this.zoom - this.aimed));

    // Whatever came of all that: out of every post, too.
    let at = this.back;
    if (solids) for (let n = 0; n < 6; n++) {
      set(eye, shoulder, -fx * at, -fy * at, -fz * at);
      const post = solids.within(eye.x, eye.z, SKIN - 0.02).find((o) => eye.y > o.y0 - SKIN && eye.y < o.y1 + SKIN);
      if (!post) break;
      at *= Math.max(0, solids.ray(shoulder, eye, SKIN + 0.01, (o) => o === post));
      if (at < this.back) this.wait = 0.25;
      this.back = at;
    }
    set(eye, shoulder, -fx * at, -fy * at, -fz * at);
    // Over a slope behind the body it rises. Under a roof there it comes in instead.
    if (solids?.hills) {
      let up = Math.max(0, solids.groundAt(eye.x, eye.z) + 0.3 - eye.y);
      this.lift = Math.max(up, glide(this.lift, up, 6));
      for (let n = 0; n < 8 && solids.ray(eye, set(NEXT, eye, 0, this.lift, 0), SKIN) < 1; n++) {
        at *= 0.7;
        set(eye, shoulder, -fx * at, -fy * at, -fz * at);
        this.lift = up = Math.max(0, solids.groundAt(eye.x, eye.z) + 0.3 - eye.y);
      }
      eye.y += this.lift;
    }

    this.shake.step(dt, this.motion);
    camera.position.copy(eye);
    aim(camera, look.yaw + this.shake.now.x, look.pitch + this.shake.now.y, this.shake.now.roll);
    lens(camera, this.fov * (1 - 0.32 * this.aimed));
    const near = Math.hypot(eye.x - body.x, eye.y - body.y - 1, eye.z - body.z);
    this.inside = near < (this.inside ? 1.05 : 0.85);

    // What is under the dot? The body turns to that, not to where the camera looks. Glides, or the hand jumps at every edge.
    set(NEXT, eye, fx * 60, fy * 60, fz * 60);
    this.reach = glide(this.reach, Math.max(at + 1.5, solids ? 60 * solids.ray(eye, NEXT, 0) : 60), 10);
    set(NEXT, eye, fx * this.reach, fy * this.reach, fz * this.reach);
    const [dx, dy, dz] = [NEXT.x - pivot.x, NEXT.y - pivot.y, NEXT.z - pivot.z];
    this.lead.yaw = angleBetween(look.yaw, Math.atan2(dx, dz));
    this.lead.pitch = -Math.atan2(dy, Math.hypot(dx, dz)) - look.pitch;
  }
}
const NEXT = new THREE.Vector3();
const set = (to: THREE.Vector3, from: THREE.Vector3, x: number, y: number, z: number) => to.set(from.x + x, from.y + y, from.z + z);

export interface ChaseOptions {
  solids?: Solids;
  /** Metres behind and above the middle of the car, at rest. */
  distance?: number;
  height?: number;
  /** The speed, in m/s, at which it is furthest out and widest. */
  fast?: number;
}
/** Behind a car, on springs. It follows the way the car goes, not only its nose, so a slide can be seen. The same path at any frame rate. */
export class Chase {
  readonly camera: THREE.PerspectiveCamera;
  solids?: Solids;
  distance: number;
  height: number;
  fast: number;
  fov: number;
  /** 0 to 1: the knocks, the trembling at speed and the widening. Not the framing. */
  motion = reducedMotion() ? 0 : 1;
  private springs = { yaw: follow(14), pitch: follow(17), pace: follow(9), pull: follow(16), side: follow(4.5), lean: follow(5), back: follow(6), up: follow(12) };
  private up = new Wobble(24, 0.32);
  private roll = new Wobble(26, 0.35);
  private bearing = 0;
  private slipSide = 1;
  private near = 1;
  private time = 0;
  private yaw = 0;
  private at = new THREE.Vector3(1e9, 0, 0);
  private eye = new THREE.Vector3();
  private aim = new THREE.Vector3();

  constructor(camera: THREE.PerspectiveCamera, options: ChaseOptions = {}) {
    this.camera = camera;
    this.fov = camera.fov;
    this.solids = options.solids;
    this.distance = options.distance ?? 6.5;
    this.height = options.height ?? 1.85;
    this.fast = options.fast ?? 50;
  }
  /** The car hits something, 0 to 1. `side`: -1 from the left, 1 from the right. */
  hit(strength: number, side = 0): void {
    this.up.kick(2.1 * strength * this.motion);
    this.roll.kick(0.25 * strength * side * this.motion);
  }
  /** `car.yaw` is where its nose points, vx and vz how it moves. */
  update(car: Pose, dt: number): void {
    const { camera, springs: s, solids, eye, aim: to } = this;
    const snap = Math.hypot(car.x - this.at.x, car.z - this.at.z) > JUMPED + Math.hypot(car.vx, car.vz) * dt * 1.5;
    this.at.set(car.x, car.y, car.z);
    const [sy, cy] = [Math.sin(car.yaw), Math.cos(car.yaw)];
    const ahead = car.vx * sy + car.vz * cy, side = car.vx * cy - car.vz * sy, speed = Math.hypot(ahead, side);
    // The angle between the nose and the way it goes. Going backwards, that flips from one side to the other: keep to one.
    let slip = Math.atan2(side, ahead);
    if (ahead >= 0 || snap) this.slipSide = slip < 0 ? -1 : 1;
    else if (slip * this.slipSide < 0) slip += this.slipSide * 2 * Math.PI;
    const travel = smooth((speed - 2) / 10);
    // Backing out of a corner is no spin: stay behind the car.
    const backing = smooth((-ahead - 0.2) / 1.8) * (1 - smooth((speed - 10) / 5));
    const turn = angleBetween(this.bearing, car.yaw + slip * travel * (1 - backing));
    if (snap) this.bearing = car.yaw + slip * travel * (1 - backing);
    // After a spin the way it goes flips end for end. Swing round at a pace one can follow.
    else this.bearing += clamp(turn, -3.6 * dt, 3.6 * dt);
    const yaw = s.yaw(this.bearing, dt, snap);
    const grade = s.pitch(speed > 1 ? clamp(Math.atan2(car.vy, speed), -0.5, 0.5) : 0, dt, snap);
    const pace = s.pace(speed, dt, snap), share = Math.min(1, pace / this.fast);
    // It hangs back a little when the car pulls away, and closes up under braking.
    const pull = s.pull(clamp((speed - pace) * 0.085, -0.26, 0.26), dt, snap);
    const slide = ahead > 0 ? clamp(slip, -0.7, 0.7) * travel : 0;
    const out = s.side(1.4 * Math.sin(slide), dt, snap);
    const rate = snap || !(dt > 0) ? 0 : angleBetween(this.yaw, car.yaw) / dt;
    this.yaw = car.yaw;
    const roll = s.lean(0.02 * clamp((ahead * rate) / 9.81, -1.3, 1.3) * smooth((speed - 3) / 12) - 0.03 * Math.sin(slide), dt, snap);
    const back = s.back(backing, dt, snap);

    const distance = this.distance * (1 - 0.09 * share) + pull + 1.6 * back;
    const height = this.height * (1 - 0.14 * share) + 0.22 * pull + 1.6 * back;
    if (dt > 0) this.time += dt;
    const tremble = this.motion * share * share * 0.009 * (0.65 * Math.sin(this.time * 73) + 0.35 * Math.sin(this.time * 103));
    const [fx, fz] = [Math.sin(yaw), Math.cos(yaw)];
    const y = s.up(car.y, dt, snap || Math.abs(car.vy) > 6);
    const slope = Math.tan(grade);
    // Never below the plane of the road, also when it spins on a hill.
    eye.set(car.x - distance * fx + fz * out, y + Math.max(0.85, height - distance * slope) + tremble + this.up.step(dt), car.z - distance * fz - fx * out);
    const lead = 3.5 - 4.5 * back;
    to.set(car.x + lead * fx, y + 0.72 + lead * slope, car.z + lead * fz);
    if (solids) {
      const from = set(NEXT, this.at, 0, 1, 0);
      const free = solids.ray(from, eye, 0.3, thick);
      this.near = snap || free < this.near ? free : this.near + (free - this.near) * ease(3, dt);
      eye.lerpVectors(from, eye, this.near);
      if (solids.hills) eye.y = Math.max(eye.y, solids.groundAt(eye.x, eye.z) + 0.5);
    }
    camera.position.copy(eye);
    camera.up.set(0, 1, 0);
    camera.lookAt(to);
    camera.rotateZ(roll + this.roll.step(dt) * 0.1);
    // Upright there is room beside the car only with a wider view.
    lens(camera, this.fov + 22 * (1 - smooth((camera.aspect - 0.45) / 0.55)) + 8 * share * this.motion);
  }
}

export interface FreeScreen { width: number; height: number; /** The part that no panel covers, in pixels from the top left. Default: all of it. */ left?: number; top?: number; right?: number; bottom?: number }
/**
 * Turns the camera from where it stands towards `target`, and sets its zoom and its shift so that all `points` fill the free part of
 * the screen. For tables, machines and shop windows beside a menu. `camera.clearViewOffset()` ends it.
 */
export function fit(camera: THREE.PerspectiveCamera, points: readonly THREE.Vector3Like[], target: THREE.Vector3Like, screen: FreeScreen, fill = 0.92): void {
  if (!points.length) throw new Error('fit(): give it at least one point to show.');
  const { width, height, left = 0, top = 0, right = width, bottom = height } = screen;
  const ahead = new THREE.Vector3().copy(target).sub(camera.position).normalize();
  const side = new THREE.Vector3(-ahead.z, 0, ahead.x);
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
  side.normalize();
  const up = side.clone().cross(ahead);
  let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const p of points) {
    const d = new THREE.Vector3().copy(p).sub(camera.position);
    const deep = Math.max(0.25, d.dot(ahead));
    const [u, v] = [d.dot(side) / deep, d.dot(up) / deep];
    [u0, u1, v0, v1] = [Math.min(u0, u), Math.max(u1, u), Math.min(v0, v), Math.max(v1, v)];
  }
  // Pixels for one unit of slope. Never narrower than about 40 degrees: small things need not fill the wall.
  const focal = Math.min(((right - left) * fill) / Math.max(1e-3, u1 - u0), ((bottom - top) * fill) / Math.max(1e-3, v1 - v0), height * 1.35);
  camera.up.set(0, 1, 0);
  camera.lookAt(target.x, target.y, target.z);
  camera.fov = Math.min(112, (360 / Math.PI) * Math.atan(height / (2 * focal)));
  const real = height / (2 * Math.tan((camera.fov * Math.PI) / 360));
  camera.aspect = width / height;
  camera.setViewOffset(width, height, width / 2 + (real * (u0 + u1)) / 2 - (left + right) / 2, height / 2 - (real * (v0 + v1)) / 2 - (top + bottom) / 2, width, height);
}
