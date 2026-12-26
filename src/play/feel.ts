/** The numbers behind sticks, thumbs and springs. No page needed, so all of it is tested in Node. */
import { clamp } from './exact.ts';

/** A gamepad stick: nothing until it has really moved, then an even start. Round, so diagonals are no faster. */
export function padStick(x: number, y: number): { x: number; y: number } {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { x: 0, y: 0 };
  const size = Math.hypot(x, y);
  if (!size) return { x: 0, y: 0 };
  const pull = clamp((size - 0.16) / 0.78, 0, 1) / size;
  return { x: x * pull, y: y * pull };
}
/** Radians a second for a stick pushed this far: slow near the middle for aiming, quick at the rim for turning round. */
export const padTurn = (push: number) => 0.7 + 4.5 * push * push;
/** Radians for each pixel a thumb moves: slow for aiming, quick for a flick. */
export const thumbTurn = (dx: number, dy: number, ms: number) => 0.0046 + 0.0024 * Math.min(1, Math.hypot(dx, dy) / Math.max(4, ms) / 0.9);

/** A stick on the glass. It stands where the thumb landed; a thumb that strays far pulls it along, so turning back is always quick. */
export class ThumbStick {
  /** Pushed right and down, -1 to 1. */
  x = 0;
  y = 0;
  /** The thumb went well past the rim: run. It takes less to go on running than to start. */
  rim = false;
  /** Where the knob is drawn, in pixels from the middle. */
  knobX = 0;
  knobY = 0;
  cx = 0;
  cy = 0;
  /** From the middle to the edge, in pixels. */
  readonly edge: number;
  /** The glass it is on. Towards a side too near for a whole push, a shorter one counts as much. */
  wide = Infinity;
  tall = Infinity;
  constructor(edge = 54) { this.edge = edge; }

  land(x: number, y: number): void {
    this.cx = x;
    this.cy = y;
    this.rim = false;
    this.steer(x, y);
  }
  steer(px: number, py: number): void {
    const { edge } = this;
    let [x, y] = [px - this.cx, py - this.cy];
    let far = Math.hypot(x, y);
    const leash = edge * 1.4, dead = edge * 0.12;
    if (far > dead && far <= leash) {
      const room = Math.min(x ? ((x > 0 ? this.wide : 0) - this.cx) / x : Infinity, y ? ((y > 0 ? this.tall : 0) - this.cy) / y : Infinity) * far;
      if (room < leash) far = Math.min(leash, dead + ((far - dead) * (leash - dead)) / Math.max(1, room - dead));
    }
    if (Math.hypot(x, y) > leash) {
      this.cx += x * (1 - leash / far);
      this.cy += y * (1 - leash / far);
      [x, y] = [px - this.cx, py - this.cy];
    }
    const unit = far ? 1 / Math.hypot(x, y) : 0;
    const pull = clamp((far / edge - 0.12) / 0.6, 0, 1) * unit;
    this.x = x * pull;
    this.y = y * pull;
    this.rim = far > edge * (this.rim ? 1 : 1.2);
    const out = Math.min(far, edge) * unit;
    this.knobX = x * out;
    this.knobY = y * out;
  }
  lift(): void { this.x = this.y = this.knobX = this.knobY = 0; this.rim = false; }
}

/** Chrome now and then reports one huge move of the mouse that the hand never made. Returns a function that says which ones to drop. */
export function falseJumps(): (dx: number, dy: number, time: number) => boolean {
  let [last, at] = [0, 0];
  return (dx, dy, time) => {
    const size = Math.hypot(dx, dy);
    // After a hitch, one report holds several pictures' worth of movement. After a rest, the hand starts slowly.
    const waited = time - at > 120 ? 1 : clamp((time - at) / 16, 1, 4);
    const wrong = size > 350 * waited && size > last * 8;
    last = size;
    at = time;
    return wrong;
  };
}

/**
 * Where the round buttons for the right thumb stand: the first one big in the corner, the others on the arc a thumb makes round it.
 * `right` and `bottom` are pixels from the safe corner, `size` across.
 */
export function thumbSlots(count: number): { right: number; bottom: number; size: number }[] {
  const arc = [
    { right: 4, bottom: 0, size: 96 }, { right: 108, bottom: 0, size: 70 }, { right: 90, bottom: 80, size: 66 },
    { right: 10, bottom: 108, size: 66 }, { right: 166, bottom: 72, size: 58 }, { right: 86, bottom: 156, size: 56 }, { right: 14, bottom: 184, size: 56 },
  ];
  // More than a thumb can find: a second row further left, smaller.
  return Array.from({ length: count }, (_, i) => arc[i] ?? { right: 188 + 58 * ((i - 7) % 2), bottom: 60 * Math.floor((i - 7) / 2), size: 50 });
}

/** Steering by tilt: the angle of the device to steering, -1 to 1. Full lock at 30 degrees. */
export const tiltSteer = (degrees: number, sense = 1) => Math.abs(degrees) > 1.5 ? Math.sign(degrees) * Math.min(1, (Math.abs(degrees) - 1.5) / (30 / sense - 1.5)) : 0;
/**
 * How far a phone is turned like a steering wheel, in degrees, clockwise positive, from `deviceorientation`. `screen` is the angle of
 * the screen, so that a level phone reads 0 either way up. Undefined when it lies too flat to tell.
 */
export function tiltAngle(beta: number, gamma: number, screen: number): number | undefined {
  const D = Math.PI / 180;
  const [gx, gy] = [Math.cos(beta * D) * Math.sin(gamma * D), -Math.sin(beta * D)];
  if (!(Math.hypot(gx, gy) >= 0.4)) return undefined;
  const a = Math.atan2(gx, -gy) / D + screen;
  return ((a + 180) % 360 + 360) % 360 - 180;
}

/** The share of the way to go in this frame, the same at any number of frames a second. */
export const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

/** Follows a moving target without overshooting. Exact for a target that moves evenly between frames, so the frame rate does not show. */
export function follow(stiffness: number): (target: number, dt: number, snap?: boolean) => number {
  const w = stiffness;
  let [x, v, before, fresh] = [0, 0, 0, true];
  return (target, dt, snap = false) => {
    if (snap || fresh) {
      x = before = target;
      v = 0;
      fresh = false;
    } else if (dt > 0) {
      const rate = (target - before) / dt, decay = Math.exp(-w * dt);
      const error = x - before + (2 * rate) / w, bend = v - rate + w * error;
      x = target - (2 * rate) / w + (error + bend * dt) * decay;
      v = rate + (v - rate - w * bend * dt) * decay;
      before = target;
    }
    return x;
  };
}

/** A spring that swings a little: knocks, nods, landings. Worked out in short steps, so it goes the same way at any frame rate. */
export class Wobble {
  x = 0;
  v = 0;
  private readonly w: number;
  private readonly damping: number;
  private before = 0;
  private late: [speed: number, ago: number][] = [];
  constructor(stiffness: number, damping: number) { this.w = stiffness; this.damping = damping; }
  /** `ago`: how many seconds before the end of the coming step it happened, for a hit in the middle of a frame. Without it, at the start. */
  kick(speed: number, ago?: number): void {
    if (ago === undefined) this.v += speed;
    else this.late.push([speed, ago]);
  }
  step(dt: number, target = 0): number {
    if (!(dt > 0)) return this.x;
    const n = Math.max(1, Math.ceil(dt * 480 - 1e-9)), h = dt / n;
    for (let i = 1; i <= n + 1; i++) {
      for (const [speed, ago] of this.late) if (i === n + 1 - Math.round(Math.min(Math.max(ago, 0), dt) / h)) this.v += speed;
      if (i > n) break;
      const goal = this.before + ((target - this.before) * i) / n;
      this.v += (this.w * this.w * (goal - this.x) - 2 * this.damping * this.w * this.v) * h;
      this.x += this.v * h;
    }
    this.late.length = 0;
    this.before = target;
    return this.x;
  }
  rest(): void { this.x = this.v = this.before = this.late.length = 0; }
}
