/**
 * Password and passphrase generation, and the strength each carries.
 *
 * Pure functions over `crypto.getRandomValues`, so the vault form and the
 * tests share one implementation. Every number here is exact for the
 * construction below rather than an estimate: the bits shown in the
 * generator are the log of how many distinct outputs the same settings can
 * produce, each equally likely.
 */

/**
 * Ambiguous characters (0, O, o, l, 1, I) are left out of every set, and the
 * symbols are the five that survive the widest share of restrictive site
 * rules: no dead keys (^ ~), HTML/URL hazards (& % ? = +), regex dashes (-),
 * brackets, pipes, quotes, semicolons or angle brackets.
 */
export const CHAR_SETS = {
  lowercase: 'abcdefghijkmnpqrstuvwxyz',
  uppercase: 'ABCDEFGHJKLMNPQRSTUVWXYZ',
  digits: '23456789',
  symbols: '!@#$*',
} as const;

const FULL_CHAR_SETS = {
  lowercase: 'abcdefghijklmnopqrstuvwxyz',
  uppercase: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digits: '0123456789',
} as const;

export const AMBIGUOUS_CHARS = '0Ool1I';

export const PASSWORD_LENGTH = { min: 4, max: 128 } as const;
export const CUSTOM_CHARS_MAX = 64;
export const PASSPHRASE_WORDS = { min: 3, max: 20 } as const;
export const USERNAME_WORDS = { min: 1, max: 4 } as const;
/** The most digits, and the most symbols, a password or passphrase is asked to carry. */
export const EXACT_COUNT_MAX = 9;
export const USERNAME_ALIAS_MAX = 254;

export const SEPARATORS = ['-', '.', '_', ' '] as const;
type Separator = (typeof SEPARATORS)[number];

export const PASSPHRASE_CAPITALIZE_MODES = ['none', 'random', 'one', 'all', 'upper'] as const;
export type PassphraseCapitalize = (typeof PASSPHRASE_CAPITALIZE_MODES)[number];

const PASSPHRASE_WORDLIST_LANGS = [
  'auto',
  'en',
  'es',
  'fr',
  'it',
  'pt',
  'cs',
  'ja',
  'ko',
  'zh-CN',
  'zh-TW',
] as const;
export type PassphraseWordlistLang = (typeof PASSPHRASE_WORDLIST_LANGS)[number];

export const USERNAME_SEPARATORS = ['-', '_', '.', ' ', ''] as const;
type UsernameSeparator = (typeof USERNAME_SEPARATORS)[number];
type UsernameKind = 'words' | 'alias';
type AliasStyle = 'plus' | 'catchall';
export type GeneratorTab = 'password' | 'passphrase' | 'username' | 'alias';

export interface PasswordOptions {
  length: number;
  lowercase: boolean;
  uppercase: boolean;
  numbers: boolean;
  symbols: boolean;
  /** Default true. Removes `0 O o l 1 I` unless generating a digits-only PIN (where 0 and 1 are unambiguous). */
  avoidAmbiguous?: boolean;
  /** Characters stripped from every active set and from `includeChars` (ignored in PIN mode). */
  excludeChars?: string;
  /** Extra characters merged into their matching enabled group (`a-z`, `A-Z`, `0-9`, `Symbols`; whitespace ignored, ignored in PIN mode). */
  includeChars?: string;
}

export interface PassphraseOptions {
  words: number;
  separator: Separator;
  /** Capitalize mode: `'none'`, `'one'` (one random word), `'all'` (Title Case every word),
   *  `'upper'` (ALL UPPERCASE every word), or `'random'` (each word randomly lowercase, Title Case, or UPPERCASE).
   *  Booleans stay accepted for existing callers (`true` = `'one'`, `false` = `'none'`). */
  capitalize: boolean | PassphraseCapitalize;
  /** Exact count of digits (0..EXACT_COUNT_MAX); boolean kept for compat (`true` = 1, `false` = 0). */
  number: boolean | number;
  /** Exact count of symbols (0..EXACT_COUNT_MAX); boolean kept for compat (`true` = 1, `false` = 0). */
  symbol: boolean | number;
}

export interface UsernameOptions {
  kind: UsernameKind;
  words: number;
  separator: UsernameSeparator;
  capitalize: boolean;
  number: boolean;
  symbol: boolean;
  aliasStyle: AliasStyle;
  aliasEmail: string;
  aliasDomain: string;
  aliasUseSite?: boolean;
  aliasRandom: boolean;
}

/**
 * A uniform integer in [0, n). Rejection rather than a modulo: 2^32 is not
 * a multiple of most set sizes, and the remainder favours the low end of
 * the set by a hair on every draw.
 */
export function randomIndex(n: number): number {
  if (!Number.isSafeInteger(n) || n > 0x1_0000_0000) throw new RangeError('Invalid random bound');
  if (n <= 1) return 0;
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  const draw = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(draw);
    if (draw[0]! < limit) return draw[0]! % n;
  }
}

function pick(chars: string): string {
  return chars.charAt(randomIndex(chars.length));
}

function pickChar(chars: readonly string[]): string {
  return chars[randomIndex(chars.length)]!;
}

/** True when only digits are enabled (PIN mode). */
export function isPinOptions(o: Pick<PasswordOptions, 'lowercase' | 'uppercase' | 'numbers' | 'symbols'>): boolean {
  return !o.lowercase && !o.uppercase && o.numbers && !o.symbols;
}

export type PasswordCharClass = 'upper' | 'digit' | 'symbol' | 'plain';

const CHAR_DIGIT = /\p{Nd}/u;
const CHAR_UPPER = /\p{Lu}|\p{Lt}/u;
const CHAR_LETTER = /\p{L}|\p{M}/u;

/**
 * Classify a character for both password syntax coloring (`PasswordText.tsx`)
 * and generator group toggles: a letter whose script has no case of its own
 * (Chinese, Japanese, Korean, Thai, Hebrew) is plain text, not a symbol.
 */
export function passwordCharClass(ch: string): PasswordCharClass {
  if (CHAR_DIGIT.test(ch)) return 'digit';
  if (CHAR_UPPER.test(ch)) return 'upper';
  if (CHAR_LETTER.test(ch)) return 'plain';
  return 'symbol';
}

export type CharGroup = 'lowercase' | 'uppercase' | 'numbers' | 'symbols';
/** In the order the Characters chips show them. */
const CHAR_GROUPS: readonly CharGroup[] = ['uppercase', 'lowercase', 'numbers', 'symbols'];

const CLASS_TO_GROUP: Record<PasswordCharClass, CharGroup> = {
  digit: 'numbers',
  upper: 'uppercase',
  plain: 'lowercase',
  symbol: 'symbols',
};

function classifyPasswordChar(ch: string): CharGroup {
  return CLASS_TO_GROUP[passwordCharClass(ch)];
}

/**
 * The characters a person typed, one per visible character: an emoji built
 * from several code points (a family, a flag, a heart with its style mark)
 * stays whole, so no invisible joiner lands in a password on its own.
 */
function typedChars(s: string): string[] {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s), (x) => x.segment);
  }
  return Array.from(s);
}

function uniqueCharList(chars: Iterable<string>): string[] {
  return Array.from(new Set(chars));
}

function filterCharList(chars: string, excluded: ReadonlySet<string>): string[] {
  const list = Array.from(chars);
  return excluded.size === 0 ? list : list.filter((c) => !excluded.has(c));
}

/**
 * Custom characters from `includeChars` that are currently active: empty in
 * PIN mode, whitespace stripped, explicit `excludeChars` removed, and filtered
 * to only the character groups whose toggle is enabled.
 */
export function activeIncludeChars(o: PasswordOptions): string {
  if (isPinOptions(o)) return '';
  const excluded = new Set(typedChars(o.excludeChars ?? ''));
  const enabled: Record<CharGroup, boolean> = {
    lowercase: o.lowercase,
    uppercase: o.uppercase,
    numbers: o.numbers,
    symbols: o.symbols,
  };
  const out: string[] = [];
  const seen = new Set<string>();
  for (const c of typedChars(o.includeChars ?? '')) {
    if (/\s/.test(c) || excluded.has(c) || seen.has(c)) continue;
    if (!enabled[classifyPasswordChar(c)]) continue;
    seen.add(c);
    out.push(c);
  }
  return out.join('');
}

/**
 * Resolve the active disjoint character groups and the combined fill pool for
 * a password.
 *
 * - PIN mode (`0-9` only) always uses the full `0-9` digit set and ignores
 *   `avoidAmbiguous`, `excludeChars`, and `includeChars`, so saved Advanced
 *   filters stay intact for passwords without breaking PINs.
 * - Otherwise, each character in `includeChars` joins its matching enabled
 *   group (`a-z`, `A-Z`, `0-9`, or `Symbols`) so turning a group off turns off
 *   custom characters of that class too, and turning a group on combines base
 *   and custom characters into one unified pool.
 * - Explicit `excludeChars` always win over both base sets and `includeChars`.
 */
function resolvePasswordPools(o: PasswordOptions): { groups: string[][]; combined: string[]; emptied: CharGroup[] } {
  if (isPinOptions(o)) {
    const digits = Array.from(FULL_CHAR_SETS.digits);
    return { groups: [digits], combined: digits, emptied: [] };
  }

  const avoidAmbiguous = o.avoidAmbiguous !== false;
  const excluded = new Set(typedChars(o.excludeChars ?? ''));
  const extraByGroup: Record<CharGroup, string[]> = {
    lowercase: [],
    uppercase: [],
    numbers: [],
    symbols: [],
  };
  for (const c of typedChars(o.includeChars ?? '')) {
    if (/\s/.test(c) || excluded.has(c)) continue;
    extraByGroup[classifyPasswordChar(c)].push(c);
  }

  // Defensive fallback when every group toggle is off.
  if (!o.lowercase && !o.uppercase && !o.numbers && !o.symbols) {
    const fallback = filterCharList(avoidAmbiguous ? CHAR_SETS.lowercase : FULL_CHAR_SETS.lowercase, excluded);
    return { groups: fallback.length > 0 ? [fallback] : [], combined: fallback, emptied: [] };
  }

  const base: Record<CharGroup, string> = {
    lowercase: avoidAmbiguous ? CHAR_SETS.lowercase : FULL_CHAR_SETS.lowercase,
    uppercase: avoidAmbiguous ? CHAR_SETS.uppercase : FULL_CHAR_SETS.uppercase,
    numbers: avoidAmbiguous ? CHAR_SETS.digits : FULL_CHAR_SETS.digits,
    symbols: CHAR_SETS.symbols,
  };
  const groups: string[][] = [];
  const emptied: CharGroup[] = [];
  for (const key of CHAR_GROUPS) {
    if (!o[key]) continue;
    const pool = uniqueCharList([...filterCharList(base[key], excluded), ...extraByGroup[key]]);
    if (pool.length > 0) groups.push(pool);
    else emptied.push(key);
  }
  const combined = uniqueCharList(groups.flat());
  return { groups, combined, emptied };
}

/**
 * The switched-on groups that Do not include has emptied: their chip stays
 * on, but none of their characters can appear, so the generator says so.
 */
export function emptiedGroups(o: PasswordOptions): CharGroup[] {
  return resolvePasswordPools(o).emptied;
}

/**
 * The Also choose from characters that sit idle because their group is off
 * (a symbol while Symbols is off), with the groups that would use them.
 */
export function idleIncludeChars(o: PasswordOptions): { chars: string; groups: CharGroup[] } {
  if (isPinOptions(o)) return { chars: '', groups: [] };
  const excluded = new Set(typedChars(o.excludeChars ?? ''));
  const chars: string[] = [];
  const groups = new Set<CharGroup>();
  for (const c of uniqueCharList(typedChars(o.includeChars ?? ''))) {
    if (/\s/.test(c) || excluded.has(c)) continue;
    const g = classifyPasswordChar(c);
    if (o[g]) continue;
    chars.push(c);
    groups.add(g);
  }
  return { chars: chars.join(''), groups: CHAR_GROUPS.filter((g) => groups.has(g)) };
}

function randomRank(count: bigint): bigint {
  if (count <= 0x1_0000_0000n) return BigInt(randomIndex(Number(count)));
  const bits = (count - 1n).toString(2).length;
  const words = new Uint32Array(Math.ceil(bits / 32));
  for (;;) {
    crypto.getRandomValues(words);
    let rank = BigInt(words[0]! >>> (words.length * 32 - bits));
    for (let i = 1; i < words.length; i++) rank = (rank << 32n) | BigInt(words[i]!);
    if (rank < count) return rank;
  }
}

/** Count valid suffixes by missing group mask. Each password gets one rank,
 * even when filters leave a required group with a single character.
 */
export function generatePassword(o: PasswordOptions): string {
  const n = Math.max(0, Math.round(o.length));
  const { groups, combined } = resolvePasswordPools(o);
  if (!n || !combined.length) return '';
  if (groups.length === 1) return Array.from({ length: n }, () => pickChar(combined)).join('');
  if (n > groups.length) {
    // A single uniform attempt usually suffices. Count suffixes only on a miss.
    const draw = Array.from({ length: n }, () => pickChar(combined));
    if (groups.every((group) => group.some((ch) => draw.includes(ch)))) return draw.join('');
  }
  const active = groups.slice(0, n);
  let missing = (1 << active.length) - 1;
  const counts: bigint[][] = [Array<bigint>(missing + 1).fill(0n)];
  counts[0]![0] = 1n;
  for (let left = 1; left <= n; left++) {
    const prev = counts[left - 1]!;
    counts.push(prev.map((_, mask) => active.reduce((sum, group, i) =>
      sum + BigInt(group.length) * prev[mask & ~(1 << i)]!, 0n)));
  }

  let rank = randomRank(counts[n]![missing]!);
  let result = '';
  for (let left = n - 1; left >= 0; left--) {
    for (const [i, group] of active.entries()) {
      const next = missing & ~(1 << i);
      const suffixes = counts[left]![next]!;
      const size = BigInt(group.length) * suffixes;
      if (rank < size) {
        result += group[Number(rank / suffixes)]!;
        rank %= suffixes;
        missing = next;
        break;
      }
      rank -= size;
    }
  }
  return result;
}

function normCap(c: boolean | PassphraseCapitalize): PassphraseCapitalize {
  if (c === true) return 'one';
  if (c === false) return 'none';
  return c;
}

function normCount(v: boolean | number): number {
  if (v === true) return 1;
  if (v === false) return 0;
  return Math.min(EXACT_COUNT_MAX, Math.max(0, Math.round(v)));
}

/**
 * Uniformly sample a non-negative integer tuple `(k_0, ..., k_{buckets-1})`
 * summing to `count` (stars and bars): every composition is equally likely,
 * giving exactly `C(count + buckets - 1, count)` outcomes.
 */
function distributeAcrossWords(count: number, buckets: number): number[] {
  const out = Array.from({ length: buckets }, () => 0);
  if (count <= 0 || buckets <= 0) return out;
  if (buckets === 1) { out[0] = count; return out; }
  const total = count + buckets - 1;
  const pool = Array.from({ length: total }, (_, i) => i);
  for (let i = 0; i < buckets - 1; i++) {
    const j = i + randomIndex(total - i);
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  const dividers = pool.slice(0, buckets - 1).sort((a, b) => a - b);
  let prev = -1;
  for (let i = 0; i < buckets - 1; i++) {
    out[i] = dividers[i]! - prev - 1;
    prev = dividers[i]!;
  }
  out[buckets - 1] = total - prev - 1;
  return out;
}

/**
 * Words drawn with replacement, then optional capitalization (`one` random
 * word or `all` words) and exact counts of digits and symbols distributed
 * uniformly across words (stars and bars), so every distinct output is
 * equally likely and `passphraseBits` stays exact.
 */
export function generatePassphrase(o: PassphraseOptions, list: readonly string[]): string {
  const words: string[] = [];
  for (let i = 0; i < o.words; i++) words.push(list[randomIndex(list.length)]!);
  const cap = normCap(o.capitalize);
  if (cap === 'one' && words.length > 0) {
    const i = randomIndex(words.length);
    words[i] = words[i]!.charAt(0).toUpperCase() + words[i]!.slice(1);
  } else if (cap === 'all') {
    for (let i = 0; i < words.length; i++) {
      words[i] = words[i]!.charAt(0).toUpperCase() + words[i]!.slice(1);
    }
  } else if (cap === 'upper') {
    for (let i = 0; i < words.length; i++) {
      words[i] = words[i]!.toUpperCase();
    }
  } else if (cap === 'random') {
    for (let i = 0; i < words.length; i++) {
      const style = randomIndex(3);
      if (style === 1) words[i] = words[i]!.charAt(0).toUpperCase() + words[i]!.slice(1);
      else if (style === 2) words[i] = words[i]!.toUpperCase();
    }
  }
  const digits = normCount(o.number);
  if (digits > 0 && words.length > 0) {
    const perWord = distributeAcrossWords(digits, words.length);
    for (let i = 0; i < words.length; i++) {
      for (let k = 0; k < perWord[i]!; k++) words[i] += pick(CHAR_SETS.digits);
    }
  }
  const symbols = normCount(o.symbol);
  if (symbols > 0 && words.length > 0) {
    const perWord = distributeAcrossWords(symbols, words.length);
    for (let i = 0; i < words.length; i++) {
      for (let k = 0; k < perWord[i]!; k++) words[i] += pick(CHAR_SETS.symbols);
    }
  }
  return words.join(o.separator);
}

function log2Factorial(n: number): number {
  let sum = 0;
  for (let i = 2; i <= n; i++) sum += Math.log2(i);
  return sum;
}

function log2Choose(n: number, k: number): number {
  if (k <= 0 || k >= n) return 0;
  return log2Factorial(n) - log2Factorial(k) - log2Factorial(n - k);
}

/**
 * log2 of the distinct passwords the options can produce: length `n` drawn
 * from `combined` (size `N`) subject to hitting each disjoint active group at
 * least once, computed exactly via inclusion-exclusion in ratio form so large
 * `n` never overflows IEEE 754 doubles.
 */
export function passwordBits(o: PasswordOptions): number {
  const n = Math.max(0, Math.round(o.length));
  const { groups, combined } = resolvePasswordPools(o);
  const N = combined.length;
  if (n === 0 || N <= 1) return 0;
  if (groups.length <= 1) return n * Math.log2(N);
  if (n < groups.length) return groups.slice(0, n).reduce((bits, g) => bits + Math.log2(g.length), log2Factorial(n));
  let ratio = 1;
  const maskMax = 1 << groups.length;
  for (let mask = 1; mask < maskMax; mask++) {
    let omit = 0;
    let count = 0;
    for (let i = 0; i < groups.length; i++) {
      if (mask & (1 << i)) {
        omit += groups[i]!.length;
        count++;
      }
    }
    const term = Math.pow((N - omit) / N, n);
    ratio += count % 2 === 1 ? -term : term;
  }
  return Math.max(0, n * Math.log2(N) + (ratio > 0 ? Math.log2(ratio) : 0));
}

/** False for the Japanese, Korean and Chinese lists: their words have no
 *  capitals, so every Capitalize mode gives the same passphrase. */
export function wordListHasCase(list: readonly string[]): boolean {
  return list.every((w) => w.charAt(0).toUpperCase() !== w.charAt(0));
}

/**
 * log2 of the distinct passphrases the options can produce from `list`.
 * `capitalize: 'one'` multiplies by word count and `'random'` by 3 per word
 * (`'all'` and `'upper'` are deterministic), but only for a list whose words
 * capitalization changes: the Japanese, Korean and Chinese lists have no
 * case, so every mode gives the same outputs as `'none'`. `d` digits and
 * `s` symbols each distribute via stars and bars (`C(k + w - 1, k)`) times
 * their character-set choices.
 */
export function passphraseBits(o: PassphraseOptions, list: readonly string[]): number {
  let bits = o.words * Math.log2(list.length);
  const cap = wordListHasCase(list) ? normCap(o.capitalize) : 'none';
  if (cap === 'one') bits += Math.log2(o.words);
  else if (cap === 'random') bits += o.words * Math.log2(3);
  const d = normCount(o.number);
  const s = normCount(o.symbol);
  if (d > 0) bits += log2Choose(d + o.words - 1, d) + d * Math.log2(CHAR_SETS.digits.length);
  if (s > 0) bits += log2Choose(s + o.words - 1, s) + s * Math.log2(CHAR_SETS.symbols.length);
  return bits;
}

export type Strength = 'weak' | 'fair' | 'strong' | 'veryStrong';

/**
 * Four tiers, one per segment of the meter, read against an offline attack
 * at ten billion guesses a second, the pessimistic case for a leaked fast
 * hash: under 40 bits falls in minutes, 40 to 59 in hours to days, 60 and
 * up takes years, 90 and up outlasts everything. No online attack reaches
 * the second tier, so a vault login is strong from 60.
 */
export function strengthOf(bits: number): Strength {
  if (bits < 40) return 'weak';
  if (bits < 60) return 'fair';
  if (bits < 90) return 'strong';
  return 'veryStrong';
}

/** The generator's remembered options, in the synced settings and in the
 *  browser extension's own storage. */
export interface PwGen {
  length: number;
  lowercase: boolean;
  uppercase: boolean;
  numbers: boolean;
  symbols: boolean;
  avoidAmbiguous: boolean;
  excludeChars: string;
  includeChars: string;
  mode: 'password' | 'passphrase';
  words: number;
  separator: (typeof SEPARATORS)[number];
  capitalize: boolean;
  addNumber: boolean;
  addSymbol: boolean;
  passphraseCapitalize: PassphraseCapitalize;
  passphraseNumbers: number;
  passphraseSymbols: number;
  passphraseLanguage: PassphraseWordlistLang;
  usernameKind: UsernameKind;
  usernameWords: number;
  usernameSeparator: UsernameSeparator;
  usernameCapitalize: boolean;
  usernameNumber: boolean;
  usernameSymbol: boolean;
  aliasStyle: AliasStyle;
  aliasEmail: string;
  aliasDomain: string;
  aliasUseSite: boolean;
  aliasRandom: boolean;
}

export function defaultPwGen(): PwGen {
  return {
    length: 20,
    lowercase: true,
    uppercase: true,
    numbers: true,
    symbols: true,
    avoidAmbiguous: true,
    excludeChars: '',
    includeChars: '',
    mode: 'password',
    words: 5,
    separator: '-',
    capitalize: true,
    addNumber: true,
    addSymbol: false,
    passphraseCapitalize: 'one',
    passphraseNumbers: 1,
    passphraseSymbols: 0,
    passphraseLanguage: 'en',
    usernameKind: 'words',
    usernameWords: 2,
    usernameSeparator: '',
    usernameCapitalize: true,
    usernameNumber: true,
    usernameSymbol: false,
    aliasStyle: 'plus',
    aliasEmail: '',
    aliasDomain: '',
    aliasUseSite: true,
    aliasRandom: false,
  };
}

/** Stored options from an untrusted blob: each field that holds, the default for the rest. */
export function readPwGen(value: unknown): PwGen {
  const out = defaultPwGen();
  if (!value || typeof value !== 'object') return out;
  const pg = value as Partial<PwGen>;
  if (typeof pg.length === 'number' && Number.isInteger(pg.length) && pg.length >= PASSWORD_LENGTH.min && pg.length <= PASSWORD_LENGTH.max) out.length = pg.length;
  if (typeof pg.lowercase === 'boolean') out.lowercase = pg.lowercase;
  if (typeof pg.uppercase === 'boolean') out.uppercase = pg.uppercase;
  if (typeof pg.numbers === 'boolean') out.numbers = pg.numbers;
  if (typeof pg.symbols === 'boolean') out.symbols = pg.symbols;
  if (!out.lowercase && !out.uppercase && !out.numbers && !out.symbols) out.lowercase = true;
  if (typeof pg.avoidAmbiguous === 'boolean') out.avoidAmbiguous = pg.avoidAmbiguous;
  if (typeof pg.excludeChars === 'string') out.excludeChars = pg.excludeChars.slice(0, CUSTOM_CHARS_MAX);
  if (typeof pg.includeChars === 'string') out.includeChars = pg.includeChars.slice(0, CUSTOM_CHARS_MAX);
  // Hidden saved filters must not shrink the alphabet below 16 choices
  // (or the unfiltered groups, if smaller). Live edits and PINs stay independent.
  if (out.excludeChars && !isPinOptions(out) && resolvePasswordPools(out).combined.length < 16) out.excludeChars = '';
  if (pg.mode === 'password' || pg.mode === 'passphrase') out.mode = pg.mode;
  if (typeof pg.words === 'number' && Number.isInteger(pg.words) && pg.words >= PASSPHRASE_WORDS.min && pg.words <= PASSPHRASE_WORDS.max) out.words = pg.words;
  if (SEPARATORS.includes(pg.separator as PwGen['separator'])) out.separator = pg.separator as PwGen['separator'];
  if (typeof pg.capitalize === 'boolean') out.capitalize = pg.capitalize;
  if (typeof pg.addNumber === 'boolean') out.addNumber = pg.addNumber;
  if (typeof pg.addSymbol === 'boolean') out.addSymbol = pg.addSymbol;
  if (PASSPHRASE_CAPITALIZE_MODES.includes(pg.passphraseCapitalize as PassphraseCapitalize)) {
    out.passphraseCapitalize = pg.passphraseCapitalize as PassphraseCapitalize;
    out.capitalize = out.passphraseCapitalize !== 'none';
  } else {
    out.passphraseCapitalize = out.capitalize ? 'one' : 'none';
  }
  if (typeof pg.passphraseNumbers === 'number' && Number.isInteger(pg.passphraseNumbers) && pg.passphraseNumbers >= 0 && pg.passphraseNumbers <= EXACT_COUNT_MAX) {
    out.passphraseNumbers = pg.passphraseNumbers;
    out.addNumber = out.passphraseNumbers > 0;
  } else {
    out.passphraseNumbers = out.addNumber ? 1 : 0;
  }
  if (typeof pg.passphraseSymbols === 'number' && Number.isInteger(pg.passphraseSymbols) && pg.passphraseSymbols >= 0 && pg.passphraseSymbols <= EXACT_COUNT_MAX) {
    out.passphraseSymbols = pg.passphraseSymbols;
    out.addSymbol = out.passphraseSymbols > 0;
  } else {
    out.passphraseSymbols = out.addSymbol ? 1 : 0;
  }
  if (PASSPHRASE_WORDLIST_LANGS.includes(pg.passphraseLanguage as PassphraseWordlistLang)) {
    out.passphraseLanguage = pg.passphraseLanguage as PassphraseWordlistLang;
  }
  if (pg.usernameKind === 'words' || pg.usernameKind === 'alias') out.usernameKind = pg.usernameKind;
  if (typeof pg.usernameWords === 'number' && Number.isInteger(pg.usernameWords) && pg.usernameWords >= USERNAME_WORDS.min && pg.usernameWords <= USERNAME_WORDS.max) out.usernameWords = pg.usernameWords;
  if (USERNAME_SEPARATORS.includes(pg.usernameSeparator as UsernameSeparator)) out.usernameSeparator = pg.usernameSeparator as UsernameSeparator;
  if (typeof pg.usernameCapitalize === 'boolean') out.usernameCapitalize = pg.usernameCapitalize;
  if (typeof pg.usernameNumber === 'boolean') out.usernameNumber = pg.usernameNumber;
  if (typeof pg.usernameSymbol === 'boolean') out.usernameSymbol = pg.usernameSymbol;
  if (pg.aliasStyle === 'plus' || pg.aliasStyle === 'catchall') out.aliasStyle = pg.aliasStyle;
  if (typeof pg.aliasEmail === 'string') out.aliasEmail = pg.aliasEmail.trim().slice(0, USERNAME_ALIAS_MAX);
  if (typeof pg.aliasDomain === 'string') out.aliasDomain = pg.aliasDomain.trim().slice(0, USERNAME_ALIAS_MAX);
  if (typeof pg.aliasUseSite === 'boolean') out.aliasUseSite = pg.aliasUseSite;
  if (typeof pg.aliasRandom === 'boolean') out.aliasRandom = pg.aliasRandom;
  return out;
}

/** The password options a remembered setting means. */
export function passwordOptions(g: PwGen): PasswordOptions {
  return {
    length: g.length,
    lowercase: g.lowercase,
    uppercase: g.uppercase,
    numbers: g.numbers,
    symbols: g.symbols,
    avoidAmbiguous: g.avoidAmbiguous,
    excludeChars: g.excludeChars,
    includeChars: g.includeChars,
  };
}

/** The passphrase options a remembered setting means. */
export function passphraseOptions(g: PwGen): PassphraseOptions {
  return {
    words: g.words,
    separator: g.separator,
    capitalize: g.passphraseCapitalize,
    number: g.passphraseNumbers,
    symbol: g.passphraseSymbols,
  };
}

/** The username options a remembered setting means. */
export function usernameOptions(g: PwGen): UsernameOptions {
  return {
    kind: g.usernameKind,
    words: g.usernameWords,
    separator: g.usernameSeparator,
    capitalize: g.usernameCapitalize,
    number: g.usernameNumber,
    symbol: g.usernameSymbol,
    aliasStyle: g.aliasStyle,
    aliasEmail: g.aliasEmail,
    aliasDomain: g.aliasDomain,
    aliasUseSite: g.aliasUseSite,
    aliasRandom: g.aliasRandom,
  };
}

const MULTI_PART_TLDS = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac', 'ne', 'or']);
const ALIAS_TAG_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Extract a short lowercase label from a URL or hostname (e.g. `https://www.netflix.com/login` -> `netflix`). */
export function extractSiteTag(hint?: string): string {
  const raw = (hint ?? '').trim();
  if (!raw) return '';
  let host = '';
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase();
  } catch {
    host = raw.toLowerCase();
  }
  // Ignore bare localhost or IP addresses.
  if (!host || host === 'localhost' || /^\d+(?:\.\d+)+$/.test(host) || host.includes(':')) return '';
  const parts = host.replace(/^www\./, '').split('.').filter(Boolean);
  let label = '';
  if (parts.length >= 3 && parts[parts.length - 1]!.length === 2 && MULTI_PART_TLDS.has(parts[parts.length - 2]!)) {
    label = parts[parts.length - 3]!;
  } else if (parts.length >= 2) {
    label = parts[parts.length - 2]!;
  } else {
    label = parts[0] ?? '';
  }
  return label.replace(/[^a-z0-9]/g, '').slice(0, 20);
}

/** Parse a base email into `local` (with any existing `+tag` stripped) and `domain`. */
export function parseAliasEmail(raw: string): { local: string; domain: string } | null {
  const s = raw.trim();
  if (!s || s.length > USERNAME_ALIAS_MAX || /\s/.test(s)) return null;
  const at = s.lastIndexOf('@');
  if (at <= 0 || at >= s.length - 1) return null;
  const localRaw = s.slice(0, at);
  const plus = localRaw.indexOf('+');
  const local = (plus >= 0 ? localRaw.slice(0, plus) : localRaw).trim();
  const domain = s.slice(at + 1).toLowerCase();
  if (!local || localRaw.includes('@') || !isMailDomain(domain)) return null;
  return { local, domain };
}

/** A mail domain: dot-separated labels of letters, digits and inner
 *  hyphens, so `gmail.com` passes and `a..com` or `site.com:8080` do not. */
function isMailDomain(domain: string): boolean {
  return /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?$/u.test(domain);
}

/** Clean and validate a catch-all domain input (e.g. `@mydomain.com` or `mydomain.com`). */
export function parseAliasDomain(raw: string): string | null {
  const cleaned = raw.trim().replace(/^@+/, '').replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
  if (!cleaned || cleaned.length > USERNAME_ALIAS_MAX || !isMailDomain(cleaned)) return null;
  return cleaned;
}

function randomTag(len: number): string {
  let out = '';
  for (let i = 0; i < len; i++) out += pick(ALIAS_TAG_CHARS);
  return out;
}

/**
 * Generate a username: either 1-4 random words (with separator, optional
 * capitalization, digits, or symbol) or an email alias (`+` plus address or
 * catch-all domain, using `siteHint` when available). Returns `''` in alias
 * mode until a valid base email or domain is provided. `rand` picks the
 * words, the number and the symbol; a persona's tests hand in their own.
 */
export function generateUsername(o: UsernameOptions, list: readonly string[], siteHint?: string, rand: (n: number) => number = randomIndex): string {
  if (o.kind === 'alias') {
    const site = o.aliasUseSite !== false ? extractSiteTag(siteHint) : '';
    const base = site || list[randomIndex(list.length)]!;
    const tag = o.aliasRandom ? `${base}.${randomTag(4)}` : base;
    if (o.aliasStyle === 'plus') {
      const parsed = parseAliasEmail(o.aliasEmail);
      return parsed ? `${parsed.local}+${tag}@${parsed.domain}` : '';
    }
    const domain = parseAliasDomain(o.aliasDomain);
    return domain ? `${tag}@${domain}` : '';
  }

  const count = Math.min(USERNAME_WORDS.max, Math.max(USERNAME_WORDS.min, Math.round(o.words)));
  const words: string[] = [];
  for (let i = 0; i < count; i++) {
    const w = list[rand(list.length)]!;
    words.push(o.capitalize ? w.charAt(0).toUpperCase() + w.slice(1) : w);
  }
  let out = words.join(o.separator);
  if (o.number) out += String(100 + rand(900));
  if (o.symbol) out += CHAR_SETS.symbols.charAt(rand(CHAR_SETS.symbols.length));
  return out;
}

/** A new value from the remembered settings: the generator panel's, and the
 *  browser extension's Generate password key. The word list is a parameter,
 *  so a caller that only makes passwords does not load it. */
export function generateFrom(g: PwGen, words: readonly string[]): string {
  return g.mode === 'passphrase' ? generatePassphrase(passphraseOptions(g), words) : generatePassword(passwordOptions(g));
}

/** Neutral generator settings for Shared Spaces: preserves harmless format
 *  preferences while stripping personal email aliases and custom domains. */
export function neutralSharedPwGen(pwGen: PwGen): PwGen {
  return {
    ...pwGen,
    aliasEmail: '',
    aliasDomain: '',
    usernameKind: pwGen.usernameKind === 'alias' ? 'words' : pwGen.usernameKind,
  };
}

/** Merge generator preference changes made while in a Shared Space back into
 *  global settings without overwriting the user's private email alias setup. */
export function mergeSharedPwGenPrefs(privatePwGen: PwGen, updatedFromShared: PwGen): PwGen {
  return {
    ...updatedFromShared,
    aliasEmail: privatePwGen.aliasEmail,
    aliasDomain: privatePwGen.aliasDomain,
    usernameKind: privatePwGen.usernameKind,
  };
}
