import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInstance } from 'i18next';
import { escapeHtml as esc } from '../src/escapeHtml.ts';
import { VERSION } from '../src/version.ts';
import { APP_ORIGIN } from '../src/hosts.ts';
import { GITHUB_RELEASES_URL } from '../src/downloadLinks.ts';
import { COMPANY_URL, CONTACT_URL, DEMO_HREF, FOOTER_COLUMNS } from '../src/footerData.ts';
import { FOOTER_LINES_CSS, FOOTER_LINES_SCRIPT_TAG, footerLinesHtml } from '../src/footerLines.ts';
import { LANGUAGE_META, sortByNative } from '../src/languageData.tsx';
import { LOCALIZED_PAGES, LOCALE_TO_SLUG, RTL_LOCALES, helpPath } from '../src/localeRoutes.ts';
import { HREFLANG, ORIGIN, hreflangPairs, marketingPath } from '../src/marketingMeta.ts';
import { brandMark, OG_IMAGE_TAGS, ogLocaleTag, LIGHTBOX_CSS } from '../static-page-chrome.ts';
import { SEARCH_CORE_SCRIPT_TAG } from '../search-core-script.ts';

export const arrow = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
export const plus = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5v14"/></svg>';

export function originalSite(req: { originalUrl?: string }) {
  return req.originalUrl?.startsWith('/old/') === true;
}

export function sitePath(locale: string, path: string) {
  return locale === 'en' ? path : LOCALE_TO_SLUG[locale] + path;
}

export function siteRoutes(path: string): [string, string][] {
  return Object.keys(LOCALE_TO_SLUG).map(locale => [sitePath(locale, path), locale]);
}

// The static build renders every Help article. Share immutable resources across those renders.
const copies = new Map<string, ReturnType<typeof createInstance>>();
export function siteCopy(locale: string): ReturnType<typeof createInstance> {
  const cached = copies.get(locale);
  if (cached) return cached;
  const i18n = createInstance();
  const dir = join(import.meta.dirname, '../src/locales', locale);
  const namespaces = ['landing', 'shell', 'common', 'billing', 'notes', 'auth', 'security', 'faq', 'settings',
    'importExport', 'looks', 'collab', 'quickAdd', 'editor', 'trackers', 'stats', 'guides', 'media', 'extension', 'searchIntel'];
  const catalog = Object.fromEntries(namespaces.map(ns => [
    ns, JSON.parse(readFileSync(join(dir, ns + '.json'), 'utf8')),
  ]));
  Object.assign(catalog.landing, JSON.parse(readFileSync(join(dir, 'website.json'), 'utf8')));
  const resources = locale === 'en' ? { en: catalog } : { ...english.store.data, [locale]: catalog };
  const options = { lng: locale, defaultNS: 'landing', fallbackLng: 'en', resources, initAsync: false, showSupportNotice: false };
  void i18n.init(options);
  copies.set(locale, i18n);
  return i18n;
}

export let english = siteCopy('en');

// Catalogs read from disk do not participate in Vite's module graph.
export function invalidateSiteCopy(file: string) {
  const locale = /\/src\/locales\/([^/]+)\/[^/]+\.json$/.exec(file)?.[1];
  if (!locale) return;
  copies.delete(locale);
  if (locale === 'en') {
    copies.clear();
    english = siteCopy('en');
  }
}

// Slots contain rendered HTML. Escape catalog text at the point it enters markup.
// Single-pass replacement keeps braces and dollar signs in a note or command literal.
export function template(name: string, slots: Record<string, string | number> = {}, copy = english) {
  const values: Record<string, string | number> = {
    localeHome: LOCALE_TO_SLUG[copy.language]!, helpBase: helpPath(copy.language),
    wordmark: brandMark(), demo: DEMO_HREF, app: APP_ORIGIN + '/', releases: GITHUB_RELEASES_URL, ...slots,
  };
  const html = readFileSync(join(import.meta.dirname, name + '.html'), 'utf8');
  return html.replace(/\{\{(t:)?([\w.:_-]+)\}\}/g, (_, translated, key) => {
    if (translated) {
      if (!copy.exists(key)) throw new Error(`${name}: missing translation ${key}`);
      return esc(copy.t(key));
    }
    if (!Object.hasOwn(values, key) || values[key] == null) throw new Error(`${name}: missing ${key}`);
    return String(values[key]);
  });
}

function isHelpPath(path: string) {
  return /^\/help(?:\/|$)/.test(path);
}

function picker(path: string, copy: typeof english) {
  const locale = copy.language;
  const language = esc(copy.t('notes:settings.languageLabel'));
  const localized = LOCALIZED_PAGES.includes(path) || (isHelpPath(path) && !path.endsWith('/cheat-sheet'));
  const languages = sortByNative(Object.keys(LOCALE_TO_SLUG)).map(code => {
    const href = localized ? sitePath(code, path) : LOCALE_TO_SLUG[code];
    return `<option value="${href}" lang="${code}"${code === locale ? ' selected' : ''}>${esc(LANGUAGE_META[code]!.native)}</option>`;
  }).join('');
  return `<label class="choose-language" title="${language}"${localized ? ' data-page-language' : ''}>
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18"></path></svg>
  <select aria-label="${language}">${languages}</select>
</label>`;
}

function header(path: string, languagePicker: string, copy: typeof english) {
  const active = isHelpPath(path) ? '/help' : path;
  const home = path === LOCALE_TO_SLUG[copy.language];
  const html = template('header', {
    languagePicker, home: home ? '' : LOCALE_TO_SLUG[copy.language]!,
    announcement: template('announcement', {}, copy),
  }, copy);
  const href = active === '/help' ? helpPath(copy.language) : active;
  return home ? html : html.replaceAll(`href="${href}"`, `href="${href}" aria-current="page"`);
}

function footer(languagePicker: string, copy: typeof english) {
  const help = helpPath(copy.language);
  const headings: Record<string, string> = {
    Download: 'billing:cryptoCheckout.receipt.product', Help: 'header.help', 'Follow along': 'alpineFooter.follow', Legal: 'about.legalHeading',
  };
  const labels: Record<string, string> = {
    download: 'shell:apps.desktopAll', shield: 'alpineFooter.verify', faq: 'faq:page.title',
    changelog: 'header.changelog', themes: 'header.themes', roadmap: 'header.roadmap', print: 'about.tabs.hotkeys',
    brand: 'shell:logoMenu.brandKit', lock: 'about.privacyPolicy', file: 'about.termsOfService',
    refund: 'about.refundPolicy', scales: 'alpineFooter.licenses',
  };
  const columns = FOOTER_COLUMNS.map(({ heading, links }, i) => {
    const rows = links.map(({ href, label, icon, external, relMe }) => {
      const target = external ? ` target="_blank" rel="noopener noreferrer${relMe ? ' me' : ''}"` : '';
      const key = icon === 'github'
        ? (href.endsWith('/issues/new/choose') ? 'alpineFooter.issue' : 'underHood.opensourceTerm') : labels[icon];
      return `<li><a href="${esc(href === '/help' ? help : href)}"${target}>${esc(key ? copy.t(key) : label)}</a></li>`;
    });
    if (i === 0) rows.push(
      `<li><a href="/features">${esc(copy.t('common:palette.groups.features'))}</a></li>`,
      `<li><a href="/templates">${esc(copy.t('notes:templates.title'))}</a></li>`,
      `<li><a href="/cli">${esc(copy.t('security:phraseChange.cliConnection'))}</a></li>`,
      `<li><a href="${help}/markdown-folder">${esc(copy.t('alpine.markdown'))}</a></li>`,
    );
    const title = headings[heading];
    return `<div class="foot-col"><h2>${esc(title ? copy.t(title) : heading)}</h2><ul>${rows.join('')}</ul></div>`;
  });
  const { loading } = copy.getResourceBundle(copy.language, 'common');
  return template('footer', { company: COMPANY_URL, contact: CONTACT_URL, languagePicker, version: esc(VERSION), typewriter: footerLinesHtml(loading), columns: columns.join('\n'), year: new Date().getUTCFullYear() }, copy);
}

export function jsonLdTag(data: unknown) {
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

export function breadcrumbJsonLd(name: string, path: string, locale = 'en') {
  return jsonLdTag({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'PrivacyNotes', item: ORIGIN + marketingPath(locale) },
      { '@type': 'ListItem', position: 2, name, item: ORIGIN + sitePath(locale, path) },
    ],
  });
}

export function metadata(path: string, title: string, description: string, locale = 'en') {
  const translated = LOCALIZED_PAGES.includes(path);
  const url = ORIGIN + (translated ? sitePath(locale, path) : path);
  const alternates = translated ? hreflangPairs().map(pair => {
    const slug = pair.path === '/' ? '' : pair.path;
    return `<link rel="alternate" hreflang="${pair.hreflang}" href="${ORIGIN}${slug}${path}">`;
  }).join('\n') : '';
  return `<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${url}">
${alternates}
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${url}">
<meta property="og:site_name" content="PrivacyNotes">
${ogLocaleTag(locale)}
${OG_IMAGE_TAGS}
<meta property="og:image:alt" content="${esc(title)}">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image:alt" content="${esc(title)}">`;
}

const WIDGET_ASSETS = `<link rel="stylesheet" href="/marketing/alpine/widgets.css">
<script type="module" src="/marketing/alpine/widgets.js"></script>`;

// Catalog links can be absolute or site-relative. Leave files, English-only pages and localized URLs alone.
function localLinks(html: string, locale: string) {
  if (locale === 'en') return html;
  return html.replace(/(<a\b[^>]*?\shref="(?:https:\/\/privacynotes\.app)?)(\/[^"?#]*)/g, (all, prefix, path) => {
    if (!LOCALIZED_PAGES.includes(path) && !(isHelpPath(path) && !path.endsWith('/cheat-sheet') && !path.includes('.'))) return all;
    return prefix + sitePath(locale, path);
  });
}

function controls(copy: typeof english, viewer: boolean, search: boolean) {
  const attr = (key: string, value: string) => ` data-${key}="${esc(value)}"`;
  const t = (key: string) => copy.t(key);
  let attrs = attr('copied', t('faq:page.askCopied')) + attr('copy-text', t('alpineSite.copyText'));
  if (search) {
    const { search } = copy.getResourceBundle(copy.language, 'notes');
    const forms = Object.fromEntries(Object.entries(search).filter(([k]) => k.startsWith('resultCount_'))
      .map(([k, v]) => [k.slice('resultCount_'.length), v]));
    attrs += attr('results', JSON.stringify(forms)) + attr('no-results', t('notes:empty.noMatches'));
  }
  if (viewer) attrs += attr('viewer', JSON.stringify({
    screenshot: t('alpineSite.screenshot'), zoom: t('alpineSite.zoom'), close: t('common:actions.close'),
    previous: t('alpineSite.previous'), next: t('alpineSite.next'), light: t('settings:appearance.light'),
    dark: t('settings:appearance.dark'), creator: t('alpineMedia.creator'), team: t('alpineMedia.byTeam'),
    upvote: t('alpineMedia.upvote'), vote: t('alpineMedia.voteLabel'),
  }));
  return attrs;
}

export function alpinePage(path: string, kind: 'home' | 'product' | 'library', head: string, body: string, styles = '', copy = english, widgets = false) {
  const locale = copy.language;
  const languagePicker = picker(path, copy);
  const home = kind === 'home';
  const help = isHelpPath(path);
  const themes = path === '/themes';
  const features = home || path === '/features' || path === '/templates' || path === '/widgets';
  const viewer = features || themes || path === '/changelog' || path === '/brand';
  const dir = '/marketing/alpine';
  const sheets = home ? ['site', 'home', 'content'] : ['site', 'reference', kind, 'content'];
  if (features) sheets.push('features');
  const hero = home || path === '/downloads';
  if (hero) sheets.push('hero');
  return `<!DOCTYPE html>
<html lang="${HREFLANG[locale]}"${(RTL_LOCALES as readonly string[]).includes(locale) ? ' dir="rtl"' : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${head}
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#ffffff">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#101a2c">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon.ico" type="image/x-icon">
<link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32">
<link rel="icon" href="/favicon-16.png" type="image/png" sizes="16x16">
<link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180">
<link rel="manifest" href="/site.webmanifest">
${home ? '<link rel="me" href="https://mastodon.social/@privacynotes">' : ''}
${hero ? `<link rel="preload" as="image" href="${dir}/alpine-valley.webp" fetchpriority="high">` : ''}
<script src="${dir}/boot.js"></script>
<style>${FOOTER_LINES_CSS}${viewer ? LIGHTBOX_CSS : ''}${styles}</style>
${sheets.map(file => `<link rel="stylesheet" href="${dir}/${file}.css">`).join('\n')}
<script src="${dir}/site.js" defer></script>
${home ? '' : SEARCH_CORE_SCRIPT_TAG}
${viewer || help ? '<script src="/static-pages.js" defer></script>' : ''}
${home ? '' : '<script src="/marketing/alpine/reference.js" defer></script>'}
<script src="${dir}/client.js" defer></script>
${features || widgets ? WIDGET_ASSETS : ''}
${features ? '<script src="/marketing/alpine/explore.js" defer></script>' : ''}
${path === '/templates' ? '<script src="/marketing/alpine/templates-preview.js" defer></script>' : ''}
${home ? '<script src="/marketing/alpine/note.js" defer></script>' : ''}
${FOOTER_LINES_SCRIPT_TAG}
</head>
<body class="${kind}" data-locale="${locale}"${themes ? ' data-static-page="themes"' : help ? ' data-static-page="help-alpine"' : ''}${controls(copy, viewer, themes || path === '/help' || path === '/licenses' || path === '/changelog')}>
${localLinks(header(path, languagePicker, copy), locale)}
${localLinks(body, locale)}
${localLinks(footer(languagePicker, copy), locale)}
</body></html>`;
}
