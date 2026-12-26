# three-speedrun

An extension of [Three.js](https://threejs.org) for making browser games fast, and making them run fast.

```sh
npx https://github.com/alexandros-lekkas/three-speedrun/releases/latest/download/three-speedrun.tgz new my-game
cd my-game
npm run dev
```

That is a whole game: a garden at sunset, a player who walks, runs and jumps, a rule to win by, made-up sounds, a pause menu, keyboard, gamepad and touch. Change it into yours.

![The game you start from](docs/start.jpg)

```sh
ENGINE=https://github.com/alexandros-lekkas/three-speedrun/releases/latest/download/three-speedrun.tgz
npx $ENGINE new my-game --party               # friends join by link
npx $ENGINE new my-game --party --cloudflare  # and it is ready to host for free
```

## What you get

- **Speed.** `stage.still(world)` merges, instances, hides and simplifies everything that does not move. A test town of 7,729 meshes goes from 4,349 draw calls to 100. Resolution, shadows and distance follow what the machine can do.
- **No stutter at the start.** Shaders, pictures and shapes reach the graphics card behind the loading bar.
- **Controls.** One list of buttons for keyboard, mouse, gamepad and touch. Walking, jumping, stairs and walls. First person, third person and chase cameras.
- **Friends.** Browsers talk to each other directly. One hosts; if it leaves, another goes on. You write the rules once, and they run alone or together.
- **Sound and light.** Footsteps, engines, music and weather made in code, so nothing is downloaded. Skies for any hour, rain, water, bloom.
- **Hosting.** A Cloudflare Worker with rooms, a leaderboard and an anonymous play log, inside the free plan.

It is still Three.js. `stage.scene`, `stage.camera` and `stage.renderer` are the ones you know, and every part can be used alone.

## Made for coding agents

Each new game has an `AGENTS.md` that says where things go and how to check them.

- `npx speedrun look` walks to every viewpoint in Chrome, saves pictures and prints frame rate, draw calls and errors.
- `npx speedrun bench --without still` measures what a part is worth in your game.
- `npx speedrun party` lets two browsers play together, then takes the host away.

All of them print JSON with `--json`.

## Parts

| Import | What |
|---|---|
| `three-speedrun` | stage, quality, batching, building kit, particles, controls, walking, cameras, rules and the solo session |
| `three-speedrun/look` | sky, post-processing, weather, water |
| `three-speedrun/sound` | sounds, music, engines, footsteps |
| `three-speedrun/ui` | menu, settings, loading bar, key hints |
| `three-speedrun/party` | rooms and voices, loaded only by games that use them |
| `three-speedrun/cloud` | leaderboard and play log, browser side |
| `three-speedrun/worker` | the Cloudflare Worker |
| `three-speedrun/vite` | the Vite plugin |

The [guide](docs/guide.md) shows each one.

## Good to know

- Version 0.1: names may still change.
- Tested in Chrome on Linux. Safari, Firefox and real phones have not been checked yet.
- Some players cannot reach each other directly, mostly on mobile data. They need a relay, which Cloudflare may charge for, so it is off until you switch it on.
- Needs Node 22 or newer, Three.js 0.187 or newer and Vite 8.

MIT. Third-party code is listed in [THIRD-PARTY.md](THIRD-PARTY.md).
