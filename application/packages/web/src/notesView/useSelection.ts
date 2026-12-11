import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { rememberOpenNote } from '../appReLock';
import type { LocalNote } from '../db';
import type { EditorHandle } from '../Editor';
import { requestLeaveVaultEdit } from '../editorMergeGuard';
import { extractFileItems } from '../FilesList';
import { UNFILED_ID } from '../folders';
import { getNote, trashIfEmpty, updateNote } from '../notesRepo';
import { deriveTitleFromContent, hasStructuredBody, isNoteEmpty } from '../notesViewUtils';
import { firstRootIn, type SpaceId } from '../spaces';
import { textTermsMatcher } from '../textMatch';
import type { TrackerFocus } from '../trackerFocusStore';
import { hasOpenOverlay } from '../useEscapeToClose';
import { isFilterExclusiveView, viewForFilterPick, type View } from '../views';
import { closesOnSpaceSwitch, keepsEmptyPane, keepsOpenItem, listScopeKey } from './closedPane';
import { clearLastOpen, readLastOpen, rememberSelection, rememberedSelection, writeLastOpen } from './listPlace';
import type { useDisplayNotes } from './useDisplayNotes';
import type { useEditorPaneState } from './useEditorPaneState';
import type { useListScope } from './useListScope';
import type { useNoteLists } from './useNoteLists';
import type { useOpenTabs } from './useOpenTabs';
import type { useSettingsState, useShellState } from './useShellState';
import type { useSpacesState } from './useSpacesState';

/**
 * Quick-add and created-item focus handoff, open-note persistence across re-lock and cold start,
 * and derived-title commit on open and leave.
 * Moved from AuthenticatedView in place so hook and effect order hold.
 */
export function useSelectionFocus(args: {
  shell: ReturnType<typeof useShellState>;
  paneState: ReturnType<typeof useEditorPaneState>;
  titleInputRef: RefObject<HTMLTextAreaElement | null>;
  patchLocal: (id: string, patch: Partial<LocalNote>, nextUpdatedAt: string, opts?: { edit?: false }) => void;
  scheduleSync: () => void;
}) {
  const { shell, paneState, titleInputRef, patchLocal, scheduleSync } = args;
  const { view, selectedId, allNotes } = shell;
  const { pendingTaskInputFocus, taskInputRef, pendingFocus, focusBody } = paneState;
  // Mirror of pendingFocus for the Tasks quick-add input. Fires after the
  // view swap to 'tasks' renders so the input is already in the DOM by the
  // time we call .focus().
  useEffect(() => {
    if (!pendingTaskInputFocus.current) return;
    if (view !== 'tasks') return;
    pendingTaskInputFocus.current = false;
    requestAnimationFrame(() => {
      taskInputRef.current?.focus();
    });
  }, [view]);

  // Consumes pendingFocus on the render pass that mounts the created item,
  // so a regular selection change never steals focus from the editor.
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target || !selectedId) return;
    pendingFocus.current = null;
    // rAF guarantees the header has been committed to the DOM. An overlay
    // opened in those frames (Mod+K right after a quick add) keeps the
    // focus: taking it would send the next Enter into the new item.
    requestAnimationFrame(() => {
      if (hasOpenOverlay()) return;
      if (target === 'title') {
        titleInputRef.current?.focus();
        return;
      }
      // Double-rAF: the editor mounts after the header, so the body needs
      // one more frame for TipTap to initialize.
      requestAnimationFrame(() => {
        if (!hasOpenOverlay()) focusBody();
      });
    });
  }, [selectedId, focusBody]);

  // Hand the open note to the app lock, which unmounts this whole view when it
  // re-locks and gives the note back on the way in.
  // The same note is also kept on this device for the next cold start.
  useEffect(() => {
    if (selectedId && allNotes.some((n) => n.id === selectedId && n.type === 'template')) return;
    rememberOpenNote(selectedId);
    if (selectedId) writeLastOpen(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only track selection changes; allNotes is read for template exclusion.
  }, [selectedId]);

  // Commit the derived title of an untitled note twice: when it opens, and
  // when the user leaves it. The write on open means an untitled note that
  // already has a body shows its first line as its title the first time it
  // is opened (GitHub #337); the write on leave catches a note that opened
  // empty, which is every new note. Leaving covers every way selectedId
  // changes or clears: another note, a new one, a view switch, trash, logout.
  //
  // Only fires when the stored title is empty. An explicit title, even
  // the literal word "Untitled", is respected. If the user later clears
  // the title and navigates away, derivation kicks back in - that's the
  // symmetric behavior we want.
  //
  // We read fresh from Dexie rather than closing over `notes` so the
  // check reflects the current state, not whatever was in memory when
  // selectedId was last set. Cleanup fires before the next effect runs,
  // so the captured id is the outgoing note, not the incoming one.
  useEffect(() => {
    const id = selectedId;
    if (!id) return;
    const commitDerivedTitle = async () => {
      const n = await getNote(id);
      if (!n) return;
      // Structured notes are named by their own form, or at render time from
      // their own body: a bookmark by its domain, a contact by the name its
      // fields spell, a vault item by what its form derives. Every one of
      // those answers is recomputed each time it is shown, so a copy stored
      // here is a name that goes stale the moment the body changes - which
      // is exactly what the bookmarks pillar forbids (GitHub #305).
      if (hasStructuredBody(n.type) || n.type === 'template') return;
      if ((n.title ?? '').trim()) return;
      // A protected note keeps its title out of its content: the title
      // stays visible behind the gate, so a first line committed into it
      // would outlive every unlock. The flag, not the gate, because the
      // gate closes again after this note is left.
      if (n.pinProtected === 1) return;
      // The value that CONTENT spells, never a display stand-in: this line
      // writes into the note's own title and syncs it, so "Untitled" or
      // "Unnamed contact" landing here would become the user's data.
      const derived = deriveTitleFromContent(n);
      if (!derived) return;
      // Use existing updatedAt - committing a derived title shouldn't
      // re-sort the note to the top of the list.
      const ts = n.updatedAt ?? new Date().toISOString();
      patchLocal(id, { title: derived }, ts);
      await updateNote(id, { title: derived }, ts);
      scheduleSync();
    };
    void commitDerivedTitle();
    return () => { void commitDerivedTitle(); };
  }, [selectedId]);
}

/**
 * List scope keys, auto-selection and keep-my-place effects, and browser-style tab following.
 * Moved from AuthenticatedView in place so hook and effect order hold.
 */
export function useSelectionEffects(args: {
  shell: ReturnType<typeof useShellState>;
  noteLists: ReturnType<typeof useNoteLists>;
  scopeBag: ReturnType<typeof useListScope>;
  displayState: ReturnType<typeof useDisplayNotes>;
  filterSpace: SpaceId | null;
  spaceOfFolder: ReadonlyMap<string, SpaceId>;
  notes: LocalNote[];
  listFocus: TrackerFocus | null;
  gridMode: boolean;
  refresh: () => Promise<LocalNote[]>;
  runSync: () => Promise<void>;
  discardIfEmpty: (id: string | null, evenWithTab?: boolean) => Promise<boolean>;
}) {
  const {
    shell, noteLists, scopeBag, displayState, filterSpace, spaceOfFolder, notes, listFocus, gridMode, refresh, runSync, discardIfEmpty,
  } = args;
  const { view, selectedFolder, selectedTag, search, selectedId, linkTargetRef, setSelectedId, openItemsInTabs } = shell;
  const { templateNotes, listedNotes, spaceTabs, openTabs } = noteLists;
  const { hideCheckIns, checkInIds, healthOnlyIds } = scopeBag;
  const { displayNotes, scopedActiveNotes } = displayState;
  // With nothing open, auto-select the first visible note whenever the
  // filtered list changes, so the editor pane is not empty while notes exist.
  // An open note is never replaced (#823). Exceptions:
  //   - Empty list (trash folder empty, brand-new user, no search matches):
  //     nothing opens, so the empty-state message shows.
  //   - Mobile (<md): don't auto-open a note because the list and editor
  //     are mutually exclusive on small screens; tapping a tag should show
  //     the list, not punch straight through into an editor. We still
  //     clear a stale selection if the selected note left the list.
  // Closing the last tab empties the pane until the list changes scope.
  const listScope = listScopeKey(view, selectedFolder, selectedTag, filterSpace, search);
  const closedScopeRef = useRef<string | null>(null);
  // The same scope without the search, which keeps no place: what a return to
  // this view, folder, tag and space brings back.
  const placeScope = search ? null : listScopeKey(view, selectedFolder, selectedTag, filterSpace, '');
  // The note open at the last quit, offered once the list has loaded. A
  // re-lock hands its own note back through the first selection instead.
  const lastOpenRef = useRef<string | null>(selectedId === null ? readLastOpen() : null);
  // The space the effect below last saw, so it can tell a switch of space.
  const seenSpaceRef = useRef<SpaceId | null>(filterSpace);
  useEffect(() => {
    // A switch of space closes an item the new space does not hold (#1160),
    // on every view and screen. With nothing open, the lines below then
    // bring back what the new space had open, or its first item.
    const fromSpace = seenSpaceRef.current;
    seenSpaceRef.current = filterSpace;
    if (selectedId !== null && closesOnSpaceSwitch(notes.find((n) => n.id === selectedId), fromSpace, filterSpace, spaceOfFolder)) {
      closedScopeRef.current = null;
      setSelectedId(null);
      return;
    }
    if (selectedId !== null) closedScopeRef.current = null;
    // Tasks view owns its own selection rules: clicking a task opens
    // the source note in the editor while keeping the tasks UI in the
    // middle column. displayNotes is empty for Tasks by design, so
    // this effect would clobber that selection if it ran.
    // The Calendar shows its month while nothing is open, so it never auto-opens.
    // Home lists no items either: an item opened from a widget stays open
    // until it is closed.
    // A cold start on one of these views drops the note open at quit: the
    // person chose where to start, and a later switch to a list must show the
    // list, not that note (#761).
    if (view === 'tasks' || view === 'files' || view === 'calendar' || view === 'dashboard' || view === 'markdown') {
      lastOpenRef.current = null;
      return;
    }
    const isDesktop =
      typeof window !== 'undefined' &&
      window.matchMedia('(min-width: 768px)').matches;
    // An item with a tab is a valid selection on both desktop and phone,
    // even when the list's filter hides it.
    // A check-in the list hides stays open once opened: from the calendar,
    // from the check-in card, from a note-link.
    const selectionInList =
      selectedId != null &&
      (displayNotes.some((n) => n.id === selectedId) ||
        templateNotes.some((n) => n.id === selectedId) ||
        (hideCheckIns && checkInIds.has(selectedId)) ||
        healthOnlyIds.has(selectedId) ||
        // An entry open when a tracker comes into focus stays open.
        (listFocus !== null && listedNotes.some((n) => n.id === selectedId && n.type === 'journal')) ||
        // A source note opened from Bookmarks ("Links in other items") stays
        // open in the Bookmarks view so Back on phone returns to Bookmarks (#981).
        (view === 'bookmarks' && scopedActiveNotes.some((n) => n.id === selectedId)) ||
        spaceTabs.tabIds.has(selectedId));
    // A note-link jump outranks this effect until the list catches up with
    // it. Any other selection retires the jump, and so does the target
    // arriving in the list. See `linkTargetRef`.
    if (linkTargetRef.current !== null) {
      if (selectedId === linkTargetRef.current && !selectionInList) return;
      linkTargetRef.current = null;
    }
    // A cold start reopens the note that was open at quit, on a phone too,
    // once the list holds it. Anything that opened an item first wins.
    const lastOpen = lastOpenRef.current;
    if (lastOpen !== null && displayNotes.length > 0) {
      lastOpenRef.current = null;
      if (selectedId === null && (displayNotes.some((n) => n.id === lastOpen) || spaceTabs.tabIds.has(lastOpen))) {
        setSelectedId(lastOpen);
        return;
      }
    }
    if (!isDesktop) {
      if (selectedId && !selectionInList) setSelectedId(null);
      return;
    }
    // A note opens only when the person opens it (#823): an open item stays
    // open when the list stops showing it, after a click on a folder, tag,
    // view, or a search. A switch of space closes an item of another space
    // (above). Only an item that is gone, trashed or
    // deleted here or on another device, leaves, and the pane stays empty
    // until the list changes scope.
    if (selectedId !== null && !selectionInList) {
      if (notes.some((n) => n.id === selectedId && n.trashed === 0)) return;
      closedScopeRef.current = listScope;
      setSelectedId(null);
      return;
    }
    // Grid mode: the grid is the primary surface, so never auto-open a note.
    if (gridMode) return;
    if (displayNotes.length === 0) return;
    if (keepsEmptyPane(closedScopeRef.current, listScope, selectedId)) return;
    if (!selectionInList) {
      // Back in a list visited earlier: its item, or the empty pane it was
      // left with. A remembered item that has left the list falls through.
      const back = placeScope === null ? undefined : rememberedSelection(placeScope);
      if (back === null && selectedId === null) return;
      if (back && displayNotes.some((n) => n.id === back)) {
        setSelectedId(back);
        return;
      }
      const first = displayNotes[0];
      if (first) setSelectedId(first.id);
    }
  }, [notes, displayNotes, templateNotes, selectedId, view, gridMode, spaceTabs.tabIds, hideCheckIns, checkInIds, listScope, placeScope, listFocus, listedNotes, scopedActiveNotes, filterSpace, spaceOfFolder]);

  // What each list had open, read back by the effect above. Only an item the
  // list holds is kept: a space switch renders the new list before the old
  // item has left the selection.
  useEffect(() => {
    if (placeScope === null || selectedId === null) return;
    if (displayNotes.some((n) => n.id === selectedId)) rememberSelection(placeScope, selectedId);
  }, [placeScope, selectedId, displayNotes]);

  // "Open items in tabs" works like a browser: the item you open takes the
  // place of the one before it in its tab. Every way of opening an item
  // lands here (a click, J and K, search, a note-link, a new item), because
  // this watches the selection rather than the gestures. A pinned tab keeps
  // its item, so the next one opens in a new tab. An empty draft leaves with
  // its tab, as it would on closing it. The id is followed only once it is in
  // `notes`: the tab list prunes an id it cannot find there. A sidebar click
  // clears the selection before the list picks its first item, so an empty
  // selection keeps the last followed id: that first item takes over the tab
  // you were on instead of opening a new one.
  const tabFollowRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = tabFollowRef.current;
    if (selectedId === prev || selectedId === null) return;
    if (!openItemsInTabs || view === 'trash' || view === 'markdown') {
      tabFollowRef.current = selectedId;
      return;
    }
    const next = notes.find((n) => n.id === selectedId);
    if (!next || next.trashed === 1) return;
    tabFollowRef.current = selectedId;
    if (openTabs.tabIds.has(selectedId)) return;
    // Templates open in their own ephemeral session tab rather than replacing
    // an open note tab, so the tab strip stays in sync and closing the template
    // tab returns straight to the user's note.
    if (next.type === 'template') {
      openTabs.addTabs([selectedId]);
      return;
    }
    // A tab of the other space is never taken over: after a space switch
    // the first item of the new space gets a tab of its own.
    const replaces = prev !== null && spaceTabs.tabIds.has(prev) && !openTabs.pinnedIds.has(prev);
    openTabs.followTab(replaces ? prev : null, selectedId);
    if (replaces) {
      void (async () => {
        if (await discardIfEmpty(prev, true)) { await refresh(); void runSync(); }
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, notes, openItemsInTabs, view, openTabs.tabIds, spaceTabs.tabIds, openTabs.pinnedIds]);
  return { listScope, closedScopeRef, placeScope, lastOpenRef, tabFollowRef };
}

/**
 * Empty-draft discard, editor close guard, folder/space/tag inheritance for new items,
 * and note, tag, view, and bookmark selection handlers.
 */
export function useSelectionActions(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  openTabs: ReturnType<typeof useOpenTabs>;
  editorRef: RefObject<EditorHandle | null>;
  tabsShown: boolean;
  tabFollowRef: RefObject<string | null>;
  refresh: () => Promise<LocalNote[]>;
  runSync: () => Promise<void>;
  setPendingFileScroll: Dispatch<SetStateAction<{ noteId: string; uuid: string; rename?: boolean } | null>>;
  setSearchJumpNudge: Dispatch<SetStateAction<number>>;
  flushEditingBodyRef: RefObject<() => void>;
  setZenMode: Dispatch<SetStateAction<boolean>>;
  setNotesListCollapsed: Dispatch<SetStateAction<boolean>>;
  handleCreateFolder: (name: string, parentId: string | null, space?: SpaceId) => string | null;
}) {
  const {
    shell, settingsBag, spacesBag, openTabs, editorRef, tabsShown, tabFollowRef, refresh, runSync, setPendingFileScroll,
    setSearchJumpNudge, flushEditingBodyRef, setZenMode, setNotesListCollapsed, handleCreateFolder,
  } = args;
  const {
    selectedId, setSelectedId, selectedFolder, setSelectedFolder, selectedTag, setSelectedTag, search, setSearch, view,
    setView, setDrawerOpen,
  } = shell;
  const { userSettings, notes } = settingsBag;
  const { activeSpace, spaceOfFolder, spaceName } = spacesBag;
  /**
   * Called from every code path that moves selection away from a note
   * that might be an empty draft. Trashes it (trashed=1 + dirty=1) so
   * the next sync push carries the flag to every device. Safe to call
   * with any id - non-empty notes are left alone.
   *
   * Why trash instead of hard-delete: this is a GUESS about intent,
   * and it is the only thing in the app that disposes of a note nobody
   * asked it to. It used to hard-delete, on the reasoning that trash
   * "would just move clutter from the main list to the trash list -
   * they'd still have to empty it later". That stopped being true when
   * autoDeleteTrashDays shipped: it defaults to 30 and the purge effect
   * above sweeps expired notes on mount, so trash is self-cleaning and
   * costs the user nothing. A wrong guess is now a row in Trash for 30
   * days instead of a tombstone synced to every device, which is the
   * only failure direction a zero-knowledge app can afford. (#122)
   */
  async function discardIfEmpty(id: string | null, evenWithTab = false): Promise<boolean> {
    if (!id) return false;
    // A draft with its own tab is kept on purpose: a person may open a new
    // note and a new journal entry side by side before typing in either. It
    // goes when its tab closes (closeTabs below).
    if (!evenWithTab && openTabs.tabIds.has(id)) return false;
    // The open editor may still hold the last typing in its save delay.
    // Writing it now queues that save ahead of the trash write below, which
    // judges the row inside its own transaction, so a draft is always judged
    // with its last typing in it.
    editorRef.current?.flushPendingSave();
    // Never auto-delete a note the user already filed away. The desktop
    // auto-select effect makes displayNotes[0] the selection without a
    // click, Trash included, so browsing the trash could turn a
    // recoverable note into a synced tombstone. The deleted check also
    // makes a second discard pass on the same id a no-op instead of
    // re-stamping updatedAt (contextMenus fires two in one tick). Both are
    // checked inside the trash write (trashIfEmpty). (#122)
    //
    // No blob GC here: the note still exists and can be restored, so its
    // images/attachments must stay. The trash purge above GCs them when
    // it permanently deletes the note 30 days from now.
    return trashIfEmpty(id, (n) => isNoteEmpty(n, userSettings));
  }

  /**
   * Discard an untouched empty draft when leaving the editor for a list
   * (Back, Escape, Android Back, or switching view/tag/folder in the drawer).
   * On phones (< md) an unpinned draft's tab closes with it so empty
   * "Untitled" notes never pile up when "Opening an item replaces the current tab" is on
   * (#182).
   */
  async function discardLeftDraft(previousId: string | null): Promise<boolean> {
    const discardPhoneDraft = !tabsShown && previousId !== null && !openTabs.pinnedIds.has(previousId);
    const discarded = await discardIfEmpty(previousId, discardPhoneDraft);
    if (discarded && discardPhoneDraft) {
      openTabs.closeTabs([previousId]);
      if (tabFollowRef.current === previousId) tabFollowRef.current = null;
    }
    return discarded;
  }

  /**
   * Close the editor and drop the draft if it was never touched.
   *
   * The six navigate-away paths (new note, select note/tag/view/folder)
   * each call discardIfEmpty, but closing the editor in place did not:
   * Escape, the mobile back arrow, the grid close X, and the Android
   * back button all cleared selection directly, so an untouched draft
   * survived and piled up in the list. Every close path routes through
   * here now. (#182)
   */
  async function closeEditorNow() {
    const previousId = selectedId;
    clearLastOpen();
    setSelectedId(null);
    const discarded = await discardLeftDraft(previousId);
    if (discarded) {
      await refresh();
      void runSync();
    }
  }

  async function handleCloseEditor() {
    if (requestLeaveVaultEdit(() => void closeEditorNow())) return;
    await closeEditorNow();
  }

  /** The folder a new item files into: the one the user is looking at. The
   *  Unfiled sentinel is a filter, not a folder, so an item created under it
   *  stays unfiled, which is also what keeps it visible there. */
  function inheritedFolderId(): string | null {
    if (selectedFolder) return selectedFolder === UNFILED_ID ? null : selectedFolder;
    return spaceFolderForNew();
  }

  /** The folder an item made outside any folder lands in. Unfiled is
   *  Personal, so in any other active space it files into the space's first
   *  folder, made on the spot when that space has none. */
  function spaceFolderForNew(): string | null {
    if (activeSpace === 'personal') return null;
    return firstRootIn(userSettings.folders, spaceOfFolder, activeSpace) ?? handleCreateFolder(spaceName(activeSpace), null, activeSpace);
  }

  /** The tags a new item carries: the tag the list is filtered by, so the item
   *  appears in the list it was created from. The untagged sentinel is a
   *  filter too, and carries nothing. */
  function inheritedTags(): string[] {
    return selectedTag && selectedTag !== '__untagged__' ? [selectedTag] : [];
  }

  async function handleSelectNote(id: string) {
    // Search-to-file jump: when the active search matches an attachment
    // filename in the clicked note, scroll to that chip on open (GitHub
    // #167). Mirrors the Files-pillar jump for All Items / Notes results.
    // Runs before the same-note early return so re-clicking a result
    // re-jumps.
    const q = search.trim();
    if (q) {
      const note = notes.find((n) => n.id === id);
      const match = textTermsMatcher(q);
      const hit = note
        ? extractFileItems([note]).find((f) => f.kind === 'attachment' && match(f.name))
        : undefined;
      if (hit) setPendingFileScroll({ noteId: id, uuid: hit.uuid });
    }
    // A click on a result re-runs the search-follow effect below, so the
    // open result comes back highlighted after its bar was closed. For a
    // different note the selection changes in the same render, so one click
    // is still one run.
    if (search.trim() || (selectedTag && selectedTag !== '__untagged__')) setSearchJumpNudge((n) => n + 1);
    if (id === selectedId) {
      setDrawerOpen(false);
      return;
    }
    const open = async () => {
      const previousId = selectedId;
      setSelectedId(id);
      setDrawerOpen(false);
      const discarded = await discardIfEmpty(previousId);
      if (discarded) {
        await refresh();
        void runSync();
      }
    };
    // An unsaved vault edit asks before another item takes its place, as closing the editor does.
    if (requestLeaveVaultEdit(() => void open())) return;
    await open();
  }

  async function handleSelectTag(tag: string | null) {
    if (tag && tag !== '__untagged__') {
      // Flush any unsaved inline `#tag` edit so railTagCounts and the filtered
      // list already see it (otherwise a brand-new tag Cmd-clicked before the
      // 300ms save debounce bounces selectedTag back to null).
      editorRef.current?.flushPendingSave();
      flushEditingBodyRef.current();
    }
    const previousId = selectedId;
    setSelectedTag(tag);
    if (tag && tag !== '__untagged__') setSearchJumpNudge((n) => n + 1);
    // The current view and any active folder are kept: a tag, a folder and a
    // pillar compose into one combined filter ("tasks tagged #work inside
    // Stories"), and the list pane names every active one as a chip so none
    // of them can be forgotten. Views that cannot take a vault tag filter
    // (Trash, Home, Calendar and disk-backed Markdown) drop back to All items,
    // the same landing handleSelectFolder uses.
    const nextView: View = viewForFilterPick(view, tag !== null);
    if (nextView !== view) setView(nextView);
    setDrawerOpen(false);
    setNotesListCollapsed(false);
    // The open item stays open on a wide screen (#823).
    if (keepsOpenItem(nextView)) return;
    setSelectedId(null);
    const discarded = await discardLeftDraft(previousId);
    if (discarded) {
      await refresh();
      void runSync();
    }
  }

  async function handleSelectView(next: View) {
    const previousId = selectedId;
    setView(next);
    // Both filters intentionally survive view switches: a tag, a folder and
    // a view compose ("Tasks inside Stories tagged #work"). The sidebar
    // shows all of them as active and the list pane draws a chip per filter.
    // Trash, Home and Calendar are exclusive: Trash lists deleted notes while
    // counts speak for active ones, and Home and Calendar ignore folder and
    // tag filters, so a kept filter would sit visible while filtering nothing.
    if (isFilterExclusiveView(next)) {
      setSelectedFolder(null);
      setSelectedTag(null);
    }
    // A query left in the search field would send Home straight back to
    // All (a search on Home is a search of All).
    if (next === 'dashboard') setSearch('');
    // The Markdown pane has no Exit Zen button and Zen hides the sidebar rail.
    if (next === 'markdown') setZenMode(false);
    setDrawerOpen(false);
    if (next !== 'calendar') setNotesListCollapsed(false);
    // The open item stays open on a wide screen (#823).
    if (keepsOpenItem(next)) return;
    setSelectedId(null);
    const discarded = await discardLeftDraft(previousId);
    if (discarded) {
      await refresh();
      void runSync();
    }
  }

  async function selectBookmarkForEdit(id: string) {
    const previousId = selectedId;
    setSelectedId(id);
    setDrawerOpen(false);
    const discarded = await discardIfEmpty(previousId);
    if (discarded) {
      await refresh();
      void runSync();
    }
  }
  return {
    discardIfEmpty, discardLeftDraft, handleCloseEditor, inheritedFolderId, spaceFolderForNew, inheritedTags,
    handleSelectNote, handleSelectTag, handleSelectView, selectBookmarkForEdit,
  };
}
