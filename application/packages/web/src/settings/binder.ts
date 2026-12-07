// The binder a settings pane reads and writes one setting through. Part of
// the settings sync; userSettings.ts is the public entry point.
import { CREDENTIAL_FIELDS, type UserSettings } from '../userSettingsShape';

/**
 * The settings no pane may write through `settingsBinder`, because each has
 * its own writer:
 * - the PIN group, the PIN wrap, the app lock and biometric unlock
 *   (`CREDENTIAL_FIELDS`): Security and the lock, through
 *   `withCredentialChanges`;
 * - the lock windows (`DEVICE_SETTINGS` without its `appLockEnabled`, which is
 *   a credential field above): Security, which first ends a PIN window the
 *   new value has already run out;
 * - the counters (`settingsRev`, `notesCreated`): the save and the note counter;
 * - `extensionKeys`: the browser extension's pairing;
 * - `editorMode`: NotesView flushes the open note's typing first;
 * - `hiddenViews`, `hiddenInAll`: NotesView leaves the open view it hides.
 * Every setting the seal keeps readable (`READABLE_SETTINGS` in
 * settingsSeal.ts) is on this list; `tests/settingsBind.test.ts` holds the two
 * together, and shows that each one fails the type check.
 */
export const UNBOUND_SETTINGS = [
  ...CREDENTIAL_FIELDS, 'appLockTimeoutMinutes', 'pinTimeoutMinutes', 'settingsRev', 'notesCreated', 'extensionKeys', 'editorMode', 'hiddenViews', 'hiddenInAll', 'spaceSlots',
] as const satisfies ReadonlyArray<keyof UserSettings>;

/** A setting a pane may read and write as one value and one setter. */
export type BoundSetting = Exclude<keyof UserSettings, (typeof UNBOUND_SETTINGS)[number]>;

/** One setting's value and its setter, for a control that shows and changes it. */
export interface SettingBinding<K extends BoundSetting> {
  value: UserSettings[K];
  onChange: (next: UserSettings[K]) => void;
}

/** `bind(key)`: the binding of one setting. */
export type BindSetting = <K extends BoundSetting>(key: K) => SettingBinding<K>;

/**
 * The binder for the settings a view shows (`settings`) and the one writer it
 * changes them through (NotesView's `mutateSettings`). A setter writes its key
 * over the settings the writer hands it, never over `settings`, so setters
 * called one after another (a pane's Reset to defaults) each build on the one
 * before. `UNBOUND_SETTINGS` do not build here.
 */
export function settingsBinder(
  settings: UserSettings,
  mutate: (updater: (prev: UserSettings) => UserSettings) => void,
): BindSetting {
  return (key) => ({ value: settings[key], onChange: (next) => mutate((prev) => ({ ...prev, [key]: next })) });
}
