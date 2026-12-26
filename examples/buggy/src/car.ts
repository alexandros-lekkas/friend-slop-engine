// The buggy: how it drives, and how it looks.
import * as THREE from 'three';
import { Kit, TICK, type Body } from 'friend-slop-engine';
import { WIDE, along, ground, nearest } from './island.ts';

export interface Car extends Body { steer: number; road: number; away: number }
const TOP = 27;

export function newCar(): Car {
  const a = along(-6), b = along(-5);
  return { id: 0, x: a.x, y: ground(a.x, a.z), z: a.z, vx: 0, vy: 0, vz: 0, yaw: Math.atan2(b.x - a.x, b.z - a.z), pitch: 0, steer: 0, road: -6, away: 0 };
}
/** One tick. `gas` and `turn` from -1 to 1; a positive turn goes left. */
export function drive(car: Car, gas: number, turn: number, brake: boolean): void {
  const sin = Math.sin(car.yaw), cos = Math.cos(car.yaw);
  let ahead = car.vx * sin + car.vz * cos, slide = car.vx * cos - car.vz * sin;
  Object.assign(car, { road: nearest(car.x, car.z, car.road).i, away: nearest(car.x, car.z, car.road).away });
  const rough = car.away > WIDE + 0.4, top = rough ? 11 : TOP;
  const push = gas > 0 ? 13 * gas * Math.max(0, 1 - ahead / top) : ahead > 0.5 ? 24 * gas : 9 * gas * Math.max(0, 1 + ahead / 7);
  ahead += (push - ahead * (rough ? 0.9 : 0.12)) * TICK;
  // With the handbrake the back lets go, and comes round.
  slide *= Math.exp(-(brake ? 1.6 : rough ? 4 : 7.5) * TICK);
  if (brake) ahead *= Math.exp(-0.55 * TICK);
  car.steer += (turn - car.steer) * (1 - Math.exp(-9 * TICK));
  const bite = ahead / (3 + Math.abs(ahead) * 0.42);
  car.yaw += car.steer * bite * (brake ? 1.45 : 1) * 0.92 * TICK;
  car.vx = ahead * sin + slide * cos;
  car.vz = ahead * cos - slide * sin;
  car.x += car.vx * TICK;
  car.z += car.vz * TICK;
  // The sea is the end of the island.
  if (ground(car.x, car.z) < 0.15) { car.vx *= 0.9; car.vz *= 0.9; const r = Math.hypot(car.x, car.z); car.x -= (car.x / r) * 0.12; car.z -= (car.z / r) * 0.12; }
  car.y = ground(car.x, car.z);
}

export class Buggy {
  readonly group = new THREE.Group();
  private body: THREE.Group;
  private wheels: THREE.Group[] = [];
  private up = new THREE.Vector3(0, 1, 0);
  private to = new THREE.Vector3();
  private turn = new THREE.Quaternion();
  private spin = 0;

  constructor(paint: number, ghost = false) {
    const k = new Kit(), dark = 0x2a2d30;
    k.box('satin', paint, 1.3, 0.34, 2.5, { y: 0.62 }, 0.14).box('satin', paint, 1.1, 0.26, 0.9, { y: 0.82, z: 0.75, rx: 0.16 }, 0.12).box('satin', paint, 1.16, 0.32, 0.6, { y: 0.86, z: -0.95 }, 0.12);
    for (const s of [-1, 1]) {
      for (const z of [-1, 1]) k.box('satin', paint, 0.5, 0.09, 0.95, { x: s * 0.86, y: 0.93, z: z * 0.95 }, 0.04);
      k.tube('metal', dark, 0.045, 0.045, 1.05, { x: s * 0.55, y: 1.3, z: 0.18, rx: -0.42 }, 8).tube('metal', dark, 0.045, 0.045, 0.9, { x: s * 0.55, y: 1.32, z: -0.62 }, 8).tube('metal', dark, 0.045, 0.045, 0.64, { x: s * 0.55, y: 1.77, z: -0.31, rx: Math.PI / 2 }, 8);
      k.ball('glow', 0xfff0c8, 0.13, { x: s * 0.4, y: 0.84, z: 1.26, sz: 0.5, bright: 1.6 }).box('glow', 0xff3a24, 0.2, 0.1, 0.05, { x: s * 0.45, y: 0.88, z: -1.27, bright: 1.6 });
      k.box('matte', 0x3a3431, 0.42, 0.14, 0.42, { x: s * 0.29, y: 0.84, z: -0.2 }, 0.05).box('matte', 0x3a3431, 0.42, 0.6, 0.12, { x: s * 0.29, y: 1.1, z: -0.45, rx: -0.15 }, 0.05);
    }
    k.tube('metal', dark, 0.045, 0.045, 1.1, { y: 1.77, rz: Math.PI / 2 }, 8).tube('metal', dark, 0.045, 0.045, 1.1, { y: 1.77, z: -0.62, rz: Math.PI / 2 }, 8);
    k.pill('satin', 0xf2e6d0, 0.2, 0.3, { x: 0.29, y: 1.12, z: -0.22 }).ball('satin', 0xf6f2e8, 0.2, { x: 0.29, y: 1.56, z: -0.2 }).ring('metal', dark, 0.15, 0.02, { x: 0.29, y: 1.16, z: 0.2, rx: -0.5 });
    this.body = k.build();
    this.group.add(this.body);
    for (const [x, z] of [[-0.85, 0.95], [0.85, 0.95], [-0.85, -0.95], [0.85, -0.95]]) {
      const wheel = new Kit().tube('matte', 0x1f2123, 0.42, 0.42, 0.36, { rz: Math.PI / 2 }, 20).tube('satin', 0xe9e2d2, 0.2, 0.2, 0.38, { rz: Math.PI / 2 }, 8);
      for (let i = 0; i < 10; i++) wheel.box('matte', 0x2b2d30, 0.38, 0.07, 0.1, { y: Math.cos(i * 0.628) * 0.42, z: Math.sin(i * 0.628) * 0.42, rx: i * 0.628 });
      const g = wheel.build();
      g.position.set(x, 0.42, z);
      g.rotation.order = 'YXZ';
      this.wheels.push(g);
      this.group.add(g);
    }
    if (ghost) this.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.castShadow = false;
      o.material = new THREE.MeshBasicMaterial({ color: 0xcfeeff, transparent: true, opacity: 0.22, depthWrite: false });
    });
  }
  pose(c: Body & { steer?: number }, dt: number): void {
    const { group, body, up, to, turn, wheels } = this, sin = Math.sin(c.yaw), cos = Math.cos(c.yaw), steer = c.steer ?? 0;
    const ahead = c.vx * sin + c.vz * cos, slide = c.vx * cos - c.vz * sin, D = 0.9;
    to.set(ground(c.x - D, c.z) - ground(c.x + D, c.z), D * 2, ground(c.x, c.z - D) - ground(c.x, c.z + D)).normalize();
    up.lerp(to, 1 - Math.exp(-12 * dt)).normalize();
    group.position.set(c.x, c.y + 0.06, c.z);
    group.quaternion.setFromAxisAngle(to.set(0, 1, 0), c.yaw).premultiply(turn.setFromUnitVectors(to, up));
    body.rotation.z += (steer * ahead * 0.0045 + slide * 0.012 - body.rotation.z) * (1 - Math.exp(-8 * dt));
    this.spin += (ahead / 0.42) * dt;
    wheels.forEach((w, i) => w.rotation.set(this.spin, i < 2 ? steer * 0.42 : 0, 0));
  }
}
