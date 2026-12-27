/**
 * How guessable a typed or imported password is: zxcvbn-ts, on the device,
 * for the forms (the generator knows its exact bits). About 235 KB gzipped,
 * loaded on first use. No language package (English adds 600 KB): the
 * leaked and diceware lists have the common words.
 */
import type { ZxcvbnResult } from '@zxcvbn-ts/core';
import { bip39WordlistLangForLocale, loadBip39Wordlist, loadedBip39Wordlists } from '@notes/shared';
import { onSessionWipe } from './localKey';
import { createListeners } from './listeners';
import { CHAR_SETS, SEPARATORS, extractSiteTag, strengthOf, type Strength } from './passwordGen';

/** A word's rank in each of zxcvbn's lists (1 is the most common). */
type WordRanks = { diceware: Map<string, number>; passwords: Map<string, number> };
type Engine = { check: (password: string, userInputs: string[]) => ZxcvbnResult; ranks: WordRanks };

/** The reasons zxcvbn gives that the app has words for (`loginForm.strengthWarning`). */
const WARNINGS = ['straightRow', 'keyPattern', 'simpleRepeat', 'extendedRepeat', 'sequences', 'recentYears', 'dates', 'topTen', 'topHundred', 'common', 'similarToCommon', 'wordByItself', 'namesByThemselves', 'commonNames', 'userInputs'] as const;
export type StrengthWarning = (typeof WARNINGS)[number];

/** The tips zxcvbn gives that the app has words for (`loginForm.strengthTip`). */
const TIPS = ['l33t', 'reverseWords', 'allUppercase', 'capitalization', 'dates', 'recentYears', 'associatedYears', 'sequences', 'repeated', 'longerKeyboardPattern', 'anotherWord', 'useWords', 'noNeed'] as const;
export type StrengthTip = (typeof TIPS)[number];

/** How long zxcvbn reckons a guesser needs: `instant` under a second,
 *  `centuries` past a hundred years, else a count of one unit. */
export type CrackTime = { unit: 'instant' } | { unit: 'centuries' } | { unit: 'second' | 'minute' | 'hour' | 'day' | 'month' | 'year'; count: number };

/** zxcvbn's four attack cases, from slowest guesser to fastest. */
export const ATTACKS = ['onlineThrottled', 'online', 'offlineSlow', 'offlineFast'] as const;
export type Attack = (typeof ATTACKS)[number];
/** Guesses a second in each case, zxcvbn's own figures. */
const GUESSES_PER_SECOND: Record<Attack, number> = { onlineThrottled: 100 / 3600, online: 10, offlineSlow: 1e4, offlineFast: 1e10 };
const YEAR_SECONDS = 86400 * 31 * 12;
const TIME_UNITS = [['year', YEAR_SECONDS], ['month', 86400 * 31], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]] as const;

/* zxcvbn counts 10 guesses a character it finds no pattern in, so a
 * 16-character random password read Fair. A whole password of that, long and
 * mixed, counts each character from the generator's own sets, so it never
 * reads higher than the generator says; a short or plain one may be a word
 * zxcvbn does not know, and keeps its count. */
const RANDOM_MIN_LENGTH = 12;
const RANDOM_MIN_KINDS = 3;
const CHAR_KINDS: readonly (readonly [RegExp, number])[] = [
  [/\p{Ll}/u, CHAR_SETS.lowercase.length],
  [/\p{Lu}/u, CHAR_SETS.uppercase.length],
  [/\p{Nd}/u, CHAR_SETS.digits.length],
  [/[^\p{Ll}\p{Lu}\p{Nd}]/u, CHAR_SETS.symbols.length],
];

/* zxcvbn reads a known word as random between two separators (" shadow "),
 * so a 3-word phrase read Very strong. When every piece is a known word
 * (the generator's digits and symbols may follow), the phrase costs what the
 * lists cost an attacker: a common password's rank, 1 in 7,776 diceware, 1 in
 * 2,048 BIP-39 (any list loaded). It only lowers zxcvbn's count. Spec: above. */
const PHRASE_SEPARATORS: readonly string[] = [...SEPARATORS, '\u3000'];
const PHRASE_PIECE = /^(\p{L}+)(\p{Nd}*)([^\p{L}\p{Nd}]*)$/u;
const BIP39_WORD_BITS = 11;
const listSets = new WeakMap<readonly string[], Set<string>>();

/** What zxcvbn found a stretch of the password to be. */
export type PartKind = 'commonPassword' | 'word' | 'yours' | 'keyboard' | 'repeat' | 'sequence' | 'recentYear' | 'date' | 'random' | 'separator' | 'words';

/** One stretch of the password, by position only: the rating keeps no
 *  password text, and the view cuts it out of the password it shows. */
export type PasswordPart = { start: number; end: number; kind: PartKind; rank?: number; reversed?: boolean; swaps?: string[] };

/** Everything zxcvbn says about a password: its tier, what makes it
 *  guessable, how to fix it, its parts, the time to crack it in each attack
 *  case (`crackTime` is the case the tier is measured in: a stolen database
 *  with a fast hash, 10 billion guesses a second), and the guesses it takes. */
export type PasswordRating = {
  strength: Strength;
  warning: StrengthWarning | null;
  tips: StrengthTip[];
  crackTime: CrackTime;
  attacks: Record<Attack, CrackTime>;
  guessesLog10: number;
  parts: PasswordPart[];
};

/** zxcvbn's display rule: the largest unit the time reaches, rounded. */
function crackTimeOf(seconds: number): CrackTime {
  if (seconds < 1) return { unit: 'instant' };
  if (seconds >= YEAR_SECONDS * 100) return { unit: 'centuries' };
  const [unit, size] = TIME_UNITS.find(([, s]) => seconds >= s)!;
  return { unit, count: Math.round(seconds / size) };
}

/** The bits one known word costs, or null for a word in no list. */
function wordBits(word: string, ranks: WordRanks): number | null {
  const costs: number[] = [];
  const rank = ranks.passwords.get(word);
  if (rank) costs.push(Math.log2(rank));
  if (ranks.diceware.has(word)) costs.push(Math.log2(ranks.diceware.size));
  for (const list of loadedBip39Wordlists()) {
    let set = listSets.get(list);
    if (!set) listSets.set(list, set = new Set(list));
    if (set.has(word)) { costs.push(BIP39_WORD_BITS); break; }
  }
  return costs.length ? Math.min(...costs) : null;
}

/** A passphrase's guesses as a power of ten, or null when it is not one. */
function phraseLog10(password: string, ranks: WordRanks): number | null {
  let best: number | null = null;
  for (const separator of PHRASE_SEPARATORS) {
    const pieces = password.split(separator);
    if (pieces.length < 2) continue;
    let bits = 0;
    for (const piece of pieces) {
      const m = PHRASE_PIECE.exec(piece);
      const word = m ? wordBits(m[1]!.toLowerCase(), ranks) : null;
      if (word === null) { bits = Number.NaN; break; }
      bits += word + m![2]!.length * Math.log2(CHAR_SETS.digits.length) + [...m![3]!].length * Math.log2(CHAR_SETS.symbols.length);
    }
    if (!Number.isNaN(bits)) best = Math.min(best ?? Infinity, bits * Math.log10(2));
  }
  return best;
}

/** The guesses a password takes, as a power of ten: zxcvbn's count, raised
 *  for a random stretch (`RANDOM_MIN_LENGTH`), lowered for a passphrase. */
function guessesLog10Of(r: ZxcvbnResult, password: string, ranks: WordRanks): number {
  let log10 = r.guessesLog10;
  const only = r.sequence.length === 1 ? r.sequence[0] : undefined;
  const length = [...password].length;
  const kinds = CHAR_KINDS.filter(([kind]) => kind.test(password));
  if (only?.pattern === 'bruteforce' && length >= RANDOM_MIN_LENGTH && kinds.length >= RANDOM_MIN_KINDS) {
    log10 = Math.max(log10, length * Math.log10(kinds.reduce((n, [, size]) => n + size, 0)));
  }
  const phrase = phraseLog10(password, ranks);
  return phrase === null ? log10 : Math.min(log10, phrase);
}

/** The generator's tiers (`strengthOf`, in bits) for a count of guesses:
 *  Weak falls within about two minutes of a fast-hash attack, so the tier
 *  never says Strong above an Instantly. */
export function strengthOfGuesses(guessesLog10: number): Strength {
  return strengthOf(guessesLog10 * Math.log2(10));
}

function partOf(m: ZxcvbnResult['sequence'][number]): PasswordPart {
  const at = { start: m.i, end: m.j + 1 };
  switch (m.pattern) {
    case 'dictionary': {
      const name = String(m.dictionaryName ?? '');
      const kind: PartKind = name === 'userInputs' ? 'yours' : name.startsWith('passwords') ? 'commonPassword' : 'word';
      const subs = Array.isArray(m.subs) ? (m.subs as { letter: string; substitution: string }[]) : [];
      return {
        ...at,
        kind,
        ...(kind === 'commonPassword' && typeof m.rank === 'number' ? { rank: m.rank } : {}),
        ...(m.reversed ? { reversed: true } : {}),
        ...(subs.length ? { swaps: subs.map((x) => `${x.substitution}→${x.letter}`) } : {}),
      };
    }
    case 'spatial': return { ...at, kind: 'keyboard' };
    case 'repeat': return { ...at, kind: 'repeat' };
    case 'sequence': return { ...at, kind: 'sequence' };
    case 'regex': return { ...at, kind: m.regexName === 'recentYear' ? 'recentYear' : 'random' };
    case 'date': return { ...at, kind: 'date' };
    case 'separator': return { ...at, kind: 'separator' };
    case 'wordSequence': return { ...at, kind: 'words' };
    default: return { ...at, kind: 'random' };
  }
}

let engine: Promise<Engine> | null = null;

const rankMap = (words: readonly string[] | undefined) => new Map((words ?? []).map((w, i) => [w, i + 1]));

/** The app language's BIP-39 list, which the generator's passphrases use. */
function loadAppWordlist(): Promise<unknown> {
  const lang = typeof document === 'undefined' ? null : bip39WordlistLangForLocale(document.documentElement.lang);
  return lang ? loadBip39Wordlist(lang).catch(() => null) : Promise.resolve();
}

function loadEngine(): Promise<Engine> {
  engine ??= Promise.all([import('@zxcvbn-ts/core'), import('@zxcvbn-ts/language-common'), loadAppWordlist()])
    .then(([core, common]) => {
      const zxcvbn = new core.ZxcvbnFactory({ graphs: common.adjacencyGraphs, dictionary: common.dictionary });
      const ranks = { diceware: rankMap(common.dictionary['diceware-common']), passwords: rankMap(common.dictionary['passwords-common']) };
      // No translations are loaded, so warnings and tips come back as their keys.
      return { check: (password: string, userInputs: string[]) => zxcvbn.check(password, userInputs), ranks };
    })
    .catch((err: unknown) => {
      // Offline before the chunk was cached: the next rating tries again.
      engine = null;
      throw err;
    });
  return engine;
}

/** The login's own words, which a password built from them makes guessable
 *  ("alex2024" for alex, "netflix1" on netflix.com). */
function loginWords(username: string, url: string): string[] {
  const user = username.trim();
  return [user, user.split('@')[0] ?? '', extractSiteTag(url)].filter((w) => w.length >= 3);
}

/** A login's password rating, or null for no password. Loads the engine on first use. */
export async function rateLoginPassword(password: string, username = '', url = ''): Promise<PasswordRating | null> {
  if (!password) return null;
  const { check, ranks } = await loadEngine();
  const r = check(password, loginWords(username, url));
  const guessesLog10 = guessesLog10Of(r, password, ranks);
  const attacks = Object.fromEntries(ATTACKS.map((a) => [a, crackTimeOf(10 ** guessesLog10 / GUESSES_PER_SECOND[a])])) as Record<Attack, CrackTime>;
  return {
    strength: strengthOfGuesses(guessesLog10),
    warning: (WARNINGS as readonly string[]).includes(r.feedback.warning ?? '') ? r.feedback.warning as StrengthWarning : null,
    tips: r.feedback.suggestions.filter((s): s is StrengthTip => (TIPS as readonly string[]).includes(s)),
    crackTime: attacks.offlineFast,
    attacks,
    guessesLog10,
    parts: r.sequence.map(partOf),
  };
}

/* The Vault's Weak and Reused passwords filters and Home's Vault score. The list filters
 * synchronously, so the ratings live here, keyed by note id and stamped with
 * the note's `updatedAt`. Only the mounted view needs the inputs. */

export type LoginToRate = { id: string; updatedAt: string; password: string; username: string; url: string };

const rated = new Map<string, { at: string; strength: Strength | null }>();
const listeners = createListeners();
let version = 0;
let vaultLogins: readonly LoginToRate[] = [];
let batch: LoginToRate[] = [];
let ratingFailed = false;

export function vaultRatingStatus(): 'pending' | 'failed' | null {
  return batch.length ? 'pending' : ratingFailed ? 'failed' : null;
}

/** The login's tier at its current `updatedAt`; null when it has no
 *  password or is not rated yet. */
export function loginStrength(note: { id?: string; updatedAt?: string }): Strength | null {
  const r = note.id ? rated.get(note.id) : undefined;
  return r && r.at === note.updatedAt ? r.strength : null;
}

/** True when the login was rated Weak at its current `updatedAt`. */
export function isWeakLogin(note: { id?: string; updatedAt?: string }): boolean {
  return loginStrength(note) === 'weak';
}

/** For `useSyncExternalStore`: changes each time a batch of ratings lands. */
export function weakLoginsVersion(): number {
  return version;
}

export const subscribeWeakLogins = listeners.subscribe;

/** Tells the Vault list that a rating or leak result landed (`passwordLeaks.ts`). */
export function vaultRatingsChanged(): void {
  version += 1;
  listeners.notify();
}

/** The Vault's open logins, as last handed to `rateVaultLogins`: what
 *  "Check all logins for leaks" checks. Gated logins are never in it. */
export function currentVaultLogins(): readonly LoginToRate[] {
  return vaultLogins;
}

/* The Reused passwords filter: logins that share their password with another
 * open login. Found when the list is handed in, kept by id and `updatedAt`
 * like a rating, so no password is kept. */
let reused = new Map<string, { at: string; others: number }>();

/** How many other open logins had the same password at this version (0: none). */
export function reusedCountOf(note: { id?: string; updatedAt?: string }): number {
  const r = note.id ? reused.get(note.id) : undefined;
  return r && r.at === note.updatedAt ? r.others : 0;
}

export function isReusedLogin(note: { id?: string; updatedAt?: string }): boolean {
  return reusedCountOf(note) > 0;
}

/** Exact matches across distinct items, with a pending replacement winning. */
export function passwordReuse(logins: readonly { id: string; password: string }[]): Map<string, number> {
  const byId = new Map(logins.map(l => [l.id, l.password]));
  const seen = new Map<string, number>();
  for (const password of byId.values()) if (password) seen.set(password, (seen.get(password) ?? 0) + 1);
  const others = new Map<string, number>();
  for (const [id, password] of byId) {
    const n = seen.get(password) ?? 0;
    if (n > 1) others.set(id, n - 1);
  }
  return others;
}

function findReused(logins: readonly LoginToRate[]): void {
  const counts = passwordReuse(logins);
  const next = new Map<string, { at: string; others: number }>();
  for (const l of logins) {
    const others = counts.get(l.id);
    if (others) next.set(l.id, { at: l.updatedAt, others });
  }
  const same = next.size === reused.size && [...next].every(([id, r]) => reused.get(id)?.at === r.at && reused.get(id)?.others === r.others);
  reused = next;
  if (!same) vaultRatingsChanged();
}

/** Rate the logins not yet rated at their current version, a few at a time
 *  so a large vault never holds the page. Release the inputs when the view leaves. */
export function rateVaultLogins(logins: readonly LoginToRate[]): () => void {
  const before = vaultRatingStatus();
  batch.length = 0;
  vaultLogins = logins;
  const todo = logins.filter((l) => rated.get(l.id)?.at !== l.updatedAt);
  batch = todo;
  ratingFailed = false;
  findReused(logins);
  if (vaultRatingStatus() !== before) listeners.notify();
  if (todo.length) void drain(todo);
  return () => {
    if (batch !== todo) return;
    const pending = vaultRatingStatus();
    todo.length = 0;
    vaultLogins = [];
    ratingFailed = false;
    if (pending) listeners.notify();
  };
}

onSessionWipe(() => {
  vaultLogins = [];
  batch.length = 0;
  ratingFailed = false;
  rated.clear();
  reused.clear();
  vaultRatingsChanged();
});

/** A newer list or a lock empties `todo` even while the engine loads or yields.
 *  The popup consumes just the matching IDs, independently of the app cache. */
export async function ratePasswordBatch<T extends Pick<LoginToRate, 'password' | 'username' | 'url'>>(
  todo: T[], receive: (login: T, strength: Strength | null) => void,
): Promise<void> {
  const { check, ranks } = await loadEngine();
  for (let i = 0; i < todo.length; i++) {
    const l = todo[i]!;
    const strength = l.password ? strengthOfGuesses(guessesLog10Of(check(l.password, loginWords(l.username, l.url)), l.password, ranks)) : null;
    receive(l, strength);
    if (i % 40 === 39 && i + 1 < todo.length) await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

async function drain(todo: LoginToRate[]): Promise<void> {
  try {
    await ratePasswordBatch(todo, (l, strength) => rated.set(l.id, { at: l.updatedAt, strength }));
  } catch {
    if (todo.length) ratingFailed = true;
  } finally {
    if (todo.length) {
      todo.length = 0;
      vaultRatingsChanged();
    }
  }
}
