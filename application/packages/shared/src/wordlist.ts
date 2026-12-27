/**
 * BIP-39 wordlists for the passphrase generator (2,048 words, 11 bits each).
 * English stays eager because the recovery phrase already bundles it; every
 * other list loads by dynamic import so the boot path does not grow.
 */
import { wordlist as BIP39_WORDS } from '@scure/bip39/wordlists/english.js';

export { BIP39_WORDS };

export const BIP39_WORDLIST_LANGS = [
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

export type Bip39WordlistLang = (typeof BIP39_WORDLIST_LANGS)[number];

/** Native label for each BIP-39 wordlist language (shown in the generator picker). */
export const BIP39_WORDLIST_LABELS: Record<Bip39WordlistLang, string> = {
  en: 'English',
  es: 'Español',
  fr: 'Français',
  it: 'Italiano',
  pt: 'Português',
  cs: 'Čeština',
  ja: '日本語',
  ko: '한국어',
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
};

/** Map an app locale (e.g. `pt-BR`, `es`, `zh-TW`) to its BIP-39 wordlist, or null when unsupported. */
export function bip39WordlistLangForLocale(locale: string | undefined): Bip39WordlistLang | null {
  if (!locale) return null;
  const norm = locale.trim().toLowerCase();
  if (norm === 'zh-tw' || norm === 'zh-hk' || norm.startsWith('zh-hant')) return 'zh-TW';
  if (norm === 'zh-cn' || norm === 'zh' || norm.startsWith('zh-hans')) return 'zh-CN';
  const base = norm.split('-')[0];
  switch (base) {
    case 'en': return 'en';
    case 'es': return 'es';
    case 'fr': return 'fr';
    case 'it': return 'it';
    case 'pt': return 'pt';
    case 'cs': return 'cs';
    case 'ja': return 'ja';
    case 'ko': return 'ko';
    default: return null;
  }
}

const cache = new Map<Bip39WordlistLang, readonly string[]>([['en', BIP39_WORDS]]);

/** Return a cached wordlist synchronously if already loaded, else null. */
export function cachedBip39Wordlist(lang: Bip39WordlistLang): readonly string[] | null {
  return cache.get(lang) ?? null;
}

/** Every wordlist loaded so far, English first: the password rating knows
 *  a generated passphrase's words by them. */
export function loadedBip39Wordlists(): readonly (readonly string[])[] {
  return [...cache.values()];
}

/** Lazy-load one of the official 2,048-word BIP-39 wordlists. */
export async function loadBip39Wordlist(lang: Bip39WordlistLang): Promise<readonly string[]> {
  const hit = cache.get(lang);
  if (hit) return hit;
  let mod: { wordlist: string[] };
  switch (lang) {
    case 'es': mod = await import('@scure/bip39/wordlists/spanish.js'); break;
    case 'fr': mod = await import('@scure/bip39/wordlists/french.js'); break;
    case 'it': mod = await import('@scure/bip39/wordlists/italian.js'); break;
    case 'pt': mod = await import('@scure/bip39/wordlists/portuguese.js'); break;
    case 'cs': mod = await import('@scure/bip39/wordlists/czech.js'); break;
    case 'ja': mod = await import('@scure/bip39/wordlists/japanese.js'); break;
    case 'ko': mod = await import('@scure/bip39/wordlists/korean.js'); break;
    case 'zh-CN': mod = await import('@scure/bip39/wordlists/simplified-chinese.js'); break;
    case 'zh-TW': mod = await import('@scure/bip39/wordlists/traditional-chinese.js'); break;
    default: return BIP39_WORDS;
  }
  cache.set(lang, mod.wordlist);
  return mod.wordlist;
}
