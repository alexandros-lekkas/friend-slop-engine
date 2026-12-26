/**
 * One shape that stands in many places, like a tree or a lamp. Each version of it is drawn once, for all the places
 * near enough to need it. Shadows have a mesh of their own, which draws nothing but shadows, because those who throw
 * them are not those in view.
 */
import * as THREE from 'three';
import { MOST, Patch, type Choice } from './patch.ts';
import type { OnShadow } from './quilt.ts';
import type { Shape } from './shape.ts';

const mirror = new THREE.Matrix4().makeScale(-1, 1, 1);
const m = new THREE.Matrix4();
const room = new THREE.Box3();
/** What a mesh that only throws shadows wears in the picture, where it draws nothing: one cheap thing for all. */
const nobody = new Map<string, THREE.MeshBasicMaterial>();
function shade(from: THREE.Material): THREE.Material {
  if (from.alphaTest > 0 || from.alphaHash || ('alphaMap' in from && from.alphaMap) || ('wireframe' in from && from.wireframe) || from.clippingPlanes?.length) return from;
  const key = `${from.side}/${from.shadowSide}`;
  let made = nobody.get(key);
  if (!made) nobody.set(key, (made = new THREE.MeshBasicMaterial({ side: from.side, shadowSide: from.shadowSide })));
  return made;
}

export class Stand extends Patch {
  readonly meshes: THREE.InstancedMesh[] = [];
  readonly shadow: THREE.InstancedMesh | undefined;
  private matrices: Float32Array;
  private mirrored: boolean;
  private shapes: THREE.BufferGeometry[];
  private shadowCount = 0;

  /** All places must be mirrored, or none. */
  constructor(shape: Shape, places: readonly THREE.Matrix4[], material: THREE.Material, casts: boolean, onShadow?: OnShadow) {
    super(places.length, casts);
    this.mirrored = places[0].determinant() < 0;
    this.shapes = [shape.g];
    this.matrices = new Float32Array(places.length * 16);
    if (!shape.g.boundingBox) shape.g.computeBoundingBox();
    places.forEach((place, i) => {
      // The mesh itself is mirrored, so that three.js turns its triangles round, and the places in it are mirrored back.
      (this.mirrored ? m.multiplyMatrices(mirror, place) : place).toArray(this.matrices, i * 16);
      this.place(i, room.copy(shape.g.boundingBox!).applyMatrix4(place), shape.triangles);
    });
    this.meshes.push(this.mesh(shape.g, material));
    if (casts) {
      const s = this.shadow = this.mesh(shape.g, shade(material));
      s.castShadow = true;
      s.count = 0;
      s.onBeforeShadow = (_r, _o, _c, camera) => {
        onShadow?.(camera);
        s.count = this.shadowCount;
      };
      s.onAfterShadow = () => { s.count = 0; };
    }
    this.seen.count = places.length;
    this.fill(this.seen);
    if (this.cast) {
      this.cast.count = places.length;
      this.fill(this.cast);
    }
  }
  private mesh(g: THREE.BufferGeometry, material: THREE.Material): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(g, material, this.n);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = mesh.matrixAutoUpdate = false;
    if (this.mirrored) mesh.matrix.copy(mirror);
    mesh.matrixWorld.copy(mesh.matrix);
    return mesh;
  }
  /** Simpler versions have come. `errors` are in the shape's own units, `scales` how large each place makes it. Returns the new meshes. */
  give(lists: readonly Uint32Array[], errors: readonly number[], scales: ArrayLike<number>): THREE.InstancedMesh[] {
    const [first] = this.meshes;
    const g = first.geometry;
    const points = g.attributes.position.count;
    lists.forEach((list, k) => {
      const l = this.shapes.length;
      // Every version is a draw of its own, so it must earn that.
      if (l >= MOST || list.length / 3 > this.counts[l - 1] * 0.7) return;
      const less = new THREE.BufferGeometry();
      for (const [name, a] of Object.entries(g.attributes)) less.setAttribute(name, a);
      less.setIndex(new THREE.BufferAttribute(points > 65535 ? list : Uint16Array.from(list), 1));
      less.boundingBox = g.boundingBox;
      less.boundingSphere = g.boundingSphere;
      this.shapes.push(less);
      for (let i = 0; i < this.n; i++) {
        this.counts[i * MOST + l] = list.length / 3;
        this.errors[i * MOST + l] = errors[k] * scales[i];
      }
      const mesh = this.mesh(less, first.material as THREE.Material);
      mesh.receiveShadow = first.receiveShadow;
      mesh.layers.mask = first.layers.mask;
      mesh.renderOrder = first.renderOrder;
      mesh.count = 0;
      mesh.visible = false;
      this.meshes.push(mesh);
    });
    return this.meshes.slice(1);
  }
  protected fill(c: Choice): void {
    if (c === this.cast) {
      // One version for all shadows: the finest that any of them asks for.
      let least = MOST;
      for (let i = 0; i < this.n; i++) if (c.at[i] >= 0 && c.at[i] < least) least = c.at[i];
      const s = this.shadow!;
      if (least < MOST) for (let i = 0; i < this.n; i++) if (c.at[i] >= 0) c.at[i] = least;
      this.shadowCount = this.write(s, c, -1);
      s.visible = this.shadowCount > 0;
      s.geometry = this.shapes[least] ?? this.shapes[0];
      return;
    }
    this.meshes.forEach((mesh, l) => {
      mesh.count = this.write(mesh, c, l);
      mesh.visible = mesh.count > 0;
    });
  }
  /** Puts the chosen places into a mesh. `level` -1 takes all of them. */
  private write(mesh: THREE.InstancedMesh, c: Choice, level: number): number {
    const { instanceMatrix: list } = mesh;
    const { matrices } = this;
    const to = list.array;
    let at = 0;
    for (let i = 0; i < this.n; i++) {
      if (level < 0 ? c.at[i] < 0 : c.at[i] !== level) continue;
      for (let k = i * 16, end = k + 16; k < end; k++) to[at++] = matrices[k];
    }
    if (at) {
      list.clearUpdateRanges();
      list.addUpdateRange(0, at);
      list.needsUpdate = true;
    }
    return at / 16;
  }
  dispose(): void {
    for (const mesh of [...this.meshes, ...(this.shadow ? [this.shadow] : [])]) mesh.dispose();
    for (const g of this.shapes) g.dispose();
  }
}
