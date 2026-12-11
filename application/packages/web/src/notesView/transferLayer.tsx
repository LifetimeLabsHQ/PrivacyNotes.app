import { lazyModal } from '../chunkLoad';
import { Suspense, type Dispatch, type SetStateAction } from 'react';
import { PRO_BASE_STORAGE_BYTES } from '../pricing';
import { ConfirmModal } from '../ConfirmModal';
import { Trans } from 'react-i18next';
import { ClipPageModal, ImportModal } from './settingsCategories';
import type { FileUploadEntry } from '../UploadProgressModal';
import type { Authed } from './shellTypes';
import type { QuotaUsage } from '../devices';
import type { useFilesUpload, PendingFilesPrompt } from './useFilesUpload';
import type { TagCounts } from '../sidebarScope';
import type { TFunction } from 'i18next';
import type { useClipper } from './useClipper';
import type { LocalNote } from '../db';
import type { UserSettings } from '../userSettings';
import type { TrackerSetupTab } from '../TrackerConfig';
import type { HealthMetricId } from '../healthSyncTypes';
import type { GateExport } from '../notesViewUtils';
import type { FeedsControl } from '../calendarFeedUI';
import type { FolderDef } from '../folders';
import type { SpaceId } from '../spaces';
import type { ImportTarget } from '../import/destination';
import type { RawCarriedSettings } from '../backupRestore';
import type { useLockGateWrappers } from './useLockGate';
import type { useShellState } from './useShellState';

const ShareApprovalModalLazy = lazyModal(() => import('../ShareApprovalModal').then((m) => m.ShareApprovalModal));

const UploadProgressModalLazy = lazyModal(() => import('../UploadProgressModal').then((m) => m.UploadProgressModal));

/**
 * The upload progress dialog.
 */
export function renderUploadProgress(args: {
  shell: ReturnType<typeof useShellState>;
  uploadEntries: FileUploadEntry[] | null;
  auth: Authed;
  viewQuota: QuotaUsage | null;
  /** The used bytes the footer ring and the Files gauge show (`useStorageUsage`). */
  displayStorageUsedBytes: number;
  uploadMinimized: boolean;
  setUploadMinimized: Dispatch<SetStateAction<boolean>>;
  handleFilesUpload: () => void;
  handleAttachFromFiles: ReturnType<typeof useFilesUpload>['handleAttachFromFiles'];
  pauseUpload: (entryId: string) => void;
  resumeUpload: (entryId: string) => Promise<void>;
  cancelUpload: (entryId: string) => void;
  pauseAllUploads: () => void;
  resumeAllUploads: () => void;
  closeUploadWindow: () => void;
}) {
  const {
    shell, uploadEntries, auth, viewQuota, displayStorageUsedBytes, uploadMinimized, setUploadMinimized, handleFilesUpload, handleAttachFromFiles,
    pauseUpload, resumeUpload, cancelUpload, pauseAllUploads, resumeAllUploads, closeUploadWindow,
  } = args;
  const { setSelectedId, setView, setShowUpgrade, setSettingsCategory, setShowSettings } = shell;
  return uploadEntries && (
    <Suspense fallback={null}>
      <UploadProgressModalLazy
        entries={uploadEntries}
        isPro={auth.isPro ?? false}
        hasStorageSub={(viewQuota?.maxTotalBytes ?? 0) > PRO_BASE_STORAGE_BYTES}
        // The same figure as the footer ring, not the server read alone, which stays at 0 B in the demo.
        storageUsedBytes={viewQuota ? displayStorageUsedBytes : undefined}
        storageMaxBytes={viewQuota?.maxTotalBytes}
        minimized={uploadMinimized}
        onMinimize={() => setUploadMinimized(true)}
        onRestore={() => setUploadMinimized(false)}
        onAddFiles={handleFilesUpload}
        onDropFiles={(files) => { void handleAttachFromFiles(files); }}
        onPause={pauseUpload}
        onResume={resumeUpload}
        onRetry={resumeUpload}
        onCancel={cancelUpload}
        onPauseAll={pauseAllUploads}
        onResumeAll={resumeAllUploads}
        onOpenNote={(noteId) => {
          setSelectedId(noteId);
          setView('files');
          const active = uploadEntries.some((e) => e.status === 'uploading' || e.status === 'paused' || e.status === 'pending');
          if (active) setUploadMinimized(true);
          else closeUploadWindow();
        }}
        onOpenUpgrade={() => {
          const active = uploadEntries.some((e) => e.status === 'uploading' || e.status === 'paused' || e.status === 'pending');
          if (active) setUploadMinimized(true);
          else closeUploadWindow();
          setShowUpgrade({ trigger: 'fileSize' });
        }}
        onManageStorage={() => {
          const active = uploadEntries.some((e) => e.status === 'uploading' || e.status === 'paused' || e.status === 'pending');
          if (active) setUploadMinimized(true);
          else closeUploadWindow();
          setSettingsCategory('storage');
          setShowSettings(true);
        }}
        onClose={closeUploadWindow}
      />
    </Suspense>
  );
}

/**
 * The share approval dialog.
 */
export function renderShareApproval(args: {
  shell: ReturnType<typeof useShellState>;
  shareTaskListOptions: { id: string; title: string; }[];
  shareFolderOptions: { id: string; name: string; }[];
  tagCounts: TagCounts;
  foldersUnlocked: boolean;
  openFoldersUpsell: () => void;
}) {
  const { shell, shareTaskListOptions, shareFolderOptions, tagCounts, foldersUnlocked, openFoldersUpsell } = args;
  const { shareAsk, setShareAsk } = shell;
  return shareAsk && (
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
  );
}

/**
 * The prompt for dropped files that can be imported.
 */
export function renderImportPrompt(args: {
  pendingImportableFiles: PendingFilesPrompt | null;
  t: TFunction<"notes", undefined>;
  setPendingImportableFiles: Dispatch<SetStateAction<PendingFilesPrompt | null>>;
  setImportExportModal: Dispatch<SetStateAction<{ open: false; } | { open: true; tab: 'import' | 'export' | 'restore'; file?: File; }>>;
  handleAttachFromFiles: ReturnType<typeof useFilesUpload>['handleAttachFromFiles'];
  handleImportFromFiles: (files: File[]) => Promise<void>;
}) {
  const {
    pendingImportableFiles, t, setPendingImportableFiles, setImportExportModal, handleAttachFromFiles, handleImportFromFiles,
  } = args;
  return pendingImportableFiles && (() => {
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
  })();
}

/**
 * The clip page dialog.
 */
export function renderClipper(args: {
  shell: ReturnType<typeof useShellState>;
  clipper: ReturnType<typeof useClipper>;
  revealNote: (match: LocalNote, opts?: { openBookmark?: boolean; }) => void;
  openImageSettings: () => void;
  userSettings: UserSettings;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
}) {
  const { shell, clipper, revealNote, openImageSettings, userSettings, mutateSettings } = args;
  const { setSettingsCategory, setSettingsRow, setShowSettings } = shell;
  return clipper.windowOpen && (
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
  );
}

/**
 * The standalone Import / Export / Restore dialog.
 */
export function renderImportModal(args: {
  shell: ReturnType<typeof useShellState>;
  openTrackerSettings: (tab: TrackerSetupTab, metric?: HealthMetricId) => void;
  graphIsNoteLocked: (n: LocalNote) => boolean;
  gateTransferExport: GateExport;
  feedsControl: FeedsControl;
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
  applyImportedTagColors: (colors: Map<string, string>) => void;
  gatedExportAll: ReturnType<typeof useLockGateWrappers>['gatedExportAll'];
  freshEncryptedBackup: (ns: LocalNote[]) => Promise<void>;
  freshEncryptedFullBackup: (ns: LocalNote[]) => Promise<void>;
  decryptFullBackup: (file: File, foreignPhrase?: string) => Promise<File>;
  importEncryptedBackup: (file: File, foreignPhrase?: string) => Promise<{ imported: number; updated: number; unchanged: number }>;
  handleBlobsRestored: () => void;
  t: TFunction<'notes', undefined>;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  refresh: () => Promise<LocalNote[]>;
  runSync: () => Promise<void>;
}) {
  const {
    shell, openTrackerSettings, graphIsNoteLocked, gateTransferExport, feedsControl, mergeImportedFolders, importTarget,
    createImportFolder, undoImportedFolders, mergeRestoredSettings, applyImportedTagColors, gatedExportAll,
    freshEncryptedBackup, freshEncryptedFullBackup, decryptFullBackup, importEncryptedBackup, handleBlobsRestored, t,
    mutateSettings, refresh, runSync,
  } = args;
  const { importExportModal, setImportExportModal, allNotes, setImportToast } = shell;
  return importExportModal.open && (
    <ImportModal
      onClose={() => setImportExportModal({ open: false })}
      section={importExportModal.tab === 'restore' ? 'backup' : 'transfer'}
      initialTab={importExportModal.tab}
      initialRestoreFile={importExportModal.file}
      initialImport={importExportModal.initialImport}
      onOpenHealthSync={() => openTrackerSettings('health')}
      notes={allNotes}
      isNoteLocked={graphIsNoteLocked}
      gateExport={gateTransferExport}
      calendarFeeds={feedsControl}
      onImportFolders={mergeImportedFolders}
      importTarget={importTarget}
      onCreateImportFolder={createImportFolder}
      onUndoImportFolders={undoImportedFolders}
      onImportSettings={mergeRestoredSettings}
      onImportTagColors={applyImportedTagColors}
      onExportAllMdZip={(ns) => void gatedExportAll.exportAllMarkdownZip(ns)}
      onExportAllHtmlZip={(ns) => void gatedExportAll.exportAllHtmlZip(ns)}
      onExportAllDocxZip={(ns) => void gatedExportAll.exportAllDocxZip(ns)}
      onExportAllJson={gatedExportAll.exportAllJson}
      onExportEncrypted={freshEncryptedBackup}
      onExportEncryptedZip={(ns) => void freshEncryptedFullBackup(ns)}
      decryptFullBackup={decryptFullBackup}
      onExportVault={gatedExportAll.exportVault}
      onExportVaultCxf={gatedExportAll.exportVaultCxf}
      onCxpExport={gatedExportAll.exportVaultCxp}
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
              ? [count > 0 ? t('toast.importedSyncing', { count }) : '', t('shell:bookmarks.importSkipped', { count: skippedDuplicates })].filter(Boolean).join(' ')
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
  );
}
