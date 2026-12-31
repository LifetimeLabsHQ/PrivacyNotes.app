import { lazyPart } from '../chunkLoad';
import { LeakCheckAsk, leakCheckAskValue } from '../PasswordHealth';
import { adoptLeakResults, resetPasswordLeaks } from '../passwordLeaks';
import { NotesList } from '../NotesList';
import { SearchCorrectionsContext } from '../search/SearchMetaStrip';
import { SearchHighlights } from '../search/Highlights';
import { setCheckInCardShown, setMedicationCardShown } from '../checkInCardSwitch';
import { toLocalIso, type DayIndex, type DayEntry } from '../notesViewUtils';
import { NinjaIcon } from '../ui';
import { NEW_GLYPHS } from '../icons';
import { keyText } from '../shortcutMatch';
import { Suspense, useEffect, type JSX, type RefObject } from 'react';
import { itemDragSelection } from '../NoteRow';
import type { ContextMenuAnchorEvent, ContextMenuItem, useContextMenu } from '../ContextMenu';
import type { LocalNote } from '../db';
import type { UserSettings, BindSetting } from '../userSettings';
import type { useTemplates } from '../templates/useTemplates';
import type { View } from '../views';
import type { CanvasItemKind } from '../canvas/meta';
import type { VaultItemType } from '../vaultExpiry';
import type { CustomPresetId } from '../customPresets';
import type { useCalendarData } from './useCalendarData';
import type { TemplateTargetType } from '../templates/templateMeta';
import type { NewMenuOption } from '../NewButton';
import type { TFunction } from 'i18next';
import type { Authed } from './shellTypes';
import type { CalendarCardExtras } from '../JournalCalendar';
import type { useCheckInCards } from './useCheckInCards';
import type { useShellState, useSettingsState } from './useShellState';
import type { useStorageQuota } from './useStorageUsage';
import type { useNoteLists } from './useNoteLists';
import type { useListScope } from './useListScope';
import type { useTrackerFocusList } from './useTrackerFocusList';
import type { useDisplayNotes } from './useDisplayNotes';
import type { useCalendarItems } from './useCalendarItems';

// Loaded only when the calendar's Subscribe button is clicked.
const CalendarAgendaLazy = lazyPart(() => import('../CalendarAgenda').then((m) => m.default));

/**
 * The notes list of every view that lists items, with the Home pane and the Calendar agenda in their views.
 */
export function useNotesListPane(args: {
  taskPort: import('./useStandalone').TaskPort;
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  storageQuota: ReturnType<typeof useStorageQuota>;
  noteLists: ReturnType<typeof useNoteLists>;
  scopeBag: ReturnType<typeof useListScope>;
  focusList: ReturnType<typeof useTrackerFocusList>;
  displayState: ReturnType<typeof useDisplayNotes>;
  calendarItems: ReturnType<typeof useCalendarItems>;
  checkInCards: ReturnType<typeof useCheckInCards>;
  buildSelectionMore: () => ContextMenuItem[];
  placeScope: string | null;
  dashboardPane: { body: JSX.Element; } | undefined;
  checkInCardList: readonly LocalNote[];
  isNoteLocked: (n: LocalNote) => boolean;
  requestPinGate: (run: () => Promise<void>, purpose: 'unlock') => void;
  refresh: () => Promise<LocalNote[]>;
  revealNote: (match: LocalNote, opts?: { openBookmark?: boolean; }) => void;
  runSync: () => Promise<void>;
  templates: ReturnType<typeof useTemplates>;
  showTextless: boolean;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  openStatistics: (trackerId?: string) => void;
  handleSelectView: (next: View) => Promise<void>;
  importOffer: { dismissed: boolean; onDismiss: () => void; };
  activeFolderName: string | null;
  openBookmark: (n: LocalNote) => Promise<void>;
  handleTrash: (id: string) => Promise<void>;
  listHeaderLabel: string;
  searchInputRef: RefObject<HTMLInputElement | null>;
  mobileTabIndex: -1 | undefined;
  effectiveViewMode: "grid" | "list";
  selectionMode: boolean;
  selectedIds: Set<string>;
  selectionAllStarred: boolean;
  selectionAllArchived: boolean;
  clearSelection: () => void;
  deselectAll: () => void;
  selectAllVisible: () => void;
  toggleSelected: (id: string) => void;
  rangeSelect: (id: string, order?: readonly string[]) => void;
  handleBulkFavorite: () => Promise<void>;
  requestBulkArchive: () => void;
  openBulkTagPicker: () => void;
  handleBulkMoveToFolder: () => void;
  foldersUnlocked: boolean;
  handleBulkExport: () => Promise<void>;
  requestBulkTrash: () => void;
  handleBulkRestore: () => Promise<void>;
  requestBulkDelete: () => void;
  handleRowClick: (e: React.MouseEvent, id: string) => void;
  openRowMenu: (e: React.MouseEvent, items: ContextMenuItem[]) => void;
  ctxMenu: ReturnType<typeof useContextMenu>;
  buildNoteMenu: (n: LocalNote, opts?: { alone?: boolean; }) => ContextMenuItem[];
  beginLongPress: (id: string) => void;
  cancelLongPress: () => void;
  handleNew: (vaultType?: VaultItemType, overrideView?: View, overrideFolderId?: string | null, overrideStarred?: boolean, template?: 'kanban' | 'matrix' | 'spreadsheet', titleOverride?: string, loginUrl?: string, skipEmptyReuse?: boolean, skipDefaultTemplate?: boolean, canvasKind?: CanvasItemKind, options?: { listDocument?: boolean; onCreated?: (id: string) => void; customPreset?: CustomPresetId }) => Promise<string | undefined>;
  calendar: ReturnType<typeof useCalendarData>['calendar'];
  buildPillarTemplateOptions: (targetType: TemplateTargetType) => NewMenuOption[];
  tShell: TFunction<"translation", undefined>;
  openQuickAdd: (at?: { defaultDay?: string; time?: string; timeEnd?: string; }) => void;
  onUploadTotp: () => void;
  onScanTotp: () => void;
  auth: Authed;
  setShowUpgrade: (next: { trigger: 'leakCheck' }) => void;
  calendarDays: DayIndex;
  calendarExtras: CalendarCardExtras;
  calendarItemMenu: (e: ContextMenuAnchorEvent, entry: DayEntry) => void;
  tabsShown: boolean;
  handleEmptyTrash: () => void;
  canvasNewOptions: NewMenuOption[];
  displayStorageUsedBytes: number;
  openStorageUsage: () => void;
  bind: BindSetting;
  trackersVisible: boolean;
}) {
  const {
    shell, settingsBag, storageQuota, noteLists, scopeBag, focusList, displayState, calendarItems, checkInCards,
    buildSelectionMore, placeScope, dashboardPane, checkInCardList, isNoteLocked, requestPinGate, taskPort, refresh, revealNote, runSync, templates,
    showTextless, mutateSettings, openStatistics, handleSelectView, importOffer, activeFolderName, openBookmark, handleTrash,
    listHeaderLabel, searchInputRef, mobileTabIndex, effectiveViewMode, selectionMode, selectedIds, selectionAllStarred,
    selectionAllArchived, clearSelection, deselectAll, selectAllVisible, toggleSelected, rangeSelect, handleBulkFavorite,
    requestBulkArchive, openBulkTagPicker, handleBulkMoveToFolder, foldersUnlocked, handleBulkExport, requestBulkTrash,
    handleBulkRestore, requestBulkDelete, handleRowClick, openRowMenu, ctxMenu, buildNoteMenu, beginLongPress, cancelLongPress,
    handleNew, calendar, buildPillarTemplateOptions, tShell, openQuickAdd, onUploadTotp, onScanTotp, auth, setShowUpgrade, calendarDays,
    calendarExtras, calendarItemMenu, tabsShown, handleEmptyTrash, canvasNewOptions, displayStorageUsedBytes, openStorageUsage,
    bind, trackersVisible,
  } = args;
  const {
    setDrawerOpen, view, selectedId, selectedTag, setSelectedFolder, setSelectedTag, search, setSearch, setImportExportModal,
    setGeneratorMode, vaultFilter, setVaultFilter, canvasFilter, setCanvasFilter,
  } = shell;
  const { userSettings, prefsScope, handleScopedListPrefsChange, listPrefs, handleListPrefsChange } = settingsBag;
  const { viewQuota, refreshStorage } = storageQuota;
  const { datedLists, liveNotes, trashedNotes } = noteLists;
  const { checkInIds, journalMoods } = scopeBag;
  const { listFocus, hiddenCheckInCount, listTrackerFocus } = focusList;
  const { hiddenInAllCount, otherSpaceLine, markdownBridge, displayNotes, vaultCounts, canvasCounts, fuzzyCorrections, searchHighlight, searchPending } = displayState;
  const { openCalendarCreate, handleBackfillDate, openCalendarItem, inspectCalendarItem, createDatedItem } = calendarItems;
  const {
    checkInCard, medicationCard, cardPlace, checkInCardOn, medicationPlace, medicationSetUp, medicationCardOn,
    journalDayWellness, calendarTrackersProp,
  } = checkInCards;
  // The Vault picker's "Check all logins for leaks", like a login's own check;
  // its saved results feed the Leaked passwords filter and Home's Vault score.
  // Leak checks off: no saved hits, so the Leaked filter has nothing to show.
  useEffect(() => resetPasswordLeaks, [auth.pubkey]);
  useEffect(() => adoptLeakResults(userSettings.leakChecks ? userSettings.leakResults : null), [auth.pubkey, userSettings.leakChecks, userSettings.leakResults]);
  const notesList = (
    <LeakCheckAsk.Provider value={leakCheckAskValue(auth, userSettings, mutateSettings, setShowUpgrade)}>
    <SearchHighlights {...searchHighlight}>
    <SearchCorrectionsContext.Provider value={fuzzyCorrections}>
    <NotesList
      selectionMore={buildSelectionMore}
      place={placeScope}
      dashboard={dashboardPane}
      checkInCard={<>{checkInCard}{medicationCard}</>}
      today={{ checkIn: !!checkInCard, medication: !!medicationCard, notes: checkInCardList, isGated: isNoteLocked, medications: userSettings.medications }}
      shutViews={settingsBag.shutViews}
      requestPinGate={requestPinGate}
      taskPort={taskPort}
      onRestoredCopy={(id) => {
        void (async () => {
          const fresh = (await refresh()).find((n) => n.id === id);
          if (fresh) revealNote(fresh, { openBookmark: false });
          void runSync();
        })();
      }}
      canRestoreTemplate={() => templates.canAddTemplates(1)}
      checkInCardToggle={cardPlace ? {
        checked: checkInCardOn,
        onChange: setCheckInCardShown,
      } : undefined}
      medicationCardToggle={medicationPlace && medicationSetUp ? {
        checked: medicationCardOn,
        onChange: setMedicationCardShown,
      } : undefined}
      checkInToggle={trackersVisible && checkInIds.size > 0 && !listFocus ? {
        on: showTextless,
        onChange: (on: boolean) => mutateSettings((prev) => ({ ...prev, checkIn: { ...prev.checkIn, showTextless: on } })),
      } : undefined}
      hiddenCheckIns={hiddenCheckInCount}
      hiddenInAll={hiddenInAllCount}
      otherSpaceLine={otherSpaceLine}
      journalMoods={trackersVisible ? journalMoods : undefined}
      journalDayWellness={trackersVisible ? journalDayWellness : undefined}
      onOpenStats={() => openStatistics(trackersVisible ? listFocus?.id : undefined)}
      trackerFocus={listTrackerFocus}
      onSelectView={handleSelectView}
      hiddenViews={userSettings.hiddenViews}
      importOffer={importOffer}
      markdownBridge={markdownBridge}
      onOpenDrawer={() => setDrawerOpen(true)}
      view={view}
      displayNotes={displayNotes}
      selectedId={selectedId}
      selectedTag={selectedTag}
      activeFolderName={activeFolderName}
      prefsScope={prefsScope}
      scopedListPrefs={userSettings.scopedListPrefs}
      onScopedListPrefsChange={handleScopedListPrefsChange}
      onClearFolder={() => setSelectedFolder(null)}
      onClearTag={() => setSelectedTag(null)}
      /* Always-visible Open button (PIN-gated) + hover Delete on desktop / ... on phone. */
      onOpenBookmark={openBookmark}
      onTrashBookmark={(n) => void handleTrash(n.id)}
      listHeaderLabel={listHeaderLabel}
      search={search}
      setSearch={setSearch}
      searchPending={searchPending}
      searchInputRef={searchInputRef}
      mobileTabIndex={mobileTabIndex}
      listPrefs={listPrefs}
      viewMode={effectiveViewMode}
      listPrefsStore={userSettings.listPrefs}
      onListPrefsChange={handleListPrefsChange}
      selectionMode={selectionMode}
      selectedIds={selectedIds}
      selectionAllStarred={selectionAllStarred}
      selectionAllArchived={selectionAllArchived}
      onClearSelection={clearSelection}
      onDeselectAll={deselectAll}
      onSelectAllVisible={selectAllVisible}
      onToggleSelected={toggleSelected}
      onRangeSelect={rangeSelect}
      onBulkFavorite={() => void handleBulkFavorite()}
      onBulkArchive={requestBulkArchive}
      onBulkTag={openBulkTagPicker}
      onBulkMoveToFolder={handleBulkMoveToFolder}
      foldersUnlocked={foldersUnlocked}
      onBulkExport={() => void handleBulkExport()}
      onBulkTrash={requestBulkTrash}
      onBulkRestore={() => void handleBulkRestore()}
      onBulkDeleteForever={requestBulkDelete}
      onRowClick={handleRowClick}
      onContextMenu={openRowMenu}
      onOpenMenu={ctxMenu.open}
      buildNoteMenu={buildNoteMenu}
      onLongPressStart={beginLongPress}
      onLongPressEnd={cancelLongPress}
      isNoteLocked={isNoteLocked}
      onNew={(vaultType, overrideView, template, customPreset) => void handleNew(vaultType, overrideView, undefined, view === 'starred', template, undefined, undefined, false, false, undefined, customPreset ? { customPreset } : undefined)}
      onCreateEvent={() => openCalendarCreate(calendar.focus || toLocalIso(new Date()))}
      pillarTemplateOptions={
        view === 'journal'
          ? buildPillarTemplateOptions('journal')
          : view === 'calendar'
            ? [
                {
                  key: 'quickAddNinja',
                  label: tShell('calendar.quickAddNinja'),
                  icon: <NinjaIcon size={16} />,
                  onSelect: () => openQuickAdd({ defaultDay: calendar.focus }),
                  keys: keyText('quickAdd'),
                },
                ...buildPillarTemplateOptions('event'),
              ]
            : view === 'all'
              ? [
                  {
                    key: 'spreadsheet',
                    label: tShell('fileTypes.spreadsheet'),
                    icon: <NEW_GLYPHS.spreadsheet />,
                    onSelect: () => void handleNew(undefined, 'all', undefined, false, 'spreadsheet'),
                  },
                  ...buildPillarTemplateOptions('note'),
                ]
              : undefined
      }
      onOpenImport={() => setImportExportModal({ open: true, tab: 'import' })}
      onOpenGenerator={(mode) => setGeneratorMode(mode ?? 'default')}
      onUploadTotp={onUploadTotp}
      onScanTotp={onScanTotp}
      isPro={auth.isPro}
      onBackfillDate={(d) => void handleBackfillDate(d)}
      calendarDays={calendarDays}
      datedLists={datedLists}
      onOpenCalendarItem={openCalendarItem}
      calendarExtras={calendarExtras}
      calendarBody={view === 'calendar' ? (
        <Suspense fallback={<div className="flex-1" />}>
          <CalendarAgendaLazy
            index={calendarDays}
            onOpen={inspectCalendarItem}
            onAdd={(day) => openCalendarCreate(day)}
            onItemMenu={calendarItemMenu}
            selection={{ mode: selectionMode, ids: selectedIds, toggle: toggleSelected, range: rangeSelect, longPress: beginLongPress, longPressEnd: cancelLongPress }}
            search={search}
            place={placeScope}
            strip={!tabsShown}
            trackers={calendarTrackersProp}
            weekNumbers={userSettings.calendar.weekNumbers}
            todaySignal={calendar.todaySignal}
            dragPayload={(id) => {
              const n = liveNotes.find((x) => x.id === id);
              return n ? itemDragSelection([n], isNoteLocked) : { ids: [id], linkText: '' };
            }}
          />
        </Suspense>
      ) : undefined}
      onCreateDated={(type, day) => void createDatedItem(type, day)}
      onNewEvent={(day) => openCalendarCreate(day)}
      onEmptyTrash={handleEmptyTrash}
      trashedNotesLength={trashedNotes.length}
      vaultFilter={vaultFilter}
      vaultCounts={vaultCounts}
      onVaultFilterChange={setVaultFilter}
      canvasFilter={canvasFilter}
      canvasCounts={canvasCounts}
      onCanvasFilterChange={setCanvasFilter}
      canvasNewOptions={canvasNewOptions}
      quotaUsedBytes={viewQuota ? displayStorageUsedBytes : undefined}
      quotaMaxBytes={viewQuota?.maxTotalBytes}
      onOpenStorage={openStorageUsage}
      onRefreshStorage={refreshStorage}
      autoDeleteTrashDays={userSettings.autoDeleteTrashDays}
      onAutoDeleteTrashDaysChange={bind('autoDeleteTrashDays').onChange}
    />
    </SearchCorrectionsContext.Provider>
    </SearchHighlights>
    </LeakCheckAsk.Provider>
  );
  return { notesList };
}
