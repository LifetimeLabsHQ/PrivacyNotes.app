// Pre-rendered marketing shells, one per locale. Without them every locale is the same
// English index.html, so crawlers that skip JavaScript see no canonical and no hreflang.
// Each shell has a correct head on arrival; seo.ts still retags when a signed-in reader
// switches language without navigating.
// Copy comes from src/marketingMeta.ts, which seo.ts also reads, so the two cannot drift.

import type { Plugin } from 'vite';
import { escapeHtml as esc } from './src/escapeHtml.ts';
import { LOCALE_TO_SLUG, localeFromPath } from './src/localeRoutes.ts';
import { META, ORIGIN, hreflangPairs, marketingPath, ogLocale, HREFLANG } from './src/marketingMeta.ts';
import { fileURLToPath } from 'node:url';
import { buildClassicScript, buildModuleScripts } from './search-core-script.ts';
import { EARLY_PRICE, EARLY_PRICE_ENDS_AT } from './src/pricing.ts';
import { VERSION } from './src/version.ts';
import { invalidateSiteCopy, siteCopy, siteRoutes, sitePath } from './alpine/shell.ts';
import { checkFeaturePages } from './alpine/coverage.ts';
import { featuresMd, featuresPage, widgetGallery } from './alpine/features.ts';
import { templatesMd, templatesPage } from './alpine/templates.ts';
import { homePage, downloadsPage, cliPage, currentPrice } from './alpine/product.ts';

const OG_IMAGE = `${ORIGIN}/og-image.png`;

/**
 * Structured data for the homepage. The price comes from pricing.ts and the beta/list
 * choice from the env var isBetaPricing() reads in paddle.ts, so the offer cannot
 * contradict the page.
 * No aggregateRating: we have no review corpus, and inventing one risks a manual action.
 */
function jsonLd(locale: string, proPrice: number): string {
  const m = META[locale] ?? META.en!;
  const url = ORIGIN + marketingPath(locale);
  const copy = siteCopy(locale);
  const publisher = {
    '@type': 'Organization',
    '@id': `${ORIGIN}/#organization`,
    name: 'PrivacyNotes',
    url: ORIGIN,
    logo: `${ORIGIN}/marketing/brand/privacynotes-icon-color.png`,
    sameAs: [
      'https://x.com/PrivacyNotesApp',
      'https://mastodon.social/@privacynotes',
      'https://www.reddit.com/r/PrivacyNotes/',
      'https://www.youtube.com/@PrivacyNotesApp',
      'https://www.facebook.com/PrivacyNotesApp/',
      'https://github.com/LifetimeLabsHQ/PrivacyNotes.app',
    ],
  };
  const data = {
    '@context': 'https://schema.org',
    '@graph': [
      publisher,
      {
        '@type': 'WebSite',
        '@id': `${ORIGIN}/#website`,
        name: 'PrivacyNotes',
        alternateName: 'PrivacyNotes.app',
        url: `${ORIGIN}/`,
        inLanguage: HREFLANG[locale] ?? 'en',
        publisher: { '@id': `${ORIGIN}/#organization` },
      },
      {
        '@type': 'SoftwareApplication',
        '@id': `${ORIGIN}/#app`,
        name: 'PrivacyNotes',
        url,
        description: m.description,
        applicationCategory: 'ProductivityApplication',
        operatingSystem: 'Web, macOS, Windows, Linux, iOS, Android',
        softwareVersion: VERSION,
        isAccessibleForFree: true,
        downloadUrl: ORIGIN + sitePath(locale, '/downloads'),
        screenshot: `${ORIGIN}/marketing/alpine/alpine-light.png`,
        featureList: Object.values(copy.t('alpineSite.benefits', { returnObjects: true })),
        inLanguage: HREFLANG[locale] ?? 'en',
        publisher: { '@id': `${ORIGIN}/#organization` },
        offers: [
          {
            '@type': 'Offer',
            name: copy.t('shell:filesList.free'),
            price: '0',
            priceCurrency: 'USD',
            category: copy.t('shell:filesList.free'),
          },
          {
            '@type': 'Offer',
            name: 'Pro',
            price: String(proPrice),
            ...(proPrice === EARLY_PRICE && { priceValidUntil: new Date(EARLY_PRICE_ENDS_AT - 1).toISOString().slice(0, 10) }),
            priceCurrency: 'USD',
            // One payment, not a subscription - the thing the pricing page
            // exists to say, and the thing a crawler cannot infer from a number.
            category: copy.t('alpineSite.purchase'),
            url: url + '#pricing',
          },
        ],
      },
    ],
  };
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

/** The head tags that differ per locale, injected in place of the English set. */
function headFor(locale: string, proPrice: number): string {
  const m = META[locale] ?? META.en!;
  const url = ORIGIN + marketingPath(locale);
  const alternates = hreflangPairs()
    .map((p) => `<link rel="alternate" hreflang="${p.hreflang}" href="${ORIGIN}${p.path}" />`)
    .join('\n    ');
  const llmsAlt = locale === 'en' ? `\n    <link rel="alternate" type="text/markdown" href="${ORIGIN}/llms.txt" />` : '';
  return `<title>${esc(m.title)}</title>
    <meta name="description" content="${esc(m.description)}" />
    <link rel="canonical" href="${url}" />
    ${alternates}${llmsAlt}
    <meta property="og:title" content="${esc(m.title)}" />
    <meta property="og:description" content="${esc(m.description)}" />
    <meta property="og:image" content="${OG_IMAGE}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${esc(m.title)}" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="${url}" />
    <meta property="og:site_name" content="PrivacyNotes" />
    <meta property="og:locale" content="${ogLocale(locale)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:site" content="@PrivacyNotesApp" />
    <meta name="twitter:title" content="${esc(m.title)}" />
    <meta name="twitter:description" content="${esc(m.description)}" />
    <meta name="twitter:image" content="${OG_IMAGE}" />
    <meta name="twitter:image:alt" content="${esc(m.title)}" />
    ${jsonLd(locale, proPrice)}`;
}

// The block index.html hands over: everything from <title> through the last
// twitter tag. Matched rather than assembled so a hand-edit to index.html that
// moves these tags fails the build instead of silently producing two <title>
// elements per locale.
const HEAD_BLOCK = /<title>[\s\S]*?<meta name="twitter:image"[^>]*>/;

/**
 * /llms.txt: the convention AI crawlers read to learn what a site is without parsing the
 * SPA. English only, short on purpose; its companions are emitted by help-page.ts,
 * changelog-page.ts and publishedDocs.ts. Price and language count are interpolated so
 * they cannot go stale. The database schema is NOT published and must not be named here.
 */
function llmsTxt(): string {
  return `# PrivacyNotes

> An end-to-end encrypted workspace for notes, tasks, passwords, a journal, files, a calendar, contacts and bookmarks, with mood and medication tracking: your notes are encrypted on your device, before they are stored or synced. The server holds ciphertext, which under self-custody it cannot read. Hosted in Switzerland and the EU, with no ads, no trackers and no analytics of what you write.

Includes canvas (mind maps, flowcharts, boards and Excalidraw drawings), Shared Spaces live collaboration, a free local Markdown folder editor, offline voice-to-text, Ninja (Cmd/Ctrl+K), a browser extension (web clipper and password filler) and a command-line / MCP tool for scripts and AI agents.

Signing up needs no email address: a new phrase account starts in self-custody with a generated recovery phrase and nothing else. Google, Apple and GitHub sign-in are also available; when you sign up with a provider, you can choose self-custody or custodial mode (custodial mode is preselected, and lets the server store the recovery phrase encrypted under a key it holds so it can help recover access).

The free tier is a real tier, not a trial: 2 devices and 50 MB of storage, with no time limit. Pro is a one-time purchase for unlimited devices and 1 GB, with extra storage sold separately as a yearly add-on. There is no subscription for the app itself.

Available on the web, macOS, Windows, Linux, iOS and Android. The interface and help center are translated into ${Object.keys(LOCALE_TO_SLUG).length} languages.

The app is open source: the web, desktop and mobile clients, the encryption layer and the threat model are all published. The server holds your notes only as ciphertext; [SECURITY.md](https://github.com/LifetimeLabsHQ/PrivacyNotes.app/blob/main/SECURITY.md#what-we-measure) lists what else it keeps.

## Product
- [Homepage](${ORIGIN}/): what it does, what it costs, and how to get started.
- [Features](${ORIGIN}/features): browse by topic or plan, with interactive examples and Help articles.
- [Feature directory in plain text](${ORIGIN}/features.md): every shipped feature with Free or Pro tier and its Help link, in one compact file.
- [Templates](${ORIGIN}/templates): offline Markdown templates bundled inside the app, with live rendered previews and .md downloads.
- [Template directory in plain text](${ORIGIN}/templates.md): every bundled template in one compact file.
- [Downloads](${ORIGIN}/downloads): desktop and mobile apps, package managers and browser extensions.
- [Command line](${ORIGIN}/cli): setup, permissions, scripts and MCP examples.
- [Try it without signing up](https://try.privacynotes.app): the full app with sample content, running in the browser. Nothing you type is sent: a page you clip or a calendar you subscribe to is downloaded through our server, and a map is read from our map host.
- [Roadmap](${ORIGIN}/roadmap): what has shipped and what is next.
- [Changelog](${ORIGIN}/changelog): every release, newest first.

## Answers
- [Help center](${ORIGIN}/help): security, encryption, recovery phrases, sync, pricing, and step-by-step guides for exporting from another app and importing it here.
- [Question index](${ORIGIN}/llms-index.txt): every help question against the URL that answers it, each one plain text and about 900 bytes. Start here and fetch only what you need.
- [Every help answer in one file](${ORIGIN}/llms-full.txt): the same content in one fetch, when a second request is not possible (prefer llms-index.txt first to save context).
- [Every release in one file](${ORIGIN}/changelog.md): the whole changelog as plain text, newest first. Read it when the question is about what changed, what is new in a version, or where something moved.
- [Security documentation index](${ORIGIN}/docs/index.md): the published security documents as plain text, with the sections of each. Read it when the question is about the encryption, what the server can read, how to verify any of it, or how sync resolves a conflict.
- [Source, threat model and encryption code](https://github.com/LifetimeLabsHQ/PrivacyNotes.app): the repository the documents above are published from, with the clients beside them.

## Press
- [Brand assets](${ORIGIN}/brand): logos, wordmarks and usage rules.
`;
}

const products = new Map<string, () => string>();
for (const [path, render] of [['/features', featuresPage], ['/downloads', downloadsPage], ['/cli', cliPage]] as const) {
  for (const [route, locale] of siteRoutes(path)) products.set(route, () => render(locale));
}
const scripts = new Map<string, () => Promise<string>>(['client', 'explore', 'note'].map(name => {
  const entry = fileURLToPath(new URL(`./alpine/${name}.ts`, import.meta.url));
  return [`/marketing/alpine/${name}.js`, () => buildClassicScript(entry, `pn_${name}`, name + '.js')] as const;
}));
const widgetEntry = fileURLToPath(new URL('./alpine/widgets.ts', import.meta.url));
let widgetBundleCache: Promise<Map<string, string>> | null = null;
function widgetBundle(): Promise<Map<string, string>> {
  return (widgetBundleCache ??= buildModuleScripts(widgetEntry, '/marketing/alpine/', 'widgets.js', 'w'));
}
const templatesPreviewEntry = fileURLToPath(new URL('./templates-preview-script.ts', import.meta.url));
let templatesPreviewCache: Promise<string> | null = null;
// Keep the static `/templates` preview script self-contained and off React,
// Tauri, and the 390+ locale chunks: the page is English-only and its bundled
// templates do not use KaTeX, ABC notation, doodles, or custom icon packs.
function templatesPreviewSlimPlugin(): Plugin {
  const VIRTUAL_I18N = '\0pn-tpl-i18n';
  const VIRTUAL_THEME = '\0pn-tpl-theme';
  const VIRTUAL_INTL = '\0pn-tpl-intl';
  const VIRTUAL_EMPTY = '\0pn-tpl-empty';
  const SKIP_RE = /(?:^|\/)(?:katex|markdownHighlight|lookIconsLoader|doodleExport|abcRender)(?:\.ts)?$/;
  const I18N_RE = /(?:^|\/)i18n(?:\.ts)?$/;
  const THEME_RE = /(?:^|\/)theme(?:\.ts)?$/;
  const INTL_RE = /(?:^|\/)intlFormat(?:\.ts)?$/;
  return {
    name: 'pn-templates-preview-slim',
    enforce: 'pre',
    resolveId(source, importer) {
      if (I18N_RE.test(source)) return VIRTUAL_I18N;
      if (THEME_RE.test(source) && importer?.includes('markdownRender')) return VIRTUAL_THEME;
      if (INTL_RE.test(source) && importer?.includes('markdownRender')) return VIRTUAL_INTL;
      if (SKIP_RE.test(source)) return VIRTUAL_EMPTY;
      return null;
    },
    load(id) {
      if (id === VIRTUAL_I18N) {
        return `const LABELS = {
  'shell:alerts.label': 'Alert',
  'shell:repeat.label': 'Repeat',
  'shell:repeat.dailySingle': 'Daily',
  'shell:repeat.daily': 'Every {{count}} days',
  'shell:taskReminder.everyWeek': 'Weekly',
  'shell:taskReminder.everyWeeks': 'Every {{count}} weeks',
  'shell:taskReminder.everyMonth': 'Monthly',
  'shell:taskReminder.everyMonths': 'Every {{count}} months',
  'shell:taskReminder.everyYear': 'Yearly',
  'shell:taskReminder.everyYears': 'Every {{count}} years',
  'shell:taskReminder.weekdaysShort': 'Weekdays',
  'shell:taskReminder.afterDone': '{{count}} {{unit}} after done',
  'shell:repeat.units.day': 'day',
  'shell:repeat.units.week': 'week',
  'shell:repeat.units.month': 'month',
  'shell:repeat.units.year': 'year',
};
export const activeLocale = () => 'en';
export const preferredLocale = () => 'en';
export const ensureLocaleLoaded = async () => {};
export default {
  language: 'en',
  exists: (k) => k in LABELS,
  t: (k, opts) => {
    let s = LABELS[k] ?? k;
    if (opts && typeof opts === 'object') {
      if (k.startsWith('shell:repeat.units.') && Number(opts.count) !== 1) s += 's';
      for (const [key, val] of Object.entries(opts)) s = s.replaceAll('{{' + key + '}}', String(val));
    }
    return s;
  },
};`;
      }
      if (id === VIRTUAL_THEME) {
        return `export const getFavicons = () => false;
export const checkedTaskInlineStyle = () => 'text-decoration:line-through;opacity:0.6';`;
      }
      if (id === VIRTUAL_INTL) {
        return `export const formatDay = (day) => {
  const [y, m, d] = String(day).split('-').map(Number);
  return y && m && d ? new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' }).format(new Date(y, m - 1, d)) : String(day);
};`;
      }
      if (id === VIRTUAL_EMPTY) {
        return `export default { renderToString: () => '' };
export const highlightCode = () => null;
export const codeLanguageLabel = () => null;
export const loadLookPaths = async () => ({});
export const doodleHtml = () => null;
export const renderAbcToHtml = () => null;`;
      }
      return null;
    },
  };
}
function templatesPreviewScript(): Promise<string> {
  return (templatesPreviewCache ??= buildClassicScript(
    templatesPreviewEntry,
    'pn_templates_preview',
    'templates-preview.js',
    [templatesPreviewSlimPlugin()],
  ));
}

export function marketingShellPlugin(): Plugin {
  let building = false;
  let website = false;
  let discount = false;
  const homepage = (locale: string) => {
    const price = currentPrice(discount);
    return homePage(headFor(locale, price), price, locale);
  };
  return {
    name: 'pn-marketing-shell',
    configResolved(config) {
      building = config.command === 'build';
      website = config.env.VITE_DEMO_MODE !== 'true';
      // Beta Pages links to the public checkout and builds without its billing settings.
      discount = !!config.env.VITE_PADDLE_BETA_DISCOUNT_ID || process.env.CF_PAGES === '1';
    },
    configureServer(server) {
      const invalidate = (file: string) => {
        invalidateSiteCopy(file);
        widgetBundleCache = null;
        templatesPreviewCache = null;
      };
      server.watcher.on('change', invalidate).on('add', invalidate);
      server.middlewares.use((req, res, next) => {
        if (!req.url || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
        // Connect keeps originalUrl for the classic renderer. No /old files ship.
        if (/^\/old\/(?:help|themes|brand|roadmap|licenses|changelog)(?:[/?]|$)/.test(req.url)) {
          req.url = req.url.slice(4);
          return next();
        }
        const [pathname = '', query] = req.url.split(/\?(.*)/, 2);
        if (pathname === '/features.md') {
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          return res.end(featuresMd());
        }
        if (pathname === '/templates.md') {
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          return res.end(templatesMd());
        }
        if (pathname === '/templates' || pathname === '/templates/') {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          return res.end(templatesPage());
        }
        if (pathname === '/marketing/alpine/templates-preview.js') {
          templatesPreviewScript().then(code => {
            res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
            res.end(code);
          }, next);
          return;
        }
        if (pathname === '/marketing/alpine/widgets.js' || pathname.startsWith('/marketing/alpine/w/')) {
          widgetBundle().then(files => {
            const code = files.get(pathname);
            if (!code) return next();
            res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
            res.end(code);
          }, next);
          return;
        }
        const script = scripts.get(pathname);
        if (script) {
          res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
          script().then(code => res.end(code), next);
          return;
        }
        const clean = pathname.replace(/\/$/, '');
        const route = clean === '/download' || clean === '/en/downloads' ? '/downloads' : clean;
        // Redirect before the other page handlers. Only site slugs can become a Location.
        if (route !== pathname && /^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/i.test(route)) {
          res.writeHead(301, { Location: route + (query ? '?' + query : '') });
          return res.end();
        }
        const locale = localeFromPath(route);
        const render = route === '/widgets' ? widgetGallery : website && locale && LOCALE_TO_SLUG[locale] === route ? () => homepage(locale) : products.get(route);
        if (!render) return next();
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(render());
      });
    },
    async generateBundle() {
      const english = homepage('en');
      for (const [locale, slug] of Object.entries(LOCALE_TO_SLUG)) {
        this.emitFile({ type: 'asset', fileName: slug.slice(1) + '/index.html', source: locale === 'en' ? english : homepage(locale) });
      }
      this.emitFile({ type: 'asset', fileName: 'llms.txt', source: llmsTxt() });
      for (const [route, render] of products) {
        const source = render();
        if (route === '/features') checkFeaturePages(english, source);
        this.emitFile({ type: 'asset', fileName: route.slice(1) + '/index.html', source });
      }
      this.emitFile({ type: 'asset', fileName: 'features.md', source: featuresMd() });
      this.emitFile({ type: 'asset', fileName: 'templates/index.html', source: templatesPage() });
      this.emitFile({ type: 'asset', fileName: 'templates.md', source: templatesMd() });
      for (const [route, script] of scripts) {
        this.emitFile({ type: 'asset', fileName: route.slice(1), source: await script() });
      }
      for (const [route, code] of await buildModuleScripts(widgetEntry, '/marketing/alpine/', 'widgets.js', 'w')) {
        this.emitFile({ type: 'asset', fileName: route.slice(1), source: code });
      }
      this.emitFile({ type: 'asset', fileName: 'marketing/alpine/templates-preview.js', source: await templatesPreviewScript() });
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        if (website) html = html.replace('src="/theme-boot.js"', 'src="/theme-boot.js" data-website');
        if (!building) return html;
        if (!HEAD_BLOCK.test(html)) {
          throw new Error(
            'pn-marketing-shell: could not find the <title>...twitter:image block in index.html. ' +
              'The head was reshaped - re-check this plugin before shipping.'
          );
        }
        // The apex is English and keeps its own file; it just gains the tags it
        // never had (canonical, hreflang, og:locale/site_name, twitter:site, JSON-LD).
        return html.replace(HEAD_BLOCK, headFor('en', currentPrice(discount)));
      },
    },
  };
}
