/**
 * Every puff, spark, drop and scrap of confetti, in one draw. A particle is written once, when it is born; the graphics
 * card works out where it is after that. Nothing is made or thrown away while playing.
 */
import * as THREE from 'three';

/** What a particle looks like. The numbers are used by the shader. */
export const ParticleShape = { puff: 0, glow: 1, drop: 2, ring: 3, leaf: 4, chip: 5, line: 6 } as const;

/** One kind of particle. Pairs are a lowest and a highest value. */
export interface Particle {
  shape: number;
  color: THREE.Color;
  alpha: number;
  /** Seconds. */
  life: readonly [number, number];
  size: readonly [number, number];
  /** Size at the end, as a multiple of the size at the start. */
  grow: number;
  gravity: number;
  drag: number;
  /** 0 is a solid thing that covers, 1 is pure light that adds up. */
  glow: number;
  /** How much `ambient` colours it. Light of its own takes 0. */
  lit: number;
  spin: number;
  /** Drops and lines: length for each metre a second. */
  stretch: number;
}
export function particle(shape: number, color: THREE.ColorRepresentation, more: Partial<Omit<Particle, 'shape' | 'color'>> & { /** Above 1 it blooms. */ bright?: number } = {}): Particle {
  const { bright = 1, ...rest } = more;
  return { shape, color: new THREE.Color(color).multiplyScalar(bright), alpha: 1, life: [0.5, 0.9], size: [0.1, 0.2], grow: 1, gravity: 0, drag: 0, glow: 0, lit: 1, spin: 0, stretch: 0, ...rest };
}
/** Ready to use, and a start for your own. */
export const sparks = () => particle(ParticleShape.line, '#ffb347', { bright: 2, life: [0.25, 0.6], size: [0.012, 0.025], gravity: 9, drag: 1.5, glow: 1, lit: 0, stretch: 1.5 });
export const dust = () => particle(ParticleShape.puff, '#b8a58c', { alpha: 0.4, life: [0.7, 1.4], size: [0.15, 0.35], grow: 3, gravity: -0.3, drag: 2.5 });
export const confetti = (color: THREE.ColorRepresentation) => particle(ParticleShape.chip, color, { life: [2, 4], size: [0.035, 0.06], gravity: 4, drag: 2.2, spin: 5 });

const WIDE = 24;
const TAU = Math.PI * 2;
const between = ([a, b]: readonly [number, number]) => a + Math.random() * (b - a);

export class Particles {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  /** Light that is everywhere, for particles that are `lit`. */
  readonly ambient = new THREE.Color(1, 1, 1);
  /** Seconds since the start. */
  now = 0;
  private room: number;
  private data: Float32Array;
  private buffer: THREE.InstancedInterleavedBuffer;
  private next = 0;
  private from = -1;
  private wrapped = false;
  /** When the last one will be gone. */
  private last = 0;

  /** `room`: how many can live at once. With more, the oldest go. */
  constructor(room = 1024) {
    this.room = room;
    this.data = new Float32Array(room * WIDE);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, WIDE, 1).setUsage(THREE.DynamicDrawUsage);
    // Not every step is drawn. What is new waits until it has really been sent.
    this.buffer.onUploadCallback = () => {
      this.from = -1;
      this.wrapped = false;
    };
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    ['born', 'move', 'form', 'tint', 'kind', 'rest'].forEach((name, i) => g.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4)));
    g.instanceCount = room;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      name: 'particles',
      // Light adds up and dust covers, both in one draw: the colour is multiplied by how solid it is beforehand.
      transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), now: { value: 0 } },
      vertexShader: VERTEX, fragmentShader: FRAGMENT,
    }));
    this.mesh.frustumCulled = this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 4;
    this.mesh.raycast = () => undefined;
    this.clear();
  }
  /** Takes all of them away. */
  clear(): void {
    this.data.fill(0);
    for (let i = 0; i < this.room; i++) this.data[i * WIDE + 3] = -99;
    this.next = this.now = this.last = 0;
    this.from = 0;
    this.wrapped = true;
    this.send();
  }
  /** One new particle. It does not fall below the height `floor`, and appears after `delay` seconds. */
  spawn(l: Particle, x: number, y: number, z: number, vx = 0, vy = 0, vz = 0, { scale = 1, floor = -1e3, delay = 0, alpha = 1, life = between(l.life), angle = Math.random() * TAU } = {}): void {
    const slot = this.next;
    if (this.from < 0) this.from = slot;
    if (++this.next >= this.room) {
      this.next = 0;
      this.wrapped = true;
    }
    const { data: d, ambient: c } = this;
    const at = this.now + delay;
    this.last = Math.max(this.last, at + life);
    const size = between(l.size) * scale;
    let i = slot * WIDE;
    d[i++] = x; d[i++] = y; d[i++] = z; d[i++] = at;
    d[i++] = vx; d[i++] = vy; d[i++] = vz; d[i++] = life;
    d[i++] = size; d[i++] = size * l.grow; d[i++] = l.gravity; d[i++] = l.drag;
    d[i++] = l.color.r * (1 + (c.r - 1) * l.lit); d[i++] = l.color.g * (1 + (c.g - 1) * l.lit); d[i++] = l.color.b * (1 + (c.b - 1) * l.lit); d[i++] = l.alpha * alpha;
    d[i++] = l.shape; d[i++] = angle; d[i++] = l.spin * (slot % 2 ? 1 : -1); d[i++] = (slot * 0.618) % 1;
    d[i++] = l.glow; d[i++] = floor; d[i++] = l.stretch; d[i] = 0;
  }
  /** Many at once from one place, flying apart at up to `speed` metres a second, `up` more of it upwards. */
  burst(l: Particle, at: { x: number; y: number; z: number }, count: number, speed = 3, up = 0, floor = -1e3): void {
    for (let i = 0; i < count; i++) {
      // Even in all directions.
      const y = Math.random() * 2 - 1, turn = Math.random() * TAU, flat = Math.sqrt(1 - y * y), s = speed * (0.3 + 0.7 * Math.random());
      this.spawn(l, at.x, at.y, at.z, Math.cos(turn) * flat * s, y * s + up, Math.sin(turn) * flat * s, { floor });
    }
  }
  /** Once a frame, after what was born in it. */
  frame(dt: number): void {
    this.now += dt;
    // The card counts in 32 bits, which get too coarse for smooth movement after an hour or two.
    if (this.now > 3600 && this.now > this.last) this.clear();
    this.mesh.material.uniforms.now.value = this.now;
    this.mesh.visible = this.now < this.last;
    this.send();
  }
  private send(): void {
    if (this.from < 0) return;
    this.buffer.clearUpdateRanges();
    const add = (from: number, to: number) => { if (to > from) this.buffer.addUpdateRange(from * WIDE, (to - from) * WIDE); };
    // Round the end more than once between two pictures: all of it.
    if (this.wrapped && this.next >= this.from) add(0, this.room);
    else if (this.wrapped) {
      add(0, this.next);
      add(this.from, this.room);
    } else add(this.from, this.next);
    this.buffer.needsUpdate = true;
  }
  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

const VERTEX = /* glsl */ `
  #include <common>
  #include <fog_pars_vertex>
  attribute vec4 born, move, form, tint, kind, rest;
  uniform float now;
  varying vec2 at;
  varying vec4 color4;
  varying float age, veil;
  flat varying vec4 what;
  flat varying float shine;
  void main() {
    float t = now - born.w;
    age = t / move.w;
    if (age < 0.0 || age >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    at = position.xy;
    color4 = tint;
    what = kind;
    shine = rest.x;
    float drag = form.w;
    float slow = exp(-drag * t);
    float way = drag > 0.001 ? (1.0 - slow) / drag : t;
    vec3 p = born.xyz + move.xyz * way;
    vec3 going = move.xyz * slow;
    p.y -= form.z * (drag > 0.001 ? (t - way) / drag : 0.5 * t * t);
    going.y -= form.z * way;
    float size = mix(form.x, form.y, 1.0 - (1.0 - age) * (1.0 - age));
    int shape = int(kind.x + 0.5);
    bool down = p.y < rest.y + size * 0.4;
    if (down) { p.y = rest.y + size * 0.4; going *= 0.0; }
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec2 q = position.xy;
    if (shape == ${ParticleShape.ring}) {
      p += vec3(q.x, 0.0, q.y) * size;
    } else if (shape == ${ParticleShape.drop} || shape == ${ParticleShape.line}) {
      vec3 look = normalize(cameraPosition - p);
      float speed = length(going);
      vec3 along = speed > 0.05 ? going / speed : up;
      vec3 side = cross(along, look);
      float l = length(side);
      side = l > 0.05 ? side / l : right;
      along = normalize(cross(look, side));
      p += side * q.x * size + along * q.y * size * (1.0 + speed * rest.z * max(l, 0.25));
    } else {
      float a = shape == ${ParticleShape.puff} ? 0.0 : kind.y + kind.z * t;
      q = mat2(cos(a), sin(a), -sin(a), cos(a)) * q;
      // Leaves and chips tumble.
      if (shape == ${ParticleShape.leaf} || shape == ${ParticleShape.chip}) q *= down ? vec2(1.0, 0.45) : vec2(1.0, 0.35 + 0.65 * abs(sin(t * 7.0 + kind.w * 9.0)));
      p += (right * q.x + up * q.y) * size;
    }
    vec4 mvPosition = viewMatrix * vec4(p, 1.0);
    // Nothing big may cover the view.
    veil = smoothstep(0.1 + size * 0.7, 0.3 + size * 2.6, -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const FRAGMENT = /* glsl */ `
  #include <common>
  #include <fog_pars_fragment>
  varying vec2 at;
  varying vec4 color4;
  varying float age, veil;
  flat varying vec4 what;
  flat varying float shine;
  float soft(float edge, float d) { return smoothstep(-edge, edge, d); }
  void main() {
    int shape = int(what.x + 0.5);
    float seed = what.w * 43.0;
    vec3 c = color4.rgb;
    float a = 0.0;
    float r = length(at);
    float out1 = 1.0 - smoothstep(0.55, 1.0, age);
    if (shape == ${ParticleShape.puff}) {
      // A few round lumps melted together. It breaks up into them as it fades.
      float f = 0.0;
      vec2 n = vec2(0.0);
      for (int i = 0; i < 5; i++) {
        float k = float(i) * 1.2566 + seed + age * 0.7;
        float far = i == 0 ? 0.0 : 0.34 + 0.1 * sin(seed * 3.0 + float(i) * 2.0);
        float big = (i == 0 ? 0.62 : 0.4 + 0.12 * sin(seed + float(i) * 4.0)) * (1.0 - 0.3 * age);
        vec2 o = (at - vec2(cos(k), sin(k)) * far) / big;
        float w = max(0.0, 1.0 - dot(o, o));
        w *= w;
        f += w;
        n += o * w;
      }
      if (f < 0.002) discard;
      n /= f;
      // Lit from above.
      c *= 0.75 + 0.35 * clamp(n.y + 0.3, -1.0, 1.0);
      float worn = smoothstep(0.35, 1.0, age);
      a = smoothstep(worn * 0.4, 0.75 + worn * 0.6, f) * smoothstep(0.0, 0.1, age) * (1.0 - worn * worn);
    } else if (shape == ${ParticleShape.glow}) {
      float core = smoothstep(0.34, 0.2, r);
      a = (core + pow(max(0.0, 1.0 - r), 3.0) * 0.5) * smoothstep(0.0, 0.06, age) * out1;
      c *= 1.0 + core;
    } else if (shape == ${ParticleShape.drop}) {
      a = soft(0.08, 0.8 - r) * (1.0 - smoothstep(0.8, 1.0, age));
      c *= 0.5 + 1.0 * smoothstep(0.5, 0.12, length(at - vec2(-0.25, 0.3))) + 0.4 * smoothstep(0.45, 0.85, r);
    } else if (shape == ${ParticleShape.line}) {
      a = soft(0.12, (1.0 - at.y * at.y) * 0.8 - abs(at.x)) * out1;
    } else if (shape == ${ParticleShape.ring}) {
      float wide = mix(0.16, 0.03, age);
      float line = 1.0 - smoothstep(wide * 0.35, wide, abs(r - (0.96 - wide)));
      float inner = smoothstep(0.35, 0.95, r) * step(r, 0.96 - wide) * 0.16;
      a = (line + inner) * (1.0 - age) * smoothstep(0.0, 0.05, age);
    } else if (shape == ${ParticleShape.leaf}) {
      a = soft(0.05, 0.42 * sqrt(max(0.0, 1.0 - at.y * at.y)) * (1.0 - 0.35 * at.y) - abs(at.x)) * out1;
      c *= 0.8 + 0.35 * step(0.0, at.x) + 0.3 * smoothstep(0.07, 0.0, abs(at.x));
    } else {
      vec2 q = abs(at) - vec2(0.62, 0.3);
      float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.2;
      a = soft(0.05, -d) * out1;
      c *= 0.75 + 0.5 * smoothstep(-0.4, 0.5, at.y);
    }
    a *= color4.a * veil;
    if (a < 0.004) discard;
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #ifdef USE_FOG
      #ifdef FOG_EXP2
        float mist = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
      #else
        float mist = smoothstep(fogNear, fogFar, vFogDepth);
      #endif
      // Light behind mist only gets weaker. It does not take on the mist's colour.
      gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor * (1.0 - shine), mist);
    #endif
    gl_FragColor = vec4(gl_FragColor.rgb * a, a * (1.0 - shine));
  }`;
