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

  // A note the user is working in must not lock under them: while a protected
  // note is open, input carries the unlock window forward. A note shut with Lock
  // is not worked in: input at its gate must not carry it for other notes. An
  // open protected section keeps the window open too, else it shuts mid-typing.
  const inOpenSection = keepsSectionOpen(view, selected, protectedViews, shutViews);
  const selectedIsProtected = (selected?.pinProtected === 1 && !isNoteRelocked(selected.id)) || inOpenSection;
  useEffect(() => {
    if (!selectedIsProtected) return;
    return startPinKeepAlive(userSettings.pinTimeoutMinutes);
  }, [selectedIsProtected, selectedId, userSettings.pinTimeoutMinutes]);

  /**
   * Previous and next note IN THE LIST, for the editor header's chevrons and
   * shortcuts: whatever the list pane or grid shows, filters and sort included
   * (both read `displayNotes`); the tasks pillar has a list of its own.
   * Nothing to step to leaves the arrow disabled, so one helper answers both.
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
   * Whether the wide pane currently holds something. The layout below is
   * written around `selected`, a NOTE, but the Markdown pillar never selects a
   * note (its file lives in `markdownFile`), so `selected` is null there even
   * with a file open and the file pane would stay hidden.
   */
  const [bookmarkFocusSignal, setBookmarkFocusSignal] = useState(0);
  const paneOccupied = selected != null || (view === 'markdown' && markdownFile != null);
  // A grid with nothing open still docks the pane while there are tabs, so the
  // strip stays in reach: only at 1400px and up, never on Home (all widgets).
  // The strip shows once two tabs, or a pinned one, exist; one open item alone
  // draws no strip, and the note gets the row.
  const tabStripShown = tabsShown
    && (spaceTabs.orderedIds.length > 1 || spaceTabs.orderedIds.some(id => openTabs.pinnedIds.has(id)));
  const tabsPane = gridMode && !paneOccupied && view !== 'dashboard' && view !== 'markdown'
    && tabStripShown;
  return { selected, navigateList, bookmarkFocusSignal, setBookmarkFocusSignal, paneOccupied, tabStripShown, tabsPane };
}
