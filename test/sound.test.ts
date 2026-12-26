import { describe, expect, it } from 'vitest';
import { order, takesOf, type Bank } from '../src/sound/bank.ts';
import { RATE, blank, bright, filter, finish, hiss, impulse, line, looped, loudness, peak, pink, pitched, pluck, seeded, shape, specks, strike, string, swell, thinned, tone, type Wave } from '../src/sound/dsp.ts';
import { INSTRUMENTS, instruments } from '../src/sound/instruments.ts';
import { Gait, Beat, nearest } from '../src/sound/gait.ts';
import { Gearbox } from '../src/sound/motor.ts';
import { Score, present, voicing, wander } from '../src/sound/music.ts';
import { FLOOR, ceiling, ducked, hear, loudest, nextTake, room, slider } from '../src/sound/place.ts';
import { PRESETS, preset } from '../src/sound/presets.ts';
import { render } from '../src/sound/serve.ts';
import { pack, unpack } from '../src/sound/shelf.ts';
import { Sound } from '../src/sound/sound.ts';

const energy = (x: Wave) => x.reduce((s, v) => s + v * v, 0);
const jump = (x: Wave) => { let m = 0; for (let i = 1; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1])); return m; };

describe('dsp', () => {
  it('makes the same noise from the same seed', () => {
    expect(pink(0.1, seeded(3))).toEqual(pink(0.1, seeded(3)));
    expect(pink(0.1, seeded(3))).not.toEqual(pink(0.1, seeded(4)));
  });
  it('makes a tone at its pitch, and leaves out what would alias', () => {
    const x = tone(200, 1);
    let turns = 0;
    for (let i = 1; i < x.length; i++) if (x[i - 1] < 0 && x[i] >= 0) turns++;
    expect(Math.abs(turns - 200)).toBeLessThan(2);
    expect(tone(10000, 0.05, [1, 1])).toEqual(tone(10000, 0.05, [1]));
  });
  it('filters', () => {
    const x = hiss(0.5, seeded(1));
    expect(energy(filter(filter(x, 'low', 300), 'high', 3000))).toBeLessThan(energy(x) * 0.001);
    // A moving one that stands still is the same as a fixed one.
    expect(energy(filter(x, 'low', () => 900).map((v, i) => v - filter(x, 'low', 900)[i]).slice(0, 2000))).toBeLessThan(1e-9);
  }, 20000);
  it('draws lines and shapes', () => {
    const f = line([0, 0], [1, 2], [2, 0]);
    expect([f(0.5), f(1.5), f(0.25), f(9)]).toEqual([1, 1, 0.5, 0]);
    expect(() => line()).toThrow(/at least one/);
    // The quick way for a pluck and the plain one agree.
    const env = pluck(0.01, 0.3);
    const [quick, plain] = [shape(blank(0.5).fill(1), env), shape(blank(0.5).fill(1), (t) => env(t))];
    for (let i = 0; i < quick.length; i += 97) expect(quick[i]).toBeCloseTo(plain[i], 4);
    expect(swell(0.1, 0.3)(0.3)).toBe(0);
  });
  it('rings, plucks and knocks without a sample that is not a number', () => {
    for (const x of [strike([[400, 1, 0.3], [15000, 1, 0.1]], 0.4), string(110, 0.5, seeded(1)), specks(0.5, 900, seeded(1)), impulse(seeded(1), 0.2, 3000, 0.01)]) {
      expect(x.every(Number.isFinite)).toBe(true);
      expect(peak(x)).toBeGreaterThan(0);
    }
  });
  it('sets loudness, never goes over the top, and ends in silence', () => {
    for (const lufs of [-36, -20, -12]) {
      const x = finish(shape(hiss(0.5, seeded(2)), pluck(0.002, 0.4)), lufs);
      expect(Math.abs(loudness(x) - lufs)).toBeLessThan(1);
      expect(peak(x)).toBeLessThan(0.95);
      expect(Math.abs(x[0]) + Math.abs(x[x.length - 1])).toBe(0);
    }
  });
  it('keeps a loop closed, also when it is thinned', () => {
    const x = looped(filter(pink(1.5, seeded(4)), 'low', 500), 0.5);
    expect(x.length).toBe(RATE);
    expect(Math.abs(x[0] - x[x.length - 1])).toBeLessThan(jump(x) * 1.2);
    const y = thinned(tone(100, 1), 2, true);
    expect(y.length).toBe(RATE / 2);
    expect(Math.abs(y[0] - y[y.length - 1])).toBeLessThan(jump(y) * 1.2);
  });
  it('knows what may be kept at half the speed, and plays faster', () => {
    expect(bright(tone(400, 0.2))).toBe(false);
    expect(bright(hiss(0.2, seeded(1)))).toBe(true);
    expect(pitched(tone(100, 1), 2).length).toBe(RATE / 2);
  });
});

describe('presets', () => {
  // One take of each, once for all the checks: the machine that runs this has other things to do.
  const all = Object.entries(PRESETS).map(([name, r]) => ({ name, r, x: render(name, r) }));
  it.each(all)('$name is finite, does not clip, and is as loud as it says', ({ r, x }) => {
    expect(peak(x)).toBeLessThan(0.95);
    expect(Math.abs(loudness(x) - r.lufs!)).toBeLessThan(1.5);
    expect(x.length / RATE).toBeLessThan(15);
  });
  it.each(all)('$name has no click at its ends, or at its seam', ({ r, x }) => {
    if (r.loop) expect(Math.abs(x[0] - x[x.length - 1])).toBeLessThan(jump(x) * 1.05);
    else expect(Math.abs(x[0]) + Math.abs(x[x.length - 1])).toBe(0);
  });
  it('is the same wave every time, and another one for the next take', () => {
    for (const name of ['step-grass', 'hit']) {
      expect(render(name, PRESETS[name])).toEqual(render(name, PRESETS[name]));
      expect(render(name, PRESETS[name], 1)).not.toEqual(render(name, PRESETS[name]));
    }
  });
  it('sounds as different as the things are', () => {
    const share = (name: string) => { const { x } = all.find((a) => a.name === name)!; return energy(filter(x, 'high', 2000)) / energy(x); };
    expect(share('step-grass')).toBeGreaterThan(share('step-dirt') * 2);
    expect(share('smash-glass')).toBeGreaterThan(share('smash-plate'));
    expect(share('coin')).toBeGreaterThan(share('hit-metal'));
    expect(share('explosion')).toBeLessThan(0.15);
  });
  it('takes parameters and overrides', () => {
    const r = preset.land({ heavy: 1, near: 9, takes: 1 });
    expect([r.near, r.takes, r.lufs]).toEqual([9, 1, -20]);
    for (const m of [preset.step({ ground: 'stone', heavy: true }), preset.door({ creaky: 0 }), preset.jump({ voice: 0 }), preset.water({ size: 0.5, dull: true })]) expect(peak(render('x', m))).toBeGreaterThan(0.005);
  });
  it('says which sound is broken', () => {
    expect(() => render('bad', { make: () => blank(0.1).fill(NaN) })).toThrow(/"bad"/);
  });
});

describe('bank', () => {
  const make = () => blank(0.01);
  const bank: Bank = { late: { make, takes: 2, rank: 5 }, step: { make, takes: 8 }, notes: { make, takes: 5, all: true }, first: { make, rank: 0 }, seldom: { make, rare: true }, file: { url: 'x.mp3' } };
  it('makes what is needed first, one take of everything before the second, and fewer on a phone', () => {
    const list = order(bank, false).map(String);
    expect(list.slice(0, 5)).toEqual(['first,0', 'step,0', 'notes,0', 'late,0', 'step,1']);
    expect(new Set(list).size).toBe(16);
    expect([takesOf(bank.step, true), takesOf(bank.notes, true), takesOf(bank.first, true)]).toEqual([4, 5, 1]);
  });
  it('comes back from the shelf as it went in, to 16 bits', () => {
    const x = render('hit', PRESETS.hit);
    const y = unpack(pack('hit', 0, RATE, x));
    expect(Math.max(...x.map((v, i) => Math.abs(v - y[i])))).toBeLessThan(2e-5);
  });
});

describe('mixer', () => {
  const ear = { x: 0, y: 1.7, z: 0, yaw: 0 };
  it('hears the near louder than the far, and nothing beyond', () => {
    const at = (z: number) => hear(ear, { x: 0, y: 1.7, z }, 4, 40);
    expect(at(2).gain).toBe(1);
    expect(at(10).gain).toBeGreaterThan(at(20).gain);
    expect(at(10).tune).toBeGreaterThan(at(20).tune);
    expect(at(40).gain).toBe(0);
  });
  it('knows left from right and front from back, whichever way you look', () => {
    // Forward is (sin yaw, cos yaw), so with yaw 0, facing +z, the right hand points to -x.
    expect(hear(ear, { x: -5, z: 0 }, 4, 40).side).toBeCloseTo(1);
    expect(hear(ear, { x: 5, z: 0 }, 4, 40).side).toBeCloseTo(-1);
    expect(hear({ ...ear, yaw: Math.PI }, { x: 5, z: 0 }, 4, 40).side).toBeCloseTo(1);
    const [front, back] = [hear(ear, { x: 0, z: 5 }, 4, 40), hear(ear, { x: 0, z: -5 }, 4, 40)];
    expect(back.gain).toBeLessThan(front.gain);
    expect(back.tune).toBeLessThan(front.tune);
    expect(Math.abs(hear(ear, { x: 0.1, z: 0 }, 4, 40).side)).toBeLessThan(0.1);
  });
  it('muffles behind a wall', () => {
    const [open, shut] = [0, 1].map((wall) => hear(ear, { x: 0, z: 6 }, 4, 40, wall));
    expect(shut.tune).toBeLessThan(1000);
    expect(shut.gain).toBeCloseTo(open.gain / 2);
  });
  it('does not play the last takes again', () => {
    const last: number[] = [];
    let was = [-1, -1];
    for (let i = 0; i < 60; i++) { const k = nextTake(last, 5); expect(was).not.toContain(k); was = [k, was[0]]; }
    expect(nextTake([], 1)).toBe(0);
  });
  it('lets the quietest give way, and only to something louder', () => {
    const live = [{ heard: -30 }, { heard: -50 }];
    expect(room(live, -60, 3)).toBe(true);
    expect(room(live, -40, 2)).toBe(live[1]);
    expect(room(live, -55, 2)).toBe(false);
  });
  it('plays the loudest loops, and does not flicker between two', () => {
    const [a, b, c] = [{ heard: -30, live: false }, { heard: -31, live: true }, { heard: FLOOR - 5, live: true }];
    expect([...loudest([a, b, c], 1)]).toEqual([b]);
    expect(loudest([a, b, c], 9).size).toBe(2);
  });
  it('bends what is too loud, and ducks as deep as the deepest', () => {
    const curve = ceiling();
    expect(Math.max(...curve)).toBeLessThan(0.9);
    expect(curve[2048 + 1000]).toBeCloseTo(1000 / 2048, 3);
    const ducks = [{ to: 0.5, from: 0, until: 3 }, { to: 0.2, from: 1, until: 2 }];
    expect([0.5, 1.5, 2.5, 4].map((t) => ducked(ducks, t))).toEqual([0.5, 0.2, 0.5, 1]);
    expect([slider(0), slider(1), slider(7), slider(NaN)]).toEqual([0, 1, 1, 1]);
  });
  it('does nothing, and breaks nothing, where there is no audio', async () => {
    const sound = new Sound();
    const v = sound.play('step', { at: { x: 1, z: 2 } });
    expect(v.over).toBe(true);
    v.fade(1); v.tune(2); v.move({ x: 0, z: 0 }); v.stop();
    sound.listen(0, 0, 0, 0); sound.volume('music', 0.2); sound.duck(0.2, 1); sound.space('echo-room'); sound.colour(400); sound.pause(true); sound.need('x'); sound.clear();
    sound.bed('wind').set(1);
    expect(sound.resume()).toBeUndefined();
    expect(sound.about.state).toBe('none');
    await sound.ready;
    expect(() => sound.volume('drums' as 'music', 1)).toThrow(/no bus "drums"/);
    sound.dispose();
  });
});

describe('music', () => {
  const run = (tension: number, steps: number, seed = 5) => { const s = new Score(wander(seed), 1); s.tension = tension; return Array.from({ length: steps }, () => s.next()); };
  it('writes the same piece from the same number', () => {
    expect(wander(5)).toEqual(wander(5));
    expect(wander(5)).not.toEqual(wander(6));
  });
  it('gets faster and fuller as it gets tense', () => {
    const [calm, hot] = [run(0, 210), run(1, 210)];
    const many = (list: typeof calm) => list.reduce((n, s) => n + s.notes.length, 0) / list.reduce((n, s) => n + s.seconds, 0);
    expect(hot[200].seconds).toBeLessThan(calm[200].seconds * 0.7);
    expect(many(hot)).toBeGreaterThan(many(calm) * 1.6);
    expect(calm[200].pads.mist).toBeGreaterThan(0.3);
    expect(hot[200].pads['mist-dark']).toBeGreaterThan(0.3);
  });
  it('leaps up and calms down slowly', () => {
    const s = new Score(wander(1));
    s.tension = 1;
    for (let i = 0; i < 6; i++) s.next();
    expect(s.felt).toBeGreaterThan(0.95);
    s.tension = 0;
    for (let i = 0; i < 6; i++) s.next();
    expect(s.felt).toBeGreaterThan(0.5);
  });
  it('plays a sting on time and keeps out of its way', () => {
    const s = new Score(wander(1));
    s.sting([{ after: 0, play: 'gong' }, { after: 0.4, play: 'wood', note: 62 }], 2);
    let t = 0;
    const heard: [string, number][] = [];
    while (t < 1.5) { const step = s.next(); for (const m of step.notes) heard.push([m.play, t + m.wait]); t += step.seconds; }
    expect(heard.map((h) => h[0])).toEqual(['gong', 'wood']);
    expect(Math.abs(heard[1][1] - 0.4)).toBeLessThan(0.02);
  });
  it('only plays what the band has, for any number', () => {
    const names = Object.keys(INSTRUMENTS);
    for (let seed = 0; seed < 40; seed++) for (const step of run(seed / 40, 60, seed)) for (const m of step.notes) {
      const { name, rate } = voicing(names, m.play, m.note);
      expect(names).toContain(name);
      expect(Math.abs(Math.log2(rate))).toBeLessThan(0.75);
    }
  });
  it('finds the nearest recorded note, and says what is wrong', () => {
    expect(voicing(['wood-60', 'wood-64'], 'wood', 63)).toEqual({ name: 'wood-64', rate: 2 ** (-1 / 12) });
    expect(voicing(['log-low'], 'log-low')).toEqual({ name: 'log-low', rate: 1 });
    expect(Object.keys(instruments('bass')).length).toBe(4);
    expect(() => instruments('kazoo')).toThrow(/"kazoo".*wood/);
    expect(() => new Score({ bar: 8, step: [0.2, 0.1], parts: [{ beat: ['d..'] }] })).toThrow(/3 steps/);
    expect([present({}, 0), present({ from: 0.5 }, 0.5), present({ from: 0.5 }, 1), present({ to: 0.5 }, 0), present({ to: 0.5 }, 0.6)]).toEqual([1, 0, 1, 1, 0]);
  });
  it('makes every instrument, loud enough and never over the top', () => {
    for (const name of ['wood-62', 'bass-38', 'tine-68', 'piano-59', 'shell-44', 'reed-50', 'organ-68', 'log-low', 'skin-deep', 'slap', 'seeds']) {
      const x = render(name, INSTRUMENTS[name]);
      expect(peak(x)).toBeLessThan(0.95);
      expect(Math.abs(loudness(x) - INSTRUMENTS[name].lufs!)).toBeLessThan(1.5);
    }
  });
});

describe('feet, beats and engines', () => {
  it('steps by distance, not by pictures', () => {
    const steps = (fps: number) => { const g = new Gait(seeded(1)); let n = 0; for (let i = 0; i < 10 * fps; i++) if (g.walk((4 * i) / fps, 0, i / fps, { ground: 'grass' })) n++; return n; };
    expect(Math.abs(steps(30) - steps(144))).toBeLessThan(5);
    expect(steps(60)).toBeGreaterThan(20);
    expect(steps(60)).toBeLessThan(45);
  });
  it('is quiet in the air, standing, and after a jump between places', () => {
    const g = new Gait(seeded(1));
    let n = 0;
    for (let i = 0; i < 100; i++) if (g.walk(i * 0.1, 0, i / 60, { grounded: false })) n++;
    for (let i = 0; i < 100; i++) if (g.walk(10, 0, 2 + i / 60)) n++;
    if (g.walk(500, 0, 4)) n++;
    expect(n).toBe(0);
  });
  it('lets steady walking of your own sink away, and one foot carry', () => {
    const g = new Gait(seeded(2));
    const loud = (from: number) => Array.from({ length: 6 }, (_, i) => g.step(from + i * 0.4, 'dirt', 0.3, true).gain).reduce((a, b) => a + b);
    const fresh = loud(0);
    for (let i = 0; i < 30; i++) g.step(2.4 + i * 0.4, 'dirt', 0.3, true);
    expect(loud(14.4)).toBeLessThan(fresh * 0.8);
    const heard = new Set([3]);
    expect([...nearest([1, 2, 3, 4], (w) => w, 2, heard)].sort()).toEqual([1, 3]);
  });
  it('keeps the beat it is given, fast or slow', () => {
    for (const gap of [0.156, 0.3, 0.9]) {
      const clock = { now: 5 };
      const beat = new Beat(clock);
      const at: number[] = [];
      for (; clock.now < 15; clock.now += 1 / 60) beat.run(true, gap, (_, wait) => at.push(clock.now + wait));
      expect(Math.abs(at.length - 10 / gap)).toBeLessThan(3);
      for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeCloseTo(gap, 5);
    }
  });
  it('changes up through the gears and down again, and does not hunt', () => {
    const box = new Gearbox();
    let changes = 0;
    let was = 0;
    const go = (speed: (t: number) => number, gas: number, seconds: number) => { for (let t = 0; t < seconds; t += 1 / 60) { box.update(speed(t), gas, 1 / 60); if (box.gear !== was) { changes++; was = box.gear; } expect(box.rpm).toBeGreaterThanOrEqual(box.idle * 0.9); expect(box.rpm).toBeLessThanOrEqual(box.limit); } };
    go((t) => 4 * t, 1, 15);
    expect(box.gear).toBe(5);
    expect(changes).toBe(5);
    go(() => 25, 0.5, 8);
    const settled = changes;
    go(() => 25, 0.5, 10);
    expect(changes).toBe(settled);
    go((t) => Math.max(0, 25 - 6 * t), 0, 8);
    expect(box.gear).toBe(0);
    expect(box.rpm).toBeLessThan(box.idle * 1.1);
  });
});
