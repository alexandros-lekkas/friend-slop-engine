// The engine's plugin does the hosting side: offline play, headers, the icon, and introducing friends to each other in dev.
// Options: party (multiplayer), offline ({ skip: /\.mp4$/ }), policy ({ connect: ['https://…'] } for other servers).
import { defineConfig } from 'vite';
import { engine } from 'friend-slop-engine/vite';

export default defineConfig({ plugins: [engine({ party: true })] });
