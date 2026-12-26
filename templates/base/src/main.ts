// Puts the parts together: the picture, the keys, the sound, the menu and the clock. The same file alone and with friends.
// What the game is belongs in rules.ts, how it begins in start.ts.
import './style.css';
import { Controls, expose, idleInput, type Session, type Stage } from 'three-speedrun';
import { BASICS, CHECKS, hints, loading, lostCover, pauseMenu, store, type Basics, type Store } from 'three-speedrun/ui';
import { KEYS, STARS, type Act, type Event, type GardenWorld } from './rules.ts';
import { Sounds } from './sounds.ts';
import { start } from './start.ts';
import { View } from './view.ts';

type Game = Session<GardenWorld, Act, Event>;
/** What start.ts gets to work with. */
export interface Page {
  /** Begins or carries on with a game, or goes back to the start without one. `friends`: others play in it, so it never stands still. */
  play(game?: Game, friends?: boolean): void;
  stage: Stage;
  controls: Controls;
  sound: Sounds;
  settings: Store<Basics>;
  /** A place in the pause menu for more buttons. */
  extra: HTMLElement;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const bar = loading();
const canvas = $<HTMLCanvasElement>('view');
const view = new View(canvas), { stage } = view;
const controls = new Controls(canvas, KEYS), sound = new Sounds();
const settings = store('{{name}}', BASICS, CHECKS);
const extra = document.createElement('div');
extra.className = 'extra';
let game: Game | undefined, friends = false;

const menu = pauseMenu({ stage, controls, sound, settings, music: false, extra: [extra], stops: () => !friends });
menu.enabled = false;
lostCover(stage);
const help = hints();
view.onStep = (at, own, landed) => sound.step(at, own, landed);

function play(next?: Game, others = false): void {
  // After a takeover the same game goes on with another session, and nobody's view may turn.
  if (next && !game) controls.yaw = next.world.players.find((p) => p.id === next.me)?.yaw ?? 0;
  if (next && !game) help.show([{ name: 'move', key: 'W A S D', text: 'Move' }, { name: 'sprint', key: 'Shift', text: 'Run' }, { name: 'jump', key: 'Space', text: 'Jump' }]);
  if (!next) help.clear();
  game = next;
  friends = others;
  menu.enabled = !!next;
  $('hud').hidden = !next;
  expose({ session: next });
}

const again = () => game?.act({ k: 'again' });
$('again').onclick = () => { again(); void controls.lock(); };

/** The numbers over the picture. The page is only touched when one has changed. */
let shown = '';
function numbers({ stars, until, clock, phase }: GardenWorld): void {
  const left = phase === 'play' ? Math.max(0, Math.ceil(until - clock)) : 0;
  const key = `${stars.length} ${left} ${phase}`;
  if (key === shown) return;
  shown = key;
  $('stars').textContent = `${STARS - stars.length}/${STARS}`;
  $('time').textContent = phase === 'play' ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : '';
  $('time').classList.toggle('late', left <= 10);
  $('over').hidden = phase === 'play';
  $('result').textContent = phase === 'won' ? 'All found' : 'Too late';
}

function happened(e: Event): void {
  view.event(e);
  sound.event(e, game!.world, game!.me);
  if (e.k !== 'star') return;
  $('count').classList.remove('pop');
  void $('count').offsetWidth;
  $('count').classList.add('pop');
}

let ended = 0;
await stage.warm(bar.to);
stage.run({
  crowd: () => friends,
  // 60 times a second, also in a tab nobody looks at: a host must not leave guests standing.
  tick() {
    if (!game) return;
    const input = controls.active ? controls.read() : idleInput(controls.yaw), { phase } = game.world;
    game.tick(input);
    if (input.mx || input.mz) help.used('move');
    if (KEYS.down(input, 'sprint')) help.used('sprint');
    if (KEYS.down(input, 'jump')) help.used('jump');
    // A second to see the result. Then the jump button begins the next round, so no mouse is needed.
    ended = phase === 'play' ? 0 : ended + 1;
    if (ended > 60 && KEYS.down(input, 'jump')) { ended = 0; again(); }
    for (const e of game.take()) happened(e);
  },
  frame(alpha, dt) {
    game?.frame(alpha);
    view.frame(game, controls, dt);
    if (game) numbers(game.world);
    const { x, y, z } = stage.camera.position;
    sound.listen(x, y, z, controls.yaw);
  },
});
expose({ sound });
/** Where `npx three-speedrun look` takes its pictures. Give each place that matters a name here. */
const stand = (x: number, y: number, z: number, yaw: number, pitch = 0.12) => () => {
  const me = game!.world.players.find((p) => p.id === game!.me)!;
  Object.assign(me, { x, y, z, yaw, vx: 0, vy: 0, vz: 0 });
  Object.assign(controls, { yaw, pitch });
};
expose({ shots: { gate: stand(0, 0, -13.5, 0), fountain: stand(-6.2, 0, -4.4, 0.85), terrace: stand(3, 1.2, 21, Math.PI - 0.15, 0.2) } });
start({ play, stage, controls, sound, settings, extra });
bar.done();
