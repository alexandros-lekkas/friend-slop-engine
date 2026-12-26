/**
 * The canvas, the scene, the clock and the picture. It draws as much as this machine can, keeps the game at 60 ticks a second whatever
 * the screen does, and goes on ticking in a hidden tab, so that a host can look at something else.
 */
import * as THREE from 'three';
import { still, type Still, type StillOptions } from '../scene/index.ts';
import { CardClock } from './clock.ts';
import { expose, testing, without } from './flags.ts';
import { Loop } from './loop.ts';
import { Quality } from './quality.ts';
import { settling } from './settle.ts';
import { Sun, type SunOptions } from './sun.ts';
import { startTicker } from './ticker.ts';
import { share, type Row } from './trace.ts';
import { Warmer } from './warm.ts';

export interface StageOptions {
  /** Up and down, in degrees. */
  fov?: number;
  near?: number;
  far?: number;
  background?: number;
  /** The light that casts shadows; `false` for none. */
  sun?: SunOptions | false;
  /** Smooth edges on the canvas. Left out: not on low quality, nor on phones. Turn it off if `draw` smooths by itself: the canvas would pay for it twice. */
  antialias?: boolean;
}
export interface Game {
  tick(): void;
  /** `alpha`: how far between the last two ticks this picture is. `dt`: seconds since the last picture. */
  frame(alpha: number, dt: number): void;
  /** Others play in the game this page runs: a short stop is made good bit by bit, or it would run slow for all. */
  crowd?(): boolean;
}
type Watcher = { frame(row: Omit<Row, 'textures' | 'buffers'>): void };

/** No picture for so many milliseconds: the worker's clock takes over. */
const LATE = 50;
/** That clock keeps a little behind, so that the next picture never finds the game ahead of it. */
const BEHIND = 25;
/** How often the card is timed: every so many pictures. While nobody sees the picture, more often. */
const TIMED = 12, TIMED_UNSEEN = 3;

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly sun?: THREE.DirectionalLight;
  /** Towards the light. Write to it to turn the sun; its place follows by itself, so changes to `sun.position` are lost. */
  readonly sunFrom: THREE.Vector3;
  readonly quality: Quality;
  /** Replaces renderer.render, for post-processing. */
  draw: (() => void) | undefined;
  /** Where the scene itself is drawn when `draw` sends it through a picture first; null is the canvas. Shaders are made for one or the other. */
  target: THREE.WebGLRenderTarget | null = null;
  /** What the shadows are centred on, instead of the ground ahead of the camera. Set it for a camera high above or far behind. */
  focus: THREE.Vector3 | undefined;

  private light?: Sun;
  private warmer: Warmer;
  private clock: CardClock;
  private stills = new Set<Still>();
  private frames = new Set<(dt: number, now: number) => void>();
  private sizes = new Set<(width: number, height: number) => void>();
  private losses = new Set<(lost: boolean) => void>();
  private stops: (() => void)[] = [];
  private lost = false;
  private gone = false;
  /** The card has been given shapes and pictures. */
  private sent = false;
  private loop?: Loop;
  private game?: Game;
  private paused = false;

  constructor(canvas: HTMLCanvasElement, { fov = 60, near = 0.1, far = 1000, background, sun = {}, antialias }: StageOptions = {}) {
    if (!canvas) throw new Error('Stage needs a <canvas>. Is the script running before the page has one? Use <script type="module"> or put it after the canvas.');
    const quality = (this.quality = new Quality());
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas, antialias: antialias ?? !(quality.phone || quality.level === 'low'), powerPreference: 'high-performance' });
    } catch (cause) {
      quality.dispose();
      throw new Error('This browser has no 3D graphics (WebGL 2). Turn on hardware acceleration or try another browser.', { cause });
    }
    const { renderer, scene } = this;
    // One frame may draw several times (shadows, post-processing), and all of it counts.
    renderer.info.autoReset = false;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.autoUpdate = false;
    if (background !== undefined) scene.background = new THREE.Color(background);
    if (!without('settle')) settling(scene);
    this.camera = new THREE.PerspectiveCamera(fov, 1, near, far);
    // In the scene, so that what hangs on it (a hand, a lamp) is drawn.
    scene.add(this.camera);
    if (sun) {
      this.light = new Sun(sun);
      this.sun = this.light.light;
      scene.add(this.sun, this.sun.target);
    }
    this.sunFrom = this.light?.from ?? new THREE.Vector3(0, 1, 0);
    this.warmer = new Warmer(renderer);
    this.clock = new CardClock(renderer.getContext() as WebGL2RenderingContext, quality.phone, (seconds, exact, id) => this.timed(seconds, exact, id));

    const onLost = (e: Event) => {
      // Without this the browser never gives it back.
      e.preventDefault();
      this.lost = true;
      this.clock.forget();
      // Chrome may take a brand-new context away and give it back a moment later. Before anything was sent the level is not to blame.
      if (this.sent) quality.lost();
      for (const f of this.losses) f(true);
    };
    const onBack = () => {
      this.lost = false;
      this.warmer.forget();
      this.clock.forget();
      this.light?.renew();
      this.done = -1;
      quality.calm(4);
      for (const f of this.losses) f(false);
    };
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onBack);
    this.stops.push(() => canvas.removeEventListener('webglcontextlost', onLost), () => canvas.removeEventListener('webglcontextrestored', onBack));

    fill(canvas);
    const sizes = new ResizeObserver(() => void (this.done = -1));
    sizes.observe(canvas);
    this.stops.push(() => sizes.disconnect());
    this.fit();
    if (testing()) expose({ stage: this });
  }

  /** Merges, instances and culls everything under `root` that never moves. See Scene. */
  still(root: THREE.Object3D, options?: StillOptions): Still {
    const { camera, quality, renderer } = this;
    const it = still(root, { camera, quality, renderer }, options);
    this.stills.add(it);
    const dispose = it.dispose.bind(it);
    it.dispose = () => {
      this.stills.delete(it);
      dispose();
    };
    return it;
  }

  /** Runs once a frame before drawing: LODs, herds, cameras. `now` in seconds. Returns a function that removes it. */
  onFrame(f: (dt: number, now: number) => void): () => void {
    this.frames.add(f);
    return () => void this.frames.delete(f);
  }

  /** Hears the size in drawing-buffer pixels: at once, and whenever the page or the quality changes it. */
  onResize(f: (width: number, height: number) => void): () => void {
    this.sizes.add(f);
    const { width, height } = this.renderer.domElement;
    f(width, height);
    return () => void this.sizes.delete(f);
  }

  /** The graphics card gave up (`true`), or is back and everything is being sent again (`false`). The game itself goes on meanwhile. */
  onLost(f: (lost: boolean) => void): () => void {
    this.losses.add(f);
    return () => void this.losses.delete(f);
  }

  /** Shaders, pictures and shapes onto the card in slices, before the first frame. Again later, it only sees to what is new. */
  async warm(told: (share: number) => void = () => undefined): Promise<void> {
    if (without('warm')) return told(1);
    const { scene, camera, warmer, target } = this;
    const alive = () => !this.gone && !this.lost;
    this.fit();
    this.light?.update(camera, this.focus, 1);
    await warmer.warm(scene, camera, { target, alive, told: (share) => { this.sent ||= share >= 0.5; told(share); } });
    if (this.gone) return;
    if (this.lost) {
      // The card gave up meanwhile. Once it is back it has nothing of all this.
      await new Promise<void>((done) => {
        const stop = this.onLost((lost) => { if (!lost) { stop(); done(); } });
        this.stops.push(done);
      });
      return this.gone ? undefined : this.warm(told);
    }
    // What only a whole picture uses: the sky, and the passes of post-processing.
    this.light?.renew();
    this.prepare(0, performance.now());
    this.paint();
    this.quality.calm(0.4, true);
    told(1);
    // On fewer pixels post-processing may go, and then the scene is drawn straight to the canvas with other shaders. Nobody waits for those.
    if (target && this.renderer.extensions.has('KHR_parallel_shader_compile')) void warmer.compile(scene, camera, { alive }).catch((e) => console.error('Shaders for the canvas were not prepared', e));
  }

  /** 60 ticks a second (also in a hidden tab, for a host), and one frame per picture. */
  run(game: Game): void {
    if (this.gone) throw new Error('This stage has been disposed of. Make a new Stage.');
    this.game = game;
    if (this.loop) return this.loop.forget(performance.now());
    const loop = (this.loop = new Loop(performance.now(), () => this.game!.tick(), () => this.game!.crowd?.() ?? false));
    loop.paused = this.paused;
    let id = 0;
    const turn = (now: number) => {
      id = requestAnimationFrame(turn);
      this.turn(now);
    };
    id = requestAnimationFrame(turn);
    const stop = startTicker(1000 / 120, () => {
      const now = performance.now();
      if (now - this.turned <= LATE) return false;
      loop.to(now - BEHIND);
      return true;
    });
    this.stops.push(() => cancelAnimationFrame(id), stop);
  }

  /** The game stands still, pictures go on. Not for a game others play in. */
  pause(on: boolean): void {
    this.paused = on;
    if (this.loop) this.loop.paused = on;
  }

  // --- One picture ------------------------------------------------------------------------------------

  /** When the screen last turned, when a picture was last drawn, and what the page has done since. Milliseconds. */
  private turned = 0;
  private drawn = 0;
  private worked = 0;
  private beat = 0;
  private turn(now: number): void {
    const { quality, loop, game } = this;
    const from = performance.now();
    quality.turn(now);
    this.turned = now;
    // The game goes on at every turn of the screen. The picture may come at every second one, evenly.
    loop!.to(now);
    if (this.lost || quality.skips(now)) {
      this.worked += performance.now() - from;
      return;
    }
    const gap = this.drawn ? now - this.drawn : 1000 / 60;
    this.drawn = now;
    // Some browsers round their clock: two pictures may bear the same time.
    const dt = Math.min(Math.max(gap / 1000, 0.0005), 0.1);
    this.fit();
    const { watchers } = this;
    const id = ++this.beat;
    if (watchers.size || id % (quality.unseen ? TIMED_UNSEEN : TIMED) === 0) this.clock.begin(id);
    let shadow = false;
    try {
      this.renderer.info.reset();
      game!.frame(loop!.alpha(now), dt);
      shadow = this.prepare(dt, now);
      this.paint();
    } finally {
      this.clock.end();
    }
    const busy = performance.now() - from + this.worked;
    this.worked = 0;
    this.gaps[this.count % this.gaps.length] = gap;
    this.count++;
    this.cpu += (busy - this.cpu) * (this.count < 2 ? 1 : 0.05);
    quality.frame(Math.min(gap / 1000, 0.25), busy / 1000);
    if (!watchers.size) return;
    const { calls, triangles } = this.renderer.info.render;
    const row = { at: now, gap, cpu: busy, calls, triangles, shadow, step: quality.about.step };
    this.rows.set(id, row);
    // An answer that has not come by then never will.
    this.rows.delete(id - 120);
    for (const w of watchers) w.frame(row);
  }

  /** Everything that follows the camera. Returns whether the shadow is drawn this time. */
  private prepare(dt: number, now: number): boolean {
    const { camera, light, renderer, quality } = this;
    // Whoever hides what is out of sight has to know where the camera is now, not where it was.
    camera.updateMatrixWorld();
    for (const f of this.frames) f(dt, now / 1000);
    camera.updateMatrixWorld();
    const every = without('shadow') ? 1 : quality.now.every;
    const due = light ? light.update(camera, this.focus, every) : this.beat % every === 0;
    renderer.shadowMap.needsUpdate ||= due;
    for (const s of this.stills) s.update(camera, this.sun);
    return renderer.shadowMap.needsUpdate;
  }
  private paint(): void {
    this.sent ||= this.beat > 10;
    if (this.draw) this.draw();
    else this.renderer.render(this.scene, this.camera);
  }

  private done = -1;
  private screen = 0;
  private checks = 0;
  /** The page has a new size, or the picture gets more or fewer pixels. Only right before drawing, as it empties the canvas. */
  private fit(): void {
    const { quality, renderer, camera } = this;
    if (this.checks > 0 && this.checks-- > 0) {
      const gl = renderer.getContext();
      if (gl.getError() === gl.OUT_OF_MEMORY) quality.lost();
    }
    if (this.done === quality.version && this.screen === devicePixelRatio) return;
    const canvas = renderer.domElement;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    // Hidden, or not in the page yet.
    if (!w || !h) return;
    // Asking for errors makes the page wait for the card, so only in the first pictures of a new level.
    if (quality.trying && this.done !== quality.version) this.checks = 3;
    this.screen = devicePixelRatio;
    const ratio = quality.ratio(w, h);
    this.done = quality.version;
    this.light?.resize(without('shadow') ? 2048 : quality.now.shadow);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const { width, height } = canvas;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    if (canvas.width !== width || canvas.height !== height) for (const f of this.sizes) f(canvas.width, canvas.height);
  }

  // --- Numbers ----------------------------------------------------------------------------------------

  private gaps = new Float32Array(240);
  private count = 0;
  private cpu = 0;
  private gpu: number[] = [];
  private rows = new Map<number, Omit<Row, 'textures' | 'buffers'>>();
  private watchers = new Set<Watcher>();
  /** For trace.ts: hears of every frame, and has every frame timed on the card. */
  watch(watcher: Watcher): () => void {
    this.watchers.add(watcher);
    return () => void this.watchers.delete(watcher);
  }
  private timed(seconds: number, exact: boolean, id: number): void {
    this.quality.card(seconds, exact);
    this.gpu.push(seconds * 1000);
    if (this.gpu.length > 15) this.gpu.shift();
    const row = this.rows.get(id);
    if (row && exact) row.gpu = seconds * 1000;
  }
  /** Milliseconds, over the last 240 pictures at most. `gpuMs` is left out until the card has been timed. */
  get stats() {
    const { renderer, quality } = this;
    const gaps = this.gaps.slice(0, Math.min(this.count, this.gaps.length)).sort();
    const mean = gaps.reduce((a, b) => a + b, 0) / Math.max(1, gaps.length);
    const { calls, triangles } = renderer.info.render;
    const { width, height } = renderer.domElement;
    const gpu = [...this.gpu].sort((a, b) => a - b)[this.gpu.length >> 1];
    return { fps: mean ? 1000 / mean : 0, frameMs: mean, p95: share(gaps, 0.95), cpuMs: this.cpu, ...(gpu === undefined ? {} : { gpuMs: gpu }), calls, triangles, pixels: width * height, quality: quality.about };
  }

  dispose(): void {
    if (this.gone) return;
    this.gone = true;
    for (const stop of this.stops.splice(0)) stop();
    for (const s of [...this.stills]) s.dispose();
    for (const set of [this.frames, this.sizes, this.losses, this.watchers]) set.clear();
    this.sun?.dispose();
    this.warmer.dispose();
    this.quality.dispose();
    this.renderer.dispose();
  }
}

/** A canvas nobody gave a size follows its own number of pixels: each change of quality would change its place on the page, for ever. Such a one fills the window. */
function fill(canvas: HTMLCanvasElement): void {
  const { width, height, clientWidth, clientHeight } = canvas;
  if (!canvas.isConnected) return;
  canvas.width = width + 16;
  canvas.height = height + 16;
  const loose = canvas.clientWidth !== clientWidth || canvas.clientHeight !== clientHeight;
  canvas.width = width;
  canvas.height = height;
  if (loose) Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', display: 'block' });
}
