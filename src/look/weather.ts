/**
 * Rain and snow, drawn by the card alone, and what they do to everything else: wet or white ground (air.ts), puddles (ground.ts), a
 * closed sky and nearer haze (sky.ts). All of it is numbers, so weather comes and goes without a shader being made.
 *
 * Each drop is a fixed point of a lattice that falls with the wind, folded into a box round the eye: drops stay put in the world while the box
 * moves along, so nothing swims when you turn.
 */
import * as THREE from 'three';
import { AIR, AIR_GLSL, airUniforms, install, type LookStage } from './air.ts';
import { skyOf } from './sky.ts';

export interface WeatherState {
  /** 0 to 1. */
  rain?: number;
  snow?: number;
  /** How wet the ground is. Left out: it follows the rain, quickly wet and slowly dry. */
  wet?: number;
  /** How much snow lies. Left out: it follows the snow that falls. */
  white?: number;
  /** Metres a second in x and z. */
  wind?: [x: number, z: number];
  /** Whether rain and snow close the sky and bring the haze nearer. Default true. */
  sky?: boolean;
}

const MOST = 7000;
/** The box round the eye: metres across and high. Further off drops are too thin to see. */
const BOX = 26, TALL = 14, BELOW = 3;
const COUNT = { low: 0.3, medium: 0.6, high: 1 };

export class Weather {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private to: Required<Omit<WeatherState, 'wet' | 'white'>> & Pick<WeatherState, 'wet' | 'white'> = { rain: 0, snow: 0, wind: [1.2, 0.5], sky: true };
  private rain = 0;
  private snow = 0;
  private wet = 0;
  private white = 0;
  private stage: LookStage;
  private off: () => void;
  private last = new THREE.Vector3(NaN);
  private speed = new THREE.Vector3();

  constructor(stage: LookStage, state: WeatherState) {
    this.stage = stage;
    install(stage.renderer);
    const shape = new THREE.InstancedBufferGeometry();
    shape.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3)).setIndex([0, 2, 1, 2, 3, 1]);
    const seeds = new Float32Array(MOST * 4);
    let s = 90210;
    for (let i = 0; i < seeds.length; i++) seeds[i] = (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
    shape.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
    const v3 = () => ({ value: new THREE.Vector3() });
    this.mesh = new THREE.Mesh(shape, new THREE.ShaderMaterial({
      name: 'Rain and snow', transparent: true, depthWrite: false,
      uniforms: { ...airUniforms(), driftRain: v3(), driftSnow: v3(), pace: v3(), pixels: { value: new THREE.Vector2(1, 1) }, share: { value: 0 }, strength: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute vec4 seed;
        uniform vec3 driftRain, driftSnow, pace;
        uniform vec2 pixels;
        uniform float share, strength;
        varying vec2 at;
        varying vec4 tint;
        varying float flake;
        ${AIR_GLSL}
        void main() {
          vec3 box = vec3(${BOX.toFixed(1)}, ${TALL.toFixed(1)}, ${BOX.toFixed(1)}), low = vec3(-0.5 * box.x, -${BELOW.toFixed(1)}, -0.5 * box.z);
          flake = step(fract(seed.w * 7.31), share);
          vec3 drift = mix(driftRain, driftSnow + 0.25 * vec3(sin(air[5].w * 0.9 + seed.x * 40.0), 0.0, cos(air[5].w * 0.7 + seed.z * 40.0)), flake);
          vec3 rel = mod(seed.xyz * box + drift - cameraPosition - low, box) + low, head = cameraPosition + rel;
          at = position.xy;
          vec4 h = projectionMatrix * viewMatrix * vec4(head, 1.0), t = h;
          // Rain is a streak: its way past the eye while a shutter would be open.
          if (flake < 0.5) t = projectionMatrix * viewMatrix * vec4(head - pace * 0.034 * (0.85 + 0.3 * seed.w), 1.0);
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          float dist = length(rel), top = box.y + low.y;
          float fade = smoothstep(0.9, 2.8, dist) * (1.0 - smoothstep(0.34 * box.x, 0.5 * box.x, length(rel.xz))) * (1.0 - smoothstep(top - 3.0, top, rel.y));
          if (h.w < 0.15 || t.w < 0.15 || fade <= 0.0) return;
          vec2 a = h.xy / h.w * 0.5 * pixels, b = t.xy / t.w * 0.5 * pixels, along = b - a;
          float len = length(along), one = pixels.y * projectionMatrix[1][1] * 0.5 / h.w;
          vec2 dir = len > 1e-3 ? along / len : vec2(0.0, 1.0);
          // Never thinner than a pixel: it fades instead.
          float px = mix(0.0022, 0.011 + 0.009 * seed.w, flake) * one, wide = max(px, 0.8);
          if (flake > 0.5) { a -= dir * wide; b = a + dir * 2.0 * wide; }
          else if (len < 2.0) b += dir * (2.0 - len);
          vec4 clip = mix(h, t, position.y);
          vec2 screen = mix(a, b, position.y) + vec2(-dir.y, dir.x) * wide * position.x;
          float r = length(normalize(rel) - air[6].xyz);
          vec3 light = airBase(0.35, exp(-1.6 * r * r));
          light = mix(vec3(dot(light, vec3(0.2126, 0.7152, 0.0722))), light, 0.4) * mix(1.15, 1.35, flake) + air[7].rgb * mix(0.05 + 0.25 * exp(-3.0 * r), 0.2, flake);
          float thin = flake > 0.5 ? min(1.0, px / wide) : sqrt(min(1.0, px / wide)) * clamp(sqrt(24.0 / max(len, 24.0)), 0.5, 1.0) * 0.75;
          tint = vec4(light, strength * thin * fade * (0.55 + 0.45 * seed.w));
          if (tint.a > 0.003) gl_Position = vec4(screen / (0.5 * pixels) * clip.w, clip.z, clip.w);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 at;
        varying vec4 tint;
        varying float flake;
        void main() {
          float rain = (1.0 - at.x * at.x) * (0.35 + 0.65 * smoothstep(0.0, 0.25, at.y) * (1.0 - smoothstep(0.55, 1.0, at.y)));
          float snow = smoothstep(1.0, 0.25, length(vec2(at.x, at.y * 2.0 - 1.0)));
          gl_FragColor = vec4(tint.rgb, tint.a * mix(rain, snow, flake));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.name = 'Rain and snow';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 900;
    shape.instanceCount = 0;
    stage.scene.add(this.mesh);
    this.off = stage.onFrame((dt) => this.frame(dt));
    this.set(state, 0);
  }

  /** It builds up over some seconds; 0 is at once. What you leave out stays as it was. */
  set(state: WeatherState, seconds = 6): void {
    Object.assign(this.to, state);
    if (seconds <= 0) {
      const { rain, snow } = this.to;
      Object.assign(this, { rain, snow, wet: this.to.wet ?? Math.min(1, rain * 2), white: this.to.white ?? Math.min(1, snow * 1.5) });
      this.write(0);
    }
    this.rate = 1 / Math.max(0.01, seconds);
  }
  private rate = 1;

  private frame(dt: number): void {
    const { to, rate } = this;
    const go = (from: number, there: number, speed: number) => from + Math.max(-speed * dt, Math.min(speed * dt, there - from));
    this.rain = go(this.rain, to.rain, rate);
    this.snow = go(this.snow, to.snow, rate);
    const wet = to.wet ?? Math.min(1, this.rain * 2), white = to.white ?? Math.min(1, this.snow * 1.5);
    this.wet = go(this.wet, wet, wet > this.wet ? rate : Math.min(rate, 1 / 40));
    this.white = go(this.white, white, white > this.white ? Math.min(rate, 1 / 20) : Math.min(rate, 1 / 40));
    this.write(dt);
  }

  private write(dt: number): void {
    const { rain, snow, wet, white, to, stage, mesh } = this;
    AIR[20] = wet;
    AIR[21] = white;
    AIR[22] = Math.max(0, wet * 1.6 - 0.6);
    const falls = Math.min(1, rain + snow);
    skyOf(stage)?.weather(to.sky ? Math.min(1, falls * 2.5) : 0, to.sky ? 1 + 1.2 * rain + 3.5 * snow : 1, to.sky ? 1 - 0.2 * rain - 0.12 * snow : 1);
    mesh.geometry.instanceCount = falls > 0 ? Math.round(MOST * COUNT[stage.quality.level] * (0.25 + 0.75 * falls)) : 0;
    if (!falls) { this.last.x = NaN; return; }
    const u = mesh.material.uniforms, eye = stage.camera.position, [x, z] = to.wind;
    stage.renderer.getDrawingBufferSize(u.pixels.value);
    if (dt > 0 && Number.isFinite(this.last.x)) {
      const step = this.last.subVectors(eye, this.last).divideScalar(dt);
      // A jump is no speed.
      if (step.length() < 120) this.speed.lerp(step, Math.min(1, dt * 12));
    } else this.speed.set(0, 0, 0);
    this.last.copy(eye);
    const fold = (v: THREE.Vector3, dx: number, dy: number, dz: number) => v.set((((v.x + dx * dt) % BOX) + BOX) % BOX, (((v.y + dy * dt) % TALL) + TALL) % TALL, (((v.z + dz * dt) % BOX) + BOX) % BOX);
    fold(u.driftRain.value, x, -8.5 - rain, z);
    fold(u.driftSnow.value, x * 0.7, -1.3, z * 0.7);
    u.pace.value.set(x, -8.5 - rain, z).sub(this.speed);
    u.share.value = snow / Math.max(1e-6, rain + snow);
    u.strength.value = 0.6 + 0.4 * falls;
  }

  dispose(): void {
    this.off();
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    AIR.fill(0, 20, 23);
    skyOf(this.stage)?.weather(0, 1);
  }
}

/** Rain, snow and what they leave. Make it before the first frame even if the day begins dry: then nothing stops when it starts to rain. */
export const weather = (stage: LookStage, state: WeatherState = {}): Weather => new Weather(stage, state);
