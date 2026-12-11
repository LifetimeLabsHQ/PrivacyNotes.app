import { useEffect, useMemo, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import type { LocalNote } from '../db';
import { branchPathLabels, folderPathLabels, UNFILED_ID } from '../folders';
import { setFolderGroupLabels } from '../folderNames';
import { textTermsMatcher } from '../textMatch';
import { noteSpace, type SpaceId } from '../spaces';
import { selectTaskNotes, type TaskItem } from '../tasks';
import { VIEW_NOTE_TYPES, type CanvasFilter, type VaultFilter, type View } from '../views';
import { loginsToRate, matchesVaultFilter, vaultKindCounts } from '../loginBody';
import { rateVaultLogins, subscribeWeakLogins, weakLoginsVersion } from '../passwordStrength';
import type { FileItem } from '../FilesList';
import { orderNotesForGroup, useToday } from '../ListGroupHeader';
import { parseDay } from '../localDate';
import { compareNotes, filterNotesByListSearch, itemsDatedAs } from '../notesViewUtils';
import { canvasItemKindOf } from '../canvas/meta';
import type { OpenedMarkdownDir } from '../markdownFolder/types';
import type { useShellState, useSettingsState } from './useShellState';
import type { useSpacesState } from './useSpacesState';
import type { useNoteLists } from './useNoteLists';
import type { useListScope } from './useListScope';
import type { useTrackerFocusList } from './useTrackerFocusList';

const GATED_FILTERS = new Set<VaultFilter>(['passkey', 'weak', 'leaked', 'reused', 'expired']);

/**
 * The display list derivation for every pillar: counts, folder labels, filtered and grouped displayNotes,
 * empty-list other-space copy, Markdown search bridge, and scoped Tasks and Files feeds.
 */
export function useDisplayNotes(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  noteLists: ReturnType<typeof useNoteLists>;
  scopeBag: ReturnType<typeof useListScope>;
  focusList: ReturnType<typeof useTrackerFocusList>;
  gatedIdsKey: string;
  searchIndexVersion: number;
  t: TFunction<'notes', undefined>;
  allTasks: TaskItem[];
  markdownDir: OpenedMarkdownDir | null;
  setMarkdownFilterSeed: Dispatch<SetStateAction<string>>;
  setMarkdownDirFilter: Dispatch<SetStateAction<string | null>>;
  setMarkdownTagFilter: Dispatch<SetStateAction<string | null>>;
  handleSelectView: (next: View) => Promise<void>;
  fileItems: FileItem[];
  isNoteLocked: (n: LocalNote) => boolean;
}) {
  const {
    shell, settingsBag, spacesBag, noteLists, scopeBag, focusList, gatedIdsKey, searchIndexVersion, t, allTasks, markdownDir,
    setMarkdownFilterSeed, setMarkdownDirFilter, setMarkdownTagFilter, handleSelectView, fileItems, isNoteLocked,
  } = args;
  const { view, deferredSearch, selectedTag, selectedFolder, vaultFilter, canvasFilter, search } = shell;
  const { userSettings, listPrefs } = settingsBag;
  const { filterSpace, spaceOfFolder, spaceName } = spacesBag;
  const { activeNotes, listedNotes, trashedNotes, archivedNotes, liveNotes } = noteLists;
  const { hiddenTypesInAll, inScope, focusShowsCheckIns, healthOnlyIds, hideCheckIns, checkInIds } = scopeBag;
  const { listFocus, focusEngine } = focusList;
  // How many items the All options menu hides from the open All list, so an
  // empty All says the items are filtered out rather than "No notes yet.".
  // Same pool as the All branch of displayNotes; a search has its own line.
  const hiddenInAllCount = useMemo(() => {
    if (view !== 'home' || !hiddenTypesInAll.size || deferredSearch.trim()) return 0;
    const pool = userSettings.archivedInAll ? activeNotes : listedNotes;
    let count = 0;
    for (const n of pool) if (hiddenTypesInAll.has(n.type) && inScope(n)) count += 1;
    return count;
  }, [view, hiddenTypesInAll, deferredSearch, userSettings.archivedInAll, activeNotes, listedNotes, inScope]);

  // The Vault's Weak and Reused passwords rows: once the Vault opens, rate the
  // logins it lists (never one behind the PIN) in the background, and count
  // and filter again as each batch of ratings lands.
  const weakVersion = useSyncExternalStore(subscribeWeakLogins, weakLoginsVersion);
  useEffect(() => {
    if (view !== 'vault') return;
    const shut = new Set(gatedIdsKey.split(' '));
    rateVaultLogins(loginsToRate(listedNotes, (id) => shut.has(id)));
  }, [view, listedNotes, gatedIdsKey]);

  // The counts on the Vault's kind chips: the list the view filters, with
  // the same scope and Other toggles, before the kind.
  const vaultCounts = useMemo(() => {
    if (view !== 'vault') return null;
    void weakVersion; // the Weak passwords count reads ratings that land later
    let pool = listedNotes;
    if (selectedTag || selectedFolder) pool = pool.filter(inScope);
    if (!listPrefs.showLocked) pool = pool.filter((n) => n.locked !== 1);
    if (!listPrefs.showProtected) pool = pool.filter((n) => n.pinProtected !== 1);
    const shut = new Set(gatedIdsKey.split(' '));
    return vaultKindCounts(pool, (n) => shut.has(n.id));
  }, [view, listedNotes, selectedTag, selectedFolder, inScope, listPrefs, gatedIdsKey, weakVersion]);

  const canvasCounts = useMemo((): Partial<Record<CanvasFilter, number>> | null => {
    if (view !== 'drawings') return null;
    let pool = listedNotes.filter((n) => n.type === 'drawing' || n.type === 'canvas' || n.type === 'doodle');
    if (selectedTag || selectedFolder) pool = pool.filter(inScope);
    if (!listPrefs.showLocked) pool = pool.filter((n) => n.locked !== 1);
    if (!listPrefs.showProtected) pool = pool.filter((n) => n.pinProtected !== 1);
    const shut = new Set(gatedIdsKey.split(' '));
    const counts: Partial<Record<CanvasFilter, number>> = { all: pool.length };
    for (const n of pool) {
      if (n.type === 'canvas' && shut.has(n.id)) continue;
      const kind = canvasItemKindOf(n);
      if (kind) counts[kind] = (counts[kind] ?? 0) + 1;
    }
    return counts;
  }, [view, listedNotes, selectedTag, selectedFolder, inScope, listPrefs, gatedIdsKey]);

  // While the open folder lists its whole branch, a subfolder's chip names
  // its path below that folder instead, so two subfolders that share a name
  // read apart. Safe only because TagChips, inside the list panes, is the one
  // reader of `folderNames`.
  const folderNames = useMemo(() => {
    const names = new Map(userSettings.folders.map((f) => [f.id, f.name]));
    if (selectedFolder && selectedFolder !== UNFILED_ID && userSettings.includeSubfolders) {
      for (const [id, path] of branchPathLabels(userSettings.folders, selectedFolder)) names.set(id, path);
    }
    return names;
  }, [userSettings.folders, selectedFolder, userSettings.includeSubfolders]);
  // Full parent paths for Group by Folder headers ("Prose / Arabic", "Short / Arabic")
  // so sibling subtrees sharing leaf names never render duplicate headers.
  const folderGroupLabels = useMemo(() => {
    const openBranch =
      selectedFolder && selectedFolder !== UNFILED_ID && userSettings.includeSubfolders ? selectedFolder : null;
    const labels = folderPathLabels(userSettings.folders, openBranch);
    if (openBranch) {
      const root = userSettings.folders.find((f) => f.id === openBranch);
      if (root) labels.set(root.id, root.name);
    }
    return labels;
  }, [userSettings.folders, selectedFolder, userSettings.includeSubfolders]);
  setFolderGroupLabels(folderGroupLabels);
  const listToday = useToday();

  const displayNotes = useMemo(() => {
    // Tasks view is not a notes list - the middle column renders its
    // own UI. Return an empty list so the auto-select effect below
    // clears any stale selection.
    if (view === 'tasks') return [];
    if (view === 'files') return [];
    // Home draws widgets, not a list.
    if (view === 'dashboard') return [];
    // The Markdown pillar reads from the user's disk, never from the encrypted
    // store. Falling through would compute the whole Notes list for a pane that
    // cannot display it, and worse, would put encrypted notes one wiring
    // mistake away from a plaintext surface.
    if (view === 'markdown') return [];
    let list: LocalNote[];
    if (view === 'trash') {
      list = trashedNotes;
    } else if (view === 'home') {
      // All Items - every active type except the ones switched off in the All
      // options menu. Only this branch filters: a single-type pillar must never
      // filter itself (the Vault list would hide the vault), Trash is exempt so
      // nothing is marooned there, and Pinned answers to the pin, not to this.
      // A search of All also finds archived items; the All switch can let them in.
      const pool = deferredSearch.trim() || userSettings.archivedInAll ? activeNotes : listedNotes;
      list = hiddenTypesInAll.size
        ? pool.filter((n) => !hiddenTypesInAll.has(n.type))
        : pool;
    } else if (view === 'archive') {
      // Every type, pinned first through compareNotes like any list.
      list = archivedNotes;
    } else if (view === 'starred') {
      list = listedNotes.filter((n) => n.starred === 1);
    } else if (view === 'journal') {
      list = listedNotes.filter((n) => n.type === 'journal');
    } else if (view === 'vault') {
      void weakVersion; // the Weak passwords filter reads ratings that land later
      // The filters that read a body or a rating leave out what the PIN keeps.
      const shut = GATED_FILTERS.has(vaultFilter) ? new Set(gatedIdsKey.split(' ')) : null;
      list = listedNotes.filter((n) => matchesVaultFilter(vaultFilter, n, shut?.has(n.id)));
    } else if (view === 'bookmarks') {
      list = listedNotes.filter((n) => n.type === 'link');
    } else if (view === 'contacts') {
      list = listedNotes.filter((n) => n.type === 'contact');
    } else if (view === 'drawings') {
      const shut = new Set(gatedIdsKey.split(' '));
      list = listedNotes.filter((n) => {
        if (n.type !== 'drawing' && n.type !== 'canvas' && n.type !== 'doodle') return false;
        if (canvasFilter === 'all') return true;
        if (n.type === 'canvas' && shut.has(n.id)) return false;
        return canvasItemKindOf(n) === canvasFilter;
      });
    } else if (view === 'calendar') {
      // The agenda draws from the calendar index; this list holds the events
      // for the footer and the keys.
      list = listedNotes.filter((n) => n.type === 'event');
    } else {
      // Notes pillar - only plain notes (excludes journals, files, vault types).
      list = listedNotes.filter((n) => n.type === 'note');
    }
    // Tag + folder scope. Both apply in every view, and to each other.
    if (selectedTag || selectedFolder) list = list.filter(inScope);
    if (listFocus && focusEngine) list = list.filter((n) => focusEngine.matches(n, listFocus));
    if (!focusShowsCheckIns && healthOnlyIds.size > 0 && view !== 'trash') {
      list = list.filter((n) => !healthOnlyIds.has(n.id));
    }
    if (hideCheckIns) list = list.filter((n) => !checkInIds.has(n.id));
    // Hide locked / protected notes per the user's "Other" toggles.
    // Trash bypasses both filters so nothing gets marooned there.
    if (view !== 'trash') {
      if (!listPrefs.showLocked) list = list.filter((n) => n.locked !== 1);
      if (!listPrefs.showProtected) list = list.filter((n) => n.pinProtected !== 1);
    }
    if (deferredSearch.trim()) {
      // When the user is actively searching, prioritise relevance:
      // shared list search replays MiniSearch hits first, followed by
      // substring (`notesHolding`) and dated hits in list sort order, then
      // narrows multi-term queries to exact phrase matches.
      const shut = new Set(gatedIdsKey.split(' '));
      const isGated = (n: LocalNote) => shut.has(n.id);
      const dated = itemsDatedAs(deferredSearch, list, isGated);
      return filterNotesByListSearch(deferredSearch, list, {
        dated,
        isGated,
        compareFallback: (a, b) => compareNotes(a, b, listPrefs, view === 'journal', isGated),
      });
    }
    // No search active - apply the user's sort pref, then order into the active
    // Group by buckets while keeping that sort intact inside each bucket.
    const sorted = list.slice();
    const shut = new Set(gatedIdsKey.split(' '));
    sorted.sort((a, b) => compareNotes(a, b, listPrefs, view === 'journal', (n) => shut.has(n.id)));
    return orderNotesForGroup(sorted, {
      view,
      listPrefs,
      now: parseDay(listToday),
      isGated: (n) => shut.has(n.id),
      viewOrder: userSettings.viewOrder,
      folderNames: folderGroupLabels,
    });
  // searchIndexVersion: searchNotes reads a module-level index that
  // updates AFTER the render a state change triggers - the version bump
  // is what re-runs this memo against the fresh index.
  }, [activeNotes, listedNotes, archivedNotes, userSettings.archivedInAll, userSettings.viewOrder, trashedNotes, deferredSearch, inScope, selectedTag, selectedFolder, view, listPrefs, vaultFilter, canvasFilter, hiddenTypesInAll, searchIndexVersion, gatedIdsKey, hideCheckIns, checkInIds, healthOnlyIds, focusShowsCheckIns, listFocus, focusEngine, folderGroupLabels, listToday, weakVersion]);
  // How many items this view would show in the other space, so an empty list
  // says where they are: a user took items in the other space for lost data.
  // Only while the list is empty. A folder belongs to one space, and a search
  // and Trash have their own lines, so those return 0.
  const otherSpaceCounts = useMemo(() => {
    const counts = new Map<SpaceId, number>();
    if (!filterSpace || displayNotes.length > 0 || deferredSearch.trim() || selectedFolder || view === 'trash') return counts;
    const types = VIEW_NOTE_TYPES[view];
    for (const n of liveNotes) {
      const sp = noteSpace(n, spaceOfFolder);
      if (sp === filterSpace) continue;
      if (view === 'archive' ? n.archived !== 1 : n.archived === 1) continue;
      if (view === 'starred' ? n.starred !== 1 : view === 'home' ? hiddenTypesInAll.has(n.type) : !types?.includes(n.type)) continue;
      if (selectedTag && !inScope(n)) continue;
      counts.set(sp, (counts.get(sp) ?? 0) + 1);
    }
    return counts;
  }, [filterSpace, displayNotes.length, deferredSearch, selectedFolder, view, liveNotes, spaceOfFolder, hiddenTypesInAll, selectedTag, inScope]);
  const otherSpaceLine = useMemo(() => {
    if (otherSpaceCounts.size === 0) return undefined;
    let total = 0;
    for (const c of otherSpaceCounts.values()) total += c;
    if (otherSpaceCounts.size === 1) {
      const [onlySpace] = otherSpaceCounts.keys();
      return t('empty.inOtherSpace', { count: total, space: spaceName(onlySpace!) });
    }
    return t('empty.inOtherSpaces', { count: total });
  }, [otherSpaceCounts, t, spaceName]);

  // Tag + folder + view compose: when either filter is active, the Tasks and
  // Files pillars (which render from their own data feeds, not displayNotes)
  // get scoped copies. The sidebar counts follow the section (railNotes).
  const scopeNoteIds = useMemo(
    () => (selectedTag || selectedFolder
      ? new Set(listedNotes.filter(inScope).map((n) => n.id))
      : null),
    [listedNotes, inScope, selectedTag, selectedFolder]
  );
  const scopedAllTasks = useMemo(
    () => (scopeNoteIds ? allTasks.filter((t) => scopeNoteIds.has(t.noteId)) : allTasks),
    [allTasks, scopeNoteIds]
  );
  const scopedActiveNotes = useMemo(
    () => (scopeNoteIds ? listedNotes.filter((n) => scopeNoteIds.has(n.id)) : listedNotes),
    [listedNotes, scopeNoteIds]
  );
  // All lists the encrypted items only; a search there also counts the open
  // Markdown folder's files whose path matches, as the Markdown pane's own
  // filter does, and offers them as one entry (NotesList).
  const markdownBridgeCount = useMemo(() => {
    const q = deferredSearch.trim();
    if (view !== 'home' || !q || !markdownDir) return 0;
    const match = textTermsMatcher(q);
    return markdownDir.entries.filter((e) => match(e.relPath)).length;
  }, [view, deferredSearch, markdownDir]);
  const markdownBridge = markdownBridgeCount
    ? {
        count: markdownBridgeCount,
        onOpen: () => {
          setMarkdownFilterSeed(search.trim());
          setMarkdownDirFilter(null);
          setMarkdownTagFilter(null);
          void handleSelectView('markdown');
        },
      }
    : undefined;

  const scopedFileItems = useMemo(
    () => (scopeNoteIds ? fileItems.filter((f) => scopeNoteIds.has(f.noteId)) : fileItems),
    [fileItems, scopeNoteIds]
  );

  // The Tasks pillar's note list, derived from the exact inputs TasksList
  // renders from. It feeds displayNotesRef, so anything this list and the
  // rendered one disagree on - a filter, the folder scope, the order -
  // lets multi-select address rows the user cannot see.
  const taskContainingNotes = useMemo(
    () => selectTaskNotes(scopedActiveNotes, scopedAllTasks, deferredSearch, listPrefs, isNoteLocked, userSettings.tasksShowDone),
    // gatedIdsKey: the lock predicate is a fresh function each render, and
    // this is the value that changes when its answer does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scopedActiveNotes, scopedAllTasks, deferredSearch, listPrefs, gatedIdsKey, userSettings.tasksShowDone, userSettings.viewOrder, folderGroupLabels, listToday]
  );
  return {
    hiddenInAllCount, vaultCounts, canvasCounts, folderNames, folderGroupLabels, displayNotes, otherSpaceLine, scopedAllTasks,
    scopedActiveNotes, markdownBridge, scopedFileItems, taskContainingNotes,
  };
}
