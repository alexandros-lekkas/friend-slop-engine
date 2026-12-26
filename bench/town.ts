/**
 * A town built the way a first version of a game builds one: every part a mesh of its own, no thought for the graphics
 * card. The same for the same size, so measurements can be compared. `size`: blocks along one side; 6 gives the usual load.
 */
import * as THREE from 'three';

export function town(size = 6): THREE.Group {
  let seed = 20261226;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)];
  const std = (color: number, roughness = 0.85, metalness = 0, more: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...more });
  const mat = {
    grass: std(0x6f8f4e), road: std(0x4a4d52, 0.95), path: std(0xb9b2a4), bark: std(0x6b4f3a), leaf: std(0x4f7d3a), leafDark: std(0x38632f),
    wood: std(0x9a6b3f, 0.7), iron: std(0x2f3338, 0.45, 0.8), lamp: std(0xfff2cf, 0.4, 0, { emissive: 0xffdf9a, emissiveIntensity: 0.6 }), glass: std(0x86a5b8, 0.15, 0.3), frame: std(0xf2eee4, 0.6),
    door: std(0x7a3328, 0.6), stone: std(0x8d8a84), paint: std(0xb9402f, 0.35, 0.2), rubber: std(0x1d1e20, 0.9),
  };
  const walls = [0xe9dcc3, 0xd9a07a, 0xc7cdb0, 0xb9c6d2, 0xe6c9b8, 0xcf8d72].map((c) => std(c, 0.9));
  const roofs = [0x8a3f30, 0x5a4a45, 0x46525c].map((c) => std(c, 0.8));
  const all = new THREE.Group();
  all.name = 'town';
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, to: THREE.Object3D = all) => {
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    o.castShadow = o.receiveShadow = true;
    to.add(o);
    return o;
  };
  const BLOCK = 44;
  const half = (size * BLOCK) / 2;

  // Gentle hills all round, flat where the town is.
  const wide = half * 2 + 160;
  const ground = new THREE.PlaneGeometry(wide, wide, 200, 200).rotateX(-Math.PI / 2);
  const p = ground.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [x, z] = [p.getX(i), p.getZ(i)];
    const out = Math.max(0, Math.max(Math.abs(x), Math.abs(z)) - half - 6) / 60;
    p.setY(i, out * out * (5 + 3 * Math.sin(x * 0.05) + 3 * Math.cos(z * 0.06)));
  }
  ground.computeVertexNormals();
  mesh(ground, mat.grass);

  // Things that stand all over the town, many triangles each.
  const trunk = new THREE.CylinderGeometry(0.13, 0.24, 2.6, 16, 8).translate(0, 1.3, 0);
  const crowns = [0, 1, 2].map((n) => {
    const g = new THREE.IcosahedronGeometry(1.5, 11);
    const c = g.attributes.position;
    for (let i = 0; i < c.count; i++) {
      const [x, y, z] = [c.getX(i), c.getY(i), c.getZ(i)];
      const k = 1 + 0.13 * Math.sin(x * 4 + n) * Math.cos(z * 4.5 + n * 2) + 0.09 * Math.sin(y * 7 + x * 3 + n);
      c.setXYZ(i, x * k, y * k * 1.15 + 3.5, z * k);
    }
    g.computeVertexNormals();
    return g;
  });
  const post = new THREE.LatheGeometry([[0.2, 0], [0.2, 0.12], [0.12, 0.2], [0.09, 0.5], [0.06, 0.7], [0.05, 2.9], [0.09, 3], [0.09, 3.06], [0, 3.1]].map(([x, y]) => new THREE.Vector2(x, y)), 32);
  const globe = new THREE.SphereGeometry(0.2, 32, 24).translate(0, 3.28, 0);
  const crate = new THREE.BoxGeometry(0.8, 0.8, 0.8, 12, 12, 12).translate(0, 0.4, 0);
  const barrel = new THREE.CylinderGeometry(0.32, 0.32, 0.9, 40, 12).translate(0, 0.45, 0);
  const hoop = new THREE.TorusGeometry(0.33, 0.02, 8, 48).rotateX(Math.PI / 2);
  const rock = new THREE.IcosahedronGeometry(0.4, 6);
  const wheel = new THREE.TorusGeometry(0.26, 0.09, 14, 36);
  const plank = new THREE.BoxGeometry(1.6, 0.06, 0.12);

  const tree = (x: number, z: number) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rnd() * 6.28;
    g.scale.setScalar(0.75 + rnd() * 0.7);
    mesh(trunk, mat.bark, 0, 0, 0, g);
    mesh(pick(crowns), rnd() < 0.6 ? mat.leaf : mat.leafDark, 0, 0, 0, g);
    all.add(g);
  };
  const lamp = (x: number, z: number) => {
    mesh(post, mat.iron, x, 0, z);
    mesh(globe, mat.lamp, x, 0, z);
  };
  const car = (x: number, z: number, turn: number) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = turn;
    // A shape of its own each time, as when every car is built by the same function.
    mesh(new THREE.CapsuleGeometry(0.62, 2.4, 8, 24).rotateZ(Math.PI / 2).scale(1, 0.62, 1.25), mat.paint, 0, 0.62, 0, g);
    mesh(new THREE.SphereGeometry(0.75, 24, 16).scale(1.25, 0.75, 0.85), mat.glass, -0.1, 0.95, 0, g);
    for (const [wx, wz] of [[-1, -0.7], [1, -0.7], [-1, 0.7], [1, 0.7]]) mesh(wheel, mat.rubber, wx, 0.35, wz, g);
    all.add(g);
  };
  const house = (x: number, z: number, turn: number) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    // Some are the mirror image of the others.
    g.rotation.y = turn;
    if (rnd() < 0.3) g.scale.x = -1;
    const [w, d, floors] = [7 + rnd() * 4, 6 + rnd() * 3, 1 + Math.floor(rnd() * rnd() * 5)];
    const h = floors * 2.8 + 0.4;
    mesh(new THREE.BoxGeometry(w, h, d, 6, floors * 3, 5), pick(walls), 0, h / 2, 0, g);
    const roof = new THREE.CylinderGeometry(0.05, 0.75, 1, 4, 8).rotateY(Math.PI / 4);
    mesh(roof, pick(roofs), 0, h + 0.9, 0, g).scale.set(w * 1.02, 1.8, d * 1.02);
    mesh(new THREE.BoxGeometry(0.6, 1.6 + rnd(), 0.6), mat.stone, w * 0.25, h + 1.2, d * 0.1, g);
    mesh(new THREE.BoxGeometry(1.1, 2.1, 0.12), mat.door, -w * 0.2, 1.05, d / 2 + 0.03, g);
    mesh(new THREE.BoxGeometry(1.8, 0.2, 0.9), mat.stone, -w * 0.2, 0.1, d / 2 + 0.4, g);
    for (let f = 0; f < floors; f++) for (let i = 0; i < 3; i++) {
      if (!f && i === 0) continue;
      for (const side of [1, -1]) {
        const [wx, wy] = [(i - 1) * w * 0.3 + (f ? 0 : 0.2), f * 2.8 + 1.7];
        mesh(new THREE.BoxGeometry(1, 1.3, 0.1), mat.frame, wx, wy, side * (d / 2 + 0.02), g);
        mesh(new THREE.BoxGeometry(0.8, 1.1, 0.12), mat.glass, wx, wy, side * (d / 2 + 0.03), g);
      }
    }
    all.add(g);
  };

  for (let bx = 0; bx < size; bx++) for (let bz = 0; bz < size; bz++) {
    const [x, z] = [(bx + 0.5) * BLOCK - half, (bz + 0.5) * BLOCK - half];
    mesh(new THREE.BoxGeometry(BLOCK, 0.1, 7), mat.road, x, 0.02, z - BLOCK / 2);
    mesh(new THREE.BoxGeometry(7, 0.1, BLOCK), mat.road, x - BLOCK / 2, 0.03, z);
    mesh(new THREE.BoxGeometry(BLOCK - 7, 0.24, BLOCK - 7), mat.path, x, 0.02, z);
    if ((bx * 7 + bz * 3) % 9 === 4) {
      // A park.
      for (let i = 0; i < 26; i++) tree(x + (rnd() - 0.5) * 32, z + (rnd() - 0.5) * 32);
      for (let i = 0; i < 14; i++) mesh(rock, mat.stone, x + (rnd() - 0.5) * 32, 0.2, z + (rnd() - 0.5) * 32).rotation.set(rnd() * 6, rnd() * 6, 0);
    } else for (const [hx, hz, turn] of [[-10, -10, Math.PI], [2, -11, Math.PI], [12, -4, Math.PI / 2], [11, 9, 0], [-1, 11, 0], [-12, 5, -Math.PI / 2]]) house(x + hx, z + hz, turn);
    for (let i = 0; i < 4; i++) {
      const a = (i - 1.5) * 9;
      lamp(x + a, z - 17.5);
      lamp(x - 17.5, z + a);
      if (i % 2) tree(x + a + 4, z - 17);
      tree(x - 17, z + a + 4);
    }
    for (let i = 0; i < 5; i++) {
      const [cx, cz] = [x + (rnd() - 0.5) * 10, z + (rnd() - 0.5) * 6];
      mesh(crate, mat.wood, cx, 0.14, cz).rotation.y = rnd() * 6;
      const [ox, oz] = [cx + 1.2, cz + rnd()];
      mesh(barrel, mat.wood, ox, 0.14, oz);
      mesh(hoop, mat.iron, ox, 0.4, oz);
      mesh(hoop, mat.iron, ox, 0.85, oz);
    }
    for (let i = 0; i < 2; i++) {
      const g = new THREE.Group();
      g.position.set(x + (rnd() - 0.5) * 24, 0.14, z + 16.5);
      for (let k = 0; k < 6; k++) mesh(plank, mat.wood, 0, k < 3 ? 0.45 : 0.5 + (k - 2) * 0.15, k < 3 ? k * 0.15 : 0.42, g);
      for (const side of [-0.6, 0.6]) mesh(new THREE.BoxGeometry(0.08, 0.45, 0.45), mat.iron, side, 0.22, 0.18, g);
      all.add(g);
    }
    for (let i = 0; i < 3; i++) car(x + (rnd() - 0.5) * 34, z - BLOCK / 2 + (rnd() < 0.5 ? -1.8 : 1.8), rnd() < 0.5 ? 0 : Math.PI);
  }
  return all;
}
