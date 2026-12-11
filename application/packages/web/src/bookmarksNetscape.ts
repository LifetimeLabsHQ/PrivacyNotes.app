/** Netscape bookmark file writer, the reverse of import/browserBookmarks.ts
 * Browsers
 * refuse a file without the DOCTYPE line, and `<DT>` and `<p>` stay unclosed
 * on purpose: a well-formed variant is what they reject.
 */

import type { FolderDef } from './folders';
import { linkDomain, parseLinkBody } from './linkBody';
import { normalizeTag } from './notesRepo';
import { escapeHtml } from './escapeHtml';

/** The minimum a bookmark row needs to be written out. */
export interface ExportableBookmark {
  title: string;
  body: string;
  tags: string[];
  createdAt: string;
  folderId?: string | null;
}

/** The addresses a browser may be handed: a backup restore can carry other
 *  schemes, and the importing browser has no scheme check of its own. */
const WEB_ADDRESS = /^https?:\/\//i;

/** Root folder name the importer creates. Mirrors ROOT_FOLDER there. */
const IMPORT_ROOT = 'Bookmarks';

/** ISO 8601 to unix seconds, as browsers write ADD_DATE. '' when the date is missing or unparseable. */
function unixSeconds(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? '' : String(Math.floor(ms / 1000));
}

function attrs(pairs: Array<[string, string]>): string {
  return pairs
    .filter(([, v]) => v !== '')
    .map(([k, v]) => ` ${k}="${escapeHtml(v)}"`)
    .join('');
}

/**
 * Build the file. `folders` is the user's whole tree; only folders that hold
 * an exported bookmark are written, so no empty folders reach the browser.
 * A bookmark whose address is not http or https is left out and counted in
 * `report.skipped`.
 */
export function buildBookmarksHtml(
  all: ExportableBookmark[],
  folders: FolderDef[],
  report?: { skipped: number },
): string {
  const bookmarks = all.filter((b) => {
    const { url } = parseLinkBody(b.body);
    if (!url || WEB_ADDRESS.test(url)) return true;
    if (report) report.skipped += 1;
    return false;
  });
  const byId = new Map(folders.map((f) => [f.id, f]));
  const childrenOf = new Map<string | null, FolderDef[]>();
  for (const f of folders) {
    // A folder whose parent is missing becomes a root rather than stranding
    // every bookmark filed inside it.
    const parentId = f.parentId && byId.has(f.parentId) ? f.parentId : null;
    const list = childrenOf.get(parentId) ?? [];
    list.push(f);
    childrenOf.set(parentId, list);
  }
  for (const list of childrenOf.values()) list.sort((a, b) => a.order - b.order);

  // Bucket the bookmarks by folder, treating a dangling folderId as loose.
  const loose: ExportableBookmark[] = [];
  const inFolder = new Map<string, ExportableBookmark[]>();
  for (const b of bookmarks) {
    const id = b.folderId && byId.has(b.folderId) ? b.folderId : null;
    if (id === null) {
      loose.push(b);
      continue;
    }
    const list = inFolder.get(id) ?? [];
    list.push(b);
    inFolder.set(id, list);
  }

  // A folder is written only when it, or something below it, holds one.
  const occupied = new Set<string>();
  const visiting = new Set<string>();
  const fill = (f: FolderDef): boolean => {
    if (visiting.has(f.id)) return false;
    visiting.add(f.id);
    let used = (inFolder.get(f.id)?.length ?? 0) > 0;
    for (const child of childrenOf.get(f.id) ?? []) if (fill(child)) used = true;
    visiting.delete(f.id);
    if (used) occupied.add(f.id);
    return used;
  };
  for (const f of childrenOf.get(null) ?? []) fill(f);

  const out: string[] = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '',
    '<DL><p>',
  ];

  const writeBookmark = (b: ExportableBookmark, indent: string) => {
    const { url, keyword = '', keywordTag: alsoTag, notes } = parseLinkBody(b.body);
    if (!url) return;
    const name = b.title.trim() || linkDomain(url) || url;
    // The import can turn the keyword into a tag, so a tag equal to it stays
    // out of TAGS unless the body says Firefox had that tag too.
    const keywordTag = alsoTag ? '' : normalizeTag(keyword);
    const a = attrs([
      ['HREF', url],
      ['ADD_DATE', unixSeconds(b.createdAt)],
      ['SHORTCUTURL', keyword],
      ['TAGS', b.tags.filter((t) => !keywordTag || t !== keywordTag).join(',')],
    ]);
    out.push(`${indent}<DT><A${a}>${escapeHtml(name)}</A>`);
    // The notes as the description line browsers and Raindrop write.
    if (notes) out.push(`${indent}<DD>${escapeHtml(notes)}`);
  };

  const written = new Set<string>();
  const writeFolder = (f: FolderDef, depth: number) => {
    if (!occupied.has(f.id) || written.has(f.id)) return;
    written.add(f.id);
    const indent = '    '.repeat(depth);
    out.push(`${indent}<DT><H3>${escapeHtml(f.name)}</H3>`);
    out.push(`${indent}<DL><p>`);
    for (const b of inFolder.get(f.id) ?? []) writeBookmark(b, indent + '    ');
    for (const child of childrenOf.get(f.id) ?? []) writeFolder(child, depth + 1);
    out.push(`${indent}</DL><p>`);
  };

  // The importer's own "Bookmarks" root is transparent on the way out:
  // its children are written at top level so a round trip cannot nest.
  const roots = childrenOf.get(null) ?? [];
  for (const b of loose) writeBookmark(b, '    ');
  for (const f of roots) {
    if (f.name === IMPORT_ROOT) {
      for (const b of inFolder.get(f.id) ?? []) writeBookmark(b, '    ');
      for (const child of childrenOf.get(f.id) ?? []) writeFolder(child, 1);
      continue;
    }
    writeFolder(f, 1);
  }

  out.push('</DL><p>');
  return out.join('\n') + '\n';
}
