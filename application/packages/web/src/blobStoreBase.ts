/**
 * What ImageStore and AttachmentStore share: the account and key they hold,
 * the in-flight guards, the download with its one session retry, the settle
 * of an object an earlier attempt stored (blobUploadRecovery.ts), and the
 * retry sweep of pending uploads. Each store supplies its own tables, the
 * plaintext an object holds, and its upload.
 */

import { decryptBlob, encryptBlob, type SupabaseClient } from '@notes/shared';
import { db, deleteCachedAttachments } from './db';
import { currentKeyEpoch, isRingKey, openWithRingAt } from './keyRing';
import { isDemoMode } from './demo';
import { ownsLocalData, PUBKEY_OWNER_KEY } from './authStorage';
import { hasLiveSignIn, signInStamp, signedOutSince, signOutMarkLeft } from './liveSignIn';
import { logAuthEvent } from './authDiag';
import { isServerWriteBlocked } from './syncPause';
import { uploadsHeldForWifi } from './wifiOnly';
import { fetchQuotaUsage, recalculateQuota } from './devices';
import { markIfPending, sameBytes, settleUnlessClaimed } from './blobUploadRecovery';
import { BlobError, blobBackend, uploadsHeldUntil, type BlobBackend } from './blobStore';
import { ownStorageNow, usesOwnStorage, usesOwnStorageNow } from './ownStorageUse';
import { readBlobBytes } from './attachment/readBlob';

export { isBlobQuotaError, isPermanentUploadError } from './blobStore';

/**
 * pendingUpload value for a blob the server refused for good. The retry
 * sweep and every pending count look for 1, so the row is never retried
 * or shown as waiting. The local cache still holds the only copy, and the
 * row's encryptedSize was never charged, so deferDelete keeps it the way
 * it keeps a pending blob.
 */
export const UPLOAD_REFUSED = 2;

/** The dedup rows of both stores have this one shape (db.ts). */
type DedupTable = typeof db.imageDedup;

export interface RemovalChecks {
  stillRemoved: (ids: string[]) => Promise<string[]>;
  afterEnqueue: (ids: string[]) => Promise<void>;
}

export abstract class BlobStoreBase<Cached extends { data: Uint8Array }> {
  protected supabase: SupabaseClient;
  /** The object store. Every read, write and removal of an object goes
   *  through it; `supabase` is for the account's tables and functions. */
  protected backend: BlobBackend;
  protected encryptionKey: Uint8Array;
  protected pubkey: string;
  /**
   * UUIDs with an upload or a settle in flight in this instance. The
   * post-sync retry sweep can reach a uuid whose first background upload is
   * still running and whose dedup row still says pendingUpload === 1; both
   * would send the same create-only upload, and the second would answer 409
   * and settle an object whose first upload has not finished its own
   * bookkeeping. The in-flight call owns the row, so a second caller for the
   * same uuid returns.
   */
  protected uploading = new Set<string>();
  /**
   * True while a processPendingUploads() sweep is running. The post-sync
   * retry hook fires on a timer, and a sweep can still be walking the pending
   * rows from the trigger before; a second sweep would only meet the guard
   * above row by row.
   */
  private sweepRunning = false;
  /** A sweep asked for with queueIfRunning while one ran: it runs once more when that one ends. */
  private sweepAgain = false;
  /** UUIDs whose object this instance already asked Storage about during a
   *  sweep, so a row that does not fit costs one probe per app start. */
  private probed = new Set<string>();
  private stale = false;
  private readonly stamp = signInStamp();
  private claimed = false;

  /** Called when the day's upload limit holds this account's new uploads,
   *  with the time the hold ends. The UI says so in one line. */
  onUploadsHeld?: (until: number) => void;

  /** The store's name in logs: `imageStore` or `attachmentStore`. */
  protected abstract readonly logName: string;
  /** The word that starts a download error: `Image` or `Attachment`. */
  protected abstract readonly noun: string;
  protected abstract readonly dedup: DedupTable;
  /** The cached row for a uuid. */
  protected abstract cached(uuid: string): Promise<Cached | undefined>;
  /** Restored large attachments have sealed pieces instead of a whole-file row. */
  protected retryRestored?(uuid: string): Promise<boolean>;
  /** The bytes an object holds for a cache row, with its row binding when
   *  `uuid` is a bound id (blobBind.ts). */
  protected abstract plaintextOf(cached: Cached, uuid: string): Uint8Array;
  /** Upload a pending row again, from its cached row and a fresh encryption. */
  protected abstract retryUpload(uuid: string, cached: Cached, encrypted: Uint8Array): Promise<void>;

  constructor(
    supabase: SupabaseClient,
    encryptionKey: Uint8Array,
    pubkey: string,
  ) {
    this.supabase = supabase;
    this.backend = blobBackend(supabase, pubkey);
    this.encryptionKey = encryptionKey;
    this.pubkey = pubkey;
    this.claimed = this.ownerPresent();
    this.stale = !isDemoMode() && (!hasLiveSignIn() || !ownsLocalData(pubkey));
  }

  /**
   * Whether this account's files are in its own storage, where our cap does
   * not reach: our quota calls skip it.
   * A developer build only (decision 8).
   */
  inOwnStorage(): Promise<boolean> {
    return usesOwnStorage(this.pubkey);
  }

  /** The same without waiting, for a screen that cannot wait (fig 9): false until it is known. */
  inOwnStorageNow(): boolean {
    return usesOwnStorageNow(this.pubkey);
  }

  /** For an account in its own storage, whether this device can reach it now (fig 9); null for an account in our store or one not known yet. */
  ownStorageOpenNow(): boolean | null {
    // A record our server did not answer says nothing of the storage: null, as for our store.
    if (!usesOwnStorageNow(this.pubkey)) return null;
    return ownStorageNow(this.pubkey)?.use === 'bucket';
  }

  /** adjust_blob_bytes, or nothing for an account in its own storage: a refusal at our cap would remove a file from the person's storage. */
  protected async adjustBlobBytes(delta: number): Promise<{ error: { message: string; code?: string } | null; status: number }> {
    if (await this.inOwnStorage() || this.ownershipLost() || isServerWriteBlocked() || (delta > 0 && uploadsHeldForWifi())) return { error: null, status: 204 };
    return this.supabase.rpc('adjust_blob_bytes', { delta });
  }

  get mediaOwner(): string { return this.pubkey; }

  private ownerPresent(): boolean {
    try { return localStorage.getItem(PUBKEY_OWNER_KEY) !== null; } catch { return false; }
  }

  // Boot can verify the IndexedDB mirror when the marker is unavailable.
  // Losing a marker this live store already observed still ends its work.
  ownershipLost(): boolean {
    if (this.stale) return true;
    const claimed = this.ownerPresent();
    const current = !signedOutSince(this.stamp) && (isDemoMode() || hasLiveSignIn()) && !signOutMarkLeft();
    // The demo database is separate even when a real vault shares the origin.
    const owner = isDemoMode() || ((!this.claimed || claimed) && ownsLocalData(this.pubkey));
    if (current && owner && this.encryptionKey.some((b) => b !== 0)) {
      this.claimed = claimed;
      return false;
    }
    this.stale = true;
    logAuthEvent(`${this.logName}:ownership-lost`, { expectedPk: this.pubkey.slice(0, 8) });
    return true;
  }

  /**
   * Idempotently re-assert server-side pending rows; the sweep does it every
   * pass, so a lost enqueue converges at the next clean pull. The table is
   * per-account, so one store covers image and attachment entries.
   * Spec: packages/supabase/migrations/history/0068_pending_blob_gc_server_side.sql
   */
  async ensurePendingGC(uuids: string[], checks?: RemovalChecks): Promise<void> {
    if (uuids.length === 0 || this.ownershipLost()) return;
    const { error } = await this.supabase
      .from('pending_blob_gc')
      .upsert(
        uuids.map((uuid) => ({ user_pubkey: this.pubkey, uuid })),
        { onConflict: 'user_pubkey,uuid', ignoreDuplicates: true }
      );
    if (error) console.warn(`[${this.logName}] pending_blob_gc enqueue failed:`, error.message);
    else if (checks && !this.ownershipLost()) await checks.afterEnqueue(uuids);
  }

  // Undo can land while an edit waits for the dedup row. Read the note
  // again inside the same transaction that evicts the bytes and queues
  // the deletion. A pending or refused upload has no other copy.
  protected async queueRemovals(
    kind: 'image' | 'attachment',
    ids: string[],
    recheck?: (ids: string[]) => Promise<string[]>,
  ) {
    const cache = kind === 'image' ? db.imageCache : db.attachmentCache;
    const dedup = this.dedup;
    const enqueuedAt = new Date().toISOString();
    const sizes = new Map<string, number>();
    for (const uuid of ids) {
      if (this.ownershipLost()) break;
      const row = await dedup.where('uuid').equals(uuid).first();
      if (this.ownershipLost()) break;
      const pending = row?.pendingUpload === 1 || row?.pendingUpload === UPLOAD_REFUSED;
      const size = pending ? 0 : row?.encryptedSize ?? 0;
      await db.transaction('rw', [cache, dedup, db.attachmentTextCache, db.blobGC, db.notes, db.versionQueue], async () => {
        if (this.ownershipLost()) return;
        if (recheck && (!(await recheck([uuid])).length || this.ownershipLost())) return;
        const writes = [db.blobGC.put({ uuid, kind, size, enqueuedAt })];
        await Promise.all(pending ? writes : [
          ...writes, kind === 'attachment' ? deleteCachedAttachments([uuid]) : cache.delete(uuid),
          dedup.where('uuid').equals(uuid).delete(), db.attachmentTextCache.delete(uuid),
        ]);
        sizes.set(uuid, size);
      });
    }
    const queued = [...sizes.keys()];
    const uuids = recheck && queued.length && !this.ownershipLost() ? await recheck(queued) : queued;
    return { uuids, totalSize: uuids.reduce((sum, id) => sum + sizes.get(id)!, 0) };
  }

  protected requireOwner(): void {
    if (this.ownershipLost()) throw new Error('Sign-out in progress');
  }

  protected readonly uploadStopped = (): boolean =>
    this.ownershipLost() || isServerWriteBlocked() || uploadsHeldForWifi();

  protected seal(plain: Uint8Array): Uint8Array {
    const key = this.keyCopy();
    if (!key) throw new Error('Sign-out in progress');
    try { return encryptBlob(plain, key); } finally { key.fill(0); }
  }

  /**
   * Private copy of the key for one encrypt operation. signOut zeroes
   * `this.encryptionKey` in place (the shared buffer passed into the
   * constructor), so a copy that comes back all-zero means sign-out is
   * already in progress - callers must bail rather than encrypt with a
   * dead key. Same pattern as sync.ts.
   */
  protected keyCopy(): Uint8Array | null {
    if (this.ownershipLost()) return null;
    const copy = new Uint8Array(this.encryptionKey);
    if (copy.every((b) => b === 0)) return null;
    return copy;
  }

  /**
   * An earlier attempt at this uuid already committed. Prove the object is
   * ours and our content, settle the byte accounting with a server recount,
   * and only then clear the pending flag.
   *
   * Every way out that is not a proven match leaves the row pending and the
   * local cache intact, so the blob stays viewable and nothing is charged or
   * overwritten. A plaintext mismatch is the one case that stops retrying:
   * the name is already taken by bytes that are not ours, no write of ours
   * can ever land there, and the local copy becomes the only copy - the same
   * standing as a blob the server refused on size.
   *
   * An object that is ours but sealed under a key of an earlier phrase is
   * written again under the current key before the row is cleared
   * (_rewriteUnderCurrentKey), and stays pending while that write fails.
   */
  protected async _settleExistingObject(uuid: string, encrypted: Uint8Array | null, attemptAt: number): Promise<void> {
    if (this.uploadStopped()) return;
    const cached = await this.cached(uuid);
    if (this.uploadStopped()) return;
    const remote = await this._downloadWithRetry(uuid);
    if (this.uploadStopped()) return;
    if (!remote) {
      // The object answered 409 and will not download. Nothing is proven, so
      // nothing is cleared; the next sweep asks again.
      console.warn(`[${this.logName}] existing blob could not be read back:`, uuid);
      return;
    }
    const remoteBytes = await readBlobBytes(remote);
    if (this.uploadStopped()) return;
    // A probe has no ciphertext of its own to compare, only the plaintext.
    let matches = encrypted !== null && sameBytes(remoteBytes, encrypted);
    // Ours, and opened by a key of an earlier phrase instead of the current one.
    let underEarlierKey = matches && isRingKey('sync', this.encryptionKey);
    if (!matches && cached) {
      // The retry re-encrypted with a fresh nonce, so identical plaintext
      // produces different ciphertext. Compare what the bytes mean (for a
      // file, the packed header and bytes the upload sent), through a key
      // COPY like every other crypto call in this class: sign-out zeroes the
      // live key in place, and decrypting with zeros would call a blob that
      // is perfectly fine on the server a mismatch and refuse it for good.
      const passKey = this.keyCopy();
      if (!passKey) {
        console.warn(`[${this.logName}] sign-out in progress - blob settle deferred:`, uuid);
        return;
      }
      try {
        const opened = openWithRingAt('sync', passKey, (key) => decryptBlob(remoteBytes, key));
        matches = sameBytes(opened.value, this.plaintextOf(cached, uuid));
        // A store that still holds an earlier phrase's key reads its own
        // epoch as the current one, so its key is asked too.
        underEarlierKey = matches && (opened.epoch !== currentKeyEpoch() || isRingKey('sync', passKey));
      } catch {
        matches = false;
      } finally {
        passKey.fill(0);
      }
    }
    if (!matches) {
      // The download and the decrypt were awaits: an account switch inside
      // them would mark the next account's row.
      if (this.ownershipLost()) return;
      const dedup = await this.dedup.where('uuid').equals(uuid).first();
      if (dedup && !this.uploadStopped()) await this.dedup.update(dedup.hash, { pendingUpload: UPLOAD_REFUSED });
      console.error(`[${this.logName}] blob name holds different content, kept local cache:`, uuid);
      return;
    }
    if (underEarlierKey && (!cached || !await this._rewriteUnderCurrentKey(uuid, cached))) {
      // The probe of a row with no headroom asks once per instance. This one
      // found the object and could not finish, so it must ask again.
      this.probed.delete(uuid);
      return;
    }
    // The object is right. Whether its bytes were ever counted is unknown, so
    // ask the server to recount rather than posting the same delta a second
    // time. A recount that did not run leaves the row pending.
    // An account in its own storage has nothing of ours to recount.
    if (this.uploadStopped()) return;
    const own = await this.inOwnStorage();
    if (this.uploadStopped()) return;
    if (!own && !await recalculateQuota(this.supabase)) {
      console.warn(`[${this.logName}] recovered blob not cleared - no server recount:`, uuid);
      return;
    }
    // Two awaits have passed since the ownership check at the top of the
    // upload, and an account switch inside that window would write this
    // account's hash-to-uuid row into the next account's database.
    if (this.uploadStopped()) return;
    // A removal claimed meanwhile by the instance that uploaded the object
    // leaves the row pending, and the next pass uploads again.
    if (!await settleUnlessClaimed(this.dedup, uuid, attemptAt, { pendingUpload: 0, quotaBlocked: 0, encryptedSize: remoteBytes.length }, this.uploadStopped)) {
      console.warn(`[${this.logName}] recovered blob not cleared - its uploader is removing it:`, uuid);
    }
  }

  /**
   * The stored object is ours and sealed under a key of an earlier phrase:
   * an attempt stored it before the phrase changed and lost its answer. The
   * phrase change pass rewrites a file a ring key opens (reencryptPass.ts),
   * but it can have finished before the object was on any listing, and it
   * never looks again. So the settle writes the object under the current
   * key itself: the same name and the same size, the cached plaintext
   * sealed now with the key this method checked. Never the ciphertext the
   * attempt brought: nothing here proves which key sealed that.
   * Two rewrites of one object, this one and the pass's, leave the bytes of
   * whichever landed last, both under the current key.
   *
   * False when nothing was written (a sign-out in progress, a store that
   * holds an earlier phrase's key, a refused or failed write): the caller
   * leaves the row pending, and the next sweep comes back here.
   */
  private async _rewriteUnderCurrentKey(uuid: string, cached: Cached): Promise<boolean> {
    if (this.ownershipLost()) return false;
    const passKey = this.keyCopy();
    if (!passKey) {
      console.warn(`[${this.logName}] sign-out in progress - blob rewrite deferred:`, uuid);
      return false;
    }
    let sealed: Uint8Array;
    try {
      if (isRingKey('sync', passKey)) return false;
      sealed = encryptBlob(this.plaintextOf(cached, uuid), passKey);
    } finally {
      passKey.fill(0);
    }
    try {
      await this.backend.overwrite(uuid, sealed);
      return true;
    } catch (err) {
      if (!(err instanceof BlobError)) throw err;
      console.warn(`[${this.logName}] blob under an earlier key not rewritten, will retry:`, uuid, err.message);
      return false;
    }
  }

  /**
   * A put the store must not count as failed: the day's upload limit
   * (`upload_limit`, held by the adapter until the limit ends) or the
   * Worker's rate limit after its waits (`rate_limited`). The row stays
   * pending for a later pass, and the caller returns without a throw, so
   * nothing that waits for the upload takes it for lost. The line about the
   * hold is said on the Worker's own answer, not on a put the hold refused
   * without a request.
   */
  protected waitsForLater(error: BlobError): boolean {
    if (error.kind === 'upload_limit') {
      const until = uploadsHeldUntil(this.pubkey);
      if (error.status !== undefined && until !== null) this.onUploadsHeld?.(until);
      console.warn(`[${this.logName}] upload held for the day's upload limit`);
      return true;
    }
    if (error.kind === 'rate_limited') {
      console.warn(`[${this.logName}] upload rate limited, will retry`);
      return true;
    }
    return false;
  }

  /**
   * Settle an object an earlier attempt stored, without uploading again.
   * True when the object is there, or when Storage did not answer, so the
   * caller leaves the row unmarked and the next sweep asks again; false only
   * when Storage says the object is not there.
   */
  private async _settleIfStored(uuid: string): Promise<boolean> {
    if (this.uploading.has(uuid)) return true;
    this.uploading.add(uuid);
    try {
      const attemptAt = Date.now();
      const stored = await this.backend.exists(uuid);
      if (this.uploadStopped() || stored === null) return true;
      this.probed.add(uuid);
      if (!stored) return false;
      if (this.ownershipLost()) return true;
      await this._settleExistingObject(uuid, null, attemptAt);
      return true;
    } finally {
      this.uploading.delete(uuid);
    }
  }

  /**
   * Retry uploads that were cached locally but never made it to the server.
   * Called on store init, after a sync pass, and when own storage opens on
   * this device (NotesView.tsx). Re-encrypts from cached data (the nonce is
   * random per call; the server does not care about the ciphertext).
   */
  async processPendingUploads(opts: { queueIfRunning?: boolean } = {}): Promise<void> {
    // Blocked or held: pending rows survive and upload once the block lifts.
    // The day's upload limit holds them too, so no sweep asks before it ends.
    if (isDemoMode() || isServerWriteBlocked() || uploadsHeldForWifi() || uploadsHeldUntil(this.pubkey) !== null) return;
    if (this.ownershipLost()) return;
    // Single-flight: the post-sync retry hook can fire again before a
    // previous sweep has finished walking the pending rows. Let the
    // running sweep own the pass rather than starting a second one that
    // would just re-race the uploading guard below.
    // A caller whose news the running sweep may have missed (own storage that just opened on this device,
    // NotesView) asks for one more pass after it.
    if (this.sweepRunning) {
      if (opts.queueIfRunning) this.sweepAgain = true;
      return;
    }
    this.sweepRunning = true;
    try {
      const pending = await this.dedup
        .filter((r) => r.pendingUpload === 1)
        .toArray();

      // Quota preflight: a blob bigger than the free headroom can only be
      // re-uploaded, fail the accounting RPC and be deleted server-side -
      // a 45 MB blob was re-uploaded every boot and every retry tick that
      // way (backlog #143). One quota read gates the whole pass; rows that
      // cannot fit are marked quotaBlocked and cost zero wire traffic.
      // isPro=true only shapes the fallback ceiling when every quota RPC
      // fails - it must never underestimate a Pro cap into false blocks.
      // An account in its own storage is never held for our room.
      if (this.uploadStopped()) return;
      let freeBytes: number | null = null;
      if (pending.length > 0 && !(await this.inOwnStorage())) {
        try {
          if (this.uploadStopped()) return;
          const q = await fetchQuotaUsage(this.supabase, true);
          freeBytes = Math.max(0, q.maxTotalBytes - q.totalBytes - q.imageBytes);
        } catch {
          freeBytes = null; // unknown - behave like before the preflight
        }
      }

      for (const record of pending) {
        // The day's upload limit met mid-sweep holds every row left.
        if (this.uploadStopped() || uploadsHeldUntil(this.pubkey) !== null) break;
        try {
          // Already being uploaded by another in-flight call (e.g. the
          // initial upload) - skip the pointless re-encrypt.
          if (this.uploading.has(record.uuid)) continue;

          const cached = await this.cached(record.uuid);
          if (this.uploadStopped()) return;
          if (!cached) {
            if (await this.retryRestored?.(record.uuid)) continue;
            if (this.uploadStopped()) return;
            // Cache lost - remove orphan dedup record.
            await this.dedup.delete(record.hash);
            continue;
          }

          if (freeBytes !== null) {
            if (cached.data.length > freeBytes) {
              // Headroom is a question for a new upload. An earlier attempt
              // can have stored this object and lost only its answer, so
              // each row asks Storage once per store instance and settles
              // what is there. Once per instance rather than once ever, so
              // a wrong "not there" heals on the next start.
              if (!this.probed.has(record.uuid) && await this._settleIfStored(record.uuid)) continue;
              if (this.uploadStopped()) return;
              if (record.quotaBlocked !== 1) {
                await markIfPending(this.dedup, record.uuid, { quotaBlocked: 1 }, this.uploadStopped);
              }
              continue;
            }
            if (record.quotaBlocked === 1) {
              await this.dedup.update(record.hash, { quotaBlocked: 0 });
            }
            // Reserve the headroom for this attempt so one pass cannot
            // overshoot the cap with several large blobs.
            freeBytes -= cached.data.length;
          }

          if (this.uploadStopped()) return;
          const encrypted = this.seal(this.plaintextOf(cached, record.uuid));
          await this.retryUpload(record.uuid, cached, encrypted);
        } catch (err) {
          console.warn(`[${this.logName}] pending retry failed:`, record.uuid, err);
        }
      }
    } finally {
      this.sweepRunning = false;
      if (this.sweepAgain) {
        this.sweepAgain = false;
        void this.processPendingUploads().catch(() => { /* retried at the next pass */ });
      }
    }
  }

  /**
   * Download a blob from the store, which refreshes the session once when
   * the store answers an expired one (blobStore.ts). Returns null only when
   * the object genuinely doesn't exist.
   */
  protected async _downloadWithRetry(uuid: string): Promise<Blob | null> {
    try {
      return await this.backend.get(uuid);
    } catch (err) {
      if (err instanceof BlobError) throw new Error(`${this.noun} download failed: ${err.message}`);
      throw err;
    }
  }
}
