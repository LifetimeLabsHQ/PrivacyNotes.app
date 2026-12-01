/**
 * Standalone settings backup and restore (GitHub #1070).
 *
 * Unlike a full vault backup (which merges content-linked setup additively),
 * a settings backup snapshots both synced account customization and
 * device-local preferences into a portable plain JSON file and OVERWRITES
 * them on restore so users can freely experiment and roll back anytime.
 *
 * Security boundaries:
 *   - Never exports PIN hashes/wraps, biometric/app-lock settings, extension
 *     keys, dead-man's-switch flags, private calendar feed URLs, or section
 *     lock lists (`protectedViews`).
 *   - Never exports account bookkeeping (`settingsRev`, `foldersDeleted`,
 *     milestones, counters) or content/item-id structures (`folders`,
 *     `pinnedTabs`, `agentFolder`, medications, custom trackers, factors).
 *   - Treats imported JSON as untrusted: enforces a byte limit, validates
 *     every key through the canonical `hydrateKnownSettings` and device-axis
 *     validators, strips unknown keys, and enforces Pro theme gating on free
 *     accounts.
 */
import i18n, { SUPPORTED_LOCALES } from './i18n';
import { isDemoMode } from './demo';
import { isRecord } from './isRecord';
import { saveBlob, saveFailureText } from './saveFile';
import { stampAfter, type RegisterMap } from './registers';
import { deletedFolderIds, type ItemStyles } from './itemStyles';
import type { CustomThemes } from './customThemes';
import type { CustomIcons } from './customIcons';
import type { TrackerSettings } from './trackerTypes';
import { hydrateKnownSettings, type UserSettings } from './userSettings';
import {
  applyThemeSettingsSnapshot,
  hasAnyCustomThemeSlot,
  isFreeTheme,
  reconcileCustomSlots,
  snapshotThemeSettings,
  type Theme,
  type ThemeChoice,
  type ThemeSettingsSnapshot,
} from './theme';
import { applyAppZoom, getStoredAppZoom, isAppZoom, type AppZoom } from './appZoom';
import { getCodeWrap, setCodeWrap } from './codeWrap';
import {
  getFooterDividerPref,
  getLineNumbersPref,
  readBarPositionPref,
  readSourcePreviewFirst,
  readSourcePreviewPref,
  readToolbarPref,
  setFooterDividerPref,
  setLineNumbersPref,
  writeBarPositionPref,
  writeSourcePreviewFirst,
  writeSourcePreviewPref,
  writeToolbarPref,
  type BarPosition,
} from './editorPrefs';
import { readDeviceCompactRows, readDeviceViewMode, setDeviceCompactRows, setDeviceViewMode, type ViewMode } from './viewMode';
import { readQuickThemeMarks, restoreQuickThemes, QUICK_THEMES_MAX } from './quickThemes';
import { getSeasonalEffectEnabled, setSeasonalEffectEnabled } from './seasonalThemes';
import { readOpenInTabs, setOpenInTabs } from './notesView/useOpenTabs';
import { readReopenLastOpen, setReopenLastOpen } from './notesView/listPlace';
import { getCheckInCardShown, getMedicationCardShown, setCheckInCardShown, setMedicationCardShown } from './checkInCardSwitch';
import { getJournalCalendarMood, getJournalCalendarShown, setJournalCalendarMood, setJournalCalendarShown } from './JournalCalendar';
import { readCalendarTrackers, readHiddenKinds, setCalendarTrackers, setHiddenKinds } from './calendarLegend';
import { isFullScreenScale, readFullScreenScale, writeFullScreenScale, type FullScreenScale } from './fullScreen';
import type { DayKind } from './notesViewUtils';
import { currentLanguageChoice, setLanguage } from './languages';
import { setSingleKeys, singleKeysOn } from './singleKeys';

export const SETTINGS_BACKUP_FORMAT = 'privacynotes-settings' as const;
export const SETTINGS_BACKUP_VERSION = 1 as const;
/** Upper bound on an imported settings file (5 MiB). Even maximum custom icons
 *  and themes stay well under 1 MiB. */
export const SETTINGS_BACKUP_MAX_BYTES = 5 * 1024 * 1024;

/** Synced `UserSettings` scalar/object preference keys carried and overwritten
 *  on restore. `tests/settingsBackupInventory.test.ts` holds every key of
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
  'typedSymbols',
  'linkSuggestions',
  'confirmTrash',
  'confirmArchive',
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
  'itemStyles',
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
 *  and `applyDeviceSettingsBackup`. `tests/settingsBackupInventory.test.ts`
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
  'privacynotes.editor.toolbarVisible',
  'privacynotes.editor.barPosition',
  'privacynotes.editor.sourcePreview',
  'privacynotes.editor.sourcePreviewFirst',
  'privacynotes.fullScreenScale',
  'privacynotes.viewMode',
  'privacynotes.compactRows',
  'privacynotes.ui.openItemsInTabs',
  'privacynotes.reopenLastOpen',
  'privacynotes.checkInCardShown',
  'privacynotes.medicationCardShown',
  'privacynotes.journalCalendarShown',
  'privacynotes.journalCalendarMood',
  'privacynotes.calendarHiddenKinds',
  'privacynotes.calendarTrackers',
  'privacynotes.language',
  'privacynotes.langExplicit',
  'privacynotes.singleKeys',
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
  toolbarVisible: boolean;
  barPosition: BarPosition;
  sourcePreview: boolean;
  sourcePreviewFirst: boolean;
  fullScreenScale: FullScreenScale;
  viewMode: ViewMode | null;
  compactRows: boolean;
  openInTabs: boolean;
  reopenLastOpen: boolean;
  checkInCardShown: boolean;
  medicationCardShown: boolean;
  journalCalendarShown: boolean;
  journalCalendarMood: boolean;
  calendarHiddenKinds: DayKind[];
  calendarTrackers: string[];
  language: string;
  singleKeys: boolean;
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
 *  folders or calendar feeds across Personal/Work spaces. */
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
    toolbarVisible: readToolbarPref(),
    barPosition: readBarPositionPref(),
    sourcePreview: readSourcePreviewPref(),
    sourcePreviewFirst: readSourcePreviewFirst(),
    fullScreenScale: readFullScreenScale(),
    viewMode: readDeviceViewMode(),
    compactRows: readDeviceCompactRows(),
    openInTabs: readOpenInTabs(),
    reopenLastOpen: readReopenLastOpen(),
    checkInCardShown: getCheckInCardShown(),
    medicationCardShown: getMedicationCardShown(),
    journalCalendarShown: getJournalCalendarShown(),
    journalCalendarMood: getJournalCalendarMood(),
    calendarHiddenKinds: readHiddenKinds(),
    calendarTrackers: readCalendarTrackers(),
    language: currentLanguageChoice(),
    singleKeys: singleKeysOn(),
  };
}

/** Build the complete settings-only backup payload from live account and device
 *  settings. Excludes all secrets, locks, bookkeeping, and note/folder data. */
export function buildSettingsBackup(userSettings: UserSettings): SettingsBackupFile {
  const account: Record<string, unknown> = {};
  for (const key of SETTINGS_BACKUP_ACCOUNT_SCALARS) {
    account[key] = userSettings[key];
  }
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
    || 'appZoom' in device
    || hasAny(['customThemes', 'customIcons', 'themeIcons', 'itemStyles', 'tintNotes', 'noteColorStyle'])
  ) {
    groups.push('design');
  }
  if (
    'codeWrap' in device
    || 'lineNumbers' in device
    || 'footerDivider' in device
    || 'toolbarVisible' in device
    || hasAny(['editorMode', 'lineSpacing', 'nestedNumbers', 'pageNumbers', 'typedSymbols', 'linkSuggestions', 'sinkCheckedTasks', 'groupCheckedTasks', 'taskConfetti', 'taskCheckboxEffects', 'checkedTaskStyle', 'imageSpaceSaver', 'imageStripMetadata', 'pwGen'])
  ) {
    groups.push('editor');
  }
  if (
    'viewMode' in device
    || 'compactRows' in device
    || 'openInTabs' in device
    || 'reopenLastOpen' in device
    || hasAny(['listPrefs', 'scopedListPrefs', 'hiddenViews', 'viewOrder', 'hiddenInAll', 'archivedInAll', 'includeSubfolders', 'startView', 'spaces', 'folderSort', 'sidebarBrowse', 'favoriteTags', 'graphViews', 'confirmTrash', 'confirmArchive', 'autoDeleteTrashDays'])
  ) {
    groups.push('layout');
  }
  if ('formatBar' in account) groups.push('toolbar');
  if ('dashboard' in account) groups.push('home');
  if (hasAny(['dateOrder', 'clock', 'weekStart', 'measurementUnits', 'journalTitleFormat', 'journalTitleSuffix', 'journalTitlePattern', 'calendar'])
    || 'journalCalendarShown' in device
    || 'journalCalendarMood' in device
    || 'calendarHiddenKinds' in device
    || 'calendarTrackers' in device) {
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
  if ('language' in device || 'singleKeys' in device) {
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
    if (Object.hasOwn(parsed.account, key)) {
      (next as Record<string, unknown>)[key] = parsed.account[key];
    }
  }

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

function readQuickList(raw: unknown, allowProThemes: boolean): ThemeChoice[] | null {
  if (!Array.isArray(raw)) return null;
  return raw
    .filter((v): v is ThemeChoice => typeof v === 'string' && QUICK_THEME_CHOICE_RE.test(v))
    .filter((c) => allowProThemes || isFreeTheme(c))
    .slice(0, QUICK_THEMES_MAX);
}

const VALID_DAY_KINDS = new Set<string>(['event', 'journal', 'note', 'task', 'contact', 'vault']);

/** Apply the device-local portion of a settings backup on this install and
 *  reconcile any active custom/team theme slots so the UI repaints at once. */
export async function applyDeviceSettingsBackup(
  parsed: ParsedSettingsBackup,
  opts: {
    allowProThemes: boolean;
    customThemes: CustomThemes;
    themeIcons: CustomIcons;
  },
): Promise<void> {
  const d = parsed.device;
  if (isRecord(d.theme)) {
    applyThemeSettingsSnapshot(d.theme, opts.allowProThemes);
  }
  if (isRecord(d.quickThemes)) {
    const light = readQuickList(d.quickThemes.light, opts.allowProThemes);
    if (light) restoreQuickThemes('light', light);
    const dark = readQuickList(d.quickThemes.dark, opts.allowProThemes);
    if (dark) restoreQuickThemes('dark', dark);
  }
  if (typeof d.seasonalEffect === 'boolean') setSeasonalEffectEnabled(d.seasonalEffect);
  if (isAppZoom(d.appZoom)) applyAppZoom(d.appZoom);
  if (typeof d.codeWrap === 'boolean') setCodeWrap(d.codeWrap);
  if (typeof d.lineNumbers === 'boolean') setLineNumbersPref(d.lineNumbers);
  if (typeof d.footerDivider === 'boolean') setFooterDividerPref(d.footerDivider);
  if (typeof d.toolbarVisible === 'boolean') writeToolbarPref(d.toolbarVisible);
  if (d.barPosition === 'top' || d.barPosition === 'bottom') writeBarPositionPref(d.barPosition);
  if (typeof d.sourcePreview === 'boolean') writeSourcePreviewPref(d.sourcePreview);
  if (typeof d.sourcePreviewFirst === 'boolean') writeSourcePreviewFirst(d.sourcePreviewFirst);
  if (isFullScreenScale(d.fullScreenScale)) writeFullScreenScale(d.fullScreenScale);
  if (d.viewMode === 'auto' || d.viewMode === 'list' || d.viewMode === 'grid') {
    setDeviceViewMode(d.viewMode);
  }
  if (typeof d.compactRows === 'boolean') setDeviceCompactRows(d.compactRows);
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
  if (
    typeof d.language === 'string'
    && (d.language === 'system' || (SUPPORTED_LOCALES as readonly string[]).includes(d.language))
  ) {
    setLanguage(d.language);
  }
  if (typeof d.singleKeys === 'boolean') setSingleKeys(d.singleKeys);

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
