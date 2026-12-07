import { bytesToBase64 } from '@notes/shared';
import i18n from '../i18n';
import type { ImageStore as BlobImageStore } from '../imageStore';
import type { AttachmentStore as BlobAttachmentStore } from '../attachmentStore';
import { cleanMimeType } from '../fileNames';
import { FILE_PICTURE, markdownLinks, replaceMatches } from '../linkScan';
import { extractImageIds } from '../imageProcessing';
import { IMAGE_REF_RE } from '../mediaRefs';

/**
 * Reading the pictures and files a note refers to for an export, and saying
 * which ones an export had to leave out.
 */

/** What an export reads of the blob stores: the store itself, or a reader of
 *  this device's own cache alone (the screen of a replaced phrase, which has
 *  no session to download with). */
export type ImageStore = Pick<BlobImageStore, 'getImage'>;
export type AttachmentStore = Pick<BlobAttachmentStore, 'getAttachment'> & Partial<Pick<BlobAttachmentStore, 'openAttachmentStream'>>;

// ─── Image resolution helpers ──────────────────────────────────────────
//
// All export paths that output note body content need to resolve
// `pn:img/<uuid>` references into real images. Two strategies:
//
// 1. Data URI - inline `data:image/jpeg;base64,...` for single-file
//    exports (.md, .html) and JSON.
// 2. Bundled files - `images/<uuid>.jpg` alongside the note in zip
//    exports, with the body rewritten to use relative paths.

/**
 * A picture or file a note refers to that an export could not put in its
 * file. `failed`: the read threw, which for a blob this device never opened
 * means the download failed (offline, a link that drops, a server error).
 * `notFound`: neither this device nor the server has it. `tooLarge`: a
 * format-2 attachment exceeds the 200 MB in-memory buffer limit (`Format2TooLargeError`),
 * so only streaming `.zip` exports can carry it.
 */
export interface MissingBlob {
  id: string;
  /** The store it lives in: `image` for `pn:img/`, `file` for `pn:file/`. */
  kind: 'image' | 'file';
  reason: 'failed' | 'notFound' | 'tooLarge';
}

/**
 * Read one blob for an export. A blob it cannot read goes on `missing`,
 * never only to the console: every export returns that list, and a file
 * saved without something its notes refer to is never reported complete.
 * Without a store every read fails.
 */
export async function readForExport<T>(
  read: (() => Promise<T | null>) | null | undefined,
  blob: Pick<MissingBlob, 'id' | 'kind'>,
  missing: MissingBlob[],
  rethrowFormat2TooLarge = false,
): Promise<T | null> {
  if (!read) {
    missing.push({ ...blob, reason: 'failed' });
    return null;
  }
  try {
    const data = await read();
    if (data) return data;
    missing.push({ ...blob, reason: 'notFound' });
  } catch (err) {
    if (err instanceof Error && err.name === 'Format2TooLargeError') {
      if (rethrowFormat2TooLarge) throw err;
      missing.push({ ...blob, reason: 'tooLarge' });
      return null;
    }
    console.warn(`Export: failed to read ${blob.kind} ${blob.id}:`, err);
    missing.push({ ...blob, reason: 'failed' });
  }
  return null;
}

/** "3 pictures and 1 file", in the reader's language. */
export function missingItemsLabel(missing: ReadonlyArray<Pick<MissingBlob, 'kind'>>): string {
  const pictures = missing.filter((m) => m.kind === 'image').length;
  const files = missing.length - pictures;
  const p = i18n.t('importExport:missing.pictures', { count: pictures });
  const f = i18n.t('importExport:missing.files', { count: files });
  if (pictures > 0 && files > 0) return i18n.t('importExport:missing.both', { pictures: p, files: f });
  return pictures > 0 ? p : f;
}

/** What the export window says about a file saved without some of the
 *  pictures and files its notes refer to. Empty when nothing is missing. */
export function describeMissing(missing: readonly MissingBlob[]): string {
  const failed = missing.filter((m) => m.reason === 'failed');
  const notFound = missing.filter((m) => m.reason === 'notFound');
  const tooLarge = missing.filter((m) => m.reason === 'tooLarge');
  const lines: string[] = [];
  if (failed.length > 0) {
    lines.push(i18n.t('importExport:exportProgress.missingFailed', {
      count: failed.length,
      items: missingItemsLabel(failed),
    }));
  }
  if (notFound.length > 0) {
    lines.push(i18n.t('importExport:exportProgress.missingNotFound', {
      count: notFound.length,
      items: missingItemsLabel(notFound),
    }));
  }
  if (tooLarge.length > 0) {
    lines.push(i18n.t('importExport:exportProgress.missingTooLarge', {
      count: tooLarge.length,
      items: missingItemsLabel(tooLarge),
    }));
  }
  return lines.join(' ');
}

/** Read every pn:img/ picture in a body, keyed by uuid. */
async function resolveImages(
  body: string,
  imageStore: ImageStore | null | undefined,
  missing: MissingBlob[],
): Promise<Map<string, Uint8Array>> {
  const resolved = new Map<string, Uint8Array>();
  await Promise.all(
    [...extractImageIds(body)].map(async (uuid) => {
      const data = await readForExport(
        imageStore && (() => imageStore.getImage(uuid)),
        { id: uuid, kind: 'image' },
        missing,
      );
      if (data) resolved.set(uuid, data);
    }),
  );
  return resolved;
}

/** Sniff image MIME from magic bytes. A stored image is JPEG, PNG when the
 *  source carried transparency, or the source's own format when the space
 *  saver was off (see imageProcessing.ts). Defaults to JPEG for any
 *  pre-existing/unknown blob. */
export function sniffImageMime(bytes: Uint8Array): string {
  const tag = (at: number, len: number) => String.fromCharCode(...bytes.subarray(at, at + len));
  if (bytes.length < 12) return 'image/jpeg';
  if (bytes[0] === 0x89 && tag(1, 3) === 'PNG') return 'image/png';
  if (tag(0, 4) === 'GIF8') return 'image/gif';
  if (tag(0, 4) === 'RIFF' && tag(8, 4) === 'WEBP') return 'image/webp';
  if (tag(0, 2) === 'BM') return 'image/bmp';
  return 'image/jpeg';
}

/** File extension matching the sniffed image format. */
export function sniffImageExt(bytes: Uint8Array): string {
  const mime = sniffImageMime(bytes);
  return mime === 'image/jpeg' ? 'jpg' : mime.slice('image/'.length);
}

/** Replace pn:img/<uuid> refs with data URIs in a body string. */
function replaceWithDataUris(
  body: string,
  images: Map<string, Uint8Array>,
): string {
  return body.replace(IMAGE_REF_RE, (match, uuid: string) => {
    const data = images.get(uuid);
    if (!data) return match; // leave as-is if unresolved
    return `data:${sniffImageMime(data)};base64,${bytesToBase64(data)}`;
  });
}

/**
 * Pictures placed from the Files pillar: `![alt](pn:file/<uuid>)`. One shows
 * an upload's attachment blob instead of a copy in the picture store, so
 * every export that resolves `pn:img/` refs has to resolve these too. The alt
 * text excludes newlines, like the attachment link. `uuid` is the blob's id.
 */
export function filePictures(body: string): { index: number; end: number; alt: string; uuid: string; rawTitle: string }[] {
  return markdownLinks(body, FILE_PICTURE).map((p) => ({
    ...p,
    alt: p.text,
    uuid: p.target.slice('pn:file/'.length),
    rawTitle: p.rawTitle ?? '',
  }));
}

/** Resolve all picture references in a body to inline data URIs: `pn:img/`
 *  through the picture store, pictures placed from Files through the
 *  attachment store. A picture it cannot read stays a reference and is
 *  returned in `missing`. */
export async function resolveBodyImages(
  source: string,
  imageStore?: ImageStore | null,
  attachmentStore?: AttachmentStore | null,
): Promise<{ body: string; missing: MissingBlob[] }> {
  const missing: MissingBlob[] = [];
  let body = source;
  if (extractImageIds(body).size > 0) {
    body = replaceWithDataUris(body, await resolveImages(body, imageStore, missing));
  }
  body = await resolveFilePictures(body, attachmentStore, missing);
  return { body, missing };
}

/** Replace pictures placed from Files with data URIs. Unresolved ones stay. */
async function resolveFilePictures(
  body: string,
  attachmentStore: AttachmentStore | null | undefined,
  missing: MissingBlob[],
): Promise<string> {
  const ids = new Set<string>();
  for (const { uuid } of filePictures(body)) ids.add(uuid);
  if (ids.size === 0) return body;
  const uris = new Map<string, string>();
  for (const uuid of ids) {
    const att = await readForExport(
      attachmentStore && (() => attachmentStore.getAttachment(uuid)),
      { id: uuid, kind: 'file' },
      missing,
    );
    if (!att) continue;
    const validMime = cleanMimeType(att.meta.mime);
    const mime = validMime.startsWith('image/') ? validMime : sniffImageMime(att.data);
    uris.set(uuid, `data:${mime};base64,${bytesToBase64(att.data)}`);
  }
  return replaceMatches(body, filePictures(body), ({ alt, uuid, rawTitle }) => {
    const uri = uris.get(uuid);
    return uri ? `![${alt}](${uri}${rawTitle})` : null;
  });
}
