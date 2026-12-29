/**
 * Notes-list display preferences, pure store helpers: sort order and which
 * row metadata shows, as a Global default plus per-pillar overrides. Views
 * with no pillar of their own (trash, starred) resolve against Global. No
 * localStorage or events: `UserSettings` owns the store so prefs sync.
 */

export type SortField = 'modified' | 'created' | 'title' | 'size';
export type TaskSort = 'due' | 'edited' | 'manual';
type SortDir = 'asc' | 'desc';
/**
 * How a list groups its rows: decoupled from `sortField` so `groupBy` chooses
 * the foldable buckets and `sortField` + `sortDir` sorts items inside each
 * bucket (including when sorted by Size).
 */
export type GroupBy = 'none' | 'date' | 'letter' | 'type' | 'folder' | 'site';

export type ListPrefs = {
  sortField: SortField;
  sortDir: SortDir;
  // One scalar per task view lets older clients carry the choices through unknownScalars.
  [key: `taskSort:${string}`]: TaskSort | undefined;
  /**
   * Whether a row carries its preview line - the note's first words, a
   * bookmark's URL, a login's username. Default true, but three pillars
   * start it off; see PILLAR_DEFAULTS.
   */
  showPreview: boolean;
  /**
   * Whether the preview runs over several lines of the note instead of one:
   * a list of short notes can then be read without opening them. Only takes
   * effect while `showPreview` is on, and the menu hides it otherwise.
   * Default false.
   */
  longPreview: boolean;
  /**
   * Whether a row and a tile show the note's cover (`noteCover.ts`). Default
   * true: a cover is set on purpose, one note at a time, and a note without
   * one looks as it did. Named "Cover" in the interface.
   */
  showCover: boolean;
  /**
   * How the cover shows. False: a wash behind the end of the row, which keeps
   * every row its height. True: a picture across the top of the row or tile.
   * Only takes effect while `showCover` is on, and the menu hides it
   * otherwise. Default false. Named "Large cover" in the interface.
   */
  largeCover: boolean;
  /**
   * Whether a row carries its date. Default true, off in the pillars whose
   * rows say it already; see PILLAR_DEFAULTS.
   */
  showDate: boolean;
  /**
   * Whether a row carries its time of day beside the date (or on its own when
   * `showDate` is off). Default false. Named "Time" in the interface.
   */
  showTime: boolean;
  /**
   * Whether a row carries the file size its pillar prints on every row (Files,
   * Markdown folder). Default true. The size shown BECAUSE the list is sorted
   * by size answers the sort, not this switch, so it is never hidden.
   */
  showSize: boolean;
  /**
   * Whether a row shows its folder chip and its tag chips. Default true:
   * both are the browse axis a free account has, so a new user who tags or
   * files a note sees the chip on the row without finding the pref first.
   * Named "Show folder & tags" in the interface.
   */
  showTags: boolean;
  /**
   * The Icon switch controls all icons before titles where offered. Notes
   * and Journals always keep assigned icons. Default true.
   */
  showIcon: boolean;
  /** Journals only, independent of the calendar's mood colors. */
  showMood: boolean;
  /**
   * Whether a row carries its status icons (pinned, protected, read-only,
   * archived, file, picture and reminder counts). A warning (not backed up, on
   * this device only) is not one and always shows. Default true.
   */
  showStatus: boolean;
  /**
   * Whether list rows draw a hairline divider between items (off by default
   * under the calm look; section 223). Named "Divider" in the interface.
   */
  showDividers: boolean;
  /**
   * Whether notes marked "Read-only" (locked) appear in the
   * list. Turn off to hide them entirely - handy if you use locks
   * on reference material you rarely open. Default true.
   */
  showLocked: boolean;
  /**
   * Whether PIN-protected notes appear in the list. Independent of
   * unlock state: turning this off hides the "Protected note"
   * placeholder rows too. Default true.
   */
  showProtected: boolean;
  /**
   * Bookmarks pillar only: mix in read-only rows derived from URLs found
   * inside note bodies. Computed locally, never stored. Off in Global, on
   * from the start in the bookmarks pillar (PILLAR_DEFAULTS).
   */
  showNoteLinks: boolean;
  /**
   * Tasks pillar only: list the notes that merely carry a checkbox line
   * alongside the task lists made in the pillar itself. Off leaves only the
   * notes typed 'task', so a recipe or a packing list stays out of the way.
   */
  showNoteTasks: boolean;
  /**
   * Whether the list draws group headers. Kept in sync with `groupBy`
   * (`groupBy !== 'none'`) so older clients still see groups on/off while
   * carrying `groupBy` through `unknownScalars`.
   */
  showGroups: boolean;
  /**
   * Which grouping mode is active. Default `'none'`. Views that do not offer a
   * stored mode (e.g. `'type'` in a single-type view) fall back to `'none'`.
   */
  groupBy: GroupBy;
};

/**
 * A "pillar" is a note-type bucket the user can configure
 * independently. 'global' is the fallback applied to views that have
 * no override.
 */
import type { View } from './views';
import type { ViewMode } from './viewMode';

export type Pillar = 'global' | 'notes' | 'tasks' | 'journal' | 'vault' | 'files' | 'bookmarks' | 'contacts';

/**
 * The full prefs document: a global default plus optional per-pillar
 * overrides. A missing pillar key means "inherit Global."
 */
export type ListPrefsStore = {
  global: ListPrefs;
  notes?: ListPrefs;
  tasks?: ListPrefs;
  journal?: ListPrefs;
  vault?: ListPrefs;
  files?: ListPrefs;
  bookmarks?: ListPrefs;
  contacts?: ListPrefs;
};

/** One folder's or tag's own list settings: the prefs and the layout. */
export type ScopedListPrefs = { prefs: ListPrefs; layout: ViewMode };

/**
 * Folders and tags with their own sort and layout, keyed `folder:<id>` or
 * `tag:<name>` (`prefsScopeOf`). Top level in `UserSettings`, not inside
 * `listPrefs`: an older client rebuilds that from known keys and drops it.
 */
export type ScopedListPrefsStore = Record<string, ScopedListPrefs>;

/**
 * The scope the open list remembers its settings under: one folder or one
 * tag, never both at once (no rule for which would win is obvious), and never
 * the "untagged" filter. Null when the list follows Global.
 */
export function prefsScopeOf(folderId: string | null, tag: string | null): string | null {
  const realTag = tag && tag !== '__untagged__' ? tag : null;
  if (folderId && realTag) return null;
  if (folderId) return `folder:${folderId}`;
  if (realTag) return `tag:${realTag}`;
  return null;
}

const DEFAULT_PREFS: ListPrefs = {
  sortField: 'modified',
  sortDir: 'desc',
  showPreview: true,
  longPreview: false,
  showCover: true,
  largeCover: false,
  showDate: true,
  showTime: false,
  showSize: true,
  showTags: true,
  showIcon: true,
  showMood: false,
  showStatus: true,
  showDividers: false,
  showLocked: true,
  showProtected: true,
  showNoteLinks: false,
  showNoteTasks: true,
  showGroups: false,
  groupBy: 'none',
};

export const DEFAULT_STORE: ListPrefsStore = {
  global: { ...DEFAULT_PREFS },
};

/**
 * Starting positions laid over Global for a pillar never edited: not an
 * override (no stored copy), so unnamed keys follow Global until the first edit
 * writes one. A delta, not a seeded entry, so existing accounts need no migration.
 */
const PILLAR_DEFAULTS: Partial<Record<Pillar, Partial<ListPrefs>>> = {
  // The address IS the bookmark, so the URL line stays; the date is noise, tags
  // and folders live in the filter chips, and links found in notes are the point.
  bookmarks: { showDate: false, showTags: false, showNoteLinks: true },
  // Contacts: a person's row says who they are and how to reach them; the
  // date of the last edit is noise there. Sort stays the global default
  // (date modified), by decision, and A to Z is one click away.
  contacts: { showDate: false },
  // The row always carries its size; the preview line only names the type again.
  files: { showPreview: false, showDate: false },
  // The title IS the date (`journalTitle`); entries line up by the day each is
  // for, which the `created` sort reads here.
  journal: { showDate: false, sortField: 'created' },
  // A login's second line is its username, so the preview stays on, unlike bookmarks.
  // Notes and Tasks have no entry: a preview line tells two untitled notes apart.
  vault: { showDate: false },
};

/* ────────────────────────────────────────────────────────────────
 * Hydration - validate untrusted input (from a stored settings blob
 * or an older client schema) into a well-formed store.
 * ──────────────────────────────────────────────────────────────── */

/** The keys of `obj` this build does not know, with plain values, so a key a
 *  newer client added survives this client's next save instead of reverting
 *  to its default everywhere (the carry of DAT-B-1). */
function unknownScalars(obj: object, known: object): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype' || k in known) continue;
    if (k.startsWith('taskSort:') && v !== 'due' && v !== 'edited' && v !== 'manual') continue;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[k] = v;
  }
  return out;
}

function hydratePrefs(raw: unknown): ListPrefs {
  const base: ListPrefs = { ...DEFAULT_PREFS };
  if (!raw || typeof raw !== 'object') return base;
  Object.assign(base, unknownScalars(raw, DEFAULT_PREFS));
  const obj = raw as Partial<ListPrefs>;
  if (
    obj.sortField === 'modified' ||
    obj.sortField === 'created' ||
    obj.sortField === 'title' ||
    obj.sortField === 'size'
  ) {
    base.sortField = obj.sortField;
  }
  if (obj.sortDir === 'asc' || obj.sortDir === 'desc') {
    base.sortDir = obj.sortDir;
  }
  if (typeof obj.showPreview === 'boolean') base.showPreview = obj.showPreview;
  if (typeof obj.longPreview === 'boolean') base.longPreview = obj.longPreview;
  if (typeof obj.showCover === 'boolean') base.showCover = obj.showCover;
  if (typeof obj.largeCover === 'boolean') base.largeCover = obj.largeCover;
  if (typeof obj.showDate === 'boolean') base.showDate = obj.showDate;
  if (typeof obj.showTime === 'boolean') base.showTime = obj.showTime;
  if (typeof obj.showSize === 'boolean') base.showSize = obj.showSize;
  if (typeof obj.showTags === 'boolean') base.showTags = obj.showTags;
  if (typeof obj.showIcon === 'boolean') base.showIcon = obj.showIcon;
  if (typeof obj.showMood === 'boolean') base.showMood = obj.showMood;
  if (typeof obj.showStatus === 'boolean') base.showStatus = obj.showStatus;
  if (typeof obj.showDividers === 'boolean') base.showDividers = obj.showDividers;
  if (typeof obj.showLocked === 'boolean') base.showLocked = obj.showLocked;
  if (typeof obj.showProtected === 'boolean') base.showProtected = obj.showProtected;
  if (typeof obj.showNoteLinks === 'boolean') base.showNoteLinks = obj.showNoteLinks;
  if (typeof obj.showNoteTasks === 'boolean') base.showNoteTasks = obj.showNoteTasks;
  if (typeof obj.showGroups === 'boolean') base.showGroups = obj.showGroups;
  // Backward/forward compat between legacy `showGroups` and `groupBy`:
  // - An older client that turns `showGroups` off leaves `groupBy` carried via
  //   `unknownScalars`; honor `showGroups === false` as turning groups off.
  // - A legacy blob with `showGroups: true` and no `groupBy` (or legacy `'sort'`)
  //   maps to `'letter'` under title sort and `'date'` otherwise.
  const rawGroupBy = obj.groupBy as string | undefined;
  if (obj.showGroups === false) {
    base.groupBy = 'none';
    base.showGroups = false;
  } else if (
    rawGroupBy === 'none' ||
    rawGroupBy === 'date' ||
    rawGroupBy === 'letter' ||
    rawGroupBy === 'type' ||
    rawGroupBy === 'folder' ||
    rawGroupBy === 'site'
  ) {
    base.groupBy = rawGroupBy;
    base.showGroups = rawGroupBy !== 'none';
  } else if (rawGroupBy === 'sort' || base.showGroups) {
    base.groupBy = base.sortField === 'title' ? 'letter' : 'date';
    base.showGroups = true;
  }
  return base;
}

/**
 * Effective grouping mode from a `ListPrefs` value. Handles callers that
 * construct `{ ...DEFAULT_STORE.global, showGroups: true }` without also
 * setting `groupBy`.
 */
export function resolveGroupBy(prefs: Pick<ListPrefs, 'sortField' | 'showGroups' | 'groupBy'>): GroupBy {
  if (prefs.groupBy !== 'none') return prefs.groupBy;
  if (prefs.showGroups) return prefs.sortField === 'title' ? 'letter' : 'date';
  return 'none';
}

/** A scope key: `folder:` or `tag:` and a name of bounded length. */
function isScopeKey(id: string): boolean {
  return id.length <= 300 && /^(folder|tag):./.test(id);
}

export function hydrateScopedListPrefs(raw: unknown): ScopedListPrefsStore {
  const out: ScopedListPrefsStore = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw)) {
    if (!isScopeKey(id) || !v || typeof v !== 'object') continue;
    const entry = v as { prefs?: unknown; layout?: unknown };
    const layout = entry.layout === 'list' || entry.layout === 'grid' || entry.layout === 'auto' ? entry.layout : 'auto';
    out[id] = { prefs: hydratePrefs(entry.prefs), layout };
  }
  return out;
}

export function hydrateListPrefsStore(raw: unknown): ListPrefsStore {
  const base: ListPrefsStore = { global: { ...DEFAULT_PREFS } };
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<ListPrefsStore>;
  if (obj.global !== undefined) base.global = hydratePrefs(obj.global);
  if (obj.notes !== undefined) base.notes = hydratePrefs(obj.notes);
  if (obj.tasks !== undefined) base.tasks = hydratePrefs(obj.tasks);
  if (obj.journal !== undefined) base.journal = hydratePrefs(obj.journal);
  if (obj.vault !== undefined) base.vault = hydratePrefs(obj.vault);
  if (obj.files !== undefined) base.files = hydratePrefs(obj.files);
  if (obj.bookmarks !== undefined) base.bookmarks = hydratePrefs(obj.bookmarks);
  if (obj.contacts !== undefined) base.contacts = hydratePrefs(obj.contacts);
  // Migrate legacy 'logins' key to 'vault'.
  if (!obj.vault && (obj as Record<string, unknown>).logins !== undefined) {
    base.vault = hydratePrefs((obj as Record<string, unknown>).logins);
  }
  return base;
}

/* ────────────────────────────────────────────────────────────────
 * Pure store operations - every mutator returns a new store so
 * callers can pipe the result into React state without worrying
 * about shared references.
 * ──────────────────────────────────────────────────────────────── */

/**
 * The effective prefs for a pillar: its own copy, else Global with the
 * pillar's starting delta over it. The delta branch builds a NEW object every
 * call, so a caller using it in a dependency array must memoize it (NotesView
 * does), or the whole library re-sorts and re-filters every render.
 */
export function resolvePrefs(
  store: ListPrefsStore,
  pillar: Pillar
): ListPrefs {
  if (pillar === 'global') return store.global;
  const own = store[pillar];
  if (own) return own;
  const delta = PILLAR_DEFAULTS[pillar];
  return delta ? { ...store.global, ...delta } : store.global;
}

/** Write prefs for the given pillar and return a new store. */
export function setPillarPrefs(
  store: ListPrefsStore,
  pillar: Pillar,
  prefs: ListPrefs
): ListPrefsStore {
  if (pillar === 'global') return { ...store, global: prefs };
  return { ...store, [pillar]: prefs };
}

/** The scope's own settings, or null when it follows Global. */
export function scopedPrefs(store: ScopedListPrefsStore, scope: string | null): ScopedListPrefs | null {
  if (!scope) return null;
  return Object.prototype.hasOwnProperty.call(store, scope) ? store[scope]! : null;
}

/** Give a scope its own settings (an entry), or drop them (null). */
export function setScopedPrefs(
  store: ScopedListPrefsStore,
  scope: string,
  entry: ScopedListPrefs | null
): ScopedListPrefsStore {
  const next = { ...store };
  if (entry) next[scope] = entry;
  else delete next[scope];
  return next;
}

/** Drop the entries of folders and tags that no longer exist. The same store
 *  comes back when nothing is dropped. */
export function pruneScopedPrefs(store: ScopedListPrefsStore, live: (scope: string) => boolean): ScopedListPrefsStore {
  const dead = Object.keys(store).filter((id) => !live(id));
  if (!dead.length) return store;
  const next = { ...store };
  for (const id of dead) delete next[id];
  return next;
}

/* ────────────────────────────────────────────────────────────────
 * View → pillar mapping
 * ──────────────────────────────────────────────────────────────── */

/**
 * Map the app's `view` to a pillar; views with no pillar ('trash', 'starred',
 * 'archive', 'markdown') map to 'global' and never own an override. A pane must
 * answer this like the `pillar` it hands `ListPrefsPopover`, or its menu writes
 * one copy while the list reads another. Takes `View`, not a local union copy.
 */
export function viewToPillar(view: View): Pillar {
  if (view === 'all') return 'global';
  if (view === 'journal') return 'journal';
  if (view === 'tasks') return 'tasks';
  if (view === 'vault') return 'vault';
  if (view === 'files') return 'files';
  if (view === 'bookmarks') return 'bookmarks';
  if (view === 'contacts') return 'contacts';
  return 'global';
}
