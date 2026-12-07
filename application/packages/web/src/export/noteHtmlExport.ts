import { bytesToBase64 } from '@notes/shared';
import { loadLocalSettings } from '../userSettings';
import type { LocalNote } from '../db';
import { toLocalIso } from '../notesViewUtils';
import { prepareRender, inlineSameOriginImages, inlineRenderedFavicons } from '../markdownRender';
import { folderNamePath, type FolderDef } from '../folders';
import { NOTE_LIGHT_BG, resolveNoteBackgroundColor, type ItemStyles, type NoteColorStyle } from '../itemStyles';
import { slugify, zipEntryStems } from '../exportNames';
import { isSameOriginPath } from '../sameOriginPath';
import { parseContactBody } from '../contactBody';
import { readPageNumbers } from '../pageNumbers';
import { type ImageStore, type AttachmentStore, type MissingBlob, sniffImageMime, resolveBodyImages } from './blobs';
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
  if (!photo || !isSameOriginPath(photo)) return body;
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
): Promise<{ html: string; missing: MissingBlob[]; pageBg: string; localSettings: ReturnType<typeof loadLocalSettings> }> {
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
  let html = buildNoteHtmlDocument({ ...note, body }, folderNamePath(folders, note.folderId), titleOnly, resolvedColor);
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
): Promise<MissingBlob[]> {
  const { html, missing } = await prepareSingleNoteHtml(
    note, imageStore, folders, attachmentStore, titleOnly, colorSettings,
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
): Promise<MissingBlob[]> {
  const { html, missing, pageBg } = await prepareSingleNoteHtml(
    note, imageStore, folders, attachmentStore, titleOnly, colorSettings,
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
): Promise<MissingBlob[]> {
  const { html, missing, pageBg, localSettings } = await prepareSingleNoteHtml(
    note, imageStore, folders, attachmentStore, titleOnly, colorSettings,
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

/**
 * Bulk HTML export: one self-contained .html per note, zipped.
 * Each file is identical in layout to the single-note export -
 * white page, serif body, embedded print CSS, no external calls.
 */
/**
 * Bulk HTML zip. Images are embedded as data URIs in each .html file
 * so every file is self-contained and works offline. Returns each picture
 * it could not read, once however many notes show it.
 */
export async function exportAllHtmlZip(
  notes: LocalNote[],
  imageStore?: ImageStore | null,
  folders: FolderDef[] = [],
  onProgress?: (at: ExportStep) => void,
  attachmentStore?: AttachmentStore | null,
  signal?: AbortSignal,
  fileStem = 'privacynotes-backup',
  colorSettings?: NoteExportColorSettings,
): Promise<BulkExportResult> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  // Drawings, canvases, and doodles export as images/SVG/JSON from their ShareMenu;
  // encrypted full backup preserves every item cleanly.
  notes = notes.filter((n) => n.type !== 'drawing' && n.type !== 'canvas' && n.type !== 'doodle' && n.type !== 'template');
  const stems = zipEntryStems(notes);
  const missing = new Map<string, MissingBlob>();
  for (const [i, note] of notes.entries()) {
    signal?.throwIfAborted();
    onProgress?.({ step: 'notes', done: i + 1, total: notes.length });
    const filename = `${stems[i]!}.html`;

    const resolved = await resolveBodyImages(note.body, imageStore, attachmentStore);
    for (const gap of resolved.missing) if (!missing.has(gap.id)) missing.set(gap.id, gap);
    let body = await inlineContactPhoto(note, await inlineSameOriginImages(resolved.body));
    await prepareRender(body);
    const noteColor = colorSettings
      ? resolveNoteBackgroundColor(note, colorSettings.itemStyles, colorSettings.tintNotes, colorSettings.noteColorStyle)
      : undefined;
    let noteHtml = buildNoteHtmlDocument({ ...note, body }, folderNamePath(folders, note.folderId), false, noteColor);
    noteHtml = await inlineRenderedFavicons(noteHtml);
    zip.file(filename, noteHtml);
  }
  const calendar = await calendarFileForBackup(notes);
  if (calendar) zip.file('calendar.ics', calendar);
  onProgress?.({ step: 'zip' });
  const blob = await zip.generateAsync({ type: 'blob' });
  signal?.throwIfAborted();
  const stamp = toLocalIso(new Date());
  return { missing: [...missing.values()], ...(await saveBulkBlob(blob, `${fileStem}-${stamp}-html.zip`)) };
}

/**
 * Bulk Word (`.docx`) archive: one self-contained `.docx` per note, zipped.
 * Reuses the exact HTML/print assembly pipeline and loads `exportDocx.ts`
 * lazily on demand.
 */
export async function exportAllDocxZip(
  notes: LocalNote[],
  imageStore?: ImageStore | null,
  folders: FolderDef[] = [],
  onProgress?: (at: ExportStep) => void,
  attachmentStore?: AttachmentStore | null,
  signal?: AbortSignal,
  fileStem = 'privacynotes-backup',
  colorSettings?: NoteExportColorSettings,
): Promise<BulkExportResult> {
  const [{ default: JSZip }, { renderHtmlToDocxBytes }] = await Promise.all([
    import('jszip'),
    import('../exportDocx'),
  ]);
  const zip = new JSZip();
  notes = notes.filter((n) => n.type !== 'drawing' && n.type !== 'canvas' && n.type !== 'doodle' && n.type !== 'template');
  const stems = zipEntryStems(notes);
  const missing = new Map<string, MissingBlob>();
  const localSettings = loadLocalSettings();
  const pageNumbers = readPageNumbers(localSettings.pageNumbers);
  for (const [i, note] of notes.entries()) {
    signal?.throwIfAborted();
    onProgress?.({ step: 'notes', done: i + 1, total: notes.length });
    const filename = `${stems[i]!}.docx`;

    const resolved = await resolveBodyImages(note.body, imageStore, attachmentStore);
    for (const gap of resolved.missing) if (!missing.has(gap.id)) missing.set(gap.id, gap);
    const body = await inlineContactPhoto(note, await inlineSameOriginImages(resolved.body));
    await prepareRender(body);
    const resolvedColor = colorSettings
      ? resolveNoteBackgroundColor(note, colorSettings.itemStyles, colorSettings.tintNotes, colorSettings.noteColorStyle)
      : resolveNoteBackgroundColor(note, localSettings.itemStyles, localSettings.tintNotes, localSettings.noteColorStyle);
    let noteHtml = buildNoteHtmlDocument({ ...note, body }, folderNamePath(folders, note.folderId), false, resolvedColor);
    noteHtml = await inlineRenderedFavicons(noteHtml);
    const pageBg = resolvedColor ? NOTE_LIGHT_BG[resolvedColor] : '#ffffff';
    const docxBytes = await renderHtmlToDocxBytes(noteHtml, {
      title: note.title,
      pageBg,
      pageNumbers,
    });
    zip.file(filename, docxBytes);
  }
  const calendar = await calendarFileForBackup(notes);
  if (calendar) zip.file('calendar.ics', calendar);
  onProgress?.({ step: 'zip' });
  const blob = await zip.generateAsync({ type: 'blob' });
  signal?.throwIfAborted();
  const stamp = toLocalIso(new Date());
  return { missing: [...missing.values()], ...(await saveBulkBlob(blob, `${fileStem}-${stamp}-docx.zip`)) };
}
