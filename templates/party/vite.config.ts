// The engine's plugin does the hosting side: offline play, headers, the icon, and letting friends meet.
// Options: party (multiplayer), offline ({ skip: /\.mp4$/ }), policy ({ connect: ['https://…'] } for other servers).
import { defineConfig } from 'vite';
import { engine } from 'friend-slop-engine/vite';

import { server } from './src/server.ts';

export default defineConfig({ plugins: [engine({ party: { server } })] });
