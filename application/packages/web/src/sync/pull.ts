// Check account ownership and note binding before accepting remote rows.
// A late response must not cross vaults or substitute a different note.
import { decryptNote, base64ToBytes, checkNoteBind } from '@notes/shared';
import { ownsLocalData } from '../authStorage';
import { db } from '../db';
import { callSyncTick, heartbeat, isSyncTickAvailable, type SyncTickOutcome } from '../devices';
import { signedOutSince } from '../liveSignIn';
import { isMfaRefusal, MfaRequiredError } from '../mfaStep';
import { currentKeyEpoch, epochOf, KeyEpochUnknown, openWithRing } from '../keyRing';
import { setSyncProgress } from '../syncingStore';
import { PhraseReplacedError, reportPhraseReplaced } from '../phraseReplaced';
import { SessionUnboundError } from '../sessionUnbound';
import { buildSyncBase, compareStamps, fieldsOfLocal, fieldsOfPayload } from '../noteMerge';
import { markCopiesPinProtected } from '../notesRepo';
import { sameContent } from '../editStamp';
import { carryAlertId } from '../tasks/standaloneSchedule';
import { heldTombstones } from '../massDelete';
import { keepReplacedCopies, type PullReplacement } from '../replacedCopies';
import { recordUnopenedRows } from '../unopenedRows';
import { isUuid } from '../uuid';
import { checkTombstoneSeal } from '../tombstoneSeal';
import { addWaiting, dropWaiting, waitingCount, waitingList } from '../waitingVersions';
import { readLastNotesSyncMode, recordVersionListNotes, type VersionListNoteEntry } from '../ownStorageVersionListState';
import { DeviceRevokedError, SessionExpiredError, isAuthError } from './errors';
import { EPOCH_CURSOR, formatCursor, sentStampOf, type PulledRow, type RemoteRow } from './types';
import { LAST_SYNC_KEY, noteBaseOf, PULL_RETRY_KEY, readRetryIds, recordTouched, RETRY_CHUNK, syncState, type PassCtx } from './state';
import { fromStore, resolveServerModeMismatch } from './ownStorage';
import { sendBackOver, settleTombstones } from './tombstones';

/** Phase 1: fetch the first page of the sweep and render immediately
 * so the user has something to work with within ~1-2 s of login. */
const PHASE1_SIZE = 100;

/** Phase 2: pull the rest in chunks of this size (1000 is PostgREST's
 * default max rows per request, halving round trips on large vaults).
 * No intermediate renders - the UI updates once when phase 2 finishes. */
const PHASE2_CHUNK = 1000;
/** Save an interim pull cursor every N pages during a large clean initial pull
 *  so an interrupted 200k download resumes where it stopped instead of row 0. */
const CHECKPOINT_EVERY_PAGES = 5;

/**
 * Process a batch of remote rows: split into upserts to write
 * locally and tombstone IDs to delete locally. Tombstones override
 * local dirty edits - the server says the note is gone, so the row
 * goes, and applyTombstones keeps an unsynced edit as a new note.
 */
async function processBatch(ctx: PassCtx, rows: RemoteRow[]): Promise<{
  toPut: PulledRow[];
  tombstoneIds: string[];
  /** Rows the base heal takes whatever their stamps, while still clean. */
  healIds: Set<string>;
  /** Rows that did not decrypt: fetched again by id on a later pass. */
  failedIds: string[];
  /** Rows of a key epoch this device holds no key for. */
  heldIds: Set<string>;
  /** Rows that carry the generation this device last synced: its own. */
  echoIds: Set<string>;
  /** Rows older than this device's clean copy and not its own generation:
   *  a rollback, which this device sends its copy back over (applyPage). */
  rollbacks: Array<{ id: string; nonce: string; updatedAt: string }>;
  /** Step 3: rows whose version the person's storage does not hold yet. */
  waitingRows: Array<{ id: string; nonce: string }>;
  /** Step 3: rows in a storage this device cannot reach this pass: the cursor stops before them. */
  pausedIds: Set<string>;
}> {
  const { pubkey, encryptionKey, notesAt, objects, step3, healBases } = ctx.inputs;
  const toPut: PulledRow[] = [];
  const tombstoneIds: string[] = [];
  const healIds = new Set<string>();
  const failedIds: string[] = [];
  const heldIds = new Set<string>();
  const echoIds = new Set<string>();
  const rollbacks: Array<{ id: string; nonce: string; updatedAt: string }> = [];
  const waitingRows: Array<{ id: string; nonce: string }> = [];
  const pausedIds = new Set<string>();
  // Bulk-fetch local copies to avoid N sequential db.notes.get() calls.
  const ids = rows.map((r) => r.id);
  const locals = await db.notes.bulkGet(ids);
  const localMap = new Map(
    locals.filter(Boolean).map((n) => [n!.id, n!])
  );
  // Step 3: the versions this page may open from the person's storage,
  // fetched eight at a time before the rows are read: a live row this
  // device holds no unsynced edit of and does not hold at that version
  // (the base heal reads its own too). Null: not there yet, or no answer.
  const fromStorage = new Map<string, Uint8Array | 'missing' | 'failed'>();
  if (objects && rows.some((r) => r.in_storage === true)) {
    const wanted = rows.filter((r) => {
      if (r.in_storage !== true || r.deleted_at) return false;
      const l = localMap.get(r.id);
      if (l && (l.dirty === 1 || l.dirty === 2)) return false;
      return !(l && l.syncedNonce === r.nonce && !(healBases && noteBaseOf(l) === undefined));
    });
    for (let k = 0; k < wanted.length && !ctx.state.storageDown; k += 8) {
      await Promise.all(wanted.slice(k, k + 8).map(async (r) => {
        const object = step3?.versionObject(r.id, r.nonce) ?? null;
        if (!object || !objects) return void fromStorage.set(r.id, 'missing');
        const got = await fromStore(ctx, () => objects.get(object)).then((b) => b ?? 'missing' as const, () => 'failed' as const);
        fromStorage.set(r.id, got);
      }));
    }
  }
  for (const row of rows) {
    // Tombstone wins over everything - including a local dirty edit.
    // The row goes: bringing it back under its id would be the
    // resurrection bug. An unsynced edit stays as a new note
    // (applyTombstones), because the server kept none of it.
    if (row.deleted_at) {
      tombstoneIds.push(row.id);
      if (row.changed_at) ctx.state.passTombstoneStamps.set(row.id, row.changed_at);
      ctx.state.passSeals.set(row.id, checkTombstoneSeal(row.delete_seal, pubkey, row.id, encryptionKey, Date.parse(row.changed_at)));
      continue;
    }
    const local = localMap.get(row.id);
    if ((row.in_storage === true) && notesAt.where === 'server') {
      const realMode = await resolveServerModeMismatch(ctx);
      if (realMode.where !== 'server') {
        if (!row.ciphertext) {
          healIds.delete(row.id);
          pausedIds.add(row.id);
          continue;
        }
      } else if (!row.ciphertext) {
        healIds.delete(row.id);
        if (local && local.dirty === 0 && local.deleted === 0 && local.syncedNonce === row.nonce) {
          ctx.state.stragglerHeals.set(row.id, { id: row.id, nonce: row.nonce, updatedAt: row.updated_at });
        } else {
          waitingRows.push({ id: row.id, nonce: row.nonce });
          ctx.state.serverWaitingAdded = true;
        }
        continue;
      }
    }
    if (local?.syncedNonce === row.nonce) echoIds.add(row.id);
    // Both dirty values win over a pull: 1 is a plaintext-era unsynced
    // edit, 2 is a sealed unsynced edit (the value old bundles cannot
    // see).
    if (local && (local.dirty === 1 || local.dirty === 2)) continue;
    const heal = healBases && local !== undefined && noteBaseOf(local) === undefined;
    // A row older than the clean copy here is skipped, as before, unless it
    // may be a rollback: then it is opened first, so its binding decides.
    // This device's own generation is never one.
    // In the form the server holds, so a stamp with no zone is not read as
    // this device's local time.
    const older = local !== undefined && compareStamps(sentStampOf(local), row.updated_at) > 0;
    if (heal) healIds.add(row.id);
    else if (older && local.syncedNonce === row.nonce) continue;
    // Equal stamps: our own pushed generation echoing back carries the nonce
    // recorded at push time, so it is skipped. A different nonce under an
    // equal stamp is another device's write that kept its stamp (the derived-
    // title commit): apply it, or the sides diverge silently. Rows with no
    // recorded nonce stay skipped outside the base heal; applying them would
    // re-write the whole vault on every cursor heal.
    if (
      !heal &&
      local &&
      compareStamps(sentStampOf(local), row.updated_at) === 0 &&
      (local.syncedNonce == null || local.syncedNonce === row.nonce)
    ) continue;
    try {
      let ct: Uint8Array;
      if (row.in_storage === true) {
        // Step 3: the object its nonce names, or in our copy's week our
        // ciphertext of the same version when the storage does not hold it
        // yet. With no storage this pass and no copy, the pull of such rows
        // pauses: the cursor stops before it (sync-protocol.md section 9).
        if (!objects && !row.ciphertext) {
          healIds.delete(row.id);
          pausedIds.add(row.id);
          continue;
        }
        const got = fromStorage.get(row.id);
        const bytes = got instanceof Uint8Array ? got : (row.ciphertext ? base64ToBytes(row.ciphertext) : null);
        if (!bytes) {
          healIds.delete(row.id);
          // A version the storage does not hold yet, or one object it did
          // not answer for, waits; this copy stays as it is and the cursor
          // moves on (waitingVersions.ts). A storage down for this pass
          // pauses the row instead, as one that cannot be reached at all.
          if (got === 'missing' || (got === 'failed' && !ctx.state.storageDown)) waitingRows.push({ id: row.id, nonce: row.nonce });
          else pausedIds.add(row.id);
          continue;
        }
        ct = bytes;
      } else {
        ct = base64ToBytes(row.ciphertext ?? '');
      }
      const nonce = base64ToBytes(row.nonce);
      const decrypted = openWithRing('sync', encryptionKey, (key) => decryptNote(ct, nonce, key), epochOf(row.key_epoch), Date.parse(row.changed_at));
      const verdict = checkNoteBind(decrypted.bind, { id: row.id, kind: 'note', updatedAt: row.updated_at }, row.changed_at);
      // A payload written for another row, table or stamp is handled as a
      // row that does not open: nothing here changes, and the row goes on
      // the retry list and the list of notes this device cannot open.
      if (verdict === 'moved') {
        healIds.delete(row.id);
        failedIds.push(row.id);
        console.error('[sync] payload bound to another row for', row.id);
        ctx.inputs.reportFault({ step: 'pull', code: 'bind' });
        continue;
      }
      if (older && !(heal && (verdict === 'legacy' || local.syncedNonce === row.nonce))) {
        healIds.delete(row.id);
        if (local.syncedNonce !== row.nonce) rollbacks.push({ id: row.id, nonce: row.nonce, updatedAt: row.updated_at });
        continue;
      }
      const pulled = fieldsOfPayload(decrypted, local?.archived === 1);
      // A writer that predates Archive dropped the flag this device holds.
      // Keeping it here is not enough: a device without the row, or one on
      // the first Archive release, would still read the server copy as
      // unarchived. The row goes back dirty, so this pass's push restates
      // the flag over the generation just pulled.
      const restate = decrypted.archived === undefined && pulled.archived;
      // Without a row of its own (or one already unsure), this device has
      // no flag to keep: it marks the flag unknown, and its writes leave it
      // out rather than state "not archived" over the device that holds it.
      const archiveUnknown = decrypted.archived === undefined && !pulled.archived && (!local || local.archivedUnknown === 1);
      // The "last edited" date is the payload's. A payload without one came
      // from a version before the field, which rebuilds the payload without
      // it: when that write left the content as this device holds it, the
      // date this device holds stands, and otherwise the row's stamp, the
      // time of that write, reads as the date (editedAtOf). Read, never
      // restated: a restate would push every pulled note again on a heal.
      const editedAt =
        decrypted.editedAt ??
        (local && sameContent(fieldsOfLocal(local), pulled) ? (local.editedAt ?? local.updatedAt) : undefined);
      const nextRow: PulledRow = {
        id: row.id,
        title: decrypted.title,
        body: decrypted.body,
        tags: decrypted.tags,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        dirty: restate ? 1 : 0,
        deleted: 0,
        trashed: decrypted.trashed ? 1 : 0,
        starred: decrypted.starred ? 1 : 0,
        // locked / pinProtected / type are optional on DecryptedNote -
        // older encrypted blobs predate them. Missing = false / 'note'.
        locked: decrypted.locked ? 1 : 0,
        pinProtected: decrypted.pinProtected ? 1 : 0,
        type: decrypted.type ?? 'note',
        trackers: decrypted.trackers,
        folderId: decrypted.folderId ?? null,
        archived: pulled.archived ? 1 : 0,
        ...(archiveUnknown ? { archivedUnknown: 1 as const } : {}),
        ...(editedAt ? { editedAt } : {}),
        syncedNonce: row.nonce,
        // The version this device now holds is the server's: the base
        // any later conflict on this row merges against.
        syncBase: buildSyncBase(pulled, row.nonce, row.updated_at, row.created_at),
      };
      carryAlertId(nextRow, local);
      toPut.push(nextRow);
    } catch (err) {
      healIds.delete(row.id);
      if (err instanceof KeyEpochUnknown) {
        heldIds.add(row.id);
        console.warn('[sync] row of a key epoch this device does not hold yet:', row.id);
        continue;
      }
      failedIds.push(row.id);
      console.error('[sync] decrypt failed for', row.id, err);
      ctx.inputs.reportFault({ step: 'pull', code: 'decrypt' });
    }
  }
  return { toPut, tombstoneIds, healIds, failedIds, heldIds, echoIds, rollbacks, waitingRows, pausedIds };
}

// ── 1. PULL (two-phase ascending sweep) ─────────────────────────
// Phase 1: apply the first page (PHASE1_SIZE rows) and render it
// immediately so the user sees content within ~1-2 s.  Phase 2:
// sweep the rest in PHASE2_CHUNK-row pages with NO intermediate
// renders - the UI updates exactly once when phase 2 finishes.
// Result: two total re-renders regardless of vault size.
export async function pullPass(ctx: PassCtx): Promise<void> {
  const { supabase, pubkey, deviceId, onBatch, opts, generation, signedInAt, cursorEpochMoved, notesAt } = ctx.inputs;
  const ownsNow = () => generation === syncState.syncGeneration && !syncState.deletingAccount &&
    ownsLocalData(pubkey) && !signedOutSince(signedInAt);
  // Ascending keyset sweep over `changed_at` (migrations 0065 + 0066): a
  // concurrent push cannot hide a row, and the id tiebreak covers bulk writes.
  /**
   * One page, oldest first. The owner equality is not redundant with RLS: a
   * literal gives the planner real statistics for the index. It widens nothing.
   */
  const pullPage = (afterAt: string, afterId: string | null, limit: number) => {
    const base = supabase.from('notes').select('*').eq('user_pubkey', pubkey);
    const filtered = afterId === null
      ? base.gt('changed_at', afterAt)
      : base.or(
          `changed_at.gt.${afterAt},and(changed_at.eq.${afterAt},id.gt.${afterId})`,
        );
    return filtered
      .order('changed_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(limit);
  };

  const handleHeartbeatVerdict = (verdict: boolean | 'phrase_replaced' | 'mfa_required' | 'session_unbound') => {
    if (!verdict) throw new DeviceRevokedError();
    // The account changed its phrase and this device holds an earlier one
    // (heartbeat() reported it): no pulled row is processed and nothing is
    // written. Every unsynced edit stays for the pass after the new phrase.
    if (verdict === 'phrase_replaced') throw new PhraseReplacedError('retired');
    // The 2FA gate refused the heartbeat. A quiet pull touches no row and is
    // never refused, so the pass stops here, as on a refused read: the sync
    // catch asks whether the account replaced its phrase, then for a code.
    if (verdict === 'mfa_required') throw new MfaRequiredError();
    // A session with no device binding past its grace: the sync catch
    // registers this device again (sessionUnbound.ts).
    if (verdict === 'session_unbound') throw new SessionUnboundError();
  };

  const handleTickOutcome = (outcome: SyncTickOutcome): boolean => {
    if (outcome.kind === 'revoked') throw new DeviceRevokedError();
    if (outcome.kind === 'phrase_replaced') {
      if (generation === syncState.syncGeneration && ownsLocalData(pubkey) && !signedOutSince(signedInAt)) {
        reportPhraseReplaced('heartbeat');
      }
      throw new PhraseReplacedError('retired');
    }
    if (outcome.kind === 'mfa_required') throw new MfaRequiredError();
    if (outcome.kind === 'session_unbound') throw new SessionUnboundError();
    if (outcome.kind === 'session_expired') throw new SessionExpiredError();
    return outcome.kind === 'ok';
  };

  // Unified sync_tick (migration 0192) replaces device_heartbeat in syncInner.
  // With a valid compound cursor and no pending heals, retries, held
  // tombstones or step-3 holds, a clean tick (`notes_changed === false`) skips
  // the notes SELECT; Phase 2 PUSH still runs for dirty rows. Otherwise it runs
  // in parallel with the phase 1 pull. A tick error fails open to heartbeat()
  // + pullPage() for this pass.
  const retryIds = readRetryIds((await db.kv.get(PULL_RETRY_KEY))?.value);
  const step3Hold = notesAt.where !== 'server' || ctx.state.waitingAtStart.size > 0 || (await readLastNotesSyncMode()) === 'storage';
  const tickCanSkipPull =
    ctx.state.cursorAt > EPOCH_CURSOR &&
    ctx.state.cursorId !== null &&
    isUuid(ctx.state.cursorId) &&
    !cursorEpochMoved &&
    ctx.state.healFlagsPending.length === 0 &&
    retryIds.length === 0 &&
    heldTombstones(pubkey).length === 0 &&
    !step3Hold;

  let skipPull = false;
  let phase1Promise: Promise<Awaited<ReturnType<typeof pullPage>>> | null = null;

  if (isSyncTickAvailable() && tickCanSkipPull) {
    const outcome = await callSyncTick(supabase, pubkey, deviceId, {
      notesAt: ctx.state.cursorAt,
      notesId: ctx.state.cursorId,
      wantCustodial: opts?.wantCustodial === true,
    });
    if (handleTickOutcome(outcome) && outcome.kind === 'ok') {
      if (outcome.data.notes_changed === false) {
        skipPull = true;
      } else {
        phase1Promise = Promise.resolve(pullPage(ctx.state.cursorAt, ctx.state.cursorId, PHASE1_SIZE));
      }
    } else {
      const heartbeatPromise = heartbeat(supabase, deviceId, opts?.forceHeartbeat === true, pubkey);
      phase1Promise = Promise.resolve(pullPage(ctx.state.cursorAt, ctx.state.cursorId, PHASE1_SIZE));
      try {
        handleHeartbeatVerdict(await heartbeatPromise);
      } catch (err) {
        void phase1Promise.catch(() => {});
        throw err;
      }
    }
  } else if (isSyncTickAvailable()) {
    const tickPromise = callSyncTick(supabase, pubkey, deviceId, {
      notesAt: null,
      notesId: null,
      wantCustodial: opts?.wantCustodial === true,
    });
    phase1Promise = Promise.resolve(pullPage(ctx.state.cursorAt, ctx.state.cursorId, PHASE1_SIZE));
    try {
      const outcome = await tickPromise;
      if (!handleTickOutcome(outcome)) {
        handleHeartbeatVerdict(await heartbeat(supabase, deviceId, opts?.forceHeartbeat === true, pubkey));
      }
    } catch (err) {
      void phase1Promise.catch(() => {});
      throw err;
    }
  } else {
    const heartbeatPromise = heartbeat(supabase, deviceId, opts?.forceHeartbeat === true, pubkey);
    phase1Promise = Promise.resolve(pullPage(ctx.state.cursorAt, ctx.state.cursorId, PHASE1_SIZE));
    try {
      handleHeartbeatVerdict(await heartbeatPromise);
    } catch (err) {
      void phase1Promise.catch(() => {});
      throw err;
    }
  }

  if (!skipPull && phase1Promise) {
  const { data: phase1, error: p1Err, status: p1Status } = await phase1Promise;

  if (p1Err) {
    ctx.inputs.reportFault({ step: 'pull', status: p1Status, code: p1Err.code || undefined });
    if (isMfaRefusal(p1Err)) throw new MfaRequiredError();
    if (isAuthError(p1Err)) throw new SessionExpiredError();
    console.error('[sync] phase 1 pull failed:', p1Err);
    ctx.state.batchHadError = true;
  } else {
    /**
     * Apply one page and step the keyset to its last row. The cursor persists
     * only after a clean sweep, so a failed page re-reads from the last saved
     * cursor. Rows skipped on purpose (local dirty edit, newer local copy)
     * still count as applied, or the cursor would strand on them.
     */
    const applyPage = async (rows: RemoteRow[], moveCursor = true) => {
      // A wipe can finish during decryption or the transaction's read.
      // Recheck before applying the page (scenarios-pull-guards.test.ts).
      if (!ownsNow()) return;
      if (moveCursor) for (const r of rows) ctx.state.sweptIds.add(r.id);
      const { toPut, tombstoneIds, healIds, failedIds, heldIds, echoIds, rollbacks, waitingRows, pausedIds } = await processBatch(ctx, rows);
      // Step 3: what waits on the person's storage now, and what waits no
      // more: a row that opened, carries this device's own version, became
      // a tombstone, did not open (damage, as today) or is of an epoch
      // this device holds no key for (the retry list's).
      if (!ownsNow()) return;
      await addWaiting(waitingRows, ownsNow);
      if (!ownsNow()) return;
      await dropWaiting([...toPut.map((n) => n.id), ...echoIds, ...tombstoneIds, ...failedIds, ...heldIds], ownsNow);
      for (const row of rows) ctx.state.decryptFailed.delete(row.id);
      for (const id of failedIds) ctx.state.decryptFailed.add(id);
      // A row that does not open leaves this device's copy as it is, and
      // goes on the list a later screen reads (unopenedRows.ts); one that
      // opens, carries this device's own generation again or is a
      // tombstone leaves it.
      const failedSet = new Set(failedIds);
      if (!ownsNow()) return;
      await recordUnopenedRows({
        failed: rows.filter((r) => failedSet.has(r.id)).map((r) => ({ id: r.id, nonce: r.nonce })),
        settled: [...toPut.map((n) => n.id), ...echoIds, ...tombstoneIds],
      }, undefined, ownsNow);
      // A held row fetched by id stays on the retry list; one met by the
      // sweep stops the cursor below.
      if (!moveCursor) for (const id of heldIds) ctx.state.decryptFailed.add(id);
      if (toPut.length > 0 || tombstoneIds.length > 0) {
        // Re-check inside one transaction: an autosave can land between
        // processBatch's bulkGet snapshot and this write, and a blind put would
        // erase fresh keystrokes and mark the row clean, so the edit never
        // pushes. The push side has the same guard (recordPushed's timestamp
        // check). Tombstones wait for the sweep's end (settleTombstones below).
        // Roll back pruning and note replacement together if a wipe overtakes either.
        const canceled = new Error('Pull canceled');
        const check = () => { if (!ownsNow()) throw canceled; };
        await db.transaction('rw', db.notes, db.replacedCopies, async () => {
          const current = await db.notes.bulkGet(toPut.map((n) => n.id));
          const safe = toPut.filter((n, i) => {
            const c = current[i];
            if (!c) return true;
            if (c.dirty === 1 || c.dirty === 2) return false;
            // A row the base heal re-reads is taken while it stays clean.
            if (healIds.has(n.id)) return true;
            // Same predicate processBatch applied, re-evaluated against
            // the live row: strictly newer, or the equal-stamp
            // foreign-nonce case.
            // In the form the server holds (sentStampOf): a stamp with no
            // zone is not read as this device's local time.
            return (
              compareStamps(sentStampOf(c), n.updatedAt) < 0 ||
              (compareStamps(sentStampOf(c), n.updatedAt) === 0 &&
                c.syncedNonce != null &&
                c.syncedNonce !== n.syncedNonce)
            );
          });
          // The clean text this write replaces stays on this device for 30
          // days: a pull cannot tell another device's edit from an older
          // ciphertext of the account replayed onto the row.
          const taken = new Set(safe);
          const replaced: PullReplacement[] = [];
          toPut.forEach((n, i) => {
            const c = current[i];
            if (c && taken.has(n)) replaced.push({ old: c, next: n });
          });
          if (!ownsNow()) return;
          await keepReplacedCopies(replaced, undefined, check);
          check();
          if (safe.length > 0) await db.notes.bulkPut(safe);
          // A pulled row behind the PIN marks every copy kept of its note,
          // the one just kept and any kept before the PIN went on.
          check();
          await markCopiesPinProtected(safe.filter((n) => n.pinProtected === 1).map((n) => n.id));
          check();
          ctx.state.passTombstones.push(...tombstoneIds);
          if (safe.length > 0) {
            ctx.state.changed = true;
            recordTouched(ctx, safe.map((n) => n.id));
          }
          ctx.state.pulledCount += safe.length;
        }).catch((error) => { if (error !== canceled) throw error; });
      }
      if (!ownsNow()) return;
      if (notesAt.where === 'storage') {
        const rowById = new Map(rows.map((r) => [r.id, r]));
        const listUpdates: VersionListNoteEntry[] = [];
        for (const id of [...toPut.map((n) => n.id), ...echoIds]) {
          const r = rowById.get(id);
          if (r && !r.deleted_at && r.in_storage === true && r.changed_at) {
            listUpdates.push({ id: r.id, nonce: r.nonce, keyEpoch: epochOf(r.key_epoch), changedAt: r.changed_at });
          }
        }
        if (listUpdates.length > 0) await recordVersionListNotes(listUpdates, { stillCurrent: ownsNow }).catch(() => {});
      }
      if (!ownsNow()) return;
      if (rollbacks.length > 0) await sendBackOver(rollbacks, ownsNow);
      if (heldIds.size > 0 || ((pausedIds.size > 0))) ctx.state.sweepHeld = true;
      // The cursor stops before the first held row (or, step 3, one in a
      // storage this device cannot reach), and the sweep ends.
      const firstHeld = moveCursor ? rows.findIndex((r) => heldIds.has(r.id) || (pausedIds.has(r.id))) : -1;
      const last = firstHeld >= 0 ? rows[firstHeld - 1] : rows[rows.length - 1];
      // A stamp this device cannot read never becomes the cursor.
      if (moveCursor && last && Number.isFinite(Date.parse(last.changed_at))) {
        ctx.state.cursorAt = last.changed_at;
        ctx.state.cursorId = last.id;
      }
    };

    const rows = (phase1 ?? []) as RemoteRow[];
    if (rows.length > 0) {
      await applyPage(rows);
      // Render immediately so the user has something to work with.
      if (onBatch && ownsNow()) await onBatch();
    }

    // ── Phase 2: pipelined ascending sweep, no intermediate renders ──
    // A short page means the server had nothing left at that moment; later
    // writes carry a larger changed_at and the next pass gets them. Residual
    // window: a transaction given now() before our read that commits after it
    // can land just behind the cursor. Accepted in sync-protocol.md section 7;
    // not a no-window guarantee.
    if (rows.length === PHASE1_SIZE && !ctx.state.sweepHeld) {
      let nextFetch: Promise<Awaited<ReturnType<typeof pullPage>>> | null = Promise.resolve(
        pullPage(ctx.state.cursorAt, ctx.state.cursorId, PHASE2_CHUNK),
      );
      let phase2Pages = 0;
      const passEpoch = ctx.inputs.passEpoch;
      while (nextFetch) {
        if (!ownsNow()) {
          void nextFetch.catch(() => {});
          ctx.state.batchHadError = true;
          break;
        }
        const { data: chunk, error: chunkErr, status: chunkStatus } = await nextFetch;
        nextFetch = null;

        if (chunkErr) {
          ctx.inputs.reportFault({ step: 'pull', status: chunkStatus, code: chunkErr.code || undefined });
          if (isMfaRefusal(chunkErr)) throw new MfaRequiredError();
          if (isAuthError(chunkErr)) throw new SessionExpiredError();
          console.error('[sync] phase 2 pull failed after', ctx.state.cursorAt, chunkErr);
          ctx.state.batchHadError = true;
          break;
        }

        const chunkRows = (chunk ?? []) as RemoteRow[];
        if (chunkRows.length === 0) break;

        // Pipeline the next HTTP page in parallel with decrypting + sealing + writing
        // the current page to IndexedDB. Cancelled cleanly if applyPage holds the sweep.
        const lastRow = chunkRows[chunkRows.length - 1];
        if (
          chunkRows.length === PHASE2_CHUNK &&
          lastRow &&
          Number.isFinite(Date.parse(lastRow.changed_at)) &&
          generation === syncState.syncGeneration &&
          ownsLocalData(pubkey)
        ) {
          nextFetch = Promise.resolve(pullPage(lastRow.changed_at, lastRow.id, PHASE2_CHUNK));
        }

        await applyPage(chunkRows);
        phase2Pages++;
        if (ctx.state.pulledCount > 100 && ownsNow()) {
          setSyncProgress({ phase: 'pull', done: ctx.state.pulledCount });
        }

        // Resumable interim cursor checkpoint every 5,000 rows on clean tombstone-free pulls.
        if (
          phase2Pages % CHECKPOINT_EVERY_PAGES === 0 &&
          !ctx.state.batchHadError &&
          !ctx.state.sweepHeld &&
          ctx.state.passTombstones.length === 0 &&
          ctx.state.decryptFailed.size === 0 &&
          generation === syncState.syncGeneration &&
          ownsLocalData(pubkey) &&
          currentKeyEpoch() === passEpoch &&
          ctx.state.cursorAt > EPOCH_CURSOR
        ) {
          localStorage.setItem(LAST_SYNC_KEY, formatCursor(ctx.state.cursorAt, ctx.state.cursorId));
        }

        if (chunkRows.length < PHASE2_CHUNK || ctx.state.sweepHeld) {
          if (nextFetch) void nextFetch.catch(() => {});
          nextFetch = null;
          break;
        }
      }
      setSyncProgress(null);
    }

    // Rows an earlier pass could not decrypt, fetched again by id and
    // applied without moving the cursor. One that decrypts now leaves the
    // list, and so does one the server no longer has. A fetch that fails
    // keeps the ids it did not reach for the next pass.
    if (!ctx.state.batchHadError && ownsNow()) {
      const earlier = readRetryIds((await db.kv.get(PULL_RETRY_KEY))?.value);
      for (let i = 0; i < earlier.length; i += RETRY_CHUNK) {
        const ids = earlier.slice(i, i + RETRY_CHUNK);
        const { data: again, error: againErr } = await supabase.from('notes').select('*').eq('user_pubkey', pubkey).in('id', ids);
        if (againErr) {
          for (const id of earlier.slice(i)) ctx.state.decryptFailed.add(id);
          break;
        }
        await applyPage((again ?? []) as RemoteRow[], false);
        if (!ownsNow()) break;
        const returned = new Set(((again ?? []) as RemoteRow[]).map((r) => r.id));
        await recordUnopenedRows({ failed: [], settled: ids.filter((id) => !returned.has(id)) }, undefined, ownsNow);
      }
    }

    // Step 3: the versions that wait on the person's storage, fetched again
    // by id and applied without moving the cursor. A row our server no
    // longer has waits no more; a fetch that fails keeps the list as it is.
    if (!ctx.state.batchHadError && !ctx.state.storageDown && ownsNow()) {
      // Not again in this pass: a row the sweep just met was fetched once already.
      const waitingIds = (await waitingList()).map((r) => r.id).filter((id) => !ctx.state.sweptIds.has(id));
      for (let i = 0; i < waitingIds.length; i += RETRY_CHUNK) {
        const ids = waitingIds.slice(i, i + RETRY_CHUNK);
        const { data: again, error: againErr } = await supabase.from('notes').select('*').eq('user_pubkey', pubkey).in('id', ids);
        if (againErr) break;
        await applyPage((again ?? []) as RemoteRow[], false);
        if (!ownsNow()) break;
        const returned = new Set(((again ?? []) as RemoteRow[]).map((r) => r.id));
        await dropWaiting(ids.filter((id) => !returned.has(id)), ownsNow);
      }
    }

    // Step 3 (C1): a device that last synced in 'storage' mode may have
    // pushed a ciphertext:null straggler and already echoed it past its own
    // pullCursor before own_storage_records was removed. Confirm 'server'
    // mode once, then keyset-page all live in_storage=true rows so
    // stragglerHeals discovers every straggler this device holds cleanly.
    if (!ctx.state.batchHadError && notesAt.where === 'server' && ownsNow()) {
      if ((await readLastNotesSyncMode()) === 'storage') {
        const realMode = await resolveServerModeMismatch(ctx);
        if (realMode.where === 'server') {
          let afterId = '';
          for (;;) {
            let scanQ = supabase
              .from('notes')
              .select('*')
              .eq('user_pubkey', pubkey)
              .is('deleted_at', null)
              .eq('in_storage', true)
              .order('id', { ascending: true })
              .limit(PHASE2_CHUNK);
            if (afterId) scanQ = scanQ.gt('id', afterId);
            const { data: storedPage, error: scanErr } = await scanQ;
            if (scanErr || !Array.isArray(storedPage)) {
              if (isMfaRefusal(scanErr)) throw new MfaRequiredError();
              if (isAuthError(scanErr)) throw new SessionExpiredError();
              ctx.state.leftStorageScanFailed = true;
              break;
            }
            const rows = storedPage as RemoteRow[];
            for (const r of rows) {
              if (!r.ciphertext) ctx.state.scannedNullStoredIds.add(r.id);
            }
            if (rows.length > 0) await applyPage(rows, false);
            if (rows.length < PHASE2_CHUNK) {
              ctx.state.leftStorageScanDone = true;
              break;
            }
            afterId = rows[rows.length - 1]!.id;
          }
        }
      }
    }
  }
  }

  // The tombstones go once the sweep is clean, past the mass delete guard.
  // A sweep that failed applies none: its cursor is not kept, so the next
  // pass reads them again.
  if (!ctx.state.batchHadError && ctx.state.passTombstones.length > 0 && ownsNow()) {
    const settledTombstoneIds: string[] = [];
    await db.transaction('rw', db.notes, db.kv, async () => {
      if (!ownsNow()) return;
      const settled = await settleTombstones(pubkey, ctx.state.passTombstones, ctx.state.passSeals, settledTombstoneIds);
      if (settled > 0) {
        ctx.state.changed = true;
        // Tombstone settling can also fork unsynced local edits under new ids: use full refresh.
        ctx.state.touchedOverflow = true;
      }
      ctx.state.pulledCount += settled;
    });
    if ((notesAt.where === 'storage') && settledTombstoneIds.length > 0) {
      const tombUpdates: VersionListNoteEntry[] = [];
      for (const id of settledTombstoneIds) {
        const stamp = ctx.state.passTombstoneStamps.get(id);
        if (stamp) tombUpdates.push({ id, changedAt: stamp, deleted: true });
      }
      if (ownsNow() && tombUpdates.length > 0) await recordVersionListNotes(tombUpdates, { stillCurrent: ownsNow }).catch(() => {});
    }
  }

  // A held pull keeps the cursor it reached, but it is not a full pull:
  // the rows it held are not on this device.
  // Step 3: nor is one that leaves a version waiting on the person's storage:
  // the purge, the restore, the heals and the file sweeps read a full pull as
  // this device holding every row, and a waiting row is not here yet.
  if (!ownsNow()) ctx.state.batchHadError = true;
  ctx.state.pullSweepClean = !ctx.state.batchHadError && !ctx.state.sweepHeld;
  ctx.state.pullOk = ctx.state.pullSweepClean && !(((await waitingCount()) > 0));
}
