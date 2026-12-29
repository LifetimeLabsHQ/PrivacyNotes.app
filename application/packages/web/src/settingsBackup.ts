// Settings backup: a plain JSON snapshot of account and device preferences
// that a restore OVERWRITES. Never exports PIN hashes/wraps, app-lock or
// biometric settings, extension keys, dead-man's-switch flags, feed URLs,
// section lock lists, bookkeeping or item-id structures. Imported JSON is
// untrusted: size limit, every key validated, unknown keys dropped, Pro
// themes gated on free accounts.
import i18n, { SUPPORTED_LOCALES } from './i18n';
import { isDemoMode } from './demo';
import { isRecord } from './isRecord';
import { saveBlob, saveFailureText } from './saveFile';
import { stampAfter, type RegisterMap } from './registers';
import { deletedFolderIds, type ItemStyles } from './itemStyles';
import type { CustomThemes } from './customThemes';
import type { CustomIcons } from './customIcons';
import type { TrackerSettings } from './trackerTypes';
import { defaultSettings, hydrateKnownSettings, type UserSettings } from './userSettings';
import {
  applyThemeSettingsSnapshot,
  DARK_THEMES,
  getFavicons,
  setFavicons,
  hasAnyCustomThemeSlot,
  isFreeTheme,
  LIGHT_THEMES,
  reconcileCustomSlots,
  resetAppearance,
  snapshotThemeSettings,
  type Theme,
  type ThemeChoice,
  type ThemeSettingsSnapshot,
} from './theme';
import { isLocalTruthOnly } from './localOnly';
import { applyAppZoom, getStoredAppZoom, isAppZoom, type AppZoom } from './appZoom';
import { getCodeWrap, setCodeWrap } from './codeWrap';
import {
  clearBarPositionPref,
  getCharCountPref,
  getFooterDividerPref,
  getLineNumbersPref,
  readBarPositionPref,
  readSourcePreviewFirst,
  readSourcePreviewPref,
  readToolbarPref,
  setCharCountPref,
  setFooterDividerPref,
  setLineNumbersPref,
  writeBarPositionPref,
  writeSourcePreviewFirst,
  writeSourcePreviewPref,
  writeToolbarPref,
  type BarPosition,
} from './editorPrefs';
import { readDeviceViewMode, setDeviceViewMode, type ViewMode } from './viewMode';
import { readQuickThemeMarks, restoreQuickThemes, QUICK_THEMES_MAX } from './quickThemes';
import { getSeasonalEffectEnabled, setSeasonalEffectEnabled } from './seasonalThemes';
import { readOpenInTabs, setOpenInTabs } from './notesView/useOpenTabs';
import { readReopenLastOpen, setReopenLastOpen } from './notesView/listPlace';
import { getCheckInCardShown, getMedicationCardShown, setCheckInCardShown, setMedicationCardShown } from './checkInCardSwitch';
import { getJournalCalendarMood, getJournalCalendarShown, setJournalCalendarMood, setJournalCalendarShown } from './JournalCalendar';
import { readCalendarTrackers, readCalendarWellness, readHiddenKinds, setCalendarTrackers, setCalendarWellness, setHiddenKinds } from './calendarLegend';
import { DEFAULT_FULL_SCREEN_SCALE, isFullScreenScale, readFullScreenScale, writeFullScreenScale, type FullScreenScale } from './fullScreen';
import type { DayKind } from './notesViewUtils';
import { currentLanguageChoice, setLanguage } from './languages';
import { setSingleKeys, singleKeysOn } from './singleKeys';
import { readVimrc, setVimKeys, setVimrc, vimKeysOn } from './vim/vimPrefs';

export const SETTINGS_BACKUP_FORMAT = 'privacynotes-settings' as const;
export const SETTINGS_BACKUP_VERSION = 1 as const;
/** Upper bound on an imported settings file (5 MiB). Even maximum custom icons
 *  and themes stay well under 1 MiB. */
export const SETTINGS_BACKUP_MAX_BYTES = 5 * 1024 * 1024;

/** The most account settings, as JSON, a restore may leave. The settings row is
 *  sealed without compression and sent as base64, and the server refuses a row
 *  over 4 MiB (`user_settings_ciphertext_max_4mb`), which about 3 MiB of JSON
 *  already crosses; the rest is a safety margin (the row itself adds only a
 *  few hundred bytes). A device whose settings no longer fit stops pushing
 *  them, with no sign on screen. */
export const SETTINGS_RESTORE_MAX_BYTES = 2 * 1024 * 1024;

/** Whether `next`, the account settings a restore would leave, still fits the
 *  synced settings row. */
export function settingsFitSyncedRow(next: UserSettings): boolean {
  return new TextEncoder().encode(JSON.stringify(next)).length <= SETTINGS_RESTORE_MAX_BYTES;
}

/** Synced `UserSettings` scalar/object preference keys carried and overwritten
 *  on restore. A test holds every key of
 *  `UserSettings` to this inventory. */
export const SETTINGS_BACKUP_ACCOUNT_SCALARS = [
  'listPrefs',
  'scopedListPrefs',
  'tasksShowDone',
  'sinkCheckedTasks',
  'groupCheckedTasks',
  'taskConfetti',
  'taskCheckboxEffects',
  'checkedTaskStyle',
  'taskDoneStamp',
  'typedSymbols',
  'showLinks',
  'linkSuggestions',
  'confirmTrash',
  'confirmArchive',
  'confirmLeakCheck',
  'leakChecks',
  'spaces',
  'autoDeleteTrashDays',
  'colorTheme',
  'viewMode',
  'hiddenViews',
  'viewOrder',
  'hiddenInAll',
  'archivedInAll',
  'includeSubfolders',
  'startView',
  'editorMode',
  'lineSpacing',
  'nestedNumbers',
  'pageNumbers',
  'journalTitleFormat',
  'journalTitleSuffix',
  'journalTitlePattern',
  'dateTitleTypes',
  'dateOrder',
  'clock',
  'weekStart',
  'measurementUnits',
  'tintNotes',
  'noteColorStyle',
  'folderSort',
  'sidebarBrowse',
  'imageSpaceSaver',
  'imageSpaceSaverLevel',
  'imageStripMetadata',
  'imagePhotoLocation',
  'imageContactCeiling',
  'calendar',
  'checkIn',
  'pwGen',
  'favoriteTags',
] as const satisfies readonly (keyof UserSettings)[];

/** Register maps overwritten wholesale on restore (backed-up entries re-stamped
 *  fresh, absent entries tombstoned so sync propagates the rollback). */
export const SETTINGS_BACKUP_REGISTER_OVERWRITE = [
  'formatBar',
  'dashboard',
] as const satisfies readonly (keyof UserSettings)[];

/** User-created register maps where backed-up entries are re-stamped fresh so
 *  edits roll back cleanly while newer creations stay intact. */
export const SETTINGS_BACKUP_REGISTER_RESTORE = [
  'customThemes',
  'customIcons',
  'themeIcons',
  'graphViews',
  'smartViews',
  'dateCounters',
  'itemStyles',
  'spaceSlots',
] as const satisfies readonly (keyof UserSettings)[];

/** Tracker preference keys inside `UserSettings.trackerSettings` (definitions
 *  like `customTrackers` and `archivedMedications` stay untouched). */
export const SETTINGS_BACKUP_TRACKER_PREFS = [
  'activeBuiltins',
  'habits',
  'weightUnit',
  'waterUnit',
  'caffeineUnit',
  'bloodGlucoseUnit',
] as const satisfies readonly (keyof TrackerSettings)[];

/** Every `privacynotes.*` device storage key carried by `snapshotDeviceSettings`
 *  and `applyDeviceSettingsBackup`.
 *  scans `packages/web/src/` so any new `privacynotes.*` storage key fails
 *  until classified here or explicitly excluded. */
export const SETTINGS_BACKUP_DEVICE_STORAGE_KEYS = [
  'privacynotes.theme',
  'privacynotes.colorTheme',
  'privacynotes.iconWeight',
  'privacynotes.themeIcons',
  'privacynotes.textSize',
  'privacynotes.noteFont',
  'privacynotes.noteFontCustom',
  'privacynotes.contentWidth',
  'privacynotes.spellcheck',
  'privacynotes.copyFormat',
  'privacynotes.pasteFormat',
  'privacynotes.linkModifier',
  'privacynotes.openReadOnly',
  'privacynotes.favicons',
  'privacynotes.invisibles',
  'privacynotes.ui.quickThemes',
  'privacynotes.seasonalEffect',
  'privacynotes.appZoom',
  'privacynotes.codeWrap',
  'privacynotes.editor.lineNumbers',
  'privacynotes.editor.footerDivider',
  'privacynotes.editor.charCount',
  'privacynotes.editor.toolbarVisible',
  'privacynotes.editor.barPosition',
  'privacynotes.editor.sourcePreview',
  'privacynotes.editor.sourcePreviewFirst',
  'privacynotes.fullScreenScale',
  'privacynotes.viewMode',
  'privacynotes.ui.openItemsInTabs',
  'privacynotes.reopenLastOpen',
  'privacynotes.checkInCardShown',
  'privacynotes.medicationCardShown',
  'privacynotes.journalCalendarShown',
  'privacynotes.journalCalendarMood',
  'privacynotes.calendarHiddenKinds',
  'privacynotes.calendarTrackers',
  'privacynotes.calendarWellness',
  'privacynotes.language',
  'privacynotes.langExplicit',
  'privacynotes.singleKeys',
  'privacynotes.vimKeys',
  'privacynotes.vimrc',
] as const;

type TrackerPrefsSnapshot = Pick<TrackerSettings, (typeof SETTINGS_BACKUP_TRACKER_PREFS)[number]>;

export interface DeviceSettingsSnapshot {
  theme: ThemeSettingsSnapshot;
  quickThemes: Record<Theme, ThemeChoice[]>;
  seasonalEffect: boolean;
  appZoom: AppZoom;
  codeWrap: boolean;
  lineNumbers: boolean;
  footerDivider: boolean;
  charCount: boolean;
  toolbarVisible: boolean;
  barPosition: BarPosition;
  sourcePreview: boolean;
  sourcePreviewFirst: boolean;
  fullScreenScale: FullScreenScale;
  viewMode: ViewMode | null;
  openInTabs: boolean;
  reopenLastOpen: boolean;
  checkInCardShown: boolean;
  medicationCardShown: boolean;
  journalCalendarShown: boolean;
  journalCalendarMood: boolean;
  calendarHiddenKinds: DayKind[];
  calendarTrackers: string[];
  calendarWellness: boolean;
  language: string;
  singleKeys: boolean;
  vimKeys: boolean;
  vimrc: string;
}

export interface SettingsBackupFile {
  format: typeof SETTINGS_BACKUP_FORMAT;
  version: typeof SETTINGS_BACKUP_VERSION;
  exportedAt: string;
  account: Record<string, unknown>;
  device: DeviceSettingsSnapshot;
}

type SettingsBackupGroup =
  | 'design'
  | 'editor'
  | 'layout'
  | 'toolbar'
  | 'home'
  | 'dates'
  | 'trackers'
  | 'language';

export interface ParsedSettingsBackup {
  exportedAt: string | null;
  /** Validated account keys present in the file, hydrated through `hydrateKnownSettings`. */
  account: Partial<UserSettings>;
  /** Validated tracker preference keys present in the file. */
  trackerPrefs: Partial<TrackerPrefsSnapshot>;
  /** Raw `device` section (validated field-by-field on apply). */
  device: Record<string, unknown>;
  /** Non-empty high-level groups present in this file, for the confirmation preview. */
  groups: SettingsBackupGroup[];
}

/** Strip `space` registers (and feed entries `c:*`) from `itemStyles` so a
 *  settings snapshot carries visual looks (icon/color/notes) without moving
 *  folders or calendar feeds across spaces. */
function stripSpaceRegisters(styles: ItemStyles): ItemStyles {
  const out: ItemStyles = {};
  for (const [key, map] of Object.entries(styles)) {
    if (key.startsWith('c:')) continue;
    const looks: RegisterMap = {};
    for (const [attr, reg] of Object.entries(map)) {
      if (attr === 'space') continue;
      looks[attr] = reg;
    }
    if (Object.keys(looks).length > 0) out[key] = looks;
  }
  return out;
}

/** Capture every portable device-local preference on this install. */
export function snapshotDeviceSettings(): DeviceSettingsSnapshot {
  return {
    theme: snapshotThemeSettings(),
    quickThemes: readQuickThemeMarks(),
    seasonalEffect: getSeasonalEffectEnabled(),
    appZoom: getStoredAppZoom(),
    codeWrap: getCodeWrap(),
    lineNumbers: getLineNumbersPref(),
    footerDivider: getFooterDividerPref(),
    charCount: getCharCountPref(),
    toolbarVisible: readToolbarPref(),
    barPosition: readBarPositionPref(),
    sourcePreview: readSourcePreviewPref(),
    sourcePreviewFirst: readSourcePreviewFirst(),
    fullScreenScale: readFullScreenScale(),
    viewMode: readDeviceViewMode(),
    openInTabs: readOpenInTabs(),
    reopenLastOpen: readReopenLastOpen(),
    checkInCardShown: getCheckInCardShown(),
    medicationCardShown: getMedicationCardShown(),
    journalCalendarShown: getJournalCalendarShown(),
    journalCalendarMood: getJournalCalendarMood(),
    calendarHiddenKinds: readHiddenKinds(),
    calendarTrackers: readCalendarTrackers(),
    calendarWellness: readCalendarWellness(),
    language: currentLanguageChoice(),
    singleKeys: singleKeysOn(),
    vimKeys: vimKeysOn(),
    vimrc: readVimrc(),
  };
}

/** Build the complete settings-only backup payload from live account and device
 *  settings. Excludes all secrets, locks, bookkeeping, and note/folder data. */
export function buildSettingsBackup(userSettings: UserSettings): SettingsBackupFile {
  const account: Record<string, unknown> = {};
  for (const key of SETTINGS_BACKUP_ACCOUNT_SCALARS) {
    account[key] = userSettings[key];
  }
  // The alias base is the person's own mailbox, not a preference: it stays
  // out of the plain file (and a restore keeps the device's own, below).
  const { aliasEmail: _aliasEmail, aliasDomain: _aliasDomain, ...pwGenPrefs } = userSettings.pwGen;
  account.pwGen = pwGenPrefs;
  for (const key of SETTINGS_BACKUP_REGISTER_OVERWRITE) {
    account[key] = userSettings[key];
  }
  for (const key of SETTINGS_BACKUP_REGISTER_RESTORE) {
    account[key] = key === 'itemStyles'
      ? stripSpaceRegisters(userSettings.itemStyles)
      : userSettings[key];
  }
  const ts = userSettings.trackerSettings;
  const trackerPrefs: Record<string, unknown> = {};
  for (const key of SETTINGS_BACKUP_TRACKER_PREFS) {
    trackerPrefs[key] = ts[key];
  }
  account.trackerPrefs = trackerPrefs;

  return {
    format: SETTINGS_BACKUP_FORMAT,
    version: SETTINGS_BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    account,
    device: snapshotDeviceSettings(),
  };
}

function localDateStamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Save a settings-only JSON backup file to disk via the shared save path. */
export async function exportSettingsBackupFile(
  userSettings: UserSettings,
): Promise<{ saved: boolean; path?: string }> {
  const payload = buildSettingsBackup(userSettings);
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const filename = `privacynotes-settings-${localDateStamp(new Date())}.json`;
  const result = await saveBlob(blob, filename);
  if (!result.ok) {
    if (result.reason === 'cancelled') return { saved: false };
    throw new Error(saveFailureText(result, i18n.t('importExport:exportErrors.generic')));
  }
  return { saved: true, path: result.path };
}

const ALLOWED_ACCOUNT_KEYS = new Set<string>([
  ...SETTINGS_BACKUP_ACCOUNT_SCALARS,
  ...SETTINGS_BACKUP_REGISTER_OVERWRITE,
  ...SETTINGS_BACKUP_REGISTER_RESTORE,
]);

function detectGroups(
  account: Partial<UserSettings>,
  trackerPrefs: Partial<TrackerPrefsSnapshot>,
  device: Record<string, unknown>,
): SettingsBackupGroup[] {
  const groups: SettingsBackupGroup[] = [];
  const hasAny = (keys: readonly (keyof UserSettings)[]) => keys.some((k) => k in account);
  if (
    isRecord(device.theme)
    || 'quickThemes' in device
    || 'seasonalEffect' in device
    || 'appZoom' in device
    || hasAny(['colorTheme', 'customThemes', 'customIcons', 'themeIcons', 'itemStyles', 'tintNotes', 'noteColorStyle'])
  ) {
    groups.push('design');
  }
  if (
    'codeWrap' in device
    || 'lineNumbers' in device
    || 'footerDivider' in device
    || 'charCount' in device
    || 'toolbarVisible' in device
    || 'barPosition' in device
    || 'sourcePreview' in device
    || 'sourcePreviewFirst' in device
    || 'fullScreenScale' in device
    || hasAny(['editorMode', 'lineSpacing', 'nestedNumbers', 'pageNumbers', 'typedSymbols', 'showLinks', 'linkSuggestions', 'tasksShowDone', 'sinkCheckedTasks', 'groupCheckedTasks', 'taskConfetti', 'taskCheckboxEffects', 'checkedTaskStyle', 'taskDoneStamp', 'imageSpaceSaver', 'imageSpaceSaverLevel', 'imageStripMetadata', 'imagePhotoLocation', 'imageContactCeiling', 'pwGen'])
  ) {
    groups.push('editor');
  }
  if (
    'viewMode' in device
    || 'openInTabs' in device
    || 'reopenLastOpen' in device
    || hasAny(['viewMode', 'listPrefs', 'scopedListPrefs', 'hiddenViews', 'viewOrder', 'hiddenInAll', 'archivedInAll', 'includeSubfolders', 'startView', 'spaces', 'spaceSlots', 'folderSort', 'sidebarBrowse', 'favoriteTags', 'graphViews', 'smartViews', 'confirmTrash', 'confirmArchive', 'confirmLeakCheck', 'leakChecks', 'autoDeleteTrashDays'])
  ) {
    groups.push('layout');
  }
  if ('formatBar' in account) groups.push('toolbar');
  if ('dashboard' in account || 'dateCounters' in account) groups.push('home');
  if (hasAny(['dateOrder', 'clock', 'weekStart', 'measurementUnits', 'journalTitleFormat', 'journalTitleSuffix', 'journalTitlePattern', 'dateTitleTypes', 'calendar'])
    || 'journalCalendarShown' in device
    || 'journalCalendarMood' in device
    || 'calendarHiddenKinds' in device
    || 'calendarTrackers' in device
    || 'calendarWellness' in device) {
    groups.push('dates');
  }
  if (
    Object.keys(trackerPrefs).length > 0
    || 'checkIn' in account
    || 'checkInCardShown' in device
    || 'medicationCardShown' in device
  ) {
    groups.push('trackers');
  }
  if ('language' in device || 'singleKeys' in device || 'vimKeys' in device || 'vimrc' in device) {
    groups.push('language');
  }
  return groups;
}

/** Parse and validate an untrusted settings backup JSON string. */
export function parseSettingsBackupText(text: string): ParsedSettingsBackup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(i18n.t('importExport:settingsBackup.invalidJson'));
  }
  if (!isRecord(raw) || raw.format !== SETTINGS_BACKUP_FORMAT) {
    throw new Error(i18n.t('importExport:settingsBackup.wrongFormat'));
  }
  if (typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version < 1) {
    throw new Error(i18n.t('importExport:settingsBackup.wrongFormat'));
  }
  if (raw.version > SETTINGS_BACKUP_VERSION) {
    throw new Error(i18n.t('importExport:settingsBackup.newerVersion'));
  }

  const exportedAt =
    typeof raw.exportedAt === 'string' && !Number.isNaN(Date.parse(raw.exportedAt))
      ? raw.exportedAt
      : null;

  const rawAccount = isRecord(raw.account) ? raw.account : {};
  const rawDevice = isRecord(raw.device) ? raw.device : {};

  // Pick only allow-listed keys before calling canonical `hydrateKnownSettings`.
  const picked: Record<string, unknown> = {};
  const presentKeys: (keyof UserSettings)[] = [];
  for (const key of ALLOWED_ACCOUNT_KEYS) {
    if (Object.hasOwn(rawAccount, key)) {
      picked[key] = rawAccount[key];
      presentKeys.push(key as keyof UserSettings);
    }
  }
  const hasTrackerPrefs = isRecord(rawAccount.trackerPrefs);
  if (hasTrackerPrefs) {
    picked.trackerSettings = rawAccount.trackerPrefs;
  }

  const hydrated = hydrateKnownSettings(picked);
  const account: Partial<UserSettings> = {};
  for (const key of presentKeys) {
    (account as Record<string, unknown>)[key] = key === 'itemStyles'
      ? stripSpaceRegisters(hydrated.itemStyles)
      : hydrated[key];
  }

  const trackerPrefs: Partial<TrackerPrefsSnapshot> = {};
  if (hasTrackerPrefs) {
    const rawTp = rawAccount.trackerPrefs as Record<string, unknown>;
    for (const key of SETTINGS_BACKUP_TRACKER_PREFS) {
      if (Object.hasOwn(rawTp, key)) {
        (trackerPrefs as Record<string, unknown>)[key] = hydrated.trackerSettings[key];
      }
    }
  }

  const groups = detectGroups(account, trackerPrefs, rawDevice);
  if (groups.length === 0) {
    throw new Error(i18n.t('importExport:settingsBackup.emptyFile'));
  }

  return {
    exportedAt,
    account,
    trackerPrefs,
    device: rawDevice,
    groups,
  };
}

/** Read and validate a user-picked settings backup `.json` file. */
export async function parseSettingsBackupFile(file: File): Promise<ParsedSettingsBackup> {
  if (file.size > SETTINGS_BACKUP_MAX_BYTES) {
    throw new Error(i18n.t('importExport:settingsBackup.tooLarge'));
  }
  const text = await file.text();
  return parseSettingsBackupText(text);
}

/** Overwrite a register map so every backed-up entry wins sync via `stampAfter`
 *  and any key present in `prev` that is absent from `incoming` becomes a fresh
 *  tombstone (`v: null`). */
function overwriteRegisterMap(prev: RegisterMap, incoming: RegisterMap): RegisterMap {
  const out: RegisterMap = {};
  const keys = new Set([...Object.keys(prev), ...Object.keys(incoming)]);
  for (const key of keys) {
    const inc = incoming[key];
    const cur = prev[key];
    const nextVal = inc ? inc.v : null;
    if (!cur && nextVal === null) continue;
    out[key] = { v: nextVal, at: stampAfter(cur?.at) };
  }
  return out;
}

/** Re-stamp every live entry in `incoming` so edited themes/icons/views roll
 *  back to the snapshot and win sync, while keeping items created since. */
function restoreRegisterMapEntries(prev: RegisterMap, incoming: RegisterMap): RegisterMap {
  const out: RegisterMap = { ...prev };
  for (const [key, inc] of Object.entries(incoming)) {
    if (inc.v === null) continue;
    out[key] = { v: inc.v, at: stampAfter(prev[key]?.at) };
  }
  return out;
}

/** Restore visual look registers (`icon`, `color`, `notes`) from `incoming`
 *  without touching `space` registers or resurrecting deleted folders. */
function restoreItemStyleLooks(
  prev: ItemStyles,
  incoming: ItemStyles,
  deletedFolders: ReadonlySet<string>,
): ItemStyles {
  const out: ItemStyles = { ...prev };
  for (const [key, map] of Object.entries(incoming)) {
    if (key.startsWith('c:')) continue;
    if (key.startsWith('f:') && deletedFolders.has(key.slice(2))) continue;
    const prevEntry = prev[key] ?? {};
    const nextEntry: RegisterMap = { ...prevEntry };
    let changed = false;
    for (const [attr, reg] of Object.entries(map)) {
      if (attr === 'space' || reg.v === null) continue;
      nextEntry[attr] = { v: reg.v, at: stampAfter(prevEntry[attr]?.at) };
      changed = true;
    }
    if (changed) out[key] = nextEntry;
  }
  return out;
}

/** Apply the validated account portion of a settings backup over `prev`.
 *  Pure function; leaves secrets, locks, bookkeeping, folders, pinned tabs,
 *  and tracker/medication definitions untouched. */
export function applyAccountSettingsBackup(
  prev: UserSettings,
  parsed: ParsedSettingsBackup,
): UserSettings {
  const next: UserSettings = { ...prev };

  for (const key of SETTINGS_BACKUP_ACCOUNT_SCALARS) {
    if (key !== 'pwGen' && Object.hasOwn(parsed.account, key)) {
      (next as Record<string, unknown>)[key] = parsed.account[key];
    }
  }
  // Restoring preferences must not shorten a stay in Trash or turn deletion on.
  if (prev.autoDeleteTrashDays === 0 || (next.autoDeleteTrashDays > 0 && next.autoDeleteTrashDays < prev.autoDeleteTrashDays)) {
    next.autoDeleteTrashDays = prev.autoDeleteTrashDays;
  }
  // Only username formatting is portable. A shared file must not choose the
  // password rules, passphrase strength or destination mailbox.
  const gen = parsed.account.pwGen;
  if (gen) {
    next.pwGen = {
      ...prev.pwGen,
      usernameKind: gen.usernameKind,
      usernameWords: gen.usernameWords,
      usernameSeparator: gen.usernameSeparator,
      usernameCapitalize: gen.usernameCapitalize,
      usernameNumber: gen.usernameNumber,
      usernameSymbol: gen.usernameSymbol,
      aliasStyle: gen.aliasStyle,
      aliasUseSite: gen.aliasUseSite,
      aliasRandom: gen.aliasRandom,
    };
  }
  // A file may only make these privacy switches stricter: someone else's file
  // would show Vault and medication names on the lock screen or keep GPS in
  // new pictures, and the confirm step names none of them.
  if (parsed.account.calendar) {
    // What this device shows today: a title needs the main switch and its kind.
    const shown = (k: 'vault' | 'medications') => prev.calendar.reminderTitles && prev.calendar.reminderTitleKinds[k];
    const fileKinds = next.calendar.reminderTitleKinds;
    const vault = shown('vault') && fileKinds.vault;
    const medications = shown('medications') && fileKinds.medications;
    next.calendar = {
      ...next.calendar,
      reminderTitleKinds: { ...fileKinds, vault, medications },
      privateVaultReminders: !vault,
    };
  }
  if (prev.imageStripMetadata === 'on') next.imageStripMetadata = 'on';
  if (prev.imagePhotoLocation === 'off') next.imagePhotoLocation = 'off';
  if (!prev.leakChecks) next.leakChecks = false;
  if (prev.confirmLeakCheck) next.confirmLeakCheck = true;

  for (const key of SETTINGS_BACKUP_REGISTER_OVERWRITE) {
    if (Object.hasOwn(parsed.account, key)) {
      next[key] = overwriteRegisterMap(prev[key], parsed.account[key] as RegisterMap);
    }
  }

  const goneFolders = deletedFolderIds(prev.foldersDeleted);
  for (const key of SETTINGS_BACKUP_REGISTER_RESTORE) {
    if (!Object.hasOwn(parsed.account, key)) continue;
    if (key === 'itemStyles') {
      next.itemStyles = restoreItemStyleLooks(prev.itemStyles, parsed.account.itemStyles ?? {}, goneFolders);
    } else {
      next[key] = restoreRegisterMapEntries(prev[key], parsed.account[key] as RegisterMap);
    }
  }

  if (Object.keys(parsed.trackerPrefs).length > 0) {
    next.trackerSettings = {
      ...prev.trackerSettings,
      ...parsed.trackerPrefs,
    };
  }

  return next;
}

const QUICK_THEME_CHOICE_RE = /^(default|warm-cream|slate|sage|soft-dark|navy-depths|oled|custom:[a-z0-9]{1,24})$/;

function readQuickList(raw: unknown, allowPro: boolean): ThemeChoice[] | null {
  if (!Array.isArray(raw)) return null;
  return raw
    .filter((v): v is ThemeChoice => typeof v === 'string' && QUICK_THEME_CHOICE_RE.test(v))
    .filter((c) => allowPro || isFreeTheme(c))
    .slice(0, QUICK_THEMES_MAX);
}

const VALID_DAY_KINDS = new Set<string>(['event', 'journal', 'note', 'task', 'contact', 'vault']);

/** Apply the device-local portion of a settings backup on this install and
 *  reconcile any active custom/team theme slots so the UI repaints at once. */
export async function applyDeviceSettingsBackup(
  parsed: ParsedSettingsBackup,
  opts: {
    /** The account is Pro or the demo (`proUnlocked`): only then do Pro
     *  themes and vim keys on restore. */
    allowPro: boolean;
    customThemes: CustomThemes;
    themeIcons: CustomIcons;
  },
): Promise<void> {
  const d = parsed.device;
  if (isRecord(d.theme)) {
    // Keep lookups off before the theme notifies subscribers.
    applyThemeSettingsSnapshot(getFavicons() ? d.theme : { ...d.theme, favicons: false }, opts.allowPro);
  }
  if (isRecord(d.quickThemes)) {
    const light = readQuickList(d.quickThemes.light, opts.allowPro);
    if (light) restoreQuickThemes('light', light);
    const dark = readQuickList(d.quickThemes.dark, opts.allowPro);
    if (dark) restoreQuickThemes('dark', dark);
  }
  if (typeof d.seasonalEffect === 'boolean') setSeasonalEffectEnabled(d.seasonalEffect);
  if (isAppZoom(d.appZoom)) applyAppZoom(d.appZoom);
  if (typeof d.codeWrap === 'boolean') setCodeWrap(d.codeWrap);
  if (typeof d.lineNumbers === 'boolean') setLineNumbersPref(d.lineNumbers);
  if (typeof d.footerDivider === 'boolean') setFooterDividerPref(d.footerDivider);
  if (typeof d.charCount === 'boolean') setCharCountPref(d.charCount);
  if (typeof d.toolbarVisible === 'boolean') writeToolbarPref(d.toolbarVisible);
  if (d.barPosition === 'top' || d.barPosition === 'bottom') writeBarPositionPref(d.barPosition);
  if (typeof d.sourcePreview === 'boolean') writeSourcePreviewPref(d.sourcePreview);
  if (typeof d.sourcePreviewFirst === 'boolean') writeSourcePreviewFirst(d.sourcePreviewFirst);
  if (isFullScreenScale(d.fullScreenScale)) writeFullScreenScale(d.fullScreenScale);
  if (d.viewMode === null || d.viewMode === 'auto' || d.viewMode === 'list' || d.viewMode === 'grid') {
    setDeviceViewMode(d.viewMode);
  }
  if (typeof d.openInTabs === 'boolean') setOpenInTabs(d.openInTabs);
  if (typeof d.reopenLastOpen === 'boolean') setReopenLastOpen(d.reopenLastOpen);
  if (typeof d.checkInCardShown === 'boolean') setCheckInCardShown(d.checkInCardShown);
  if (typeof d.medicationCardShown === 'boolean') setMedicationCardShown(d.medicationCardShown);
  if (typeof d.journalCalendarShown === 'boolean') setJournalCalendarShown(d.journalCalendarShown);
  if (typeof d.journalCalendarMood === 'boolean') setJournalCalendarMood(d.journalCalendarMood);
  if (Array.isArray(d.calendarHiddenKinds)) {
    setHiddenKinds(d.calendarHiddenKinds.filter((k): k is DayKind => typeof k === 'string' && VALID_DAY_KINDS.has(k)));
  }
  if (Array.isArray(d.calendarTrackers)) {
    setCalendarTrackers(d.calendarTrackers.filter((k): k is string => typeof k === 'string' && k.length > 0 && k.length <= 64));
  }
  if (typeof d.calendarWellness === 'boolean') setCalendarWellness(d.calendarWellness);
  if (
    typeof d.language === 'string'
    && (d.language === 'system' || (SUPPORTED_LOCALES as readonly string[]).includes(d.language))
  ) {
    setLanguage(d.language);
  }
  if (typeof d.singleKeys === 'boolean') setSingleKeys(d.singleKeys);
  // Vim keys are Pro: a free account ignores a file's "on", and its "off"
  // still applies. The vimrc is kept on any account, capped at 64 KB by
  // setVimrc. An empty or blank one leaves the device's as it is, as a
  // reset does.
  if (typeof d.vimKeys === 'boolean' && (opts.allowPro || !d.vimKeys)) setVimKeys(d.vimKeys);
  if (typeof d.vimrc === 'string' && d.vimrc.trim()) setVimrc(d.vimrc);

  // Resolve any active custom or shipped community/team theme slot immediately
  // so the restored palette repaints even if `userSettings.customThemes` did
  // not change.
  if (hasAnyCustomThemeSlot()) {
    try {
      const { teamThemeEntries, customThemeEntries } = await import('./customThemeUI');
      const listed = [...teamThemeEntries(), ...customThemeEntries(opts.customThemes, opts.themeIcons)];
      const byId = new Map(listed.map((e) => [e.id, e.snapshot]));
      reconcileCustomSlots((id, mode) => {
        const snap = byId.get(id);
        return snap && snap.mode === mode ? snap : null;
      }, !isDemoMode());
    } catch {
      /* customThemeUI unavailable; fallback stays Default */
    }
  }
}

/** Which preferences "Reset all settings" reverts:
 *  - `'device'`: every device-local preference on this install only.
 *  - `'all'`: this device plus synced account preferences across all devices. */
export type SettingsResetScope = 'device' | 'all';

/** Reset every synced customization preference back to its initial default,
 *  reusing the settings backup allowlist. Tombstones overwrite registers
 *  (`formatBar`, `dashboard`) with `stampAfter` so sync propagates the reset.
 *  Leaves secrets, locks, bookkeeping, folders, pinned tabs, default templates,
 *  user-created themes/icons/graph views/smart views, item styles, tracker/medication
 *  definitions, alias mailbox base, and subscribed calendars untouched. */
export function resetAccountSettings(prev: UserSettings): UserSettings {
  const defaults = defaultSettings();
  const next: UserSettings = { ...prev };

  for (const key of SETTINGS_BACKUP_ACCOUNT_SCALARS) {
    (next as Record<string, unknown>)[key] = defaults[key];
  }
  next.autoDeleteTrashDays = prev.autoDeleteTrashDays;
  // Keep the person's own alias mailbox/domain, matching restore boundaries.
  next.pwGen = {
    ...defaults.pwGen,
    aliasEmail: prev.pwGen.aliasEmail,
    aliasDomain: prev.pwGen.aliasDomain,
  };

  for (const key of SETTINGS_BACKUP_REGISTER_OVERWRITE) {
    next[key] = overwriteRegisterMap(prev[key], {});
  }

  const nextTracker = { ...prev.trackerSettings };
  for (const key of SETTINGS_BACKUP_TRACKER_PREFS) {
    (nextTracker as Record<string, unknown>)[key] = defaults.trackerSettings[key];
  }
  next.trackerSettings = nextTracker;

  return next;
}

/** Reset every device-local preference in `SETTINGS_BACKUP_DEVICE_STORAGE_KEYS`
 *  but the vimrc (below) back to its initial default and repaint immediately. Never touches auth,
 *  PIN/biometric/app-lock state, sync cursors, or automatic backup config. */
export function resetDeviceSettings(): void {
  resetAppearance();
  // Local-only vaults default Website icons to off.
  if (isLocalTruthOnly()) setFavicons(false);
  restoreQuickThemes('light', LIGHT_THEMES.slice(0, QUICK_THEMES_MAX));
  restoreQuickThemes('dark', DARK_THEMES.slice(0, QUICK_THEMES_MAX));
  setLineNumbersPref(false);
  setFooterDividerPref(false);
  setCharCountPref(false);
  writeToolbarPref(true);
  clearBarPositionPref();
  writeSourcePreviewPref(false);
  writeSourcePreviewFirst(true);
  writeFullScreenScale(DEFAULT_FULL_SCREEN_SCALE);
  setDeviceViewMode(defaultSettings().viewMode);
  setOpenInTabs(true);
  setReopenLastOpen(true);
  setCheckInCardShown(true);
  setMedicationCardShown(true);
  setJournalCalendarShown(true);
  setJournalCalendarMood(false);
  setHiddenKinds([]);
  setCalendarTrackers([]);
  setCalendarWellness(true);
  setLanguage('system');
  setSingleKeys(true);
  // The one named exception to "reset reverts every key in the device list":
  // vim keys go off (VIM_KEYS_KEY removed) and the vimrc (VIMRC_KEY), the
  // person's own text, is kept.
  setVimKeys(false);
}
