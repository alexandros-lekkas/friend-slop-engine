/** What kind of machine this is, from what the browser says about itself. */
import type { Level } from './quality.ts';

type Nav = { userAgent?: string; maxTouchPoints?: number; userAgentData?: { mobile?: boolean }; deviceMemory?: number; hardwareConcurrency?: number };
export type Device = 'phone' | 'tablet' | 'desktop';

/**
 * iPads say they are Macs, but no Mac has a touch screen. Chrome on a Mac says that it is not mobile; no iPad browser says anything there.
 */
export function deviceOf(nav: Nav | undefined): Device {
  const ua = nav?.userAgent ?? '';
  const mobile = nav?.userAgentData?.mobile;
  if (mobile || /iPhone|iPod|Android.*Mobile/i.test(ua)) return 'phone';
  if (/iPad|Tablet(?! PC)|Silk|Kindle|Android/i.test(ua) || (/Macintosh/.test(ua) && (nav?.maxTouchPoints ?? 0) > 1 && mobile !== false)) return 'tablet';
  return 'desktop';
}

/**
 * The most a machine starts on before it has been measured. Tablets and phones close a page that holds too much, however fast they are.
 * iPhones do not say how much memory they have, but all with 2 GB stop at iOS 16.
 */
export function capOf(nav: Nav | undefined): Level {
  const memory = nav?.deviceMemory ?? 8;
  const cores = nav?.hardwareConcurrency ?? 8;
  const ios = Number(nav?.userAgent?.match(/iPhone OS (\d+)_/)?.[1] ?? 99);
  if (memory <= 2 || cores <= 2 || ios <= 16) return 'low';
  return deviceOf(nav) === 'tablet' || memory <= 4 || cores <= 4 ? 'medium' : 'high';
}

/** Drawn by the processor: the browser has no graphics card, or may not use it. */
const SOFT = /swiftshader|llvmpipe|softpipe|basic render|software/i;
/** Cards by name, first match wins. What is not here is judged by its speed alone. */
const CARDS: [RegExp, Level][] = [
  [SOFT, 'low'],
  // Firefox only names families: "Intel(R) HD Graphics, or similar".
  [/intel.*\barc\b/i, 'medium'], [/iris.*xe|iris.*plus|iris.*pro/i, 'medium'], [/intel/i, 'low'],
  [/geforce.*(rtx|gtx 1[0-9]|gtx 9[5-9]|gtx [2-9]0{2}\b)|quadro rtx|rtx a?\d/i, 'high'], [/nvidia|geforce|quadro/i, 'medium'],
  [/radeon.*(rx|pro [5w]|vii)|radeon r9/i, 'high'], [/radeon.*(vega (6|7|8|9|1\d)|[67][6-9]0m|8[4-9]0m)/i, 'medium'], [/radeon.*(r[2-7]|hd|vega 3)/i, 'low'], [/radeon|amd/i, 'medium'],
  [/apple/i, 'high'],
  [/adreno.*\b([2-5]\d\d|6[01]\d)\b/i, 'low'], [/adreno.*\b6[2-4]\d\b/i, 'medium'], [/adreno/i, 'high'],
  [/mali-(4|t|g3|g5|g61)/i, 'low'], [/mali-g(6|7[1-7])/i, 'medium'], [/mali|immortalis|xclipse/i, 'high'], [/powervr|videocore/i, 'low'],
];
export const levelOf = (card: string): Level | undefined => CARDS.find(([name]) => name.test(card))?.[1];

/**
 * The card's name, and how many million pixels of a small heavy picture it fills in a millisecond: drawn over and over until that
 * takes long enough to be timed. 0 if it cannot be told. Takes about 60 ms, so it is done once per browser, not on every visit.
 */
export function probe(): { card: string; speed: number } {
  const SIDE = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE;
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false, powerPreference: 'high-performance' });
  if (!gl) return { card: '', speed: 0 };
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const card = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  const program = gl.createProgram();
  for (const [kind, code] of [
    [gl.VERTEX_SHADER, '#version 300 es\nvoid main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0); }'],
    [gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float; out vec4 c; void main() { vec3 p = gl_FragCoord.xyx * 0.01; for (int i = 0; i < 48; i++) p = fract(p * 1.3 + dot(p, p.yzx + 19.2)); c = vec4(p, 1.0); }'],
  ] as const) {
    const s = gl.createShader(kind)!;
    gl.shaderSource(s, code);
    gl.compileShader(s);
    gl.attachShader(program, s);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  const pixel = new Uint8Array(4);
  const draw = (n: number) => {
    const start = performance.now();
    for (let i = 0; i < n; i++) gl.drawArrays(gl.TRIANGLES, 0, 3);
    // Asking for a pixel waits until the card is done.
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return performance.now() - start;
  };
  draw(1);
  let speed = 0;
  // Many cards sleep and need a few milliseconds to wake, and the page is busy opening: the best run counts.
  const until = performance.now() + 60;
  for (let n = 4, long = 0; n <= 2048 && long < 2 && performance.now() < until;) {
    const ms = draw(n);
    if (ms >= 2) speed = Math.max(speed, (n * SIDE * SIDE) / 1e6 / ms);
    if (ms < 7) n *= 2;
    else long++;
  }
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return { card, speed };
}
