import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { isStandaloneType } from '../tasks/standaloneType';
import { rememberOpenNote } from '../appReLock';
import type { LocalNote } from '../db';
import type { EditorHandle } from '../Editor';
import { requestLeaveVaultEdit } from '../editorMergeGuard';
import { extractFileItems } from '../filesListModel';
import { UNFILED_ID } from '../folders';
import { mayWriteUnstamped, signedOutSince, signInStamp } from '../liveSignIn';
import { LocalSealKeyMissing } from '../localSeal';
import { getNote, trashIfEmpty, updateNote } from '../notesRepo';
import { deriveTitleFromContent, hasStructuredBody, isNoteEmpty } from '../notesViewUtils';
import { firstRootIn, inSpace, type SpaceId } from '../spaces';
import { textTermsMatcher } from '../textMatch';
import type { TrackerFocus } from '../trackerFocusStore';
import { hasOpenOverlay } from '../useEscapeToClose';
import { isFilterExclusiveView, viewForFilterPick, type View } from '../views';
import { closesOnSpaceSwitch, keepsEmptyPane, keepsOpenItem, listScopeKey } from './closedPane';
import {
  clearLastOpen, readLastOpen, readReopenLastOpen, rememberSelection, rememberedSelection,
  rememberSpaceSelection, rememberedSpaceSelection,
  rememberViewFilter, rememberedViewFilter, writeLastOpen,
} from './listPlace';
import type { useDisplayNotes } from './useDisplayNotes';
import type { useEditorPaneState } from './useEditorPaneState';
import type { useListScope } from './useListScope';
import type { useNoteLists } from './useNoteLists';
import type { useOpenTabs } from './useOpenTabs';
import type { useSettingsState, useShellState } from './useShellState';
import type { useSpacesState } from './useSpacesState';
import type { ViewTabId } from './tabTargets';

function acceptsFilters(view: View): boolean {
  return !isFilterExclusiveView(view) && view !== 'markdown';
}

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
  const { pendingTaskInputFocus, taskInputRef, pendingFocus, pendingNoteFocus, noteFocusTick, focusBody } = paneState;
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

  // Focuses the open editor without scrolling after Ninja opens or switches to
  // a note. Uses timers rather than rAF so an occluded desktop window (e.g.
  // summoned from global Ninja) still focuses, retries briefly while large
  // notes resolve editorDocCache, and stops if another field or overlay takes
  // focus first.
  useEffect(() => {
    const targetId = pendingNoteFocus?.current;
    if (!targetId) return;
    pendingNoteFocus.current = null;
    if (selectedId !== targetId) return;
    let cancelled = false;
    let moved = false;
    let timer = 0;
    let tries = 10;
    const onFocusIn = () => { moved = true; };
    const stop = () => document.removeEventListener('focusin', onFocusIn);
    document.addEventListener('focusin', onFocusIn);
    const schedule = (ms: number) => { timer = window.setTimeout(attempt, ms); };
    const attempt = () => {
      if (cancelled) return;
      if (moved || hasOpenOverlay()) { stop(); return; }
      const active = document.activeElement;
      if (active && active !== document.body && active !== document.documentElement) { stop(); return; }
      if (focusBody({ preventScroll: true })) { stop(); return; }
      if (--tries > 0) schedule(16);
      else stop();
    };
    schedule(0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      stop();
    };
  }, [selectedId, noteFocusTick, focusBody, pendingNoteFocus]);

  // Hand the open note to the app lock, which unmounts this whole view when it
  // re-locks and gives the note back on the way in.
  // The same note is also kept on this device for the next cold start.
  useEffect(() => {
    if (selectedId && allNotes.some((n) => n.id === selectedId && n.type === 'template')) return;
    rememberOpenNote(selectedId);
    if (selectedId) writeLastOpen(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only track selection changes; allNotes is read for template exclusion.
  }, [selectedId]);

  // Opening names an existing untitled note. Leaving catches a new note
  // that started empty. Read the stored row so a title typed since opening
  // wins. Sign-out can unmount the view after the local key is gone.
  useEffect(() => {
    const id = selectedId;
    if (!id || !mayWriteUnstamped()) return;
    const stamp = signInStamp();
    const ended = () => signedOutSince(stamp);
    const commitDerivedTitle = async () => {
      const n = await getNote(id);
      if (!n || ended()) return;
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
      if (!ended()) scheduleSync();
    };
    const commit = () => {
      if (ended()) return;
      void commitDerivedTitle().catch((error: unknown) => {
        // A pending IndexedDB request can finish after sign-out clears the key.
        if (error?.constructor !== LocalSealKeyMissing || !ended()) throw error;
      });
    };
    commit();
    return commit;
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
  activeListViewTab?: ViewTabId | null;
  refresh: () => Promise<LocalNote[]>;
  runSync: () => Promise<void>;
  discardIfEmpty: (id: string | null, evenWithTab?: boolean) => Promise<boolean>;
}) {
  const {
    shell, noteLists, scopeBag, displayState, filterSpace, spaceOfFolder, notes, listFocus, gridMode, activeListViewTab, refresh, runSync, discardIfEmpty,
  } = args;
  const { view, selectedFolder, selectedTag, search, selectedId, linkTargetRef, setSelectedId, openItemsInTabs } = shell;
  const { templateNotes, listedNotes, spaceTabs, openTabs } = noteLists;
  const { hideCheckIns, checkInIds, healthOnlyIds } = scopeBag;
  const { displayNotes, scopedActiveNotes, browsingFolders, folderGroupTree } = displayState;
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
  const [initialClosed] = useState(() => selectedId === null && !readReopenLastOpen() ? listScope : null);
  const closedScopeRef = useRef<string | null>(initialClosed);
  // The same scope without the search, which keeps no place: what a return to
  // this view, folder, tag and space brings back.
  const placeScope = search ? null : listScopeKey(view, selectedFolder, selectedTag, filterSpace, '');
  // The note open at the last quit, offered once the list has loaded. A
  // re-lock hands its own note back through the first selection instead.
  const lastOpenRef = useRef<string | null>(selectedId === null ? readLastOpen() : null);
  const spaceReturnPendingRef = useRef<SpaceId | null>(null);
  const seenFiltersRef = useRef({ filterSpace, view, selectedFolder, selectedTag, listScope, selectedId });
  useEffect(() => {
    const previous = seenFiltersRef.current;
    seenFiltersRef.current = { filterSpace, view, selectedFolder, selectedTag, listScope, selectedId };
    if (previous.filterSpace !== filterSpace) {
      if (previous.filterSpace !== null && selectedId !== null) {
        const openNote = notes.find((n) => n.id === selectedId);
        if (openNote && openNote.trashed === 0 && inSpace(openNote, previous.filterSpace, spaceOfFolder)) {
          rememberSpaceSelection(previous.filterSpace, selectedId);
        }
      }
      spaceReturnPendingRef.current = filterSpace;
    }
    // Chip clears bypass the handlers. Ignore old chips during a switch,
    // except when picking a folder takes an exclusive view to All items.
    const folderChanged = previous.selectedFolder !== selectedFolder;
    const folderPick = folderChanged && selectedFolder !== null && viewForFilterPick(previous.view) === view;
    const filterEdit = previous.view === view && (folderChanged || previous.selectedTag !== selectedTag);
    if (previous.filterSpace === filterSpace && acceptsFilters(view) && (filterEdit || folderPick)) {
      rememberViewFilter(filterSpace, view, { folder: selectedFolder, tag: selectedTag });
    }
    // A switch of space closes an item the new space does not hold (#1160),
    // on every view and screen. With nothing open, the lines below then
    // bring back what the new space had open, or its first item.
    if (selectedId !== null && closesOnSpaceSwitch(notes.find((n) => n.id === selectedId), previous.filterSpace, filterSpace, spaceOfFolder)) {
      closedScopeRef.current = null;
      setSelectedId(null);
      return;
    }
    if (selectedId !== null) {
      closedScopeRef.current = null;
      spaceReturnPendingRef.current = null;
    }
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
      spaceReturnPendingRef.current = null;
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
    // An explicit jump can beat the index or tab strip. A translation may
    // never match, so a later search or list change must end the wait too.
    if (linkTargetRef.current !== null) {
      if (selectedId === linkTargetRef.current && !selectionInList) {
        const opening = previous.selectedId !== selectedId;
        const target = notes.find(n => n.id === selectedId);
        const stillHere = target ? view === 'trash' || !target.trashed : opening || !notes.length;
        if (stillHere && (opening || previous.listScope === listScope)) return;
      }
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
      spaceReturnPendingRef.current = null;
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
    if (gridMode) {
      spaceReturnPendingRef.current = null;
      return;
    }
    if (keepsEmptyPane(closedScopeRef.current, listScope, selectedId)) {
      spaceReturnPendingRef.current = null;
      return;
    }
    // Returning to a space restores its prior in-scope active tab before
    // falling back to list auto-selection, so a tab from another pillar
    // (e.g. a journal open while browsing Notes) is preserved instead of
    // replaced or joined by an extra tab (#1468).
    if (spaceReturnPendingRef.current === filterSpace) {
      spaceReturnPendingRef.current = null;
      if (selectedId === null && filterSpace !== null) {
        const prior = rememberedSpaceSelection(filterSpace);
        if (prior === null) return;
        if (prior && spaceTabs.tabIds.has(prior)) {
          const priorNote = notes.find((n) => n.id === prior);
          if (priorNote && priorNote.trashed === 0 && inSpace(priorNote, filterSpace, spaceOfFolder)) {
            setSelectedId(prior);
            return;
          }
        }
      }
    }
    if (displayNotes.length === 0) return;
    if (!selectionInList) {
      // Back in a list visited earlier: its item, or the empty pane it was
      // left with. A remembered item that has left the list falls through.
      const back = placeScope === null ? undefined : rememberedSelection(placeScope);
      if (back === null && selectedId === null) return;
      if (back && displayNotes.some((n) => n.id === back)) {
        setSelectedId(back);
        return;
      }
      // Auto-selecting a descendant would unfold its branch on first visit.
      const mixedPins = displayNotes[0]?.starred === 1 && displayNotes.at(-1)?.starred !== 1;
      const first = browsingFolders && !mixedPins
        ? displayNotes.find(n => !n.folderId || !folderGroupTree.nodes.get(n.folderId)?.parentId)
        : displayNotes[0];
      if (first) setSelectedId(first.id);
    }
  }, [notes, displayNotes, browsingFolders, folderGroupTree, templateNotes, selectedId, view, selectedFolder, selectedTag, gridMode, spaceTabs.tabIds, hideCheckIns, checkInIds, listScope, placeScope, listFocus, listedNotes, scopedActiveNotes, filterSpace, spaceOfFolder]);

  // What each list and space had open, read back by the effect above. Only an
  // item in scope is kept: a space switch renders the new list before the old
  // item has left the selection.
  useEffect(() => {
    if (selectedId === null) return;
    if (placeScope !== null && displayNotes.some((n) => n.id === selectedId)) {
      rememberSelection(placeScope, selectedId);
    }
    if (filterSpace !== null) {
      const openNote = notes.find((n) => n.id === selectedId);
      if (openNote && openNote.trashed === 0 && inSpace(openNote, filterSpace, spaceOfFolder)) {
        rememberSpaceSelection(filterSpace, selectedId);
      }
    }
  }, [placeScope, selectedId, displayNotes, filterSpace, notes, spaceOfFolder]);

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
    if (activeListViewTab) {
      tabFollowRef.current = null;
      return;
    }
    if (!openItemsInTabs || view === 'trash' || view === 'markdown') {
      tabFollowRef.current = selectedId;
      return;
    }
    const next = notes.find((n) => n.id === selectedId);
    if (!next || next.trashed === 1) return;
    // A manager overlay never takes over the last document tab.
    if (next.type === 'taskGroup' || (view === 'tasks' && isStandaloneType(next.type))) return;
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
  }, [selectedId, notes, openItemsInTabs, view, activeListViewTab, openTabs.tabIds, spaceTabs.tabIds, openTabs.pinnedIds]);
  function rememberClosedPane() {
    closedScopeRef.current = listScope;
    if (placeScope !== null) rememberSelection(placeScope, null);
    if (filterSpace !== null) rememberSpaceSelection(filterSpace, null);
  }
  return { listScope, closedScopeRef, placeScope, lastOpenRef, tabFollowRef, rememberClosedPane };
}

/**
 * Empty-draft discard, editor close guard, folder/space/tag inheritance for new items,
 * and note, tag, view, and bookmark selection handlers.
 */
export function useSelectionActions(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  otherPane?: () => string | null;
  openTabs: ReturnType<typeof useOpenTabs>;
  editorRef: RefObject<EditorHandle | null>;
  tabsShown: boolean;
  tabFollowRef: RefObject<string | null>;
  rememberClosedPane: () => void;
  refresh: () => Promise<LocalNote[]>;
  runSync: () => Promise<void>;
  setPendingFileScroll: Dispatch<SetStateAction<{ noteId: string; uuid: string; rename?: boolean } | null>>;
  setSearchJumpNudge: Dispatch<SetStateAction<number>>;
  flushEditingBodyRef: RefObject<() => void>;
  setZenMode: Dispatch<SetStateAction<boolean>>;
  setNotesListCollapsed: Dispatch<SetStateAction<boolean>>;
  setActiveViewTab?: Dispatch<SetStateAction<ViewTabId | null>>;
  handleCreateFolder: (name: string, parentId: string | null, space?: SpaceId, firstOnly?: boolean) => string | null;
}) {
  const {
    shell, settingsBag, spacesBag, openTabs, editorRef, tabsShown, tabFollowRef, rememberClosedPane, refresh, runSync, setPendingFileScroll,
    setSearchJumpNudge, flushEditingBodyRef, setZenMode, setNotesListCollapsed, setActiveViewTab, handleCreateFolder, otherPane,
  } = args;
  const {
    selectedId, setSelectedId, selectedFolder, setSelectedFolder, selectedTag, setSelectedTag, search, setSearch, view,
    setView, setDrawerOpen,
  } = shell;
  const { userSettings, notes } = settingsBag;
  const { activeSpace, spaceOfFolder, spaceName } = spacesBag;
  // An empty draft is only a guess at intent. Trash lets the user undo a
  // wrong guess before it becomes a permanent deletion on every device.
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

  // Closing in place must discard empty drafts just like navigating away.
  async function closeEditorNow() {
    const previousId = selectedId;
    if (tabsShown) rememberClosedPane();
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

  // Documents need a folder outside Personal, even in a space's task-only Unfiled view.
  function inheritedFolderId(createMissing = true): string | null | false {
    if (selectedFolder && selectedFolder !== UNFILED_ID) return selectedFolder;
    return spaceFolderForNew(createMissing);
  }

  /** The folder an item made outside any folder lands in. Unfiled is
   *  Personal, so in any other active space it files into the space's first
   *  folder, made on the spot when that space has none. */
  function spaceFolderForNew(createMissing = true): string | null | false {
    if (activeSpace === 'personal') return null;
    return firstRootIn(userSettings.folders, spaceOfFolder, activeSpace)
      ?? (createMissing ? handleCreateFolder(spaceName(activeSpace), null, activeSpace, true) ?? false : null);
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
    if (id !== otherPane?.() && requestLeaveVaultEdit(() => void open(), (leaving) => leaving === selectedId)) return;
    await open();
  }

  async function handleSelectTag(tag: string | null) {
    if (!keepsOpenItem(viewForFilterPick(view, tag !== null)) && requestLeaveVaultEdit(() => void handleSelectTagNow(tag))) return;
    await handleSelectTagNow(tag);
  }

  async function handleSelectTagNow(tag: string | null) {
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
    const nextView: View = viewForFilterPick(view, tag !== null);
    if (nextView !== view) {
      setView(nextView);
      setSelectedFolder(null);
    }
    rememberViewFilter(spacesBag.filterSpace, nextView, { folder: nextView === view ? selectedFolder : null, tag });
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

  async function handleSelectView(next: View, onSelect?: () => void) {
    // A view change can come from a notification. A wide list keeps an
    // embedded editor, but leaves a task dialog even on a wide screen.
    const closesEditor = !keepsOpenItem(next);
    if ((closesEditor || (view === 'tasks' && next !== 'tasks')) &&
        requestLeaveVaultEdit(() => void handleSelectViewNow(next, onSelect), () => closesEditor)) return;
    await handleSelectViewNow(next, onSelect);
  }

  async function handleSelectViewNow(next: View, onSelect?: () => void) {
    const previousId = selectedId;
    if (next !== view) {
      setActiveViewTab?.(null);
      if (acceptsFilters(view)) {
        rememberViewFilter(spacesBag.filterSpace, view, { folder: selectedFolder, tag: selectedTag });
      }
    }
    setView(next);
    if (!acceptsFilters(next)) {
      setSelectedFolder(null);
      setSelectedTag(null);
    } else if (next !== view) {
      const saved = rememberedViewFilter(spacesBag.filterSpace, next);
      if (saved || selectedFolder || selectedTag) {
        const folder = saved?.folder ?? null;
        const available = folder === null || folder === UNFILED_ID || spacesBag.spaceFolderList.some(f => f.id === folder);
        setSelectedFolder(available ? folder : null);
        setSelectedTag(saved?.tag ?? null);
      }
    }
    onSelect?.();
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
    if (id !== selectedId && id !== otherPane?.() && requestLeaveVaultEdit(() => void selectBookmarkForEditNow(id), (leaving) => leaving === selectedId)) return;
    await selectBookmarkForEditNow(id);
  }

  async function selectBookmarkForEditNow(id: string) {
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
    handleSelectNote, handleSelectTag, handleSelectView, selectBookmarkForEdit, selectBookmarkForEditNow,
  };
}
