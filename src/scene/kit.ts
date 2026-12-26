/** Building things out of simple shapes. Everything one kit makes ends up in one mesh for each finish. */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** What a part is made of. A game adds its own with `finishes`. */
export type Finish = 'matte' | 'satin' | 'metal' | 'glow' | (string & {});
export interface FinishPlan {
  make(): THREE.Material;
  /** For a material with a picture (`map`, `bumpMap`) that repeats, such as wood or cloth: how many metres one repeat covers. The kit lays it over every part. */
  repeat?: number;
  /** The picture runs along the longest side of each part, as grain does in a plank, and starts elsewhere on each. */
  along?: boolean;
}
/** Each is made when it is first used. They need `vertexColors: true`: the kit paints each part's colour onto its points. */
const makers = new Map<string, FinishPlan['make']>([
  ['matte', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86 })],
  ['satin', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, envMapIntensity: 1.2 })],
  ['metal', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.43, metalness: 0.86, envMapIntensity: 1.5 })],
  ['glow', () => new THREE.MeshBasicMaterial({ vertexColors: true })],
]);
const made = new Map<string, THREE.Material>();
const laid = new Map<string, FinishPlan>();

/** Adds finishes, or replaces ones that nothing has used yet: `finishes({ glass: () => new THREE.MeshPhysicalMaterial({ vertexColors: true }) })`. With a picture on it: `oak: { make: () => material, repeat: 1.1, along: true }`. */
export function finishes(more: Record<string, FinishPlan['make'] | FinishPlan>): void {
  for (const [name, plan] of Object.entries(more)) {
    if (made.has(name)) throw new Error(`The finish "${name}" is in use already. Call finishes() before the first kit is built.`);
    if (typeof plan === 'function') {
      makers.set(name, plan);
      laid.delete(name);
      continue;
    }
    if (plan.repeat !== undefined && !(plan.repeat > 0)) throw new Error(`The finish "${name}": \`repeat\` is how many metres one repeat of the picture covers, so it is above zero.`);
    makers.set(name, plan.make);
    laid.set(name, plan);
  }
}
/** The one material behind a finish. All kits share it. */
export function finish(name: Finish): THREE.Material {
  let m = made.get(name);
  if (m) return m;
  const make = makers.get(name);
  if (!make) throw new Error(`There is no finish "${name}". Add it with finishes({ ${name}: () => material }), or use one of: ${[...makers.keys()].join(', ')}.`);
  m = make();
  m.name ||= name;
  if (!m.vertexColors) throw new Error(`The finish "${name}" needs a material with vertexColors: true, or every part would be the same colour.`);
  made.set(name, m);
  return m;
}

export interface Put { x?: number; y?: number; z?: number; rx?: number; ry?: number; rz?: number; sx?: number; sy?: number; sz?: number; /** For glow: above 1 it blooms. */ bright?: number }

const e = new THREE.Euler(), q = new THREE.Quaternion(), m = new THREE.Matrix4();
const v = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();

/** Lays a picture over a part in metres, before the part is turned. Each triangle gets it from the side it faces most, so nothing is stretched. */
function lay(g: THREE.BufferGeometry, repeat: number, along: boolean, p: Put): void {
  const scale = [p.sx ?? 1, p.sy ?? 1, p.sz ?? 1];
  g.computeBoundingBox();
  const { min, max } = g.boundingBox!;
  const side = scale.map((n, i) => (max.getComponent(i) - min.getComponent(i)) * Math.abs(n));
  const long = along ? side.indexOf(Math.max(...side)) : 0;
  // Boards next to each other must not repeat each other.
  const shift = along ? (p.x ?? 0) * 0.37 + (p.y ?? 0) * 0.71 + (p.z ?? 0) * 0.53 : 0;
  const { position, normal } = g.attributes;
  const uv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i += 3) {
    const n = [0, 1, 2].map((a) => Math.abs(normal.getComponent(i, a) + normal.getComponent(i + 1, a) + normal.getComponent(i + 2, a)));
    const out = n.indexOf(Math.max(...n));
    const a = out === long ? (long + 1) % 3 : long, b = 3 - out - a;
    for (let j = i; j < i + 3; j++) {
      uv[j * 2] = (position.getComponent(j, a) * scale[a]) / repeat + shift;
      uv[j * 2 + 1] = (position.getComponent(j, b) * scale[b]) / repeat + shift;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}
/** Fewer sides where Kit.coarse asks for it. */
const round = (n: number, least = 6): number => (Kit.coarse ? Math.min(n, Math.max(least, Math.round(n * 0.6))) : n);

export class Kit {
  /** For weak phones: round things get fewer sides, and small boxes sharp edges. Set it before anything is built. */
  static coarse = false;
  private parts = new Map<Finish, THREE.BufferGeometry[]>();
  private base = new THREE.Matrix4();

  /** Everything after this is placed from here. */
  from(x = 0, y = 0, z = 0, ry = 0): this {
    this.base.compose(v.set(x, y, z), q.setFromEuler(e.set(0, ry, 0)), s.set(1, 1, 1));
    return this;
  }
  /** Any shape. The kit takes a copy, so one shape can be put in many places. */
  add(finish: Finish, color: number, geo: THREE.BufferGeometry, p: Put = {}): this {
    let g = new THREE.BufferGeometry();
    g.setAttribute('position', geo.attributes.position.clone());
    if (geo.attributes.normal) g.setAttribute('normal', geo.attributes.normal.clone());
    // With shared points where there are some: fewer to work out, and simpler versions can be made of it later.
    g.setIndex(geo.index ? Array.from(geo.index.array) : Array.from({ length: geo.attributes.position.count }, (_, i) => i));
    if (!g.attributes.normal) g.computeVertexNormals();
    const { repeat, along = false } = laid.get(finish) ?? {};
    if (repeat) {
      // Two triangles that share a point may get the picture from two sides.
      const list = g.toNonIndexed();
      lay(list, repeat, along, p);
      list.setIndex(Array.from({ length: list.attributes.position.count }, (_, i) => i));
      g = list;
    }
    const n = g.attributes.position.count;
    m.compose(v.set(p.x ?? 0, p.y ?? 0, p.z ?? 0), q.setFromEuler(e.set(p.rx ?? 0, p.ry ?? 0, p.rz ?? 0)), s.set(p.sx ?? 1, p.sy ?? 1, p.sz ?? 1)).premultiply(this.base);
    g.applyMatrix4(m);
    if (m.determinant() < 0) {
      // Mirrored: turned round, or it would show its inside.
      const list = g.index!.array;
      for (let t = 0; t + 2 < list.length; t += 3) [list[t + 1], list[t + 2]] = [list[t + 2], list[t + 1]];
    }
    c.setHex(color).multiplyScalar(p.bright ?? 1);
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.toArray(colors, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    if (!this.parts.has(finish)) this.parts.set(finish, []);
    this.parts.get(finish)!.push(g);
    return this;
  }
  private own(finish: Finish, color: number, geo: THREE.BufferGeometry, p?: Put): this {
    this.add(finish, color, geo, p);
    geo.dispose();
    return this;
  }
  box(finish: Finish, color: number, w: number, h: number, d: number, p: Put = {}, edge = 0.03): this {
    const r = Math.min(edge, w / 2.01, h / 2.01, d / 2.01);
    return this.own(finish, color, edge && !(Kit.coarse && Math.max(w, h, d) < 0.3) ? new RoundedBoxGeometry(w, h, d, 1, r) : new THREE.BoxGeometry(w, h, d), p);
  }
  tube(finish: Finish, color: number, top: number, bottom: number, h: number, p: Put = {}, sides = 18): this {
    return this.own(finish, color, new THREE.CylinderGeometry(top, bottom, h, round(sides)), p);
  }
  ball(finish: Finish, color: number, r: number, p: Put = {}, fine = 14): this {
    return this.own(finish, color, new THREE.SphereGeometry(r, round(fine), Math.ceil(round(fine) * 0.7)), p);
  }
  pill(finish: Finish, color: number, r: number, length: number, p: Put = {}): this {
    return this.own(finish, color, new THREE.CapsuleGeometry(r, length, 3, 10), p);
  }
  ring(finish: Finish, color: number, r: number, thick: number, p: Put = {}, arc = Math.PI * 2): this {
    return this.own(finish, color, new THREE.TorusGeometry(r, thick, round(6, 4), round(r < 0.2 ? 20 : 40), arc), p);
  }
  /** A shape turned round its axis, from [radius, height] points. */
  turned(finish: Finish, color: number, points: [number, number][], p: Put = {}, sides = 32): this {
    return this.own(finish, color, new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), round(sides)), p);
  }
  /** One mesh for each finish. The kit is empty afterwards and can be used again. */
  build(shadows = true): THREE.Group {
    const group = new THREE.Group();
    for (const [name, list] of this.parts) {
      const material = finish(name);
      // Light throws no shadow, nor does it take one. Glass throws none, or it would be as dark as a wall's.
      const light = material instanceof THREE.MeshBasicMaterial;
      const mesh = new THREE.Mesh(mergeGeometries(list), material);
      mesh.castShadow = shadows && !light && !material.transparent;
      mesh.receiveShadow = !light;
      group.add(mesh);
      for (const g of list) g.dispose();
    }
    this.parts.clear();
    return group;
  }
}

/** A picture drawn in code. */
export function paint(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** A screen that is only drawn again when what it says has changed. `w` and `h` in metres, `px` and `py` in pixels. */
export class Screen {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private texture: THREE.CanvasTexture;
  private said: string | undefined;
  private px: number;
  private py: number;
  constructor(w: number, h: number, px: number, py: number, bright = 1.3) {
    this.px = px;
    this.py = py;
    this.texture = paint(px, py, () => undefined);
    const mat = new THREE.MeshBasicMaterial({ map: this.texture });
    mat.color.setScalar(bright);
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  }
  /** `key` is everything the picture depends on, as text: with the same key nothing is drawn. */
  show(key: string, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void): void {
    if (key === this.said) return;
    this.said = key;
    const g = (this.texture.image as HTMLCanvasElement).getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    draw(g, this.px, this.py);
    this.texture.needsUpdate = true;
  }
  dispose(): void {
    this.texture.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
