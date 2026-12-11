import type { SupabaseClient } from '@notes/shared';
import type { AttachmentStore } from '../attachmentStore';
import { db } from '../db';
import { isDemoMode } from '../demo';
import { readFlushStashBodies } from '../flushStash';
import type { ImageStore } from '../imageStore';
import { isLocalTruthOnly, isUnsyncedLocalVault } from '../localOnly';
import { hasQueuedVersions } from '../noteVersions';
import { isServerWriteBlocked } from '../syncPause';
// Step 3's list of versions that wait on the person's storage: every use behind the literal.
import { waitingCount } from '../waitingVersions';
import { BLOB_GC_GRACE_MS, currentVersionActivity, dropLocalCopies, findRefsAnywhere, heldForVersion, HISTORY_BLOB_RETENTION_MS, readServerNow, uploadAgainWhatThePurgeTook } from './shared';
import { collectVersionBlobRefs } from './versionRefs';

// Guards against overlapping sweeps: sweepBlobGC is fired unawaited after
// every successful sync pass, so a slow sweep could still be running when
// the next one starts. Two overlapping sweeps can both read the same
// entry before either settles it, and both act on it.
let sweepInFlight = false;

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
