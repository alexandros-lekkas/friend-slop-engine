/**
 * What this tab remembers about a room: the secret of my seat, and a world that nobody else can keep alive.
 * It is in sessionStorage, which a reload keeps. But a duplicated tab gets a copy of it, so a tab that is alive holds a lock on its
 * secret: the copy finds it taken and is somebody new, and the two do not throw each other out.
 */
const read = (key: string): unknown => {
  try { return JSON.parse(sessionStorage.getItem(key) ?? 'null'); } catch { return null; }
};
const write = (key: string, value: unknown): void => {
  try {
    if (value === undefined) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Full or not allowed: then a reload is somebody new.
  }
};

const held = new Map<string, () => void>();
function take(token: string, how: LockOptions): Promise<boolean> {
  if (held.has(token)) return Promise.resolve(true);
  // Only secure pages have locks. Without them a copied tab takes the seat over, and the first one is told so.
  if (!globalThis.navigator?.locks) return Promise.resolve(true);
  return new Promise((done) => {
    navigator.locks.request(`party ${token}`, how, (lock) => {
      done(!!lock);
      return lock ? new Promise<void>((free) => held.set(token, free)) : undefined;
    }).catch(() => { held.delete(token); done(false); });
  });
}
export function keepSeat(code: string, token: string): void {
  write(`party ${code}`, token);
  void take(token, { ifAvailable: true });
}
/** My token for this room, if there is one and no other tab is using it. */
export async function mySeat(code: string): Promise<string | undefined> {
  const token = read(`party ${code}`);
  if (typeof token !== 'string' || held.has(token)) return undefined;
  // The page before a reload may hold it a moment longer. A copied tab was not reloaded, so after a reload it is surely mine.
  const again = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload';
  if (again) return (await take(token, { steal: true })) ? token : undefined;
  for (let i = 0; i < 4; i++) {
    if (await take(token, { ifAvailable: true })) return token;
    await new Promise((done) => setTimeout(done, 100));
  }
  return undefined;
}
export function freeSeat(token: string): void {
  held.get(token)?.();
  held.delete(token);
}

export interface Alone { me: number; world: unknown; owners: [seat: number, owner: number][] }
const KEPT = 40 * 60_000;
export const keepWorld = (code: string, alone: Alone | undefined): void => write(`party world ${code}`, alone && { at: Date.now(), ...alone });
export function keptWorld(code: string): Alone | undefined {
  const kept = read(`party world ${code}`) as (Alone & { at: number }) | null;
  return kept && Number.isInteger(kept.me) && kept.world && Array.isArray(kept.owners) && Date.now() - kept.at < KEPT ? kept : undefined;
}
