/**
 * Synced user settings: the one cross-device preference blob, end-to-end
 * encrypted with the same phrase-derived key as notes. New fields default at
 * decode time so older and newer clients tolerate each other's blobs. The
 * local cache never carries the PIN wrap fields on an untrusted device.
 */

// The settings sync lives in settings/: hydrate.ts (reading a blob, the field
// sets), merge.ts (the merge rules), splitStorage.ts (the split row of own
// storage), cache.ts (the local cache and the module state), binder.ts,
// splitSyncPass.ts and syncPass.ts (the pass). This file is its one public
// entry point. The lines below stay in this order: the modules syncPass.ts
// imports load before cache.ts registers its key handlers.
export { hydrateKnownSettings, alertDefaults, DEVICE_SETTINGS } from './settings/hydrate';
export { mergeWritingDays } from './settings/merge';
export { readSettingsRowForChange, syncUserSettings, type ChangeSettingsState } from './settings/syncPass';
export { UNBOUND_SETTINGS, settingsBinder, type BindSetting, type BoundSetting, type SettingBinding } from './settings/binder';
export { takePinChangeLost, loadLocalSettings, saveLocalSettings, updateLocalSettings, hasUnpushedSettings, hasSettingsPulled, localSettingsCleanupMeta, setPendingSettingsTick, clearLocalSettings, tabPinWrapKeys, clearTabPinWrapCopy, isPinWrapWithheld, settingsKeyEpoch, saveCredential } from './settings/cache';
export { isPinGroupField, hasSettingsObjectMark, parseSettingsObjectRef, openSettingsObjectAt, buildSplitRowPlain, buildSplitBlobs, revOfRaw, combineSplitRaw, settingsFromRestoredObject, openSettingsRowAt, type SettingsObjectRef } from './settings/splitStorage';

// The settings shape and its defaults live in userSettingsShape.ts; callers
// keep importing them from here.
export { checkedTaskBehavior, defaultSettings, toggleHiddenView, isShownInAll, withCredentialChanges, type CalendarSettings, type CheckedTaskBehavior, type CheckInSettings, type ImageSwitch, type SpaceSaverLevel, type UserSettings } from './userSettingsShape';
export { trashPolicyNonce } from './settings/cache';
