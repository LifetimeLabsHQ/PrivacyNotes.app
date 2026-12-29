import { usesOwnStorageNow } from '../ownStorageUse';
import { lazyModal } from '../chunkLoad';
import { Suspense, type Dispatch, type SetStateAction } from 'react';
import { PRO_BASE_STORAGE_BYTES } from '../pricing';
import { ConfirmModal } from '../ConfirmModal';
import { Trans } from 'react-i18next';
import { ClipPageModal, ImportModal, importCompletion } from './settingsCategories';
import type { FileUploadEntry } from '../UploadProgressModal';
import type { Authed } from './shellTypes';
import type { QuotaUsage } from '../devices';
import type { useFilesUpload, PendingFilesPrompt } from './useFilesUpload';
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
import type { ImportResultTarget } from '../import/importModal/types';
import type { MergeRestoredSettings } from './useExports';
import type { useLockGateWrappers } from './useLockGate';
import type { useShellState } from './useShellState';


const UploadProgressModalLazy = lazyModal(() => import('../UploadProgressModal').then((m) => m.UploadProgressModal));

function leaveUploadWindow(entries: FileUploadEntry[], setMinimized: (minimized: boolean) => void, close: () => void) {
  if (entries.some((e) => e.status === 'uploading' || e.status === 'paused' || e.status === 'pending')) setMinimized(true);
  else close();
}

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
  handleFilesDropped: ReturnType<typeof useFilesUpload>['handleFilesDropped'];
  pauseUpload: (entryId: string) => void;
  resumeUpload: (entryId: string) => Promise<void>;
  cancelUpload: (entryId: string) => void;
  pauseAllUploads: () => void;
  resumeAllUploads: () => void;
  closeUploadWindow: () => void;
  openNoteById?: (noteId: string) => void;
}) {
  const {
    shell, uploadEntries, auth, viewQuota, displayStorageUsedBytes, uploadMinimized, setUploadMinimized, handleFilesUpload, handleFilesDropped,
    pauseUpload, resumeUpload, cancelUpload, pauseAllUploads, resumeAllUploads, closeUploadWindow, openNoteById,
  } = args;
  const { allNotes, setSelectedId, setView, setShowUpgrade, setSettingsCategory, setShowSettings } = shell;
  return uploadEntries && (
    <Suspense fallback={null}>
      <UploadProgressModalLazy
        entries={uploadEntries}
        isPro={auth.isPro ?? false}
        hasStorageSub={(viewQuota?.maxTotalBytes ?? 0) > PRO_BASE_STORAGE_BYTES}
        // The same figure as the footer ring, not the server read alone, which stays at 0 B in the demo.
        storageUsedBytes={viewQuota && !usesOwnStorageNow(auth.pubkey) ? displayStorageUsedBytes : undefined}
        storageMaxBytes={usesOwnStorageNow(auth.pubkey) ? undefined : viewQuota?.maxTotalBytes}
        minimized={uploadMinimized}
        onMinimize={() => setUploadMinimized(true)}
        onRestore={() => setUploadMinimized(false)}
        onAddFiles={handleFilesUpload}
        onDropFiles={(files) => { void handleFilesDropped(files); }}
        onPause={pauseUpload}
        onResume={resumeUpload}
        onRetry={resumeUpload}
        onCancel={cancelUpload}
        onPauseAll={pauseAllUploads}
        onResumeAll={resumeAllUploads}
        onOpenNote={(noteId) => {
          if (openNoteById && allNotes.some((n) => n.id === noteId)) {
            openNoteById(noteId);
          } else {
            setSelectedId(noteId);
            setView('files');
          }
          leaveUploadWindow(uploadEntries, setUploadMinimized, closeUploadWindow);
        }}
        onOpenUpgrade={() => {
          leaveUploadWindow(uploadEntries, setUploadMinimized, closeUploadWindow);
          setShowUpgrade({ trigger: 'fileSize' });
        }}
        onManageStorage={() => {
          leaveUploadWindow(uploadEntries, setUploadMinimized, closeUploadWindow);
          setSettingsCategory('storage');
          setShowSettings(true);
        }}
        onClose={closeUploadWindow}
      />
    </Suspense>
  );
}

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
          onCancel={() => void handleAttachFromFiles([file], undefined, undefined, pending.onCreated)}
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
        onCancel={() => void handleAttachFromFiles(files, undefined, undefined, pending.onCreated)}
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
      imageStore={clipper.imageStoreRef.current}
      onSave={clipper.saveFromWindow}
      onKeepBookmark={clipper.keepBookmark}
      existingClip={clipper.clipNoteForUrl}
      onOpenNote={(note) => {
        clipper.closeClipWindow();
        if (clipper.onCreated) clipper.onCreated(note.id);
        else revealNote(note);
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
  mergeRestoredSettings: MergeRestoredSettings;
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
  openImportResult?: (target: ImportResultTarget) => void;
}) {
  const {
    shell, openTrackerSettings, graphIsNoteLocked, gateTransferExport, feedsControl, mergeImportedFolders, importTarget,
    createImportFolder, undoImportedFolders, mergeRestoredSettings, applyImportedTagColors, gatedExportAll,
    freshEncryptedBackup, freshEncryptedFullBackup, decryptFullBackup, importEncryptedBackup, handleBlobsRestored, t,
    mutateSettings, refresh, runSync, openImportResult,
  } = args;
  const { importExportModal, setImportExportModal, allNotes, setImportToast } = shell;
  return importExportModal.open && (
    <ImportModal
      onClose={() => setImportExportModal({ open: false })}
      onOpenImportResult={openImportResult}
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
      onExportVaultZip={gatedExportAll.exportVaultZip}
      onExportVaultCxf={gatedExportAll.exportVaultCxf}
      onCxpExport={gatedExportAll.exportVaultCxp}
      onExportBookmarks={gatedExportAll.exportBookmarks}
      onExportContacts={gatedExportAll.exportContacts}
      onExportCalendar={gatedExportAll.exportCalendar}
      onExportDrawings={gatedExportAll.exportDrawings}
      onExportNotesMdZip={(ns) => void gatedExportAll.exportNotesMarkdownZip(ns)}
      onImportEncrypted={importEncryptedBackup}
      onBlobsRestored={handleBlobsRestored}
      onImported={importCompletion({ t, setImportToast, mutateSettings, refresh, runSync })}
    />
  );
}
