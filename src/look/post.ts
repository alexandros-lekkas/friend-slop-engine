/**
 * What happens between the 3D picture and the screen: soft shade in corners, bloom, the grade, a vignette, grain, and a sharp larger picture
 * out of a smaller one. On low, and on phones, all of that is skipped and materials draw straight to the canvas with the same tone curve.
 */
import * as THREE from 'three';
import { TONE, TONE_GLSL, SCREEN, install, type LookStage } from './air.ts';
import { EASU, RCAS } from './fsr.ts';
import { Smooth } from './smooth.ts';

export interface Grade {
  /** Around 0: 0.1 is a little more of it. */
  contrast?: number;
  saturation?: number;
  /** 0.1 is an evening lamp, -0.1 a cold morning. */
  warmth?: number;
  /** Raises the darkest tones: 0.01 is a faded print. */
  lift?: number;
}
export interface PostOptions {
  /** How much bright things glow. Default 0.35. */
  bloom?: number | false;
  /** Shade where things meet, high quality only. Default 0.8. */
  ao?: number | false;
  grade?: Grade;
  /** Dark corners. Default 0.22. */
  vignette?: number | false;
  /** Film grain. Default 0. */
  grain?: number | false;
  /** Fills the screen sharply when the picture is drawn smaller than it. Default true. */
  upscale?: boolean;
  /** Smooth edges. Default true. */
  smooth?: boolean;
}

export interface Plan { direct: boolean; ao: boolean; blooms: number; samples: number; upscale: boolean }
/** Which passes run. Low and phones draw straight to the canvas: there a full-screen pass costs more than all it gives. */
export function plan(level: 'low' | 'medium' | 'high', phone: boolean, options: PostOptions = {}): Plan {
  const { bloom = 0.35, ao = 0.8, upscale = true, smooth = true } = options;
  const direct = level === 'low' || phone;
  return {
    direct, ao: !direct && level === 'high' && !!ao, blooms: direct || !bloom ? 0 : level === 'high' ? 4 : 3,
    samples: smooth ? 4 : 0, upscale: !direct && upscale,
  };
}
/**
 * Without a card that makes shaders in the background, going between target and canvas would stop the game for a third of a second.
 * So then a step down in the middle of it keeps the way of drawing it began with and only drops passes, and a step up waits for the next visit.
 */
export function stay(wanted: Plan, direct: boolean): Plan {
  return wanted.direct === direct ? wanted : { direct, ao: false, blooms: 0, samples: wanted.samples, upscale: false };
}
/** How large the canvas is when the picture is made larger: the whole screen, but no more than 1440p, and only if that is worth the two passes. */
export function screenRatio(width: number, cssWidth: number, cssHeight: number, dpr: number): number {
  const now = width / cssWidth, full = Math.min(dpr, 2, Math.sqrt((2560 * 1440) / (cssWidth * cssHeight)));
  return full > now * 1.08 ? full : now;
}

const VERTEX = 'varying vec2 uv0; void main() { uv0 = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const pass = (name: string, uniforms: Record<string, THREE.IUniform>, fragmentShader: string, more: Partial<THREE.ShaderMaterialParameters> = {}) =>
  new THREE.ShaderMaterial({ name, uniforms, vertexShader: VERTEX, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending, ...more });
/** Light in 4 bytes a pixel instead of 8: half the memory to fill, and no difference to see. */
const THRIFTY = { type: THREE.UnsignedInt101111Type, format: THREE.RGBFormat } as const;

const AWAY = /* glsl */ `
uniform highp sampler2D depth;
uniform vec3 clip;
float away(vec2 uv) { float d = texture2D(depth, uv).x; d = clip.z > 0.0 ? 1.0 - d : d; return clip.x * clip.y / (clip.y - d * (clip.y - clip.x)); }`;

/** Half as large: the bright parts for bloom in rgb, how open each spot is in a. One pass does both, because both read the whole picture. */
const HALF = /* glsl */ `
varying vec2 uv0;
uniform sampler2D picture;
uniform vec2 px, size, lens, view;
uniform float over, strength;
${AWAY}
// The point seen at a pixel, taken at the middle of that pixel, where its depth was measured.
vec3 spot(vec2 uv) { vec2 full = vec2(textureSize(depth, 0)); uv = (floor(uv * full) + 0.5) / full; return vec3((uv * 2.0 - 1.0 + view) * lens, 1.0) * away(uv); }
vec3 get(vec2 o) {
  vec3 c = min(texture2D(picture, uv0 + o * px).rgb, vec3(24.0));
  // One broken pixel must not spread.
  if (!(c.r + c.g + c.b >= 0.0)) c = vec3(0.0);
  float m = max(c.r, max(c.g, c.b));
  return c * max(m - over, 0.0) / (m + 0.6 * over);
}
void main() {
  vec3 bright = over > 0.0 ? 0.25 * (get(vec2(1.0, 1.0)) + get(vec2(-1.0, 1.0)) + get(vec2(1.0, -1.0)) + get(vec2(-1.0, -1.0))) : vec3(0.0);
  float open = 1.0, z = away(uv0), end = 60.0;
  if (strength > 0.0 && z < end) {
    vec3 p = spot(uv0);
    vec2 one = 1.0 / size;
    vec3 right = spot(uv0 + vec2(one.x, 0.0)) - p, left = p - spot(uv0 - vec2(one.x, 0.0));
    vec3 above = spot(uv0 + vec2(0.0, one.y)) - p, below = p - spot(uv0 - vec2(0.0, one.y));
    vec3 n = normalize(cross(dot(above, above) < dot(below, below) ? above : below, dot(right, right) < dot(left, left) ? right : left));
    // Wider far off, or it would shrink to nothing there.
    float reach = 0.55 + 0.03 * z, speck = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec2 wide = min(reach / (z * lens.y * 2.0), 0.1) * vec2(lens.y / lens.x, 1.0);
    float shut = 0.0;
    for (int i = 0; i < 9; i++) {
      float a = (float(i) + speck) * 2.39996, d = sqrt((float(i) + 0.5) / 9.0);
      vec3 v = spot(uv0 + vec2(cos(a), sin(a)) * d * wide);
      // What you hold up casts none on the wall behind it.
      float near = v.z;
      v -= p;
      float l = dot(v, v);
      if (near > 0.9 || z - near < 0.15) shut += max(dot(v, n) / sqrt(l + 1e-4) - 0.12 - 0.002 * z, 0.0) * smoothstep(reach * reach * 2.0, 0.0, l);
    }
    open = 1.0 - min(shut / 9.0 * 2.7 * strength, 0.85) * smoothstep(end, end * 0.4, z);
  }
  gl_FragColor = vec4(bright, open);
}`;

const DOWN = /* glsl */ `
varying vec2 uv0;
uniform sampler2D from;
uniform vec2 px;
vec3 get(vec2 o) { return texture2D(from, uv0 + o * px).rgb; }
void main() { gl_FragColor = vec4(get(vec2(0.0)) * 0.5 + (get(vec2(1.0, 1.0)) + get(vec2(-1.0, 1.0)) + get(vec2(1.0, -1.0)) + get(vec2(-1.0, -1.0))) * 0.125, 1.0); }`;
const UP = /* glsl */ `
varying vec2 uv0;
uniform sampler2D from;
uniform vec2 px;
// Four looks between pixels weigh them 1, 2, 1 each way, as nine looks at them would.
void main() { vec2 h = px * 0.5; gl_FragColor = vec4((texture2D(from, uv0 + h).rgb + texture2D(from, uv0 - h).rgb + texture2D(from, uv0 + vec2(h.x, -h.y)).rgb + texture2D(from, uv0 + vec2(-h.x, h.y)).rgb) * 0.22, 1.0); }`;

const LAST = /* glsl */ `
varying vec2 uv0;
uniform sampler2D picture, half0, bloom;
uniform vec2 px;
uniform float exposure, glow, shade, grain, seconds;
${AWAY}
${TONE_GLSL}
void main() {
  vec3 c = min(texture2D(picture, uv0).rgb, vec3(60.0));
  if (!(c.r + c.g + c.b >= 0.0)) c = vec3(0.0);
  if (shade > 0.0) {
    // The shade was drawn smaller. Blend it back without bleeding over edges.
    float z = away(uv0);
    vec2 a = vec2(0.75, 0.75) * px, b = vec2(0.75, -0.75) * px;
    vec4 w = 1.0 / (0.02 + abs(vec4(away(uv0 + a), away(uv0 - a), away(uv0 + b), away(uv0 - b)) - z) / z);
    float open = dot(w, vec4(texture2D(half0, uv0 + a).a, texture2D(half0, uv0 - a).a, texture2D(half0, uv0 + b).a, texture2D(half0, uv0 - b).a)) / dot(w, vec4(1.0));
    // Sunlight gets into corners: what it falls on keeps most of its light.
    c *= mix(open, 1.0, 0.6 * smoothstep(0.35, 1.0, max(c.r, max(c.g, c.b)) * exposure));
  }
  if (glow > 0.0) c += texture2D(bloom, uv0).rgb * glow;
  c = toneOf(c * exposure);
  c = mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  float speck = fract(sin(dot(gl_FragCoord.xy + fract(seconds * 7.13) * 431.0 * step(0.0001, grain), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  gl_FragColor = vec4(c + speck * (1.0 / 255.0 + 0.09 * grain * (1.0 - 0.7 * dot(c, vec3(0.333)))), 1.0);
}`;

export class Post {
  plan: Plan;
  /** Whether the picture goes straight to the canvas right now. It follows `plan.direct` once the shaders for it are ready. */
  direct!: boolean;
  private stage: LookStage;
  private options: PostOptions;
  private scene: THREE.WebGLRenderTarget;
  private half = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
  private blooms = Array.from({ length: 4 }, () => new THREE.WebGLRenderTarget(4, 4, { ...THRIFTY, depthBuffer: false }));
  private small = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false });
  private full = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false });
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private world = new THREE.Scene();
  private quad = new THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>(SCREEN());
  private passes: Record<'half' | 'down' | 'up' | 'last' | 'easu' | 'rcas', THREE.ShaderMaterial>;
  private smooth = new Smooth();
  private rough: boolean;
  /** Size of the 3D picture, as Stage wants it. */
  private width = 0;
  private height = 0;
  private larger = false;
  private coming?: { direct: boolean };
  private key = '';
  private off: (() => void)[] = [];

  constructor(stage: LookStage, options: PostOptions) {
    if (stage.draw) throw new Error('post: this stage draws in another way already. Call post() once.');
    this.stage = stage;
    this.options = options;
    const { renderer } = stage;
    install(renderer);
    const depth = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    this.scene = new THREE.WebGLRenderTarget(4, 4, { ...THRIFTY, samples: options.smooth === false ? 0 : 4, depthTexture: depth });
    // Without targets for light brighter than white there is nothing to do here.
    this.plan = this.wanted();
    this.direct = this.plan.direct;
    this.rough = !renderer.getContext().getContextAttributes()?.antialias && options.smooth !== false;
    this.quad.frustumCulled = false;
    this.world.add(this.quad);
    this.world.matrixWorldAutoUpdate = false;
    const v2 = () => ({ value: new THREE.Vector2() }), clip = { value: new THREE.Vector3() }, deep = { value: depth };
    this.passes = {
      half: pass('Post half', { picture: { value: this.scene.texture }, depth: deep, clip, px: v2(), size: v2(), lens: v2(), view: v2(), over: { value: 1 }, strength: { value: 0 } }, HALF),
      down: pass('Post down', { from: { value: null }, px: v2() }, DOWN),
      up: pass('Post up', { from: { value: null }, px: v2() }, UP, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true }),
      last: pass('Post last', { picture: { value: this.scene.texture }, half0: { value: this.half.texture }, bloom: { value: this.blooms[0].texture }, depth: deep, clip, px: v2(), exposure: { value: 1 }, glow: { value: 0 }, shade: { value: 0 }, grain: { value: 0 }, seconds: { value: 0 }, tone: { value: TONE } }, LAST),
      easu: pass('FSR EASU', { source: { value: this.small.texture } }, EASU),
      rcas: pass('FSR RCAS', { source: { value: this.full.texture } }, RCAS),
    };
    this.set({});
    stage.target = this.direct ? null : this.scene;
    if (!this.direct) this.ready();
    // Drawing measures anew.
    this.off.push(stage.onResize(() => { this.key = ''; }));
    this.measure();
    this.fit();
    stage.draw = () => this.draw();
  }

  /** Changes how it looks. Nothing here compiles a shader. */
  set(options: PostOptions): void {
    this.options = { ...this.options, ...options, grade: { ...this.options.grade, ...options.grade } };
    const { grade = {}, vignette = 0.22 } = this.options;
    TONE.set([grade.contrast ?? 0, grade.saturation ?? 0, grade.warmth ?? 0, grade.lift ?? 0]);
    TONE[6] = vignette || 0;
    this.key = '';
  }

  private wanted(): Plan {
    const { renderer, quality } = this.stage;
    const p = plan(quality.level, quality.phone, this.options);
    if (!renderer.extensions.has('EXT_color_buffer_float')) return { ...p, direct: true, ao: false, blooms: 0, upscale: false };
    // Whoever picks a level in the menu gets all of it, at once.
    const free = this.direct === undefined || quality.choice !== 'auto' || renderer.extensions.has('KHR_parallel_shader_compile');
    return free ? p : stay(p, this.direct);
  }

  /** The shaders of the passes, ahead of time. */
  private ready(): void {
    const { renderer } = this.stage, before = renderer.getRenderTarget();
    for (const m of Object.values(this.passes)) {
      this.quad.material = m;
      renderer.setRenderTarget(m === this.passes.rcas || (m === this.passes.last && !this.larger) ? null : this.half);
      renderer.compile(this.world, this.camera);
    }
    renderer.setRenderTarget(before);
  }

  /**
   * Going between canvas and target makes every material compile again, as tone mapping is part of its shader. So the new shaders are made
   * in the background while the old way goes on drawing, and the change comes when the card has them all.
   */
  private change(): void {
    const { renderer, scene, camera } = this.stage;
    if (this.plan.direct === this.direct) { this.coming = undefined; return; }
    if (this.coming?.direct !== this.plan.direct) {
      this.coming = { direct: this.plan.direct };
      if (!this.plan.direct) this.ready();
      const before = renderer.getRenderTarget();
      renderer.setRenderTarget(this.plan.direct ? null : this.scene);
      renderer.compile(scene, camera);
      renderer.setRenderTarget(before);
      return;
    }
    if (!renderer.info.programs?.every((p) => (p as unknown as { isReady(): boolean }).isReady())) return;
    this.direct = this.plan.direct;
    this.coming = undefined;
    this.stage.target = this.direct ? null : this.scene;
    this.fit();
  }

  private css = new THREE.Vector2();
  private own = 1;
  private measure(): void {
    const { renderer, quality } = this.stage, { x, y } = renderer.getSize(this.css);
    this.own = quality.ratio(x, y);
    this.width = Math.floor(x * this.own);
    this.height = Math.floor(y * this.own);
  }
  private fit(): void {
    const { renderer } = this.stage, { width: w, height: h, css, own } = this;
    if (!w || !h) return;
    const ratio = !this.direct && this.plan.upscale ? screenRatio(w, css.x, css.y, globalThis.devicePixelRatio || 1) : own;
    this.larger = ratio > own * 1.001;
    if (Math.abs(renderer.getPixelRatio() - ratio) > 1e-4) renderer.setPixelRatio(ratio);
    const no = this.direct ? 4 : 0;
    this.scene.setSize(no || w, no || h);
    const { ao, blooms } = this.plan;
    this.half.setSize(no || (ao || blooms ? Math.ceil(w / 2) : 4), no || (ao || blooms ? Math.ceil(h / 2) : 4));
    this.blooms.forEach((b, i) => { const use = !no && i < blooms; b.setSize(use ? Math.max(2, w >> (i + 2)) : 4, use ? Math.max(2, h >> (i + 2)) : 4); });
    const out = this.larger ? renderer.getDrawingBufferSize(new THREE.Vector2()) : { x: 4, y: 4 };
    this.small.setSize(this.larger ? w : 4, this.larger ? h : 4);
    this.full.setSize(out.x, out.y);
  }

  private run(material: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    const { renderer } = this.stage;
    this.quad.material = material;
    renderer.setRenderTarget(to);
    renderer.render(this.world, this.camera);
  }

  private draw(): void {
    const { renderer, scene, camera, quality } = this.stage;
    renderer.getSize(this.css);
    // The canvas may be larger than the picture, so its size alone does not tell what Stage wants now.
    const key = `${quality.version} ${this.css.x} ${this.css.y} ${globalThis.devicePixelRatio}`;
    if (key !== this.key) { this.key = key; this.plan = this.wanted(); this.measure(); this.fit(); }
    if (this.plan.direct !== this.direct || this.coming) this.change();
    if (this.direct) {
      TONE[4] = 1 / renderer.domElement.width;
      TONE[5] = 1 / renderer.domElement.height;
      const render = () => renderer.render(scene, camera);
      if (this.rough) this.smooth.draw(renderer, render);
      else { renderer.setRenderTarget(null); render(); }
      return;
    }
    renderer.setRenderTarget(this.scene);
    renderer.render(scene, camera);

    const { half, down, up, last, easu, rcas } = this.passes, { bloom = 0.35, ao = 0.8, grain = 0 } = this.options;
    const { width: w, height: h } = this, exposure = renderer.toneMappingExposure;
    const blooms = Math.min(this.plan.blooms, this.blooms.length), shade = this.plan.ao ? ao || 0 : 0;
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    if (blooms || shade) {
      const u = half.uniforms, e = camera.projectionMatrix.elements;
      u.clip.value.set(camera.near, camera.far, renderer.capabilities.reversedDepthBuffer ? 1 : 0);
      u.px.value.set(1 / w, 1 / h);
      u.size.value.set(this.half.width, this.half.height);
      u.lens.value.set(1 / e[0], 1 / e[5]);
      u.view.value.set(e[8], e[9]);
      u.over.value = blooms ? 1.05 / exposure : 0;
      u.strength.value = shade;
      this.run(half, this.half);
    }
    let from = this.half;
    for (let i = 0; i < blooms; i++) {
      down.uniforms.from.value = from.texture;
      down.uniforms.px.value.set(1 / from.width, 1 / from.height);
      this.run(down, from = this.blooms[i]);
    }
    for (let i = blooms - 2; i >= 0; i--) {
      from = this.blooms[i + 1];
      up.uniforms.from.value = from.texture;
      up.uniforms.px.value.set(1 / from.width, 1 / from.height);
      this.run(up, this.blooms[i]);
    }
    const l = last.uniforms;
    l.px.value.set(1 / this.half.width, 1 / this.half.height);
    l.exposure.value = exposure;
    l.glow.value = blooms ? bloom || 0 : 0;
    l.shade.value = shade;
    l.grain.value = grain || 0;
    l.seconds.value = (performance.now() / 1000) % 1000;
    const to = this.larger ? this.small : null;
    TONE[4] = 1 / (to?.width ?? renderer.domElement.width);
    TONE[5] = 1 / (to?.height ?? renderer.domElement.height);
    this.run(last, to);
    if (to) {
      this.run(easu, this.full);
      this.run(rcas, null);
    }
    renderer.setRenderTarget(null);
    renderer.autoClear = clear;
  }

  dispose(): void {
    for (const f of this.off) f();
    this.stage.draw = undefined;
    this.stage.target = null;
    this.stage.renderer.setPixelRatio(this.own);
    this.scene.depthTexture?.dispose();
    for (const t of [this.scene, this.half, this.small, this.full, ...this.blooms]) t.dispose();
    for (const m of Object.values(this.passes)) m.dispose();
    this.smooth.dispose();
    this.quad.geometry.dispose();
    TONE.fill(0);
  }
}

/** Bloom, corner shade, grade, vignette, grain and upscaling in as few passes as they take. Sets `stage.draw`. Make the Stage with `antialias: false`. */
export const post = (stage: LookStage, options: PostOptions = {}): Post => new Post(stage, options);
