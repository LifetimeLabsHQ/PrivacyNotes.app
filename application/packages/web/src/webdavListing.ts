/**
 * A WebDAV folder's listing: one PROPFIND (`Depth: 1`) multistatus read into its
 * entries, and the account's files among them. Pure, so webdavBackend.ts and
 * ownStorageDavTest.ts read a listing alike. Only files directly in the folder
 * named by a lowercase uuid count, and a multistatus that is not whole is no listing.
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

/**
 * Each `<tag>` element's inner text in `xml`, whatever its prefix; the closing tag must carry the same prefix. The
 * same reading as `<P:tag(\s[^>]*)?>([\s\S]*?)</P:tag\s*>` matched in turn, in one pass: an answer with many elements
 * left open would make that match walk to the end of the body once per opening, minutes of the page's own thread.
 */
function elements(xml: string, tag: string): string[] {
  // Every closing tag of the name, by its prefix, in order.
  const closes = new Map<string, Array<[number, number]>>();
  for (const m of xml.matchAll(new RegExp(`</${PREFIX}${tag}\\s*>`, 'g'))) {
    const at = closes.get(m[1] ?? '') ?? [];
    at.push([m.index, m.index + m[0].length]);
    closes.set(m[1] ?? '', at);
  }
  const passed = new Map<string, number>();
  const open = new RegExp(`<${PREFIX}${tag}(?=[\\s>])`, 'g');
  const out: string[] = [];
  let gt = -1;
  for (let m = open.exec(xml); m; m = open.exec(xml)) {
    // The opening ends at the first `>` after its name; none there, none after it either.
    if (gt < open.lastIndex) gt = xml.indexOf('>', open.lastIndex);
    if (gt < 0) break;
    const prefix = m[1] ?? '';
    const at = closes.get(prefix) ?? [];
    let i = passed.get(prefix) ?? 0;
    while (i < at.length && at[i]![0] <= gt) i++;
    passed.set(prefix, i);
    if (i === at.length) {
      // Never closed: the next try starts one character on, as a match would.
      open.lastIndex = m.index + 1;
      continue;
    }
    out.push(xml.slice(gt + 1, at[i]![0]));
    open.lastIndex = at[i]![1];
  }
  return out;
}

/** How many `<tag ...>` openings (not self-closed) `xml` holds, whatever their prefix: `<P:tag(\s[^>]*)?(/?)>` matched in turn, in one pass. */
function openings(xml: string, tag: string): number {
  const open = new RegExp(`<${PREFIX}${tag}(?=[\\s>/])`, 'g');
  let count = 0;
  let gt = -1;
  for (let m = open.exec(xml); m; m = open.exec(xml)) {
    const end = open.lastIndex;
    if (xml[end] === '/') {
      // `<tag/>` is self-closed and passed over; `<tag/` with anything else is no tag.
      open.lastIndex = xml[end + 1] === '>' ? end + 2 : m.index + 1;
      continue;
    }
    if (gt < end) gt = xml.indexOf('>', end);
    if (gt < 0) break;
    count++;
    open.lastIndex = gt + 1;
  }
  return count;
}

/** The path of an `href` (a path, or a whole URL), its segments decoded; null when it does not decode. */
function hrefPath(href: string, strict: boolean): string | null {
  const raw = unescapeXml(href.trim());
  if (strict && /%2f|%5c|[?#\\]|(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(raw)) return null;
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

/**
 * `path` without its trailing slashes. A loop, not `/\/+$/`: that tries the match again at every slash of a run, so
 * a storage's path of many slashes followed by one other character takes quadratic time.
 */
export function withoutTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 0 && path.charCodeAt(end - 1) === 47) end--;
  return path.slice(0, end);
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
export function parseMultistatus(xml: string, unknownTypes?: Set<string>): DavEntry[] | null {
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
    const path = hrefPath(hrefs[0]!, !!unknownTypes);
    if (path === null) {
      // A skipped child cannot count as absent before removing a collection.
      if (unknownTypes) return null;
      continue;
    }
    let folder = false;
    let typed = false;
    let size = 0;
    let modified: string | null = null;
    for (const ps of elements(r, 'propstat')) {
      const status = elements(ps, 'status')[0] ?? '';
      if (!/\s200\s/.test(` ${status} `)) continue;
      const prop = elements(ps, 'prop')[0] ?? '';
      if (unknownTypes && new RegExp(`<${PREFIX}resourcetype[\\s/>]`).test(prop)) typed = true;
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
    if (!typed) unknownTypes?.add(path);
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
  const self = entries.find((e) => e.folder && withoutTrailingSlashes(e.path).endsWith(`/${account}`));
  if (!self) return null;
  const base = `${withoutTrailingSlashes(self.path)}/`;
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
