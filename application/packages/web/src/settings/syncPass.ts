// The settings sync pass and the read the phrase change takes the row
// through. Part of the settings sync; userSettings.ts is the public entry
// point.
import { diagnosticWriter } from '../syncDiagnostics';
import type { SupabaseClient } from '@notes/shared';
import { ownsLocalData } from '../authStorage';
import { isDemoMode } from '../demo';
import { hasHeldPinUpgrade } from '../pin';
import { isServerWriteBlocked } from '../syncPause';
import { dmsGate, dropForeignDmsHold } from '../dms';
import { logAuthEvent } from '../authDiag';
import { recordSyncFault } from '../syncFaults';
import { signInStamp, signedOutSince, type SignInStamp } from '../liveSignIn';
import type { UserSettings } from '../userSettingsShape';
import { currentKeyEpoch, epochOf, holdsEpoch, keyEpochColumn, ringKeyCopies } from '../keyRing';
import { isPhraseReplacedRefusal } from '../phraseReplaced';
import { getDeviceId } from '../devices';
import type { LocalCache } from './cacheShape';
import { type NewerScalar, type MergedList, serverClockOf, PIN_GROUP } from './hydrate';
import { lacksTrackerBase, perKeyMerge, syncedKeysOf, trackerBaseOf } from './merge';
import { type RemoteRow, hasSettingsObjectMark, parseSettingsObjectRef, openSettingsObjectAt, localObjRevOf, isDirtyRow, openSettingsRow } from './splitStorage';
import { settingsState, readLocal, writeLocal, updateLocalSettings, hasUnpushedSettings, clearLocalSettings, isPinWrapWithheld, settingsKeyEpoch, rowEpochUnknown, ptrEpochUnknown } from './cache';
import type { SplitPassCtx } from './splitSyncPass';
import type { SyncPassCtx } from './syncPassShared';
import { pullSettingsPhase } from './syncPassPull';
import { pushSettingsPhase } from './syncPassPush';

/** The account's settings row as the server holds it, opened, for the phrase
 * change. The change sends one whole blob built from this, never from the
 * cache: a withheld wrap (`wrapWithheld`) would drop the PIN. `plain` is the
 * decrypted JSON as stored (unknown fields kept); null when there is no row.
 */
export type ChangeSettingsState = {
  nonce: string | null;
  keyEpoch: number;
  plain: Record<string, unknown> | null;
  localRev: number;
  fromCache?: true;
  /** Step 3: present when the account is in storage mode (or the row carries #settingsObject). */
  storageObject?: {
    /** Nonce (base64) of existing s/<hex>, or null if row has not split yet. */
    nonce: string | null;
    /** Epoch of existing s/<hex> (1 if none yet). */
    epoch: number;
    /** Opened non-PIN settings JSON from s/<hex> (or from unsplit row / cache), or null when storage is unreachable on S5. */
    plain: Record<string, unknown> | null;
    /** Highest local object counter. */
    localObjRev: number;
    /** True when storage is unreachable (S5) and the existing pointer must be preserved verbatim for reencryptPass. */
    preserveOnly?: true;
  };
};

export async function readSettingsRowForChange(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
): Promise<ChangeSettingsState> {
  if (isDemoMode()) throw new Error('settings_unavailable');
  if (hasUnpushedSettings()) await syncUserSettings(supabase, pubkey, encryptionKey);
  if (hasUnpushedSettings()) {
    if (isDirtyRow(readLocal())) throw new Error('settings_unsynced');
  }
  const notesAt = await (await import('../ownStorageUse')).notesStore(pubkey, { supabase, key: () => encryptionKey });
  if (hasUnpushedSettings()) {
    if ((notesAt.where !== 'unreachable') || isDirtyRow(readLocal())) {
      throw new Error('settings_unsynced');
    }
  }
  const { data, error } = await supabase.from('user_settings').select('*').eq('user_pubkey', pubkey).maybeSingle();
  if (error) throw new Error(isPhraseReplacedRefusal(error) ? 'phrase_replaced' : 'settings_unavailable');
  const cached = readLocal();
  const localRev = cached.settings.settingsRev;
  const localObjRev = localObjRevOf(cached);
  if (!data) {
    if (notesAt.where === 'unreachable') throw new Error('storage_unavailable');
    if (notesAt.where === 'storage') {
      return {
        nonce: null,
        keyEpoch: 1,
        plain: null,
        localRev,
        storageObject: { nonce: null, epoch: 1, plain: null, localObjRev },
      };
    }
    return { nonce: null, keyEpoch: 1, plain: null, localRev };
  }
  const row = data as RemoteRow;
  if (rowEpochUnknown(row)) throw new Error('settings_epoch_unknown');
  let plain: unknown;
  try {
    plain = openSettingsRow(row, encryptionKey);
  } catch {
    plain = null;
  }
  if (!plain || typeof plain !== 'object' || Array.isArray(plain)) {
    if (notesAt.where === 'unreachable') throw new Error('storage_unavailable');
    // A row that does not open: a session with no phrase (a connected login's)
    // can write any bytes into it. The blob is built from this device's cache
    // instead, and the change replaces the row (`replaceSettings`, signed).
    // Refused when the cache is not the account's: never pulled (defaults), read
    // while locked (placeholders), or holding a withheld PIN wrap, which a blob
    // built from it would drop.
    const cache = readLocal();
    if (!cache.everPulled || cache.wrapWithheld || cache.sealedLocked) throw new Error('settings_unreadable');
    if (notesAt.where === 'storage') {
      const nonPinPlain: Record<string, unknown> = { ...cache.settings };
      for (const k of PIN_GROUP) delete nonPinPlain[k];
      return {
        nonce: row.nonce,
        keyEpoch: epochOf(row.key_epoch),
        plain: { ...cache.settings } as Record<string, unknown>,
        localRev,
        fromCache: true,
        storageObject: { nonce: null, epoch: 1, plain: nonPinPlain, localObjRev },
      };
    }
    return { nonce: row.nonce, keyEpoch: epochOf(row.key_epoch), plain: { ...cache.settings } as Record<string, unknown>, localRev, fromCache: true };
  }
  const ptr = parseSettingsObjectRef(plain);
  if (hasSettingsObjectMark(plain) && !ptr) {
    throw new Error(notesAt.where === 'unreachable' ? 'storage_unavailable' : 'storage_unreadable');
  }
  if (notesAt.where !== 'server' || ptr !== null) {
    if (notesAt.where === 'storage') {
      if (ptr !== null) {
        if (ptrEpochUnknown(ptr.epoch)) throw new Error('settings_epoch_unknown');
        const step3 = await import('../ownStorageNotes');
        const objTarget = step3.settingsObject(ptr.nonce);
        if (!objTarget) throw new Error('storage_unreadable');
        let objBytes: Uint8Array | null;
        try {
          objBytes = await notesAt.objects.get(objTarget);
        } catch {
          throw new Error('storage_unavailable');
        }
        if (objBytes === null) throw new Error('storage_unavailable');
        let objPlain: Record<string, unknown>;
        try {
          objPlain = openSettingsObjectAt(objBytes, ptr, encryptionKey).value;
        } catch {
          throw new Error('storage_unreadable');
        }
        return {
          nonce: row.nonce,
          keyEpoch: epochOf(row.key_epoch),
          plain: plain as Record<string, unknown>,
          localRev,
          storageObject: { nonce: ptr.nonce, epoch: ptr.epoch, plain: objPlain, localObjRev },
        };
      }
      const nonPinPlain: Record<string, unknown> = { ...(plain as Record<string, unknown>) };
      for (const k of PIN_GROUP) delete nonPinPlain[k];
      return {
        nonce: row.nonce,
        keyEpoch: epochOf(row.key_epoch),
        plain: plain as Record<string, unknown>,
        localRev,
        storageObject: { nonce: null, epoch: 1, plain: nonPinPlain, localObjRev },
      };
    }
    if (notesAt.where === 'unreachable') {
      // S5 emergency phrase change: ONLY a valid split #settingsObject row at a
      // held epoch may preserve the pointer; all other unreachable cases MUST fail closed.
      if (ptr !== null && holdsEpoch(ptr.epoch)) {
        return {
          nonce: row.nonce,
          keyEpoch: epochOf(row.key_epoch),
          plain: plain as Record<string, unknown>,
          localRev,
          storageObject: { nonce: ptr.nonce, epoch: ptr.epoch, plain: null, localObjRev, preserveOnly: true },
        };
      }
      throw new Error('storage_unavailable');
    }
    throw new Error('storage_unavailable');
  }
  return { nonce: row.nonce, keyEpoch: epochOf(row.key_epoch), plain: plain as Record<string, unknown>, localRev };
}

/** Logged once per run of skipped passes, like the notes gate in sync.ts. */
let claimGateLogged = false;

/**
 * Pull-then-push sync for the settings blob; returns the post-sync settings.
 * `report.readServer` is true only when this call read the account's row (or
 * proved there is none), decrypted every copy, and left nothing unpushed. Only
 * the line before the final return sets it; hasSettingsPulled() cannot say this.
 */
export async function syncUserSettings(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
  report?: { readServer: boolean; serverRow?: boolean },
  /** The stamp of the sync pass this runs inside, taken before its notes
   *  pull, so a sign-out during that pull counts too. */
  startedAt?: SignInStamp,
  stillCurrent?: () => boolean,
): Promise<UserSettings> {
  if (report) {
    report.readServer = false;
    report.serverRow = false;
  }
  // Always consume any one-shot tick hint up front so an early return never
  // leaves a stale watermark behind for a later call.
  const tickHint = settingsState.pendingSettingsTick;
  settingsState.pendingSettingsTick = null;
  // Demo mode never syncs settings to the server - return local only.
  if (isDemoMode()) return readLocal().settings;
  // A sign-out clears this cache, and a pass that began before it can
  // answer after it. On a first pull the cleared cache carries the same
  // stamp the pass read, so savedSince below cannot tell, and the write
  // would put the account's settings back, PIN wrap included. So every
  // write of this pass asks first (liveSignIn.ts).
  const signedInAt = startedAt ?? signInStamp();
  const reportFault = diagnosticWriter(recordSyncFault, pubkey);
  let persistFailed = false;
  const commit = (cache: LocalCache): void => {
    if (signedOutSince(signedInAt)) return;
    const persisted = writeLocal(cache);
    if (!persisted) {
      persistFailed = true;
      settingsState.trashPolicyPending = true;
      settingsState.lastSyncedSettings = null;
    }
    // Asked again once written: another tab's sign-out can fall between the
    // check and the write, and the sign-out clears this cache again at its
    // end, so clearing it here takes nothing anyone keeps.
    if (signedOutSince(signedInAt)) clearLocalSettings();
  };
  // A push that landed while a save arrived keeps the cache dirty with that
  // save, and still moves its base to the row it wrote: on the old base, a
  // setting changed back during the push read as unchanged here, and the
  // next pass took the server's value over it.
  let pushSnapshot: UserSettings;
  const advanceBase = (
    pushed: UserSettings,
    unheld: readonly NewerScalar[],
    unbased: readonly MergedList[],
    splitMeta?: { rowRev: number; objRev: number; objNonce: string },
  ): void => {
    const now = readLocal();
    // An unrelated save still carries the pre-push scalars. Only differences
    // from that snapshot are edits to replay over the accepted values.
    const settings = perKeyMerge(
      now.settings, now.settings, pushed, syncedKeysOf(pushSnapshot, false),
      now.wrapWithheld, () => {}, false, { skipPin: true },
    );
    commit({
      ...now,
      settings,
      syncedRev: pushed.settingsRev,
      syncedKeys: syncedKeysOf(pushed, !now.wrapWithheld, unheld, unbased),
      ...(splitMeta ? {
        rowRev: Math.max(now.rowRev ?? 0, splitMeta.rowRev),
        syncedRowRev: splitMeta.rowRev,
        objRev: Math.max(now.objRev ?? 0, splitMeta.objRev),
        syncedObjRev: splitMeta.objRev,
        settingsObjNonce: splitMeta.objNonce,
      } : {}),
    });
  };
  // Below the release floor server writes pause (see sync.ts). Local settings
  // keep working; the dirty flag survives, so they push after the update.
  dropForeignDmsHold(pubkey);
  if (isServerWriteBlocked()) return readLocal().settings;
  // The session must carry THIS vault's pubkey claim before any read. Under a
  // missing or foreign claim the row policies filter the select to no rows,
  // which looks like "no row exists" and would mark the device as pulled, so
  // its next push carries its default blob over the account's real settings.
  // The notes pass has the same gate (sync.ts). A skipped pass reads and writes
  // nothing; the dirty flag waits for one that runs.
  const { data: sessionData } = await supabase.auth.getSession();
  const claim = sessionData?.session?.user?.app_metadata?.pubkey as string | undefined;
  if (claim !== pubkey) {
    if (!claimGateLogged) {
      claimGateLogged = true;
      logAuthEvent('settings:claim-gate-skipped', {
        hasSession: sessionData?.session != null,
        sessionPk: claim?.slice(0, 8) ?? null,
        expectedPk: pubkey.slice(0, 8),
      });
    }
    return readLocal().settings;
  }
  claimGateLogged = false;
  // The clock a no-base mark's age is read on (`serverClockOf`).
  const markClock = serverClockOf(sessionData?.session) ?? Date.now();
  // The dead man's switch gate the notes pass awaits too: no settings read or
  // write before this device knows whether the account was wiped since it
  // last looked. A pass that slipped in before the hold would find the row
  // gone and write this cache back.
  if ((await dmsGate(supabase, pubkey)) !== 'run') return readLocal().settings;
  // No separate 2FA check: the table gate raises mfa_required on the row
  // itself, so a missing row is never a refused one; every read and write
  // below turns that into MfaRequiredError.
  // Private copy of the key for this pass: signOut zeroes the caller's
  // Uint8Array in place, and a pass in flight would encrypt with the zeroed
  // buffer, pushing undecryptable ciphertext over a good server row.
  const passKey = new Uint8Array(encryptionKey);
  if (passKey.every((b) => b === 0)) {
    passKey.fill(0);
    console.warn('[settings] sign-out in progress - sync deferred');
    return readLocal().settings;
  }
  // The key epoch of passKey: every blob this pass writes carries it, and a
  // cache it commits after a write records it.
  const epochColumn = keyEpochColumn();
  const passEpoch = epochColumn.key_epoch ?? 1;
  let local = readLocal();
  // The sealed settings are placeholders until the phrase opens: a pass now
  // would push them, or merge the server row over them. The next one runs.
  if (local.sealedLocked) return local.settings;
  // A clean cache holds what it last synced, or the defaults where no row
  // exists yet, so it is its own base. This gives one to a cache written
  // before the base shipped, backfills tracker preference bases on upgraded
  // caches, and covers a device that has only ever seen no row.
  if (!local.dirty && (!local.syncedKeys || lacksTrackerBase(local.syncedKeys))) {
    const syncedKeys = local.syncedKeys
      ? { ...local.syncedKeys, ...trackerBaseOf(local.settings.trackerSettings) }
      : syncedKeysOf(local.settings, !local.wrapWithheld);
    local = { ...local, syncedKeys };
    commit(local);
  }
  // This device took the keys of a later epoch than the row its cache was
  // built from (a new phrase): its PIN wrap and browser keys belong to the
  // replaced phrase, so this pass takes the account's from the row and never
  // merges its own back. Held in memory for every cache read in this pass; the
  // first cache it commits from the row records the new epoch.
  const adopting = (c: LocalCache) => (c.keyEpoch ?? 1) < passEpoch;
  const asRead = (c: LocalCache): LocalCache =>
    adopting(c) ? { ...c, settings: { ...c.settings, extensionKeys: {} }, wrapWithheld: true } : c;
  local = asRead(local);

  const unnamed: string[] = [];
  let step3: typeof import('../ownStorageNotes') | null = null;

  try {
  const notesAt = await (await import('../ownStorageUse')).notesStore(pubkey, { supabase, key: () => passKey });
  step3 = notesAt.where === 'storage' ? await import('../ownStorageNotes') : null;
  // Step 3, S10: the arming for the storage holds only while the notes are in it. A pass that finds them on our
  // server (a move back, a record removed, a setup that has not switched yet) takes it off, as turning the switch
  // off does, so an old arming never meets a storage set up later. A wipe that waits never gets here (the gate above).
  if (notesAt.where === 'server' && local.settings.dmsWipesStorage === true) {
    updateLocalSettings((s) => ({ ...s, dmsWipesStorage: false }));
    local = asRead(readLocal());
  }

  const splitCtx: SplitPassCtx = { reportFault, supabase, pubkey, passKey, markClock, notesAt, step3, unnamed, resolvedServerMode: { current: null } };

  // ── 1. PULL ────────────────────────────────────────────────────
  // When sync_tick already confirmed the server row's nonce and key_epoch are
  // identical to our last clean pass, and this device holds no unsent edits,
  // held PIN upgrades, withheld wrap, epoch adoption, or own-storage split
  // state, skip the full user_settings row download (zero TOAST egress).
  if (
    !settingsState.trashPolicyPending &&
    tickHint &&
    tickHint.pubkey === pubkey &&
    settingsState.lastSyncedSettings &&
    settingsState.lastSyncedSettings.pubkey === pubkey &&
    settingsState.lastSyncedSettings.nonce === tickHint.nonce &&
    settingsState.lastSyncedSettings.trashDays === local.settings.autoDeleteTrashDays &&
    (tickHint.keyEpoch ?? 1) === settingsKeyEpoch() &&
    local.everPulled &&
    !local.wrapUnknown &&
    !local.sealedLocked &&
    !adopting(local) &&
    !hasUnpushedSettings() &&
    !isPinWrapWithheld() &&
    !hasHeldPinUpgrade() &&
    !((local.settingsObjNonce !== undefined)) &&
    notesAt.where === 'server'
  ) {
    if (report) {
      report.readServer = true;
      report.serverRow = tickHint.nonce !== null;
    }
    return local.settings;
  }


  const ctx: SyncPassCtx = {
    supabase, pubkey, passKey, passEpoch, epochColumn, markClock,
    notesAt, step3, splitCtx, report, adopting, asRead, commit, advanceBase,
  };
  const pulled = await pullSettingsPhase(ctx, local);
  if (pulled.kind === 'return') return pulled.settings;
  const { pullErr, state } = pulled;
  pushSnapshot = state.effective.settings;
  const pushExit = await pushSettingsPhase(ctx, state);
  if (pushExit) return pushExit.earlyReturn;
  const { finalServerNonce, effective, decryptFailed } = state;

  if (notesAt.where === 'storage' && !isServerWriteBlocked() && !signedOutSince(signedInAt)) {
    const devId = typeof window !== 'undefined' && window.localStorage ? getDeviceId(pubkey) : null;
    if (devId) {
      await (await import('../ownStorageVersionList')).publishVersionListIfDue({
        supabase,
        pubkey,
        deviceId: devId,
        encryptionKey: passKey,
        objects: notesAt.objects,
        epoch: passEpoch,
        ringCopies: ringKeyCopies,
        stillCurrent: () => !isServerWriteBlocked() && stillCurrent?.() !== false && ownsLocalData(pubkey) && !signedOutSince(signedInAt) && currentKeyEpoch() === passEpoch,
      }).catch(() => {});
    }
  }
  const stored = readLocal();
  const readServerOk = !persistFailed && !pullErr && !decryptFailed && !stored.dirty &&
    !stored.sealedLocked && stored.everPulled && stored.settings.autoDeleteTrashDays === effective.settings.autoDeleteTrashDays &&
    notesAt.where !== 'unreachable' && !signedOutSince(signedInAt);
  if (readServerOk) {
    settingsState.trashPolicyPending = false;
    settingsState.lastSyncedSettings = { pubkey, nonce: finalServerNonce, trashDays: stored.settings.autoDeleteTrashDays };
  }
  if (report) {
    report.readServer = readServerOk;
    report.serverRow = readServerOk && finalServerNonce !== null;
  }
  return stored.dirty ? stored.settings : effective.settings;
  } finally {
    passKey.fill(0);
    if (step3 && unnamed.length > 0 && !isServerWriteBlocked()) {
      await step3.queueNames(supabase, pubkey, unnamed, 'settings').catch(() => {});
    }
  }
}
