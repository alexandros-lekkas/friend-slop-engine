// Names on a leaderboard. A small filter, not a moderation system: common English and Greek obscenities and slurs, after undoing accents,
// letters written as digits, and spacing. Substrings for words that rarely sit inside innocent ones; whole words for short ones that do (class, grape).
const PART = ['fuck', 'fuk', 'phuck', 'phuk', 'shit', 'cunt', 'nigg', 'fagg', 'faggot', 'retard', 'whore', 'slut', 'bitch', 'nazi', 'hitler', 'kike',
  'wank', 'twat', 'pussy', 'porn', 'penis', 'vagina', 'dildo', 'malak', 'poutan', 'gamis', 'gamot', 'gamw', 'poust', 'kariol', 'arxid', 'skata',
  'μαλακ', 'πουταν', 'γαμησ', 'γαμω', 'πουστ', 'σκατ', 'αρχιδ', 'καριολ', 'μουνι'];
const WORD = ['ass', 'arse', 'fag', 'cum', 'sex', 'tit', 'tits', 'kkk', 'dick', 'cock', 'rape', 'spic', 'chink', 'hoe', 'mouni', 'gamo'];
const LEET: Record<string, string> = { 0: 'o', 1: 'i', '!': 'i', 3: 'e', 4: 'a', '@': 'a', 5: 's', $: 's', 7: 't', 8: 'b', 9: 'g' };
const squeeze = (s: string) => s.replace(/(.)\1+/gu, '$1');

export function rude(name: string): boolean {
  const plain = name.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[0-9!@$]/g, (c) => LEET[c] ?? c);
  const words = plain.split(/[^\p{L}]+/u).filter(Boolean), joined = words.join(''), squeezed = squeeze(joined);
  return PART.some((w) => joined.includes(w) || squeezed.includes(squeeze(w))) || words.some((w) => WORD.includes(w) || WORD.includes(squeeze(w)));
}
/** One line of 2 to 16 letters, digits, spaces and . _ ' -, starting with a letter or digit. The name to store, or nothing. */
export function cleanName(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 64 || /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(raw)) return undefined;
  const name = raw.normalize('NFKC').trim().replace(/\s+/gu, ' '), n = [...name].length;
  return n < 2 || n > 16 || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._'-]*$/u.test(name) || rude(name) ? undefined : name;
}
/** One place per name, however it is written. */
export const nameKey = (name: string): string => name.normalize('NFKC').toLowerCase();
