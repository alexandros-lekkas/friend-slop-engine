/** Codes and names, for the browser and the referee alike. */

/** No I and no O: people read these out loud. */
export const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const CODE = /^[A-HJ-NP-Z]{5}$/;

export function newCode(): string {
  // 240 = 10 * 24, so every letter is equally likely.
  let code = '';
  while (code.length < 5) for (const n of crypto.getRandomValues(new Uint8Array(8))) if (n < 240 && code.length < 5) code += LETTERS[n % 24];
  return code;
}
/** What somebody typed or pasted, as far as it can be a code. While typing it is shorter than five. */
export const cleanCode = (raw: string): string => raw.toUpperCase().replace(/[^A-HJ-NP-Z]/g, '').slice(0, 5);
export const isCode = (code: unknown): code is string => typeof code === 'string' && CODE.test(code);
/** A name as others may see it: one line, no control characters, no direction marks, 14 characters. */
export const cleanName = (raw: unknown): string =>
  [...(typeof raw === 'string' ? raw.slice(0, 200) : '').replace(/[\s\p{C}]+/gu, ' ').trim()].slice(0, 14).join('').trim() || 'Nobody';
