import { importSession } from '../import/importSession';
import { useCallback, useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import type { SupabaseClient } from '@notes/shared';
import type { LocalNote } from '../db';
import { recordAdminEvent } from '../adminEvents';
import type { ExportSource } from '../adminEvents';
import i18n, { ensureImportLogLoaded } from '../i18n';
import type { BulkExportResult, ExportStep, ExportStepName, MissingBlob } from '../export';
import { setExportStep } from '../ExportProgressModal';
import { holdLockReload } from '../lockReload';
import { RESTORE_WAIT_LINE, restoreGateNow } from '../pullState';
import { carriedSettings, remapFolderLooks, remapRestoredNotes, settingsAfterRestore, type RawCarriedSettings } from '../backupRestore';
import type { ImageStore } from '../imageStore';
import type { AttachmentStore } from '../attachmentStore';
import type { UserSettings } from '../userSettings';
import { isChunkLoadError, prefetchWhenOnline } from '../chunkLoad';
import { isDemoMode, proUnlocked } from '../demo';
import { PUBKEY_OWNER_KEY, currentOwner, ownsLocalData } from '../authStorage';
import { signInStamp, signedOutSince, type SignInStamp } from '../liveSignIn';
import { wipeGeneration } from '../lockWipe';
import type { SaveSignal } from '../saveFile';
import { readBlobBytes } from '../attachment/readBlob';
import type { ParsedSettingsBackup, SettingsResetScope } from '../settingsBackup';
// Set before the lazy drawing export chunk loads.
import '../drawing/assetPath';
import { pictureDataUrl } from '../drawing/pictures';
import { parseScene, toExcalidrawFile } from '../drawing/scene';
import type { DrawingExportFormat, DrawingExportOptions } from '../drawing/exportDrawing';
import { parseCanvas } from '../canvas/doc';
import type { CanvasExportFormat, CanvasExportOptions } from '../canvas/exportCanvas';
import type { DoodleExportFormat, DoodleExportOptions } from '../doodle/exportDoodle';
import type { NoteImageExportFormat } from '../exportImage';

const loadExport = () => import('../export');

/** What the export progress window shows. */
export interface ExportProgress {
  status: string;
  done: boolean;
  error?: string;
  /** Where a native save put the file, for Show in folder. */
  savedPath?: string;
  /** The steps of a running bulk export. The one it is on goes to the
   *  window alone (`setExportStep`), never through this state. */
  steps?: readonly ExportStepName[];
  /** A full backup of everything just finished. The window offers the
   *  automatic one under it. */
  fullBackup?: boolean;
  confirmPrint?: (answer: boolean) => void;
}

export type MergeRestoredSettings = (
  settings: RawCarriedSettings,
  savedToFinal: ReadonlyMap<string, string>,
  approve: (before: UserSettings, after: UserSettings) => boolean,
  since?: SignInStamp,
) => void;

export function useExports({
  supabase,
  auth,
  userSettings,
  mutateSettings,
  imageStoreRef,
  attachmentStoreRef,
  setExportProgress: showProgress,
  trackersVisible = true,
}: {
  supabase: SupabaseClient;
  auth: { pubkey?: string; encryptionKey: Uint8Array; isPro?: boolean };
  userSettings: UserSettings;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings, since?: SignInStamp) => void;
  imageStoreRef: MutableRefObject<ImageStore | null>;
  attachmentStoreRef: MutableRefObject<AttachmentStore | null>;
  setExportProgress: Dispatch<SetStateAction<ExportProgress | null>>;
  trackersVisible?: boolean;
}) {
  const { t } = useTranslation('notes');
  const pendingPrint = useRef<ExportProgress['confirmPrint']>(undefined);
  const exportNumber = useRef(0);
  const setExportProgress = (next: ExportProgress | null) => {
    pendingPrint.current?.(false);
    pendingPrint.current = next?.confirmPrint;
    showProgress(next);
  };
  // The bulk export that has the progress window open. Cancel, the X and
  // Escape abort it and close the window at once; the export stops at its
  // next step and saves nothing.
  const bulkAbortRef = useRef<AbortController | null>(null);
  const retireExport = useCallback(() => {
    exportNumber.current++;
    pendingPrint.current?.(false);
    pendingPrint.current = undefined;
    bulkAbortRef.current?.abort();
    bulkAbortRef.current = null;
  }, []);
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (!isDemoMode() && (event.key === null || (event.key === PUBKEY_OWNER_KEY && event.newValue !== auth.pubkey))) {
        bulkAbortRef.current?.abort();
      }
    };
    window.addEventListener('storage', changed);
    return () => {
      window.removeEventListener('storage', changed);
      retireExport();
    };
  }, [auth.pubkey, retireExport]);
  // export.ts, with the renderer it pulls in, loads on the first export and
  // not at boot. It is fetched a few seconds after sign-in so an export made
  // offline later still works: nothing else caches the chunk. Offline at that
  // moment, it is fetched when the connection is back.
  useEffect(() => prefetchWhenOnline(loadExport, 4000), []);
  // Export wrappers - identical to the raw functions in ./export but they
  // also fire an anonymous admin_events row (`export` + format, no content or
  // pubkey) so we can see which export paths users use.
  // Every one routes through runExport, which owns the failure UI: without a
  // shared catch, an Android export that saved 0 bytes looks like one that worked.
  const runExport = async (format: ExportSource | null, run: () => Promise<void>) => {
    exportNumber.current++;
    if (pendingPrint.current) setExportProgress(null);
    try {
      await run();
      if (format) recordAdminEvent(supabase, 'export', format);
    } catch (err) {
      // Cancelled: the window closed when the reader asked, so stay quiet.
      if ((err as Error | null)?.name === 'AbortError') return;
      // Offline before the chunk was ever fetched: the toast already says so,
      // so a progress window the export opened closes rather than waiting.
      if (!navigator.onLine && isChunkLoadError(err)) {
        setExportProgress(null);
        return;
      }
      setExportProgress({
        status: '',
        done: true,
        error: err instanceof Error && err.message
          ? err.message
          : t('importExport:exportErrors.generic'),
      });
    }
  };
  // A file saved without a picture or a file its notes refer to is kept,
  // because a partial copy beats none, and the progress window says what it
  // lacks: a finished export carries a status only then, and the window
  // never calls it complete. A single note opens the window only for that.
  const reportMissing = (missing: MissingBlob[], describeMissing: (m: MissingBlob[]) => string) => {
    if (missing.length > 0) setExportProgress({ status: describeMissing(missing), done: true });
  };
  const exportSingleMarkdown = (n: LocalNote) =>
    runExport('md', async () => {
      const ex = await loadExport();
      reportMissing(
        await ex.exportSingleMarkdown(n, imageStoreRef.current, userSettings.folders, attachmentStoreRef.current, trackersVisible),
        ex.describeMissing,
      );
    });
  const noteColorSettings = () => ({
    itemStyles: userSettings.itemStyles,
    tintNotes: userSettings.tintNotes,
    noteColorStyle: userSettings.noteColorStyle,
  });
  const exportSingleHtml = (n: LocalNote, titleOnly = false) =>
    runExport('html', async () => {
      const ex = await loadExport();
      reportMissing(
        await ex.exportSingleHtml(n, imageStoreRef.current, userSettings.folders, attachmentStoreRef.current, noteColorSettings(), titleOnly, trackersVisible),
        ex.describeMissing,
      );
    });
  // PNG / JPG raster export. Skips admin_events because Postgres
  // aggregate_admin_event() enforces a closed ExportSource allowlist.
  const exportSingleImage = (n: LocalNote, format: NoteImageExportFormat, titleOnly = false) =>
    runExport(null, async () => {
      const ex = await loadExport();
      reportMissing(
        await ex.exportSingleImage(n, format, imageStoreRef.current, userSettings.folders, attachmentStoreRef.current, titleOnly, noteColorSettings(), trackersVisible),
        ex.describeMissing,
      );
    });
  // Word (.docx) export. Skips admin_events for the same allowlist reason as PNG / JPG.
  const exportSingleDocx = (n: LocalNote, titleOnly = false) =>
    runExport(null, async () => {
      const ex = await loadExport();
      reportMissing(
        await ex.exportSingleDocx(n, imageStoreRef.current, userSettings.folders, attachmentStoreRef.current, titleOnly, noteColorSettings(), trackersVisible),
        ex.describeMissing,
      );
    });
  // Spreadsheet (.xlsx / .csv) export of tables in a note.
  const exportSingleXlsx = (n: LocalNote) =>
    runExport(null, async () => {
      const ex = await loadExport();
      await ex.exportSingleXlsx(n);
    });
  const exportSingleCsv = (n: LocalNote) =>
    runExport(null, async () => {
      const ex = await loadExport();
      await ex.exportSingleCsv(n);
    });
  // A drawing leaves as a .excalidraw file, PNG, or SVG, with its pictures.
  const exportDrawing = (n: LocalNote, format: DrawingExportFormat, options?: DrawingExportOptions) =>
    runExport('drawing', async () => {
      const scene = parseScene(n.body);
      if (!scene) throw new Error(t('importExport:exportErrors.generic'));
      const urls = new Map<string, string>();
      for (const [id, file] of Object.entries(scene.files)) {
        const url = await pictureDataUrl(file.src);
        if (url) urls.set(id, url);
      }
      const { saveDrawing } = await import('../drawing/exportDrawing');
      await saveDrawing(n.title, toExcalidrawFile(scene, urls), format, options);
    });
  // Canvas items export as .png, .svg, .json, or .md (mind maps) with embedded encrypted pictures.
  const exportCanvas = (n: LocalNote, format: CanvasExportFormat, options?: CanvasExportOptions) =>
    runExport(format === 'json' ? 'json' : format === 'md' ? 'md' : 'drawing', async () => {
      const doc = parseCanvas(n.body);
      if (!doc) throw new Error(t('importExport:exportErrors.generic'));
      const pictures = new Map<string, string>();
      for (const node of doc.nodes ?? []) {
        const src = node.data.src;
        if (src && src.startsWith('pn:img/') && !pictures.has(src)) {
          const url = await pictureDataUrl(src);
          if (url) pictures.set(src, url);
        }
      }
      const { saveCanvas } = await import('../canvas/exportCanvas');
      await saveCanvas(n.title, n.body, format, options, pictures, (key) => i18n.t(key));
    });
  // Standalone Doodle items export as .png, .svg, or .json.
  const exportDoodle = (n: LocalNote, format: DoodleExportFormat, options?: DoodleExportOptions) =>
    runExport(format === 'json' ? 'json' : 'drawing', async () => {
      const { saveDoodle } = await import('../doodle/exportDoodle');
      await saveDoodle(n.title, n.body, format, options);
    });
  // Every bulk zip opens the progress window and reports its steps. The
  // window owns all the wording, "Preparing..." included, in every language.
  const runBulkExport = async (
    format: ExportSource | null,
    steps: (ex: typeof import('../export')) => readonly ExportStepName[],
    run: (signal: SaveSignal, onProgress: (at: ExportStep) => void) => Promise<BulkExportResult & { notice?: string }>,
    fullBackup = false,
  ) => {
    bulkAbortRef.current?.abort();
    const controller = new AbortController();
    bulkAbortRef.current = controller;
    const stamp = signInStamp();
    const generation = wipeGeneration();
    const owner = currentOwner();
    const signal: SaveSignal = {
      throwIfAborted() {
        if (generation !== wipeGeneration() || signedOutSince(stamp) ||
            (owner !== null && owner !== currentOwner()) ||
            (!isDemoMode() && auth.pubkey && !ownsLocalData(auth.pubkey))) controller.abort();
        controller.signal.throwIfAborted();
      },
    };
    setExportStep(undefined);
    setExportProgress({ status: '', done: false });
    await runExport(format, async () => {
      const ex = await loadExport();
      signal.throwIfAborted();
      setExportProgress({ status: '', done: false, steps: steps(ex) });
      const { missing, savedPath, cancelled, notice } = await run(signal, setExportStep);
      signal.throwIfAborted();
      // A dismissed Save As dialog wrote nothing: the window closes as a
      // cancel does, and no export is counted.
      if (cancelled) {
        setExportProgress(null);
        throw new DOMException('Save cancelled', 'AbortError');
      }
      const status = [ex.describeMissing(missing), notice ?? ''].filter(Boolean).join('\n\n');
      setExportProgress({ status, done: true, savedPath, fullBackup });
    });
    if (bulkAbortRef.current === controller) {
      bulkAbortRef.current = null;
      if (controller.signal.aborted) setExportProgress(null);
    }
  };
  /** Closes the progress window; a running bulk export stops with it. */
  const closeExportProgress = () => {
    retireExport();
    showProgress(null);
  };
  const zipSettings = () => ({ ...carriedSettings(userSettings), protectedViews: userSettings.protectedViews });
  // A picked set passes `privacynotes-selection`, so its file never reads
  // as a full backup.
  const exportAllMarkdownZip = (ns: LocalNote[], fileStem?: string) =>
    runBulkExport('md-zip', (ex) => ex.FULL_BACKUP_STEPS, async (signal, onProgress) =>
      (await loadExport()).exportAllMarkdownZip(ns, imageStoreRef.current, attachmentStoreRef.current, onProgress, userSettings.folders, zipSettings(), signal, fileStem), !fileStem);
  const exportNotesMarkdownZip = (ns: LocalNote[]) =>
    runBulkExport('md-zip', (ex) => ex.FULL_BACKUP_STEPS, async (signal, onProgress) =>
      (await loadExport()).exportNotesMarkdownZip(ns, imageStoreRef.current, attachmentStoreRef.current, onProgress, userSettings.folders, signal));
  const exportEncryptedFullBackup = (ns: LocalNote[]) =>
    runBulkExport('encrypted-zip', (ex) => ex.FULL_BACKUP_STEPS, async (signal, onProgress) =>
      (await loadExport()).exportEncryptedFullBackup(ns, imageStoreRef.current, attachmentStoreRef.current, auth.encryptionKey, onProgress, userSettings.folders, zipSettings(), signal), true);
  /** Decrypt a picked .pnbackupz into the plain full-backup zip. The
   *  modal then runs it through the NORMAL zip restore flow - preview,
   *  quota preflight and blob restore all reuse. Errors arrive already
   *  translated, the decryptBackup precedent. */
  const decryptFullBackup = async (file: File, foreignPhrase?: string): Promise<File> => {
    const { decryptFullBackupFile } = await import('../export/encryptedBackup');
    return decryptFullBackupFile(file, auth.encryptionKey, foreignPhrase);
  };
  const exportAllHtmlZip = (ns: LocalNote[], fileStem?: string) =>
    runBulkExport('html-zip', (ex) => ex.HTML_ARCHIVE_STEPS, async (signal, onProgress) =>
      (await loadExport()).exportAllHtmlZip(ns, imageStoreRef.current, userSettings.folders, onProgress, attachmentStoreRef.current, signal, fileStem, noteColorSettings(), userSettings.protectedViews));
  const exportAllDocxZip = (ns: LocalNote[], fileStem?: string) =>
    runBulkExport(null, (ex) => ex.HTML_ARCHIVE_STEPS, async (signal, onProgress) =>
      (await loadExport()).exportAllDocxZip(ns, imageStoreRef.current, userSettings.folders, onProgress, attachmentStoreRef.current, signal, fileStem, noteColorSettings(), userSettings.protectedViews));
  const exportAllJson = (ns: LocalNote[]) =>
    runExport('json', async () => (await loadExport()).exportAllJson(ns, userSettings.folders, userSettings.itemStyles, userSettings.customThemes, userSettings.factors, userSettings.customHabits, userSettings.customIcons, userSettings.spaceSlots, userSettings.themeIcons));
  const exportEncryptedBackup = (ns: LocalNote[]) =>
    runExport('encrypted', async () =>
      (await loadExport()).exportEncryptedBackup(ns, auth.encryptionKey, userSettings.folders, userSettings.itemStyles, userSettings.customThemes, userSettings.factors, userSettings.customHabits, userSettings.customIcons, userSettings.spaceSlots, userSettings.themeIcons));
  const vaultOmissionLines = (omittedFiles: number, omittedReminders: number): string[] => [
    ...(omittedFiles > 0 ? [t('importExport:export.vaultOmittedFiles', { count: omittedFiles })] : []),
    ...(omittedReminders > 0 ? [t('importExport:export.vaultOmittedReminders', { count: omittedReminders })] : []),
  ];
  const exportVault = (ns: LocalNote[]) =>
    runExport('vault', async () => {
      const { omittedFiles, omittedReminders } = await (await loadExport()).exportVaultBitwarden(ns, userSettings.folders);
      const notesOut = vaultOmissionLines(omittedFiles, omittedReminders);
      if (notesOut.length > 0) setExportProgress({ status: notesOut.join('\n\n'), done: true });
    });
  const exportVaultZip = (ns: LocalNote[]) =>
    runBulkExport('vault', (ex) => ex.VAULT_ZIP_STEPS, async (signal, onProgress) => {
      const res = await (await loadExport()).exportVaultBitwardenZip(ns, userSettings.folders, attachmentStoreRef.current, onProgress, signal);
      const notesOut = vaultOmissionLines(0, res.omittedReminders);
      return { ...res, ...(notesOut.length > 0 ? { notice: notesOut.join('\n\n') } : {}) };
    });
  const exportVaultCxf = (ns: LocalNote[]) =>
    runExport('vault', async () => {
      // An SSH key the format cannot carry as a key is in the file as text; the window says how many.
      const { demotedSshKeys, omittedFiles = 0, omittedReminders = 0 } = await (await loadExport()).exportVaultCxf(ns, userSettings.folders);
      const notesOut = [
        ...(demotedSshKeys > 0 ? [t('importExport:export.cxfDemotedSshKeys', { count: demotedSshKeys })] : []),
        ...vaultOmissionLines(omittedFiles, omittedReminders),
      ];
      if (notesOut.length > 0) setExportProgress({ status: notesOut.join('\n\n'), done: true });
    });
  // iOS 26: the same document, handed to another app through the system sheet.
  const exportVaultCxp = (ns: LocalNote[]) =>
    runExport('vault', async () => {
      const { demotedSshKeys } = await (await import('../credentialExchange')).exportVaultCxp(ns, userSettings.folders);
      if (demotedSshKeys > 0) setExportProgress({ status: t('importExport:export.cxfDemotedSshKeys', { count: demotedSshKeys }), done: true });
    });
  const exportBookmarks = (ns: LocalNote[]) =>
    runExport('bookmarks', async () => {
      // Addresses other than http and https stay out of the file; the window says how many.
      const skipped = await (await loadExport()).exportBookmarksHtml(ns, userSettings.folders);
      if (skipped) setExportProgress({ status: skipped, done: true });
    });
  const exportContacts = (ns: LocalNote[]) =>
    runExport('contacts', async () => (await loadExport()).exportContactsVcf(ns));
  const exportCalendar = (ns: LocalNote[]) =>
    runExport('calendar', async () => (await loadExport()).exportCalendarIcs(ns, userSettings.protectedViews));
  // Every drawing as a .excalidraw file in one .zip, through the bulk
  // window: pictures are read one by one, and a missing one is reported.
  const exportDrawings = (ns: LocalNote[]) =>
    runBulkExport('drawing', (ex) => ex.DRAWINGS_STEPS, async (signal, onProgress) =>
      (await loadExport()).exportDrawingsZip(ns, imageStoreRef.current, onProgress, signal));
  const printNote = (n: LocalNote, titleOnly = false) =>
    runExport('pdf', async () => {
      const request = exportNumber.current;
      const ex = await loadExport();
      await ex.printNote(n, imageStoreRef.current, userSettings.folders, attachmentStoreRef.current, titleOnly, noteColorSettings(),
        (missing) => new Promise<boolean>((resolve, reject) => {
          const cancel = () => reject(new DOMException('Print cancelled', 'AbortError'));
          if (request !== exportNumber.current) return cancel();
          const confirmPrint = (answer: boolean) => {
            if (pendingPrint.current !== confirmPrint) return;
            pendingPrint.current = undefined;
            if (answer) resolve(true);
            else cancel();
          };
          setExportProgress({ status: ex.describeMissing(missing), done: false, confirmPrint });
        }), trackersVisible);
    });
  const importEncryptedBackup = async (file: File, foreignPhrase?: string, session = importSession(auth.pubkey)): Promise<{ imported: number; updated: number; unchanged: number }> => {
    // The restore matches the backup's notes by id against this device's
    // copy, so it waits for this device's first clean pull (pullState.ts).
    const gate = restoreGateNow();
    if (gate !== 'open') throw new Error(i18n.t(RESTORE_WAIT_LINE[gate]));
    const releaseLockReload = holdLockReload();
    try {
      const buf = await readBlobBytes(file);
      const ex = await loadExport();
      const backup = foreignPhrase !== undefined
        ? ex.decryptBackupWithForeignPhrase(buf, foreignPhrase)
        : ex.decryptBackup(buf, auth.encryptionKey);
      const { applyImport } = await import('../import/apply');
      const parsed = {
        notes: backup.notes.map((n) => ({
          // The note's own id, which is what turns this from a second copy of
          // the vault into a repair of it. Backups written before ids were
          // carried have none, and those still come in as new notes.
          ...(typeof n.id === 'string' && n.id ? { id: n.id } : {}),
          title: n.title,
          body: n.body,
          tags: n.tags,
          createdAt: n.createdAt,
          updatedAt: n.updatedAt,
          ...(typeof n.editedAt === 'string' ? { editedAt: n.editedAt } : {}),
          starred: n.starred === 1,
          trashed: n.trashed === 1,
          type: n.type,
          locked: n.locked === 1,
          pinProtected: n.pinProtected === 1,
          trackers: n.trackers,
          folderId: n.folderId ?? null,
          archived: n.archived === 1,
        })),
        warnings: [],
        transforms: [],
        source: 'privacynotes' as const,
      };
      await ensureImportLogLoaded();
      session.check();
      const result = await applyImport(parsed, undefined, [], undefined, session);
      session.check();
      if (result.errors.length > 0) throw new Error(result.errors.join('\n'));
      // Settings have no undo, so v3 backup folders, looks, custom themes, and
      // trackers merge only after the note transaction succeeds (backupRestore.ts).
      const settings = remapRestoredNotes(backup, result.restoredIds);
      if (foreignPhrase !== undefined) settings.pauseRestoredFeeds = true;
      mutateSettings((prev) => settingsAfterRestore(prev, settings), session.stamp);
      recordAdminEvent(supabase, 'import', 'encrypted');
      return {
        imported: result.imported,
        updated: result.updated ?? 0,
        unchanged: result.unchanged ?? 0,
      };
    } finally {
      releaseLockReload();
    }
  };

  /** The looks and custom themes a full backup zip carries, merged as the
   *  .pnbackup restore merges them, with each folder look moved to the id its
   *  folder came back under. */
  const mergeRestoredSettings: MergeRestoredSettings = (settings, savedToFinal, approve, since) =>
    mutateSettings((prev) => {
      const next = settingsAfterRestore(prev, {
        itemStyles: remapFolderLooks(settings.itemStyles, savedToFinal),
        spaceSlots: settings.spaceSlots,
        customThemes: settings.customThemes,
        customIcons: settings.customIcons,
        themeIcons: settings.themeIcons,
        factors: settings.factors,
        customHabits: settings.customHabits,
        medications: settings.medications,
        customTrackers: settings.customTrackers,
        favoriteTags: settings.favoriteTags,
        calendarFeeds: settings.calendarFeeds,
        pauseRestoredFeeds: settings.pauseRestoredFeeds,
        dashboard: settings.dashboard,
        defaultTemplates: settings.defaultTemplates,
        // The folder came back under a new id when the vault had lost it.
        agentFolder: typeof settings.agentFolder === 'string' ? savedToFinal.get(settings.agentFolder) ?? settings.agentFolder : undefined,
        trackerSetup: settings.trackerSetup,
      });
      // Returning the cache object itself skips the write and the sync generation.
      return approve(prev, next) ? next : prev;
    }, since);
  const exportSettingsBackup = async (): Promise<boolean> => {
    let saved = false;
    await runExport('json', async () => {
      const { exportSettingsBackupFile } = await import('../settingsBackup');
      const res = await exportSettingsBackupFile(userSettings);
      saved = res.saved;
    });
    return saved;
  };
  const restoreSettingsBackup = async (parsed: ParsedSettingsBackup): Promise<void> => {
    const gate = restoreGateNow();
    if (gate !== 'open') throw new Error(i18n.t(RESTORE_WAIT_LINE[gate]));
    const releaseLockReload = holdLockReload();
    try {
      const { applyAccountSettingsBackup, applyDeviceSettingsBackup, settingsFitSyncedRow } = await import('../settingsBackup');
      // A file that would leave settings too large to sync is refused before
      // anything changes (the server refuses a settings row over 4 MiB).
      if (!settingsFitSyncedRow(applyAccountSettingsBackup(userSettings, parsed))) {
        throw new Error(i18n.t('importExport:settingsBackup.tooLarge'));
      }
      let nextCustomThemes = userSettings.customThemes;
      let nextThemeIcons = userSettings.themeIcons;
      mutateSettings((prev) => {
        const next = applyAccountSettingsBackup(prev, parsed);
        nextCustomThemes = next.customThemes;
        nextThemeIcons = next.themeIcons;
        return next;
      });
      await applyDeviceSettingsBackup(parsed, {
        allowPro: proUnlocked(Boolean(auth.isPro)),
        customThemes: nextCustomThemes,
        themeIcons: nextThemeIcons,
      });
    } finally {
      releaseLockReload();
    }
  };
  const resetAllSettings = async (scope: SettingsResetScope): Promise<void> => {
    if (scope === 'all') {
      const gate = restoreGateNow();
      if (gate !== 'open') throw new Error(i18n.t(RESTORE_WAIT_LINE[gate]));
    }
    const releaseLockReload = holdLockReload();
    try {
      const { resetAccountSettings, resetDeviceSettings } = await import('../settingsBackup');
      if (scope === 'all') {
        mutateSettings((prev) => resetAccountSettings(prev));
      }
      resetDeviceSettings();
    } finally {
      releaseLockReload();
    }
  };
  return {
    mergeRestoredSettings,
    exportSettingsBackup,
    restoreSettingsBackup,
    resetAllSettings,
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
    exportNotesMarkdownZip,
    exportAllHtmlZip,
    exportAllDocxZip,
    closeExportProgress,
    exportAllJson,
    exportEncryptedBackup,
    exportVault,
    exportVaultZip,
    exportVaultCxf,
    exportVaultCxp,
    exportBookmarks,
    exportContacts,
    exportCalendar,
    exportDrawings,
    printNote,
    importEncryptedBackup,
    exportEncryptedFullBackup,
    decryptFullBackup,
  };
}
