import type { LocalNote } from './db';
import { parseSizeToBytes } from './formatBytes';
import { editedAtOf } from './notesViewUtils';
import { IMAGE_REF_RE, isMail, isPdf, isPictureMime, isRichDoc, isText, type MediaRef } from './mediaRefs';
import { markdownLinks, MEDIA_PICTURE } from './linkScan';
import { unescapeMarkdownText } from './fileNames';
import { noteFileLinks } from './vaultBody';

/** A type tab, or `unused`: the files no note uses. */
export type FileType = 'all' | 'image' | 'audio' | 'document' | 'unused';

export interface FileItem {
  uuid: string;
  /** Reused content has one UUID but can appear more than once in the same note. */
  occurrence?: number;
  /** 'image' for pn:img/, 'attachment' for pn:file/ */
  kind: 'image' | 'attachment';
  /** Original filename (attachments) or 'Image' (images) */
  name: string;
  /** Each placement can give the same picture a different name. */
  downloadName?: string;
  /** What the row shows, sorts and searches by: the note's title when the
   *  note is one file and nothing else, so renaming either name renames the
   *  row; otherwise `name`. Type labels and downloads keep reading `name`,
   *  which carries the extension. */
  label: string;
  /** MIME type if known */
  mime: string;
  /** Original file size in bytes (0 if unknown) */
  size: number;
  /** Pre-formatted size string from the link (e.g. "164.2 KB"), shown as-is
   *  so the Files tile matches the note excerpt exactly. Empty if unknown. */
  sizeLabel: string;
  /** Parent note ID */
  noteId: string;
  /** Parent note title */
  noteTitle: string;
  /** The parent note's "last edited" date */
  editedAt: string;
  /** Parent note createdAt */
  createdAt: string;
  /** true when the parent note is a dedicated file container (`type === 'file'`)
   *  vs an image/attachment embedded in a content note. */
  standalone: boolean;
  /** Whether the parent note is starred/pinned. */
  starred: boolean;
  /** Parent note's read-only flag. */
  locked: boolean;
  /** Parent note's PIN-protected flag. */
  pinProtected: boolean;
  /** Parent note's tags. */
  tags: string[];
  /** Parent note's folder, or null when unfiled. Feeds the folder chip. */
  folderId: string | null;
}

/** Stable identity for one visible occurrence in the Files list. */
export function fileItemKey(item: Pick<FileItem, 'noteId' | 'uuid' | 'occurrence'>): string {
  return `${item.noteId}:${item.uuid}:${item.occurrence ?? 0}`;
}

/** Categorize a FileItem into a filter bucket. */
export function fileCategory(item: FileItem): 'image' | 'audio' | 'document' {
  if (item.kind === 'image') return 'image';
  if (item.mime.startsWith('audio/')) return 'audio';
  if (item.mime.startsWith('image/')) return 'image';
  return 'document';
}

/** Extract all file items from a set of notes. */
export function extractFileItems(notes: LocalNote[]): FileItem[] {
  const items: FileItem[] = [];
  for (const note of notes) {
    if (!note.body) continue;
    const hasImg = note.body.includes('pn:img');
    const hasFile = note.body.includes('pn:file');
    if (!hasImg && !hasFile) continue;
    const noteTitle = note.title || 'Untitled';
    const isStandaloneFile = note.type === 'file';
    const seenUuids = new Map<string, number>();
    const nextOccurrence = (uuid: string) => {
      const count = seenUuids.get(uuid) ?? 0;
      seenUuids.set(uuid, count + 1);
      return count;
    };
    let m: RegExpExecArray | null;
    let imgIdx = 0;
    if (hasImg) {
      const names = new Map(markdownLinks(note.body, { ...MEDIA_PICTURE, balancedLabel: true }).map(link =>
        [link.index + link.text.length + '![]('.length, unescapeMarkdownText(link.text).trim()] as const));
      IMAGE_REF_RE.lastIndex = 0;
      while ((m = IMAGE_REF_RE.exec(note.body)) !== null) {
        imgIdx++;
        const uuid = m[1]!;
        const downloadName = names.get(m.index);
        const name = imgIdx === 1 ? `Image, ${noteTitle}` : `Image ${imgIdx}, ${noteTitle}`;
        items.push({
          uuid,
          occurrence: nextOccurrence(uuid),
          kind: 'image',
          name,
          label: name,
          ...(downloadName && { downloadName }),
          mime: 'image/*',
          size: 0,
          sizeLabel: '',
          noteId: note.id,
          noteTitle,
          editedAt: editedAtOf(note),
          createdAt: note.createdAt,
          standalone: false,
          starred: note.starred === 1,
          locked: note.locked === 1,
          pinProtected: note.pinProtected === 1,
          tags: note.tags ?? [],
          folderId: note.folderId ?? null,
        });
      }
    }
    const links = hasFile ? noteFileLinks(note) : [];
    // A file item holding one file follows the note title; a multi-file note keeps each file's own name.
    const soleFile = isStandaloneFile && links.length === 1 && imgIdx === 0 && !!note.title;
    for (const link of links) {
      const sizeStr = link.size;
      const name = unescapeMarkdownText(link.name) || 'Attachment';
      items.push({
        uuid: link.uuid,
        occurrence: nextOccurrence(link.uuid),
        kind: 'attachment',
        name,
        label: soleFile ? noteTitle : name,
        mime: link.mime || 'application/octet-stream',
        size: parseSizeToBytes(sizeStr),
        sizeLabel: sizeStr.trim(),
        noteId: note.id,
        noteTitle,
        editedAt: editedAtOf(note),
        createdAt: note.createdAt,
        standalone: isStandaloneFile,
        starred: note.starred === 1,
        locked: note.locked === 1,
        pinProtected: note.pinProtected === 1,
        tags: note.tags ?? [],
        folderId: note.folderId ?? null,
      });
    }
  }
  items.sort((a, b) => (a.editedAt > b.editedAt ? -1 : a.editedAt < b.editedAt ? 1 : 0));
  return items;
}

/**
 * The Files rows of notes the PIN guards right now: one per note, named by the
 * note's title and carrying nothing its body says about the files in it.
 */
function listedWhileGated(items: FileItem[], gated: ReadonlySet<string>): FileItem[] {
  if (gated.size === 0) return items;
  const seen = new Set<string>();
  const out: FileItem[] = [];
  for (const item of items) {
    if (!gated.has(item.noteId)) out.push(item);
    else if (!seen.has(item.noteId)) {
      seen.add(item.noteId);
      out.push({ ...item, kind: 'attachment', name: item.noteTitle, label: item.noteTitle, mime: '', size: 0, sizeLabel: '' });
    }
  }
  return out;
}

/** The rows the Files list draws before its type filter, search and sort: the
 *  gate and the locked and protected switches. The status bar counts these
 *  rows, so the two never disagree. */
export function visibleFileItems(
  items: FileItem[],
  gated: ReadonlySet<string>,
  prefs: { showLocked: boolean; showProtected: boolean },
): FileItem[] {
  let out = listedWhileGated(items, gated);
  if (!prefs.showLocked) out = out.filter((f) => !f.locked);
  if (!prefs.showProtected) out = out.filter((f) => !f.pinProtected);
  return out;
}

/** Whether a file row is pinned in Files: only a standalone file item
 *  (`type === 'file'`) pins here. Pinning a content note does not pin every
 *  embedded image or attachment inside it to the top of Files. */
export function isFilePinned(item: Pick<FileItem, 'standalone' | 'starred'>): boolean {
  return item.standalone && item.starred;
}

/** A picture the grid can draw and the viewer can show. */
export function isPictureFileItem(item: FileItem): boolean {
  return item.kind === 'image' || isPictureMime(item.mime);
}

/** A stored PDF: the grid draws its first page, and the viewer reads it. */
export function isPdfFileItem(item: FileItem): boolean {
  return item.kind === 'attachment' && isPdf(item.mime, item.name);
}

/** A file whose grid tile shows the file itself: a picture or a PDF's first page. */
export function hasCoverFileItem(item: FileItem): boolean {
  return isPictureFileItem(item) || isPdfFileItem(item);
}

/** Anything the viewer can open: a picture, a PDF, a saved email, a plain-text file or a rich document. */
export function isViewableFileItem(item: FileItem): boolean {
  return hasCoverFileItem(item) || (item.kind === 'attachment' && (isMail(item.mime, item.name) || isText(item.mime, item.name) || isRichDoc(item.mime, item.name)));
}

/**
 * The note ids a drag of `item` carries, or none when it does not drag. Only
 * a standalone file drags; in selection mode only a selected one, and it
 * carries every selected standalone file in `shown`.
 */
export function fileDragIds(
  item: FileItem,
  shown: readonly FileItem[],
  isSelected: (f: FileItem) => boolean,
  selecting: boolean,
): string[] {
  if (!item.standalone) return [];
  if (!selecting) return [item.noteId];
  if (!isSelected(item)) return [];
  return [...new Set(shown.filter((f) => f.standalone && isSelected(f)).map((f) => f.noteId))];
}

export function fileItemMediaRef(item: FileItem): MediaRef {
  return item.kind === 'image'
    ? { noteId: item.noteId, src: `pn:img/${item.uuid}`, name: item.name, mime: '', ...(item.downloadName && { downloadName: item.downloadName }) }
    : { noteId: item.noteId, src: `pn:file/${item.uuid}`, name: item.name, mime: item.mime };
}

/** Derive a short filetype label from mime or filename extension. */
export function getFileTypeLabel(item: FileItem): string {
  if (item.kind === 'image') return 'image';
  const dot = item.name.lastIndexOf('.');
  if (dot > 0) {
    const ext = item.name.slice(dot + 1).toLowerCase();
    if (ext.length <= 5) return ext;
  }
  const slash = item.mime.indexOf('/');
  if (slash > 0) {
    const sub = item.mime.slice(slash + 1);
    if (sub !== 'octet-stream' && sub.length <= 10) return sub;
  }
  return 'file';
}
