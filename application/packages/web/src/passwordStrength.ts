/**
 * How guessable a password is: zxcvbn-ts, on the device, for the forms and
 * the generator's meter alike. About 235 KB gzipped, so it loads on first use,
 * never on the boot path. No language package: English adds 600 KB; the
 * leaked list has the common words.
 */
import type { ZxcvbnResult } from '@zxcvbn-ts/core';
import { createListeners } from './listeners';
import { extractSiteTag, type Strength } from './passwordGen';

type Check = (password: string, userInputs: string[]) => ZxcvbnResult;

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
const ATTACK_KEYS: Record<Attack, keyof ZxcvbnResult['crackTimes']> = {
  onlineThrottled: 'onlineThrottlingXPerHour',
  online: 'onlineNoThrottlingXPerSecond',
  offlineSlow: 'offlineSlowHashingXPerSecond',
  offlineFast: 'offlineFastHashingXPerSecond',
};

/** What zxcvbn found a stretch of the password to be. */
export type PartKind = 'commonPassword' | 'word' | 'yours' | 'keyboard' | 'repeat' | 'sequence' | 'recentYear' | 'date' | 'random' | 'separator' | 'words';

/** One stretch of the password, by position only: the rating keeps no
 *  password text, and the view cuts it out of the password it shows. */
export type PasswordPart = { start: number; end: number; kind: PartKind; rank?: number; reversed?: boolean; swaps?: string[] };

/** Everything zxcvbn says about a password: its tier, what makes it
 *  guessable, how to fix it, its parts, the time to crack it in each attack
 *  case (`crackTime` is the stolen-database, slow-hash case, about 10,000
 *  guesses a second), and the guesses it takes. */
export type PasswordRating = {
  strength: Strength;
  warning: StrengthWarning | null;
  tips: StrengthTip[];
  crackTime: CrackTime;
  attacks: Record<Attack, CrackTime>;
  guessesLog10: number;
  parts: PasswordPart[];
};

function crackTimeOf(display: string, base: number | null): CrackTime {
  if (display === 'centuries') return { unit: 'centuries' };
  const unit = display.replace(/s$/, '');
  if ((unit === 'second' || unit === 'minute' || unit === 'hour' || unit === 'day' || unit === 'month' || unit === 'year') && base) return { unit, count: base };
  return { unit: 'instant' };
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

let engine: Promise<Check> | null = null;

function loadEngine(): Promise<Check> {
  engine ??= Promise.all([import('@zxcvbn-ts/core'), import('@zxcvbn-ts/language-common')])
    .then(([core, common]) => {
      const zxcvbn = new core.ZxcvbnFactory({ graphs: common.adjacencyGraphs, dictionary: common.dictionary });
      // No translations are loaded, so warnings and tips come back as their keys.
      return (password: string, userInputs: string[]) => zxcvbn.check(password, userInputs);
    })
    .catch((err: unknown) => {
      // Offline before the chunk was cached: the next rating tries again.
      engine = null;
      throw err;
    });
  return engine;
}

/** zxcvbn's score (0 to 4) in the generator's four tiers: 0 and 1 are Weak. */
export function strengthOfScore(score: number): Strength {
  if (score <= 1) return 'weak';
  if (score === 2) return 'fair';
  if (score === 3) return 'strong';
  return 'veryStrong';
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
  const check = await loadEngine();
  const r = check(password, loginWords(username, url));
  const attacks = Object.fromEntries(ATTACKS.map((a) => {
    const { display, base } = r.crackTimes[ATTACK_KEYS[a]];
    return [a, crackTimeOf(display, base)];
  })) as Record<Attack, CrackTime>;
  return {
    strength: strengthOfScore(r.score),
    warning: (WARNINGS as readonly string[]).includes(r.feedback.warning ?? '') ? r.feedback.warning as StrengthWarning : null,
    tips: r.feedback.suggestions.filter((s): s is StrengthTip => (TIPS as readonly string[]).includes(s)),
    crackTime: attacks.offlineSlow,
    attacks,
    guessesLog10: r.guessesLog10,
    parts: r.sequence.map(partOf),
  };
}

/* The Vault's Weak and Reused passwords filters and Home's Vault score. The list filters
 * synchronously, so the ratings live here, keyed by note id and stamped with
 * the note's `updatedAt`: an edited login is rated again, and no password is
 * kept. */

export type LoginToRate = { id: string; updatedAt: string; password: string; username: string; url: string };

const rated = new Map<string, { at: string; strength: Strength | null }>();
const listeners = createListeners();
let version = 0;
let vaultLogins: readonly LoginToRate[] = [];
let queue: LoginToRate[] | null = null;
let running = false;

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

function findReused(logins: readonly LoginToRate[]): void {
  const seen = new Map<string, number>();
  for (const l of logins) seen.set(l.password, (seen.get(l.password) ?? 0) + 1);
  const next = new Map<string, { at: string; others: number }>();
  for (const l of logins) {
    const n = seen.get(l.password)!;
    if (n > 1) next.set(l.id, { at: l.updatedAt, others: n - 1 });
  }
  const same = next.size === reused.size && [...next].every(([id, r]) => reused.get(id)?.at === r.at && reused.get(id)?.others === r.others);
  reused = next;
  if (!same) vaultRatingsChanged();
}

/** Rate the logins not yet rated at their current version, a few at a time
 *  so a large vault never holds the page. Gated logins are never passed in. */
export function rateVaultLogins(logins: readonly LoginToRate[]): void {
  vaultLogins = logins;
  findReused(logins);
  const todo = logins.filter((l) => rated.get(l.id)?.at !== l.updatedAt);
  if (!todo.length) return;
  queue = todo;
  if (!running) void drain();
}

async function drain(): Promise<void> {
  running = true;
  try {
    const check = await loadEngine();
    while (queue) {
      const batch = queue;
      queue = null;
      for (let i = 0; i < batch.length; i++) {
        const l = batch[i]!;
        const strength = l.password ? strengthOfScore(check(l.password, loginWords(l.username, l.url)).score) : null;
        rated.set(l.id, { at: l.updatedAt, strength });
        if (i % 40 === 39) await new Promise((resolve) => setTimeout(resolve, 0));
      }
      vaultRatingsChanged();
    }
  } catch {
    // The engine did not load: the filter shows no Weak row until a later try.
  } finally {
    running = false;
  }
}
