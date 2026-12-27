// i18next initialization. English is always bundled as the fallback;
// SUPPORTED_LOCALES below is the only list of locales. Namespaces are
// auto-discovered from locales/<lng>/*.json, so a new area needs no edit here.
// BUILD_ONLY_NAMESPACES feed only the static website: keep them out of both globs.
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
// `website`, `faq` and `guides` are build-only; `extension` is
// the browser extension's catalog (packages/extension bundles it).
const enModules = import.meta.glob<{ default: Record<string, unknown> }>(
  ['./locales/en/*.json', '!./locales/en/website.json', '!./locales/en/faq.json', '!./locales/en/guides.json', '!./locales/en/looks.json', '!./locales/en/settingsSearch.json', '!./locales/en/importLog.json', '!./locales/en/extension.json', '!./locales/en/autofill.json', '!./locales/en/ownStorage.json', '!./locales/en/vim.json', '!./locales/en/searchIntel.json', '!./locales/en/collab.json'],
  { eager: true },
);
const localeModules = import.meta.glob<{ default: Record<string, unknown> }>([
  './locales/*/*.json',
  '!./locales/en/*.json',
  '!./locales/*/website.json',
  '!./locales/*/faq.json',
  '!./locales/*/guides.json',
  '!./locales/*/looks.json',
  '!./locales/*/settingsSearch.json',
  '!./locales/*/importLog.json',
  '!./locales/*/extension.json',
  '!./locales/*/autofill.json',
  '!./locales/*/ownStorage.json',
  '!./locales/*/vim.json',
  '!./locales/*/searchIntel.json',
  '!./locales/*/collab.json',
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
// `collab` loads on demand with Shared Spaces, Join Shared Space, and Settings > Shared Seats.
const collabModules = import.meta.glob<{ default: Record<string, unknown> }>('./locales/*/collab.json');
const collabLoaded = new Set<string>();
// `searchIntel` loads late too, every language in one chunk with the filter
// builder, the Smart View editor and the replace window (searchIntelCatalogs.ts).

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

function explicitLanguage(): string | undefined {
  try {
    if (localStorage.getItem('privacynotes.langExplicit') === '1') {
      return localStorage.getItem('privacynotes.language') || undefined;
    }
  } catch {
    /* storage unavailable */
  }
  return undefined;
}

const initialLanguage = localeFromPath() ?? explicitLanguage();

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
    lng: initialLanguage,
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
      order: ['navigator'],
      caches: [],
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
  if (!loadedLocales.has(lng)) {
    const catalogs = await catalogsFor(lng);
    for (const [ns, bundle] of Object.entries(catalogs)) {
      i18n.addResourceBundle(lng, ns, bundle, true, true);
    }
    loadedLocales.add(lng);
  }
  if (collabLoaded.size > 0 && !collabLoaded.has(lng)) {
    const load = collabModules[`./locales/${lng}/collab.json`];
    if (load) {
      const mod = await load();
      i18n.addResourceBundle(lng, 'collab', mod.default, true, true);
      collabLoaded.add(lng);
    }
  }
}

// English is the fallback. A failed fetch must stay retryable.
async function ensureNamespaceLoaded(namespace: string, modules: typeof looksModules, loaded: Set<string>): Promise<void> {
  const langs = [...new Set<string>(['en', activeLocale()])];
  await Promise.all(
    langs.map(async (lng) => {
      if (loaded.has(lng)) return;
      const load = modules[`./locales/${lng}/${namespace}.json`];
      if (!load) return;
      const mod = await load();
      i18n.addResourceBundle(lng, namespace, mod.default, true, true);
      loaded.add(lng);
    }),
  );
}

export const ensureLooksLoaded = () => ensureNamespaceLoaded('looks', looksModules, looksLoaded);
export const ensureSettingsSearchLoaded = () => ensureNamespaceLoaded('settingsSearch', settingsSearchModules, settingsSearchLoaded);
export const ensureOwnStorageLoaded = () => ensureNamespaceLoaded('ownStorage', ownStorageModules, ownStorageLoaded);
export const ensureCollabLoaded = () => ensureNamespaceLoaded('collab', collabModules, collabLoaded);
export const ensureImportLogLoaded = () => ensureNamespaceLoaded('importLog', importLogModules, importLogLoaded);

let pseudoEnabled = false;
let pseudoRegistered = false;

/** Dev/demo-only gate so pseudolocalization never runs on production accounts. */
function isPseudoAllowed(): boolean {
  if (import.meta.env.DEV) return true;
  if (typeof window === 'undefined') return false;
  try {
    const { hostname, pathname, search } = window.location;
    return (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === 'try.privacynotes.app' ||
      pathname.replace(/\/+$/, '') === '/demo' ||
      new URLSearchParams(search).get('demo') === '1'
    );
  } catch {
    return false;
  }
}

export function isPseudoLocale(): boolean {
  return pseudoEnabled;
}

/**
 * Toggle dev/demo pseudolocalization at runtime. Dynamically imports the
 * post-processor on first use so production boot pays zero bytes, then
 * notifies React listeners to re-render with stretched UI strings.
 */
export async function setPseudoLocale(enabled: boolean): Promise<void> {
  if (enabled && !isPseudoAllowed()) return;
  if (enabled && !pseudoRegistered) {
    const { pseudoPostProcessor } = await import('./i18n/pseudoLocale');
    i18n.use(pseudoPostProcessor);
    pseudoRegistered = true;
  }
  pseudoEnabled = enabled;
  i18n.options.postProcess = enabled ? ['pseudo'] : false;
  if (typeof document !== 'undefined') {
    if (enabled) document.documentElement.dataset.pnPseudo = '1';
    else delete document.documentElement.dataset.pnPseudo;
  }
  i18n.emit('languageChanged', i18n.language || 'en');
}

declare global {
  interface Window {
    __pnPseudo?: {
      set: (enabled: boolean) => Promise<void>;
      active: () => boolean;
      setLocale: (lng: string) => Promise<void>;
    };
  }
}

if (typeof window !== 'undefined' && isPseudoAllowed()) {
  window.__pnPseudo = {
    set: setPseudoLocale,
    active: isPseudoLocale,
    setLocale: async (lng: string) => {
      await ensureLocaleLoaded(lng);
      await i18n.changeLanguage(lng);
    },
  };
}

/**
 * Resolves once the boot locale is loaded and applied; main.tsx gates the
 * first render on it. Never rejects: if the fetch fails (offline, CDN hiccup)
 * we boot in English, a complete catalog.
 */
export const i18nReady: Promise<void> = (async () => {
  const wantPseudo =
    isPseudoAllowed() &&
    typeof window !== 'undefined' &&
    (() => {
      try {
        return new URLSearchParams(window.location.search).get('pseudo') === '1';
      } catch {
        return false;
      }
    })();
  const target = normalizeLocale(initialLanguage ?? navigator.language);
  if (target !== 'en') {
    try {
      await ensureLocaleLoaded(target);
      await i18n.changeLanguage(target);
    } catch {
      /* stay on English */
    }
  }
  if (wantPseudo) {
    try {
      await setPseudoLocale(true);
    } catch {
      /* stay without pseudo */
    }
  }
})();

export default i18n;
