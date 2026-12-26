/**
 * How much this computer gets to draw. Three levels, and steps down from each. The first visit guesses a level from the card's name and
 * a short try-out; after that governor.ts measures real frames and takes the steps, and where it settled is where the next visit begins.
 * What a frame costs is never assumed: how much of it goes with the pixels is learnt from what the steps bring in this very game.
 */
import { capOf, deviceOf, levelOf, probe, type Device } from './device.ts';
import { param, testing, without } from './flags.ts';
import { Governor, type Step } from './governor.ts';

export type Level = 'low' | 'medium' | 'high';
export type Choice = Level | 'auto';

/** What may change at any moment. Read it every time it is used. */
export interface QualityNow {
  /** Pixels of the 3D picture for each pixel of the page, at most, and the share of them (along one side) that is drawn. */
  sharp: number;
  size: number;
  /** Pixels of the 3D picture in all, in millions, at most. */
  pixels: number;
  /** Pixels along one side of the sun's shadow, and in how many frames it is drawn once. */
  shadow: number;
  every: number;
  /** How far things are drawn, and how far in full detail, against the best. */
  reach: number;
  /** Share of what only fills the scene: grass, litter, passers-by. */
  density: number;
  /** Very few pixels: the last steps of the weakest machines. */
  few: boolean;
}

export const ORDER: readonly Level[] = ['low', 'medium', 'high'];
/** High stops at about 1440p: a smoothed canvas takes some 44 bytes for each pixel, and beyond this whole tabs have been lost. */
const LEVELS: Record<Level, QualityNow> = {
  high: { sharp: 1.5, size: 1, pixels: 4.2, shadow: 2048, every: 2, reach: 1, density: 1, few: false },
  medium: { sharp: 1.25, size: 1, pixels: 1.6, shadow: 1536, every: 2, reach: 0.85, density: 0.8, few: false },
  low: { sharp: 1, size: 1, pixels: 0.85, shadow: 1024, every: 2, reach: 0.7, density: 0.6, few: false },
};
/** Phones have small sharp screens and little memory. */
const PHONES: Record<Level, QualityNow> = {
  high: { sharp: 1.5, size: 1, pixels: 1.2, shadow: 1024, every: 2, reach: 1, density: 1, few: false },
  medium: { sharp: 1.25, size: 1, pixels: 0.65, shadow: 1024, every: 2, reach: 0.85, density: 0.8, few: false },
  low: { sharp: 1, size: 1, pixels: 0.42, shadow: 768, every: 3, reach: 0.7, density: 0.6, few: false },
};
/** What goes, each on top of the one before: fewer pixels first, then what is missed least. */
const LESS: { size?: number; to?: Partial<Omit<QualityNow, 'size' | 'sharp' | 'pixels'>> }[] = [
  {}, { size: 0.87 }, { size: 0.76 }, { to: { shadow: 1024, every: 3 } }, { to: { density: 0.6, reach: 0.8 } },
  { size: 0.67 }, { to: { every: 4, shadow: 768, density: 0.4, reach: 0.62 } }, { size: 0.58, to: { few: true } }, { size: 0.5, to: { reach: 0.5, density: 0.25 } },
];
const SIZES = LESS.reduce<number[]>((all, { size }) => [...all, size ?? all.at(-1) ?? 1], []);
const goneBy = (less: number) => LESS.slice(0, less + 1).filter((l) => l.to).length;
/** The last one that is still good to look at. What is left after it helps only a machine that cannot even do 30. */
const FAIR = 6;
const FEW = LESS.findIndex((l) => l.to?.few);

/** One place on the way down: what has gone (`less`, up to there in LESS), and at every how many turns of the screen a picture comes. */
export interface Rung extends Step { less: number; turns: number }
/** What screens do, in turns a second. */
const SCREENS = [50, 60, 72, 75, 85, 90, 100, 120, 144, 165, 180, 240, 360];
/**
 * All places in the order they are tried, for a screen of `hz`. First about 60 pictures a second with less and less in them, and only
 * when that does not reach about 50, fewer pictures: every second or third turn of the screen, always the same, which looks calmer than
 * anything between 35 and 55. With more time for each they are sharp again. More than 60 only if nothing has to go for it.
 * `whole`: somebody chose this quality, so nothing may go but pictures.
 */
export function ladder(hz: number, whole = false): Rung[] {
  let full = 1;
  while (hz / full > 76) full++;
  if (hz / full < 49) full--;
  const rungs: Rung[] = [];
  const add = (turns: number, last: number) => {
    if (whole) last = 0;
    for (let less = 0; less <= last; less++) rungs.push({
      size: SIZES[less], gone: goneBy(less), less, turns, even: turns > full,
      // The last one before pictures are left out may fall to about 50.
      slow: (turns / hz) * (turns === full && less === last ? Math.max(1.1, hz / turns / 49) : 1.1),
    });
  };
  for (let t = 1; t < full; t++) add(t, 0);
  add(full, FAIR);
  // 40 or 45 while little has to go for it, then about 30.
  let last = full + 1;
  while (hz / (last + 1) > 28) last++;
  for (let t = full + 1; t < last; t++) add(t, 3);
  add(last, LESS.length - 1);
  return rungs;
}

/** A step for the next visit, which may be on another screen: what had gone, and pictures a second. */
type Place = [less: number, rate: number];
/** `step`: where the last visit settled, `loose`: the same without a plug. `fixed`: see Quality.fixed. `best`: the highest level it may still try, `raised`: this one is such a try. `failed`: levels that cost the page. `proven`: the last level that ran. */
export interface Kept { v: number; choice: Choice; level?: Level; step?: Place; loose?: Place; fixed?: number; card?: string; best?: Level; raised?: boolean; failed: Level[]; proven?: Level }
/** Goes up when steps or levels change their meaning, so that an old step is not taken for another. */
const VERSION = 1;
const KEY = 'engine:quality';
const TRYING = 'engine:quality:trying';

const isLevel = (x: unknown): x is Level => ORDER.includes(x as Level);
/** Whatever was saved, by us or not: a level or step that does not exist would leave the picture without a size. */
export function check(raw: unknown): Kept {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const kept: Kept = { v: VERSION, choice: isLevel(r.choice) ? r.choice : 'auto', failed: Array.isArray(r.failed) ? ORDER.filter((l) => (r.failed as unknown[]).includes(l)) : [] };
  if (r.v !== VERSION) return kept;
  for (const k of ['level', 'best', 'proven'] as const) if (isLevel(r[k])) kept[k] = r[k];
  for (const k of ['step', 'loose'] as const) {
    const p = r[k];
    if (Array.isArray(p) && p.length === 2 && Number.isInteger(p[0]) && LESS[p[0]] && Number.isFinite(p[1]) && p[1] > 0) kept[k] = [p[0], p[1]];
  }
  if (typeof r.fixed === 'number' && r.fixed >= 0.05 && r.fixed <= 0.9) kept.fixed = r.fixed;
  if (typeof r.card === 'string') kept.card = r.card.slice(0, 200);
  if (r.raised === true) kept.raised = true;
  return kept;
}
function read(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; }
}
function write(key: string, value: unknown): void {
  try { value === null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(value)); } catch { /* A private window: it guesses again next time. */ }
}

/** Seconds a frame may take where nothing else is said: a mixture of 60 and 30 is already too slow. */
const SLOW = 1 / 54;
/** Seconds of play in which a lost card or a dead page is blamed on the level that has just begun. */
const SETTLE = 8;
/** Fillings of the try-out picture that one pixel of an ordinary lit scene is taken to cost. Only for the first guess, where nothing has been measured. */
const FILLS = 6;
const middle = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1];
const hidden = () => typeof document !== 'undefined' && !!document.hidden;
const screenNow = () => (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);

export class Quality {
  /** Read it fresh each time. The object stays, its numbers change. */
  readonly now: QualityNow = { ...LEVELS.high };
  /** Counts up whenever something in `now` changed. */
  version = 0;
  readonly device: Device;
  /** Phones and tablets. */
  readonly phone: boolean;
  /**
   * Share of a frame's cost on the card that stays whatever the number of pixels (triangles, shadows). Every game has its own,
   * so it is learnt whenever a step changes the pixels, and kept for the next visit.
   */
  private fixed: number;
  private kept: Kept;
  private at: Level;
  /** The address or a test says how to draw. */
  private pinned: boolean;
  /** Nothing is measured and nothing given up. */
  private off: boolean;
  /** Without a plug. Only some browsers tell. */
  private loose = false;
  private hz = 60;
  /** The screen has been timed. Until then 60 is only assumed. */
  private timed = false;
  private rungs: Rung[];
  private governor: Governor;
  /** A level on trial: `from` is the choice before it, `left` the seconds it still has to survive. */
  private trial?: { from: Choice; left: number };
  private stops: (() => void)[] = [];
  private page: [width: number, height: number, screen: number] = [1280, 720, 1];

  constructor() {
    const nav = (globalThis as { navigator?: Navigator }).navigator;
    const page = typeof window !== 'undefined' && typeof document !== 'undefined';
    this.device = page ? deviceOf(nav) : 'desktop';
    this.phone = this.device !== 'desktop';
    if (page && typeof innerWidth === 'number') this.page = [Math.max(1, innerWidth), Math.max(1, innerHeight), screenNow()];
    this.kept = page ? check(read(KEY)) : check(null);
    const { kept } = this;
    // The last page died on this level: tabs that ask too much of a card or of a phone's memory are simply closed.
    const died = page ? (read(TRYING) as { level?: unknown; from?: unknown } | null) : null;
    if (died) {
      write(TRYING, null);
      if (isLevel(died.level)) this.blame(died.level, isLevel(died.from) ? died.from : 'auto');
    }
    // Scripts get the same picture every time, unless the address says otherwise: ?quality=low&step=3, ?quality=auto.
    const asked = testing() ? (param('quality') ?? 'high') : param('quality');
    this.pinned = isLevel(asked);
    this.off = this.pinned || without('governor');
    if (page && !this.pinned && kept.choice === 'auto' && !kept.level) {
      kept.level = this.guess();
      this.keep();
    }
    this.at = isLevel(asked) ? asked : kept.choice === 'auto' ? kept.level ?? 'high' : kept.choice;
    this.fixed = kept.fixed ?? 0.2;
    this.rungs = this.steps();
    this.governor = this.fresh(this.start());
    this.apply();
    if (!page) return;
    if (!this.pinned && kept.proven !== this.at) this.begin('auto');
    const seen = () => {
      this.calm(4);
      // Phones close pages in the background as they like: no fault of the level.
      if (this.trial) write(TRYING, document.hidden ? null : { level: this.at, from: this.trial.from });
    };
    const leave = () => { if (this.trial) write(TRYING, null); };
    document.addEventListener('visibilitychange', seen);
    globalThis.addEventListener?.('pagehide', leave);
    this.stops.push(() => document.removeEventListener('visibilitychange', seen), () => globalThis.removeEventListener?.('pagehide', leave));
    this.plug(nav as Navigator & { getBattery?: () => Promise<EventTarget & { charging: boolean }> });
  }

  get level(): Level { return this.at; }
  get choice(): Choice { return this.kept.choice; }

  /** For a menu. It counts at once. Medium and high keep everything that was chosen and may only leave out pictures; low may still give up pixels, or it would be no help. */
  choose(choice: Choice): void {
    const { kept } = this;
    if (choice !== 'auto' && !isLevel(choice)) throw new Error(`Quality is 'low', 'medium', 'high' or 'auto', not ${JSON.stringify(choice)}.`);
    const from = kept.choice;
    if (choice === 'auto') Object.assign(kept, { best: undefined, raised: false, level: this.guess() });
    kept.choice = choice;
    this.keep();
    this.pinned = false;
    this.off = without('governor');
    this.to(choice === 'auto' ? kept.level! : choice);
    this.begin(from);
  }

  /** How many pixels to draw for each pixel of a page of this size. */
  ratio(width: number, height: number, screen = screenNow()): number {
    this.page = [width, height, screen];
    return this.ratioAt(this.now.size, this.now.few);
  }
  private ratioAt(size: number, few: boolean, { sharp, pixels } = this.now): number {
    const [width, height, screen] = this.page;
    const area = Math.max(1, width * height) / 1e6;
    // Never fewer than this, in millions, or nobody could tell what is going on.
    const least = this.phone ? (few ? 0.16 : 0.24) : few ? 0.24 : 0.4;
    return Math.max(Math.min(screen, 1, Math.sqrt(least / area)), size * Math.min(screen, sharp, Math.sqrt(pixels / area)));
  }
  /** Millions of pixels in the 3D picture. */
  private pixelsAt(level: Level, less: number): number {
    const [width, height] = this.page;
    return ((this.ratioAt(SIZES[less], level === 'low' && less >= FEW, (this.phone ? PHONES : LEVELS)[level]) ** 2) * width * height) / 1e6;
  }

  get about() {
    const { less, even, turns } = this.rungs[this.step];
    return { level: this.at, choice: this.kept.choice, step: this.step, less, even: !!even, rate: Math.round(this.hz / turns), hz: this.hz, device: this.device, card: this.kept.card, fixed: this.fixed, failed: [...this.kept.failed], ...this.now };
  }

  // --- For the frame loop (stage.ts) ------------------------------------------------------------------

  private beats: number[] = [];
  private before = 0;
  private other = 0;
  private drew = 0;
  private played = false;
  /** Another turn of the screen: how many there are in a second. `now` in milliseconds. */
  turn(now: number): void {
    if (this.off) return;
    const gap = now - this.before;
    this.before = now;
    if (gap > 2 && gap < 30) this.beats.push(gap);
    if (this.beats.length < 40) return;
    // Only what the screen itself does counts, not the late ones.
    const found = 1000 / this.beats.sort((a, b) => a - b)[12];
    this.beats = [];
    const hz = SCREENS.reduce((best, s) => (Math.abs(Math.log(s / found)) < Math.abs(Math.log(best / found)) ? s : best));
    // A window may move to another screen, but one odd second is no proof.
    const first = !this.timed;
    this.timed = true;
    if (hz === this.hz) this.other = 0;
    else if (++this.other > (first ? 0 : 2)) {
      const was = this.place(this.step);
      this.hz = hz;
      this.other = 0;
      this.rungs = this.steps();
      this.restart(first ? this.start() : this.nearest(was));
    }
  }
  /** Whether this turn of the screen goes by without a picture, so that the others come evenly. */
  skips(now: number): boolean {
    if (!this.off && now - this.drew < ((this.rungs[this.step].turns - 0.5) * 1000) / this.hz) return true;
    this.drew = now;
    return false;
  }

  private gap = 1;
  /** Once for each picture: seconds since the last one, and how many of them the page itself was busy. */
  frame(dt: number, busy = 0): void {
    if (hidden()) return;
    if (this.trial && (this.trial.left -= Math.min(dt, 0.1)) <= 0) {
      this.trial = undefined;
      write(TRYING, null);
      this.kept.proven = this.at;
      this.keep();
    }
    if (this.off) return;
    this.played = true;
    this.gap = Math.max(dt, 0.004);
    const was = this.step;
    if (this.governor.frame(dt, busy)) {
      this.compare(was);
      this.apply();
    }
    this.remember(dt);
  }

  /** Seconds the card worked on a picture. `exact`: from its own stopwatch, not from a mark that also waits for the pictures before it. */
  card(seconds: number, exact = true): void {
    if (this.off || !(seconds > 0)) return;
    if (!exact) seconds = Math.min(seconds, this.gap);
    this.governor.card(seconds);
    this.seen.push(seconds);
    if (this.seen.length > 9) this.seen.shift();
    if (this.last && this.seen.length >= 5) this.learn(this.last);
  }
  private seen: number[] = [];
  /** What a picture took just before the last step, and with how many pixels. */
  private last?: { cost: number; pixels: number; gone: number };
  private compare(was: number): void {
    const { less, gone = 0 } = this.rungs[was];
    this.last = this.seen.length >= 3 ? { cost: middle(this.seen.slice(-5)), pixels: this.pixelsAt(this.at, less), gone } : undefined;
    this.seen = [];
  }
  /** Two numbers of pixels and what each took give the share that does not go with them. Half of it is believed each time: the view has changed too. */
  private learn({ cost, pixels, gone: before }: { cost: number; pixels: number; gone: number }): void {
    this.last = undefined;
    const { less, gone = 0 } = this.rungs[this.step];
    const after = this.pixelsAt(this.at, less);
    if (Math.max(after, pixels) / Math.min(after, pixels) < 1.2) return;
    const a = cost / (1 - 0.03 * before), b = middle(this.seen) / (1 - 0.03 * gone);
    const each = (a - b) / (pixels - after);
    const found = 1 - (each * this.pixelsAt(this.at, 0)) / (a + each * (this.pixelsAt(this.at, 0) - pixels));
    if (!Number.isFinite(found)) return;
    this.fixed = +((this.fixed + Math.max(0.05, Math.min(0.9, found))) / 2).toFixed(3);
    this.kept.fixed = this.fixed;
    this.keep();
  }

  /** The next seconds say nothing: loading, a new place. `fresh`: play begins, and the first look may go straight to what fits. */
  calm(seconds: number, fresh = false): void {
    this.seen = [];
    this.last = undefined;
    this.governor.calm(seconds, fresh);
  }
  /** While something covers the picture it may change as it likes: the best time to find out what fits. */
  get unseen(): boolean { return this.governor.unseen; }
  set unseen(on: boolean) { this.governor.unseen = on; }

  /** A level has just begun, and may still turn out to be too much. */
  get trying(): boolean { return !!this.trial; }
  /** The graphics card gave up. True if the level is to blame: then it is already a lower one. Phones drop pages for reasons of their own, so later losses change nothing. */
  lost(): boolean {
    const { trial } = this;
    this.calm(4);
    if (!trial || this.pinned) return false;
    this.trial = undefined;
    write(TRYING, null);
    this.blame(this.at, trial.from);
    const { kept } = this;
    if (kept.choice === 'auto') kept.level ??= this.under(this.at);
    this.keep();
    this.to(kept.choice === 'auto' ? kept.level! : kept.choice);
    return true;
  }

  dispose(): void {
    if (this.trial) write(TRYING, null);
    for (const stop of this.stops.splice(0)) stop();
  }

  // --- Inside -----------------------------------------------------------------------------------------

  private get step(): number { return Math.min(this.governor.step, this.rungs.length - 1); }
  private keep(): void { if (typeof localStorage !== 'undefined') write(KEY, this.kept); }

  /** Never again by itself. Whoever chose it by hand gets back what was there before. */
  private blame(level: Level, from: Choice): void {
    const { kept } = this;
    if (!kept.failed.includes(level)) kept.failed.push(level);
    if (kept.choice === level) kept.choice = from === level ? 'auto' : from;
    if (kept.level === level) Object.assign(kept, { level: this.under(level), step: undefined, loose: undefined, raised: false });
    if (kept.proven === level) kept.proven = undefined;
    this.keep();
  }
  /** The best level below this one that has not failed. The lowest is always allowed: there is nothing else. */
  private under(level: Level): Level {
    for (let i = ORDER.indexOf(level) - 1; i > 0; i--) if (!this.kept.failed.includes(ORDER[i])) return ORDER[i];
    return 'low';
  }
  private begin(from: Choice): void {
    this.trial = { from, left: SETTLE };
    if (!hidden()) write(TRYING, { level: this.at, from });
  }
  private to(level: Level): void {
    this.at = level;
    this.tired = 0;
    this.rungs = this.steps();
    this.restart(this.start());
  }

  private guess(): Level {
    const { card, speed } = probe();
    const { kept } = this;
    kept.card = card;
    kept.step = kept.loose = undefined;
    const cap = capOf(navigator as Navigator & { deviceMemory?: number });
    let at = Math.min(ORDER.indexOf(levelOf(card) ?? 'high'), ORDER.indexOf(cap));
    // A name can promise more than there is, or say nothing. The best level that should run at the full rate without giving up much.
    if (speed) while (at > 0 && (this.pixelsAt(ORDER[at], 2) * FILLS) / speed > SLOW * 1000 * 0.68) at--;
    const level = ORDER[at];
    return kept.failed.includes(level) ? this.under(level) : level;
  }

  private steps(): Rung[] {
    const { choice } = this.kept;
    return ladder(this.hz, !this.pinned && choice !== 'auto' && choice !== 'low');
  }
  private get memory(): Place | undefined { return this.kept.choice === 'auto' ? (this.loose ? this.kept.loose : this.kept.step) : undefined; }
  private start(): number {
    // For pictures: ?quality=low&step=8.
    if (this.pinned) return Math.max(0, Math.min(this.rungs.length - 1, Math.floor(Number(param('step')) || 0)));
    return this.memory && !this.off ? this.nearest(this.memory) : 0;
  }
  /** The same thing on this screen: as much gone, and about as many pictures. */
  private nearest([less, rate]: Place): number {
    const off = (r: Rung) => Math.abs(Math.log(this.hz / r.turns / rate)) * 10 + Math.abs(r.less - less);
    return this.rungs.reduce((best, r, i) => (off(r) < off(this.rungs[best]) ? i : best), 0);
  }
  private place(step: number): Place {
    const { less, turns } = this.rungs[Math.min(step, this.rungs.length - 1)];
    return [less, Math.round(this.hz / turns)];
  }
  /** Begins anew: the steps, or what is known about them, are others. */
  private restart(step: number): void {
    const { unseen } = this.governor;
    this.governor = this.fresh(step);
    this.governor.unseen = unseen;
    this.seen = [];
    this.last = undefined;
    this.apply();
  }
  private fresh(step: number): Governor {
    const { rungs } = this;
    const governor = new Governor(Math.min(step, rungs.length - 1), rungs, SLOW, (i) => {
      const { less, gone = 0 } = rungs[i];
      return (this.fixed + ((1 - this.fixed) * this.pixelsAt(this.at, less)) / this.pixelsAt(this.at, 0)) * (1 - 0.03 * gone);
    });
    // An earlier visit has measured it.
    governor.trusted = !!this.memory;
    return governor;
  }

  private apply(): void {
    const s = { ...(this.phone ? PHONES : LEVELS)[this.at] };
    for (const { size, to } of LESS.slice(0, this.rungs[this.step].less + 1)) {
      s.size = size ?? s.size;
      if (!to) continue;
      for (const key of ['shadow', 'density', 'reach'] as const) if (to[key] !== undefined) s[key] = Math.min(s[key], to[key]);
      if (to.every) s.every = Math.max(s.every, to.every);
      if (to.few && this.at === 'low') s.few = true;
    }
    Object.assign(this.now, s);
    this.version++;
  }

  private plug(nav: Navigator & { getBattery?: () => Promise<EventTarget & { charging: boolean }> }): void {
    void nav?.getBattery?.().then((battery) => {
      const look = () => {
        this.loose = !battery.charging;
        if (this.off) return;
        if (this.played) this.governor.renew();
        else this.restart(this.start());
      };
      battery.addEventListener('chargingchange', look);
      this.stops.push(() => battery.removeEventListener('chargingchange', look));
      if (!battery.charging) look();
    }).catch(() => undefined);
  }

  /** Seconds of play on this visit. */
  private long = 0;
  /** Seconds in a poor state on a level that could be simpler. */
  private tired = 0;
  /** Whether the level above should do, going by what this one takes. */
  private suits(level: Level): boolean {
    if (this.seen.length < 5) return false;
    const more = this.fixed + ((1 - this.fixed) * this.pixelsAt(level, 0)) / this.pixelsAt(this.at, this.rungs[this.step].less);
    return middle(this.seen) * more * 1.3 < SLOW * 0.7;
  }
  /** For the next visit: another level is another picture, so nobody sees it change while playing. */
  private remember(dt: number): void {
    const { kept } = this;
    // A glance at the page says nothing about it, least of all before the screen has been timed.
    this.long += dt;
    if (kept.choice !== 'auto' || !kept.level || !this.timed || this.long < 10) return;
    const { settled, idle } = this.governor;
    const { even, less } = this.rungs[this.step];
    const at = ORDER.indexOf(this.at);
    const place = this.loose ? 'loose' : 'step';
    this.tired = even || less > FAIR ? this.tired + dt : 0;
    let next: { level: Level; step?: Place } = { level: this.at, step: this.place(settled) };
    const above = ORDER[at + 1];
    if (this.tired > 60 && at > 0) next = { level: ORDER[at - 1] };
    // Doing very well for two minutes.
    else if (idle > 120 && above && !kept.failed.includes(above) && at < ORDER.indexOf(capOf(navigator)) && (!kept.best || at < ORDER.indexOf(kept.best)) && (kept.level === above || this.suits(above))) next = { level: above };
    if (next.level === kept.level && next.step?.join() === kept[place]?.join()) return;
    // What came back down is not tried again before a new first guess.
    if (ORDER.indexOf(next.level) < at) kept.best = kept.raised ? next.level : undefined;
    kept.raised = ORDER.indexOf(next.level) > at || (kept.raised && next.level === this.at);
    // Steps of one level say nothing about another.
    if (next.level !== kept.level) kept.step = kept.loose = undefined;
    kept.level = next.level;
    kept[place] = next.step;
    this.keep();
  }
}
