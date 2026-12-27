import { readCustomHabits } from './habitList';
import { applyRestoredFolders, validateFolders } from './folders';
import { deletedFolderIds, itemStylesEqual, mergeItemStyles, validateItemStyles } from './itemStyles';
import { customThemesEqual, mergeCustomThemes, validateCustomThemes } from './customThemes';
import { customIconsEqual, mergeCustomIcons, validateCustomIcons, type CustomIcons } from './customIcons';
import type { UserSettings } from './userSettings';
import {
  BLOOD_GLUCOSE_UNITS, CAFFEINE_UNITS, defaultTrackerSettings, readCustomTrackerTemplates, readFactors, readHabits, readMedicationTemplates,
  WATER_UNITS, WEIGHT_UNITS, type CustomTrackerTemplate, type FactorDef, type MedicationTemplate, type TrackerSettings,
} from './trackerTypes';
import { isUnsyncedLocalVault } from './localOnly';
import { CALENDAR_FEED_MAX, calendarFeedsEqual, feedPaused, setFeedsPaused, liveCalendarFeeds, mergeCalendarFeeds, validateCalendarFeeds, type CalendarFeeds } from './calendarFeeds';
import { clampFutureStamps, type RegisterMap } from './registers';
import { mergeSpaceSlotsRestore, validateSpaceSlots } from './spaces';
import { hasAnyOwnHome, mergeDashboardSettings, readDashboardSetting, validateDashboardSetting, type DashboardSetting } from './dashboard/dashboardLayout';
import { defaultTemplatesEqual, mergeDefaultTemplates, validateDefaultTemplates, type DefaultTemplatesSetting } from './templates/defaultTemplates';
import type { ItemStyles } from './itemStyles';
import type { CustomThemes } from './customThemes';
import type { CustomHabitDef } from './habitList';

/** The tracker setup beside the definitions: what is switched on, and the units. */
type TrackerSetup = Pick<TrackerSettings, 'activeBuiltins' | 'habits' | 'archivedMedications' | 'weightUnit' | 'waterUnit' | 'caffeineUnit' | 'bloodGlucoseUnit'>;

/** The settings a full backup carries beside the items (`buildFullBackupZip`
 *  in export.ts). A test holds every settings
 *  key to this list or to a written reason for staying out. */
export interface CarriedSettings {
  itemStyles?: ItemStyles;
  spaceSlots?: RegisterMap;
  customThemes?: CustomThemes;
  customIcons?: CustomIcons;
  themeIcons?: CustomIcons;
  factors?: FactorDef[];
  customHabits?: CustomHabitDef[];
  medications?: MedicationTemplate[];
  customTrackers?: CustomTrackerTemplate[];
  favoriteTags?: string[];
  calendarFeeds?: CalendarFeeds;
  dashboard?: DashboardSetting;
  defaultTemplates?: DefaultTemplatesSetting;
  agentFolder?: string | null;
  trackerSetup?: TrackerSetup;
}

// Set by the reader, never taken from a manifest or written by the exporter.
export type RawCarriedSettings = { [K in keyof CarriedSettings]?: unknown } & { pauseRestoredFeeds?: boolean };

/** What a backup made now carries, from the settings as they stand. One
 *  function, so the manual export and the automatic backup write the same. */
export function carriedSettings(s: UserSettings): CarriedSettings {
  // Settings from an older envelope can lack the tracker block; the export
  // read it with `?.` before this list existed, and must still not throw.
  // Without it the backup carries no tracker setup, and a restore keeps the
  // account's own.
  const t = s.trackerSettings as UserSettings['trackerSettings'] | undefined;
  return {
    itemStyles: s.itemStyles,
    spaceSlots: s.spaceSlots,
    customThemes: s.customThemes,
    customIcons: s.customIcons,
    themeIcons: s.themeIcons,
    factors: s.factors,
    customHabits: s.customHabits,
    medications: s.medications,
    customTrackers: t?.customTrackers,
    favoriteTags: s.favoriteTags,
    calendarFeeds: s.calendarFeeds,
    dashboard: s.dashboard,
    defaultTemplates: s.defaultTemplates,
    agentFolder: s.agentFolder,
    ...(t ? {
      trackerSetup: {
        activeBuiltins: t.activeBuiltins, habits: t.habits, archivedMedications: t.archivedMedications,
        weightUnit: t.weightUnit, waterUnit: t.waterUnit, caffeineUnit: t.caffeineUnit, bloodGlucoseUnit: t.bloodGlucoseUnit,
      },
    } : {}),
  };
}

/** The settings a backup holds, as text: the folders and `carriedSettings`.
 *  The automatic backup hashes it for "no changes", so a write to any other
 *  setting (a dismissed hint, a milestone, this counter's `settingsRev`), or
 *  a restore that changes nothing, does not make the next run write a file. */
export function backupSettingsKey(s: UserSettings): string {
  return JSON.stringify({ folders: s.folders, ...carriedSettings(s) });
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A group of settings the restore preview names (`preview.backupSetting.*`). */
export type BackupSettingName = 'calendarFeeds' | 'dashboard' | 'itemStyles' | 'spaces' | 'customThemes' | 'favoriteTags' | 'medications' | 'trackers' | 'agentFolder';

/**
 * The settings a backup file brings, in the order the restore preview names
 * them: each carried group holding something a restore can take. Read with
 * the restore's own validators, so a deleted calendar or stock Home layout is
 * not named, nor the tracker setup unless it differs from a new account's.
 */
export function backupSettingsNames(raw: RawCarriedSettings): BackupSettingName[] {
  const filled = (v: unknown) => Array.isArray(v) && v.length > 0;
  const fresh = defaultTrackerSettings();
  const setup = raw.trackerSetup && typeof raw.trackerSetup === 'object' ? (raw.trackerSetup as Record<string, unknown>) : null;
  const setupChanged = !!setup && ((['activeBuiltins', 'habits', 'weightUnit', 'waterUnit', 'caffeineUnit', 'bloodGlucoseUnit'] as const).some((k) => k in setup && !same(setup[k], fresh[k])) || filled(setup.archivedMedications));
  const takeableSpaces = Object.entries(validateSpaceSlots(raw.spaceSlots)).some(
    ([key, reg]) => reg.v !== null && !(key.endsWith('.on') && reg.v === '0'),
  );
  const has: Record<BackupSettingName, boolean> = {
    calendarFeeds: liveCalendarFeeds(validateCalendarFeeds(raw.calendarFeeds)).length > 0,
    dashboard: ((d) => readDashboardSetting(d) !== null || hasAnyOwnHome(d))(validateDashboardSetting(raw.dashboard)),
    itemStyles: Object.keys(validateItemStyles(raw.itemStyles)).length > 0 || Object.keys(validateCustomIcons(raw.customIcons)).length > 0,
    spaces: takeableSpaces,
    customThemes: Object.keys(validateCustomThemes(raw.customThemes)).length > 0 || Object.keys(validateCustomIcons(raw.themeIcons)).length > 0,
    favoriteTags: filled(raw.favoriteTags),
    medications: filled(raw.medications),
    trackers: filled(raw.factors) || filled(raw.customHabits) || filled(raw.customTrackers) || setupChanged,
    agentFolder: typeof raw.agentFolder === 'string' && raw.agentFolder.length > 0,
  };
  return (Object.keys(has) as BackupSettingName[]).filter((k) => has[k]);
}

/**
 * The setup a backup carries, laid over the account's: a restore repairs what
 * is missing, never what the person set since. Calendars and the Home layout
 * merge as two devices do; trackers, habits and units only while the account
 * has new-account values; the folder only while unset, and if it came back.
 */
function restoredSetup(
  prev: UserSettings,
  backup: RawCarriedSettings,
  /** The folder tree as this restore leaves it. */
  folders: readonly { id: string }[],
): Partial<UserSettings> {
  const out: Partial<UserSettings> = {};
  if (backup.spaceSlots !== undefined) {
    const { next, changed } = mergeSpaceSlotsRestore(prev.spaceSlots, validateSpaceSlots(backup.spaceSlots));
    if (changed) out.spaceSlots = next;
  }
  if (Array.isArray(backup.favoriteTags)) {
    const have = new Set(prev.favoriteTags);
    const add = backup.favoriteTags.filter((t): t is string => typeof t === 'string' && t.length <= 200 && !have.has(t));
    if (add.length > 0) out.favoriteTags = [...prev.favoriteTags, ...new Set(add)];
  }
  if (backup.calendarFeeds !== undefined) {
    // Resolve tombstones and losing writes before counting available slots.
    const merged = mergeCalendarFeeds(prev.calendarFeeds, validateCalendarFeeds(backup.calendarFeeds));
    const survivors = liveCalendarFeeds(prev.calendarFeeds).filter(({ id }) => merged[id]?.v != null);
    // Moves can free each other's addresses, even in a cycle. Only a
    // stationary owner blocks a move. A rejected move restores its old
    // address, which can in turn block another move.
    const urls = new Set<string>();
    let rejected: boolean;
    do {
      rejected = false;
      urls.clear();
      for (const { id, url } of survivors) {
        if (merged[id]!.v === url) urls.add(url);
      }
      for (const { id, url } of survivors) {
        const next = merged[id]!.v!;
        if (next === url) continue;
        if (urls.has(next)) {
          merged[id] = prev.calendarFeeds[id]!;
          rejected = true;
        } else urls.add(next);
      }
    } while (rejected);
    let room = CALENDAR_FEED_MAX - survivors.length;
    for (const { id, url } of liveCalendarFeeds(merged)) {
      if (prev.calendarFeeds[id]?.v != null) continue;
      if (room > 0 && !urls.has(url)) {
        room--;
        urls.add(url);
      } else if (prev.calendarFeeds[id]) merged[id] = prev.calendarFeeds[id]!;
      else delete merged[id];
    }
    if (!calendarFeedsEqual(merged, prev.calendarFeeds)) out.calendarFeeds = merged;
  }
  if (backup.dashboard !== undefined) {
    const merged = mergeDashboardSettings(prev.dashboard, validateDashboardSetting(backup.dashboard));
    if (!same(merged, prev.dashboard)) out.dashboard = merged;
  }
  if (backup.defaultTemplates !== undefined) {
    const merged = mergeDefaultTemplates(prev.defaultTemplates, validateDefaultTemplates(backup.defaultTemplates));
    if (!defaultTemplatesEqual(merged, prev.defaultTemplates)) out.defaultTemplates = merged;
  }
  if (prev.agentFolder === null && typeof backup.agentFolder === 'string' && folders.some((f) => f.id === backup.agentFolder)) {
    out.agentFolder = backup.agentFolder;
  }
  if (backup.trackerSetup && typeof backup.trackerSetup === 'object') {
    const raw = backup.trackerSetup as Record<string, unknown>;
    const fresh = defaultTrackerSettings();
    const cur = prev.trackerSettings;
    const next: TrackerSettings = { ...cur };
    const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null);
    const builtins = strings(raw.activeBuiltins);
    if (builtins && same(cur.activeBuiltins, fresh.activeBuiltins)) next.activeBuiltins = builtins as TrackerSettings['activeBuiltins'];
    if (Array.isArray(raw.habits) && same(cur.habits, fresh.habits)) next.habits = readHabits(raw.habits);
    if (cur.weightUnit === fresh.weightUnit && (WEIGHT_UNITS as readonly unknown[]).includes(raw.weightUnit)) next.weightUnit = raw.weightUnit as TrackerSettings['weightUnit'];
    if (cur.waterUnit === fresh.waterUnit && (WATER_UNITS as readonly unknown[]).includes(raw.waterUnit)) next.waterUnit = raw.waterUnit as TrackerSettings['waterUnit'];
    if (cur.caffeineUnit === fresh.caffeineUnit && (CAFFEINE_UNITS as readonly unknown[]).includes(raw.caffeineUnit)) next.caffeineUnit = raw.caffeineUnit as TrackerSettings['caffeineUnit'];
    if (cur.bloodGlucoseUnit === fresh.bloodGlucoseUnit && (BLOOD_GLUCOSE_UNITS as readonly unknown[]).includes(raw.bloodGlucoseUnit)) next.bloodGlucoseUnit = raw.bloodGlucoseUnit as TrackerSettings['bloodGlucoseUnit'];
    const known = new Set([...cur.archivedMedications, ...prev.medications].map((m) => m.id));
    const archived = readMedicationTemplates(raw.archivedMedications).filter((m) => !known.has(m.id));
    if (archived.length > 0) next.archivedMedications = [...cur.archivedMedications, ...archived];
    if (!same(next, cur)) out.trackerSettings = next;
  }
  return out;
}

// Only in-memory remaps can identify an earlier restore of the same register.
// The normal tie-breaker can otherwise put the stale ID back on the next sync.
const savedValue = Symbol('savedValue');
type RemappedRegister = RegisterMap[string] & { [savedValue]?: string };

function remapReference(entry: RemappedRegister, value: string): void {
  if (!entry.v || entry.v === value) return;
  entry[savedValue] = entry.v;
  entry.v = value;
}

function repairReferences(current: RegisterMap, raw: unknown, incoming: unknown): void {
  if (!raw || !incoming) return;
  for (const [key, local] of Object.entries(current)) {
    const saved = (raw as Record<string, RemappedRegister>)[key];
    if (!saved?.[savedValue] || local.v !== saved[savedValue]) continue;
    const at = Date.parse(local.at);
    if (at !== Date.parse(saved.at) || at > Date.now()) continue;
    // Advance only one tick so a subsequent choice on another device still wins.
    const next = (incoming as RegisterMap)[key];
    if (next) next.at = new Date(at + 1).toISOString();
  }
}

/**
 * The settings an encrypted text backup restore leaves, merged as sync does.
 * Folders are additive by id; a deleted one stays deleted (final tombstone).
 * Looks and themes merge per value: a later change here wins, nothing deleted
 * since comes back. Answers `prev` itself when nothing changes: no rewrite.
 */
export function settingsAfterRestore(
  prev: UserSettings,
  raw: RawCarriedSettings & { folders?: unknown },
): UserSettings {
  // A file's stamps are never later than now, or its entries would win
  // every later merge and the person could no longer change them.
  const backup = clampFutureStamps(raw, Date.now()) as typeof raw;
  repairReferences(prev.defaultTemplates, raw.defaultTemplates, backup.defaultTemplates);
  repairReferences(prev.dashboard, raw.dashboard, backup.dashboard);
  const folders = validateFolders(backup.folders);
  const looks = validateItemStyles(backup.itemStyles);
  const themes = validateCustomThemes(backup.customThemes);
  const icons = validateCustomIcons(backup.customIcons);
  const restoredThemeIcons = validateCustomIcons(backup.themeIcons);
  // A factor the account lacks comes back; one it holds keeps this device's
  // copy, its name and its tombstone included.
  const known = new Set(prev.factors.map((f) => f.id));
  const newFactors = readFactors(backup.factors).filter((f) => !known.has(f.id));
  // The person's own habit questions come back the same way.
  const knownHabits = new Set(prev.customHabits.map((h) => h.id));
  const newHabits = readCustomHabits(backup.customHabits).filter((h) => !knownHabits.has(h.id));
  // Medications and custom tracker definitions come back the same way, only
  // in a shape the app draws: the file may not be the person's own.
  const knownMeds = new Set(prev.medications.map((m) => m.id));
  const newMeds = readMedicationTemplates(backup.medications).filter((m) => !knownMeds.has(m.id));
  const knownTrackers = new Set(prev.trackerSettings.customTrackers.map((c) => c.id));
  const newTrackers = readCustomTrackerTemplates(backup.customTrackers).filter((c) => !knownTrackers.has(c.id));
  const result = applyRestoredFolders({ folders: prev.folders, deleted: prev.foldersDeleted }, folders);
  const setup = restoredSetup(prev, backup, result.tree.folders);
  const nothingNew = newFactors.length === 0 && newHabits.length === 0 && newMeds.length === 0 && newTrackers.length === 0 && Object.keys(setup).length === 0;
  if (folders.length === 0 && Object.keys(looks).length === 0 && Object.keys(themes).length === 0 && Object.keys(icons).length === 0 && Object.keys(restoredThemeIcons).length === 0 && nothingNew) return prev;
  let itemStyles = mergeItemStyles(prev.itemStyles, looks, deletedFolderIds(result.tree.deleted));
  if (raw.pauseRestoredFeeds || isUnsyncedLocalVault()) {
    const pause = liveCalendarFeeds(setup.calendarFeeds ?? prev.calendarFeeds)
      .filter(({ id, url }) => prev.calendarFeeds[id]?.v !== url || feedPaused(prev.itemStyles, id))
      .filter(({ id }) => !feedPaused(itemStyles, id));
    itemStyles = setFeedsPaused(itemStyles, pause.map(({ id }) => id), true);
  }
  const customThemes = mergeCustomThemes(prev.customThemes, themes);
  const customIcons = mergeCustomIcons(prev.customIcons, icons);
  const themeIcons = mergeCustomIcons(prev.themeIcons, restoredThemeIcons);
  const looksChanged = !itemStylesEqual(itemStyles, prev.itemStyles);
  const themesChanged = !customThemesEqual(customThemes, prev.customThemes);
  const iconsChanged = !customIconsEqual(customIcons, prev.customIcons);
  const themeIconsChanged = !customIconsEqual(themeIcons, prev.themeIcons);
  if (result.added === 0 && !looksChanged && !themesChanged && !iconsChanged && !themeIconsChanged && nothingNew) return prev;
  // The tracker setup and the new tracker definitions land in one object.
  const trackerBase = setup.trackerSettings ?? prev.trackerSettings;
  return {
    ...prev,
    ...setup,
    folders: result.tree.folders,
    foldersDeleted: result.tree.deleted,
    ...(looksChanged ? { itemStyles } : {}),
    ...(themesChanged ? { customThemes } : {}),
    ...(iconsChanged ? { customIcons } : {}),
    ...(themeIconsChanged ? { themeIcons } : {}),
    ...(newFactors.length > 0 ? { factors: [...prev.factors, ...newFactors] } : {}),
    ...(newHabits.length > 0 ? { customHabits: [...prev.customHabits, ...newHabits] } : {}),
    ...(newMeds.length > 0 ? { medications: [...prev.medications, ...newMeds] } : {}),
    ...(newTrackers.length > 0
      ? { trackerSettings: { ...trackerBase, customTrackers: [...trackerBase.customTrackers, ...newTrackers] } }
      : {}),
  };
}

// A restore can create new IDs even on the first device. Move references
// before the normal register merge, keeping each original stamp.
export function remapRestoredNotes(raw: RawCarriedSettings, ids?: ReadonlyMap<string, string>): RawCarriedSettings {
  if (!ids?.size) return raw;
  const out = { ...raw };
  if (raw.defaultTemplates) {
    const templates = validateDefaultTemplates(raw.defaultTemplates);
    for (const entry of Object.values(templates)) {
      const id = entry.v && ids.get(entry.v);
      if (id) remapReference(entry, id);
    }
    out.defaultTemplates = templates;
  }
  if (raw.itemStyles && typeof raw.itemStyles === 'object') {
    out.itemStyles = Object.fromEntries(Object.entries(raw.itemStyles).map(([key, look]) => {
      const id = key.startsWith('n:') && ids.get(key.slice(2));
      return [id ? 'n:' + id : key, look];
    }));
  }
  if (raw.dashboard) {
    const dashboard = validateDashboardSetting(raw.dashboard);
    for (const entry of Object.values(dashboard)) {
      if (!entry.v) continue;
      try {
        // Preserve unknown fields from newer clients and leave other targets alone.
        const layout = JSON.parse(entry.v);
        if (!Array.isArray(layout?.w)) continue;
        let changed = false;
        for (const widget of layout.w) {
          if (widget?.k !== 'note' || !ids.has(widget.r)) continue;
          widget.r = ids.get(widget.r);
          changed = true;
        }
        if (changed) remapReference(entry, JSON.stringify(layout));
      } catch {
        // An unreadable Home layout keeps the reader's normal fallback.
      }
    }
    out.dashboard = dashboard;
  }
  return out;
}

/**
 * The looks of a full backup zip, each folder look moved to the id the restore
 * gave its folder (`savedToFinal` maps saved to final). The zip rebuilds
 * folders from note paths, so one gets a new id, or its saved one if still
 * live. A look whose folder is gone is dropped; tag and note looks keep keys.
 */
export function remapFolderLooks(raw: unknown, savedToFinal: ReadonlyMap<string, string>): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const out: [string, unknown][] = [];
  for (const [key, value] of Object.entries(raw)) {
    if (!key.startsWith('f:')) {
      out.push([key, value]);
      continue;
    }
    const final = savedToFinal.get(key.slice(2));
    if (final) out.push([`f:${final}`, value]);
  }
  return Object.fromEntries(out);
}

/** Saved folder id -> the id the restore kept, from the two maps a zip
 *  restore has: rebuilt -> saved (the parser) and rebuilt -> final (the
 *  folder merge). A folder the merge dropped has no entry. */
export function savedToFinalIds(
  originalIds: ReadonlyMap<string, string> | undefined,
  idMap: ReadonlyMap<string, string> | undefined,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const [rebuilt, saved] of originalIds ?? []) {
    const final = idMap?.get(rebuilt);
    if (final) out.set(saved, final);
  }
  return out;
}

