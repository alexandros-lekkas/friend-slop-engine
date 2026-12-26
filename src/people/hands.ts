/**
 * Your own arms, through your own eyes: the same hands and sleeves everybody else sees on you, close to the camera and drawn in
 * front of the world, so they never stick into a wall. They come up when there is something to hold or to say, pump a little
 * when you run, and are out of the way for the rest. Places are given from the eye: out to the side, up, ahead.
 */
import * as THREE from 'three';
import type { ActName } from './acts.ts';
import { actOf } from './acts.ts';
import type { Mould } from './mould.ts';
import type { Stance } from './motion.ts';
import { Posing, type Way } from './posing.ts';
import { Rig } from './rig.ts';
import { beat, C, CHANNELS, clamp, ease, lerp, snap, Spring, step, swell, type Row } from './row.ts';

const { abs, cos, max, min, PI, sin, sqrt, tan } = Math;
/** So much smaller and nearer they look the same, and reach less far into things. */
const SMALL = 0.6;
/** A blow with the right hand: seconds, then out, up, ahead. */
const PUNCH = [[0, 0.22, -0.24, 0.27], [0.05, 0.18, -0.18, 0.3], [0.09, 0.05, -0.12, 0.52], [0.14, 0.04, -0.11, 0.5], [0.26, 0.12, -0.2, 0.36], [0.42, 0.24, -0.42, 0.28]];
const THROW = [[0, 0.2, -0.2, 0.3], [0.09, 0.3, 0.04, 0.2], [0.17, 0.24, 0.06, 0.34], [0.23, 0.08, -0.06, 0.56], [0.36, -0.08, -0.32, 0.44], [0.6, 0.1, -0.5, 0.3]];
const TOWARDS: Way = [0, 0.05, -1];

/** Draws something before the whole world, or as it was. */
export function inFront(thing: THREE.Object3D, on: boolean): void {
  if (!!thing.userData.inFront === on) return;
  thing.userData.inFront = on;
  thing.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const [before, after, culled] = (o.userData.asMade ??= [o.onBeforeRender, o.onAfterRender, o.frustumCulled]) as [typeof o.onBeforeRender, typeof o.onAfterRender, boolean];
    o.frustumCulled = !on && culled;
    o.onBeforeRender = !on ? before : (...a) => { before.apply(o, a); a[0].getContext().depthRange(0, 0.02); };
    o.onAfterRender = !on ? after : (...a) => { after.apply(o, a); a[0].getContext().depthRange(0, 1); };
  });
}

export class Hands {
  readonly group = new THREE.Group();
  readonly mesh: THREE.SkinnedMesh;
  /** Where what is held goes, in `group`. */
  readonly held = { at: new THREE.Vector3(), turn: new THREE.Quaternion() };
  private rig: Rig;
  private b: Posing;
  private pose: Row = new Float64Array(CHANNELS);
  private fresh = true;
  private eye: THREE.Vector3;
  private yaw = NaN;
  private pitch = 0;
  private pace = 0;
  private side = new Spring(11, 0.6);
  private lift = new Spring(11, 0.5);
  private drop = new Spring(12, 0.5);
  private wide = 1;
  private high = 1;

  constructor(m: Mould, shape: THREE.BufferGeometry, material: THREE.Material) {
    this.rig = new Rig(m.frame, m.pivots, m.axes, m.build.fist);
    this.b = new Posing(m.frame, this.rig.limbs);
    const { limbs, size } = this.b;
    // Behind and above the shoulders, wherever this body really has its eyes, so that arms look the same on all of them.
    this.eye = new THREE.Vector3(0, limbs.shoulder.y + 0.27 * size, -0.02);
    this.mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), material);
    this.wear(m, shape);
    this.mesh.bindMode = THREE.DetachedBindMode;
    this.mesh.bind(this.rig.skeleton, new THREE.Matrix4());
    this.mesh.frustumCulled = false;
    this.group.matrixAutoUpdate = false;
    this.group.add(this.mesh);
    inFront(this.mesh, true);
  }
  /** The same arms from a finer shape. */
  wear(m: Mould, shape: THREE.BufferGeometry): void {
    const g = this.mesh.geometry;
    g.setIndex(new THREE.BufferAttribute(m.arms, 1));
    for (const [name, list] of Object.entries(shape.attributes)) g.setAttribute(name, list);
    g.boundingSphere = shape.boundingSphere;
  }

  /** A hand from the eye. */
  private at(s: number, x: number, y: number, z: number, k = 1): void {
    const { b, eye } = this;
    b.hand(s, (s ? -1 : 1) * x * this.wide * b.size, eye.y + y * this.high * b.size, eye.z + z * b.size, k);
  }

  /** `walked`: where in the two steps of a stride, 0 to 1. `camera` is where the game has put it. */
  update(dt: number, camera: THREE.PerspectiveCamera, s: Stance, act: ActName | undefined, since: number, speed: number, walked: number, landed: number): void {
    const { b, pose, group } = this, { w } = b;
    // The same place in the picture for a wide view and a narrow one.
    const open = tan((camera.fov * PI) / 360) / camera.zoom;
    this.high = clamp(open / 0.6, 0.6, 1.5);
    this.wide = this.high * clamp(camera.aspect / 1.35, 0.5, 1.1);
    // How fast it looks round and up. Hands are late for that.
    const e = camera.matrixWorld.elements, yaw = Math.atan2(-e[8], -e[10]), pitch = Math.asin(clamp(-e[9], -1, 1));
    if (this.fresh || dt > 0.25) { this.yaw = yaw; this.pitch = pitch; }
    const turn = Math.atan2(sin(yaw - this.yaw), cos(yaw - this.yaw)) / max(dt, 0.004), nod = (pitch - this.pitch) / max(dt, 0.004);
    this.yaw = yaw;
    this.pitch = pitch;
    this.pace += ((s.air ? 0 : min(1.4, speed / 4.5)) - this.pace) * ease(9, dt);
    if (landed) this.drop.v -= min(1.6, landed * 0.17);
    const dx = this.side.step(clamp(turn * 0.02, -0.14, 0.14), dt), dy = this.lift.step(clamp(-nod * 0.02, -0.1, 0.1), dt) + this.drop.step(0, dt);

    b.phase = 1;
    b.stand();
    const run = step(1.15, 1.4, this.pace), a = walked * PI * 2;
    // Down by the sides. Running, the fists come into the picture in turns.
    for (const i of [0, 1]) {
      const swing = -cos(a) * (i ? -1 : 1);
      this.at(i, lerp(0.3, 0.27, run), lerp(-0.8, -0.29 + 0.1 * swing, run), lerp(0.12, 0.36 + 0.1 * swing, run));
      b.say(i, [-0.3, 0.45, 1], [1, 0.25, 0], 0.85, run); b.elbow(i, 0.5);
    }
    if (act && !(s.hold && (s.hold.how === 'both' || s.hold.how === 'over'))) this.act(act, since, s.hold ? 0 : 1);
    if (s.hold) this.hold(s.hold);

    const soft = this.fresh ? 1 : ease(act === 'punch' || act === 'throw' || act === 'push' ? 40 : 15, dt);
    for (let i = 0; i < CHANNELS; i++) pose[i] = i < C.wrist ? w[i] : pose[i] + (w[i] - pose[i]) * soft;
    this.fresh = false;
    this.rig.apply(pose);
    if (s.hold) this.keep(s.hold);

    // Each step moves them, over to the side of the foot that lands.
    const { size } = b, x = dx + sin(a) * 0.012 * this.pace, y = dy + (sqrt(sin(a) ** 2 + 0.05) - 0.66) * 0.022 * this.pace + 0.003 * sin(performance.now() / 700);
    const scale = SMALL / size;
    M.makeRotationY(PI).scale(V.setScalar(scale));
    group.matrix.copy(camera.matrixWorld).multiply(M).multiply(M.makeTranslation(-this.eye.x + x * size, -this.eye.y + y * size, -this.eye.z));
    group.matrixWorldNeedsUpdate = true;
    this.mesh.visible = pose[C.wrist + 1] > this.eye.y - 0.72 * size || pose[C.wrist + 4] > this.eye.y - 0.72 * size;
  }

  private act(act: ActName, t: number, lead: number): void {
    const { b } = this, { lasts } = actOf(act), on = step(0, 0.16, t) * (lasts ? 1 - step(lasts - 0.3, lasts, t) : 1);
    const say = (s: number, ahead: Way, back: Way, grip = 0.05, k = on) => b.say(s, ahead, back, grip, k);
    if (act === 'wave') { const z = sin(max(0, t - 0.2) * 7.4); this.at(lead, 0.26 + 0.06 * z, -0.12, 0.5, on); say(lead, [0.1 + 0.55 * z, 1, 0.1], TOWARDS); b.elbow(lead, 1.4, on); }
    else if (act === 'point') { const out = snap(t - 0.12) - 0.2 * swell(t, 1, 1.16, 1.26, 1.42); this.at(lead, 0.15, -0.2 + 0.03 * out, 0.34 + 0.24 * out, on); say(lead, [-0.12, 0.1, 1], [0.35, 1, 0], 1); b.finger(lead, 'one', on); }
    else if (act === 'come') { const r = 2 * PI * 3 * clamp(t / 2.3), [up, fore] = [sin(r - PI / 2), cos(r - PI / 2)]; this.at(lead, 0.26, -0.18 + 0.13 * up, 0.44 + 0.12 * fore, on); say(lead, [0.12, 0.5 + 0.5 * up, 0.4 + 0.6 * fore], [0, -fore, up], 0.1); b.elbow(lead, 1.2, on); }
    else if (act === 'hush') { this.at(lead, 0.05, -0.27, 0.36, on); say(lead, [-0.05, 1, 0.1], [0.4, 0, 1], 1); b.finger(lead, 'one', on); b.elbow(lead, 1.1, on); }
    else if (act === 'thumb') { this.at(lead, 0.2, -0.17 + 0.03 * snap(t - 0.1), 0.46, on); say(lead, [-0.55, 0.05, 1], [1, 0.05, 0.4], 1); b.finger(lead, 'up', on); }
    else if (act === 'punch' || act === 'throw') {
      const line = act === 'punch' ? PUNCH : THROW, k = 1 - step(line[line.length - 1][0] - 0.12, line[line.length - 1][0], t);
      this.at(lead, beat(line, t, 1), beat(line, t, 2), beat(line, t, 3), k);
      say(lead, act === 'punch' ? [-0.1, 0.1, 1] : [0, 0.6, 1], [0.35, 1, 0], act === 'punch' ? 1 : 0.8 - 0.75 * step(0.16, 0.22, t), k);
    } else if (act === 'push') { const k = step(0, 0.06, t) * (1 - step(0.25, 0.6, t)); for (const s of [0, 1]) { this.at(s, 0.15, -0.17, 0.54, k); say(s, [-0.15, 1, 0.2], TOWARDS, 0.05, k); } }
    else if (act === 'cheer') for (const s of [0, 1]) { this.at(s, 0.32, -0.1 + 0.05 * abs(sin((t * PI) / 0.42)), 0.46, on); say(s, [0.15, 1, 0], TOWARDS, 1); b.elbow(s, 1.1, on); }
    else if (act === 'clap') { const wide = abs(sin(t * 10.5)); for (const s of [0, 1]) { this.at(s, 0.02 + 0.11 * wide, -0.23 - (s ? 0 : 0.015), 0.42, on); say(s, [-0.15, s ? 0.8 : 0.5, 0.8], [1, 0.1, 0.1], 0.06); } }
    else if (act === 'shrug') for (const s of [0, 1]) { this.at(s, 0.3, -0.24, 0.42, on); say(s, [0.6, 0.25, 0.7], [0, -1, 0.15], 0.08); }
    else if (act === 'shiver') for (const s of [0, 1]) { this.at(s, 0.055, -0.25 + 0.018 * sin(t * 15) * (s ? 1 : -1), 0.38, on); say(s, [-0.3, 0.9, 0.5], [1, 0, 0.1], 0.5); }
    else if (act === 'dance') { const n = floor2(t / 0.52); this.at(lead, n ? 0.3 : 0, n ? -0.08 : -0.3, 0.46, on); say(lead, n ? [0.4, 1, 0.2] : [-0.7, -0.5, 0.6], TOWARDS, 1); b.finger(lead, 'one', on); }
  }

  private load(h: NonNullable<Stance['hold']>): [number, number, number] {
    const { b, eye } = this, over = h.how === 'over';
    return [0, eye.y + (over ? 0.28 * this.high * b.size + h.tall / 2 : -0.19 * this.high * b.size - h.tall * 0.3), eye.z + max(0.52 * b.size, 0.34 * b.size + h.deep / 2)];
  }
  private hold(h: NonNullable<Stance['hold']>): void {
    const { b } = this;
    if (h.how === 'hand') { this.at(1, 0.24, -0.25, 0.46); b.say(1, [-0.16, 0.12, 1], [1, 0.1, 0.16], 0.62); b.elbow(1, 0.5); return; }
    if (h.how === 'low') { this.at(1, 0.27, -0.16, 0.44); b.say(1, [-0.3, 0.1, 1], [0.2, 1, 0], 0.9); b.elbow(1, 0.9); return; }
    const [, y, z] = this.load(h), wide = min(h.wide / 2, 0.33 * b.size);
    for (const s of [0, 1]) {
      if (h.how === 'over') { b.hand(s, (s ? -1 : 1) * min(wide, 0.22 * b.size), y - h.tall / 2 - 0.02, z - 0.05); b.say(s, [0.25, 0.3, 1], [0, -1, 0.1], 0.12); }
      else { b.hand(s, (s ? -1 : 1) * (wide + 0.022 * b.size), y - min(0.03, h.tall * 0.1), z - 0.06 * b.size); b.say(s, [-0.15, 0.15, 1], [1, 0, 0], 0.12); }
      b.elbow(s, 1.1);
    }
  }
  private keep(h: NonNullable<Stance['hold']>): void {
    const { held, rig } = this;
    if (h.how === 'both' || h.how === 'over') { held.at.set(...this.load(h)); held.turn.identity(); return; }
    rig.palm(1, held.at, held.turn);
    if (h.how === 'low') { held.turn.identity(); held.at.y -= h.tall / 2; }
  }

  dispose(): void { this.mesh.geometry.dispose(); this.rig.skeleton.dispose(); this.group.removeFromParent(); }
}
const V = new THREE.Vector3(), M = new THREE.Matrix4();
const floor2 = (v: number) => (Math.floor(v) % 2 ? 0 : 1);
