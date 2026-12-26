/** Sound for a game: made in code away from the page, kept for the next visit, and played at places in the world. */
export { Sound, Bed, type Place, type PlayOptions, type Playing, type SoundOptions } from './sound.ts';
export type { About, Bank, Bus, FileSound, Info, MadeSound, Recipe } from './bank.ts';
/** Two ears for sound of your own, like voices from a stream: a Seat for each speaker, one set of ears for all. */
export { HEAD, Seat, ears, type Ears } from './ears.ts';
export { hear, nextTake, type Ear, type Heard, type Spot } from './place.ts';
export { Band, KIT, Score, present, voicing, wander, type BandOptions, type Channel, type Composer, type Note, type Part, type Sheet, type Step, type Tune } from './music.ts';
export { Beat, Gait, nearest, type Going, type Tread } from './gait.ts';
export { Gearbox, Motor, type GearboxOptions, type MotorOptions } from './motor.ts';
/** The tools for making waves. In a worker file take them from `/sound-worker`, which has them all by name. */
export * as dsp from './dsp.ts';
