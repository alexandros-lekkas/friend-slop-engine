# Guide

For people and coding agents who make a game with `friend-slop-engine`. Every type in the package has comments; this says how the parts belong together.

## Start

```sh
npx https://github.com/alexandros-lekkas/friend-slop-engine/releases/latest/download/friend-slop-engine.tgz new my-game
# add --party for friends, --cloudflare for a server of your own
npx slop add party                  # later, in a game that exists
```

In a project of your own: `npm install https://github.com/alexandros-lekkas/friend-slop-engine/releases/latest/download/friend-slop-engine.tgz three`, and in `vite.config.ts`:

```ts
import { defineConfig } from 'vite';
import { engine } from 'friend-slop-engine/vite';

export default defineConfig({ plugins: [engine()] });
```

## The smallest game

```ts
import { Controls, Kit, Solids, Stage, ThirdPerson, buttons, newBody, walk } from 'friend-slop-engine';
import { sky } from 'friend-slop-engine/look';
import { People } from 'friend-slop-engine/people';

const canvas = document.querySelector('canvas')!;
const stage = new Stage(canvas, { fov: 60 });
sky(stage, { time: 'golden' });

const solids = new Solids();
solids.box({ x: 0, z: 6, w: 4, d: 1, y1: 2 });
const place = new Kit().box('matte', 0x6b8f4e, 60, 0.2, 60, { y: -0.1 }).box('matte', 0xc96f4a, 4, 2, 1, { y: 1, z: 6 }).build();
stage.scene.add(place);
stage.still(place);

const keys = buttons({ jump: { keys: ['Space'], pad: 0 }, sprint: { keys: ['ShiftLeft'], pad: 10 } });
const controls = new Controls(canvas, keys);
canvas.onclick = () => void controls.lock();

const me = newBody(0, 0, 0, 0);
const figure = new People(stage).add('jogger');
stage.scene.add(figure.group);
const camera = new ThirdPerson(stage.camera, { solids });

await stage.warm();
stage.run({
  tick: () => walk(me, controls.read(), solids, { speed: 4.5, sprint: 7, jump: 1.2, buttons: keys }),
  frame: (_alpha, dt) => { figure.update(me, dt); camera.update(me, controls, dt); },
});
```

`tick` runs 60 times a second whatever the screen does. `frame` runs once for each picture. On screens faster than 60 Hz use `alpha` to draw between two ticks; the sessions below do that for you.

## Speed

1. **What never moves:** build it once, add it to the scene and call `stage.still(root)`. Meshes that look alike are merged, repeated ones are instanced, everything is hidden when out of sight and simplified far away. Afterwards do not move, recolour or add to it. If a material will change later, set `material.userData.own = true`.
2. **Many alike things that move:** a `Herd` with one or more levels of detail. Call `begin`, `add` for each and `end` in every frame.
3. **Sparks, dust, drops:** `Particles`.
4. **Quality** follows the machine. `stage.quality.now` has `reach` (distance), `density` (how much of what is only pretty) and `few` (true on weak machines). Use them in what you add.
5. **Nothing new after loading.** Adding a light or a material makes shaders, and the picture stops. Build it before `stage.warm()` and switch `visible`. Make no objects or arrays in `tick` and `frame`.

Measure instead of guessing: `npx slop bench --without still`, or `lod`, `shadow`, `settle`, `warm`, `governor`. Times mean something only on a quiet machine with a graphics card; draw calls and triangles always do.

## Controls, bodies and walls

- `buttons({ name: { keys, pad, touch } })` lists everything a player can press. `Click` and `RightClick` are keys too. `touch` is an inline SVG, and gives a button on a touch screen.
- `Input` is what a player wants: a direction in the world, where they look, and buttons as bits. Ask with `keys.down(input, 'jump')`.
- `Solids` holds boxes, round things and a ground height. `walk` moves a body through them: steps, slopes, jumps, crouching, flying.
- `FirstPerson`, `ThirdPerson` and `Chase` move `stage.camera`.
- `Paths` and `Wanderers` make people and cars walk routes. `Tape` records a run and plays it back. `rng(seed)` gives the same luck in every browser.

## Rules: one way to write a game, alone or together

Keep the game apart from the picture:

```ts
import { TICK, newBody, solo, walk, Solids, type Input, type Player, type Rules, type World } from 'friend-slop-engine';

interface Tag extends World { it: number }
const solids = new Solids();
const move = (body: Player, input: Input) => walk(body, input, solids, { speed: 5 });

export const rules: Rules<Tag, { k: 'tag'; id: number }, { k: 'tagged'; id: number }> = {
  create(world: Tag = { clock: 0, players: [], it: 0 }) {
    return {
      world,
      events: [],
      join(id, { name, look }) { world.players = [...world.players.filter((p) => p.id !== id), { ...newBody(id, id, 0, 0), here: true, name, look }]; },
      leave(id) { const p = world.players.find((q) => q.id === id); if (p) p.here = false; },
      drive(id, input) { const p = world.players.find((q) => q.id === id); if (p) move(p, input); },
      act(id, act) { if (id === world.it) { world.it = act.id; this.events.push({ k: 'tagged', id: act.id }); } },
      step() { world.clock += TICK; },
    };
  },
  predict: (body, _me, input) => walk(body, input, solids, { speed: 5 }),
  valid: (act) => act?.k === 'tag' && Number.isInteger(act.id),
};

const session = solo(rules, { name: 'Me', look: 0 });
```

In `tick`: `session.tick(controls.read())`, then handle `session.take()` for sounds and sparks. In `frame`: `session.frame(alpha)`, then draw `session.poses`.

- The world is plain JSON. Write moments (`until: clock + 5`), not countdowns.
- What happens once is an event. What stays true is in the world.
- `predict` must do exactly what `drive` does, without luck.

## Friends

```ts
import { Room } from 'friend-slop-engine/party';
import type { Rules, Session, World } from 'friend-slop-engine';

declare const rules: Rules<World, unknown, unknown>;
let session: Session<World, unknown, unknown> | undefined;
const on = {
  start: (next: typeof session) => { session = next; },   // also after somebody else took over as the host
  closed: (why: string) => { session = undefined; console.log(why); },
};
const room = location.hash.length > 1
  ? Room.join(location.hash.slice(1), rules, { name: 'Ana', look: 0 }, on, { server: false })
  : Room.create(rules, { name: 'Ana', look: 0 }, on, { server: false });
```

The game goes from browser to browser. How browsers find each other is one option, and nothing else in the game changes:

| | `{ server: false }` | default |
|---|---|---|
| Needs | any static host, over https | the Cloudflare Worker (`add cloudflare`) |
| Vite config | `engine({ party: { server: false } })` | `engine({ party: true })` |
| They meet through | public relays that other people run | your Worker, or Vite in dev |
| Joining | 1 to 3 seconds | under a second |
| A wrong code | 12 seconds until "Nobody is in there" | at once |

Without a server:

- The relays (Nostr) see that somebody meets, and their network addresses. The rest is sealed with the room's code. The game never goes through them. If all of them are down, nobody can join; whoever plays goes on. `relays` names others, in `Room` and in the Vite plugin.
- Some home and mobile networks let no direct connection through. That player reads "Your network lets no direct connection through. Try another one." after half a minute. Only a TURN relay helps: give `ice` an address that answers with `{ iceServers }`, for example your own Worker's. With the Cloudflare Worker it is `relay`, see Hosting.
- Whoever has the code can come in, and could pretend to be the host to somebody new. Share codes with friends only.

- The host decides. A guest sends keys and acts, and an act may be forged: check it in `valid` and `act`.
- The host may leave at any moment. The next one goes on from the world alone, so keep nothing that matters outside it.
- `rules.view(world, id)` hides cards or roles from a player, and `rules.hears(event, id)` events. Hiding them on the screen is not enough.
- The host's page must go on ticking. Do not `stage.pause(true)` while friends play.
- `Voice` plays friends' voices, at their place in the world if you like.
- The host can cheat, because the game runs on their machine. For prizes or strangers you need a server of your own.

## People

Whole people, sculpted while the game loads: bodies, clothes, faces, steps, emotes and your own hands. No files, nothing to draw.

```ts
import { Solids, Stage, newBody } from 'friend-slop-engine';
import { People, type Looks } from 'friend-slop-engine/people';
import * as THREE from 'three';

const stage = new Stage(document.querySelector('canvas')!), solids = new Solids(), body = newBody(0, 0, 0, 0);
const people = new People(stage);
const chef: Looks = { build: 'stout', skin: '#c98f6b', hair: { kind: 'bun', color: '#3a2a22' }, beard: 'moustache', top: { kind: 'shirt', color: '#f4f1ea', print: 'stripes' }, bottom: { kind: 'trousers' }, shoes: { kind: 'walkers' } };
const [sam, cook, stranger] = [people.add('sailor'), people.add(chef), people.add(42)];  // the cast, a description, a number
stage.scene.add(sam.group, cook.group, stranger.group);
sam.stand((x, z, y) => solids.floor(x, z, y));      // feet find stairs and slopes
sam.onStep = () => { /* a sound */ };

const frame = (dt: number) => sam.update(body, dt);  // all it takes: they walk, run, jump, crouch, slide and land
sam.do('wave');                                      // any ACT_NAMES; `sit` and `dance` go on until sam.stop()
sam.feel('joy', 2);                                  // any FEELING_NAMES, for two seconds
sam.look = { x: 0, y: 1.4, z: 5 };                   // a place to look at, undefined for ahead
sam.talks = 0.6;                                     // the mouth moves; give it the loudness from Voice
sam.hold(new THREE.Mesh(), 'both');                  // or 'hand', 'low', 'over'; sam.hold() gives it back
sam.sit = 0.45;                                      // on a seat this high, undefined to get up
sam.down = true;                                     // falls over, and gets up when it is false
sam.eyes(stage.camera);                              // first person: no head, and sleeves and hands before the camera
```

- `npx slop people` saves pictures of the whole cast, every emote, every movement, every face and thirty strangers. `--who 42,sailor` shows only those.
- Whoever aims or strafes needs `faces = 'look'`: then the body keeps facing where it looks. A name goes at `person.top`, a camera at `person.eye`.
- Add everybody before `stage.warm()` and switch `group.visible`; `wear(who)` changes clothes. A new body takes a second to appear and three to be fine, off the page. In a build it is kept for the next visit. `await people.ready()` if nobody may be missing.
- `WARDROBE` lists every build, hair, garment and print; a wrong name fails with the right ones. `manner` in a description says how somebody gestures.
- What is held is moved by the person until you take it back. Its size is measured when it is taken.

## Looks

```ts
import { Stage } from 'friend-slop-engine';
import { post, sky, water, weather } from 'friend-slop-engine/look';

const stage = new Stage(document.querySelector('canvas')!, { antialias: false });
const air = sky(stage, { time: 'day', clouds: 0.4 });
post(stage, { bloom: 0.4, ao: 0.6 });
water(stage, { at: [0, 0, 40], size: [60, 60] });
const rain = weather(stage, {});

air.set('dusk', 20);         // over 20 seconds
rain.set({ rain: 0.8 }, 5);
```

Call `sky` and `post` before the first frame. Give the stage `antialias: false` when you use `post`, which smooths edges itself.

## Sound

Sounds are made in code by a worker. `sounds.worker.ts`:

```ts
import { PRESETS, preset, serve } from 'friend-slop-engine/sound-worker';

serve({ click: PRESETS.click, step: preset.step({ ground: 'grass' }), coin: preset.pickup({ lufs: -20 }) });
```

In the page:

```ts
import { Sound } from 'friend-slop-engine/sound';

const sound = new Sound({ worker: () => new Worker(new URL('./sounds.worker.ts', import.meta.url), { type: 'module' }) });
sound.play('coin', { at: { x: 3, y: 1, z: 0 } });
sound.listen(0, 1.7, 0, 0);  // every frame: where the ears are, and where they face
```

Browsers allow sound only after a click or a key: call `sound.resume()` there. `Band` plays music that follows the game, `Motor` an engine, `Gait` footsteps.

## Hosting

`npx slop add cloudflare` writes a `worker.js`, its config and a README with every step. Rooms, a leaderboard and the play log fit in Cloudflare's free plan (100,000 requests a day; the files of the game are not counted). The relay for players who cannot reach each other directly may cost money, so it is off.

A game without board or log, and alone or with `{ server: false }`, is only files: put `dist` anywhere. The headers in `_headers` are for Cloudflare and Netlify.

## Looking at the result

With `?test` in the address, `window.engine` has `stage`, `controls`, `session`, `people` and `shots`, and keys work without a mouse lock. Name viewpoints with `expose({ shots: { gate: () => { … } } })`, and `npx slop look` takes a picture of each. `npx slop people` does the same for the people. Open the pictures: numbers do not show that a wall is missing.
