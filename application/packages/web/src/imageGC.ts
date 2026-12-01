/**
 * Blob garbage collection - deletes orphaned encrypted image and
 * attachment blobs when they are removed from notes or notes are
 * hard-deleted.
 *
 * Two triggers:
 * 1. On note body save: diff blob UUIDs before vs after. Any UUID
 *    that disappeared gets enqueued for deletion, UNLESS a history
 *    snapshot still references it.
 * 2. On note hard-delete: enqueue all blobs referenced in the note's
 *    body. The server drops the note's history in the statement that
 *    accepts the tombstone (migration 0098), so a blob only that history
 *    held is left with no reference and the orphan reconcile, which reads
 *    every surviving snapshot, reclaims it.
 *
 * Deletion is two-phase (#125). A local mirror can be stale - a device
 * that has never pulled a note, or still carries an unconfirmed
 * tombstone for one, can wrongly conclude a blob referenced elsewhere
 * is orphaned. Since Storage removal is immediate and permanent (no
 * grace period like note tombstones get), that stale read would mean
 * a real, unrecoverable data loss. So:
 *
 * - Phase 1 (here, at GC time): local cache + dedup rows are removed
 *   (the server counts the file until phase 2 removes it, migration
 *   0136), but the Supabase Storage
 *   object is left alone. The uuid is enqueued in db.blobGC instead -
 *   see ImageStore.deferDelete / AttachmentStore.deferDelete. A blob
 *   whose upload is still pending keeps its local rows: they are its
 *   only copy, and a cut and paste or an undo brings its reference back
 *   a moment later.
 * - Phase 2 (sweepBlobGC, below): runs only right after a sync pass
 *   whose pull completed cleanly, so the local mirror is as complete
 *   as it can be. Queue entries past the grace period get a fresh
 *   reference re-check against every local note row, including
 *   trashed and not-yet-confirmed tombstoned ones (an unconfirmed
 *   tombstone means the server may still be serving that note
 *   elsewhere), and against every History version of the account.
 *   Still-referenced entries are cancelled (they never stopped
 *   counting); the rest have their Storage object actually removed,
 *   along with any local rows phase 1 kept.
 *
 * The actual object deletion depends on db.blobGC, which is device-local
 * and unreplicated, so a blob can still end up in Storage with nothing
 * local tracking it: the queue is wiped on sign-out and on any local-data
 * clear, and a few paths never enqueue at all (a note dropped by sync for
 * an invalid uuid, a blob whose last reference was a pruned version
 * snapshot). Batch deletes are
 * not on that list: gcOnNotesDelete excludes the whole batch from the
 * reference check, so a shared blob cannot hide behind a batch-mate. The
 * server-side pending_blob_gc set (migration 0068, re-asserted by every
 * sweep pass) is what the nightly purge-pending-blobs edge function reads
 * to delete pending objects no surviving device ever swept; since
 * migration 0136 the quota counts every stored file, queued or not. reconcileOrphanBlobs (below) is the backstop that
 * reclaims blobs nothing enqueued at all.
 *
 * The caller (NotesView / notesRepo integration) is responsible for
 * invoking these at the right time. This module just provides the
 * diffing + deletion logic.
 */

import { extractImageIds } from './imageProcessing';
import { extractAttachmentIds } from './mediaRefs';
import type { ImageStore } from './imageStore';
import type { AttachmentStore } from './attachmentStore';
import { hasQueuedVersions, hasQueuedVersionsForNote, listNoteVersions, noteVersionActivity } from './noteVersions';
import { checkNoteBind, decryptNote, base64ToBytes, type SupabaseClient } from '@notes/shared';
import { db } from './db';
import { epochOf, openWithRing } from './keyRing';
import { isDemoMode } from './demo';
import { isLocalTruthOnly, isUnsyncedLocalVault } from './localOnly';
import { readFlushStashBodies } from './flushStash';
import { isServerWriteBlocked } from './syncPause';
import { fetchQuotaUsage, recalculateQuota } from './devices';
import { blobBackend, ourBlobBackend, type BlobBackend, type BlobEntry } from './blobStore';
import type { StorageRecord } from './ownStorageRecord';
// Step 3's list of versions that wait on the person's storage: every use behind the literal.
import { waitingCount } from './waitingVersions';
// Step 3's device cache of history blob UUIDs: every use behind the literal.
import { extractBodyBlobRefs, pruneHistoryBlobRefs, readHistoryBlobRefs, recordHistoryBlobRefs } from './historyBlobRefs';
import type { ObjectStore } from './ownStorageObjects';
import { clearCleanupState, dropNotesCopyWeek } from './ownStorageCleanupState';
import { collectLiveStorageRefs, drainPendingStorageGC, hasAnyStoredRows, retireLeftNotesCopies, retireOurNotesCopies, sweepStorageFolders, type CleanupContext } from './ownStorageCleanup';

// Guards against overlapping sweeps: sweepBlobGC is fired unawaited after
// every successful sync pass, so a slow sweep could still be running when
// the next one starts. Two overlapping sweeps can both read the same
// entry before either settles it, and both act on it.
let sweepInFlight = false;

/** Grace period a deferred blob sits in the queue before it becomes
 * eligible for actual Storage removal. 24h: it only has to cover the
 * cross-device restore race, and one day of clean pulls is enough for any
 * device that is actually alive. The server counts a queued file until
 * this removal (migration 0136), so the freed bytes show after it.
 * Spec: docs/internal/design-decisions.md (deferred blob GC; file bytes, 2026-11-16). */
const BLOB_GC_GRACE_MS = 24 * 60 * 60 * 1000;

/** How old an unreferenced object must be before the orphan reconcile takes
 *  it, by the server's clock: the queue's 24 hours. The reconcile cannot see
 *  another device's unsent note, so a note pushed a day after its picture can
 *  still lose the object; a longer grace would only move that window, and
 *  the device that holds the bytes uploads them again after its own listing
 *  (uploadAgainWhatIsMissing). An orphan only costs quota until then.
 *  Spec: docs/internal/design-decisions.md (deferred blob GC; the orphan
 *  reconcile reads the server's clock). */
const RECONCILE_GRACE_MS = BLOB_GC_GRACE_MS;

/**
 * How long a file removed from a note stays restorable via Note History before
 * blob cleanup is allowed to reclaim it (7 days). Note text snapshots remain
 * untouched up to the per-note cap; only removed image/attachment blobs expire
 * after this window so deleting a photo from a Pro note actually frees storage
 * instead of pinning the blob forever.
 */
const HISTORY_BLOB_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * True when a version snapshot timestamp falls within the retention window (or
 * is missing/unparseable, failing closed so corrupt metadata never deletes a
 * blob). Uses server-assigned `created_at` when available.
 */
function versionWithinRetention(timestamp: string | undefined, nowMs: number, maxAgeMs: number): boolean {
  if (!timestamp) return true;
  const ts = Date.parse(timestamp);
  if (!Number.isFinite(ts)) return true;
  return nowMs - ts <= maxAgeMs;
}

/**
 * Read the server's current clock via a fresh quota recount + `updated_at`
 * stamp, never trusting the device's own clock (which can be days fast and
 * make fresh snapshots look expired). Returns null when unavailable.
 */
async function readServerNow(supabase: SupabaseClient): Promise<number | null> {
  if (!await recalculateQuota(supabase)) return null;
  const stamped = await supabase.from('pubkey_quotas').select('updated_at').maybeSingle();
  const serverNow = Date.parse((stamped.data as { updated_at?: string } | null)?.updated_at ?? '');
  if (stamped.error || !Number.isFinite(serverNow)) return null;
  return serverNow;
}

/**
 * Check which blob UUIDs are still referenced by any note other than
 * the excluded one. Returns the subset of `uuids` that ARE still
 * referenced elsewhere - these must NOT be deleted.
 */
async function findRefsInOtherNotes(
  uuids: string[],
  excludeNoteIds: Set<string>,
): Promise<Set<string>> {
  if (uuids.length === 0) return new Set();

  const referenced = new Set<string>();
  const remaining = new Set(uuids);

  await db.notes
    .where('deleted')
    .equals(0)
    .each((note) => {
      if (excludeNoteIds.has(note.id) || remaining.size === 0) return;
      for (const uuid of remaining) {
        if (note.body.includes(uuid)) {
          referenced.add(uuid);
          remaining.delete(uuid);
        }
      }
    });

  return referenced;
}

/** Context needed to check image refs in note history snapshots. */
export type VersionCtx = {
  supabase: SupabaseClient;
  encryptionKey: Uint8Array;
  noteId: string;
};

/**
 * Blobs named by a note state on its way to note history: a version save in
 * flight, or one waiting to be tried again (useNoteEditing.ts). The version
 * that will name them is not readable yet, so no path here removes one: the
 * body-change GC does not queue it, the sweep leaves it queued, and the
 * orphan reconcile leaves it in the bucket. Counted per state, so a blob two
 * states name stays held until both are done.
 */
const heldForVersions = new Map<string, number>();

/**
 * Moves whenever a state starts on its way to history and whenever a version
 * is saved. A pass that read the history or the holds and then awaited reads
 * it again right before it deletes: when it moved, what the pass read may be
 * missing a version that names a blob it is about to delete, so it deletes
 * nothing and a later pass decides again.
 */
let versionActivity = 0;

/** Combined monotonic activity fence across in-memory holds and noteVersions writes/drains. */
const currentVersionActivity = () => versionActivity + noteVersionActivity();

/** A version was saved on this device (useNoteEditing.ts, the restore). */
export function markVersionActivity(): void {
  versionActivity += 1;
}

/** Hold the blobs `body` names until the returned release runs (once). */
export function holdBlobsForVersion(body: string): () => void {
  versionActivity += 1;
  const ids = [...extractImageIds(body), ...extractAttachmentIds(body)];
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

const heldForVersion = (uuid: string) => heldForVersions.has(uuid);

/**
 * Compare the old and new body of a note. Delete any image/attachment
 * blobs that were in the old body but not in the new one - unless a
 * history snapshot still references them.
 *
 * Pass `versionCtx` for Pro users so version bodies are checked.
 * If version fetch fails, deletion is skipped entirely (conservative).
 */
export async function gcOnBodyChange(
  imageStore: ImageStore,
  oldBody: string,
  newBody: string,
  noteId: string,
  versionCtx?: VersionCtx,
  attachmentStore?: AttachmentStore | null,
): Promise<void> {
  // --- Images ---
  const oldImgIds = extractImageIds(oldBody);
  const newImgIds = extractImageIds(newBody);
  let imgCandidates: string[] = [];
  for (const id of oldImgIds) {
    if (!newImgIds.has(id)) imgCandidates.push(id);
  }

  // --- Attachments ---
  const oldAttIds = extractAttachmentIds(oldBody);
  const newAttIds = extractAttachmentIds(newBody);
  let attCandidates: string[] = [];
  for (const id of oldAttIds) {
    if (!newAttIds.has(id)) attCandidates.push(id);
  }

  // A state on its way to history keeps what it names, now and after the
  // reads below (see versionActivity).
  const activity = currentVersionActivity();
  const notHeld = (id: string) => !heldForVersion(id);
  imgCandidates = imgCandidates.filter(notHeld);
  attCandidates = attCandidates.filter(notHeld);
  if (imgCandidates.length === 0 && attCandidates.length === 0) return;

  // Don't delete blobs still referenced by other notes (e.g. copy-pasted).
  const refsElsewhere = await findRefsInOtherNotes(
    [...imgCandidates, ...attCandidates],
    new Set([noteId]),
  );
  if (refsElsewhere.size > 0) {
    imgCandidates = imgCandidates.filter((id) => !refsElsewhere.has(id));
    attCandidates = attCandidates.filter((id) => !refsElsewhere.has(id));
    if (imgCandidates.length === 0 && attCandidates.length === 0) return;
  }

  // Check history snapshots for blob references before deleting.
  if (versionCtx) {
    let versionImgIds: Set<string>;
    let versionAttIds: Set<string>;
    try {
      const versions = await listNoteVersions(
        versionCtx.supabase,
        versionCtx.encryptionKey,
        versionCtx.noteId,
      );
      versionImgIds = new Set<string>();
      versionAttIds = new Set<string>();
      // Protect every snapshot returned here regardless of device clock skew;
      // snapshots older than 7 days expire in reconcileOrphanBlobs using the
      // server's own clock.
      for (const v of versions) {
        for (const id of extractImageIds(v.body)) versionImgIds.add(id);
        for (const id of extractAttachmentIds(v.body)) versionAttIds.add(id);
      }
    } catch {
      // listNoteVersions throws on any failed read, offline included.
      // The sweep never looks at history, so this is the only check that
      // keeps a snapshot's blobs alive.
      return;
    }
    if (await hasQueuedVersionsForNote(noteId)) return;
    if (currentVersionActivity() !== activity) return;
    const orphanedImgs = imgCandidates.filter((id) => !versionImgIds.has(id) && notHeld(id));
    if (orphanedImgs.length > 0) await imageStore.deferDelete(orphanedImgs);
    if (attCandidates.length > 0 && attachmentStore) {
      if (await hasQueuedVersionsForNote(noteId)) return;
      if (currentVersionActivity() !== activity) return;
      const orphanedAtts = attCandidates.filter((id) => !versionAttIds.has(id) && notHeld(id));
      if (orphanedAtts.length > 0) {
        await attachmentStore.deferDelete(orphanedAtts);
      }
    }
    return;
  }

  if (await hasQueuedVersionsForNote(noteId)) return;
  if (currentVersionActivity() !== activity) return;
  imgCandidates = imgCandidates.filter(notHeld);
  if (imgCandidates.length > 0) await imageStore.deferDelete(imgCandidates);
  if (attCandidates.length > 0 && attachmentStore) {
    if (await hasQueuedVersionsForNote(noteId)) return;
    if (currentVersionActivity() !== activity) return;
    attCandidates = attCandidates.filter(notHeld);
    if (attCandidates.length > 0) {
      await attachmentStore.deferDelete(attCandidates);
    }
  }
}

/**
 * Delete all image and attachment blobs referenced by a BATCH of notes
 * being permanently deleted together (empty trash, multi-select delete,
 * trash auto-delete). The whole batch is excluded from the
 * still-referenced check: running the single-note variant per note misses
 * every blob two batch members share, because each note's check sees the
 * other batch member still holding it and neither ever enqueues - a queue
 * gap the orphan reconcile would only mop up days later.
 */
export async function gcOnNotesDelete(
  imageStore: ImageStore,
  notes: Array<{ id: string; body: string }>,
  attachmentStore?: AttachmentStore | null,
): Promise<void> {
  const imgSet = new Set<string>();
  const attSet = new Set<string>();
  for (const n of notes) {
    for (const id of extractImageIds(n.body)) imgSet.add(id);
    for (const id of extractAttachmentIds(n.body)) attSet.add(id);
  }
  if (imgSet.size === 0 && attSet.size === 0) return;

  // Don't delete blobs still referenced by notes outside the batch.
  const refsElsewhere = await findRefsInOtherNotes(
    [...imgSet, ...attSet],
    new Set(notes.map((n) => n.id)),
  );
  const imgIds = [...imgSet].filter((id) => !refsElsewhere.has(id));
  const attIds = [...attSet].filter((id) => !refsElsewhere.has(id));

  if (imgIds.length > 0) {
    await imageStore.deferDelete(imgIds);
  }
  if (attIds.length > 0 && attachmentStore) {
    await attachmentStore.deferDelete(attIds);
  }
}

/**
 * Delete all image and attachment blobs referenced in a note's body.
 * Call this when a SINGLE note is permanently deleted; batch paths must
 * use gcOnNotesDelete so shared blobs cannot hide behind batch-mates.
 */
export async function gcOnNoteDelete(
  imageStore: ImageStore,
  body: string,
  noteId: string,
  attachmentStore?: AttachmentStore | null,
): Promise<void> {
  await gcOnNotesDelete(imageStore, [{ id: noteId, body }], attachmentStore);
}

/**
 * Check which blob UUIDs are still referenced by ANY local note row -
 * no `deleted` filter, no excluded note. Used by sweepBlobGC, where a
 * row still sitting locally with deleted=1 is an unconfirmed tombstone
 * (the server may have rejected the delete) and must count as a live
 * reference. Returns the subset of `uuids` that ARE still referenced.
 */
async function findRefsAnywhere(uuids: string[]): Promise<Set<string>> {
  if (uuids.length === 0) return new Set();

  const referenced = new Set<string>();
  const remaining = new Set(uuids);

  await db.notes.each((note) => {
    if (remaining.size === 0) return;
    for (const uuid of remaining) {
      if (note.body.includes(uuid)) {
        referenced.add(uuid);
        remaining.delete(uuid);
      }
    }
  });

  return referenced;
}

/**
 * Delete this device's cached bytes and dedup rows for blobs that are gone
 * for good. A dedup row must not outlive its object: uploadImage and
 * uploadAttachment answer identical bytes with the recorded uuid and skip
 * the upload, so the next insert of the same file would point every other
 * device at nothing. Blob uuids are unique across both kinds, so each one
 * is cleared from both sets of tables.
 */
async function dropLocalCopies(uuids: string[]): Promise<void> {
  if (uuids.length === 0) return;
  await db.imageCache.bulkDelete(uuids);
  await db.imageDedup.where('uuid').anyOf(uuids).delete();
  await db.attachmentCache.bulkDelete(uuids);
  await db.attachmentDedup.where('uuid').anyOf(uuids).delete();
}

/**
 * A cancel that found no row lost to the purge, which deletes its rows before
 * it removes their objects; or another device cancelled first. Either way the
 * notes still use the blob, so a copy this device holds goes up again: the
 * retry sweep uploads it, and an object that is still there answers 409 and
 * settles through the recount without a second charge. A restore calls it too,
 * for a blob whose bytes already have an upload row under another id
 * (`restoreBlobs` in import/privacynotes.ts).
 */
export async function uploadAgainWhatThePurgeTook(uuids: string[]): Promise<void> {
  for (const uuid of uuids) {
    const table = (await db.imageCache.get(uuid)) ? db.imageDedup : (await db.attachmentCache.get(uuid)) ? db.attachmentDedup : null;
    if (!table) continue;
    const marked = await table.where('uuid').equals(uuid).modify({ pendingUpload: 1, quotaBlocked: 0 });
    // A copy this device downloaded has no upload row (only the uploader and
    // the importers write one), and the retry sweep reads rows. Its key is
    // not a content hash, so it can never stand in for another row.
    if (marked === 0) await table.put({ hash: `restore:${uuid}`, uuid, encryptedSize: 0, pendingUpload: 1 });
  }
}

/**
 * The other half of the reconcile: a blob this device holds in its cache, that
 * a live local note names and the complete bucket listing lacks, goes up
 * again. Another device's reconcile deletes a picture whose note had not
 * reached the server yet, and a re-added file whose hash this device
 * remembered skipped its upload after another device's cleanup took the
 * object; either way the device that holds the bytes is the one that can put
 * them back (external report, 2026-10-24, bug reports 4 and 14). A row the
 * server refused for good, or one already waiting to upload, is left alone.
 */
async function uploadAgainWhatIsMissing(inBucket: ReadonlySet<string>): Promise<void> {
  const cached = [
    ...(await db.imageCache.toCollection().primaryKeys()),
    ...(await db.attachmentCache.toCollection().primaryKeys()),
  ].filter((uuid) => !inBucket.has(uuid));
  if (cached.length === 0) return;
  const remaining = new Set(cached);
  const named: string[] = [];
  await db.notes.where('deleted').equals(0).each((note) => {
    for (const uuid of remaining) {
      if (note.body.includes(uuid)) {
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
  await uploadAgainWhatThePurgeTook(missing);
}

/** Every object the store holds for the account, or null when the listing
 *  failed part way. */
async function listBucket(backend: BlobBackend): Promise<BlobEntry[] | null> {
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
 * Right after a restore of our own backup, one bucket listing, outside the
 * reconcile's gates (its first gate waits while notes are unsent, which a
 * restore always leaves). A restore skips a blob this device already caches,
 * and the server can lack it: another device deleted the note and later
 * removed the file, or an earlier restore stopped between its two writes.
 * Nothing else reads such a blob as waiting until the next daily reconcile,
 * and a sign-out before then loses it (beta #197 item 1). A failed listing
 * leaves it to that reconcile.
 */
export async function uploadAgainAfterRestore(supabase: SupabaseClient, pubkey: string): Promise<void> {
  if (isDemoMode() || isUnsyncedLocalVault() || navigator.onLine === false) return;
  const objects = await listBucket(blobBackend(supabase, pubkey));
  if (objects) await uploadAgainWhatIsMissing(new Set(objects.map((o) => o.uuid)));
}

/**
 * Local-only phase-2 blob GC (GitHub #862). Runs when the vault was born
 * locally and has never synced (`isLocalTruthOnly()`, which covers both
 * `localOnly` and Pro-with-Sync-off `neverSynced` vaults). Shares
 * `sweepInFlight` with `sweepBlobGC`, checks references only against live
 * non-deleted notes plus any un-replayed flush stash bodies, re-checks
 * `isLocalTruthOnly()` after every await so graduation mid-sweep aborts
 * safely, and drops unreferenced local cache + dedup + queue rows once they
 * clear the 24h grace period.
 */
export async function sweepLocalOnlyBlobGC(
  now: number = Date.now(),
  graceMs: number = BLOB_GC_GRACE_MS,
): Promise<number> {
  if (isDemoMode() || !isLocalTruthOnly()) return 0;
  if (sweepInFlight) return 0;
  sweepInFlight = true;
  try {
    const queued = await db.blobGC.toArray();
    if (!isLocalTruthOnly() || queued.length === 0) return 0;

    const cutoff = new Date(now - graceMs).toISOString();
    const entries = queued.filter((e) => e.enqueuedAt <= cutoff);
    if (entries.length === 0) return 0;

    const uuids = entries.map((e) => e.uuid);
    const referenced = new Set<string>();
    const remaining = new Set(uuids);

    // Protect any blob referenced in an un-replayed flush stash.
    for (const body of readFlushStashBodies()) {
      for (const uuid of remaining) {
        if (body.includes(uuid)) {
          referenced.add(uuid);
          remaining.delete(uuid);
        }
      }
    }

    if (remaining.size > 0) {
      await db.notes
        .where('deleted')
        .equals(0)
        .each((note) => {
          if (remaining.size === 0) return;
          for (const uuid of remaining) {
            if (note.body.includes(uuid)) {
              referenced.add(uuid);
              remaining.delete(uuid);
            }
          }
        });
    }
    if (!isLocalTruthOnly()) return 0;

    const cancelled = entries.filter((e) => referenced.has(e.uuid)).map((e) => e.uuid);
    const toRemove = entries.filter((e) => !referenced.has(e.uuid)).map((e) => e.uuid);

    if (cancelled.length > 0) {
      await db.blobGC.bulkDelete(cancelled);
    }
    if (!isLocalTruthOnly()) return 0;
    if (toRemove.length > 0) {
      await dropLocalCopies(toRemove);
      await db.blobGC.bulkDelete(toRemove);
    }
    return toRemove.length;
  } finally {
    sweepInFlight = false;
  }
}

/**
 * Phase 2 of deferred blob GC: actually remove Storage objects for
 * queue entries that have cleared the grace period, after re-checking
 * references against the full local mirror and the account's History
 * versions (`history`: the session and key that read them). Must only be called right
 * after a sync pass whose pull completed cleanly - that's what makes
 * the reference re-check trustworthy (see module doc comment).
 */
export async function sweepBlobGC(
  imageStore: ImageStore,
  attachmentStore: AttachmentStore | null,
  history: { supabase: SupabaseClient; pubkey: string; encryptionKey: Uint8Array },
): Promise<number> {
  // Below the release floor server writes pause (see sync.ts) - and GC
  // deletes are the most dangerous write of all here, because an old client
  // is deleting blobs based on reference rules that may have changed.
  if (isDemoMode() || isUnsyncedLocalVault() || isServerWriteBlocked() || navigator.onLine === false) return 0;
  // Step 3: a version that waits on the person's storage may name a file
  // this queue holds, and this device's notes cannot show it yet.
  if ((await waitingCount()) > 0) return 0;
  if (await hasQueuedVersions()) return 0;
  if (sweepInFlight) return 0;
  sweepInFlight = true;

  try {
    // Re-assert the server-side pending rows for the WHOLE queue before
    // anything else, grace or no grace: the delete-time enqueue is
    // best-effort, and a lost one otherwise leaves peers re-inflating the
    // quota row until the orphan reconcile mops it up days later.
    const queued = await db.blobGC.toArray();
    if (queued.length === 0) return 0;
    await imageStore.ensurePendingGC(queued.map((e) => e.uuid));

    const cutoff = new Date(Date.now() - BLOB_GC_GRACE_MS).toISOString();
    const entries = queued.filter((e) => e.enqueuedAt <= cutoff);
    if (entries.length === 0) return 0;

    const uuids = entries.map((e) => e.uuid);
    const activity = currentVersionActivity();
    const referenced = await findRefsAnywhere(uuids);
    // A version in another note's History can show a blob no live note
    // names: a delete queues it without asking (gcOnNotesDelete), and the
    // body-change GC keeps such a blob for exactly this reason. The same
    // read as the orphan reconcile's gate 4; an account without History
    // answers one count. A History that cannot be read removes nothing.
    let historyKnown = true;
    if (uuids.some((id) => !referenced.has(id))) {
      // Anchor the 7-day History retention window to the server's clock, never
      // Date.now(); if server time cannot be read, fail closed and protect all
      // snapshots.
      const serverNow = await readServerNow(history.supabase);
      const versionRefs = await collectVersionBlobRefs(
        history.supabase,
        history.pubkey,
        history.encryptionKey,
        serverNow !== null ? { maxAgeMs: HISTORY_BLOB_RETENTION_MS, nowMs: serverNow } : undefined,
      );
      if (versionRefs) {
        for (const id of uuids) if (versionRefs.has(id)) referenced.add(id);
      } else {
        historyKnown = false;
      }
    }

    // Still-referenced entries: the deletion is cancelled below, once the
    // server has dropped their pending rows.
    const cancelled = entries.filter((e) => referenced.has(e.uuid));

    // Not referenced: actually remove the Storage objects, grouped by kind.
    // One a version on its way names stays queued for a later pass, and so
    // does everything when a version was saved while the History was read.
    const mayRemove = historyKnown && currentVersionActivity() === activity && !(await hasQueuedVersions());
    const toRemove = mayRemove
      ? entries.filter((e) => !referenced.has(e.uuid) && !heldForVersion(e.uuid))
      : [];
    const imgUuids = toRemove.filter((e) => e.kind === 'image').map((e) => e.uuid);
    const attUuids = toRemove.filter((e) => e.kind === 'attachment').map((e) => e.uuid);

    // Checked again right before each removal: a hold can start or a queued
    // version can enqueue/drain while the reads above or the removal before it were awaited.
    const settled: string[] = [];
    const imgNow = imgUuids.filter((id) => !heldForVersion(id));
    if (imgNow.length > 0 && !(await hasQueuedVersions()) && currentVersionActivity() === activity) {
      const { removed } = await imageStore.removeRemoteOnly(imgNow);
      settled.push(...removed);
    }
    const attNow = attUuids.filter((id) => !heldForVersion(id));
    if (attNow.length > 0 && attachmentStore && !(await hasQueuedVersions()) && currentVersionActivity() === activity) {
      const { removed } = await attachmentStore.removeRemoteOnly(attNow);
      settled.push(...removed);
    }
    // Local rows go before the queue rows: an entry that survives an
    // interruption is settled again next pass, while a pending blob whose
    // entry went first would upload with nothing left to collect it but
    // the orphan reconcile.
    await dropLocalCopies(settled);
    if (settled.length > 0) await db.blobGC.bulkDelete(settled);

    // Retire the server-side pending rows for everything that is settled:
    // objects actually deleted, plus cancelled deletions whose blobs are
    // back in use (their rows must stop excluding real usage). The table
    // is per-account, so one store's client covers both kinds.
    // Spec: packages/supabase/migrations/history/0068_pending_blob_gc_server_side.sql
    //
    // A cancelled entry leaves the local queue only once the server took
    // the cancel. Its pending row is the deletion: purge-pending-blobs
    // removes the object of every aged row with no reference check, so an
    // entry dropped before a failed cancel lost an image a live note shows,
    // with nothing left on this device to try again. The bytes come back
    // through a server recount, not a refund of each size: another device's
    // reconcile may have cancelled the same row and recounted already, and
    // a refund on top of that counts the image twice.
    if (settled.length > 0) await imageStore.clearPendingGC(settled).catch(() => false);
    if (cancelled.length > 0) {
      const ids = cancelled.map((e) => e.uuid);
      const taken = await imageStore.cancelPendingGC(ids).catch(() => null);
      if (taken !== null) {
        await uploadAgainWhatThePurgeTook(ids.filter((id) => !taken.has(id)));
        await db.blobGC.bulkDelete(ids);
        await imageStore.recountQuota();
      }
    }
    return settled.length + cancelled.length;
  } finally {
    sweepInFlight = false;
  }
}

// ── Orphan reconcile ────────────────────────────────────────────────

let reconcileInFlight = false;

/** How often the orphan reconcile is allowed to run. Orphans are a slow leak,
 * not an urgent condition, and the pass costs a recalc, a quota read and a
 * full bucket listing. Spec: docs/internal/design-decisions.md (orphan blob
 * reconcile). */
const RECONCILE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const RECONCILE_AT_KEY = 'privacynotes.blobReconcileAt';

/** How long an UNSUCCESSFUL pass waits before trying again. A pass that gives
 *  up at a gate never reaches the success stamp above, so without this every
 *  eligible sync would re-run its recount and its bucket listing - the whole
 *  cost of the pass, indefinitely, for an account whose mirror is simply not
 *  complete yet. The cooldown is short because the work it defers is a slow
 *  leak, and it changes only how often a refusal is retried: the gates
 *  themselves are untouched, and nothing deletes on a pass that skipped. */
const RECONCILE_RETRY_MS = 60 * 60 * 1000;
const RECONCILE_TRIED_KEY = 'privacynotes.blobReconcileTriedAt';

/** The failed-attempt stamp, read back only for the account that wrote it: a
 *  different vault's refusal says nothing about this one's. */
function reconcileRetryBlocked(pubkey: string): boolean {
  try {
    const raw = localStorage.getItem(RECONCILE_TRIED_KEY);
    if (!raw) return false;
    const held = JSON.parse(raw) as { at?: unknown; pubkey?: unknown };
    if (held?.pubkey !== pubkey || typeof held.at !== 'number') return false;
    return Date.now() - held.at < RECONCILE_RETRY_MS;
  } catch {
    return false;
  }
}

/** A pass that reached its own end. Clears the attempt stamp, because the
 *  24-hour success interval is the one that governs from here. */
function markReconcileDone(): void {
  try {
    localStorage.setItem(RECONCILE_AT_KEY, String(Date.now()));
    localStorage.removeItem(RECONCILE_TRIED_KEY);
  } catch { /* storage full or blocked */ }
}

function markReconcileTried(pubkey: string): void {
  try {
    localStorage.setItem(RECONCILE_TRIED_KEY, JSON.stringify({ at: Date.now(), pubkey }));
  } catch { /* storage full or blocked: the pass simply retries sooner */ }
}

/** Upper bound on version rows the reconcile will fetch and decrypt in one
 * pass. Versions are capped at 50 per note, so this covers accounts up to a
 * thousand notes with a full history. Past it the reconcile aborts rather
 * than delete on an incomplete reference set. */
const VERSION_SCAN_MAX = 50000;

/** One page of a store listing. */
const LIST_PAGE = 1000;

/**
 * Reclaim Supabase Storage blobs that nothing references any more.
 *
 * This is the backstop for every orphan source db.blobGC cannot cover (see
 * the module doc). It compares the bucket against the local mirror instead of
 * against a queue, so it repairs history as well as future leaks, and it is
 * the only thing that can bring an account showing usage with zero notes back
 * to zero.
 *
 * Deleting a Storage object is immediate and permanent, so this only ever
 * runs with the local mirror provably complete. Five conditions must all
 * hold before a single object is removed:
 *
 * 1. No dirty local notes. A pending push means the server has not seen
 *    everything this device has, so counts cannot be compared.
 * 2. The local live-note count equals the server's note_count, taken from a
 *    fresh recalc so the comparison is against a recount rather than a
 *    delta-maintained counter that is allowed to drift. This is the actual
 *    proof that scanning local bodies yields the complete reference set - it
 *    is what the 24h grace in sweepBlobGC substitutes for, and what a device
 *    mid-first-sync will always fail.
 * 3. The uuid appears in no local note body, trashed and unconfirmed
 *    tombstones included (findRefsAnywhere).
 * 4. The uuid appears in no note_version snapshot. A blob removed from a
 *    live note's body is deliberately kept alive by its history (see
 *    gcOnBodyChange), and that reference exists only in encrypted server
 *    rows. If the versions cannot be read, the pass aborts. A snapshot this
 *    device has not saved yet holds its blobs too (holdBlobsForVersion).
 * 5. The object is older than RECONCILE_GRACE_MS by the server's clock (the
 *    stamp the recount in gate 2 writes), which covers the window between an
 *    upload returning a uuid and that uuid reaching a saved body on any
 *    device. This device's clock is not read: one a day fast made every
 *    fresh upload look old enough.
 *
 * Anything currently in db.blobGC is skipped outright: those blobs already
 * have an owner with its own grace period, and this pass must not shorten it.
 *
 * Best-effort throughout - every failure path returns without deleting.
 */
/**
 * T5 (docs/contrib/own-storage.md): a person's bucket keeps its own time, and
 * one that runs behind makes a new upload that no saved note names yet look
 * old, when the age is the only guard such an upload has. So in a person's
 * own storage the sweep also needs this device's own record of when it first
 * listed each name, in our server's time: a name listed for the first time is
 * recorded now and waits the whole grace before it can go. The record keeps
 * only the names the listing still has; a lost or unreadable one starts again
 * from now, and so does a time ahead of our server's, which only waits longer.
 * The retire below keeps one of its own for the store a move left behind.
 */
const bucketSeenKey = (pubkey: string) => `bucketFirstSeen:${pubkey}`;
async function firstSeen(key: string, names: readonly string[], serverNow: number): Promise<Map<string, number>> {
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
  await db.kv.put({ key, value: JSON.stringify(Object.fromEntries(seen)) });
  return seen;
}

/**
 * The store a pass of the reconcile lists, fixed at its start (storeNow in
 * ownStorageUse.ts): whether it is the person's, its backend, and whether the
 * account's choice is still that store, asked right before a removal.
 */
type PassStore = { own: boolean; backend: BlobBackend; objects?: ObjectStore; notes?: 'storage'; same: () => Promise<boolean> };

/** How long the copies a move left behind stay, so a device that had not caught up still finds them (4.5). */
const RETIRE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
/** When this device first saw the record `active` (our copies' week) or `left` (the storage's), with the record's version. */
const ourCopiesKey = (pubkey: string) => `ourCopiesSince:${pubkey}`;
const theirCopiesKey = (pubkey: string) => `theirCopiesSince:${pubkey}`;
/** T5 for the store a move left behind: ours after a move in, the person's after a move back. */
const behindSeenKey = (pubkey: string, ours: boolean) => `${ours ? 'ourCopiesSeen' : 'theirCopiesSeen'}:${pubkey}`;
const dropKeys = (keys: string[]) => Promise.all(keys.map((k) => db.kv.delete(k)));

type RecordHere = { record: StorageRecord; nonce: string };

/** This device's choice has not caught up with the record: it is looked up again, and the pass stops. */
async function notCaughtUp(pubkey: string): Promise<false> {
  (await import('./ownStorageUse')).resetOwnStorage(pubkey);
  return false;
}

/**
 * The account's key record as this device reads it now, with the key of its
 * epoch (the current one, or a copy from the ring, zeroed after use): null for
 * none or for no table of records on this server, `unreadable`, or `failed`
 * when our server did not answer.
 */
async function readRecordHere(supabase: SupabaseClient, pubkey: string, encryptionKey: Uint8Array): Promise<RecordHere | null | 'unreadable' | 'failed'> {
  const [{ loadRecord, RecordReadError }, { currentKeyEpoch, ringKeyCopies }, { zeroKeyRing }] = await Promise.all([
    import('./ownStorageRecord'), import('./keyRing'), import('./keyRingStore'),
  ]);
  const ring = ringKeyCopies();
  try {
    const loaded = await loadRecord(supabase, pubkey, (epoch) => (epoch === currentKeyEpoch() ? encryptionKey : ring.get(epoch)?.sync ?? null));
    return loaded === null || loaded === 'unreadable' ? loaded : { record: loaded.record, nonce: loaded.nonce };
  } catch (err) {
    return err instanceof RecordReadError && err.code === 'no-table' ? null : 'failed';
  } finally {
    zeroKeyRing(ring);
  }
}

/**
 * When this device first saw the record at this version (its nonce), in our
 * server's time: the start of a retire's week. A stamp of another version (an
 * earlier stay, a record saved again since) or one ahead of our server's time
 * starts again now, which only waits longer.
 */
async function weekFrom(key: string, nonce: string, serverNow: number): Promise<number> {
  let at = NaN;
  try {
    const v: unknown = JSON.parse(String((await db.kv.get(key))?.value ?? 'null'));
    if (v && typeof v === 'object' && (v as { nonce?: unknown }).nonce === nonce) at = Number((v as { at?: unknown }).at);
  } catch {
    // Unreadable: the week starts now.
  }
  if (Number.isFinite(at) && at <= serverNow) return at;
  await db.kv.put({ key, value: JSON.stringify({ at: serverNow, nonce }) });
  return serverNow;
}

/**
 * Own storage's part of the reconcile (docs/contrib/own-storage.md, 4.5 and
 * section 5; PR 3), once its gates hold: the device purge and the retire of
 * the copies a move left behind. Both read the record themselves, and run only
 * when its state and the store this pass uses agree (an `active` or a
 * `leaving` record and the person's storage, any other state and ours). A
 * device whose choice has not caught up with the record lists the wrong
 * store, so the whole pass stops there (the orphan sweep, and the upload
 * again of what that listing lacks, too) and the choice is looked up again;
 * so does a pass in a person's storage whose record did not read. A move
 * back that copies (`leaving`) retires nothing. Answers false when the pass
 * should stop.
 */
async function ownStorageUpkeep(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
  imageStore: ImageStore,
  pass: PassStore,
  serverNow: number,
  sessionMoved: () => boolean,
): Promise<boolean> {
  if (!pass.own) await db.kv.delete(bucketSeenKey(pubkey));
  const here = await readRecordHere(supabase, pubkey, encryptionKey);
  if (here === 'failed' || here === 'unreadable') return !pass.own;
  if (here === null) {
    await dropKeys([ourCopiesKey(pubkey), theirCopiesKey(pubkey), behindSeenKey(pubkey, true), behindSeenKey(pubkey, false)]);
    await dropNotesCopyWeek();
    return pass.own ? notCaughtUp(pubkey) : true;
  }
  const inBucket = here.record.state === 'active' || here.record.state === 'leaving';
  if (inBucket !== pass.own) return notCaughtUp(pubkey);
  // The server purge leaves an account with a record out (migration 0186).
  if (!(await purgeDuePending(supabase, pubkey, encryptionKey, imageStore, pass, serverNow, sessionMoved))) return false;
  await retireCopies(supabase, pubkey, encryptionKey, here, pass, serverNow, sessionMoved);
  return true;
}

/**
 * The retire of the copies a move left behind (4.5; PR 3): ours after a move
 * in (the record `active`), the person's storage's after a move back (`left`).
 * Both stores are fixed for the pass, our own backend and the storage of the
 * record's own fields (the pass's own for `active`), never the chooser, so a
 * choice that changes midway cannot point a removal at the store in use.
 *
 * Every pass copies into the store in use each name the store left behind
 * holds and it lacks (a name the store in use lists at any size stays as it
 * is there), so a file a device that had not caught up wrote there is
 * found: all but a name that nothing names any more (no note, no unconfirmed
 * delete, no History version within the retention, old enough by the store's
 * time and by this device's first sight of it, T5) and one this device queued
 * for deletion. A week after this device first saw the record at its version,
 * in our server's time, and with the record on our server still that version
 * right before, the store left behind loses each name the store in use holds
 * at the same size, and each name nothing names. After a move back, once the
 * storage holds none of the account's names, the record goes over the row
 * read; the lookup that follows finds none, so this device drops its pin and
 * secret (rule 10), and every other device does at its next lookup.
 */
async function retireCopies(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
  here: RecordHere,
  pass: PassStore,
  serverNow: number,
  sessionMoved: () => boolean,
): Promise<void> {
  const state = here.record.state;
  if (state !== 'active' && state !== 'left') {
    await dropKeys([ourCopiesKey(pubkey), theirCopiesKey(pubkey), behindSeenKey(pubkey, true), behindSeenKey(pubkey, false)]);
    await dropNotesCopyWeek();
    return;
  }
  const active = state === 'active';
  await dropKeys(active ? [theirCopiesKey(pubkey), behindSeenKey(pubkey, false)] : [ourCopiesKey(pubkey), behindSeenKey(pubkey, true)]);
  if (!active) await dropNotesCopyWeek();
  const since = await weekFrom(active ? ourCopiesKey(pubkey) : theirCopiesKey(pubkey), here.nonce, serverNow);
  const [{ bucketFor, resetOwnStorage }, { listAll, moveRun, removeHeld }, { readRecordRow, removeRecord }] = await Promise.all([
        import('./ownStorageUse'), import('./ownStorageMove'), import('./ownStorageRecord'),
      ]);
  const sameRecord = async () => (await readRecordRow(supabase, pubkey).catch(() => undefined))?.nonce === here.nonce;
  const step3Notes = here.record.notes === 'storage';
  const canDeleteStep3 = async () =>
    !(await hasQueuedVersions()) &&
    (await db.notes.where('dirty').anyOf(1, 2).count()) === 0 &&
    (((await waitingCount()) === 0));
  let behind: BlobBackend;
  let leftNotesEmpty = false;
  if (active) {
    behind = ourBlobBackend(supabase, pubkey);
    if (step3Notes && pass.objects) {
      await retireOurNotesCopies(
        {
          supabase,
          pubkey,
          encryptionKey,
          objects: pass.objects,
          serverNow,
          graceMs: RECONCILE_GRACE_MS,
          retireAfterMs: RETIRE_AFTER_MS,
          sameStore: pass.same,
          sessionMoved,
          canDelete: canDeleteStep3,
        },
        here.nonce,
        sameRecord,
      ).catch(() => null);
    }
  } else {
    // A device that cannot reach the storage leaves it to one that can.
    const choice = await bucketFor(pubkey, here.record);
    if (choice.use !== 'bucket') return;
    behind = choice.backend;
    // Run straggler copy-back (and day 7+ T5/row-reread retire) BEFORE file listings or < RETIRE_AFTER_MS returns.
    if (step3Notes && choice.objects) {
      const leftRes = await retireLeftNotesCopies(
        {
          supabase,
          pubkey,
          encryptionKey,
          objects: choice.objects,
          serverNow,
          graceMs: RECONCILE_GRACE_MS,
          retireAfterMs: RETIRE_AFTER_MS,
          sameStore: pass.same,
          sessionMoved,
          canDelete: canDeleteStep3,
        },
        since,
        sameRecord,
      ).catch(() => null);
      leftNotesEmpty = leftRes?.empty === true;
    }
  }
  const inUse = pass.backend;

  const [behindList, inUseList] = await Promise.all([listAll(behind), listAll(inUse)]);
  if (!behindList || !inUseList || sessionMoved()) return;
  const seen = await firstSeen(behindSeenKey(pubkey, active), behindList.map((e) => e.uuid), serverNow);
  const held = new Set(inUseList.map((e) => e.uuid));
  const queued = new Set((await db.blobGC.toArray()).map((e) => e.uuid));
  const cutoff = serverNow - RECONCILE_GRACE_MS;
  const aged = behindList.filter((e) => {
    if (held.has(e.uuid) || queued.has(e.uuid) || heldForVersion(e.uuid)) return false;
    const created = e.createdAt ? Date.parse(e.createdAt) : NaN;
    return Number.isFinite(created) && created < cutoff && seen.get(e.uuid)! < cutoff;
  });
  const activity = currentVersionActivity();
  const unnamed = new Set<string>();
  if (aged.length > 0) {
    const named = await findRefsAnywhere(aged.map((e) => e.uuid));
    const rest = aged.filter((e) => !named.has(e.uuid));
    if (rest.length > 0) {
      const versionRefs = await collectVersionBlobRefs(supabase, pubkey, encryptionKey, {
        maxAgeMs: HISTORY_BLOB_RETENTION_MS,
        nowMs: serverNow,
      });
      if (!versionRefs) return;
      for (const e of rest) if (!versionRefs.has(e.uuid)) unnamed.add(e.uuid);
    }
  }
  if (currentVersionActivity() !== activity || sessionMoved()) return;

  // The store in use keeps whatever it lists, at any size: its copy is the one the notes have been reading.
  const run = await moveRun(behind, inUse, () => {}, sessionMoved, { only: (e) => !unnamed.has(e.uuid) && !queued.has(e.uuid), replace: false });
  if (!run.done || sessionMoved() || serverNow - since < RETIRE_AFTER_MS) return;
  // A note pulled while the copy ran may name one of them now: the notes once
  // more, then the holds, right before the removal, as the sweep below does.
  if (unnamed.size > 0) for (const uuid of await findRefsAnywhere([...unnamed])) unnamed.delete(uuid);
  if (currentVersionActivity() !== activity) return;
  for (const uuid of [...unnamed]) if (heldForVersion(uuid)) unnamed.delete(uuid);
  const removed = await removeHeld(behind, inUse, unnamed, sessionMoved, sameRecord);
  if (removed === null) return;
  if (active) {
    // Our server counts the account's usage again.
    if (removed > 0) await recalculateQuota(supabase);
    return;
  }
  const rest = await listAll(behind);
  if (!rest || rest.length > 0 || sessionMoved()) return;
  if (step3Notes) {
    if (!leftNotesEmpty) return;
    if ((await hasAnyStoredRows(supabase, pubkey, encryptionKey)) !== false) return;
  }
  if ((await removeRecord(supabase, pubkey, here.nonce).catch(() => null)) !== 'removed') return;
  await dropKeys([theirCopiesKey(pubkey), behindSeenKey(pubkey, false)]);
  if (step3Notes) {
    try {
      await supabase.from('pending_storage_gc').delete().eq('user_pubkey', pubkey);
    } catch {
      /* best effort */
    }
    await clearCleanupState();
  }
  // The next lookup finds no record and drops this device's pin and secret (rule 10, dropStalePin).
  resetOwnStorage(pubkey);
}

/** The age at which purge-pending-blobs takes a queued deletion (`MIN_ROW_AGE_MS`, 120 hours). */
const SERVER_PURGE_AGE_MS = 120 * 60 * 60 * 1000;

/**
 * The device purge for an account with a key record (docs/contrib/own-storage.md,
 * section 5; PR 3), which the server purge leaves out (migration 0186), run by
 * the reconcile once its gates hold, from the store this pass uses (its fixed
 * backend, never the chooser). The queued
 * deletions of the account older than the server purge's age, by our server's
 * queue time and its clock, that this device did not queue itself (those are
 * its own sweep's): each that no note, no unconfirmed delete and no History
 * version within the retention names is removed from the storage, its local
 * copies dropped and its row cleared. Safer than the server purge, which
 * checks nothing. Answers false when the pass should stop: a read that failed,
 * History that moved while it read, a session that moved, or a choice that is
 * no longer the store the pass uses.
 */
async function purgeDuePending(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
  imageStore: ImageStore,
  pass: PassStore,
  serverNow: number,
  sessionMoved: () => boolean,
): Promise<boolean> {
  const cutoff = new Date(serverNow - SERVER_PURGE_AGE_MS).toISOString();
  const due: string[] = [];
  for (let after = ''; ;) {
    let query = supabase.from('pending_blob_gc').select('uuid').eq('user_pubkey', pubkey).lt('queued_at', cutoff);
    if (after) query = query.gt('uuid', after);
    const { data, error } = await query.order('uuid').limit(LIST_PAGE);
    if (error) return false;
    const page = ((data ?? []) as Array<{ uuid: string }>).map((r) => r.uuid);
    due.push(...page);
    if (page.length < LIST_PAGE) break;
    after = page[page.length - 1]!;
  }
  const ownQueue = new Set((await db.blobGC.toArray()).map((e) => e.uuid));
  let candidates = due.filter((uuid) => !ownQueue.has(uuid) && !heldForVersion(uuid));
  if (candidates.length === 0) return true;
  const activity = currentVersionActivity();
  const referenced = await findRefsAnywhere(candidates);
  candidates = candidates.filter((uuid) => !referenced.has(uuid));
  if (candidates.length === 0) return true;
  const versionRefs = await collectVersionBlobRefs(supabase, pubkey, encryptionKey, {
    maxAgeMs: HISTORY_BLOB_RETENTION_MS,
    nowMs: serverNow,
  });
  if (!versionRefs || currentVersionActivity() !== activity || sessionMoved()) return false;
  candidates = candidates.filter((uuid) => !versionRefs.has(uuid) && !heldForVersion(uuid));
  if (candidates.length === 0) return true;
  if (!(await pass.same())) return false;
  const { removed } = await pass.backend.remove(candidates);
  if (removed.length > 0) {
    await dropLocalCopies(removed);
    // A row left behind names an object already gone: the next pass takes it again.
    await imageStore.clearPendingGC(removed).catch(() => false);
  }
  return true;
}

export async function reconcileOrphanBlobs(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
  imageStore: ImageStore,
): Promise<void> {
  // Same release-floor pause as sweepBlobGC above.
  if (isDemoMode() || isUnsyncedLocalVault() || isServerWriteBlocked() || navigator.onLine === false) return;
  // Step 3: no mirror is complete while a version waits on the person's storage (waitingVersions.ts).
  // In `left`, the copy-back of a straggler is the lookup's (ownStorageUse.ts) and the sync pass's
  // (`retryLeftNotesBack`), never this sweep's.
  if ((await waitingCount()) > 0) return;
  // The store this pass lists, fixed now: a choice that changes midway (a
  // move that switched, say) can neither have one store listed under the
  // other's gates (T5, below) nor turn a retire on the store in use. Null
  // while the store is closed on this device. Read before the in-flight
  // check, so no await sits between that check and its set.
  const pass: PassStore | null = await (await import('./ownStorageUse')).storeNow(pubkey, ourBlobBackend(supabase, pubkey));
  if (reconcileInFlight) return;

  const last = Number(localStorage.getItem(RECONCILE_AT_KEY) ?? 0);
  if (Number.isFinite(last) && Date.now() - last < RECONCILE_INTERVAL_MS) return;
  if (reconcileRetryBlocked(pubkey)) return;

  reconcileInFlight = true;
  // Written before the first gate and cleared by the success stamp below, so
  // every way out of this pass other than completion counts as an attempt -
  // a gate that returns, a read that throws, a listing that fails.
  markReconcileTried(pubkey);
  // The pass reads under whatever session the client holds at each request,
  // and deletes under the prefix of `pubkey`. A session that moves to another
  // account and back between those reads would hand it another account's
  // empty version set, and the delete would then run on this account again.
  // So a session that does not carry `pubkey`, seen at any point after the
  // start, ends the pass before it deletes. A refresh or a tab-focus event of
  // this account's own session is not a move.
  let sessionMoved = false;
  const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
    if (session?.user?.app_metadata?.pubkey !== pubkey) sessionMoved = true;
  });
  try {
    // The session must belong to the account whose prefix this pass deletes.
    const { data: sessionData } = await supabase.auth.getSession();
    if (sessionData.session?.user?.app_metadata?.pubkey !== pubkey) return;

    // Pending deletions this device never queued. The device that queued
    // one may have signed out, which clears its queue, or lost its cancel;
    // the server purge then removes the object with no reference check. A
    // reference in this mirror cancels the row. That needs none of the gates
    // below, which guard deleting: a cancel only keeps an image, a stale
    // reference keeps an orphan that a later pass reclaims, and a mirror
    // short of a note cancels less. A failed read or cancel retries at the
    // next pass.
    const pending = await imageStore.listPendingGC();
    if (pending === null) return;
    const ownQueue = new Set((await db.blobGC.toArray()).map((e) => e.uuid));
    const foreign = pending.filter((uuid) => !ownQueue.has(uuid));
    if (foreign.length > 0) {
      const inUse = await findRefsAnywhere(foreign);
      // A History version holds a picture too: a row whose file only a
      // version shows is cancelled as well, and so is every one while the
      // versions cannot be read, since a cancel only keeps a file. The device
      // that queued it reads History before it removes, but a sign-out clears
      // its queue, and the server purge checks nothing (beta #197 item 2).
      const rest = foreign.filter((uuid) => !inUse.has(uuid));
      if (rest.length > 0) {
        const serverNow = await readServerNow(supabase);
        const versionRefs = await collectVersionBlobRefs(
          supabase,
          pubkey,
          encryptionKey,
          serverNow !== null ? { maxAgeMs: HISTORY_BLOB_RETENTION_MS, nowMs: serverNow } : undefined,
        );
        for (const uuid of rest) if (!versionRefs || versionRefs.has(uuid)) inUse.add(uuid);
      }
      if (inUse.size > 0) {
        const taken = await imageStore.cancelPendingGC([...inUse]);
        if (taken === null) return;
        await uploadAgainWhatThePurgeTook([...inUse].filter((id) => !taken.has(id)));
        // The server's count left these bytes out; count them again.
        await recalculateQuota(supabase);
      }
    }

    // Gate 1: nothing of ours is still unpushed, History versions included:
    // a queued one may name a picture no saved version names yet.
    if ((await db.notes.where('dirty').anyOf(1, 2).count()) > 0) return;
    if (await hasQueuedVersions()) return;

    // Gate 2: the server agrees with us about how many notes exist. recalc
    // first so note_count is a recount, not a drifted delta counter.
    //
    // Both halves have to SUCCEED, not merely return. A recount that never
    // ran leaves a delta-maintained counter that is allowed to drift, and a
    // refused usage read answered as zero would match the zero of a device
    // whose own vault is still empty, and clear this pass to delete every aged
    // object in the bucket. fetchQuotaUsage throws on a failed read, so an
    // unknown count cannot impersonate an empty account.
    if (!await recalculateQuota(supabase)) {
      console.warn('[imageGC] reconcile skipped - server did not recount');
      return;
    }
    const usage = await fetchQuotaUsage(supabase);
    // The recount just stamped the quota row with the server's now().
    const stamped = await supabase.from('pubkey_quotas').select('updated_at').maybeSingle();
    const serverNow = Date.parse((stamped.data as { updated_at?: string } | null)?.updated_at ?? '');
    if (stamped.error || !Number.isFinite(serverNow)) {
      console.warn('[imageGC] reconcile skipped - no server time');
      return;
    }
    const localLive = await db.notes.where('deleted').equals(0).count();
    if (localLive !== usage.noteCount) {
      console.warn(
        '[imageGC] reconcile skipped - local mirror incomplete',
        localLive, 'local vs', usage.noteCount, 'server',
      );
      return;
    }

    // A store closed on this device removes nothing.
    if (!pass) return;
    // With a key record, the device purge and the retire of a move's copies (section 5, 4.5; PR 3).
    if (!(await ownStorageUpkeep(supabase, pubkey, encryptionKey, imageStore, pass, serverNow, () => sessionMoved))) return;

    // Step 3 (8.6): drain aged pending_storage_gc and sweep n/, h/, s/, i/ with T5 + batch re-checks.
    if (pass.own && pass.notes === 'storage' && pass.objects) {
      const liveRefs = await collectLiveStorageRefs(supabase, pubkey, encryptionKey);
      if (liveRefs && !sessionMoved) {
        const cleanupCtx: CleanupContext = {
          supabase,
          pubkey,
          encryptionKey,
          objects: pass.objects,
          serverNow,
          graceMs: RECONCILE_GRACE_MS,
          retireAfterMs: RETIRE_AFTER_MS,
          sameStore: pass.same,
          sessionMoved: () => sessionMoved,
          canDelete: async () =>
            !(await hasQueuedVersions()) &&
            (await db.notes.where('dirty').anyOf(1, 2).count()) === 0 &&
            (((await waitingCount()) === 0)),
        };
        await drainPendingStorageGC(cleanupCtx, liveRefs).catch(() => null);
        await sweepStorageFolders(cleanupCtx, liveRefs).catch(() => null);
      }
    }

    // Everything currently in the store under our prefix.
    const objects = await listBucket(pass.backend);
    if (!objects) return;
    // T5: in a person's own storage, when this device first listed each name.
    const seen = pass.own ? await firstSeen(bucketSeenKey(pubkey), objects.map((o) => o.uuid), serverNow) : null;
    await uploadAgainWhatIsMissing(new Set(objects.map((o) => o.uuid)));
    if (objects.length === 0) {
      markReconcileDone();
      return;
    }

    // Gates 3 and 5, plus the blobGC hand-off.
    const cutoff = serverNow - RECONCILE_GRACE_MS;
    const aged = objects.filter((o) => {
      const created = o.createdAt ? Date.parse(o.createdAt) : NaN;
      // Every listed name is in `seen`.
      return Number.isFinite(created) && created < cutoff && (!seen || seen.get(o.uuid)! < cutoff);
    });
    if (aged.length === 0) {
      markReconcileDone();
      return;
    }
    // From here the pass reads references and then deletes on them.
    const activity = currentVersionActivity();
    const queued = new Set((await db.blobGC.toArray()).map((e) => e.uuid));
    const referenced = await findRefsAnywhere(
      aged.map((o) => o.uuid).filter((n) => !queued.has(n)),
    );
    let candidates = aged
      .map((o) => o.uuid)
      .filter((n) => !queued.has(n) && !referenced.has(n) && !heldForVersion(n));
    if (candidates.length === 0) {
      markReconcileDone();
      return;
    }

    // Gate 4: history snapshots within the 7-day file retention window. Only
    // paid for once something looks orphaned. Snapshots older than 7 days keep
    // their text but stop pinning removed blobs forever.
    const versionRefs = await collectVersionBlobRefs(supabase, pubkey, encryptionKey, {
      maxAgeMs: HISTORY_BLOB_RETENTION_MS,
      nowMs: serverNow,
    });
    if (!versionRefs) return; // unreadable - never delete on a partial set
    candidates = candidates.filter((uuid) => !versionRefs.has(uuid));
    if (candidates.length === 0) {
      markReconcileDone();
      return;
    }
    // A state went on its way to history, or a version was saved, while
    // this pass read: what it read may be missing them, so a later pass
    // decides. The choice must still be the store this pass listed. Then the
    // holds once more, right before the removal.
    if (!(await pass.same())) return;
    if (await hasQueuedVersions()) return;
    if (currentVersionActivity() !== activity) return;
    candidates = candidates.filter((uuid) => !heldForVersion(uuid));
    if (candidates.length === 0) return;
    if (sessionMoved) return;

    // Images and attachments share one bucket and one path shape, and the
    // object name does not say which is which, so one removal takes both. It
    // goes to the store this pass listed, through its fixed backend, never
    // the chooser, which may have moved on since.
    const { removed } = await pass.backend.remove(candidates);
    if (removed.length > 0) {
      console.warn('[imageGC] reconcile reclaimed', removed.length, 'orphaned blobs');
      await dropLocalCopies(removed);
      await recalculateQuota(supabase);
    }
    markReconcileDone();
  } catch (err) {
    console.warn('[imageGC] reconcile failed:', err);
  } finally {
    subscription.unsubscribe();
    reconcileInFlight = false;
  }
}

/**
 * Parse a Postgres ISO-8601 `timestamptz` string into UTC microseconds without
 * millisecond truncation (so microsecond cursor-advance comparisons never
 * lose precision or miscompare `Z` vs `+00:00`). Returns null when malformed.
 */
function parseIsoMicros(ts: string): bigint | null {
  const m = ts.match(/^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}(?::?\d{2})?)$/);
  if (!m) return null;
  const rawTz = m[3]!;
  // Normalize `+HH` and `+HHMM` offsets to `+HH:MM` so Date.parse succeeds in V8 and JSC.
  const tz = rawTz.length === 3 ? `${rawTz}:00` : rawTz.length === 5 ? `${rawTz.slice(0, 3)}:${rawTz.slice(3)}` : rawTz;
  const baseMs = Date.parse(`${m[1]!.replace(' ', 'T')}${tz}`);
  if (!Number.isFinite(baseMs)) return null;
  const micros = (m[2] ?? '').padEnd(6, '0').slice(0, 6);
  return BigInt(baseMs) * 1000n + BigInt(micros);
}

/**
 * Every blob uuid referenced by any note_version snapshot on the account.
 * Returns null when the set cannot be established - unreadable, oversized, or
 * short-read version data must abort the reconcile rather than let it delete
 * against an incomplete picture. RLS ('note_versions_owner_select') scopes the
 * read to the caller; the explicit owner gives the planner an index condition
 * on `note_versions(user_pubkey)` instead of a table scan.
 * Spec: docs/internal/specs/supabase-performance-2026-09.md (Capacity check, 2026-10-19)
 *
 * The row count is established first and every page is then read explicitly,
 * because a single big `.limit()` cannot tell "that is all of them" apart from
 * "PostgREST capped the response at db-max-rows". The first reads as a
 * complete reference set and would authorize deleting a blob that a version we
 * never saw still holds. Pages are ordered oldest-first so a snapshot written
 * mid-scan lands past the end instead of shifting rows across page boundaries.
 */
export async function collectVersionBlobRefs(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
  opts?: { maxAgeMs?: number; nowMs?: number },
): Promise<Set<string> | null> {
  const { count, error: countErr } = await supabase
    .from('note_versions')
    .select('id', { count: 'exact', head: true })
    .eq('user_pubkey', pubkey);
  if (countErr || count == null) {
    console.warn('[imageGC] reconcile version count failed:', countErr?.message);
    return null;
  }
  if (count === 0) {
    await pruneHistoryBlobRefs(new Set()).catch(() => {});
    return new Set();
  }
  if (count > VERSION_SCAN_MAX) {
    console.warn('[imageGC] reconcile skipped -', count, 'version rows to scan');
    return null;
  }

  const maxAgeMs = opts?.maxAgeMs;
  const nowMs = opts?.nowMs ?? Date.now();
  const refs = new Set<string>();
  const cache = await readHistoryBlobRefs();
  const allSeenIds = new Set<string>();
  let notesAt: import('./ownStorageUse').NotesStore | null = null;
  let step3: typeof import('./ownStorageNotes') | null = null;
  let seen = 0;
  let cursor: { at: string; id: string } | null = null;
  type ScanRow = {
    id?: string;
    note_id?: string;
    ciphertext: string | null;
    nonce: string;
    created_at?: string;
    key_epoch?: number;
    in_storage?: boolean;
  };
  for (;;) {
    let query = supabase
      .from('note_versions')
      .select('id, note_id, ciphertext, nonce, created_at, key_epoch, in_storage')
      .eq('user_pubkey', pubkey);
    if (cursor !== null) {
      // Keyset pagination on (created_at, id) ascending: pruning an older
      // version on a capped note during the scan never shifts surviving rows
      // backwards across a page boundary, unlike offset `.range()`.
      query = query.or(`created_at.gt.${cursor.at},and(created_at.eq.${cursor.at},id.gt.${cursor.id})`);
    }
    const { data, error } = await query
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(LIST_PAGE);
    if (error) {
      console.warn('[imageGC] reconcile version scan failed:', error.message);
      return null;
    }
    const rows = (data ?? []) as unknown as ScanRow[];
    if (rows.length === 0) break;
    seen += rows.length;
    if (seen > VERSION_SCAN_MAX) {
      console.warn('[imageGC] reconcile skipped - version scan exceeded cap');
      return null;
    }

    const storedMisses: ScanRow[] = [];
    for (const row of rows) {
      if (row.id) allSeenIds.add(row.id);
      if (maxAgeMs != null && !versionWithinRetention(row.created_at, nowMs, maxAgeMs)) {
        continue;
      }
      if (row.in_storage === true) {
        if (!row.id) return null;
        const hit = cache?.[row.id];
        if (hit && hit.n === row.nonce) {
          for (const id of hit.r) refs.add(id);
        } else {
          storedMisses.push(row);
        }
        continue;
      }
      if (!row.ciphertext) return null;
      let decrypted: ReturnType<typeof decryptNote>;
      try {
        const ct = base64ToBytes(row.ciphertext);
        const nonce = base64ToBytes(row.nonce);
        decrypted = openWithRing('sync', encryptionKey, (key) => decryptNote(ct, nonce, key), epochOf(row.key_epoch));
      } catch {
        // A snapshot we cannot read is a reference we cannot rule out.
        return null;
      }
      if (checkNoteBind(decrypted.bind, { id: row.note_id ?? '', kind: 'version' }, undefined, null) === 'moved') {
        continue;
      }
      const body = decrypted.body ?? '';
      for (const id of extractImageIds(body)) refs.add(id);
      for (const id of extractAttachmentIds(body)) refs.add(id);
    }

    if (storedMisses.length > 0) {
      if (notesAt === null) {
        notesAt = await (await import('./ownStorageUse')).notesStore(pubkey, {
          supabase,
          key: () => encryptionKey,
        });
      }
      const fetched = new Map<string, Uint8Array | null>();
      if (notesAt.where !== 'storage') {
        if (storedMisses.some((r) => !r.ciphertext)) return null;
      } else {
        step3 ??= await import('./ownStorageNotes');
        const store = notesAt.objects;
        const mod = step3;
        await mod.runBounded(storedMisses, 8, async (row) => {
          const obj = row.id ? mod.historyObject(row.id, row.nonce) : null;
          if (!obj) {
            fetched.set(row.id!, null);
            return;
          }
          try {
            fetched.set(row.id!, await store.get(obj));
          } catch {
            fetched.set(row.id!, null);
          }
        });
      }

      const pageNewEntries: Array<{ id: string; nonce: string; refs: string[] }> = [];
      for (const row of storedMisses) {
        const got = fetched.get(row.id!) ?? null;
        const ct = got ?? (row.ciphertext ? base64ToBytes(row.ciphertext) : null);
        if (!ct) return null;
        let decrypted: ReturnType<typeof decryptNote>;
        try {
          const nonce = base64ToBytes(row.nonce);
          decrypted = openWithRing('sync', encryptionKey, (key) => decryptNote(ct, nonce, key), epochOf(row.key_epoch));
        } catch {
          return null;
        }
        if (checkNoteBind(decrypted.bind, { id: row.note_id ?? '', kind: 'version' }, undefined, null) === 'moved') {
          return null;
        }
        const extracted = extractBodyBlobRefs(decrypted.body ?? '');
        for (const id of extracted) refs.add(id);
        pageNewEntries.push({ id: row.id!, nonce: row.nonce, refs: extracted });
        if (cache) cache[row.id!] = { n: row.nonce, r: extracted };
      }
      if (pageNewEntries.length > 0) {
        await recordHistoryBlobRefs(pageNewEntries).catch(() => {});
      }
    }

    const last = rows[rows.length - 1]!;
    if (!last.created_at || !last.id) {
      console.warn('[imageGC] reconcile version scan missing cursor fields');
      return null;
    }
    const lastMicros = parseIsoMicros(last.created_at);
    if (lastMicros === null) {
      console.warn('[imageGC] reconcile version scan invalid cursor timestamp');
      return null;
    }
    if (cursor !== null) {
      const cursorMicros = parseIsoMicros(cursor.at);
      if (
        cursorMicros === null ||
        lastMicros < cursorMicros ||
        (lastMicros === cursorMicros && last.id <= cursor.id)
      ) {
        console.warn('[imageGC] reconcile version scan cursor did not advance');
        return null;
      }
    }
    cursor = { at: last.created_at, id: last.id };
    if (rows.length < LIST_PAGE) break;
  }
  if (seen < count) {
    console.warn('[imageGC] reconcile version scan short:', seen, 'of', count);
    return null;
  }
  await pruneHistoryBlobRefs(allSeenIds).catch(() => {});
  return refs;
}

export interface HistoryOnlyBlobsSummary {
  count: number;
  bytes: number;
  uuids: string[];
}

/**
 * Inspect stored files currently kept alive ONLY by Note History snapshots
 * (not referenced by any live, archived or trashed note, and not already
 * queued for deletion). Runs under the same completeness gates as
 * `reconcileOrphanBlobs` so an incomplete mirror never misclassifies a live
 * file. Returns null when the account cannot be verified safely right now.
 */
/**
 * Combine `findRefsAnywhere` (every local note row, trashed and unconfirmed
 * tombstones included) with any un-replayed local editor flush-stash bodies.
 */
async function findRefsInNotesOrStash(uuids: string[]): Promise<Set<string>> {
  const referenced = await findRefsAnywhere(uuids);
  if (referenced.size === uuids.length) return referenced;
  const remaining = uuids.filter((id) => !referenced.has(id));
  for (const body of readFlushStashBodies()) {
    for (const id of remaining) {
      if (body.includes(id)) referenced.add(id);
    }
  }
  return referenced;
}

export async function inspectHistoryOnlyBlobs(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
  imageStore?: ImageStore | null,
): Promise<HistoryOnlyBlobsSummary | null> {
  if (isDemoMode() || isLocalTruthOnly() || isServerWriteBlocked() || navigator.onLine === false) return null;
  // Not for a person's own storage: the listing below goes through the
  // store, so there it would read the person's bucket, and the clear would
  // delete there without T5's first sight. There the orphan sweep takes what
  // History stops holding (reconcileOrphanBlobs; docs/contrib/own-storage.md, PR 3).
  // A store not there yet (null) cannot tell, so nothing is listed.
  if (imageStore === null || (await imageStore?.inOwnStorage())) return null;
  let sessionMoved = false;
  const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
    if (session?.user?.app_metadata?.pubkey !== pubkey) sessionMoved = true;
  });
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    if (sessionData.session?.user?.app_metadata?.pubkey !== pubkey) return null;
    if ((await db.notes.where('dirty').anyOf(1, 2).count()) > 0) return null;
    if (await hasQueuedVersions()) return null;
    if (!await recalculateQuota(supabase)) return null;
    const usage = await fetchQuotaUsage(supabase);
    const localLive = await db.notes.where('deleted').equals(0).count();
    if (localLive !== usage.noteCount) return null;

    const objects = await listBucket(blobBackend(supabase, pubkey));
    if (!objects) return null;
    if (objects.length === 0) return { count: 0, bytes: 0, uuids: [] };

    const queued = new Set((await db.blobGC.toArray()).map((e) => e.uuid));
    const checkIds = objects.map((o) => o.uuid).filter((id) => !queued.has(id) && !heldForVersion(id));
    const referenced = await findRefsInNotesOrStash(checkIds);
    const unreferenced = objects.filter((o) => !queued.has(o.uuid) && !heldForVersion(o.uuid) && !referenced.has(o.uuid));
    if (unreferenced.length === 0) return { count: 0, bytes: 0, uuids: [] };

    // Read ALL Note History snapshots (no age limit) so both <7d grace blobs
    // and older snapshots waiting for the next daily reconcile appear here.
    const versionRefs = await collectVersionBlobRefs(supabase, pubkey, encryptionKey);
    if (!versionRefs || sessionMoved) return null;

    const held = unreferenced.filter((o) => versionRefs.has(o.uuid));
    return {
      count: held.length,
      bytes: held.reduce((sum, o) => sum + (o.size ?? 0), 0),
      uuids: held.map((o) => o.uuid),
    };
  } catch (err) {
    console.warn('[imageGC] inspectHistoryOnlyBlobs failed:', err);
    return null;
  } finally {
    subscription.unsubscribe();
  }
}

/**
 * Remove blobs that the user explicitly chose to clear from Note History
 * ("Clear now" in Settings > Storage > Usage). Caller MUST run a clean sync
 * pull immediately before invoking this so cross-device restores are visible
 * in `db.notes`. Re-runs the mirror completeness, flush-stash, and live-ref
 * checks immediately before deletion; text history rows stay intact.
 */
export async function clearHistoryOnlyBlobs(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
  imageStore: ImageStore,
  targetUuids: readonly string[],
): Promise<{ removedCount: number; removedBytes: number } | null> {
  if (targetUuids.length === 0) return { removedCount: 0, removedBytes: 0 };
  if (isDemoMode() || isLocalTruthOnly() || isServerWriteBlocked() || navigator.onLine === false) return null;
  // Not in a person's own storage (as above): the store would delete these there.
  if (await imageStore.inOwnStorage()) return null;
  let sessionMoved = false;
  const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
    if (session?.user?.app_metadata?.pubkey !== pubkey) sessionMoved = true;
  });
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    if (sessionData.session?.user?.app_metadata?.pubkey !== pubkey) return null;
    if ((await db.notes.where('dirty').anyOf(1, 2).count()) > 0) return null;
    if (await hasQueuedVersions()) return null;
    if (!await recalculateQuota(supabase)) return null;
    const usage = await fetchQuotaUsage(supabase);
    const localLive = await db.notes.where('deleted').equals(0).count();
    if (localLive !== usage.noteCount) return null;

    const objects = await listBucket(blobBackend(supabase, pubkey));
    if (!objects) return null;
    const sizeByUuid = new Map(objects.map((o) => [o.uuid, o.size ?? 0]));

    const queued = new Set((await db.blobGC.toArray()).map((e) => e.uuid));
    const uniqueTargets = [...new Set(targetUuids)].filter(
      (id) => sizeByUuid.has(id) && !queued.has(id) && !heldForVersion(id),
    );
    if (uniqueTargets.length === 0) return { removedCount: 0, removedBytes: 0 };

    // Only delete blobs that are genuinely unreferenced by every note/stash
    // AND confirmed to be held by Note History (never a fresh in-flight upload).
    const versionRefs = await collectVersionBlobRefs(supabase, pubkey, encryptionKey);
    if (!versionRefs) return null;
    const referenced = await findRefsInNotesOrStash(uniqueTargets);
    const safe = uniqueTargets.filter((id) => versionRefs.has(id) && !referenced.has(id) && !heldForVersion(id));
    if (safe.length === 0 || sessionMoved) return { removedCount: 0, removedBytes: 0 };

    const { removed } = await imageStore.removeRemoteOnly(safe);
    if (removed.length > 0) {
      await dropLocalCopies(removed);
      await imageStore.clearPendingGC(removed).catch(() => false);
      await recalculateQuota(supabase);
    }
    const removedBytes = removed.reduce((sum, id) => sum + (sizeByUuid.get(id) ?? 0), 0);
    return { removedCount: removed.length, removedBytes };
  } catch (err) {
    console.warn('[imageGC] clearHistoryOnlyBlobs failed:', err);
    return null;
  } finally {
    subscription.unsubscribe();
  }
}
