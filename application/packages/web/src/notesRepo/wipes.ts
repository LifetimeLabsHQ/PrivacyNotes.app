import type { SupabaseClient } from '@notes/shared';
import { db, IDENTITY_BINDING_KEY, KEY_RING_CACHE_KEY, QUICK_NOTE_INBOX_KEY } from '../db';
import { clearFaviconCache } from '../faviconQueue';
import { resetPulledClean } from '../pullState';
import { hasMedia, stripMediaReferencesTo } from '../imageProcessing';
import { storedHoldIds } from '../massDelete';
import { UNOPENED_ROWS_KEY, unopenedRowIds } from '../unopenedRows';
// Step 3's list of versions that wait on the person's storage: every use behind the literal.
import { clearWaiting } from '../waitingVersions';
import { clearHistoryBlobRefs } from '../historyBlobRefs';
import { clearLastNotesSyncMode, clearVersionListState, readLastNotesSyncMode } from '../ownStorageVersionListState';
import { clearCleanupState } from '../ownStorageCleanupState';
import { clearRestoreRecord } from '../ownStorageRestoreState';
import { isDemoMode } from '../demo';
import { LOCAL_ONLY_OWNER_KEY, NEVER_SYNCED_OWNER_KEY } from '../localOnly';
import { BRIDGE_LOG_KEY, BRIDGE_REVS_KEY, BRIDGE_SETTINGS_KEY } from '../bridge/bridgeKeys';
import { nextStamp } from './writeCore';
import { HEALTH_SYNC_DELETED_IDS_KEY } from './healthSync';

/** The `db.kv` records of one account that each wipe deletes, by the module
 *  that writes them. The owner mirror, the phrase wrap key and the sweep stamp
 *  belong to the install and stay. A test holds each
 *  name to its module's constant. */
const ACCOUNT_KV_KEYS = [
  'trashSeenAt', // trashPurge.ts
  'imageSizesByUuid', // imageStore.ts
  'pullRetryIds', // sync.ts
  'unsyncedDeletes', // unsyncedDeletes.ts
  'pullCursorEpoch', // sync.ts
  'reencryptPassDone', // reencryptPass.ts
  'reencryptFilesDone', // reencryptPass.ts
  'atRestResealedEpoch', // localSweep.ts
  HEALTH_SYNC_DELETED_IDS_KEY, // notesRepo.ts
  LOCAL_ONLY_OWNER_KEY, // localOnly.ts
  NEVER_SYNCED_OWNER_KEY, // localOnly.ts
  BRIDGE_SETTINGS_KEY, // bridge/bridgeStore.ts
  BRIDGE_LOG_KEY, // bridge/bridgeStore.ts
  BRIDGE_REVS_KEY, // bridge/bridgeStore.ts
];

/**
 * Abort the large uploads this device began and did not finish, for a
 * sign-out that is about to forget their resume rows (`clearLocalDatabase`
 * clears `db.multipartUploads`): a storage with no lifecycle rule keeps the
 * parts of an upload nobody aborts, and no listing of the app names them
 * again. Run while the account's storage is still known, before the sign-out
 * forgets it. Best effort: it never throws, never waits past `ms`, and makes
 * no request when no upload is open. The rows stay for the wipe.
 */
export async function abortOpenUploads(supabase: SupabaseClient, pubkey: string, ms: number): Promise<void> {
  if (isDemoMode()) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const work = (async () => {
    const rows = await db.multipartUploads.toArray();
    if (rows.length === 0) return;
    const mp = (await import('../blobStore')).blobBackend(supabase, pubkey).multipart;
    if (!mp) return;
    await Promise.allSettled(rows.map(async (r) => mp.abort(r.uuid, r.uploadId)));
  })().catch(() => {});
  await Promise.race([work, new Promise<void>((done) => { timer = setTimeout(done, ms); })]);
  clearTimeout(timer);
}

/**
 * Wipe the notes table plus the decrypted blob caches that ride
 * alongside it. Used on sign-out and on pubkey-mismatch sign-in.
 *
 * Clears each table in place rather than calling db.delete() so the
 * Dexie instance stays usable - no reopen, no reload required. The
 * schema and version pointer survive.
 *
 * Cache tables (imageCache, attachmentCache, *Dedup) are wiped
 * because they carry the prior session's blobs and content hashes.
 * The blob bytes seal at rest, and rows written before the seal stay
 * plaintext until the sweep converts them, but either way they are
 * the prior account's data: leaving them also lets
 * processPendingUploads on the next sign-in re-encrypt cached blobs
 * under the new user's key (cross-account leak).
 */
export async function clearLocalDatabase(opts?: { keepUnsyncedNotes?: boolean; chosen?: boolean }): Promise<void> {
  // From here the copy stops holding what the last pull brought, so a restore
  // of our own backup waits for the next one (pullState.ts).
  resetPulledClean();
  // The identity binding record goes with every wipe, a forced one too: one
  // that outlives its account would skip the server question at the next
  // sign-in. Rebuilding it costs one request.
  await db.kv.delete(IDENTITY_BINDING_KEY);
  // The key ring this device kept goes with it: the next sign-in takes it
  // from the server again.
  await db.kv.delete(KEY_RING_CACHE_KEY);
  if (opts?.keepUnsyncedNotes) {
    // Forced sign-outs (device revoked, session expired) preserve rows
    // the server has not confirmed (either dirty value, pending
    // tombstones included): they exist nowhere else, so clearing them is
    // permanent data loss the user never chose. A same-pubkey
    // re-sign-in keeps them (the pubkey-owner check skips the mismatch
    // wipe) and the next sync pushes them; a different user signing in
    // still wipes them via the owner-mismatch path in auth.tsx.
    // Keys-only deletion, deliberately: this wipe runs AFTER sign-out
    // zeroes the local data key, and streaming row VALUES through the
    // seal middleware would throw on any sealed row. Index reads,
    // primaryKeys() and bulkDelete never touch values. Both dirty
    // values are unsynced data (2 = sealed, invisible to old bundles).
    // So are the notes the mass delete guard holds: the server deleted
    // them and the question waits (massDelete.ts), and the notes whose
    // server row this device could not open: this copy may be the only
    // good one left (unopenedRows.ts, beta #203). Their list stays too.
    const allNoteIds = await db.notes.toCollection().primaryKeys();
    // And the notes whose last typing waits in the flush stash: their rows
    // are clean, and the replay at the next sign-in needs them.
    const { stashedNoteIds } = await import('../flushStash');
    const keepNotes = new Set([
      ...(await db.notes.where('dirty').anyOf(1, 2).primaryKeys()),
      ...storedHoldIds(),
      ...(await unopenedRowIds()),
      ...stashedNoteIds(),
    ]);
    // Own storage step 3
    // : a device whose last pass ran with the account's notes in
    // its own storage keeps EVERY note through a forced sign-out. A clean
    // row here may be the only readable copy of its version: the row our
    // server holds only names an object, and the storage's copy may be gone
    // or out of reach (a move back this device did not see). A forced
    // sign-out has no session to write such a version back with first, as
    // the chosen one does (signOutUpload.ts). The mark of that mode stays
    // with the notes (below), so the first pass after the next sign-in of
    // the same person finds the rows only this device can heal and writes
    // them back (sync.ts, the straggler scan), or pushes them as it does
    // any note; another person's sign-in still wipes all of it. The read is
    // of db.kv, which needs no key, like the lists above.
    // A sign-out the person chose (finished at the next start) already wrote such versions back: it keeps only unsent rows.
    const keepAll = !opts?.chosen ? (await readLastNotesSyncMode().catch(() => null)) === 'storage' : false;
    if (!keepAll) await db.notes.bulkDelete(allNoteIds.filter((id) => !keepNotes.has(id)));
    // Blobs that never reached the server (pendingUpload=1, or 2 when the
    // server refused them for good) are the same class of data: the cache
    // is their only copy. Keep the dedup record AND its cached bytes
    // together - processPendingUploads needs both to finish the upload
    // after the same user signs back in (a dedup row without bytes is
    // deleted as an orphan on init, losing the blob). Everything the
    // server already has is wiped as usual. The dedup tables are never
    // sealed, so value filters are safe THERE; the cache tables are
    // deleted by key for the same reason as the notes above.
    const onlyCopy = (r: { pendingUpload?: number }) => r.pendingUpload === 1 || r.pendingUpload === 2;
    const pendingImg = await db.imageDedup.filter(onlyCopy).toArray();
    const keepImg = new Set(pendingImg.map((r) => r.uuid));
    const imgIds = await db.imageCache.toCollection().primaryKeys();
    await db.imageCache.bulkDelete(imgIds.filter((id) => !keepImg.has(id)));
    await db.imageDedup.filter((r) => !onlyCopy(r)).delete();
    const pendingAtt = await db.attachmentDedup.filter(onlyCopy).toArray();
    const keepAtt = new Set(pendingAtt.map((r) => r.uuid));
    const attIds = await db.attachmentCache.toCollection().primaryKeys();
    await db.attachmentCache.bulkDelete(attIds.filter((id) => !keepAtt.has(id)));
    await db.attachmentDedup.filter((r) => !onlyCopy(r)).delete();
    // The parsed-doc cache holds note bodies (sealed at rest like the
    // notes) and is rebuildable derived data - clear it on every
    // sign-out, kept dirty rows included (they re-cache on next open).
    await db.editorDocCache.clear();
    // Every queue entry is deferred-deletion metadata for a blob already
    // gone from the note body. One that was still waiting to upload keeps
    // its bytes and dedup row through the rule above, so once its queue
    // row is cleared here it uploads after the next sign-in, and if
    // nothing references it by then the orphan reconcile reclaims it with
    // its local rows. Cleared unconditionally like the wipe below.
    await db.blobGC.clear();
    await db.multipartUploads.clear();
    // Favicons are derived, never unsynced user data, so a forced sign-out
    // clears them like any other sign-out.
    await clearFaviconCache();
    await db.kv.bulkDelete(ACCOUNT_KV_KEYS);
    // Step 3: versions that wait on the person's storage are rows our server
    // holds, not unsynced notes, so a forced sign-out takes them too.
    await clearWaiting();
    await clearHistoryBlobRefs();
    await clearVersionListState();
    // Kept with the notes it marks (above): the next sign-in's pass reads it.
    if (!keepAll) await clearLastNotesSyncMode();
    await clearCleanupState();
    // A restore's record goes with every wipe, this one too: its mark then vouches for nothing here (ownStorageRestoreState.ts).
    await clearRestoreRecord();
    return;
  }
  await db.notes.clear();
  await db.kv.delete(UNOPENED_ROWS_KEY);
  await clearWaiting();
  await clearHistoryBlobRefs();
  await clearVersionListState();
  await clearLastNotesSyncMode();
  await clearCleanupState();
  await clearRestoreRecord();
  await db.imageCache.clear();
  await db.imageDedup.clear();
  await db.attachmentCache.clear();
  await db.attachmentDedup.clear();
  await db.blobGC.clear();
  await db.multipartUploads.clear();
  await db.editorDocCache.clear();
  // The day ledger is this account's writing history on this device. A forced
  // sign-out keeps it with the unsynced notes, for the same returning owner.
  await db.dayLedger.clear();
  // History versions still waiting are this account's; a forced sign-out
  // keeps them with the unsynced notes, for the same returning owner.
  await db.versionQueue.clear();
  // The text sync pulls replaced (replacedCopies.ts) is this account's too, and
  // a forced sign-out keeps it the same way: it may be the only copy left.
  await db.replacedCopies.clear();
  // Quick notes the Ninja box kept while the app was locked, and the key it
  // sealed them to. A forced sign-out keeps both, like the unsynced notes;
  // the rows name their account, so another one never adds them.
  await db.quickNotes.clear();
  await db.kv.delete(QUICK_NOTE_INBOX_KEY);
  // Which extension inbox rows this device already applied (`loginedit`).
  // The rows name their account, but nothing of a signed-out account stays.
  await db.appliedInbox.clear();
  // Account kv mirrors (including localOnlyOwner) go after the data tables so
  // an interrupted local-only sign-out still sees the mirror on the next boot.
  await db.kv.bulkDelete(ACCOUNT_KV_KEYS);
  // The favicon cache is a separate IndexedDB, so it is not covered by any
  // db.*.clear() above. It holds a per-domain record derived from the user's
  // links, so it must go on sign-out too. See clearFaviconCache.
  await clearFaviconCache();
}

/**
 * A chosen sign-out destroys every picture and file the server does not hold
 * (the full wipe above takes the blob caches). The notes that point at them
 * have synced, so without this they come back on the next sign-in as entries
 * that can never open. Run before the sign-out's final flush: it removes each
 * such reference, and tombstones a Files entry left with no media at all, so
 * the flush carries the removal to the server. Returns the rows it wrote.
 */
export async function dropReferencesToBlobsOnlyHere(): Promise<number> {
  const onlyHere = (r: { pendingUpload?: number }) => r.pendingUpload === 1 || r.pendingUpload === 2;
  const lost = new Set([
    ...(await db.imageDedup.filter(onlyHere).toArray()).map((r) => r.uuid),
    ...(await db.attachmentDedup.filter(onlyHere).toArray()).map((r) => r.uuid),
  ]);
  if (lost.size === 0) return 0;
  return db.transaction('rw', db.notes, async () => {
    const rows = await db.notes.where('deleted').equals(0).toArray();
    let written = 0;
    for (const n of rows) {
      const body = stripMediaReferencesTo(n.body, lost);
      if (body === n.body) continue;
      const updatedAt = nextStamp(n.updatedAt);
      // A read-only note is edited too: the content it points at is gone
      // whatever the switch says. The person did not make that edit, so the
      // "last edited" date stays.
      if (n.type === 'file' && !hasMedia(body)) {
        await db.notes.update(n.id, { deleted: 1, updatedAt, dirty: 1 });
      } else {
        await db.notes.update(n.id, { body, updatedAt, editedAt: n.editedAt ?? n.updatedAt, dirty: 1 });
      }
      written++;
    }
    return written;
  });
}

/** Count of local rows with unsynced changes (either dirty value),
 * pending tombstones included. Sign-out uses this to decide how hard
 * to try flushing before the wipe. */
export async function countUnsyncedNotes(): Promise<number> {
  const dirty = new Set(await db.notes.where('dirty').anyOf(1, 2).primaryKeys());
  // A note the mass delete guard holds exists nowhere else either.
  const held = await db.notes.where('id').anyOf(storedHoldIds()).primaryKeys();
  return dirty.size + held.filter((id) => !dirty.has(id)).length;
}

/**
 * Nuclear wipe: delete the entire IndexedDB database (all tables -
 * notes, imageCache, imageDedup, attachmentCache, attachmentDedup).
 * Used for account deletion. After this, the Dexie instance is dead
 * and the page must reload.
 */
export async function deleteEntireLocalDatabase(opts?: { keepAutoOpen?: boolean }): Promise<void> {
  resetPulledClean();
  // db.delete() drops the Dexie database only; the favicon cache is its own
  // IndexedDB and would outlive account deletion by up to 90 days without this.
  await clearFaviconCache();
  await db.delete({ disableAutoOpen: !opts?.keepAutoOpen });
}
