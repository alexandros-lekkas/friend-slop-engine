/**
 * What a player wants this tick, in a form that can be sent, recorded and played back.
 *
 * Directions, everywhere in the engine: yaw 0 looks along +z and grows to the left, so ahead is
 * (sin yaw, cos yaw) and right is (-cos yaw, sin yaw). Pitch grows downwards. y is up.
 */
export interface Input {
  /** Where to go, in world directions. Length 0 to 1. */
  mx: number;
  mz: number;
  /** Where the player looks. */
  yaw: number;
  pitch: number;
  /** One bit for each button: see buttons(). */
  buttons: number;
}

/** Anything that moves. Plain numbers, so it can travel as JSON. */
export interface Body {
  id: number;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  yaw: number; pitch: number;
  /**
   * What walk() must remember from tick to tick (on the ground, jump held, how long a jump may still wait), packed into one
   * number. Send it with the body: a guest who does not know it guesses his own jump wrong.
   */
  feet?: number;
}

export const idleInput = (yaw = 0): Input => ({ mx: 0, mz: 0, yaw, pitch: 0, buttons: 0 });

export const newBody = (id = 0, x = 0, y = 0, z = 0, yaw = 0): Body => ({ id, x, y, z, vx: 0, vy: 0, vz: 0, yaw, pitch: 0, feet: 0 });

/** The same wish seen from the player: ahead and to the right, -1 to 1. For cars (gas and steering), swimming, menus. */
export function wish(input: Input): { ahead: number; side: number } {
  const [s, c] = [Math.sin(input.yaw), Math.cos(input.yaw)];
  return { ahead: input.mx * s + input.mz * c, side: input.mz * s - input.mx * c };
}

export interface ButtonPlan {
  /** Codes as in KeyboardEvent.code ('KeyE', 'Space', 'ShiftLeft'), or 'Click', 'RightClick', 'MiddleClick'. */
  keys: readonly string[];
  /** Number of the gamepad button in the standard layout: 0 bottom, 1 right, 2 left, 3 top, 4 and 5 bumpers, 6 and 7 triggers, 10 and 11 sticks. */
  pad?: number | readonly number[];
  /** An inline <svg>. With it the button is on the screen of a phone, the first one biggest. */
  touch?: string;
  /** Read out by screen readers. Default: the name of the button. */
  label?: string;
}

export interface Buttons<N extends string = string> {
  /** The bit of each button in input.buttons. */
  readonly bit: Readonly<Record<N, number>>;
  readonly names: readonly N[];
  readonly plan: Readonly<Record<N, ButtonPlan>>;
  /** Is it held? A tap shorter than a tick counts for one tick. */
  down(input: { buttons: number }, name: N): boolean;
  /** Went down since `before`, the input of the tick before. */
  pressed(input: { buttons: number }, before: { buttons: number }, name: N): boolean;
  /** For tests and computer players: the number for these buttons. */
  of(...names: N[]): number;
}

/** Up to 30 buttons: with 31 a bit would make the number negative, and 32 do not fit. */
export function buttons<const N extends string>(plan: Record<N, ButtonPlan>): Buttons<N> {
  const names = Object.keys(plan) as N[];
  if (names.length > 30) throw new Error(`buttons(): ${names.length} buttons, but only 30 fit in one number. Send rare actions with session.act() instead.`);
  const bit = {} as Record<N, number>;
  names.forEach((name, i) => {
    bit[name] = 1 << i;
    for (const key of plan[name].keys) {
      if (/^[a-z]$/i.test(key)) throw new Error(`buttons(): '${key}' for "${name}" is not a key code. Write 'Key${key.toUpperCase()}'.`);
      if (/^\d$/.test(key)) throw new Error(`buttons(): '${key}' for "${name}" is not a key code. Write 'Digit${key}'.`);
      if (key === ' ' || key === 'Shift' || key === 'Control') throw new Error(`buttons(): '${key}' for "${name}" is not a key code. Write ${key === ' ' ? "'Space'" : `'${key}Left' and '${key}Right'`}.`);
    }
  });
  return {
    bit, names, plan,
    down: (input, name) => (input.buttons & bit[name]) !== 0,
    pressed: (input, before, name) => (input.buttons & ~before.buttons & bit[name]) !== 0,
    of: (...list) => list.reduce((sum, name) => sum | bit[name], 0),
  };
}
