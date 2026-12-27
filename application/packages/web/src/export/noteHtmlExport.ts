import type JSZip from 'jszip';
import { readingNote } from '../tasks/readableTask';
import { bytesToBase64 } from '@notes/shared';
import type { View } from '../views';
import { loadLocalSettings } from '../userSettings';
import type { LocalNote } from '../db';
import { toLocalIso } from '../notesViewUtils';
import { prepareRender, inlineSameOriginImages, inlineRenderedFavicons } from '../markdownRender';
import { folderNamePath, type FolderDef } from '../folders';
import { NOTE_LIGHT_BG, resolveNoteBackgroundColor, type ItemStyles, type NoteColorStyle } from '../itemStyles';
import { slugify, zipEntryStems } from '../exportNames';
import { allowedImageSource } from '../markdownFolder/assetSource';
import { isSameOriginPath } from '../sameOriginPath';
import { parseContactBody } from '../contactBody';
import { readPageNumbers } from '../pageNumbers';
import { type ImageStore, type AttachmentStore, type MissingBlob, sniffImageMime, resolveBodyImages } from './blobs';
import type { SaveSignal } from '../saveFile';
import { saveBulkBlob, type ExportStep, type BulkExportResult } from './save';
import { calendarFileForBackup } from './formats';
import { buildNoteHtmlDocument } from './noteHtml';

/**
 * One note as an HTML file or a picture, and the HTML zip of many. Print
 * (./print) uses the same prepared document.
 */

/**
 * Put a contact's photo into its body as a data URI, so the page carries it.
 * A stored photo already is one by now, because `resolveBodyImages` rewrites
 * every `pn:img/` ref; the seeded contact's is a file the app serves. A photo
 * that cannot be read is left alone and the initials stand in for it.
 */
async function inlineContactPhoto(note: LocalNote, body: string): Promise<string> {
  if (note.type !== 'contact') return body;
  const photo = parseContactBody(body).photo;
  if (!photo || !isSameOriginPath(photo) || !allowedImageSource(photo)) return body;
  try {
    const res = await fetch(photo);
    if (!res.ok) return body;
    const bytes = new Uint8Array(await res.arrayBuffer());
    const raw = JSON.parse(body) as Record<string, unknown>;
    raw.photo = `data:${sniffImageMime(bytes)};base64,${bytesToBase64(bytes)}`;
    return JSON.stringify(raw);
  } catch {
    return body;
  }
}

export interface NoteExportColorSettings {
  itemStyles: ItemStyles;
  tintNotes: boolean;
  noteColorStyle: NoteColorStyle;
}

/** Shared HTML document assembly for HTML, image (.png/.jpg), and print/PDF exports. */
export async function prepareSingleNoteHtml(
  note: LocalNote,
  imageStore?: ImageStore | null,
  folders: FolderDef[] = [],
  attachmentStore?: AttachmentStore | null,
  titleOnly = false,
  colorSettings?: NoteExportColorSettings,
  includeTrackers = true,
): Promise<{ html: string; missing: MissingBlob[]; pageBg: string; localSettings: ReturnType<typeof loadLocalSettings> }> {
  note = readingNote(note);
  const resolved = await resolveBodyImages(note.body, imageStore, attachmentStore);
  // Fetch and inline any remaining same-origin image paths
  // (e.g. /onboarding/japan.jpg) so the document is self-contained.
  const body = await inlineContactPhoto(note, await inlineSameOriginImages(resolved.body));
  // KaTeX and lowlight are fetched on demand, only for a body that needs them.
  await prepareRender(body);
  const localSettings = loadLocalSettings();
  const resolvedColor = colorSettings
    ? resolveNoteBackgroundColor(note, colorSettings.itemStyles, colorSettings.tintNotes, colorSettings.noteColorStyle)
    : resolveNoteBackgroundColor(note, localSettings.itemStyles, localSettings.tintNotes, localSettings.noteColorStyle);
  let html = buildNoteHtmlDocument({ ...note, body }, folderNamePath(folders, note.folderId), titleOnly, resolvedColor, includeTrackers);
  // Inline favicon images so the document works fully offline.
  html = await inlineRenderedFavicons(html);
  const pageBg = resolvedColor ? NOTE_LIGHT_BG[resolvedColor] : '#ffffff';
  return { html, missing: resolved.missing, pageBg, localSettings };
}

/**
 * Export a single note as self-contained .html with images embedded
 * as data URIs. Returns the pictures it could not read, which stay
 * pn: references in the file.
 */
export async function exportSingleHtml(
  note: LocalNote,
  imageStore?: ImageStore | null,
  folders: FolderDef[] = [],
  attachmentStore?: AttachmentStore | null,
  colorSettings?: NoteExportColorSettings,
  titleOnly = false,
  includeTrackers = true,
): Promise<MissingBlob[]> {
  const { html, missing } = await prepareSingleNoteHtml(
    note, imageStore, folders, attachmentStore, titleOnly, colorSettings, includeTrackers,
  );
  const { cancelled } = await saveBulkBlob(
    new Blob([html], { type: 'text/html;charset=utf-8' }),
    `${slugify(note.title)}.html`
  );
  return cancelled ? [] : missing;
}

/**
 * Export a single note as a `.png` or `.jpg` image using the same 1:1 visual
 * HTML document as HTML and print/PDF export. `titleOnly` keeps the title and
 * leaves out date, folder, and tags. Loads `exportImage.ts` (and SnapDOM)
 * lazily on demand so neither enters the boot path or the base export chunk.
 */
export async function exportSingleImage(
  note: LocalNote,
  format: import('../exportImage').NoteImageExportFormat,
  imageStore?: ImageStore | null,
  folders: FolderDef[] = [],
  attachmentStore?: AttachmentStore | null,
  titleOnly = false,
  colorSettings?: NoteExportColorSettings,
  includeTrackers = true,
): Promise<MissingBlob[]> {
  const { html, missing, pageBg } = await prepareSingleNoteHtml(
    note, imageStore, folders, attachmentStore, titleOnly, colorSettings, includeTrackers,
  );
  const { renderHtmlToImageBlob } = await import('../exportImage');
  const blob = await renderHtmlToImageBlob(html, format, pageBg);
  const { cancelled } = await saveBulkBlob(blob, `${slugify(note.title)}.${format}`);
  return cancelled ? [] : missing;
}

/**
 * Export a single note as a Word (`.docx`) document using the same standalone
 * HTML pipeline as HTML, image, and print/PDF export. Loads `exportDocx.ts`
 * (and `docx` / `docx/html`) lazily on demand so neither enters the boot path
 * or the base export chunk.
 */
export async function exportSingleDocx(
  note: LocalNote,
  imageStore?: ImageStore | null,
  folders: FolderDef[] = [],
  attachmentStore?: AttachmentStore | null,
  titleOnly = false,
  colorSettings?: NoteExportColorSettings,
  includeTrackers = true,
): Promise<MissingBlob[]> {
  const { html, missing, pageBg, localSettings } = await prepareSingleNoteHtml(
    note, imageStore, folders, attachmentStore, titleOnly, colorSettings, includeTrackers,
  );
  const { renderHtmlToDocxBlob } = await import('../exportDocx');
  const blob = await renderHtmlToDocxBlob(html, {
    title: note.title,
    pageBg,
    pageNumbers: readPageNumbers(localSettings.pageNumbers),
  });
  const { cancelled } = await saveBulkBlob(blob, `${slugify(note.title)}.docx`);
  return cancelled ? [] : missing;
}

type NoteZipArgs = [
  notes: LocalNote[],
  imageStore?: ImageStore | null,
  folders?: FolderDef[],
  onProgress?: (at: ExportStep) => void,
  attachmentStore?: AttachmentStore | null,
  signal?: SaveSignal,
  fileStem?: string,
  colorSettings?: NoteExportColorSettings,
  protectedViews?: readonly View[],
];

/**
 * Bulk HTML export: one self-contained .html per note, zipped, laid out like
 * the single-note export, with images embedded as data URIs so it works
 * offline. Returns each picture it could not read, once however many notes
 * show it.
 */
export async function exportAllHtmlZip(...args: NoteZipArgs): Promise<BulkExportResult> {
  const { default: JSZip } = await import('jszip');
  return exportNoteZip(new JSZip(), args);
}

/**
 * Bulk Word (`.docx`) archive: one self-contained `.docx` per note, zipped.
 * Reuses the exact HTML/print assembly pipeline and loads `exportDocx.ts`
 * lazily on demand.
 */
export async function exportAllDocxZip(...args: NoteZipArgs): Promise<BulkExportResult> {
  const [{ default: JSZip }, { renderHtmlToDocxBytes }] = await Promise.all([
    import('jszip'),
    import('../exportDocx'),
  ]);
  return exportNoteZip(new JSZip(), args, renderHtmlToDocxBytes);
}

async function exportNoteZip(
  zip: JSZip,
  args: NoteZipArgs,
  renderDocx?: typeof import('../exportDocx').renderHtmlToDocxBytes,
): Promise<BulkExportResult> {
  const [
    source, imageStore, folders = [], onProgress, attachmentStore, signal,
    fileStem = 'privacynotes-backup', colorSettings, protectedViews,
  ] = args;
  // Drawings, canvases, and doodles export as images/SVG/JSON from their ShareMenu;
  // encrypted full backup preserves every item cleanly.
  const notes = source.filter((n) => n.type !== 'drawing' && n.type !== 'canvas' && n.type !== 'doodle' && n.type !== 'template').map(readingNote);
  const stems = zipEntryStems(notes);
  const missing = new Map<string, MissingBlob>();
  const localSettings = renderDocx ? loadLocalSettings() : undefined;
  const pageNumbers = localSettings && readPageNumbers(localSettings.pageNumbers);
  const colors = colorSettings ?? localSettings;
  const format = renderDocx ? 'docx' : 'html';
  for (const [i, note] of notes.entries()) {
    signal?.throwIfAborted();
    onProgress?.({ step: 'notes', done: i + 1, total: notes.length });
    const filename = `${stems[i]!}.${format}`;

    const resolved = await resolveBodyImages(note.body, imageStore, attachmentStore);
    for (const gap of resolved.missing) if (!missing.has(gap.id)) missing.set(gap.id, gap);
    const body = await inlineContactPhoto(note, await inlineSameOriginImages(resolved.body));
    await prepareRender(body);
    const noteColor = colors
      ? resolveNoteBackgroundColor(note, colors.itemStyles, colors.tintNotes, colors.noteColorStyle)
      : undefined;
    let noteHtml = buildNoteHtmlDocument({ ...note, body }, folderNamePath(folders, note.folderId), false, noteColor);
    noteHtml = await inlineRenderedFavicons(noteHtml);
    if (renderDocx) {
      const pageBg = noteColor ? NOTE_LIGHT_BG[noteColor] : '#ffffff';
      zip.file(filename, await renderDocx(noteHtml, { title: note.title, pageBg, pageNumbers }));
    } else {
      zip.file(filename, noteHtml);
    }
  }
  const calendar = await calendarFileForBackup(notes, protectedViews);
  if (calendar) zip.file('calendar.ics', calendar);
  onProgress?.({ step: 'zip' });
  const blob = await zip.generateAsync({ type: 'blob' });
  signal?.throwIfAborted();
  const stamp = toLocalIso(new Date());
  return { missing: [...missing.values()], ...(await saveBulkBlob(blob, `${fileStem}-${stamp}-${format}.zip`, signal)) };
}
