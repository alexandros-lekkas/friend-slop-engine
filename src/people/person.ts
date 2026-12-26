/** One person in the scene: a body in one draw and a face in another, moved from what the game says about them. */
import * as THREE from 'three';
import { crouching, sliding, standing } from '../play/walk.ts';
import { actOf, PLAIN, type ActName } from './acts.ts';
import { HEAD } from './bones.ts';
import { Face } from './face.ts';
import { babble, Feeling, type FeelingName } from './feelings.ts';
import { Hands, inFront } from './hands.ts';
import type { Looks } from './looks.ts';
import { Motion, type Hold, type Moves, type Stance } from './motion.ts';
import type { People, Shape } from './people.ts';
import type { Ground } from './steps.ts';

const { hypot, max, min } = Math;
const BOX = new THREE.Box3(), SIZE = new THREE.Vector3(), MIDDLE = new THREE.Vector3(), M = new THREE.Matrix4(), ONE = new THREE.Vector3(1, 1, 1);
/** Metres a second at which running shows on nobody's face any more after so many of them. */
const RUNS = 5.2;

export class Person {
  /** Add this to the scene. It goes where the body goes. */
  readonly group = new THREE.Group();
  looks: Looks;
  /** A height to sit at, in metres above the feet, or `undefined` to stand. */
  sit: number | undefined;
  /** Lies on the ground. False again, and they get up. */
  down = false;
  /** Somewhere in the world to look at, else they look where the body looks. */
  look: { x: number; y: number; z: number } | undefined;
  /** How loud they speak, 0 to 1, as Voice has it: the mouth and the hands go with it. `true` when that is all that is known. */
  talks: number | boolean = 0;
  /** `way`: the body turns to where it goes, for a camera behind it. `look`: it keeps facing where it looks and goes sideways, for whoever aims. */
  faces: 'way' | 'look' = 'way';
  /** A foot came down: 0 the left one, 1 the right one. */
  onStep: ((foot: number) => void) | undefined;
  /** Back on the ground, so many metres a second. */
  onLand: ((speed: number) => void) | undefined;
  /** True once there is something to see. */
  ready = false;
  /** Bones, for whoever ties something to one: `person.motion?.rig`. */
  motion: Motion | undefined;
  readonly feeling: Feeling;
  private people: People;
  private shape?: Shape;
  private mesh: THREE.SkinnedMesh;
  private head = new THREE.Group();
  private face?: Face;
  private blank: THREE.Mesh;
  private hands?: Hands;
  private camera?: THREE.PerspectiveCamera;
  private holds?: { thing: THREE.Object3D; how: Hold; wide: number; tall: number; deep: number; home: THREE.Object3D | null };
  private own: number;
  private time = 0;
  private puffed = 0;
  private wants?: ActName;
  private ground?: Ground;
  private speed = 0;
  private shut = false;

  /** Made by `people.add()`. */
  constructor(people: People, looks: Looks, own: number, empty: THREE.BufferGeometry, material: THREE.Material) {
    this.people = people;
    this.looks = looks;
    this.own = own;
    this.feeling = new Feeling(own);
    const mesh = this.mesh = new THREE.SkinnedMesh(empty, material);
    mesh.bindMode = THREE.DetachedBindMode;
    mesh.castShadow = mesh.receiveShadow = true;
    // Stands in until there is a shape, so that the shaders are ready before the first picture.
    mesh.bind(new THREE.Skeleton([new THREE.Bone()], [new THREE.Matrix4()]), new THREE.Matrix4());
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.75, 0), 1.5);
    this.blank = new THREE.Mesh(empty, material);
    this.blank.receiveShadow = true;
    this.head.matrixAutoUpdate = false;
    this.head.add(this.blank);
    this.group.add(mesh, this.head);
    mesh.onBeforeRender = (r, _s, camera) => this.detail(r, camera, false);
    mesh.onBeforeShadow = (r, _o, camera) => this.detail(r, camera, true);
  }

  /** Other clothes, or somebody else altogether. The old ones stay on until the new ones are made. */
  wear(who: Parameters<People['add']>[0]): void { this.looks = this.people.want(this, who); }

  /** Called by People when a shape for them is there, rough or fine. */
  dress(shape: Shape): void {
    const { mould } = shape, { mesh, group } = this;
    const same = this.shape && this.shape.key === shape.key;
    this.shape = shape;
    mesh.geometry = shape.geometry;
    mesh.material = shape.material;
    if (!same || !this.motion) {
      const before = this.motion;
      this.motion = new Motion(mould, this.own);
      this.motion.ground = this.ground;
      if (before) { this.motion.heading = before.heading; before.rig.skeleton.dispose(); }
      this.motion.manner = { ...PLAIN, ...this.looks.manner };
      if (this.wants) this.motion.does(this.wants);
      mesh.bind(this.motion.rig.skeleton, M.identity());
      this.hands?.dispose();
      this.hands = undefined;
    }
    this.hands?.wear(mould, shape.geometry);
    this.blank.removeFromParent();
    this.face?.dispose();
    this.face?.mesh.removeFromParent();
    this.face = new Face(mould, shape.material);
    this.head.add(this.face.mesh);
    group.scale.setScalar(this.looks.tall ?? 1);
    if (this.camera) this.eyes(this.camera);
    this.ready = true;
  }

  // --- What the game tells them ---

  /** Every frame: where they are and how they go. Everything else follows from that. */
  update(body: Moves & { feet?: number }, dt: number): void {
    const { motion, group, feeling, looks, holds } = this, k = looks.tall ?? 1;
    this.time += dt;
    this.speed = hypot(body.vx, body.vz);
    // Put somewhere else: nothing from there comes along.
    if (hypot(body.x - group.position.x, body.z - group.position.z) > 3 + this.speed * dt) motion?.restart();
    group.position.set(body.x, body.y, body.z);
    if (!motion) return;
    const loud = this.talks === true ? babble(this.time + this.own * 9) : Number(this.talks);
    const stance: Stance = {
      air: body.feet !== undefined && !standing(body), low: crouching(body), glide: sliding(body), sit: this.sit === undefined ? undefined : this.sit / k, down: this.down, faces: this.faces, talks: loud,
      ...(this.look && { look: { x: this.look.x / k, y: this.look.y / k, z: this.look.z / k } }), ...(holds && { hold: { how: holds.how, wide: holds.wide / k, tall: holds.tall / k, deep: holds.deep / k } }),
    };
    motion.steps.fell = -1;
    // In their own metres, whatever their size.
    motion.update(dt, { x: body.x / k, y: body.y / k, z: body.z / k, vx: body.vx / k, vy: body.vy / k, vz: body.vz / k, yaw: body.yaw, pitch: body.pitch }, stance);
    group.position.y += motion.rise * k;
    group.rotation.y = motion.heading;
    const { at, turn } = motion.rig;
    this.head.matrix.compose(at[HEAD], turn[HEAD], ONE);
    this.head.matrixWorldNeedsUpdate = true;
    this.wants = motion.doing;

    // What anybody who does this would look like. What the game told them to feel comes first.
    this.puffed = max(0, min(9, this.puffed + dt * (this.speed > RUNS ? 1 : -1.4)));
    const act = motion.doing && actOf(motion.doing), says = act?.says?.find(([from, to]) => motion.age >= from && motion.age < to);
    feeling.loud = max(loud, says?.[2] ?? 0);
    const face = this.down ? 'dazed' : act?.face ?? (body.vy < -7 && stance.air ? 'shock' : this.puffed > 5.5 || (this.puffed > 2 && this.speed < RUNS) ? 'tired' : undefined);
    const now = feeling.update(dt, this.time + this.own * 50, face, motion.gaze);
    if (!this.camera) this.face?.update(now, this.people.turn === this);

    if (motion.steps.fell >= 0) this.onStep?.(motion.steps.fell);
    const { landed } = motion;
    motion.landed = 0;
    if (landed > 1.5) { this.onLand?.(landed * k); this.jolt = landed; }
    if (holds && !this.camera) this.carry(motion.held);
  }
  private jolt = 0;

  /** A gesture by name, once, or until `stop()` for `sit` and `dance`. */
  do(act: ActName): void {
    actOf(act);
    this.wants = act;
    this.motion?.does(act);
  }
  stop(): void { this.wants = undefined; this.motion?.does(undefined); }
  /** What they are doing right now. */
  get doing(): ActName | undefined { return this.motion ? this.motion.doing : this.wants; }

  /** A face: for some seconds, or until the next one. */
  feel(name: FeelingName, seconds?: number): void { this.feeling.feel(name, seconds); }

  /**
   * Takes something in the hands: `hand` upright in the right fist, `low` hanging from it, `both` a box before the belly, `over` over
   * the head. Its own origin does not matter: it is held by its middle, or by the lower end if it is long. Nothing: lets go, and it is yours again.
   */
  hold(thing?: THREE.Object3D, how: Hold = 'hand'): void {
    const { holds } = this;
    if (holds) {
      inFront(holds.thing, false);
      holds.thing.removeFromParent();
      this.holds = undefined;
    }
    if (!thing) return;
    thing.removeFromParent();
    thing.position.set(0, 0, 0);
    thing.rotation.set(0, 0, 0);
    thing.updateMatrixWorld(true);
    BOX.setFromObject(thing).getSize(SIZE);
    BOX.getCenter(MIDDLE);
    // What stands far out of a fist is held near its lower end, and what hangs hangs by its top.
    if (how === 'hand') MIDDLE.y = max(BOX.min.y + min(0.12, SIZE.y / 2), min(0, BOX.max.y));
    const home = new THREE.Group();
    thing.position.copy(MIDDLE).negate();
    home.add(thing);
    this.holds = { thing, how, wide: SIZE.x, tall: SIZE.y, deep: SIZE.z, home };
    this.place();
  }
  get held(): THREE.Object3D | undefined { return this.holds?.thing; }

  /** Feet find stairs and slopes when they are told how high the ground is: `(x, z, y) => solids.floor(x, z, y)`. */
  stand(ground: Ground | undefined): void {
    const k = this.looks.tall ?? 1;
    this.ground = ground && ((x, z, y) => { const at = ground(x * k, z * k, y * k); return at === undefined ? at : at / k; });
    if (this.motion) this.motion.ground = this.ground;
  }

  /** Seen through their own eyes: the body only throws a shadow, and their arms are drawn before this camera. Without one, from outside again. */
  eyes(camera?: THREE.PerspectiveCamera): void {
    this.camera = camera;
    this.head.visible = !camera;
    if (camera && !this.hands && this.shape) this.hands = new Hands(this.shape.mould, this.shape.geometry, this.shape.material);
    if (this.hands) this.hands.group.removeFromParent();
    this.place();
  }
  get inside(): boolean { return !!this.camera; }

  /** After the game has moved the camera and before the picture. Called by People. */
  late(dt: number): void {
    const { camera, hands, motion, group } = this;
    if (!camera || !hands || !motion) return;
    if (hands.group.parent !== group.parent) { group.parent?.add(hands.group); this.place(); }
    hands.group.visible = group.visible && !this.down;
    camera.updateMatrixWorld();
    const { holds } = this;
    hands.update(dt, camera, { air: false, low: false, glide: false, down: false, faces: 'look', talks: 0, ...(holds && { hold: { how: holds.how, wide: holds.wide, tall: holds.tall, deep: holds.deep } }) }, motion.doing, motion.age, this.speed, motion.steps.cycle, this.jolt);
    this.jolt = 0;
    if (holds) this.carry(hands.held);
  }

  private place(): void {
    const { holds, hands, camera } = this;
    if (!holds) return;
    const own = camera && hands;
    (own ? hands.group : this.group).add(holds.home!);
    inFront(holds.thing, !!own);
    holds.home!.scale.setScalar(own ? 1 : 1 / (this.looks.tall ?? 1));
    holds.home!.visible = !!this.motion;
  }
  private carry({ at, turn }: { at: THREE.Vector3; turn: THREE.Quaternion }): void {
    const home = this.holds!.home!;
    home.visible = true;
    home.position.copy(at);
    home.quaternion.copy(turn);
  }

  /** Which of the three versions is drawn: the simplest one that differs by less than a pixel or so. */
  private detail(renderer: THREE.WebGLRenderer, camera: THREE.Camera, shadow: boolean): void {
    const { shape, mesh } = this;
    if (!shape) return;
    this.people.saw(this);
    const g = shape.geometry;
    if (this.camera && !shadow) return g.setDrawRange(0, 0);
    const [a, b] = [camera.matrixWorld.elements, mesh.matrixWorld.elements];
    const far = hypot(a[12] - b[12], a[13] - b[13] - 0.8, a[14] - b[14]), tall = renderer.getRenderTarget()?.height ?? renderer.domElement.height;
    const pixel = (2 * ((camera as THREE.OrthographicCamera).isOrthographicCamera ? 1 : far)) / max(1, camera.projectionMatrix.elements[5] * (shadow ? renderer.domElement.height : tall)) / this.people.finer;
    const { errors, starts } = shape;
    let n = shadow ? 1 : 0;
    while (n < 2 && errors[n + 1] < pixel) n++;
    g.setDrawRange(starts[n], starts[n + 1] - starts[n]);
  }

  /** How high the eyes are above the feet, for a camera in them, and how high it all ends, hat and all, for a name above it. */
  get eye(): number { return (this.shape?.mould.eyes.y ?? 1.25) * (this.looks.tall ?? 1); }
  get top(): number { return (this.shape?.mould.tall ?? 1.6) * (this.looks.tall ?? 1); }

  /** Whether anybody else wears this. */
  get key(): string | undefined { return this.shape?.key; }
  dispose(): void {
    this.hold();
    this.people.gone(this);
    this.hands?.dispose();
    this.face?.dispose();
    this.motion?.rig.skeleton.dispose();
    this.group.removeFromParent();
  }
}
