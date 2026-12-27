import type { TFunction } from 'i18next';
import { useEffect, useRef } from 'react';
import { requestLeaveVaultEdit } from '../editorMergeGuard';
import { noteSpace } from '../spaces';
import { otherSide, useSideHistory, type Side } from './sideBySide';
import type { useNoteLists } from './useNoteLists';
import { switchToNoteSpace, type useNoteReveal } from './useNoteNavigation';
import type { useSelectionActions, useSelectionEffects } from './useSelection';
import type { useShellState, useSettingsState } from './useShellState';
import type { useSideBySide } from './useSideBySide';
import type { useSpacesState } from './useSpacesState';
import type { useTabActions } from './useTabActions';

export function useTabPreferences(args: {
  shell: ReturnType<typeof useShellState>;
  tabsShown: boolean;
  openTabs: ReturnType<typeof useNoteLists>['openTabs'];
  closeTabs: ReturnType<typeof useTabActions>['closeTabs'];
  notes: ReturnType<typeof useSettingsState>['notes'];
  tabFollowRef: ReturnType<typeof useSelectionEffects>['tabFollowRef'];
}) {
  const { shell, tabsShown, openTabs, closeTabs, notes, tabFollowRef } = args;
  const { mobileTabsOpen, setMobileTabsOpen, openItemsInTabs, selectedId, view } = shell;

  // Close the phone tab switcher automatically if the window widens to md+
  // (where the desktop TabStrip takes over).
  useEffect(() => {
    if (tabsShown && mobileTabsOpen) setMobileTabsOpen(false);
  }, [tabsShown, mobileTabsOpen]);

  // The switch acts on the strip at once, so it reads as on or off. Off
  // closes every tab that is not pinned; the open item stays on screen. On
  // gives the open item its tab without waiting for the next one opened.
  const tabsSettingRef = useRef(openItemsInTabs);
  useEffect(() => {
    if (tabsSettingRef.current === openItemsInTabs) return;
    tabsSettingRef.current = openItemsInTabs;
    if (!openItemsInTabs) {
      const ids = openTabs.tabs.filter((n) => !openTabs.pinnedIds.has(n.id)).map((n) => n.id);
      if (ids.length) closeTabs(ids.filter((id) => id !== selectedId), ids);
      return;
    }
    if (selectedId === null || view === 'trash' || view === 'markdown' || openTabs.tabIds.has(selectedId)) return;
    const open = notes.find((n) => n.id === selectedId);
    if (!open || open.trashed === 1) return;
    tabFollowRef.current = selectedId;
    openTabs.followTab(null, selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openItemsInTabs]);
}

export function usePaneHistory(args: {
  shell: ReturnType<typeof useShellState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  sidePane: ReturnType<typeof useSideBySide>;
  notes: ReturnType<typeof useSettingsState>['notes'];
  openTabs: ReturnType<typeof useNoteLists>['openTabs'];
  tabFollowRef: ReturnType<typeof useSelectionEffects>['tabFollowRef'];
  openTemplate: ReturnType<typeof useNoteReveal>['openTemplate'];
  selectBookmarkForEditNow: ReturnType<typeof useSelectionActions>['selectBookmarkForEditNow'];
  t: TFunction<'notes'>;
}) {
  const {
    shell, spacesBag, sidePane, notes, openTabs, tabFollowRef, openTemplate, selectBookmarkForEditNow, t,
  } = args;
  const { selectedId, view, setView, flashToast, linkTargetRef } = shell;
  const { filterSpace, spaceOfFolder, setActiveSpace, spaceName } = spacesBag;
  const { sideView, focusAt, paired, lastFocusRef } = sidePane;

  // Back and forward through opened items (GitHub #331, #968, #1109). Each
  // side-by-side column keeps its own stack so moving focus never pushes or
  // bounces between panes, and a step leaves the middle list (pillar, folder,
  // tag, search) alone - only Trash and Markdown leave for All, the same rule
  // tab clicks follow. A trashed item or the item currently open in the other
  // pane is skipped.
  const canOpenHistoryItem = (_side: Side, id: string) => {
    const n = notes.find((x) => x.id === id);
    return Boolean(n && n.trashed !== 1);
  };
  const {
    left: leftHistory,
    right: rightHistory,
    stepFocused: historyStep,
    recent: recentItems,
  } = useSideHistory({
    selectedId,
    sideView,
    hasPair: openTabs.pair !== null,
    focusAt,
    open(side, id, retry) {
      const n = notes.find((x) => x.id === id);
      if (!n || n.trashed === 1) return false;
      if (sideView && sideView.pair[otherSide(side)] === id) return false;
      const replaced = paired && sideView ? sideView.pair[side] : selectedId;
      const target = filterSpace ? noteSpace(n, spaceOfFolder) : undefined;
      const switches = !!target && target !== filterSpace;
      if (id !== replaced && requestLeaveVaultEdit(retry, (key) => switches || key === replaced)) return 'pending';
      lastFocusRef.current = side;
      if (sideView) {
        // Keep tab-follow attached to the stepping side even if the click
        // lands before pointerdown has committed a focus swap.
        tabFollowRef.current = sideView.pair[side];
      }
      if (n.type === 'template') {
        openTemplate(n.id);
        return true;
      }
      if (view === 'trash' || view === 'markdown') setView('home');
      switchToNoteSpace(target, { filterSpace, setActiveSpace, spaceName, flashToast, t });
      linkTargetRef.current = n.id;
      void selectBookmarkForEditNow(n.id);
      return true;
    },
    canOpen: canOpenHistoryItem,
  });

  return { leftHistory, rightHistory, historyStep, recentItems };
}
