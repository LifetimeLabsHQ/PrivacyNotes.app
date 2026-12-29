import { importSession } from '../importSession';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { db } from '../../db';
import { isOversizeImport } from '../../noteSplit';
import { importerIdToSource, sourceLabel } from '../registry';
import { createSupabaseQuotaPort, prepareImportPreview, type PhotoEstimate, type QuotaCheck } from '../importPreflight';
import { runImport } from '../importRun';
import { isLocalQuotaError } from '../../attachmentLimits';
import type { ImporterEntry } from '../types';
import type { useAuth } from '../../auth';
import { recordAdminEvent } from '../../adminEvents';
import { missingItemsLabel } from '../../export';
import { claimBackupFile, releaseBackupFile } from '../../export/encryptedBackup';
import { onSessionWipe } from '../../localKey';
import { existingImportFolder, type ImportDestination } from '../destination';
import type { SpaceId } from '../../spaces';
import { proUnlocked } from '../../demo';
import { RESTORE_WAIT_LINE, restoreGateNow, useRestoreGate } from '../../pullState';
import { formatBytes } from '../../formatBytes';
import { ImportFileError } from '../zipEntry';
import { ImportTextTooLargeError } from '../markdownFile';
import { restoreEffects, sameEffects, tryRestoreSettings, type PendingRestore } from './restoreEffects';
import { reLockGeneration } from '../../appReLock';
import { holdBlobIds } from '../../imageGC';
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
  if (isLocalQuotaError(err)) return { message: t('upload.deviceFull') };
  if (err instanceof ImportFileError) return { message: err.message, detail: err.detail };
  if (err instanceof ImportTextTooLargeError) {
    const retry = t('errors.smallerExport', { defaultValue: 'Export smaller files and import them one at a time.' });
    return { message: `${err.message} ${retry}` };
  }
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
  onImportSettings, onImportTagColors, onBlobsRestored, onImported, onOpenImportResult, onClose,
}: {
  t: TFunction<'importExport'>;
  auth: ReturnType<typeof useAuth>['auth'];
  supabase: ReturnType<typeof useAuth>['supabase'];
  isPro: boolean;
} & Pick<ImportModalProps, 'importTarget' | 'onCreateImportFolder' | 'onImportFolders' | 'onUndoImportFolders' | 'onImportSettings' | 'onImportTagColors' | 'onBlobsRestored' | 'onImported' | 'onOpenImportResult' | 'onClose'>) {
  const [phase, setPhase] = useState<Phase>({ kind: 'pick' });
  useLayoutEffect(() => {
    if (phase.kind === 'error') cancelPreview();
    if (phase.kind === 'preview' && phase.parsed.cachedMedia) {
      return holdBlobIds(phase.parsed.cachedMedia.map((file) => file.id));
    }
  }, [phase]);
  const restoreGate = useRestoreGate();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  /** Keep the raw file around so restoreBlobs can re-read it after applyImport. */
  const selectedFileRef = useRef<File | null>(null);
  const startedInitialRestore = useRef(false);
  const [activeImporter, setActiveImporter] = useState<ImporterEntry | null>(null);
  const [autoTag, setAutoTag] = useState(true);
  const [{ destination, space }, setSelection] = useState<{
    destination: ImportDestination;
    space?: SpaceId | null;
  }>({ destination: 'none' });
  function setDestination(value: ImportDestination) {
    const into = typeof value === 'string'
      ? importTarget?.openSpace
      : importTarget?.spaceOf?.get(value.folderId) ?? 'personal';
    setSelection({ destination: value, space: into });
  }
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
  const [estimates, setQuotaCheck] = useState<{ quotaCheck: QuotaCheck | null; splitQuota?: QuotaCheck } | null>(null);
  const fullQuota = (splitOversize && estimates?.splitQuota) || estimates?.quotaCheck || null;
  const mounted = useRef(true);
  const behindLock = useRef(false);
  const active = useRef<ReturnType<typeof importSession> | null>(null);
  const preview = useRef<AbortController | null>(null);
  function cancelPreview(keep?: File) {
    if (!preview.current) return;
    preview.current.abort();
    preview.current = null;
    if (selectedFileRef.current !== keep) {
      releaseBackupFile(selectedFileRef.current);
      selectedFileRef.current = null;
    }
  }
  useLayoutEffect(() => {
    mounted.current = true;
    const locks = reLockGeneration();
    const unsubscribe = onSessionWipe(cancelPreview);
    return () => {
      mounted.current = false;
      behindLock.current = locks !== reLockGeneration();
      unsubscribe();
      // Strict Mode immediately remounts the same dialog after its one-time file handoff.
      queueMicrotask(() => { if (!mounted.current) cancelPreview(); });
    };
  }, []);
  const [bookmarkArchiveAcknowledged, setBookmarkArchiveAcknowledged] = useState(false);

  function startSession(keep?: File) {
    cancelPreview(keep);
    const controller = new AbortController();
    preview.current = controller;
    const session = importSession(auth.status === 'authenticated' ? auth.pubkey : undefined,
      () => (mounted.current || behindLock.current) && active.current === session);
    active.current = session;
    return { ...session, signal: controller.signal };
  }
  const quotaCheck = useMemo(() => {
    if (!fullQuota || importPhotos || !photoEstimate?.fits || photoEstimate.available === null) return fullQuota;
    const estimatedBytes = fullQuota.estimatedBytes - photoEstimate.bytes;
    const exceedsBytes = estimatedBytes > fullQuota.availableBytes;
    return { ...fullQuota, estimatedBytes, exceedsBytes, exceeds: exceedsBytes || !!fullQuota.exceedsNotes };
  }, [fullQuota, importPhotos, photoEstimate]);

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
  async function runParseFlow(importer: ImporterEntry, file: File, session = startSession(), recover = false) {
    if (session.signal.aborted || !session.current()) return;
    selectedFileRef.current = file;
    setBookmarkArchiveAcknowledged(false);
    // Unfiled items land in Personal. Pin the default folder before parsing,
    // including the existing folder that the picker displays in place of New.
    if (importTarget?.openSpace && importTarget.openSpace !== 'personal' && !importer.restore) {
      const folderId = existingImportFolder(importTarget, sourceLabel(importer, t));
      setDestination(folderId ? { folderId } : 'new');
    } else setDestination('none');

    setPhase({
      kind: 'parsing',
      importer,
      status: t('status.readingFile'),
    });

    try {
      const prepared = await prepareImportPreview({
        importer: recover && importer.restore ? {
          async parse(input, progress) {
            const parsed = await importer.parse(input, progress);
            const { recoverNoteCopies } = await import('../privacynotes');
            return recoverNoteCopies(input, parsed);
          },
        } : importer,
        file,
        quota: {
          // The demo's room is Pro's, not the Free cap (beta.privacynotes.app #288).
          ...createSupabaseQuotaPort(supabase, proUnlocked(isPro)),
          // The files of an account in its own storage use none of our room (own-storage.md, section 5).
          filesElsewhere: async () => auth.status === 'authenticated' && (await usesOwnStorage(auth.pubkey)),
        },
        isPro,
        check: session.check,
        signal: session.signal,
        onProgress: (msg) => {
          session.signal.throwIfAborted();
          session.check();
          setPhase(prev => prev.kind === 'parsing' ? { ...prev, status: msg } : prev);
        },
      });
      if (session.signal.aborted || !session.current()) return;
      setPhotoEstimate(prepared.photoEstimate);
      setImportPhotos(prepared.importPhotos);
      setQuotaCheck({ quotaCheck: prepared.quotaCheck, splitQuota: prepared.splitQuota });
      setPhase({
        kind: 'preview',
        importer,
        file: { name: file.name, size: file.size },
        parsed: prepared.parsed,
        ...(prepared.duplicatePreview
          ? {
              alreadyImported: prepared.duplicatePreview.alreadyImported,
              newNotes: prepared.duplicatePreview.newNotes,
            }
          : {}),
      });
    } catch (err) {
      if (session.signal.aborted || !session.current()) return;
      setPhase({ kind: 'error', importer, ...importFailure(err, importer, file.size, t) });
    }
  }

  // A missing target means folder access is locked. It differs from an
  // available target with no space filter (All).
  const destinationUnavailable = phase.kind === 'preview' && !phase.importer.restore && (
    (space != null && importTarget?.liveIds && !importTarget.liveIds.includes(space))
    || (typeof destination === 'string'
      ? importTarget?.openSpace !== space
      : !importTarget?.folders.some((f) => f.id === destination.folderId)
        || (importTarget.spaceOf?.get(destination.folderId) ?? 'personal') !== space)
  );

  function resolveDestination(importer: ImporterEntry, made: string[]): string | null | false {
    if (destination === 'none') return null;
    if (destination === 'new') {
      const folder = onCreateImportFolder?.(sourceLabel(importer, t)) ?? null;
      if (folder?.created) made.push(folder.id);
      return folder?.id ?? false;
    }
    return destination.folderId;
  }

  const confirmBlocked = destinationUnavailable || (phase.kind === 'preview'
    && phase.parsed.confirmBookmarkArchive === true && !bookmarkArchiveAcknowledged);

  function setRecovery(enabled: boolean) {
    if (phase.kind === 'preview' && phase.importer.restore && selectedFileRef.current && active.current?.current()) {
      void runParseFlow(phase.importer, selectedFileRef.current, startSession(selectedFileRef.current), enabled);
    }
  }

  const effects = phase.kind === 'preview' ? restoreEffects(phase.parsed.settings) : undefined;

  async function handleConfirm() {
    const session = active.current;
    if (phase.kind !== 'preview' || !preview.current || !session?.current() || confirmBlocked || quotaCheck?.exceeds) return;
    const { importer, parsed } = phase;
    if (parsed.recovery && !parsed.notes.length) return;
    if ((phase.alreadyImported ?? 0) > 0 && phase.newNotes && phase.newNotes.length === 0) return;
    if (effects && !sameEffects(effects, restoreEffects(parsed.settings))) {
      // Refresh the preview before accepting a change from a concurrent sync.
      setPhase({ ...phase });
      return;
    }
    const file = selectedFileRef.current;
    const canReview = () => session.current() && mounted.current && selectedFileRef.current === file;
    let pending: PendingRestore | undefined;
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
    // Take over the preview hold before React cleans up that phase.
    const releaseCache = parsed.cachedMedia && holdBlobIds(parsed.cachedMedia.map((file) => file.id));
    const releaseMedia = importer.restore ? () => { releaseBackupFile(file); releaseCache?.(); } : releaseCache;
    const releaseLockReload = holdLockReload();
    try {
      // A restore keeps the backup's own folders, so the row is for other apps.
      const restore = importer.restore === true;
      const target = restore ? null : resolveDestination(importer, madeFolders);
      if (target === false) return;
      preview.current = null;
      if (restore) claimBackupFile(file, session.check);
      setPhase({ kind: 'applying', importer });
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
        space: restore ? 'personal' : space ?? undefined,
      }, {
        mergeFolders: onImportFolders,
        undoFolders: onUndoImportFolders,
        applySettings: (settings, ids) => {
          if (onImportSettings && session.current() && restoreGateNow() === 'open') {
            pending = tryRestoreSettings(
              (data, mapping, approve) => onImportSettings(data, mapping, approve, session.stamp),
              settings, ids, effects,
            );
          }
        },
        applyTagColors: (colors) => onImportTagColors?.(colors, session.stamp),
        blobsStored: onBlobsRestored,
        media: {
          start: () => setPhase({ kind: 'parsing', importer, status: t('status.importingBlobs') }),
          progress: (msg) => setPhase((prev) => (prev.kind === 'parsing' ? { ...prev, status: msg } : prev)),
          end: () => setPhase({ kind: 'applying', importer }),
        },
        onWriteProgress: (writtenCount, total) =>
          setPhase((prev) =>
            prev.kind === 'applying'
              ? { ...prev, status: `${t('status.writingNotes')} (${writtenCount.toLocaleString()} / ${total.toLocaleString()})` }
              : prev,
          ),
      }, session);
      if (!session.current()) return;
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
      if (!session.current()) return;
      if (importer.restore && file) {
        setPhase({
          kind: 'parsing',
          importer,
          status: t('status.restoringBlobs'),
        });
        try {
          const { restoreBlobs } = await import('../privacynotes');
          if (!session.current()) return;
          const restored = await restoreBlobs(
            file,
            (msg) => setPhase((prev) => (prev.kind === 'parsing' ? { ...prev, status: msg } : prev)),
            auth.status === 'authenticated' ? { supabase, pubkey: auth.pubkey } : undefined,
            parsed.recovery,
            session,
          );
          if (!session.current()) return;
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
          if (!session.current()) return;
          console.warn('Blob restore failed:', err);
          mediaError ??= importFailure(err, importer, file.size, t).message;
        }
      }

      if (restore && !session.current()) return;
      // Fire anonymous import telemetry. No user identifier, no content -
      // just `{type: 'import', source: 'google-keep' | 'standard-notes'}`
      // so we can see which import paths are actually getting exercised.
      // Swallows its own errors; never blocks the happy path.
      const source = importerIdToSource(importer.id);
      if (source) {
        recordAdminEvent(supabase, 'import', source);
      }

      // Resolve newly committed Custom item IDs for post-import navigation on Proton Pass runs.
      let customIds: string[] = [];
      if (importer.id === 'proton-pass' && result.noteIds.length > 0 && onOpenImportResult) {
        try {
          const committed = await db.notes.bulkGet(result.noteIds);
          customIds = committed
            .filter((r): r is NonNullable<typeof r> => !!r && r.type === 'custom' && r.deleted !== 1 && r.trashed !== 1)
            .map((r) => r.id);
        } catch {
          customIds = [];
        }
      }

      // The notes exist locally whatever happened to the media, so the
      // parent hears about them first: the list has to refresh and the sync
      // has to run even when the modal stays open on a summary or warning.
      if (!session.current() || !mounted.current) return;
      onImported(result.imported, result.skippedDuplicates, { updated: result.updated ?? 0, unchanged: result.unchanged ?? 0 });
      const message = mediaError
        ? t(restore ? 'errors.restoreMediaFailed' : 'errors.blobImportFailed', { detail: mediaError })
        : missingMessage;
      const warning = run.unprocessedImages
        ? t('errors.unprocessedImages', { count: run.unprocessedImages })
        : null;
      const notice = [message, warning].filter(Boolean).join('\n\n');
      const runPubkey = auth.status === 'authenticated' ? auth.pubkey : null;
      // Media and the notes notification finish before any question. The
      // reload hold ends in finally even if the user never answers.
      function finish(review?: PendingRestore, revision = 0) {
        if (review) {
          let answered = false;
          setPhase({
            kind: 'reviewSettings', effects: review.effects, revision,
            decide: (apply) => {
              // ConfirmModal also calls onClose after onConfirm.
              if (answered || !canReview()) return;
              answered = true;
              try {
                finish(apply && restoreGateNow() === 'open' ? review.retry() : undefined, revision + 1);
              } catch (err) {
                showFailure(err);
              }
            },
          });
        } else if (customIds.length > 0 && canReview()) {
          setPhase({
            kind: 'done',
            importer,
            imported: result.imported,
            skippedDuplicates: result.skippedDuplicates ?? 0,
            customIds,
            pubkey: runPubkey,
            ...(notice ? { notice, warningOnly: !message } : {}),
          });
        } else if (notice) setPhase({ kind: 'error', importer, message: notice, warning: !message });
        else if (canReview()) onClose();
      }
      finish(pending);
    } catch (err) {
      if (!session.current()) return;
      if (!notesWritten) onUndoImportFolders?.(madeFolders);
      showFailure(err);
    } finally {
      releaseMedia?.();
      releaseLockReload();
    }
  }

  function handleBackToPick() {
    cancelPreview();
    setActiveImporter(null);
    active.current = null;
    selectedFileRef.current = null;
    setQuotaCheck(null);
    setPhase({ kind: 'pick' });
  }

  let visiblePhase = phase;
  if (destinationUnavailable && phase.kind === 'preview') {
    const warning = t('destination.unavailable', {
      defaultValue: 'The import destination is unavailable. Choose another folder or reopen the import.',
    });
    visiblePhase = { ...phase, parsed: { ...phase.parsed, warnings: [warning, ...phase.parsed.warnings] } };
  }
  return {
    phase: visiblePhase, effects, setPhase, restoreGate, fileInputRef, selectedFileRef, startedInitialRestore, activeImporter, startSession, mounted,
    autoTag, setAutoTag, destination, setDestination, folderTags, setFolderTags, browserTags, setBrowserTags,
    splitOversize, setSplitOversize, oversizeCount, importPhotos, setImportPhotos, photoEstimate, quotaCheck,
    bookmarkArchiveBlocked: confirmBlocked, bookmarkArchiveAcknowledged, setBookmarkArchiveAcknowledged,
    handlePickImporter, handleFileSelected, runParseFlow, setRecovery, handleConfirm, handleBackToPick,
  };
}

/** What `useImportFlow` returns; the shell hands it on whole. */
export type ImportFlow = ReturnType<typeof useImportFlow>;
