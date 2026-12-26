// One lap round an island, against your own best run. Three files on friend-slop-engine: the island, the car, and this one.
import { Chase, Controls, ParticleShape, Particles, Stage, Tape, buttons, expose, particle, testing, type Body } from 'friend-slop-engine';
import { post, sky, water } from 'friend-slop-engine/look';
import { Gearbox, Motor, Sound } from 'friend-slop-engine/sound';
import { BASICS, CHECKS, hints, loading, pauseMenu, store, within } from 'friend-slop-engine/ui';
import { Buggy, drive, newCar } from './car.ts';
import { COUNT, along, ground, island, nearest } from './island.ts';

const bar = loading(), canvas = document.querySelector('canvas')!;
const stage = new Stage(canvas, { fov: 58, far: 900, antialias: false, sun: { area: 40 } });
sky(stage, { time: 'golden', turn: 2.4, clouds: 0.45, fog: 700 });
post(stage, { bloom: 0.35 });
water(stage, { ground, shore: 125, waves: 0.3 });
const world = island();
stage.scene.add(world);
stage.still(world);

const DUST = particle(ParticleShape.puff, 0xd9c08c, { alpha: 0.35, life: [0.4, 0.9], size: [0.2, 0.4], grow: 3, drag: 2 });
const buggy = new Buggy(0xe8532f), ghost = new Buggy(0xffffff, true), dust = new Particles(300);
stage.scene.add(buggy.group, ghost.group, dust.mesh);

const keys = buttons({ brake: { keys: ['Space'], pad: 0, touch: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="8"/><path d="M12 8v5"/></svg>' } });
const controls = new Controls(canvas, keys), camera = new Chase(stage.camera);
const sound = new Sound(), motor = new Motor(sound, { cylinders: 4, loud: 0.6, gain: 0.5 }), gears = new Gearbox();
sound.bed('sea').set(0.5);
const settings = store('buggy', { ...BASICS, best: 0 }, { ...CHECKS, best: within(0, 1e6) });
pauseMenu({ stage, controls, sound, settings, music: false });
canvas.addEventListener('click', () => void controls.lock());
const help = hints();
help.show([{ name: 'drive', key: 'W A S D', text: 'Drive' }, { name: 'brake', key: 'Space', text: 'Slide' }]);

const car = newCar(), was = { ...car }, shown = { ...car };
let clock = -1, part = 0, tape = Tape.bodies(), best: Tape<Body> | undefined, gas = 0;
const text = (id: string, now: string) => { const e = document.getElementById(id)!; if (e.textContent !== now) e.textContent = now; };
const time = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;

/** A lap counts when all four quarters were driven in order. */
function lap(): void {
  const quarter = Math.floor((((car.road % COUNT) + COUNT) % COUNT) / (COUNT / 4));
  if (quarter !== (part + 1) % 4 && !(clock < 0 && quarter === 0)) return;
  part = quarter;
  if (quarter) return;
  if (clock > 0 && (!settings.now.best || clock < settings.now.best || !best)) {
    if (!settings.now.best || clock < settings.now.best) settings.set('best', clock);
    best = tape;
  }
  if (clock > 0) sound.play('win', { bus: 'ui' });
  clock = 0;
  tape = Tape.bodies();
}

let odd = 0;
await stage.warm(bar.to);
stage.run({
  tick() {
    // The stick is read straight ahead: the car turns, not the view.
    controls.yaw = 0;
    const input = controls.read();
    Object.assign(was, car);
    gas = input.mz;
    drive(car, gas, input.mx, keys.down(input, 'brake'));
    if (gas) help.used('drive');
    if (keys.down(input, 'brake')) help.used('brake');
    if (clock >= 0) { clock += 1 / 60; if (odd++ % 3 === 0) tape.add(car); }
    lap();
  },
  frame(alpha, dt) {
    for (const k of ['x', 'y', 'z', 'vx', 'vz', 'yaw', 'steer'] as const) shown[k] = was[k] + (car[k] - was[k]) * alpha;
    buggy.pose(shown, dt);
    ghost.group.visible = !!best && clock >= 0 && clock < best.seconds;
    if (ghost.group.visible) ghost.pose(best!.at(clock), dt);
    camera.update(shown, dt);
    const speed = Math.hypot(car.vx, car.vz), slide = Math.abs(car.vx * Math.cos(car.yaw) - car.vz * Math.sin(car.yaw));
    if ((slide > 2.5 || (car.away > 5 && speed > 4)) && Math.random() < dt * 60) for (const s of [-1, 1]) {
      const c = Math.cos(car.yaw), n = Math.sin(car.yaw);
      dust.spawn(DUST, shown.x + c * s * 0.85 - n, shown.y + 0.2, shown.z - n * s * 0.85 - c, car.vx * 0.2, 0.8, car.vz * 0.2);
    }
    dust.frame(dt);
    gears.update(speed, Math.max(0, gas), dt);
    motor.set(gears.rpm, gears.pull);
    const { x, y, z } = stage.camera.position;
    sound.listen(x, y, z, car.yaw);
    text('time', time(Math.max(0, clock)));
    text('best', settings.now.best ? time(settings.now.best) : '');
  },
});

const stand = (i: number) => () => {
  const a = along(i), b = along(i + 1);
  Object.assign(car, { x: a.x, z: a.z, y: ground(a.x, a.z), yaw: Math.atan2(b.x - a.x, b.z - a.z), vx: 0, vz: 0, road: nearest(a.x, a.z).i });
  Object.assign(was, car);
};
expose({ session: null, shots: { start: stand(-8), hills: stand(150), coast: stand(330) } });
if (testing()) Object.assign(window, { car });
bar.done();
