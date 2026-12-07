import { decryptNote, base64ToBytes, checkNoteBind } from '@notes/shared';
import { recordSyncFault } from '../syncFaults';
import { ownsLocalData } from '../authStorage';
import { db } from '../db';
import { callSyncTick, heartbeat, isSyncTickAvailable, type SyncTickOutcome } from '../devices';
import { signedOutSince } from '../liveSignIn';
import { isMfaRefusal, MfaRequiredError } from '../mfaStep';
import { epochOf, KeyEpochUnknown, openWithRing } from '../keyRing';
import { PhraseReplacedError, reportPhraseReplaced } from '../phraseReplaced';
import { buildSyncBase, compareStamps, fieldsOfLocal, fieldsOfPayload } from '../noteMerge';
import { markCopiesPinProtected } from '../notesRepo';
import { sameContent } from '../editStamp';
import { heldTombstones } from '../massDelete';
import { keepReplacedCopies, type PullReplacement } from '../replacedCopies';
import { recordUnopenedRows } from '../unopenedRows';
import { isUuid } from '../uuid';
import { checkTombstoneSeal } from '../tombstoneSeal';
// Static on purpose: a list in this device's own database, every use behind
// the literal `import.meta.env.DEV`, so a release build keeps none of it.
import { addWaiting, dropWaiting, waitingCount, waitingList } from '../waitingVersions';
import { readLastNotesSyncMode, recordVersionListNotes, type VersionListNoteEntry } from '../ownStorageVersionListState';
import { DeviceRevokedError, SessionExpiredError, isAuthError } from './errors';
import { EPOCH_CURSOR, sentStampOf, type PulledRow, type RemoteRow } from './types';
import { noteBaseOf, PULL_RETRY_KEY, readRetryIds, RETRY_CHUNK, syncState, type PassCtx } from './state';
import { fromStore, resolveServerModeMismatch } from './ownStorage';
import { sendBackOver, settleTombstones } from './tombstones';

/** Phase 1: fetch the first page of the sweep and render immediately
 * so the user has something to work with within ~1-2 s of login. */
const PHASE1_SIZE = 100;

/** Phase 2: pull the rest in chunks of this size (keep it at or below
 * 1000, the PostgREST max rows per request).
 * No intermediate renders - the UI updates once when phase 2 finishes. */
const PHASE2_CHUNK = 500;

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
    // see). Spec: docs/internal/specs/local-at-rest.md (5.2, the dirty fence)
    if (local && (local.dirty === 1 || local.dirty === 2)) continue;
    const heal = healBases && local !== undefined && noteBaseOf(local) === undefined;
    // A row older than the clean copy here is skipped, as before, unless it
    // may be a rollback: then it is opened first, so its binding decides.
    // This device's own generation is never one.
    // Spec: docs/internal/plans/payload-row-binding.md (section 4.1)
    // In the form the server holds, so a stamp with no zone is not read as
    // this device's local time.
    const older = local !== undefined && compareStamps(sentStampOf(local), row.updated_at) > 0;
    if (heal) healIds.add(row.id);
    else if (older && local.syncedNonce === row.nonce) continue;
    // Equal stamps: our own pushed generation echoing back carries the
    // nonce we recorded at push time - skip it, it is our own echo. A
    // DIFFERENT nonce under an equal stamp is another device's write
    // carrying the same stamp (#156), a write that kept its stamp (the
    // derived-title commit): apply it, or this device keeps its older
    // copy with dirty=0 and the two sides diverge silently until the
    // next edit. Rows with no recorded nonce (never synced from
    // this device, pre-upgrade rows) are still skipped outside the base
    // heal - their equal-stamp case is the harmless echo, and applying
    // would re-write the whole vault on every cursor heal.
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
        recordSyncFault({ step: 'pull', code: 'bind' });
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
      toPut.push({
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
        syncBase: buildSyncBase(pulled, row.nonce, row.updated_at),
      });
    } catch (err) {
      healIds.delete(row.id);
      if (err instanceof KeyEpochUnknown) {
        heldIds.add(row.id);
        console.warn('[sync] row of a key epoch this device does not hold yet:', row.id);
        continue;
      }
      failedIds.push(row.id);
      console.error('[sync] decrypt failed for', row.id, err);
      recordSyncFault({ step: 'pull', code: 'decrypt' });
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
  // Ascending keyset sweep over `changed_at` (migrations 0065 + 0066).
  //
  // `changed_at` is a server-assigned change clock - a trigger stamps
  // now() on every INSERT and UPDATE, and no client value can touch
  // it. One column replaces the three ORed clauses this filter used
  // to carry (edits, tombstones, and backdated imports per 0063).
  //
  // ASCENDING and keyset, not DESC and offset, and that is the whole
  // point. Offset paging assumes the result set holds still; a device
  // pushing concurrently rewrites updated_at to now(), which moves
  // that row to the front of a DESC ordering and pushes unread rows
  // past the window the reader has already gone by. Those rows are
  // never returned, and the cursor then advances beyond them, so no
  // later filter can match them - silent permanent divergence, with
  // the client still reporting "Synced" (measured 2026-08-03: a
  // second client at 503 of 525 rows stale). Sorting ascending
  // inverts the failure: a write can only move a row FORWARD, toward
  // rows the sweep has not reached yet, so it can never hide one.
  //
  // The keyset is compound because ties are guaranteed, not rare: a
  // bulk import or bulk trash commits in one transaction, so hundreds
  // of rows share a changed_at to the microsecond. Paging on
  // changed_at alone would skip a whole tie group at a page boundary
  // or spin on it forever.
  /**
   * One page of the sweep, oldest first.
   *
   * The owner equality is named here as well as enforced by row level
   * security, and it is not redundant. A policy expression is a constant
   * the planner cannot see until the statement runs, so even in its
   * uncorrelated form it gives an index condition with no row estimate
   * behind it. A literal gives the planner this account's real statistics,
   * and that is what lets `notes(user_pubkey, changed_at, id)` serve both
   * branches of the tie-group OR as index conditions instead of one broad
   * owner seek plus a filter and a sort. With it, the planner cost of a
   * page at a recent cursor drops by about two orders of magnitude.
   *
   * It never widens anything. The policy still decides what is visible, so
   * a pubkey that is not the session's returns nothing whatever this says;
   * the client already holds the vault pubkey and already validated its
   * session claim before the pass started. The equality is grouped ahead of
   * the cursor predicate so the OR pair stays one unit.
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

  const handleHeartbeatVerdict = (verdict: boolean | 'phrase_replaced' | 'mfa_required') => {
    if (!verdict) throw new DeviceRevokedError();
    // The account changed its phrase and this device holds an earlier one
    // (heartbeat() reported it): no pulled row is processed and nothing is
    // written. Every unsynced edit stays for the pass after the new phrase.
    // Spec: docs/internal/plans/phrase-change.md (section 7)
    if (verdict === 'phrase_replaced') throw new PhraseReplacedError('retired');
    // The 2FA gate refused the heartbeat. A quiet pull touches no row and is
    // never refused, so the pass stops here, as on a refused read: the sync
    // catch asks whether the account replaced its phrase, then for a code.
    // Spec: docs/internal/plans/phrase-change.md (section 7)
    if (verdict === 'mfa_required') throw new MfaRequiredError();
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
    if (outcome.kind === 'session_expired') throw new SessionExpiredError();
    return outcome.kind === 'ok';
  };

  // Unified sync_tick (migration 0192): replaces device_heartbeat inside
  // syncInner. When this device holds a valid compound cursor and no pending
  // heals, decrypt retries, held tombstones, or step-3 storage holds, a clean
  // tick (`notes_changed === false`) skips the notes SELECT completely while
  // Phase 2 PUSH still runs unconditionally for any local dirty rows. On cold
  // boot or any pending work, sync_tick runs in parallel with phase 1 pull
  // (zero added latency). Any unexpected tick error fails open to legacy
  // heartbeat() + pullPage() for this pass.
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
      const heartbeatPromise = heartbeat(supabase, deviceId, opts?.forceHeartbeat === true);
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
        handleHeartbeatVerdict(await heartbeat(supabase, deviceId, opts?.forceHeartbeat === true));
      }
    } catch (err) {
      void phase1Promise.catch(() => {});
      throw err;
    }
  } else {
    const heartbeatPromise = heartbeat(supabase, deviceId, opts?.forceHeartbeat === true);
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
    recordSyncFault({ step: 'pull', status: p1Status, code: p1Err.code || undefined });
    if (isMfaRefusal(p1Err)) throw new MfaRequiredError();
    if (isAuthError(p1Err)) throw new SessionExpiredError();
    console.error('[sync] phase 1 pull failed:', p1Err);
    ctx.state.batchHadError = true;
  } else {
    /**
     * Apply one page and step the keyset to its last row.
     *
     * The cursor only ever moves to a row this sweep has actually
     * written, which is what makes an interrupted pull safe. Note the
     * durability boundary: the in-memory advance is only persisted
     * after a CLEAN sweep (see the persist block after the pull), so
     * a failed page discards this pass's progress and the next pass
     * re-reads from the last persisted cursor - idempotent, and the
     * safe direction. Rows the sweep skips on purpose (a local dirty
     * edit, a local copy already newer) still count as applied - the
     * client has deliberately decided their fate and re-reading them
     * forever would strand the cursor.
     */
    const applyPage = async (rows: RemoteRow[], moveCursor = true) => {
      // Sign-out began mid-pass: stop writing. The wipe has run (or
      // is running), and repopulating the freshly cleared IndexedDB
      // with decrypted rows would leave this account's plaintext
      // sitting on a signed-out machine until the next sign-in. The
      // owner marker covers the cross-tab account switch the same
      // way: local storage that another account now owns must not
      // receive this account's decrypted rows.
      if (generation !== syncState.syncGeneration || !ownsLocalData(pubkey)) return;
      if (moveCursor) for (const r of rows) ctx.state.sweptIds.add(r.id);
      const { toPut, tombstoneIds, healIds, failedIds, heldIds, echoIds, rollbacks, waitingRows, pausedIds } = await processBatch(ctx, rows);
      // Step 3: what waits on the person's storage now, and what waits no
      // more: a row that opened, carries this device's own version, became
      // a tombstone, did not open (damage, as today) or is of an epoch
      // this device holds no key for (the retry list's).
      await addWaiting(waitingRows);
      await dropWaiting([...toPut.map((n) => n.id), ...echoIds, ...tombstoneIds, ...failedIds, ...heldIds]);
      for (const row of rows) ctx.state.decryptFailed.delete(row.id);
      for (const id of failedIds) ctx.state.decryptFailed.add(id);
      // A row that does not open leaves this device's copy as it is, and
      // goes on the list a later screen reads (unopenedRows.ts); one that
      // opens, carries this device's own generation again or is a
      // tombstone leaves it (beta #203, option A).
      const failedSet = new Set(failedIds);
      await recordUnopenedRows({
        failed: rows.filter((r) => failedSet.has(r.id)).map((r) => ({ id: r.id, nonce: r.nonce })),
        settled: [...toPut.map((n) => n.id), ...echoIds, ...tombstoneIds],
      });
      // A held row fetched by id stays on the retry list; one met by the
      // sweep stops the cursor below.
      if (!moveCursor) for (const id of heldIds) ctx.state.decryptFailed.add(id);
      if (toPut.length > 0 || tombstoneIds.length > 0) {
        // Re-check inside one transaction before writing: an autosave
        // can land between processBatch's bulkGet snapshot and this
        // write, and blind-putting the server copy would erase the
        // fresh keystrokes AND mark the row clean, so the edit would
        // never push. The push side carries the equivalent guard
        // (recordPushed's timestamp check); this is the pull side of
        // the same hazard. Tombstones wait for the end of the sweep
        // (settleTombstones below).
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
            // foreign-nonce case (#156).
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
          await keepReplacedCopies(replaced);
          if (safe.length > 0) await db.notes.bulkPut(safe);
          // A pulled row behind the PIN marks every copy kept of its note,
          // the one just kept and any kept before the PIN went on.
          await markCopiesPinProtected(safe.filter((n) => n.pinProtected === 1).map((n) => n.id));
          ctx.state.passTombstones.push(...tombstoneIds);
          if (safe.length > 0) ctx.state.changed = true;
          ctx.state.pulledCount += safe.length;
        });
      }
      if (notesAt.where === 'storage') {
        const rowById = new Map(rows.map((r) => [r.id, r]));
        const listUpdates: VersionListNoteEntry[] = [];
        for (const id of [...toPut.map((n) => n.id), ...echoIds]) {
          const r = rowById.get(id);
          if (r && !r.deleted_at && r.in_storage === true && r.changed_at) {
            listUpdates.push({ id: r.id, nonce: r.nonce, keyEpoch: epochOf(r.key_epoch), changedAt: r.changed_at });
          }
        }
        if (listUpdates.length > 0) await recordVersionListNotes(listUpdates).catch(() => {});
      }
      if (rollbacks.length > 0) await sendBackOver(rollbacks);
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
      if (onBatch) await onBatch();
    }

    // ── Phase 2: sweep to the end, no intermediate renders ──────
    // A short page means the server had nothing left AT THAT MOMENT.
    // Anything written afterwards carries a larger changed_at, so it
    // sits ahead of the cursor and the next pass picks it up. The one
    // residual window is commit visibility: a transaction that was
    // assigned now() before our read but commits after it can land
    // just behind the cursor. Documented as accepted in
    // sync-protocol.md section 7 - do not treat this comment as a
    // no-window guarantee.
    if (rows.length === PHASE1_SIZE && !ctx.state.sweepHeld) {
      // eslint-disable-next-line no-constant-condition
      while (true) {
        // Sign-out began mid-sweep: applyPage above has stopped
        // writing AND stopped advancing the in-memory cursor, so
        // looping would refetch the same page forever. The persist
        // is generation-gated too, so nothing from this pass lands.
        if (generation !== syncState.syncGeneration || !ownsLocalData(pubkey)) {
          ctx.state.batchHadError = true;
          break;
        }
        const { data: chunk, error: chunkErr, status: chunkStatus } = await pullPage(
          ctx.state.cursorAt,
          ctx.state.cursorId,
          PHASE2_CHUNK,
        );

        if (chunkErr) {
          recordSyncFault({ step: 'pull', status: chunkStatus, code: chunkErr.code || undefined });
          if (isMfaRefusal(chunkErr)) throw new MfaRequiredError();
          if (isAuthError(chunkErr)) throw new SessionExpiredError();
          console.error('[sync] phase 2 pull failed after', ctx.state.cursorAt, chunkErr);
          ctx.state.batchHadError = true;
          break;
        }

        const chunkRows = (chunk ?? []) as RemoteRow[];
        if (chunkRows.length === 0) break;

        await applyPage(chunkRows);

        if (chunkRows.length < PHASE2_CHUNK || ctx.state.sweepHeld) break;
      }
    }

    // Rows an earlier pass could not decrypt, fetched again by id and
    // applied without moving the cursor. One that decrypts now leaves the
    // list, and so does one the server no longer has. A fetch that fails
    // keeps the ids it did not reach for the next pass.
    if (!ctx.state.batchHadError && generation === syncState.syncGeneration && ownsLocalData(pubkey)) {
      const earlier = readRetryIds((await db.kv.get(PULL_RETRY_KEY))?.value);
      for (let i = 0; i < earlier.length; i += RETRY_CHUNK) {
        const ids = earlier.slice(i, i + RETRY_CHUNK);
        const { data: again, error: againErr } = await supabase.from('notes').select('*').eq('user_pubkey', pubkey).in('id', ids);
        if (againErr) {
          for (const id of earlier.slice(i)) ctx.state.decryptFailed.add(id);
          break;
        }
        await applyPage((again ?? []) as RemoteRow[], false);
        const returned = new Set(((again ?? []) as RemoteRow[]).map((r) => r.id));
        await recordUnopenedRows({ failed: [], settled: ids.filter((id) => !returned.has(id)) });
      }
    }

    // Step 3: the versions that wait on the person's storage, fetched again
    // by id and applied without moving the cursor. A row our server no
    // longer has waits no more; a fetch that fails keeps the list as it is.
    if (!ctx.state.batchHadError && !ctx.state.storageDown && generation === syncState.syncGeneration && ownsLocalData(pubkey)) {
      // Not again in this pass: a row the sweep just met was fetched once already.
      const waitingIds = (await waitingList()).map((r) => r.id).filter((id) => !ctx.state.sweptIds.has(id));
      for (let i = 0; i < waitingIds.length; i += RETRY_CHUNK) {
        const ids = waitingIds.slice(i, i + RETRY_CHUNK);
        const { data: again, error: againErr } = await supabase.from('notes').select('*').eq('user_pubkey', pubkey).in('id', ids);
        if (againErr) break;
        await applyPage((again ?? []) as RemoteRow[], false);
        const returned = new Set(((again ?? []) as RemoteRow[]).map((r) => r.id));
        await dropWaiting(ids.filter((id) => !returned.has(id)));
      }
    }

    // Step 3 (C1): a device that last synced in 'storage' mode may have
    // pushed a ciphertext:null straggler and already echoed it past its own
    // pullCursor before own_storage_records was removed. Confirm 'server'
    // mode once, then keyset-page all live in_storage=true rows so
    // stragglerHeals discovers every straggler this device holds cleanly.
    if (!ctx.state.batchHadError && notesAt.where === 'server' && generation === syncState.syncGeneration && ownsLocalData(pubkey)) {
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
  if (!ctx.state.batchHadError && ctx.state.passTombstones.length > 0 && generation === syncState.syncGeneration && ownsLocalData(pubkey)) {
    const settledTombstoneIds: string[] = [];
    await db.transaction('rw', db.notes, db.kv, async () => {
      const settled = await settleTombstones(pubkey, ctx.state.passTombstones, ctx.state.passSeals, settledTombstoneIds);
      if (settled > 0) ctx.state.changed = true;
      ctx.state.pulledCount += settled;
    });
    if ((notesAt.where === 'storage') && settledTombstoneIds.length > 0) {
      const tombUpdates: VersionListNoteEntry[] = [];
      for (const id of settledTombstoneIds) {
        const stamp = ctx.state.passTombstoneStamps.get(id);
        if (stamp) tombUpdates.push({ id, changedAt: stamp, deleted: true });
      }
      if (tombUpdates.length > 0) await recordVersionListNotes(tombUpdates).catch(() => {});
    }
  }

  // A held pull keeps the cursor it reached, but it is not a full pull:
  // the rows it held are not on this device.
  // Step 3: nor is one that leaves a version waiting on the person's storage:
  // the purge, the restore, the heals and the file sweeps read a full pull as
  // this device holding every row, and a waiting row is not here yet.
  ctx.state.pullSweepClean = !ctx.state.batchHadError && !ctx.state.sweepHeld;
  ctx.state.pullOk = ctx.state.pullSweepClean && !(((await waitingCount()) > 0));
}
