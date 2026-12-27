/**
 * Bookmark ('link') note body helpers - the single source of truth for how
 * a bookmark stores and displays its URL.
 *
 * A bookmark is a note with `type: 'link'` whose body is a small JSON
 * document, mirroring the vault's login body convention (LoginForm's
 * parseLoginBody):
 *   - title: the user-given name. Stored EMPTY when the user gave none;
 *     display falls back to the domain at render time (deriveDisplayTitle),
 *     never at save time, so an edited URL can never leave a stale name
 *     behind and user intent stays distinguishable from the default.
 *   - body:  JSON { url, keyword?, keywordTag?, notes? } - the normalized
 *     http(s) URL, and the Firefox address-bar keyword (SHORTCUTURL) when the
 *     bookmark came from a Firefox file. `keywordTag` is true when Firefox
 *     also had a tag of the keyword's name, so the export keeps that tag.
 *     Both are carried so the export can write them back; nothing in the app
 *     reads them otherwise. `notes` is the Markdown of the Notes box, the
 *     vault's NotesField.
 *
 * Every edit of a stored body goes through `updateLinkBody`, which keeps the
 * keys it does not change, the ones this build does not know included. A
 * build that rebuilt the body from the keys it knew erased a newer field on
 * any URL edit.
 *
 */

import { stripUrlControls } from './markdownRender/safeValues.ts';
import { domainFromUrlString } from './favicon.ts';

/**
 * Parsed bookmark body. `url` is '' when the body does not parse; `keyword`
 * is present only when the body carries a non-empty one.
 */
export function parseLinkBody(body: string): { url: string; keyword?: string; keywordTag?: true; notes?: string } {
  const data = linkBodyObject(body);
  const url = typeof data.url === 'string' ? data.url : '';
  const out: { url: string; keyword?: string; keywordTag?: true; notes?: string } = { url };
  if (typeof data.keyword === 'string' && data.keyword) {
    out.keyword = data.keyword;
    if (data.keywordTag === true) out.keywordTag = true;
  }
  if (typeof data.notes === 'string' && data.notes) out.notes = data.notes;
  return out;
}

const NEVER_CARRIED = new Set(['__proto__', 'constructor', 'prototype']);

/** The stored body as an object, or an empty one when it is not a JSON object. */
function linkBodyObject(body: string): Record<string, unknown> {
  try {
    const data: unknown = JSON.parse(body);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
      if (!NEVER_CARRIED.has(key)) out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * The body with `patch` applied and every other key kept as stored. An empty
 * `notes` is removed, so a bookmark without notes keeps its old `{ url }`.
 */
export function updateLinkBody(body: string, patch: { url?: string; notes?: string }): string {
  const data = { ...linkBodyObject(body), ...patch };
  if (!data.notes) delete data.notes;
  return JSON.stringify(data);
}

export function buildLinkBody(url: string, keyword?: string, keywordTag?: boolean): string {
  if (!keyword) return JSON.stringify({ url });
  return JSON.stringify(keywordTag ? { url, keyword, keywordTag: true } : { url, keyword });
}

/**
 * Normalize user input into a saveable URL: trim, prepend https:// when the
 * scheme is missing (people paste "github.com/foo" - same rule the vault's
 * website field applies). Returns null when the result is not a parseable
 * http(s) URL, which is the form's validation signal.
 */
export function normalizeUrl(raw: string): string | null {
  let s = raw.trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) {
    // A pasted value with another scheme (ftp:, javascript:, mailto:) is
    // rejected rather than silently rewritten to https.
    if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return null;
    s = 'https://' + s;
  }
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (!u.hostname || !u.hostname.includes('.')) {
      // Single-word hosts ("localhost", a typo like "githubcom") are almost
      // never what a bookmark means; localhost users can type the scheme.
      if (u.hostname !== 'localhost') return null;
    }
    return u.href;
  } catch {
    return null;
  }
}

/** Check a stored or imported address without changing ordinary URL spellings. */
export function bookmarkHttpUrl(raw: string): string | null {
  const clean = stripUrlControls(raw).trim();
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return /[\s<>]/.test(clean) ? parsed.href : clean;
  } catch {
    return null;
  }
}

/** Display domain for a bookmark URL ("github.com"). '' when unparseable. */
export function linkDomain(url: string): string {
  return url ? domainFromUrlString(url) : '';
}

/**
 * The export representation of a bookmark: a bare markdown autolink.
 * Markdown export prints it as text, and every surface that renders
 * markdown (HTML export, PDF/print, the burn viewer) turns it into a
 * clickable anchor - deliberately NOT the vault-fields table (2026-08-22
 * review: a one-URL table read as furniture). The notes follow the link as
 * Markdown. Returns null for anything that is not a bookmark, so call sites
 * can fall through unchanged.
 */
export function linkExportMarkdown(note: { type?: string; body: string }): string | null {
  if (note.type !== 'link') return null;
  const { url, notes } = parseLinkBody(note.body);
  const target = bookmarkHttpUrl(url);
  if (!target) return notes ?? '';
  return notes ? `<${target}>\n\n${notes}` : `<${target}>`;
}

/**
 * Dedupe key for a bookmark URL - the exact-match rule the importer and the
 * quick-add "already saved" logic share. Lowercased scheme+host (URL() does
 * that), original path/query kept, single trailing slash on a bare origin
 * kept as URL() emits it. Falls back to the raw string when unparseable so
 * two identical malformed rows still match each other.
 */
export function linkDedupeKey(url: string): string {
  try {
    return new URL(url).href;
  } catch {
    return url.trim();
  }
}

/** The shape the key map reads. `LocalNote` satisfies it. */
type BookmarkLike = { id: string; type?: string; body: string; trashed?: number };

const linkKeyCache = new WeakMap<BookmarkLike, { body: string; key: string }>();

/**
 * Every bookmark URL the account holds, as `linkDedupeKey` -> note id.
 *
 * Built over ALL active notes, never over a rendered list: the guard exists
 * to find the copy the user cannot see, so a search string, a folder or tag
 * filter, or the "hide locked / protected" toggles must not hide it. Feeding
 * it the visible list is what let a duplicate through whenever anything was
 * filtered (fixed 2026-08-26). Trashed rows are excluded, the same rule the
 * importer's dedupe applies - a bookmark in the trash is not the trap.
 *
 * First row wins on a key. The input order is the caller's (NotesView hands
 * it `activeNotes`, newest edit first), so when an account already holds one
 * URL twice the id names one of the two, not a particular one - every caller
 * only asks WHETHER the URL is taken.
 */
export function buildLinkKeyMap(notes: BookmarkLike[]): Map<string, string> {
  const keys = new Map<string, string>();
  for (const n of notes) {
    if (n.type !== 'link' || n.trashed === 1) continue;
    let cached = linkKeyCache.get(n);
    if (!cached || cached.body !== n.body) {
      const { url } = parseLinkBody(n.body);
      cached = { body: n.body, key: url ? linkDedupeKey(url) : '' };
      linkKeyCache.set(n, cached);
    }
    if (cached.key && !keys.has(cached.key)) keys.set(cached.key, n.id);
  }
  return keys;
}

/**
 * The id of the bookmark that already holds `url`, or null when it is free.
 *
 * `exceptId` is the bookmark being edited, so re-saving a row's own URL is
 * never a duplicate - without it, every commit in the editor collides with
 * itself.
 */
export function duplicateBookmarkId(
  keys: Map<string, string>,
  url: string,
  exceptId?: string
): string | null {
  const owner = keys.get(linkDedupeKey(url));
  return owner && owner !== exceptId ? owner : null;
}
