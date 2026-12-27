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

import { referenceBody } from './tasks/standaloneFormat';
import type { SupabaseClient } from '@notes/shared';
import type { AttachmentStore } from './attachmentStore';
import { db } from './db';
import { readFlushStashBodies } from './flushStash';
import { extractImageIds } from './imageProcessing';
import type { ImageStore } from './imageStore';
import { extractAttachmentIds } from './mediaRefs';
import { hasQueuedVersionsForNote, listNoteVersions } from './noteVersions';
import { isDemoMode } from './demo';
import { isUnsyncedLocalVault } from './localOnly';
import { isServerWriteBlocked } from './syncPause';
import { cancelRestoredFiles, currentVersionActivity, heldForVersion } from './imageGC/shared';

export {
  BLOB_GC_GRACE_MS,
  firstSeen,
  readServerNow,
  holdBlobsForVersion,
  holdBlobIds,
  markVersionActivity,
  uploadAgainAfterRestore,
  uploadAgainWhatThePurgeTook,
} from './imageGC/shared';
export { collectVersionBlobRefs } from './imageGC/versionRefs';
export { sweepBlobGC, sweepLocalOnlyBlobGC } from './imageGC/sweep';
export { reconcileOrphanBlobs } from './imageGC/reconcile';
export { clearHistoryOnlyBlobs, inspectHistoryOnlyBlobs, type HistoryOnlyBlobsSummary } from './imageGC/historyOnly';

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
      const body = referenceBody(note);
      for (const uuid of remaining) {
        if (body.includes(uuid)) {
          referenced.add(uuid);
          remaining.delete(uuid);
        }
      }
    });

  for (const body of readFlushStashBodies()) {
    for (const id of remaining) if (body.includes(id)) referenced.add(id);
  }
  return referenced;
}

/** Context needed to check image refs in note history snapshots. */
export type VersionCtx = {
  supabase: SupabaseClient;
  encryptionKey: Uint8Array;
  noteId: string;
};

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
  const stale = () => imageStore.ownershipLost?.() || attachmentStore?.ownershipLost?.()
    || !!versionCtx?.encryptionKey.every((b) => b === 0);
  if (stale()) return;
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

  // The editor compares against the session's first body. Undo may restore
  // that exact body and still need to veto an earlier deletion.
  const live = [...newImgIds, ...newAttIds];
  if (live.length && !isDemoMode() && !isUnsyncedLocalVault() && !isServerWriteBlocked() && navigator.onLine !== false) {
    const queued = await db.blobGC.bulkGet(live);
    if (stale()) return;
    await cancelRestoredFiles(imageStore, live.filter((_, i) => queued[i]));
    if (stale()) return;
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
  if (stale()) return;
  if (refsElsewhere.size > 0) {
    imgCandidates = imgCandidates.filter((id) => !refsElsewhere.has(id));
    attCandidates = attCandidates.filter((id) => !refsElsewhere.has(id));
    if (imgCandidates.length === 0 && attCandidates.length === 0) return;
  }

  // A failed History read cannot authorize removal.
  if (versionCtx) {
    let versionImgIds: Set<string>;
    let versionAttIds: Set<string>;
    try {
      const versions = await listNoteVersions(
        versionCtx.supabase,
        versionCtx.encryptionKey,
        versionCtx.noteId,
        stale,
      );
      if (stale()) return;
      versionImgIds = new Set<string>();
      versionAttIds = new Set<string>();
      // Protect every snapshot returned here regardless of device clock skew;
      // snapshots older than 7 days expire in reconcileOrphanBlobs using the
      // server's own clock.
      for (const v of versions) {
        const body = referenceBody({ ...v, id: v.noteId });
        for (const id of extractImageIds(body)) versionImgIds.add(id);
        for (const id of extractAttachmentIds(body)) versionAttIds.add(id);
      }
    } catch {
      // listNoteVersions throws on any failed read, offline included.
      return;
    }
    imgCandidates = imgCandidates.filter((id) => !versionImgIds.has(id));
    attCandidates = attCandidates.filter((id) => !versionAttIds.has(id));
  }

  // An Undo can cancel before the upsert reaches the server, even dropping
  // the local queue entry. Check the note again when that write settles.
  const afterEnqueue = async (ids: string[]) => {
    if (stale()) return;
    const restored = await findRefsInOtherNotes(ids, new Set());
    if (stale() || isServerWriteBlocked()) return;
    await cancelRestoredFiles(imageStore, [...restored]);
  };
  const stillRemoved = async (ids: string[]) => {
    if (stale() || await hasQueuedVersionsForNote(noteId) || stale()) return [];
    const latest = await db.notes.get(noteId);
    if (stale() || currentVersionActivity() !== activity) return [];
    const bodies = readFlushStashBodies();
    if (latest) bodies.push(referenceBody(latest));
    return ids.filter((id) => notHeld(id) && !bodies.some((body) => body.includes(id)));
  };
  for (const [store, ids] of [[imageStore, imgCandidates], [attachmentStore, attCandidates]] as const) {
    if (!store || !ids.length) continue;
    const orphaned = await stillRemoved(ids);
    if (orphaned.length) await store.deferDelete(orphaned, { stillRemoved, afterEnqueue });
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
  notes: Array<{ id: string; body: string; type?: unknown; title?: string }>,
  attachmentStore?: AttachmentStore | null,
): Promise<void> {
  const stale = () => imageStore.ownershipLost?.() || attachmentStore?.ownershipLost?.();
  if (stale()) return;
  const imgSet = new Set<string>();
  const attSet = new Set<string>();
  for (const n of notes) {
    const body = referenceBody({ title: '', ...n });
    for (const id of extractImageIds(body)) imgSet.add(id);
    for (const id of extractAttachmentIds(body)) attSet.add(id);
  }
  if (imgSet.size === 0 && attSet.size === 0) return;

  // Don't delete blobs still referenced by notes outside the batch.
  const refsElsewhere = await findRefsInOtherNotes(
    [...imgSet, ...attSet],
    new Set(notes.map((n) => n.id)),
  );
  if (stale()) return;
  const imgIds = [...imgSet].filter((id) => !refsElsewhere.has(id));
  const attIds = [...attSet].filter((id) => !refsElsewhere.has(id));

  if (imgIds.length > 0) {
    await imageStore.deferDelete(imgIds);
  }
  if (!stale() && attIds.length > 0 && attachmentStore) {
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
