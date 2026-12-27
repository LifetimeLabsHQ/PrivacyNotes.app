import { referenceBody } from '../tasks/standaloneFormat';
import type { SupabaseClient } from '@notes/shared';
import type { AttachmentStore } from '../attachmentStore';
import { db, notesWriteCount } from '../db';
import { isDemoMode } from '../demo';
import { readFlushStashBodies } from '../flushStash';
import type { ImageStore } from '../imageStore';
import { isLocalTruthOnly, isUnsyncedLocalVault } from '../localOnly';
import { fingerprint } from '../noteMerge';
import { hasQueuedVersions } from '../noteVersions';
import { noteBaseOf } from '../sync/state';
import { isServerWriteBlocked } from '../syncPause';
import { canInspectNoteRefs } from '../unopenedRows';
import { waitingCount } from '../waitingVersions';
import { BLOB_GC_GRACE_MS, cancelRestoredFiles, currentVersionActivity, dropLocalCopies, findRefsAnywhere, heldForVersion, HISTORY_BLOB_RETENTION_MS, readServerNow } from './shared';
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
          const body = referenceBody(note);
          for (const uuid of remaining) {
            if (body.includes(uuid)) {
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

// A full account can only free space by deleting files. A refused edit
// can coexist with that deletion if we still have the exact synced body
// and neither it nor the pending body needs any of the queued files.
async function editsExcludeFiles(supabase: SupabaseClient, pubkey: string, files: string[]): Promise<boolean> {
  const writes = notesWriteCount();
  const ids = await db.notes.where('dirty').anyOf(1, 2).primaryKeys();
  // Keep each PostgREST filter short enough for a GET with UUIDs.
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50);
    const { data, error, count } = await supabase.from('notes').select('id, nonce', { count: 'exact' })
      .eq('user_pubkey', pubkey).is('deleted_at', null).in('id', batch);
    if (error || !data || data.length !== count) return false;
    const nonces = new Map(data.map((row) => [row.id, row.nonce]));
    for (const note of await db.notes.bulkGet(batch)) {
      if (!note || files.some((id) => referenceBody(note).includes(id))) return false;
      if (!note.syncedNonce && !nonces.has(note.id)) continue;
      if (!note.syncedNonce || nonces.get(note.id) !== note.syncedNonce) return false;
      const base = noteBaseOf(note);
      if (!base) return false;
      const prior = base.b ?? note.body;
      if (fingerprint(prior) !== base.f.body || files.some((id) => prior.includes(id))) return false;
    }
  }
  return writes === notesWriteCount();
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
  if (sweepInFlight) return 0;
  sweepInFlight = true;

  try {
    const queued = await db.blobGC.toArray();
    if (!queued.length) return 0;
    // Grace delays removal only. Reasserting a restored file's pending row
    // can leave it exposed to the nightly purge for the whole grace period.
    const referenced = await findRefsAnywhere(queued.map((e) => e.uuid));
    await cancelRestoredFiles(imageStore, [...referenced]);
    const pending = queued.filter((e) => !referenced.has(e.uuid));
    if (!pending.length) return referenced.size;
    const files = pending.map((e) => e.uuid);
    const canInspect = async () => (await waitingCount()) === 0 && canInspectNoteRefs(history.pubkey,
      () => editsExcludeFiles(history.supabase, history.pubkey, files));
    if (!(await canInspect()) || await hasQueuedVersions()) return referenced.size;
    await imageStore.ensurePendingGC(files);
    const cutoff = new Date(Date.now() - BLOB_GC_GRACE_MS).toISOString();
    const entries = pending.filter((e) => e.enqueuedAt <= cutoff);
    if (!entries.length) return referenced.size;

    const uuids = entries.map((e) => e.uuid);
    const activity = currentVersionActivity();
    // A different note's History may still need these files. With no
    // server clock, protect snapshots of every age.
    const serverNow = await readServerNow(history.supabase);
    const versionRefs = await collectVersionBlobRefs(
      history.supabase,
      history.pubkey,
      history.encryptionKey,
      serverNow !== null ? { maxAgeMs: HISTORY_BLOB_RETENTION_MS, nowMs: serverNow } : undefined,
    );
    if (!versionRefs) return referenced.size;
    for (const id of uuids) if (versionRefs.has(id)) referenced.add(id);

    // Still-referenced entries: the deletion is cancelled below, once the
    // server has dropped their pending rows.
    const cancelled = entries.filter((e) => referenced.has(e.uuid));

    // Not referenced: actually remove the Storage objects, grouped by kind.
    // One a version on its way names stays queued for a later pass, and so
    // does everything when a version was saved while the History was read.
    const mayRemove = currentVersionActivity() === activity && !(await hasQueuedVersions());
    const toRemove = mayRemove
      ? entries.filter((e) => !referenced.has(e.uuid) && !heldForVersion(e.uuid))
      : [];
    // A save can restore a reference during the History read or the first
    // store's removal. Any concurrent note write invalidates this scan.
    const recheck = async (ids: string[]): Promise<string[]> => {
      if (!ids.length) return [];
      const writes = notesWriteCount();
      const live = await findRefsAnywhere(ids);
      if (live.size) await cancelRestoredFiles(imageStore, [...live]);
      if (writes !== notesWriteCount() || isServerWriteBlocked()) return [];
      return ids.filter((id) => !live.has(id));
    };
    const imgUuids = await recheck(toRemove.filter((e) => e.kind === 'image').map((e) => e.uuid));

    // Checked again right before each removal: a hold can start or a queued
    // version can enqueue/drain while the reads above or the removal before it were awaited.
    const settled: string[] = [];
    const imgNow = imgUuids.filter((id) => !heldForVersion(id));
    if (imgNow.length > 0 && !(await hasQueuedVersions()) && await canInspect() && currentVersionActivity() === activity) {
      const { removed } = await imageStore.removeRemoteOnly(imgNow);
      settled.push(...removed);
    }
    const attUuids = await recheck(toRemove.filter((e) => e.kind === 'attachment').map((e) => e.uuid));
    const attNow = attUuids.filter((id) => !heldForVersion(id));
    if (attNow.length > 0 && attachmentStore && !(await hasQueuedVersions()) && await canInspect() && currentVersionActivity() === activity) {
      const { removed } = await attachmentStore.removeRemoteOnly(attNow);
      settled.push(...removed);
    }
    // Local rows go before the queue rows: an entry that survives an
    // interruption is settled again next pass, while a pending blob whose
    // entry went first would upload with nothing left to collect it but
    // the orphan reconcile.
    await dropLocalCopies(settled);
    if (settled.length > 0) await db.blobGC.bulkDelete(settled);

    if (settled.length > 0) await imageStore.clearPendingGC(settled).catch(() => false);
    await cancelRestoredFiles(imageStore, cancelled.map((e) => e.uuid));
    return settled.length + referenced.size;
  } finally {
    sweepInFlight = false;
  }
}
