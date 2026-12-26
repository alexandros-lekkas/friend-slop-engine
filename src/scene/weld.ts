/**
 * Points that are the same in every way count as one. Without this a shape without shared points is all seams, and
 * nothing in it can be simplified.
 */
export function weld(index: Uint32Array, position: Float32Array, extra: Float32Array, wide: number): Uint32Array {
  const count = position.length / 3;
  const p = new Uint32Array(position.buffer, position.byteOffset, position.length);
  const e = new Uint32Array(extra.buffer, extra.byteOffset, extra.length);
  let size = 16;
  while (size < count * 2) size *= 2;
  const table = new Int32Array(size).fill(-1);
  const same = new Uint32Array(count);
  const equal = (a: number, b: number) => {
    for (let k = 0; k < 3; k++) if (p[a * 3 + k] !== p[b * 3 + k]) return false;
    for (let k = 0; k < wide; k++) if (e[a * wide + k] !== e[b * wide + k]) return false;
    return true;
  };
  for (let i = 0; i < count; i++) {
    let h = 0x811c9dc5;
    for (let k = 0; k < 3; k++) h = Math.imul(h ^ p[i * 3 + k], 0x5bd1e995) ^ (h >>> 15);
    for (let k = 0; k < wide; k++) h = Math.imul(h ^ e[i * wide + k], 0x5bd1e995) ^ (h >>> 15);
    let at = (h ^ (h >>> 13)) & (size - 1);
    while (table[at] >= 0 && !equal(table[at], i)) at = (at + 1) & (size - 1);
    if (table[at] < 0) table[at] = i;
    same[i] = table[at];
  }
  const out = new Uint32Array(index.length);
  for (let k = 0; k < index.length; k++) out[k] = same[index[k]];
  return out;
}
