## With friends

`src/start.ts` opens and joins rooms. Browsers talk to each other directly. `src/server.ts` says how they find each other: with `false` over public relays, so the built files work on any static host; with `true` through `/party`, run by Vite in dev and preview and by the Worker when hosted. `add cloudflare` sets it to `true`.

- **The host decides.** One browser runs `Garden` in `rules.ts`. Guests send keys (`drive`) and acts (`act`) and get the world back. Never decide anything in `view.ts` or `main.ts`.
- **An act may be forged.** Check its shape in `rules.valid`, and in `act` whether this player may do it now.
- **A guest moves at once** with `predict`, and the host corrects it. Both must do exactly the same with the same body and keys. Anything else that changes a player's way (speed, stun) must be in the world, so the guest knows it.
- **The host may leave at any time.** The next one goes on from the world alone with `rules.create(world)`. So nothing that matters is kept outside the world, and `play` in `main.ts` gets a new session.
- **Secrets** (cards, roles) never reach a guest unless `rules.view(world, id)` leaves them in. Hiding them on the screen is not enough. `rules.hears` does the same for events.
- Players who leave stay in the list with `here: false`.
- Old pages stay open after a release: give `Room` a new `version` when the rules or the world change shape.

Check with `npx slop party`: two browsers join, move, the host leaves and the other goes on, and one comes back after a reload. `--crash` kills the host instead. `?test&host` opens a room at once and `?test#CODE` joins it.
