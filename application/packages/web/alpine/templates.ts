import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { escapeHtml as esc } from '../src/escapeHtml.ts';
import { ORIGIN } from '../src/marketingMeta.ts';
import { NOTE_LIGHT_BG } from '../src/itemStyles.ts';
import { headingScale } from '../src/noteFont.ts';
import {
  GALLERY_CATEGORY_META,
  GALLERY_TEMPLATES,
  galleryTemplateMarkdown,
  type GalleryTemplate,
} from '../src/templates/templateGallery.ts';
import { alpinePage, arrow, breadcrumbJsonLd, english, jsonLdTag, metadata, template } from './shell.ts';
import { icon } from './widgetParts.ts';

const copyIcon = icon('M8 8h10v12H8zM6 16H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v1');
const downloadIcon = icon('M12 3v12M8 11l4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2');
const starIcon = icon('m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21 7 14.2 2 9.3l6.9-1z');

const TYPE_LABELS: Record<GalleryTemplate['targetType'], string> = {
  note: 'Note',
  task: 'Task list',
  journal: 'Journal',
  event: 'Event',
};

const TYPE_FILTER_KEY: Record<GalleryTemplate['targetType'], string> = {
  note: 'Note',
  task: 'Task',
  journal: 'Journal',
  event: 'Event',
};

const FONT_STACKS = {
  sans: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  serif: 'Georgia, Cambria, "Iowan Old Style", "Times New Roman", serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
} as const;

const BADGE_CSS = readFileSync(join(import.meta.dirname, '../src/styles/inline-badge.css'), 'utf8');

/** Scoped real-note sheet CSS mirroring `noteHtmlCss.ts` for rendered Markdown previews. */
const SHEET_CSS = `${BADGE_CSS}
.pn-tpl-sheet {
  --pn-text: #0a0a0a; --pn-text-soft: #363636; --pn-muted: #666666;
  --pn-accent: #1e40af; --pn-table-border: rgba(10, 10, 10, 0.13);
  container-type: inline-size;
  margin: 14px 0 4px; padding: 24px 26px 28px; border-radius: 14px;
  border: 1px solid var(--rule-2); background: var(--tpl-bg, #ffffff);
  color: var(--pn-text-soft); font-family: var(--tpl-font, ${FONT_STACKS.sans});
  font-size: 14.5px; line-height: 1.6; overflow-wrap: break-word; min-width: 0;
}
.pn-tpl-sheet-head { border-bottom: 1px solid var(--pn-table-border); padding-bottom: 12px; margin-bottom: 18px; }
.pn-tpl-sheet-title { margin: 0 0 4px; font-size: 1.65em; line-height: 1.18; font-weight: 700; color: var(--pn-text); letter-spacing: -.025em; text-wrap: balance; }
.pn-tpl-sheet-meta { font-family: ${FONT_STACKS.sans}; font-size: 12px; color: var(--pn-muted); }
.feature-info .pn-tpl-sheet h1, .feature-info .pn-tpl-sheet h2, .feature-info .pn-tpl-sheet h3 { display: block; color: var(--pn-text); font-weight: 700; margin: 1.15em 0 .45em; line-height: 1.25; }
.pn-tpl-sheet h2 { font-size: var(--tpl-h2, 1.22em); }
.pn-tpl-sheet h3 { font-size: 1.06em; }
.pn-tpl-sheet p { margin: 0 0 .75em; color: var(--pn-text-soft); }
.pn-tpl-sheet img { display: block; max-width: 100%; height: auto; border-radius: 10px; border: 1px solid rgba(17,31,56,.08); margin: 0 0 14px; }
.pn-tpl-sheet hr { border: 0; border-top: 1px solid var(--pn-table-border); margin: 1.1em 0; }
.pn-tpl-sheet ul { list-style: disc; margin: 0 0 .8em; padding-inline-start: 1.35em; }
.pn-tpl-sheet ol { list-style: decimal; margin: 0 0 .8em; padding-inline-start: 1.35em; }
.pn-tpl-sheet li { margin: .22em 0; }
.pn-tpl-sheet table { border-collapse: collapse; width: 100%; margin: .85em 0; font-size: .92em; font-family: ${FONT_STACKS.sans}; }
.pn-tpl-sheet th, .pn-tpl-sheet td { border: 1px solid var(--pn-table-border); padding: 6px 9px; text-align: start; }
.pn-tpl-sheet th { font-weight: 650; color: var(--pn-text); }
.pn-tpl-sheet .pn-formula-value { text-decoration: underline dotted rgba(30, 64, 175, .45); text-underline-offset: 2px; font-variant-numeric: tabular-nums; }
.pn-tpl-sheet pre.pn-copybox { margin: .8em 0; padding: 11px 14px; border-radius: 9px; background: rgba(17, 31, 56, .045); border: 1px solid var(--pn-table-border); font-family: ${FONT_STACKS.mono}; font-size: 12.5px; overflow-x: auto; white-space: pre-wrap; color: var(--pn-text); }
.pn-tpl-sheet .pn-columns { margin: .85em 0; gap: 16px !important; align-items: start; }
.pn-tpl-sheet .pn-columns > * { min-width: 0; }
.pn-tpl-sheet .pn-columns > * > :first-child { margin-top: 0; }
.pn-tpl-sheet .pn-columns > * > :last-child { margin-bottom: 0; }
.pn-tpl-sheet .pn-callout { margin: .85em 0; }
.pn-tpl-sheet .pn-callout-kanban { border: 1px solid var(--pn-table-border); border-radius: 10px; padding: 10px; background: rgba(255,255,255,.55); }
.pn-tpl-sheet .pn-callout-column { border: 1px solid var(--pn-table-border); border-radius: 8px; padding: 8px 10px; background: rgba(255,255,255,.85); min-width: 0; }
.pn-tpl-sheet .pn-spoiler { cursor: pointer; border-radius: 4px; padding: 0 4px; background: #cbd5e1; color: transparent; transition: background-color .15s, color .15s; }
.pn-tpl-sheet .pn-spoiler[data-revealed="1"] { background: rgba(40, 88, 217, .12); color: var(--pn-text); }
.pn-tpl-sheet .pn-note-link { color: var(--pn-accent); font-weight: 560; background: rgba(40, 88, 217, .08); padding: 0 5px; border-radius: 4px; }
.pn-tpl-sheet a { color: var(--pn-accent); }
.tpl-thumb { width: 84px; height: 22px; object-fit: cover; border-radius: 5px; border: 1px solid var(--rule-2); flex: none; }
.tpl-spot-thumb { display: block; width: 100%; aspect-ratio: 1400 / 360; object-fit: cover; border-radius: 8px; border: 1px solid var(--rule); margin-bottom: 4px; }
.templates-page .spotlight-card strong, .templates-page .feature-info h2, .templates-page .feature-name { text-wrap: balance; }
.tpl-prefill { margin: 10px 0 0; padding: 8px 12px; border-radius: 9px; background: var(--paper); border: 1px solid var(--rule); font-size: .86rem; color: var(--ink-2); }
.tpl-prefill strong { color: var(--tint-ink); }
.tpl-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.tpl-chip { font-size: .78rem; font-weight: 600; padding: 2px 8px; border-radius: 99px; background: var(--tint-wash); color: var(--tint-ink); }
.tpl-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
.tpl-bar-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tpl-raw { margin: 14px 0 4px; padding: 16px 18px; border-radius: 12px; background: #101c32; color: #e6edf7; font-family: ${FONT_STACKS.mono}; font-size: 12.5px; line-height: 1.55; overflow-x: auto; white-space: pre-wrap; word-break: break-word; }
.tpl-table-wrap { overflow-x: auto; max-width: 100%; }
@container (max-width: 480px) {
  .pn-tpl-sheet .pn-columns { grid-template-columns: 1fr !important; }
  .pn-tpl-sheet .pn-callout-matrix > .pn-callout-body { grid-template-columns: 1fr !important; }
  .pn-tpl-sheet .pn-callout-kanban > .pn-callout-body { grid-template-columns: 1fr !important; }
}
@media (max-width: 640px) { .pn-tpl-sheet { padding: 16px 16px 20px; } }
`;

function renderSheetShell(tpl: GalleryTemplate): string {
  const vars: string[] = [];
  if (tpl.color) vars.push(`--tpl-bg:${NOTE_LIGHT_BG[tpl.color]}`);
  if (tpl.font) vars.push(`--tpl-font:${FONT_STACKS[tpl.font]}`);
  if (tpl.headingSizes?.[2]) vars.push(`--tpl-h2:${headingScale(tpl.headingSizes[2])}em`);
  const styleAttr = vars.length ? ` style="${esc(vars.join(';'))}"` : '';
  const metaLine = tpl.titleOnly
    ? ''
    : `<div class="pn-tpl-sheet-meta">${esc(tpl.tags.map((t) => `#${t}`).join(' '))}</div>`;
  return `<div class="pn-tpl-sheet" data-tpl-render="${esc(tpl.id)}"${styleAttr}>
    <div class="pn-tpl-sheet-head">
      <div class="pn-tpl-sheet-title" dir="auto">${esc(tpl.name)}</div>
      ${metaLine}
    </div>
    <div class="pn-tpl-sheet-body">
      <img src="${esc(tpl.cover)}" alt="${esc(tpl.name)}" loading="lazy" decoding="async">
      <p>${esc(tpl.summary)}</p>
    </div>
  </div>`;
}

function renderEntry(tpl: GalleryTemplate, groupLabel: string): string {
  const rawMd = galleryTemplateMarkdown(tpl);
  const typeLabel = TYPE_LABELS[tpl.targetType];
  const filterKey = TYPE_FILTER_KEY[tpl.targetType];
  const rawId = `tpl-raw-${tpl.id}`;
  const sheetId = `tpl-sheet-${tpl.id}`;
  const bestBadge = tpl.bestOf ? `<span class="has-example" data-example="1" title="Best of">${starIcon}<span class="sr">Best of</span></span>` : '';
  return `<details id="${tpl.id}" data-feature="${tpl.id}">
    <summary>
      <img class="tpl-thumb" src="${esc(tpl.cover)}" width="84" height="22" alt="" loading="lazy" decoding="async">
      <span class="feature-name">${esc(tpl.name)}</span>
      ${bestBadge}
      <span class="feature-tier" data-plan="${filterKey}">${esc(typeLabel)}</span>
      ${arrow}
    </summary>
    <article class="feature-info" tabindex="-1" aria-label="${esc(tpl.name)}" data-tpl-panel="${tpl.id}">
      <div class="feature-caption">
        <span>${esc(groupLabel)}</span>
        <span class="feature-tier" data-plan="${filterKey}">${esc(typeLabel)}</span>
        ${tpl.exportHint ? `<span class="feature-tier" data-plan="Free + Pro">${esc(tpl.exportHint)}</span>` : ''}
        <button type="button" class="copybtn" data-copy="${ORIGIN}/templates#${tpl.id}" hidden>${icon('m8 12 4-4a4 4 0 0 1 6 6l-2 2M16 12l-4 4a4 4 0 0 1-6-6l2-2')}<span aria-live="polite">Copy link</span></button>
      </div>
      <h3>${esc(tpl.name)}</h3>
      <p>${esc(tpl.summary)}</p>
      <p class="tpl-prefill"><strong>When you click Use now:</strong> ${esc(tpl.prefillNote)}</p>
      <div class="tpl-chips">${tpl.features.map((f) => `<span class="tpl-chip">${esc(f)}</span>`).join('')}</div>
      <div class="tpl-bar">
        <div class="switch" role="group" aria-label="Preview mode">
          <button type="button" data-tpl-mode="rendered" data-sheet="${sheetId}" data-raw="${rawId}" aria-pressed="true">Rendered note</button>
          <button type="button" data-tpl-mode="raw" data-sheet="${sheetId}" data-raw="${rawId}" aria-pressed="false">Markdown</button>
        </div>
        <div class="tpl-bar-actions">
          <button type="button" class="btn btn-outline btn-small" data-copy-md="${rawId}">${copyIcon}<span>Copy Markdown</span></button>
          <button type="button" class="btn btn-primary btn-small" data-download-md="${rawId}" data-filename="${esc(tpl.id)}.md">${downloadIcon}<span>Download .md</span></button>
        </div>
      </div>
      <div id="${sheetId}">${renderSheetShell(tpl)}</div>
      <pre id="${rawId}" class="tpl-raw" hidden>${esc(rawMd)}</pre>
    </article>
  </details>`;
}

export function templatesPage(): string {
  const total = String(GALLERY_TEMPLATES.length);
  const byCategory = GALLERY_CATEGORY_META.map((cat) => ({
    cat,
    items: GALLERY_TEMPLATES.filter((t) => t.category === cat.id),
  })).filter((g) => g.items.length > 0);

  const options = byCategory.map(({ cat }, i) => `<option value="${i}">${esc(cat.label)}</option>`).join('');
  const groups = byCategory.map(({ cat, items: rows }, i) => `<section class="feature-group" id="group-${i}" data-group="${i}">
    <h2>${esc(cat.label)} <span>${rows.length}</span></h2>
    ${rows.map((row) => renderEntry(row, cat.label)).join('')}
  </section>`).join('');

  const bestItems = GALLERY_TEMPLATES.filter((t) => t.bestOf);
  const overview = `<aside class="feature-overview" aria-label="Templates overview">
    <div class="overview-stats">
      <a class="overview-stat" href="#feature-catalog" data-hero-filter="all"><strong>${total}</strong><span>Templates</span></a>
      <a class="overview-stat" href="#feature-catalog" data-hero-filter="examples"><strong>${bestItems.length}</strong><span>Best of</span></a>
      <a class="overview-stat" href="#feature-catalog" data-hero-filter="all"><strong>Free</strong><span>Unlimited use</span></a>
    </div>
    <div class="overview-groups">${byCategory.map(({ cat, items: rows }, i) =>
      `<a class="overview-chip" href="#group-${i}" data-hero-group="${i}">${esc(cat.label)} <span>${rows.length}</span></a>`,
    ).join('')}</div>
  </aside>`;

  const spotlight = `<section class="feature-spotlight" data-spotlight aria-labelledby="spotlight-heading">
    <div class="spotlight-head">
      <span class="spotlight-eyebrow">${starIcon}Best of v1</span>
      <h2 id="spotlight-heading">Start with our most popular templates</h2>
      <p>Every template works 100% offline inside PrivacyNotes under <strong>New &rsaquo; From template &rsaquo; Gallery</strong>, free to use without taking up your custom template slots.</p>
    </div>
    <div class="spotlight-grid">${bestItems.map((tpl) => `<a class="spotlight-card" href="#${tpl.id}" data-spotlight-id="${tpl.id}">
      <img class="tpl-spot-thumb" src="${esc(tpl.cover)}" width="420" height="108" alt="" loading="lazy" decoding="async">
      <div class="spotlight-top"><span class="feature-tier" data-plan="${TYPE_FILTER_KEY[tpl.targetType]}">${esc(TYPE_LABELS[tpl.targetType])}</span>${tpl.exportHint ? `<span class="feature-tier" data-plan="Free + Pro">${esc(tpl.exportHint)}</span>` : ''}</div>
      <b><span>${esc(tpl.name)}</span>${arrow}</b>
    </a>`).join('')}</div>
  </section>`;

  const title = 'Templates - PrivacyNotes';
  const desc = 'Free offline Markdown templates for PrivacyNotes: budgets, trip expense splits, resumes, personal websites, invites, Kanban boards, and Burn Note guides.';
  const head = metadata('/templates', title, desc, 'en') + '\n' +
    `<link rel="alternate" type="text/markdown" href="${ORIGIN}/templates.md">` + '\n' +
    breadcrumbJsonLd('Templates', '/templates', 'en') + '\n' +
    jsonLdTag({
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: 'PrivacyNotes Templates Gallery',
      description: desc,
      inLanguage: 'en',
      url: `${ORIGIN}/templates`,
      about: { '@id': `${ORIGIN}/#app` },
      isPartOf: { '@type': 'WebSite', '@id': `${ORIGIN}/#website`, name: 'PrivacyNotes', url: `${ORIGIN}/` },
    });

  return alpinePage('/templates', 'library', head, template('templates', {
    overview,
    spotlight,
    options,
    groups,
    total,
    results: esc(`{{shown}} of ${total} templates`),
  }, english), SHEET_CSS, english);
}

export function templatesMd(): string {
  const sections = GALLERY_CATEGORY_META.map((cat) => {
    const rows = GALLERY_TEMPLATES.filter((t) => t.category === cat.id);
    if (!rows.length) return '';
    return `## ${cat.label}\n\n` + rows.map((t) =>
      `- **${t.name}** (${TYPE_LABELS[t.targetType]}${t.bestOf ? ', Best of' : ''}) - ${t.summary} ([Preview](${ORIGIN}/templates#${t.id}))`,
    ).join('\n');
  }).filter(Boolean).join('\n\n');

  return `# PrivacyNotes Templates Gallery

> ${GALLERY_TEMPLATES.length} curated offline Markdown templates bundled inside PrivacyNotes (free and unlimited to use via New -> From template -> Gallery, or downloadable as .md files).

${sections}

---
Source: ${ORIGIN}/templates
`;
}
