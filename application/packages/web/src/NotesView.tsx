import { buildPersonaIndex, personasInUse } from './personaLinks';
import { PersonaLinksContext, PersonaNamesContext, createPersonaNames, type PersonaLinks } from './personaLinksContext';
import { derivePersonaTitle, serializePersonaBody } from './personaBody';
import { Suspense, useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo, type CSSProperties } from 'react';
import { useTranslation, Trans } from 'react-i18next';
import { CaretRight, Folder, Fire } from './icons';
import { SpacesContext } from './SpacesContext';
import { useAuth } from './auth';
import type { ParsedTotpUri, SupabaseClient } from '@notes/shared';
import {
  getNote,
  createNote,
  updateNoteFrom,
} from './notesRepo';
import { useTotpDeepLinks } from './useTotpDeepLinks';
import { setAutoLocationWriter } from './autoLocation';
import { LOCATION_KEY, readLocation } from './noteLocation';
import { NeverBackedUpNotice } from './neverBackedUp';
import { resolveNoteLinkMatches } from './noteLinks';
import { parseLinkBody } from './linkBody';
import { folderCounts as computeFolderCounts } from './folders';
import { liveItemIds } from './itemDrag';
import { FolderGroupLabelsContext, FolderNamesContext } from './folderNames';
import { ChipFilterContext } from './chipFilter';
import { SubfoldersSwitchContext } from './ListFilterChips';
import { LooksContext, noteTintVars } from './looks/LookGlyph';
import {
  resolveNoteLook,
} from './itemStyles';
import { type LocalNote } from './db';
import { ConflictModal } from './ConflictModal';
import { type EditorHandle } from './Editor';
import { DemoBanner } from './DemoBanner';
import { AnnouncementBanner } from './AnnouncementBanner';
import { EarlyPriceBanner } from './EarlyPriceBanner';
import { ProStorageUpgradeBanner } from './ProStorageUpgradeBanner';
import { EARLY_PRICE_BANNER_ID, PRO_1GB_UPGRADE_BANNER_ID } from './announcements';
import { MoveBanner } from './MoveBanner';
import { AmbiguousLinkModal } from './AmbiguousLinkModal';
import { type TagInputHandle } from './TagInput';

import {
  alertDefaults,
  toggleHiddenView,
  loadLocalSettings,
  withCredentialChanges,
} from './userSettings';
import { EmptyState, Snackbar } from './ui';
import { type UpgradeTrigger } from './UpgradeModal';
import { PinGateModal } from './ProtectedNoteGate';
import { clearNoteRelock } from './pin';
import { canLockNow, lockAppNow, rememberZen, reopenZen } from './appReLock';
import { clearLastOpen, rememberSelection } from './notesView/listPlace';
import { HoverLabel } from './HoverLabel';
import { useNoteEditing } from './useNoteEditing';
import { useSyncOrchestrator } from './useSyncOrchestrator';
import { useShellAppearance, applyLineSpacing, applyNestedNumbers, applyCheckedTaskStyle } from './theme';
import { setDatePrefs } from './intlFormat';
import { pluginsShown } from './onDeviceAi';
import { setPairHidden } from './dismissedSuggestions';
import { suggestionPairKey } from './relatedLoader';
import { SuggestChips } from './plugins/SuggestChips';
import { PluginSheetHost } from './plugins/PluginSheetHost';
import { addWidget, writeDashboardSetting } from './dashboard/dashboardLayout';
import { MARKDOWN_NOTE_TYPES } from './noteTypes';
import { fromLockedRead } from './settingsSeal';
import { BackRow } from './ui/BackRow';
import { DonationModal } from './DonationModal';
import { MilestoneToast } from './MilestoneToast';
import { RateModal } from './RateModal';
import { SeasonalEffectHost } from './notesView/useThemeBuilder';
import { FormatBarContext } from './formatBarContext';
import { ExportProgressModal } from './ExportProgressModal';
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
import {
  noteSpace,
} from './spaces';
import { ViewModeContext } from './viewMode';
import { SHOW_PHRASE_ONCE_KEY } from './authStorage';
import { trustAwareStorage } from './trustStorage';
import { recordAdminEvent } from './adminEvents';
import { ImageStore } from './imageStore';
import { EmptyTrashModal } from './EmptyTrashModal';
import { DeleteNoteModal } from './DeleteNoteModal';
import { ConfirmModal } from './ConfirmModal';
import { useClipper } from './notesView/useClipper';
import type { BookmarkClip } from './BookmarkItem';
import { AttachmentStore } from './attachmentStore';
import {
  canUncheckAllTasks,
  canDeleteCheckedTasks,
  canSortTasksByStatus,
  sortTasksByStatusInNote,
} from './tasks';
import { useIsMobile, useIsPhoneLayout, useIsTouchDevice } from './useIsMobile';
import { hasOpenOverlay } from './useEscapeToClose';
import { usePhoneNoteTransition } from './usePhoneNoteTransition';
import { FloatingNewMenu, NewButtonDock } from './NewButton';
import { useKeyboardOpen } from './useKeyboardOpen';
import { PullToSyncContext } from './pullToSync';
import { SwipeRowActionsContext } from './swipeRow';
import {
  SIDEBAR_WIDTH_DEFAULT, SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX,
  LIST_WIDTH_DEFAULT, LIST_WIDTH_MIN, LIST_WIDTH_MAX,
  SIDEBAR_VIEWPORT_CAP, LIST_VIEWPORT_CAP,
  EDITOR_DOCK_DEFAULT, EDITOR_DOCK_MIN, EDITOR_DOCK_STORE_MAX, GRID_DOCK_MIN,
  STRIPS_W, DOCK_SIDEBAR_RESERVE, DOCK_GRID_RESERVE,
} from './usePaneResize';
import { useShellLayout } from './notesView/useShellLayout';
import { useMarkdownPillar } from './notesView/useMarkdownPillar';
import { askForRemindersOnce } from './notesView/useReminders';
import { useTabActions } from './notesView/useTabActions';
import { otherSide, useSideHistory, type Side } from './notesView/sideBySide';
import { useSpaceMoves } from './notesView/useSpaceMoves';
import { useDeviceHeartbeat } from './notesView/useDeviceHeartbeat';
import { useBlobStores } from './notesView/useBlobStores';
import { usePhoneAutofill } from './notesView/usePhoneAutofill';
import { useShareCatalog } from './notesView/useShareCatalog';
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
import { useShareInboxHandlers } from './notesView/useShareInboxHandlers';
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
import { useCalendarData } from './notesView/useCalendarData';
import { useFooterStats } from './notesView/useFooterStats';
import { useNoteShortcuts } from './notesView/useNoteShortcuts';
import { useNoteLinks } from './notesView/useNoteLinks';
import { useCheckIn } from './notesView/useCheckIn';
import { useCalendarItems } from './notesView/useCalendarItems';
import { useQuickAdd } from './notesView/useQuickAdd';
import { useTrashActions, useEmptyTrash } from './notesView/useTrashActions';
import { useBackGestures } from './notesView/useBackGestures';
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
import { renderUploadProgress, renderShareApproval, renderImportPrompt, renderClipper, renderImportModal } from './notesView/transferLayer';
import { renderFolderPicker, renderTagPicker, renderCalendarQuestion, renderBulkTrashEmpty, renderBulkTrash, renderArchiveConfirm, renderDuplicateConfirm, renderDeleteChecked, renderTagConfirm } from './notesView/confirmLayer';
import { renderQuickSwitcher } from './notesView/quickSwitcherLayer';
import { useLockGateCore, usePinGateState, useLockGateWrappers } from './notesView/useLockGate';
import { useCredentialExchange } from './notesView/useCredentialExchange';
import { useDisplayNotes } from './notesView/useDisplayNotes';
import { useNoteReveal, useNoteNavigation } from './notesView/useNoteNavigation';
import { useBookmarkContactActions } from './notesView/useBookmarkContactActions';
import { useShellState, useSettingsState } from './notesView/useShellState';
import { useSelectionFocus, useSelectionEffects, useSelectionActions } from './notesView/useSelection';
import { useHandleNew } from './notesView/useHandleNew';
import { useQuickSwitcher } from './notesView/useQuickSwitcher';
import { usePaletteEntries } from './notesView/usePaletteEntries';
import { useHome } from './notesView/useHome';
import type { Authed } from './notesView/shellTypes';

import { isViewShown, type View } from './views';
import { hiddenAtZero, resolveStartView, viewRows } from './viewRows';

// Calendar pane loads on first open (prefetch lives in notesView/useQuickSwitcher.ts).
const CalendarPaneLazy = lazyPart(() => import('./CalendarPane').then((m) => m.default));
// Loaded only while a dead man's switch wipe waits for an answer: no boot cost.
const DmsReturnModalLazy = lazyPart(() => import('./notesView/DmsReturnModal').then((m) => m.DmsReturnModal));
const OwnStoragePausedBannerLazy = lazyPart(() => import('./OwnStoragePausedBanner').then((m) => m.OwnStoragePausedBanner));
// Own storage step 3, S5: a developer build only (decision 8), so a release build has no chunk of it.
const OwnStorageNoReachNoticeLazy = lazyPart(() => import('./OwnStorageNoReachNotice').then((m) => m.OwnStorageNoReachNotice));
// Loaded only while the mass delete guard holds a pull for an answer.
const MassDeleteModalLazy = lazyPart(() => import('./notesView/MassDeleteModal').then((m) => m.MassDeleteModal));
const NoteIconPicker = lazyModal(() => import('./looks/NoteIconPicker').then((m) => m.NoteIconPicker));
const CreateSpaceModalLazy = lazyModal(() => import('./CreateSpaceModal').then((m) => m.CreateSpaceModal));
const SpacePickerModalLazy = lazyModal(() => import('./SpacePickerModal').then((m) => m.SpacePickerModal));
// Loaded only when an event of a subscribed calendar is opened (#619).
const FeedEventModalLazy = lazyModal(() => import('./FeedEventModal').then((m) => m.default));
// The automatic backup pane imports Settings parts (CommandLinePane's Step and
// what it pulls), so its toast and its after-export line load only when shown.
const AutoBackupToastLazy = lazyPart(() => import('./autoBackup/AutomaticPane').then((m) => m.AutoBackupToast));
const AutomaticAfterExportLazy = lazyPart(() => import('./autoBackup/AutomaticPane').then((m) => m.AutomaticAfterExport));
/** Mounts the backup toast only while there is a message, so NotesView itself
 *  never renders again on a backup's progress. */
function AutoBackupToastSlot({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { message, running } = useBackupLive();
  if (!message || running) return null;
  return (
    <Suspense fallback={null}>
      <AutoBackupToastLazy onOpenSettings={onOpenSettings} />
    </Suspense>
  );
}
const ShortcutDesktopBar = lazyPart(() => import('./ShortcutOffer').then((m) => m.ShortcutDesktopBar));

import { NEW_MENU_PICKS } from './notesView/contextMenus';
import {
  DEFAULT_FULL_SCREEN_SCALE,
  readFullScreenScale,
  stepFullScreenScale,
  writeFullScreenScale,
  type FullScreenScale,
} from './fullScreen';
import { COMMAND_PREFIX, CommandPaletteContext } from './commandPalette';
import { keyText } from './shortcutMatch';
import type { TFunction } from 'i18next';
import { CollapsedSidebar } from './CollapsedSidebar';
import { fileItemMediaRef, isPictureFileItem } from './FilesList';
import type { MediaRef } from './mediaRefs';
import {
  deriveDisplayTitle,
  noteLinkName,
  toLocalIso,
  NO_NOTES,
  canSplitNote,
} from './notesViewUtils';
import i18n from './i18n';

import { TrackerFocusLinkContext } from './trackerFocusStore';
import { CheckInUnitsContext } from './checkIn';
import { type JournalTrackerData } from './trackerTypes';
import { BurnShareModal } from './notesView/BurnShareModal';
import { useUpdateAvailable } from './updateAvailable';
import { FullFooter, MiniFooter } from './notesView/AppFooter';
import { useTagActions } from './notesView/useTagActions';
import { useFolderActions } from './notesView/useFolderActions';
import { useFilesUpload } from './notesView/useFilesUpload';
import {
  AboutModal,
  FeedbackModal,
  PasswordGeneratorModal,
} from './notesView/settingsCategories';
import { ProActivationPendingBanner } from './notesView/ProActivationPendingBanner';
import { CryptoPaymentBanner } from './notesView/CryptoPaymentBanner';
import { PhraseNotSavedBanner } from './notesView/PhraseNotSavedBanner';
import { DuplicatesReturnBanner } from './notesView/DuplicatesReturnBanner';
import { ReleaseNoticeBanner } from './notesView/ReleaseNoticeBanner';
import { ReleaseApprovalBanner } from './notesView/ReleaseApprovalBanner';
import { PresenceGateRemovedBanner } from './notesView/PresenceGateRemovedBanner';
import { SnapshotForbiddenBanner } from './notesView/SnapshotForbiddenBanner';
import { StoragePastDueBanner } from './notesView/StoragePastDueBanner';
import { useExports } from './notesView/useExports';
import { useAutoBackupRunner, useBackupLive } from './autoBackup/runner';
import { deviceLabelOf } from './deviceLabels';
import { createContextMenuBuilders } from './notesView/contextMenus';
import { MobileDrawer } from './notesView/MobileDrawer';
import { NoteEditorPane } from './notesView/NoteEditorPane';
import { MAC_DRAG_PROPS } from './macTitlebar';
import TabStrip from './notesView/TabStrip';
import { QuotaExceededBanner } from './notesView/QuotaExceededBanner';
import { isStorageConfigured } from './paddle';
import { SyncErrorBanner } from './notesView/SyncErrorBanner';
import { lazyModal, lazyPart } from './chunkLoad';
import { useTemplates } from './templates/useTemplates';

const TemplateFillModalLazy = lazyModal(() => import('./templates/TemplateFillModal').then((m) => m.TemplateFillModal));
const QrScannerModalLazy = lazyModal(() => import('./QrScannerModal').then((m) => m.QrScannerModal));
const TotpAttachModalLazy = lazyModal(() => import('./TotpAttachModal').then((m) => m.TotpAttachModal));
import { FolderDeleteConfirm } from './notesView/FolderDeleteConfirm';
// Static, never lazy: a test holds the rule and why.
import { MarkdownFilePane } from './markdownFolder/MarkdownFilePane';
import { MarkdownRail } from './markdownFolder/MarkdownRail';
import { MarkdownExplainer, MarkdownPitch } from './markdownFolder/MarkdownExplainer';
import { MarkdownDefaultAppCard } from './markdownFolder/MarkdownDefaultApp';
import { markdownDefaultAppSupported } from './markdownFolder/defaultApp';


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

  const isMobile = useIsMobile();
  const isPhoneLayout = useIsPhoneLayout();
  const touchScreen = useIsTouchDevice();
  const updateAvailable = useUpdateAvailable();
  const keyboardOpen = useKeyboardOpen();
  const mobileTabIndex = isMobile ? -1 : undefined;
  // Shell state, overlays, PIN gate lifecycle, toasts, and view filters (notesView/useShellState.ts)
  const shell = useShellState({
    editorRef: { get current() { return editorRef.current; } },
    flushEditingBodyRef: { get current() { return flushEditingBodyRef.current; } }, t,
    handleSetPinProtected: (...a) => handleSetPinProtected(...a), auth,
    latestNotesForToast: { get current() { return latestNotesForToast.current; } },
  });
  const {
    allNotes, setNotes, personaIndexRef, loadError, setLoadError, selectedId, setSelectedId, latestSelectedIdRef, linkTargetRef,
    openItemsInTabs, mobileTabsOpen, setMobileTabsOpen, setQuickSwitcherInTab, snapshotForbidden,
    setSnapshotForbidden, snapshotBannerDismissed, setSnapshotBannerDismissed, proActivationPending, setProActivationPending,
    search, setSearch, setShowStats, showGraph, showAbout, setShowAbout, showFeedback, setShowFeedback, showRate, setShowRate,
    showSyncOptions, setShowSyncOptions, setShowAppearance, showSecurity, setShowSecurity, showUpgrade, setShowUpgrade,
    exportProgress, setExportProgress, dmsWipe, tombstoneHold, refusedDelete, showNoteOptions, setShowNoteOptions,
    noteOptionsButtonRef, removeProtectionFor, setRemoveProtectionFor, requestRemoveProtection, setHistoryForNoteId,
    setPinUnlockVersion, markUnlocked, lockNote, unlockNote, gateCopy, feedEvent, setFeedEvent, calendarModal,
    setImportExportModal, showShareMenu, setShowShareMenu, showSettings, setShowSettings, generatorMode, setGeneratorMode,
    scanningTotp, setScanningTotp, pendingTotpAttach, setPendingTotpAttach, totpQrFileInputRef, syncPaused, unsyncedLocal,
    settingsSolo, settingsCategory, setSettingsCategory, setSettingsRow, openSyncVerify, importToast,
    setImportToast, noteOverLimit, flashToast, burnTarget, setBurnTarget, burnError, view, setView, selectedTag,
    setSelectedTag, selectedFolder, setSelectedFolder, toast, setToast,
    donationReason, setDonationReason, drawerOpen, setDrawerOpen,
  } = shell;
  // Sign-out state (notesView/useSignOut.tsx)
  const {
    showSignOutConfirm, setShowSignOutConfirm, signingOut, setSigningOut, signOutUpload, setSignOutUpload, signOutUploadAbort,
    signOutDontRemind, setSignOutDontRemind, unsyncedCount, setUnsyncedCount, unsyncedFiles, setUnsyncedFiles, neverBackedUpNotes,
    setNeverBackedUpNotes,
  } = useSignOutState();
  // Settings hydration, section-locked notes, tag sort, and list preferences (notesView/useShellState.ts)
  const settingsBag = useSettingsState({ shell, auth, mutateSettings: (...a) => mutateSettings(...a), isNoteLocked: (...a) => isNoteLocked(...a) });
  const { userSettings, setUserSettings, shutViews, notes, latestNotesForToast, listPrefs } = settingsBag;

  // Core PIN lock gate and search index feed (notesView/useLockGate.ts)
  const { isNoteLocked, isItemProtected, isNoteLockedRef, graphIsNoteLocked, historyNote, gatedIdsKey, searchIndexVersion } = useLockGateCore({
    shell, settingsBag,
  });

  // Link, related and meaning indexes (notesView/useNoteIndexes.ts)
  const { liveLinkNotes, linkIndex, fileUses, pluginRequest, relatedIndexVersion } = useNoteIndexes({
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
    markdownDelete, setMarkdownDelete,
    markdownDeleteMany, setMarkdownDeleteMany,
    handleImportMarkdown, handleImportMarkdownMany,
    handleMarkdownDelete, handleMarkdownDeleteMany,
    markdownTags, markdownRestore,
  } = useMarkdownPillar({
    view,
    setView,
    openMarkdownView: () => void handleSelectView('markdown'),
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
  // Full-screen reading/presenting mode (free, desktop; GitHub #911).
  // Never persisted across reloads, like Zen; its text scale is remembered per device.
  const [fullScreenMode, setFullScreenMode] = useState(false);
  const [fullScreenScale, setFullScreenScale] = useState<FullScreenScale>(readFullScreenScale);
  const stepFullScreen = useCallback((direction: 1 | -1) => {
    setFullScreenScale((prev) => {
      const next = stepFullScreenScale(prev, direction);
      writeFullScreenScale(next);
      return next;
    });
  }, []);
  const resetFullScreenScale = useCallback(() => {
    setFullScreenScale(DEFAULT_FULL_SCREEN_SCALE);
    writeFullScreenScale(DEFAULT_FULL_SCREEN_SCALE);
  }, []);
  // Demo conversion banner, dismissable for the session. Owned here rather
  // than in App because it is the first child of this component's h-dvh flex
  // column, so the shell below has to reflow when it closes.
  // Persistent chrome sits in the flow, never floating.
  const [demoBannerDismissed, setDemoBannerDismissed] = useState(false);
  // Hidden on a local dev server: the bar takes a row from every layout under
  // test, and the "Not saved" status still says the demo holds nothing.
  const devHost = typeof location !== 'undefined' && (location.hostname === 'localhost' || location.hostname === '127.0.0.1');
  const showDemoBanner = isDemoMode() && !demoBannerDismissed && !devHost;
  // Formatting toolbar visibility while in Zen. Separate from the persisted
  // `toolbarVisible` so entering Zen starts with a clean surface and the
  // in-Zen markdown toggle flips it without touching the normal pref.
  const [zenToolbar, setZenToolbar] = useState(false);
  // The public demo unlocks every client-side Pro gate so visitors can
  // try the whole app before signing up; the Pro rocket badges stay as
  // teasers because they key off isPro. See proUnlocked() in demo.ts.
  const zenUnlocked = proUnlocked(auth.isPro);
  const foldersUnlocked = proUnlocked(auth.isPro);
  // Spaces (notesView/useSpacesState.ts)
  const spacesBag = useSpacesState({ foldersUnlocked, userSettings, t });
  const {
    spacesOn, setActiveSpace, liveSpaces, liveIds, spaceName, viewSpace, filterSpace, activeSpace, spaceOfFolder, storedSpaces,
    spaceFolderList, importTarget,
  } = spacesBag;
  // Tease zen mode behind the upgrade modal: when the modal opens with
  // trigger='zen', temporarily activate zen so the user sees the clean
  // writing surface through the semi-transparent backdrop.
  useEffect(() => {
    if (showUpgrade?.trigger === 'zen' && !auth.isPro) setZenMode(true);
  }, [showUpgrade, auth.isPro]);
  // Listen for the "still not Pro after 18s of polling" signal from
  // auth.tsx::refreshProStatus. See gap #23.
  useEffect(() => {
    const onPending = () => setProActivationPending(true);
    window.addEventListener('privacynotes:pro-activation-pending', onPending);
    return () => {
      window.removeEventListener('privacynotes:pro-activation-pending', onPending);
    };
  }, []);
  // If Pro flips to true after the banner showed (e.g. webhook lands
  // late), clear the banner automatically.
  useEffect(() => {
    if (auth.status === 'authenticated' && auth.isPro && proActivationPending) {
      setProActivationPending(false);
    }
  }, [auth, proActivationPending]);
  // Auto-clear snapshotForbidden when Pro is restored. See gap #41.
  useEffect(() => {
    if (auth.status === 'authenticated' && auth.isPro) {
      setSnapshotForbidden(false);
      setSnapshotBannerDismissed(false);
    }
  }, [auth]);

  // Inline "+ Create Tag" flow: the button swaps to an input field in
  // place, user types a tag name, Enter creates a new pre-tagged note
  // so the tag materializes in the sidebar immediately. Escape cancels.
  // No new storage concept - tags are still just strings on notes.
  const [creatingTag, setCreatingTag] = useState(false);
  const [newTagDraft, setNewTagDraft] = useState('');

  const { toggle: toggleTheme, setColorTheme, spellcheck, invisibles, setInvisibles } = useShellAppearance();
  const ctxMenu = useContextMenu();
  // The full New menu, opened from the right-click menu's New row at the
  // point that menu stands. The ref reads the menu's place at the click: the
  // row was built in an earlier render.
  const [newMenuAt, setNewMenuAt] = useState<{ x: number; y: number; beside?: DOMRect } | null>(null);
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
  const { setPendingFileScroll, setPendingHeading, setSearchJumpNudge } = useEditorJumps({
    shell, editorRef, t, notes, isNoteLockedRef, gatedIdsKey,
  });
  // Editor pane state (notesView/useEditorPaneState.ts)
  const paneState = useEditorPaneState({ latestSelectedIdRef, editorRef, isMobile, keyboardOpen, touchScreen });
  const {
    setEditorFocused, refocusAfterRemountRef, caretInOpenEditor, titleFocused, setTitleFocused, quickActionsTier, headerCompact,
    headerShowCalendar, bodyOverflows, setNoteScroller, stickyTagRows, toolbarVisible, toggleToolbar, mobileEditing,
    mobileKeyboard, softKeyboardUp, pendingFocus, taskInputRef,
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
  const { freshVaultSessionRef, firstSyncDone, localReadDone, handleDbReload } = useVaultLoad({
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
  const { createSpaceOpen, setCreateSpaceOpen, spacesContextValue } = useSpaceActions({
    shell, spacesBag, auth, mutateSettings, userSettings, t, openSettingsDoor,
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
    openImageSettings, openCalendarSettings, openNoteColorSettings, openDevices, openOnDeviceAiSettings, openGraphWorkspace,
    noteIconId, setNoteIconId, pickNoteIcon, formatBarContext, formatBarBoard, importOffer,
  } = settingsDoors;

  const {
    exportSingleMarkdown,
    exportSingleHtml,
    exportSingleImage,
    exportSingleDocx,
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
    notes: () => allNotes,
    loaded: () => localReadDone && !loadError,
    encryptionKey: () => auth.encryptionKey,
    pubkey: () => auth.pubkey,
    imageStore: () => imageStoreRef.current,
    attachmentStore: () => attachmentStoreRef.current,
    settings: () => userSettings,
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
    templateNotes, liveNotes, tagScope, allLiveNotes, activeNotes, switcherNotes, openTabs, spaceTabs, listedNotes, datedLists,
    archivedNotes, allViewNotes, trashedNotes, bookmarkKeys,
  } = noteLists;

  // Once per app open (notesView/useAppOpenChecks.ts)
  useAppOpenChecks({
    shell, settingsBag, patchLocal: (...a) => patchLocal(...a), scheduleSync: (...a) => scheduleSync(...a), auth,
    mutateSettings,
  });

  // List counts (notesView/useListCounts.ts)
  const {
    starredCount, plainNotesCount, allTasks, openTaskCount, taskDraft, setTaskDraft, editorRevision, setEditorRevision,
    editorModeOverrides, setEditorModeOverrides,
  } = useListCounts({ listedNotes, userSettings, isNoteLocked, gatedIdsKey });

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
  } = useTagActions({
    activeNotes,
    liveNotes: allLiveNotes,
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
    noteLists, userSettings, isNoteLocked, gatedIdsKey,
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
  const storageSizes = useStorageSizes({ shell, spacesBag, listedNotes, ownFilesHere, isNoteLocked, shutViews, viewQuota, ownSeen });
  const { rawFileItems, setStorageSizeScanTick, fileItems, displayStorageUsedBytes, footerStorage, absentBlobs } = storageSizes;
  /**
   * One count per pillar row, for the two surfaces that draw those rows.
   *
   * They used to take nine count props each, listed again at each call site,
   * so adding a pillar meant four edits before its number appeared anywhere.
   * Markdown is deliberately absent when no folder is open: the row then shows
   * no count at all, where a 0 would read as an empty folder.
   */
  const viewCounts = useMemo<Partial<Record<View, number>>>(() => ({
    starred: starredCount,
    archive: archivedNotes.length,
    all: plainNotesCount,
    tasks: openTaskCount,
    vault: vaultCount,
    files: fileItems.length,
    journal: journalCount,
    contacts: contactsCount,
    drawings: drawingsCount,
    bookmarks: bookmarksCount,
    markdown: markdownDir?.entries.length,
  }), [starredCount, archivedNotes.length, plainNotesCount, openTaskCount, vaultCount, fileItems.length,
       journalCount, contactsCount, drawingsCount, bookmarksCount, markdownDir]);

  // Storage reads (notesView/useStorageUsage.ts)
  useStorageReads({
    shell, storageQuota, storageSizes, ownSeen, auth, supabase, quotaRef,
    viewQuotaRef: { get current() { return viewQuotaRef.current; } },
  });

  // Tag rail (notesView/useTagRail.ts)
  const tagRail = useTagRail({ shell, settingsBag, spacesBag, noteLists, graphIsNoteLocked, gatedIdsKey, allTasks, rawFileItems });
  const { tagCounts, railNotes, railTagSet } = tagRail;

  // List scope (notesView/useListScope.ts)
  const scopeBag = useListScope({ shell, userSettings, graphIsNoteLocked, gatedIdsKey, listedNotes, showTextless, isNoteLocked, railTagSet });
  const { hiddenTypesInAll, inScope } = scopeBag;
  // Tracker focus (notesView/useTrackerFocusList.tsx)
  const focusList = useTrackerFocusList({
    shell, settingsBag, scopeBag, isNoteLocked, t, gatedIdsKey, listedNotes,
    handleSelectView: (...a) => handleSelectView(...a),
  });
  const { listFocus } = focusList;
  // Display notes and scoped pillar feeds (notesView/useDisplayNotes.ts)
  const displayState = useDisplayNotes({
    shell, settingsBag, spacesBag, noteLists, scopeBag, focusList, gatedIdsKey, searchIndexVersion, t, allTasks, markdownDir,
    setMarkdownFilterSeed, setMarkdownDirFilter, setMarkdownTagFilter,
    handleSelectView: (...a) => handleSelectView(...a), fileItems, isNoteLocked,
  });
  const { folderNames, folderGroupLabels, displayNotes, scopedFileItems, taskContainingNotes } = displayState;

  // Mirror displayNotes into a ref so the multi-select callbacks
  // (declared above) can read the current filtered list without
  // capturing it in their useCallback deps.
  useEffect(() => {
    displayNotesRef.current =
      view === 'tasks' ? taskContainingNotes : displayNotes;
  }, [displayNotes, view, taskContainingNotes]);

  // Own storage size for the Files view (notesView/useOwnStorage.ts)
  useOwnStorageSize({ ownFilesHere, view, setOwnFilesBytes, auth, ownSeen, scopedFileItems });

  // List layout (notesView/useListLayout.ts)
  const { viewMode, setViewMode, viewModeCtx, effectiveViewMode, gridMode } = useListLayout({
    settingsBag, mutateSettings, view,
  });

  // List scope, auto-select, keep-my-place, and browser-style tab follow (notesView/useSelection.ts)
  const { listScope, closedScopeRef, placeScope, lastOpenRef, tabFollowRef } = useSelectionEffects({
    shell, noteLists, scopeBag, displayState, filterSpace, spaceOfFolder, notes, listFocus, gridMode, refresh, runSync,
    discardIfEmpty: (...a) => discardIfEmpty(...a),
  });
  // Draft discard, editor close, new-item inheritance, and selection handlers (notesView/useSelection.ts)
  const {
    discardIfEmpty, discardLeftDraft, handleCloseEditor, inheritedFolderId, spaceFolderForNew, inheritedTags,
    handleSelectNote, handleSelectTag, handleSelectView, selectBookmarkForEdit,
  } = useSelectionActions({
    shell, settingsBag, spacesBag, openTabs, editorRef, tabsShown, tabFollowRef, refresh, runSync, setPendingFileScroll,
    setSearchJumpNudge, flushEditingBodyRef, setZenMode, setNotesListCollapsed, handleCreateFolder: (...a) => handleCreateFolder(...a),
  });
  // Showing, stepping and closing tabs (notesView/useTabActions.ts).
  const { showTab, openInTab, stepTab, closeTab, closeAllTabs, closeTabs } = useTabActions({
    view,
    setView,
    selectedId,
    openTabs: spaceTabs,
    selectBookmarkForEdit,
    discardIfEmpty,
    refresh,
    runSync,
    onCloseLast: () => {
      tabFollowRef.current = null;
      closedScopeRef.current = listScope;
      if (placeScope !== null) rememberSelection(placeScope, null);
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

  // Pop the Security → Phrase tab once for new OAuth users so they
  // see their recovery phrase and can write it down. The flag is set
  // by hydrateFromOAuthSession in auth.tsx on first OAuth signup.
  // We previously suppressed this reveal as "too confusing," but that
  // reasoning assumed the server could re-derive the phrase if the
  // user lost their device. Post oauth-zk-fix the phrase is the only
  // way back - surfacing it once on signup is the right trade.
  useEffect(() => {
    let flag: string | null = null;
    try {
      // The flag is written through the trust-aware storage, so it is read
      // back through the same store: on an untrusted device it sits in
      // sessionStorage, where a localStorage read never finds it.
      flag = trustAwareStorage.getItem(SHOW_PHRASE_ONCE_KEY);
    } catch {
      /* ignore */
    }
    if (flag === '1') {
      try {
        trustAwareStorage.removeItem(SHOW_PHRASE_ONCE_KEY);
      } catch {
        /* ignore */
      }
      setShowSecurity({ tab: 'phrase' });
    }
  }, []);

  // The open item (notesView/useOpenItem.ts)
  const {
    selected, navigateList, bookmarkFocusSignal, setBookmarkFocusSignal, paneOccupied, tabStripShown, tabsPane,
  } = useOpenItem({ shell, settingsBag, noteLists, displayState, handleSelectNote, markdownFile, tabsShown, gridMode });

  // Side by side (notesView/useSideBySide.ts)
  const sidePane = useSideBySide({
    shell, noteLists, tabsShown, isMobile, selected, notes, editorRevision,
    editingBodyRef: { get current() { return editingBodyRef.current; } }, sideEditorRef, sideDrawingFlushRef,
    selectBookmarkForEdit,
  });
  const {
    setEditorAreaEl, lastFocusRef, sideRoom, sideView, sideNote, sideNoteId, paired, focusAt, leftRevision, rightRevision,
    idlePaneRefs, offersSideBySide, openSideBySide, focusSide, closeSide,
  } = sidePane;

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
    chromeHidden, footerVisible, canFullScreen, flushBeforeFullScreenRef, exitFullScreen, toggleFullScreen, phoneBarRef,
    barOver, barAway, noteJump, setNewSlot, setSideNewSlot, selectedEditorMode, setHeaderRow,
  } = editorChrome;

  // Calendar data (notesView/useCalendarData.ts)
  const {
    journalEntries, calendar, openOccurrence, calendarFeeds, feedsControl, calendarDays, todayCount, railCounts,
  } = useCalendarData({
    shell, settingsBag, spacesBag, isNoteLocked, gatedIdsKey, handleSelectView, selected, supabase, mutateSettings, t, auth,
    viewCounts,
  });

  // Footer stats (notesView/useFooterStats.ts)
  const { footerStats } = useFooterStats({
    displayState, view, markdownTags, markdownDir, t, gatedNoteIds, listPrefs, isNoteLocked, todayCount, listedNotes,
    gatedIdsKey,
  });


  // Note reveal and template opener (notesView/useNoteNavigation.ts)
  const { openTemplate, revealNote } = useNoteReveal({ shell, spacesBag, openTabs, tabFollowRef, isNoteLocked, inScope, t });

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

  // Doors to Storage usage and Statistics (notesView/useSettingsDoors.ts)
  const { openStorageUsage, openStatistics, showTrackerEntries, showTrackerInCalendar, focusFromPanel } = useStatisticsDoors({
    shell, handleSelectView,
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

  // Item creation and fresh-tab creation (notesView/useHandleNew.ts)
  const { handleNew, handleNewTab } = useHandleNew({
    shell, settingsBag, paneState, auth, t, isNoteLocked, openTabs, tabFollowRef, discardIfEmpty, inheritedFolderId,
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
    setImportToast,
    // `mergeImportedFolders` and `createImportFolder` are declared below
    // (useFolderActions). The arrows only RUN on a drop, long after this
    // render assigns them.
    onImportFolders: (folders, rootParent) => mergeImportedFolders(folders, undefined, rootParent),
    onUndoImportFolders: (ids) => undoImportedFolders(ids),
    // The Import window's default "Add to": outside Personal, a folder named
    // after the source, so the notes stay in that space.
    importDestination: () =>
      importTarget?.openSpace && importTarget.openSpace !== 'personal'
        ? () => createImportFolder(t('importExport:sourceLabel.markdownFolder'), importTarget.openSpace!)?.id ?? null
        : null,
    onBlobsRestored: handleBlobsRestored,
    inheritFilters: () => ({ tags: inheritedTags(), folderId: inheritedFolderId() }),
  });

  // Share catalog (notesView/useShareCatalog.ts)
  const { shareTaskListOptions, shareFolderOptions } = useShareCatalog({
    settingsBag, allNotes, foldersUnlocked, firstSyncDone,
  });

  // Phone autofill (notesView/usePhoneAutofill.ts)
  usePhoneAutofill({ allNotes, auth, refresh, runSync, firstSyncDone });

  // Share inbox (notesView/useShareInboxHandlers.ts)
  useShareInboxHandlers({
    shell, storageQuota, foldersUnlocked, userSettings, spaceFolderForNew, isNoteLocked, refresh, runSync, auth, clipper, t,
    imageStoreRef, attachmentStoreRef, handleAttachFromFiles, firstSyncDone, revealNote, selectBookmarkForEdit,
  });

  // Check-in (notesView/useCheckIn.ts)
  const checkInBag = useCheckIn({
    shell, settingsBag, noteLists, handleTrackersChange: (...a) => handleTrackersChange(...a), spaceFolderForNew, refresh,
    isNoteLocked, activeSpace, handleTrackersPatch: (...a) => handleTrackersPatch(...a),
    openJournalEntry: (...a) => openJournalEntry(...a), createJournalEntryFor: (...a) => createJournalEntryFor(...a),
    clearSelection: (...a) => clearSelection(...a), handleSelectView,
  });
  const { saveWeekReflection, checkInNotesRef, openTrackerSettings } = checkInBag;

  // Calendar items (notesView/useCalendarItems.ts)
  const calendarItems = useCalendarItems({
    shell, spacesBag, spaceFolderForNew, checkInNotesRef, isNoteLocked, templates, pendingFocus, userSettings, refresh,
    liveNotes, revealNote, handleSelectNote, patchLocal: (...a) => patchLocal(...a), scheduleSync: (...a) => scheduleSync(...a),
    inheritedFolderId, inheritedTags, setNoteColor: (...a) => setNoteColor(...a), calendar,
  });
  const {
    openJournalEntry, createJournalEntryFor, setJournalDate, setNoteDate, setNotePriority, inspectCalendarItem,
    openCalendarCreate, openCalendarItem,
  } = calendarItems;

  // Quick add (notesView/useQuickAdd.ts)
  const quickAddBag = useQuickAdd({
    shell, spacesBag, userSettings, handleCreateFolder: (...a) => handleCreateFolder(...a), inheritedFolderId, inheritedTags,
    auth, getCalendarDefaults: () => calendarDefaults, templates, refresh, pendingFocus, calendar, revealNote,
    setQuickAddAt: (...a) => setQuickAddAt(...a), setQuickSwitcherQuery: (...a) => setQuickSwitcherQuery(...a),
    setQuickSwitcherMount: (...a) => setQuickSwitcherMount(...a), editorRef, isNoteLocked,
    applyTaskRewrite: (...a) => applyTaskRewrite(...a), t, scheduleSync: (...a) => scheduleSync(...a),
  });
  const { openQuickAdd, formatQuickTask } = quickAddBag;


  /**
   * Flip one view's membership in a hidden list, for BOTH surfaces that
   * offer it: the rail's own menus and the Sidebar table in Appearance.
   *
   * Switching off the view you are standing in also leaves it, for All.
   * A hidden row still draws while it IS the open view (see isViewShown),
   * so without this a deliberate hide answers with a box that ticks off
   * beside a row that stays put, and the control reads as broken - which
   * is how it was reported for Bookmarks. The exemption itself stays: it
   * exists for the views the app opens by itself (an upload opens Files,
   * a search hit opens its pillar), where the user chose no such thing.
   * Unhiding is left alone, so ticking the open view back on does not
   * throw the user out of it.
   * Hiding the open view bounces to home, an app-opened view stays put.
   */
  function handleToggleHiddenView(field: 'hiddenViews' | 'hiddenInAll', key: View) {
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
  const { handleTrash, handleRestore, handlePermanentlyDelete } = useTrashActions({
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
    selectAllVisible,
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
  } = useMultiSelect({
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
    folderDeleteConfirm,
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
  } = useFolderActions({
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
  useBackGestures({
    shell, ctxMenu, selectionMode, clearSelection, fullScreenMode, setFullScreenMode, zenMode, setZenMode,
    userSettings, handleSelectView,
    requestAnimatedClose: (...a) => requestAnimatedClose(...a),
  });

  // Ref on the sidebar search input so the ⌘K / ⌘F shortcut can focus it
  // regardless of where focus currently lives.
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  /** Empty the entire trash. */
  const [showEmptyTrashModal, setShowEmptyTrashModal] = useState(false);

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
  const { handleEmptyTrash, confirmEmptyTrash } = useEmptyTrash({
    shell, trashedNotes, setShowEmptyTrashModal, shutViews, requestPinGate, refresh, imageStoreRef, attachmentStoreRef, runSync,
    refreshStorage,
  });

  // Task actions (notesView/useTaskActions.ts)
  const taskActions = useTaskActions({
    shell, editorRef, isNoteLocked, userSettings, t, refresh, patchLocal: (...a) => patchLocal(...a),
    isEditorStale: (...a) => isEditorStale(...a), resetEditorBody: (...a) => resetEditorBody(...a),
    editingBodyRef: { get current() { return editingBodyRef.current; } }, setEditorRevision,
    scheduleSync: (...a) => scheduleSync(...a), withFreshestBody: (...a) => withFreshestBody(...a), setDeleteCheckedPending,
    formatQuickTask, listedNotes, spaceFolderForNew,
  });
  const { handleUncheckAllTasks, applyTaskRewrite, handleDeleteCheckedTasks } = taskActions;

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
    handleSetLocked, handleSetPinProtected, handleDuplicate, openTranslate, handleSplitNote, undoSplit, handleToggleStar,
    handleToggleArchive, requestBulkArchive, duplicatePending, setDuplicatePending, requestBulkDuplicate, handleBurnShare,
  } = useNoteActions({
    shell, settingsBag, refresh, scheduleSync: (...a) => scheduleSync(...a), isNoteLocked, editorRef,
    withFreshestBody: (...a) => withFreshestBody(...a), liveNotes, isEditorStale: (...a) => isEditorStale(...a), t,
    applyTaskRewrite, askOrArchive, displayNotes, closedScopeRef, listScope, selectedIds, selectionAllArchived,
    handleBulkArchive, handleBulkDuplicate,
  });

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
    open: (side, id) => {
      const n = notes.find((x) => x.id === id);
      if (!n || n.trashed === 1) return false;
      if (sideView && sideView.pair[otherSide(side)] === id) return false;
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
      if (filterSpace) {
        const target = noteSpace(n, spaceOfFolder);
        if (target !== filterSpace) {
          setActiveSpace(target);
          flashToast(t('shell:spaces.switchedToSpace', { space: spaceName(target) }));
        }
      }
      linkTargetRef.current = n.id;
      void selectBookmarkForEdit(n.id);
      return true;
    },
    canOpen: canOpenHistoryItem,
  });

  // Quick switcher state, Ninja host/help registration, and chunk prefetch (notesView/useQuickSwitcher.ts)
  const quickSwitcherBag = useQuickSwitcher({ shell, refresh, t });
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
    tabCount: spaceTabs.tabs.length,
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
      if (!selectedId || !spaceTabs.tabIds.has(selectedId)) return false;
      closeTab(selectedId);
      return true;
    },
    stepTab,
    searchInputRef,
    setSidebarCollapsed: chooseSidebarCollapsed,
    // The sections in the order the sidebar shows them.
    goToSection: (n) => {
      const rows = viewRows(t)
        .map((r) => r.key)
        .filter((v) => (v === 'home' || isViewShown(v, userSettings.hiddenViews, view)) && !hiddenAtZero(v, railCounts[v], view));
      const target = rows[n - 1];
      if (target) void handleSelectView(target);
    },
    switchSpace: () => {
      if (!foldersUnlocked) return setShowUpgrade({ trigger: 'spaces' });
      if (!spacesOn) return;
      const idx = viewSpace === 'all' ? -1 : liveSpaces.findIndex((s) => s.id === viewSpace);
      const next = liveSpaces[(idx + 1) % liveSpaces.length]!.id;
      setActiveSpace(next);
      flashToast(t('shell:spaces.switchedToSpace', { space: spaceName(next) }));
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
  });

  // The view rows take a translator bound to the shell catalog (viewRows.ts).
  const tShell = ((key: string) => t(`shell:${key}`)) as unknown as TFunction;

  // Command palette entries, Ninja doors, and palette context (notesView/usePaletteEntries.tsx)
  const { paletteEntriesRef, paletteContext } = usePaletteEntries({
    shell, spacesBag, noteLists, displayState, quickSwitcherBag, palette, t, tShell, railCounts, handleSelectView, auth,
    isNoteLocked, handleLockClick, selected, runSync, handleEmptyTrash, selectionMode, handleSelectNote, templates,
    searchInputRef, userSettings, hiddenTypesInAll, openGraphWorkspace, openCalendarItem, openTrackerSettings,
    buildNewList: (...a) => buildNewList(...a), getHomePool: () => homePool,
  });

  // --- Right-click context menu builders ------------------------------
  // Kept together so the menu concept stays inspectable in one place.
  // Icons live in ./icons.tsx (no emoji per house rules).

  /** Global / background menu. Fires on right-click anywhere in the app
   *  chrome that isn't an editable surface or a list row. */
  /** Add one tag to the named items, then say how many got it (when toasting). */
  function applyTagTo(ids: string[], tag: string, showToast = true) {
    void handleAddTagTo(ids, tag).then((count) => {
      if (!showToast || count <= 0) return;
      setImportToast(t('toast.addedTag', { tag, count }));
      window.setTimeout(() => setImportToast(null), 3000);
    });
  }
  function removeTagFrom(ids: string[], tag: string, showToast = true) {
    void handleRemoveTagFrom(ids, tag).then(({ count }) => {
      if (!showToast || count <= 0) return;
      setImportToast(t('shell:selectionToolbar.removedTag', { tag, count }));
      window.setTimeout(() => setImportToast(null), 3000);
    });
  }
  const openBulkTagPicker = () => {
    const ids = Array.from(selectedIds);
    if (ids.length > 0) setTagPickerFor(ids);
  };
  /** A list item dropped on a sidebar tag row: the tag picker's add and
   *  message, for the live items among the ids the drag carried. */
  function dropOnTag(ids: string[], tag: string) {
    const live = liveItemIds(ids, activeNotes);
    if (live.length > 0) applyTagTo(live, tag);
  }

  // PIN-gated export, share, conflict, and bookmark wrappers (notesView/useLockGate.ts)
  const {
    behindGate, latestNotesRef, withFreshestBody, gatedExports, gatedExportAll, gateTransferExport, freshEncryptedBackup,
    freshEncryptedFullBackup, conflictShownTo, openBookmark,
  } = useLockGateWrappers({
    isNoteLocked, requestPinGate, notes, selectedId, editorRef, drawingFlushRef, sideNoteId, sideEditorRef, sideDrawingFlushRef,
    editingBodyRef: { get current() { return editingBodyRef.current; } }, exportSingleMarkdown, exportSingleHtml,
    exportSingleImage, exportSingleDocx, printNote, handleBurnShare, exportDrawing, exportCanvas, exportDoodle, exportAllMarkdownZip,
    isItemProtected, exportAllHtmlZip, exportAllDocxZip, exportAllJson, exportVault, exportVaultCxf, exportVaultCxp, exportBookmarks,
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
    selectBookmarkForEdit, runSync, behindGate,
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
    handleToggleHiddenView, ctxMenu, markdownEntry, auth,
  });

  const shellPanesRef = useRef<HTMLDivElement | null>(null);
  const listPaneRef = useRef<HTMLElement | null>(null);
  const listScrimRef = useRef<HTMLDivElement | null>(null);
  const editorPaneRef = useRef<HTMLElement | null>(null);
  const setEditorMainRef = useCallback((el: HTMLElement | null) => {
    editorPaneRef.current = el;
    setEditorAreaEl(el);
  }, [setEditorAreaEl]);
  const { requestAnimatedClose } = usePhoneNoteTransition({
    enabled: isPhoneLayout && !listHidden,
    paneOccupied,
    localReadDone,
    blocked: drawerOpen || showSettings,
    isBlocked: () => hasOpenOverlay() || !!ctxMenuStateRef.current,
    canPredictiveBack: () => !selectionMode && !fullScreenMode && !zenMode && !!selectedId,
    onCloseImmediate: () => {
      if (view === 'markdown' && markdownFile) {
        setMarkdownFile(null);
        return;
      }
      void handleCloseEditor();
    },
    shellRef: shellPanesRef,
    listRef: listPaneRef,
    scrimRef: listScrimRef,
    editorRef: editorPaneRef,
  });
  const phoneCloseEditor = useCallback(async () => {
    if (isPhoneLayout && !listHidden) {
      requestAnimatedClose();
      return;
    }
    await handleCloseEditor();
  }, [isPhoneLayout, listHidden, requestAnimatedClose, handleCloseEditor]);


  // Title long-press and history (notesView/useEditorChrome.ts)
  const { titleLongPress, handleHistory } = useHeaderHistory({ editorRef });

  const {
    handleTitleChange,
    handleTitleFocus,
    handleTitleBlur,
    handleBodyChange,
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
    attachmentStoreRef, isNoteLocked,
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

  const handleAttachTotpExisting = useCallback(
    async (noteId: string, scanned: ParsedTotpUri) => {
      const target = latestNotesRef.current.find((n) => n.id === noteId) ?? await getNote(noteId);
      if (!target) return;
      behindGate(target, async () => {
        const [{ parseLoginBody, serializeLoginBody }, { keepCurrentText }, fresh] = await Promise.all([
          import('./loginBody'),
          import('./replacedCopies'),
          getNote(noteId),
        ]);
        if (!fresh) return;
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
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [refresh, revealNote, scheduleSync, flashToast, t, recordEdit],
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
      const created = await createNote(title, body, [], false, 'login', spaceFolderForNew());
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
  const spaceOfFolderRef = useRef(spaceOfFolder);
  spaceOfFolderRef.current = spaceOfFolder;
  const storedSpacesRef = useRef(storedSpaces);
  storedSpacesRef.current = storedSpaces;

  // Desktop bridge host (notesView/useBridgeHost.ts)
  const bridgeBag = useBridgeHost({
    shell, sideNoteId, auth, localReadDone, scheduleSync, recordEdit, mutateFolders, lastRefreshedNotesRef, refresh,
    editingBodyRef, flushEditingBodyRef, imageStoreRef, userSettings,
  });

  // Health sync (notesView/useHealthSync.ts)
  const { viewQuotaRef, healthSyncActions } = useHealthSync({
    checkInBag, viewQuota, refresh, patchLocal, scheduleSync, auth, healthMountedRef, userSettingsRef, selectedIdRef,
    storedSpacesRef, openStatistics, selectedId,
  });

  // The tag and folder suggestions of Smart connections in a note's tag row.
  const notesById = useMemo(() => new Map(allNotes.map((n) => [n.id, n])), [allNotes]);
  const suggestChipsFor = useCallback(
    (note: LocalNote) => (
      <SuggestChips
        note={note}
        notesById={notesById}
        folders={userSettings.folders}
        foldersUnlocked={foldersUnlocked}
        onAddTag={(tag) => void handleTagsChange(note.id, [...note.tags, tag])}
        onMove={(folderId) => void handleMoveNotesToFolder([note.id], folderId)}
      />
    ),
    [notesById, userSettings.folders, foldersUnlocked, handleTagsChange, handleMoveNotesToFolder],
  );

  const graphNotes = useMemo(
    () => (showGraph
      ? notes
          .filter((n) => n.type !== 'template')
          .map((n) => {
            const live = editingBodyRef.current.get(n.id);
            return live !== undefined && live !== n.body ? { ...n, body: live } : n;
          })
      : NO_NOTES),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- editingBodyRef is a stable ref initialized above.
    [showGraph, notes],
  );

  // "Automatically add my location" (autoLocation.ts) writes a new item's
  // place through the same merge as the chip, so the chip shows at once, and
  // never over a place set while the phone was still reading.
  useEffect(() => {
    setAutoLocationWriter(async (id, place) => {
      const row = await getNote(id);
      if (!row || readLocation(row.trackers as Record<string, unknown> | undefined)) return false;
      return handleTrackersPatch(id, { [LOCATION_KEY]: place } as JournalTrackerData);
    });
    return () => setAutoLocationWriter(null);
  }, [handleTrackersPatch]);

  // Calendar menus and schedule writes (notesView/useCalendarMenus.tsx)
  const { scheduleAsk, calendarItemMenu, calendarDayMenu, calendarActions, calendarMove, calendarResize } = useCalendarMenus({
    shell, settingsBag, sidePane, calendarItems, tShell, openInTab, tabsShown, liveNotes, ctxMenu, spacesOn, spaceMove, auth,
    handleDuplicate, requestTrash, openQuickAdd, calendar, isNoteLocked, patchLocal, scheduleSync, refresh, requestPinGate, taskActions,
  });
  // Reminders (notesView/useReminderPlan.ts)
  const { calendarDefaults, checkInCardList, checkInEntryOn, openAutomaticBackups, reminders, calendarExtras } = useReminderPlan({
    shell, settingsBag, spacesBag, noteLists, checkInBag, isNoteLocked, gatedIdsKey, localReadDone, auth, lastOpenRef,
    handleSelectView, revealNote, t, calendar, calendarActions,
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

  // Paint the synced line spacing on <html>, where the shared `.prose` block
  // reads it. It lives here rather than in theme.ts because theme.ts owns the
  // device-local axes and this one belongs to the account: the value arrives
  // with the settings blob, so the attribute follows every sync as well as
  // every click. Absent means compact, which is what a burn page renders.
  useEffect(() => {
    applyLineSpacing(userSettings.lineSpacing);
  }, [userSettings.lineSpacing]);

  // The synced nested numbers (#689), painted on <html> for the same reason.
  useEffect(() => {
    applyNestedNumbers(userSettings.nestedNumbers);
  }, [userSettings.nestedNumbers]);

  // The synced checked task style (#963), painted on <html> so notes, Tasks,
  // Markdown preview and exports follow it without prop drilling.
  useEffect(() => {
    applyCheckedTaskStyle(userSettings.checkedTaskStyle);
  }, [userSettings.checkedTaskStyle]);

  // The synced date settings, for every date the app writes. A change made
  // here and one that arrives with the settings blob take the same path, and
  // the dates on screen follow without a remount (useDateFormatKey).
  useEffect(() => {
    setDatePrefs(userSettings.dateOrder, userSettings.clock, userSettings.weekStart, userSettings.measurementUnits);
  }, [userSettings.dateOrder, userSettings.clock, userSettings.weekStart, userSettings.measurementUnits]);

  // Editor mode switch (notesView/useEditorMode.ts)
  const { handleEditorModeChange } = useEditorModeSwitch({
    editorRef, flushEditingBody, mutateSettings, selectedId, refocusAfterRemountRef, editorRevision,
  });

  // Sidebar panels (notesView/useSidebarPanels.tsx)
  const openContextMenu = ctxMenu.open;
  const { logoTargetView, onLogoContextMenu, helpMenuActions, sidebarFooterRow, sidebarBrowse, tagsRail } = useSidebarPanels({
    shell, settingsBag, settingsDoors, noteLists, tagRail, openHotkeys, openSettingsDoor, mobileTabIndex, localReadDone,
    footerStorage, footerOwnStorage, lockReady, handleLockClick, homeTargets, toggleOnHome, spacesRail, handleSelectTag, auth,
    spaceFolderList, railFolderCounts, selected, handleSelectFolder, handleCreateFolder, handleRenameFolder,
    handleReorderFolders, foldersUnlocked, openFoldersUpsell, setFolderPicker, setFolderDeleteConfirm, handleDropOnFolder,
    dropOnTag, creatingTag, setCreatingTag, newTagDraft, setNewTagDraft, handleCreateTag, renamingTag, setRenamingTag,
    renameBuffer, setRenameBuffer, commitRenameTag, openTagMenu, setOpenTagMenu, openTagActionMenu, toggleFavoriteTag,
    handleDeleteTag, handleDeleteTagAndNotes, mutateSettings, runSync, setQuickSwitcherQuery, setSideNewSlot, markdownDir,
    markdownTags, markdownDirFilter, setMarkdownDirFilter, markdownTagFilter, setMarkdownTagFilter, setNotesListCollapsed, handleSelectView,
    viewsCollapsed, setViewsCollapsed, railCounts, effectiveBrowseMode, handleBrowseChange, handleToggleHiddenView,
    sectionLockControls, openContextMenu,
  });

  // Item looks (notesView/useItemLooks.tsx)
  const {
    chipFilter, checkInUnits, subfoldersSwitch, colorFilter, looks, applyImportedTagColors, noteLook, noteTint, noteColorInfo,
    setNoteColor, activeFolderName, listHeaderLabel, buildPillarTemplateOptions,
  } = useItemLooks({
    shell, handleSelectTag, handleSelectFolder, userSettings, mutateSettings, auth, selected, folderNames, t, templateNotes,
    calendar, templates,
  });

  // Tasks, Files and Markdown panes (notesView/useListPanes.tsx)
  const { tasksList, filesList, markdownPane } = useTaskFilePanes({
    shell, settingsBag, storageQuota, displayState, calendarItems, taskActions, buildSelectionMore, placeScope, datedLists,
    calendarDays, calendarExtras, handleSelectView, importOffer, activeFolderName, effectiveViewMode, taskDraft, taskInputRef,
    searchInputRef, mobileTabIndex, isNoteLocked, setTaskDraft, auth, navigateToNoteByTitle, handleNew,
    buildPillarTemplateOptions, openRowMenu, buildNoteMenu, selectionMode, selectedIds, selectionAllStarred,
    selectionAllArchived, handleRowClick, toggleSelected, rangeSelect, beginLongPress, cancelLongPress, clearSelection,
    selectAllVisible, handleBulkFavorite, requestBulkArchive, openBulkTagPicker, handleBulkMoveToFolder, foldersUnlocked,
    handleBulkExport, requestBulkTrash, fileUses, setPendingFileScroll, gatedNoteIds, copyShortcut, handleFilesUpload,
    handleAttachFromFiles, displayStorageUsedBytes, openStorageUsage, ownFilesHere, ownFilesBytes, openOwnStorage, deselectAll,
    handleToggleStar, requestTrash, markdownDir, setMarkdownDir, setMarkdownDirFilter, setMarkdownTagFilter, markdownDirFilter,
    markdownTagFilter, markdownFilterSeed, markdownTags, setMarkdownExplain, markdownRestore, t, handleImportMarkdown,
    setMarkdownDelete, handleImportMarkdownMany, setMarkdownDeleteMany, markdownFile, setMarkdownFile,
  });

  /** The tint a side wears while two items are side by side, each its own. */
  function tintOf(n: LocalNote): string {
    const look = resolveNoteLook(n.id, n.tags, n.folderId, userSettings.itemStyles, userSettings.tintNotes, userSettings.noteColorStyle, colorFilter);
    return look?.style === 'background' ? `var(--pn-label-${look.color}-tint)` : 'transparent';
  }
  const ignoreFocus = () => {};


  // Contacts and Bookmarks panes (notesView/useListPanes.tsx)
  const { contactsList, bookmarksList } = useContactBookmarkPanes({
    shell, settingsBag, displayState, buildSelectionMore, placeScope, isNoteLocked, handleSelectView, importOffer,
    searchInputRef, activeFolderName, mobileTabIndex, foldersUnlocked, effectiveViewMode, handleNewContact, selectionMode,
    selectedIds, selectionAllStarred, selectionAllArchived, handleRowClick, toggleSelected, rangeSelect, beginLongPress,
    cancelLongPress, clearSelection, deselectAll, selectAllVisible, handleBulkFavorite, requestBulkArchive, openBulkTagPicker,
    handleBulkMoveToFolder, handleBulkExport, requestBulkTrash, openRowMenu, buildNoteMenu, bookmarkKeys, inheritedTags,
    inheritedFolderId, refresh, pendingFocus, selectBookmarkForEdit, runSync, openBookmark, handleSelectNote, handleTrash,
    ctxMenu, bookmarkFocusSignal,
  });

  // Check-in and medication cards (notesView/useCheckInCards.tsx)
  const checkInCards = useCheckInCards({
    shell, focusList, checkInBag, userSettings, selectionMode, gridMode, checkInCardList, isNoteLocked, auth, ctxMenu,
    checkInEntryOn, bind, openStatistics, openCalendarItem, gatedIdsKey, listedNotes, checkInUnits,
  });
  const { calendarTrackersProp } = checkInCards;

  // Home widgets, prebuilt cards, quick-capture/voice handlers, and Dashboard pane (notesView/useHome.tsx)
  const { homeKey, homeWidgets, homePool, dashboardPane } = useHome({
    shell, settingsBag, spacesBag, storageQuota, noteLists, storageSizes, checkInBag, calendarItems, quickAddBag,
    taskActions, editorRef, flushEditingBody, checkInCardList, checkInEntryOn, isNoteLocked, bind, auth, ctxMenu,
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
  const { pullToSyncTarget, swipeActionsForNote } = useSwipeActions({
    shell, selectionMode, auth, runSync, refreshStorage, t, buildNoteMenu, ctxMenu, handleToggleArchive, requestTrash,
    handleRestore, setDeleteConfirm, isNoteLocked,
  });

  // New menu (notesView/useNewMenu.tsx)
  const { handleNewCanvas, canvasNewOptions, allNewOptions, newButtonDock, sideNewDock } = useNewMenu({
    shell, editorChrome, shutViews, handleSelectView, handleNew, t, openQuickAdd, calendar, filesUploadRef, openCalendarCreate,
    handleNewContact, handleNewBookmark, clipper, templates, isMobile, sidebarCollapsed,
  });

  // Logins and personas: one index per notes change (and PIN state), and the
  // actions across items. The gated set keys it too: a gate can shut while the
  // predicate keeps its identity (between expiry polls, a PIN changed on
  // another device, the app lock).
  // eslint-disable-next-line react-hooks/exhaustive-deps -- gatedIdsKey carries what graphIsNoteLocked reads.
  const personaIndex = useMemo(() => buildPersonaIndex(notes, graphIsNoteLocked), [notes, graphIsNoteLocked, gatedIdsKey]);
  personaIndexRef.current = personaIndex;
  const [personaNames] = useState(() => createPersonaNames(personaIndex));
  useLayoutEffect(() => { personaNames.set(personaIndex); }, [personaNames, personaIndex]);
  const [pendingPersonaFill, setPendingPersonaFill] = useState<{ loginId: string; personaId: string } | null>(null);
  useEffect(() => {
    if (pendingPersonaFill && selectedId !== pendingPersonaFill.loginId) setPendingPersonaFill(null);
  }, [selectedId, pendingPersonaFill]);
  // The actions run with this render's functions: a memo would hand on the
  // handleNew and filters of the render that last changed the index.
  const personaActions = {
    openNote: (id: string) => openNoteById(id),
    newLoginFor: (personaId: string) => {
      // The new login opens in the Vault, as New does from another view: from
      // Pinned or under a search it would sit outside the list (and close on a phone).
      if (view !== 'vault' && !shutViews.has('vault')) void handleSelectView('vault');
      if (search) setSearch('');
      void (async () => {
        const id = await handleNew('login', 'vault', undefined, undefined, undefined, undefined, undefined, true);
        if (typeof id === 'string') setPendingPersonaFill({ loginId: id, personaId });
      })();
    },
    createPersona: async () => {
      if (!proUnlocked(auth.isPro)) { setShowUpgrade({ trigger: 'persona' }); return null; }
      const [{ rollNewPersona }, { BIP39_WORDS }] = await Promise.all([import('./personaNew'), import('@notes/shared')]);
      const data = await rollNewPersona(loadLocalSettings().pwGen, BIP39_WORDS, new Date());
      const created = await createNote(derivePersonaTitle(data), serializePersonaBody(data), [], false, 'persona', spaceFolderForNew());
      await refresh();
      void runSync();
      return created.id;
    },
    unlockThen: (then: () => void, id?: string) => requestPinGate(async () => {
      if (id) { clearNoteRelock(id); setPinUnlockVersion((v) => v + 1); }
      then();
    }, 'unlock'),
    personaBody: (id: string) => {
      const p = notes.find((n) => n.id === id && n.type === 'persona' && n.deleted !== 1 && n.trashed !== 1);
      return p && !graphIsNoteLocked(p) ? p.body : null;
    },
  };
  const personaActionsRef = useRef(personaActions);
  personaActionsRef.current = personaActions;
  const personaLinks = useMemo<PersonaLinks>(() => ({
    index: personaIndex,
    openNote: (id) => personaActionsRef.current.openNote(id),
    newLoginFor: (id) => personaActionsRef.current.newLoginFor(id),
    createPersona: () => personaActionsRef.current.createPersona(),
    unlockThen: (then, id) => personaActionsRef.current.unlockThen(then, id),
    pendingFill: pendingPersonaFill,
    clearPendingFill: () => setPendingPersonaFill(null),
    personaBody: (id) => personaActionsRef.current.personaBody(id),
    proLocked: !auth.isPro,
  }), [personaIndex, pendingPersonaFill, auth.isPro]);

  // Notes list pane (notesView/useNotesListPane.tsx)
  const onUploadTotp = () => totpQrFileInputRef.current?.click();
  const onScanTotp = () => setScanningTotp(true);
  const { notesList } = useNotesListPane({
    shell, settingsBag, storageQuota, noteLists, scopeBag, focusList, displayState, calendarItems, checkInCards,
    buildSelectionMore, placeScope, dashboardPane, checkInCardList, isNoteLocked, refresh, revealNote, runSync, templates,
    showTextless, mutateSettings, openStatistics, handleSelectView, importOffer, activeFolderName, openBookmark, handleTrash,
    listHeaderLabel, searchInputRef, mobileTabIndex, effectiveViewMode, selectionMode, selectedIds, selectionAllStarred,
    selectionAllArchived, clearSelection, deselectAll, selectAllVisible, toggleSelected, rangeSelect, handleBulkFavorite,
    requestBulkArchive, openBulkTagPicker, handleBulkMoveToFolder, foldersUnlocked, handleBulkExport, requestBulkTrash,
    handleBulkRestore, requestBulkDelete, handleRowClick, openRowMenu, ctxMenu, buildNoteMenu, beginLongPress, cancelLongPress,
    handleNew, calendar, buildPillarTemplateOptions, tShell, openQuickAdd, onUploadTotp, onScanTotp, auth, calendarDays,
    calendarExtras, calendarItemMenu, tabsShown, handleEmptyTrash, canvasNewOptions, displayStorageUsedBytes, openStorageUsage,
    bind, setShowUpgrade,
  });

  // The personas that logins use among the items a trash question names, a line each (spec 6.4). The bulk
  // trash question and Delete tag and its notes are never open together.
  const personaLines = personasInUse(bulkTrashPending?.ids ?? tagConfirm?.ids ?? [], personaIndex);
  return (
    <CommandPaletteContext.Provider value={paletteContext}>
    <PersonaLinksContext.Provider value={personaLinks}>
    <PersonaNamesContext.Provider value={personaNames}>
    <LooksContext.Provider value={looks}>
    <SpacesContext.Provider value={spacesContextValue}>
    <FormatBarContext.Provider value={formatBarContext}>
    <ViewModeContext.Provider value={viewModeCtx}>
    <div
      // Status-bar safe area, applied ONCE at the root. It used to hang off
      // the mobile wordmark bar, but that bar is gone (its drawer button and
      // pillar switcher now live in each list pane's title row, ListNav), and
      // below lg the topmost element is no longer fixed - it is whichever of
      // the banners, the list pane, or the editor renders first. The root is
      // the one ancestor of all three. env() is 0 on Android (the system
      // already insets the WebView) and the real notch inset on iOS.
      // The safe-area inset lives on the root, not per pane.
      ref={shellRootRef}
      // No `lg:pt-0` here, deliberately. It used to zero the safe-area padding at
      // the lg breakpoint on the assumption that lg means desktop, where there is
      // no status bar to avoid. iPad breaks that assumption: a 13" iPad is 1032
      // points wide in portrait and 1376 in landscape, both past lg, so the app
      // header rendered underneath the iOS status bar and collided with the clock.
      // Dropping the override costs desktop nothing, because var(--pn-safe-top)
      // already resolves to 0 there. Found on an iPad Pro 13" simulator 2026-08-16,
      // during App Store submission.
      className="pn-shell-root h-[var(--pn-app-h,100dvh)] flex flex-col bg-surface-0 text-pn overflow-hidden pt-[var(--pn-safe-top)]"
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
        if (fullScreenMode || optsOutOfAppMenu(e.target)) return;
        ctxMenu.open(e, buildGlobalMenu());
      }}
    >
      {/* Top-of-shell banners ONLY. Keep hidden <input> elements and fixed
          overlays outside this wrapper: macOS overlay title bar CSS uses
          :has(.pn-mac-banners > *) to move traffic-light spacing onto the first
          active banner. */}
      <div className="pn-mac-banners shrink-0 flex flex-col" {...MAC_DRAG_PROPS}>
      <MoveBanner onConflict={enqueueConflict} />
      {showDemoBanner && !fullScreenMode && <DemoBanner onDismiss={() => setDemoBannerDismissed(true)} />}
      {desktopOffer && !fullScreenMode && (
        <Suspense fallback={null}>
          <ShortcutDesktopBar target={desktopOffer} onClose={() => setDesktopOffer(null)} />
        </Suspense>
      )}
      {/* Not while the settings come from a locked read: the dismissed list
          is then an empty stand-in, and the bar would show for the moment
          until the key opens the real list. */}
      {!fullScreenMode && !isDemoMode() && !freshVaultSessionRef.current && !fromLockedRead(userSettings) && (
        <AnnouncementBanner
          surface="app"
          dismissedIds={userSettings.dismissedAnnouncements}
          onDismiss={(id) =>
            mutateSettings((prev) =>
              prev.dismissedAnnouncements.includes(id)
                ? prev
                : { ...prev, dismissedAnnouncements: [...prev.dismissedAnnouncements, id] }
            )
          }
        />
      )}
      {!fullScreenMode && !isDemoMode() && !auth.isPro && !freshVaultSessionRef.current && !fromLockedRead(userSettings) && !userSettings.dismissedAnnouncements.includes(EARLY_PRICE_BANNER_ID) && (
        <EarlyPriceBanner
          onUpgrade={() => setShowUpgrade({ trigger: 'storage' })}
          onDismiss={() =>
            mutateSettings((prev) =>
              prev.dismissedAnnouncements.includes(EARLY_PRICE_BANNER_ID)
                ? prev
                : { ...prev, dismissedAnnouncements: [...prev.dismissedAnnouncements, EARLY_PRICE_BANNER_ID] }
            )
          }
        />
      )}
      {!fullScreenMode && !isDemoMode() && auth.isPro && !auth.localOnly && !freshVaultSessionRef.current && !fromLockedRead(userSettings) && !userSettings.dismissedAnnouncements.includes(PRO_1GB_UPGRADE_BANNER_ID) && (
        <ProStorageUpgradeBanner
          supabase={supabase}
          pubkey={auth.pubkey}
          onOpenStorage={() => openSettingsDoor('storage')}
          onDismiss={() =>
            mutateSettings((prev) =>
              prev.dismissedAnnouncements.includes(PRO_1GB_UPGRADE_BANNER_ID)
                ? prev
                : { ...prev, dismissedAnnouncements: [...prev.dismissedAnnouncements, PRO_1GB_UPGRADE_BANNER_ID] }
            )
          }
        />
      )}

      {quotaExceeded && (
        <QuotaExceededBanner
          quotaExceededSince={quotaExceededSince}
          reason={quotaRefusedReason}
          isPro={Boolean(auth.isPro)}
          storageConfigured={isStorageConfigured()}
          onManageStorage={() => { setSettingsCategory('storage'); setShowSettings(true); }}
          onOpenUpgrade={() => setShowUpgrade({ trigger: 'storage' })}
          onDismiss={() => { setQuotaExceeded(false); setQuotaRefusedReason('storage'); setQuotaExceededSince(null); }}
        />
      )}

      {notesPaused && OwnStoragePausedBannerLazy && <OwnStoragePausedBannerLazy onTryNow={() => void runSync()} />}

      {pushErrors && pushErrors.count > 0 && pushErrorsDismissedKey.current !== `${pushErrors.count}:${pushErrors.lastMessage}` && (
        <SyncErrorBanner
          count={pushErrors.count}
          lastMessage={pushErrors.lastMessage}
          onDismiss={() => {
            pushErrorsDismissedKey.current = `${pushErrors.count}:${pushErrors.lastMessage}`;
            setPushErrors(null);
          }}
        />
      )}

      {proActivationPending && (
        <ProActivationPendingBanner
          onDismiss={() => setProActivationPending(false)}
        />
      )}

      {/* A crypto payment confirms in minutes, not seconds, so it has a
          wait of its own. */}
      <CryptoPaymentBanner pubkey={auth.pubkey} isPro={!!auth.isPro} onPaid={() => void refreshProStatus()} />

      {/* The browser could not wrap the phrase, so this tab holds it in memory
          only (#844). */}
      <PhraseNotSavedBanner />

      {/* Shown while comparing a pair opened from Find duplicates (#1181). */}
      {pluginsShown() && (
        <DuplicatesReturnBanner notes={notes} dismissed={userSettings.dismissedSuggestions} />
      )}

      {/* A custodial account's phrase went to another sign-in. Spec: */}
      <ReleaseNoticeBanner onOpenDevices={openDevices} />

      {/* A new sign-in asks for the phrase and waits for this device's answer. */}
      <ReleaseApprovalBanner />

      {/* An unlock removed a browser presence gate beside the PIN wrap (#842). */}
      <PresenceGateRemovedBanner />

      {snapshotForbidden && !snapshotBannerDismissed && (
        <SnapshotForbiddenBanner
          onRestorePro={() => setShowUpgrade({ trigger: 'history' })}
          onDismiss={() => setSnapshotBannerDismissed(true)}
        />
      )}

      {storagePastDue && !storagePastDueDismissed && (
        <StoragePastDueBanner
          onDismiss={() => setStoragePastDueDismissed(true)}
        />
      )}
      </div>
      {/* Fallback when the local database is unreachable (iOS standalone
          resume bug, #112). Without this the content area is silently
          blank with no way to recover short of force-quitting the app. */}
      {/* With no IndexedDB at all (Apple Lockdown Mode removes it from the
          page) a reopen cannot help: say why, and reload the whole page so
          an exclusion the user just made takes effect. */}
      {loadError && (
        <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-4 bg-surface-0 text-pn px-6 text-center">
          <p className="text-row max-w-sm opacity-80">
            {t(typeof indexedDB === 'undefined' ? 'loadError.storageOff' : 'loadError.message')}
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
      {/* Hidden file input for the Files view upload button. Carries no
          `accept` attribute, which is the only portable way to say "every
          type": the vault takes any file, and WebKit turns a wildcard MIME
          accept into a dynamic UTI that no file on disk conforms to, so the
          picker greys out everything and offers folders alone.
          A wildcard MIME accept is a dead filter in WebKit. */}
      <input
        ref={filesUploadRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleFilesSelected}
      />

      <div ref={shellPanesRef} className="pn-shell-panes flex flex-1 min-h-0 max-md:relative max-md:overflow-hidden">
        {/* Tags rail - visible lg+ only. Hidden in zen mode or when
            sidebarCollapsed is true; in the collapsed case a slim expand
            handle appears flush against the left edge so the rail is
            one click away. Width picks the RESTING state (collapsed in
            the lg-xl band, expanded at xl+, see xlScreen), but the
            collapse handle renders at every lg+ width - width chooses
            the default, never the capability. */}
        {!chromeHidden && !sidebarCollapsed && (
          // Width formulas live in the --pn-sidebar-render vars on the root
          // div; the dock variant tightens the cap in docked-grid so the
          // grid keeps its floor.
          <aside data-pane="sidebar" className={`pn-sidebar hidden lg:flex w-[var(--pn-sidebar-render)] ${gridMode && selected ? 'min-[1400px]:w-[var(--pn-sidebar-render-dock)] ' : ''}flex-col shrink-0 bg-surface-0 select-none`}>
            <NewButtonDock.Provider value={sideNewDock}>{tagsRail}</NewButtonDock.Provider>
          </aside>
        )}
        {!chromeHidden && !sidebarCollapsed && (
          <HoverLabel label={t('paneResize.hintCollapse')} keys={keyText('toggleSidebar')} position="end" className="hidden lg:flex h-full">
            <button
              type="button"
              role="separator"
              aria-orientation="vertical"
              aria-label={t('sidebar.collapse')}
              aria-valuenow={sidebarWidth}
              aria-valuemin={SIDEBAR_WIDTH_MIN}
              aria-valuemax={SIDEBAR_WIDTH_MAX}
              {...sidebarResize.stripProps}
              className="pn-strip flex w-3 border-s border-e border-divider bg-surface-0 hover:bg-surface-1 shrink-0 items-center justify-center text-pn-muted hover:text-accent transition h-full"
            >
              <span className="pn-strip-dots" />
            </button>
          </HoverLabel>
        )}
        {!chromeHidden && sidebarCollapsed && (
          <aside className="hidden lg:flex w-[var(--pn-rail-w,52px)] flex-col shrink-0 bg-surface-0 border-e border-divider select-none">
            <NewButtonDock.Provider value={sideNewDock}>
            <CollapsedSidebar
              sectionLock={sectionLockControls}
              spaces={spacesRail}
              view={view}
              logoTargetView={logoTargetView}
              onLogoContextMenu={onLogoContextMenu}
              handleSelectView={handleSelectView}
              newSlotRef={setSideNewSlot}
              onJump={() => setQuickSwitcherQuery('')}
              onExpand={() => chooseSidebarCollapsed(false)}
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
        )}
        {!chromeHidden && sidebarCollapsed && (
          // A collapsed strip opens on a click, or on a drag outward that is
          // released past the snap distance (useExpandDrag).
          <HoverLabel label={t('shell:collapsedSidebar.expandSidebar')} keys={keyText('toggleSidebar')} position="end" className="hidden lg:flex h-full">
            <button
              type="button"
              {...sidebarExpandDrag}
              aria-label={t('shell:collapsedSidebar.expandSidebar')}
              className="pn-strip flex w-3 border-e border-divider bg-surface-0 hover:bg-surface-1 shrink-0 items-center justify-center text-pn-muted hover:text-accent transition h-full"
            >
              <CaretRight size={10} weight="bold" className="shrink-0 opacity-70" />
            </button>
          </HoverLabel>
        )}

        {/* Notes list - md+ always visible, <md only when no note selected.
            In zen mode this stays visible while no note is open (the grid/list
            is the focus) and hides only once a note is opened. Also hidden when
            notesListCollapsed; an expand handle mirrors the sidebar one. */}
        {!listHidden && (!chromeHidden || !paneOccupied || isPhoneLayout) && (!notesListCollapsed || (gridMode && !paneOccupied) || isPhoneLayout) && (
          <aside
            ref={listPaneRef}
            // Swipe-right anywhere in this pane opens the mobile drawer
            // (the useEdgeSwipe eligibility guard keys off this attribute).
            data-drawer-swipe
            data-pane="list"
            data-selection-mode={selectionMode ? '' : undefined}
            inert={isPhoneLayout && paneOccupied ? true : undefined}
            aria-hidden={isPhoneLayout && paneOccupied ? true : undefined}
            // Middle-click and Alt-click on any row or tile open it as a tab.
            // Cmd-click stays the multi-select gesture it already is.
            onClickCapture={(e) => {
              if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
              const id = (e.target as HTMLElement).closest<HTMLElement>('[data-item-id]')?.dataset.itemId;
              if (!id || view === 'trash') return;
              e.preventDefault();
              e.stopPropagation();
              openInTab([id]);
            }}
            onMouseDown={(e) => {
              if (e.button === 1 && (e.target as HTMLElement).closest('[data-item-id]')) e.preventDefault();
            }}
            onAuxClick={(e) => {
              if (e.button !== 1) return;
              const id = (e.target as HTMLElement).closest<HTMLElement>('[data-item-id]')?.dataset.itemId;
              if (!id || view === 'trash') return;
              e.preventDefault();
              openInTab([id]);
            }}
            // Width formulas live in the --pn-* render vars on the root div.
            // Grid mode keeps the inverted model (grid is the fluid pane,
            // editor docks at --pn-editor-render-dock); the docked grid gets
            // the --pn-grid-min floor so a wide sidebar or editor can never
            // crush the tiles. notesListCollapsed now applies in docked grid
            // too (collapse = editor full width); without a note open the
            // grid is the only content, so collapse is ignored there.
            data-row-dividers={listPrefs.showDividers ? 'on' : undefined}
            className={`pn-list-panel select-none ${
              gridMode
                ? `${paneOccupied ? 'flex max-md:invisible max-md:pointer-events-none max-md:absolute max-md:inset-0 max-md:z-0 md:hidden min-[1400px]:flex min-[1400px]:min-w-[var(--pn-grid-min)]' : tabsPane ? `flex min-[1400px]:min-w-[var(--pn-grid-min)]${notesListCollapsed ? ' min-[1400px]:hidden' : ''}` : 'flex'} flex-1 min-w-0 flex-col bg-surface-1`
                : `${paneOccupied ? 'flex max-md:invisible max-md:pointer-events-none max-md:absolute max-md:inset-0 max-md:z-0 md:flex' : 'flex'} w-full md:w-[var(--pn-list-render)] flex-col shrink-0 bg-surface-1`
            }`}
          >
            {/* Every list pane in one provider: the folder chip on a row or a
                tile is drawn by TagChips, far below any of these panes. */}
            <NewButtonDock.Provider value={newButtonDock}>
            <PullToSyncContext.Provider value={pullToSyncTarget}>
            <SwipeRowActionsContext.Provider value={swipeActionsForNote}>
            <FolderNamesContext.Provider value={folderNames}>
            <FolderGroupLabelsContext.Provider value={folderGroupLabels}>
              <ChipFilterContext.Provider value={selectionMode ? null : chipFilter}>
                <SubfoldersSwitchContext.Provider value={subfoldersSwitch}>
                <CheckInUnitsContext.Provider value={checkInUnits}>
                <TrackerFocusLinkContext.Provider value={(id) => void focusFromPanel(id)}>
                  {view === 'tasks' ? tasksList : view === 'files' ? filesList : view === 'markdown' ? markdownPane : view === 'bookmarks' ? bookmarksList : view === 'contacts' ? contactsList : notesList}
                </TrackerFocusLinkContext.Provider>
                </CheckInUnitsContext.Provider>
                </SubfoldersSwitchContext.Provider>
              </ChipFilterContext.Provider>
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
        )}
        {/* Both strips act on the list column, so neither exists while the
            Markdown entry state has replaced it. */}
        {!listHidden && !chromeHidden && !gridMode && !notesListCollapsed && (
          <HoverLabel label={t('paneResize.hintCollapse')} position="end" className="hidden md:flex h-full">
            <button
              type="button"
              role="separator"
              aria-orientation="vertical"
              aria-label={t('notesList.collapse')}
              aria-valuenow={notesListWidth}
              aria-valuemin={LIST_WIDTH_MIN}
              aria-valuemax={LIST_WIDTH_MAX}
              {...listResize.stripProps}
              className="pn-strip flex w-3 border-s border-e border-divider bg-surface-1 hover:bg-surface-2 shrink-0 items-center justify-center text-pn-muted hover:text-accent transition h-full"
            >
              <span className="pn-strip-dots" />
            </button>
          </HoverLabel>
        )}
        {!listHidden && !chromeHidden && !gridMode && notesListCollapsed && (
          // Click or drag outward to open - see the sidebar expand strip above.
          <HoverLabel label={t('notesList.expand')} position="end" className="hidden md:flex h-full">
            <button
              type="button"
              {...listExpandDrag}
              aria-label={t('notesList.expand')}
              className="pn-strip flex w-3 border-e border-divider bg-surface-1 hover:bg-surface-2 shrink-0 items-center justify-center text-pn-muted hover:text-accent transition h-full"
            >
              <CaretRight size={10} weight="bold" className="shrink-0 opacity-70" />
            </button>
          </HoverLabel>
        )}

        {/* Docked-grid divider (>=1400px, note open): click collapses the
            grid so the editor takes the full width, drag sizes the editor
            column via --pn-editor-w. Same strip anatomy as list mode. */}
        {!chromeHidden && gridMode && (paneOccupied || tabsPane) && !notesListCollapsed && (
          <HoverLabel label={t('paneResize.hintCollapse')} position="end" className="hidden min-[1400px]:flex h-full">
            <button
              type="button"
              role="separator"
              aria-orientation="vertical"
              aria-label={t('notesList.collapse')}
              aria-valuenow={editorDockWidth}
              aria-valuemin={EDITOR_DOCK_MIN}
              aria-valuemax={EDITOR_DOCK_STORE_MAX}
              {...editorResize.stripProps}
              className="pn-strip flex w-3 border-s border-e border-divider bg-surface-1 hover:bg-surface-2 shrink-0 items-center justify-center text-pn-muted hover:text-accent transition h-full"
            >
              <span className="pn-strip-dots" />
            </button>
          </HoverLabel>
        )}
        {!chromeHidden && gridMode && (paneOccupied || tabsPane) && notesListCollapsed && (
          <HoverLabel label={t('notesList.expand')} position="end" className="hidden min-[1400px]:flex h-full">
            <button
              type="button"
              {...gridExpandDrag}
              aria-label={t('notesList.expand')}
              className="pn-strip flex w-3 border-e border-divider bg-surface-1 hover:bg-surface-2 shrink-0 items-center justify-center text-pn-muted hover:text-accent transition h-full"
            >
              <CaretRight size={10} weight="bold" className="shrink-0 opacity-70" />
            </button>
          </HoverLabel>
        )}

        {/* Editor - md+ always visible, <md only when a note is selected.
            In docked grid the width comes from --pn-editor-render-dock;
            with the grid collapsed it stays flex-1 (full width). */}
        <main
          ref={setEditorMainRef}
          data-pane="editor"
          data-pn-has-tabs={!fullScreenMode && tabStripShown ? 'on' : undefined}
          data-pn-list-hidden={chromeHidden || notesListCollapsed || listHidden || gridMode ? 'on' : undefined}
          className={
            // The entry state is the only thing on screen, at every width and
            // in both modes, so it takes the pane whole: no `hidden` below md
            // (there is no list to fall back to) and no docked width in grid
            // mode (there is no grid beside it to dock against).
            listHidden
              ? 'pn-editor-pane flex flex-1 flex-col min-w-0 bg-surface-2 relative'
              : gridMode
                ? `pn-editor-pane ${paneOccupied ? 'flex' : tabsPane ? 'hidden min-[1400px]:flex' : 'hidden'} flex-1 ${chromeHidden || notesListCollapsed ? '' : 'min-[1400px]:flex-none min-[1400px]:w-[var(--pn-editor-render-dock)]'} flex-col min-w-0 bg-surface-2 relative`
                : `pn-editor-pane ${paneOccupied ? 'flex' : 'hidden md:flex'} flex-1 flex-col min-w-0 bg-surface-2 relative`
          }
          style={paired && !fullScreenMode ? undefined : noteTintVars(noteTint)}
        >
          {/* An accent color shows on the active tab's top line; with no tab
              strip on screen, the same line runs along the top of the pane,
              but only while the list is not beside the editor: there the
              row's icon already carries the color, and a line that starts at
              the list's edge reads as a pane that does not line up. */}
          {!fullScreenMode && noteLook?.style === 'accent' &&
            !tabStripShown &&
            !(tabsShown && !zenMode && !gridMode && !notesListCollapsed && !listHidden) && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5"
              style={{ background: `var(--pn-label-${noteLook.color}-ink)` }}
            />
          )}
          {!fullScreenMode && tabStripShown && (
            <TabStrip
              zen={zenMode}
              tabs={spaceTabs.tabs}
              activeId={selectedId}
              pinnedIds={openTabs.pinnedIds}
              titleOf={(n) => deriveDisplayTitle(n, isNoteLocked(n))}
              isGated={isNoteLocked}
              onActivate={showTab}
              onClose={closeTab}
              onCloseOthers={(id) => {
                showTab(id);
                closeTabs(spaceTabs.tabs.filter((n) => n.id !== id).map((n) => n.id));
              }}
              onCloseAll={closeAllTabs}
              onTogglePin={(id) => openTabs.setPinned(id, !openTabs.pinnedIds.has(id))}
              sideBySide={sideRoom ? { offers: offersSideBySide, open: openSideBySide } : undefined}
              onMove={openTabs.moveTab}
              onOpenItems={(ids, beforeId) => {
                const live = liveItemIds(ids, activeNotes);
                if (live.length === 0) return;
                openInTab(live);
                // An item that had a tab moves to the drop too, so the drop
                // always says where the tab is.
                for (const id of live) openTabs.moveTab(id, beforeId);
              }}
              onContextMenu={(e, items) => ctxMenu.open(e, items)}
            />
          )}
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
              />
            ) : markdownDir ? (
              // A folder is open and no file is picked yet. The prompt alone
              // left the widest pane in the app holding one grey sentence, so
              // something sits under it. Centred as a block with `my-auto` so it
              // scrolls from the top instead of losing its head on a short
              // window.
              //
              // WHAT sits under it differs by platform, and deliberately so. In
              // the desktop app it is the default-Markdown-app card: a reader who
              // has a folder open has already been past the pitch, and "you can
              // double-click a .md in Finder" is the one thing left that they
              // cannot discover from anywhere else on this screen. Everywhere
              // else that card renders nothing, so the pitch stays rather than
              // handing the widest pane in the app back its one grey sentence.
              // The pitch is still one click away either way, on the `?` in the
              // folder row.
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
                <EmptyState compact flush>{t('emptyEditor.selectNote')}</EmptyState>
              )}
            </div>
          ) : (
            <>
            {/* An item opened from the Calendar shows a Back row that
                returns to the same month, view and scroll. A phone has the
                editor's own back arrow. */}
            {view === 'calendar' && !isMobile && !fullScreenMode && (
              <div className="shrink-0 border-b border-divider">
                <BackRow wide title={t('shell:calendar.back')} onBack={() => { calendar.back(); void handleCloseEditor(); }} />
              </div>
            )}
            <TrackerFocusLinkContext.Provider value={(id) => void focusFromPanel(id)}>
            {/* One side, or two side by side. The focused side is the open
                item; the columns are keyed by side, so a focus swap, opening
                a second side and closing one never remount an editor. */}
            <div className="flex min-h-0 flex-1">
            {(['left', 'right'] as const).map((at) => {
              const showPaired = paired && !fullScreenMode;
              const focused = at === focusAt;
              const note = focused ? selected : showPaired ? sideNote : null;
              if (!note) return null;
              return (
                <div
                  key={at}
                  data-side={showPaired ? at : undefined}
                  className={`flex min-h-0 min-w-0 flex-1 flex-col${showPaired ? ' relative bg-surface-2' : ''}${showPaired && at === 'right' ? ' border-s border-divider' : ''}`}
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
                <NoteEditorPane
                  onOpenTrackerSettings={openTrackerSettings}
                  onOpenGraph={openGraphWorkspace}
                  selected={note}
                  view={view}
                  notes={notes}
                  relatedIndexVersion={relatedIndexVersion}
                  liveLinkNotes={liveLinkNotes}
                  linkIndex={linkIndex}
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
                  folderChipFor={folderChipFor}
                  suggestChipsFor={suggestChipsFor}
                  refresh={refresh}
                  onRevealNote={revealNote}
                  onOpenNoteLink={navigateToNoteByTitle}
                  handleSelectTag={handleSelectTag}
                  handleCloseEditor={phoneCloseEditor}
                  focused={paired ? focused : undefined}
                  onCloseSide={paired ? () => closeSide(at) : undefined}
                  handleHistory={handleHistory}
                  handleBurnShare={gatedExports.handleBurnShare}
                  showShareMenu={focused && showShareMenu}
                  setShowShareMenu={setShowShareMenu}
                  exportSingleMarkdown={gatedExports.exportSingleMarkdown}
                  exportSingleHtml={gatedExports.exportSingleHtml}
                  exportSingleImage={gatedExports.exportSingleImage}
                  exportSingleDocx={gatedExports.exportSingleDocx}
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
                  openHistory={(n) => void behindGate(n, () => setHistoryForNoteId(n.id))}
                  setShowUpgrade={setShowUpgrade}
                  onSetPinForProtect={openSetPinForProtect}
                  onPinUnlocked={unlockNote}
                  onLockProtected={lockNote}
                  setFolderPicker={setFolderPicker}
                  layout={{
                    gridMode,
                    isMobile,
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
                    quickActionsTier,
                    headerCompact,
                    headerShowCalendar,
                    // Browser-style Back / Forward per editor side (#968, #1109).
                    canGoBack: (at === 'left' ? leftHistory : rightHistory).canGoBack,
                    canGoForward: (at === 'left' ? leftHistory : rightHistory).canGoForward,
                    onHistoryStep: (at === 'left' ? leftHistory : rightHistory).step,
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
                    onSetNoteColor: setNoteColor,
                    onOpenColorSettings: openNoteColorSettings,
                    onOpenOnDeviceAi: openOnDeviceAiSettings,
                    onPickNoteIcon: pickNoteIcon,
                    handleToggleStar,
                    handleToggleArchive,
                    setJournalDate,
                    setNoteDate,
                    setNotePriority,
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
                    splitNote: selected && canSplitNote(selected) && !isNoteLocked(selected) ? (n) => void handleSplitNote(n) : null,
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
                    onCopyNoteLink: selected && noteLinkName(selected, isNoteLocked(selected)) ? copyNoteLink : null,
                    spaceMove: selected ? spaceMove?.([selected.id]) : undefined,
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
                />
                </div>
              );
            })}
            </div>
            </TrackerFocusLinkContext.Provider>
            </>
          )}
        </main>
      </div>

      {/* Full footer (md+): Settings + Sync in a sidebar-width left zone
          (lg+ only - the sidebar doesn't exist below lg, so the md band
          shows Settings + Sync inline instead), hotkey hint + stats +
          controls on the right. The left zone matches the sidebar width
          (the --pn-sidebar-w clamp expanded, var(--pn-rail-w) collapsed) so the
          vertical border aligns with the sidebar edge even after a resize. Visible at md+ AND above the short tier
          (>500px height) - short viewports swap to the mini footer below,
          crushed (<=320px) hides both.
          Density ladder within md+, lowest priority dies first (priority:
          settings > sync > zen > theme > sign out > shortcut > stats):
          below wide (1400) the spelled-out hotkey hint goes; below xl the
          controls go icon-only (HoverLabels carry the words), the hotkey
          chips merge into one, and the stats drop their unit words; below
          lg the stats go entirely. */}
      {footerVisible && (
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
          setShowStats={setShowStats}
          setShowAppearance={setShowAppearance}
          setShowUpgrade={setShowUpgrade}
          lockReady={lockReady}
          handleLockClick={handleLockClick}
          help={helpMenuActions}
          sidebarFooter={sidebarFooterRow(false)}
          onOpenDrawer={() => setDrawerOpen(true)}
          onJump={() => setQuickSwitcherQuery('')}
        />
      )}

      {/* Mini footer: Settings, Design, sync, and the screen's own action
          (New on a list, Zen in an item) - hidden when any on-screen
          keyboard is up to reclaim vertical space. Phone safe-area bottom
          padding applies below md only; md+ (short desktop windows) gets
          regular padding + the stats readout for density.
          Shows everywhere the full footer doesn't: below md, AND at md+
          on short viewports (<=500px height). Crushed (<=320px) hides it.
          Bottom padding is the safe-area inset with the same 6px floor as the
          top, so the bar is only as tall as its row. The old 1.5rem floor was
          added in v0.227.0 to clear the Android gesture bar; v0.234.1 then made
          MainActivity pad the decor view and CONSUME the insets, so the webview
          no longer draws under the system bars and env() reads 0 there - the
          floor became 24px of dead space on Android (GitHub #205). iOS still
          reports a real inset and still clears the home indicator. */}
      {footerVisible && (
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
          setShowStats={setShowStats}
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
      )}

      {/* Phone tab switcher (< md): reuses ItemList + NoteCard inside a
          full-screen tile grid. */}
      {renderPhoneTabs({
        shell, noteLists, folderNames, checkInUnits, tabsShown, listPrefs, isNoteLocked, showTab, closeTab, closeAllTabs,
        handleNewTab, setQuickSwitcherQuery,
      })}

      {/* Mobile drawer - contains tags rail only (notes list is native md+).
          MobileDrawer owns the 1:1 drag open/close, Escape, and backdrop tap. */}
      <MobileDrawer
        open={drawerOpen}
        onOpen={() => setDrawerOpen(true)}
        onClose={() => setDrawerOpen(false)}
        canDragOpen={!showSettings && (!paneOccupied || !isPhoneLayout) && !chromeHidden && !mobileKeyboard}
        hasContextMenu={() => !!ctxMenuStateRef.current}
      >
        {tagsRail}
      </MobileDrawer>

      <ContextMenu state={ctxMenu.state} onClose={ctxMenu.close} />
      {newMenuAt && <FloatingNewMenu at={newMenuAt} beside={newMenuAt.beside} options={allNewOptions} onClose={() => setNewMenuAt(null)} />}
      {/* Live width readout while dragging a pane strip; positioned and
          filled imperatively by usePaneResize so drags never re-render. */}
      <div ref={dragBadgeRef} className="pn-drag-badge" aria-hidden="true" />

      {renderSettingsShell({
        shell, settingsBag, storageQuota, storageSizes, bridgeBag, handleSignOutClick, t, isNoteLocked,
        mutateSettings, handleEditorModeChange, viewMode, setViewMode, handleToggleHiddenView, auth, openNoteById,
        mergeImportedFolders, importTarget, createImportFolder, undoImportedFolders, mergeRestoredSettings,
        exportSettingsBackup, restoreSettingsBackup, resetAllSettings, applyImportedTagColors, gatedExportAll,
        gateTransferExport, freshEncryptedBackup, freshEncryptedFullBackup, decryptFullBackup, importEncryptedBackup,
        imageStoreRef, attachmentStoreRef, refresh, runSync, saveWeekReflection, showTrackerEntries, showTrackerInCalendar,
        openThemeBuilder, formatBarBoard, feedsControl, ownFilesHere, ownNotesHere, supabase, updateAvailable,
        healthSyncActions, templateNotes, templates,
      })}

      {renderMediaOverlays({
        shell, storageQuota, picturesInFiles, auth, attachmentStoreRef, t, spaceFolderForNew, refresh, runSync,
      })}
      {/* The sheets of Text in pictures, Translate notes and Voice to text,
          opened from a note's doors. */}
      {pluginsShown() && (
        <PluginSheetHost
          noteId={pluginRequest?.noteId ?? selectedId}
          isPro={auth.isPro}
          onUpgrade={(trigger) => setShowUpgrade({ trigger })}
          onOpenCard={(setting) => {
            setSettingsCategory('downloads');
            setSettingsRow({ id: setting, tab: 'plugins' });
            setShowSettings(true);
          }}
          duplicates={{
            notes,
            folders: userSettings.folders,
            dismissed: userSettings.dismissedSuggestions,
            onNotDuplicates: (a, b) => mutateSettings((prev) => ({
              ...prev,
              dismissedSuggestions: setPairHidden(prev.dismissedSuggestions, suggestionPairKey(a, b), true),
            })),
            onOpenBoth: (a, b) => {
              setShowSettings(false);
              openInTab([a, b]);
            },
          }}
        />
      )}

      {renderStatsModal({
        shell, settingsBag, isNoteLocked, auth, showTrackerEntries, showTrackerInCalendar, saveWeekReflection,
      })}
      {renderGraphModal({
        shell, settingsBag, spacesBag, noteLists, sidePane, checkInUnits, graphNotes, linkIndex, graphIsNoteLocked,
        relatedIndexVersion, mutateSettings, auth, setTagPickerFor, openInTab, openNoteById, latestNotesRef, isNoteLocked,
        editorRef, sideEditorRef, withFreshestBody, isEditorStale, flushEditingBody, resetEditorBody, editingBodyRef,
        setEditorRevision, refresh, scheduleSync, revealNote, setWikiLinkAmbiguous, handleSelectView, createNoteFromWikiLink,
        handleTrackersPatch,
      })}
      {showAbout && (
        <AboutModal onClose={() => setShowAbout(false)} initialTab={showAbout.tab} />
      )}
      {showFeedback && (
        <FeedbackModal onClose={() => setShowFeedback(false)} />
      )}
      {showRate && (
        <RateModal
          onClose={() => setShowRate(false)}
          // They went and did it - the app never asks again, on any device.
          onRated={() => mutateSettings((prev) => ({ ...prev, ratingDone: true }))}
        />
      )}
      {exportProgress && (
        <ExportProgressModal
          status={exportProgress.status}
          done={exportProgress.done}
          error={exportProgress.error}
          savedPath={exportProgress.savedPath}
          steps={exportProgress.steps}
          onClose={closeExportProgress}
          // A full backup made by hand is the moment to offer the automatic one.
          // Not the one the dead man's switch window asked for: its account is gone.
          afterDone={exportProgress.fullBackup && !dmsWipe ? <Suspense fallback={null}><AutomaticAfterExportLazy onOpen={() => { closeExportProgress(); openAutomaticBackups(); }} /></Suspense> : undefined}
        />
      )}
      {renderUploadProgress({
        shell, uploadEntries, auth, viewQuota, displayStorageUsedBytes, uploadMinimized, setUploadMinimized, handleFilesUpload, handleAttachFromFiles,
        pauseUpload, resumeUpload, cancelUpload, pauseAllUploads, resumeAllUploads, closeUploadWindow,
      })}
      {/* After the upload window, so the question is on top of it. */}
      {renderShareApproval({ shell, shareTaskListOptions, shareFolderOptions, tagCounts, foldersUnlocked, openFoldersUpsell })}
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
      {renderTemplatesModal({ templates, templateNotes, userSettings, auth })}
      {templates.templateFill && (
        <Suspense fallback={null}>
          <TemplateFillModalLazy
            templateName={templates.templateFill.template.title.trim() || t('templates.untitled')}
            mode={templates.templateFill.mode}
            prompts={templates.templateFill.prompts}
            onSubmit={templates.handleFillSubmit}
            onCancel={templates.handleFillCancel}
          />
        </Suspense>
      )}
      {renderUpgradeModal({ shell, auth, refreshProStatus, graduateLocalVault, setZenMode, setColorTheme, resumeThemeBuilder })}
      {renderNoteHistory({
        shell, historyNote, isNoteLocked, supabase, auth, t, contentHash, lastVersionHashRef, restartVersionSession, patchLocal,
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
            onAttachExisting={handleAttachTotpExisting}
            onCreateNew={handleCreateTotpLogin}
            onClose={() => {
              clearTotpLinkTimer();
              setPendingTotpAttach(null);
            }}
          />
        </Suspense>
      )}
      {showEmptyTrashModal && (
        <EmptyTrashModal
          noteCount={trashedNotes.length}
          noteIds={trashedNotes.map((n) => n.id)}
          onConfirm={() => void confirmEmptyTrash()}
          onClose={() => setShowEmptyTrashModal(false)}
        />
      )}
      {deleteConfirm && (
        <DeleteNoteModal
          noteTitle={deleteConfirm.title}
          noteId={deleteConfirm.id}
          onConfirm={() => void handlePermanentlyDelete(deleteConfirm.id)}
          onClose={() => setDeleteConfirm(null)}
        />
      )}
      {renderFolderPicker({
        spacesBag, settingsDoors, folderPicker, userSettings, spaceMoveLabel, allSpacesFolderCounts, folderCounts,
        setFolderPicker, handleMoveNotesToFolder, flashToast, t, handleMoveFolder, handleCreateFolder, handleRenameFolder,
        handleReorderFolders,
      })}
      {spacePicker && (
        <Suspense fallback={null}>
          <SpacePickerModalLazy
            excludeSpace={spacePicker.excludeSpace}
            onPick={spacePicker.onPick}
            onClose={() => setSpacePicker(null)}
          />
        </Suspense>
      )}
      {createSpaceOpen && (
        <Suspense fallback={null}>
          <CreateSpaceModalLazy onClose={() => setCreateSpaceOpen(false)} />
        </Suspense>
      )}
      {folderDeleteConfirm && (
        <FolderDeleteConfirm
          folders={userSettings.folders}
          id={folderDeleteConfirm.id}
          name={folderDeleteConfirm.name}
          onDelete={(withSubfolders) => {
            const id = folderDeleteConfirm.id;
            setFolderDeleteConfirm(null);
            void handleDeleteFolder(id, withSubfolders);
          }}
          onClose={() => setFolderDeleteConfirm(null)}
        />
      )}
      {renderTagPicker({ tagPickerFor, notes, isNoteLocked, tagCounts, setTagPickerFor, applyTagTo, removeTagFrom })}
      {/* "Change this item?" for a repeating event, from every schedule
          path. */}
      {renderCalendarQuestion({ calendarActions, t })}
      {renderBulkTrashEmpty({ bulkTrashPending, t, dismissBulkTrash })}
      {renderBulkTrash({
        bulkTrashPending, t, setSkipTrashConfirm, executeBulkDeleteForever, skipTrashConfirm, mutateSettings, executeBulkTrash,
        dismissBulkTrash, personaLines,
      })}
      {renderArchiveConfirm({ archivePending, t, skipArchiveConfirm, mutateSettings, setSkipArchiveConfirm, setArchivePending })}
      {renderDuplicateConfirm({ duplicatePending, t, setDuplicatePending, handleBulkDuplicate })}
      {renderDeleteChecked({ deleteCheckedPending, t, setDeleteCheckedPending, applyTaskRewrite })}
      {bulkDeletePending && (
        <ConfirmModal
          title={t('shell:contextMenu.deleteForever')}
          confirmLabel={t('shell:contextMenu.deleteForever')}
          variant="danger"
          onConfirm={() => void executeBulkDelete()}
          onClose={dismissBulkDelete}
        >
          <Trans
            i18nKey="common:emptyTrash.body"
            count={bulkDeletePending.length}
            values={{ count: bulkDeletePending.length }}
            components={{ highlight: <span className="font-medium text-pn" /> }}
          />
          <NeverBackedUpNotice ids={bulkDeletePending} />
        </ConfirmModal>
      )}
      {renderTagConfirm({ tagConfirm, t, setTagConfirm, personaLines })}
      {wikiLinkAmbiguous !== null && (() => {
        const matches = resolveNoteLinkMatches(liveNotes, wikiLinkAmbiguous.title, noteLinkName);
        if (matches.length === 0) return null;
        return (
          <AmbiguousLinkModal
            title={wikiLinkAmbiguous.title}
            matches={matches}
            isNoteLocked={isNoteLocked}
            folderNames={folderNames}
            onSelect={(match) => {
              const heading = wikiLinkAmbiguous.heading;
              setWikiLinkAmbiguous(null);
              if (match.id !== selectedId) revealNote(match);
              if (heading !== null) setPendingHeading({ noteId: match.id, heading });
            }}
            onClose={() => setWikiLinkAmbiguous(null)}
          />
        );
      })()}
      {wikiLinkCreatePending !== null && (
        <ConfirmModal
          title={t('createNote.title')}
          confirmLabel={t('createNote.confirm')}
          variant="info"
          onConfirm={() => void createNoteFromWikiLink(wikiLinkCreatePending)}
          onClose={() => setWikiLinkCreatePending(null)}
        >
          <Trans
            i18nKey="notes:createNote.body"
            values={{ title: wikiLinkCreatePending }}
            components={{ highlight: <span className="font-medium text-pn" /> }}
          />
        </ConfirmModal>
      )}
      {toast && (
        <MilestoneToast milestone={toast} onDismiss={() => setToast(null)} />
      )}
      {reminders.toast}
      <AutoBackupToastSlot onOpenSettings={openAutomaticBackups} />
      {markdownExplain && <MarkdownExplainer onClose={() => setMarkdownExplain(false)} />}
      {markdownDelete && (
        <ConfirmModal
          title={t('shell:markdown.deleteTitle')}
          confirmLabel={t('common:actions.delete')}
          onConfirm={() => void handleMarkdownDelete(markdownDelete)}
          onClose={() => setMarkdownDelete(null)}
        >
          {t('shell:markdown.deleteBody', { name: markdownDelete.adapted.title })}
        </ConfirmModal>
      )}
      {markdownDeleteMany && (
        <ConfirmModal
          title={t('shell:markdown.deleteManyTitle', { count: markdownDeleteMany.length })}
          confirmLabel={t('common:actions.delete')}
          onConfirm={() => void handleMarkdownDeleteMany(markdownDeleteMany)}
          onClose={() => setMarkdownDeleteMany(null)}
        >
          {t('shell:markdown.deleteManyBody')}
        </ConfirmModal>
      )}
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
        mutateSettings, refresh, runSync,
      })}
      {spaceToast && (
        <Snackbar
          actionLabel={t('editor.undo')}
          onAction={() => {
            handleMoveFolderToSpace(spaceToast.id, spaceToast.from);
            window.clearTimeout(spaceToastTimer.current);
            setSpaceToast(null);
          }}
        >
          {t('shell:spaces.movedToSpace', { folder: spaceToast.name, space: spaceName(spaceToast.to) })}
        </Snackbar>
      )}
      {renderSizeToast({ shell, t, undoSplit, notes, handleSplitNote })}
      {renderClipper({ shell, clipper, revealNote, openImageSettings, userSettings, mutateSettings })}
      {importToast && <Snackbar>{importToast}</Snackbar>}
      {burnError && (
        <Snackbar tone="danger" icon={<Fire aria-hidden="true" />}>
          {burnError}
        </Snackbar>
      )}
      {burnTarget && (
        <BurnShareModal
          title={burnTarget.title}
          body={burnTarget.body}
          fields={burnTarget.fields}
          color={burnTarget.color}
          font={burnTarget.font}
          imagesStripped={burnTarget.stripped}
          isMobile={isMobile}
          onCreated={() => recordAdminEvent(supabase, 'export', 'burn')}
          onOpenSync={() => { setBurnTarget(null); setSettingsCategory('me'); setShowSettings(true); }}
          onClose={() => setBurnTarget(null)}
        />
      )}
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
      {feedEvent && (() => {
        const item = calendarFeeds.items.find((n) => n.id === feedEvent.id);
        const feed = item ? calendarFeeds.feedOf(item) : null;
        return item && feed ? (
          <Suspense fallback={null}>
            <FeedEventModalLazy item={item} feed={feed} occurrence={feedEvent.occurrence} onClose={() => setFeedEvent(null)} />
          </Suspense>
        ) : null;
      })()}
      {renderCalendarModal({
        shell, calendarItems, liveNotes, userSettings, spaceFolderList, foldersUnlocked, calendarDays, calendarDefaults, auth,
        setNoteColor, calendarActions, requestTrash,
      })}
      {noteIconId !== null && (
        <Suspense fallback={null}>
          <NoteIconPicker
            noteId={noteIconId}
            name={(() => {
              const n = notes.find((x) => x.id === noteIconId);
              return n ? deriveDisplayTitle(n, isNoteLocked(n)) : '';
            })()}
            settings={userSettings}
            mutateSettings={mutateSettings}
            onSaved={() => void runSync()}
            onClose={() => setNoteIconId(null)}
          />
        </Suspense>
      )}
      {renderQuickSwitcher({
        shell, settingsBag, spacesBag, tagRail, quickAddBag, quickSwitcherBag, switcherNotes, recentItems, isNoteLocked,
        tShell, openInTab, revealNote, handleSelectView, selectBookmarkForEdit, auth, searchInputRef, paletteEntriesRef,
        gatedNoteIds, fileItems, markdownDir, setMarkdownFile, t, setPendingFileScroll, handleNew, handleNewCanvas,
        filesUploadRef, handleNewContact, handleQuickBookmark, handleNewBookmark, clipper, buildNoteMenu, calendar, isMobile,
        foldersUnlocked, handleSelectTag, handleSelectFolder, handleCreateTag, handleCreateFolder, inheritedTags,
        inheritedFolderId, refresh, pendingFocus, helpMenuActions,
      })}
    </div>
    </ViewModeContext.Provider>
    </FormatBarContext.Provider>
    </SpacesContext.Provider>
    </LooksContext.Provider>
    </PersonaNamesContext.Provider>
    </PersonaLinksContext.Provider>
    </CommandPaletteContext.Provider>
  );
}
