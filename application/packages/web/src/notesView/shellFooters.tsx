import type { Dispatch, SetStateAction } from 'react';
import { proUnlocked } from '../demo';
import { toLocalIso, type DayIndex } from '../notesViewUtils';
import type { LocalNote } from '../db';
import type { HelpMenuActions } from '../HelpMenu';
import { FullFooter, MiniFooter, type FooterStats, type FooterStorage, type FooterOwnStorage } from './AppFooter';
import type { Authed } from './shellTypes';
import type { useCalendarItems } from './useCalendarItems';
import type { useEditorChrome } from './useEditorChrome';
import type { useNoteLists } from './useNoteLists';
import type { useSettingsDoors } from './useSettingsDoors';
import type { useShellState } from './useShellState';
import type { useSidebarPanels } from './useSidebarPanels';

interface FooterInputs {
  shell: ReturnType<typeof useShellState>;
  editorChrome: ReturnType<typeof useEditorChrome>;
  calendarItems: ReturnType<typeof useCalendarItems>;
  auth: Authed;
  setZenMode: Dispatch<SetStateAction<boolean>>;
  zenUnlocked: boolean;
  openGraphWorkspace: ReturnType<typeof useSettingsDoors>['openGraphWorkspace'];
  selected: LocalNote | null;
  footerStorage: FooterStorage | undefined;
  footerOwnStorage: FooterOwnStorage | undefined;
  localReadDone: boolean;
  footerStats: FooterStats;
  calendarDays: DayIndex;
  openStatsOverview: () => void;
  lockReady: boolean;
  handleLockClick: () => void;
  helpMenuActions: HelpMenuActions;
  setQuickSwitcherQuery: Dispatch<SetStateAction<string | null>>;
}

export function renderFullFooter(args: FooterInputs & {
  zenMode: boolean;
  sidebarCollapsed: boolean;
  gridMode: boolean;
  sidebarFooterRow: ReturnType<typeof useSidebarPanels>['sidebarFooterRow'];
}) {
  const {
    shell, editorChrome, calendarItems, auth, setZenMode, zenUnlocked, openGraphWorkspace, selected,
    footerStorage, footerOwnStorage, localReadDone, footerStats, calendarDays, openStatsOverview,
    lockReady, handleLockClick, helpMenuActions, setQuickSwitcherQuery, zenMode, sidebarCollapsed, gridMode, sidebarFooterRow,
  } = args;
  const { openSyncVerify, setShowSettings, setShowAppearance, setShowUpgrade, setDrawerOpen } = shell;
  const { footerVisible } = editorChrome;
  const { openCalendarItem, createJournalEntryFor, openCalendarCreate } = calendarItems;
  return footerVisible && (
    <FullFooter
      zenMode={zenMode}
      setZenMode={setZenMode}
      zenUnlocked={zenUnlocked}
      onOpenGraph={() => openGraphWorkspace({ lens: 'graph' })}
      placesUnlocked={proUnlocked(auth.isPro)}
      onOpenPlaces={() => openGraphWorkspace({ lens: 'places' })}
      sidebarCollapsed={sidebarCollapsed}
      gridMode={gridMode}
      selected={selected}
      openSyncVerify={openSyncVerify}
      storage={footerStorage}
      ownStorage={footerOwnStorage}
      localReadDone={localReadDone}
      footerStats={footerStats}
      calendar={{
        entries: calendarDays,
        onOpen: openCalendarItem,
        onPick: createJournalEntryFor,
        onToday: () => createJournalEntryFor(toLocalIso(new Date())),
        creates: 'journal',
        onEvent: (day: string) => openCalendarCreate(day),
      }}
      auth={auth}
      setShowSettings={setShowSettings}
      onOpenStats={openStatsOverview}
      onOpenRewind={() => shell.setShowRewind(true)}
      setShowAppearance={setShowAppearance}
      setShowUpgrade={setShowUpgrade}
      lockReady={lockReady}
      handleLockClick={handleLockClick}
      help={helpMenuActions}
      sidebarFooter={sidebarFooterRow(false)}
      onOpenDrawer={() => setDrawerOpen(true)}
      onJump={() => setQuickSwitcherQuery('')}
    />
  );
}

export function renderMiniFooter(args: FooterInputs & { noteLists: ReturnType<typeof useNoteLists> }) {
  const {
    shell, editorChrome, calendarItems, auth, setZenMode, zenUnlocked, openGraphWorkspace, selected,
    footerStorage, footerOwnStorage, localReadDone, footerStats, calendarDays, openStatsOverview,
    lockReady, handleLockClick, helpMenuActions, setQuickSwitcherQuery, noteLists,
  } = args;
  const {
    openSyncVerify, setShowSettings, setShowAppearance, setShowUpgrade, setDrawerOpen, mobileTabsOpen, setMobileTabsOpen,
  } = shell;
  const { footerVisible, barOver, phoneBarRef, barAway, setNewSlot, noteJump } = editorChrome;
  const { openCalendarItem, createJournalEntryFor, openCalendarCreate } = calendarItems;
  const { spaceTabs } = noteLists;
  return footerVisible && (
    // While a note's text is read (barOver) the bar floats over the note
    // from a zero-height row and slides off with a transform, so the text
    // column never changes size under a scrolling finger (#1255); the
    // shell's overflow clips it once it is away. Everywhere else it keeps
    // its own row.
    <div className={barOver ? 'relative z-20 h-0 shrink-0' : 'shrink-0'}>
    <div
      ref={phoneBarRef}
      inert={barAway}
      className={barOver ? `absolute inset-x-0 bottom-0 bg-surface-0 transition-transform duration-200 ease-out motion-reduce:transition-none ${barAway ? 'translate-y-full' : 'translate-y-0'}` : undefined}
    >
    <MiniFooter
      setZenMode={setZenMode}
      zenUnlocked={zenUnlocked}
      onOpenGraph={() => openGraphWorkspace({ lens: 'graph' })}
      onOpenDrawer={() => setDrawerOpen(true)}
      onJump={() => setQuickSwitcherQuery('')}
      selected={selected}
      openSyncVerify={openSyncVerify}
      storage={footerStorage}
      ownStorage={footerOwnStorage}
      localReadDone={localReadDone}
      footerStats={footerStats}
      calendar={{
        entries: calendarDays,
        onOpen: openCalendarItem,
        onPick: createJournalEntryFor,
        onToday: () => createJournalEntryFor(toLocalIso(new Date())),
        creates: 'journal',
        onEvent: (day: string) => openCalendarCreate(day),
      }}
      auth={auth}
      setShowSettings={setShowSettings}
      onOpenStats={openStatsOverview}
      onOpenRewind={() => shell.setShowRewind(true)}
      setShowAppearance={setShowAppearance}
      setShowUpgrade={setShowUpgrade}
      lockReady={lockReady}
      handleLockClick={handleLockClick}
      help={helpMenuActions}
      newSlotRef={setNewSlot}
      noteJump={noteJump}
      mobileTabs={{
        count: spaceTabs.tabs.length,
        open: mobileTabsOpen,
        onToggle: () => setMobileTabsOpen((o) => !o),
      }}
    />
    </div>
    </div>
  );
}
