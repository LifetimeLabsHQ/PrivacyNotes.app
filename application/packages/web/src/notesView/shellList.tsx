import type { ReactNode, RefObject } from 'react';
import { NewButtonDock } from '../NewButton';
import { ListCoveredContext } from '../viewMode';
import { tabGestures } from '../listItem';
import { PullToSyncContext } from '../pullToSync';
import { SwipeRowActionsContext } from '../swipeRow';
import { FolderGroupLabelsContext, FolderGroupTreeContext, FolderNamesContext } from '../folderNames';
import { ChipFilterContext } from '../chipFilter';
import { SubfoldersSwitchContext } from '../ListFilterChips';
import { CheckInUnitsContext } from '../checkIn';
import { TrackerFocusLinkContext } from '../trackerFocusStore';
import type { useDisplayNotes } from './useDisplayNotes';
import type { useItemLooks } from './useItemLooks';
import type { useContactBookmarkPanes, useTaskFilePanes } from './useListPanes';
import type { useNewMenu } from './useNewMenu';
import type { useStatisticsDoors } from './useSettingsDoors';
import type { useShellState, useSettingsState } from './useShellState';
import type { useSwipeActions } from './useSwipeActions';
import type { useTabActions } from './useTabActions';

type ListInputs = Pick<ReturnType<typeof useItemLooks>, 'chipFilter' | 'subfoldersSwitch' | 'checkInUnits'> & {
  listHidden: boolean;
  chromeHidden: boolean;
  paneOccupied: boolean;
  isPhoneLayout: boolean;
  notesListCollapsed: boolean;
  gridMode: boolean;
  wideScreen: boolean;
  sourcesOnly: boolean;
  listPaneRef: RefObject<HTMLElement | null>;
  listScrimRef: RefObject<HTMLDivElement | null>;
  selectionMode: boolean;
  view: ReturnType<typeof useShellState>['view'];
  openInTab: ReturnType<typeof useTabActions>['openInTab'];
  listPrefs: ReturnType<typeof useSettingsState>['listPrefs'];
  tabsPane: boolean;
  newButtonDock: ReturnType<typeof useNewMenu>['newButtonDock'];
  swipeActions: ReturnType<typeof useSwipeActions>;
  displayState: ReturnType<typeof useDisplayNotes>;
  focusFromPanel: ReturnType<typeof useStatisticsDoors>['focusFromPanel'];
  taskFilePanes: ReturnType<typeof useTaskFilePanes>;
  contactBookmarkPanes: ReturnType<typeof useContactBookmarkPanes>;
  notesList: ReactNode;
  listTabs?: ReactNode;
};

export function renderListPane(args: ListInputs) {
  const {
    listHidden, chromeHidden, paneOccupied, isPhoneLayout, notesListCollapsed, gridMode, wideScreen, sourcesOnly, listPaneRef, listScrimRef,
    selectionMode, view, openInTab, listPrefs, tabsPane, newButtonDock, swipeActions, displayState,
    chipFilter, subfoldersSwitch, checkInUnits, focusFromPanel, taskFilePanes, contactBookmarkPanes, notesList, listTabs,
  } = args;
  const { pullToSyncTarget, swipeActionsForNote } = swipeActions;
  const { folderNames, folderGroupLabels, folderGroupTree } = displayState;
  const { tasksList, filesList, markdownPane } = taskFilePanes;
  const { contactsList, bookmarksList } = contactBookmarkPanes;
  return !listHidden && (!chromeHidden || !paneOccupied || isPhoneLayout) && (!notesListCollapsed || ((gridMode || sourcesOnly) && !paneOccupied) || isPhoneLayout) && (
    <aside
      ref={listPaneRef}
      // Swipe-right anywhere in this pane opens the mobile drawer
      // (the useEdgeSwipe eligibility guard keys off this attribute).
      data-drawer-swipe
      data-pane="list"
      data-selection-mode={selectionMode ? '' : undefined}
      inert={isPhoneLayout && paneOccupied ? true : undefined}
      aria-hidden={isPhoneLayout && paneOccupied ? true : undefined}
      {...tabGestures(target => {
        if (view === 'trash' || view === 'markdown') return;
        const id = target.closest<HTMLElement>('[data-item-id], button, a, input, .pn-chip-pick, [role="checkbox"], [role="button"]')?.dataset.itemId;
        if (id) return () => openInTab([id]);
      })}
      // The docked grid gets the fluid column and keeps its --pn-grid-min
      // floor. Collapsing hides it only while an editor occupies the other
      // column. Otherwise the grid is the sole content.
      data-row-dividers={listPrefs.showDividers ? 'on' : undefined}
      className={`pn-list-panel select-none ${
        gridMode || sourcesOnly
          ? `${paneOccupied ? 'flex max-md:invisible max-md:pointer-events-none max-md:absolute max-md:inset-0 max-md:z-0 md:hidden min-[1400px]:flex min-[1400px]:min-w-[var(--pn-grid-min)]' : tabsPane && !sourcesOnly ? `flex min-[1400px]:min-w-[var(--pn-grid-min)]${notesListCollapsed ? ' min-[1400px]:hidden' : ''}` : 'flex'} flex-1 min-w-0 flex-col bg-surface-1`
          : `${paneOccupied ? 'flex max-md:invisible max-md:pointer-events-none max-md:absolute max-md:inset-0 max-md:z-0 md:flex' : 'flex'} w-full md:w-[var(--pn-list-render)] flex-col shrink-0 bg-surface-1`
      }`}
    >
      {/* Every list pane in one provider: the folder chip on a row or a
          tile is drawn by TagChips, far below any of these panes. */}
      {listTabs}
      <NewButtonDock.Provider value={newButtonDock}>
        <PullToSyncContext.Provider value={pullToSyncTarget}>
          <SwipeRowActionsContext.Provider value={swipeActionsForNote}>
            <FolderNamesContext.Provider value={folderNames}>
              <FolderGroupLabelsContext.Provider value={folderGroupLabels}>
                <FolderGroupTreeContext.Provider value={folderGroupTree}>
                  <ChipFilterContext.Provider value={selectionMode ? null : chipFilter}>
                    <SubfoldersSwitchContext.Provider value={subfoldersSwitch}>
                      <CheckInUnitsContext.Provider value={checkInUnits}>
                        <TrackerFocusLinkContext.Provider value={(id) => void focusFromPanel(id)}>
                          <ListCoveredContext.Provider value={paneOccupied && (isPhoneLayout || (gridMode && !wideScreen))}>
                            {view === 'tasks' ? tasksList : view === 'files' ? filesList : view === 'markdown' ? markdownPane : view === 'bookmarks' ? bookmarksList : view === 'contacts' ? contactsList : notesList}
                          </ListCoveredContext.Provider>
                        </TrackerFocusLinkContext.Provider>
                      </CheckInUnitsContext.Provider>
                    </SubfoldersSwitchContext.Provider>
                  </ChipFilterContext.Provider>
                </FolderGroupTreeContext.Provider>
              </FolderGroupLabelsContext.Provider>
            </FolderNamesContext.Provider>
          </SwipeRowActionsContext.Provider>
        </PullToSyncContext.Provider>
      </NewButtonDock.Provider>
      {isPhoneLayout && (
        <div
          ref={listScrimRef}
          aria-hidden="true"
          className="pn-slide-scrim hidden pointer-events-none absolute inset-0 z-20 bg-black opacity-0 md:hidden"
        />
      )}
    </aside>
  );
}
