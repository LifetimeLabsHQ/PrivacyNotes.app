// Push phase of the settings sync pass: S5 PIN-only push, pre-push 3-way merge,
// split/unsplit payload encryption, conditional update, and first-time insert.
import { isMfaRefusal, MfaRequiredError } from '../mfaStep';
import { encryptJson, bytesToBase64 } from '@notes/shared';
import { logAuthEvent } from '../authDiag';
import { recordSyncFault } from '../syncFaults';
import type { UserSettings } from '../userSettingsShape';
import { isPhraseReplacedRefusal, phraseReplacedStop } from '../phraseReplaced';
import { mergeDismissedSuggestions } from '../dismissedSuggestions';
import { type LocalCache, epochField } from './cacheShape';
import { hydrate, unbasedToMark, holderOverMark, blobOf, unheldToOmit, hydrateOver, olderStamp, withDeviceSettings, PIN_GROUP_KEY } from './hydrate';
import { pushedViews, viewsBaseOf, fingerprint, pinGroupOf, syncedKeysOf, mergePinGroup, perKeyMerge, type PinWrapFields, pickWrap, pickWrapFields, mergeMedications, mergeTrackerSettings, mergeAtEverySyncPoint, mergeSettings } from './merge';
import { type RemoteRow, onSameEpoch, onRowRead, hasSettingsObjectMark, parseSettingsObjectRef, buildSplitRowPlain, buildSplitBlobs, revOfRaw, syncedRowRevOf, syncedObjRevOf, localRowRevOf, localObjRevOf, isDirtyRow, isDirtyObj, openSettingsRowAt } from './splitStorage';
import { markPinChangeLost, readLocal, savedSince, rowEpochUnknown, ptrEpochUnknown } from './cache';
import { queueObj, resolveServerSplitRow, type OpenedRowResult, openMaybeSplitRow } from './splitSyncPass';
import { keepDeviceSettings, type SyncPassCtx, type SyncPassEarlyExit, type SyncPassState } from './syncPassShared';
import { mergeAndPushSettingsConflict } from './syncPassConflict';

export async function pushSettingsPhase(ctx: SyncPassCtx, state: SyncPassState): Promise<SyncPassEarlyExit | null> {
  const { supabase, pubkey, passKey, passEpoch, epochColumn, markClock, notesAt, step3, splitCtx, report, adopting, commit, advanceBase } = ctx;
  let { finalServerNonce, effective, decryptFailed } = state;
  const { pushIsRepair } = state;
  try {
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
        return { earlyReturn: effective.settings };
      }
      if (!isDirtyRow(effective) || effective.wrapWithheld || effective.wrapUnknown) {
        if (report) report.readServer = false;
        return { earlyReturn: effective.settings };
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
            syncedKeys: { ...effective.syncedKeys, [PIN_GROUP_KEY]: pinFp },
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
            syncedKeys: { ...now.syncedKeys, [PIN_GROUP_KEY]: pinFp },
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
      return { earlyReturn: effective.settings };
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
      return { earlyReturn: effective.settings };
    }
    if (!preRow && adopting(effective)) {
      if (report) report.readServer = false;
      return { earlyReturn: effective.settings };
    }
    if (preRow && rowEpochUnknown(preRow as RemoteRow)) {
      if (report) report.readServer = false;
      return { earlyReturn: effective.settings };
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
          return { earlyReturn: effective.settings };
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
                return { earlyReturn: effective.settings };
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
              return { earlyReturn: effective.settings };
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
          return { earlyReturn: effective.settings };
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
        return { earlyReturn: effective.settings };
      }
      let putRes: 'created' | 'exists';
      try {
        putRes = await notesAt.objects.put(objTarget, split.objCiphertext);
      } catch {
        recordSyncFault({ step: 'settings', code: 'storage-put' });
        if (report) report.readServer = false;
        return { earlyReturn: effective.settings };
      }
      if (putRes !== 'created') {
        recordSyncFault({ step: 'settings', code: 'storage-put' });
        if (report) report.readServer = false;
        return { earlyReturn: effective.settings };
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
        return { earlyReturn: effective.settings };
      }
      if (existing && rowEpochUnknown(existing as RemoteRow)) {
        if (storagePush) queueObj(splitCtx, newObjNonce);
        if (report) report.readServer = false;
        return { earlyReturn: effective.settings };
      }
      if (!existing && adopting(effective)) {
        if (storagePush) queueObj(splitCtx, newObjNonce);
        if (report) report.readServer = false;
        return { earlyReturn: effective.settings };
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
        Object.assign(state, { finalServerNonce, effective, decryptFailed });
        try {
          const conflictExit = await mergeAndPushSettingsConflict(ctx, state, { snapshot, outgoing, newObjNonce, existing: existing as RemoteRow });
          if (conflictExit) return conflictExit;
        } finally {
          ({ finalServerNonce, effective, decryptFailed } = state);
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
  return null;
  } finally {
    Object.assign(state, { finalServerNonce, effective, decryptFailed });
  }
}
