/**
 * The air everything shares: one small block of numbers that the sky, the fog, the water and every built-in material read.
 *
 * Fog that ends in the colour the sky has in that direction is what makes the far ground meet the sky without a line, and a hill in
 * front of a low sun glow. Three.js fog knows one colour only, so its shader chunks are replaced here, once, before anything is compiled.
 * The block is a Float32Array because Three.js copies those by reference into each material: one write reaches every shader, and
 * no change of time or weather ever compiles anything.
 */
import * as THREE from 'three';

/**
 * Ten vec4:
 * 0 way to the sun, fog density   1 zenith, 1 / height of the haze   2 horizon, 1 when there is a sky   3 horizon below the sun, strength of the moon's disc
 * 4 glow round the sun, cloud cover   5 wet, snow, puddles, seconds   6 way to the light, night   7 light, strength of the sun's disc
 * 8 what the ground throws back, 0   9 way to the moon, 0
 */
export const AIR = new Float32Array(40);
/** contrast, saturation, warmth, lift; then 1 / width, 1 / height, vignette, 0. All zero is neutral. */
export const TONE = new Float32Array(8);
/** For a ShaderMaterial of your own that uses AIR_GLSL. */
export const airUniforms = (): Record<string, THREE.IUniform> => ({ air: { value: AIR }, tone: { value: TONE } });

export const AIR_GLSL = /* glsl */ `
#ifndef AIR_GLSL
#define AIR_GLSL
uniform vec4 air[10];
// The clear sky at sine height h. Flat where it meets the fog, or the eye finds a line there.
vec3 airBase(float h, float facing) {
  vec3 low = mix(air[2].rgb, air[3].rgb, facing);
  return mix(low, air[1].rgb, 0.72 * smoothstep(0.0, 0.42, h) + 0.28 * smoothstep(0.1, 1.0, h));
}
vec3 airGlow(float r) { return air[4].rgb * (0.33 * exp(-4.0 * r) + 0.62 * exp(-26.0 * r)); }
vec3 airSky(vec3 d) {
  float r = length(d - air[0].xyz);
  return airBase(max(d.y, 0.0), exp(-1.6 * r * r)) + airGlow(r);
}
// The sky where a direction meets the horizon: what everything far away turns into.
vec3 airFar(vec3 way) { return airSky(vec3(way.x, 0.0, way.z) / max(length(way.xz), 1e-4)); }
// How much of a thing the air hides. Nothing close by is veiled, so it keeps its darks. Haze thins with height.
float airHaze(float range, float from, float to) {
  float a = exp(-max(from, 0.0) * air[1].w), b = exp(-max(to, 0.0) * air[1].w);
  float climb = (max(to, 0.0) - max(from, 0.0)) * air[1].w;
  float x = air[0].w * range * (abs(climb) < 0.01 ? 0.5 * (a + b) : (a - b) / climb);
  return 1.0 - exp(-x * x / (x + 1.2));
}
vec3 airThrough(vec3 color, vec3 way) { return mix(color, airFar(way), airHaze(length(way), cameraPosition.y, cameraPosition.y + way.y)); }
#endif
`;

/**
 * The one tone curve, used in materials when they draw straight to the screen and in the last pass otherwise, so both look alike.
 * It squeezes brightness and leaves the hue: a lamp-lit wall stays orange where ACES turns it yellow, then white.
 */
export const TONE_GLSL = /* glsl */ `
#ifndef TONE_GLSL
#define TONE_GLSL
uniform vec4 tone[2];
vec3 toneOf(vec3 c) {
  vec2 o = gl_FragCoord.xy * tone[1].xy - 0.5;
  c = max(c, 0.0) * (1.0 - tone[1].z * smoothstep(0.12, 1.0, 2.0 * dot(o, o))) * vec3(1.0 + 0.5 * tone[0].z, 1.0, 1.0 - 0.5 * tone[0].z);
  float m = max(max(c.r, c.g), max(c.b, 1e-5));
  float to = m < 0.5 ? m : 0.5 + 0.5 * (1.0 - exp((0.5 - m) / 0.56));
  c *= to / m;
  // Very bright light loses some colour on its way to white.
  c = mix(c, vec3(to), 0.6 * (1.0 - 1.0 / (0.3 * max(m - 0.9, 0.0) + 1.0)));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // A little deeper in the darks, so near things stand before the haze.
  c *= (l + 0.004) / (l + 0.017) * pow(max(l, 1e-4) * 4.0, 0.12 + tone[0].x);
  c = mix(vec3(l), c, 1.06 + tone[0].y);
  return clamp(c + tone[0].w * vec3(0.8, 0.9, 1.2) * (1.0 - c), 0.0, 1.0);
}
#endif
`;

/** In the rain, faces that look up get dark and glossy; in snow they get white. A material with the define DRY (see `dry`) keeps out of it. */
const WET_GLSL = /* glsl */ `
#if defined( RE_Direct ) && !defined( DRY )
if (air[5].x + air[5].y > 0.0) {
  float wxUp = (vec4(normal, 0.0) * viewMatrix).y;
  float wxSoak = air[5].x * smoothstep(0.2, 0.85, wxUp), wxSnow = smoothstep(0.55 - 0.35 * air[5].y, 0.95 - 0.35 * air[5].y, wxUp) * smoothstep(0.0, 0.5, air[5].y);
  #ifdef STANDARD
    material.diffuseContribution = mix(material.diffuseContribution * mix(1.0, 0.52, wxSoak), vec3(0.78, 0.82, 0.88), wxSnow);
    material.specularColorBlended = mix(material.specularColorBlended, vec3(0.04), wxSnow);
    material.roughness = mix(mix(material.roughness, min(material.roughness, 0.36), wxSoak), 0.8, wxSnow);
  #endif
  material.diffuseColor = mix(material.diffuseColor * mix(1.0, 0.52, wxSoak), vec3(0.78, 0.82, 0.88), wxSnow);
}
#endif
`;

let done = false;
/** Changes the shaders built into Three.js. Once; later calls do nothing. */
export function install(renderer: THREE.WebGLRenderer): void {
  renderer.toneMapping = THREE.CustomToneMapping;
  if (done) return;
  done = true;
  if (renderer.info.programs?.length) console.warn('look: call sky() and post() before the first frame. Materials that were drawn already keep plain fog.');
  const C = THREE.ShaderChunk;
  const swap = (chunk: keyof typeof C, from: string, to: string) => {
    if (!C[chunk].includes(from)) throw new Error(`look: Three.js r${THREE.REVISION} changed ${chunk}. Use the Three.js version this package was tested with.`);
    C[chunk] = C[chunk].replace(from, () => to);
  };
  C.fog_pars_vertex += '\n#ifdef USE_FOG\n varying vec3 vAirWay;\n#endif\n';
  C.fog_vertex += '\n#ifdef USE_FOG\n vAirWay = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;\n#endif\n';
  C.fog_pars_fragment += `\n#ifdef USE_FOG\n varying vec3 vAirWay;\n#endif\n${AIR_GLSL}`;
  // In light, before the tone curve: the same sum whether it goes to the screen or to post().
  C.opaque_fragment += '\n#ifdef USE_FOG\n if (air[2].w > 0.0) gl_FragColor.rgb = airThrough(gl_FragColor.rgb, vAirWay);\n#endif\n#define AIRED\n';
  C.fog_fragment = `#ifdef USE_FOG
    if (air[2].w > 0.0) {
      #ifndef AIRED
        vec3 airTint = airFar(vAirWay);
        #ifdef TONE_MAPPING
          airTint = toneMapping(airTint);
        #endif
        gl_FragColor.rgb = mix(gl_FragColor.rgb, linearToOutputTexel(vec4(airTint, 1.0)).rgb, airHaze(length(vAirWay), cameraPosition.y, cameraPosition.y + vAirWay.y));
      #endif
    } else {
      ${C.fog_fragment.replace('#ifdef USE_FOG', '').replace(/#endif\s*$/, '')}
    }
  #endif`;
  swap('tonemapping_pars_fragment', 'vec3 CustomToneMapping( vec3 color ) { return color; }', `${TONE_GLSL}\nvec3 CustomToneMapping( vec3 color ) { return toneOf( color * toneMappingExposure ); }`);
  C.lights_pars_begin = AIR_GLSL + C.lights_pars_begin;
  C.lights_fragment_begin = WET_GLSL + C.lights_fragment_begin;
  for (const shader of [...Object.values(THREE.ShaderLib), { uniforms: THREE.UniformsLib.fog }] as { uniforms?: Record<string, THREE.IUniform> }[]) if (shader.uniforms) Object.assign(shader.uniforms, airUniforms());
}

/** Keeps rain and snow off a material: floors under a roof, people, cars with their own shine. Call it before the first frame. */
export function dry<M extends THREE.Material>(material: M): M {
  material.defines = { ...material.defines, DRY: '' };
  return material;
}

/** What look needs of a Stage. */
export interface LookStage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly sun?: THREE.DirectionalLight;
  readonly quality: { readonly level: 'low' | 'medium' | 'high'; readonly phone: boolean; readonly choice: string; readonly version: number; ratio(width: number, height: number): number };
  draw: (() => void) | undefined;
  /** Unit vector towards the light, read by Stage every frame. */
  readonly sunFrom?: THREE.Vector3;
  /** What the scene is drawn into, so that warm() compiles the right shaders. Null is the canvas. */
  target?: THREE.WebGLRenderTarget | null;
  onFrame(f: (dt: number, now: number) => void): () => void;
  onResize(f: (width: number, height: number) => void): () => void;
}

/** One triangle over the whole screen. */
export const SCREEN = () => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));

let noise: THREE.DataTexture | undefined;
/** Soft noise that repeats: r broad lumps, g the same finer, b another field, a grain. Shared by clouds, water and ground. */
export function noiseMap(): THREE.DataTexture {
  if (noise) return noise;
  const n = 256, data = new Uint8Array(n * n * 4);
  const dot = (x: number, y: number, s: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 2147483647);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  ([[4, 6], [16, 4], [8, 5], [64, 2]] as const).forEach(([first, layers], channel) => {
    const sum = new Float32Array(n * n);
    for (let o = 0, k: number = first, w = 1; o < layers; o++, k *= 2, w *= 0.52) {
      if (k > n) break;
      const dots = Float32Array.from({ length: k * k }, (_, i) => dot(i % k, (i / k) | 0, channel * 9 + o));
      const cell = n / k;
      for (let y = 0; y < n; y++) {
        const py = y / cell, iy = py | 0, ty = py - iy, fy = ty * ty * (3 - 2 * ty), a = iy * k, b = ((iy + 1) % k) * k;
        for (let x = 0; x < n; x++) {
          const px = x / cell, ix = px | 0, tx = px - ix, fx = tx * tx * (3 - 2 * tx), jx = (ix + 1) % k;
          sum[y * n + x] += w * ((dots[a + ix] * (1 - fx) + dots[a + jx] * fx) * (1 - fy) + (dots[b + ix] * (1 - fx) + dots[b + jx] * fx) * fy);
        }
      }
    }
    let mean = 0, spread = 0;
    for (const v of sum) mean += v / sum.length;
    for (const v of sum) spread += (v - mean) ** 2 / sum.length;
    const scale = 0.2 / Math.sqrt(spread);
    for (let i = 0; i < sum.length; i++) data[i * 4 + channel] = Math.max(0, Math.min(255, (0.5 + (sum[i] - mean) * scale) * 255));
  });
  noise = new THREE.DataTexture(data, n, n);
  noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
  noise.magFilter = THREE.LinearFilter;
  noise.minFilter = THREE.LinearMipmapLinearFilter;
  noise.generateMipmaps = true;
  noise.anisotropy = 4;
  noise.needsUpdate = true;
  return noise;
}
