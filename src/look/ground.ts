/**
 * Detail for large plain surfaces. A flat colour over many metres looks like plastic: real ground, walls and roofs differ from step to
 * step and shine unevenly. This adds stains, fine grain, a little relief and puddles to a MeshStandardMaterial, all from one small noise picture laid over the
 * world, so shapes need no UVs and the pattern runs on across them.
 */
import * as THREE from 'three';
import { AIR_GLSL, noiseMap } from './air.ts';

export interface DetailOptions {
  /** How much the colour varies. Default 0.35. */
  amount?: number;
  /** Metres from one patch to the next. Default 9. */
  size?: number;
  /** Bumps: 0 polished floor, 1 gravel. Default 0.35. */
  relief?: number;
  /** A second colour that comes through in patches: dry grass, sand, moss. */
  patch?: THREE.ColorRepresentation;
  /** Water stands in the hollows when it rains. Default true. */
  puddles?: boolean;
}

const HEAD = /* glsl */ `
uniform sampler2D airNoise;
uniform vec4 detail;
uniform vec4 detailPatch;
${AIR_GLSL}
`;
const BODY = /* glsl */ `
{
  // From the eye outwards, so instances, bones and batches are in it already.
  vec3 at = cameraPosition - vViewPosition * mat3(viewMatrix);
  vec3 up = normal * mat3(viewMatrix);
  // Laid on from the side a surface faces most. Its size on the screen is measured before that choice, or a line would show where it changes.
  vec3 dx = dFdx(at), dy = dFdy(at), side1 = abs(up);
  bool level1 = side1.y > 0.6, east = side1.x > side1.z;
  #define DETAIL_AT(v) (level1 ? v.xz : east ? v.zy : v.xy)
  #define DETAIL(k, o) textureGrad(airNoise, p * (k) + (o), px * (k), py * (k))
  vec2 p = DETAIL_AT(at), px = DETAIL_AT(dx), py = DETAIL_AT(dy);
  float wide = DETAIL(detail.y * 0.25, 0.0).r, mid = DETAIL(detail.y * 1.13, 0.4).b;
  vec4 fine = DETAIL(0.31, 0.0);
  float grain = DETAIL(1.64, 0.0).a;
  float stain = 0.55 * wide + 0.45 * mid;
  diffuseColor.rgb = mix(diffuseColor.rgb, detailPatch.rgb, detailPatch.a * smoothstep(0.48, 0.72, stain + 0.12 * (fine.g - 0.5)));
  diffuseColor.rgb *= 1.0 + detail.x * ((stain - 0.5) * 1.5 + (fine.g - 0.5) * 0.55 + (grain - 0.5) * 0.45);
  roughnessFactor = clamp(roughnessFactor + detail.x * ((mid - 0.5) * 0.5 + (grain - 0.5) * 0.25), 0.05, 1.0);
  float pool = 0.0;
  if (detail.w * air[5].z > 0.0 && up.y > 0.97) {
    pool = smoothstep(0.8 - 0.22 * air[5].z, 0.87 - 0.22 * air[5].z, 0.7 * wide + 0.3 * fine.r - 0.12 * smoothstep(15.0, 70.0, length(vViewPosition))) * detail.w * step(air[5].y, 0.5);
    diffuseColor.rgb *= 1.0 - 0.55 * pool;
    roughnessFactor = mix(roughnessFactor, 0.045, pool);
  }
  vec3 slope = vec3(0.0);
  float close = smoothstep(45.0, 20.0, length(vViewPosition)) * detail.z * (1.0 - pool);
  if (close > 0.0) {
    // Slope of the noise by looking a step aside.
    const float one = 0.0045;
    vec2 lean = vec2(DETAIL(0.31, vec2(one, 0.0)).g, DETAIL(0.31, vec2(0.0, one)).g) - fine.g;
    lean += 0.35 * (vec2(DETAIL(1.64, vec2(one, 0.0)).a, DETAIL(1.64, vec2(0.0, one)).a) - grain);
    slope = 2.2 * close * (level1 ? vec3(lean.x, 0.0, lean.y) : east ? vec3(0.0, lean.y, lean.x) : vec3(lean, 0.0));
  }
  if (pool > 0.0 && air[5].x > 0.0) {
    // Drops: rings that widen, one to a cell at a time.
    vec2 cell = floor(at.xz * 2.5), in1 = fract(at.xz * 2.5) - 0.5;
    float seed = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453), age = fract(air[5].w * (0.9 + 0.5 * seed) + seed * 13.7);
    vec2 to = in1 - 0.4 * (vec2(seed, fract(seed * 57.0)) - 0.5);
    float r = length(to), ring = r - 0.4 * age;
    slope += vec3(to.x, 0.0, to.y) / max(r, 0.02) * ring * exp(-ring * ring * 900.0) * (1.0 - age) * 9.0 * pool * smoothstep(18.0, 6.0, length(vViewPosition));
  }
  normal = normalize(normal - mat3(viewMatrix) * (slope - up * dot(up, slope)));
}
`;

/** Patches a material and returns it. What it did in `onBeforeCompile` before is kept. */
export function detail<M extends THREE.MeshStandardMaterial>(material: M, { amount = 0.35, size = 9, relief = 0.35, patch, puddles = true }: DetailOptions = {}): M {
  if (!material.isMeshStandardMaterial) throw new Error('detail: works on MeshStandardMaterial and MeshPhysicalMaterial only.');
  const color = new THREE.Color(patch ?? 0);
  const uniforms = { airNoise: { value: noiseMap() }, detail: { value: new THREE.Vector4(amount, 1 / size, relief, puddles ? 1 : 0) }, detailPatch: { value: new THREE.Vector4(color.r, color.g, color.b, patch === undefined ? 0 : 1) } };
  const before = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    if (!shader.fragmentShader.includes('#include <normal_fragment_maps>')) throw new Error('detail: this material\'s shader was changed already, so there is no place left for it. Call detail() first.');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${HEAD}`).replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${BODY}`);
  };
  // Without a key of its own Three.js would give this shader to plain materials too. Amounts are uniforms, so all of these share one.
  material.customProgramCacheKey = () => `${key}|look-detail`;
  return material;
}
