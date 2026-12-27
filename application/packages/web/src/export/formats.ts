import { FILE_LINK, markdownLinks, replaceMatches } from '../linkScan';
import { mapOutsideCode } from '../import/codeSegments';
import { isEscaped } from '../noteLinks';
import { unescapeMarkdownText } from '../fileNames';
import { escapeMarkdownText } from '../markdownEscape';
import { readingNote } from '../tasks/readableTask';
import { loadLocalSettings } from '../userSettings';
import type { View } from '../views';
import type { RegisterMap } from '../registers';
import type { CustomHabitDef } from '../habitList';
import { buildBackupPayload, bytesToBase64 } from '@notes/shared';
import i18n from '../i18n';
import type { LocalNote } from '../db';
import { noteToMarkdown } from '../noteMarkdown';
import { editedAtOf, toLocalIso } from '../notesViewUtils';
import { vaultContent, vaultToMarkdown } from '../vaultFields';
import { folderNamePath, type FolderDef } from '../folders';
import type { ItemStyles } from '../itemStyles';
import type { CustomThemes } from '../customThemes';
import type { CustomIcons } from '../customIcons';
import type { FactorDef } from '../trackerTypes';
import { linkExportMarkdown } from '../linkBody';
import { slugify, zipEntryStems } from '../exportNames';
import { parseScene, toExcalidrawFile } from '../drawing/scene';
import { allowedImageSource } from '../markdownFolder/assetSource';
import { isSameOriginPath } from '../sameOriginPath';
import { type ImageStore, type AttachmentStore, type MissingBlob, readForExport, sniffImageMime, resolveBodyImages } from './blobs';
import type { SaveSignal } from '../saveFile';
import { downloadBlob, saveBulkBlob, type ExportStep, type BulkExportResult } from './save';

/**
 * One function per file format that is neither the backup zip nor the HTML
 * document: GPX, GeoJSON, one note as Markdown, the JSON backup, bookmarks,
 * vCard, calendar and drawings.
 */

/** Export one GPS track as a standard `.gpx` file via the shared save path. */
export async function exportTrackGpxFile(
  track: import('../geoTrack').GeoTrack,
  title?: string,
): Promise<string | undefined> {
  const { trackToGpx } = await import('../geoTrackIO');
  const gpx = trackToGpx(track, title);
  const name = `${slugify(title || 'track') || 'track'}.gpx`;
  return downloadBlob(new Blob([gpx], { type: 'application/gpx+xml;charset=utf-8' }), name);
}

/** Export placed notes and GPS tracks as a standard RFC 7946 `.geojson` file. */
export async function exportPlacesGeoJsonFile(
  items: readonly import('../geoTrackIO').GeoJsonExportItem[],
  stamp: string,
): Promise<string | undefined> {
  const { placesToGeoJson } = await import('../geoTrackIO');
  const json = placesToGeoJson(items);
  return downloadBlob(
    new Blob([json], { type: 'application/geo+json;charset=utf-8' }),
    `privacynotes-places-${stamp}.geojson`,
  );
}

// noteToMarkdown lives in ./noteMarkdown so the round-trip test can drive it
// without going through a browser download - see that file's header.

/**
 * Export a single note as .md. Picture references are resolved to inline
 * data URIs so the .md file is self-contained. Returns the pictures it could
 * not read, which stay references in the file.
 */

export async function prepareSingleMarkdown(
  note: LocalNote,
  imageStore?: ImageStore | null,
  folders: FolderDef[] = [],
  attachmentStore?: AttachmentStore | null,
  includeTrackers = true,
) {
  // A vault item is written out readable here, and as its stored JSON in the
  // backup zip below. Nothing reads a single .md back as a vault item - it
  // carries no `type` line and `import/markdown.ts` reads none - so the blob
  // would restore nothing and hide every field. See vaultToMarkdown.
  const task = note.type === 'taskItem';
  note = readingNote(note);
  // A single Markdown file carries pictures, but has no sibling files for
  // attachment links. Give readers the same labels as the printable page.
  if (task && note.body.includes('pn:file/')) {
    note.body = mapOutsideCode(note.body, text => replaceMatches(text, markdownLinks(text, { ...FILE_LINK, balancedLabel: true }), link => {
      if (isEscaped(text, link.index)) return null;
      const [name, size] = link.text.split('|');
      const label = name ? unescapeMarkdownText(name) : i18n.t('shell:fileTypes.attachment');
      return escapeMarkdownText(size ? label + ' (' + size + ')' : label);
    }), 'links');
  }
  const vault = vaultContent(note);
  // A bookmark exports as its bare autolink - readable as text in the
  // .md file, clickable everywhere markdown renders. See linkExportMarkdown.
  const plain = linkExportMarkdown(note) ?? (vault ? vaultToMarkdown(vault) : null);
  const { body, missing } = plain === null
    ? await resolveBodyImages(note.body, imageStore, attachmentStore)
    : { body: plain, missing: [] };
  return { md: noteToMarkdown({ ...note, body }, false, folderNamePath(folders, note.folderId), includeTrackers), missing };
}

export async function exportSingleMarkdown(...args: Parameters<typeof prepareSingleMarkdown>): Promise<MissingBlob[]> {
  const [note] = args;
  const { md, missing } = await prepareSingleMarkdown(...args);
  const { cancelled } = await saveBulkBlob(
    new Blob([md], { type: 'text/markdown;charset=utf-8' }),
    `${slugify(note.title)}.md`
  );
  return cancelled ? [] : missing;
}

/**
 * JSON text backup (v3). All note metadata, no blobs: body text keeps raw
 * pn:img/ and pn:file/ references so the file stays small and fast whatever the
 * account size. For a backup with blobs, use exportAllMarkdownZip.
 */
export async function exportAllJson(
  notes: LocalNote[],
  folders: FolderDef[] = [],
  itemStyles: ItemStyles = {},
  customThemes: CustomThemes = {},
  factors: FactorDef[] = [],
  customHabits: CustomHabitDef[] = [],
  customIcons: CustomIcons = {},
  spaceSlots: RegisterMap = {},
  themeIcons: CustomIcons = {},
): Promise<void> {
  // Same payload builder as the encrypted .pnbackup. Folders must go in: a
  // note's `folderId` would otherwise point at a folder the file lacks, and a
  // restore would have the membership and no tree. An older reader ignores it.
  const payload = buildBackupPayload(notes, folders, undefined, itemStyles, customThemes, factors, customHabits, customIcons, spaceSlots, themeIcons);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  const stamp = toLocalIso(new Date());
  await downloadBlob(blob, `privacynotes-backup-${stamp}.json`);
}

/**
 * Bookmarks as a Netscape bookmark file, which Chrome, Firefox, Safari and Edge
 * all import. The folder tree goes along, minus the importer's own "Bookmarks"
 * root, so a re-import lands the same shape. Format: ./bookmarksNetscape.
 */
export async function exportBookmarksHtml(
  notes: LocalNote[],
  folders: FolderDef[]
): Promise<string | undefined> {
  const bookmarks = notes.filter(
    (n) => n.type === 'link' && n.deleted !== 1 && n.trashed !== 1
  );
  // Loaded on demand: export.ts sits on the boot path, where the chunk budget
  // is measured, and the writer runs only on a click.
  const { buildBookmarksHtml } = await import('../bookmarksNetscape');
  const report = { skipped: 0 };
  const html = buildBookmarksHtml(bookmarks, folders, report);
  const stamp = toLocalIso(new Date());
  const { cancelled } = await saveBulkBlob(
    new Blob([html], { type: 'text/html;charset=utf-8' }),
    `privacynotes-bookmarks-${stamp}.html`
  );
  if (cancelled) return undefined;
  // An address other than http or https stays out of a file made for a
  // browser; the returned line says how many.
  return report.skipped > 0 ? i18n.t('importExport:exportProgress.bookmarksSkipped', { count: report.skipped }) : undefined;
}

/**
 * Contacts as a vCard 3.0 file. Labels go back out in Apple's dialect and every
 * unmodelled line is written back verbatim, so the phone it came from reads it.
 * Loaded on demand like the bookmarks writer.
 */
export async function exportContactsVcf(notes: LocalNote[]): Promise<void> {
  const contacts = notes.filter(
    (n) => n.type === 'contact' && n.deleted !== 1 && n.trashed !== 1
  );
  const { buildVcardFile, vcardPhoto } = await import('../contactsVcard');
  const { loadStoredImageBytes } = await import('../EncryptedImage');
  // A stored picture is a blob the store decrypts; the seeded contact's is a
  // static asset every install ships. A photo that cannot be read is left
  // out, because a contact without its picture beats a failed export.
  const loadPhoto = async (ref: string): Promise<Uint8Array | null> => {
    if (ref.startsWith('pn:img/')) return loadStoredImageBytes(ref.slice('pn:img/'.length));
    if (!isSameOriginPath(ref) || !allowedImageSource(ref)) return null;
    try {
      const res = await fetch(ref);
      if (!res.ok) return null;
      return new Uint8Array(await res.arrayBuffer());
    } catch {
      return null;
    }
  };
  const sources = await Promise.all(
    contacts.map(async (n) => ({
      title: n.title,
      body: n.body,
      tags: n.tags,
      updatedAt: editedAtOf(n),
      photo: await vcardPhoto(n.body, loadPhoto),
    })),
  );
  const text = buildVcardFile(sources);
  const stamp = toLocalIso(new Date());
  await downloadBlob(
    new Blob([text], { type: 'text/vcard;charset=utf-8' }),
    `privacynotes-contacts-${stamp}.vcf`
  );
}

/**
 * The calendar as an .ics file for Google Calendar, Apple Calendar or
 * Outlook. Past Google's 1 MB import limit the file is cut into parts of
 * whole events and saved as one .zip. Loaded on demand like the vCard writer.
 */
export async function exportCalendarIcs(notes: LocalNote[], protectedViews: readonly View[] = loadLocalSettings().protectedViews): Promise<void> {
  const { buildCalendarFiles } = await import('../calendarIcs');
  const parts = buildCalendarFiles(notes, { split: true, protectedViews });
  if (parts.length === 0) return;
  const stamp = toLocalIso(new Date());
  if (parts.length === 1) {
    await downloadBlob(new Blob([parts[0]!], { type: 'text/calendar;charset=utf-8' }), `privacynotes-calendar-${stamp}.ics`);
    return;
  }
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  parts.forEach((text, i) => zip.file(`calendar-${i + 1}.ics`, text));
  await downloadBlob(await zip.generateAsync({ type: 'blob' }), `privacynotes-calendar-${stamp}.zip`);
}

/**
 * Every live drawing as its own `.excalidraw` file in one .zip. Each picture
 * gets its bytes back as a data URL (`toExcalidrawFile`); one that cannot be
 * read is left out of its file and reported. The trash stays home.
 */
export async function exportDrawingsZip(
  notes: LocalNote[],
  imageStore?: ImageStore | null,
  onProgress?: (at: ExportStep) => void,
  signal?: SaveSignal,
): Promise<BulkExportResult> {
  const progress = (at: ExportStep) => {
    signal?.throwIfAborted();
    onProgress?.(at);
  };
  const drawings = notes
    .filter((n) => n.type === 'drawing' && n.deleted !== 1 && n.trashed !== 1)
    .flatMap((note) => {
      const scene = parseScene(note.body);
      return scene ? [{ note, scene }] : [];
    });
  const uuids = new Set<string>();
  for (const { scene } of drawings) {
    for (const file of Object.values(scene.files)) {
      if (file.src.startsWith('pn:img/')) uuids.add(file.src.slice('pn:img/'.length));
    }
  }
  const missing: MissingBlob[] = [];
  const dataUris = new Map<string, string>();
  let done = 0;
  for (const uuid of uuids) {
    progress({ step: 'pictures', done: ++done, total: uuids.size });
    const data = await readForExport(imageStore && (() => imageStore.getImage(uuid)), { id: uuid, kind: 'image' }, missing);
    if (data) dataUris.set(`pn:img/${uuid}`, `data:${sniffImageMime(data)};base64,${bytesToBase64(data)}`);
  }
  progress({ step: 'zip' });
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const stems = zipEntryStems(drawings.map((d) => d.note));
  drawings.forEach(({ scene }, i) => {
    const urls = new Map<string, string>();
    for (const [id, file] of Object.entries(scene.files)) {
      const uri = dataUris.get(file.src);
      if (uri) urls.set(id, uri);
    }
    zip.file(`${stems[i]!}.excalidraw`, toExcalidrawFile(scene, urls));
  });
  const blob = await zip.generateAsync({ type: 'blob' });
  signal?.throwIfAborted();
  const stamp = toLocalIso(new Date());
  return { missing, ...(await saveBulkBlob(blob, `privacynotes-drawings-${stamp}.zip`, signal)) };
}

/** The one-file calendar a backup zip carries, or null when nothing is dated. */
export async function calendarFileForBackup(notes: LocalNote[], protectedViews: readonly View[] = loadLocalSettings().protectedViews): Promise<string | null> {
  const { buildCalendarFiles } = await import('../calendarIcs');
  return buildCalendarFiles(notes, { split: false, protectedViews })[0] ?? null;
}
