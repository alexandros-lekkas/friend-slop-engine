// The game itself: who moves how, what counts, when it ends. No page, no pictures, no sound, no clock of its own.
// The same rules run alone and with friends. With friends only the host runs `step`; guests send keys and acts.
import { TICK, buttons, newBody, walk, type Body, type Input, type Player, type Rules, type Sim, type Who, type World } from 'friend-slop-engine';
import { SOLIDS, SPOTS } from './world.ts';

/** Seconds of a round, and stars in it. */
export const ROUND = 75;
export const STARS = 10;
const REACH = 1.1;

/** Everything a player can press. `drive` gets it as bits in input.buttons. */
export const KEYS = buttons({
  jump: { keys: ['Space'], pad: 0, touch: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 14l7-7 7 7"/></svg>' },
  sprint: { keys: ['ShiftLeft', 'ShiftRight'], pad: [7, 10], touch: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 6l6 6-6 6M13 6l6 6-6 6"/></svg>' },
});

export interface Gardener extends Player { found: number }
/** Plain JSON: it travels to guests, and to the next host. */
export interface GardenWorld extends World {
  players: Gardener[];
  phase: 'play' | 'won' | 'lost';
  /** When the round ends, on `clock`. Not "seconds left": that would change, and be sent to everybody, at every tick. */
  until: number;
  /** The spots that still have a star. */
  stars: number[];
}
export type Act = { k: 'again' };
export type Event = { k: 'star'; id: number; spot: number } | { k: 'over'; won: boolean };

/** The one way a body moves. A guest runs it too, to not wait for the host: so no luck, and nothing the guest does not know. */
const move = (body: Body, input: Input) => walk(body, input, SOLIDS, { speed: 4.6, sprint: 7.4, jump: 1.25, radius: 0.34, buttons: KEYS });

export class Garden implements Sim<GardenWorld, Act, Event> {
  world: GardenWorld;
  events: Event[] = [];

  constructor(world?: GardenWorld) {
    this.world = world ?? { clock: 0, players: [], phase: 'play', until: ROUND, stars: [] };
    if (!world) this.begin();
  }

  private begin(): void {
    const { world } = this;
    // Only the host is here, so luck is fine. Guests hear what came of it.
    const spots = SPOTS.map((_, i) => i);
    for (let i = spots.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [spots[i], spots[j]] = [spots[j], spots[i]]; }
    Object.assign(world, { phase: 'play', until: world.clock + ROUND, stars: spots.slice(0, STARS) });
    for (const p of world.players) p.found = 0;
  }

  /** Who comes back finds their body and stars again. Anybody else starts fresh, also in a seat somebody left. */
  join(id: number, { name, look, back }: Who): void {
    const { players } = this.world, at = players.findIndex((p) => p.id === id);
    if (back && at >= 0) { Object.assign(players[at], { name, look, here: true }); return; }
    const fresh: Gardener = { ...newBody(id, ((id % 4) - 1.5) * 1.2, 0, -13 - Math.floor(id / 4) * 1.2), here: true, name, look, found: 0 };
    if (at >= 0) players[at] = fresh; else players.push(fresh);
  }
  leave(id: number): void {
    const p = this.world.players.find((q) => q.id === id);
    if (p) p.here = false;
  }
  /** Moves one player by one input. `predict` below must do exactly the same. */
  drive(id: number, input: Input): void {
    const p = this.world.players.find((q) => q.id === id);
    if (p?.here) move(p, input);
  }
  act(_id: number, act: Act): void { if (act.k === 'again' && this.world.phase !== 'play') this.begin(); }

  step(): void {
    const { world } = this;
    world.clock += TICK;
    if (world.phase !== 'play') return;
    for (const p of world.players) if (p.here) this.collect(p);
    if (!world.stars.length) this.end(true);
    else if (world.clock >= world.until) this.end(false);
  }
  private collect(p: Gardener): void {
    const { stars } = this.world;
    const at = stars.findIndex((s) => Math.hypot(SPOTS[s][0] - p.x, SPOTS[s][1] - p.y, SPOTS[s][2] - p.z) < REACH);
    if (at < 0) return;
    p.found++;
    this.events.push({ k: 'star', id: p.id, spot: stars[at] });
    stars.splice(at, 1);
  }
  private end(won: boolean): void {
    this.world.phase = won ? 'won' : 'lost';
    this.events.push({ k: 'over', won });
  }
}

export const rules: Rules<GardenWorld, Act, Event> = {
  create: (world) => new Garden(world),
  predict: (body, _me, input) => move(body, input),
  // Guests can send anything: let through only what is an act.
  valid: (act) => act?.k === 'again',
  most: 8,
};
