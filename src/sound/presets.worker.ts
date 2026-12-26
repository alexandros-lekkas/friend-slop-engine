/** The worker of a game that has no bank of its own yet: the ready sounds, the instruments, and nothing else. */
import { INSTRUMENTS } from './instruments.ts';
import { PRESETS } from './presets.ts';
import { serve } from './serve.ts';

// Nobody needs a whole band before it plays.
serve({ ...PRESETS, ...Object.fromEntries(Object.entries(INSTRUMENTS).map(([name, r]) => [name, { ...r, rare: true }])) });
