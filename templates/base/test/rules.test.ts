// The rules without a page: whole rounds in milliseconds. Test here whatever can go wrong in a game.
import { TICK, idleInput, type Input } from 'friend-slop-engine';
import { expect, test } from 'vitest';
import { ROUND, STARS, rules, type Garden } from '../src/rules.ts';
import { SPOTS } from '../src/world.ts';

function garden(): Garden {
  const game = rules.create() as Garden;
  game.join(0, { name: 'Ann', look: 0 });
  return game;
}
const play = (game: Garden, seconds: number, input: Input = idleInput()) => { for (let i = 0; i < seconds / TICK; i++) { game.drive(0, input); game.step(); } };

test('walking ahead moves along +z, and the wall holds', () => {
  const game = garden(), [ann] = game.world.players, from = ann.z;
  play(game, 1, { ...idleInput(), mz: 1 });
  expect(ann.z).toBeGreaterThan(from + 2);
  play(game, 15, { ...idleInput(), mz: -1 });
  expect(ann.z).toBeGreaterThan(-25);
});

test('touching a star takes it, once', () => {
  const game = garden(), [ann] = game.world.players, spot = game.world.stars[0];
  [ann.x, ann.y, ann.z] = SPOTS[spot];
  play(game, 0.1);
  expect(game.world.stars).toHaveLength(STARS - 1);
  expect(ann.found).toBe(1);
  expect(game.events.filter((e) => e.k === 'star')).toHaveLength(1);
});

test('all stars win, and the next round begins fresh', () => {
  const game = garden(), [ann] = game.world.players;
  while (game.world.stars.length) { [ann.x, ann.y, ann.z] = SPOTS[game.world.stars[0]]; game.step(); }
  expect(game.world.phase).toBe('won');
  game.act(0, { k: 'again' });
  expect(game.world).toMatchObject({ phase: 'play', until: game.world.clock + ROUND });
  expect(game.world.stars).toHaveLength(STARS);
});

test('the clock ends a round, and a friend who joins later plays on', () => {
  const game = garden();
  play(game, 10);
  // A new host carries on from the world the old one had.
  const heir = rules.create(structuredClone(game.world)) as Garden;
  heir.join(1, { name: 'Ben', look: 1 });
  expect(heir.world.players).toHaveLength(2);
  play(heir, ROUND);
  expect(heir.world.phase).toBe('lost');
});
