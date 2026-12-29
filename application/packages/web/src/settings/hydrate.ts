// Reading a settings blob into a full UserSettings, and the field sets the
// settings sync reads by name. Part of the settings sync; userSettings.ts is
// the public entry point.
import { readCustomHabits } from '../habitList';
import { hydrateScopedListPrefs, hydrateListPrefsStore } from '../listPrefs';
import { BLOOD_GLUCOSE_UNITS, CAFFEINE_UNITS, defaultTrackerSettings, readFactors, readHabits, WATER_UNITS, type BloodGlucoseUnit, type CaffeineUnit, WEIGHT_UNITS, type WaterUnit, type TrackerSettings, type WeightUnit } from '../trackerTypes';
import { isCheckedTaskStyle, isColorTheme, isLineSpacing, isNestedNumbers } from '../theme';
import { isJournalTitleFormat, JOURNAL_SUFFIX_MAX, type DateTitleType } from '../notesViewUtils';
import { isClock, isDateOrder, isMeasurementUnits, isWeekStart } from '../intlFormat';
import type { View } from '../views';
import { isFolderSortField, TOMBSTONE_RETENTION_MS, validateFolders, validateFolderTombstones } from '../folders';
import { isNoteColorStyle, validateItemStyles } from '../itemStyles';
import { validateDeviceLabels } from '../deviceLabels';
import { validateExtensionKeys } from '../extensionKeys';
import { validateCustomThemes } from '../customThemes';
import { validateCustomIcons } from '../customIcons';
import { validateGraphViews } from '../graphViews';
import { validateSmartViews } from '../smartViews';
import { validateDateCounters } from '../dateCounters/model';
import { validateCalendarFeeds } from '../calendarFeeds';
import { validateFormatBarSetting } from '../formatBar';
import { validateDashboardSetting } from '../dashboard/dashboardLayout';
import { validatePinnedTabs } from '../pinnedTabs';
import { validateDefaultTemplates } from '../templates/defaultTemplates';
import { validateSpaceSlots } from '../spaces';
import { PIN_GROUP, defaultCalendarSettings, defaultCheckInSettings, defaultSettings, type CalendarSettings, type CheckInSettings, type LeakResults, type UserSettings } from '../userSettingsShape';
import { isTime, type Alert } from '../schedule';
import { isValidVaultAlert } from '../vaultExpiry';
import { isValidIsoDay } from '../taskReminderSyntax';
import { readPwGen } from '../passwordGen';
import { readPageNumbers } from '../pageNumbers';
import { normalizeCheckboxEffects } from '../checkboxEffectsCatalog';
import { MAX_DISMISSED_SUGGESTIONS } from '../dismissedSuggestions';
import { jwtClaims } from '../jwtClaims';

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
export function hydrate(raw: unknown): UserSettings {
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
  if (typeof obj.taskDoneStamp === 'boolean') {
    base.taskDoneStamp = obj.taskDoneStamp;
  }
  if (obj.agentFolder === null || (typeof obj.agentFolder === 'string' && obj.agentFolder.length <= 64)) {
    base.agentFolder = obj.agentFolder;
  }
  if (typeof obj.typedSymbols === 'boolean') {
    base.typedSymbols = obj.typedSymbols;
  }
  if (typeof obj.showLinks === 'boolean') base.showLinks = obj.showLinks;
  if (typeof obj.linkSuggestions === 'boolean') {
    base.linkSuggestions = obj.linkSuggestions;
  }
  if (typeof obj.confirmTrash === 'boolean') {
    base.confirmTrash = obj.confirmTrash;
  }
  if (typeof obj.confirmArchive === 'boolean') {
    base.confirmArchive = obj.confirmArchive;
  }
  if (typeof obj.confirmLeakCheck === 'boolean') {
    base.confirmLeakCheck = obj.confirmLeakCheck;
  }
  if (typeof obj.leakChecks === 'boolean') {
    base.leakChecks = obj.leakChecks;
  }
  base.leakResults = parseLeakResults(obj.leakResults) ?? base.leakResults;
  // Own storage step 3, S10 (a developer build only): the dead man's switch armed for the storage.
  if (typeof obj.dmsWipesStorage === 'boolean') {
    base.dmsWipesStorage = obj.dmsWipesStorage;
  }
  if (typeof obj.spaces === 'boolean') {
    base.spaces = obj.spaces;
  }
  if (obj.spaceSlots !== undefined) {
    base.spaceSlots = validateSpaceSlots(obj.spaceSlots);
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
  // 0 (off) or a whole day count of at least 30: the Trash switch writes 0 or
  // 30, and a crafted settings file must not set a fraction of a day that
  // empties the Trash on every device.
  const trashDays = obj.autoDeleteTrashDays;
  if (typeof trashDays === 'number' && (trashDays === 0 || (Number.isInteger(trashDays) && trashDays >= 30))) {
    base.autoDeleteTrashDays = trashDays;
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
  // Unknown members are kept, as in viewOrder: an older client must not drop a newer type.
  if (Array.isArray(obj.dateTitleTypes)) {
    base.dateTitleTypes = obj.dateTitleTypes.filter((v) => typeof v === 'string') as DateTitleType[];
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
  if (obj.smartViews !== undefined) {
    base.smartViews = validateSmartViews(obj.smartViews);
  }
  if (obj.dateCounters !== undefined) {
    base.dateCounters = validateDateCounters(obj.dateCounters);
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
  if (obj.defaultTemplates !== undefined) {
    base.defaultTemplates = validateDefaultTemplates(obj.defaultTemplates);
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
  const writing = obj.writingDays;
  if (writing && typeof writing.since === 'string' && isValidIsoDay(writing.since) && Array.isArray(writing.dates)) {
    const dates = writing.dates.filter((d) => typeof d === 'string' && isValidIsoDay(d));
    base.writingDays = { since: writing.since, dates: [...new Set(dates)].sort() };
  }
  if (Array.isArray(obj.milestonesSeen)) {
    base.milestonesSeen = obj.milestonesSeen.filter((k): k is string => typeof k === 'string');
  }
  if (typeof obj.firstSeenAt === 'string' && !Number.isNaN(Date.parse(obj.firstSeenAt))) {
    base.firstSeenAt = obj.firstSeenAt;
  }
  if (typeof obj.launchFirstSeenAt === 'string' && !Number.isNaN(Date.parse(obj.launchFirstSeenAt))) {
    base.launchFirstSeenAt = obj.launchFirstSeenAt;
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
  if (typeof obj.personaCountry === 'string' && /^[A-Z]{2}$/.test(obj.personaCountry)) {
    base.personaCountry = obj.personaCountry;
  }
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
 */
export const NEWER_SCALARS = ['tintNotes', 'noteColorStyle', 'archivedInAll', 'includeSubfolders', 'sinkCheckedTasks', 'groupCheckedTasks', 'taskConfetti', 'taskCheckboxEffects', 'checkedTaskStyle', 'taskDoneStamp', 'agentFolder', 'typedSymbols', 'showLinks', 'linkSuggestions', 'confirmTrash', 'confirmArchive', 'confirmLeakCheck', 'leakChecks', 'leakResults', 'spaces', 'dateOrder', 'clock', 'weekStart', 'measurementUnits', 'viewOrder', 'journalTitlePattern', 'dateTitleTypes', 'calendar', 'checkIn', 'nestedNumbers', 'pageNumbers', 'scopedListPrefs', 'dismissedSuggestions', 'protectedViews', 'imageSpaceSaverLevel', 'imagePhotoLocation', 'personaCountry'] as const;

/**
 * Whether the blob lacks a newer scalar this device holds at a value of its
 * own. The keep-list keeps it here; the pull then has to push it back, or
 * the account row goes on without it and every other device, a new one
 * included, reads the default.
 */
export function keptNewerScalar(local: UserSettings, raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const defaults = defaultSettings();
  return (
    NEWER_SCALARS.some((key) => !(key in raw) && !atDefault(local, key, defaults)) ||
    (lacksTrackerKey(raw, 'weightUnit') && local.trackerSettings.weightUnit !== defaults.trackerSettings.weightUnit) ||
    (lacksTrackerKey(raw, 'waterUnit') && local.trackerSettings.waterUnit !== defaults.trackerSettings.waterUnit) ||
    (lacksTrackerKey(raw, 'caffeineUnit') && local.trackerSettings.caffeineUnit !== defaults.trackerSettings.caffeineUnit) ||
    (lacksTrackerKey(raw, 'bloodGlucoseUnit') && local.trackerSettings.bloodGlucoseUnit !== defaults.trackerSettings.bloodGlucoseUnit) ||
    (lacksTrackerKey(raw, 'habits') && JSON.stringify(local.trackerSettings.habits) !== JSON.stringify(defaults.trackerSettings.habits))
  );
}

export type NewerScalar = (typeof NEWER_SCALARS)[number];

export function atDefault(s: UserSettings, key: NewerScalar, defaults: UserSettings): boolean {
  return JSON.stringify(s[key]) === JSON.stringify(defaults[key]);
}

// The keys of NEWER_SCALARS this device holds no value of its own for: the
// row it last synced lacked them, and the value here is the default that
// `hydrate` filled in. Kept in the per-key base, beside `#protectedViews`.
export const UNHELD_BASE_KEY = '#unheld';

/** The names of `allowed` that a JSON list holds, in the order of `allowed`. */
function namesOf<K extends string>(list: unknown, allowed: readonly K[]): K[] {
  return Array.isArray(list) ? allowed.filter((k) => list.includes(k)) : [];
}

export function baseList<K extends string>(base: Record<string, string> | undefined, key: string, allowed: readonly K[]): K[] {
  const raw = base?.[key];
  if (raw === undefined) return [];
  try {
    return namesOf(JSON.parse(raw), allowed);
  } catch {
    return [];
  }
}

export function unheldOf(base: Record<string, string> | undefined): NewerScalar[] {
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
 */
export const MERGED_LISTS = ['dismissedSuggestions', 'protectedViews'] as const;
export type MergedList = (typeof MERGED_LISTS)[number];
const UNBASED_MARK = '#unbased';
export const UNBASED_BASE_KEY = '#unbased';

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
export function serverClockOf(session: { access_token?: unknown } | null | undefined): number | null {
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

export function markedLists(raw: unknown, now: number): MergedList[] {
  const marks = marksOf(raw, now);
  return MERGED_LISTS.filter((k) => k in marks);
}

/** Whether this device holds no list of its own for `k`: it never pulled,
 *  it holds the default it never held, or its list came only from marked blobs. */
export function noOwnList(everPulled: boolean, base: Record<string, string> | undefined, k: MergedList): boolean {
  return !everPulled || unheldOf(base).includes(k) || baseList(base, UNBASED_BASE_KEY, MERGED_LISTS).includes(k);
}

/** The lists a push marks: written (not left out), over a row that lacks the
 *  key or carries the mark, by a device that holds no list of its own. */
export function unbasedToMark(base: Record<string, string> | undefined, everPulled: boolean, rowRaw: unknown, omitted: readonly string[], now: number): MergedList[] {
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
export function holderOverMark(base: Record<string, string> | undefined, everPulled: boolean, rowRaw: unknown, now: number): boolean {
  return markedLists(rowRaw, now).includes('protectedViews') && !noOwnList(everPulled, base, 'protectedViews');
}

/** The blob a push writes: the unheld keys left out, the no-base mark added,
 *  each list with the time the row it writes over gave it, or `now`; a time
 *  later than `now` goes on as `now`, so a clock ahead cannot keep it. */
export function blobOf(s: UserSettings, omitted: readonly string[], marked: readonly MergedList[], rowRaw: unknown, now: number): Record<string, unknown> {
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
 * The keys a push leaves out of the blob: unheld here, missing from the row
 * it writes over, and still at the default (a change made on this device
 * moves it off the default, and that change goes out). Written with the key,
 * the default would read as the person's choice to a device that holds a
 * value and pulls next, and a section lock would drop there. A device that
 * has never pulled (it edited offline, or its pull failed) holds no value of
 * the list it pulled, so every key counts as unheld there.
 */
export function unheldToOmit(base: Record<string, string> | undefined, everPulled: boolean, rowRaw: unknown, s: UserSettings): NewerScalar[] {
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
export function templatesOf(s: UserSettings): string {
  return JSON.stringify([s.medications, s.trackerSettings.customTrackers, s.trackerSettings.archivedMedications]);
}

/** `hydrate`, keeping this device's value of a newer scalar the blob lacks. */
export function hydrateOver(local: UserSettings, raw: unknown): UserSettings {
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
  if (lacksTrackerKey(raw, 'weightUnit')) {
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
  if (lacksTrackerKey(raw, 'habits')) {
    out.trackerSettings = { ...out.trackerSettings, habits: local.trackerSettings.habits };
  }
  return out;
}

function lacksTrackerKey(raw: object, key: string): boolean {
  const ts = (raw as { trackerSettings?: unknown }).trackerSettings;
  return !!ts && typeof ts === 'object' && !(key in ts);
}

/** The earlier of two optional ISO stamps; null only when both are null. */
export function olderStamp(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return a < b ? a : b;
}

/**
 * The lock settings each device keeps for itself (#662): a phone can lock
 * sooner than a computer at home. They stay in this cache like any other
 * setting, and the sync never moves them: a pull keeps this device's values,
 * and a push carries the server's, so the account row keeps the value it held
 * before this shipped. A device that has never pulled takes the account's
 * values with its first pull, which is how each device copied its own at the
 * first start after the update.
 */
export const DEVICE_SETTINGS = ['appLockEnabled', 'appLockTimeoutMinutes', 'pinTimeoutMinutes'] as const;

/** `s` with the device settings of `from`. */
export function withDeviceSettings(s: UserSettings, from: UserSettings): UserSettings {
  return {
    ...s,
    appLockEnabled: from.appLockEnabled,
    appLockTimeoutMinutes: from.appLockTimeoutMinutes,
    pinTimeoutMinutes: from.pinTimeoutMinutes,
  };
}

/** The credential fields that change together: a hash from one edit beside a
 *  wrap from another opens nothing. */
export { PIN_GROUP };
export const PIN_GROUP_KEY = '#pin';
// The group as it was before the app lock switch became a device setting. A
// base written then fingerprints this shape, so a group that matches either
// shape is unchanged; the next sync writes the new one.
export const LEGACY_PIN_GROUP = [...PIN_GROUP, 'appLockEnabled'] as const;

/** Settings the push merges by their own rule (a union, a tree merge, a
 *  maximum, a flag that never goes back), never by the per-key base. */
export const OWN_RULE_KEYS = new Set<string>([
  'settingsRev', 'notesCreated', 'folders', 'foldersDeleted', 'itemStyles', 'spaceSlots', 'deviceLabels', 'extensionKeys',
  'customThemes', 'customIcons', 'themeIcons', 'graphViews', 'smartViews', 'dateCounters', 'calendarFeeds', 'formatBar', 'dashboard', 'pinnedTabs', 'defaultTemplates', 'factors', 'customHabits', 'medications', 'trackerSettings',
  'favoriteTags', 'dismissedAnnouncements', 'dismissedSuggestions', 'welcomeNoteSeeded', 'importHintDismissed',
  'writingDays', 'milestonesSeen', 'firstSeenAt', 'launchFirstSeenAt', 'ratingDone', 'importPromptDismissed', 'clipperHintDismissed', ...PIN_GROUP,
  ...DEVICE_SETTINGS, 'protectedViews',
]);

export const SETTINGS_OBJECT_MARK = '#settingsObject';

/** A stored `leakResults`, or null when it is missing or malformed. At most
 *  5,000 leaked logins are kept, each a number at or above 1. */
function parseLeakResults(v: unknown): LeakResults | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  if (typeof r.at !== 'string' || typeof r.checked !== 'number' || typeof r.failed !== 'number' || !r.leaked || typeof r.leaked !== 'object') return null;
  const leaked: LeakResults['leaked'] = {};
  for (const [id, e] of Object.entries(r.leaked as Record<string, unknown>).slice(0, 5000)) {
    const x = e as { at?: unknown; count?: unknown; on?: unknown } | null;
    if (x && typeof x.at === 'string' && typeof x.count === 'number' && x.count >= 1) {
      leaked[id] = { at: x.at, count: Math.floor(x.count), ...(typeof x.on === 'string' ? { on: x.on } : {}) };
    }
  }
  return { at: r.at, checked: Math.max(0, Math.floor(r.checked)), failed: Math.max(0, Math.floor(r.failed)), leaked };
}
