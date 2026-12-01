import { readCustomHabits, type CustomHabitDef } from './habitList';
import { latestRevision, withRevision } from './medicationDoses';
import { isMfaRefusal, MfaRequiredError } from './mfaStep';
import { encryptJson, decryptJson, bytesToBase64, base64ToBytes, type SupabaseClient } from '@notes/shared';
import { hydrateScopedListPrefs, hydrateListPrefsStore } from './listPrefs';
import { BLOOD_GLUCOSE_UNITS, CAFFEINE_UNITS, defaultTrackerSettings, readFactors, readHabits, WATER_UNITS, type BloodGlucoseUnit, type CaffeineUnit, WEIGHT_UNITS, type WaterUnit, type FactorDef, type TrackerSettings, type WeightUnit, type CustomTrackerTemplate, type MedicationTemplate } from './trackerTypes';
import { isCheckedTaskStyle, isColorTheme, isLineSpacing, isNestedNumbers } from './theme';
import { isJournalTitleFormat, JOURNAL_SUFFIX_MAX } from './notesViewUtils';
import { isClock, isDateOrder, isMeasurementUnits, isWeekStart } from './intlFormat';
import { credentialKey, isDemoMode } from './demo';
import { settingsLocalKey } from './settingsLocalKey';
import { settleStoredSession } from './sessionSeal';
import { isTrustedDevice, tabSecrets } from './trustStorage';
import { hasHeldPinUpgrade, hasPinWrap, isOwnPinUpgrade, PIN_CHANGE_LOST_KEY } from './pin';
import type { View } from './views';
import { isServerWriteBlocked } from './syncPause';
import { dmsGate, dropForeignDmsHold } from './dms';
import { logAuthEvent } from './authDiag';
import { recordSyncFault } from './syncFaults';
import { mayWriteUnstamped, signInStamp, signedOutSince, type SignInStamp } from './liveSignIn';
import { folderTreesEqual, isFolderSortField, mergeFolderTrees, TOMBSTONE_RETENTION_MS, validateFolders, validateFolderTombstones } from './folders';
import { deletedFolderIds, isNoteColorStyle, itemStylesEqual, mergeItemStyles, validateItemStyles } from './itemStyles';
import { deviceLabelsEqual, mergeDeviceLabels, validateDeviceLabels } from './deviceLabels';
import { extensionKeysEqual, mergeExtensionKeys, validateExtensionKeys } from './extensionKeys';
import { customThemesEqual, mergeCustomThemes, validateCustomThemes } from './customThemes';
import { customIconsEqual, mergeCustomIcons, validateCustomIcons } from './customIcons';
import { graphViewsEqual, mergeGraphViews, validateGraphViews } from './graphViews';
import { calendarFeedsEqual, mergeCalendarFeeds, validateCalendarFeeds } from './calendarFeeds';
import { formatBarSettingsEqual, mergeFormatBarSettings, validateFormatBarSetting } from './formatBar';
import { dashboardSettingsEqual, mergeDashboardSettings, validateDashboardSetting } from './dashboard/dashboardLayout';
import { mergePinnedTabs, pinnedTabsEqual, validatePinnedTabs } from './pinnedTabs';
import { CREDENTIAL_FIELDS, defaultCalendarSettings, defaultCheckInSettings, defaultSettings, type CalendarSettings, type CheckInSettings, type UserSettings } from './userSettingsShape';
import { isTime, type Alert } from './schedule';
import { isValidVaultAlert } from './vaultExpiry';
import { fromLockedRead, pickSealed, readableBase, readSealedSettings, removeSealedSettings, settingsSealOn, splitVersionHere, stripSealed, withPlaceholders, writeSealedSettings } from './settingsSeal';
import { currentKeyEpoch, epochOf, holdsEpoch, keyEpochColumn, noteAccountEpoch, openWithRingAt, ringKeyCopies } from './keyRing';
import { isPhraseReplacedRefusal, PhraseReplacedError, phraseReplacedStop, reportPhraseReplaced } from './phraseReplaced';
import { localDataKeyCopy, onLocalDataKeyCleared, onLocalDataKeyReplaced } from './localKey';
import { readPwGen } from './passwordGen';
import { readPageNumbers } from './pageNumbers';
import { normalizeCheckboxEffects } from './checkboxEffectsCatalog';
import { MAX_DISMISSED_SUGGESTIONS, mergeDismissedSuggestions } from './dismissedSuggestions';
import { jwtClaims } from './jwtClaims';
import { getDeviceId } from './devices';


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

// The settings shape and its defaults live in userSettingsShape.ts; callers
// keep importing them from here.
export { checkedTaskBehavior, defaultSettings, toggleHiddenView, isShownInAll, withCredentialChanges, type CalendarSettings, type CheckedTaskBehavior, type CheckInSettings, type ImageSwitch, type SpaceSaverLevel, type UserSettings } from './userSettingsShape';

/** Validate only known `UserSettings` keys from untrusted input (e.g. a
 *  settings backup file), stripping unknown properties before delegating to
 *  the canonical `hydrate` validators. */
export function hydrateKnownSettings(raw: Record<string, unknown>): UserSettings {
  const known = defaultSettings();
  const picked: Record<string, unknown> = {};
  for (const key of Object.keys(known)) {
    if (Object.hasOwn(raw, key)) picked[key] = raw[key];
  }
  return hydrate(picked);
}

/** Merge a partial/legacy blob into a fully-populated settings object. */
function hydrate(raw: unknown): UserSettings {
  const base = defaultSettings();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<UserSettings>;
  // Preserve fields this client does not know about. Without this, an
  // older client that hydrates a newer blob and then pushes it strips
  // every field added after it shipped (that is how a stale client can
  // silently wipe e.g. the folders array). Copying unknown keys through
  // makes settings round-trip safely across mixed client versions.
  // Known keys are validated field-by-field below as before.
  for (const key of Object.keys(raw)) {
    if (key === SETTINGS_OBJECT_MARK) continue;
    // The no-base mark belongs to the blob, never to the settings.
    if (!(key in base) && key !== UNBASED_MARK) {
      (base as Record<string, unknown>)[key] = (raw as Record<string, unknown>)[key];
    }
  }
  if (Array.isArray(obj.favoriteTags)) {
    base.favoriteTags = obj.favoriteTags.filter((t): t is string => typeof t === 'string');
  }
  if (Array.isArray(obj.dismissedSuggestions)) {
    base.dismissedSuggestions = obj.dismissedSuggestions
      .filter((t): t is string => typeof t === 'string')
      .slice(-MAX_DISMISSED_SUGGESTIONS);
  }
  if (Array.isArray(obj.dismissedAnnouncements)) {
    base.dismissedAnnouncements = obj.dismissedAnnouncements.filter(
      (t): t is string => typeof t === 'string'
    );
  }
  if (typeof obj.welcomeNoteSeeded === 'boolean') {
    base.welcomeNoteSeeded = obj.welcomeNoteSeeded;
  }
  if (typeof obj.importHintDismissed === 'boolean') {
    base.importHintDismissed = obj.importHintDismissed;
  }
  if (typeof obj.pinTimeoutMinutes === 'number' && Number.isFinite(obj.pinTimeoutMinutes)) {
    // "Immediately" (0) was removed - it re-prompted every render on
    // PIN-protected notes. Coerce any legacy 0 to the default 5.
    base.pinTimeoutMinutes = obj.pinTimeoutMinutes === 0 ? 5 : obj.pinTimeoutMinutes;
  }
  // A blob with no window of its own for the app lock inherits the PIN one
  // rather than the default, so a device set to lock after a minute cannot
  // come back sitting at five. Runs after the field above, which it reads.
  if (
    typeof obj.appLockTimeoutMinutes === 'number' &&
    Number.isFinite(obj.appLockTimeoutMinutes)
  ) {
    base.appLockTimeoutMinutes =
      obj.appLockTimeoutMinutes === 0 ? 5 : obj.appLockTimeoutMinutes;
  } else {
    base.appLockTimeoutMinutes = base.pinTimeoutMinutes;
  }
  if (obj.listPrefs !== undefined) {
    base.listPrefs = hydrateListPrefsStore(obj.listPrefs);
  }
  if (obj.scopedListPrefs !== undefined) {
    base.scopedListPrefs = hydrateScopedListPrefs(obj.scopedListPrefs);
  }
  if (typeof obj.tasksShowDone === 'boolean') {
    base.tasksShowDone = obj.tasksShowDone;
  }
  if (typeof obj.sinkCheckedTasks === 'boolean') {
    base.sinkCheckedTasks = obj.sinkCheckedTasks;
  }
  if (typeof obj.groupCheckedTasks === 'boolean') {
    base.groupCheckedTasks = obj.groupCheckedTasks;
  }
  if (typeof obj.taskConfetti === 'boolean') {
    base.taskConfetti = obj.taskConfetti;
  }
  if (Array.isArray(obj.taskCheckboxEffects)) {
    base.taskCheckboxEffects = normalizeCheckboxEffects(obj.taskCheckboxEffects, true);
  }
  if (isCheckedTaskStyle(obj.checkedTaskStyle)) {
    base.checkedTaskStyle = obj.checkedTaskStyle;
  }
  if (obj.agentFolder === null || (typeof obj.agentFolder === 'string' && obj.agentFolder.length <= 64)) {
    base.agentFolder = obj.agentFolder;
  }
  if (typeof obj.typedSymbols === 'boolean') {
    base.typedSymbols = obj.typedSymbols;
  }
  if (typeof obj.linkSuggestions === 'boolean') {
    base.linkSuggestions = obj.linkSuggestions;
  }
  if (typeof obj.confirmTrash === 'boolean') {
    base.confirmTrash = obj.confirmTrash;
  }
  if (typeof obj.confirmArchive === 'boolean') {
    base.confirmArchive = obj.confirmArchive;
  }
  // Own storage step 3, S10 (a developer build only): the dead man's switch armed for the storage.
  if (typeof obj.dmsWipesStorage === 'boolean') {
    base.dmsWipesStorage = obj.dmsWipesStorage;
  }
  if (typeof obj.spaces === 'boolean') {
    base.spaces = obj.spaces;
  }
  if (typeof obj.autoProtectLogins === 'boolean') {
    base.autoProtectLogins = obj.autoProtectLogins;
  }
  if (typeof obj.pinSalt === 'string') {
    base.pinSalt = obj.pinSalt;
  }
  if (typeof obj.pinHash === 'string') {
    base.pinHash = obj.pinHash;
  }
  if (typeof obj.pinIterations === 'number' && Number.isFinite(obj.pinIterations)) {
    base.pinIterations = obj.pinIterations;
  }
  if (Array.isArray(obj.medications)) {
    base.medications = obj.medications;
  }
  if (obj.trackerSettings && typeof obj.trackerSettings === 'object') {
    const ts = obj.trackerSettings as Partial<TrackerSettings>;
    const dts = defaultTrackerSettings();
    // A blob without the Habits question list predates the Habits tracker,
    // so nobody switched it off: it starts on, like on a new account. Once
    // the list is written, the person's choice stands.
    const adoptHabits = !('habits' in ts) && Array.isArray(ts.activeBuiltins) && !ts.activeBuiltins.includes('habits');
    base.trackerSettings = {
      activeBuiltins: Array.isArray(ts.activeBuiltins) ? (adoptHabits ? [...ts.activeBuiltins, 'habits'] : ts.activeBuiltins) : dts.activeBuiltins,
      customTrackers: Array.isArray(ts.customTrackers) ? ts.customTrackers : dts.customTrackers,
      archivedMedications: Array.isArray(ts.archivedMedications) ? ts.archivedMedications : dts.archivedMedications,
      habits: readHabits(ts.habits),
      weightUnit: WEIGHT_UNITS.includes(ts.weightUnit as WeightUnit) ? (ts.weightUnit as WeightUnit) : dts.weightUnit,
      waterUnit: WATER_UNITS.includes(ts.waterUnit as WaterUnit) ? (ts.waterUnit as WaterUnit) : dts.waterUnit,
      caffeineUnit: CAFFEINE_UNITS.includes(ts.caffeineUnit as CaffeineUnit) ? (ts.caffeineUnit as CaffeineUnit) : dts.caffeineUnit,
      bloodGlucoseUnit: BLOOD_GLUCOSE_UNITS.includes(ts.bloodGlucoseUnit as BloodGlucoseUnit) ? (ts.bloodGlucoseUnit as BloodGlucoseUnit) : dts.bloodGlucoseUnit,
    };
  }
  if (typeof obj.autoDeleteTrashDays === 'number' && Number.isFinite(obj.autoDeleteTrashDays) && obj.autoDeleteTrashDays >= 0) {
    base.autoDeleteTrashDays = obj.autoDeleteTrashDays;
  }
  if (typeof obj.biometricEnabled === 'boolean') {
    base.biometricEnabled = obj.biometricEnabled;
  }
  if (typeof obj.appLockEnabled === 'boolean') {
    base.appLockEnabled = obj.appLockEnabled;
  }
  if (typeof obj.pinWrapSalt === 'string') {
    base.pinWrapSalt = obj.pinWrapSalt;
  }
  if (typeof obj.pinWrapIV === 'string') {
    base.pinWrapIV = obj.pinWrapIV;
  }
  if (typeof obj.pinWrapCiphertext === 'string') {
    base.pinWrapCiphertext = obj.pinWrapCiphertext;
  }
  if (typeof obj.pinWrapIterations === 'number') {
    base.pinWrapIterations = obj.pinWrapIterations;
  }
  if (isColorTheme(obj.colorTheme)) {
    base.colorTheme = obj.colorTheme;
  } else if ((obj as Record<string, unknown>).colorTheme === 'cool-white') {
    // Legacy migration: cool-white was replaced by slate in v0.132.10.
    base.colorTheme = 'slate';
  }
  if (obj.viewMode === 'auto' || obj.viewMode === 'list' || obj.viewMode === 'grid') {
    base.viewMode = obj.viewMode;
  }
  // Members are NOT validated against the View union on purpose. An older
  // client that dropped a value it did not recognise would silently un-hide
  // a newer client's row on its next write; unknown members are ignored at
  // render instead. Same shape as favoriteTags above.
  if (Array.isArray(obj.viewOrder)) {
    base.viewOrder = obj.viewOrder.filter((v) => typeof v === 'string') as View[];
  }
  if (Array.isArray(obj.hiddenViews)) {
    base.hiddenViews = obj.hiddenViews.filter((v) => typeof v === 'string') as View[];
  }
  if (Array.isArray(obj.protectedViews)) {
    base.protectedViews = obj.protectedViews.filter((v) => typeof v === 'string') as View[];
  }
  if (Array.isArray(obj.hiddenInAll)) {
    base.hiddenInAll = obj.hiddenInAll.filter((v) => typeof v === 'string') as View[];
  }
  if (typeof obj.archivedInAll === 'boolean') {
    base.archivedInAll = obj.archivedInAll;
  }
  if (typeof obj.includeSubfolders === 'boolean') {
    base.includeSubfolders = obj.includeSubfolders;
  }
  // Not validated against the View union, for the reason above: an older
  // client that refused a value it did not recognise and wrote the blob back
  // would reset a newer client's choice. resolveStartView filters at read.
  if (typeof obj.startView === 'string') {
    base.startView = obj.startView as View;
  }
  if (obj.editorMode === 'formatted' || obj.editorMode === 'markdown') {
    base.editorMode = obj.editorMode;
  }
  if (isLineSpacing(obj.lineSpacing)) {
    base.lineSpacing = obj.lineSpacing;
  }
  if (isNestedNumbers(obj.nestedNumbers)) {
    base.nestedNumbers = obj.nestedNumbers;
  }
  if (obj.pageNumbers && typeof obj.pageNumbers === 'object') {
    base.pageNumbers = readPageNumbers(obj.pageNumbers);
  }
  if (isJournalTitleFormat(obj.journalTitleFormat)) {
    base.journalTitleFormat = obj.journalTitleFormat;
  }
  if (typeof obj.journalTitleSuffix === 'string') {
    base.journalTitleSuffix = obj.journalTitleSuffix.slice(0, JOURNAL_SUFFIX_MAX);
  }
  if (isDateOrder(obj.dateOrder)) base.dateOrder = obj.dateOrder;
  if (isClock(obj.clock)) base.clock = obj.clock;
  if (isWeekStart(obj.weekStart)) base.weekStart = obj.weekStart;
  if (isMeasurementUnits(obj.measurementUnits)) base.measurementUnits = obj.measurementUnits;
  if (typeof obj.journalTitlePattern === 'string') {
    base.journalTitlePattern = obj.journalTitlePattern.slice(0, JOURNAL_SUFFIX_MAX);
  }
  if (obj.folders !== undefined) {
    base.folders = validateFolders(obj.folders);
  }
  if (obj.foldersDeleted !== undefined) {
    base.foldersDeleted = validateFolderTombstones(obj.foldersDeleted);
  }
  // A folder cannot be both live and deleted. The tombstone wins, so a
  // client that predates the field and writes the array wholesale cannot
  // undo a deletion just by carrying its own older copy of the tree.
  if (base.foldersDeleted.length > 0 && base.folders.length > 0) {
    const gone = new Set(base.foldersDeleted.map((d) => d.id));
    if (base.folders.some((f) => gone.has(f.id))) {
      base.folders = validateFolders(base.folders.filter((f) => !gone.has(f.id)));
    }
  }
  if (obj.itemStyles !== undefined) {
    base.itemStyles = validateItemStyles(obj.itemStyles);
  }
  if (obj.deviceLabels !== undefined) {
    base.deviceLabels = validateDeviceLabels(obj.deviceLabels);
  }
  if (obj.extensionKeys !== undefined) {
    base.extensionKeys = validateExtensionKeys(obj.extensionKeys);
  }
  if (obj.customThemes !== undefined) {
    base.customThemes = validateCustomThemes(obj.customThemes);
  }
  if (obj.customIcons !== undefined) {
    base.customIcons = validateCustomIcons(obj.customIcons);
  }
  if (obj.themeIcons !== undefined) {
    base.themeIcons = validateCustomIcons(obj.themeIcons);
  }
  if (obj.graphViews !== undefined) {
    base.graphViews = validateGraphViews(obj.graphViews);
  }
  if (obj.calendarFeeds !== undefined) {
    base.calendarFeeds = validateCalendarFeeds(obj.calendarFeeds);
  }
  if (obj.formatBar !== undefined) {
    base.formatBar = validateFormatBarSetting(obj.formatBar);
  }
  if (obj.dashboard !== undefined) {
    base.dashboard = validateDashboardSetting(obj.dashboard);
  }
  if (obj.pinnedTabs !== undefined) {
    base.pinnedTabs = validatePinnedTabs(obj.pinnedTabs);
  }
  if (typeof obj.tintNotes === 'boolean') {
    base.tintNotes = obj.tintNotes;
  }
  if (isNoteColorStyle(obj.noteColorStyle)) {
    base.noteColorStyle = obj.noteColorStyle;
  }
  if (obj.folderSort && typeof obj.folderSort === 'object') {
    const raw = obj.folderSort as { field?: unknown; dir?: unknown };
    base.folderSort = {
      field: isFolderSortField(raw.field) ? raw.field : 'name',
      dir: raw.dir === 'desc' ? 'desc' : 'asc',
    };
  }
  if (obj.sidebarBrowse === 'tags' || obj.sidebarBrowse === 'folders') {
    base.sidebarBrowse = obj.sidebarBrowse;
  }
  if (obj.imageSpaceSaver === 'on' || obj.imageSpaceSaver === 'off') {
    base.imageSpaceSaver = obj.imageSpaceSaver;
  }
  if (obj.imageSpaceSaverLevel === 'standard' || obj.imageSpaceSaverLevel === 'small' || obj.imageSpaceSaverLevel === 'tiny') {
    base.imageSpaceSaverLevel = obj.imageSpaceSaverLevel;
  }
  if (obj.imageStripMetadata === 'on' || obj.imageStripMetadata === 'off') {
    base.imageStripMetadata = obj.imageStripMetadata;
  }
  if (obj.imagePhotoLocation === 'on' || obj.imagePhotoLocation === 'off') {
    base.imagePhotoLocation = obj.imagePhotoLocation;
  }
  if (obj.imageContactCeiling === 'on' || obj.imageContactCeiling === 'off') {
    base.imageContactCeiling = obj.imageContactCeiling;
  }
  if (Array.isArray(obj.milestonesSeen)) {
    base.milestonesSeen = obj.milestonesSeen.filter((k): k is string => typeof k === 'string');
  }
  if (typeof obj.firstSeenAt === 'string' && !Number.isNaN(Date.parse(obj.firstSeenAt))) {
    base.firstSeenAt = obj.firstSeenAt;
  }
  if (typeof obj.ratingDone === 'boolean') {
    base.ratingDone = obj.ratingDone;
  }
  if (obj.calendar && typeof obj.calendar === 'object') base.calendar = readCalendarSettings(obj.calendar as Record<string, unknown>);
  if (obj.checkIn && typeof obj.checkIn === 'object') base.checkIn = readCheckInSettings(obj.checkIn as Record<string, unknown>);
  if (Array.isArray(obj.factors)) base.factors = readFactors(obj.factors);
  if (Array.isArray(obj.customHabits)) base.customHabits = readCustomHabits(obj.customHabits);
  if (typeof obj.importPromptDismissed === 'boolean') {
    base.importPromptDismissed = obj.importPromptDismissed;
  }
  if (typeof obj.clipperHintDismissed === 'boolean') {
    base.clipperHintDismissed = obj.clipperHintDismissed;
  }
  // Anything that is not a finite, non-negative number reads as 0, which is
  // the value a blob written before this field existed effectively carries.
  if (typeof obj.settingsRev === 'number' && Number.isFinite(obj.settingsRev) && obj.settingsRev >= 0) {
    base.settingsRev = Math.floor(obj.settingsRev);
  }
  if (
    typeof obj.notesCreated === 'number' &&
    Number.isFinite(obj.notesCreated) &&
    obj.notesCreated >= 0
  ) {
    base.notesCreated = Math.floor(obj.notesCreated);
  }
  base.pwGen = readPwGen(obj.pwGen);
  return base;
}

/** Settings › Calendar from a blob: each field that holds, the default for the rest. */
function readCalendarSettings(c: Record<string, unknown>): CalendarSettings {
  const out = defaultCalendarSettings();
  const dayAlert = (v: unknown) => {
    if (v === null) return null;
    const a = v as { days?: unknown; at?: unknown } | undefined;
    return a && Number.isInteger(a.days) && (a.days as number) >= 0 && (a.days as number) <= 28 && isTime(a.at) ? { days: a.days as number, at: a.at } : undefined;
  };
  if (c.alertTimed === null || (Number.isInteger(c.alertTimed) && (c.alertTimed as number) >= 0 && (c.alertTimed as number) <= 40320)) out.alertTimed = c.alertTimed as number | null;
  const allDay = dayAlert(c.alertAllDay);
  if (allDay !== undefined) out.alertAllDay = allDay;
  const birthday = dayAlert(c.alertBirthday);
  if (birthday !== undefined) out.alertBirthday = birthday;
  if (c.alertVaultExpiry === null) out.alertVaultExpiry = null;
  else if (isValidVaultAlert(c.alertVaultExpiry)) out.alertVaultExpiry = { days: c.alertVaultExpiry.days, at: c.alertVaultExpiry.at };
  if (typeof c.weekNumbers === 'boolean') out.weekNumbers = c.weekNumbers;
  if (isTime(c.hourStart)) out.hourStart = c.hourStart;
  if (isTime(c.hourEnd)) out.hourEnd = c.hourEnd;
  if (typeof c.reminderTitles === 'boolean') out.reminderTitles = c.reminderTitles;
  const rawKinds = c.reminderTitleKinds && typeof c.reminderTitleKinds === 'object' ? (c.reminderTitleKinds as Record<string, unknown>) : null;
  if (rawKinds) {
    for (const key of ['notes', 'tasks', 'birthdays', 'vault', 'medications'] as const) {
      if (typeof rawKinds[key] === 'boolean') out.reminderTitleKinds[key] = rawKinds[key] as boolean;
    }
    if (typeof rawKinds.vault !== 'boolean' && typeof c.privateVaultReminders === 'boolean') {
      out.reminderTitleKinds.vault = !c.privateVaultReminders;
    }
    out.privateVaultReminders = !out.reminderTitleKinds.vault;
  } else if (typeof c.privateVaultReminders === 'boolean') {
    out.privateVaultReminders = c.privateVaultReminders;
    out.reminderTitleKinds.vault = !c.privateVaultReminders;
  }
  return out;
}

function readCheckInSettings(c: Record<string, unknown>): CheckInSettings {
  const out = defaultCheckInSettings();
  for (const key of ['all', 'askTrackers', 'showTextless'] as const) {
    if (typeof c[key] === 'boolean') out[key] = c[key] as boolean;
  }
  return out;
}

/** The alert lists a new alert starts with, from Settings › Calendar. */
export function alertDefaults(s: Pick<UserSettings, 'calendar'>): { timed: Alert[]; allDay: Alert[] } {
  const c = s.calendar;
  return {
    timed: c.alertTimed === null ? [] : [{ before: c.alertTimed }],
    allDay: c.alertAllDay === null ? [] : [{ ...c.alertAllDay }],
  };
}

/**
 * Scalars that clients in the field can predate. A blob such a client pushed
 * has no key for one, and `hydrate` fills in the default, which reads as the
 * person switching it back. Where the blob lacks the key, this device's value
 * stands. A collection merged at every sync point needs no entry: that merge
 * never reads absence as a reset. A collection merged only on the conflict
 * path does (`dismissedSuggestions`, `protectedViews`): a clean pull takes
 * the blob as it is, so without an entry a blob without the key dropped
 * every section lock on each device that pulled.
 * Spec: docs/internal/specs/section-lock.md
 */
const NEWER_SCALARS = ['tintNotes', 'noteColorStyle', 'archivedInAll', 'includeSubfolders', 'sinkCheckedTasks', 'groupCheckedTasks', 'taskConfetti', 'taskCheckboxEffects', 'checkedTaskStyle', 'agentFolder', 'typedSymbols', 'linkSuggestions', 'confirmTrash', 'confirmArchive', 'spaces', 'dateOrder', 'clock', 'weekStart', 'measurementUnits', 'viewOrder', 'journalTitlePattern', 'calendar', 'checkIn', 'nestedNumbers', 'pageNumbers', 'scopedListPrefs', 'dismissedSuggestions', 'protectedViews', 'imageSpaceSaverLevel', 'imagePhotoLocation'] as const;

/**
 * Whether the blob lacks a newer scalar this device holds at a value of its
 * own. The keep-list keeps it here; the pull then has to push it back, or
 * the account row goes on without it and every other device, a new one
 * included, reads the default.
 */
function keptNewerScalar(local: UserSettings, raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const defaults = defaultSettings();
  return (
    NEWER_SCALARS.some((key) => !(key in raw) && !atDefault(local, key, defaults)) ||
    (lacksWeightUnit(raw) && local.trackerSettings.weightUnit !== defaults.trackerSettings.weightUnit) ||
    (lacksTrackerKey(raw, 'waterUnit') && local.trackerSettings.waterUnit !== defaults.trackerSettings.waterUnit) ||
    (lacksTrackerKey(raw, 'caffeineUnit') && local.trackerSettings.caffeineUnit !== defaults.trackerSettings.caffeineUnit) ||
    (lacksTrackerKey(raw, 'bloodGlucoseUnit') && local.trackerSettings.bloodGlucoseUnit !== defaults.trackerSettings.bloodGlucoseUnit) ||
    (lacksHabits(raw) && JSON.stringify(local.trackerSettings.habits) !== JSON.stringify(defaults.trackerSettings.habits))
  );
}

type NewerScalar = (typeof NEWER_SCALARS)[number];

function atDefault(s: UserSettings, key: NewerScalar, defaults: UserSettings): boolean {
  return JSON.stringify(s[key]) === JSON.stringify(defaults[key]);
}

// The keys of NEWER_SCALARS this device holds no value of its own for: the
// row it last synced lacked them, and the value here is the default that
// `hydrate` filled in. Kept in the per-key base, beside `#protectedViews`.
const UNHELD_BASE_KEY = '#unheld';

/** The names of `allowed` that a JSON list holds, in the order of `allowed`. */
function namesOf<K extends string>(list: unknown, allowed: readonly K[]): K[] {
  return Array.isArray(list) ? allowed.filter((k) => list.includes(k)) : [];
}

function baseList<K extends string>(base: Record<string, string> | undefined, key: string, allowed: readonly K[]): K[] {
  const raw = base?.[key];
  if (raw === undefined) return [];
  try {
    return namesOf(JSON.parse(raw), allowed);
  } catch {
    return [];
  }
}

function unheldOf(base: Record<string, string> | undefined): NewerScalar[] {
  return baseList(base, UNHELD_BASE_KEY, NEWER_SCALARS);
}

/**
 * The two lists of NEWER_SCALARS with a merge of their own. A device that held
 * no list writes one over a row without the key with no base, so it knows
 * nothing of the lists other devices hold: the blob then carries
 * UNBASED_MARK: each list's name with the time it was first marked. A
 * device that holds a list of its own merges a marked list on a clean pull
 * with no base (a protect wins, the highest version of a pair wins) instead
 * of taking it whole, pushes over it with no base for the sections, and puts
 * the merge back without the mark. A device whose list came only from marked
 * blobs keeps the name under UNBASED_BASE_KEY in its base and carries the
 * mark on with its first time; its own base is the marked row it last
 * synced, so it merges per view with that base like any device. A mark older
 * than TOMBSTONE_RETENTION_MS is not a mark: a device away longer than that
 * has lost folder deletions too, and with no holder the mark would never
 * clear. Its time is the auth server's (`serverClockOf`, the token's signed
 * `iat`), so no device clock decides it where the session has a token; a
 * mark time later than that clock is carried on as that clock.
 * Spec: docs/internal/specs/section-lock.md
 */
const MERGED_LISTS = ['dismissedSuggestions', 'protectedViews'] as const;
type MergedList = (typeof MERGED_LISTS)[number];
const UNBASED_MARK = '#unbased';
const UNBASED_BASE_KEY = '#unbased';

/** The range a Date holds (ECMAScript): outside it `toISOString` throws. */
const DATE_RANGE_MS = 8.64e15;

/**
 * The auth server's time when it issued this session's access token: its
 * `iat` claim, which the server signs. A pass that reads or writes the row
 * sends a token the server still accepts, so this is at most one token
 * lifetime behind the server's clock: a mark reads as younger, never older.
 * Not `expires_at - expires_in`: after a session is adopted with
 * `setSession` (the managed sign-in), `expires_in` is set from the device
 * clock, so that difference is the device's time, and a token answer without
 * `expires_at` gets one from the device clock. Null without a readable `iat` in the Date range (the demo,
 * tests), and the device clock stands in.
 */
function serverClockOf(session: { access_token?: unknown } | null | undefined): number | null {
  const iat = jwtClaims(session?.access_token)?.iat;
  if (typeof iat !== 'number' || !Number.isFinite(iat)) return null;
  const ms = iat * 1000;
  return Math.abs(ms) <= DATE_RANGE_MS ? ms : null;
}

/** The live marks of a blob: each marked list with the time it was first marked. */
function marksOf(raw: unknown, now: number): Partial<Record<MergedList, string>> {
  const mark = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)[UNBASED_MARK] : undefined;
  const out: Partial<Record<MergedList, string>> = {};
  if (!mark || typeof mark !== 'object' || Array.isArray(mark)) return out;
  for (const k of MERGED_LISTS) {
    const at = (mark as Record<string, unknown>)[k];
    const t = typeof at === 'string' ? Date.parse(at) : NaN;
    if (Number.isFinite(t) && now - t <= TOMBSTONE_RETENTION_MS) out[k] = at as string;
  }
  return out;
}

function markedLists(raw: unknown, now: number): MergedList[] {
  const marks = marksOf(raw, now);
  return MERGED_LISTS.filter((k) => k in marks);
}

/** Whether this device holds no list of its own for `k`: it never pulled,
 *  it holds the default it never held, or its list came only from marked blobs. */
function noOwnList(everPulled: boolean, base: Record<string, string> | undefined, k: MergedList): boolean {
  return !everPulled || unheldOf(base).includes(k) || baseList(base, UNBASED_BASE_KEY, MERGED_LISTS).includes(k);
}

/** The lists of a marked blob merged with this device's, with no base, where
 *  this device holds a list of its own. */
function mergeMarkedLists(local: LocalCache, pulled: UserSettings, marked: readonly MergedList[]): MergedList[] {
  const own = marked.filter((k) => !noOwnList(local.everPulled, local.syncedKeys, k));
  if (own.includes('protectedViews')) pulled.protectedViews = mergeProtectedViews(local.settings.protectedViews, pulled.protectedViews);
  if (own.includes('dismissedSuggestions')) {
    pulled.dismissedSuggestions = mergeDismissedSuggestions(pulled.dismissedSuggestions, local.settings.dismissedSuggestions);
  }
  return own;
}

/** The lists a pull leaves with no own base here: marked in the row, or
 *  kept from an earlier marked row the row now lacks. */
function unbasedAfterPull(local: LocalCache, raw: unknown, now: number): MergedList[] {
  if (!raw || typeof raw !== 'object') return [];
  const marked = markedLists(raw, now);
  const was = baseList(local.syncedKeys, UNBASED_BASE_KEY, MERGED_LISTS);
  return MERGED_LISTS.filter(
    (k) => noOwnList(local.everPulled, local.syncedKeys, k) && (marked.includes(k) || (!(k in raw) && was.includes(k))),
  );
}

/** The lists a push marks: written (not left out), over a row that lacks the
 *  key or carries the mark, by a device that holds no list of its own. */
function unbasedToMark(base: Record<string, string> | undefined, everPulled: boolean, rowRaw: unknown, omitted: readonly string[], now: number): MergedList[] {
  if (!rowRaw || typeof rowRaw !== 'object') return [];
  const marked = markedLists(rowRaw, now);
  return MERGED_LISTS.filter(
    (k) => !omitted.includes(k) && (!(k in rowRaw) || marked.includes(k)) && noOwnList(everPulled, base, k),
  );
}

/** Whether this push writes the sections of a device that holds a list of
 *  its own over a row whose list was built with no base. A device with no
 *  list of its own has a base that is the marked row it last synced, so the
 *  per-view merge with it is right as it is. */
function holderOverMark(base: Record<string, string> | undefined, everPulled: boolean, rowRaw: unknown, now: number): boolean {
  return markedLists(rowRaw, now).includes('protectedViews') && !noOwnList(everPulled, base, 'protectedViews');
}

/**
 * The protected sections a push writes. Over a row whose list was built with
 * no base, a view the row lacks is no unprotect (that device never knew it),
 * so only this device's own unprotects drop: a view in its base that its own
 * list no longer holds. The row's views stand beside the base for that.
 */
function pushedViews(local: readonly View[], server: readonly View[], base: View[] | undefined, overMark: boolean): View[] {
  return mergeProtectedViews(local, overMark && base ? [...server, ...base] : server, base);
}

/** The blob a push writes: the unheld keys left out, the no-base mark added,
 *  each list with the time the row it writes over gave it, or `now`; a time
 *  later than `now` goes on as `now`, so a clock ahead cannot keep it. */
function blobOf(s: UserSettings, omitted: readonly string[], marked: readonly MergedList[], rowRaw: unknown, now: number): Record<string, unknown> {
  const out = withoutKeys(s, omitted);
  if (marked.length) {
    const was = marksOf(rowRaw, now);
    const at = (k: MergedList) => {
      const t = was[k];
      return t !== undefined && Date.parse(t) <= now ? t : new Date(now).toISOString();
    };
    out[UNBASED_MARK] = Object.fromEntries(marked.map((k) => [k, at(k)]));
  }
  return out;
}

/**
 * The keys a pull leaves unheld: the row lacks them, and this device held no
 * value of its own for them before (it had never pulled, or the key was
 * unheld already), so `hydrateOver` kept a default. A row that holds the key
 * makes it held.
 */
function unheldAfterPull(local: LocalCache, raw: unknown, pulled: UserSettings): NewerScalar[] {
  if (!raw || typeof raw !== 'object') return [];
  const was = unheldOf(local.syncedKeys);
  const defaults = defaultSettings();
  return NEWER_SCALARS.filter(
    (k) => !(k in raw) && (!local.everPulled || was.includes(k)) && atDefault(pulled, k, defaults),
  );
}

/**
 * The keys a push leaves out of the blob: unheld here, missing from the row
 * it writes over, and still at the default (a change made on this device
 * moves it off the default, and that change goes out). Written with the key,
 * the default would read as the person's choice to a device that holds a
 * value and pulls next, and a section lock would drop there. A device that
 * has never pulled (it edited offline, or its pull failed) holds no value of
 * the list it pulled, so every key counts as unheld there.
 */
function unheldToOmit(base: Record<string, string> | undefined, everPulled: boolean, rowRaw: unknown, s: UserSettings): NewerScalar[] {
  if (!rowRaw || typeof rowRaw !== 'object') return [];
  const defaults = defaultSettings();
  return (everPulled ? unheldOf(base) : [...NEWER_SCALARS]).filter((k) => !(k in rowRaw) && atDefault(s, k, defaults));
}

function withoutKeys(s: UserSettings, keys: readonly string[]): Record<string, unknown> {
  const out = { ...s } as Record<string, unknown>;
  for (const k of keys) delete out[k];
  return out;
}

/** The template lists of a settings blob as one comparable string. */
function templatesOf(s: UserSettings): string {
  return JSON.stringify([s.medications, s.trackerSettings.customTrackers, s.trackerSettings.archivedMedications]);
}

/** `hydrate`, keeping this device's value of a newer scalar the blob lacks. */
function hydrateOver(local: UserSettings, raw: unknown): UserSettings {
  const out = hydrate(raw);
  if (!raw || typeof raw !== 'object') return out;
  const keep = <K extends NewerScalar>(key: K) => {
    out[key] = local[key];
  };
  for (const key of NEWER_SCALARS) {
    if (!(key in raw)) keep(key);
  }
  // The weight unit sits inside `trackerSettings`, which every client
  // writes, so a blob from a client that predates the unit carries the
  // object without the key.
  if (lacksWeightUnit(raw)) {
    out.trackerSettings = { ...out.trackerSettings, weightUnit: local.trackerSettings.weightUnit };
  }
  // The water unit and the Habits question list sit there too, and are
  // kept the same way.
  if (lacksTrackerKey(raw, 'waterUnit')) {
    out.trackerSettings = { ...out.trackerSettings, waterUnit: local.trackerSettings.waterUnit };
  }
  if (lacksTrackerKey(raw, 'caffeineUnit')) {
    out.trackerSettings = { ...out.trackerSettings, caffeineUnit: local.trackerSettings.caffeineUnit };
  }
  if (lacksTrackerKey(raw, 'bloodGlucoseUnit')) {
    out.trackerSettings = { ...out.trackerSettings, bloodGlucoseUnit: local.trackerSettings.bloodGlucoseUnit };
  }
  if (lacksHabits(raw)) {
    out.trackerSettings = { ...out.trackerSettings, habits: local.trackerSettings.habits };
  }
  return out;
}

function lacksWeightUnit(raw: object): boolean {
  return lacksTrackerKey(raw, 'weightUnit');
}

function lacksHabits(raw: object): boolean {
  return lacksTrackerKey(raw, 'habits');
}

function lacksTrackerKey(raw: object, key: string): boolean {
  const ts = (raw as { trackerSettings?: unknown }).trackerSettings;
  return !!ts && typeof ts === 'object' && !(key in ts);
}

/** The earlier of two optional ISO stamps; null only when both are null. */
function olderStamp(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return a < b ? a : b;
}

// ------------------------------------------------------------------
// Local cache (localStorage)
// ------------------------------------------------------------------

// The key (and its demo twin) lives in settingsLocalKey.ts so the
// light notesCreated.ts module can share it - see the comment there.
const localKey = settingsLocalKey;

type LocalCache = {
  settings: UserSettings;
  // ISO timestamp of the last local mutation - used as "client updatedAt"
  // when pushing to the server, so last-write-wins is deterministic.
  updatedAt: string;
  // Whether we have a local change that hasn't been pushed yet. Set on
  // every mutation; cleared after a successful push.
  dirty: boolean;
  // Whether this device has ever SEEN the server's settings row: a pull
  // that decrypted it, a pre-push merge that decrypted it, or a pull that
  // proved no row exists. While false, this device's blob is defaults plus
  // seconds of local history - so a dirty push must take the server row as
  // its base (full mergeSettings), never the ad-hoc local-wins merge. A
  // fresh device that went dirty before its first pull (the v0.450.0
  // firstSeenAt stamp, a pre-pull note create) used to skip the pull AND
  // win the push, overwriting the account's folders, favorite tags, PIN
  // and prefs with defaults. Legacy caches lack the field and default to
  // TRUE: they belong to devices that synced before this field shipped,
  // and treating them as never-pulled would revert their next genuine
  // scalar edit.
  everPulled: boolean;
  // Whether this tab does NOT know the account's PIN fields. The four wrap
  // fields are a durable copy of the phrase under four digits, and the PIN's
  // own salt and hash give the four digits up to an offline search in
  // minutes, so a device the user marked untrusted keeps all of them out of
  // localStorage the way it keeps the phrase out: the envelope on disk
  // carries them as null there, and the real values live in a side key in
  // the tab's own memory (tabSecrets) for as long as the page does. With no side key the fields are
  // unknown, which is NOT the same as the account holding none: syncPinWrap
  // does nothing with an unknown wrap, and the push takes the fields from the
  // server row it reads rather than sending nulls over the account's PIN.
  // Never written to disk. Always false on a trusted device, whose envelope
  // carries the fields.
  wrapWithheld: boolean;
  // The account's freshness counter as of the last completed sync: the row
  // this device last adopted or pushed. A server row below it is a
  // rollback: the restore of unknown wrap fields refuses it, and the push
  // keeps this device's values over it. None of them can use
  // `settings.settingsRev`, because a dirty cache also counts this device's
  // own unpushed saves and an honest row would read as a rollback. Written
  // to disk on every device; a trusted envelope wrote none at first.
  syncedRev: number;
  // A fingerprint per top-level setting of the values as last synced (the row
  // this device last adopted or pushed), so a push sends only what changed
  // here and keeps the server's value for everything else. Absent on a cache
  // written before this shipped, which pushes as before until its next sync.
  // The PIN group has one fingerprint under PIN_GROUP_KEY, kept off the disk
  // of an untrusted device with the fields themselves.
  syncedKeys?: Record<string, string>;
  // Whether the sealed part of the cache (settingsSeal.ts) was locked when
  // this cache was read: no local data key yet, at the boot or on the lock
  // screen. Its settings are then placeholders, a write keeps the sealed part
  // as it is, and no settings pass runs. Never written to disk.
  sealedLocked?: boolean;
  // The PIN wrap of a version 3 envelope whose sealed part did not open or
  // holds none of its fields: unknown, never a removal (isPinWrapWithheld).
  // Never written to disk.
  wrapUnknown?: boolean;
  // The key epoch (keyRing.ts) of the server row these settings were last
  // read from. Absent is epoch 1, so the cache of an account that never
  // changed its phrase keeps its shape. syncPinWrap installs no wrap from a
  // cache below the account's epoch: its wrap is one of an earlier phrase.
  // Spec: docs/internal/plans/phrase-change.md (6.5, settings epoch)
  keyEpoch?: number;
  // Step 3 (own-storage.md 8.8): two independent monotonic freshness counters
  // (rowRev/syncedRowRev for the server row's PIN group + pointer, and
  // objRev/syncedObjRev for the s/<hex> object), dirty flags split by target,
  // and the last synced s/<hex> nonce. Written only in DEV; absent in server mode.
  rowRev?: number;
  syncedRowRev?: number;
  objRev?: number;
  syncedObjRev?: number;
  dirtyRow?: boolean;
  dirtyObj?: boolean;
  settingsObjNonce?: string;
};

/** The cache field for a key epoch: none for epoch 1 or an unreadable one. */
function epochField(epoch: number | undefined): { keyEpoch?: number } {
  return epoch !== undefined && Number.isSafeInteger(epoch) && epoch > 1 ? { keyEpoch: epoch } : {};
}

/**
 * The lock settings each device keeps for itself (#662): a phone can lock
 * sooner than a computer at home. They stay in this cache like any other
 * setting, and the sync never moves them: a pull keeps this device's values,
 * and a push carries the server's, so the account row keeps the value it held
 * before this shipped. A device that has never pulled takes the account's
 * values with its first pull, which is how each device copied its own at the
 * first start after the update. Spec: docs/contrib/biometric-unlock.md (section 5)
 */
export const DEVICE_SETTINGS = ['appLockEnabled', 'appLockTimeoutMinutes', 'pinTimeoutMinutes'] as const;

/** `s` with the device settings of `from`. */
function withDeviceSettings(s: UserSettings, from: UserSettings): UserSettings {
  return {
    ...s,
    appLockEnabled: from.appLockEnabled,
    appLockTimeoutMinutes: from.appLockTimeoutMinutes,
    pinTimeoutMinutes: from.pinTimeoutMinutes,
  };
}

/** The credential fields that change together: a hash from one edit beside a
 *  wrap from another opens nothing. */
const PIN_GROUP = [
  'pinSalt', 'pinHash', 'pinIterations',
  'pinWrapSalt', 'pinWrapIV', 'pinWrapCiphertext', 'pinWrapIterations',
] as const;
const PIN_GROUP_KEY = '#pin';
// The group as it was before the app lock switch became a device setting. A
// base written then fingerprints this shape, so a group that matches either
// shape is unchanged; the next sync writes the new one.
const LEGACY_PIN_GROUP = [...PIN_GROUP, 'appLockEnabled'] as const;

/** Settings the push merges by their own rule (a union, a tree merge, a
 *  maximum, a flag that never goes back), never by the per-key base. */
const OWN_RULE_KEYS = new Set<string>([
  'settingsRev', 'notesCreated', 'folders', 'foldersDeleted', 'itemStyles', 'deviceLabels', 'extensionKeys',
  'customThemes', 'customIcons', 'themeIcons', 'graphViews', 'calendarFeeds', 'formatBar', 'dashboard', 'pinnedTabs', 'factors', 'customHabits', 'medications', 'trackerSettings',
  'favoriteTags', 'dismissedAnnouncements', 'dismissedSuggestions', 'welcomeNoteSeeded', 'importHintDismissed',
  'milestonesSeen', 'firstSeenAt', 'ratingDone', 'importPromptDismissed', 'clipperHintDismissed', ...PIN_GROUP,
  ...DEVICE_SETTINGS, 'protectedViews',
]);

// The protected sections as last synced, the list itself rather than a
// fingerprint, so a push can tell per section which side changed it.
const VIEWS_BASE_KEY = '#protectedViews';

/**
 * The protected sections, merged per section (beta #139 part 6). A section
 * both sides hold stays protected. A section one side holds stays protected
 * unless the base held it too, which means the other side unprotected it and
 * this side left it alone. Without a base nothing tells a protect from an
 * unprotect, and protect wins.
 */
function mergeProtectedViews(local: readonly View[], server: readonly View[], base?: readonly View[]): View[] {
  const out = new Set<View>([...server, ...local]);
  if (!base) return [...out];
  const was = new Set(base);
  const here = new Set(local);
  const there = new Set(server);
  for (const v of [...out]) if (was.has(v) && (!here.has(v) || !there.has(v))) out.delete(v);
  return [...out];
}

function viewsBaseOf(base: Record<string, string> | undefined): View[] | undefined {
  const raw = base?.[VIEWS_BASE_KEY];
  if (raw === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed.filter((v) => typeof v === 'string') as View[]) : undefined;
  } catch {
    return undefined;
  }
}

/** FNV-1a over canonical JSON: a change marker, not a secret. */
function fingerprint(value: unknown): string {
  const text = canonicalJson(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16) + ':' + text.length;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value as Record<string, unknown>).filter((k) => (value as Record<string, unknown>)[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(',')}}`;
}

/** The group in a fixed order, an absent field written as null, so two
 *  devices holding the same group always read the same marker. */
function pinGroupOf(s: UserSettings): unknown[] {
  return PIN_GROUP.map((k) => s[k] ?? null);
}

/** Whether `s` holds a PIN group other than the one the base fingerprints. */
function pinGroupChanged(s: UserSettings, base: string): boolean {
  return fingerprint(pinGroupOf(s)) !== base
    && fingerprint(LEGACY_PIN_GROUP.map((k) => s[k] ?? null)) !== base;
}

/** The per-key base of a settings object this device has just synced. The
 *  PIN group's marker only where the fields themselves are known. */
function syncedKeysOf(s: UserSettings, wrapKnown: boolean, unheld: readonly NewerScalar[] = [], unbased: readonly MergedList[] = []): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(s)) {
    if (!OWN_RULE_KEYS.has(key)) out[key] = fingerprint(value);
  }
  out[VIEWS_BASE_KEY] = JSON.stringify(s.protectedViews);
  if (unheld.length) out[UNHELD_BASE_KEY] = JSON.stringify(unheld);
  if (unbased.length) out[UNBASED_BASE_KEY] = JSON.stringify(unbased);
  if (wrapKnown) out[PIN_GROUP_KEY] = fingerprint(pinGroupOf(s));
  return out;
}

/**
 * The blob a dirty device pushes over the server's: each setting this device
 * changed since its last sync keeps its value, and every other setting takes
 * the server's. A device that was offline while another changed a setting
 * used to push its whole copy, and creating one note counts as a settings
 * write, so the Trash auto-delete or the PIN came back the way they were.
 * Spec: docs/internal/design-decisions.md (Settings merge key by key)
 *
 * The PIN group moves whole. Only one side changed it: that side's. Both:
 * the server's, never the newer one, because a device clock can lie and an
 * offline device would put an old PIN back; the loss is logged. Fields this
 * tab does not know (an untrusted device) are not a change: the server's.
 */
function mergePinGroup(
  local: UserSettings,
  server: UserSettings,
  base: Record<string, string> | undefined,
  wrapWithheld: boolean,
): PinWrapFields {
  const pinBase = base?.[PIN_GROUP_KEY];
  const localPin = !wrapWithheld && pinBase !== undefined && pinGroupChanged(local, pinBase);
  const serverPin = pinBase === undefined || pinGroupChanged(server, pinBase);
  if (wrapWithheld || !localPin) return pickWrap(server);
  if (!serverPin) return pickWrap(local);
  // An upgrade of the same secret this tab saved (a legacy hash or wrap at
  // today's count) is no change the person made: it goes without a notice.
  // Spec: docs/internal/plans/pin-wrap-hardening.md (section 3)
  if (isOwnPinUpgrade(local)) {
    logAuthEvent('settings:pin-upgrade-dropped');
  } else {
    markPinChangeLost();
    logAuthEvent('settings:credential-change-lost');
    console.warn('[settings] a PIN change made here lost to one made on another device');
  }
  return pickWrap(server);
}

function perKeyMerge(
  local: UserSettings,
  merged: UserSettings,
  server: UserSettings,
  base: Record<string, string> | undefined,
  wrapWithheld: boolean,
  viewsOverMark = false,
  opts?: { skipPin?: boolean; skipContent?: boolean },
): UserSettings {
  const protectedViews = opts?.skipContent
    ? merged.protectedViews
    : pushedViews(local.protectedViews, server.protectedViews, viewsBaseOf(base), viewsOverMark);
  if (!base) return { ...merged, protectedViews };
  const out = { ...merged, protectedViews } as Record<string, unknown>;
  if (!opts?.skipContent) {
    const localRec = local as unknown as Record<string, unknown>;
    const serverRec = server as unknown as Record<string, unknown>;
    for (const key of new Set([...Object.keys(localRec), ...Object.keys(serverRec)])) {
      if (OWN_RULE_KEYS.has(key)) continue;
      const was = base[key];
      // A setting the base does not know (newer than this cache) keeps the
      // merge's answer.
      if (was === undefined) continue;
      if (fingerprint(localRec[key]) !== was) out[key] = localRec[key];
      else if (key in serverRec) out[key] = serverRec[key];
    }
  }
  if (!opts?.skipPin) {
    const chosenPin = mergePinGroup(local, server, base, wrapWithheld);
    for (const key of PIN_GROUP) out[key] = chosenPin[key];
  }
  return out as unknown as UserSettings;
}

// Set when a PIN change made on this device lost to one made on another;
// the PIN tab says so once (takePinChangeLost). Not a secret; the key is
// bucketed and cleared with the PIN cache (pin.ts).
function markPinChangeLost(): void {
  try {
    localStorage.setItem(PIN_CHANGE_LOST_KEY, '1');
  } catch {
    /* the message is lost with it, the PIN is not */
  }
}

/** Whether a PIN change made here lost to another device's since the PIN tab
 *  last said so; reading it clears it. */
export function takePinChangeLost(): boolean {
  try {
    const lost = localStorage.getItem(PIN_CHANGE_LOST_KEY) === '1';
    localStorage.removeItem(PIN_CHANGE_LOST_KEY);
    return lost;
  } catch {
    return false;
  }
}

type PinHashFields = Pick<UserSettings, 'pinSalt' | 'pinHash' | 'pinIterations'>;

type PinWrapFields = PinHashFields & Pick<
  UserSettings,
  'pinWrapSalt' | 'pinWrapIV' | 'pinWrapCiphertext' | 'pinWrapIterations'
>;

const NULL_WRAP: PinWrapFields = {
  pinSalt: null,
  pinHash: null,
  pinIterations: null,
  pinWrapSalt: null,
  pinWrapIV: null,
  pinWrapCiphertext: null,
  pinWrapIterations: null,
};

// Credential-bucketed like the wrap keys biometric.ts writes, so a demo
// session's copy is swept with the rest of the `.demo` bucket.
const wrapSideKey = () => credentialKey('privacynotes.settings.pinWrap');
// The PIN group's base marker on an untrusted device: in the tab, with the
// wrap it describes, never on the disk.
const pinMarkerSideKey = () => credentialKey('privacynotes.settings.pinMarker');

function pickWrap(s: UserSettings): PinWrapFields {
  return {
    pinSalt: s.pinSalt,
    pinHash: s.pinHash,
    pinIterations: s.pinIterations,
    pinWrapSalt: s.pinWrapSalt,
    pinWrapIV: s.pinWrapIV,
    pinWrapCiphertext: s.pinWrapCiphertext,
    pinWrapIterations: s.pinWrapIterations,
  };
}

/** The four wrap fields alone, without the hash. */
function pickWrapFields(s: UserSettings): Pick<UserSettings, 'pinWrapSalt' | 'pinWrapIV' | 'pinWrapCiphertext' | 'pinWrapIterations'> {
  return { pinWrapSalt: s.pinWrapSalt, pinWrapIV: s.pinWrapIV, pinWrapCiphertext: s.pinWrapCiphertext, pinWrapIterations: s.pinWrapIterations };
}

function pickHash(s: UserSettings): PinHashFields {
  return { pinSalt: s.pinSalt, pinHash: s.pinHash, pinIterations: s.pinIterations };
}

function readWrapSideKey(): PinWrapFields | null {
  try {
    const raw = tabSecrets.getItem(wrapSideKey());
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<PinWrapFields>;
    return {
      pinSalt: typeof p.pinSalt === 'string' ? p.pinSalt : null,
      pinHash: typeof p.pinHash === 'string' ? p.pinHash : null,
      pinIterations: typeof p.pinIterations === 'number' ? p.pinIterations : null,
      pinWrapSalt: typeof p.pinWrapSalt === 'string' ? p.pinWrapSalt : null,
      pinWrapIV: typeof p.pinWrapIV === 'string' ? p.pinWrapIV : null,
      pinWrapCiphertext: typeof p.pinWrapCiphertext === 'string' ? p.pinWrapCiphertext : null,
      pinWrapIterations: typeof p.pinWrapIterations === 'number' ? p.pinWrapIterations : null,
    };
  } catch {
    return null;
  }
}

/**
 * The untrusted view of a parsed envelope. An envelope that still carries a
 * wrap was written before the cache withheld it: keep the values and rewrite
 * it once, so the ciphertext leaves the disk on the first read. Otherwise the
 * side key says what this tab knows, present or known absent, and no side
 * key means unknown.
 *
 * An envelope can also predate the withheld PIN hash, with the wrap already
 * nulled beside it and a side key that holds the wrap only. Its hash is the
 * account's as this device last knew it, so it fills in what the side key
 * lacks, and the rewrite takes it off the disk. The wrap stays as the side
 * key says: present, known absent, or unknown.
 */
function untrustedView(cache: LocalCache): LocalCache {
  if (hasPinWrap(cache.settings)) {
    const known = { ...cache, wrapWithheld: false };
    writeLocal(known);
    return known;
  }
  const legacyHash = cache.settings.pinHash ? pickHash(cache.settings) : null;
  const side = readWrapSideKey();
  const marker = side ? readRaw(tabSecrets, pinMarkerSideKey()) : null;
  const syncedKeys = cache.syncedKeys && marker ? { ...cache.syncedKeys, [PIN_GROUP_KEY]: marker } : cache.syncedKeys;
  const view: LocalCache = side
    ? { ...cache, settings: { ...cache.settings, ...side, ...(side.pinHash ? {} : legacyHash) }, wrapWithheld: false, ...(syncedKeys ? { syncedKeys } : {}) }
    : { ...cache, settings: { ...cache.settings, ...NULL_WRAP }, wrapWithheld: withholdsWrap(false) };
  if (legacyHash) writeLocal(view);
  return view;
}

/**
 * Whether a tab with no side key withholds the PIN fields as unknown. The
 * demo never pulls a row that could fill them in, so there its nulls are
 * known absent: otherwise every save writes a new PIN hash as null and the
 * demo can never set a PIN. Pinned by tests/demoPin.test.ts.
 */
function withholdsWrap(trusted: boolean): boolean {
  return !trusted && !isDemoMode();
}

const EPOCH = '1970-01-01T00:00:00.000Z';
// The sealed part of this cache (settingsSeal.ts), which in the apps holds
// the PIN wrap: a credential save that did not land puts it back too.
const SEALED_SETTINGS_KEY = 'privacynotes.settings.sealed';

/** The base as an untrusted envelope keeps it: no marker of the PIN group. */
function withoutPinMarker(keys: Record<string, string>): Record<string, string> {
  const { [PIN_GROUP_KEY]: _pin, ...rest } = keys;
  return rest;
}

/** The per-key base: the readable envelope's, and the sealed settings' own,
 *  which a split envelope keeps only in the sealed part. */
function readSyncedKeys(raw: unknown, sealedBase?: Record<string, string>): { syncedKeys?: Record<string, string> } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === 'string') out[k] = v;
  return { syncedKeys: sealedBase ? { ...out, ...sealedBase } : out };
}

function readLocal(): LocalCache {
  const trusted = isTrustedDevice();
  try {
    const raw = localStorage.getItem(localKey());
    if (!raw) {
      return { settings: defaultSettings(), updatedAt: EPOCH, dirty: false, everPulled: false, wrapWithheld: withholdsWrap(trusted), syncedRev: 0 };
    }
    const parsed = JSON.parse(raw) as Partial<LocalCache>;
    const opened = openSealedPart(parsed);
    const hydrated = hydrate(opened.settings);
    const settings = opened.locked
      ? withPlaceholders(hydrated)
      : opened.absorbed
        ? { ...hydrated, settingsRev: hydrated.settingsRev + 1 }
        : hydrated;
    const cache: LocalCache = {
      settings,
      updatedAt: opened.absorbed ? new Date().toISOString() : typeof opened.updatedAt === 'string' ? opened.updatedAt : EPOCH,
      dirty: parsed.dirty === true || opened.absorbed,
      // Legacy caches (no field): a CLEAN one belongs to a device whose
      // last pass completed, so it has pulled; a DIRTY one is ambiguous -
      // it can be a healthy device with a pending offline edit, or a
      // pre-fix fresh sign-in whose default blob never pushed (the wipe,
      // one pass from completing). Treat dirty-legacy as never-pulled:
      // the worst case for the healthy device is one server-base merge
      // that reverts its pending scalar edit, while the worst case of
      // the opposite guess is the full account wipe. One completed pass
      // writes the field explicitly and retires this heuristic.
      everPulled: everPulledOf(opened.everPulled, parsed.dirty),
      wrapWithheld: false,
      // An envelope without the field predates it (a trusted one wrote none
      // at first). A clean one holds what it last synced, so its own
      // counter is the synced one. A dirty one also counts its unsent saves,
      // and read as synced that counter made every newer row look like a
      // rollback: the push then skipped the merge and put back what other
      // devices changed. No counter is known there, so none is refused.
      // Spec: docs/internal/plans/pin-wrap-hardening.md (section 2)
      syncedRev:
        typeof parsed.syncedRev === 'number' && Number.isFinite(parsed.syncedRev) && parsed.syncedRev >= 0
          ? Math.floor(parsed.syncedRev)
          : parsed.dirty === true ? 0 : hydrated.settingsRev,
      ...(readSyncedKeys(parsed.syncedKeys, opened.base)),
      ...(opened.locked ? { sealedLocked: true } : {}),
      ...(opened.wrapUnknown ? { wrapUnknown: true } : {}),
      ...epochField(parsed.keyEpoch),
      ...(readSplitCacheMeta(parsed, opened.absorbed)),
    };
    const view = viewFor(cache, parsed, trusted);
    // A cache that still holds the sealed settings in the clear, or that
    // took the sealed part back in, goes to the disk split on this read.
    if (opened.rewrite && localDataKeyCopy() !== null && mayWriteUnstamped()) writeLocal(view);
    return view;
  } catch {
    return { settings: defaultSettings(), updatedAt: EPOCH, dirty: false, everPulled: false, wrapWithheld: withholdsWrap(trusted), syncedRev: 0 };
  }
}

function everPulledOf(value: unknown, dirty: unknown): boolean {
  return value === undefined ? dirty !== true : value === true;
}

/** The parsed envelope as this tab may see it: the PIN fields an untrusted
 *  device withholds, and the nulls a trusted reader must not believe. */
function viewFor(cache: LocalCache, parsed: Partial<LocalCache>, trusted: boolean): LocalCache {
  if (!trusted) return untrustedView(cache);
  // A trusted reader of an envelope an untrusted session wrote: the four
  // nulls are that session's withholding, not the account's state, and
  // the side key it kept them in belongs to a tab that is gone. Unknown,
  // until a pass reads the row and writes the trusted shape back.
  if (parsed.wrapWithheld === true) {
    return { ...cache, settings: { ...cache.settings, ...NULL_WRAP }, wrapWithheld: true };
  }
  return cache;
}

/**
 * The fields this bundle keeps beside the fence on a split envelope. The
 * envelope's own `updatedAt` and `everPulled` are written as the epoch and
 * false, for the bundles before the split: they read the readable part,
 * whose sealed settings are missing, as a device that never pulled, so their
 * pass takes the server copy and never pushes the empty lists over it.
 * Spec: docs/internal/specs/local-at-rest.md (section 3.4, the fence)
 */
// Version 2 seals every setting but the readable list (RFS #226); version 1
// sealed a named list of fifteen. A bundle that knows only version 1 reads a
// version 2 envelope as one from before the split, the fence above: the
// settings it does not find sealed are not in its readable part, and it
// takes the server copy rather than read them as defaults it pulled. This
// bundle reads both, and writes a version 1 envelope again as version 2.
// Version 3, written in the apps and (since stage 2 of derived-keys-design.md)
// in a browser, also seals the account's PIN wrap
// (settingsSeal.ts, `splitVersionHere`): a bundle that knows only 1 and 2
// reads it as an envelope from before the split, the fence above, so it never
// reads the four missing wrap fields as a PIN removed. This bundle reads all
// three; a readable wrap of a version 2 envelope stands until the next write
// moves it into the sealed part.
type SplitMeta = { v: 1 | 2 | 3; updatedAt: string; everPulled: boolean };

function readSplitMeta(raw: unknown): SplitMeta | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Partial<SplitMeta>;
  if ((m.v !== 1 && m.v !== 2 && m.v !== 3) || typeof m.updatedAt !== 'string' || typeof m.everPulled !== 'boolean') return null;
  return { v: m.v, updatedAt: m.updatedAt, everPulled: m.everPulled };
}

type OpenedEnvelope = {
  /** The settings to hydrate. */
  settings: unknown;
  updatedAt: unknown;
  everPulled: unknown;
  /** The sealed part is there and no key is registered. */
  locked: boolean;
  /** The sealed part merged back into a readable cache, with a change. */
  absorbed: boolean;
  /** Write the cache back split once read. */
  rewrite: boolean;
  /** The per-key base sealed with the sealed part, when it opened. */
  base?: Record<string, string>;
  /** A version 3 envelope whose sealed part did not open or holds
   *  no wrap fields: the PIN wrap is unknown here, never removed. */
  wrapUnknown?: boolean;
};

let sealedUnreadableLogged = false;

/**
 * Join the readable envelope and the sealed part. Four cases:
 * - A split envelope and a sealed part that opens: one cache.
 * - A split envelope and no key: the readable part, the sealed one locked.
 * - A split envelope and a sealed part that is gone or does not open: the
 *   readable part as a device that never pulled, so the next pass takes the
 *   server copy. Only an unsynced sealed change is lost, and only here.
 * - A readable envelope: from before the split, or written since by an older
 *   bundle on this device (a downgrade, an old tab). A sealed part beside it
 *   merges in as a second device would, so a change that waited in it
 *   survives the older bundle.
 */
function openSealedPart(parsed: Partial<LocalCache> & { split?: unknown }): OpenedEnvelope {
  const split = readSplitMeta(parsed.split);
  const plain: OpenedEnvelope = {
    settings: parsed.settings,
    updatedAt: parsed.updatedAt,
    everPulled: parsed.everPulled,
    locked: false,
    absorbed: false,
    rewrite: false,
  };
  if (!split && !settingsSealOn()) return plain;
  const sealed = readSealedSettings();
  if (split) {
    const meta = { updatedAt: split.updatedAt, everPulled: split.everPulled };
    // Version 3 keeps the PIN wrap in the sealed part only (settingsSeal.ts).
    // Spec: docs/internal/plans/pin-wrap-hardening.md (section 5.4, C2-2)
    const wrapUnknown = split.v === 3 && (sealed.state !== 'open' || !('pinWrapCiphertext' in sealed.fields));
    if (sealed.state === 'open') {
      return { ...plain, ...meta, settings: { ...(parsed.settings as object), ...sealed.fields }, base: sealed.base, rewrite: split.v !== splitVersionHere(), wrapUnknown };
    }
    if (sealed.state === 'locked') return { ...plain, ...meta, locked: true, wrapUnknown };
    if (!sealedUnreadableLogged) {
      sealedUnreadableLogged = true;
      logAuthEvent('settings:sealed-unreadable', { state: sealed.state });
    }
    return { ...plain, updatedAt: EPOCH, everPulled: false, rewrite: true, wrapUnknown };
  }
  if (sealed.state === 'locked') return plain;
  if (sealed.state !== 'open') return { ...plain, rewrite: true };
  const plainPulled = everPulledOf(parsed.everPulled, parsed.dirty);
  // A sealed part with nothing unsynced holds only what the server has, and
  // the older bundle has read the server since: its copy stands whole, so a
  // removal made there (a favorite, a template) is not undone by a union.
  if (!sealed.dirty && plainPulled) return { ...plain, rewrite: true };
  const settings = absorbSealedPart(parsed.settings, sealed.fields, sealed.base, sealed.dirty, plainPulled);
  const absorbed = canonicalJson(pickSealed(hydrate(settings))) !== canonicalJson(pickSealed(hydrate(parsed.settings)));
  return { ...plain, settings, absorbed, rewrite: true };
}

/**
 * The readable cache an older bundle wrote, and the sealed part this bundle
 * left beside it: two copies of one device, merged as two devices merge, so
 * neither side's folder, template or pick is dropped. A plain sealed setting
 * this bundle changed and never pushed stands: its value differs from the
 * base sealed with it, or, with no base for it, the sealed part held an
 * unpushed change. Any other follows the older bundle once it has read the
 * server row; before that the older bundle holds the defaults it hydrated,
 * and the sealed part's stand.
 */
function absorbSealedPart(
  plainRaw: unknown,
  sealedFields: Record<string, unknown>,
  sealedBase: Record<string, string>,
  sealedDirty: boolean,
  plainPulled: boolean,
): UserSettings {
  const plain = hydrate(plainRaw);
  const sealed = hydrate({ ...(plainRaw as object), ...sealedFields });
  const merged = plainPulled ? mergeSettings(sealed, plain) : mergeSettings(plain, sealed);
  const out = { ...plain, ...pickSealed(merged) } as Record<string, unknown>;
  const sealedRec = sealed as unknown as Record<string, unknown>;
  for (const k of Object.keys(sealedFields)) {
    if (OWN_RULE_KEYS.has(k)) continue;
    const was = sealedBase[k];
    if (was === undefined ? sealedDirty : fingerprint(sealedRec[k]) !== was) out[k] = sealedRec[k];
  }
  return out as unknown as UserSettings;
}

/**
 * Whether a save landed after `seen` was read. A pass that waited on the
 * network must not write over it. Both fields, because every save steps the
 * counter, and two saves in one millisecond carry the same stamp.
 */
function savedSince(seen: LocalCache): boolean {
  const now = readLocal();
  return now.updatedAt !== seen.updatedAt || now.settings.settingsRev !== seen.settings.settingsRev;
}

function writeLocal(cache: LocalCache): void {
  // The stored session follows the lock from the same place (sessionSeal.ts),
  // in a microtask, once the writes below have landed.
  queueMicrotask(settleStoredSession);
  const { wrapWithheld, syncedRev, sealedLocked: _locked, wrapUnknown: _unknown, ...stored } = cache;
  const trusted = isTrustedDevice();
  // In the apps the PIN wrap is a sealed setting (settingsSeal.ts), so the
  // sealed part of a write that withholds it (an untrusted device) carries
  // it as null too: no wrap lands in the sealed part of a device that must
  // hold none. A kept cache after a forced sign-out is written with no local
  // key, so its sealed part stays as it was: the wrap in it opens only with
  // the phrase, and every reader takes the cache as withheld.
  const toDisk = trusted && !wrapWithheld ? diskShape(cache) : diskShape({ ...cache, settings: { ...cache.settings, ...NULL_WRAP } }, false);
  // A trusted device that knows its wrap writes the shape it always had,
  // plus the synced counter: without it the next read takes the counter of
  // the unsent saves for the synced one (readLocal). Every other write
  // carries the four fields as null plus a marker saying so, because the
  // trust flag can change under the same envelope: a sign-in that ticks
  // "trust this device" after an untrusted session must not read that
  // session's nulls as the account having no wrap. The marker outlives the
  // flag; a pass that reads the row clears it.
  if (trusted && !wrapWithheld) {
    try {
      localStorage.setItem(localKey(), JSON.stringify(toDisk({ ...stored, syncedRev })));
    } catch {
      /* storage full / disabled - we fall back to in-memory only */
    }
    return;
  }
  try {
    localStorage.setItem(
      localKey(),
      JSON.stringify(toDisk({
        ...stored,
        settings: { ...stored.settings, ...NULL_WRAP },
        ...(stored.syncedKeys ? { syncedKeys: withoutPinMarker(stored.syncedKeys) } : {}),
        syncedRev,
        wrapWithheld: true,
      })),
    );
  } catch {
    /* storage full / disabled - we fall back to in-memory only */
  }
  // The side key belongs to an untrusted tab that knows the wrap. An absent
  // side key is the record that the fields are unknown here, and writing
  // four nulls over it would turn "not read yet" into "removed".
  if (trusted || wrapWithheld) return;
  try {
    tabSecrets.setItem(wrapSideKey(), JSON.stringify(pickWrap(cache.settings)));
    const marker = cache.syncedKeys?.[PIN_GROUP_KEY];
    if (marker) tabSecrets.setItem(pinMarkerSideKey(), marker);
    else tabSecrets.removeItem(pinMarkerSideKey());
  } catch {
    // A dropped side key reads as unknown on the next read, which is the
    // safe side: the device then sends nothing for these fields until a
    // pass has read them from the server.
  }
}

/**
 * How an envelope goes to the disk: whole, or split, with the sealed settings
 * sealed first beside it and the fence for older bundles on the envelope
 * (SplitMeta). Whole when the seal is off, and when no key is registered for
 * a cache read in the clear: a sealed part already there stays as it is, and
 * the next read with a key merges it back. A locked cache never seals: its
 * sealed settings are placeholders, so the sealed part on the disk stands.
 */
function diskShape(cache: LocalCache, holdsWrap = true): <T extends { settings: UserSettings; updatedAt: string; everPulled: boolean }>(env: T) => T {
  if (!settingsSealOn() || !(cache.sealedLocked || writeSealedSettings(cache.settings, cache.syncedKeys, cache.dirty, cache.wrapUnknown === true))) return (env) => env;
  // A write from a locked read keeps the sealed part as it is, so it keeps
  // what the readable part held beside it too: a version 2 envelope's
  // readable PIN wrap, and its version, which says where the wrap is. A
  // version 3 stamp beside a sealed part that never held the wrap would read
  // it as removed.
  // Only for a write that holds the wrap at all: a withheld write carries it
  // as null.
  const kept = cache.sealedLocked && holdsWrap ? readableWrapOnDisk() : null;
  return (env) => ({
    ...env,
    settings: kept ? { ...stripSealed(env.settings), ...kept.wrap } : stripSealed(env.settings),
    ...('syncedKeys' in env && env.syncedKeys ? { syncedKeys: readableBase(env.syncedKeys as Record<string, string>) } : {}),
    updatedAt: EPOCH,
    everPulled: false,
    split: { v: kept?.v ?? splitVersionHere(), updatedAt: env.updatedAt, everPulled: env.everPulled } satisfies SplitMeta,
  });
}

/** The PIN wrap fields the readable envelope on the disk holds, and its split
 *  version, for a write from a locked read (diskShape). */
function readableWrapOnDisk(): { wrap: Partial<UserSettings>; v: SplitMeta['v'] | null } {
  try {
    const parsed = JSON.parse(localStorage.getItem(localKey()) ?? 'null') as { settings?: Record<string, unknown>; split?: unknown } | null;
    const s = parsed?.settings ?? {};
    const wrap: Record<string, unknown> = {};
    for (const k of ['pinWrapSalt', 'pinWrapIV', 'pinWrapCiphertext', 'pinWrapIterations']) if (k in s) wrap[k] = s[k];
    return { wrap: wrap as Partial<UserSettings>, v: readSplitMeta(parsed?.split)?.v ?? null };
  } catch {
    return { wrap: {}, v: null };
  }
}

/**
 * Load the locally-cached settings. Returns defaults if nothing is
 * cached. Does NOT hit the network - use `syncUserSettings` for that.
 */
export function loadLocalSettings(): UserSettings {
  return readLocal().settings;
}

/**
 * Whether a settings write may land. A sign-out clears this cache, and a
 * write after it would put the account's settings back on a signed-out
 * device, PIN wrap included when the caller hands over a whole object it
 * read before. So the writers ask, not the paths that reach them: a caller
 * with the stamp of a sign-in that is not live yet is refused after a
 * sign-out since that stamp, and any other caller needs a live sign-in or a
 * tab that has seen no sign-out (liveSignIn.ts). The demo keeps its own
 * bucket and its own sign-out, so it is never refused.
 */
function settingsWriteAllowed(since?: SignInStamp): boolean {
  if (isDemoMode()) return true;
  return since ? !signedOutSince(since) : mayWriteUnstamped();
}

/**
 * Write a new settings blob locally and mark it dirty. The caller
 * should then schedule a sync (debounced in practice). Returns the
 * updated settings so the caller can use them as the next React
 * state value. A write after a sign-out (settingsWriteAllowed) writes
 * nothing and returns `next` as it came.
 */
export function saveLocalSettings(next: UserSettings, since?: SignInStamp): UserSettings {
  if (!settingsWriteAllowed(since)) return next;
  // These fields are write-once-forward and must survive a stale save:
  // callers hand us whole settings objects out of React state, and that
  // state can predate a write another code path made in the meantime
  // (createNote bumps the counter outside React entirely). Roll-back
  // here would re-arm a spent milestone, so each merges rather than
  // overwrites - exactly the rules syncUserSettings applies remotely.
  const current = readLocal();
  const stored = current.settings;
  // Built from a read while the sealed part was locked: its sealed settings
  // are placeholders, never the person's, so the ones this device holds stand.
  if (fromLockedRead(next)) next = { ...next, ...pickSealed(stored) };
  if (stored.notesCreated > next.notesCreated) {
    next = { ...next, notesCreated: stored.notesCreated };
  }
  if (stored.milestonesSeen.some((k) => !next.milestonesSeen.includes(k))) {
    next = {
      ...next,
      milestonesSeen: [...new Set([...stored.milestonesSeen, ...next.milestonesSeen])],
    };
  }
  const firstSeen = olderStamp(stored.firstSeenAt, next.firstSeenAt);
  if (firstSeen !== next.firstSeenAt) {
    next = { ...next, firstSeenAt: firstSeen };
  }
  if (stored.ratingDone && !next.ratingDone) {
    next = { ...next, ratingDone: true };
  }
  if (stored.importPromptDismissed && !next.importPromptDismissed) {
    next = { ...next, importPromptDismissed: true };
  }
  if (stored.clipperHintDismissed && !next.clipperHintDismissed) {
    next = { ...next, clipperHintDismissed: true };
  }
  // The freshness counter is derived here rather than trusted from the caller,
  // which hands us whole settings objects out of React state that can predate
  // another write. It only ever moves up.
  next = { ...next, settingsRev: Math.max(stored.settingsRev, next.settingsRev) + 1 };
  const cache: LocalCache = {
    settings: next,
    updatedAt: new Date().toISOString(),
    dirty: true,
    everPulled: current.everPulled,
    // A save that carries a wrap can only have come from a tab that knows
    // it. One that leaves the fields alone leaves them as unknown as they
    // were, and clearPin's nulls over a known wrap are known absent, which
    // is what lets the removal travel.
    wrapWithheld: current.wrapWithheld && !hasPinWrap(next),
    syncedRev: current.syncedRev,
    // A save changes values, never the base they are measured against.
    ...(current.syncedKeys ? { syncedKeys: current.syncedKeys } : {}),
    ...(current.sealedLocked ? { sealedLocked: true } : {}),
    ...epochField(current.keyEpoch),
    ...(nextSplitCacheMeta(current, stored, next)),
  };
  writeLocal(cache);
  // Asked again once written: another tab's sign-out can fall between the
  // check and the write, and its own clear at the end takes this one too.
  if (!settingsWriteAllowed(since)) clearLocalSettings();
  return next;
}

/**
 * Apply a change to the settings the cache holds right now, then save.
 *
 * Every settings write from the UI comes through here rather than through a
 * whole object taken out of React state. That copy can predate the first
 * pull: on a fresh device the state starts as defaults, the pull lands in
 * the cache first, and a change built from the defaults would put an empty
 * folder tree back over the account's real one, which the pulled cache then
 * pushes as its own. The cache is the freshest local truth, so the updater
 * runs against it and the caller's copy is never trusted for the fields it
 * did not change. The stale-pass guard in useSyncOrchestrator stays with the
 * caller.
 *
 * An updater that returns its input unchanged saves nothing: no dirty flag,
 * no counter step, no push.
 */
export function updateLocalSettings(
  updater: (prev: UserSettings) => UserSettings,
  since?: SignInStamp,
): UserSettings {
  const prev = readLocal().settings;
  const next = updater(prev);
  return next === prev ? prev : saveLocalSettings(next, since);
}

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
  ...CREDENTIAL_FIELDS, 'appLockTimeoutMinutes', 'pinTimeoutMinutes', 'settingsRev', 'notesCreated', 'extensionKeys', 'editorMode', 'hiddenViews', 'hiddenInAll',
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

/** Whether this device holds a settings change the server has not seen. */
export function hasUnpushedSettings(): boolean {
  return readLocal().dirty;
}

/**
 * Whether this device's settings cache has ever seen the server row
 * (see the everPulled field doc on LocalCache). useSyncOrchestrator
 * gates the one-time firstSeenAt stamp on it, so the stamp can never
 * be the write that arms a defaults-over-server push.
 */
export function hasSettingsPulled(): boolean {
  return readLocal().everPulled;
}

/** Clear any locally cached settings. Called on sign-out, and on a
 *  fresh demo session (where it clears only the demo bucket).
 *
 *  `keepUnsent`: a forced sign-out keeps a cache that holds a change the
 *  server has not seen (folders, trackers, lists exist nowhere else). It
 *  stays without the PIN fields: on a signed-out device the wrap is a copy
 *  of the phrase under a short secret, and the salt and hash beside it give
 *  that secret up to an offline search. They go in the shape an untrusted
 *  device writes (`wrapWithheld`), which every reader takes as unknown, never
 *  as removed, so the next pass takes them from the server row again. */
/** Module-memory nonce of the last clean server settings read/write for this account. */
let lastSyncedSettings: { pubkey: string; nonce: string | null } | null = null;
/** One-shot hint passed from sync_tick into the next syncUserSettings() call. */
let pendingSettingsTick: { pubkey: string; nonce: string | null; keyEpoch: number | null } | null = null;

function clearSyncedSettingsCache(): void {
  lastSyncedSettings = null;
  pendingSettingsTick = null;
}
onLocalDataKeyCleared(clearSyncedSettingsCache);
onLocalDataKeyReplaced(clearSyncedSettingsCache);

/** Provide the latest validated sync_tick settings watermark for the immediately following syncUserSettings() call. */
export function setPendingSettingsTick(
  tick: { pubkey: string; nonce: string | null; keyEpoch: number | null } | null,
): void {
  pendingSettingsTick = tick;
}

export function clearLocalSettings(keepUnsent = false): void {
  clearSyncedSettingsCache();
  const kept = keepUnsent ? readLocal() : null;
  if (kept?.dirty) {
    // When only PIN was dirty and PIN is stripped on forced sign-out, drop the
    // local cache instead of leaving a hollow dirty envelope that blocks S5.
    const pinOnlyDirty =
      (kept.dirtyRow !== undefined || kept.dirtyObj !== undefined) &&
      !kept.dirtyObj;
    if (!pinOnlyDirty) {
      // The synced counter readLocal gives: the recorded one, or none on a
      // dirty envelope that recorded none, so the next pass takes the fields
      // from the row it reads and an honest row never reads as a rollback.
      writeLocal({ ...kept, wrapWithheld: true, ...(clearPinDirtyMeta(kept)) });
      clearTabPinWrapCopy();
      return;
    }
  }
  try {
    localStorage.removeItem(localKey());
  } catch {
    /* ignore */
  }
  removeSealedSettings();
  clearTabPinWrapCopy();
}

/** The keys of the PIN wrap copy an untrusted tab keeps beside the cache, for
 *  the start purge of what an older version kept in sessionStorage. */
export function tabPinWrapKeys(): string[] {
  return [wrapSideKey(), pinMarkerSideKey()];
}

/** The PIN wrap an untrusted tab keeps beside the cache, in its own memory
 *  (tabSecrets), where a sign-out in another tab cannot reach it. */
export function clearTabPinWrapCopy(): void {
  try {
    tabSecrets.removeItem(wrapSideKey());
    tabSecrets.removeItem(pinMarkerSideKey());
  } catch {
    /* ignore */
  }
}

/**
 * True while this tab does not know the account's PIN wrap: the cache
 * withholds it on an untrusted device and no pass has read it yet. The
 * settings then carry four nulls that mean "not read", never "removed", and
 * syncPinWrap must not act on them. Pinned by tests/pinRecovery.test.ts and
 * tests/settingsSync.test.ts.
 */
export function isPinWrapWithheld(): boolean {
  const cache = readLocal();
  // The wrap is a sealed setting: a locked sealed part holds placeholders
  // for it, which say nothing about the account's wrap.
  // Spec: docs/internal/plans/pin-wrap-hardening.md (section 5.4, C2-2)
  return cache.wrapWithheld || cache.wrapUnknown === true || cache.sealedLocked === true;
}

/** The key epoch of the server row the settings cache was last read from;
 *  1 for an account that never changed its phrase. */
export function settingsKeyEpoch(): number {
  return readLocal().keyEpoch ?? 1;
}

/**
 * Save a change of the account's secret through a security surface's own
 * settings save, and answer whether every credential field it changes landed.
 * That save swallows a refused write (writeLocal), and an untrusted device
 * keeps the wrap in a side key that can be refused on its own, so a surface
 * asks before it caches the hash, strips the phrase or says the change worked.
 * A save that did not land whole puts the cache back byte for byte, its dirty
 * flag and stamp included, so the hash and the wrap stay on the secret they
 * had and the undone change reaches no push, and the surface's copy follows.
 * `replacing` is the hash the surface proved the current secret
 * against: a cache that holds another one, a secret changed since by another
 * device or tab, saves nothing. Pinned by tests/pinTabWrites.test.ts.
 */
export function saveCredential(
  next: UserSettings,
  base: UserSettings,
  onSettingsChange: (next: UserSettings, base: UserSettings) => void,
  replacing?: Pick<UserSettings, 'pinSalt' | 'pinHash'>,
): boolean {
  const before = readLocal().settings;
  if (replacing && (before.pinSalt !== replacing.pinSalt || before.pinHash !== replacing.pinHash)) return false;
  const changed = CREDENTIAL_FIELDS.filter((k) => next[k] !== base[k]);
  const priorEnvelope = readRaw(localStorage, localKey());
  const priorSealed = readRaw(localStorage, SEALED_SETTINGS_KEY);
  const priorSide = readRaw(tabSecrets, wrapSideKey());
  const priorMarker = readRaw(tabSecrets, pinMarkerSideKey());
  onSettingsChange(next, base);
  const saved = readLocal().settings;
  if (changed.every((k) => saved[k] === next[k])) return true;
  // The surface's copy takes the cache's own values from before, not its
  // own, which can be older than a change another device made meanwhile.
  // That save marks the cache dirty with a fresh stamp, and a dirty cache
  // skips the pull and pushes, so the cache itself goes back to the exact
  // envelope and side key it had. A sign-out since leaves both to its wipe.
  onSettingsChange(before, next);
  if (settingsWriteAllowed()) {
    putRaw(localStorage, localKey(), priorEnvelope);
    putRaw(localStorage, SEALED_SETTINGS_KEY, priorSealed);
    putRaw(tabSecrets, wrapSideKey(), priorSide);
    putRaw(tabSecrets, pinMarkerSideKey(), priorMarker);
  }
  return false;
}

function readRaw(store: Storage, key: string): string | null {
  try {
    return store.getItem(key);
  } catch {
    return null;
  }
}

function putRaw(store: Storage, key: string, value: string | null): void {
  try {
    if (value === null) store.removeItem(key);
    else store.setItem(key, value);
  } catch {
    /* the value it puts back is one this store already held */
  }
}

// ------------------------------------------------------------------
// Remote sync
// ------------------------------------------------------------------

type RemoteRow = {
  user_pubkey: string;
  ciphertext: string;
  nonce: string;
  updated_at: string;
  /** The key epoch of the ciphertext; absent before the column existed (1).
   *  Spec: packages/supabase/migrations/history/0118_key_epoch.sql */
  key_epoch?: number;
};

/** The settings rows of this tab's passes have named only key epochs this
 *  device holds; set once a row of another one was logged. */
let epochUnknownLogged = false;

/**
 * Whether a settings row is under a key epoch this device holds no key for.
 * A row of a higher epoch is the sign that the account changed its phrase
 * (section 7), not a damaged row: no pass may log it as a decrypt failure,
 * refuse it as a rollback, or push this device's blob over it. The pass
 * that reads one stops before any write.
 * Spec: docs/internal/plans/phrase-change.md (6.2, the settings row)
 */
function rowEpochUnknown(row: { key_epoch?: number }): boolean {
  const epoch = epochOf(row.key_epoch);
  if (holdsEpoch(epoch)) return false;
  noteAccountEpoch(epoch);
  // Above this device's own keys: the account changed its phrase after this
  // device took them. auth.tsx asks for the new one (phraseReplaced.ts).
  if (epoch > currentKeyEpoch()) reportPhraseReplaced('settings');
  if (!epochUnknownLogged) {
    epochUnknownLogged = true;
    logAuthEvent('settings:epoch-unknown', { epoch: Number.isFinite(epoch) ? epoch : null });
  }
  return true;
}

/**
 * A conditional update of the settings row, also conditional on the key epoch
 * of the row it was built from: a phrase change that lands between the read
 * and this write replaces the row under a new epoch, and the update must miss
 * it. Only once the column exists (the row read carried it), so an app that
 * ships before migration 0118 sends the update it always sent.
 * Spec: docs/internal/plans/phrase-change.md (6.2, the settings row)
 */
function onSameEpoch<Q extends { eq(column: string, value: number): Q }>(update: Q, built: { key_epoch?: number } | null | undefined): Q {
  return typeof built?.key_epoch === 'number' ? update.eq('key_epoch', built.key_epoch) : update;
}

/**
 * A conditional update of the settings row, also conditional on the row it
 * was built from: its nonce, which every write of the blob replaces, as the
 * notes push guards on the generation it read (sync.ts). With no row read
 * there is nothing to match, and the update misses as it always did.
 */
function onRowRead<Q extends { eq(column: string, value: string): Q }>(update: Q, read: { nonce?: string } | null | undefined): Q {
  return typeof read?.nonce === 'string' ? update.eq('nonce', read.nonce) : update;
}

/**
 * Open a settings row with the key of its epoch (the current one, or an
 * earlier one from the key ring). The epoch is the key's that opened it, never
 * the row's label alone: a row whose `key_epoch` names another epoch than the
 * key that opens it does not open. A row of a replaced phrase written back
 * with the current label would otherwise pass as current, and its PIN wrap
 * would give the lock screen the replaced phrase (beta #205 item 3).
 * `ring`: a key of an earlier epoch opened it.
 */
const SETTINGS_OBJECT_MARK = '#settingsObject';
export type SettingsObjectRef = { nonce: string; epoch: number };

const PIN_FIELD_SET: ReadonlySet<string> = new Set(PIN_GROUP);
const DEVICE_FIELD_SET: ReadonlySet<string> = new Set(DEVICE_SETTINGS);

/** Whether `key` is one of the seven PIN_GROUP fields kept on the server row. */
export function isPinGroupField(key: string): boolean {
  return PIN_FIELD_SET.has(key);
}

/** True when a raw settings row carries the `#settingsObject` key at all (valid or malformed). */
export function hasSettingsObjectMark(raw: unknown): boolean {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw) && Object.prototype.hasOwnProperty.call(raw, SETTINGS_OBJECT_MARK);
}

/** Parse and validate `#settingsObject: { nonce, epoch }` from an opened server row; null when absent or invalid. */
export function parseSettingsObjectRef(raw: unknown): SettingsObjectRef | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const ref = (raw as Record<string, unknown>)[SETTINGS_OBJECT_MARK];
  if (!ref || typeof ref !== 'object' || Array.isArray(ref)) return null;
  const r = ref as Record<string, unknown>;
  if (typeof r.nonce !== 'string' || r.nonce.length === 0) return null;
  let decoded: Uint8Array;
  try {
    decoded = base64ToBytes(r.nonce);
  } catch {
    return null;
  }
  if (decoded.length !== 24) return null;
  if (typeof r.epoch !== 'number' || !Number.isSafeInteger(r.epoch) || r.epoch < 1) return null;
  return { nonce: r.nonce, epoch: r.epoch };
}

/** Open an `s/<hex>` settings object under `ref.epoch`, verifying epoch, object shape, no `bind`, and no nested pointer. */
export function openSettingsObjectAt(
  bytes: Uint8Array,
  ref: SettingsObjectRef,
  key: Uint8Array,
): { value: Record<string, unknown>; ring: boolean } {
  const nonce = base64ToBytes(ref.nonce);
  if (nonce.length !== 24) throw new Error('settings object: invalid nonce');
  const opened = openWithRingAt('sync', key, (k) => decryptJson(bytes, nonce, k), ref.epoch);
  if (opened.epoch !== ref.epoch) throw new Error('settings object: epoch mismatch');
  const v = opened.value;
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('settings object: not an object');
  if (Object.prototype.hasOwnProperty.call(v, 'bind')) throw new Error('settings object: a note payload');
  if (Object.prototype.hasOwnProperty.call(v, SETTINGS_OBJECT_MARK)) throw new Error('settings object: nested pointer');
  return { value: v as Record<string, unknown>, ring: opened.epoch !== currentKeyEpoch() };
}

/** Build the stripped server-row plaintext for storage mode: PIN_GROUP + empty extensionKeys + row counter + pointer. */
export function buildSplitRowPlain(
  pinSource: Partial<UserSettings> | Record<string, unknown>,
  ref: SettingsObjectRef,
  rowRev: number,
): Record<string, unknown> {
  const src = pinSource as Record<string, unknown>;
  const row: Record<string, unknown> = {};
  for (const k of PIN_GROUP) row[k] = src[k] ?? null;
  row.extensionKeys = {};
  row.settingsRev = rowRev;
  row[SETTINGS_OBJECT_MARK] = { nonce: ref.nonce, epoch: ref.epoch };
  return row;
}

/** Build and seal both the `s/<hex>` settings object and the stripped server row for storage mode. */
export function buildSplitBlobs(
  full: UserSettings,
  opts: {
    omitted: readonly string[];
    marked: readonly MergedList[];
    prevRaw: unknown;
    now: number;
    rowRev: number;
    objRev: number;
    passEpoch: number;
    key: Uint8Array;
  },
): {
  objPlain: Record<string, unknown>;
  objCiphertext: Uint8Array;
  objNonce: string;
  rowPlain: Record<string, unknown>;
  rowCiphertext: Uint8Array;
  rowNonce: string;
} {
  const objPlain = blobOf({ ...full, settingsRev: opts.objRev }, opts.omitted, opts.marked, opts.prevRaw, opts.now);
  for (const k of PIN_GROUP) delete objPlain[k];
  delete objPlain[SETTINGS_OBJECT_MARK];
  objPlain.settingsRev = opts.objRev;
  const objEnc = encryptJson(objPlain, opts.key);
  const objNonce = bytesToBase64(objEnc.nonce);
  const rowPlain = buildSplitRowPlain(full, { nonce: objNonce, epoch: opts.passEpoch }, opts.rowRev);
  const rowEnc = encryptJson(rowPlain, opts.key);
  return {
    objPlain,
    objCiphertext: objEnc.ciphertext,
    objNonce,
    rowPlain,
    rowCiphertext: rowEnc.ciphertext,
    rowNonce: bytesToBase64(rowEnc.nonce),
  };
}

export function revOfRaw(raw: unknown): number {
  if (!raw || typeof raw !== 'object') return 0;
  const r = (raw as { settingsRev?: unknown }).settingsRev;
  return typeof r === 'number' && Number.isFinite(r) && r >= 0 ? Math.floor(r) : 0;
}

export function combineSplitRaw(rowRaw: Record<string, unknown>, objRaw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...objRaw };
  delete out[SETTINGS_OBJECT_MARK];
  for (const k of PIN_GROUP) {
    out[k] = Object.prototype.hasOwnProperty.call(rowRaw, k) ? rowRaw[k] : null;
  }
  out.settingsRev = Math.max(revOfRaw(rowRaw), revOfRaw(objRaw));
  return out;
}

/**
 * Restore from my storage (own-storage.md, S6): the settings a storage's `s/`
 * object holds, as the settings of the vault a restore builds on this
 * device. The PIN group is not in that object (S3) and is never taken from
 * one: each of its fields comes out empty, whatever the object carries.
 */
export function settingsFromRestoredObject(objRaw: Record<string, unknown>): UserSettings {
  return hydrate(combineSplitRaw({}, objRaw));
}

function nonNegInt(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined;
}

function readSplitCacheMeta(parsed: Partial<LocalCache>, absorbed: boolean): Partial<LocalCache> {
  const rowRev = nonNegInt(parsed.rowRev);
  const syncedRowRev = nonNegInt(parsed.syncedRowRev);
  const objRev = nonNegInt(parsed.objRev);
  const syncedObjRev = nonNegInt(parsed.syncedObjRev);
  const dirtyRow = typeof parsed.dirtyRow === 'boolean' ? parsed.dirtyRow : undefined;
  const dirtyObj = absorbed ? true : typeof parsed.dirtyObj === 'boolean' ? parsed.dirtyObj : undefined;
  const settingsObjNonce = typeof parsed.settingsObjNonce === 'string' && parsed.settingsObjNonce.length > 0 ? parsed.settingsObjNonce : undefined;
  return {
    ...(rowRev !== undefined ? { rowRev } : {}),
    ...(syncedRowRev !== undefined ? { syncedRowRev } : {}),
    ...(objRev !== undefined ? { objRev: absorbed ? objRev + 1 : objRev } : {}),
    ...(syncedObjRev !== undefined ? { syncedObjRev } : {}),
    ...(dirtyRow !== undefined ? { dirtyRow } : {}),
    ...(dirtyObj !== undefined ? { dirtyObj } : {}),
    ...(settingsObjNonce !== undefined ? { settingsObjNonce } : {}),
  };
}

function contentFieldsChanged(a: UserSettings, b: UserSettings): boolean {
  const recA = a as unknown as Record<string, unknown>;
  const recB = b as unknown as Record<string, unknown>;
  for (const k of new Set([...Object.keys(recA), ...Object.keys(recB)])) {
    if (k === 'settingsRev' || PIN_FIELD_SET.has(k) || DEVICE_FIELD_SET.has(k)) continue;
    if (canonicalJson(recA[k]) !== canonicalJson(recB[k])) return true;
  }
  return false;
}

function nextSplitCacheMeta(current: LocalCache, stored: UserSettings, next: UserSettings): Partial<LocalCache> {
  const pinChanged = PIN_GROUP.some((k) => next[k] !== stored[k]);
  const contentChanged = contentFieldsChanged(stored, next);
  const legacyBoth = current.dirty && current.dirtyRow === undefined && current.dirtyObj === undefined;
  const dirtyRow = pinChanged || current.dirtyRow === true || legacyBoth;
  const dirtyObj = contentChanged || current.dirtyObj === true || legacyBoth;
  const rowRev = pinChanged
    ? Math.max(current.rowRev ?? current.syncedRowRev ?? stored.settingsRev, current.syncedRowRev ?? 0) + 1
    : current.rowRev;
  const objRev = contentChanged
    ? Math.max(current.objRev ?? current.syncedObjRev ?? stored.settingsRev, current.syncedObjRev ?? 0) + 1
    : current.objRev;
  return {
    ...(rowRev !== undefined ? { rowRev } : {}),
    ...(current.syncedRowRev !== undefined ? { syncedRowRev: current.syncedRowRev } : {}),
    ...(objRev !== undefined ? { objRev } : {}),
    ...(current.syncedObjRev !== undefined ? { syncedObjRev: current.syncedObjRev } : {}),
    dirtyRow,
    dirtyObj,
    ...(current.settingsObjNonce !== undefined ? { settingsObjNonce: current.settingsObjNonce } : {}),
  };
}

function clearPinDirtyMeta(kept: LocalCache): Partial<LocalCache> {
  const dirtyObj = kept.dirtyObj ?? (kept.dirtyRow === undefined ? true : false);
  return { dirtyRow: false, dirtyObj };
}

function syncedRowRevOf(c: LocalCache): number {
  return c.syncedRowRev ?? c.syncedRev;
}

function syncedObjRevOf(c: LocalCache): number {
  return c.syncedObjRev ?? c.syncedRev;
}

function localRowRevOf(c: LocalCache): number {
  return c.rowRev ?? c.syncedRowRev ?? c.settings.settingsRev;
}

function localObjRevOf(c: LocalCache): number {
  return c.objRev ?? c.syncedObjRev ?? c.settings.settingsRev;
}

function isDirtyRow(c: LocalCache): boolean {
  return c.dirty && (c.dirtyRow === true || (c.dirtyRow === undefined && c.dirtyObj === undefined));
}

function isDirtyObj(c: LocalCache): boolean {
  return c.dirty && (c.dirtyObj === true || (c.dirtyRow === undefined && c.dirtyObj === undefined));
}

function ptrEpochUnknown(epoch: number): boolean {
  if (holdsEpoch(epoch)) return false;
  noteAccountEpoch(epoch);
  if (epoch > currentKeyEpoch()) reportPhraseReplaced('settings');
  if (!epochUnknownLogged) {
    epochUnknownLogged = true;
    logAuthEvent('settings:epoch-unknown', { epoch: Number.isFinite(epoch) ? epoch : null });
  }
  return true;
}

export function openSettingsRowAt(row: { ciphertext: string; nonce: string; key_epoch?: number }, key: Uint8Array): { value: unknown; ring: boolean } {
  const ct = base64ToBytes(row.ciphertext);
  const nonce = base64ToBytes(row.nonce);
  const declared = epochOf(row.key_epoch);
  const opened = openWithRingAt('sync', key, (k) => decryptJson(ct, nonce, k), declared);
  if (opened.epoch !== declared) throw new Error('settings row: its key_epoch is not the epoch of its key');
  // A note payload copied over the settings row carries a row binding, which
  // no settings blob has: it does not open as settings (RFS #226).
  // Spec: docs/internal/plans/payload-row-binding.md (decision D4)
  const v = opened.value;
  if (v !== null && typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, 'bind')) throw new Error('settings row: a note payload');
  return { value: opened.value, ring: opened.epoch !== currentKeyEpoch() };
}

function openSettingsRow(row: { ciphertext: string; nonce: string; key_epoch?: number }, key: Uint8Array): unknown {
  return openSettingsRowAt(row, key).value;
}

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
  const notesAt = await (await import('./ownStorageUse')).notesStore(pubkey, { supabase, key: () => encryptionKey });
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
        const step3 = await import('./ownStorageNotes');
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

/**
 * Union-merge two template arrays by ID with tombstone semantics.
 *
 * Rules:
 * - Every ID present on either side appears in the result.
 * - If both sides have the same ID: tombstoned copy wins (deletion is
 *   permanent). If neither is tombstoned, local copy wins (intentional edit).
 * - Result is never smaller than either input - safe for pull AND push.
 *
 * Medications and custom trackers share this because they share a shape:
 * a template in settings that per-day values in the journal notes point
 * at by id. Dropping one does not merely hide a pill, it orphans every
 * value ever logged against it. Medications got this protection after the
 * first round of loss reports; custom trackers were still taking the
 * wholesale path until they were routed through here too.
 */
type Template = { id: string; deletedAt?: string; updatedAt?: string };

/**
 * Which side wins when both hold an ACTIVE copy of the same id and
 * neither carries an edit stamp.
 *
 * This is not a preference, it is a fact about the caller. On the PULL
 * the local cache is clean by definition (`remoteWins` requires it), so
 * it cannot be hiding an unpushed edit and the server is simply newer.
 * On a PUSH the local cache is dirty, so it may hold the only copy of an
 * edit that has never left this device. Getting this backwards on the
 * pull is what stopped a dosage corrected on one device from ever
 * reaching the others.
 */
type Winner = 'local' | 'remote';

function mergeTemplates<T extends Template>(
  local: T[],
  remote: T[],
  unstampedWinner: Winner = 'local'
): T[] {
  const map = new Map<string, T>();
  for (const m of remote) map.set(m.id, m);
  for (const m of local) {
    const existing = map.get(m.id);
    if (!existing) {
      map.set(m.id, m);
    } else if (m.deletedAt && !existing.deletedAt) {
      // Local has tombstone, remote doesn't - tombstone wins.
      map.set(m.id, m);
    } else if (!m.deletedAt && existing.deletedAt) {
      // Remote has tombstone - keep it (already in map).
    } else if (m.updatedAt || existing.updatedAt) {
      // At least one side carries an edit stamp: the newer edit wins, and
      // a stamped copy beats an unstamped one (it was written by a client
      // that records edits, so it is the later write).
      const localNewer = (m.updatedAt ?? '') > (existing.updatedAt ?? '');
      if (localNewer) map.set(m.id, m);
    } else if (unstampedWinner === 'local') {
      map.set(m.id, m);
    }
  }
  return [...map.values()];
}

/**
 * Medication templates merge like every template, with one more rule: the
 * dose history is a list of events, not a value, so the other side's events
 * survive the stamp. The winning template's list stays as it is, and an event
 * the other side holds more times than the winner (counted by dose and day,
 * since a corrected typo repeats a dose on one day) is added in date order,
 * before the winner's events of the same day, so the last event still
 * matches the current dose.
 */
function mergeMedications(
  local: MedicationTemplate[],
  remote: MedicationTemplate[],
  unstampedWinner: Winner = 'local'
): MedicationTemplate[] {
  const merged = mergeTemplates(local, remote, unstampedWinner);
  const localById = new Map(local.map((m) => [m.id, m]));
  const remoteById = new Map(remote.map((m) => [m.id, m]));
  return merged.map((m) => {
    const other = m === localById.get(m.id) ? remoteById.get(m.id) : localById.get(m.id);
    if (m.deletedAt || !other || other.deletedAt) return m;
    return mergeMedicationEvents(mergeDosageHistory(m, other), other);
  });
}

/** The dose history union described above. */
function mergeDosageHistory(m: MedicationTemplate, other: MedicationTemplate): MedicationTemplate {
  const keyOf = (h: { dosage: string; changedAt: string }) => `${h.dosage}\u0000${h.changedAt}`;
  if (!Array.isArray(other.dosageHistory)) return m;
  const own = Array.isArray(m.dosageHistory) ? m.dosageHistory : [];
  const counts = new Map<string, number>();
  for (const h of own) counts.set(keyOf(h), (counts.get(keyOf(h)) ?? 0) + 1);
  const seen = new Map<string, number>();
  const extra = other.dosageHistory.filter((h) => {
    const n = (seen.get(keyOf(h)) ?? 0) + 1;
    seen.set(keyOf(h), n);
    return n > (counts.get(keyOf(h)) ?? 0);
  });
  if (extra.length === 0) return m;
  const ordered = [...extra.map((h) => ({ h, own: 0 })), ...own.map((h) => ({ h, own: 1 }))]
    .map((e, at) => ({ ...e, at }))
    .sort((a, b) => (a.h.changedAt < b.h.changedAt ? -1 : a.h.changedAt > b.h.changedAt ? 1 : a.own - b.own || a.at - b.at));
  return { ...m, dosageHistory: ordered.map((e) => e.h) };
}

/**
 * The schedule revisions and the refills are events too (section 6.7 of the
 * tracker spec): both union by id, and the schedule fields are then set from
 * the newest revision, so the winner of the stamp above decides the name and
 * the strength but never brings an old schedule back. A winner with no
 * revision at all was written by a client that predates schedules (every
 * newer client writes one); it also keeps the form and color the other side
 * holds, which that client could not know about.
 */
function mergeMedicationEvents(m: MedicationTemplate, other: MedicationTemplate): MedicationTemplate {
  let next = m;
  if (Array.isArray(other.refills) && other.refills.length) {
    const own = Array.isArray(m.refills) ? m.refills : [];
    const ids = new Set(own.map((r) => r?.id));
    const extra = other.refills.filter((r) => r && typeof r.id === 'string' && !ids.has(r.id));
    if (extra.length) next = { ...next, refills: [...own, ...extra].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)) };
  }
  const own = Array.isArray(m.scheduleHistory) ? m.scheduleHistory : [];
  const theirs = Array.isArray(other.scheduleHistory) ? other.scheduleHistory : [];
  if (own.length === 0 && theirs.length > 0) {
    next = { ...next, ...(other.form && !m.form ? { form: other.form } : {}), ...(other.color && !m.color ? { color: other.color } : {}) };
  }
  const ids = new Set(own.map((h) => h?.id));
  const extra = theirs.filter((h) => h && typeof h.id === 'string' && !ids.has(h.id));
  if (extra.length) next = { ...next, scheduleHistory: [...own, ...extra].sort((a, b) => (a.changedAt < b.changedAt ? -1 : a.changedAt > b.changedAt ? 1 : 0)) };
  const latest = latestRevision(next.scheduleHistory);
  return latest ? withRevision(next, latest) : next;
}

/** Merge the whole tracker-config object: templates union, the rest
 *  follows whichever side the caller passed as the base. */
function mergeTrackerSettings(
  base: TrackerSettings,
  local: TrackerSettings,
  remote: TrackerSettings,
  unstampedWinner: Winner = 'local'
): TrackerSettings {
  return {
    ...base,
    customTrackers: mergeTemplates<CustomTrackerTemplate>(
      local.customTrackers,
      remote.customTrackers,
      unstampedWinner
    ),
    archivedMedications: mergeMedications(
      local.archivedMedications,
      remote.archivedMedications,
      unstampedWinner
    ),
  };
}

/** The fields `mergeAtEverySyncPoint` owns. */
type EntryMerged = 'folders' | 'foldersDeleted' | 'itemStyles' | 'deviceLabels' | 'extensionKeys' | 'customThemes' | 'customIcons' | 'themeIcons' | 'graphViews' | 'calendarFeeds' | 'formatBar' | 'dashboard' | 'pinnedTabs' | 'factors' | 'customHabits';

/**
 * The folder tree, the folder and tag looks, the device labels, the custom
 * themes and the format bar, merged together at every sync point that merges any of
 * them. One call, so a field
 * can never be merged at three of the four points and replaced wholesale at
 * the fourth, which is the shape of write that cost two accounts their
 * folders. A new per-entry field goes in here and nowhere else.
 */
function mergeAtEverySyncPoint(
  local: Pick<UserSettings, EntryMerged>,
  remote: Pick<UserSettings, EntryMerged>,
  unstampedWinner: Winner,
): Pick<UserSettings, EntryMerged> {
  const tree = mergeFolderTrees(
    { folders: local.folders, deleted: local.foldersDeleted },
    { folders: remote.folders, deleted: remote.foldersDeleted },
    unstampedWinner,
  );
  return {
    folders: tree.folders,
    foldersDeleted: tree.deleted,
    itemStyles: mergeItemStyles(local.itemStyles, remote.itemStyles, deletedFolderIds(tree.deleted)),
    deviceLabels: mergeDeviceLabels(local.deviceLabels, remote.deviceLabels),
    extensionKeys: mergeExtensionKeys(local.extensionKeys, remote.extensionKeys),
    customThemes: mergeCustomThemes(local.customThemes, remote.customThemes),
    customIcons: mergeCustomIcons(local.customIcons, remote.customIcons),
    themeIcons: mergeCustomIcons(local.themeIcons, remote.themeIcons),
    graphViews: mergeGraphViews(local.graphViews, remote.graphViews),
    calendarFeeds: mergeCalendarFeeds(local.calendarFeeds, remote.calendarFeeds),
    formatBar: mergeFormatBarSettings(local.formatBar, remote.formatBar),
    dashboard: mergeDashboardSettings(local.dashboard, remote.dashboard),
    pinnedTabs: mergePinnedTabs(local.pinnedTabs, remote.pinnedTabs),
    factors: mergeTemplates<FactorDef>(local.factors, remote.factors, unstampedWinner),
    customHabits: mergeTemplates<CustomHabitDef>(local.customHabits, remote.customHabits, unstampedWinner),
  };
}

/**
 * Merge local and remote settings when a push conflict is detected.
 *
 * General strategy: server wins for scalar prefs (it's newer). For
 * medications: tombstone-aware union by ID so neither side can silently
 * wipe the other's templates, and deletions propagate correctly.
 */
function mergeSettings(
  local: UserSettings,
  remote: UserSettings,
  foldersUnstampedWinner: Winner = 'local',
): UserSettings {
  // Start from remote (newer) as the base for all scalar fields.
  const merged = { ...remote };

  // Folders are not a scalar and must not follow the base. Whichever side is
  // newer, the other one can hold a folder it has never seen, and taking the
  // base wholesale is what let one device's copy stand in for the account's.
  // The looks ride along for the same reason.
  Object.assign(merged, mergeAtEverySyncPoint(local, remote, foldersUnstampedWinner));

  // Medications: tombstone-aware union merge.
  merged.medications = mergeMedications(local.medications, remote.medications);

  // Tracker config: scalars follow remote (the base), templates union so
  // neither side can wipe the other's.
  merged.trackerSettings = mergeTrackerSettings(
    remote.trackerSettings,
    local.trackerSettings,
    remote.trackerSettings
  );

  // Favorite tags: union (order doesn't matter much, dedupe).
  const tagSet = new Set([...remote.favoriteTags, ...local.favoriteTags]);
  merged.favoriteTags = [...tagSet];

  // Protected sections: per section, and with no base here a protect on
  // either side wins (mergeProtectedViews).
  merged.protectedViews = mergeProtectedViews(local.protectedViews, remote.protectedViews);

  // Dismissed announcements: union. A dismiss on either device is spent.
  merged.dismissedAnnouncements = [
    ...new Set([...remote.dismissedAnnouncements, ...local.dismissedAnnouncements]),
  ];

  // "Not related" pairs: the highest version of each pair wins, so a hide
  // and a later restore both hold on every device (dismissedSuggestions.ts).
  merged.dismissedSuggestions = mergeDismissedSuggestions(remote.dismissedSuggestions, local.dismissedSuggestions);

  // Boolean flags that should never regress from true → false.
  if (local.welcomeNoteSeeded) merged.welcomeNoteSeeded = true;
  if (local.importHintDismissed) merged.importHintDismissed = true;

  // Monotonic counter: the larger side has seen more creates.
  merged.notesCreated = Math.max(local.notesCreated, remote.notesCreated);

  // Milestones: union. A celebration shown on either device is spent.
  merged.milestonesSeen = [...new Set([...remote.milestonesSeen, ...local.milestonesSeen])];

  // First seen: the OLDER stamp wins - the account is as old as its
  // earliest sighting, whichever device recorded it.
  merged.firstSeenAt = olderStamp(local.firstSeenAt, remote.firstSeenAt);

  if (local.ratingDone) merged.ratingDone = true;
  if (local.importPromptDismissed) merged.importPromptDismissed = true;
  if (local.clipperHintDismissed) merged.clipperHintDismissed = true;

  // Monotonic, like notesCreated: a merged blob must never push a number
  // lower than one either side has already seen, or its own push reads as a
  // rollback on the next device to pull it.
  merged.settingsRev = Math.max(local.settingsRev, remote.settingsRev);

  return merged;
}

/**
 * A pulled blob carrying a freshness counter lower than the one this device
 * already holds. Thrown rather than returned so it lands in the same place
 * the decrypt failure does, where the local copy is what stands.
 */
class SettingsRollbackError extends Error {
  constructor(readonly which: 'both' | 'row' | 'obj' = 'both') {
    super('settings rollback refused');
    this.name = 'SettingsRollbackError';
  }
}

/** Logged once per run of skipped passes, like the notes gate in sync.ts. */
let claimGateLogged = false;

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
  const tickHint = pendingSettingsTick;
  pendingSettingsTick = null;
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
  let step3: typeof import('./ownStorageNotes') | null = null;

  try {
  const notesAt = await (await import('./ownStorageUse')).notesStore(pubkey, { supabase, key: () => passKey });
  step3 = notesAt.where === 'storage' ? await import('./ownStorageNotes') : null;
  // Step 3, S10: the arming for the storage holds only while the notes are in it. A pass that finds them on our
  // server (a move back, a record removed, a setup that has not switched yet) takes it off, as turning the switch
  // off does, so an old arming never meets a storage set up later. A wipe that waits never gets here (the gate above).
  if (notesAt.where === 'server' && local.settings.dmsWipesStorage === true) {
    updateLocalSettings((s) => ({ ...s, dmsWipesStorage: false }));
    local = asRead(readLocal());
  }

  const queueObj =(nonceB64: string | null | undefined): void => {
    if (!step3 || !nonceB64) return;
    const name = step3.settingsName(pubkey, nonceB64);
    if (name) unnamed.push(name);
  };

  let resolvedServerMode: 'server' | 'other' | null = null;
  type HealedSplit =
    | { status: 'defer' }
    | { status: 'ok'; combinedRaw: Record<string, unknown>; nextRev: number; openedObj: boolean };

  /**
   * Step 3 (m4): when a 'server'-mode settings pass meets a split `#settingsObject`
   * row, re-read the record via `resetOwnStorage` + `notesStore`. Only when the
   * account is confirmed on our server (not `active`/`leaving`/`unreachable` and
   * not `moving`) build an unsplit blob from `s/<ptr.nonce>` (if `left` and
   * `bucketFor` opens) or from `cache.everPulled` local non-PIN settings + the
   * server row's `PIN_GROUP`.
   */
  const resolveServerSplitRow = async (
    rowRaw: Record<string, unknown>,
    ptr: SettingsObjectRef,
    remoteRowRev: number,
    cache: LocalCache,
  ): Promise<HealedSplit> => {
    const useMod = await import('./ownStorageUse');
    if (resolvedServerMode === null) {
      useMod.resetOwnStorage(pubkey);
      const real = await useMod.notesStore(pubkey, { supabase, key: () => passKey });
      resolvedServerMode = real.where === 'server' ? 'server' : 'other';
    }
    if (resolvedServerMode !== 'server') return { status: 'defer' };
    const [recMod, { isUnsyncedLocalVault }, { zeroKeyRing }] = await Promise.all([
      import('./ownStorageRecord'),
      import('./localOnly'),
      import('./keyRingStore'),
    ]);
    recMod.guardRecordCalls(() => isDemoMode() || isUnsyncedLocalVault());
    let loaded: Awaited<ReturnType<typeof recMod.loadRecord>> | 'error' = null;
    const ring = ringKeyCopies();
    try {
      loaded = await recMod.loadRecord(supabase, pubkey, (epoch) =>
        epoch === currentKeyEpoch() ? passKey : ring.get(epoch)?.sync ?? null,
      );
    } catch (err) {
      loaded = err instanceof recMod.RecordReadError && err.code === 'no-table' ? null : 'error';
    } finally {
      zeroKeyRing(ring);
    }
    if (loaded === 'unreadable' || loaded === 'error') return { status: 'defer' };
    if (loaded !== null) {
      if (loaded.record.state !== 'left' || loaded.record.notes !== 'storage') return { status: 'defer' };
      const choice = await useMod.bucketFor(pubkey, loaded.record);
      if (choice.use !== 'bucket' || !choice.objects) return { status: 'defer' };
      const s3Notes = await import('./ownStorageNotes');
      const target = s3Notes.settingsObject(ptr.nonce);
      if (!target) return { status: 'defer' };
      const bytes = await choice.objects.get(target).catch(() => null);
      if (!bytes) return { status: 'defer' };
      try {
        const openedObj = openSettingsObjectAt(bytes, ptr, passKey);
        const nextRev = Math.max(remoteRowRev, revOfRaw(openedObj.value)) + 1;
        const combined = combineSplitRaw(rowRaw, openedObj.value);
        combined.settingsRev = nextRev;
        return { status: 'ok', combinedRaw: combined, nextRev, openedObj: true };
      } catch {
        return { status: 'defer' };
      }
    }

    if (!cache.everPulled || cache.settingsObjNonce !== ptr.nonce) return { status: 'defer' };
    const nextRev = Math.max(remoteRowRev, localRowRevOf(cache), localObjRevOf(cache), cache.settings.settingsRev) + 1;
    const baseObj = blobOf(cache.settings, [], [], null, markClock);
    const combined = combineSplitRaw(rowRaw, baseObj);
    combined.settingsRev = nextRev;
    return { status: 'ok', combinedRaw: combined, nextRev, openedObj: false };
    return { status: 'defer' };
  };

  // Helper to read + open a server row and (when split) its s/<hex> object in storage mode.
  type OpenedRowResult =
    | { status: 'defer' }
    | { status: 'epoch-unknown' }
    | {
        status: 'ok';
        combinedRaw: unknown;
        objRaw: unknown;
        ptr: SettingsObjectRef | null;
        remoteRowRev: number;
        remoteObjRev: number;
        rowOpenedByRing: boolean;
        objOpenedByRing: boolean;
      };

  const openMaybeSplitRow = async (row: RemoteRow): Promise<OpenedRowResult> => {
    const { value: rowRaw, ring: rowOpenedByRing } = openSettingsRowAt(row, passKey);
    const ptr = parseSettingsObjectRef(rowRaw);
    if (hasSettingsObjectMark(rowRaw) && !ptr) {
      throw new Error('settings row: malformed settings object pointer');
    }
    const remoteRowRev = revOfRaw(rowRaw);
    if (ptr !== null) {
      if (ptrEpochUnknown(ptr.epoch)) return { status: 'epoch-unknown' };
      if (notesAt.where !== 'storage' || !step3) return { status: 'defer' };
      const objTarget = step3.settingsObject(ptr.nonce);
      if (!objTarget) throw new Error('settings row: invalid settings object nonce');
      let objBytes: Uint8Array | null;
      try {
        objBytes = await notesAt.objects.get(objTarget);
      } catch {
        recordSyncFault({ step: 'settings', code: 'storage' });
        return { status: 'defer' };
      }
      if (objBytes === null) {
        recordSyncFault({ step: 'settings', code: 'storage-missing' });
        return { status: 'defer' };
      }
      const { value: objRaw, ring: objOpenedByRing } = openSettingsObjectAt(objBytes, ptr, passKey);
      const remoteObjRev = revOfRaw(objRaw);
      return {
        status: 'ok',
        combinedRaw: combineSplitRaw(rowRaw as Record<string, unknown>, objRaw),
        objRaw,
        ptr,
        remoteRowRev,
        remoteObjRev,
        rowOpenedByRing,
        objOpenedByRing,
      };
    }
    return {
      status: 'ok',
      combinedRaw: rowRaw,
      objRaw: rowRaw,
      ptr: null,
      remoteRowRev,
      remoteObjRev: remoteRowRev,
      rowOpenedByRing,
      objOpenedByRing: rowOpenedByRing,
    };
  };

  // ── 1. PULL ────────────────────────────────────────────────────
  // When sync_tick already confirmed the server row's nonce and key_epoch are
  // identical to our last clean pass, and this device holds no unsent edits,
  // held PIN upgrades, withheld wrap, epoch adoption, or own-storage split
  // state, skip the full user_settings row download (zero TOAST egress).
  if (
    tickHint &&
    tickHint.pubkey === pubkey &&
    lastSyncedSettings &&
    lastSyncedSettings.pubkey === pubkey &&
    lastSyncedSettings.nonce === tickHint.nonce &&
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
                const healed = await resolveServerSplitRow(rawRowOnly as Record<string, unknown>, ptr, remoteRowRev, local);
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

            // A device that has pulled keeps its own lock settings.
            const remoteSettings = local.everPulled
              ? withDeviceSettings(hydrateOver(local.settings, remoteRaw), local.settings)
              : hydrateOver(local.settings, remoteRaw);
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
              await (await import('./ownStorageVersionList')).recordVersionListSettings({ nonce: effectivePtr.nonce, epoch: effectivePtr.epoch }).catch(() => {});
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
          winningPin = mergePinGroup(effective.settings, srvPinSettings, effective.syncedKeys, effective.wrapWithheld);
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
          ? await openMaybeSplitRow(preRow as RemoteRow)
          : await (async (): Promise<OpenedRowResult> => {
              const { value, ring } = openSettingsRowAt(preRow as RemoteRow, passKey);
              if (hasSettingsObjectMark(value)) {
                const ptr = parseSettingsObjectRef(value);
                if (!ptr) throw new Error('settings row: malformed settings object pointer');
                if (ptrEpochUnknown(ptr.epoch)) return { status: 'epoch-unknown' };
                const r = revOfRaw(value);
                const healed = await resolveServerSplitRow(value as Record<string, unknown>, ptr, r, effective);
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
                ...mergePinGroup(effective.settings, serverSettings, effective.syncedKeys, effective.wrapWithheld),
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

    if (effective.everPulled) outgoing = withDeviceSettings(outgoing, effective.settings);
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
      if (storagePush && step3!.refusedForSure(updateErr)) queueObj(newObjNonce);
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
        if (storagePush) queueObj(newObjNonce);
        if (report) report.readServer = false;
        return effective.settings;
      }
      if (existing && rowEpochUnknown(existing as RemoteRow)) {
        if (storagePush) queueObj(newObjNonce);
        if (report) report.readServer = false;
        return effective.settings;
      }
      if (!existing && adopting(effective)) {
        if (storagePush) queueObj(newObjNonce);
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
          if (storagePush && step3!.refusedForSure(insertErr)) queueObj(newObjNonce);
          console.error('[settings] insert failed:', insertErr);
        } else {
          finalServerNonce = payload.nonce;
          if (storagePush && newObjNonce) {
            await (await import('./ownStorageVersionList')).recordVersionListSettings({ nonce: newObjNonce, epoch: passEpoch }).catch(() => {});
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
        if (storagePush) queueObj(newObjNonce);
        console.warn('[settings] conflict detected - merging');
        try {
          const openedConflict = storagePush
            ? await openMaybeSplitRow(existing as RemoteRow)
            : await (async (): Promise<OpenedRowResult> => {
                const { value, ring } = openSettingsRowAt(existing as RemoteRow, passKey);
                if (hasSettingsObjectMark(value)) {
                  const ptr = parseSettingsObjectRef(value);
                  if (!ptr) throw new Error('settings row: malformed settings object pointer');
                  if (ptrEpochUnknown(ptr.epoch)) return { status: 'epoch-unknown' };
                  const r = revOfRaw(value);
                  const healed = await resolveServerSplitRow(value as Record<string, unknown>, ptr, r, effective);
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
                holderOverMark(effective.syncedKeys, effective.everPulled, conflictRaw, markClock),
                { skipPin: rowRolledBack, skipContent: objRolledBack },
              );
              if (!rowRolledBack && effective.wrapWithheld) merged = { ...merged, ...pickWrap(serverSettings) };
              else if (!rowRolledBack && effective.wrapUnknown) merged = { ...merged, ...pickWrapFields(serverSettings) };
            }
          } else {
            merged = effective.everPulled
              ? perKeyMerge(effective.settings, mergeSettings(outgoing, serverSettings, 'local'), serverSettings, effective.syncedKeys, effective.wrapWithheld, holderOverMark(effective.syncedKeys, effective.everPulled, conflictRaw, markClock))
              : mergeSettings(outgoing, serverSettings, 'remote');
            if (!effective.everPulled && hasRowHistory) {
              if (effective.wrapWithheld) {
                merged = { ...merged, ...pickWrap(serverSettings) };
              } else if (effective.wrapUnknown) {
                merged = { ...merged, ...pickWrapFields(serverSettings) };
              } else if (effective.syncedKeys?.[PIN_GROUP_KEY] !== undefined) {
                merged = {
                  ...merged,
                  ...mergePinGroup(effective.settings, serverSettings, effective.syncedKeys, effective.wrapWithheld),
                };
              }
            }
          }
          const mergedAt = new Date().toISOString();
          const mergedUnheld = unheldToOmit(effective.syncedKeys, effective.everPulled, openedConflict.objRaw, merged);
          const mergedUnbased = unbasedToMark(effective.syncedKeys, effective.everPulled, openedConflict.objRaw, mergedUnheld, markClock);
          let kept = effective.everPulled ? withDeviceSettings(merged, outgoing) : merged;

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
            if (storagePush && step3!.refusedForSure(mergeErr)) queueObj(mergedObjNonce);
            console.error('[settings] merge push failed:', mergeErr);
          } else if (!mergedRows || mergedRows.length === 0) {
            if (storagePush) queueObj(mergedObjNonce);
            console.warn('[settings] the row changed again during the merge - the next pass retries');
          } else {
            finalServerNonce = mergeRowNonce;
            if (storagePush) queueObj(openedConflict.ptr?.nonce);
            if (storagePush && mergedObjNonce) {
              await (await import('./ownStorageVersionList')).recordVersionListSettings({ nonce: mergedObjNonce, epoch: passEpoch }).catch(() => {});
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
      if (storagePush) queueObj(oldObjNonce);
      if (storagePush && newObjNonce) {
        await (await import('./ownStorageVersionList')).recordVersionListSettings({ nonce: newObjNonce, epoch: passEpoch }).catch(() => {});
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
      await (await import('./ownStorageVersionList')).publishVersionListIfDue({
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
    lastSyncedSettings = { pubkey, nonce: finalServerNonce };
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
