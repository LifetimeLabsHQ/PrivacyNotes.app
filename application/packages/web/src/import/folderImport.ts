/**
 * Shared folder-structure helpers for imports.
 *
 * Kept free of JSZip and other heavy deps so both the Obsidian parser
 * (which builds the tree) and the import modal (which decides folder
 * tagging) can pull from here without dragging the zip library onto the
 * modal's boot-path bundle.
 */
import {
  canCreateChild,
  createFolder,
  type FolderDef,
} from '../folders';
import { normalizeTag } from '../notesRepo';
import type { ImportedNote } from './types';

/**
 * The single wrapper directory that every path in a zip shares, with its
 * trailing slash, or '' when there is none.
 *
 * People zip the folder, not its contents, so a vault arrives as
 * `MyNotes/note.md` and the wrapper is not part of anybody's structure. Only
 * ONE level is stripped on purpose: a second shared segment is a real folder
 * the user made (a vault whose notes all live under `Notes/`), and eating it
 * would silently flatten the tree by one.
 */
export function commonRootPrefix(paths: string[]): string {
  const first = paths[0];
  if (!first) return '';
  const slash = first.indexOf('/');
  if (slash <= 0) return '';
  const candidate = first.slice(0, slash + 1);
  return paths.every((p) => p.startsWith(candidate)) ? candidate : '';
}

/**
 * Split a `folder: A/B/C` front-matter value into path segments.
 *
 * The readable counterpart to `folderId`, written by `noteToMarkdown` and
 * read by BOTH markdown importers, which is why it lives here rather than
 * privately in one of them. It takes the value exactly as written and is the
 * inverse of the writer: a quoted value loses its quotes and their `\"`
 * escapes first, then `\/` is a slash inside a name, `\\` a backslash inside
 * one, and a bare `/` ends a name.
 *
 * A backslash before anything else is kept as it stands, so a file whose
 * writer left backslashes unescaped still reads. Such a file is ambiguous in
 * two places, and both read the escaped way: a parent name ending in a
 * backslash was written as `\/`, the bytes of a slash inside a name, so the
 * parent and its child come back as one folder; and `\\` comes back as one
 * backslash. The saved `folderId` still files those notes in their own
 * folder when the restore is into the account that wrote the file.
 */
export function parseFolderPath(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  let s = raw.trim();
  if (s.length > 1 && s.startsWith('"') && s.endsWith('"')) {
    s = s.slice(1, -1).replace(/\\"/g, '"');
  }
  const segs: string[] = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const next = s[i + 1];
    if (s[i] === '\\' && (next === '/' || next === '\\')) { cur += next; i++; continue; }
    if (s[i] === '/') { segs.push(cur); cur = ''; continue; }
    cur += s[i];
  }
  segs.push(cur);
  return segs.map((x) => x.trim()).filter(Boolean);
}

/**
 * The most folders one import may create.
 *
 * The tree lands in the synced settings blob, so it is carried to every
 * device and walked on every boot, and nothing else bounds it: a zip filename
 * field holds 65,535 bytes, so a few kilobytes of crafted entries produced
 * tens of thousands of folders. The number is generous against a real vault -
 * a large Obsidian library runs to a few hundred - and refusing the rest
 * leaves an import that is merely incomplete rather than an account that is
 * slow for ever.
 */
export const IMPORT_FOLDER_LIMIT = 2_000;

/**
 * Build a folder tree from a set of directory paths (e.g. an Obsidian
 * vault's subfolders), rebuilding the full path as real folders at any
 * depth.
 *
 * A slash is always a delimiter here, because no directory name can hold
 * one. Our own backup names folders that can, so it rebuilds its tree from
 * the decoded name paths instead (`import/privacynotes.ts`).
 *
 * Returns the created folder defs plus a map from each input directory
 * path to the id of the deepest folder created for it (for note.folderId).
 */
export function buildFolderTree(dirPaths: string[]): {
  folders: FolderDef[];
  dirToFolderId: Map<string, string>;
} {
  const { folders, keyToFolderId } = buildFolderTreeFromSegments(
    [...new Set(dirPaths)].filter(Boolean).sort().map((dir) => ({ key: dir, segments: dir.split('/').filter(Boolean) })),
  );
  return { folders, dirToFolderId: keyToFolderId };
}

/** Build a folder tree from explicit segment arrays so folder names containing `/` stay intact. */
export function buildFolderTreeFromSegments(
  entries: readonly { key: string; segments: readonly string[] }[],
): {
  folders: FolderDef[];
  keyToFolderId: Map<string, string>;
} {
  let folders: FolderDef[] = [];
  const segPathToId = new Map<string, string>();
  const keyToFolderId = new Map<string, string>();
  const sorted = [...entries].sort((a, b) => a.key.localeCompare(b.key));

  for (const { key, segments } of sorted) {
    let parentId: string | null = null;
    let accum = '';
    let deepestId: string | null = null;

    for (const seg of segments) {
      const clean = seg.trim();
      if (!clean) continue;
      accum = accum ? `${accum}\u0000${clean}` : clean;
      const existing = segPathToId.get(accum);
      if (existing) {
        parentId = existing;
        deepestId = existing;
        continue;
      }
      if (folders.length >= IMPORT_FOLDER_LIMIT) break;
      if (!canCreateChild(folders, parentId)) break;
      const res = createFolder(folders, clean, parentId);
      if (!res) break;
      folders = res.folders;
      segPathToId.set(accum, res.created.id);
      parentId = res.created.id;
      deepestId = res.created.id;
    }

    if (deepestId) keyToFolderId.set(key, deepestId);
  }

  return { folders, keyToFolderId };
}

/**
 * Add folder-derived tags to notes carrying a folderPath.
 *
 * Only applies when alsoTagFolders is true (the "also tag by folder"
 * import option, on by default for free users) - those folder levels are
 * already navigable as real folders, so tagging them too is an add-on, not
 * a fallback.
 */
export function withFolderPathTags(
  notes: ImportedNote[],
  alsoTagFolders: boolean,
): ImportedNote[] {
  if (!alsoTagFolders) return notes;
  return notes.map((n) => {
    const path = n.folderPath ?? [];
    if (path.length === 0) return n;
    const extra = path.map(normalizeTag).filter(Boolean);
    if (extra.length === 0) return n;
    const tags = [...n.tags];
    for (const t of extra) if (!tags.includes(t)) tags.push(t);
    return { ...n, tags };
  });
}
