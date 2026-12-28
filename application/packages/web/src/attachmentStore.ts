/**
 * Attachment store - upload, fetch, delete for encrypted file blobs.
 *
 * Local-first architecture:
 * - Upload: encrypt → cache in IndexedDB → return UUID instantly →
 *   background upload to Supabase Storage + quota adjustment.
 * - Fetch: check IndexedDB cache → fall back to Supabase download.
 * - On init: processPendingUploads() retries blobs that were cached
 *   locally but never made it to the server (app closed, network error).
 *
 * Blob format: [4-byte header length (LE)] [JSON header] [file bytes]
 * Small files use encryptBlob. Large transfers seal chunks independently.
 *
 * URI scheme: pn:file/<uuid> (vs pn:img/<uuid> for images)
 */

import { decryptBlob } from '@notes/shared';
import { db, restoredPartPrefix } from './db';
import { currentKeyEpoch, isRingKey, openWithRing } from './keyRing';
import { isDemoMode } from './demo';
import { isUnsyncedLocalVault } from './localOnly';
import { recordSyncFault } from './syncFaults';
import { isServerWriteBlocked } from './syncPause';
import { uploadsHeldForWifi } from './wifiOnly';
import { claimRemoval, markIfPending } from './blobUploadRecovery';
import { PENDING_GC_WAIT_MS, settleWithin } from './pendingGcWait';
import { BlobStoreBase, type RemovalChecks, UPLOAD_REFUSED, isBlobQuotaError, isPermanentUploadError } from './blobStoreBase';
import { BlobError, MAX_SEALED_BYTES, MAX_WHOLE_BYTES, retryBlobRequest, backendSupportsMultipart, wholeFileRanges, type BlobBackend } from './blobStore';
import { sha256Hex } from './sha256Hex';
import { BlobDamagedError } from './blobDamaged';
import { encodeAttachmentHeaderPrefix, MAX_ATTACHMENT_HEADER_BYTES } from './attachmentHeader';
import { attachmentHeaderFits, newBlobId } from './blobBind';
import { FILE_SIZE_LIMIT_PRO_APP, FILE_SIZE_LIMIT_WHOLE } from './attachmentLimits';
import { saveBlob, saveStreamToDisk, type SaveResult, type SaveSignal } from './saveFile';
import { readBlobBytes } from './attachment/readBlob';
import { mediaWipeSignal } from './mediaWipe';

/** Files strictly above 50 MB use format 2 resumable multipart uploads when the backend supports them. */
export const CHUNKED_UPLOAD_THRESHOLD = 50 * 1000 * 1000;

/** Fast inline check for the 80-byte format 2 trailer magic "PNC2" at EOF so small
 *  format 1 downloads never need to dynamically load chunkedUpload.ts. */
function looksLikeFormat2Tail(bytes: Uint8Array): boolean {
  if (bytes.length < 80) return false;
  const off = bytes.length - 80;
  return bytes[off] === 0x50 && bytes[off + 1] === 0x4e && bytes[off + 2] === 0x43 && bytes[off + 3] === 0x32;
}

export interface AttachmentSaveOptions {
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export interface UploadAttachmentOptions {
  /** Fraction complete (0..1) and detailed part/byte stats during streaming format 2 multipart uploads. */
  onProgress?: (fraction: number, info?: import('./chunkedUpload').ChunkedUploadProgress) => void;
  signal?: AbortSignal;
}

export type EditorPlaceResult =
  | { placed: true; src: string }
  | { placed: false; reason: 'closed' | 'readonly' };

export interface EditorUploadRequest {
  file: File;
  /** Hide filename/MIME in the Upload Manager (Vault items or protected notes). */
  privateName?: boolean;
  /** Target note id when uploading into a note. */
  noteId?: string;
  /** Places the stored attachment into its live editor view; called on initial completion or after Resume/Retry. */
  place?: (stored: { uuid: string; meta: AttachmentMeta; uploaded: Promise<void> }) => EditorPlaceResult;
  /** Session abort signal (e.g. per-note PIN wipe) that cancels queued or active managed uploads. */
  signal?: AbortSignal;
}

export interface EditorUploadFailureNotice {
  error: string;
  errorCode?: 'storage-full' | 'storage-full-kept';
  privateName?: boolean;
  noteId?: string;
}

export interface EditorBackgroundUploadNotice {
  file: File;
  uploaded: Promise<void>;
  privateName?: boolean;
  noteId?: string;
}

/** Metadata stored alongside the file, encrypted in the blob header. */
export interface AttachmentMeta {
  name: string;     // Original filename
  mime: string;     // MIME type
  size: number;     // Original file size in bytes
}

/** Decrypted attachment: metadata + raw file bytes. */
export interface DecryptedAttachment {
  meta: AttachmentMeta;
  data: Uint8Array;
}

/** Encode metadata + file data into a single Uint8Array for encryption. */
function packAttachment(meta: AttachmentMeta, uuid: string, data: Uint8Array): Uint8Array {
  const header = encodeAttachmentHeaderPrefix(meta, uuid);
  const combined = new Uint8Array(header.length + data.length);
  combined.set(header);
  combined.set(data, header.length);
  return combined;
}

/** Unpack a decrypted blob into metadata + file data. */
export function unpackAttachment(combined: Uint8Array): DecryptedAttachment {
  if (combined.length < 5) {
    throw new Error('Attachment blob too short');
  }

  const headerLen =
    combined[0]! |
    (combined[1]! << 8) |
    (combined[2]! << 16) |
    (combined[3]! << 24);

  if (headerLen < 2 || headerLen > MAX_ATTACHMENT_HEADER_BYTES || 4 + headerLen > combined.length) {
    throw new Error('Invalid attachment header length');
  }

  const headerBytes = combined.slice(4, 4 + headerLen);
  const headerJson = new TextDecoder().decode(headerBytes);
  const meta: AttachmentMeta = JSON.parse(headerJson);
  const data = combined.slice(4 + headerLen);

  return { meta, data };
}

export class AttachmentStore extends BlobStoreBase<DecryptedAttachment> {
  /** Called when a background upload fails permanently. UI should show a toast. */
  onBackgroundError?: (filename: string, error: string) => void;
  onEditorUpload?: (req: EditorUploadRequest) => Promise<{ uuid: string; meta: AttachmentMeta; uploaded: Promise<void>; src?: string | null } | null>;
  onEditorUploadError?: (file: File, failure: EditorUploadFailureNotice) => void;
  onEditorBackgroundUpload?: (notice: EditorBackgroundUploadNotice) => void;
  protected readonly logName = 'attachmentStore';
  protected readonly noun = 'Attachment';
  protected get dedup() {
    return db.attachmentDedup;
  }
  protected override async retryRestored(uuid: string): Promise<boolean> {
    if (!await db.attachmentCache.where('id').equals(restoredPartPrefix(uuid) + 0).count()) return false;
    const epoch = currentKeyEpoch();
    const stopped = () => this.uploadStopped() || currentKeyEpoch() !== epoch || isRingKey('sync', this.encryptionKey);
    if (stopped() || isUnsyncedLocalVault()) return true;
    const { repairRestored } = await import('./restoredAttachment');
    this.uploading.add(uuid);
    try {
      await repairRestored(uuid, this.backend, () => this.keyCopy(), stopped);
    } finally {
      this.uploading.delete(uuid);
    }
    return true;
  }

  protected cached(uuid: string) {
    return db.attachmentCache.get(uuid);
  }
  /** An object holds the packed form, metadata header and bytes, not the
   *  cache row's bytes alone. */
  protected plaintextOf(cached: DecryptedAttachment, uuid: string): Uint8Array {
    return packAttachment(cached.meta, uuid, cached.data);
  }
  protected retryUpload(uuid: string, cached: DecryptedAttachment, encrypted: Uint8Array): Promise<void> {
    return this._backgroundUpload(uuid, cached.meta.name, encrypted);
  }

  /**
   * Upload an attachment:
   * - <= 50 MB (format 1): pack + encrypt -> cache locally -> return UUID
   *   immediately, uploading in the background.
   * - > 50 MB (format 2): stream-encrypt in resumable parts (8 MiB on WebDAV)
   *   without buffering the file in RAM or IndexedDB, reporting live progress.
   */
  async uploadAttachment(
    file: File,
    opts?: UploadAttachmentOptions,
  ): Promise<{ uuid: string; meta: AttachmentMeta; uploaded: Promise<void> }> {
    const signal = opts?.signal;
    const check = () => {
      signal?.throwIfAborted();
      this.requireOwner();
    };
    check();
    const meta: AttachmentMeta = {
      name: file.name,
      mime: file.type || 'application/octet-stream',
      size: file.size,
    };

    if (file.size > FILE_SIZE_LIMIT_PRO_APP) throw new BlobError('too_large', 'too_large');
    if (file.size > CHUNKED_UPLOAD_THRESHOLD) {
      const canMp = !isDemoMode() && !isUnsyncedLocalVault() && (await backendSupportsMultipart(this.backend));
      check();
      if (canMp) {
        if (isServerWriteBlocked()) throw new Error('Sync is paused - resume sync before uploading large files.');
        if (uploadsHeldForWifi()) throw new Error('Uploads are paused until connected to Wi-Fi.');
        const { uploadChunkedAttachment } = await import('./chunkedUpload');
        check();
        let res: { uuid: string; sealedSize: number; plainSize: number };
        try {
          res = await uploadChunkedAttachment(file, meta, () => this.keyCopy(), this.backend, {
            onProgress: (fraction, info) => { if (!this.ownershipLost()) opts?.onProgress?.(fraction, info); },
            signal: opts?.signal,
          });
        } catch (err) {
          this.requireOwner();
          if (err instanceof BlobError) {
            // This transfer has no complete local copy for the background queue.
            if (err.kind === 'too_large' || isPermanentUploadError(err.message)) {
              throw Object.assign(err, { refusedForGood: true });
            }
          }
          throw err;
        }
        if (!this.ownershipLost()) {
          await db.attachmentDedup.put({
            hash: `f2:${res.uuid}`,
            uuid: res.uuid,
            encryptedSize: res.sealedSize,
            pendingUpload: 0,
            quotaBlocked: 0,
          });
        }
        this.requireOwner();
        return { uuid: res.uuid, meta, uploaded: Promise.resolve() };
      }
      if (file.size > FILE_SIZE_LIMIT_WHOLE) {
        throw new BlobError('transient', 'multipart_unavailable');
      }
    }

    const data = new Uint8Array(await file.arrayBuffer());

    // Content-hash dedup check.
    check();
    const hashHex = await sha256Hex(data);
    check();
    const existing = await db.attachmentDedup.get(hashHex);
    check();
    if (existing) {
      return {
        uuid: existing.uuid,
        meta,
        uploaded: Promise.resolve(),
      };
    }

    // The id first: a bound object carries it in its header (blobBind.ts).
    const uuid = newBlobId();
    const encrypted = this.seal(packAttachment(meta, uuid, data));
    check();
    // Two drops can finish hashing before either one writes. The cache and
    // the retry row must agree on the one id that both notes will name.
    let abort: (() => void) | undefined;
    const winner = await db.transaction('rw', db.attachmentCache, db.attachmentDedup, async (tx) => {
      check();
      abort = () => {
        try { tx.abort(); } catch { /* already committing */ }
      };
      signal?.addEventListener('abort', abort);
      const twin = await db.attachmentDedup.get(hashHex);
      check();
      if (!twin) {
        await db.attachmentCache.put({ id: uuid, meta, data, cachedAt: new Date().toISOString() });
        check();
        await db.attachmentDedup.put({ hash: hashHex, uuid, encryptedSize: encrypted.length, pendingUpload: 1 });
        check();
      }
      signal?.removeEventListener('abort', abort);
      return twin?.uuid ?? uuid;
    }).finally(() => {
      if (abort) signal?.removeEventListener('abort', abort);
      // IndexedDB can surface InvalidStateError for a request interrupted by tx.abort().
      signal?.throwIfAborted();
    });
    this.requireOwner();
    if (winner !== uuid) return { uuid: winner, meta, uploaded: Promise.resolve() };

    // Another note can already reference the committed winner. Never delete it on cancellation.
    const uploaded = this._backgroundUpload(uuid, meta.name, encrypted, check);

    return { uuid, meta, uploaded };
  }

  /** Abort any saved server multipart upload for `file` and clear its local resume row. */
  async cancelChunkedUpload(file: File): Promise<boolean> {
    if (file.size <= CHUNKED_UPLOAD_THRESHOLD || isDemoMode() || isUnsyncedLocalVault()) return false;
    const meta: AttachmentMeta = {
      name: file.name,
      mime: file.type || 'application/octet-stream',
      size: file.size,
    };
    const { abortSavedChunkedUpload } = await import('./chunkedUpload');
    this.requireOwner();
    return abortSavedChunkedUpload(file, meta, this.backend);
  }

  /**
   * Upload encrypted blob to Supabase and adjust quota.
   * On permanent failure: marks the row UPLOAD_REFUSED and keeps the
   * local cache, now the only copy, so restored attachments remain
   * viewable offline.
   * On transient failure: keeps pendingUpload for retry on next init.
   */
  private async _backgroundUpload(
    uuid: string,
    filename: string,
    encrypted: Uint8Array,
    beforeSend?: () => void,
  ): Promise<void> {
    // Demo mode makes zero server calls - the blob lives only in the
    // throwaway local cache. Still do the bookkeeping the upload would
    // have done so the dedup row carries a real size for the Files view.
    if (this.ownershipLost()) return;
    if (isDemoMode()) {
      const cached = await db.attachmentDedup.where('uuid').equals(uuid).first();
      if (cached && !this.ownershipLost()) {
        await db.attachmentDedup.update(cached.hash, { pendingUpload: 0, encryptedSize: encrypted.length });
      }
      return;
    }

    // Server writes blocked (release floor or user pause - see syncPause.ts).
    // Unlike the demo branch, do NOT clear pendingUpload: the blob must
    // upload once the block lifts, and the retry sweep (also gated) handles
    // that. Same hold while "Files on wifi only" waits for wifi.
    if (isServerWriteBlocked() || uploadsHeldForWifi()) return;
    if (this.ownershipLost()) return;

    // A concurrent upload of this same uuid is already running (the
    // post-sync retry hook can overlap with the initial upload from
    // uploadAttachment) - let the in-flight one own the pendingUpload
    // bookkeeping rather than racing it to the same Storage path.
    if (this.uploading.has(uuid)) {
      return;
    }
    const refuse = (msg: string, error?: BlobError) => {
      if (this.uploadStopped()) return;
      this.onBackgroundError?.(filename, msg);
      console.error('[attachmentStore] permanent upload failure, kept local cache:', uuid, msg);
      // The upload row distinguishes a permanent refusal from a retryable failure.
      throw Object.assign(error ?? new Error(msg), { refusedForGood: true });
    };
    this.uploading.add(uuid);
    try {
      // A removal claimed after this moment can be of the object a 409
      // below proves, so the settle compares against it.
      const attemptAt = Date.now();
      try {
        // Create-only, same as images: a taken name is an earlier attempt of
        // ours, settled by blobUploadRecovery.ts.
        await this.backend.put(uuid, encrypted, beforeSend);
      } catch (error) {
        if (this.uploadStopped()) return;
        if (!(error instanceof BlobError)) throw error;
        const msg = error.message;
        if (error.kind === 'exists') {
          await this._settleExistingObject(uuid, encrypted, attemptAt);
          return;
        }
        if (this.waitsForLater(error)) return;
        // By kind first, the message as before: the Worker's answers and
        // Storage's own text both reach the same branch.
        if (error.kind === 'too_large' || isPermanentUploadError(msg)) {
          // Keep local cache so restored attachments remain viewable offline,
          // and mark the row refused so the doomed upload is never retried.
          const dedup = await db.attachmentDedup.where('uuid').equals(uuid).first();
          if (dedup && !this.uploadStopped()) {
            await db.attachmentDedup.update(dedup.hash, { pendingUpload: UPLOAD_REFUSED });
          }
          return refuse(msg, error);
        }
        if (error.kind === 'quota' || isBlobQuotaError(msg)) {
          // Retryable - pendingUpload stays 1, but still toast the user now.
          // quotaBlocked keeps the retry sweep off the wire while the blob
          // cannot fit (backlog #143).
          await markIfPending(db.attachmentDedup, uuid, { quotaBlocked: 1 }, this.uploadStopped);
          if (this.uploadStopped()) return;
          this.onBackgroundError?.(filename, msg);
        }
        // Transient - leave pendingUpload=1 for retry on next init.
        console.warn('[attachmentStore] transient upload failure, will retry:', uuid, msg);
        throw error;
      }

      if (this.uploadStopped()) return;
      const { error: rpcErr, status: rpcStatus } = await this.adjustBlobBytes(encrypted.length);
      if (this.uploadStopped()) return;
      if (rpcErr) {
        const msg = rpcErr.message || '';
        if (!this.ownershipLost()) recordSyncFault({ step: 'file-up', status: rpcStatus, code: rpcErr.code || undefined, ref: uuid });
        if (isBlobQuotaError(msg)) {
          // Remove the remote blob we just uploaded (it must not sit in
          // Storage uncounted), but leave pendingUpload=1 so a later pass
          // retries the whole upload. quotaBlocked makes that later pass
          // wait for real headroom instead of re-uploading the full blob
          // just to land back here (backlog #143).
          if (await claimRemoval(db.attachmentDedup, uuid, this.uploadStopped) && !this.uploadStopped()) {
            await this.backend.remove([uuid]).catch(() => {});
          }
          if (this.uploadStopped()) return;
          await markIfPending(db.attachmentDedup, uuid, { quotaBlocked: 1 }, this.uploadStopped);
          if (this.uploadStopped()) return;
          this.onBackgroundError?.(filename, msg);
          console.error('[attachmentStore] quota exceeded, will retry:', uuid);
          throw new Error(msg);
        }
        if (isPermanentUploadError(msg)) {
          // Remove the remote blob we just uploaded; the local cache stays,
          // refused, as the only copy.
          if (await claimRemoval(db.attachmentDedup, uuid, this.uploadStopped) && !this.uploadStopped()) {
            await this.backend.remove([uuid]).catch(() => {});
          }
          if (this.uploadStopped()) return;
          await markIfPending(db.attachmentDedup, uuid, { pendingUpload: UPLOAD_REFUSED }, this.uploadStopped);
          return refuse(msg);
        }
        // Transient failure: same contract as imageStore - the object is in
        // Storage but uncounted, so keep pendingUpload=1 for the retry sweep
        // instead of silently understating usage (backlog #131). That sweep
        // meets a 409 and settles the accounting with a server recount.
        console.warn('[attachmentStore] adjust_blob_bytes failed, will retry:', msg);
        throw new Error(msg);
      }

      // Clear pending flag and update encryptedSize (may have been 0 from
      // restoreBlobs - now we know the real size after encrypting).
      const dedup = await db.attachmentDedup.where('uuid').equals(uuid).first();
      if (dedup && !this.uploadStopped()) {
        await db.attachmentDedup.update(dedup.hash, { pendingUpload: 0, quotaBlocked: 0, encryptedSize: encrypted.length });
      }
    } finally {
      this.uploading.delete(uuid);
    }
  }




  /** Open format 1 ciphertext bytes, verify header binding, and cache in IndexedDB. */
  private async _openAndCacheFormat1(uuid: string, encrypted?: Uint8Array, signal?: SaveSignal): Promise<DecryptedAttachment | null> {
    if (!encrypted) {
      const result = await this._downloadWithRetry(uuid);
      signal?.throwIfAborted();
      if (this.ownershipLost() || !result) return null;
      // Backfilled format 1 objects can exceed the single-upload ceiling.
      if (result.size > MAX_SEALED_BYTES) throw new BlobError('too_large', 'too_large');
      encrypted = await readBlobBytes(result, signal);
      signal?.throwIfAborted();
      if (this.ownershipLost()) return null;
    }
    // Bytes that do not open, or open to no readable header, are told apart
    // from a failed request; nothing is cached or deleted. See blobDamaged.ts.
    this.requireOwner();
    const passKey = this.keyCopy();
    if (!passKey) throw new Error('Sign-out in progress');
    let attachment: DecryptedAttachment;
    try {
      attachment = unpackAttachment(openWithRing('sync', passKey, (key) => decryptBlob(encrypted, key)));
    } catch {
      throw new BlobDamagedError(uuid);
    } finally {
      passKey.fill(0);
    }
    // A header written for another object is not this file: damaged, the
    // same way. The cache keeps the header without its id.
    const { id: _id, ...meta } = attachment.meta as AttachmentMeta & { id?: unknown };
    if (!attachmentHeaderFits(uuid, attachment.meta as { id?: unknown })) throw new BlobDamagedError(uuid);
    attachment = { meta, data: attachment.data };

    signal?.throwIfAborted();
    await db.attachmentCache.put({
      id: uuid,
      meta: attachment.meta,
      data: attachment.data,
      cachedAt: new Date().toISOString(),
    });

    this.requireOwner();
    return attachment;
  }

  /**
   * Probe an uncached remote object via an 80-byte Range suffix when the
   * backend supports range reads. Returns:
   * - `{ kind: 'missing' }` on 404
   * - `{ kind: 'format2', ... }` when a valid PNC2 trailer is at EOF
   * - `{ kind: 'format1', wholeBytes? }` when format 1 (carrying `wholeBytes`
   *   if the server returned 200 OK with the full body)
   * A whole WebDAV read can also hold a format 2 file moved from another store.
   */
  private async _probeRemote(uuid: string, signal?: SaveSignal): Promise<
    | { kind: 'missing' }
    | { kind: 'format1'; wholeBytes?: Uint8Array }
    | { kind: 'format2'; backend: BlobBackend; trailer: import('@notes/shared/chunked-blob').ChunkedTrailer; trailerBytes: Uint8Array }
  > {
    let tail: Awaited<ReturnType<NonNullable<typeof this.backend.getRange>>>;
    try {
      tail = this.backend.getRange && await retryBlobRequest(() => {
        signal?.throwIfAborted();
        this.requireOwner();
        return this.backend.getRange!(uuid, 'bytes=-80');
      });
      signal?.throwIfAborted();
    } catch (err) {
      if (err instanceof BlobError) throw new Error(`${this.noun} download failed: ${err.message}`);
      throw err;
    }
    let staged: Blob | undefined;
    if (tail === undefined) {
      const blob = await this._downloadWithRetry(uuid);
      signal?.throwIfAborted();
      if (!blob || this.ownershipLost()) return { kind: 'missing' };
      if (blob.size > MAX_SEALED_BYTES) throw new BlobError('too_large', 'too_large');
      staged = blob;
      const bytes = new Uint8Array(await blob.slice(-80).arrayBuffer());
      tail = { bytes, total: blob.size, format: 1 };
    }
    if (tail === null) return { kind: 'missing' };
    if (tail.whole && tail.bytes.length > MAX_WHOLE_BYTES) throw new BlobError('too_large', 'too_large');
    if (tail.format === 2 || looksLikeFormat2Tail(tail.bytes)) {
      const { tryParseChunkedTrailer } = await import('@notes/shared/chunked-blob');
      const last80 = tail.bytes.length >= 80 ? tail.bytes.subarray(tail.bytes.length - 80) : tail.bytes;
      const trailer = tryParseChunkedTrailer(last80, tail.total);
      if (trailer) {
        const backend = staged || tail.whole ? wholeFileRanges(this.backend, uuid, staged ?? tail.bytes, tail.total) : this.backend;
        return { kind: 'format2', backend, trailer, trailerBytes: new Uint8Array(last80) };
      }
      if (tail.format === 2) throw new BlobDamagedError(uuid);
    }
    if (staged) {
      signal?.throwIfAborted();
      return { kind: 'format1', wholeBytes: await readBlobBytes(staged, signal) };
    }
    return { kind: 'format1', ...(tail.whole ? { wholeBytes: tail.bytes } : {}) };
  }

  /**
   * Get a decrypted attachment by UUID. Checks cache first.
   * For format 2 objects (>50 MB), decrypts in memory up to 200 MB; larger
   * files throw Format2TooLargeError so callers use `saveAttachmentToDisk`.
   */
  async getAttachment(uuid: string): Promise<DecryptedAttachment | null> {
    if (this.ownershipLost()) return null;
    const cached = await readCachedAttachment(uuid, () => this.ownershipLost());
    if (cached) return cached;
    if (this.ownershipLost() || isUnsyncedLocalVault()) return null;

    const probe = await this._probeRemote(uuid);
    if (this.ownershipLost() || probe.kind === 'missing') return null;
    if (probe.kind === 'format2') {
      const { decryptFormat2ToMemory } = await import('./chunkedUpload');
      if (this.ownershipLost()) return null;
      const result = await decryptFormat2ToMemory(uuid, probe.trailer, probe.trailerBytes, () => this.keyCopy(), probe.backend);
      return this.ownershipLost() ? null : result;
    }
    return this._openAndCacheFormat1(uuid, probe.wholeBytes);
  }

  /**
   * Save an attachment directly to disk. Format 1 files use the local cache /
   * `saveBlob`; format 2 files stream chunk-by-chunk through decryption straight
   * to disk via `saveStreamToDisk` without a full-size plaintext allocation on native.
   *
   * Returns `null` when the blob does not exist in cache or remotely.
   */
  async saveAttachmentToDisk(
    uuid: string,
    filename?: string,
    opts?: AttachmentSaveOptions,
  ): Promise<SaveResult | null> {
    const session = mediaWipeSignal();
    const signal = { throwIfAborted() {
      session.throwIfAborted();
      opts?.signal?.throwIfAborted();
    } };
    signal.throwIfAborted();
    if (this.ownershipLost()) return null;
    const cached = await db.attachmentCache.get(uuid);
    signal.throwIfAborted();
    if (this.ownershipLost()) return null;
    if (cached) {
      const mime = cached.meta.mime || 'application/octet-stream';
      return saveBlob(new Blob([cached.data as BlobPart], { type: mime }), filename || cached.meta.name || 'download', signal);
    }
    const restored = await this._restored(uuid);
    signal.throwIfAborted();
    if (restored) {
      return saveStreamToDisk(filename || restored.meta.name || 'download', async sink => {
        let saved = 0;
        for await (const chunk of restored.chunks) {
          signal.throwIfAborted();
          await sink.write(chunk);
          this.requireOwner();
          saved += chunk.length;
          opts?.onProgress?.(saved / restored.meta.size);
          signal.throwIfAborted();
        }
      }, { mime: restored.meta.mime, signal });
    }
    if (this.ownershipLost() || isUnsyncedLocalVault()) return null;

    const probe = await this._probeRemote(uuid, signal);
    signal.throwIfAborted();
    if (this.ownershipLost() || probe.kind === 'missing') return null;

    if (probe.kind === 'format2') {
      const { streamDecryptFormat2 } = await import('./chunkedUpload');
      signal.throwIfAborted();
      if (this.ownershipLost()) return null;
      const streamSignal = opts?.signal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([session, opts.signal])
        : (opts?.signal ?? session);
      return saveStreamToDisk(
        filename || 'download',
        async (sink) => {
          this.requireOwner();
          await streamDecryptFormat2(
            uuid,
            probe.trailer,
            probe.trailerBytes,
            () => this.keyCopy(),
            probe.backend,
            (chunk) => { signal.throwIfAborted(); this.requireOwner(); return sink.write(chunk); },
            { signal: streamSignal, onProgress: (fraction) => { this.requireOwner(); opts?.onProgress?.(fraction); } },
          );
          this.requireOwner();
        },
        { signal },
      );
    }

    const attachment = await this._openAndCacheFormat1(uuid, probe.wholeBytes, signal);
    signal.throwIfAborted();
    if (this.ownershipLost() || !attachment) return null;
    const mime = attachment.meta.mime || 'application/octet-stream';
    return saveBlob(
      new Blob([attachment.data as BlobPart], { type: mime }),
      filename || attachment.meta.name || 'download',
      signal,
    );
  }

  private async _restored(uuid: string) {
    if (!await db.attachmentCache.where('id').equals(restoredPartPrefix(uuid) + 0).count() || this.ownershipLost()) return null;
    const { restoredStream } = await import('./restoredAttachment');
    if (this.ownershipLost()) return null;
    const stream = await restoredStream(uuid);
    if (!stream || this.ownershipLost()) return null;
    return { meta: stream.meta, chunked: true, chunks: this.ownedChunks(stream.chunks) };
  }

  private async *ownedChunks(source: AsyncGenerator<Uint8Array> | Uint8Array[]) {
    this.requireOwner();
    for await (const chunk of source) {
      this.requireOwner();
      yield chunk;
      this.requireOwner();
    }
  }

  /**
   * Open an attachment as a streaming async generator of plaintext bytes
   * (used by streaming full-vault backup exports so multi-GB format 2 files
   * never buffer whole in RAM). Returns `null` when missing.
   */
  async openAttachmentStream(
    uuid: string,
  ): Promise<{ meta: AttachmentMeta; chunked: boolean; chunks: AsyncGenerator<Uint8Array, void, void> } | null> {
    if (this.ownershipLost()) return null;
    const cached = await db.attachmentCache.get(uuid);
    if (this.ownershipLost()) return null;
    if (cached) {
      return { meta: cached.meta, chunked: false, chunks: this.ownedChunks([cached.data]) };
    }
    const restored = await this._restored(uuid);
    if (restored) return restored;
    if (this.ownershipLost() || isUnsyncedLocalVault()) return null;

    const probe = await this._probeRemote(uuid);
    if (this.ownershipLost() || probe.kind === 'missing') return null;

    if (probe.kind === 'format2') {
      const { openFormat2Stream } = await import('./chunkedUpload');
      if (this.ownershipLost()) return null;
      const opened = await openFormat2Stream(uuid, probe.trailer, probe.trailerBytes, () => this.keyCopy(), probe.backend);
      if (this.ownershipLost()) return null;
      return { meta: opened.meta, chunked: true, chunks: this.ownedChunks(opened.chunks) };
    }

    if (!probe.wholeBytes && isUnsyncedLocalVault()) return null;
    const attachment = await this._openAndCacheFormat1(uuid, probe.wholeBytes);
    if (this.ownershipLost() || !attachment) return null;
    return { meta: attachment.meta, chunked: false, chunks: this.ownedChunks([attachment.data]) };
  }


  /**
   * Defer deletion of multiple attachments: remove local cache + dedup
   * rows immediately, but leave the Supabase Storage object in place (it
   * counts toward the quota until it leaves Storage). The uuid is
   * enqueued in db.blobGC so sweepBlobGC (imageGC.ts) can remove the remote object later, once
   * a clean sync pull has proven the local mirror is complete enough
   * to trust the reference re-check. See imageGC.ts for the full
   * two-phase design.
   *
   * A file whose upload is still pending, or was refused for good, keeps
   * its bytes and dedup row and is queued at size 0, for the reasons
   * ImageStore.deferDelete gives.
   */
  async deferDelete(ids: string[], checks?: RemovalChecks): Promise<void> {
    if (!ids.length || isDemoMode() || this.ownershipLost()) return;
    const { uuids, totalSize } = await this.queueRemovals('attachment', ids, checks?.stillRemoved);
    if (!uuids.length) return;

    // Below the release floor server writes pause (see sync.ts). The local
    // blobGC queue above survives, so the (also floor-gated) sweep deletes
    // the objects and settles quota once the user updates.
    if (this.ownershipLost() || isServerWriteBlocked()) return;

    // Server-side pending set (migration 0068) - same contract as
    // ImageStore.deferDelete, awaited for the same reason; see the comment
    // there.
    // Spec: packages/supabase/migrations/history/0068_pending_blob_gc_server_side.sql
    await settleWithin(this.ensurePendingGC(uuids, checks), PENDING_GC_WAIT_MS);

    // Report the delete (best-effort). A server with migration 0136 counts
    // files itself and ignores a negative report: the blob counts until the
    // sweep removes it from Storage. An older server decrements here.
    if (!this.ownershipLost() && totalSize > 0) {
      this.adjustBlobBytes(-totalSize)
        .then(({ error: rpcErr }) => {
          if (rpcErr) console.warn('[attachmentStore] adjust_blob_bytes failed:', rpcErr.message);
        });
    }
  }

  /**
   * Remove Storage objects only - no local row deletion and no quota
   * report (the server takes a file's bytes off when its object goes, and
   * sweepBlobGC drops any local rows it kept). Used by sweepBlobGC once
   * a queued uuid has cleared the grace period and the reference re-check.
   * The store answers for the batch as a whole (blobStore.ts), so a failure
   * fails every uuid and the sweep retries the whole batch next time.
   */
  removeRemoteOnly(uuids: string[]): Promise<{ removed: string[]; failed: string[] }> {
    return this.backend.remove(uuids);
  }
}


// Also used by the emergency export after a phrase change. Reading that
// backup must never ask a provider for bytes with a replaced credential.
export async function readCachedAttachment(uuid: string, stopped: () => boolean): Promise<DecryptedAttachment | null> {
  if (stopped()) return null;
  const row = await db.attachmentCache.get(uuid);
  if (stopped()) return null;
  if (row) return { meta: row.meta, data: row.data };
  if (!await db.attachmentCache.where('id').equals(restoredPartPrefix(uuid) + 0).count() || stopped()) return null;
  const { restoredStream } = await import('./restoredAttachment');
  if (stopped()) return null;
  const restored = await restoredStream(uuid, true);
  if (!restored || stopped()) return null;
  const data = new Uint8Array(restored.meta.size);
  let at = 0;
  for await (const chunk of restored.chunks) {
    if (stopped()) return null;
    data.set(chunk, at);
    at += chunk.length;
  }
  return stopped() ? null : { meta: restored.meta, data };
}
