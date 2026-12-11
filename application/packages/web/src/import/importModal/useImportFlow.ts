import { useMemo, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { isOversizeImport } from '../../noteSplit';
import { importerIdToSource, sourceLabel } from '../registry';
import { createSupabaseQuotaPort, prepareImportPreview, type PhotoEstimate, type QuotaCheck } from '../importPreflight';
import { runImport } from '../importRun';
import type { ImporterEntry } from '../types';
import type { useAuth } from '../../auth';
import { recordAdminEvent } from '../../adminEvents';
import { missingItemsLabel } from '../../export';
import type { ImportDestination } from '../destination';
import { proUnlocked } from '../../demo';
import { RESTORE_WAIT_LINE, restoreGateNow, useRestoreGate } from '../../pullState';
import { formatBytes } from '../../formatBytes';
import { ImportFileError } from '../zipEntry';
import { holdLockReload } from '../../lockReload';
import { usesOwnStorage } from '../../ownStorageUse';
import type { ImportModalProps, Phase } from './types';

/**
 * The words an import failure shows (#758). An importer's own Error carries a
 * sentence written for the person and is shown as it is, and a zip that would
 * not open already has one (ImportFileError). A built-in error (a SyntaxError
 * from JSON.parse, a TypeError, a RangeError, a DOMException) is the code or
 * the device failing: its text means nothing to the person, so it gets a plain
 * sentence, and its own text stays as the technical detail for a bug report.
 */
function importFailure(err: unknown, imp: ImporterEntry, size: number | undefined, t: TFunction): { message: string; detail?: string } {
  if (err instanceof ImportFileError) return { message: err.message, detail: err.detail };
  const builtIn =
    err instanceof SyntaxError ||
    err instanceof TypeError ||
    err instanceof RangeError ||
    err instanceof ReferenceError ||
    err instanceof DOMException;
  if (err instanceof Error && !builtIn) return { message: err.message };
  const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  if (err instanceof RangeError && size !== undefined && /memory|allocat/i.test(err.message)) {
    return { message: t('errors.outOfMemory', { size: formatBytes(size) }), detail };
  }
  return { message: t('errors.unreadable', { importer: sourceLabel(imp, t) }), detail };
}

/**
 * The import run of the window: the phase, the picked file, the choices of
 * the check step, and the handlers that read a file (`runParseFlow`) and
 * write it (`handleConfirm`). A restore of our own backup enters here too:
 * `runParseFlow` gets the plain zip, already decrypted (`restoreFlow.tsx`),
 * and `handleConfirm` reads the restore gate before it writes anything.
 *
 * Hooks 4 to 18 of `ImportModal`, in their old order. `startedInitialRestore`
 * belongs to the effect in `useRestoreFlow`; it is declared here because its
 * place in the hook order is here.
 */
export function useImportFlow({
  t, auth, supabase, isPro, importTarget, onCreateImportFolder, onImportFolders, onUndoImportFolders,
  onImportSettings, onImportTagColors, onBlobsRestored, onImported, onClose,
}: {
  t: TFunction<'importExport'>;
  auth: ReturnType<typeof useAuth>['auth'];
  supabase: ReturnType<typeof useAuth>['supabase'];
  isPro: boolean;
} & Pick<ImportModalProps, 'importTarget' | 'onCreateImportFolder' | 'onImportFolders' | 'onUndoImportFolders' | 'onImportSettings' | 'onImportTagColors' | 'onBlobsRestored' | 'onImported' | 'onClose'>) {
  const [phase, setPhase] = useState<Phase>({ kind: 'pick' });
  const restoreGate = useRestoreGate();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  /** Keep the raw file around so restoreBlobs can re-read it after applyImport. */
  const selectedFileRef = useRef<File | null>(null);
  const startedInitialRestore = useRef(false);
  const [activeImporter, setActiveImporter] = useState<ImporterEntry | null>(null);
  const [autoTag, setAutoTag] = useState(true);
  // Outside Personal, an import goes into a new folder in that space: an
  // unfiled item is always in Personal, so otherwise it would seem to vanish.
  const [destination, setDestination] = useState<ImportDestination>(
    importTarget?.openSpace && importTarget.openSpace !== 'personal' ? 'new' : 'none',
  );
  /** Obsidian only: also add each folder name as a tag. Folders are
   *  rebuilt regardless; this is extra tag-based navigation. Defaults on
   *  for free (folder actions are locked for them) and off for Pro. */
  const [folderTags, setFolderTags] = useState(!proUnlocked(isPro));
  // Firefox tags and address-bar keywords. On by default: they are the
  // user's own labels, and dropping data silently is the worse default.
  const [browserTags, setBrowserTags] = useState(true);
  // Notes too large to sync are cut at their headings unless the person
  // unticks it in the preview.
  const [splitOversize, setSplitOversize] = useState(true);
  const oversizeCount = useMemo(
    () => (phase.kind === 'preview' ? phase.parsed.notes.filter(isOversizeImport).length : 0),
    [phase],
  );
  /** Contacts: whether the address book's photos come along. On by
   *  default, forced off when the estimate does not fit the quota. */
  const [importPhotos, setImportPhotos] = useState(true);
  const [photoEstimate, setPhotoEstimate] = useState<PhotoEstimate | null>(null);
  /** Quota preflight result. null = not checked yet (e.g. RPC failed,
   *  unauthenticated). Surfaces a warning + blocks the Import button
   *  when the estimated ciphertext exceeds available capacity. */
  const [quotaCheck, setQuotaCheck] = useState<QuotaCheck | null>(null);

  function handlePickImporter(importer: ImporterEntry) {
    if (!importer.enabled) return;
    setActiveImporter(importer);
    // Defer clicking until the input exists - React hasn't rendered the
    // hidden input yet on first click. One tick later is enough.
    requestAnimationFrame(() => fileInputRef.current?.click());
  }

  async function handleFileSelected(
    e: React.ChangeEvent<HTMLInputElement>
  ) {
    const file = e.target.files?.[0];
    // Reset the input so picking the same file again still fires change.
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file || !activeImporter) return;
    await runParseFlow(activeImporter, file);
  }

  /** Parse one file through one importer: progress, quota preflight,
   *  oversize warnings, preview. The picker enters here with the chosen
   *  file; the .pnbackupz restore enters with the DECRYPTED zip, so the
   *  sealed backup reuses the whole flow, blob restore included. */
  async function runParseFlow(importer: ImporterEntry, file: File) {
    selectedFileRef.current = file;

    setPhase({
      kind: 'parsing',
      importer,
      status: t('status.readingFile'),
    });

    try {
      const prepared = await prepareImportPreview({
        importer,
        file,
        quota: {
          // The demo's room is Pro's, not the Free cap (beta.privacynotes.app #288).
          ...createSupabaseQuotaPort(supabase, proUnlocked(isPro)),
          // The files of an account in its own storage use none of our room (own-storage.md, section 5).
          filesElsewhere: async () => auth.status === 'authenticated' && (await usesOwnStorage(auth.pubkey)),
        },
        isPro,
        onProgress: (msg) =>
          setPhase((prev) =>
            prev.kind === 'parsing' ? { ...prev, status: msg } : prev,
          ),
      });
      setPhotoEstimate(prepared.photoEstimate);
      setImportPhotos(prepared.importPhotos);
      setQuotaCheck(prepared.quotaCheck);
      setPhase({
        kind: 'preview',
        importer,
        file: { name: file.name, size: file.size },
        parsed: prepared.parsed,
      });
    } catch (err) {
      setPhase({ kind: 'error', importer, ...importFailure(err, importer, file.size, t) });
    }
  }

  /** The "Add to" folder; a new one it makes goes into `made`. */
  function resolveDestination(importer: ImporterEntry, made: string[]): string | null {
    if (!importTarget || destination === 'none') return null;
    if (destination === 'new') {
      const folder = onCreateImportFolder?.(sourceLabel(importer, t)) ?? null;
      if (folder?.created) made.push(folder.id);
      return folder?.id ?? null;
    }
    return importTarget.folders.some((f) => f.id === destination.folderId) ? destination.folderId : null;
  }

  async function handleConfirm() {
    if (phase.kind !== 'preview') return;
    const { importer, parsed } = phase;
    // Our own backups match their notes by id against this device's copy, so
    // they wait for its first clean pull, before the folder merge below or
    // any other write (pullState.ts).
    if (importer.restore) {
      const gate = restoreGateNow();
      if (gate !== 'open') {
        setPhase({ kind: 'error', importer, message: t(RESTORE_WAIT_LINE[gate]) });
        return;
      }
    }
    setPhase({ kind: 'applying', importer });
    // The "Add to" folder this import made: the run takes it back with its
    // own folders if the notes do not land (backlog 217). A throw anywhere
    // ends on the error screen, never on "applying".
    const madeFolders: string[] = [];
    let notesWritten = false;
    const showFailure = (err: unknown) => {
      console.warn('Import failed:', err);
      const { message, detail } = importFailure(err, importer, selectedFileRef.current?.size, t);
      setPhase({
        kind: 'error',
        importer,
        message: notesWritten ? message : t('errors.importNothingChanged', { detail: message }),
        detail,
      });
    };
    // The import runs on behind the lock: the lock reloads the page only when it ends (lockReload.ts).
    const releaseLockReload = holdLockReload();
    try {
      // A restore keeps the backup's own folders, so the row is for other apps.
      const restore = importer.restore === true;
      const target = restore ? null : resolveDestination(importer, madeFolders);
      // Every step of the import, in its one order (importRun.ts). A restore
      // puts notes back as the backup holds them, and its preview counts no
      // folder tags, so a backup takes none.
      const run = await runImport(parsed, {
        target,
        targetMade: madeFolders.length > 0,
        folderTags: !restore && folderTags,
        browserTags,
        splitOversize,
        dropContactPhotos: !!photoEstimate && (!importPhotos || !photoEstimate.fits),
        sourceTag: autoTag && importer.sourceTag ? importer.sourceTag : undefined,
        space: restore ? 'personal' : undefined,
      }, {
        mergeFolders: onImportFolders,
        undoFolders: onUndoImportFolders,
        applySettings: onImportSettings,
        applyTagColors: onImportTagColors,
        blobsStored: onBlobsRestored,
        media: {
          start: () => setPhase({ kind: 'parsing', importer, status: t('status.importingBlobs') }),
          progress: (msg) => setPhase((prev) => (prev.kind === 'parsing' ? { ...prev, status: msg } : prev)),
          end: () => setPhase({ kind: 'applying', importer }),
        },
      });
      if (run.kind === 'refused') {
        setPhase({
          kind: 'error',
          importer,
          message: t('errors.importNothingChanged', { detail: run.errors.join('\n') }),
        });
        return;
      }
      if (run.kind === 'failed') {
        // The run took back what it made; only the words are left.
        notesWritten = run.written;
        showFailure(run.error);
        return;
      }
      const { result } = run;
      notesWritten = true;
      // A media failure must never sink into a console.warn: that makes the
      // worst outcome the quietest one, where the notes land, every image
      // reference stays an un-rewritten placeholder token, and the modal
      // closes on a success toast with nothing on screen saying the pictures
      // are gone. The run records the reason, and the modal stays open on it -
      // the notes land either way, so this is reported ON TOP of a real
      // import, never instead of one.
      let mediaError = run.mediaError;
      // A backup that lists a picture or a file and does not carry it is
      // reported the same way.
      let missingMessage: string | null = null;

      // For PrivacyNotes full backups, restore images + attachments from
      // the zip (uses manifest-based restoration, not parsed.blobs).
      if (importer.restore && selectedFileRef.current) {
        setPhase({
          kind: 'parsing',
          importer,
          status: t('status.restoringBlobs'),
        });
        try {
          const { restoreBlobs } = await import('../privacynotes');
          const restored = await restoreBlobs(
            selectedFileRef.current,
            (msg) => setPhase((prev) => (prev.kind === 'parsing' ? { ...prev, status: msg } : prev)),
            auth.status === 'authenticated' ? { supabase, pubkey: auth.pubkey } : undefined,
          );
          // Re-trigger pending uploads so restored blobs reach Supabase.
          // Without this, blobs sit in local cache but never get uploaded,
          // making them unavailable on other devices.
          onBlobsRestored?.();
          if (restored.missing.length > 0) {
            missingMessage = t('errors.blobsNotInBackup', {
              count: restored.missing.length,
              items: missingItemsLabel(restored.missing),
            });
          }
        } catch (err) {
          // Notes are already imported, so this never rolls anything back -
          // but a backup that restored its notes and lost its images is not
          // a restore, and the user has to be told.
          console.warn('Blob restore failed:', err);
          mediaError ??= err instanceof Error ? err.message : String(err);
        }
      }

      // Fire anonymous import telemetry. No user identifier, no content -
      // just `{type: 'import', source: 'google-keep' | 'standard-notes'}`
      // so we can see which import paths are actually getting exercised.
      // Swallows its own errors; never blocks the happy path.
      const source = importerIdToSource(importer.id);
      if (source) {
        recordAdminEvent(supabase, 'import', source);
      }

      // The notes exist locally whatever happened to the media, so the
      // parent hears about them first: the list has to refresh and the sync
      // has to run even when the error phase below keeps the modal open.
      onImported(result.imported, result.skippedDuplicates, { updated: result.updated ?? 0, unchanged: result.unchanged ?? 0 });
      const message = mediaError
        ? t('errors.blobImportFailed', { detail: mediaError })
        : missingMessage;
      if (message) {
        setPhase({ kind: 'error', importer, message });
        return;
      }
      onClose();
    } catch (err) {
      if (!notesWritten) onUndoImportFolders?.(madeFolders);
      showFailure(err);
    } finally {
      releaseLockReload();
    }
  }

  function handleBackToPick() {
    setActiveImporter(null);
    selectedFileRef.current = null;
    setQuotaCheck(null);
    setPhase({ kind: 'pick' });
  }

  return {
    phase, setPhase, restoreGate, fileInputRef, startedInitialRestore, activeImporter,
    autoTag, setAutoTag, destination, setDestination, folderTags, setFolderTags, browserTags, setBrowserTags,
    splitOversize, setSplitOversize, oversizeCount, importPhotos, setImportPhotos, photoEstimate, quotaCheck,
    handlePickImporter, handleFileSelected, runParseFlow, handleConfirm, handleBackToPick,
  };
}

/** What `useImportFlow` returns; the shell hands it on whole. */
export type ImportFlow = ReturnType<typeof useImportFlow>;
