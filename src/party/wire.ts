/** What goes over the fast channel, as bytes. Each message stands alone, so a lost one never makes the next one useless. */
import type { Body, Input } from '../play/input.ts';

export interface Fast {
  epoch: number;
  /** The host's tick, its clock then, and the last input of mine that it had used. */
  n: number;
  clock: number;
  ack: number;
  players: Body[];
  movers: Body[];
}
const HEAD = 24, BODY = 40;
/** As many bodies as fit in one packet on any network. A bigger message would be lost whole when any piece of it is. */
export const BODIES = 28;

export function packFast({ epoch, n, clock, ack, players, movers }: Fast): ArrayBuffer {
  const v = new DataView(new ArrayBuffer(HEAD + BODY * (players.length + movers.length)));
  v.setUint8(0, 1);
  v.setUint8(1, epoch);
  v.setUint32(2, n);
  v.setFloat64(6, clock);
  v.setUint32(14, ack);
  v.setUint16(18, players.length);
  v.setUint16(20, movers.length);
  let at = HEAD;
  for (const list of [players, movers]) for (const b of list) {
    v.setUint32(at, b.id);
    [b.x, b.y, b.z, b.vx, b.vy, b.vz, b.yaw, b.pitch].forEach((x, i) => v.setFloat32(at + 4 + i * 4, x));
    v.setInt32(at + 36, b.feet ?? 0);
    at += BODY;
  }
  return v.buffer;
}
/** Nothing when any of it is odd: it comes from somebody else's browser. */
export function readFast(data: ArrayBuffer): Fast | undefined {
  const v = new DataView(data);
  if (data.byteLength < HEAD || v.getUint8(0) !== 1) return;
  const count = v.getUint16(18), all = count + v.getUint16(20), clock = v.getFloat64(6);
  if (data.byteLength !== HEAD + BODY * all || !Number.isFinite(clock)) return;
  const bodies: Body[] = [];
  for (let at = HEAD; at < data.byteLength; at += BODY) {
    const f = (i: number) => v.getFloat32(at + 4 + i * 4);
    const b: Body = { id: v.getUint32(at), x: f(0), y: f(1), z: f(2), vx: f(3), vy: f(4), vz: f(5), yaw: f(6), pitch: f(7), feet: v.getInt32(at + 36) };
    if (!sound(b)) return;
    bodies.push(b);
  }
  return { epoch: v.getUint8(1), n: v.getUint32(2), clock, ack: v.getUint32(14), players: bodies.slice(0, count), movers: bodies.slice(count) };
}
/** Real numbers, and none so big that a loop over the distance would stop the page. */
export const sound = (b: Body): boolean =>
  Math.abs(b.x) < 1e7 && Math.abs(b.y) < 1e7 && Math.abs(b.z) < 1e7 && Math.abs(b.vx) < 1e6 && Math.abs(b.vy) < 1e6 && Math.abs(b.vz) < 1e6 && Math.abs(b.yaw) < 1e6 && Math.abs(b.pitch) < 1e6;

const KEYS = 16, FINE = 32767;
/** Inputs with the numbers `first`, `first + 1`, and so on. */
export function packInputs(epoch: number, first: number, inputs: Input[]): ArrayBuffer {
  const v = new DataView(new ArrayBuffer(8 + KEYS * inputs.length));
  v.setUint8(0, 2);
  v.setUint8(1, epoch);
  v.setUint32(2, first);
  inputs.forEach((p, i) => {
    const at = 8 + i * KEYS;
    v.setInt16(at, Math.round(p.mx * FINE));
    v.setInt16(at + 2, Math.round(p.mz * FINE));
    v.setFloat32(at + 4, p.yaw);
    v.setFloat32(at + 8, p.pitch);
    v.setUint32(at + 12, p.buttons);
  });
  return v.buffer;
}
export function readInputs(data: ArrayBuffer): { epoch: number; first: number; inputs: Input[] } | undefined {
  const v = new DataView(data), n = (data.byteLength - 8) / KEYS;
  if (data.byteLength < 8 || v.getUint8(0) !== 2 || !Number.isInteger(n) || n > 32) return;
  const inputs: Input[] = [];
  for (let at = 8; at < data.byteLength; at += KEYS) {
    const input = { mx: v.getInt16(at) / FINE, mz: v.getInt16(at + 2) / FINE, yaw: v.getFloat32(at + 4), pitch: v.getFloat32(at + 8), buttons: v.getUint32(at + 12) };
    if (!(Math.abs(input.yaw) < 1e6 && Math.abs(input.pitch) < 10)) return;
    inputs.push(input);
  }
  return { epoch: v.getUint8(1), first: v.getUint32(2), inputs };
}
/** An input as the other side will read it. Both move by this and never by the raw one, so both get the same answer. */
export function exact(i: Input): Input {
  // A hair under 1: rounding must not make anybody faster.
  const over = Math.max(1, Math.hypot(i.mx, i.mz) * 1.00005);
  return { mx: Math.round((i.mx / over) * FINE) / FINE, mz: Math.round((i.mz / over) * FINE) / FINE, yaw: Math.fround(i.yaw), pitch: Math.fround(i.pitch), buttons: i.buttons >>> 0 };
}
/** The same for what a stranger sent, who may claim to run faster than anybody can. */
export function fair(i: Input): Input {
  const over = Math.hypot(i.mx, i.mz);
  return over > 1.0001 ? { ...i, mx: i.mx / over, mz: i.mz / over } : i;
}
