// What stands still in the garden, built out of simple shapes with the Kit. Positions come from world.ts.
// One of each kind is made and then placed many times: `stage.still` turns the copies into one draw.
import * as THREE from 'three';
import { Kit, rng } from 'friend-slop-engine';
import { detail } from 'friend-slop-engine/look';
import { HALF, STAIRS, TERRACE, THINGS, WALL, type Kind } from './world.ts';

const STONE = 0xd8c3a0, PALE = 0xe9dcc0, PLASTER = 0xe2b583, TILE = 0xb5573a, IRON = 0x2b2d2f, WOOD = 0x8a5a38, BARK = 0x5d4632;
const PI = Math.PI;

/** A lumpy ball: leaves without a single leaf. */
function lump(seed: string, fine = 2): THREE.BufferGeometry {
  const luck = rng(seed), geo = new THREE.IcosahedronGeometry(1, fine), p = geo.attributes.position;
  const bumps = Array.from({ length: 9 }, () => new THREE.Vector3(luck.range(-1, 1), luck.range(-1, 1), luck.range(-1, 1)).normalize());
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const near = Math.max(...bumps.map((b) => b.dot(v)));
    v.multiplyScalar(0.72 + 0.28 * near ** 3);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  return geo;
}

type Maker = (kit: Kit, luck: ReturnType<typeof rng>) => void;
const MAKE: Record<Kind, Maker> = {
  cypress(kit, luck) {
    kit.tube('matte', BARK, 0.12, 0.16, 0.9, { y: 0.4 }, 8);
    for (let i = 0; i < 9; i++) {
      const t = i / 8, wide = 0.78 * Math.sin(PI * (0.22 + t * 0.74)) + 0.06;
      kit.add('matte', [0x2f4a2c, 0x38562f, 0x2a4329][i % 3], lump(`c${i}`), { x: luck.near(0, 0.1), z: luck.near(0, 0.1), y: 1.1 + t * 5.6, ry: luck.range(0, 6), sx: wide, sz: wide, sy: 0.95 });
    }
  },
  orange(kit, luck) {
    kit.tube('matte', BARK, 0.09, 0.15, 1.7, { y: 0.85 }, 8);
    const at: [number, number, number, number][] = [[0, 2.45, 0, 1.15], [0.65, 2.2, 0.25, 0.8], [-0.6, 2.25, 0.35, 0.85], [0.1, 2.15, -0.7, 0.8], [0.05, 3, 0.1, 0.8]];
    at.forEach(([x, y, z, r], i) => kit.add('matte', [0x4f7a34, 0x5a8a3a, 0x466e30][i % 3], lump(`o${i}`), { x, y, z, ry: i, sx: r, sy: r * 0.85, sz: r }));
    for (let i = 0; i < 16; i++) {
      const a = luck.range(0, PI * 2), up = luck.range(-0.5, 0.6), r = Math.sqrt(1 - up * up) * 1.22;
      kit.ball('satin', 0xf08a24, 0.095, { x: Math.sin(a) * r, y: 2.4 + up * 1.05, z: Math.cos(a) * r }, 8);
    }
  },
  lamp(kit) {
    kit.turned('metal', IRON, [[0, 0], [0.17, 0], [0.17, 0.08], [0.07, 0.2], [0.045, 0.5], [0.04, 2.5], [0.1, 2.55], [0.12, 2.62], [0, 2.62]], {}, 12);
    kit.tube('glow', 0xffb45e, 0.13, 0.09, 0.3, { y: 2.78, bright: 3 }, 8);
    kit.turned('metal', IRON, [[0.2, 2.93], [0.1, 3.05], [0.02, 3.18], [0, 3.18]], {}, 8);
  },
  bench(kit) {
    for (const x of [-0.75, 0.75]) kit.box('matte', STONE, 0.16, 0.42, 0.5, { x, y: 0.21 });
    for (const z of [-0.17, 0, 0.17]) kit.box('matte', WOOD, 1.9, 0.06, 0.14, { y: 0.45, z }, 0.02);
  },
  hedge(kit, luck) {
    // One metre long: world.ts gives the length as the size, and place() below puts so many in a row.
    kit.box('matte', 0x456b30, 1.02, 0.88, 0.82, { y: 0.46 }, 0.12);
    for (let i = 0; i < 14; i++) kit.add('matte', [0x4d7736, 0x3f652d][i % 2], lump(`h${i % 3}`, 1), { x: luck.near(0, 0.42), y: luck.range(0.15, 0.86), z: luck.pick([-0.38, 0.38]), sx: 0.2, sy: 0.17, sz: 0.13 });
  },
  pot(kit, luck) {
    kit.turned('matte', TILE, [[0, 0], [0.26, 0], [0.4, 0.42], [0.42, 0.56], [0.47, 0.58], [0.47, 0.68], [0.38, 0.68], [0.36, 0.6], [0, 0.6]], {}, 16);
    for (let i = 0; i < 5; i++) kit.add('matte', [0x5b8c3e, 0x4d7a36][i % 2], lump(`p${i}`, 1), { x: luck.near(0, 0.25), z: luck.near(0, 0.25), y: 0.85 + luck.range(0, 0.25), sx: 0.26, sy: 0.3, sz: 0.26 });
    for (let i = 0; i < 7; i++) kit.ball('matte', luck.pick([0xf4f0e6, 0xe7557a]), 0.06, { x: luck.near(0, 0.42), z: luck.near(0, 0.42), y: luck.range(0.95, 1.3) }, 6);
  },
  flowers(kit, luck) {
    for (let i = 0; i < 26; i++) {
      const x = luck.near(0, 1.1), z = luck.near(0, 0.42), h = luck.range(0.2, 0.42);
      kit.tube('matte', 0x5f8f3f, 0.008, 0.02, h, { x, z, y: h / 2 }, 4);
      kit.ball('matte', luck.pick([0xf2c14a, 0xe8607c, 0xf6efe0, 0x9a6fc9]), 0.055, { x, z, y: h, sy: 0.7 }, 6);
    }
  },
  column(kit) {
    kit.turned('matte', PALE, [[0, 0], [0.32, 0], [0.32, 0.12], [0.22, 0.2], [0.2, 2.7], [0.3, 2.82], [0.3, 2.95], [0, 2.95]], {}, 18);
  },
};

/** The ground, the walls, the fountain and the terrace: made once, where they are. */
function shell(): THREE.Group {
  const luck = rng('shell'), root = new THREE.Group(), kit = new Kit();
  const grass = new THREE.PlaneGeometry(HALF * 2, HALF * 2, 100, 100).rotateX(-PI / 2), p = grass.attributes.position, c = new THREE.Color();
  const shades = Array.from({ length: p.count }, (_, i) => {
    const x = p.getX(i), z = p.getZ(i), wave = Math.sin(x * 0.5 + Math.sin(z * 0.37) * 2) * Math.sin(z * 0.43 + x * 0.11);
    return c.setHSL(0.235 + wave * 0.018, 0.42, 0.29 + wave * 0.025 + luck.near(0, 0.03)).toArray();
  }).flat();
  grass.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3));
  const ground = new THREE.Mesh(grass, detail(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), { amount: 0.5, size: 5 }));
  ground.receiveShadow = true;
  root.add(ground);

  // Flagstones, each a little different.
  const slab = (x: number, z: number, w: number, d: number, y = 0.015) => { const s = luck.range(0.88, 1.06); kit.box('matte', c.setHex(STONE).multiplyScalar(s).getHex(), w - 0.05, 0.05, d - 0.05, { x, z, y }, 0); };
  for (let i = -24; i < 24; i++) for (const a of [-1.2, 0, 1.2]) {
    const at = i + 0.5;
    if (Math.abs(at) < 6.2) continue;
    slab(at, a, 1, 1.2);
    if (at < TERRACE.z - 1.6) slab(a, at, 1.2, 1);
  }
  for (let ring = 0; ring < 3; ring++) {
    const r = 3.6 + ring * 1.05, n = 18 + ring * 6;
    for (let i = 0; i < n; i++) kit.box('matte', c.setHex(PALE).multiplyScalar(luck.range(0.82, 0.98)).getHex(), (PI * 2 * r) / n - 0.06, 0.05, 1, { x: Math.sin((i / n) * PI * 2) * r, z: Math.cos((i / n) * PI * 2) * r, ry: (i / n) * PI * 2, y: 0.02 }, 0);
  }
  // The terrace is paved as well.
  kit.box('matte', PALE, TERRACE.half * 2, TERRACE.y, HALF - TERRACE.z, { z: (TERRACE.z + HALF) / 2, y: TERRACE.y / 2 - 0.02 }, 0);
  for (let x = -10; x <= 10; x += 2) for (let z = TERRACE.z + 0.75; z < HALF; z += 1.5) slab(x, z, 2, 1.5, TERRACE.y);
  for (const s of STAIRS) kit.box('matte', PALE, 5, s.y, TERRACE.z - s.z, { z: (s.z + TERRACE.z) / 2, y: s.y / 2 }, 0.03);

  for (let side = 0; side < 4; side++) {
    kit.from(0, 0, 0, (side * PI) / 2);
    kit.box('matte', PLASTER, HALF * 2, WALL, 1, { z: HALF, y: WALL / 2 }, 0);
    for (let x = -24.5; x <= 24.5; x += 0.7) kit.tube('matte', c.setHex(TILE).multiplyScalar(luck.range(0.8, 1.15)).getHex(), 0.2, 0.2, 1.3, { x, y: WALL + 0.02, z: HALF, rx: PI / 2 }, 8);
    for (let x = -20; x <= 20; x += 5) kit.box('matte', 0xd3a271, 0.7, WALL, 0.3, { x, y: WALL / 2, z: HALF - 0.6 }, 0.02);
    // Bougainvillea hanging over the wall.
    for (let n = 0; n < 4; n++) {
      const x = luck.range(-21, 21);
      for (let i = 0; i < 12; i++) kit.add('matte', luck.pick([0xc8386f, 0xd9487c, 0xb52f66, 0x55793a]), lump(`b${i % 4}`, 1), { x: x + luck.near(0, 1.6), y: WALL + 0.15 - luck.range(0, 1.5), z: HALF - 0.6 - luck.range(0, 0.15), sx: 0.42, sy: 0.32, sz: 0.24, ry: luck.range(0, 6) });
    }
  }
  kit.from();

  kit.turned('matte', PALE, [[2.6, 0.02], [3.05, 0.02], [3.05, 0.12], [2.9, 0.2], [2.9, 0.46], [3.08, 0.5], [3.08, 0.6], [2.62, 0.6], [2.6, 0.1]], {}, 48);
  kit.turned('matte', PALE, [[0.5, 0], [0.32, 0.4], [0.22, 1.1], [0.3, 1.45], [1.15, 1.72], [1.2, 1.82], [1.05, 1.82], [0.3, 1.66], [0.14, 1.9], [0.1, 2.2], [0, 2.22]], {}, 32);
  kit.tube('satin', 0x3d8d94, 2.62, 2.62, 0.04, { y: 0.47 }, 40);
  kit.tube('satin', 0x57a9ab, 1.08, 1.08, 0.03, { y: 1.77 }, 24);

  // Beams of the pergola, on the columns.
  for (const z of [17.5, 22.5]) kit.box('matte', WOOD, 20, 0.2, 0.22, { y: TERRACE.y + 3.05, z });
  for (let x = -9.6; x <= 9.6; x += 1.2) kit.box('matte', WOOD, 0.12, 0.16, 6.6, { x, y: TERRACE.y + 3.22, z: 20 });
  for (let i = 0; i < 150; i++) kit.add('matte', luck.pick([0x5f8c3c, 0x4d7a34, 0x9b72c4]), lump(`v${i % 4}`, 1), { x: luck.range(-9.6, 9.6), y: TERRACE.y + 3.42 - luck.range(0, 0.3), z: luck.range(17, 23), sx: 0.4, sy: 0.24, sz: 0.4, ry: luck.range(0, 6) });
  root.add(kit.build());

  // Hills beyond the wall. They are far away, so nothing of them needs a shadow.
  for (let i = 0; i < 13; i++) {
    const a = (i / 13) * PI * 2 + luck.near(0, 0.2), far = luck.range(150, 230), r = luck.range(40, 75);
    kit.ball('matte', luck.pick([0x5f7343, 0x6d7a4a, 0x55693f]), 1, { x: Math.sin(a) * far, z: Math.cos(a) * far, y: -8, sx: r * 1.7, sy: r * 0.42, sz: r }, 20);
  }
  root.add(kit.build(false));
  return root;
}

export function garden(): THREE.Group {
  const root = shell(), luck = rng('things');
  /** Three of each kind are enough: turned and sized differently, nobody sees which is which. */
  const made = Object.fromEntries((Object.keys(MAKE) as Kind[]).map((kind) => [kind, Array.from({ length: 3 }, () => { const kit = new Kit(); MAKE[kind](kit, luck); return kit.build(); })])) as Record<Kind, THREE.Group[]>;
  const place = (kind: Kind, x: number, y: number, z: number, yaw: number, size: number) => {
    // A clone shares its shapes with the others, which is what makes it cheap.
    const one = luck.pick(made[kind]).clone();
    one.position.set(x, y, z);
    one.rotation.y = yaw;
    one.scale.setScalar(size);
    root.add(one);
  };
  for (const { kind, x, y, z, yaw, size } of THINGS) {
    if (kind !== 'hedge') { place(kind, x, y, z, yaw, size); continue; }
    for (let i = 0; i < size; i++) { const off = i - (size - 1) / 2; place(kind, x + Math.cos(yaw) * off, y, z - Math.sin(yaw) * off, yaw, 1); }
  }
  // Tufts of grass, by the hundred.
  const tuft = new Kit();
  for (let i = 0; i < 7; i++) tuft.tube('matte', [0x7d9a45, 0x6a8a3c][i % 2], 0, 0.025, 0.26, { x: luck.near(0, 0.12), z: luck.near(0, 0.12), y: 0.11, rx: luck.near(0, 0.5), rz: luck.near(0, 0.5) }, 3);
  const blades = tuft.build(false);
  for (let i = 0; i < 1500; i++) {
    const x = luck.range(-24, 24), z = luck.range(-24, TERRACE.z - 0.5);
    if (Math.abs(x) < 2.1 || Math.abs(z) < 2.1 || Math.hypot(x, z) < 6.6) continue;
    const one = blades.clone();
    one.position.set(x, 0, z);
    one.rotation.y = luck.range(0, 6);
    one.scale.setScalar(luck.range(0.7, 1.5));
    root.add(one);
  }
  return root;
}
