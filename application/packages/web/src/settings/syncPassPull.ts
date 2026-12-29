// Pull phase of the settings sync pass: server/storage read, S5 PIN-only pull,
// split-row heal, freshness-counter rollback refusal, and repair detection.
import { isMfaRefusal, MfaRequiredError } from '../mfaStep';
import { encryptJson, bytesToBase64 } from '@notes/shared';
import { logAuthEvent } from '../authDiag';
import { isServerWriteBlocked } from '../syncPause';
import { folderTreesEqual } from '../folders';
import { itemStylesEqual } from '../itemStyles';
import { deviceLabelsEqual } from '../deviceLabels';
import { extensionKeysEqual } from '../extensionKeys';
import { customThemesEqual } from '../customThemes';
import { customIconsEqual } from '../customIcons';
import { graphViewsEqual } from '../graphViews';
import { smartViewsEqual } from '../smartViews';
import { dateCountersEqual } from '../dateCounters/model';
import { calendarFeedsEqual } from '../calendarFeeds';
import { formatBarSettingsEqual } from '../formatBar';
import { dashboardSettingsEqual } from '../dashboard/dashboardLayout';
import { pinnedTabsEqual } from '../pinnedTabs';
import { defaultTemplatesEqual } from '../templates/defaultTemplates';
import { spaceSlotsEqual } from '../spaces';
import type { UserSettings } from '../userSettingsShape';
import { epochOf } from '../keyRing';
import { isPhraseReplacedRefusal, phraseReplacedStop } from '../phraseReplaced';
import { type LocalCache, epochField } from './cacheShape';
import { hydrate, keptNewerScalar, markedLists, templatesOf, hydrateOver, olderStamp, PIN_GROUP_KEY } from './hydrate';
import { mergeMarkedLists, unbasedAfterPull, unheldAfterPull, fingerprint, pinGroupOf, syncedKeysOf, pickWrap, mergeMedications, mergeTrackerSettings, mergeAtEverySyncPoint } from './merge';
import { type RemoteRow, onSameEpoch, onRowRead, type SettingsObjectRef, hasSettingsObjectMark, parseSettingsObjectRef, openSettingsObjectAt, revOfRaw, combineSplitRaw, syncedRowRevOf, syncedObjRevOf, isDirtyRow, openSettingsRowAt, SettingsRollbackError } from './splitStorage';
import { settingsState, readLocal, savedSince, rowEpochUnknown, ptrEpochUnknown } from './cache';
import { resolveServerSplitRow } from './splitSyncPass';
import { keepDeviceSettings, type SyncPassCtx, type SyncPassState } from './syncPassShared';

type PullPhaseResult =
  | { kind: 'return'; settings: UserSettings }
  | { kind: 'continue'; pullErr: unknown; state: SyncPassState };

export async function pullSettingsPhase(ctx: SyncPassCtx, local: LocalCache): Promise<PullPhaseResult> {
  const { supabase, pubkey, passKey, epochColumn, markClock, notesAt, step3, splitCtx, report, adopting, asRead, commit } = ctx;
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

  if (pullErr) splitCtx.reportFault({ step: 'settings', status: pullStatus, code: pullErr.code || undefined });
  if (isMfaRefusal(pullErr)) throw new MfaRequiredError();
  if (pullErr) {
    console.error('[settings] pull failed:', pullErr);
  } else if (remoteRow && rowEpochUnknown(remoteRow as RemoteRow)) {
    if (report) report.readServer = false;
    return { kind: 'return', settings: local.settings };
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
              return { kind: 'return', settings: local.settings };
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
              ...local.syncedKeys,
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
            splitCtx.reportFault({ step: 'settings', code: 'decrypt' });
          }
        }
      }
    } else {
      // Another device can write a different policy at the same millisecond.
      // Only a locally accepted nonce lets this pass reuse that timestamp.
      const accepted = settingsState.lastSyncedSettings;
      const needsRead = Date.parse(row.updated_at) !== Date.parse(local.updatedAt) || local.wrapWithheld ||
        accepted?.pubkey !== pubkey || accepted.nonce !== row.nonce || accepted.trashDays !== local.settings.autoDeleteTrashDays;
      const shouldInspect =
        !local.dirty &&
        (needsRead ||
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
            needsRead ||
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
                return { kind: 'return', settings: local.settings };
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
                  return { kind: 'return', settings: local.settings };
                }
                const prevUpdatedMs = Date.parse(row.updated_at);
                const healUpdatedAt = new Date(
                  Math.max(Date.now(), Number.isFinite(prevUpdatedMs) ? prevUpdatedMs + 1 : 0),
                ).toISOString();
                const healEnc = encryptJson(healed.combinedRaw, passKey);
                if (isServerWriteBlocked()) {
                  if (report) report.readServer = false;
                  return { kind: 'return', settings: local.settings };
                }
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
                if (healErr) splitCtx.reportFault({ step: 'settings', status: healStatus, code: healErr.code || undefined });
                if (isMfaRefusal(healErr)) throw new MfaRequiredError();
                if (isPhraseReplacedRefusal(healErr)) throw phraseReplacedStop('write');
                if (healErr || !healedRows || healedRows.length === 0) {
                  if (report) report.readServer = false;
                  return { kind: 'return', settings: local.settings };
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
                  splitCtx.reportFault({ step: 'settings', code: 'storage' });
                  if (report) report.readServer = false;
                  return { kind: 'return', settings: local.settings };
                }
                if (objBytes === null) {
                  splitCtx.reportFault({ step: 'settings', code: 'storage-missing' });
                  if (report) report.readServer = false;
                  return { kind: 'return', settings: local.settings };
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
            // local app lock off.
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
            remoteSettings.launchFirstSeenAt = olderStamp(
              local.settings.launchFirstSeenAt,
              remoteSettings.launchFirstSeenAt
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
              !smartViewsEqual(pulled.smartViews, remoteSettings.smartViews) ||
              !dateCountersEqual(pulled.dateCounters, remoteSettings.dateCounters) ||
              !calendarFeedsEqual(pulled.calendarFeeds, remoteSettings.calendarFeeds) ||
              !formatBarSettingsEqual(pulled.formatBar, remoteSettings.formatBar) ||
              !dashboardSettingsEqual(pulled.dashboard, remoteSettings.dashboard) ||
              !pinnedTabsEqual(pulled.pinnedTabs, remoteSettings.pinnedTabs) ||
              !defaultTemplatesEqual(pulled.defaultTemplates, remoteSettings.defaultTemplates) ||
              JSON.stringify(pulled.writingDays) !== JSON.stringify(remoteSettings.writingDays) ||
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
              dirtyRow: err.which === 'obj' ? (now.dirtyRow ?? false) : true,
              dirtyObj: err.which === 'row' ? (now.dirtyObj ?? false) : true,
            };
            commit(effective);
          } else {
            decryptFailed = true;
            console.error('[settings] decrypt failed:', err);
            splitCtx.reportFault({ step: 'settings', code: 'decrypt' });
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

  return { kind: 'continue', pullErr, state: { finalServerNonce, effective, decryptFailed, pushIsRepair } };
}
