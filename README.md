# friend-slop-engine

An extension of [Three.js](https://threejs.org) for making friend-slop: small, silly browser games that friends join by link. Fast to make, and fast to run.

```sh
npx https://github.com/alexandros-lekkas/friend-slop-engine/releases/latest/download/friend-slop-engine.tgz new my-game
cd my-game
npm run dev
```

That is a whole game: a garden at sunset, a player who walks, runs and jumps, a rule to win by, made-up sounds, a pause menu, keyboard, gamepad and touch. Change it into yours.

![The game you start from](docs/start.jpg)

```sh
ENGINE=https://github.com/alexandros-lekkas/friend-slop-engine/releases/latest/download/friend-slop-engine.tgz
npx $ENGINE new my-game --party               # friends join by link
npx $ENGINE new my-game --party --cloudflare  # with a server of your own, also free
```

## What you get

- **Speed.** `stage.still(world)` merges, instances, hides and simplifies everything that does not move. A test town of 7,729 meshes goes from 4,349 draw calls to 100. Resolution, shadows and distance follow what the machine can do.
- **No stutter at the start.** Shaders, pictures and shapes reach the graphics card behind the loading bar.
- **People.** `people.add('sailor')` gives a whole person: clothes, a face, steps that do not slide, twenty emotes, things to carry, and hands for first person. Fourteen to choose from, any you describe, or a new one for every number. Sculpted by code while the game loads.
- **Controls.** One list of buttons for keyboard, mouse, gamepad and touch. Walking, jumping, stairs and walls. First person, third person and chase cameras.
- **Friends.** Browsers talk to each other directly, with no server at all if you like: the built files work on any static host. One player's browser hosts; if it leaves, another goes on. You write the rules once, and they run alone or together.
- **Sound and light.** Footsteps, engines, music and weather made in code, so nothing is downloaded. Skies for any hour, rain, water, bloom.
- **Hosting.** A Cloudflare Worker with rooms, a leaderboard and an anonymous play log, inside the free plan.

It is still Three.js. `stage.scene`, `stage.camera` and `stage.renderer` are the ones you know, and every part can be used alone.

## Made for coding agents

Each new game has an `AGENTS.md` that says where things go and how to check them.

- `npx slop look` walks to every viewpoint in Chrome, saves pictures and prints frame rate, draw calls and errors.
- `npx slop people` shows the whole cast, every emote and every face in pictures.
- `npx slop bench --without still` measures what a part is worth in your game.
- `npx slop party` lets two browsers play together, then takes the host away.

All of them print JSON with `--json`.

## Parts

| Import | What |
|---|---|
| `friend-slop-engine` | stage, quality, batching, building kit, particles, controls, walking, cameras, rules and the solo session |
| `friend-slop-engine/look` | sky, post-processing, weather, water |
| `friend-slop-engine/sound` | sounds, music, engines, footsteps |
| `friend-slop-engine/ui` | menu, settings, loading bar, key hints |
| `friend-slop-engine/party` | rooms and voices, loaded only by games that use them |
| `friend-slop-engine/cloud` | leaderboard and play log, browser side |
| `friend-slop-engine/worker` | the Cloudflare Worker |
| `friend-slop-engine/vite` | the Vite plugin |

The [guide](docs/guide.md) shows each one.

## Good to know

- Version 0.4: names may still change.
- Tested in Chrome on Linux. Safari, Firefox and real phones have not been checked yet.
- Some players cannot reach each other directly, mostly on mobile data. They need a TURN relay, which Cloudflare may charge for, so it is off until you switch it on.
- Without a server, friends find each other over public relays that other people run. Those see that somebody meets, not the game.
- Needs Node 22 or newer, Three.js 0.187 or newer and Vite 8.

MIT. Third-party code is listed in [THIRD-PARTY.md](THIRD-PARTY.md).
