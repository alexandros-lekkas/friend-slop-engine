/**
 * Keeps the finished sounds in this browser, so that the next visit does not have to make them again: that can be ten seconds
 * of work. Whatever goes wrong here (a private window, no room left), they are simply made anew.
 */
import type { Wave } from './dsp.ts';

export interface Kept { name: string; take: number; rate: number; /** The loudest sample; the rest is 16 bit. */ top: number; data: Int16Array<ArrayBuffer> }

const done = <T>(r: IDBRequest<T>): Promise<T> => new Promise((yes, no) => { r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error); });
const closed = (t: IDBTransaction): Promise<void> => new Promise((yes, no) => { t.oncomplete = () => yes(); t.onerror = t.onabort = () => no(t.error); });
/** A browser that does not answer must not cost anybody the sound. */
const soon = <T>(what: Promise<T>, ms: number): Promise<T | undefined> => Promise.race([what.catch(() => undefined), new Promise<undefined>((yes) => setTimeout(() => yes(undefined), ms))]);

export function pack(name: string, take: number, rate: number, wave: Wave): Kept {
  let top = 1e-9;
  for (let i = 0; i < wave.length; i++) top = Math.max(top, Math.abs(wave[i]));
  const data = new Int16Array(wave.length);
  for (let i = 0; i < wave.length; i++) data[i] = Math.round((wave[i] / top) * 32767);
  return { name, take, rate, top, data };
}
export function unpack({ top, data }: Kept): Wave {
  const wave = new Float32Array(data.length);
  for (let i = 0; i < data.length; i++) wave[i] = (data[i] / 32767) * top;
  return wave;
}
export const place = (name: string, take: number) => `${name} ${take}`;

export class Shelf {
  private db: IDBDatabase;
  private version: string;
  private constructor(db: IDBDatabase, version: string) { this.db = db; this.version = version; }

  /** `version` names the code that made the sounds. Other code, other sounds: what an older one left is thrown away, unless only `reading`. */
  static open(name: string, version: string, reading: boolean): Promise<Shelf | undefined> {
    return soon((async () => {
      const ask = indexedDB.open(name, 1);
      ask.onupgradeneeded = () => { ask.result.createObjectStore('sounds'); ask.result.createObjectStore('about'); };
      const db = await done(ask);
      // Another tab may want to throw it all away.
      db.onversionchange = () => db.close();
      if (!reading) {
        const t = db.transaction(['sounds', 'about'], 'readwrite');
        if (await done(t.objectStore('about').get('version')) !== version) { t.objectStore('sounds').clear(); t.objectStore('about').put(version, 'version'); }
        await closed(t);
      }
      return new Shelf(db, version);
    })(), 2000);
  }

  /** What is there of these places. A new version in another tab may clear the shelf at any moment, so each look asks again whose it is. */
  async read(places: string[]): Promise<(Kept | undefined)[]> {
    return (await soon((async () => {
      const t = this.db.transaction(['sounds', 'about']);
      const [version, ...list] = await Promise.all([done(t.objectStore('about').get('version')), ...places.map((p) => done(t.objectStore('sounds').get(p)))]);
      return version === this.version ? list as (Kept | undefined)[] : [];
    })(), 6000)) ?? [];
  }
  /** Whether it was done, and in good time. */
  async write(list: Kept[]): Promise<boolean> {
    return !!(await soon((async () => {
      const t = this.db.transaction(['sounds', 'about'], 'readwrite');
      if (await done(t.objectStore('about').get('version')) !== this.version) return false;
      for (const k of list) t.objectStore('sounds').put(k, place(k.name, k.take));
      await closed(t);
      return true;
    })(), 4000));
  }
}
