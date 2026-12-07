import type { SupabaseClient } from '@notes/shared';
import { logAuthEvent } from './authDiag';
import { ownsLocalData } from './authStorage';
import { db, notesWriteCount } from './db';
import { consumeLastSyncTick } from './devices';
import { isDemoMode } from './demo';
import { signInStamp } from './liveSignIn';
import { assertMfaAccess } from './mfaStep';
import { dmsGate, dropForeignDmsHold } from './dms';
import { currentKeyEpoch, epochOf } from './keyRing';
import { isServerWriteBlocked } from './syncPause';
import type { ObjectStore } from './ownStorageObjects';
import type { NotesStore } from './ownStorageUse';
import type { SealVerdict } from './tombstoneSeal';
// Static on purpose: a list in this device's own database, every use behind
// the literal `import.meta.env.DEV`, so a release build keeps none of it.
import { waitingList } from './waitingVersions';
import { writeLastNotesSyncMode } from './ownStorageVersionListState';
import { SessionExpiredError } from './sync/errors';
import { EPOCH_CURSOR, formatCursor, parseCursor, type NoteConflict, type PushHalt, type SyncResult } from './sync/types';
import {
  BASE_HEAL_KEY,
  CLAIM_GATE_GRACE_MS,
  CURSOR_EPOCH_KEY,
  FUTURE_CURSOR_CHECK_KEY,
  INGESTED_HEAL_KEY,
  KEYSET_HEAL_KEY,
  LAST_SYNC_KEY,
  PULL_RETRY_KEY,
  RETRY_MAX,
  syncState,
  type PassCtx,
} from './sync/state';
import { pullPass } from './sync/pull';
import { pushPass } from './sync/push';

export {
  CaptchaRequiredError,
  DeviceRevokedError,
  isNoteTooLargeError,
  isQuotaError,
  isRateLimitError,
  RateLimitedError,
  SessionExpiredError,
} from './sync/errors';
export {
  NOTE_MAX_STORED_BYTES,
  NOTE_TOO_LARGE_MSG,
  rowBindOf,
  rowPayloadOf,
  storedNoteBytes,
} from './sync/types';
export type { NoteConflict, PushHalt, SyncResult } from './sync/types';
export {
  clientBindColumn,
  isClientBindMissing,
  resumeSync,
  setDeletingAccount,
  setRemintBlocked,
  suspendSync,
  syncPassRunning,
} from './sync/state';
export { deleteHeldNotes, keepHeldNotes } from './sync/tombstones';
export { pushConflictAnswer, stillOpen, writeConflictAnswer } from './sync/conflicts';

/**
 * Pull-then-push sync.
 *
 * 1. Pull remote rows where `changed_at > cursor`, sweeping ascending
 *    and keyset-paging on `(changed_at, id)` (migration 0065). Rows
 *    with `deleted_at` set are tombstones - we bulkDelete them locally
 *    instead of upserting. For non-tombstones, if remote is newer than
 *    the local copy (or local doesn't exist), overwrite local. A row
 *    with an unsynced local change is left for its own push.
 * 2. Push all rows flagged dirty. Hard-deletes (`deleted=1` locally)
 *    become server-side `update({deleted_at: now()})` so other devices
 *    see the tombstone on their next pull. Every other row is written
 *    only over the server generation this device last synced (its
 *    `syncedNonce`); a row whose generation is behind goes to the
 *    conflict path, which merges field by field against that synced
 *    version (noteMerge.ts) and asks the user only when both sides
 *    changed the body.
 *
 * The `trashed`, `starred` and `archived` flags live inside the encrypted payload, so
 * they roundtrip the server without leaking any metadata.
 *
 * If an offline device pushes an edit for a row that was tombstoned
 * elsewhere, the server-side BEFORE UPDATE trigger (migration 0034)
 * silently drops the write and the row stays deleted. The next pull
 * brings the tombstone, and the unsynced edit is kept as a new note
 * under a fresh id (tombstoneCopy).
 */
export async function sync(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
  deviceId: string,
  /** Called after each pull batch is written to IndexedDB. The caller
   * typically triggers a UI refresh here so notes appear progressively. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onBatch?: () => any,
  /** Called once per note that failed to push for non-quota / non-auth
   * reasons. The note stays dirty=1 and retries next sync, but the
   * caller should surface a banner so silent stuck rows aren't invisible.
   * See gap #4. */
  onPushError?: (noteId: string, message: string) => void,
  /** Called when a body-vs-body conflict can't be auto-merged. The
   * caller should queue the conflict and show a resolution UI. */
  onConflict?: (conflict: NoteConflict) => void,
  /** flushOnly: push dirty rows and nothing else - no heartbeat, no
   * pull, no cursor advance. Used by sign-out to rescue unsynced notes
   * before the local wipe. Skipping the heartbeat is the point: a
   * revoked device fails the heartbeat gate (DeviceRevokedError) before
   * the push phase ever runs, but its JWT still authorizes note writes
   * (notes RLS keys off the pubkey claim only, not device registration),
   * so its unsynced rows can still be saved.
   * mayMergeBody: false while an editor may still change a note's body; a
   * line merge of it then waits for a later pass (no dialog), and a body
   * that cannot merge goes to the dialog as always.
   * onBodyMerged: called once a line merge landed on a note's row. */
  opts?: { flushOnly?: boolean; wantCustodial?: boolean; forceHeartbeat?: boolean; mayMergeBody?: (noteId: string) => boolean; onBodyMerged?: (noteId: string) => void },
): Promise<SyncResult> {
  // Demo mode never touches the server. No session, no pushes, no pulls.
  if (isDemoMode()) return { ran: false, pullOk: false, changed: false };
  // Below the release floor, or paused by the user, sync STOPS: the floor is
  // only raised for a sync/auth protocol change, a security fix, or a
  // data-corruption fix, and the pause is the user's explicit "this device
  // talks to no one" (syncPause.ts). The app stays fully usable locally; rows
  // stay dirty and push once the block lifts. Deliberately unconditional -
  // the sign-out rescue flush (flushOnly) is blocked too, because a bulk push
  // of old-protocol rows at sign-out is the worst-case write, and the
  // sign-out confirm already warns with the unsynced count. Heartbeat is NOT
  // gated (it is the revocation channel). Spec: docs/internal/android-update-check.md
  // (also the planned channel for a future server-side floor check)
  // A dead man's switch hold belongs to one account; another one's passes
  // must not stop at it (dms.ts).
  dropForeignDmsHold(pubkey);
  if (isServerWriteBlocked()) return { ran: false, pullOk: false, changed: false };
  // If account deletion is in flight, do nothing - we don't want to
  // upsert dirty rows that would land after the server-side wipe.
  if (syncState.deletingAccount) return { ran: false, pullOk: false, changed: false };
  // Sign-out wipe in progress - see suspendSync().
  if (syncState.syncSuspended) return { ran: false, pullOk: false, changed: false };
  // Mutex guard - if a sync is already running, skip silently.
  if (syncState.syncInFlight) return { ran: false, pullOk: false, changed: false };
  syncState.syncInFlight = true;
  // Private copy of the key for this pass: signOut zeroes the caller's
  // Uint8Array in place once its flush budget expires, and a pass still
  // in flight at that moment used to encrypt the remaining dirty notes
  // with the zeroed buffer - pushing permanently undecryptable
  // ciphertext over good server rows, then clearing the dirty flags.
  const passKey = new Uint8Array(encryptionKey);
  if (passKey.every((b) => b === 0)) {
    syncState.syncInFlight = false;
    return { ran: false, pullOk: false, changed: false };
  }
  try {
    const inner = await syncInner(supabase, pubkey, passKey, deviceId, onBatch, onPushError, onConflict, opts);
    return {
      ran: true,
      pullOk: inner.pullOk,
      changed: inner.changed,
      pushed: inner.pushed ?? 0,
      pulled: inner.pulled ?? 0,
      ...(inner.halted ? { halted: inner.halted } : {}),
      ...(inner.quotaRefused ? { quotaRefused: true, quotaRefusedReason: inner.quotaRefusedReason } : {}),
    };
  } finally {
    passKey.fill(0);
    syncState.syncInFlight = false;
  }
}

async function syncInner(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
  deviceId: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onBatch?: () => any,
  onPushError?: (noteId: string, message: string) => void,
  onConflict?: (conflict: NoteConflict) => void,
  opts?: { flushOnly?: boolean; wantCustodial?: boolean; forceHeartbeat?: boolean; mayMergeBody?: (noteId: string) => boolean; onBodyMerged?: (noteId: string) => void },
): Promise<{ pullOk: boolean; changed: boolean; pushed?: number; pulled?: number; halted?: PushHalt; quotaRefused?: boolean; quotaRefusedReason?: 'storage' | 'noteCount' }> {
  // Flush-only mode (sign-out rescue): no heartbeat, no pull, no cursor
  // advance - jump straight to the push phase. See sync() docs.
  const flushOnly = opts?.flushOnly === true;

  // Drop any unconsumed tick payload left by an earlier pass (e.g. a direct
  // sync() caller) so a fallback or cooldown pass never reads stale state.
  consumeLastSyncTick(pubkey);

  // Captured before any server work: if sign-out begins mid-pass
  // (suspendSync bumps the generation), this pass may finish its writes
  // but must not persist cursor or heal state afterwards.
  const generation = syncState.syncGeneration;
  const signedInAt = signInStamp();

  // The session must prove it is THIS vault's session before any server
  // call. Under a missing or foreign pubkey claim, RLS does not error -
  // it silently filters every row to nothing - so a pass would pull an
  // empty vault, false-confirm tombstones against a blind confirming
  // SELECT (destroying the only record that a delete was pending), and
  // classify every dirty row as never-uploaded. Migration 0064 made the
  // heartbeat fail OPEN for exactly this broken-session state, so the
  // gate has to live here instead.
  //
  // The gate must never punish states that are not the session's fault:
  // - A refresh that failed because the server was UNREACHABLE (offline,
  //   captive portal, Supabase outage) is not a verdict. Skipping the
  //   pass quietly preserves the invariant that offline use never
  //   demotes the session (auth.tsx documents it for revalidation).
  // - A mismatched or missing claim can be the 1-3s window where the
  //   fast-boot path renders the app while authenticateWithPhrase is
  //   still re-minting the session (anon sign-in, then link-pubkey).
  //   Three quiet strikes ride out that transient; only a session that
  //   stays broken with the server REACHABLE escalates to the re-auth
  //   prompt. A skipped pass performs no reads and no writes, so the
  //   RLS blindness above cannot do damage in the meantime.
  const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
  if (sessionErr && sessionErr.name === 'AuthRetryableFetchError') {
    return { pullOk: false, changed: false };
  }
  const sessionPubkey = sessionData.session?.user?.app_metadata?.pubkey as
    | string
    | undefined;
  if (sessionPubkey !== pubkey) {
    if (syncState.claimGateBrokenSince === 0) {
      syncState.claimGateBrokenSince = Date.now();
      syncState.claimGateExpiredLogged = false;
      logAuthEvent('sync:claim-gate-broken', {
        hasSession: sessionData.session !== null,
        sessionPk: sessionPubkey?.slice(0, 8) ?? null,
        expectedPk: pubkey.slice(0, 8),
      });
    }
    // A re-mint refused on quota is not an expired session. Keep
    // skipping - a skipped pass reads nothing and writes nothing, so
    // the RLS blindness above still cannot do damage - until the
    // backoff window closes. Escalating here would show a re-auth
    // prompt whose only button burns another sign-in against the very
    // cap that is already exhausted. See RateLimitedError.
    if (Date.now() < syncState.remintBlockedUntil) return { pullOk: false, changed: false };
    if (flushOnly || Date.now() - syncState.claimGateBrokenSince < CLAIM_GATE_GRACE_MS) return { pullOk: false, changed: false };
    if (!syncState.claimGateExpiredLogged) {
      syncState.claimGateExpiredLogged = true;
      logAuthEvent('sync:claim-gate-expired', {
        brokenForMs: Date.now() - syncState.claimGateBrokenSince,
      });
    }
    throw new SessionExpiredError();
  }
  syncState.claimGateBrokenSince = 0;
  // Dead man's switch: before any pull, ask whether this account was wiped
  // since this device last looked. A tombstone pull would delete the local
  // notes without asking, so a wipe holds every server write until the
  // person answers (dms.ts). A flush pulls nothing and needs no answer.
  // Spec: docs/internal/specs/dead-mans-switch.md (section 6)
  if (!flushOnly) {
    const gate = await dmsGate(supabase, pubkey);
    // A refused token ends the pass as a skip does, and goes to the session
    // check instead of waiting for a next pass that would be refused too.
    if (gate === 'refused') throw new SessionExpiredError();
    if (gate !== 'run') return { pullOk: false, changed: false };
  }
  // The table gate raises mfa_required on the first row a request touches,
  // so a pass learns of a missing factor from its first real read or write,
  // and an empty answer means no matching row. The sign-out rescue flush
  // skips the pull and the heartbeat, so it asks before it writes.
  // tests/sync/scenarios-mfa.test.ts.
  if (flushOnly) await assertMfaAccess(supabase);

  let lastSync =
    localStorage.getItem(LAST_SYNC_KEY) || '1970-01-01T00:00:00Z';

  // The key epoch this pass reads under. A cursor built under another one is
  // reset with its retry list before the pull, and a pass whose epoch
  // changed before it ended keeps neither.
  const passEpoch = currentKeyEpoch();
  let cursorEpochMoved = false;
  if (!flushOnly) {
    const raw = (await db.kv.get(CURSOR_EPOCH_KEY))?.value;
    const stored = epochOf(typeof raw === 'string' ? Number(raw) : undefined);
    if (stored !== passEpoch) {
      console.warn('[sync] key epoch changed - resetting the cursor for a full pull');
      lastSync = EPOCH_CURSOR;
      localStorage.removeItem(LAST_SYNC_KEY);
      await db.kv.delete(PULL_RETRY_KEY);
      cursorEpochMoved = true;
    }
  }

  // Step 3 (sync-protocol.md section 9): where this account's notes are,
  // read once a pass. In the person's storage every version this pass
  // writes goes there first, create-only under its name, and its row then
  // names it; the pass's helpers load only then. A release build reads
  // nothing of own storage (decision 8): each step 3 branch below starts
  // with the same literal.
  const notesAt: NotesStore = await (await import('./ownStorageUse')).notesStore(pubkey, { supabase, key: () => encryptionKey });
  if (notesAt.where === 'storage') {
    await writeLastNotesSyncMode('storage').catch(() => {});
  }
  const objects: ObjectStore | null = notesAt.where === 'storage' ? notesAt.objects : null;
  const step3 = objects ? await import('./ownStorageNotes') : null;
  /** Step 3: the notes waiting when the pass began; a straggler met again is not a new one. */
  const waitingAtStart = new Set((await waitingList()).map((r) => r.id));

  // Heal flags are only committed after a clean sweep (see the persist
  // block after the pull). Setting them up front consumed the one-time
  // full re-read even when the healing pull failed or was aborted.
  const healFlagsPending: string[] = [];

  // One-time heal for notes stranded behind the cursor by a backdated
  // import (see migration 0063). Adding ingested_at stops FUTURE imports
  // from hiding, but it cannot rescue rows already on the server with an
  // old updated_at: this device's cursor is already past them, so no
  // filter clause matches. The only way back is a single full pull.
  //
  // This is a client-side flag rather than a server backfill timestamp on
  // purpose. Backfilling ingested_at = now() and relying on
  // ingested_at.gt.lastSync looks like it heals, but it races: the cursor
  // advances to the max updated_at of any row pulled, so a user who edits
  // one note between the migration and their client upgrade moves their
  // cursor past the backfill and the stranded rows stay hidden forever.
  // A flag is deterministic and does not care when the device upgrades.
  //
  // Runs once per device. The full pull is safe: processBatch skips a row
  // whose local copy is dirty (1 or 2) or newer, and under an equal stamp
  // applies it only when it carries another device's nonce, so no pending
  // local edit is clobbered and no note is duplicated.
  if (!flushOnly && !localStorage.getItem(INGESTED_HEAL_KEY)) {
    if (lastSync > '1970-01-01T00:00:00Z') {
      console.warn('[sync] one-time full pull to recover backdated imported notes');
      lastSync = '1970-01-01T00:00:00Z';
      localStorage.removeItem(LAST_SYNC_KEY);
    }
    healFlagsPending.push(INGESTED_HEAL_KEY);
  }

  // One-time full re-pull for rows stranded by the offset-paging race
  // this cursor scheme replaced (migration 0065).
  //
  // Every device that ever ran a pull while another device was pushing
  // may hold silently stale rows: the old DESC+OFFSET pull could skip
  // them and then advance the cursor beyond them, after which no filter
  // could ever match them again. Measured on a live account at 503 of
  // 525 rows stale, reporting "Synced" throughout. Switching to the
  // keyset sweep stops NEW divergence but cannot rescue rows that are
  // already behind this device's cursor - only a full re-read can.
  //
  // Same shape as the 0063 heal above, and safe for the same reason:
  // processBatch skips a row whose local copy is dirty (1 or 2) or newer,
  // so no pending edit is clobbered and nothing is duplicated. Costs one
  // full pull, once per device, ever.
  if (!flushOnly && !localStorage.getItem(KEYSET_HEAL_KEY)) {
    if (lastSync > EPOCH_CURSOR) {
      console.warn('[sync] one-time full pull to recover rows stranded by offset paging');
      lastSync = EPOCH_CURSOR;
      localStorage.removeItem(LAST_SYNC_KEY);
    }
    healFlagsPending.push(KEYSET_HEAL_KEY);
  }

  // One-time full re-read that gives every row its recorded generation and
  // base. A row last synced before generations were recorded has neither,
  // so every conflict on it merges with no base: by stamps, with the text
  // going to the dialog. The re-read takes the server's version for every
  // clean row that lacks its record, whatever the stamps say, since a clean
  // row holds nothing the server lacks, and those rows then merge per field
  // against a base like any other. A row with an unsynced change keeps its
  // content. Same shape and same safety as the heals above; costs one full
  // pull, once per device.
  const healBases = !flushOnly && !localStorage.getItem(BASE_HEAL_KEY);
  if (healBases) {
    if (lastSync > EPOCH_CURSOR) {
      console.warn('[sync] one-time full pull to record every row\'s server generation');
      lastSync = EPOCH_CURSOR;
      localStorage.removeItem(LAST_SYNC_KEY);
    }
    healFlagsPending.push(BASE_HEAL_KEY);
  }

  // Guard: if IndexedDB is empty but lastSync claims we've synced
  // before, something wiped the local DB without resetting the cursor
  // (browser storage pressure, user clearing site data, session loss
  // without explicit sign-out). Reset to epoch so the pull fetches
  // everything instead of only the delta - otherwise all pre-existing
  // notes become permanently invisible. GitHub #73.
  if (!flushOnly && lastSync > '1970-01-01T00:00:00Z') {
    const localCount = await db.notes.count();
    if (localCount === 0) {
      console.warn('[sync] empty IndexedDB with stale lastSync - resetting cursor for full pull');
      lastSync = '1970-01-01T00:00:00Z';
      localStorage.removeItem(LAST_SYNC_KEY);
    }
  }

  // The keyset cursor: the (changed_at, id) of the last row this device
  // has applied. Both halves are server-assigned, never the client
  // clock, which is what closes the skew gap where a client running
  // ahead of the server permanently skipped rows whose timestamp fell
  // in between. GitHub #127.
  let [cursorAt, cursorId] = parseCursor(lastSync);

  // Safety valve: a cursor sitting in the FUTURE can never be caught up
  // to - every server-stamped changed_at lands behind it, so the device
  // pulls nothing while reporting Synced. Since migration 0066 the
  // server cannot mint future values, but cursors persisted during the
  // 0065 window can carry a fast client clock's timestamp (the 0066
  // backfill stamps rows at migration time, which is BEHIND such a
  // cursor, so the fleet-wide re-read never reaches these devices).
  // Comparing against this device's clock is imperfect either way it
  // errs: a slow local clock triggers one redundant full re-read
  // (idempotent), a fast one just leaves the clamp idle - and the
  // device that IS fast never victimises itself, only its peers, whose
  // normal clocks catch this. 5 minutes of slack for ordinary skew.
  // The clock comparison runs once per device, like the other one-time
  // heals: every cursor saved since 0066 is server time, and on a device
  // more than 5 minutes slow every one of them looked like the future, so
  // each pass reset it and read the whole account again (beta #197 item 8).
  if (cursorAt > EPOCH_CURSOR) {
    const atMs = Date.parse(cursorAt);
    const checkClock = !localStorage.getItem(FUTURE_CURSOR_CHECK_KEY);
    if (checkClock) localStorage.setItem(FUTURE_CURSOR_CHECK_KEY, '1');
    // A cursor that does not parse is reset on every pass: the server could
    // still read it, so the device would pull nothing newer for good and
    // keep saying Synced (external report, 2026-10-24).
    if (!Number.isFinite(atMs) || (checkClock && atMs > Date.now() + 5 * 60 * 1000)) {
      console.warn('[sync] cursor is unreadable or in the future - resetting for a full re-read');
      cursorAt = EPOCH_CURSOR;
      cursorId = null;
      lastSync = EPOCH_CURSOR;
      localStorage.removeItem(LAST_SYNC_KEY);
    }
  }

  const ctx: PassCtx = {
    inputs: {
      supabase,
      pubkey,
      encryptionKey,
      deviceId,
      onBatch,
      onPushError,
      onConflict,
      mayMergeBody: opts?.mayMergeBody,
      onBodyMerged: opts?.onBodyMerged,
      opts,
      flushOnly,
      generation,
      signedInAt,
      lastSync,
      passEpoch,
      cursorEpochMoved,
      notesAt,
      objects,
      step3,
      healBases,
    },
    state: {
      cursorAt,
      cursorId,
      notSaved: 0,
      unnamed: new Set<string>(),
      sweptIds: new Set<string>(),
      storageFails: 0,
      storageDown: false,
      serverMismatch: { current: null },
      stragglerHeals: new Map<string, { id: string; nonce: string; updatedAt: string }>(),
      serverWaitingAdded: false,
      waitingAtStart,
      pullSweepClean: false,
      leftStorageScanDone: false,
      leftStorageScanFailed: false,
      scannedNullStoredIds: new Set<string>(),
      healedStragglerIds: new Set<string>(),
      healMissedIds: new Set<string>(),
      healFlagsPending,
      pullOk: false,
      changed: false,
      pushedCount: 0,
      pulledCount: 0,
      passTombstones: [],
      passTombstoneStamps: new Map<string, string>(),
      passSeals: new Map<string, SealVerdict>(),
      decryptFailed: new Set<string>(),
      sweepHeld: false,
      batchHadError: false,
      blockedMidPass: false,
      pushEnded: false,
      haltReason: 'aborted',
      unreachedIds: new Set<string>(),
      quotaRefused: false,
    },
  };

  if (!flushOnly) {
    await pullPass(ctx);

    // Persist pull progress NOW, before the push phase. A push that
    // throws (quota freeze, expired session) must not cost the pull its
    // cursor: the heal above may have just removed the stored value, and
    // losing the advance here made a quota-frozen account with one dirty
    // row re-pull its ENTIRE vault on every pass, forever. The cursor is
    // the (changed_at, id) of the last row the sweep applied - both
    // server-assigned (migration 0066), never the client clock, which is
    // what closes the skew gap from GitHub #127/#134. The generation
    // gate keeps a pass that outlived sign-out from re-creating the
    // cursor after the wipe removed it (see suspendSync).
    if (!ctx.state.batchHadError && generation === syncState.syncGeneration && ownsLocalData(pubkey) && currentKeyEpoch() === passEpoch) {
      const advanced = formatCursor(ctx.state.cursorAt, ctx.state.cursorId);
      if (advanced !== lastSync && ctx.state.cursorAt > EPOCH_CURSOR) {
        localStorage.setItem(LAST_SYNC_KEY, advanced);
      }
      // The rows this pass could not decrypt, kept beside the cursor that
      // moved past them.
      if (ctx.state.decryptFailed.size > 0) {
        await db.kv.put({ key: PULL_RETRY_KEY, value: JSON.stringify([...ctx.state.decryptFailed].slice(0, RETRY_MAX)) });
      } else {
        await db.kv.delete(PULL_RETRY_KEY);
      }
      // The cursor now belongs to this key epoch. Epoch 1 stores nothing.
      if (cursorEpochMoved) {
        if (passEpoch === 1) await db.kv.delete(CURSOR_EPOCH_KEY);
        else await db.kv.put({ key: CURSOR_EPOCH_KEY, value: String(passEpoch) });
      }
      // Heal flags commit only alongside a clean sweep - consuming them
      // on a failed or aborted heal would void the one-time full
      // re-read they exist to guarantee. A held sweep did not read it all.
      if (ctx.state.pullOk) {
        for (const flag of ctx.state.healFlagsPending) {
          localStorage.setItem(flag, '1');
        }
      }
    }
  }

  // The push changed this device only if it wrote a local row: a pushed row
  // marked clean, a delete, an applied tombstone, a merge. A dirty row that
  // cannot push (too large, or failing) writes nothing, and reporting it as a
  // change made the caller re-read the whole vault every pass (issue #643).
  const writesBeforePush = notesWriteCount();
  await pushPass(ctx);

  // The cursor was already persisted at the end of the pull phase (see
  // the block after `pullOk = !batchHadError`), so a push-phase throw
  // above never costs the pull its progress.
  return {
    pullOk: ctx.state.pullOk,
    changed: ctx.state.changed || notesWriteCount() !== writesBeforePush,
    pushed: ctx.state.pushedCount,
    pulled: ctx.state.pulledCount,
    ...(ctx.state.pushEnded ? { halted: { reason: ctx.state.haltReason, unreached: ctx.state.unreachedIds.size } } : {}),
    ...(ctx.state.quotaRefused ? { quotaRefused: true, quotaRefusedReason: ctx.state.quotaRefusedReason } : {}),
  };
}
