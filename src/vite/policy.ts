/** The headers a built game is served with, in the format of Cloudflare's _headers file. */
import { createHash } from 'node:crypto';

/** Fingerprints of the scripts written in the page itself. No other inline script may run. */
export const scriptHashes = (html: string): string[] =>
  [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);

export function headersFor({ scripts, party, connect, base, assets }: { scripts: string[]; party: boolean; connect: string[]; base: string; assets: string }): string {
  const root = base.startsWith('/') ? base : '/';
  const policy = [
    "default-src 'none'",
    // WebAssembly counts as script, and the shape simplifier is made of it.
    ["script-src 'self' 'wasm-unsafe-eval'", ...scripts].join(' '),
    "worker-src 'self' blob:",
    // Menus put their stylesheet into the page and set styles from code.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    ["connect-src 'self' data: blob:", ...connect].join(' '),
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  const never = ['camera', 'geolocation', 'payment', 'usb', 'midi', 'display-capture'];
  if (!party) never.unshift('microphone');
  return `${root}*
  Content-Security-Policy: ${policy}
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: same-origin
  Permissions-Policy: ${never.map((name) => `${name}=()`).join(', ')}${party ? ', microphone=(self)' : ''}
  Cross-Origin-Opener-Policy: same-origin
${root}${assets}/*
  Cache-Control: public, max-age=31536000, immutable
`;
}

export interface HeaderRule { test(path: string): boolean; headers: [string, string][] }

/** Reads such a file back, for `vite preview`. */
export function readHeaders(text: string): HeaderRule[] {
  const rules: HeaderRule[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      const shape = new RegExp(`^${line.trim().split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
      rules.push({ test: (path) => shape.test(path), headers: [] });
    } else {
      const at = line.indexOf(':');
      if (at > 0) rules.at(-1)?.headers.push([line.slice(0, at).trim(), line.slice(at + 1).trim()]);
    }
  }
  return rules;
}
