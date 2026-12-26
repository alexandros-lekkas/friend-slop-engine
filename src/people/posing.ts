/**
 * What a pose is written with. Everything is asked twice each frame: first for the trunk, then for the hands, which depend on
 * it. So whoever writes a movement need not think about the order.
 */
import * as THREE from 'three';
import type { Frame } from './body.ts';
import { turnOf, type Limbs } from './rig.ts';
import { C, CHANNELS, lerp, type Row } from './row.ts';

const { cos, sin } = Math;
const V = new THREE.Vector3();
const [HIP, CHEST, TMP] = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()];
export type Way = readonly [number, number, number];

export class Posing {
  readonly w: Row = new Float64Array(CHANNELS);
  /** 0: only the trunk listens. 1: only the hands. */
  phase = 0;
  readonly f: Frame;
  readonly limbs: Limbs;
  /** Lengths against the figure these movements were made for. */
  readonly size: number;
  /** From shoulder to wrist. */
  readonly arm: number;
  /** The height of the hips standing straight. */
  readonly tall: number;

  constructor(f: Frame, limbs: Limbs) {
    this.f = f;
    this.limbs = limbs;
    this.size = f.neck / 1.2;
    this.arm = limbs.upper + limbs.fore;
    this.tall = limbs.hips;
  }

  /** Standing easy: everything starts from here. */
  stand(): void {
    const { w, limbs } = this;
    w.fill(0);
    w[C.hy] = this.tall - 0.012;
    for (const s of [0, 1]) {
      const k = s ? -1 : 1;
      w[C.ankle + s * 3] = k * limbs.ankle.x;
      w[C.ankle + s * 3 + 1] = limbs.ankle.y;
      w.set([k * limbs.hand.x, limbs.hand.y, limbs.hand.z], C.wrist + s * 3);
      w[C.elbow + s] = 0.7;
      w[C.grip + s] = 0.16;
      w[C.ahead + s * 3 + 1] = -1;
      w[C.back + s * 3] = k;
    }
  }
  add(channel: number, v: number): void { if (!this.phase) this.w[channel] += v; }
  to(channel: number, v: number, k = 1): void { if (!this.phase) this.w[channel] = lerp(this.w[channel], v, k); }
  /** An ankle, from the ground. */
  foot(s: number, x: number, y: number, z: number, toe = 0, k = 1): void {
    if (this.phase) return;
    const a = C.ankle + s * 3, { w } = this;
    w[a] = lerp(w[a], x, k);
    w[a + 1] = lerp(w[a + 1], y, k);
    w[a + 2] = lerp(w[a + 2], z, k);
    w[C.toe + s] = lerp(w[C.toe + s], toe, k);
  }

  /** A wrist, as a place on a body standing straight. It follows the chest. */
  hand(s: number, x: number, y: number, z: number, k = 1): void {
    if (!this.phase || k <= 0) return;
    const h = C.wrist + s * 3, { w } = this;
    w[h] = lerp(w[h], x, k);
    w[h + 1] = lerp(w[h + 1], y, k);
    w[h + 2] = lerp(w[h + 2], z, k);
  }
  /** The same from the shoulder and in arms: out to the side, up, ahead. So the same words do for a child and a giant. */
  arms(s: number, out: number, up: number, ahead: number, k = 1): void {
    const { shoulder: { x, y, z } } = this.limbs, { arm } = this;
    this.hand(s, (s ? -1 : 1) * (x + out * arm), y + up * arm, z + ahead * arm, k);
  }
  /** A wrist at a place given from the ground, whatever the chest does. */
  reach(s: number, x: number, y: number, z: number, k = 1): void {
    if (!this.phase || k <= 0) return;
    const { w, limbs } = this, up = limbs.chest - limbs.hips;
    this.trunk();
    V.set(0, up, 0).applyQuaternion(HIP);
    V.set(x - V.x - w[C.hx], y - V.y - w[C.hy], z - V.z - w[C.hz]).applyQuaternion(CHEST);
    this.hand(s, V.x, V.y + limbs.chest, V.z, k);
  }
  private trunk(): void {
    const { w } = this;
    turnOf(HIP, w[C.hp], w[C.hw], w[C.hr]);
    CHEST.copy(HIP).multiply(turnOf(TMP, w[C.cp], w[C.cw], w[C.cr])).invert();
  }
  /** What a hand says: where its fingers and its back look, with +x away from the body for either hand. */
  say(s: number, ahead: Way, back: Way, grip = 0, k = 1): void {
    if (!this.phase || k <= 0) return;
    const { w } = this, side = s ? -1 : 1;
    // Out of an arm that hangs it turns the right way at once.
    const on = Math.max(w[C.say + s], 1e-3), share = k / (on * (1 - k) + k);
    for (const [at, v] of [[C.ahead + s * 3, ahead], [C.back + s * 3, back]] as const) for (let i = 0; i < 3; i++) w[at + i] = lerp(w[at + i], i ? v[i] : v[i] * side, share);
    w[C.say + s] = lerp(w[C.say + s], 1, k);
    this.grip(s, grip, k);
  }
  /** The same as angles from flat on a table with the fingers ahead, whatever the chest does: up is a negative `tip`, inward a positive `yaw`, thumb up a positive `roll`. */
  lay(s: number, k: number, tip = 0, yaw = 0, roll = 0): void {
    if (!this.phase || k <= 0) return;
    const side = s ? -1 : 1;
    this.trunk();
    turnOf(TMP, tip, -side * yaw, side * roll).premultiply(CHEST);
    const from = (x: number, y: number, z: number): Way => { V.set(x, y, z).applyQuaternion(TMP); return [V.x * side, V.y, V.z]; };
    this.say(s, from(0, 0, 1), from(0, 1, 0), this.w[C.grip + s], k);
  }
  /** One finger out of the fist: the first one, or the thumb. */
  finger(s: number, which: 'one' | 'up', k = 1): void {
    if (!this.phase) return;
    this.w[C[which] + s] = lerp(this.w[C[which] + s], 1, k);
    this.grip(s, 1, k);
  }
  grip(s: number, v: number, k = 1): void { if (this.phase) this.w[C.grip + s] = lerp(this.w[C.grip + s], v, k); }
  elbow(s: number, v: number, k = 1): void { if (this.phase) this.w[C.elbow + s] = lerp(this.w[C.elbow + s], v, k); }

  /** A hanging arm: how far it swings ahead, how much the elbow bends, how far it stands off the body. */
  dangle(s: number, open: number, bend: number, out: number): void {
    const { shoulder, upper, fore } = this.limbs, k = s ? -1 : 1;
    const [ex, ey, ez] = [shoulder.x + sin(out) * upper, shoulder.y - cos(out) * cos(open) * upper, shoulder.z + cos(out) * sin(open) * upper];
    const inward = out * 0.55 - bend * 0.2;
    this.hand(s, k * (ex + sin(inward) * fore), ey - cos(inward) * cos(open + bend) * fore, ez + cos(inward) * sin(open + bend) * fore);
  }
}
