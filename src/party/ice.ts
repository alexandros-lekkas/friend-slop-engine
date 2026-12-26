/**
 * The servers that help two browsers find a way to each other. STUN only tells them their own address. The relay, whose address
 * comes from `/party/ice` or wherever the game says (RoomOptions.ice), carries what cannot go directly: two people on mobile data, say. Without an answer all goes on without it.
 */
const STUN: RTCIceServer = { urls: 'stun:stun.cloudflare.com:3478' };
const FRESH = 20 * 60_000;
const AGAIN = 60_000;
/** So long a new line waits for the answer. Without a relay from the start it would need a second try. */
const WAIT = 1500;

let servers: RTCIceServer[] = [];
let asked = -Infinity;
let asking: Promise<void> | undefined;

const fits = (s: unknown): s is RTCIceServer => {
  const urls = (s as RTCIceServer | null)?.urls;
  return (Array.isArray(urls) ? urls : [urls]).every((u) => typeof u === 'string' && /^(stun|turn)s?:/.test(u));
};
/** Call it as soon as somebody is likely to play with others. Costs nothing when the answer is known. */
export const askIce = (base = '/party'): Promise<void> | undefined => askIceAt(`${base}/ice`);
export function askIceAt(address: string | undefined): Promise<void> | undefined {
  if (!address || asking || performance.now() - asked < (servers.length ? FRESH : AGAIN)) return asking;
  asked = performance.now();
  return (asking = (async () => {
    try {
      const answer = await fetch(address, { signal: AbortSignal.timeout(8000) });
      const said = answer.ok ? await answer.json() : [];
      const list: unknown = Array.isArray(said) ? said : said?.iceServers;
      servers = Array.isArray(list) ? list.filter(fits) : [];
    } catch {
      // Offline, or a server without it.
    }
    asking = undefined;
  })());
}
/** `?test&relay` in the address: only the relay, to see whether it works. */
const only = () => { const q = new URLSearchParams(location.search); return q.has('test') && q.has('relay'); };
export async function iceConfig(address?: string): Promise<RTCConfiguration> {
  const soon = askIceAt(address);
  if (soon && !servers.length) await Promise.race([soon, new Promise((done) => setTimeout(done, WAIT))]);
  return { iceServers: [STUN, ...servers], bundlePolicy: 'max-bundle', ...(only() && { iceTransportPolicy: 'relay' as const }) };
}
