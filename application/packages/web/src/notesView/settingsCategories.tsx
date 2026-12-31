import type { FormatBarBoardProps } from '../FormatBarBoard';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { lazyModal } from '../chunkLoad';
import { PasswordGeneratorModal as Generator } from '../PasswordGenerator';
import { vimSettings } from '../vim/loadVimChunk';
import type { TFunction } from 'i18next';
import type { AuthState } from '../auth';
import type { AttachmentStore } from '../attachmentStore';
import type { LocalNote } from '../db';
import { journalOn, type GateExport } from '../notesViewUtils';
import type { FolderDef } from '../folders';
import type { Space } from '../spaces';
import type { ParsedSettingsBackup, SettingsResetScope } from '../settingsBackup';
import type { MergeRestoredSettings } from './useExports';
import type { ImportTarget } from '../import/destination';
import type { ImportTab } from '../import/ImportModal';
import type { ImportModalProps, ImportResultTarget } from '../import/importModal/types';
import type { ImageStore } from '../imageStore';
import type { AppearancePane } from '../AppearanceSheet';
import { exemptOpts } from '../i18nExempt';
import { appSizeSupported } from '../appZoom';
import { mobileWidgetsAvailable, widgetPinnedCandidate } from '../mobileWidgets/avail';
import { Archive, Calendar, ChartBar, CheckSquare, ClipboardText, Compass, CreditCard, Database, Desktop, Devices, Info, Key, Keyboard, Plug, PuzzlePiece, Question, Repeat, ListBullets, Palette, Heartbeat, PencilLine, Shield, Stack, TerminalWindow, Toolbox, Translate, User, type Icon } from '../icons';
import { NinjaIcon } from '../NinjaIcon';
import type { TemplateTargetType } from '../templates/templateMeta';
import type { StarterTemplateDef } from '../templates/starterTemplates';
import type { GalleryTemplate } from '../templates/templateGallery';
import { proUnlocked } from '../demo';
import { FREE_BASE_STORAGE_BYTES, PRO_BASE_STORAGE_BYTES } from '../pricing';
import { commandLineShown } from '../cliRelease';
import type { BridgeRuntimeStatus } from '../bridge/bridgeHost';
import { isPhoneAutofillShown } from '../phoneAutofillRelease';
import { pluginsShown } from '../onDeviceAi';
import { isTouchOnly } from '../touchOnly';
import { activeLocale } from '../languages';
import { helpPath } from '../localeRoutes';
import { endExpiredPinWindow } from '../pin';
import { markRatingDone } from '../ratingPrompt';
import { weekReflectionFor } from '../notesViewUtils';
import type { View } from '../views';
import type { SettingsCategory } from '../SettingsShell';
import { StoragePane } from './StoragePane';
import { ownStorageOpen } from '../ownStorageRelease';
import type { SectionId } from '../settingsSearch/registry';
import { siteHref } from '../siteLinks';
import { loadLocalSettings, settingsBinder, withCredentialChanges, type BindSetting, type UserSettings } from '../userSettings';
import { applyNoteColorChoice, noteColorChoice, type NoteColorChoice } from '../itemStyles';
import type { HealthMetricId } from '../healthSyncTypes';
import type { HealthSyncActions } from '../HealthSyncSection';
import type { ViewMode } from '../viewMode';
import { setDeviceLabel } from '../deviceLabels';
import type { ThemeBuilderTarget } from './useThemeBuilder';
import type { UpgradeTrigger } from '../UpgradeModal';
import type { FeedsControl } from '../calendarFeedUI';
import type { VaultStorageBreakdown } from '../vaultStorage';
import type { SupabaseClient } from '@notes/shared';

export const StatsModal = lazyModal(() => import('../StatsModal').then((m) => m.StatsModal));
export const TemplatesModal = lazyModal(() => import('../templates/TemplatesModal').then((m) => m.TemplatesModal));
export const GraphModal = lazyModal(() => import('../graph/GraphModal').then((m) => m.GraphModal));
export const AboutModal = lazyModal(() => import('../AboutModal').then((m) => m.AboutModal));
const HotkeysPane = lazyModal(() => import('../HotkeysPane').then((m) => m.HotkeysPane));
export const FeedbackModal = lazyModal(() => import('../FeedbackModal').then((m) => m.FeedbackModal));
const BrowserPane = lazyModal(() => import('../BrowserPane').then((m) => m.BrowserPane));
const DownloadsPane = lazyModal(() => import('../DownloadsPane').then((m) => m.DownloadsPane));
const CommandLinePane = lazyModal(() => import('../CommandLinePane').then((m) => m.CommandLinePane));
// Settings > Storage > Your own storage, behind the flag of decision 8 (own-storage.md).
const OwnStorageTab = lazyModal(() => import('../OwnStorageTab').then((m) => m.default));
export const SecurityModal = lazyModal(() => import('../SecurityModal').then((m) => m.SecurityModal));
// New > Generator must open offline even before the first vault item.
// Keep the modal boundary and include its implementation with the shell.
export const PasswordGeneratorModal = lazyModal(async () => Generator);
export const SyncOptionsModal = lazyModal(() => import('../SyncOptionsModal').then((m) => m.SyncOptionsModal));
export const ClipPageModal = lazyModal(() => import('../ClipPageModal').then((m) => m.default));
export const NoteHistoryModal = lazyModal(() => import('../NoteHistoryModal').then((m) => m.NoteHistoryModal));
export const ImportModal = lazyModal(() => import('../import/ImportModal').then((m) => m.ImportModal));
export const MediaViewer = lazyModal(() => import('../MediaViewer').then((m) => m.MediaViewer));
export const PicturePicker = lazyModal(() => import('../PicturePicker').then((m) => m.PicturePicker));
export const PdfEditorModal = lazyModal(() => import('../pdf/PdfEditorModal').then((m) => m.PdfEditorModal));
// The settings window itself, so a failed load is retried as a whole.
export const SettingsShell = lazyModal(() => import('../SettingsWindow').then((m) => m.SettingsWindow));
export const AppearanceSheet = lazyModal(() => import('../AppearanceSheet').then((m) => m.AppearanceSheet));
const ImagesSheet = lazyModal(() => import('../ImagesSheet').then((m) => m.ImagesSheet));
const StorageUsagePane = lazyModal(() => import('../StorageUsagePane').then((m) => m.StorageUsagePane));
const LanguageSheet = lazyModal(() => import('../LanguageSheet').then((m) => m.LanguageSheet));
const DateSheet = lazyModal(() => import('../LanguageSheet').then((m) => m.DateSheet));
const CalendarSettings = lazyModal(() => import('../CalendarSettings').then((m) => m.CalendarSettings));
const DateTimePane = lazyModal(() => import('../DateTimePane').then((m) => m.DateTimePane));
const NinjaPane = lazyModal(() => import('../NinjaGuideTab').then((m) => m.NinjaPane));
const SystemPane = lazyModal(() => import('../SystemPane').then((m) => m.SystemPane));
const PhoneAutofillPane = lazyModal(() => import('../security/PhoneAutofillSection').then((m) => m.PhoneAutofillPane));
const PluginsPane = lazyModal(() => import('../plugins/PluginsPane').then((m) => m.PluginsPane));
const TrackerSettingsPane = lazyModal(() => import('../TrackerConfig').then((m) => m.TrackerSettingsPane));

type Authed = Extract<AuthState, { status: 'authenticated' }>;

/** The overview and quick switcher share these section icons. */
export const SETTINGS_SECTION_ICONS: Record<SectionId, Icon> = {
  stats: ChartBar,
  templates: ClipboardText,
  import: Repeat,
  backup: Archive,
  plan: CreditCard,
  storage: Database,
  security: Shield,
  me: User,
  design: Palette,
  editor: PencilLine,
  tasks: CheckSquare,
  formatBar: Toolbox,
  lists: ListBullets,
  spaces: Stack,
  trackers: Heartbeat,
  language: Translate,
  date: Calendar,
  ninja: Compass,
  hotkeys: Keyboard,
  system: Desktop,
  autofill: Key,
  downloads: Devices,
  plugins: Plug,
  extension: PuzzlePiece,
  commandLine: TerminalWindow,
  about: Info,
  help: Question,
};

function railIcon(id: SectionId) {
  const RailIcon = SETTINGS_SECTION_ICONS[id];
  return <RailIcon size={18} aria-hidden="true" />;
}

type MutateSettings = Parameters<typeof settingsBinder>[1];

function credentialProps(userSettings: UserSettings, mutateSettings: MutateSettings) {
  return {
    userSettings,
    onSettingsChange: (next: UserSettings, base: UserSettings) =>
      mutateSettings((prev) => withCredentialChanges(prev, base, next)),
  };
}

export function syncOptionsProps(userSettings: UserSettings, mutateSettings: MutateSettings) {
  return {
    custodySettings: {
      ...credentialProps(userSettings, mutateSettings),
      hasPin: Boolean(userSettings.pinHash && userSettings.pinSalt),
      pinCredential: `${userSettings.pinHash ?? ''}:${userSettings.pinSalt ?? ''}`,
      pinTimeoutMinutes: userSettings.pinTimeoutMinutes,
    },
    deviceLabels: userSettings.deviceLabels,
    onRenameDevice: (deviceId: string, name: string, serverName: string) =>
      mutateSettings((prev) => ({ ...prev, deviceLabels: setDeviceLabel(prev.deviceLabels, deviceId, name, serverName) })),
  };
}

export function securityProps(userSettings: UserSettings, mutateSettings: MutateSettings) {
  return {
    ...credentialProps(userSettings, mutateSettings),
    pinTimeoutMinutes: userSettings.pinTimeoutMinutes,
    onPinTimeoutChange: (minutes: number) => {
      endExpiredPinWindow(userSettings.pinTimeoutMinutes);
      mutateSettings((prev) => ({ ...prev, pinTimeoutMinutes: minutes }));
    },
    appLockTimeoutMinutes: userSettings.appLockTimeoutMinutes,
    onAppLockTimeoutChange: (minutes: number) =>
      mutateSettings((prev) => ({ ...prev, appLockTimeoutMinutes: minutes })),
  };
}

export function appearanceProps(userSettings: UserSettings, mutateSettings: MutateSettings, bind: BindSetting) {
  return {
    bind,
    editorMode: userSettings.editorMode,
    hiddenViews: userSettings.hiddenViews,
    hiddenInAll: userSettings.hiddenInAll,
    archivedInAll: userSettings.archivedInAll,
    onViewOrderChange: bind('viewOrder').onChange,
    noteColors: noteColorChoice(userSettings.tintNotes, userSettings.noteColorStyle),
    onNoteColorsChange: (next: NoteColorChoice) => mutateSettings((prev) => applyNoteColorChoice(prev, next)),
    customThemes: userSettings.customThemes,
    themeIcons: userSettings.themeIcons,
  };
}

export function importCompletion({ t, setImportToast, mutateSettings, refresh, runSync }: Pick<
  Parameters<typeof buildSettingsCategories>[0], 't' | 'setImportToast' | 'mutateSettings' | 'refresh' | 'runSync'
>): ImportModalProps['onImported'] {
  return async (count, skippedDuplicates, repaired) => {
    // A restore can update or recognize existing notes without adding any.
    setImportToast(
      repaired && (repaired.updated > 0 || repaired.unchanged > 0)
        ? t('toast.restoreSummary', { added: count, updated: repaired.updated, unchanged: repaired.unchanged })
        : skippedDuplicates
          ? [count > 0 ? t('toast.importedSyncing', { count }) : '', t('shell:bookmarks.importSkipped', { count: skippedDuplicates })].filter(Boolean).join(' ')
          : t('toast.importedSyncing', { count }),
    );
    mutateSettings((prev) =>
      prev.importHintDismissed ? prev : { ...prev, importHintDismissed: true },
    );
    await refresh();
    void runSync();
    window.setTimeout(() => setImportToast(null), 4000);
  };
}

/** Rebuild on every render so pane callbacks capture the current view state. */
export function buildSettingsCategories({
  t,
  notes,
  allNotes,
  isNoteLocked,
  userSettings,
  mutateSettings,
  onEditorModeChange,
  viewMode,
  onViewModeChange,
  onToggleHiddenView,
  auth,
  settingsAutoVerify,
  settingsSecurityReason,
  onOpenNote,
  onOpenRewind,
  onOpenImportResult,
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
  exportAllMarkdownZip,
  exportAllHtmlZip,
  exportAllDocxZip,
  exportAllJson,
  exportEncryptedBackup,
  exportEncryptedFullBackup,
  decryptFullBackup,
  exportVault,
  exportVaultZip,
  exportVaultCxf,
  exportVaultCxp,
  exportBookmarks,
  exportContacts,
  exportCalendar,
  exportDrawings,
  exportNotesMarkdownZip,
  gateTransferExport,
  importEncryptedBackup,
  imageStoreRef,
  attachmentStoreRef,
  refresh,
  runSync,
  saveWeekReflection,
  statsTracker,
  onShowTrackerEntries,
  onShowTrackerInCalendar,
  openThemeBuilder,
  formatBarBoard,
  calendarFeeds,
  storageLimitBytes,
  vaultStorage,
  displayStorageUsedBytes,
  ownFilesHere,
  ownNotesHere,
  storageReport,
  onResolveStorageImageSizes,
  onOpenTrashFromSettings,
  onOpenFilesFromSettings,
  supabase,
  onRefreshStorage,
  updateAvailable,
  unsyncedLocal,
  preselectHealthMetric,
  onConsumePreselectHealthMetric,
  healthSyncActions,
  bridgeState,
  templatesPane,
  trackersVisible = true,
  sharedSpaceOnly = false,
}: {
  t: TFunction;
  notes: LocalNote[];
  /** Every item, the ones of a shut section too: the import duplicate check
   *  and the exports read the whole store (the exports ask for the PIN). */
  allNotes: LocalNote[];
  /** The view's lock predicate, for the readers of a journal's trackers. */
  isNoteLocked: (n: LocalNote) => boolean;
  userSettings: UserSettings;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  /** Sets userSettings.editorMode AFTER flushing buffered body edits -
   *  the mode swap remounts the open note's editor from selected.body.
   *  Built in NotesView; never write editorMode through mutateSettings. */
  onEditorModeChange: (m: 'formatted' | 'markdown') => void;
  /** This device's layout choice (`viewMode.ts`), never the synced value. */
  viewMode: ViewMode;
  onViewModeChange: (m: ViewMode) => void;
  /** Switches one view off, or back on, in the sidebar or in the All list.
   *  Built in NotesView because hiding the OPEN view also leaves it, which
   *  this module cannot do; never write hiddenViews/hiddenInAll through
   *  mutateSettings. */
  onToggleHiddenView: (field: 'hiddenViews' | 'hiddenInAll', key: View) => void;
  auth: Authed;
  settingsAutoVerify: boolean;
  /** Why Security opened, when Protect sent the user to set a PIN. */
  settingsSecurityReason?: 'protect';
  /** ID & Sync's "Open" for a note the last pass could not push. */
  onOpenNote: (id: string) => void;
  onOpenRewind: () => void;
  /** Post-import navigation to a new Custom item or the Custom items category. */
  onOpenImportResult?: (target: ImportResultTarget) => void;
  setShowSettings: Dispatch<SetStateAction<boolean>>;
  setShowUpgrade: (next: { trigger: UpgradeTrigger }) => void;
  setImportToast: Dispatch<SetStateAction<string | null>>;
  handleSignOutClick: () => void;
  mergeImportedFolders: (
    incoming: FolderDef[],
    originalIds?: ReadonlyMap<string, string>,
    rootParent?: string | null,
    space?: Space,
  ) => { idMap: Map<string, string>; created: string[] };
  importTarget: ImportTarget | undefined;
  createImportFolder: (name: string) => { id: string; created: boolean } | null;
  undoImportedFolders: (ids: readonly string[]) => void;
  applyImportedTagColors: (colors: Map<string, string>) => void;
  mergeRestoredSettings: MergeRestoredSettings;
  exportSettingsBackup: () => Promise<boolean>;
  restoreSettingsBackup: (parsed: ParsedSettingsBackup) => Promise<void>;
  resetAllSettings: (scope: SettingsResetScope) => Promise<void>;
  exportAllMarkdownZip: (ns: LocalNote[]) => Promise<void>;
  exportAllHtmlZip: (ns: LocalNote[]) => Promise<void>;
  exportAllDocxZip: (ns: LocalNote[]) => Promise<void>;
  exportAllJson: (ns: LocalNote[]) => Promise<void>;
  exportEncryptedBackup: (ns: LocalNote[]) => Promise<void>;
  exportEncryptedFullBackup: (ns: LocalNote[]) => Promise<void>;
  decryptFullBackup: (file: File, foreignPhrase?: string) => Promise<File>;
  exportVault: (ns: LocalNote[]) => Promise<void>;
  exportVaultZip?: (ns: LocalNote[]) => Promise<void>;
  exportVaultCxf: (ns: LocalNote[]) => Promise<void>;
  exportVaultCxp: (ns: LocalNote[]) => Promise<void>;
  exportBookmarks: (ns: LocalNote[]) => Promise<void>;
  exportContacts: (ns: LocalNote[]) => Promise<void>;
  exportCalendar: (ns: LocalNote[]) => Promise<void>;
  /** The gated drawings export; without it the Drawings card is not drawn. */
  exportDrawings?: (ns: LocalNote[]) => Promise<void>;
  exportNotesMarkdownZip: (ns: LocalNote[]) => Promise<void>;
  /** The fresh-PIN gate for the Places and Trackers exports. */
  gateTransferExport: GateExport;
  importEncryptedBackup: (file: File, foreignPhrase?: string) => Promise<{ imported: number; updated: number; unchanged: number }>;
  imageStoreRef: MutableRefObject<ImageStore | null>;
  attachmentStoreRef: MutableRefObject<AttachmentStore | null>;
  refresh: () => Promise<LocalNote[]>;
  runSync: () => Promise<void>;
  /** Writes the weekly reflection, creating the Monday entry if needed. */
  saveWeekReflection: (text: string) => Promise<void>;
  /** The tracker page Statistics opens on (a door from Journals or the Calendar). */
  statsTracker: string | null;
  /** A tracker page's "See entries" and "Show in Calendar". */
  onShowTrackerEntries: (id: string) => void;
  onShowTrackerInCalendar: (id: string) => void;
  /** Closes Settings and opens the theme builder. */
  openThemeBuilder: (target: ThemeBuilderTarget) => void;
  formatBarBoard: FormatBarBoardProps;
  /** The subscribed calendars, with each one's space: the one control
   *  NotesView builds, so Settings writes what the calendar writes. */
  calendarFeeds: FeedsControl;
  /** The account's total storage limit in bytes, for the Images live preview. */
  storageLimitBytes?: number;
  /** Local vault storage breakdown shown on Settings > Storage > Usage and
   *  used as the headline ring figure on Settings > Storage. */
  vaultStorage: VaultStorageBreakdown;
  /** Display byte total for the Storage ring (falls back to server quota until
   *  initial sync lands). */
  displayStorageUsedBytes?: number;
  /** The account's files are in its own storage. */
  ownFilesHere?: boolean;
  /** Step 3: its notes, their history and its settings are there too (a developer build only). */
  ownNotesHere?: boolean;
  /** Server + local storage totals for ID & Sync's Support report. */
  storageReport?: { serverNotesBytes: number; serverFilesBytes: number; localBytes?: number };
  /** Resolve any uncached remote image sizes when Storage > Usage opens. */
  onResolveStorageImageSizes?: () => void;
  /** Navigate to Trash or Files from Settings > Storage > Usage. */
  onOpenTrashFromSettings?: () => void;
  onOpenFilesFromSettings?: () => void;
  /** Supabase client + quota refresh for inspecting/clearing removed files in Note History. */
  supabase: SupabaseClient;
  onRefreshStorage?: () => void;
  /** Outstanding desktop/direct-APK update version, for the About row's dot. */
  updateAvailable?: string | null;
  /** True when the vault is local-only or never-synced with Sync paused. */
  unsyncedLocal?: boolean;
  /** Optional metric pre-selected when opening Health Sync from Door 1. */
  preselectHealthMetric?: HealthMetricId;
  /** Clears `preselectHealthMetric` once consumed so switching Tracker tabs never re-adds it. */
  onConsumePreselectHealthMetric?: () => void;
  /** Manual sync/backfill actions wired from NotesView for Health Sync. */
  healthSyncActions?: HealthSyncActions;
  /** Live desktop bridge status + listener sync hook for Settings > CLI. */
  bridgeState?: {
    status: BridgeRuntimeStatus;
    error: string | null;
    activityTick: number;
    syncListener: (opts?: { manual?: boolean }) => Promise<void>;
  };
  /** Templates manager embedded directly inside Settings > Templates. */
  templatesPane: {
    templates: readonly LocalNote[];
    onUseTemplate: (tpl: LocalNote) => void;
    onNewTemplate: (targetType?: TemplateTargetType) => void;
    onImportTemplates: (files: File[]) => void;
    onAddStarter: (starter: StarterTemplateDef) => void;
    onUseGalleryTemplate: (tpl: GalleryTemplate) => void;
    onSaveGalleryTemplate: (tpl: GalleryTemplate) => void;
    onEditTemplate: (tpl: LocalNote) => void;
    onDuplicateTemplate: (tpl: LocalNote) => void;
    onToggleDefault: (tpl: LocalNote, makeDefault: boolean) => void;
    onDeleteTemplate: (tpl: LocalNote) => void;
  };
  /** Whether trackers are visible in the current private space view. */
  trackersVisible?: boolean;
  /** When a Shared Space is open, expose only harmless global preferences. */
  sharedSpaceOnly?: boolean;
}): SettingsCategory[] {
  const bind = settingsBinder(userSettings, mutateSettings);
  // Design, Editor and Lists are three panes of one sheet, one Settings
  // entry each.
  const appearancePane = (pane: AppearancePane, initialTab?: string, onOpenPlugins?: () => void, onOpenQuickTasks?: () => void, onOpenSpaces?: () => void) => (
    <AppearanceSheet
      onOpenPlugins={onOpenPlugins}
      onOpenSpaces={onOpenSpaces}
      onOpenQuickTasks={onOpenQuickTasks}
      embedded
      pane={pane}
      initialTab={initialTab}
      isPro={auth.isPro ?? false}
      viewMode={viewMode}
      onViewModeChange={onViewModeChange}
      {...appearanceProps(userSettings, mutateSettings, bind)}
      onEditorModeChange={onEditorModeChange}
      formatBar={formatBarBoard}
      onToggleHidden={onToggleHiddenView}
      onOpenUpgrade={(trigger) => setShowUpgrade({ trigger: trigger ?? 'theme' })}
      onClose={() => setShowSettings(false)}
      onCustomThemesChange={(update) => mutateSettings((prev) => ({ ...prev, customThemes: update(prev.customThemes) }))}
      onThemeIconsChange={(update) => mutateSettings((prev) => ({ ...prev, themeIcons: update(prev.themeIcons) }))}
      onOpenThemeBuilder={openThemeBuilder}
    />
  );

  // The browser extension's key entries, for the device list and Apps.
  const extensionKeys = {
    readKeys: () => loadLocalSettings().extensionKeys,
    saveKeys: (update: (keys: UserSettings['extensionKeys']) => UserSettings['extensionKeys']) =>
      mutateSettings((prev) => ({ ...prev, extensionKeys: update(prev.extensionKeys) })),
  };

  // Transfer and Backup are two pages of one window, each with its own tabs.
  const importPane = (section: 'transfer' | 'backup', initialTab?: string, onOpenHealthSync?: () => void) => (
    <ImportModal
      // Both pages draw this component in the same place: without the key,
      // React keeps one page's open tab when the other opens.
      key={section}
      embedded
      onClose={() => setShowSettings(false)}
      onOpenImportResult={onOpenImportResult}
      section={section}
      initialTab={initialTab as ImportTab | undefined}
      onOpenHealthSync={onOpenHealthSync}
      notes={allNotes}
      isNoteLocked={isNoteLocked}
      gateExport={gateTransferExport}
      calendarFeeds={calendarFeeds}
      onImportFolders={mergeImportedFolders}
      importTarget={importTarget}
      onCreateImportFolder={createImportFolder}
      onUndoImportFolders={undoImportedFolders}
      onImportSettings={mergeRestoredSettings}
      onImportTagColors={applyImportedTagColors}
      onExportAllMdZip={(ns) => void exportAllMarkdownZip(ns)}
      onExportAllHtmlZip={(ns) => void exportAllHtmlZip(ns)}
      onExportAllDocxZip={(ns) => void exportAllDocxZip(ns)}
      onExportAllJson={exportAllJson}
      onExportEncrypted={exportEncryptedBackup}
      onExportEncryptedZip={(ns) => void exportEncryptedFullBackup(ns)}
      onExportSettingsBackup={async () => {
        const saved = await exportSettingsBackup();
        if (!saved) return false;
        setImportToast(t('importExport:settingsBackup.exportedToast'));
        window.setTimeout(() => setImportToast(null), 4000);
        return true;
      }}
      onRestoreSettingsBackup={async (parsed) => {
        await restoreSettingsBackup(parsed);
        setImportToast(t('importExport:settingsBackup.restoredToast'));
        void runSync();
        window.setTimeout(() => setImportToast(null), 4000);
      }}
      onResetSettings={async (scope) => {
        await resetAllSettings(scope);
        setImportToast(
          t(scope === 'all' ? 'importExport:settingsReset.resetAllToast' : 'importExport:settingsReset.resetDeviceToast'),
        );
        if (scope === 'all') void runSync();
        window.setTimeout(() => setImportToast(null), 4000);
      }}
      decryptFullBackup={decryptFullBackup}
      onExportVault={exportVault}
      onExportVaultZip={exportVaultZip}
      onExportVaultCxf={exportVaultCxf}
      onCxpExport={exportVaultCxp}
      onExportBookmarks={exportBookmarks}
      onExportContacts={exportContacts}
      onExportCalendar={exportCalendar}
      onExportDrawings={exportDrawings && ((ns) => void exportDrawings(ns))}
      onExportNotesMdZip={(ns) => void exportNotesMarkdownZip(ns)}
      wellness={trackersVisible ? {
        isNoteLocked,
        trackerSettings: userSettings.trackerSettings,
        factors: userSettings.factors,
        medications: userSettings.medications,
        isPro: auth.isPro,
        onOpenUpgrade: () => setShowUpgrade({ trigger: null }),
      } : undefined}
      onImportEncrypted={importEncryptedBackup}
      onBlobsRestored={() => {
        imageStoreRef.current?.processPendingUploads().catch((err) =>
          console.warn('[imageStore] post-restore processPendingUploads failed:', err),
        );
        attachmentStoreRef.current?.processPendingUploads().catch((err) =>
          console.warn('[attachmentStore] post-restore processPendingUploads failed:', err),
        );
      }}
      onImported={importCompletion({ t, setImportToast, mutateSettings, refresh, runSync })}
    />
  );

  const categories: SettingsCategory[] = [
            {
              id: 'stats',
              label: t('settings.statsLabel'),
              icon: railIcon('stats'),
              render: ({ initialTab, navigate }) => (
                <StatsModal
                  onOpenRewind={onOpenRewind}
                  onOpenWellnessExport={trackersVisible ? () => navigate('import', 'wellness') : undefined}
                  embedded
                  trackersVisible={trackersVisible}
                  initialTab={initialTab === 'wellness' || initialTab === 'writing' || initialTab === 'medication' || initialTab === 'mood' ? initialTab : 'overview'}
                  {...(trackersVisible && statsTracker ? { initialTracker: statsTracker } : {})}
                  onShowEntries={onShowTrackerEntries}
                  onShowInCalendar={onShowTrackerInCalendar}
                  notes={notes}
                  isNoteLocked={isNoteLocked}
                  // Deleted medications included on purpose: their log
                  // entries already count toward adherence, and without the
                  // template nothing can resolve the id back into a name.
                  medications={userSettings.medications}
                  notesCreated={userSettings.notesCreated}
                  writingDays={userSettings.writingDays?.dates}
                  firstSeenAt={userSettings.firstSeenAt}
                  trackerSettings={userSettings.trackerSettings}
                  factors={userSettings.factors}
                  onOpenDay={(date) => {
                    const entry = journalOn(notes, date);
                    if (!entry) return;
                    setShowSettings(false);
                    onOpenNote(entry.id);
                  }}
                  isPro={auth.isPro}
                  onOpenUpgrade={() => setShowUpgrade({ trigger: null })}
                  onClose={() => setShowSettings(false)}
                  {...weekReflectionFor(notes, isNoteLocked, (text) => void saveWeekReflection(text))}
                />
              ),
            },
            {
              id: 'templates',
              label: t('templates.title'),
              icon: railIcon('templates'),
              render: () => (
                <TemplatesModal
                  embedded
                  mode="create"
                  templates={templatesPane.templates}
                  defaultTemplates={userSettings.defaultTemplates}
                  isPro={proUnlocked(auth.isPro)}
                  onSelectTemplate={(tpl) => { setShowSettings(false); templatesPane.onUseTemplate(tpl); }}
                  onNewTemplate={(targetType) => { setShowSettings(false); templatesPane.onNewTemplate(targetType); }}
                  onImportTemplates={(files) => { setShowSettings(false); templatesPane.onImportTemplates(files); }}
                  onAddStarter={(starter) => { setShowSettings(false); templatesPane.onAddStarter(starter); }}
                  onUseGalleryTemplate={(tpl) => { setShowSettings(false); templatesPane.onUseGalleryTemplate(tpl); }}
                  onSaveGalleryTemplate={(tpl) => { setShowSettings(false); templatesPane.onSaveGalleryTemplate(tpl); }}
                  onEditTemplate={(tpl) => { setShowSettings(false); templatesPane.onEditTemplate(tpl); }}
                  onDuplicateTemplate={(tpl) => { setShowSettings(false); templatesPane.onDuplicateTemplate(tpl); }}
                  onToggleDefault={templatesPane.onToggleDefault}
                  onDeleteTemplate={templatesPane.onDeleteTemplate}
                  onClose={() => setShowSettings(false)}
                />
              ),
            },
            {
              id: 'import',
              label: t('settings.importLabel'),
              icon: railIcon('import'),
              render: ({ initialTab, navigate }) => importPane('transfer', initialTab, () => navigate('trackers', 'health')),
            },
            {
              id: 'backup',
              label: t('settings.backupLabel'),
              icon: railIcon('backup'),
              render: ({ initialTab }) => importPane('backup', initialTab),
            },
            {
              id: 'storage',
              label: t('settings.storageLabel'),
              icon: railIcon('storage'),
              render: ({ initialTab, navigate }) => (
                <StoragePane
                  initialTab={initialTab}
                  storage={({ openUsage, openImages, openOwn }) => (
                    <SyncOptionsModal
                      embedded
                      tab="storage"
                      onSyncNow={runSync}
                      onOpenNote={onOpenNote}
                      onOpenImageSettings={openImages}
                      onOpenUsage={openUsage}
                      vaultUsedBytes={displayStorageUsedBytes}
                      localStorageBytes={vaultStorage.totalBytes}
                      storageReport={storageReport}
                      onOpenOwnStorage={openOwn}
                      onOpenSync={() => navigate('me', 'overview')}
                      onClose={() => setShowSettings(false)}
                      onOpenUpgrade={() => setShowUpgrade({ trigger: 'storage' })}
                      onSignOut={handleSignOutClick}
                    />
                  )}
                  usage={
                    <StorageUsagePane
                      breakdown={vaultStorage}
                      filesElsewhere={ownFilesHere}
                      notesElsewhere={ownNotesHere}
                      maxBytes={(auth.localOnly || unsyncedLocal) ? null : (storageLimitBytes ?? (proUnlocked(auth.isPro) ? PRO_BASE_STORAGE_BYTES : FREE_BASE_STORAGE_BYTES))}
                      isPro={auth.isPro}
                      localOnly={auth.localOnly === true || Boolean(unsyncedLocal)}
                      onOpenNote={onOpenNote}
                      onOpenTrash={onOpenTrashFromSettings}
                      onOpenFiles={onOpenFilesFromSettings}
                      onResolveImageSizes={onResolveStorageImageSizes}
                      historyContext={{
                        supabase,
                        pubkey: auth.pubkey,
                        encryptionKey: auth.encryptionKey,
                        imageStore: imageStoreRef.current,
                        onSyncBeforeClear: runSync,
                        onCleared: onRefreshStorage,
                      }}
                    />
                  }
                  images={
                    <ImagesSheet
                      spaceSaver={userSettings.imageSpaceSaver}
                      spaceSaverLevel={userSettings.imageSpaceSaverLevel}
                      stripMetadata={userSettings.imageStripMetadata}
                      photoLocation={userSettings.imagePhotoLocation}
                      contactCeiling={userSettings.imageContactCeiling}
                      storageLimitBytes={storageLimitBytes ?? (proUnlocked(auth.isPro) ? PRO_BASE_STORAGE_BYTES : FREE_BASE_STORAGE_BYTES)}
                      onChange={(field, value) => mutateSettings((prev) => ({ ...prev, [field]: value }))}
                      onSpaceSaverLevelChange={(level) => mutateSettings((prev) => ({ ...prev, imageSpaceSaverLevel: level }))}
                    />
                  }
                  own={({ openUsage }) => <OwnStorageTab onOpenSync={() => navigate('me', 'overview')} isPro={auth.isPro} onUpgrade={() => setShowUpgrade({ trigger: 'storage' })} onShowLargest={openUsage} canStart={ownStorageOpen()} />}
                />
              ),
            },
            {
              id: 'design',
              label: t('common:palette.groups.themes'),
              icon: railIcon('design'),
              render: () => appearancePane('design'),
            },
            {
              id: 'editor',
              label: t('settings.editorLabel'),
              icon: railIcon('editor'),
              render: ({ initialTab, navigate }) => appearancePane('editor', initialTab, () => navigate('plugins')),
            },
            {
              id: 'tasks',
              label: t('shell:tagsRail.tasks'),
              icon: railIcon('tasks'),
              render: ({ initialTab, navigate }) =>
                appearancePane('tasks', initialTab, undefined, () => navigate('ninja', 'tasks')),
            },
            {
              id: 'formatBar',
              label: t('settings.formatBarLabel'),
              icon: railIcon('formatBar'),
              render: ({ initialTab }) => appearancePane('formatBar', initialTab),
            },
            {
              id: 'lists',
              label: t('settings.listsLabel'),
              icon: railIcon('lists'),
              render: ({ initialTab, navigate }) => appearancePane('lists', initialTab, undefined, undefined, () => navigate('spaces', 'private')),
            },
            {
              id: 'spaces',
              label: t('settings:appearance.spacesTitle'),
              icon: railIcon('spaces'),
              render: ({ initialTab }) => appearancePane('spaces', initialTab),
            },
            ...(trackersVisible ? [{
              id: 'trackers',
              label: t('settings.trackersLabel'),
              icon: railIcon('trackers'),
              render: ({ initialTab, navigate }: { initialTab?: string; navigate: (id: string, tab?: string, setting?: string) => void }) => (
                <TrackerSettingsPane
                  initialTab={initialTab}
                  settings={userSettings.trackerSettings}
                  onChange={bind('trackerSettings').onChange}
                  factors={userSettings.factors}
                  onFactorsChange={bind('factors').onChange}
                  customHabits={userSettings.customHabits}
                  onCustomHabitsChange={bind('customHabits').onChange}
                  medications={userSettings.medications}
                  onMedicationsChange={bind('medications').onChange}
                  isPro={auth.isPro}
                  onOpenUpgrade={() => setShowUpgrade({ trigger: null })}
                  onOpenReminderTitles={() => navigate('date', 'calendar', 'calendar.reminderTitles')}
                  preselectHealthMetric={preselectHealthMetric}
                  onConsumePreselectHealthMetric={onConsumePreselectHealthMetric}
                  healthSyncActions={healthSyncActions}
                />
              ),
            }] : []),
            {
              id: 'language',
              label: t('settings.languageLabel'),
              icon: railIcon('language'),
              render: ({ navigate }) => <LanguageSheet embedded onOpenDateFormat={sharedSpaceOnly ? undefined : () => navigate('date', 'format')} />,
            },
            {
              id: 'date',
              label: t('settings.calendarLabel'),
              icon: railIcon('date'),
              render: ({ initialTab, navigate }) => (
                <DateTimePane
                  initialTab={initialTab}
                  format={
                    <DateSheet
                      journal={{
                        format: userSettings.journalTitleFormat,
                        onFormatChange: bind('journalTitleFormat').onChange,
                        suffix: userSettings.journalTitleSuffix,
                        onSuffixChange: bind('journalTitleSuffix').onChange,
                        pattern: userSettings.journalTitlePattern,
                        onPatternChange: bind('journalTitlePattern').onChange,
                        types: userSettings.dateTitleTypes,
                        onTypesChange: bind('dateTitleTypes').onChange,
                      }}
                      dateOrder={userSettings.dateOrder}
                      onDateOrderChange={bind('dateOrder').onChange}
                      clock={userSettings.clock}
                      onClockChange={bind('clock').onChange}
                      measurementUnits={userSettings.measurementUnits}
                      onMeasurementUnitsChange={bind('measurementUnits').onChange}
                    />
                  }
                  calendar={
                    <CalendarSettings
                      onOpenQuickEvents={() => navigate('ninja', 'events')}
                      value={userSettings.calendar}
                      onChange={bind('calendar').onChange}
                      weekStart={userSettings.weekStart}
                      onWeekStartChange={bind('weekStart').onChange}
                      alertsUnlocked={proUnlocked(auth.isPro)}
                      showPro={!auth.isPro}
                      onUpgrade={() => setShowUpgrade({ trigger: 'alerts' })}
                      feeds={calendarFeeds}
                      appLockEnabled={userSettings.appLockEnabled}
                      trackersVisible={trackersVisible}
                    />
                  }
                />
              ),
            },
            {
              id: 'plan',
              label: t('settings.planLabel'),
              icon: railIcon('plan'),
              render: ({ navigate, initialTab }) => (
                <SyncOptionsModal
                  embedded
                  tab="plan"
                  initialSection={initialTab === 'connectedAccounts' || initialTab === 'keyCustody' ? initialTab : 'overview'}
                  {...syncOptionsProps(userSettings, mutateSettings)}
                  onOpenPhrase={() => navigate('security', 'phrase')}
                  onOpenSync={() => navigate('me', 'overview')}
                  onOpenRating={() => navigate('about', 'rating')}
                  onSyncNow={runSync}
                  onOpenNote={onOpenNote}
                  onClose={() => setShowSettings(false)}
                  onOpenUpgrade={() => setShowUpgrade({ trigger: null })}
                  onSignOut={handleSignOutClick}
                />
              ),
            },
            {
              id: 'security',
              label: t('settings.securityLabel'),
              icon: railIcon('security'),
              render: ({ initialTab, navigate }) => (
                <SecurityModal
                  embedded phrase={auth.phrase} bind={bind} pubkey={auth.pubkey}
                  defaultTab={initialTab === 'vault' || initialTab === 'biometric' || initialTab === 'phrase' || initialTab === 'twoFactor' || initialTab === 'passkeys' ? initialTab : 'pin'}
                  reason={settingsSecurityReason}
                  {...securityProps(userSettings, mutateSettings)}
                  onClose={() => setShowSettings(false)}
                  onOpenCustody={() => navigate('plan', 'keyCustody')}
                  onOpenSync={() => navigate('me', 'overview')}
                  onOpenPhotoLocation={() => navigate('storage', 'images', 'images.photoLocation')}
                  onOpenAutoLocation={() => navigate('editor', 'behavior', 'appearance.autoLocationNotes')}
                  onOpenReminderTitles={() => navigate('date', 'calendar', 'calendar.reminderTitles')}
                />
              ),
            },
            {
              id: 'me',
              label: t('settings.accountLabel', exemptOpts('notes:settings.accountLabel')),
              icon: railIcon('me'),
              render: ({ initialTab, navigate }) => (
                <SyncOptionsModal
                  embedded
                  tab="me"
                  initialMeSection={initialTab === 'dms' ? 'dms' : undefined}
                  onSyncNow={runSync}
                  onOpenNote={onOpenNote}
                  localStorageBytes={vaultStorage.totalBytes}
                  storageReport={storageReport}
                  onOpenSync={() => navigate('me', 'overview')}
                  onOpenAutoBackup={() => navigate('backup', 'automatic')}
                  autoVerify={settingsAutoVerify}
                  onClose={() => setShowSettings(false)}
                  onOpenUpgrade={() => setShowUpgrade({ trigger: null })}
                  onSignOut={handleSignOutClick}
                />
              ),
            },
            {
              id: 'ninja',
              label: t('common:quickSwitcher.jumpTo'),
              icon: <NinjaIcon size={18} />,
              render: ({ initialTab }) => <NinjaPane initialTab={initialTab} sharedSpaceOnly={sharedSpaceOnly} />,
            },
            ...(isTouchOnly() ? [] : [{
              id: 'hotkeys',
              label: t('landing:about.tabs.hotkeys'),
              icon: railIcon('hotkeys'),
              render: ({ initialTab }: { initialTab?: string }) => (
                <HotkeysPane
                  initialTab={initialTab}
                  isPro={auth.isPro ?? false}
                  onOpenUpgrade={(trigger) => setShowUpgrade({ trigger })}
                  vim={vimSettings()}
                />
              ),
            }]),
            // Native app system settings: desktop startup/tray/Ninja/Open with + native App icon.
            ...(appSizeSupported() ? [{
              id: 'system',
              label: t('settings:system.railLabel'),
              icon: railIcon('system'),
              render: ({ navigate }: { navigate: (id: string, tab?: string, settingId?: string) => void }) => (
                <SystemPane
                  appLockEnabled={userSettings.appLockEnabled} sharedSpaceOnly={sharedSpaceOnly}
                  onOpenStartView={sharedSpaceOnly ? undefined : () => navigate('lists', 'general', 'appearance.startView')}
                  pinnedNoteCandidates={mobileWidgetsAvailable() && !sharedSpaceOnly ? notes.filter(n => widgetPinnedCandidate(n, {
                    userSettings, sharedSpaceOnly, protectedViews: userSettings.protectedViews, isItemProtected: isNoteLocked,
                  })) : []}
                />
              ),
            }] : []),
            // Phone Autofill & Passkeys (iOS & Android only): own top-level entry under Apps & device.
            ...(isPhoneAutofillShown() ? [{
              id: 'autofill',
              label: t('security:phoneAutofill.heading'),
              icon: railIcon('autofill'),
              render: ({ navigate }: { navigate: (id: string, tab?: string) => void }) => (
                <PhoneAutofillPane
                  phrase={auth.phrase}
                  pubkey={auth.pubkey}
                  isPro={auth.isPro}
                  onOpenPin={() => navigate('security', 'pin')}
                />
              ),
            }] : []),
            // Settings > Apps, Plugins, and Browser: direct top-level panes.
            {
              id: 'downloads',
              label: t('settings:downloads.appsTab'),
              icon: railIcon('downloads'),
              badgeTip: updateAvailable ? t('common:updateToast.available') : undefined,
              render: () => <DownloadsPane />,
            },
            ...(pluginsShown() ? [{
              id: 'plugins',
              label: t('settings.pluginsLabel'),
              icon: railIcon('plugins'),
              render: () => (
                <PluginsPane
                  isPro={auth.isPro}
                  onUpgrade={(trigger: UpgradeTrigger) => setShowUpgrade({ trigger })}
                  linkSuggestions={userSettings.linkSuggestions}
                  onLinkSuggestionsChange={bind('linkSuggestions').onChange}
                />
              ),
            }] : []),
            {
              id: 'extension',
              label: t('settings:devices.browser'),
              title: t('shell:apps.title'),
              icon: railIcon('extension'),
              render: ({ navigate }) => (
                <BrowserPane
                  extensionKeys={extensionKeys}
                  isPro={auth.isPro}
                  onUpgrade={() => setShowUpgrade({ trigger: 'browsers' })}
                  onOpenSync={() => navigate('me', 'overview')}
                />
              ),
            },
            ...(commandLineShown() ? [{
              id: 'commandLine',
              label: t('shell:cli.railLabel'),
              title: t('shell:cli.title'),
              icon: railIcon('commandLine'),
              render: ({ navigate }: { navigate: (id: string, tab?: string) => void }) => (
                <CommandLinePane
                  extensionKeys={extensionKeys}
                  settings={userSettings}
                  mutateSettings={mutateSettings}
                  createFolder={createImportFolder}
                  isPro={auth.isPro}
                  account={auth.pubkey}
                  notes={allNotes}
                  bridgeState={bridgeState}
                  onUpgrade={() => setShowUpgrade({ trigger: 'cli' })}
                  onOpenSync={() => navigate('me', 'overview')}
                  onOpenSystem={() => navigate('system')}
                />
              ),
            }] : []),
            {
              id: 'about',
              label: t('settings.aboutLabel'),
              icon: railIcon('about'),
              badgeTip: updateAvailable ? t('common:updateToast.available') : undefined,
              render: ({ initialTab }) => (
                <AboutModal
                  embedded
                  isPro={auth.isPro === true}
                  onRated={() => mutateSettings(markRatingDone)}
                  onClose={() => setShowSettings(false)}
                  initialTab={initialTab === 'rating' ? initialTab : 'about'}
                />
              ),
            },
            {
              // Link row, not a pane: the static /help site is the only FAQ
              // renderer, so this opens the browser rather than duplicating
              // it in-app.
              id: 'help',
              label: t('settings.helpLabel'),
              icon: railIcon('help'),
              href: siteHref(helpPath(activeLocale())),
            },
          ];
  if (!sharedSpaceOnly) return categories;
  return categories.filter((c) => GLOBAL_PREF_SECTIONS.has(c.id));
}

export const GLOBAL_PREF_SECTIONS: ReadonlySet<string> = new Set([
  'design', 'editor', 'formatBar', 'language', 'ninja', 'hotkeys', 'system', 'about', 'help',
]);
