import { Suspense, useEffect, useMemo, useRef, type Dispatch, type MouseEvent, type RefObject, type SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import type { AttachmentStore } from '../attachmentStore';
import { uploadFailure } from '../uploadFailure';
import { formatFileSize, validateAttachment } from '../attachmentValidation';
import { checkInEntry } from '../checkIn';
import { CheckInCard } from '../CheckInCard';
import { lazyPart } from '../chunkLoad';
import { PaneLoadError } from './PaneLoadError';
import type { LinkIndex } from '../connectionsIndex';
import type { ContextMenuItem, useContextMenu } from '../ContextMenu';
import { clearOwnHome, dashboardWidgets, hasOwnHome, homeKeyFor, writeDashboardSetting } from '../dashboard/dashboardLayout';
import { DashboardEnvContext, homeTaskTarget, type DashboardEnv } from '../dashboard/env';
import { canSaveDateCounter, deleteDateCounter, resetDateCounter, saveDateCounter } from '../dateCounters/model';
import { newRegisterId, REGISTER_ID } from '../registers';
import type { LocalNote } from '../db';
import { isDemoMode, proUnlocked } from '../demo';
import type { EditorHandle } from '../Editor';
import { attachmentLine } from '../fileNames';
import { extractFileItems } from '../filesListModel';
import { formatInstant } from '../intlFormat';
import { JournalCalendarCard, type CalendarCardExtras } from '../JournalCalendar';
import { MedicationCard } from '../MedicationCard';
import { createNote, updateNote } from '../notesRepo';
import { deriveDisplayTitle, isCheckIn, isHealthOnlyJournal, toLocalIso, type DayIndex } from '../notesViewUtils';
import { newJournalTitle } from '../newItem';
import { PRO_BASE_STORAGE_BYTES } from '../pricing';
import { birthdayIn } from '../reminders';
import { fromLockedRead } from '../settingsSeal';
import { isFixedSpace } from '../spaces';
import { SwipeRowActionsContext } from '../swipeRow';
import { appendToNote, type TaskItem } from '../tasks';
import type { BindSetting, UserSettings } from '../userSettings';
import type { View } from '../views';
import type { Authed } from './shellTypes';
import type { useCalendarItems } from './useCalendarItems';
import type { useCheckIn } from './useCheckIn';
import type { useNoteLists } from './useNoteLists';
import type { useQuickAdd } from './useQuickAdd';
import type { useSettingsDoors } from './useSettingsDoors';
import type { useSettingsState, useShellState } from './useShellState';
import type { useSpacesState } from './useSpacesState';
import type { useStorageQuota, useStorageSizes } from './useStorageUsage';
import type { useTaskActions } from './useTaskActions';

// Home's widgets load when Home first draws.
const DashboardLazy = lazyPart(() => import('../dashboard/Dashboard').then((m) => m.default), PaneLoadError);

/**
 * Home dashboard widgets, prebuilt Home cards, quick-capture/voice handlers,
 * DashboardEnv, and the lazy dashboardPane.
 */
export function useHome(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  storageQuota: ReturnType<typeof useStorageQuota>;
  noteLists: ReturnType<typeof useNoteLists>;
  storageSizes: ReturnType<typeof useStorageSizes>;
  checkInBag: ReturnType<typeof useCheckIn>;
  calendarItems: ReturnType<typeof useCalendarItems>;
  quickAddBag: ReturnType<typeof useQuickAdd>;
  openTasks: TaskItem[];
  taskActions: ReturnType<typeof useTaskActions>;
  editorRef: RefObject<EditorHandle | null>;
  flushEditingBody: () => void;
  checkInCardList: readonly LocalNote[];
  checkInEntryOn: (day: string) => LocalNote | undefined;
  isNoteLocked: (n: LocalNote) => boolean;
  bind: BindSetting;
  auth: Authed;
  ctxMenu: ReturnType<typeof useContextMenu>;
  calendarDays: DayIndex;
  calendarExtras: CalendarCardExtras;
  spaceFolderForNew: () => string | null | false;
  refresh: () => Promise<LocalNote[]>;
  setEditorRevision: Dispatch<SetStateAction<number>>;
  scheduleSync: () => void;
  withFreshestBody: (n: LocalNote) => LocalNote;
  attachmentStoreRef: RefObject<AttachmentStore | null>;
  quotaRef: RefObject<{ usedBytes: number; maxBytes: number } | null>;
  t: TFunction<'notes', undefined>;
  gatedIdsKey: string;
  handleSelectNote: (id: string) => Promise<void>;
  openRowMenu: (e: MouseEvent, items: ContextMenuItem[]) => void;
  buildNoteMenu: (n: LocalNote, opts?: { alone?: boolean }) => ContextMenuItem[];
  zenMode: boolean;
  zenUnlocked: boolean;
  setZenMode: Dispatch<SetStateAction<boolean>>;
  sidebarCollapsed: boolean;
  chooseSidebarCollapsed: (next: boolean | ((prev: boolean) => boolean)) => void;
  resetPaneWidths: () => void;
  handleSelectView: (next: View) => Promise<void>;
  handleSelectTag: (tag: string | null) => Promise<void>;
  handleSelectFolder: (id: string | null) => Promise<void>;
  openStorageUsage: () => void;
  ownFilesHere: boolean;
  ownNotesHere: boolean;
  linkIndex: LinkIndex;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  openGraphWorkspace: ReturnType<typeof useSettingsDoors>['openGraphWorkspace'];
}) {
  const {
    shell, settingsBag, spacesBag, storageQuota, noteLists, storageSizes, checkInBag, calendarItems, quickAddBag,
    taskActions, openTasks, editorRef, flushEditingBody, checkInCardList, checkInEntryOn, isNoteLocked, bind, auth, ctxMenu,
    calendarDays, calendarExtras, spaceFolderForNew, refresh, setEditorRevision, scheduleSync, withFreshestBody,
    attachmentStoreRef, quotaRef, t, gatedIdsKey, handleSelectNote, openRowMenu, buildNoteMenu, zenMode, zenUnlocked,
    setZenMode, sidebarCollapsed, chooseSidebarCollapsed, resetPaneWidths, handleSelectView, handleSelectTag,
    handleSelectFolder, openStorageUsage, ownFilesHere, ownNotesHere, linkIndex, mutateSettings, openGraphWorkspace,
  } = args;
  const { view, search, setView, setShowUpgrade, selectedId, flashToast, setShowSettings, setShowStats, allNotes } = shell;
  const { userSettings, listPrefs } = settingsBag;
  const { filterSpace, spaceName, trackersVisible } = spacesBag;
  const { refreshStorage, viewQuota } = storageQuota;
  const { listedNotes, liveNotes } = noteLists;
  const { displayStorageUsedBytes, fileItems } = storageSizes;
  const { saveCheckIn, openCheckInDay, openCheckInSettings, openTrackerSettings, checkInNotesRef } = checkInBag;
  const { openCalendarItem, handleBackfillDate, openCalendarCreate } = calendarItems;
  const { openQuickAdd } = quickAddBag;
  const { handleToggleTask, handleOpenTaskSource } = taskActions;
  // Home: the widgets, the two cards it draws as they are, and what every
  // widget reads.
  // Each space can have its own Home; All and Spaces off show the shared
  // one.
  const homeSpace = filterSpace && isFixedSpace(filterSpace) ? filterSpace : null;
  const homeKey = homeKeyFor(userSettings.dashboard, homeSpace);
  const homeWidgets = useMemo(() => dashboardWidgets(userSettings.dashboard, homeKey), [userSettings.dashboard, homeKey]);
  // Home holds no items, so typing in its search field searches All. The
  // field is the same element in both views and keeps its focus.
  useEffect(() => {
    if (view === 'dashboard' && search.trim()) setView('home');
  }, [view, search]);
  const onHome = view === 'dashboard';
  const isNoteLockedRef = useRef(isNoteLocked);
  isNoteLockedRef.current = isNoteLocked;
  const homePool = useMemo(() => {
    void gatedIdsKey;
    return listedNotes.filter((n) => (listPrefs.showLocked || n.locked !== 1) && (listPrefs.showProtected || n.pinProtected !== 1)
      && (trackersVisible || isNoteLockedRef.current(n) || (!isCheckIn(n) && !isHealthOnlyJournal(n))));
  }, [listedNotes, listPrefs.showLocked, listPrefs.showProtected, trackersVisible, gatedIdsKey]);
  // The widgets read the notes array, which takes the editor's typing only on
  // a flush: move it in when Home comes up, so a task ticked in the note is gone.
  useEffect(() => {
    if (!onHome) return;
    editorRef.current?.flushPendingSave();
    flushEditingBody();
  }, [onHome, flushEditingBody]);
  const homeHasMedication = trackersVisible && onHome && homeWidgets.some((w) => w.k === 'medication');
  const homeCheckIn = trackersVisible && onHome && homeWidgets.some((w) => w.k === 'checkIn') ? (
    <CheckInCard
      grid
      home
      notes={checkInCardList}
      entryOn={checkInEntryOn}
      isGated={isNoteLocked}
      settings={userSettings.checkIn}
      onSettingsChange={bind('checkIn').onChange}
      trackerSettings={userSettings.trackerSettings}
      onTrackerSettingsChange={bind('trackerSettings').onChange}
      medications={userSettings.medications}
      medicationCard={homeHasMedication}
      factors={userSettings.factors}
      isPro={auth.isPro}
      onOpenUpgrade={() => setShowUpgrade({ trigger: null })}
      onSave={saveCheckIn}
      onOpenDay={openCheckInDay}
      onOpenSettings={openCheckInSettings}
      onOpenTrackers={openTrackerSettings}
      openMenu={ctxMenu.open}
    />
  ) : null;
  const homeMedication = homeHasMedication ? (
    <MedicationCard
      grid
      home
      notes={checkInCardList}
      isGated={isNoteLocked}
      medications={userSettings.medications}
      supplyUnlocked={proUnlocked(auth.isPro)}
      onSave={saveCheckIn}
      onOpenDay={openCheckInDay}
      onOpenTrackers={openTrackerSettings}
      openMenu={ctxMenu.open}
    />
  ) : null;
  const homeCalendar = onHome && homeWidgets.some((w) => w.k === 'calendar') ? (
    <JournalCalendarCard
      grid
      home
      entries={calendarDays}
      onOpen={openCalendarItem}
      onPick={(day) => void handleBackfillDate(day)}
      onToday={() => void handleBackfillDate(toLocalIso(new Date()))}
      creates="journal"
      onEvent={(day) => openCalendarCreate(day)}
      {...calendarExtras}
    />
  ) : null;

  async function homeTask(input: string) {
    try { return await quickAddBag.taskPort.text(input); }
    catch { shell.flashToast(t('shell:standalone.keepDraft')); return null; }
  }
  async function handleHomeQuickTask(text: string): Promise<boolean> {
    editorRef.current?.flushPendingSave();
    return !!await homeTask(text);
  }

  /** Ensure today's journal entry exists and return it (or null if locked/gated). */
  async function ensureTodayJournal(): Promise<LocalNote | null> {
    const today = toLocalIso(new Date());
    const existing = checkInEntry(checkInNotesRef.current, today);
    if (existing) {
      if (isNoteLocked(existing) || existing.locked === 1) return null;
      return existing;
    }
    const date = new Date(today + 'T12:00:00');
    const folderId = spaceFolderForNew();
    if (folderId === false) return null;
    const created = await createNote(newJournalTitle(date, userSettings), '', undefined, undefined, 'journal', folderId);
    await updateNote(created.id, {
      trackers: { ...(created.trackers as Record<string, unknown> | undefined), journalDate: today },
    }, created.updatedAt);
    return { ...created, trackers: { ...(created.trackers as Record<string, unknown> | undefined), journalDate: today } };
  }

  /** Quick capture text from Home into today's journal, Quick Tasks, or a new note. */
  async function handleHomeQuickCapture(text: string, mode: 'journal' | 'task' | 'note'): Promise<{ id: string; title: string } | null> {
    const clean = text.trim();
    if (!clean) return null;
    editorRef.current?.flushPendingSave();
    if (mode === 'task') {
      return homeTask(clean);
    }
    if (mode === 'journal') {
      const entry = await ensureTodayJournal();
      if (!entry) return null;
      const fresh = withFreshestBody(entry);
      const written = await appendToNote(fresh.id, fresh.body, [clean], false, isNoteLocked);
      if (written == null) return null;
      await refresh();
      if (fresh.id === selectedId) setEditorRevision((r) => r + 1);
      scheduleSync();
      return { id: fresh.id, title: deriveDisplayTitle(fresh, false) };
    }
    const lines = clean.split(/\r?\n/);
    const title = lines[0]?.trim() || '';
    const body = lines.length > 1 ? lines.slice(1).join('\n').trim() : '';
    const folderId = spaceFolderForNew();
    if (folderId === false) return null;
    const created = await createNote(title, body, [], false, 'note', folderId);
    await refresh();
    scheduleSync();
    return { id: created.id, title: deriveDisplayTitle(created, false) };
  }

  /** Quick capture voice note from Home: encrypt + attach to today's journal or a new note. */
  async function handleHomeQuickVoice(file: File, mode: 'journal' | 'task' | 'note'): Promise<{ id: string; title: string } | null> {
    const store = attachmentStoreRef.current;
    if (!store) return null;
    const v = validateAttachment(file, proUnlocked(auth.isPro), (quotaRef.current?.maxBytes ?? 0) > PRO_BASE_STORAGE_BYTES);
    if (!v.ok) {
      flashToast(v.error);
      return null;
    }
    editorRef.current?.flushPendingSave();
    try {
      const { uuid, meta, uploaded } = await store.uploadAttachment(file);
      void uploaded.catch(() => {});
      const line = attachmentLine(meta.name, formatFileSize(meta.size), meta.mime, uuid);
      let targetId: string;
      let targetTitle: string;
      if (mode === 'journal') {
        const entry = await ensureTodayJournal();
        if (!entry) return null;
        const fresh = withFreshestBody(entry);
        const nextBody = fresh.body.trim() ? `${fresh.body.replace(/\s+$/, '')}\n\n${line}\n` : `${line}\n`;
        await updateNote(fresh.id, { body: nextBody });
        targetId = fresh.id;
        targetTitle = deriveDisplayTitle(fresh, false);
      } else {
        const stamp = formatInstant(new Date(), 'time');
        const title = `${t('shell:dashboard.quickCapture.voiceNoteTitle')} · ${stamp}`;
        const folderId = spaceFolderForNew();
        if (folderId === false) return null;
        const created = await createNote(title, `${line}\n`, [], false, 'note', folderId);
        targetId = created.id;
        targetTitle = deriveDisplayTitle(created, false);
      }
      await refresh();
      if (targetId === selectedId) setEditorRevision((r) => r + 1);
      scheduleSync();
      void uploaded.then(() => { void refreshStorage(); }).catch(() => {});
      return { id: targetId, title: targetTitle };
    } catch (err) {
      if (store === attachmentStoreRef.current) flashToast(uploadFailure(err, store.inOwnStorageNow()).error);
      return null;
    }
  }

  // Demo makes zero server calls so viewQuota is null; show the local vault
  // sum against the 1 GB Pro cap so the Storage widget ring is live in demo.
  const homeStorageMaxBytes = viewQuota?.maxTotalBytes ?? (isDemoMode() ? PRO_BASE_STORAGE_BYTES : 0);

  const dashboardEnv: DashboardEnv = {
    pool: homePool,
    listed: listedNotes,
    everywhere: liveNotes,
    gatedKey: gatedIdsKey,
    isNoteLocked,
    fileItemsOf: extractFileItems,
    openTasks,
    taskOwners: noteLists.taskOwners, taskPort: quickAddBag.taskPort,
    birthdayIn,
    listPrefs,
    selectedId,
    open: (id) => void handleSelectNote(id),
    onNoteContextMenu: (e, n) => openRowMenu(e, buildNoteMenu(n, { alone: true })),
    shellMenu: {
      onQuickAdd: () => openQuickAdd({}),
      zenMode,
      onToggleZen: () => {
        if (!zenUnlocked) { setShowUpgrade({ trigger: 'zen' }); return; }
        setZenMode((z) => !z);
      },
      sidebarCollapsed,
      onToggleSidebar: () => chooseSidebarCollapsed((v) => !v),
      onResetPaneWidths: resetPaneWidths,
      onOpenSettings: () => setShowSettings(true),
    },
    openCalendarItem,
    calendarDays,
    calendarCard: homeCalendar,
    checkInCard: homeCheckIn,
    medicationCard: homeMedication,
    toggleTask: (task, checked) => {
      const n = noteLists.taskOwners.find((x) => x.id === task.noteId);
      if (!n) return;
      if (n.locked === 1) {
        flashToast(t('shell:dashboard.taskReadOnly'));
        return;
      }
      return handleToggleTask(homeTaskTarget(task, withFreshestBody(n)), checked);
    },
    openTaskSource: (task) => void handleOpenTaskSource(task),
    addQuickTask: handleHomeQuickTask,
    quickCapture: handleHomeQuickCapture,
    quickVoiceCapture: handleHomeQuickVoice,
    saveCheckIn,
    openJournalDay: openCheckInDay,
    openTrackers: openTrackerSettings,
    startToday: () => void handleBackfillDate(toLocalIso(new Date())),
    goTo: (next) => void handleSelectView(next),
    openVault: (filter) => {
      shell.setVaultFilter(filter);
      void handleSelectView('vault');
    },
    openTag: (tag) => void handleSelectTag(tag),
    openFolder: (id) => void handleSelectFolder(id),
    openStats: () => setShowStats(true),
    openRewind: () => shell.setShowRewind(true),
    openGraph: (lens) => openGraphWorkspace({ lens }),
    openStorage: openStorageUsage,
    refreshStorage,
    storageUsedBytes: displayStorageUsedBytes,
    storageMaxBytes: homeStorageMaxBytes,
    storageNoteCount: allNotes.length,
    storageFileCount: fileItems.length,
    storageFilesElsewhere: ownFilesHere,
    storageNotesElsewhere: ownNotesHere,
    linkIndex,
    itemStyles: userSettings.itemStyles,
    folders: userSettings.folders,
    includeSubfolders: userSettings.includeSubfolders,
    trackerSettings: userSettings.trackerSettings,
    dateCounters: userSettings.dateCounters,
    saveDateCounter: (draft, id) => {
      if (!canSaveDateCounter(userSettings.dateCounters, id)) return null;
      const targetId = id && REGISTER_ID.test(id) ? id : newRegisterId();
      mutateSettings((prev) => ({ ...prev, dateCounters: saveDateCounter(prev.dateCounters, draft, targetId).counters }));
      return targetId;
    },
    deleteDateCounter: (id) => {
      mutateSettings((prev) => ({ ...prev, dateCounters: deleteDateCounter(prev.dateCounters, id) }));
    },
    resetDateCounter: (id, today) => {
      mutateSettings((prev) => ({ ...prev, dateCounters: resetDateCounter(prev.dateCounters, id, today) }));
    },
    medications: userSettings.medications,
    factors: userSettings.factors,
    trackersVisible,
    notesCreated: userSettings.notesCreated,
    writingDays: userSettings.writingDays?.dates,
    firstSeenAt: userSettings.firstSeenAt ?? null,
    isPro: auth.isPro,
    unlocked: proUnlocked(auth.isPro),
    onUpgrade: () => setShowUpgrade({ trigger: null }),
    locked: fromLockedRead(userSettings),
  };
  const dashboardPane = onHome ? {
    body: (
      <SwipeRowActionsContext.Provider value={null}>
        <DashboardEnvContext.Provider value={dashboardEnv}>
          <Suspense fallback={<div className="flex-1" />}>
            <DashboardLazy
              widgets={homeWidgets}
              onWrite={(next) => mutateSettings((prev) => ({ ...prev, dashboard: writeDashboardSetting(prev.dashboard, next, homeKey) }))}
              ownHome={homeSpace ? {
                space: homeSpace,
                spaceName: spaceName(homeSpace),
                on: hasOwnHome(userSettings.dashboard, homeSpace),
                set: (list) => mutateSettings((prev) => ({
                  ...prev,
                  dashboard: list ? writeDashboardSetting(prev.dashboard, list, homeSpace) : clearOwnHome(prev.dashboard, homeSpace),
                })),
              } : undefined}
            />
          </Suspense>
        </DashboardEnvContext.Provider>
      </SwipeRowActionsContext.Provider>
    ),
  } : undefined;
  return { homeKey, homeWidgets, homePool, dashboardPane };
}
