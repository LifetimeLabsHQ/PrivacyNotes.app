/**
 * Image store: encrypted blobs, cached in IndexedDB first. An upload returns
 * its UUID at once and finishes in the background; processPendingUploads()
 * retries blobs that never reached the server. Blob naming `<pubkey>/<uuid>`:
 * bucket RLS matches the path prefix to the user's pubkey.
 */

import { decryptBlob, type SupabaseClient } from '@notes/shared';
import { ownsLocalData } from './authStorage';
import { signedOutSince, signInStamp, signOutMarkLeft } from './liveSignIn';
import { readWiped } from './localDataLock';
import { db } from './db';
import { openWithRing } from './keyRing';
import { isDemoMode } from './demo';
import { isUnsyncedLocalVault } from './localOnly';
import { recordSyncFault } from './syncFaults';
import { isServerWriteBlocked } from './syncPause';
import { uploadsHeldForWifi } from './wifiOnly';
import { recalculateQuota } from './devices';
import { claimRemoval, markIfPending } from './blobUploadRecovery';
import { PENDING_GC_WAIT_MS, settleWithin } from './pendingGcWait';
import { BlobStoreBase, type RemovalChecks, UPLOAD_REFUSED, isBlobQuotaError, isPermanentUploadError } from './blobStoreBase';
import { BlobError, blobBackend } from './blobStore';
import { sha256Hex } from './sha256Hex';
import { BlobDamagedError } from './blobDamaged';
import { newBlobId, openedImageBytes, sealedImageBytes } from './blobBind';

/**
 * Encrypted blob sizes learned from a Storage listing, keyed by uuid.
 * imageDedup is keyed by the pre-encryption hash, which only the uploading
 * device holds, so a new phone or cleared cache has no row to update. Blobs
 * are immutable: nothing invalidates this, and it spares a bucket scan.
 */
const IMAGE_SIZES_KEY = 'imageSizesByUuid';

export async function readImageSizes(): Promise<Record<string, number>> {
  const entry = await db.kv.get(IMAGE_SIZES_KEY);
  if (typeof entry?.value !== 'string') return {};
  try {
    const parsed: unknown = JSON.parse(entry.value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, number>;
  } catch {
    return {};
  }
}

export async function rememberImageSizes(sizes: Record<string, number>, current = () => true): Promise<void> {
  if (Object.keys(sizes).length === 0) return;
  const merged = { ...(await readImageSizes()), ...sizes };
  if (!current()) return;
  await db.kv.put({ key: IMAGE_SIZES_KEY, value: JSON.stringify(merged) });
}

/** Storage returns at most this many names per listing call. */
const LIST_PAGE = 1000;

/** Pending-GC ids per request. Every id rides the `.in()` filter in the URL,
 *  about 39 bytes each, and a proxy refuses a URL past about 8 KB (200 ids):
 *  one cancel for a large batch failed on every pass, and the server purge
 *  then deleted files that notes use. Same chunk as the tombstone push in
 *  sync.ts. A cancel that fails part way answers null, and the retry treats
 *  the ids an earlier chunk took as gone and uploads them again: safe. */
const GC_CHUNK = 50;

function gcChunks(uuids: string[]): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < uuids.length; i += GC_CHUNK) out.push(uuids.slice(i, i + GC_CHUNK));
  return out;
}

/**
 * `sizes` holds the wanted uuids only: attachments share the bucket, and a
 * caller mapping sizes onto items by uuid would show theirs in place of the
 * real one. `absent` names uuids the listing walked past; nothing here
 * remembers them, as the blob can still arrive from another device.
 */
export async function listImageSizes(
  supabase: SupabaseClient,
  pubkey: string,
  wanted: string[],
): Promise<{ sizes: Map<string, number>; absent: string[] }> {
  const sizes = new Map<string, number>();
  const wantedSet = new Set(wanted);
  const outstanding = new Set(wanted);
  if (outstanding.size === 0) return { sizes, absent: [] };

  const stamp = signInStamp();
  const wiped = readWiped();
  const current = () => !signedOutSince(stamp) && signOutMarkLeft() === null && readWiped() === wiped && ownsLocalData(pubkey);
  const backend = blobBackend(supabase, pubkey);
  const learned: Record<string, number> = {};
  for (let after: string | null = null; outstanding.size > 0; ) {
    if (!current()) return { sizes, absent: [] };
    const page = await backend.list(after, LIST_PAGE);
    // A failed page leaves the rest outstanding rather than absent: the
    // caller must not read a network error as "this blob is gone".
    if (!page || !current()) return { sizes, absent: [] };
    for (const obj of page) {
      if (obj.size > 0) {
        if (wantedSet.has(obj.uuid)) sizes.set(obj.uuid, obj.size);
        learned[obj.uuid] = obj.size;
      }
      outstanding.delete(obj.uuid);
    }
    if (page.length < LIST_PAGE) break;
    after = page[page.length - 1]!.uuid;
  }
  await db.transaction('rw', db.kv, async () => {
    if (current()) await rememberImageSizes(learned, current);
  });
  if (!current()) return { sizes, absent: [] };
  return { sizes, absent: [...outstanding] };
}

export interface PreparedImage {
  uuid: string;
  stage: () => Promise<void>;
  upload: () => void;
}

export class ImageStore extends BlobStoreBase<{ data: Uint8Array }> {
  /** Called when a background upload fails permanently. UI should show a toast. */
  onBackgroundError?: (error: string) => void;
  protected readonly logName = 'imageStore';
  protected readonly noun = 'Image';
  protected get dedup() {
    return db.imageDedup;
  }
  protected cached(uuid: string) {
    return db.imageCache.get(uuid);
  }
  protected plaintextOf(cached: { data: Uint8Array }, uuid: string): Uint8Array {
    return sealedImageBytes(uuid, cached.data);
  }
  protected retryUpload(uuid: string, _cached: { data: Uint8Array }, encrypted: Uint8Array): Promise<void> {
    return this._backgroundUpload(uuid, encrypted);
  }

  /**
   * Upload an image: encrypt, cache locally, return the UUID instantly; the
   * Supabase upload and quota adjustment run in the background. Identical
   * content (SHA-256 of the processed bytes) returns the existing UUID.
   */
  async uploadImage(data: Uint8Array, current?: () => boolean): Promise<string> {
    const image = await this.prepareImage(data, true, current);
    this.requirePictureSession(current);
    await image.stage();
    this.requirePictureSession(current);
    image.upload();
    return image.uuid;
  }

  /** Contact drafts may be abandoned during decoding. Only a committed note may queue their bytes. */
  async prepareImage(data: Uint8Array, reuseAtStage = false, current?: () => boolean): Promise<PreparedImage> {
    this.requirePictureSession(current);
    const hashHex = await sha256Hex(data);
    this.requirePictureSession(current);
    const existing = await db.imageDedup.get(hashHex);
    this.requirePictureSession(current);
    if (existing) {
      return { uuid: existing.uuid, stage: async () => {}, upload: () => {} };
    }

    const uuid = newBlobId();
    const encrypted = this.seal(sealedImageBytes(uuid, data));

    let winner = uuid;
    return {
      get uuid() { return winner; },
      stage: async () => {
        this.requirePictureSession(current);
        winner = await db.transaction('rw', db.imageCache, db.imageDedup, async () => {
          const twin = await db.imageDedup.get(hashHex);
          this.requirePictureSession(current);
          if (twin && reuseAtStage) return twin.uuid;
          // A deferred portrait already has its id in the contact draft.
          // Give that id its own retry row without displacing the first.
          const hash = twin && twin.uuid !== uuid ? `restore:${uuid}` : hashHex;
          await db.imageCache.put({ id: uuid, data, cachedAt: new Date().toISOString() });
          this.requirePictureSession(current);
          await db.imageDedup.put({ hash, uuid, encryptedSize: encrypted.length, pendingUpload: 1 });
          this.requirePictureSession(current);
          return uuid;
        });
      },
      upload: () => {
        if (winner === uuid) void this._backgroundUpload(uuid, encrypted).catch(() => {});
      },
    };
  }

  private requirePictureSession(current?: () => boolean): void {
    this.requireOwner();
    if (current && !current()) throw new Error('Picture canceled');
  }

  /**
   * Upload the encrypted blob and adjust quota. A permanent failure marks
   * the row UPLOAD_REFUSED and keeps the local cache, now the only copy, so
   * the image stays viewable offline. A transient one keeps pendingUpload
   * for retry on next init.
   */
  private async _backgroundUpload(uuid: string, encrypted: Uint8Array): Promise<void> {
    // Demo mode makes zero server calls - the blob lives only in the
    // throwaway local cache. Still do the bookkeeping the upload would
    // have done so the dedup row carries a real size for the Files view.
    if (this.ownershipLost()) return;
    if (isDemoMode()) {
      const cached = await db.imageDedup.where('uuid').equals(uuid).first();
      if (cached && !this.ownershipLost()) {
        await db.imageDedup.update(cached.hash, { pendingUpload: 0, encryptedSize: encrypted.length });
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
    // post-sync retry hook can now overlap with the initial upload from
    // uploadImage) - let the in-flight one own the pendingUpload bookkeeping
    // rather than racing it to the same Storage path.
    if (this.uploading.has(uuid)) {
      return;
    }
    this.uploading.add(uuid);
    try {
      // A removal claimed after this moment can be of the object a 409
      // below proves, so the settle compares against it.
      const attemptAt = Date.now();
      try {
        // Create-only. A taken name says an earlier attempt of ours landed,
        // which blobUploadRecovery.ts settles and counts once. The store's
        // one overwrite is the phrase change's same-size rewrite
        // (reencryptPass.ts).
        await this.backend.put(uuid, encrypted);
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
          // Keep local cache so restored/pasted images remain viewable offline,
          // and mark the row refused so the doomed upload is never retried.
          const dedup = await db.imageDedup.where('uuid').equals(uuid).first();
          if (dedup && !this.uploadStopped()) {
            await db.imageDedup.update(dedup.hash, { pendingUpload: UPLOAD_REFUSED });
          }
          if (this.uploadStopped()) return;
          this.onBackgroundError?.(msg);
          console.error('[imageStore] permanent upload failure, kept local cache:', uuid, msg);
          return;
        }
        if (error.kind === 'quota' || isBlobQuotaError(msg)) {
          // Retryable - pendingUpload stays 1, but still toast the user now.
          // Mark the row so the retry sweep skips it while it cannot fit
          // and the status surfaces say "doesn't fit".
          await markIfPending(db.imageDedup, uuid, { quotaBlocked: 1 }, this.uploadStopped);
          if (this.uploadStopped()) return;
          this.onBackgroundError?.(msg);
        }
        console.warn('[imageStore] transient upload failure, will retry:', uuid, msg);
        throw new Error(msg);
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
          // just to land back here.
          if (await claimRemoval(db.imageDedup, uuid, this.uploadStopped) && !this.uploadStopped()) {
            await this.backend.remove([uuid]).catch(() => {});
          }
          if (this.uploadStopped()) return;
          await markIfPending(db.imageDedup, uuid, { quotaBlocked: 1 }, this.uploadStopped);
          if (this.uploadStopped()) return;
          this.onBackgroundError?.(msg);
          console.error('[imageStore] quota exceeded, will retry:', uuid);
          return;
        }
        if (isPermanentUploadError(msg)) {
          // Remove the remote blob we just uploaded; the local cache stays,
          // refused, as the only copy.
          if (await claimRemoval(db.imageDedup, uuid, this.uploadStopped) && !this.uploadStopped()) {
            await this.backend.remove([uuid]).catch(() => {});
          }
          if (this.uploadStopped()) return;
          await markIfPending(db.imageDedup, uuid, { pendingUpload: UPLOAD_REFUSED }, this.uploadStopped);
          if (this.uploadStopped()) return;
          this.onBackgroundError?.(msg);
          console.error('[imageStore] permanent upload failure, kept local cache:', uuid, msg);
          return;
        }
        // Transient failure (network blip, 5xx, timeout): the object IS in
        // Storage, counted or not. Keep pendingUpload=1 so the retry sweep
        // meets it: its create-only upload answers 409 and the settle asks
        // the server to recount, which counts the bytes exactly once.
        // Clearing the flag here would understate usage until the next
        // recount, permanently if none ran.
        console.warn('[imageStore] adjust_blob_bytes failed, will retry:', msg);
        return;
      }

      // Clear pending flag and update encryptedSize (may have been 0 from
      // restoreBlobs - now we know the real size after encrypting).
      const dedup = await db.imageDedup.where('uuid').equals(uuid).first();
      if (dedup && !this.uploadStopped()) {
        await db.imageDedup.update(dedup.hash, { pendingUpload: 0, quotaBlocked: 0, encryptedSize: encrypted.length });
      }
    } finally {
      this.uploading.delete(uuid);
    }
  }




  /**
   * Get a decrypted image by UUID. Checks IndexedDB cache first,
   * then falls back to downloading + decrypting from Supabase Storage.
   * Returns null if the image doesn't exist.
   */
  async getImage(uuid: string): Promise<Uint8Array | null> {
    // Check cache first.
    if (this.ownershipLost()) return null;
    const cached = await db.imageCache.get(uuid);
    if (this.ownershipLost()) return null;
    if (cached) return cached.data;
    if (isUnsyncedLocalVault()) return null;

    // Download from the store, with one retry on auth errors.
    const result = await this._downloadWithRetry(uuid);
    if (this.ownershipLost() || !result) return null;

    const encrypted = new Uint8Array(await result.arrayBuffer());
    if (this.ownershipLost()) return null;
    // Bytes that do not open are told apart from a failed request; nothing
    // is cached or deleted for them. See blobDamaged.ts.
    const passKey = this.keyCopy();
    if (!passKey) throw new Error('Sign-out in progress');
    let decrypted: Uint8Array;
    try {
      decrypted = openWithRing('sync', passKey, (key) => decryptBlob(encrypted, key));
    } catch {
      throw new BlobDamagedError(uuid);
    } finally {
      passKey.fill(0);
    }
    // An object written for another id is not this image: damaged, the same
    // way, so nothing is cached or deleted (blobBind.ts).
    const image = openedImageBytes(uuid, decrypted);
    if (this.ownershipLost()) return null;
    if (image === null) throw new BlobDamagedError(uuid);
    decrypted = image;

    // Cache for next time.
    await db.imageCache.put({ id: uuid, data: decrypted, cachedAt: new Date().toISOString() });

    return this.ownershipLost() ? null : decrypted;
  }


  /**
   * Defer deletion: drop local rows, leave the Storage object for sweepBlobGC
   * (imageGC.ts, two-phase). A blob whose upload is pending or refused exists
   * only in this cache and an undo can bring its reference back, so its bytes
   * and dedup row stay; it is queued at size 0, as nothing was charged for it.
   */
  async deferDelete(ids: string[], checks?: RemovalChecks): Promise<void> {
    if (!ids.length || isDemoMode() || this.ownershipLost()) return;
    const { uuids, totalSize } = await this.queueRemovals('image', ids, checks?.stillRemoved);
    if (!uuids.length) return;

    // Below the release floor server writes pause (see sync.ts). The local
    // blobGC queue above survives, so the (also floor-gated) sweep deletes
    // the objects and settles quota once the user updates.
    if (this.ownershipLost() || isServerWriteBlocked()) return;

    // Server-side pending set: db.blobGC is device-local, and these rows let
    // the nightly purge remove the objects if this device never sweeps them.
    // Awaited up to PENDING_GC_WAIT_MS; a failure or stall is only logged or
    // outwaited, as the sweep re-asserts these rows on every pass.
    // Spec: packages/supabase/migrations/history/0068_pending_blob_gc_server_side.sql
    await settleWithin(this.ensurePendingGC(uuids, checks), PENDING_GC_WAIT_MS);

    // Report the delete (best-effort). A server with migration 0136 counts
    // files itself and ignores a negative report: the blob counts until the
    // sweep removes it from Storage. An older server decrements here.
    if (!this.ownershipLost() && totalSize > 0) {
      this.adjustBlobBytes(-totalSize)
        .then(({ error: rpcErr }) => {
          if (rpcErr) console.warn('[imageStore] adjust_blob_bytes failed:', rpcErr.message);
        });
    }
  }

  /**
   * Remove server-side pending-GC rows once their objects are gone or the
   * deletion was cancelled; answers whether the server took it. A row left
   * behind costs only quota accuracy for a settled object, but for a cancel
   * it is the deletion itself (the purge acts with no reference check): retry.
   */
  async clearPendingGC(uuids: string[]): Promise<boolean> {
    let ok = true;
    for (const chunk of gcChunks(uuids)) {
      const { error } = await this.supabase
        .from('pending_blob_gc')
        .delete()
        .eq('user_pubkey', this.pubkey)
        .in('uuid', chunk);
      if (error) {
        console.warn('[imageStore] pending_blob_gc clear failed:', error.message);
        ok = false;
      }
    }
    return ok;
  }

  /**
   * Cancel pending deletions, and answer which of them this call took: the
   * uuids whose row it deleted, or null when the request failed. A row it
   * did not find was taken by the purge (or by another device's cancel), and
   * after the purge its object is gone or going; the caller restores it.
   */
  async cancelPendingGC(uuids: string[]): Promise<Set<string> | null> {
    const taken = new Set<string>();
    for (const chunk of gcChunks(uuids)) {
      if (this.ownershipLost()) return null;
      const { data, error } = await this.supabase
        .from('pending_blob_gc')
        .delete()
        .eq('user_pubkey', this.pubkey)
        .in('uuid', chunk)
        .select('uuid');
      if (error) {
        console.warn('[imageStore] pending_blob_gc cancel failed:', error.message);
        return null;
      }
      for (const r of (data ?? []) as { uuid: string }[]) taken.add(r.uuid);
    }
    return taken;
  }

  /** The uuids of this account's server-side pending-GC rows, or null when
   *  a read failed. Read in pages keyed on the uuid, because the server
   *  answers at most 1,000 rows, and a row past that is one the purge then
   *  deletes unchecked. */
  async listPendingGC(): Promise<string[] | null> {
    const PAGE = 1000;
    const out: string[] = [];
    let after = '';
    for (;;) {
      let query = this.supabase.from('pending_blob_gc').select('uuid').eq('user_pubkey', this.pubkey);
      if (after) query = query.gt('uuid', after);
      const { data, error } = await query.order('uuid').limit(PAGE);
      if (error) {
        console.warn('[imageStore] pending_blob_gc read failed:', error.message);
        return null;
      }
      const page = ((data ?? []) as Array<{ uuid: string }>).map((r) => r.uuid);
      out.push(...page);
      if (page.length < PAGE) return out;
      after = page[page.length - 1]!;
    }
  }

  /** A server recount of this account's usage, from Storage ground truth;
   *  answers whether it ran. */
  async recountQuota(): Promise<boolean> {
    if (this.ownershipLost()) return false;
    return recalculateQuota(this.supabase);
  }

  /**
   * Remove Storage objects only: no local rows and no quota report (the
   * server takes a file's bytes off when its object goes). The store answers
   * for the batch as a whole (blobStore.ts), so a failure fails every uuid
   * and the sweep retries the batch.
   */
  removeRemoteOnly(uuids: string[]): Promise<{ removed: string[]; failed: string[] }> {
    return this.backend.remove(uuids);
  }
}
