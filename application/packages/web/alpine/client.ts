import { pricing } from './offer.ts';
import { captureSource, withSource } from '../src/campaignSource.ts';
import { APP_ORIGIN, BETA_DEMO_URL, isBetaHost } from '../src/hosts.ts';
import { DEMO_HREF } from '../src/footerData.ts';
import { ANNOUNCEMENTS, dismissOnSite, siteDismissedIds } from '../src/announcements.ts';
import { RTL_LOCALES } from '../src/localeRoutes.ts';
import { fetchPlatformVersions } from '../src/updates/platformVersions.ts';

type LangSuggestStrings = { action: string; dismiss: string };
const LANG_SUGGEST_MODULES = import.meta.glob<LangSuggestStrings>('../src/locales/*/settings.json', {
  eager: true,
  import: 'langSuggest',
});
const LANG_SUGGEST: Record<string, LangSuggestStrings> = {};
for (const [file, value] of Object.entries(LANG_SUGGEST_MODULES)) {
  const locale = /\/locales\/([^/]+)\/settings\.json$/.exec(file)?.[1];
  if (locale && value) LANG_SUGGEST[locale] = value;
}

const LANG_KEY = 'privacynotes.language';
const EXPLICIT_KEY = 'privacynotes.langExplicit';
const SUGGEST_DISMISS_KEY = 'privacynotes.langSuggestDismissed';

function matchSupportedLocale(raw: string | undefined, codes: readonly string[]): string | null {
  const lower = (raw ?? '').trim().toLowerCase();
  if (!lower) return null;
  const exact = codes.find(code => code.toLowerCase() === lower);
  if (exact) return exact;
  if (lower.startsWith('zh-hant') || lower === 'zh-tw' || lower === 'zh-hk' || lower === 'zh-mo') {
    return codes.includes('zh-TW') ? 'zh-TW' : null;
  }
  if (lower === 'zh' || lower.startsWith('zh-')) return codes.includes('zh-CN') ? 'zh-CN' : null;
  if (lower === 'pt' || lower.startsWith('pt-')) return codes.includes('pt-PT') ? 'pt-PT' : null;
  if (lower === 'kk' || lower.startsWith('kk-')) return codes.includes('ru') ? 'ru' : null;
  const two = lower.slice(0, 2);
  return codes.find(code => !code.includes('-') && code === two) ?? null;
}

function browserPreferredLocale(codes: readonly string[]): string {
  const list = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const tag of list) {
    const hit = matchSupportedLocale(tag, codes);
    if (hit) return hit;
  }
  return 'en';
}

function safeTargetPath(raw: string, localized: boolean): string | null {
  if (!raw.startsWith('/') || raw.startsWith('//')) return null;
  const path = '/' + raw.slice(1).split('/').map(encodeURIComponent).join('/');
  const suffix = localized ? location.search + location.hash : document.body.classList.contains('home') ? location.hash : '';
  return path + suffix;
}

function mountLanguageSuggest() {
  const pageLocale = document.body.dataset.locale;
  const header = document.querySelector<HTMLElement>('.site-header');
  const select = document.querySelector<HTMLSelectElement>('.choose-language select');
  if (!pageLocale || !header || !select) return;
  const localized = Boolean(select.closest('[data-page-language]'));
  const isHome = document.body.classList.contains('home');
  if (!localized && !isHome) return;

  const isSuppressed = () => {
    try {
      return localStorage.getItem(EXPLICIT_KEY) === '1' || localStorage.getItem(SUGGEST_DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  };
  if (isSuppressed()) return;

  const options = Array.from(select.options);
  const codes = options.map(opt => opt.lang).filter(Boolean);
  const suggested = browserPreferredLocale(codes);
  if (!suggested || suggested === pageLocale) return;

  const option = options.find(opt => opt.lang === suggested);
  const strings = LANG_SUGGEST[suggested];
  if (!option || !strings) return;
  const href = safeTargetPath(option.value, localized);
  if (!href) return;

  const bar = document.createElement('aside');
  bar.className = 'lang-suggest';
  bar.lang = suggested;
  bar.dir = (RTL_LOCALES as readonly string[]).includes(suggested) ? 'rtl' : 'ltr';

  const wrap = document.createElement('div');
  wrap.className = 'wrap';
  const pill = document.createElement('div');
  pill.className = 'lang-suggest-pill';

  const link = document.createElement('a');
  link.className = 'lang-suggest-link';
  link.href = href;
  link.innerHTML =
    '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18"/></svg>';
  const text = document.createElement('span');
  text.textContent = strings.action.replace('{{lang}}', option.textContent.trim());
  link.append(text);
  link.insertAdjacentHTML(
    'beforeend',
    '<svg class="icon lang-suggest-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  );
  link.addEventListener('click', () => {
    try {
      localStorage.setItem(LANG_KEY, suggested);
      localStorage.setItem(EXPLICIT_KEY, '1');
    } catch { /* Navigation still works when storage is unavailable. */ }
  });

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'lang-suggest-close';
  close.setAttribute('aria-label', strings.dismiss);
  close.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>';
  const remove = () => {
    bar.remove();
    document.documentElement.classList.remove('has-lang-suggest');
  };
  close.addEventListener('click', () => {
    try { localStorage.setItem(SUGGEST_DISMISS_KEY, '1'); } catch { /* Still hide for this view. */ }
    remove();
  });

  pill.append(link, close);
  wrap.append(pill);
  bar.append(wrap);
  header.append(bar);
  document.documentElement.classList.add('has-lang-suggest');

  window.addEventListener('pageshow', () => {
    if (isSuppressed()) remove();
  });
}

if (isBetaHost()) {
  const params = new URLSearchParams(location.search);
  if (params.get('demo') === '1') {
    params.delete('demo');
    const qs = params.toString();
    const safeHash = location.hash === '#ui-catalog' ? '#ui-catalog' : '';
    location.replace(`/demo${qs ? `?${qs}` : ''}${safeHash}`);
  }
}

const banner = document.querySelector<HTMLElement>('[data-announcement]');
const announcement = ANNOUNCEMENTS.find(a => a.id === banner?.dataset.announcement && a.surface !== 'app');
if (banner && announcement) {
  const refresh = () => { banner.hidden = siteDismissedIds().includes(announcement.id); };
  refresh();
  window.addEventListener('pageshow', refresh);
  banner.querySelector('button')!.addEventListener('click', () => {
    dismissOnSite(announcement.id);
    banner.hidden = true;
  });
}

mountLanguageSuggest();

const calc = document.querySelector<HTMLElement>('[data-calc]');
if (calc) pricing(calc);
captureSource();
for (const link of document.links) {
  if (link.origin === APP_ORIGIN && link.pathname === '/' && !link.search && !link.hash) {
    link.href = isBetaHost() ? '/app' : withSource(APP_ORIGIN);
  }
  if (isBetaHost() && link.origin === DEMO_HREF) link.href = BETA_DEMO_URL;
}

for (const select of document.querySelectorAll<HTMLSelectElement>('.choose-language select')) {
  select.addEventListener('change', () => {
    try {
      localStorage.setItem(LANG_KEY, select.selectedOptions[0]!.lang);
      localStorage.setItem(EXPLICIT_KEY, '1');
    } catch { /* Navigation still works when storage is unavailable. */ }
    const dest = safeTargetPath(select.value, Boolean(select.closest('[data-page-language]')));
    if (dest) location.assign(dest);
  });
  window.addEventListener('pageshow', () => { select.value = select.querySelector('option[selected]')!.getAttribute('value')!; });
}

if (/Mac|iPhone|iPad/.test(navigator.platform)) {
  for (const key of document.querySelectorAll<HTMLElement>('#extension [data-mac-shortcut]')) {
    key.textContent = key.dataset.macShortcut!;
  }
}

function revealSection() {
  const { hash, pathname, search } = location;
  if (!hash || pathname.endsWith('/features')) return;
  const section = document.getElementById(hash.slice(1));
  if (pathname.endsWith('/help')) {
    const link = section instanceof HTMLDetailsElement && section.querySelector<HTMLAnchorElement>(':scope > .prose > a.more');
    if (link) return location.replace(link.href);
    if (hash.startsWith('#g-') && section) return location.replace('#' + hash.slice(3));
  }
  if (document.body.classList.contains('home')) {
    const help = document.querySelector<HTMLAnchorElement>('.nav a[href$="/help"]')!.pathname;
    const prefix = help.slice(0, -'/help'.length);
    const legacy = new Map<string, string>([
      ['#downloads', prefix + '/downloads'], ['#download', prefix + '/downloads'], ['#extension', prefix + '/downloads#extension'],
      ['#price', pathname + '#pricing'], ['#command-line', prefix + '/cli'], ['#help', help], ['#guides', help + '#guides'], ['#ask', help + '#ask'],
    ]);
    const featureHashes = new Set(['ninja', 'markdown', 'wellness', 'cli', 'kanban', 'calendar', 'note-links', 'save-page-as-note', 'canvas', 'vault-totp', 'scan-documents', 'burn-notes']);
    const dest = featureHashes.has(hash.slice(1)) ? `${prefix}/features${hash}` : legacy.get(hash);
    if (dest) {
      const target = new URL(dest, location.href);
      target.search = search;
      return location.replace(target);
    }
  }
  if (section instanceof HTMLDetailsElement) {
    section.open = true;
    section.scrollIntoView({ behavior: 'instant' });
  }
}
revealSection();
addEventListener('hashchange', revealSection);

const recommended = document.querySelector<HTMLAnchorElement>('[data-recommend]');
if (recommended?.getAttribute('href')?.startsWith('https://')) {
  recommended.target = '_blank';
  recommended.rel = 'noopener noreferrer';
}

const versionSlots = Array.from(document.querySelectorAll<HTMLElement>('[data-version-platform]'));
if (versionSlots.length) {
  const byPlatform = new Map<string, HTMLElement[]>();
  for (const el of versionSlots) {
    const platform = el.dataset.versionPlatform ?? '';
    if (!platform) continue;
    const list = byPlatform.get(platform);
    if (list) list.push(el);
    else byPlatform.set(platform, [el]);
  }
  fetchPlatformVersions(byPlatform.keys(), (platform, version) => {
    for (const el of byPlatform.get(platform) ?? []) el.textContent = `v${version}`;
  });
}
