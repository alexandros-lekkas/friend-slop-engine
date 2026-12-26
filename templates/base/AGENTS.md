# {{title}}

A browser game: Three.js, TypeScript and Vite on the engine `three-speedrun`. Its guide is `node_modules/three-speedrun/docs/guide.md`, and every type in it has comments.

## Where things go

| File | What belongs there |
|---|---|
| `src/rules.ts` | The game itself: world, players, what counts, when it ends. No page, no Three.js, no clock. Tested in `test/`. |
| `src/world.ts` | Where things stand, and what bodies bump into. Numbers only. |
| `src/garden.ts` | The shapes of what stands still, built with `Kit`. |
| `src/figure.ts` | A player's body and how it moves. |
| `src/view.ts` | Everything seen: light, sky, camera, people, sparkle. Reads the session, never changes it. |
| `src/sounds.worker.ts`, `src/sounds.ts` | How sounds are made, and when they are heard. |
| `src/main.ts` | Puts the parts together: keys, menu, clock, numbers on the screen. |
| `src/start.ts` | How a game begins. |

A new thing in the game usually means: a rule and a test, then its shape, then its sound.

## Commands

- `npm run dev`, `npm test`, `npm run build` (checks types too), `npm run preview`.
- `npx speedrun look`: goes to every viewpoint in Chrome, saves pictures in `.shots`, prints frame rate, draw calls and errors, and fails on an error. `--phone`, `--quality low`, `--shots gate`, `--built` (the build, under its live headers), `--json`.
- `npx speedrun bench --without still`: what a part of the engine is worth here.
- `npx speedrun add party` or `add cloudflare`: multiplayer, hosting. It never overwrites a file you changed.

## How to check work

1. Rules: `npm test`.
2. Pictures: `npx speedrun look`, and then **open the pictures** and look at them. Add a viewpoint to `shots` in `src/main.ts` for whatever is new.
3. Before release: `look --built`, `look --phone` and `look --quality low`.

With `?test` in the address, `window.engine` has `stage`, `controls`, `session` and `shots`, and keys work without a mouse lock. Times from a busy machine or without a graphics card say nothing; draw calls and triangles always count.

## Performance

- What never moves goes through `stage.still(root)`: it merges, instances and hides. Place many copies with `clone()`, which shares the shape. Do not move or change them afterwards.
- Many alike things that move (cars, walkers, stars) are a `Herd`, not a mesh each. Sparks and drops are `Particles`.
- No light, shadow or material is added, removed or hidden after loading: every shader would be made anew and the picture stops. Lamps are `glow` material and bloom. Build what may come later before `stage.warm` and set `visible`.
- Nothing is made in `frame` or `tick`: no `new`, no arrays, no closures for each picture. Keep vectors and matrices and write into them.
- Touch the page only when a value has changed.
- `stage.quality.now` says how far and how much to draw (`reach`, `density`, `few`). Respect it in what you add.
- A quarter to a half million triangles and under 200 draw calls are plenty.

## Rules of the rules

- `step` runs 60 times a second. Only `drive` moves a player, through the one function that `predict` uses too, and without `Math.random`: with friends the guest's browser runs it as well.
- The world is plain JSON. Write moments (`until: clock + 5`), not countdowns.
- What happens once is an event (sound, sparks). What stays true is in the world.
- In `world.ts` take luck from `rng(seed)`, so every browser builds the same place.

## On the screen

As few words as possible, one accent colour (`--ui-accent`), inline SVG for icons, room for a phone's corners.
