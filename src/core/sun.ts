/** The light that casts shadows. Its shadow covers only what is near the eye, so it has to come along without its edges crawling. */
import * as THREE from 'three';

export interface SunOptions {
  color?: number;
  power?: number;
  /** Where it shines from, seen from the ground. Only the direction counts. */
  from?: [number, number, number];
  /** Metres round the camera that have shadows. */
  area?: number;
}

const UP = new THREE.Vector3(0, 1, 0);
const across = new THREE.Vector3(), rise = new THREE.Vector3(), point = new THREE.Vector3(), ahead = new THREE.Vector3(), next = new THREE.Vector3();
/** The least turn of the light that counts: a fifth of a degree. */
const TURN = Math.cos((0.2 * Math.PI) / 180);

/** Moves `centre` to the nearest place where the shadow's pixels lie on the ground as before: whole pixels, in the light's own plane. */
export function snap(centre: THREE.Vector3, sunward: THREE.Vector3, texel: number, out: THREE.Vector3): THREE.Vector3 {
  across.crossVectors(UP, sunward).normalize();
  rise.crossVectors(sunward, across);
  const u = centre.dot(across), v = centre.dot(rise);
  return out.copy(centre).addScaledVector(across, Math.round(u / texel) * texel - u).addScaledVector(rise, Math.round(v / texel) * texel - v);
}

export class Sun {
  readonly light: THREE.DirectionalLight;
  private area: number;
  /** Towards the light. May be changed at any time: a day that passes. */
  readonly from: THREE.Vector3;
  /** The same as last taken over. */
  private way = new THREE.Vector3();
  private count = 0;

  constructor({ color = 0xffffff, power = 3, from = [0.6, 1, 0.4], area = 40 }: SunOptions) {
    if (!(area > 0)) throw new Error('sun.area is how many metres round the camera have shadows: give a number above 0.');
    this.area = area;
    this.light = new THREE.DirectionalLight(color, power);
    this.light.castShadow = true;
    this.from = new THREE.Vector3(...from).normalize();
    const { shadow } = this.light;
    // Far enough back that a tower towards the sun still throws its shadow in here.
    Object.assign(shadow.camera, { left: -area, right: area, top: area, bottom: -area, near: 0.5, far: this.back * 2 });
    shadow.bias = -0.0005;
  }
  private get back(): number { return Math.max(60, this.area * 2); }

  resize(size: number): void {
    const { shadow } = this.light;
    // Coarser pixels need more room, or surfaces shade themselves in stripes.
    shadow.normalBias = (2 * 2 * this.area) / size;
    if (shadow.mapSize.x === size) return;
    shadow.mapSize.setScalar(size);
    shadow.map?.depthTexture?.dispose();
    shadow.map?.dispose();
    shadow.map = null;
    this.count = 0;
  }

  /**
   * Once a frame. `every`: in how many frames the shadow is drawn once; things move a few centimetres meanwhile, which nobody sees.
   * Returns whether this is such a frame. The light only moves then, so that the old shadow still lies where it was drawn.
   */
  update(camera: THREE.Camera, focus: THREE.Vector3 | undefined, every: number): boolean {
    const { light, way } = this;
    next.copy(this.from).normalize();
    // Straight above there is no telling which way the shadow's picture is turned.
    if (Math.hypot(next.x, next.z) < 1e-3) next.setX(1e-3).setY(next.y || 1).normalize();
    // A passing day turns the light a hair in every frame, and with it the pixels of the shadow: all edges would crawl. So in small steps.
    const turned = Number.isFinite(next.x + next.y + next.z) && !(next.dot(way) > TURN);
    if (focus) point.copy(focus);
    else {
      // Most of what one sees is ahead.
      camera.getWorldDirection(ahead);
      point.setFromMatrixPosition(camera.matrixWorld);
      point.x += ahead.x * this.area * 0.5;
      point.z += ahead.z * this.area * 0.5;
    }
    if (!Number.isFinite(point.x + point.y + point.z)) return false;
    // Somewhere else all at once: the old shadow is not there.
    const jumped = !this.count || point.distanceToSquared(light.target.position) > (this.area * 0.4) ** 2;
    if (this.count++ % Math.max(1, every) && !jumped) return false;
    if (turned) way.copy(next);
    if (!way.lengthSq()) return false;
    snap(point, way, (2 * this.area) / light.shadow.mapSize.x, light.target.position);
    light.position.copy(light.target.position).addScaledVector(way, this.back);
    light.updateMatrixWorld();
    light.target.updateMatrixWorld();
    return true;
  }

  /** Draw it again in the next frame. */
  renew(): void { this.count = 0; }
}
