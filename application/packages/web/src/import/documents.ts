/**
 * Documents importer: .docx (OOXML), .odt (OpenDocument Text), and .zip archives of them (Word,
 * Google Docs, LibreOffice Writer, Pages exports, Google Drive Takeout). A .docx holds
 * `word/document.xml`, an .odt `content.xml`. Legacy binary .doc (OLE2) and encrypted .docx/.odt
 * are refused with a plain message on how to re-save as .docx or .odt.
 */
import type JSZip from 'jszip';
import i18n from '../i18n';
import { withBareLinks } from './bareLinks';
import { FileKeys } from './fileRefs';
import { buildFolderTree, commonRootPrefix } from './folderImport';
import { cleanPath, isJunkEntry } from './importHelpers';
import {
  fileFallbackIso,
  findZipEntry,
  isOle2Header,
  isZipHeader,
  readHeadBytes,
  titleFromFileName,
} from './officeCommon';
import { parseDocxZip } from './documentDocx';
import { msg, type DocStats, type DocOutput } from './documentCommon';
import { parseOdtZip } from './documentOdt';
import { refusePrivacyNotesBackupZip } from './privacynotes';
import type { ImportBlob, ImportedNote, ParsedImport } from './types';
import { ImportBudget, mediaTooLargeWarning, zipEntryBytes } from './zipEntry';
import { openZip } from './zipOpen';

/* ------------------------------------------------------------------ */
/* Main entry point                                                    */
/* ------------------------------------------------------------------ */

type SupportedDocExt = '.docx' | '.odt';

function documentExt(name: string): SupportedDocExt | '.doc' | '.zip' | null {
  const lower = name.toLowerCase();
  if (lower.endsWith('.docx')) return '.docx';
  if (lower.endsWith('.odt')) return '.odt';
  if (lower.endsWith('.doc')) return '.doc';
  if (lower.endsWith('.zip')) return '.zip';
  return null;
}

function recordDocNote(
  output: DocOutput,
  fileName: string,
  parentSegments: string[],
  notes: ImportedNote[],
  dirPaths: Set<string>,
  stats: DocStats,
): void {
  if (output.truncated) stats.leftOut.push(fileName);
  if (!output.body.trim()) return;
  stats.docCount++;
  if (output.hadFormatting) stats.formattedDocs++;
  stats.tableCount += output.tableCount;
  if (output.hadChecklist) stats.checklistDocs++;

  const dirKey = parentSegments.join('/');
  if (dirKey) dirPaths.add(dirKey);

  notes.push({
    title: titleFromFileName(fileName),
    body: output.body,
    tags: [],
    createdAt: output.createdAt,
    updatedAt: output.updatedAt,
    ...(parentSegments.length > 0 ? { folderPath: parentSegments } : {}),
  });
}

async function parseDocumentsRaw(
  file: File,
  onProgress?: (msg: string) => void,
  budget = new ImportBudget(undefined, undefined, 1024 * 1024 * 1024),
): Promise<ParsedImport> {
  onProgress?.(i18n.t('importExport:status.readingFile'));
  const ext = documentExt(file.name);
  const head = await readHeadBytes(file);
  const fallbackIso = fileFallbackIso(file);

  if (ext === '.doc') {
    throw new Error(msg('legacyDoc'));
  }
  if ((ext === '.docx' || ext === '.odt') && isOle2Header(head)) {
    throw new Error(msg('encrypted'));
  }

  const notes: ImportedNote[] = [];
  const warnings: string[] = [];
  const transforms: string[] = [];
  const dirPaths = new Set<string>();
  const blobs = new Map<string, ImportBlob>();
  const fileKeys = new FileKeys('docimg');
  const stats: DocStats = {
    docCount: 0,
    formattedDocs: 0,
    tableCount: 0,
    imageCount: 0,
    checklistDocs: 0,
    tooLargeMedia: 0,
    skippedLegacyDoc: 0,
    skippedEncrypted: 0,
    unsupportedCells: 0,
    leftOut: [],
  };

  if (ext === '.docx') {
    if (!isZipHeader(head)) throw new Error(msg('unsupportedFile'));
    const zip = await openZip(file, budget);
    const out = await parseDocxZip(zip, fallbackIso, fileKeys, blobs, stats);
    recordDocNote(out, file.name, [], notes, dirPaths, stats);
  } else if (ext === '.odt') {
    if (!isZipHeader(head)) throw new Error(msg('unsupportedFile'));
    const zip = await openZip(file, budget);
    const out = await parseOdtZip(zip, fallbackIso, fileKeys, blobs, stats);
    recordDocNote(out, file.name, [], notes, dirPaths, stats);
  } else if (ext === '.zip' || isZipHeader(head)) {
    onProgress?.(i18n.t('importLog:shared.readingZip'));
    const zip = await openZip(file, budget);
    await refusePrivacyNotesBackupZip(zip);

    if (findZipEntry(zip, 'word/document.xml')) {
      const out = await parseDocxZip(zip, fallbackIso, fileKeys, blobs, stats);
      recordDocNote(out, file.name, [], notes, dirPaths, stats);
    } else if (findZipEntry(zip, 'content.xml') && findZipEntry(zip, 'mimetype')) {
      const out = await parseOdtZip(zip, fallbackIso, fileKeys, blobs, stats);
      recordDocNote(out, file.name, [], notes, dirPaths, stats);
    } else {
      const entries: { path: string; ext: SupportedDocExt; entry: JSZip.JSZipObject }[] = [];
      for (const [rawPath, entry] of Object.entries(zip.files)) {
        if (entry.dir || isJunkEntry(rawPath)) continue;
        const cleaned = cleanPath(rawPath);
        if (!cleaned) continue;
        const childExt = documentExt(cleaned);
        if (childExt === '.doc') {
          stats.skippedLegacyDoc++;
          continue;
        }
        if (childExt === '.docx' || childExt === '.odt') {
          entries.push({ path: cleaned, ext: childExt, entry });
        }
      }

      if (entries.length === 0) {
        if (stats.skippedLegacyDoc > 0) throw new Error(msg('legacyDoc'));
        throw new Error(msg('unsupportedFile'));
      }

      const prefix = commonRootPrefix(entries.map((e) => e.path));
      onProgress?.(i18n.t('importLog:shared.buildingNotes'));

      for (const item of entries) {
        const relPath = prefix ? item.path.slice(prefix.length) : item.path;
        const parts = relPath.split('/').filter(Boolean);
        const fileName = parts.pop() ?? relPath;
        const parentSegs = parts;
        const entryIso =
          item.entry.date && !Number.isNaN(item.entry.date.getTime())
            ? item.entry.date.toISOString()
            : fallbackIso;

        const bytes = await zipEntryBytes(item.entry);
        if (isOle2Header(bytes)) {
          stats.skippedEncrypted++;
          continue;
        }
        if (!isZipHeader(bytes)) continue;
        const innerZip = await openZip(bytes, budget);
        try {
          const out =
            item.ext === '.docx'
              ? await parseDocxZip(innerZip, entryIso, fileKeys, blobs, stats)
              : await parseOdtZip(innerZip, entryIso, fileKeys, blobs, stats);
          recordDocNote(out, fileName, parentSegs, notes, dirPaths, stats);
        } catch (err) {
          if (err instanceof Error && err.message === msg('encrypted')) {
            stats.skippedEncrypted++;
            continue;
          }
          throw err;
        }
      }
    }
  } else {
    throw new Error(msg('unsupportedFile'));
  }

  if (notes.length === 0) {
    if (stats.skippedEncrypted > 0) throw new Error(msg('encrypted'));
    throw new Error(msg('emptyFile'));
  }

  const { folders, dirToFolderId } = buildFolderTree([...dirPaths]);
  let filedCount = 0;
  for (const note of notes) {
    if (note.folderPath && note.folderPath.length > 0) {
      const id = dirToFolderId.get(note.folderPath.join('/'));
      if (id) {
        note.folderId = id;
        filedCount++;
      }
    }
  }

  if (stats.formattedDocs > 0) {
    transforms.push(i18n.t('importLog:shared.preservedFormatting', { count: stats.formattedDocs }));
  }
  if (stats.tableCount > 0) {
    transforms.push(i18n.t('importLog:shared.tables', { count: stats.tableCount }));
  }
  if (stats.checklistDocs > 0) {
    transforms.push(i18n.t('importLog:shared.checklists', { count: stats.checklistDocs }));
  }
  if (stats.imageCount > 0) {
    transforms.push(i18n.t('importLog:shared.foundImages', { count: stats.imageCount }));
  }
  if (folders.length > 0) {
    transforms.push(
      msg('rebuiltFolders', {
        count: folders.length,
        filed: i18n.t('importLog:shared.filedNotes', { count: filedCount }),
      }),
    );
  }

  if (stats.tooLargeMedia > 0) {
    warnings.push(mediaTooLargeWarning(stats.tooLargeMedia));
  }
  if (stats.skippedLegacyDoc > 0) {
    warnings.push(msg('skippedLegacyDoc', { count: stats.skippedLegacyDoc }));
  }
  if (stats.skippedEncrypted > 0) {
    warnings.push(msg('skippedEncrypted', { count: stats.skippedEncrypted }));
  }
  if (stats.unsupportedCells) warnings.push(i18n.t('importLog:shared.unsupportedCells', { count: stats.unsupportedCells }));
  for (const name of stats.leftOut) warnings.push(i18n.t('importLog:shared.partLeftOut', { file: name }));

  return {
    notes,
    warnings,
    transforms,
    source: 'documents',
    ...(blobs.size > 0 ? { blobs } : {}),
    ...(folders.length > 0 ? { folders } : {}),
  };
}

export const parseDocuments = withBareLinks(parseDocumentsRaw);
