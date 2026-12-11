// Conflict merge-and-repush phase of the settings sync pass when a conditional
// update matches 0 rows against a newer server row.
import { isMfaRefusal, MfaRequiredError } from '../mfaStep';
import { encryptJson, bytesToBase64 } from '@notes/shared';
import { logAuthEvent } from '../authDiag';
import { recordSyncFault } from '../syncFaults';
import type { UserSettings } from '../userSettingsShape';
import { isPhraseReplacedRefusal, PhraseReplacedError, phraseReplacedStop } from '../phraseReplaced';
import { type LocalCache, epochField } from './cacheShape';
import { unbasedToMark, holderOverMark, blobOf, unheldToOmit, hydrateOver, withDeviceSettings, PIN_GROUP_KEY } from './hydrate';
import { syncedKeysOf, mergePinGroup, perKeyMerge, pickWrap, pickWrapFields, mergeAtEverySyncPoint, mergeSettings } from './merge';
import { type RemoteRow, onSameEpoch, onRowRead, hasSettingsObjectMark, parseSettingsObjectRef, buildSplitBlobs, revOfRaw, syncedRowRevOf, syncedObjRevOf, localRowRevOf, localObjRevOf, openSettingsRowAt } from './splitStorage';
import { markPinChangeLost, savedSince, ptrEpochUnknown } from './cache';
import { queueObj, resolveServerSplitRow, type OpenedRowResult, openMaybeSplitRow } from './splitSyncPass';
import { keepDeviceSettings, type SyncPassCtx, type SyncPassEarlyExit, type SyncPassState } from './syncPassShared';

type ConflictMergeInputs = {
  snapshot: LocalCache;
  outgoing: UserSettings;
  newObjNonce: string | null;
  existing: RemoteRow;
};

export async function mergeAndPushSettingsConflict(
  ctx: SyncPassCtx,
  state: SyncPassState,
  inputs: ConflictMergeInputs,
): Promise<SyncPassEarlyExit | null> {
  const { supabase, pubkey, passKey, passEpoch, epochColumn, markClock, notesAt, step3, splitCtx, report, adopting, commit, advanceBase } = ctx;
  const { snapshot, outgoing, newObjNonce, existing } = inputs;
  const storagePush = (notesAt.where === 'storage') && step3 !== null;
  let { finalServerNonce, effective, decryptFailed } = state;
  try {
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
        return { earlyReturn: effective.settings };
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
          return { earlyReturn: effective.settings };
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
          return { earlyReturn: effective.settings };
        }
        let mPut: 'created' | 'exists';
        try {
          mPut = await notesAt.objects.put(mTarget, mSplit.objCiphertext);
        } catch {
          recordSyncFault({ step: 'settings', code: 'storage-put' });
          if (report) report.readServer = false;
          return { earlyReturn: effective.settings };
        }
        if (mPut !== 'created') {
          recordSyncFault({ step: 'settings', code: 'storage-put' });
          if (report) report.readServer = false;
          return { earlyReturn: effective.settings };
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
    return null;
  } finally {
    state.finalServerNonce = finalServerNonce;
    state.effective = effective;
    state.decryptFailed = decryptFailed;
  }
}
