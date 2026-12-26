/**
 * Takes out of a WebAssembly file what a game never calls. Nothing is compiled again: a function that nothing can
 * reach any more becomes an empty one that stops the game if it is called after all. Every other function, its
 * number and all data stay byte for byte, so physics falls exactly as before.
 */

/** No numbers of its own, `unreachable`, the end. */
const EMPTY = Uint8Array.of(0, 0, 0x0b);

/** `unused` are patterns for names the file exports. Each must match something, so a list that went stale ends the build. */
export function lean(file: Uint8Array, unused: RegExp[]): Uint8Array<ArrayBuffer> {
  let p = 8;
  const fail = (why: string): never => { throw new Error(`Cannot make this WebAssembly file smaller: ${why}. Correct the list of unused names, or leave the list out.`); };
  const u32 = () => {
    let v = 0;
    for (let shift = 0; ; shift += 7) {
      const b = file[p++];
      v += (b & 127) * 2 ** shift;
      if (b < 128) return v;
    }
  };
  const skip = (n = 1) => { while (n-- > 0) while (file[p++] > 127); };
  const parts: { id: number; from: number; at: number; to: number }[] = [];
  while (p < file.length) {
    const from = p, id = file[p++], size = u32();
    parts.push({ id, from, at: p, to: p + size });
    p += size;
  }
  const open = (id: number) => {
    const part = parts.find((s) => s.id === id);
    if (!part) return 0;
    p = part.at;
    return u32();
  };
  if (parts.some((s) => s.id === 8)) fail('it starts by itself');

  let brought = 0;
  for (let n = open(2); n > 0; n--) {
    for (let k = 0; k < 2; k++) { const l = u32(); p += l; }
    if (file[p++] !== 0) fail('it imports more than functions');
    skip();
    brought++;
  }
  const roots: number[] = [], dropped = unused.map(() => 0);
  for (let n = open(7); n > 0; n--) {
    const l = u32(), name = new TextDecoder().decode(file.subarray(p, (p += l))), kind = file[p++], i = u32();
    if (kind !== 0) continue;
    const rule = unused.findIndex((r) => r.test(name));
    if (rule < 0) roots.push(i); else dropped[rule]++;
  }
  if (dropped.includes(0)) fail(`nothing in it is called ${unused[dropped.indexOf(0)]}`);
  // Whatever is called by its place in a table counts as reached.
  for (let n = open(9); n > 0; n--) {
    if (u32() !== 0 || file[p++] !== 0x41) fail('its table has a shape this does not know');
    skip();
    if (file[p++] !== 0x0b) fail('its table has a shape this does not know');
    for (let m = u32(); m > 0; m--) roots.push(u32());
  }
  // A constant may hold a function too, and finding out would need every type.
  for (let n = open(6); n > 0; n--) {
    skip(); p++;
    const op = file[p++];
    if (op === 0x41 || op === 0x42 || op === 0x23) skip(); else if (op === 0x43) p += 4; else if (op === 0x44) p += 8; else fail('its globals have a shape this does not know');
    if (file[p++] !== 0x0b) fail('its globals have a shape this does not know');
  }

  const bodies: [number, number][] = [];
  for (let n = open(10); n > 0; n--) { const l = u32(); bodies.push([p, p + l]); p += l; }
  /** The functions one function calls. Every instruction is read, and one we do not know ends the build. */
  const calls = ([from, to]: [number, number]) => {
    const out: number[] = [];
    p = from;
    for (let n = u32(); n > 0; n--) { skip(); p++; }
    while (p < to) {
      const op = file[p++];
      if (op === 0x10 || op === 0xd2) out.push(u32());
      else if ((op >= 0x02 && op <= 0x04) || op === 0x0c || op === 0x0d || (op >= 0x20 && op <= 0x26) || (op >= 0x3f && op <= 0x42) || op === 0xd0) skip();
      else if (op === 0x11 || (op >= 0x28 && op <= 0x3e)) skip(2);
      else if (op === 0x0e) skip(u32() + 1);
      else if (op === 0x1c) skip(u32());
      else if (op === 0x43) p += 4;
      else if (op === 0x44) p += 8;
      else if (op === 0xfc) {
        const more = u32();
        if (more > 17) fail(`instruction fc ${more} is new`);
        if (more > 7) skip([8, 10, 12, 14].includes(more) ? 2 : 1);
      } else if (!(op <= 0x01 || op === 0x05 || op === 0x0b || op === 0x0f || op === 0x1a || op === 0x1b || (op >= 0x45 && op <= 0xc4) || op === 0xd1)) fail(`instruction ${op.toString(16)} is new`);
    }
    if (p !== to) fail('a function ends too late');
    return out;
  };
  const reached = new Set<number>();
  while (roots.length) {
    const i = roots.pop()!;
    if (i < brought || reached.has(i)) continue;
    reached.add(i);
    for (const next of calls(bodies[i - brought])) roots.push(next);
  }

  const number = (v: number) => {
    const out: number[] = [];
    for (; v > 127; v = Math.floor(v / 128)) out.push((v % 128) | 128);
    return Uint8Array.from([...out, v]);
  };
  const code = [number(bodies.length)];
  bodies.forEach(([from, to], i) => {
    const body = reached.has(i + brought) ? file.subarray(from, to) : EMPTY;
    code.push(number(body.length), Uint8Array.from(body));
  });
  const out = [Uint8Array.from(file.subarray(0, 8))];
  for (const s of parts) {
    if (s.id === 10) out.push(Uint8Array.of(10), number(code.reduce((n, c) => n + c.length, 0)), ...code);
    else out.push(Uint8Array.from(file.subarray(s.from, s.to)));
  }
  const all = new Uint8Array(out.reduce((n, c) => n + c.length, 0));
  out.reduce((at, c) => (all.set(c, at), at + c.length), 0);
  return all;
}
