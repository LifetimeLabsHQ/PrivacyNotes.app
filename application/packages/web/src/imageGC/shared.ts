import { referenceBody } from '../tasks/standaloneFormat';
import type { SupabaseClient } from '@notes/shared';
import { blobBackend, type BlobBackend, type BlobEntry } from '../blobStore';
import { attachmentCacheUuid, cachedMediaCount, db, deleteCachedAttachments } from '../db';
import { isDemoMode } from '../demo';
import { recalculateQuota } from '../devices';
import { readFlushStashBodies } from '../flushStash';
import type { ImageStore } from '../imageStore';
import { unopenedRowIds } from '../unopenedRows';
import { waitingCount } from '../waitingVersions';
import { extractImageIds } from '../imageProcessing';
import { isUnsyncedLocalVault } from '../localOnly';
import { extractAttachmentIds } from '../mediaRefs';
import { noteVersionActivity } from '../noteVersions';

/** Grace period a deferred blob sits in the queue before it becomes
 * eligible for actual Storage removal. 24h: it only has to cover the
 * cross-device restore race, and one day of clean pulls is enough for any
 * device that is actually alive. The server counts a queued file until
 * this removal (migration 0136), so the freed bytes show after it. */
export const BLOB_GC_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * How long a file removed from a note stays restorable via Note History
 * before blob cleanup may reclaim it (7 days). Text snapshots stay up to the
 * per-note cap; only removed image/attachment blobs expire, so deleting a
 * photo from a Pro note frees storage instead of pinning the blob forever.
 */
export const HISTORY_BLOB_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Read the server's current clock via a fresh quota recount + `updated_at`
 * stamp, never trusting the device's own clock (which can be days fast and
 * make fresh snapshots look expired). Returns null when unavailable.
 */
export async function readServerNow(supabase: SupabaseClient): Promise<number | null> {
  if (!await recalculateQuota(supabase)) return null;
  const stamped = await supabase.from('pubkey_quotas').select('updated_at').maybeSingle();
  const serverNow = Date.parse((stamped.data as { updated_at?: string } | null)?.updated_at ?? '');
  if (stamped.error || !Number.isFinite(serverNow)) return null;
  return serverNow;
}

/**
 * Blobs named by a state on its way to history (a version save in flight or
 * waiting for retry, useNoteEditing.ts). Its version is unreadable yet, so
 * no path removes them (body-change GC, sweep, reconcile). Counted per
 * state: a blob two states name stays held until both are done.
 */
const heldForVersions = new Map<string, number>();

/**
 * Moves whenever a state starts on its way to history and whenever a version
 * is saved. A pass that awaited reads re-reads it right before deleting: if
 * it moved, the pass may have missed a version naming a blob it is about to
 * delete, so it deletes nothing and a later pass decides again.
 */
let versionActivity = 0;

/** Combined monotonic activity fence across in-memory holds and noteVersions writes/drains. */
export const currentVersionActivity = () => versionActivity + noteVersionActivity();

/** A version was saved on this device (useNoteEditing.ts, the restore). */
export function markVersionActivity(): void {
  versionActivity += 1;
}

/** Hold the blobs `body` names until the returned release runs (once). */
export function holdBlobsForVersion(body: string): () => void {
  return holdBlobIds([...extractImageIds(body), ...extractAttachmentIds(body)]);
}

// Backup preview can depend on the only local copy before a note names it.
export function holdBlobIds(ids: readonly string[]): () => void {
  versionActivity += 1;
  for (const id of ids) heldForVersions.set(id, (heldForVersions.get(id) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const id of ids) {
      const left = (heldForVersions.get(id) ?? 1) - 1;
      if (left > 0) heldForVersions.set(id, left);
      else heldForVersions.delete(id);
    }
  };
}

export const heldForVersion = (uuid: string) => heldForVersions.has(uuid);

/**
 * Which blob UUIDs are still referenced by ANY local note row - no `deleted`
 * filter, no excluded note. A row with deleted=1 may be an unconfirmed
 * tombstone (the server may have rejected the delete) and counts as live for
 * sweepBlobGC. Returns the subset of `uuids` still referenced.
 */
export async function findRefsAnywhere(uuids: string[]): Promise<Set<string>> {
  if (uuids.length === 0) return new Set();

  const referenced = new Set<string>();
  const remaining = new Set(uuids);

  for (const body of readFlushStashBodies()) {
    for (const uuid of remaining) {
      if (body.includes(uuid)) {
        referenced.add(uuid);
        remaining.delete(uuid);
      }
    }
  }
  await db.notes.each((note) => {
    if (remaining.size === 0) return;
    const body = referenceBody(note);
    for (const uuid of remaining) {
      if (body.includes(uuid)) {
        referenced.add(uuid);
        remaining.delete(uuid);
      }
    }
  });

  return referenced;
}

export async function incompleteMirror(): Promise<boolean> {
  return (await waitingCount()) > 0 || (await unopenedRowIds()).length > 0;
}

// Keep the local retry until the server acknowledges the veto. The pending
// table covers both attachments and images, even on a device with one store.
export async function cancelRestoredFiles(imageStore: ImageStore, ids: string[]): Promise<void> {
  if (!ids.length || imageStore.ownershipLost?.()) return;
  const taken = await imageStore.cancelPendingGC(ids).catch(() => null);
  if (taken === null || imageStore.ownershipLost?.()) return;
  await uploadAgainWhatThePurgeTook(ids.filter((id) => !taken.has(id)), imageStore);
  if (imageStore.ownershipLost?.()) return;
  await db.blobGC.bulkDelete(ids);
  if (!imageStore.ownershipLost?.()) await imageStore.recountQuota();
}

/**
 * Delete this device's cached bytes and dedup rows for blobs gone for good: a
 * dedup row must not outlive its object, as uploadImage and uploadAttachment
 * skip the upload for identical bytes and would point every other device at
 * nothing. Uuids are unique across both kinds: both table sets are cleared.
 */
export async function dropLocalCopies(uuids: string[]): Promise<void> {
  if (uuids.length === 0) return;
  await db.imageCache.bulkDelete(uuids);
  await db.imageDedup.where('uuid').anyOf(uuids).delete();
  await deleteCachedAttachments(uuids);
  await db.attachmentDedup.where('uuid').anyOf(uuids).delete();
  // The text search read out of them goes with them.
  await db.attachmentTextCache.bulkDelete(uuids);
}

/**
 * A cancel that found no row lost to the purge (it deletes rows before
 * objects) or to another device. Notes still use the blob, so a held copy
 * goes up again by the retry sweep; an object still there answers 409 and
 * settles through the recount, no second charge. A restore calls it too.
 */
export async function uploadAgainWhatThePurgeTook(uuids: string[], store?: Pick<ImageStore, 'ownershipLost'>): Promise<void> {
  for (const uuid of uuids) {
    if (store?.ownershipLost?.()) return;
    await db.transaction('rw', [db.imageCache, db.imageDedup, db.attachmentCache, db.attachmentDedup], async () => {
      // The cache read waits for earlier writers. Recheck ownership once
      // this transaction has the stores, before queuing an upload.
      const image = await db.imageCache.get(uuid);
      if (store?.ownershipLost?.()) return;
      const file = !image && await cachedMediaCount(uuid, false);
      const table = image ? db.imageDedup : file ? db.attachmentDedup : null;
      if (!table || store?.ownershipLost?.()) return;
      const marked = await table.where('uuid').equals(uuid).modify({ pendingUpload: 1, quotaBlocked: 0 });
      // A copy this device downloaded has no upload row (only the uploader and
      // the importers write one), and the retry sweep reads rows. Its key is
      // not a content hash, so it can never stand in for another row.
      if (marked === 0 && !store?.ownershipLost?.()) await table.put({ hash: `restore:${uuid}`, uuid, encryptedSize: 0, pendingUpload: 1 });
    });
  }
}

/**
 * The other half of the reconcile: a cached blob that a live note names and
 * the complete listing lacks goes up again. Another device's cleanup can take
 * an object whose note had not arrived or whose hash this device remembered;
 * only the holder of the bytes can put it back. Refused or waiting rows stay.
 */
export async function uploadAgainWhatIsMissing(inBucket: ReadonlySet<string>, current = () => true): Promise<void> {
  const cached = [
    ...(await db.imageCache.toCollection().primaryKeys()),
    ...(await db.attachmentCache.toCollection().primaryKeys()).map(attachmentCacheUuid),
  ].filter((uuid) => !inBucket.has(uuid));
  if (cached.length === 0) return;
  const remaining = new Set(cached);
  const named: string[] = [];
  await db.notes.where('deleted').equals(0).each((note) => {
    if (!remaining.size) return;
    const body = referenceBody(note);
    for (const uuid of remaining) {
      if (body.includes(uuid)) {
        named.push(uuid);
        remaining.delete(uuid);
      }
    }
  });
  const missing: string[] = [];
  for (const uuid of named) {
    const rows = [
      ...(await db.imageDedup.where('uuid').equals(uuid).toArray()),
      ...(await db.attachmentDedup.where('uuid').equals(uuid).toArray()),
    ];
    if (rows.every((r) => !r.pendingUpload)) missing.push(uuid);
  }
  if (missing.length === 0) return;
  console.warn('[imageGC] uploading again', missing.length, 'blob(s) the bucket lacks');
  await uploadAgainWhatThePurgeTook(missing, { ownershipLost: () => !current() });
}

/** Every object the store holds for the account, or null when the listing
 *  failed part way. */
export async function listBucket(backend: BlobBackend): Promise<BlobEntry[] | null> {
  const objects: BlobEntry[] = [];
  for (let after: string | null = null; ; ) {
    const page = await backend.list(after, LIST_PAGE);
    if (!page) return null;
    objects.push(...page);
    if (page.length < LIST_PAGE) return objects;
    after = page[page.length - 1]!.uuid;
  }
}

/**
 * Right after a restore of our own backup, one bucket listing outside the
 * reconcile's gates (its first gate waits while notes are unsent, as after any
 * restore). A restore skips cached blobs the server may lack, and a sign-out
 * before the next daily reconcile loses them. A failed listing waits for it.
 */
export async function uploadAgainAfterRestore(supabase: SupabaseClient, pubkey: string, current = () => true): Promise<void> {
  if (isDemoMode() || isUnsyncedLocalVault() || navigator.onLine === false) return;
  const objects = await listBucket(blobBackend(supabase, pubkey));
  if (objects && current()) await uploadAgainWhatIsMissing(new Set(objects.map((o) => o.uuid)), current);
}

/** One page of a store listing. */
export const LIST_PAGE = 1000;

/**
 * T5: a person's bucket keeps its own time, and
 * one running behind makes a fresh unnamed upload look old. So in their own
 * storage the sweep also needs this device's record of when it first listed
 * each name, in our server's time. A lost record only waits longer.
 */
export const bucketSeenKey = (pubkey: string) => `bucketFirstSeen:${pubkey}`;
export async function firstSeen(key: string, names: readonly string[], serverNow: number, moved: () => boolean): Promise<Map<string, number>> {
  let earlier: Record<string, unknown> = {};
  try {
    const entry = await db.kv.get(key);
    const parsed: unknown = typeof entry?.value === 'string' ? JSON.parse(entry.value) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) earlier = parsed as Record<string, unknown>;
  } catch {
    // Unreadable: every name counts from now.
  }
  const seen = new Map<string, number>();
  for (const name of names) {
    const at = earlier[name];
    seen.set(name, typeof at === 'number' && Number.isFinite(at) && at <= serverNow ? at : serverNow);
  }
  // A write that fails throws, and the pass deletes nothing.
  if (!moved()) await db.kv.put({ key, value: JSON.stringify(Object.fromEntries(seen)) });
  return seen;
}

/**
 * The store a pass of the reconcile lists, fixed at its start (storeNow in
 * ownStorageUse.ts): whether it is the person's, its backend, and whether the
 * account's choice is still that store, asked right before a removal.
 */
export type PassStore = NonNullable<Awaited<ReturnType<typeof import('../ownStorageUse').storeNow>>>;

/** How long the copies a move left behind stay, so a device that had not caught up still finds them (4.5). */
export const RETIRE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
