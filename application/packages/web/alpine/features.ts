import { FAQ_STRUCTURE } from '../src/faq.ts';
import { hiddenFaqIds } from '../src/cryptoRelease.ts';
import { escapeHtml as esc } from '../src/escapeHtml.ts';
import { ORIGIN } from '../src/marketingMeta.ts';
import { helpPath, LOCALE_TO_SLUG } from '../src/localeRoutes.ts';
import { DEMO_HREF } from '../src/footerData.ts';
import { alpinePage, arrow, breadcrumbJsonLd, english, jsonLdTag, metadata, siteCopy, sitePath, template } from './shell.ts';
import {
  DEFENSE_SPOTLIGHTS, HOME_MORE_DEFENSES, HOME_TEASER_FEATURES, readFeatures, SHARED_FEATURE_NAMES,
  THREAT_MODELS, type ThreatModel,
} from './inventory.ts';
import { examples } from './examples.ts';
import { FEATURE_SHOTS } from './featureShots.ts';
import { HELP_WIDGETS, helpWidgetsFor } from './helpWidgets.ts';
import { icon } from './widgetParts.ts';

type Feature = ReturnType<typeof readFeatures>[number];
const sections = new Set(['find', 'plan', 'control']);
type SiteCopy = ReturnType<typeof siteCopy>;
const pointer = icon('M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zm-2-14 6 4-6 4z');
const shotIcon = icon('M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm0 12 4.5-4.5L13 15l3-3 5 5M9 9.5h.01');
const shieldIcon = icon('M12 2 4 5.5v6c0 5 3.4 8.5 8 10.5 4.6-2 8-5.5 8-10.5v-6zm-3 9.8 2 2 4-4');
const externalIcon = icon('M7 17 17 7M8.5 7H17v8.5');
const THREAT_MODEL_URL = 'https://github.com/LifetimeLabsHQ/PrivacyNotes.app/blob/main/THREAT_MODEL.md';

const threatIcons: Record<ThreatModel, string> = {
  physical: icon('M7 11V7a5 5 0 0 1 10 0v4M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zm7 5v2'),
  phishing: icon('M12 3 2.5 19.5h19zM12 9v4.5M12 16.8h.01'),
  server: icon('M12 2 4 5.5v6c0 5 3.4 8.5 8 10.5 4.6-2 8-5.5 8-10.5v-6zM12 8v4M12 15.5h.01'),
  offline: icon('M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 12.8a10 10 0 0 1 5.2-2.6M14.5 10.2a10 10 0 0 1 4.5 2.6M12 20h.01'),
};

const groupKeys: Record<string, string> = {
  Passwords: 'importExport:shell.tabVault',
  Privacy: 'settings:overview.privacyTab',
  'Sync & portability': 'alpineFeatures.group.sync',
  Plugins: 'notes:settings.pluginsLabel',
  'Search & organization': 'alpineFeatures.group.search',
  'Journal & wellness': 'alpineFeatures.group.journal',
  'Files & capture': 'alpineFeatures.group.files',
  Writing: 'faq:groups.writing',
  Planning: 'alpineFeatures.group.planning',
  'Tools & design': 'alpineFeatures.group.tools',
};

function catalog() {
  const rows = readFeatures();
  const published = new Set(FAQ_STRUCTURE.filter(row => !hiddenFaqIds().includes(row.id)).map(row => row.id));
  for (const { id, help, home, intro } of rows) {
    if (!published.has(help)) throw new Error('Missing public Help article for ' + id);
    if (home && (!sections.has(home) || !examples.get(id)?.symbol || !intro)) throw new Error('Incomplete homepage example for ' + id);
  }
  for (const section of sections.keys()) {
    if (rows.filter(row => row.home === section).length !== 3) throw new Error('Choose three homepage examples for ' + section);
  }
  for (const id of examples.keys()) {
    if (!rows.some(row => row.id === id)) throw new Error('Orphaned feature example: ' + id);
  }
  for (const id of Object.keys(FEATURE_SHOTS)) {
    if (!rows.some(row => row.id === id)) throw new Error('Orphaned feature screenshot: ' + id);
  }
  for (const id of DEFENSE_SPOTLIGHTS) {
    if (!examples.has(id)) throw new Error('Defense spotlight must have an interactive example: ' + id);
  }
  for (const helpId of Object.keys(HELP_WIDGETS)) {
    if (!published.has(helpId)) throw new Error('Missing Help article for HELP_WIDGETS: ' + helpId);
    const widgetIds = helpWidgetsFor(helpId);
    if (!widgetIds.length) throw new Error('Empty HELP_WIDGETS list for: ' + helpId);
    if (new Set(widgetIds).size !== widgetIds.length) throw new Error('Duplicate HELP_WIDGETS entry for: ' + helpId);
    for (const widgetId of widgetIds) {
      const example = examples.get(widgetId);
      if (!example || 'tip' in example) throw new Error('HELP_WIDGETS must reference a library widget: ' + widgetId);
    }
  }
  return rows;
}

const threatLabelKey: Record<ThreatModel, string> = {
  physical: 'alpineFeatures.threat.physical',
  phishing: 'alpineFeatures.threat.phishing',
  server: 'alpineFeatures.threat.server',
  offline: 'settings:syncStatus.offline',
};

function threatLabel(threat: ThreatModel, copy: SiteCopy) {
  return copy.t(threatLabelKey[threat]);
}

function badge(plan: string, copy: SiteCopy) {
  const label = plan.split(' + ').map(tier => copy.t(tier === 'Free' ? 'shell:filesList.free' : 'billing:checkout.stepPro')).join(' + ');
  return `<span class="feature-tier" data-plan="${plan}">${esc(label)}</span>`;
}

function threatBadge(threat: ThreatModel, copy: SiteCopy, standout = false) {
  const label = threatLabel(threat, copy);
  const hint = copy.t('alpineFeatures.threatHint.' + threat);
  return `<span class="feature-threat${standout ? ' is-standout' : ''}" data-threat="${threat}" title="${esc(hint)}">${threatIcons[threat]}${esc(label)}</span>`;
}

function threatMark(threat: ThreatModel, copy: SiteCopy, standout = false) {
  const label = threatLabel(threat, copy);
  const hint = copy.t('alpineFeatures.threatHint.' + threat);
  const tip = `${label} - ${hint}`;
  return `<span class="feature-threat-mark${standout ? ' is-standout' : ''}" data-threat="${threat}" title="${esc(tip)}">${threatIcons[threat]}<span class="sr">${esc(label)}</span></span>`;
}

export function preview({ id, name }: Pick<Feature, 'id' | 'name'>, copy = english, home = false) {
  const example = examples.get(id);
  if (!example) return '';
  const link = home ? `<a href="${sitePath(copy.language, '/features')}#${id}">${esc(name)} ${arrow}</a>` : '';
  if (!('tip' in example)) {
    const body = example.render(key => {
      if (!copy.exists(key)) throw new Error(`${id}: missing translation ${key}`);
      return copy.t(key);
    }, copy.language);
    const note = id === 'shared-spaces' ? esc(copy.t('alpine.localDemo')) : '';
    return `<figure class="example" data-example="${id}" data-widget="${id}" aria-label="${esc(name)}" hidden>
      <div class="ex-window">${body}</div>
      ${note || link ? `<figcaption>${note}${link}</figcaption>` : ''}
    </figure>`;
  }
  const tip = id === 'smart-connections'
    ? copy.t(example.tip, { smart: copy.t('notes:search.modeSmart'), exact: copy.t('notes:search.modeExact'), interpolation: { escapeValue: false } })
    : copy.t(example.tip);
  return `<figure class="example" data-example="${id}" aria-label="${esc(name)}">
    <div class="ex-window">${example.render(copy)}</div>
    <figcaption>${pointer}<span>${esc(tip)}</span>${link}</figcaption>
  </figure>`;
}

export function widgetGallery() {
  const samples = catalog().filter(row => examples.has(row.id)).map(row =>
    `<section id="${row.id}"><h2><a href="/features#${row.id}">${esc(row.name)} ${arrow}</a></h2>${preview(row)}</section>`);
  return alpinePage('/widgets', 'library', '<title>Widget gallery</title><meta name="robots" content="noindex">',
    `<main class="wrap widget-gallery" id="main"><h1>Widget gallery</h1>${samples.join('')}</main>`);
}

export function highlights(copy: SiteCopy) {
  const rows = catalog();
  const directory = sitePath(copy.language, '/features');
  const query = copy.t('alpineExamples.smart.query');
  const names: Record<string, string> = {
    'smart-connections': 'settings:onDeviceAi.title',
    'voice-to-text': 'settings:plugins.voice.title',
  };
  const tours = Array.from(sections, section => {
    const heading = esc(copy.t('alpineTour.' + section)).replace('&lt;em&gt;', '<em>').replace('&lt;/em&gt;', '</em>');
    const picks = rows.filter(row => row.home === section).map(row => ({
      ...row, name: copy.t(names[row.id] ?? 'alpineTour.name.' + row.id),
      intro: copy.t('alpineTour.intro.' + row.id, { query, interpolation: { escapeValue: false } }),
    }));
    return `<section class="tour" aria-labelledby="tour-${section}">
      <div><h2 id="tour-${section}">${heading}</h2>
        <div class="tour-list">${picks.map(({ id, name, plan, intro }, i) =>
          `<a class="tour-pick" data-feature="${id}" href="${directory}#${id}" aria-controls="try-${id}"${i ? '' : ' aria-current="true"'}>
            ${examples.get(id)!.symbol}<span><b>${esc(name)}</b> ${badge(plan, copy)}
            <span class="tour-intro">${esc(intro)}</span></span>${arrow}</a>`).join('')}</div>
      </div>
      <div class="tour-previews" aria-live="polite">${picks.map((row, i) => `<div id="try-${row.id}"${i ? ' hidden' : ''}><p class="tour-description">${esc(row.intro)}</p>${preview(row, copy, true)}</div>`).join('')}</div>
    </section>`;
  });
  const byId = new Map(rows.map(row => [row.id, row]));
  const teasers = HOME_TEASER_FEATURES.map(id => {
    const row = byId.get(id)!;
    const primary = row.threats[0];
    return `<a class="tour-chip" href="${directory}#${id}"${primary ? ` data-threat="${primary}"` : ''}>${esc(featureTitle(id, copy))}</a>`;
  }).join('');
  return `<div class="wrap section" id="features">
    <div class="tour-top"><span class="eyebrow">${esc(copy.t('alpineTour.label'))}</span>
      <a class="textlink" href="${directory}">${esc(copy.t('alpineTour.all', { total: rows.length.toLocaleString(copy.language) }))} ${arrow}</a></div>
    ${tours.join('')}
    <div class="tour-also"><span>${esc(copy.t('alpineDefenses.alsoLabel'))}</span><div class="tour-chips">${teasers}</div></div>
    <div class="tour-links"><a class="btn btn-primary" href="${directory}">${esc(copy.t('alpineTour.browse'))} ${arrow}</a>
      <a class="btn btn-outline" href="${DEMO_HREF}" target="_blank" rel="noopener noreferrer">${esc(copy.t('alpineTour.demo'))} ${icon('M6 18 18 6M7 6h11v11')}</a></div>
    <p class="tour-note">${esc(copy.t('alpineFeatures.browseNote'))}</p>
  </div>`;
}

export function defenseShowcase(copy: SiteCopy) {
  const rows = catalog();
  const byId = new Map(rows.map(row => [row.id, row]));
  const directory = sitePath(copy.language, '/features');
  const standoutCount = rows.filter(row => row.standout).length.toLocaleString(copy.language);
  const tryLive = esc(copy.t('alpineDefenses.tryLive'));
  const cards = DEFENSE_SPOTLIGHTS.map(id => {
    const row = byId.get(id)!;
    const primary = row.threats[0]!;
    const cardTitleKey = `alpineDefenses.cards.${id}.title`;
    const cardTitle = copy.exists(cardTitleKey) ? copy.t(cardTitleKey) : featureTitle(id, copy);
    return `<a class="defense-card" href="${directory}#${id}" data-defense="${id}">
      <div class="defense-meta">${threatBadge(primary, copy, true)}<span class="defense-try">${tryLive} ${arrow}</span></div>
      <span class="defense-when">${esc(copy.t(`alpineDefenses.cards.${id}.when`))}</span>
      <h4>${esc(cardTitle)}</h4>
      <p>${esc(copy.t(`alpineDefenses.cards.${id}.body`))}</p>
    </a>`;
  }).join('');
  const more = HOME_MORE_DEFENSES.map(id => {
    const row = byId.get(id)!;
    const primary = row.threats[0];
    return `<a class="defense-pill" href="${directory}#${id}"${primary ? ` data-threat="${primary}"` : ''}>${esc(featureTitle(id, copy))}</a>`;
  }).join('');
  return `<section class="defenses" id="defenses" aria-labelledby="defenses-title">
    <div class="defenses-head">
      <span class="eyebrow">${esc(copy.t('alpineDefenses.eyebrow'))}</span>
      <h3 id="defenses-title">${esc(copy.t('alpineDefenses.heading'))}</h3>
      <p class="defenses-lead">${esc(copy.t('alpineDefenses.lead'))}</p>
    </div>
    <div class="defense-grid">${cards}</div>
    <div class="defense-more">
      <span class="defense-more-label">${esc(copy.t('alpineDefenses.moreLabel'))}</span>
      <div class="defense-pills">${more}</div>
    </div>
    <div class="defense-foot">
      <a class="textlink" href="${directory}?threat=standout">${esc(copy.t('alpineDefenses.browseAll', { count: standoutCount }))} ${arrow}</a>
      <a class="textlink" href="${THREAT_MODEL_URL}" target="_blank" rel="noopener noreferrer">${esc(copy.t('alpineDefenses.readThreatModel'))} ${externalIcon}</a>
    </div>
  </section>`;
}

export function featureTitle(id: string, copy: SiteCopy = english) {
  const tour = 'alpineTour.name.' + id;
  return copy.t(SHARED_FEATURE_NAMES[id] ?? (english.exists(tour) ? tour : 'alpineFeatures.name.' + id));
}

function screenshot({ id, name }: Pick<Feature, 'id' | 'name'>, copy: SiteCopy, paired: boolean) {
  const shot = FEATURE_SHOTS[id];
  if (!shot) return '';
  const light = `/marketing/alpine/features/light/${id}.webp`;
  const dark = shot.dark ? `/marketing/alpine/features/dark/${id}.webp` : null;
  const payload = esc(JSON.stringify([{ src: light, dark, alt: name, big: true }]));
  const aria = esc(copy.t('alpineMedia.showShot', { name, interpolation: { escapeValue: false } }));
  const label = esc(copy.t('alpineSite.screenshot'));
  const full = esc(copy.t('alpineMedia.fullSize'));
  const imgs = `<img class="${dark ? 'app-light' : ''}" src="${light}" width="${shot.w}" height="${shot.h}" alt="${paired ? '' : esc(name)}" loading="lazy" decoding="async">` +
    (dark ? `<img class="app-dark" src="${dark}" width="${shot.w}" height="${shot.h}" alt="${paired ? '' : esc(name)}" loading="lazy" decoding="async">` : '');
  if (paired) {
    return `<figure class="feature-shot feature-shot-paired" data-shot="${id}">
      <a class="feature-shot-link" href="${light}" data-feature-shot="${payload}" aria-label="${aria}">
        <span class="feature-shot-thumb">${imgs}</span>
        <span class="feature-shot-meta"><b>${label}</b><span>${full} ${arrow}</span></span>
      </a>
    </figure>`;
  }
  return `<figure class="feature-shot" data-shot="${id}" style="--w:${Math.round(shot.w / 2)}px">
    <a class="feature-shot-link" href="${light}" data-feature-shot="${payload}" aria-label="${aria}">${imgs}</a>
    <figcaption><span>${label}</span><a href="${light}" data-feature-shot="${payload}">${full} ${arrow}</a></figcaption>
  </figure>`;
}

function entry({ id, plan, help, threats, standout }: Feature, group: string, copy: SiteCopy) {
  const locale = copy.language;
  const name = featureTitle(id, copy);
  const sample = preview({ id, name }, copy);
  const shot = screenshot({ id, name }, copy, Boolean(sample));
  const example = esc(copy.t('alpineFeatures.example'));
  const shotLabel = esc(copy.t('alpineSite.screenshot'));
  const tier = badge(plan, copy);
  const primary = threats[0];
  const threatTag = primary ? threatMark(primary, copy, Boolean(standout)) : '';
  const threatDetails = threats.length
    ? `<div class="feature-threats"><span>${esc(copy.t('alpineFeatures.threatLabel'))}</span><div class="feature-threat-list">${threats.map(t =>
      `<button type="button" class="feature-threat-pill" data-pick-threat="${t}" data-threat="${t}" title="${esc(copy.t('alpineFeatures.threatHint.' + t))}">${threatIcons[t]}${esc(threatLabel(t, copy))}</button>`
    ).join('')}</div></div>`
    : '';
  const dataAttrs = (threats.length ? ` data-threats="${threats.join(' ')}"` : '') + (standout ? ' data-standout="1"' : '');
  return `<details id="${id}" data-feature="${id}"${dataAttrs}>
    <summary><span class="feature-name">${esc(name)}</span>${threatTag}${sample ? `<span class="has-example" title="${example}">${pointer}<span class="sr">${example}</span></span>` : ''}${shot ? `<span class="has-shot" title="${shotLabel}">${shotIcon}<span class="sr">${shotLabel}</span></span>` : ''}${tier}${arrow}</summary>
    <article class="feature-info" tabindex="-1" aria-label="${esc(name)}">
      <div class="feature-caption"><span>${esc(group)}</span>${tier}<button type="button" class="copybtn" data-copy="${ORIGIN}${sitePath(locale, '/features')}#${id}" hidden>${icon('m8 12 4-4a4 4 0 0 1 6 6l-2 2M16 12l-4 4a4 4 0 0 1-6-6l2-2')}<span aria-live="polite">${esc(copy.t('editor:link.menuCopy'))}</span></button></div>
      <h3>${esc(name)}</h3>
      ${sample}${shot}
      <p>${esc(copy.t('alpineFeatures.description.' + id))}</p>
      ${threatDetails}
      <div class="feature-help"><span>${esc(copy.t('alpineFeatures.related'))}</span><a href="${helpPath(locale)}/${help}">${esc(copy.t('faq:entries.' + help + '.q'))} ${arrow}</a></div>
      <div class="feature-actions">
        ${id === 'cli' ? `<a class="more" href="${sitePath(locale, '/cli')}">${esc(copy.t('alpineFeatures.cli'))}</a>` : ''}
        ${id === 'end-to-end-encryption' ? `<a class="more" href="${LOCALE_TO_SLUG[locale]}#security">${esc(copy.t('alpineFeatures.encryption'))}</a>` : ''}
        ${id === 'theme-gallery' ? `<a class="more" href="${sitePath(locale, '/themes')}">${esc(copy.t('alpineFeatures.themes'))}</a>` : ''}
        ${id === 'templates' ? `<a class="more" href="/templates">${esc(copy.t('notes:templates.title'))}</a>` : ''}
        ${id === 'interactive-demo' ? `<a class="more" href="${DEMO_HREF}">${esc(copy.t('alpineFeatures.demo'))}</a>` : ''}
      </div>
    </article>
  </details>`;
}

function byGroup(rows: Feature[]) {
  const groups = new Map<string, Feature[]>();
  for (const row of rows) {
    if (!groups.has(row.group)) groups.set(row.group, []);
    groups.get(row.group)!.push(row);
  }
  return groups;
}

export function featuresPage(locale = 'en') {
  const copy = locale === 'en' ? english : siteCopy(locale);
  const rows = catalog();
  const total = rows.length.toLocaleString(locale);
  const groups = Array.from(byGroup(rows), ([group, items]) => {
    const key = groupKeys[group];
    if (!key) throw new Error('Missing feature group translation for ' + group);
    return { label: copy.t(key), items };
  });
  const options = groups.map(({ label }, i) => `<option value="${i}">${esc(label)}</option>`);
  const list = groups.map(({ label, items }, i) => `<section class="feature-group" id="group-${i}" data-group="${i}">
    <h2>${esc(label)} <span>${items.length.toLocaleString(locale)}</span></h2>
    ${items.map(row => entry(row, label, copy)).join('')}
  </section>`);
  const interactiveCount = rows.filter(row => examples.has(row.id)).length;
  const freeCount = rows.filter(row => row.plan.includes('Free')).length;
  const overview = `<aside class="feature-overview" aria-label="${esc(copy.t('alpineFeatures.featureGroup'))}">
    <div class="overview-stats">
      <a class="overview-stat" href="#feature-catalog" data-hero-filter="all"><strong>${total}</strong><span>${esc(copy.t('common:palette.groups.features'))}</span></a>
      <a class="overview-stat" href="#feature-catalog" data-hero-filter="examples"><strong>${interactiveCount.toLocaleString(locale)}</strong><span>${esc(copy.t('alpineTour.label'))}</span></a>
      <a class="overview-stat" href="#feature-catalog" data-hero-filter="free"><strong>${freeCount.toLocaleString(locale)}</strong><span>${esc(copy.t('shell:filesList.free'))}</span></a>
    </div>
    <div class="overview-groups">${groups.map(({ label, items }, i) =>
      `<a class="overview-chip" href="#group-${i}" data-hero-group="${i}">${esc(label)} <span>${items.length.toLocaleString(locale)}</span></a>`
    ).join('')}</div>
  </aside>`;
  const byId = new Map(rows.map(row => [row.id, row]));
  const standoutCount = rows.filter(row => row.standout).length;
  const threatButtons = [
    `<button type="button" class="threat-chip" data-threat-filter="" aria-pressed="true" aria-label="${esc(copy.t('alpineFeatures.allThreats'))}">${esc(copy.t('shell:filesList.filterAll'))}</button>`,
    `<button type="button" class="threat-chip" data-threat-filter="standout" aria-pressed="false">${shieldIcon}${esc(copy.t('alpineFeatures.standout'))} <span class="threat-count">${standoutCount.toLocaleString(locale)}</span></button>`,
    ...THREAT_MODELS.map(t => {
      const count = rows.filter(row => row.threats.includes(t)).length;
      return `<button type="button" class="threat-chip" data-threat-filter="${t}" data-threat="${t}" aria-pressed="false" title="${esc(copy.t('alpineFeatures.threatHint.' + t))}">${threatIcons[t]}${esc(threatLabel(t, copy))} <span class="threat-count">${count.toLocaleString(locale)}</span></button>`;
    }),
  ].join('');
  const spotlightCards = DEFENSE_SPOTLIGHTS.map(id => {
    const row = byId.get(id)!;
    const primary = row.threats[0]!;
    const cardTitleKey = `alpineDefenses.cards.${id}.title`;
    const cardTitle = copy.exists(cardTitleKey) ? copy.t(cardTitleKey) : featureTitle(id, copy);
    return `<a class="spotlight-card" href="#${id}" data-spotlight-id="${id}">
      <div class="spotlight-top">${threatBadge(primary, copy, true)}</div>
      <span class="spotlight-when">${esc(copy.t(`alpineDefenses.cards.${id}.when`))}</span>
      <b><span>${esc(cardTitle)}</span>${arrow}</b>
    </a>`;
  }).join('');
  const spotlight = `<section class="feature-spotlight" data-spotlight aria-labelledby="spotlight-heading">
    <div class="spotlight-head">
      <span class="spotlight-eyebrow">${shieldIcon}${esc(copy.t('alpineFeatures.spotlightEyebrow'))}</span>
      <h2 id="spotlight-heading">${esc(copy.t('alpineFeatures.spotlightTitle'))}</h2>
      <p>${esc(copy.t('alpineFeatures.spotlightLead', { total }))}</p>
    </div>
    <div class="spotlight-grid">${spotlightCards}</div>
  </section>`;
  const title = copy.t('common:palette.groups.features');
  const desc = copy.t('alpineFeatures.meta');
  const head = metadata('/features', title + ' - PrivacyNotes', desc, locale) + '\n' +
    `<link rel="alternate" type="text/markdown" href="${ORIGIN}/features.md">` + '\n' +
    breadcrumbJsonLd(title, '/features', locale) + '\n' +
    jsonLdTag({
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: copy.t('alpineFeatures.title'),
      description: desc,
      inLanguage: locale,
      url: ORIGIN + sitePath(locale, '/features'),
      about: { '@id': `${ORIGIN}/#app` },
      isPartOf: { '@type': 'WebSite', '@id': `${ORIGIN}/#website`, name: 'PrivacyNotes', url: `${ORIGIN}/` },
    });
  return alpinePage('/features', 'library', head, template('features', {
    options: options.join(''), groups: list.join(''),
    overview, spotlight, threats: threatButtons,
    heading: esc(copy.t('alpineFeatures.heading')).replace('&lt;em&gt;', '<em>').replace('&lt;/em&gt;', '</em>'),
    hint: esc(copy.t('alpineFeatures.hint')).replace('{{pointer}}', pointer),
    searchAll: esc(copy.t('alpineFeatures.searchAll', { total })),
    results: esc(copy.t('alpineFeatures.results', { total })),
  }, copy), '', copy);
}

export function featuresMd() {
  const rows = catalog();
  const groups = byGroup(rows);
  const sections = Array.from(groups, ([group, items]) =>
    `## ${group}\n\n` + items.map(({ id, name, plan, description, help, threats, standout }) => {
      const tags = threats.length
        ? ` [${threats.map(t => threatLabel(t, english)).join(', ')}${standout ? '; standout defense' : ''}]`
        : '';
      return `- **${name}** (${plan})${tags} - ${description} ([Help](${ORIGIN}/help/${help}), [Feature](${ORIGIN}/features#${id}))`;
    }).join('\n')
  ).join('\n\n');
  return `# PrivacyNotes features

> Complete directory of ${rows.length} shipped PrivacyNotes features, grouped by category with plan tier (Free, Pro, or Free + Pro), threat-model tags and the Help Center page for each feature.

For full answers and how-to guides, fetch ${ORIGIN}/llms-index.txt.
For release history and what changed, fetch ${ORIGIN}/changelog.md.
For security architecture and encryption details, fetch ${ORIGIN}/docs/index.md.

${sections}

---
Source: ${ORIGIN}/features
`;
}
