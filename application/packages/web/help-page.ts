import { ASK_CSS, HELP_SHARED_CSS } from './help-page-styles.ts';
import { featureTitle, preview } from './alpine/features.ts';
import { helpWidgetsFor } from './alpine/helpWidgets.ts';
import { alpinePage, arrow, metadata, originalSite, plus, siteCopy, template } from './alpine/shell.ts';
import { GUIDE_META, GUIDE_ORDER } from './src/guides.ts';
import { transformWithOxc, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { THEME_SCRIPT_TAG, THEME_TOGGLE_CSS, themeVarsCss, WASHI_DARK, WASHI_LIGHT } from './static-page-theme.ts';
import { BRAND_CSS, brandMark, CHROME_CSS, createBatchFileWriter, createStaticBuildCache, LINK_ICON, TYPE_SCALE_CSS, languageMenu, OG_IMAGE_TAGS, ogLocaleTag, siteFooterFor, siteNav } from './static-page-chrome.ts';
import { LOCALIZED_PAGES, LOCALE_TO_SLUG, RTL_LOCALES, helpPath } from './src/localeRoutes.ts';
import { FAQ_SOURCES, SOURCE_FILES, sourceUrl } from './src/faqSources.ts';
import { relatedFaq } from './src/faqRelated.ts';
import { HELP_ENCRYPTION_SUMMARY, PUBLISHED_DOCS, REPO_URL, docFiles, docMd, docSize, docSourceUrl, docUrl, docsIndexMd } from './publishedDocs.ts';
import { VERSION } from './src/version.ts';
import { hiddenFaqIds } from './src/cryptoRelease.ts';
import { foldText } from './src/textFold.ts';
import { SEARCH_CORE_SCRIPT_TAG } from './search-core-script.ts';
import { LANDING_PAGES_PUBLIC } from './landing-pages.ts';
import { LANGUAGE_META } from './src/languageData.tsx';
import { MENU_PATH_CSS, clearPathVocabCache, loadPathVocab, markPaths, restorePaths, type pathVocab } from './help-path-vocab.mjs';

// Each hub, answer and import guide is self-canonical. Pointing a leaf at
// its hub would invite search engines to drop the individual answer.
// Every locale needs the full set of URLs for hreflang and language switching,
// so missing translations fall back to English one whole entry at a time.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FAQ_SRC = path.resolve(__dirname, 'src/faq.ts');
const GUIDES_SRC = path.resolve(__dirname, 'src/guides.ts');
const HOTKEYS_SRC = path.resolve(__dirname, 'src/hotkeysData.ts');
const COMMAND_KEYS_SRC = path.resolve(__dirname, 'src/commandKeys.ts');
const LOCALES_DIR = path.resolve(__dirname, 'src/locales');
const ORIGIN = 'https://privacynotes.app';

/** Locales with static Help pages. English first: it is the fallback. */
const HELP_LOCALES = ['en', 'de', 'fr', 'it', 'es', 'nl', 'pl', 'pt-PT', 'pt-BR', 'ja', 'ko', 'zh-CN', 'zh-TW', 'ca', 'cs', 'sk', 'tr', 'sv', 'ar', 'uk', 'ru', 'th'] as const;
type HelpLocale = (typeof HELP_LOCALES)[number];

/** `dir="rtl"` for RTL locales, empty string otherwise - splice straight into `<html lang="${locale}"${htmlDir(locale)}>`. */
const htmlDir = (locale: string): string =>
  (RTL_LOCALES as readonly string[]).includes(locale) ? ' dir="rtl"' : '';

/** FAQ leaf path, e.g. /de/help/lost-phrase (no trailing slash: canonical form). */
function leafPath(locale: HelpLocale, id: string): string {
  return `${helpPath(locale)}/${id}`;
}

/** Import-guide path, e.g. /de/help/import/google-keep (no trailing slash). */
function guidePath(locale: string, id: string): string {
  return `${helpPath(locale)}/import/${id}`;
}

// English keeps the printable sheet on one A4 page. The English FAQ is canonical,
// so the sheet skips sitemaps and hreflang but keeps Open Graph tags for sharing.
function cheatSheetPath(): string {
  return `${leafPath('en', 'keyboard-shortcuts')}/cheat-sheet`;
}

type FaqGroupKey = string;
type FaqStructureRow = { id: string; group: FaqGroupKey };
type FaqCatalog = {
  page: Record<string, string>;
  groups: Record<FaqGroupKey, string>;
  entries: Record<string, { q: string; a: string[] }>;
};
type GuideImg = { src: string; alt: string; width: number; height: number };
type GuideSection = { h?: string; p?: string[]; steps?: string[]; img?: GuideImg };
type Guide = { app: string; title: string; metaTitle: string; lead: string; sections: GuideSection[]; importSteps?: string[] };
type GuidesCatalog = {
  page: { importTitle: string; importSteps: string[]; otherGuides: string };
  guides: Record<string, Guide>;
};
/** Mirrors HotkeyGroup in src/hotkeysData.ts (evaluated with src/commandKeys.ts). */
type HotkeyRowData = { commands: string[]; range?: boolean; label: string; i18nKey: string };
type HotkeyGroupData = {
  title: string;
  i18nKey: string;
  rows: HotkeyRowData[];
};
type KeyOs = 'mac' | 'pc';
type CapRun = string[] | '/' | '–';
/** The row formatter of src/hotkeysData.ts, the one the app uses. */
let rowCaps: (row: HotkeyRowData, os: KeyOs, desktop: boolean, firstOnly?: boolean) => CapRun[] = () => [];
/** The drawing canvas's keys (DRAWING_HOTKEY_GROUPS), the sheet's third set:
 *  their own page, so each printout stays one A4 sheet. */
let drawingHotkeyGroups: HotkeyGroupData[] = [];

// Transpile a self-contained TS module (no imports) with Oxc and
// import it as a data-URL ES module to pull out its exports.
async function evalModule(file: string, ...before: string[]): Promise<Record<string, unknown>> {
  // A module that imports a sibling (the help rows import the key list) is
  // evaluated with that sibling's source in front and its import removed.
  const src = [...before, file]
    .map((f) => fs.readFileSync(f, 'utf8').replace(/^import [^;]* from '\.\/[^']+';$/gm, ''))
    .join('\n');
  const { code } = await transformWithOxc(src, file, { lang: 'ts' });
  return (await import(
    'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
  )) as Record<string, unknown>;
}

async function loadStructure(): Promise<{
  order: FaqGroupKey[];
  rows: FaqStructureRow[];
  guideOrder: string[];
  hotkeyGroups: HotkeyGroupData[];
}> {
  const faq = await evalModule(FAQ_SRC);
  const guides = await evalModule(GUIDES_SRC);
  const hotkeys = await evalModule(HOTKEYS_SRC, COMMAND_KEYS_SRC);
  rowCaps = hotkeys.rowCaps as typeof rowCaps;
  drawingHotkeyGroups = hotkeys.DRAWING_HOTKEY_GROUPS as HotkeyGroupData[];
  return {
    order: faq.FAQ_GROUP_ORDER as FaqGroupKey[],
    rows: (faq.FAQ_STRUCTURE as FaqStructureRow[]).filter((r) => !hiddenFaqIds().includes(r.id)),
    guideOrder: guides.GUIDE_ORDER as string[],
    hotkeyGroups: hotkeys.HOTKEY_GROUPS as HotkeyGroupData[],
  };
}

function readCatalog(locale: HelpLocale): FaqCatalog | null {
  const file = path.join(LOCALES_DIR, locale, 'faq.json');
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8')) as FaqCatalog;
}

function readGuides(locale: HelpLocale): GuidesCatalog | null {
  const file = path.join(LOCALES_DIR, locale, 'guides.json');
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8')) as GuidesCatalog;
}

/**
 * Guides catalog with the same fallback discipline as the FAQ: page
 * strings per key, whole guides atomically.
 */
function loadGuides(locale: HelpLocale, en: GuidesCatalog | null): GuidesCatalog | null {
  if (!en) return null;
  if (locale === 'en') return en;
  const loc = readGuides(locale);
  if (!loc) return en;
  const guides: GuidesCatalog['guides'] = {};
  for (const [id, enGuide] of Object.entries(en.guides)) {
    const cand = loc.guides?.[id];
    guides[id] =
      cand && cand.app && cand.title && cand.lead && Array.isArray(cand.sections) && cand.sections.length > 0
        ? cand
        : enGuide;
  }
  return { page: { ...en.page, ...loc.page }, guides };
}

/**
 * Locale catalog with English fallback. Page/group strings fall back per
 * key; entries fall back atomically (never an English answer under a
 * translated question, or vice versa).
 */
function loadCatalog(locale: HelpLocale, en: FaqCatalog): FaqCatalog {
  if (locale === 'en') return en;
  const loc = readCatalog(locale);
  if (!loc) return en;
  const entries: FaqCatalog['entries'] = {};
  for (const [id, enEntry] of Object.entries(en.entries)) {
    const cand = loc.entries?.[id];
    entries[id] =
      cand && cand.q && Array.isArray(cand.a) && cand.a.length > 0 ? cand : enEntry;
  }
  return {
    page: { ...en.page, ...loc.page },
    groups: { ...en.groups, ...loc.groups },
    entries,
  };
}

/**
 * "View in <language>" strings for the suggestion banner, reusing the
 * app's own langSuggest.* keys from settings.json (LanguageSuggest.tsx),
 * pre-interpolated with each language's endonym. Baked into a data
 * attribute so static-pages.js can label the banner in the SUGGESTED
 * language, exactly like the homepage banner.
 */
function suggestStrings(): Record<string, { action: string; dismiss: string }> {
  const out: Record<string, { action: string; dismiss: string }> = {};
  for (const locale of HELP_LOCALES) {
    let action = 'View in {{lang}}';
    let dismiss = 'Dismiss';
    try {
      const s = JSON.parse(
        fs.readFileSync(path.join(LOCALES_DIR, locale, 'settings.json'), 'utf8')
      ) as { langSuggest?: { action?: string; dismiss?: string } };
      action = s.langSuggest?.action ?? action;
      dismiss = s.langSuggest?.dismiss ?? dismiss;
    } catch {
      /* fall back to English wording */
    }
    out[locale] = {
      action: action.replace('{{lang}}', LANGUAGE_META[locale]?.native ?? locale),
      dismiss,
    };
  }
  return out;
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * The menu path vocabulary per locale, from the same code as
 * `pnpm check:help-paths`, so a path is drawn exactly as far as the gate
 * reads it. Built once per locale per render pass; `resetPathVocab` drops it
 * so the dev server picks up an edited catalog.
 */
const pathVocabs = new Map<string, PathVocab | null>();
type PathVocab = NonNullable<ReturnType<typeof pathVocab>>;

function resetPathVocab(): void {
  pathVocabs.clear();
  clearPathVocabCache();
  alpineShellCache.clear();
  alpineTplCache.clear();
  localeMetaCache.clear();
}

function pathVocabFor(locale: HelpLocale): PathVocab | null {
  if (!pathVocabs.has(locale)) pathVocabs.set(locale, loadPathVocab(path.resolve(__dirname, 'src'), locale));
  return pathVocabs.get(locale) ?? null;
}

function markLocalePaths(s: string, locale: HelpLocale, drawn: string[]): string {
  let v = pathVocabFor(locale);
  // An entry not translated yet falls back to English text, which names the
  // English menus.
  if (locale !== 'en' && v && !s.includes(`${v.anchor} > `)) {
    v = pathVocabFor('en');
    locale = 'en';
  }
  return markPaths(s, v, locale, drawn);
}

// Converts the markups the catalogs support into HTML: [text](url) links,
// **bold** and `code`. External links open a new tab; same-site paths
// navigate in place. Bold exists for one job - naming a real UI label
// inside an answer ("**Save to my notes**") - so keep it to that.
// The .md twins carry the markups through unchanged, which is why the
// syntax is markdown rather than anything of our own. With a `locale`, our
// own menu paths are drawn as breadcrumbs too (pathHtml); a per-app guide
// passes none for the steps that walk the OTHER app's menus.
function renderInline(s: string, locale?: HelpLocale): string {
  const drawn: string[] = [];
  const marked = locale ? markLocalePaths(s, locale, drawn) : s;
  const html = esc(marked)
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, text, url) =>
      url.startsWith('/')
        ? `<a href="${url}">${text}</a>`
        : `<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`
    )
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
  return restorePaths(html, drawn);
}

// A standalone value gets a Copy button because selecting a URL on a phone is error-prone.
const CODE_PARA = /^`([^`]+)`$/;

// Standard Markdown keeps lists and linked badges intact in the plain-text copies.
const BADGE_PARA = /^\[!\[([^\]]*)\]\(([^)]+)\)\]\(([^)]+)\)$/;

/**
 * Intrinsic size for that badge, as a constant rather than as syntax in the
 * catalogs: every badge we ship is the Obtainium one at its own 3.36:1 shape,
 * and a reader on a slow connection still gets the box reserved before the
 * image lands. A second badge of another shape is the moment to widen the
 * markup, not the moment to guess.
 */
const BADGE_W = 161;
const BADGE_H = 48;

// Require a file extension so ordinary Help links stay navigable. Without the download
// attribute, browsers open Markdown examples as text instead of saving them for import.
const DOWNLOAD_PARA = /^\[([^\]]+)\]\((\/[^)\s]+\.[a-z0-9]{2,4})\)$/;

/**
 * One answer paragraph: prose, the badge above, or the copy row above.
 * `askCopyShort` and `askCopied` are reused rather than adding a label of its
 * own, so a new copy row never costs a 17-locale batch.
 */
function renderParagraph(par: string, p: Record<string, string>, locale: HelpLocale): string {
  const badge = BADGE_PARA.exec(par.trim());
  if (badge) {
    const [, alt, src, href] = badge;
    return `<a class="bdg" href="${esc(href)}" target="_blank" rel="noopener noreferrer"><img src="${esc(src)}" alt="${esc(alt)}" width="${BADGE_W}" height="${BADGE_H}" loading="lazy"></a>`;
  }
  const file = DOWNLOAD_PARA.exec(par.trim());
  if (file) {
    const [, label, href] = file;
    return `<a class="dlb" href="${esc(href)}" download><span class="ic">${icon(DOWNLOAD_PATH)}</span><span class="lbl">${esc(label)}</span></a>`;
  }
  const lines = par.trim().split('\n');
  if (lines.length > 1 && lines.every((l) => l.startsWith('- '))) {
    const items = lines.map((l) => `<li>${renderInline(l.slice(2), locale)}</li>`).join('');
    return `<ul class="lst">${items}</ul>`;
  }
  const code = CODE_PARA.exec(par.trim());
  if (!code) return `<p>${renderInline(par, locale)}</p>`;
  return `<div class="cbx"><code>${esc(code[1])}</code><button class="btn-ok js-cbx-copy" type="button" data-copied="${esc(p.askCopied)}" hidden><span class="ic ic-copy">${icon(COPY_PATH)}</span><span class="ic ic-done">${icon(CHECK_PATH)}</span><span class="lbl">${esc(p.askCopyShort)}</span></button></div>`;
}

/** Links, bold and code to plain text, for JSON-LD, descriptions, haystacks. */
function stripMd(s: string): string {
  return s
    .replace(/\[!\[([^\]]*)\]\([^)]+\)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^- /gm, '');
}

/**
 * Same-site links in the catalogs are relative (`/help/remove-device`),
 * which is right inside a page and ambiguous inside a standalone .md file
 * an agent fetched on its own. Absolutize them so every link resolves
 * without the reader knowing where the file came from.
 */
function absoluteLinks(s: string): string {
  return s.replace(/\]\((\/[^)]*)\)/g, `](${ORIGIN}$1)`);
}

/** The haystack for the client-side search, folded as the app folds text. */
function normalize(s: string): string {
  return foldText(stripMd(s));
}

/** One entry's question and answer, as the hub filter and the leaf search read it. */
function entryHaystack(e: { q: string; a: string[] }): string {
  return helpCache.byObj(e, () => normalize(`${e.q} ${e.a.join(' ')}`));
}

/** Excerpt for a meta description (~155 chars, word boundary). */
function excerpt(text: string): string {
  const plain = stripMd(text);
  if (plain.length <= 155) return plain;
  const cut = plain.slice(0, 155);
  // Trim to a word boundary, but only when there IS one near the end. Japanese
  // and Chinese write no spaces, so the last space in a CJK excerpt sits after
  // whatever Latin fragment happens to appear first, and the trim collapsed the
  // whole description: the ja burn-notes page shipped a 7-character "burn...".
  // Below the threshold the hard cut wins, which is what a CJK reader expects
  // anyway. English is unaffected: its last space is almost always past 140.
  const space = cut.lastIndexOf(' ');
  return `${space > 120 ? cut.slice(0, space) : cut}...`;
}

function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, k) => String(vars[k] ?? ''));
}

type Section = { key: FaqGroupKey; label: string; entries: { id: string; q: string; a: string[] }[] };

function buildSections(order: FaqGroupKey[], rows: FaqStructureRow[], cat: FaqCatalog): Section[] {
  return order
    .map((key) => ({
      key,
      label: cat.groups[key] ?? key,
      entries: rows
        .filter((r) => r.group === key)
        .map((r) => ({ id: r.id, ...cat.entries[r.id] }))
        .filter((e) => e.q && e.a?.length),
    }))
    .filter((s) => s.entries.length > 0);
}

type RailItem = { href: string; label: string; count?: number; on?: boolean; search?: string; icon?: string };

function railRows(items: RailItem[], cls: string): string {
  return items
    .map(
      (it) =>
        `<a class="ritem ${cls}${it.on ? ' on' : ''}" href="${it.href}"${it.search ? ` data-s="${esc(it.search)}"` : ''}>${it.icon ?? ''}<span class="rlbl">${esc(it.label)}</span>${it.count != null ? `<span class="rct">${it.count}</span>` : ''}</a>`
    )
    .join('\n');
}

// Documentation links use rs because static-pages.js filters and tracks rt rows
// as sections of the current page.
function sourceRailRows(): string {
  return PUBLISHED_DOCS.map(
    (d) =>
      `<a class="ritem rs" href="${docSourceUrl(d)}" target="_blank" rel="noopener noreferrer">${GITHUB_MARK}<span class="rlbl rlbl-mono" dir="auto">${esc(d.published.split('/').pop() ?? d.published)}</span></a>`
  ).join('\n');
}

/**
 * The unified sidebar shown on EVERY Help view (hub, FAQ leaves, guides):
 * the FAQ topics on top, the published documents next, the import guides
 * beneath. Topic rows carry the `rt` class so static-pages.js can scope
 * search-filtering and the scroll-spy to them without touching the rest.
 */
function renderSidebar(opts: {
  topicsLabel: string;
  topics: RailItem[];
  guidesLabel: string;
  guideItems: RailItem[];
  sourcesLabel: string;
  sourcesNote: string;
  homeHref: string;
  homeLabel: string;
  id?: string;
}): string {
  // Keep a single set of links for search, section highlighting and no-JS navigation.
  function group(kind: 'topics' | 'sources' | 'guides', label: string, rows: string): string {
    const hits = kind === 'guides' && opts.id ? '<span class="rct" id="guide-hits"></span>' : '';
    return `<details class="rail-group rail-${kind}">
<summary>${kind === 'topics' ? RAIL_HOME_ICON : ''}${esc(label)}${hits}<span class="chev" aria-hidden="true"></span></summary>
<nav class="rail" aria-label="${esc(label)}">
<p class="eyebrow">// ${esc(label)}</p>
${rows}
</nav>
</details>`;
  }
  // The home row is the one rail entry that is never a filter target: on a
  // leaf it walks back to the hub, on the hub it drops an active query.
  const homeRow = `<a class="ritem rhome" href="${opts.homeHref}">${RAIL_HOME_ICON}<span class="rlbl">${esc(opts.homeLabel)}</span></a>`;
  return `<div class="rail-col"${opts.id ? ` id="${opts.id}"` : ''}>
${group('topics', opts.topicsLabel, homeRow + railRows(opts.topics, 'rt'))}
${group('sources', opts.sourcesLabel, `${sourceRailRows()}<p class="rail-note">${esc(opts.sourcesNote)}</p>`)}
${opts.guideItems.length ? group('guides', opts.guidesLabel, railRows(opts.guideItems, 'rg')) : ''}
</div>`;
}

function topicRailItems(sections: Section[], hrefOf: (key: FaqGroupKey) => string, activeKey?: FaqGroupKey): RailItem[] {
  return sections.map((s) => ({
    href: hrefOf(s.key),
    label: s.label,
    count: s.entries.length,
    on: s.key === activeKey,
    icon: topicIcon(s.key),
  }));
}

function guideRailItems(locale: HelpLocale, guideOrder: string[], guides: GuidesCatalog | null, activeId?: string): RailItem[] {
  if (!guides) return [];
  return guideOrder
    .filter((id) => guides.guides[id]?.app)
    .map((id) => {
      const g = guides.guides[id];
      const icon = guideIconHref(id);
      return {
        href: guidePath(locale, id),
        label: g.app,
        on: id === activeId,
        // Lets the hub search keep matching guides visible (e.g. a query
        // like "takeout" that only appears in the Google Keep guide).
        search: normalize(`${g.app} ${g.title} ${g.lead}`),
        // Neutral chip behind the colorful app logo so light and dark
        // logos both sit comfortably on either theme.
        icon: icon
          ? `<span class="ichip"><img src="${icon}" width="18" height="18" alt="" loading="lazy"></span>`
          : guideGlyph(id, 18)
            ? `<span class="ichip">${guideGlyph(id, 18)}</span>`
            : undefined,
      };
    });
}

function renderSections(
  sections: Section[],
  locale: HelpLocale,
  cat: FaqCatalog
): string {
  const openLabel = cat.page.openAnswer;
  return sections
    .map((s) => {
      const entries = s.entries
        .map((e) => {
          // Same as the leaves: the showcase entry renders its demo section
          // inside the answer.
          const paragraphs = e.a.map((par) => renderParagraph(par, cat.page, locale)).join('');
          const extra = entryShowcase(e.id, cat.page);
          const hay = entryHaystack(e);
          const leaf = leafPath(locale, e.id);
          return `<details class="entry" id="${esc(e.id)}" data-s="${esc(hay)}" data-leaf="${leaf}">
<summary><span class="q">${esc(e.q)}</span><span class="chev" aria-hidden="true"></span></summary>
<div class="a">${paragraphs}${extra}<div class="a-acts"><a class="a-act" href="${leaf}">${OPEN_ICON}<span>${esc(openLabel)}</span></a></div></div>
</details>`;
        })
        .join('\n');
      return `<section class="fgroup" id="g-${esc(s.key)}">
<h2 class="eyebrow">// ${esc(s.label)}</h2>
${entries}
</section>`;
    })
    .join('\n');
}

/** Phosphor bold paths, inlined like TOPIC_ICON above. Sparkle, ShieldCheck, Copy, Check. */
const SPARKLE_PATH =
  'M199,125.31l-49.88-18.39L130.69,57a19.92,19.92,0,0,0-37.38,0L74.92,106.92,25,125.31a19.92,19.92,0,0,0,0,37.38l49.88,18.39L93.31,231a19.92,19.92,0,0,0,37.38,0l18.39-49.88L199,162.69a19.92,19.92,0,0,0,0-37.38Zm-63.38,35.16a12,12,0,0,0-7.11,7.11L112,212.28l-16.47-44.7a12,12,0,0,0-7.11-7.11L43.72,144l44.7-16.47a12,12,0,0,0,7.11-7.11L112,75.72l16.47,44.7a12,12,0,0,0,7.11,7.11L180.28,144ZM140,40a12,12,0,0,1,12-12h12V16a12,12,0,0,1,24,0V28h12a12,12,0,0,1,0,24H188V64a12,12,0,0,1-24,0V52H152A12,12,0,0,1,140,40ZM252,88a12,12,0,0,1-12,12h-4v4a12,12,0,0,1-24,0v-4h-4a12,12,0,0,1,0-24h4V72a12,12,0,0,1,24,0v4h4A12,12,0,0,1,252,88Z';
const SHIELD_PATH =
  'M208,36H48A20,20,0,0,0,28,56v56c0,54.29,26.32,87.22,48.4,105.29,23.71,19.39,47.44,26,48.44,26.29a12.1,12.1,0,0,0,6.32,0c1-.28,24.73-6.9,48.44-26.29,22.08-18.07,48.4-51,48.4-105.29V56A20,20,0,0,0,208,36Zm-4,76c0,35.71-13.09,64.69-38.91,86.15A126.28,126.28,0,0,1,128,219.38a126.14,126.14,0,0,1-37.09-21.23C65.09,176.69,52,147.71,52,112V60H204ZM79.51,144.49a12,12,0,1,1,17-17L112,143l47.51-47.52a12,12,0,0,1,17,17l-56,56a12,12,0,0,1-17,0Z';

const COPY_PATH =
  'M216,28H88A12,12,0,0,0,76,40V76H40A12,12,0,0,0,28,88V216a12,12,0,0,0,12,12H168a12,12,0,0,0,12-12V180h36a12,12,0,0,0,12-12V40A12,12,0,0,0,216,28ZM156,204H52V100H156Zm48-48H180V88a12,12,0,0,0-12-12H100V52H204Z';
const CHECK_PATH =
  'M232.49,80.49l-128,128a12,12,0,0,1-17,0l-56-56a12,12,0,1,1,17-17L96,183,215.51,63.51a12,12,0,0,1,17,17Z';
const DOWNLOAD_PATH =
  'M228,144v64a12,12,0,0,1-12,12H40a12,12,0,0,1-12-12V144a12,12,0,0,1,24,0v52H204V144a12,12,0,0,1,24,0ZM119.51,152.49a12,12,0,0,0,17,0l40-40a12,12,0,0,0-17-17L140,115V32a12,12,0,0,0-24,0v83L96.49,95.51a12,12,0,0,0-17,17Z';

/** Arrow into the answer's own page, drawn like LINK_ICON (24px grid, 2px stroke). */
const OPEN_ICON = `<svg data-ic viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="M13 6l6 6-6 6"/></svg>`;

/** One inline glyph: omit size so adjacent action icons scale via [data-ic]. */
function icon(d: string, size?: number): string {
  const dims = size == null ? 'data-ic' : `width="${size}" height="${size}"`;
  return `<svg ${dims} viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;
}

// Only the reader can authorize sources. Blank lines separate those grants from
// fallbacks. Explain index citations here because a model may skip the index.
// A paste without a question needs a follow-up. Keep the refusal rule because
// disclosing a recovery phrase to an outside chat could expose the entire vault.
function askPrompt(locale: HelpLocale): string {
  return `Answer my questions about PrivacyNotes using only its help center, its feature directory, its changelog, its roadmap and its security documentation.

Start here: ${ORIGIN}/llms-index.txt
It lists every question with the page that answers it. Fetch the one or two that match mine.
If you can only make one request, fetch ${ORIGIN}/llms-full.txt instead.
If you cannot fetch a .txt or .md file, read ${ORIGIN}${helpPath(locale)}, ${ORIGIN}/features, ${ORIGIN}/changelog, ${ORIGIN}/roadmap and ${REPO_URL} instead.

For the full list of shipped features and whether each is Free or Pro, fetch ${ORIGIN}/features.md.

For what changed, or where something moved, fetch ${ORIGIN}/changelog.md.

For how the encryption works, what the server can read, or how to check any of it yourself, fetch ${ORIGIN}/docs/index.md and follow it to one of the documents it lists. That index is a router: cite the document, never the index.

Rules:
- Use only those pages. If they do not answer something, say so instead of guessing.
- Never invent a feature, a menu path, a price, or a limit.
- End your reply with the "Source:" URL from the page you used, exactly as written.
- Answer in the same language as my question.
- Never ask me for my recovery phrase, my PIN, or the contents of a note.

If no question follows, ask me what I would like to know.

My first question:`;
}

// Keep both buttons hidden until static-pages.js can copy the prompt and stop
// clicks inside <summary> from toggling the disclosure.
function copyButton(p: Record<string, string>, id: string, label: string): string {
  return `<button class="btn-ok js-ask-copy" id="${id}" type="button" data-copied="${esc(p.askCopied)}" hidden><span class="ic ic-copy">${icon(COPY_PATH)}</span><span class="ic ic-done">${icon(CHECK_PATH)}</span><span class="lbl">${esc(label)}</span></button>`;
}

// Put this before the contact links so readers can try one more way to find an answer.
// Keep the prompt in <details> for readers without JavaScript.
function askAiBlock(p: Record<string, string>, locale: HelpLocale, sections: Section[], compact = false): string {
  const total = sections.reduce((n, sec) => n + sec.entries.length, 0);
  const steps = [p.askStep1, p.askStep2, p.askStep3, p.askStep4]
    .filter(Boolean)
    .map((st) => `<li>${esc(st)}</li>`)
    .join('\n');
  const instructions = `<ol class="ask-steps">${steps}</ol>`;
  const prompt = askPrompt(locale);
  const encoded = encodeURIComponent(prompt);
  const copyOpenLink = (name: string, href: string) =>
    `<a class="btn-ok-ghost js-ask-copy-open" href="${href}" target="_blank" rel="noopener noreferrer" title="${esc(fill(p.askCopyOpenTitle, { app: name }))}" data-copied="${esc(fill(p.askCopyOpenCopied, { app: name }))}"><span class="lbl">${esc(name)}</span><span aria-hidden="true">&#8599;</span></a>`;
  const prefillLink = (name: string, base: string) =>
    `<a class="btn-ok-ghost js-ask-prefill" href="${base}${encoded}" data-base="${base}" target="_blank" rel="noopener noreferrer">${esc(name)}<span aria-hidden="true">&#8599;</span></a>`;
  return `<div class="ask" id="ask">
<div class="ask-head">
<span class="ask-ico">${icon(SPARKLE_PATH, 18)}</span>
<div>
<h2>${esc(p.askTitle)}</h2>
<p>${esc(fill(p.askBody, { total }))}</p>
</div>
</div>
${compact ? '' : instructions}
<div class="ask-q" hidden>
<label class="ask-launch-lbl" for="ask-question">${esc(p.askQuestionLabel)}</label>
<input id="ask-question" class="ask-input" type="text" placeholder="${esc(p.askQuestionPlaceholder)}" autocomplete="off">
</div>
<div class="ask-launch">
<span class="ask-launch-lbl">${esc(p.askOpenIn)}</span>
${copyOpenLink('Lumo', 'https://lumo.proton.me')}
${copyOpenLink('Mistral Vibe', 'https://chat.mistral.ai')}
${copyOpenLink('Duck.ai', 'https://duck.ai')}
${prefillLink('ChatGPT', 'https://chatgpt.com/?q=')}
${prefillLink('Claude', 'https://claude.ai/new?q=')}
${prefillLink('Grok', 'https://grok.com/?q=')}
${copyOpenLink('Gemini', 'https://gemini.google.com/app')}
</div>
<details class="ask-more">
<summary><span class="sum-lbl">${esc(p.askShow)}</span>${copyButton(p, 'ask-copy', p.askCopyShort)}</summary>
<pre id="ask-prompt">${esc(prompt)}</pre>
<div class="ask-act">${copyButton(p, 'ask-copy-full', p.askCopy)}</div>
${compact ? instructions : ''}
</details>
<p class="askwarn">${icon(SHIELD_PATH, 15)}<span>${esc(p.askWarn)}</span></p>
</div>
`;
}

/**
 * The one-line twin of the box above, rendered in the page header and
 * anchored at it. Someone who lands on a leaf from a search engine meets
 * the full box only after the answer, the hub section and the related
 * list; this gives them the same door at the top without repeating the
 * pitch, which is why it is a label and an arrow rather than a panel.
 */
function askMiniBar(p: Record<string, string>): string {
  return `<a class="askmini" href="#ask">${icon(SPARKLE_PATH)}<span>${esc(p.askMini)}</span><span class="askmini-arr" aria-hidden="true"></span></a>`;
}

/** @phosphor-icons "github-logo" (fill), the shape the feedback row uses. */
const GITHUB_MARK =
  '<svg data-ic width="18" height="18" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M216,104v8a56.06,56.06,0,0,1-48.44,55.47A39.8,39.8,0,0,1,176,192v40a8,8,0,0,1-8,8H104a8,8,0,0,1-8-8V216H72a40,40,0,0,1-40-40A24,24,0,0,0,8,152a8,8,0,0,1,0-16,40,40,0,0,1,40,40,24,24,0,0,0,24,24H96v-8a39.8,39.8,0,0,1,8.44-24.53A56.06,56.06,0,0,1,56,112v-8a58.14,58.14,0,0,1,7.69-28.32A59.78,59.78,0,0,1,69.07,28,8,8,0,0,1,76,24a59.75,59.75,0,0,1,48,24h24a59.75,59.75,0,0,1,48-24,8,8,0,0,1,6.93,4,59.74,59.74,0,0,1,5.37,47.68A58,58,0,0,1,216,104Z"/></svg>';

// File names and headings quote the linked documents verbatim across locales.
function sourcesBlock(p: Record<string, string>, id: string, prefix = '// '): string {
  const rows = FAQ_SOURCES[id];
  if (!rows?.length) return '';
  const items = rows
    .map(
      (s) =>
        `<a class="src-row" href="${sourceUrl(s)}" target="_blank" rel="noopener noreferrer">${GITHUB_MARK}<span class="src-lbl"><span class="src-file">${esc(SOURCE_FILES[s.doc])}</span>${s.heading ? `<span class="src-head">${esc(s.heading)}</span>` : ''}</span></a>`
    )
    .join('\n');
  return `<div class="srcs">
<p class="eyebrow">${prefix}${esc(p.sourcesTitle)}</p>
${items}
<p class="src-note">${esc(p.sourcesNote)}</p>
</div>`;
}

/**
 * The same rows as markdown, for the .md twin and the text bundle.
 *
 * A row that is served here as plain text names both URLs, in the index
 * convention: fetch the first, cite the second. The reader-facing block
 * above stays on GitHub alone, because a person clicking "Read the source"
 * wants the repository rather than a text file.
 */
function sourcesMd(id: string): string {
  const rows = FAQ_SOURCES[id];
  if (!rows?.length) return '';
  const items = rows
    .map((s) => {
      const served = PUBLISHED_DOCS.find((d) => d.published === SOURCE_FILES[s.doc]);
      const label = `${SOURCE_FILES[s.doc]}${s.heading ? `: ${s.heading}` : ''}`;
      if (!served) return `- [${label}](${sourceUrl(s)})`;
      return `- ${label} -> ${docUrl(served)} (source: ${sourceUrl(s)})`;
    })
    .join('\n');
  return `\n## Read the source\n\n${items}\n`;
}

// "Question not answered" prompt with the same platforms as the site
// footer (footerData.ts). Icon paths: @phosphor-icons fill variants
// (viewBox 0 0 256 256), same shapes static-page-chrome.ts uses.
function feedbackBlock(prompt: string): string {
  return `<div class="feedback">
<p>${esc(prompt)}</p>
<div class="fb-links">
<a class="btn btn-ghost" href="https://www.reddit.com/r/PrivacyNotes/" target="_blank" rel="noopener noreferrer"><svg data-ic viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M248,104a32,32,0,0,0-52.94-24.19c-16.75-8.9-36.76-14.28-57.66-15.53l5.19-31.17,17.72,2.72a24,24,0,1,0,2.87-15.74l-26-4a8,8,0,0,0-9.11,6.59L121.2,64.16c-21.84.94-42.82,6.38-60.26,15.65a32,32,0,0,0-42.59,47.74A59,59,0,0,0,16,144c0,21.93,12,42.35,33.91,57.49C70.88,216,98.61,224,128,224s57.12-8,78.09-22.51C228,186.35,240,165.93,240,144a59,59,0,0,0-2.35-16.45A32.16,32.16,0,0,0,248,104ZM72,128a16,16,0,1,1,16,16A16,16,0,0,1,72,128Zm91.75,55.07a76.18,76.18,0,0,1-71.5,0,8,8,0,1,1,7.5-14.14,60.18,60.18,0,0,0,56.5,0,8,8,0,1,1,7.5,14.14ZM168,144a16,16,0,1,1,16-16A16,16,0,0,1,168,144Z"/></svg>Reddit</a>
<a class="btn btn-ghost" href="https://github.com/LifetimeLabsHQ/PrivacyNotes.app/issues" target="_blank" rel="noopener noreferrer"><svg data-ic viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M216,104v8a56.06,56.06,0,0,1-48.44,55.47A39.8,39.8,0,0,1,176,192v40a8,8,0,0,1-8,8H104a8,8,0,0,1-8-8V216H72a40,40,0,0,1-40-40A24,24,0,0,0,8,152a8,8,0,0,1,0-16,40,40,0,0,1,40,40,24,24,0,0,0,24,24H96v-8a39.8,39.8,0,0,1,8.44-24.53A56.06,56.06,0,0,1,56,112v-8a58.14,58.14,0,0,1,7.69-28.32A59.78,59.78,0,0,1,69.07,28,8,8,0,0,1,76,24a59.75,59.75,0,0,1,48,24h24a59.75,59.75,0,0,1,48-24,8,8,0,0,1,6.93,4,59.74,59.74,0,0,1,5.37,47.68A58,58,0,0,1,216,104Z"/></svg>GitHub</a>
<a class="btn btn-ghost" href="https://x.com/PrivacyNotesApp" target="_blank" rel="noopener noreferrer"><svg data-ic viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M215,219.85a8,8,0,0,1-7,4.15H160a8,8,0,0,1-6.75-3.71l-40.49-63.63L53.92,221.38a8,8,0,0,1-11.84-10.76l61.77-68L41.25,44.3A8,8,0,0,1,48,32H96a8,8,0,0,1,6.75,3.71l40.49,63.63,58.84-64.72a8,8,0,0,1,11.84,10.76l-61.77,67.95,62.6,98.38A8,8,0,0,1,215,219.85Z"/></svg>X.com</a>
<a class="btn btn-ghost" href="https://mastodon.social/@privacynotes" target="_blank" rel="noopener noreferrer"><svg data-ic viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M184,32H72A40,40,0,0,0,32,72V192a40,40,0,0,0,40,40h88a8,8,0,0,0,0-16H72a24,24,0,0,1-24-24v-8H184a40,40,0,0,0,40-40V72A40,40,0,0,0,184,32Zm0,104a8,8,0,0,1-16,0V104a16,16,0,0,0-32,0v32a8,8,0,0,1-16,0V104a16,16,0,0,0-32,0v32a8,8,0,0,1-16,0V104a32,32,0,0,1,56-21.13A32,32,0,0,1,184,104Z"/></svg>Mastodon</a>
<a class="btn btn-ghost" href="https://www.youtube.com/@PrivacyNotesApp" target="_blank" rel="noopener noreferrer"><svg data-ic viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M234.33,69.52a24,24,0,0,0-14.49-16.4C185.56,39.88,131,40,128,40s-57.56-.12-91.84,13.12a24,24,0,0,0-14.49,16.4C19.08,79.5,16,97.74,16,128s3.08,48.5,5.67,58.48a24,24,0,0,0,14.49,16.41C69,215.56,120.4,216,127.34,216h1.32c6.94,0,58.37-.44,91.18-13.11a24,24,0,0,0,14.49-16.41c2.59-10,5.67-28.22,5.67-58.48S236.92,79.5,234.33,69.52Zm-73.74,65-40,28A8,8,0,0,1,108,156V100a8,8,0,0,1,12.59-6.55l40,28a8,8,0,0,1,0,13.1Z"/></svg>YouTube</a>
<a class="btn btn-ghost" href="https://www.facebook.com/PrivacyNotesApp/" target="_blank" rel="noopener noreferrer"><svg data-ic viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M232,128a104.16,104.16,0,0,1-91.55,103.26,4,4,0,0,1-4.45-4V152h24a8,8,0,0,0,8-8.53,8.17,8.17,0,0,0-8.25-7.47H136V112a16,16,0,0,1,16-16h16a8,8,0,0,0,8-8.53A8.17,8.17,0,0,0,167.73,80H152a32,32,0,0,0-32,32v24H96a8,8,0,0,0-8,8.53A8.17,8.17,0,0,0,96.27,152H120v75.28a4,4,0,0,1-4.44,4A104.15,104.15,0,0,1,24.07,124.09c2-54,45.74-97.9,99.78-100A104.12,104.12,0,0,1,232,128Z"/></svg>Facebook</a>
</div>
</div>`;
}

// Only substantive edits warrant a dateModified override between full reviews.
const CONTENT_BASELINE = '2026-08-26';
const CONTENT_UPDATED: Record<string, string> = {
  'convert-pro-license': '2026-12-27',
  'daily-check-in': '2026-12-23', 'log-missed-day': '2026-12-25',
  'browser-bookmarks': '2026-12-12', '2fas': '2026-12-15', 'leak-check': '2026-12-12', 'ai-prompt': '2026-12-12', 'tracker-json-csv': '2026-12-12', 'doctor-pdf': '2026-12-12', 'gpx-tracks': '2026-12-12', 'table-formulas': '2026-12-12', 'note-font': '2026-12-12', 'own-storage-secret': '2026-12-12', 'own-storage': '2026-12-19', 'pro-after-leak': '2026-12-12', 'ios-backup': '2026-12-12', 'pro-not-active': '2026-12-12', 'data-rights': '2026-12-12', 'own-storage-dead-mans-switch': '2026-12-12', 'dead-mans-switch': '2026-12-12', 'storage-usage': '2026-12-12', 'restore-own-storage': '2026-12-12', 'backup-no-changes': '2026-12-12', 'backup-checked': '2026-12-12', 'backup-unencrypted': '2026-12-12', 'own-storage-backup': '2026-12-19', 'backup-app-closed': '2026-12-12', 'automatic-backups': '2026-12-19', 'over-quota': '2026-12-12', 'own-storage-lost-device': '2026-12-12', 'biometric-unlock': '2026-12-12', 'passkey-sign-in': '2026-12-12', 'passkey-unlock': '2026-12-12', 'contacts': '2026-12-25', 'cli-security': '2026-12-12', 'mcp': '2026-12-25', 'command-line': '2026-12-25', 'storage-addons': '2026-12-12', 'delete-account': '2026-12-15', 'forgot-pin': '2026-12-12', 'oauth-recovery': '2026-12-12', 'website-icons': '2026-12-12',
  'date-format': '2026-12-11',
  'templates': '2026-12-11', 'connections': '2026-12-11', 'copy-paste-format': '2026-12-11', 'spell-check': '2026-12-12', 'canvas': '2026-12-11', 'image-toolbar': '2026-12-11', 'edit-pdf': '2026-12-11', 'home-widgets': '2026-12-11', 'search-notes': '2026-12-11', 'sort-and-group': '2026-12-11', 'tabs': '2026-12-11', 'graph-view': '2026-12-11', 'restore-from-trash': '2026-12-11', 'app-icon': '2026-12-12', 'task-due-dates': '2026-12-11', 'repeating-tasks': '2026-12-11', 'kanban': '2026-12-11', 'reminder-not-ringing': '2026-12-11', 'credential-exchange': '2026-12-25', 'phone-autofill': '2026-12-13', 'autofill-chrome-android': '2026-12-13', 'save-new-logins': '2026-12-11', 'password-generator': '2026-12-11', 'email-alias': '2026-12-13', 'phone-saved-logins': '2026-12-13', 'clear-clipboard': '2026-12-12', 'sync-status': '2026-12-12', 'app-lock': '2026-12-12', 'duress-pin': '2026-12-12',
  'sign-out': '2026-12-12', 'pro-price': '2026-12-25', 'import-documents': '2026-12-12', 'import-spreadsheets': '2026-12-12', 'contact-support': '2026-12-12', 'print': '2026-12-11', 'protect-section': '2026-12-12', 'markdown-support': '2026-12-11', 'spaces': '2026-12-11', 'reminders': '2026-12-11', 'calendar-subscribe': '2026-12-12', 'restore-new-device': '2026-12-12', 'lost-2fa': '2026-12-12', 'backup-without-phrase': '2026-12-12', 'backup-lost-phrase': '2026-12-11', 'clear-browser-data': '2026-12-11', 'shared-computer': '2026-12-11', 'obtainium': '2026-12-11', 'discounts': '2026-12-11', '1password': '2026-12-11', 'enpass': '2026-12-11', 'msecure': '2026-12-11', 'nordpass': '2026-12-11', 'proton-pass': '2026-12-11', 'dashlane': '2026-12-11', 'lastpass': '2026-12-11',
  'scan-documents': '2026-12-10', 'ocr': '2026-12-12', 'health-sync': '2026-12-09', 'tracker-privacy': '2026-12-12', 'journal': '2026-12-25', 'pro-offline': '2026-12-09', 'shutdown': '2026-12-09', 'pause-sync': '2026-12-12',
  'export': '2026-12-19',
  'post-quantum': '2026-12-12', 'stored-phrase': '2026-12-12', 'vim-mode': '2026-12-12', 'pin-lockout': '2026-12-11', 'ninja-dates': '2026-12-11', 'ninja-short-syntax': '2026-12-11', 'ninja-add-to-list': '2026-12-25', 'ninja-quick-add': '2026-12-25', 'tasks': '2026-12-25', 'slash-commands': '2026-12-11', 'paste-screenshots': '2026-12-12', 'image-quality': '2026-12-12', 'local-only': '2026-12-15', 'lock-reload': '2026-12-12', 'phrase-not-saved': '2026-12-12', 'session-expired': '2026-11-19', 'add-second-device': '2026-12-12', 'replace-password-manager': '2026-12-12', 'how-we-build': '2026-11-15', 'feature-requests': '2026-12-11',
  'backup-strategy': '2026-12-19', 'trackers-in-backup': '2026-12-12', 'ninja': '2026-12-11', 'no-ai': '2026-12-12', 'search-local': '2026-10-23', 'offline': '2026-10-23', 'calendar': '2026-12-11', 'bookmarks': '2026-12-25', 'save-page-as-note': '2026-10-31', 'browser-extension': '2026-12-12', 'quick-note-shortcut': '2026-12-12', 'browser-extension-security': '2026-12-11', 'custom-themes': '2026-12-12', 'keyboard-shortcuts': '2026-12-12', 'us-company': '2026-12-12', 'app-privacy-label': '2026-12-12', 'appearance': '2026-12-12', 'spoiler-text': '2026-10-08', 'copy-box': '2026-10-08', 'footnotes': '2026-10-08',
  'statistics': '2026-10-08', 'drag-to-folder': '2026-10-08', 'format-bar': '2026-12-11', 'window-zoom': '2026-12-12', 'zen-mode': '2026-10-08', 'checklists': '2026-10-08', 'find-in-note': '2026-12-11', 'screen-capture': '2026-12-12', 'connected-logins': '2026-12-25', 'archive': '2026-10-09', 'share-into-app': '2026-12-19', 'desktop-updates': '2026-10-08', 'note-links': '2026-12-11', 'guess-phrase': '2026-09-26', 'need-email': '2026-09-25', 'phrase-vs-password': '2026-12-15', 'lost-phrase': '2026-12-15', 'vault': '2026-12-11', 'free-vs-pro': '2026-12-25', 'one-time-pricing': '2026-09-25',
  'paddle-privacy': '2026-09-25', 'buy-pro-anonymously': '2026-09-25', 'platforms': '2026-09-25', 'markdown-syntax': '2026-12-11', 'trash-auto-delete': '2026-12-11', 'referral-links': '2026-09-25', 'signup-options': '2026-12-25', 'sync-conflicts': '2026-09-25', 'what-can-you-see': '2026-12-12', 'data-location': '2026-09-24', 'attachment-limits': '2026-12-19', 'own-storage-supported': '2026-12-19', 'languages': '2026-12-25', 'hotkey-cheat-sheet': '2026-12-12', 'store-purchases': '2026-12-12', 'markdown-folder-mobile': '2026-12-12', 'data-on-disk': '2026-12-12', 'open-source': '2026-08-30', 'report-vulnerability': '2026-08-31', 'bip39-wordlist': '2026-08-30',
  'leaving': '2026-12-15', 'android-backup': '2026-12-12', 'try-before-signup': '2026-08-31', 'threat-model-levels': '2026-12-15', 'twelve-word-phrase': '2026-12-12', 'enable-2fa': '2026-12-12', 'remove-device': '2026-12-12', 'note-size-limit': '2026-12-11', 'android-updates': '2026-12-11', 'translation-quality': '2026-09-25', 'ask-an-ai': '2026-08-31', 'locked-vs-protected': '2026-12-12', 'phrase-compromised': '2026-12-12', 'lost-device': '2026-12-12', 'device-limit': '2026-12-12', 'restore-backup': '2026-12-19', 'upload-failed': '2026-12-19', 'manage-storage-addon': '2026-12-12', 'play-vs-apk': '2026-12-11', 'markdown-folder': '2026-08-31',
  'share-with-someone': '2026-12-25', 'shared-spaces': '2026-12-25', 'what-syncs': '2026-12-25', 'wifi-only': '2026-12-12', 'note-history': '2026-08-31', 'vault-totp': '2026-12-25', 'verify-download': '2026-08-31', 'family-sharing': '2026-12-25', 'business-use': '2026-12-25',
  'plugins': '2026-12-25', 'smart-connections': '2026-12-25', 'translate-notes': '2026-12-25', 'voice-notes': '2026-12-25', 'remove-noise': '2026-12-25', 'duplicate-finder': '2026-12-25', 'vault-health': '2026-12-25', 'personas': '2026-12-25', 'custom-vault-items': '2026-12-25', 'ssh-keys': '2026-12-25', 'wifi-sharing': '2026-12-25', 'smart-views': '2026-12-25', 'replace-across-notes': '2026-12-25', 'places-map': '2026-12-25', 'side-by-side': '2026-12-25',
  'music-notation': '2026-12-25', 'multi-column': '2026-12-25', 'files': '2026-12-25', 'desktop-file-viewer': '2026-12-25', 'video-playback': '2026-12-25', 'note-covers': '2026-12-25', 'unexpected-deletions': '2026-12-25', 'extension-warnings': '2026-12-25', 'settings-backup': '2026-12-25', 'shared-space-seats': '2026-12-25', 'shared-space-devices': '2026-12-25', 'excalidraw': '2026-12-25', 'google-maps': '2026-12-25', 'obsidian-canvas': '2026-12-25', 'organic-maps': '2026-12-25', 'strava': '2026-12-25',
  'samsung-notes': '2026-08-31', 'bitwarden': '2026-12-11', 'upnote': '2026-08-31', 'browser-passwords': '2026-08-31', 'nextcloud-notes': '2026-08-31', 'standard-notes': '2026-10-16', 'joplin': '2026-10-16', 'bear': '2026-10-16', 'import-from-other-apps': '2026-12-12', 'import-bear': '2026-12-12', 'import-joplin': '2026-12-12',
};

/** The day one page last changed, or the baseline when it has not since. */
function contentDate(id?: string): string {
  return (id && CONTENT_UPDATED[id]) || CONTENT_BASELINE;
}

/** The newest date anywhere. The hub aggregates every answer, so it reports this. */
function newestContentDate(): string {
  return Object.values(CONTENT_UPDATED).reduce((a, b) => (b > a ? b : a), CONTENT_BASELINE);
}

/** CSP-inert structured data. `entries` = all for the hub, one for a leaf. */
function faqJsonLd(entries: { q: string; a: string[] }[], dateModified: string): string {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    dateModified,
    mainEntity: entries.map((e) => ({
      '@type': 'Question',
      name: stripMd(e.q),
      acceptedAnswer: { '@type': 'Answer', text: e.a.map(stripMd).join('\n\n') },
    })),
  };
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

/**
 * A guide is an article about somebody else's export, so it says so. Google
 * shows no rich result for TechArticle and that is not what this is for: it
 * names the thing the page is ABOUT, the language it is written in and the
 * day it last changed, which is what an engine or an assistant needs to
 * decide the page answers "how do I export from <app>" and is still current.
 *
 * `about` is a plain Thing on purpose. Two guides cover a category rather
 * than one app - browser bookmarks, browser passwords - and calling those a
 * SoftwareApplication would be false. `datePublished` is deliberately absent:
 * we do not know it, and inventing one to fill a recommended field is the
 * kind of structured data that is worse than none.
 */
function guideJsonLd(
  g: { app: string; title: string; lead: string },
  url: string,
  locale: HelpLocale,
  dateModified: string
): string {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    headline: stripMd(g.title),
    description: excerpt(g.lead),
    inLanguage: locale,
    dateModified,
    about: { '@type': 'Thing', name: g.app },
    mainEntityOfPage: url,
    isPartOf: { '@type': 'WebSite', name: 'PrivacyNotes', url: ORIGIN },
    publisher: { '@type': 'Organization', name: 'PrivacyNotes', url: ORIGIN },
  };
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

function breadcrumbJsonLd(hubLabel: string, hubUrl: string, name: string, url: string): string {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: hubLabel, item: hubUrl },
      { '@type': 'ListItem', position: 2, name: stripMd(name), item: url },
    ],
  };
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

/**
 * Points a machine reader at this page's plain-text twin (see the
 * plain-text layer below). English only, because only English has one.
 * Declared as text/markdown, which is the format; it is SERVED as
 * text/plain so that a person following the link reads it in the browser
 * instead of downloading it (see public/_headers).
 */
function textAlternate(locale: HelpLocale, href: string): string {
  return locale === 'en' ? `\n<link rel="alternate" type="text/markdown" href="${ORIGIN}${href}">` : '';
}

/** hreflang cluster for the hub, or for one FAQ leaf when `id` is given. */
function hreflangCluster(id?: string): string {
  return helpCache.byId(`hl:${id ?? ''}`, () => {
    const href = (l: HelpLocale) => (id ? `${ORIGIN}${leafPath(l, id)}` : `${ORIGIN}${helpPath(l)}`);
    const links = HELP_LOCALES.map((l) => `<link rel="alternate" hreflang="${l}" href="${href(l)}">`);
    links.push(`<link rel="alternate" hreflang="x-default" href="${href('en')}">`);
    return links.join('\n');
  });
}

/** Full hreflang cluster for one guide across every locale. */
function guideHreflang(id: string): string {
  return helpCache.byId(`ghl:${id}`, () => {
    const links = HELP_LOCALES.map(
      (l) => `<link rel="alternate" hreflang="${l}" href="${ORIGIN}${guidePath(l, id)}">`
    );
    links.push(`<link rel="alternate" hreflang="x-default" href="${ORIGIN}${guidePath('en', id)}">`);
    return links.join('\n');
  });
}

// Phosphor "bold" path data (viewBox 0 0 256 256), extracted from the
// installed @phosphor-icons/react package so the sidebar matches the icon
// set the rest of the site uses. One icon per FAQ topic group.
/** Phosphor Key, bold. Shared: the Account & recovery topic wears it, and
 *  so does the Browser passwords guide, which has no app logo. */
const KEY_BOLD =
  'M196,76a16,16,0,1,1-16-16A16,16,0,0,1,196,76Zm48,22.74A84.3,84.3,0,0,1,160.11,180H160a83.52,83.52,0,0,1-23.65-3.38l-7.86,7.87A12,12,0,0,1,120,188H108v12a12,12,0,0,1-12,12H84v12a12,12,0,0,1-12,12H40a20,20,0,0,1-20-20V187.31a19.86,19.86,0,0,1,5.86-14.14l53.52-53.52A84,84,0,1,1,244,98.74ZM202.43,53.57A59.48,59.48,0,0,0,158,36c-32,1-58,27.89-58,59.89a59.69,59.69,0,0,0,4.2,22.19,12,12,0,0,1-2.55,13.21L44,189v23H60V200a12,12,0,0,1,12-12H84V176a12,12,0,0,1,12-12h19l9.65-9.65a12,12,0,0,1,13.22-2.55A59.58,59.58,0,0,0,160,156h.08c32,0,58.87-26.07,59.89-58A59.55,59.55,0,0,0,202.43,53.57Z';

const TOPIC_ICON: Record<string, string> = {
  /** Phosphor PuzzlePiece, bold: the Extension & AI topic. */
  extensionAi:
    'M222.41,155.16a12,12,0,0,0-11.56-.69A16,16,0,0,1,188,139,16.2,16.2,0,0,1,202.8,124a15.83,15.83,0,0,1,8,1.5A12,12,0,0,0,228,114.7V72a20,20,0,0,0-20-20H176a40.15,40.15,0,0,0-12.62-29.16,39.67,39.67,0,0,0-29.94-10.76,40.08,40.08,0,0,0-37.34,37C96,50.07,96,51,96,52H64A20,20,0,0,0,44,72v28a40.15,40.15,0,0,0-29.16,12.62A40,40,0,0,0,41.1,179.9a28.3,28.3,0,0,0,2.9.1v28a20,20,0,0,0,20,20H208a20,20,0,0,0,20-20V165.31A12,12,0,0,0,222.41,155.16ZM204,204H68V165.31a12,12,0,0,0-17.15-10.84A15.9,15.9,0,0,1,42.8,156,16.2,16.2,0,0,1,28,141.06a16,16,0,0,1,22.82-15.52A12,12,0,0,0,68,114.7V76h42.7a12,12,0,0,0,10.83-17.15A15.9,15.9,0,0,1,120,50.8,16.19,16.19,0,0,1,134.94,36a16,16,0,0,1,15.53,22.81A12,12,0,0,0,161.31,76H204v24c-1,0-1.93,0-2.9.11A40,40,0,0,0,204,180h0Z',
  /** Phosphor PencilSimpleLine, bold: the Writing topic. */
  writing:
    'M230.15,70.54,185.46,25.86a20,20,0,0,0-28.28,0L33.86,149.17A19.86,19.86,0,0,0,28,163.31V208a20,20,0,0,0,20,20H216a12,12,0,0,0,0-24H125L230.15,98.83A20,20,0,0,0,230.15,70.54ZM91,204H52V165l84-84,39,39ZM192,103,153,64l18.34-18.34,39,39Z',
  /** Phosphor CalendarCheck, bold: the Tasks & calendar topic. */
  tasksCalendar:
    'M208,28H188V24a12,12,0,0,0-24,0v4H92V24a12,12,0,0,0-24,0v4H48A20,20,0,0,0,28,48V208a20,20,0,0,0,20,20H208a20,20,0,0,0,20-20V48A20,20,0,0,0,208,28ZM68,52a12,12,0,0,0,24,0h72a12,12,0,0,0,24,0h16V76H52V52ZM52,204V100H204V204Zm120.49-84.49a12,12,0,0,1,0,17l-48,48a12,12,0,0,1-17,0l-24-24a12,12,0,0,1,17-17L116,159l39.51-39.52A12,12,0,0,1,172.49,119.51Z',
  /** Phosphor Lock, bold: the Vault & bookmarks topic. */
  vaultBookmarks:
    'M208,76H180V56A52,52,0,0,0,76,56V76H48A20,20,0,0,0,28,96V208a20,20,0,0,0,20,20H208a20,20,0,0,0,20-20V96A20,20,0,0,0,208,76ZM100,56a28,28,0,0,1,56,0V76H100ZM204,204H52V100H204Zm-60-52a16,16,0,1,1-16-16A16,16,0,0,1,144,152Z',
  /** Phosphor Keyboard, bold: the Shortcuts & look topic. */
  shortcutsLook:
    'M224,44H32A20,20,0,0,0,12,64V192a20,20,0,0,0,20,20H224a20,20,0,0,0,20-20V64A20,20,0,0,0,224,44Zm-4,144H36V68H220ZM52,128a12,12,0,0,1,12-12H192a12,12,0,0,1,0,24H64A12,12,0,0,1,52,128Zm0-36A12,12,0,0,1,64,80H192a12,12,0,0,1,0,24H64A12,12,0,0,1,52,92Zm0,72a12,12,0,0,1,12-12h8a12,12,0,0,1,0,24H64A12,12,0,0,1,52,164Zm108,0a12,12,0,0,1-12,12H108a12,12,0,0,1,0-24h40A12,12,0,0,1,160,164Zm44,0a12,12,0,0,1-12,12h-8a12,12,0,0,1,0-24h8A12,12,0,0,1,204,164Z',
  /** Phosphor HardDrives, bold: the Storage & files topic. */
  storageFiles:
    'M208,36H48A20,20,0,0,0,28,56V200a20,20,0,0,0,20,20H208a20,20,0,0,0,20-20V56A20,20,0,0,0,208,36Zm-4,24v56H52V60ZM52,196V140H204v56ZM160,88a16,16,0,1,1,16,16A16,16,0,0,1,160,88Zm32,80a16,16,0,1,1-16-16A16,16,0,0,1,192,168Z',
  /** Phosphor Cloud, bold: the Self-hosting topic. */
  selfHosting:
    'M160,36A92.09,92.09,0,0,0,79,84.36,68,68,0,1,0,72,220h88a92,92,0,0,0,0-184Zm0,160H72a44,44,0,0,1-1.82-88A91.86,91.86,0,0,0,68,128a12,12,0,0,0,24,0,68,68,0,1,1,68,68Z',
  /** Phosphor Pill, bold: the Medications topic. */
  medications:
    'M219.26,36.77a57.28,57.28,0,0,0-81,0L36.77,138.26a57.26,57.26,0,0,0,81,81L219.26,117.74A57.33,57.33,0,0,0,219.26,36.77ZM100.78,202.26a33.26,33.26,0,1,1-47-47L96,113l47,47Zm101.5-101.49L160,143,113,96l42.27-42.26a33.26,33.26,0,0,1,47,47Zm-9.77-25.26a12,12,0,0,1,0,17l-24,24a12,12,0,1,1-17-17l24-24A12,12,0,0,1,192.51,75.51Z',
  gettingStarted:
    'M40.14,46.88A12,12,0,0,0,36,56V224a12,12,0,0,0,24,0V181.72c22.84-17.12,42.1-9.12,70.68,5,16.23,8,34.74,17.2,54.8,17.2,14.72,0,30.28-4.94,46.38-18.88A12,12,0,0,0,236,176V56a12,12,0,0,0-19.86-9.07c-24.71,21.41-44.53,13.31-74.82-1.68C113.19,31.27,78.17,13.94,40.14,46.88ZM212,170.26c-22.84,17.13-42.1,9.11-70.68-5C118.16,153.76,90.33,140,60,153.87V61.69c22.84-17.12,42.1-9.12,70.68,5,16.23,8,34.74,17.2,54.8,17.2A63,63,0,0,0,212,78.08Z',
  /** Phosphor Heartbeat, bold: the Statistics & trackers topic, the icon of
   *  Settings > Trackers in the app. */
  statsTrackers:
    'M71.76,148H31.7a12,12,0,1,1,0-24H65.33l12.45-18.66a12,12,0,0,1,20,0l22,33,6-9a12,12,0,0,1,10-5.34h24a12,12,0,1,1,0,24h-17.6l-12.46,18.66a12,12,0,0,1-20,0l-22-33-6,9A12,12,0,0,1,71.76,148ZM177.91,36c-20.12,0-38,7.93-50.07,21.56C115.74,43.93,97.89,36,77.76,36A66,66,0,0,0,12.07,94.68,12,12,0,0,0,36,97.32,42,42,0,0,1,77.76,60c17.83,0,32.75,9.4,38.95,24.54a12,12,0,0,0,22.25,0C145.16,69.4,160.08,60,177.91,60A42.08,42.08,0,0,1,220,102c0,29.42-25.86,57.77-47.56,76.36a329,329,0,0,1-44.58,31.81c-10.87-6.45-35.37-22-56.51-42.73a12,12,0,1,0-16.84,17.12c30.39,29.81,66.15,49.2,67.66,50a12.06,12.06,0,0,0,11.39,0C138,232.14,244,174.34,244,102A66.12,66.12,0,0,0,177.91,36Z',
  securityPrivacy:
    'M208,36H48A20,20,0,0,0,28,56v56c0,54.29,26.32,87.22,48.4,105.29,23.71,19.39,47.44,26,48.44,26.29a12.1,12.1,0,0,0,6.32,0c1-.28,24.73-6.9,48.44-26.29,22.08-18.07,48.4-51,48.4-105.29V56A20,20,0,0,0,208,36Zm-4,76c0,35.71-13.09,64.69-38.91,86.15A126.28,126.28,0,0,1,128,219.38a126.14,126.14,0,0,1-37.09-21.23C65.09,176.69,52,147.71,52,112V60H204ZM79.51,144.49a12,12,0,1,1,17-17L112,143l47.51-47.52a12,12,0,0,1,17,17l-56,56a12,12,0,0,1-17,0Z',
  accountRecovery: KEY_BOLD,
  syncDevices:
    'M228,48V96a12,12,0,0,1-12,12H168a12,12,0,0,1,0-24h19l-7.8-7.8a75.55,75.55,0,0,0-53.32-22.26h-.43A75.49,75.49,0,0,0,72.39,75.57,12,12,0,1,1,55.61,58.41a99.38,99.38,0,0,1,69.87-28.47H126A99.42,99.42,0,0,1,196.2,59.23L204,67V48a12,12,0,0,1,24,0ZM183.61,180.43a75.49,75.49,0,0,1-53.09,21.63h-.43A75.55,75.55,0,0,1,76.77,179.8L69,172H88a12,12,0,0,0,0-24H40a12,12,0,0,0-12,12v48a12,12,0,0,0,24,0V189l7.8,7.8A99.42,99.42,0,0,0,130,226.06h.56a99.38,99.38,0,0,0,69.87-28.47,12,12,0,0,0-16.78-17.16Z',
  yourData:
    'M196,35.52C177.62,25.51,153.48,20,128,20S78.38,25.51,60,35.52C39.37,46.79,28,62.58,28,80v96c0,17.42,11.37,33.21,32,44.48,18.35,10,42.49,15.52,68,15.52s49.62-5.51,68-15.52c20.66-11.27,32-27.06,32-44.48V80C228,62.58,216.63,46.79,196,35.52ZM204,128c0,17-31.21,36-76,36s-76-19-76-36v-8.46a88.9,88.9,0,0,0,8,4.94c18.35,10,42.49,15.52,68,15.52s49.62-5.51,68-15.52a88.9,88.9,0,0,0,8-4.94ZM128,44c44.79,0,76,19,76,36s-31.21,36-76,36S52,97,52,80,83.21,44,128,44Zm0,168c-44.79,0-76-19-76-36v-8.46a88.9,88.9,0,0,0,8,4.94c18.35,10,42.49,15.52,68,15.52s49.62-5.51,68-15.52a88.9,88.9,0,0,0,8-4.94V176C204,193,172.79,212,128,212Z',
  /** Phosphor ClockCounterClockwise, bold: the Backup & restore topic, the
   *  icon of Settings > Backup & storage > Automatic backups in the app. */
  backupRestore:
    'M140,80v41.21l34.17,20.5a12,12,0,1,1-12.34,20.58l-40-24A12,12,0,0,1,116,128V80a12,12,0,0,1,24,0ZM128,28A99.38,99.38,0,0,0,57.24,57.34c-4.69,4.74-9,9.37-13.24,14V64a12,12,0,0,0-24,0v40a12,12,0,0,0,12,12H72a12,12,0,0,0,0-24H57.77C63,86,68.37,80.22,74.26,74.26a76,76,0,1,1,1.58,109,12,12,0,0,0-16.48,17.46A100,100,0,1,0,128,28Z',
  pricingPro:
    'M227.85,46.89a20,20,0,0,0-18.74-18.74c-13.13-.77-46.65.42-74.48,28.24L131,60H74.36a19.83,19.83,0,0,0-14.14,5.86L25.87,100.19a20,20,0,0,0,11.35,33.95l37.14,5.18,42.32,42.32,5.19,37.18A19.88,19.88,0,0,0,135.34,235a20.13,20.13,0,0,0,6.37,1,19.9,19.9,0,0,0,14.1-5.87l34.34-34.35A19.85,19.85,0,0,0,196,181.64V125l3.6-3.59C227.43,93.54,228.62,60,227.85,46.89ZM76,84h31L75.75,115.28l-27.23-3.8ZM151.6,73.37A72.27,72.27,0,0,1,204,52a72.17,72.17,0,0,1-21.38,52.41L128,159,97,128ZM172,180l-27.49,27.49-3.8-27.23L172,149Zm-72,22c-8.71,11.85-26.19,26-60,26a12,12,0,0,1-12-12c0-33.84,14.12-51.32,26-60A12,12,0,1,1,68.18,175.3C62.3,179.63,55.51,187.8,53,203c15.21-2.51,23.37-9.3,27.7-15.18A12,12,0,1,1,100,202Z',
  appsPlatforms:
    'M100,36H56A20,20,0,0,0,36,56v44a20,20,0,0,0,20,20h44a20,20,0,0,0,20-20V56A20,20,0,0,0,100,36ZM96,96H60V60H96ZM200,36H156a20,20,0,0,0-20,20v44a20,20,0,0,0,20,20h44a20,20,0,0,0,20-20V56A20,20,0,0,0,200,36Zm-4,60H160V60h36Zm-96,40H56a20,20,0,0,0-20,20v44a20,20,0,0,0,20,20h44a20,20,0,0,0,20-20V156A20,20,0,0,0,100,136Zm-4,60H60V160H96Zm104-60H156a20,20,0,0,0-20,20v44a20,20,0,0,0,20,20h44a20,20,0,0,0,20-20V156A20,20,0,0,0,200,136Zm-4,60H160V160h36Z',
};

function topicIcon(key: FaqGroupKey, size = 15): string {
  const d = TOPIC_ICON[key];
  if (!d) return '';
  return `<svg width="${size}" height="${size}" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;
}

/**
 * Guides drawn with a phosphor glyph instead of an app logo, keyed by guide
 * id. A guide about one app gets that app's icon from public/help/icons/;
 * a guide about a whole category has no logo that would be honest, so it
 * borrows the glyph the app itself uses. `GUIDE_META` marks these by
 * omitting `icon` - keep the two in step.
 */
const GUIDE_GLYPH: Record<string, string> = {
  'browser-passwords': KEY_BOLD,
  // Phosphor AddressBook, bold: the glyph the contacts importer row wears.
  contacts:
    'M208,20H64A20,20,0,0,0,44,40V60H32a12,12,0,0,0,0,24H44v32H32a12,12,0,0,0,0,24H44v32H32a12,12,0,0,0,0,24H44v20a20,20,0,0,0,20,20H208a20,20,0,0,0,20-20V40A20,20,0,0,0,208,20Zm-4,192H68V44H204ZM100.8,171.37a48,48,0,0,1,70.4,0,12,12,0,0,0,17.6-16.32,72,72,0,0,0-19.21-14.68,44,44,0,1,0-67.19,0,72.12,72.12,0,0,0-19.2,14.68,12,12,0,0,0,17.6,16.32ZM116,112a20,20,0,1,1,20,20A20,20,0,0,1,116,112Z',
};

/** Inline glyph for a guide with no logo asset, or '' when it has one. */
function guideGlyph(id: string, size: number): string {
  const d = GUIDE_GLYPH[id];
  if (!d) return '';
  return `<svg width="${size}" height="${size}" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;
}

const ICONS_DIR = path.resolve(__dirname, 'public/help/icons');

/**
 * App icon for a guide, if an asset exists in public/help/icons/ (SVG
 * preferred, .webp fallback for the raster ones). Returns the public URL.
 */
const helpCache = createStaticBuildCache();
function guideIconHref(id: string): string | null {
  return helpCache.byId(`icon:${id}`, () => {
    const ext = ['svg', 'webp', 'png'].find((e) => fs.existsSync(path.join(ICONS_DIR, `${id}.${e}`)));
    return ext ? `/help/icons/${id}.${ext}` : null;
  });
}

/** The shared language menu over the Help locales; System lands on the x-default hub. */
function helpLanguageMenu(
  current: HelpLocale,
  label: string,
  pathOf: (l: HelpLocale) => string,
  id = 'lang-menu'
): string {
  return languageMenu({ current, label, pathOf: (l) => pathOf(l as HelpLocale), locales: HELP_LOCALES, id, systemHref: '/help' });
}

/**
 * The footer every Help page ends on: the shared chrome footer plus the
 * SAME language menu the top bar renders, in the slot the homepage footer
 * puts it. `pathOf` is the caller's own page-shape mapper (hub, leaf, or
 * guide), so picking a language from the footer lands on the translated
 * version of the page you were reading, not the hub.
 */
function helpFooter(
  locale: HelpLocale,
  label: string,
  pathOf: (l: HelpLocale) => string
): string {
  return siteFooterFor(
    helpPath(locale),
    LOCALE_TO_SLUG[locale],
    helpLanguageMenu(locale, label, pathOf, 'lang-menu-footer')
  );
}

const SEARCH_ICON =
  '<svg data-ic viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>';

const CLEAR_ICON =
  '<svg data-ic viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

const RAIL_HOME_ICON =
  '<svg data-ic viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M224,128a8,8,0,0,1-8,8H40a8,8,0,0,1,0-16H216A8,8,0,0,1,224,128ZM40,72H216a8,8,0,0,0,0-16H40a8,8,0,0,0,0,16ZM216,184H40a8,8,0,0,0,0,16H216a8,8,0,0,0,0-16Z"/></svg>';

/** Shared <head> boilerplate for every Help page. */
function headCommon(
  title: string,
  description: string,
  canonical: string,
  alternates: string,
  locale: HelpLocale
): string {
  return `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${canonical}">
${alternates}
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${canonical}">
<meta property="og:site_name" content="PrivacyNotes">
${ogLocaleTag(locale)}
${OG_IMAGE_TAGS}
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
${THEME_SCRIPT_TAG}
${SEARCH_CORE_SCRIPT_TAG}
<script src="/static-pages.js" defer></script>`;
}

const PAGE_VARS = themeVarsCss(
  `${WASHI_LIGHT};--accent:#1E40AF;--mark-fg:#1E40AF;--on-accent:#fff;--ok:#3b6d11;--ok-bg:#f1f7e8;--ok-line:#d3e3bc`,
  `${WASHI_DARK};--accent:#4A90D9;--mark-fg:#7FB0E4;--on-accent:#03203E;--ok:#a7cf6f;--ok-bg:#161d0e;--ok-line:#2e3d1d`
);

// ---------------------------------------------------------------------------
// Leaf showcases. Two FAQ leaves get a rendered demo section beneath their
// answer: /help/markdown-syntax (live "markdown in, formatting out" cards)
// and /help/keyboard-shortcuts (the hotkey list as keycaps, sourced from
// src/hotkeysData.ts so the page can never drift from the in-app modal).
// Pure static HTML/CSS - no scripts, themed via the shared CSS variables.
// ---------------------------------------------------------------------------

const MD_SHOWCASE_CSS = `
.md-sec{margin-top:30px}
.md-sec>.eyebrow{margin:0 0 10px}
.md-cap{margin:16px 0 6px;font-size:var(--fs-small);font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--faint)}
.md-sec>.eyebrow+.md-cap{margin-top:0}
.md-demo{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,6fr);border:1px solid var(--line);border-radius:12px;overflow:hidden;margin:0 0 12px}
.md-src{background:var(--chip);padding:14px 16px;display:flex;align-items:center}
.md-src pre{margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--fs-compact);line-height:1.8;color:var(--muted);white-space:pre-wrap;word-break:break-word}
.md-out{padding:14px 18px;min-width:0;border-inline-start:1px solid var(--line)}
.md-out>:first-child{margin-top:0}.md-out>:last-child{margin-bottom:0}
.d-h1{font-size:var(--fs-display);font-weight:800;letter-spacing:-.02em;color:var(--fg);margin:0 0 4px}
.d-h2{font-size:var(--fs-heading);font-weight:700;letter-spacing:-.01em;color:var(--fg);margin:0 0 4px}
.d-h3{font-size:var(--fs-row);font-weight:700;color:var(--fg);margin:0}
.d-p{margin:0 0 6px;font-size:var(--fs-row);color:var(--fg);line-height:1.7}
.d-list{margin:0;padding-inline-start:20px;font-size:var(--fs-row);color:var(--fg);line-height:1.8}
.d-list ul{margin:0;padding-inline-start:18px;list-style:disc}
.d-hr{border:0;border-top:1px solid var(--line);margin:10px 0}
.d-code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--fs-compact);background:var(--chip);border-radius:5px;padding:1px 5px}
.d-mark{background:var(--imp-bg);color:var(--mark-fg);border-radius:3px;padding:0 2px}
.d-task{display:flex;align-items:center;gap:9px;margin:4px 0;font-size:var(--fs-row);color:var(--fg)}
.d-box{flex:0 0 auto;width:16px;height:16px;border:1.5px solid var(--faint);border-radius:4px;display:inline-flex;align-items:center;justify-content:center}
.d-box.on{background:var(--accent);border-color:var(--accent);color:#fff}
.d-quote{border-inline-start:3px solid var(--accent);padding-block:2px;padding-inline:12px 0;margin:0;font-size:var(--fs-row);font-style:italic;color:var(--muted)}
.d-call{display:flex;gap:10px;padding:11px 13px;border-radius:10px;border:1px solid;font-size:var(--fs-body);margin:0 0 8px}
.d-call:last-child{margin-bottom:0}
.d-call svg{flex:0 0 auto;margin-top:1px}
.d-call strong{display:block;font-size:var(--fs-body);margin:0 0 2px;color:var(--fg)}
.d-call p{margin:0;color:var(--muted)}
.d-info{background:rgba(59,130,246,.09);border-color:rgba(59,130,246,.35)}
.d-info svg,.d-info strong{color:#3b82f6}
.d-warn{background:rgba(217,119,6,.09);border-color:rgba(217,119,6,.35)}
.d-warn svg,.d-warn strong{color:#d97706}
.d-table{border-collapse:collapse;width:100%;font-size:var(--fs-body);color:var(--fg)}
.d-table th,.d-table td{border:1px solid var(--line);padding:7px 10px;text-align:start}
.d-table th{background:var(--chip);font-weight:600}
.d-cb{background:#0e1014;border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:0}
.d-cb code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--fs-compact);line-height:1.7;color:#e7e9ec;white-space:pre-wrap}
.t-k{color:#c678dd}.t-f{color:#61afef}.t-c{color:#7f848e}
.d-math{margin:0;font-family:Georgia,'Times New Roman',serif;font-style:italic;font-size:var(--fs-title);color:var(--fg)}
.d-nl{color:var(--accent);font-weight:600;border-bottom:1px dashed var(--accent);cursor:pointer}
@media(max-width:700px){.md-demo{grid-template-columns:minmax(0,1fr)}.md-out{border-inline-start:0;border-top:1px solid var(--line)}}`;

const PRINTER_ICON =
  '<svg data-ic viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M214.67,68H204V40a12,12,0,0,0-12-12H64A12,12,0,0,0,52,40V68H41.33C25.16,68,12,80.56,12,96v80a12,12,0,0,0,12,12H52v28a12,12,0,0,0,12,12H192a12,12,0,0,0,12-12V188h28a12,12,0,0,0,12-12V96C244,80.56,230.84,68,214.67,68ZM76,52H180V68H76ZM180,204H76V172H180Zm40-40H204v-4a12,12,0,0,0-12-12H64a12,12,0,0,0-12,12v4H36V96c0-2.17,2.44-4,5.33-4H214.67c2.89,0,5.33,1.83,5.33,4Zm-16-44a16,16,0,1,1-16-16A16,16,0,0,1,204,120Z"/></svg>';

/** The cheat sheet's switch icons (Phosphor, bold): the key each OS's
 *  shortcuts start with, where the app runs, and which keys the sheet shows. */
const PICK_ICONS: Record<string, string> = {
  mac: '<svg data-ic viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M180,140H164V116h16a40,40,0,1,0-40-40V92H116V76a40,40,0,1,0-40,40H92v24H76a40,40,0,1,0,40,40V164h24v16a40,40,0,1,0,40-40ZM164,76a16,16,0,1,1,16,16H164ZM60,76a16,16,0,0,1,32,0V92H76A16,16,0,0,1,60,76ZM92,180a16,16,0,1,1-16-16H92Zm24-64h24v24H116Zm64,80a16,16,0,0,1-16-16V164h16a16,16,0,0,1,0,32Z"/></svg>',
  pc: '<svg data-ic viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M208.49,128.49a12,12,0,0,1-17,0L128,65,64.49,128.49a12,12,0,0,1-17-17l72-72a12,12,0,0,1,17,0l72,72A12,12,0,0,1,208.49,128.49Z"/></svg>',
  web: '<svg data-ic viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M216,36H40A20,20,0,0,0,20,56V200a20,20,0,0,0,20,20H216a20,20,0,0,0,20-20V56A20,20,0,0,0,216,36Zm-4,24V84H44V60ZM44,196V108H212v88Z"/></svg>',
  desktop: '<svg data-ic viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M208,36H48A28,28,0,0,0,20,64V172a28,28,0,0,0,28,28h68v12H96a12,12,0,0,0,0,24h64a12,12,0,0,0,0-24H140V200h68a28,28,0,0,0,28-28V64A28,28,0,0,0,208,36ZM48,60H208a4,4,0,0,1,4,4v72H44V64A4,4,0,0,1,48,60ZM208,176H48a4,4,0,0,1-4-4V160H212v12A4,4,0,0,1,208,176Z"/></svg>',
  notes: '<svg data-ic viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M232.49,55.51l-32-32a12,12,0,0,0-17,0l-96,96A12,12,0,0,0,84,128v32a12,12,0,0,0,12,12h32a12,12,0,0,0,8.49-3.51l96-96A12,12,0,0,0,232.49,55.51ZM192,49l15,15L196,75,181,60Zm-69,99H108V133l56-56,15,15Zm105-7.43V208a20,20,0,0,1-20,20H48a20,20,0,0,1-20-20V48A20,20,0,0,1,48,28h67.43a12,12,0,0,1,0,24H52V204H204V140.57a12,12,0,0,1,24,0Z"/></svg>',
  drawing: '<svg data-ic viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M208.5,192.49a10.6,10.6,0,0,0,0,15,12,12,0,0,1-17,17,34.62,34.62,0,0,1,0-49l9.37-9.37a10.63,10.63,0,0,0-15-15l-66.76,66.75a34.63,34.63,0,0,1-49-49l98.76-98.75a10.63,10.63,0,0,0-15-15L87.11,121.86a34.63,34.63,0,0,1-49-49L79.51,31.51a12,12,0,1,1,17,17L55.1,89.86a10.63,10.63,0,0,0,15,15l66.76-66.75a34.63,34.63,0,1,1,49,49L87.11,185.86a10.63,10.63,0,0,0,15,15l66.75-66.75a34.63,34.63,0,0,1,49,49Z"/></svg>',
};

/** One of the cheat sheet's switch buttons, with its icon. */
function hkPick(set: string, value: string, label: string, pressed = false): string {
  return `<button type="button" class="hk-pick" data-hk-set="${set}" data-value="${value}" aria-pressed="${pressed}">${PICK_ICONS[value]}${label}</button>`;
}

const CALL_INFO_ICON =
  '<svg data-ic viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/></svg>';
const CALL_WARN_ICON =
  '<svg data-ic viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.7 18-8-14a2 2 0 0 0-3.5 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>';
const TASK_CHECK_ICON =
  '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

/** One captioned "markdown in, result out" card. `src` arrives pre-escaped. */
function mdDemo(cap: string, src: string, out: string): string {
  return `<p class="md-cap">${esc(cap)}</p>
<div class="md-demo"><div class="md-src"><pre>${src}</pre></div><div class="md-out">${out}</div></div>`;
}

function renderMarkdownShowcase(p: Record<string, string>, locale?: HelpLocale): string {
  const copy = siteCopy(locale ?? 'en');
  const text = (key: string) => esc(copy.t(key));
  const sample = (key: string) => text('alpineHelp.sample.' + key);
  const planning = text('alpineFeatures.group.planning');
  const week = text('stats:overview.thisWeek');
  const monday = new Date('2024-01-01').toLocaleDateString(copy.language, { weekday: 'long', timeZone: 'UTC' });
  const bold = text('editor:toolbar.bold');
  const italic = text('editor:toolbar.italic');
  const done = text('common:actions.done');
  const marked = sample('marked');
  const inline = text('editor:toolbar.inlineCode');
  const derive = sample('derive');
  const trust = sample('trust');
  const write = sample('write');
  const store = sample('store');
  const paper = sample('paper');
  const copies = sample('copies');
  const pin = text('shell:tagsRail.pinned');
  const pinned = sample('pinned');
  const backup = sample('backup');
  const phrase = sample('phrase');
  const item = esc(copy.t('notes:footerStats.items', { count: 1 }));
  const count = sample('count');
  const notes = text('shell:tagsRail.notes');
  const tasks = text('shell:tagsRail.tasks');
  const comment = sample('comment');
  const underline = text('editor:toolbar.underline');
  const quote = sample('quote');
  const ideas = sample('ideas');
  const capture = text('shell:dashboard.w.quickCapture.name');
  const later = sample('later');
  const demos = [
    mdDemo(p.mdDemoHeadings,
      `# ${planning}\n## ${week}\n### ${monday}`,
      `<p class="d-h1">${planning}</p><p class="d-h2">${week}</p><p class="d-h3">${monday}</p>`
    ),
    !locale ? mdDemo(p.mdDemoInline,
      '**bold**, *italic*, ~~done~~,\n==marked== and `inline code`',
      '<p class="d-p"><strong>bold</strong>, <em>italic</em>, <s>done</s>, <span class="d-mark">marked</span> and <code class="d-code">inline code</code></p>'
    ) : mdDemo(p.mdDemoInline,
      `**${bold}**, *${italic}*, ~~${done}~~,\n==${marked}==, \`${inline}\``,
      `<p class="d-p"><strong>${bold}</strong>, <em>${italic}</em>, <s>${done}</s>, <span class="d-mark">${marked}</span>, <code class="d-code">${inline}</code></p>`
    ),
    mdDemo(p.mdDemoTasks,
      `- [x] ${derive}\n- [ ] ${trust}`,
      `<div class="d-task"><span class="d-box on">${TASK_CHECK_ICON}</span>${derive}</div><div class="d-task"><span class="d-box"></span>${trust}</div>`
    ),
    mdDemo(p.mdDemoLists,
      `1. ${write}\n2. ${store}\n   - ${paper}\n   - ${copies}`,
      `<ol class="d-list"><li>${write}</li><li>${store}<ul><li>${paper}</li><li>${copies}</li></ul></li></ol>`
    ),
    mdDemo(p.mdDemoCallouts,
      `&gt; [!info] ${pin}\n&gt; ${pinned}\n\n&gt; [!warning] ${backup}\n&gt; ${phrase}`,
      `<div class="d-call d-info">${CALL_INFO_ICON}<div><strong>${pin}</strong><p>${pinned}</p></div></div><div class="d-call d-warn">${CALL_WARN_ICON}<div><strong>${backup}</strong><p>${phrase}</p></div></div>`
    ),
    mdDemo(p.mdDemoTable,
      `| ${item} | ${count} |\n| --- | --- |\n| ${notes} | 12 |\n| ${tasks} | 5 |`,
      `<table class="d-table"><thead><tr><th>${item}</th><th>${count}</th></tr></thead><tbody><tr><td>${notes}</td><td>12</td></tr><tr><td>${tasks}</td><td>5</td></tr></tbody></table>`
    ),
    mdDemo(p.mdDemoCode,
      `\`\`\`js\n// ${comment}\nconst keys = deriveKeys(phrase);\n\`\`\``,
      `<pre class="d-cb"><code><span class="t-c">// ${comment}</span>\n<span class="t-k">const</span> keys = <span class="t-f">deriveKeys</span>(phrase);</code></pre>`
    ),
    !locale ? mdDemo(p.mdDemoScripts,
      'H&lt;sub&gt;2&lt;/sub&gt;O and E = mc&lt;sup&gt;2&lt;/sup&gt;,\n&lt;u&gt;underline&lt;/u&gt; included',
      '<p class="d-p">H<sub>2</sub>O and E = mc<sup>2</sup>, <u>underline</u> included</p>'
    ) : mdDemo(p.mdDemoScripts,
      `H&lt;sub&gt;2&lt;/sub&gt;O, E = mc&lt;sup&gt;2&lt;/sup&gt;,\n&lt;u&gt;${underline}&lt;/u&gt;`,
      `<p class="d-p">H<sub>2</sub>O, E = mc<sup>2</sup>, <u>${underline}</u></p>`
    ),
    mdDemo(p.mdDemoMath,
      '$e^{i\\pi} + 1 = 0$',
      '<p class="d-math">e<sup>i&pi;</sup> + 1 = 0</p>'
    ),
    mdDemo(p.mdDemoQuote,
      `&gt; ${quote}\n\n${ideas}`,
      `<blockquote class="d-quote">${quote}</blockquote><p class="d-p" style="margin-top:8px">${ideas.replace('[[', '<span class="d-nl">').replace(']]', '</span>')}</p>`
    ),
    mdDemo(p.mdDemoDivider,
      `${capture}\n\n---\n\n${later}`,
      `<p class="d-p">${capture}</p><hr class="d-hr"><p class="d-p">${later}</p>`
    ),
  ];
  return `<section class="md-sec">
<h2 class="eyebrow">// ${esc(p.mdShowcase)}</h2>
${demos.join('\n')}
</section>`;
}

/** The CSS that shows one key set: the root carries data-hk-os and data-hk-app. */
function keySetCss(root: string, rowClass: string): string {
  return `${root}[data-hk-os="mac"] [data-os="pc"],${root}[data-hk-os="pc"] [data-os="mac"],${root}[data-hk-app="web"] [data-app="desktop"],${root}[data-hk-app="desktop"] [data-app="web"],${root}[data-hk-app="drawing"] [data-app="web"],${root}[data-hk-app="drawing"] [data-app="desktop"],${root}[data-hk-app="web"] [data-app="drawing"],${root}[data-hk-app="desktop"] [data-app="drawing"],${root}[data-hk-app="web"] .${rowClass}[data-desktop-only]{display:none}`;
}

/** The English typing note from common.json, the one hotkeys string the sheet shares with the app. */
function readTypingNote(): string {
  const cat = JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, 'en', 'common.json'), 'utf8')) as {
    hotkeys?: { typingNote?: string };
  };
  return cat.hotkeys?.typingNote ?? '';
}

/**
 * The printable cheat sheet page (see cheatSheetPath). A standalone page,
 * NOT on the docs shell: on screen it shows the sheet as a paper card under
 * a slim toolbar with a Print button (static-pages.js, initCheatSheet); in
 * print it is the sheet alone, one A4 page, two columns. The sheet itself
 * is always paper-white in both themes, so what you see is what prints.
 * Sourced from src/hotkeysData.ts like the modal and the FAQ leaf, so the
 * two can never drift. Links come here from the About modal's Hotkeys
 * tab, the site footer, and the keyboard-shortcuts answer.
 */
function renderCheatSheetHtml(hotkeyGroups: HotkeyGroupData[], original = false): string {
  // English-only page: its chrome strings live here, not in the catalogs
  // (the roadmap/brand pattern - a string in en/faq.json would oblige 16
  // translations of a page that only exists in English).
  const title = 'Keyboard shortcuts cheat sheet';
  const desc = 'Every PrivacyNotes keyboard shortcut on one printable A4 page.';
  const printLabel = 'Print';
  const hint = 'Prints on one A4 page - or choose PDF in the print dialog to save it as a file.';
  const legend = 'On Windows and Linux, ⌘ is Ctrl and ⌥ is Alt.';
  const legendPc = 'On a Mac, Ctrl is ⌘ and Alt is ⌥.';
  // The rule the app's key matcher follows (shortcutMatch.ts), said once for
  // anybody whose keyboard is not a US one. It shares the legend's line: the
  // footer is what tips the desktop sheet onto a second A4 page.
  const layoutNote = 'Keys follow the characters your keyboard types, not US key positions.';
  // Groups and rows render the English source labels straight from
  // hotkeysData; only the typing note is shared with the app's catalog.
  const typingNote = readTypingNote();
  // One sheet per key set (Mac or Windows and Linux, browser or desktop
  // app), each with its own two columns: the sets differ in rows and in key
  // widths, so one balance cannot fit all four. The page shows one at a time.
  const renderSet = (os: KeyOs, app: 'web' | 'desktop' | 'drawing') => {
    const desktop = app === 'desktop';
    const groups = (app === 'drawing' ? drawingHotkeyGroups : hotkeyGroups)
      .map((g) => ({ g, rows: g.rows.filter((r) => rowCaps(r, os, desktop).length > 0) }))
      .filter((x) => x.rows.length > 0);
    const renderGroup = ({ g, rows }: (typeof groups)[number]) => {
      const html = rows
        .map((r) => {
          // "Toggle this help" is the MODAL's self-reference; on paper there
          // is no "this help", so the sheet points back at the app instead.
          const label = r.i18nKey === 'toggleHelp' ? 'Show this list in the app' : r.label;
          const caps = rowCaps(r, os, desktop, true)
            .map((c) =>
              typeof c === 'string'
                ? `<span class="s-or">${c}</span>`
                : `<span class="s-k">${c.map((k) => `<kbd class="s-cap">${esc(k)}</kbd>`).join('')}</span>`
            )
            .join('');
          return `<div class="s-row"><span class="s-lbl">${esc(label)}</span><span class="s-dots"></span><span class="s-keys">${caps}</span></div>`;
        })
        .join('\n');
      return `<section class="s-g">
<h2>// ${esc(g.title)}</h2>
${html}
</section>`;
    };
    // Two explicit columns, balanced by estimated height (a group header + gap
    // weighs ~1.5 rows, and rows with long labels or many keys can wrap onto a
    // second line). CSS `columns` balanced by height alone and Formatting alone
    // outweighs the other groups, so the first column came up far shorter.
    // Brute force over the assignments (2^n): the smallest height difference
    // wins, the first group stays in the first column (mask step 2 keeps bit 0
    // set), ties prefer the fuller first column, and data order is kept inside
    // each column.
    const rowWeight = (r: (typeof groups)[number]['rows'][number]) =>
      1 + (r.label.length > 34 || r.commands.length >= 5 || (os === 'pc' && (r.commands.includes('deleteAsk') || r.commands.includes('headings') || r.commands.includes('nextTab'))) ? 0.5 : 0);
    const weight = (x: (typeof groups)[number]) => x.rows.reduce((sum, r) => sum + rowWeight(r), 1.5);
    let bestMask = 1;
    let bestDiff = Infinity;
    let bestLeft = 0;
    for (let mask = 1; mask < 1 << groups.length; mask += 2) {
      let l = 0;
      let r = 0;
      groups.forEach((x, i) => (mask & (1 << i) ? (l += weight(x)) : (r += weight(x))));
      const diff = Math.abs(l - r);
      if (diff < bestDiff || (diff === bestDiff && l > bestLeft)) {
        bestDiff = diff;
        bestLeft = l;
        bestMask = mask;
      }
    }
    const col = (keep: boolean) =>
      groups
        .filter((_, i) => Boolean(bestMask & (1 << i)) === keep)
        .map(renderGroup)
        .join('\n');
    return `<div class="s-cols" data-os="${os}" data-app="${app}">
<div class="s-col">
${col(true)}
</div>
<div class="s-col">
${col(false)}
</div>
</div>`;
  };
  const sets = (['mac', 'pc'] as const).flatMap((os) => (['web', 'desktop', 'drawing'] as const).map((app) => renderSet(os, app))).join('\n');
  const heading = original ? 'h1' : 'h2';
  const sheet = `<header class="s-head">
<div class="s-brand"><img src="/privacy-notes.webp" width="22" height="22" alt="" aria-hidden="true" draggable="false">${brandMark()}</div>
<${heading} class="s-title">${esc(title)}</${heading}>
<span class="s-meta"><span data-set-name="mac">Mac</span><span data-set-name="pc">Windows and Linux</span>, <span data-set-name="web">browser</span><span data-set-name="desktop">desktop app</span><span data-set-name="drawing">drawing</span> · v${VERSION}</span>
</header>
${sets}
<footer class="s-foot">
<p data-legend="mac">${esc(legend)} ${esc(layoutNote)}</p>
<p data-legend="pc">${esc(legendPc)} ${esc(layoutNote)}</p>
${typingNote ? `<p>${esc(typingNote)}</p>` : ''}
</footer>`;
  const sheetCss = `.s-head{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;border-bottom:2px solid #15171a;padding-bottom:10px}
.s-brand{display:inline-flex;align-items:center;gap:8px;font-size:var(--fs-title);letter-spacing:-.01em}
.s-brand img{width:22px;height:22px}
.s-head .s-title{margin:0;font-size:var(--fs-row);font-weight:700;color:#3d434a;letter-spacing:-.01em}
.s-meta{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--fs-meta);color:#8a9099}
/* minmax(0,1fr), never bare 1fr: the dot leaders are one long nowrap glyph
   run, and a bare 1fr track's auto minimum honors that intrinsic width,
   pushing the second column off the sheet. */
.s-cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);column-gap:8mm;align-items:start;margin-top:14px}
.s-col{min-width:0}
/* The row padding and the group gap are what keep the sheet on ONE A4
   page; the longer column sets the height. Measure with a real print
   (headless Chrome, --print-to-pdf) after a row is added. */
.s-g{margin:0 0 12px}
.s-g:last-child{margin-bottom:0}
.sheet .s-g h2{line-height:1.5;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--fs-meta);font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#1E40AF;margin:0 0 4px}
.s-row{display:flex;align-items:center;gap:6px;min-width:0;padding:2px 0;border-top:1px solid #e7e9ec;font-size:var(--fs-small);color:#3d434a}
.s-g h2+.s-row{border-top:0}
.s-lbl{flex:0 1 auto;min-width:0;overflow-wrap:break-word}
/* Dot leader between label and keys: REAL TEXT (a clipped run of middots),
   not a gradient background. A gradient rasterizes in the macOS save-as-PDF
   path and came out as broken dashes; glyphs are vectors in every print
   engine. The row's align-items centers it. */
.s-dots{flex:1 1 0;min-width:8px;overflow:hidden;white-space:nowrap;color:#c9ced4;font-size:var(--fs-meta);line-height:1;letter-spacing:5px;text-align:center}
.s-dots::before{content:"································································································"}
/* direction:ltr - a key sequence is a forced-LTR island under RTL, so a
   combined cap like "1 – ⌥⌘6" cannot reorder.
   Each binding stays atomic in .s-k while
   long multi-shortcut rows wrap cleanly at "/" instead of overflowing. */
.s-keys{display:inline-flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:3px;flex:0 0 auto;max-width:72%;direction:ltr}
.s-k{display:inline-flex;align-items:center;gap:3px;white-space:nowrap}
.s-or{color:#8a9099;font-size:var(--fs-meta);padding:0 1px}
${keySetCss('.sheet', 's-row')}
.sheet[data-hk-os="mac"] [data-legend="pc"],.sheet[data-hk-os="pc"] [data-legend="mac"],.sheet[data-hk-app="web"] [data-set-name="desktop"],.sheet[data-hk-app="desktop"] [data-set-name="web"],.sheet[data-hk-app="drawing"] [data-set-name="web"],.sheet[data-hk-app="drawing"] [data-set-name="desktop"],.sheet[data-hk-app="web"] [data-set-name="drawing"],.sheet[data-hk-app="desktop"] [data-set-name="drawing"],.sheet[data-hk-os="mac"] [data-set-name="pc"],.sheet[data-hk-os="pc"] [data-set-name="mac"]{display:none}
kbd.s-cap{display:inline-flex;min-width:20px;height:20px;padding:0 5px;align-items:center;justify-content:center;border:1px solid #d5d9de;border-bottom-width:2px;border-radius:5px;background:#f5f6f8;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--fs-meta);font-weight:600;color:#15171a}
.s-foot{margin-top:10px;padding-top:8px;border-top:1px solid #e7e9ec}
.s-foot p{margin:0 0 6px;font-size:var(--fs-meta);color:#5b6168}
.s-foot p:last-child{margin-bottom:0}`;
  const printCss = `/* Zero page margin on purpose: the browser prints its own header/footer
   (title, URL, date, page count) INSIDE the page margin, so a 0mm margin
   leaves them no room and Chrome/Safari drop them. The sheet keeps the
   optical margin as its own padding, well clear of printer hardware
   margins. */
@page{size:A4;margin:0}
@media print{
body{background:#fff}
.bar,.hint{display:none}
.sheet{width:auto;max-width:none;margin:0;border:0;border-radius:0;box-shadow:none;padding:8mm 11mm}
.s-cols{margin-top:10px}
.s-g{margin:0 0 9px}
.s-row{padding:1px 0}
.s-foot{margin-top:8px;padding-top:6px}
kbd.s-cap,.s-g h2,.sheet .pn-mark-a{-webkit-print-color-adjust:exact;print-color-adjust:exact}
}`;
  if (!original) {
    // Keep the app's selected key set and the balanced print columns in
    // both layouts. Only the on-screen toolbar and spacing differ.
    const styles = `${TYPE_SCALE_CSS}${BRAND_CSS}${sheetCss}${printCss}`;
    const head = metadata(leafPath('en', 'keyboard-shortcuts'), title + ' - PrivacyNotes', desc);
    return alpinePage(cheatSheetPath(), 'library', head, template('shortcuts', { version: VERSION, sheet }), styles);
  }
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} - PrivacyNotes</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${ORIGIN}${leafPath('en', 'keyboard-shortcuts')}">
<meta property="og:title" content="${esc(title)} - PrivacyNotes">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${ORIGIN}${cheatSheetPath()}">
<meta property="og:site_name" content="PrivacyNotes">
${ogLocaleTag('en')}
${OG_IMAGE_TAGS}
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
${THEME_SCRIPT_TAG}
<script src="/static-pages.js" defer></script>
<style>
${themeVarsCss(
  '--bg:#f2f3f5;--fg:#15171a;--muted:#5b6168;--line:#e7e9ec;--accent:#1E40AF;--on-accent:#fff',
  '--bg:#0e1014;--fg:#e7e9ec;--muted:#9aa1aa;--line:#23262c;--accent:#4A90D9;--on-accent:#03203E'
)}
${TYPE_SCALE_CSS}
${BRAND_CSS}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;line-height:1.5}
.bar{position:sticky;top:0;z-index:2;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 20px;background:var(--bg);border-bottom:1px solid var(--line)}
.bar-brand{display:inline-flex;align-items:center;gap:9px;font-size:var(--fs-row);color:var(--fg);text-decoration:none}
.bar-brand img{width:26px;height:26px}
.btn-print{display:inline-flex;align-items:center;gap:8px;height:36px;padding:0 16px;border:0;border-radius:9px;background:var(--accent);color:var(--on-accent);font-family:inherit;font-size:var(--fs-body);font-weight:600;line-height:1;white-space:nowrap;cursor:pointer}
.btn-print:hover{filter:brightness(1.08)}
.btn-print svg{flex:0 0 auto}
.hint{max-width:210mm;margin:18px auto 0;padding:0 20px;font-size:var(--fs-compact);color:var(--muted);text-align:center}
/* The sheet is paper: fixed light colors in both themes, so the preview on
   screen is exactly what comes out of the printer. */
.sheet{width:210mm;max-width:100%;margin:18px auto 48px;background:#fff;color:#15171a;border:1px solid var(--line);border-radius:4px;box-shadow:0 12px 40px rgba(0,0,0,.14);padding:12mm 11mm}
${sheetCss}
.bar-picks{display:flex;gap:8px;flex-wrap:wrap}
.bar-pickset{display:inline-flex;border:1px solid var(--line);border-radius:99px;padding:2px}
.hk-pick{display:inline-flex;align-items:center;gap:6px;border:0;background:none;font:inherit;font-size:var(--fs-compact);font-weight:600;color:var(--muted);padding:5px 11px;border-radius:99px;cursor:pointer}
.hk-pick svg{flex:0 0 auto}
.hk-pick:disabled{opacity:.45;cursor:default}
.hk-pick[aria-pressed="true"]{background:var(--line);color:var(--fg)}
${printCss}
/* SCREEN-scoped on purpose: the macOS/WebKit print path measures the page
   in points (A4 = 595), which is under this breakpoint, so an unscoped
   query printed the PHONE layout - one stacked column across two pages.
   Print must always keep the two-column sheet. */
@media screen and (max-width:700px){
.s-cols{grid-template-columns:1fr}
.sheet{margin:16px auto 32px;padding:24px 20px}
.hint{margin-top:14px}
}
</style>
</head>
<body data-static-page="cheatsheet">
<div class="bar">
<a class="bar-brand" href="${helpPath('en')}"><img src="/privacy-notes.webp" width="26" height="26" alt="" aria-hidden="true" draggable="false">${brandMark()}</a>
<div class="bar-picks" hidden>
<div class="bar-pickset">${hkPick('os', 'mac', 'Mac', true)}${hkPick('os', 'pc', 'Windows and Linux')}</div>
<div class="bar-pickset" data-hk-apps>${hkPick('app', 'web', 'Browser', true)}${hkPick('app', 'desktop', 'Desktop app')}</div>
<div class="bar-pickset">${hkPick('sheet', 'notes', 'Notes', true)}${hkPick('sheet', 'drawing', 'Drawing')}</div>
</div>
<button class="btn-print" id="cs-print" type="button">${PRINTER_ICON}${esc(printLabel)}</button>
</div>
<p class="hint">${esc(hint)}</p>
<main class="sheet" data-hk-os="mac" data-hk-app="web">
${sheet}
</main>
</body>
</html>`;
}

/** The rendered demo section for the showcase entry; '' otherwise. */
function entryShowcase(id: string, p: Record<string, string>, locale?: HelpLocale): string {
  if (id === 'markdown-syntax') return renderMarkdownShowcase(p, locale);
  return '';
}

/**
 * The Help search box - ONE source of truth for hub and leaves. The hub
 * variant is the JS-enhanced live filter over the answers on the page
 * (ships hidden; static-pages.js reveals it). The leaf variant stays a
 * real GET form to the hub, so it works with no JS at all and
 * static-pages.js reads ?q= on the hub to prefill + filter; with JS it is
 * upgraded in place into a live title typeahead over `index`, whose last
 * row always hands the query to the hub for the full-text search.
 */
function searchBox(
  p: Record<string, string>,
  mode: 'hub' | 'leaf',
  locale: HelpLocale,
  total = 0,
  index = ''
): string {
  const input = (extra: string) =>
    `<input ${extra} type="search" placeholder="${esc(p.searchPlaceholder)}" aria-label="${esc(p.searchLabel)}" autocomplete="off" spellcheck="false">`;
  const clear = (id: string) =>
    `<button type="button" class="sclear" id="${id}" aria-label="${esc(p.clearSearch)}" title="${esc(p.clearSearch)}">${CLEAR_ICON}</button>`;
  if (mode === 'hub')
    return `<div class="search" id="faq-search" hidden data-count-match="${esc(p.countMatch)}" data-no-matches="${esc(p.noMatches)}" data-copy="${esc(p.copyLink)}" data-copied="${esc(p.copied)}" data-total="${total}">
${SEARCH_ICON}
${input('id="faq-q"')}
${clear('faq-clear')}
<kbd>/</kbd>
</div>`;
  return `<form class="search" action="${helpPath(locale)}" method="get" role="search" id="faq-lform" data-index="${esc(index)}" data-full="${fullSearchPath(locale)}" data-search-all="${esc(p.searchAll)}">
${SEARCH_ICON}
${input('name="q" id="faq-lq"')}
${clear('faq-lclear')}
<kbd>/</kbd>
</form>
<div class="sresults" id="faq-sr" hidden></div>`;
}

/**
 * Question titles + their leaf URLs, baked into the leaf search box so it
 * can answer as you type before anything else loads. Titles only, which
 * keeps every leaf small; the answer text comes from `fullSearchIndex`,
 * fetched on the first keystroke.
 */
function leafSearchIndex(sections: Section[], locale: HelpLocale): string {
  return JSON.stringify(
    sections.flatMap((s) => s.entries.map((e) => [stripMd(e.q), leafPath(locale, e.id)]))
  );
}

function fullSearchPath(locale: HelpLocale): string {
  return `${helpPath(locale)}/search-index.json`;
}

/**
 * The leaf search's full-text index, one file per locale: leaf URL and the
 * same folded haystack the hub filters on, so a word that only appears in
 * an answer is found from every leaf too.
 */
function fullSearchIndex(sections: Section[], locale: HelpLocale): string {
  return JSON.stringify(
    sections.flatMap((s) => s.entries.map((e) => [leafPath(locale, e.id), entryHaystack(e)]))
  );
}

function alpineIcon(id: string) {
  const icon = GUIDE_META[id].icon;
  return icon ? `<img src="/help/icons/${esc(icon)}" width="26" height="26" alt="" loading="lazy">` : guideGlyph(id, 26);
}

// Homepage, Help and the bottom of each guide share the same directory.
export function alpineDirectory(locale: string, order: readonly string[] = GUIDE_ORDER, guides?: GuidesCatalog | null, skip?: string) {
  if (guides && skip) {
    const rows = helpCache.byObjKey(guides, `dir:${locale}`, () =>
      order.filter(id => guides.guides[id]?.app).map(id => [id, `<a href="${guidePath(locale, id)}">${alpineIcon(id)}${esc(guides.guides[id].app)}${arrow}</a>`] as const)
    );
    return rows.filter(([id]) => id !== skip).map(([, html]) => html).join('\n');
  }
  const copy = siteCopy(locale);
  return order.filter(id => id !== skip && (guides ? guides.guides[id]?.app : !GUIDE_META[id].manual)).map(id => {
    const g = guides?.guides[id];
    const label = g?.app ?? copy.t(`guides:guides.${id}.app`, { defaultValue: GUIDE_META[id].name });
    const query = g && !skip ? ` data-q="${esc(`${copy.t('faq:page.guides')} ${label} ${GUIDE_META[id].name} ${g.title} ${g.lead}`)}"` : '';
    return `<a href="${guidePath(locale, id)}"${query}>${alpineIcon(id)}${esc(label)}${arrow}</a>`;
  }).join('\n');
}

function permalinkButton(url: string, label: string) {
  return `<button type="button" class="copybtn" data-copy="${esc(url)}" hidden>${LINK_ICON}<span aria-live="polite">${esc(label)}</span></button>`;
}

// Mirrors alpine/shell.ts localLinks so cached shells only scan dynamic fragments.
const LOCALIZED_SET = new Set<string>(LOCALIZED_PAGES);
const LOCAL_LINK_RE = /(<a\b[^>]*?\shref="(?:https:\/\/privacynotes\.app)?)(\/[^"?#]*)/g;
function localizeLinks(html: string, locale: string): string {
  if (locale === 'en' || !html.includes('href="')) return html;
  const slug = LOCALE_TO_SLUG[locale];
  return html.replace(LOCAL_LINK_RE, (all, prefix, p) =>
    LOCALIZED_SET.has(p) || (/^\/help(?:\/|$)/.test(p) && !p.endsWith('/cheat-sheet') && !p.includes('.')) ? prefix + slug + p : all
  );
}

// Cache alpinePage shells, templates and plain-key lookups per locale to avoid repeated disk reads and i18next parsing.
const PN_PATH = '/help/__PN_PATH__';
const alpineShellCache = new Map<string, [string, string, string[], string[]]>();
const alpineTplCache = new Map<string, { parts: string[]; keys: string[] }>();
const localeMetaCache = new Map<string, { copyLabel: string; readTime: Map<number, string>; fastCopy: ReturnType<typeof siteCopy> }>();

function makeFastCopy(copy: ReturnType<typeof siteCopy>): ReturnType<typeof siteCopy> {
  const lng = copy.language;
  const data = copy.store?.data as Record<string, Record<string, unknown>> | undefined;
  const own = data?.[lng], en = data?.en;
  const walk = (root: Record<string, unknown> | undefined, ns: string, kp: string) => {
    let cur: unknown = root?.[ns];
    for (const seg of kp.split('.')) { if (cur == null || typeof cur !== 'object') return undefined; cur = (cur as Record<string, unknown>)[seg]; }
    return typeof cur === 'string' ? cur : undefined;
  };
  const cache = new Map<string, string | null>();
  const get = (key: string): string | null => {
    let v = cache.get(key);
    if (v === undefined) {
      const i = key.indexOf(':'), ns = i < 0 ? 'landing' : key.slice(0, i), kp = i < 0 ? key : key.slice(i + 1);
      const raw = walk(own, ns, kp) ?? (lng === 'en' ? undefined : walk(en, ns, kp));
      v = raw !== undefined && !raw.includes('{{') && !raw.includes('$t(') ? raw : null;
      cache.set(key, v);
    }
    return v;
  };
  const exists = (key: string) => get(key) !== null || copy.exists(key);
  const t = (key: unknown, opts?: unknown) =>
    opts === undefined && typeof key === 'string' ? (get(key) ?? (copy.t as (k: unknown, o?: unknown) => unknown)(key, opts)) : (copy.t as (k: unknown, o?: unknown) => unknown)(key, opts);
  return new Proxy(copy, { get: (target, prop, r) => (prop === 'exists' ? exists : prop === 't' ? t : Reflect.get(target, prop, r)) });
}

function localeMeta(locale: HelpLocale, copy: ReturnType<typeof siteCopy>) {
  return localeMetaCache.get(locale) ?? localeMetaCache.set(locale, { copyLabel: copy.t('editor:link.menuCopy'), readTime: new Map(), fastCopy: makeFastCopy(copy) }).get(locale)!;
}

function alpineHelpPage(enPath: string, head: string, body: string, styles: string, copy: ReturnType<typeof siteCopy>, widgets = false): string {
  const key = `${copy.language}:${widgets ? 1 : 0}`;
  let shell = alpineShellCache.get(key);
  if (!shell) {
    const [p0, r1] = alpinePage(PN_PATH, 'library', '\uE001', '\uE003', '\uE002', copy, widgets).split('\uE001');
    const [p1, r2] = r1.split('\uE002');
    const [p2, p3] = r2.split('\uE003');
    shell = [p0, p1, p2.split(PN_PATH), p3.split(PN_PATH)];
    alpineShellCache.set(key, shell);
  }
  return shell[0] + head + shell[1] + styles + shell[2].join(enPath) + body + shell[3].join(enPath);
}

function renderAlpineTemplate(name: string, slots: Record<string, string | number>, copy: ReturnType<typeof siteCopy>): string {
  const key = `${name}:${copy.language}`;
  let tpl = alpineTplCache.get(key);
  if (!tpl) {
    const names = Object.keys(slots);
    const raw = localizeLinks(template(name, Object.fromEntries(names.map((n, i) => [n, `\uE100${i}\uE101`])), copy), copy.language);
    const parts: string[] = [], order: string[] = [];
    let pos = 0;
    for (const m of raw.matchAll(/\uE100(\d+)\uE101/g)) { parts.push(raw.slice(pos, m.index!)); order.push(names[Number(m[1])]); pos = m.index! + m[0].length; }
    parts.push(raw.slice(pos));
    tpl = { parts, keys: order };
    alpineTplCache.set(key, tpl);
  }
  let out = tpl.parts[0];
  for (let i = 0; i < tpl.keys.length; i++) out += String(slots[tpl.keys[i]]) + tpl.parts[i + 1];
  return out;
}

function alpineAsk(locale: HelpLocale, cat: FaqCatalog, sections: Section[]) {
  return helpCache.byObjKey(sections, `alpineAsk:${locale}`, () => {
    const copy = siteCopy(locale);
    const page = {
      ...cat.page, askTitle: copy.t('alpineHelp.askTitle'), askMini: copy.t('alpineHelp.ask'),
      askBody: copy.t('alpineHelp.askBody'), askQuestionPlaceholder: copy.t('alpineHelp.askExample'),
    };
    return { ask: localizeLinks(askAiBlock(page, locale, sections, true), locale), askMini: askMiniBar(page) };
  });
}

function helpHub(locale: HelpLocale, sections: Section[], cat: FaqCatalog, guideOrder: string[], guides: GuidesCatalog | null) {
  const copy = siteCopy(locale);
  const head = metadata(helpPath(locale), cat.page.metaTitle, cat.page.metaDescription, locale) + '\n' +
    hreflangCluster() + textAlternate(locale, '/llms-full.txt') + '\n' +
    faqJsonLd(sections.flatMap(s => s.entries), newestContentDate());
  const top = ['try-before-signup', 'what-can-you-see', 'free-vs-pro', 'import-from-other-apps', 'add-second-device', 'lost-phrase', 'offline', 'export'];
  const featured = new Map<string, string>();
  const copyLabel = copy.t('editor:link.menuCopy');
  const topics = sections.map(({ key, label, entries }) =>
    `<a href="#${key}" data-topic>${topicIcon(key, 19)}${esc(label)}<span>${entries.length.toLocaleString(locale)}</span></a>`);
  const options = sections.map(s => `<option value="${s.key}">${esc(s.label)}</option>`);
  const groups = sections.map(({ key, label, entries }) => {
    const questions = entries.map(e => {
      const answer = cachedParagraphs(cat, locale, e.id).join('') + cachedShowcase(cat, e.id, locale);
      const path = leafPath(locale, e.id);
      const article = `<summary>${esc(e.q)}${plus}</summary><div class="prose">${answer}
        <div class="answer-links"><a class="more" href="${path}">${esc(cat.page.openAnswer)}${arrow}</a>${permalinkButton(ORIGIN + path, copyLabel)}</div></div>`;
      if (top.includes(e.id)) featured.set(e.id, `<details>${article}</details>`);
      return `<details id="${e.id}" data-q="${esc(label + ' ' + entryHaystack(e))}">${article}</details>`;
    });
    return `<section id="${key}" class="qgroup" data-group aria-labelledby="g-${key}">
      <h2 id="g-${key}">${esc(label)}</h2><div class="qlist">${questions.join('\n')}</div></section>`;
  });
  const ids = guideOrder.filter(id => guides?.guides[id]?.app);
  const count = ids.length.toLocaleString(locale);
  return alpinePage(helpPath('en'), 'library', head, template('help', {
    ...alpineAsk(locale, cat, sections), count, directory: alpineDirectory(locale, ids, guides),
    headline: esc(copy.t('alpineHelp.headline')).replace('&lt;em&gt;', '<em>').replace('&lt;/em&gt;', '</em>'),
    allGuides: esc(copy.t('alpineHelp.allGuides', { total: count })),
    featured: top.map(id => featured.get(id)).join(''), groups: groups.join('\n'),
    topics: topics.join(''), options: options.join(''),
  }, copy), ASK_CSS + MENU_PATH_CSS + MD_SHOWCASE_CSS, copy);
}


export function renderHubHtml(
  locale: HelpLocale,
  order: FaqGroupKey[],
  rows: FaqStructureRow[],
  cat: FaqCatalog,
  guideOrder: string[],
  guides: GuidesCatalog | null,
  suggest: string,
  original = false
): string {
  const sections = cachedSections(order, rows, cat);
  if (!original) return helpHub(locale, sections, cat, guideOrder, guides);
  const total = sections.reduce((n, s) => n + s.entries.length, 0);
  const p = cat.page;
  return `<!DOCTYPE html>
<html lang="${locale}"${htmlDir(locale)}>
<head>
${headCommon(p.metaTitle, p.metaDescription, `${ORIGIN}${helpPath(locale)}`, hreflangCluster() + textAlternate(locale, '/llms-full.txt'), locale)}
${faqJsonLd(sections.flatMap((s) => s.entries), newestContentDate())}
<style>
${PAGE_VARS}
${THEME_TOGGLE_CSS}
${CHROME_CSS}
${HELP_SHARED_CSS}
${MD_SHOWCASE_CSS}
.gstrip{margin:8px 0 26px;padding:16px 18px;border:1px solid var(--line);border-radius:14px}
.gstrip .eyebrow{margin:0 0 4px}
.glead{margin:0 0 12px;font-size:var(--fs-body);color:var(--muted)}
.fgroup .eyebrow{margin:34px 0 6px}
.fgroup:first-of-type .eyebrow{margin-top:8px}
.fgroup[hidden]{display:none}
</style>
</head>
<body data-static-page="help" data-locale="${locale}" data-suggest="${esc(suggest)}">
<div class="wrap">
${siteNav({ active: 'faq', helpLocale: locale, language: helpLanguageMenu(locale, p.languageLabel, (l) => helpPath(l)) })}
<div class="pcols">
${renderSidebar({
  topicsLabel: p.topics,
  topics: topicRailItems(sections, (k) => `#g-${k}`),
  guidesLabel: p.guides,
  sourcesLabel: p.docsRail,
  sourcesNote: p.sourcesNote,
  guideItems: guideRailItems(locale, guideOrder, guides),
  homeHref: helpPath(locale),
  homeLabel: p.browseAll,
  id: 'faq-rail',
})}
<div class="col-head">
<h1>${esc(p.title)}</h1>
<p class="sub">${esc(p.sub)}</p>
${searchBox(p, 'hub', locale, total)}
<p class="count" id="faq-count"></p>
${askMiniBar(p)}
</div>
<div class="col-body" id="faq-list">
${renderSections(sections, locale, cat)}
<div class="noresults" id="faq-empty" hidden>
<p id="faq-empty-lead"></p>
<button type="button" class="btn btn-ghost" id="faq-empty-clear">${CLEAR_ICON}${esc(p.clearSearch)}</button>
</div>
${askAiBlock(p, locale, sections)}${feedbackBlock(p.feedbackPrompt)}
</div>
</div>
</div>
${helpFooter(locale, p.languageLabel, (l) => helpPath(l))}
</body>
</html>`;
}

const cachedSections = (o: FaqGroupKey[], r: FaqStructureRow[], c: FaqCatalog) => helpCache.byObj(c, () => buildSections(o, r, c));
const cachedRowMap = (r: FaqStructureRow[]) => helpCache.byObj(r, () => new Map(r.map((row) => [row.id, row])));
const cachedParagraphs = (c: FaqCatalog, l: HelpLocale, id: string) =>
  helpCache.byObjKey(c, `par:${l}:${id}`, () => c.entries[id].a.map((par) => renderParagraph(par, c.page, l)));
const cachedShowcase = (c: FaqCatalog, id: string, l?: HelpLocale) =>
  id === 'markdown-syntax' ? helpCache.byObjKey(c, `show:${l ?? ''}`, () => entryShowcase(id, c.page, l)) : '';
const cachedLeafSearchIndex = (s: Section[], l: HelpLocale) => helpCache.byObjKey(s, `idx:${l}`, () => leafSearchIndex(s, l));
const cachedLeafSearchBox = (p: Record<string, string>, s: Section[], l: HelpLocale) =>
  helpCache.byObjKey(s, `sbox:${l}`, () => searchBox(p, 'leaf', l, 0, cachedLeafSearchIndex(s, l)));
const cachedGroupRail = (s: Section[], l: HelpLocale, group: FaqGroupKey) =>
  helpCache.byObjKey(s, `rail:${l}:${group}`, () => s.find(sec => sec.key === group)!.entries.map(e => `<a href="${leafPath(l, e.id)}">${esc(e.q)}</a>`).join(''));
const cachedAskAiBlock = (p: Record<string, string>, l: HelpLocale, s: Section[]) => helpCache.byObjKey(s, `ai:${l}`, () => askAiBlock(p, l, s));
const cachedGuideRailItems = (l: HelpLocale, o: string[], g: GuidesCatalog | null) => g ? helpCache.byObjKey(g, `rail:${l}`, () => guideRailItems(l, o, g)) : [];

export function renderLeafHtml(
  locale: HelpLocale,
  order: FaqGroupKey[],
  rows: FaqStructureRow[],
  cat: FaqCatalog,
  guideOrder: string[],
  guides: GuidesCatalog | null,
  id: string,
  suggest: string,
  relatedIds: readonly string[],
  original = false
): string {
  const p = cat.page;
  const row = cachedRowMap(rows).get(id)!;
  const entry = cat.entries[id];
  const groupLabel = cat.groups[row.group] ?? row.group;
  const sections = cachedSections(order, rows, cat);
  // Scored from the English catalog, so every locale lists the same pages.
  const related = relatedIds.filter((r) => cat.entries[r]?.q).map((r) => ({ id: r }));
  const showcase = cachedShowcase(cat, id, original ? undefined : locale);
  const showcaseCss = id === 'markdown-syntax' ? MD_SHOWCASE_CSS : '';
  const paragraphs = cachedParagraphs(cat, locale, id).join('\n');
  if (!original) {
    const copy = siteCopy(locale);
    const meta = localeMeta(locale, copy);
    const widgetIds = helpWidgetsFor(id);
    const [primaryWidget, ...secondaryWidgets] = widgetIds;
    const leadWidget = primaryWidget ? preview({ id: primaryWidget, name: entry.q }, meta.fastCopy) : '';
    const extraWidgets = secondaryWidgets.map(widgetId => preview({ id: widgetId, name: featureTitle(widgetId, meta.fastCopy) }, meta.fastCopy)).join('');
    const path = leafPath(locale, id);
    const permalink = ORIGIN + path;
    const head = metadata(path, stripMd(entry.q) + ' - PrivacyNotes', excerpt(entry.a[0]), locale) + '\n' +
      hreflangCluster(id) + textAlternate(locale, path + '.md') + '\n' + faqJsonLd([entry], contentDate(id)) + '\n' +
      breadcrumbJsonLd(p.title, ORIGIN + helpPath(locale), entry.q, permalink);
    const link = (r: { id: string }) => `<a href="${leafPath(locale, r.id)}"${r.id === id ? ' aria-current="page"' : ''}>${esc(cat.entries[r.id].q)}</a>`;
    const minutes = Math.max(1, Math.ceil(entry.a.join(' ').split(/\s+/).length / 210));
    let info = meta.readTime.get(minutes);
    if (!info) {
      info = esc(copy.t('alpineHelp.readTime', { minutes: minutes.toLocaleString(locale) }));
      meta.readTime.set(minutes, info);
    }
    const body = renderAlpineTemplate('article', {
      ...alpineAsk(locale, cat, sections), group: row.group, label: esc(groupLabel), title: esc(stripMd(entry.q)),
      info, copyLink: permalinkButton(permalink, meta.copyLabel),
      answer: localizeLinks(leadWidget + paragraphs + extraWidgets + showcase + sourcesBlock(p, id, ''), locale),
      search: cachedLeafSearchBox(p, sections, locale),
      related: related.length ? `<div class="related"><h2>${esc(p.related)}</h2>${related.map(link).join('')}</div>` : '',
      rail: cachedGroupRail(sections, locale, row.group).replace(`href="${path}"`, `href="${path}" aria-current="page"`),
    }, copy);
    return alpineHelpPage(leafPath('en', id), head, body, ASK_CSS + MENU_PATH_CSS + showcaseCss, copy, widgetIds.length > 0);
  }
  const relatedHtml = related.length
    ? `<div class="related">
<h2 class="eyebrow">// ${esc(p.related)}</h2>
${related.map((r) => `<a class="rel-q" href="${leafPath(locale, r.id)}">${esc(cat.entries[r.id].q)}<span class="chev" aria-hidden="true"></span></a>`).join('\n')}
</div>`
    : '';
  return `<!DOCTYPE html>
<html lang="${locale}"${htmlDir(locale)}>
<head>
${headCommon(`${stripMd(entry.q)} - PrivacyNotes`, excerpt(entry.a[0]), `${ORIGIN}${leafPath(locale, id)}`, hreflangCluster(id) + textAlternate(locale, `${leafPath('en', id)}.md`), locale)}
${faqJsonLd([entry], contentDate(id))}
${breadcrumbJsonLd(p.title, `${ORIGIN}${helpPath(locale)}`, entry.q, `${ORIGIN}${leafPath(locale, id)}`)}
<style>
${PAGE_VARS}
${THEME_TOGGLE_CSS}
${CHROME_CSS}
${HELP_SHARED_CSS}
h1{font-size:var(--fs-display-2)}
.leaf-body p{margin:0 0 14px;font-size:var(--fs-title);color:var(--muted);line-height:1.65}
.leaf-body p:first-child{margin-top:2px}
.leaf-body .lst li{font-size:var(--fs-title)}
.related{margin-top:34px}
.related .eyebrow{margin:0 0 4px}
.rel-q{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:13px 2px;border-top:1px solid var(--line);font-size:var(--fs-row);font-weight:600;color:var(--fg);text-decoration:none;letter-spacing:-.01em}
.related .eyebrow + .rel-q{border-top:0}
.rel-q:hover{color:var(--accent);text-decoration:none}
.rel-q .chev{transform:rotate(-45deg);margin-top:0}
.srcs{margin:26px 0 0;padding-top:18px;border-top:1px solid var(--line)}
.srcs .eyebrow{margin:0 0 6px}
.src-row{display:flex;align-items:center;gap:10px;padding:9px 2px;border-top:1px solid var(--line);color:var(--faint);text-decoration:none}
.srcs .eyebrow + .src-row{border-top:0}
.src-row:hover{text-decoration:none}
.src-row:hover .src-file{color:var(--accent)}
.src-lbl{flex:1;min-width:0;display:flex;flex-wrap:wrap;align-items:baseline;gap:1px 9px}
.src-file{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--fs-compact);font-weight:600;color:var(--fg)}
.src-head{font-size:var(--fs-body);color:var(--muted)}
.src-note{margin:10px 0 0;font-size:var(--fs-compact);color:var(--faint)}
${showcaseCss}
</style>
</head>
<body data-static-page="help-leaf" data-locale="${locale}" data-suggest="${esc(suggest)}">
<div class="wrap">
${siteNav({ active: 'faq', helpLocale: locale, language: helpLanguageMenu(locale, p.languageLabel, (l) => leafPath(l, id)) })}
<div class="pcols">
${renderSidebar({
  topicsLabel: p.topics,
  topics: topicRailItems(sections, (k) => `${helpPath(locale)}#g-${k}`, row.group),
  guidesLabel: p.guides,
  sourcesLabel: p.docsRail,
  sourcesNote: p.sourcesNote,
  guideItems: cachedGuideRailItems(locale, guideOrder, guides),
  homeHref: helpPath(locale),
  homeLabel: p.browseAll,
})}
<p class="crumb"><a href="${helpPath(locale)}">${esc(p.title)}</a><span class="sep">/</span><a href="${helpPath(locale)}#g-${esc(row.group)}">${esc(groupLabel)}</a></p>
<div class="col-head">
<h1>${esc(stripMd(entry.q))}</h1>
${askMiniBar(p)}
</div>
<div class="col-body">
<div class="leaf-body">
${paragraphs}
</div>
${showcase}
${sourcesBlock(p, id)}
${relatedHtml}
<div class="leaf-hub">
<p class="lh-title">${esc(p.title)}</p>
<p class="sub">${esc(p.sub)}</p>
${searchBox(p, 'leaf', locale, 0, cachedLeafSearchIndex(sections, locale))}
</div>
${cachedAskAiBlock(p, locale, sections)}${feedbackBlock(p.feedbackPrompt)}
</div>
</div>
</div>
${helpFooter(locale, p.languageLabel, (l) => leafPath(l, id))}
</body>
</html>`;
}

export function renderGuideHtml(
  locale: HelpLocale,
  order: FaqGroupKey[],
  rows: FaqStructureRow[],
  guideOrder: string[],
  guides: GuidesCatalog,
  cat: FaqCatalog,
  id: string,
  suggest: string,
  original = false
): string {
  const g = guides.guides[id];
  const gp = guides.page;
  const p = cat.page;
  const faqSections = cachedSections(order, rows, cat);
  const alpine = !original;
  const rail: string[] = [];
  let count = 0;
  const stepsHtml = (steps: string[]) => {
    count += steps.length;
    return steps.map(st => {
      const html = renderInline(fill(st, { app: g.app }), locale);
      return alpine
        ? `<li><label><input type="checkbox" autocomplete="off"><span>${html}</span></label></li>`
        : `<li>${html}</li>`;
    }).join('\n');
  };
  const iconHref = guideIconHref(id);
  const glyph = guideGlyph(id, 72);
  const tile = iconHref
    ? `<div class="app-tile"><img src="${iconHref}" width="72" height="72" alt="" loading="eager"></div>`
    : glyph
      ? `<div class="app-tile">${glyph}</div>`
      : '';
  const allSections: GuideSection[] = GUIDE_META[id].manual ? g.sections : [...g.sections, { h: gp.importTitle, steps: g.importSteps ?? gp.importSteps }];
  const sections = allSections
    .map((s, index) => {
      // The shot leads its section: a section with only an img renders
      // between the lead and the first heading. Intrinsic width/height
      // are always emitted so the reserved box kills the layout shift.
      const shot = s.img?.src
        ? `<figure class="guide-shot"><img src="${esc(s.img.src)}" alt="${esc(s.img.alt)}" width="${s.img.width}" height="${s.img.height}" loading="lazy" decoding="async"></figure>`
        : '';
      const head = s.h ? `<h2>${esc(s.h)}</h2>` : '';
      const paras = (s.p ?? []).map((par) => `<p>${renderInline(par)}</p>`).join('\n');
      const steps = s.steps?.length
        ? `<ol${alpine ? ' class="steps"' : ''}>${stepsHtml(s.steps)}</ol>` : '';
      const part = `part-${index + 1}`;
      if (s.h) rail.push(`<a href="#${part}">${esc(s.h)}</a>`);
      const body = `${shot}\n${head}\n${paras}\n${steps}`;
      return alpine ? `<section class="guide-section" id="${part}">${body}</section>` : body;
    })
    .join('\n');
  if (alpine) {
    const copy = siteCopy(locale);
    const path = guidePath(locale, id);
    const permalink = ORIGIN + path;
    const head = metadata(path, g.metaTitle, excerpt(g.lead), locale) + '\n' + guideHreflang(id) + textAlternate(locale, path + '.md') + '\n' +
      breadcrumbJsonLd(p.title, ORIGIN + helpPath(locale), g.title, permalink) + '\n' + guideJsonLd(g, permalink, locale, contentDate(id));
    const progress = esc(copy.t('alpineHelp.progress', { total: count.toLocaleString(locale) }))
      .replace('{{done}}', `<span>${(0).toLocaleString(locale)}</span>`);
    const body = renderAlpineTemplate('guide', {
      ...alpineAsk(locale, cat, faqSections), title: esc(g.title), lead: localizeLinks(renderInline(g.lead, locale), locale), icon: alpineIcon(id),
      copyLink: permalinkButton(permalink, localeMeta(locale, copy).copyLabel),
      rail: rail.join(''), count, info: esc(copy.t('notes:canvas.unitSteps', { count })), progress, sections: localizeLinks(sections, locale),
      manual: GUIDE_META[id].manual ? ' hidden' : '',
      otherGuides: esc(gp.otherGuides), directory: alpineDirectory(locale, guideOrder, guides, id),
    }, copy);
    return alpineHelpPage(guidePath('en', id), head, body, ASK_CSS + MENU_PATH_CSS, copy);
  }
  return `<!DOCTYPE html>
<html lang="${locale}"${htmlDir(locale)}>
<head>
${headCommon(g.metaTitle, excerpt(g.lead), `${ORIGIN}${guidePath(locale, id)}`, guideHreflang(id) + textAlternate(locale, `${guidePath('en', id)}.md`), locale)}
${breadcrumbJsonLd(p.title, `${ORIGIN}${helpPath(locale)}`, g.title, `${ORIGIN}${guidePath(locale, id)}`)}
${guideJsonLd(g, `${ORIGIN}${guidePath(locale, id)}`, locale, contentDate(id))}
<style>
${PAGE_VARS}
${THEME_TOGGLE_CSS}
${CHROME_CSS}
${HELP_SHARED_CSS}
h1{font-size:var(--fs-display-2)}
.lead{font-size:var(--fs-title);color:var(--muted);line-height:1.6;margin:0 0 4px}
.guide-body h2{font-size:var(--fs-heading);font-weight:700;letter-spacing:-.01em;margin:26px 0 8px}
.guide-body>h2:first-child{margin-top:14px}
.guide-body>p:first-child{margin-top:14px}
.guide-body>figure.guide-shot:first-child{margin-top:14px}
.guide-shot{margin:0 0 18px}
.guide-shot img{display:block;width:100%;height:auto;border:1px solid var(--line);border-radius:10px}
.guide-body p{margin:0 0 13px;font-size:var(--fs-title);color:var(--muted);line-height:1.65}
.guide-body ol{margin:0 0 16px;padding-inline-start:22px}
.guide-body ol li{margin:0 0 9px;font-size:var(--fs-title);color:var(--muted);line-height:1.6}
.guide-body ol li::marker{color:var(--accent);font-weight:600}
</style>
</head>
<body data-static-page="help-guide" data-locale="${locale}" data-suggest="${esc(suggest)}">
<div class="wrap">
${siteNav({ active: 'faq', helpLocale: locale, language: helpLanguageMenu(locale, p.languageLabel, (l) => guidePath(l, id)) })}
<div class="pcols">
${renderSidebar({
  topicsLabel: p.topics,
  topics: topicRailItems(faqSections, (k) => `${helpPath(locale)}#g-${k}`),
  guidesLabel: p.guides,
  sourcesLabel: p.docsRail,
  sourcesNote: p.sourcesNote,
  guideItems: guideRailItems(locale, guideOrder, guides, id),
  homeHref: helpPath(locale),
  homeLabel: p.browseAll,
})}
<p class="crumb"><a href="${helpPath(locale)}">${esc(p.title)}</a><span class="sep">/</span>${esc(p.guides)}</p>
<div class="col-head">
<div class="head-row">
${tile}
<div class="head-txt">
<h1>${esc(g.title)}</h1>
<p class="lead">${esc(g.lead)}</p>
</div>
</div>
${askMiniBar(p)}
</div>
<div class="col-body">
<div class="guide-body">
${sections}
</div>
${cachedAskAiBlock(p, locale, faqSections)}${feedbackBlock(p.feedbackPrompt)}
</div>
</div>
</div>
${helpFooter(locale, p.languageLabel, (l) => guidePath(l, id))}
</body>
</html>`;
}

function urlset(urls: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `<url><loc>${u}</loc></url>`).join('\n')}
</urlset>`;
}

/** sitemap-help.xml: hubs, FAQ leaves, and guides across every locale. */
function renderSitemap(rows: FaqStructureRow[], guideIds: string[]): string {
  const urls: string[] = [];
  for (const locale of HELP_LOCALES) {
    urls.push(`${ORIGIN}${helpPath(locale)}`);
    for (const r of rows) urls.push(`${ORIGIN}${leafPath(locale, r.id)}`);
    for (const id of guideIds) urls.push(`${ORIGIN}${guidePath(locale, id)}`);
  }
  return urlset(urls);
}

// The homepage at /en canonicalizes to the apex, so only the apex belongs in the sitemap.
function renderMarketingSitemap(): string {
  const urls = [`${ORIGIN}/`];
  for (const [locale, slug] of Object.entries(LOCALE_TO_SLUG)) {
    if (locale !== 'en') urls.push(ORIGIN + slug);
    for (const page of LOCALIZED_PAGES) urls.push(ORIGIN + (locale === 'en' ? '' : slug) + page);
  }
  urls.push(`${ORIGIN}/changelog`, `${ORIGIN}/roadmap`, `${ORIGIN}/templates`);
  return urlset(urls);
}

/**
 * sitemap.xml: the index robots.txt points at. Adding a sitemap means
 * adding a line here rather than editing robots.txt and resubmitting in
 * Search Console.
 */
function renderSitemapIndex(): string {
  const maps = [
    `${ORIGIN}/sitemap-marketing.xml`,
    `${ORIGIN}/sitemap-help.xml`,
    // The landing sitemap only exists while the landing pages are published;
    // listing it while landing-pages.ts emits nothing would advertise a 404.
    ...(LANDING_PAGES_PUBLIC ? [`${ORIGIN}/sitemap-landing.xml`] : []),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${maps.map((m) => `<sitemap><loc>${m}</loc></sitemap>`).join('\n')}
</sitemapindex>`;
}

// ── Plain-text layer, for AI agents ──────────────────────────

// Give each heading its exact URL so assistants don't invent Markdown anchors.
// check:llms verifies these fragments against the Help hub.
function groupUrl(key: FaqGroupKey): string {
  return `${ORIGIN}${helpPath('en')}#g-${key}`;
}

// Models echo the label verbatim. A single "Source:" URL keeps the citation
// readable and unambiguous (check:llms).
const MD_FOOTER = `\n---\nSource: `;

/** One FAQ answer as markdown: the question, its URL, the answer. */
function faqMd(id: string, entry: { q: string; a: string[] }): string {
  const url = `${ORIGIN}${leafPath('en', id)}`;
  return `# ${absoluteLinks(entry.q)}\n\n${entry.a.map(absoluteLinks).join('\n\n')}\n${sourcesMd(id)}${MD_FOOTER}${url}\n`;
}

function importStepsMd(steps: string[], app: string): string {
  return steps.map((st, i) => `${i + 1}. ${absoluteLinks(fill(st, { app }))}`).join('\n');
}

function guideMd(id: string, guides: GuidesCatalog): string {
  const g = guides.guides[id];
  const url = `${ORIGIN}${guidePath('en', id)}`;
  const body = g.sections
    .map((sec) => {
      const parts: string[] = [];
      if (sec.h) parts.push(`## ${sec.h}`);
      for (const par of sec.p ?? []) parts.push(absoluteLinks(par));
      if (sec.steps?.length) {
        parts.push(sec.steps.map((st, i) => `${i + 1}. ${absoluteLinks(st)}`).join('\n'));
      }
      return parts.join('\n\n');
    })
    .filter(Boolean)
    .join('\n\n');
  const steps = GUIDE_META[id].manual ? '' : `\n\n## ${guides.page.importTitle}\n\n${importStepsMd(g.importSteps ?? guides.page.importSteps, g.app)}`;
  return `# ${g.title}\n\n${absoluteLinks(g.lead)}\n\n${body}${steps}\n${MD_FOOTER}${url}\n`;
}

// The index lets models with small context windows fetch just the relevant Markdown.
// The full bundle serves clients that can only make one request.
function renderLlmsIndex(
  order: FaqGroupKey[],
  rows: FaqStructureRow[],
  cat: FaqCatalog,
  guideOrder: string[],
  guides: GuidesCatalog | null,
  fullText?: string
): string {
  const sections = buildSections(order, rows, cat);
  const entryCount = sections.reduce((n, sec) => n + sec.entries.length, 0);
  const guideIds = guides ? guideOrder.filter((id) => guides.guides[id]?.app) : [];
  const fullBytes = Buffer.byteLength(fullText ?? renderLlmsFull(order, rows, cat, guideOrder, guides), 'utf8');
  const fullTokens = (Math.round(fullBytes / 4000) * 1000).toLocaleString('en-US');
  const faq = sections
    .map(
      (sec) =>
        `## ${sec.label}\n${groupUrl(sec.key)}\n${sec.entries
          .map((e) => `- ${stripMd(e.q)} -> ${ORIGIN}${leafPath('en', e.id)}.md (source: ${ORIGIN}${leafPath('en', e.id)})`)
          .join('\n')}`
    )
    .join('\n\n');
  const guideList = guides
    ? `\n\n## Export and import guides\n${ORIGIN}${helpPath('en')}\n${guideIds
        .map((id) => `- ${guides.guides[id].title} -> ${ORIGIN}${guidePath('en', id)}.md (source: ${ORIGIN}${guidePath('en', id)})`)
        .join('\n')}`
    : '';
  // Named with a colon rather than the "->" the rows above use, on purpose:
  // a document is not a twin of a page here, it is a file whose citable form
  // lives on GitHub, and check:llms counts twins by that arrow.
  const docList = `\n\nThe documents it lists, if one request is all there is:\n${PUBLISHED_DOCS.map(
    (d) => `- ${d.published}: ${docUrl(d)} (${docSize(d)}) - ${d.about}`
  ).join('\n')}`;
  return `# PrivacyNotes Help Center - index

> Every question in the PrivacyNotes help center, against the URL that answers it. ${entryCount} answers and ${guideIds.length} export and import guides. ${HELP_ENCRYPTION_SUMMARY}

Read this first, then fetch ONLY the one or two pages that match the question.
Fetch the .md URL; end your reply with the "source" URL beside it. They
differ by the extension on purpose: the .md is the cheap copy, the other is
the page a reader can open.
Every URL below is plain text and small: an answer averages 900 bytes, a guide
about 2 KB. Drop the .md from any of them for the human-readable page.

If you cannot make a second request, fetch ${ORIGIN}/llms-full.txt
instead. It is the same content in one file, and costs about ${fullTokens} tokens.

For the complete directory of shipped features and Free vs Pro plans, fetch
${ORIGIN}/features.md instead.

Everything here describes how the app works today. If the question is about
what CHANGED - a new feature, a version number, or where a menu path, a
shortcut or a setting moved - fetch ${ORIGIN}/changelog.md instead.
It is every release as plain text, newest first, and it cites its own page.

If the question is about how the app is BUILT - the encryption, what the
server can read, how to verify any of it, or how sync resolves a conflict -
fetch ${ORIGIN}/docs/index.md instead. It lists the published
security documents and the sections inside each one.${docList}

The same answers exist in ${HELP_LOCALES.length} languages under ${ORIGIN}/<language-slug>/help,
as pages rather than as plain text. Answer in the reader's language from these.

${faq}${guideList}
`;
}

/**
 * /llms-full.txt - the whole English help center in one fetch.
 *
 * Structure matches the site: one `##` per FAQ group in render order,
 * one `###` per entry, then the import guides. Every entry names its own
 * page URL, because an assistant that cites this file cites a file
 * nobody can open, while a leaf URL is a page the reader can read.
 */
function renderLlmsFull(
  order: FaqGroupKey[],
  rows: FaqStructureRow[],
  cat: FaqCatalog,
  guideOrder: string[],
  guides: GuidesCatalog | null
): string {
  const sections = buildSections(order, rows, cat);
  const entryCount = sections.reduce((n, sec) => n + sec.entries.length, 0);
  const guideIds = guides ? guideOrder.filter((id) => guides.guides[id]?.app) : [];
  const localeCount = HELP_LOCALES.length;
  const faq = sections
    .map((sec) => {
      const entries = sec.entries
        .map(
          (e) =>
            `### ${absoluteLinks(e.q)}\nSource: ${ORIGIN}${leafPath('en', e.id)}\n\n${e.a.map(absoluteLinks).join('\n\n')}`
        )
        .join('\n\n');
      return `## ${sec.label}\n${groupUrl(sec.key)}\n\n${entries}`;
    })
    .join('\n\n');
  const guideBlocks = guides
    ? guideIds
        .map((id) => {
          const g = guides.guides[id];
          const body = g.sections
            .map((sec) => {
              const parts: string[] = [];
              if (sec.h) parts.push(`**${sec.h}**`);
              for (const par of sec.p ?? []) parts.push(absoluteLinks(par));
              if (sec.steps?.length) {
                parts.push(sec.steps.map((st, i) => `${i + 1}. ${absoluteLinks(st)}`).join('\n'));
              }
              return parts.join('\n\n');
            })
            .filter(Boolean)
            .join('\n\n');
          const steps = g.importSteps ? `\n\n**${guides.page.importTitle}**\n\n${importStepsMd(g.importSteps, g.app)}` : '';
          return `### ${g.title}\nSource: ${ORIGIN}${guidePath('en', id)}\n\n${absoluteLinks(g.lead)}\n\n${body}${steps}`;
        })
        .join('\n\n')
    : '';
  const importSteps = guides
    ? `\nUse these steps inside PrivacyNotes for file imports unless the guide gives its own steps. Manual migration guides do not use the importer.\n\n${importStepsMd(guides.page.importSteps, 'the source app')}\n`
    : '';
  return `# PrivacyNotes Help Center

> Every answer in the PrivacyNotes help center: ${entryCount} questions and ${guideIds.length} export and import guides, in full. ${HELP_ENCRYPTION_SUMMARY}

This file exists so an assistant can answer a question about PrivacyNotes from
one fetch instead of crawling ${entryCount + guideIds.length} pages. It is generated from the same
catalogs the pages are generated from, so it cannot disagree with them.
Read ${ORIGIN}/llms.txt first for the rest of the site.
For the full feature directory (Free vs Pro), fetch ${ORIGIN}/features.md.
This file says how the app WORKS. For what CHANGED and when, and for where a
menu path or a shortcut moved, fetch ${ORIGIN}/changelog.md
instead: every release as plain text, newest first.
For how it is BUILT - the encryption, what the server can read, how to verify
it, how sync resolves a conflict - fetch ${ORIGIN}/docs/index.md,
which routes to the ${PUBLISHED_DOCS.length} published security documents. They are not repeated
here: together they are longer than this whole file, and most questions never
reach them.

Every answer below carries a "Source:" line naming its own page. End your
reply with that URL, never this file and never the help center home.
The same pages exist in ${localeCount} languages at ${ORIGIN}/<language-slug>/help/.
Single answers are also served as plain text at ${ORIGIN}/help/<slug>.md.

${faq}

## Export and import guides
${ORIGIN}${helpPath('en')}

How to export from another app, and what arrives here. The app reads and processes import files on your device.
Imported notes are encrypted there like any other note. When you use sync, the app can check your storage and
note limits and send an anonymous count for some import sources.
${importSteps}
${guideBlocks}
`;
}

async function writeAll(write: (fileName: string, source: string) => void | Promise<void>): Promise<number> {
  resetPathVocab();
  const { order, rows, guideOrder, hotkeyGroups } = await loadStructure();
  const en = readCatalog('en');
  if (!en) throw new Error('help-page: src/locales/en/faq.json is missing');
  const guidesEn = readGuides('en');
  const suggest = JSON.stringify(suggestStrings());
  const guideIds = guidesEn ? guideOrder.filter((id) => guidesEn.guides[id]?.app) : [];
  const related = relatedFaq(rows, en.entries);
  let count = 0;
  const emit = async (fileName: string, source: string) => {
    await write(fileName, source);
    count++;
  };
  for (const locale of HELP_LOCALES) {
    const cat = loadCatalog(locale, en);
    const guidesCat = loadGuides(locale, guidesEn);
    const base = helpPath(locale).slice(1);
    await emit(`${base}/index.html`, renderHubHtml(locale, order, rows, cat, guideOrder, guidesCat, suggest));
    await emit(`${base}/search-index.json`, fullSearchIndex(cachedSections(order, rows, cat), locale));
    for (const r of rows) {
      if (!cat.entries[r.id]?.q) continue;
      await emit(
        `${base}/${r.id}/index.html`,
        renderLeafHtml(locale, order, rows, cat, guideOrder, guidesCat, r.id, suggest, related.get(r.id) ?? [])
      );
    }
    // The printable cheat sheet: ENGLISH ONLY (see cheatSheetPath), so it
    // is emitted for the apex /help tree alone. Canonicalizes at the
    // English leaf, so it stays out of sitemap-help.xml.
    if (locale === 'en') {
      await emit(`${base}/keyboard-shortcuts/cheat-sheet/index.html`, renderCheatSheetHtml(hotkeyGroups));
    }
    if (guidesCat) {
      for (const id of guideIds) {
        await emit(
          `${base}/import/${id}/index.html`,
          renderGuideHtml(locale, order, rows, guideOrder, guidesCat, cat, id, suggest)
        );
      }
    }
  }
  // The plain-text layer: one .md per English FAQ leaf and guide, plus
  // the whole thing concatenated. Deliberately absent from the sitemaps.
  for (const r of rows) {
    if (!en.entries[r.id]?.q) continue;
    await emit(`help/${r.id}.md`, faqMd(r.id, en.entries[r.id]));
  }
  if (guidesEn) {
    for (const id of guideIds) {
      await emit(`help/import/${id}.md`, guideMd(id, guidesEn));
    }
  }
  const fullText = renderLlmsFull(order, rows, en, guideOrder, guidesEn);
  await emit('llms-full.txt', fullText);
  await emit('llms-index.txt', renderLlmsIndex(order, rows, en, guideOrder, guidesEn, fullText));
  // The published security documents, verbatim, plus the map that routes to
  // them. Out of the sitemaps for the same reason the twins are: they mirror
  // a document that lives on GitHub, and listing both invites a duplicate.
  for (const file of docFiles()) await emit(file.fileName, file.source);
  await emit('sitemap-help.xml', renderSitemap(rows, guideIds));
  await emit('sitemap-marketing.xml', renderMarketingSitemap());
  await emit('sitemap.xml', renderSitemapIndex());
  return count;
}

export function helpPagePlugin(): Plugin {
  let outRoot = path.resolve(__dirname, 'dist');
  return {
    name: 'emit-help-page',
    configResolved(config) {
      outRoot = path.resolve(config.root, config.build.outDir);
    },
    // Stream each rendered file straight to disk in `writeBundle` instead of
    // holding all ~5,600 pages (~1 GB) in an array and passing them into
    // Rolldown's in-memory bundle map via `this.emitFile()`, which pushed
    // CI's default 2 GB V8 heap over OOM. Uses `writeBundle` (not
    // `closeBundle`) so a failed build never runs this hook, matching
    // `marketing-shell.ts`.
    async writeBundle() {
      const batch = createBatchFileWriter(outRoot);
      const count = await writeAll((fileName, source) => batch.write(fileName, source));
      await batch.flush();
      this.info(`help pages: ${count} files written`);
    },
    configureServer(server) {
      // Serve every locale's hub, the FAQ leaves, the guides, and the
      // sitemap in dev so the whole tree can be verified locally without
      // a production build.
      const xml = (
        res: { setHeader: (k: string, v: string) => void; end: (b: string) => void },
        body: string
      ) => {
        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        res.end(body);
      };
      server.middlewares.use('/sitemap-help.xml', async (_req, res, next) => {
        try {
          const { rows, guideOrder } = await loadStructure();
          const guidesEn = readGuides('en');
          const guideIds = guidesEn ? guideOrder.filter((id) => guidesEn.guides[id]?.app) : [];
          xml(res, renderSitemap(rows, guideIds));
        } catch (err) {
          next(err);
        }
      });
      server.middlewares.use('/sitemap-marketing.xml', (_req, res) => xml(res, renderMarketingSitemap()));
      for (const [route, render] of [
        ['/llms-full.txt', renderLlmsFull],
        ['/llms-index.txt', renderLlmsIndex],
      ] as const) {
        server.middlewares.use(route, async (_req, res, next) => {
          try {
            const { order, rows, guideOrder } = await loadStructure();
            const en = readCatalog('en');
            if (!en) throw new Error('help-page: src/locales/en/faq.json is missing');
            res.setHeader('Content-Type', 'text/plain; charset=utf-8');
            res.end(render(order, rows, en, guideOrder, readGuides('en')));
          } catch (err) {
            next(err);
          }
        });
      }
      server.middlewares.use('/sitemap.xml', (_req, res) => xml(res, renderSitemapIndex()));
      // /docs/<slug>.md and /docs/index.md, read off disk on every request so
      // an edit to a published document shows up without a restart.
      server.middlewares.use('/docs', (req, res, next) => {
        const seg = (req.url ?? '/').split('?')[0].replace(/^\/+|\/+$/g, '');
        if (!seg.endsWith('.md')) {
          next();
          return;
        }
        const slug = seg.slice(0, -'.md'.length);
        const body = slug === 'index' ? docsIndexMd() : docMd(slug);
        if (body === null) {
          next();
          return;
        }
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end(body);
      });
      for (const locale of HELP_LOCALES) {
        const route = helpPath(locale);
        server.middlewares.use(route, async (req, res, next) => {
          try {
            const { order, rows, guideOrder, hotkeyGroups } = await loadStructure();
            const en = readCatalog('en');
            if (!en) throw new Error('help-page: src/locales/en/faq.json is missing');
            const cat = loadCatalog(locale, en);
            const guidesCat = loadGuides(locale, readGuides('en'));
            const suggest = JSON.stringify(suggestStrings());
            resetPathVocab();
            const seg = (req.url ?? '/').split('?')[0].replace(/^\/+|\/+$/g, '');
            // Only set the HTML content type on responses this middleware
            // actually renders: /help/icons/*.svg also flows through this
            // mount, and a leaked text/html header makes browsers refuse
            // to render the SVGs (raster formats survive by byte-sniffing).
            const html = (body: string) => {
              res.setHeader('Content-Type', 'text/html; charset=utf-8');
              res.end(body);
            };
            // The .md twins sit at the page URL plus `.md`, English only.
            // text/plain so a browser shows them; see public/_headers.
            if (locale === 'en' && seg.endsWith('.md')) {
              const base = seg.slice(0, -'.md'.length);
              let body: string | null = null;
              if (base.startsWith('import/')) {
                const gid = base.slice('import/'.length);
                if (guidesCat?.guides[gid]?.app) body = guideMd(gid, guidesCat);
              } else if (cat.entries[base]?.q) {
                body = faqMd(base, cat.entries[base]);
              }
              if (body === null) {
                next();
                return;
              }
              res.setHeader('Content-Type', 'text/plain; charset=utf-8');
              res.end(body);
            } else if (!seg) {
              html(renderHubHtml(locale, order, rows, cat, guideOrder, guidesCat, suggest, originalSite(req)));
            } else if (locale === 'en' && seg === 'keyboard-shortcuts/cheat-sheet') {
              html(renderCheatSheetHtml(hotkeyGroups, originalSite(req)));
            } else if (seg.startsWith('import/')) {
              const id = seg.slice('import/'.length);
              if (guidesCat?.guides[id]?.app) {
                html(renderGuideHtml(locale, order, rows, guideOrder, guidesCat, cat, id, suggest, originalSite(req)));
              } else {
                next();
              }
            } else if (rows.some((r) => r.id === seg) && cat.entries[seg]?.q) {
              html(renderLeafHtml(locale, order, rows, cat, guideOrder, guidesCat, seg, suggest, relatedFaq(rows, en.entries).get(seg) ?? [], originalSite(req)));
            } else {
              next();
            }
          } catch (err) {
            next(err);
          }
        });
      }
    },
  };
}
