// The settings sync pass and the read the phrase change takes the row
// through. Part of the settings sync; userSettings.ts is the public entry
// point.
import { isMfaRefusal, MfaRequiredError } from '../mfaStep';
import { encryptJson, bytesToBase64, type SupabaseClient } from '@notes/shared';
import { isDemoMode } from '../demo';
import { hasHeldPinUpgrade } from '../pin';
import { isServerWriteBlocked } from '../syncPause';
import { dmsGate, dropForeignDmsHold } from '../dms';
import { logAuthEvent } from '../authDiag';
import { recordSyncFault } from '../syncFaults';
import { signInStamp, signedOutSince, type SignInStamp } from '../liveSignIn';
import { folderTreesEqual } from '../folders';
import { itemStylesEqual } from '../itemStyles';
import { deviceLabelsEqual } from '../deviceLabels';
import { extensionKeysEqual } from '../extensionKeys';
import { customThemesEqual } from '../customThemes';
import { customIconsEqual } from '../customIcons';
import { graphViewsEqual } from '../graphViews';
import { calendarFeedsEqual } from '../calendarFeeds';
import { formatBarSettingsEqual } from '../formatBar';
import { dashboardSettingsEqual } from '../dashboard/dashboardLayout';
import { pinnedTabsEqual } from '../pinnedTabs';
import { defaultTemplatesEqual } from '../templates/defaultTemplates';
import { spaceSlotsEqual } from '../spaces';
import type { UserSettings } from '../userSettingsShape';
import { currentKeyEpoch, epochOf, holdsEpoch, keyEpochColumn, ringKeyCopies } from '../keyRing';
import { isPhraseReplacedRefusal, PhraseReplacedError, phraseReplacedStop } from '../phraseReplaced';
import { mergeDismissedSuggestions } from '../dismissedSuggestions';
import { getDeviceId } from '../devices';
import { type LocalCache, epochField } from './cacheShape';
import { hydrate, keptNewerScalar, type NewerScalar, type MergedList, serverClockOf, markedLists, unbasedToMark, holderOverMark, blobOf, unheldToOmit, templatesOf, hydrateOver, olderStamp, withDeviceSettings, PIN_GROUP, PIN_GROUP_KEY } from './hydrate';
import { mergeMarkedLists, unbasedAfterPull, pushedViews, unheldAfterPull, viewsBaseOf, fingerprint, pinGroupOf, syncedKeysOf, mergePinGroup, perKeyMerge, type PinWrapFields, pickWrap, pickWrapFields, mergeMedications, mergeTrackerSettings, mergeAtEverySyncPoint, mergeSettings } from './merge';
import { type RemoteRow, onSameEpoch, onRowRead, type SettingsObjectRef, hasSettingsObjectMark, parseSettingsObjectRef, openSettingsObjectAt, buildSplitRowPlain, buildSplitBlobs, revOfRaw, combineSplitRaw, syncedRowRevOf, syncedObjRevOf, localRowRevOf, localObjRevOf, isDirtyRow, isDirtyObj, openSettingsRowAt, openSettingsRow, SettingsRollbackError } from './splitStorage';
import { settingsState, markPinChangeLost, readLocal, savedSince, writeLocal, updateLocalSettings, hasUnpushedSettings, hasSettingsPulled, clearLocalSettings, isPinWrapWithheld, settingsKeyEpoch, rowEpochUnknown, ptrEpochUnknown } from './cache';
import { type SplitPassCtx, queueObj, resolveServerSplitRow, type OpenedRowResult, openMaybeSplitRow } from './splitSyncPass';

/**
 * The account's settings row as the server holds it, opened, for the phrase
 * change. The change sends one whole new blob built from this, never from
 * the local cache: the cache can hold a withheld wrap (`wrapWithheld`), and a
 * blob built from it would drop the PIN. This device's unsynced settings go
 * up first, and a device that still holds some after that pass refuses
 * (`settings_unsynced`): the wizard asks again once sync caught up.
 * `plain` is the decrypted JSON as stored, unknown fields of newer clients
 * included; null when the account has no row yet.
 * Spec: docs/internal/plans/phrase-change.md (section 5, request)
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
    // can write any bytes into it, and the change then stopped on every try.
    // The blob is built from this device's cache instead, and the change
    // replaces the row (`replaceSettings`, signed). Refused when the cache is
    // not the account's: never pulled (defaults), read while locked
    // (placeholders), or holding a withheld PIN wrap, which a blob built from
    // it would drop (beta #201 item 4).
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
 * Keep this device's own lock settings (DEVICE_SETTINGS) whenever it already
 * pulled or explicitly owns them (e.g. a split cache whose sealed part fell
 * back to re-pull, or an app lock enabled before the first pull finished).
 * On a brand-new device's first pull, still copy the server row's values,
 * except never regress an already-armed local `appLockEnabled: true` to
 * `false` (GitHub #1186).
 */
function keepDeviceSettings(
  local: LocalCache,
  candidate: UserSettings,
  source: UserSettings = local.settings,
): UserSettings {
  if (local.everPulled || local.deviceSettingsOwned) {
    return withDeviceSettings(candidate, source);
  }
  if (source.appLockEnabled && !candidate.appLockEnabled) {
    return { ...candidate, appLockEnabled: true };
  }
  return candidate;
}

/**
 * Pull-then-push sync for the settings blob.
 *
 * Return value: the post-sync settings (either the remote copy if it
 * won, the local copy if it won, or the default if both were empty).
 * Callers should feed this back into their React state so the UI
 * reflects any remote changes.
 *
 * `report.readServer` comes back true only when this call read the
 * account's row (or proved there is none), decrypted every copy of it it
 * met, and left a cache with nothing unpushed: the cache then holds what
 * this pass read from the server. Callers pass a fresh `false` and only the
 * line before the final return sets it, so a failed request, an
 * undecryptable row, a deferred push or any early return leaves it false.
 * hasSettingsPulled() cannot say this, because it stays true once any pass
 * has ever pulled.
 */
export async function syncUserSettings(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
  report?: { readServer: boolean },
  /** The stamp of the sync pass this runs inside, taken before its notes
   *  pull, so a sign-out during that pull counts too. */
  startedAt?: SignInStamp,
): Promise<UserSettings> {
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
  const commit = (cache: LocalCache): void => {
    if (signedOutSince(signedInAt)) return;
    writeLocal(cache);
    // Asked again once written: another tab's sign-out can fall between the
    // check and the write, and the sign-out clears this cache again at its
    // end, so clearing it here takes nothing anyone keeps.
    if (signedOutSince(signedInAt)) clearLocalSettings();
  };
  // A push that landed while a save arrived keeps the cache dirty with that
  // save, and still moves its base to the row it wrote: on the old base, a
  // setting changed back during the push read as unchanged here, and the
  // next pass took the server's value over it.
  const advanceBase = (
    pushed: UserSettings,
    unheld: readonly NewerScalar[],
    unbased: readonly MergedList[],
    splitMeta?: { rowRev: number; objRev: number; objNonce: string },
  ): void => {
    const now = readLocal();
    commit({
      ...now,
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
  // The session must carry THIS vault's pubkey claim before any read. Under
  // a missing or foreign claim the row policies raise nothing: they filter
  // the select to no rows, which is exactly what "no row exists" looks like
  // from here, and that reading marks the device as pulled and lets its next
  // push carry its default blob over the account's real settings. The notes
  // pass has the same gate for the same reason (sync.ts). A skipped pass
  // reads and writes nothing; the dirty flag waits for one that runs.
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
  // gone and write this cache back. Spec: docs/internal/specs/dead-mans-switch.md (6)
  if ((await dmsGate(supabase, pubkey)) !== 'run') return readLocal().settings;
  // No separate 2FA check: the table gate raises mfa_required on the row
  // itself, so a missing row is never a refused one, and every read and
  // write below turns that refusal into MfaRequiredError.
  // Private copy of the key for this pass: signOut zeroes the caller's
  // Uint8Array in place once sign-out begins, and a pass still in flight
  // at that moment used to encrypt/decrypt with the zeroed buffer -
  // pushing permanently undecryptable ciphertext over a good server row,
  // then clearing the dirty flag. Same pattern as sync.ts.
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
  // before the base shipped, and to a device that has only ever seen no row.
  if (!local.dirty && !local.syncedKeys) {
    local = { ...local, syncedKeys: syncedKeysOf(local.settings, !local.wrapWithheld) };
    commit(local);
  }
  // This device took the keys of a later epoch than the row its cache was
  // built from: it adopted a new phrase. Its PIN wrap and its browser keys
  // belong to the replaced phrase, so this pass takes the account's from the
  // row, as a device that does not know the wrap does, and never merges its
  // own back. Its other unsynced settings go over the row as a normal edit.
  // In memory, on every read of the cache in this pass (a save during the
  // pull, a refused rollback): the first cache the pass commits from the row
  // records the new epoch, and the pass after it is an ordinary one.
  // Spec: docs/internal/plans/phrase-change.md (6.5 settings epoch, section 7)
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

  const splitCtx: SplitPassCtx = { supabase, pubkey, passKey, markClock, notesAt, step3, unnamed, resolvedServerMode: { current: null } };

  // ── 1. PULL ────────────────────────────────────────────────────
  // When sync_tick already confirmed the server row's nonce and key_epoch are
  // identical to our last clean pass, and this device holds no unsent edits,
  // held PIN upgrades, withheld wrap, epoch adoption, or own-storage split
  // state, skip the full user_settings row download (zero TOAST egress).
  if (
    tickHint &&
    tickHint.pubkey === pubkey &&
    settingsState.lastSyncedSettings &&
    settingsState.lastSyncedSettings.pubkey === pubkey &&
    settingsState.lastSyncedSettings.nonce === tickHint.nonce &&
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
    if (report) report.readServer = true;
    return local.settings;
  }

  const { data: remoteRow, error: pullErr, status: pullStatus } = await supabase
    .from('user_settings')
    .select('*')
    .eq('user_pubkey', pubkey)
    .maybeSingle();

  let finalServerNonce: string | null = remoteRow ? (remoteRow as RemoteRow).nonce : null;
  let effective: LocalCache = local;
  let decryptFailed = false;
  // Set when the only reason this pass pushes is a repair the pull made: a
  // folder or a look the row lost, or a newer setting an older client
  // dropped. Such a push carries none of this device's own edits, so it
  // must not carry its scalars either (see the push below).
  let pushIsRepair = false;

  if (pullErr) recordSyncFault({ step: 'settings', status: pullStatus, code: pullErr.code || undefined });
  if (isMfaRefusal(pullErr)) throw new MfaRequiredError();
  if (pullErr) {
    console.error('[settings] pull failed:', pullErr);
  } else if (remoteRow && rowEpochUnknown(remoteRow as RemoteRow)) {
    if (report) report.readServer = false;
    return local.settings;
  } else if (remoteRow) {
    const row = remoteRow as RemoteRow;
    // S5 / unreachable mode: when storage cannot be reached and the row holds
    // a #settingsObject pointer, pull ONLY PIN_GROUP (when !isDirtyRow) without
    // touching cached content, updatedAt, everPulled, objRev, or settingsObjNonce.
    if (notesAt.where === 'unreachable') {
      if (!isDirtyRow(local)) {
        try {
          const { value: rowRaw, ring: rowOpenedByRing } = openSettingsRowAt(row, passKey);
          const ptr = parseSettingsObjectRef(rowRaw);
          if (hasSettingsObjectMark(rowRaw) && !ptr) {
            throw new Error('settings row: malformed settings object pointer');
          }
          if (ptr !== null) {
            if (ptrEpochUnknown(ptr.epoch)) {
              if (report) report.readServer = false;
              return local.settings;
            }
            const remoteRowRev = revOfRaw(rowRaw);
            const hasRowHistory = local.everPulled || local.syncedRowRev !== undefined;
            if (hasRowHistory && remoteRowRev < syncedRowRevOf(local) && (!adopting(local) || rowOpenedByRing)) {
              logAuthEvent('settings:rollback-refused');
              console.warn('[settings] refused a remote PIN row older than this device holds');
              throw new SettingsRollbackError('row');
            }
            const pinSettings = hydrate(rowRaw);
            const nextSettings: UserSettings = { ...local.settings, ...pickWrap(pinSettings) };
            const nextSyncedKeys: Record<string, string> = {
              ...(local.syncedKeys ?? {}),
              [PIN_GROUP_KEY]: fingerprint(pinGroupOf(nextSettings)),
            };
            const adopted: LocalCache = {
              ...local,
              settings: nextSettings,
              wrapWithheld: false,
              syncedKeys: nextSyncedKeys,
              rowRev: Math.max(local.rowRev ?? 0, remoteRowRev),
              syncedRowRev: remoteRowRev,
              dirtyRow: false,
              ...epochField(epochOf(row.key_epoch)),
            };
            const current = readLocal();
            if (savedSince(local)) {
              console.warn('[settings] local write landed mid-pull - keeping it');
              effective = asRead(current);
            } else {
              effective = adopted;
              commit(effective);
            }
          }
        } catch (err) {
          if (err instanceof SettingsRollbackError) {
            const now = asRead(readLocal());
            effective = { ...now, dirty: true, dirtyRow: true };
            commit(effective);
          } else {
            decryptFailed = true;
            console.error('[settings] decrypt failed:', err);
            recordSyncFault({ step: 'settings', code: 'decrypt' });
          }
        }
      }
    } else {
      // Remote wins iff it is strictly newer than our local copy AND we
      // don't have a pending local edit (mirrors notes sync behavior:
      // never clobber dirty local edits).
      // A cache that does not know the account's wrap is not as fresh as the
      // row whatever its stamp says: adopting the row is what puts the wrap
      // back into memory for this tab.
      // In storage mode, also open the row when clean so a pointer change
      // (e.g. after an S5 row-only pull/push) ALWAYS pulls s/<ptr.nonce>.
      const stampOrWrapDiff = Date.parse(row.updated_at) !== Date.parse(local.updatedAt) || local.wrapWithheld;
      const shouldInspect =
        !local.dirty &&
        (stampOrWrapDiff ||
          ((notesAt.where === 'storage')) ||
          ((notesAt.where === 'server') && local.settingsObjNonce !== undefined));
      if (shouldInspect) {
        try {
          const { value: rawRowOnly, ring: rowOpenedByRing } = openSettingsRowAt(row, passKey);
          const ptr = parseSettingsObjectRef(rawRowOnly);
          if (hasSettingsObjectMark(rawRowOnly) && !ptr) {
            throw new Error('settings row: malformed settings object pointer');
          }
          const remoteWins =
            stampOrWrapDiff ||
            ((ptr !== null) && (local.settingsObjNonce !== ptr.nonce || notesAt.where === 'server'));
          if (remoteWins) {
            let remoteRaw: unknown = rawRowOnly;
            let remoteRowRev = revOfRaw(rawRowOnly);
            let remoteObjRev = remoteRowRev;
            let objOpenedByRing = rowOpenedByRing;
            let effectivePtr: SettingsObjectRef | null = ptr;
            let rowUpdatedAt = row.updated_at;

            if (ptr !== null) {
              if (ptrEpochUnknown(ptr.epoch)) {
                if (report) report.readServer = false;
                return local.settings;
              }
              const hasRowHistory = local.everPulled || local.syncedRowRev !== undefined;
              if (hasRowHistory && remoteRowRev < syncedRowRevOf(local) && (!adopting(local) || rowOpenedByRing)) {
                logAuthEvent('settings:rollback-refused');
                console.warn('[settings] refused a remote settings row older than this device holds');
                throw new SettingsRollbackError('row');
              }
              if (notesAt.where !== 'storage' || !step3) {
                const healed = await resolveServerSplitRow(splitCtx, rawRowOnly as Record<string, unknown>, ptr, remoteRowRev, local);
                if (healed.status !== 'ok') {
                  if (report) report.readServer = false;
                  return local.settings;
                }
                const prevUpdatedMs = Date.parse(row.updated_at);
                const healUpdatedAt = new Date(
                  Math.max(Date.now(), Number.isFinite(prevUpdatedMs) ? prevUpdatedMs + 1 : 0),
                ).toISOString();
                const healEnc = encryptJson(healed.combinedRaw, passKey);
                const { data: healedRows, error: healErr, status: healStatus } = await onSameEpoch(
                  onRowRead(
                    supabase
                      .from('user_settings')
                      .update({
                        ciphertext: bytesToBase64(healEnc.ciphertext),
                        nonce: bytesToBase64(healEnc.nonce),
                        updated_at: healUpdatedAt,
                        ...epochColumn,
                      })
                      .eq('user_pubkey', pubkey),
                    row,
                  ),
                  row,
                ).select('user_pubkey');
                if (healErr) recordSyncFault({ step: 'settings', status: healStatus, code: healErr.code || undefined });
                if (isMfaRefusal(healErr)) throw new MfaRequiredError();
                if (isPhraseReplacedRefusal(healErr)) throw phraseReplacedStop('write');
                if (healErr || !healedRows || healedRows.length === 0) {
                  if (report) report.readServer = false;
                  return local.settings;
                }
                finalServerNonce = bytesToBase64(healEnc.nonce);
                remoteRaw = healed.combinedRaw;
                remoteRowRev = healed.nextRev;
                remoteObjRev = healed.nextRev;
                effectivePtr = null;
                rowUpdatedAt = healUpdatedAt;
              } else {
                const objTarget = step3.settingsObject(ptr.nonce);
                if (!objTarget) throw new Error('settings row: invalid settings object nonce');
                let objBytes: Uint8Array | null;
                try {
                  objBytes = await notesAt.objects.get(objTarget);
                } catch {
                  recordSyncFault({ step: 'settings', code: 'storage' });
                  if (report) report.readServer = false;
                  return local.settings;
                }
                if (objBytes === null) {
                  recordSyncFault({ step: 'settings', code: 'storage-missing' });
                  if (report) report.readServer = false;
                  return local.settings;
                }
                const openedObj = openSettingsObjectAt(objBytes, ptr, passKey);
                remoteObjRev = revOfRaw(openedObj.value);
                objOpenedByRing = openedObj.ring;
                if (local.everPulled && remoteObjRev < syncedObjRevOf(local) && (!adopting(local) || objOpenedByRing)) {
                  logAuthEvent('settings:rollback-refused');
                  console.warn('[settings] refused a remote settings object older than this device holds');
                  throw new SettingsRollbackError('obj');
                }
                remoteRaw = combineSplitRaw(rawRowOnly as Record<string, unknown>, openedObj.value);
              }
            }

            // A device that has pulled (or already owns its lock settings)
            // keeps its own lock settings, and a pull never turns an armed
            // local app lock off (GitHub #1186).
            const remoteSettings = keepDeviceSettings(local, hydrateOver(local.settings, remoteRaw));
            const scalarsKept = keptNewerScalar(local.settings, remoteRaw);
            // A list written with no base merges with this one instead of
            // replacing it; a device that held a list puts the merge back.
            const unbasedCleared = mergeMarkedLists(local, remoteSettings, markedLists(remoteRaw, markClock)).length > 0;
            // Rollback refusal for unsplit rows (split rows checked each blob above).
            if (effectivePtr === null && remoteSettings.settingsRev < local.settings.settingsRev && (!adopting(local) || rowOpenedByRing)) {
              logAuthEvent('settings:rollback-refused');
              console.warn('[settings] refused a remote blob older than this device holds');
              throw new SettingsRollbackError('both');
            }
            const pulledTemplates = templatesOf(remoteSettings);
            remoteSettings.medications = mergeMedications(
              local.settings.medications,
              remoteSettings.medications,
              'remote'
            );
            remoteSettings.trackerSettings = mergeTrackerSettings(
              remoteSettings.trackerSettings,
              local.settings.trackerSettings,
              remoteSettings.trackerSettings,
              'remote'
            );

            // Boolean flags that must never regress true -> false.
            if (local.settings.welcomeNoteSeeded) {
              remoteSettings.welcomeNoteSeeded = true;
            }
            if (local.settings.importHintDismissed) {
              remoteSettings.importHintDismissed = true;
            }
            if (local.settings.notesCreated > remoteSettings.notesCreated) {
              remoteSettings.notesCreated = local.settings.notesCreated;
            }
            remoteSettings.milestonesSeen = [
              ...new Set([...remoteSettings.milestonesSeen, ...local.settings.milestonesSeen]),
            ];
            remoteSettings.firstSeenAt = olderStamp(
              local.settings.firstSeenAt,
              remoteSettings.firstSeenAt
            );
            if (local.settings.ratingDone) remoteSettings.ratingDone = true;
            if (local.settings.importPromptDismissed) remoteSettings.importPromptDismissed = true;
            if (local.settings.clipperHintDismissed) remoteSettings.clipperHintDismissed = true;
            const pulled = mergeAtEverySyncPoint(local.settings, remoteSettings, 'remote');
            const treeRepaired = !folderTreesEqual(
              { folders: pulled.folders, deleted: pulled.foldersDeleted },
              { folders: remoteSettings.folders, deleted: remoteSettings.foldersDeleted },
            );
            const looksRepaired =
              !itemStylesEqual(pulled.itemStyles, remoteSettings.itemStyles) ||
              !spaceSlotsEqual(pulled.spaceSlots, remoteSettings.spaceSlots) ||
              !deviceLabelsEqual(pulled.deviceLabels, remoteSettings.deviceLabels) ||
              !extensionKeysEqual(pulled.extensionKeys, remoteSettings.extensionKeys) ||
              !customThemesEqual(pulled.customThemes, remoteSettings.customThemes) ||
              !customIconsEqual(pulled.customIcons, remoteSettings.customIcons) ||
              !customIconsEqual(pulled.themeIcons, remoteSettings.themeIcons) ||
              !graphViewsEqual(pulled.graphViews, remoteSettings.graphViews) ||
              !calendarFeedsEqual(pulled.calendarFeeds, remoteSettings.calendarFeeds) ||
              !formatBarSettingsEqual(pulled.formatBar, remoteSettings.formatBar) ||
              !dashboardSettingsEqual(pulled.dashboard, remoteSettings.dashboard) ||
              !pinnedTabsEqual(pulled.pinnedTabs, remoteSettings.pinnedTabs) ||
              !defaultTemplatesEqual(pulled.defaultTemplates, remoteSettings.defaultTemplates) ||
              JSON.stringify(pulled.factors) !== JSON.stringify(remoteSettings.factors) ||
              JSON.stringify(pulled.customHabits) !== JSON.stringify(remoteSettings.customHabits);
            Object.assign(remoteSettings, pulled);
            if (treeRepaired) {
              logAuthEvent('settings:folders-repaired', {
                folders: pulled.folders.length,
              });
            }
            const templatesRepaired = templatesOf(remoteSettings) !== pulledTemplates;
            const repaired = treeRepaired || looksRepaired || scalarsKept || templatesRepaired || unbasedCleared;
            effective = {
              settings: remoteSettings,
              updatedAt: repaired ? new Date().toISOString() : rowUpdatedAt,
              dirty: repaired,
              everPulled: true,
              // The row is the account's, wrap fields included.
              wrapWithheld: false,
              syncedRev: remoteSettings.settingsRev,
              syncedKeys: syncedKeysOf(remoteSettings, true, unheldAfterPull(local, remoteRaw, remoteSettings), unbasedAfterPull(local, remoteRaw, markClock)),
              ...epochField(epochOf(row.key_epoch)),
              ...(notesAt.where === 'storage' || effectivePtr !== null ? {
                rowRev: remoteRowRev,
                syncedRowRev: remoteRowRev,
                objRev: remoteObjRev,
                syncedObjRev: remoteObjRev,
                dirtyRow: false,
                dirtyObj: repaired,
                ...(effectivePtr ? { settingsObjNonce: effectivePtr.nonce } : {}),
              } : {}),
            };
            const current = readLocal();
            if (savedSince(local)) {
              console.warn('[settings] local write landed mid-pull - keeping it');
              effective = asRead(current);
            } else {
              commit(effective);
              pushIsRepair = effective.dirty;
            }
            if ((notesAt.where === 'storage') && effectivePtr) {
              await (await import('../ownStorageVersionList')).recordVersionListSettings({ nonce: effectivePtr.nonce, epoch: effectivePtr.epoch }).catch(() => {});
            }
          }
        } catch (err) {
          // A refused rollback is not a decrypt failure and must not read as
          // one: the local copy stands and the pass continues to the push,
          // which is what puts this device's newer blob back on the server.
          if (err instanceof SettingsRollbackError) {
            const now = asRead(readLocal());
            effective = {
              ...now,
              dirty: true,
              ...({
                dirtyRow: err.which === 'obj' ? (now.dirtyRow ?? false) : true,
                dirtyObj: err.which === 'row' ? (now.dirtyObj ?? false) : true,
              }),
            };
            commit(effective);
          } else {
            decryptFailed = true;
            console.error('[settings] decrypt failed:', err);
            recordSyncFault({ step: 'settings', code: 'decrypt' });
          }
        }
      }
    }
  } else {
    // Pull succeeded and no row exists: the server holds nothing this
    // device could destroy, so its first push may safely proceed as an
    // insert. Recording that also unlocks the firstSeenAt stamp (see
    // hasSettingsPulled).
    if (!local.everPulled && !((notesAt.where === 'unreachable'))) {
      effective = {
        ...readLocal(),
        everPulled: true,
        wrapWithheld: false,
        syncedRev: 0,
        ...(notesAt.where === 'storage' ? { syncedRowRev: 0, syncedObjRev: 0 } : {}),
      };
      commit(effective);
    }
  }

  // ── 2. PUSH (conflict-aware) ────────────────────────────────────
  if (effective.dirty) {
    const snapshot = effective;

    // Step 3 S5 / unreachable mode: ONLY push PIN_GROUP over an already-split
    // server row (preserving #settingsObject untouched). Never push non-PIN
    // content or unsplit rows to our server while storage is unreachable (T4).
    if (notesAt.where === 'unreachable') {
      if (!isDirtyRow(effective) && !isDirtyObj(effective)) {
        if (!savedSince(snapshot)) {
          effective = { ...effective, dirty: false, dirtyRow: false, dirtyObj: false };
          commit(effective);
        }
        if (report) report.readServer = false;
        return effective.settings;
      }
      if (!isDirtyRow(effective) || effective.wrapWithheld || effective.wrapUnknown) {
        if (report) report.readServer = false;
        return effective.settings;
      }
      const attemptPinOnlyPush = async (rowToMerge: RemoteRow, canRetry: boolean): Promise<void> => {
        if (rowEpochUnknown(rowToMerge)) return;
        let rowRaw: unknown;
        let rowOpenedByRing = false;
        try {
          const opened = openSettingsRowAt(rowToMerge, passKey);
          rowRaw = opened.value;
          rowOpenedByRing = opened.ring;
        } catch (err) {
          decryptFailed = true;
          console.error('[settings] S5 PIN push decrypt failed:', err);
          recordSyncFault({ step: 'settings', code: 'decrypt' });
          return;
        }
        const ptr = parseSettingsObjectRef(rowRaw);
        if (!ptr || ptrEpochUnknown(ptr.epoch)) return;
        const srvRowRev = revOfRaw(rowRaw);
        const srvPinSettings = hydrate(rowRaw);
        const hasRowHistory = effective.everPulled || effective.syncedRowRev !== undefined;
        const rowRolledBack = hasRowHistory && srvRowRev < syncedRowRevOf(effective) && (!adopting(effective) || rowOpenedByRing);
        let winningPin: PinWrapFields;
        if (rowRolledBack) {
          logAuthEvent('settings:rollback-refused');
          winningPin = pickWrap(effective.settings);
        } else if (effective.syncedKeys?.[PIN_GROUP_KEY] !== undefined) {
          winningPin = mergePinGroup(effective.settings, srvPinSettings, effective.syncedKeys, effective.wrapWithheld, markPinChangeLost);
        } else {
          winningPin = pickWrap(srvPinSettings);
        }
        const nextRowRev = Math.max(localRowRevOf(effective), srvRowRev + 1);
        const rowPlain = buildSplitRowPlain(winningPin, ptr, nextRowRev);
        const rowEnc = encryptJson(rowPlain, passKey);
        const prevUpdatedMs = Date.parse(rowToMerge.updated_at);
        const pinUpdatedAt = new Date(
          Math.max(Date.now(), Number.isFinite(prevUpdatedMs) ? prevUpdatedMs + 1 : 0),
        ).toISOString();
        const { data: updatedRows, error: pinErr, status: pinStatus } = await onSameEpoch(
          onRowRead(
            supabase
              .from('user_settings')
              .update({
                ciphertext: bytesToBase64(rowEnc.ciphertext),
                nonce: bytesToBase64(rowEnc.nonce),
                updated_at: pinUpdatedAt,
                ...epochColumn,
              })
              .eq('user_pubkey', pubkey)
              .lte('updated_at', rowToMerge.updated_at),
            rowToMerge,
          ),
          rowToMerge,
        ).select('user_pubkey');
        if (pinErr) recordSyncFault({ step: 'settings', status: pinStatus, code: pinErr.code || undefined });
        if (isMfaRefusal(pinErr)) throw new MfaRequiredError();
        if (isPhraseReplacedRefusal(pinErr)) throw phraseReplacedStop('write');
        if (pinErr) {
          console.error('[settings] S5 PIN push failed:', pinErr);
          return;
        }
        if (!updatedRows || updatedRows.length === 0) {
          if (!canRetry) return;
          const { data: existing, error: exErr, status: exStatus } = await supabase
            .from('user_settings')
            .select('*')
            .eq('user_pubkey', pubkey)
            .maybeSingle();
          if (exErr) recordSyncFault({ step: 'settings', status: exStatus, code: exErr.code || undefined });
          if (isMfaRefusal(exErr)) throw new MfaRequiredError();
          if (existing) await attemptPinOnlyPush(existing as RemoteRow, false);
          return;
        }
        const mergedSettings: UserSettings = { ...effective.settings, ...winningPin };
        const pinFp = fingerprint(pinGroupOf(mergedSettings));
        if (!savedSince(snapshot)) {
          const keepObjDirty = isDirtyObj(effective);
          const cleaned: LocalCache = {
            ...effective,
            settings: mergedSettings,
            dirty: keepObjDirty,
            dirtyRow: false,
            dirtyObj: keepObjDirty,
            wrapWithheld: false,
            rowRev: nextRowRev,
            syncedRowRev: nextRowRev,
            syncedKeys: { ...(effective.syncedKeys ?? {}), [PIN_GROUP_KEY]: pinFp },
            ...epochField(passEpoch),
          };
          commit(cleaned);
          effective = cleaned;
        } else {
          const now = readLocal();
          commit({
            ...now,
            rowRev: Math.max(now.rowRev ?? 0, nextRowRev),
            syncedRowRev: nextRowRev,
            syncedKeys: { ...(now.syncedKeys ?? {}), [PIN_GROUP_KEY]: pinFp },
          });
        }
      };

      const { data: preRow, error: preErr, status: preStatus } = await supabase
        .from('user_settings')
        .select('*')
        .eq('user_pubkey', pubkey)
        .maybeSingle();
      if (preErr) recordSyncFault({ step: 'settings', status: preStatus, code: preErr.code || undefined });
      if (isMfaRefusal(preErr)) throw new MfaRequiredError();
      if (!preErr && preRow) {
        await attemptPinOnlyPush(preRow as RemoteRow, true);
      }
      if (report) report.readServer = false;
      return effective.settings;
    }

    let outgoing = effective.settings;
    // The row's lock settings, which the push carries instead of this
    // device's (DEVICE_SETTINGS). Null where no row was read.
    let account: UserSettings | null = null;
    // The row read above did not open (set in the catch below).
    let preRowUnopened = false;
    // The row as it opened, so the push can see which keys it lacks.
    let rowRaw: unknown = null;
    let prevObjRaw: unknown = null;
    let oldObjNonce: string | null = null;
    let firstSplit = false;
    let remoteRowRev = 0;
    let remoteObjRev = 0;

    const { data: preRow, error: preErr, status: preStatus } = await supabase
      .from('user_settings')
      .select('*')
      .eq('user_pubkey', pubkey)
      .maybeSingle();
    if (preErr) recordSyncFault({ step: 'settings', status: preStatus, code: preErr.code || undefined });
    if (isMfaRefusal(preErr)) throw new MfaRequiredError();
    if (preErr) {
      console.error('[settings] pre-push read failed - push deferred:', preErr);
      return effective.settings;
    }
    if (!preRow && adopting(effective)) {
      if (report) report.readServer = false;
      return effective.settings;
    }
    if (preRow && rowEpochUnknown(preRow as RemoteRow)) {
      if (report) report.readServer = false;
      return effective.settings;
    }
    if (preRow) {
      try {
        const openedPre = notesAt.where === 'storage'
          ? await openMaybeSplitRow(splitCtx, preRow as RemoteRow)
          : await (async (): Promise<OpenedRowResult> => {
              const { value, ring } = openSettingsRowAt(preRow as RemoteRow, passKey);
              if (hasSettingsObjectMark(value)) {
                const ptr = parseSettingsObjectRef(value);
                if (!ptr) throw new Error('settings row: malformed settings object pointer');
                if (ptrEpochUnknown(ptr.epoch)) return { status: 'epoch-unknown' };
                const r = revOfRaw(value);
                const healed = await resolveServerSplitRow(splitCtx, value as Record<string, unknown>, ptr, r, effective);
                if (healed.status !== 'ok') return { status: 'defer' };
                return { status: 'ok', combinedRaw: healed.combinedRaw, objRaw: healed.combinedRaw, ptr: null, remoteRowRev: healed.nextRev, remoteObjRev: healed.nextRev, rowOpenedByRing: ring, objOpenedByRing: ring };
              }
              const r = revOfRaw(value);
              return { status: 'ok', combinedRaw: value, objRaw: value, ptr: null, remoteRowRev: r, remoteObjRev: r, rowOpenedByRing: ring, objOpenedByRing: ring };
            })();
        if (openedPre.status === 'epoch-unknown' || openedPre.status === 'defer') {
          if (report) report.readServer = false;
          return effective.settings;
        }
        rowRaw = openedPre.combinedRaw;
        prevObjRaw = openedPre.objRaw;
        oldObjNonce = openedPre.ptr?.nonce ?? null;
        firstSplit = Boolean((notesAt.where === 'storage') && openedPre.ptr === null);
        remoteRowRev = openedPre.remoteRowRev;
        remoteObjRev = openedPre.remoteObjRev;

        const serverSettings = hydrateOver(effective.settings, rowRaw);
        account = serverSettings;
        const hasRowHistory = effective.everPulled || ((effective.syncedRowRev !== undefined));
        if (!effective.everPulled) {
          outgoing = mergeSettings(effective.settings, serverSettings, 'remote');
          if (hasRowHistory) {
            const useSplitRollback = notesAt.where === 'storage';
            const rowRolledBack = useSplitRollback
              ? remoteRowRev < syncedRowRevOf(effective) && (!adopting(effective) || openedPre.rowOpenedByRing)
              : serverSettings.settingsRev < effective.syncedRev && !adopting(effective);
            if (rowRolledBack) {
              logAuthEvent('settings:rollback-refused');
              console.warn('[settings] pre-push row is older than this device holds - keeping ours');
              if (effective.wrapWithheld) {
                console.warn('[settings] wrap unknown here and the server row is older - push deferred');
                return effective.settings;
              }
              outgoing = { ...outgoing, ...pickWrap(effective.settings) };
            } else if (effective.wrapWithheld) {
              outgoing = { ...outgoing, ...pickWrap(serverSettings) };
            } else if (effective.wrapUnknown) {
              outgoing = { ...outgoing, ...pickWrapFields(serverSettings) };
            } else if (effective.syncedKeys?.[PIN_GROUP_KEY] !== undefined) {
              outgoing = {
                ...outgoing,
                ...mergePinGroup(effective.settings, serverSettings, effective.syncedKeys, effective.wrapWithheld, markPinChangeLost),
              };
            }
          }
        } else if (pushIsRepair) {
          outgoing = mergeSettings(effective.settings, serverSettings, 'remote');
          outgoing.protectedViews = pushedViews(effective.settings.protectedViews, serverSettings.protectedViews, viewsBaseOf(effective.syncedKeys), holderOverMark(effective.syncedKeys, effective.everPulled, rowRaw, markClock));
        } else {
          outgoing = {
            ...effective.settings,
            ...mergeAtEverySyncPoint(effective.settings, serverSettings, 'local'),
            medications: mergeMedications(
              effective.settings.medications,
              serverSettings.medications
            ),
            trackerSettings: mergeTrackerSettings(
              effective.settings.trackerSettings,
              effective.settings.trackerSettings,
              serverSettings.trackerSettings
            ),
            notesCreated: Math.max(
              effective.settings.notesCreated,
              serverSettings.notesCreated
            ),
            milestonesSeen: [
              ...new Set([
                ...effective.settings.milestonesSeen,
                ...serverSettings.milestonesSeen,
              ]),
            ],
            firstSeenAt: olderStamp(
              effective.settings.firstSeenAt,
              serverSettings.firstSeenAt
            ),
            ratingDone: effective.settings.ratingDone || serverSettings.ratingDone,
            importPromptDismissed:
              effective.settings.importPromptDismissed || serverSettings.importPromptDismissed,
            clipperHintDismissed:
              effective.settings.clipperHintDismissed || serverSettings.clipperHintDismissed,
            dismissedSuggestions: mergeDismissedSuggestions(
              serverSettings.dismissedSuggestions,
              effective.settings.dismissedSuggestions
            ),
            settingsRev: Math.max(effective.settings.settingsRev, serverSettings.settingsRev),
          };
          const useSplitRollback = notesAt.where === 'storage';
          const rowRolledBack = useSplitRollback
            ? remoteRowRev < syncedRowRevOf(effective) && (!adopting(effective) || openedPre.rowOpenedByRing)
            : serverSettings.settingsRev < effective.syncedRev && !adopting(effective);
          const objRolledBack = useSplitRollback
            ? remoteObjRev < syncedObjRevOf(effective) && (!adopting(effective) || openedPre.objOpenedByRing)
            : rowRolledBack;
          if (effective.wrapWithheld) {
            if (rowRolledBack) {
              console.warn('[settings] wrap unknown here and the server row is older - push deferred');
              return effective.settings;
            }
            outgoing = { ...outgoing, ...pickWrap(serverSettings) };
          } else if (effective.wrapUnknown) {
            outgoing = { ...outgoing, ...pickWrapFields(serverSettings) };
          }
          if (!rowRolledBack || !objRolledBack) {
            outgoing = perKeyMerge(
              effective.settings,
              outgoing,
              serverSettings,
              effective.syncedKeys,
              effective.wrapWithheld,
              markPinChangeLost,
              holderOverMark(effective.syncedKeys, effective.everPulled, rowRaw, markClock),
              useSplitRollback ? { skipPin: rowRolledBack, skipContent: objRolledBack } : undefined,
            );
          }
        }
      } catch (err) {
        decryptFailed = true;
        preRowUnopened = true;
        console.error('[settings] pre-push merge decrypt failed:', err);
        recordSyncFault({ step: 'settings', code: 'decrypt' });
        if (!effective.everPulled || effective.wrapWithheld || effective.wrapUnknown) {
          return effective.settings;
        }
      }
    }

    outgoing = keepDeviceSettings(effective, outgoing);
    const storagePush = (notesAt.where === 'storage') && step3 !== null;
    const unheld = unheldToOmit(effective.syncedKeys, effective.everPulled, prevObjRaw ?? rowRaw, outgoing);
    const unbased = unbasedToMark(effective.syncedKeys, effective.everPulled, prevObjRaw ?? rowRaw, unheld, markClock);

    let payload: { user_pubkey: string; ciphertext: string; nonce: string; updated_at: string; key_epoch?: number };
    let nextRowRev = outgoing.settingsRev;
    let nextObjRev = outgoing.settingsRev;
    let newObjNonce: string | null = null;

    if (storagePush) {
      const objChanged = isDirtyObj(effective) || pushIsRepair || !preRow;
      nextRowRev = Math.max(localRowRevOf(effective), remoteRowRev + 1);
      nextObjRev = Math.max(localObjRevOf(effective), remoteObjRev + (objChanged || firstSplit ? 1 : 0));
      outgoing = { ...outgoing, settingsRev: Math.max(nextRowRev, nextObjRev) };
      const split = buildSplitBlobs(account ? withDeviceSettings(outgoing, account) : outgoing, {
        omitted: unheld,
        marked: unbased,
        prevRaw: prevObjRaw,
        now: markClock,
        rowRev: nextRowRev,
        objRev: nextObjRev,
        passEpoch,
        key: passKey,
      });
      const objTarget = step3!.settingsObject(split.objNonce);
      if (!objTarget) {
        recordSyncFault({ step: 'settings', code: 'storage-put' });
        if (report) report.readServer = false;
        return effective.settings;
      }
      let putRes: 'created' | 'exists';
      try {
        putRes = await notesAt.objects.put(objTarget, split.objCiphertext);
      } catch {
        recordSyncFault({ step: 'settings', code: 'storage-put' });
        if (report) report.readServer = false;
        return effective.settings;
      }
      if (putRes !== 'created') {
        recordSyncFault({ step: 'settings', code: 'storage-put' });
        if (report) report.readServer = false;
        return effective.settings;
      }
      newObjNonce = split.objNonce;
      payload = {
        user_pubkey: pubkey,
        ciphertext: bytesToBase64(split.rowCiphertext),
        nonce: split.rowNonce,
        updated_at: effective.updatedAt,
        ...epochColumn,
      };
    } else {
      const { ciphertext, nonce } = encryptJson(blobOf(account ? withDeviceSettings(outgoing, account) : outgoing, unheld, unbased, rowRaw, markClock), passKey);
      payload = {
        user_pubkey: pubkey,
        ciphertext: bytesToBase64(ciphertext),
        nonce: bytesToBase64(nonce),
        updated_at: effective.updatedAt,
        ...epochColumn,
      };
    }

    const settingsUpdate = supabase
      .from('user_settings')
      .update({
        ciphertext: payload.ciphertext,
        nonce: payload.nonce,
        updated_at: payload.updated_at,
        ...epochColumn,
      })
      .eq('user_pubkey', pubkey);
    const { data: updated, error: updateErr, status: updateStatus } = await onSameEpoch(
      onRowRead(
        preRowUnopened && preRow ? settingsUpdate : settingsUpdate.lte('updated_at', effective.updatedAt),
        preRow as RemoteRow | null,
      ),
      preRow as RemoteRow | null,
    ).select('user_pubkey');

    if (updateErr) recordSyncFault({ step: 'settings', status: updateStatus, code: updateErr.code || undefined });
    if (isMfaRefusal(updateErr)) throw new MfaRequiredError();
    if (isPhraseReplacedRefusal(updateErr)) throw phraseReplacedStop('write');
    if (updateErr) {
      if (storagePush && step3!.refusedForSure(updateErr)) queueObj(splitCtx, newObjNonce);
      console.error('[settings] push failed:', updateErr);
    } else if (!updated || updated.length === 0) {
      // Two possibilities: server has a newer row (conflict), or no
      // row exists yet (first-time user). Check which.
      const { data: existing, error: existingErr, status: existingStatus } = await supabase
        .from('user_settings')
        .select('*')
        .eq('user_pubkey', pubkey)
        .maybeSingle();
      if (existingErr) recordSyncFault({ step: 'settings', status: existingStatus, code: existingErr.code || undefined });
      if (isMfaRefusal(existingErr)) throw new MfaRequiredError();

      if (existingErr) {
        if (storagePush) queueObj(splitCtx, newObjNonce);
        if (report) report.readServer = false;
        return effective.settings;
      }
      if (existing && rowEpochUnknown(existing as RemoteRow)) {
        if (storagePush) queueObj(splitCtx, newObjNonce);
        if (report) report.readServer = false;
        return effective.settings;
      }
      if (!existing && adopting(effective)) {
        if (storagePush) queueObj(splitCtx, newObjNonce);
        if (report) report.readServer = false;
        return effective.settings;
      }
      if (!existing) {
        // No row - first-time insert, reusing the SAME s/<newObjNonce> uploaded above.
        const { error: insertErr, status: insertStatus } = await supabase
          .from('user_settings')
          .insert(payload);
        if (insertErr) recordSyncFault({ step: 'settings', status: insertStatus, code: insertErr.code || undefined });
        if (isMfaRefusal(insertErr)) throw new MfaRequiredError();
        if (isPhraseReplacedRefusal(insertErr)) throw phraseReplacedStop('write');
        if (insertErr) {
          if (storagePush && step3!.refusedForSure(insertErr)) queueObj(splitCtx, newObjNonce);
          console.error('[settings] insert failed:', insertErr);
        } else {
          finalServerNonce = payload.nonce;
          if (storagePush && newObjNonce) {
            await (await import('../ownStorageVersionList')).recordVersionListSettings({ nonce: newObjNonce, epoch: passEpoch }).catch(() => {});
          }
          const current = readLocal();
          if (!savedSince(snapshot)) {
            const committedSettings = storagePush ? outgoing : current.settings;
            const cleaned: LocalCache = {
              ...current,
              settings: committedSettings,
              dirty: false,
              everPulled: true,
              wrapWithheld: false,
              syncedRev: committedSettings.settingsRev,
              syncedKeys: syncedKeysOf(committedSettings, true),
              ...epochField(passEpoch),
              ...(storagePush && newObjNonce ? {
                rowRev: nextRowRev,
                syncedRowRev: nextRowRev,
                objRev: nextObjRev,
                syncedObjRev: nextObjRev,
                dirtyRow: false,
                dirtyObj: false,
                settingsObjNonce: newObjNonce,
              } : {}),
            };
            commit(cleaned);
            effective = cleaned;
          } else {
            advanceBase(outgoing, [], [], storagePush && newObjNonce ? { rowRev: nextRowRev, objRev: nextObjRev, objNonce: newObjNonce } : undefined);
          }
        }
      } else {
        // Conflict: server is newer. First update definitely matched 0 rows.
        if (storagePush) queueObj(splitCtx, newObjNonce);
        console.warn('[settings] conflict detected - merging');
        try {
          const openedConflict = storagePush
            ? await openMaybeSplitRow(splitCtx, existing as RemoteRow)
            : await (async (): Promise<OpenedRowResult> => {
                const { value, ring } = openSettingsRowAt(existing as RemoteRow, passKey);
                if (hasSettingsObjectMark(value)) {
                  const ptr = parseSettingsObjectRef(value);
                  if (!ptr) throw new Error('settings row: malformed settings object pointer');
                  if (ptrEpochUnknown(ptr.epoch)) return { status: 'epoch-unknown' };
                  const r = revOfRaw(value);
                  const healed = await resolveServerSplitRow(splitCtx, value as Record<string, unknown>, ptr, r, effective);
                  if (healed.status !== 'ok') return { status: 'defer' };
                  return { status: 'ok', combinedRaw: healed.combinedRaw, objRaw: healed.combinedRaw, ptr: null, remoteRowRev: healed.nextRev, remoteObjRev: healed.nextRev, rowOpenedByRing: ring, objOpenedByRing: ring };
                }
                const r = revOfRaw(value);
                return { status: 'ok', combinedRaw: value, objRaw: value, ptr: null, remoteRowRev: r, remoteObjRev: r, rowOpenedByRing: ring, objOpenedByRing: ring };
              })();
          if (openedConflict.status === 'epoch-unknown' || openedConflict.status === 'defer') {
            if (report) report.readServer = false;
            return effective.settings;
          }
          const conflictRaw = openedConflict.combinedRaw;
          const serverSettings = hydrateOver(outgoing, conflictRaw);
          const hasRowHistory = effective.everPulled || ((effective.syncedRowRev !== undefined));
          const rowRolledBack = storagePush
            ? hasRowHistory && openedConflict.remoteRowRev < syncedRowRevOf(effective) && (!adopting(effective) || openedConflict.rowOpenedByRing)
            : hasRowHistory && serverSettings.settingsRev < effective.syncedRev && !adopting(effective);
          const objRolledBack = storagePush
            ? effective.everPulled && openedConflict.remoteObjRev < syncedObjRevOf(effective) && (!adopting(effective) || openedConflict.objOpenedByRing)
            : rowRolledBack;
          if (rowRolledBack || objRolledBack) {
            logAuthEvent('settings:rollback-refused');
            console.warn('[settings] conflict row is older than this device holds - keeping ours');
          }
          let merged: UserSettings;
          if (rowRolledBack && objRolledBack) {
            merged = {
              ...outgoing,
              ...mergeAtEverySyncPoint(outgoing, serverSettings, 'local'),
              ...(effective.wrapWithheld ? pickWrap(serverSettings) : effective.wrapUnknown ? pickWrapFields(serverSettings) : {}),
            };
          } else if (storagePush && (rowRolledBack || objRolledBack)) {
            if (rowRolledBack && effective.wrapWithheld) {
              console.warn('[settings] wrap unknown here and the server row is older - push deferred');
              if (report) report.readServer = false;
              return effective.settings;
            }
            if (!effective.everPulled) {
              merged = {
                ...mergeSettings(outgoing, serverSettings, 'remote'),
                ...pickWrap(effective.settings),
              };
            } else {
              const baseMerged = objRolledBack
                ? { ...outgoing, ...mergeAtEverySyncPoint(outgoing, serverSettings, 'local') }
                : { ...mergeSettings(outgoing, serverSettings, 'local'), ...pickWrap(outgoing) };
              merged = perKeyMerge(
                effective.settings,
                baseMerged,
                serverSettings,
                effective.syncedKeys,
                effective.wrapWithheld,
                markPinChangeLost,
                holderOverMark(effective.syncedKeys, effective.everPulled, conflictRaw, markClock),
                { skipPin: rowRolledBack, skipContent: objRolledBack },
              );
              if (!rowRolledBack && effective.wrapWithheld) merged = { ...merged, ...pickWrap(serverSettings) };
              else if (!rowRolledBack && effective.wrapUnknown) merged = { ...merged, ...pickWrapFields(serverSettings) };
            }
          } else {
            merged = effective.everPulled
              ? perKeyMerge(effective.settings, mergeSettings(outgoing, serverSettings, 'local'), serverSettings, effective.syncedKeys, effective.wrapWithheld, markPinChangeLost, holderOverMark(effective.syncedKeys, effective.everPulled, conflictRaw, markClock))
              : mergeSettings(outgoing, serverSettings, 'remote');
            if (!effective.everPulled && hasRowHistory) {
              if (effective.wrapWithheld) {
                merged = { ...merged, ...pickWrap(serverSettings) };
              } else if (effective.wrapUnknown) {
                merged = { ...merged, ...pickWrapFields(serverSettings) };
              } else if (effective.syncedKeys?.[PIN_GROUP_KEY] !== undefined) {
                merged = {
                  ...merged,
                  ...mergePinGroup(effective.settings, serverSettings, effective.syncedKeys, effective.wrapWithheld, markPinChangeLost),
                };
              }
            }
          }
          const mergedAt = new Date().toISOString();
          const mergedUnheld = unheldToOmit(effective.syncedKeys, effective.everPulled, openedConflict.objRaw, merged);
          const mergedUnbased = unbasedToMark(effective.syncedKeys, effective.everPulled, openedConflict.objRaw, mergedUnheld, markClock);
          let kept = keepDeviceSettings(effective, merged, outgoing);

          let mergeRowCiphertext: string;
          let mergeRowNonce: string;
          let mergedRowRev = kept.settingsRev;
          let mergedObjRev = kept.settingsRev;
          let mergedObjNonce: string | null = null;

          if (storagePush) {
            mergedRowRev = Math.max(localRowRevOf(effective), openedConflict.remoteRowRev + 1);
            mergedObjRev = Math.max(localObjRevOf(effective), openedConflict.remoteObjRev + 1);
            merged = { ...merged, settingsRev: Math.max(mergedRowRev, mergedObjRev) };
            kept = { ...kept, settingsRev: Math.max(mergedRowRev, mergedObjRev) };
            const mSplit = buildSplitBlobs(withDeviceSettings(merged, serverSettings), {
              omitted: mergedUnheld,
              marked: mergedUnbased,
              prevRaw: openedConflict.objRaw,
              now: markClock,
              rowRev: mergedRowRev,
              objRev: mergedObjRev,
              passEpoch,
              key: passKey,
            });
            const mTarget = step3!.settingsObject(mSplit.objNonce);
            if (!mTarget) {
              recordSyncFault({ step: 'settings', code: 'storage-put' });
              if (report) report.readServer = false;
              return effective.settings;
            }
            let mPut: 'created' | 'exists';
            try {
              mPut = await notesAt.objects.put(mTarget, mSplit.objCiphertext);
            } catch {
              recordSyncFault({ step: 'settings', code: 'storage-put' });
              if (report) report.readServer = false;
              return effective.settings;
            }
            if (mPut !== 'created') {
              recordSyncFault({ step: 'settings', code: 'storage-put' });
              if (report) report.readServer = false;
              return effective.settings;
            }
            mergedObjNonce = mSplit.objNonce;
            mergeRowCiphertext = bytesToBase64(mSplit.rowCiphertext);
            mergeRowNonce = mSplit.rowNonce;
          } else {
            const enc = encryptJson(blobOf(withDeviceSettings(merged, serverSettings), mergedUnheld, mergedUnbased, conflictRaw, markClock), passKey);
            mergeRowCiphertext = bytesToBase64(enc.ciphertext);
            mergeRowNonce = bytesToBase64(enc.nonce);
          }

          const { data: mergedRows, error: mergeErr, status: mergeStatus } = await onSameEpoch(
            onRowRead(supabase
              .from('user_settings')
              .update({
                ciphertext: mergeRowCiphertext,
                nonce: mergeRowNonce,
                updated_at: mergedAt,
                ...epochColumn,
              })
              .eq('user_pubkey', pubkey)
              .lte('updated_at', existing.updated_at), existing as RemoteRow),
            existing as RemoteRow,
          ).select('user_pubkey');
          if (mergeErr) recordSyncFault({ step: 'settings', status: mergeStatus, code: mergeErr.code || undefined });
          if (isMfaRefusal(mergeErr)) throw new MfaRequiredError();
          if (isPhraseReplacedRefusal(mergeErr)) throw phraseReplacedStop('write');
          if (mergeErr) {
            if (storagePush && step3!.refusedForSure(mergeErr)) queueObj(splitCtx, mergedObjNonce);
            console.error('[settings] merge push failed:', mergeErr);
          } else if (!mergedRows || mergedRows.length === 0) {
            if (storagePush) queueObj(splitCtx, mergedObjNonce);
            console.warn('[settings] the row changed again during the merge - the next pass retries');
          } else {
            finalServerNonce = mergeRowNonce;
            if (storagePush) queueObj(splitCtx, openedConflict.ptr?.nonce);
            if (storagePush && mergedObjNonce) {
              await (await import('../ownStorageVersionList')).recordVersionListSettings({ nonce: mergedObjNonce, epoch: passEpoch }).catch(() => {});
            }
            if (!savedSince(snapshot)) {
              effective = {
                settings: kept,
                updatedAt: mergedAt,
                dirty: false,
                everPulled: true,
                wrapWithheld: false,
                syncedRev: kept.settingsRev,
                syncedKeys: syncedKeysOf(kept, true, mergedUnheld, mergedUnbased),
                ...epochField(passEpoch),
                ...(storagePush && mergedObjNonce ? {
                  rowRev: mergedRowRev,
                  syncedRowRev: mergedRowRev,
                  objRev: mergedObjRev,
                  syncedObjRev: mergedObjRev,
                  dirtyRow: false,
                  dirtyObj: false,
                  settingsObjNonce: mergedObjNonce,
                } : {}),
              };
              commit(effective);
            } else {
              advanceBase(kept, mergedUnheld, mergedUnbased, storagePush && mergedObjNonce ? { rowRev: mergedRowRev, objRev: mergedObjRev, objNonce: mergedObjNonce } : undefined);
            }
          }
        } catch (err) {
          if (err instanceof MfaRequiredError || err instanceof PhraseReplacedError) throw err;
          decryptFailed = true;
          console.error('[settings] merge decrypt failed:', err);
          recordSyncFault({ step: 'settings', code: 'decrypt' });
        }
      }
    } else {
      // Update succeeded - queue superseded s/<oldObjNonce> and clear dirty.
      finalServerNonce = payload.nonce;
      if (storagePush) queueObj(splitCtx, oldObjNonce);
      if (storagePush && newObjNonce) {
        await (await import('../ownStorageVersionList')).recordVersionListSettings({ nonce: newObjNonce, epoch: passEpoch }).catch(() => {});
      }
      const current = readLocal();
      if (!savedSince(snapshot)) {
        const cleaned: LocalCache = {
          settings: outgoing,
          updatedAt: current.updatedAt,
          dirty: false,
          everPulled: true,
          wrapWithheld: false,
          syncedRev: outgoing.settingsRev,
          syncedKeys: syncedKeysOf(outgoing, true, unheld, unbased),
          ...epochField(passEpoch),
          ...(storagePush && newObjNonce ? {
            rowRev: nextRowRev,
            syncedRowRev: nextRowRev,
            objRev: nextObjRev,
            syncedObjRev: nextObjRev,
            dirtyRow: false,
            dirtyObj: false,
            settingsObjNonce: newObjNonce,
          } : {}),
        };
        commit(cleaned);
        effective = cleaned;
      } else {
        advanceBase(outgoing, unheld, unbased, storagePush && newObjNonce ? { rowRev: nextRowRev, objRev: nextObjRev, objNonce: newObjNonce } : undefined);
      }
    }
  }

  if ((notesAt.where === 'storage') && !signedOutSince(signedInAt)) {
    const devId = typeof window !== 'undefined' && window.localStorage ? getDeviceId(pubkey) : null;
    if (devId) {
      await (await import('../ownStorageVersionList')).publishVersionListIfDue({
        supabase,
        pubkey,
        deviceId: devId,
        encryptionKey: passKey,
        objects: notesAt.objects,
        epoch: currentKeyEpoch(),
        ringCopies: ringKeyCopies,
      }).catch(() => {});
    }
  }
  const readServerOk = !pullErr && !decryptFailed && !readLocal().dirty && !((notesAt.where === 'unreachable'));
  if (readServerOk && !signedOutSince(signedInAt) && hasSettingsPulled()) {
    settingsState.lastSyncedSettings = { pubkey, nonce: finalServerNonce };
  }
  if (report) report.readServer = readServerOk;
  return effective.settings;
  } finally {
    passKey.fill(0);
    if (step3 && unnamed.length > 0) {
      await step3.queueNames(supabase, pubkey, unnamed, 'settings').catch(() => {});
    }
  }
}
