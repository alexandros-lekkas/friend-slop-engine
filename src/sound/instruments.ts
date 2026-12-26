/**
 * A small band: each instrument is a handful of single notes, `wood-62` and so on, made once. `Band` (music.ts) plays them live and bends each to the notes between,
 * so a long piece costs no more memory than a short one.
 */
import type { MadeSound } from './bank.ts';
import {
  RATE, between, blank, blend, clamp01, drive, filter, hiss, level, lerp, looped, midi, mix, pink, pluck, saw, shape, sing, string, strike, swell, tone,
  type Rng, type Vowel, type Wave,
} from './dsp.ts';
import { choir, gong, puff } from './stuff.ts';

const sag = (from: number, to: number, drop: number) => (t: number) => to + (from - to) * Math.exp(-t / drop);
const thud = (rng: Rng, low: number, high: number, fall: number) => shape(filter(filter(hiss(fall + 0.01, rng), 'high', low), 'low', high), pluck(0.002, fall));

/** A rosewood bar over a gourd: warm, short on top, and the two halves of the bar never quite agree. */
function wood(note: number, rng: Rng): Wave {
  const f = midi(note);
  const ring = lerp(1.7, 0.75, clamp01((note - 45) / 36));
  const x = strike([[f, 1, ring], [f * 1.0035, 0.28, ring * 0.8], [f * 3.93, 0.46, ring * 0.3], [f * 9.4, 0.17, 0.09]], ring + 0.1, 0.0018);
  mix(x, strike([[midi(43), 0.12, 0.09], [212, 0.1, 0.06]], 0.14, 0.002));
  mix(x, thud(rng, 250, 1800, 0.03), 0, 0.14);
  // The mallet's head: what tells you, on any speaker, that something was struck.
  return mix(x, thud(rng, 1600, 5600, 0.014), 0, 0.13);
}
/** A hollow log with a slit in it. */
const log = (f: number, rng: Rng) => blend(0.4, [strike([[f, 1, 0.2], [f * 1.52, 0.3, 0.12], [f * 2.76, 0.22, 0.07], [f * 5.1, 0.06, 0.03]], 0.35, 0.0012)], [thud(rng, 300, 1800, 0.018), 0, 0.14], [thud(rng, 1800, 5200, 0.009), 0, 0.09]);
/** A hand on a goat skin. */
const skin = (low: number, seconds: number, rng: Rng, slap = 0.3) => blend(seconds,
  [shape(tone(sag(low * 1.7, low * between(rng, 0.985, 1.015), 0.03), seconds, [1, 0.3, 0.08]), pluck(0.003, seconds))],
  [strike([[low * 1.59, 0.42, seconds * 0.3], [low * 2.14, 0.32, seconds * 0.2], [low * 2.92, 0.2, 0.12]], seconds * 0.6, 0.002)],
  [thud(rng, 160, 1300, 0.045), 0, slap],
  // Fingertips, for speakers without a bottom.
  [level(thud(rng, 700, 4200, 0.022)), 0, slap * 0.62]);
function bass(note: number, rng: Rng): Wave {
  const s = 1.5;
  const x = filter(shape(string(midi(note), s, rng, { bright: 0.4, fade: 0.993 }), pluck(0.004, s)), 'low', (t) => 900 + 2200 * Math.exp(-t / 0.06));
  // Small speakers cannot play the bottom of a low string, so its octave carries it.
  return blend(s, [level(x)], [shape(tone(midi(note), s, [1, 0.7, 0.3, 0.1]), pluck(0.006, s * 0.8)), 0, 0.5]);
}
/** Someone blows into a big shell. It starts flat and gets brighter as it gets louder. */
function shell(note: number, seconds: number, rng: Rng): Wave {
  const f = midi(note);
  const env = (t: number) => Math.min(1, t / 0.09) ** 1.4 * (0.62 + 0.38 * Math.exp(-t * 2)) * clamp01((seconds - t) / (seconds * 0.45));
  const x = saw((t) => f * (1 - 0.045 * Math.exp(-t / 0.05)) * (1 + 0.0035 * Math.sin(t * 27)), seconds, rng());
  const y = filter(filter(x, 'low', (t) => f * 1.6 + 1100 * env(t) ** 1.5, 0.9), 'low', 2300);
  mix(y, filter(pink(seconds, rng), 'band', f * 4, 1.2), 0, 0.12);
  return shape(y, env);
}
/** A flat iron tine on a gourd, plucked with a thumb, with a bottle cap that buzzes along. */
function tine(note: number, rng: Rng): Wave {
  const f = midi(note);
  const ring = lerp(1.5, 0.9, clamp01((note - 57) / 24));
  const x = strike([[f, 1, ring], [f * 2.01, 0.12, ring * 0.5], [f * 5.6, 0.16, 0.12], [f * 9.8, 0.05, 0.04]], ring + 0.1, 0.0016);
  const cap = filter(drive(x.slice(), 5), 'band', Math.min(4600, f * 7), 1.8);
  mix(x, shape(cap, pluck(0.004, 0.24)), 0, 0.15);
  mix(x, strike([[196, 0.16, 0.08], [331, 0.1, 0.05]], 0.12, 0.0015));
  return mix(x, thud(rng, 400, 5200, 0.012), 0, 0.14);
}
/** An old upright: two strings to a note, `sour` cents apart, whose overtones are a little too high, and a thump of felt. */
function piano(note: number, rng: Rng, sour = 5, seconds = 3.6): Wave {
  const x = blank(seconds);
  for (const cents of [-sour / 2, sour / 2]) {
    const f0 = midi(note) * 2 ** (cents / 1200);
    mix(x, strike(Array.from({ length: 10 }, (_, i): [number, number, number] => { const n = i + 1; return [f0 * n * Math.sqrt(1 + 0.00042 * n * n), (0.9 + 0.2 * rng()) / n ** 1.15, Math.min(12, (lerp(14, 5, clamp01((note - 36) / 48))) / (1 + 0.55 * i))]; }), seconds, 0.0012));
  }
  mix(x, puff(rng, 60, 1200, 0.0015, 0.05), 0, 0.25);
  return shape(x, (t) => clamp01((seconds - t) / 0.8));
}
/** Two reeds that beat against each other, and the bag takes a moment to fill. */
function reed(note: number, rng: Rng): Wave {
  const s = 1.5;
  const f = midi(note);
  const x = saw((t) => f * 0.994 * (1 - 0.02 * Math.exp(-t / 0.06)), s, rng());
  mix(x, saw((t) => f * 1.006 * (1 - 0.02 * Math.exp(-t / 0.08)), s, rng()), 0, 0.9);
  const y = filter(filter(x, 'low', 1500), 'band', 700, 0.45);
  mix(y, filter(hiss(s, rng), 'band', 900, 1), 0, 0.06);
  return shape(y, (t) => Math.min(1, t / 0.07) * (0.8 + 0.2 * Math.sin(t * 11)) * clamp01((s - t) / 0.9));
}
/** One pipe of a fairground organ. */
function organ(note: number, rng: Rng): Wave {
  const s = 0.9;
  const f = midi(note);
  const x = tone((t) => f * (1 + 0.008 * Math.sin(t * 36) - 0.025 * Math.exp(-t / 0.02)), s, [1, 0.34, 0.26, 0.06, 0.05]);
  mix(x, filter(hiss(s, rng), 'band', f * 2, 4), 0, 0.16);
  return filter(shape(x, (t) => Math.min(1, t / 0.018) * clamp01((s - t) / 0.55)), 'low', 3600);
}
/** What a hollow in a boulder does to a voice: a few short boxy echoes and a rumble. */
function hollow(x: Wave): Wave {
  const y = blank(x.length / RATE);
  for (const [ms, g] of [[4.3, 0.6], [9.1, 0.45], [15.7, 0.32], [23.9, 0.2]]) mix(y, x, ms / 1000, g);
  return mix(x, filter(filter(y, 'low', 900), 'high', 90), 0, 0.9);
}
/** One held note of a low choir: three throats that never quite agree. */
function voices(note: number, vowel: Vowel, seconds: number, rng: Rng): Wave {
  const x = blank(seconds);
  for (const [by, size, late] of [[1, 0.8, 0], [0.9955, 0.72, 0.03], [1.005, 0.88, 0.055]]) {
    const f = midi(note) * by;
    const w = rng() * 6;
    mix(x, level(sing({ rng, seconds: seconds - late, size, breath: 0.14, rough: 0.12, pitch: (t) => f * (1 - 0.03 * Math.exp(-t / 0.05)) * (1 + 0.004 * Math.sin(t * 24 + w)), mouth: [[0, 'm'], [0.14, vowel], [seconds, vowel]], loud: 1 })), late, 0.5);
  }
  return shape(hollow(filter(x, 'low', 2600)), (t) => Math.min(1, t / 0.11) ** 1.3 * clamp01((seconds - t) / (seconds * 0.5)));
}

/** A whole breath on a low bamboo flute. `step` is seconds, `slow` lets the last note sink. */
export interface FluteLine { step: number; slow?: number; notes: readonly (readonly [at: number, note: number, long: number, strong?: number])[] }
/** It slides from note to note, because a flute made of separate notes sounds like a toy. So each phrase is a sound of its own. */
export function flute({ step, notes, slow = 0 }: FluteLine, rng: Rng): Wave {
  const last = notes[notes.length - 1];
  if (!last) throw new Error('flute() needs at least one note.');
  const seconds = (last[0] + last[2]) * step + 0.35;
  const n = notes.map(([at, note, long, strong = 1], i) => ({ hertz: midi(note), from: at * step + (i === 0 ? 0.02 : between(rng, 0, 0.03)), to: (at + long) * step, strong, joined: i > 0 && notes[i - 1][0] + notes[i - 1][2] >= at }));
  const x = blank(seconds);
  const air = filter(filter(hiss(seconds, rng), 'high', 380), 'low', 5400);
  let phase = 0;
  let loud = 0;
  let pitch = n[0].hertz * 0.955;
  let k = 0;
  const wander = rng() * 6;
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    while (k + 1 < n.length && t >= n[k + 1].from) { k++; if (!n[k].joined) pitch = n[k].hertz * 0.965; }
    const at = n[k];
    const age = t - at.from;
    const inside = age >= 0 && t < at.to;
    // It leans in from below, holds, then lets the breath go.
    const want = inside ? at.strong * (0.72 + 0.28 * Math.sin(Math.PI * clamp01(age / (at.to - at.from)) ** 0.8)) : 0;
    loud += (want - loud) * (want > loud ? 0.0011 : 0.0005);
    pitch += (at.hertz - pitch) * (at.joined ? 0.0009 : 0.0006);
    const deep = clamp01((age - 0.28) / 0.6);
    const shake = Math.sin(t * (28.5 + 2 * Math.sin(t * 0.9 + wander)));
    const f = pitch * (1 + 0.0065 * deep * shake + 0.0012 * Math.sin(t * 5.1 + wander)) * (1 - slow * clamp01((t - last[0] * step) / (last[2] * step)) ** 2);
    phase += f / RATE;
    const p = phase * Math.PI * 2;
    const v = loud * (1 + 0.1 * deep * shake);
    const chiff = inside ? Math.exp(-age / 0.035) : 0;
    x[i] = v * (Math.sin(p) + 0.3 * v * Math.sin(2 * p + 0.4) + 0.13 * v * v * Math.sin(3 * p + 1) + 0.03 * v * Math.sin(4 * p)) + air[i] * (0.13 * v + 0.35 * chiff * at.strong);
  }
  return filter(x, 'low', 5600, 0.6);
}

/** A few low notes that breathe, for ever. Every part goes round a whole number of times, so the loop has no seam. */
export function mist(notes: readonly (readonly [note: number, strong: number])[], rng: Rng, long = 12): Wave {
  const x = blank(long);
  for (const [note, strong] of notes) for (let v = 0; v < 3; v++) {
    const f = Math.round(midi(note) * long + (v - 1) * 3) / long;
    const swing = 1 + Math.floor(rng() * 3);
    const [a, b, c] = [rng() * 6.28, rng() * 6.28, rng() * 6.28];
    // Four steady sines. Each turns by a fixed step and is set right again five hundred times a second: a tenth of the work of asking for them.
    const speed = [(6.283185307 * swing) / long, 6.283185307 * f, 12.566370614 * f, 18.849555922 * f];
    const from = [a, b, c, 0];
    const [turnS, turnC, S, C] = [speed.map((w) => Math.sin(w / RATE)), speed.map((w) => Math.cos(w / RATE)), new Float64Array(4), new Float64Array(4)];
    for (let i = 0; i < x.length; i += 64) {
      for (let k = 0; k < 4; k++) { const p = (speed[k] * i) / RATE + from[k]; S[k] = Math.sin(p); C[k] = Math.cos(p); }
      for (let j = i; j < i + 64 && j < x.length; j++) {
        x[j] += strong * (0.55 + 0.45 * S[0]) * (S[1] + 0.22 * S[2] + 0.06 * S[3]);
        for (let k = 0; k < 4; k++) { const s = S[k] * turnC[k] + C[k] * turnS[k]; C[k] = C[k] * turnC[k] - S[k] * turnS[k]; S[k] = s; }
      }
    }
  }
  return mix(level(x), level(looped(filter(pink(long + 2, rng), 'band', 330, 1.1), 2)), 0, 0.16);
}

const each = (kind: string, notes: number[], lufs: number, make: (note: number, rng: Rng) => Wave) => Object.fromEntries(notes.map((n): [string, MadeSound] => [`${kind}-${n}`, { lufs, bus: 'music', make: (rng) => make(n, rng) }]));
const one = (lufs: number, make: (rng: Rng) => Wave): MadeSound => ({ lufs, takes: 2, bus: 'music', make });

/** Everything `Band` can play. Notes are MIDI numbers; what lies between two of them is bent from the nearer. */
export const INSTRUMENTS: Record<string, MadeSound> = {
  ...each('wood', [38, 42, 46, 50, 54, 58, 62, 66, 70, 74, 78], -20, wood),
  ...each('bass', [26, 32, 38, 44], -20, bass),
  ...each('tine', [51, 57, 62, 68, 74, 80, 86], -21, tine),
  ...each('piano', [38, 45, 52, 59, 66, 73, 80], -21, piano),
  ...each('shell', [38, 44, 50], -20, (n, rng) => shell(n, 1.7, rng)),
  ...each('reed', [44, 50, 56], -21, reed),
  ...each('organ', [62, 68, 74, 80], -22, organ),
  ...each('choir', [45, 50, 56, 62], -21, (n, rng) => voices(n, n > 52 ? 'o' : 'u', 1.9, rng)),
  'log-low': one(-22, (rng) => log(146.8 * between(rng, 0.99, 1.01), rng)),
  'log-high': one(-22, (rng) => log(207.7 * between(rng, 0.99, 1.01), rng)),
  'skin-deep': one(-20, (rng) => drive(level(skin(62, 0.9, rng, 0.4)), 1.3)),
  'skin-low': one(-20, (rng) => skin(84, 0.55, rng, 0.25)),
  'skin-mid': one(-20, (rng) => skin(124, 0.36, rng, 0.3)),
  slap: one(-22, (rng) => blend(0.22, [skin(196, 0.16, rng, 0.2)], [thud(rng, 420, 2100, 0.05), 0, 0.55])),
  seeds: one(-24, (rng) => shape(filter(filter(hiss(0.11, rng), 'high', 5200), 'low', 9500), swell(0.045, 0.11, 1.5))),
  gong: { lufs: -19, bus: 'music', make: (rng) => gong(98, 3.6, rng, 0.5) },
  sigh: { lufs: -22, bus: 'music', make: (rng) => choir([50, 57, 62], 4, rng, 'u', { rise: 1.2, fall: 1.8 }) },
  /** Loops for the ground a piece stands on: at peace, and with the wrong note in it. */
  mist: { lufs: -24, loop: true, bus: 'music', make: (rng) => mist([[38, 1], [45, 0.5], [50, 0.35], [53, 0.12]], rng) },
  'mist-dark': { lufs: -24, loop: true, bus: 'music', make: (rng) => mist([[38, 1], [44, 0.6], [50, 0.3], [51, 0.16]], rng) },
};
/** Some of the band, for a bank that does not need all of it: `serve({ ...PRESETS, ...instruments('wood', 'bass', 'skin') })`. */
export function instruments(...kinds: string[]): Record<string, MadeSound> {
  const chosen = Object.fromEntries(Object.entries(INSTRUMENTS).filter(([name]) => kinds.some((k) => name === k || name.startsWith(`${k}-`))));
  for (const k of kinds) if (!Object.keys(chosen).some((n) => n === k || n.startsWith(`${k}-`))) throw new Error(`There is no instrument "${k}". There are: ${[...new Set(Object.keys(INSTRUMENTS).map((n) => n.replace(/-\d+$/, '')))].join(', ')}.`);
  return chosen;
}
