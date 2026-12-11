import { attachmentIdForUrl, cachedAttachmentUrl, readAttachmentUrl } from '../EncryptedAttachment';
import { drawablePicture } from '../avifDisplay';
import i18n from '../i18n';
import { IMAGE_FORMAT_MIME, sniffImageFormat } from '../imageMetadata';
import type { ImageStore } from '../imageStore';
import { FILE_REF_PREFIX } from '../mediaRefs';
import { saveBlob, type SaveResult } from '../saveFile';

/** Prefix for our custom image URIs. */
export const IMAGE_URI_PREFIX = 'pn:img/';

/**
 * Where the `pn:img/<uuid>` ref rides in the DOM, since `src` is overwritten
 * with a placeholder on render. The clipboard is a DOM round-trip, so this
 * is what makes copy and paste of an image inside a note work at all.
 */
export const IMAGE_REF_ATTR = 'data-pn-src';

/**
 * In-memory blob URL cache - survives component remounts so images
 * don't flash through a "Loading..." state on every TipTap re-render
 * (e.g. checkbox toggles). Entries persist for the session; URLs are
 * only revoked when the cache is explicitly cleared.
 */
const blobUrlCache = new Map<string, string>();

/**
 * IDs of images that exhausted their initial retry window but may
 * appear on the server later (the uploading device's background
 * upload was slow). Components watching these IDs re-attempt a
 * download on the next `privacynotes:sync-complete` event.
 */
export const pendingRetryIds = new Set<string>();

/** A source that names one of our encrypted blobs, as opposed to a path. */
export function isBlobRef(src: string): boolean {
  return src.startsWith(IMAGE_URI_PREFIX) || src.startsWith(FILE_REF_PREFIX);
}

/**
 * Which store a picture's bytes live in. `img` is the picture store; `file`
 * is an upload's attachment blob, which a picture placed from Files points at
 * so the one upload is stored once however many notes show it.
 */
type BlobSource = { store: 'img' | 'file'; uuid: string };

export function blobSource(src: string): BlobSource | null {
  if (src.startsWith(IMAGE_URI_PREFIX)) return { store: 'img', uuid: src.slice(IMAGE_URI_PREFIX.length) };
  if (src.startsWith(FILE_REF_PREFIX)) return { store: 'file', uuid: src.slice(FILE_REF_PREFIX.length) };
  return null;
}

export function cachedSourceUrl(source: BlobSource | null): string | null {
  if (!source) return null;
  return source.store === 'img'
    ? (blobUrlCache.get(source.uuid) ?? null)
    : cachedAttachmentUrl(source.uuid);
}

/**
 * An object URL for a stored picture, typed from its bytes because the store
 * keeps no type: an untyped one is a text file to the webview's own "Save
 * image as", which then offers it as `<uuid>.txt`.
 */
function pictureObjectUrl(drawable: { bytes: Uint8Array; mime?: string }): string {
  const type = drawable.mime ?? IMAGE_FORMAT_MIME[sniffImageFormat(drawable.bytes)];
  return URL.createObjectURL(new Blob([drawable.bytes as BlobPart], type ? { type } : {}));
}

/**
 * Read a picture's bytes into a cached object URL. Null means "not here and
 * not on the server yet", which the node view retries; a throw is an error,
 * and a BlobDamagedError is bytes that arrived and do not open.
 */
export async function fetchSourceUrl(source: BlobSource): Promise<string | null> {
  if (source.store === 'file') return readAttachmentUrl(source.uuid);
  const store = getImageStore();
  if (!store) throw new Error(i18n.t('media:image.storeUnavailable'));
  const bytes = await store.getImage(source.uuid);
  if (!bytes) return null;
  const drawable = await drawablePicture(bytes);
  const existing = blobUrlCache.get(source.uuid);
  if (existing) return existing;
  const url = pictureObjectUrl(drawable);
  blobUrlCache.set(source.uuid, url);
  return url;
}

/**
 * Allowlist a link target attached to an image: http(s), mailto, tel,
 * fragment, or relative path (for Markdown folder notes). Rejects javascript:,
 * data:, vbscript:, file:, and any other scheme.
 */
export function safeImageLinkHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  // eslint-disable-next-line no-control-regex -- strip ASCII control characters
  const trimmed = raw.replace(/[\u0000-\u001f\u007f]+/g, '').trim();
  if (!trimmed) return null;
  const probe = trimmed.replace(/\s/g, '');
  if (/^(?:https?|mailto|tel):/i.test(probe) || probe.startsWith('#')) return trimmed;
  if (/^[a-z][a-z0-9+.-]*:/i.test(probe)) return null;
  return trimmed;
}

export type CaptionAlign = 'left' | 'center' | 'right';

export function normalizeCaptionAlign(raw: unknown): CaptionAlign {
  return raw === 'center' || raw === 'right' ? raw : 'left';
}

// ------------------------------------------------------------------
// Global image store registry - set by NotesView when auth is ready
// ------------------------------------------------------------------

let _imageStore: ImageStore | null = null;

export function setImageStore(store: ImageStore | null) {
  _imageStore = store;
}

export function getImageStore(): ImageStore | null {
  return _imageStore;
}

/** Whether this account's files are in its own storage, as this device knows now (fig 9). */
export function inOwnStorage(): boolean {
  return getImageStore()?.inOwnStorageNow() ?? false;
}

/**
 * Save a stored picture under its alt text, or its id when it has none. The
 * upload pipeline stores WebP, so a name without an extension gets that one.
 * Null when the picture cannot be read.
 */
export async function saveStoredImage(uuid: string, alt: string): Promise<SaveResult | null> {
  const store = getImageStore();
  if (!store) return null;
  const bytes = await store.getImage(uuid);
  if (!bytes) return null;
  const name = alt || uuid || 'image';
  const ext = name.includes('.') ? '' : '.webp';
  return saveBlob(new Blob([bytes as BlobPart]), `${name}${ext}`);
}

/**
 * The decrypted bytes of a stored picture, for a writer that embeds them
 * rather than draws them (the vCard export). Null when the store is not
 * ready or the blob is not there.
 */
export async function loadStoredImageBytes(uuid: string): Promise<Uint8Array | null> {
  const store = getImageStore();
  if (!store) return null;
  try {
    return await store.getImage(uuid);
  } catch {
    return null;
  }
}

/**
 * Load an encrypted image by uuid to a cached object URL, for read-only
 * thumbnails outside the editor (e.g. the Files grid). Reuses the same
 * decrypt + blob-URL cache as the editor node view. Returns null if the
 * store isn't ready or the blob isn't available yet.
 */
export async function loadEncryptedImageUrl(uuid: string): Promise<string | null> {
  return readEncryptedImageUrl(uuid).catch(() => null);
}

/** As loadEncryptedImageUrl, except that a read that failed throws: the viewer tells a storage that did not answer from a picture not there (fig 9). */
export async function readEncryptedImageUrl(uuid: string): Promise<string | null> {
  const cached = blobUrlCache.get(uuid);
  if (cached) return cached;
  const store = getImageStore();
  if (!store) return null;
  const blob = await store.getImage(uuid);
  if (!blob) return null;
  const drawable = await drawablePicture(blob);
  const existing = blobUrlCache.get(uuid);
  if (existing) return existing;
  const url = pictureObjectUrl(drawable);
  blobUrlCache.set(uuid, url);
  return url;
}

/**
 * The stored picture an object URL of this tab shows, as a `pn:img/` or
 * `pn:file/` ref, or null. The browser's "Copy image" names that URL in the
 * clipboard HTML, and this turns it back into the picture we already hold
 * instead of a second copy.
 */
export function refForObjectUrl(url: string): string | null {
  if (!url.startsWith('blob:')) return null;
  for (const [uuid, cached] of blobUrlCache) if (cached === url) return `${IMAGE_URI_PREFIX}${uuid}`;
  const file = attachmentIdForUrl(url);
  return file ? `${FILE_REF_PREFIX}${file}` : null;
}
