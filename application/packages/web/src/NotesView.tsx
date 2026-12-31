import { personasInUse } from './personaLinks';
import { markRatingDone } from './ratingPrompt';
import { ReusedLoginsContext } from './reusedLogins';
import { SignInUseContext, rankVaultSignIns } from './signInUse';
import { PersonaLinksContext, PersonaNamesContext } from './personaLinksContext';
import { Suspense, useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { Folder, Microphone, Stop } from './icons';
import { SpacesContext } from './SpacesContext';
import { SharedSpacesContext, useSharedSpacesShell } from './collab/SharedSpacesContext';
import { useAuth } from './auth';
import type { ParsedTotpUri, SupabaseClient } from '@notes/shared';
import {
  getNote,
  listNotes,
  createNote,
  updateNoteFrom,
} from './notesRepo';
import { useTotpDeepLinks } from './useTotpDeepLinks';
import { setAutoLocationWriter } from './autoLocation';
import { LOCATION_KEY, readLocation } from './noteLocation';
import { renderEmptyTrash, renderDeleteNote, renderBulkDelete } from './notesView/deleteLayer';
import { parseLinkBody } from './linkBody';
import { folderCounts as computeFolderCounts } from './folders';
import { liveItemIds } from './itemDrag';
import { renderListPane } from './notesView/shellList';
import { LooksContext, noteTintVars } from './looks/LookGlyph';
import {
  resolveNoteLook,
} from './itemStyles';
import { db, notesWriteCount, type LocalNote } from './db';
import { inSection, sectionOf } from './sectionLock';
import { activeImportCount } from './import/importModal/activeImports';
import type { ImportResultTarget } from './import/importModal/types';
import { ConflictModal } from './ConflictModal';
import { type EditorHandle } from './Editor';
import {
  renderPluginSheet, renderTemplateFill, renderAmbiguousLink, renderCreateLinkedNote, renderNoteIconPicker,
} from './notesView/noteToolsLayer';
import { type TagInputHandle } from './TagInput';

import {
  alertDefaults,
  toggleHiddenView,
  loadLocalSettings,
  withCredentialChanges,
} from './userSettings';
import { Button, EmptyState, Modal, Snackbar } from './ui';
import { useVoiceRecorder } from './useVoiceRecorder';
import { formatDuration } from './formatDuration';
import { type UpgradeTrigger } from './UpgradeModal';
import { PinGateModal } from './ProtectedNoteGate';
import { useLinkedPersonas } from './notesView/useLinkedPersonas';
import { appLockDue, canLockNow, lockAppNow, reLockGeneration, rememberZen, reopenZen } from './appReLock';
import { clearLastOpen, rememberNoteAnchor } from './notesView/listPlace';
import { useNoteEditing } from './useNoteEditing';
import { runAfterDraftLeave } from './editorMergeGuard';
import { useSyncOrchestrator } from './useSyncOrchestrator';
import { useNoteFullWidth, useShellAppearance } from './theme';
import { useSyncedDisplay } from './notesView/useSyncedDisplay';
import { pluginsShown } from './onDeviceAi';
import { useGraphNotes } from './notesView/useGraphNotes';
import { addWidget, dashboardWidgets, fitsDashboard, writeDashboardSetting } from './dashboard/dashboardLayout';
import { canSaveDateCounter, liveDateCounters, saveDateCounter } from './dateCounters/model';
import { newRegisterId } from './registers';
import { MARKDOWN_NOTE_TYPES } from './noteTypes';
import { fromLockedRead } from './settingsSeal';
import { BackRow } from './ui/BackRow';
import { MilestoneToast } from './MilestoneToast';
import { SeasonalEffectHost } from './notesView/useThemeBuilder';
import { FormatBarContext } from './formatBarContext';
import { useKeyboardShortcuts } from './useKeyboardShortcuts';
import { useMultiSelect } from './useMultiSelect';
import {
  ContextMenu,
  useContextMenu,
  shouldUseBrowserDefault,
  isTouchContextMenu,
  optsOutOfAppMenu,
  type ContextMenuItem,
} from './ContextMenu';
import { isDemoMode, proUnlocked } from './demo';
import { isSpaceSection, nextSpaceView } from './spaces';
import { ViewModeContext } from './viewMode';
import { ViewCountsContext } from './ViewMenu';
import { SHOW_PHRASE_ONCE_KEY } from './authStorage';
import { trustAwareStorage } from './trustStorage';
import { ImageStore } from './imageStore';
import { ConfirmModal } from './ConfirmModal';
import { useClipper } from './notesView/useClipper';
import type { BookmarkClip } from './BookmarkItem';
import { AttachmentStore } from './attachmentStore';
import {
  type TaskItem,
  canUncheckAllTasks,
  canDeleteCheckedTasks,
  canSortTasksByStatus,
  sortTasksByStatusInNote,
} from './tasks';
import { useIsMobile, useIsPhoneLayout, useIsTouchDevice, useMobileTabIndex } from './useIsMobile';
import { usePhonePanes } from './notesView/usePhonePanes';
import { isStandaloneType } from './tasks/standaloneType';
import { FloatingNewMenu, NewButtonDock, NewTabButton } from './NewButton';
import { useKeyboardOpen } from './useKeyboardOpen';
import {
  SIDEBAR_WIDTH_DEFAULT, SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX,
  LIST_WIDTH_DEFAULT, LIST_WIDTH_MAX,
  SIDEBAR_VIEWPORT_CAP, LIST_VIEWPORT_CAP,
  EDITOR_DOCK_DEFAULT, EDITOR_DOCK_MIN, GRID_DOCK_MIN,
  STRIPS_W, DOCK_SIDEBAR_RESERVE, DOCK_GRID_RESERVE,
} from './usePaneResize';
import { useShellLayout } from './notesView/useShellLayout';
import { useMarkdownPillar } from './notesView/useMarkdownPillar';
import { askForRemindersOnce } from './notesView/useReminders';
import { isListViewTab, parseViewTab, viewTabIdFor, type ViewTabId } from './notesView/tabTargets';
import { useTabActions } from './notesView/useTabActions';
import { otherSide } from './notesView/sideBySide';
import { useTabPreferences, usePaneHistory } from './notesView/usePaneHistory';
import { useSpaceMoves } from './notesView/useSpaceMoves';
import { useDeviceHeartbeat } from './notesView/useDeviceHeartbeat';
import { useBlobStores } from './notesView/useBlobStores';
import { usePhoneAutofill } from './notesView/usePhoneAutofill';
import { detectPlatform } from './devices/platform';
import { useVaultLoad } from './notesView/useVaultLoad';
import { useEditorJumps } from './notesView/useEditorJumps';
import { useNoteIndexes } from './notesView/useNoteIndexes';
import { useSpacesState, useSpaceActions } from './notesView/useSpacesState';
import { useTagRail } from './notesView/useTagRail';
import { useNoteLists } from './notesView/useNoteLists';
import { useEditorPaneState } from './notesView/useEditorPaneState';
import { useBridgeHost } from './notesView/useBridgeHost';
import { useHealthSync } from './notesView/useHealthSync';
import { useSectionLock } from './notesView/useSectionLock';
import { useCalendarMenus } from './notesView/useCalendarMenus';
import { useReminderPlan } from './notesView/useReminderPlan';
import { useSwipeActions } from './notesView/useSwipeActions';
import { useSettingsWrites, useSettingsDoors, useStatisticsDoors } from './notesView/useSettingsDoors';
import { useOwnStorage, useOwnStorageSize } from './notesView/useOwnStorage';
import { useStorageQuota, useStorageSizes, useStorageReads } from './notesView/useStorageUsage';
import { useAppOpenChecks } from './notesView/useAppOpenChecks';
import { useListCounts, useTypeCounts } from './notesView/useListCounts';
import { useListScope } from './notesView/useListScope';
import { useTrackerFocusList } from './notesView/useTrackerFocusList';
import { useListLayout } from './notesView/useListLayout';
import { useOpenItem } from './notesView/useOpenItem';
import { useSideBySide } from './notesView/useSideBySide';
import { useEditorChrome, useHeaderHistory } from './notesView/useEditorChrome';
import { useOpenFeedEvent } from './notesView/useCalendarFeeds';
import { useCalendarData } from './notesView/useCalendarData';
import { useFooterStats } from './notesView/useFooterStats';
import { useNoteShortcuts } from './notesView/useNoteShortcuts';
import { useNoteLinks } from './notesView/useNoteLinks';
import { useCheckIn } from './notesView/useCheckIn';
import { useCalendarItems } from './notesView/useCalendarItems';
import { useQuickAdd } from './notesView/useQuickAdd';
import { useTrashActions, useEmptyTrash } from './notesView/useTrashActions';
import { PaneBackContext } from './androidBack';
import { useBackGestures } from './notesView/useBackGestures';
import { useStandalone } from './notesView/useStandalone';
import { useTaskActions } from './notesView/useTaskActions';
import { useNoteActions } from './notesView/useNoteActions';
import { useEditorModeSwitch } from './notesView/useEditorMode';
import { useItemLooks } from './notesView/useItemLooks';
import { useCheckInCards } from './notesView/useCheckInCards';
import { useNewMenu } from './notesView/useNewMenu';
import { useSignOutState, useSignOutActions, renderSessionExpired, renderSigningOut, renderSignOutUploading, renderSignOutUnsent, renderSignOutConfirm } from './notesView/useSignOut';
import { useSidebarPanels } from './notesView/useSidebarPanels';
import { useTaskFilePanes, useContactBookmarkPanes } from './notesView/useListPanes';
import { useNotesListPane } from './notesView/useNotesListPane';
import { renderPhoneTabs, renderMediaOverlays, renderTemplatesModal, renderNoteHistory, renderSizeToast, renderCalendarModal } from './notesView/overlayLayer';
import { renderSyncOptions, renderAppearanceSheet, renderSecurityModal, renderUpgradeModal, renderSettingsShell } from './notesView/settingsLayer';
import { renderStatsModal, renderGraphModal } from './notesView/graphLayer';
import { renderUploadProgress, renderImportPrompt, renderClipper, renderImportModal } from './notesView/transferLayer';
import { renderFolderPicker, renderTagPicker, renderCalendarQuestion, renderBulkTrashEmpty, renderBulkTrash, renderArchiveConfirm, renderDuplicateConfirm, renderDeleteChecked, renderTagConfirm } from './notesView/confirmLayer';
import { renderSpacePicker, renderCreateSpace, renderFolderDelete, renderSpaceToast } from './notesView/spaceLayer';
import { renderMarkdownCopyPrompt, renderMarkdownDelete, renderMarkdownDeleteMany } from './notesView/markdownDialogs';
import { renderQuickSwitcher } from './notesView/quickSwitcherLayer';
import { useLockGateCore, usePinGateState, useLockGateWrappers } from './notesView/useLockGate';
import { useCredentialExchange } from './notesView/useCredentialExchange';
import { useDisplayNotes } from './notesView/useDisplayNotes';
import { useNoteReveal, useNoteNavigation } from './notesView/useNoteNavigation';
import { useBookmarkContactActions } from './notesView/useBookmarkContactActions';
import { useShellState, useSettingsState } from './notesView/useShellState';
import { useSelectionFocus, useSelectionEffects, useSelectionActions } from './notesView/useSelection';
import { useSmartViewsState } from './notesView/useSmartViewsState';
import { useVaultReplace } from './search/useVaultReplace';
import { SmartViewsContext } from './search/smartViewsContext';
import { useHandleNew } from './notesView/useHandleNew';
import { useQuickSwitcher } from './notesView/useQuickSwitcher';
import { usePaletteEntries } from './notesView/usePaletteEntries';
import { useHome } from './notesView/useHome';
import type { Authed } from './notesView/shellTypes';

import { isViewShown, type View } from './views';
import { hiddenAtZero, resolveStartView, viewRows } from './viewRows';

const RewindModal = lazyModal(() => import('./stats/RewindModal').then(m => m.RewindModal));
const RateModal = lazyModal(() => import('./RateModal').then(m => m.RateModal));
const DonationModal = lazyModal(() => import('./DonationModal').then(m => m.DonationModal));
const platform = detectPlatform();
const PhoneWidgets = platform === 'ios' || platform === 'android' ? lazyPart(() => import('./mobileWidgets/useMobileWidgets').then(m => m.default)) : null;
const PhoneShares = platform === 'ios' || platform === 'android' ? lazyPart(() => import('./notesView/PhoneShares').then(m => m.default)) : null;
const TaskFeedbackLazy = lazyPart(() => import('./tasks/TaskFeedback').then(m => m.default));
const TaskWorkspaceLazy = lazyPart(() => import('./tasks/TaskWorkspace').then(m => m.default));
const SharedSpaceWorkspaceLazy = lazyPart(() => import('./i18n').then((i) => i.ensureCollabLoaded()).then(() => import('./collab/SharedSpaceWorkspace')).then(m => m.default));
const JoinSharedSpaceModalLazy = lazyPart(() => import('./i18n').then((i) => i.ensureCollabLoaded()).then(() => import('./collab/JoinSharedSpaceModal')).then(m => m.default));
const TaskRecordPaneLazy = lazyPart(() => import('./tasks/TaskRecordPane').then(m => m.default));
const CalendarPaneLazy = lazyPart(() => import('./CalendarPane').then((m) => m.default));
// Loaded only while a dead man's switch wipe waits for an answer: no boot cost.
const DmsReturnModalLazy = lazyPart(() => import('./notesView/DmsReturnModal').then((m) => m.DmsReturnModal));
// Own storage step 3, S5: a developer build only (decision 8), so a release build has no chunk of it.
const OwnStorageNoReachNoticeLazy = lazyPart(() => import('./OwnStorageNoReachNotice').then((m) => m.OwnStorageNoReachNotice));
// Loaded only while the mass delete guard holds a pull for an answer.
const MassDeleteModalLazy = lazyPart(() => import('./notesView/MassDeleteModal').then((m) => m.MassDeleteModal));
// Loaded only when an event of a subscribed calendar is opened (#619).
const FeedEventModalLazy = lazyModal(() => import('./FeedEventModal').then((m) => m.default));

import { NEW_MENU_PICKS } from './notesView/contextMenus';
import { useShellModes, useProNotices } from './notesView/useShellModes';
import { COMMAND_PREFIX, CommandPaletteContext } from './commandPalette';
import { fileItemMediaRef, isPictureFileItem } from './filesListModel';
import type { MediaRef } from './mediaRefs';
import {
  noteLinkName,
  canSplitNote,
} from './notesViewUtils';
import i18n from './i18n';

import { TrackerFocusLinkContext } from './trackerFocusStore';
import { type JournalTrackerData } from './trackerTypes';
import { useUpdateAvailable } from './updateAvailable';
import { renderExpandedSidebar, renderCollapsedSidebar, renderMobileDrawer } from './notesView/shellSidebar';
import { EditorTabs, renderEditorAccent } from './notesView/shellTabs';
import {
  renderSidebarResizeStrip, renderSidebarExpandStrip, ListPaneDivider, renderGridResizeStrip, renderGridExpandStrip, EditorPanes,
} from './notesView/paneDividers';
import { renderShellBanners } from './notesView/shellBanners';
import { renderFullFooter, renderMiniFooter } from './notesView/shellFooters';
import { useTagActions } from './notesView/useTagActions';
import { createTagPickerActions } from './notesView/tagPickerActions';
import { useFolderActions } from './notesView/useFolderActions';
import { useFilesUpload } from './notesView/useFilesUpload';
import {
  AboutModal,
  FeedbackModal,
  PasswordGeneratorModal,
} from './notesView/settingsCategories';
import { useExports } from './notesView/useExports';
import { useAutoBackupRunner } from './autoBackup/runner';
import { AutoBackupToastSlot, renderExportProgress, renderBurnError, renderBurnShare } from './notesView/exportLayer';
import { deviceLabelOf } from './deviceLabels';
import { createContextMenuBuilders } from './notesView/contextMenus';
import { NoteEditorPane } from './notesView/NoteEditorPane';
import { lazyModal, lazyPart } from './chunkLoad';
import { useTemplates } from './templates/useTemplates';

const QrScannerModalLazy = lazyModal(() => import('./QrScannerModal').then((m) => m.QrScannerModal));
const TotpAttachModalLazy = lazyModal(() => import('./TotpAttachModal').then((m) => m.TotpAttachModal));
// Static, never lazy: a test holds the rule and why.
import { MarkdownFilePane } from './markdownFolder/MarkdownFilePane';
import { MarkdownExplainer, MarkdownPitch } from './markdownFolder/MarkdownExplainer';
import { MarkdownDefaultAppCard } from './markdownFolder/MarkdownDefaultApp';
import { markdownDefaultAppSupported } from './markdownFolder/defaultApp';


function WidgetRecorder({ close, save }: { close: () => void; save: (file: File) => void }) {
  const { t } = useTranslation('editor');
  const { start, stop } = useVoiceRecorder();
  const [seconds, setSeconds] = useState<number | null>(null);
  const [error, setError] = useState(false);
  return (
    <Modal title={t('shell:dashboard.quickCapture.voiceNoteTitle')} onClose={close} className="max-w-sm space-y-4 p-6">
      {seconds === null ? (
        <Button icon={<Microphone />} onClick={() => {
          setError(false);
          void start(setSeconds, file => {
            if (file) save(file);
            close();
          }, () => { setError(true); setSeconds(null); }, 'audio/mp4');
        }}>{t('audio.recordAudio')}</Button>
      ) : (
        <Button icon={<Stop />} onClick={() => stop()}>{t('audio.stopRecording')} {formatDuration(seconds)}</Button>
      )}
      {error && <p role="alert" className="text-help text-danger">{t('shell:dashboard.quickCapture.micDenied')}</p>}
    </Modal>
  );
}

export function NotesView() {
  const { auth, supabase, signOut, forceSignOut, refreshProStatus, revalidationExpired, graduateLocalVault } = useAuth();
  if (auth.status !== 'authenticated') return null;
  return (
    <AuthenticatedView
      auth={auth}
      supabase={supabase}
      signOut={signOut}
      forceSignOut={forceSignOut}
      refreshProStatus={refreshProStatus}
      revalidationExpired={revalidationExpired}
      graduateLocalVault={graduateLocalVault}
    />
  );
}

function AuthenticatedView({
  auth,
  supabase,
  signOut,
  forceSignOut,
  refreshProStatus,
  revalidationExpired,
  graduateLocalVault,
}: {
  auth: Authed;
  supabase: SupabaseClient;
  signOut: (opts?: { keepUnsyncedNotes?: boolean }) => Promise<void>;
  forceSignOut: (reason?: string) => Promise<void>;
  refreshProStatus: () => Promise<void>;
  /** Boot revalidation hit a definitive CAPTCHA rejection - session is
   *  dead, show SessionExpiredModal. See auth.tsx, backlog #118. */
  revalidationExpired: boolean;
  graduateLocalVault: (opts: { enableSync: boolean }) => Promise<{ ok: true } | { ok: false; error: string }>;
}) {
  const { t } = useTranslation('notes');
  const { t: tShell } = useTranslation('shell');

  const isMobile = useIsMobile();
  const isPhoneLayout = useIsPhoneLayout();
  const touchScreen = useIsTouchDevice();
  const updateAvailable = useUpdateAvailable();
  const keyboardOpen = useKeyboardOpen();
  const mobileTabIndex = useMobileTabIndex();
  // Shell state, overlays, PIN gate lifecycle, toasts, and view filters (notesView/useShellState.ts)
  const shell = useShellState({
    editorRef: { get current() { return editorRef.current; } },
    flushEditingBodyRef: { get current() { return flushEditingBodyRef.current; } }, t,
    handleSetPinProtected: (...a) => handleSetPinProtected(...a), auth,
    latestNotesForToast: { get current() { return latestNotesForToast.current; } },
  });
  const {
    allNotes, setNotes, personaIndexRef, loadError, setLoadError, selectedId, setSelectedId, latestSelectedIdRef,
    setQuickSwitcherInTab, setSnapshotForbidden,
    search, setSearch, showGraph, showAbout, setShowAbout, showFeedback, setShowFeedback, showRate, setShowRate,
    showSyncOptions, setShowSyncOptions, showSecurity, setShowSecurity, showUpgrade, setShowUpgrade,
    exportProgress, setExportProgress, dmsWipe, tombstoneHold, refusedDelete, showNoteOptions, setShowNoteOptions,
    noteOptionsButtonRef, removeProtectionFor, setRemoveProtectionFor, requestRemoveProtection, setHistoryForNoteId,
    markUnlocked, lockNote, unlockNote, gateCopy, feedEvent, setFeedEvent, calendarModal,
    setImportExportModal, showShareMenu, setShowShareMenu, showSettings, setShowSettings, generatorMode, setGeneratorMode,
    scanningTotp, setScanningTotp, pendingTotpAttach, setPendingTotpAttach, totpQrFileInputRef, syncPaused, unsyncedLocal,
    settingsSolo, settingsCategory, setSettingsCategory, setSettingsRow, importToast,
    setImportToast, noteOverLimit, flashToast, burnError, view, setView, selectedTag,
    setSelectedTag, selectedFolder, setSelectedFolder, setVaultFilter, toast, setToast,
    donationReason, setDonationReason, setDrawerOpen, visibleTasks,
  } = shell;
  // Sign-out state (notesView/useSignOut.tsx)
  const {
    showSignOutConfirm, setShowSignOutConfirm, signingOut, setSigningOut, signOutUpload, setSignOutUpload, signOutUploadAbort,
    signOutDontRemind, setSignOutDontRemind, unsyncedCount, setUnsyncedCount, unsyncedFiles, setUnsyncedFiles, neverBackedUpNotes,
    setNeverBackedUpNotes,
  } = useSignOutState();
  // Settings hydration, section-locked notes, tag sort, and list preferences (notesView/useShellState.ts)
  const settingsBag = useSettingsState({ shell, auth, mutateSettings: (...a) => mutateSettings(...a), isNoteLocked: (...a) => isNoteLocked(...a) });
  const { userSettings, setUserSettings, protectedViews, shutViews, notes, latestNotesForToast, listPrefs } = settingsBag;

  // Core PIN lock gate and search index feed (notesView/useLockGate.ts)
  const { isNoteLocked, isItemProtected, isNoteLockedRef, graphIsNoteLocked, historyNote, gatedIdsKey, searchIndexVersion, indexedNotes, indexedGatedIdsKey } = useLockGateCore({
    shell, settingsBag,
  });

  // Link, related and meaning indexes (notesView/useNoteIndexes.ts)
  const { liveLinkNotes, linkIndex, getLinkGatedKey, getLinkResolver, fileUses, pluginRequest, canStartCleanup, relatedIndexVersion } = useNoteIndexes({
    shell, settingsBag, isNoteLocked, gatedIdsKey, auth,
  });

  // ── UI layout (per-device, see notesView/useShellLayout.ts) ──────
  const {
    tabsShown,
    fileFocusRef,
    toggleCalendarAgenda,
    sidebarCollapsed, setSidebarCollapsed, chooseSidebarCollapsed,
    notesListCollapsed, setNotesListCollapsed,
    viewsCollapsed, setViewsCollapsed,
    sidebarWidth, setSidebarWidth, notesListWidth, setNotesListWidth, editorDockWidth, setEditorDockWidth,
    shellRootRef, dragBadgeRef,
    sidebarResize, listResize, editorResize,
    sidebarExpandDrag, listExpandDrag, gridExpandDrag,
  } = useShellLayout(view, t);
  // ── Markdown pillar (notesView/useMarkdownPillar.ts) ──────────────
  const {
    markdownFile, setMarkdownFile,
    markdownDir, setMarkdownDir,
    markdownDirFilter, setMarkdownDirFilter,
    markdownTagFilter, setMarkdownTagFilter,
    markdownFilterSeed, setMarkdownFilterSeed,
    markdownExplain, setMarkdownExplain,
    markdownCopyPrompt, markdownDelete, setMarkdownDelete,
    markdownDeleteMany, setMarkdownDeleteMany,
    handleImportMarkdown, handleImportMarkdownMany,
    handleMarkdownDelete, handleMarkdownDeleteMany,
    markdownTags, markdownRestore,
  } = useMarkdownPillar({
    view,
    setView,
    openMarkdownView: () => void handleSelectView('markdown'),
    onTransfer: (file, importerId) => {
      if (shell.importExportModal.open || activeImportCount() || pendingImportableFiles) {
        flashToast(t('shell:markdown.openFailedBusy'));
        return;
      }
      setShowSettings(false);
      if (importerId === 'backup') setPendingImportableFiles({ kind: 'backup', file });
      else setImportExportModal({ open: true, tab: 'import', initialImport: { importerId, file } });
    },
    notes: allNotes,
    setNotes,
    setSelectedId,
    t,
    flashToast,
    spaceFolderForNew: () => spaceFolderForNew(),
    fileFocusRef,
    notesListCollapsed,
    setSidebarCollapsed,
    setNotesListCollapsed,
  });
  const [widgetVoice, setWidgetVoice] = useState(false);
  // Zen mode is intentionally NOT persisted: it's a "get out of my way
  // right now" gesture, not a layout preference. Reloads exit it so the
  // user isn't stuck wondering where the UI went. The one exception is an
  // app-lock re-lock (curtain or reload): the unlock puts back the screen
  // the lock took (`reopenZen` in appReLock.ts, GitHub #1225).
  const [zenMode, setZenMode] = useState(reopenZen);
  useEffect(() => {
    rememberZen(zenMode);
    return () => rememberZen(false);
  }, [zenMode]);
  const {
    fullScreenMode, setFullScreenMode, fullScreenScale, stepFullScreen, resetFullScreenScale,
    showDemoBanner, zenToolbar, setZenToolbar, zenUnlocked, foldersUnlocked,
  } = useShellModes({ auth });
  // Spaces (notesView/useSpacesState.ts)
  const spacesBag = useSpacesState({ foldersUnlocked, userSettings, t, notes, allNotes, selectedId });
  const {
    spacesOn, setActiveSpace, liveSpaces, liveIds, spaceName, viewSpace, filterSpace, activeSpace, spaceOfFolder, storedSpaces,
    spaceFolderList, importTarget, trackersVisible, effectiveHiddenViews,
  } = spacesBag;
  const getCollabToken = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  }, [supabase]);
  const sharedSpaces = useSharedSpacesShell({
    authenticated: auth.status === 'authenticated',
    getToken: getCollabToken,
  });
  const activeSharedSpace = sharedSpaces.activeSpace;
  const inSharedSpace = activeSharedSpace !== null;
  // Tease zen mode behind the upgrade modal: when the modal opens with
  // trigger='zen', temporarily activate zen so the user sees the clean
  // writing surface through the semi-transparent backdrop.
  useEffect(() => {
    if (showUpgrade?.trigger === 'zen' && !auth.isPro) setZenMode(true);
  }, [showUpgrade, auth.isPro]);
  useProNotices({ shell, auth });

  // Inline "+ Create Tag" flow: the button swaps to an input field in
  // place, user types a tag name, Enter creates a new pre-tagged note
  // so the tag materializes in the sidebar immediately. Escape cancels.
  // No new storage concept - tags are still just strings on notes.
  const [creatingTag, setCreatingTag] = useState(false);
  const [newTagDraft, setNewTagDraft] = useState('');

  const { toggle: toggleTheme, spellcheck, invisibles, setInvisibles } = useShellAppearance();
  const ctxMenu = useContextMenu();
  // The full New menu, opened from the right-click menu's New row at the
  // point that menu stands. The ref reads the menu's place at the click: the
  // row was built in an earlier render.
  const [newMenuAt, setNewMenuAt] = useState<{ x: number; y: number; beside?: DOMRect; newTab?: boolean } | null>(null);
  const handleNewTab = () => setNewMenuAt({ x: 8, y: 8, newTab: true });
  const ctxMenuStateRef = useRef(ctxMenu.state);
  ctxMenuStateRef.current = ctxMenu.state;
  // List rows (notes, tasks, files) answer right-click with the row menu.
  // On touch the same event is a long-press, which is how multi-select
  // starts - swallow it so neither this menu nor the WebView's own text
  // selection fires while the row is being selected. Spec: issue #208.
  // A bookmark row's touch "..." button opens the same menu through
  // ctxMenu.open directly: a tap arrives as a click, not as this event.
  const openRowMenu = (e: React.MouseEvent, items: ContextMenuItem[]) => {
    if (isTouchContextMenu(e)) {
      e.preventDefault();
      return;
    }
    ctxMenu.open(e, items);
  };
  /** The items the tag picker is open for, or null. It carries the ids
   *  because the same window serves one row and a whole selection. */
  const [tagPickerFor, setTagPickerFor] = useState<string[] | null>(null);
  // "Delete checked items" waiting on its confirm: the note, and how many
  // task lines the delete removes.
  const [deleteCheckedPending, setDeleteCheckedPending] = useState<{ note: LocalNote; count: number } | null>(null);
  const saveTimer = useRef<number | null>(null);
  const lastSyncAt = useRef<number>(0);
  // Stable ref for flushEditingBody - breaks the circular dependency
  // between runSync (defined early, calls flush) and useNoteEditing
  // (defined later, returns flush but takes runSync as input).
  const flushEditingBodyRef = useRef<() => void>(() => {});
  const handleTitleChangeRef = useRef<(id: string, title: string) => Promise<void>>(async () => {});
  // Refs for tab order: title input → tags input → editor body.
  const titleInputRef = useRef<HTMLTextAreaElement | null>(null);
  const tagInputRef = useRef<TagInputHandle | null>(null);
  const editorRef = useRef<EditorHandle | null>(null);
  const drawingFlushRef = useRef<(() => void) | null>(null);
  const sideEditorRef = useRef<EditorHandle | null>(null);
  const sideDrawingFlushRef = useRef<(() => void) | null>(null);
  // Jumps into the open note (notesView/useEditorJumps.ts)
  const { setPendingFileScroll, setPendingHeading, setPendingTask, setSearchJumpNudge } = useEditorJumps({
    shell, editorRef, t, notes, isNoteLockedRef, gatedIdsKey,
  });
  // Editor pane state (notesView/useEditorPaneState.ts)
  const paneState = useEditorPaneState({ latestSelectedIdRef, editorRef, isMobile, keyboardOpen, touchScreen });
  const {
    setEditorFocused, refocusAfterRemountRef, caretInOpenEditor, titleFocused, setTitleFocused, quickActionsTier, headerCompact,
    headerShowCalendar, bodyOverflows, noteScrollerEl, setNoteScroller, stickyTagRows, toolbarVisible, toggleToolbar, mobileEditing,
    mobileKeyboard, softKeyboardUp, pendingFocus, requestNoteFocus, taskInputRef,
  } = paneState;

  const imageStoreRef = useRef<ImageStore | null>(null);
  const attachmentStoreRef = useRef<AttachmentStore | null>(null);
  /** Raw notes array from the latest `refresh()` call, fed to the local desktop bridge (5.2). */
  const lastRefreshedNotesRef = useRef<LocalNote[]>([]);

  const {
    refresh,
    keepStaleEditorText,
    runSync,
    resolveConflict,
    quotaExceeded,
    setQuotaExceeded,
    quotaRefusedReason,
    setQuotaRefusedReason,
    quotaExceededSince,
    setQuotaExceededSince,
    sessionExpired,
    pushErrors,
    setPushErrors,
    pushErrorsDismissedKey,
    conflictQueue,
    enqueueConflict,
    storagePastDue,
    storagePastDueDismissed,
    setStoragePastDueDismissed,
    freshVaultNotice,
    setFreshVaultNotice,
    trashPurgeReady,
    settingsGenRef,
    quotaRef,
  } = useSyncOrchestrator({
    auth,
    supabase,
    forceSignOut,
    setUserSettings,
    setNotes,
    flushEditingBodyRef,
    imageStoreRef,
    attachmentStoreRef,
    selectedId,
    editingBodyRef: { get current() { return editingBodyRef.current; } },
    setEditorRevision: (value) => setEditorRevision(value),
    keepFocusOnRemount: () => {
      const open = latestSelectedIdRef.current;
      refocusAfterRemountRef.current = open ? caretInOpenEditor(open) : null;
    },
    isNoteLocked,
    gateCopy,
    onNotesLoaded: (all) => { lastRefreshedNotesRef.current = all; },
  });

  // First read and first sync (notesView/useVaultLoad.ts)
  const { freshVaultSessionRef, firstSyncDone, localReadDone, loadFailure, handleDbReload } = useVaultLoad({
    freshVaultNotice, refresh, setLoadError, runSync,
  });

  // Image and attachment stores (notesView/useBlobStores.ts)
  useBlobStores({ shell, supabase, auth, quotaRef, t, imageStoreRef, setQuotaExceeded, attachmentStoreRef, userSettings });

  // Device heartbeat (notesView/useDeviceHeartbeat.ts)
  useDeviceHeartbeat({ unsyncedLocal, auth, supabase, forceSignOut });

  // Settings writes and the first doors (notesView/useSettingsDoors.ts)
  const {
    mutateSettings, bind, openThemeBuilder, resumeThemeBuilder, themeBuilder, openFormatBarSettings, openHotkeys, openSettingsDoor,
  } = useSettingsWrites({ shell, settingsBag, settingsGenRef, auth });
  // Space actions (notesView/useSpacesState.ts)
  function goToAll() { void handleSelectView('home'); }
  const { createSpaceOpen, setCreateSpaceOpen, spacesContextValue } = useSpaceActions({
    shell, spacesBag, auth, mutateSettings, userSettings, t, openSettingsDoor, goToAll,
  });
  // Own storage (notesView/useOwnStorage.ts)
  const {
    openSetPinForProtect, openOwnStorage, footerOwnStorage, ownFilesHere, ownFilesBytes, setOwnFilesBytes, ownSeen, notesNoReach,
    notesPaused, ownNotesHere,
  } = useOwnStorage({ shell, auth, imageStoreRef, attachmentStoreRef, supabase });
  // Settings doors (notesView/useSettingsDoors.ts)
  const settingsDoors = useSettingsDoors({
    shell, auth, editorRef, sideEditorRef, drawingFlushRef, sideDrawingFlushRef, flushEditingBodyRef, userSettings,
    mutateSettings, openFormatBarSettings,
  });
  const {
    openImageSettings, openCalendarSettings, openDevices, openOnDeviceAiSettings, openGraphWorkspace,
    pickNoteIcon, formatBarContext, formatBarBoard, importOffer,
  } = settingsDoors;

  const {
    exportSingleMarkdown,
    exportSingleHtml,
    exportSingleImage,
    exportSingleDocx,
    exportSingleXlsx,
    exportSingleCsv,
    exportDrawing,
    exportCanvas,
    exportDoodle,
    exportAllMarkdownZip,
    exportAllHtmlZip,
    exportAllDocxZip,
    closeExportProgress,
    exportAllJson,
    exportEncryptedBackup,
    exportEncryptedFullBackup,
    decryptFullBackup,
    mergeRestoredSettings,
    exportSettingsBackup,
    restoreSettingsBackup,
    resetAllSettings,
    exportVault,
    exportVaultZip,
    exportVaultCxf,
    exportVaultCxp,
    exportBookmarks,
    exportContacts,
    exportDrawings,
    exportCalendar,
    exportNotesMarkdownZip,
    printNote,
    importEncryptedBackup,
  } = useExports({
    supabase,
    trackersVisible,
    auth,
    userSettings,
    mutateSettings,
    imageStoreRef,
    attachmentStoreRef,
    setExportProgress,
  });
  // Automatic backups (#566) read the vault through these at the moment a
  // run starts.
  useAutoBackupRunner({
    flush: async () => {
      if (!(await flushBeforeLock(allNotes.map((note) => note.id)))) return false;
      flushEditingBodyRef.current();
      return true;
    },
    notes: (onSnapshot) => listNotes({ snapshot: true, onSnapshot }),
    revision: notesWriteCount,
    loaded: () => localReadDone && !loadError,
    encryptionKey: () => auth.encryptionKey,
    pubkey: () => auth.pubkey,
    imageStore: () => imageStoreRef.current,
    attachmentStore: () => attachmentStoreRef.current,
    settings: loadLocalSettings,
    deviceName: () => deviceLabelOf(userSettings.deviceLabels, auth.deviceId) ?? '',
    deviceId: () => auth.deviceId,
    exporting: () => exportProgress !== null && !exportProgress.done,
  });

  // Quick-add/created-item focus, open-note persistence, and derived-title commit (notesView/useSelection.ts)
  useSelectionFocus({
    shell, paneState, titleInputRef, patchLocal: (...a) => patchLocal(...a), scheduleSync: (...a) => scheduleSync(...a),
  });

  // Storage quota (notesView/useStorageUsage.ts)
  const storageQuota = useStorageQuota({
    absentBlobs: { get current() { return absentBlobs.current; } }, setStorageSizeScanTick: (...a) => setStorageSizeScanTick(...a),
    unsyncedLocal, supabase, auth, quotaRef,
  });
  const { viewQuota, refreshStorage } = storageQuota;

  // Note lists and tabs (notesView/useNoteLists.ts)
  const noteLists = useNoteLists({
    settingsBag, spacesBag, storageQuota, allNotes, mutateSettings, trashPurgeReady, isNoteLocked, gatedIdsKey, imageStoreRef,
    attachmentStoreRef, refresh, runSync,
  });
  const {
    templateNotes, liveNotes, taskOwners, tagScope, spaceScope, activeNotes, switcherNotes, otherSpaceNotes, openTabs, spaceTabs, listedNotes, datedLists,
    archivedNotes, allViewNotes, trashedNotes, bookmarkKeys, spaceBookmarkKeys,
  } = noteLists;

  // Once per app open (notesView/useAppOpenChecks.ts)
  useAppOpenChecks({
    shell, settingsBag, patchLocal: (...a) => patchLocal(...a), scheduleSync: (...a) => scheduleSync(...a), auth,
    mutateSettings,
  });

  // List counts (notesView/useListCounts.ts)
  const {
    starredCount, plainNotesCount, allTasks, openTasks, openTaskCount, taskDraft, setTaskDraft, editorRevision, setEditorRevision,
    editorModeOverrides, setEditorModeOverrides,
  } = useListCounts({ listedNotes, taskOwners, userSettings, isNoteLocked, gatedIdsKey });

  const {
    toggleFavoriteTag,
    openTagMenu,
    setOpenTagMenu,
    openTagActionMenu,
    renamingTag,
    setRenamingTag,
    renameBuffer,
    setRenameBuffer,
    commitRenameTag,
    handleDeleteTag,
    handleDeleteTagAndNotes,
    handleCreateTag,
    tagConfirm,
    setTagConfirm,
  } = useTagActions({ changeSelection: (...a) => taskPort.selection(...a),
    activeNotes,
    onAmbiguousRename: () => flashToast(t('tagConfirm.exactSpelling')),
    inScope: tagScope,
    isNoteLocked: graphIsNoteLocked,
    onBodyBulkChange: () => setEditorRevision((r) => r + 1),
    folderForNewItem: () => inheritedFolderId(),
    selectedId,
    setSelectedId,
    selectedTag,
    setSelectedTag,
    setSelectedFolder,
    setView,
    setDrawerOpen,
    setCreatingTag,
    setNewTagDraft,
    pendingFocus,
    discardIfEmpty: (...a) => discardIfEmpty(...a),
    mutateSettings,
    refresh,
    runSync,
  });

  // Type counts and settings mirrors (notesView/useListCounts.ts)
  const { showTextless, journalCount, vaultCount, bookmarksCount, contactsCount, drawingsCount } = useTypeCounts({
    noteLists, userSettings, isNoteLocked, gatedIdsKey, trackersVisible,
  });

  /** Notes the PIN guards right now. Only protected notes are read, so this
   *  stays cheap however large the vault is. */
  const gatedNoteIds = () => new Set(
    notes.filter((n) => n.pinProtected === 1 && isNoteLocked(n)).map((n) => n.id),
  );

  /**
   * What the Files picture picker offers (issue #330): every picture in
   * Files, one entry per stored file, newest note first, and none from a note
   * the PIN still guards - placing one elsewhere would show it past the gate.
   */
  const picturesInFiles = (): MediaRef[] => {
    const gated = gatedNoteIds();
    const seen = new Set<string>();
    const refs: MediaRef[] = [];
    for (const item of fileItems) {
      if (!isPictureFileItem(item) || gated.has(item.noteId)) continue;
      const ref = fileItemMediaRef(item);
      if (seen.has(ref.src)) continue;
      seen.add(ref.src);
      refs.push(ref);
    }
    return refs;
  };

  // Storage sizes (notesView/useStorageUsage.ts)
  const listPrefsStore = userSettings.listPrefs;
  const storageSizes = useStorageSizes({ shell, spacesBag, listedNotes, listPrefsStore, ownFilesHere, isNoteLocked, shutViews, viewQuota, ownSeen });
  const { rawFileItems, setStorageSizeScanTick, fileItems, fileCount, displayStorageUsedBytes, footerStorage, absentBlobs } = storageSizes;
  /**
   * One count per pillar row, for the two surfaces that draw those rows.
   * Markdown is deliberately absent when no folder is open: the row then shows
   * no count at all, where a 0 would read as an empty folder.
   */
  const viewCounts = useMemo<Partial<Record<View, number>>>(() => ({
    starred: starredCount,
    archive: archivedNotes.length,
    all: plainNotesCount,
    tasks: openTaskCount,
    vault: vaultCount,
    files: fileCount,
    journal: journalCount,
    contacts: contactsCount,
    drawings: drawingsCount,
    bookmarks: bookmarksCount,
    markdown: markdownDir?.entries.length,
  }), [starredCount, archivedNotes.length, plainNotesCount, openTaskCount, vaultCount, fileCount,
       journalCount, contactsCount, drawingsCount, bookmarksCount, markdownDir]);

  // Storage reads (notesView/useStorageUsage.ts)
  useStorageReads({
    shell, storageQuota, storageSizes, ownSeen, auth, supabase, quotaRef,
    viewQuotaRef: { get current() { return viewQuotaRef.current; } },
  });

  // Tag rail (notesView/useTagRail.ts)
  const notesReady = localReadDone && !loadError;
  const tagRail = useTagRail({ shell, settingsBag, spacesBag, noteLists, graphIsNoteLocked, gatedIdsKey, allTasks, rawFileItems, notesReady });
  const { tagCounts, railNotes, railTagSet } = tagRail;

  // List scope (notesView/useListScope.ts)
  const scopeBag = useListScope({ shell, userSettings, graphIsNoteLocked, gatedIdsKey, listedNotes, showTextless, isNoteLocked, railTagSet, trackersVisible });
  const { hiddenTypesInAll, inScope } = scopeBag;
  // Tracker focus (notesView/useTrackerFocusList.tsx)
  const focusList = useTrackerFocusList({
    shell, settingsBag, scopeBag, isNoteLocked, t, gatedIdsKey, listedNotes,
    handleSelectView: (...a) => handleSelectView(...a), trackersVisible,
  });
  const { listFocus } = focusList;
  // List layout (notesView/useListLayout.ts)
  const { viewMode, setViewMode, viewModeCtx, effectiveViewMode, gridMode, wideScreen } = useListLayout({
    settingsBag, mutateSettings, view,
  });

  // Display notes and scoped pillar feeds (notesView/useDisplayNotes.ts)
  const signInProviders = useMemo(() => rankVaultSignIns(listedNotes, gatedIdsKey), [listedNotes, gatedIdsKey]);
  const displayState = useDisplayNotes({
    gridMode, shell, settingsBag, spacesBag, noteLists, scopeBag, focusList, gatedIdsKey, searchIndexVersion, t, allTasks, markdownDir,
    setMarkdownFilterSeed, setMarkdownDirFilter, setMarkdownTagFilter,
    handleSelectView: (...a) => handleSelectView(...a), fileItems, isNoteLocked,
  });
  const { reusedLogins, folderNames, displayNotes, scopedFileItems, taskContainingNotes } = displayState;

  // Multi-select must see only documents the current list actually draws.
  useEffect(() => {
    displayNotesRef.current =
      view === 'tasks' ? taskContainingNotes : displayNotes;
  }, [displayNotes, view, taskContainingNotes]);

  // Own storage size for the Files view (notesView/useOwnStorage.ts)
  useOwnStorageSize({ ownFilesHere, view, setOwnFilesBytes, auth, ownSeen, scopedFileItems });

  const [activeViewTab, setActiveViewTab] = useState<ViewTabId | null>(null);
  const activeListViewTab = activeViewTab && spaceTabs.tabIds.has(activeViewTab) && parseViewTab(activeViewTab)?.view === view
    ? activeViewTab : null;

  // List scope, auto-select, keep-my-place, and browser-style tab follow (notesView/useSelection.ts)
  const { listScope, closedScopeRef, placeScope, lastOpenRef, tabFollowRef, rememberClosedPane } = useSelectionEffects({
    shell, noteLists, scopeBag, displayState, filterSpace, spaceOfFolder, notes, listFocus, gridMode, activeListViewTab, refresh, runSync,
    discardIfEmpty: (...a) => discardIfEmpty(...a),
  });
  // Draft discard, editor close, new-item inheritance, and selection handlers (notesView/useSelection.ts)
  const {
    discardIfEmpty, discardLeftDraft, handleCloseEditor, inheritedFolderId, spaceFolderForNew, inheritedTags,
    handleSelectNote, handleSelectTag, handleSelectView, selectBookmarkForEdit, selectBookmarkForEditNow,
  } = useSelectionActions({
    otherPane: () => sideNoteId,
    shell, settingsBag, spacesBag, openTabs, editorRef, tabsShown, tabFollowRef, rememberClosedPane, refresh, runSync, setPendingFileScroll,
    setSearchJumpNudge, flushEditingBodyRef, setZenMode, setNotesListCollapsed, setActiveViewTab, handleCreateFolder: (...a) => handleCreateFolder(...a),
  });
  // Saved searches for the sidebar, the search strip, Home and their editor (notesView/useSmartViewsState.tsx).
  const { smartViewsApi, smartViewEditor } = useSmartViewsState({
    shell, settingsBag, noteLists, scopeBag, gatedIdsKey, searchIndexVersion, indexedNotes, indexedGatedIdsKey, mutateSettings, handleSelectView, spaceFolderList, foldersUnlocked,
  });
  // The task actions also serve the phone share inbox and Ninja.
  const openHistory = (n: LocalNote) => void behindGate(n, () => setHistoryForNoteId(n.id));
  const { taskPort } = useStandalone({
    shell, settingsBag, spacesBag, viewQuota, auth, isNoteLocked, inheritedTags, refresh, revealNote: (...a) => revealNote(...a),
    gatedIdsKey, isItemProtected, attachmentStoreRef, openHistory, requestPinGate: (...a) => requestPinGate(...a),
    scheduleSync: (...a) => scheduleSync(...a), recordEdit: (...a) => recordEdit(...a),
  });

  const currentViewTabId = activeListViewTab ?? (tabsShown && !shutViews.has(view) && (view === 'home' || !effectiveHiddenViews.includes(view)) &&
    (!selectedId || (view === 'tasks' && spaceTabs.taskGroupsById.has(selectedId)))
    ? viewTabIdFor(view, taskPort.activeView) : null);
  const currentTabId = currentViewTabId ?? selectedId;
  const orderedIds = tabsShown ? spaceTabs.orderedIds : undefined;
  const onActivateItemTab = () => setActiveViewTab(null);
  function onActivateViewTab(id: ViewTabId) {
    const target = parseViewTab(id);
    if (!target || shutViews.has(target.view) || (target.view !== 'home' && effectiveHiddenViews.includes(target.view))) return;
    const group = target.view === 'tasks' && target.groupId ? spaceTabs.taskGroupsById.get(target.groupId) : undefined;
    const activate = () => {
      tabFollowRef.current = null;
      closedScopeRef.current = null;
      const isListTab = isListViewTab(id);
      const leavingOther = target.view !== view || !activeListViewTab;
      void handleSelectView(target.view, () => {
        setActiveViewTab(isListTab ? id : null);
        if (target.view === 'tasks') taskPort.openView(target.taskView);
        else if (isListTab && leavingOther) setSelectedId(null);
      });
    };
    if (group && isNoteLocked(group)) taskPort.unlock(group, async () => activate());
    else activate();
  }
  // Showing, stepping and closing tabs (notesView/useTabActions.ts).
  const { showTab, openInTab, stepTab, closeTab, closeAllTabs, closeTabs, closeOtherTabs } = useTabActions({
    otherPane: () => sideNoteId,
    view, fromTasks: view === 'tasks' ? notes : undefined,
    setView,
    selectedId,
    currentTabId, orderedIds, onActivateViewTab, onActivateItemTab,
    openTabs: spaceTabs,
    selectBookmarkForEdit: selectBookmarkForEditNow,
    discardIfEmpty,
    refresh,
    runSync,
    onCloseLast: () => {
      setActiveViewTab(null);
      tabFollowRef.current = null;
      rememberClosedPane();
      clearLastOpen();
      setSelectedId(null);
    },
    onClosedTabs: (closedIds) => {
      if (tabFollowRef.current && closedIds.includes(tabFollowRef.current)) {
        tabFollowRef.current = null;
      }
      if (openTabs.pair) {
        const focusedSide = lastFocusRef.current;
        const other = otherSide(focusedSide);
        if (closedIds.includes(openTabs.pair[focusedSide]) && !closedIds.includes(openTabs.pair[other])) {
          lastFocusRef.current = other;
        }
      }
    },
  });

  const onOpenViewTab = tabsShown ? (next: View) => {
    const id = viewTabIdFor(next, taskPort.activeView);
    if (id) openInTab([id]);
    else if (next === 'tasks' && taskPort.activeView.startsWith('document/')) openInTab([taskPort.activeView.slice(9)]);
  } : undefined;

  useTabPreferences({ shell, tabsShown, openTabs, closeTabs, notes, tabFollowRef });

  useEffect(() => {
    const owner = trustAwareStorage.getItem(SHOW_PHRASE_ONCE_KEY);
    if (!owner || (owner !== '1' && owner !== auth.pubkey)) return;
    trustAwareStorage.removeItem(SHOW_PHRASE_ONCE_KEY);
    setShowSecurity({ tab: 'phrase' });
  }, [auth, setShowSecurity]);

  // The open item (notesView/useOpenItem.ts)
  const {
    selected, navigateList, bookmarkFocusSignal, setBookmarkFocusSignal, paneOccupied, tabStripShown, tabsPane,
  } = useOpenItem({ shell, settingsBag, noteLists, displayState, handleSelectNote, markdownFile, tabsShown, gridMode });

  // Side by side (notesView/useSideBySide.ts)
  const sidePane = useSideBySide({
    shell, noteLists, taskPort, tabsShown, activeListViewTab, selected, notes, editorRevision,
    editingBodyRef: { get current() { return editingBodyRef.current; } }, sideEditorRef, sideDrawingFlushRef,
    selectBookmarkForEditNow,
  });
  const {
    setEditorAreaEl, lastFocusRef, sideRoom, sideNote, sideNoteId, paired, stacked, paneLayout, focusAt, leftRevision, rightRevision,
    idlePaneRefs, taskSplit, openTaskSplit, offersSideBySide, openSideBySide, focusSide, closeSide, bumpLeft, bumpRight,
  } = sidePane;
  const fullWidth = useNoteFullWidth(selected?.id);
  const sideFullWidth = useNoteFullWidth(sideNote?.id);

  /**
   * The Markdown pillar before anything is open: no folder, no single file.
   *
   * There is no list in that state, only the entry card, and the 320px list
   * column is the wrong place for it - the pitch, its four chips and the two
   * pickers each wrapped onto three lines while the whole wide pane sat empty
   * next to it saying "Open a Markdown file to read it here". So the list
   * column and its resize strips are not rendered at all here and
   * `markdownPane` moves into the wide pane, keeping its own h-14 title row,
   * which is what carries the pillar switcher and the mobile drawer button.
   * The moment a folder or a file opens this goes false and the column snaps
   * back into place.
   */
  const markdownEntry = view === 'markdown' && markdownDir == null && markdownFile == null;


  // Editor chrome (notesView/useEditorChrome.ts)
  const editorChrome = useEditorChrome({
    shell, paneState, zenMode, fullScreenMode, selected, isNoteLocked, setFullScreenMode, editorRef, editorModeOverrides,
    userSettings, editorRevision,
  });
  const {
    chromeHidden, footerVisible, canFullScreen, flushBeforeFullScreenRef, exitFullScreen, toggleFullScreen,
    barOver, barAway, noteJump, setSideNewSlot, selectedEditorMode, setHeaderRow,
  } = editorChrome;

  // Calendar data (notesView/useCalendarData.ts)
  const {
    journalEntries, calendar, openOccurrence, calendarFeeds, feedsControl, calendarDays, todayCount, railCounts,
  } = useCalendarData({
    shell, settingsBag, spacesBag, isNoteLocked, gatedIdsKey, handleSelectView, selected, supabase, mutateSettings, t, auth,
    viewCounts,
  });

  const feedItems = calendarFeeds.items;
  const feedItem = useOpenFeedEvent(feedItems, feedEvent, setFeedEvent);
  const feedName = feedItem && calendarFeeds.feedOf(feedItem);

  // Footer stats (notesView/useFooterStats.ts)
  const { footerStats } = useFooterStats({
    displayState, view, markdownTags, markdownDir, t, gatedNoteIds, listPrefs, isNoteLocked, todayCount, listedNotes,
    gatedIdsKey, openTaskCount, visibleTasks,
  });

  // Note reveal and template opener (notesView/useNoteNavigation.ts)
  const { openTemplate, revealNote } = useNoteReveal({ shell, sideNoteId, spacesBag, openTabs, tabFollowRef, isNoteLocked, inScope, t });

  // ── Reusable templates: picker, banner, token engine, Pro cap (3 free) ──
  const templates = useTemplates({
    templateNotes,
    userSettings,
    mutateSettings,
    isPro: auth.isPro ?? false,
    onOpenUpgrade: (trigger) => setShowUpgrade({ trigger }),
    shutViews,
    onSelectView: handleSelectView,
    spaceOfFolder,
    filterSpace,
    inheritedFolderId,
    inheritedTags,
    selected: selected ?? undefined,
    selectedEditorMode,
    editorRef,
    onTitleChange: (id, title) => handleTitleChangeRef.current(id, title),
    withFreshestBody: (n) => withFreshestBody(n),
    journalDraft: (id) => editingBodyRef.current.get(id),
    isNoteLocked,
    flushEditingBody: () => flushEditingBodyRef.current(),
    refresh,
    scheduleSync: () => scheduleSync(),
    runSync,
    discardIfEmpty,
    openTemplate,
    revealNote,
    openInCalendar: (id) => calendar.openItem(id),
    setSelectedId,
    setDrawerOpen,
    pendingFocus,
    calendarNewDay: () => calendar.newDay(),
    calendarAlertDefaults: alertDefaults(userSettings),
    askForRemindersOnce,
    flashToast,
    t: (key) => i18n.t(key),
  });

  // ── Web clipper: Save as note on a bookmark, Clip page in the + menu ──
  const clipper = useClipper({
    imageStoreRef,
    pubkey: auth.pubkey,
    supabase,
    notes: liveNotes,
    refresh,
    runSync,
    folderForNew: spaceFolderForNew,
    flashToast,
    revealNote,
  });
  const bookmarkClip = (bookmark: LocalNote): BookmarkClip => ({
    note: clipper.clipNoteFor(bookmark),
    job: clipper.jobs[bookmark.id],
    notice: clipper.notices[bookmark.id],
    onSave: () => void clipper.saveBookmarkAsNote(bookmark),
    onOpenNote: () => {
      const note = clipper.clipNoteFor(bookmark);
      if (note) revealNote(note);
    },
  });

  // Note navigation (notesView/useNoteNavigation.ts)
  const { navigateToNoteByTitle, openNoteById } = useNoteNavigation({
    shell, noteLists, isNoteLocked, revealNote, setPendingHeading, shutViews, handleSelectView,
    setWikiLinkAmbiguous: (...a) => setWikiLinkAmbiguous(...a),
    setWikiLinkCreatePending: (...a) => setWikiLinkCreatePending(...a),
  });

  // Post-import result navigation for Proton Pass Custom items (single item or Custom category).
  const openImportResult = useCallback(
    (target: ImportResultTarget) => {
      void (async () => {
        setShowSettings(false);
        setImportExportModal({ open: false });
        if (target.kind === 'custom-category') {
          await handleSelectView('vault', () => {
            setSelectedTag(null);
            setSelectedFolder(null);
            setSearch('');
            setVaultFilter('custom');
          });
          return;
        }
        const match = allNotes.find((n) => n.id === target.id && n.deleted !== 1 && n.trashed !== 1)
          ?? await db.notes.get(target.id);
        if (!match || match.deleted === 1 || match.trashed === 1) return;
        if (shutViews.size && inSection(match, shutViews)) {
          const own = sectionOf(match);
          void handleSelectView(own && shutViews.has(own) ? own : 'vault');
          return;
        }
        revealNote(match);
      })();
    },
    [allNotes, shutViews, handleSelectView, revealNote, setShowSettings, setImportExportModal, setSelectedTag, setSelectedFolder, setSearch, setVaultFilter],
  );

  // Doors to Storage usage and Statistics (notesView/useSettingsDoors.ts)
  const { openStorageUsage, openStatistics, openStatsOverview, showTrackerEntries, showTrackerInCalendar, focusFromPanel } = useStatisticsDoors({
    shell, handleSelectView, trackersVisible,
  });

  // Note links and shortcuts (notesView/useNoteShortcuts.ts)
  const { copyNoteLink, copyShortcut, desktopOffer, setDesktopOffer } = useNoteShortcuts({
    shell, isNoteLocked, t, localReadDone, notes, firstSyncDone, revealNote, setPendingHeading,
  });

  // Inbound `otpauth://` QR handoff from the OS camera / another app.
  // Respects Section Lock: if Vault is currently shut, prompt to open Vault
  // first and reveal TotpAttachModal only once Vault is unlocked.
  const { clearPendingTimer: clearTotpLinkTimer } = useTotpDeepLinks(
    (ev) => {
      if (ev.kind === 'parsed') {
        setScanningTotp(false);
        setPendingTotpAttach(ev.parsed);
        if (shutViews.has('vault')) void handleSelectView('vault');
      } else if (ev.reason === 'hotp_unsupported') {
        flashToast(t('auth:qrScanner.hotpUnsupported'));
      } else if (ev.reason === 'migration_unsupported') {
        flashToast(t('auth:qrScanner.migrationUnsupported'));
      } else {
        flashToast(t('auth:qrScanner.notTotpCode'));
      }
    },
    () => setPendingTotpAttach(null),
  );

  // Note-links in the editor (notesView/useNoteLinks.ts)
  const { createNoteFromWikiLink } = useNoteLinks({
    shell, settingsBag, spacesBag, noteLists, spaceFolderForNew, refresh, inScope, isNoteLocked, gatedIdsKey,
    navigateToNoteByTitle, editorRef, selected, sideEditorRef, sideNote,
  });

  function beginTask() { taskPort.begin('inbox'); }
  const { handleNew, openCreatedTab, newTaskDocument } = useHandleNew({
    currentViewTabId, activeListViewTab, setActiveViewTab, beginTask,
    shell, settingsBag, spacesBag, paneState, auth, t, isNoteLocked, openTabs, tabFollowRef, discardIfEmpty, inheritedFolderId,
    inheritedTags, handleSelectView, calendar, templates, refresh,
    checkInNotesRef: { get current() { return checkInNotesRef.current; } },
    getCalendarDefaults: () => calendarDefaults,
  });

  /**
   * Imported or restored blobs sit in the local cache with pendingUpload=1
   * until a pass picks them up. Shared by the import modal and the Files
   * pillar's drag-and-drop, which both land blobs the same way. A function
   * DECLARATION on purpose: it is hoisted, so the useFilesUpload call below
   * can pass it before this line is reached.
   */
  function handleBlobsRestored() {
    imageStoreRef.current?.processPendingUploads().catch((err) =>
      console.warn('[imageStore] post-restore processPendingUploads failed:', err),
    );
    attachmentStoreRef.current?.processPendingUploads().catch((err) =>
      console.warn('[attachmentStore] post-restore processPendingUploads failed:', err),
    );
  }

  const {
    uploadEntries,
    uploadMinimized,
    setUploadMinimized,
    closeUploadWindow,
    pauseUpload,
    resumeUpload,
    cancelUpload,
    pauseAllUploads,
    resumeAllUploads,
    pendingImportableFiles,
    setPendingImportableFiles,
    filesUploadRef,
    handleFilesUpload,
    handleFilesSelected,
    handleImportFromFiles,
    handleAttachFromFiles,
    handleFilesDropped,
  } = useFilesUpload({
    auth,
    supabase,
    attachmentStoreRef,
    quotaRef,
    refresh,
    runSync,
    refreshStorage,
    setSelectedId,
    setView,
    view,
    viewSpace,
    sharedSpaceId: sharedSpaces.activeSpaceId,
    setImportToast,
    // `mergeImportedFolders` and `createImportFolder` are declared below
    // (useFolderActions). The arrows only RUN on a drop, long after this
    // render assigns them.
    onImportFolders: (folders, rootParent, space) => mergeImportedFolders(folders, undefined, rootParent, space),
    onUndoImportFolders: (ids) => undoImportedFolders(ids),
    importDestination: (name, space) => createImportFolder(name, space),
    onBlobsRestored: handleBlobsRestored,
    inheritFilters: () => ({ tags: inheritedTags(), folderId: inheritedFolderId() }),
    isNoteProtected: (noteId) => {
      const note = allNotes.find((n) => n.id === noteId);
      return note ? isItemProtected(note) : false;
    },
    flushEditingBody: (noteId) => {
      if (latestSelectedIdRef.current === noteId || sideNoteId === noteId) flushEditingBodyRef.current();
    },
    onNoteBodyUpdated: (noteId) => {
      if (latestSelectedIdRef.current === noteId || sideNoteId === noteId) setEditorRevision((r) => r + 1);
    },
  });

  // Phone autofill (notesView/usePhoneAutofill.ts)
  const sharedSpaceList = sharedSpaces.spaces;
  const onNewRoot = () => {
    settingsGenRef.current += 1;
    setUserSettings(loadLocalSettings());
  };
  usePhoneAutofill({ allNotes, auth, refresh, runSync, firstSyncDone, userSettings, sharedSpaceList, onNewRoot });

  // Check-in (notesView/useCheckIn.ts)
  const checkInBag = useCheckIn({
    shell, settingsBag, noteLists, handleTrackersChange: (...a) => handleTrackersChange(...a), spaceFolderForNew, refresh,
    isNoteLocked, activeSpace, scheduleSync: (...a) => scheduleSync(...a), handleTrackersPatch: (...a) => handleTrackersPatch(...a),
    openJournalEntry: (...a) => openJournalEntry(...a), createJournalEntryFor: (...a) => createJournalEntryFor(...a),
    clearSelection: (...a) => clearSelection(...a), handleSelectView,
  });
  const { saveWeekReflection, checkInNotesRef, openTrackerSettings } = checkInBag;

  // Calendar items (notesView/useCalendarItems.ts)
  const calendarItems = useCalendarItems({
    shell, spacesBag, spaceFolderForNew, checkInNotesRef, isNoteLocked, templates, pendingFocus, userSettings, refresh,
    liveNotes, feedItems, revealNote, handleSelectNote, patchLocal: (...a) => patchLocal(...a), scheduleSync: (...a) => scheduleSync(...a),
    inheritedFolderId, inheritedTags, setNoteColor: (...a) => setNoteColor(...a), calendar,
  });
  const {
    openJournalEntry, createJournalEntryFor, setJournalDate, setNoteDate, setNotePriority, setCreatedAt, inspectCalendarItem,
    openCalendarCreate, openCalendarItem,
  } = calendarItems;

  const quickAddBag = useQuickAdd({ taskPort,
    shell, spacesBag, userSettings, handleCreateFolder: (...a) => handleCreateFolder(...a), inheritedFolderId, inheritedTags,
    auth, getCalendarDefaults: () => calendarDefaults, templates, refresh, pendingFocus, calendar, revealNote,
    setQuickAddAt: (...a) => setQuickAddAt(...a), setQuickSwitcherQuery: (...a) => setQuickSwitcherQuery(...a),
    setQuickSwitcherMount: (...a) => setQuickSwitcherMount(...a), editorRef, isNoteLocked,
    applyTaskRewrite: (...a) => applyTaskRewrite(...a), t, scheduleSync: (...a) => scheduleSync(...a),
  });
  const { openQuickAdd } = quickAddBag;


  // The open view stays visible even when hidden so app-driven navigation works.
  // Leave it only when the user explicitly hides it.
  // Hiding the open view bounces to home, an app-opened view stays put.
  function handleToggleHiddenView(field: 'hiddenViews' | 'hiddenInAll', key: View, explain?: (message: string) => void) {
    if (field === 'hiddenViews' && spacesOn && isSpaceSection(key)) {
      spacesContextValue.setSpaceSection(viewSpace, key, effectiveHiddenViews.includes(key), explain);
      return;
    }
    const hiding = field === 'hiddenViews' && !userSettings.hiddenViews.includes(key);
    mutateSettings((prev) => toggleHiddenView(prev, field, key));
    if (hiding && key === view) void handleSelectView('home');
  }

  // PIN gate state (notesView/useLockGate.ts)
  const { pendingProtectedAction, setPendingProtectedAction, requestPinGate } = usePinGateState({ markUnlocked });

  // A persona that logins use always asks before it goes to the trash, so the question can say what happens to
  // them.
  const askFirst = (id: string) => personasInUse([id], personaIndexRef.current).length > 0;
  // Trash actions (notesView/useTrashActions.ts)
  const { handleTrash, handleRestore, handlePermanentlyDelete } = useTrashActions({ taskPort,
    notes, isNoteLocked, requestTrash: (...a) => requestTrash(...a), requestPinGate, refresh, runSync, allNotes, templates,
    imageStoreRef, attachmentStoreRef, refreshStorage,
    askFirst,
  });

  // ── Multi-select ─────────────────────────────────────────────────
  const {
    selectionMode,
    selectedIds,
    selectionAllStarred,
    selectionAllArchived,
    selectionAllLocked,
    selectionAllProtected,
    displayNotesRef,
    clearSelection,
    deselectAll,
    toggleSelected,
    rangeSelect,
    selectAllVisible, setTaskOrder, fileSelectionRef,
    handleRowClick,
    beginLongPress,
    cancelLongPress,
    bulkTrashPending,
    requestBulkTrash,
    requestTrash,
    executeBulkTrash,
    executeBulkDeleteForever,
    dismissBulkTrash,
    handleBulkRestore,
    bulkDeletePending,
    requestBulkDelete,
    executeBulkDelete,
    dismissBulkDelete,
    handleBulkFavorite,
    handleBulkArchive,
    handleBulkExport,
    handleAddTagTo,
    handleRemoveTagFrom,
    handleBulkSetLocked,
    handleBulkSetPinProtected,
    requestBulkUnprotect,
    handleBulkDuplicate,
    handleBulkExportHtml,
    handleBulkExportDocx,
  } = useMultiSelect({ taskPort,
    flushBeforeLock: (...a) => flushBeforeLock(...a),
    notes,
    selectedId,
    setSelectedId,
    view,
    selectedTag,
    activeSpace: viewSpace,
    imageStoreRef,
    attachmentStoreRef,
    refresh,
    runSync,
    refreshStorage,
    handleSelectNote,
    exportAllMarkdownZip,
    exportAllHtmlZip,
    exportAllDocxZip,
    isNoteLocked,
    isItemProtected,
    requestPinGate,
    gateCopy,
    confirmTrash: userSettings.confirmTrash,
    mustAskTrash: (ids) => personasInUse(ids, personaIndexRef.current).length > 0,
    canAddTemplates: templates.canAddTemplates,
    onBodyBulkChange: () => setEditorRevision((r) => r + 1),
  });
  // The trash confirm's "Don't ask again" box, unticked each time it opens.
  const [skipTrashConfirm, setSkipTrashConfirm] = useState(false);
  // The archive confirm (#713): how many items it archives, the archive to
  // run on yes, and its own "Don't ask again" box.
  const [archivePending, setArchivePending] = useState<{ count: number; run: () => Promise<void> } | null>(null);
  const [skipArchiveConfirm, setSkipArchiveConfirm] = useState(false);

  /** Ask first, or archive at once when the person turned the question off.
   *  Only archiving asks: Unarchive puts an item back where it was. */
  function askOrArchive(count: number, run: () => Promise<void>) {
    if (userSettings.confirmArchive) setArchivePending({ count, run });
    else void run();
  }

  const {
    mutateFolders,
    mergeImportedFolders,
    createImportFolder,
    undoImportedFolders,
    folderPicker,
    setFolderPicker,
    folderDeleteConfirm, filingConfirm,
    setFolderDeleteConfirm,
    handleSelectFolder,
    effectiveBrowseMode,
    handleBrowseChange,
    openFoldersUpsell,
    handleCreateFolder,
    handleRenameFolder,
    handleMoveFolder,
    handleMoveFolderToSpace,
    handleReorderFolders,
    handleDeleteFolder,
    handleMoveNotesToFolder,
    handleDropOnFolder,
    folderCounts,
    folderChipFor,
    handleBulkMoveToFolder,
  } = useFolderActions({ taskPort,
    userSettings,
    mutateSettings,
    notes: allNotes,
    activeNotes,
    listedNotes: allViewNotes,
    selectedIds,
    refresh,
    runSync,
    foldersUnlocked,
    isPro: auth.isPro,
    setShowUpgrade,
    discardIfEmpty: discardLeftDraft,
    selectedId,
    setSelectedId,
    setDrawerOpen,
    setNotesListCollapsed,
    selectedFolder,
    setSelectedFolder,
    view,
    setView,
    activeSpace,
    liveIds,
  });
  const {
    spaceToast,
    setSpaceToast,
    spaceToastTimer,
    spacePicker,
    setSpacePicker,
    spaceMoveLabel,
    spaceMove,
    spacesRail,
  } = useSpaceMoves({
    t,
    notes: allNotes,
    folders: userSettings.folders,
    itemStyles: userSettings.itemStyles,
    spacesOn,
    foldersUnlocked,
    proMark: !auth.isPro,
    view: viewSpace,
    filterSpace,
    liveSpaces,
    spaceName,
    setActiveSpace,
    spaceOfFolder,
    handleMoveFolderToSpace,
    handleCreateFolder,
    handleMoveNotesToFolder,
    setFolderPicker,
    flashToast,
    setDrawerOpen,
    setShowUpgrade,
  });
  // The picker draws both spaces, so its counts cannot come from one.
  const allSpacesFolderCounts = useMemo(
    () => computeFolderCounts(userSettings.archivedInAll ? liveNotes : liveNotes.filter((n) => n.archived !== 1)),
    [liveNotes, userSettings.archivedInAll],
  );
  // The folder tree stays whole; its counts follow the open section. The
  // folder picker keeps the global folderCounts.
  const railFolderCounts = useMemo(
    () => (railNotes ? computeFolderCounts(railNotes) : folderCounts),
    [railNotes, folderCounts],
  );

  // Back gestures (notesView/useBackGestures.ts)
  const exitSharedSpace = inSharedSpace ? sharedSpaces.closeSharedSpace : null;
  const { paneBack } = useBackGestures({
    paneOccupied, isPhoneLayout, exitSharedSpace,
    shell, ctxMenu, selectionMode, clearSelection, fullScreenMode, setFullScreenMode, zenMode, setZenMode,
    userSettings, handleSelectView,
    requestAnimatedClose: (...a) => requestAnimatedClose(...a),
  });

  // Ref on the sidebar search input so the ⌘K / ⌘F shortcut can focus it
  // regardless of where focus currently lives.
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  /** Single-note permanent delete confirmation. */
  const [deleteConfirm, setDeleteConfirm] = useState<{ id: string; title: string } | null>(null);

  // Holds the target title of a clicked [[wiki-link]] that matched no
  // existing note. Set instead of silently creating, so a stale link
  // (e.g. left dangling after its target was renamed) prompts before
  // spawning a phantom note. null = no prompt open.
  const [wikiLinkCreatePending, setWikiLinkCreatePending] = useState<string | null>(null);
  // A clicked note-link whose title more than one live item carries; opens a
  // picker so the reader chooses which one to open (and keeps any `#heading`).
  const [wikiLinkAmbiguous, setWikiLinkAmbiguous] = useState<{ title: string; heading: string | null } | null>(null);

  // Empty Trash (notesView/useTrashActions.ts)
  const { handleEmptyTrash, confirmEmptyTrash, emptyTrashIds, closeEmptyTrash } = useEmptyTrash({
    shell, trashedNotes, shutViews, requestPinGate, refresh, imageStoreRef, attachmentStoreRef, runSync,
    refreshStorage,
  });

  const taskActions = useTaskActions({ taskPort,
    shell, editorRef, isNoteLocked, userSettings, t, refresh, patchLocal: (...a) => patchLocal(...a),
    isEditorStale: (...a) => isEditorStale(...a), resetEditorBody: (...a) => resetEditorBody(...a),
    editingBodyRef: { get current() { return editingBodyRef.current; } }, setEditorRevision,
    scheduleSync: (...a) => scheduleSync(...a), withFreshestBody: (...a) => withFreshestBody(...a), setDeleteCheckedPending,
  });
  const { handleUncheckAllTasks, applyTaskRewrite, handleDeleteCheckedTasks, handleToggleTask, handleSetTaskPriority, handleSetTaskReminder } = taskActions;

  /** The Lock app button: lock at once when the device has a PIN, a passcode
      or biometric unlock, with or without "Lock app on open"; else open
      Settings on the PIN tab of Security, at Set a PIN (GitHub #594). */
  const lockReady = canLockNow();
  function handleLockClick() {
    if (lockAppNow()) return;
    setSettingsCategory('security');
    setSettingsRow({ id: 'security.setPin', tab: 'pin' });
    setShowSettings(true);
  }

  // Sign-out actions (notesView/useSignOut.tsx)
  const { handleSignOutClick, confirmSignOut, cancelSignOutUpload } = useSignOutActions({
    auth, setUnsyncedCount, setUnsyncedFiles, setNeverBackedUpNotes, setSignOutDontRemind, setShowSignOutConfirm, signOutDontRemind,
    setSigningOut, signOut, sessionExpired, revalidationExpired, signOutUploadAbort, supabase, setSignOutUpload,
  });

  // Note actions (notesView/useNoteActions.ts)
  const {
    flushBeforeLock, handleSetLocked, handleSetPinProtected, handleDuplicate, openTranslate, handleSplitNote, undoSplit, handleToggleStar,
    handleToggleArchive, requestBulkArchive, duplicatePending, setDuplicatePending, requestBulkDuplicate, handleBurnShare,
  } = useNoteActions({ taskPort,
    sideNoteId, pendingBodySave: (...a) => pendingBodySave(...a),
    shell, settingsBag, refresh, scheduleSync: (...a) => scheduleSync(...a), isNoteLocked, editorRef,
    withFreshestBody: (...a) => withFreshestBody(...a), liveNotes, isEditorStale: (...a) => isEditorStale(...a), t,
    applyTaskRewrite, askOrArchive, displayNotes, closedScopeRef, listScope, selectedIds, selectionAllArchived,
    handleBulkArchive, handleBulkDuplicate,
  });

  const { leftHistory, rightHistory, historyStep, recentItems } = usePaneHistory({
    shell, spacesBag, sidePane, notes, openTabs, tabFollowRef, openTemplate, selectBookmarkForEditNow, t,
  });

  // Quick switcher state, Ninja host/help registration, and chunk prefetch (notesView/useQuickSwitcher.ts)
  const sharedNinja = { inSharedSpace, open: sharedSpaces.activeNav?.onOpenNinja ?? null, toggle: sharedSpaces.activeNav?.onToggleNinja ?? null, close: sharedSpaces.activeNav?.onCloseNinja ?? null };
  const quickSwitcherBag = useQuickSwitcher({ shell, refresh, t, sharedNinja });
  const { setQuickSwitcherQuery, setQuickAddAt, setQuickSwitcherMount } = quickSwitcherBag;

  // ── Keyboard shortcuts (extracted to useKeyboardShortcuts.ts) ──
  const palette = useKeyboardShortcuts({
    openQuickAdd: () => openQuickAdd(view === 'calendar' ? { defaultDay: calendar.focus } : {}),
    // The Calendar's keys act on its month while no item is open over it.
    calendarKey: (key) => {
      if (selectedId) return false;
      if (key === 'today') calendar.goToday();
      else if (key === 'new') openCalendarCreate(calendar.focus);
      else calendar.setMode(key);
      return true;
    },
    // An open switcher starts over in command mode, as the quick add's doors do.
    openCommands: () => { setQuickSwitcherInTab(false); setQuickSwitcherQuery(COMMAND_PREFIX); setQuickSwitcherMount((n) => n + 1); },
    openQuickSwitcher: () => { setQuickSwitcherInTab(false); setQuickSwitcherQuery(''); },
    tabCount: orderedIds?.length ?? spaceTabs.tabs.length,
    zenMode,
    setZenMode,
    zenUnlocked,
    fullScreenMode,
    canFullScreen,
    toggleFullScreen,
    exitFullScreen,
    openGraph: () => openGraphWorkspace({ lens: 'graph' }),
    onOpenUpgrade: (trigger: string) => setShowUpgrade({ trigger: trigger as UpgradeTrigger }),
    // In Bookmarks the new-item shortcut focuses the quick-add bar - a
    // background note from a pillar that cannot show it helps nobody.
    handleNew: () => {
      if (view === 'bookmarks') { handleNewBookmark(); return; }
      if (view === 'contacts') { handleNewContact(); return; }
      void handleNew();
    },
    // The New menu at the top of the list, where a letter picks the type
    // (GitHub #378). Every New entry as one list, each with its letter.
    openNewMenu: () => {
      const items = buildNewList().map((it, i) => {
        const pick = NEW_MENU_PICKS[i];
        return pick && !('type' in it && it.type !== 'item') ? { ...it, pick, shortcut: pick.toUpperCase() } : it;
      });
      const list = document.querySelector('[data-pane="list"]')?.getBoundingClientRect();
      const x = list && list.width > 0 ? list.left + 16 : window.innerWidth / 2 - 100;
      const y = list && list.width > 0 ? list.top + 56 : window.innerHeight / 3;
      ctxMenu.open({ clientX: x, clientY: y, preventDefault() {}, stopPropagation() {} }, items, true);
    },
    closeActiveTab: () => {
      if (!currentTabId || !spaceTabs.tabIds.has(currentTabId)) return false;
      closeTab(currentTabId);
      return true;
    },
    stepTab,
    searchInputRef,
    setSidebarCollapsed: chooseSidebarCollapsed,
    // The sections in the order the sidebar shows them.
    goToSection: (n) => {
      const rows = viewRows(t)
        .map((r) => r.key)
        .filter((v) => (v === 'home' || isViewShown(v, effectiveHiddenViews, view)) && !hiddenAtZero(v, railCounts[v], view));
      const target = rows[n - 1];
      if (target) void handleSelectView(target);
    },
    switchSpace: () => {
      if (!foldersUnlocked) return setShowUpgrade({ trigger: 'spaces' });
      if (!spacesOn) return;
      const next = nextSpaceView(viewSpace, liveSpaces.map((s) => s.id));
      setActiveSpace(next, () => flashToast(next === 'all'
        ? t('shell:spaces.allSpaces') : t('shell:spaces.switchedToSpace', { space: spaceName(next) })));
    },
    toggleTheme,
    toggleInvisibles: () => setInvisibles(!invisibles),
    setShowSettings,
    syncNow: () => {
      if (auth.status === 'authenticated' && !isDemoMode() && !auth.localOnly && !syncPaused) void runSync();
    },
    lockApp: handleLockClick,
    selectedId,
    view,
    handleTrash,
    askDelete: (id) => requestTrash([id], true),
    askSelectedDelete: () => requestBulkTrash(true),
    closeEditor: () => void handleCloseEditor(),
    goHome: () => {
      if (view === 'dashboard' || resolveStartView(userSettings.startView, userSettings.hiddenViews) !== 'dashboard') return false;
      void handleSelectView('dashboard');
      return true;
    },
    search,
    setSearch,
    hasFilters: selectedTag !== null || selectedFolder !== null,
    clearFilters: () => {
      setSelectedFolder(null);
      setSelectedTag(null);
    },
    openHotkeys,
    hotkeysOpen: showSettings && settingsSolo && settingsCategory === 'hotkeys',
    displayNotesRef,
    handleSelectNote,
    navigateList,
    historyStep,
    selectionMode,
    clearSelection,
    selectAllVisible,
    inSharedSpace,
    openSharedNinja: sharedSpaces.activeNav?.onOpenNinja,
    sharedCanCreate: sharedSpaces.activeNav?.canCreate,
  });

  // Close stale private overlays, pickers, and context menus whenever entering,
  // switching between, or exiting a Shared Space.
  const activeSharedId = activeSharedSpace?.spaceId ?? null;
  const prevSharedIdRef = useRef<string | null>(activeSharedId);
  const closeSharedTransitionOverlaysRef = useRef((_enteringShared: boolean) => {});
  closeSharedTransitionOverlaysRef.current = (enteringShared: boolean) => {
    ctxMenu.close();
    setNewMenuAt(null);
    setOpenTagMenu(null);
    if (!enteringShared) return;
    shell.setShowSettings(false);
    shell.setShowAppearance(false);
    shell.setShowStats(false);
    shell.setShowRewind(false);
    shell.setShowGraph(null);
    setQuickSwitcherQuery(null);
    setQuickAddAt(null);
    shell.setShowSecurity(null);
    shell.setShowSyncOptions(false);
    shell.setGeneratorMode(null);
    shell.setHistoryForNoteId(null);
    shell.setImportExportModal({ open: false });
    shell.setShowShareMenu(false);
    shell.setShowNoteOptions(false);
    shell.setFeedEvent(null);
    setTagPickerFor(null);
    setFolderPicker(null);
    setSpacePicker(null);
    setPendingProtectedAction(null);
    templates.setTemplatesModal(null);
  };
  useEffect(() => {
    if (prevSharedIdRef.current === activeSharedId) return;
    prevSharedIdRef.current = activeSharedId;
    closeSharedTransitionOverlaysRef.current(activeSharedId !== null);
  }, [activeSharedId]);

  // Command palette entries, Ninja doors, and palette context (notesView/usePaletteEntries.tsx)
  const { paletteEntriesRef, paletteContext } = usePaletteEntries({
    shell, noteLists, displayState, quickSwitcherBag, palette, t, tShell, railCounts, handleSelectView, auth,
    isNoteLocked, handleLockClick, selected, selectedEditorMode, runSync, handleEmptyTrash, selectionMode, handleSelectNote, templates,
    searchInputRef, userSettings, hiddenTypesInAll, openGraphWorkspace, openCalendarItem, openTrackerSettings,
    buildNewList: (...a) => buildNewList(...a), getHomePool: () => homePool, trackersVisible, effectiveHiddenViews, inSharedSpace,
  });

  const { applyTagTo, removeTagFrom, openBulkTagPicker, dropOnTag } = createTagPickerActions({
    handleAddTagTo, handleRemoveTagFrom, selectedIds, setImportToast, setTagPickerFor, activeNotes, t,
  });

  // PIN-gated export, share, conflict, and bookmark wrappers (notesView/useLockGate.ts)
  const {
    behindGate, latestNotesRef, withFreshestBody, gatedExports, gatedExportAll, gateTransferExport, freshEncryptedBackup,
    freshEncryptedFullBackup, conflictShownTo, openBookmark,
  } = useLockGateWrappers({
    isNoteLocked, requestPinGate, notes, selectedId, editorRef, drawingFlushRef, sideNoteId, sideEditorRef, sideDrawingFlushRef,
    editingBodyRef: { get current() { return editingBodyRef.current; } }, exportSingleMarkdown, exportSingleHtml,
    exportSingleImage, exportSingleDocx, exportSingleXlsx, exportSingleCsv, printNote, handleBurnShare, exportDrawing, exportCanvas, exportDoodle, exportAllMarkdownZip,
    isItemProtected, exportAllHtmlZip, exportAllDocxZip, exportAllJson, exportVault, exportVaultZip, exportVaultCxf, exportVaultCxp, exportBookmarks,
    exportContacts, exportCalendar, exportDrawings, exportNotesMarkdownZip, exportEncryptedBackup, exportEncryptedFullBackup,
  });
  // iOS 26 Credential Exchange import handed over by another app (notesView/useCredentialExchange.ts)
  useCredentialExchange({ firstSyncDone, setShowSettings, setImportExportModal, flashToast });

  const resetPaneWidths = () => {
    setSidebarWidth(SIDEBAR_WIDTH_DEFAULT);
    setNotesListWidth(LIST_WIDTH_DEFAULT);
    setEditorDockWidth(EDITOR_DOCK_DEFAULT);
  };

  // Bookmark and contact actions (notesView/useBookmarkContactActions.ts)
  const { handleNewBookmark, handleQuickBookmark, handleSaveIdentityAsContact, handleNewContact } = useBookmarkContactActions({
    shell, handleSelectView, setBookmarkFocusSignal, inheritedTags, inheritedFolderId, bookmarkKeys, t, refresh, pendingFocus,
    spaceBookmarkKeys, revealNote, selectBookmarkForEdit, selectBookmarkForEditNow, runSync, behindGate,
  });

  // Context-menu builders (Global / Text / per-Note) live in
  // ./notesView/contextMenus. Re-derive on every render so the closures
  // see fresh state - same behaviour as the inline versions they replaced.
  const { buildGlobalMenu, buildNewList, newForView, buildNoteMenu, buildSelectionMore } =
    createContextMenuBuilders({
      view,
      handleSelectView,
      onQuickAdd: () => openQuickAdd(view === 'calendar' ? { defaultDay: calendar.focus } : {}),
      // The row shows wherever the tab strip can (md and up), not only while
      // it is drawn: one open item draws no strip, and this row is a way to
      // make the second tab. Phones open tabs from their tab switcher (#1214).
      onOpenInTab: tabsShown ? openInTab : undefined,
      sideBySide: sideRoom ? { offers: (n) => offersSideBySide(n.id), open: (n) => openSideBySide(n.id) } : undefined,
      onHome: fromLockedRead(userSettings) ? undefined : {
        has: (id) => homeTargets('note').has(id),
        offers: (n) => MARKDOWN_NOTE_TYPES.includes(n.type) && n.trashed === 0 && n.archived !== 1,
        toggle: (n) => toggleOnHome('note', n.id),
      },
      isPro: auth.isPro ?? false,
      isNoteLocked,
      zenUnlocked,
      foldersUnlocked,
      onOpenUpgrade: (trigger: string) => setShowUpgrade({ trigger: trigger as UpgradeTrigger }),
      zenMode,
      setZenMode,
      sidebarCollapsed,
      setSidebarCollapsed: chooseSidebarCollapsed,
      notesListCollapsed,
      setNotesListCollapsed,
      onResetPaneWidths: resetPaneWidths,
      handleNew,
      onNewCanvas: (kind) => handleNewCanvas(kind),
      onNewFile: () => {
        void handleSelectView('files');
        filesUploadRef.current?.click();
      },
      onNewBookmark: handleNewBookmark,
      onNewContact: () => handleNewContact(),
      onNewFromTemplate: () => templates.setTemplatesModal({ mode: 'create' }),
      onOpenNewMenu: (beside) => {
        if (beside) { setNewMenuAt({ x: beside.right, y: beside.top, beside }); return; }
        const at = ctxMenuStateRef.current;
        setNewMenuAt(at ? { x: at.x, y: at.y } : { x: window.innerWidth / 2 - 180, y: window.innerHeight / 3 });
      },
      onCloseNewMenu: () => setNewMenuAt(null),
      onOpenGenerator: () => setGeneratorMode('default'),
      onUploadTotp: () => totpQrFileInputRef.current?.click(),
      onScanTotp: () => setScanningTotp(true),
      onOpenBookmark: openBookmark,
      onCopyBookmarkUrl: (n) => behindGate(n, () => {
        void navigator.clipboard.writeText(parseLinkBody(n.body).url).then(() => {
          flashToast(t('shell:bookmarks.copiedUrl'));
        }).catch(() => { /* denied write: no toast is the honest signal */ });
      }),
      onCopyShortcut: (n) => copyShortcut(n),
      onEditBookmark: (n) => {
        void handleSelectView('bookmarks').then(() => selectBookmarkForEdit(n.id));
      },
      onSaveBookmarkAsNote: (n) => behindGate(n, () => {
        const clipped = clipper.clipNoteFor(n);
        if (clipped) revealNote(clipped);
        else void clipper.saveBookmarkAsNote(n);
      }),
      clippedNoteFor: clipper.clipNoteFor,
      onSaveIdentityAsContact: handleSaveIdentityAsContact,
      setShowSettings,
      handleSignOutClick,
      selectedIds,
      onToggleSelected: toggleSelected,
      selectionAllStarred,
      selectionAllArchived,
      selectionAllLocked,
      selectionAllProtected,
      onClearSelection: clearSelection,
      onBulkFavorite: () => void handleBulkFavorite(),
      onBulkArchive: requestBulkArchive,
      onBulkMoveToFolder: handleBulkMoveToFolder,
      onBulkDuplicate: requestBulkDuplicate,
      onBulkExportMarkdown: () => void handleBulkExport(),
      onBulkExportHtml: () => void handleBulkExportHtml(),
      onBulkExportDocx: () => void handleBulkExportDocx(),
      onBulkSetLocked: (locked) => void handleBulkSetLocked(locked),
      onBulkSetPinProtected: (p) => void handleBulkSetPinProtected(p),
      onRequestBulkUnprotect: requestBulkUnprotect,
      onBulkRestore: () => void handleBulkRestore(),
      onBulkDelete: requestBulkDelete,
      onTagPicker: (ids) => setTagPickerFor(ids),
      handleRestore,
      handlePermanentlyDelete,
      requestDeleteConfirm: (id: string, title: string) => setDeleteConfirm({ id, title }),
      handleToggleStar,
      handleToggleArchive,
      handleSetLocked,
      handleSetPinProtected,
      requestRemoveProtection: (id: string) => void requestRemoveProtection(id),
      onSetPin: openSetPinForProtect,
      handleDuplicate,
      translateNote: pluginsShown() ? openTranslate : null,
      handleTrash,
      requestTrash,
      onMoveToFolder: (id: string) => {
        const n = notes.find((x) => x.id === id);
        setFolderPicker({ mode: 'note', noteIds: [id], currentFolderId: n?.folderId ?? null });
      },
      spaceMove,
      ...gatedExports,
      imageStoreRef,
    });

  // Section lock (notesView/useSectionLock.tsx)
  const { sectionLockControls, listHidden, sectionGatePane } = useSectionLock({
    shell, settingsBag, flushEditingBodyRef, openSetPinForProtect, mutateSettings, t, tShell, newForView, handleSelectView,
    handleToggleHiddenView, ctxMenu, markdownEntry, auth, tabsShown, onOpenViewTab,
  });

  const {
    shellPanesRef, listPaneRef, listScrimRef, setEditorMainRef, requestAnimatedClose, phoneCloseEditor,
  } = usePhonePanes({
    shell, setEditorAreaEl, isPhoneLayout, listHidden, paneOccupied, localReadDone, ctxMenuStateRef,
    selectionMode, fullScreenMode, zenMode, markdownFile, setMarkdownFile, handleCloseEditor,
  });


  // Title long-press and history (notesView/useEditorChrome.ts)
  const { titleLongPress, handleHistory } = useHeaderHistory({ editorRef });

  const {
    handleTitleChange,
    handleTitleFocus,
    handleTitleBlur,
    handleBodyChange,
    pendingBodySave,
    registerEditorBody,
    resetEditorBody,
    isEditorStale,
    handleTagsChange,
    handleTrackersChange,
    handleTrackersPatch,
    handleVaultSave,
    scheduleSync,
    recordEdit,
    patchLocal,
    contentHash,
    lastVersionHashRef,
    restartVersionSession,
    flushEditingBody,
    editingBodyRef,
  } = useNoteEditing({
    auth,
    supabase,
    notes: allNotes,
    setNotes,
    saveTimer,
    lastSyncAt,
    runSync,
    imageStoreRef,
    attachmentStoreRef, isNoteLocked, shutViews,
    onSnapshotForbidden: () => setSnapshotForbidden(true),
    onStaleEditorWrite: async (row, body) => {
      // The remount takes the focus away. Give it back where the caret was,
      // so the next keystrokes land in the note and are not lost. Armed before
      // the call, because the remount's effect reads it; disarmed when no
      // remount followed, so a later one cannot steal the focus.
      refocusAfterRemountRef.current = caretInOpenEditor(row.id);
      let result: Awaited<ReturnType<typeof keepStaleEditorText>> = { copy: null, remounted: false };
      try {
        result = await keepStaleEditorText(row, body);
      } finally {
        if (!result.remounted) refocusAfterRemountRef.current = null;
      }
      const { copy } = result;
      if (copy) flashToast(t('shell:staleEditor.copyToast', { title: copy.title }));
      return copy?.id ?? null;
    },
  });
  flushBeforeFullScreenRef.current = flushEditingBody;
  // List searches, including saved ones, need the last edit even when the note stays open.
  useEffect(() => {
    if (!search.trim()) return;
    editorRef.current?.flushPendingSave();
    sideEditorRef.current?.flushPendingSave();
    flushEditingBody();
  }, [search, editorRef, sideEditorRef, flushEditingBody]);

  // Closed sections are absent from the visible list, but their bodies can still be in Undo.
  const replaceGates = shutViews.size ? allNotes.filter(isNoteLocked).map((n) => n.id).join(' ') : gatedIdsKey;
  const upgradeReplace = useCallback(() => setShowUpgrade({ trigger: 'replace' }), [setShowUpgrade]);
  const vaultReplaceModal = useVaultReplace({
    activeNotes, isNoteLocked, gatedIdsKey: replaceGates, folders: userSettings.folders, editorRef, sideEditorRef, flushEditingBody, latestSelectedIdRef,
    sideNoteId, focusAt, bumpLeft, bumpRight, isEditorStale, resetEditorBody, editingBodyRef, setEditorRevision, refresh, scheduleSync,
  }, proUnlocked(auth.isPro), upgradeReplace);

  const handleUnlockTotpTarget = useCallback(
    (noteId: string) => {
      requestPinGate(async () => { unlockNote(noteId); }, 'unlock');
    },
    [requestPinGate, unlockNote],
  );

  const handleAttachTotpExisting = useCallback(
    async (noteId: string, scanned: ParsedTotpUri): Promise<boolean> => {
      const target = latestNotesRef.current.find((n) => n.id === noteId) ?? await getNote(noteId);
      if (!target) return false;
      // Never write over a gated login behind PIN unlock: unlock first so TotpAttachModal reveals title and replace warning.
      if (isNoteLocked(target)) {
        handleUnlockTotpTarget(noteId);
        return false;
      }
      const [{ parseLoginBody, serializeLoginBody }, { keepCurrentText }, fresh] = await Promise.all([
        import('./loginBody'),
        import('./replacedCopies'),
        getNote(noteId),
      ]);
      if (!fresh) return false;
      if (isNoteLocked(fresh)) {
        handleUnlockTotpTarget(noteId);
        return false;
      }
      const prevTotp = parseLoginBody(fresh.body).totp.trim();
      if (prevTotp && prevTotp !== scanned.uri) {
        await keepCurrentText(fresh, undefined, { by: 'totp' });
      }
      let nextBody = fresh.body;
      await updateNoteFrom(noteId, (cur) => {
        nextBody = serializeLoginBody({ ...parseLoginBody(cur.body), totp: scanned.uri }, cur.body);
        return { body: nextBody };
      });
      recordEdit(noteId, fresh, nextBody);
      const nextNotes = await refresh();
      scheduleSync();
      flashToast(t('totpAttach.savedToast'));
      const updated = nextNotes.find((n) => n.id === noteId);
      if (updated) revealNote(updated);
      else setSelectedId(noteId);
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [refresh, revealNote, scheduleSync, flashToast, t, recordEdit, handleUnlockTotpTarget],
  );

  const handleCreateTotpLogin = useCallback(
    async (scanned: ParsedTotpUri) => {
      const { serializeLoginBody } = await import('./loginBody');
      const title = scanned.issuer || scanned.account || t('totpAttach.defaultTitle');
      const body = serializeLoginBody({
        url: '',
        username: scanned.account,
        password: '',
        totp: scanned.uri,
        notes: '',
      });
      const folderId = spaceFolderForNew();
      if (folderId === false) return;
      const created = await createNote(title, body, [], false, 'login', folderId);
      const nextNotes = await refresh();
      scheduleSync();
      flashToast(t('totpAttach.savedToast'));
      const fresh = nextNotes.find((n) => n.id === created.id) ?? created;
      revealNote(fresh);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [refresh, revealNote, scheduleSync, flashToast, t],
  );

  // Phone Health Sync (Apple Health / Health Connect): shares `checkInQueue`
  // and `checkInCreated` so auto-sync never races with manual check-in taps.
  const healthMountedRef = useRef(true);
  useEffect(() => {
    healthMountedRef.current = true;
    return () => { healthMountedRef.current = false; };
  }, []);
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const userSettingsRef = useRef(userSettings);
  userSettingsRef.current = userSettings;
  const storedSpacesRef = useRef(storedSpaces);
  storedSpacesRef.current = storedSpaces;

  // Desktop bridge host (notesView/useBridgeHost.ts)
  const bridgeBag = useBridgeHost({ taskPort,
    shell, sideNoteId, auth, localReadDone, scheduleSync, recordEdit, mutateFolders, lastRefreshedNotesRef, refresh,
    editingBodyRef, flushEditingBodyRef, imageStoreRef, userSettings,
  });

  // Health sync (notesView/useHealthSync.ts)
  const { viewQuotaRef, healthSyncActions } = useHealthSync({
    checkInBag, viewQuota, refresh, patchLocal, scheduleSync, auth, healthMountedRef, userSettingsRef, selectedIdRef,
    storedSpacesRef, openStatistics, selectedId,
  });

  const { suggestChipsFor, graphNotes } = useGraphNotes({
    settingsBag, graphIsNoteLocked, gatedIdsKey, relatedIndexVersion, foldersUnlocked, handleTagsChange,
    handleMoveNotesToFolder, showGraph, editingBodyRef,
  });

  // "Automatically add my location" (autoLocation.ts) writes a new item's
  // place through the same merge as the chip, so the chip shows at once, and
  // never over a place set while the phone was still reading.
  const locationPatch = useRef(handleTrackersPatch);
  locationPatch.current = handleTrackersPatch;
  useLayoutEffect(() => {
    setAutoLocationWriter({
      appLockDue, reLockGeneration,
      write: (id, place, current) => locationPatch.current(
        id, { [LOCATION_KEY]: place } as JournalTrackerData,
        (row) => current() && !readLocation(row.trackers),
      ),
    });
    return () => setAutoLocationWriter(null);
  }, []);

  // Calendar menus and schedule writes (notesView/useCalendarMenus.tsx)
  const { taskSchedule, scheduleAsk, calendarItemMenu, calendarDayMenu, calendarActions, calendarMove, calendarResize } = useCalendarMenus({
    shell, settingsBag, sidePane, calendarItems, tShell, openInTab, tabsShown, liveNotes, ctxMenu, spacesOn, spaceMove, auth,
    handleDuplicate, selectedIds, toggleSelected, notesListCollapsed, toggleCalendarAgenda, requestTrash, openQuickAdd, calendar,
    isNoteLocked, patchLocal, scheduleSync, refresh, requestPinGate, taskActions, taskPort,
  });
  // Reminders (notesView/useReminderPlan.ts)
  const { calendarDefaults, checkInCardList, checkInEntryOn, openAutomaticBackups, reminders, calendarExtras } = useReminderPlan({
    shell, settingsBag, spacesBag, noteLists, checkInBag, isNoteLocked, gatedIdsKey, localReadDone, auth, lastOpenRef,
    handleSelectView, revealNote, setPendingTask, t, calendar, calendarActions, inSharedSpace,
  });
  flushEditingBodyRef.current = flushEditingBody;
  handleTitleChangeRef.current = handleTitleChange;

  /** Title field blur: commit the rename, and say how many note-links
   *  followed it. Silence when none did - a rename usually breaks nothing. */
  function handleTitleBlurCommit(id: string) {
    void handleTitleBlur(id).then((count) => {
      if (count > 0) flashToast(t('shell:noteLinks.retargetedToast', { count }));
    });
  }

  useSyncedDisplay({ userSettings });

  // Editor mode switch (notesView/useEditorMode.ts)
  const { handleEditorModeChange } = useEditorModeSwitch({
    editorRef, flushEditingBody, mutateSettings, selectedId, refocusAfterRemountRef, editorRevision, noteScrollerEl,
    selectedEditorMode,
  });

  // Sidebar panels (notesView/useSidebarPanels.tsx)
  const openContextMenu = ctxMenu.open;
  const { openUnseen } = reminders;
  const sidebarPanels = useSidebarPanels({
    shell, settingsBag, settingsDoors, noteLists, tagRail, openHotkeys, openSettingsDoor, mobileTabIndex, localReadDone,
    footerStorage, footerOwnStorage, lockReady, handleLockClick, homeTargets, toggleOnHome, spacesRail, handleSelectTag, auth,
    spaceFolderList, railFolderCounts, selected, handleSelectFolder, handleCreateFolder, handleRenameFolder,
    handleReorderFolders, foldersUnlocked, openFoldersUpsell, setFolderPicker, setFolderDeleteConfirm, handleDropOnFolder,
    dropOnTag, creatingTag, setCreatingTag, newTagDraft, setNewTagDraft, handleCreateTag, renamingTag, setRenamingTag,
    renameBuffer, setRenameBuffer, commitRenameTag, openTagMenu, setOpenTagMenu, openTagActionMenu, toggleFavoriteTag,
    handleDeleteTag, handleDeleteTagAndNotes, mutateSettings, runSync, setQuickSwitcherQuery, setSideNewSlot, markdownDir,
    markdownTags, markdownDirFilter, setMarkdownDirFilter, markdownTagFilter, setMarkdownTagFilter, setNotesListCollapsed, handleSelectView,
    viewsCollapsed, setViewsCollapsed, railCounts, effectiveBrowseMode, handleBrowseChange, handleToggleHiddenView,
    sectionLockControls, openContextMenu, openUnseen, onOpenViewTab,
  });
  const { helpMenuActions, sidebarFooterRow, tagsRail } = sidebarPanels;

  // Item looks (notesView/useItemLooks.tsx)
  const {
    chipFilter, checkInUnits, subfoldersSwitch, colorFilter, looks, applyImportedTagColors, noteLook, noteTint, noteColorInfo,
    setNoteColor, activeFolderName, listHeaderLabel, buildPillarTemplateOptions,
  } = useItemLooks({
    shell, handleSelectTag, handleSelectFolder, userSettings, mutateSettings, auth, selected, folderNames, t, templateNotes,
    calendar, templates,
  });

  // Tasks, Files and Markdown panes (notesView/useListPanes.tsx)
  function onOpenTaskTab(owner: LocalNote, task?: TaskItem) {
    if (task) {
      rememberNoteAnchor(owner.id, null);
      setPendingTask({ owner, task });
    }
    openInTab([owner.id]);
  }
  const taskFilePanes = useTaskFilePanes({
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
  });
  const { markdownPane } = taskFilePanes;

  /** The tint a side wears while two items are side by side, each its own. */
  function tintOf(n: LocalNote): string {
    const look = resolveNoteLook(n.id, n.tags, n.folderId, userSettings.itemStyles, userSettings.tintNotes, userSettings.noteColorStyle, colorFilter);
    return look?.style === 'background' ? `var(--pn-label-${look.color}-tint)` : 'transparent';
  }
  const ignoreFocus = () => {};


  // Contacts and Bookmarks panes (notesView/useListPanes.tsx)
  const contactBookmarkPanes = useContactBookmarkPanes({
    shell, settingsBag, displayState, buildSelectionMore, placeScope, isNoteLocked, handleSelectView, importOffer,
    searchInputRef, activeFolderName, mobileTabIndex, foldersUnlocked, effectiveViewMode, handleNewContact, selectionMode,
    selectedIds, selectionAllStarred, selectionAllArchived, handleRowClick, toggleSelected, rangeSelect, beginLongPress,
    cancelLongPress, clearSelection, deselectAll, selectAllVisible, handleBulkFavorite, requestBulkArchive, openBulkTagPicker,
    handleBulkMoveToFolder, handleBulkExport, requestBulkTrash, openRowMenu, buildNoteMenu, bookmarkKeys, inheritedTags,
    inheritedFolderId, refresh, pendingFocus, selectBookmarkForEdit, runSync, openBookmark, handleSelectNote, handleTrash,
    ctxMenu, bookmarkFocusSignal,
    spaceBookmarkKeys,
  });

  // Check-in and medication cards (notesView/useCheckInCards.tsx)
  const checkInCards = useCheckInCards({
    shell, focusList, checkInBag, userSettings, selectionMode, gridMode, checkInCardList, isNoteLocked, auth, ctxMenu,
    checkInEntryOn, bind, openStatistics, openCalendarItem, gatedIdsKey, listedNotes, checkInUnits, trackersVisible,
  });
  const { calendarTrackersProp } = checkInCards;

  // Home widgets, prebuilt cards, quick-capture/voice handlers, and Dashboard pane (notesView/useHome.tsx)
  const { homeKey, homeWidgets, homePool, dashboardPane } = useHome({
    shell, settingsBag, spacesBag, storageQuota, noteLists, storageSizes, checkInBag, calendarItems, quickAddBag,
    taskActions, openTasks, editorRef, flushEditingBody, checkInCardList, checkInEntryOn, isNoteLocked, bind, auth, ctxMenu,
    calendarDays, calendarExtras, spaceFolderForNew, refresh, setEditorRevision, scheduleSync, withFreshestBody,
    attachmentStoreRef, quotaRef, t, gatedIdsKey, handleSelectNote, openRowMenu, buildNoteMenu, zenMode, zenUnlocked,
    setZenMode, sidebarCollapsed, chooseSidebarCollapsed, resetPaneWidths, handleSelectView, handleSelectTag,
    handleSelectFolder, openStorageUsage, ownFilesHere, ownNotesHere, linkIndex, mutateSettings, openGraphWorkspace,
  });
  /** The targets of one widget kind on Home: the notes, tags or folders shown. */
  function homeTargets(kind: 'note' | 'tag' | 'folder'): Set<string> {
    return new Set(homeWidgets.filter((w) => w.k === kind && w.r).map((w) => w.r!));
  }
  /** "Show on Home" from a menu: a widget for the target at the start, or
   *  every widget of it removed. */
  function toggleOnHome(kind: 'note' | 'tag' | 'folder', target: string) {
    const shown = homeTargets(kind).has(target);
    const list = homeWidgets;
    const next = shown
      ? list.filter((w) => !(w.k === kind && w.r === target))
      : addWidget(list, kind, { r: target, at: 'start' });
    if (next === list) {
      flashToast(t('shell:dashboard.full'));
      return;
    }
    mutateSettings((prev) => ({ ...prev, dashboard: writeDashboardSetting(prev.dashboard, next, homeKey) }));
    flashToast(t(shown ? 'shell:dashboard.removed' : 'shell:dashboard.added'));
  }

  // Swipe rows and pull to sync (notesView/useSwipeActions.tsx)
  const swipeActions = useSwipeActions({
    shell, selectionMode, auth, runSync, refreshStorage, t, buildNoteMenu, ctxMenu, handleToggleArchive, requestTrash,
    handleRestore, setDeleteConfirm, isNoteLocked,
  });

  // New menu (notesView/useNewMenu.tsx)
  const isPro = auth.isPro;
  const hiddenSections = useMemo(
    () => (spacesOn ? new Set(effectiveHiddenViews.filter(isSpaceSection)) : undefined),
    [spacesOn, effectiveHiddenViews],
  );
  const { handleNewCanvas, canvasNewOptions, allNewOptions, newTabOptions, newTabDialog, newButtonDock, sideNewDock } = useNewMenu({
    shell, editorChrome, shutViews, hiddenSections, effectiveHiddenViews, handleSelectView, handleNew, t, tShell, openQuickAdd, calendar, filesUploadRef, openCalendarCreate,
    handleNewContact, handleNewBookmark, clipper, templates, isMobile, sidebarCollapsed, isPro, taskPort, openCreatedTab,
    handleQuickBookmark, handleFilesDropped, currentViewTabId, spaceTabs, spaceScope, isNoteLocked, openTabs, openInTab, onOpenViewTab, setQuickSwitcherQuery,
  });

  const { personaIndex, personaNames, personaLinks } = useLinkedPersonas({
    shell, settingsBag, graphIsNoteLocked, gatedIdsKey, openNoteById, handleSelectView,
    handleNew, auth, spaceFolderForNew, refresh, runSync, requestPinGate,
  });

  // Notes list pane (notesView/useNotesListPane.tsx)
  const onUploadTotp = () => totpQrFileInputRef.current?.click();
  const onScanTotp = () => setScanningTotp(true);
  const { notesList } = useNotesListPane({
    requestPinGate, taskPort,
    shell, settingsBag, storageQuota, noteLists, scopeBag, focusList, displayState, calendarItems, checkInCards,
    buildSelectionMore, placeScope, dashboardPane, checkInCardList, isNoteLocked, refresh, revealNote, runSync, templates,
    showTextless, mutateSettings, openStatistics, handleSelectView, importOffer, activeFolderName, openBookmark, handleTrash,
    listHeaderLabel, searchInputRef, mobileTabIndex, effectiveViewMode, selectionMode, selectedIds, selectionAllStarred,
    selectionAllArchived, clearSelection, deselectAll, selectAllVisible, toggleSelected, rangeSelect, handleBulkFavorite,
    requestBulkArchive, openBulkTagPicker, handleBulkMoveToFolder, foldersUnlocked, handleBulkExport, requestBulkTrash,
    handleBulkRestore, requestBulkDelete, handleRowClick, openRowMenu, ctxMenu, buildNoteMenu, beginLongPress, cancelLongPress,
    handleNew, calendar, buildPillarTemplateOptions, tShell, openQuickAdd, onUploadTotp, onScanTotp, auth, calendarDays,
    calendarExtras, calendarItemMenu, tabsShown, handleEmptyTrash, canvasNewOptions, displayStorageUsedBytes, openStorageUsage,
    bind, setShowUpgrade, trackersVisible,
  });

  // The personas that logins use among the items a trash question names, a line each (spec 6.4). The bulk
  // trash question and Delete tag and its notes are never open together.
  const personaLines = personasInUse(bulkTrashPending?.ids ?? tagConfirm?.ids ?? [], personaIndex);
  const viewCountsCtx = useMemo(
    () => ({ counts: railCounts, sectionStateOf: sectionLockControls.stateOf }),
    [railCounts, sectionLockControls.stateOf],
  );
  const newTabButton = tabsShown && !fullScreenMode && <NewTabButton options={newTabOptions} />;
  const headerNewTab = !tabStripShown && newTabButton;
  const editorTabs = <EditorTabs {...{
    fullScreenMode, tabStripShown, zenMode, selectedId, currentTabId, isNoteLocked, spaceTabs, openTabs, activeNotes,
    showTab, closeTab, closeOtherTabs, closeAllTabs, openInTab, ctxMenu, sideRoom, offersSideBySide, openSideBySide, newTabButton, paneLayout,
  }} />;
  const sourcesOnly = displayState.taskBrowser && taskPort.open && !paneOccupied && !listHidden && !sectionGatePane;
  const showingTaskWorkspace = view === 'tasks' && taskPort.open && !sectionGatePane && !displayState.taskBrowser;
  const showingTaskDocument = showingTaskWorkspace && !!selected && !isStandaloneType(selected.type);
  const tabsInList = tabsShown && !fullScreenMode && tabStripShown && !paneOccupied && !listHidden && !sourcesOnly &&
    gridMode && view !== 'markdown' && view !== 'trash' && (view === 'dashboard' || !wideScreen);
  const listTabs = tabsInList ? editorTabs : null;
  return (
    <CommandPaletteContext.Provider value={paletteContext}>
    <ReusedLoginsContext.Provider value={reusedLogins}>
    <SignInUseContext.Provider value={signInProviders}>
    <PersonaLinksContext.Provider value={personaLinks}>
    <PersonaNamesContext.Provider value={personaNames}>
    <LooksContext.Provider value={looks}>
    <PaneBackContext.Provider value={paneBack}>
    <SharedSpacesContext.Provider value={sharedSpaces}>
    <SpacesContext.Provider value={spacesContextValue}>
    <FormatBarContext.Provider value={formatBarContext}>
    <ViewModeContext.Provider value={viewModeCtx}>
    <ViewCountsContext.Provider value={viewCountsCtx}>
    <SmartViewsContext.Provider value={smartViewsApi}>
    <div
      // Apply the inset once on the shared ancestor: a banner, list or editor
      // can be first. Android already insets the WebView and reports zero.
      // The safe-area inset lives on the root, not per pane.
      ref={shellRootRef}
      // Large iPads exceed lg even in portrait and still need the status-bar
      // inset. On desktop --pn-safe-top already resolves to zero.
      className="pn-shell-root h-[var(--pn-app-h,100dvh)] flex flex-col bg-surface-0 text-pn overflow-hidden pt-[var(--pn-safe-top)] pl-[var(--pn-safe-left)] pr-[var(--pn-safe-right)]" /* rtl-ok: physical hardware safe-area insets */
      data-pn-chrome-hidden={chromeHidden ? 'on' : undefined}
      // Single source of truth for the pane widths. The raw --pn-*-w vars
      // carry the stored preferences; the --pn-*-render vars carry the
      // declarative clamp formulas (viewport caps, the docked-grid closed
      // system) so every consumer - the sidebar aside, the notes-list
      // aside, the docked editor, the grid floor, and the footer settings
      // zone that must stay pixel-aligned with the sidebar edge - renders
      // from one definition, and window shrink never rewrites a stored
      // value.
      style={{
        '--pn-sidebar-w': `${sidebarWidth}px`,
        '--pn-list-w': `${notesListWidth}px`,
        '--pn-editor-w': `${editorDockWidth}px`,
        '--pn-sidebar-render': sidebarCollapsed
          ? 'var(--pn-rail-w, 52px)'
          : `min(var(--pn-sidebar-w), ${SIDEBAR_WIDTH_MAX}px, ${SIDEBAR_VIEWPORT_CAP * 100}vw)`,
        '--pn-sidebar-render-dock': sidebarCollapsed
          ? 'var(--pn-rail-w, 52px)'
          : `clamp(${SIDEBAR_WIDTH_MIN}px, var(--pn-sidebar-w), min(${SIDEBAR_WIDTH_MAX}px, calc(100vw - ${DOCK_SIDEBAR_RESERVE}px)))`,
        '--pn-list-render': `min(var(--pn-list-w), ${LIST_WIDTH_MAX}px, ${LIST_VIEWPORT_CAP * 100}vw)`,
        '--pn-grid-min': `min(${GRID_DOCK_MIN}px, calc(100vw - ${DOCK_GRID_RESERVE}px))`,
        '--pn-editor-render-dock': `clamp(${EDITOR_DOCK_MIN}px, var(--pn-editor-w), calc(100vw - ${STRIPS_W}px - var(--pn-grid-min) - var(--pn-sidebar-render-dock)))`,
      } as CSSProperties}
      onContextMenu={(e) => {
        // Inside a Shared Space, never fall through to private tag or global menus.
        if (activeSharedSpace) return;
        // Strategy B - partial suppression. App menu wins in chrome and
        // on list rows; the browser's native menu wins on editable text
        // (paste, spellcheck), images (Save image as…), and links (Open
        // in new tab, Copy link).
        // A tag chip (the note's tag row, the list's filter chip) opens the
        // rail's own tag menu at the cursor, with the rail shown, because
        // Rename edits the tag on its rail row. Issue #537.
        const chip = (e.target as HTMLElement).closest?.('[data-tag-chip]');
        const chipTag = chip?.getAttribute('data-tag-chip');
        if (chipTag && !chromeHidden && !isTouchContextMenu(e) && notes.some((n) => n.deleted === 0 && n.tags.includes(chipTag))) {
          e.preventDefault();
          if (isMobile) setDrawerOpen(true);
          else if (sidebarCollapsed) setSidebarCollapsed(false);
          setOpenTagMenu({ tag: chipTag, x: e.clientX, y: e.clientY });
          return;
        }
        if (shouldUseBrowserDefault(e.target)) return;
        // A touch long-press is how you select and copy text on mobile.
        // Leave it to the platform instead of answering it with a menu
        // of app actions. Spec: issue #208.
        if (isTouchContextMenu(e)) return;
        // Overlays opt out of the app menu: "New note / Sign out" is
        // meaningless on top of Settings. The right-click falls through to
        // the platform's own menu, which is what a screen of prose and
        // copyable text wants. Spec: issue #208.
        if (fullScreenMode || inSharedSpace || optsOutOfAppMenu(e.target)) return;
        ctxMenu.open(e, buildGlobalMenu());
      }}
    >
      {/* Top-of-shell banners ONLY. Keep hidden <input> elements and fixed
          overlays outside this wrapper: macOS overlay title bar CSS uses
          :has(.pn-mac-banners > *) to move traffic-light spacing onto the first
          active banner. */}
      {renderShellBanners({
        shell, settingsBag, auth, refreshProStatus, showDemoBanner, fullScreenMode, desktopOffer, setDesktopOffer,
        freshVaultSessionRef, mutateSettings, openSettingsDoor, openDevices, enqueueConflict, quotaExceeded, quotaExceededSince,
        quotaRefusedReason, setQuotaExceeded, setQuotaRefusedReason, setQuotaExceededSince, notesPaused, runSync,
        pushErrors, pushErrorsDismissedKey, setPushErrors, storagePastDue, storagePastDueDismissed, setStoragePastDueDismissed,
      })}
      {/* Fallback when the local database is unreachable (iOS standalone
          resume bug, #112). Without this the content area is silently
          blank with no way to recover short of force-quitting the app. */}
      {/* With no IndexedDB at all (Apple Lockdown Mode removes it from the
          page) a reopen cannot help: say why, and reload the whole page so
          an exclusion the user just made takes effect. */}
      {loadError && (
        <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-4 bg-surface-0 text-pn px-6 text-center">
          <p className="text-row max-w-sm opacity-80">
            {typeof indexedDB === 'undefined'
              ? t('loadError.storageOff')
              : loadFailure === 'quota'
                ? t('loadError.localQuota', 'Could not load your notes. PrivacyNotes reached its local storage limit on this device. Try Reload. If your notes still won’t open, quit the app completely and reopen it. This may restore access without increasing the limit.')
                : t('loadError.message')}
          </p>
          <button
            type="button"
            onClick={() => (typeof indexedDB === 'undefined' ? window.location.reload() : void handleDbReload())}
            className="bg-accent-fill text-white text-row font-medium px-5 py-2 rounded-full shadow-lg"
          >
            {t('loadError.reload')}
          </button>
        </div>
      )}
      <input
        ref={filesUploadRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleFilesSelected}
      />

      <div ref={shellPanesRef} className="pn-shell-panes flex flex-1 min-h-0 max-md:relative max-md:overflow-hidden">
        {renderExpandedSidebar({ chromeHidden, sidebarCollapsed, gridMode, selected, sideNewDock, tagsRail })}
        {renderSidebarResizeStrip({ chromeHidden, sidebarCollapsed, t, sidebarWidth, sidebarResize })}
        {renderCollapsedSidebar({
          chromeHidden, sidebarCollapsed, sideNewDock, sidebarPanels, view, sectionLockControls, onOpenViewTab, spacesRail, handleSelectView,
          setSideNewSlot, setQuickSwitcherQuery, chooseSidebarCollapsed, effectiveBrowseMode, handleBrowseChange,
          markdownDir, markdownDirFilter, markdownTagFilter, markdownTags, setMarkdownDirFilter, setMarkdownTagFilter,
          setNotesListCollapsed, railCounts, trashedNotes, userSettings,
        })}
        {renderSidebarExpandStrip({ chromeHidden, sidebarCollapsed, t, sidebarExpandDrag })}

        {activeSharedSpace ? (
          <Suspense fallback={<div className="flex-1" aria-busy />}>
            <SharedSpaceWorkspaceLazy
              key={activeSharedSpace.spaceId}
              space={activeSharedSpace}
              spaces={spacesRail}
              newButtonDock={newButtonDock}
              isPro={proUnlocked(auth.isPro)}
              zenMode={zenMode}
              onExitZen={() => setZenMode(false)}
              shellCommands={{
                toggleSidebar: () => chooseSidebarCollapsed((v) => !v),
                toggleTheme,
                openSettings: () => setShowSettings(true),
                openBrowserSettings: () => runAfterDraftLeave(() => {
                  sharedSpaces.closeSharedSpace();
                  shell.setSettingsLanding((n) => n + 1);
                  helpMenuActions.onExtension();
                }),
                openHotkeys,
                lockApp: lockReady ? handleLockClick : undefined,
                toggleZen: zenUnlocked ? () => setZenMode((z) => !z) : undefined,
                toggleFullScreen: canFullScreen || fullScreenMode ? toggleFullScreen : undefined,
                learn: {
                  onOverview: helpMenuActions.onNinja,
                  onQuickTasks: helpMenuActions.onQuickTasks,
                  onQuickEvents: helpMenuActions.onQuickEvents,
                },
              }}
              onOpenDrawer={() => setDrawerOpen(true)}
              onOpenGenerator={(mode) => setGeneratorMode(mode ?? 'default')}
              isPendingCreate={sharedSpaces.isPendingCreate(activeSharedSpace.spaceId)}
              onSpaceCreated={() => sharedSpaces.clearPendingCreate(activeSharedSpace.spaceId)}
              onExit={sharedSpaces.closeSharedSpace}
              onSummaryChange={(patch) => sharedSpaces.updateSharedSpaceSummary(activeSharedSpace.spaceId, patch)}
              onDeleted={() => sharedSpaces.removeSharedSpaceSummary(activeSharedSpace.spaceId)}
            />
          </Suspense>
        ) : (<>
        {showingTaskWorkspace ? (
          <Suspense fallback={<div className="flex-1" aria-busy />}>
            <NewButtonDock.Provider value={newButtonDock}>
              <TaskWorkspaceLazy tabs={editorTabs} newTabButton={headerNewTab} key={filterSpace ?? ''} port={taskPort} owners={taskOwners} selected={selected}
                onOpenTaskTab={onOpenTaskTab} editorRef={setEditorAreaEl} taskSplit={taskSplit}
                documentOpen={showingTaskDocument} onCloseDocument={handleCloseEditor}
                onOpenViewTab={tabsShown ? id => openInTab([id]) : undefined}
                onOpenTaskSplit={sideRoom && currentViewTabId && !chromeHidden && !notesListCollapsed ? openTaskSplit : undefined}
                onContextMenu={tabsShown ? openContextMenu : undefined}
                onOpenSource={row => { rememberNoteAnchor(row.owner.id, null); taskPort.inspect(row.owner); setPendingTask(row); }}
                actions={{ handleToggleTask, handleSetTaskPriority, handleSetTaskReminder }} onView={handleSelectView} onDocument={newTaskDocument} onLink={navigateToNoteByTitle}
                phone={isPhoneLayout} chromeHidden={chromeHidden || notesListCollapsed} input={taskInputRef} search={searchInputRef}
                folder={activeFolderName} templateOptions={buildPillarTemplateOptions('task')} inScope={inScope} gatedKey={gatedIdsKey}
                divider={<ListPaneDivider {...{ listHidden, chromeHidden, notesListCollapsed, t, notesListWidth, listResize, listExpandDrag }} gridMode={false} />} />
            </NewButtonDock.Provider>
          </Suspense>
        ) : (<>
        {renderListPane({
          listHidden, chromeHidden, paneOccupied, isPhoneLayout, notesListCollapsed, gridMode, wideScreen, sourcesOnly, listPaneRef, listScrimRef,
          selectionMode, view, openInTab, listPrefs, tabsPane, newButtonDock, swipeActions, displayState,
          chipFilter, subfoldersSwitch, checkInUnits, focusFromPanel, taskFilePanes, contactBookmarkPanes, notesList, listTabs,
        })}
        {!sourcesOnly && <><ListPaneDivider {...{ listHidden, chromeHidden, notesListCollapsed, t, notesListWidth, listResize, listExpandDrag }} gridMode={gridMode} />
        {renderGridResizeStrip({ chromeHidden, gridMode, paneOccupied, tabsPane, notesListCollapsed, t, editorDockWidth, editorResize })}
        {renderGridExpandStrip({ chromeHidden, gridMode, paneOccupied, tabsPane, notesListCollapsed, t, gridExpandDrag })}</>}
        </>)}
        {(!showingTaskWorkspace || showingTaskDocument) && !sourcesOnly && (
        <main
          ref={setEditorMainRef}
          data-pane="editor"
          data-pn-has-tabs={!fullScreenMode && tabStripShown ? 'on' : undefined}
          data-pn-list-hidden={chromeHidden || notesListCollapsed || listHidden || (gridMode && !showingTaskDocument) ? 'on' : undefined}
          className={
            // The entry state is the only thing on screen, at every width and
            // in both modes, so it takes the pane whole: no `hidden` below md
            // (there is no list to fall back to) and no docked width in grid
            // mode (there is no grid beside it to dock against).
            listHidden || showingTaskDocument
              ? 'pn-editor-pane flex flex-1 flex-col min-w-0 bg-surface-2 relative'
              : gridMode
                ? `pn-editor-pane ${paneOccupied ? 'flex' : tabsPane ? 'hidden min-[1400px]:flex' : 'hidden'} flex-1 ${chromeHidden || notesListCollapsed ? '' : 'min-[1400px]:flex-none min-[1400px]:w-[var(--pn-editor-render-dock)]'} flex-col min-w-0 bg-surface-2 relative`
                : `pn-editor-pane ${paneOccupied ? 'flex' : 'hidden md:flex'} flex-1 flex-col min-w-0 bg-surface-2 relative`
          }
          style={paired && !fullScreenMode ? undefined : noteTintVars(noteTint)}
        >
          {renderEditorAccent({ fullScreenMode, tabStripShown, zenMode, noteLook, tabsShown, gridMode, notesListCollapsed, listHidden })}
          {!tabsInList && editorTabs}
          {/* Markdown owns this pane outright: its files are read from disk and
              never become notes, so `selected` is always null here and the
              note-shaped empty state below would be nonsense. The wide pane is
              where a file's contents belong - the list column is resizable down
              to a rail, which is fine for filenames and hopeless for prose. */}
          {sectionGatePane ? sectionGatePane : view === 'markdown' ? (
            markdownFile ? (
              <MarkdownFilePane
                opened={markdownFile}
                onUpdated={setMarkdownFile}
                dir={markdownDir}
                onDelete={markdownDir ? () => setMarkdownDelete(markdownFile) : null}
                onImportToNotes={(filename, raw) => void handleImportMarkdown(filename, raw)}
                onClose={() => {
                  if (isPhoneLayout && !listHidden) requestAnimatedClose();
                  else setMarkdownFile(null);
                }}
                gridMode={gridMode}
                onNotice={flashToast}
                isPro={proUnlocked(auth.isPro)}
                onOpenVimSettings={() => openSettingsDoor('hotkeys', { id: 'hotkeys.vimKeys', tab: 'vim', flash: false })}
              />
            ) : markdownDir ? (
              // Auto margins keep the top reachable when the window is short.
              <div className="flex-1 overflow-y-auto flex flex-col px-6 py-10">
                <div className="w-full max-w-md mx-auto my-auto">
                  <p className="text-row text-pn-muted text-center mb-5">
                    {t('emptyEditor.selectMarkdown')}
                  </p>
                  {markdownDefaultAppSupported() ? <MarkdownDefaultAppCard /> : <MarkdownPitch />}
                </div>
              </div>
            ) : (
              // No folder: the same pane, holding the entry state instead of a
              // placeholder pointing at a list that is not there. See
              // `markdownEntry`.
              markdownPane
            )
          ) : !selected && view === 'calendar' && tabsShown ? (
            <Suspense fallback={<div className="flex-1" />}>
              <CalendarPaneLazy
                index={calendarDays}
                pillar={calendar}
                onOpen={inspectCalendarItem}
                onItemMenu={calendarItemMenu}
                onDayMenu={calendarDayMenu}
                onAdd={(day, time, timeEnd) => openCalendarCreate(day, time, timeEnd)}
                onQuickAdd={(day) => openQuickAdd({ defaultDay: day })}
                pendingDraft={
                  calendarModal?.mode === 'create' && calendarModal.time && calendarModal.timeEnd
                    ? { day: calendarModal.day, start: calendarModal.time, end: calendarModal.timeEnd }
                    : null
                }
                onMove={calendarMove}
                onResize={calendarResize}
                onDropItems={(ids, day, time) => void calendarActions.scheduleItems(liveItemIds(ids, liveNotes), day, time)}
                weekNumbers={userSettings.calendar.weekNumbers}
                firstHour={Number(userSettings.calendar.hourStart.slice(0, 2))}
                onMenu={isMobile && notesListCollapsed ? () => setDrawerOpen(true) : undefined}
                agenda={tabsShown ? { open: !notesListCollapsed, toggle: toggleCalendarAgenda } : undefined}
                onImport={() => setImportExportModal({ open: true, tab: 'import' })}
                onSettings={openCalendarSettings}
                trackers={calendarTrackersProp}
                feeds={feedsControl}
                countdown={{
                  pro: !auth.isPro,
                  unlocked: proUnlocked(auth.isPro),
                  locked: fromLockedRead(userSettings),
                  usedColors: liveDateCounters(userSettings.dateCounters).map((c) => c.color).filter((c): c is string => !!c),
                  canAdd: canSaveDateCounter(userSettings.dateCounters),
                  onUpgrade: () => setShowUpgrade({ trigger: null }),
                  onSave: (draft) => {
                    const id = newRegisterId();
                    mutateSettings((prev) => {
                      const saved = saveDateCounter(prev.dateCounters, draft, id);
                      if (!saved.id) return prev;
                      const currentWidgets = dashboardWidgets(prev.dashboard, homeKey);
                      const nextWidgets = addWidget(currentWidgets, 'countdown', { r: saved.id });
                      const nextDash = nextWidgets !== currentWidgets && fitsDashboard(nextWidgets)
                        ? writeDashboardSetting(prev.dashboard, nextWidgets, homeKey)
                        : prev.dashboard;
                      return { ...prev, dateCounters: saved.counters, dashboard: nextDash };
                    });
                    flashToast(t('shell:dateCounter.savedToHome'));
                  },
                }}
              />
            </Suspense>
          ) : !selected ? (
            <div className="flex-1 flex flex-col items-center justify-center px-6">
              {view === 'files' ? (
                <EmptyState
                  flush
                  icon={<Folder weight="duotone" aria-hidden="true" />}
                  title={t('emptyEditor.selectFile')}
                >
                  {t('emptyEditor.uploadFiles')}
                </EmptyState>
              ) : (
                <EmptyState compact flush>
                  {view === 'vault' ? t('emptyEditor.selectVaultItem', { action: t('vaultNew.ariaLabel') }) : t('emptyEditor.selectNote')}
                </EmptyState>
              )}
            </div>
          ) : (
            <>
            {/* An item opened from the Calendar shows a Back row that
                returns to the same month, view and scroll. A phone has the
                editor's own back arrow. */}
            {(view === 'calendar' || showingTaskDocument) && !isPhoneLayout && !fullScreenMode && (
              <div className="shrink-0 border-b border-divider" data-tasks-documents={showingTaskDocument ? '' : undefined}>
                <BackRow wide title={t(showingTaskDocument ? 'shell:standalone.backToTasks' : 'shell:calendar.back')}
                  onBack={() => void handleCloseEditor()} />
              </div>
            )}
            <TrackerFocusLinkContext.Provider value={(id) => void focusFromPanel(id)}>
            {/* Stable slot keys keep both editors alive on a layout change. */}
            <EditorPanes split={paired && !fullScreenMode} stacked={stacked}>
            {(['left', 'right'] as const).map((at) => {
              const showPaired = paired && !fullScreenMode;
              const focused = at === focusAt;
              const note = focused ? selected : showPaired ? sideNote : null;
              if (!note) return null;
              return (
                <div
                  key={at}
                  data-side={showPaired ? at : undefined}
                  data-note-full-width={(focused ? fullWidth : sideFullWidth) || undefined}
                  className={`flex min-h-0 min-w-0 flex-1 flex-col${showPaired ? ' relative bg-surface-2' : ''}`}
                  style={showPaired ? ({ '--pn-note-tint': tintOf(note) } as CSSProperties) : undefined}
                  onPointerDownCapture={showPaired && !focused ? () => focusSide(note.id) : undefined}
                  onFocusCapture={showPaired && !focused ? () => focusSide(note.id) : undefined}
                >
                  {showPaired && focused && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5"
                      style={{ background: 'color-mix(in srgb, var(--color-accent) 55%, transparent)' }}
                    />
                  )}
                {isStandaloneType(note.type) ? (
                  <Suspense fallback={<div className="flex-1" aria-busy />}>
                    <TaskRecordPaneLazy port={taskPort} owner={note} newTabButton={focused && headerNewTab}
                      onClose={() => {
                        taskPort.clear();
                        if (paired) return closeSide(at);
                        void handleCloseEditor();
                      }} />
                  </Suspense>
                ) : <NoteEditorPane
                  onOpenTrackerSettings={openTrackerSettings}
                  onOpenGraph={openGraphWorkspace}
                  selected={note}
                  view={view}
                  notes={notes}
                  relatedIndexVersion={relatedIndexVersion}
                  liveLinkNotes={liveLinkNotes}
                  linkIndex={linkIndex}
                  getLinkGatedKey={getLinkGatedKey}
                  getLinkResolver={getLinkResolver}
                  fileUses={fileUses}
                  bookmarkKeys={bookmarkKeys}
                  bookmarkClip={bookmarkClip}
                  auth={auth}
                  spellcheck={spellcheck}
                  invisibles={invisibles}
                  setInvisibles={setInvisibles}
                  toolbarVisible={toolbarVisible}
                  toggleToolbar={toggleToolbar}
                  selectedEditorMode={focused ? selectedEditorMode : editorModeOverrides[note.id] ?? userSettings.editorMode}
                  setEditorModeOverrides={setEditorModeOverrides}
                  flushEditingBody={flushEditingBody}
                  titleFocused={focused && titleFocused}
                  setTitleFocused={focused ? setTitleFocused : ignoreFocus}
                  setEditorFocused={focused ? setEditorFocused : ignoreFocus}
                  titleLongPress={titleLongPress}
                  bodyOverflows={focused && bodyOverflows}
                  editorRevision={at === 'left' ? leftRevision : rightRevision}
                  userSettings={userSettings}
                  mutateSettings={mutateSettings}
                  tagCounts={tagCounts}
                  isNoteLocked={isNoteLocked}
                  isItemProtected={isItemProtected}
                  protectedViews={protectedViews}
                  folderChipFor={folderChipFor}
                  suggestChipsFor={suggestChipsFor}
                  refresh={refresh}
                  onRevealNote={revealNote}
                  onOpenNoteLink={navigateToNoteByTitle}
                  handleSelectTag={handleSelectTag}
                  handleCloseEditor={phoneCloseEditor}
                  focused={paired ? focused : undefined}
                  onCloseSide={paired ? () => closeSide(at) : undefined}
                  tabs={{ open: spaceTabs.tabIds, pinned: openTabs.pinnedIds, close: closeTab }}
                  handleHistory={handleHistory}
                  handleBurnShare={gatedExports.handleBurnShare}
                  showShareMenu={focused && showShareMenu}
                  setShowShareMenu={setShowShareMenu}
                  exportSingleMarkdown={gatedExports.exportSingleMarkdown}
                  exportSingleHtml={gatedExports.exportSingleHtml}
                  exportSingleImage={gatedExports.exportSingleImage}
                  exportSingleDocx={gatedExports.exportSingleDocx}
                  exportSingleXlsx={gatedExports.exportSingleXlsx}
                  exportSingleCsv={gatedExports.exportSingleCsv}
                  printNote={gatedExports.printNote}
                  exportDrawing={gatedExports.exportDrawing}
                  exportCanvas={gatedExports.exportCanvas}
                  exportDoodle={gatedExports.exportDoodle}
                  showNoteOptions={focused && showNoteOptions}
                  setShowNoteOptions={setShowNoteOptions}
                  setSelectedId={setSelectedId}
                  setDeleteConfirm={setDeleteConfirm}
                  onRequestRemoveProtection={(id) => void requestRemoveProtection(id)}
                  removeProtectionFor={removeProtectionFor}
                  setRemoveProtectionFor={setRemoveProtectionFor}
                  openHistory={openHistory}
                  setShowUpgrade={setShowUpgrade}
                  onSetPinForProtect={openSetPinForProtect}
                  onPinUnlocked={unlockNote}
                  onLockProtected={lockNote}
                  setFolderPicker={setFolderPicker}
                  layout={{
                    gridMode,
                    mobileTabIndex,
                    mobileEditing,
                    footerVisible,
                    barOver: barOver ? { away: barAway } : undefined,
                    keyboardUp: softKeyboardUp,
                    noteJump: focused ? noteJump : undefined,
                  }}
                  zen={{
                    zenMode,
                    setZenMode,
                    zenToolbar,
                    setZenToolbar,
                  }}
                  fullScreen={{
                    active: focused && fullScreenMode,
                    scale: fullScreenScale,
                    onEnter: () => setFullScreenMode(true),
                    onExit: exitFullScreen,
                    onStepScale: stepFullScreen,
                    onResetScale: resetFullScreenScale,
                  }}
                  headerNav={{
                    newTabButton: focused && headerNewTab,
                    onNewTab: !tabsShown && !spaceTabs.tabs.length ? handleNewTab : undefined,
                    quickActionsTier,
                    headerCompact,
                    headerShowCalendar,
                    history: at === 'left' ? leftHistory : rightHistory,
                  }}
                  paneRefs={!focused ? { ...idlePaneRefs, setStickyTagRow: stickyTagRows[at] } : {
                    titleInputRef,
                    tagInputRef,
                    editorRef,
                    drawingFlushRef,
                    setHeaderRow,
                    setNoteScroller,
                    noteOptionsButtonRef,
                    setStickyTagRow: stickyTagRows[at],
                  }}
                  editing={{
                    handleTitleChange,
                    handleTitleFocus,
                    handleTitleBlur: handleTitleBlurCommit,
                    handleBodyChange,
                    registerEditorBody,
                    handleTagsChange,
                    handleTrackersChange,
                    handleTrackersPatch,
                    handleVaultSave,
                  }}
                  noteMenu={{
                    noteColor: focused ? noteColorInfo : null,
                    onOpenVimSettings: () => openSettingsDoor('hotkeys', { id: 'hotkeys.vimKeys', tab: 'vim', flash: false }),
                    onOpenOnDeviceAi: openOnDeviceAiSettings,
                    onPickNoteIcon: pickNoteIcon,
                    handleToggleStar,
                    handleToggleArchive,
                    setJournalDate,
                    setNoteDate,
                    setNotePriority,
                    setCreatedAt,
                    journalDays: journalEntries,
                    // A repeating event opened on one occurrence asks which
                    // part goes before anything moves to the trash.
                    requestTrash: (ids: string[]) => {
                      const [one] = ids;
                      if (ids.length === 1 && one && view === 'calendar'
                        && calendarActions.deleteOccurrence(one, one === selected?.id ? openOccurrence : null, () => requestTrash(ids), calendar.back)) return;
                      requestTrash(ids);
                    },
                    handleRestore,
                    handleDuplicate,
                    translateNote: pluginsShown() ? openTranslate : null,
                    saveIdentityAsContact: handleSaveIdentityAsContact,
                    splitNote: canSplitNote(note) && !isNoteLocked(note) ? (n) => void handleSplitNote(n) : null,
                    onOverSyncLimit: noteOverLimit,
                    canUncheckAllTasks: (n) => canUncheckAllTasks(editingBodyRef.current.get(n.id) ?? n.body),
                    handleUncheckAllTasks,
                    canDeleteCheckedTasks: (n) => canDeleteCheckedTasks(editingBodyRef.current.get(n.id) ?? n.body),
                    handleDeleteCheckedTasks,
                    canSortTasksByStatus: (n) =>
                      canSortTasksByStatus(
                        editingBodyRef.current.get(n.id) ?? n.body,
                        userSettings.sinkCheckedTasks && userSettings.groupCheckedTasks,
                      ),
                    handleSortTasksByStatus: (n) =>
                      applyTaskRewrite(n, (noteId, body, isGated) =>
                        sortTasksByStatusInNote(
                          noteId,
                          body,
                          isGated,
                          userSettings.sinkCheckedTasks && userSettings.groupCheckedTasks,
                          t('editor:completedTasks.title', { defaultValue: 'Completed' }),
                        ),
                      ),
                    handleSetLocked,
                    handleSetPinProtected,
                    onCopyShortcut: (n) => copyShortcut(n),
                    onCopyNoteLink: noteLinkName(note, isNoteLocked(note)) ? copyNoteLink : null,
                    spaceMove: spaceMove?.([note.id]),
                    schedule: {
                      occurrence: focused ? openOccurrence : null,
                      edit: calendarActions.edit,
                      ask: scheduleAsk,
                    },
                  }}
                  templates={{
                    candidates: templates.slashCandidates,
                    onSaveAsTemplate: (n) => void templates.handleSaveAsTemplate(n),
                    onOpenInsertPicker: templates.handleOpenInsertPicker,
                    onPickSlashTemplate: templates.handlePickSlashTemplate,
                    onChangeMeta: (id, meta) => void templates.handleChangeMeta(id, meta),
                    onToggleDefault: templates.handleToggleDefault,
                    onOpenTemplates: () => templates.setTemplatesModal({ mode: 'create' }),
                    onUseTemplate: (tpl) => void templates.handleUseTemplate(tpl),
                    onDuplicateTemplate: (tpl) => void templates.handleDuplicateTemplate(tpl),
                    consumePendingCursor: templates.consumePendingCursor,
                    setSourceHandle: focused ? templates.setSourceHandle : undefined,
                  }}
                />}
                </div>
              );
            })}
            </EditorPanes>
            </TrackerFocusLinkContext.Provider>
            </>
          )}
        </main>)}
        </>)}
      </div>

      {renderFullFooter({
        shell, editorChrome, calendarItems, auth, setZenMode, zenUnlocked, openGraphWorkspace, selected,
        footerStorage, footerOwnStorage, localReadDone, footerStats, calendarDays, openStatsOverview,
        lockReady, handleLockClick, helpMenuActions, setQuickSwitcherQuery, zenMode, sidebarCollapsed, gridMode, sidebarFooterRow,
      })}

      {renderMiniFooter({
        shell, editorChrome, calendarItems, auth, setZenMode, zenUnlocked, openGraphWorkspace, selected,
        footerStorage, footerOwnStorage, localReadDone, footerStats, calendarDays, openStatsOverview,
        lockReady, handleLockClick, helpMenuActions, setQuickSwitcherQuery, noteLists,
      })}

      {/* Phone tab switcher (< md): reuses ItemList + NoteCard inside a
          full-screen tile grid. */}
      {renderPhoneTabs({
        shell, noteLists, folderNames, checkInUnits, tabsShown, listPrefs, isNoteLocked, showTab, closeTab, closeAllTabs,
        handleNewTab, setQuickSwitcherQuery,
      })}

      {/* Mobile drawer - contains tags rail only (notes list is native md+).
          MobileDrawer owns the 1:1 drag open/close, Escape, and backdrop tap. */}
      {renderMobileDrawer({ shell, paneOccupied, isPhoneLayout, chromeHidden, mobileKeyboard, ctxMenuStateRef, tagsRail })}

      <ContextMenu state={ctxMenu.state} onClose={ctxMenu.close} />
      {newMenuAt && <FloatingNewMenu at={newMenuAt} beside={newMenuAt.beside}
        options={newMenuAt.newTab ? newTabOptions : allNewOptions}
        title={newMenuAt.newTab ? t('shell:tabStrip.newTab') : undefined} onClose={() => setNewMenuAt(null)} />}
      {newTabDialog}
      {/* Live width readout while dragging a pane strip; positioned and
          filled imperatively by usePaneResize so drags never re-render. */}
      <div ref={dragBadgeRef} className="pn-drag-badge" aria-hidden="true" />

      {renderSettingsShell({
        shell, settingsBag, storageQuota, storageSizes, bridgeBag, handleSignOutClick, t, isNoteLocked,
        mutateSettings, handleEditorModeChange, viewMode, setViewMode, handleToggleHiddenView, auth, openNoteById,
        openImportResult,
        mergeImportedFolders, importTarget, createImportFolder, undoImportedFolders, mergeRestoredSettings,
        exportSettingsBackup, restoreSettingsBackup, resetAllSettings, applyImportedTagColors, gatedExportAll,
        gateTransferExport, freshEncryptedBackup, freshEncryptedFullBackup, decryptFullBackup, importEncryptedBackup,
        imageStoreRef, attachmentStoreRef, refresh, runSync, saveWeekReflection, showTrackerEntries, showTrackerInCalendar,
        openThemeBuilder, formatBarBoard, feedsControl, ownFilesHere, ownNotesHere, supabase, updateAvailable,
        healthSyncActions, templateNotes, templates, trackersVisible, inSharedSpace,
      })}

      {renderMediaOverlays({
        shell, storageQuota, picturesInFiles, auth, attachmentStoreRef, t, spaceFolderForNew, refresh, runSync,
      })}
      {/* The sheets of Text in pictures, Translate notes and Voice to text,
          opened from a note's doors. */}
      {renderPluginSheet({ shell, settingsBag, pluginRequest, canStartCleanup, auth, mutateSettings, openInTab })}

      {renderStatsModal({
        shell, settingsBag, isNoteLocked, auth, showTrackerEntries, showTrackerInCalendar, saveWeekReflection,
      })}
      {shell.showRewind && !inSharedSpace && (
        <RewindModal
          notes={notes}
          linkIndex={linkIndex}
          isNoteLocked={graphIsNoteLocked}
          writingDays={userSettings.writingDays?.dates}
          trackerSettings={userSettings.trackerSettings}
          medications={userSettings.medications}
          factors={userSettings.factors}
          notesCreated={userSettings.notesCreated}
          firstSeenAt={userSettings.firstSeenAt}
          trackersVisible={trackersVisible}
          isPro={auth.isPro}
          onClose={() => shell.setShowRewind(false)}
          onOpenNote={(id) => {
            shell.setShowRewind(false);
            shell.setShowStats(false);
            openNoteById(id);
          }}
        />
      )}
      {renderGraphModal({
        shell, settingsBag, spacesBag, noteLists, sidePane, checkInUnits, graphNotes, linkIndex, graphIsNoteLocked,
        relatedIndexVersion, mutateSettings, auth, setTagPickerFor, openInTab, openNoteById, latestNotesRef, isNoteLocked,
        editorRef, sideEditorRef, withFreshestBody, isEditorStale, flushEditingBody, resetEditorBody, editingBodyRef,
        setEditorRevision, refresh, scheduleSync, revealNote, setWikiLinkAmbiguous, handleSelectView, createNoteFromWikiLink,
        handleTrackersPatch,
      })}
      {showAbout && (
        <AboutModal
          onClose={() => setShowAbout(false)}
          initialTab={showAbout.tab}
          isPro={auth.isPro === true}
          onRated={() => mutateSettings(markRatingDone)}
        />
      )}
      {showFeedback && (
        <FeedbackModal onClose={() => setShowFeedback(false)} />
      )}
      {showRate && (
        <RateModal
          isPro={auth.isPro === true}
          onClose={() => setShowRate(false)}
          // They went and did it - the app never asks again, on any device.
          onRated={() => mutateSettings(markRatingDone)}
        />
      )}
      {renderExportProgress({ shell, t, closeExportProgress, openAutomaticBackups })}
      {renderUploadProgress({
        shell, uploadEntries, auth, viewQuota, displayStorageUsedBytes, uploadMinimized, setUploadMinimized, handleFilesUpload, handleFilesDropped,
        pauseUpload, resumeUpload, cancelUpload, pauseAllUploads, resumeAllUploads, closeUploadWindow, openNoteById,
      })}
      {PhoneWidgets && !isDemoMode() && <Suspense fallback={null}>
        <PhoneWidgets key={auth.pubkey} {...{
          notes: activeNotes, taskOwners, isItemProtected, isNoteLocked, protectedViews, userSettings, localReadDone, firstSyncDone,
          tasksOpen: !shutViews.has('tasks'),
          sharedSpaceOnly: inSharedSpace, scope: taskPort.scope, activeSpace, spaceScope, spaceFolderForNew, refresh, scheduleSync,
        }} launch={action => {
          if (inSharedSpace) sharedSpaces.closeSharedSpace();
          setShowSettings(false);
          switch (action.kind) {
            case 'note': void handleNew(undefined, 'all'); break;
            case 'task': void handleNew(undefined, 'tasks'); break;
            case 'journal': void handleNew(undefined, 'journal'); break;
            case 'voice': setWidgetVoice(true); break;
            case 'search': setQuickSwitcherInTab(false); setQuickSwitcherQuery(''); break;
            case 'checkIn': checkInBag.openCheckInHome(); break;
            case 'openNote': openNoteById(action.noteId); break;
          }
        }} />
      </Suspense>}
      {widgetVoice && <WidgetRecorder close={() => setWidgetVoice(false)} save={file => {
        void handleAttachFromFiles([file]);
      }} />}
      {/* After the upload window, so the question is on top of it. */}
      {PhoneShares && !isDemoMode() && <Suspense fallback={null}>
        <PhoneShares key={auth.pubkey} {...{
          flashToast, setSelectedFolder, setSelectedTag, setView, refreshStorage, viewQuota, spaceScope, protectedViews,
          storedSpaces, spacesOn, liveSpaces, activeSpace, spaceName, liveIds, allNotes, foldersUnlocked, userSettings, spaceFolderForNew,
          taskPort, isNoteLocked, refresh, runSync, auth, clipper, t, imageStoreRef, attachmentStoreRef, handleAttachFromFiles,
          firstSyncDone, revealNote, selectBookmarkForEdit, tagCounts, openFoldersUpsell,
        }} />
      </Suspense>}
      {renderImportPrompt({
        pendingImportableFiles, t, setPendingImportableFiles, setImportExportModal, handleAttachFromFiles, handleImportFromFiles,
      })}
      {renderSyncOptions({
        shell, storageSizes, userSettings, mutateSettings, runSync, viewQuota, openNoteById, openStorageUsage,
        openImageSettings, handleSignOutClick,
      })}
      {renderAppearanceSheet({
        shell, auth, viewMode, setViewMode, userSettings, handleEditorModeChange, bind, handleToggleHiddenView, mutateSettings,
      })}
      <SeasonalEffectHost />
      {themeBuilder}
      {renderSecurityModal({ shell, auth, userSettings, mutateSettings })}
      {renderTemplatesModal({ templates, templateNotes, userSettings, auth, openCreatedTab })}
      {renderTemplateFill({ templates, t })}
      {renderUpgradeModal({ shell, auth, refreshProStatus, graduateLocalVault, setZenMode, resumeThemeBuilder })}
      {renderNoteHistory({
        taskPort, shell, historyNote, isNoteLocked, supabase, auth, t, contentHash, lastVersionHashRef, restartVersionSession, patchLocal,
        editingBodyRef, setEditorRevision, scheduleSync,
      })}
      {donationReason && (
        <DonationModal
          reason={donationReason}
          onClose={() => setDonationReason(null)}
        />
      )}
      {pendingProtectedAction && (
        <PinGateModal
          purpose={pendingProtectedAction.purpose}
          onUnlock={() => {
            const { run } = pendingProtectedAction;
            setPendingProtectedAction(null);
            void run();
          }}
          onCancel={() => setPendingProtectedAction(null)}
          userSettings={userSettings}
          onSettingsChange={(next, base) => {
            mutateSettings((prev) => withCredentialChanges(prev, base, next));
          }}
        />
      )}
      {generatorMode && (
        <PasswordGeneratorModal
          isPro={auth.isPro}
          shared={inSharedSpace}
          initialMode={generatorMode === 'default' ? undefined : generatorMode}
          onOpenUpgrade={() => { setGeneratorMode(null); setShowUpgrade({ trigger: 'passphrase' }); }}
          onClose={() => setGeneratorMode(null)}
        />
      )}
      <input
        ref={totpQrFileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          void import('./totpQrFile')
            .then(({ decodeTotpQrFile }) => decodeTotpQrFile(file))
            .then((outcome) => {
              if (outcome.ok) {
                clearTotpLinkTimer();
                setPendingTotpAttach(outcome.value);
              } else {
                flashToast(t(`auth:${outcome.errorKey}`));
              }
            })
            .catch(() => {
              flashToast(t('auth:qrScanner.imageReadFailed'));
            });
        }}
      />
      {scanningTotp && (
        <Suspense fallback={null}>
          <QrScannerModalLazy
            mode="totp"
            onScanned={(uri) => {
              setScanningTotp(false);
              clearTotpLinkTimer();
              void import('@notes/shared').then(({ parseTotpScan }) => {
                const res = parseTotpScan(uri);
                if (res.ok) setPendingTotpAttach(res.value);
              });
            }}
            onClose={() => setScanningTotp(false)}
          />
        </Suspense>
      )}
      {pendingTotpAttach && !shutViews.has('vault') && (
        <Suspense fallback={null}>
          <TotpAttachModalLazy
            scanned={pendingTotpAttach}
            notes={allNotes}
            isNoteLocked={isNoteLocked}
            onUnlockGated={handleUnlockTotpTarget}
            onAttachExisting={handleAttachTotpExisting}
            onCreateNew={handleCreateTotpLogin}
            onClose={() => {
              clearTotpLinkTimer();
              setPendingTotpAttach(null);
            }}
          />
        </Suspense>
      )}
      {renderEmptyTrash({ emptyTrashIds, confirmEmptyTrash, closeEmptyTrash })}
      {renderDeleteNote({ deleteConfirm, handlePermanentlyDelete, setDeleteConfirm })}
      {filingConfirm}
      {renderFolderPicker({
        spacesBag, settingsDoors, folderPicker, userSettings, spaceMoveLabel, allSpacesFolderCounts, folderCounts,
        setFolderPicker, handleMoveNotesToFolder, flashToast, t, handleMoveFolder, handleCreateFolder, handleRenameFolder,
        handleReorderFolders,
      })}
      {renderSpacePicker({ spacePicker, setSpacePicker })}
      {renderCreateSpace({ createSpaceOpen, setCreateSpaceOpen })}
      {renderFolderDelete({ folderDeleteConfirm, userSettings, setFolderDeleteConfirm, handleDeleteFolder })}
      {renderTagPicker({ tagPickerFor, notes, isNoteLocked, tagCounts, setTagPickerFor, applyTagTo, removeTagFrom })}
      {/* "Change this item?" for a repeating event, from every schedule
          path. */}
      {taskSchedule}{renderCalendarQuestion({ calendarActions, t })}
      {renderBulkTrashEmpty({ bulkTrashPending, t, dismissBulkTrash })}
      {renderBulkTrash({
        view, bulkTrashPending, t, setSkipTrashConfirm, executeBulkDeleteForever, skipTrashConfirm, mutateSettings, executeBulkTrash,
        dismissBulkTrash, personaLines,
      })}
      {renderArchiveConfirm({ archivePending, t, skipArchiveConfirm, mutateSettings, setSkipArchiveConfirm, setArchivePending })}
      {renderDuplicateConfirm({ duplicatePending, t, setDuplicatePending, handleBulkDuplicate })}
      {renderDeleteChecked({ deleteCheckedPending, t, setDeleteCheckedPending, applyTaskRewrite })}
      {renderBulkDelete({ bulkDeletePending, t, executeBulkDelete, dismissBulkDelete })}
      {renderTagConfirm({ tagConfirm, t, setTagConfirm, personaLines })}
      {renderAmbiguousLink({
        wikiLinkAmbiguous, liveNotes, isNoteLocked, folderNames, setWikiLinkAmbiguous, selectedId,
        revealNote, setPendingHeading,
      })}
      {renderCreateLinkedNote({ wikiLinkCreatePending, t, createNoteFromWikiLink, setWikiLinkCreatePending })}
      {toast && (
        <MilestoneToast milestone={toast} onDismiss={() => setToast(null)} />
      )}
      {reminders.toast}
      {!shutViews.has('calendar') && reminders.unseenDialog}
      <AutoBackupToastSlot onOpenSettings={openAutomaticBackups} />
      {markdownExplain && <MarkdownExplainer onClose={() => setMarkdownExplain(false)} />}
      {renderMarkdownCopyPrompt({ markdownCopyPrompt, t })}
      {renderMarkdownDelete({ markdownDelete, t, handleMarkdownDelete, setMarkdownDelete })}
      {renderMarkdownDeleteMany({ markdownDeleteMany, t, handleMarkdownDeleteMany, setMarkdownDeleteMany })}
      {freshVaultNotice && (
        <ConfirmModal
          title={t('freshVault.title')}
          confirmLabel={t('freshVault.confirm')}
          cancelLabel={null}
          variant="info"
          onConfirm={() => setFreshVaultNotice(false)}
          onClose={() => setFreshVaultNotice(false)}
        >
          {t('freshVault.body')}
        </ConfirmModal>
      )}
      {renderImportModal({
        shell, openTrackerSettings, graphIsNoteLocked, gateTransferExport, feedsControl, mergeImportedFolders, importTarget,
        createImportFolder, undoImportedFolders, mergeRestoredSettings, applyImportedTagColors, gatedExportAll,
        freshEncryptedBackup, freshEncryptedFullBackup, decryptFullBackup, importEncryptedBackup, handleBlobsRestored, t,
        mutateSettings, refresh, runSync, openImportResult,
      })}
      {renderSpaceToast({ spaceToast, t, handleMoveFolderToSpace, spaceToastTimer, setSpaceToast, spaceName })}
      {renderSizeToast({ shell, t, undoSplit, notes, handleSplitNote })}
      {renderClipper({ shell, clipper, revealNote, openImageSettings, userSettings, mutateSettings })}
      {taskPort.feedback && !importToast && <Suspense fallback={null}><TaskFeedbackLazy key={taskPort.feedback.id} port={taskPort} /></Suspense>}
      {importToast && <Snackbar>{importToast}</Snackbar>}
      {renderBurnError({ burnError })}
      {renderBurnShare({ shell, isMobile, supabase })}
      {notesNoReach && OwnStorageNoReachNoticeLazy && (
        <OwnStorageNoReachNoticeLazy
          hidden={exportProgress !== null || showSettings || showSyncOptions}
          onBackup={() => void freshEncryptedFullBackup(allNotes)}
          onOpenDevices={() => { setSettingsCategory('me'); setShowSettings(true); }}
          onOpenPlan={() => { setSettingsCategory('plan'); setShowSettings(true); }}
          onOpenStorage={openOwnStorage}
        />
      )}
      {dmsWipe && (
        <DmsReturnModalLazy
          onBackup={() => void gatedExportAll.exportAllMarkdownZip(allNotes)}
          hidden={exportProgress !== null}
        />
      )}
      {(tombstoneHold || refusedDelete) && !dmsWipe && (
        <MassDeleteModalLazy onAnswered={() => { void refresh(); void runSync(); }} onShowDevices={() => setShowSyncOptions(true)} hidden={exportProgress !== null} />
      )}
      {conflictQueue.length > 0 && conflictQueue[0] != null && (
        <ConflictModal
          conflict={conflictShownTo(conflictQueue[0]!)}
          onResolve={(resolution) => void resolveConflict(conflictQueue[0]!, resolution)}
        />
      )}
      {/* Hidden while the confirm or Security is open so the phrase
          escape hatch is actually visible - this modal sits at z-[70],
          above both. It returns when they close. */}
      {renderSessionExpired({
        sessionExpired, revalidationExpired, showSignOutConfirm, showSecurity, setSignOutDontRemind, setUnsyncedCount,
        setShowSignOutConfirm,
      })}
      {renderSigningOut({ signingOut, t })}
      {renderSignOutUploading({ signOutUpload, signingOut, t, cancelSignOutUpload })}
      {renderSignOutUnsent({ signOutUpload, setSignOutUpload, setSigningOut, signOut })}
      {renderSignOutConfirm({
        shell, showSignOutConfirm, signOutDontRemind, setSignOutDontRemind, unsyncedCount, unsyncedFiles, sessionExpired,
        revalidationExpired, neverBackedUpNotes, setShowSignOutConfirm, confirmSignOut,
      })}
      {feedItem && feedName && (
        <Suspense fallback={null}>
          <FeedEventModalLazy item={feedItem} feed={feedName} occurrence={feedEvent?.occurrence} onClose={() => setFeedEvent(null)} />
        </Suspense>
      )}
      {renderCalendarModal({
        shell, calendarItems, liveNotes, userSettings, spaceFolderList, foldersUnlocked, calendarDays, calendarDefaults, auth,
        setNoteColor, calendarActions, requestTrash, navigateToNoteByTitle,
      })}
      {renderNoteIconPicker({ settingsDoors, settingsBag, isNoteLocked, mutateSettings, runSync })}
      {renderQuickSwitcher({
        shell, settingsBag, spacesBag, tagRail, quickAddBag, quickSwitcherBag, switcherNotes, spaceScope, otherSpaceNotes, selectionMode, recentItems, isNoteLocked,
        tShell, openInTab, revealNote, handleSelectView, selectBookmarkForEdit, auth, searchInputRef, paletteEntriesRef,
        gatedNoteIds, fileItems, markdownDir, setMarkdownFile, t, setPendingFileScroll, handleNew, handleNewCanvas,
        filesUploadRef, handleNewContact, handleQuickBookmark, handleNewBookmark, clipper, buildNoteMenu, calendar, isMobile,
        foldersUnlocked, handleSelectTag, handleSelectFolder, handleCreateTag, handleCreateFolder, inheritedTags,
        inheritedFolderId, refresh, pendingFocus, requestNoteFocus, helpMenuActions, templates, inSharedSpace, exitSharedSpace, lockReady,
      })}
      {smartViewEditor}
      {vaultReplaceModal}
    </div>
    </SmartViewsContext.Provider>
    </ViewCountsContext.Provider>
    </ViewModeContext.Provider>
    </FormatBarContext.Provider>
    </SpacesContext.Provider>
      {sharedSpaces.joinModalOpen && (
        <Suspense fallback={null}>
          <JoinSharedSpaceModalLazy
            initialLink={sharedSpaces.pendingJoinLink}
            onJoined={sharedSpaces.addJoinedSharedSpace}
            onProGranted={() => void refreshProStatus()}
            onOpenUpgrade={() => {
              sharedSpaces.closeJoinSharedSpace();
              setShowUpgrade({ trigger: 'spaces' });
            }}
            onClose={sharedSpaces.closeJoinSharedSpace}
          />
        </Suspense>
      )}
    </SharedSpacesContext.Provider>
    </PaneBackContext.Provider>
    </LooksContext.Provider>
    </PersonaNamesContext.Provider>
    </PersonaLinksContext.Provider>
    </SignInUseContext.Provider>
    </ReusedLoginsContext.Provider>
    </CommandPaletteContext.Provider>
  );
}
