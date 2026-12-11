import { SyncOptionsModal, AppearanceSheet, SecurityModal, SettingsShell, buildSettingsCategories } from './settingsCategories';
import { Button } from '../ui';
import { iconSignOut } from '../icons';
import { readTemplateMeta } from '../templates/templateMeta';
import { withCredentialChanges, type UserSettings, type BindSetting } from '../userSettings';
import { setDeviceLabel } from '../deviceLabels';
import { noteColorChoice, applyNoteColorChoice } from '../itemStyles';
import { endExpiredPinWindow } from '../pin';
import { UpgradeModal } from '../UpgradeModal';
import { isDemoMode, proUnlocked } from '../demo';
import { isFreeTheme, paintedSlot, type Theme, type ThemeChoice } from '../theme';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import type { SupabaseClient } from '@notes/shared';
import type { LocalNote } from '../db';
import type { FolderDef } from '../folders';
import type { ImportTarget } from '../import/destination';
import type { RawCarriedSettings } from '../backupRestore';
import type { ParsedSettingsBackup, SettingsResetScope } from '../settingsBackup';
import type { GateExport } from '../notesViewUtils';
import type { ImageStore } from '../imageStore';
import type { AttachmentStore } from '../attachmentStore';
import type { ThemeBuilderTarget } from './useThemeBuilder';
import type { FormatBarBoardProps } from '../FormatBarBoard';
import type { FeedsControl } from '../calendarFeedUI';
import type { HealthSyncActions } from '../HealthSyncSection';
import type { useTemplates } from '../templates/useTemplates';
import type { useLockGateWrappers } from './useLockGate';
import type { QuotaUsage } from '../devices';
import type { Authed } from './shellTypes';
import type { ViewMode } from '../viewMode';
import type { View } from '../views';
import type { SpaceId, SpaceView } from '../spaces';
import type { useShellState, useSettingsState } from './useShellState';
import type { useStorageSizes, useStorageQuota } from './useStorageUsage';
import type { useBridgeHost } from './useBridgeHost';

/**
 * The sync options dialog.
 */
export function renderSyncOptions(args: {
  shell: ReturnType<typeof useShellState>;
  storageSizes: ReturnType<typeof useStorageSizes>;
  userSettings: UserSettings;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  runSync: () => Promise<void>;
  viewQuota: QuotaUsage | null;
  openNoteById: (id: string) => void;
  openStorageUsage: () => void;
  openImageSettings: () => void;
  handleSignOutClick: () => void;
}) {
  const {
    shell, storageSizes, userSettings, mutateSettings, runSync, viewQuota, openNoteById, openStorageUsage, openImageSettings,
    handleSignOutClick,
  } = args;
  const {
    showSyncOptions, setShowSyncOptions, syncOptionsSection, setShowSecurity, setSettingsCategory, setShowSettings,
    setSettingsRow, setShowAbout, setShowUpgrade,
  } = shell;
  const { displayStorageUsedBytes, vaultStorage } = storageSizes;
  return showSyncOptions && (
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
  );
}

/**
 * The Appearance sheet.
 */
export function renderAppearanceSheet(args: {
  shell: ReturnType<typeof useShellState>;
  auth: Authed;
  viewMode: ViewMode;
  setViewMode: (next: ViewMode) => void;
  userSettings: UserSettings;
  handleEditorModeChange: (m: 'formatted' | 'markdown') => void;
  bind: BindSetting;
  handleToggleHiddenView: (field: 'hiddenViews' | 'hiddenInAll', key: View) => void;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
}) {
  const {
    shell, auth, viewMode, setViewMode, userSettings, handleEditorModeChange, bind, handleToggleHiddenView, mutateSettings,
  } = args;
  const { showAppearance, setShowAppearance, setShowUpgrade, setSettingsCategory, setSettingsRow, setShowSettings } = shell;
  return showAppearance && (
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
  );
}

/**
 * The Security dialog.
 */
export function renderSecurityModal(args: {
  shell: ReturnType<typeof useShellState>;
  auth: Authed;
  userSettings: UserSettings;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
}) {
  const { shell, auth, userSettings, mutateSettings } = args;
  const {
    showSecurity, setShowSecurity, setSyncOptionsSection, setShowSyncOptions, setSettingsCategory, setShowSettings,
  } = shell;
  return showSecurity && (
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
  );
}

/**
 * The upgrade dialog.
 */
export function renderUpgradeModal(args: {
  shell: ReturnType<typeof useShellState>;
  auth: Authed;
  refreshProStatus: () => Promise<void>;
  graduateLocalVault: (opts: { enableSync: boolean }) => Promise<{ ok: true } | { ok: false; error: string }>;
  setZenMode: Dispatch<SetStateAction<boolean>>;
  setColorTheme: (mode: Theme, next: ThemeChoice, space?: SpaceView) => void;
  resumeThemeBuilder: () => void;
}) {
  const { shell, auth, refreshProStatus, graduateLocalVault, setZenMode, setColorTheme, resumeThemeBuilder } = args;
  const { showUpgrade, setShowUpgrade } = shell;
  return showUpgrade && (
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
  );
}

/**
 * The Settings window and its categories.
 */
export function renderSettingsShell(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  storageQuota: ReturnType<typeof useStorageQuota>;
  storageSizes: ReturnType<typeof useStorageSizes>;
  bridgeBag: ReturnType<typeof useBridgeHost>;
  handleSignOutClick: () => void;
  t: TFunction<'notes', undefined>;
  isNoteLocked: (n: LocalNote) => boolean;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  handleEditorModeChange: (m: 'formatted' | 'markdown') => void;
  viewMode: ViewMode;
  setViewMode: (next: ViewMode) => void;
  handleToggleHiddenView: (field: 'hiddenViews' | 'hiddenInAll', key: View) => void;
  auth: Authed;
  openNoteById: (id: string) => void;
  mergeImportedFolders: (
    incoming: FolderDef[],
    originalIds?: ReadonlyMap<string, string>,
    rootParent?: string | null,
    space?: SpaceId,
  ) => { idMap: Map<string, string>; created: string[] };
  importTarget: ImportTarget | undefined;
  createImportFolder: (name: string, space?: SpaceId) => { id: string; created: boolean } | null;
  undoImportedFolders: (ids: readonly string[]) => void;
  mergeRestoredSettings: (settings: RawCarriedSettings, savedToFinal: ReadonlyMap<string, string>) => void;
  exportSettingsBackup: () => Promise<boolean>;
  restoreSettingsBackup: (parsed: ParsedSettingsBackup) => Promise<void>;
  resetAllSettings: (scope: SettingsResetScope) => Promise<void>;
  applyImportedTagColors: (colors: Map<string, string>) => void;
  gatedExportAll: ReturnType<typeof useLockGateWrappers>['gatedExportAll'];
  gateTransferExport: GateExport;
  freshEncryptedBackup: (ns: LocalNote[]) => Promise<void>;
  freshEncryptedFullBackup: (ns: LocalNote[]) => Promise<void>;
  decryptFullBackup: (file: File, foreignPhrase?: string) => Promise<File>;
  importEncryptedBackup: (file: File, foreignPhrase?: string) => Promise<{ imported: number; updated: number; unchanged: number }>;
  imageStoreRef: MutableRefObject<ImageStore | null>;
  attachmentStoreRef: MutableRefObject<AttachmentStore | null>;
  refresh: () => Promise<LocalNote[]>;
  runSync: () => Promise<void>;
  saveWeekReflection: (text: string) => Promise<void>;
  showTrackerEntries: (id: string) => void;
  showTrackerInCalendar: (id: string) => void;
  openThemeBuilder: (target: ThemeBuilderTarget) => void;
  formatBarBoard: FormatBarBoardProps;
  feedsControl: FeedsControl;
  ownFilesHere: boolean;
  ownNotesHere: boolean;
  supabase: SupabaseClient;
  updateAvailable: string | null;
  healthSyncActions: HealthSyncActions | undefined;
  templateNotes: LocalNote[];
  templates: ReturnType<typeof useTemplates>;
}) {
  const {
    shell, settingsBag, storageQuota, storageSizes, bridgeBag, handleSignOutClick, t, isNoteLocked, mutateSettings,
    handleEditorModeChange, viewMode, setViewMode, handleToggleHiddenView, auth, openNoteById, mergeImportedFolders,
    importTarget, createImportFolder, undoImportedFolders, mergeRestoredSettings, exportSettingsBackup, restoreSettingsBackup,
    resetAllSettings, applyImportedTagColors, gatedExportAll, gateTransferExport, freshEncryptedBackup,
    freshEncryptedFullBackup, decryptFullBackup, importEncryptedBackup, imageStoreRef, attachmentStoreRef, refresh, runSync,
    saveWeekReflection, showTrackerEntries, showTrackerInCalendar, openThemeBuilder, formatBarBoard, feedsControl, ownFilesHere,
    ownNotesHere, supabase, updateAvailable, healthSyncActions, templateNotes, templates,
  } = args;
  const {
    showSettings, settingsLanding, setShowSettings, settingsSolo, settingsCategory, settingsRow, allNotes, settingsAutoVerify,
    settingsSecurityReason, setShowUpgrade, setImportToast, statsTracker, setView, unsyncedLocal, preselectHealthMetric,
    setPreselectHealthMetric,
  } = shell;
  const { notes, userSettings } = settingsBag;
  const { viewQuota, refreshStorage } = storageQuota;
  const { vaultStorage, displayStorageUsedBytes, setStorageSizeScanTick } = storageSizes;
  const { bridgeStatus, bridgeError, bridgeActivityTick, bridgeControllerRef } = bridgeBag;
  return showSettings && (
    <SettingsShell
      key={settingsLanding}
      onClose={() => setShowSettings(false)}
      solo={settingsSolo}
      initialCategory={settingsCategory}
      initialSetting={settingsRow}
      defaultCategory="stats"
      // The demo has no account to sign out of: the button would only close
      // Settings.
      footer={isDemoMode() ? undefined : (
        <Button
          icon={iconSignOut()}
          className="w-full justify-center"
          onClick={() => { setShowSettings(false); handleSignOutClick(); }}
        >
          {t('settings:account.signOut')}
        </Button>
      )}
      categories={buildSettingsCategories({
        t,
        notes,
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
        resetAllSettings,
        applyImportedTagColors,
        ...gatedExportAll,
        gateTransferExport,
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
        templatesPane: {
          templates: templateNotes,
          onUseTemplate: (tpl) => void templates.handleUseTemplate(tpl),
          onNewTemplate: (targetType) => void templates.handleNewTemplate(targetType),
          onAddStarter: (starter) => void templates.handleAddStarter(starter),
          onEditTemplate: (tpl) => templates.handleEditTemplate(tpl),
          onDuplicateTemplate: (tpl) => void templates.handleDuplicateTemplate(tpl),
          onToggleDefault: (tpl, makeDefault) => {
            const meta = readTemplateMeta(tpl.trackers);
            templates.handleToggleDefault(tpl.id, meta.targetType, makeDefault);
          },
          onDeleteTemplate: (tpl) => void templates.handleDeleteTemplate(tpl),
        },
      })}
    />
  );
}
