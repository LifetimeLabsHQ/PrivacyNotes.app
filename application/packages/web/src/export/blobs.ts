import { bytesToBase64 } from '@notes/shared';
import i18n from '../i18n';
import type { ImageStore as BlobImageStore } from '../imageStore';
import type { AttachmentStore as BlobAttachmentStore } from '../attachmentStore';
import { cleanMimeType } from '../fileNames';
import { mapPictures, pictureIds } from '../pictureTargets';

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
// Export paths that output note body content resolve `pn:img/<uuid>` either
// as inline `data:` URIs (single-file .md, .html, JSON) or as bundled
// `images/<uuid>.jpg` files in zips, with the body rewritten to relative paths.

/**
 * Why an export could not carry a blob. `failed`: the read threw (for a blob
 * never opened here, the download failed). `notFound`: neither this device nor
 * the server has it. `tooLarge`: a format-2 attachment over the 200 MB buffer
 * limit (`Format2TooLargeError`); only streaming `.zip` exports carry it.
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
  const { images, files } = pictureIds(source);
  if (!images.size && !files.size) return { body: source, missing };
  const uris = new Map<string, string>();
  await Promise.all([...images].map(async (uuid) => {
    const data = await readForExport(
      imageStore && (() => imageStore.getImage(uuid)),
      { id: uuid, kind: 'image' },
      missing,
    );
    if (data) uris.set('pn:img/' + uuid, 'data:' + sniffImageMime(data) + ';base64,' + bytesToBase64(data));
  }));
  for (const uuid of files) {
    const att = await readForExport(
      attachmentStore && (() => attachmentStore.getAttachment(uuid)),
      { id: uuid, kind: 'file' },
      missing,
    );
    if (!att) continue;
    const validMime = cleanMimeType(att.meta.mime);
    const mime = validMime.startsWith('image/') ? validMime : sniffImageMime(att.data);
    uris.set('pn:file/' + uuid, `data:${mime};base64,${bytesToBase64(att.data)}`);
  }
  return { body: mapPictures(source, (ref) => uris.get(ref) ?? null), missing };
}
