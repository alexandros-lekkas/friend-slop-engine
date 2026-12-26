// All sounds, made in code by a worker while the game is already running. Nothing is downloaded.
// Add one: `name: preset.hit({ what: 'wood' })`, or `name: { make: (rng) => … }` out of the tools in friend-slop-engine/sound-worker.
import { PRESETS, preset, serve } from 'friend-slop-engine/sound-worker';

const { click, hover, jump, land, win, refuse } = PRESETS;
serve({
  click, hover, jump, land, win, refuse,
  star: preset.pickup({ lufs: -20 }),
  'step-stone': preset.step({ ground: 'stone' }),
  'step-grass': preset.step({ ground: 'grass' }),
  fountain: preset.water({ size: 0, near: 3, far: 26 }),
  crickets: preset.crickets({ rank: 2 }),
});
