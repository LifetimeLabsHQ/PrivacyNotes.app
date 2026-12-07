import i18n, { activeLocale } from '../i18n';
import { trackerRows, trackerHeading } from '../trackerExport';
import { loadLocalSettings } from '../userSettings';
import { dateOrderSetting, formatInstant, writtenDateLocale } from '../intlFormat';
import type { LocalNote } from '../db';
import { editedAtOf } from '../notesViewUtils';
import { scheduleOf } from '../schedule';
import { describeSchedule } from '../scheduleText';
import { keepBlankLines, renderMarkdown, renderNoteBody } from '../markdownRender';
import { vaultContent } from '../vaultFields';
import type { VaultContent } from '../vaultFields';
import { NOTE_LIGHT_BG, resolveNoteBackgroundColor, type LookColor } from '../itemStyles';
import { linkExportMarkdown } from '../linkBody';
import { NOTE_FONTS, noteFontStack, readLineSpacing, type NoteFont } from '../theme';
import { noteFontExportStack, readNoteFont } from '../noteFont';
import { contactDisplayName, contactFullName, contactInitialsFor, formatAddressLines, formatContactDate, parseContactBody, telHref, type Contact } from '../contactBody';
import { escapeHtml } from '../escapeHtml';
import { readPageNumbers } from '../pageNumbers';
import { noteDocumentCss } from './noteHtmlCss';

// ─── Printable HTML export ─────────────────────────────────────────────
//
// Pure client-side: renders the note's markdown body into a standalone
// HTML document with embedded print CSS, then hands the user a .html
// download. Nothing about this file ever hits a PrivacyNotes server.
// The markdown → HTML converter lives in markdownRender.ts and is
// shared with the Burn-After-Reading viewer.

/**
 * Build a standalone printable HTML document for one note.
 *
 * - White background, black serif body, readable line length.
 * - @media print rules so File → Print produces A4-friendly output
 *   with no browser chrome and a sensible title in the header.
 * - Embedded CSS only (no external fonts, no CDN calls) so the file
 *   works fully offline after download.
 */
/** Render a vault item's fields as a table instead of its raw JSON body. */
function renderVaultHtml(vault: VaultContent, locale?: string): string {
  let html = vault.fields.length
    ? '<table class="vault-fields">' +
      vault.fields
        .map(
          (f) =>
            `<tr><th>${escapeHtml(f.label)}</th><td${f.mono ? ' class="mono"' : ''}>${escapeHtml(f.value)}</td></tr>`,
        )
        .join('') +
      '</table>'
    : '';
  if (vault.notes) {
    html += `<div class="vault-notes"><strong>${escapeHtml(vault.notesLabel)}</strong><div class="vault-notes-body">${renderMarkdown(keepBlankLines(vault.notes), locale)}</div></div>`;
  }
  // The files are named, not carried: the page has nowhere to put them.
  if (vault.files?.length) {
    html += `<div class="vault-notes"><strong>${escapeHtml(i18n.t('shell:tagsRail.files'))}</strong><ul>${vault.files.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul></div>`;
  }
  return html;
}

/**
 * A contact as the app's detail pane draws it: one titled group per kind of
 * value (Phone, Email, Address...), each row its label and its value, in the
 * pane's order. The flat vault table put a 20-row contact into one block that
 * a print engine could only move whole, so the first page came out empty.
 * Numbers, emails and web addresses stay links, so the exported page dials
 * and mails like the app does.
 */
function renderContactHtml(title: string, c: Contact, renderLocale?: string): string {
  const t = (key: string, opts: Record<string, unknown> = {}) => i18n.t(`shell:contacts.${key}`, opts);
  const labelText = (raw: string) => (raw ? t(`labels.${raw}`, { defaultValue: raw }) : '');
  const row = (label: string, valueHtml: string) =>
    `<div class="contact-row"><dt>${escapeHtml(label)}</dt><dd dir="auto">${valueHtml}</dd></div>`;
  const link = (href: string, text: string) => `<a href="${escapeHtml(href)}">${escapeHtml(text)}</a>`;
  const web = (v: string) => (/^https?:\/\//i.test(v.trim()) ? link(v.trim(), v) : escapeHtml(v));
  const group = (heading: string, rows: string[]) =>
    rows.length === 0
      ? ''
      : `<section class="contact-group"><h2 class="contact-group-title">${escapeHtml(heading)}</h2><dl class="contact-rows">${rows.join('')}</dl></section>`;

  const locale = writtenDateLocale();
  const dateOrder = dateOrderSetting();
  const nameRows: string[] = [];
  if (c.nickname.trim()) nameRows.push(row(t('nickname'), escapeHtml(c.nickname)));
  const phonetic = [c.phonetic.first, c.phonetic.middle, c.phonetic.last].map((s) => s.trim()).filter(Boolean).join(' ');
  if (phonetic) nameRows.push(row(t('itemPhonetic'), escapeHtml(phonetic)));
  const full = contactFullName(c);
  if (full && full !== contactDisplayName(title, c)) nameRows.push(row(t('menuName'), escapeHtml(full)));
  if (c.department.trim()) nameRows.push(row(t('department'), escapeHtml(c.department)));

  let html = [
    group(t('groupPhone'), c.phones.map((p) => row(labelText(p.label), link(telHref(p.value), p.value)))),
    group(t('groupEmail'), c.emails.map((e) => row(labelText(e.label), link(`mailto:${e.value}`, e.value)))),
    group(t('groupAddress'), c.addresses.map((a) => row(labelText(a.label), escapeHtml(formatAddressLines(a).join('\n'))))),
    group(t('groupWebsite'), c.urls.map((u) => row(labelText(u.label), web(u.value)))),
    group(t('labels.profile'), c.profiles.map((p) => row(labelText(p.label), web(p.value)))),
    group(t('groupDates'), c.dates.map((d) => row(labelText(d.label), escapeHtml(formatContactDate(d.value, locale, dateOrder))))),
    group(t('groupRelated'), c.related.map((r) => row(labelText(r.label), escapeHtml(r.value)))),
    group(t('menuName'), nameRows),
  ].join('');
  if (c.notes.trim()) {
    html += `<section class="contact-group"><h2 class="contact-group-title">${escapeHtml(t('itemNote'))}</h2><div class="contact-notes" dir="auto">${renderMarkdown(keepBlankLines(c.notes), renderLocale)}</div></section>`;
  }
  // The owner's own sections, after the note as in the app. A print is an
  // export the owner asked for, so a hidden value is printed too.
  for (const sec of c.sections) {
    html += group(
      sec.title || i18n.t('auth:loginForm.customFieldsLabel'),
      sec.fields.map((f) => row(
        f.label || i18n.t('shell:vaultItem.customField'),
        escapeHtml(f.type === 'yesno' ? i18n.t(f.value === 'yes' ? 'trackers:custom.yes' : 'trackers:custom.no') : f.value),
      )),
    );
  }
  return html;
}

/** The contact's round tile for the page header: the photo, else the initials. */
function contactTileHtml(title: string, c: Contact): string {
  if (/^data:image\//.test(c.photo)) {
    return `<img class="contact-tile" src="${escapeHtml(c.photo)}" alt="" />`;
  }
  const initials = contactInitialsFor(title, c);
  return initials ? `<div class="contact-tile contact-initials" aria-hidden="true">${escapeHtml(initials)}</div>` : '';
}

/**
 * Two notes on the vault-table CSS in the stylesheet below, both learned the
 * hard way.
 *
 * The frame is drawn by the TABLE box and every line inside it is a cell's top
 * or right edge, never a bottom one. Collapsed borders put the last row's
 * bottom line half outside that row's box, and a print engine that paginates
 * drops the outside half - which is how the PDF lost the line that closes the
 * table while the same document looked right on screen.
 *
 * The `.content` prefix on those rules is load-bearing. `.content table`
 * earlier in the sheet is more specific than a bare `.vault-fields`, so
 * without it that rule keeps winning `border-collapse` and no frame appears.
 *
 * `titleOnly` keeps the title and drops the date, folder and tags, for a page
 * meant for somebody else. Tracker rows stay: they are what the entry recorded.
 */
export function buildNoteHtmlDocument(
  note: LocalNote,
  folderPath: string[] = [],
  titleOnly = false,
  noteColor?: LookColor | null,
): string {
  const title = note.title.trim() || 'Untitled';
  const vault = vaultContent(note);
  const linkMd = linkExportMarkdown(note);
  const contact = note.type === 'contact' ? parseContactBody(note.body) : null;
  const locale = activeLocale();
  const rendered = linkMd
    ? renderMarkdown(linkMd, locale)
    : contact
      ? renderContactHtml(note.title, contact, locale)
      : vault
        ? renderVaultHtml(vault, locale)
        // Drawings, canvases, and doodles render their visual UI rather than HTML text.
        : note.type === 'drawing' || note.type === 'canvas' || note.type === 'doodle'
          ? ''
          : renderMarkdown(note.body || '', locale);
  // A contact's header is the pane's hero: the tile beside the name, the job
  // and the company under it.
  const contactTile = contact ? contactTileHtml(note.title, contact) : '';
  const contactRole = contact ? [contact.jobTitle.trim(), contact.org.trim()].filter(Boolean).join(', ') : '';
  const bodyHtml = renderNoteBody(rendered, readLineSpacing());
  const tagsHtml =
    note.tags.length > 0
      ? `<div class="tags">${note.tags
          .map((t) => `<span class="tag">#${escapeHtml(t)}</span>`)
          .join('')}</div>`
      : '';
  // Where the note lived. A printed page that says only "Kyoto" loses the
  // one piece of context the sidebar was giving it for free.
  const folderHtml =
    folderPath.length > 0
      ? `<div class="note-folder">${escapeHtml(folderPath.join(' / '))}</div>`
      : '';
  // A printed journal entry without its mood, sleep and step count is
  // missing half of what the entry recorded. HTML and print are terminal
  // formats (nothing reads them back), so this is the readable rendering;
  // the machine-readable copy rides in the markdown front-matter instead.
  // The schedule under the title: an event's, or a dated note's or task
  // list's, and a journal entry's time when it has one. The day of a journal
  // entry is its title already.
  // Spec: docs/internal/specs/calendar-pillar-spec.md (step 4)
  const schedule = scheduleOf(note.trackers as Record<string, unknown> | undefined, note.type);
  const scheduleHtml = schedule && !titleOnly && (note.type !== 'journal' || schedule.time)
    ? `\n      <div class="meta schedule">${escapeHtml(describeSchedule(schedule, i18n.getFixedT(null, 'shell')))}</div>`
    : '';
  const settings = loadLocalSettings();
  const pageNumbers = readPageNumbers(settings.pageNumbers);
  const resolvedColor =
    noteColor !== undefined
      ? noteColor
      : resolveNoteBackgroundColor(note, settings.itemStyles, settings.tintNotes, settings.noteColorStyle);
  const pageBg = resolvedColor ? NOTE_LIGHT_BG[resolvedColor] : '#ffffff';
  const isTinted = pageBg !== '#ffffff';
  const trackerSettings = settings.trackerSettings;
  const rows = trackerRows(note.trackers, trackerSettings, trackerSettings.customTrackers, settings.factors);
  const trackersHtml =
    rows.length > 0
      ? `<section class="trackers">
      <h2 class="trackers-title">${escapeHtml(trackerHeading())}</h2>
      <dl class="tracker-list">${rows
        .map(
          (r) =>
            `<div class="tracker-row"><dt>${escapeHtml(r.label)}</dt><dd>${escapeHtml(r.value)}</dd></div>`,
        )
        .join('')}</dl>
    </section>`
      : '';

  const root = typeof document !== 'undefined' ? document.documentElement : null;
  const paintedFont = root?.dataset.noteFont;
  const noteFont: NoteFont = paintedFont && (NOTE_FONTS as readonly string[]).includes(paintedFont) ? (paintedFont as NoteFont) : 'sans';
  // A painted stack goes into the <style> text below. Writing every < as its
  // CSS escape means no value can end that element, whatever was painted;
  // CSS still reads the same name.
  const styleSafe = (css: string): string => css.replace(/</g, '\\3c ');
  const paintedStack = (font: NoteFont): string => styleSafe(root?.style.getPropertyValue(`--pn-font-${font}`).trim() ?? '');
  const customSans = paintedStack('sans');
  const customSerif = paintedStack('serif');
  const customMono = paintedStack('mono');
  const EMOJI_FALLBACK = '"Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji"';
  const customFont = styleSafe(root?.style.getPropertyValue('--pn-note-font-custom').trim() ?? '');
  const perNoteFont = readNoteFont(note.trackers as Record<string, unknown> | undefined);
  const bodyFontCss = perNoteFont
    ? styleSafe(noteFontExportStack(perNoteFont, paintedStack, EMOJI_FALLBACK))
    : customFont
      ? `${customFont}, ${EMOJI_FALLBACK}`
      : noteFont === 'sans'
        ? 'var(--pn-sans)'
        : `${noteFontStack(noteFont, {})}, ${EMOJI_FALLBACK}`;
  const customFontOverrides = [
    customSans ? `  .content [style*="ui-sans-serif"] { font-family: ${customSans} !important; }\n` : '',
    customSerif ? `  .content [style*="ui-serif"] { font-family: ${customSerif} !important; }\n` : '',
    customMono ? `  .content [style*="ui-monospace"] { font-family: ${customMono} !important; }\n` : '',
  ].join('');

  return `<!doctype html>
<html lang="${escapeHtml(locale)}"${isTinted ? ` data-page-bg="${pageBg}"` : ''}>
<head>
<meta charset="utf-8" />
<!-- This document leaves every policy the app runs under: the print view is
     a webview with a null base URL, and an exported file opens from file://
     in whatever browser the reader has. It is self-contained by
     construction - the images it shows are already inlined - so nothing it
     needs is a fetch, and a note that names a remote host must not turn a
     print into a call to it. default-src covers neither where a form sends
     nor what a base element points at, so both are named. -->
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
${noteDocumentCss({ bodyFontCss, pageBg, isTinted, customFontOverrides, pageNumbers })}
</style>
</head>
<body>
  <div class="page">
    <header class="note-head${contactTile ? ' has-tile' : ''}">${contactTile}<div class="note-head-text">
      <h1 class="note-title" dir="auto">${escapeHtml(title)}</h1>${scheduleHtml}${contactRole ? `
      <div class="contact-role" dir="auto">${escapeHtml(contactRole)}</div>` : ''}${titleOnly ? '' : `
      <div class="meta">${escapeHtml(formatInstant(editedAtOf(note), 'dateTime'))}</div>
      ${folderHtml}
      ${tagsHtml}`}
    </div></header>
    ${trackersHtml}
    <article class="content">
${bodyHtml}
    </article>
  </div>
</body>
</html>
`;
}
