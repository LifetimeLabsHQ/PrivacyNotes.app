// i18next initialization. English is always bundled as the fallback;
// SUPPORTED_LOCALES below is the only list of locales. Namespaces are
// auto-discovered from locales/<lng>/*.json, so a new area needs no edit here.
// BUILD_ONLY_NAMESPACES feed only the static /help site: keep them out of both globs.
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import { localeFromPath } from './localeRoutes';

export const SUPPORTED_LOCALES = [
  'en',
  'de',
  'fr',
  'it',
  'es',
  'nl',
  'pl',
  'pt-PT',
  'pt-BR',
  'ja',
  'ko',
  'zh-CN',
  'zh-TW',
  'ca',
  'cs',
  'sk',
  'tr',
  'sv',
  'ar',
  'uk',
  'ru',
  'th',
] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

// English is EAGER (the fallback for every locale); every other locale is LAZY,
// fetched on demand, so a visitor does not download all catalogs before the
// homepage paints. Path shape: ./locales/<lng>/<namespace>.json
// `faq` and `guides` are build-only (the two largest catalogs); `extension` is
// the browser extension's catalog (packages/extension bundles it).
const enModules = import.meta.glob<{ default: Record<string, unknown> }>(
  ['./locales/en/*.json', '!./locales/en/faq.json', '!./locales/en/guides.json', '!./locales/en/looks.json', '!./locales/en/settingsSearch.json', '!./locales/en/importLog.json', '!./locales/en/extension.json', '!./locales/en/autofill.json', '!./locales/en/ownStorage.json'],
  { eager: true },
);
const localeModules = import.meta.glob<{ default: Record<string, unknown> }>([
  './locales/*/*.json',
  '!./locales/en/*.json',
  '!./locales/*/faq.json',
  '!./locales/*/guides.json',
  '!./locales/*/looks.json',
  '!./locales/*/settingsSearch.json',
  '!./locales/*/importLog.json',
  '!./locales/*/extension.json',
  '!./locales/*/autofill.json',
  '!./locales/*/ownStorage.json',
]);
// `looks` is the one namespace that loads on its own, English included: the
// folder and tag look picker is its only reader, and its icon names have no
// business in any boot. ensureLooksLoaded() fetches it.
const looksModules = import.meta.glob<{ default: Record<string, unknown> }>('./locales/*/looks.json');
const looksLoaded = new Set<string>();
// `settingsSearch` loads the same way: its keywords and result lines are
// read only once the settings search field has been focused.
const settingsSearchModules = import.meta.glob<{ default: Record<string, unknown> }>('./locales/*/settingsSearch.json');
const settingsSearchLoaded = new Set<string>();
// `importLog` loads the same way: the importers' progress lines, warnings and
// errors (about 13 kB gzipped of English) are read only while an import runs.
// Every path that runs an importer awaits ensureImportLogLoaded() first.
const importLogModules = import.meta.glob<{ default: Record<string, unknown> }>('./locales/*/importLog.json');
const importLogLoaded = new Set<string>();
// `ownStorage` loads the same way: the lines of Settings > Storage > Own
// storage, read only once that tab opens (OwnStorageTab.tsx awaits
// ensureOwnStorageLoaded()). The tab's name and its row stay in `settings`.
const ownStorageModules: Record<string, () => Promise<{ default: Record<string, unknown> }>> =
  import.meta.glob<{ default: Record<string, unknown> }>('./locales/*/ownStorage.json');
const ownStorageLoaded = new Set<string>();

type Catalogs = Record<string, Record<string, unknown>>;

const enResources: Catalogs = {};
for (const path in enModules) {
  const ns = path.match(/\/([^/]+)\.json$/)?.[1];
  const mod = enModules[path];
  if (ns && mod) enResources[ns] = mod.default;
}

/**
 * Map any browser or stored tag onto a locale we actually ship. Mirrors the
 * `fallbackLng` table below, so the catalog we preload is the one i18next
 * will resolve to.
 */
export function normalizeLocale(tag: string | null | undefined): Locale {
  const lower = (tag || '').trim().toLowerCase();
  if (!lower) return 'en';
  const exact = SUPPORTED_LOCALES.find((l) => l.toLowerCase() === lower);
  if (exact) return exact;
  // We ship pt-PT and pt-BR (both matched above); every other Portuguese
  // region follows the European norm.
  if (lower === 'pt' || lower.startsWith('pt-')) return 'pt-PT';
  // Traditional Chinese for Taiwan, Hong Kong, Macau and zh-Hant; Simplified
  // Chinese for Mainland China, Singapore, Malaysia, zh-Hans and bare zh.
  // Mirrors seo.ts.
  if (lower.startsWith('zh-hant') || lower === 'zh-tw' || lower === 'zh-hk' || lower === 'zh-mo') return 'zh-TW';
  if (lower === 'zh' || lower.startsWith('zh-')) return 'zh-CN';
  // Kazakh reads Russian, the one fallback that crosses languages
  // (FALLBACK_BEFORE_ENGLISH below says why).
  if (lower === 'kk' || lower.startsWith('kk-')) return 'ru';
  // Region-stripped match, but only against the bare locales (de-AT -> de).
  const two = lower.slice(0, 2);
  return SUPPORTED_LOCALES.find((l) => !l.includes('-') && l === two) ?? 'en';
}

/** Detection precedence, mirroring the `lng` + `detection.order` config below. */
function resolveInitialLocale(): Locale {
  const fromPath = localeFromPath();
  if (fromPath) return normalizeLocale(fromPath);
  try {
    const stored = localStorage.getItem('privacynotes.language');
    if (stored) return normalizeLocale(stored);
  } catch {
    /* storage unavailable - fall through to the browser preference */
  }
  return normalizeLocale(navigator.language);
}

/**
 * The locale on screen right now: the ONE accessor for "which language is the
 * UI in". Read this, never `i18n.resolvedLanguage` or `i18n.language`, so every
 * tag goes through `normalizeLocale`, also before init resolves anything.
 */
export function activeLocale(): Locale {
  return normalizeLocale(i18n.resolvedLanguage || i18n.language);
}

/** The visitor's browser-preferred language, as one of the locales we ship. */
export function preferredLocale(): Locale {
  return normalizeLocale(navigator.language);
}

const loadedLocales = new Set<string>(['en']);

/** Fetch every namespace catalog for one locale. */
async function catalogsFor(lng: string): Promise<Catalogs> {
  const prefix = `./locales/${lng}/`;
  const out: Catalogs = {};
  await Promise.all(
    Object.entries(localeModules)
      .filter(([p]) => p.startsWith(prefix))
      .map(async ([p, load]) => {
        const ns = p.match(/\/([^/]+)\.json$/)?.[1];
        if (ns) out[ns] = (await load()).default;
      }),
  );
  return out;
}

/**
 * Where a language looks BEFORE English; `withEnglish` appends English. The
 * `default` entry applies ONLY to a language with no entry of its own, so a
 * hand-written `pt: ['pt-PT']` would be the WHOLE chain and an English-only
 * key would render its own name.
 */
const FALLBACK_BEFORE_ENGLISH: Record<string, string[]> = {
  // No bare `pt` catalog (only pt-PT and pt-BR), and i18next strips the region
  // before falling back, so without this pt-AO, pt-MZ and a bare `pt` would land
  // straight on English. They follow the European norm. Matches seo.ts.
  pt: ['pt-PT'],
  // Chinese ships both scripts (zh-CN Simplified, zh-TW Traditional). Hong
  // Kong, Macau and zh-Hant resolve to zh-TW; Singapore, Malaysia, zh-Hans
  // and bare zh resolve to zh-CN. Keep zh-TW ending on English rather than
  // falling through bare `zh` into Simplified. Mirrors seo.ts.
  'zh-TW': [],
  'zh-Hant': ['zh-TW'],
  'zh-HK': ['zh-TW'],
  'zh-MO': ['zh-TW'],
  zh: ['zh-CN'],
  'zh-Hans': ['zh-CN'],
  'zh-SG': ['zh-CN'],
  'zh-MY': ['zh-CN'],
  // Kazakh readers get Russian before English: Russian is an official language
  // of Kazakhstan and the one we ship that most of them read. Belarusian gets
  // no entry on purpose, and falls to English: which language a Belarusian
  // reader wants is not ours to assume. Mirrored in normalizeLocale.
  kk: ['ru'],
  // Slovak reads Czech before English: the two languages are mutually
  // intelligible, so a key the Slovak catalog lacks is closer in Czech.
  sk: ['cs'],
};

/**
 * The map i18next receives: every chain above, with English appended, plus the
 * default for every language that named none. Pinned by
 * a test against the chain i18next actually walks, so
 * composing the object by hand again would fail rather than ship quietly.
 */
const FALLBACK_LNG: Record<string, string[]> = {
  ...Object.fromEntries(
    Object.entries(FALLBACK_BEFORE_ENGLISH).map(([lng, before]) => [lng, [...before, 'en']]),
  ),
  default: ['en'],
};

const resources: Record<string, Catalogs> = { en: enResources };
const namespaces = Object.keys(enResources);

void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,
    // Composed above, never inline: see FALLBACK_BEFORE_ENGLISH. Arabic needs
    // no entry at all, because we ship a bare `ar` catalog and i18next's own
    // region-stripping resolves ar-SA/ar-AE/ar-EG to it, the way it resolves
    // de-AT to de.
    fallbackLng: FALLBACK_LNG,
    // A locale URL slug (/de, /pt, /br, ...) wins; apex falls to detection below.
    lng: localeFromPath() ?? undefined,
    // No supportedLngs filter: i18next resolves by what is loaded (pt-BR matches
    // pt-BR; de-AT falls to de via load:'all'; anything unknown falls back to en).
    // A supportedLngs filter rejected the region code pt-BR and dropped Brazilian
    // users to English. Only English plus the boot locale are loaded at init;
    // `normalizeLocale` above mirrors this table so the catalog we fetch is the
    // one i18next would have resolved to.
    ns: namespaces.length ? namespaces : ['common'],
    defaultNS: 'common',
    interpolation: { escapeValue: false }, // React already escapes
    returnNull: false,
    detection: {
      order: ['localStorage', 'navigator'],
      lookupLocalStorage: 'privacynotes.language',
      caches: ['localStorage'],
    },
  });

// Keep the document language and direction in sync (dir future-proofs RTL).
i18n.on('languageChanged', (lng) => {
  document.documentElement.lang = lng;
  document.documentElement.dir = i18n.dir(lng);
});

/**
 * Load a locale's catalogs into i18next if they aren't already there. Callers
 * must await this BEFORE `changeLanguage`, or the UI renders one frame of
 * untranslated English. `setLanguage` in languages.tsx does exactly that.
 * No-op for English (eager) and for locales already fetched.
 */
export async function ensureLocaleLoaded(tag: string): Promise<void> {
  const lng = normalizeLocale(tag);
  if (loadedLocales.has(lng)) return;
  const catalogs = await catalogsFor(lng);
  for (const [ns, bundle] of Object.entries(catalogs)) {
    i18n.addResourceBundle(lng, ns, bundle, true, true);
  }
  loadedLocales.add(lng);
}

/**
 * Load the `looks` namespace for the language on screen and for English, its
 * fallback. Resolves when both are in; a failed fetch leaves the keys to
 * fall back, and the next call tries again.
 */
export async function ensureLooksLoaded(): Promise<void> {
  const langs = [...new Set<string>(['en', activeLocale()])];
  await Promise.all(
    langs.map(async (lng) => {
      if (looksLoaded.has(lng)) return;
      const load = looksModules[`./locales/${lng}/looks.json`];
      if (!load) return;
      const mod = await load();
      i18n.addResourceBundle(lng, 'looks', mod.default, true, true);
      looksLoaded.add(lng);
    }),
  );
}

/**
 * Load the `settingsSearch` namespace for the language on screen and for
 * English, as `ensureLooksLoaded` does for `looks`.
 */
export async function ensureSettingsSearchLoaded(): Promise<void> {
  const langs = [...new Set<string>(['en', activeLocale()])];
  await Promise.all(
    langs.map(async (lng) => {
      if (settingsSearchLoaded.has(lng)) return;
      const load = settingsSearchModules[`./locales/${lng}/settingsSearch.json`];
      if (!load) return;
      const mod = await load();
      i18n.addResourceBundle(lng, 'settingsSearch', mod.default, true, true);
      settingsSearchLoaded.add(lng);
    }),
  );
}

/** Load the own storage tab's catalog for the language on screen and English. */
export async function ensureOwnStorageLoaded(): Promise<void> {
  const langs = [...new Set<string>(['en', activeLocale()])];
  await Promise.all(
    langs.map(async (lng) => {
      if (ownStorageLoaded.has(lng)) return;
      const load = ownStorageModules[`./locales/${lng}/ownStorage.json`];
      if (!load) return;
      const mod = await load();
      i18n.addResourceBundle(lng, 'ownStorage', mod.default, true, true);
      ownStorageLoaded.add(lng);
    }),
  );
}

/**
 * Load the `importLog` namespace for the language on screen and for English,
 * as `ensureLooksLoaded` does for `looks`. Call it before an importer runs.
 */
export async function ensureImportLogLoaded(): Promise<void> {
  const langs = [...new Set<string>(['en', activeLocale()])];
  await Promise.all(
    langs.map(async (lng) => {
      if (importLogLoaded.has(lng)) return;
      const load = importLogModules[`./locales/${lng}/importLog.json`];
      if (!load) return;
      const mod = await load();
      i18n.addResourceBundle(lng, 'importLog', mod.default, true, true);
      importLogLoaded.add(lng);
    }),
  );
}

/**
 * Resolves once the boot locale is loaded and applied; main.tsx gates the
 * first render on it. Never rejects: if the fetch fails (offline, CDN hiccup)
 * we boot in English, a complete catalog.
 */
export const i18nReady: Promise<void> = (async () => {
  const target = resolveInitialLocale();
  if (target === 'en') return;
  try {
    await ensureLocaleLoaded(target);
    await i18n.changeLanguage(target);
  } catch {
    /* stay on English */
  }
})();

export default i18n;
