/**
 * The name a stored file shows. It is the link text of the note body's
 * `[name|size|mime](pn:file/<uuid>)`; the serializer does not escape `|`, so a
 * name holding one re-parses wrong and `cleanFileName` removes it. Surfaces that
 * read raw body text show escape backslashes: `unescapeMarkdownText` is for those.
 */

import { nextStop } from './linkScan';

/** Longest name a file may carry. Matches the note title cap, because a
 *  single-file note carries its name in both places. */
export const FILE_NAME_MAX_LENGTH = 200;

/**
 * Make a typed name safe to store as link text. Removes what breaks the
 * link and what has no business in a filename, then caps the length.
 * Returns `fallback` when nothing usable is left, so an empty commit keeps
 * the name the file already had instead of clearing it.
 */
export function cleanFileName(raw: string, fallback: string): string {
  const cleaned = raw
    // The direction overrides and isolates draw the rest of a name in another
    // order, so "photo<U+202E>gpj.exe" reads as a picture. The marks U+200E
    // and U+200F change no order and right-to-left names need them.
    .replace(/[\u202A-\u202E\u2066-\u2069]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f\x7f|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, FILE_NAME_MAX_LENGTH)
    .trim();
  return cleaned || fallback;
}

const MIME_TOKEN_RE = /^[a-z0-9][a-z0-9.+-]{0,126}\/[a-z0-9][a-z0-9.+-]{0,126}$/;

/**
 * Normalize a `type/subtype` MIME token (stripping optional `; ...` parameters),
 * returning `fallback` when absent or malformed so untrusted metadata cannot
 * break Markdown link or math syntax or corrupt `data:` URIs.
 */
export function cleanMimeType(raw: unknown, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  const semi = raw.indexOf(';');
  const token = (semi < 0 ? raw : raw.slice(0, semi)).trim().toLowerCase();
  return MIME_TOKEN_RE.test(token) ? token : fallback;
}

/**
 * Undo the markdown serializer's escaping of link text. The class mirrors
 * prosemirror-markdown's `esc`; A test pins it to a round trip.
 * One pass handles nesting: `a\b` serializes as `a\\b`, whose leading `\\` is
 * consumed as an escaped backslash before the `b`.
 */
export function unescapeMarkdownText(s: string): string {
  return s.replace(/\\([`*\\~[\]_])/g, '$1');
}

/** Escape a name for use as markdown link text. */
export function escapeMarkdownText(s: string): string {
  return s.replace(/([`*\\~[\]_])/g, '\\$1');
}

/**
 * The `[name|size|mime](pn:file/<uuid>)` line for a file just stored. The
 * name comes from the sender (a shared or picked file, a download), so it is
 * cleaned and escaped here: a line break, `|` or `](` in it would otherwise
 * end the chip and write its own Markdown into the note.
 */
export function attachmentLine(name: string, size: string, mime: string, uuid: string): string {
  const text = escapeMarkdownText(cleanFileName(name, 'Attachment'));
  return `[${text}|${size}|${cleanMimeType(mime, 'application/octet-stream')}](pn:file/${uuid})`;
}

/**
 * Split a name into the part a rename may change and the extension it may not:
 * the last dot's tail when at most ten characters, with no space and a letter.
 * So nothing is appended to a name without one, and `Notes 2026.09.10 draft`
 * is not mistaken for one.
 */
export function splitFileName(name: string): { base: string; ext: string } {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return { base: name, ext: '' };
  const tail = name.slice(dot + 1);
  if (!/^[A-Za-z0-9]{1,10}$/.test(tail) || !/[A-Za-z]/.test(tail)) {
    return { base: name, ext: '' };
  }
  return { base: name.slice(0, dot), ext: tail };
}

/** One `[name|size|mime](pn:file/<uuid>)` in a body, its fields as written.
 *  It spans `index` up to, not including, `end`. */
export type AttachmentLink = { index: number; end: number; name: string; size: string; mime: string; uuid: string };

const UUID_TAIL_RE = /^[0-9a-f-]{36}\)/;

/**
 * Every attachment link in a body. No field spans a line (a name cannot swallow
 * a `- [ ] task`) unless `acrossLines`; `anyId` drops the uuid check. Fields end
 * at their first stop character, so `[a|` runs stay linear: a test
 * and a test.
 */
export function attachmentLinks(
  body: string,
  { acrossLines = false, anyId = false }: { acrossLines?: boolean; anyId?: boolean } = {},
): AttachmentLink[] {
  const links: AttachmentLink[] = [];
  const pipe = nextStop(body, acrossLines ? /\|/ : /[|\n]/);
  const close = nextStop(body, acrossLines ? /\]/ : /[\]\n]/);
  let open = body.indexOf('[');
  while (open >= 0) {
    const sizeAt = pipe(open);
    // A bracket before the name's pipe would fail the same way.
    let from = sizeAt;
    if (body[sizeAt] === '|') {
      const mimeAt = pipe(sizeAt);
      if (body[mimeAt] === '|') {
        const end = close(mimeAt);
        const uuidAt = end + '](pn:file/'.length;
        const idEnd = anyId ? uuidAt : uuidAt + 37;
        if (body.startsWith('](pn:file/', end) && (anyId || UUID_TAIL_RE.test(body.slice(uuidAt, idEnd)))) {
          links.push({
            index: open,
            end: idEnd,
            name: body.slice(open + 1, sizeAt),
            size: body.slice(sizeAt + 1, mimeAt),
            mime: body.slice(mimeAt + 1, end),
            uuid: body.slice(uuidAt, anyId ? uuidAt : uuidAt + 36),
          });
          from = idEnd;
        }
      }
    }
    open = body.indexOf('[', from);
  }
  return links;
}

/** Rejoin what `splitFileName` took apart. */
export function joinFileName(base: string, ext: string): string {
  return ext ? `${base}.${ext}` : base;
}

/**
 * The name a single-file item's file takes when its title changes: the title as
 * the base, the file's own extension kept (a title already ending in it does not
 * get it twice). Null when the name would not change or nothing usable is left.
 */
export function fileNameForTitle(title: string, current: string): string | null {
  const { ext } = splitFileName(current);
  let base = title.trim();
  if (ext && base.toLowerCase().endsWith(`.${ext.toLowerCase()}`)) base = base.slice(0, -ext.length - 1);
  base = cleanFileName(base, '');
  // Nothing but dots and spaces is no name, the same rule the chip applies.
  if (!/[^.]/.test(base)) return null;
  const next = joinFileName(base, ext);
  return next === current ? null : next;
}

type NameListener = (uuid: string, name: string) => void;
const nameListeners = new Set<NameListener>();

/**
 * Ask the chip holding `uuid` to take `name`. Only the chip inside the live
 * editor writes a file name, so an edit still pending there cannot overwrite
 * it. It lives here, not in the chip's module, so the title commit does not
 * pull the editor into the boot path.
 */
export function requestAttachmentName(uuid: string, name: string) {
  for (const listener of nameListeners) listener(uuid, name);
}

export function subscribeToAttachmentNames(listener: NameListener): () => void {
  nameListeners.add(listener);
  return () => { nameListeners.delete(listener); };
}

/** Longest stem derived from a note title for a pasted clipboard image. */
const PASTED_IMAGE_STEM_MAX = 60;

/** Generic names browsers and our data-URL reader hand to copied images. */
const GENERIC_CLIPBOARD_IMAGE_RE = /^(?:image|blob|pasted-image)(?:\.[a-z0-9]{1,6})?$/i;

/** True when a pasted image carries no real filename (browser default or empty). */
export function isGenericClipboardImageName(name: string): boolean {
  const trimmed = name.trim();
  return !trimmed || GENERIC_CLIPBOARD_IMAGE_RE.test(trimmed);
}

/**
 * Filename stem derived from a note title: keeps Unicode letters, numbers and
 * hyphens, collapses every other run into `_`, and falls back to `image` when
 * nothing usable remains.
 */
function pastedImageStem(noteTitle: string): string {
  const cleaned = noteTitle
    .replace(/[^\p{L}\p{N}-]+/gu, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, PASTED_IMAGE_STEM_MAX)
    .replace(/[_-]+$/g, '');
  return cleaned || 'image';
}

/**
 * Next unused `<stem>_<n>.<ext>` name for a copied image pasted into a note.
 * Scans existing image names in the note (and any in-flight pastes) by stem,
 * case-insensitively and regardless of extension, so opaque JPEGs and
 * transparent PNGs share one counter (`Notes_for_Github_1`, `_2`, ...).
 */
export function nextPastedImageName(
  noteTitle: string,
  ext: string,
  usedNames: Iterable<string>,
): string {
  const stem = pastedImageStem(noteTitle);
  const prefix = `${stem.toLowerCase()}_`;
  let max = 0;
  for (const raw of usedNames) {
    const base = splitFileName(raw.trim()).base.toLowerCase();
    if (!base.startsWith(prefix)) continue;
    const tail = base.slice(prefix.length);
    if (!/^[1-9]\d*$/.test(tail)) continue;
    const n = Number(tail);
    if (Number.isSafeInteger(n) && n < Number.MAX_SAFE_INTEGER && n > max) max = n;
  }
  const cleanExt = ext.replace(/^\.+/, '').toLowerCase();
  return joinFileName(`${stem}_${max + 1}`, cleanExt);
}
