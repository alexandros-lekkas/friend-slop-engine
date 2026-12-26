import { expect, test } from 'vitest';
import { CLOSE, LIMITS, Referee, checkSignal, type Effects } from '../src/party/referee.ts';

const sdp = { sdp: { type: 'offer', sdp: 'v=0' } };
const signal = (to: number, data: unknown = sdp) => JSON.stringify({ t: 'signal', to, line: 'a1', data });
const say = (t: string) => JSON.stringify({ t });
const told = (fx: Effects, to: number) => fx.send.filter((m) => m.to === to).map((m) => JSON.parse(m.text));
/** A room with `n` people, and their tokens. Every step goes through JSON, as in a Durable Object that slept. */
function room(n: number, most = 8) {
  const r = new Referee(undefined);
  const tokens = Array.from({ length: n }, (_, i) => r.enter(undefined, i === 0, i, most).token!);
  return { r, tokens, nap: () => new Referee(JSON.parse(JSON.stringify(r.state))) };
}

test('join, taken, unknown and full', () => {
  const { r } = room(2, 3);
  expect(new Referee(undefined).enter(undefined, false, 0)).toMatchObject({ no: 'none', save: false });
  expect(r.enter(undefined, true, 5).no).toBe('taken');
  const third = r.enter(undefined, false, 5);
  expect(third.ok).toBe(2);
  expect(told(third, 2)[0]).toMatchObject({ t: 'hi', seat: 2, host: 0, epoch: 1, here: [[0, 1], [1, 1], [2, 1]] });
  expect(told(third, 0)).toEqual([{ t: 'seats', host: 0, epoch: 1, here: [[0, 1], [1, 1], [2, 1]] }]);
  expect(r.enter(undefined, false, 6).no).toBe('full');
});

test('a reload gets the seat back and the old socket goes', () => {
  const { tokens, nap } = room(2);
  const again = nap().enter(tokens[1], false, 100);
  expect(again).toMatchObject({ ok: 1, token: tokens[1], close: [{ seat: 1, code: CLOSE.twin }] });
  const r = nap();
  r.left(1, true, 50);
  expect(r.enter(tokens[1], false, 100)).toMatchObject({ ok: 1, close: [] });
  expect(r.enter('0'.repeat(32), false, 100).ok).toBe(2);
});

test('a full room gives away the seat that was left first, but not at once', () => {
  const { r, tokens } = room(4, 4);
  r.left(2, true, 1000);
  r.left(1, false, 2000);
  expect(r.enter(undefined, false, 3000).no).toBe('full');
  const got = r.enter(undefined, false, 2000 + LIMITS.seat);
  expect(got.ok).toBe(2);
  expect(told(got, 0)[0].here).toEqual([[0, 1], [2, 2], [3, 1]]);
  expect(r.enter(tokens[2], false, 20_000).ok).toBe(1);
});

test('a host that says goodbye is followed at once, one that drops after a moment', () => {
  const a = room(3).r;
  const fx = a.left(0, true, 100);
  expect(told(fx, 1)[0]).toMatchObject({ t: 'seats', host: 1, epoch: 2 });
  expect(told(fx, 2)).toHaveLength(1);

  const { r, tokens } = room(3);
  const drop = r.left(0, false, 100);
  expect(told(drop, 1)[0]).toMatchObject({ host: 0, epoch: 1 });
  expect(drop.wake).toBe(100 + LIMITS.grace);
  expect(r.wake(200).send).toEqual([]);
  const later = new Referee(JSON.parse(JSON.stringify(r.state)));
  expect(told(later.wake(drop.wake!), 2)[0]).toMatchObject({ host: 1, epoch: 2 });
  expect(told(later.enter(tokens[0], false, 9000), 0)[0]).toMatchObject({ host: 1, epoch: 2 });
  // Back in time: nothing has changed.
  expect(told(r.enter(tokens[0], false, 3000), 0)[0]).toMatchObject({ host: 0, epoch: 1 });
  expect(r.wake(10_000).send).toEqual([]);
});

test('a guest cannot take the room from a host that answers', () => {
  const { r } = room(3);
  const ask = r.message(2, say('lost'), 1000);
  expect(told(ask, 0)).toEqual([{ t: 'alive' }]);
  expect(ask.wake).toBe(1000 + LIMITS.answer);
  expect(r.message(2, say('lost'), 1500).send).toEqual([]);
  const answer = r.message(0, say('here'), 2000);
  expect(told(answer, 2)).toEqual([{ t: 'anew', with: 0 }]);
  expect(told(answer, 0)).toEqual([{ t: 'anew', with: 2 }]);
  expect(r.wake(4000).send).toEqual([]);
  expect(r.message(2, say('lost'), 5000).send).toEqual([]);
  expect(told(r.message(2, say('lost'), 1000 + LIMITS.lost), 0)).toHaveLength(1);
  expect(r.state!.epoch).toBe(1);
  // Nor by claiming to be the host.
  expect(r.message(2, say('here'), 9500).send).toEqual([]);
  expect(r.message(2, say('pass'), 9500).send).toEqual([]);
});

test('frozen hosts are passed over', () => {
  const { r } = room(3);
  r.message(2, say('lost'), 1000);
  const moved = new Referee(JSON.parse(JSON.stringify(r.state)));
  expect(told(moved.wake(4000), 2)[0]).toMatchObject({ host: 1, epoch: 2 });
  moved.message(2, say('lost'), 9000);
  // 1 sleeps too, and 0 has not said a word since.
  expect(told(moved.wake(12_000), 2)[0]).toMatchObject({ host: 2, epoch: 3 });
  moved.message(0, JSON.stringify({ t: 'save', text: '' }), 13_000);
  expect(told(moved.left(2, true, 14_000), 0)[0]).toMatchObject({ host: 0, epoch: 4 });
});

test('a host without a world hands over, and with nobody to hand it to begins anew', () => {
  const { r } = room(2);
  expect(told(r.message(0, say('pass'), 10), 1)[0]).toMatchObject({ host: 1, epoch: 2 });
  expect(told(r.message(1, say('pass'), 20), 0)[0]).toMatchObject({ host: 0, epoch: 3 });
  expect(told(room(1).r.message(0, say('pass'), 10), 0)).toEqual([{ t: 'stay' }]);
  const both = room(2).r;
  both.state!.seats[1].blank = true;
  expect(told(both.message(0, say('pass'), 10), 0)).toEqual([{ t: 'stay' }]);
});

test('signals go to one seat and are checked', () => {
  const { r } = room(3);
  expect(r.message(2, signal(1), 10).send).toEqual([{ to: 1, text: JSON.stringify({ t: 'signal', from: 2, line: 'a1', data: sdp }) }]);
  for (const bad of [null, [], {}, { sdp: null }, { sdp: { type: 'rollback', sdp: '' } }, { sdp: { type: 'offer', sdp: 'x'.repeat(16_001) } }, { ...sdp, candidate: null },
    { sdp: { type: 'offer', sdp: '', more: 1 } }, { candidate: { candidate: 'a', evil: 1 } }, { candidate: { candidate: 5 } }, { candidate: { candidate: '', sdpMid: {} } }]) expect(checkSignal(bad)).toBe(false);
  expect(checkSignal({ candidate: null })).toBe(true);
  expect(checkSignal({ candidate: { candidate: 'a', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: 'x' } })).toBe(true);
  for (const bad of ['{', 'null', signal(9), signal(2), signal(1, { sdp: 1 }), '{"t":"signal"}', '{"t":"signal","to":"constructor"}', say('hi'), 'x'.repeat(30_000), new Uint8Array(3)]) {
    const { r } = room(3);
    const fx = r.message(2, bad, 10);
    expect(fx.close).toEqual([{ seat: 2, code: CLOSE.bad, reason: 'bad' }]);
    expect(told(fx, 0)[0].here).toEqual([[0, 1], [1, 1]]);
    expect(r.message(2, signal(1), 11).send).toEqual([]);
  }
});

test('too many messages end a socket, many over a long time do not', () => {
  const { r } = room(2);
  let fx: Effects | undefined;
  for (let i = 0; i < LIMITS.frames; i++) fx = r.message(1, signal(0), 100);
  expect(fx!.close).toEqual([]);
  expect(r.message(1, signal(0), 101).close).toMatchObject([{ seat: 1, code: CLOSE.limit }]);
  for (let i = 0; i < 1000; i++) expect(r.message(0, 'ping', i * 100).close).toEqual([]);
});

test('the save is for the next host only', () => {
  const { r } = room(3);
  const save = (text: string, last?: boolean) => JSON.stringify({ t: 'save', text, last });
  expect(r.message(1, save('mine'), 10).save).toBe(false);
  expect(r.message(0, save('one'), 10).save).toBe(true);
  expect(r.message(0, save('two'), 500).save).toBe(false);
  expect(r.message(0, save('x'.repeat(LIMITS.save + 1)), 20_000).save).toBe(false);
  expect(r.message(0, save('last', true), 600).save).toBe(true);
  expect(r.message(0, save('again', true), 700).save).toBe(false);
  expect(told(r.enter(undefined, false, 800), 3)[0].save).toBeUndefined();
  const fx = r.left(0, true, 900);
  expect(told(fx, 1)[0].save).toBe('last');
  expect(told(fx, 2)[0].save).toBeUndefined();
  expect(told(r.left(3, true, 950), 1)[0].save).toBeUndefined();
});

test('an empty room waits for whoever has a token, then ends', () => {
  const { r, tokens } = room(2);
  r.left(1, true, 100);
  const fx = r.left(0, true, 1000);
  expect(fx.wake).toBe(1000 + LIMITS.empty);
  expect(r.enter(undefined, false, 2000).no).toBe('empty');
  const back = new Referee(JSON.parse(JSON.stringify(r.state)));
  expect(told(back.enter(tokens[1], false, 60_000), 1)[0]).toMatchObject({ host: 1, epoch: 2 });
  expect(r.wake(fx.wake!)).toMatchObject({ save: true });
  expect(r.state).toBeUndefined();
  expect(r.enter(tokens[0], false, 1e6).no).toBe('none');
  expect(r.enter(tokens[0], true, 1e6).ok).toBe(0);
});

test('a room ends after twelve hours', () => {
  const { r } = room(2);
  const fx = r.wake(LIMITS.life);
  expect(fx.close.map((c) => c.code)).toEqual([CLOSE.old, CLOSE.old]);
  expect(r.state).toBeUndefined();
});

test('after a restart only those with a socket are here', () => {
  const { r } = room(3);
  const fx = r.present([1, 2], 100);
  expect(fx.wake).toBe(100 + LIMITS.grace);
  expect(told(fx, 1)[0].here).toEqual([[1, 1], [2, 1]]);
});
