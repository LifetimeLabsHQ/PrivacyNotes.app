import { Suspense } from 'react';
import { lazyPart } from '../chunkLoad';
import { PaneLoadError } from './PaneLoadError';
import { proUnlocked } from '../demo';
import { PRO_BASE_STORAGE_BYTES } from '../pricing';
import { MarkdownListPane } from '../markdownFolder/MarkdownListPane';
import type { BookmarkDraft } from '../BookmarksList';
import { createNote } from '../notesRepo';
import { buildLinkBody } from '../linkBody';
import { SearchHighlights } from '../search/Highlights';
import { openExternal } from '../openExternal';
import type { ContextMenuItem, useContextMenu } from '../ContextMenu';
import type { DayIndex } from '../notesViewUtils';
import type { CalendarCardExtras } from '../JournalCalendar';
import type { View } from '../views';
import type { Dispatch, SetStateAction, RefObject } from 'react';
import type { LocalNote } from '../db';
import type { Authed } from './shellTypes';
import type { CanvasItemKind } from '../canvas/meta';
import type { VaultItemType } from '../vaultExpiry';
import type { TemplateTargetType } from '../templates/templateMeta';
import type { NewMenuOption } from '../NewButton';
import type { FileUse } from '../connectionsIndex';
import type { useFilesUpload } from './useFilesUpload';
import type { OpenedMarkdownDir, OpenedMarkdownFile } from '../markdownFolder/types';
import type { TagIndex } from '../markdownFolder/useTagIndex';
import type { FolderRestore } from '../markdownFolder/useFolderRestore';
import type { TFunction } from 'i18next';
import type { useShellState, useSettingsState } from './useShellState';
import type { useStorageQuota } from './useStorageUsage';
import type { useDisplayNotes } from './useDisplayNotes';
import type { useCalendarItems } from './useCalendarItems';
import type { useTaskActions } from './useTaskActions';

const FilesList = lazyPart(() => import('../FilesList').then(m => m.FilesList), PaneLoadError);
const ContactsList = lazyPart(() => import('../ContactsList').then(m => m.ContactsList), PaneLoadError);
const BookmarksList = lazyPart(() => import('../BookmarksList').then(m => m.BookmarksList), PaneLoadError);
const TasksList = lazyPart(() => import('../TasksList').then(m => m.default), PaneLoadError);

/**
 * The Tasks list, the Files list and the Markdown pane.
 */
export function useTaskFilePanes(args: {
  taskPort: import('./useStandalone').TaskPort;
  onOpenTaskTab: (owner: LocalNote, task?: import('../tasks').TaskItem) => void;
  newTaskDocument: () => void;
  handleCloseEditor: () => Promise<void>;
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  storageQuota: ReturnType<typeof useStorageQuota>;
  displayState: ReturnType<typeof useDisplayNotes>;
  calendarItems: ReturnType<typeof useCalendarItems>;
  taskActions: ReturnType<typeof useTaskActions>;
  buildSelectionMore: () => ContextMenuItem[];
  placeScope: string | null;
  datedLists: { notes: boolean; tasks: boolean; all: boolean; };
  calendarDays: DayIndex;
  calendarExtras: CalendarCardExtras;
  handleSelectView: (next: View) => Promise<void>;
  importOffer: { dismissed: boolean; onDismiss: () => void; };
  activeFolderName: string | null;
  effectiveViewMode: "grid" | "list";
  taskDraft: string;
  taskInputRef: RefObject<HTMLInputElement | null>;
  setTaskOrder: (ids: string[] | null) => void;
  fileSelectionRef: RefObject<import('../useMultiSelect').FileSelection | null>;
  searchInputRef: RefObject<HTMLInputElement | null>;
  mobileTabIndex: -1 | undefined;
  isNoteLocked: (n: LocalNote) => boolean;
  setTaskDraft: Dispatch<SetStateAction<string>>;
  auth: Authed;
  navigateToNoteByTitle: (target: string, sourceNoteId?: string) => Promise<void>;
  handleNew: (vaultType?: VaultItemType, overrideView?: View, overrideFolderId?: string | null, overrideStarred?: boolean, template?: 'kanban' | 'matrix' | 'spreadsheet', titleOverride?: string, loginUrl?: string, skipEmptyReuse?: boolean, skipDefaultTemplate?: boolean, canvasKind?: CanvasItemKind) => Promise<string | undefined>;
  buildPillarTemplateOptions: (targetType: TemplateTargetType) => NewMenuOption[];
  openRowMenu: (e: React.MouseEvent, items: ContextMenuItem[]) => void;
  buildNoteMenu: (n: LocalNote, opts?: { alone?: boolean; }) => ContextMenuItem[];
  selectionMode: boolean;
  selectedIds: Set<string>;
  selectionAllStarred: boolean;
  selectionAllArchived: boolean;
  handleRowClick: (e: React.MouseEvent, id: string) => void;
  toggleSelected: (id: string) => void;
  rangeSelect: (id: string, order?: readonly string[]) => void;
  beginLongPress: (id: string) => void;
  cancelLongPress: () => void;
  clearSelection: () => void;
  selectAllVisible: () => void;
  handleBulkFavorite: () => Promise<void>;
  requestBulkArchive: () => void;
  openBulkTagPicker: () => void;
  handleBulkMoveToFolder: () => void;
  foldersUnlocked: boolean;
  handleBulkExport: () => Promise<void>;
  requestBulkTrash: () => void;
  fileItems: import('../filesListModel').FileItem[];
  fileUses: Map<string, FileUse>;
  setPendingFileScroll: Dispatch<SetStateAction<{ noteId: string; uuid: string; rename?: boolean; } | null>>;
  gatedNoteIds: () => Set<string>;
  copyShortcut: (n: LocalNote) => void;
  handleFilesUpload: () => void;
  handleFilesDropped: ReturnType<typeof useFilesUpload>['handleFilesDropped'];
  displayStorageUsedBytes: number;
  openStorageUsage: () => void;
  ownFilesHere: boolean;
  ownFilesBytes: number | null;
  openOwnStorage: () => void;
  deselectAll: () => void;
  handleToggleStar: (id: string, starred: boolean) => Promise<void>;
  requestTrash: (ids: string[], ask?: boolean) => void;
  markdownDir: OpenedMarkdownDir | null;
  setMarkdownDir: Dispatch<SetStateAction<OpenedMarkdownDir | null>>;
  setMarkdownDirFilter: Dispatch<SetStateAction<string | null>>;
  setMarkdownTagFilter: Dispatch<SetStateAction<string | null>>;
  markdownDirFilter: string | null;
  markdownTagFilter: string | null;
  markdownFilterSeed: string;
  markdownTags: TagIndex;
  setMarkdownExplain: Dispatch<SetStateAction<boolean>>;
  markdownRestore: FolderRestore;
  t: TFunction<"notes", undefined>;
  handleImportMarkdown: (filename: string, raw: string) => Promise<void>;
  setMarkdownDelete: Dispatch<SetStateAction<OpenedMarkdownFile | null>>;
  handleImportMarkdownMany: React.ComponentProps<typeof MarkdownListPane>['onImportManyToNotes'];
  setMarkdownDeleteMany: (paths: string[]) => void;
  markdownFile: OpenedMarkdownFile | null;
  setMarkdownFile: Dispatch<SetStateAction<OpenedMarkdownFile | null>>;
}) {
  const {
    shell, settingsBag, storageQuota, displayState, calendarItems, taskActions, buildSelectionMore, placeScope, datedLists, taskPort, onOpenTaskTab, newTaskDocument, handleCloseEditor,
    calendarDays, calendarExtras, handleSelectView, importOffer, activeFolderName, effectiveViewMode, taskDraft, taskInputRef,
    searchInputRef, mobileTabIndex, isNoteLocked, setTaskDraft, auth, navigateToNoteByTitle, handleNew,
    buildPillarTemplateOptions, openRowMenu, buildNoteMenu, selectionMode, selectedIds, selectionAllStarred,
    selectionAllArchived, handleRowClick, toggleSelected, rangeSelect, beginLongPress, cancelLongPress, clearSelection,
    selectAllVisible, setTaskOrder, fileSelectionRef, handleBulkFavorite, requestBulkArchive, openBulkTagPicker, handleBulkMoveToFolder, foldersUnlocked,
    handleBulkExport, requestBulkTrash, fileItems, fileUses, setPendingFileScroll, gatedNoteIds, copyShortcut, handleFilesUpload,
    handleFilesDropped, displayStorageUsedBytes, openStorageUsage, ownFilesHere, ownFilesBytes, openOwnStorage, deselectAll,
    handleToggleStar, requestTrash, markdownDir, setMarkdownDir, setMarkdownDirFilter, setMarkdownTagFilter, markdownDirFilter,
    markdownTagFilter, markdownFilterSeed, markdownTags, setMarkdownExplain, markdownRestore, t, handleImportMarkdown,
    setMarkdownDelete, handleImportMarkdownMany, setMarkdownDeleteMany, markdownFile, setMarkdownFile,
  } = args;
  const {
    setDrawerOpen, selectedId, setSelectedFolder, setSelectedTag, selectedTag, search, setSearch, setShowUpgrade,
    setImportExportModal, setSelectedId, fileFilter, setFileFilter, flashToast,
  } = shell;
  const { userSettings, listPrefs, handleListPrefsChange, showDoneTasks, setShowDoneTasks, notes } = settingsBag;
  const { viewQuota, refreshStorage } = storageQuota;
  const { scopedAllTasks, scopedActiveNotes, scopedFileItems } = displayState;
  const { openCalendarItem, createDatedItem, openCalendarCreate } = calendarItems;
  const {
    handleToggleTask, handleSetTaskReminder, handleRescheduleTasksToDay, handleSetTaskPriority, handleOpenTaskSource,
    handleAddQuickTask,
  } = taskActions;
  const tasksList = (
    <SearchHighlights query={search}>
    <Suspense fallback={<div className="flex-1" aria-busy />}>
      <TasksList
        sourceBrowser={taskPort.open ? {
          documents: displayState.taskContainingNotes,
          onBack: () => {
            clearSelection();
            if (shell.taskPage === 'sources') shell.setTaskPage('lists');
            void handleCloseEditor();
          },
          onList: taskPort.writable ? () => taskPort.begin('list') : undefined,
          onDocument: newTaskDocument,
        } : undefined}
        onTaskOrder={setTaskOrder}
        selectionMore={buildSelectionMore}
        place={placeScope}
        calendar={datedLists.tasks ? {
          entries: calendarDays,
          onOpen: openCalendarItem,
          onCreate: (day) => void createDatedItem('task', day),
          onEvent: (day) => openCalendarCreate(day),
          ...calendarExtras,
        } : null}
        onSelectView={handleSelectView}
        hiddenViews={userSettings.hiddenViews}
        importOffer={importOffer}
        onOpenDrawer={() => setDrawerOpen(true)}
        allTasks={scopedAllTasks.filter(task => !task.standalone)}
        activeNotes={scopedActiveNotes.filter(n => n.type !== 'taskItem' && n.type !== 'taskGroup')}
        selectedId={selectedId}
        activeFolderName={activeFolderName}
        onClearFolder={() => setSelectedFolder(null)}
        onClearTag={() => setSelectedTag(null)}
        activeTag={selectedTag}
        listPrefs={listPrefs}
        listPrefsStore={userSettings.listPrefs}
        onListPrefsChange={handleListPrefsChange}
        viewMode={effectiveViewMode}
        showDoneTasks={showDoneTasks}
        search={search}
        setSearch={setSearch}
        taskDraft={taskDraft}
        taskInputRef={taskInputRef}
        searchInputRef={searchInputRef as React.RefObject<HTMLInputElement>}
        mobileTabIndex={mobileTabIndex}
        isNoteLocked={isNoteLocked}
        onSetShowDoneTasks={setShowDoneTasks}
        onSetTaskDraft={setTaskDraft}
        onToggleTask={handleToggleTask}
        onSetTaskReminder={handleSetTaskReminder}
        onRescheduleTasksToDay={handleRescheduleTasksToDay}
        onSetTaskPriority={handleSetTaskPriority}
        alertsUnlocked={proUnlocked(auth.isPro)}
        showPro={!auth.isPro}
        onUpgradeAlerts={() => setShowUpgrade({ trigger: 'alerts' })}
        onOpenTaskSource={handleOpenTaskSource}
        onOpenTaskTab={onOpenTaskTab}
        onOpenNoteLink={navigateToNoteByTitle}
        onAddQuickTask={async (text) => {
          if (await handleAddQuickTask(text) === false) setTaskDraft((draft) => draft || text);
        }}
        onNew={() => void handleNew()}
        onNewKanban={() => void handleNew(undefined, 'tasks', undefined, undefined, 'kanban')}
        onNewMatrix={() => void handleNew(undefined, 'tasks', undefined, undefined, 'matrix')}
        templateOptions={buildPillarTemplateOptions('task')}
        onOpenImport={() => setImportExportModal({ open: true, tab: 'import' })}
        onSelectNote={(id) => {
          setSelectedId(id);
          setDrawerOpen(false);
        }}
        onContextMenu={openRowMenu}
        buildNoteMenu={buildNoteMenu}
        selectionMode={selectionMode}
        selectedIds={selectedIds}
        selectionAllStarred={selectionAllStarred}
        selectionAllArchived={selectionAllArchived}
        onRowClick={handleRowClick}
        onToggleSelected={toggleSelected}
        onRangeSelect={rangeSelect}
        onLongPressStart={beginLongPress}
        onLongPressEnd={cancelLongPress}
        onClearSelection={clearSelection}
        onSelectAllVisible={selectAllVisible}
        onBulkFavorite={() => void handleBulkFavorite()}
        onBulkArchive={requestBulkArchive}
        onBulkTag={openBulkTagPicker}
        onBulkMoveToFolder={handleBulkMoveToFolder}
        foldersUnlocked={foldersUnlocked}
        onBulkExport={() => void handleBulkExport()}
        onBulkTrash={requestBulkTrash}
      />
    </Suspense>
    </SearchHighlights>
  );

  const filesList = (
    <SearchHighlights query={search}>
    <Suspense fallback={<div className="flex-1" aria-busy />}>
      <FilesList
        place={placeScope}
        onSelectView={handleSelectView}
        hiddenViews={userSettings.hiddenViews}
        onOpenDrawer={() => setDrawerOpen(true)}
        fileItems={scopedFileItems}
        allFileItems={fileItems}
        fileSelectionRef={fileSelectionRef}
        filesCount={scopedFileItems.length}
        activeFolderName={activeFolderName}
        onClearFolder={() => setSelectedFolder(null)}
        onClearTag={() => setSelectedTag(null)}
        activeTag={selectedTag}
        currentNoteId={selectedId}
        filter={fileFilter}
        onFilterChange={setFileFilter}
        fileUses={fileUses}
        onOpenNote={(noteId, fileUuid) => {
          setSelectedId(noteId);
          setDrawerOpen(false);
          if (fileUuid) setPendingFileScroll({ noteId, uuid: fileUuid });
        }}
        gatedNoteIds={gatedNoteIds}
        onCopyShortcut={(noteId) => {
          const n = notes.find((x) => x.id === noteId);
          if (n) copyShortcut(n);
        }}
        onRenameFile={(noteId, fileUuid) => {
          setSelectedId(noteId);
          setDrawerOpen(false);
          setPendingFileScroll({ noteId, uuid: fileUuid, rename: true });
        }}
        onUploadFiles={handleFilesUpload}
        onDropFiles={(files) => { void handleFilesDropped(files); }}
        mobileTabIndex={mobileTabIndex}
        quotaUsedBytes={displayStorageUsedBytes}
        quotaMaxBytes={viewQuota?.maxTotalBytes ?? 0}
        onRefreshStorage={refreshStorage}
        search={search}
        setSearch={setSearch}
        searchInputRef={searchInputRef as React.RefObject<HTMLInputElement>}
        isPro={auth.isPro ?? false}
        onOpenUpgrade={() => setShowUpgrade({ trigger: 'storage' })}
        hasStorageSub={(viewQuota?.maxTotalBytes ?? 0) > PRO_BASE_STORAGE_BYTES}
        onManageStorage={openStorageUsage}
        ownStorage={ownFilesHere ? { bytes: ownFilesBytes, onOpen: openOwnStorage } : undefined}
        listPrefs={listPrefs}
        viewMode={effectiveViewMode}
        listPrefsStore={userSettings.listPrefs}
        onListPrefsChange={handleListPrefsChange}
        selectionMode={selectionMode}
        selectedIds={selectedIds}
        selectionAllStarred={selectionAllStarred}
        selectionAllArchived={selectionAllArchived}
        onRowClick={handleRowClick}
        onToggleSelected={toggleSelected}
        onRangeSelect={rangeSelect}
        onLongPressStart={beginLongPress}
        onLongPressEnd={cancelLongPress}
        onClearSelection={clearSelection}
        onDeselectAll={deselectAll}
        onSelectAllVisible={selectAllVisible}
        onBulkFavorite={() => void handleBulkFavorite()}
        onBulkArchive={requestBulkArchive}
        onBulkMoveToFolder={handleBulkMoveToFolder}
        foldersUnlocked={foldersUnlocked}
        onBulkExport={() => void handleBulkExport()}
        onBulkTrash={requestBulkTrash}
        onContextMenu={openRowMenu}
        onToggleStar={(id, starred) => void handleToggleStar(id, starred)}
        onTrash={(id) => requestTrash([id])}
        isNoteStarred={(id) => notes.find((n) => n.id === id)?.starred === 1}
        onBulkTag={openBulkTagPicker}
      />
    </Suspense>
    </SearchHighlights>
  );

  const markdownPane = (
    <MarkdownListPane
      onSelectView={handleSelectView}
      hiddenViews={userSettings.hiddenViews}
      onOpenDrawer={() => setDrawerOpen(true)}
      dir={markdownDir}
      onDir={(next) => { setMarkdownDir(next); setMarkdownDirFilter(null); setMarkdownTagFilter(null); }}
      dirFilter={markdownDirFilter}
      tagFilter={markdownTagFilter}
      initialFilter={markdownFilterSeed}
      tagsByPath={markdownTags.byPath}
      tagsScanned={markdownTags.done}
      listPrefs={listPrefs}
      listPrefsStore={userSettings.listPrefs}
      onListPrefsChange={handleListPrefsChange}
      onExplain={() => setMarkdownExplain(true)}
      cancelRestore={markdownRestore.cancelRestore}
      reopenName={markdownRestore.reopenName}
      // The remembered folder can be gone, renamed, or on an unmounted volume
      // by the time the user accepts the prompt, and the rejection is the only
      // signal that the reopen did not happen.
      onReopen={() => void markdownRestore.acceptReopen().catch(() => flashToast(t('shell:markdown.openFailed')))}
      onContextMenu={openRowMenu}
      onImportToNotes={(filename, raw) => void handleImportMarkdown(filename, raw)}
      onRequestDelete={setMarkdownDelete}
      onImportManyToNotes={handleImportMarkdownMany}
      onRequestDeleteMany={setMarkdownDeleteMany}
      opened={markdownFile}
      onOpened={setMarkdownFile}
      viewMode={effectiveViewMode}
    />
  );
  return { tasksList, filesList, markdownPane };
}

/**
 * The Contacts list and the Bookmarks list.
 */
export function useContactBookmarkPanes(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  displayState: ReturnType<typeof useDisplayNotes>;
  buildSelectionMore: () => ContextMenuItem[];
  placeScope: string | null;
  isNoteLocked: (n: LocalNote) => boolean;
  handleSelectView: (next: View) => Promise<void>;
  importOffer: { dismissed: boolean; onDismiss: () => void; };
  searchInputRef: RefObject<HTMLInputElement | null>;
  activeFolderName: string | null;
  mobileTabIndex: -1 | undefined;
  foldersUnlocked: boolean;
  effectiveViewMode: "grid" | "list";
  handleNewContact: (name?: string) => void;
  selectionMode: boolean;
  selectedIds: Set<string>;
  selectionAllStarred: boolean;
  selectionAllArchived: boolean;
  handleRowClick: (e: React.MouseEvent, id: string) => void;
  toggleSelected: (id: string) => void;
  rangeSelect: (id: string, order?: readonly string[]) => void;
  beginLongPress: (id: string) => void;
  cancelLongPress: () => void;
  clearSelection: () => void;
  deselectAll: () => void;
  selectAllVisible: () => void;
  handleBulkFavorite: () => Promise<void>;
  requestBulkArchive: () => void;
  openBulkTagPicker: () => void;
  handleBulkMoveToFolder: () => void;
  handleBulkExport: () => Promise<void>;
  requestBulkTrash: () => void;
  openRowMenu: (e: React.MouseEvent, items: ContextMenuItem[]) => void;
  buildNoteMenu: (n: LocalNote, opts?: { alone?: boolean; }) => ContextMenuItem[];
  bookmarkKeys: Map<string, string>;
  spaceBookmarkKeys: Map<string, string> | undefined;
  inheritedTags: () => string[];
  inheritedFolderId: () => string | null | false;
  refresh: () => Promise<LocalNote[]>;
  pendingFocus: RefObject<"body" | "title" | null>;
  selectBookmarkForEdit: (id: string) => Promise<void>;
  runSync: () => Promise<void>;
  openBookmark: (n: LocalNote) => Promise<void>;
  handleSelectNote: (id: string) => Promise<void>;
  handleTrash: (id: string) => Promise<void>;
  ctxMenu: ReturnType<typeof useContextMenu>;
  bookmarkFocusSignal: number;
}) {
  const {
    shell, settingsBag, displayState, buildSelectionMore, placeScope, isNoteLocked, handleSelectView, importOffer,
    searchInputRef, activeFolderName, mobileTabIndex, foldersUnlocked, effectiveViewMode, handleNewContact, selectionMode,
    selectedIds, selectionAllStarred, selectionAllArchived, handleRowClick, toggleSelected, rangeSelect, beginLongPress,
    cancelLongPress, clearSelection, deselectAll, selectAllVisible, handleBulkFavorite, requestBulkArchive, openBulkTagPicker,
    handleBulkMoveToFolder, handleBulkExport, requestBulkTrash, openRowMenu, buildNoteMenu, bookmarkKeys, inheritedTags,
    inheritedFolderId, refresh, pendingFocus, selectBookmarkForEdit, runSync, openBookmark, handleSelectNote, handleTrash,
    ctxMenu, bookmarkFocusSignal, spaceBookmarkKeys,
  } = args;
  const {
    setDrawerOpen, search, setSearch, setSelectedFolder, setSelectedTag, selectedTag, view, selectedId, setImportExportModal,
  } = shell;
  const { listPrefs, userSettings, handleListPrefsChange } = settingsBag;
  const { otherSpaceLine, displayNotes, scopedActiveNotes, searchHighlight } = displayState;
  const contactsList = (
    <SearchHighlights {...searchHighlight}>
    <Suspense fallback={<div className="flex-1" aria-busy />}>
      <ContactsList
        selectionMore={buildSelectionMore}
        place={placeScope}
        otherSpaceLine={otherSpaceLine}
        contacts={displayNotes}
        isNoteLocked={isNoteLocked}
        listPrefs={listPrefs}
        listPrefsStore={userSettings.listPrefs}
        onListPrefsChange={handleListPrefsChange}
        onSelectView={handleSelectView}
        hiddenViews={userSettings.hiddenViews}
        importOffer={importOffer}
        onOpenDrawer={() => setDrawerOpen(true)}
        search={search}
        setSearch={setSearch}
        searchInputRef={searchInputRef}
        activeFolderName={activeFolderName}
        onClearFolder={() => setSelectedFolder(null)}
        onClearTag={() => setSelectedTag(null)}
        activeTag={selectedTag}
        mobileTabIndex={mobileTabIndex}
        foldersUnlocked={foldersUnlocked}
        viewMode={effectiveViewMode}
        onRequestNew={() => handleNewContact()}
        selectedId={view === 'contacts' ? selectedId : null}
        selectionMode={selectionMode}
        selectedIds={selectedIds}
        selectionAllStarred={selectionAllStarred}
        selectionAllArchived={selectionAllArchived}
        onRowClick={handleRowClick}
        onToggleSelected={toggleSelected}
        onRangeSelect={rangeSelect}
        onLongPressStart={beginLongPress}
        onLongPressEnd={cancelLongPress}
        onClearSelection={clearSelection}
        onDeselectAll={deselectAll}
        onSelectAllVisible={selectAllVisible}
        onBulkFavorite={() => void handleBulkFavorite()}
        onBulkArchive={requestBulkArchive}
        onBulkTag={openBulkTagPicker}
        onBulkMoveToFolder={handleBulkMoveToFolder}
        onBulkExport={() => void handleBulkExport()}
        onBulkTrash={requestBulkTrash}
        onRowContextMenu={(note, e) => openRowMenu(e, buildNoteMenu(note))}
        onContextMenu={openRowMenu}
        onOpenImport={() => setImportExportModal({ open: true, tab: 'import' })}
      />
    </Suspense>
    </SearchHighlights>
  );

  const bookmarksList = (
    <SearchHighlights {...searchHighlight}>
    <Suspense fallback={<div className="flex-1" aria-busy />}>
      <BookmarksList
        selectionMore={buildSelectionMore}
        place={placeScope}
        otherSpaceLine={otherSpaceLine}
        bookmarks={displayNotes}
        isNoteLocked={isNoteLocked}
        bookmarkKeys={bookmarkKeys}
        inheritedFolderId={inheritedFolderId}
        inheritedTags={inheritedTags}
        derivedKeys={spaceBookmarkKeys}
        /* Scoped, not raw: the derived "links from notes" rows answer to the
           active tag and folder like every other row in this pane. Left raw,
           they kept quoting notes the filter had excluded, and their presence
           also kept the pane from ever reading as empty - so the filter hint
           never appeared however narrow the filter was. */
        scanNotes={scopedActiveNotes}
        listPrefs={listPrefs}
        listPrefsStore={userSettings.listPrefs}
        onListPrefsChange={handleListPrefsChange}
        onSelectView={handleSelectView}
        hiddenViews={userSettings.hiddenViews}
        importOffer={importOffer}
        onOpenDrawer={() => setDrawerOpen(true)}
        search={search}
        setSearch={setSearch}
        searchInputRef={searchInputRef}
        activeFolderName={activeFolderName}
        onClearFolder={() => setSelectedFolder(null)}
        onClearTag={() => setSelectedTag(null)}
        activeTag={selectedTag}
        mobileTabIndex={mobileTabIndex}
        foldersUnlocked={foldersUnlocked}
        viewMode={effectiveViewMode}
        onRequestAdd={(url) => {
          const folderId = inheritedFolderId();
          if (folderId === false) return false;
          void (async () => {
            // Filed and tagged where the bar stands, for the reason handleNewContact
            // carries: a bookmark that misses the active filter is added into a list
            // that does not show it.
            const created = await createNote('', buildLinkBody(url), inheritedTags(), false, 'link', folderId);
            await refresh();
            // The title, not the body: the address is already in the form and
            // the name is what is left to type. Set BEFORE selecting: the focus
            // effect consumes the flag on the selection's render pass - the
            // same choreography handleNew runs.
            pendingFocus.current = 'title';
            await selectBookmarkForEdit(created.id);
            void runSync();
          })();
        }}
        onOpenBookmark={openBookmark}
        editingNoteId={view === 'bookmarks' ? selectedId : null}
        onSaveDerived={(d: BookmarkDraft) => {
          void (async () => {
            await createNote(d.name, buildLinkBody(d.url), d.tags, false, 'link', d.folderId);
            await refresh();
            void runSync();
          })();
        }}
        selectionMode={selectionMode}
        selectedIds={selectedIds}
        selectionAllStarred={selectionAllStarred}
        selectionAllArchived={selectionAllArchived}
        onRowClick={handleRowClick}
        onToggleSelected={toggleSelected}
        onRangeSelect={rangeSelect}
        onLongPressStart={beginLongPress}
        onLongPressEnd={cancelLongPress}
        onClearSelection={clearSelection}
        onDeselectAll={deselectAll}
        onSelectAllVisible={selectAllVisible}
        onBulkFavorite={() => void handleBulkFavorite()}
        onBulkArchive={requestBulkArchive}
        onBulkTag={openBulkTagPicker}
        onBulkMoveToFolder={handleBulkMoveToFolder}
        onBulkExport={() => void handleBulkExport()}
        onBulkTrash={requestBulkTrash}
        onOpen={(url) => openExternal(url, { browser: true })}
        onOpenNote={(noteId) => {
          void handleSelectNote(noteId);
        }}
        onTrash={(note) => void handleTrash(note.id)}
        onRowContextMenu={(note, e) => openRowMenu(e, buildNoteMenu(note))}
        onContextMenu={openRowMenu}
        onRowMenu={(note, e) => ctxMenu.open(e, buildNoteMenu(note))}
        onOpenMenu={ctxMenu.open}
        onOpenImport={() => setImportExportModal({ open: true, tab: 'import' })}
        focusSignal={bookmarkFocusSignal}
      />
    </Suspense>
    </SearchHighlights>
  );
  return { contactsList, bookmarksList };
}
