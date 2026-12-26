/** Where the sun stands and what colours the sky has, for any hour. No Three.js in here, and everything is continuous, so time can glide. */

export type Time = 'day' | 'golden' | 'dusk' | 'night' | number;
export type Rgb = [number, number, number];
export type Way = [number, number, number];
export interface SkyLook {
  /** 1 mountain air, 3 a clear day, 10 a hazy one. */
  turbidity: number;
  /** 0 none, 0.35 fair weather, 1 a closed grey deck with hardly any sun. */
  clouds: number;
  /** Turns the whole sky, in radians, so that the sun sets where your street ends. */
  turn: number;
  /** Colour of the ground, for the light it throws back up. */
  ground: Rgb;
}
export interface Palette {
  hour: number;
  sun: Way;
  moon: Way;
  /** Where the one light that casts shadows comes from: the sun, the glow it left, or the moon. */
  light: Way;
  color: Rgb;
  power: number;
  zenith: Rgb;
  horizon: Rgb;
  warm: Rgb;
  glow: Rgb;
  ground: Rgb;
  exposure: number;
  /** 0 by day, 1 at night: stars, and lamps if you like. */
  night: number;
  /** Strength of the sun's disc. */
  disc: number;
}

const RAD = Math.PI / 180;
const NAMED = { day: 14.5, golden: 17.85, dusk: 19.15, night: 23 };
export function hourOf(time: Time): number {
  const hour = typeof time === 'number' ? time : NAMED[time];
  if (!Number.isFinite(hour)) throw new Error(`sky: time is 'day', 'golden', 'dusk', 'night' or an hour from 0 to 24, not ${String(time)}`);
  return ((hour % 24) + 24) % 24;
}
/** From one hour to another the short way round the clock. */
export function between(from: number, to: number, share: number): number {
  const way = ((((to - from) % 24) + 36) % 24) - 12;
  return hourOf(from + way * share);
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const step = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix3 = (a: Rgb, b: Rgb, t: number): Rgb => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const lum = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** 40 degrees north in early May: long shadows morning and evening, and never a sun right overhead. */
const LAT = 40 * RAD, TILT = 14 * RAD;
function heaven(hour: number, tilt: number, turn: number): Way {
  const h = (hour - 12) * 15 * RAD;
  const noon = Math.cos(tilt) * Math.cos(h);
  const x = -Math.cos(tilt) * Math.sin(h), y = Math.sin(LAT) * Math.sin(tilt) + Math.cos(LAT) * noon, z = Math.sin(LAT) * noon - Math.cos(LAT) * Math.sin(tilt);
  return [x * Math.cos(turn) + z * Math.sin(turn), y, z * Math.cos(turn) - x * Math.sin(turn)];
}
/** Unit vector to the sun. With `turn` 0 it rises at +x, stands towards +z at noon and sets at -x. */
export const sunWay = (hour: number, turn = 0): Way => heaven(hour, TILT, turn);

/** By height of the sun in degrees: zenith, horizon, horizon below the sun, glow round it, its light, its power, exposure. */
const KEYS: [number, Rgb, Rgb, Rgb, Rgb, Rgb, number, number][] = [
  [-18, [0.0045, 0.008, 0.022], [0.016, 0.025, 0.052], [0.016, 0.025, 0.052], [0, 0, 0], [1, 0.4, 0.25], 0, 2.35],
  [-10, [0.01, 0.018, 0.055], [0.035, 0.05, 0.105], [0.09, 0.07, 0.11], [0.01, 0.005, 0.005], [1, 0.42, 0.3], 0, 2.1],
  [-4, [0.045, 0.075, 0.19], [0.14, 0.16, 0.27], [0.62, 0.27, 0.19], [0.22, 0.09, 0.05], [1, 0.5, 0.4], 0.6, 1.75],
  [1, [0.085, 0.14, 0.32], [0.32, 0.31, 0.4], [1.1, 0.47, 0.2], [0.8, 0.32, 0.1], [1, 0.48, 0.24], 1.9, 1.2],
  [10, [0.09, 0.2, 0.47], [0.47, 0.5, 0.56], [1.05, 0.68, 0.36], [0.9, 0.5, 0.2], [1, 0.68, 0.4], 3.9, 1.05],
  [25, [0.07, 0.24, 0.64], [0.5, 0.66, 0.84], [0.85, 0.78, 0.66], [0.7, 0.54, 0.34], [1, 0.87, 0.7], 4.3, 1],
  [60, [0.055, 0.235, 0.68], [0.48, 0.7, 0.93], [0.7, 0.77, 0.84], [0.6, 0.55, 0.43], [1, 0.95, 0.86], 4.4, 1],
];
const MOONLIGHT: Rgb = [0.55, 0.72, 1];

export function palette(time: Time, look: Partial<SkyLook> = {}): Palette {
  const { turbidity = 3, clouds = 0.35, turn = 0, ground: soil = [0.27, 0.25, 0.2] } = look;
  const hour = hourOf(time);
  const sun = sunWay(hour, turn);
  const up = Math.asin(sun[1]) / RAD;
  let at = 0;
  while (at < KEYS.length - 2 && KEYS[at + 1][0] <= up) at++;
  const [a, b] = [KEYS[at], KEYS[at + 1]];
  const t = Math.min(1, Math.max(0, (up - a[0]) / (b[0] - a[0])));
  let [zenith, horizon, warm, glow] = ([1, 2, 3, 4] as const).map((k) => mix3(a[k], b[k], t));
  let color = mix3(a[5], b[5], t), power = mix(a[6], b[6], t);
  const exposure = mix(a[7], b[7], t);
  const night = 1 - step(-13, -3, up);

  // Dust and damp: the low sky whitens and climbs, and the glow round the sun spreads.
  const dust = Math.min(1, Math.max(-0.3, (turbidity - 3) / 7)), pale: Rgb = [lum(horizon) * 1.02, lum(horizon), lum(horizon) * 0.97];
  zenith = mix3(zenith, pale, 0.4 * dust);
  horizon = mix3(horizon, pale, 0.6 * Math.max(0, dust));
  glow = glow.map((v) => v * (1 + 0.6 * dust)) as Rgb;
  power *= 1 - 0.25 * Math.max(0, dust);

  // The light stays a little above the ground: with a sun right on the horizon every shadow would be endless and nothing lit.
  const low = Math.sin(7 * RAD), lift = sun[1] > low * 2 ? sun[1] : low + (low * step(-low * 3, low * 2, sun[1]));
  const flat = Math.sqrt((1 - lift * lift) / Math.max(1e-6, 1 - sun[1] * sun[1]));
  let light: Way = [sun[0] * flat, lift, sun[2] * flat];
  // The moon takes over at the moment neither of them gives any light, so the shadows never jump.
  const moon = heaven(hour - 21.5 + 12 + (hour < 9.5 ? 24 : 0), 2 * RAD, turn + 0.5);
  if (up < -10) {
    light = [moon[0], Math.max(0.2, moon[1]), moon[2]];
    const n = Math.hypot(...light);
    light = light.map((v) => v / n) as Way;
    color = MOONLIGHT;
    power = 0.62 * step(-10, -15, up);
  }

  // A closed deck takes the sun away and hands part of it back as even grey light.
  const deck = step(0.55, 1, clouds);
  if (deck) {
    const grey = 0.75 * lum(mix3(zenith, horizon, 0.6)) + 0.05 * power * Math.max(0.1, light[1]), low3 = grey * 0.55 + 0.27 * lum(horizon) + 0.02 * power * Math.max(0.1, light[1]);
    zenith = mix3(zenith, [grey * 0.94, grey, grey * 1.09], deck);
    horizon = mix3(horizon, [low3 * 0.97, low3, low3 * 1.05], deck);
    warm = mix3(warm, mix3(horizon, warm, 0.08), deck);
    glow = glow.map((v) => v * (1 - 0.96 * deck)) as Rgb;
    color = mix3(color, [0.95, 0.98, 1], 0.7 * deck);
    power *= 1 - 0.88 * deck;
  }
  const sky = mix3(horizon, zenith, 0.55);
  const bounce = (power * light[1]) / Math.PI;
  const ground = soil.map((v, i) => v * (color[i] * bounce + sky[i])) as Rgb;
  return { hour, sun, moon, light, color, power, zenith, horizon, warm, glow, ground, exposure: exposure * (1 + 0.15 * deck), night, disc: step(-1.5, 0.5, up) * (1 - deck) };
}
