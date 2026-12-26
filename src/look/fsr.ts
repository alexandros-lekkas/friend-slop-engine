/**
 * AMD FidelityFX Super Resolution 1.0, adapted to WebGL 2: a smaller picture made larger along its edges (EASU), then sharpened (RCAS).
 * It works on finished screen colours. Copyright (c) 2021 Advanced Micro Devices, Inc., MIT licence, full text in THIRD-PARTY.md.
 */
const READ = /* glsl */ `
uniform sampler2D source;
varying vec2 uv0;
// textureGather is not in GLSL ES 3.00.
vec3 look(ivec2 p) { return texelFetch(source, clamp(p, ivec2(0), textureSize(source, 0) - 1), 0).rgb; }`;

export const EASU = /* glsl */ `${READ}
float luma(vec3 c) { return dot(c, vec3(0.5, 1.0, 0.5)); }
void edge(inout vec2 dir, inout float strength, float weight, vec3 up, vec3 left, vec3 center, vec3 right, vec3 down) {
  vec2 lo = vec2(luma(left), luma(up)), hi = vec2(luma(right), luma(down));
  float mid = luma(center);
  vec2 gradient = hi - lo, contrast = max(abs(hi - mid), abs(lo - mid));
  vec2 span = min(vec2(1.0), abs(gradient) / max(contrast, vec2(0.00001)));
  dir += weight * gradient;
  strength += weight * dot(span, span);
}
void main() {
  vec2 p = uv0 * vec2(textureSize(source, 0)) - 0.5, f = fract(p);
  ivec2 base = ivec2(floor(p));
  const ivec2 offsets[12] = ivec2[12](ivec2(0, -1), ivec2(1, -1), ivec2(-1, 0), ivec2(0, 0), ivec2(1, 0), ivec2(2, 0), ivec2(-1, 1), ivec2(0, 1), ivec2(1, 1), ivec2(2, 1), ivec2(0, 2), ivec2(1, 2));
  vec3 c[12];
  for (int i = 0; i < 12; i++) c[i] = look(base + offsets[i]);
  vec2 dir = vec2(0.0);
  float strength = 0.0;
  edge(dir, strength, (1.0 - f.x) * (1.0 - f.y), c[0], c[2], c[3], c[4], c[7]);
  edge(dir, strength, f.x * (1.0 - f.y), c[1], c[3], c[4], c[5], c[8]);
  edge(dir, strength, (1.0 - f.x) * f.y, c[3], c[6], c[7], c[8], c[10]);
  edge(dir, strength, f.x * f.y, c[4], c[7], c[8], c[9], c[11]);
  dir = dot(dir, dir) < 1.0 / 32768.0 ? vec2(1.0, 0.0) : normalize(dir);
  strength *= 0.25 * strength;
  vec2 axes = mix(vec2(1.0), vec2(1.0 / max(abs(dir.x), abs(dir.y)), 0.5), strength);
  float lobe = mix(0.5, 0.21, strength);
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 12; i++) {
    vec2 v = vec2(offsets[i]) - f, d = axes * vec2(dot(dir, v), dot(vec2(-dir.y, dir.x), v));
    float d2 = min(dot(d, d), 1.0 / lobe), a = lobe * d2 - 1.0, b = 0.4 * d2 - 1.0;
    sum += vec4(c[i], 1.0) * (a * a * (1.5625 * b * b - 0.5625));
  }
  vec3 lo = min(min(c[3], c[4]), min(c[7], c[8])), hi = max(max(c[3], c[4]), max(c[7], c[8]));
  gl_FragColor = vec4(clamp(sum.rgb / max(sum.a, 0.0001), lo, hi), 1.0);
}`;

export const RCAS = /* glsl */ `${READ}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 c = look(p), n = look(p + ivec2(0, 1)), s = look(p - ivec2(0, 1)), e = look(p + ivec2(1, 0)), w = look(p - ivec2(1, 0));
  vec3 lo = min(min(n, s), min(e, w)), hi = max(max(n, s), max(e, w));
  vec3 limit = min(min(lo, c) / max(hi, vec3(0.0001)), (1.0 - max(hi, c)) / max(1.0 - lo, vec3(0.0001)));
  float lobe = -0.72 * min(0.1875, 0.25 * min(limit.x, min(limit.y, limit.z)));
  gl_FragColor = vec4((c + lobe * (n + s + e + w)) / (1.0 + 4.0 * lobe), 1.0);
}`;
