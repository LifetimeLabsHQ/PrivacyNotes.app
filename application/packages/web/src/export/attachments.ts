import { windowsSafeFileName } from '../exportNames';

/**
 * Which files a body names, and the folder and name each takes in a zip.
 */

// ─── Attachment resolution helpers ────────────────────────────────────
//
// File attachments use `[name|size|mime](pn:file/<uuid>)` in note bodies.
// The full backup zip resolves these into real files in organized folders.


/** Files a table cell holds: a table with a file in a cell is stored as HTML,
 *  where the file is `<a data-attachment href="pn:file/<uuid>">`, not the
 *  markdown link above. The backup keeps the link as is: a restore keeps the
 *  file's id, so it resolves again. */
export function extractHtmlAttachmentLinks(body: string): Map<string, { name: string; size: string; mime: string }> {
  const map = new Map<string, { name: string; size: string; mime: string }>();
  if (typeof body !== 'string' || !body.includes('data-attachment')) return map;
  const doc = new DOMParser().parseFromString(body, 'text/html');
  for (const a of doc.querySelectorAll('a[data-attachment]')) {
    const uuid = /^pn:file\/([0-9a-f-]{36})$/.exec(a.getAttribute('href') ?? '')?.[1];
    if (!uuid || map.has(uuid)) continue;
    map.set(uuid, {
      name: a.getAttribute('data-filename') ?? '',
      size: a.getAttribute('data-filesize') ?? '',
      mime: a.getAttribute('data-mimetype') ?? '',
    });
  }
  return map;
}

/** Determine export folder for an attachment based on MIME type. */
export function attachmentFolder(mime: string): 'audio' | 'video' | 'docs' | 'files' {
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  if (
    mime === 'application/pdf' ||
    mime.startsWith('application/msword') ||
    mime.startsWith('application/vnd.openxmlformats') ||
    mime.startsWith('application/vnd.apple.') ||
    mime === 'text/plain' ||
    mime === 'text/markdown' ||
    mime === 'text/csv' ||
    mime === 'text/rtf' ||
    mime === 'application/rtf'
  ) return 'docs';
  return 'files';
}

// Keep existing MIME suffixes such as octet-stream without accepting path syntax.
const EXTENSION = /^[a-z0-9]+(?:-[a-z0-9]+)*$/i;

/** Get file extension from a filename, or guess from MIME. */
export function extensionFromName(name: string, mime?: string): string {
  const dot = name.lastIndexOf('.');
  if (dot >= 0) {
    const suffix = name.slice(dot + 1);
    if (EXTENSION.test(suffix)) return suffix.toLowerCase();
    // Keep a localized suffix in the cleaned name without appending it twice.
    if (!/[/\\]/.test(suffix)) return '';
  }
  // Fallback: guess from MIME
  if (mime) {
    const sub = mime.split('/')[1];
    if (sub === 'mpeg') return 'mp3';
    if (sub === 'mp4') return 'mp4';
    if (sub === 'pdf') return 'pdf';
    if (sub === 'plain') return 'txt';
    const ext = sub?.split(/[+;]/)[0];
    if (ext && EXTENSION.test(ext)) return ext;
  }
  return 'bin';
}

/** Sanitize an attachment's original name into a zip-safe filename and make
 *  sure it carries the right extension. Strips path separators and
 *  filesystem-illegal characters, collapses whitespace, and drops leading
 *  dots so the file can't become hidden or empty. */
export function safeAttachmentName(name: string, ext: string): string {
  let safe = name
    .replace(/[/\\]+/g, '-')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f<>:"|?*]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  safe = windowsSafeFileName(safe).replace(/^[.\s]+/, '').replace(/\.{2,}/g, '.');
  if (!safe) safe = 'file';
  if (EXTENSION.test(ext) && !safe.toLowerCase().endsWith(`.${ext.toLowerCase()}`)) {
    safe = `${safe}.${ext}`;
  }
  return windowsSafeFileName(safe);
}

/** Per-export-unique filename for an attachment. On collision within the
 *  same folder, insert -2, -3, ... before the extension. Dedup is
 *  case-insensitive so it also holds on case-insensitive filesystems.
 *  `taken` accumulates the lowercased folder/name paths already used. */
export function uniqueAttachmentName(
  name: string,
  ext: string,
  folder: string,
  taken: Set<string>,
): string {
  const base = safeAttachmentName(name, ext);
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const tail = dot > 0 ? base.slice(dot) : '';
  let candidate = base;
  let n = 1;
  while (taken.has(`${folder}/${candidate}`.toLowerCase())) {
    n += 1;
    candidate = `${stem}-${n}${tail}`;
  }
  taken.add(`${folder}/${candidate}`.toLowerCase());
  return candidate;
}

/** Wrap a markdown link destination in <> when it contains a space or paren,
 *  which would otherwise break a bare link target. */
export function mdLinkTarget(path: string): string {
  return /[ ()]/.test(path) ? `<${path}>` : path;
}
