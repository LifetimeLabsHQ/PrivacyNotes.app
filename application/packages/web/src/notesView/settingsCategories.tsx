import type { FormatBarBoardProps } from '../FormatBarBoard';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { lazyModal, lazyPart } from '../chunkLoad';
import type { TFunction } from 'i18next';
import type { AuthState } from '../auth';
import type { AttachmentStore } from '../attachmentStore';
import type { LocalNote } from '../db';
import { journalOn, type GateExport } from '../notesViewUtils';
import type { FolderDef } from '../folders';
import type { Space } from '../spaces';
import type { ParsedSettingsBackup, SettingsResetScope } from '../settingsBackup';
import type { RawCarriedSettings } from '../backupRestore';
import type { ImportTarget } from '../import/destination';
import type { ImportTab } from '../import/ImportModal';
import type { ImageStore } from '../imageStore';
import type { AppearancePane } from '../AppearanceSheet';
import { exemptOpts } from '../i18nExempt';
import { appSizeSupported } from '../appZoom';
import { Archive, Calendar, ChartBar, CheckSquare, ClipboardText, CreditCard, Database, Desktop, DownloadSimple, Info, Key, Keyboard, Question, Repeat, ListBullets, Palette, Heartbeat, PencilLine, Shield, TerminalWindow, Toolbox, Translate, User, type Icon } from '../icons';
import { NinjaIcon } from '../NinjaIcon';
import type { TemplateTargetType } from '../templates/templateMeta';
import type { StarterTemplateDef } from '../templates/starterTemplates';
import { proUnlocked } from '../demo';
import { FREE_BASE_STORAGE_BYTES, PRO_BASE_STORAGE_BYTES } from '../pricing';
import { commandLineShown } from '../cliRelease';
import type { BridgeRuntimeStatus } from '../bridge/bridgeHost';
import { isPhoneAutofillShown } from '../phoneAutofillRelease';
import { pluginsShown } from '../onDeviceAi';
import { isTouchOnly } from '../touchOnly';
import { activeLocale } from '../languages';
import { helpPath } from '../localeRoutes';
import { updateNote } from '../notesRepo';
import { endExpiredPinWindow } from '../pin';
import { weekReflectionFor } from '../notesViewUtils';
import type { View } from '../views';
import type { SettingsCategory } from '../SettingsShell';
import { StoragePane } from './StoragePane';
import { ownStorageOpen } from '../ownStorageRelease';
import type { SectionId } from '../settingsSearch/registry';
import { siteHref } from '../siteLinks';
import { loadLocalSettings, settingsBinder, withCredentialChanges, type UserSettings } from '../userSettings';
import { applyNoteColorChoice, noteColorChoice } from '../itemStyles';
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
export const PasswordGeneratorModal = lazyModal(() => import('../PasswordGenerator').then((m) => m.PasswordGeneratorModal));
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
const NinjaEventsTab = lazyPart(() => import('../NinjaGuideTab').then((m) => m.NinjaEventsTab));
const SystemPane = lazyModal(() => import('../SystemPane').then((m) => m.SystemPane));
const PhoneAutofillPane = lazyModal(() => import('../security/PhoneAutofillSection').then((m) => m.PhoneAutofillPane));
const PluginsPane = lazyModal(() => import('../plugins/PluginsPane').then((m) => m.PluginsPane));
const TrackerSettingsPane = lazyModal(() => import('../TrackerConfig').then((m) => m.TrackerSettingsPane));

type Authed = Extract<AuthState, { status: 'authenticated' }>;

/** Each section's rail icon. The quick switcher draws it beside a setting. */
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
  trackers: Heartbeat,
  language: Translate,
  date: Calendar,
  hotkeys: Keyboard,
  system: Desktop,
  autofill: Key,
  downloads: DownloadSimple,
  commandLine: TerminalWindow,
  about: Info,
  help: Question,
};

function railIcon(id: SectionId) {
  const RailIcon = SETTINGS_SECTION_ICONS[id];
  return <RailIcon size={18} aria-hidden="true" />;
}

/**
 * Build the SettingsShell categories array. Called inline where the array
 * literal used to sit - fresh on every render, deliberately NOT memoized:
 * the renders close over live view state, and a memoized array would hold
 * stale closures (same rule as contextMenus).
 */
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
   *  mutateSettings. Spec: docs/internal/specs/sidebar-views.md */
  onToggleHiddenView: (field: 'hiddenViews' | 'hiddenInAll', key: View) => void;
  auth: Authed;
  settingsAutoVerify: boolean;
  /** Why Security opened, when Protect sent the user to set a PIN. */
  settingsSecurityReason?: 'protect';
  /** ID & Sync's "Open" for a note the last pass could not push. */
  onOpenNote: (id: string) => void;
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
  mergeRestoredSettings: (
    settings: RawCarriedSettings,
    savedToFinal: ReadonlyMap<string, string>,
  ) => void;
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
  /** The subscribed calendars, with each one's space (#772): the one control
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
  /** The account's files are in its own storage (a developer build only; docs/contrib/own-storage.md, section 5). */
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
    onAddStarter: (starter: StarterTemplateDef) => void;
    onEditTemplate: (tpl: LocalNote) => void;
    onDuplicateTemplate: (tpl: LocalNote) => void;
    onToggleDefault: (tpl: LocalNote, makeDefault: boolean) => void;
    onDeleteTemplate: (tpl: LocalNote) => void;
  };
}): SettingsCategory[] {
  const bind = settingsBinder(userSettings, mutateSettings);
  // Design, Editor and Lists are three panes of one sheet, one Settings
  // entry each. Spec: docs/internal/design/ui-patterns.md (section 135)
  const appearancePane = (pane: AppearancePane, initialTab?: string, onOpenPlugins?: () => void, onOpenNinjaActions?: () => void) => (
    <AppearanceSheet
      onOpenPlugins={onOpenPlugins}
      onOpenNinjaActions={onOpenNinjaActions}
      embedded
      pane={pane}
      initialTab={initialTab}
      isPro={auth.isPro ?? false}
      viewMode={viewMode}
      onViewModeChange={onViewModeChange}
      editorMode={userSettings.editorMode}
      onEditorModeChange={onEditorModeChange}
      formatBar={formatBarBoard}
      bind={bind}
      hiddenViews={userSettings.hiddenViews}
      hiddenInAll={userSettings.hiddenInAll}
      archivedInAll={userSettings.archivedInAll}
      onToggleHidden={onToggleHiddenView}
      onViewOrderChange={bind('viewOrder').onChange}
      noteColors={noteColorChoice(userSettings.tintNotes, userSettings.noteColorStyle)}
      onNoteColorsChange={(next) => mutateSettings((prev) => applyNoteColorChoice(prev, next))}
      onOpenUpgrade={(trigger) => setShowUpgrade({ trigger: trigger ?? 'theme' })}
      onClose={() => setShowSettings(false)}
      customThemes={userSettings.customThemes}
      themeIcons={userSettings.themeIcons}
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
      onExportBookmarks={exportBookmarks}
      onExportContacts={exportContacts}
      onExportCalendar={exportCalendar}
      onExportDrawings={exportDrawings && ((ns) => void exportDrawings(ns))}
      onExportNotesMdZip={(ns) => void exportNotesMarkdownZip(ns)}
      wellness={{
        isNoteLocked,
        trackerSettings: userSettings.trackerSettings,
        factors: userSettings.factors,
        medications: userSettings.medications,
        isPro: auth.isPro,
        onOpenUpgrade: () => setShowUpgrade({ trigger: null }),
      }}
      onImportEncrypted={importEncryptedBackup}
      onBlobsRestored={() => {
        imageStoreRef.current?.processPendingUploads().catch((err) =>
          console.warn('[imageStore] post-restore processPendingUploads failed:', err),
        );
        attachmentStoreRef.current?.processPendingUploads().catch((err) =>
          console.warn('[attachmentStore] post-restore processPendingUploads failed:', err),
        );
      }}
      onImported={async (count, skippedDuplicates, repaired) => {
        // A restore of our own backup mostly matches what the
        // vault already holds, so "imported N" would be true and
        // useless. Say what it did to the notes it recognised.
        setImportToast(
          repaired && (repaired.updated > 0 || repaired.unchanged > 0)
            ? t('toast.restoreSummary', { added: count, updated: repaired.updated, unchanged: repaired.unchanged })
            : skippedDuplicates
              ? `${t('toast.importedSyncing', { count })} ${t('shell:bookmarks.importSkipped', { count: skippedDuplicates })}`
              : t('toast.importedSyncing', { count }),
        );
        mutateSettings((prev) =>
          prev.importHintDismissed ? prev : { ...prev, importHintDismissed: true },
        );
        await refresh();
        void runSync();
        window.setTimeout(() => setImportToast(null), 4000);
      }}
    />
  );

  return [
            {
              id: 'stats',
              label: t('settings.statsLabel'),
              group: t('settings.groupYourNotes'),
              icon: railIcon('stats'),
              render: ({ initialTab, navigate }) => (
                <StatsModal
                  onOpenWellnessExport={() => navigate('import', 'wellness')}
                  embedded
                  initialTab={initialTab === 'wellness' || initialTab === 'writing' || initialTab === 'medication' || initialTab === 'mood' ? initialTab : 'overview'}
                  {...(statsTracker ? { initialTracker: statsTracker } : {})}
                  onShowEntries={onShowTrackerEntries}
                  onShowInCalendar={onShowTrackerInCalendar}
                  notes={notes}
                  isNoteLocked={isNoteLocked}
                  // Deleted medications included on purpose: their log
                  // entries already count toward adherence, and without the
                  // template nothing can resolve the id back into a name.
                  medications={userSettings.medications}
                  notesCreated={userSettings.notesCreated}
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
              group: t('settings.groupYourNotes'),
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
                  onAddStarter={(starter) => { setShowSettings(false); templatesPane.onAddStarter(starter); }}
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
              group: t('settings.groupYourNotes'),
              icon: railIcon('import'),
              render: ({ initialTab, navigate }) => importPane('transfer', initialTab, () => navigate('trackers', 'health')),
            },
            {
              id: 'backup',
              label: t('settings.backupLabel'),
              group: t('settings.groupYourNotes'),
              icon: railIcon('backup'),
              render: ({ initialTab }) => importPane('backup', initialTab),
            },
            {
              id: 'storage',
              label: t('settings.storageLabel'),
              group: t('settings.groupYourNotes'),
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
              label: t('settings.appearanceLabel'),
              group: t('settings.groupPreferences'),
              icon: railIcon('design'),
              render: () => appearancePane('design'),
            },
            {
              id: 'editor',
              label: t('settings.editorLabel'),
              group: t('settings.groupPreferences'),
              icon: railIcon('editor'),
              render: ({ initialTab, navigate }) => appearancePane('editor', initialTab, () => navigate('downloads', 'plugins')),
            },
            {
              id: 'tasks',
              label: t('shell:tagsRail.tasks'),
              group: t('settings.groupPreferences'),
              icon: railIcon('tasks'),
              render: ({ initialTab, navigate }) =>
                appearancePane('tasks', initialTab, undefined, () => navigate('hotkeys', 'ninja')),
            },
            {
              id: 'formatBar',
              label: t('settings.formatBarLabel'),
              group: t('settings.groupPreferences'),
              icon: railIcon('formatBar'),
              render: () => appearancePane('formatBar'),
            },
            {
              id: 'lists',
              label: t('settings.listsLabel'),
              group: t('settings.groupPreferences'),
              icon: railIcon('lists'),
              render: ({ initialTab }) => appearancePane('lists', initialTab),
            },
            {
              id: 'trackers',
              label: t('settings.trackersLabel'),
              group: t('settings.groupPreferences'),
              icon: railIcon('trackers'),
              render: ({ initialTab, navigate }) => (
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
            },
            {
              id: 'language',
              label: t('settings.languageLabel'),
              // No shell description: the language grid's subtitle sits
              // inside LanguageSheet, directly above the grid it describes.
              group: t('settings.groupPreferences'),
              icon: railIcon('language'),
              render: () => <LanguageSheet embedded onClose={() => setShowSettings(false)} />,
            },
            {
              id: 'date',
              label: t('settings.calendarLabel'),
              group: t('settings.groupPreferences'),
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
                      value={userSettings.calendar}
                      onChange={bind('calendar').onChange}
                      weekStart={userSettings.weekStart}
                      onWeekStartChange={bind('weekStart').onChange}
                      alertsUnlocked={proUnlocked(auth.isPro)}
                      showPro={!auth.isPro}
                      onUpgrade={() => setShowUpgrade({ trigger: 'alerts' })}
                      feeds={calendarFeeds}
                      appLockEnabled={userSettings.appLockEnabled}
                    />
                  }
                  ninja={
                    <NinjaEventsTab
                      setting="date.ninja"
                      onOpenQuickTasks={() => navigate('tasks', 'ninja')}
                      onOpenAllActions={() => navigate('hotkeys', 'ninja')}
                    />
                  }
                />
              ),
            },
            {
              id: 'plan',
              label: t('settings.planLabel'),
              group: t('settings.planLabel'),
              icon: railIcon('plan'),
              render: ({ navigate, initialTab }) => (
                <SyncOptionsModal
                  embedded
                  tab="plan"
                  initialSection={initialTab === 'connectedAccounts' || initialTab === 'keyCustody' ? initialTab : 'overview'}
                  custodySettings={{ hasPin: Boolean(userSettings.pinHash && userSettings.pinSalt), pinCredential: `${userSettings.pinHash ?? ''}:${userSettings.pinSalt ?? ''}`, pinTimeoutMinutes: userSettings.pinTimeoutMinutes,
                    userSettings, onSettingsChange: (next, base) => mutateSettings((prev) => withCredentialChanges(prev, base, next)) }}
                  onOpenPhrase={() => navigate('security', 'phrase')}
                  onOpenSync={() => navigate('me', 'overview')}
                  deviceLabels={userSettings.deviceLabels}
                  onRenameDevice={(deviceId, name, serverName) =>
                    mutateSettings((prev) => ({
                      ...prev,
                      deviceLabels: setDeviceLabel(prev.deviceLabels, deviceId, name, serverName),
                    }))
                  }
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
              group: t('settings.planLabel'),
              icon: railIcon('security'),
              render: ({ initialTab, navigate }) => (
                <SecurityModal
                  embedded
                  phrase={auth.phrase}
                  defaultTab={initialTab === 'biometric' || initialTab === 'phrase' || initialTab === 'twoFactor' || initialTab === 'passkeys' ? initialTab : 'pin'}
                  reason={settingsSecurityReason}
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
                  onClose={() => setShowSettings(false)}
                  onOpenCustody={() => navigate('plan', 'keyCustody')}
                  onOpenSync={() => navigate('me', 'overview')}
                  pubkey={auth.pubkey}
                />
              ),
            },
            {
              id: 'me',
              label: t('settings.accountLabel', exemptOpts('notes:settings.accountLabel')),
              group: t('settings.planLabel'),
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
            // On keyboard devices this is Hotkeys (Typing, Drawing, Ninja).
            // On touch-only devices it opens the Ninja overview guide directly.
            ...(isTouchOnly() ? [{
              id: 'hotkeys',
              label: t('settings:ninjaGuide.overviewTab'),
              group: t('settings:devices.thisDevice'),
              icon: <NinjaIcon size={18} />,
              render: ({ initialTab, navigate }: { initialTab?: string; navigate: (id: string, tab?: string) => void }) => (
                <HotkeysPane
                  initialTab={initialTab}
                  onOpenTasksNinja={() => navigate('tasks', 'ninja')}
                  onOpenCalendarNinja={() => navigate('date', 'ninja')}
                />
              ),
            }] : [{
              id: 'hotkeys',
              label: t('landing:about.tabs.hotkeys'),
              group: t('settings:devices.thisDevice'),
              icon: railIcon('hotkeys'),
              render: ({ initialTab, navigate }: { initialTab?: string; navigate: (id: string, tab?: string) => void }) => (
                <HotkeysPane
                  initialTab={initialTab}
                  onOpenTasksNinja={() => navigate('tasks', 'ninja')}
                  onOpenCalendarNinja={() => navigate('date', 'ninja')}
                />
              ),
            }]),
            // Native app system settings: desktop startup/tray/Ninja/Open with + native App icon.
            // Spec: docs/internal/plans/ninja-anywhere-694.md (section 7)
            ...(appSizeSupported() ? [{
              id: 'system',
              label: t('settings:system.railLabel'),
              group: t('settings:devices.thisDevice'),
              icon: railIcon('system'),
              render: () => <SystemPane />,
            }] : []),
            // Phone Autofill & Passkeys (iOS & Android only): own top-level entry under This device.
            // Spec: docs/internal/plans/mobile-password-manager.md (section 6)
            ...(isPhoneAutofillShown() ? [{
              id: 'autofill',
              label: t('security:phoneAutofill.heading'),
              group: t('settings:devices.thisDevice'),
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
            // Settings > Downloads: Browser extension, Plugins, and native Apps on three tabs.
            // Spec: docs/internal/plans/browser-extension-build.md (section 6), docs/internal/plans/plugins.md (section 5)
            {
              id: 'downloads',
              label: t('shell:tagsRail.downloads'),
              group: t('settings.groupBrand'),
              icon: railIcon('downloads'),
              badgeTip: updateAvailable ? t('common:updateToast.available') : undefined,
              render: ({ initialTab, navigate }) => (
                <DownloadsPane
                  initialTab={initialTab}
                  extension={
                    <BrowserPane
                      extensionKeys={extensionKeys}
                      isPro={auth.isPro}
                      onUpgrade={() => setShowUpgrade({ trigger: 'browsers' })}
                      onOpenSync={() => navigate('me', 'overview')}
                    />
                  }
                  plugins={pluginsShown() ? (
                    <PluginsPane
                      isPro={auth.isPro}
                      onUpgrade={(trigger: UpgradeTrigger) => setShowUpgrade({ trigger })}
                      linkSuggestions={userSettings.linkSuggestions}
                      onLinkSuggestionsChange={bind('linkSuggestions').onChange}
                    />
                  ) : undefined}
                />
              ),
            },
            // Spec: docs/internal/plans/agent-cli.md (sections 3.6, C2, C9)
            ...(commandLineShown() ? [{
              id: 'commandLine',
              label: t('shell:cli.railLabel'),
              title: t('shell:cli.title'),
              group: t('settings.groupBrand'),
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
              group: t('settings.groupBrand'),
              icon: railIcon('about'),
              badgeTip: updateAvailable ? t('common:updateToast.available') : undefined,
              render: ({ initialTab }) => (
                <AboutModal
                  embedded
                  onClose={() => setShowSettings(false)}
                  initialTab={initialTab === 'rating' ? initialTab : 'about'}
                />
              ),
            },
            {
              // Link row, not a pane: the static /help site is the only FAQ
              // renderer, so this opens the browser rather than duplicating
              // it in-app. Spec: docs/contrib/bundle-size.md (in-app FAQ tab)
              id: 'help',
              label: t('settings.helpLabel'),
              group: t('settings.groupBrand'),
              icon: railIcon('help'),
              href: siteHref(helpPath(activeLocale())),
            },
          ] satisfies SettingsCategory[];
}
