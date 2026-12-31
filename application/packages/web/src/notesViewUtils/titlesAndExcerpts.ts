import { isStandaloneType } from '../tasks/standaloneType';
import { taskTextOf } from '../tasks/standaloneProjection';
import { clipGraphemes } from '../clipText';
import type { LocalNote } from '../db';
import { isMarkdownEditorType } from '../noteTypes';
import i18n from '../i18n';
import { linkDomain, parseLinkBody } from '../linkBody';
import { contactDisplayName, contactSecondLine, parseContactBody } from '../contactBody';
import { parseScene, sceneText } from '../drawing/scene';
import { canvasText } from '../canvas/doc';
import { isDelimiterRow, isTableMarker } from '../tableDelimiterRow';
import { attachmentLinks } from '../fileNames';
import { withoutDoodleData } from '../doodle/doodleFence';
import { identitySubtitle, parseIdentityBody } from '../identityBody';
import { parseWifiBody } from '../wifiBody';
import { parsePersonaBody, personaSubtitle } from '../personaBody';
import { parseCustomBody, vendorHost } from '../customBody';
import { customPresetBadgeKey } from '../customPresets';
import { FENCE_LINE, fileCount, firstBodyLine, imageExcerpt, previewLines, stripToPlainText } from './previewText';

/**
 * The title a note's own content spells, or '' when it spells none.
 *
 * Split from `deriveDisplayTitle` because the two answers are used for
 * opposite purposes and only one of them may ever be a placeholder. NotesView
 * COMMITS this value into the note's `title` field when the user leaves an
 * untitled note, and syncs it, so a placeholder returned here becomes the
 * user's own data on every device. Return nothing rather than a stand-in, and
 * let the caller that renders supply the stand-in.
 */
export function deriveTitleFromContent(n: LocalNote): string {
  const t = (n.title ?? '').trim();
  if (t) return t;
  // Templates carry an explicit name (or render "Untitled template") and must
  // not commit a first metadata/token line like "Date: {{date}}" as their title.
  if (n.type === 'template' || isStandaloneType(n.type)) return '';
  // Bookmarks: the domain IS the default name.
  if (n.type === 'link') return linkDomain(parseLinkBody(n.body).url);
  // Contacts: the name the fields spell, else the company, else an address.
  if (n.type === 'contact') return contactDisplayName('', parseContactBody(n.body));
  // Every other structured body derives none. A vault item's is JSON, and a
  // type this build does not know holds a body it cannot read; the first line
  // of either is not a title in any language.
  if (hasStructuredBody(n.type)) return '';
  return clipGraphemes(firstBodyLine(n.body), 80);
}

// Title shown in the notes-list row: what the content spells, else the
// stand-in for that note type. Every stand-in is translated, so a row in a
// Portuguese list does not read "Unnamed contact". A note behind a closed
// gate (`gated`) is named by its stored title alone: a name its content
// spells - a contact's email or number, a bookmark's domain, a first line -
// is content the gate keeps, so the stand-in takes its place.
export function deriveDisplayTitle(n: LocalNote, gated = false): string {
  const derived = gated ? (n.title ?? '').trim() : deriveTitleFromContent(n);
  if (derived) return derived;
  if (n.type === 'contact') return i18n.t('shell:contacts.unnamed');
  if (n.type === 'login') return i18n.t('shell:vaultItem.untitledLogin');
  if (n.type === 'card') return i18n.t('shell:vaultItem.untitledCard');
  if (n.type === 'ssh-key') return i18n.t('shell:vaultItem.untitledKey');
  if (n.type === 'identity') return i18n.t('shell:vaultItem.untitledIdentity');
  if (n.type === 'wifi') return i18n.t('shell:vaultItem.untitledWifi');
  if (n.type === 'persona') return i18n.t('shell:vaultItem.untitledPersona');
  if (n.type === 'custom') return i18n.t('shell:vaultItem.untitledCustom');
  if (n.type === 'template') return i18n.t('notes:templates.untitled');
  return i18n.t('common:state.untitled');
}

/**
 * The row's second line when the note's own content spells none: the word for
 * what that type has nothing of.
 *
 * A CONTACT is given nothing at all. That line carries a number, a company or
 * an email, and a contact with none of those still has its name on the line
 * above it, so a label there is the row calling a named person empty.
 */
export function emptyExcerptLabel(n: LocalNote): string {
  if (n.type === 'file') return i18n.t('shell:fileTypes.file');
  if (n.type === 'login' || n.type === 'card' || n.type === 'ssh-key' || n.type === 'identity' || n.type === 'wifi' || n.type === 'persona' || n.type === 'custom' || n.type === 'link') return i18n.t('notes:noteRow.empty');
  // Visual items (drawing, canvas, doodle) have non-text graphical content;
  // standalone tasks and lists are complete with a title alone.
  if (n.type === 'contact' || n.type === 'drawing' || n.type === 'canvas' || n.type === 'doodle' || isStandaloneType(n.type)) return '';
  return i18n.t('notes:noteRow.noContent');
}

/**
 * Whether a note's body is anything but markdown: the JSON document of a form,
 * or the body of a type this build does not know, which it can neither parse
 * nor safely rewrite. The answer is "not a markdown pillar", so an unknown
 * type is structured by construction, and every pass that skips a structured
 * body skips it too.
 *
 * The editor pane, the note-link retarget, the body flush into React state,
 * the derived-title commit and the title derivation all ask this. Each once
 * carried its own copy of the list, which is how the contacts pillar came to
 * be missing from three of them (GitHub #305). One list, one answer.
 */
export function hasStructuredBody(type: string | undefined): boolean {
  return !isMarkdownEditorType(type);
}

/**
 * True when the stored title is only the name the list prints for that note
 * anyway: "Unnamed contact", "Untitled login", a bookmark's own domain.
 *
 * Those are placeholders, not names. A stored one is not empty, and every step
 * that fills a title in - the contact form on Done, the login form on URL blur
 * - only fills an empty one, so a stored placeholder freezes the field for
 * good: a contact kept "Unnamed contact" after its owner typed a real name
 * (GitHub #305). Clearing one changes nothing on screen, because the same word
 * comes back from `deriveDisplayTitle`, and it hands the field back to the form.
 *
 * The strings are matched in English whatever language the app is in, because
 * they are what the versions that stored them wrote. They are history, not the
 * stand-ins the list prints today, and they cannot change.
 */
export function isPlaceholderTitle(n: LocalNote): boolean {
  const t = (n.title ?? '').trim();
  if (!t) return false;
  if (n.type === 'link') {
    // A bookmark domain never contains whitespace and always contains a dot (or localhost).
    if (/\s/.test(t) || (!t.includes('.') && t !== 'localhost')) return false;
    return t === linkDomain(parseLinkBody(n.body).url);
  }
  if (n.type === 'contact') return t === 'Unnamed contact';
  if (n.type === 'login') return t === 'Untitled login';
  if (n.type === 'card') return t === 'Untitled card';
  if (n.type === 'ssh-key') return t === 'Untitled key';
  if (n.type === 'identity') return t === 'Untitled identity';
  if (n.type === 'wifi') return t === 'Untitled Wi-Fi';
  if (n.type === 'persona') return t === 'Untitled persona';
  if (n.type === 'custom') return t === 'Untitled custom item';
  return false;
}

/**
 * The name a `[[note-link]]` can name, or '' for a note that has none.
 *
 * This is `deriveDisplayTitle` MINUS its placeholders, and the difference is
 * the point. "Untitled", "Untitled login" and friends are what the list prints
 * when there is nothing to print; they are not names, and offering them in the
 * `[[` menu would let two unrelated notes answer to the same link.
 *
 * A BOOKMARK is why this function exists rather than a `.title` read. A
 * bookmark stores an EMPTY title when the user gave no name, and shows its
 * domain instead - decided at render time so an edited URL can never leave a
 * stale name behind. So the
 * app calls it "github.com" everywhere while its stored title is '', and a
 * `.title` read made it unlinkable and unresolvable: it never appeared in the
 * autocomplete, and `[[github.com]]` typed by hand offered to create a note.
 * The domain is a real name here - it is derived from the URL, not from prose
 * - which is what separates it from a plain note's first body line.
 *
 * Used by every note-link surface: the autocomplete list, resolution, and the
 * rename pass. They must agree, so they read this. Spec: packages/web/src/noteLinks.ts
 *
 * A bookmark behind a closed gate (`gated`) offers its stored title alone:
 * its domain is content the gate keeps.
 */
export function noteLinkName(n: LocalNote, gated: boolean): string {
  if (isStandaloneType(n.type)) return '';
  const t = (n.title ?? '').trim();
  if (t) return t;
  if (n.type === 'link' && !gated) return linkDomain(parseLinkBody(n.body).url);
  return '';
}

/**
 * Map a file's MIME type to a short, friendly type word (PDF, Image,
 * Audio, ...). Single source of truth for the file type word, shared by the
 * note excerpt (NoteCard) and the Files view (FilesList). The size is NOT part
 * of it - that lives on the row's meta line, in one measure, for every pillar.
 */
export function mimeToLabel(mime: string): string {
  const m = (mime || '').toLowerCase();
  if (m.startsWith('audio/')) return i18n.t('shell:fileTypes.audio');
  if (m.startsWith('video/')) return i18n.t('shell:fileTypes.video');
  if (m.startsWith('image/')) return i18n.t('shell:fileTypes.image');
  if (m.includes('pdf')) return i18n.t('shell:fileTypes.pdf');
  if (m === 'message/rfc822') return i18n.t('shell:fileTypes.email');
  if (m.includes('zip') || m.includes('compress') || m.includes('archive')) return i18n.t('shell:fileTypes.archive');
  if (m.includes('document') || m.includes('word') || m === 'text/rtf' || m === 'application/rtf') return i18n.t('shell:fileTypes.document');
  if (m.includes('sheet') || m.includes('excel')) return i18n.t('shell:fileTypes.spreadsheet');
  return i18n.t('shell:fileTypes.file');
}

/** Lines and characters a long preview takes from the body. The clamps in
 *  index.css (`.pn-preview-long`) decide how many of them a row or tile shows. */
const LONG_EXCERPT_LINES = 8;
const LONG_EXCERPT_CHARS = 400;

/**
 * The preview text under a row's title. `long` is the "Longer preview text"
 * list preference: a note then gives its first body lines, joined by line
 * breaks, instead of one line cut at 80 characters. Other types have one
 * natural second line (a username, a URL) and ignore it.
 */
export function deriveExcerpt(n: LocalNote & { sharedFileMime?: string }, long = false): string {
  if (isStandaloneType(n.type)) return stripToPlainText(taskTextOf(n)).slice(0, long ? 400 : 140);
  // File-type notes - show file count + friendly type.
  if (n.type === 'file') {
    if (n.sharedFileMime) return mimeToLabel(n.sharedFileMime);
    const count = fileCount(n.body);
    if (count === 1) {
      // Type only. The size used to be appended here ("Image, 429.6 KB"), which
      // made a single-file row read differently from every other row in the
      // same list: its size sat in the excerpt while a note-with-attachments
      // showed one on the meta line, and the two were not even the same
      // measure - this one is the raw upload size, that one is storage cost.
      // The meta line is now the single place a size appears.
      // Extract mime from the single link: [name|size|mime](pn:file/...)
      const mime = attachmentLinks(n.body, { acrossLines: true, anyId: true })[0]?.mime;
      return mimeToLabel((mime?.trim() || '').toLowerCase());
    }
    return i18n.t('shell:noteRow.files', { count });
  }
  if (n.type === 'login') {
    try {
      const data = JSON.parse(n.body);
      const user = typeof data.username === 'string' ? data.username : '';
      return user || i18n.t('shell:noteRow.noUsername');
    } catch { return ''; }
  }
  // Bookmarks: the full URL is the sub-line (named row shows where it goes,
  // unnamed row shows the domain as title and the URL here).
  if (n.type === 'link') {
    return parseLinkBody(n.body).url;
  }
  // Contacts: the first number, else the company, else the first email.
  if (n.type === 'contact') {
    return contactSecondLine(parseContactBody(n.body));
  }
  if (n.type === 'card') {
    try {
      const data = JSON.parse(n.body);
      return typeof data.cardholderName === 'string' && data.cardholderName
        ? data.cardholderName
        : i18n.t('shell:noteRow.noCardholder');
    } catch { return ''; }
  }
  if (n.type === 'ssh-key') {
    try {
      const data = JSON.parse(n.body);
      const host = typeof data.host === 'string' ? data.host : '';
      const label = typeof data.label === 'string' ? data.label : '';
      return host || label || i18n.t('shell:noteRow.noLabel');
    } catch { return ''; }
  }
  if (n.type === 'identity') {
    return identitySubtitle(parseIdentityBody(n.body), n.title ?? '');
  }
  if (n.type === 'wifi') {
    const w = parseWifiBody(n.body);
    const sec = w.security === 'none' ? i18n.t('common:wifiForm.securityNone') : w.security;
    return [w.ssid, sec].filter(Boolean).join(' · ');
  }
  if (n.type === 'persona') {
    return personaSubtitle(parsePersonaBody(n.body), n.title ?? '');
  }
  if (n.type === 'custom') {
    const c = parseCustomBody(n.body);
    const badge = i18n.t(customPresetBadgeKey(c.preset));
    const host = vendorHost(c.website);
    return host ? `${badge} · ${host}` : badge;
  }
  // Drawings: the words of its text boxes, never the scene JSON.
  if (n.type === 'drawing') {
    const scene = parseScene(n.body);
    const lines = scene ? sceneText(scene).split('\n') : [];
    return long ? clipGraphemes(lines.slice(0, LONG_EXCERPT_LINES).join('\n'), LONG_EXCERPT_CHARS) : clipGraphemes((lines[0] ?? ''), 80);
  }
  if (n.type === 'canvas') {
    const lines = canvasText(n.body).split('\n').filter(Boolean);
    return long ? clipGraphemes(lines.slice(0, LONG_EXCERPT_LINES).join('\n'), LONG_EXCERPT_CHARS) : clipGraphemes((lines[0] ?? ''), 80);
  }
  if (hasStructuredBody(n.type)) return '';
  const explicitTitle = (n.title ?? '').trim();
  // The literal stays English on purpose: it matches a title an IMPORTER wrote
  // (the Evernote one names an untitled note that), not a stand-in this file
  // produces. Nothing here writes it any more - `deriveTitleFromContent` never
  // returns a stand-in, and the display stand-ins are translated.
  // Without a real title the first line IS the displayed title, so it is
  // skipped here rather than said twice.
  let skipped = !!explicitTitle && explicitTitle !== 'Untitled';
  // A title that is the first line (saved from it on leaving an untitled
  // note, as `deriveTitleFromContent` cuts it) skips that line too (#1262).
  let echo = skipped ? explicitTitle : '';
  const lines: string[] = [];
  for (const line of previewLines(withoutDoodleData(n.body))) {
    const t = line.trim();
    // A table's dash row and its marker lines say nothing, and with column
    // widths the dash row can run to dozens of dashes.
    if (!t || FENCE_LINE.test(t) || isDelimiterRow(t) || isTableMarker(t) || /^\|(?:\s*\|)+$/.test(t)) continue;
    if (!skipped) {
      skipped = true;
      continue;
    }
    const c = stripToPlainText(t);
    if (!c) continue;
    if (echo) {
      const same = clipGraphemes(c, 80).trim() === echo;
      echo = '';
      if (same) continue;
    }
    if (!long) return clipGraphemes(c, 80);
    lines.push(c);
    if (lines.length >= LONG_EXCERPT_LINES) break;
  }
  if (lines.length) return clipGraphemes(lines.join('\n'), LONG_EXCERPT_CHARS);
  return imageExcerpt(n.body);
}
