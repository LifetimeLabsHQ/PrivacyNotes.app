import { readingNote } from '../tasks/readableTask';
import { isStandaloneType } from '../tasks/standaloneType';
// jszip is ~95 KB minified and only needed when the user actually
// exports a zip, so it is imported dynamically inside the two zip
// functions instead of statically here.
import type { View } from '../views';
import type { CarriedSettings, RawCarriedSettings } from '../backupRestore';
import { saveStreamToDisk, type SaveSignal } from '../saveFile';
import { parseSizeToBytes } from '../formatBytes';
import { db, type LocalNote } from '../db';
import { noteToMarkdown } from '../noteMarkdown';
import { toLocalIso } from '../notesViewUtils';
import { attachmentLinks, cleanMimeType, unescapeMarkdownText } from '../fileNames';
import { replaceMatches } from '../linkScan';
import { mapOutsideCode } from '../import/codeSegments';
import { formNotesText, hasVaultFiles, noteFileLinks } from '../vaultBody';
import { ancestorIds, folderNamePath, type FolderDef } from '../folders';
import { zipEntryStems } from '../exportNames';
import { mapPictures, pictureIds } from '../pictureTargets';
import { type ImageStore, type AttachmentStore, type MissingBlob, readForExport, sniffImageExt } from './blobs';
import { readImageSizes } from '../imageStore';
import { extractHtmlAttachmentLinks, attachmentFolder, extensionFromName, safeAttachmentName, uniqueAttachmentName, mdLinkTarget } from './attachments';
import { saveBulkBlob, type ExportStep, type BulkExportResult } from './save';
import { calendarFileForBackup } from './formats';

// Section locks govern the companion calendar only. They never enter the manifest.
export type BackupSettings = CarriedSettings & { protectedViews?: readonly View[] };

/**
 * The full backup zip and the Notes only zip, both plain. The sealed forms
 * are in ./encryptedBackup.
 */

/** Manifest shape for the full backup zip. */
export interface BackupManifest {
  version: number;
  format: 'privacynotes-backup';
  exportedAt: string;
  noteCount: number;
  images: Record<string, { folder: string }>;
  attachments: Record<string, {
    name: string;
    mime: string;
    size: number;
    folder: string;
    file?: string;
  }>;
  /** What the export could not read. Written only when there is something
   *  to list, so a whole backup's manifest has no such key; a restore of a
   *  backup that has one reports each entry. */
  missing?: Pick<MissingBlob, 'id' | 'kind'>[];
  /** Folder tree at export time, so a restore can map saved ids for every
   *  ancestor folder (including roots that hold only subfolders) when remapping
   *  `itemStyles` registers. Additive; older zips omit it. */
  folders?: FolderDef[];
  /** The looks of folders, tags and notes, the custom themes and the factor
   *  names, the settings the notes alone cannot carry. Written only when there
   *  is something to carry; the restore validates each. */
  settings?: RawCarriedSettings;
}

/**
 * Rewrite pn:img/ and pn:file/ refs in a note body to relative paths
 * for the full backup zip. Returns the rewritten body.
 */
function rewriteBodyForExport(
  body: string,
  resolvedImageExts: Map<string, string>,
  attachmentMap: Map<string, { path: string; name: string }>,
  /** `../` once per folder level, for a note filed in a folder directory
   *  (the Notes only zip); empty for a note at the top of the zip. */
  up = '',
): string {
  const result = mapPictures(body, (ref, kind) => {
    if (ref.startsWith('pn:img/')) {
      const id = ref.slice(7);
      const ext = resolvedImageExts.get(id);
      return ext ? up + 'images/' + id + '.' + ext : null;
    }
    const info = ref.startsWith('pn:file/') && attachmentMap.get(ref.slice(8));
    if (!info) return null;
    return kind === 'markdown' ? mdLinkTarget(up + info.path) : up + info.path;
  });
  // Rewrite attachments: [name|size|mime](pn:file/<uuid>) → [name](<folder/original name.ext>)
  if (!result.includes('pn:file/')) return result;
  return mapOutsideCode(result, (text) => replaceMatches(text, attachmentLinks(text), (link) => {
    const info = attachmentMap.get(link.uuid);
    // Each reference keeps its OWN label. One file can be referenced from
    // two notes under two names, so collapsing them onto the first-seen
    // name would throw one of them away.
    return info ? `[${link.name || info.name}](${mdLinkTarget(up + info.path)})` : null;
  }), 'links');
}

/**
 * Full backup zip - the canonical lossless backup format.
 *
 * Structure:
 *   manifest.json                    - format version, attachment metadata
 *   images/<uuid>.<ext>              - all images (extension from the bytes)
 *   audio/<name>.<ext>               - audio attachments, under the name shown
 *   video/<name>.<ext>               - video attachments
 *   docs/<name>.<ext>                - document attachments
 *   files/<name>.<ext>               - other file attachments
 *                                      (a repeated name takes -2, -3; the
 *                                      manifest maps each uuid to its file)
 *   <slug>.md                        - one markdown file per note (full frontmatter)
 *
 * Images and attachments are resolved one at a time (streamed) so peak
 * memory is one file + the growing zip buffer, not the entire account.
 *
 * Every blob a note refers to ends up either in the zip or in `missing`.
 */
/** Collect all unique image and attachment references across `notes`. */
function collectBackupMedia(notes: LocalNote[]): {
  allImageIds: Set<string>;
  allAttLinks: Map<string, { name: string; size: string; mime: string }>;
} {
  const allImageIds = new Set<string>();
  const allAttLinks = new Map<string, { name: string; size: string; mime: string }>();

  const pictures = new Set<string>();
  for (const note of notes) {
    if (note.type === 'taskGroup') continue;
    const body = note.type === 'taskItem' ? formNotesText(note) : note.body;
    const { images, files } = pictureIds(body);
    for (const id of images) allImageIds.add(id);
    for (const id of files) pictures.add(id);
    for (const { uuid, name, size, mime } of noteFileLinks({ type: note.type, body })) {
      if (!allAttLinks.has(uuid)) allAttLinks.set(uuid, { name, size, mime });
    }
  }
  for (const note of notes) {
    if (note.type === 'taskGroup') continue;
    const body = note.type === 'taskItem' ? formNotesText(note) : note.body;
    for (const [uuid, meta] of extractHtmlAttachmentLinks(body)) {
      if (!allAttLinks.has(uuid)) allAttLinks.set(uuid, meta);
    }
  }
  // A picture placed from Files carries the upload's blob too. Collected
  // after every chip, so a chip's name wins over the picture's empty one and
  // the blob is still exported when no chip in this export names it.
  for (const uuid of pictures) {
    if (!allAttLinks.has(uuid)) allAttLinks.set(uuid, { name: '', size: '', mime: '' });
  }
  return { allImageIds, allAttLinks };
}

function buildBackupManifest(
  notesCount: number,
  manifestImages: BackupManifest['images'],
  manifestAttachments: BackupManifest['attachments'],
  folders: FolderDef[],
  missing: MissingBlob[],
  settings: CarriedSettings,
): BackupManifest {
  const manifest: BackupManifest = {
    version: 2,
    format: 'privacynotes-backup',
    exportedAt: new Date().toISOString(),
    noteCount: notesCount,
    images: manifestImages,
    attachments: manifestAttachments,
    ...(folders.length > 0 ? { folders } : {}),
    ...(missing.length > 0 ? { missing: missing.map(({ id, kind }) => ({ id, kind })) } : {}),
  };
  const carried = {
    ...(Object.keys(settings.itemStyles ?? {}).length > 0 ? { itemStyles: settings.itemStyles } : {}),
    ...(Object.keys(settings.spaceSlots ?? {}).length > 0 ? { spaceSlots: settings.spaceSlots } : {}),
    ...(Object.keys(settings.customThemes ?? {}).length > 0 ? { customThemes: settings.customThemes } : {}),
    ...(Object.keys(settings.customIcons ?? {}).length > 0 ? { customIcons: settings.customIcons } : {}),
    ...(Object.keys(settings.themeIcons ?? {}).length > 0 ? { themeIcons: settings.themeIcons } : {}),
    ...((settings.factors ?? []).length > 0 ? { factors: settings.factors } : {}),
    ...((settings.customHabits ?? []).length > 0 ? { customHabits: settings.customHabits } : {}),
    // Medications and custom tracker definitions live in the settings only;
    // without them a restore brought back journal values with no tracker or
    // medication to draw them (external report, 2026-10-24, bug report 6).
    ...((settings.medications ?? []).length > 0 ? { medications: settings.medications } : {}),
    ...((settings.customTrackers ?? []).length > 0 ? { customTrackers: settings.customTrackers } : {}),
    // The rest of what a person set up by hand, so "everything" holds
    // (owner, 2026-11-11). The lock, the device list and the wrapped keys
    // stay out: a test names each one.
    ...((settings.favoriteTags ?? []).length > 0 ? { favoriteTags: settings.favoriteTags } : {}),
    ...(Object.keys(settings.calendarFeeds ?? {}).length > 0 ? { calendarFeeds: settings.calendarFeeds } : {}),
    ...(Object.keys(settings.dashboard ?? {}).length > 0 ? { dashboard: settings.dashboard } : {}),
    ...(Object.keys(settings.defaultTemplates ?? {}).length > 0 ? { defaultTemplates: settings.defaultTemplates } : {}),
    ...(settings.agentFolder ? { agentFolder: settings.agentFolder } : {}),
    ...(settings.trackerSetup ? { trackerSetup: settings.trackerSetup } : {}),
  };
  if (Object.keys(carried).length > 0) manifest.settings = carried;
  return manifest;
}

// Both writers emit attachments first. Reserve the notes before those files
// claim the same paths in a reading copy.
function backupPaths(notes: LocalNote[], folders: FolderDef[], reading: boolean) {
  const taken = new Set<string>(reading ? [] : ['manifest.json', 'calendar.ics']);
  const stems = zipEntryStems(notes);
  const paths = notes.map((note, i) => {
    const folderPath = folderNamePath(folders, note.folderId);
    const dirs = reading ? folderPath.map((name) => safeAttachmentName(name, '')) : [];
    const name = [...dirs, stems[i]! + '.md'].join('/');
    taken.add(name.toLowerCase());
    return { folderPath, name, up: '../'.repeat(dirs.length) };
  });
  return { taken, paths };
}

/**
 * True when a ZIP export should stream straight to disk via `client-zip` (ZIP64)
 * instead of buffering the entire archive in JSZip RAM: whenever the vault
 * references format 2 attachments or >50 MB of images and files combined.
 */
async function shouldStreamBackupZip(
  notes: LocalNote[],
  attachmentStore?: AttachmentStore | null,
): Promise<boolean> {
  const { allImageIds, allAttLinks } = collectBackupMedia(notes);
  if (allAttLinks.size === 0 && allImageIds.size === 0) return false;
  if (allAttLinks.size > 0 && (!attachmentStore || typeof attachmentStore.openAttachmentStream !== 'function')) {
    return false;
  }
  let attMetaBytes = 0;
  for (const meta of allAttLinks.values()) {
    attMetaBytes += parseSizeToBytes(meta.size);
    if (attMetaBytes > 50 * 1000 * 1000) return true;
  }
  try {
    let attDedupBytes = 0;
    if (allAttLinks.size > 0) {
      const uuids = [...allAttLinks.keys()];
      const rows = await db.attachmentDedup.where('uuid').anyOf(uuids).toArray();
      if (rows.some((r) => r.hash.startsWith('f2:'))) return true;
      for (const r of rows) attDedupBytes += r.encryptedSize ?? 0;
    }
    let totalBytes = Math.max(attMetaBytes, attDedupBytes);
    if (totalBytes > 50 * 1000 * 1000) return true;
    if (allImageIds.size > 0) {
      const uuids = [...allImageIds];
      const [rows, knownSizes] = await Promise.all([
        db.imageDedup.where('uuid').anyOf(uuids).toArray(),
        readImageSizes(),
      ]);
      const seen = new Set<string>();
      for (const r of rows) {
        if ((r.encryptedSize ?? 0) > 0) {
          seen.add(r.uuid);
          totalBytes += r.encryptedSize!;
        }
      }
      for (const uuid of uuids) {
        if (!seen.has(uuid)) totalBytes += knownSizes[uuid] ?? 0;
      }
      if (totalBytes > 50 * 1000 * 1000) return true;
    }
  } catch {
    /* ignore if IndexedDB is unavailable in minimal unit tests */
  }
  return false;
}

// The 16-bit count is a ZIP64 sentinel even for a small archive. client-zip
// writes the extended records for large byte offsets only. JSZip wraps counts.
function withZip64Counts<T extends ArrayBufferLike>(bytes: Uint8Array<T>, count: number) {
  if (count < 0xffff) return bytes;
  const at = bytes.length - 22;
  const end = new DataView(bytes.buffer, bytes.byteOffset + at, 22);
  if (end.getUint32(0, true) !== 0x06054b50) throw new Error('Missing ZIP end record');
  const start = end.getUint32(16, true);
  if (start === 0xffffffff) return bytes;
  const size = end.getUint32(12, true);
  const out = new Uint8Array(bytes.length + 76);
  out.set(bytes.subarray(0, at));
  const record = new DataView(out.buffer, at);
  record.setUint32(0, 0x06064b50, true);
  record.setBigUint64(4, 44n, true);
  record.setUint16(12, 45, true);
  record.setUint16(14, 45, true);
  record.setBigUint64(24, BigInt(count), true);
  record.setBigUint64(32, BigInt(count), true);
  record.setBigUint64(40, BigInt(size), true);
  record.setBigUint64(48, BigInt(start), true);
  record.setUint32(56, 0x07064b50, true);
  record.setBigUint64(64, BigInt(start + size), true);
  record.setUint32(72, 1, true);
  out.set(bytes.subarray(at), at + 76);
  record.setUint32(76 + 8, 0xffffffff, true);
  return out;
}

/** Both plain and encrypted exports pull from this one ZIP64 producer. */
export function backupZipStream(
  notes: LocalNote[],
  imageStore?: ImageStore | null,
  attachmentStore?: AttachmentStore | null,
  onProgress?: (at: ExportStep) => void,
  folders: FolderDef[] = [],
  settings: BackupSettings = {},
  signal?: SaveSignal,
  reading = false,
) {
  const progress = (at: ExportStep) => {
    signal?.throwIfAborted();
    onProgress?.(at);
  };
  if (reading) notes = notes.map(readingNote);
  const { allImageIds, allAttLinks } = collectBackupMedia(notes);
  const resolvedImageExts = new Map<string, string>();
  const manifestImages: BackupManifest['images'] = {};
  const attachmentMap = new Map<string, { path: string; name: string }>();
  const manifestAttachments: BackupManifest['attachments'] = {};
  const { taken, paths } = backupPaths(notes, folders, reading);
  const missing: MissingBlob[] = [];

  // The file stream the zip reads now. client-zip never passes a cancel on to
  // an entry's stream, so a backup that stops halfway closes it here: its
  // `finally` wipes that file's key.
  let openFile = null as AsyncGenerator<Uint8Array, void, void> | null;
  const toReadableStream = (gen: AsyncGenerator<Uint8Array, void, void>, size: number): ReadableStream<Uint8Array> => {
    openFile = gen;
    let received = 0;
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        for (;;) {
          const next = await gen.next();
          if (next.done) {
            if (received !== size) throw new Error('Incomplete attachment stream');
            controller.close();
            return;
          }
          if (next.value.byteLength > 0) {
            received += next.value.byteLength;
            if (received > size) throw new Error('Oversized attachment stream');
            controller.enqueue(next.value);
            return;
          }
        }
      },
      async cancel() {
        await gen.return(undefined);
      },
    });
  };
  const utf8 = new TextEncoder();
  const singleChunkStream = (bytes: Uint8Array): ReadableStream<Uint8Array> =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        if (bytes.byteLength > 0) controller.enqueue(bytes);
        controller.close();
      },
    });

  let entryCount = 0;
  function entry(name: string, input: ReadableStream<Uint8Array>) {
    entryCount++;
    return { name, input };
  }
  async function* zipEntries() {
    if (allImageIds.size > 0) {
      let done = 0;
      for (const uuid of allImageIds) {
        progress({ step: 'pictures', done: ++done, total: allImageIds.size });
        const data = await readForExport(
          imageStore && (() => imageStore.getImage(uuid)),
          { id: uuid, kind: 'image' },
          missing,
        );
        if (!data) continue;
        const ext = sniffImageExt(data);
        resolvedImageExts.set(uuid, ext);
        manifestImages[uuid] = { folder: 'images' };
        yield entry(`images/${uuid}.${ext}`, singleChunkStream(data));
      }
    }

    if (allAttLinks.size > 0) {
      let done = 0;
      for (const [uuid] of allAttLinks) {
        progress({ step: 'files', done: ++done, total: allAttLinks.size });
        const opened = await readForExport(
          attachmentStore?.openAttachmentStream
            ? () => attachmentStore.openAttachmentStream!(uuid)
            : attachmentStore
              ? async () => {
                  const att = await attachmentStore.getAttachment(uuid);
                  if (!att) return null;
                  async function* one() { yield att!.data; }
                  return { meta: att.meta, chunked: false, chunks: one() };
                }
              : null,
          { id: uuid, kind: 'file' },
          missing,
        );
        if (!opened) continue;
        const shownName = unescapeMarkdownText(allAttLinks.get(uuid)?.name || '') || opened.meta.name;
        const attMime = cleanMimeType(opened.meta.mime, 'application/octet-stream');
        const folder = attachmentFolder(attMime);
        const ext = extensionFromName(shownName, attMime);
        const entryFile = uniqueAttachmentName(shownName, ext, folder, taken);
        const path = `${folder}/${entryFile}`;
        attachmentMap.set(uuid, { path, name: shownName });
        manifestAttachments[uuid] = {
          name: shownName,
          mime: attMime,
          size: opened.meta.size,
          folder,
          file: entryFile,
        };
        yield entry(path, toReadableStream(opened.chunks, opened.meta.size));
      }
    }

    progress({ step: 'notes' });
    for (const [i, note] of notes.entries()) {
      const { folderPath, name, up } = paths[i]!;
      const body = hasVaultFiles(note.type) || isStandaloneType(note.type)
        ? note.body
        : rewriteBodyForExport(note.body, resolvedImageExts, attachmentMap, up);
      yield entry(name, singleChunkStream(utf8.encode(noteToMarkdown({ ...note, body }, true, folderPath))));
    }

    if (!reading) {
      const calendar = await calendarFileForBackup(notes, settings.protectedViews);
      if (calendar) yield entry('calendar.ics', singleChunkStream(utf8.encode(calendar)));
      const manifest = buildBackupManifest(notes.length, manifestImages, manifestAttachments, folders, missing, settings);
      yield entry('manifest.json', singleChunkStream(utf8.encode(JSON.stringify(manifest, null, 2))));
    }
    progress({ step: 'zip' });
  }

  async function* chunks() {
    const { makeZip } = await import('client-zip');
    signal?.throwIfAborted();
    const reader = makeZip(zipEntries()).getReader();
    try {
      // Only the final chunk can be the end record. File contents can have the same signature.
      let last: Uint8Array | undefined;
      for (;;) {
        signal?.throwIfAborted();
        const { done, value } = await reader.read();
        signal?.throwIfAborted();
        if (done) break;
        if (!value.byteLength) continue;
        if (last) yield last;
        if (entryCount >= 0xffff) last = value;
        else yield value;
      }
      if (last) yield withZip64Counts(last, entryCount);
    } finally {
      void openFile?.return(undefined).catch(() => {});
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  return { chunks: chunks(), missing };
}

async function streamFullBackupZip(
  filename: string, ...args: Parameters<typeof backupZipStream>
): Promise<BulkExportResult> {
  const signal = args[6];
  signal?.throwIfAborted();
  const { chunks, missing } = backupZipStream(...args);
  return saveBackupStream(filename, 'application/zip', chunks, missing, signal);
}

export async function saveBackupStream(
  filename: string, mime: string, chunks: AsyncIterable<Uint8Array>, missing: MissingBlob[], signal?: SaveSignal,
): Promise<BulkExportResult> {
  const saved = await saveStreamToDisk(filename, async sink => {
    for await (const chunk of chunks) await sink.write(chunk);
  }, { mime, signal });
  signal?.throwIfAborted();
  if (!saved.ok && saved.reason === 'failed') throw saved.error;
  return saved.ok ? { missing, savedPath: saved.path } : { missing, cancelled: true };
}

export async function buildFullBackupZipBytes(
  notes: LocalNote[],
  imageStore?: ImageStore | null,
  attachmentStore?: AttachmentStore | null,
  onProgress?: (at: ExportStep) => void,
  folders: FolderDef[] = [],
  settings: BackupSettings = {},
  signal?: SaveSignal,
  /** The Notes only zip (#682): each note in its folder's directory, and no
   *  manifest.json or calendar.ics. The Restore tab reads only top-level
   *  files, so this zip is for reading; Import > Markdown reads it back. */
  reading = false,
  /** When true, rethrow Format2TooLargeError so the caller can switch to `streamFullBackupZip`. */
  allowStreamFallback = false,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; missing: MissingBlob[] }> {
  if (reading) notes = notes.map(readingNote);
  // A cancelled export stops at its next step. A read that hangs cannot be
  // interrupted, but the window has already closed and nothing gets saved.
  const progress = (at: ExportStep) => {
    signal?.throwIfAborted();
    onProgress?.(at);
  };
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();

  // ── 1. Collect all unique image + attachment UUIDs across all notes ──

  const { allImageIds, allAttLinks } = collectBackupMedia(notes);

  // ── 2. Resolve and add images to zip ────────────────────────────────

  const resolvedImageExts = new Map<string, string>();
  const manifestImages: BackupManifest['images'] = {};
  const missing: MissingBlob[] = [];

  if (allImageIds.size > 0) {
    let done = 0;
    for (const uuid of allImageIds) {
      progress({ step: 'pictures', done: ++done, total: allImageIds.size });
      const data = await readForExport(
        imageStore && (() => imageStore.getImage(uuid)),
        { id: uuid, kind: 'image' },
        missing,
      );
      if (!data) continue;
      const ext = sniffImageExt(data);
      zip.file(`images/${uuid}.${ext}`, data);
      resolvedImageExts.set(uuid, ext);
      manifestImages[uuid] = { folder: 'images' };
    }
  }

  // ── 3. Resolve and add attachments to zip ───────────────────────────

  // Map<uuid, { path, name }> - path is the zip-relative file path (used to
  // rewrite body links), name is the original display name (link text).
  const attachmentMap = new Map<string, { path: string; name: string }>();
  const manifestAttachments: BackupManifest['attachments'] = {};
  // Lowercased folder/name paths already written, so two attachments sharing
  // a name get -2, -3 suffixes instead of overwriting each other.
  const { taken, paths } = backupPaths(notes, folders, reading);

  if (allAttLinks.size > 0) {
    let done = 0;
    for (const [uuid] of allAttLinks) {
      progress({ step: 'files', done: ++done, total: allAttLinks.size });
      const att = await readForExport(
        attachmentStore && (() => attachmentStore.getAttachment(uuid)),
        { id: uuid, kind: 'file' },
        missing,
        allowStreamFallback,
      );
      if (!att) continue;
      // The name the user sees is the link text, which a rename changes;
      // the blob header keeps whatever the file was called when it was
      // uploaded. The zip follows the reader, so a renamed file arrives
      // under the name they gave it. Size and mime still come from the
      // header, because those describe the bytes rather than the label.
      const shownName = unescapeMarkdownText(allAttLinks.get(uuid)?.name || '') || att.meta.name;
      const attMime = cleanMimeType(att.meta.mime, 'application/octet-stream');
      const folder = attachmentFolder(attMime);
      const ext = extensionFromName(shownName, attMime);
      const filename = uniqueAttachmentName(shownName, ext, folder, taken);
      const path = `${folder}/${filename}`;
      zip.file(path, att.data);
      attachmentMap.set(uuid, { path, name: shownName });
      manifestAttachments[uuid] = {
        // Restoring rebuilds the link from this, so a stale name here
        // would undo the rename on the way back in.
        name: shownName,
        mime: attMime,
        size: att.meta.size,
        folder,
        file: filename,
      };
    }
  }

  // ── 4. Add notes as .md files with rewritten body refs ──────────────

  progress({ step: 'notes' });

  for (const [i, note] of notes.entries()) {
    const { folderPath, name, up } = paths[i]!;
    // Vault and standalone task bodies are JSON. Their attachment IDs stay intact on restore.
    const body = hasVaultFiles(note.type) || isStandaloneType(note.type)
      ? note.body
      : rewriteBodyForExport(note.body, resolvedImageExts, attachmentMap, up);
    zip.file(name, noteToMarkdown({ ...note, body }, true, folderPath));
  }
  if (!reading) {
    // Restore reads only root .md files, so the companion calendar cannot duplicate events.
    const calendar = await calendarFileForBackup(notes, settings.protectedViews);
    if (calendar) zip.file('calendar.ics', calendar);
    const manifest = buildBackupManifest(notes.length, manifestImages, manifestAttachments, folders, missing, settings);
    zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  }

  // ── 6. Generate and download ────────────────────────────────────────

  progress({ step: 'zip' });
  const bytes = (await zip.generateAsync({ type: 'uint8array' })) as Uint8Array<ArrayBuffer>;
  signal?.throwIfAborted();
  return { bytes: withZip64Counts(bytes, Object.keys(zip.files).length), missing };
}

export async function buildFullBackupZip(
  ...args: Parameters<typeof buildFullBackupZipBytes>
): Promise<{ blob: Blob; missing: MissingBlob[] }> {
  const { bytes, missing } = await buildFullBackupZipBytes(...args);
  return { blob: new Blob([bytes], { type: 'application/zip' }), missing };
}

/** Returns the pictures and files the zip could not include. The zip is
 *  saved either way, because a backup short of a few blobs beats none, and
 *  the caller says which ones are missing. */
export async function exportAllMarkdownZip(
  notes: LocalNote[],
  imageStore?: ImageStore | null,
  attachmentStore?: AttachmentStore | null,
  onProgress?: (at: ExportStep) => void,
  folders: FolderDef[] = [],
  settings: BackupSettings = {},
  signal?: SaveSignal,
  /** `privacynotes-selection` for a picked set, so it never passes for a
   *  full backup (#682). */
  fileStem?: string,
): Promise<BulkExportResult> {
  const stamp = toLocalIso(new Date());
  const filename = `${fileStem ?? 'privacynotes-backup'}-${stamp}.zip`;
  // Only a full backup carries account settings. Scope both ZIP writers
  // together so streaming a large attachment cannot widen a selection.
  if (fileStem !== undefined) {
    const selected = new Set<string>();
    for (const { folderId } of notes) {
      if (!folderId || selected.has(folderId)) continue;
      selected.add(folderId);
      for (const parent of ancestorIds(folders, folderId)) selected.add(parent);
    }
    folders = folders.filter((f) => selected.has(f.id));
    settings = { protectedViews: settings.protectedViews };
  }
  return saveMarkdownZip(filename, notes, imageStore, attachmentStore, onProgress, folders, settings, signal, false);
}

async function saveMarkdownZip(...args: Parameters<typeof streamFullBackupZip>): Promise<BulkExportResult> {
  const [filename, notes, imageStore, attachmentStore, onProgress, folders, settings, signal, reading] = args;
  if (await shouldStreamBackupZip(notes, attachmentStore)) {
    return streamFullBackupZip(...args);
  }
  try {
    const { blob, missing } = await buildFullBackupZip(notes, imageStore, attachmentStore, onProgress, folders, settings, signal, reading, Boolean(attachmentStore?.openAttachmentStream));
    return { missing, ...(await saveBulkBlob(blob, filename, signal)) };
  } catch (err) {
    if (err instanceof Error && err.name === 'Format2TooLargeError' && attachmentStore?.openAttachmentStream) {
      return streamFullBackupZip(...args);
    }
    throw err;
  }
}

/**
 * Only the notes, as Markdown files in a zip (#682): no tasks, journal
 * entries, events, vault items, bookmarks, contacts or drawings, and nothing
 * from the trash. Each note sits in its folder's directory, with its
 * pictures and files beside the full backup's images/ and files/ folders.
 * It is a reading copy: no manifest.json, so the Restore tab does not take
 * it; Import > Markdown reads it back, folders included.
 */
export async function exportNotesMarkdownZip(
  notes: LocalNote[],
  imageStore?: ImageStore | null,
  attachmentStore?: AttachmentStore | null,
  onProgress?: (at: ExportStep) => void,
  folders: FolderDef[] = [],
  signal?: SaveSignal,
): Promise<BulkExportResult> {
  const only = notes.filter((n) => n.type === 'note' && n.deleted !== 1 && n.trashed !== 1);
  const stamp = toLocalIso(new Date());
  const filename = `privacynotes-notes-${stamp}.zip`;
  return saveMarkdownZip(filename, only, imageStore, attachmentStore, onProgress, folders, {}, signal, true);
}
