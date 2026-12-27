import type { SupabaseClient } from '@notes/shared';
import { ourBlobBackend, type BlobBackend } from '../blobStore';
import { db, notesWriteCount } from '../db';
import { recalculateQuota } from '../devices';
import type { ImageStore } from '../imageStore';
import { hasQueuedVersions } from '../noteVersions';
import { hasAnyStoredRows, retireLeftNotesCopies, retireOurNotesCopies } from '../ownStorageCleanup';
import { clearCleanupState, dropNotesCopyWeek } from '../ownStorageCleanupState';
import type { StorageRecord } from '../ownStorageRecord';
import { canInspectNoteRefs } from '../unopenedRows';
import { waitingCount } from '../waitingVersions';
import { BLOB_GC_GRACE_MS, bucketSeenKey, currentVersionActivity, dropLocalCopies, findRefsAnywhere, incompleteMirror, firstSeen, heldForVersion, HISTORY_BLOB_RETENTION_MS, LIST_PAGE, RETIRE_AFTER_MS, type PassStore } from './shared';
import { collectVersionBlobRefs } from './versionRefs';

/** Age before the orphan reconcile takes an unreferenced object, by the
 *  server's clock: the queue's 24 hours. It cannot see another device's
 *  unsent note, so a late note can still lose its object; the device that
 *  holds the bytes uploads them again (uploadAgainWhatIsMissing). */
export const RECONCILE_GRACE_MS = BLOB_GC_GRACE_MS;

/** When this device first saw the record `active` (our copies' week) or `left` (the storage's), with the record's version. */
const ourCopiesKey = (pubkey: string) => `ourCopiesSince:${pubkey}`;
const theirCopiesKey = (pubkey: string) => `theirCopiesSince:${pubkey}`;
/** T5 for the store a move left behind: ours after a move in, the person's after a move back. */
const behindSeenKey = (pubkey: string, ours: boolean) => `${ours ? 'ourCopiesSeen' : 'theirCopiesSeen'}:${pubkey}`;
const dropKeys = (keys: string[]) => Promise.all(keys.map((k) => db.kv.delete(k)));

type RecordHere = { record: StorageRecord; nonce: string };

/** This device's choice has not caught up with the record: it is looked up again, and the pass stops. */
async function notCaughtUp(pubkey: string): Promise<false> {
  (await import('../ownStorageUse')).resetOwnStorage(pubkey);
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
    import('../ownStorageRecord'), import('../keyRing'), import('../keyRingStore'),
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
async function weekFrom(key: string, nonce: string, serverNow: number, moved: () => boolean): Promise<number> {
  let at = NaN;
  try {
    const v: unknown = JSON.parse(String((await db.kv.get(key))?.value ?? 'null'));
    if (v && typeof v === 'object' && (v as { nonce?: unknown }).nonce === nonce) at = Number((v as { at?: unknown }).at);
  } catch {
    // Unreadable: the week starts now.
  }
  if (Number.isFinite(at) && at <= serverNow) return at;
  if (!moved()) await db.kv.put({ key, value: JSON.stringify({ at: serverNow, nonce }) });
  return serverNow;
}

/**
 * Recheck the store before purging device data or retiring leftover copies.
 * Only an active record supplies a sweep nonce.
 */
export async function ownStorageUpkeep(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
  imageStore: ImageStore,
  pass: PassStore,
  serverNow: number,
  sessionMoved: () => boolean,
): Promise<boolean | string> {
  if (sessionMoved()) return false;
  if (!pass.own) await db.kv.delete(bucketSeenKey(pubkey));
  const here = await readRecordHere(supabase, pubkey, encryptionKey);
  if (sessionMoved()) return false;
  if (here === 'failed' || here === 'unreadable') return !pass.own;
  if (here === null) {
    await dropKeys([ourCopiesKey(pubkey), theirCopiesKey(pubkey), behindSeenKey(pubkey, true), behindSeenKey(pubkey, false)]);
    if (!sessionMoved()) await clearCleanupState();
    return pass.own ? notCaughtUp(pubkey) : true;
  }
  if (here.record.state === 'moving' || here.record.state === 'leaving') await clearCleanupState();
  const inBucket = here.record.state === 'active' || here.record.state === 'leaving';
  if (inBucket !== pass.own) return notCaughtUp(pubkey);
  if (pass.own && (pass.recordNonce || pass.notes === 'storage') && pass.recordNonce !== here.nonce) return notCaughtUp(pubkey);
  // The server purge leaves an account with a record out (migration 0186).
  if (!(await purgeDuePending(supabase, pubkey, encryptionKey, imageStore, pass, serverNow, sessionMoved))) return false;
  if (pass.own && here.record.state === 'active' && pass.backend.cleanupParts && await pass.same()) {
    await pass.backend.cleanupParts('expired', () => {
      if (sessionMoved()) throw new Error('Storage changed');
    }, serverNow).catch(() => null);
  }
  await retireCopies(supabase, pubkey, encryptionKey, here, pass, serverNow, sessionMoved);
  return here.record.state === 'active' && pass.recordNonce ? pass.recordNonce : true;
}

/**
 * Retire the copies a move left behind (own-storage.md 4.5): ours after a
 * move in (`active`), the person's storage's after a move back (`left`). Both
 * stores are fixed for the pass, never the chooser, so a mid-pass choice
 * change cannot aim a removal at the store in use.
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
  if (sessionMoved()) return;
  const state = here.record.state;
  if (state !== 'active' && state !== 'left') {
    await dropKeys([ourCopiesKey(pubkey), theirCopiesKey(pubkey), behindSeenKey(pubkey, true), behindSeenKey(pubkey, false)]);
    return;
  }
  const active = state === 'active';
  await dropKeys(active ? [theirCopiesKey(pubkey), behindSeenKey(pubkey, false)] : [ourCopiesKey(pubkey), behindSeenKey(pubkey, true)]);
  if (sessionMoved()) return;
  if (!active) await dropNotesCopyWeek();
  const since = await weekFrom(active ? ourCopiesKey(pubkey) : theirCopiesKey(pubkey), here.nonce, serverNow, sessionMoved);
  if (sessionMoved()) return;
  const [{ bucketFor, resetOwnStorage }, { listAll, moveRun, removeHeld }, { readRecordRow, removeRecord }] = await Promise.all([
        import('../ownStorageUse'), import('../ownStorageMove'), import('../ownStorageRecord'),
      ]);
  const sameRecord = async () => (await readRecordRow(supabase, pubkey).catch(() => undefined))?.nonce === here.nonce;
  const step3Notes = here.record.notes === 'storage';
  const canDeleteStep3 = async () =>
    !(await hasQueuedVersions()) &&
    (await waitingCount()) === 0 && canInspectNoteRefs(pubkey);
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
          recordNonce: here.nonce,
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
  const seen = await firstSeen(behindSeenKey(pubkey, active), behindList.map((e) => e.uuid), serverNow, sessionMoved);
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
  for (const uuid of unnamed) if (heldForVersion(uuid)) unnamed.delete(uuid);
  const removed = await removeHeld(behind, inUse, unnamed, sessionMoved, async () => (await sameRecord()) && canInspectNoteRefs(pubkey));
  if (removed === null) return;
  if (active) {
    // Our server counts the account's usage again.
    if (removed > 0) await recalculateQuota(supabase);
    return;
  }
  const rest = await listAll(behind);
  if (!rest || rest.length > 0 || sessionMoved()) return;
  if (behind.cleanupParts) {
    if (!(await sameRecord())) return;
    const left = await behind.cleanupParts('expired', () => {
      if (sessionMoved()) throw new Error('Storage changed');
    }, serverNow).catch(() => null);
    if (left !== 0 || sessionMoved()) return;
  }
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
    if (!sessionMoved()) await clearCleanupState();
  }
  // The next lookup finds no record and drops this device's pin and secret (rule 10, dropStalePin).
  resetOwnStorage(pubkey);
}

/** The age at which purge-pending-blobs takes a queued deletion (`MIN_ROW_AGE_MS`, 120 hours). */
const SERVER_PURGE_AGE_MS = 120 * 60 * 60 * 1000;

/**
 * The device purge for an account with a key record (own-storage.md, 5),
 * which the server purge leaves out (migration 0186). Queued deletions older
 * than its age, not queued here, that no note, unconfirmed delete or History
 * version names leave the pass's store. False means stop the pass.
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
  if (await incompleteMirror() || await hasQueuedVersions()) return false;
  const writes = notesWriteCount();
  const restored = await findRefsAnywhere(candidates);
  if (writes !== notesWriteCount() || currentVersionActivity() !== activity || sessionMoved()) return false;
  candidates = candidates.filter((uuid) => !restored.has(uuid) && !heldForVersion(uuid));
  if (candidates.length === 0) return true;
  if (!(await pass.same()) || !(await canInspectNoteRefs(pubkey)) || sessionMoved()) return false;
  const { removed } = await pass.backend.remove(candidates);
  if (removed.length > 0) {
    await dropLocalCopies(removed);
    // A row left behind names an object already gone: the next pass takes it again.
    await imageStore.clearPendingGC(removed).catch(() => false);
  }
  return true;
}
