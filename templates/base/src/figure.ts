// One player's body, moved by a little maths instead of recorded animations. The look is a number, so it travels easily.
import * as THREE from 'three';
import { Kit, standing, type Body } from 'friend-slop-engine';

/** Coat and scarf, one pair for each look. */
export const LOOKS = [[0x2f6f8f, 0xffc45c], [0xb8443a, 0xf3e3c0], [0x4c7a45, 0xf08a5a], [0x6b4a8c, 0x8fd0c4], [0xd08a2c, 0x34506b], [0x3a3f4a, 0xe8607c], [0xe4d6bd, 0x2f6f8f], [0x8c4a2c, 0xa8c66c]];
const SKIN = 0xf0c39a, HAIR = 0x4a2f22, BOOT = 0x3a2a22;

export class Figure {
  readonly group = new THREE.Group();
  private hips = new THREE.Group();
  private legs: THREE.Group[] = [];
  private arms: THREE.Group[] = [];
  private tail: THREE.Group;
  private stride = 0;
  private pace = 0;
  private squash = 0;
  private falling = 0;
  /** A foot came down. */
  onStep?: () => void;
  onLand?: (speed: number) => void;

  constructor(look: number) {
    const [coat, scarf] = LOOKS[look % LOOKS.length], kit = new Kit();
    const part = (x: number, y: number, z = 0) => { const g = kit.build(); g.position.set(x, y, z); this.hips.add(g); return g; };
    kit.turned('matte', coat, [[0, -0.12], [0.25, -0.12], [0.27, 0], [0.2, 0.34], [0.14, 0.52], [0, 0.55]], {}, 16);
    kit.ring('matte', scarf, 0.13, 0.055, { y: 0.52, rx: Math.PI / 2 });
    kit.ball('matte', SKIN, 0.2, { y: 0.76 }, 16);
    kit.ball('matte', HAIR, 0.208, { y: 0.77, z: -0.028, sy: 0.96 }, 14);
    for (const x of [-0.075, 0.075]) kit.ball('satin', 0x1c1a1a, 0.024, { x, y: 0.75, z: 0.187 }, 8);
    kit.turned('matte', 0xe6c98c, [[0, 1.07], [0.13, 1.06], [0.2, 0.99], [0.225, 0.88], [0.37, 0.85], [0.37, 0.83], [0, 0.83]], {}, 20);
    part(0, 0);
    for (const x of [-0.11, 0.11]) { kit.pill('matte', 0x4a4038, 0.075, 0.24, { y: -0.2 }); kit.box('matte', BOOT, 0.14, 0.11, 0.25, { y: -0.43, z: 0.04 }, 0.05); this.legs.push(part(x, -0.06)); }
    for (const x of [-0.24, 0.24]) { kit.pill('matte', coat, 0.06, 0.24, { y: -0.16 }); kit.ball('matte', SKIN, 0.065, { y: -0.35 }, 10); this.arms.push(part(x, 0.42)); }
    kit.box('matte', scarf, 0.11, 0.34, 0.035, { y: -0.16 }, 0.015);
    this.tail = part(0.06, 0.52, -0.15);
    this.hips.position.y = 0.55;
    this.group.add(this.hips);
  }

  /** `dt` in seconds. Speed and direction come from the body, so it looks the same on every screen. */
  pose(b: Body, dt: number): void {
    const { group, hips, legs, arms, tail } = this;
    const speed = Math.hypot(b.vx, b.vz), up = standing(b), soft = 1 - Math.exp(-dt * 14);
    // Put somewhere else: it looks where the player looks.
    if (Math.hypot(b.x - group.position.x, b.z - group.position.z) > 3) group.rotation.y = b.yaw;
    group.position.set(b.x, b.y, b.z);
    // It turns to where it goes, not to where the camera looks.
    if (speed > 0.4) { const off = Math.atan2(b.vx, b.vz) - group.rotation.y; group.rotation.y += Math.atan2(Math.sin(off), Math.cos(off)) * soft; }
    this.pace += ((up ? Math.min(1, speed / 4.6) : 0) - this.pace) * soft;
    const before = Math.floor(this.stride / Math.PI);
    this.stride += dt * (4 + speed * 1.55) * (speed > 0.3 && up ? 1 : 0);
    if (Math.floor(this.stride / Math.PI) !== before) this.onStep?.();
    if (up && this.falling < -3) { this.squash = Math.min(0.28, -this.falling * 0.028); this.onLand?.(-this.falling); }
    this.falling = up ? 0 : b.vy;
    this.squash *= Math.exp(-dt * 11);

    const swing = Math.sin(this.stride) * this.pace * (0.55 + speed * 0.05), air = up ? 0 : 1;
    legs.forEach((leg, i) => { leg.rotation.x += ((i ? -swing : swing) + air * (i ? -0.7 : 0.35) - leg.rotation.x) * soft; });
    arms.forEach((arm, i) => { arm.rotation.x += ((i ? swing : -swing) * 0.9 - air * 1.1 - arm.rotation.x) * soft; arm.rotation.z = (i ? 1 : -1) * (0.12 + air * 0.5); });
    hips.rotation.x += (Math.min(0.22, speed * 0.026) - hips.rotation.x) * soft;
    hips.position.y = 0.55 + Math.abs(Math.cos(this.stride)) * 0.05 * this.pace + Math.sin(this.stride * 0.13) * 0.004;
    group.scale.set(1 + this.squash * 0.5, 1 - this.squash, 1 + this.squash * 0.5);
    tail.rotation.x += (0.15 + speed * 0.13 + air * 0.4 + Math.sin(this.stride * 1.7) * 0.12 * this.pace - tail.rotation.x) * soft * 0.6;
  }
}
