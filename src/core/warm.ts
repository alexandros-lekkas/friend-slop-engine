/**
 * Gets a whole scene onto the graphics card before it is first shown, a few milliseconds at a time, so that neither the first picture
 * nor the first look at something new makes anybody wait. Shaders first, all at once and off to the side, also those of the shadows,
 * which three.js itself leaves until they are needed. Then shapes and pictures, a few per step.
 */
import * as THREE from 'three';

type Drawn = THREE.Mesh | THREE.Points | THREE.Line | THREE.Sprite;
type Program = { isReady(): boolean; getUniforms(): unknown };

/** Milliseconds of work before the page gets a turn. */
const SPEND = 8;
/** A layer nothing else uses. */
const LAYER = 30;
/** The longest one wait for the card, in milliseconds. Chrome sometimes does not pass on for a minute that it is done. */
const PATIENCE = 6000;
/** As three.js picks the side that throws a shadow. */
const SHADOW_SIDE = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };

/** Lets the browser draw and listen, then carries on. Unlike a timer it is not slowed down in a hidden tab, where a host may be. */
export function breathe(): Promise<void> {
  return new Promise((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      done();
    };
    port2.postMessage(0);
  });
}
const nap = () => (document.hidden ? breathe() : new Promise<void>((done) => setTimeout(done, 3)));

const materials = (o: Drawn): THREE.Material[] => (Array.isArray(o.material) ? o.material : [o.material]).filter(Boolean);
/** What decides, besides the material, which shader an object gets. */
function build(o: Drawn): string {
  const { attributes: a, morphAttributes: m } = o.geometry;
  const i = o as Partial<THREE.InstancedMesh & THREE.SkinnedMesh & THREE.BatchedMesh>;
  return `${o.type} ${!!i.isInstancedMesh} ${!!i.instanceColor} ${!!i.isBatchedMesh} ${!!i.isSkinnedMesh} ${a.color?.itemSize} ${!!a.normal} ${!!a.tangent} ${!!a.uv} ${!!a.uv1} ${!!a.uv2} ${!!a.uv3} ${m.position?.length} ${m.normal?.length} ${m.color?.length} ${o.receiveShadow}`;
}
/** Things with lists of their own are sent one by one; two crates share their shape and their shader. */
const ownOf = (o: Drawn) => ((o as THREE.InstancedMesh).isInstancedMesh || (o as THREE.SkinnedMesh).isSkinnedMesh || (o as THREE.BatchedMesh).isBatchedMesh ? o.uuid : '');
const lookOf = (o: Drawn) => `${materials(o).map((m) => m.uuid).join()} ${ownOf(o)}`;

export interface WarmOptions {
  /** Where the scene is drawn in the end; the canvas if left out. Shaders for one do not fit the other. */
  target?: THREE.WebGLRenderTarget | null;
  /** False once nobody needs this any more. */
  alive?: () => boolean;
  /** Hears how much is done, 0 to 1. */
  told?: (share: number) => void;
}

/** Remembers what the card has, so that a second call only sees to what is new. */
export class Warmer {
  private renderer: THREE.WebGLRenderer;
  private shaders = new Set<string>();
  private shapes = new WeakMap<THREE.BufferGeometry, Set<string>>();
  /** Same settings as the shadow materials inside three.js, so they share their shaders. Kept, or those would be thrown away. */
  private depths = new Map<string, THREE.MeshDepthMaterial>();
  private patience = PATIENCE;
  private begun = new WeakSet<THREE.Scene>();
  private shade = new THREE.WebGLRenderTarget(4, 4);

  constructor(renderer: THREE.WebGLRenderer) { this.renderer = renderer; }

  /** The card has lost its memory. */
  forget(): void {
    this.shaders.clear();
    this.shapes = new WeakMap();
    this.begun = new WeakSet();
  }
  dispose(): void {
    this.forget();
    this.shade.dispose();
    for (const depth of this.depths.values()) depth.dispose();
    this.depths.clear();
  }

  private shadowOf(o: Drawn, m: THREE.Material): THREE.Material {
    if (o.customDepthMaterial) return o.customDepthMaterial;
    const { map, alphaMap, alphaTest } = m as THREE.MeshStandardMaterial;
    const side = m.shadowSide ?? SHADOW_SIDE[m.side];
    // Not which picture: the shader is the same for all of them.
    const key = `${side} ${alphaTest} ${map?.channel} ${alphaMap?.channel}`;
    let depth = this.depths.get(key);
    if (!depth) this.depths.set(key, (depth = Object.assign(new THREE.MeshDepthMaterial(), { side, alphaTest, map: map ?? null, alphaMap: alphaMap ?? null })));
    return depth;
  }

  /** Until the card has done everything it was given. Whoever asks it something before that stands still until then. */
  private async settled(alive: () => boolean): Promise<void> {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const mark = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!mark) return;
    gl.flush();
    const from = performance.now();
    let done = false, late = false;
    do await nap();
    while (alive() && !gl.isContextLost() && !(done = gl.getSyncParameter(mark, gl.SYNC_STATUS) === gl.SIGNALED) && !(late = performance.now() - from >= this.patience));
    // Once a card has let such a wait run out, no more long ones until it answers.
    if (done) this.patience = PATIENCE;
    else if (late) this.patience = 500;
    gl.deleteSync(mark);
  }

  /** Builds all shaders of the scene off to the side. Comes back when they are ready, or after `PATIENCE`. */
  async compile(scene: THREE.Scene, camera: THREE.Camera, { target = null, alive = () => true }: WarmOptions = {}): Promise<void> {
    const { renderer, shaders } = this;
    const lights = lightsOf(scene);
    let from = performance.now();
    const pause = async () => {
      if (performance.now() - from < SPEND) return;
      await breathe();
      from = performance.now();
    };
    // A stand-in for the scene, so that only one object is looked at.
    const build1 = (o: Drawn, material: THREE.Material, where: THREE.Scene, into: THREE.WebGLRenderTarget | null) => {
      const only = { traverse: (f: (o: Drawn) => void) => f(Object.create(o, { material: { value: material } }) as Drawn), traverseVisible: () => undefined } as unknown as THREE.Object3D;
      const before = renderer.getRenderTarget();
      renderer.setRenderTarget(into);
      try { renderer.compile(only, camera, where); } finally { renderer.setRenderTarget(before); }
    };
    // three.js counts the lights only after the shadows, so in the first picture of a scene theirs are made for none, and later for all.
    // A picture of nothing gets that over with.
    if (!this.begun.has(scene)) {
      this.begun.add(scene);
      this.draw(scene, eyeOf(camera), [], lights, this.shade);
    }
    // The shadows are drawn without a scene, so without mist, but with as many lights, and never straight to the canvas.
    const dark = { isScene: true, fog: null, environment: null, traverseVisible: (f: (o: THREE.Object3D) => void) => lights.forEach(f) } as unknown as THREE.Scene;
    const under = [lights.map((l) => `${l.type}${l.castShadow}`), renderer.shadowMap.type, renderer.shadowMap.enabled, renderer.toneMapping, renderer.outputColorSpace, scene.fog?.constructor.name, scene.environment?.uuid, target && `${target.texture.colorSpace} ${target.texture.type} ${target.samples}`].join();
    for (const o of drawnOf(scene)) {
      const kind = build(o);
      for (const m of materials(o)) {
        const key = `${under} ${m.uuid} ${m.version} ${kind}`;
        if (!shaders.has(key)) {
          shaders.add(key);
          build1(o, m, scene, target);
          await pause();
          if (!alive()) return;
        }
        if (!o.castShadow || !renderer.shadowMap.enabled || !lights.some((l) => l.castShadow)) continue;
        const depth = this.shadowOf(o, m);
        const other = `${under} ${depth.uuid} ${kind}`;
        if (shaders.has(other)) continue;
        shaders.add(other);
        build1(o, depth, dark, this.shade);
        await pause();
        if (!alive()) return;
      }
    }
    const programs = () => (renderer.info.programs ?? []) as unknown as Program[];
    const start = performance.now();
    while (alive() && performance.now() - start < PATIENCE && !programs().every((p) => p.isReady())) await new Promise((done) => setTimeout(done, 10));
    // What each of them takes: three.js would ask in the picture that first shows it, while the card is still busy with the rest.
    await this.settled(alive);
    from = performance.now();
    for (const p of [...programs()]) {
      if (!alive()) return;
      if (p.isReady()) p.getUniforms();
      await pause();
    }
  }

  /** Only the pictures. Enough where shaders cannot be made off to the side, and `warm` would stop the page as often as playing does. */
  async pictures(scene: THREE.Scene, alive: () => boolean = () => true): Promise<void> {
    const pictures = new Set<THREE.Texture>();
    for (const o of drawnOf(scene)) for (const m of materials(o)) for (const v of [...Object.values(m), ...Object.values((m as THREE.ShaderMaterial).uniforms ?? {}).map((u) => u?.value)]) {
      const t = v as THREE.Texture | null;
      const image = t?.isTexture ? (t.image as { complete?: boolean } | null) : null;
      // Some are still on their way, and come when they are there.
      if (image && t!.version && image.complete !== false && !t!.isRenderTargetTexture) pictures.add(t!);
    }
    // Unpacked side by side, away from the page. Handing one over that is still packed makes the page wait for it.
    await Promise.allSettled([...pictures].map(async ({ image }) => (image as Partial<HTMLImageElement>).decode?.()));
    if (!alive()) return;
    let from = performance.now();
    for (const picture of pictures) {
      this.renderer.initTexture(picture);
      if (performance.now() - from < SPEND) continue;
      await breathe();
      from = performance.now();
      if (!alive()) return;
    }
  }

  async warm(scene: THREE.Scene, camera: THREE.Camera, options: WarmOptions = {}): Promise<void> {
    const { target = null, alive = () => true, told = () => undefined } = options;
    const { renderer, shapes } = this;
    const gl = renderer.getContext() as WebGL2RenderingContext;
    await this.compile(scene, camera, options);
    if (!alive()) return;
    told(0.5);

    await this.pictures(scene, alive);
    if (!alive()) return;
    const all = drawnOf(scene);
    told(0.6);

    // Shapes, by really drawing them where nobody sees it: into a tiny picture of the same kind as the real one, or a corner of the
    // canvas, as some cards finish a shader only when they know where it draws to.
    const spot = target && alike(target);
    const eye = eyeOf(camera);
    const lights = lightsOf(scene);
    scene.updateMatrixWorld();
    // The new shaders go first and in small groups, as each costs time at its first use; everything else is only copied.
    const once = new Set<string>(), kinds = new Set<string>();
    const first: Drawn[] = [], rest: Drawn[] = [];
    for (const o of all) {
      const look = lookOf(o);
      if (once.has(`${o.geometry.uuid} ${look}`)) continue;
      once.add(`${o.geometry.uuid} ${look}`);
      if (shapes.get(o.geometry)?.has(look)) continue;
      const kind = `${look} ${build(o)}`;
      (kinds.has(kind) ? rest : first).push(o);
      kinds.add(kind);
    }
    const line = [...first, ...rest];
    const marks: WebGLSync[] = [];
    let many = 2;
    for (let at = 0; at < line.length && alive() && !gl.isContextLost();) {
      const began = performance.now();
      const batch = line.slice(at, at + many);
      at += many;
      this.draw(scene, eye, batch, lights, spot);
      for (const o of batch) {
        let looks = shapes.get(o.geometry);
        if (!looks) shapes.set(o.geometry, (looks = new Set()));
        looks.add(lookOf(o));
      }
      told(0.6 + (0.35 * Math.min(at, line.length)) / line.length);
      const took = performance.now() - began;
      many = took < SPEND / 3 ? Math.min(many * 2, 64) : took > SPEND ? Math.max(1, many >> 1) : many;
      // The card may be a few groups behind, but no more, or all of it would pile up in front of the next picture.
      const mark = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (mark) marks.push(mark);
      gl.flush();
      const waited = performance.now();
      do await breathe();
      while (marks.length > 4 && !gl.isContextLost() && gl.getSyncParameter(marks[0], gl.SYNC_STATUS) !== gl.SIGNALED && performance.now() - waited < 60 && alive());
      if (marks.length > 4) gl.deleteSync(marks.shift()!);
    }
    marks.forEach((mark) => gl.deleteSync(mark));
    await this.settled(alive);
    spot?.depthTexture?.dispose();
    spot?.dispose();
    // What the shadow map holds now is rubbish.
    renderer.shadowMap.needsUpdate = true;
  }

  private draw(scene: THREE.Scene, eye: THREE.Camera, batch: Drawn[], lights: THREE.Light[], spot: THREE.WebGLRenderTarget | null): void {
    const { renderer } = this;
    const back: (() => void)[] = [];
    // Only lights that shine anyway: one more would mean other shaders.
    for (const o of [...batch, ...lights]) {
      const { frustumCulled, layers: { mask } } = o;
      o.frustumCulled = false;
      o.layers.enable(LAYER);
      back.push(() => {
        o.frustumCulled = frustumCulled;
        o.layers.mask = mask;
      });
    }
    for (const o of batch) {
      const crowd = o as THREE.InstancedMesh;
      // Nobody of this kind is near yet, and none would be drawn.
      if (crowd.isInstancedMesh && !crowd.count && crowd.instanceMatrix.count) {
        crowd.count = 1;
        back.push(() => void (crowd.count = 0));
      }
      for (let p: THREE.Object3D | null = o; p; p = p.parent) {
        if (p.visible) continue;
        const veiled = p;
        veiled.visible = true;
        back.push(() => void (veiled.visible = false));
      }
    }
    // A lamp whose shadow is drawn only once would keep one with just these few things in it.
    for (const { shadow } of lights as THREE.PointLight[]) if (shadow && !shadow.autoUpdate && shadow.needsUpdate) back.push(() => void (shadow.needsUpdate = true));
    const { matrixWorldAutoUpdate } = scene;
    const target = renderer.getRenderTarget();
    const view = renderer.getViewport(new THREE.Vector4()), cut = renderer.getScissor(new THREE.Vector4()), cuts = renderer.getScissorTest();
    scene.matrixWorldAutoUpdate = false;
    // So that the shadows' shaders have their first use here too.
    renderer.shadowMap.needsUpdate = true;
    try {
      renderer.setRenderTarget(spot);
      if (!spot) {
        renderer.setViewport(0, 0, 4, 4);
        renderer.setScissor(0, 0, 4, 4);
        renderer.setScissorTest(true);
      }
      renderer.render(scene, eye);
    } finally {
      renderer.setRenderTarget(target);
      if (!spot) {
        renderer.setViewport(view);
        renderer.setScissor(cut);
        renderer.setScissorTest(cuts);
      }
      scene.matrixWorldAutoUpdate = matrixWorldAutoUpdate;
      back.reverse().forEach((undo) => undo());
    }
  }
}

/** A tiny picture of the same kind. Its depth has to be of the same kind too, or a card cannot smooth it. */
export function alike(target: THREE.WebGLRenderTarget): THREE.WebGLRenderTarget {
  const { texture: { type, format, colorSpace }, samples, textures, depthBuffer, stencilBuffer, depthTexture: depth } = target;
  return new THREE.WebGLRenderTarget(4, 4, {
    type, format: format as THREE.PixelFormat, colorSpace: colorSpace as THREE.ColorSpace, samples, count: textures.length, depthBuffer, stencilBuffer,
    ...(depth ? { depthTexture: Object.assign(new THREE.DepthTexture(4, 4, depth.type), { format: depth.format }) } : {}),
  });
}

/** The same view, but it sees only what is put on our layer. */
function eyeOf(camera: THREE.Camera): THREE.Camera {
  const eye = new (camera.constructor as new () => THREE.Camera)().copy(camera, false);
  eye.layers.set(LAYER);
  return eye;
}
function lightsOf(scene: THREE.Scene): THREE.Light[] {
  const lights: THREE.Light[] = [];
  scene.traverseVisible((o) => { if ((o as THREE.Light).isLight) lights.push(o as THREE.Light); });
  return lights;
}
function drawnOf(scene: THREE.Scene): Drawn[] {
  const all: Drawn[] = [];
  scene.traverse((o) => {
    const { isMesh, geometry } = o as THREE.Mesh;
    // Something whose shape is still on its way: a shader made for a shape without colours would not fit it.
    if (!geometry || !Object.keys(geometry.attributes).length) return;
    if (isMesh || (o as THREE.Points).isPoints || (o as THREE.Line).isLine || (o as THREE.Sprite).isSprite) all.push(o as Drawn);
  });
  return all;
}
