/**
 * Synced user settings.
 *
 * The one and only cross-device user preference blob, end-to-end
 * encrypted with the same phrase-derived key as notes. The full field
 * list is the UserSettings type in userSettingsShape.ts; favoriteTags holds the tags
 * pinned by the user, shown in a "Favorites" section above the
 * regular Tags list.
 *
 * Shape is intentionally forward-compatible: new fields default to
 * sensible values at decode time so older clients never crash on
 * newer blobs, and newer clients tolerate missing keys from older
 * blobs.
 *
 * Storage:
 *   - In-memory React state (the caller owns this)
 *   - localStorage.`privacynotes.settings` - local cache so the UI
 *     paints instantly on reload, before the network sync lands. On a
 *     device the user marked untrusted it never carries the PIN wrap
 *     fields; see the note above LocalCache.
 *   - public.user_settings row on Supabase - remote truth. A dirty
 *     device merges key by key against its last synced base before it
 *     pushes (perKeyMerge), and some settings merge by their own rule.
 *
 * All server I/O goes through `syncUserSettings`, which does a
 * pull-then-push pass just like notes/sync.ts. It's safe to call
 * this repeatedly - it no-ops when nothing is dirty and remote is
 * up to date.
 */

// The settings sync lives in settings/: hydrate.ts (reading a blob, the field
// sets), merge.ts (the merge rules), splitStorage.ts (the split row of own
// storage), cache.ts (the local cache and the module state), binder.ts,
// splitSyncPass.ts and syncPass.ts (the pass). This file is its one public
// entry point. The lines below stay in this order: the modules syncPass.ts
// imports load before cache.ts registers its key handlers.
export { hydrateKnownSettings, alertDefaults, DEVICE_SETTINGS } from './settings/hydrate';
export { readSettingsRowForChange, syncUserSettings, type ChangeSettingsState } from './settings/syncPass';
export { UNBOUND_SETTINGS, settingsBinder, type BindSetting, type BoundSetting, type SettingBinding } from './settings/binder';
export { takePinChangeLost, loadLocalSettings, saveLocalSettings, updateLocalSettings, hasUnpushedSettings, hasSettingsPulled, setPendingSettingsTick, clearLocalSettings, tabPinWrapKeys, clearTabPinWrapCopy, isPinWrapWithheld, settingsKeyEpoch, saveCredential } from './settings/cache';
export { isPinGroupField, hasSettingsObjectMark, parseSettingsObjectRef, openSettingsObjectAt, buildSplitRowPlain, buildSplitBlobs, revOfRaw, combineSplitRaw, settingsFromRestoredObject, openSettingsRowAt, type SettingsObjectRef } from './settings/splitStorage';

// The settings shape and its defaults live in userSettingsShape.ts; callers
// keep importing them from here.
export { checkedTaskBehavior, defaultSettings, toggleHiddenView, isShownInAll, withCredentialChanges, type CalendarSettings, type CheckedTaskBehavior, type CheckInSettings, type ImageSwitch, type SpaceSaverLevel, type UserSettings } from './userSettingsShape';
