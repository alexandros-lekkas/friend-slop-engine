/**
 * Water of any size: a pond, a river's bed, the sea. Waves are in the shader, the sky is mirrored by the same sums that paint it, and
 * nothing is drawn a second time. Give it the height of the ground and it gets clear, pale and foamy towards the shore.
 */
import * as THREE from 'three';
import { AIR, AIR_GLSL, airUniforms, install, noiseMap, type LookStage } from './air.ts';

export interface WaterOptions {
  /** Middle of the water at rest. Default 0, 0, 0. */
  at?: [x: number, y: number, z: number];
  /** Metres in x and z. Left out: to the horizon. */
  size?: [x: number, z: number];
  /** Height of the waves in metres, trough to crest. Default 0.25. */
  waves?: number;
  /** Colour of deep water, and of shallow water over pale ground. */
  deep?: THREE.ColorRepresentation;
  shallow?: THREE.ColorRepresentation;
  /** Metres until you cannot see the ground any more. Default 2.5. */
  clear?: number;
  /** Height of the ground, asked once for each spot. Without it the water is deep everywhere. */
  ground?: (x: number, z: number) => number;
  /** Metres round the middle that `ground` is asked for when the water has no size. Default 200. */
  shore?: number;
  /** White edge at the shore. Default 1. */
  foam?: number;
}

/** Direction, length in metres, share of the height. */
const SWELL = ([[0.8, 0.6, 19, 0.5], [-0.35, 0.94, 11.5, 0.27], [0.98, -0.2, 6.7, 0.15], [-0.7, -0.71, 4.1, 0.08]] as const)
  .map(([x, z, length, high]) => ({ x, z, k: (Math.PI * 2) / length, high, speed: Math.sqrt((9.8 * Math.PI * 2) / length) * 0.62 }));
const f = (n: number) => n.toFixed(5);

const WAVES = /* glsl */ `
uniform float high;
// Height and slope. Sharp crests and long flat valleys.
vec3 swell(vec2 p) {
  vec3 s = vec3(0.0);
  float a, e;
  ${SWELL.map((w) => `a = (p.x * ${f(w.x)} + p.y * ${f(w.z)}) * ${f(w.k)} + air[5].w * ${f(w.speed)}; e = exp(sin(a) - 1.0) * ${f(w.high)}; s += vec3(e - ${f(0.466 * w.high)}, e * cos(a) * vec2(${f(w.k * w.x)}, ${f(w.k * w.z)}));`).join('\n  ')}
  return s * high;
}
uniform sampler2D bed;
uniform vec4 bedAt;
// Metres of water over the ground.
float depthAt(vec2 p) {
  if (bedAt.w <= 0.0) return 1000.0;
  vec2 uv = (p - bedAt.xy) * bedAt.zw + 0.5;
  float d = -texture2D(bed, clamp(uv, 0.002, 0.998)).r;
  #ifdef ENDLESS
    // Past what is known of the ground the sea is deep.
    d = mix(d, 1000.0, smoothstep(0.46, 0.5, max(abs(uv.x - 0.5), abs(uv.y - 0.5))));
  #endif
  return d;
}
`;

export class Water {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private y: number;
  private high: number;

  constructor(stage: LookStage, { at = [0, 0, 0], size, waves = 0.25, deep = 0x0a3040, shallow = 0x2f9c92, clear = 2.5, ground, shore = 200, foam = 1 }: WaterOptions) {
    install(stage.renderer);
    const reach = size ? Math.hypot(...size) : stage.camera.far * 0.98;
    // Rings round the eye, finer the nearer: waves up close, and the horizon with the same few thousand points.
    const rings = 72, spokes = 96, points = new Float32Array((rings * spokes + 1) * 3), index: number[] = [];
    for (let r = 0; r < rings; r++) for (let s = 0; s < spokes; s++) {
      const far = 0.6 * (reach / 0.6) ** (r / (rings - 1)), turn = ((s + (r % 2) / 2) / spokes) * Math.PI * 2, i = r * spokes + s + 1;
      points.set([Math.cos(turn) * far, 0, Math.sin(turn) * far], i * 3);
      const next = r * spokes + ((s + 1) % spokes) + 1;
      if (!r) index.push(0, next, i);
      else index.push(i - spokes, next - spokes, i, next - spokes, next, i);
    }
    const shape = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(points, 3)).setIndex(index);
    const [w, d] = size ?? [shore * 2, shore * 2];
    const uniforms = {
      ...airUniforms(), airNoise: { value: noiseMap() }, high: { value: waves }, level: { value: at[1] },
      box: { value: new THREE.Vector4(at[0], at[2], size ? w / 2 : 1e9, size ? d / 2 : 1e9) },
      bed: { value: ground ? bedMap(ground, at, w, d) : null }, bedAt: { value: new THREE.Vector4(at[0], at[2], 1 / w, ground ? 1 / d : 0) },
      deep: { value: new THREE.Color(deep) }, shallow: { value: new THREE.Color(shallow) }, clear: { value: clear }, foam: { value: foam },
    };
    const material = new THREE.ShaderMaterial({
      name: 'Water', uniforms, defines: size ? {} : { ENDLESS: '' }, transparent: true, side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        ${AIR_GLSL}
        ${WAVES}
        uniform float level;
        uniform vec4 box;
        varying vec3 at;
        void main() {
          vec2 p = position.xz + cameraPosition.xz;
          p = clamp(p, box.xy - box.zw, box.xy + box.zw);
          // Low waves near the shore, and none where the points are too far apart for them.
          float calm = smoothstep(0.0, 2.5, depthAt(p)) * smoothstep(160.0, 40.0, length(position.xz));
          at = vec3(p.x, level + swell(p).x * calm, p.y);
          gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 at;
        uniform sampler2D airNoise;
        uniform vec3 deep, shallow;
        uniform float clear, foam, level;
        ${AIR_GLSL}
        ${WAVES}
        #include <common>
        void main() {
          vec3 to = at - cameraPosition;
          float range = length(to), deepness = depthAt(at.xz);
          vec3 look = to / range;
          float t = air[5].w;
          vec4 a = texture2D(airNoise, at.xz * 0.043 + t * vec2(0.011, 0.007)), b = texture2D(airNoise, at.xz * 0.137 - t * vec2(0.021, -0.016));
          vec4 c = texture2D(airNoise, at.xz * 0.41 + t * vec2(-0.03, 0.041));
          float rough = 0.12 + 0.5 * min(high, 1.0);
          vec2 slope = swell(at.xz).yz * smoothstep(0.0, 2.5, deepness) * smoothstep(400.0, 60.0, range);
          slope += ((a.rg - 0.5) * 0.2 + (b.gb - 0.5) * 0.4 + (c.rg - 0.5) * 0.45 * smoothstep(60.0, 5.0, range)) * rough;
          // Rain on it.
          slope += (texture2D(airNoise, at.xz * 1.7 + floor(t * 12.0) * 0.37).ab - 0.5) * 0.35 * air[5].x * smoothstep(40.0, 4.0, range);
          // Far off a pixel holds many waves, and only their average is left.
          vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y) * vec3(1.0, 1.0 + range * 0.004, 1.0));
          float facing = max(dot(n, -look), 0.0);
          float mirror = 0.02 + 0.98 * pow(1.0 - facing, 5.0) * (1.0 - 0.35 * rough);
          vec3 up = reflect(look, n);
          up.y = abs(up.y) + 0.02;
          vec3 sky = airBase(up.y, exp(-1.6 * dot(up - air[0].xyz, up - air[0].xyz))) + min(airGlow(length(up - air[0].xyz)), vec3(1.5));
          // The light as a path of glints: every ripple that leans the right way throws one.
          vec3 halfway = normalize(air[6].xyz - look);
          float near = max(dot(n, halfway), 0.0);
          float glint = pow(near, 420.0) * 9.0 + pow(near, 60.0) * 0.35;
          vec3 day = air[7].rgb / 3.14159 * max(air[6].y, 0.12) + airBase(0.6, 0.0);
          float murk = 1.0 - exp(-max(deepness, 0.0) * 2.6 / clear);
          vec3 body = mix(shallow, deep, murk) * day * (1.0 + 1.5 * max(at.y - level, 0.0));
          vec3 color = mix(body, sky, mirror) + air[7].rgb * glint * (0.02 + 0.98 * pow(1.0 - max(dot(halfway, -look), 0.0), 5.0)) * 6.0;
          // Foam: it comes and goes at the shore, and sits on the crests of high waves.
          float beat = 0.5 + 0.5 * sin(t * 0.7 + a.r * 9.0);
          float lace = 0.6 * b.g + 0.4 * c.r;
          float run = 0.12 + 0.9 * min(high, 1.0), edge = smoothstep(run * (0.6 + 0.5 * beat), 0.0, deepness + (a.r - 0.5) * 0.35 * run);
          float white = smoothstep(1.02 - edge, 1.22 - edge, lace + 0.12) + 0.8 * smoothstep(0.12, 0.02, deepness / (0.3 + run));
          white = max(white, smoothstep(0.62, 0.8, lace) * smoothstep(0.25, 0.7, (at.y - level) / max(high, 0.01)) * smoothstep(0.4, 1.0, high));
          white = clamp(white, 0.0, 1.0) * foam * 0.9;
          color = mix(color, mix(vec3(dot(day, vec3(0.2126, 0.7152, 0.0722))), day, 0.3) * 0.85, white);
          float solid = max(max(mix(0.25, 1.0, murk), mirror), white) * smoothstep(0.0, 0.06, deepness);
          gl_FragColor = vec4(airThrough(color, to), solid);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(shape, material);
    this.mesh.name = 'Water';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    // Before other things one can see through.
    this.mesh.renderOrder = -1;
    this.y = at[1];
    this.high = waves;
    stage.scene.add(this.mesh);
  }

  /** Metres from trough to crest, at any moment. */
  set waves(high: number) { this.high = this.mesh.material.uniforms.high.value = high; }
  get waves(): number { return this.high; }

  /** Height of the open water here and now, for boats and swimmers. Only for looks: everybody's clock runs differently. */
  height(x: number, z: number): number {
    let h = 0;
    for (const w of SWELL) h += (Math.exp(Math.sin((x * w.x + z * w.z) * w.k + AIR[23] * w.speed) - 1) - 0.466) * w.high;
    return this.y + h * this.high;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.uniforms.bed.value?.dispose();
    this.mesh.material.dispose();
  }
}

/** Ground over the resting water, in metres, as a picture. */
function bedMap(ground: (x: number, z: number) => number, [x0, y0, z0]: [number, number, number], w: number, d: number): THREE.DataTexture {
  const n = 256, data = new Uint16Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) data[j * n + i] = THREE.DataUtils.toHalfFloat(Math.max(-500, Math.min(500, ground(x0 + ((i + 0.5) / n - 0.5) * w, z0 + ((j + 0.5) / n - 0.5) * d) - y0)));
  const map = new THREE.DataTexture(data, n, n, THREE.RedFormat, THREE.HalfFloatType);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export const water = (stage: LookStage, options: WaterOptions = {}): Water => new Water(stage, options);
