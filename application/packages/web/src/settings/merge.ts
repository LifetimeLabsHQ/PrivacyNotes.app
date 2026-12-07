// The merge rules of the settings sync: per key against the synced base, the
// PIN group as one, and the collections with a rule of their own. Part of the
// settings sync; userSettings.ts is the public entry point.
import type { CustomHabitDef } from '../habitList';
import { latestRevision, withRevision } from '../medicationDoses';
import type { FactorDef, TrackerSettings, CustomTrackerTemplate, MedicationTemplate } from '../trackerTypes';
import { isOwnPinUpgrade } from '../pin';
import type { View } from '../views';
import { logAuthEvent } from '../authDiag';
import { mergeFolderTrees } from '../folders';
import { deletedFolderIds, mergeItemStyles } from '../itemStyles';
import { mergeDeviceLabels } from '../deviceLabels';
import { mergeExtensionKeys } from '../extensionKeys';
import { mergeCustomThemes } from '../customThemes';
import { mergeCustomIcons } from '../customIcons';
import { mergeGraphViews } from '../graphViews';
import { mergeCalendarFeeds } from '../calendarFeeds';
import { mergeFormatBarSettings } from '../formatBar';
import { mergeDashboardSettings } from '../dashboard/dashboardLayout';
import { mergePinnedTabs } from '../pinnedTabs';
import { mergeDefaultTemplates } from '../templates/defaultTemplates';
import { mergeSpaceSlots } from '../spaces';
import { defaultSettings, type UserSettings } from '../userSettingsShape';
import { mergeDismissedSuggestions } from '../dismissedSuggestions';
import { type LocalCache } from './cacheShape';
import { NEWER_SCALARS, type NewerScalar, atDefault, UNHELD_BASE_KEY, baseList, unheldOf, MERGED_LISTS, type MergedList, UNBASED_BASE_KEY, markedLists, noOwnList, olderStamp, PIN_GROUP, PIN_GROUP_KEY, LEGACY_PIN_GROUP, OWN_RULE_KEYS } from './hydrate';

/** The lists of a marked blob merged with this device's, with no base, where
 *  this device holds a list of its own. */
export function mergeMarkedLists(local: LocalCache, pulled: UserSettings, marked: readonly MergedList[]): MergedList[] {
  const own = marked.filter((k) => !noOwnList(local.everPulled, local.syncedKeys, k));
  if (own.includes('protectedViews')) pulled.protectedViews = mergeProtectedViews(local.settings.protectedViews, pulled.protectedViews);
  if (own.includes('dismissedSuggestions')) {
    pulled.dismissedSuggestions = mergeDismissedSuggestions(pulled.dismissedSuggestions, local.settings.dismissedSuggestions);
  }
  return own;
}

/** The lists a pull leaves with no own base here: marked in the row, or
 *  kept from an earlier marked row the row now lacks. */
export function unbasedAfterPull(local: LocalCache, raw: unknown, now: number): MergedList[] {
  if (!raw || typeof raw !== 'object') return [];
  const marked = markedLists(raw, now);
  const was = baseList(local.syncedKeys, UNBASED_BASE_KEY, MERGED_LISTS);
  return MERGED_LISTS.filter(
    (k) => noOwnList(local.everPulled, local.syncedKeys, k) && (marked.includes(k) || (!(k in raw) && was.includes(k))),
  );
}

/**
 * The protected sections a push writes. Over a row whose list was built with
 * no base, a view the row lacks is no unprotect (that device never knew it),
 * so only this device's own unprotects drop: a view in its base that its own
 * list no longer holds. The row's views stand beside the base for that.
 */
export function pushedViews(local: readonly View[], server: readonly View[], base: View[] | undefined, overMark: boolean): View[] {
  return mergeProtectedViews(local, overMark && base ? [...server, ...base] : server, base);
}

/**
 * The keys a pull leaves unheld: the row lacks them, and this device held no
 * value of its own for them before (it had never pulled, or the key was
 * unheld already), so `hydrateOver` kept a default. A row that holds the key
 * makes it held.
 */
export function unheldAfterPull(local: LocalCache, raw: unknown, pulled: UserSettings): NewerScalar[] {
  if (!raw || typeof raw !== 'object') return [];
  const was = unheldOf(local.syncedKeys);
  const defaults = defaultSettings();
  return NEWER_SCALARS.filter(
    (k) => !(k in raw) && (!local.everPulled || was.includes(k)) && atDefault(pulled, k, defaults),
  );
}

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

export function viewsBaseOf(base: Record<string, string> | undefined): View[] | undefined {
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
export function fingerprint(value: unknown): string {
  const text = canonicalJson(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16) + ':' + text.length;
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value as Record<string, unknown>).filter((k) => (value as Record<string, unknown>)[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(',')}}`;
}

/** The group in a fixed order, an absent field written as null, so two
 *  devices holding the same group always read the same marker. */
export function pinGroupOf(s: UserSettings): unknown[] {
  return PIN_GROUP.map((k) => s[k] ?? null);
}

/** Whether `s` holds a PIN group other than the one the base fingerprints. */
function pinGroupChanged(s: UserSettings, base: string): boolean {
  return fingerprint(pinGroupOf(s)) !== base
    && fingerprint(LEGACY_PIN_GROUP.map((k) => s[k] ?? null)) !== base;
}

/** The per-key base of a settings object this device has just synced. The
 *  PIN group's marker only where the fields themselves are known. */
export function syncedKeysOf(s: UserSettings, wrapKnown: boolean, unheld: readonly NewerScalar[] = [], unbased: readonly MergedList[] = []): Record<string, string> {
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
export function mergePinGroup(
  local: UserSettings,
  server: UserSettings,
  base: Record<string, string> | undefined,
  wrapWithheld: boolean,
  /** Records that a PIN change made here lost (markPinChangeLost). */
  onPinChangeLost: () => void,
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
    onPinChangeLost();
    logAuthEvent('settings:credential-change-lost');
    console.warn('[settings] a PIN change made here lost to one made on another device');
  }
  return pickWrap(server);
}

export function perKeyMerge(
  local: UserSettings,
  merged: UserSettings,
  server: UserSettings,
  base: Record<string, string> | undefined,
  wrapWithheld: boolean,
  onPinChangeLost: () => void,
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
    const chosenPin = mergePinGroup(local, server, base, wrapWithheld, onPinChangeLost);
    for (const key of PIN_GROUP) out[key] = chosenPin[key];
  }
  return out as unknown as UserSettings;
}

type PinHashFields = Pick<UserSettings, 'pinSalt' | 'pinHash' | 'pinIterations'>;

export type PinWrapFields = PinHashFields & Pick<
  UserSettings,
  'pinWrapSalt' | 'pinWrapIV' | 'pinWrapCiphertext' | 'pinWrapIterations'
>;

export const NULL_WRAP: PinWrapFields = {
  pinSalt: null,
  pinHash: null,
  pinIterations: null,
  pinWrapSalt: null,
  pinWrapIV: null,
  pinWrapCiphertext: null,
  pinWrapIterations: null,
};

export function pickWrap(s: UserSettings): PinWrapFields {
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
export function pickWrapFields(s: UserSettings): Pick<UserSettings, 'pinWrapSalt' | 'pinWrapIV' | 'pinWrapCiphertext' | 'pinWrapIterations'> {
  return { pinWrapSalt: s.pinWrapSalt, pinWrapIV: s.pinWrapIV, pinWrapCiphertext: s.pinWrapCiphertext, pinWrapIterations: s.pinWrapIterations };
}

export function pickHash(s: UserSettings): PinHashFields {
  return { pinSalt: s.pinSalt, pinHash: s.pinHash, pinIterations: s.pinIterations };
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
export function mergeMedications(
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
export function mergeTrackerSettings(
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
type EntryMerged = 'folders' | 'foldersDeleted' | 'itemStyles' | 'spaceSlots' | 'deviceLabels' | 'extensionKeys' | 'customThemes' | 'customIcons' | 'themeIcons' | 'graphViews' | 'calendarFeeds' | 'formatBar' | 'dashboard' | 'pinnedTabs' | 'defaultTemplates' | 'factors' | 'customHabits';

/**
 * The folder tree, the folder and tag looks, the device labels, the custom
 * themes and the format bar, merged together at every sync point that merges any of
 * them. One call, so a field
 * can never be merged at three of the four points and replaced wholesale at
 * the fourth, which is the shape of write that cost two accounts their
 * folders. A new per-entry field goes in here and nowhere else.
 */
export function mergeAtEverySyncPoint(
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
    spaceSlots: mergeSpaceSlots(local.spaceSlots, remote.spaceSlots),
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
    defaultTemplates: mergeDefaultTemplates(local.defaultTemplates, remote.defaultTemplates),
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
export function mergeSettings(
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
