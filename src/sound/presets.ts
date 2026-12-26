/**
 * Ready sounds, so a new game has sound at once. Each is a function that gives a recipe: `serve({ ...PRESETS, thud: preset.land({ heavy: 0.8 }) })`.
 * They were judged by numbers (loudness, spectrum, length, clean ends), not by anybody's ears.
 */
import type { MadeSound } from './bank.ts';
import { RATE, between, blank, blend, drive, filter, hiss, impulse, level, line, looped, mix, pink, pluck, shape, sing, specks, strike, swell, tone, type Rng, type Wave } from './dsp.ts';
import { CRATE, PLATE, band, bubble, cloth, contact, creak, grunt, higher, jitter, puff, splash, step, thump, whoosh, xylo, type Ground, type Mode } from './stuff.ts';

/** Whatever is given here goes over what the preset says, such as `{ near: 8, takes: 2 }`. */
type Own = Partial<Omit<MadeSound, 'make'>>;
type Maker<O = object> = (o?: O & Own) => MadeSound;
const recipe = (base: MadeSound, { lufs, takes, near, far, loop, bus, rank, all, dull, rare }: Own = {}): MadeSound => {
  const own = Object.fromEntries(Object.entries({ lufs, takes, near, far, loop, bus, rank, all, dull, rare }).filter(([, v]) => v !== undefined));
  return { ...base, ...own };
};
/** A quiet sound of the interface. */
const ui = { bus: 'ui', rank: 0, takes: 2 } as const;

/** Slow changes in a loop go round a whole number of times, so it has no seam. `turns` in the whole length. */
const sway = (long: number, turns: number, at = 0) => (t: number) => Math.sin((t / long) * Math.PI * 2 * turns + at);

export const preset = {
  /** One step. `heavy`: a boot you hear coming, not a shoe. */
  step: ((o = {}) => {
    const { ground = 'dirt', heavy = false } = o;
    return recipe({ rank: 0, lufs: heavy ? -20 : ground === 'water' ? -29 : ground === 'mud' ? -30 : ground === 'sand' ? -36 : -32, takes: heavy ? 4 : 8, near: heavy ? 7 : 2.2, far: heavy ? 58 : 24, make: (rng) => (heavy ? boot(ground, rng) : step(ground, rng, false)) }, o);
  }) as Maker<{ ground?: Ground; heavy?: boolean }>,

  /** Cloth and a breath of effort. `voice`: how much of a voice is in it, `pitch` in hertz. */
  jump: ((o = {}) => {
    const { voice = 0.4, pitch = 270 } = o;
    return recipe({ lufs: -31, takes: 3, near: 2.5, far: 18, make: (rng) => blend(0.3, [level(cloth(rng, 0.26, 2)), 0, 0.7], [level(whoosh(rng, 0.2, 260, 900, 1)), 0, 0.3], ...(voice ? [[grunt(rng, 0.13, between(rng, pitch * 0.93, pitch * 1.07), pitch * 1.3, 'u', 'a'), 0, voice] as [Wave, number, number]] : [])) }, o);
  }) as Maker<{ voice?: number; pitch?: number }>,
  /** Coming down. `heavy` from 0, a hop, to 1, a fall that hurts. */
  land: ((o = {}) => {
    const { heavy = 0.2 } = o;
    return recipe({ lufs: -29 + 9 * heavy, takes: 3, near: 3, far: 26 + 12 * heavy, make: (rng) => blend(0.4 + 0.3 * heavy, [thump(140 - 20 * heavy, 62 - 18 * heavy, 0.16 + 0.14 * heavy), 0, 1], [level(cloth(rng, 0.26 + 0.18 * heavy, 2)), 0.01, 0.3], [level(contact('dirt', rng, heavy > 0.5)), 0, 0.6], [level(puff(rng, 90, 900, 0.004, 0.16)), 0, 0.5 * heavy]) }, o);
  }) as Maker<{ heavy?: number }>,

  /** You have got something: two or three bright wooden notes. `notes` are MIDI numbers, `beat` the seconds between them. */
  pickup: ((o = {}) => {
    const { notes = [74, 81], beat = 0.07 } = o;
    return recipe({ rank: 0, lufs: -25, near: 4, far: 20, make: (rng) => {
      const x = blank(beat * notes.length + 0.55);
      notes.forEach((n, i) => mix(x, xylo(n, 0.55, rng), i * beat, i === notes.length - 1 ? 1 : 0.7));
      return x;
    } }, o);
  }) as Maker<{ notes?: number[]; beat?: number }>,
  /** A coin or a key: thin metal that sings. `size` 1 is a coin, larger is lower. */
  coin: ((o = {}) => {
    const { size = 1 } = o;
    return recipe({ lufs: -25, takes: 3, near: 4, far: 26, make: (rng) => blend(0.8, [strike(jitter(rng, higher(PLATE, 3.1 / size, 0.7), 0.01), 0.75, 0.0003)], [strike(jitter(rng, higher(PLATE, 3.2 / size, 0.4), 0.01), 0.5, 0.0003), 0.07, 0.5]) }, o);
  }) as Maker<{ size?: number }>,

  /** A button pressed: small, dry and wooden. */
  click: ((o = {}) => {
    const { pitch = 523 } = o;
    return recipe({ ...ui, lufs: -29, make: (rng) => blend(0.16, [strike(jitter(rng, [[pitch, 1, 0.09], [pitch * 3, 0.3, 0.05], [pitch * 6.18, 0.1, 0.03]], 0.01), 0.15, 0.0008)], [puff(rng, 700, 3000, 0.001, 0.015), 0, 0.2]) }, o);
  }) as Maker<{ pitch?: number }>,
  /** The mouse comes over a button: hardly there. */
  hover: ((o) => recipe({ ...ui, lufs: -41, make: (rng) => strike(jitter(rng, [[1180, 1, 0.03], [2700, 0.2, 0.02]]), 0.06, 0.0015) }, o)) as Maker,
  /** It cannot be done: two dull knocks that sink. */
  refuse: ((o) => recipe({ ...ui, lufs: -28, make: (rng) => blend(0.34, [strike(jitter(rng, [[262, 1, 0.1], [610, 0.4, 0.05]], 0.01), 0.15, 0.001)], [strike(jitter(rng, [[196, 1, 0.14], [470, 0.4, 0.06]], 0.01), 0.2, 0.001), 0.11, 1]) }, o)) as Maker,

  /** A blow. `hard` from 0, a shove, to 1. `what` was hit: a body, or something hollow of wood or metal. */
  hit: ((o = {}) => {
    const { hard = 0.5, what = 'body' } = o;
    const modes = what === 'metal' ? PLATE.map(([f, g, t]): Mode => [f * 0.55, g, t * 0.8]) : CRATE;
    return recipe({ lufs: -24 + 7 * hard, takes: 4, near: 4, far: 34 + 14 * hard, make: (rng) => {
      const x = blank(what === 'metal' ? 0.9 : 0.5);
      mix(x, thump(190, 55, 0.14 + 0.08 * hard, 0.03), 0, 0.9);
      mix(x, level(puff(rng, 500, 2600, 0.0012, 0.05)), 0, 0.5 + 0.4 * hard);
      mix(x, level(puff(rng, 160, 900, 0.002, 0.1)), 0.004, 0.5);
      if (what !== 'body') mix(x, level(strike(jitter(rng, modes, 0.06), what === 'metal' ? 0.85 : 0.4, 0.0006)), 0, 0.9);
      return drive(x, 1 + hard);
    } }, o);
  }) as Maker<{ hard?: number; what?: 'body' | 'wood' | 'metal' }>,
  /** Something swung or thrown past you. `long` in seconds, `low` and `high` where the air sings, in hertz. */
  whoosh: ((o = {}) => {
    const { long = 0.26, low = 400, high = 1900 } = o;
    return recipe({ lufs: -27, takes: 4, near: 3, far: 22, make: (rng) => whoosh(rng, long, low, between(rng, 0.85, 1.15) * high, 1.3) }, o);
  }) as Maker<{ long?: number; low?: number; high?: number }>,

  /** A door: the hinge, the leaf in its frame, the latch. `creaky` from 0 to 1. `open`: the other way round. */
  door: ((o = {}) => {
    const { creaky = 0.5, open = false } = o;
    return recipe({ lufs: -23, takes: 2, near: 4, far: 30, make: (rng) => {
      const swing = 0.35 + 0.75 * creaky;
      const x = blank(swing + 0.6);
      const latch = (t: number, g: number) => { for (const [at, f] of [[0, 1], [0.05, 0.86]]) mix(x, strike(jitter(rng, [[2380 * f, 1, 0.014], [3910 * f, 0.6, 0.01], [760 * f, 0.7, 0.03]]), 0.08, 0.0003), t + at, g); };
      const from = open ? 0.12 : 0;
      if (creaky > 0) mix(x, creak(rng, swing, 26, 40 + 70 * creaky, 1.5), from, 0.45 * creaky);
      mix(x, level(whoosh(rng, swing, 120, 500, 0.8, open ? 0.3 : 0.85)), from, 0.14);
      if (open) { latch(0, 0.5); return x; }
      mix(x, thump(118, 62, 0.16), swing, 1);
      mix(x, level(strike(jitter(rng, CRATE), 0.3, 0.001)), swing, 0.6);
      mix(x, level(puff(rng, 250, 1400, 0.001, 0.05)), swing, 0.5);
      latch(swing + 0.03, 0.35);
      return x;
    } }, o);
  }) as Maker<{ creaky?: number; open?: boolean }>,

  /** It breaks: a crack, then pieces that ring and come to rest. `what`: a window, or a plate of china. */
  smash: ((o = {}) => {
    const { what = 'glass', pieces = what === 'glass' ? 34 : 16 } = o;
    const glass = what === 'glass';
    return recipe({ lufs: -19, takes: 3, near: 5, far: 46, make: (rng) => {
      const x = blank(glass ? 1.5 : 1.1);
      mix(x, level(puff(rng, glass ? 1400 : 700, 7500, 0.0006, 0.06)), 0, 0.9);
      mix(x, thump(glass ? 260 : 210, 110, 0.05), 0, 0.5);
      const shard = (size: number): Mode[] => { const f = (glass ? 2300 : 1250) / size; return [[f, 1, 0.09 * size], [f * 1.57, 0.7, 0.06 * size], [f * 2.31, 0.5, 0.04 * size]]; };
      mix(x, level(strike(jitter(rng, shard(1.7), 0.1), 0.4, 0.0003)), 0, 0.7);
      for (let i = 0; i < pieces; i++) {
        // Most of them fall in the first third of a second, and the small ones hop.
        const t = 0.02 + (glass ? 1.05 : 0.7) * rng() ** 1.9;
        mix(x, strike(jitter(rng, shard(between(rng, 0.45, 1.5)), 0.12), 0.25, 0.0002), t, between(rng, 0.08, 0.5) * (1 - 0.55 * t));
      }
      return mix(x, level(shape(band(specks(0.8, 900, rng, 2.4), 2600, 9500), pluck(0.01, 0.8))), 0.02, 0.25);
    } }, o);
  }) as Maker<{ what?: 'glass' | 'plate'; pieces?: number }>,

  /** A bang with a body, and what comes down after it. `size` 1 is a barrel of powder. */
  explosion: ((o = {}) => {
    const { size = 1 } = o;
    return recipe({ lufs: -13, takes: 2, near: 10, far: 120, make: (rng) => {
      const long = 1.1 + 1.1 * size;
      const x = blank(long);
      mix(x, level(puff(rng, 60, 6000, 0.0008, 0.12)), 0, 1);
      mix(x, thump(150, 34 + 14 / size, 0.5 + 0.3 * size, 0.05), 0, 1.2);
      mix(x, level(shape(filter(pink(long, rng), 'low', line([0, 3800], [0.12, 1300], [long, 160])), pluck(0.004, long * 0.9))), 0, 1.1);
      mix(x, level(shape(band(specks(long, line([0, 700], [long, 30]), rng, 2.5), 400, 4200), pluck(0.12, long))), 0.08, 0.3);
      return drive(level(x), 2.2);
    } }, o);
  }) as Maker<{ size?: number }>,
  /** Something falls into water. `big` from 0 to 1. */
  splash: ((o = {}) => {
    const { big = 0.4 } = o;
    return recipe({ lufs: -27 + 8 * big, takes: 3, near: 4, far: 30 + 20 * big, make: (rng) => blend(0.7 + 0.7 * big, [splash(rng, 0.6 + 0.7 * big, big)], [thump(150 - 40 * big, 60, 0.1 + 0.1 * big), 0, 0.3 + 0.5 * big], [bubble(300, 0.12), 0.05, 0.3]) }, o);
  }) as Maker<{ big?: number }>,

  /** People who are glad: many throats, each with its own cry, and hands. `people` 4 to 30, `long` in seconds. */
  cheer: ((o = {}) => {
    const { people = 14, long = 2.6 } = o;
    return recipe({ lufs: -21, near: 8, far: 70, make: (rng) => {
      const x = blank(long);
      for (let i = 0; i < people; i++) {
        const late = rng() ** 1.5 * 0.35;
        const s = Math.max(0.4, (long - late) * between(rng, 0.6, 0.95));
        // Women, men and children, up at once and then down for as long as the breath lasts.
        const f = [between(rng, 150, 230), between(rng, 270, 400), between(rng, 380, 520)][i % 3];
        const v = between(rng, 4.5, 7);
        mix(x, level(sing({ rng, seconds: s, size: [0.95, 1.12, 1.3][i % 3], breath: 0.22, rough: between(rng, 0.2, 0.6), pitch: (t) => f * (1 + 0.35 * Math.min(1, t / 0.18) - 0.3 * (t / s) + 0.02 * Math.sin(t * v * 6.28)), mouth: i % 2 ? [[0, 'i'], [0.12, 'e'], [s, 'a']] : [[0, 'u'], [0.15, 'o'], [s, 'u']], loud: swell(0.16, s, 1.1) })), late, between(rng, 0.25, 0.8));
      }
      const claps = blank(long);
      for (let i = 0; i < people; i++) { const gap = between(rng, 0.17, 0.27); const f = between(rng, 800, 1700); for (let t = rng() * 0.6; t < long - 0.1; t += gap * between(rng, 0.92, 1.08)) mix(claps, puff(rng, f * 0.7, f * 2.2, 0.001, 0.02), t, between(rng, 0.3, 1) * (1 - (t / long) ** 2)); }
      mix(level(x), level(claps), 0, 0.4);
      // They all run out of breath in the end.
      return shape(x, line([0, 1], [long * 0.7, 1], [long, 0]));
    } }, o);
  }) as Maker<{ people?: number; long?: number }>,

  // --- What never stops: play them with `sound.bed(name)`, or at a place ---

  /** Wind in gusts. `howl` from 0, open country, to 1, gaps and doorways that hum. */
  wind: ((o = {}) => {
    const { howl = 0.2 } = o;
    return recipe({ rank: 2, lufs: -31, takes: 2, all: true, loop: true, bus: 'world', near: 10, far: 50, make: (rng, k) => {
      const long = 12 + k;
      const x = blank(long + 1);
      const blow = (t: number) => 0.5 + 0.27 * sway(long, 2, k)(t) + 0.2 * sway(long, 3, 2)(t);
      mix(x, shape(filter(pink(long + 1, rng), 'band', (t) => 260 + 420 * blow(t), 0.6), (t) => 0.25 + blow(t)), 0, 1);
      mix(x, shape(band(hiss(long + 1, rng), 1800, 5200), (t) => blow(t) ** 2), 0, 0.05);
      if (howl > 0) for (const [f, q, g] of [[212, 14, 1], [345, 18, 0.8], [598, 24, 0.4]]) mix(x, shape(filter(pink(long + 1, rng), 'band', (t) => f * (0.88 + 0.26 * blow(t)), q), (t) => 0.2 + 0.8 * Math.max(0, blow(t)) ** 1.6), 0, g * 2.6 * howl);
      return looped(x, 1);
    } }, o);
  }) as Maker<{ howl?: number }>,
  /** Waves on a beach: each builds, breaks, and drains back over the sand. The two takes are two beaches, one for each ear. `rough` from 0 to 1. */
  sea: ((o = {}) => {
    const { rough = 0.4 } = o;
    return recipe({ rank: 2, lufs: -30, takes: 2, all: true, loop: true, bus: 'world', near: 12, far: 90, make: (rng, k) => {
      const long = k ? 13.4 : 14.1;
      const waves = k ? [[1.3, 0.75, 5.6], [6.8, 1, 6.2]] : [[0.4, 1, 6.2], [7, 0.72, 6.4]];
      const wave = (t: number, up: number, down: number) => waves.reduce((s, [t0, g, w]) => { const u = (t - t0) / w; return s + (u <= 0 || u >= 1 ? 0 : g * (u < up ? Math.sin((u / up) * Math.PI * 0.5) ** 2 : Math.exp(-(u - up) * down) * (1 - u) ** 0.5)); }, 0);
      const x = blank(long);
      mix(x, shape(filter(pink(long, rng), 'low', 260), (t) => 0.2 + 0.4 * rough + wave(t, 0.34, 3)), 0, 0.4 + 0.4 * rough);
      mix(x, shape(band(pink(long, rng), 200, 1400), (t) => 0.1 + 0.2 * rough + wave(t - 0.2, 0.36, 3.6)), 0, 0.75);
      mix(x, shape(band(hiss(long, rng), 1400, 5200), (t) => 0.02 + wave(t - 0.55, 0.36, 1.8) ** 1.5), 0, 0.6);
      return looped(x, 1);
    } }, o);
  }) as Maker<{ rough?: number }>,
  /** Rain all round: countless fine drops over a soft wash, and heavier ones near by. `heavy` from 0 to 1. */
  rain: ((o = {}) => {
    const { heavy = 0.4 } = o;
    return recipe({ rank: 2, lufs: -30 + 6 * heavy, takes: 2, all: true, loop: true, bus: 'world', near: 10, far: 50, make: (rng, k) => {
      const long = 6 + 0.7 * k;
      const x = blank(long);
      mix(x, level(filter(filter(pink(long, rng), 'high', 900 - 500 * heavy, 0.7), 'low', 7000)), 0, 0.5);
      mix(x, level(band(specks(long, 2600, rng, 3), 1200, 8000)), 0, 0.35);
      const drop = blank(long);
      for (let t = rng() * 0.02; t < long - 0.02; t += -Math.log(1 - rng()) / (60 + 200 * heavy)) mix(drop, puff(rng, 1500, 3400, 0.0004, between(rng, 0.004, 0.012)), t, rng() ** 1.5);
      return looped(mix(x, level(drop), 0, 0.3 + 0.4 * heavy), 0.5);
    } }, o);
  }) as Maker<{ heavy?: number }>,
  /** A strike `away` metres off: near it tears, far off it only rolls. Play it away / 343 seconds after the light. */
  thunder: ((o = {}) => {
    const { away = 1200 } = o;
    const near = 1 - Math.min(1, Math.max(0, (away - 300) / 2700));
    return recipe({ rank: 2, lufs: -28 + 13 * near, takes: 2, bus: 'world', make: (rng) => {
      const long = 7.5 - 2 * near;
      const rolls = Array.from({ length: 3 + Math.floor(rng() * 4) }, (_, k) => [k ? 0.55 * long * rng() : 0.1 * rng(), between(rng, 0.25, 1.05), k ? between(rng, 0.35, 1) : 0.7]);
      const rise = 0.01 + 0.5 * (1 - near);
      const x = shape(filter(filter(pink(long, rng), 'low', line([0, 500 + 2000 * near], [long * 0.6, 260])), 'high', 45), (t) => (0.5 * Math.exp(-t / (long / 4)) + rolls.reduce((s, [at, wide, g]) => s + g * Math.exp(-(((t - at) / wide) ** 2)), 0) * Math.exp(-t / (long / 2.4))) * Math.min(1, t / rise) * Math.min(1, (long - t) / (long * 0.28)));
      level(x);
      if (near > 0.15) for (let k = 0; k < 30; k++) { const t = 0.32 * (k / 30) ** 1.8; mix(x, puff(rng, 400, 4000, 0.0005, between(rng, 0.004, 0.02)), t, near * between(rng, 0.5, 1.4)); }
      return x;
    } }, o);
  }) as Maker<{ away?: number }>,
  /** A fire that crackles. */
  fire: ((o) => recipe({ rank: 2, lufs: -27, near: 3.5, far: 26, loop: true, make: (rng) => {
    const x = shape(filter(pink(6.6, rng), 'band', 210, 0.6), (t) => 0.8 + 0.2 * Math.sin(t * 7.1) * Math.sin(t * 2.3));
    // Pops, rounded off: a lone sharp one would sound like a fault.
    mix(x, drive(filter(specks(6.6, 18, rng, 3), 'band', 2400, 0.9), 3), 0, 0.5);
    // Now and then a knot in the wood goes off three times.
    for (let i = 0; i < 30; i++) { const t = between(rng, 0, 5.7); for (let k = 0; k < (i % 7 ? 1 : 3); k++) mix(x, puff(rng, 700, 5200, 0.0008, between(rng, 0.008, 0.04)), t + k * between(rng, 0.05, 0.09), between(rng, 0.6, 2.6)); }
    mix(x, band(hiss(6.6, rng), 2500, 6000), 0, 0.03);
    return looped(x, 0.6);
  } }, o)) as Maker,
  /** Falling water, or a brook. `size` 0 is a brook that is mostly bubbles, 1 a waterfall. */
  water: ((o = {}) => {
    const { size = 0.3 } = o;
    return recipe({ rank: 2, lufs: -34 + 8 * size, near: 4 + 6 * size, far: 24 + 36 * size, loop: true, make: (rng) => {
      const x = shape(band(pink(7.6, rng), 500 - 340 * size, 3200 + 2000 * size), 0.12 + 0.88 * size);
      for (let i = 0; i < 420 - 340 * size; i++) mix(x, bubble(between(rng, 480 - 280 * size, 1900 - 1200 * size), between(rng, 0.015, 0.05 + 0.05 * size)), between(rng, 0, 7.4), between(rng, 0.03, 0.18));
      return looped(x, 0.6);
    } }, o);
  }) as Maker<{ size?: number }>,
  /** Crickets on a warm night, each at its own pitch and pace. */
  crickets: ((o) => recipe({ rank: 2, lufs: -36, takes: 2, all: true, loop: true, bus: 'world', make: (rng) => {
    const x = blank(9.6);
    for (let c = 0; c < 6; c++) {
      const f = between(rng, 2600, 5200);
      const near = between(rng, 0.25, 1);
      const pulses = 3 + Math.floor(rng() * 3);
      const rest = between(rng, 0.38, 0.85);
      const chirp = blank(pulses * 0.026 + 0.01);
      for (let p = 0; p < pulses; p++) mix(chirp, shape(tone((t) => f * (1 - t * 0.9), 0.02, [1, 0.06]), swell(0.008, 0.02, 1.3)), p * 0.026, 0.7 + p * 0.1);
      for (let t = rng(); t < 9.4; t += rest * between(rng, 0.93, 1.07)) if (Math.sin(t * 0.55 + c * 1.9) > -0.45) mix(x, chirp, t, near);
    }
    return looped(x, 0.6);
  } }, o)) as Maker,
  /** The echo of a place, for `sound.space`. `long` in seconds, `bright` in hertz, `gap` how far off the walls are, in seconds. */
  echo: ((o = {}) => {
    const { long = 0.8, bright = 4200, gap = 0.003 } = o;
    return recipe({ rank: 0, lufs: -20, takes: 2, all: true, make: (rng) => impulse(rng, long, bright, gap) }, o);
  }) as Maker<{ long?: number; bright?: number; gap?: number }>,
};

/** The thud is squeezed so that it does not push everything else down. The edge above it, all that a laptop can play, stays sharp. */
function boot(ground: Ground, rng: Rng): Wave {
  const x = step(ground, rng, true);
  const edge = filter(x.slice(), 'high', 260);
  const low = x.map((v, i) => v - edge[i]);
  return drive(mix(drive(low, 1.6), edge, 0, 2), 1.3);
}

const GROUND: Ground[] = ['dirt', 'grass', 'sand', 'planks', 'stone', 'water', 'mud'];

/** All of them, under the names a new game plays: `step-grass`, `jump`, `pickup`, `wind` and so on. */
export const PRESETS: Record<string, MadeSound> = {
  click: preset.click(),
  hover: preset.hover(),
  refuse: preset.refuse(),
  'echo-room': preset.echo(),
  'echo-open': preset.echo({ long: 1.5, bright: 2600, gap: 0.012 }),
  ...Object.fromEntries(GROUND.map((ground) => [`step-${ground}`, preset.step({ ground })])),
  jump: preset.jump(),
  land: preset.land(),
  pickup: preset.pickup(),
  win: preset.pickup({ notes: [69, 74, 78, 81], beat: 0.1, lufs: -22, rank: 1 }),
  coin: preset.coin(),
  hit: preset.hit(),
  'hit-wood': preset.hit({ what: 'wood' }),
  'hit-metal': preset.hit({ what: 'metal' }),
  whoosh: preset.whoosh(),
  'door-open': preset.door({ open: true }),
  'door-shut': preset.door({ creaky: 0.2 }),
  'smash-glass': preset.smash(),
  'smash-plate': preset.smash({ what: 'plate' }),
  splash: preset.splash(),
  explosion: preset.explosion(),
  cheer: preset.cheer(),
  fire: preset.fire(),
  wind: preset.wind(),
  sea: preset.sea(),
  rain: preset.rain({ rare: true }),
  thunder: preset.thunder({ rare: true }),
  brook: preset.water({ size: 0, rare: true }),
  waterfall: preset.water({ size: 1, rare: true }),
  crickets: preset.crickets({ rare: true }),
};
/** So many seconds are in a finished wave. */
export const lasts = (x: Wave): number => x.length / RATE;
