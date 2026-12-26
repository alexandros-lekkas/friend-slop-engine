// The page behind the command `people`: everybody, every movement and every face side by side, each stopped at a moment worth seeing.
import * as THREE from 'three';
import { ACT_NAMES, CAST_NAMES, FEELING_NAMES, People } from '../dist/people/index.js';

const { sheet = 'cast', seed = 1, level = 'high', who } = Object.fromEntries(new URLSearchParams(location.search));
const names = who ? who.split(',').map((w) => (/^\d+$/.test(w) ? Number(w) : w)) : CAST_NAMES;
const GROUND = 1, LOW = 4, GLIDES = 16;
/** Seconds into it at which an emote shows what it is, where that is not the second one. */
const BEST = { punch: 0.13, hit: 0.16, throw: 0.25, push: 0.3, bow: 0.8, thumb: 0.9, sit: 1.6, nod: 0.45, no: 0.6 };
const box = (w, h, d) => () => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color: '#b98a52' }));
const stick = () => new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.02, 0.5, 10), new THREE.MeshStandardMaterial({ color: '#6b4a30' }));
const MOVES = [
  ['walk', { v: 1.6 }], ['jog', { v: 4 }], ['run', { v: 7, t: 1.56 }], ['sideways', { v: 1.6, way: Math.PI / 2, faces: 'look' }], ['crouch', { feet: GROUND | LOW }], ['slide', { v: 6, feet: GROUND | GLIDES }], ['jump', { v: 3, jump: 1.2 }], ['sit = 0.45', { sit: 0.45 }],
  ['down', { down: 0.5, t: 3 }], ['hand', { hold: [stick, 'hand'] }], ['low', { hold: [box(0.2, 0.25, 0.12), 'low'] }], ['both', { hold: [box(0.42, 0.3, 0.3), 'both'], v: 1.6 }], ['over', { hold: [box(0.55, 0.35, 0.45), 'over'] }], ['look', { look: true }],
];
const some = (i) => names[i % names.length];
const SHEETS = {
  cast: { gap: 1, rows: 2.1, cols: 7, list: () => names.flatMap((w, i) => (i % 7 ? [] : [0.35, 2.7].flatMap((yaw) => names.slice(i, i + 7).map((n) => ({ who: n, name: yaw < 1 ? String(n) : '', yaw }))))) },
  strangers: { gap: 1, rows: 2.1, cols: 10, list: () => Array.from({ length: 30 }, (_, i) => ({ who: Number(seed) + i, name: String(Number(seed) + i), yaw: 0.35 })) },
  acts: { gap: 1.5, rows: 2.2, cols: 7, list: () => ACT_NAMES.map((act, i) => ({ who: some(i), name: act, act, t: (BEST[act] ?? 1) + 0.6, yaw: 0.5 })) },
  moves: { gap: 1.5, rows: 2.4, cols: 7, list: () => MOVES.map(([name, m], i) => ({ who: some(i), name, yaw: 0.95, ...m })) },
  faces: { gap: 3, rows: 0.75, cols: 8, near: true, list: () => FEELING_NAMES.map((feel, i) => ({ who: some(Math.floor(i / 4) * 4 % 13), name: feel, feel, yaw: 0.15 })) },
};

const { gap, rows: high, cols, near, list } = SHEETS[sheet], all = list(), rows = Math.ceil(all.length / cols);
const scene = new THREE.Scene(), renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
scene.background = new THREE.Color('#9db4bf');
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
document.body.append(renderer.domElement);
document.body.style.cssText = 'margin:0;overflow:hidden;font:600 15px system-ui;color:#1d2a30';
const wide = cols * gap, tall = rows * high, camera = new THREE.OrthographicCamera(-wide / 2, wide / 2, tall / 2, -tall / 2, 0.1, 60);
camera.position.set(0, 2.2, 12);
camera.lookAt(0, 0, 0);
const sun = new THREE.DirectionalLight('#fff0d8', 2.6);
sun.position.set(3, 5, 5);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.normalBias = 0.02;
Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, far: 40 });
scene.add(sun, new THREE.HemisphereLight('#cfe4f5', '#8a7a62', 1.7));

const frames = new Set();
const people = new People({ quality: { level, phone: false, now: { few: level === 'low', reach: 1 } }, onFrame: (f) => (frames.add(f), () => frames.delete(f)) });
const cast = all.map((it, i) => {
  const person = people.add(it.who), { t = 1.5, v = 0, yaw = 0, way = 0 } = it, to = yaw + way;
  // Each stands on a shelf of its own.
  const x = near ? i * gap : ((i % cols) - (cols - 1) / 2) * gap, y = near ? 0 : tall / 2 - (Math.floor(i / cols) + 1) * high + 0.22;
  scene.add(person.group);
  if (!near) { const floor = new THREE.Mesh(new THREE.BoxGeometry(gap, 0.04, 1.6), new THREE.MeshStandardMaterial({ color: '#b9b09c' })); floor.position.set(x, y - 0.02, 0); floor.receiveShadow = true; scene.add(floor); }
  if (it.sit) { const stool = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, it.sit, 20), new THREE.MeshStandardMaterial({ color: '#7d6a55' })); stool.position.set(x - Math.sin(yaw) * 0.08, y + it.sit / 2, -Math.cos(yaw) * 0.08); scene.add(stool); }
  const tag = document.createElement('div');
  tag.textContent = it.name;
  tag.style.cssText = `position:absolute;width:${100 / cols}%;left:${((i % cols) / cols) * 100}%;top:calc(${((Math.floor(i / cols) + 1) / rows) * 100}% - 24px);text-align:center`;
  document.body.append(tag);
  Object.assign(person, { faces: it.faces ?? 'way', sit: it.sit });
  person.stand(() => y);
  if (it.look) person.look = { x: x - 2, y: y + 2, z: 2 };
  return { person, it, t, body: { x: x - Math.sin(to) * v * t, y, z: -Math.cos(to) * v * t, vx: Math.sin(to) * v, vy: 0, vz: Math.cos(to) * v, yaw, pitch: 0, feet: it.feet ?? GROUND }, y };
});

const loading = setInterval(() => { for (const f of frames) f(0); }, 10);
await people.ready();
// Only who has been drawn is made finer.
for (const { person, body } of cast) person.update(body, 0);
renderer.render(scene, camera);
if (near) for (const { person } of cast) people.saw(person);
await people.ready('fine');
clearInterval(loading);
for (const { person, it } of cast) if (it.hold) person.hold(it.hold[0](), it.hold[1]);
const longest = Math.max(...cast.map((c) => c.t)), STEP = 1 / 60;
for (let left = longest; left > 0; left -= STEP) for (const c of cast) {
  const { person, it, body, y } = c, now = c.t - left;
  if (now < 0) continue;
  if (it.act && now >= 0.6 && !c.done) c.done = person.do(it.act) ?? true;
  if (it.feel && !c.done) { c.done = true; person.feel(it.feel, 99); }
  if (it.down) person.down = now > it.down;
  if (it.jump && now > it.jump) { const s = now - it.jump; body.feet = 0; body.vy = 3.4 - 9.8 * s; body.y = y + 3.4 * s - 4.9 * s * s; }
  body.x += body.vx * STEP;
  body.z += body.vz * STEP;
  person.update(body, STEP);
}
/** All at once, or for faces each head in a window of its own. */
function draw() {
  if (!near) { renderer.render(scene, camera); return; }
  const w = innerWidth / cols, h = innerHeight / rows, close = new THREE.PerspectiveCamera(16, w / h, 0.1, 9);
  renderer.setScissorTest(true);
  cast.forEach(({ person }, i) => {
    const at = [(i % cols) * w, innerHeight - (Math.floor(i / cols) + 1) * h, w, h];
    renderer.setViewport(...at);
    renderer.setScissor(...at);
    const { x } = person.group.position, eye = person.eye;
    close.position.set(x, eye, 2.9);
    close.lookAt(x, eye - 0.04, 0);
    renderer.render(scene, close);
  });
}
// A face is worked out for the distance it was last drawn at.
for (let i = 0; i < cast.length * 3 + 6; i++) {
  for (const f of frames) f(0);
  if (i % 8 === 0 || i > cast.length * 3) draw();
  for (const { person, body } of cast) person.update(body, 1e-5);
}
draw();
globalThis.done = true;
