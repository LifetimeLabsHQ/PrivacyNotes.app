import i18n, { activeLocale } from './i18n';

/** Every language's `searchIntel` catalog, in the one late chunk that the filter builder, the Smart View editor and the replace window share. */
const catalogs = import.meta.glob<{ default: Record<string, unknown> }>('./locales/*/searchIntel.json', { eager: true });
const loaded = new Set<string>();

/** Adds the catalog for the language on screen and English; the windows call it as they draw. */
export function ensureSearchIntelLoaded(): void {
  for (const lng of ['en', activeLocale()]) {
    if (loaded.has(lng)) continue;
    const mod = catalogs[`./locales/${lng}/searchIntel.json`];
    if (mod) i18n.addResourceBundle(lng, 'searchIntel', mod.default, true, true);
    loaded.add(lng);
  }
}
