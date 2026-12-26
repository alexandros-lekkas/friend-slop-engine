/**
 * How a body goes on foot. The host and the player's own browser both run this, so it gives the same answer in both: no luck, no
 * clock, and everything it remembers is in the body. Every step is worked out exactly, so 30 and 120 ticks a second go the same way.
 */
import { clamp, exp, hypot } from './exact.ts';
import type { Body, Buttons, Input } from './input.ts';
import { STEP, type Solids } from './solids.ts';

export interface WalkOptions {
  /** Metres a second. */
  speed: number;
  /** Speed while the button 'sprint' is down. */
  sprint?: number;
  /** How high a full jump goes, in metres, while the button 'jump' is held. Let go early it is lower. Leave it out for no jumping. */
  jump?: number;
  /** Speed while the button 'crouch' is down. Then the body is only `low` high, and stays so until there is room overhead. */
  crouch?: number;
  /** Crouched in the middle of a running jump, it slides on when it lands. */
  slide?: boolean;
  /** It flies: 'jump' goes up, 'crouch' goes down, 'sprint' uses `fast`. Give it only while the body really flies. */
  fly?: { speed: number; fast?: number; rise?: number };
  /** The buttons of the game. Their names decide: jump, sprint, crouch. */
  buttons?: Buttons;
  /** Pull while going up, m/s². Falling is a third quicker, which feels better than what is right. */
  gravity?: number;
  radius?: number;
  height?: number;
  /** Height when crouched. */
  low?: number;
  /** The highest step walked up without a jump. */
  step?: number;
  /** How quickly it gets going, m/s². Less is ice. */
  grip?: number;
  /** Share of the grip that is left in the air. */
  air?: number;
  /** Ground steeper than this (metres up for each metre along) holds like a wall. */
  steep?: number;
}

/** Seconds a jump still works after the edge, and seconds a jump pressed too early waits. */
const [COYOTE, BUFFER] = [150, 120];
/** Milliseconds a slide lasts, the speed it needs, and how it slows down. */
const [SLIDE, SLIDES, DRAG] = [360, 1.8, 3.6];
const FASTEST = -40;

// body.feet, packed: 5 yes-or-no bits, then three times in ms.
const [GROUND, HELD, LOW, ARMED, GLIDES] = [1, 2, 4, 8, 16];
const [COYOTE_AT, BUFFER_AT, SLIDE_AT] = [5, 13, 21];

/** Does it stand on something? */
export const standing = (b: { feet?: number }): boolean => ((b.feet ?? 0) & GROUND) !== 0;
export const crouching = (b: { feet?: number }): boolean => ((b.feet ?? 0) & LOW) !== 0;
export const sliding = (b: { feet?: number }): boolean => ((b.feet ?? 0) & GLIDES) !== 0;

export function walk(body: Body, input: Input, solids: Solids, o: WalkOptions, dt = 1 / 60): void {
  const { radius = 0.35, height = 1.7, low = 0.95, step = STEP, grip = 31, air = 0.3, steep = 1.8, gravity = 23 } = o;
  const bits = o.buttons?.bit as Record<string, number> | undefined;
  if (!bits && (o.jump || o.sprint || o.crouch || o.fly)) throw new Error("walk(): jump, sprint, crouch and fly need `buttons`, made with buttons({ jump: ..., sprint: ... }).");
  const down = (name: string) => (input.buttons & (bits?.[name] ?? 0)) !== 0;

  const was = body.feet ?? 0;
  const ms = Math.round(dt * 1000);
  let grounded = (was & GROUND) !== 0;
  let coyote = Math.max(0, ((was >> COYOTE_AT) & 255) - ms);
  let buffer = Math.max(0, ((was >> BUFFER_AT) & 255) - ms);
  let slide = (was >> SLIDE_AT) & 511;
  let armed = (was & ARMED) !== 0;
  const held = down('jump');
  if (held && !(was & HELD)) buffer = BUFFER;

  body.yaw = input.yaw;
  body.pitch = input.pitch;
  const size = hypot(input.mx, input.mz);
  const wants = size > 0.02 ? Math.min(1, size) : 0;
  const dx = wants ? input.mx / size : 0, dz = wants ? input.mz / size : 0;

  if (o.fly) {
    fly(body, dx * wants, dz * wants, solids, o.fly, down, radius, height, dt);
    body.feet = (body.y <= solids.floor(body.x, body.z, body.y, radius * 0.55, step) + 1e-6 ? GROUND : 0) | (held ? HELD : 0);
    return;
  }

  const crouch = o.crouch !== undefined && down('crouch');
  const lower = crouch || ((was & LOW) !== 0 && solids.roof(body.x, body.z, body.y + low - 0.05, radius * 0.9) < body.y + height);
  const tall = lower ? low : height;

  // --- Sliding: a crouch during a running jump carries the speed into the landing ---
  const pace = hypot(body.vx, body.vz);
  if (o.slide && !grounded && crouch && pace > SLIDES) armed = true;
  if (grounded && armed) {
    armed = false;
    if (pace > SLIDES) slide = SLIDE;
  }
  if (!grounded || pace < 0.05 || body.vx * dx + body.vz * dz < 0) slide = 0;

  // --- Speed along the ground ---
  let top = (lower && grounded ? o.crouch ?? o.speed : o.sprint !== undefined && down('sprint') ? o.sprint : o.speed) * wants;
  let bite = !wants ? 1.13 : body.vx * dx + body.vz * dz < 0 ? 1.3 : 1;
  // Ready to slide, it keeps the speed it has.
  if (!grounded) bite *= armed && bite < 1.3 ? air / 20 : wants ? air : air / 2;
  if (solids.hills && grounded && body.y - solids.groundAt(body.x, body.z) < 0.05) {
    const { gx, gz, rise } = slope(solids, body.x, body.z);
    // Uphill is slower. Nearly too steep, the feet slip.
    top *= 1 - 0.32 * clamp(gx * dx + gz * dz, 0, 1.2);
    const slips = rise - steep * 0.86;
    if (slips > 0) {
      const push = (slips + 0.2) * 26 * dt;
      body.vx -= (gx / rise) * push;
      body.vz -= (gz / rise) * push;
      bite *= 0.35;
    }
  }

  // --- Jump ---
  if (buffer > 0 && o.jump && (grounded || coyote > 0) && !(lower && !crouch)) {
    body.vy = Math.sqrt(2 * gravity * o.jump);
    grounded = false;
    coyote = buffer = slide = 0;
  }

  // --- Go, in steps too short to pass through any wall ---
  let goX: number, goZ: number;
  const glides = slide > 0;
  if (glides) {
    const [keep, far] = [exp(-DRAG * dt), (1 - exp(-DRAG * dt)) / DRAG];
    [goX, goZ] = [body.vx * far, body.vz * far];
    body.vx *= keep;
    body.vz *= keep;
    slide = Math.max(0, slide - ms);
  } else {
    // Straight towards the speed wanted, at a steady rate. The way is the exact integral of that.
    const [ex, ez] = [dx * top - body.vx, dz * top - body.vz];
    const e = hypot(ex, ez), rate = grip * bite;
    const time = Math.min(dt, e / rate), share = e ? (rate * time) / e : 0;
    goX = body.vx * dt + ex * share * (dt - time / 2);
    goZ = body.vz * dt + ez * share * (dt - time / 2);
    body.vx += ex * share;
    body.vz += ez * share;
  }
  travel(body, goX, goZ, solids, radius, tall, step, steep);

  // --- Up and down ---
  const from = body.y;
  const floor = solids.floor(body.x, body.z, from, radius * 0.55, step);
  if (grounded && body.vy <= 0 && from - floor < 0.45) {
    // Follows the ground down slopes and stairs instead of hopping off them.
    body.y = floor;
    body.vy = 0;
  } else {
    if (grounded) coyote = COYOTE;
    grounded = false;
    fall(body, dt, gravity, held);
    const roof = solids.roof(body.x, body.z, from + tall - 0.15, radius * 0.6);
    if (body.y + tall > roof - 0.01) {
      // Never quite touching: a hair higher and the ceiling would count as a wall.
      body.y = Math.max(Math.min(from, body.y), roof - tall - 0.01);
      body.vy = Math.min(0, body.vy);
    }
    if (body.vy > 0) {
      // Jumping uphill, the hill still comes up to meet you.
      if (solids.hills) body.y = Math.max(body.y, solids.groundAt(body.x, body.z));
    } else if (body.y <= floor) {
      body.y = floor;
      body.vy = 0;
      grounded = true;
      coyote = 0;
    }
  }
  body.feet = (grounded ? GROUND : 0) | (held ? HELD : 0) | (lower ? LOW : 0) | (armed ? ARMED : 0) | (glides ? GLIDES : 0)
    | (coyote << COYOTE_AT) | (buffer << BUFFER_AT) | (slide << SLIDE_AT);
}

/** Free fall, exactly. The pull changes at the very moment the way turns, even in the middle of a tick. */
function fall(b: Body, dt: number, gravity: number, held: boolean): void {
  let left = dt;
  while (left > 1e-9) {
    // Let go early, a jump is cut short.
    const cut = b.vy > 2.5 && !held;
    const pull = b.vy <= 0 ? gravity * 1.3 : cut ? gravity * 1.65 : gravity;
    const edge = b.vy <= 0 ? FASTEST : cut ? 2.5 : 0;
    if (b.vy <= FASTEST) {
      b.vy = FASTEST;
      b.y += FASTEST * left;
      return;
    }
    const time = Math.min(left, (b.vy - edge) / pull);
    b.y += b.vy * time - (pull * time * time) / 2;
    b.vy = time < left ? edge : b.vy - pull * time;
    left -= time;
  }
}

function travel(b: Body, goX: number, goZ: number, solids: Solids, radius: number, tall: number, step: number, steep: number): void {
  const steps = Math.ceil(hypot(goX, goZ) / Math.min(0.2, radius * 0.5)) || 1;
  let [sx, sz] = [goX / steps, goZ / steps];
  for (let i = 0; i < steps; i++) {
    const { x, z } = b;
    b.x += sx;
    b.z += sz;
    for (let n = 0; n < 3; n++) {
      const wall = n < 2 ? solids.push(b, radius, tall, step) : solids.hills ? cliff(b, x, z, solids, steep) : undefined;
      if (!wall) continue;
      // What goes into the wall is lost, the rest slides along it.
      const into = b.vx * wall.x + b.vz * wall.z;
      if (into < 0) { b.vx -= wall.x * into; b.vz -= wall.z * into; }
      const on = sx * wall.x + sz * wall.z;
      if (on < 0) { sx -= wall.x * on; sz -= wall.z * on; }
    }
    // Wedged between two that both push: better to stay than to come out behind one of them.
    if (!solids.fits(b.x, b.y, b.z, radius * 0.6, tall, step) && solids.fits(x, b.y, z, radius * 0.6, tall, step)) {
      b.x = x;
      b.z = z;
      b.vx = b.vz = 0;
      return;
    }
  }
}

function slope(solids: Solids, x: number, z: number): { gx: number; gz: number; rise: number } {
  const gx = (solids.groundAt(x + 0.4, z) - solids.groundAt(x - 0.4, z)) / 0.8;
  const gz = (solids.groundAt(x, z + 0.4) - solids.groundAt(x, z - 0.4)) / 0.8;
  return { gx, gz, rise: hypot(gx, gz) };
}

/** Land too steep to stand on holds like a wall. */
function cliff(b: Body, fromX: number, fromZ: number, solids: Solids, steep: number): { x: number; z: number } | undefined {
  const over = solids.groundAt(b.x, b.z) - b.y;
  if (over < 0.02) return undefined;
  const { gx, gz, rise } = slope(solids, b.x, b.z);
  if (rise < steep) return undefined;
  const wall = { x: -gx / rise, z: -gz / rise };
  // Back out to where the ground is at the feet, but no further than it came.
  const by = Math.min(over / rise, hypot(b.x - fromX, b.z - fromZ));
  b.x += wall.x * by;
  b.z += wall.z * by;
  return wall;
}

/** Free flight. The approach is worked out over the whole tick, so the same key press covers the same ground at any rate. */
function fly(b: Body, dx: number, dz: number, solids: Solids, o: NonNullable<WalkOptions['fly']>, down: (name: string) => boolean, radius: number, tall: number, dt: number): void {
  const fast = down('sprint') && o.fast !== undefined;
  const speed = fast ? o.fast! : o.speed;
  const lift = (o.rise ?? o.speed * 0.8) * (Number(down('jump')) - Number(down('crouch')));
  const keep = exp(-4 * dt), ease = (1 - keep) / 4;
  const [gx, gz] = [dx * speed, dz * speed];
  const go = { x: gx * dt + (b.vx - gx) * ease, y: lift * dt + (b.vy - lift) * ease, z: gz * dt + (b.vz - gz) * ease };
  b.vx = gx + (b.vx - gx) * keep;
  b.vy = lift + (b.vy - lift) * keep;
  b.vz = gz + (b.vz - gz) * keep;
  travel(b, go.x, go.z, solids, radius, tall, 0.05, Infinity);
  const floor = solids.floor(b.x, b.z, b.y, radius * 0.55, 0.05);
  const roof = solids.roof(b.x, b.z, b.y + tall - 0.15, radius * 0.6);
  const y = Math.max(floor, Math.min(roof - tall - 0.01, b.y + go.y));
  if (y !== b.y + go.y) b.vy = 0;
  b.y = y;
}

/** Bodies ease apart instead of standing inside each other. Softly, so nobody can plug a doorway. */
export function jostle(bodies: readonly Body[], dt = 1 / 60, radius = 0.35): void {
  for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
    const [a, b] = [bodies[i], bodies[j]];
    if (Math.abs(a.y - b.y) > 1.4) continue;
    const d = hypot(b.x - a.x, b.z - a.z);
    const over = radius * 2 + 0.05 - d;
    if (over <= 0) continue;
    // Right on top of each other: any way, but the same one every time.
    const [x, z] = d > 0.01 ? [(b.x - a.x) / d, (b.z - a.z) / d] : [1, 0];
    const by = Math.min(over, 2.4 * dt) / 2;
    a.x -= x * by; a.z -= z * by;
    b.x += x * by; b.z += z * by;
  }
}
