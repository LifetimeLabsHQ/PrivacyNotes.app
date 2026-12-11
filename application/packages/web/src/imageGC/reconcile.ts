import type { SupabaseClient } from '@notes/shared';
import { ourBlobBackend } from '../blobStore';
import { db } from '../db';
import { isDemoMode } from '../demo';
import { fetchQuotaUsage, recalculateQuota } from '../devices';
import type { ImageStore } from '../imageStore';
import { isUnsyncedLocalVault } from '../localOnly';
import { hasQueuedVersions } from '../noteVersions';
import { collectLiveStorageRefs, drainPendingStorageGC, sweepStorageFolders, type CleanupContext } from '../ownStorageCleanup';
import { isServerWriteBlocked } from '../syncPause';
import { waitingCount } from '../waitingVersions';
import { ownStorageUpkeep, RECONCILE_GRACE_MS } from './ownStorageUpkeep';
import { bucketSeenKey, currentVersionActivity, dropLocalCopies, findRefsAnywhere, firstSeen, heldForVersion, HISTORY_BLOB_RETENTION_MS, listBucket, readServerNow, RETIRE_AFTER_MS, uploadAgainWhatIsMissing, uploadAgainWhatThePurgeTook, type PassStore } from './shared';
import { collectVersionBlobRefs } from './versionRefs';

// ── Orphan reconcile ────────────────────────────────────────────────

let reconcileInFlight = false;

/** How often the orphan reconcile is allowed to run. Orphans are a slow leak,
 * not an urgent condition, and the pass costs a recalc, a quota read and a
 * full bucket listing. */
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
  const pass: PassStore | null = await (await import('../ownStorageUse')).storeNow(pubkey, ourBlobBackend(supabase, pubkey));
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
