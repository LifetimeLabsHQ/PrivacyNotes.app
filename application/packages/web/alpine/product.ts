import { APP_ORIGIN, RELEASES_ORIGIN } from '../src/hosts.ts';
import { LOCALE_TO_SLUG, helpPath } from '../src/localeRoutes.ts';
import { ORIGIN } from '../src/marketingMeta.ts';
import { VERSION } from '../src/version.ts';
import {
  ANDROID_APK_URL, HOMEBREW_CMD, LINUX_BUILDS, MAC_DMG_URL,
  WINDOWS_SETUP_URL, WINGET_CMD,
} from '../src/downloadLinks.ts';
import { advertisedShortcut } from '../src/extensionShortcutDefaults.ts';
import { installLinks } from '../src/extensionStores.ts';
import {
  COMPARE_YEARS, EARLY_PRICE, EARLY_PRICE_ENDS_AT, FREE_BASE_STORAGE_BYTES, PRO_BASE_STORAGE_GB,
  FUTURE_PRO_PRICE, PRO_PRICE, STACK_CHECKED, STACK_GROUP_LABELS, STACK_GROUPS, STORAGE_ADDON_PRICE, earlyPriceDaysLeft,
} from '../src/pricing.ts';
import { escapeHtml as esc } from '../src/escapeHtml.ts';
import { RECEIPT_CSS } from '../src/landing/fxCss.ts';
import { commitsCommand, quotedArg } from './examples.ts';
import { defenseShowcase, highlights } from './features.ts';
import { totals, usd } from './receipt.ts';
import { alpineDirectory } from '../help-page.ts';
import { alpinePage, arrow, breadcrumbJsonLd, jsonLdTag, metadata, siteCopy, sitePath, template } from './shell.ts';

function productPreview(downloads: boolean, copy: ReturnType<typeof siteCopy>) {
  const spaces = helpPath(copy.language) + '/shared-spaces';
  const headline = esc(copy.t(downloads ? 'alpineProduct.downloadsHeadline' : 'alpine.headline')).replace('&lt;em&gt;', '<br><em>').replace('&lt;/em&gt;', '</em>');
  const intro = esc(copy.t('alpine.intro'))
    .replace('&lt;spaces&gt;', `<a href="${spaces}">`).replace('&lt;/spaces&gt;', '</a>');
  return {
    platforms: template('platforms'),
    hero: template('hero', {
      headline,
      intro: downloads ? esc(copy.t('alpineProduct.downloadsIntro')) : intro,
      primary: downloads
        ? `<a class="btn btn-primary" href="#d-desk" data-recommend data-linux="${esc(copy.t('alpineProduct.chooseLinux'))}"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"></path></svg><span>${esc(copy.t('alpineProduct.chooseDevice'))}</span></a>`
        : `<a class="btn btn-primary" href="${APP_ORIGIN}/" target="_blank" rel="noopener noreferrer">${esc(copy.t('alpine.start'))}<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"></path></svg></a>`,
    }, copy),
  };
}

// Only ship the plural forms needed by the two live counters.
function forms(labels: Record<string, string>, key: string) {
  return Object.entries(labels).filter(([name]) => name.startsWith(key + '_'))
    .map(([name, text]) => `data-${name.slice(key.length + 1)}="${esc(text)}"`).join(' ');
}

function calculator(price: number, copy: ReturnType<typeof siteCopy>) {
  const locale = copy.language;
  const { comparison: labels } = copy.getResourceBundle(locale, 'landing');
  const groups = STACK_GROUPS.map(({ key, apps }) => {
    const category = copy.t(STACK_GROUP_LABELS[key] ?? `comparison.group.${key}`);
    const choices = apps.map(app => `<label class="chip">
      <input type="checkbox" disabled name="${esc(key)}" value="${app.perYear}"${app.on ? ' checked' : ''}>
      <span>${esc(app.name)} <i>${usd(app.perYear, locale, !Number.isInteger(app.perYear))}</i></span></label>`);
    return `<fieldset><legend>${esc(category)}</legend><div class="opts">${choices.join('')}</div></fieldset>`;
  });
  const apps = STACK_GROUPS.flatMap(group => group.apps);
  const selected = apps.filter(app => app.on);
  const annual = selected.reduce((sum, app) => sum + app.perYear, 0);
  const amounts = totals(annual, price, locale);
  const years = { years: COMPARE_YEARS.toLocaleString(locale) };
  const checked = new Date(STACK_CHECKED).toLocaleDateString(locale, { dateStyle: 'long', timeZone: 'UTC' });
  const bills = apps.map(a => `<li class="pn-receipt-line"${a.on ? '' : ' hidden'}><span>${esc(a.name)}</span><span>${usd(a.perYear, locale, true)}</span></li>`);
  return {
    groups: groups.join('\n'), price, bills: bills.join(''), ...amounts,
    yearsLabel: esc(copy.t('alpine.yearsLabel', years)),
    less: esc(copy.t('alpine.less', years)), more: esc(copy.t('alpine.more', years)),
    difference: esc(copy.t('alpine.' + amounts.difference, years)),
    receipt: esc(labels.receipt), countForms: forms(labels, 'receiptCount'),
    count: esc(copy.t('comparison.receiptCount', { count: selected.length, replace: { count: selected.length.toLocaleString(locale) } })),
    stamp: esc(labels.receiptStamp), perYear: esc(labels.perYear),
    assumptions: esc(copy.t('alpine.assumptions', { date: checked })),
  };
}

export function currentPrice(discount: boolean) {
  return discount && earlyPriceDaysLeft() !== null ? EARLY_PRICE : PRO_PRICE;
}

export function homePage(head: string, price: number, locale: string) {
  const copy = siteCopy(locale);
  const { upgrade } = copy.getResourceBundle(locale, 'billing');
  const end = new Date(EARLY_PRICE_ENDS_AT - 1);
  const early = price !== PRO_PRICE;
  const days = '<span data-days-left></span>';
  const change = new Date(EARLY_PRICE_ENDS_AT).toLocaleDateString(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const priceMessage = `<b>Pro <span>${esc(copy.t('alpine.forLife'))} · </span>${usd(price, locale)}<span class="once"> ${esc(copy.t('alpine.once'))}</span></b>
       <span class="price-change">${esc(copy.t('alpine.newPrice', { price: usd(PRO_PRICE, locale), date: change }))}</span>`;
  return alpinePage(LOCALE_TO_SLUG[locale]!, 'home', head, template('home', {
    ...productPreview(false, copy),
    version: esc(VERSION),
    features: highlights(copy), defenses: defenseShowcase(copy), directory: alpineDirectory(locale),
    sampleTime: new Date('2000-01-01T09:41:00Z').toLocaleTimeString(locale, {
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC', timeZoneName: 'short',
    }),
    freePrice: usd(0, locale),
    freeStorage: esc(copy.t('alpine.freeStorage', { mb: (FREE_BASE_STORAGE_BYTES / 1e6).toLocaleString(locale) })),
    proStorage: esc(copy.t('alpine.proStorage', { gb: PRO_BASE_STORAGE_GB.toLocaleString(locale) })),
    extraStorage: esc(copy.t('alpine.extraStorage', { price: STORAGE_ADDON_PRICE.toLocaleString(locale) })),
    randomness: esc(copy.t('alpine.randomness')).replace('&lt;code&gt;', '<code>').replace('&lt;/code&gt;', '</code>'),
    closing: esc(copy.t('alpine.closing')).replace('&lt;em&gt;', '<em>').replace('&lt;/em&gt;', '</em>'),
    ...calculator(price, copy),
    offer: `<span data-pro-price>${usd(price, locale)}</span>`,
    offerChip: early ? `<span class="price-chip" data-early>${esc(upgrade.earlyPriceLimited)}${days}</span>` : '',
    offerNote: esc(early
      ? copy.t('alpine.through', { date: end.toLocaleDateString(locale, { dateStyle: 'long', timeZone: 'UTC' }), price: usd(PRO_PRICE, locale) })
      : copy.t('billing:upgrade.futurePrice', { price: usd(FUTURE_PRO_PRICE, locale) })),
    banner: early ? `<aside class="price-notice" aria-label="${esc(copy.t('alpineProduct.proPricing'))}" data-early hidden
      ${forms(upgrade, 'earlyPriceDaysLeft')}>
      <a href="#pricing">${priceMessage}${days}<span class="price-link">${esc(copy.t('header.pricing'))}</span></a>
      <button type="button" aria-label="${esc(copy.t('announcement.dismiss'))}"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg></button>
    </aside>` : '',
  }, copy), RECEIPT_CSS, copy);
}

function shortcutKey(command: Parameters<typeof advertisedShortcut>[0]) {
  const keys = advertisedShortcut(command, 'firefox').suggested_key;
  return keys ? `<kbd dir="ltr" data-mac-shortcut="${esc(keys.mac.replace('MacCtrl', 'Ctrl'))}">${esc(keys.default)}</kbd>` : '';
}

const EXTENSION_VERSION_PLATFORM: Record<string, string> = {
  'Chrome Web Store': 'ChromeExt',
  'Firefox Add-ons': 'FirefoxExt',
  'Edge Add-ons': 'EdgeExt',
};

export function downloadsPage(locale = 'en') {
  const copy = siteCopy(locale);
  const get = (name: string) => esc(copy.t('downloads.tileAria', { name, interpolation: { escapeValue: false } }));
  const rows = installLinks().map(({ browser, icon, store, url }) => {
    const target = url ? ` href="${esc(url)}" target="_blank" rel="noopener noreferrer"` : ' aria-disabled="true"';
    const extPlatform = EXTENSION_VERSION_PLATFORM[store];
    const ver = extPlatform ? `<span class="dl-ver" data-version-platform="${extPlatform}" dir="ltr"></span>` : '';
    return `<div class="dl" data-platform="${esc(browser)}"><img src="/help/icons/${esc(icon)}.svg" alt="" width="30" height="30">
      <span><span class="dl-name"><b>${esc(browser)}</b>${ver}</span><span class="to">${esc(store)}</span></span>
      <span class="btns"><a class="btn btn-outline btn-small"${target}>${esc(url ? copy.t('shell:quickAdd.addLine', { title: browser }) : copy.t('shell:noteOptionsMenu.comingSoon'))}</a></span></div>`;
  });
  const featured = 6;
  const more = rows.slice(featured);
  const expand = copy.t('alpineProduct.moreBrowsers', { count: more.length, replace: { count: more.length.toLocaleString(locale) } });
  const browsers = `<div class="dl-rows">${rows.slice(0, featured).join('')}</div>` +
    (more.length ? `<details><summary class="textlink"><span class="expand">${esc(expand)}</span><span class="collapse">${esc(copy.t('alpineProduct.fewerBrowsers'))}</span>${arrow}</summary><div class="dl-rows">${more.join('')}</div></details>` : '');
  const files = {
    mac: MAC_DMG_URL, windows: WINDOWS_SETUP_URL,
    x86App: LINUX_BUILDS.x86_64.appimage, x86Deb: LINUX_BUILDS.x86_64.deb,
    armApp: LINUX_BUILDS.aarch64.appimage, armDeb: LINUX_BUILDS.aarch64.deb, apk: ANDROID_APK_URL,
  };
  const x86 = copy.t('alpineProduct.linuxX86');
  const names = { mac: 'macOS', windows: 'Windows', apk: 'Android', x86App: `${x86} (AppImage)`,
    x86Deb: `${x86} (deb)`, armApp: 'Linux, ARM64 (AppImage)', armDeb: 'Linux, ARM64 (deb)' };
  const checksums = Object.entries(files).filter(([, href]) => href.startsWith(RELEASES_ORIGIN + '/'))
    .map(([key, href]) => `<a href="${esc(href)}.sha256" target="_blank" rel="noopener noreferrer">${esc(names[key as keyof typeof names])}</a>`);
  const url = ORIGIN + sitePath(locale, '/downloads');
  const description = copy.t('alpineProduct.downloadsDescription');
  const head = metadata('/downloads', copy.t('downloads.heading'), description, locale) + '\n' +
    breadcrumbJsonLd(copy.t('header.downloads'), '/downloads', locale) + '\n' +
    jsonLdTag({
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      '@id': `${ORIGIN}/#app`,
      name: 'PrivacyNotes',
      description, url, downloadUrl: url, inLanguage: locale,
      softwareVersion: VERSION,
      applicationCategory: 'ProductivityApplication',
      operatingSystem: 'Web, macOS, Windows, Linux, iOS, Android',
      isAccessibleForFree: true,
      publisher: { '@type': 'Organization', '@id': `${ORIGIN}/#organization`, name: 'PrivacyNotes', url: ORIGIN },
    });
  // Marketing download buttons route through /dl/<platform> on the apex Worker
  // so aggregate clicks are counted server-side (zero JS, cookies, or IPs).
  // Checksum links stay direct to releases.privacynotes.app.
  const dl = (platform: string) => `${ORIGIN}/dl/${platform}`;
  return alpinePage('/downloads', 'product', head,
    template('downloads', {
      ...productPreview(true, copy),
      macGet: get('macOS'), windowsGet: get('Windows'), iosGet: get(copy.t('alpineProduct.ios')), androidGet: get('Android'),
      mac: dl('mac'), windows: dl('windows'),
      x86App: dl('linux-x86-appimage'), x86Deb: dl('linux-x86-deb'),
      armApp: dl('linux-arm-appimage'), armDeb: dl('linux-arm-deb'),
      apk: dl('apk'), ios: dl('appstore'), play: dl('play'), zap: dl('zapstore'), obtainium: dl('obtainium'),
      brew: esc(HOMEBREW_CMD), winget: esc(WINGET_CMD), browsers,
      brewCopy: esc(copy.t('shell:vaultItem.copyField', { label: HOMEBREW_CMD })),
      wingetCopy: esc(copy.t('shell:vaultItem.copyField', { label: WINGET_CMD })),
      openKey: shortcutKey('_execute_action'), fillKey: shortcutKey('copy-login'), bookmarkKey: shortcutKey('save-bookmark'),
      checksums: `<details><summary class="textlink">${esc(copy.t('alpineProduct.checksums'))} ${arrow}</summary>${checksums.join('')}</details>`,
    }, copy), '', copy);
}

export function cliPage(locale = 'en') {
  const copy = siteCopy(locale);
  const desc = copy.t('alpineProduct.cliDescription');
  const head = metadata('/cli', copy.t('alpineProduct.cliTitle'), desc, locale) + '\n' +
    breadcrumbJsonLd(copy.t('security:phraseChange.cliConnection'), '/cli', locale) + '\n' +
    jsonLdTag({
      '@context': 'https://schema.org',
      '@type': 'TechArticle',
      headline: copy.t('alpineProduct.cliArticle'),
      description: desc,
      url: ORIGIN + sitePath(locale, '/cli'), inLanguage: locale,
      isPartOf: { '@type': 'WebSite', '@id': `${ORIGIN}/#website`, name: 'PrivacyNotes', url: `${ORIGIN}/` },
      publisher: { '@type': 'Organization', '@id': `${ORIGIN}/#organization`, name: 'PrivacyNotes', url: ORIGIN },
    });
  const noteTitle = copy.t('alpineExamples.cli.commits');
  return alpinePage('/cli', 'product', head, template('cli', {
    headline: esc(copy.t('alpineProduct.cliHeadline')).replace('&lt;em&gt;', '<em>').replace('&lt;/em&gt;', '</em>'),
    noteTitle: esc(noteTitle), command: esc(commitsCommand(noteTitle)),
    searchCommand: esc('privacynotes search ' + quotedArg(copy.t('notes:canvas.tools.checklist'))),
    firstNote: esc(copy.t('alpineProduct.firstNote', { title: noteTitle, interpolation: { escapeValue: false } })),
    login: esc(copy.t('alpineProduct.login')).replace('{{command}}', '<code dir="ltr">privacynotes login</code>'),
    mcp: esc(copy.t('alpineProduct.mcp')).replace('{{mcp}}', '<a href="/help/mcp">MCP</a>'),
  }, copy), '', copy);
}
