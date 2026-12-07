import { keepsSectionOpen } from '../sectionLock';
import { isNoteRelocked } from '../pin';
import { useEffect, useCallback, useState } from 'react';
import { startPinKeepAlive } from '../pinKeepAlive';
import type { OpenedMarkdownFile } from '../markdownFolder/types';
import type { useNoteLists } from './useNoteLists';
import type { useShellState, useSettingsState } from './useShellState';
import type { useDisplayNotes } from './useDisplayNotes';

/**
 * The open item and what hangs on it: the PIN keep-alive, the neighbours the list keys walk, the bookmark focus signal,
 * and whether the pane and the tab strip show.
 */
export function useOpenItem(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  noteLists: ReturnType<typeof useNoteLists>;
  displayState: ReturnType<typeof useDisplayNotes>;
  handleSelectNote: (id: string) => Promise<void>;
  markdownFile: OpenedMarkdownFile | null;
  tabsShown: boolean;
  gridMode: boolean;
}) {
  const { shell, settingsBag, noteLists, displayState, handleSelectNote, markdownFile, tabsShown, gridMode } = args;
  const { selectedId, view } = shell;
  const { notes, protectedViews, shutViews, userSettings } = settingsBag;
  const { spaceTabs, openTabs } = noteLists;
  const { taskContainingNotes, displayNotes } = displayState;
  const selected = notes.find((n) => n.id === selectedId) ?? null;

  // A note the user is working in must not lock under them, so while a
  // protected note is the open one, input carries the unlock window forward.
  // The watch ends when that note stops being the open one, which is when the
  // window starts running out again (issue #254).
  // A note shut with Lock is not being worked in: input at its gate must not
  // carry the window forward for the other protected notes (#723).
  // An open protected section keeps the window open while the person works
  // in it, as an open protected note does; otherwise the section would shut
  // mid-typing. Cost: that work keeps protected notes open too.
  // Spec: docs/internal/specs/section-lock.md (section 7)
  const inOpenSection = keepsSectionOpen(view, selected, protectedViews, shutViews);
  const selectedIsProtected = (selected?.pinProtected === 1 && !isNoteRelocked(selected.id)) || inOpenSection;
  useEffect(() => {
    if (!selectedIsProtected) return;
    return startPinKeepAlive(userSettings.pinTimeoutMinutes);
  }, [selectedIsProtected, selectedId, userSettings.pinTimeoutMinutes]);

  /**
   * Previous and next note IN THE LIST, for the editor header's two
   * chevrons and their shortcuts (GitHub #246).
   *
   * "The list" is whatever the list pane is showing, filters and sort
   * included, which is also what the grid renders - both read
   * `displayNotes`, so the arrows follow either without knowing which is
   * on screen. The tasks pillar is the one view with a list of its own.
   *
   * Bookmarks now open their detail pane on selection just like every other
   * item (#981, #1027), so the prev/next arrows step through them normally.
   * Nothing to step to leaves the arrow disabled, so it never promises a
   * move it will not make - which is why one helper answers both questions.
   */
  const neighbourNoteId = useCallback((step: -1 | 1) => {
    // The same list the effect above mirrors into displayNotesRef, read
    // directly because that ref is created further down, by useMultiSelect.
    const list = view === 'tasks' ? taskContainingNotes : displayNotes;
    const from = selectedId ? list.findIndex((n) => n.id === selectedId) : -1;
    if (from < 0) return null;
    for (let i = from + step; i >= 0 && i < list.length; i += step) {
      const n = list[i];
      if (!n) continue;
      return n.id;
    }
    return null;
  }, [view, taskContainingNotes, displayNotes, selectedId]);
  const navigateList = useCallback((direction: 'prev' | 'next') => {
    const id = neighbourNoteId(direction === 'prev' ? -1 : 1);
    if (!id) return;
    void handleSelectNote(id);
  }, [neighbourNoteId]);

  /**
   * Whether the wide pane currently holds something.
   *
   * The two-pane layout below is written around `selected`, which is a NOTE.
   * The Markdown pillar never selects a note - what it opens lives in
   * `markdownFile` - so `selected` is null there even with a file open, and the
   * layout drew the wrong conclusion twice: below `md` the list kept the full
   * width and the file pane stayed hidden, so opening a file looked like
   * nothing happened; in grid mode the file pane was hidden at EVERY width.
   */
  const [bookmarkFocusSignal, setBookmarkFocusSignal] = useState(0);
  const paneOccupied = selected != null || (view === 'markdown' && markdownFile != null);
  // A grid with nothing open still docks the pane beside it while there are
  // tabs, so the tab strip stays in reach (#789). Only where the grid keeps
  // room beside it (1400px and up), and never on Home, which is all widgets.
  // Spec: docs/internal/specs/note-tabs.md
  // The strip shows once there is something to switch between: two tabs, or a
  // pinned one (which stays when its item is closed). One open item alone
  // draws no strip, and the note gets the row.
  // Spec: docs/internal/specs/note-tabs.md (section 3)
  const tabStripShown = tabsShown
    && (spaceTabs.tabs.length > 1 || spaceTabs.tabs.some((n) => openTabs.pinnedIds.has(n.id)));
  const tabsPane = gridMode && !paneOccupied && view !== 'dashboard' && view !== 'markdown'
    && tabStripShown;
  return { selected, navigateList, bookmarkFocusSignal, setBookmarkFocusSignal, paneOccupied, tabStripShown, tabsPane };
}
