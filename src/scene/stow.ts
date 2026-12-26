/**
 * Large lists of numbers that only the graphics card needs. Once it has them, the page's copy moves into a Blob, which
 * the browser keeps outside the page, where it does not count towards what a phone allows one. It comes back only when
 * the card has lost its memory.
 */
import * as THREE from 'three';

type List = THREE.BufferAttribute['array'];
interface Stowed { lists: Map<THREE.BufferAttribute, { blob: Blob; type: new (from: ArrayBuffer | number) => List }>; hidden?: { start: number; count: number } }
const all = new Map<THREE.BufferGeometry, Stowed>();
const nothing = () => undefined;
let lost = false;
let listening = false;

/** One at a time and between pictures, because each has to be copied once. */
let line: Promise<unknown> = Promise.resolve();
const soon = (work: () => void) => (line = line.then(() => new Promise<void>((done) => setTimeout(() => { work(); done(); }, 30))));

/**
 * Drops the page's copy of a shape once the card has it. Only for shapes nobody reads or changes any more: raycasts and
 * bounds need the numbers, so work out bounds first (this does). `names`: which lists, else all of them. The list of
 * triangles always stays. Lists shared with another shape must be stowed for both or for neither.
 */
export function stow(g: THREE.BufferGeometry, names: readonly string[] = Object.keys(g.attributes)): void {
  if (typeof document === 'undefined' || all.has(g)) return;
  if (!g.boundingSphere) g.computeBoundingSphere();
  if (!g.boundingBox) g.computeBoundingBox();
  listen();
  const it: Stowed = { lists: new Map() };
  all.set(g, it);
  for (const name of names) {
    const list = g.attributes[name];
    // Lists that share one block come and go together, which this does not follow.
    if (list instanceof THREE.BufferAttribute) watch(g, it, list);
  }
}
/** Forgets a shape. Call it before `dispose()` when the shape is gone for good. */
export function unstow(g: THREE.BufferGeometry): void {
  all.delete(g);
}
function watch(g: THREE.BufferGeometry, it: Stowed, list: THREE.BufferAttribute): void {
  list.onUpload(() => {
    list.onUpload(nothing);
    void soon(() => {
      // Gone by now, or the card has lost it again.
      if (all.get(g) !== it) return;
      if (lost) return watch(g, it, list);
      const { array } = list;
      if (!it.lists.has(list)) it.lists.set(list, { blob: new Blob([array as Float32Array<ArrayBuffer>]), type: array.constructor as new (from: ArrayBuffer | number) => List });
      list.array = new (it.lists.get(list)!.type)(0);
    });
  });
}
const away = (it: Stowed) => [...it.lists].filter(([list]) => !list.array.length);

async function back(g: THREE.BufferGeometry, it: Stowed): Promise<void> {
  const read = await Promise.all(away(it).map(async ([list, { blob, type }]) => [list, new type(await blob.arrayBuffer())] as const));
  if (all.get(g) !== it) return;
  // The card may have been given the empty lists already, and it cannot make a list longer.
  g.dispose();
  for (const [list, array] of read) {
    list.array = array;
    watch(g, it, list);
  }
  if (it.hidden) g.setDrawRange(it.hidden.start, it.hidden.count);
  it.hidden = undefined;
}
function listen(): void {
  if (listening) return;
  listening = true;
  // On the way down, so the shapes are put away before three.js hears of it.
  document.addEventListener('webglcontextlost', () => {
    lost = true;
    for (const [g, it] of all) if (!it.hidden && away(it).length) {
      it.hidden = { ...g.drawRange };
      // Not drawn before its lists are here again.
      g.setDrawRange(0, 0);
    }
  }, true);
  document.addEventListener('webglcontextrestored', () => {
    lost = false;
    for (const [g, it] of all) if (it.hidden) back(g, it).catch((e: unknown) => console.error('A shape did not come back after the graphics card lost it', e));
  }, true);
}
