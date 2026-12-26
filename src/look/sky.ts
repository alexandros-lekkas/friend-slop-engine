/**
 * The sky, the light that comes from it, and the haze that ends in it. One set of numbers (palette.ts) feeds the dome, the sun, the
 * reflections and the fog, so they always agree. A change of time writes numbers only: no light is added, removed or hidden and no
 * shader compiled, which in one of the games stopped the picture for 7.9 s.
 */
import * as THREE from 'three';
import { AIR, AIR_GLSL, SCREEN, airUniforms, install, noiseMap, type LookStage } from './air.ts';
import { between, hourOf, palette, type Palette, type SkyLook, type Time } from './palette.ts';

export interface SkyOptions extends Partial<SkyLook> {
  time?: Time;
  /** Metres after which the haze has swallowed nearly everything. False for none. Default: the camera's reach. */
  fog?: number | false;
  /** Metres in which the haze thins to a third as you climb. */
  height?: number;
  /** Strength of light and reflections from the sky, for rooms and caves less than 1. */
  ambient?: number;
}

export const CLOUDS_GLSL = /* glsl */ `
uniform sampler2D airNoise;
float airHeap(vec2 q) { vec4 a = texture2D(airNoise, q); return a.r * 0.7 + texture2D(airNoise, q * 3.1 + 0.3).r * 0.3; }
// Heaped clouds on a flat ceiling: colour, and how much they cover.
vec4 airClouds(vec3 d) {
  if (d.y <= 0.0 || air[4].w <= 0.0) return vec4(0.0);
  vec2 q = d.xz / (d.y * 0.85 + 0.17) * 0.085 + air[5].w * vec2(0.00035, 0.00018);
  float n = airHeap(q), fine = texture2D(airNoise, q * 9.0).g - 0.5, line = 0.92 - 0.95 * air[4].w;
  float cover = smoothstep(line, line + 0.2, n + 0.1 * fine) * smoothstep(0.015, 0.14 + 0.14 * smoothstep(0.55, 1.0, air[4].w), d.y);
  if (cover <= 0.0) return vec4(0.0);
  float r = length(d - air[6].xyz);
  vec3 base = airBase(max(d.y, 0.12), exp(-1.6 * r * r));
  // Edges turned to the light are bright, bellies are dark.
  float lit = clamp((n - airHeap(q + normalize(air[6].xz + 1e-4) * 0.016)) * 3.2 + 0.5 + 0.25 * fine, 0.0, 1.0);
  float thick = smoothstep(line, line + 0.55, n + 0.12 * fine);
  float shut = smoothstep(0.55, 1.0, air[4].w);
  vec3 grey = vec3(dot(base, vec3(0.2126, 0.7152, 0.0722)));
  vec3 day = mix(base, grey, 0.45) * mix(1.12, 0.86, thick) + air[7].rgb * 0.21 * lit * (1.0 - 0.45 * thick) + airGlow(r) * (1.0 - thick);
  return vec4(mix(day, base * mix(1.2, 0.84, smoothstep(0.25, 0.75, n + 0.12 * fine)), shut), cover * mix(0.93, 1.0, shut));
}
`;

const DOME = /* glsl */ `
varying vec3 way;
${AIR_GLSL}
${CLOUDS_GLSL}
float dust(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
void main() {
  vec3 d = normalize(way);
  vec3 c = airSky(d);
  // Below the horizon there is only haze.
  if (d.y < 0.0) c = airFar(d);
  float night = air[6].w;
  vec4 cloud = airClouds(d);
  if (night > 0.0 && d.y > 0.0) {
    vec3 cell = floor(d * 110.0);
    c += step(0.987, dust(cell)) * smoothstep(0.32, 0.05, length(fract(d * 110.0) - 0.5)) * smoothstep(0.04, 0.4, d.y) * 0.55 * dust(cell + 3.0) * night;
    vec3 moon = air[9].xyz;
    float off = length(d - moon) / 0.024, soft = fwidth(off);
    vec3 side = normalize(cross(moon, vec3(0.0, 1.0, 0.0)));
    vec2 face = vec2(dot(d, side), dot(d, cross(side, moon)));
    float seas = texture2D(airNoise, face * 2.6 + 0.2).r;
    c += air[3].w * (vec3(0.8, 0.88, 1.0) * (0.62 + 0.5 * smoothstep(0.7, 0.35, seas)) * smoothstep(1.0 + soft, 1.0 - soft, off) + vec3(0.03, 0.04, 0.06) * exp(-off * 0.35) * 2.0);
  }
  float r = length(d - air[0].xyz), edge = max(0.0008, fwidth(r));
  c += air[7].rgb * 3.5 * air[7].w * smoothstep(0.0175 + edge, 0.0175 - edge, r) * step(0.0, d.y);
  c = mix(c, cloud.rgb, cloud.a);
  // A grain too small to see keeps smooth skies from falling into steps, in the thrifty target as well.
  c *= 1.0 + 0.03 * (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5);
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** The same sky as surfaces of each roughness see it, worked out directly: it is smooth, so Three.js's 256 looks a pixel are not needed. */
const BAKE = /* glsl */ `
varying vec3 way;
uniform float spread;
uniform int looks;
uniform float ambient;
${AIR_GLSL}
${CLOUDS_GLSL}
vec3 around(vec3 d) {
  float r = length(d - air[0].xyz);
  vec3 sky = airBase(max(d.y, 0.0), exp(-1.6 * r * r)) + min(airGlow(r), vec3(1.2));
  if (looks == 1) { vec4 cloud = airClouds(d); sky = mix(sky, cloud.rgb, cloud.a); }
  else sky += air[7].rgb * 0.05 * air[4].w * (1.0 - air[4].w) * smoothstep(0.0, 0.3, d.y);
  // Shade is less blue than the sky: eyes get used to it, a camera does not.
  sky = mix(vec3(dot(sky, vec3(0.2126, 0.7152, 0.0722))), sky, 0.72);
  return mix(mix(airFar(d) * 0.6, air[8].rgb, smoothstep(0.0, -0.22, d.y)), sky, smoothstep(-0.03, 0.02, d.y));
}
void main() {
  vec3 n = normalize(way), sum = vec3(0.0);
  for (int i = 0; i < 48; i++) {
    if (i >= looks) break;
    float z = 1.0 - (2.0 * float(i) + 1.0) / float(looks), a = float(i) * 2.39996323;
    sum += around(normalize(n * 1.0001 + spread * vec3(sqrt(1.0 - z * z) * vec2(cos(a), sin(a)), z)));
  }
  gl_FragColor = vec4(sum / float(looks) * ambient, 1.0);
}`;

/** A direction for every pixel, from the camera that draws, also for one side of a cube. */
const VERTEX = /* glsl */ `
varying vec3 way;
void main() {
  way = vec3((position.x + projectionMatrix[2][0]) / projectionMatrix[0][0], (position.y + projectionMatrix[2][1]) / projectionMatrix[1][1], -1.0) * mat3(viewMatrix);
  gl_Position = vec4(position.xy, 1.0, 1.0);
  #ifdef USE_REVERSED_DEPTH_BUFFER
    gl_Position.z = 0.0;
  #endif
}`;

const SIZE = 128;
/** Reflections and light from all round. Always the same texture, so no material notices when it is drawn anew. */
class Probe {
  readonly target: THREE.WebGLCubeRenderTarget;
  private eye: THREE.CubeCamera;
  private scene = new THREE.Scene();
  private material: THREE.ShaderMaterial;
  private levels: number;

  constructor(ambient: number) {
    this.target = new THREE.WebGLCubeRenderTarget(SIZE, { minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: false, type: THREE.HalfFloatType, colorSpace: THREE.LinearSRGBColorSpace, depthBuffer: false });
    // As PMREMGenerator makes them: levels down to 8 pixels, the last one as rough as can be.
    this.levels = Math.log2(SIZE) - 2;
    for (let l = 0; l < this.levels; l++) (this.target.texture.mipmaps as { width: number; height: number }[]).push({ width: SIZE >> l, height: SIZE >> l });
    this.target.texture.name = 'Sky light';
    (this.target.texture as THREE.CubeTexture & { isPMREMTexture: boolean }).isPMREMTexture = true;
    this.eye = new THREE.CubeCamera(0.1, 10, this.target);
    this.material = new THREE.ShaderMaterial({
      name: 'Sky light', uniforms: { ...airUniforms(), airNoise: { value: noiseMap() }, spread: { value: 0 }, looks: { value: 1 }, ambient: { value: ambient } },
      vertexShader: VERTEX, fragmentShader: BAKE, depthTest: false, depthWrite: false, toneMapped: false,
    });
    const quad = new THREE.Mesh(SCREEN(), this.material);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  draw(renderer: THREE.WebGLRenderer, ambient: number): void {
    const u = this.material.uniforms, last = this.levels - 1, clear = renderer.autoClear;
    renderer.autoClear = false;
    u.ambient.value = ambient;
    for (let l = 0; l <= last; l++) {
      const rough = 1 - Math.sqrt(1 - l / last), size = SIZE >> l;
      u.spread.value = l < last ? Math.min(0.98, rough * rough * 1.6) : 1;
      u.looks.value = l < 1 ? 1 : l < last ? 24 : 48;
      this.target.viewport.set(0, 0, size, size);
      this.eye.activeMipmapLevel = l;
      this.eye.update(renderer, this.scene);
    }
    this.target.viewport.set(0, 0, SIZE, SIZE);
    renderer.autoClear = clear;
  }

  dispose(): void { this.target.dispose(); this.material.dispose(); }
}

const skies = new WeakMap<object, Sky>();
/** The sky of a stage, if it has one. */
export const skyOf = (stage: LookStage): Sky | undefined => skies.get(stage);

export class Sky {
  readonly dome: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** Colours and light right now. `now.night` goes from 0 to 1: light your lamps by it. */
  now: Palette;
  private options: Required<Pick<SkyOptions, 'turbidity' | 'clouds' | 'height' | 'ambient' | 'turn'>> & { ground?: SkyLook['ground']; fog: number };
  private hour: number;
  private glide?: { from: number; to: number; start: Record<Soft, number>; end: Record<Soft, number>; at: number; for: number };
  /** Clouds and fog brought by weather(), on top of the sky's own. */
  private front = { clouds: 0, fog: 1, dark: 1 };
  private probe: Probe;
  private stage: LookStage;
  private fog = new THREE.FogExp2(0, 0);
  private stale = true;
  private wait = 0;
  private stop: () => void;

  constructor(stage: LookStage, { time = 'day', fog, turbidity = 3, clouds = 0.35, turn = 0, ground, height = 90, ambient = 1 }: SkyOptions) {
    if (skies.has(stage)) throw new Error('sky: this stage has a sky already. Change it with set().');
    this.stage = stage;
    this.options = { turbidity, clouds, turn, ground, height, ambient, fog: fogMetres(fog, stage) };
    this.hour = hourOf(time);
    install(stage.renderer);
    const { scene } = stage;
    this.dome = new THREE.Mesh(SCREEN(), new THREE.ShaderMaterial({ name: 'Sky', uniforms: { ...airUniforms(), airNoise: { value: noiseMap() } }, vertexShader: VERTEX, fragmentShader: DOME, depthWrite: false }));
    this.dome.frustumCulled = false;
    // Last of all that is solid, so it is only painted where nothing covers it.
    this.dome.renderOrder = 1000;
    this.dome.name = 'Sky';
    this.dome.matrixAutoUpdate = false;
    scene.background = null;
    // Always there, even with no fog to see: having some or not is part of every shader.
    scene.fog = this.fog;
    this.probe = new Probe(ambient);
    scene.environment = this.probe.target.texture;
    scene.add(this.dome);
    this.now = this.write();
    this.bake();
    const canvas = stage.renderer.domElement, again = () => { this.stale = true; };
    canvas.addEventListener('webglcontextrestored', again);
    const off = stage.onFrame((dt) => this.frame(dt));
    this.stop = () => { off(); canvas.removeEventListener('webglcontextrestored', again); };
    skies.set(stage, this);
  }

  /** A time, or anything else about the sky. It goes there in so many seconds, the short way round the clock. */
  set(to: Time | Omit<SkyOptions, 'ground' | 'turn'>, seconds = 3): void {
    const o: SkyOptions = typeof to === 'object' ? to : { time: to };
    const start = this.soft(), end = { ...(this.glide?.end ?? start) };
    for (const k of SOFT) if (k !== 'fog' && o[k] !== undefined) end[k] = o[k];
    if (o.fog !== undefined) end.fog = fogMetres(o.fog, this.stage);
    this.glide = { from: this.hour, to: o.time === undefined ? (this.glide?.to ?? this.hour) : hourOf(o.time), start, end, at: 0, for: seconds };
    if (seconds <= 0) this.frame(0);
  }

  /** For weather(): a front of cloud that only ever adds, haze that comes nearer, and less light. */
  weather(clouds: number, fog: number, dark = 1): void {
    if (clouds === this.front.clouds && fog === this.front.fog && dark === this.front.dark) return;
    this.front = { clouds, fog, dark };
    this.now = this.write();
  }

  private soft(): Record<Soft, number> { const { turbidity, clouds, height, ambient, fog } = this.options; return { turbidity, clouds, height, ambient, fog }; }

  private frame(dt: number): void {
    AIR[23] = (AIR[23] + dt) % 36000;
    const g = this.glide;
    if (g) {
      g.at += dt;
      const t = g.for > 0 ? Math.min(1, g.at / g.for) : 1, share = t * t * (3 - 2 * t);
      this.hour = between(g.from, g.to, share);
      for (const k of SOFT) this.options[k] = k === 'fog' ? 1 / Math.max(1e-9, mix(1 / g.start.fog, 1 / g.end.fog, share)) : mix(g.start[k], g.end[k], share);
      if (t >= 1) { this.hour = g.to; Object.assign(this.options, g.end); this.glide = undefined; }
      this.now = this.write();
    }
    // Reflections may lag a few frames behind.
    if (this.stale && ((this.wait -= dt) <= 0 || !this.glide)) this.bake();
  }

  private bake(): void {
    this.probe.draw(this.stage.renderer, this.options.ambient);
    this.stale = false;
    this.wait = 0.06;
  }

  private write(): Palette {
    const { fog, height } = this.options;
    const clouds = Math.max(this.options.clouds, this.front.clouds);
    const p = palette(this.hour, { ...this.options, ground: this.options.ground ?? [0.27, 0.25, 0.2], clouds });
    AIR.set([
      ...p.sun, (4.2 * this.front.fog) / fog, ...p.zenith, 1 / height, ...p.horizon, 1, ...p.warm, p.night * (1 - clouds ** 4), ...p.glow, clouds,
    ]);
    AIR.set([...p.light, p.night, ...p.color.map((v) => v * p.power), p.disc, ...p.ground, 0, ...p.moon, 0], 24);
    this.fog.color.setRGB(...p.horizon);
    this.fog.density = (1.7 * this.front.fog) / fog;
    const { sun, renderer } = this.stage;
    renderer.toneMappingExposure = p.exposure * this.front.dark;
    if (sun) {
      sun.color.setRGB(...p.color);
      sun.intensity = p.power;
      if (this.stage.sunFrom) this.stage.sunFrom.set(...p.light);
      else sun.position.copy(sun.target.position).addScaledVector(new THREE.Vector3(...p.light), 100);
    }
    this.stale = true;
    return p;
  }

  dispose(): void {
    this.stop();
    skies.delete(this.stage);
    this.stage.scene.remove(this.dome);
    if (this.stage.scene.environment === this.probe.target.texture) this.stage.scene.environment = null;
    this.dome.geometry.dispose();
    this.dome.material.dispose();
    this.probe.dispose();
    AIR[11] = 0;
  }
}

const SOFT = ['turbidity', 'clouds', 'height', 'ambient', 'fog'] as const;
type Soft = (typeof SOFT)[number];
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
function fogMetres(fog: number | false | undefined, stage: LookStage): number {
  if (fog === false) return 1e9;
  if (fog !== undefined && !(fog > 0)) throw new Error('sky: fog is how many metres you can see, or false for none.');
  return fog ?? stage.camera.far;
}

/** A sky with sun, clouds, stars, light, reflections and haze. Call it before the first frame. One a page. */
export const sky = (stage: LookStage, options: SkyOptions = {}): Sky => new Sky(stage, options);
