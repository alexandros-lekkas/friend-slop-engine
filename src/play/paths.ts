/** Ways to walk: points joined by lines. The shortest route between two places, and one map for all who go to the same place. */
import { hypot } from './exact.ts';
import type { Solids } from './solids.ts';

export interface Spot { x: number; z: number; y?: number }
export interface Node { readonly id: number; x: number; y: number; z: number; readonly links: Map<Node, number> }

export class Paths {
  readonly nodes: Node[] = [];
  private spots = new Map<string, Node>();
  private squares?: Map<string, Node[]>;

  /** A point, or the one that is there already: lines that share a point are joined there. */
  node(x: number, z: number, y = 0): Node {
    const key = `${Math.round(x * 100)},${Math.round(z * 100)},${Math.round(y * 2)}`;
    let n = this.spots.get(key);
    if (!n) {
      n = { id: this.nodes.length, x, y, z, links: new Map() };
      this.nodes.push(n);
      this.spots.set(key, n);
      this.squares = undefined;
    }
    return n;
  }
  /** Joins two points. A line longer than `most` metres gets points in between, so that walkers can change their mind there. */
  link(a: Node, b: Node, most = Infinity): void {
    const long = hypot(hypot(b.x - a.x, b.z - a.z), b.y - a.y);
    if (a === b || !long) return;
    const n = Math.max(1, Math.ceil(long / most));
    let last = a;
    for (let i = 1; i <= n; i++) {
      const next = i === n ? b : this.node(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n, a.y + ((b.y - a.y) * i) / n);
      last.links.set(next, long / n);
      next.links.set(last, long / n);
      last = next;
    }
  }
  /** A path along these points: [[x, z], [x, z, y], ...]. */
  line(points: readonly (readonly number[])[], most = 9): this {
    for (let i = 0; i < points.length; i++) {
      const [x, z, y = 0] = points[i];
      const here = this.node(x, z, y);
      if (i) this.link(this.node(points[i - 1][0], points[i - 1][1], points[i - 1][2] ?? 0), here, most);
    }
    return this;
  }
  /** For places without drawn paths: every `step` metres a point where a body has room, joined to its neighbours. */
  static grid(solids: Solids, area: { x0: number; z0: number; x1: number; z1: number }, options: { step?: number; radius?: number; height?: number; y?: number } = {}): Paths {
    const { step = 1, radius = 0.35, height = 1.7, y } = options;
    const [w, d] = [Math.floor((area.x1 - area.x0) / step) + 1, Math.floor((area.z1 - area.z0) / step) + 1];
    if (!(w * d <= 250000)) throw new Error(`Paths.grid(): ${w} by ${d} points are too many. Use a bigger step.`);
    const paths = new Paths();
    const at: (Node | undefined)[] = [];
    for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) {
      const [x, z] = [area.x0 + i * step, area.z0 + j * step];
      const floor = solids.floor(x, z, y ?? solids.groundAt(x, z));
      const n = solids.fits(x, floor, z, radius, height) ? paths.node(x, z, floor) : undefined;
      at.push(n);
      if (n) for (const [di, dj] of [[-1, 0], [0, -1], [-1, -1], [1, -1]]) {
        const m = i + di < 0 || i + di >= w || j + dj < 0 ? undefined : at[(j + dj) * w + i + di];
        if (m && Math.abs(m.y - n.y) < step && solids.walkable(n, m, radius * 0.95, height)) paths.link(n, m);
      }
    }
    return paths;
  }

  /** Cuts the lines that something stands in the way of. Then keep() what is left around a place. Returns how many were cut. */
  survey(solids: Solids, radius = 0.3, height = 1.7): number {
    let cut = 0;
    for (const n of this.nodes) for (const m of [...n.links.keys()]) {
      if (m.id < n.id) continue;
      const y = (p: Node) => ({ x: p.x, y: solids.floor(p.x, p.z, p.y || solids.groundAt(p.x, p.z)), z: p.z });
      if (solids.walkable(y(n), y(m), radius, height)) continue;
      n.links.delete(m);
      m.links.delete(n);
      cut++;
    }
    return cut;
  }
  /** Forgets every point that cannot be reached from here. */
  keep(from: Spot): this {
    const first = this.nearest(from);
    if (!first) return this;
    const seen = new Set([first]);
    for (const n of seen) for (const m of n.links.keys()) seen.add(m);
    const kept = this.nodes.filter((n) => seen.has(n));
    this.nodes.length = 0;
    this.spots.clear();
    this.squares = undefined;
    kept.forEach((n, id) => {
      (n as { id: number }).id = id;
      this.nodes.push(n);
      this.spots.set(`${Math.round(n.x * 100)},${Math.round(n.z * 100)},${Math.round(n.y * 2)}`, n);
    });
    return this;
  }

  /** All points in the squares within `reach`. */
  around(x: number, z: number, reach: number): Node[] {
    if (!this.squares) {
      this.squares = new Map();
      for (const n of this.nodes) {
        const key = `${Math.floor(n.x / 30)},${Math.floor(n.z / 30)}`;
        const list = this.squares.get(key);
        if (list) list.push(n);
        else this.squares.set(key, [n]);
      }
    }
    const out: Node[] = [];
    for (let i = Math.floor((x - reach) / 30); i <= Math.floor((x + reach) / 30); i++) for (let j = Math.floor((z - reach) / 30); j <= Math.floor((z + reach) / 30); j++) {
      const list = this.squares.get(`${i},${j}`);
      if (list) for (const n of list) out.push(n);
    }
    return out;
  }
  nearest(p: Spot, allowed: (n: Node) => boolean = () => true): Node | undefined {
    const near = (list: readonly Node[]) => {
      let [best, found] = [Infinity, undefined as Node | undefined];
      for (const n of list) {
        const d = (n.x - p.x) ** 2 + (n.z - p.z) ** 2 + (p.y === undefined ? 0 : 9 * (n.y - p.y) ** 2);
        if (d < best && allowed(n)) [best, found] = [d, n];
      }
      return { best, found };
    };
    // Whatever is found within 30 metres is the nearest: the squares cover all of that.
    const close = near(this.around(p.x, p.z, 30));
    return close.found && close.best <= 900 ? close.found : near(this.nodes).found;
  }

  /**
   * The shortest way from `a` to `b`, as places to walk to one after the other, `b` last. Empty when there is none. With `solids` it
   * goes straight where nothing is in the way, and cuts corners.
   */
  route(a: Spot, b: Spot, solids?: Solids, radius = 0.35): { x: number; y: number; z: number }[] {
    const end = { x: b.x, y: b.y ?? 0, z: b.z };
    const from = { x: a.x, y: a.y ?? 0, z: a.z };
    if (solids?.walkable(from, end, radius)) return [end];
    // A point behind a wall is near, but no use.
    const seen = (p: { x: number; y: number; z: number }) => (solids ? this.nearest(p, (n) => solids.walkable(p, { x: n.x, y: p.y, z: n.z }, radius * 0.9)) : undefined) ?? this.nearest(p);
    const [start, goal] = [seen(from), seen(end)];
    if (!start || !goal) return [];
    const field = this.search(goal, start);
    if (!field.cost.has(start)) return [];
    const line: { x: number; y: number; z: number }[] = [];
    for (let n: Node | undefined = start; n; n = field.next.get(n)) line.push({ x: n.x, y: n.y, z: n.z });
    line.push(end);
    if (!solids) return line;
    const out: typeof line = [];
    let at = from;
    for (let i = 0; i < line.length;) {
      let far = i;
      // Not further than 14 points at once: the way there is asked again soon enough.
      for (let j = Math.min(line.length - 1, i + 14); j > i; j--) if (solids.walkable(at, line[j], radius)) { far = j; break; }
      out.push(line[far]);
      at = line[far];
      i = far + 1;
    }
    return out;
  }

  /** For many who go to one place, or one who moves while the place stays: worked out once, then every way() is quick. */
  to(target: Spot): { way(from: Spot): { line: { x: number; y: number; z: number }[]; distance: number } } {
    const goal = this.nearest(target);
    const { cost, next } = goal ? this.search(goal) : { cost: new Map<Node, number>(), next: new Map<Node, Node>() };
    return {
      way: (from) => {
        const start = this.nearest(from, (n) => cost.has(n));
        if (!start) return { line: [], distance: Infinity };
        // Join the way in the middle of a line, and do not go back to a crossing that was just passed.
        let [first, best] = [start, Infinity];
        const off = hypot(start.x - from.x, start.z - from.z);
        for (const [n, edge] of [[start, 0] as const, ...start.links]) {
          const extra = hypot(n.x - from.x, n.z - from.z);
          const all = (cost.get(n) ?? Infinity) + extra;
          if (all < best && (!edge || extra + off < edge + 3)) [first, best] = [n, all];
        }
        const line: { x: number; y: number; z: number }[] = [];
        for (let n: Node | undefined = first; n; n = next.get(n)) line.push({ x: n.x, y: n.y, z: n.z });
        return { line, distance: best };
      },
    };
  }

  /** From the goal outwards. With `until` it heads there and stops as soon as the way is found. */
  private search(goal: Node, until?: Node): { cost: Map<Node, number>; next: Map<Node, Node> } {
    const cost = new Map<Node, number>([[goal, 0]]);
    const next = new Map<Node, Node>();
    const guess = (n: Node) => (until ? hypot(hypot(n.x - until.x, n.z - until.z), n.y - until.y) : 0);
    const heap = new Heap();
    const done = new Set<Node>();
    heap.push(goal, guess(goal));
    for (let n = heap.pop(); n && n !== until; n = heap.pop()) {
      if (done.has(n)) continue;
      done.add(n);
      const so = cost.get(n)!;
      for (const [m, long] of n.links) {
        const all = so + long;
        if (all >= (cost.get(m) ?? Infinity)) continue;
        cost.set(m, all);
        next.set(m, n);
        heap.push(m, all + guess(m));
      }
    }
    return { cost, next };
  }
}

class Heap {
  private items: Node[] = [];
  private ranks: number[] = [];
  push(n: Node, rank: number): void {
    let i = this.items.length;
    while (i) {
      const up = (i - 1) >> 1;
      if (this.ranks[up] <= rank) break;
      this.items[i] = this.items[up];
      this.ranks[i] = this.ranks[up];
      i = up;
    }
    this.items[i] = n;
    this.ranks[i] = rank;
  }
  pop(): Node | undefined {
    const { items, ranks } = this;
    const top = items[0];
    const n = items.pop(), rank = ranks.pop();
    const size = items.length;
    if (!size || !n || rank === undefined) return top;
    let i = 0;
    for (;;) {
      let kid = i * 2 + 1;
      if (kid >= size) break;
      if (kid + 1 < size && ranks[kid + 1] < ranks[kid]) kid++;
      if (ranks[kid] >= rank) break;
      items[i] = items[kid];
      ranks[i] = ranks[kid];
      i = kid;
    }
    items[i] = n;
    ranks[i] = rank;
    return top;
  }
}
