// Marketing SEO URL slugs <-> locales. Apex '/' is the smart entry (the app
// when signed in, otherwise marketing). Each locale also has an explicit,
// always-marketing slug (/de, /en, ...) for clean per-language SEO URLs and
// for previewing the site in any language while signed in.

const SLUG_TO_LOCALE: Record<string, string> = {
  en: 'en',
  de: 'de',
  fr: 'fr',
  it: 'it',
  es: 'es',
  nl: 'nl',
  pl: 'pl',
  // Portuguese is two sibling variants, not a default and a derivative.
  // /pt is the European norm (Portugal, Angola, Mozambique and the rest of
  // the Lusophone bloc all follow it); /br is Brazil, which outnumbers them
  // and so answers to the generic `pt` hreflang. See seo.ts for the cluster.
  // A slug is not an ISO 639 code: `br` is Brazil here, not Breton.
  pt: 'pt-PT',
  br: 'pt-BR',
  ja: 'ja',
  ko: 'ko',
  // /cn carries Simplified Chinese and /tw carries Traditional Chinese, the
  // same way /br carries Brazilian: the slug names the market, not an ISO
  // code. hreflang answers to zh-CN (+ zh-Hans/zh-SG/zh-MY/zh) and zh-TW
  // (+ zh-Hant/zh-HK/zh-MO) in seo.ts.
  cn: 'zh-CN',
  tw: 'zh-TW',
  ca: 'ca',
  cs: 'cs',
  sk: 'sk',
  tr: 'tr',
  sv: 'sv',
  ar: 'ar',
  uk: 'uk',
  ru: 'ru',
  th: 'th',
};

export const LOCALE_TO_SLUG: Record<string, string> = {
  en: '/en',
  de: '/de',
  fr: '/fr',
  it: '/it',
  es: '/es',
  nl: '/nl',
  pl: '/pl',
  'pt-PT': '/pt',
  'pt-BR': '/br',
  ja: '/ja',
  ko: '/ko',
  'zh-CN': '/cn',
  'zh-TW': '/tw',
  ca: '/ca',
  cs: '/cs',
  sk: '/sk',
  tr: '/tr',
  sv: '/sv',
  ar: '/ar',
  uk: '/uk',
  ru: '/ru',
  th: '/th',
};

/** The locale named by the first path segment (/de, /pt, /br), or null at apex. */
export function localeFromPath(pathname: string = typeof location === 'undefined' ? '/' : location.pathname): string | null {
  if ((import.meta as { env?: { DEV: boolean } }).env?.DEV && pathname === '/old') return 'en';
  const seg = pathname.split('/')[1]?.toLowerCase();
  return seg ? (SLUG_TO_LOCALE[seg] ?? null) : null;
}

// Locales that read right-to-left. Drives the `dir` attribute on statically
// emitted pages (help-page.ts, marketing-shell.ts); the SPA handles its own
// direction via i18n.dir().
export const RTL_LOCALES = ['ar'] as const;

/**
 * The Help hub path: English at the apex /help (the x-default), every other
 * locale under its marketing slug (/de/help, ...). Single source for the
 * homepage footer, the in-app "view on web" link and help-page.ts. Keep this
 * module import-free: Node-side build code imports it too.
 */
export function helpPath(locale: string): string {
  return locale === 'en' ? '/help' : `${LOCALE_TO_SLUG[locale] ?? ''}/help`;
}

export const LOCALIZED_PAGES = ['/features', '/downloads', '/cli', '/themes', '/brand', '/licenses'];
