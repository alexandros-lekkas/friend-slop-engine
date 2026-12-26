/**
 * From a pose (row.ts) to bones. Knees and elbows are worked out from where hands and feet are.
 */
import * as THREE from 'three';
import type { V } from './clay.ts';
import type { Frame } from './body.ts';
import { C, clamp, type Row } from './row.ts';
import { ARM, BONES, CHEST, ELBOW, FOOT, FORE, GRIP, GROIN, HAND, HEAD, HIPS, KNEE, POINT, POINT_TIP, SHIN, SHOULDER, SKIRT, TAIL, THIGH, THUMB, TIPS } from './bones.ts';

const { abs, max, sin, cos, sqrt, PI } = Math;

const [X, Y, Z] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const [A, B, D, E, P] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const M = new THREE.Matrix4();
const [Q, R, S] = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()];
const euler = new THREE.Euler();
const ONE_SIZE = new THREE.Vector3(1, 1, 1);
const vec = ([x, y, z]: V) => new THREE.Vector3(x, y, z);
/** Turns `y` to look along `along`, with `z` as near `side` as that allows. */
const basis = (along: THREE.Vector3, side: THREE.Vector3, out: THREE.Matrix4) => {
  Y.copy(along).normalize();
  X.crossVectors(Y, side);
  if (X.lengthSq() < 1e-8) X.set(1, 0, 0).cross(Y);
  X.normalize();
  Z.crossVectors(X, Y);
  return out.makeBasis(X, Y, Z);
};
export const turnOf = (out: THREE.Quaternion, pitch: number, yaw: number, roll: number) => out.setFromEuler(euler.set(pitch, yaw, roll, 'YXZ'));

export interface Limbs { hip: THREE.Vector3; knee: THREE.Vector3; ankle: THREE.Vector3; shoulder: THREE.Vector3; elbow: THREE.Vector3; hand: THREE.Vector3; hips: number; chest: number; upper: number; fore: number; thigh: number; shin: number }
/** Lengths a motion needs. */
export const limbsOf = (f: Frame, pivots: readonly V[]): Limbs => {
  const [hip, knee, ankle, shoulder, elbow, hand] = [f.hip, f.knee, f.ankle, f.shoulder, f.elbow, pivots[HAND]].map(vec);
  return { hip, knee, ankle, shoulder, elbow, hand, hips: pivots[HIPS][1], chest: pivots[CHEST][1], upper: shoulder.distanceTo(elbow), fore: elbow.distanceTo(hand), thigh: hip.distanceTo(knee), shin: knee.distanceTo(ankle) };
};

export class Rig {
  readonly bones: THREE.Bone[];
  readonly skeleton: THREE.Skeleton;
  readonly at: THREE.Vector3[];
  readonly turn: THREE.Quaternion[];
  readonly limbs: Limbs;
  /** How much a skirt and hair lag behind, set by whoever moves them: pitch and roll. */
  readonly skirt = [0, 0];
  readonly tail = [0, 0];
  /** 1 while knees point ahead and up whatever the legs do, as on a chair; and how much of the hips' pitch that follows, for whoever lies. */
  knees = 0;
  level = 0;
  private rest: THREE.Vector3[];
  /** Rest frames of upper arm, forearm, thigh and shin, turned back. Their joints point where they do in somebody who stands easy. */
  private back: THREE.Quaternion[][];
  private flat: THREE.Quaternion[];
  private fist: number;
  private axes: THREE.Vector3[][];

  constructor(f: Frame, pivots: readonly V[], axes: readonly [V, V, V], fist: number) {
    this.fist = fist;
    this.rest = pivots.map(vec);
    this.at = this.rest.map((v) => v.clone());
    this.turn = this.rest.map(() => new THREE.Quaternion());
    this.limbs = limbsOf(f, pivots);
    this.bones = this.rest.map(() => new THREE.Bone());
    this.skeleton = new THREE.Skeleton(this.bones, this.rest.map((p) => new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z)));
    const { rest } = this;
    const frame = (a: number, b: THREE.Vector3, side: THREE.Vector3) => new THREE.Quaternion().setFromRotationMatrix(basis(D.subVectors(b, rest[a]), side, M)).invert();
    this.back = [0, 1].map((s) => [
      frame(ARM + s, rest[FORE + s], E.set(s ? -0.7 : 0.7, -0.38, -0.72)), frame(FORE + s, rest[HAND + s], E.set(s ? -0.7 : 0.7, -0.38, -0.72)),
      frame(THIGH + s, rest[SHIN + s], E.set(s ? -0.14 : 0.14, 0, 1)), frame(SHIN + s, rest[FOOT + s], E.set(s ? -0.14 : 0.14, 0, 1)),
    ]);
    this.axes = [0, 1].map((s) => axes.map(([x, y, z]) => new THREE.Vector3(s ? -x : x, y, z)));
    this.flat = this.axes.map(([, back, ahead]) => new THREE.Quaternion().setFromRotationMatrix(basis(ahead, back, M)).invert());
  }

  private trunk(p: Row): void {
    const { at, turn } = this;
    at[HIPS].set(p[C.hx], p[C.hy], p[C.hz]);
    turnOf(turn[HIPS], p[C.hp], p[C.hw], p[C.hr]);
    this.follow(CHEST, HIPS);
    turn[CHEST].copy(turn[HIPS]).multiply(turnOf(R, p[C.cp], p[C.cw], p[C.cr]));
  }
  /** A bone's joint sits where its parent carries it. */
  private follow(bone: number, parent: number): THREE.Vector3 {
    return this.at[bone].subVectors(this.rest[bone], this.rest[parent]).applyQuaternion(this.turn[parent]).add(this.at[parent]);
  }
  /** Two bones from `from` to `to`, with the joint between them towards `pole`. Leaves `to` where the second one really ends. */
  private bend(s: number, first: number, second: number, end: number, k: number, long: number, short: number, to: THREE.Vector3, pole: THREE.Vector3): void {
    const { at, turn, back } = this;
    const from = at[first + s];
    D.subVectors(to, from);
    const far = D.length() || 1e-6;
    const d = clamp(far, abs(long - short) * 1.05 + 0.02, (long + short) * 0.9995);
    D.multiplyScalar(1 / far);
    const c = clamp((long * long + d * d - short * short) / (2 * long * d), -1, 1);
    pole.addScaledVector(D, -pole.dot(D));
    if (pole.lengthSq() < 1e-6) pole.set(0, 0, 1).addScaledVector(D, -D.z);
    pole.normalize();
    const joint = at[second + s].copy(from).addScaledVector(D, c * long).addScaledVector(pole, sqrt(max(0, 1 - c * c)) * long);
    const tip = at[end + s].copy(from).addScaledVector(D, d);
    // Both bones keep their side towards the pole, so nothing twists as the joint opens.
    turn[first + s].setFromRotationMatrix(basis(A.subVectors(joint, from), pole, M)).multiply(back[s][k]);
    turn[second + s].setFromRotationMatrix(basis(A.subVectors(tip, joint), pole, M)).multiply(back[s][k + 1]);
  }

  /** Works out every bone. */
  apply(p: Row): void {
    const { at, turn, limbs, axes, flat } = this;
    this.trunk(p);
    this.follow(HEAD, CHEST);
    turnOf(turn[HEAD], p[C.np], p[C.nw], p[C.nr]);
    // Somebody bent over who looks ahead has their chin out, or it would be in their collar.
    const bent = clamp(p[C.hp] + p[C.cp] - p[C.np], 0, 0.8);
    at[HEAD].add(A.set(0, 0.02 * bent, 0.075 * bent).applyQuaternion(turn[HEAD]));
    for (const s of [0, 1]) {
      const k = s ? -1 : 1, h = C.wrist + s * 3, f = C.ankle + s * 3;
      // Arms.
      this.follow(ARM + s, CHEST);
      const to = B.set(p[h], p[h + 1], p[h + 2]).sub(this.rest[CHEST]).applyQuaternion(turn[CHEST]).add(at[CHEST]);
      const pole = E.set(k * p[C.elbow + s], -0.38, -0.72).applyQuaternion(turn[CHEST]);
      this.bend(s, ARM, FORE, HAND, 0, limbs.upper, limbs.fore, to, pole);
      const say = clamp(p[C.say + s]);
      turn[HAND + s].copy(turn[FORE + s]);
      if (say > 0.001) {
        const [a, b] = [C.ahead + s * 3, C.back + s * 3];
        A.set(p[a], p[a + 1], p[a + 2]).applyQuaternion(turn[CHEST]);
        B.set(p[b], p[b + 1], p[b + 2]).applyQuaternion(turn[CHEST]);
        S.setFromRotationMatrix(basis(A, B, M)).multiply(flat[s]);
        turn[HAND + s].slerp(S, say);
        // Half of a turn of the wrist is done by the forearm, as in a real one, or the wrist would be wrung.
        Q.copy(turn[FORE + s]).invert().multiply(turn[HAND + s]);
        const along = axes[s][2];
        const twist = 2 * Math.atan2(Q.x * along.x + Q.y * along.y + Q.z * along.z, Q.w);
        turn[FORE + s].multiply(R.setFromAxisAngle(along, 0.5 * (twist > PI ? twist - 2 * PI : twist < -PI ? twist + 2 * PI : twist)));
      }
      // Fingers fold about the line across the palm; the thumb goes round to meet them.
      const [across, , ahead] = axes[s];
      const [curl, one, up] = [-p[C.grip + s], p[C.one + s], p[C.up + s]];
      const fold = (bone: number, parent: number, angle: number, about = across) => { this.follow(bone + s, parent + s); turn[bone + s].copy(turn[parent + s]).multiply(R.setFromAxisAngle(about, angle * k)); };
      fold(GRIP, HAND, 1.45 * curl);
      fold(TIPS, GRIP, 1.6 * curl);
      fold(POINT, HAND, 1.45 * curl * (1 - one));
      fold(POINT_TIP, POINT, 1.6 * curl * (1 - one) - 0.12 * one);
      fold(THUMB, HAND, -0.95 * curl * (1 - up) - 0.75 * up, ahead);
      // Legs.
      this.follow(THIGH + s, HIPS);
      const foot = B.set(p[f], p[f + 1], p[f + 2]);
      const yaw = p[C.turn + s];
      // A knee bends to the front of its own leg, so it never flips when the foot swings up behind.
      D.subVectors(foot, at[THIGH + s]).normalize();
      E.set(k * 0.12 + sin(yaw) * 0.6, D.z, -D.y);
      if (this.knees > 0) E.lerp(A.set(k * 0.32, 0.35, 1).applyQuaternion(turnOf(R, p[C.hp] * this.level, p[C.hw], 0)), this.knees);
      this.bend(s, THIGH, SHIN, FOOT, 2, limbs.thigh, limbs.shin, foot, E);
      turnOf(turn[FOOT + s], p[C.toe + s], yaw, 0);
      for (const [half, from, to2, on] of [[ELBOW, ARM + s, FORE + s, FORE + s], [KNEE, THIGH + s, SHIN + s, SHIN + s], [SHOULDER, CHEST, ARM + s, ARM + s], [GROIN, HIPS, THIGH + s, THIGH + s]] as const) {
        at[half + s].copy(at[on]);
        turn[half + s].slerpQuaternions(turn[from], turn[to2], 0.5);
      }
    }
    // A skirt goes half as far as the knees do, and swings after them.
    this.follow(SKIRT, HIPS);
    turn[SKIRT].copy(turn[HIPS]).multiply(turnOf(R, this.skirt[0], 0, this.skirt[1]));
    this.follow(TAIL, HEAD);
    turn[TAIL].copy(turn[HEAD]).multiply(turnOf(R, this.tail[0], 0, this.tail[1]));
    // In the person's own space: nobody has to work out thirty places in the world.
    for (let i = 0; i < BONES; i++) this.bones[i].matrixWorld.compose(at[i], turn[i], ONE_SIZE);
  }
  /** The middle of a palm, and how something upright in the fist is turned: y out of it on the side of the thumb, z ahead over the knuckles. */
  palm(s: number, at: THREE.Vector3, turned: THREE.Quaternion): void {
    const [thumb, back, ahead] = this.axes[s], q = this.turn[HAND + s];
    at.copy(ahead).multiplyScalar(0.075).addScaledVector(back, -0.034).multiplyScalar(this.fist).applyQuaternion(q).add(this.at[HAND + s]);
    turned.setFromRotationMatrix(M.makeBasis(X.crossVectors(Y.copy(thumb).applyQuaternion(q), Z.copy(ahead).applyQuaternion(q)), Y, Z));
  }
}
