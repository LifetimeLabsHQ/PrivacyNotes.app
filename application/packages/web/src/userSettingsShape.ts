import type { CustomHabitDef } from './habitList';
import type { RegisterMap } from './registers';
import { DEFAULT_STORE as DEFAULT_LIST_PREFS_STORE, type ScopedListPrefsStore, type ListPrefsStore } from './listPrefs';
import { defaultTrackerSettings, type FactorDef, type TrackerSettings, type MedicationTemplate } from './trackerTypes';
import type { CheckedTaskStyle, ColorTheme, LineSpacing, NestedNumbers } from './theme';
import type { DateTitleType, JournalTitleFormat } from './notesViewUtils';
import type { Clock, DateOrder, MeasurementUnits, WeekStart } from './intlFormat';
import type { View } from './views';
import type { FolderDef, FolderSortDir, FolderSortField, FolderTombstone } from './folders';
import type { ItemStyles, NoteColorStyle } from './itemStyles';
import type { DeviceLabels } from './deviceLabels';
import type { ExtensionKeys } from './extensionKeys';
import type { CustomThemes } from './customThemes';
import type { CustomIcons } from './customIcons';
import type { GraphViews } from './graphViews';
import type { SmartViews } from './smartViews';
import type { DateCounters } from './dateCounters/model';
import type { CalendarFeeds } from './calendarFeeds';
import type { FormatBarSetting } from './formatBar';
import type { DashboardSetting } from './dashboard/dashboardLayout';
import type { PinnedTabsSetting } from './pinnedTabs';
import type { DefaultTemplatesSetting } from './templates/defaultTemplates';
import { defaultPwGen, type PwGen } from './passwordGen';
import { defaultPageNumbers, type PageNumbersSetting } from './pageNumbers';
import type { TaskCheckboxEffectChoice } from './checkboxEffectsCatalog';

// ------------------------------------------------------------------
// Shape
// ------------------------------------------------------------------

/**
 * One app-wide image switch. A string rather than a boolean so a third
 * state can be added later without a migration.
 */
export type ImageSwitch = 'on' | 'off';

/**
 * How tightly Space saver shrinks new images when enabled. Kept separate
 * from `imageSpaceSaver` so turning Space saver off and back on remembers
 * the chosen level, and older clients keep compressing at standard.
 */
export type SpaceSaverLevel = 'standard' | 'small' | 'tiny';

/** The last "Check all logins for leaks" (#1158): when, how many it checked
 *  and missed, and the logins found leaked (by it or by a login's own check),
 *  each stamped with the `updatedAt` it was checked at, so an edited login
 *  drops out, and with when it was checked (`on`). */
export type LeakResults = { at: string; checked: number; failed: number; leaked: Record<string, { at: string; count: number; on?: string }> };

/**
 * Every field here is part of ONE encrypted row that every device shares,
 * so whoever writes the row writes all of it. A field holding a COLLECTION
 * therefore needs a merge rule, or the last device to write silently
 * deletes what the others put in it. That has cost user data three times:
 * medication templates, custom trackers, and folders twice.
 *
 * A test fails when a field is added here
 * without being classified, which is the only thing that has ever made
 * somebody ask the question before shipping rather than after.
 */
export type ReminderTitleKind = 'notes' | 'tasks' | 'birthdays' | 'vault' | 'medications';

export type ReminderTitleKinds = Record<ReminderTitleKind, boolean>;

/** Default title visibility per reminder category when `reminderTitles` is on:
 *  notes/events, tasks and birthdays show titles; Vault items and medications
 *  stay hidden by default so sensitive names stay off the lock screen. */
export function defaultReminderTitleKinds(): ReminderTitleKinds {
  return {
    notes: true,
    tasks: true,
    birthdays: true,
    vault: false,
    medications: false,
  };
}

export type CalendarSettings = {
  alertTimed: number | null;
  alertAllDay: { days: number; at: string } | null;
  alertBirthday: { days: number; at: string } | null;
  alertVaultExpiry: { days: number; at: string } | null;
  weekNumbers: boolean;
  hourStart: string;
  hourEnd: string;
  reminderTitles: boolean;
  /** Per-category title visibility when `reminderTitles` is on. */
  reminderTitleKinds: ReminderTitleKinds;
  /** Legacy flag kept in sync with `!reminderTitleKinds.vault` so older blobs
   *  and older clients round-trip without flipping Vault reminder privacy (GitHub #1009). */
  privateVaultReminders: boolean;
};

/** Settings › Date & Time › Calendar as it starts: 10 minutes before a timed item, 09:00 on
 *  the day of an all-day one, 09:00 the day before a birthday, 7 days before a
 *  Vault expiration at 09:00, no week numbers, the hours 07:00 to 22:00,
 *  titles shown for notes/tasks/birthdays, hidden for Vault items and medications. */
export function defaultCalendarSettings(): CalendarSettings {
  return {
    alertTimed: 10,
    alertAllDay: { days: 0, at: '09:00' },
    alertBirthday: { days: 1, at: '09:00' },
    alertVaultExpiry: { days: 7, at: '09:00' },
    weekNumbers: false,
    hourStart: '07:00',
    hourEnd: '22:00',
    reminderTitles: true,
    reminderTitleKinds: defaultReminderTitleKinds(),
    privateVaultReminders: true,
  };
}

/**
 * The daily check-in card (GitHub #439): where it shows, whether the tracker
 * pills follow the mood, and whether the Journals and All lists show entries
 * that hold tracker values and no text. One preferences object, rebuilt in a
 * few taps, so the newest writer owns it.
 */
export type CheckInSettings = {
  /** Kept for the blobs older versions wrote and never read: All follows
   *  the Journals row of "Show in All" instead of its own switch. */
  all: boolean;
  /** Kept for older blobs and never read: the guided pass is always on. */
  askTrackers: boolean;
  /** Days with tracker values and no writing, listed in Journals and All. */
  showTextless: boolean;
};

/** Check-ins hidden from the lists. The card's own switch is device-local
 *  (checkInCardSwitch.ts). The two unread fields keep
 *  their old defaults so a blob merges the same on every version. */
export function defaultCheckInSettings(): CheckInSettings {
  return { all: true, askTrackers: true, showTextless: false };
}

export type UserSettings = {
  favoriteTags: string[];
  /**
   * Announcement-banner ids this account dismissed (backlog #175). A
   * set of ids, never a boolean, so the next announcement shows to
   * somebody who dismissed the last one. Synced so one dismiss hides
   * the banner on every device.
   */
  dismissedAnnouncements: string[];
  /**
   * Whether we've already inserted the one-shot "Welcome to
   * PrivacyNotes" starter note for this user. Gated via user_settings
   * (not localStorage) so that signing in on a second device doesn't
   * re-seed the note - the flag syncs across devices just like
   * favorites. Once true, never flipped back to false; if the user
   * deletes the welcome note, it stays deleted.
   */
  welcomeNoteSeeded: boolean;
  /**
   * Legacy: the dismissible sidenav "Import your notes" hint was
   * replaced by a permanent Import button in the sidebar footer, so
   * nothing renders from this flag anymore. Kept for sync compat
   * (like autoProtectLogins); import completion still sets it.
   */
  importHintDismissed: boolean;
  /**
   * How long a successful PIN unlock stays valid for the phrase view and
   * for PIN-protected notes. The app lock screen has a window of its own
   * (`appLockTimeoutMinutes`), because a person who wants the whole app to
   * shut after a minute rarely wants the note they are typing in to do the
   * same.
   *
   * Sentinel values:
   *   - 0  → always ask ("Immediately")
   *   - -1 → valid for the rest of this browser session ("Never re-ask")
   *
   * Positive integers are minutes. Default 5. The actual unlock
   * timestamp lives in sessionStorage - it is intentionally NOT
   * synced so closing the tab re-locks.
   *
   * A setting of each device; the sync never moves it (DEVICE_SETTINGS in
   * userSettings.ts).
   */
  pinTimeoutMinutes: number;
  /**
   * How long the app lock screen stays open before an idle device locks
   * itself again. Same option list and same sentinels as
   * `pinTimeoutMinutes`; the two are configured separately, in the
   * Biometric Lock tab and the PIN tab.
   *
   * A blob written without this field inherits `pinTimeoutMinutes`, so an
   * account that configured one window keeps the window it chose.
   * A setting of each device, like `pinTimeoutMinutes`.
   */
  appLockTimeoutMinutes: number;
  /**
   * Notes-list display preferences: sort order + visible row
   * metadata, with a Global default plus per-pillar overrides.
   * Synced so the user sees the same sort/view across devices.
   * See `listPrefs.ts` for the type and helpers.
   */
  listPrefs: ListPrefsStore;
  /**
   * The folders and tags that remember their own list settings and layout. A
   * top-level key so that an older client carries it; see `listPrefs.ts`.
   */
  scopedListPrefs: ScopedListPrefsStore;
  /**
   * Whether the Tasks view shows completed task items. Synced so
   * toggling on one device carries to the others - matches the
   * sync-everything design rule.
   */
  tasksShowDone: boolean;
  /**
   * Whether a task moves below the open tasks of its list when it is ticked,
   * in the editor and in the Tasks view alike. On by default.
   */
  sinkCheckedTasks: boolean;
  /**
   * When `sinkCheckedTasks` is on, whether checked items move into a
   * collapsible `Completed` fold section (`> [!fold|completed]+ Completed`)
   * below their list instead of sitting at the bottom of the same list.
   * Off by default. Synced across devices; older clients still see
   * `sinkCheckedTasks: true` and fall back to moving checked items down.
   */
  groupCheckedTasks: boolean;
  /**
   * Whether a ticked task checkbox plays a special effect, in the editor
   * and in the Tasks view alike (`checkboxConfetti.ts`). On by default.
   */
  taskConfetti: boolean;
  /**
   * Which checkbox special effects are enabled (`checkboxEffectsCatalog.ts`).
   * `['random']` (default) picks from all effects on each tick; otherwise any
   * checked subset plays at random. Synced across devices.
   */
  taskCheckboxEffects: TaskCheckboxEffectChoice[];
  /**
   * How a checked task's text looks in notes, Tasks and exports (GitHub #963):
   * faded and struck through (default), faded only, struck through only, or
   * plain text with the box checked.
   */
  checkedTaskStyle: CheckedTaskStyle;
  /**
   * Whether ticking a task stamps a `:done[YYYY-MM-DD HH:MM]` ("Done today")
   * chip onto the line (GitHub #1080). On by default; unticking always clears
   * any existing stamp.
   */
  taskDoneStamp: boolean;
  /**
   * The folder the command line `privacynotes` saves into (Settings > CLI),
   * or null while that is off. A folder id that no longer exists reads as
   * off.
   */
  agentFolder: string | null;
  /**
   * Whether a typed pair such as `->` or `!=` turns into its symbol, in the
   * note body and the title field (`typedSymbols.ts`, #660). Synced like
   * editorMode, because it describes how somebody writes. Off by default.
   */
  typedSymbols: boolean;
  /** Render clickable links in formatted notes without changing the saved text or destinations. */
  showLinks: boolean;
  /**
   * Whether Connections lists link suggestions: notes on the same topic that
   * no link joins (`relatedNotes.ts`). Off, the Connections icon shows only
   * on notes with links, as before. Synced; on by default.
   */
  linkSuggestions: boolean;
  /**
   * Link suggestions the user marked "Not related": each a pair of note ids,
   * sorted and joined by "|" (`suggestionPairKey`). A union across devices,
   * so a dismissal anywhere holds everywhere.
   */
  dismissedSuggestions: string[];
  /**
   * Whether moving items to the trash asks first. On by default; the
   * confirm's "Don't ask again" box turns it off (#603).
   */
  confirmTrash: boolean;
  /**
   * Whether archiving items asks first. On by default; the confirm's
   * "Don't ask again" box turns it off (#713). Unarchive never asks.
   */
  confirmArchive: boolean;
  /**
   * Whether a login's leak check asks first, saying what is sent. On by
   * default; the window's "Don't ask again" box turns it off (#1158).
   */
  confirmLeakCheck: boolean;
  /**
   * Whether leak checks show at all: Check for leaks on a login, Check all
   * and the Leaked filter. On by default, and a check still runs only when
   * asked; off, the app never contacts the leak service (#1290).
   */
  leakChecks: boolean;
  /** The last check of every login for leaks, on every device; null before
   *  the first (`passwordLeaks.ts`). */
  leakResults: LeakResults | null;
  /**
   * Own storage step 3, S10 (a developer build only, decision 8; PR 7a, D5):
   * the person turned the dead man's switch on while the account's notes
   * were in its own storage. Only then does a device that sees the switch
   * fire empty the storage. It is sealed with the settings, so our server
   * cannot write it; turning the switch off clears it. The key is in the
   * settings only once that switch was turned on with the notes in the
   * storage: it is no default, so the settings of every other account are
   * what they were, and a blob without it reads as not armed.
   */
  dmsWipesStorage?: boolean;
  /**
   * Whether Spaces are on (Pro). On by default; off shows every item and
   * hides the switch.
   */
  spaces: boolean;
  /**
   * Per-slot configuration (`<slot>.on`, `<slot>.name`, `<slot>.icon`) for the
   * 6 fixed spaces (`personal`, `work`, `s1`-`s4`). Merged per register at
   * every sync point (`spaces.ts`).
   */
  spaceSlots: RegisterMap;
  /**
   * Legacy field - kept for sync compat but no longer used.
   * PIN-protect is always off on creation; users toggle per-item.
   */
  autoProtectLogins: boolean;
  /**
   * PBKDF2-hashed PIN salt (base64), synced across devices. `null`
   * means no PIN is set. Together with `pinHash`, this replaces the
   * old per-device localStorage PIN storage so the user has the same
   * PIN everywhere.
   */
  pinSalt: string | null;
  /**
   * PBKDF2-hashed PIN digest (base64). See `pinSalt`.
   */
  pinHash: string | null;
  /**
   * PBKDF2 iteration count used when hashing the PIN. Legacy PINs
   * used 100,000; new PINs use 600,000 (OWASP 2024 guidance). `null`
   * means legacy (100k). Stored so `verifyPin` knows which count to
   * use without trial-and-error.
   */
  pinIterations: number | null;
  /**
   * Active medications the user is currently taking. Pre-filled into
   * every journal entry's medication tracker. Configured inline during
   * journaling - not from the settings page.
   */
  medications: MedicationTemplate[];
  /**
   * Mood & wellness tracker settings: which trackers are enabled,
   * custom tracker definitions, archived medications, and safety
   * prompt preferences.
   */
  trackerSettings: TrackerSettings;
  /**
   * Auto-delete trashed notes older than this many days. Runs
   * client-side on app load (server can't see trashed status -
   * it's inside the encrypted payload). 0 = disabled. Default 30.
   * Hydration keeps only 0 or a whole number of 30 or more.
   */
  autoDeleteTrashDays: number;
  /**
   * @deprecated As of v0.103.5, biometric is purely device-local.
   * Kept for hydration compat with older settings blobs.
   * Nothing reads this field - use `hasBiometricCredential()` instead.
   */
  biometricEnabled: boolean;
  /**
   * Whether the full-app lock screen is enabled. Requires PIN or
   * biometric (or both) to be set up. When active, the phrase is
   * cryptographically wrapped at rest - no plaintext in storage.
   * A setting of each device, like `pinTimeoutMinutes`.
   */
  appLockEnabled: boolean;
  /**
   * PIN-wrapped phrase blob, synced across devices. Unlike biometric
   * wraps (hardware-bound), PIN wraps are pure crypto - same PIN +
   * same blob = same unwrap on any device. Stored as base64 strings.
   * `null` when no PIN wrap exists.
   */
  pinWrapSalt: string | null;
  pinWrapIV: string | null;
  pinWrapCiphertext: string | null;
  pinWrapIterations: number | null;
  /**
   * Carried in the blob, but inert: the palette lives in localStorage
   * (`theme.ts` owns every appearance axis and none of them reaches the
   * server), and no path writes a picked theme into this field or reads
   * one back out of it. It is still parsed and migrated so an older
   * client's stored value survives a round trip instead of being
   * dropped. Default 'default'.
   */
  colorTheme: ColorTheme;
  /**
   * Which layout notes render in: 'list' (narrow rows), 'grid'
   * (full-width tiles), or 'auto' (grid on wide screens, list on
   * narrow). Global across every view. The pick itself is stored per
   * device (`viewMode.ts`), because a phone and a desktop want different
   * layouts; this synced value is only read as the start value for a
   * device that never picked, and nothing in the app writes it.
   * Default 'list' so new accounts land on the familiar list + editor
   * layout; an explicit Auto/Grid toggle switches away from it.
   */
  viewMode: 'auto' | 'list' | 'grid';
  /**
   * Views the user switched off in the sidebar's Views list.
   *
   * Stores the REMOVALS, never the keepers: a kept-list written today
   * would not contain a pillar added next year, so that pillar would be
   * invisible on every existing account while the code looked correct.
   * 'home' is never in here - All cannot be hidden.
   */
  hiddenViews: View[];
  /**
   * Sections behind the PIN gate, from the row menu in the sidebar. A
   * client-only organizational flag, as `pinProtected` on a note. Members a
   * build cannot protect are ignored at render, never dropped.
   */
  protectedViews: View[];
  /**
   * The order of the sidebar rows, as the person set it (GitHub #621). Empty
   * is the stock order. A view it does not name keeps its stock place
   * (`orderViews` in viewRows.ts), so a pillar added later still shows.
   */
  viewOrder: View[];
  /**
   * Views whose items the user switched off in the All list. Same shape
   * and same reasoning as hiddenViews, and deliberately a separate
   * setting: hiding the Vault row and keeping logins out of All are two
   * different wishes. Applies to the mixed lists only (All, plus the tag
   * and folder views, which are All with a filter on top); a single-type
   * pillar never filters itself.
   */
  hiddenInAll: View[];
  /**
   * Whether the All list, and the tag and folder views built on it, also
   * hold archived items. The one All switch stored as ON rather than as a
   * removal: archived items are out of All by default, and a removal list
   * could only express the opposite default.
   */
  archivedInAll: boolean;
  /**
   * Whether an open folder lists the items of its subfolders too. One switch
   * for every folder and every section, because the folder filter scopes all
   * of them at once. Off lists the direct members only.
   */
  includeSubfolders: boolean;
  /**
   * The view the app opens on at a cold start. 'home' is the All list,
   * which is what the app has always done and stays the default.
   *
   * Synced rather than device-local, and that is not only for consistency
   * with the two settings above: this value is validated against
   * hiddenViews, which syncs. A device-local choice coupled to a synced
   * hidden list leaves a repair no code path can perform - hide a view on
   * one device, and another device's stored start view is invalid with
   * nothing able to reach it.
   */
  startView: View;
  /**
   * Default editor mode for note bodies: 'formatted' (the live rich
   * editor) or 'markdown' (a plain markdown textarea). Synced like
   * viewMode so the choice follows the user across devices. The
   * per-note "Show markdown" link overrides this for the selected note
   * only, for the current session - it never writes this value.
   */
  editorMode: 'formatted' | 'markdown';
  /**
   * The gap between two paragraphs in a note body: 'compact' (none, so
   * Enter costs the same line as Shift+Enter), 'tight' (no gap and closer
   * lines) or 'normal'. Synced like
   * editorMode, because it describes how somebody writes rather than the
   * screen they write on, and a note typed on a phone is read on a
   * laptop. A blob with no value means compact, so every account lands
   * there until somebody changes it.
   * GitHub #255.
   */
  lineSpacing: LineSpacing;
  /**
   * How a numbered list inside a numbered list counts: 'flat' (1, 1, 1) or
   * 'outline' (1.1, 1.1.1). Display only: the Markdown keeps plain `1.`
   * items. Synced like lineSpacing, so a note counts the same everywhere.
   * GitHub #689. Spec: theme.ts (Nested numbers axis)
   */
  nestedNumbers: NestedNumbers;
  /**
   * Page numbers in Full screen, the editor footer, and print/HTML export
   * (GitHub #944). Synced like lineSpacing and nestedNumbers so printed
   * output and reading view stay consistent across devices.
   */
  pageNumbers: PageNumbersSetting;
  /**
   * Date shape new journal entry titles are born with. Synced like
   * viewMode: someone who prefers ISO dates prefers them on every
   * device. Only new entries are affected - existing titles are free
   * text the user may already have edited, so nothing rewrites them.
   * GitHub #200.
   */
  journalTitleFormat: JournalTitleFormat;
  /**
   * Optional text appended after the date, e.g. "Journal". Empty by
   * default so the title stays just the date, as it always has.
   */
  journalTitleSuffix: string;
  /**
   * The order of day, month and year in every date the app shows: 'auto'
   * follows the app language plus the device region, so it resolves on each
   * device. Synced, as a top-level key of its own, so an older client copies
   * it through. Anything else reads as 'auto'. GitHub #251.
   */
  dateOrder: DateOrder;
  /** 24-hour or 12-hour clock; 'auto' follows the device, as `dateOrder` does. */
  clock: Clock;
  /** The first day of the week in every calendar; 'auto' follows the app
   *  language, as `dateOrder` does. GitHub #621. */
  weekStart: WeekStart;
  /** Distance, elevation, speed, pace and temperature units for tracks & maps. Default metric. */
  measurementUnits: MeasurementUnits;
  /**
   * A custom pattern for new journal titles, from Day.js token names
   * (`formatPattern` in intlFormat.ts). Empty by default. A non-empty pattern
   * is the active choice over the preset and takes no suffix; picking a preset
   * clears it. A new key rather than a new `journalTitleFormat` value, which
   * an older client would revert. GitHub #200.
   */
  journalTitlePattern: string;
  /**
   * The item types a new one of is titled with the date (Settings > Date
   * titles): journal entries alone by default. Unknown members are kept, as
   * in `viewOrder`, so an older client never drops a newer type. GitHub #1262.
   * New items of other types can take a date title.
   */
  dateTitleTypes: DateTitleType[];
  /**
   * Pro: folder definitions for the sidebar Folders tree. Small array,
   * nests to any depth; notes point at an entry via their encrypted
   * `folderId`. Merged across devices by id rather than replaced wholesale,
   * so a device holding an older copy cannot remove a folder another device
   * has - see `mergeFolderTrees` in folders.ts, and `foldersDeleted` below,
   * which is what lets a real deletion still travel.
   */
  folders: FolderDef[];
  /**
   * Folders the user deleted, as tombstones. Separate from `folders` on
   * purpose: every surface that draws the tree reads `folders` and would
   * otherwise each need its own filter, and one that forgot would show a
   * folder its owner deleted. Pruned in `validateFolderTombstones`.
   */
  foldersDeleted: FolderTombstone[];
  /**
   * Pro: the look of each folder and tag, an icon and a color, keyed
   * `f:<folder id>` or `t:<tag>`. A map of registers that merges per value at
   * every sync point, beside the folder tree rather than inside it - see
   * itemStyles.ts for why.
   */
  itemStyles: ItemStyles;
  /**
   * The names a person gave their registered devices, by device id. Merged
   * per device at every sync point, like the looks - see deviceLabels.ts.
   */
  deviceLabels: DeviceLabels;
  /**
   * The browser extension's logins key and each extension's browser half,
   * wrapped under a key derived from the content key; never plain. Merged
   * per entry at every sync point - see extensionKeys.ts.
   */
  extensionKeys: ExtensionKeys;
  /**
   * Pro: the color themes a person made, one theme code per id. Merged per
   * theme at every sync point; which theme a device shows stays on the
   * device. See customThemes.ts.
   */
  customThemes: CustomThemes;
  /**
   * Pro: user-uploaded custom icons (48x48 px, <= 5 KB each, max 48), stored
   * as validated raster data URLs keyed by 12-char id and referenced via
   * `custom:<id>` in `itemStyles`. Merged per icon at every sync point, like
   * `customThemes`. See customIcons.ts.
   */
  customIcons: CustomIcons;
  /**
   * Pro: user-uploaded custom sidebar app icons (64x64 px, <= 5 KB each, 1 per
   * custom theme), keyed by theme id. Merged per theme at every sync point,
   * using the same register map and data URL validator as `customIcons`.
   */
  themeIcons: CustomIcons;
  /**
   * Named saved Graph workspace views (filters, search, focus, color mode,
   * collapse, spread). Merged per view at every sync point, like `customThemes`,
   * so names and search queries stay encrypted and follow across devices.
   */
  graphViews: GraphViews;
  /**
   * Named list searches (Smart Views): a name, a query and the pillar each
   * opens. Merged per view at every sync point like `graphViews`, and sealed
   * at rest, so names and queries never sit in plaintext storage.
   */
  smartViews: SmartViews;
  /**
   * Custom "time until" and "time since" date counters (GitHub #815): merged
   * per counter at every sync point and sealed at rest like `smartViews`.
   */
  dateCounters: DateCounters;
  /**
   * The calendars a person subscribes to (#619), one address per feed id.
   * Merged per feed at every sync point; sealed in the device cache, since
   * a private calendar address is a secret. Each device downloads them
   * itself. See calendarFeeds.ts.
   */
  calendarFeeds: CalendarFeeds;
  /**
   * Pro: the format bar a person arranged, as one stamped register, merged at
   * every sync point like the looks. Empty or reset is the stock bar.
   */
  formatBar: FormatBarSetting;
  /**
   * The widgets on Home, their order and sizes, as one stamped register,
   * merged at every sync point like the format bar. Empty or reset is the
   * stock layout. Sealed at rest: it names tags.
   */
  dashboard: DashboardSetting;
  /**
   * Item ids pinned to the start of the tab strip, in order, as one stamped
   * register, merged at every sync point like the format bar and Home layout.
   * Unpinned open tabs stay per device.
   */
  pinnedTabs: PinnedTabsSetting;
  /**
   * Default template id per target type (`note`, `task`, `journal`, `event`),
   * synced as a stamped register map merged at every sync point.
   */
  defaultTemplates: DefaultTemplatesSetting;
  /**
   * Whether a note takes its folder or tag color as its background: the open
   * note, its list row and its grid tile. One switch for all notes, synced
   * like the theme.
   */
  tintNotes: boolean;
  /**
   * How strongly a note shows its color: as a background, or only on its
   * icon. A field of its own beside `tintNotes`, which keeps its meaning for
   * older clients; the Appearance control writes both.
   */
  noteColorStyle: NoteColorStyle;
  /**
   * How the folder tree orders siblings. Synced, unlike the tag sort and
   * unlike which folders are open: 'custom' displays the order the user
   * dragged the folders into, that order lives in `FolderDef.order` above
   * and therefore syncs, and a device that did not know to ask for Custom
   * would show an alphabetical list instead of the arrangement its owner
   * built.
   */
  folderSort: { field: FolderSortField; dir: FolderSortDir };
  /**
   * Which axis the sidebar browse section shows: the tag list or the
   * Pro folder tree. Synced like viewMode. Free accounts are pinned
   * to 'tags' in the UI but the value is preserved so it re-applies
   * on upgrade.
   */
  sidebarBrowse: 'tags' | 'folders';
  /** Only createNote advances milestones across all pillars, so imports never
   *  trigger them. Merge and save keep the larger value even with stale React state. */
  notesCreated: number;
  /** Calendar dates only. Before `since`, other devices can contribute their locally counted history. */
  writingDays: { since: string; dates: string[] } | null;
  /** Union across devices so a milestone or rating prompt fires once per account. */
  milestonesSeen: string[];
  /**
   * When this account first ran the app, ISO timestamp. Stamped on first
   * run when absent, so accounts that predate the field get stamped the
   * next time they open the app rather than reading as ancient.
   *
   * This is NOT stats.ageDays, which derives from the oldest note and so
   * reports ~2400 days for a one-day-old account that imported a 2019
   * archive. Merges keep the OLDER value (mirror image of notesCreated):
   * two devices stamping independently must settle on the first one.
   */
  firstSeenAt: string | null;
  /**
   * When this account first opened v1.0+, ISO timestamp. Oldest-wins like
   * `firstSeenAt`. Used to schedule a single post-1.0 rating ask for existing
   * accounts once they have used 1.0 for 7+ days and written on 3+ days.
   */
  launchFirstSeenAt: string | null;
  /**
   * Whether the user ever opened a link from the rating modal. Once true
   * the app never asks again - they did the thing we asked for, and a
   * second ask reads as nagging. Never flipped back to false.
   */
  ratingDone: boolean;
  /**
   * Whether the user closed the import offer that the list panes show. One
   * dismissal hides it in every pillar and on every device, and it never
   * comes back.
   */
  importPromptDismissed: boolean;
  /**
   * Whether the user closed the browser extension tip in the Web clipper
   * window. Like the import offer: one dismissal, every device, for good.
   */
  clipperHintDismissed: boolean;
  /**
   * Settings › Date & Time › Calendar: the alert a new alert list starts with for a timed
   * item (minutes before), an all-day item and a birthday (days before, at a
   * time), null for none; the week numbers column; the hours the hour grid
   * opens on; and whether a reminder shows the item's title.
   */
  calendar: CalendarSettings;
  /** The check-in card and the check-in rows. */
  checkIn: CheckInSettings;
  /**
   * The person's own factors, the parts of a day the Factors pill offers.
   * Top-level and merged by id with tombstones, because an older app keeps an
   * unknown top-level key and drops an unknown key inside `trackerSettings`.
   */
  factors: FactorDef[];
  /**
   * The person's own habit questions, beside the built-in ones. Top-level and
   * merged by id with tombstones, like `factors`.
   */
  customHabits: CustomHabitDef[];
  /**
   * Freshness counter, and the one field the server cannot forge. It lives
   * INSIDE the encrypted blob, so a server that keeps an old ciphertext and
   * restamps its `updated_at` cannot raise it: rewriting the number means
   * encrypting, and it holds no key. Every local save increases it, and a
   * pulled blob whose number is LOWER than the one this device already holds
   * is a rollback and is refused.
   *
   * Equality is accepted, deliberately. A client that shipped before this
   * field round-trips it without increasing it (hydrate copies unknown keys
   * through, which is what makes this need no migration), so refusing equality
   * would make every save from such a client invisible. Once the release floor
   * has passed the last client that does not increase it, equality could be
   * refused too, and until then a rollback of exactly one step is what this
   * does not catch.
   *
   */
  settingsRev: number;
  /**
   * The two app-wide image switches. Space saver fits a new image inside
   * the ceiling in imageProcessing.ts and re-encodes it; metadata removal
   * drops EXIF and every other metadata block. Both apply to new images
   * only: nothing rewrites a blob that is already stored.
   */
  imageSpaceSaver: ImageSwitch;
  imageSpaceSaverLevel: SpaceSaverLevel;
  imageStripMetadata: ImageSwitch;
  /**
   * Read GPS coordinates on-device before stripping EXIF so geotagged photos
   * can offer to pin the note on the Places map while saved images stay scrubbed.
   */
  imagePhotoLocation: ImageSwitch;
  /**
   * Keep contact photos small: a contact photo fits inside the ceiling in
   * imageProcessing.ts whatever the two switches above say. Off, it follows
   * them like any other image. Read by the contacts photo path.
   */
  imageContactCeiling: ImageSwitch;
  /**
   * Password generator preferences: length, character set toggles,
   * and exact counts for numbers/symbols. Synced so the user's
   * preferred password shape follows them across devices.
   */
  pwGen: PwGen;
  /**
   * The country the next new persona starts on: the last one chosen, as a
   * two-letter code, `''` until one is. Sealed and synced like the rest of
   * the blob, so it follows the account to each device.
   */
  personaCountry: string;
};

/** How a checklist responds when an item is checked or unchecked. */
export type CheckedTaskBehavior = 'keep' | 'sink' | 'group';

/** Resolve the synced `sinkCheckedTasks` + `groupCheckedTasks` pair into the
 *  three-way behavior. `!sinkCheckedTasks` always wins so turning the switch
 *  off on an older client keeps items in place on newer clients too. */
export function checkedTaskBehavior(
  sinkCheckedTasks: boolean,
  groupCheckedTasks: boolean,
): CheckedTaskBehavior {
  if (!sinkCheckedTasks) return 'keep';
  return groupCheckedTasks ? 'group' : 'sink';
}

export function defaultSettings(): UserSettings {
  return {
    favoriteTags: [],
    dismissedAnnouncements: [],
    welcomeNoteSeeded: false,
    importHintDismissed: false,
    pinTimeoutMinutes: 5,
    appLockTimeoutMinutes: 5,
    listPrefs: DEFAULT_LIST_PREFS_STORE,
    scopedListPrefs: {},
    tasksShowDone: false,
    sinkCheckedTasks: true,
    groupCheckedTasks: false,
    taskConfetti: true,
    taskCheckboxEffects: ['random'],
    checkedTaskStyle: 'fade-strike',
    taskDoneStamp: true,
    agentFolder: null,
    typedSymbols: false,
    showLinks: true,
    linkSuggestions: true,
    dismissedSuggestions: [],
    confirmTrash: true,
    confirmArchive: true,
    confirmLeakCheck: true,
    leakChecks: true,
    leakResults: null,
    spaces: true,
    spaceSlots: {},
    autoProtectLogins: false,
    pinSalt: null,
    pinHash: null,
    pinIterations: null,
    medications: [],
    trackerSettings: defaultTrackerSettings(),
    autoDeleteTrashDays: 30,
    biometricEnabled: false,
    appLockEnabled: false,
    pinWrapSalt: null,
    pinWrapIV: null,
    pinWrapCiphertext: null,
    pinWrapIterations: null,
    colorTheme: 'default',
    viewMode: 'list',
    hiddenViews: [],
    protectedViews: [],
    viewOrder: [],
    hiddenInAll: [],
    archivedInAll: false,
    includeSubfolders: false,
    startView: 'home',
    editorMode: 'formatted',
    lineSpacing: 'compact',
    nestedNumbers: 'flat',
    pageNumbers: defaultPageNumbers(),
    journalTitleFormat: 'long',
    journalTitleSuffix: '',
    dateOrder: 'auto',
    clock: 'auto',
    weekStart: 'auto',
    measurementUnits: 'metric',
    journalTitlePattern: '',
    dateTitleTypes: ['journal'],
    folders: [],
    foldersDeleted: [],
    itemStyles: {},
    deviceLabels: {},
    extensionKeys: {},
    customThemes: {},
    customIcons: {},
    themeIcons: {},
    graphViews: {},
    smartViews: {},
    dateCounters: {},
    calendarFeeds: {},
    formatBar: {},
    dashboard: {},
    pinnedTabs: {},
    defaultTemplates: {},
    tintNotes: true,
    noteColorStyle: 'accent',
    folderSort: { field: 'name', dir: 'asc' },
    sidebarBrowse: 'tags',
    imageSpaceSaver: 'on',
    imageSpaceSaverLevel: 'standard',
    imageStripMetadata: 'on',
    imagePhotoLocation: 'on',
    imageContactCeiling: 'on',
    notesCreated: 0,
    writingDays: null,
    milestonesSeen: [],
    firstSeenAt: null,
    launchFirstSeenAt: null,
    ratingDone: false,
    importPromptDismissed: false,
    clipperHintDismissed: false,
    calendar: defaultCalendarSettings(),
    checkIn: defaultCheckInSettings(),
    factors: [],
    customHabits: [],
    settingsRev: 0,
    pwGen: defaultPwGen(),
    personaCountry: '',
  };
}

/**
 * Flip one view's membership in one of the two hidden lists.
 *
 * Two surfaces write these: the rail's own menus (the eye on the Content
 * caption, the funnel on the All row) and the Sidebar table in Appearance.
 * Same field, shown twice, so the flip lives here rather than in either one.
 * Single toggle shared by every write surface, never duplicated.
 */
export function toggleHiddenView(
  prev: UserSettings,
  field: 'hiddenViews' | 'hiddenInAll',
  key: View,
): UserSettings {
  // Archive's All switch is its own field; see archivedInAll.
  if (field === 'hiddenInAll' && key === 'archive') {
    return { ...prev, archivedInAll: !prev.archivedInAll };
  }
  const list = prev[field];
  return {
    ...prev,
    [field]: list.includes(key) ? list.filter((v) => v !== key) : [...list, key],
  };
}

/** Whether the All list holds a view's items: the checkbox state. */
export function isShownInAll(s: Pick<UserSettings, 'hiddenInAll' | 'archivedInAll'>, key: View): boolean {
  return key === 'archive' ? s.archivedInAll : !s.hiddenInAll.includes(key);
}

// A pull can land while a PIN derivation or biometric prompt is open.
// The hash, iterations and wrap form one change. Each lock switch stands alone.
export const PIN_GROUP = [
  'pinSalt',
  'pinHash',
  'pinIterations',
  'pinWrapSalt',
  'pinWrapIV',
  'pinWrapCiphertext',
  'pinWrapIterations',
] as const;

export const CREDENTIAL_FIELDS = [
  ...PIN_GROUP,
  'appLockEnabled',
  'biometricEnabled',
] as const;

export function changedCredentials(base: UserSettings, next: UserSettings) {
  const pinChanged = PIN_GROUP.some((key) => next[key] !== base[key]);
  return CREDENTIAL_FIELDS.filter((key) =>
    key === 'appLockEnabled' || key === 'biometricEnabled' ? next[key] !== base[key] : pinChanged);
}

export function withCredentialChanges(
  prev: UserSettings,
  base: UserSettings,
  next: UserSettings,
): UserSettings {
  const picked: Partial<UserSettings> = {};
  for (const key of changedCredentials(base, next)) {
    (picked as Record<string, unknown>)[key] = next[key];
  }
  return { ...prev, ...picked };
}
