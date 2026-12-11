import type { AttachmentMeta, AttachmentStore, DecryptedAttachment } from '../attachmentStore';
import { drawablePicture } from '../avifDisplay';
import { isBlobDamaged } from '../blobDamaged';
import i18n from '../i18n';
import type { SaveResult } from '../saveFile';

// ------------------------------------------------------------------
// Constants
// ------------------------------------------------------------------

export const FILE_URI_PREFIX = 'pn:file/';

// ------------------------------------------------------------------
// Rename requests from outside the editor
// ------------------------------------------------------------------

type RenameListener = (uuid: string) => void;
const renameListeners = new Set<RenameListener>();

/**
 * The most recent request, kept for a moment after it is made. A chip's node
 * view mounts asynchronously, so a request that arrives with the note - which
 * is how the Files pillar sends one - reaches no listener at all. The chip
 * claims it on mount instead.
 */
let pendingRename: { uuid: string; at: number } | null = null;

/** How long a request waits for its chip to appear. */
const RENAME_REQUEST_TTL_MS = 4000;

/**
 * Ask the chip holding `uuid` to open its rename field. The Files pillar's
 * Rename row opens the parent note and calls this, so the name is written
 * only by the chip inside the live editor: a list that rewrote the note body
 * would lose the race against a debounced edit still pending there.
 */
export function requestAttachmentRename(uuid: string) {
  pendingRename = { uuid, at: Date.now() };
  for (const listener of renameListeners) listener(uuid);
}

export function subscribeToRenameRequests(listener: RenameListener): () => void {
  renameListeners.add(listener);
  return () => { renameListeners.delete(listener); };
}

/** True once, for the chip a live request was aimed at. */
export function claimPendingRename(uuid: string | null): boolean {
  if (!uuid || !pendingRename || pendingRename.uuid !== uuid) return false;
  if (Date.now() - pendingRename.at > RENAME_REQUEST_TTL_MS) {
    pendingRename = null;
    return false;
  }
  pendingRename = null;
  return true;
}

// ------------------------------------------------------------------
// Audio length
// ------------------------------------------------------------------

/**
 * The playable length of an audio element in seconds, or 0 when the browser
 * will not say. An in-app recording has no header length (`duration` reads
 * Infinity); seeking far past the end makes the browser report it. Each seek
 * finishes before the next, as a player may drop one made mid-seek.
 */
export function resolveDuration(audio: HTMLAudioElement): Promise<number> {
  if (Number.isFinite(audio.duration) && audio.duration > 0) {
    return Promise.resolve(audio.duration);
  }
  return new Promise<number>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = async () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      audio.removeEventListener('durationchange', onDurationChange);
      await seekSettled(audio);
      try { audio.currentTime = 0; } catch { /* not seekable */ }
      await seekSettled(audio);
      resolve(Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0);
    };
    const onDurationChange = () => {
      if (Number.isFinite(audio.duration)) void finish();
    };
    audio.addEventListener('durationchange', onDurationChange);
    timer = setTimeout(() => { void finish(); }, 1500);
    try {
      audio.currentTime = 1e101;
    } catch {
      void finish();
    }
  });
}

/** Resolves once a running seek ends (`seeked`), or after 1.5 s if it never says. */
function seekSettled(audio: HTMLAudioElement): Promise<void> {
  if (!audio.seeking) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      audio.removeEventListener('seeked', done);
      resolve();
    };
    const timer = setTimeout(done, 1500);
    audio.addEventListener('seeked', done);
  });
}

// ------------------------------------------------------------------
// Global store registry - set by NotesView when auth is ready
// ------------------------------------------------------------------

let _attachmentStore: AttachmentStore | null = null;

export function setAttachmentStore(store: AttachmentStore | null) {
  _attachmentStore = store;
}

export function getAttachmentStore(): AttachmentStore | null {
  return _attachmentStore;
}

/**
 * The chip's line for a read from the storage that failed: for an account
 * whose files are in its own storage, fig 9's "Your storage did not answer"
 * (the store's own message, "own storage: no-secret" say, is no sentence for
 * a person); otherwise the message as before.
 */
export function readError(err: unknown): string {
  if (getAttachmentStore()?.inOwnStorageNow()) return i18n.t('ownStorage:app.pictureUnreachable');
  return err instanceof Error ? err.message : i18n.t('media:attachment.downloadFailed');
}

/**
 * Fig 9's line for a picture of an account in its own storage that did not
 * open: "Your storage did not answer" when the read failed or the storage is
 * closed on this device, "Not uploaded yet" when it answered with nothing.
 * Null for an account in our store, which keeps "Image not found".
 */
export function ownPictureMiss(readFailed: boolean): string | null {
  const open = getAttachmentStore()?.ownStorageOpenNow() ?? null;
  if (open === null) return null;
  return !open || readFailed ? i18n.t('ownStorage:app.pictureUnreachable') : i18n.t('media:attachment.notUploaded');
}

/**
 * As loadAttachmentData, except that bytes which do not open throw
 * BlobDamagedError: the one failure a chip or a picture shows as damaged.
 */
async function readAttachmentData(uuid: string): Promise<DecryptedAttachment | null> {
  const store = getAttachmentStore();
  if (!store) return null;
  try {
    return await store.getAttachment(uuid);
  } catch (err) {
    if (isBlobDamaged(err)) throw err;
    // In the person's own storage a read that failed is no "not here": the
    // caller says the storage did not answer (fig 9). Our store keeps its null.
    if (store.inOwnStorageNow()) throw err;
    return null;
  }
}

/** A decrypted attachment, or null when it is neither here nor on the server. */
export async function loadAttachmentData(uuid: string): Promise<DecryptedAttachment | null> {
  return readAttachmentData(uuid).catch(() => null);
}

interface AttachmentHead {
  meta: AttachmentMeta;
  data: Uint8Array;
  totalBytes: number;
  truncated: boolean;
}

/**
 * Read up to `maxBytes` of an attachment's decrypted bytes. Uses the streaming
 * path when available so multi-gigabyte format 2 text or log files decrypt only
 * their opening chunk instead of buffering the whole file in RAM. Rethrows
 * BlobDamagedError so callers can show the damaged-file state.
 */
export async function loadAttachmentHead(uuid: string, maxBytes: number): Promise<AttachmentHead | null> {
  const store = getAttachmentStore();
  if (!store) return null;
  if (typeof store.openAttachmentStream === 'function') {
    try {
      const stream = await store.openAttachmentStream(uuid);
      if (!stream) return null;
      const chunks: Uint8Array[] = [];
      let collected = 0;
      let truncated = false;
      for await (const chunk of stream.chunks) {
        if (chunk.byteLength === 0) continue;
        const room = maxBytes - collected;
        if (room <= 0) {
          truncated = true;
          break;
        }
        if (chunk.byteLength > room) {
          chunks.push(chunk.subarray(0, room));
          collected += room;
          truncated = true;
          break;
        }
        chunks.push(chunk);
        collected += chunk.byteLength;
        if (collected >= maxBytes) {
          truncated = (stream.meta.size || 0) > maxBytes;
          break;
        }
      }
      const data = chunks.length === 1 ? new Uint8Array(chunks[0]!) : new Uint8Array(collected);
      if (chunks.length > 1) {
        let off = 0;
        for (const c of chunks) {
          data.set(c, off);
          off += c.byteLength;
        }
      }
      const totalBytes = Math.max(stream.meta.size || 0, collected);
      return { meta: stream.meta, data, totalBytes, truncated: truncated || totalBytes > maxBytes };
    } catch (err) {
      if (isBlobDamaged(err)) throw err;
      return null;
    }
  }
  try {
    const att = await store.getAttachment(uuid);
    if (!att) return null;
    const totalBytes = Math.max(att.meta.size || 0, att.data.byteLength);
    const truncated = att.data.byteLength > maxBytes || totalBytes > maxBytes;
    const data = att.data.byteLength > maxBytes ? new Uint8Array(att.data.subarray(0, maxBytes)) : new Uint8Array(att.data);
    return { meta: att.meta, data, totalBytes, truncated };
  } catch (err) {
    if (isBlobDamaged(err)) throw err;
    return null;
  }
}

/** Save a stored attachment directly to disk (streaming format 2 blobs without RAM buffering). */
export async function saveStoredAttachment(uuid: string, filename?: string): Promise<SaveResult | null> {
  const store = getAttachmentStore();
  if (!store) return null;
  return store.saveAttachmentToDisk(uuid, filename);
}

/**
 * Attachment pictures as object URLs, kept for the session the way the
 * picture cache in EncryptedImage.tsx is, so a chip, a Files tile, a picture
 * placed from Files and the viewer that show one file decrypt it once.
 */
const attachmentUrlCache = new Map<string, string>();

/**
 * An object URL for an attachment's bytes, or null when it is not here and
 * not on the server; bytes that do not open throw BlobDamagedError.
 * Typed by the stored MIME, because an SVG in an untyped blob does not draw.
 */
export async function readAttachmentUrl(uuid: string): Promise<string | null> {
  const cached = attachmentUrlCache.get(uuid);
  if (cached) return cached;
  const att = await readAttachmentData(uuid);
  if (!att) return null;
  const drawable = await drawablePicture(att.data);
  const existing = attachmentUrlCache.get(uuid);
  if (existing) return existing;
  const url = URL.createObjectURL(new Blob([drawable.bytes as BlobPart], { type: drawable.mime ?? (att.meta.mime || '') }));
  attachmentUrlCache.set(uuid, url);
  return url;
}

/** An object URL for an attachment's bytes, or null when it cannot be read. */
export async function loadAttachmentUrl(uuid: string): Promise<string | null> {
  return readAttachmentUrl(uuid).catch(() => null);
}

/** The cached URL, without reading anything. Lets a node view paint on its first frame. */
export function cachedAttachmentUrl(uuid: string): string | null {
  return attachmentUrlCache.get(uuid) ?? null;
}

/** The attachment an object URL of this tab shows, or null. A paste of the
 *  browser's "Copy image" names that URL, and this turns it back into the
 *  stored file instead of a second copy. */
export function attachmentIdForUrl(url: string): string | null {
  for (const [uuid, cached] of attachmentUrlCache) if (cached === url) return uuid;
  return null;
}

/** A PDF's first page as a picture, with the document's page count. */
export type PdfCoverImage = { url: string; pages: number };

/** Draws in flight or done, by attachment uuid. A chip mounts again on every
 *  edit near it, and re-reading a large PDF each time would show; holding the
 *  promise also lets the chip, the card and a Files tile share one draw. */
const pdfCoverDraws = new Map<string, Promise<PdfCoverImage>>();
/** The same covers once drawn, so a remount paints on its first frame. */
const pdfCovers = new Map<string, PdfCoverImage>();

/**
 * The first page of a stored PDF, drawn once per session per file. pdf.js is
 * fetched by the first call. Rejects when the file cannot be read or opened,
 * and a failure is not remembered: the file may arrive with the next sync.
 */
export function loadPdfCover(uuid: string): Promise<PdfCoverImage> {
  let pending = pdfCoverDraws.get(uuid);
  if (!pending) {
    pending = (async () => {
      const [{ drawCover }, att] = await Promise.all([import('../PdfPages'), loadAttachmentData(uuid)]);
      if (!att) throw new Error('missing');
      // pdf.js takes ownership of the bytes it is given, so it gets a copy.
      const cover = await drawCover(new Uint8Array(att.data));
      pdfCovers.set(uuid, cover);
      return cover;
    })();
    pdfCoverDraws.set(uuid, pending);
    pending.catch(() => pdfCoverDraws.delete(uuid));
  }
  return pending;
}

/** The drawn cover, without reading anything. */
export function cachedPdfCover(uuid: string): PdfCoverImage | null {
  return pdfCovers.get(uuid) ?? null;
}

/** The file card's further pages (2 and 3), drawn only for a card with
 *  several pages; the chip and Files need only the cover. */
const pdfStripDraws = new Map<string, Promise<string[]>>();
const pdfStrips = new Map<string, string[]>();

export function loadPdfStrip(uuid: string, last: number): Promise<string[]> {
  let pending = pdfStripDraws.get(uuid);
  if (!pending) {
    pending = (async () => {
      const [{ drawStrip }, att] = await Promise.all([import('../PdfPages'), loadAttachmentData(uuid)]);
      if (!att) throw new Error('missing');
      const urls = await drawStrip(new Uint8Array(att.data), last);
      pdfStrips.set(uuid, urls);
      return urls;
    })();
    pdfStripDraws.set(uuid, pending);
    pending.catch(() => pdfStripDraws.delete(uuid));
  }
  return pending;
}

export function cachedPdfStrip(uuid: string): string[] | null {
  return pdfStrips.get(uuid) ?? null;
}

export type AttachmentOptions = {
  /**
   * Called with the new name after a chip is renamed. The editor decides
   * whether anything outside the document should follow; see the wiring in
   * `Editor.tsx`.
   */
  onRename: ((name: string) => void) | null;
  /**
   * Allow inline rename on the chip even when the host editor is read-only
   * (e.g. Vault View mode on an unlocked item, where dropzone/delete stay hidden).
   */
  allowRename?: boolean;
  /**
   * The note is one the Files pillar made. While it holds one file, that file
   * is the whole note and its name alone previews nothing, so a picture or a
   * PDF draws as a card with the file itself on it instead of a one-line
   * chip. A note of several files keeps its chips (`showsFileCard`).
   */
  filePreview: boolean;
};
