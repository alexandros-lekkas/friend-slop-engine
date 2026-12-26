/** Makes people off to the side, so that the page never waits, and keeps them for the next visit. */
import { mould, type Mould, type MouldOptions } from './mould.ts';
import { dye, type Looks } from './looks.ts';
import { painting } from './prints.ts';
import { bodyOf, buildOf } from './body.ts';
import { ready } from '../scene/thin.worker.ts';

/** `quick`: if this one has not been kept from an earlier visit, a rough one will do for now. `cell` if this machine is better off with fewer points. */
export interface Order { id: number; looks: Looks; quick: boolean; picture: number; cell?: number }
export interface Made { id: number; mould?: Mould; picture?: ImageBitmap; rough?: boolean; error?: string }
/** A third of the work, and good for the seconds until the fine one is there. Any coarser, and hems come out in rags. */
const ROUGH: MouldOptions = { cell: 0.017, errors: [0.0014, 0.004, 0.012] };

/** The cloth of somebody, painted. */
export const paint = (looks: Looks, size: number): ImageBitmap => painting(bodyOf(buildOf(looks.build)), { top: dye(looks.top ?? { kind: 'tee' }), low: dye(looks.bottom ?? { kind: 'shorts' }), hat: dye(looks.hat) }, size).transferToImageBitmap();

const done = <T>(r: IDBRequest<T>): Promise<T> => new Promise((yes, no) => { r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error); });
/** Whatever goes wrong here (a private window, no room left), people are simply made anew. */
const soon = <T>(what: Promise<T>): Promise<T | undefined> => Promise.race([what.catch(() => undefined), new Promise<undefined>((yes) => setTimeout(yes, 1500))]);
let shelf: Promise<IDBDatabase | undefined> | undefined;
/** Only a published game keeps people: there the name of this file changes with the code, and other code makes other people. */
function open(): Promise<IDBDatabase | undefined> {
  const file = self.location.pathname.split('/').pop()!, name = self.location.pathname.replace(file, 'people');
  return (shelf ??= !/-[\w-]{8}\.js$/.test(file) ? Promise.resolve(undefined) : soon((async () => {
    const ask = indexedDB.open(name, 1);
    ask.onupgradeneeded = () => { ask.result.createObjectStore('people'); ask.result.createObjectStore('about'); };
    const db = await done(ask), t = db.transaction(['people', 'about'], 'readwrite');
    db.onversionchange = () => db.close();
    if (await done(t.objectStore('about').get('file')) !== file) { t.objectStore('people').clear(); t.objectStore('about').put(file, 'file'); }
    return db;
  })()));
}

export async function make({ id, looks, quick, picture, cell }: Order): Promise<Made> {
  const key = JSON.stringify(looks), db = typeof indexedDB === 'undefined' ? undefined : await open();
  const kept = db && await soon(done<Mould | undefined>(db.transaction('people').objectStore('people').get(key)));
  if (kept) return { id, mould: kept, picture: paint(looks, picture) };
  await ready;
  if (quick) return { id, mould: mould(looks, ROUGH), picture: paint(looks, picture), rough: true };
  const made = mould(looks, { cell });
  if (db) try { db.transaction('people', 'readwrite').objectStore('people').put(made, key); } catch { /* No room: next time again. */ }
  return { id, mould: made };
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) self.onmessage = async ({ data }: MessageEvent<Order>) => {
  let made: Made;
  try { made = await make(data); } catch (e) { made = { id: data.id, error: String(e) }; }
  const { mould: m, picture } = made;
  (self as unknown as Worker).postMessage(made, [...(m ? [m.position, m.normal, m.color, m.uv, m.bone, m.weight, m.chart.data, m.arms, ...m.lists].map((l) => l.buffer) : []), ...(picture ? [picture] : [])] as Transferable[]);
};
