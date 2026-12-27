import type JSZip from 'jszip';
import i18n from '../i18n';
import { escapeMarkdownText } from '../markdownEscape';
import { mimeFromExtOrBytes } from './blobImport';
import type { FileKeys } from './fileRefs';
import { escapeTypedTags, formatMarkdownLinkTarget, isUnsafeUrl } from './importHelpers';
import { findZipEntry } from './officeCommon';
import { markdownCodeSpan, splitMarkText } from './standardNotesSuper';
import type { ImportBlob } from './types';
import { zipEntryMedia } from './zipEntry';

export const msg = (key: string, options: Record<string, unknown> = {}): string =>
  i18n.t(`importLog:documents.${key}`, options);

export const MONO_FONT_RE = /\b(courier|consolas|menlo|monaco|mono|code|fixedsys|lucida console|inconsolata|hack|dejavu sans mono|liberation mono)\b/i;

export interface InlineMarks {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  sup?: boolean;
  sub?: boolean;
  color?: string | null;
  highlight?: { name: string; value: string | null } | null;
}

export interface DocStats {
  docCount: number;
  formattedDocs: number;
  tableCount: number;
  imageCount: number;
  checklistDocs: number;
  tooLargeMedia: number;
  skippedLegacyDoc: number;
  skippedEncrypted: number;
  unsupportedCells: number;
  /** Files a cap left part of, named in the import log. */
  leftOut: string[];
}

export interface DocOutput {
  body: string;
  createdAt: string;
  updatedAt: string;
  hadFormatting: boolean;
  tableCount: number;
  hadChecklist: boolean;
  /** `MAX_ODT_COL_REPEAT` left repeated table cells of this file out; the import says so. */
  truncated?: true;
}

/* ------------------------------------------------------------------ */
/* Shared inline formatting helpers                                    */
/* ------------------------------------------------------------------ */

/** Wrap non-whitespace core of `text` with `open`/`close`, keeping boundary spaces outside. */
function wrapInline(text: string, open: string, close: string): string {
  const [lead, core, trail] = splitMarkText(text);
  return core ? `${lead}${open}${core}${close}${trail}` : text;
}

/** Render plain run text into Markdown with the active inline marks. */
export function formatInlineRun(raw: string, marks: InlineMarks, inTableCell: boolean): string {
  if (!raw) return '';
  if (marks.code) {
    const trimmed = raw.replace(/\r\n?|\n/g, ' ');
    const safe = inTableCell ? trimmed.split('|').join('\\|') : trimmed;
    const [lead, core, trail] = splitMarkText(safe);
    return core ? lead + markdownCodeSpan(core) + trail : safe;
  }

  let text = escapeTypedTags(escapeMarkdownText(raw));
  if (inTableCell) {
    text = text.replace(/\r\n?|\n/g, '<br>');
  }

  if (marks.strike) text = wrapInline(text, '~~', '~~');
  if (marks.bold) text = wrapInline(text, '**', '**');
  if (marks.italic) text = wrapInline(text, '*', '*');
  if (marks.underline) text = wrapInline(text, '<u>', '</u>');
  if (marks.sup) text = wrapInline(text, '<sup>', '</sup>');
  if (marks.sub) text = wrapInline(text, '<sub>', '</sub>');
  if (marks.color) {
    text = wrapInline(text, `<span style="color: ${marks.color}">`, '</span>');
  }
  if (marks.highlight) {
    text = marks.highlight.value
      ? wrapInline(text, `<mark style="background-color: ${marks.highlight.value}">`, '</mark>')
      : wrapInline(text, '==', '==');
  }
  return text;
}

export function formatLink(label: string, href: string): string {
  const cleanHref = href.trim();
  if (!cleanHref || isUnsafeUrl(cleanHref) || !/^(?:https?:|mailto:|tel:)/i.test(cleanHref)) {
    return label;
  }
  const safeHref = formatMarkdownLinkTarget(cleanHref);
  const trimmedLabel = label.trim();
  if (!trimmedLabel) return `<${safeHref}>`;
  return `[${trimmedLabel}](${safeHref})`;
}

export function collapseBlankLines(text: string): string {
  return text.replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
}

export function applyAlignment(line: string, align: 'center' | 'right' | 'justify' | null): string {
  if (!align || !line.trim()) return line;
  return `<p style="text-align: ${align}">${line}</p>`;
}

export function documentImages(zip: JSZip, keys: FileKeys, blobs: Map<string, ImportBlob>, stats: DocStats) {
  // Inner documents can each own a different word/media/image1.png.
  const prefix = keys.size;
  const seen = new Map<string, string | null>();
  const counted = new Set<string>();
  return async (path: string, rId?: string): Promise<string | null> => {
    const entry = findZipEntry(zip, path);
    if (!entry) return null;
    let key = seen.get(entry.name);
    if (key === undefined) {
      const data = await zipEntryMedia(entry);
      key = data ? keys.keyOf(`${prefix}/${entry.name}`) : null;
      if (data && key) {
        const name = path.split('/').pop() ?? 'image.png';
        blobs.set(key, { data, mime: mimeFromExtOrBytes(name, data), name });
      }
      seen.set(entry.name, key);
    }
    // Word reports one image per relationship, Writer one per placement.
    if (rId === undefined || !counted.has(rId)) {
      if (rId !== undefined) counted.add(rId);
      if (key) stats.imageCount++;
      else stats.tooLargeMedia++;
    }
    return key;
  };
}
