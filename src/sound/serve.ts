/**
 * The worker side of sound: makes every sound of a game's bank away from the page, so the game never waits for them.
 * A game's `sounds.worker.ts` is one call: `serve({ jump: { make: (rng) => ... } })`. Everything a recipe needs is exported from here too.
 */
import { about, isFile, order, takesOf, type Ask, type Bank, type MadeSound, type Told } from './bank.ts';
import { RATE, bright, finish, seeded, thinned, type Wave } from './dsp.ts';
import { Shelf, pack, place, unpack, type Kept } from './shelf.ts';

export * from './dsp.ts';
export * from './stuff.ts';
export * from './presets.ts';
export * from './instruments.ts';
export type { About, Bank, Bus, FileSound, MadeSound, Recipe } from './bank.ts';

/** One finished take, the same every time. For the worker, and for tests and tools that look at a sound without a browser. */
export function render(name: string, r: MadeSound, take = 0): Wave {
  let seed = take * 101 + 7;
  for (let i = 0; i < name.length; i++) seed = Math.imul(seed ^ name.charCodeAt(i), 16777619);
  const wave = finish(r.make(seeded(seed), take), r.lufs ?? -23, r.loop);
  for (let i = 0; i < wave.length; i++) if (!Number.isFinite(wave[i])) throw new Error(`"${name}" has a sample that is not a number at ${(i / RATE).toFixed(3)} s. Look for a division by zero or a time outside a curve.`);
  return wave;
}

export interface ServeOptions {
  /** Names this version of the sounds, for a build whose worker file has no fingerprint in its name. Vite's has one, and `vite dev` keeps nothing: there the sounds change all the time. */
  version?: string;
}

const breathe = (ms = 0) => new Promise((yes) => setTimeout(yes, ms));
/** So many are read from the shelf at once, and so many put back at once. */
const BATCH = 24;

export function serve(bank: Bank, options: ServeOptions = {}): void {
  const here = self as unknown as { postMessage(m: Told, give?: Transferable[]): void; onmessage: ((e: MessageEvent<Ask>) => void) | null; location?: Location; navigator?: { locks?: LockManager } };
  const post = (m: Told) => here.postMessage(m, m.t === 'sound' ? [m.wave.buffer as ArrayBuffer] : []);
  const file = here.location?.pathname ?? '';
  const mark = options.version ?? (/-[\w-]{8}\.js$/.test(file) ? file : '');
  let small = false;
  /** A match goes on, on a machine that has little to spare: pictures come first. */
  let ease = false;
  let queue: [name: string, take: number][] = [];
  let shelf: Shelf | undefined;
  let writes = false;
  let busy = false;
  let [made, kept] = [0, 0];
  const looked = new Set<string>();
  const finished = new Set<string>();
  let shelve: Kept[] = [];

  const put = async () => {
    const list = shelve;
    shelve = [];
    if (list.length && writes && !(await shelf!.write(list))) writes = false;
  };
  const send = (name: string, take: number, rate: number, wave: Wave) => { finished.add(place(name, take)); post({ t: 'sound', name, take, rate, wave }); };

  async function work(): Promise<void> {
    if (busy) return;
    busy = true;
    while (queue.length) {
      const [name, take] = queue[0];
      if (shelf && !looked.has(place(name, take))) {
        const batch = queue.filter((q) => !looked.has(place(...q))).slice(0, BATCH);
        for (const q of batch) looked.add(place(...q));
        for (const k of await shelf.read(batch.map((q) => place(...q)))) if (k) { kept++; send(k.name, k.take, k.rate, unpack(k)); }
        queue = queue.filter((q) => !finished.has(place(...q)));
        continue;
      }
      queue.shift();
      const from = performance.now();
      try {
        const r = bank[name] as MadeSound;
        const wave = render(name, r, take);
        // A phone does without the top octave, which its speaker cannot play anyway.
        const by = r.dull || !bright(wave) ? 2 : small ? 1.5 : 1;
        const thin = thinned(wave, by, !!r.loop);
        made++;
        if (writes) { shelve.push(pack(name, take, RATE / by, thin)); if (shelve.length >= BATCH) void put(); }
        send(name, take, RATE / by, thin);
      } catch (e) {
        finished.add(place(name, take));
        post({ t: 'broken', name, why: e instanceof Error ? e.message : String(e) });
      }
      // More takes of the same can wait longer than the first of each.
      await breathe(ease ? Math.min(1500, (performance.now() - from) * (take ? 3 : 1)) : 0);
    }
    await put();
    busy = false;
    if (queue.length) return work();
    post({ t: 'done', made, kept, more: Object.entries(bank).some(([n, r]) => !isFile(r) && r.rare && !finished.has(place(n, 0))) });
  }

  /** Only one tab at a time fills the shelf. It keeps the lock until its worker is done with. */
  const alone = (name: string) => new Promise<boolean>((yes) => {
    const locks = here.navigator?.locks;
    if (!locks) { yes(true); return; }
    locks.request(name, { ifAvailable: true }, (lock) => { yes(!!lock); return lock ? new Promise<void>(() => undefined) : undefined; }).catch(() => yes(true));
  });

  async function start(): Promise<void> {
    busy = true;
    if (mark && typeof indexedDB !== 'undefined') {
      // Several games may live on one address, each in a folder of its own.
      const name = `sounds ${file.slice(0, file.lastIndexOf('/') + 1)}`;
      writes = await alone(name);
      shelf = await Shelf.open(name, `${mark} ${small ? 'small' : 'all'}`, !writes);
      writes &&= !!shelf;
    }
    busy = false;
    return work();
  }

  /** To the front of the queue with it, whether it was in there or is rare. */
  function need(name: string): void {
    const r = bank[name];
    if (!r || isFile(r)) return;
    const list = Array.from({ length: takesOf(r, small) }, (_, k): [string, number] => [name, k]).filter((q) => !finished.has(place(...q)));
    if (!list.length) return;
    const rest = queue.filter((q) => q[0] !== name);
    // One take now, or it would wait for all of them. The others of a rare one come next.
    queue = [list[0], ...(r.rare ? list.slice(1) : []), ...rest, ...(r.rare ? [] : list.slice(1))];
    void work();
  }

  here.onmessage = ({ data }) => {
    if (data.t === 'ease') ease = data.on;
    else if (data.t === 'need') need(data.name);
    else if (!queue.length && !finished.size) { small = data.small; queue = [...queue, ...order(bank, small)]; void start(); }
  };
  post({ t: 'bank', about: about(bank) });
}
