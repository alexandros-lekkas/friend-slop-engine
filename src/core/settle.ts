/** Works out where things are only for what shows, and only when something moved: the same matrices as three.js makes, without doing all of them again for every picture. */
import * as THREE from 'three';

/** `placed`: what its matrix was made from (place, turn, size, pivot), or the matrix itself where somebody else makes it. `moves` counts its changes, `after` those of what it hangs on. */
type Kept = THREE.Object3D & { placed?: Float64Array; moves?: number; after?: number; on?: THREE.Object3D | null; pivot?: THREE.Vector3 | null };
const plain = THREE.Object3D.prototype.updateMatrixWorld;

/** One thing and all that shows on it. */
export function settle(o: Kept): void {
  // Skinned meshes, cameras and listeners have more to do.
  if (o.updateMatrixWorld !== plain) return o.updateMatrixWorld(true);
  place(o);
}

function place(o: Kept): void {
  const parent = o.parent as Kept | null;
  const k = (o.placed ??= new Float64Array(16).fill(NaN));
  if (o.matrixAutoUpdate) {
    const { position: p, quaternion: q, scale: s, pivot: v } = o;
    const vx = v ? v.x : 0, vy = v ? v.y : 0, vz = v ? v.z : 0;
    if (k[0] !== p.x || k[1] !== p.y || k[2] !== p.z || k[3] !== q.x || k[4] !== q.y || k[5] !== q.z || k[6] !== q.w || k[7] !== s.x || k[8] !== s.y || k[9] !== s.z || k[10] !== vx || k[11] !== vy || k[12] !== vz) {
      k[0] = p.x; k[1] = p.y; k[2] = p.z; k[3] = q.x; k[4] = q.y; k[5] = q.z; k[6] = q.w; k[7] = s.x; k[8] = s.y; k[9] = s.z; k[10] = vx; k[11] = vy; k[12] = vz;
      o.updateMatrix();
    }
  } else {
    // three.js drops its own note of a change as soon as anybody asks where the thing is, and what hangs on it would stay behind.
    const e = o.matrix.elements;
    for (let i = 0; i < 16; i++) if (k[i] !== e[i]) { k[i] = e[i]; o.matrixWorldNeedsUpdate = true; }
  }
  const after = parent?.moves ?? 0;
  if (o.matrixWorldNeedsUpdate || o.moves === undefined || o.after !== after || o.on !== parent) {
    if (o.matrixWorldAutoUpdate) {
      if (parent) o.matrixWorld.multiplyMatrices(parent.matrixWorld, o.matrix);
      else o.matrixWorld.copy(o.matrix);
    }
    o.matrixWorldNeedsUpdate = false;
    o.moves = (o.moves ?? 0) + 1;
    o.after = after;
    o.on = parent;
  }
  const { children } = o;
  // Whoever is hidden works itself out when it comes back.
  for (let i = 0; i < children.length; i++) if (children[i].visible) settle(children[i]);
}

/** From now on this scene is worked out that way. With `force` it does all of it, as three.js would. */
export function settling(scene: THREE.Scene): void {
  scene.updateMatrixWorld = (force?: boolean) => (force ? plain.call(scene, true) : place(scene));
}
