import { isZipHeader, readHeadBytes } from './officeCommon';
import type JSZip from 'jszip';
import i18n from '../i18n';
import { mediaTooLargeWarning, zipEntryText } from './zipEntry';
import type { FolderDef } from '../folders';
import { SUPPORTED_EXT } from '../markdownFolder/adapter';
import { commonRootPrefix } from './folderImport';
import { withBareLinks } from './bareLinks';
import type { ImportedNote, ParsedImport } from './types';
import { parseOneMd, readImportText, type ParsedOne } from './markdownFile';

export { parseFrontMatterDate, parseMarkdownFile } from './markdownFile';

const msg = (key: string, options: Record<string, unknown> = {}): string => i18n.t(`importLog:markdown.${key}`, options);

/**
 * Markdown importer: a .zip of .md files (PrivacyNotes exports included) or one
 * file, with or without YAML front matter, any file the Markdown folder adapter
 * opens (`.txt` too: Nextcloud Notes writes it by default). A zip's subfolders
 * become folders and linked images and attachments come along.
 */

/** Directories, hidden files and the junk a Mac leaves in a zip. */
export function shouldSkip(path: string): boolean {
  if (path.startsWith('__MACOSX/') || path.includes('/__MACOSX/')) return true;
  if (path.startsWith('.')) return true;
  const name = path.split('/').pop() ?? '';
  return name.startsWith('.');
}

async function parseZip(
  file: File,
  onProgress?: (msg: string) => void,
  links: 'filenames' | 'resolved' = 'filenames',
  prepared?: JSZip,
): Promise<{
  notes: ImportedNote[];
  folders: FolderDef[];
  blobs: Map<string, { data: Uint8Array; mime: string; name: string }>;
  skippedAttachments: number;
  tooLarge: number;
  fmCount: number;
  inlineTagCount: number;
}> {
  onProgress?.(i18n.t('importLog:shared.readingZip'));
  const [{ openZip }, { ATTACHMENT_EXT }, { FileKeys, fileResolver, keyFileRefs, readKeyedFiles }] =
    await Promise.all([import('./zipOpen'), import('./blobImport'), import('./fileRefs')]);
  const zip = prepared ?? await openZip(file);

  const allPaths: string[] = [];
  zip.forEach((path, entry) => {
    if (!entry.dir && !shouldSkip(path)) allPaths.push(path);
  });
  const prefix = commonRootPrefix(allPaths);
  const { refusePrivacyNotesBackupZip, rebuildFolders } = await import('./privacynotes');
  await refusePrivacyNotesBackupZip(zip, prefix);

  const mdFiles: [string, JSZip.JSZipObject][] = [];
  const files = new Map<string, JSZip.JSZipObject>();
  zip.forEach((path, entry) => {
    if (entry.dir || shouldSkip(path)) return;
    const rel = prefix ? path.slice(prefix.length) : path;
    if (SUPPORTED_EXT.test(rel)) mdFiles.push([rel, entry]);
    else if (ATTACHMENT_EXT.test(rel)) files.set(rel, entry);
  });

  onProgress?.(msg('foundFiles', { count: mdFiles.length }));

  // Subfolders become real folders at any depth. The title still comes from
  // the BASENAME: a file's folder is where it lives, never part of its name.
  const dirOf = (rel: string) => rel.split('/').slice(0, -1).filter(Boolean).join('/');

  // The writer may put both a note and its attachments under the only
  // top-level directory. Match the original paths before removing a wrapper.
  const { safeAttachmentName } = await import('../export/attachments');
  const resolve = fileResolver(files.keys());
  const keys = new FileKeys('mdfile');
  const parsedByPath = new Map<string, ParsedOne>();
  const portableRoots = new Map<string, string>();
  let done = 0;
  const read = async (rel: string, entry: JSZip.JSZipObject) => {
    const text = await zipEntryText(entry);
    const parsed = parseOneMd(text, rel.split('/').pop() ?? rel, entry.date ?? null);
    const dir = dirOf(rel);
    if (parsed.readingCopy && /\.md$/i.test(rel)) {
      const writtenDir = (parsed.note.folderPath ?? []).map((name) => safeAttachmentName(name, '')).join('/');
      if (writtenDir === dirOf(entry.name)) portableRoots.set(rel, '');
      else if (writtenDir === dir) portableRoots.set(rel, prefix);
    }
    if (dir && !portableRoots.has(rel)) parsed.note.folderPath = dir.split('/').filter(Boolean);
    parsed.note.sourceKey = rel;
    parsedByPath.set(rel, parsed);
    if (++done % 50 === 0) {
      onProgress?.(i18n.t('importLog:shared.parsed', { done, total: mdFiles.length }));
    }
  };

  // Only .md entries can be exported notes. Recognize all of them first so
  // a link between two notes in docs/ cannot claim one as an attachment.
  for (const [rel, entry] of mdFiles) {
    if (/\.md$/i.test(rel)) await read(rel, entry);
  }
  for (const [rel, root] of portableRoots) {
    const { note } = parsedByPath.get(rel)!;
    const up = '../'.repeat(note.folderPath?.length ?? 0);
    note.body = keyFileRefs(note.body, dirOf(prefix + rel), (target) => {
      if (!target.startsWith(up)) return null;
      const path = target.slice(up.length);
      if (!/^(?:docs|files|audio|video|images)\/[^/]+$/.test(path)) return null;
      const file = zip.files[root + path];
      if (!file || file.dir || shouldSkip(file.name)) return null;
      const key = file.name.slice(prefix.length);
      if (portableRoots.has(key)) return null;
      files.set(key, file);
      return key;
    }, keys);
  }
  for (const [rel, entry] of mdFiles) {
    if (!files.has(rel) && !parsedByPath.has(rel)) await read(rel, entry);
  }

  const paths = mdFiles.map(([rel]) => rel).filter((rel) => !files.has(rel));
  const parsed = paths.map((path) => parsedByPath.get(path)!);
  const fmCount = parsed.filter((item) => item.hadFrontMatter).length;
  const inlineTagCount = parsed.filter((item) => item.hadInlineTags).length;
  const notes = parsed.map((item) => item.note);
  const { folders } = rebuildFolders(notes);
  // Some importers have already matched links against the final titles.
  if (links === 'filenames') {
    const { rewriteImportedNoteLinks } = await import('./importedNoteLinks');
    rewriteImportedNoteLinks(notes, paths.map((path) => portableRoots.has(path) ? null : path), prefix);
  }

  // Only files a note actually links to, on the same reasoning as obsidian.ts:
  // an unreferenced blob is storage quota spent to render nothing. Each link
  // is resolved from the note's own folder and gets a fixed-width key
  // (fileRefs.ts).
  for (const [i, rel] of paths.entries()) {
    notes[i]!.body = keyFileRefs(notes[i]!.body, dirOf(rel), resolve, keys);
  }
  const { blobs, tooLarge } = await readKeyedFiles(keys, files, notes, (done, total) =>
    onProgress?.(i18n.t('importLog:shared.readingAttachments', { done, total })),
  );
  const skippedAttachments = files.size - keys.size;

  return { notes, folders, blobs, skippedAttachments, tooLarge, fmCount, inlineTagCount };
}

function parseSingleMd(file: File, text: string): ParsedOne {
  const fileDate = file.lastModified ? new Date(file.lastModified) : null;
  return parseOneMd(text, file.name, fileDate);
}

export const parseMarkdown = withBareLinks(readMarkdown);

async function readMarkdown(
  file: File,
  onProgress?: (msg: string) => void,
  links: 'filenames' | 'resolved' = 'filenames',
  prepared?: JSZip,
): Promise<ParsedImport> {
  const isZip = prepared ||
    file.name.toLowerCase().endsWith('.zip') ||
    /\bzip\b/i.test(file.type) || isZipHeader(await readHeadBytes(file, 4));

  const { notes, folders, blobs, skippedAttachments, tooLarge, fmCount, inlineTagCount } = isZip
    ? await parseZip(file, onProgress, links, prepared)
    : await (async () => {
        const one = parseSingleMd(file, await readImportText(file));
        const notes = [one.note];
        const folders = one.note.folderPath ? (await import('./privacynotes')).rebuildFolders(notes).folders : [];
        return {
          notes,
          folders,
          blobs: new Map<string, { data: Uint8Array; mime: string; name: string }>(),
          skippedAttachments: 0,
          tooLarge: 0,
          fmCount: one.hadFrontMatter ? 1 : 0,
          inlineTagCount: one.hadInlineTags ? 1 : 0,
        };
      })();

  const transforms: string[] = [];
  if (fmCount > 0) {
    transforms.push(
      msg('restoredFrontMatter')
    );
  }
  if (inlineTagCount > 0) {
    transforms.push(
      msg('readHashtags', { count: inlineTagCount })
    );
  }
  if (folders.length > 0) {
    const filed = notes.filter((n) => n.folderId).length;
    transforms.push(
      msg('rebuiltFolders', { count: folders.length, filed: i18n.t('importLog:shared.filedNotes', { count: filed }) })
    );
  }
  if (blobs.size > 0) {
    const images = [...blobs.values()].filter((b) => b.mime.startsWith('image/')).length;
    const files = blobs.size - images;
    const parts: string[] = [];
    if (images > 0) parts.push(i18n.t('importLog:shared.imageCount', { count: images }));
    if (files > 0) parts.push(i18n.t('importExport:missing.files', { count: files }));
    transforms.push(msg('broughtAcross', { parts: parts.length === 2 ? i18n.t('importExport:missing.both', { pictures: parts[0], files: parts[1] }) : parts[0] }));
  }

  const warnings: string[] = [];
  if (skippedAttachments > 0) {
    warnings.push(
      i18n.t('importLog:shared.skippedUnlinked', { count: skippedAttachments })
    );
  }
  if (tooLarge > 0) warnings.push(mediaTooLargeWarning(tooLarge));

  return {
    notes,
    warnings,
    transforms,
    source: 'markdown-folder',
    folders: folders.length > 0 ? folders : undefined,
    blobs: blobs.size > 0 ? blobs : undefined,
  };
}
