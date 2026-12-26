// The island: where the road goes, how high the ground is, and what stands on it.
import * as THREE from 'three';
import { Kit, rng } from 'friend-slop-engine';
import { detail } from 'friend-slop-engine/look';

export const WIDE = 4.6;
const POINTS = 480;
const corners = [[0, -62], [38, -58], [62, -34], [44, -8], [58, 22], [40, 52], [8, 44], [-10, 60], [-44, 54], [-60, 24], [-34, 6], [-56, -26], [-34, -56]];
const curve = new THREE.CatmullRomCurve3(corners.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, 'centripetal');
/** The middle of the road, evenly spaced. The start is at 0. */
export const ROAD = curve.getSpacedPoints(POINTS).slice(0, POINTS);
export const along = (i: number) => ROAD[((i % POINTS) + POINTS) % POINTS];
export const COUNT = POINTS;

/** Low hills, falling to a beach and under the sea. */
export function ground(x: number, z: number): number {
  const r = Math.hypot(x, z) + 5 * Math.sin(Math.atan2(x, z) * 3 + 1);
  const hills = 2.6 + 1.5 * Math.sin(x * 0.055) * Math.cos(z * 0.047 + 1) + 0.8 * Math.sin((x + z) * 0.08);
  return hills * (1 - THREE.MathUtils.smoothstep(r, 68, 92)) - 5 * THREE.MathUtils.smoothstep(r, 82, 120);
}
/** The nearest point of the road, looked for around the last one unless `near` is left out. */
export function nearest(x: number, z: number, near?: number): { i: number; away: number } {
  let best = Infinity, i = 0;
  const from = near === undefined ? 0 : near - 12, to = near === undefined ? POINTS : near + 12;
  for (let n = from; n < to; n++) { const p = along(n), d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < best) { best = d; i = n; } }
  return { i: ((i % POINTS) + POINTS) % POINTS, away: Math.sqrt(best) };
}

function land(): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(260, 260, 150, 150).rotateX(-Math.PI / 2), p = geo.attributes.position;
  const colors = new Float32Array(p.count * 3), c = new THREE.Color(), grass = new THREE.Color(0x6f9a4a), dry = new THREE.Color(0xa3a45a), sand = new THREE.Color(0xe8d3a0);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), y = ground(x, z);
    p.setY(i, y);
    c.copy(grass).lerp(dry, 0.5 + 0.5 * Math.sin(x * 0.09 + Math.sin(z * 0.07) * 2)).lerp(sand, 1 - THREE.MathUtils.smoothstep(y, 0.7, 1.5)).toArray(colors, i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, detail(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), {}));
  mesh.receiveShadow = true;
  return mesh;
}

/** A band along the road. `from` and `to` are metres to its left and right. */
function band(from: number, to: number, up: number, color: number, on = (_i: number) => true): THREE.Mesh {
  const at: number[] = [], index: number[] = [], ACROSS = 4, side = new THREE.Vector3();
  for (let i = 0; i <= POINTS; i++) {
    side.subVectors(along(i + 1), along(i - 1)).normalize();
    for (let n = 0; n <= ACROSS; n++) {
      const off = from + ((to - from) * n) / ACROSS, x = along(i).x + side.z * off, z = along(i).z - side.x * off;
      at.push(x, ground(x, z) + up, z);
      if (i < POINTS && n < ACROSS && on(i)) { const a = i * (ACROSS + 1) + n, b = a + ACROSS + 1; index.push(a, b, a + 1, a + 1, b, b + 1); }
    }
  }
  const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(at, 3)).setIndex(index);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.92, side: THREE.DoubleSide }));
  mesh.receiveShadow = true;
  return mesh;
}

function palm(seed: number): THREE.Group {
  const luck = rng(seed), kit = new Kit(), lean = luck.range(0.05, 0.16);
  for (let i = 0; i < 7; i++) kit.tube('matte', i % 2 ? 0x8d6b48 : 0x7c5c3d, 0.15 - i * 0.008, 0.19 - i * 0.008, 0.85, { x: lean * i * i * 0.16, y: 0.38 + i * 0.78, rz: -lean * i * 0.4 }, 8);
  const top = lean * 36 * 0.16;
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + luck.range(-0.2, 0.2);
    // One leaf is four boards, each hanging lower than the last. The tilt is in the shape, so `ry` can turn the whole leaf.
    let out = 0.1, up = 5.3;
    for (let n = 0; n < 4; n++) {
      const down = -0.35 + n * 0.42, L = 0.78;
      const board = new THREE.BoxGeometry(0.52 - n * 0.09, 0.05, L + 0.08).rotateX(down).translate(0, up - Math.sin(down) * L / 2, out + Math.cos(down) * L / 2);
      kit.add('matte', [0x4a8a42, 0x58984a, 0x69a852][(i + n) % 3], board, { x: top, ry: a });
      out += Math.cos(down) * L;
      up -= Math.sin(down) * L;
    }
  }
  for (let i = 0; i < 3; i++) kit.ball('satin', 0x6b4526, 0.14, { x: top + Math.sin(i * 2.1) * 0.2, y: 5.1, z: Math.cos(i * 2.1) * 0.2 }, 8);
  return kit.build();
}
function rock(seed: number): THREE.Group {
  const luck = rng(seed + 50), kit = new Kit();
  for (let i = 0; i < 3; i++) kit.add('matte', [0x9b9184, 0x877e73, 0xaba091][i], new THREE.DodecahedronGeometry(1, 0), { x: i * 0.7 - 0.6, y: 0.25, z: luck.range(-0.4, 0.4), ry: luck.range(0, 6), rx: luck.range(0, 1), sx: 1 - i * 0.22, sy: 0.7 - i * 0.12, sz: 0.9 - i * 0.2 });
  return kit.build();
}
function lighthouse(): THREE.Group {
  const kit = new Kit().tube('matte', 0x9b9184, 3.4, 4, 1.6, { y: 0.4 }, 24);
  for (let i = 0; i < 6; i++) kit.tube('matte', i % 2 ? 0xf4efe4 : 0xd9482b, 1.95 - i * 0.13, 2.08 - i * 0.13, 2.2, { y: 2.2 + i * 2.2 }, 32);
  kit.tube('satin', 0x30383b, 1.9, 1.9, 0.25, { y: 14.4 }, 32).tube('glow', 0xffe0a0, 0.85, 0.85, 1.5, { y: 15.3, bright: 2.4 }, 16).tube('satin', 0xd9482b, 0.1, 1.35, 1.1, { y: 16.6 }, 24);
  for (let i = 0; i < 8; i++) kit.tube('metal', 0x30383b, 0.04, 0.04, 1.5, { x: Math.sin(i * 0.785) * 1.05, y: 15.3, z: Math.cos(i * 0.785) * 1.05 }, 6);
  return kit.build();
}
function gate(): THREE.Group {
  const kit = new Kit();
  for (const s of [-1, 1]) kit.tube('satin', 0xf4efe4, 0.14, 0.16, 5, { x: s * (WIDE + 0.6), y: 2.5 }, 12);
  for (let i = 0; i < 14; i++) for (let n = 0; n < 2; n++) kit.box('matte', (i + n) % 2 ? 0x22282a : 0xf4efe4, 0.75, 0.5, 0.12, { x: (i - 6.5) * 0.75, y: 4.3 + n * 0.5 });
  return kit.build();
}

export function island(): THREE.Group {
  const all = new THREE.Group(), luck = rng('island');
  all.add(land(), band(-WIDE - 0.5, WIDE + 0.5, 0.06, 0xc9a873), band(-WIDE, WIDE, 0.09, 0x55585c), band(-0.09, 0.09, 0.11, 0xf0ead8, (i) => i % 8 < 4));
  for (const s of [-1, 1]) all.add(band(s * WIDE - 0.18, s * WIDE + 0.18, 0.12, 0xf4efe4));
  const put = (thing: THREE.Object3D, x: number, z: number, yaw = 0, size = 1, sink = 0) => {
    thing.position.set(x, ground(x, z) - sink, z);
    thing.rotation.y = yaw;
    thing.scale.setScalar(size);
    all.add(thing);
  };
  const palms = [0, 1, 2, 3].map(palm), rocks = [0, 1, 2].map(rock);
  for (let i = 0, tries = 0; i < 190 && tries < 4000; tries++) {
    const a = luck.range(0, Math.PI * 2), r = Math.sqrt(luck.range(0, 1)) * 86, x = Math.sin(a) * r, z = Math.cos(a) * r;
    if (nearest(x, z).away < WIDE + 2.4 || ground(x, z) < 0.5) continue;
    put((i % 4 ? palms[i % palms.length] : rocks[i % rocks.length]).clone(), x, z, luck.range(0, 6), luck.range(0.75, 1.3), 0.1);
    i++;
  }
  put(lighthouse(), 82, 62, 0, 1.25, -0.6);
  const [a, b] = [along(0), along(1)];
  put(gate(), a.x, a.z, Math.atan2(b.x - a.x, b.z - a.z));
  return all;
}
