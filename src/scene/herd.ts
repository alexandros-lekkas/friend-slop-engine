/**
 * Many alike things that move: cars, walkers, birds. Each frame, hand over where they are; only those in view are
 * drawn, each as fine as its distance asks for. What is left out costs nothing, unlike an instance of size zero,
 * which still runs every point.
 */
import * as THREE from 'three';

export interface HerdLevel {
  /** The parts of one thing (body, glass), drawn together. All need the same room. */
  meshes: THREE.InstancedMesh[];
  /** Used up to so many metres. The last level's is where the things end. */
  until: number;
}

const both = new THREE.Matrix4();
const ball = new THREE.Sphere();

/** What a camera sees, for things that are looked at one by one: sounds, bones, walkers. Call `look` once a frame, then ask. */
export class Sight {
  readonly eye = new THREE.Vector3();
  private frustum = new THREE.Frustum();
  look(camera: THREE.Camera): this {
    camera.updateWorldMatrix(true, false);
    this.frustum.setFromProjectionMatrix(both.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth);
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    return this;
  }
  away(x: number, y: number, z: number): number { return Math.hypot(x - this.eye.x, y - this.eye.y, z - this.eye.z); }
  /** Is any of this ball in the picture, and no further away than `until`? Walls do not count. */
  sees(x: number, y: number, z: number, radius: number, until = Infinity): boolean {
    if (this.away(x, y, z) - radius > until) return false;
    ball.center.set(x, y, z);
    ball.radius = radius;
    return this.frustum.intersectsSphere(ball);
  }
}
const sight = new Sight();

export class Herd {
  /** `count`: how many it has got in this frame. The one just added is number `count - 1`, for lists of your own such as the turn of a wheel. */
  readonly levels: readonly (Readonly<HerdLevel> & { count: number })[];
  private reach = 1;
  /** Shadows are thrown by things out of view as well, up to this many metres away. 0 when nothing here casts any. */
  shadows: number;

  /** From near to far. */
  constructor(levels: HerdLevel[]) {
    if (!levels.length || levels.some((l) => !l.meshes.length)) throw new Error('Herd needs at least one level, and each level at least one InstancedMesh.');
    this.levels = levels.map((l) => ({ ...l, count: 0 }));
    let casts = false;
    for (const { meshes } of levels) for (const m of meshes) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.instanceColor?.setUsage(THREE.DynamicDrawUsage);
      // Each thing is looked at here, one by one.
      m.frustumCulled = false;
      m.count = 0;
      m.visible = false;
      casts ||= m.castShadow;
    }
    this.shadows = casts ? 30 : 0;
  }

  /** `reach` is `stage.quality.now.reach`: how far things are drawn, and how far finely. */
  begin(camera: THREE.Camera, reach = 1): void {
    this.reach = reach;
    sight.look(camera);
    for (const l of this.levels) l.count = 0;
  }
  /** Which level it got, or -1 when it is out of view, too far, or there is no room left. `color` goes to the parts that have colours (`setColorAt` before), or to all if none has. */
  add(matrix: THREE.Matrix4, x: number, y: number, z: number, radius: number, color?: THREE.Color): number {
    const { levels, reach } = this;
    const away = sight.away(x, y, z);
    if (away - radius > levels[levels.length - 1].until * reach) return -1;
    if (away - radius > this.shadows && !sight.sees(x, y, z, radius)) return -1;
    let i = 0;
    while (i < levels.length - 1 && away > levels[i].until * reach) i++;
    const l = levels[i];
    if (l.count >= l.meshes[0].instanceMatrix.count) return -1;
    const some = l.meshes.some((m) => m.instanceColor);
    for (const m of l.meshes) {
      m.setMatrixAt(l.count, matrix);
      if (color && (m.instanceColor || !some)) {
        if (!m.instanceColor) m.setColorAt(l.count, WHITE);
        m.setColorAt(l.count, color);
      }
    }
    l.count++;
    return i;
  }
  end(): void {
    for (const { meshes, count } of this.levels) for (const m of meshes) {
      m.count = count;
      m.visible = count > 0;
      if (!count) continue;
      for (const list of [m.instanceMatrix, m.instanceColor]) if (list) {
        list.clearUpdateRanges();
        list.addUpdateRange(0, count * list.itemSize);
        list.needsUpdate = true;
      }
    }
  }
}
const WHITE = new THREE.Color(1, 1, 1);
