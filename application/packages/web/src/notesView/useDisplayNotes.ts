import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import type { LocalNote } from '../db';
import { type FolderDef, branchPathLabels, buildFolderGroupTree, folderCounts, folderPathLabels, folderSearchPaths, folderSiblingSorter, UNFILED_ID } from '../folders';
import { hasAdvancedQuerySyntax, positiveSearchText, requestSearchFuzzy, searchFuzzyModule, isSearchPending, searchQueryModule, useLazySearchVersion } from '../search/lazySearch';
import type { FuzzyCorrection } from '../searchFuzzy';
import { useMeaningMerge } from '../search/searchMode';
import { useAttachmentMerge } from '../search/attachmentSearch';
import { onSessionWipe } from '../localKey';
import { setFolderGroupLabels, setFolderGroupTree } from '../folderNames';
import { textTermsMatcher } from '../textMatch';
import { noteSpace, type SpaceId } from '../spaces';
import { isStandaloneType } from '../tasks/standaloneType';
import { selectTaskNotes, type TaskItem } from '../tasks';
import { VIEW_NOTE_TYPES, type CanvasFilter, type VaultFilter, type View } from '../views';
import { createVaultLogins } from '../reusedLogins';
import { matchesVaultFilter, vaultKindCounts } from '../loginBody';
import { rateVaultLogins, subscribeWeakLogins, weakLoginsVersion } from '../passwordStrength';
import type { FileItem } from '../FilesList';
import { resolveGroupBy } from '../listPrefs';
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

const GATED_FILTERS = new Set<VaultFilter>(['software-license', 'passkey', 'totp', 'oauth', 'files', 'weak', 'leaked', 'reused', 'expired', 'expiring', 'http', 'noCode']);
/** No list: the pillars that draw their own surface, and a list that is not searched. */
const NO_LIST: { notes: LocalNote[]; pool: readonly LocalNote[] } = { notes: [], pool: [] };
const NO_FOLDERS: FolderDef[] = [];
const NO_CORRECTIONS: readonly FuzzyCorrection[] = [];
/** The pillars whose list the notes list draws, with its close-match line; the others draw their own. */
const OWN_LISTS = new Set<View>(['bookmarks', 'contacts', 'calendar']);

/**
 * The display list derivation for every pillar: counts, folder labels, filtered and grouped displayNotes,
 * empty-list other-space copy, Markdown search bridge, and scoped Tasks and Files feeds.
 */
export function useDisplayNotes(args: {
  gridMode: boolean;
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
    gridMode, shell, settingsBag, spacesBag, noteLists, scopeBag, focusList, gatedIdsKey, searchIndexVersion, t, allTasks, markdownDir,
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
  // Sign-out can leave this list mounted while the last writes finish.
  const [session] = useState(() => new AbortController());
  const vaultLogins = useMemo(() => createVaultLogins(listedNotes, gatedIdsKey, session.signal), [listedNotes, gatedIdsKey, session]);
  useEffect(() => {
    if (view !== 'vault' || session.signal.aborted) return;
    const stop = rateVaultLogins(vaultLogins.read());
    return () => {
      stop();
      vaultLogins.release();
    };
  }, [view, vaultLogins, session]);

  // The counts on the Vault's kind chips: the list the view filters, with
  // the same scope and Other toggles, before the kind.
  const listToday = useToday();
  const vaultCounts = useMemo(() => {
    if (view !== 'vault') return null;
    void weakVersion; // the Weak passwords count reads ratings that land later
    let pool = listedNotes;
    if (selectedTag || selectedFolder) pool = pool.filter(inScope);
    if (!listPrefs.showLocked) pool = pool.filter((n) => n.locked !== 1);
    if (!listPrefs.showProtected) pool = pool.filter((n) => n.pinProtected !== 1);
    const shut = new Set(gatedIdsKey.split(' '));
    return vaultKindCounts(pool, (n) => shut.has(n.id), listToday);
  }, [view, listedNotes, selectedTag, selectedFolder, inScope, listPrefs, gatedIdsKey, weakVersion, listToday]);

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
  const folders = session.signal.aborted ? NO_FOLDERS : userSettings.folders;
  const folderNames = useMemo(() => {
    const names = new Map(folders.map((f) => [f.id, f.name]));
    if (selectedFolder && selectedFolder !== UNFILED_ID && userSettings.includeSubfolders) {
      for (const [id, path] of branchPathLabels(folders, selectedFolder)) names.set(id, path);
    }
    return names;
  }, [folders, selectedFolder, userSettings.includeSubfolders]);
  // Full parent paths and DFS tree metadata for Group by Folder so headers
  // follow the sidebar tree order, indent by depth in list view, and keep full
  // paths on grid headers and tooltips.
  const openBranch =
    selectedFolder && selectedFolder !== UNFILED_ID && userSettings.includeSubfolders ? selectedFolder : null;
  const folderGroupLabels = useMemo(() => {
    const labels = folderPathLabels(folders, openBranch);
    if (openBranch) {
      const root = folders.find((f) => f.id === openBranch);
      if (root) labels.set(root.id, root.name);
    }
    return labels;
  }, [folders, openBranch]);
  const groupRoot = selectedFolder === UNFILED_ID ? null : selectedFolder;
  const folderGroupTree = useMemo(() => {
    const counts = userSettings.folderSort.field === 'entries' ? folderCounts(listedNotes) : new Map<string, number>();
    const sortSiblings = folderSiblingSorter(userSettings.folderSort.field, userSettings.folderSort.dir, counts);
    return buildFolderGroupTree(folders, groupRoot, sortSiblings, gridMode);
  }, [folders, groupRoot, gridMode, userSettings.folderSort.field, userSettings.folderSort.dir, listedNotes]);
  useLayoutEffect(() => onSessionWipe(() => {
    session.abort();
    vaultLogins.release();
    folderNames.clear();
    folderGroupLabels.clear();
  }), [session, vaultLogins, folderNames, folderGroupLabels]);
  if (!session.signal.aborted) {
    setFolderGroupLabels(folderGroupLabels);
    setFolderGroupTree(folderGroupTree);
  }
  // Each folder's whole path of names ("Work/Projects"), for the folder: filter.
  const folderPaths = useMemo(
    () => folderSearchPaths(folders),
    [folders],
  );
  // Moves when the structured or close-match engine lands, so the memos that read one run again.
  const lazySearchVersion = useLazySearchVersion();

  // Split scope filtering and unsearched sorting from `deferredSearch` so typing
  // or clearing a search never re-filters 200k notes, rebuilds the 200k lookup map,
  // or re-sorts the whole list. Only `home` with `archivedInAll` off widens its
  // pool when a search starts.
  const activeSearchQuery = deferredSearch.trim();
  const activeSearchIndexVersion = activeSearchQuery ? searchIndexVersion : 0;
  const activeLazySearchVersion = activeSearchQuery ? lazySearchVersion : 0;
  const homeIncludesArchived = view === 'home' && (userSettings.archivedInAll || activeSearchQuery.length > 0);

  const scopedList = useMemo((): LocalNote[] | null => {
    if (view === 'tasks' || view === 'files' || view === 'dashboard' || view === 'markdown') return null;
    let list: LocalNote[];
    if (view === 'trash') {
      list = trashedNotes;
    } else if (view === 'home') {
      // All Items - every active type except the ones switched off in the All
      // options menu. Only this branch filters: a single-type pillar must never
      // filter itself (the Vault list would hide the vault), Trash is exempt so
      // nothing is marooned there, and Pinned answers to the pin, not to this.
      // A search of All also finds archived items; the All switch can let them in.
      const pool = homeIncludesArchived ? activeNotes : listedNotes;
      list = hiddenTypesInAll.size
        ? pool.filter((n) => !hiddenTypesInAll.has(n.type))
        : pool;
    } else if (view === 'archive') {
      list = archivedNotes;
    } else if (view === 'starred') {
      list = listedNotes.filter((n) => n.starred === 1);
    } else if (view === 'journal') {
      list = listedNotes.filter((n) => n.type === 'journal');
    } else if (view === 'vault') {
      void weakVersion; // the Weak passwords filter reads ratings that land later
      const shut = GATED_FILTERS.has(vaultFilter) ? new Set(gatedIdsKey.split(' ')) : null;
      list = listedNotes.filter((n) => matchesVaultFilter(vaultFilter, n, shut?.has(n.id), listToday));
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
      list = listedNotes.filter((n) => n.type === 'event');
    } else {
      list = listedNotes.filter((n) => n.type === 'note');
    }
    if (selectedTag || selectedFolder) list = list.filter(inScope);
    if (listFocus && focusEngine) list = list.filter((n) => focusEngine.matches(n, listFocus));
    if (!focusShowsCheckIns && healthOnlyIds.size > 0 && view !== 'trash') {
      list = list.filter((n) => !healthOnlyIds.has(n.id));
    }
    if (hideCheckIns) list = list.filter((n) => !checkInIds.has(n.id));
    if (view !== 'trash') {
      if (!listPrefs.showLocked) list = list.filter((n) => n.locked !== 1);
      if (!listPrefs.showProtected) list = list.filter((n) => n.pinProtected !== 1);
    }
    return list;
  }, [view, trashedNotes, homeIncludesArchived, activeNotes, listedNotes, hiddenTypesInAll, archivedNotes, weakVersion, vaultFilter, listToday, gatedIdsKey, canvasFilter, selectedTag, selectedFolder, inScope, listFocus, focusEngine, focusShowsCheckIns, healthOnlyIds, hideCheckIns, checkInIds, listPrefs.showLocked, listPrefs.showProtected]);

  // Cached O(1) lookup map for active searches, rebuilt only when the scoped pool changes.
  const hasActiveSearch = activeSearchQuery.length > 0;
  const scopedById = useMemo(() => {
    if (!scopedList || !hasActiveSearch) return null;
    const map = new Map<string, LocalNote>();
    for (let i = 0; i < scopedList.length; i++) {
      const n = scopedList[i]!;
      map.set(n.id, n);
    }
    return map;
  }, [scopedList, hasActiveSearch]);

  // Cached sorted+grouped browse order: kept intact across search typing and clearing.
  const unsearchedNotes = useMemo((): LocalNote[] => {
    if (!scopedList) return NO_LIST.notes;
    const sorted = scopedList.slice();
    const shut = new Set(gatedIdsKey.split(' '));
    sorted.sort((a, b) => compareNotes(a, b, listPrefs, view === 'journal', (n) => shut.has(n.id)));
    return orderNotesForGroup(sorted, {
      view,
      listPrefs,
      now: parseDay(listToday),
      isGated: (n) => shut.has(n.id),
      viewOrder: userSettings.viewOrder,
      folderNames: folderGroupLabels,
      folderTree: folderGroupTree,
    });
  }, [scopedList, gatedIdsKey, listPrefs, view, listToday, userSettings.viewOrder, folderGroupLabels, folderGroupTree]);

  // The list the view shows, and while searched, the scoped pool the search read.
  const listed = useMemo((): { notes: LocalNote[]; pool: readonly LocalNote[] } => {
    void listToday;
    void activeLazySearchVersion;
    void activeSearchIndexVersion;
    if (!scopedList) return NO_LIST;
    const list = scopedList;
    if (activeSearchQuery) {
      const shut = new Set(gatedIdsKey.split(' '));
      const isGated = (n: LocalNote) => shut.has(n.id);
      const dated = itemsDatedAs(deferredSearch, list, isGated);
      const notes = filterNotesByListSearch(deferredSearch, list, {
        dated,
        isGated,
        compareFallback: (a, b) => compareNotes(a, b, listPrefs, view === 'journal', isGated),
        allowAdvanced: true,
        folderPaths,
        byId: scopedById ?? undefined,
      });
      return { notes, pool: list };
    }
    return { notes: unsearchedNotes, pool: NO_LIST.pool };
  }, [listToday, activeLazySearchVersion, activeSearchIndexVersion, scopedList, activeSearchQuery, deferredSearch, gatedIdsKey, listPrefs, view, folderPaths, scopedById, unsearchedNotes]);
  const exact = useAttachmentMerge(
    deferredSearch, listed.pool, listed.notes, liveNotes, gatedIdsKey, folderPaths, settingsBag.protectedViews, !OWN_LISTS.has(view),
  );
  // A search that found nothing as typed tries close matches: the close-match
  // engine loads then, reads only the scoped pool the search read, and its
  // answer is worked out again from the current inputs whenever it lands.
  const structured = hasAdvancedQuerySyntax(deferredSearch);
  const fuzzyWanted = exact.length === 0 && listed.pool.length > 0 && !OWN_LISTS.has(view)
    && deferredSearch.length >= 5 && (!structured || !!searchQueryModule());
  const searchPending = search !== deferredSearch || isSearchPending(deferredSearch, fuzzyWanted);
  useEffect(() => {
    if (fuzzyWanted) requestSearchFuzzy();
  }, [fuzzyWanted]);
  const fuzzyHits = useMemo(() => {
    void listToday;
    void lazySearchVersion;
    const engine = fuzzyWanted ? searchFuzzyModule() : null;
    if (!engine) return null;
    const shut = new Set(gatedIdsKey.split(' '));
    const isGated = (n: LocalNote) => shut.has(n.id);
    return engine.recoverFuzzy(deferredSearch, listed.pool, {
      isGated,
      folderPaths,
      compareFallback: (a, b) => compareNotes(a, b, listPrefs, view === 'journal', isGated),
    });
  }, [listToday, fuzzyWanted, lazySearchVersion, deferredSearch, listed.pool, gatedIdsKey, folderPaths, listPrefs, view]);
  // Smart search: the notes found by meaning merge after the word matches,
  // from the same pool and never a gated note (search/searchMode.ts).
  const displayNotes = useMeaningMerge(
    deferredSearch, listed.pool, fuzzyHits ? fuzzyHits.notes : exact, liveNotes, gatedIdsKey, folderPaths, !OWN_LISTS.has(view), listToday,
  );
  const fuzzyCorrections = fuzzyHits ? fuzzyHits.corrections : NO_CORRECTIONS;
  // The words the rows mark: the query's own, or the words it was read as.
  const words = fuzzyHits?.query ?? deferredSearch;
  const searchHighlight = useMemo(() => {
    void activeLazySearchVersion;
    if (!hasAdvancedQuerySyntax(words)) return { query: words.trim() };
    return { query: positiveSearchText(words), title: positiveSearchText(words, 'title'), tag: positiveSearchText(words, 'tag') };
  }, [words, activeLazySearchVersion]);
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
  const opened = view === 'tasks' && shell.selectedId
    ? settingsBag.notes.find(n => n.id === shell.selectedId) : undefined;
  const taskBrowser = view === 'tasks' && (opened ? !isStandaloneType(opened.type) : shell.taskPage === 'sources');
  const taskContainingNotes = useMemo(
    () =>
      taskBrowser
        ? selectTaskNotes(scopedActiveNotes, scopedAllTasks, deferredSearch, listPrefs, isNoteLocked, userSettings.tasksShowDone, true)
        : NO_LIST.notes,
    // gatedIdsKey: the lock predicate is a fresh function each render, and
    // this is the value that changes when its answer does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [taskBrowser, scopedActiveNotes, scopedAllTasks, deferredSearch, listPrefs, gatedIdsKey, userSettings.tasksShowDone, userSettings.viewOrder, folderGroupLabels, folderGroupTree, listToday]
  );
  const reusedLogins = vaultLogins.matches;
  const browsingFolders = !deferredSearch.trim() && resolveGroupBy(listPrefs) === 'folder';
  return {
    browsingFolders,
    reusedLogins, hiddenInAllCount, vaultCounts, canvasCounts, folderNames, folderGroupLabels, folderGroupTree, displayNotes, otherSpaceLine, scopedAllTasks,
    scopedActiveNotes, markdownBridge, scopedFileItems, taskContainingNotes, taskBrowser, fuzzyCorrections, searchHighlight, searchPending,
  };
}
