import { setCustomHabitsStore } from './habitList';
import { setTaskCheckboxEffects, setTaskConfetti } from './checkboxConfetti';
import { Suspense, useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo, useDeferredValue, useSyncExternalStore, type CSSProperties } from 'react';
import { useTranslation, Trans } from 'react-i18next';
import { CaretRight, Folder, Fire, PILLAR_GLYPHS, NEW_GLYPHS, Calendar as CalendarIcon, CalendarPlus, CalendarX, Ruler, ArrowRight as ArrowRightIcon, ArrowCounterClockwise, BoxArrowDown, BoxArrowUp, Copy, DotsThree, Stack, Pause, Play, iconTrash, iconOpenInTab, iconSideBySide, Shield, LockSimple, LockSimpleOpen, Trash } from './icons';
import { SPACE_ICONS } from './SpaceSwitch';
import { useAuth, type AuthState } from './auth';
import type { SupabaseClient } from '@notes/shared';
import {
  getNote,
  listNotes,
  createNote,
  updateNote,
  updateNoteFrom,
  undoNoteSplit,
  trashNote,
  trashIfEmpty,
  restoreNote,
  permanentlyDelete,
  emptyTrash,
  setStarred,
  setArchived,
  setLocked,
  setPinProtected,
  duplicateNote,
  countUnsyncedNotes,
  normalizeTag,
} from './notesRepo';
import { setAutoLocationWriter } from './autoLocation';
import { LOCATION_KEY, readLocation } from './noteLocation';
import { runAtRestSweep } from './localSweep';
import { FolderPicker } from './FolderPicker';
import { BookmarksList, type BookmarkDraft } from './BookmarksList';
import { ContactsList } from './ContactsList';
import { openExternal } from './openExternal';
import { marketingHomeHref, siteHref } from './siteLinks';
import { helpPath } from './localeRoutes';
import { setSyncPaused, useSyncPaused } from './syncPause';
import { NINJA_DOORS, pickRandom, randomItemPool, type NinjaAction } from './ninjaFeatures';
import { NeverBackedUpNotice, countOnlyOnThisDevice, listNeverBackedUp, maySkipSignOutConfirm } from './neverBackedUp';
import { ReadOnlySkipNotice } from './readOnlyNotice';
import { TagPicker } from './TagPicker';
import { noteLinkKey, noteLinkTarget, parseNoteLinkTarget, resolveNoteLinkMatches } from './noteLinks';
import { noteHeadingsFor } from './noteHeadings';
import { parseLinkBody, buildLinkBody, updateLinkBody, buildLinkKeyMap, duplicateBookmarkId, normalizeUrl, linkDomain } from './linkBody';
import { branchPathLabels, folderCounts as computeFolderCounts, folderPathLabels, folderScope, subtreeIds, UNFILED_ID } from './folders';
import { countTags, sectionNotes } from './sidebarScope';
import { compareTagNames } from './tagOrder';
import { noteHasTag } from './inlineTags';
import { isItemDrag, liveItemIds, readItemDrag } from './itemDrag';
import { FolderGroupLabelsContext, FolderNamesContext, setFolderGroupLabels } from './folderNames';
import { ChipFilterContext } from './chipFilter';
import { SubfoldersSwitchContext } from './ListFilterChips';
import { LooksContext, noteTintVars } from './looks/LookGlyph';
import {
  applyNoteColorChoice,
  feedLookKey,
  importTagColors,
  noteColorChoice,
  noteLookKey,
  noteOwnColor,
  resolveItemColorSource,
  resolveNoteBackgroundColor,
  resolveNoteLook,
  setItemLook,
  type LookAttr,
  type LookColor,
  type NoteOwnColor,
} from './itemStyles';
import { setDeviceLabel } from './deviceLabels';
import { db, reopenDb, type LocalNote } from './db';
import { ConflictModal } from './ConflictModal';
import { detectPlatform, fetchQuotaUsage, heartbeat, onQuotaTick, recalculateQuota, type QuotaUsage } from './devices';
import { storageSecretPromptHere } from './ownStoragePlatform';
import { refreshOwnStorageOpen, resetOwnStorageOpen, setOwnRecordProbe } from './ownStorageRelease';
import { PRO_BASE_STORAGE_BYTES } from './pricing';
import { reportIfPhraseReplaced } from './identity';
import { type EditorHandle } from './Editor';
import { readToolbarPref, writeToolbarPref } from './editorPrefs';
import { DemoBanner } from './DemoBanner';
import { AnnouncementBanner } from './AnnouncementBanner';
import { EarlyPriceBanner } from './EarlyPriceBanner';
import { ProStorageUpgradeBanner } from './ProStorageUpgradeBanner';
import { EARLY_PRICE_BANNER_ID, PRO_1GB_UPGRADE_BANNER_ID } from './announcements';
import { MoveBanner } from './MoveBanner';
import { dropOwnStorageLoader, filesInOwnStorage, notesInStorageNow, notesOutOfReach, notesSyncPaused, onOwnStorageChoice, OWN_STORAGE_CHANGED, ownStorageChoice, ownStorageLoader, ownStorageNow, ownStorageSize, OWN_STORAGE_SEND_WAITING, quotaForFiles, recheckOwnStorage, setOwnStorageLoader, storeOpened, type OwnStorageChoice } from './ownStorageUse';
import { setWikiLinkNavigator } from './NoteLink';
import { readSyncFaults } from './syncFaults';
import {
  resolveWikiLinkStatus,
  setWikiLinkNoteContext,
  setWikiLinkNoteTitles,
  setWikiLinkStatusResolver,
  type WikiLinkStatusResolver,
} from './NoteLinkSuggestion';
import { AmbiguousLinkModal } from './AmbiguousLinkModal';
import { usePushFailures } from './pushFailures';
import { type TagInputHandle } from './TagInput';

import { LogoIcon } from './LogoIcon';
import { TypewriterLine } from './LoadingScreen';
import { alertDefaults, toggleHiddenView,
  loadLocalSettings,
  settingsBinder,
  settingsKeyEpoch,
  updateLocalSettings,
  withCredentialChanges,
  type UserSettings,
  isShownInAll,
} from './userSettings';
import { iconSignOut } from './icons';
import { Button, Checkbox, EmptyState, Kbd, Snackbar } from './ui';
import { activeLocale, intlLocale } from './languages';
import { UpgradeModal, type UpgradeTrigger } from './UpgradeModal';
import { PinGateModal, type PinGatePurpose } from './ProtectedNoteGate';
import { shouldPromptForPin, endExpiredPinWindow, markPinUnlocked, relockNote, isNoteRelocked, clearNoteRelock, gateUntilUnlock, openFreshGates, hasPin, syncPinCache, relockView, clearViewRelock } from './pin';
import { inSection, isProtectableView, keepsSectionOpen, newItemType, protectedSections, sectionOf, shutSectionOfLink, trashRoute, type SectionLockControls, type SectionState } from './sectionLock';
import { SectionGate } from './SectionGate';
import { syncPinWrap } from './pinRecovery';
import { startPinKeepAlive } from './pinKeepAlive';
import { hasBiometricCredential, unlockWithBiometric } from './biometric';
import { canLockNow, clearReopenNote, lockAppNow, rememberOpenNote, reopenNote } from './appReLock';
import { clearLastOpen, readLastList, readLastOpen, rememberSelection, rememberedSelection, useReopenLastOpen, writeLastList, writeLastOpen } from './notesView/listPlace';
import { createNoteVersion } from './noteVersions';
import { keepCurrentText } from './replacedCopies';
import { cardExtrasOf, loginExtrasOf, sshExtrasOf, withCardExtras, withLoginExtras, withSshExtras } from './loginExtras';
import { isVaultItemType } from './vaultExpiry';
import { withTrackerContent } from './editStamp';
import { HoverLabel } from './HoverLabel';
import { useNoteEditing } from './useNoteEditing';
import { useSyncOrchestrator } from './useSyncOrchestrator';
import { useShellAppearance, applyLineSpacing, applyNestedNumbers, applyCheckedTaskStyle, isFreeTheme, paintedSlot, setThemeSpace } from './theme';
import { formatDay, formatInstant, setDatePrefs } from './intlFormat';
import { searchBodyTerms, searchSeedCandidates, gatedSearchCopy, searchIndexReady } from './search';
import { localAccessShown } from './cliRelease';
import type { BridgeController, BridgeRuntimeStatus } from './bridge/bridgeHost';
import { textTermsMatcher } from './textMatch';
import { useIndexSync, useSearchIndexSync } from './searchIndexSync';
import { RELATED_INDEX, isRelatedSource, suggestionPairKey } from './relatedLoader';
import { setPairHidden } from './dismissedSuggestions';
import type { GraphLens } from './graph/GraphModal';
import { MEANING_INDEX, pluginsShown, restorePlugins, useMeaningState } from './onDeviceAi';
import { stopAllJobs, stopJobsForNote, useJobs } from './plugins/jobs';
import { SuggestChips } from './plugins/SuggestChips';
import { PluginSheetHost } from './plugins/PluginSheetHost';
import { closePluginSheet, openPluginSheet, usePluginRequest } from './plugins/pluginDoors';
import { JournalCalendarCard, type CalendarCardExtras } from './JournalCalendar';
import { addWidget, clearOwnHome, dashboardWidgets, hasOwnHome, homeKeyFor, writeDashboardSetting } from './dashboard/dashboardLayout';
import { MARKDOWN_NOTE_TYPES } from './noteTypes';
import { DashboardEnvContext, type DashboardEnv } from './dashboard/env';
import { fromLockedRead } from './settingsSeal';
import { setCheckInCardShown, setMedicationCardShown, useCheckInCardShown, useMedicationCardShown } from './checkInCardSwitch';
import { BackRow } from './ui/BackRow';
import { itemDragSelection } from './NoteRow';
import { nextCelebration, type NewMilestone } from './milestones';
import { pendingRatingMilestones } from './ratingPrompt';
import { DonationModal } from './DonationModal';
import { MilestoneToast } from './MilestoneToast';
import { RateModal } from './RateModal';
import { SeasonalEffectHost, useThemeBuilder } from './notesView/useThemeBuilder';
import { useFormatBar } from './notesView/useFormatBar';
import { FormatBarContext } from './formatBarContext';
import { UploadProgressModal } from './UploadProgressModal';
import { ExportProgressModal } from './ExportProgressModal';
import { useKeyboardShortcuts } from './useKeyboardShortcuts';
import { useMultiSelect } from './useMultiSelect';
import {
  ContextMenu,
  useContextMenu,
  isEditableTarget,
  shouldUseBrowserDefault,
  isTouchContextMenu,
  optsOutOfAppMenu,
  type ContextMenuItem,
} from './ContextMenu';
import { footerCounts } from './stats';
import { formatBytes } from './formatBytes';
import { formatFileSize, validateAttachment } from './attachmentValidation';
import { usePinExpiryPoll } from './usePinExpiryPoll';
import { useShutViews } from './useShutViews';
import { countWords } from './wordCountUtils';
import { isDemoMode, proUnlocked } from './demo';
import { clearNeverSynced, isUnsyncedLocalVault, useLocalTruthOnly, useUnsyncedLocalVault } from './localOnly';
import { feedSpace, firstRootIn, folderSpaces, foldersIn, inSpace, readActiveSpace, saveActiveSpace, setFeedSpace, type Space, type SpaceView } from './spaces';
import type { ImportTarget } from './import/destination';
import { useViewMode, ViewModeContext } from './viewMode';
import { SHOW_PHRASE_ONCE_KEY } from './authStorage';
import { trustAwareStorage } from './trustStorage';
import { recordAdminEvent } from './adminEvents';
import { prepareBurnPayload } from './burnShare';
import { ImageStore, readImageSizes, listImageSizes } from './imageStore';
import { EmptyTrashModal } from './EmptyTrashModal';
import { DeleteNoteModal } from './DeleteNoteModal';
import { ConfirmModal } from './ConfirmModal';
import { setImageStore, setImageUploadContext, storePictureWithOutcome } from './EncryptedImage';
import { IMAGE_REF_PREFIX } from './mediaRefs';
import { useClipper } from './notesView/useClipper';
import type { BookmarkClip } from './BookmarkItem';
import { currentImageOptions, setImagePolicy } from './imageProcessing';
import { AttachmentStore } from './attachmentStore';
import { setAttachmentStore, setAttachmentUploadContext } from './EncryptedAttachment';
import { gcOnNoteDelete, gcOnNotesDelete, markVersionActivity, sweepLocalOnlyBlobGC } from './imageGC';
import { useTrashAutoPurge } from './useTrashAutoPurge';
import {
  extractAllTasks,
  relocateTask,
  selectTaskNotes,
  toggleTaskInNote,
  appendQuickTask,
  appendTaskToListOrQuickTasks,
  formatSharedTaskLine,
  appendToNote,
  appendLinesToBody,
  canUncheckAllTasks,
  uncheckAllTasksInNote,
  canDeleteCheckedTasks,
  countTasks,
  deleteCheckedTasksInBody,
  deleteCheckedTasksInNote,
  canSortTasksByStatus,
  sortTasksByStatusInNote,
  setTaskReminderInNote,
  setTaskPriorityInNote,
  type TaskItem,
} from './tasks';
import type { TaskReminder } from './taskReminderSyntax';
import { withPriority, type TaskPriority } from './taskPrioritySyntax';
import { noteIdFromTaskReminderId } from './taskReminders';
import { useIsMobile, useHasPhoneBar, useIsTouchDevice } from './useIsMobile';
import { startCount } from './dayCount';
import { useNoteScroll } from './notesView/useNoteScroll';
import { NewButtonDock, type NewMenuOption } from './NewButton';
import { isSoftKeyboardDevice, suppressSoftKeyboard, createLongPressGuard } from './softKeyboard';
import { useKeyboardOpen } from './useKeyboardOpen';
import { useEscapeToClose, closeTopOverlay, hasOpenOverlay } from './useEscapeToClose';
import { useEdgeSwipe, EDGE_START_PX } from './useEdgeSwipe';
import { PullToSyncContext } from './pullToSync';
import { SwipeRowActionsContext, closeOpenSwipeRow, hasOpenSwipeRow, type SwipeRowAction } from './swipeRow';
import {
  SIDEBAR_WIDTH_DEFAULT, SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX,
  LIST_WIDTH_DEFAULT, LIST_WIDTH_MIN, LIST_WIDTH_MAX,
  SIDEBAR_VIEWPORT_CAP, LIST_VIEWPORT_CAP,
  EDITOR_DOCK_DEFAULT, EDITOR_DOCK_MIN, EDITOR_DOCK_STORE_MAX, GRID_DOCK_MIN,
  STRIPS_W, DOCK_SIDEBAR_RESERVE, DOCK_GRID_RESERVE,
} from './usePaneResize';
import { useShellLayout } from './notesView/useShellLayout';
import { useMarkdownPillar } from './notesView/useMarkdownPillar';
import { useCalendarPillar } from './notesView/useCalendarPillar';
import { useCalendarActions } from './notesView/useCalendarActions';
import { askForRemindersOnce, useReminders } from './notesView/useReminders';
import { birthdayIn, markSeen } from './reminders';
import type { QuickAdd, QuickAddType } from './quickAdd';
import { dayNumber, liveOccurrence, scheduleOf, shiftDay, withSchedule } from './schedule';
import { dayAtNoon, firstWeekday } from './MonthGrid';
import { useTabActions } from './notesView/useTabActions';
import { openEditorBody } from './flushStash';
import { useSteppedWidth } from './useElementSize';
import { fitsSourcePreview } from './sourcePreviewButtons';
import { otherSide, pairView, pairWith, usePaneRevision, type Side } from './notesView/sideBySide';
import { keepsEmptyPane, keepsOpenItem, listScopeKey } from './notesView/closedPane';
import { useSpaceMoves } from './notesView/useSpaceMoves';

import { setAndroidBackHandler } from './androidBack';
import { TagsRail } from './TagsRail';
import type { SidebarBrowseData } from './SidebarBrowse';
import type { FolderSortDir, FolderSortField } from './folders';
import { VIEW_NOTE_TYPES, isFilterExclusiveView, isViewShown, viewForFilterPick, type VaultFilter, type View } from './views';
import { matchesVaultFilter, vaultKindCounts } from './loginBody';
import { hiddenAtZero, reopenView, resolveStartView, setViewOrder, sidebarViewRows, viewRows } from './viewRows';
import { useItemHistory } from './itemHistory';

// A sibling of the editor that mounts only while open, never above it, so its
// Suspense boundary cannot disconnect the editor (see the Markdown imports).
// The chunk loads a moment after sign-in and is then rendered directly: a lazy
// component suspends on its first render even with its chunk in, and React
// holds the reveal that follows for its 300 ms throttle.
// A chunk that cannot load (offline, before it was ever fetched) closes the
// switcher and loads again on the next open, never the crash screen.
const loadQuickSwitcher = () => import('./QuickSwitcher');
const QuickSwitcherLazy = lazyModal(() => loadQuickSwitcher().then((m) => m.default));
// The Calendar pillar's two panes load on first open, so the boot chunk
// carries neither, and are fetched a moment after sign-in, so a Calendar
// first opened offline (or from Ninja) still opens. A pane that cannot load
// leaves its place empty until the next open.
// Spec: docs/internal/specs/calendar-pillar-spec.md (step 1)
const loadCalendarPane = () => import('./CalendarPane');
const loadCalendarAgenda = () => import('./CalendarAgenda');
const CalendarPaneLazy = lazyPart(() => import('./CalendarPane').then((m) => m.default));
// Loaded only while a dead man's switch wipe waits for an answer: no boot cost.
const DmsReturnModalLazy = lazyPart(() => import('./notesView/DmsReturnModal').then((m) => m.DmsReturnModal));
const OwnStoragePausedBannerLazy = lazyPart(() => import('./OwnStoragePausedBanner').then((m) => m.OwnStoragePausedBanner));
// Own storage step 3, S5: a developer build only (decision 8), so a release build has no chunk of it.
const OwnStorageNoReachNoticeLazy = lazyPart(() => import('./OwnStorageNoReachNotice').then((m) => m.OwnStorageNoReachNotice));
// Loaded only while the mass delete guard holds a pull for an answer.
const MassDeleteModalLazy = lazyPart(() => import('./notesView/MassDeleteModal').then((m) => m.MassDeleteModal));
const NoteIconPicker = lazyModal(() => import('./looks/NoteIconPicker').then((m) => m.NoteIconPicker));
// Loaded only when an event of a subscribed calendar is opened (#619).
const FeedEventModalLazy = lazyModal(() => import('./FeedEventModal').then((m) => m.default));
// Loaded only when the calendar's Subscribe button is clicked (#619).
const CalendarAgendaLazy = lazyPart(() => import('./CalendarAgenda').then((m) => m.default));
// The automatic backup pane imports Settings parts (CommandLinePane's Step and
// what it pulls), so its toast and its after-export line load only when shown.
// Spec: docs/internal/plans/auto-backup.md (section 10)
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
// Home's widgets load when Home first draws. Spec: docs/internal/specs/dashboard.md (section 8)
const DashboardLazy = lazyPart(() => import('./dashboard/Dashboard').then((m) => m.default));
// Spec: docs/internal/specs/note-shortcuts.md (6.1): only a shortcut opened in a
// computer browser loads it.
const ShortcutDesktopBar = lazyPart(() => import('./ShortcutOffer').then((m) => m.ShortcutDesktopBar));
let QuickSwitcherLoaded: typeof import('./QuickSwitcher').default | null = null;

import { NEW_MENU_PICKS } from './notesView/contextMenus';
import {
  canOpenFullScreen,
  DEFAULT_FULL_SCREEN_SCALE,
  readFullScreenScale,
  startOsFullScreen,
  stepFullScreenScale,
  writeFullScreenScale,
  type FullScreenScale,
} from './fullScreen';
import { CREATE_PREFIX, asWebAddress } from './switcherQuery';
import { buildContactBody, emptyContact } from './contactBody';
import { COMMAND_PREFIX, CommandPaletteContext, type CommandPaletteContextValue, type PaletteEntry } from './commandPalette';
import { getLiveEditorActions } from './editorCommands';
import { PALETTE_COMMANDS, PALETTE_ICONS, type PaletteCommand } from './useKeyboardShortcuts';
import { keyText } from './shortcutMatch';
import type { TFunction } from 'i18next';
import { CollapsedSidebar } from './CollapsedSidebar';
import { buildFileUses, buildLinkIndex } from './connectionsIndex';
import { formNotesText } from './vaultBody';
import { FilesList, extractFileItems, fileItemMediaRef, isPictureFileItem, visibleFileItems, type FileType } from './FilesList';
import { collectAllBlobUuids, computeVaultStorage } from './vaultStorage';
import { MediaOverlays } from './notesView/MediaOverlays';
import type { MediaRef } from './mediaRefs';
import {
  type ScopedListPrefsStore,
  type ListPrefs,
  type ListPrefsStore,
  prefsScopeOf,
  scopedPrefs,
  pruneScopedPrefs,
  setScopedPrefs,
  resolvePrefs,
  viewToPillar,
} from './listPrefs';
import { orderNotesForGroup } from './ListGroupHeader';
import { parseDay } from './localDate';
import {
  compareNotes,
  deriveDisplayTitle,
  deriveTitleFromContent,
  hasStructuredBody,
  isKnownNoteType,
  isPlaceholderTitle,
  noteLinkName,
  deriveExcerpt,
  filterNotesByListSearch,
  isWeekJournal,
  getMondayIso,
  journalTitle,
  toLocalIso,
  VAULT_EMPTY_BODIES,
  TASK_LIST_EMPTY_BODY,
  isNoteEmpty,
  runBehindGate,
  gateExportAll,
  opensBookmarkOnClick,
  weekReflectionFor,
  conflictShownWhileGated,
  editedAtOf,
  journalDatePatch,
  schedulePatch,
  calendarIndex,
  isOnCalendar,
  itemsDatedAs,
  journalDaysIndex,
  entryDayOf,
  isCheckIn,
  journalDateOf,
  estimateBlobBytes,
  type DayEntry,
} from './notesViewUtils';
import { useCalendarFeeds } from './notesView/useCalendarFeeds';
import { feedIdOf, isFeedItemId, type CalendarFeeds } from './calendarFeeds';
import { sessionTokenOf } from './sessionToken';
import i18n from './i18n';
import { kanbanEmptyBody } from './kanbanLayout';
import { emptyDrawingBody } from './drawing/scene';
import { DrawingVersion } from './drawing/DrawingItem';
import { CheckInCard } from './CheckInCard';
import { MedicationCard } from './MedicationCard';
import { setTrackerHistory, trackerHistoryOf } from './trackerLastLogged';
import { TrackerFocusLinkContext, setTrackerFocus, useTrackerFocus, type TrackerFocus } from './trackerFocusStore';
import { setCalendarTrackers, useCalendarTrackers } from './calendarLegend';
import type { FocusEngine } from './trackerFocus';
import { TrackerIcon } from './trackers/TrackerIcon';
import { CHECK_IN_REMINDER_ID, CheckInUnitsContext, checkInCardNotes, checkInEntry, checkInLogged, checkInOwnGate, reusableCheckInForDay, useCheckInReminder, useCheckInSkipped } from './checkIn';
import { MEDICATION_REMINDER_PREFIX, medicationReminderItems, useMedicationReminders } from './medicationReminders';
import { historyDaysOf } from './medicationDoses';
import { useToday } from './ListGroupHeader';
import type { NoteConflict } from './sync';
import { activeMedications, trackersEqual, type JournalTrackerData, type MedicationLogEntry } from './trackerTypes';
import { BurnShareModal } from './notesView/BurnShareModal';
import { useUpdateAvailable } from './updateAvailable';
import { FullFooter, MiniFooter, SidebarFooterRow, type FooterStats, type FooterStorage } from './notesView/AppFooter';
import { useTagActions } from './notesView/useTagActions';
import { useFolderActions } from './notesView/useFolderActions';
import { useFilesUpload } from './notesView/useFilesUpload';
import {
  buildSettingsCategories,
  StatsModal,
  GraphModal,
  AboutModal,
  FeedbackModal,
  SecurityModal,
  SyncOptionsModal,
  ClipPageModal,
  NoteHistoryModal,
  ImportModal,
  SettingsShell,
  AppearanceSheet,
  SETTINGS_SECTION_ICONS,
  PasswordGeneratorModal,
} from './notesView/settingsCategories';
import type { TrackerSetupTab } from './TrackerConfig';
import { ProActivationPendingBanner } from './notesView/ProActivationPendingBanner';
import { CryptoPaymentBanner } from './notesView/CryptoPaymentBanner';
import { PhraseNotSavedBanner } from './notesView/PhraseNotSavedBanner';
import { ReleaseNoticeBanner } from './notesView/ReleaseNoticeBanner';
import { ReleaseApprovalBanner } from './notesView/ReleaseApprovalBanner';
import { PresenceGateRemovedBanner } from './notesView/PresenceGateRemovedBanner';
import { SnapshotForbiddenBanner } from './notesView/SnapshotForbiddenBanner';
import { StoragePastDueBanner } from './notesView/StoragePastDueBanner';
import { useExports, type ExportProgress } from './notesView/useExports';
import { useAutoBackupRunner, useBackupLive } from './autoBackup/runner';
import { BACKUP_REMINDER_ID, backupReminderItem } from './autoBackup/reminder';
import { useAutoBackupState } from './autoBackup/store';
import { isPhone as isPhoneApp } from './autoBackup/destination';
import { deviceLabelOf } from './deviceLabels';
import { createContextMenuBuilders } from './notesView/contextMenus';
import { MobileDrawer } from './notesView/MobileDrawer';
import { NoteEditorPane } from './notesView/NoteEditorPane';
import { MAC_DRAG_PROPS } from './macTitlebar';
import TabStrip from './notesView/TabStrip';
import { MobileTabsSheet } from './notesView/MobileTabsSheet';
import { useOpenItemsInTabs, useOpenTabs } from './notesView/useOpenTabs';
import type { PinnedTabsSetting } from './pinnedTabs';
import { headerLayoutForWidth, type QuickActionsTier } from './notesView/NoteQuickActions';
import { QuotaExceededBanner } from './notesView/QuotaExceededBanner';
import { isStorageConfigured } from './paddle';
import { SyncErrorBanner } from './notesView/SyncErrorBanner';
import { SessionExpiredModal } from './notesView/SessionExpiredModal';
import { getDmsWipe, subscribeDmsWipe } from './dms';
import { getRefusedDelete, getTombstoneHold, subscribeTombstoneHold } from './massDelete';
import { lazyModal, lazyPart, prefetchChunk } from './chunkLoad';
import { SignOutConfirmModal } from './notesView/SignOutConfirmModal';
import { SignOutUnsentModal } from './notesView/SignOutUnsentModal';
import { liveSignOutUploadDeps, uploadBeforeSignOut } from './signOutUpload';
import { FolderDeleteConfirm } from './notesView/FolderDeleteConfirm';
import { NotesList, type ListTrackerFocus } from './NotesList';
// Static, NOT lazy. Making these four lazy is the obvious way to keep the
// pillar out of the boot chunk, and it crashes the app: a Suspense boundary
// anywhere above `MarkdownFilePane` lets React disconnect and reconnect the
// subtree, TipTap's `useEditor` destroys the editor on the disconnect and does
// not rebuild it, and the reconnected effects then reach through a destroyed
// instance (`editor.commands` throws inside TipTap's own getter, where the
// `if (!editor)` guard cannot see it - a destroyed editor is still truthy).
// The cost of keeping them static is recorded in the two budgets in
// vite.config.ts. Spec: docs/contrib/bundle-size.md (chunk gzip budgets raised to cover these four staying static)
import { MarkdownListPane } from './markdownFolder/MarkdownListPane';
import { MarkdownFilePane } from './markdownFolder/MarkdownFilePane';
import { readOpenedFile } from './markdownFolder/adapter';
import { openFailedText } from './markdownFolder/fileAccess';
import { MarkdownRail } from './markdownFolder/MarkdownRail';
import { MarkdownExplainer, MarkdownPitch } from './markdownFolder/MarkdownExplainer';
import { MarkdownDefaultAppCard } from './markdownFolder/MarkdownDefaultApp';
import { markdownDefaultAppSupported } from './markdownFolder/defaultApp';
import { publishShareCatalog, useShareInbox, type ShareApproval, type SharedItem, type ShareOrg } from './useShareInbox';
const ShareApprovalModalLazy = lazyModal(() => import('./ShareApprovalModal').then((m) => m.ShareApprovalModal));
import { clipTrackers } from './clipLink';
import { CLIP_PICTURES_EVENT, clipLabels, readClipPictures, resultText } from './clipMessages';
import TasksList from './TasksList';
import { offersDesktopApp, peekPendingShortcut, setShortcutOpener, shortcutNoun, shortcutUrl, takePendingShortcut, type ShortcutTarget } from './noteShortcut';
import { useShortcutDeepLinks } from './useShortcutDeepLinks';
import { takeLegacyImportDismissal } from './ImportPrompt';
import { TRAY_SETTINGS_EVENT, useTrayMode } from './trayMode';
import { NINJA_TOGGLE_EVENT, QUICK_NOTES_ADDED_EVENT } from './ninjaShortcut';
import { hasLiveSignIn, isLivePhrase, signInStamp, signedOutSince } from './liveSignIn';
import { attachRemoteNinja, openBoxNoteMode, registerNinjaHost, remoteNinjaClosed } from './ninjaHost';
import { canUseHealthSync } from './healthSyncRelease';
import { hasPulledClean, useRestoreGate, wipeGenerationNow } from './pullState';
import { isLocalTruthOnly } from './localOnly';
import type { HealthMetricId } from './healthSyncTypes';
import type { HealthSyncActions } from './HealthSyncSection';

/** Does a plain note created from this pillar land somewhere the user can see
 *  it? A pillar that answers `false` renders something other than the notes
 *  list, so the note is made silently in the background and the click looks
 *  like it did nothing - `handleNew` bounces to 'all' first (#46b). Written as
 *  a total Record rather than an `if` on one view name so that adding a pillar
 *  to `View` fails to compile until it answers here: the Files-only condition
 *  shipped the identical bug a second time when the Markdown pillar arrived.
 *  Journal, tasks, starred and vault answer `true` - each creates its own type
 *  and shows it in place - and trash hides its "New Note" button entirely. */
const NEW_NOTE_IS_VISIBLE: Record<View, boolean> = {
  all: true,
  home: true,
  // Home lists no items, but a new item opens beside it and Home stays the
  // view. Spec: docs/internal/specs/dashboard.md (section 2)
  dashboard: true,
  journal: true,
  starred: true,
  trash: true,
  tasks: true,
  vault: true,
  files: false,
  markdown: false,
  bookmarks: false,
  contacts: false,
  // The Calendar creates an event, which opens in its own pane.
  calendar: true,
  // The Drawings view creates a drawing and lists it.
  drawings: true,
  // A new note is never born archived, so it lands in Notes instead.
  archive: false,
};

type Authed = Extract<AuthState, { status: 'authenticated' }>;

/** The size toast: a note just passed the sync limit, or a split it can undo. */
type SizeToast =
  | { kind: 'over'; noteId: string; title: string }
  | { kind: 'split'; noteId: string; newId: string; title: string; head: string; tail: string; original: string; newUpdatedAt: string };

/** "Split note" runs on a plain note that can be edited and has no PIN gate. */
function canSplitNote(n: LocalNote): boolean {
  return (n.type ?? 'note') === 'note' && n.locked !== 1 && n.pinProtected !== 1 && n.trashed !== 1;
}

/**
 * How long after an app open the rating ask may appear. Long enough that
 * the app has painted and the first sync has had its say, short enough
 * that the user is still in the same sitting.
 * Spec: docs/internal/specs/rating-prompt-handoff.md
 */
const RATING_ASK_DELAY_MS = 4000;
// After the rating ask has had its turn, so the toast and the modal never open together.
const CELEBRATION_DELAY_MS = RATING_ASK_DELAY_MS + 2000;

/**
 * How far a note has to run past its scroller before the editor's find pill
 * appears. One comfortable line, so a note hovering on the boundary does not
 * flicker the pill while somebody types.
 * Spec: docs/internal/design-decisions.md (the editor corner holds only controls that can hide themselves)
 */
const NOTE_OVERFLOW_SLACK_PX = 40;


/** The row each door to Settings › Wellness lands on. */
const TRACKER_SETUP_ROW: Record<TrackerSetupTab, string> = {
  trackers: 'trackers.setup',
  questions: 'trackers.habitQuestions',
  custom: 'trackers.custom',
  factors: 'trackers.factors',
  medications: 'trackers.medications',
  checkIn: 'calendar.checkInReminder',
  health: 'trackers.healthSync',
};
/** The related index's input before the first note opens. */
const NO_NOTES: LocalNote[] = [];

/**
 * The tag row (undo and redo, the Hide/Show toggle) is pinned to the top, and
 * the editor's own sticky toolbar is pushed down by its height so the two bars
 * stack instead of overlapping. The height is measured live (tags wrap) and
 * written to `--pn-tagrow-h` on the content column, which the toolbar reads
 * for its sticky `top`. One per editor side.
 */
function stickyTagRow(): (node: HTMLDivElement | null) => void {
  let observer: ResizeObserver | null = null;
  let column: HTMLElement | null = null;
  let queries: MediaQueryList[] = [];
  let onLine: (() => void) | null = null;
  return (node) => {
    observer?.disconnect();
    if (onLine) for (const mq of queries) mq.removeEventListener('change', onLine);
    queries = [];
    onLine = null;
    if (!node) {
      column?.style.removeProperty('--pn-tagrow-h');
      column = null;
      return;
    }
    const col = node.closest('[data-content-col]') as HTMLElement | null;
    column = col;
    // A row that scrolls with the note (a phone, a short screen) pushes
    // nothing down: the bars under it stick at the top, so the offset is 0.
    const apply = () => col?.style.setProperty('--pn-tagrow-h', getComputedStyle(node).position === 'sticky' ? `${node.offsetHeight}px` : '0px');
    apply();
    observer = new ResizeObserver(apply);
    observer.observe(node);
    // The window crossing the phone line or the short line changes the row's
    // position without changing its size; these are the row's own two tests.
    onLine = apply;
    queries = [window.matchMedia('(max-width: 767px)'), window.matchMedia('(max-height: 500px)')];
    for (const mq of queries) mq.addEventListener('change', apply);
  };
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

  const isMobile = useIsMobile();
  const touchScreen = useIsTouchDevice();
  const updateAvailable = useUpdateAvailable();
  const keyboardOpen = useKeyboardOpen();
  const mobileTabIndex = isMobile ? -1 : undefined;
  // Every item in the store. Readers take `notes` below, the same list with
  // the items of a shut section left out; only writers and whole-store
  // paths (backups, exports, import duplicates) read this one.
  const [allNotes, setNotes] = useState<LocalNote[]>([]);
  // The at-rest sweep: one idle-delayed pass per session converts any
  // plaintext backlog. Module-scoped and deliberately not cancelled on
  // unmount - a re-lock keeps keys in memory and the sweep continues.
  // Spec: docs/internal/specs/local-at-rest.md (section 5.3)
  useEffect(() => {
    const timer = window.setTimeout(() => void runAtRestSweep(), 4000);
    return () => window.clearTimeout(timer);
  }, []);
  // True when the local IndexedDB read failed even after a reopen+retry.
  // Drives a fallback UI so a dead DB never leaves a silent blank screen
  // (iOS standalone resume bug, #112).
  const [loadError, setLoadError] = useState(false);
  // An app-lock re-lock unmounts this view, and a lock's reload ends the page,
  // so the note that was open comes back through appReLock rather than
  // through any state React kept. Null on every other mount, including a cold
  // start. Forgotten once mounted: a render React throws away (a suspend)
  // reads it again. Spec: docs/contrib/biometric-unlock.md (section 3.3)
  const [selectedId, setSelectedId] = useState<string | null>(reopenNote);
  useEffect(() => clearReopenNote(), []);
  /** The open note as of the latest render, for callbacks that run later. */
  const latestSelectedIdRef = useRef(selectedId);
  latestSelectedIdRef.current = selectedId;
  // The share sheet's open question, answered by ShareApprovalModal.
  const [shareAsk, setShareAsk] = useState<{ items: SharedItem[]; resolve: (choice: ShareApproval) => void } | null>(null);
  /** The note a `[[note-link]]` click just jumped to, held until the list
   *  catches up. `navigateToNoteByTitle` drops the filters that hide its
   *  target, but the list does not always widen in the same render: the
   *  search runs through `useDeferredValue`, so `displayNotes` still holds
   *  the old, narrow result set when the auto-select effect fires. Without
   *  this the effect read a fresh jump as a stale selection and replaced it,
   *  which is what made a note-link look dead under a filter.
   *
   *  A note restored after a re-lock needs the identical protection for the
   *  identical reason, one render earlier: the list is still empty while it
   *  loads from IndexedDB, and the auto-select effect would read the restored
   *  note as a stale selection and clear it before it ever appeared. */
  const linkTargetRef = useRef<string | null>(selectedId);
  // Items open as tabs above the editor (md+) or in the phone tab switcher (< md).
  // Spec: docs/internal/specs/note-tabs.md
  const [openItemsInTabs] = useOpenItemsInTabs();
  const [mobileTabsOpen, setMobileTabsOpen] = useState(false);
  const [quickSwitcherInTab, setQuickSwitcherInTab] = useState(false);
  /** Set once when an RLS-rejected snapshot insert is detected (Pro
   *  lapsed mid-edit). Banner is dismissible; the flag persists for
   *  the rest of the session so we don't re-prompt on every edit.
   *  See gap #6. */
  const [snapshotForbidden, setSnapshotForbidden] = useState(false);
  const [snapshotBannerDismissed, setSnapshotBannerDismissed] = useState(false);
  /** Set when `refreshProStatus` exhausts its 18 s poll without seeing
   *  Pro flip on. The user paid but nothing visibly changed - surface
   *  a friendly banner so they know to wait or contact support, not
   *  double-purchase. See gap #23. */
  const [proActivationPending, setProActivationPending] = useState(false);
  // `search` updates once per typing pause, not per keystroke - the
  // input itself echoes from local state inside ListSearchInput (#130).
  // The deferred wrapper lets the input's last echo paint before the
  // expensive query render (MiniSearch + re-sort, ~400 ms at 5k items)
  // commits.
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [showStats, setShowStats] = useState(false);
  const [showGraph, setShowGraph] = useState<null | { lens?: GraphLens; focusId?: string | null; tick: number }>(null);
  /** The tracker page Statistics opens on, from a door in Journals or the
   *  Calendar; cleared when the window closes.
   *  Spec: docs/internal/specs/tracker-focus-771.md (section 5) */
  const [statsTracker, setStatsTracker] = useState<string | null>(null);
  /** The tracker in focus in Journals, and the trackers the Calendar shows
   *  on its days; both kept on this device. */
  const trackerFocus = useTrackerFocus();
  const calendarTrackers = useCalendarTrackers();
  const [showAbout, setShowAbout] = useState<false | { tab?: 'about' | 'rating' }>(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const [showRate, setShowRate] = useState(false);
  const [showSyncOptions, setShowSyncOptions] = useState(false);
  const [syncOptionsSection, setSyncOptionsSection] = useState<'overview' | 'keyCustody'>('overview');
  useEffect(() => { if (!showSyncOptions) setSyncOptionsSection('overview'); }, [showSyncOptions]);
  const [showAppearance, setShowAppearance] = useState(false);
  // SecurityModal replaces the old Phrase+PinPrompt pair. `null` =
  // closed; the object tells the modal which tab to open on.
  const [showSecurity, setShowSecurity] = useState<
    null | { tab: 'pin' | 'phrase' | 'biometric'; reason?: 'protect' }
  >(null);
  // UpgradeModal opens from Settings and from any Pro-gated action.
  // The optional trigger biases the intro copy so the user knows
  // what they just tried to do.
  const [showUpgrade, setShowUpgrade] = useState<null | { trigger: UpgradeTrigger }>(null);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  // A dead man's switch wipe this device has not answered yet (dms.ts).
  const dmsWipe = useSyncExternalStore(subscribeDmsWipe, getDmsWipe, () => null);
  // Notes a pull held back because too many were deleted at once (massDelete.ts).
  const tombstoneHold = useSyncExternalStore(subscribeTombstoneHold, getTombstoneHold, () => null);
  // A delete with a bad seal that the pull refused, not yet told (massDelete.ts).
  const refusedDelete = useSyncExternalStore(subscribeTombstoneHold, getRefusedDelete, () => null);
  // Note-options "..." menu state. `null` = closed.
  const [showNoteOptions, setShowNoteOptions] = useState(false);
  const noteOptionsButtonRef = useRef<HTMLButtonElement | null>(null);
  // PIN verification overlay - stores a callback to run on success.
  // The note whose gate is open only so its protection can come off. Both
  // menus set it; the gate clears it once the user removes or backs out.
  const [removeProtectionFor, setRemoveProtectionFor] = useState<string | null>(null);
  /**
    * Take the protection off a note, behind the same check that opens it.
    *
    * The fingerprint is asked for HERE, inside the click, because a browser
    * raises the OS prompt only under a user gesture - a prompt fired from an
    * effect one tick later can be refused, and refused silently. A pass takes
    * the lock off with no screen change at all. Anything else falls through to
    * the note's gate, which offers the finger again and the PIN beside it.
    */
  async function requestRemoveProtection(id: string) {
    // The gate stands in for an open editor, and the editor that comes back
    // mounts from the notes array: write the typing still in its save delay
    // and move the buffer into the array first, or it mounts on the body from
    // before that typing and its first save drops it.
    editorRef.current?.flushPendingSave();
    flushEditingBodyRef.current();
    setSelectedId(id);
    // The screen changes FIRST. The OS sheet is drawn over whatever is already
    // there, so prompting before this left the user confirming a disable while
    // looking at the unlock screen, and a pass then took the lock off with
    // nothing on screen having acknowledged the request.
    setRemoveProtectionFor(id);
    if (!hasBiometricCredential()) return;
    // Still inside the click, ahead of the first await, which is what lets the
    // browser raise the prompt at all.
    const phrase = await unlockWithBiometric(
      t('security:lockScreen.unlockWithBiometrics'),
      t('common:actions.cancel'),
    );
    // A refusal leaves the disable screen standing, where the same finger and
    // the PIN are both one press away.
    if (!phrase) return;
    setRemoveProtectionFor(null);
    void handleSetPinProtected(id, false);
  }
  // Note history modal - open for a specific note id. Pro only.
  const [historyForNoteId, setHistoryForNoteId] = useState<string | null>(null);
  // Bump this to force re-evaluation of shouldPromptForPin - React
  // doesn't know sessionStorage has changed otherwise. We bump on
  // successful unlock and on a slow poll so expired timeouts re-lock
  // any currently-open protected note.
  const [pinUnlockVersion, setPinUnlockVersion] = useState(0);
  // Protecting a note gates it at once instead of at the end of the unlock
  // window, so the switch has a visible effect: the pane shows the gate and
  // the row drops its preview. The gate is kept in sessionStorage beside the
  // window (`gateUntilUnlock` in pin.ts), so a reload keeps it (RFS #215);
  // markUnlocked opens it, after which the shared timer governs again.

  /** Everything an unlock does: refresh the shared timer, tell React the
   *  timer moved, and drop the instant gate a fresh protect put on. */
  function markUnlocked() {
    // The editor mounts again behind the gate, from the notes array: move the
    // text typed before the gate closed into it first, or the editor shows
    // the body from before that typing.
    flushEditingBodyRef.current();
    markPinUnlocked();
    openFreshGates();
    setPinUnlockVersion((v) => v + 1);
  }
  /** Lock (#723): shut this one protected note now. The PIN window stays
   *  open for the others. Typed text goes into the notes array first, as on
   *  an unlock, because the editor unmounts behind the gate. */
  function lockNote(id: string) {
    flushEditingBodyRef.current();
    relockNote(id);
    setPinUnlockVersion((v) => v + 1);
  }
  /** The PIN on a note's own gate: that note follows the window again, and
   *  the window opens as on every unlock. A note another Lock shut stays shut. */
  function unlockNote(id: string) {
    clearNoteRelock(id);
    markUnlocked();
  }
  /** Gate a copy of a note the PIN guards right now until the next unlock.
   *  The copy carries the protection, and this keeps a note protected in
   *  this unlock window from being read through its copy. */
  function gateCopy(id: string) {
    gateUntilUnlock(id);
    setPinUnlockVersion((v) => v + 1);
  }
  // The subscribed calendar's event open read-only, and the calendar's
  // Subscribe window (#619).
  const [feedEvent, setFeedEvent] = useState<{ id: string; occurrence?: string } | null>(null);
  const [importExportModal, setImportExportModal] = useState<
    { open: false } | { open: true; tab: 'import' | 'export' | 'restore'; file?: File }
  >({ open: false });
  const [showShareMenu, setShowShareMenu] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  // A door's tracker page is for that one opening of Settings.
  useEffect(() => { if (!showSettings) setStatsTracker(null); }, [showSettings]);
  // The password generator on its own, from the Vault's New menu and Ninja:
  // it copies, it fills no field.
  const [showGenerator, setShowGenerator] = useState(false);
  const syncPaused = useSyncPaused();
  const unsyncedLocalStore = useUnsyncedLocalVault();
  const unsyncedLocal = Boolean(auth.localOnly) || unsyncedLocalStore;
  // Settings opened on one pane without the category rail (SettingsShell `solo`).
  const [settingsSolo, setSettingsSolo] = useState(false);
  // Every way Settings closes ends solo, so the next door opens it whole.
  useEffect(() => {
    if (!showSettings) {
      setSettingsSolo(false);
    }
  }, [showSettings]);
  // Deep-link target for SettingsShell (e.g. the storage banner opens it
  // straight to the Storage pane). Undefined = land on the default category.
  const [settingsCategory, setSettingsCategory] = useState<string | undefined>(undefined);
  // A row inside that pane to land on (the quick switcher opens a setting).
  const [settingsRow, setSettingsRow] = useState<{ id: string; tab?: string; flash?: boolean } | undefined>(undefined);
  // Bumped by a door that can be used while Settings is open: the window
  // reads its target once, so it starts again on the new one.
  const [settingsLanding, setSettingsLanding] = useState(0);
  // Clear the deep-link target whenever Settings closes, so a later open
  // from the gear / shortcut lands on the default category. Closing can
  // happen from many embedded panes, so reset here rather than per-site.
  // Set when the user arrived by clicking the sync status, so the
  // ID & Sync pane runs the verification without a second click. Cleared
  // with the deep-link target below.
  const [settingsAutoVerify, setSettingsAutoVerify] = useState(false);
  // Set when Protect needs a PIN first: the PIN tab says why. Cleared with
  // the deep-link target below.
  const [settingsSecurityReason, setSettingsSecurityReason] = useState<'protect' | undefined>(undefined);
  const [preselectHealthMetric, setPreselectHealthMetric] = useState<HealthMetricId | undefined>(undefined);
  useEffect(() => {
    if (!showSettings) {
      setSettingsCategory(undefined);
      setSettingsRow(undefined);
      setSettingsAutoVerify(false);
      setSettingsSecurityReason(undefined);
      setPreselectHealthMetric(undefined);
    }
  }, [showSettings]);
  /** "Synced" is a claim; this is how the user gets it checked. */
  const openSyncVerify = useCallback(() => {
    setSettingsCategory('me');
    setSettingsAutoVerify(true);
    setShowSettings(true);
  }, []);
  const [importToast, setImportToast] = useState<string | null>(null);
  /** Show a transient toast and clear it again. The Markdown pillar reports
   *  every one of its disk failures this way, and hand-rolling the pair at each
   *  call site is how one of them ends up without the clear. */
  // The size toast: once per note when it passes the 1 MB sync limit, and
  // after a split, with its Undo. Spec: docs/internal/specs/note-size-limit.md
  const [sizeToast, setSizeToast] = useState<SizeToast | null>(null);
  const sizeToastTimer = useRef(0);
  const sizeToastShown = useRef(new Set<string>());
  function showSizeToast(next: SizeToast) {
    window.clearTimeout(sizeToastTimer.current);
    setSizeToast(next);
    sizeToastTimer.current = window.setTimeout(() => setSizeToast(null), 8000);
  }
  /** The first time a note is over the sync limit, by the editor's measure
   *  or by a push that refused it, one toast says so and offers the split. */
  const noteOverLimit = (id: string) => {
    if (sizeToastShown.current.has(id)) return;
    sizeToastShown.current.add(id);
    const n = latestNotesForToast.current.find((x) => x.id === id);
    if (!n || n.trashed === 1) return;
    showSizeToast({ kind: 'over', noteId: id, title: n.title });
  };
  const pushFailures = usePushFailures();
  useEffect(() => {
    for (const f of pushFailures.values()) if (f.reason === 'too_large') noteOverLimit(f.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- noteOverLimit only reads refs and sets state
  }, [pushFailures]);
  function flashToast(message: string) {
    setImportToast(message);
    window.setTimeout(() => setImportToast(null), 3000);
  }
  // A part of the app that never loaded is asked for while offline or blocked:
  // the page does not reload into an error page, so say why nothing opened.
  useEffect(() => {
    const offline = () => flashToast(t('shell:offline.notLoaded'));
    const failed = () => flashToast(t('shell:offline.chunkBlocked'));
    window.addEventListener('pn:chunk-offline', offline);
    window.addEventListener('pn:chunk-failed', failed);
    return () => {
      window.removeEventListener('pn:chunk-offline', offline);
      window.removeEventListener('pn:chunk-failed', failed);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- flashToast only sets state
  }, [t]);
  const [burnTarget, setBurnTarget] = useState<
    ({ title: string; color: LookColor | null } & NonNullable<ReturnType<typeof prepareBurnPayload>>) | null
  >(null);
  const [burnError, setBurnError] = useState<string | null>(null);
  /**
   * The view the app opens on, from the Start in setting.
   *
   * Read straight from local storage rather than from the userSettings state
   * below, because that hook is declared further down and hook order is fixed.
   * The read is pure and the blob is already in memory, so paying for it twice
   * at mount costs nothing.
   *
   * Consumed once, here. A settings blob that arrives later from another
   * device does NOT move the person to a different list: by then they are
   * looking at one. A choice made elsewhere applies at the next cold start,
   * and anything that navigates on its own - a file association, an OAuth
   * return, a search hit - runs after mount and simply lands on top.
   * Spec: docs/internal/specs/start-view.md (cold start only)
   */
  // With "Reopen where I left off" on, the list open at the last quit (#828)
  // takes the start view's place: its view, and its folder while that still
  // exists. Spec: docs/internal/specs/keep-my-place.md (section 3)
  const [lastList] = useState(() => {
    const saved = readLastList();
    if (!saved) return null;
    const stored = loadLocalSettings();
    const reopened = reopenView(saved.view, stored.hiddenViews);
    if (!reopened) return null;
    const folder = reopened !== 'dashboard' && stored.folders.some((f) => f.id === saved.folder) ? saved.folder : null;
    return { view: reopened, folder };
  });
  const [view, setView] = useState<View>(() => {
    if (lastList) return lastList.view;
    const stored = loadLocalSettings();
    return resolveStartView(stored.startView, stored.hiddenViews);
  });
  /** Vault sub-filter: narrow by item type within the vault view. */
  const [vaultFilter, setVaultFilter] = useState<VaultFilter>('all');
  /** Files pillar type filter - lifted here so it survives FilesList
   *  unmount/remount when the ternary swaps component types. */
  const [fileFilter, setFileFilter] = useState<FileType>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  /** Pro folders: active folder filter - the sibling of selectedTag.
   *  Ephemeral navigation state (per-session, like tag selection). */
  const [selectedFolder, setSelectedFolder] = useState<string | null>(lastList?.folder ?? null);
  useEffect(() => writeLastList({ view, folder: selectedFolder }), [view, selectedFolder]);
  const [toast, setToast] = useState<NewMilestone | null>(null);
  const [donationReason, setDonationReason] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);
  // Covers the sign-out gap with a full-screen notice: signOut() awaits a
  // final sync + device revoke + local wipe before the view flips, which
  // otherwise looks like a frozen app for a second or two.
  const [signingOut, setSigningOut] = useState(false);
  /** A chosen sign-out first waits for its upload (signOutUpload.ts):
   *  'uploading' while it runs, with Cancel; 'unsent' when it could not
   *  finish, which asks before anything is wiped. */
  const [signOutUpload, setSignOutUpload] = useState<'uploading' | 'unsent' | null>(null);
  const signOutUploadAbort = useRef<AbortController | null>(null);
  const [signOutDontRemind, setSignOutDontRemind] = useState(false);
  /** Unsynced notes (dirty 1 or 2), and pictures or files the server does
   *  not hold, counted when the sign-out confirm opens - drive its warning. */
  const [unsyncedCount, setUnsyncedCount] = useState(0);
  const [unsyncedFiles, setUnsyncedFiles] = useState(0);
  /** The unsynced rows that exist on this device only, listed in the
   *  sign-out confirm so the person sees what a chosen sign-out costs. */
  const [neverBackedUpNotes, setNeverBackedUpNotes] = useState<Array<{ id: string; title: string }>>([]);
  // Hydrated from localStorage; remote sync overwrites on mount if newer.
  const [userSettings, setUserSettings] = useState<UserSettings>(() => {
    const loaded = loadLocalSettings();
    // NOTE: the legacy per-device PIN migration that ran here was
    // removed. Its source keys are the same localStorage keys
    // syncPinCache writes, so on a shared browser it adopted the
    // PREVIOUS account's PIN into a brand-new account's synced
    // settings (foreign PIN prompt on the phrase tab, PIN hash leaked
    // across accounts). syncPinCache also clears the stale cache when
    // the loaded settings carry no PIN.
    //
    // Skip entirely in demo: the PIN cache and wrapped-phrase keys are
    // demo-bucketed (credentialKey, pin.ts and biometric.ts), and the demo
    // keeps no synced PIN to follow.
    if (!isDemoMode()) {
      syncPinCache(loaded);
      // The wrap follows the cached settings the same way the hash cache
      // above does, in both directions. The phrase rides along so the
      // removal direction cannot leave this device with no door.
      void syncPinWrap(loaded, auth.status === 'authenticated' ? auth.phrase : undefined, settingsKeyEpoch());
    }
    return loaded;
  });
  // Every list of views reads the person's sidebar order (viewRows.ts). Set
  // during render, not in an effect, so no surface draws the old order first.
  setViewOrder(userSettings.viewOrder);
  // Section lock: items of a shut section leave the list here, once, before
  // any view, count, search input, tab or widget reads it. The section's own
  // view shows its gate instead of a list, so nothing below needs them.
  // Spec: docs/internal/specs/section-lock.md (section 6)
  const protectedViews = useMemo(() => protectedSections(userSettings.protectedViews), [userSettings.protectedViews]);
  const shutViews = useShutViews(protectedViews, userSettings.pinTimeoutMinutes);
  const notes = useMemo(
    () => (shutViews.size ? allNotes.filter((n) => !inSection(n, shutViews)) : allNotes),
    [allNotes, shutViews],
  );
  const latestNotesForToast = useRef(notes);
  latestNotesForToast.current = notes;
  // Tag sort control (persisted). Field = what to sort by, dir = asc/desc.
  // 'entries' sorts by number of notes carrying the tag.
  type TagSortField = 'name' | 'modified' | 'entries';
  type TagSortDir = 'asc' | 'desc';
  // Default is 'entries' descending: the most-used tags float to the
  // top where they're easiest to click. Anyone who prefers alphabetical
  // can switch and we'll remember it.
  const [tagSortField, setTagSortFieldState] = useState<TagSortField>(() => {
    const v = typeof window !== 'undefined'
      ? window.localStorage.getItem('privacynotes.tagSort.field')
      : null;
    return v === 'name' || v === 'modified' || v === 'entries' ? v : 'entries';
  });
  const [tagSortDir, setTagSortDir] = useState<TagSortDir>(() => {
    const v = typeof window !== 'undefined'
      ? window.localStorage.getItem('privacynotes.tagSort.dir')
      : null;
    return v === 'asc' ? 'asc' : 'desc';
  });
  // Picking a different field starts it in its natural direction: Name A to
  // Z, the counts and dates biggest or newest first. The direction is one
  // value for all three, so keeping it made Name read Z to A after Entries
  // (issue #611). Picking the field already active keeps the user's toggle.
  const setTagSortField = useCallback((field: TagSortField) => {
    if (field === tagSortField) return;
    setTagSortFieldState(field);
    setTagSortDir(field === 'name' ? 'asc' : 'desc');
  }, [tagSortField]);

  // ESC-to-close for overlays that don't have their own modal component
  // (the mobile drawer registers its own inside MobileDrawer)
  useEscapeToClose(() => setShowShareMenu(false), showShareMenu);

  useEffect(() => {
    window.localStorage.setItem('privacynotes.tagSort.field', tagSortField);
  }, [tagSortField]);
  useEffect(() => {
    window.localStorage.setItem('privacynotes.tagSort.dir', tagSortDir);
  }, [tagSortDir]);

  // Live prefs - resolve per-pillar so each view can own its own copy
  // (bookmarks, files, journal, vault). Falls back to global, plus that
  // pillar's starting delta, when no copy exists.
  //
  // Memoized because `resolvePrefs` returns a FRESH object for any pillar
  // carrying a delta, and this value is a dependency of the list's sort and
  // filter memo below. Unmemoized it re-sorted the whole library on every
  // render.
  //
  // A folder or tag that remembers its own settings ("Keep for this
  // folder" or "for this tag") replaces Global while it is the one filter
  // open, in the lists that read Global.
  // Spec: docs/internal/design-decisions.md (per-folder and per-tag list settings)
  const prefsScope = viewToPillar(view as any) === 'global' ? prefsScopeOf(selectedFolder, selectedTag) : null;
  const scopeEntry = scopedPrefs(userSettings.scopedListPrefs, prefsScope);
  const listPrefs: ListPrefs = useMemo(
    () => scopeEntry?.prefs ?? resolvePrefs(userSettings.listPrefs, viewToPillar(view as any)),
    [userSettings.listPrefs, view, scopeEntry]
  );

  function handleListPrefsChange(nextStore: ListPrefsStore) {
    mutateSettings((prev) => ({ ...prev, listPrefs: nextStore }));
  }

  // Every write also drops the entries of folders and tags deleted here or
  // elsewhere. A tag lives while a note carries it; before the notes load
  // nothing tells, so a tag entry is kept then.
  function handleScopedListPrefsChange(next: ScopedListPrefsStore) {
    mutateSettings((prev) => {
      const folders = new Set(prev.folders.map((f) => f.id));
      folders.add(UNFILED_ID);
      const live = (scope: string) => {
        if (scope.startsWith('folder:')) return folders.has(scope.slice(7));
        const tag = scope.slice(4);
        return notes.length === 0 || notes.some((n) => n.deleted === 0 && noteHasTag(n, tag, isNoteLocked(n)));
      };
      return { ...prev, scopedListPrefs: pruneScopedPrefs(next, live) };
    });
  }

  // Mirror showDoneTasks onto synced settings. Local alias keeps all
  // the existing render sites untouched while the source of truth
  // lives on `userSettings.tasksShowDone`.
  const showDoneTasks = userSettings.tasksShowDone;
  function setShowDoneTasks(updater: boolean | ((v: boolean) => boolean)) {
    mutateSettings((prev) => ({
      ...prev,
      tasksShowDone: typeof updater === 'function' ? updater(prev.tasksShowDone) : updater,
    }));
  }

  /**
   * Whether a note is currently gated behind the PIN. True iff the user
   * marked it PIN-protected, AND either it was protected since the last
   * unlock, or `shouldPromptForPin` says we're outside the unlock window.
   *
   * React re-renders on every `setPinUnlockVersion` bump (the poll
   * poll, when the answer changed, and the unlock handler both call it), which is how the UI
   * stays in sync with the sessionStorage unlock timestamp - the
   * state value itself is never read, only its "something changed"
   * signal.
   */
  function isNoteLocked(n: LocalNote): boolean {
    // An item of a shut section, met by a whole-store path (an export, a
    // backup): behind the gate like a protected note.
    if (shutViews.size && inSection(n, shutViews)) return true;
    if (n.pinProtected !== 1) return false;
    if (isNoteRelocked(n.id)) return true;
    // No PIN set yet? Still gate the note. The bootstrap branch of
    // ProtectedNoteGate walks the user through setting one.
    if (!hasPin()) return true;
    return shouldPromptForPin(userSettings.pinTimeoutMinutes);
  }
  /** Whether an item is protected by the PIN at the flag/section level, open
   *  window or not: every unencrypted Settings backup or bulk export asks
   *  fresh when any item it carries matches (#978). Pinned in
   *  tests/lockGateWiring.test.ts. */
  function isItemProtected(n: LocalNote): boolean {
    return n.pinProtected === 1 || (protectedViews.length > 0 && inSection(n, protectedViews));
  }
  const isNoteLockedRef = useRef(isNoteLocked);
  isNoteLockedRef.current = isNoteLocked;
  const graphIsNoteLocked = useCallback((n: LocalNote): boolean => {
    void shutViews;
    void userSettings.pinTimeoutMinutes;
    void pinUnlockVersion;
    return isNoteLockedRef.current(n);
  }, [shutViews, userSettings.pinTimeoutMinutes, pinUnlockVersion]);
  usePinExpiryPoll(userSettings.pinTimeoutMinutes, () => setPinUnlockVersion((v) => v + 1));
  // The note the history window is open on. It closes (render below) when
  // the note is gone or its PIN gate shuts again, so decrypted versions of a
  // guarded item never stay on screen past the unlock window.
  const historyNote = historyForNoteId ? notes.find((n) => n.id === historyForNoteId) : undefined;

  // The full-text index follows this state - see searchIndexSync.ts. A note
  // the PIN guards right now goes in as its stored title and its tags, never
  // its body or a name its body spells (gatedSearchCopy), and goes back in
  // whole once its gate opens, which changes the key below. The version feeds the displayNotes
  // memo so a search recomputes right after the index catches up.
  const gatedIdsKey = notes.filter(isNoteLocked).map((n) => n.id).join(' ');
  const searchInput = useMemo(() => {
    if (!gatedIdsKey) return notes;
    const gated = new Set(gatedIdsKey.split(' '));
    return notes.map((n) => (gated.has(n.id) ? gatedSearchCopy(n) : n));
  }, [notes, gatedIdsKey]);
  const searchIndexVersion = useSearchIndexSync(searchInput);

  // Which items link to which, for the Connections panel, and which notes use
  // each file item, for Files and the file's panel (#852). One build for both.
  // A locked note answers to its gated name, so the locked set keys the memo.
  // Deferred: the scan reads every body, and a save must not wait for it.
  // Spec: docs/internal/issues/0351.md (Spec), docs/internal/issues/0852.md
  const deferredLinkNotes = useDeferredValue(notes);
  const liveLinkNotes = useMemo(() => deferredLinkNotes.filter((n) => n.trashed === 0), [deferredLinkNotes]);
  const linkIndex = useMemo(
    () => buildLinkIndex(liveLinkNotes, {
      nameOf: (n) => noteLinkName(n, isNoteLocked(n)),
      // A contact or a login links from its notes field.
      isSource: (n) => !hasStructuredBody(n.type) || n.body.includes('[['),
      textOf: (n) => (hasStructuredBody(n.type) ? formNotesText(n) : n.body),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isNoteLocked changes identity every render; gatedIdsKey carries what it reads.
    [liveLinkNotes, gatedIdsKey],
  );
  const fileUses = useMemo(() => buildFileUses(liveLinkNotes, linkIndex), [liveLinkNotes, linkIndex]);

  // The related notes of the Connections panel follow the same state, from
  // the notes that may be listed there: live markdown notes, never one behind
  // a PIN. The index starts with the first note opened, so a session that
  // opens none never pays for it. Spec: docs/internal/specs/related-notes.md
  const [relatedArmed, setRelatedArmed] = useState(false);
  useEffect(() => {
    if (selectedId || showGraph) setRelatedArmed(true);
  }, [selectedId, showGraph]);
  const relatedInput = useMemo(() => {
    if (!relatedArmed || !userSettings.linkSuggestions) return NO_NOTES;
    const gated = new Set(gatedIdsKey.split(' '));
    return notes.filter((n) => isRelatedSource(n) && !gated.has(n.id));
  }, [notes, gatedIdsKey, relatedArmed, userSettings.linkSuggestions]);
  const deferredRelatedInput = useDeferredValue(relatedInput);
  const relatedWordsVersion = useIndexSync(deferredRelatedInput, RELATED_INDEX);
  // The meaning index (part 2, Smart connections): the same notes,
  // once the user turned the on-device model on for this device.
  const meaningOn = useMeaningState().status === 'on';
  // A plugin job stops, its result with it, when its note is deleted, locked
  // or PIN-guarded, and when this view closes (sign-out). A job with no note
  // (a door with none, beta #240 item 4) has no note to check. The request
  // of an open sheet goes at the close too, so the next view opens no sheet
  // by itself (beta #218, PR #247).
  // Spec: docs/internal/plans/plugins.md (section 3.1)
  const pluginJobs = useJobs();
  // A door gives its job the note it sits in (beta #240 item 4); the viewer's
  // door names none and takes the note open in the pane.
  const pluginRequest = usePluginRequest();
  useEffect(() => {
    if (!pluginJobs.length) return;
    const gated = new Set(gatedIdsKey.split(' '));
    const live = new Map(notes.map((n) => [n.id, n]));
    for (const job of pluginJobs) {
      if (!job.noteId) continue;
      const n = live.get(job.noteId);
      if (!n || n.deleted || n.trashed || gated.has(job.noteId)) stopJobsForNote(job.noteId);
    }
  }, [pluginJobs, notes, gatedIdsKey]);
  useEffect(() => () => {
    stopAllJobs();
    closePluginSheet();
  }, []);
  useEffect(() => restorePlugins(auth.isPro), [auth.isPro]);
  // With Settings > Plugins, the meaning index is fed whenever Smart
  // connections is on, from boot, so Find duplicates and the tag and folder
  // suggestions work with Suggested connections off and before a note opens.
  // Spec: docs/internal/plans/plugins.md (section 5, The meaning index)
  const pluginsFeed = pluginsShown();
  const meaningInput = useMemo(() => {
    if (!pluginsFeed || !meaningOn) return NO_NOTES;
    const gated = new Set(gatedIdsKey.split(' '));
    return notes.filter((n) => isRelatedSource(n) && !gated.has(n.id));
  }, [pluginsFeed, meaningOn, notes, gatedIdsKey]);
  const deferredMeaningInput = useDeferredValue(meaningInput);
  const meaningVersion = useIndexSync(pluginsFeed ? deferredMeaningInput : meaningOn ? deferredRelatedInput : NO_NOTES, MEANING_INDEX);
  // Both counters only grow, so their sum bumps whenever either index changes.
  const relatedIndexVersion = relatedWordsVersion + meaningVersion;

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
    spaceFolderForNew,
    fileFocusRef,
    notesListCollapsed,
    setSidebarCollapsed,
    setNotesListCollapsed,
  });
  // Zen mode is intentionally NOT persisted: it's a "get out of my way
  // right now" gesture, not a layout preference. Reloads exit it so the
  // user isn't stuck wondering where the UI went.
  const [zenMode, setZenMode] = useState(false);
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
  // Spec: docs/internal/design/ui-patterns.md section 39 (persistent chrome sits in the flow, never floating)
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
  // Personal and Work: a filter of the lists, never of sync or export.
  // Spec: docs/internal/specs/spaces.md
  const spacesOn = foldersUnlocked && userSettings.spaces;
  const [storedSpace, setStoredSpace] = useState<SpaceView>(readActiveSpace);
  const setActiveSpace = useCallback((space: SpaceView) => {
    setStoredSpace(space);
    saveActiveSpace(space);
  }, []);
  // Keep the painted color theme aligned with the open space (or All while
  // Spaces is off). useLayoutEffect paints before the frame draws so switching
  // spaces never lags a frame behind the sidebar.
  const themeSpace: SpaceView = spacesOn ? storedSpace : 'all';
  useLayoutEffect(() => {
    setThemeSpace(themeSpace);
  }, [themeSpace]);
  // The space the lists show, or null while Spaces is off or All is open:
  // then every list reads every item. A new item made in All lands in
  // Personal, so `activeSpace` is where new items go.
  const filterSpace: Space | null = spacesOn && storedSpace !== 'all' ? storedSpace : null;
  const activeSpace: Space = filterSpace ?? 'personal';
  const otherSpace: Space | null = filterSpace && (filterSpace === 'work' ? 'personal' : 'work');
  const spaceOfFolder = useMemo(
    () => folderSpaces(userSettings.folders, userSettings.itemStyles),
    [userSettings.folders, userSettings.itemStyles],
  );
  const spaceFolderList = useMemo(
    () => (filterSpace ? foldersIn(userSettings.folders, spaceOfFolder, filterSpace) : userSettings.folders),
    [filterSpace, userSettings.folders, spaceOfFolder],
  );
  // The import window's "Add to" row: every folder, by space.
  const importTarget = useMemo<ImportTarget | undefined>(
    () => (foldersUnlocked
      ? { folders: userSettings.folders, spaceOf: spacesOn ? spaceOfFolder : null, openSpace: filterSpace }
      : undefined),
    [foldersUnlocked, userSettings.folders, spacesOn, spaceOfFolder, filterSpace],
  );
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
  // Refs for tab order: title input → tags input → editor body.
  const titleInputRef = useRef<HTMLTextAreaElement | null>(null);
  const tagInputRef = useRef<TagInputHandle | null>(null);
  const editorRef = useRef<EditorHandle | null>(null);
  const drawingFlushRef = useRef<(() => void) | null>(null);
  const sideEditorRef = useRef<EditorHandle | null>(null);
  const sideDrawingFlushRef = useRef<(() => void) | null>(null);
  // Jump-to-file: set when a file row is clicked in the Files pillar; once
  // the target note's editor is mounted, scroll to the attachment/image and
  // flash it (GitHub #167). State (not a ref) so the effect below re-runs
  // when a new target is set while the same note is already open.
  // `rename` rides along so the Files pillar's Rename row waits on the same
  // gate: the field is opened by the chip inside the live editor, so it
  // cannot run until that editor is mounted and settled.
  const [pendingFileScroll, setPendingFileScroll] = useState<{ noteId: string; uuid: string; rename?: boolean } | null>(null);
  // Jump-to-heading, the same wait for a note-link to `[[Note#Heading]]`:
  // the note opens, then its heading scrolls to the top and flashes. A
  // closed lock keeps the target until the note is unlocked here.
  // A shortcut names its heading by a code instead of its words.
  const [pendingHeading, setPendingHeading] = useState<
    { noteId: string; heading: string; code?: undefined } | { noteId: string; code: string; heading?: undefined } | null
  >(null);
  useEffect(() => {
    if (!pendingHeading) return;
    if (selectedId !== pendingHeading.noteId) {
      setPendingHeading(null);
      return;
    }
    const handle = editorRef.current;
    if (!handle) return;
    if (pendingHeading.code !== undefined) handle.scrollToHeadingCode(pendingHeading.noteId, pendingHeading.code);
    else handle.scrollToHeading(pendingHeading.heading, () => flashToast(t('editor:noteLink.headingNotFound')));
    setPendingHeading(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingHeading, selectedId, pinUnlockVersion]);
  useEffect(() => {
    if (!pendingFileScroll) return;
    // User moved on to a different note - drop the stale target.
    if (selectedId !== pendingFileScroll.noteId) {
      setPendingFileScroll(null);
      return;
    }
    // Editor not mounted yet (PIN gate showing, or mid note-switch). Keep
    // the target; pinUnlockVersion bumps re-run this effect after unlock.
    const handle = editorRef.current;
    if (!handle) return;
    if (pendingFileScroll.rename) handle.startRenameFile(pendingFileScroll.uuid);
    else handle.scrollToFile(pendingFileScroll.uuid);
    setPendingFileScroll(null);
  }, [pendingFileScroll, selectedId, pinUnlockVersion]);
  // Jump-to-text, the twin of the file jump above (GitHub #288): the open
  // note follows the list search. Whenever the query settles or the open
  // note changes under an active query, the word the index matched in that
  // note's body goes to the editor, which opens the find bar on it - no
  // click needed, so a note that was already open lights up as the query is
  // typed. Several words are the phrase itself; one word goes in the
  // index's own spelling, so "grow" opens on "growth" and a one-letter typo
  // on the word as written (searchSeedCandidates); a title-only or tag-only
  // hit has nothing the editor can show and seeds nothing. An emptied query
  // closes the bar the search opened and no other. The nudge is a row click
  // (handleSelectNote).
  const [searchJumpNudge, setSearchJumpNudge] = useState(0);
  const [pendingSearchTerm, setPendingSearchTerm] = useState<{ noteId: string; candidates: string[]; exactTag?: boolean } | null>(null);
  const latestNotesForJumpRef = useRef(notes);
  latestNotesForJumpRef.current = notes;
  useEffect(() => {
    if (deferredSearch.trim()) {
      if (!selectedId) return;
      const candidates = searchSeedCandidates(deferredSearch, searchBodyTerms(deferredSearch, selectedId));
      if (candidates.length > 0) setPendingSearchTerm({ noteId: selectedId, candidates });
      return;
    }
    if (selectedTag && selectedTag !== '__untagged__' && selectedId) {
      const note = latestNotesForJumpRef.current.find((n) => n.id === selectedId);
      if (note && !hasStructuredBody(note.type) && !isNoteLockedRef.current(note)) {
        // Hand directly to highlightSearch({ exactTag: true }), which inspects
        // the live ProseMirror doc (even before the 300ms save debounce flushes)
        // and closes any seeded bar cleanly if the note only carries a header tag.
        setPendingSearchTerm({ noteId: selectedId, candidates: [`#${selectedTag}`], exactTag: true });
        return;
      }
    }
    editorRef.current?.clearSearchHighlight();
  }, [deferredSearch, selectedTag, selectedId, searchJumpNudge, gatedIdsKey]);
  // The hand-off waits for the editor the way the file jump does: state, not
  // a ref, so a PIN gate or a mid-switch re-runs it once the editor exists.
  // Both clears are guarded: when a query moves the selection, the effect
  // above queues the new note's seed in the same commit this one retires the
  // old note's, and a plain null here would retire both.
  useEffect(() => {
    if (!pendingSearchTerm) return;
    const retire = () => setPendingSearchTerm((cur) => (cur === pendingSearchTerm ? null : cur));
    if (selectedId !== pendingSearchTerm.noteId) {
      retire();
      return;
    }
    const handle = editorRef.current;
    if (!handle) return;
    handle.highlightSearch(pendingSearchTerm.candidates, pendingSearchTerm.exactTag ? { exactTag: true } : undefined);
    retire();
  }, [pendingSearchTerm, selectedId, pinUnlockVersion]);
  const [editorFocused, setEditorFocused] = useState(false);
  /** Where to put the caret once the editor remounts after a refused stale
   *  save (#497) or a pull of another device's version (#760), or null for a
   *  remount that leaves the focus alone. */
  const refocusAfterRemountRef = useRef<{ source: boolean; at: number } | null>(null);
  /** The caret of the open note's editor, rich or source, when it has focus. */
  function caretInOpenEditor(noteId: string): { source: boolean; at: number } | null {
    if (noteId !== latestSelectedIdRef.current) return null;
    const active = document.activeElement;
    if (active instanceof HTMLTextAreaElement && active.hasAttribute('data-pn-source')) {
      return { source: true, at: active.selectionStart };
    }
    const editor = editorRef.current?.getEditor();
    return editor && editor.isFocused ? { source: false, at: editor.state.selection.from } : null;
  }
  const [titleFocused, setTitleFocused] = useState(false);
  // True when the editor header is too narrow to fit the pin/share/trash
  // shortcut icons without crowding the title; they collapse into the "..."
  // menu so the title keeps priority. Measured on the header row (below).
  // How much of the quick-action pill the header row can carry: nothing, the
  // three note-behavior icons, or all seven. The pill is a shortcut into the
  // "..." menu, which keeps every one of these rows at every width.
  const [quickActionsTier, setQuickActionsTier] = useState<QuickActionsTier>(0);
  const [headerCompact, setHeaderCompact] = useState(false);
  const [headerShowCalendar, setHeaderShowCalendar] = useState(true);

  /**
   * Whether the open note runs past its own scroller. The editor's find pill
   * floats over the note text, so it draws itself only when the note is long
   * enough to have somewhere to scroll to; on a note that fits, the corner is
   * empty. Nothing else keys off this.
   *
   * The gap is a hysteresis band, not a rounding guard. A note sitting on the
   * boundary grows and shrinks by a line as the caret wraps, and a bare
   * `scrollHeight > clientHeight` test makes the pill blink on and off while
   * somebody types. One comfortable line of slack costs nothing: a note that
   * only just overflows has nothing worth finding in it either.
   * Spec: docs/internal/design/ui-patterns.md (section 80)
   */
  const [bodyOverflows, setBodyOverflows] = useState(false);
  const scrollerObserverRef = useRef<ResizeObserver | null>(null);
  const scrollerNodeRef = useRef<HTMLDivElement | null>(null);
  // The same node as state, for the phone bar's scroll listener.
  const [noteScrollerEl, setNoteScrollerEl] = useState<HTMLDivElement | null>(null);
  /**
   * Read the open note's height against its scroller, and make sure we are
   * watching whatever is currently inside it.
   *
   * The column is re-resolved on every pass rather than captured once. The
   * scroller survives a note switch, so the callback ref fires only on the
   * first note; a column captured then can be replaced underneath us, and a
   * ResizeObserver holding the old one reports a note that never changes
   * size. `observe` on an element already watched is a no-op, so re-asking
   * costs nothing and self-heals after a swap.
   */
  const measureBodyOverflow = useCallback(() => {
    const node = scrollerNodeRef.current;
    const ro = scrollerObserverRef.current;
    if (!node || !ro) return;
    const col = node.querySelector('[data-content-col]');
    if (col) ro.observe(col);
    setBodyOverflows(node.scrollHeight - node.clientHeight > NOTE_OVERFLOW_SLACK_PX);
  }, []);
  const setNoteScroller = useCallback((node: HTMLDivElement | null) => {
    scrollerObserverRef.current?.disconnect();
    scrollerObserverRef.current = null;
    scrollerNodeRef.current = node;
    setNoteScrollerEl(node);
    if (!node) { setBodyOverflows(false); return; }
    // The scroller's own box stops changing once the pane is sized, so the
    // column inside it is what reports a note crossing the line as it is
    // written. Both are watched: the scroller for a pane resize, the column
    // for the text.
    const ro = new ResizeObserver(() => measureBodyOverflow());
    ro.observe(node);
    scrollerObserverRef.current = ro;
    measureBodyOverflow();
  }, [measureBodyOverflow]);
  // One per side of two items side by side, so a focus swap never takes the
  // height away from the side that loses the focus.
  const stickyTagRows = useMemo(() => ({ left: stickyTagRow(), right: stickyTagRow() }), []);
  // Formatting-toolbar visibility lives here (not in Editor) so the Hide/Show
  // toggle can render inline on the tag row instead of overlapping the note.
  const [toolbarVisible, setToolbarVisible] = useState<boolean>(() => readToolbarPref());
  const toggleToolbar = useCallback(() => {
    setToolbarVisible((v) => {
      const next = !v;
      writeToolbarPref(next);
      return next;
    });
  }, []);
  // Zen force-hides the formatting toolbar for a clean writing surface; to use
  // markdown formatting the user exits zen. No in-zen toggle by design.
  /** True when the body editor is focused on mobile - collapses tracker pills. */
  const mobileEditing = isMobile && editorFocused;
  /** True when any on-screen keyboard is up on mobile - hides footer/header. */
  const mobileKeyboard = isMobile && keyboardOpen;
  // The soft keyboard is up, on any touch screen: a tablet in landscape is
  // not "mobile" by width, and kept its footer above the keys. The footers
  // and the editor's bottom bar read this; the drawer's swipe keeps its own
  // narrower test.
  const softKeyboardUp = keyboardOpen && (isMobile || touchScreen);
  // Where the caret lands once a freshly created item has rendered. A note,
  // a journal entry and a task list open in the body: the words come first,
  // and the first line names the note when no title is typed. A bookmark and
  // a vault item open in the title, the one field their form leaves empty.
  // A ref, not a call: the header and the editor only mount after React
  // re-renders with the new selectedId, so the effect below consumes it.
  // Fix: GitHub #329 (a new note opens in the body, not the title)
  const pendingFocus = useRef<'title' | 'body' | null>(null);
  /**
   * Put the caret in the body of the open note. The rich editor is the usual
   * home; the markdown source view has no handle, so its textarea is reached
   * by name, the way handleHistory reaches it.
   */
  const focusBody = useCallback(() => {
    if (editorRef.current) {
      editorRef.current.focus();
      return;
    }
    document.querySelector<HTMLTextAreaElement>('textarea[data-pn-source]')?.focus();
  }, []);
  // Focus the Tasks quick-add input next render (used when "New Task" is
  // picked from the right-click menu - we swap the view and want the
  // cursor to land in the input so the user can just start typing).
  const pendingTaskInputFocus = useRef(false);
  const taskInputRef = useRef<HTMLInputElement | null>(null);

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

  // The announcement banner stays hidden for the whole session that
  // created the vault: the fresh-vault notice marks that session, and a
  // banner over the first-run seed is noise the new user did not ask for.
  // Spec: docs/internal/backlog.md (#175, "never during onboarding or the first-run seed")
  const freshVaultSessionRef = useRef(false);
  if (freshVaultNotice) freshVaultSessionRef.current = true;

  // Whether the first sync of this session has run, failed or not. Shared items
  // wait for it: after a fresh sign-in the device holds nothing until then, and
  // the bookmark duplicate check would find nothing to match against.
  const [firstSyncDone, setFirstSyncDone] = useState(false);
  // Whether the first read of this device's vault has run: a shortcut looks
  // for its item from here, and only calls it missing after the first sync.
  const [localReadDone, setLocalReadDone] = useState(false);
  useEffect(() => {
    (async () => {
      try {
        await refresh();
        setLoadError(false);
      } catch (err) {
        // listNotes already tried a reopen+retry; if it still failed the
        // local DB is unreachable. Show the fallback instead of a blank
        // screen, then still attempt sync. (#112)
        console.error('[load] initial notes read failed:', err);
        setLoadError(true);
      }
      setLocalReadDone(true);
      await runSync().catch((err) =>
        console.error('[load] initial sync failed:', err)
      );
      setFirstSyncDone(true);
    })();
    // Once per mount. runSync gets a new identity whenever the auth context
    // renders (about once a minute), and with it in the deps every one of
    // those re-read the whole vault into new arrays, which old renders then
    // kept alive: memory grew all day (issue #643).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // iOS standalone web apps can have their IndexedDB connection severed
  // while backgrounded; on resume the content area would otherwise stay
  // blank (a soft reload reuses the dead connection - only a full app
  // kill recovers). Re-read on foreground so the list repopulates;
  // listNotes reopens the DB on failure. (#112)
  useEffect(() => {
    const revalidate = (e: Event) => {
      if (document.hidden) return;
      // pageshow also fires on every NORMAL page load, right after the
      // mount effect above already ran the initial refresh - that made
      // every boot pay a redundant full listNotes + index rebuild (#140).
      // The iOS dead-DB resume this effect exists for (#112) arrives as a
      // bfcache restore (persisted: true) or as visibilitychange.
      if (e.type === 'pageshow' && !(e as PageTransitionEvent).persisted) return;
      refresh()
        .then(() => setLoadError(false))
        .catch((err) => {
          console.error('[resume] notes re-read failed:', err);
          setLoadError(true);
        });
    };
    document.addEventListener('visibilitychange', revalidate);
    window.addEventListener('pageshow', revalidate);
    return () => {
      document.removeEventListener('visibilitychange', revalidate);
      window.removeEventListener('pageshow', revalidate);
    };
  }, [refresh]);

  // Manual recovery for the fallback UI: force a fresh connection, then
  // reload notes and kick a sync. (#112)
  const handleDbReload = useCallback(async () => {
    try {
      await reopenDb();
      await refresh();
      setLoadError(false);
      void runSync();
    } catch (err) {
      console.error('[reload] manual DB recovery failed:', err);
      setLoadError(true);
    }
  }, [refresh, runSync]);

  // Initialize the image store + upload context for the encrypted image
  // editor extension. Runs once on mount (auth is stable for the session).
  useEffect(() => {
    // Own storage (a developer build only, decision 8): how this account's
    // files find their store, handed in before any store makes a call
    // (ownStorageUse.ts; docs/contrib/own-storage.md, PR 2b).
    const ownLoader = ownStorageLoader(supabase, auth.pubkey, () => auth.encryptionKey);
    // After each sync pass the record is checked again: another device may have changed it (T3, T4).
    const recheck = () => { void recheckOwnStorage(auth.pubkey); };
    if (ownLoader) {
      setOwnStorageLoader(auth.pubkey, ownLoader);
      // Looked up now, so the editor's checks below know it before the first file.
      void ownStorageChoice(auth.pubkey);
      window.addEventListener('privacynotes:sync-complete', recheck);
    }
    // Files of an account in its own storage use none of our room: the
    // editor's room checks pass, the per-file tier stays (O2;
    // docs/contrib/own-storage.md, section 5).
    const getQuota = () => (quotaForFiles(quotaRef.current, auth.pubkey));
    const store = new ImageStore(supabase, auth.encryptionKey, auth.pubkey);
    // A refusal of the person's own storage comes as its code (EntityTooLarge, say): the toast says it in words (fig 9).
    const uploadWords = (inOwn: boolean, error: string) => (inOwn ? t('ownStorage:app.uploadRefused') : error);
    store.onBackgroundError = (error) => {
      setImportToast(t('toast.imageUploadFailed', { error: uploadWords(store.inOwnStorageNow(), error) }));
      window.setTimeout(() => setImportToast(null), 8000);
    };
    imageStoreRef.current = store;
    setImageStore(store);
    // Retry any blobs that were cached locally but never made it to the server.
    store.processPendingUploads().catch((err) =>
      console.warn('[imageStore] processPendingUploads failed:', err),
    );

    // isPro picks the 5/50/100 MB per-file cap, which applies to an image
    // only when the space saver is off and the bytes are stored as they
    // arrived; a shrunk image is guarded by the module's own ceiling.
    setImageUploadContext({
      imageStore: store,
      isPro: proUnlocked(auth.isPro),
      onQuotaExceeded: () => {
        setQuotaExceeded(true);
        setShowSyncOptions(true);
      },
      getQuota,
      onError: (msg) => {
        setImportToast(t('toast.imageError', { error: msg }));
        window.setTimeout(() => setImportToast(null), 6000);
      },
      onNotice: (msg) => {
        setImportToast(msg);
        window.setTimeout(() => setImportToast(null), 6000);
      },
    });

    // Attachment store - same pattern, same bucket, same quota.
    const attachStore = new AttachmentStore(supabase, auth.encryptionKey, auth.pubkey);
    attachStore.onBackgroundError = (filename, error) => {
      setImportToast(t('toast.uploadFailedFor', { filename, error: uploadWords(attachStore.inOwnStorageNow(), error) }));
      window.setTimeout(() => setImportToast(null), 8000);
    };
    // The day's upload limit holds new uploads of both stores (blobStore.ts).
    const uploadsHeld = (until: number) => {
      setImportToast(t('toast.uploadsHeld', { time: formatInstant(new Date(until), 'row') }));
      window.setTimeout(() => setImportToast(null), 8000);
    };
    store.onUploadsHeld = uploadsHeld;
    attachStore.onUploadsHeld = uploadsHeld;
    attachmentStoreRef.current = attachStore;
    setAttachmentStore(attachStore);
    attachStore.processPendingUploads().catch((err) =>
      console.warn('[attachmentStore] processPendingUploads failed:', err),
    );
    setAttachmentUploadContext({
      // Drives the per-file size cap only (5 MB free / 50 MB Pro), so the
      // demo gets the Pro cap like every other client-side gate.
      isPro: proUnlocked(auth.isPro),
      attachmentStore: attachStore,
      onQuotaExceeded: () => {
        setQuotaExceeded(true);
        setShowSyncOptions(true);
      },
      getQuota,
    });

    return () => {
      if (ownLoader) {
        window.removeEventListener('privacynotes:sync-complete', recheck);
        dropOwnStorageLoader(auth.pubkey, ownLoader);
      }
      setImageStore(null);
      setImageUploadContext(null);
      imageStoreRef.current = null;
      attachmentStoreRef.current = null;
      setAttachmentStore(null);
      setAttachmentUploadContext(null);
    };
  }, [supabase, auth.encryptionKey, auth.pubkey, auth.isPro]);

  // Mirror the two image switches into the module every image door reads.
  // Spec: docs/internal/specs/image-quality-handoff.md (section 3)
  useEffect(() => {
    setImagePolicy({
      spaceSaver: userSettings.imageSpaceSaver !== 'off',
      spaceSaverLevel: userSettings.imageSpaceSaverLevel,
      stripMetadata: userSettings.imageStripMetadata !== 'off',
      suggestPhotoLocation: userSettings.imagePhotoLocation !== 'off',
      contactCeiling: userSettings.imageContactCeiling !== 'off',
    });
  }, [userSettings.imageSpaceSaver, userSettings.imageSpaceSaverLevel, userSettings.imageStripMetadata, userSettings.imagePhotoLocation, userSettings.imageContactCeiling]);

  // Periodic revocation check - catches idle devices that aren't syncing.
  // Runs every 30s on a timer + on visibilitychange (tab/app foregrounded).
  // The timer uses the default throttled heartbeat; visibilitychange forces
  // an immediate server check so revoked devices sign out the instant the
  // user switches to the tab - no 60s throttle delay. Fix: GitHub #32.
  // Ticks are skipped while hidden, same as the sync poll above: the Android
  // app left foreground with the screen off keeps webview timers running, and
  // an unguarded tick fired a device_heartbeat RPC (radio wakeup) every minute
  // all night (GitHub #189). Revocation is still caught the moment the app is
  // foregrounded again via the forced visibilitychange check below.
  useEffect(() => {
    if (unsyncedLocal || isUnsyncedLocalVault()) return;
    const check = async (force = false) => {
      if (!navigator.onLine || !hasLiveSignIn()) return;
      const signedInAt = signInStamp();
      const livePhrase = auth.phrase;
      const ok = await heartbeat(supabase, auth.deviceId, force);
      if (!hasLiveSignIn() || signedOutSince(signedInAt) || !isLivePhrase(livePhrase)) return;
      if (!ok) await forceSignOut('device revoked');
      // The 2FA gate refused this session: it may be one a phrase change
      // deleted. Asked here too, because the throttle lets only one of this
      // timer and the sync pass send the heartbeat.
      // Spec: docs/internal/plans/phrase-change.md (section 7)
      else if (ok === 'mfa_required') await reportIfPhraseReplaced(livePhrase, 'heartbeat');
    };
    const interval = setInterval(() => {
      if (!document.hidden) void check();
    }, 30_000);
    const onVisibility = () => {
      if (!document.hidden) void check(true);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [supabase, auth.deviceId, auth.phrase, unsyncedLocal, forceSignOut]);

  // Mutate + persist user settings locally. The next regular runSync
  // pass picks up the dirty flag and pushes to the server - no need
  // for a separate debounced push, which was the source of the toggle
  // flicker bug (GitHub #71).
  //
  // The updater runs against the CACHE, synchronously, and React state
  // follows: state can be older than the cache (on a fresh device it is
  // the defaults until the first pull has been applied to it), and a
  // change built from that copy would carry an empty folder tree to the
  // server. Callers may rely on the updater having run by the time this
  // returns. The generation only moves for a real change, so a no-op
  // never stops an in-flight pass from delivering its result.
  const mutateSettings = useCallback(
    (updater: (prev: UserSettings) => UserSettings) => {
      let changed = false;
      const next = updateLocalSettings((prev) => {
        const out = updater(prev);
        changed = out !== prev;
        return out;
      });
      if (!changed) return;
      settingsGenRef.current += 1;
      setUserSettings(next);
    },
    []
  );
  // One setting's value and setter for a pane: `bind('typedSymbols')`. The
  // fields with writers of their own do not build here (UNBOUND_SETTINGS).
  const bind = useMemo(() => settingsBinder(userSettings, mutateSettings), [userSettings, mutateSettings]);

  // The theme builder floats over the app; it replaces Settings and the
  // Appearance popover while it is open.
  const closeThemeHosts = useCallback(() => {
    setShowSettings(false);
    setShowAppearance(false);
  }, []);
  const { openThemeBuilder, resumeThemeBuilder, themeBuilder } = useThemeBuilder({
    customThemes: userSettings.customThemes,
    themeIcons: userSettings.themeIcons,
    mutateSettings,
    canSave: proUnlocked(auth.isPro),
    onOpen: closeThemeHosts,
    onOpenUpgrade: () => setShowUpgrade({ trigger: 'theme' }),
  });
  // The toolbar's gear opens Settings > Format bar.
  const openFormatBarSettings = useCallback(() => {
    setShowAppearance(false);
    setSettingsCategory('formatBar');
    setSettingsRow(undefined);
    setSettingsSolo(true);
    setShowSettings(true);
  }, []);
  // ?, the help command and the footer open Settings > Hotkeys on Typing.
  const openHotkeys = useCallback(() => {
    setShowAppearance(false);
    setSettingsCategory('hotkeys');
    setSettingsRow({ id: 'hotkeys.typing', tab: 'typing', flash: false });
    setSettingsSolo(true);
    setShowSettings(true);
  }, []);
  // Settings doors from the Help menu: land on the exact section/tab in full Settings.
  const openSettingsDoor = useCallback((category: string, row?: { id: string; tab?: string; flash?: boolean }) => {
    setDrawerOpen(false);
    setShowAppearance(false);
    setSettingsCategory(category);
    setSettingsRow(row);
    setSettingsSolo(false);
    setShowSettings(true);
  }, []);
  // Protect with no PIN yet: Settings > Security on its own, at Set a PIN, at
  // the width of the Settings window. The small Security dialog squeezed the
  // PIN and passcode comparison into a narrow column.
  const openSetPinForProtect = useCallback(() => {
    setShowAppearance(false);
    setSettingsCategory('security');
    setSettingsRow({ id: 'security.setPin', tab: 'pin' });
    setSettingsSecurityReason('protect');
    setSettingsSolo(true);
    setShowSettings(true);
  }, []);
  // Settings > Storage > Your own storage, from the footer's own storage states (fig 8).
  const openOwnStorage = useCallback(() => {
    setSettingsCategory('storage');
    setSettingsRow({ id: 'storage.own', tab: 'own', flash: false });
    setShowSettings(true);
  }, []);
  const footerOwnStorage = useMemo(() => ({ account: auth.pubkey, onOpen: openOwnStorage }), [auth.pubkey, openOwnStorage]);
  // The Files view's line for an account whose files are in its own storage (fig 8), with their size once counted.
  const ownFilesHere = filesInOwnStorage(auth.pubkey);
  const [ownFilesBytes, setOwnFilesBytes] = useState<number | null>(null);
  // The choice settles after the view mounts and changes with the setting: the view reads it again then.
  const [ownSeen, setOwnSeen] = useState(0);
  useEffect(() => (onOwnStorageChoice(() => setOwnSeen((n) => n + 1))), []);
  // Step 3, S5: the notes are in the account's own storage and this device cannot reach it, so a notice stands in place of the vault.
  const notesNoReach = notesOutOfReach(auth.pubkey, storageSecretPromptHere()) !== null;
  // Step 3, fig 16: the storage does not answer and notes wait here, so all of this account's sync is paused.
  const notesPaused = notesSyncPaused(auth.pubkey, readSyncFaults());
  // Step 3, fig 16: the screens that say where the account's content is read it from here.
  const ownNotesHere = notesInStorageNow(auth.pubkey);
  // When this device's choice turns to the account's own storage (the secret typed again, a move that switched),
  // what waits here goes up now, rather than at the next start or the post-sync retry half an hour on
  // (PENDING_BLOB_RETRY_MS); a sweep still running takes it on once more when it ends.
  const lastUse = useRef<OwnStorageChoice['use'] | null>(null);
  useEffect(() => {
    // The tab of Settings > Storage asks whether this account has a record (ownStorageRelease.ts).
    setOwnRecordProbe(() => filesInOwnStorage(auth.pubkey));
    if (ownSeen === 0) return;
    const use = ownStorageNow(auth.pubkey)?.use ?? null;
    const opened = storeOpened(lastUse.current, use);
    lastUse.current = use;
    if (!opened) return;
    imageStoreRef.current?.processPendingUploads({ queueIfRunning: true }).catch(() => { /* retried at the next pass */ });
    attachmentStoreRef.current?.processPendingUploads({ queueIfRunning: true }).catch(() => { /* retried at the next pass */ });
  }, [ownSeen, auth.pubkey]);
  // Server launch switch (0197): lights up Settings > Storage > Own storage on all Release A clients without a second store review.
  useEffect(() => {
    void refreshOwnStorageOpen(supabase);
    const onFocus = () => { void refreshOwnStorageOpen(supabase); };
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      resetOwnStorageOpen();
    };
  }, [supabase, auth.pubkey]);
  // A new secret or key while the choice stays the bucket (the tab asks): the same.
  useEffect(() => {
    const send = () => {
      imageStoreRef.current?.processPendingUploads({ queueIfRunning: true }).catch(() => { /* retried at the next pass */ });
      attachmentStoreRef.current?.processPendingUploads({ queueIfRunning: true }).catch(() => { /* retried at the next pass */ });
    };
    window.addEventListener(OWN_STORAGE_SEND_WAITING, send);
    return () => window.removeEventListener(OWN_STORAGE_SEND_WAITING, send);
  }, []);
  // Settings > Storage > Images, from the storage dialog and the clipper.
  const openImageSettings = useCallback(() => {
    setSettingsCategory('storage');
    setSettingsRow({ id: 'storage.images', tab: 'images', flash: false });
    setShowSettings(true);
  }, []);
  // Settings > Date & Time > Calendar, from the calendar's gear (#811).
  const openCalendarSettings = useCallback(() => {
    setSettingsCategory('date');
    setSettingsRow({ id: 'calendar.feeds', tab: 'calendar', flash: false });
    setShowSettings(true);
  }, []);
  const openNoteColorSettings = useCallback(() => {
    setShowAppearance(false);
    setSettingsCategory('design');
    setSettingsRow({ id: 'appearance.tintNotes' });
    setShowSettings(true);
  }, []);
  // Devices on the phrase release notice: Settings > Account > Overview at
  // the device list.
  const openDevices = useCallback(() => {
    setShowAppearance(false);
    setSettingsCategory('plan');
    setSettingsRow({ id: 'plan.devices', tab: 'overview' });
    setSettingsSolo(false);
    setSettingsLanding((n) => n + 1);
    setShowSettings(true);
  }, []);
  // The "Also find notes by meaning" line in the Connections panel: the
  // Smart connections card in Settings > Downloads > Plugins, flashed.
  const openOnDeviceAiSettings = useCallback(() => {
    setShowAppearance(false);
    setSettingsCategory('downloads');
    setSettingsRow({ id: 'plugins.smartConnections', tab: 'plugins' });
    setShowSettings(true);
  }, []);
  const openGraphWorkspace = useCallback(
    (opts?: { lens?: GraphLens; focusId?: string | null }) => {
      if (opts?.lens === 'places' && !proUnlocked(auth.isPro)) {
        setShowUpgrade({ trigger: 'graph' });
        return;
      }
      editorRef.current?.flushPendingSave();
      sideEditorRef.current?.flushPendingSave();
      drawingFlushRef.current?.();
      sideDrawingFlushRef.current?.();
      flushEditingBodyRef.current();
      setShowGraph((prev) => {
        if (!opts && prev) return null;
        return { lens: 'graph', ...(opts ?? {}), tick: (prev?.tick ?? 0) + 1 };
      });
    },
    [auth.isPro],
  );
  // Settings in the desktop tray menu (trayMode.ts).
  useEffect(() => {
    const open = () => setShowSettings(true);
    window.addEventListener(TRAY_SETTINGS_EVENT, open);
    return () => window.removeEventListener(TRAY_SETTINGS_EVENT, open);
  }, []);
  // The note whose icon picker is open. Icons are Pro; a note's color is free.
  const [noteIconId, setNoteIconId] = useState<string | null>(null);
  const pickNoteIcon = useCallback(
    (noteId: string) => {
      if (proUnlocked(auth.isPro)) setNoteIconId(noteId);
      else setShowUpgrade({ trigger: 'noteIcon' });
    },
    [auth.isPro],
  );
  const openFormatBarUpgrade = useCallback(() => {
    setShowSettings(false);
    setShowUpgrade({ trigger: 'formatBar' });
  }, []);
  const { formatBarContext, formatBarBoard } = useFormatBar({
    formatBar: userSettings.formatBar,
    mutateSettings,
    onOpenSettings: openFormatBarSettings,
    locked: !proUnlocked(auth.isPro),
    onOpenUpgrade: openFormatBarUpgrade,
  });

  // One "x" on any pillar's import offer hides it everywhere, on every device.
  const dismissImportPrompt = useCallback(
    () =>
      mutateSettings((prev) =>
        prev.importPromptDismissed ? prev : { ...prev, importPromptDismissed: true },
      ),
    [mutateSettings],
  );
  const importOffer = useMemo(
    () => ({ dismissed: userSettings.importPromptDismissed, onDismiss: dismissImportPrompt }),
    [userSettings.importPromptDismissed, dismissImportPrompt],
  );
  useEffect(() => {
    if (takeLegacyImportDismissal()) dismissImportPrompt();
  }, [dismissImportPrompt]);

  // Folder sort control - SYNCED, unlike the tag sort above it. 'entries' =
  // direct note count, 'custom' = the order the user dragged the folders
  // into (FolderDef.order, which syncs too, so the choice has to follow it
  // or a second device shows an alphabetical list instead of the
  // arrangement its owner built).
  const folderSortField = userSettings.folderSort.field;
  const folderSortDir = userSettings.folderSort.dir;
  const setFolderSortField = useCallback(
    (field: FolderSortField) =>
      mutateSettings((prev) => ({ ...prev, folderSort: { ...prev.folderSort, field } })),
    [mutateSettings],
  );
  const setFolderSortDir = useCallback(
    (update: (prev: FolderSortDir) => FolderSortDir) =>
      mutateSettings((prev) => ({
        ...prev,
        folderSort: { ...prev.folderSort, dir: update(prev.folderSort.dir) },
      })),
    [mutateSettings],
  );

  // One-shot migration off the per-device keys this setting used to live in,
  // so a user who had already chosen "Entries" on this device keeps it
  // instead of being reset to Name the day the choice started syncing. The
  // keys are removed after, so a later device change cannot re-apply an old
  // local value over a newer synced one.
  useEffect(() => {
    const field = window.localStorage.getItem('privacynotes.folderSort.field');
    const dir = window.localStorage.getItem('privacynotes.folderSort.dir');
    if (!field && !dir) return;
    window.localStorage.removeItem('privacynotes.folderSort.field');
    window.localStorage.removeItem('privacynotes.folderSort.dir');
    mutateSettings((prev) => ({
      ...prev,
      folderSort: {
        field: field === 'entries' || field === 'custom' || field === 'name' ? field : prev.folderSort.field,
        dir: dir === 'desc' || dir === 'asc' ? dir : prev.folderSort.dir,
      },
    }));
  }, [mutateSettings]);

  const {
    exportSingleMarkdown,
    exportSingleHtml,
    exportDrawing,
    exportAllMarkdownZip,
    exportAllHtmlZip,
    closeExportProgress,
    exportAllJson,
    exportEncryptedBackup,
    exportEncryptedFullBackup,
    decryptFullBackup,
    mergeRestoredSettings,
    exportSettingsBackup,
    restoreSettingsBackup,
    exportVault,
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
  // run starts. Spec: docs/internal/plans/auto-backup.md (section 6)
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

  // Mirror of pendingFocus for the Tasks quick-add input. Fires after the
  // view swap to 'tasks' renders so the input is already in the DOM by the
  // time we call .focus().
  useEffect(() => {
    if (!pendingTaskInputFocus.current) return;
    if (view !== 'tasks') return;
    pendingTaskInputFocus.current = false;
    requestAnimationFrame(() => {
      taskInputRef.current?.focus();
    });
  }, [view]);

  // Consumes pendingFocus on the render pass that mounts the created item,
  // so a regular selection change never steals focus from the editor.
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target || !selectedId) return;
    pendingFocus.current = null;
    // rAF guarantees the header has been committed to the DOM. An overlay
    // opened in those frames (Mod+K right after a quick add) keeps the
    // focus: taking it would send the next Enter into the new item.
    requestAnimationFrame(() => {
      if (hasOpenOverlay()) return;
      if (target === 'title') {
        titleInputRef.current?.focus();
        return;
      }
      // Double-rAF: the editor mounts after the header, so the body needs
      // one more frame for TipTap to initialize.
      requestAnimationFrame(() => {
        if (!hasOpenOverlay()) focusBody();
      });
    });
  }, [selectedId, focusBody]);

  // Hand the open note to the app lock, which unmounts this whole view when it
  // re-locks and gives the note back on the way in.
  // The same note is also kept on this device for the next cold start.
  useEffect(() => {
    rememberOpenNote(selectedId);
    if (selectedId) writeLastOpen(selectedId);
  }, [selectedId]);

  // Commit the derived title of an untitled note twice: when it opens, and
  // when the user leaves it. The write on open means an untitled note that
  // already has a body shows its first line as its title the first time it
  // is opened (GitHub #337); the write on leave catches a note that opened
  // empty, which is every new note. Leaving covers every way selectedId
  // changes or clears: another note, a new one, a view switch, trash, logout.
  //
  // Only fires when the stored title is empty. An explicit title, even
  // the literal word "Untitled", is respected. If the user later clears
  // the title and navigates away, derivation kicks back in - that's the
  // symmetric behavior we want.
  //
  // We read fresh from Dexie rather than closing over `notes` so the
  // check reflects the current state, not whatever was in memory when
  // selectedId was last set. Cleanup fires before the next effect runs,
  // so the captured id is the outgoing note, not the incoming one.
  useEffect(() => {
    const id = selectedId;
    if (!id) return;
    const commitDerivedTitle = async () => {
      const n = await getNote(id);
      if (!n) return;
      // Structured notes are named by their own form, or at render time from
      // their own body: a bookmark by its domain, a contact by the name its
      // fields spell, a vault item by what its form derives. Every one of
      // those answers is recomputed each time it is shown, so a copy stored
      // here is a name that goes stale the moment the body changes - which
      // is exactly what the bookmarks pillar forbids (GitHub #305).
      if (hasStructuredBody(n.type)) return;
      if ((n.title ?? '').trim()) return;
      // A protected note keeps its title out of its content: the title
      // stays visible behind the gate, so a first line committed into it
      // would outlive every unlock. The flag, not the gate, because the
      // gate closes again after this note is left.
      if (n.pinProtected === 1) return;
      // The value that CONTENT spells, never a display stand-in: this line
      // writes into the note's own title and syncs it, so "Untitled" or
      // "Unnamed contact" landing here would become the user's data.
      const derived = deriveTitleFromContent(n);
      if (!derived) return;
      // Use existing updatedAt - committing a derived title shouldn't
      // re-sort the note to the top of the list.
      const ts = n.updatedAt ?? new Date().toISOString();
      patchLocal(id, { title: derived }, ts);
      await updateNote(id, { title: derived }, ts);
      scheduleSync();
    };
    void commitDerivedTitle();
    return () => { void commitDerivedTitle(); };
  }, [selectedId]);

  const localTruth = useLocalTruthOnly();

  // Quota for the storage bars (Files view + Trash view).
  const [viewQuota, setViewQuota] = useState<QuotaUsage | null>(null);
  const lastViewQuotaAtRef = useRef<{ pubkey: string; at: number } | null>(null);
  /** Recompute blob bytes from Storage ground truth, then re-read the
   *  counters into the bar. The recalc is what makes a drifted image_bytes
   *  self-heal on view; it counts every stored file (migration 0136), so a
   *  file the user just deleted shows as freed once it leaves Storage, after
   *  the deferred-GC sweep or the nightly purge. Best-effort -
   *  recalculateQuota handles its own errors. Declared up here because every
   *  destructive path below chains off it. */
  const refreshStorage = useCallback(() => {
    absentBlobs.current.clear();
    setStorageSizeScanTick((n) => n + 1);
    if (unsyncedLocal || isUnsyncedLocalVault()) return Promise.resolve();
    return recalculateQuota(supabase)
      .then(() => fetchQuotaUsage(supabase, auth.isPro ?? false))
      .then((q) => {
        // One source of truth: the upload gates read quotaRef, the pane
        // hints read viewQuota - feed both from the same server read so
        // they can never disagree (backlog #131).
        quotaRef.current = { usedBytes: q.totalBytes + q.imageBytes, maxBytes: q.maxTotalBytes };
        setViewQuota(q);
      })
      // A refused read leaves both holders at their last known figure, which
      // is what every caller here wants: they call this to repaint a bar
      // after a delete, and none of them can act on a failure. Swallowed in
      // one place because several call sites are bare and a rejection from
      // any of them is an unhandled one.
      .catch((err) => { console.warn('[storage] quota refresh failed:', err); });
  }, [supabase, auth.isPro, unsyncedLocal]);

  // Periodic local-only blob GC: purges cached local images/attachments whose
  // 24h grace period has elapsed and that are no longer referenced by any live
  // note or flushStash. Never touches Supabase Storage.
  useEffect(() => {
    if (!localTruth || isDemoMode()) return;
    const timer = window.setTimeout(() => { void sweepLocalOnlyBlobGC(); }, 10_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void sweepLocalOnlyBlobGC();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [localTruth]);

  // Every live item, archived ones included and whatever the space: what must
  // still FIND an item reads this - note-link resolution and the duplicate
  // guards, so a link into the other space still resolves.
  const liveNotes = useMemo(
    () => notes.filter((n) => n.trashed === 0),
    [notes]
  );
  // The open space as a test, for writes that must stay inside it; undefined
  // while Spaces is off or All is open, so they read every item.
  const spaceScope = useMemo(
    () => (filterSpace ? (n: LocalNote) => inSpace(n, filterSpace, spaceOfFolder) : undefined),
    [filterSpace, spaceOfFolder]
  );
  // Tag writes leave the items of a shut section alone, and those items count
  // as "used elsewhere", so the tag's settings stay (beta #138).
  const tagScope = useMemo(
    () => (shutViews.size ? (n: LocalNote) => !inSection(n, shutViews) && (!spaceScope || spaceScope(n)) : spaceScope),
    [shutViews, spaceScope]
  );
  const allLiveNotes = useMemo(
    () => (shutViews.size ? allNotes.filter((n) => n.trashed === 0) : liveNotes),
    [allNotes, shutViews, liveNotes]
  );
  const activeNotes = useMemo(
    () => (spaceScope ? liveNotes.filter(spaceScope) : liveNotes),
    [liveNotes, spaceScope]
  );
  // Ninja lists, opens and adds to the open space's items, as its tags and
  // folders follow the space; the Trash too, so ">>" can name a trashed list.
  const switcherNotes = useMemo(
    () => (spaceScope ? notes.filter(spaceScope) : notes),
    [notes, spaceScope]
  );
  const updatePinnedTabs = useCallback(
    (updater: (prev: PinnedTabsSetting) => PinnedTabsSetting) => {
      mutateSettings((prev) => {
        const next = updater(prev.pinnedTabs);
        return next === prev.pinnedTabs ? prev : { ...prev, pinnedTabs: next };
      });
    },
    [mutateSettings],
  );
  const syncedPinnedTabs = useMemo(
    () => ({
      setting: userSettings.pinnedTabs,
      onChange: updatePinnedTabs,
      canPruneMissing: trashPurgeReady || localTruth || isDemoMode(),
    }),
    [userSettings.pinnedTabs, updatePinnedTabs, trashPurgeReady, localTruth],
  );
  // Tabs draw from the list, but prune against the store: a shut section
  // hides its items' tabs and keeps them, pinned ones too (beta #139).
  // Pinned tabs sync via userSettings.pinnedTabs; regular open tabs stay per device.
  const openTabs = useOpenTabs(notes, allNotes, syncedPinnedTabs);
  // The strip shows the tabs of the open space only. The stored list keeps
  // every tab, so the other space's tabs come back with it, and a tab
  // follows its item when the item moves space. GitHub #539.
  const spaceTabList = useMemo(
    () => (spaceScope ? openTabs.tabs.filter(spaceScope) : openTabs.tabs),
    [openTabs.tabs, spaceScope]
  );
  const spaceTabIds = useMemo(
    () => (spaceScope ? new Set(spaceTabList.map((n) => n.id)) : openTabs.tabIds),
    [spaceScope, spaceTabList, openTabs.tabIds]
  );
  const spaceTabs = { ...openTabs, tabs: spaceTabList, tabIds: spaceTabIds };
  // What the lists and the counts show: live and not archived. An archived
  // item appears in the Archive view, and in a search of All, and nowhere
  // else. Spec: docs/internal/issues/archive/0388.md (section 3, the three groups)
  const listedNotes = useMemo(
    () => activeNotes.filter((n) => n.archived !== 1),
    [activeNotes]
  );
  // Which lists draw the calendar card besides Journals: Notes and Tasks once
  // one of their items in the open space has a day, All once anything does.
  const datedLists = useMemo(() => {
    const kinds = new Set<string>();
    for (const n of listedNotes) if (isOnCalendar(n, isNoteLocked)) kinds.add(n.type);
    return { notes: kinds.has('note'), tasks: kinds.has('task'), all: kinds.size > 0 };
    // gatedIdsKey: the lock predicate is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listedNotes, gatedIdsKey]);
  const archivedNotes = useMemo(
    () => activeNotes.filter((n) => n.archived === 1),
    [activeNotes]
  );
  // What All and the tag and folder views built on it hold, so their counts
  // match their lists: archived items join when the All switch lets them in.
  const allViewNotes = userSettings.archivedInAll ? activeNotes : listedNotes;
  const trashedNotes = useMemo(
    () => notes.filter((n) => n.trashed === 1),
    [notes]
  );

  /* Every bookmark URL the account holds, built ONCE here and handed to both
     surfaces that can write one - the quick-add bar and the editor's URL
     field. Neither may derive its own: a guard built from a rendered list
     misses the copy the current filter hides. */
  const bookmarkKeys = useMemo(() => buildLinkKeyMap(liveNotes), [liveNotes]);

  // The purge reads the store, so a shut section's trashed items count too:
  // a Trash that holds only those still expires them (section-lock.md, section 8).
  const allTrashedCount = useMemo(() => (shutViews.size ? allNotes.filter((n) => n.trashed === 1).length : trashedNotes.length), [allNotes, shutViews, trashedNotes]);
  // Auto-purge expired trash once per app open. The gate opens only after a
  // sync pass in this session read the notes and the settings from the
  // server (trashPurgeReady); local-only and never-synced vaults purge locally
  // without waiting for a server sync. useTrashAutoPurge.ts has the rest.
  useTrashAutoPurge({ ready: trashPurgeReady || localTruth, demo: isDemoMode() || localTruth, trashedCount: allTrashedCount, dayCount: userSettings.autoDeleteTrashDays, imageStoreRef, attachmentStoreRef, refresh, runSync, refreshStorage });

  /**
   * Clear the placeholder titles a former version stored.
   *
   * Until v0.508.3 the derived-title commit above wrote whatever the list was
   * printing into the note's own title field, and for a structured note that
   * was a stand-in: the words "Unnamed contact", "Untitled login". A stand-in
   * is not a name, and a stored one is not empty, so it froze the step that
   * fills the real name in - a contact kept "Unnamed contact" on its card
   * after its owner typed one (GitHub #305). Clearing it changes nothing on
   * screen, because the same word is printed from the fallback, and it hands
   * the field back to the form.
   *
   * Once per app open, over the notes already loaded. The old updatedAt is
   * kept, for the reason the commit above keeps it and one more: it is the
   * age signal the trash auto-purge reads. Each device repairs its own copy,
   * and repairing an already-clean one is a no-op, so the pass is safe to
   * meet the same row twice.
   */
  const titleRepairRanRef = useRef(false);
  useEffect(() => {
    if (titleRepairRanRef.current) return;
    if (notes.length === 0) return;
    titleRepairRanRef.current = true;
    const stuck = notes.filter(isPlaceholderTitle);
    if (stuck.length === 0) return;
    void (async () => {
      for (const n of stuck) {
        patchLocal(n.id, { title: '' }, n.updatedAt);
        await updateNote(n.id, { title: '' }, n.updatedAt);
      }
      scheduleSync();
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes]);

  /**
   * The rating ask.
   *
   * Runs ONCE per app open, never on reaching the threshold itself: an
   * ask that interrupts the sentence someone is typing is the version of
   * this feature everyone hates. Crossing 25 notes at 11pm means the
   * modal greets them at their next app open instead, which is also the
   * one moment in a session when nothing has failed yet (suppression
   * rule 6 - never ask right after the app let someone down).
   *
   * The first-run firstSeenAt stamp is NOT minted here anymore: it moved
   * to useSyncOrchestrator, behind the first successful settings pull.
   * Stamping at mount marked the settings blob dirty BEFORE that pull,
   * which made a fresh device push its default blob over the account's
   * real settings (the folder-wipe bug). The once-per-open ref still
   * latches BEFORE the null-stamp check, on purpose: a session that
   * boots without a stamp never asks, even after the pull brings an old
   * account's real one - so an existing user signing in on a fresh
   * device (the domain move) is not greeted by the rating modal minutes
   * into their first session there. That is exactly the timing the
   * stamp-first version of this effect enforced.
   *
   * `notesCreated` is read from storage rather than React state because
   * createNote bumps it outside React entirely.
   *
   * Every other reason not to ask lives in ratingPrompt.ts.
   * Spec: docs/internal/specs/rating-prompt-handoff.md (every met milestone is spent on one ask, never back to back)
   */
  const ratingCheckedRef = useRef(false);
  useEffect(() => {
    if (ratingCheckedRef.current) return;
    if (auth.status !== 'authenticated') return;
    ratingCheckedRef.current = true;
    if (!userSettings.firstSeenAt) return;
    const timer = window.setTimeout(() => {
      const fresh = loadLocalSettings();
      const earned = pendingRatingMilestones(fresh, auth.isPro);
      if (earned.length === 0) return;
      // Spend every earned key, not just the one that opened the modal:
      // otherwise crossing both thresholds asks twice in a row.
      mutateSettings((prev) => ({
        ...prev,
        milestonesSeen: [...new Set([...prev.milestonesSeen, ...earned])],
      }));
      setShowRate(true);
    }, RATING_ASK_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [auth.status, auth.isPro, userSettings.firstSeenAt, mutateSettings]);

  /**
   * The milestone toast, for the two families whose numbers an import
   * cannot move: items created in the app and days with the app. Checked
   * after the rating ask has had its turn, and again whenever the note
   * count changes, which is when a note was just created. The keys it
   * spends are recorded on the account, so the second device stays quiet.
   * The rating keys are not its business.
   * Spec: docs/internal/specs/wellness-statistics.md (section 21)
   */
  useEffect(() => {
    if (auth.status !== 'authenticated' || isDemoMode()) return;
    const timer = window.setTimeout(() => {
      if (showRate) return;
      const fresh = loadLocalSettings();
      const { milestone, spend } = nextCelebration(fresh.notesCreated, fresh.firstSeenAt, fresh.milestonesSeen);
      if (spend.length === 0) return;
      mutateSettings((prev) => ({
        ...prev,
        milestonesSeen: [...new Set([...prev.milestonesSeen, ...spend])],
      }));
      if (milestone) setToast(milestone);
    }, CELEBRATION_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [auth.status, notes.length, showRate, mutateSettings]);

  const starredCount = useMemo(
    () => listedNotes.filter((n) => n.starred === 1).length,
    [listedNotes]
  );

  // Plain-notes count for sidebar badge (type === 'note' only).
  const plainNotesCount = useMemo(
    () => listedNotes.filter((n) => n.type === 'note').length,
    [listedNotes]
  );

  // Tasks view - derived from the same `activeNotes` list. Every
  // `- [ ] …` / `- [x] …` line across non-trashed notes is a task. No
  // new storage, no new entity: the body of each note IS the task list.
  // Re-runs whenever any note body changes, which is fine - parsing a
  // few thousand lines of markdown is instant.
  const allTasks = useMemo(() => extractAllTasks(listedNotes), [listedNotes]);
  // The sidebar's Tasks number counts the open lines the pillar would draw,
  // so the badge and the pane never disagree: a line behind the PIN gate is
  // not drawn, and a line inside an ordinary item is not drawn while the
  // pillar's "show tasks in other items" switch is off. The switch lives on
  // the Tasks copy of the list prefs, which is read here whatever view is open.
  const openTaskCount = useMemo(() => {
    const showOther = resolvePrefs(userSettings.listPrefs, 'tasks').showNoteTasks;
    const byId = new Map(listedNotes.map((n) => [n.id, n]));
    return allTasks.reduce((n, t) => {
      if (t.checked) return n;
      const parent = byId.get(t.noteId);
      if (!parent || isNoteLocked(parent)) return n;
      if (!showOther && parent.type !== 'task') return n;
      return n + 1;
    }, 0);
    // gatedIdsKey: the lock predicate is a fresh function each render, and this
    // is the value that changes when its answer does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allTasks, listedNotes, userSettings.listPrefs, gatedIdsKey]);
  // Quick-add buffer: controlled input at the top of the Tasks view.
  // Enter appends a new `- [ ] …` line to the Reminders note (auto-created
  // on first use). Empty input is a no-op.
  const [taskDraft, setTaskDraft] = useState('');
  // Bumped after each quick-add so the editor remounts and picks up
  // the appended task line (same note ID → key must change).
  const [editorRevision, setEditorRevision] = useState(0);

  // Per-note editor mode override, session-scoped and never synced. The
  // "Show markdown" link flips only the selected note; userSettings.editorMode
  // stays the default every note opens in. Cleared on reload by design.
  // Spec: docs/internal/specs/editor-mode-toggle.md (persisting this override is deferred, would need a new note field)
  const [editorModeOverrides, setEditorModeOverrides] = useState<Record<string, 'formatted' | 'markdown'>>({});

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
    discardIfEmpty,
    mutateSettings,
    refresh,
    runSync,
  });

  // Journal count - derived before tagCounts so the sidebar badge stays live.
  // Check-ins without text count only while the list shows them, so the badge
  // and the list agree. Spec: docs/internal/issues/0439.md (Spec)
  const showTextless = userSettings.checkIn.showTextless;
  const journalCount = useMemo(
    () => listedNotes.filter((n) => n.type === 'journal' && (showTextless || !isCheckIn(n))).length,
    [listedNotes, showTextless]
  );

  // The person's own habit questions, for the readers not handed the list
  // (the statistics registry, the check-in line, the exports).
  useEffect(() => { setCustomHabitsStore(userSettings.customHabits); }, [userSettings.customHabits]);

  // The task checkbox special effects switches, for the listener outside React.
  useEffect(() => { setTaskConfetti(userSettings.taskConfetti); }, [userSettings.taskConfetti]);
  useEffect(() => { setTaskCheckboxEffects(userSettings.taskCheckboxEffects); }, [userSettings.taskCheckboxEffects]);

  // The tracker values of the live journal entries, newest day first: what
  // the number panels learn their quick picks from (`trackerLastLogged.ts`).
  useEffect(() => {
    setTrackerHistory(trackerHistoryOf(listedNotes, isNoteLocked));
    // gatedIdsKey: the lock predicate is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listedNotes, gatedIdsKey]);

  // Vault count - structured types only (logins, cards, ssh keys).
  const vaultCount = useMemo(
    () => listedNotes.filter((n) => n.type === 'login' || n.type === 'card' || n.type === 'ssh-key').length,
    [listedNotes]
  );

  /** Every live bookmark, unscoped - the pillar count and the duplicate
   *  guard's reference set (folder/tag scope must not hide a duplicate). */
  const allLinkNotes = useMemo(
    () => activeNotes.filter((n) => n.type === 'link'),
    [activeNotes]
  );
  const bookmarksCount = useMemo(
    () => allLinkNotes.filter((n) => n.archived !== 1).length,
    [allLinkNotes]
  );
  const contactsCount = useMemo(
    () => listedNotes.filter((n) => n.type === 'contact').length,
    [listedNotes]
  );
  const drawingsCount = useMemo(
    () => listedNotes.filter((n) => n.type === 'drawing').length,
    [listedNotes]
  );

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

  // Files view - extract all image + attachment references from note bodies.
  const rawFileItems = useMemo(
    () => extractFileItems(listedNotes),
    [listedNotes]
  );

  // Known encrypted blob sizes across EVERY note (live, archived, trashed,
  // every Space). Hydrated from local IndexedDB first (dedup, remembered kv,
  // and local cache fallback), then resolved once against remote storage for
  // any image or unsized file-picture whose size is not yet known locally.
  const [allImageSizes, setAllImageSizes] = useState<Map<string, number>>(() => new Map());
  const [unresolvedImageSizes, setUnresolvedImageSizes] = useState(false);
  const [storageSizeScanTick, setStorageSizeScanTick] = useState(0);
  // An account whose files are in its own storage (a developer build only):
  // the listing above walks the person's whole bucket, at their provider's
  // cost, and the rings do not count those files, so it runs only in the
  // Files view or once Settings > Storage > Usage or a refresh asks, as it did
  // for every account before v0.847.
  const sizeListingNow = !(ownFilesHere) || view === 'files' || storageSizeScanTick > 0;
  const allBlobUuids = useMemo(() => collectAllBlobUuids(allNotes), [allNotes]);
  const allImageUuidsKey = allBlobUuids.imageUuids.join(',');
  const allFileUuidsKey = allBlobUuids.fileUuids.join(',');

  // Enrich Files list image items from the shared size map.
  const fileItems = useMemo(
    () => (allImageSizes.size > 0
      ? rawFileItems.map((f) => {
          if (f.kind !== 'image' || f.size > 0) return f;
          const sz = allImageSizes.get(f.uuid);
          return sz ? { ...f, size: sz } : f;
        })
      : rawFileItems),
    [rawFileItems, allImageSizes],
  );

  // PIN-gated ids across ALL notes (including Archive, Trash and other Spaces)
  // so Usage never leaks filenames or untitled body snippets for locked notes.
  const allGatedIdsKey = allNotes.filter(isNoteLocked).map((n) => n.id).join(' ');

  // Local vault storage breakdown (Files + Notes + Trash across all Spaces,
  // Archive and shut sections) - drives the user-facing storage rings and Usage tab.
  const vaultStorage = useMemo(
    () => computeVaultStorage(allNotes, allImageSizes, {
      gatedNoteIds: allGatedIdsKey ? new Set(allGatedIdsKey.split(' ')) : new Set(),
      isAbsent: (n) => shutViews.size > 0 && inSection(n, shutViews),
      titleOf: (n, gated) => deriveDisplayTitle(n, gated),
      spaceLabelOf: (n) => {
        if (!spacesOn) return null;
        const sp = n.folderId && spaceOfFolder.get(n.folderId) === 'work' ? 'work' : 'personal';
        return t(`shell:spaces.${sp}`);
      },
    }),
    [allNotes, allImageSizes, allGatedIdsKey, shutViews, spacesOn, spaceOfFolder, t],
  );

  // Displayed storage bytes: the local vault sum once local notes and image
  // sizes have resolved (drops immediately on delete and matches Settings >
  // Storage > Usage). Falls back to server quota while a fresh sign-in has
  // not pulled yet or while unresolved image sizes are still fetching/offline.
  // An account whose files are in its own storage (a developer build only,
  // decision 8): they do not count here (docs/contrib/own-storage.md, section
  // 5), so the rings and gauges count the notes alone, the trash's included,
  // as the ring's label then says, and Settings > Storage > Usage the same.
  const displayStorageUsedBytes =
    ownFilesHere
      ? viewQuota && allNotes.length === 0 && viewQuota.noteCount > 0
        ? viewQuota.totalBytes
        : vaultStorage.notesBytes + vaultStorage.trashNotesBytes
      : viewQuota && ((allNotes.length === 0 && viewQuota.noteCount > 0) || unresolvedImageSizes)
        ? viewQuota.totalBytes + viewQuota.imageBytes
        : vaultStorage.totalBytes;

  // The footer's storage ring (#791): the same figure the Files gauge shows.
  const footerStorage = useMemo((): FooterStorage | undefined => (viewQuota && viewQuota.maxTotalBytes > 0
    ? {
        usedBytes: displayStorageUsedBytes,
        maxBytes: viewQuota.maxTotalBytes,
        onOpen: () => { setSettingsCategory('storage'); setSettingsRow(undefined); setShowSettings(true); },
      }
    : undefined),
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the setters are stable state setters
  [viewQuota, displayStorageUsedBytes]);

  /** Blob uuids a full listing did not find, held for this session only. */
  const absentBlobs = useRef<Set<string>>(new Set());
  /** The choice of store the absent set was read under (a developer build only, own-storage.md). */
  const absentUnderChoice = useRef(ownSeen);
  /**
   * One count per pillar row, for the two surfaces that draw those rows.
   *
   * They used to take nine count props each, listed again at each call site,
   * so adding a pillar meant four edits before its number appeared anywhere.
   * Markdown is deliberately absent when no folder is open: the row then shows
   * no count at all, where a 0 would read as an empty folder.
   * Spec: docs/internal/specs/start-view.md (one counts object)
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

  // The account's store changed since the absent set was read (our storage,
  // then the person's, say): what one did not find, the other may hold. An
  // effect of its own, before the listing's, which runs after it in the same
  // commit (the listing's own effect re-runs on ownSeen too).
  useEffect(() => {
    if (absentUnderChoice.current !== ownSeen) {
      absentUnderChoice.current = ownSeen;
      absentBlobs.current.clear();
    }
  }, [ownSeen]);

  useEffect(() => {
    const { imageUuids, fileUuids, unsizedFileUuids } = allBlobUuids;
    if (imageUuids.length === 0 && fileUuids.length === 0) {
      setAllImageSizes((prev) => (prev.size === 0 ? prev : new Map()));
      setUnresolvedImageSizes(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      const sizeMap = new Map<string, number>();
      // 1. Local dedup caches (fast, no network). Keyed by content hash, so
      //    only the uploading device holds a row.
      if (imageUuids.length > 0) {
        const localImgs = await db.imageDedup.where('uuid').anyOf(imageUuids).toArray();
        for (const r of localImgs) if (r.encryptedSize) sizeMap.set(r.uuid, r.encryptedSize);
      }
      if (fileUuids.length > 0) {
        const localFiles = await db.attachmentDedup.where('uuid').anyOf(fileUuids).toArray();
        for (const r of localFiles) if (r.encryptedSize) sizeMap.set(r.uuid, r.encryptedSize);
      }
      // 2. Sizes an earlier listing already resolved (db.kv cache shared
      //    across boots on secondary devices).
      const remembered = await readImageSizes();
      for (const u of imageUuids) {
        if (sizeMap.has(u)) continue;
        const sz = remembered[u];
        if (sz) sizeMap.set(u, sz);
      }
      for (const u of fileUuids) {
        if (sizeMap.has(u)) continue;
        const sz = remembered[u];
        if (sz) sizeMap.set(u, sz);
      }
      // 3. Local decrypted blob caches (covers local-only restored backups
      //    and offline devices that have no dedup or remote listing rows).
      const missingLocalImgs = imageUuids.filter((u) => !sizeMap.has(u));
      if (missingLocalImgs.length > 0) {
        const cachedImgs = await db.imageCache.where('id').anyOf(missingLocalImgs).toArray();
        for (const r of cachedImgs) if (r.data?.byteLength) sizeMap.set(r.id, r.data.byteLength);
      }
      const missingLocalFiles = fileUuids.filter((u) => !sizeMap.has(u));
      if (missingLocalFiles.length > 0) {
        const cachedFiles = await db.attachmentCache.where('id').anyOf(missingLocalFiles).toArray();
        for (const r of cachedFiles) {
          const sz = r.meta?.size || r.data?.byteLength || 0;
          if (sz > 0) sizeMap.set(r.id, sz);
        }
      }
      if (cancelled) return;

      // 4. Remote storage listing for any image or unsized file-picture
      //    (`![alt](pn:file/<uuid>)`) still missing a size. Runs once and
      //    persists into db.kv via listImageSizes; skipped in demo/local-only.
      const remoteCandidates = [...imageUuids, ...unsizedFileUuids];
      const missing = remoteCandidates.filter(
        (u) => !sizeMap.has(u) && !absentBlobs.current.has(u),
      );
      if (missing.length > 0 && sizeListingNow && !isDemoMode() && !unsyncedLocal && !isUnsyncedLocalVault() && auth.pubkey) {
        setUnresolvedImageSizes(true);
        setAllImageSizes(new Map(sizeMap));
        try {
          const { sizes, absent } = await listImageSizes(supabase, auth.pubkey, missing);
          for (const [uuid, sz] of sizes) sizeMap.set(uuid, sz);
          for (const uuid of absent) absentBlobs.current.add(uuid);
          if (cancelled) return;
          for (const uuid of missing) {
            const sz = sizeMap.get(uuid);
            if (!sz) continue;
            const rec = await db.imageDedup.where('uuid').equals(uuid).first();
            if (rec) await db.imageDedup.put({ ...rec, encryptedSize: sz });
          }
        } catch { /* offline - keep unresolved flag so server quota stands in */ }
      }
      if (cancelled) return;
      const stillMissing = !isDemoMode() && !unsyncedLocal && !isUnsyncedLocalVault() && Boolean(auth.pubkey) &&
        remoteCandidates.some((u) => !sizeMap.has(u) && !absentBlobs.current.has(u));
      setUnresolvedImageSizes(stillMissing);
      setAllImageSizes(sizeMap);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keys track allBlobUuids
  }, [allImageUuidsKey, allFileUuidsKey, supabase, auth.pubkey, unsyncedLocal, storageSizeScanTick, sizeListingNow, ownSeen]);

  // One quota read at start for the footer's storage ring (#791), which
  // every screen shows: no recount, which the Files and Trash panes run on
  // open. Demo reads its inert defaults and touches no server. Local-only
  // vaults hold no server quota and skip all backend calls.
  useEffect(() => {
    if (unsyncedLocal || isUnsyncedLocalVault()) return;
    let stale = false;
    const unsub = onQuotaTick((ev) => {
      if (stale || ev.pubkey !== auth.pubkey) return;
      lastViewQuotaAtRef.current = { pubkey: ev.pubkey, at: ev.at };
      setViewQuota((prev) => (JSON.stringify(prev) === JSON.stringify(ev.quota) ? prev : ev.quota));
    });
    void fetchQuotaUsage(supabase, auth.isPro ?? false).then((q) => {
      if (stale) return;
      quotaRef.current = { usedBytes: q.totalBytes + q.imageBytes, maxBytes: q.maxTotalBytes };
      lastViewQuotaAtRef.current = { pubkey: auth.pubkey, at: Date.now() };
      setViewQuota((prev) => prev ?? q);
    }).catch(() => { /* the ring waits for the next read */ });
    return () => {
      stale = true;
      unsub();
    };
  }, [supabase, auth.isPro, auth.pubkey, unsyncedLocal]);

  useEffect(() => {
    if (unsyncedLocal || isUnsyncedLocalVault()) return;
    if (view !== 'files' && view !== 'trash') return;
    void refreshStorage();
    let stale = false;
    let busy = false;
    const readQuota = () => {
      if (document.hidden || busy || isDemoMode() || unsyncedLocal || isUnsyncedLocalVault()) return;
      const last = lastViewQuotaAtRef.current;
      if (viewQuotaRef.current !== null && last?.pubkey === auth.pubkey && Date.now() - last.at < 60_000) return;
      busy = true;
      void fetchQuotaUsage(supabase, auth.isPro ?? false).then((q) => {
        if (stale) return;
        quotaRef.current = { usedBytes: q.totalBytes + q.imageBytes, maxBytes: q.maxTotalBytes };
        lastViewQuotaAtRef.current = { pubkey: auth.pubkey, at: Date.now() };
        // The same numbers keep the same object, or this poll renders
        // the whole view again (issue #643).
        setViewQuota((prev) => (JSON.stringify(prev) === JSON.stringify(q) ? prev : q));
      }).catch(() => { /* retain the last successful quota */ }).finally(() => { busy = false; });
    };
    window.addEventListener('focus', readQuota);
    document.addEventListener('visibilitychange', readQuota);
    // Spec: docs/internal/billing-integration.md (billing panel refresh cadence)
    const timer = window.setInterval(readQuota, 5 * 60_000);
    return () => {
      stale = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', readQuota);
      document.removeEventListener('visibilitychange', readQuota);
    };
  }, [view, refreshStorage, supabase, auth.isPro, auth.pubkey, unsyncedLocal]);

  // Every tag in the account. Tag pickers read this one, so a note tag can
  // still go on a login; the sidebar reads railTagCounts below.
  const tagCounts = useMemo(
    () => countTags(allViewNotes, tagSortField, tagSortDir, graphIsNoteLocked),
    [allViewNotes, tagSortField, tagSortDir, graphIsNoteLocked, gatedIdsKey],
  );

  // The open section's own items, which the sidebar's tag list and folder
  // counts speak for. null in All, Pinned, Archive and Trash: those keep the
  // global rail. Spec: docs/internal/issues/archive/0335.md (decisions)
  const railNotes = useMemo(() => sectionNotes(
    view,
    listedNotes,
    new Set(allTasks.map((t) => t.noteId)),
    new Set(rawFileItems.map((f) => f.noteId)),
    listPrefs.showNoteTasks,
  ), [view, listedNotes, allTasks, rawFileItems, listPrefs.showNoteTasks]);
  const railTagCounts = useMemo(
    () => (railNotes ? countTags(railNotes, tagSortField, tagSortDir, graphIsNoteLocked) : tagCounts),
    [railNotes, tagSortField, tagSortDir, tagCounts, graphIsNoteLocked, gatedIdsKey],
  );

  // Unfiled count - the folder sibling of tagCounts.untagged. Drives the
  // muted "Unfiled" row under the folder tree (GitHub #235).
  // Unfiled is a Personal list: in Work the row hides, as it does at zero.
  const unfiledCount = useMemo(
    () => (activeSpace === 'work' ? 0 : (railNotes ?? allViewNotes).filter((n) => !n.folderId).length),
    [railNotes, allViewNotes, activeSpace]
  );

  // Split the sorted tag list into Favorites + Regular, based on the
  // synced user settings. Favorites appear in a dedicated group above
  // the Tags header. A favorite tag that no longer exists in the user's
  // vault (e.g. the user deleted all notes with it) is quietly dropped
  // from the Favorites list but kept in userSettings so that if the
  // tag gets recreated later the favorite flag comes back automatically.
  const favoriteTagsList = useMemo(() => {
    const tagCountMap = new Map(railTagCounts.tags);
    return userSettings.favoriteTags
      .filter((t) => tagCountMap.has(t))
      .map((t) => [t, tagCountMap.get(t) ?? 0] as [string, number]);
  }, [railTagCounts.tags, userSettings.favoriteTags]);
  const nonFavoriteTagsList = useMemo(() => {
    const favSet = new Set(userSettings.favoriteTags);
    return railTagCounts.tags.filter(([t]) => !favSet.has(t));
  }, [railTagCounts.tags, userSettings.favoriteTags]);

  // If the user is filtering by "Untagged" and that bucket drops to 0
  // (either because they tagged the last one, or restored the last one
  // from trash), the sidebar button disappears - so bounce the selection
  // back to "All notes" instead of leaving them staring at an empty
  // list that's filtered by a view that no longer exists in the UI.
  useEffect(() => {
    if (selectedTag === '__untagged__' && railTagCounts.untagged === 0) {
      setSelectedTag(null);
    }
  }, [selectedTag, railTagCounts.untagged]);

  // The same bounce for a real tag the open section does not use: the rail
  // no longer lists it, so a live filter on it would be one nobody can see
  // or click off. Folders need no twin: the tree always shows every folder.
  // An inline-only `#tag` clicked from a note body is never in the rail, and
  // stays active (with its list filter chip) while at least one item in the
  // open section - or any non-deleted item in a state view - carries it.
  useEffect(() => {
    if (!selectedTag || selectedTag === '__untagged__') return;
    if (railTagCounts.tags.some(([t]) => t === selectedTag)) return;
    const pool = railNotes ?? notes;
    if (pool.some((n) => n.deleted === 0 && noteHasTag(n, selectedTag, graphIsNoteLocked(n)))) return;
    setSelectedTag(null);
  }, [selectedTag, railTagCounts.tags, railNotes, notes, graphIsNoteLocked, gatedIdsKey]);

  // Same bounce for folders: if the active folder disappears (deleted
  // on another device, arriving via settings sync), fall back to All
  // items instead of a stranded empty filter. The Unfiled sentinel is
  // not a real folder, so it is exempt here and gets its own zero-count
  // bounce below (mirroring Untagged).
  useEffect(() => {
    // A folder of the other space is gone from this one's tree too.
    if (selectedFolder && selectedFolder !== UNFILED_ID && !spaceFolderList.some((f) => f.id === selectedFolder)) {
      setSelectedFolder(null);
    }
  }, [selectedFolder, spaceFolderList]);
  useEffect(() => {
    if (selectedFolder === UNFILED_ID && unfiledCount === 0) {
      setSelectedFolder(null);
    }
  }, [selectedFolder, unfiledCount]);

  // Note types the user switched off in the All options menu (the funnel in
  // the sidebar's All row). Empty for everyone who never opened that menu, so
  // the filter below costs one `.size` check in the common case.
  // Spec: docs/internal/specs/sidebar-views.md (All row funnel: which note types the All list holds)
  const hiddenTypesInAll = useMemo(
    () => new Set(userSettings.hiddenInAll.flatMap((v) => VIEW_NOTE_TYPES[v] ?? [])),
    [userSettings.hiddenInAll],
  );

  /**
   * The tag + folder scope as one predicate.
   *
   * Shared by the notes list and by the id set that scopes the Tasks and
   * Files feeds, so the two can never disagree about what a filter means.
   * A folder holds its direct members, or its whole branch while the
   * Subfolders switch is on.
   */
  const inFolder = useMemo(
    () => (selectedFolder
      ? folderScope(userSettings.folders, selectedFolder, userSettings.includeSubfolders)
      : null),
    [selectedFolder, userSettings.folders, userSettings.includeSubfolders],
  );
  const inScope = useCallback((n: LocalNote) => {
    const locked = graphIsNoteLocked(n);
    if (selectedTag === '__untagged__') {
      if (n.tags.length > 0) return false;
    } else if (selectedTag && !noteHasTag(n, selectedTag, locked)) {
      return false;
    }
    return inFolder ? inFolder(n.folderId) : true;
  }, [selectedTag, inFolder, graphIsNoteLocked, gatedIdsKey]);

  /**
   * The check-ins of the open list: journal entries with tracker values and
   * no text. Journals and All hide them unless "Show check-ins without text"
   * is on; a search shows them, as it shows everything. The calendar, the
   * statistics and the exports read other pools and keep them.
   * Spec: docs/internal/issues/0439.md (Spec)
   */
  const checkInIds = useMemo(() => {
    if (view !== 'journal' && view !== 'home') return new Set<string>();
    return new Set(listedNotes.filter(isCheckIn).map((n) => n.id));
  }, [view, listedNotes]);
  // A tracker in focus shows its check-ins: a day with only a value is the
  // point of the filter. Spec: docs/internal/specs/tracker-focus-771.md (D4)
  const focusShowsCheckIns = view === 'journal' && trackerFocus !== null;
  const hideCheckIns = !focusShowsCheckIns && !showTextless && !deferredSearch.trim() && checkInIds.size > 0;
  /** The mood each journal day shows in the Journals calendar's mood look:
   *  the newest entry with a mood, or "written" for a day with text and no
   *  mood. An entry behind its PIN shows nothing. */
  const journalMoods = useMemo(() => {
    const out = new Map<string, number | 'written'>();
    const from = new Map<string, string>();
    for (const n of listedNotes) {
      if (n.type !== 'journal' || isNoteLocked(n)) continue;
      const day = journalDateOf(n);
      if (!day) continue;
      const mood = (n.trackers as JournalTrackerData | undefined)?.mood;
      if (typeof mood === 'number') {
        const at = from.get(day);
        if (at === undefined || n.createdAt > at) {
          out.set(day, mood);
          from.set(day, n.createdAt);
        }
      } else if (!out.has(day) && (n.body ?? '').trim()) {
        out.set(day, 'written');
      }
    }
    return out;
    // gatedIdsKey: the lock predicate is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listedNotes, gatedIdsKey]);
  /**
   * The focus engine (`trackerFocus.ts`), loaded on demand like Statistics:
   * the tracker in focus in Journals, and the trackers the Calendar shows.
   * Built on the same notes, lock predicate and settings as Statistics, so
   * a value's tone matches the page beside it.
   * Spec: docs/internal/specs/tracker-focus-771.md (section 3)
   */
  const focusWanted = (view === 'journal' && trackerFocus !== null) || view === 'calendar';
  const [focusModule, setFocusModule] = useState<typeof import('./trackerFocus') | null>(null);
  useEffect(() => {
    if (!focusWanted || focusModule) return;
    let live = true;
    void import('./trackerFocus').then((m) => { if (live) setFocusModule(m); });
    return () => { live = false; };
  }, [focusWanted, focusModule]);
  const focusEngine: FocusEngine | null = useMemo(() => {
    if (!focusModule || !focusWanted) return null;
    return focusModule.buildFocusEngine({
      notes,
      isGated: isNoteLocked,
      trackerSettings: userSettings.trackerSettings,
      medications: userSettings.medications,
      factors: userSettings.factors,
      rangeId: focusModule.readRange(),
      t,
    });
    // gatedIdsKey: the lock predicate is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusModule, focusWanted, notes, gatedIdsKey, userSettings.trackerSettings, userSettings.medications, userSettings.factors, t]);
  /** The focus the Journals list applies: only once the engine knows the tracker. */
  const listFocus: TrackerFocus | null = view === 'journal' && trackerFocus && focusEngine?.byId(trackerFocus.id) ? trackerFocus : null;
  /** The trackers the Calendar shows on its days. Spec: docs/internal/specs/tracker-focus-771.md (section 6) */
  const calendarTrackersProp = useMemo(() => {
    if (!focusEngine || view !== 'calendar') return null;
    const shownIds = calendarTrackers.filter((id) => focusEngine.byId(id));
    return {
      choices: focusEngine.choices.map((c) => ({ id: c.d.id, d: c.d, name: focusEngine.name(c.d), stopped: c.stopped })),
      shown: shownIds,
      onChange: setCalendarTrackers,
      marks: (day: string) => focusEngine.marks(day, shownIds),
      // The Trackers overview: a day or the menu names no one tracker.
      onOpenStats: () => openStatistics(),
      onOpenEntry: (id: string) => openCalendarItem(id),
    };
  }, [focusEngine, view, calendarTrackers]);
  /** The focus as the Journals list draws it. Spec: docs/internal/specs/tracker-focus-771.md (section 4) */
  const listTrackerFocus = useMemo((): ListTrackerFocus | null => {
    if (!listFocus || !focusEngine || !focusModule) return null;
    const d = focusEngine.byId(listFocus.id);
    if (!d) return null;
    const days = focusEngine.days(listFocus);
    const answerable = d.kind === 'yesno' || (d.kind === 'set' && !!listFocus.tag);
    let locked = 0;
    for (const n of listedNotes) if (n.type === 'journal' && inScope(n) && isNoteLocked(n)) locked += 1;
    return {
      chip: {
        name: focusEngine.name(d),
        icon: <TrackerIcon d={d} />,
        ...(answerable ? { answer: { value: listFocus.answer ?? 'yes', onChange: (answer) => setTrackerFocus({ ...listFocus, answer }) } } : {}),
        ...(d.kind === 'set' && d.levels?.length ? {
          tags: {
            value: listFocus.tag ?? '',
            options: d.levels.map((level) => ({ value: level, label: focusEngine.tagName(d, level) })),
            onChange: (tag: string) => setTrackerFocus(tag ? { ...listFocus, tag } : { id: listFocus.id }),
          },
        } : {}),
        onClear: () => setTrackerFocus(null),
      },
      badgeOf: (n) => focusEngine.badge(n, listFocus),
      days,
      every: focusModule.usualGap(days.map((x) => x.date)),
      locked,
      onCalendar: () => {
        setCalendarTrackers([...calendarTrackers, d.id]);
        void handleSelectView('calendar');
      },
    };
    // gatedIdsKey: the lock predicate is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listFocus, focusEngine, focusModule, listedNotes, inScope, gatedIdsKey, calendarTrackers]);
  const hiddenCheckInCount = useMemo(() => {
    if (!hideCheckIns) return 0;
    let count = 0;
    for (const n of listedNotes) if (checkInIds.has(n.id) && inScope(n)) count += 1;
    return count;
  }, [hideCheckIns, listedNotes, checkInIds, inScope]);
  // How many items the All options menu hides from the open All list, so an
  // empty All says the items are filtered out rather than "No notes yet.".
  // Same pool as the All branch of displayNotes; a search has its own line.
  const hiddenInAllCount = useMemo(() => {
    if (view !== 'home' || !hiddenTypesInAll.size || deferredSearch.trim()) return 0;
    const pool = userSettings.archivedInAll ? activeNotes : listedNotes;
    let count = 0;
    for (const n of pool) if (hiddenTypesInAll.has(n.type) && inScope(n)) count += 1;
    return count;
  }, [view, hiddenTypesInAll, deferredSearch, userSettings.archivedInAll, activeNotes, listedNotes, inScope]);

  // The counts on the Vault's kind chips: the list the view filters, with
  // the same scope and Other toggles, before the kind.
  // Spec: docs/contrib/passkeys.md (section 7)
  const vaultCounts = useMemo(() => {
    if (view !== 'vault') return null;
    let pool = listedNotes;
    if (selectedTag || selectedFolder) pool = pool.filter(inScope);
    if (!listPrefs.showLocked) pool = pool.filter((n) => n.locked !== 1);
    if (!listPrefs.showProtected) pool = pool.filter((n) => n.pinProtected !== 1);
    const shut = new Set(gatedIdsKey.split(' '));
    return vaultKindCounts(pool, (n) => shut.has(n.id));
  }, [view, listedNotes, selectedTag, selectedFolder, inScope, listPrefs, gatedIdsKey]);

  // While the open folder lists its whole branch, a subfolder's chip names
  // its path below that folder instead, so two subfolders that share a name
  // read apart. Safe only because TagChips, inside the list panes, is the one
  // reader of `folderNames`. Spec: docs/internal/specs/folder-subfolders.md (D4)
  const folderNames = useMemo(() => {
    const names = new Map(userSettings.folders.map((f) => [f.id, f.name]));
    if (selectedFolder && selectedFolder !== UNFILED_ID && userSettings.includeSubfolders) {
      for (const [id, path] of branchPathLabels(userSettings.folders, selectedFolder)) names.set(id, path);
    }
    return names;
  }, [userSettings.folders, selectedFolder, userSettings.includeSubfolders]);
  // Full parent paths for Group by Folder headers ("Prose / Arabic", "Short / Arabic")
  // so sibling subtrees sharing leaf names never render duplicate headers.
  const folderGroupLabels = useMemo(() => {
    const openBranch =
      selectedFolder && selectedFolder !== UNFILED_ID && userSettings.includeSubfolders ? selectedFolder : null;
    const labels = folderPathLabels(userSettings.folders, openBranch);
    if (openBranch) {
      const root = userSettings.folders.find((f) => f.id === openBranch);
      if (root) labels.set(root.id, root.name);
    }
    return labels;
  }, [userSettings.folders, selectedFolder, userSettings.includeSubfolders]);
  setFolderGroupLabels(folderGroupLabels);
  const listToday = useToday();

  const displayNotes = useMemo(() => {
    // Tasks view is not a notes list - the middle column renders its
    // own UI. Return an empty list so the auto-select effect below
    // clears any stale selection.
    if (view === 'tasks') return [];
    if (view === 'files') return [];
    // Home draws widgets, not a list. Spec: docs/internal/specs/dashboard.md (section 2)
    if (view === 'dashboard') return [];
    // The Markdown pillar reads from the user's disk, never from the encrypted
    // store. Falling through would compute the whole Notes list for a pane that
    // cannot display it, and worse, would put encrypted notes one wiring
    // mistake away from a plaintext surface.
    if (view === 'markdown') return [];
    let list: LocalNote[];
    if (view === 'trash') {
      list = trashedNotes;
    } else if (view === 'home') {
      // All Items - every active type except the ones switched off in the All
      // options menu. Deliberately only this branch: a single-type pillar must
      // never filter itself (the Vault list would hide the vault), Trash is
      // exempt like the two filters further down so nothing is marooned there,
      // and Pinned answers to the pin, not to this. The tag and folder views
      // come along for free - a tag click sets view to 'home'.
      // A search of All also finds archived items, so nothing is lost, and
      // the All switch can let them in for good; the row marks them.
      // Spec: docs/internal/issues/archive/0388.md (search finds archived, archived in All)
      const pool = deferredSearch.trim() || userSettings.archivedInAll ? activeNotes : listedNotes;
      list = hiddenTypesInAll.size
        ? pool.filter((n) => !hiddenTypesInAll.has(n.type))
        : pool;
    } else if (view === 'archive') {
      // Every type, pinned first through compareNotes like any list.
      list = archivedNotes;
    } else if (view === 'starred') {
      list = listedNotes.filter((n) => n.starred === 1);
    } else if (view === 'journal') {
      list = listedNotes.filter((n) => n.type === 'journal');
    } else if (view === 'vault') {
      // Spec: docs/contrib/passkeys.md (section 5.1, Kinds)
      const shut = vaultFilter === 'passkey' ? new Set(gatedIdsKey.split(' ')) : null;
      list = listedNotes.filter((n) => matchesVaultFilter(vaultFilter, n, shut?.has(n.id)));
    } else if (view === 'bookmarks') {
      list = listedNotes.filter((n) => n.type === 'link');
    } else if (view === 'contacts') {
      list = listedNotes.filter((n) => n.type === 'contact');
    } else if (view === 'drawings') {
      list = listedNotes.filter((n) => n.type === 'drawing');
    } else if (view === 'calendar') {
      // The agenda draws from the calendar index; this list holds the events
      // for the footer and the keys.
      list = listedNotes.filter((n) => n.type === 'event');
    } else {
      // Notes pillar - only plain notes (excludes journals, files, vault types).
      list = listedNotes.filter((n) => n.type === 'note');
    }
    // Tag + folder scope. Both apply in every view, and to each other.
    if (selectedTag || selectedFolder) list = list.filter(inScope);
    if (listFocus && focusEngine) list = list.filter((n) => focusEngine.matches(n, listFocus));
    if (hideCheckIns) list = list.filter((n) => !checkInIds.has(n.id));
    // Hide locked / protected notes per the user's "Other" toggles.
    // Trash bypasses both filters so nothing gets marooned there.
    if (view !== 'trash') {
      if (!listPrefs.showLocked) list = list.filter((n) => n.locked !== 1);
      if (!listPrefs.showProtected) list = list.filter((n) => n.pinProtected !== 1);
    }
    if (deferredSearch.trim()) {
      // When the user is actively searching, prioritise relevance:
      // shared list search replays MiniSearch hits first, followed by
      // substring (`notesHolding`) and dated hits in list sort order, then
      // narrows multi-term queries to exact phrase matches.
      const shut = new Set(gatedIdsKey.split(' '));
      const isGated = (n: LocalNote) => shut.has(n.id);
      const dated = itemsDatedAs(deferredSearch, list, isGated);
      return filterNotesByListSearch(deferredSearch, list, {
        dated,
        isGated,
        compareFallback: (a, b) => compareNotes(a, b, listPrefs, view === 'journal', isGated),
      });
    }
    // No search active - apply the user's sort pref, then order into the active
    // Group by buckets while keeping that sort intact inside each bucket.
    const sorted = list.slice();
    const shut = new Set(gatedIdsKey.split(' '));
    sorted.sort((a, b) => compareNotes(a, b, listPrefs, view === 'journal', (n) => shut.has(n.id)));
    return orderNotesForGroup(sorted, {
      view,
      listPrefs,
      now: parseDay(listToday),
      isGated: (n) => shut.has(n.id),
      viewOrder: userSettings.viewOrder,
      folderNames: folderGroupLabels,
    });
  // searchIndexVersion: searchNotes reads a module-level index that
  // updates AFTER the render a state change triggers - the version bump
  // is what re-runs this memo against the fresh index.
  }, [activeNotes, listedNotes, archivedNotes, userSettings.archivedInAll, userSettings.viewOrder, trashedNotes, deferredSearch, inScope, selectedTag, selectedFolder, view, listPrefs, vaultFilter, hiddenTypesInAll, searchIndexVersion, gatedIdsKey, hideCheckIns, checkInIds, listFocus, focusEngine, folderGroupLabels, listToday]);
  // How many items this view would show in the other space, so an empty list
  // says where they are: a user took items in the other space for lost data.
  // Only while the list is empty. A folder belongs to one space, and a search
  // and Trash have their own lines, so those return 0.
  // Spec: docs/internal/specs/spaces.md (section 6, Empty list names the other space)
  const otherSpaceCount = useMemo(() => {
    if (!otherSpace || displayNotes.length > 0 || deferredSearch.trim() || selectedFolder || view === 'trash') return 0;
    const types = VIEW_NOTE_TYPES[view];
    let count = 0;
    for (const n of liveNotes) {
      if (!inSpace(n, otherSpace, spaceOfFolder)) continue;
      if (view === 'archive' ? n.archived !== 1 : n.archived === 1) continue;
      if (view === 'starred' ? n.starred !== 1 : view === 'home' ? hiddenTypesInAll.has(n.type) : !types?.includes(n.type)) continue;
      if (selectedTag && !inScope(n)) continue;
      count += 1;
    }
    return count;
  }, [otherSpace, displayNotes.length, deferredSearch, selectedFolder, view, liveNotes, spaceOfFolder, hiddenTypesInAll, selectedTag, inScope]);
  const otherSpaceLine = otherSpace && otherSpaceCount > 0
    ? t('empty.inOtherSpace', { count: otherSpaceCount, space: t(`shell:spaces.${otherSpace}`) })
    : undefined;

  // Tag + folder + view compose: when either filter is active, the Tasks and
  // Files pillars (which render from their own data feeds, not displayNotes)
  // get scoped copies. The sidebar counts follow the section (railNotes).
  const scopeNoteIds = useMemo(
    () => (selectedTag || selectedFolder
      ? new Set(listedNotes.filter(inScope).map((n) => n.id))
      : null),
    [listedNotes, inScope, selectedTag, selectedFolder]
  );
  const scopedAllTasks = useMemo(
    () => (scopeNoteIds ? allTasks.filter((t) => scopeNoteIds.has(t.noteId)) : allTasks),
    [allTasks, scopeNoteIds]
  );
  const scopedActiveNotes = useMemo(
    () => (scopeNoteIds ? listedNotes.filter((n) => scopeNoteIds.has(n.id)) : listedNotes),
    [listedNotes, scopeNoteIds]
  );
  // All lists the encrypted items only; a search there also counts the open
  // Markdown folder's files whose path matches, as the Markdown pane's own
  // filter does, and offers them as one entry (NotesList).
  const markdownBridgeCount = useMemo(() => {
    const q = deferredSearch.trim();
    if (view !== 'home' || !q || !markdownDir) return 0;
    const match = textTermsMatcher(q);
    return markdownDir.entries.filter((e) => match(e.relPath)).length;
  }, [view, deferredSearch, markdownDir]);
  const markdownBridge = markdownBridgeCount
    ? {
        count: markdownBridgeCount,
        onOpen: () => {
          setMarkdownFilterSeed(search.trim());
          setMarkdownDirFilter(null);
          setMarkdownTagFilter(null);
          void handleSelectView('markdown');
        },
      }
    : undefined;

  const scopedFileItems = useMemo(
    () => (scopeNoteIds ? fileItems.filter((f) => scopeNoteIds.has(f.noteId)) : fileItems),
    [fileItems, scopeNoteIds]
  );

  // The Tasks pillar's note list, derived from the exact inputs TasksList
  // renders from. It feeds displayNotesRef, so anything this list and the
  // rendered one disagree on - a filter, the folder scope, the order -
  // lets multi-select address rows the user cannot see.
  const taskContainingNotes = useMemo(
    () => selectTaskNotes(scopedActiveNotes, scopedAllTasks, deferredSearch, listPrefs, isNoteLocked),
    // gatedIdsKey: the lock predicate is a fresh function each render, and
    // this is the value that changes when its answer does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scopedActiveNotes, scopedAllTasks, deferredSearch, listPrefs, gatedIdsKey, userSettings.viewOrder, folderGroupLabels, listToday]
  );

  // Mirror displayNotes into a ref so the multi-select callbacks
  // (declared above) can read the current filtered list without
  // capturing it in their useCallback deps.
  useEffect(() => {
    displayNotesRef.current =
      view === 'tasks' ? taskContainingNotes : displayNotes;
  }, [displayNotes, view, taskContainingNotes]);

  // The Files view's size of the account's own storage (fig 8), counted when
  // the view opens and again when its files change (an upload, a delete).
  const ownRecount = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!ownFilesHere || view !== 'files') { if (!ownFilesHere) setOwnFilesBytes(null); return; }
    // Counted again once a file stored or removed here has landed, once for a batch
    // (not a listing of the whole storage for each file); the count asked last is shown.
    let alive = true;
    let asked = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const count = () => { const mine = ++asked; void ownStorageSize(auth.pubkey).then((size) => { if (alive && mine === asked) setOwnFilesBytes(size?.bytes ?? null); }); };
    const soon = () => { clearTimeout(timer); timer = setTimeout(count, 1_500); };
    ownRecount.current = soon;
    count();
    window.addEventListener(OWN_STORAGE_CHANGED, soon);
    return () => { alive = false; clearTimeout(timer); ownRecount.current = null; window.removeEventListener(OWN_STORAGE_CHANGED, soon); };
    // And when the choice changes while the files stay in the storage (closed, then open).
  }, [ownFilesHere, view, auth.pubkey, ownSeen]);
  // A file another device added or removed: counted once the list settles.
  const ownListLength = useRef(scopedFileItems.length);
  useEffect(() => {
    if (ownListLength.current === scopedFileItems.length) return;
    ownListLength.current = scopedFileItems.length;
    ownRecount.current?.();
  }, [scopedFileItems.length]);

  // Global view mode. 'auto' resolves to grid on wide screens (>=1400px)
  // and list otherwise, so a wide window fills the space with tiles instead
  // of a narrow list beside an empty editor. An explicit List/Grid choice
  // from any toggle pins it. Spec: docs/internal/specs/grid-view.md (default viewMode is 'list', not 'auto', despite this resolver).
  const [wideScreen, setWideScreen] = useState<boolean>(
    () => typeof window !== 'undefined' && window.matchMedia('(min-width: 1400px)').matches,
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1400px)');
    const on = () => setWideScreen(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  // The layout choice is per device (viewMode.ts); the synced value is only
  // the start value for a device that never picked.
  const [deviceViewMode, setDeviceViewMode] = useViewMode(userSettings.viewMode);
  // A folder with its own settings has its own layout too, synced with them.
  const viewMode = scopeEntry?.layout ?? deviceViewMode;
  const scopeRemembers = scopeEntry !== null;
  const setViewMode = useCallback((next: typeof deviceViewMode) => {
    if (!prefsScope || !scopeRemembers) { setDeviceViewMode(next); return; }
    mutateSettings((prev) => {
      const entry = scopedPrefs(prev.scopedListPrefs, prefsScope);
      return entry ? { ...prev, scopedListPrefs: setScopedPrefs(prev.scopedListPrefs, prefsScope, { ...entry, layout: next }) } : prev;
    });
  }, [prefsScope, scopeRemembers, setDeviceViewMode, mutateSettings]);
  const viewModeCtx = useMemo(() => ({ mode: viewMode, set: setViewMode }), [viewMode, setViewMode]);
  const effectiveViewMode: 'list' | 'grid' =
    viewMode === 'list' || viewMode === 'grid'
      ? viewMode
      : wideScreen
        ? 'grid'
        : 'list';

  // Grid layout applies to the standard notes lists only. Tasks and Files
  // render their own specialized components, so they stay list-shaped.
  // The Calendar agenda has no tile layout, so it always takes the list panes.
  // Home is always a grid of widgets. Spec: docs/internal/specs/dashboard.md (section 1)
  const gridMode = (effectiveViewMode === 'grid' || view === 'dashboard') && view !== 'calendar';


  // With nothing open, auto-select the first visible note whenever the
  // filtered list changes, so the editor pane is not empty while notes exist.
  // An open note is never replaced (#823). Exceptions:
  //   - Empty list (trash folder empty, brand-new user, no search matches):
  //     nothing opens, so the empty-state message shows.
  //   - Mobile (<md): don't auto-open a note because the list and editor
  //     are mutually exclusive on small screens; tapping a tag should show
  //     the list, not punch straight through into an editor. We still
  //     clear a stale selection if the selected note left the list.
  // Closing the last tab empties the pane until the list changes scope.
  // Spec: docs/internal/issues/0568.md (Spec)
  const listScope = listScopeKey(view, selectedFolder, selectedTag, filterSpace, search);
  const closedScopeRef = useRef<string | null>(null);
  // The same scope without the search, which keeps no place: what a return to
  // this view, folder, tag and space brings back. Spec: docs/internal/specs/keep-my-place.md
  const placeScope = search ? null : listScopeKey(view, selectedFolder, selectedTag, filterSpace, '');
  // The note open at the last quit, offered once the list has loaded. A
  // re-lock hands its own note back through the first selection instead.
  const lastOpenRef = useRef<string | null>(selectedId === null ? readLastOpen() : null);
  useEffect(() => {
    if (selectedId !== null) closedScopeRef.current = null;
    // Tasks view owns its own selection rules: clicking a task opens
    // the source note in the editor while keeping the tasks UI in the
    // middle column. displayNotes is empty for Tasks by design, so
    // this effect would clobber that selection if it ran.
    // The Calendar shows its month while nothing is open, so it never auto-opens.
    // Home lists no items either: an item opened from a widget stays open
    // until it is closed. Spec: docs/internal/specs/dashboard.md (section 2)
    // A cold start on one of these views drops the note open at quit: the
    // person chose where to start, and a later switch to a list must show the
    // list, not that note (#761). Spec: docs/internal/specs/keep-my-place.md (section 3)
    if (view === 'tasks' || view === 'files' || view === 'calendar' || view === 'dashboard' || view === 'markdown') {
      lastOpenRef.current = null;
      return;
    }
    const isDesktop =
      typeof window !== 'undefined' &&
      window.matchMedia('(min-width: 768px)').matches;
    // An item with a tab is a valid selection on both desktop and phone,
    // even when the list's filter hides it. See docs/internal/specs/note-tabs.md
    // (section 5).
    // A check-in the list hides stays open once opened: from the calendar,
    // from the check-in card, from a note-link. Spec: docs/internal/issues/0439.md (Spec)
    const selectionInList =
      selectedId != null &&
      (displayNotes.some((n) => n.id === selectedId) ||
        (hideCheckIns && checkInIds.has(selectedId)) ||
        // An entry open when a tracker comes into focus stays open.
        (listFocus !== null && listedNotes.some((n) => n.id === selectedId && n.type === 'journal')) ||
        // A source note opened from Bookmarks ("Links in other items") stays
        // open in the Bookmarks view so Back on phone returns to Bookmarks (#981).
        (view === 'bookmarks' && scopedActiveNotes.some((n) => n.id === selectedId)) ||
        spaceTabs.tabIds.has(selectedId));
    // A note-link jump outranks this effect until the list catches up with
    // it. Any other selection retires the jump, and so does the target
    // arriving in the list. See `linkTargetRef`.
    if (linkTargetRef.current !== null) {
      if (selectedId === linkTargetRef.current && !selectionInList) return;
      linkTargetRef.current = null;
    }
    // A cold start reopens the note that was open at quit, on a phone too,
    // once the list holds it. Anything that opened an item first wins.
    const lastOpen = lastOpenRef.current;
    if (lastOpen !== null && displayNotes.length > 0) {
      lastOpenRef.current = null;
      if (selectedId === null && (displayNotes.some((n) => n.id === lastOpen) || spaceTabs.tabIds.has(lastOpen))) {
        setSelectedId(lastOpen);
        return;
      }
    }
    if (!isDesktop) {
      if (selectedId && !selectionInList) setSelectedId(null);
      return;
    }
    // A note opens only when the person opens it (#823): an open item stays
    // open when the list stops showing it, after a click on a folder, tag,
    // view or space, or a search. Only an item that is gone, trashed or
    // deleted here or on another device, leaves, and the pane stays empty
    // until the list changes scope. Spec: docs/internal/specs/keep-my-place.md (section 2.2)
    if (selectedId !== null && !selectionInList) {
      if (notes.some((n) => n.id === selectedId && n.trashed === 0)) return;
      closedScopeRef.current = listScope;
      setSelectedId(null);
      return;
    }
    // Grid mode: the grid is the primary surface, so never auto-open a note.
    if (gridMode) return;
    if (displayNotes.length === 0) return;
    if (keepsEmptyPane(closedScopeRef.current, listScope, selectedId)) return;
    if (!selectionInList) {
      // Back in a list visited earlier: its item, or the empty pane it was
      // left with. A remembered item that has left the list falls through.
      const back = placeScope === null ? undefined : rememberedSelection(placeScope);
      if (back === null && selectedId === null) return;
      if (back && displayNotes.some((n) => n.id === back)) {
        setSelectedId(back);
        return;
      }
      const first = displayNotes[0];
      if (first) setSelectedId(first.id);
    }
  }, [notes, displayNotes, selectedId, view, gridMode, spaceTabs.tabIds, hideCheckIns, checkInIds, listScope, placeScope, listFocus, listedNotes, scopedActiveNotes]);

  // What each list had open, read back by the effect above. Only an item the
  // list holds is kept: a space switch renders the new list before the old
  // item has left the selection.
  useEffect(() => {
    if (placeScope === null || selectedId === null) return;
    if (displayNotes.some((n) => n.id === selectedId)) rememberSelection(placeScope, selectedId);
  }, [placeScope, selectedId, displayNotes]);

  // "Open items in tabs" works like a browser: the item you open takes the
  // place of the one before it in its tab. Every way of opening an item
  // lands here (a click, J and K, search, a note-link, a new item), because
  // this watches the selection rather than the gestures. A pinned tab keeps
  // its item, so the next one opens in a new tab. An empty draft leaves with
  // its tab, as it would on closing it. The id is followed only once it is in
  // `notes`: the tab list prunes an id it cannot find there. A sidebar click
  // clears the selection before the list picks its first item, so an empty
  // selection keeps the last followed id: that first item takes over the tab
  // you were on instead of opening a new one.
  // Spec: docs/internal/specs/note-tabs.md (section 2)
  const tabFollowRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = tabFollowRef.current;
    if (selectedId === prev || selectedId === null) return;
    if (!openItemsInTabs || view === 'trash' || view === 'markdown') {
      tabFollowRef.current = selectedId;
      return;
    }
    const next = notes.find((n) => n.id === selectedId);
    if (!next || next.trashed === 1) return;
    tabFollowRef.current = selectedId;
    if (openTabs.tabIds.has(selectedId)) return;
    // A tab of the other space is never taken over: after a space switch
    // the first item of the new space gets a tab of its own.
    const replaces = prev !== null && spaceTabs.tabIds.has(prev) && !openTabs.pinnedIds.has(prev);
    openTabs.followTab(replaces ? prev : null, selectedId);
    if (replaces) {
      void (async () => {
        if (await discardIfEmpty(prev, true)) { await refresh(); void runSync(); }
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, notes, openItemsInTabs, view, openTabs.tabIds, spaceTabs.tabIds, openTabs.pinnedIds]);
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
  // See docs/internal/specs/oauth-zk-fix.md.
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

  const selected = notes.find((n) => n.id === selectedId) ?? null;

  // A note the user is working in must not lock under them, so while a
  // protected note is the open one, input carries the unlock window forward.
  // The watch ends when that note stops being the open one, which is when the
  // window starts running out again (issue #254).
  // A note shut with Lock is not being worked in: input at its gate must not
  // carry the window forward for the other protected notes (#723).
  // An open protected section keeps the window open while the person works
  // in it, as an open protected note does; otherwise the section would shut
  // mid-typing. Cost: that work keeps protected notes open too.
  // Spec: docs/internal/specs/section-lock.md (section 7)
  const inOpenSection = keepsSectionOpen(view, selected, protectedViews, shutViews);
  const selectedIsProtected = (selected?.pinProtected === 1 && !isNoteRelocked(selected.id)) || inOpenSection;
  useEffect(() => {
    if (!selectedIsProtected) return;
    return startPinKeepAlive(userSettings.pinTimeoutMinutes);
  }, [selectedIsProtected, selectedId, userSettings.pinTimeoutMinutes]);

  /**
   * Previous and next note IN THE LIST, for the editor header's two
   * chevrons and their shortcuts (GitHub #246).
   *
   * "The list" is whatever the list pane is showing, filters and sort
   * included, which is also what the grid renders - both read
   * `displayNotes`, so the arrows follow either without knowing which is
   * on screen. The tasks pillar is the one view with a list of its own.
   *
   * Bookmarks now open their detail pane on selection just like every other
   * item (#981, #1027), so the prev/next arrows step through them normally.
   * Nothing to step to leaves the arrow disabled, so it never promises a
   * move it will not make - which is why one helper answers both questions.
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
   * Whether the wide pane currently holds something.
   *
   * The two-pane layout below is written around `selected`, which is a NOTE.
   * The Markdown pillar never selects a note - what it opens lives in
   * `markdownFile` - so `selected` is null there even with a file open, and the
   * layout drew the wrong conclusion twice: below `md` the list kept the full
   * width and the file pane stayed hidden, so opening a file looked like
   * nothing happened; in grid mode the file pane was hidden at EVERY width.
   */
  const [bookmarkFocusSignal, setBookmarkFocusSignal] = useState(0);
  const paneOccupied = selected != null || (view === 'markdown' && markdownFile != null);
  // A grid with nothing open still docks the pane beside it while there are
  // tabs, so the tab strip stays in reach (#789). Only where the grid keeps
  // room beside it (1400px and up), and never on Home, which is all widgets.
  // Spec: docs/internal/specs/note-tabs.md
  // The strip shows once there is something to switch between: two tabs, or a
  // pinned one (which stays when its item is closed). One open item alone
  // draws no strip, and the note gets the row.
  // Spec: docs/internal/specs/note-tabs.md (section 3)
  const tabStripShown = tabsShown
    && (spaceTabs.tabs.length > 1 || spaceTabs.tabs.some((n) => openTabs.pinnedIds.has(n.id)));
  const tabsPane = gridMode && !paneOccupied && view !== 'dashboard' && view !== 'markdown'
    && tabStripShown;

  // Two items side by side ("Open side by side"). The open item is the
  // focused side; the pair's other id is drawn beside it. Every path that
  // opens an item keeps acting on `selectedId`, so it lands on the focused
  // side, and a click in the other side selects that side's item.
  // Spec: docs/internal/specs/side-by-side-notes.md
  const [editorAreaEl, setEditorAreaEl] = useState<HTMLElement | null>(null);
  const [editorAreaWidth] = useSteppedWidth(editorAreaEl, (w) => (fitsSourcePreview(w) ? 'wide' : 'narrow'));
  const lastFocusRef = useRef<Side>('left');
  const sideRoom = tabsShown && !isMobile && fitsSourcePreview(editorAreaWidth) && view !== 'trash' && view !== 'markdown';
  const sideView = pairView(openTabs.pair, selectedId, lastFocusRef.current);
  const sideNote = sideView && sideRoom && selected
    ? notes.find((n) => n.id === sideView.otherId && n.trashed === 0 && spaceTabIds.has(n.id)) ?? null
    : null;
  const sideNoteId = sideNote?.id ?? null;
  const paired = sideNote !== null;
  const focusAt: Side = sideView?.focusAt ?? lastFocusRef.current;
  const [leftRevision, bumpLeft] = usePaneRevision(focusAt === 'left', editorRevision);
  const [rightRevision, bumpRight] = usePaneRevision(focusAt === 'right', editorRevision);
  // The pair as drawn is the pair kept: an item opened from the list takes
  // the focused side's place in it.
  useEffect(() => {
    if (!paired || !sideView) return;
    lastFocusRef.current = sideView.focusAt;
    openTabs.setPair(sideView.pair);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paired, sideView?.pair.left, sideView?.pair.right, sideView?.focusAt]);
  // The keyboard follows the focus mark: a side that loses it lets go of the
  // caret, or keys typed after "Open side by side" would land in the side
  // that is no longer focused, and a menu or dialog that hands the caret back
  // on close would move the focus there again.
  useLayoutEffect(() => {
    if (!paired) return;
    const active = document.activeElement;
    const side = active instanceof HTMLElement ? active.closest('[data-side]') : null;
    if (side && side.getAttribute('data-side') !== focusAt) (active as HTMLElement).blur();
  }, [paired, focusAt, selectedId]);
  // The side beside reads a body another device wrote by remounting, as the
  // open editor does in useSyncOrchestrator; a body its own editor wrote is
  // no reason to.
  const sideBodyRef = useRef<{ id: string; body: string } | null>(null);
  useEffect(() => {
    const prev = sideBodyRef.current;
    sideBodyRef.current = sideNote ? { id: sideNote.id, body: sideNote.body } : null;
    if (!sideNote || !prev || prev.id !== sideNote.id || prev.body === sideNote.body) return;
    if (editingBodyRef.current.has(sideNote.id) || sideNote.body === openEditorBody(sideNote.id)) return;
    if (focusAt === 'left') bumpRight(); else bumpLeft();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sideNote?.id, sideNote?.body]);
  const idlePaneRefs = useMemo(() => ({
    titleInputRef: { current: null },
    tagInputRef: { current: null },
    editorRef: sideEditorRef,
    drawingFlushRef: sideDrawingFlushRef,
    noteOptionsButtonRef: { current: null },
    setHeaderRow: () => {},
    setNoteScroller: () => {},
  }), []);

  /** "Open side by side" is offered for an item that is not on screen yet. */
  function offersSideBySide(id: string): boolean {
    return sideRoom && selectedId !== null && id !== selectedId && id !== sideNote?.id;
  }

  /** The item opens on the side away from the open one, replacing what that
   *  side showed, and takes the focus. Both items get a tab (setPair). */
  function openSideBySide(id: string) {
    if (!selectedId || !offersSideBySide(id)) return;
    openTabs.setPair(pairWith(selectedId, id, paired ? sideView : null, lastFocusRef.current));
    void selectBookmarkForEdit(id);
  }

  /** A click or a focus in the side that is not focused moves the focus there. */
  function focusSide(id: string) {
    if (id !== selectedId) void selectBookmarkForEdit(id);
  }

  /** The X of one side. The other side fills the area; closing the focused
   *  side gives the focus to the other. Both items keep their tabs. */
  function closeSide(at: Side) {
    if (!sideView) return;
    if (at === sideView.focusAt) {
      lastFocusRef.current = otherSide(at);
      void selectBookmarkForEdit(sideView.otherId);
    } else {
      lastFocusRef.current = sideView.focusAt;
    }
    openTabs.setPair(null);
  }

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


  /** True when either app footer is on screen. Both footers gate on this, and
   *  so does the editor column's bottom padding: with a footer below, the
   *  column only needs the small gap that seats the word-count row on the
   *  footer's divider; without one the column IS the bottom of the screen and
   *  has to clear the home indicator itself. */
  const chromeHidden = zenMode || fullScreenMode;
  const footerVisible = !softKeyboardUp && !(chromeHidden && selected);
  // On a phone the bar steps aside while a note is read: down sends it away,
  // up, the top and the end bring it back. It never leaves a list, where it
  // holds New. Spec: docs/internal/design/ui-patterns.md section 137
  const hasPhoneBar = useHasPhoneBar();
  const canFullScreen = !hasPhoneBar && canOpenFullScreen(
    selected,
    view,
    selected ? isNoteLocked(selected) : false,
    selected ? removeProtectionFor === selected.id : false,
  );
  const flushBeforeFullScreenRef = useRef<(() => void) | null>(null);
  const exitFullScreen = useCallback(() => setFullScreenMode(false), []);
  const toggleFullScreen = useCallback(() => {
    if (!fullScreenMode) {
      editorRef.current?.flushPendingSave();
      flushBeforeFullScreenRef.current?.();
    }
    setFullScreenMode((v) => !v);
  }, [fullScreenMode]);
  useEffect(() => {
    if (fullScreenMode && !canFullScreen) setFullScreenMode(false);
  }, [fullScreenMode, canFullScreen]);
  useEffect(() => {
    if (!fullScreenMode) return;
    return startOsFullScreen(() => setFullScreenMode(false));
  }, [fullScreenMode]);
  const phoneBarRef = useRef<HTMLDivElement | null>(null);
  const barHideable = hasPhoneBar && !!selected && footerVisible;
  const { away: barAway, spot: noteSpot, scrolling: noteScrolling, keepShown: keepJumpShown, scrollTo: scrollNoteTo } = useNoteScroll(noteScrollerEl, barHideable, selectedId, phoneBarRef);
  // The one jump a long open note offers: to its end while it is read, to its
  // top near the end. In the phone bar, or as a pill at the foot of the text
  // column where the desktop footer shows. Spec: docs/internal/design/ui-patterns.md section 137
  const noteJump = useMemo(
    () => (selected && noteSpot !== 'short'
      ? { toTop: noteSpot === 'end', go: scrollNoteTo, scrolling: noteScrolling, keepShown: keepJumpShown }
      : undefined),
    [selected, noteSpot, scrollNoteTo, noteScrolling, keepJumpShown],
  );
  // The box in the phone bar a list's New button moves into.
  const [newSlot, setNewSlot] = useState<HTMLDivElement | null>(null);
  // The box in the sidebar (open or collapsed) it moves into from lg up.
  const [sideNewSlot, setSideNewSlot] = useState<HTMLDivElement | null>(null);

  // The selected note's editor mode: its session override if the user hit
  // "Show markdown" on this note, otherwise the synced default.
  // Spec: docs/internal/specs/editor-mode-toggle.md (precedence: per-note override beats the synced global default)
  const selectedEditorMode: 'formatted' | 'markdown' =
    (selected ? editorModeOverrides[selected.id] : undefined) ?? userSettings.editorMode;

  /**
   * Re-measure the open note whenever the note under the scroller changes.
   * The ResizeObserver covers a note GROWING as it is typed. It cannot cover
   * a SWAP: the scroller keeps its own box while its contents are replaced,
   * and the column is exchanged rather than resized, so the observer is left
   * holding a detached element that will never report again.
   *
   * A LAYOUT effect, not a plain one, and this is the whole reason. The first
   * build read the DOM inside `requestAnimationFrame` and measured the note
   * that was on its way out: the callback beat React's commit, re-observed
   * the OLD column, and the pill then stayed on a short note forever, because
   * nothing was watching the new one either. A layout effect runs after the
   * commit, so the column it finds is the one on screen. The frame after is a
   * second pass for whatever settles later, an image being the usual one.
   */
  useLayoutEffect(() => {
    measureBodyOverflow();
    const a = requestAnimationFrame(measureBodyOverflow);
    return () => cancelAnimationFrame(a);
  }, [selectedId, selectedEditorMode, editorRevision, measureBodyOverflow]);

  // Which of the editor header's icon groups fit, measured on the header
  // row itself rather than the viewport: the sidebar and the notes list are
  // drag-resizable, so a narrow editor pane under a wide window has to
  // collapse them too. That is the macOS case where the two left columns
  // squeeze the editor while the window stays wide.
  //
  // A CALLBACK ref, not an effect over a ref object. The header row is a
  // different DOM node after a remount, and an observer opened in an effect
  // keyed on `selectedId` went on watching the OLD node: the row visibly
  // changed width and no group ever appeared or left until the next reload.
  // A callback ref is handed the node every time it changes, which is the
  // only signal that cannot go stale. Same pattern as stickyTagRow above.
  const headerObserverRef = useRef<ResizeObserver | null>(null);
  const measureHeaderRef = useRef<() => void>(() => {});
  const setHeaderRow = useCallback((node: HTMLDivElement | null) => {
    headerObserverRef.current?.disconnect();
    headerObserverRef.current = null;
    if (!node) return;
    const measure = () => {
      const next = headerLayoutForWidth(node.clientWidth);
      setQuickActionsTier(next.quickActionsTier);
      setHeaderCompact(next.compact);
      setHeaderShowCalendar(next.showCalendar);
    };
    measureHeaderRef.current = measure;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    headerObserverRef.current = ro;
  }, []);
  // The observer alone is not reliable on a window resize in WKWebView (the
  // macOS app), so the window event drives the same measurement.
  useEffect(() => {
    const onResize = () => requestAnimationFrame(() => measureHeaderRef.current());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Lightweight stats used in the footer's clickable stats chip. We only
  // need the total note count and word count here; the full heatmap +
  // streaks still live inside StatsModal (opened by clicking the chip).
  // Derived from `displayNotes` so the chip matches the current view.
  // Tasks/files views return an empty displayNotes - fall back to all
  // active notes so the chip isn't blank.
  // The calendar's day map; with Spaces on it also knows each entry's space,
  // by its folder: an entry in a Work folder is Work, every other is Personal.
  const journalEntries = useMemo(
    () => journalDaysIndex(notes, spacesOn ? {
      spaceOf: (n) => (n.folderId && spaceOfFolder.get(n.folderId) === 'work' ? 'work' : 'personal'),
      open: activeSpace,
      titleOf: (n) => noteLinkName(n, isNoteLocked(n)),
    } : undefined),
    // gatedIdsKey: the lock predicate is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notes, spacesOn, spaceOfFolder, activeSpace, gatedIdsKey]
  );

  // The Calendar pillar's month, layout and open occurrence. A function
  // declaration is passed for the view switch: it is hoisted, and only runs
  // on a click. Spec: docs/internal/specs/calendar-pillar-spec.md (step 3)
  const calendar = useCalendarPillar({ view, selectedId, setSelectedId, selectView: (v) => handleSelectView(v) });
  // The remembered occurrence as one value for the editor header, the Schedule
  // view and both actions: none once the series no longer holds that day (a
  // skip, a shorter count, a move of the whole series).
  const openOccurrence = view === 'calendar' && selected
    ? liveOccurrence(selected.trackers as Record<string, unknown> | undefined, selected.type, calendar.occurrence)
    : null;
  // The events of the subscribed calendars, downloaded by this device and
  // held in memory only; they join the index read-only and are no items.
  // Spec: docs/internal/specs/calendar-pillar-spec.md (section 14)
  const feedToken = useMemo(() => sessionTokenOf(supabase), [supabase]);
  const calendarFeeds = useCalendarFeeds(userSettings.calendarFeeds, feedToken);
  // A removed calendar drops its space (#772) and its icon and color (#811).
  const feedsControl = useMemo(
    () => ({
      list: userSettings.calendarFeeds,
      onChange: (update: (prev: CalendarFeeds) => CalendarFeeds) => mutateSettings((prev) => {
        const calendarFeeds = update(prev.calendarFeeds);
        let itemStyles = prev.itemStyles;
        for (const [id, reg] of Object.entries(calendarFeeds)) {
          if (reg.v === null && typeof prev.calendarFeeds[id]?.v === 'string') {
            itemStyles = setItemLook(setFeedSpace(itemStyles, id, 'all'), feedLookKey(id), { icon: null, color: null });
          }
        }
        return { ...prev, calendarFeeds, itemStyles };
      }),
      looks: {
        styles: userSettings.itemStyles,
        set: (id: string, patch: Partial<Record<LookAttr, string | null>>) =>
          mutateSettings((prev) => ({ ...prev, itemStyles: setItemLook(prev.itemStyles, feedLookKey(id), patch) })),
      },
      spaces: spacesOn ? {
        of: (id: string) => feedSpace(userSettings.itemStyles, id),
        set: (id: string, space: SpaceView) => mutateSettings((prev) => ({ ...prev, itemStyles: setFeedSpace(prev.itemStyles, id, space) })),
      } : undefined,
    }),
    [userSettings.calendarFeeds, userSettings.itemStyles, spacesOn, mutateSettings],
  );
  // One index for every calendar: journal entries, notes and task lists on
  // their day, contacts on their birthday and other dates. Spec: docs/internal/specs/note-date.md (section 4)
  const calendarDays = useMemo(
    () => calendarIndex(calendarFeeds.items.length && !shutViews.has('calendar') ? [...notes, ...calendarFeeds.items] : notes, {
      feedOf: calendarFeeds.feedOf,
      titleOf: (n) => noteLinkName(n, isNoteLocked(n)),
      isGated: isNoteLocked,
      dateTitle: (name, label) => t('shell:calendar.contactDate', { name, label: t(`shell:contacts.labels.${label}`, { defaultValue: label }) }),
      birthdayTitle: (name, age) => t('shell:calendar.birthdayAge', { name, count: age }),
      vaultExpiryTitle: (name) => t('shell:calendar.vaultExpiry', { name }),
      vaultAlertDefault: proUnlocked(auth.isPro) ? userSettings.calendar.alertVaultExpiry : null,
      ...(spacesOn ? {
        // The calendar follows the open space, like the list.
        openOnly: !!filterSpace,
        // A subscribed calendar's event takes its calendar's space; All is null (#772).
        spaceOf: (n: LocalNote): Space | null => {
          const feedId = feedIdOf(n.id);
          if (feedId) {
            const space = feedSpace(userSettings.itemStyles, feedId);
            return space === 'all' ? null : space;
          }
          return n.folderId && spaceOfFolder.get(n.folderId) === 'work' ? 'work' : 'personal';
        },
        open: activeSpace,
      } : {}),
    }),
    // gatedIdsKey: the lock predicate is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notes, calendarFeeds, spacesOn, filterSpace, spaceOfFolder, activeSpace, gatedIdsKey, userSettings.itemStyles, userSettings.calendar.alertVaultExpiry, auth.isPro, t]
  );
  // The Calendar row counts the items today; zero draws nothing.
  const todayCount = calendarDays.entriesOf(toLocalIso(new Date())).length;
  const railCounts = useMemo(
    () => ({ ...viewCounts, calendar: todayCount || undefined }),
    [viewCounts, todayCount],
  );

  const footerStats = useMemo((): FooterStats => {
    // Each view counts the rows it draws, under the same name its rail row
    // carries. Words are summed only where text is the content.
    //
    // The Markdown pillar counts FILES ON DISK, not notes. Its displayNotes is
    // empty by design (nothing encrypted belongs to it). Its words are a true
    // total, summed from full bodies the tag index already read, and climb as
    // that background pass lands.
    if (view === 'markdown') {
      const words = [...markdownTags.byPath.values()]
        .reduce((sum, m) => sum + m.words, 0);
      const files = markdownDir?.entries.length ?? 0;
      return { count: files, label: t('footerStats.files', { count: files }), words };
    }
    // Files counts its rows before the type filter and search, and sums their
    // real sizes. A row the PIN guards carries no size, so it adds nothing.
    if (view === 'files') {
      const rows = visibleFileItems(scopedFileItems, gatedNoteIds(), listPrefs);
      const bytes = rows.reduce((sum, f) => sum + f.size, 0);
      return {
        count: rows.length,
        label: t('footerStats.files', { count: rows.length }),
        ...(bytes > 0 ? { size: formatBytes(bytes) } : {}),
      };
    }
    // Tasks counts the lists it draws and their open lines, by the rule the
    // rail's Tasks number follows: a line behind the PIN gate is not counted.
    if (view === 'tasks') {
      const byId = new Map(taskContainingNotes.map((n) => [n.id, n]));
      const open = scopedAllTasks.reduce((n, task) => {
        if (task.checked) return n;
        const parent = byId.get(task.noteId);
        return parent && !isNoteLocked(parent) ? n + 1 : n;
      }, 0);
      const lists = taskContainingNotes.length;
      return {
        count: lists,
        label: t('footerStats.lists', { count: lists }),
        second: { count: open, label: t('footerStats.tasks', { count: open }) },
      };
    }
    // Calendar counts what its rail number counts: the items of today.
    if (view === 'calendar') {
      return { count: todayCount, label: t('footerStats.today') };
    }
    // Home lists nothing; it counts the items its widgets read, as All would.
    const s = footerCounts(view === 'dashboard' ? listedNotes : displayNotes, isNoteLocked);
    const n = s.totalNotes;
    if (view === 'vault') return { count: n, label: t('footerStats.items', { count: n }) };
    if (view === 'bookmarks') return { count: n, label: t('footerStats.bookmarks', { count: n }) };
    if (view === 'contacts') return { count: n, label: t('footerStats.contacts', { count: n }) };
    if (view === 'drawings') return { count: n, label: t('footerStats.drawings', { count: n }) };
    const label =
      view === 'journal' ? t('footerStats.journals', { count: n })
      : view === 'trash' ? t('footerStats.trashed', { count: n })
      : view === 'all' ? t('footerStats.notes', { count: n })
      // All ('home'), Pinned and Archive hold every type.
      : t('footerStats.items', { count: n });
    return { count: n, label, words: s.totalWords };
    // t in the deps: its identity changes on language switch and on lazy
    // catalog load, or the label stays cached in the boot language forever.
    // gatedIdsKey: the lock predicate is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, displayNotes, listedNotes, markdownDir, markdownTags, scopedFileItems, listPrefs, taskContainingNotes,
      scopedAllTasks, todayCount, gatedIdsKey, t]);


  /**
   * Called from every code path that moves selection away from a note
   * that might be an empty draft. Trashes it (trashed=1 + dirty=1) so
   * the next sync push carries the flag to every device. Safe to call
   * with any id - non-empty notes are left alone.
   *
   * Why trash instead of hard-delete: this is a GUESS about intent,
   * and it is the only thing in the app that disposes of a note nobody
   * asked it to. It used to hard-delete, on the reasoning that trash
   * "would just move clutter from the main list to the trash list -
   * they'd still have to empty it later". That stopped being true when
   * autoDeleteTrashDays shipped: it defaults to 30 and the purge effect
   * above sweeps expired notes on mount, so trash is self-cleaning and
   * costs the user nothing. A wrong guess is now a row in Trash for 30
   * days instead of a tombstone synced to every device, which is the
   * only failure direction a zero-knowledge app can afford. (#122)
   */
  async function discardIfEmpty(id: string | null, evenWithTab = false): Promise<boolean> {
    if (!id) return false;
    // A draft with its own tab is kept on purpose: a person may open a new
    // note and a new journal entry side by side before typing in either. It
    // goes when its tab closes (closeTabs below). Spec: docs/internal/specs/note-tabs.md
    if (!evenWithTab && openTabs.tabIds.has(id)) return false;
    // The open editor may still hold the last typing in its save delay.
    // Writing it now queues that save ahead of the trash write below, which
    // judges the row inside its own transaction, so a draft is always judged
    // with its last typing in it.
    editorRef.current?.flushPendingSave();
    // Never auto-delete a note the user already filed away. The desktop
    // auto-select effect makes displayNotes[0] the selection without a
    // click, Trash included, so browsing the trash could turn a
    // recoverable note into a synced tombstone. The deleted check also
    // makes a second discard pass on the same id a no-op instead of
    // re-stamping updatedAt (contextMenus fires two in one tick). Both are
    // checked inside the trash write (trashIfEmpty). (#122)
    //
    // No blob GC here: the note still exists and can be restored, so its
    // images/attachments must stay. The trash purge above GCs them when
    // it permanently deletes the note 30 days from now.
    return trashIfEmpty(id, isNoteEmpty);
  }

  /**
   * Discard an untouched empty draft when leaving the editor for a list
   * (Back, Escape, Android Back, or switching view/tag/folder in the drawer).
   * On phones (< md) an unpinned draft's tab closes with it so empty
   * "Untitled" notes never pile up when "Show the open item in a tab" is on
   * (#182).
   */
  async function discardLeftDraft(previousId: string | null): Promise<boolean> {
    const discardPhoneDraft = !tabsShown && previousId !== null && !openTabs.pinnedIds.has(previousId);
    const discarded = await discardIfEmpty(previousId, discardPhoneDraft);
    if (discarded && discardPhoneDraft) {
      openTabs.closeTabs([previousId]);
      if (tabFollowRef.current === previousId) tabFollowRef.current = null;
    }
    return discarded;
  }

  /**
   * Close the editor and drop the draft if it was never touched.
   *
   * The six navigate-away paths (new note, select note/tag/view/folder)
   * each call discardIfEmpty, but closing the editor in place did not:
   * Escape, the mobile back arrow, the grid close X, and the Android
   * back button all cleared selection directly, so an untouched draft
   * survived and piled up in the list. Every close path routes through
   * here now. (#182)
   */
  async function handleCloseEditor() {
    const previousId = selectedId;
    clearLastOpen();
    setSelectedId(null);
    const discarded = await discardLeftDraft(previousId);
    if (discarded) {
      await refresh();
      void runSync();
    }
  }

  // ── Reveal a note from outside the list ───────────────────────────
  // Shared by the note-link jump and ID & Sync's "Open": both arrive from
  // outside the list, so both must clear whatever scope would bounce the
  // selection straight back.
  const revealNote = useCallback(
    (match: LocalNote, opts?: { openBookmark?: boolean }) => {
      // A bookmark is a URL, not an editor document: selecting it would
      // land on an empty Notes pane, which is what #238 reported. Open
      // the URL instead - the same rule a bookmark row click follows,
      // gate included: a bookmark behind a closed gate is selected, never
      // opened, so its address stays behind the PIN. A shortcut names the
      // item itself, so it passes `openBookmark: false` and lands on the
      // bookmark's own editor in its pillar.
      const bookmarkUrl =
        opensBookmarkOnClick(match, isNoteLocked(match)) ? parseLinkBody(match.body).url : '';
      if (opts?.openBookmark !== false) {
        if (bookmarkUrl) {
          openExternal(bookmarkUrl, { browser: true });
          setDrawerOpen(false);
          return;
        }
      }
      // Switch pillar so the auto-select effect doesn't snap back. A
      // trashed note lives in the Trash view; the link jump never sends
      // one here (it searches live notes), ID & Sync can.
      const targetView: View =
        match.trashed === 1 ? 'trash' :
        match.archived === 1 ? 'archive' :
        match.type === 'journal' ? 'journal' :
        match.type === 'task' ? 'tasks' :
        match.type === 'file' ? 'files' :
        match.type === 'login' || match.type === 'card' || match.type === 'ssh-key' ? 'vault' :
        match.type === 'contact' ? 'contacts' :
        match.type === 'event' ? 'calendar' :
        match.type === 'drawing' ? 'drawings' :
        // A bookmark reaches here from a shortcut, or with a URL that is
        // missing or unparseable: show it in its own pillar.
        match.type === 'link' ? 'bookmarks' :
        'all';
      setView(targetView);
      // The pillar alone is not enough. A tag, a folder, a search and the
      // Vault type filter each scope the LIST, and the auto-select effect
      // above replaces any selection the list does not hold - so a link
      // into a note the active filter hides opened it and was bounced
      // straight back, either to the first note the filter did leave or to
      // nothing at all. The link looked dead. Clear whatever hides the
      // target; a filter the target passes is the user's context and stays.
      if (!inScope(match)) {
        setSelectedTag(null);
        setSelectedFolder(null);
      }
      // A note in the other space opens that space, for the same reason, and
      // says so: a switch nobody asked for otherwise reads as lost items.
      if (otherSpace && match.trashed !== 1 && inSpace(match, otherSpace, spaceOfFolder)) {
        setActiveSpace(otherSpace);
        flashToast(t(otherSpace === 'work' ? 'shell:spaces.switchedToWork' : 'shell:spaces.switchedToPersonal'));
      }
      // Search is left behind either way: the results list is the thing the
      // reader just navigated out of, and testing membership costs a second
      // index query to keep a box that is now stale.
      if (search) setSearch('');
      // A filter the target passes stays: a login with a passkey keeps Passkeys.
      // Spec: docs/contrib/passkeys.md (section 5.1, Kinds)
      if (vaultFilter !== 'all' && !matchesVaultFilter(vaultFilter, match, isNoteLocked(match))) setVaultFilter('all');
      linkTargetRef.current = match.id;
      setSelectedId(match.id);
      setDrawerOpen(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [inScope, search, vaultFilter, isNoteLocked, otherSpace, spaceOfFolder]
  );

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

  // ── Wiki-link navigation ──────────────────────────────────────────
  // Find a note by title and select it. If no match exists, prompt
  // before creating - a stale link whose target was renamed should not
  // silently spawn a phantom note. Called from the WikiLink TipTap
  // extension when the user clicks a [[link]].
  const navigateToNoteByTitle = useCallback(
    async (target: string, sourceNoteId?: string) => {
      // `[[Note#Heading]]` opens the note at that heading; `[[#Heading]]`
      // names the heading in the note that holds the link.
      const keys = new Set(liveNotes.map((n) => noteLinkKey(noteLinkName(n, isNoteLocked(n)))));
      const { note, heading } = parseNoteLinkTarget(target, (name) => keys.has(noteLinkKey(name)));
      const here = note === '' ? liveNotes.find((n) => n.id === (sourceNoteId ?? selectedId)) : undefined;
      const matches = here ? [here] : resolveNoteLinkMatches(liveNotes, note, noteLinkName);
      if (matches.length === 1) {
        const match = matches[0]!;
        if (match.id !== selectedId) revealNote(match);
        if (heading !== null) setPendingHeading({ noteId: match.id, heading });
        return;
      }
      // The prompts name the NOTE, so a link to a missing note offers to
      // create "Recipes" and never "Recipes#Bread".
      if (note === '') return;
      // A link into a shut section opens its gate; offering to create the
      // note would make a second item of that title (spec section 5).
      const behind = matches.length === 0 && shutViews.size
        ? shutSectionOfLink(resolveNoteLinkMatches(allLiveNotes, note, noteLinkName), shutViews)
        : undefined;
      if (behind) {
        void handleSelectView(behind);
        return;
      }
      const named = note;
      if (matches.length > 1) {
        // Two live items carry this title, so the link names both and the
        // reader picks which one to open rather than being sent to whichever
        // the list happened to put first (an import arrives with whatever
        // timestamp its file declares).
        setWikiLinkAmbiguous({ title: named, heading });
        return;
      }
      // No match - ask before creating so a dangling link doesn't make junk.
      setWikiLinkCreatePending(named);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [liveNotes, allLiveNotes, shutViews, revealNote, selectedId]
  );

  /** ID & Sync's "Open" and Storage > Usage's "Largest items": leave
   *  settings and reveal the note past any filter, Space, Archive or Trash. */
  const openNoteById = useCallback(
    (id: string) => {
      const match = allNotes.find((n) => n.id === id);
      if (!match) return;
      setShowSettings(false);
      if (shutViews.size && inSection(match, shutViews)) {
        const own = sectionOf(match);
        void handleSelectView(own && shutViews.has(own) ? own : 'trash');
        return;
      }
      revealNote(match);
    },
    [allNotes, shutViews, handleSelectView, revealNote]
  );

  /** Opens Settings > Storage straight on the Usage breakdown tab (door from
   *  the Files and Trash storage bars). */
  const openStorageUsage = useCallback(() => {
    setSettingsCategory('storage');
    setSettingsRow({ id: 'storage.usage', tab: 'usage', flash: false });
    setSettingsLanding((n) => n + 1);
    setShowSettings(true);
  }, []);

  /**
   * Opens Statistics in Settings, on the Trackers tab, and on one tracker's
   * page when given: the doors from Journals and the Calendar.
   * Spec: docs/internal/specs/tracker-focus-771.md (section 5)
   */
  function openStatistics(trackerId?: string) {
    setStatsTracker(trackerId ?? null);
    setSettingsCategory('stats');
    setSettingsRow({ id: 'stats.wellness', tab: 'wellness', flash: false });
    setSettingsSolo(false);
    setShowSettings(true);
  }

  /** From a tracker page in Statistics: its days in Journals, or on the Calendar. */
  function showTrackerEntries(id: string) {
    setShowSettings(false);
    setShowStats(false);
    setTrackerFocus({ id });
    if (view !== 'journal') void handleSelectView('journal');
  }
  function showTrackerInCalendar(id: string) {
    setShowSettings(false);
    setShowStats(false);
    if (!calendarTrackers.includes(id)) setCalendarTrackers([...calendarTrackers, id]);
    void handleSelectView('calendar');
  }

  /** "Show every day with this" in an open tracker panel: the tracker comes
   *  into focus in Journals, and an entry open there stays open. */
  async function focusFromPanel(id: string) {
    const open = selectedId;
    setTrackerFocus({ id });
    if (view === 'journal') return;
    await handleSelectView('journal');
    if (open) setSelectedId(open);
  }

  // ── Shortcuts ─────────────────────────────────────────────────────
  /** Copy the note-link to an item, the `[[Title]]` a note links it by. */
  function copyNoteLink(n: LocalNote) {
    const link = `[[${noteLinkTarget(noteLinkName(n, isNoteLocked(n)))}]]`;
    void navigator.clipboard.writeText(link).then(() => flashToast(t('shell:shortcut.copiedNoteLink')))
      .catch(() => { /* denied write: no toast is the honest signal */ });
  }

  /** Copy the shortcut to an item and say so. */
  function copyShortcut(n: LocalNote) {
    const toast = shortcutNoun(n.type) === 'item' ? 'shell:shortcut.copiedItem' : 'shell:shortcut.copiedNote';
    void navigator.clipboard.writeText(shortcutUrl(n.id)).then(() => flashToast(t(toast)))
      .catch(() => { /* denied write: no toast is the honest signal */ });
  }

  // A shortcut (`/note#<id>`) only selects an item of this vault and
  // scrolls to a heading. It waits for the first read of the vault, and
  // for the first sync before it calls the item missing, so an item made
  // on another device a moment ago still opens. `fromBoot` marks the one
  // the page loaded with, the only one that offers the desktop app.
  // Spec: docs/internal/specs/note-shortcuts.md (5)
  const [pendingShortcut, setPendingShortcut] = useState<{ target: ShortcutTarget; fromBoot: boolean } | null>(() => {
    const target = peekPendingShortcut();
    return target ? { target, fromBoot: true } : null;
  });
  const [desktopOffer, setDesktopOffer] = useState<ShortcutTarget | null>(null);
  useEffect(() => {
    setShortcutOpener((target) => setPendingShortcut({ target, fromBoot: false }));
    return () => setShortcutOpener(null);
  }, []);
  useShortcutDeepLinks((target) => setPendingShortcut({ target, fromBoot: false }));
  useEffect(() => {
    if (!pendingShortcut || !localReadDone) return;
    const { target, fromBoot } = pendingShortcut;
    // The stored copy goes at the first read, so a reload while the first
    // sync is still out cannot bring the target back; the wait for that
    // sync is held in memory only.
    if (fromBoot) takePendingShortcut();
    const match = notes.find((n) => n.id === target.id && n.trashed !== 1);
    if (!match && !firstSyncDone) return;
    setPendingShortcut(null);
    if (!match) {
      flashToast(t('shell:shortcut.notFound'));
      return;
    }
    setShowSettings(false);
    revealNote(match, { openBookmark: false });
    if (target.heading) setPendingHeading({ noteId: match.id, code: target.heading });
    if (fromBoot && offersDesktopApp()) setDesktopOffer(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingShortcut, localReadDone, firstSyncDone, notes]);

  // Confirmed via the modal: create the note for a dangling wiki-link
  // and navigate to it.
  const createNoteFromWikiLink = useCallback(
    async (target: string) => {
      const note = await createNote(target, '', undefined, false, 'note', spaceFolderForNew());
      await refresh();
      setView('all');
      // Same trap as the jump above, one click later: a note born from a link
      // carries no tag and no folder, so an active filter hides it and the
      // auto-select effect bounced the editor back to whatever the filter did
      // leave. The note was created and then went missing. It does NOT
      // inherit the filter the way "+ New Note" does - the link named a
      // target, not a place to file it - so the filter is what gives way.
      if (!inScope(note)) {
        setSelectedTag(null);
        setSelectedFolder(null);
      }
      if (search) setSearch('');
      linkTargetRef.current = note.id;
      setSelectedId(note.id);
      setDrawerOpen(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [refresh, inScope, search, activeSpace, spaceOfFolder, userSettings.folders]
  );

  // Wire the navigator + autocomplete titles into the editor whenever
  // it mounts (the editor is keyed by note id, so it remounts on switch).
  const noteTitles = useMemo(
    // `noteLinkName`, not `n.title`: an unnamed bookmark stores an empty title
    // and shows its domain, so reading the raw title left it out of the menu
    // while the app called it "github.com" everywhere else.
    // A note behind a closed gate is offered by its stored title alone.
    // Every space: a link resolves into the other space and switches to it,
    // so the picker offers what a click can open.
    () => liveNotes
      .map((n) => ({ id: n.id, title: noteLinkName(n, isNoteLocked(n)), type: n.type, archived: n.archived === 1 }))
      .filter((e) => e.title),
    // gatedIdsKey: the lock predicate is a fresh function each render, and
    // this is the value that changes when its answer does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [liveNotes, gatedIdsKey]
  );

  // When a section is shut, a link into it still opens the section gate rather
  // than offering "Create note?", so keep it looking active without revealing
  // whether the hidden target is archived.
  const wikiLinkStatusResolver = useMemo<WikiLinkStatusResolver | undefined>(() => {
    if (shutViews.size === 0) return undefined;
    const keys = new Set(noteTitles.map((e) => noteLinkKey(e.title)));
    const hasNote = (name: string) => !!name && keys.has(noteLinkKey(name));
    return (target: string) => {
      const status = resolveWikiLinkStatus(noteTitles, target, hasNote);
      if (status !== 'missing') return status;
      const { note } = parseNoteLinkTarget(target, hasNote);
      if (!note) return 'active';
      const behind = shutSectionOfLink(resolveNoteLinkMatches(allLiveNotes, note, noteLinkName), shutViews);
      return behind ? 'active' : 'missing';
    };
  }, [shutViews, noteTitles, allLiveNotes]);

  useEffect(() => {
    const headingsOf = (id: string) => {
      const n = liveNotes.find((x) => x.id === id);
      return n ? noteHeadingsFor(n, isNoteLocked(n)) : [];
    };
    const wire = (tiptap: ReturnType<EditorHandle['getEditor']> | undefined, note: LocalNote | null | undefined) => {
      if (!tiptap) return;
      setWikiLinkNavigator(tiptap, navigateToNoteByTitle);
      setWikiLinkNoteTitles(tiptap, noteTitles);
      setWikiLinkStatusResolver(tiptap, wikiLinkStatusResolver);
      // The open note, as a link names it, and the headings a link into any
      // other note can point at. A note behind a closed lock answers
      // 'locked': its headings are its content.
      const open = note ? noteTitles.find((e) => e.id === note.id) ?? null : null;
      setWikiLinkNoteContext(tiptap, open, headingsOf);
    };
    wire(editorRef.current?.getEditor?.(), selected);
    wire(sideEditorRef.current?.getEditor?.(), sideNote);
  });

  /** The folder a new item files into: the one the user is looking at. The
   *  Unfiled sentinel is a filter, not a folder, so an item created under it
   *  stays unfiled, which is also what keeps it visible there. */
  function inheritedFolderId(): string | null {
    if (selectedFolder) return selectedFolder === UNFILED_ID ? null : selectedFolder;
    return spaceFolderForNew();
  }

  /** The folder an item made outside any folder lands in. Unfiled is
   *  Personal, so in Work it files into the space's first folder, made on
   *  the spot when Work has none. */
  function spaceFolderForNew(): string | null {
    if (activeSpace !== 'work') return null;
    return firstRootIn(userSettings.folders, spaceOfFolder, 'work') ?? handleCreateFolder(t('shell:spaces.work'), null);
  }

  /** The tags a new item carries: the tag the list is filtered by, so the item
   *  appears in the list it was created from. The untagged sentinel is a
   *  filter too, and carries nothing. */
  function inheritedTags(): string[] {
    return selectedTag && selectedTag !== '__untagged__' ? [selectedTag] : [];
  }

  async function handleNew(vaultType?: 'login' | 'card' | 'ssh-key', overrideView?: View, overrideFolderId?: string | null, overrideStarred?: boolean, template?: 'kanban', titleOverride?: string, loginUrl?: string, skipEmptyReuse = false) {
    // overrideView: when the context menu "New X" fires from a different
    // pillar, the React closure's `view` is stale (re-render hasn't
    // happened yet). The caller passes the intended target so we create
    // the right type regardless. Fix: docs/internal/backlog.md #94.
    const effectiveView = overrideView ?? view;
    // A new item in a shut section would vanish the moment it is made: the
    // section's gate opens instead, and nothing is made (beta #139).
    const newSection = sectionOf({ type: newItemType(effectiveView, vaultType) });
    if (newSection && shutViews.has(newSection)) {
      void handleSelectView(newSection);
      return;
    }
    // Folders method A - create in context: a new note files into the
    // selected folder. The folder menu's "New note here" passes an
    // explicit override for the same stale-closure reason as overrideView.
    const inheritFolderId = overrideFolderId ?? inheritedFolderId();

    // ── Bug fix #46a: reuse current empty note instead of creating duplicates ──
    // If the user is already looking at an empty untouched note (type='note'),
    // just keep them there. Prevents Alt+Shift+N spam from creating duplicates.
    // Only reuse when the new item would ALSO be a plain note. When the caller
    // asked for a different type (task, journal, or a vault item - e.g. from
    // the All-view "New" type picker or the global menu), fall through and
    // create that type instead; the empty draft is discarded below (#190).
    const reuseEmptyDraft =
      !skipEmptyReuse &&
      effectiveView !== 'trash' &&
      effectiveView !== 'vault' && effectiveView !== 'tasks' && effectiveView !== 'journal' && effectiveView !== 'calendar' && effectiveView !== 'drawings';
    if (selectedId && reuseEmptyDraft) {
      const current = await getNote(selectedId);
      if (current && current.trashed === 0 && isNoteEmpty(current) && current.type === 'note') {
        // File the reused draft where the user is now looking, so "New
        // note here" on a folder never leaves the draft unfiled.
        if ((current.folderId ?? null) !== inheritFolderId) {
          await updateNote(selectedId, { folderId: inheritFolderId });
          await refresh();
        }
        // The draft is already on screen and selectedId does not change, so
        // the focus effect would not run: put the caret there directly.
        focusBody();
        return selectedId;
      }
    }

    // ── Bug fix #46b: navigate to 'all' from non-note views ──
    // Files and Markdown both render something other than the notes list, so
    // the shortcut creates the note silently in the background and the user
    // sees nothing happen. Switch to 'all' so it is actually visible. Which
    // pillars need the bounce - and why journal, tasks, starred and vault do
    // not - is answered by NEW_NOTE_IS_VISIBLE at the top of this file.
    if (!NEW_NOTE_IS_VISIBLE[effectiveView]) {
      setView('all');
      setSelectedTag(null);
    }
    // Empty title on purpose - the placeholder below reads
    // "Untitled (click to edit or let it autogenerate)" and the list view
    // derives a title from the first body line if nothing is set.
    //
    // Discard any empty draft the user had open before creating a new
    // one, so rapidly clicking "+ New Note" multiple times doesn't
    // leave a trail of empties. No runSync() here: the new note
    // starts dirty but we don't push until there's content, so users
    // who bail never touch the network.
    //
    // Inherit the active filter so the new note actually shows up in
    // the list the user is currently looking at. Without this, hitting
    // "+ New Note" from the Starred view or a specific tag filter
    // creates a note that's invisible in the current view - it exists
    // in the DB, the editor opens, but the list looks unchanged and
    // the user thinks nothing happened. Rules:
    //   - Starred view   → starred=1
    //   - Tag filter X   → tags=[X] (X is the real tag name, not the
    //                       __untagged__ sentinel)
    //   - Untagged filter, All, everything else → plain empty note
    // Trash view has its "+ New Note" button hidden elsewhere, so we
    // don't need to special-case it.
    // overrideStarred lets a caller force the starred flag regardless of the
    // pillar being created into - the Pinned view's "New" picker sets it so a
    // new task/journal/login stays visible in that (starred-only) list (#190).
    const inheritStarred = overrideStarred ?? (effectiveView === 'starred');
    // Journal view: auto-title with today's date, auto-tag 'journal'.
    const isJournal = effectiveView === 'journal';
    // Tasks view: pre-fill with today's date title + one empty checkbox
    // so the note is immediately recognized as a task and stays visible
    // in the Tasks view. The auto-select effect already guards against
    // clobbering (returns early for tasks view), so we don't need to
    // bounce to 'all'.
    const isTasks = effectiveView === 'tasks';
    // Vault view: create structured items (login, card, ssh-key).
    const isVault = effectiveView === 'vault';
    // Calendar: an event on the day the calendar shows, or today.
    const isCalendar = effectiveView === 'calendar';
    // Drawings: an empty Excalidraw scene. Spec: docs/internal/specs/drawing.md (section 2)
    const isDrawing = effectiveView === 'drawings';
    const inheritTags = inheritedTags();
    // Titles are written in the app's language, never a hardcoded en-US:
    // a German account creating today's entry gets a German date. The
    // journal shape is the user's setting (GitHub #200); tasks keep the
    // long date so the two pillars stay recognisably related.
    const today = new Date();
    const locale = activeLocale();
    // A Kanban task starts as a board, named after it.
    const kanban = isTasks && template === 'kanban';
    // A name typed in the quick add wins over every default title.
    const inheritTitle = titleOverride?.trim() ? titleOverride.trim()
      : kanban
      ? t('newMenu.kanban')
      : isTasks
      ? t('tasks.newTitle', {
          date: journalTitle(today, 'long', '', locale),
        })
      : isJournal
        ? journalTitle(
            today,
            userSettings.journalTitleFormat,
            userSettings.journalTitleSuffix,
            locale,
            userSettings.journalTitlePattern,
          )
        : '';
    const effectiveVaultType = isVault ? (vaultType ?? 'login') : null;
    // A task list opens with one empty checkbox, written now so the untouched
    // list still reads as a draft. Markdown source mode starts it blank.
    // A login made from a web address in the quick add keeps the address.
    const inheritBody = effectiveVaultType === 'login' && loginUrl
      ? JSON.stringify({ ...(JSON.parse(VAULT_EMPTY_BODIES.login!) as Record<string, string>), url: loginUrl })
      : effectiveVaultType
      ? (VAULT_EMPTY_BODIES[effectiveVaultType] ?? '')
      : kanban ? kanbanEmptyBody((key) => i18n.t(key))
      : isDrawing ? emptyDrawingBody()
      : isTasks && userSettings.editorMode === 'formatted' ? TASK_LIST_EMPTY_BODY : '';
    // Vault filter mismatch: if the active filter doesn't include the
    // new item type, switch to "all" so the new item is visible.
    // e.g. creating a Credit Card while the "Logins" filter is active.
    if (isVault && effectiveVaultType && vaultFilter !== 'all' && vaultFilter !== effectiveVaultType) {
      setVaultFilter('all');
    }
    // Trash view: bounce to All so the new note is visible. Tasks view
    // stays put (type='task' keeps it in the task list).
    if (effectiveView === 'trash') {
      setView('all');
      setSelectedTag(null);
    }
    const previousId = selectedId;
    // Reuse today's existing textless check-in / health-sync entry instead of
    // creating a second journal note for today (which would split health sync
    // updates onto the hidden shell while the user writes in the new note).
    if (isJournal && !skipEmptyReuse && !titleOverride?.trim() && !inheritStarred && inheritTags.length === 0) {
      const reusable = reusableCheckInForDay(checkInNotesRef.current, toLocalIso(today), isNoteLocked);
      if (reusable && (reusable.folderId ?? null) === (inheritFolderId ?? null)) {
        if (previousId && previousId !== reusable.id) {
          const discarded = await discardIfEmpty(previousId);
          if (discarded) await refresh();
        }
        pendingFocus.current = 'body';
        setSelectedId(reusable.id);
        setDrawerOpen(false);
        return reusable.id;
      }
    }
    const note = await createNote(
      inheritTitle, inheritBody, inheritTags, inheritStarred,
      newItemType(effectiveView, vaultType),
      inheritFolderId,
    );
    // Stamp the calendar date on journal entries. This, not the title,
    // is what the Week in Review card matches on - titles are the user's
    // to rename and their shape is a setting. See notesViewUtils.ts.
    // Pass the birth timestamp so the stamp doesn't read as a user edit
    // and defeat the untouched-draft check in isNoteEmpty (#122).
    if (isJournal) {
      await updateNote(note.id, { trackers: { journalDate: toLocalIso(today) } }, note.updatedAt);
    }
    if (isCalendar) {
      // An all-day event on the day the calendar shows, with the all-day
      // default alert of Settings › Date & Time › Calendar where alerts are open.
      const alerts = proUnlocked(auth.isPro) ? calendarDefaults.allDay : [];
      await updateNote(note.id, { trackers: { journalDate: calendar.newDay(), ...(alerts.length ? { alerts } : {}) } }, note.updatedAt);
      if (alerts.length) askForRemindersOnce();
    }
    // PIN-protect is always off on creation. Users toggle per-item
    // in the form if they want it.
    const discarded = await discardIfEmpty(previousId);
    if (discarded) await refresh();
    else await refresh();
    // A vault item opens in its title, the one field its form leaves empty;
    // everything else opens in the body.
    pendingFocus.current = effectiveVaultType ? 'title' : 'body';
    setSelectedId(note.id);
    setDrawerOpen(false);
    return note.id;
  }

  /** Create a fresh note in its own new tab (phone tab switcher's "New tab").
   *  Detaches `tabFollowRef` first so the new note opens alongside the active
   *  tab instead of replacing it, even when "Show the open item in a tab" is on.
   *  Restores `tabFollowRef` if creation bails out (e.g. a shut section). */
  async function handleNewTab() {
    const prevFollow = tabFollowRef.current;
    tabFollowRef.current = null;
    try {
      const id = await handleNew(undefined, undefined, undefined, undefined, undefined, undefined, undefined, true);
      if (id) {
        openTabs.addTabs([id]);
        tabFollowRef.current = id;
        return;
      }
      tabFollowRef.current = prevFollow;
    } catch (err) {
      tabFollowRef.current = prevFollow;
      throw err;
    }
  }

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
    setUploadEntries,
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
    // The Import window's default "Add to": with Work open, a folder named
    // after the source, so the notes stay in Work.
    importDestination: () =>
      importTarget?.openSpace === 'work'
        ? () => createImportFolder(t('importExport:sourceLabel.markdownFolder'), 'work')?.id ?? null
        : null,
    onBlobsRestored: handleBlobsRestored,
    inheritFilters: () => ({ tags: inheritedTags(), folderId: inheritedFolderId() }),
  });

  // Organizer options shared by the Android share modal and mirrored to the
  // iOS share extension while App Lock is off (non-PIN items only).
  const shareTaskListOptions = useMemo(() => {
    const tasksProtected = protectedViews.includes('tasks');
    const out: { id: string; title: string }[] = [];
    if (tasksProtected) return out;
    const candidates = allNotes
      .filter(
        (n) =>
          n.deleted === 0 &&
          n.trashed === 0 &&
          n.archived !== 1 &&
          n.type === 'task' &&
          n.locked !== 1 &&
          n.pinProtected !== 1,
      )
      .slice()
      .sort((a, b) => editedAtOf(b).localeCompare(editedAtOf(a)));
    for (const n of candidates) {
      out.push({ id: n.id, title: deriveDisplayTitle(n) });
      if (out.length >= 100) break;
    }
    return out;
  }, [allNotes, protectedViews]);

  const shareFolderOptions = useMemo(() => {
    if (!foldersUnlocked) return [];
    const labels = folderPathLabels(userSettings.folders);
    return [...labels.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 150);
  }, [foldersUnlocked, userSettings.folders]);

  const shareCatalogTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of allNotes) {
      if (n.deleted !== 0 || n.trashed !== 0 || n.archived === 1) continue;
      if (n.pinProtected === 1 || inSection(n, protectedViews)) continue;
      for (const raw of n.tags ?? []) {
        const tag = normalizeTag(raw);
        if (tag) counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || compareTagNames(a[0], b[0]))
      .slice(0, 100)
      .map(([tag]) => tag);
  }, [allNotes, protectedViews]);

  const [clipPicturesPref, setClipPicturesPref] = useState(readClipPictures);
  useEffect(() => {
    const sync = () => setClipPicturesPref(readClipPictures());
    window.addEventListener(CLIP_PICTURES_EVENT, sync);
    return () => window.removeEventListener(CLIP_PICTURES_EVENT, sync);
  }, []);

  // Mirror non-PIN organizer metadata to the iOS share extension while App Lock
  // is off. When App Lock is on, clear the catalog immediately so no vault
  // titles or tags sit readable in the app group container.
  useEffect(() => {
    if (!firstSyncDone) return;
    if (userSettings.appLockEnabled) {
      publishShareCatalog(null);
      return;
    }
    const notesProtected = protectedViews.includes('all');
    publishShareCatalog({
      foldersUnlocked: foldersUnlocked && !notesProtected,
      taskLists: shareTaskListOptions,
      folders: notesProtected ? [] : shareFolderOptions,
      tags: shareCatalogTags,
      clipPictures: clipPicturesPref,
    });
  }, [
    firstSyncDone,
    userSettings.appLockEnabled,
    protectedViews,
    foldersUnlocked,
    shareTaskListOptions,
    shareFolderOptions,
    shareCatalogTags,
    clipPicturesPref,
  ]);

  // Drain the local Phone autofill outbox (new logins/passkeys saved from OS
  // autofill) and keep the offline Phone autofill copy fresh after clean sync
  // (or immediately in local-only / sync-paused vaults), on foreground resume,
  // and whenever Vault logins or Pro status change.
  // Debounces rapid login changes (1.5 s) while running immediately on
  // unlock, foreground resume, Pro change, or firstSyncDone.
  // `phoneFillSessionGenRef` is session/mount-scoped so adopting an outbox row
  // (which updates `allNotes`) never cancels an in-progress multi-row drain.
  const phoneFillImmediateSigRef = useRef<string>('');
  const phoneFillSessionGenRef = useRef(0);
  const phoneFillLoginsSig = useMemo(() => {
    const platform = typeof __PN_BUILD_PLATFORM__ === 'string' ? __PN_BUILD_PLATFORM__ : '';
    if (platform !== 'ios' && platform !== 'android') return '';
    const parts: string[] = [];
    for (const n of allNotes) {
      if (n.type === 'login') {
        parts.push(`${n.id}:${n.updatedAt}:${n.trashed ? 1 : 0}:${n.deleted ? 1 : 0}:${n.archived ? 1 : 0}:${n.pinProtected ? 1 : 0}:${n.locked ? 1 : 0}:${n.starred ? 1 : 0}`);
      }
    }
    return parts.join('|');
  }, [allNotes]);
  useEffect(() => {
    phoneFillSessionGenRef.current += 1;
    return () => {
      phoneFillSessionGenRef.current += 1;
    };
  }, [auth.pubkey]);
  useEffect(() => {
    const platform = typeof __PN_BUILD_PLATFORM__ === 'string' ? __PN_BUILD_PLATFORM__ : '';
    if (platform !== 'ios' && platform !== 'android') return;
    let effectCancelled = false;
    const sessionGen = phoneFillSessionGenRef.current;
    const sessionActive = () => phoneFillSessionGenRef.current === sessionGen;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const runPass = () => {
      void Promise.all([
        import('./phoneFillCopy'),
        import('./useFillOutbox'),
        import('./localOnly'),
        import('./syncPause'),
        import('./pin'),
      ])
        .then(async ([fill, outbox, localOnlyMod, pauseMod, pinMod]) => {
          if (effectCancelled || !sessionActive()) return;
          const drain = async () =>
            outbox.drainPhoneFillOutbox({
              account: auth.pubkey,
              phrase: auth.phrase,
              isCurrent: sessionActive,
              onAdopted: async () => {
                await refresh();
                if (sessionActive()) void runSync();
              },
            });

          // Drain local outbox immediately on unlock (even before firstSyncDone) so
          // offline saves enter Dexie promptly and survive PIN recovery / sign-out.
          const drained = await drain().catch(() => ({ adopted: 0, removed: 0, kept: 1 }));
          if (!sessionActive()) return;

          // If PIN was cleared via LockScreen recovery (including local-only vaults),
          // drain-and-clear Phone autofill so stale copies never linger without a PIN.
          if (!pinMod.hasPin()) {
            const st = await fill.getPhoneFillStatus(auth.pubkey);
            // Another account's leftovers read as all-false flags (the native
            // status hides them), so an account mismatch clears too, without a
            // drain: this account cannot open that account's outbox.
            const otherAccount = Boolean(st?.account && st.account.toLowerCase() !== auth.pubkey.toLowerCase());
            if (sessionActive() && st && otherAccount) {
              await fill.clearPhoneAutofill({ mode: 'all' });
            } else if (sessionActive() && st && (st.enabled || st.hasSecretWrap || st.hasBiometricWrap || st.suspendedByPhraseChange || st.wipedByLockout)) {
              await fill.clearPhoneAutofill({ mode: 'all', drainFirst: drain });
            }
            return;
          }

          if (!firstSyncDone && !localOnlyMod.isLocalTruthOnly() && !pauseMod.isSyncPaused()) return;
          await fill.syncPhoneFillCopy({
            account: auth.pubkey,
            phrase: auth.phrase,
            isPro: auth.isPro,
            clearPending: drained.kept === 0,
            secretKind: pinMod.pinIsPasscode() ? 'passcode' : 'pin',
            onDrainOutbox: drain,
          });
        })
        .catch(() => {});
    };

    const immediateSig = `${firstSyncDone}|${auth.pubkey}|${auth.isPro}`;
    if (phoneFillImmediateSigRef.current !== immediateSig) {
      phoneFillImmediateSigRef.current = immediateSig;
      runPass();
    } else {
      timer = setTimeout(runPass, 1500);
    }

    const onVis = () => {
      if (document.visibilityState === 'visible') {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        runPass();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      effectCancelled = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [firstSyncDone, phoneFillLoginsSig, auth.pubkey, auth.phrase, auth.isPro]);

  const resolveShareFolder = (folderId?: string): string | null => {
    if (folderId && foldersUnlocked && userSettings.folders.some((f) => f.id === folderId)) {
      return folderId;
    }
    return spaceFolderForNew();
  };

  const resolveShareTags = (tags?: string[]): string[] => {
    if (!tags?.length) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of tags) {
      const cleaned = normalizeTag(raw);
      if (cleaned && !seen.has(cleaned)) {
        seen.add(cleaned);
        out.push(cleaned);
        if (out.length >= 20) break;
      }
    }
    return out;
  };

  const appendToTodayJournal = async (
    chunk: string,
    tags: string[],
    canWrite: () => boolean,
  ): Promise<string | null> => {
    const clean = chunk.trim();
    if (!clean || !canWrite()) return null;
    const today = toLocalIso(new Date());
    const fresh = await listNotes();
    if (!canWrite()) return null;
    const active = fresh.filter((n) => n.trashed === 0 && n.archived !== 1 && !isNoteLocked(n));
    const existing = checkInEntry(active, today);
    if (existing && existing.locked !== 1 && !isNoteLocked(existing)) {
      const written = await updateNoteFrom(existing.id, (current) => {
        if (current.trashed === 1 || current.archived === 1 || current.locked === 1 || isNoteLocked(current)) {
          return null;
        }
        const trimmedBody = current.body.trimEnd();
        const nextBody = trimmedBody ? `${trimmedBody}\n\n${clean}` : clean;
        const mergedTags = tags.length
          ? Array.from(new Set([...(current.tags ?? []), ...tags]))
          : current.tags;
        return { body: nextBody, ...(tags.length ? { tags: mergedTags } : {}) };
      });
      if (written) {
        if (!canWrite()) return existing.id;
        await refresh();
        if (canWrite()) void runSync();
        return existing.id;
      }
    }
    const date = new Date(`${today}T12:00:00`);
    const created = await createNote(
      journalTitle(date, userSettings.journalTitleFormat, userSettings.journalTitleSuffix, activeLocale(), userSettings.journalTitlePattern),
      clean,
      tags,
      false,
      'journal',
      spaceFolderForNew(),
      { counted: false },
    );
    await updateNote(created.id, { trackers: { journalDate: today } }, created.updatedAt);
    if (!canWrite()) return created.id;
    await refresh();
    if (canWrite()) void runSync();
    return created.id;
  };

  // What other apps shared into the phone app through the share sheet (#357, #870, #967).
  useShareInbox((stillLive) => {
    const canWrite = () => stillLive() && hasLiveSignIn() && isLivePhrase(auth.phrase);
    return {
      addBookmark: async (url, title, org) => {
        // Read fresh, not from the last render: one drain can carry the same link
        // twice, and the list on screen has not caught up with the first. A
        // bookmark behind its PIN gate is not matched: opening it would tell the
        // sender's link that a gated bookmark holds the address.
        if (!canWrite()) return null;
        const existing = duplicateBookmarkId(buildLinkKeyMap((await listNotes()).filter((n) => !isNoteLocked(n))), url);
        if (!canWrite()) return null;
        if (existing) return existing;
        const baseBody = buildLinkBody(url);
        const body = org?.text?.trim() ? updateLinkBody(baseBody, { notes: org.text.trim() }) : baseBody;
        const created = await createNote(
          title,
          body,
          resolveShareTags(org?.tags),
          false,
          'link',
          resolveShareFolder(org?.folderId),
          { counted: false },
        );
        if (!canWrite()) return created.id;
        await refresh();
        if (canWrite()) void runSync();
        return created.id;
      },
      addClip: async (url, title, org) => {
        if (!canWrite()) return null;
        try {
          const clip = await import('./clipPage');
          if (!canWrite()) return null;
          const source = await clip.downloadPage(url, clipper.token);
          if (!canWrite()) return null;
          const found = await clip.clipOf(source, 'main');
          if (!found || !(await clip.clipFitsNote(found))) throw new Error('clip_unavailable');
          const includePictures = org?.clipPictures ?? readClipPictures();
          const draft = await clip.downloadPictures(found, source, clipper.token, undefined, includePictures);
          if (!canWrite()) return null;
          const saved = await clip.finishClip(draft, clipLabels());
          if (!canWrite()) return null;
          const finalTitle = title.trim() || saved.title;
          const prefix = org?.text?.trim();
          const finalBody = prefix ? `${prefix}\n\n${saved.body}` : saved.body;
          const created = await createNote(
            finalTitle,
            finalBody,
            resolveShareTags(org?.tags),
            false,
            'note',
            resolveShareFolder(org?.folderId),
            { counted: false },
          );
          await updateNote(created.id, { trackers: clipTrackers(url) }, undefined, { edit: false });
          if (!canWrite()) return created.id;
          await refresh();
          if (canWrite()) {
            void runSync();
            flashToast(resultText(saved));
          }
          return created.id;
        } catch {
          if (!canWrite()) return null;
          // Page could not be clipped (offline, paywall, private address, or too large):
          // fall back to saving the bookmark so the shared link is never lost.
          const existing = duplicateBookmarkId(buildLinkKeyMap((await listNotes()).filter((n) => !isNoteLocked(n))), url);
          if (!canWrite()) return null;
          if (existing) return existing;
          const baseBody = buildLinkBody(url);
          const body = org?.text?.trim() ? updateLinkBody(baseBody, { notes: org.text.trim() }) : baseBody;
          const created = await createNote(
            title,
            body,
            resolveShareTags(org?.tags),
            false,
            'link',
            resolveShareFolder(org?.folderId),
            { counted: false },
          );
          if (!canWrite()) return created.id;
          await refresh();
          if (canWrite()) {
            void runSync();
            flashToast(t('shell:shareInbox.clipFallbackToast'));
          }
          return created.id;
        }
      },
      addNote: async (text, org) => {
        if (!canWrite()) return null;
        const trimmedTitle = org?.title?.trim() ?? '';
        const trimmedText = text.trim();
        const urlPart = org?.url ? (trimmedTitle ? `[${trimmedTitle.replace(/[\\[\]]/g, '\\$&')}](${org.url})` : org.url) : '';
        const body = urlPart && trimmedText ? `${urlPart}\n\n${trimmedText}` : (trimmedText || urlPart);
        const created = await createNote(
          trimmedTitle,
          body,
          resolveShareTags(org?.tags),
          false,
          'note',
          resolveShareFolder(org?.folderId),
          { counted: false },
        );
        if (!canWrite()) return created.id;
        await refresh();
        if (canWrite()) void runSync();
        return created.id;
      },
      addTask: async (input) => {
        if (!canWrite()) return null;
        const line = formatSharedTaskLine(input);
        if (!line) return null;
        const fresh = await listNotes();
        if (!canWrite()) return null;
        const active = fresh.filter((n) => n.trashed === 0 && n.archived !== 1);
        const id = await appendTaskToListOrQuickTasks(
          line,
          input.taskListId,
          active,
          isNoteLocked,
          spaceFolderForNew,
        );
        if (!id || !canWrite()) return id;
        await refresh();
        if (canWrite()) void runSync();
        return id;
      },
      addJournal: async (input) => {
        if (!canWrite()) return null;
        const parts: string[] = [];
        if (input.url) {
          const safeUrl = input.url.replace(/[()]/g, (ch) => (ch === '(' ? '%28' : '%29'));
          const label = input.title?.trim();
          parts.push(label ? `[${label.replace(/[\\[\]]/g, '\\$&')}](${safeUrl})` : safeUrl);
        }
        if (input.text?.trim()) parts.push(input.text.trim());
        const chunk = parts.join('\n\n');
        return appendToTodayJournal(chunk, resolveShareTags(input.tags), canWrite);
      },
      addPhotoNote: async (title, text, files, org) => {
        if (!canWrite()) return { noteId: null, handled: [] };
        if (!imageStoreRef.current) throw new Error('no image store');
        const handled: typeof files = [];
        const imageLines: string[] = [];
        let reserved = 0;
        const opts = currentImageOptions();
        for (const source of files) {
          if (!canWrite()) return { noteId: null, handled: [] };
          let file: File;
          try {
            file = await source.read();
          } catch {
            if (!canWrite()) return { noteId: null, handled: [] };
            continue;
          }
          if (!canWrite()) return { noteId: null, handled: [] };
          const out = await storePictureWithOutcome(file, opts, undefined, reserved);
          if (!canWrite()) return { noteId: null, handled: [] };
          if ('uuid' in out) {
            reserved += estimateBlobBytes(out.bytes);
            handled.push(source);
            const alt = out.name.replace(/[\[\]\r\n]/g, '');
            imageLines.push(`![${alt}](${IMAGE_REF_PREFIX}${out.uuid})`);
          } else if (out.refused) {
            handled.push(source);
          }
        }
        if (!canWrite()) return { noteId: null, handled: [] };
        const trimmedTitle = title.trim();
        const trimmedText = text.trim();
        // When every photo is permanently refused, the inbox removes the batch;
        // save any typed title or note text first so user-written copy is kept.
        if (imageLines.length === 0 && (handled.length < files.length || (!trimmedTitle && !trimmedText))) {
          return { noteId: null, handled };
        }
        const parts: string[] = [];
        if (trimmedText) parts.push(trimmedText);
        parts.push(...imageLines);
        const noteTags = org?.tags?.length ? resolveShareTags(org.tags) : [];
        const noteFolder = org?.folderId ? resolveShareFolder(org.folderId) : spaceFolderForNew();
        const created = await createNote(
          trimmedTitle,
          parts.join('\n\n'),
          noteTags,
          false,
          'note',
          noteFolder,
          { counted: false },
        );
        if (!canWrite()) return { noteId: created.id, handled };
        await refresh();
        if (canWrite()) {
          void runSync();
          if (imageLines.length > 0) refreshStorage();
        }
        return { noteId: created.id, handled };
      },
      addPhotoJournal: async (text, files, org) => {
        if (!canWrite()) return { noteId: null, handled: [] };
        if (!imageStoreRef.current) throw new Error('no image store');
        const handled: typeof files = [];
        const imageLines: string[] = [];
        let reserved = 0;
        const opts = currentImageOptions();
        for (const source of files) {
          if (!canWrite()) return { noteId: null, handled: [] };
          let file: File;
          try {
            file = await source.read();
          } catch {
            if (!canWrite()) return { noteId: null, handled: [] };
            continue;
          }
          if (!canWrite()) return { noteId: null, handled: [] };
          const out = await storePictureWithOutcome(file, opts, undefined, reserved);
          if (!canWrite()) return { noteId: null, handled: [] };
          if ('uuid' in out) {
            reserved += estimateBlobBytes(out.bytes);
            handled.push(source);
            const alt = out.name.replace(/[\[\]\r\n]/g, '');
            imageLines.push(`![${alt}](${IMAGE_REF_PREFIX}${out.uuid})`);
          } else if (out.refused) {
            handled.push(source);
          }
        }
        if (!canWrite()) return { noteId: null, handled: [] };
        const trimmedText = text.trim();
        if (imageLines.length === 0 && (handled.length < files.length || !trimmedText)) {
          return { noteId: null, handled };
        }
        const parts: string[] = [];
        if (trimmedText) parts.push(trimmedText);
        parts.push(...imageLines);
        const noteId = await appendToTodayJournal(parts.join('\n\n'), resolveShareTags(org?.tags), canWrite);
        if (noteId && imageLines.length > 0 && canWrite()) refreshStorage();
        return { noteId, handled };
      },
      addFileNote: async (title, text, files, org) => {
        if (!canWrite()) return { noteId: null, handled: [] };
        const store = attachmentStoreRef.current;
        if (!store) throw new Error('no attachment store');
        const handled: typeof files = [];
        const lines: string[] = [];
        const names: string[] = [];
        const hasStorageSub = (viewQuota?.maxTotalBytes ?? 0) > PRO_BASE_STORAGE_BYTES;
        const serverUploads: Promise<void>[] = [];
        for (const source of files) {
          if (!canWrite()) return { noteId: null, handled: [] };
          const v = validateAttachment(source, proUnlocked(auth.isPro), hasStorageSub);
          if (!v.ok) {
            if (viewQuota !== null) handled.push(source);
            continue;
          }
          let file: File;
          try {
            file = await source.read();
          } catch {
            if (!canWrite()) return { noteId: null, handled: [] };
            continue;
          }
          if (!canWrite()) return { noteId: null, handled: [] };
          try {
            const { uuid, meta, uploaded } = await store.uploadAttachment(file);
            handled.push(source);
            names.push(meta.name);
            lines.push(`[${meta.name}|${formatFileSize(meta.size)}|${meta.mime}](pn:file/${uuid})`);
            serverUploads.push(uploaded);
            await uploaded.catch(() => {});
          } catch {
            // Keep in inbox on transient failure.
          }
        }
        if (!canWrite()) return { noteId: null, handled: [] };
        const trimmedTitle = title.trim() || (names.length === 1 ? names[0]! : '');
        const trimmedText = text.trim();
        if (lines.length === 0 && (handled.length < files.length || (!trimmedTitle && !trimmedText))) {
          return { noteId: null, handled };
        }
        const parts: string[] = [];
        if (trimmedText) parts.push(trimmedText);
        parts.push(...lines);
        const created = await createNote(
          trimmedTitle,
          parts.join('\n\n'),
          resolveShareTags(org?.tags),
          false,
          'note',
          resolveShareFolder(org?.folderId),
          { counted: false },
        );
        if (!canWrite()) return { noteId: created.id, handled };
        await refresh();
        if (canWrite()) {
          void runSync();
          if (serverUploads.length > 0) void Promise.allSettled(serverUploads).then(() => { if (canWrite()) refreshStorage(); });
        }
        return { noteId: created.id, handled };
      },
      // The upload answers which files the inbox may let go; a store that is
      // gone (the shell is closing) keeps them all.
      addFiles: async (files, org?: ShareOrg) => {
        if (!canWrite()) return [];
        if (!attachmentStoreRef.current) throw new Error('no attachment store');
        const override = org
          ? {
              ...(org.folderId ? { folderId: resolveShareFolder(org.folderId) } : {}),
              ...(org.tags?.length ? { tags: resolveShareTags(org.tags) } : {}),
            }
          : undefined;
        return handleAttachFromFiles(files, canWrite, override);
      },
      ready: firstSyncDone,
      scopeKey: `${auth.pubkey}:${auth.phrase}`,
      // Android only: any installed app can send a share there with no step by
      // the person, so the drain waits for this question (ShareApprovalModal).
      approve: detectPlatform() === 'android'
        ? (items) => new Promise((resolve) => setShareAsk({ items, resolve }))
        : undefined,
      reveal: (id) => {
        if (!canWrite()) return;
        void (async () => {
          const note = await getNote(id);
          if (!note || !canWrite()) return;
          // revealNote opens a bookmark's address in the browser, which is the
          // page the user just shared from; show the saved bookmark instead.
          if (note.type !== 'link') return revealNote(note);
          setSelectedFolder(null);
          setSelectedTag(null);
          setView('bookmarks');
          await selectBookmarkForEdit(id);
        })();
      },
    };
  });

  /**
   * Create a new journal entry for a recent date. Always creates - no
   * dedup, because two entries for one day is a choice the user is
   * allowed to make (a morning page and an evening page).
   */
  /**
   * Persist the weekly reflection onto this week's Monday journal entry,
   * creating that entry when the user has not journalled on a Monday.
   *
   * Two bugs met here. The write went straight to Dexie with no React
   * state update, and the textarea is CONTROLLED by a value derived from
   * `notes` - so its value prop never moved and every keystroke was
   * discarded, making the field impossible to type in. And when no Monday
   * entry existed the write was skipped entirely by an `if (entry)` with
   * no else, so the text went nowhere and said nothing about it.
   */
  async function saveWeekReflection(text: string) {
    const existing = allNotes.find(
      (n) => n.deleted === 0 && n.trashed === 0 && n.type === 'journal' && isWeekJournal(n)
    );
    if (existing) {
      const trackers = {
        ...((existing.trackers as Record<string, unknown> | undefined) ?? {}),
        weekReflection: text,
      };
      // handleTrackersChange, not updateNote: it patches React state and
      // schedules the sync, which is what makes the field typeable.
      await handleTrackersChange(existing.id, trackers as JournalTrackerData);
      return;
    }
    const monday = getMondayIso();
    const note = await createNote(
      journalTitle(
        new Date(monday + 'T12:00:00'),
        userSettings.journalTitleFormat,
        userSettings.journalTitleSuffix,
        activeLocale(),
        userSettings.journalTitlePattern,
      ),
      '',
      undefined,
      undefined,
      'journal',
      spaceFolderForNew(),
    );
    await updateNote(note.id, { trackers: { journalDate: monday } }, note.updatedAt);
    await refresh();
    await handleTrackersChange(note.id, { journalDate: monday, weekReflection: text });
  }

  /**
   * The check-in card's write: merge `patch` into the day's entry, creating
   * the entry when the day has none, as the New button does. Writes run one
   * after another, so two quick taps never create two entries, and each
   * merges against the stored row (handleTrackersPatch).
   * Spec: docs/internal/issues/0439.md (Spec)
   */
  // A shut Journals section is out of `listedNotes`, but a check-in still
  // writes today's entry: find it in the whole store, or a second one is made.
  // The cards and the reminder ask it too (checkInCardNotes, beta #139).
  const checkInStore = useMemo(
    () => shutViews.size
      ? allNotes.filter((n) => n.trashed === 0 && n.archived !== 1 && (!spaceScope || spaceScope(n)))
      : listedNotes,
    [shutViews, allNotes, listedNotes, spaceScope],
  );
  const checkInNotesRef = useRef(checkInStore);
  checkInNotesRef.current = checkInStore;
  const checkInQueue = useRef<Promise<unknown>>(Promise.resolve());
  const checkInCreated = useRef(new Map<string, string>());
  function saveCheckIn(day: string, patch: JournalTrackerData): Promise<void> {
    const run = async () => {
      const existing = checkInEntry(checkInNotesRef.current, day);
      // A shut Journals section takes the write (spec section 8): only the
      // entry's own read-only flag or PIN-protect refuses it (beta #139).
      if (existing && (existing.locked === 1 || checkInOwnGate(isNoteLocked)(existing))) return;
      // An entry this session created and the list has not caught up with,
      // in the open space: the list holds that space only.
      const key = `${activeSpace}\u0000${day}`;
      const created = checkInCreated.current.get(key);
      let id = existing?.id ?? created;
      if (id) {
        // O(1) guard against a row tombstoned or trashed since the last render
        // (e.g. Health Sync rollover cleanup) so the tap never drops silently.
        const live = await db.notes.get(id);
        if (!live || live.deleted === 1 || live.trashed === 1) {
          if (created === id) checkInCreated.current.delete(key);
          id = undefined;
        } else if (live.locked === 1 || checkInOwnGate(isNoteLocked)(live)) {
          return;
        }
      }
      if (!id) {
        const date = new Date(day + 'T12:00:00');
        const note = await createNote(
          journalTitle(date, userSettings.journalTitleFormat, userSettings.journalTitleSuffix, activeLocale(), userSettings.journalTitlePattern),
          '', undefined, undefined, 'journal', spaceFolderForNew(),
        );
        const stamp = { journalDate: day, ...(day < toLocalIso(new Date()) ? { backfilled: true } : {}) };
        // Birth timestamp, as handleBackfillDate: the stamp is ours.
        await updateNote(note.id, { trackers: stamp }, note.updatedAt);
        checkInCreated.current.set(key, note.id);
        await refresh();
        id = note.id;
      }
      const ok = await handleTrackersPatch(id, patch);
      // The entry this session made is gone (trashed elsewhere): start over.
      if (!ok && !existing && created) {
        checkInCreated.current.delete(key);
      }
    };
    const next = checkInQueue.current.then(run, run);
    checkInQueue.current = next.catch(() => {});
    return next;
  }

  /** Open the day's entry in the editor, creating it when there is none. */
  function openCheckInDay(day: string) {
    const existing = checkInEntry(checkInNotesRef.current, day);
    if (existing) openJournalEntry(existing.id);
    else createJournalEntryFor(day);
  }

  /** The reminder's tap: Journals with the card in view, nothing narrowing
   *  the list, so the card is the first thing seen (including on a phone where
   *  an open note would otherwise cover the list, #949). */
  function openCheckInHome() {
    setSearch('');
    setSelectedTag(null);
    setSelectedFolder(null);
    clearSelection();
    setSelectedId(null);
    setDrawerOpen(false);
    setShowSettings(false);
    setShowStats(false);
    if (view !== 'journal') void handleSelectView('journal');
  }

  /** Every door to the tracker setup: Settings › Wellness, alone, on a tab
   *  or a part of one. There is no second setup dialog. */
  /** Settings › Trackers at a tab, in the full window with its sidebar, not
   *  the single pane: the check-in card's menu and a journal's tracker rows. */
  function openTrackerSettings(tab: TrackerSetupTab, metric?: HealthMetricId) {
    setPreselectHealthMetric(metric);
    setSettingsCategory('trackers');
    setSettingsRow({ id: TRACKER_SETUP_ROW[tab], tab, flash: false });
    setSettingsSolo(false);
    setSettingsLanding((n) => n + 1);
    setShowSettings(true);
  }

  /** The card's "Check-in settings": the Check-in tab of Settings › Wellness. */
  function openCheckInSettings() {
    openTrackerSettings('checkIn');
  }

  async function handleBackfillDate(isoDate: string) {
    const targetFolderId = spaceFolderForNew();
    const reusable = reusableCheckInForDay(checkInNotesRef.current, isoDate, isNoteLocked);
    if (reusable && (reusable.folderId ?? null) === (targetFolderId ?? null)) {
      pendingFocus.current = 'body';
      setSelectedId(reusable.id);
      setDrawerOpen(false);
      return;
    }
    // Noon avoids the DST edge where midnight local does not exist.
    const date = new Date(isoDate + 'T12:00:00');
    const title = journalTitle(
      date,
      userSettings.journalTitleFormat,
      userSettings.journalTitleSuffix,
      activeLocale(),
      userSettings.journalTitlePattern,
    );
    const note = await createNote(title, '', undefined, undefined, 'journal', targetFolderId);
    const todayLocal = toLocalIso(new Date());
    // Birth timestamp again, same reason as handleNew: the stamp is ours,
    // not the user's, so it must not read as an edit. Leaving it to bump
    // would make the discard check a race between two new Date() calls
    // that can land in the same millisecond. (#122)
    await updateNote(note.id, {
      trackers: {
        ...(note.trackers as Record<string, unknown> | undefined),
        journalDate: isoDate,
        ...(isoDate < todayLocal ? { backfilled: true } : {}),
      },
    }, note.updatedAt);
    await refresh();
    setSelectedId(note.id);
    setDrawerOpen(false);
  }

  /** Open a journal entry from the calendar, in the Journals pillar wherever
   *  the calendar was opened from. */
  function openJournalEntry(id: string) {
    // An entry the open space hides opens its own space, as a note-link does.
    const entry = otherSpace ? liveNotes.find((n) => n.id === id) : undefined;
    if (entry && otherSpace && inSpace(entry, otherSpace, spaceOfFolder)) {
      revealNote(entry);
      return;
    }
    // Home's check-in and calendar cards open the entry in place.
    if (view !== 'journal' && view !== 'dashboard') setView('journal');
    void handleSelectNote(id);
  }

  /** Create an entry for a day from the footer calendar. It lands in Journals,
   *  and it inherits no folder or tag, as a backfilled entry never does. */
  function createJournalEntryFor(day: string) {
    if (view !== 'journal' && view !== 'dashboard') setView('journal');
    void handleBackfillDate(day);
  }

  /** Move a journal entry to another day (journalDatePatch). The app's own
   *  bookkeeping, so the "last edited" date stays (`edit: false`). An entry
   *  behind its PIN gate keeps its title, judged on the row the write reads. */
  async function setJournalDate(id: string, day: string) {
    const titles = {
      format: userSettings.journalTitleFormat,
      suffix: userSettings.journalTitleSuffix,
      locale: activeLocale(),
      pattern: userSettings.journalTitlePattern,
    };
    // Built from the row inside the write: a pull between a separate read and
    // the write would otherwise lose what it brought.
    const written = await updateNoteFrom(id, (current) => journalDatePatch(current, day, titles, { keepTitle: isNoteLocked(current) }), { edit: false });
    if (!written) return;
    patchLocal(id, written, new Date().toISOString(), { edit: false });
    scheduleSync();
  }

  /** Attach a plain note to a day, or take the day away (schedulePatch).
   *  Bookkeeping like a journal entry's day: "last edited" stays. */
  async function setNoteDate(id: string, day: string | null) {
    const written = await updateNoteFrom(id, (current) => schedulePatch(current, day), { edit: false });
    if (!written) return;
    patchLocal(id, written, new Date().toISOString(), { edit: false });
    scheduleSync();
  }

  /** Set or clear whole-item priority (`trackers.priority`) without bumping "last edited". */
  async function setNotePriority(id: string, priority: TaskPriority | null) {
    const written = await updateNoteFrom(
      id,
      (current) => ({ trackers: withPriority(current.trackers as Record<string, unknown> | undefined, priority) }),
      { edit: false },
    );
    if (!written) return;
    patchLocal(id, written, new Date().toISOString(), { edit: false });
    scheduleSync();
  }

  /** Open an item from a calendar: a journal entry in Journals, anything
   *  else in its own pillar, as a note-link does. */
  function openCalendarItem(id: string, occurrence?: string) {
    if (isFeedItemId(id)) {
      setFeedEvent({ id, occurrence });
      return;
    }
    const item = liveNotes.find((n) => n.id === id);
    if (!item) return;
    // In the Calendar an item opens in place of the month, with a Back row.
    if (view === 'calendar') {
      calendar.openItem(id, occurrence);
      return;
    }
    // Home opens it beside its widgets, and closing it comes back to Home.
    // Spec: docs/internal/specs/dashboard.md (section 2)
    if (view === 'dashboard') {
      void handleSelectNote(id);
      return;
    }
    if (item.type === 'journal') openJournalEntry(id);
    else revealNote(item, { openBookmark: false });
  }

  /** A note or a task list for a day, from an empty calendar day. It takes
   *  the birth stamp, as a dated journal entry does, so the date is not an
   *  edit. Spec: docs/internal/specs/note-date.md (section 4) */
  async function createDatedItem(type: 'note' | 'task', day: string) {
    const body = type === 'task' && userSettings.editorMode === 'formatted' ? TASK_LIST_EMPTY_BODY : '';
    // The open folder and tag, as the New button gives them: a note born
    // outside the filtered list would leave it, and the list would select
    // another note in its place.
    const note = await createNote('', body, inheritedTags(), false, type, inheritedFolderId());
    await updateNote(note.id, { trackers: { ...(note.trackers as Record<string, unknown> | undefined), journalDate: day } }, note.updatedAt);
    await refresh();
    setSelectedId(note.id);
    setDrawerOpen(false);
  }

  /**
   * Create what the quick add read: an event by default, or a note, a task
   * list or a journal entry, with its schedule, tags, folder and space. It
   * takes the open folder and tag where the words name none, and a new event
   * takes the default alert of Settings › Date & Time › Calendar where alerts are open. It
   * opens in place of the calendar there, and in its own pillar elsewhere.
   * Spec: docs/internal/specs/calendar-pillar-spec.md (step 8, decision 7)
   */
  async function createFromQuickAdd(q: QuickAdd, type: QuickAddType) {
    // An event and a journal entry live on a day; a note or a task list gets
    // one only when the words gave it, so it is not on the calendar unasked.
    const dated = type === 'event' || type === 'journal' || !!q.day;
    const day = q.day ?? toLocalIso(new Date());
    // "@work" with no Work folder yet makes one, put in Work: a new top
    // folder lands in the space that is open, which may be Personal.
    const workFolder = () => {
      const id = handleCreateFolder(t('shell:spaces.work'), null);
      if (id && activeSpace !== 'work') handleMoveFolderToSpace(id, 'work');
      return id;
    };
    const folderId = q.folderId
      ?? (q.space === 'work' ? firstRootIn(userSettings.folders, spaceOfFolder, 'work') ?? workFolder()
        : q.space === 'personal' ? null : inheritedFolderId());
    const tags = [...new Set([...inheritedTags(), ...q.tags])];
    const alerts = q.alerts.length
      ? q.alerts
      : type === 'event' && proUnlocked(auth.isPro) ? (q.time ? calendarDefaults.timed : calendarDefaults.allDay) : [];
    const body = type === 'task' && userSettings.editorMode === 'formatted' ? TASK_LIST_EMPTY_BODY : '';
    const title = type === 'journal' && !q.title
      ? journalTitle(dayAtNoon(day), userSettings.journalTitleFormat, userSettings.journalTitleSuffix, activeLocale(), userSettings.journalTitlePattern)
      : q.title;
    const note = await createNote(title, body, tags, false, type, folderId);
    const scheduledTrackers = !dated ? undefined : withSchedule({ journalDate: day }, type, {
      ...(q.end ? { end: q.end } : {}),
      ...(q.time ? { time: q.time } : {}),
      ...(q.timeEnd ? { timeEnd: q.timeEnd } : {}),
      ...(q.repeat ? { repeat: q.repeat } : {}),
      ...(alerts.length ? { alerts } : {}),
    });
    const trackers = q.priority ? withPriority(scheduledTrackers, q.priority) : scheduledTrackers;
    // Written as an edit, not at the birth stamp: the item was asked for by
    // name, so leaving it is never the untouched draft isNoteEmpty discards
    // (a task list or a journal entry has a title the stamp would ignore).
    // An undated note is marked the same way, with no schedule.
    await updateNote(note.id, trackers ? { trackers } : { title });
    if (alerts.length) askForRemindersOnce();
    const fresh = (await refresh()).find((n) => n.id === note.id);
    pendingFocus.current = title ? 'body' : 'title';
    if (view === 'calendar') calendar.openItem(note.id);
    else if (fresh) revealNote(fresh, { openBookmark: false });
    setDrawerOpen(false);
  }

  /** The quick add: the switcher with "+" typed, and a cell's day and time
   *  for as long as the "+" stays. Spec: docs/internal/specs/quick-add-prefix.md */
  function openQuickAdd(at: { defaultDay?: string; time?: string; timeEnd?: string } = {}) {
    setQuickAddAt(at);
    setQuickSwitcherQuery(CREATE_PREFIX);
    // An open switcher starts over with "+": the query it holds is not the
    // quick add the door asked for.
    setQuickSwitcherMount((n) => n + 1);
  }

  /** Parse priority & reminder syntax on a single quick-task line (lazy-loads `quickAdd.ts`). */
  async function formatQuickTask(line: string): Promise<string> {
    const { formatQuickTaskInput } = await import('./quickTaskLine');
    return formatQuickTaskInput(line, proUnlocked(auth.isPro));
  }

  /**
   * The quick add's "text >> name": add the text to an item that exists, as
   * tasks to a task list and as a paragraph to anything else, and stay where
   * the user is. Written through the same path as the "..." menu's task
   * rewrites, so the open note takes it as one Undo step.
   */
  async function handleAppendFromQuickAdd(n: LocalNote, lines: string[], asTasks: boolean) {
    editorRef.current?.flushPendingSave();
    const title = deriveDisplayTitle(n, isNoteLocked(n));
    const formatted = asTasks ? await Promise.all(lines.map((l) => formatQuickTask(l))) : lines;
    let written = false;
    await applyTaskRewrite(n, async (id, body, isGated) => {
      const next = await appendToNote(id, body, formatted, asTasks, isGated, asTasks ? { rawMarkdown: true } : undefined);
      written = next != null;
      return next;
    });
    flashToast(t(written ? 'shell:quickAdd.added' : 'shell:quickAdd.notAdded', { title }));
  }

  /** "milk, eggs >> groceries" with no item of that name: a task list of
   *  that name with the lines as its tasks, filed where a quick add files,
   *  and the user stays where they are. */
  async function handleNewListFromQuickAdd(title: string, lines: string[]) {
    const empty = userSettings.editorMode === 'formatted' ? TASK_LIST_EMPTY_BODY : '';
    const formatted = await Promise.all(lines.map((l) => formatQuickTask(l)));
    await createNote(title, appendLinesToBody(empty, formatted, true, { rawMarkdown: true }), inheritedTags(), false, 'task', inheritedFolderId());
    await refresh();
    scheduleSync();
    flashToast(t('shell:quickAdd.added', { title }));
  }

  async function handleSelectNote(id: string) {
    // Search-to-file jump: when the active search matches an attachment
    // filename in the clicked note, scroll to that chip on open (GitHub
    // #167). Mirrors the Files-pillar jump for All Items / Notes results.
    // Runs before the same-note early return so re-clicking a result
    // re-jumps.
    const q = search.trim();
    if (q) {
      const note = notes.find((n) => n.id === id);
      const match = textTermsMatcher(q);
      const hit = note
        ? extractFileItems([note]).find((f) => f.kind === 'attachment' && match(f.name))
        : undefined;
      if (hit) setPendingFileScroll({ noteId: id, uuid: hit.uuid });
    }
    // A click on a result re-runs the search-follow effect below, so the
    // open result comes back highlighted after its bar was closed. For a
    // different note the selection changes in the same render, so one click
    // is still one run.
    if (search.trim() || (selectedTag && selectedTag !== '__untagged__')) setSearchJumpNudge((n) => n + 1);
    if (id === selectedId) {
      setDrawerOpen(false);
      return;
    }
    const previousId = selectedId;
    setSelectedId(id);
    setDrawerOpen(false);
    const discarded = await discardIfEmpty(previousId);
    if (discarded) {
      await refresh();
      void runSync();
    }
  }

  async function handleSelectTag(tag: string | null) {
    if (tag && tag !== '__untagged__') {
      // Flush any unsaved inline `#tag` edit so railTagCounts and the filtered
      // list already see it (otherwise a brand-new tag Cmd-clicked before the
      // 300ms save debounce bounces selectedTag back to null).
      editorRef.current?.flushPendingSave();
      flushEditingBodyRef.current();
    }
    const previousId = selectedId;
    setSelectedTag(tag);
    if (tag && tag !== '__untagged__') setSearchJumpNudge((n) => n + 1);
    // The current view and any active folder are kept: a tag, a folder and a
    // pillar compose into one combined filter ("tasks tagged #work inside
    // Stories"), and the list pane names every active one as a chip so none
    // of them can be forgotten. Views that cannot take a vault tag filter
    // (Trash, Home, Calendar and disk-backed Markdown) drop back to All items,
    // the same landing handleSelectFolder uses.
    const nextView: View = viewForFilterPick(view, tag !== null);
    if (nextView !== view) setView(nextView);
    setDrawerOpen(false);
    // The open item stays open on a wide screen (#823).
    if (keepsOpenItem(nextView)) return;
    setSelectedId(null);
    const discarded = await discardLeftDraft(previousId);
    if (discarded) {
      await refresh();
      void runSync();
    }
  }

  async function handleSelectView(next: View) {
    const previousId = selectedId;
    setView(next);
    // Both filters intentionally survive view switches: a tag, a folder and
    // a view compose ("Tasks inside Stories tagged #work"). The sidebar
    // shows all of them as active and the list pane draws a chip per filter.
    // Trash, Home and Calendar are exclusive: Trash lists deleted notes while
    // counts speak for active ones, and Home and Calendar ignore folder and
    // tag filters, so a kept filter would sit visible while filtering nothing.
    if (isFilterExclusiveView(next)) {
      setSelectedFolder(null);
      setSelectedTag(null);
    }
    // A query left in the search field would send Home straight back to
    // All (a search on Home is a search of All).
    if (next === 'dashboard') setSearch('');
    // The Markdown pane has no Exit Zen button and Zen hides the sidebar rail.
    if (next === 'markdown') setZenMode(false);
    setDrawerOpen(false);
    // The open item stays open on a wide screen (#823).
    if (keepsOpenItem(next)) return;
    setSelectedId(null);
    const discarded = await discardLeftDraft(previousId);
    if (discarded) {
      await refresh();
      void runSync();
    }
  }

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
   * Spec: docs/internal/specs/sidebar-views.md (hiding the open view bounces to home, an app-opened view stays put)
   */
  function handleToggleHiddenView(field: 'hiddenViews' | 'hiddenInAll', key: View) {
    const hiding = field === 'hiddenViews' && !userSettings.hiddenViews.includes(key);
    mutateSettings((prev) => toggleHiddenView(prev, field, key));
    if (hiding && key === view) void handleSelectView('home');
  }

  // ── PIN gate for actions on protected notes ─────────────────────
  const [pendingProtectedAction, setPendingProtectedAction] = useState<
    { run: () => Promise<void>; purpose: PinGatePurpose } | null
  >(null);
  /** Ask for the PIN, worded for `purpose`, then run `action`. Export
   *  confirmation is one-shot so locked items stay locked behind Settings
   *  (#978); other gates refresh the shared unlock window. */
  const requestPinGate = (action: () => Promise<void>, purpose: PinGatePurpose) =>
    setPendingProtectedAction({
      purpose,
      run: async () => {
        if (purpose !== 'export') markUnlocked();
        await action();
      },
    });

  /** Move to trash (from the 'all' or 'starred' view). */
  async function handleTrash(id: string) {
    // An id the list does not hold is an item of a shut section (the command
    // list and Ctrl+Backspace pass the selected id): it is not trashed (beta #137).
    // Read-only guards deletion as well as editing. The paths that land
    // here trash without asking first, so a read-only item is routed into
    // the trash modal, which then explains instead of asking.
    const route = trashRoute(notes.find((n) => n.id === id), isNoteLocked);
    if (route === 'none') return;
    if (route === 'explain') {
      requestTrash([id]);
      return;
    }
    if (route === 'pin') {
      requestPinGate(async () => {
        await trashNote(id);
        await refresh();
        void runSync();
      }, 'delete');
      return;
    }
    // The open note leaves with it and the pane stays empty: the
    // auto-select effect sees it trashed (#823).
    await trashNote(id);
    await refresh();
    void runSync();
  }

  /** Restore a note from trash. */
  async function handleRestore(id: string) {
    await restoreNote(id);
    await refresh();
    void runSync();
  }

  /** Permanently delete a single note from the trash. Callers should
      gate this behind DeleteNoteModal - don't call directly from UI. */
  async function handlePermanentlyDelete(id: string) {
    const deleted = await permanentlyDelete(id);
    await refresh();
    // GC after the write and only for a row it tombstoned: a note a pull
    // restored while the dialog was open keeps its images and files. Awaited
    // before the sync, so the recount after it already leaves them out.
    if (deleted && imageStoreRef.current) {
      await gcOnNoteDelete(imageStoreRef.current, deleted.body, id, attachmentStoreRef.current);
    }
    // Sync deletes to server, recalculate stale counters, then refresh quota.
    runSync().then(refreshStorage);
  }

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
    handleBulkAddTag,
    handleAddTagTo,
    handleBulkSetLocked,
    handleBulkSetPinProtected,
    requestBulkUnprotect,
    handleBulkDuplicate,
    handleBulkExportHtml,
  } = useMultiSelect({
    notes,
    selectedId,
    setSelectedId,
    view,
    selectedTag,
    activeSpace: storedSpace,
    imageStoreRef,
    attachmentStoreRef,
    refresh,
    runSync,
    refreshStorage,
    handleSelectNote,
    exportAllMarkdownZip,
    exportAllHtmlZip,
    isNoteLocked,
    requestPinGate,
    gateCopy,
    confirmTrash: userSettings.confirmTrash,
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
    selectedFolder,
    setSelectedFolder,
    view,
    setView,
    activeSpace,
  });
  const { spaceToast, setSpaceToast, spaceToastTimer, spaceMoveLabel, spaceMove, spaceMoveTo, spacesRail } = useSpaceMoves({
    t,
    notes: allNotes,
    folders: userSettings.folders,
    spacesOn,
    foldersUnlocked,
    proMark: !auth.isPro,
    view: storedSpace,
    filterSpace,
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

  // ── Android back button (#174) ─────────────────────────────────────
  // MainActivity.kt routes hardware/gesture back presses here via
  // androidBack.ts. Each press dismisses the topmost layer, mirroring
  // the desktop Escape cascade in useKeyboardShortcuts; returning
  // false lets the native side background the app (moveTaskToBack).
  // Ref-per-render so the registered handler always sees fresh state.
  const androidBackRef = useRef<() => boolean>(() => false);
  androidBackRef.current = () => {
    // Context menu keeps its own dismiss listeners (not on the Escape
    // stack), so it is checked explicitly first.
    if (ctxMenu.state) {
      ctxMenu.close();
      return true;
    }
    // Topmost modal / popover / sheet / drawer via the shared LIFO stack.
    if (closeTopOverlay()) return true;
    if (selectionMode) {
      clearSelection();
      return true;
    }
    if (fullScreenMode) {
      setFullScreenMode(false);
      return true;
    }
    if (zenMode) {
      setZenMode(false);
      return true;
    }
    // Fullscreen editor on a phone: back to the list (same action as the
    // md:hidden back arrow). Gated on the md boundary, NOT isMobile
    // (<1024): at 768-1023px the list and editor render side by side and
    // the auto-select effect would instantly re-select the first note,
    // turning back into a consumed no-op that can never background the
    // app.
    if (selectedId && window.matchMedia('(max-width: 767px)').matches) {
      void handleCloseEditor();
      return true;
    }
    // Any list other than the home screen - a pillar, Starred/Trash, or a
    // tag/folder scope - returns to All Items first, and only the next
    // press backgrounds the app (#213). Android's start-destination
    // convention: Back walks the way you came in before it leaves.
    // The home screen is Home when the person made it the start view.
    // Spec: docs/internal/specs/dashboard.md (section 2, Android Back)
    const homeScreen: View = resolveStartView(userSettings.startView, userSettings.hiddenViews) === 'dashboard' ? 'dashboard' : 'home';
    if (view !== homeScreen || selectedTag || selectedFolder) {
      void handleSelectView(homeScreen);
      // handleSelectView deliberately keeps both filters (a tag, a folder
      // and a view compose), but a Back that lands on a still-filtered list
      // is not home, so this one caller clears them too.
      setSelectedFolder(null);
      setSelectedTag(null);
      return true;
    }
    return false;
  };
  useEffect(() => {
    setAndroidBackHandler(() => androidBackRef.current());
    return () => setAndroidBackHandler(null);
  }, []);

  // ── Swipe-right: back from an open item, else the drawer (#173, #408) ─
  // Two eligible start zones: (1) the left edge, unconditional - the
  // only zone with an item open fullscreen, and inert on gesture-nav
  // Android / iOS Safari where the OS owns the edge; (2) anywhere
  // inside the notes list pane (data-drawer-swipe) - the zone every
  // user gets without changing system settings. Zone 2 skips touches
  // starting on text inputs (search, inline tag create) so swipes
  // never fight text selection there; the editor pane never carries
  // the attribute for the same reason.
  useEdgeSwipe(
    () => {
      // Fire-time guards for layers that don't re-render this component:
      // never act under an open overlay or context menu.
      if (hasOpenOverlay() || ctxMenu.state) return;
      // A fullscreen item goes back to the list, the platform's edge-swipe
      // meaning and the same step Android Back takes. Same md gate as the
      // back handler, for the same auto-select reason.
      if (selectedId && window.matchMedia('(max-width: 767px)').matches) {
        void handleCloseEditor();
        return;
      }
      // Zen and full screen hide the sidebar, so the swipe only ever goes back there (#837).
      if (chromeHidden) return;
      setDrawerOpen(true);
    },
    // With an item open the swipe goes back, also in zen (#837) and with
    // the keyboard up (#840). With no item open it only opens the drawer,
    // which zen hides and which must not open while typing in the list.
    // Never under the Settings window: the same swipe goes back or closes there.
    isMobile && !drawerOpen && !showSettings && (!!selectedId || (!chromeHidden && !mobileKeyboard)),
    (t) => {
      // Closing an open swiped row with a rightward swipe must never open the drawer.
      if (hasOpenSwipeRow()) return false;
      if (t.clientX <= EDGE_START_PX) return true;
      const el = t.target instanceof Element ? t.target : null;
      if (!el || el.closest('input, textarea, [contenteditable="true"]')) return false;
      return !!el.closest('[data-drawer-swipe]');
    }
  );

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

  function handleEmptyTrash() {
    if (trashedNotes.length === 0) return;
    setShowEmptyTrashModal(true);
  }

  /** Empty Trash removes every trashed row, the ones a shut section keeps
   *  out of sight too, so it asks for the PIN first when such rows exist.
   *  Spec: docs/internal/specs/section-lock.md (section 8) */
  async function confirmEmptyTrash() {
    const hidden = shutViews.size > 0
      && allNotes.some((n) => n.trashed === 1 && n.deleted === 0 && inSection(n, shutViews));
    if (hidden) {
      requestPinGate(emptyTrashNow, 'delete');
      return;
    }
    await emptyTrashNow();
  }

  async function emptyTrashNow() {
    const emptied = await emptyTrash();
    setSelectedId(null);
    await refresh();
    // GC the blobs of the rows emptyTrash actually tombstoned, never the
    // rendered list, which can still show a note a pull has restored. One
    // batch call, so a blob shared by two of them cannot hide behind its
    // batch-mate in the reference check. Awaited before the sync, so the
    // recount after it already leaves them out.
    if (imageStoreRef.current && emptied.length > 0) {
      await gcOnNotesDelete(imageStoreRef.current, emptied, attachmentStoreRef.current);
    }
    // Sync deletes to server, recalculate stale counters, then refresh quota.
    runSync().then(refreshStorage);
  }

  /**
   * Flip a single task's checkbox by rewriting the parent note body. The
   * write refuses a read-only note and one the PIN guards (toggleTaskInNote).
   */
  async function handleToggleTask(task: TaskItem, checked: boolean) {
    // The write starts from the open editor's pending keystrokes.
    const openEditor = editorRef.current;
    openEditor?.flushPendingSave();
    const nextBody = await toggleTaskInNote(
      task,
      checked,
      isNoteLocked,
      userSettings.sinkCheckedTasks,
      userSettings.groupCheckedTasks,
      t('editor:completedTasks.title', { defaultValue: 'Completed' }),
    );
    if (nextBody == null) {
      // Nothing written: the line shifted out from under us (parallel
      // edit), or the note takes no edits. Rebuild and bail.
      await refresh();
      return;
    }
    patchLocal(task.noteId, { body: nextBody }, new Date().toISOString());
    // Keep the formatted editor and its history when it is still the one
    // that initiated the write. Navigation during the write must not replace
    // another note's document; a stale editor belongs to its conflict copy.
    if (latestSelectedIdRef.current === task.noteId) {
      if (editorRef.current === openEditor && !isEditorStale(task.noteId) && openEditor?.replaceBody(nextBody)) {
        resetEditorBody(task.noteId, nextBody);
      } else {
        editingBodyRef.current.delete(task.noteId);
        setEditorRevision((r) => r + 1);
      }
    }
    scheduleSync();
  }

  /**
   * Set, reschedule, or remove a per-checkbox reminder from the Tasks list.
   * Mirrors `handleToggleTask`: flushes pending editor keystrokes first and
   * updates the open editor in place so Undo and caret stay intact.
   */
  async function handleSetTaskReminder(task: TaskItem, reminder: TaskReminder | null) {
    const openEditor = editorRef.current;
    openEditor?.flushPendingSave();
    const nextBody = await setTaskReminderInNote(task, reminder, isNoteLocked);
    if (nextBody == null) {
      await refresh();
      return;
    }
    patchLocal(task.noteId, { body: nextBody }, new Date().toISOString());
    if (latestSelectedIdRef.current === task.noteId) {
      if (editorRef.current === openEditor && !isEditorStale(task.noteId) && openEditor?.replaceBody(nextBody)) {
        resetEditorBody(task.noteId, nextBody);
      } else {
        editingBodyRef.current.delete(task.noteId);
        setEditorRevision((r) => r + 1);
      }
    }
    scheduleSync();
  }

  /**
   * Uncheck every task in the open note, for a checklist that is reused, from
   * the "..." menu. It starts from the editor's body, so typing still in the
   * save delay is kept, then remounts the editor the way a single toggle does.
   */
  async function handleUncheckAllTasks(n: LocalNote) {
    await applyTaskRewrite(n, uncheckAllTasksInNote);
  }

  /**
   * The whole-note task actions of the "..." menu share one write: start from
   * the editor's body so typing still in the save delay is kept. The open
   * note then takes the new body as one step of its editor's history, so Undo
   * brings the old one back; any other note, or an editor that cannot take
   * it, is remounted the way a single toggle does.
   */
  async function applyTaskRewrite(
    n: LocalNote,
    rewrite: (id: string, body: string, isGated: (n: LocalNote) => boolean) => Promise<string | null>,
  ) {
    const nextBody = await rewrite(n.id, withFreshestBody(n).body, isNoteLocked);
    if (nextBody == null) return;
    patchLocal(n.id, { body: nextBody }, new Date().toISOString());
    // A stale editor's text belongs to its "(conflict)" copy: replacing it in
    // place would send the rewritten body into that copy instead.
    if (n.id === selectedId && !isEditorStale(n.id) && editorRef.current?.replaceBody(nextBody)) {
      // The editor now shows the new body, so its next save starts from it.
      resetEditorBody(n.id, nextBody);
      scheduleSync();
      return;
    }
    editingBodyRef.current.delete(n.id);
    // Only the open note's editor reads the new body by remounting. Another
    // note's rewrite (a Ninja ">>" from inside a note) leaves the open editor,
    // its caret and its Undo alone.
    if (n.id === selectedId) setEditorRevision((r) => r + 1);
    scheduleSync();
  }

  /** Ask before deleting the checked tasks, naming how many tasks go,
   *  sub-tasks of a checked task included. */
  function handleDeleteCheckedTasks(n: LocalNote) {
    const body = withFreshestBody(n).body;
    const count = countTasks(body).total - countTasks(deleteCheckedTasksInBody(body)).total;
    if (count > 0) setDeleteCheckedPending({ note: n, count });
  }

  /**
   * Append a new unchecked task to the Quick Tasks note, made on demand.
   * Used by both the quick-add input at the top of the Tasks view and the
   * "New Task" right-click menu item. The Tasks view re-derives on next
   * render via `allTasks`, so the new item shows up immediately. A Quick
   * Tasks note that is read-only or behind the PIN is passed over
   * (appendQuickTask).
   */
  /**
   * Set, change, or clear a per-checkbox priority from the Tasks list.
   * Mirrors `handleSetTaskReminder`.
   */
  async function handleSetTaskPriority(task: TaskItem, priority: TaskPriority | null) {
    const openEditor = editorRef.current;
    openEditor?.flushPendingSave();
    const nextBody = await setTaskPriorityInNote(task, priority, isNoteLocked);
    if (nextBody == null) {
      await refresh();
      return;
    }
    patchLocal(task.noteId, { body: nextBody }, new Date().toISOString());
    if (latestSelectedIdRef.current === task.noteId) {
      if (editorRef.current === openEditor && !isEditorStale(task.noteId) && openEditor?.replaceBody(nextBody)) {
        resetEditorBody(task.noteId, nextBody);
      } else {
        editingBodyRef.current.delete(task.noteId);
        setEditorRevision((r) => r + 1);
      }
    }
    scheduleSync();
  }

  async function handleAddQuickTask(text: string) {
    editorRef.current?.flushPendingSave();
    const formatted = await formatQuickTask(text);
    const id = await appendQuickTask(formatted, listedNotes, isNoteLocked, spaceFolderForNew);
    if (!id) return;
    await refresh();
    setSelectedId(id);
    setEditorRevision((r) => r + 1);
    scheduleSync();
  }

  /**
   * Jump from a task row to the source line inside its parent note.
   * We don't have line-level selection in the editor yet, so this
   * just selects the note and switches to the All view - good enough
   * to show the user "here's where this task lives".
   */
  async function handleOpenTaskSource(task: TaskItem) {
    // Stay in the Tasks view - middle column keeps showing the task
    // list, editor pane opens the source note on the right. Previous
    // behaviour kicked users back to the All-Notes view, which felt
    // jarring because their context (the task list) disappeared.
    setSelectedId(task.noteId);
    setDrawerOpen(false);
  }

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

  /** Intercept sign-out to show the phrase-reminder modal, unless the
      user opted out with "never remind me again" or their phrase is
      stored server-side (custodial), and nothing exists on this device
      only. Fires for both phrase and OAuth sessions - OAuth re-signin
      alone no longer recovers the phrase (see docs/internal/specs/oauth-zk-fix.md). */
  function handleSignOutClick() {
    // Demo has no real account to sign out of; signing out drops the app into
    // the real onboarding/Turnstile flow it can never complete (and strands
    // the tab). Disable it entirely in demo. See demo.ts.
    if (isDemoMode()) return;
    void (async () => {
      // Unsynced notes, and files the server does not hold, open the
      // confirm for every account: custodial and "don't remind me again"
      // skip only the phrase reminder (maySkipSignOutConfirm). Local-only
      // vaults count every live note and cached file on this device and
      // never skip the confirm.
      const localOnlySignOut = Boolean(auth.localOnly) || isUnsyncedLocalVault();
      const atStake = localOnlySignOut
        ? await (async () => {
            const [notesCount, imgIds, attIds, gcIds] = await Promise.all([
              db.notes.where('deleted').equals(0).count(),
              db.imageCache.toCollection().primaryKeys(),
              db.attachmentCache.toCollection().primaryKeys(),
              db.blobGC.toCollection().primaryKeys(),
            ]);
            const gcSet = new Set(gcIds);
            return {
              notes: notesCount,
              files:
                imgIds.filter((id) => !gcSet.has(id)).length +
                attIds.filter((id) => !gcSet.has(id)).length,
            };
          })()
        : await countOnlyOnThisDevice();
      setUnsyncedCount(atStake.notes);
      setUnsyncedFiles(atStake.files);
      setNeverBackedUpNotes(localOnlySignOut ? [] : atStake.notes > 0 ? await listNeverBackedUp() : []);
      const dontRemind = window.localStorage.getItem('privacynotes.signOut.skipReminder') === '1';
      if (maySkipSignOutConfirm(atStake, { custodial: auth.isCustodial, dontRemind, localOnly: localOnlySignOut })) {
        void signOutAfterUpload();
        return;
      }
      setSignOutDontRemind(false);
      setShowSignOutConfirm(true);
    })();
  }

  async function confirmSignOut() {
    const localOnlySignOut = Boolean(auth.localOnly) || isUnsyncedLocalVault();
    if (signOutDontRemind && !localOnlySignOut) {
      window.localStorage.setItem('privacynotes.signOut.skipReminder', '1');
    }
    setShowSignOutConfirm(false);
    // Unsynced local vaults have nothing to upload; sign out wipes this device
    // directly without entering the upload-before-sign-out path.
    if (localOnlySignOut) {
      setSigningOut(true);
      await signOut();
      return;
    }
    // When this confirm was reached through SessionExpiredModal the
    // sign-out is forced, not chosen: the dead session means the final
    // flush cannot reach the server, so unsynced rows must survive the
    // wipe. They push after the next same-pubkey sign-in.
    if (sessionExpired || revalidationExpired) {
      setSigningOut(true);
      await signOut({ keepUnsyncedNotes: true });
      return;
    }
    await signOutAfterUpload();
  }

  /** A chosen sign-out: upload what is unsent with no time limit, then sign
   *  out. When the upload cannot finish, ask instead of wiping (11.5, 17). */
  async function signOutAfterUpload() {
    signOutUploadAbort.current?.abort();
    const ctrl = new AbortController();
    signOutUploadAbort.current = ctrl;
    // Adopt any sealed Phone autofill outbox items (new logins/passkeys saved
    // while offline) into Dexie BEFORE counting unsent notes so an offline
    // sign-out sees them as dirty rows instead of returning 'done' and wiping.
    const platform = typeof __PN_BUILD_PLATFORM__ === 'string' ? __PN_BUILD_PLATFORM__ : '';
    if (platform === 'ios' || platform === 'android') {
      await import('./useFillOutbox')
        .then((m) =>
          m.drainPhoneFillOutbox({
            account: auth.pubkey,
            phrase: auth.phrase,
            isCurrent: () => !ctrl.signal.aborted,
          }),
        )
        .catch(() => {});
      if (ctrl.signal.aborted) return;
    }
    const result = await uploadBeforeSignOut(liveSignOutUploadDeps(supabase, auth), ctrl.signal, () => setSignOutUpload('uploading'));
    if (ctrl.signal.aborted) return;
    signOutUploadAbort.current = null;
    if (result !== 'done') {
      setSignOutUpload('unsent');
      return;
    }
    setSignOutUpload(null);
    setSigningOut(true);
    await signOut();
  }

  function cancelSignOutUpload() {
    signOutUploadAbort.current?.abort();
    signOutUploadAbort.current = null;
    setSignOutUpload(null);
  }

  /** Pro: toggle lock on a note. Caller checks isPro first. */
  async function handleSetLocked(id: string, locked: boolean) {
    await setLocked(id, locked);
    await refresh();
    scheduleSync();
  }

  /** Pro: toggle PIN-protect on a note. Caller checks isPro first. */
  async function handleSetPinProtected(id: string, pinProtected: boolean) {
    if (pinProtected) gateUntilUnlock(id); else clearNoteRelock(id);
    setPinUnlockVersion((v) => v + 1);
    await setPinProtected(id, pinProtected);
    await refresh();
    scheduleSync();
  }

  /** Duplicate a note: same body/tags/star, new id, "(copy)" suffix. */
  async function handleDuplicate(id: string) {
    const source = notes.find((n) => n.id === id);
    const copy = await duplicateNote(id);
    if (!copy) return;
    if (source && isNoteLocked(source)) gateCopy(copy.id);
    await refresh();
    setSelectedId(copy.id);
    scheduleSync();
  }

  /**
   * Translate notes on one note: the sheet reads its freshest Markdown and
   * saves the translation as a new note in the same folder, with the same
   * tags (a journal entry's translation is a note: the day keeps one entry),
   * under a title no other note has, and in the archive when the note is.
   * A translation is not writing done here: no day ledger, no count, no
   * place. One that leaves a protected section for one that is not carries
   * the PIN flag, and is gated while its note is, as Duplicate's copy
   * (beta #239 item 12). The note itself never changes (D15).
   * Spec: docs/internal/plans/plugins.md (section 6.5)
   */
  function openTranslate(n: LocalNote) {
    if (n.id === selectedId) editorRef.current?.flushPendingSave();
    openPluginSheet({
      kind: 'translate',
      noteId: n.id,
      title: n.title,
      body: withFreshestBody(n).body,
      save: async (title, body) => {
        const type = n.type === 'task' ? 'task' : 'note';
        const created = await createNote(title && freeTitle(title), body, n.tags, false, type, n.folderId ?? null, { counted: false });
        if (inSection(n, protectedViews) && !inSection({ type }, protectedViews)) {
          await setPinProtected(created.id, true);
          if (isNoteLocked(n)) gateCopy(created.id);
        }
        if (n.archived === 1) await setArchived(created.id, true);
        await refresh();
        setSelectedId(created.id);
        scheduleSync();
      },
    });
  }

  /** `base`, or `base 2`, `base 3` and on: a title no live note has. */
  function freeTitle(base: string): string {
    const taken = new Set(liveNotes.map((x) => x.title));
    let title = base;
    for (let i = 2; taken.has(title); i++) title = `${base} ${i}`;
    return title;
  }

  /**
   * "Split note": the part of the open note from the split point down
   * (splitIndex in noteSplit.ts) becomes a new note in the same folder, with
   * the same tags, and the old note ends with a note-link to it. The old note
   * takes its new body as one step of its editor's history; the toast's Undo
   * puts the whole body back and deletes the new note. A read-only or
   * PIN-protected note, or one the editor cannot divide, is left alone.
   * Spec: docs/internal/specs/note-size-limit.md
   */
  async function handleSplitNote(n: LocalNote) {
    if (!canSplitNote(n) || n.id !== selectedId || isEditorStale(n.id)) return;
    const ed = editorRef.current;
    ed?.flushPendingSave();
    const parts = ed?.splitParts();
    if (!ed || !parts || !parts.tail.trim()) {
      flashToast(t('split.cannot'));
      return;
    }
    const original = withFreshestBody(n).body;
    // The closing hashes come off with trims, not a lazy group: `(.+?)\s*#*\s*$`
    // was cubic on a heading line ending in spaces (5,000 took 24 s).
    const heading = /^ {0,3}#{1,6}\s+(.*)$/.exec(parts.tail.split('\n', 1)[0] ?? '')?.[1]?.trimEnd().replace(/#+$/, '').trimEnd();
    const base = (heading || t('split.continuedTitle', { title: n.title || t('common:state.untitled') })).replace(/[[\]|]/g, '');
    const title = freeTitle(base);
    const created = await createNote(title, parts.tail, n.tags, false, 'note', n.folderId ?? null);
    // Match the editor's serialization: a trailing newline would look like
    // an edit on its next flush and prevent an otherwise unchanged Undo.
    const head = `${parts.head.trimEnd()}\n\n${t('split.continuedIn', { link: `[[${title}]]` })}`;
    let written = false;
    await applyTaskRewrite(n, async (id, body) => {
      const ok = await updateNoteFrom(id, (current) => (current.body === body ? { body: head } : null));
      written = !!ok;
      return ok ? head : null;
    });
    if (!written) {
      await trashNote(created.id);
      await permanentlyDelete(created.id);
      await refresh();
      flashToast(t('split.cannot'));
      return;
    }
    sizeToastShown.current.add(n.id);
    await refresh();
    scheduleSync();
    showSizeToast({ kind: 'split', noteId: n.id, newId: created.id, title, head, tail: parts.tail, original, newUpdatedAt: created.updatedAt });
  }

  /** Undo only an unchanged split; editor buffers count as changes too. */
  async function undoSplit(toast: Extract<SizeToast, { kind: 'split' }>) {
    editorRef.current?.flushPendingSave();
    const n = notes.find((x) => x.id === toast.noteId);
    const child = notes.find((x) => x.id === toast.newId);
    if (!n || !child || isEditorStale(n.id) || isEditorStale(child.id) ||
      withFreshestBody(n).body !== toast.head || withFreshestBody(child).body !== toast.tail) return;
    await applyTaskRewrite(n, async () => (await undoNoteSplit(toast)) ? toast.original : null);
    await refresh();
    scheduleSync();
  }

  /** Toggle the starred flag on a note. */
  async function handleToggleStar(id: string, starred: boolean) {
    await setStarred(id, starred);
    await refresh();
    scheduleSync();
  }

  /** Archive or unarchive a note. Archiving the open note closes it, as a
   *  trash does, once the note has left the list (below). */
  async function handleToggleArchive(id: string, archived: boolean) {
    const run = async () => {
      if (archived && selectedId === id) archiveMoveOn.current = id;
      await setArchived(id, archived);
      await refresh();
      scheduleSync();
    };
    if (archived) askOrArchive(1, run);
    else await run();
  }
  // The open note was archived: once the refresh shows it archived, close it
  // if this list no longer holds it, and the pane stays empty (#823). A list
  // that shows archived items (the Archive view, All with archived shown)
  // keeps it open.
  const archiveMoveOn = useRef<string | null>(null);
  useEffect(() => {
    const pending = archiveMoveOn.current;
    if (!pending) return;
    const n = notes.find((x) => x.id === pending);
    if (n && n.archived !== 1) return;
    archiveMoveOn.current = null;
    if (selectedId !== pending || displayNotes.some((x) => x.id === pending)) return;
    closedScopeRef.current = listScope;
    setSelectedId(null);
  }, [notes, displayNotes, selectedId, listScope]);

  /** The selection's Archive: a selection that is all archived unarchives
   *  at once, anything else archives every item and asks first (#713). */
  function requestBulkArchive() {
    if (selectedIds.size === 0 || selectionAllArchived) void handleBulkArchive();
    else askOrArchive(selectedIds.size, handleBulkArchive);
  }

  /** The selection's Duplicate asks first when it would copy more than one
   *  item, since a wrong tap makes copies nobody can tell apart (#805). One
   *  item copies at once, as the note's own Duplicate does. */
  const [duplicatePending, setDuplicatePending] = useState<number | null>(null);
  function requestBulkDuplicate() {
    if (selectedIds.size > 1) setDuplicatePending(selectedIds.size);
    else void handleBulkDuplicate();
  }

  /** Open the Share & Burn After Reading modal, which creates the link. */
  function handleBurnShare(n: LocalNote) {
    // What travels is decided in one place, so the "..." menu can dim the
    // Burn button on exactly the notes this refuses. Spec: burnShare.ts.
    const payload = prepareBurnPayload(n);
    if (!payload) {
      setBurnError(t('burn.mediaOnly'));
      setTimeout(() => setBurnError(null), 5000);
      return;
    }
    const color = resolveNoteBackgroundColor(n, userSettings.itemStyles, userSettings.tintNotes, userSettings.noteColorStyle);
    setBurnTarget({ title: n.title, color, ...payload });
  }

  // Back and forward through the opened items (GitHub #331, #968). A step lands
  // the way a note-link does, through revealNote, so a filter that hides the
  // item cannot bounce it back. A trashed item is skipped.
  const canOpenHistoryItem = (id: string) => {
    const n = notes.find((x) => x.id === id);
    return Boolean(n && n.trashed !== 1);
  };
  const {
    step: historyStep,
    recent: recentItems,
    canGoBack: canHistoryBack,
    canGoForward: canHistoryForward,
  } = useItemHistory(
    selectedId,
    (id) => {
      const n = notes.find((x) => x.id === id);
      if (!n || n.trashed === 1) return false;
      revealNote(n, { openBookmark: false });
      return true;
    },
    canOpenHistoryItem,
  );

  // The quick switcher (Mod+K, and the Jump to buttons): every item by title,
  // the opened ones first, then the commands and the settings.
  // The query it opens with: '' for a jump, ">" for command mode; null while closed.
  const [quickSwitcherQuery, setQuickSwitcherQuery] = useState<string | null>(null);
  /** Set while the switcher is open as the quick add (create mode). */
  const [quickAddAt, setQuickAddAt] = useState<{ defaultDay?: string; time?: string; timeEnd?: string } | null>(null);
  // The switcher's key, changed on every close: a row that opens the switcher
  // again (Quick add, command mode) runs in the same batch as the close, so
  // without a new key the old switcher stays mounted with the old query.
  const [quickSwitcherMount, setQuickSwitcherMount] = useState(0);
  // Set while the switcher runs for the Ninja box above another app: it is
  // invisible here, and the box draws it (ninjaHost.ts).
  // Spec: docs/internal/plans/ninja-anywhere-694.md (section 3)
  const [quickSwitcherRemote, setQuickSwitcherRemote] = useState(false);
  useEffect(() => registerNinjaHost({
    open: () => {
      setQuickAddAt(null);
      setQuickSwitcherInTab(false);
      setQuickSwitcherRemote(true);
      setQuickSwitcherQuery('');
      setQuickSwitcherMount((n) => n + 1);
    },
    close: () => {
      setQuickSwitcherRemote(false);
      setQuickSwitcherInTab(false);
      setQuickSwitcherQuery(null);
      setQuickSwitcherMount((n) => n + 1);
    },
    // A note from the box's note mode, while this window is unlocked.
    // Spec: docs/internal/specs/quick-note-694.md (section 5.2 step 4)
    saveNote: async (input) => {
      const answer = await import('./quickNoteQueue').then((q) => q.saveQuickNote(input, hasLiveSignIn));
      if (answer === 'saved') await refresh();
      return answer;
    },
  }), [refresh]);
  // The notes the box kept while the app was locked are in: say so once.
  useEffect(() => {
    const added = (e: Event) => {
      const ids = (e as CustomEvent<string[]>).detail ?? [];
      if (ids.length) flashToast(t('common:quickNote.added', { count: ids.length }));
    };
    window.addEventListener(QUICK_NOTES_ADDED_EVENT, added);
    return () => window.removeEventListener(QUICK_NOTES_ADDED_EVENT, added);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- flashToast only sets state
  }, [t]);
  // The Ninja key, pressed while this window has the focus: Ninja opens or closes here, as Mod+K does.
  useEffect(() => {
    const toggle = () => {
      setQuickSwitcherRemote(false);
      setQuickSwitcherInTab(false);
      setQuickSwitcherQuery((q) => (q === null ? '' : null));
      setQuickSwitcherMount((n) => n + 1);
    };
    window.addEventListener(NINJA_TOGGLE_EVENT, toggle);
    return () => window.removeEventListener(NINJA_TOGGLE_EVENT, toggle);
  }, []);
  // Ensure "open in new tab" mode never persists once QuickSwitcher closes.
  useEffect(() => {
    if (quickSwitcherQuery === null && quickSwitcherInTab) setQuickSwitcherInTab(false);
  }, [quickSwitcherQuery, quickSwitcherInTab]);
  useEffect(() => {
    // A failed load leaves the lazy path, which retries on the first open.
    const id = setTimeout(() => {
      loadQuickSwitcher().then((m) => (QuickSwitcherLoaded = m.default), () => {});
      prefetchChunk(loadCalendarPane);
      prefetchChunk(loadCalendarAgenda);
    }, 2000);
    return () => clearTimeout(id);
  }, []);
  const QuickSwitcher = QuickSwitcherLoaded ?? QuickSwitcherLazy;

  // ── Keyboard shortcuts (extracted to useKeyboardShortcuts.ts) ──
  const palette = useKeyboardShortcuts({
    openQuickAdd: () => openQuickAdd(view === 'calendar' ? { defaultDay: calendar.focus } : {}),
    // The Calendar's keys act on its month while no item is open over it.
    calendarKey: (key) => {
      if (selectedId) return false;
      if (key === 'today') calendar.goToday();
      else if (key === 'new') openQuickAdd({ defaultDay: calendar.focus });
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
    // (GitHub #378). The same items as the right-click menu, up to its
    // first separator.
    openNewMenu: () => {
      const all = buildGlobalMenu();
      const end = all.findIndex((it) => 'type' in it && it.type === 'separator');
      const items = all.slice(0, end < 0 ? all.length : end).map((it, i) => {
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
    // The sections in the order the sidebar shows them: All, then each row
    // it draws.
    goToSection: (n) => {
      const rows = sidebarViewRows(t)
        .map((r) => r.key)
        .filter((v) => isViewShown(v, userSettings.hiddenViews, view) && !hiddenAtZero(v, railCounts[v], view));
      const target = (['home', ...rows] as View[])[n - 1];
      if (target) void handleSelectView(target);
    },
    // Spec: docs/internal/specs/spaces.md (section 6)
    switchSpace: () => {
      if (!foldersUnlocked) return setShowUpgrade({ trigger: 'spaces' });
      if (!spacesOn) return;
      const next: Space = storedSpace === 'personal' ? 'work' : 'personal';
      setActiveSpace(next);
      flashToast(t(next === 'work' ? 'shell:spaces.switchedToWork' : 'shell:spaces.switchedToPersonal'));
    },
    toggleTheme,
    toggleInvisibles: () => setInvisibles(!invisibles),
    setShowSettings,
    syncNow: () => {
      if (auth.status === 'authenticated' && !isDemoMode() && !auth.localOnly && !syncPaused) void runSync();
    },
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

  // The commands the quick switcher lists (commandPalette.ts): the commands
  // with their keys, a New entry per item type, and the sidebar sections.
  const paletteEntriesRef = useRef<() => PaletteEntry[]>(() => []);
  paletteEntriesRef.current = () => {
    const commandKey = (id: PaletteCommand) =>
      id === 'clearFilters' ? '' : keyText(id === 'help' ? 'help' : id);
    const commands: PaletteEntry[] = PALETTE_COMMANDS.filter((id) => palette.available(id)).map((id) => ({
      id: `cmd:${id}`,
      group: 'commands',
      label: t(`common:palette.commands.${id}`),
      keys: commandKey(id) || undefined,
      icon: PALETTE_ICONS[id],
      run: () => palette.run(id),
    }));
    const menu = buildGlobalMenu();
    const end = menu.findIndex((it) => 'type' in it && it.type === 'separator');
    const created: PaletteEntry[] = menu.slice(0, end < 0 ? menu.length : end).flatMap((it, i) =>
      // The palette searches its labels, so it takes the rows that are plain text.
      'onSelect' in it && typeof it.label === 'string'
        ? [{ id: `new:${i}`, group: 'new' as const, label: it.label, glyph: it.icon, run: it.onSelect, ...('shortcut' in it && it.shortcut ? { keys: it.shortcut } : {}) }]
        : [],
    );
    const rows = sidebarViewRows(tShell).filter(
      (r) => isViewShown(r.key, userSettings.hiddenViews, view) && !hiddenAtZero(r.key, railCounts[r.key], view),
    );
    // The trash has no sidebar row of its own, so it joins the list here:
    // the switcher is a way to every place.
    const trashRow = { key: 'trash' as View, label: t('shell:pillars.trash'), icon: PILLAR_GLYPHS.trash };
    const sections: PaletteEntry[] = [{ key: 'home' as View, label: t('shell:tagsRail.allItems'), icon: PILLAR_GLYPHS.all }, ...rows, trashRow].map((r) => ({
      id: `go:${r.key}`,
      group: 'goTo',
      label: r.label,
      icon: r.icon,
      run: () => void handleSelectView(r.key),
    }));
    // With Spaces on, the two views that are not open are more places to go.
    // Spec: docs/internal/specs/spaces.md (section 6)
    const SPACE_ROWS: readonly { view: SpaceView; label: string; icon: PaletteEntry['icon'] }[] = [
      { view: 'all', label: 'shell:spaces.switchToAll', icon: Stack },
      { view: 'personal', label: 'shell:spaces.switchToPersonal', icon: SPACE_ICONS.personal },
      { view: 'work', label: 'shell:spaces.switchToWork', icon: SPACE_ICONS.work },
    ];
    const spaceRow: PaletteEntry[] = spacesOn
      ? SPACE_ROWS.filter((r) => r.view !== storedSpace).map((r) => ({
          id: `space:${r.view}`,
          group: 'goTo',
          label: t(r.label),
          icon: r.icon,
          run: () => setActiveSpace(r.view),
        }))
      : [];
    // Ninja's doors to the buried features (ninjaFeatures.ts): each action
    // says here when it is offered and what it runs.
    // Spec: docs/internal/specs/ninja-features.md
    const signedIn = auth.status === 'authenticated' && !isDemoMode();
    // Home has no list of its own: it picks from what the All list shows.
    // Tasks picks from its items with tasks, the list the J and K keys walk.
    // The agenda is a window of days, so Calendar picks from every item on
    // the calendar, by the agenda's search on the title.
    const calendarMatch = view === 'calendar' && search.trim() ? textTermsMatcher(search.trim()) : null;
    const randomShown =
      view === 'dashboard' ? homePool.filter((n) => !hiddenTypesInAll.has(n.type))
      : view === 'tasks' ? taskContainingNotes
      : view === 'calendar' ? listedNotes.filter((n) => isOnCalendar(n, isNoteLocked) && (!calendarMatch || calendarMatch(noteLinkName(n, isNoteLocked(n)))))
      : displayNotes;
    const randomPool = randomItemPool(view, randomShown, selectedId, isNoteLocked);
    const ACTIONS: Record<NinjaAction, { available: boolean; run: () => void }> = {
      graph: { available: true, run: () => openGraphWorkspace({ lens: 'graph' }) },
      placesMap: { available: true, run: () => openGraphWorkspace({ lens: 'places' }) },
      passwordGenerator: { available: true, run: () => setShowGenerator(true) },
      lock: { available: true, run: handleLockClick },
      // Offered while the open note is protected and open.
      lockProtected: {
        available: Boolean(selected && selected.pinProtected === 1 && !isNoteLocked(selected)),
        run: () => { if (selected) lockNote(selected.id); },
      },
      syncNow: { available: signedIn && !auth.localOnly && !syncPaused, run: () => void runSync() },
      syncPause: {
        available: signedIn && !auth.localOnly,
        run: () => {
          if (syncPaused) {
            void sweepLocalOnlyBlobGC(Date.now(), 0)
              .catch(() => {})
              .then(() => clearNeverSynced())
              .finally(() => setSyncPaused(false));
            return;
          }
          setSyncPaused(true);
        },
      },
      // Always offered, so it is found: an empty trash says so.
      emptyTrash: { available: true, run: () => (trashedNotes.length ? handleEmptyTrash() : flashToast(t('common:ninja.trashEmpty'))) },
      // Offered while the list on screen holds another item to open (#801),
      // and not while items are being selected: a row click selects there.
      randomItem: {
        available: randomPool.length > 0 && !selectionMode,
        run: () => {
          const pick = pickRandom(randomPool);
          if (!pick) return;
          // As a click on its row opens it: in Bookmarks that is the
          // website, and no other list puts a bookmark in the pool; in
          // Calendar the item opens in place of the month, with Back.
          if (view === 'calendar') openCalendarItem(pick.id);
          else void handleSelectNote(pick.id);
          // A pick deep in a long list sits far below the fold: bring its row
          // to the middle of the list once the list has drawn up to it.
          window.setTimeout(() => {
            document.querySelector(`[data-pane="list"] [data-item-id="${CSS.escape(pick.id)}"]`)?.scrollIntoView({ block: 'center' });
          }, 100);
        },
      },
    };
    const openPage = (path: string) =>
      openExternal(path === '/' ? marketingHomeHref() : siteHref(path === '/help' ? helpPath(activeLocale()) : path));
    const doors: PaletteEntry[] = NINJA_DOORS.flatMap((door): PaletteEntry[] => {
      const { to } = door;
      if (to.kind === 'action' && !ACTIONS[to.id].available) return [];
      const run =
        to.kind === 'action' ? ACTIONS[to.id].run
        : to.kind === 'tracker' ? () => openTrackerSettings(to.tab)
        : to.kind === 'page' ? () => openPage(to.path)
        // The registry loads on Enter: it is the settings search's, not the boot path's.
        : () => void import('./settingsSearch/registry').then(({ SETTING_ENTRIES }) => {
            const entry = SETTING_ENTRIES.find((e) => e.id === to.entry);
            if (!entry) return;
            setSettingsCategory(entry.section);
            setSettingsRow(entry.isSection ? undefined : { id: entry.id, ...(entry.tab ? { tab: entry.tab } : {}) });
            setSettingsSolo(false);
            setShowSettings(true);
          });
      const resume = to.kind === 'action' && to.id === 'syncPause' && syncPaused;
      // In Bookmarks the random pick opens a website, and its label says so.
      const randomBookmark = to.kind === 'action' && to.id === 'randomItem' && view === 'bookmarks';
      return [{
        id: door.id,
        group: door.group,
        label: resume ? t('common:ninja.commands.syncResume') : randomBookmark ? t('common:ninja.commands.randomBookmark') : t(door.label),
        ...(door.detail ? { detail: t(door.detail) } : {}),
        icon: resume ? Play : to.kind === 'action' && to.id === 'syncPause' ? Pause : door.icon,
        ...(door.pro && !proUnlocked(auth.isPro) ? { pro: true } : {}),
        ...(door.inCreate ? { inCreate: true } : {}),
        run,
      }];
    });
    const editorActions: PaletteEntry[] = getLiveEditorActions().map((action) => ({
      id: `editor:${action.key}`,
      group: 'commands',
      label: action.label,
      icon: action.icon,
      run: action.run,
    }));
    return [...doors.filter((d) => d.group === 'features'), ...commands, ...editorActions, ...doors.filter((d) => d.group !== 'features'), ...created, ...sections, ...spaceRow];
  };
  const paletteContext = useMemo<CommandPaletteContextValue>(
    () => ({
      searchInputRef,
      openCommands: (seed?: string) => {
        const clean = typeof seed === 'string' ? seed.trim() : '';
        setQuickSwitcherQuery(clean ? `${COMMAND_PREFIX} ${clean}` : COMMAND_PREFIX);
        setQuickSwitcherMount((n) => n + 1);
      },
      openSwitcher: () => setQuickSwitcherQuery(''),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // --- Right-click context menu builders ------------------------------
  // Kept together so the menu concept stays inspectable in one place.
  // Icons live in ./icons.tsx (no emoji per house rules).

  /** Global / background menu. Fires on right-click anywhere in the app
   *  chrome that isn't an editable surface or a list row. */
  /** Add one tag to the named items, then say how many got it. The
   *  selection toolbar, the selection menu and a single row all land here,
   *  so the toast cannot differ between the ways of asking. */
  function applyTagTo(ids: string[], tag: string) {
    void handleAddTagTo(ids, tag).then((count) => {
      setImportToast(t('toast.addedTag', { tag, count }));
      window.setTimeout(() => setImportToast(null), 3000);
    });
  }
  const applyBulkTag = (tag: string) => applyTagTo(Array.from(selectedIds), tag);
  /** A list item dropped on a sidebar tag row: the tag picker's add and
   *  message, for the live items among the ids the drag carried. */
  function dropOnTag(ids: string[], tag: string) {
    const live = liveItemIds(ids, activeNotes);
    if (live.length > 0) applyTagTo(live, tag);
  }

  /**
   * Run a single note's export, print, burn link or address copy at once
   * when the PIN does not guard the note right now, and after the PIN when
   * it does. The Share menu, the "..." menu and a row's context menu all
   * reach these through here, so no menu hands a guarded note's content out
   * past its gate. Pinned in tests/lockGateWiring.test.ts.
   */
  const behindGate = (n: LocalNote, action: () => Promise<void> | void) =>
    runBehindGate(isNoteLocked(n), requestPinGate, action);
  // The notes of the latest render. A row menu keeps the closures and the row
  // of the render it opened on, and a sync that starts while it is open moves
  // the editing buffer into this array.
  const latestNotesRef = useRef(notes);
  latestNotesRef.current = notes;
  /**
   * The note with the body the editor holds, for everything that carries one
   * note's text out of the app. A keystroke reaches editingBodyRef at once and
   * the notes array only on a flush, and the formatted editor holds the last
   * ones in its save delay before either; flushPendingSave has written them to
   * editingBodyRef by the time it returns. Pinned in
   * tests/lockGateWiring.test.ts.
   */
  const withFreshestBody = (n: LocalNote): LocalNote => {
    if (n.id === selectedId) {
      editorRef.current?.flushPendingSave();
      drawingFlushRef.current?.();
    } else if (n.id === sideNoteId) {
      sideEditorRef.current?.flushPendingSave();
      sideDrawingFlushRef.current?.();
    }
    const body = editingBodyRef.current.get(n.id)
      ?? latestNotesRef.current.find((x) => x.id === n.id)?.body
      ?? n.body;
    return body === n.body ? n : { ...n, body };
  };
  const gatedExports = {
    exportSingleMarkdown: (n: LocalNote) => behindGate(n, () => exportSingleMarkdown(withFreshestBody(n))),
    exportSingleHtml: (n: LocalNote) => behindGate(n, () => exportSingleHtml(withFreshestBody(n))),
    printNote: (n: LocalNote, ...opts: [titleOnly?: boolean]) => behindGate(n, () => printNote(withFreshestBody(n), ...opts)),
    handleBurnShare: (n: LocalNote) => behindGate(n, () => handleBurnShare(withFreshestBody(n))),
    exportDrawing: (n: LocalNote, ...opts: [format: 'excalidraw' | 'png']) => behindGate(n, () => exportDrawing(withFreshestBody(n), ...opts)),
  };
  /**
   * The Settings exports that write notes out readable - Markdown, HTML,
   * JSON, and the vault, bookmark and contact files - always ask for a fresh
   * PIN or biometric check when any item they carry is PIN-protected or in a
   * protected section, even during an open unlock window (#978). The encrypted
   * backups pass through: nobody reads them without the phrase. Both Settings
   * mounts (the pane and the standalone dialog) take these. Pinned in
   * tests/lockGateWiring.test.ts.
   */
  /** Every note an export carries, with the body the editor holds. The list's
   *  copy of the open note lags its editor until a flush, so a full backup
   *  taken while a note was open left out what was typed into it. */
  const freshAll = <R,>(run: (ns: LocalNote[]) => R) => (ns: LocalNote[]): R => run(ns.map(withFreshestBody));
  const gatedExportAll = {
    exportAllMarkdownZip: gateExportAll(freshAll(exportAllMarkdownZip), isItemProtected, requestPinGate),
    exportAllHtmlZip: gateExportAll(freshAll(exportAllHtmlZip), isItemProtected, requestPinGate),
    exportAllJson: gateExportAll(freshAll(exportAllJson), isItemProtected, requestPinGate),
    exportVault: gateExportAll(freshAll(exportVault), isItemProtected, requestPinGate),
    exportBookmarks: gateExportAll(freshAll(exportBookmarks), isItemProtected, requestPinGate),
    exportContacts: gateExportAll(freshAll(exportContacts), isItemProtected, requestPinGate),
    exportCalendar: gateExportAll(freshAll(exportCalendar), isItemProtected, requestPinGate),
    exportDrawings: gateExportAll(freshAll(exportDrawings), isItemProtected, requestPinGate),
    exportNotesMarkdownZip: gateExportAll(freshAll(exportNotesMarkdownZip), isItemProtected, requestPinGate),
  };
  const freshEncryptedBackup = freshAll(exportEncryptedBackup);
  const freshEncryptedFullBackup = freshAll(exportEncryptedFullBackup);

  /** The conflict as its dialog may show it: for a note behind a closed gate,
   *  where either side's protection counts, both versions without bodies. */
  function conflictShownTo(c: NoteConflict): NoteConflict {
    const protectedEither = c.localNote.pinProtected === 1 || c.serverPinProtected;
    return isNoteLocked({ ...c.localNote, pinProtected: protectedEither ? 1 : 0 }) ? conflictShownWhileGated(c) : c;
  }

  const resetPaneWidths = () => {
    setSidebarWidth(SIDEBAR_WIDTH_DEFAULT);
    setNotesListWidth(LIST_WIDTH_DEFAULT);
    setEditorDockWidth(EDITOR_DOCK_DEFAULT);
  };

  // Single PIN-gated opener for bookmark rows and menus (#981, #1027).
  const openBookmark = (n: LocalNote) =>
    behindGate(n, () => openExternal(parseLinkBody(n.body).url, { browser: true }));

  // Context-menu builders (Global / Text / per-Note) live in
  // ./notesView/contextMenus. Re-derive on every render so the closures
  // see fresh state - same behaviour as the inline versions they replaced.
  const { buildGlobalMenu, newForView, buildNoteMenu, buildSelectionMore } =
    createContextMenuBuilders({
      view,
      handleSelectView,
      onQuickAdd: () => openQuickAdd(view === 'calendar' ? { defaultDay: calendar.focus } : {}),
      onOpenInTab: openInTab,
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
      onNewFile: () => {
        void handleSelectView('files');
        filesUploadRef.current?.click();
      },
      onNewBookmark: handleNewBookmark,
      onNewContact: () => handleNewContact(),
      onOpenGenerator: () => setShowGenerator(true),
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

  // ── Section lock ────────────────────────────────────────────────
  // A whole section behind the PIN gate. The list filter is at the top of
  // this component; here are the row states, the row menu and the gate's
  // flows. Spec: docs/internal/specs/section-lock.md
  /** The section whose protection is coming off: its pane shows the gate in
   *  its remove form until the PIN passes or the person backs out. */
  const [sectionRemove, setSectionRemove] = useState<View | null>(null);
  const sectionState = (v: View): SectionState =>
    !protectedViews.includes(v) ? 'none' : shutViews.has(v) ? 'shut' : 'open';
  /** Shut one section now, the twin of Lock on a protected note. */
  const lockSection = (v: View) => {
    flushEditingBodyRef.current();
    // The open item of that section closes with it (section 7).
    const open = selectedId ? allNotes.find((n) => n.id === selectedId) : undefined;
    if (open && inSection(open, [v])) setSelectedId(null);
    relockView(v);
    setPinUnlockVersion((n) => n + 1);
  };
  const protectSection = (v: View) => {
    // Nothing to protect a section with until a PIN exists (decision S12).
    if (!hasPin()) {
      openSetPinForProtect();
      return;
    }
    mutateSettings((prev) => prev.protectedViews.includes(v) ? prev : { ...prev, protectedViews: [...prev.protectedViews, v] });
    // Shut at once, so the switch has a visible effect.
    lockSection(v);
  };
  const unprotectSection = (v: View) => {
    mutateSettings((prev) => ({ ...prev, protectedViews: prev.protectedViews.filter((x) => x !== v) }));
    clearViewRelock(v);
    setSectionRemove(null);
    setPinUnlockVersion((n) => n + 1);
  };
  /** The section's own gate opened it: it follows the shared window again. */
  const unlockSection = (v: View) => {
    clearViewRelock(v);
    markUnlocked();
  };
  const sectionLabel = (v: View) =>
    v === 'trash' ? t('shell:pillars.trash') : viewRows(tShell).find((r) => r.key === v)?.label ?? '';
  const openSectionMenu = (e: Parameters<SectionLockControls['openMenu']>[0], v: View) => {
    // A row with no section of its own (All, Home, Pinned, Archive,
    // Markdown) lets the event through to the app menu.
    if (!isProtectableView(v)) return;
    const items: ContextMenuItem[] = [];
    const state = sectionState(v);
    // A new item in a shut section would vanish the moment it is made.
    if (state !== 'shut') items.push(...newForView(v));
    if (items.length) items.push({ type: 'separator' });
    items.push({
      label: t('shell:tagsRail.protectSection', { section: sectionLabel(v) }),
      icon: <Shield aria-hidden="true" />,
      checked: state !== 'none',
      onSelect: () => {
        if (state === 'none') {
          protectSection(v);
          return;
        }
        setSectionRemove(v);
        void handleSelectView(v);
      },
    });
    if (state === 'open') {
      items.push({ label: t('notes:editor.lockNow'), icon: <LockSimple aria-hidden="true" />, onSelect: () => lockSection(v) });
    } else if (state === 'shut') {
      items.push({ label: t('security:lockScreen.unlock'), icon: <LockSimpleOpen aria-hidden="true" />, onSelect: () => void handleSelectView(v) });
    }
    // Trash has no switch in the sidebar options.
    if (v !== 'trash') {
      items.push({ type: 'separator' });
      items.push({
        label: t('shell:tagsRail.showInSidebar'),
        checked: true,
        onSelect: () => handleToggleHiddenView('hiddenViews', v),
      });
    }
    // A sidebar row holds no text to select, so a long press opens the menu
    // on touch too: it is the only way to these actions there.
    ctxMenu.open(e, items, false, e.clear);
  };
  const sectionLockControls: SectionLockControls = {
    stateOf: sectionState,
    lockNow: lockSection,
    openMenu: openSectionMenu,
  };
  /** The open view is a shut section: both panes show its gate. */
  const sectionGateView = shutViews.has(view) || sectionRemove === view ? view : null;
  // A remove form left behind by a move to another view is dropped.
  useEffect(() => {
    if (sectionRemove && sectionRemove !== view) setSectionRemove(null);
  }, [view, sectionRemove]);
  /** No list column: the Markdown entry state or a shut section owns the
   *  wide pane alone. */
  const listHidden = markdownEntry || sectionGateView != null;
  const sectionGatePane = sectionGateView && (
    <SectionGate
      key={sectionGateView}
      view={sectionGateView}
      onSelectView={handleSelectView}
      hiddenViews={userSettings.hiddenViews}
      onOpenDrawer={() => setDrawerOpen(true)}
      label={sectionLabel(sectionGateView)}
      icon={sectionGateView === 'trash' ? Trash : viewRows(tShell).find((r) => r.key === sectionGateView)?.icon ?? LockSimple}
      phrase={auth.phrase}
      removing={sectionRemove === sectionGateView}
      onUnlock={() => unlockSection(sectionGateView)}
      onRemoveProtection={() => unprotectSection(sectionGateView)}
      onExitRemove={() => setSectionRemove(null)}
      userSettings={userSettings}
      onSettingsChange={(next, base) => mutateSettings((prev) => withCredentialChanges(prev, base, next))}
    />
  );


  /**
   * The title's own long-press guard, twin of the editor body's. Pasting into
   * the title is exactly how #222's reporter kept clobbering it, so it is the
   * one field where long-press-to-paste is the common case rather than the
   * rare one - and the keyboard is never wanted for it.
   * Fix: GitHub #223 (avoid opening keyboard for a long press)
   */
  const titleLongPress = useMemo(createLongPressGuard, []);
  useEffect(() => titleLongPress.cancel, [titleLongPress]);

  /**
   * Undo/redo for the note header buttons, routed to whichever field the user
   * is actually in. The title is a plain textarea and lives outside TipTap's
   * history, so the editor's undo could never touch it - pressing the button
   * with the title focused silently undid a body edit instead, and yanked the
   * caret into the body doing it. `execCommand` drives the textarea's own
   * native undo stack, which already holds the title edits (a paste restores
   * in a single step; typing unwinds a character at a time, which is the
   * browser's granularity, not ours).
   *
   * Both branches suppress the keyboard first, because both raise it on touch
   * and NEITHER does so by focusing - skipping `.focus()` is necessary and not
   * sufficient here, same as at the checklist checkbox. Whichever field holds
   * focus gets an edit applied to it, and Android re-asserts the IME for a
   * focused editable that changes underneath it. Mid-typing the call does
   * nothing, because `suppressSoftKeyboard` leaves an open keyboard alone.
   * Fix: GitHub #222 (undo/redo on note title, and undo/redo opening the keyboard)
   */
  const handleHistory = useCallback((action: 'undo' | 'redo') => {
    // Any focused textarea, not just the title: the markdown source view is
    // one too, and it lives outside TipTap's history for the same reason the
    // title does.
    const active = document.activeElement;
    if (active instanceof HTMLTextAreaElement) {
      suppressSoftKeyboard(active);
      document.execCommand(action);
      return;
    }
    const editor = editorRef.current?.getEditor();
    if (!editor) {
      // Markdown source view with focus elsewhere. execCommand acts on the
      // focused editable, so the field has to be focused first - the rich
      // branch below does the same thing through `chain.focus()`.
      const source = document.querySelector<HTMLTextAreaElement>('textarea[data-pn-source]');
      if (!source) return;
      suppressSoftKeyboard(source);
      source.focus();
      document.execCommand(action);
      return;
    }
    suppressSoftKeyboard(editor.view.dom as HTMLElement);
    const chain = editor.chain();
    if (!isSoftKeyboardDevice()) chain.focus();
    if (action === 'undo') chain.undo().run();
    else chain.redo().run();
  }, []);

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

  // Desktop local CLI/MCP bridge host (GitHub #1035). Mounted only while
  // NotesView is live; any unmount stops the listener (L15).
  // Spec: docs/internal/plans/cli-local-access.md (section 5.2)
  const [bridgeStatus, setBridgeStatus] = useState<BridgeRuntimeStatus>('off');
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [bridgeActivityTick, setBridgeActivityTick] = useState(0);
  const bridgeControllerRef = useRef<BridgeController | null>(null);
  const sideNoteIdRef = useRef<string | null>(null);
  sideNoteIdRef.current = sideNoteId;
  const bridgeIsProRef = useRef(proUnlocked(auth.isPro));
  bridgeIsProRef.current = proUnlocked(auth.isPro);
  const bridgeLocalReadDoneRef = useRef(localReadDone);
  bridgeLocalReadDoneRef.current = localReadDone;
  const bridgeScheduleSyncRef = useRef(scheduleSync);
  bridgeScheduleSyncRef.current = scheduleSync;
  const bridgeRecordEditRef = useRef(recordEdit);
  bridgeRecordEditRef.current = recordEdit;
  const bridgeAllNotesRef = useRef(allNotes);
  bridgeAllNotesRef.current = allNotes;
  useEffect(() => {
    if (!localAccessShown() || isDemoMode()) return;
    let cancelled = false;
    let ctrl: BridgeController | null = null;
    void import('./bridge/bridgeHost').then(({ mountBridgeHost }) => {
      if (cancelled) return;
      ctrl = mountBridgeHost(
        {
          account: auth.pubkey,
          isPro: () => bridgeIsProRef.current,
          isReady: () => bridgeLocalReadDoneRef.current && (searchIndexReady() || bridgeAllNotesRef.current.length === 0),
          candidateNotes: () => (bridgeAllNotesRef.current.length > 0 ? bridgeAllNotesRef.current : lastRefreshedNotesRef.current),
          searchCandidates: (q, list) => filterNotesByListSearch(q, list).map((n) => n.id),
          refresh,
          scheduleSync: () => bridgeScheduleSyncRef.current(),
          openNoteIds: () => {
            const ids = new Set<string>();
            if (latestSelectedIdRef.current) ids.add(latestSelectedIdRef.current);
            if (sideNoteIdRef.current) ids.add(sideNoteIdRef.current);
            return ids;
          },
          hasBufferedTyping: (id) => editingBodyRef.current.has(id),
          flushEditingBody: () => flushEditingBodyRef.current(),
          recordEdit: (id, before, bodyAfter) => bridgeRecordEditRef.current(id, before, bodyAfter),
          onActivity: () => setBridgeActivityTick((n) => n + 1),
        },
        (nextStatus, nextError) => {
          setBridgeStatus(nextStatus);
          setBridgeError(nextError);
        },
      );
      bridgeControllerRef.current = ctrl;
      void ctrl.syncListener();
    });
    return () => {
      cancelled = true;
      ctrl?.dispose();
      if (bridgeControllerRef.current === ctrl) bridgeControllerRef.current = null;
      setBridgeStatus('off');
      setBridgeError(null);
    };
  }, [auth.pubkey, refresh, editingBodyRef]);
  // Keep listener state aligned whenever Pro status or the folder list changes (5.1, 5.2).
  useEffect(() => {
    void bridgeControllerRef.current?.syncListener();
  }, [auth.isPro, userSettings.folders]);

  const viewQuotaRef = useRef(viewQuota);
  viewQuotaRef.current = viewQuota;
  const healthCallbacksRef = useRef({ refresh, patchLocal, scheduleSync });
  healthCallbacksRef.current = { refresh, patchLocal, scheduleSync };
  const nextAutoHealthRetryAtRef = useRef(0);
  const lastTodayHealthRefreshRef = useRef(0);
  const autoHealthRunningRef = useRef(false);
  const healthRestoreGate = useRestoreGate();

  const executeHealthSync = useCallback(async (params: {
    metrics: HealthMetricId[];
    fromDay: string;
    toDay: string;
    isBackfill: boolean;
    updateCursor?: boolean;
    signal?: AbortSignal;
    onProgress?: (p: import('./healthSyncEngine').HealthSyncProgress) => void;
  }) => {
    if (!canUseHealthSync() || !auth.encryptionKey || !hasLiveSignIn() || !isLivePhrase(auth.phrase)) {
      return { status: 'disabled' as const, daysUpdated: 0, daysCreated: 0, quotaStopped: false };
    }
    const { runHealthSync } = await import('./healthSyncEngine');
    const gen = wipeGenerationNow();
    const keyCopy = new Uint8Array(auth.encryptionKey);
    const isStillActive = () =>
      healthMountedRef.current
      && hasLiveSignIn()
      && isLivePhrase(auth.phrase)
      && wipeGenerationNow() === gen;
    const enqueueWrite = <T,>(fn: () => Promise<T>): Promise<T> => {
      const next = checkInQueue.current.then(fn, fn);
      checkInQueue.current = next.catch(() => {});
      return next;
    };
    try {
      const res = await runHealthSync({
        encryptionKey: keyCopy,
        metrics: params.metrics,
        fromDay: params.fromDay,
        toDay: params.toDay,
        locale: activeLocale(),
        titleFormat: userSettingsRef.current.journalTitleFormat,
        titleSuffix: userSettingsRef.current.journalTitleSuffix,
        titlePattern: userSettingsRef.current.journalTitlePattern,
        maxNotes: viewQuotaRef.current?.maxNotes,
        selectedId: () => selectedIdRef.current,
        isPersonal: (n) => inSpace(n, 'personal', spaceOfFolderRef.current),
        isStillActive,
        enqueueWrite,
        onCreated: (day, id) => { checkInCreated.current.set(`personal\u0000${day}`, id); },
        onTombstoned: (day, id) => {
          const k = `personal\u0000${day}`;
          if (checkInCreated.current.get(k) === id) checkInCreated.current.delete(k);
        },
        onChunkCommitted: async (batch) => {
          if (batch.created.length > 0 || batch.tombstoned.length > 0) {
            await healthCallbacksRef.current.refresh();
          } else {
            for (const u of batch.updated) {
              healthCallbacksRef.current.patchLocal(u.id, { trackers: u.trackers }, u.updatedAt, { edit: false });
            }
          }
        },
        onProgress: params.onProgress,
        signal: params.signal,
        isBackfill: params.isBackfill,
        updateCursor: params.updateCursor,
      });
      if (res.daysUpdated > 0 && isStillActive()) healthCallbacksRef.current.scheduleSync();
      return res;
    } finally {
      keyCopy.fill(0);
    }
  }, [auth.encryptionKey, auth.phrase]);

  const healthSyncActions = useMemo<HealthSyncActions | undefined>(
    () => (canUseHealthSync() ? { runManualSync: executeHealthSync } : undefined),
    [executeHealthSync],
  );

  // Automatic catch-up on app open, foreground resume (`visibilitychange` +
  // `focus`), periodic foreground ticks (15 min), and fast today-only refreshes
  // when resuming or opening today's journal entry (2-min cooldown). Transient
  // errors (locked screen, busy, IO) back off 30s instead of locking out 15 min.
  const maybeRunAutoHealthSync = useCallback(async (mode: 'catchup' | 'today') => {
    if (!canUseHealthSync() || healthRestoreGate !== 'open') return;
    if (document.hidden || autoHealthRunningRef.current) return;
    if (!hasPulledClean() && !isLocalTruthOnly()) return;
    if (!auth.encryptionKey || !hasLiveSignIn() || !isLivePhrase(auth.phrase)) return;
    const now = Date.now();
    if (now < nextAutoHealthRetryAtRef.current) return;
    const [
      { computeAutoSyncWindow, isAutoHealthSyncDue, isTodayHealthRefreshDue, nextHealthRetryAt },
      { readHealthSyncPrefs },
    ] = await Promise.all([
      import('./healthSyncEngine'),
      import('./healthSyncPrefs'),
    ]);
    if (document.hidden || autoHealthRunningRef.current) return;
    const prefs = readHealthSyncPrefs();
    if (!prefs.enabled || prefs.metrics.length === 0) return;

    const runFull = mode === 'catchup' && isAutoHealthSyncDue(now);
    const runToday = !runFull && isTodayHealthRefreshDue(now, lastTodayHealthRefreshRef.current);
    if (!runFull && !runToday) return;

    autoHealthRunningRef.current = true;
    try {
      const today = toLocalIso(new Date());
      if (runFull) {
        const { fromDay, toDay } = computeAutoSyncWindow(today, prefs.lastSyncDay);
        const res = await executeHealthSync({ metrics: prefs.metrics, fromDay, toDay, isBackfill: false });
        const finished = Date.now();
        if (res.status === 'ok') {
          lastTodayHealthRefreshRef.current = finished;
          nextAutoHealthRetryAtRef.current = 0;
        } else {
          nextAutoHealthRetryAtRef.current = nextHealthRetryAt(res.status, finished);
        }
      } else {
        const res = await executeHealthSync({
          metrics: prefs.metrics,
          fromDay: today,
          toDay: today,
          isBackfill: false,
          updateCursor: false,
        });
        const finished = Date.now();
        if (res.status === 'ok') {
          lastTodayHealthRefreshRef.current = finished;
          nextAutoHealthRetryAtRef.current = 0;
        } else {
          nextAutoHealthRetryAtRef.current = nextHealthRetryAt(res.status, finished);
        }
      }
    } finally {
      autoHealthRunningRef.current = false;
    }
  }, [auth.encryptionKey, auth.phrase, executeHealthSync, healthRestoreGate]);

  useEffect(() => {
    if (!canUseHealthSync() || healthRestoreGate !== 'open') return;
    const trigger = () => { if (!document.hidden) void maybeRunAutoHealthSync('catchup').catch(() => {}); };
    const timer = window.setTimeout(trigger, 1500);
    const interval = window.setInterval(trigger, 15 * 60 * 1000);
    document.addEventListener('visibilitychange', trigger);
    window.addEventListener('focus', trigger);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', trigger);
      window.removeEventListener('focus', trigger);
    };
  }, [healthRestoreGate, maybeRunAutoHealthSync]);

  // Opening today's journal entry triggers a fast today-only health refresh
  // (2-min cooldown) so daytime step/activity totals stay current without
  // waiting for an app restart.
  useEffect(() => {
    if (!canUseHealthSync() || healthRestoreGate !== 'open' || !selectedId) return;
    const open = checkInNotesRef.current.find((n) => n.id === selectedId);
    if (!open || open.type !== 'journal') return;
    if (journalDateOf(open) !== toLocalIso(new Date())) return;
    void maybeRunAutoHealthSync('today').catch(() => {});
  }, [selectedId, healthRestoreGate, maybeRunAutoHealthSync]);

  // The tag and folder suggestions of Smart connections in a note's tag row.
  // Spec: docs/internal/plans/plugins.md (section 6.2)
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
      ? notes.map((n) => {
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

  // Every schedule write of the calendar: a move, an end day, a Schedule view
  // field, a drop, and the "Change this item?" question of a repeating event.
  // Spec: docs/internal/specs/calendar-pillar-spec.md (steps 4 and 6)
  // A calendar row is a date, not a document: its right-click menu holds what
  // is done to the date (when, and whether it stays on the calendar), and the
  // document's own verbs stay in its "..." menu and the other lists. Only an
  // event can be deleted from here; a note or a task list leaves the calendar
  // instead, so a right-click in the calendar never trashes a document.
  // Opening is not a change to the document, so the two ways to open an item
  // beside another come first, where the other lists' menus have them.
  // Spec: docs/internal/specs/side-by-side-notes.md (section 2)
  const [scheduleAsk, setScheduleAsk] = useState<{ id: string; n: number } | null>(null);
  const calendarOpenRows = (id: string): ContextMenuItem[] => [
    { label: tShell('contextMenu.openInTab'), icon: iconOpenInTab(), onSelect: () => openInTab([id]) },
    ...(offersSideBySide(id) ? [{ label: tShell('contextMenu.openSideBySide'), icon: iconSideBySide(), onSelect: () => openSideBySide(id) }] : []),
    { type: 'separator' },
  ];
  const calendarItemMenu = (e: React.MouseEvent, entry: DayEntry) => {
    const n = liveNotes.find((x) => x.id === entry.id);
    if (!n) return;
    // A birthday's date lives on the contact card.
    if (n.type === 'contact') {
      ctxMenu.open(e, [...calendarOpenRows(n.id), { label: tShell('calendar.openContact'), icon: <PILLAR_GLYPHS.contacts size={14} />, onSelect: () => openCalendarItem(n.id) }]);
      return;
    }
    // A vault item's expiration date lives on the vault item.
    if (isVaultItemType(n.type)) {
      ctxMenu.open(e, [...calendarOpenRows(n.id), { label: tShell('calendar.openVaultItem'), icon: <PILLAR_GLYPHS.vault size={14} />, onSelect: () => openCalendarItem(n.id) }]);
      return;
    }
    const occurrence = entry.repeating ? entry.occurrence : undefined;
    const anchor = occurrence ?? entry.span?.start ?? scheduleOf(n.trackers as Record<string, unknown> | undefined, n.type, n.type === 'journal' ? entryDayOf(n) : undefined)?.day;
    if (!anchor) return;
    const today = toLocalIso(new Date());
    const tomorrow = shiftDay(today, 1);
    // Next week starts on the first day of the week this language counts from.
    const weekday = new Date(`${today}T12:00:00`).getDay();
    const nextWeek = shiftDay(today, ((firstWeekday(intlLocale()) - weekday + 7) % 7) || 7);
    // A repeating event asks which occurrences move.
    const moveTo = (day: string) => calendarActions.edit(n.id, occurrence ?? null, { shiftDays: dayNumber(day) - dayNumber(anchor) });
    const moves: ContextMenuItem[] = [
      { key: 'today', day: today, label: tShell('calendar.moveToToday') },
      { key: 'tomorrow', day: tomorrow, label: tShell('calendar.moveToTomorrow') },
      { key: 'nextWeek', day: nextWeek, label: tShell('calendar.moveToNextWeek') },
    ]
      .filter((m) => m.day !== anchor)
      .map((m) => ({ label: m.label, icon: <ArrowRightIcon />, onSelect: () => moveTo(m.day) }));
    const items: ContextMenuItem[] = [
      ...(occurrence ? [{ type: 'header' as const, label: formatDay(occurrence, 'weekdayDate') }] : []),
      ...calendarOpenRows(n.id),
      {
        label: tShell(n.type === 'journal' ? 'noteOptionsMenu.entryDate' : 'noteOptionsMenu.schedule'),
        icon: <CalendarIcon />,
        onSelect: () => {
          openCalendarItem(n.id, occurrence ?? entry.span?.start);
          setScheduleAsk({ id: n.id, n: Date.now() });
        },
      },
      ...moves,
    ];
    // The calendar shows Work items beside Personal ones, so an item can
    // change space from here; the row names the space it is not in.
    if (spaceMoveTo && entry.space) {
      const move = spaceMoveTo(entry.space === 'work' ? 'personal' : 'work');
      items.push({ type: 'separator' }, { label: move.label, icon: move.icon, ...(auth.isPro ? {} : { pro: true }), onSelect: () => move.run([n.id]) });
    }
    if (n.type === 'event') {
      items.push(
        { type: 'separator' },
        { label: tShell('contextMenu.duplicate'), icon: <Copy />, onSelect: () => void handleDuplicate(n.id) },
        { type: 'separator' },
        {
          label: tShell('calendar.deleteEvent'),
          icon: iconTrash(),
          destructive: true,
          // A repeating event asks: this occurrence, this and following, or all.
          onSelect: () => {
            if (!(occurrence && calendarActions.deleteOccurrence(n.id, occurrence, () => requestTrash([n.id])))) requestTrash([n.id]);
          },
        },
      );
    } else if (n.type === 'note' || n.type === 'task') {
      items.push(
        { type: 'separator' },
        { label: tShell('noteOptionsMenu.removeFromCalendar'), icon: <CalendarX />, onSelect: () => void setNoteDate(n.id, null) },
      );
    }
    ctxMenu.open(e, items);
  };
  /** A right-click on a day's empty space: make something there, or look at it. */
  const calendarDayMenu = (e: React.MouseEvent, day: string) => {
    ctxMenu.open(e, [
      { type: 'header', label: formatDay(day, 'weekdayDate') },
      { label: tShell('calendar.newOnDay'), icon: <CalendarPlus />, onSelect: () => openQuickAdd({ defaultDay: day }) },
      { label: tShell('calendar.showDay'), icon: <CalendarIcon />, onSelect: () => { calendar.setFocus(day); calendar.setMode('day'); } },
      // The day counter from this day, the next click or a typed count to the other (#815).
      { label: tShell('calendar.countFrom'), icon: <Ruler />, onSelect: () => calendar.setCount(startCount(day)) },
    ]);
  };
  const calendarActions = useCalendarActions({
    notes,
    isNoteLocked,
    titles: () => ({
      format: userSettings.journalTitleFormat,
      suffix: userSettings.journalTitleSuffix,
      locale: activeLocale(),
      pattern: userSettings.journalTitlePattern,
    }),
    patchLocal,
    scheduleSync,
    refresh,
    displayTitle: (n) => deriveDisplayTitle(n, isNoteLocked(n)),
    // The open item was the series at the occurrence that moved into the copy:
    // the copy is what the person was looking at, so it opens in its place.
    onSplit: (fromId, copyId) => {
      if (selectedId !== fromId) return;
      if (view === 'calendar') calendar.openItem(copyId);
      else setSelectedId(copyId);
    },
    gateCopy,
    requestPinGate,
  });
  // The alert a new alert list starts with (Settings › Date & Time › Calendar).
  const calendarDefaults = alertDefaults(userSettings);
  // The daily check-in reminder of this device rings in the same plan while
  // today's check-in is not done.
  // Spec: docs/internal/issues/0439.md (Reminder plan)
  const checkInReminderTime = useCheckInReminder();
  const checkInToday = useToday();
  const checkInSkipped = useCheckInSkipped(checkInToday);
  // Read from the whole store: a shut Journals entry with a mood is logged (beta #139).
  const checkInGate = checkInOwnGate(isNoteLocked);
  const checkInIsDone = checkInSkipped || checkInLogged(checkInStore, checkInToday, checkInGate);
  const checkInCardList = useMemo(
    () => checkInCardNotes(listedNotes, checkInStore, checkInToday),
    [listedNotes, checkInStore, checkInToday],
  );
  // The card's entry of any day it shows comes from where saveCheckIn looks
  // it up, so a shut Journals entry of another day draws as its lock (beta #198).
  const checkInEntryOn = useCallback((day: string) => checkInEntry(checkInStore, day), [checkInStore]);
  // The medication reminders of this device; a dose logged today takes today
  // out. Spec: docs/internal/mood-wellness-tracker.md section 6.7
  const medicationRinging = useMedicationReminders();
  const medLogsOn = (day: string) => {
    const entry = checkInEntry(checkInStore, day);
    return entry && !checkInGate(entry) ? (entry.trackers as { medications?: MedicationLogEntry[] } | undefined)?.medications : undefined;
  };
  const checkInYesterday = shiftDay(checkInToday, -1);
  const todayMedLogs = medLogsOn(checkInToday);
  const yesterdayMedLogs = medLogsOn(checkInYesterday);
  const medHistoryDays = useMemo(
    () => historyDaysOf(trackerHistoryOf(checkInStore, checkInGate)),
    // checkInGate is recreated when gatedIdsKey changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [checkInStore, gatedIdsKey],
  );
  const showMedicationNames = userSettings.calendar.reminderTitles && userSettings.calendar.reminderTitleKinds.medications;
  const medicationReminders = useMemo(
    () => medicationReminderItems(userSettings.medications, medicationRinging, checkInToday, { [checkInYesterday]: yesterdayMedLogs, [checkInToday]: todayMedLogs }, medHistoryDays, showMedicationNames),
    [userSettings.medications, medicationRinging, checkInToday, checkInYesterday, todayMedLogs, yesterdayMedLogs, medHistoryDays, showMedicationNames],
  );
  // Reminders: this device plans and fires the alerts of the items it holds.
  // Spec: docs/internal/specs/calendar-pillar-spec.md (step 7)
  const autoBackup = useAutoBackupState();
  const trayModeOn = useTrayMode();
  const openAutomaticBackups = useCallback(() => {
    setSettingsCategory('backup');
    setSettingsRow({ id: 'import.automatic', tab: 'automatic' });
    setShowSettings(true);
    setSettingsLanding((n) => n + 1);
  }, []);
  const reminders = useReminders({
    notes: allNotes,
    protectedViews,
    // A failed read leaves the list empty, which is no plan to act on.
    loaded: localReadDone && !loadError,
    titleOf: (n) => noteLinkName(n, isNoteLocked(n)),
    folderName: (id) => (id ? userSettings.folders.find((f) => f.id === id)?.name : undefined),
    alertsUnlocked: proUnlocked(auth.isPro),
    titles: userSettings.calendar.reminderTitles,
    titleKinds: userSettings.calendar.reminderTitleKinds,
    appLock: userSettings.appLockEnabled,
    birthday: userSettings.calendar.alertBirthday,
    vaultExpiry: userSettings.calendar.alertVaultExpiry,
    checkIn: checkInReminderTime ? { time: checkInReminderTime, done: checkInIsDone } : null,
    medications: medicationReminders,
    // A phone says so when a backup is overdue, and a computer too while the
    // window sits in the tray; an open window shows the app's own message.
    backup: isPhoneApp() || trayModeOn ? backupReminderItem(autoBackup.config) : null,
    onOpen: (id, occurrence) => {
      // A notification tap always wins over cold-start "reopen last note" (#949).
      lastOpenRef.current = null;
      setDrawerOpen(false);
      if (id === BACKUP_REMINDER_ID) { openAutomaticBackups(); return; }
      if (id === CHECK_IN_REMINDER_ID || id.startsWith(MEDICATION_REMINDER_PREFIX)) { openCheckInHome(); return; }
      setShowSettings(false);
      const taskNoteId = noteIdFromTaskReminderId(id);
      if (taskNoteId) {
        const match = allLiveNotes.find((n) => n.id === taskNoteId);
        if (match) {
          const shutSection = shutViews.size && inSection(match, shutViews) ? sectionOf(match) : undefined;
          if (shutSection) {
            void handleSelectView(shutSection);
          } else {
            revealNote(match, { openBookmark: false });
          }
        }
        return;
      }
      markSeen(id);
      const match = allLiveNotes.find((n) => n.id === id);
      if (!match) return;
      const shutSection = shutViews.size && inSection(match, shutViews) ? sectionOf(match) : undefined;
      if (shutSection) {
        void handleSelectView(shutSection);
        return;
      }
      if (otherSpace && match.trashed !== 1 && inSpace(match, otherSpace, spaceOfFolder)) {
        setActiveSpace(otherSpace);
        flashToast(t(otherSpace === 'work' ? 'shell:spaces.switchedToWork' : 'shell:spaces.switchedToPersonal'));
      }
      if (shutViews.has('calendar') && match.type !== 'event') {
        revealNote(match, { openBookmark: false });
        return;
      }
      void calendar.openAt(occurrence || toLocalIso(new Date())).then(() => calendar.openItem(id, occurrence || undefined));
    },
  });
  // Opening an item clears its bell on the Calendar row.
  useEffect(() => {
    if (selectedId) markSeen(selectedId);
  }, [selectedId]);
  // The calendar cards' expand button opens the pillar at their month; a
  // list row dropped on a day takes that day.
  const calendarExtras: CalendarCardExtras = {
    onExpand: (month) => void calendar.openAt(month),
    weekNumbers: userSettings.calendar.weekNumbers,
    drop: {
      accepts: (e) => isItemDrag(e.dataTransfer),
      onDrop: (day, e) => void calendarActions.scheduleItems(liveItemIds(readItemDrag(e.dataTransfer), liveNotes), day),
    },
  };
  flushEditingBodyRef.current = flushEditingBody;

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

  // The global editor-mode setting swaps the open note's editors exactly
  // like the per-note "Show markdown" link, so it needs the same pre-swap
  // flush - the replacement editor mounts from selected.body, which body
  // edits do not update per keystroke. See the toggle onClick in
  // NoteEditorPane.tsx. Shared by both AppearanceSheet mounts.
  const handleEditorModeChange = useCallback((m: 'formatted' | 'markdown') => {
    editorRef.current?.flushPendingSave();
    flushEditingBody();
    mutateSettings((prev) => ({ ...prev, editorMode: m }));
  }, [flushEditingBody, mutateSettings]);

  // Flush pending body edits into React state when the user switches notes.
  // This keeps the notes array current without triggering re-renders on
  // every keystroke while actively typing. Perf fix for #58, #64, #66.
  // The text the editor sent last, for the word count, lives in the pane's
  // editing session (useEditorSession), one per editor mount: a note switch
  // or a remount starts from the note's own body.
  const prevSelectedId = useRef(selectedId);
  useEffect(() => {
    if (prevSelectedId.current !== selectedId) {
      flushEditingBody();
      prevSelectedId.current = selectedId;
    }
  }, [selectedId, flushEditingBody]);
  // A remount means the body was rewritten outside the editor (a tick in the
  // Tasks view, a task action in the "..." menu). Put the caret back.
  useEffect(() => {
    const caret = refocusAfterRemountRef.current;
    if (caret === null) return;
    refocusAfterRemountRef.current = null;
    // The new editor builds its view after this effect, so wait for it, a
    // few frames at most.
    let frame = 0;
    let tries = 10;
    const focusWhenReady = () => {
      if (caret.source) {
        const area = document.querySelector<HTMLTextAreaElement>('textarea[data-pn-source]');
        if (area) {
          area.focus();
          const at = Math.min(caret.at, area.value.length);
          area.setSelectionRange(at, at);
          return;
        }
      } else {
        const editor = editorRef.current?.getEditor();
        if (editor && !editor.isDestroyed && editor.view.dom.isConnected) {
          editor.commands.focus(Math.min(caret.at, editor.state.doc.content.size));
          return;
        }
      }
      if (--tries > 0) frame = requestAnimationFrame(focusWhenReady);
    };
    frame = requestAnimationFrame(focusWhenReady);
    return () => cancelAnimationFrame(frame);
  }, [editorRevision]);

  // Tags rail - extracted to TagsRail.tsx. The variable is still used in
  // the JSX below (desktop sidebar + mobile drawer).
  // Clicking the sidebar logo opens the configured "Show when app opens" view,
  // or falls back to Home (dashboard) when "Reopen where I left off" is on.
  const [reopenLastOpen] = useReopenLastOpen();
  const logoTargetView: View = reopenLastOpen
    ? resolveStartView('dashboard', userSettings.hiddenViews)
    : resolveStartView(userSettings.startView, userSettings.hiddenViews);

  // One set of Help menu actions shared by SidebarFooterRow, FullFooter, and MiniFooter.
  const helpMenuActions = {
    onHotkeys: () => { setDrawerOpen(false); openHotkeys(); },
    onNinja: () => openSettingsDoor('hotkeys', { id: 'hotkeys.ninja', tab: 'ninja', flash: false }),
    onQuickTasks: () => openSettingsDoor('tasks', { id: 'tasks.ninja', tab: 'ninja', flash: false }),
    onQuickEvents: () => openSettingsDoor('date', { id: 'date.ninja', tab: 'ninja', flash: false }),
    onExtension: () => openSettingsDoor('downloads', { id: 'browser.install', tab: 'extension', flash: false }),
    onPlugins: () => openSettingsDoor('downloads', { id: 'plugins.smartConnections', tab: 'plugins', flash: false }),
    onDownloads: () => openSettingsDoor('downloads', { id: 'downloads.apps', tab: 'apps', flash: false }),
    onCommandLine: () => openSettingsDoor('commandLine'),
    onImport: () => { setDrawerOpen(false); setImportExportModal({ open: true, tab: 'import' }); },
    onFeedback: () => setShowFeedback(true),
    onRate: () => setShowRate(true),
  };

  // The sidebar's footer row, drawn by the desktop footer under the open
  // sidebar and by the phone drawer at its foot (44px targets there).
  // Spec: docs/internal/design/ui-patterns.md section 46
  const sidebarFooterRow = (touch: boolean) => (
    <SidebarFooterRow
      touch={touch}
      tabIndex={touch ? mobileTabIndex : undefined}
      onOpenSettings={() => { setDrawerOpen(false); setShowSettings(true); }}
      // The drawer's copy: the bar under it starts with Menu and Ninja, so
      // Design sits here, one tap from the menu. The drawer closes first,
      // or the sheet would open under it.
      {...(touch ? { onOpenDesign: () => { setDrawerOpen(false); setShowAppearance(true); } } : {})}
      ready={localReadDone}
      onOpenSync={openSyncVerify}
      storage={footerStorage}
      ownStorage={footerOwnStorage}
      lockReady={lockReady}
      onLock={handleLockClick}
      help={helpMenuActions}
    />
  );

  const sidebarBrowse: SidebarBrowseData = {
    home: fromLockedRead(userSettings) ? undefined : { has: (kind, target) => homeTargets(kind).has(target), toggle: toggleOnHome },
    spaces: spacesRail,
    selectedTag,
    handleSelectTag,
    tagCounts: railTagCounts,
    favoriteTagsList,
    nonFavoriteTagsList,
    isPro: auth.isPro ?? false,
    folders: spaceFolderList,
    folderCounts: railFolderCounts,
    folderCountsScoped: railNotes !== null,
    unfiledCount,
    selectedFolder,
    openNoteFolder: selected ? selected.folderId : undefined,
    onSelectFolder: (id) => void handleSelectFolder(id),
    onCreateFolder: (name, parentId) => void handleCreateFolder(name, parentId),
    onRenameFolder: handleRenameFolder,
    onReorderFolders: (id, parentId, orderedIds) => {
      handleReorderFolders(id, parentId, orderedIds);
      // The drop only survives if this device stops overruling it.
      setFolderSortField('custom');
    },
    onRequestMoveFolder: (id) => {
      if (!foldersUnlocked) { openFoldersUpsell(); return; }
      setFolderPicker({ mode: 'folder', folderId: id });
    },
    onRequestDeleteFolder: (id) => {
      const f = userSettings.folders.find((x) => x.id === id);
      if (f) setFolderDeleteConfirm({ id, name: f.name });
    },
    foldersLocked: !foldersUnlocked,
    onFoldersLockedAction: openFoldersUpsell,
    onDropOnFolder: handleDropOnFolder,
    onDropOnTag: dropOnTag,
    folderSortField,
    setFolderSortField,
    folderSortDir,
    setFolderSortDir,
    tagSortField,
    setTagSortField,
    tagSortDir,
    setTagSortDir,
    creatingTag,
    setCreatingTag,
    newTagDraft,
    setNewTagDraft,
    handleCreateTag,
    renamingTag,
    setRenamingTag,
    renameBuffer,
    setRenameBuffer,
    commitRenameTag,
    openTagMenu,
    setOpenTagMenu,
    openTagActionMenu,
    toggleFavoriteTag,
    handleDeleteTag,
    handleDeleteTagAndNotes,
    userSettings,
    liveItems: liveNotes,
    mutateSettings,
    onLooksLocked: () => setShowUpgrade({ trigger: 'looks' }),
    onLooksSaved: () => void runSync(),
  };

  const tagsRail = (
    <TagsRail
      logoTargetView={logoTargetView}
      onJump={() => setQuickSwitcherQuery('')}
      newSlotRef={setSideNewSlot}
      footer={sidebarFooterRow(true)}
      spaces={spacesRail}
      markdownRail={view === 'markdown' && markdownDir ? (
        <MarkdownRail
          entries={markdownDir.entries}
          tags={markdownTags.counts}
          selectedDir={markdownDirFilter}
          onSelectDir={setMarkdownDirFilter}
          selectedTag={markdownTagFilter}
          onSelectTag={setMarkdownTagFilter}
        />
      ) : undefined}
      view={view}
      handleSelectView={handleSelectView}
      setDrawerOpen={setDrawerOpen}
      setShowAbout={setShowAbout}
      viewsCollapsed={viewsCollapsed}
      setViewsCollapsed={setViewsCollapsed}
      viewCounts={railCounts}
      trashedCount={trashedNotes.length}
      browseMode={effectiveBrowseMode}
      onBrowseChange={handleBrowseChange}
      browse={sidebarBrowse}
      userSettings={userSettings}
      onToggleHidden={handleToggleHiddenView}
      sectionLock={sectionLockControls}
      mobileTabIndex={mobileTabIndex}
    />
  );

  // Trash view header renders as a red trash icon (no word) - see the
  // notesList block below. All other views use a plain text label.
  // The active folder is NOT part of the label: it renders as a
  // dismissable chip under the title row (NotesList), so the view name
  // and a long folder name never compete for one truncating line.
  // Folder id -> name for the chip each row and tile draws beside its tags.
  // Memoized on the folder array so a keystroke in the search box does not
  // hand every visible chip a new context value.
  // A click on a row's folder or tag chip filters like the sidebar does.
  // Stable through a ref so the memoized rows keep their props; null in
  // selection mode, where a chip click selects the row. Spec: issue #333.
  const chipFilterRef = useRef({ tag: handleSelectTag, folder: handleSelectFolder });
  chipFilterRef.current = { tag: handleSelectTag, folder: handleSelectFolder };
  const chipFilter = useMemo(() => ({
    tag: (tag: string) => void chipFilterRef.current.tag(tag),
    folder: (id: string) => void chipFilterRef.current.folder(id),
  }), []);
  // The units a check-in row prints its numbers in, with a stable identity
  // so the memoized rows re-render only when a unit changes.
  const { weightUnit, waterUnit, caffeineUnit, bloodGlucoseUnit } = userSettings.trackerSettings;
  const checkInUnits = useMemo(() => ({ weightUnit, waterUnit, caffeineUnit, bloodGlucoseUnit }), [weightUnit, waterUnit, caffeineUnit, bloodGlucoseUnit]);
  // The Subfolders switch beside the folder chip, offered only while the open
  // folder has a subfolder to include. Spec: docs/internal/specs/folder-subfolders.md (D3)
  const subfoldersSwitch = useMemo(
    () => (selectedFolder && userSettings.folders.some((f) => f.parentId === selectedFolder)
      ? {
          on: userSettings.includeSubfolders,
          onToggle: () => mutateSettings((prev) => ({ ...prev, includeSubfolders: !prev.includeSubfolders })),
        }
      : null),
    [selectedFolder, userSettings.folders, userSettings.includeSubfolders, mutateSettings],
  );
  // Every folder and tag glyph reads its look from here, deep inside
  // components that never see the settings.
  // Spec: docs/internal/specs/folder-tag-icons.md (section 7)
  // The list's filter lends its color to every note in it (resolveItemColor).
  const colorFilter = useMemo(
    () => ({
      tag: selectedTag,
      folderId: selectedFolder,
      folderIds: selectedFolder ? subtreeIds(userSettings.folders, selectedFolder) : new Set<string>(),
    }),
    [selectedTag, selectedFolder, userSettings.folders],
  );
  const handleCustomIconsChange = useCallback(
    (updater: (prev: UserSettings['customIcons']) => UserSettings['customIcons']) => {
      mutateSettings((prev) => {
        const customIcons = updater(prev.customIcons);
        return customIcons === prev.customIcons ? prev : { ...prev, customIcons };
      });
    },
    [mutateSettings],
  );
  const looks = useMemo(
    () => ({
      styles: userSettings.itemStyles,
      customIcons: userSettings.customIcons,
      onCustomIconsChange: handleCustomIconsChange,
      tintNotes: userSettings.tintNotes,
      noteColorStyle: userSettings.noteColorStyle,
      filter: colorFilter,
      parents: new Map(userSettings.folders.map((f) => [f.id, f.parentId])),
    }),
    [userSettings.itemStyles, userSettings.customIcons, handleCustomIconsChange, userSettings.tintNotes, userSettings.noteColorStyle, colorFilter, userSettings.folders],
  );
  // The open note's background takes its color when the switch is on: its
  // first colored tag, else its folder. A layer over the pane's own surface,
  // never a replacement for it, so the theme still shows through.
  // Spec: docs/internal/specs/folder-tag-icons.md (sections 4.4 and 4.6)
  // An import's tag colors (Google Keep). Pro, like every look, and never
  // over a color the person already picked for that tag.
  const applyImportedTagColors = useCallback(
    (colors: Map<string, string>) => {
      if (!proUnlocked(auth.isPro)) return;
      mutateSettings((prev) => {
        const itemStyles = importTagColors(prev.itemStyles, colors);
        return itemStyles === prev.itemStyles ? prev : { ...prev, itemStyles };
      });
    },
    [auth.isPro, mutateSettings],
  );
  const noteLook = selected
    ? resolveNoteLook(
        selected.id,
        selected.tags,
        selected.folderId,
        userSettings.itemStyles,
        userSettings.tintNotes,
        userSettings.noteColorStyle,
        colorFilter,
      )
    : null;
  const noteTint = noteLook?.style === 'background' ? noteLook.color : null;
  // What the note menu's color row shows: the note's own pick, and the color
  // it would take without one, with where that color comes from.
  const noteColorInfo = useMemo(() => {
    if (!selected) return null;
    const source = userSettings.tintNotes
      ? resolveItemColorSource(selected.tags, selected.folderId, userSettings.itemStyles, colorFilter)
      : null;
    return {
      own: noteOwnColor(userSettings.itemStyles, selected.id),
      inherited: source
        ? {
            color: source.color,
            kind: source.kind,
            name: source.kind === 'folder' ? folderNames.get(source.id) ?? '' : source.id,
          }
        : null,
    };
  }, [selected, userSettings.itemStyles, userSettings.tintNotes, colorFilter, folderNames]);
  const setNoteColor = useCallback(
    (noteId: string, color: NoteOwnColor | null) => {
      mutateSettings((prev) => {
        const itemStyles = setItemLook(prev.itemStyles, noteLookKey(noteId), { color });
        return itemStyles === prev.itemStyles ? prev : { ...prev, itemStyles };
      });
    },
    [mutateSettings],
  );
  const activeFolderName = selectedFolder
    ? selectedFolder === UNFILED_ID
      ? t('shell:folders.unfiled')
      : userSettings.folders.find((f) => f.id === selectedFolder)?.name ?? null
    : null;
  // The title names the open pillar and nothing else. The tag used to take
  // it over, which is why a tag could not compose with a view: two filters
  // cannot share one truncating line. Both now ride the chip row instead.
  const listHeaderLabel =
    view === 'dashboard'
      ? t('shell:tagsRail.dashboard')
      : view === 'home'
      ? t('shell:tagsRail.allItems')
      : view === 'journal'
        ? t('shell:tagsRail.journals')
        : view === 'vault'
          ? t('shell:tagsRail.vault')
          : view === 'starred'
            ? t('shell:tagsRail.pinned')
            : view === 'archive'
              ? t('shell:tagsRail.archive')
              : view === 'calendar'
                ? t('shell:tagsRail.calendar')
                : view === 'drawings'
                  ? t('shell:tagsRail.drawings')
                  : t('shell:tagsRail.notes');

  const tasksList = (
    <TasksList
      selectionMore={buildSelectionMore}
      place={placeScope}
      calendar={datedLists.tasks ? {
        entries: calendarDays,
        onOpen: openCalendarItem,
        onCreate: (day) => void createDatedItem('task', day),
        onEvent: (day) => openQuickAdd({ defaultDay: day }),
        ...calendarExtras,
      } : null}
      onSelectView={handleSelectView}
      hiddenViews={userSettings.hiddenViews}
      importOffer={importOffer}
      onOpenDrawer={() => setDrawerOpen(true)}
      allTasks={scopedAllTasks}
      activeNotes={scopedActiveNotes}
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
      onSetTaskPriority={handleSetTaskPriority}
      alertsUnlocked={proUnlocked(auth.isPro)}
      showPro={!auth.isPro}
      onUpgradeAlerts={() => setShowUpgrade({ trigger: 'alerts' })}
      onOpenTaskSource={handleOpenTaskSource}
      onOpenNoteLink={navigateToNoteByTitle}
      onAddQuickTask={handleAddQuickTask}
      onNew={() => void handleNew()}
      onNewKanban={() => void handleNew(undefined, 'tasks', undefined, undefined, 'kanban')}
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
      onBulkTag={applyBulkTag}
      onBulkMoveToFolder={handleBulkMoveToFolder}
      foldersUnlocked={foldersUnlocked}
      onBulkExport={() => void handleBulkExport()}
      onBulkTrash={requestBulkTrash}
      allTags={tagCounts.tags}
    />
  );

  const filesList = (
    <FilesList
      place={placeScope}
      onSelectView={handleSelectView}
      hiddenViews={userSettings.hiddenViews}
      onOpenDrawer={() => setDrawerOpen(true)}
      fileItems={scopedFileItems}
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
      allTags={tagCounts.tags}
      onBulkTag={applyBulkTag}
    />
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

  // Bookmarks pillar wiring. Creation and editing live inside the list
  // (quick-add bar + in-place expansion); these signals let the "New
  // Bookmark" entry points and the context menu reach them.
  function handleNewBookmark() {
    void handleSelectView('bookmarks');
    setBookmarkFocusSignal((x) => x + 1);
  }

  /** The quick add's "New bookmark: <link>": the same item the Bookmarks
   *  bar adds, filed where the list stands, opened at its name. A link that
   *  is a bookmark already opens that one, as the bar's guard warns. */
  async function handleQuickBookmark(raw: string) {
    const url = normalizeUrl(raw);
    if (!url) return handleNewBookmark();
    const tags = inheritedTags();
    const folderId = inheritedFolderId();
    await handleSelectView('bookmarks');
    const existing = duplicateBookmarkId(bookmarkKeys, url);
    const created = await createNote('', buildLinkBody(url), tags, false, 'link', folderId);
    if (existing) flashToast(t('shell:bookmarks.duplicateHint'));
    await refresh();
    pendingFocus.current = 'title';
    await selectBookmarkForEdit(created.id);
    void runSync();
  }

  /** The tint a side wears while two items are side by side, each its own. */
  function tintOf(n: LocalNote): string {
    const look = resolveNoteLook(n.id, n.tags, n.folderId, userSettings.itemStyles, userSettings.tintNotes, userSettings.noteColorStyle, colorFilter);
    return look?.style === 'background' ? `var(--pn-label-${look.color}-tint)` : 'transparent';
  }
  const ignoreFocus = () => {};

  async function selectBookmarkForEdit(id: string) {
    const previousId = selectedId;
    setSelectedId(id);
    setDrawerOpen(false);
    const discarded = await discardIfEmpty(previousId);
    if (discarded) {
      await refresh();
      void runSync();
    }
  }


  /** New contact: an empty contact note, selected into the editor, which
   *  opens in edit mode because the body is empty. The empty draft is
   *  discarded on the way out by the same rule every empty note follows.
   *
   *  It inherits the folder, the tag and the pin of the list it is created
   *  from, the same three `handleNew` inherits, because a contact that misses
   *  them lands outside the list the user is looking at - and the auto-select
   *  effect then drops the selection, so the editor never opens and the click
   *  reads as doing nothing at all (GitHub #305). All three are read before
   *  the view switch, which is what the Pinned view's New menu needs: it
   *  leaves a starred-only list to get here. */
  function handleNewContact(name = '') {
    const starred = view === 'starred';
    const folderId = inheritedFolderId();
    const tags = inheritedTags();
    // A name typed in the quick add: the title, and the form's first and
    // last name fields, split at the last space.
    const clean = name.trim();
    const cut = clean.lastIndexOf(' ');
    const body = clean
      ? buildContactBody({ ...emptyContact(), first: cut > 0 ? clean.slice(0, cut) : clean, last: cut > 0 ? clean.slice(cut + 1) : '' })
      : '{}';
    void (async () => {
      await handleSelectView('contacts');
      const created = await createNote(clean, body, tags, starred, 'contact', folderId);
      await refresh();
      await selectBookmarkForEdit(created.id);
      void runSync();
    })();
  }

  const contactsList = (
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
      allTags={tagCounts.tags}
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
      onBulkTag={applyBulkTag}
      onBulkMoveToFolder={handleBulkMoveToFolder}
      onBulkExport={() => void handleBulkExport()}
      onBulkTrash={requestBulkTrash}
      onRowContextMenu={(note, e) => openRowMenu(e, buildNoteMenu(note))}
      onContextMenu={openRowMenu}
      onOpenImport={() => setImportExportModal({ open: true, tab: 'import' })}
    />
  );

  const bookmarksList = (
    <BookmarksList
      selectionMore={buildSelectionMore}
      place={placeScope}
      otherSpaceLine={otherSpaceLine}
      bookmarks={displayNotes}
      isNoteLocked={isNoteLocked}
      bookmarkKeys={bookmarkKeys}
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
      allTags={tagCounts.tags}
      foldersUnlocked={foldersUnlocked}
      viewMode={effectiveViewMode}
      onRequestAdd={(url) => {
        void (async () => {
          // Filed and tagged where the bar stands, for the reason handleNewContact
          // carries: a bookmark that misses the active filter is added into a list
          // that does not show it.
          const created = await createNote('', buildLinkBody(url), inheritedTags(), false, 'link', inheritedFolderId());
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
      onBulkTag={applyBulkTag}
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
      onOpenImport={() => setImportExportModal({ open: true, tab: 'import' })}
      focusSignal={bookmarkFocusSignal}
    />
  );

  // This device's card switch (checkInCardSwitch.ts).
  const checkInCardOn = useCheckInCardShown();
  // The check-in card: Journals, and All while Journals is shown there (the
  // one switch is the card's; All follows its Journals row), never over a
  // search, a selection, a tag or folder filter, or Trash.
  // Spec: docs/internal/issues/0439.md (Spec)
  const cardPlace = view === 'journal' || (view === 'home' && isShownInAll(userSettings, 'journal'));
  // A tracker in focus narrows Journals like a tag does, so the cards step aside.
  const listPlain = !search.trim() && !selectionMode && !selectedTag && !selectedFolder && !listFocus;
  const cardsFit = cardPlace && listPlain;
  // The medication card (GitHub #649): under the check-in, on its own switch,
  // only while the medication tracker is on and a medication is set up. The
  // card itself stays away on a day that asks about none. A reminder, not an
  // entry: All shows it even while Journals is hidden from All.
  const medicationPlace = view === 'journal' || view === 'home';
  const medicationCardOn = useMedicationCardShown();
  const medicationSetUp = userSettings.trackerSettings.activeBuiltins.includes('medication')
    && activeMedications(userSettings.medications).length > 0;
  const medicationCard = medicationPlace && listPlain && medicationCardOn && medicationSetUp ? (
    <MedicationCard
      grid={gridMode}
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
  const checkInCard = checkInCardOn && cardsFit ? (
    <CheckInCard
      grid={gridMode}
      notes={checkInCardList}
      entryOn={checkInEntryOn}
      isGated={isNoteLocked}
      settings={userSettings.checkIn}
      onSettingsChange={bind('checkIn').onChange}
      trackerSettings={userSettings.trackerSettings}
      onTrackerSettingsChange={bind('trackerSettings').onChange}
      medications={userSettings.medications}
      medicationCard={!!medicationCard}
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

  // Home: the widgets, the two cards it draws as they are, and what every
  // widget reads. Spec: docs/internal/specs/dashboard.md (sections 5 and 7)
  // Each space can have its own Home; All and Spaces off show the shared
  // one. Spec: docs/internal/specs/dashboard.md (section 7)
  const homeKey = homeKeyFor(userSettings.dashboard, filterSpace);
  const homeWidgets = useMemo(() => dashboardWidgets(userSettings.dashboard, homeKey), [userSettings.dashboard, homeKey]);
  // Home holds no items, so typing in its search field searches All. The
  // field is the same element in both views and keeps its focus.
  useEffect(() => {
    if (view === 'dashboard' && search.trim()) setView('home');
  }, [view, search]);
  const onHome = view === 'dashboard';
  const homePool = useMemo(
    () => listedNotes.filter((n) => (listPrefs.showLocked || n.locked !== 1) && (listPrefs.showProtected || n.pinProtected !== 1)),
    [listedNotes, listPrefs.showLocked, listPrefs.showProtected],
  );
  // The widgets read the notes array, which takes the editor's typing only on
  // a flush: move it in when Home comes up, so a task ticked in the note is gone.
  useEffect(() => {
    if (!onHome) return;
    editorRef.current?.flushPendingSave();
    flushEditingBody();
  }, [onHome, flushEditingBody]);
  const homeHasMedication = onHome && homeWidgets.some((w) => w.k === 'medication');
  const homeCheckIn = onHome && homeWidgets.some((w) => w.k === 'checkIn') ? (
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
      onEvent={(day) => openQuickAdd({ defaultDay: day })}
      {...calendarExtras}
    />
  ) : null;
  /** The targets of one widget kind on Home: the notes, tags or folders shown. */
  function homeTargets(kind: 'note' | 'tag' | 'folder'): Set<string> {
    return new Set(homeWidgets.filter((w) => w.k === kind && w.r).map((w) => w.r!));
  }
  /** "Show on Home" from a menu: a widget for the target at the start, or
   *  every widget of it removed. Spec: docs/internal/specs/dashboard.md (section 6) */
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

  /** Append a task to Quick Tasks from Home without navigating away from Home. */
  async function handleHomeQuickTask(text: string): Promise<boolean> {
    editorRef.current?.flushPendingSave();
    const formatted = await formatQuickTask(text);
    const id = await appendQuickTask(formatted, listedNotes, isNoteLocked, spaceFolderForNew);
    if (!id) return false;
    await refresh();
    if (id === selectedId) setEditorRevision((r) => r + 1);
    scheduleSync();
    return true;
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
    const title = journalTitle(
      date,
      userSettings.journalTitleFormat,
      userSettings.journalTitleSuffix,
      activeLocale(),
      userSettings.journalTitlePattern,
    );
    const created = await createNote(title, '', undefined, undefined, 'journal', spaceFolderForNew());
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
      const formatted = await formatQuickTask(clean);
      const id = await appendQuickTask(formatted, listedNotes, isNoteLocked, spaceFolderForNew);
      if (!id) return null;
      await refresh();
      if (id === selectedId) setEditorRevision((r) => r + 1);
      scheduleSync();
      return { id, title: 'Quick Tasks' };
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
    const created = await createNote(title, body, [], false, 'note', spaceFolderForNew());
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
      const line = `[${meta.name}|${formatFileSize(meta.size)}|${meta.mime}](pn:file/${uuid})`;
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
        const created = await createNote(title, `${line}\n`, [], false, 'note', spaceFolderForNew());
        targetId = created.id;
        targetTitle = deriveDisplayTitle(created, false);
      }
      await refresh();
      if (targetId === selectedId) setEditorRevision((r) => r + 1);
      scheduleSync();
      void uploaded.then(() => { void refreshStorage(); }).catch(() => {});
      return { id: targetId, title: targetTitle };
    } catch {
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
    tasksOf: extractAllTasks,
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
      const n = homePool.find((x) => x.id === task.noteId);
      if (!n) return;
      if (n.locked === 1) {
        flashToast(t('shell:dashboard.taskReadOnly'));
        return;
      }
      // The widget's lines come from the notes array, which lags the editor:
      // find the line again in the body the editor holds.
      return handleToggleTask(relocateTask(task, withFreshestBody(n)) ?? task, checked);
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
    openTag: (tag) => void handleSelectTag(tag),
    openFolder: (id) => void handleSelectFolder(id),
    openStats: () => setShowStats(true),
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
    medications: userSettings.medications,
    factors: userSettings.factors,
    notesCreated: userSettings.notesCreated,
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
              ownHome={filterSpace ? {
                space: filterSpace,
                on: hasOwnHome(userSettings.dashboard, filterSpace),
                set: (list) => mutateSettings((prev) => ({
                  ...prev,
                  dashboard: list ? writeDashboardSetting(prev.dashboard, list, filterSpace) : clearOwnHome(prev.dashboard, filterSpace),
                })),
              } : undefined}
            />
          </Suspense>
        </DashboardEnvContext.Provider>
      </SwipeRowActionsContext.Provider>
    ),
  } : undefined;

  // Close any open swiped row when switching views, opening an item, or entering selection mode.
  useEffect(() => {
    closeOpenSwipeRow();
  }, [selectionMode, view, selectedId]);

  const pullToSyncTarget = useMemo(() => ({
    available: auth.status === 'authenticated' && !isDemoMode() && !auth.localOnly && !syncPaused,
    run: async () => {
      await runSync();
      refreshStorage();
    },
  }), [auth.status, auth.localOnly, syncPaused, runSync, refreshStorage]);

  const swipeDepsRef = useRef({
    t,
    buildNoteMenu,
    openMenu: ctxMenu.open,
    handleToggleArchive,
    requestTrash,
    handleRestore,
    setDeleteConfirm,
    isNoteLocked,
  });
  swipeDepsRef.current = {
    t,
    buildNoteMenu,
    openMenu: ctxMenu.open,
    handleToggleArchive,
    requestTrash,
    handleRestore,
    setDeleteConfirm,
    isNoteLocked,
  };
  const swipeActionsForNote = useCallback((note: LocalNote): SwipeRowAction[] => {
    const d = swipeDepsRef.current;
    const openMore = (btn: HTMLElement) => {
      const rect = btn.getBoundingClientRect();
      const rtl = document.documentElement.dir === 'rtl';
      d.openMenu(
        {
          clientX: rtl ? rect.left : rect.right,
          clientY: rect.bottom + 4,
          preventDefault() {},
          stopPropagation() {},
        },
        d.buildNoteMenu(note, { alone: true }),
        false,
        undefined,
        true,
      );
    };
    const more: SwipeRowAction = {
      key: 'more',
      label: d.t('shell:selectionToolbar.more'),
      icon: <DotsThree />,
      tone: 'neutral',
      onTrigger: openMore,
    };
    if (note.trashed === 1) {
      return [
        more,
        {
          key: 'restore',
          label: d.t('shell:contextMenu.restore'),
          shortLabel: d.t('shell:contextMenu.restore'),
          icon: <ArrowCounterClockwise />,
          tone: 'accent',
          onTrigger: () => void d.handleRestore(note.id),
        },
        {
          key: 'delete-forever',
          label: d.t('shell:contextMenu.deleteForever'),
          shortLabel: d.t('common:actions.delete'),
          icon: <Trash />,
          tone: 'danger',
          onTrigger: () => d.setDeleteConfirm({ id: note.id, title: deriveDisplayTitle(note, d.isNoteLocked(note)) }),
        },
      ];
    }
    const archiveLabel = note.archived === 1
      ? d.t('shell:contextMenu.unarchive')
      : d.t('shell:contextMenu.archive');
    return [
      more,
      {
        key: 'archive',
        label: archiveLabel,
        shortLabel: archiveLabel,
        icon: note.archived === 1 ? <BoxArrowUp /> : <BoxArrowDown />,
        tone: 'accent',
        onTrigger: () => void d.handleToggleArchive(note.id, note.archived !== 1),
      },
      {
        key: 'delete',
        label: d.t('common:actions.delete'),
        shortLabel: d.t('common:actions.delete'),
        icon: <Trash />,
        tone: 'danger',
        onTrigger: () => d.requestTrash([note.id]),
      },
    ];
  }, []);

  // Shared "New" type picker (#190, #956): feeds All, Pinned and Home's tap
  // menu AND the phone bottom bar's touch long-press on every category. When
  // invoked from a single-type category (Contacts, Vault, Tasks, ...) into a
  // different type, switch to the target pillar first so the mobile auto-select
  // effect keeps the new item open instead of clearing a selection outside the
  // current list. All, Pinned and Home show every type and stay put.
  // Order MUST match the sidebar pillar nav (TagsRail.tsx) and the right-click
  // menu (contextMenus.tsx buildGlobalMenu): Note, Task, Kanban board, Drawing,
  // Login, File, Journal, Event, Contact, Bookmark.
  // Spec: docs/internal/design/ui-patterns.md section 45 (New-menu order invariant)
  const createFromAllMenu = (target: View, vaultType?: 'login' | 'card' | 'ssh-key', template?: 'kanban') => {
    const staysInView = view === 'home' || view === 'starred' || view === 'dashboard' || view === target;
    if (!staysInView && !shutViews.has(target)) void handleSelectView(target);
    void handleNew(vaultType, target, undefined, view === 'starred', template);
  };
  const openQuickAddHere = () => openQuickAdd(view === 'calendar' ? { defaultDay: calendar.focus } : {});
  const allNewOptions: NewMenuOption[] = [
    // Quick add heads the menu: one line that reads a day and a time.
    { key: 'quickAdd', label: t('shell:quickAdd.label'), icon: <CalendarPlus />, onSelect: openQuickAddHere, keys: keyText('quickAdd') },
    { key: 'note', label: t('newMenu.note'), icon: <NEW_GLYPHS.note />, onSelect: () => createFromAllMenu('all'), keys: keyText('newNote') },
    { key: 'task', label: t('newMenu.task'), icon: <NEW_GLYPHS.task />, onSelect: () => createFromAllMenu('tasks') },
    { key: 'kanban', label: t('newMenu.kanban'), icon: <NEW_GLYPHS.kanban />, onSelect: () => createFromAllMenu('tasks', undefined, 'kanban') },
    { key: 'drawing', label: t('newMenu.drawing'), icon: <NEW_GLYPHS.drawing />, onSelect: () => createFromAllMenu('drawings') },
    { key: 'login', label: t('newMenu.login'), icon: <NEW_GLYPHS.login />, onSelect: () => createFromAllMenu('vault', 'login') },
    {
      key: 'file',
      label: t('shell:fileTypes.file'),
      icon: <NEW_GLYPHS.file />,
      onSelect: () => {
        void handleSelectView('files');
        filesUploadRef.current?.click();
      },
    },
    { key: 'journal', label: t('newMenu.journal'), icon: <NEW_GLYPHS.journal />, onSelect: () => createFromAllMenu('journal') },
    // An event is made in the quick add, which shows what it can read.
    { key: 'event', label: t('newMenu.event'), icon: <NEW_GLYPHS.event />, onSelect: openQuickAddHere },
    { key: 'contact', label: t('newMenu.contact'), icon: <NEW_GLYPHS.contact />, onSelect: () => handleNewContact() },
    { key: 'bookmark', label: t('newMenu.bookmark'), icon: <NEW_GLYPHS.bookmark />, onSelect: handleNewBookmark },
    { key: 'clipPage', label: t('newMenu.clipPage'), icon: <NEW_GLYPHS.clip />, onSelect: () => clipper.openClipWindow() },
    { key: 'generator', label: t('vaultNew.generator'), icon: <NEW_GLYPHS.generator />, onSelect: () => setShowGenerator(true) },
  ];
  // New lives in the sidebar wherever a sidebar is on screen: from lg up,
  // outside zen. On a phone it lives in the bottom bar; in between it stays
  // in the list header. Spec: docs/internal/design/ui-patterns.md section 215
  const sideNew = !hasPhoneBar && !isMobile && !chromeHidden ? (sidebarCollapsed ? 'rail' as const : 'wide' as const) : null;
  const newButtonDock = { docked: hasPhoneBar, slot: hasPhoneBar ? newSlot : sideNew ? sideNewSlot : null, side: sideNew, allOptions: allNewOptions };
  // The sidebar's own New, drawn in place while the open view sends none over.
  const sideNewDock = { docked: false, slot: null, side: sideNew, inPlace: true, allOptions: allNewOptions };

  const notesList = (
    <NotesList
      selectionMore={buildSelectionMore}
      place={placeScope}
      dashboard={dashboardPane}
      checkInCard={<>{checkInCard}{medicationCard}</>}
      today={{ checkIn: !!checkInCard, medication: !!medicationCard, notes: checkInCardList, isGated: isNoteLocked, medications: userSettings.medications }}
      onRestoredCopy={(id) => {
        void (async () => {
          const fresh = (await refresh()).find((n) => n.id === id);
          if (fresh) revealNote(fresh, { openBookmark: false });
          void runSync();
        })();
      }}
      checkInCardToggle={cardPlace ? {
        checked: checkInCardOn,
        onChange: setCheckInCardShown,
      } : undefined}
      medicationCardToggle={medicationPlace && medicationSetUp ? {
        checked: medicationCardOn,
        onChange: setMedicationCardShown,
      } : undefined}
      checkInToggle={checkInIds.size > 0 && !listFocus ? {
        on: showTextless,
        onChange: (on: boolean) => mutateSettings((prev) => ({ ...prev, checkIn: { ...prev.checkIn, showTextless: on } })),
      } : undefined}
      hiddenCheckIns={hiddenCheckInCount}
      hiddenInAll={hiddenInAllCount}
      otherSpaceLine={otherSpaceLine}
      journalMoods={journalMoods}
      onOpenStats={() => openStatistics(listFocus?.id)}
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
      onBulkTag={applyBulkTag}
      onBulkMoveToFolder={handleBulkMoveToFolder}
      foldersUnlocked={foldersUnlocked}
      onBulkExport={() => void handleBulkExport()}
      onBulkTrash={requestBulkTrash}
      onBulkRestore={() => void handleBulkRestore()}
      onBulkDeleteForever={requestBulkDelete}
      allTags={tagCounts.tags}
      onRowClick={handleRowClick}
      onContextMenu={openRowMenu}
      onOpenMenu={ctxMenu.open}
      buildNoteMenu={buildNoteMenu}
      onLongPressStart={beginLongPress}
      onLongPressEnd={cancelLongPress}
      isNoteLocked={isNoteLocked}
      onNew={(vaultType, overrideView, template) => void handleNew(vaultType, overrideView, undefined, view === 'starred', template)}
      onQuickAdd={openQuickAddHere}
      onOpenImport={() => setImportExportModal({ open: true, tab: 'import' })}
      onOpenGenerator={() => setShowGenerator(true)}
      onBackfillDate={(d) => void handleBackfillDate(d)}
      calendarDays={calendarDays}
      datedLists={datedLists}
      onOpenCalendarItem={openCalendarItem}
      calendarExtras={calendarExtras}
      calendarBody={view === 'calendar' ? (
        <Suspense fallback={<div className="flex-1" />}>
          <CalendarAgendaLazy
            index={calendarDays}
            onOpen={openCalendarItem}
            onItemMenu={calendarItemMenu}
            selection={{ mode: selectionMode, ids: selectedIds, toggle: toggleSelected, range: rangeSelect, longPress: beginLongPress, longPressEnd: cancelLongPress }}
            search={search}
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
      onNewEvent={(day) => openQuickAdd({ defaultDay: day })}
      onEmptyTrash={handleEmptyTrash}
      trashedNotesLength={trashedNotes.length}
      vaultFilter={vaultFilter}
      vaultCounts={vaultCounts}
      onVaultFilterChange={setVaultFilter}
      quotaUsedBytes={viewQuota ? displayStorageUsedBytes : undefined}
      quotaMaxBytes={viewQuota?.maxTotalBytes}
      onOpenStorage={openStorageUsage}
      onRefreshStorage={refreshStorage}
      autoDeleteTrashDays={userSettings.autoDeleteTrashDays}
      onAutoDeleteTrashDaysChange={bind('autoDeleteTrashDays').onChange}
    />
  );

  return (
    <CommandPaletteContext.Provider value={paletteContext}>
    <LooksContext.Provider value={looks}>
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
      // Spec: docs/internal/design/ui-patterns.md section 54 (the safe-area inset lives on the root, not per pane)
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
      // value. Spec: docs/internal/design-decisions.md (pane resize clamps)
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
        // in new tab, Copy link). Spec: docs/internal/backlog.md #74 (named 'Strategy B - Partial' in the approved menu design).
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
          active banner. Spec: docs/internal/design/patterns/221-230.md (section 222) */}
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
          storageConfigured={isStorageConfigured()}
          onManageStorage={() => { setSettingsCategory('storage'); setShowSettings(true); }}
          onDismiss={() => { setQuotaExceeded(false); setQuotaExceededSince(null); }}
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
          wait of its own. Spec: docs/internal/plans/crypto-payments.md (11b) */}
      <CryptoPaymentBanner pubkey={auth.pubkey} isPro={!!auth.isPro} onPaid={() => void refreshProStatus()} />

      {/* The browser could not wrap the phrase, so this tab holds it in memory
          only (#844). Spec: docs/internal/plans/phrase-lock-hardening.md (1.2 C) */}
      <PhraseNotSavedBanner />

      {/* A custodial account's phrase went to another sign-in. Spec:
          docs/internal/plans/custodial-release-hardening.md (13.1) */}
      <ReleaseNoticeBanner onOpenDevices={openDevices} />

      {/* A new sign-in asks for the phrase and waits for this device's answer.
          Spec: docs/internal/plans/custodial-release-hardening.md (13.2) */}
      <ReleaseApprovalBanner />

      {/* An unlock removed a browser presence gate beside the PIN wrap (#842).
          Spec: docs/internal/plans/phrase-lock-hardening.md (2.2 B) */}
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
          Spec: docs/contrib/gotchas.md (a wildcard MIME accept is a dead filter
          in WebKit) */}
      <input
        ref={filesUploadRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleFilesSelected}
      />

      <div className="flex flex-1 min-h-0">
        {/* Tags rail - visible lg+ only. Hidden in zen mode or when
            sidebarCollapsed is true; in the collapsed case a slim expand
            handle appears flush against the left edge so the rail is
            one click away. Width picks the RESTING state (collapsed in
            the lg-xl band, expanded at xl+, see xlScreen), but the
            collapse handle renders at every lg+ width - width chooses
            the default, never the capability.
            Spec: docs/internal/design/ui-patterns.md section 40 (canonical breakpoints) */}
        {!chromeHidden && !sidebarCollapsed && (
          // Width formulas live in the --pn-sidebar-render vars on the root
          // div; the dock variant tightens the cap in docked-grid so the
          // grid keeps its floor. Spec: docs/internal/design-decisions.md (pane resize clamps)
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
                    onSelectDir={(dir) => { setMarkdownDirFilter(dir); onPick(); }}
                    selectedTag={markdownTagFilter}
                    onSelectTag={(tag) => { setMarkdownTagFilter(tag); onPick(); }}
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
        {!listHidden && (!chromeHidden || !paneOccupied) && (!notesListCollapsed || (gridMode && !paneOccupied)) && (
          <aside
            // Swipe-right anywhere in this pane opens the mobile drawer
            // (the useEdgeSwipe eligibility guard keys off this attribute).
            data-drawer-swipe
            data-pane="list"
            data-selection-mode={selectionMode ? '' : undefined}
            // Middle-click and Alt-click on any row or tile open it as a tab.
            // Cmd-click stays the multi-select gesture it already is.
            // Spec: docs/internal/specs/note-tabs.md (section 2)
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
            // Spec: docs/internal/design-decisions.md (pane resize clamps)
            className={`pn-list-panel select-none ${
              gridMode
                ? `${paneOccupied ? 'hidden min-[1400px]:flex min-[1400px]:min-w-[var(--pn-grid-min)]' : tabsPane ? `flex min-[1400px]:min-w-[var(--pn-grid-min)]${notesListCollapsed ? ' min-[1400px]:hidden' : ''}` : 'flex'} flex-1 min-w-0 flex-col bg-surface-1`
                : `${paneOccupied ? 'hidden md:flex' : 'flex'} w-full md:w-[var(--pn-list-render)] flex-col shrink-0 bg-surface-1`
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
          ref={setEditorAreaEl}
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
              the list's edge reads as a pane that does not line up.
              Spec: docs/internal/specs/note-color-style.md (decision N6) */}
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
                onClose={() => setMarkdownFile(null)}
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
              // Spec: docs/internal/specs/markdown-folder.md (section 11)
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
                onOpen={openCalendarItem}
                onItemMenu={calendarItemMenu}
                onDayMenu={calendarDayMenu}
                onAdd={(day, time, timeEnd) => openQuickAdd({ defaultDay: day, ...(time ? { time } : {}), ...(timeEnd ? { timeEnd } : {}) })}
                onMove={(m) => calendarActions.edit(m.id, m.occurrence, { shiftDays: m.days, ...(m.time ? { time: m.time } : {}) })}
                onResize={(id, occurrence, end) => calendarActions.edit(id, occurrence, { end })}
                onDropItems={(ids, day, time) => void calendarActions.scheduleItems(liveItemIds(ids, liveNotes), day, time)}
                weekNumbers={userSettings.calendar.weekNumbers}
                firstHour={Number(userSettings.calendar.hourStart.slice(0, 2))}
                onMenu={isMobile && notesListCollapsed ? () => setDrawerOpen(true) : undefined}
                agenda={tabsShown ? { open: !notesListCollapsed, toggle: toggleCalendarAgenda } : undefined}
                onImport={() => setImportExportModal({ open: true, tab: 'import' })}
                onSettings={openCalendarSettings}
                trackers={calendarTrackersProp}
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
                a second side and closing one never remount an editor.
                Spec: docs/internal/specs/side-by-side-notes.md */}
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
                  handleCloseEditor={handleCloseEditor}
                  focused={paired ? focused : undefined}
                  onCloseSide={paired ? () => closeSide(at) : undefined}
                  handleHistory={handleHistory}
                  handleBurnShare={gatedExports.handleBurnShare}
                  showShareMenu={focused && showShareMenu}
                  setShowShareMenu={setShowShareMenu}
                  exportSingleMarkdown={gatedExports.exportSingleMarkdown}
                  exportSingleHtml={gatedExports.exportSingleHtml}
                  printNote={gatedExports.printNote}
                  exportDrawing={gatedExports.exportDrawing}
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
                    footerVisible: footerVisible && !barAway,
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
                    // Browser-style Back / Forward through opened items (#968).
                    canGoBack: canHistoryBack,
                    canGoForward: canHistoryForward,
                    onHistoryStep: historyStep,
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
          lg the stats go entirely.
          Spec: docs/internal/design/ui-patterns.md section 40 (canonical breakpoints) */}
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
            onEvent: (day: string) => openQuickAdd({ defaultDay: day }),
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
          reports a real inset and still clears the home indicator.
          Spec: docs/internal/design/ui-patterns.md section 40 (canonical breakpoints) */}
      {footerVisible && (
        // The bar collapses its row rather than sliding over the note, so the
        // text below it gains the space; useBarAway keeps that from moving the
        // text. Clipped only while it can leave: on a list the New menu opens
        // upward out of it. The clip cuts the bottom and the sides only, so
        // the bar can still slide down out of its row while the tips of its
        // buttons open upward over the note; overflow-hidden cut every tip
        // away and left a sliver of the sync status tip.
        <div
          ref={phoneBarRef}
          inert={barAway}
          className={`shrink-0 ${barHideable ? `grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none ${barAway ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]'}` : ''}`}
        >
        <div className={barHideable ? 'min-h-0 [clip-path:inset(-100vh_0_0_0)]' : 'contents'}>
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
            onEvent: (day: string) => openQuickAdd({ defaultDay: day }),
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
          full-screen tile grid. Spec: docs/internal/specs/note-tabs.md (section 9) */}
      <FolderNamesContext.Provider value={folderNames}>
        <CheckInUnitsContext.Provider value={checkInUnits}>
          <MobileTabsSheet
            open={mobileTabsOpen && !tabsShown}
            tabs={spaceTabs.tabs}
            activeId={selectedId}
            pinnedIds={openTabs.pinnedIds}
            listPrefs={listPrefs}
            isNoteLocked={isNoteLocked}
            onActivate={showTab}
            onCloseTab={closeTab}
            onCloseAll={closeAllTabs}
            onTogglePin={(id) => openTabs.setPinned(id, !openTabs.pinnedIds.has(id))}
            onNewTab={() => void handleNewTab()}
            onFindNote={() => {
              setQuickSwitcherInTab(true);
              setQuickSwitcherQuery('');
            }}
            onClose={() => setMobileTabsOpen(false)}
          />
        </CheckInUnitsContext.Provider>
      </FolderNamesContext.Provider>

      {/* Mobile drawer - contains tags rail only (notes list is native md+).
          MobileDrawer owns the slide animation, Escape, backdrop tap, and
          swipe-left-to-close; edge-swipe-to-open is wired above. */}
      <MobileDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)}>
        {tagsRail}
      </MobileDrawer>

      <ContextMenu state={ctxMenu.state} onClose={ctxMenu.close} />
      {/* Live width readout while dragging a pane strip; positioned and
          filled imperatively by usePaneResize so drags never re-render. */}
      <div ref={dragBadgeRef} className="pn-drag-badge" aria-hidden="true" />

      {showSettings && (
        <SettingsShell
          key={settingsLanding}
          onClose={() => setShowSettings(false)}
          solo={settingsSolo}
          initialCategory={settingsCategory}
          initialSetting={settingsRow}
          defaultCategory="stats"
          footer={
            <Button
              icon={iconSignOut()}
              className="w-full justify-center"
              onClick={() => { setShowSettings(false); handleSignOutClick(); }}
            >
              {t('settings:account.signOut')}
            </Button>
          }
          categories={buildSettingsCategories({
            t,
            notes,
            // Find duplicates' Open both: open both as tabs on every width.
            openNotesFromSettings: (ids) => openInTab(ids),
            allNotes,
            isNoteLocked,
            userSettings,
            mutateSettings,
            onEditorModeChange: handleEditorModeChange,
            viewMode,
            onViewModeChange: setViewMode,
            onToggleHiddenView: handleToggleHiddenView,
            auth,
            settingsAutoVerify,
            settingsSecurityReason,
            onOpenNote: openNoteById,
            setShowSettings,
            setShowUpgrade,
            setImportToast,
            handleSignOutClick,
            mergeImportedFolders,
            importTarget,
            createImportFolder,
            undoImportedFolders,
            mergeRestoredSettings,
            exportSettingsBackup,
            restoreSettingsBackup,
            applyImportedTagColors,
            ...gatedExportAll,
            exportEncryptedBackup: freshEncryptedBackup,
            exportEncryptedFullBackup: freshEncryptedFullBackup,
            decryptFullBackup,
            importEncryptedBackup,
            imageStoreRef,
            attachmentStoreRef,
            refresh,
            runSync,
            saveWeekReflection,
            statsTracker,
            onShowTrackerEntries: showTrackerEntries,
            onShowTrackerInCalendar: showTrackerInCalendar,
            openThemeBuilder,
            formatBarBoard,
            calendarFeeds: feedsControl,
            storageLimitBytes: viewQuota?.maxTotalBytes,
            vaultStorage,
            displayStorageUsedBytes,
            ownFilesHere,
            ownNotesHere,
            storageReport: viewQuota
              ? { serverNotesBytes: viewQuota.totalBytes, serverFilesBytes: viewQuota.imageBytes, localBytes: vaultStorage.totalBytes }
              : undefined,
            onResolveStorageImageSizes: () => setStorageSizeScanTick((n) => n + 1),
            onOpenTrashFromSettings: () => { setShowSettings(false); setView('trash'); },
            onOpenFilesFromSettings: () => { setShowSettings(false); setView('files'); },
            supabase,
            onRefreshStorage: () => { void refreshStorage(); },
            updateAvailable,
            unsyncedLocal,
            preselectHealthMetric,
            onConsumePreselectHealthMetric: () => setPreselectHealthMetric(undefined),
            healthSyncActions,
            bridgeState: {
              status: bridgeStatus,
              error: bridgeError,
              activityTick: bridgeActivityTick,
              syncListener: (opts) => bridgeControllerRef.current?.syncListener(opts) ?? Promise.resolve(),
            },
          })}
        />
      )}

      <MediaOverlays
        getPickerItems={picturesInFiles}
        isPro={auth.isPro}
        onOpenUpgrade={(trigger) => setShowUpgrade({ trigger })}
        onNotify={(message) => {
          setImportToast(message);
          window.setTimeout(() => setImportToast(null), 4000);
        }}
        onSaveNewFile={async (file) => {
          const store = attachmentStoreRef.current;
          if (!store) return { ok: false, error: t('media:pdfEdit.saveFailed') };
          const v = validateAttachment(
            file,
            proUnlocked(auth.isPro),
            (viewQuota?.maxTotalBytes ?? 0) > PRO_BASE_STORAGE_BYTES,
          );
          if (!v.ok) return { ok: false, error: v.error };
          try {
            const { uuid, meta, uploaded } = await store.uploadAttachment(file);
            const line = `[${meta.name}|${formatFileSize(meta.size)}|${meta.mime}](pn:file/${uuid})`;
            const note = await createNote(meta.name, line, [], undefined, 'file', spaceFolderForNew());
            await refresh();
            void runSync();
            setSelectedId(note.id);
            void uploaded.then(() => refreshStorage()).catch(() => {});
            return { ok: true };
          } catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : t('media:pdfEdit.saveFailed') };
          }
        }}
      />
      {/* The sheets of Text in pictures, Translate notes and Voice to text,
          opened from a note's doors. Spec: docs/internal/plans/plugins.md (section 6) */}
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
        />
      )}

      {showStats && (
        <StatsModal
          notes={notes}
          isNoteLocked={isNoteLocked}
          // Deleted medications included on purpose: their log entries
          // already count toward adherence, and without the template
          // nothing can resolve the id back into a name.
          medications={userSettings.medications}
          notesCreated={userSettings.notesCreated}
          firstSeenAt={userSettings.firstSeenAt}
          trackerSettings={userSettings.trackerSettings}
          factors={userSettings.factors}
          isPro={auth.isPro}
          onOpenUpgrade={() => { setShowStats(false); setShowUpgrade({ trigger: null }); }}
          onClose={() => setShowStats(false)}
          onShowEntries={showTrackerEntries}
          onShowInCalendar={showTrackerInCalendar}
          {...weekReflectionFor(notes, isNoteLocked, (text) => void saveWeekReflection(text))}
        />
      )}
      {showGraph && (
        <CheckInUnitsContext.Provider value={checkInUnits}>
        <GraphModal
          notes={graphNotes}
          linkIndex={linkIndex}
          isNoteLocked={graphIsNoteLocked}
          itemStyles={userSettings.itemStyles}
          folders={userSettings.folders}
          relatedIndexVersion={relatedIndexVersion}
          linkSuggestions={userSettings.linkSuggestions}
          dismissedSuggestions={userSettings.dismissedSuggestions}
          graphViews={userSettings.graphViews}
          onGraphViewsChange={(updater) =>
            mutateSettings((prev) => {
              const graphViews = updater(prev.graphViews);
              return graphViews === prev.graphViews ? prev : { ...prev, graphViews };
            })
          }
          initialLens={showGraph.lens}
          initialFocusId={showGraph.focusId}
          initialRequestTick={showGraph.tick}
          spacesEnabled={spacesOn}
          activeSpace={spacesOn ? storedSpace : 'all'}
          isPro={auth.isPro}
          canNewTab
          canSideBySide={sideRoom ? offersSideBySide : undefined}
          onOpenPlacesUpgrade={() => setShowUpgrade({ trigger: 'graph' })}
          onAddTag={(noteId) => setTagPickerFor([noteId])}
          onOpenNote={(noteId, opts) => {
            if (!opts?.keepOpen) setShowGraph(null);
            if (opts?.sideBySide && sideRoom && offersSideBySide(noteId)) { openSideBySide(noteId); return; }
            if (opts?.newTab) { openInTab([noteId]); return; }
            openNoteById(noteId);
          }}
          onLinkNotes={async (sourceId, targetId, suggested) => {
            const [
              { addItemNoteLink, canStoreNoteLinks, insertEditorFootnoteNoteLink },
              { isEligibleGraphItem },
            ] = await Promise.all([import('./noteLinkEdit'), import('./graph/graphModel')]);
            const freshNotes = latestNotesRef.current;
            const source = freshNotes.find((n) => n.id === sourceId);
            const target = freshNotes.find((n) => n.id === targetId);
            if (!source || !target) return false;
            if (!isEligibleGraphItem(source, isNoteLocked) || !isEligibleGraphItem(target, isNoteLocked)) return false;
            if (!canStoreNoteLinks(source.type) || source.locked === 1) return false;
            const targetName = noteLinkName(target, isNoteLocked(target));
            if (!targetName) return false;
            if (linkIndex.outgoing.get(source.id)?.ids.includes(target.id)) return false;
            const openPaneEditor =
              source.id === selectedId
                ? editorRef.current
                : source.id === sideNoteId
                  ? sideEditorRef.current
                  : null;
            const currentBody = withFreshestBody(source).body;
            const nextBody = addItemNoteLink(
              { type: source.type, body: currentBody },
              targetName,
              Boolean(suggested),
            );
            if (nextBody === null) return false;
            if (!hasStructuredBody(source.type)) {
              const liveEditor = !isEditorStale(source.id) ? openPaneEditor?.getEditor() : null;
              if (
                liveEditor &&
                insertEditorFootnoteNoteLink(liveEditor, targetName, {
                  suggested: Boolean(suggested),
                  focus: false,
                })
              ) {
                openPaneEditor?.flushPendingSave();
                flushEditingBody();
                return true;
              }
            }
            // Keep editingBodyRef populated until after the liveEditor branch above so
            // handleBodyChange sees prevBody === known, then flush before direct Dexie write.
            flushEditingBody();
            const written = await updateNote(source.id, { body: nextBody });
            if (!written) return false;
            if (!hasStructuredBody(source.type)) {
              if (openPaneEditor && !isEditorStale(source.id) && openPaneEditor.replaceBody(nextBody)) {
                resetEditorBody(source.id, nextBody);
              } else {
                editingBodyRef.current.delete(source.id);
                if (source.id === selectedId) setEditorRevision((r) => r + 1);
                else if (source.id === sideNoteId) {
                  if (focusAt === 'left') bumpRight();
                  else bumpLeft();
                }
              }
            }
            await refresh();
            scheduleSync();
            return true;
          }}
          onUnlinkNotes={async (sourceId, targetId) => {
            const [
              { canStoreNoteLinks, removeItemNoteLink },
              { isEligibleGraphItem },
            ] = await Promise.all([import('./noteLinkEdit'), import('./graph/graphModel')]);
            const freshNotes = latestNotesRef.current;
            const source = freshNotes.find((n) => n.id === sourceId);
            const target = freshNotes.find((n) => n.id === targetId);
            if (!source || !target) return false;
            if (!isEligibleGraphItem(source, isNoteLocked) || !isEligibleGraphItem(target, isNoteLocked)) return false;
            if (!canStoreNoteLinks(source.type) || source.locked === 1) return false;
            const targetName = noteLinkName(target, isNoteLocked(target));
            if (!targetName) return false;
            const openPaneEditor =
              source.id === selectedId
                ? editorRef.current
                : source.id === sideNoteId
                  ? sideEditorRef.current
                  : null;
            const currentBody = withFreshestBody(source).body;
            const nextBody = removeItemNoteLink({ type: source.type, body: currentBody }, targetName);
            if (nextBody === null) return false;
            flushEditingBody();
            const written = await updateNote(source.id, { body: nextBody });
            if (!written) return false;
            if (!hasStructuredBody(source.type)) {
              if (openPaneEditor && !isEditorStale(source.id) && openPaneEditor.replaceBody(nextBody)) {
                resetEditorBody(source.id, nextBody);
              } else {
                editingBodyRef.current.delete(source.id);
                if (source.id === selectedId) setEditorRevision((r) => r + 1);
                else if (source.id === sideNoteId) {
                  if (focusAt === 'left') bumpRight();
                  else bumpLeft();
                }
              }
            }
            await refresh();
            scheduleSync();
            return true;
          }}
          onCreateMissingNote={async (title, opts) => {
            const named = title.trim();
            if (!noteLinkKey(named)) return;
            if (!opts?.keepOpen) setShowGraph(null);
            // A target behind a shut section or a locked untitled bookmark
            // lands in missing links; open its gate instead of creating a
            // second item of that title. Spec: docs/internal/specs/section-lock.md (section 5)
            const matches = resolveNoteLinkMatches(liveNotes, named, noteLinkName);
            if (matches.length === 1) {
              revealNote(matches[0]!);
              return;
            }
            if (matches.length > 1) {
              setWikiLinkAmbiguous({ title: named, heading: null });
              return;
            }
            const behind = shutViews.size
              ? shutSectionOfLink(resolveNoteLinkMatches(allLiveNotes, named, noteLinkName), shutViews)
              : undefined;
            if (behind) {
              await handleSelectView(behind);
              return;
            }
            await createNoteFromWikiLink(named);
          }}
          onDismissSuggestion={(sourceId, targetId) => {
            mutateSettings((prev) => ({
              ...prev,
              dismissedSuggestions: setPairHidden(prev.dismissedSuggestions, suggestionPairKey(sourceId, targetId), true),
            }));
          }}
          onUndismissSuggestion={(sourceId, targetId) => {
            mutateSettings((prev) => ({
              ...prev,
              dismissedSuggestions: setPairHidden(prev.dismissedSuggestions, suggestionPairKey(sourceId, targetId), false),
            }));
          }}
          onSetItemLocation={(noteId, location) => handleTrackersPatch(noteId, { [LOCATION_KEY]: location } as JournalTrackerData)}
          onClose={() => setShowGraph(null)}
        />
        </CheckInUnitsContext.Provider>
      )}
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
      {uploadEntries && (
        <UploadProgressModal
          entries={uploadEntries}
          isPro={auth.isPro ?? false}
          hasStorageSub={(viewQuota?.maxTotalBytes ?? 0) > PRO_BASE_STORAGE_BYTES}
          onOpenUpgrade={() => { setUploadEntries(null); setShowUpgrade({ trigger: 'fileSize' }); }}
          onManageStorage={() => { setUploadEntries(null); setSettingsCategory('storage'); setShowSettings(true); }}
          onClose={() => setUploadEntries(null)}
        />
      )}
      {/* After the upload window, so the question is on top of it. */}
      {shareAsk && (
        <Suspense fallback={null}>
          <ShareApprovalModalLazy
            items={shareAsk.items}
            taskLists={shareTaskListOptions}
            folders={shareFolderOptions}
            allTags={tagCounts.tags}
            foldersUnlocked={foldersUnlocked}
            onOpenFoldersUpgrade={() => {
              shareAsk.resolve('later');
              setShareAsk(null);
              openFoldersUpsell();
            }}
            onChoice={(choice) => {
              shareAsk.resolve(choice);
              setShareAsk(null);
            }}
          />
        </Suspense>
      )}
      {pendingImportableFiles && (() => {
        // Snapshot the prompt so the closure is stable even if state resets.
        const pending = pendingImportableFiles;
        if (pending.kind === 'backup') {
          const { file } = pending;
          return (
            <ConfirmModal
              title={t('importStore.backupTitle')}
              confirmLabel={t('importStore.backupConfirm')}
              cancelLabel={t('importStore.backupCancel')}
              variant="info"
              onConfirm={() => {
                setPendingImportableFiles(null);
                setImportExportModal({ open: true, tab: 'restore', file });
              }}
              onCancel={() => void handleAttachFromFiles([file])}
              onClose={() => setPendingImportableFiles(null)}
            >
              <Trans i18nKey="notes:importStore.backupBody" values={{ filename: file.name }} components={{ strong: <strong /> }} />
            </ConfirmModal>
          );
        }
        const { files } = pending;
        return (
          <ConfirmModal
            title={t('importStore.title')}
            confirmLabel={t('importStore.confirm')}
            cancelLabel={t('importStore.cancel')}
            variant="info"
            onConfirm={() => void handleImportFromFiles(files)}
            onCancel={() => void handleAttachFromFiles(files)}
            onClose={() => setPendingImportableFiles(null)}
          >
            {files.length === 1
              ? <Trans i18nKey="notes:importStore.bodySingle" values={{ filename: files[0]!.name }} components={{ strong: <strong /> }} />
              : t('importStore.bodyMulti', { count: files.length })
            }
          </ConfirmModal>
        );
      })()}
      {showSyncOptions && (
        <SyncOptionsModal
          onClose={() => setShowSyncOptions(false)}
          initialSection={syncOptionsSection}
          custodySettings={{ hasPin: Boolean(userSettings.pinHash && userSettings.pinSalt), pinCredential: `${userSettings.pinHash ?? ''}:${userSettings.pinSalt ?? ''}`, pinTimeoutMinutes: userSettings.pinTimeoutMinutes,
                    userSettings, onSettingsChange: (next, base) => mutateSettings((prev) => withCredentialChanges(prev, base, next)) }}
          onOpenPhrase={() => { setShowSyncOptions(false); setShowSecurity({ tab: 'phrase' }); }}
          onOpenSync={() => { setShowSyncOptions(false); setSettingsCategory('me'); setShowSettings(true); }}
          onOpenAutoBackup={() => { setShowSyncOptions(false); setSettingsCategory('backup'); setSettingsRow({ id: 'import.automatic', tab: 'automatic' }); setShowSettings(true); }}
          deviceLabels={userSettings.deviceLabels}
          onRenameDevice={(deviceId, name, serverName) =>
            mutateSettings((prev) => ({
              ...prev,
              deviceLabels: setDeviceLabel(prev.deviceLabels, deviceId, name, serverName),
            }))
          }
          onOpenRating={() => {
            setShowSyncOptions(false);
            setShowAbout({ tab: 'rating' });
          }}
          onSyncNow={runSync}
          vaultUsedBytes={displayStorageUsedBytes}
          localStorageBytes={vaultStorage.totalBytes}
          storageReport={viewQuota
            ? { serverNotesBytes: viewQuota.totalBytes, serverFilesBytes: viewQuota.imageBytes, localBytes: vaultStorage.totalBytes }
            : undefined}
          onOpenNote={openNoteById}
          onOpenUsage={() => {
            setShowSyncOptions(false);
            openStorageUsage();
          }}
          onOpenImageSettings={() => {
            setShowSyncOptions(false);
            openImageSettings();
          }}
          onOpenUpgrade={() => {
            setShowSyncOptions(false);
            setShowUpgrade({ trigger: null });
          }}
          onSignOut={handleSignOutClick}
        />
      )}
      {showAppearance && (
        <AppearanceSheet
          isPro={auth.isPro ?? false}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          editorMode={userSettings.editorMode}
          onEditorModeChange={handleEditorModeChange}
          bind={bind}
          hiddenViews={userSettings.hiddenViews}
          hiddenInAll={userSettings.hiddenInAll}
          archivedInAll={userSettings.archivedInAll}
          onToggleHidden={handleToggleHiddenView}
          onViewOrderChange={bind('viewOrder').onChange}
          noteColors={noteColorChoice(userSettings.tintNotes, userSettings.noteColorStyle)}
          onNoteColorsChange={(next) => mutateSettings((prev) => applyNoteColorChoice(prev, next))}
          onOpenUpgrade={(trigger) => {
            setShowAppearance(false);
            setShowUpgrade({ trigger: trigger ?? 'theme' });
          }}
          onClose={() => setShowAppearance(false)}
          onOpenAll={(pane, row) => {
            // The whole Settings window, with its category list, on that pane
            // (and row): the same layout every other door opens.
            setShowAppearance(false);
            setSettingsCategory(pane);
            setSettingsRow(row ? { id: row } : undefined);
            setShowSettings(true);
          }}
          customThemes={userSettings.customThemes}
          themeIcons={userSettings.themeIcons}
        />
      )}
      <SeasonalEffectHost />
      {themeBuilder}
      {showSecurity && (
        <SecurityModal
          phrase={auth.phrase}
          defaultTab={showSecurity.tab}
          reason={showSecurity.reason}
          pinTimeoutMinutes={userSettings.pinTimeoutMinutes}
          onPinTimeoutChange={(minutes) => {
            endExpiredPinWindow(userSettings.pinTimeoutMinutes);
            mutateSettings((prev) => ({ ...prev, pinTimeoutMinutes: minutes }));
          }}
          appLockTimeoutMinutes={userSettings.appLockTimeoutMinutes}
          onAppLockTimeoutChange={(minutes) => {
            mutateSettings((prev) => ({ ...prev, appLockTimeoutMinutes: minutes }));
          }}
          userSettings={userSettings}
          onSettingsChange={(next, base) => {
            mutateSettings((prev) => withCredentialChanges(prev, base, next));
          }}
          onClose={() => setShowSecurity(null)}
          onOpenCustody={() => { setShowSecurity(null); setSyncOptionsSection('keyCustody'); setShowSyncOptions(true); }}
          onOpenSync={() => { setShowSecurity(null); setSettingsCategory('me'); setShowSettings(true); }}
          pubkey={auth.pubkey}
        />
      )}
      {showUpgrade && (
        <UpgradeModal
          pubkey={auth.pubkey}
          onCheckoutComplete={refreshProStatus}
          onGraduateLocalVault={() => graduateLocalVault({ enableSync: false })}
          onClose={() => {
            // If we were teasing zen mode behind the modal, revert it
            // (unless they just upgraded and are now pro).
            if (showUpgrade.trigger === 'zen' && !auth.isPro) setZenMode(false);
            // If a pro theme was being previewed, revert that slot to default.
            if (showUpgrade.trigger === 'theme' && !proUnlocked(auth.isPro)) {
              if (!isFreeTheme(paintedSlot('light').choice)) setColorTheme('light', 'default');
              if (!isFreeTheme(paintedSlot('dark').choice)) setColorTheme('dark', 'default');
            }
            setShowUpgrade(null);
            // A theme builder draft that waited for the upgrade opens again.
            if (showUpgrade.trigger === 'theme') resumeThemeBuilder();
          }}
        />
      )}
      {historyNote && !isNoteLocked(historyNote) && (
        <NoteHistoryModal
          noteId={historyNote.id}
          noteType={historyNote.type}
          drawingVersion={(body) => <DrawingVersion body={body} />}
          supabase={supabase}
          encryptionKey={auth.encryptionKey}
          serverHistory={proUnlocked(auth.isPro)}
          onClose={() => setHistoryForNoteId(null)}
          onOpenSync={() => { setHistoryForNoteId(null); setSettingsCategory('me'); setShowSettings(true); }}
          onRestore={async (v) => {
            const id = historyNote.id;
            const current = await getNote(id);
            if (!current) throw new Error(t('billing:history.restoreFailed'));
            // A read-only note takes no restore (updateNote refuses its text),
            // so the dialog stays open and says why rather than closing on a
            // restore that did not happen.
            if (current.locked === 1) throw new Error(t('shell:noteOptionsMenu.readOnlyDescription'));
            // A login's extras come back only from a version that recorded
            // them; an older version leaves the current ones as they are.
            // A journal entry's tracker values come back the same way, and
            // its date and schedule stay what they are now.
            const patchFor = (n: LocalNote) => {
              const trackers = n.type === 'login' && v.login !== undefined
                ? withLoginExtras(n.trackers, loginExtrasOf({ login: v.login }))
                : n.type === 'card' && v.card !== undefined
                  ? withCardExtras(n.trackers, cardExtrasOf({ card: v.card }))
                  : n.type === 'ssh-key' && v.ssh !== undefined
                    ? withSshExtras(n.trackers, sshExtrasOf({ ssh: v.ssh }))
                    : n.type === 'journal' && v.trackers !== undefined
                      ? withTrackerContent(n.trackers, v.trackers)
                      : undefined;
              return { title: v.title, body: v.body, tags: v.tags, ...(trackers ? { trackers } : {}) };
            };
            const restored = { ...current, ...patchFor(current) };
            if ((await contentHash(restored)) === (await contentHash(current))) return;
            // Save the current state as a version first, whatever the editing
            // session says, and stop if that fails: a restore must never be
            // the only copy of what it replaces. The restored state may be the
            // oldest version, which that save just pushed past the cap, so the
            // next edit starts a new editing session and saves it again.
            if (proUnlocked(auth.isPro)) {
              const snap = await createNoteVersion(supabase, auth.pubkey, auth.encryptionKey, current);
              if (!snap.ok) throw new Error(t('billing:history.restoreSnapshotFailed'));
              markVersionActivity();
              lastVersionHashRef.current.set(id, await contentHash(current));
            } else {
              // No server history: the current text stays on this device
              // beside the copy it is restored from (replacedCopies.ts).
              await keepCurrentText(current);
            }
            // Built from the row inside the write, and only while everything
            // the restore replaces is what the snapshot above kept: the title,
            // the body, the tags, a journal entry's values (its date and
            // schedule stay, so they may change) and a login's extras. A
            // version a pull stored while the snapshot was on its way is in no
            // version yet, so the restore stops rather than replace it, and the
            // dialog says it did not happen.
            const replaced = (n: LocalNote) => JSON.stringify([
              n.title,
              n.body,
              n.tags,
              n.type === 'login'
                ? (n.trackers?.login ?? null)
                : n.type === 'card'
                  ? (n.trackers?.card ?? null)
                  : n.type === 'ssh-key'
                    ? (n.trackers?.ssh ?? null)
                    : null,
            ]);
            const journalValues = (n: LocalNote) => withTrackerContent(undefined, n.trackers ?? {});
            const patch = await updateNoteFrom(id, (row) =>
              replaced(row) === replaced(current)
                && (row.type !== 'journal' || trackersEqual(journalValues(row), journalValues(current)))
                ? patchFor(row)
                : null,
            );
            if (!patch) throw new Error(t('billing:history.restoreFailed'));
            restartVersionSession(id);
            patchLocal(id, patch, new Date().toISOString());
            // Remount the open editor or vault item so it shows the restored
            // content, and drop any buffered body so a later flush cannot
            // write the pre-restore text back. A vault form's unsaved draft
            // goes with the remount.
            if (selectedId === id) {
              editingBodyRef.current.delete(id);
              setEditorRevision((r) => r + 1);
            }
            scheduleSync();
          }}
        />
      )}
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
      {showGenerator && (
        <PasswordGeneratorModal
          isPro={auth.isPro}
          onOpenUpgrade={() => { setShowGenerator(false); setShowUpgrade({ trigger: 'passphrase' }); }}
          onClose={() => setShowGenerator(false)}
        />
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
      {folderPicker && (
        <FolderPicker
          // Re-parenting stays inside the open space; a folder changes space
          // through its own menu item. Filing a note may cross spaces.
          folders={folderPicker.mode === 'folder' ? spaceFolderList : userSettings.folders}
          sections={spacesOn && folderPicker.mode === 'note' ? ([
            { key: 'personal' as const, label: t('shell:spaces.personal'), icon: SPACE_ICONS.personal, folders: foldersIn(userSettings.folders, spaceOfFolder, 'personal'), unfiled: true },
            { key: 'work' as const, label: t('shell:spaces.work'), icon: SPACE_ICONS.work, folders: foldersIn(userSettings.folders, spaceOfFolder, 'work') },
          ]).filter((sec) => !folderPicker.space || sec.key === folderPicker.space) : undefined}
          title={folderPicker.mode === 'note' && folderPicker.space ? spaceMoveLabel(folderPicker.space) : undefined}
          mode={folderPicker.mode}
          currentFolderId={folderPicker.mode === 'note' ? folderPicker.currentFolderId : undefined}
          movingFolderId={folderPicker.mode === 'folder' ? folderPicker.folderId : undefined}
          counts={spacesOn ? allSpacesFolderCounts : folderCounts}
          sortField={folderSortField}
          sortDir={folderSortDir}
          onPick={(target) => {
            const p = folderPicker;
            setFolderPicker(null);
            if (p.mode === 'note') {
              void handleMoveNotesToFolder(p.noteIds, target);
              if (p.space) flashToast(t(p.space === 'work' ? 'shell:spaces.itemMovedToWork' : 'shell:spaces.itemMovedToPersonal'));
            } else handleMoveFolder(p.folderId, target);
          }}
          onCreateFolder={(name, parentId) => {
            const id = handleCreateFolder(name, parentId);
            // A new top folder in "Move to Work" belongs to Work, not to the
            // space that is open.
            if (id && parentId === null && folderPicker.mode === 'note' && folderPicker.space) handleMoveFolderToSpace(id, folderPicker.space);
            return id;
          }}
          onRenameFolder={handleRenameFolder}
          onReorderFolders={(id, parentId, orderedIds) => {
            handleReorderFolders(id, parentId, orderedIds);
            // The drop only survives if this device stops overruling it.
            setFolderSortField('custom');
          }}
          onClose={() => setFolderPicker(null)}
        />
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
      {tagPickerFor && (
        <TagPicker
          allTags={tagCounts.tags}
          onSelect={(tag) => {
            const ids = tagPickerFor;
            setTagPickerFor(null);
            applyTagTo(ids, tag);
          }}
          onClose={() => setTagPickerFor(null)}
        />
      )}
      {/* "Change this item?" for a repeating event, from every schedule
          path. Spec: docs/internal/specs/calendar-pillar-spec.md (step 6) */}
      {calendarActions.question && (() => {
        const q = calendarActions.question;
        const del = q.kind === 'delete';
        return (
          <ConfirmModal
            // Above the item's "..." menu, where the Schedule view asks it (#696).
            layer="z-[60]"
            title={t(del ? 'shell:repeat.deleteTitle' : 'shell:repeat.changeTitle')}
            confirmLabel=""
            variant={del ? 'danger' : 'info'}
            onConfirm={() => {}}
            onClose={calendarActions.dismissQuestion}
            choices={[
              { label: t('shell:repeat.thisOccurrence'), onSelect: () => q.answer('this') },
              { label: t('shell:repeat.thisAndFollowing'), onSelect: () => q.answer('following') },
              { label: t('shell:repeat.allOccurrences'), onSelect: () => q.answer('all') },
            ]}
          >
            <span dir="auto" className="font-medium text-pn">{q.title || t('common:state.untitled')}</span>
            <span className="block mt-1">{formatDay(q.day, 'weekdayDate')}</span>
          </ConfirmModal>
        );
      })()}
      {bulkTrashPending && bulkTrashPending.ids.length === 0 && (
        <ConfirmModal
          title={t('notes:noteRow.readOnly')}
          confirmLabel={t('bulkTrash.readOnlyAcknowledge')}
          cancelLabel={null}
          variant="warning"
          onConfirm={dismissBulkTrash}
          onClose={dismissBulkTrash}
        >
          <Trans
            i18nKey="notes:bulkTrash.readOnlyBlocked"
            count={bulkTrashPending.skipped}
            values={{ count: bulkTrashPending.skipped }}
            components={{ highlight: <span className="font-medium text-pn" /> }}
          />
        </ConfirmModal>
      )}
      {bulkTrashPending && bulkTrashPending.ids.length > 0 && (
        <ConfirmModal
          title={t('common:actions.delete')}
          confirmLabel={t('bulkTrash.confirm')}
          variant="warning"
          confirmIcon={PILLAR_GLYPHS.trash}
          titleIcon={PILLAR_GLYPHS.trash}
          enterConfirms
          extra={{
            label: t('shell:contextMenu.deleteForever'),
            // "Don't ask again" is about the Trash step, so this answer
            // leaves the setting as it is (#630).
            onSelect: () => { setSkipTrashConfirm(false); void executeBulkDeleteForever(); },
          }}
          footnote={
            <Trans
              i18nKey="notes:bulkTrash.keys"
              values={{ trash: keyText('moveToTrash'), ask: keyText('deleteAsk') }}
              // The key caps the footer's New button draws.
              components={{ kbd: <Kbd>{null}</Kbd> }}
            />
          }
          onConfirm={() => {
            // "Don't ask again" turns the question off on every device; the
            // Editor settings turn it back on (#603).
            if (skipTrashConfirm) mutateSettings((prev) => ({ ...prev, confirmTrash: false }));
            setSkipTrashConfirm(false);
            void executeBulkTrash();
          }}
          onClose={() => { setSkipTrashConfirm(false); dismissBulkTrash(); }}
        >
          <Trans
            i18nKey="notes:bulkTrash.body"
            count={bulkTrashPending.ids.length}
            values={{ count: bulkTrashPending.ids.length }}
            components={{ highlight: <span className="font-medium text-pn" /> }}
          />
          <ReadOnlySkipNotice count={bulkTrashPending.skipped} />
          <Checkbox
            label={t('bulkTrash.dontAskAgain')}
            checked={skipTrashConfirm}
            onChange={(e) => setSkipTrashConfirm(e.target.checked)}
            // The window's body text, not the darker label of a settings row.
            className="mt-4 !text-pn-muted"
          />
        </ConfirmModal>
      )}
      {archivePending && (
        <ConfirmModal
          title={t('shell:contextMenu.archive')}
          confirmLabel={t('shell:contextMenu.archive')}
          variant="info"
          confirmIcon={BoxArrowDown}
          titleIcon={BoxArrowDown}
          enterConfirms
          onConfirm={() => {
            // "Don't ask again" turns the question off on every device; the
            // Editor settings turn it back on (#713).
            if (skipArchiveConfirm) mutateSettings((prev) => ({ ...prev, confirmArchive: false }));
            setSkipArchiveConfirm(false);
            void archivePending.run();
          }}
          onClose={() => { setSkipArchiveConfirm(false); setArchivePending(null); }}
        >
          <Trans
            i18nKey="notes:archiveConfirm.body"
            count={archivePending.count}
            values={{ count: archivePending.count }}
            components={{ highlight: <span className="font-medium text-pn" /> }}
          />
          <Checkbox
            label={t('bulkTrash.dontAskAgain')}
            checked={skipArchiveConfirm}
            onChange={(e) => setSkipArchiveConfirm(e.target.checked)}
            className="mt-4 !text-pn-muted"
          />
        </ConfirmModal>
      )}
      {duplicatePending !== null && (
        <ConfirmModal
          title={t('shell:contextMenu.duplicate')}
          confirmLabel={t('shell:contextMenu.duplicate')}
          variant="info"
          confirmIcon={Copy}
          titleIcon={Copy}
          enterConfirms
          onConfirm={() => {
            setDuplicatePending(null);
            void handleBulkDuplicate();
          }}
          onClose={() => setDuplicatePending(null)}
        >
          <Trans
            i18nKey="notes:duplicateConfirm.body"
            count={duplicatePending}
            values={{ count: duplicatePending }}
            components={{ highlight: <span className="font-medium text-pn" /> }}
          />
        </ConfirmModal>
      )}
      {deleteCheckedPending && (
        <ConfirmModal
          title={t('deleteCheckedTasks.title')}
          confirmLabel={t('common:actions.delete')}
          variant="danger"
          onConfirm={() => {
            const { note } = deleteCheckedPending;
            setDeleteCheckedPending(null);
            void applyTaskRewrite(note, deleteCheckedTasksInNote);
          }}
          onClose={() => setDeleteCheckedPending(null)}
        >
          <Trans
            i18nKey="notes:deleteCheckedTasks.body"
            count={deleteCheckedPending.count}
            values={{ count: deleteCheckedPending.count }}
            components={{ highlight: <span className="font-medium text-pn" /> }}
          />
        </ConfirmModal>
      )}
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
      {tagConfirm && (() => {
        // Every note behind "delete tag and notes" can be read-only, and
        // then there is nothing left to ask: the modal states the reason
        // and offers one way out instead of a choice.
        const tagTrashBlocked =
          tagConfirm.type === 'delete-with-notes' &&
          tagConfirm.count === 0 &&
          (tagConfirm.skipped ?? 0) > 0;
        const tagTitle =
          tagTrashBlocked ? t('notes:noteRow.readOnly')
          : tagConfirm.type === 'merge' ? t('tagConfirm.mergeTitle')
          : tagConfirm.type === 'delete' ? t('shell:tagsRail.deleteTag')
          : t('shell:tagsRail.deleteTagAndNotes');
        const tagConfirmLabel =
          tagTrashBlocked ? t('bulkTrash.readOnlyAcknowledge')
          : tagConfirm.type === 'merge' ? t('tagConfirm.mergeConfirm')
          : tagConfirm.type === 'delete' ? t('shell:tagsRail.deleteTag')
          : t('common:actions.delete');
        return (
        <ConfirmModal
          title={tagTitle}
          confirmLabel={tagConfirmLabel}
          cancelLabel={tagTrashBlocked ? null : undefined}
          variant={tagConfirm.type === 'delete-with-notes' && !tagTrashBlocked ? 'danger' : 'warning'}
          onConfirm={tagTrashBlocked ? () => setTagConfirm(null) : tagConfirm.onConfirm}
          onClose={() => setTagConfirm(null)}
        >
          {tagConfirm.type === 'merge' && (
            <Trans
              i18nKey="notes:tagConfirm.mergeBody"
              count={tagConfirm.count}
              values={{ targetTag: tagConfirm.targetTag, tag: tagConfirm.tag, count: tagConfirm.count }}
              components={{ highlight: <span className="font-medium text-pn" /> }}
            />
          )}
          {tagConfirm.type === 'delete' && (
            <Trans
              i18nKey="notes:tagConfirm.deleteBody"
              count={tagConfirm.count}
              values={{ tag: tagConfirm.tag, count: tagConfirm.count }}
              components={{ highlight: <span className="font-medium text-pn" /> }}
            />
          )}
          {tagConfirm.type === 'delete-with-notes' && !tagTrashBlocked && (
            <>
              <Trans
                i18nKey="notes:tagConfirm.deleteWithNotesBody"
                count={tagConfirm.count}
                values={{ tag: tagConfirm.tag, count: tagConfirm.count }}
                components={{ highlight: <span className="font-medium text-pn" /> }}
              />
              <ReadOnlySkipNotice count={tagConfirm.skipped ?? 0} />
            </>
          )}
          {tagTrashBlocked && (
            <Trans
              i18nKey="notes:bulkTrash.readOnlyBlocked"
              count={tagConfirm.skipped ?? 0}
              values={{ count: tagConfirm.skipped ?? 0 }}
              components={{ highlight: <span className="font-medium text-pn" /> }}
            />
          )}
        </ConfirmModal>
        );
      })()}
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
      {importExportModal.open && (
        <ImportModal
          onClose={() => setImportExportModal({ open: false })}
          section={importExportModal.tab === 'restore' ? 'backup' : 'transfer'}
          initialTab={importExportModal.tab}
          initialRestoreFile={importExportModal.file}
          onOpenHealthSync={() => openTrackerSettings('health')}
          notes={allNotes}
          calendarFeeds={feedsControl}
          onImportFolders={mergeImportedFolders}
          importTarget={importTarget}
          onCreateImportFolder={createImportFolder}
          onUndoImportFolders={undoImportedFolders}
          onImportSettings={mergeRestoredSettings}
          onImportTagColors={applyImportedTagColors}
          onExportAllMdZip={(ns) => void gatedExportAll.exportAllMarkdownZip(ns)}
          onExportAllHtmlZip={(ns) => void gatedExportAll.exportAllHtmlZip(ns)}
          onExportAllJson={gatedExportAll.exportAllJson}
          onExportEncrypted={freshEncryptedBackup}
          onExportEncryptedZip={(ns) => void freshEncryptedFullBackup(ns)}
          decryptFullBackup={decryptFullBackup}
          onExportVault={gatedExportAll.exportVault}
          onExportBookmarks={gatedExportAll.exportBookmarks}
          onExportContacts={gatedExportAll.exportContacts}
          onExportCalendar={gatedExportAll.exportCalendar}
          onExportDrawings={gatedExportAll.exportDrawings}
          onExportNotesMdZip={(ns) => void gatedExportAll.exportNotesMarkdownZip(ns)}
          onImportEncrypted={importEncryptedBackup}
          onBlobsRestored={handleBlobsRestored}
          onImported={async (count, skippedDuplicates, repaired) => {
            // A restore of our own backup mostly matches what the vault
            // already holds, so "imported N" would be true and useless. Say
            // what it did to the notes it recognised.
            setImportToast(
              repaired && (repaired.updated > 0 || repaired.unchanged > 0)
                ? t('toast.restoreSummary', { added: count, updated: repaired.updated, unchanged: repaired.unchanged })
                : skippedDuplicates
                  ? `${t('toast.importedSyncing', { count })} ${t('shell:bookmarks.importSkipped', { count: skippedDuplicates })}`
                  : t('toast.importedSyncing', { count })
            );
            // Mission accomplished - kill the sidenav hint so it doesn't
            // keep nagging a user who already used the import feature.
            mutateSettings((prev) =>
              prev.importHintDismissed ? prev : { ...prev, importHintDismissed: true }
            );
            await refresh();
            void runSync();
            // Clear the toast after a few seconds - the sync success is
            // already communicated by the header's "Synced" indicator.
            window.setTimeout(() => setImportToast(null), 4000);
          }}
        />
      )}
      {spaceToast && (
        <Snackbar
          actionLabel={t('editor.undo')}
          onAction={() => {
            handleMoveFolderToSpace(spaceToast.id, spaceToast.to === 'work' ? 'personal' : 'work');
            window.clearTimeout(spaceToastTimer.current);
            setSpaceToast(null);
          }}
        >
          {t(spaceToast.to === 'work' ? 'shell:spaces.movedToWork' : 'shell:spaces.movedToPersonal', { folder: spaceToast.name })}
        </Snackbar>
      )}
      {sizeToast && (
        <Snackbar
          actionLabel={sizeToast.kind === 'split' ? t('editor.undo') : t('split.action')}
          onAction={() => {
            const current = sizeToast;
            window.clearTimeout(sizeToastTimer.current);
            setSizeToast(null);
            if (current.kind === 'split') {
              void undoSplit(current);
              return;
            }
            const n = notes.find((x) => x.id === current.noteId);
            if (n) void handleSplitNote(n);
          }}
        >
          {sizeToast.kind === 'split'
            ? t('split.done', { title: sizeToast.title })
            : t('split.overLimit', { title: sizeToast.title || t('common:state.untitled') })}
        </Snackbar>
      )}
      {clipper.windowOpen && (
        <ClipPageModal
          token={clipper.token}
          onSave={clipper.saveFromWindow}
          onKeepBookmark={clipper.keepBookmark}
          existingClip={clipper.clipNoteForUrl}
          onOpenNote={(note) => {
            clipper.closeClipWindow();
            revealNote(note);
          }}
          onOpenImageSettings={() => {
            clipper.closeClipWindow();
            openImageSettings();
          }}
          initialUrl={clipper.windowUrl}
          extensionTip={{
            dismissed: userSettings.clipperHintDismissed,
            onDismiss: () => mutateSettings((prev) => (prev.clipperHintDismissed ? prev : { ...prev, clipperHintDismissed: true })),
            onSetUp: () => {
              clipper.closeClipWindow();
              setSettingsCategory('downloads');
              setSettingsRow({ id: 'browser.install', tab: 'extension', flash: false });
              setShowSettings(true);
            },
          }}
          onClose={clipper.closeClipWindow}
        />
      )}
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
      {(sessionExpired || revalidationExpired) && !showSignOutConfirm && !showSecurity && (
        <SessionExpiredModal
          onSignOut={() => {
            // Never wipe blind. This sign-out is forced by the server,
            // not chosen, so the phrase-backup guard runs even for
            // users who ticked "don't remind me again" on a voluntary
            // sign-out - they consented to skipping a reminder they
            // asked for, not to losing a vault they did not. #121
            setSignOutDontRemind(false);
            // Fill in the unsynced-notes warning; the count lands a
            // beat after the modal opens, which is fine.
            void countUnsyncedNotes().then(setUnsyncedCount);
            setShowSignOutConfirm(true);
          }}
        />
      )}
      {signingOut && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-surface-0">
          <TypewriterLine text={t('footer.signingOut')} />
        </div>
      )}
      {signOutUpload === 'uploading' && !signingOut && (
        <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-6 bg-surface-0">
          <TypewriterLine text={t('notesChrome:signOutUpload.uploading')} />
          <Button action="cancel" onClick={cancelSignOutUpload} />
        </div>
      )}
      {signOutUpload === 'unsent' && (
        <SignOutUnsentModal
          onStay={() => setSignOutUpload(null)}
          onSignOutAnyway={() => {
            setSignOutUpload(null);
            setSigningOut(true);
            void signOut();
          }}
        />
      )}
      {showSignOutConfirm && (
        <SignOutConfirmModal
          dontRemind={signOutDontRemind}
          onDontRemindChange={setSignOutDontRemind}
          unsyncedCount={unsyncedCount}
          unsyncedFiles={unsyncedFiles}
          unsyncedKept={sessionExpired || revalidationExpired}
          neverBackedUp={neverBackedUpNotes}
          localOnly={unsyncedLocal}
          onExportBackup={() => {
            setShowSignOutConfirm(false);
            setSettingsCategory('backup');
            setSettingsRow({ id: 'backup.manual', tab: 'manual' });
            setShowSettings(true);
          }}
          onStay={() => setShowSignOutConfirm(false)}
          onShowPhrase={() => {
            // "Don't remind me again" is intentionally NOT honoured on
            // this path - the user explicitly asked to see the phrase,
            // not to suppress the reminder.
            setShowSignOutConfirm(false);
            setShowSecurity({ tab: 'phrase' });
          }}
          onConfirmSignOut={() => void confirmSignOut()}
        />
      )}
      {feedEvent && (() => {
        const item = calendarFeeds.items.find((n) => n.id === feedEvent.id);
        const feed = item ? calendarFeeds.feedOf(item) : null;
        return item && feed ? (
          <Suspense fallback={null}>
            <FeedEventModalLazy item={item} feed={feed} occurrence={feedEvent.occurrence} onClose={() => setFeedEvent(null)} />
          </Suspense>
        ) : null;
      })()}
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
      {quickSwitcherQuery !== null && (
        <Suspense fallback={null}>
          <QuickSwitcher
            key={quickSwitcherMount}
            initialQuery={quickSwitcherQuery}
            notes={switcherNotes}
            recentIds={recentItems()}
            titleOf={(n) => deriveDisplayTitle(n, isNoteLocked(n))}
            sectionOf={(n) => {
              const view = (Object.keys(VIEW_NOTE_TYPES) as View[]).find((v) => VIEW_NOTE_TYPES[v]?.includes(n.type));
              return view ? sidebarViewRows(tShell).find((r) => r.key === view) : undefined;
            }}
            canOpenInTab
            forceNewTab={quickSwitcherInTab}
            onOpen={(n, inTab) => (inTab ? openInTab([n.id]) : revealNote(n))}
            linkOf={(n) => (opensBookmarkOnClick(n, isNoteLocked(n)) ? parseLinkBody(n.body).url || null : null)}
            onEditLink={(n) => { void handleSelectView('bookmarks').then(() => selectBookmarkForEdit(n.id)); }}
            sectionIcons={SETTINGS_SECTION_ICONS}
            themes={{
              unlocked: proUnlocked(auth.isPro),
              customThemes: userSettings.customThemes,
              onLocked: () => {
                setSettingsCategory('design');
                setSettingsRow({ id: 'appearance.theme' });
                setShowSettings(true);
              },
            }}
            onOpenSetting={(entry) => {
              setSettingsCategory(entry.section);
              setSettingsRow(entry.isSection ? undefined : { id: entry.id, ...(entry.tab ? { tab: entry.tab } : {}) });
              setShowSettings(true);
            }}
            listSearch={
              // Always: "Search everything" opens All, which has the field. The
              // open section's own row needs the shared field (the Markdown
              // pane filters with a field of its own).
              {
                    scoped:
                      // Home holds no items: a search there is a search of All.
                      !!searchInputRef.current && ((view !== 'home' && view !== 'dashboard') || selectedTag !== null || selectedFolder !== null),
                    section: sidebarViewRows(tShell).find((r) => r.key === view)?.label,
                    // The trash has no sidebar row; All with a filter draws All's icon.
                    sectionIcon:
                      sidebarViewRows(tShell).find((r) => r.key === view)?.icon ??
                      (view === 'trash' ? PILLAR_GLYPHS.trash : PILLAR_GLYPHS.all),
                    run: (q, everything) => {
                      // Everything is All with no tag or folder filter. The
                      // view changes in place, so the open item stays open.
                      if (everything || view === 'dashboard') {
                        setView('home');
                        setSelectedTag(null);
                        setSelectedFolder(null);
                      }
                      setSearch(q);
                      requestAnimationFrame(() => searchInputRef.current?.focus());
                    },
              }
            }
            commands={() => paletteEntriesRef.current()}
            files={(() => {
              const gated = gatedNoteIds();
              return fileItems.filter((f) => !gated.has(f.noteId));
            })()}
            filesSection={sidebarViewRows(tShell).find((r) => r.key === 'files')}
            markdown={
              markdownDir
                ? {
                    entries: markdownDir.entries,
                    section: sidebarViewRows(tShell).find((r) => r.key === 'markdown'),
                  }
                : undefined
            }
            onOpenMarkdown={(e) => {
              // Read first, then set the file and the view together, as a
              // file opened from the OS does: a pane that mounts with no file
              // opens the folder's first one by itself.
              readOpenedFile(e.ref)
                .then((file) => {
                  setMarkdownFile(file);
                  void handleSelectView('markdown');
                })
                .catch((err) => flashToast(openFailedText(t, err)));
            }}
            onOpenFile={(f) => {
              const parent = notes.find((n) => n.id === f.noteId);
              if (!parent) return;
              revealNote(parent);
              setPendingFileScroll({ noteId: f.noteId, uuid: f.uuid });
            }}
            quickAdd={{
              ...(quickAddAt ?? {}),
              folders: userSettings.folders.map((f) => ({ id: f.id, name: f.name })),
              spaces: spacesOn,
              alertsUnlocked: proUnlocked(auth.isPro),
              onUpgradeAlerts: () => setShowUpgrade({ trigger: 'alerts' }),
              onCreate: (q, type) => void createFromQuickAdd(q, type),
              onAppend: (n, lines, asTasks) => void handleAppendFromQuickAdd(n, lines, asTasks),
              onAppendNew: (title, lines) => void handleNewListFromQuickAdd(title, lines),
              // The New menu's other kinds, through the same calls it makes.
              makers: {
                kanban: (name) => {
                  void handleSelectView('tasks');
                  void handleNew(undefined, 'tasks', undefined, undefined, 'kanban', name);
                },
                drawing: (name) => {
                  void handleSelectView('drawings');
                  void handleNew(undefined, 'drawings', undefined, undefined, undefined, name);
                },
                // A web address is the login's address, and its site the name.
                login: (name) => {
                  const url = asWebAddress(name);
                  void handleSelectView('vault');
                  void handleNew('login', 'vault', undefined, undefined, undefined, url ? linkDomain(url) : name, url ?? undefined);
                },
                file: () => {
                  void handleSelectView('files');
                  filesUploadRef.current?.click();
                },
                contact: (name) => handleNewContact(name),
                bookmark: (url) => (url ? void handleQuickBookmark(url) : handleNewBookmark()),
                clip: (url) => clipper.openClipWindow(url),
                // Only in the Ninja box: its note mode takes the text as the title line.
                ...(quickSwitcherRemote ? { writeNote: (text: string) => openBoxNoteMode(text) } : {}),
              },
            }}
            bodyOf={(n) => (isNoteLocked(n) ? null : n.body)}
            actionsOf={(n) => buildNoteMenu(n, { alone: true })}
            onGoToDay={(day) => void calendar.openAt(day, { mark: true })}
            // The counter lives on the large calendar, which a phone does not show (#815).
            onCountDays={isMobile ? undefined : (from, to) => void calendar.openCount(from, to)}
            countBoth={calendar.countBoth}
            daySection={sidebarViewRows(tShell).find((r) => r.key === 'calendar')}
            filters={{
              tags: railTagCounts.tags,
              favoriteTags: new Set(favoriteTagsList.map(([tag]) => tag)),
              folders: foldersUnlocked ? spaceFolderList : [],
              // A pick sets the filter; it never clears it, as a second click
              // on an active sidebar row does.
              onTag: (tag) => void handleSelectTag(tag),
              onFolder: (id) => void handleSelectFolder(id),
              onCreateTag: (tag) => void handleCreateTag(tag),
              onCreateFolder: (name) => {
                const id = handleCreateFolder(name, null);
                if (id) void handleSelectFolder(id);
              },
            }}
            remote={quickSwitcherRemote ? attachRemoteNinja : undefined}
            learn={{
              onOverview: helpMenuActions.onNinja,
              onQuickTasks: helpMenuActions.onQuickTasks,
              onQuickEvents: helpMenuActions.onQuickEvents,
            }}
            onClose={() => {
              setQuickSwitcherQuery(null);
              setQuickSwitcherInTab(false);
              setQuickAddAt(null);
              setQuickSwitcherMount((n) => n + 1);
              if (quickSwitcherRemote) {
                setQuickSwitcherRemote(false);
                remoteNinjaClosed();
              }
            }}
          />
        </Suspense>
      )}
    </div>
    </ViewModeContext.Provider>
    </FormatBarContext.Provider>
    </LooksContext.Provider>
    </CommandPaletteContext.Provider>
  );
}
