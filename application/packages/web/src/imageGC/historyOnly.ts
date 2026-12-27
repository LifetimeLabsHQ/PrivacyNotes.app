import type { SupabaseClient } from '@notes/shared';
import { blobBackend, type BlobEntry } from '../blobStore';
import { db, notesWriteCount } from '../db';
import { isDemoMode } from '../demo';
import { fetchQuotaUsage, recalculateQuota } from '../devices';
import type { ImageStore } from '../imageStore';
import { isLocalTruthOnly } from '../localOnly';
import { hasQueuedVersions } from '../noteVersions';
import { isServerWriteBlocked } from '../syncPause';
import { currentVersionActivity, incompleteMirror, LIST_PAGE, dropLocalCopies, findRefsAnywhere, heldForVersion, listBucket } from './shared';
import { collectVersionBlobRefs } from './versionRefs';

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
  // History stops holding.
  // A store not there yet (null) cannot tell, so nothing is listed.
  if (imageStore === null || (await imageStore?.inOwnStorage())) return null;
  return withHistoryOnlyBlobs(supabase, pubkey, 'inspectHistoryOnlyBlobs', async (objects, sessionMoved) => {
    if (objects.length === 0) return { count: 0, bytes: 0, uuids: [] };

    const queued = new Set((await db.blobGC.toArray()).map((e) => e.uuid));
    const checkIds = objects.map((o) => o.uuid).filter((id) => !queued.has(id) && !heldForVersion(id));
    const referenced = await findRefsAnywhere(checkIds);
    const unreferenced = objects.filter((o) => !queued.has(o.uuid) && !heldForVersion(o.uuid) && !referenced.has(o.uuid));
    if (unreferenced.length === 0) return { count: 0, bytes: 0, uuids: [] };

    // Read ALL Note History snapshots (no age limit) so both <7d grace blobs
    // and older snapshots waiting for the next daily reconcile appear here.
    const versionRefs = await collectVersionBlobRefs(supabase, pubkey, encryptionKey);
    if (!versionRefs || sessionMoved()) return null;

    const held = unreferenced.filter((o) => versionRefs.has(o.uuid));
    return {
      count: held.length,
      bytes: held.reduce((sum, o) => sum + (o.size ?? 0), 0),
      uuids: held.map((o) => o.uuid),
    };
  });
}

async function withHistoryOnlyBlobs<T>(
  supabase: SupabaseClient,
  pubkey: string,
  action: 'inspectHistoryOnlyBlobs' | 'clearHistoryOnlyBlobs',
  run: (objects: BlobEntry[], sessionMoved: () => boolean, localLive: number) => Promise<T | null>,
): Promise<T | null> {
  let sessionMoved = false;
  const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
    if (session?.user?.app_metadata?.pubkey !== pubkey) sessionMoved = true;
  });
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    if (sessionData.session?.user?.app_metadata?.pubkey !== pubkey) return null;
    if ((await db.notes.where('dirty').anyOf(1, 2).count()) > 0) return null;
    if (await incompleteMirror() || await hasQueuedVersions()) return null;
    if (!await recalculateQuota(supabase)) return null;
    const usage = await fetchQuotaUsage(supabase);
    const localLive = await db.notes.where('deleted').equals(0).count();
    if (localLive !== usage.noteCount) return null;

    const objects = await listBucket(blobBackend(supabase, pubkey));
    if (!objects) return null;
    return await run(objects, () => sessionMoved, localLive);
  } catch (err) {
    console.warn(`[imageGC] ${action} failed:`, err);
    return null;
  } finally {
    subscription.unsubscribe();
  }
}

// A peer can restore a file into an existing note without moving the
// account count. Match every live generation before honoring Clear.
async function sameNoteVersions(supabase: SupabaseClient, pubkey: string, expected: number): Promise<boolean> {
  let seen = 0;
  let after = '';
  for (;;) {
    let q = supabase.from('notes').select('id, nonce').eq('user_pubkey', pubkey)
      .is('deleted_at', null).order('id', { ascending: true }).limit(LIST_PAGE);
    if (after) q = q.gt('id', after);
    const { data, error } = await q;
    if (error || !data || seen + data.length > expected) return false;
    const rows = data as Array<{ id: string; nonce: string }>;
    const local = await db.notes.bulkGet(rows.map((r) => r.id));
    for (const [i, row] of rows.entries()) {
      const note = local[i];
      if (!note || note.deleted || note.dirty || !row.nonce || note.syncedNonce !== row.nonce || row.id <= after) return false;
      after = row.id;
    }
    seen += rows.length;
    if (rows.length < LIST_PAGE) return seen === expected;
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
): Promise<{ removedCount: number; removedBytes: number; failed?: string[] } | null> {
  if (targetUuids.length === 0) return { removedCount: 0, removedBytes: 0 };
  if (isDemoMode() || isLocalTruthOnly() || isServerWriteBlocked() || navigator.onLine === false) return null;
  // Not in a person's own storage (as above): the store would delete these there.
  if (await imageStore.inOwnStorage()) return null;
  return withHistoryOnlyBlobs(supabase, pubkey, 'clearHistoryOnlyBlobs', async (objects, sessionMoved, localLive) => {
    const sizeByUuid = new Map(objects.map((o) => [o.uuid, o.size ?? 0]));

    const queued = new Set((await db.blobGC.toArray()).map((e) => e.uuid));
    const uniqueTargets = [...new Set(targetUuids)].filter(
      (id) => sizeByUuid.has(id) && !queued.has(id) && !heldForVersion(id),
    );
    if (uniqueTargets.length === 0) return { removedCount: 0, removedBytes: 0 };

    const activity = currentVersionActivity();
    const writes = notesWriteCount();
    // Only delete blobs that are genuinely unreferenced by every note/stash
    // AND confirmed to be held by Note History (never a fresh in-flight upload).
    const versionRefs = await collectVersionBlobRefs(supabase, pubkey, encryptionKey);
    if (!versionRefs) return null;
    if (!await sameNoteVersions(supabase, pubkey, localLive)) return null;
    if (await incompleteMirror() || await hasQueuedVersions() || await imageStore.inOwnStorage()) return null;
    const referenced = await findRefsAnywhere(uniqueTargets);
    if (writes !== notesWriteCount() || activity !== currentVersionActivity() || isServerWriteBlocked()) return null;
    const safe = uniqueTargets.filter((id) => versionRefs.has(id) && !referenced.has(id) && !heldForVersion(id));
    if (safe.length === 0 || sessionMoved()) return { removedCount: 0, removedBytes: 0 };

    const { removed, failed } = await imageStore.removeRemoteOnly(safe);
    if (removed.length > 0) {
      await dropLocalCopies(removed);
      await imageStore.clearPendingGC(removed).catch(() => false);
      await recalculateQuota(supabase);
    }
    const removedBytes = removed.reduce((sum, id) => sum + (sizeByUuid.get(id) ?? 0), 0);
    return { removedCount: removed.length, removedBytes, ...(failed.length ? { failed } : {}) };
  });
}
