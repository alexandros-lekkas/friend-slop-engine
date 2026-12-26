// The game's Worker. Files are served without it; only /party/*, /log and /board come here (run_worker_first in wrangler.jsonc).
import { serve } from 'three-speedrun/worker';
export { PartyRoom, Desk } from 'three-speedrun/worker';

export default serve({
  party: true, // Rooms for multiplayer.
  relay: false, // Cloudflare TURN. It can cost money: read README.md first.
  log: false, // The anonymous play log, for playlog() from three-speedrun/cloud.
  board: false, // Leaderboards, e.g. { boards: { lap: { best: 'low', min: 20_000 } } }.
});
