import i18n, { activeLocale, preferredLocale, ensureLocaleLoaded } from './i18n';

// LANGUAGE_META + Flag moved to languageData.tsx (dependency-free) so the
// static-page build (faq-page.ts) can share them without importing i18n.
// Re-exported here so existing consumers keep their import path.
export { LANGUAGE_META, Flag, sortByNative } from './languageData';

let languageRequest = 0;
const EXPLICIT_KEY = 'privacynotes.langExplicit';

/** True when the user picked a language rather than following detection. */
export function hasExplicitLanguage(): boolean {
  return localStorage.getItem(EXPLICIT_KEY) === '1';
}

/** The user's explicit choice, or 'system' when following browser detection. */
export function currentLanguageChoice(): string {
  if (localStorage.getItem(EXPLICIT_KEY) !== '1') return 'system';
  return localStorage.getItem('privacynotes.language') || 'system';
}

// Both accessors live in ./i18n, which owns `normalizeLocale`. Re-exported
// here because this is where callers look for anything about language.
export { activeLocale, preferredLocale };

const LATIN_DIGITS = '-u-nu-latn';

/**
 * The BCP-47 tag for any Intl/toLocale* API: `activeLocale()` or an override.
 * An Arabic tag (also "ar-EG") gains `-u-nu-latn` so the UI renders Western
 * 0-9 digits. `activeLocale()` stays the comparison/routing value (URL slugs,
 * `lang`) and must not get the suffix.
 */
export function intlLocale(locale: string = activeLocale()): string {
  return locale === 'ar' || locale.startsWith('ar-') ? `${locale}${LATIN_DIGITS}` : locale;
}

/**
 * Every locale tag the device states, for the region a person formats dates
 * in. The runtime's own default leads (a system webview takes it from the OS
 * region); preferred languages follow. Tags are raw ("C", "en_US" on Linux).
 * Every list row asks, so a runtime without a languages list must not throw.
 */
export function deviceLocaleTags(): string[] {
  // date-ok: reads the device region and formats nothing
  const tags = [new Intl.DateTimeFormat().resolvedOptions().locale];
  const preferred: readonly string[] | undefined =
    typeof navigator === 'undefined' ? undefined : navigator.languages;
  if (preferred) tags.push(...preferred);
  return tags;
}



/**
 * Apply a language. 'system' clears the override and follows the browser.
 *
 * Catalogs are lazy (see i18n.ts), so strings are fetched BEFORE the switch,
 * or a frame of raw keys renders. A failed fetch keeps the current language.
 */
export function setLanguage(value: string): void {
  const request = ++languageRequest;
  const target = value === 'system' ? navigator.language || 'en' : value;
  if (value === 'system') {
    localStorage.removeItem('privacynotes.language');
    localStorage.removeItem(EXPLICIT_KEY);
  } else {
    localStorage.setItem('privacynotes.language', value);
    localStorage.setItem(EXPLICIT_KEY, '1');
  }
  void ensureLocaleLoaded(target)
    .then(async () => {
      if (request === languageRequest) await i18n.changeLanguage(target);
    })
    .catch(() => {
      /* keep the current language rather than switching to nothing */
    });
}

