/**
 * PrivacyNotes backup importer - restores a full backup .zip produced
 * by exportAllMarkdownZip (v0.113.0+), and a .pnbackupz once it is
 * decrypted into that zip.
 *
 * Detection: zip contains manifest.json with format: "privacynotes-backup".
 *
 * Flow:
 *   1. Read manifest.json → require format "privacynotes-backup". The
 *      manifest's `version` is not read: a backup from a newer build parses
 *      with the front-matter keys this build knows and drops the rest. A
 *      note count that differs from the manifest's is a warning.
 *   2. Parse each .md file in the zip root → extract YAML frontmatter
 *      (id, type, starred, archived, trashed, locked, pinProtected, trackers, tags,
 *      timestamps, folder and folderId). The id is what applyImport matches
 *      a restore on; a backup written before ids were carried has none, and
 *      its notes come in as new ones.
 *   3. Rewrite body refs from relative paths back to pn:img/ and pn:file/ format.
 *   4. Return ParsedImport for applyImport (writes notes to Dexie).
 *   5. After applyImport: restoreBlobs() reads image/attachment files from
 *      the zip and writes them to IndexedDB with pendingUpload=1 so the
 *      next sync uploads them to Supabase.
 */

import type JSZip from 'jszip';
import i18n from '../i18n';
import { ImportTooLargeError, ZIP_MEDIA_ENTRY_LIMIT, zipEntryMedia, zipEntryText } from './zipEntry';
import { isZipHeader, readHeadBytes } from './officeCommon';
import { inspectZip } from './zipOpen';
import { backupFile, openBackupZip, reclaimAttempts, restoreStoredFile, sameCachedMedia, verifyStoredFile } from './backupMedia';
import type { BackupManifest, MissingBlob } from '../export';
import { parseTrackers, stripFrontMatterPadding, unescapeQuotes, unescapeSingleQuotes } from '../noteMarkdown';
import { FRONT_MATTER_LOCATION, FRONT_MATTER_LOCATION_NAME, LOCATION_KEY, parseFrontMatterLocation, type NoteLocation } from '../noteLocation';
import { FRONT_MATTER, SUPPORTED_EXT } from '../markdownFolder/adapter';
import type { ParsedImport, ImportedNote } from './types';
import type { NoteType, SupabaseClient } from '@notes/shared';
import { attachmentCacheKeys, attachmentCacheUuid, cachedMediaCount, db } from '../db';
import { importSession } from './importSession';
import { uploadAgainAfterRestore, uploadAgainWhatThePurgeTook } from '../imageGC';
import type { AttachmentMeta } from '../attachmentStore';
import { sha256Hex } from '../sha256Hex';
import { formatBytes } from '../formatBytes';
import { hasVaultFiles } from '../vaultBody';
import { isStandaloneType } from '../tasks/standaloneType';
import { isJunkEntry, normalizeTagList } from './importHelpers';
import { isUuid } from '../uuid';
import { cleanFileName, cleanMimeType } from '../fileNames';
import { mapOutsideCode } from './codeSegments';
import { mapPictures } from '../pictureTargets';
import { escapeHtml } from '../escapeHtml';
import { mimeFromExt } from './blobImport';
import { loadLocalSettings } from '../userSettings';
import { createFolder, validateFolders, type FolderDef } from '../folders';
import { commonRootPrefix, IMPORT_FOLDER_LIMIT, parseFolderPath } from './folderImport';

const msg = (key: string, options: Record<string, unknown> = {}): string => i18n.t(`importLog:privacynotes.${key}`, options);

// ─── YAML frontmatter parser (minimal, no dependency) ────────────────

/** Extract YAML frontmatter from a markdown string. Returns { meta, body }. */
function parseFrontmatter(md: string): { meta: Record<string, unknown>; body: string } {
  const match = md.match(FRONT_MATTER);
  if (!match) return { meta: {}, body: md };

  const yamlBlock = match[1]!;
  // The blank line after the closing fence is the format's, not the note's.
  // Keeping it grew every restored note by one blank line per backup cycle
  // (#148); see stripFrontMatterPadding for why this is not `.trim()`.
  const body = stripFrontMatterPadding(match[2]!);
  // No prototype: a `__proto__:` line is then an ordinary key (#656).
  const meta: Record<string, unknown> = Object.create(null);

  for (const line of yamlBlock.split('\n')) {
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim();
    let val = line.slice(colon + 1).trim();
    if (!key) continue;

    // A folder path is text whatever it looks like, so it is kept exactly as
    // written for parseFolderPath, which owns its quoting and escapes: a root
    // folder named 2024, true or [draft] is a name.
    if (key === 'folder') meta[key] = val;
    // Handle quoted strings
    else if (val.startsWith('"') && val.endsWith('"')) meta[key] = unescapeQuotes(val.slice(1, -1));
    else if (val.startsWith("'") && val.endsWith("'")) meta[key] = unescapeSingleQuotes(val.slice(1, -1));
    // Handle YAML arrays [a, b, c]
    else if (val.startsWith('[') && val.endsWith(']')) {
      meta[key] = val.slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean);
    }
    // Handle booleans
    else if (val === 'true') meta[key] = true;
    else if (val === 'false') meta[key] = false;
    else if (key === 'trackers' && val.startsWith('{')) meta[key] = parseTrackers(val);
    else if (val.startsWith('{')) {
      try { meta[key] = JSON.parse(val); } catch { meta[key] = val; }
    }
    // Handle numbers
    else if (/^-?\d+(\.\d+)?$/.test(val)) meta[key] = Number(val);
    // Default: string
    else meta[key] = val;
  }

  return { meta, body };
}

/** The trackers a note restores with, the place from its own `location` line
 *  put back into them. */
function withPlace(
  trackers: Record<string, unknown> | undefined,
  place: NoteLocation | undefined,
): Record<string, unknown> | undefined {
  return place ? { ...trackers, [LOCATION_KEY]: place } : trackers;
}

// ─── Body rewriting (import direction) ────────────────────────────────

/**
 * Rewrite relative attachment paths back to [name|size|mime](pn:file/<uuid>) refs.
 * Uses manifest attachment metadata to reconstruct the full link syntax.
 *
 * v2 backups name files by their original name (manifest.file); v1 backups
 * named them <uuid>.<ext>. Both resolve via a path -> uuid reverse map.
 */
function rewriteAttachmentsForImport(
  body: string,
  manifest: BackupManifest,
): string {
  // Reverse-map each on-disk path to its uuid.
  const pathToUuid = new Map<string, string>();
  for (const [uuid, info] of Object.entries(manifest.attachments || {})) {
    const file = info.file ?? `${uuid}.${extFromName(info.name)}`;
    pathToUuid.set(`${info.folder}/${file}`, uuid);
  }
  const htmlPaths = new Map<string, string>();
  if (/<img\s/i.test(body)) for (const [path, id] of pathToUuid) htmlPaths.set(escapeHtml(path), id);
  body = mapPictures(body, (ref, kind, src) => {
    const path = src ?? ref;
    const image = /^images\/([0-9a-f-]{36})\.[a-z]+$/.exec(path)?.[1];
    const file = (kind === 'html' ? htmlPaths : pathToUuid).get(path);
    const next = image && Object.hasOwn(manifest.images ?? {}, image) ? 'pn:img/' + image : file ? 'pn:file/' + file : null;
    return !src || ref === path || ref === next ? next : null;
  });
  if (!pathToUuid.size) return body;
  // Match [name](target) or [name](<target>); the angle-bracket form carries
  // names with spaces or parens. target points into an attachment folder.
  // The name may hold escaped brackets: the editor writes `scan \[1\].pdf`.
  return mapOutsideCode(body, (text) => text.replace(
    /(?<!!)\[((?:\\.|[^\]\\])*)\]\((?:<((?:audio|video|docs|files)\/[^>]+)>|((?:audio|video|docs|files)\/[^)\s]+))\)/g,
    (match, name: string, bracketed: string | undefined, bare: string | undefined) => {
      const target = bracketed ?? bare;
      if (!target) return match;
      const uuid = pathToUuid.get(target);
      if (!uuid) return match;
      const info = manifest.attachments[uuid]!;
      const fallbackName = cleanFileName(typeof info.name === 'string' ? info.name : '', 'Attachment');
      const sizeStr = formatBytes(info.size);
      const mime = cleanMimeType(info.mime) || mimeFromExt(fallbackName);
      // The link's own text first: one file can be referenced twice under
      // two names, and the manifest holds room for only one of them.
      return `[${name || fallbackName}|${sizeStr}|${mime}](pn:file/${uuid})`;
    },
  ), 'links');
}

/** File extension from a name, lowercased; 'bin' when absent. Mirrors the
 *  exporter's fallback so v1 backups (files named <uuid>.<ext>) resolve. */
function extFromName(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : 'bin';
}


// ─── Folder tree (import direction) ───────────────────────────────────

/**
 * Rebuild the folder tree the backup's notes name, and point each note that
 * carries a path at its folder in it.
 *
 * A folder is known by its parent and its whole name, never by a joined path:
 * a name may hold a slash, and a string split on slashes again cuts it in
 * two. Two siblings may also share a name, and only the `folderId` each note
 * saved tells them apart, so a folder already claimed by one saved id gives a
 * note with another its own folder of that name. `originalIds` holds the
 * claims, rebuilt id to saved id, and `reconcileImportedFolders` reuses a
 * folder still live under its saved id before it matches any name, which is
 * what puts a restore into the account that wrote the backup back exactly
 * where it was. In a vault that holds none of those ids the names decide, so
 * same-named siblings arrive there as one folder.
 */
/** Resolve the saved folder id for each segment of a note's `folderPath` from
 *  the manifest's validated folder tree. Returns null when the manifest lacks
 *  a matching chain (older zips), falling back to the leaf-only id. */
function ancestorSavedIds(
  note: ImportedNote,
  manifestById: ReadonlyMap<string, FolderDef>,
): string[] | null {
  const path = note.folderPath ?? [];
  if (path.length === 0 || !note.folderId || manifestById.size === 0) return null;
  const ids: string[] = [];
  const seen = new Set<string>();
  let cur: FolderDef | undefined = manifestById.get(note.folderId);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    ids.push(cur.id);
    cur = cur.parentId ? manifestById.get(cur.parentId) : undefined;
  }
  ids.reverse();
  if (ids.length !== path.length) return null;
  for (let i = 0; i < path.length; i++) {
    if (manifestById.get(ids[i]!)?.name !== path[i]) return null;
  }
  return ids;
}

export function rebuildFolders(notes: ImportedNote[], manifestFolders: readonly FolderDef[] = []): {
  folders: FolderDef[];
  originalIds: Map<string, string>;
  overflow: number;
} {
  let overflow = 0;
  let folders: FolderDef[] = [];
  const known = new Map<string, string>();
  const originalIds = new Map<string, string>();
  let existing: Set<string> | undefined;
  const manifestById = new Map(manifestFolders.map((f) => [f.id, f]));
  // Note paths have first claim on the same folder budget as empty branches.
  function addFolder(name: string, parentId: string | null): string | null {
    if (folders.length >= IMPORT_FOLDER_LIMIT) return null;
    const result = createFolder(folders, name, parentId);
    if (!result) return null;
    folders = result.folders;
    return result.created.id;
  }
  // Sorted by path, so siblings land in a stable, predictable order.
  const byPath = notes
    .map((note) => ({ note, key: (note.folderPath ?? []).join('/') }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const { note } of byPath) {
    const path = note.folderPath ?? [];
    const chain = ancestorSavedIds(note, manifestById);
    let parentId: string | null = null;
    for (let depth = 0; depth < path.length; depth++) {
      const name = path[depth]!;
      const saved = chain ? chain[depth]! : (depth === path.length - 1 ? note.folderId : null);
      let key = JSON.stringify([parentId, name]);
      let id = known.get(key);
      const claimed = id ? originalIds.get(id) : undefined;
      if (saved && claimed && claimed !== saved) {
        key = JSON.stringify([parentId, name, saved]);
        id = known.get(key);
      }
      if (!id) {
        const created = addFolder(name, parentId);
        if (!created) {
          // A renamed folder can still be live even when the path budget is exhausted.
          existing ??= new Set(loadLocalSettings().folders.map((folder) => folder.id));
          if (note.folderId && existing.has(note.folderId)) parentId = note.folderId;
          else if (folders.length >= IMPORT_FOLDER_LIMIT) overflow++;
          break;
        }
        id = created;
        known.set(key, id);
      }
      if (saved && !originalIds.has(id)) originalIds.set(id, saved);
      parentId = id;
    }
    if (path.length) note.folderId = parentId;
  }
  // Notes give no path to an empty folder. Append missing branches parent
  // first without spending the import budget ahead of the notes themselves.
  const rebuilt = new Map([...originalIds].map(([id, saved]) => [saved, id]));
  const children = new Map<string | null, FolderDef[]>();
  for (const folder of manifestFolders) {
    const list = children.get(folder.parentId) ?? [];
    list.push(folder);
    children.set(folder.parentId, list);
  }
  const queue = children.get(null) ?? [];
  for (const folder of queue) {
    if (!rebuilt.has(folder.id)) {
      const parent = folder.parentId ? rebuilt.get(folder.parentId) ?? null : null;
      const id = addFolder(folder.name, parent);
      if (!id) continue;
      originalIds.set(id, folder.id);
      rebuilt.set(folder.id, id);
    }
    for (const child of children.get(folder.id) ?? []) queue.push(child);
  }
  return { folders, originalIds, overflow };
}

// ─── Detection (for Files upload routing and importer guards) ──────────

/** Optional single wrapper folder in a re-zipped archive (e.g. Safari
 *  auto-unzip followed by Finder Compress), ignoring `__MACOSX` and dotfiles. */
function backupRootPrefix(zip: JSZip): string {
  const paths: string[] = [];
  zip.forEach((path, entry) => {
    if (!entry.dir && !isJunkEntry(path)) paths.push(path);
  });
  return commonRootPrefix(paths);
}

function isBackupManifest(text: string): boolean {
  const manifest: unknown = JSON.parse(text);
  return typeof manifest === 'object' && manifest !== null &&
    (manifest as { format?: unknown }).format === 'privacynotes-backup';
}

/** True when an already-opened zip carries a PrivacyNotes backup manifest at
 *  its root (or inside a single wrapper directory). Uses the bounded text
 *  reader and swallows errors on corrupt or unrelated archives. */
async function hasPrivacyNotesBackupManifest(
  zip: JSZip,
  prefix: string = backupRootPrefix(zip),
): Promise<boolean> {
  const manifestFile = zip.file(`${prefix}manifest.json`);
  if (!manifestFile) return false;
  try {
    return isBackupManifest(await zipEntryText(manifestFile));
  } catch {
    return false;
  }
}

/** Guard for generic Markdown / Obsidian zip importers so a PrivacyNotes full
 *  backup `.zip` never flattens into duplicate plain notes or leaks Vault JSON
 *  outside the Vault. */
export async function refusePrivacyNotesBackupZip(
  zip: JSZip,
  prefix?: string,
): Promise<void> {
  if (await hasPrivacyNotesBackupManifest(zip, prefix)) {
    throw new Error(i18n.t('importLog:shared.backupUseRestore'));
  }
}

/** Classify a `.zip` uploaded in Files in one central-directory pass:
 *  - `'backup'`: PrivacyNotes full backup (`manifest.json` with `format: "privacynotes-backup"`)
 *  - `'markdown'`: archive containing at least one Markdown/text note file
 *  - `'attachment'`: anything else (HTML archive, Drawings/Calendar zips, photo
 *    zips, encrypted or corrupt zips) - store as an encrypted file attachment. */
export async function classifyFilesZip(
  file: File,
): Promise<'backup' | 'markdown' | 'attachment'> {
  try {
    if (!/\.zip$/i.test(file.name) && !/\bzip\b/i.test(file.type) && !isZipHeader(await readHeadBytes(file, 4))) {
      return 'attachment';
    }
    const index = await inspectZip(file);
    const paths = index.names.filter((name) => !name.endsWith('/') && !isJunkEntry(name));
    const prefix = commonRootPrefix(paths);
    const manifest = await index.text(`${prefix}manifest.json`);
    if (manifest !== undefined && isBackupManifest(manifest)) return 'backup';
    return paths.some((name) => SUPPORTED_EXT.test(name.slice(prefix.length))) ? 'markdown' : 'attachment';
  } catch {
    return 'attachment';
  }
}

function mediaLimitError(name: string, limit = ZIP_MEDIA_ENTRY_LIMIT) {
  return msg('oversizeMedia', { name, limit: formatBytes(limit) });
}

function entrySize(entry: JSZip.JSZipObject | null) {
  return (entry as unknown as { _data?: { uncompressedSize?: number } } | null)?._data?.uncompressedSize;
}

// ─── Parse function (returns ParsedImport for applyImport) ────────────

export async function parsePrivacyNotesBackup(
  file: File,
  onProgress?: (msg: string) => void,
): Promise<ParsedImport> {
  onProgress?.(msg('readingBackup'));
  const zip = await openBackupZip(file, mediaLimitError);
  const prefix = backupRootPrefix(zip);

  // Validate manifest
  const manifestFile = zip.file(`${prefix}manifest.json`);
  if (!manifestFile) {
    throw new Error(msg('noManifest'));
  }

  const rawManifest: unknown = JSON.parse(await zipEntryText(manifestFile, undefined, 'checksum'));
  if (typeof rawManifest !== 'object' || rawManifest === null) {
    throw new Error(msg('unrecognizedFormat', { format: String(rawManifest) }));
  }
  const manifest = rawManifest as BackupManifest;
  if (manifest.format !== 'privacynotes-backup') {
    throw new Error(msg('unrecognizedFormat', { format: manifest.format }));
  }

  onProgress?.(msg('parsingNotes'));

  // Parse all .md files at the backup root (not in subdirectories)
  const notes: ImportedNote[] = [];
  const warnings: string[] = [];

  const mdFiles = Object.keys(zip.files).filter((path) => {
    if (zip.files[path]!.dir || isJunkEntry(path)) return false;
    if (prefix && !path.startsWith(prefix)) return false;
    const rel = prefix ? path.slice(prefix.length) : path;
    return rel.endsWith('.md') && !rel.includes('/');
  });

  for (const zipPath of mdFiles) {
    const filename = prefix ? zipPath.slice(prefix.length) : zipPath;
    const content = await zipEntryText(zip.file(zipPath)!, undefined, 'checksum');
    const { meta, body } = parseFrontmatter(content);

    // The KEY decides, not its value. A backup always writes a `title` line,
    // so an empty one is a note whose author gave it no name, and the filename
    // beside it is a slug OF that title: "untitled.md", "untitled-2.md" carry
    // nothing to recover. Taking a filename there stores a stand-in as the
    // user's own title and syncs it to every device (GitHub #337). The filename
    // answers only for a zip with no title line, which this app never writes.
    const title = 'title' in meta ? String(meta.title ?? '') : filename.replace(/\.md$/, '');
    // Front matter values come back typed (numbers, lists, objects): a tag
    // is text through the tag rule, a time is text that parses, a type is
    // a word. A newer build's type stays, as it does through sync.
    const tags = Array.isArray(meta.tags)
      ? normalizeTagList(meta.tags.filter((t) => typeof t === 'string' || typeof t === 'number').map(String))
      : [];
    const stamp = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : new Date().toISOString());

    // Rewrite body refs back to internal format. The exporter leaves vault
    // and standalone task JSON bodies as they are, so their refs stay intact.
    const noteType = typeof meta.type === 'string' ? meta.type : undefined;
    const rawJson = hasVaultFiles(noteType) || isStandaloneType(noteType);
    const importBody = rawJson ? body : rewriteAttachmentsForImport(body, manifest);

    const note: ImportedNote = {
      ...(typeof meta.id === 'string' && meta.id ? { id: meta.id } : {}),
      title,
      body: importBody,
      tags,
      createdAt: stamp(meta.created),
      updatedAt: stamp(meta.updated),
      starred: meta.starred === true,
      trashed: meta.trashed === true,
      type: typeof meta.type === 'string' && meta.type ? (meta.type as NoteType) : 'note',
      locked: meta.locked === true,
      pinProtected: meta.pinProtected === true,
      archived: meta.archived === true,
      trackers: withPlace(
        (meta.trackers && typeof meta.trackers === 'object')
          ? meta.trackers as Record<string, unknown>
          : undefined,
        parseFrontMatterLocation(meta[FRONT_MATTER_LOCATION], meta[FRONT_MATTER_LOCATION_NAME]),
      ),
      folderId: typeof meta.folderId === 'string' && meta.folderId ? meta.folderId : null,
    };

    // The readable folder path, when the backup carries one. `folderId` is a
    // UUID from the account that WROTE the backup and names nothing in any
    // other vault, so the path is rebuilt into real folders below, and the
    // saved id rides along to be preferred wherever it is still a folder. A
    // backup without a `folder:` line keeps the saved id alone.
    const folderPath = parseFolderPath(
      typeof meta.folder === 'string' ? meta.folder : undefined,
    );
    if (folderPath.length > 0) note.folderPath = folderPath;

    notes.push(note);
  }

  const manifestFolders = manifest.folders !== undefined ? validateFolders(manifest.folders) : [];
  const { folders: rebuiltFolders, originalIds, overflow } = rebuildFolders(notes, manifestFolders);
  if (overflow) warnings.push(msg('folderOverflow', { count: overflow, limit: IMPORT_FOLDER_LIMIT }));

  if (notes.length === 0 && manifest.noteCount !== 0) {
    throw new Error(msg('noMarkdownFiles'));
  }

  if (notes.length !== manifest.noteCount) {
    warnings.push(
      msg('manifestMismatch', { manifestCount: manifest.noteCount, foundCount: notes.length }),
    );
  }

  // Restore writes notes before opening the media again. Check the media
  // first, one bounded stream at a time, while the library is untouched.
  const verified = new Set<JSZip.JSZipObject>();
  const cachedMedia: NonNullable<ParsedImport['cachedMedia']> = [];
  const verifyMedia = async (entry: JSZip.JSZipObject | null, id: string, image: boolean) => {
    if (!entry || verified.has(entry)) return;
    if (await zipEntryMedia(entry, 'verifyOnly')) {
      verified.add(entry);
      return;
    }
    const error = mediaLimitError(entry.name);
    if (!await cachedMediaCount(id, image)) throw new ImportTooLargeError(error);
    cachedMedia.push({ id, image, error });
  };

  // Sum blob sizes for the quota preflight, from the zip entries rather than
  // from the manifest. jszip checks an entry's declared size only after it
  // has inflated every byte, so this sum is a warning and not a bound; the
  // bounded read in zipEntryMedia is what stops a forged entry. The
  // manifest's own `size` field is whatever the file says. The declared
  // number is the fallback for an entry that is missing, where the restore
  // will skip the blob anyway.
  let blobBytes = 0;
  const blobSizes: Record<string, number> = {};
  for (const [uuid, att] of Object.entries(manifest.attachments || {})) {
    if (!isUuid(uuid) || !att || typeof att.name !== 'string') continue;
    const entry = backupAttachment(zip, prefix, uuid, att);
    let size: number;
    if (entry && 'read' in entry) {
      await verifyStoredFile(entry, percent => onProgress?.(msg('checkingLargeFile', { percent })));
      size = entry.size;
    } else {
      await verifyMedia(entry, uuid, false);
      size = entrySize(entry) ?? att.size;
    }
    if (!Number.isSafeInteger(size) || size < 0) continue;
    blobBytes += size;
    blobSizes[uuid] = size;
  }
  for (const uuid of Object.keys(manifest.images || {})) {
    if (!isUuid(uuid)) continue;
    const entry = backupPicture(zip, prefix, uuid);
    if (!entry) continue;
    await verifyMedia(entry, uuid, true);
    const size = entrySize(entry) || 200 * 1024;
    blobBytes += size;
    blobSizes[uuid] = size;
  }

  // The looks and custom themes travel opaque here; the restore validates
  // them and moves each folder look to the id its folder comes back under.
  const carried = manifest.settings && typeof manifest.settings === 'object' ? manifest.settings : undefined;
  return {
    folders: rebuiltFolders,
    originalFolderIds: originalIds,
    ...(carried ? { settings: { itemStyles: carried.itemStyles, spaceSlots: carried.spaceSlots, customThemes: carried.customThemes, customIcons: carried.customIcons, themeIcons: carried.themeIcons, factors: carried.factors, customHabits: carried.customHabits, medications: carried.medications, customTrackers: carried.customTrackers, favoriteTags: carried.favoriteTags, calendarFeeds: carried.calendarFeeds, dashboard: carried.dashboard, defaultTemplates: carried.defaultTemplates, agentFolder: carried.agentFolder, trackerSetup: carried.trackerSetup } } : {}),
    notes,
    warnings,
    transforms: [],
    source: 'privacynotes',
    blobBytes,
    ...(cachedMedia.length ? { cachedMedia } : {}),
    blobSizes,
  };
}

/**
 * What a restore of our own backup adds to the account, for the quota
 * preflight: the notes the writer would add and the files in neither
 * cache. The restore adds only what is missing (applyImport, restoreBlobs),
 * so counting the whole backup as new kept a full backup from fitting an
 * account more than half full (beta #197 item 7).
 */
export async function restoreAdds(parsed: ParsedImport): Promise<{ notes: ImportedNote[]; blobBytes: number }> {
  const { restoreAdditions } = await import('./apply');
  const notes = await restoreAdditions(parsed.notes);
  const uuids = Object.keys(parsed.blobSizes ?? {});
  if (!uuids.length) return { notes, blobBytes: 0 };
  const [images, files] = await Promise.all([
    db.imageCache.where(':id').anyOf(uuids).primaryKeys(),
    db.attachmentCache.where(':id').anyOf(uuids.flatMap(attachmentCacheKeys)).primaryKeys(),
  ]);
  const cached = new Set([...images, ...files.map(attachmentCacheUuid)]);
  let blobBytes = 0;
  for (const uuid of uuids) if (!cached.has(uuid)) blobBytes += parsed.blobSizes![uuid]!;
  return { notes, blobBytes };
}

function backupPicture(zip: JSZip, prefix: string, uuid: string) {
  for (const ext of ['webp', 'jpg', 'jpeg', 'png', 'gif', 'bmp']) {
    const entry = zip.file(`${prefix}images/${uuid}.${ext}`);
    if (entry) return entry;
  }
  return null;
}

function backupAttachment(zip: JSZip, prefix: string, uuid: string, info: BackupManifest['attachments'][string]) {
  const name = info.file || `${uuid}.${extFromName(info.name)}`;
  return backupFile(zip, `${prefix}${info.folder}/${name}`, uuid);
}

// Recovery is additive. The same id can already point at different bytes,
// including a copy restored under an account-derived id.
export async function recoverNoteCopies(file: File, parsed: ParsedImport): Promise<ParsedImport> {
  const { localAccount, restoredId } = await import('./apply');
  const account = localAccount();
  const zip = await openBackupZip(file, mediaLimitError);
  const prefix = backupRootPrefix(zip);
  const manifest: BackupManifest = JSON.parse(await zipEntryText(zip.file(`${prefix}manifest.json`)!));
  const attachments = new Map(Object.entries(manifest.attachments ?? {}));
  const notes: ImportedNote[] = [];
  const recovery = new Map<string, string>();
  const checked = new Map<string, { different: boolean; id: string; size: number }>();
  const blobSizes: Record<string, number> = {};
  for (const note of parsed.notes) {
    if (!note.id || note.trashed || (note.type ?? 'note') !== 'note') continue;
    let local = await db.notes.get(note.id);
    if (account && (!local || local.deleted)) local = await db.notes.get(await restoredId(account, note.id));
    if (!local || local.deleted || local.trashed || (local.type ?? 'note') !== 'note') continue;
    let different = note.title !== local.title || note.body !== local.body;
    const refs = new Set<string>();
    for (const [uri, kind, id] of note.body.matchAll(/pn:(img|file)\/([a-f0-9-]{36})/g)) {
      if (!id || !isUuid(id)) continue;
      refs.add(uri);
      if (!checked.has(uri)) {
        const image = kind === 'img';
        const info = attachments.get(id);
        const entry = image
          ? Object.hasOwn(manifest.images ?? {}, id) && backupPicture(zip, prefix, id)
          : info && backupAttachment(zip, prefix, id, info);
        const data = entry && 'read' in entry ? entry : entry ? await zipEntryMedia(entry, 'checksum') : null;
        const same = data && await sameCachedMedia(id, image, data);
        checked.set(uri, { different: same === false, id: same || !data ? id : crypto.randomUUID(), size: data && 'read' in data ? data.size : data?.length ?? 0 });
      }
      if (checked.get(uri)!.different) different = true;
    }
    if (!different) continue;
    for (const uri of refs) {
      const media = checked.get(uri)!;
      recovery.set(uri, media.id);
      blobSizes[media.id] = media.size;
    }
    const body = note.body.replace(/pn:(img|file)\/[a-f0-9-]{36}/g, (uri, kind) =>
      recovery.has(uri) ? `pn:${kind}/${recovery.get(uri)}` : uri);
    notes.push({
      ...note, id: undefined, body, folderId: local.folderId, folderPath: undefined,
      locked: note.locked || local.locked === 1, pinProtected: note.pinProtected || local.pinProtected === 1,
    });
  }
  return { source: 'privacynotes', notes, recovery, blobSizes, warnings: [], transforms: [] };
}

// ─── Blob restoration (called after applyImport) ─────────────────────

/**
 * Restore images and attachments from the backup zip into IndexedDB.
 *
 * Writes to imageCache/imageDedup and attachmentCache/attachmentDedup
 * with pendingUpload=1 so the next sync pass uploads them to Supabase.
 * `missing` is every blob the manifest lists that the zip does not carry,
 * plus every blob the export itself could not read (the manifest's own
 * `missing`), which the caller reports: the notes that show it come back
 * without it.
 *
 * Call this AFTER applyImport has written the notes.
 */
export async function restoreBlobs(
  file: File,
  onProgress?: (msg: string) => void,
  /** The signed-in account: a blob this device already caches that the
   *  server lacks goes up again (`uploadAgainAfterRestore`). */
  account?: { supabase: SupabaseClient; pubkey: string },
  recovery?: ReadonlyMap<string, string>,
  session = importSession(),
): Promise<{ images: number; attachments: number; missing: Pick<MissingBlob, 'id' | 'kind'>[] }> {
  const zip = await openBackupZip(file, mediaLimitError);
  const prefix = backupRootPrefix(zip);
  const manifestFile = zip.file(`${prefix}manifest.json`);
  if (!manifestFile) return { images: 0, attachments: 0, missing: [] };

  const rawManifest: unknown = JSON.parse(await zipEntryText(manifestFile, undefined, 'checksum'));
  if (typeof rawManifest !== 'object' || rawManifest === null) {
    return { images: 0, attachments: 0, missing: [] };
  }
  const manifest = rawManifest as BackupManifest;
  let imgCount = 0;
  let attCount = 0;
  const missing: Pick<MissingBlob, 'id' | 'kind'>[] = [];
  const now = new Date().toISOString();

  // Restore images
  const imageUuids = Object.keys(manifest.images || {});
  for (const sourceId of imageUuids) {
    session.check();
    const uuid = recovery ? recovery.get(`pn:img/${sourceId}`) : sourceId;
    if (!uuid || !isUuid(sourceId) || !isUuid(uuid)) continue;
    const imgFile = backupPicture(zip, prefix, sourceId);
    if (!imgFile) {
      missing.push({ id: uuid, kind: 'image' });
      continue;
    }
    // The ids come out of the archive, and a `put` replaces. Every other
    // importer mints its own id for exactly this reason, so a blob the
    // account already holds is left alone here rather than swapped for
    // whatever the file carries under the same name. Restoring your own
    // backup finds the identical bytes and loses nothing.
    if (await db.imageCache.where(':id').equals(uuid).count()) continue;
    const data = await zipEntryMedia(imgFile, 'checksum');
    if (!data) {
      missing.push({ id: uuid, kind: 'image' });
      continue;
    }
    const hash = await sha256Hex(data);

    // The bytes and their upload row in one transaction: a restore that
    // stopped between two writes left bytes no upload row named, and the
    // next restore skipped the id as cached (beta #197 item 1).
    session.check();
    await db.transaction('rw', [db.imageCache, db.imageDedup, db.attachmentCache, db.attachmentDedup], async (tx) => session.write(tx, async () => {
      await db.imageCache.put({ id: uuid, data, cachedAt: now });
      // Keyed by hash, so the same rule applies one table over: a dedup row
      // the account already has points at a blob it can actually read. When
      // it names another id (the same picture pasted on two devices is two
      // blobs), this id still needs its own upload row: the upload sweep, the
      // pending counts and a forced sign-out read only these rows.
      const known = await db.imageDedup.get(hash);
      if (!known) {
        await db.imageDedup.put({ hash, uuid, encryptedSize: 0, pendingUpload: 1 });
      } else if (known.uuid !== uuid) {
        await uploadAgainWhatThePurgeTook([uuid]);
      }
    }));
    imgCount++;
    onProgress?.(msg('restoringImages', { done: imgCount, total: imageUuids.length }));
  }

  // Restore attachments
  const attEntries = Object.entries(manifest.attachments || {});
  for (const [sourceId, info] of attEntries) {
    session.check();
    const uuid = recovery ? recovery.get(`pn:file/${sourceId}`) : sourceId;
    if (!uuid || !isUuid(sourceId) || !isUuid(uuid)) continue;
    if (!info || typeof info.name !== 'string') continue;
    const attFile = backupAttachment(zip, prefix, sourceId, info);
    if (!attFile) {
      missing.push({ id: uuid, kind: 'file' });
      continue;
    }
    if (await cachedMediaCount(uuid, false)) {
      await reclaimAttempts(uuid, session);
      continue;
    }
    const name = cleanFileName(info.name, 'Attachment');
    const mime = cleanMimeType(info.mime) || mimeFromExt(name);
    if ('read' in attFile) {
      const progress = (percent: number) => onProgress?.(msg('restoringLargeFile', { percent }));
      if (await restoreStoredFile(uuid, attFile, { name, mime, size: attFile.size }, session, progress)) attCount++;
      onProgress?.(msg('restoringFiles', { done: attCount, total: attEntries.length }));
      continue;
    }
    const data = await zipEntryMedia(attFile, 'checksum');
    if (!data) {
      missing.push({ id: uuid, kind: 'file' });
      continue;
    }
    const hash = await sha256Hex(data);
    const meta: AttachmentMeta = { name, mime, size: data.length };

    session.check();
    await db.transaction('rw', [db.imageCache, db.imageDedup, db.attachmentCache, db.attachmentDedup], async (tx) => session.write(tx, async () => {
      if (await cachedMediaCount(uuid, false)) return;
      await db.attachmentCache.add({ id: uuid, meta, data, cachedAt: now });
      const known = await db.attachmentDedup.get(hash);
      if (!known) {
        await db.attachmentDedup.put({ hash, uuid, encryptedSize: 0, pendingUpload: 1 });
      } else if (known.uuid !== uuid) {
        await uploadAgainWhatThePurgeTook([uuid]);
      }
      attCount++;
    }));
    onProgress?.(msg('restoringFiles', { done: attCount, total: attEntries.length }));
  }

  // The manifest comes from the file, so only well-formed entries count.
  for (const entry of Array.isArray(manifest.missing) ? manifest.missing : []) {
    if (typeof entry?.id === 'string' && (entry.kind === 'image' || entry.kind === 'file')) {
      if (recovery && !recovery.has(`pn:${entry.kind === 'image' ? 'img' : 'file'}/${entry.id}`)) continue;
      missing.push({ id: entry.id, kind: entry.kind });
    }
  }

  session.check();
  if (account) await uploadAgainAfterRestore(account.supabase, account.pubkey, session.current);
  return { images: imgCount, attachments: attCount, missing };
}
