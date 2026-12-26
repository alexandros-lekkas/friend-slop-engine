// Which sound belongs to what. The sounds themselves are in sounds.worker.ts.
// Give a place (`at`) to everything that has one: it gets quieter with distance and comes from the right side.
import { Sound } from 'friend-slop-engine/sound';
import type { Event, GardenWorld } from './rules.ts';
import { SPOTS } from './world.ts';

export class Sounds extends Sound {
  constructor() {
    super({ worker: () => new Worker(new URL('./sounds.worker.ts', import.meta.url), { type: 'module' }) });
    this.buttons();
    this.play('fountain', { at: { x: 0, y: 1, z: 0 }, loop: true });
    this.bed('crickets').set(0.5);
  }
  step(at: { x: number; y: number; z: number }, own: boolean, landed: boolean): void {
    const paved = Math.abs(at.x) < 1.8 || Math.abs(at.z) < 1.8 || Math.hypot(at.x, at.z) < 6 || at.y > 0.2;
    this.play(landed ? 'land' : paved ? 'step-stone' : 'step-grass', own ? {} : { at: { ...at } });
  }
  event(e: Event, world: GardenWorld, me: number): void {
    if (e.k === 'star') { const [x, y, z] = SPOTS[e.spot]; this.play('star', e.id === me ? {} : { at: { x, y, z } }); }
    if (e.k === 'over') this.play(e.won ? 'win' : 'refuse', { bus: 'ui' });
  }
}
