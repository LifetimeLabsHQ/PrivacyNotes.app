import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { LocalNote } from '../db';
import type { useContextMenu } from '../ContextMenu';
import { NewButtonDock } from '../NewButton';
import { CollapsedSidebar } from '../CollapsedSidebar';
// Static, never lazy: a test holds the rule and why.
import { MarkdownRail } from '../markdownFolder/MarkdownRail';
import { MobileDrawer } from './MobileDrawer';
import type { useCalendarData } from './useCalendarData';
import type { useEditorChrome } from './useEditorChrome';
import type { useFolderActions } from './useFolderActions';
import type { useMarkdownPillar } from './useMarkdownPillar';
import type { useNewMenu } from './useNewMenu';
import type { useNoteLists } from './useNoteLists';
import type { useSectionLock } from './useSectionLock';
import type { useSelectionActions } from './useSelection';
import type { useShellLayout } from './useShellLayout';
import type { useShellState, useSettingsState } from './useShellState';
import type { useSidebarPanels } from './useSidebarPanels';
import type { useSpaceMoves } from './useSpaceMoves';

type RailInputs = {
  chromeHidden: boolean;
  sidebarCollapsed: boolean;
  sideNewDock: ReturnType<typeof useNewMenu>['sideNewDock'];
};

export function renderExpandedSidebar(args: RailInputs & {
  gridMode: boolean;
  selected: LocalNote | null;
  tagsRail: ReturnType<typeof useSidebarPanels>['tagsRail'];
}) {
  const { chromeHidden, sidebarCollapsed, gridMode, selected, sideNewDock, tagsRail } = args;
  return !chromeHidden && !sidebarCollapsed && (
    // Width formulas live in the --pn-sidebar-render vars on the root
    // div; the dock variant tightens the cap in docked-grid so the
    // grid keeps its floor.
    <aside data-pane="sidebar" className={`pn-sidebar hidden lg:flex w-[var(--pn-sidebar-render)] ${gridMode && selected ? 'min-[1400px]:w-[var(--pn-sidebar-render-dock)] ' : ''}flex-col shrink-0 bg-surface-0 select-none`}>
      <NewButtonDock.Provider value={sideNewDock}>{tagsRail}</NewButtonDock.Provider>
    </aside>
  );
}

type CollapsedInputs = RailInputs & Pick<ReturnType<typeof useShellLayout>, 'chooseSidebarCollapsed' | 'setNotesListCollapsed'>
  & Pick<ReturnType<typeof useFolderActions>, 'effectiveBrowseMode' | 'handleBrowseChange'>
  & Pick<ReturnType<typeof useMarkdownPillar>,
    'markdownDir' | 'markdownDirFilter' | 'markdownTagFilter' | 'markdownTags' | 'setMarkdownDirFilter' | 'setMarkdownTagFilter'
  > & {
    sidebarPanels: ReturnType<typeof useSidebarPanels>;
    view: ReturnType<typeof useShellState>['view'];
    sectionLockControls: ReturnType<typeof useSectionLock>['sectionLockControls'];
    onOpenViewTab?: (view: import('../views').View) => void;
    spacesRail: ReturnType<typeof useSpaceMoves>['spacesRail'];
    handleSelectView: ReturnType<typeof useSelectionActions>['handleSelectView'];
    setSideNewSlot: ReturnType<typeof useEditorChrome>['setSideNewSlot'];
    setQuickSwitcherQuery: Dispatch<SetStateAction<string | null>>;
    railCounts: ReturnType<typeof useCalendarData>['railCounts'];
    trashedNotes: ReturnType<typeof useNoteLists>['trashedNotes'];
    userSettings: ReturnType<typeof useSettingsState>['userSettings'];
  };

export function renderCollapsedSidebar(args: CollapsedInputs) {
  const {
    chromeHidden, sidebarCollapsed, sideNewDock, sidebarPanels, view, sectionLockControls, onOpenViewTab, spacesRail, handleSelectView,
    setSideNewSlot, setQuickSwitcherQuery, chooseSidebarCollapsed, effectiveBrowseMode, handleBrowseChange,
    markdownDir, markdownDirFilter, markdownTagFilter, markdownTags, setMarkdownDirFilter, setMarkdownTagFilter,
    setNotesListCollapsed, railCounts, trashedNotes, userSettings,
  } = args;
  const { logoTargetView, onLogoContextMenu, sidebarBrowse } = sidebarPanels;
  return !chromeHidden && sidebarCollapsed && (
    <aside className="hidden lg:flex w-[var(--pn-rail-w,52px)] flex-col shrink-0 bg-surface-0 border-e border-divider select-none">
      <NewButtonDock.Provider value={sideNewDock}>
        <CollapsedSidebar
          sectionLock={sectionLockControls}
          onOpenViewTab={onOpenViewTab}
          spaces={spacesRail}
          view={view}
          logoTargetView={logoTargetView}
          onLogoContextMenu={onLogoContextMenu}
          handleSelectView={handleSelectView}
          newSlotRef={setSideNewSlot}
          onJump={() => setQuickSwitcherQuery('')}
          onExpandToTags={() => {
            chooseSidebarCollapsed(false);
            if (effectiveBrowseMode !== 'tags') handleBrowseChange('tags');
          }}
          onExpandToFolders={() => {
            chooseSidebarCollapsed(false);
            if (effectiveBrowseMode !== 'folders') handleBrowseChange('folders');
          }}
          browse={sidebarBrowse}
          markdownFlyout={view === 'markdown' && markdownDir ? {
            hasSelectedDir: markdownDirFilter !== null,
            hasSelectedTag: markdownTagFilter !== null,
            render: (section, onPick) => (
              <MarkdownRail
                section={section}
                entries={markdownDir.entries}
                tags={markdownTags.counts}
                selectedDir={markdownDirFilter}
                onSelectDir={(dir) => { setMarkdownDirFilter(dir); setNotesListCollapsed(false); onPick(); }}
                selectedTag={markdownTagFilter}
                onSelectTag={(tag) => { setMarkdownTagFilter(tag); setNotesListCollapsed(false); onPick(); }}
              />
            ),
          } : undefined}
          viewCounts={railCounts}
          trashedCount={trashedNotes.length}
          hiddenViews={userSettings.hiddenViews}
        />
      </NewButtonDock.Provider>
    </aside>
  );
}

export function renderMobileDrawer(args: {
  shell: ReturnType<typeof useShellState>;
  paneOccupied: boolean;
  isPhoneLayout: boolean;
  chromeHidden: boolean;
  mobileKeyboard: boolean;
  ctxMenuStateRef: RefObject<ReturnType<typeof useContextMenu>['state']>;
  tagsRail: ReturnType<typeof useSidebarPanels>['tagsRail'];
}) {
  const { shell, paneOccupied, isPhoneLayout, chromeHidden, mobileKeyboard, ctxMenuStateRef, tagsRail } = args;
  const { drawerOpen, setDrawerOpen, showSettings } = shell;
  return (
    <MobileDrawer
      open={drawerOpen}
      onOpen={() => setDrawerOpen(true)}
      onClose={() => setDrawerOpen(false)}
      canDragOpen={!showSettings && (!paneOccupied || !isPhoneLayout) && !chromeHidden && !mobileKeyboard}
      hasContextMenu={() => !!ctxMenuStateRef.current}
    >
      {tagsRail}
    </MobileDrawer>
  );
}
