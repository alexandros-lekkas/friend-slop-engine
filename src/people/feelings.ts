/** What a face says, as numbers: no drawing in here (face.ts), and nothing about why somebody feels it. */
import { clamp } from './row.ts';

const { abs, exp, floor, max, min, sin } = Math;

/**
 * Eyes: width and height against the drawing, upper and lower lid from 0 open to 1 shut, slant (above 0 sad, below 0
 * angry), arch of the line they shut in, and where the ovals slide to. Mouth, in units of half the way between the eyes:
 * half its width, how far it opens up and down, and its corners (above 0 up).
 */
const NAMES = ['wide', 'tall', 'lid', 'low', 'slant', 'arch', 'dx', 'dy', 'mouth', 'up', 'down', 'smile'] as const;
export type Look = Record<(typeof NAMES)[number], number>;
export const REST: Look = { wide: 1, tall: 1, lid: 0, low: 0, slant: 0, arch: 0, dx: 0, dy: 0, mouth: 0, up: 0, down: 0, smile: 0 };
const face = (l: Partial<Look>): Look => ({ ...REST, ...l });

export const FEELINGS = {
  calm: face({}),
  smile: face({ wide: 1.03, tall: 0.9, dy: 0.04, mouth: 0.44, up: 0.025, down: 0.035, smile: 0.32 }),
  joy: face({ wide: 1.06, tall: 0.84, dy: 0.06, mouth: 0.48, up: 0.035, down: 0.2, smile: 0.34 }),
  laugh: face({ lid: 1, low: 1, arch: -0.45, mouth: 0.52, up: 0.06, down: 0.4, smile: 0.32 }),
  proud: face({ lid: 0.3, low: 0.3, arch: -0.2, mouth: 0.5, up: 0.02, down: 0.08, smile: 0.4 }),
  cosy: face({ lid: 0.55, low: 0.15, arch: -0.2, mouth: 0.44, up: 0.03, down: 0.03, smile: 0.3 }),
  relief: face({ lid: 1, low: 1, arch: -0.45, mouth: 0.44, up: 0.03, down: 0.06, smile: 0.32 }),
  startled: face({ wide: 1.07, tall: 1.15, mouth: 0.24, up: 0.17, down: 0.24, dy: 0.04 }),
  afraid: face({ wide: 1.03, tall: 1.08, lid: 0.2, slant: 0.4, mouth: 0.34, up: 0.03, down: 0.04, smile: -0.25 }),
  scream: face({ wide: 1.08, tall: 1.2, lid: 0.12, slant: 0.42, mouth: 0.36, up: 0.27, down: 0.46, smile: -0.16 }),
  shock: face({ wide: 1.06, tall: 1.17, lid: 0.16, slant: 0.4, mouth: 0.22, up: 0.17, down: 0.25, dy: 0.04 }),
  sad: face({ lid: 0.42, slant: 0.7, dy: -0.08, mouth: 0.46, up: 0.04, down: 0.04, smile: -0.5 }),
  angry: face({ wide: 1.06, tall: 1.12, lid: 0.3, slant: -0.42, mouth: 0.36, up: 0.12, down: 0.26, smile: -0.2 }),
  stern: face({ lid: 0.34, slant: -0.4, mouth: 0.36, up: 0.03, down: 0.03, smile: -0.08 }),
  doubt: face({ lid: 0.46, low: 0.26, slant: -0.12, dx: 0.3, mouth: 0.36, up: 0.03, down: 0.03, smile: -0.15 }),
  caught: face({ wide: 1.14, tall: 1.36, slant: 0.35, lid: 0.1, dx: 0.5, mouth: 0.36, up: 0.05, down: 0.06, smile: -0.3 }),
  tired: face({ lid: 0.5, low: 0.1, slant: 0.24, mouth: 0.28, up: 0.14, down: 0.2, dy: -0.04 }),
  /** Carrying more than they should. */
  strain: face({ wide: 1.03, lid: 0.44, low: 0.14, slant: -0.28, mouth: 0.4, up: 0.035, down: 0.045, smile: -0.32 }),
  cold: face({ lid: 1, low: 1, slant: 0.4, arch: -0.05, mouth: 0.26, up: 0.03, down: 0.05, smile: -0.2 }),
  pain: face({ wide: 1.08, lid: 1, low: 1, slant: -0.45, arch: -0.1, mouth: 0.46, up: 0.07, down: 0.09, smile: -0.34 }),
  dazed: face({ lid: 0.5, low: 0.18, slant: 0.4, mouth: 0.3, up: 0.05, down: 0.12, smile: -0.2 }),
  calling: face({ tall: 1.06, mouth: 0.33, up: 0.22, down: 0.28 }),
  shh: face({ wide: 1.05, tall: 1.05, lid: 0.26, low: 0.2, mouth: 0.15, up: 0.1, down: 0.1 }),
} satisfies Record<string, Look>;
export type FeelingName = keyof typeof FEELINGS;
export const FEELING_NAMES = Object.keys(FEELINGS) as FeelingName[];

/** The furthest any part of a look may go, so nothing leaves the face. */
const MOST: Partial<Look> = { wide: 1.4, tall: 1.6, lid: 1, low: 1, slant: 0.85, dx: 0.6, dy: 0.2, mouth: 0.72, up: 0.36, down: 0.66, smile: 0.62 };
/** On a stage a face has to reach the last row: from 2.5 m on everything it does grows, most at 8 m. */
export function bold(l: Look, far: number): Look {
  const k = clamp((far - 2.5) / 5.5);
  if (k === 0) return l;
  const out = { ...l };
  for (const n of NAMES) {
    const off = (l[n] - REST[n]) * (1 + k * (n === 'mouth' || n === 'up' || n === 'down' ? 0.9 : n === 'lid' || n === 'low' ? 0.25 : 0.6));
    // What is there already is never made less.
    const room = max(MOST[n] === undefined ? Infinity : MOST[n] - REST[n], abs(l[n] - REST[n]));
    out[n] = REST[n] + clamp(off, -room, room);
  }
  return out;
}
/** Whether nobody could see a difference. What opens or shuts altogether is never left out: lids and mouth come and go there. */
export const alike = (a: Look, b: Look, least: number) => NAMES.every((n) => abs(a[n] - b[n]) <= least && (a[n] > 0.02) === (b[n] > 0.02));

/** Nobody blinks at these. */
const STARES: ReadonlySet<FeelingName> = new Set(['startled', 'scream', 'shock', 'pain']);
const some = (n: number) => { const s = sin(n * 127.1) * 43758.5453; return s - floor(s); };
const noise = (t: number) => sin(t * 1.7) * sin(t * 2.9 + 1.3);

export class Feeling {
  readonly now: Look = { ...REST };
  name: FeelingName = 'calm';
  /** Speaks, so loud, 0 to 1. */
  loud = 0;
  private lasting: FeelingName = 'calm';
  private passing?: FeelingName;
  private left = 0;
  private said = 0;
  private blink = 0;
  private next: number;
  private turn = 0;
  private own: number;

  constructor(own: number) { this.own = own * 97; this.next = 1 + own * 3; }

  /** Goes over by itself after so many seconds; without them it stays until the next one. */
  feel(name: FeelingName, seconds = 0): void {
    if (seconds > 0) { this.passing = name; this.left = seconds; } else { this.lasting = name; this.left = 0; }
  }

  /** `meanwhile`: the face that goes with what they do. `gaze`: how far the eyes go ahead of the head, -1 to 1 to their left and up. */
  update(dt: number, time: number, meanwhile?: FeelingName, gaze?: { x: number; y: number }): Look {
    if (this.passing && (this.left -= dt) <= 0) this.passing = undefined;
    const name = (this.name = this.passing ?? meanwhile ?? this.lasting), { now } = this;
    const want: Look = { ...FEELINGS[name] }, t = time + this.own;

    // Eyes go to things in jumps. With nothing to see they wander a little.
    const slot = floor(t * 0.7), to = gaze ?? (name === 'calm' && some(slot) > 0.6 ? { x: some(slot + 7) - 0.5, y: 0.3 * (some(slot + 9) - 0.5) } : { x: 0, y: 0 });
    want.dx += to.x * 0.44;
    want.dy += to.y * 0.34;
    if (name === 'tired') {
      const breath = 0.5 + 0.5 * sin(t * 6.4);
      want.up *= 0.6 + 0.6 * breath; want.down *= 0.5 + 0.7 * breath; want.lid += 0.08 * (1 - breath);
    } else if (name === 'cold') { want.down *= 1 + 0.7 * sin(time * 58); if (sin(t * 1.5) < -0.45) Object.assign(want, { lid: 0.42, low: 0.3 }); }
    else if (name === 'strain' || name === 'pain') want.dx += 0.025 * sin(time * 39);
    else if (name === 'scream') { const gust = 0.82 + 0.22 * sin(t * 3.7); want.up *= gust; want.down *= gust * (1 + 0.07 * sin(time * 31)); }
    else if (name === 'joy' || name === 'laugh') want.down *= 0.9 + (name === 'laugh' ? 0.3 : 0.18) * sin(t * (name === 'laugh' ? 24 : 9));
    else if (name === 'dazed') { want.dx += 0.2 * sin(t * 5); want.dy += 0.12 * sin(t * 5 + 1.6); }
    else if (name === 'afraid') {
      // The lip trembles, now more, now less, and the eyes go from side to side.
      want.smile += 0.09 * sin(time * 23) * max(0, noise(t)); want.slant += 0.06 * noise(t * 0.8);
      want.dx += 0.16 * clamp(noise(floor(t * 2.6) * 7.3) * 3, -1, 1);
    }

    // Speech: as loud as it is heard, over whatever else the face is doing.
    this.said += (this.loud - this.said) * (1 - exp(-(this.loud > this.said ? 38 : 20) * dt));
    if (this.said > 0.04 && name !== 'pain' && name !== 'scream') {
      const round = 0.5 + 0.5 * noise(t * 5);
      want.mouth = max(want.mouth * 0.8, 0.3 + 0.16 * round);
      want.up = max(want.up * 0.4, 0.03) + this.said * 0.16;
      want.down = max(want.down * 0.4, 0.03) + this.said * (0.5 - 0.14 * round);
    }

    // Shaking and speaking are fast; feelings come quickly and leave slowly.
    const quick = 1 - exp(-(name === 'pain' || name === 'cold' || this.said > 0.04 ? 42 : name === 'calm' ? 4.5 : 17) * dt), jump = 1 - exp(-26 * dt), shut = 1 - exp(-11 * dt);
    // A mouth closes to a line as wide as it was, and then it is gone; it never shrinks to a dot.
    if (want.mouth === 0) { if (now.up + now.down > 0.045) want.mouth = now.mouth; else now.mouth = 0; } else if (now.mouth < want.mouth * 0.7) now.mouth = want.mouth * 0.7;
    for (const n of NAMES) {
      now[n] += (want[n] - now[n]) * (n === 'dx' || n === 'dy' ? jump : name === 'calm' && (n === 'up' || n === 'down') ? shut : quick);
      if (abs(now[n] - want[n]) < 0.002) now[n] = want[n];
    }

    // Lids fall quickly and come up slower. Now and then twice.
    if (time > this.next && this.blink <= 0) {
      this.blink = STARES.has(name) ? 0 : 0.2;
      this.turn++;
      this.next = time + (some(this.turn + this.own) > 0.84 ? 0.32 : 1.8 + some(this.turn * 3 + this.own) * 4.2);
    }
    this.blink = max(0, this.blink - dt);
    const lid = this.blink > 0 ? min(1, min((0.2 - this.blink) / 0.05, this.blink / 0.11)) : 0;
    return lid > 0.02 ? { ...now, lid: max(now.lid, lid), low: max(now.low, lid ** 3), arch: now.arch - 0.3 * lid } : now;
  }
}
/** Speech, when all that is known is that somebody talks. */
export const babble = (t: number): number => 0.25 + 0.75 * abs(sin(t * 9.1) * sin(t * 5.7 + 1));
