// What you see: the garden, the light, everybody in it, and what sparkles. It reads the session and never changes it.
// Nothing here is made while playing: people, stars and drops are built once and moved.
import * as THREE from 'three';
import { Herd, Kit, ParticleShape, Particles, Stage, ThirdPerson, particle, type Body, type Controls, type Session } from 'friend-slop-engine';
import { post, sky } from 'friend-slop-engine/look';
import { CAST, CAST_NAMES, People, type Person } from 'friend-slop-engine/people';
import { garden } from './garden.ts';
import { rules, type Act, type Event, type GardenWorld } from './rules.ts';
import { SOLIDS, SPOTS } from './world.ts';

/** Who plays whom, by number. More of them: any name in CAST, a description of your own, or a number for a stranger. */
export const CREW = CAST_NAMES.slice(0, rules.most);
export const coat = (id: number) => CAST[CREW[id % CREW.length]].top?.color ?? '#888888';

export type Game = Session<GardenWorld, Act, Event>;

const SPARK = particle(ParticleShape.glow, 0xffc45c, { bright: 2.2, life: [0.35, 0.8], size: [0.05, 0.12], grow: 0.2, gravity: 3, drag: 2, glow: 1, lit: 0 });
const DROP = particle(ParticleShape.drop, 0xcfeaf0, { alpha: 0.7, life: [0.85, 0.95], size: [0.018, 0.03], gravity: 9.8, stretch: 0.6 });
const PUFF = particle(ParticleShape.puff, 0xcdbb95, { alpha: 0.3, life: [0.4, 0.8], size: [0.08, 0.16], grow: 2.5, drag: 3 });

/** A star with some depth, standing upright. */
function starMeshes(): THREE.InstancedMesh[] {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.17 : 0.36, a = (i / 10) * Math.PI * 2; shape[i ? 'lineTo' : 'moveTo'](Math.sin(a) * r, Math.cos(a) * r); }
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.07, bevelSize: 0.03, bevelThickness: 0.05, bevelSegments: 2 }).translate(0, 0, -0.035);
  const [part] = new Kit().add('glow', 0xffb02e, geo, { bright: 1.7 }).build().children as THREE.Mesh[];
  return [new THREE.InstancedMesh(part.geometry, part.material, SPOTS.length)];
}

export class View {
  readonly stage: Stage;
  /** A foot came down, or both after a jump. */
  onStep?: (at: Body, own: boolean, landed: boolean) => void;
  private game?: Game;
  private camera: ThirdPerson;
  private people: Person[];
  private stars: Herd;
  private particles = new Particles(600);
  private at = new THREE.Matrix4();
  private time = 0;
  private wet = 0;

  constructor(canvas: HTMLCanvasElement) {
    const stage = this.stage = new Stage(canvas, { fov: 58, near: 0.1, far: 600, sun: { area: 52 } });
    sky(stage, { time: 'golden', turn: 0.9, fog: 520, clouds: 0.3 });
    post(stage, { bloom: 0.4, grade: { warmth: 0.03, saturation: 0.06, contrast: 0.04 } });
    // The garden never moves, so hundreds of things in it become a few draws.
    stage.scene.add(garden());
    stage.still(stage.scene.children.at(-1)!);
    const stars = starMeshes();
    this.stars = new Herd([{ meshes: stars, until: 200 }]);
    stage.scene.add(...stars, this.particles.mesh);
    // Everybody who may ever come is built now. Making them later would stop the picture for a moment.
    const people = new People(stage);
    this.people = CREW.map((who, id) => {
      const person = people.add(who);
      person.stand((x, z, y) => SOLIDS.floor(x, z, y));
      person.onStep = () => this.step(id, false);
      person.onLand = () => this.step(id, true);
      person.group.visible = false;
      stage.scene.add(person.group);
      return person;
    });
    this.camera = new ThirdPerson(stage.camera, { solids: SOLIDS, distance: 4.6, height: 1.45, side: 0.35 });
  }

  frame(game: Game | undefined, controls: Controls, dt: number): void {
    const { stars, at } = this;
    this.time += dt;
    this.game = game;
    this.people.forEach((person, id) => {
      const pose = game?.poses.get(id);
      person.group.visible = !!pose && !!game!.world.players.find((p) => p.id === id)?.here;
      if (pose && person.group.visible) person.update(pose, dt);
    });
    const me = game?.poses.get(game.me);
    if (me) {
      this.camera.update(me, controls, dt);
      // With its back to a wall the camera comes so near that it would look into the head.
      if (this.camera.inside) this.people[game!.me].group.visible = false;
    }
    else this.rest();

    stars.begin(this.stage.camera, this.stage.quality.now.reach);
    for (const spot of game?.world.stars ?? []) {
      const [x, y, z] = SPOTS[spot];
      at.makeRotationY(this.time * 1.8 + spot).setPosition(x, y + 1 + Math.sin(this.time * 2.2 + spot) * 0.1, z);
      stars.add(at, x, y + 1, z, 0.5);
    }
    stars.end();
    this.fountain(dt);
    this.particles.frame(dt);
  }

  private step(id: number, landed: boolean): void {
    const at = this.game?.poses.get(id);
    if (!at) return;
    this.onStep?.(at, id === this.game!.me, landed);
    if (landed || Math.hypot(at.vx, at.vz) > 6) this.particles.burst(PUFF, { x: at.x, y: at.y + 0.08, z: at.z }, landed ? 8 : 2, 0.8, 0.3);
  }

  /** Before the game: a slow walk round the fountain. */
  private rest(): void {
    const { camera } = this.stage, a = Math.PI + this.time * 0.035;
    camera.position.set(Math.sin(a) * 15, 3.6, Math.cos(a) * 15);
    camera.lookAt(0, 2.4, 0);
  }

  private fountain(dt: number): void {
    // So many a second, however many pictures there are.
    for (this.wet += dt * 90; this.wet >= 1; this.wet--) {
      const a = Math.random() * Math.PI * 2, out = 0.75 + Math.random() * 0.25;
      this.particles.spawn(DROP, 0, 2.2, 0, Math.sin(a) * out, 3 + Math.random() * 0.4, Math.cos(a) * out, { floor: 0.48 });
    }
  }

  event(e: Event): void {
    if (e.k !== 'star') { for (const person of this.people) person.do(e.won ? 'cheer' : 'sulk'); return; }
    this.people[e.id].feel('joy', 2);
    const [x, y, z] = SPOTS[e.spot];
    this.particles.burst(SPARK, { x, y: y + 1, z }, 26, 4, 1.5);
  }
}
