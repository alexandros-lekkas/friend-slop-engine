/**
 * Everybody in a game. A person is sculpted from a short description in a worker, about a second for each, rough first and fine
 * soon after; a published game keeps them for the next visit. Whoever wears the same shares one shape.
 */
import * as THREE from 'three';
import type { Stage } from '../core/stage.ts';
import { expose, testing } from '../core/flags.ts';
import { seedOf } from '../play/rng.ts';
import { CAST, CAST_NAMES, type CastName } from './cast.ts';
import { check, shapeOf, type Looks } from './looks.ts';
import type { Mould } from './mould.ts';
import type { Made, Order } from './people.worker.ts';
import { Person } from './person.ts';
import { someone } from './random.ts';
import { skinned } from './skin.ts';

/** A name out of the cast, a description, or a number: always the same stranger for the same number. */
export type Who = CastName | Looks | number;
/** What the three versions of a shape may differ from it, in metres (mould.ts). */
const [FINE, ROUGH] = [[0, 0.0028, 0.0085], [0.003, 0.006, 0.012]];

export interface Shape { key: string; mould: Mould; geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial; starts: number[]; errors: readonly number[] }
interface Job { key: string; looks: Looks; shape?: Shape; map?: THREE.Texture; fine: boolean; seen: boolean; wearers: Set<Person> }

export function looksOf(who: Who): Looks {
  if (typeof who === 'number') return someone(who);
  if (typeof who !== 'string') return check(who);
  if (!Object.hasOwn(CAST, who)) throw new Error(`Nobody here is called "${who}". There are ${CAST_NAMES.join(', ')}; a number gives a stranger.`);
  return CAST[who];
}

export class People {
  /** Whose face may change in this frame, of those further off. */
  turn: Person | undefined;
  /** How much finer than one pixel shapes are; less on a weak machine. */
  finer = 1;
  private all: Person[] = [];
  private jobs = new Map<string, Job>();
  private queue: { job: Job; quick: boolean }[] = [];
  private workers: { worker: Worker; job?: Job }[] = [];
  private stage: Pick<Stage, 'quality' | 'onFrame'>;
  private plain: boolean;
  private picture: number;
  private blank: THREE.MeshStandardMaterial;
  private empty = new THREE.BufferGeometry();
  private arrived: (() => void)[] = [];
  private waits: { done: () => void; what: 'rough' | 'fine' }[] = [];
  private stop: () => void;
  private next = 0;
  private quiet?: ReturnType<typeof setTimeout>;

  constructor(stage: Pick<Stage, 'quality' | 'onFrame'>) {
    this.stage = stage;
    const { quality } = stage;
    // Once and for all: a change of level must not make new shaders in the middle of a game.
    this.plain = quality.level === 'low';
    this.picture = quality.level === 'high' && !quality.phone ? 1024 : 512;
    const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    white.colorSpace = THREE.SRGBColorSpace;
    white.needsUpdate = true;
    this.blank = skinned(this.plain, white);
    for (const [name, wide, of] of [['position', 3, Float32Array], ['normal', 4, Int8Array], ['color', 4, Uint8Array], ['uv', 2, Uint16Array], ['skinIndex', 4, Uint8Array], ['skinWeight', 4, Uint8Array]] as const) this.empty.setAttribute(name, new THREE.BufferAttribute(new of(wide * 3), wide, name !== 'position' && name !== 'skinIndex'));
    this.empty.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0);
    this.stop = stage.onFrame((dt) => this.frame(dt));
    if (testing()) expose({ people: this });
  }

  /** Somebody new. Put their `group` into the scene; they can be seen a moment later. */
  add(who: Who): Person {
    const looks = looksOf(who), n = this.next++;
    const person = new Person(this, looks, (seedOf(`${JSON.stringify(looks)} ${n}`) % 1000) / 1000, this.empty, this.blank);
    this.all.push(person);
    this.want(person, looks);
    return person;
  }
  /** Used by `person.wear()`. */
  want(person: Person, who: Who): Looks {
    const looks = looksOf(who), shape = shapeOf(looks), key = JSON.stringify(shape);
    this.leave(person);
    let job = this.jobs.get(key);
    if (!job) {
      this.jobs.set(key, (job = { key, looks: shape, fine: false, seen: false, wearers: new Set() }));
      this.queue.push({ job, quick: true });
      this.work();
    }
    job.wearers.add(person);
    person.looks = looks;
    if (job.shape) person.dress(job.shape);
    return looks;
  }
  private leave(person: Person): void {
    for (const job of this.jobs.values()) if (job.wearers.delete(person) && !job.wearers.size) this.jobs.delete(job.key), this.queue = this.queue.filter((q) => q.job !== job), queueMicrotask(() => !job.wearers.size && this.free(job));
  }
  private free(job: Job): void { job.shape?.geometry.dispose(); job.shape?.material.dispose(); job.map?.dispose(); (job.map?.image as ImageBitmap | undefined)?.close?.(); }
  /** Used by a person who is drawn for the first time: whoever is looked at comes before the rest. */
  saw({ key }: Person): void {
    const job = key && this.jobs.get(key);
    if (!job || job.seen) return;
    job.seen = true;
    this.work();
  }
  /** Used by `person.dispose()`. */
  gone(person: Person): void { this.leave(person); this.all = this.all.filter((p) => p !== person); this.tell(); }

  /** When everybody asked for so far can be seen; `fine`: when they do not get any better. Whom a phone leaves out does not count. */
  ready(what: 'rough' | 'fine' = 'rough'): Promise<void> { return new Promise((done) => { this.waits.push({ done, what }); this.tell(); }); }
  private tell(): void {
    const jobs = [...this.jobs.values()], rough = jobs.every((j) => j.shape || j.fine), fine = rough && jobs.every((j) => j.fine || (this.stage.quality.phone && !j.seen));
    this.waits = this.waits.filter(({ done, what }) => !(what === 'fine' ? fine : rough) || (done(), false));
  }

  // --- Making them ---

  /** Everybody rough comes before anybody fine, and of those the ones in sight. A phone leaves out who has not been seen. */
  private after(): number {
    const { queue } = this, { phone } = this.stage.quality;
    let best = -1;
    const worth = ({ job, quick }: { job: Job; quick: boolean }) => (quick ? 3 : job.seen ? 2 : phone ? 0 : 1);
    queue.forEach((q, i) => { if (worth(q) > (best < 0 ? 0 : worth(queue[best]))) best = i; });
    return best;
  }
  private work(): void {
    clearTimeout(this.quiet);
    if (this.after() < 0) {
      // Workers hold memory. Nobody new for a while: they go.
      this.quiet = setTimeout(() => { if (this.workers.every((w) => !w.job)) { for (const { worker } of this.workers) worker.terminate(); this.workers = []; } }, 8000);
      return;
    }
    const { phone } = this.stage.quality, most = phone ? 1 : max(1, min(4, (navigator.hardwareConcurrency || 4) - 2));
    for (let i = 0; i < most; i++) {
      const next = this.after();
      if (next < 0) return;
      const slot = this.workers[i] ??= this.hire();
      if (slot.job) continue;
      const { job, quick } = this.queue.splice(next, 1)[0];
      slot.job = job;
      slot.worker.postMessage({ id: i, looks: job.looks, quick, picture: this.picture, ...(phone && { cell: 0.014 }) } satisfies Order);
    }
  }
  private hire(): { worker: Worker; job?: Job } {
    const slot: { worker: Worker; job?: Job } = { worker: new Worker(new URL('./people.worker.js', import.meta.url), { type: 'module' }) };
    slot.worker.onmessage = ({ data }: MessageEvent<Made>) => {
      const job = slot.job!;
      slot.job = undefined;
      if (data.error) { console.error(`Nobody could be made from ${job.key}: ${data.error}`); job.fine = true; }
      else {
        // One in a frame: each is a few megabytes for the card.
        this.arrived.push(() => { if (this.jobs.get(job.key) === job) this.put(job, data); else data.picture?.close(); });
        // Nothing is drawn yet while a game loads.
        setTimeout(() => this.arrived.shift()?.(), 80);
        job.fine = false;
        if (data.rough && this.jobs.get(job.key) === job) this.queue.push({ job, quick: false });
      }
      this.work();
    };
    slot.worker.onerror = (e) => console.error('The worker that makes people did not start', e.message);
    return slot;
  }
  private put(job: Job, { mould: m, picture, rough }: Made): void {
    if (!m) return;
    if (picture) {
      const map = (job.map = new THREE.Texture(picture));
      map.flipY = false;
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = this.plain ? 1 : 4;
      map.needsUpdate = true;
    }
    const geometry = new THREE.BufferGeometry(), points = m.position.length / 3, count = m.lists.reduce((n, l) => n + l.length, 0);
    const index = new (points < 65536 ? Uint16Array : Uint32Array)(count), starts = [0];
    for (const list of m.lists) { index.set(list, starts[starts.length - 1]); starts.push(starts[starts.length - 1] + list.length); }
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
    for (const [name, list, wide] of [['normal', m.normal, 4], ['color', m.color, 4], ['uv', m.uv, 2], ['skinWeight', m.weight, 4]] as const) geometry.setAttribute(name, new THREE.BufferAttribute(list, wide, true));
    geometry.setAttribute('skinIndex', new THREE.BufferAttribute(m.bone, 4));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.75, 0), 1.5);
    const old = job.shape;
    job.shape = { key: job.key, mould: m, geometry, material: old?.material ?? skinned(this.plain, job.map), starts, errors: rough ? ROUGH : FINE };
    job.fine = !rough;
    for (const person of job.wearers) person.dress(job.shape);
    old?.geometry.dispose();
    this.tell();
  }

  private frame(dt: number): void {
    this.arrived.shift()?.();
    const { now } = this.stage.quality;
    this.finer = (now.few ? 0.45 : this.plain ? 0.7 : 1) * (0.5 + 0.5 * now.reach);
    const { all } = this;
    this.turn = all.length ? all[((this.turn ? all.indexOf(this.turn) : -1) + 1) % all.length] : undefined;
    for (const person of all) person.late(dt);
  }

  dispose(): void {
    this.stop();
    for (const person of [...this.all]) person.dispose();
    clearTimeout(this.quiet);
    for (const { worker } of this.workers) worker.terminate();
    this.workers = [];
    this.blank.map?.dispose();
    this.blank.dispose();
    this.empty.dispose();
  }
}
const { max, min } = Math;
