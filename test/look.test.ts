import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { AIR, install, TONE } from '../src/look/air.ts';
import { detail } from '../src/look/ground.ts';
import { between, hourOf, palette, sunWay } from '../src/look/palette.ts';
import { plan, screenRatio, stay } from '../src/look/post.ts';

const flat = (hour: number, clouds = 0.35) => {
  const p = palette(hour, { clouds });
  // The light counts as what it brings: its way may change while it gives none.
  return [...p.sun, ...p.light.map((v) => v * p.power), ...p.color.map((v) => v * p.power), ...p.zenith, ...p.horizon, ...p.warm, ...p.glow, ...p.ground, p.exposure, p.night, p.disc];
};

describe('the sky over a day', () => {
  it('has no jumps in where the light stands or in any colour', () => {
    for (const clouds of [0, 0.35, 0.8, 1]) {
      let before = flat(0, clouds);
      for (let h = 0.01; h <= 24.001; h += 0.01) {
        const now = flat(h, clouds);
        now.forEach((v, i) => expect(Math.abs(v - before[i]), `number ${i} at ${h.toFixed(2)}, clouds ${clouds}`).toBeLessThan(0.1));
        before = now;
      }
    }
  });
  it('has the sun up by day and the light always above the ground', () => {
    expect(sunWay(12)[1]).toBeGreaterThan(0.85);
    expect(sunWay(0)[1]).toBeLessThan(0);
    for (let h = 0; h < 24; h += 0.1) {
      const { light, power } = palette(h);
      expect(Math.hypot(...light)).toBeCloseTo(1, 5);
      expect(light[1]).toBeGreaterThan(0.08);
      expect(power).toBeGreaterThanOrEqual(0);
    }
  });
  it('is bright by day, warm in the evening and dark at night', () => {
    const [day, golden, dusk, night] = (['day', 'golden', 'dusk', 'night'] as const).map((t) => palette(t));
    expect(day.power).toBeGreaterThan(dusk.power * 4);
    expect(golden.color[0] / golden.color[2]).toBeGreaterThan(day.color[0] / day.color[2]);
    expect(night.night).toBe(1);
    expect(day.night).toBe(0);
    expect(night.horizon[1]).toBeLessThan(dusk.horizon[1]);
  });
  it('loses its sun under a closed deck', () => {
    expect(palette('day', { clouds: 1 }).power).toBeLessThan(palette('day', { clouds: 0 }).power * 0.2);
  });
  it('goes the short way round the clock', () => {
    expect(between(23, 1, 0.5)).toBeCloseTo(0);
    expect(between(1, 23, 0.25)).toBeCloseTo(0.5);
    expect(between(14, 18, 1)).toBeCloseTo(18);
    expect(hourOf(-1)).toBe(23);
    expect(() => hourOf('noon' as never)).toThrow(/dusk/);
  });
});

describe('passes', () => {
  it('drops them as quality falls', () => {
    expect(plan('high', false)).toEqual({ direct: false, ao: true, blooms: 4, samples: 4, upscale: true });
    expect(plan('medium', false)).toEqual({ direct: false, ao: false, blooms: 3, samples: 4, upscale: true });
    for (const p of [plan('low', false), plan('high', true)]) expect(p).toMatchObject({ direct: true, ao: false, blooms: 0, upscale: false });
  });
  it('drops what was turned off', () => expect(plan('high', false, { bloom: false, ao: 0, upscale: false, smooth: false })).toEqual({ direct: false, ao: false, blooms: 0, samples: 0, upscale: false }));
  it('keeps its way of drawing where a change would stop the game', () => {
    expect(stay(plan('low', false), false)).toMatchObject({ direct: false, ao: false, blooms: 0 });
    expect(stay(plan('high', false), true)).toMatchObject({ direct: true, blooms: 0 });
    expect(stay(plan('medium', false), false)).toEqual(plan('medium', false));
  });
  it('fills the screen only when that is worth it', () => {
    expect(screenRatio(1280, 1920, 1080, 1)).toBe(1);
    expect(screenRatio(1850, 1920, 1080, 1)).toBeCloseTo(1850 / 1920);
    expect(screenRatio(1920, 1920, 1080, 2)).toBeCloseTo(4 / 3);
  });
});

describe('shaders', () => {
  const renderer = { info: { programs: [] }, toneMapping: 0 } as unknown as THREE.WebGLRenderer;
  it('fit this Three.js, once', () => {
    install(renderer);
    const fog = THREE.ShaderChunk.fog_fragment;
    install(renderer);
    expect(THREE.ShaderChunk.fog_fragment).toBe(fog);
    expect(renderer.toneMapping).toBe(THREE.CustomToneMapping);
    // Copies made for a material must go on sharing one block of numbers.
    const copy = THREE.UniformsUtils.clone(THREE.ShaderLib.physical.uniforms);
    expect(copy.air.value).toBe(AIR);
    expect(copy.tone.value).toBe(TONE);
    for (const chunk of [THREE.ShaderChunk.fog_fragment, THREE.ShaderChunk.opaque_fragment, THREE.ShaderChunk.lights_fragment_begin]) expect(chunk.match(/#if/g)?.length).toBe(chunk.match(/#endif/g)?.length);
  });
  it('give a detailed material a key of its own and keep an earlier patch', () => {
    const plain = new THREE.MeshStandardMaterial(), one = new THREE.MeshStandardMaterial();
    let called = 0;
    one.onBeforeCompile = () => void called++;
    detail(one);
    expect(one.customProgramCacheKey()).not.toBe(plain.customProgramCacheKey());
    const shader = { uniforms: {}, vertexShader: '', fragmentShader: THREE.ShaderLib.physical.fragmentShader };
    one.onBeforeCompile(shader as never, renderer);
    expect(called).toBe(1);
    expect(shader.fragmentShader).toContain('detailPatch');
    expect(() => detail(new THREE.MeshBasicMaterial() as never)).toThrow(/MeshStandardMaterial/);
  });
});

it('keeps the licence of FSR', () => expect(readFileSync(new URL('../THIRD-PARTY.md', import.meta.url), 'utf8')).toContain('Copyright (c) 2021 Advanced Micro Devices'));
