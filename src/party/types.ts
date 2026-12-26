/** What the party code needs to know about a game. The same rules run alone, as a host and as a guest. */
import type { Body, Input } from '../play/input.ts';
export type { Body, Input };

/**
 * The whole state of a game as plain JSON: no classes, Maps, functions or undefined in lists.
 * Guests get the parts that changed, by top-level key, by player and by mover. So write "until clock 82.5" into it and not "3.2
 * seconds left", which would change, and be sent, all the time. Body fields and `clock` travel on the fast channel by themselves.
 */
export interface World {
  /** Seconds since the game began, moved on by step(). */
  clock: number;
  players: Player[];
  /** Everything else that moves by the rules: balls, cars, monsters. May have fields of its own. IDs are whole numbers from 0. */
  movers?: Body[];
}
export interface Player extends Body {
  /** Whoever leaves stays in the list with `here: false`, so they find their things when they come back. */
  here: boolean;
  name: string;
  look: number;
  /** Not walking by their own keys: seated, knocked down, in a cutscene. Then nothing is predicted. */
  still?: boolean;
}
export interface Who {
  name: string;
  look: number;
  /** The same person again, after a reload: keep what is theirs. Otherwise a new one, even when the seat was somebody's before. */
  back?: boolean;
}

/** The rules at work. Only the host has one. */
export interface Sim<W extends World = World, A = unknown, E = unknown> {
  world: W;
  /** What happened since the last tick. Whoever runs the rules empties it. */
  events: E[];
  /** Must put a player with exactly this `id` into world.players, `here: true`. */
  join(id: number, who: Who): void;
  leave(id: number): void;
  /** One input of one player, 60 a second. After a hiccup it may be called twice in a tick, or not at all. */
  drive(id: number, input: Input): void;
  /** Whether it is allowed now is for the rules to check: it may come from a changed page. */
  act(id: number, act: A): void;
  step(): void;
}
export interface Rules<W extends World = World, A = unknown, E = unknown> {
  /** Begins, or goes on from a world that another host had. Timers and such must be found in the world then. */
  create(world?: W): Sim<W, A, E>;
  /** Moves my own body at once, before the host has answered. Must do exactly what drive() does to it. */
  predict(body: Body, me: W['players'][number], input: Input, clock: number): void;
  /** Is this act well formed? Called for everything that comes from another browser. */
  valid?(act: A): boolean;
  /** The world as one player may see it. Return a changed copy, never change the world itself. */
  view?(world: W, id: number): W;
  /** May this player hear of this event? Without it everybody hears everything. */
  hears?(event: E, id: number): boolean;
  /** Players at once. Default 8. */
  most?: number;
}

/** A running game as one browser sees it. A game draws and plays from this and need not know whether it hosts. */
export interface Session<W extends World = World, A = unknown, E = unknown> {
  readonly me: number;
  /** Read it, never write to it. */
  readonly world: W;
  /** Where to draw each player and mover, after frame(). The same objects every time. */
  poses: Map<number, Body>;
  movers: Map<number, Body>;
  readonly hosting: boolean;
  /** 60 times a second. */
  tick(input: Input): void;
  /** Something that happens once: buy, open, sit. Always arrives, and after the inputs before it. */
  act(a: A): void;
  /** Before drawing. `alpha` is how far we are between two ticks, 0 to 1. */
  frame(alpha: number): void;
  /** What happened since the last call. */
  take(): E[];
}
