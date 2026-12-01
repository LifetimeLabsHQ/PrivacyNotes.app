/**
 * A WebDAV folder's listing (docs/contrib/own-storage.md, PR 5): one
 * PROPFIND (`Depth: 1`) multistatus read into its entries, and the account's
 * files among them. Pure, so the WebDAV module (webdavBackend.ts) and the
 * setting's test round trip (ownStorageDavTest.ts) read a listing alike.
 *
 * Only files directly in the account's folder whose name is a lowercase uuid
 * count, never the folder itself or a folder in it. An answer that is not a
 * whole multistatus (cut on the way, an element left open, a response
 * without exactly one `href`) is no listing at all, and neither is one with
 * no entry for the folder itself.
 */
import { UUID_SHAPE } from '@notes/shared';
import type { BlobEntry } from './blobStore';
import { instant, unescapeXml } from './ownStorageAnswers';

/**
 * How many files one listing can hold (rule 8 of PR 4): the command reads at
 * most 80 MB of a PROPFIND answer, some 500 to 750 bytes an entry, so about
 * 100,000 files. Past it every listing fails, and with it clean-up and "Check
 * my storage", so the tab warns from `FOLDER_WARN_AT` on (fig 11b).
 */
export const FOLDER_FILE_LIMIT = 100_000;
export const FOLDER_WARN_AT = 80_000;

/** The file count of each account's last whole listing, in this page (fig 11b: the number comes from the last listing). */
const lastCount = new Map<string, number>();
export function noteFolderCount(account: string, count: number): void {
  lastCount.set(account, count);
}
export function folderCount(account: string): number | null {
  return lastCount.get(account) ?? null;
}

/** A DAV element's namespace prefix as servers write it: `D:`, `d:`, `lp1:` or none (a default namespace). */
const PREFIX = '([A-Za-z_][\\w.-]*:)?';

/** Each `<tag>` element's inner text in `xml`, whatever its prefix; the closing tag must carry the same prefix. */
function elements(xml: string, tag: string): string[] {
  const re = new RegExp(`<${PREFIX}${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</\\1${tag}\\s*>`, 'g');
  return [...xml.matchAll(re)].map((m) => m[2]!);
}

/** How many `<tag ...>` openings (not self-closed) `xml` holds, whatever their prefix. */
function openings(xml: string, tag: string): number {
  return [...xml.matchAll(new RegExp(`<${PREFIX}${tag}(?:\\s[^>]*)?(/?)>`, 'g'))].filter((m) => m[2] !== '/').length;
}

/** The path of an `href` (a path, or a whole URL), its segments decoded; null when it does not decode. */
function hrefPath(href: string): string | null {
  const raw = unescapeXml(href.trim());
  let path = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      path = new URL(raw).pathname;
    } catch {
      return null;
    }
  }
  path = path.split(/[?#]/)[0]!;
  try {
    return path.split('/').map((s) => decodeURIComponent(s)).join('/');
  } catch {
    return null;
  }
}

export interface DavEntry {
  path: string;
  folder: boolean;
  size: number;
  modified: string | null;
}

/**
 * One `Depth: 1` multistatus: every response's path, whether it is a folder,
 * its size and when it changed (from the propstat that answered 200). Null for
 * an answer that is not a whole multistatus: none at all, cut on the way, an
 * element left open, or a response without exactly one `href`.
 */
export function parseMultistatus(xml: string): DavEntry[] | null {
  const body = xml.trim();
  const head = new RegExp(`^(<\\?xml[^>]*\\?>\\s*)?<${PREFIX}multistatus[\\s>]`).exec(body);
  if (!head) return null;
  const prefix = head[2] ?? '';
  if (!body.endsWith(`</${prefix}multistatus>`)) return null;
  const responses = elements(body, 'response');
  // An element left open would hide what follows it from the match.
  if (responses.length !== openings(body, 'response') || responses.length === 0) return null;
  const out: DavEntry[] = [];
  for (const r of responses) {
    const hrefs = elements(r, 'href');
    if (hrefs.length !== 1) return null;
    const path = hrefPath(hrefs[0]!);
    if (path === null) continue;
    let folder = false;
    let size = 0;
    let modified: string | null = null;
    for (const ps of elements(r, 'propstat')) {
      const status = elements(ps, 'status')[0] ?? '';
      if (!/\s200\s/.test(` ${status} `)) continue;
      const prop = elements(ps, 'prop')[0] ?? '';
      const type = elements(prop, 'resourcetype')[0] ?? '';
      if (new RegExp(`<${PREFIX}collection[\\s/>]`).test(type)) folder = true;
      const length = elements(prop, 'getcontentlength')[0];
      if (length !== undefined) {
        const n = Number(length.trim());
        size = Number.isSafeInteger(n) && n > 0 ? n : 0;
      }
      const at = elements(prop, 'getlastmodified')[0];
      if (at !== undefined) modified = instant(unescapeXml(at.trim()));
    }
    out.push({ path, folder, size, modified });
  }
  return out;
}

/**
 * The account's files in a multistatus, sorted by name: the response for the
 * folder itself (a folder whose last segment is the account) gives the path
 * the others must sit directly in. Null without it.
 */
export function filesOf(entries: DavEntry[], account: string): BlobEntry[] | null {
  const self = entries.find((e) => e.folder && e.path.replace(/\/+$/, '').endsWith(`/${account}`));
  if (!self) return null;
  const base = `${self.path.replace(/\/+$/, '')}/`;
  const files: BlobEntry[] = [];
  for (const e of entries) {
    if (e.folder || !e.path.startsWith(base)) continue;
    const name = e.path.slice(base.length);
    // Directly in the folder, and a name the app writes: a lowercase uuid.
    if (!UUID_SHAPE.test(name)) continue;
    files.push({ uuid: name, size: e.size, createdAt: e.modified, updatedAt: null });
  }
  files.sort((a, b) => (a.uuid < b.uuid ? -1 : a.uuid > b.uuid ? 1 : 0));
  return files;
}
