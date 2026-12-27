import { useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import type { SupabaseClient } from '@notes/shared';
import { fetchQuotaUsage } from '../devices';
import { isUnsyncedLocalVault } from '../localOnly';
import { CHUNKED_UPLOAD_THRESHOLD, type AttachmentStore, type UploadAttachmentOptions } from '../attachmentStore';
import { formatFileSize, perFileLimit, validateAttachment } from '../attachmentValidation';
import { FILE_SIZE_LIMIT_WHOLE } from '../attachmentLimits';
import { attachmentLine } from '../fileNames';
import { PRO_BASE_STORAGE_BYTES } from '../pricing';
import { proUnlocked } from '../demo';
import { currentImageOptions, isSupportedImage, processImage } from '../imageProcessing';
import type { LocalNote } from '../db';
import { ensureImportLogLoaded } from '../i18n';
import type { FolderDef } from '../folders';
import { SUPPORTED_EXT } from '../markdownFolder/adapter';
import { importSession } from '../import/importSession';
import { signInStamp, signedOutSince } from '../liveSignIn';
import { holdLockReload } from '../lockReload';
import { commitShare, reservedShares, type ShareSource } from '../shareReceipts';
import { createNote } from '../notesRepo';
import { applyChunkProgress as updateChunkProgress, bindEditorUploadHandlers, executeEditorUpload, type EditorUploadJob } from './editorUpload';
import type { FileUploadEntry } from '../UploadProgressModal';
import type { View } from '../views';
import { uploadFailure } from '../uploadFailure';

/**
 * A file whose bytes are read only when its turn in the upload comes: the
 * share inbox hands a batch over this way, so the window lists every file
 * from the start while only one file is ever held in memory.
 */
export interface LaterFile {
  source?: ShareSource;
  name: string;
  size: number;
  read: (active?: () => boolean) => Promise<File>;
  /** Removes the file from where it waits (the share inbox), for a file the
   *  upload keeps; the upload window offers it on that file's row. */
  discard?: () => Promise<void>;
}

type UploadSource = File | LaterFile;

function canPauseFile(file: UploadSource) {
  return file.size > CHUNKED_UPLOAD_THRESHOLD && perFileLimit(true) > FILE_SIZE_LIMIT_WHOLE;
}

const ENCRYPTED_BACKUP_EXT = /\.(pnbackup|pnbackupz)$/i;

export type PendingFilesPrompt = (
  | { kind: 'markdown'; files: File[] }
  | { kind: 'backup'; file: File }
) & { onCreated?: (id: string) => void };

interface UploadJobRuntime extends EditorUploadJob {
  shared?: LaterFile;
  stored?: boolean;
  filters: { folderId: string | null; tags: string[] };
  onCreated?: (id: string) => void;
}

function isAbortError(err: unknown): boolean {
  return (err instanceof DOMException && err.name === 'AbortError')
    || (err instanceof Error && err.name === 'AbortError');
}

export function useFilesUpload({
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
  onImportFolders,
  onUndoImportFolders,
  importDestination,
  onBlobsRestored,
  inheritFilters,
  isNoteProtected,
  flushEditingBody,
  onNoteBodyUpdated,
}: {
  auth: { status?: string; isPro: boolean; pubkey?: string };
  supabase: SupabaseClient;
  attachmentStoreRef: MutableRefObject<AttachmentStore | null>;
  quotaRef: MutableRefObject<{ usedBytes: number; maxBytes: number } | null>;
  refresh: () => Promise<LocalNote[]>;
  runSync: () => Promise<void>;
  refreshStorage: () => void;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  setView: (next: View) => void;
  setImportToast: Dispatch<SetStateAction<string | null>>;
  /** Merge a rebuilt folder tree into settings under `rootParent` (null: at
   *  the top); returns old id -> kept id, and the ids of the folders it made. */
  onImportFolders?: (folders: FolderDef[], rootParent: string | null) => { idMap: Map<string, string>; created: string[] } | undefined;
  /** Take back the folders a file's failed import made (backlog 217). */
  onUndoImportFolders?: (ids: readonly string[]) => void;
  /** The Import window's default "Add to", decided once per import before the
   *  first await, so a space switch while the files are read cannot move the
   *  import: null for none, else a function that makes (or reuses) the folder,
   *  in Work one named after the source, since unfiled reads as Personal.
   *  Called after the first file parses, so a failed parse leaves no empty
   *  folder; only `{ id, created: true }` is rolled back if no notes are written. */
  importDestination?: () => (() => string | { id: string; created: boolean } | null) | null;
  /** Kick the pending-upload passes once blobs have landed locally. */
  onBlobsRestored?: () => void;
  /** The folder and tags the list the upload started from is filtered by. A
   *  file that misses them lands outside that list, and the auto-select
   *  effect then drops the selection, so the upload reads as doing nothing.
   *  Read at upload time, not
   *  at render time, because the New menu switches to Files on the way here. */
  inheritFilters?: () => { tags: string[]; folderId: string | null | false };
  /** Whether a note is PIN-protected or in a protected section (hides filename in Upload Manager). */
  isNoteProtected?: (noteId: string) => boolean;
  /** Flush any live editor for `noteId` before appending a finished upload to disk. */
  flushEditingBody?: (noteId: string) => void;
  /** Notify the open editor to reload if `noteId` was reopened while its upload finished in the background. */
  onNoteBodyUpdated?: (noteId: string) => void;
}) {
  const { t } = useTranslation('notes');

  // Upload progress window state (normal DockableWindow by default, optional dock/full/minimized toast)
  const [uploadEntries, setUploadEntriesState] = useState<FileUploadEntry[] | null>(null);
  const [uploadMinimized, setUploadMinimized] = useState(false);
  const entriesRef = useRef<FileUploadEntry[] | null>(null);
  const jobsRef = useRef<Map<string, UploadJobRuntime>>(new Map());
  const retries = useRef(new Map<string, Promise<void>>());
  const editorQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const slowTimersRef = useRef(new Set<number>());
  const dismissed = useRef<FileUploadEntry[]>([]);
  const nextEntryIdRef = useRef(1);
  const selectionId = useRef(0);

  function releaseUnlessRetained(source: ShareSource) {
    const retained = (entriesRef.current ?? dismissed.current).some((row) =>
      row.id && (row.status === 'paused' || row.canRetry) && jobsRef.current.get(row.id)?.shared?.source === source);
    if (!retained) reservedShares.delete(source);
  }

  function releaseShare(job?: UploadJobRuntime) {
    if (job?.shared?.source) reservedShares.delete(job.shared.source);
  }

  useEffect(() => {
    const jobs = jobsRef.current;
    const waiting = retries.current;
    const timers = slowTimersRef.current;
    return () => {
      selectionId.current += 1;
      waiting.clear();
      for (const timer of timers) window.clearTimeout(timer);
      timers.clear();
      for (const job of jobs.values()) {
        if (job.controller || !job.stored) {
          job.cancelled = true;
          job.controller?.abort();
        }
        if (!job.resuming) releaseShare(job);
      }
      jobs.clear();
      entriesRef.current = null;
      dismissed.current = [];
    };
  }, []);

  function setUploadEntries(next: FileUploadEntry[] | null) {
    entriesRef.current = next;
    setUploadEntriesState(next);
  }

  function patchEntry(id: string, patch: Partial<FileUploadEntry>) {
    const list = entriesRef.current;
    if (!list) return;
    let changed = false;
    const next = list.map((e) => {
      if (e.id !== id) return e;
      changed = true;
      return { ...e, ...patch };
    });
    if (changed) setUploadEntries(next);
  }

  function removeEntry(id: string) {
    releaseShare(jobsRef.current.get(id));
    jobsRef.current.delete(id);
    const list = entriesRef.current;
    if (!list) return;
    const next = list.filter((e) => e.id !== id);
    if (next.length === 0) {
      setUploadEntries(null);
      setUploadMinimized(false);
    } else {
      setUploadEntries(next);
    }
  }

  function retryableRows() {
    return (entriesRef.current ?? dismissed.current).filter((row) => {
      const job = row.id && jobsRef.current.get(row.id);
      return row.status === 'failed' && row.canRetry && job && job.file && !signedOutSince(job.stamp);
    });
  }

  function closeUploadWindow() {
    // A streaming failure may leave only the picker's File. Keep Retry for this sign-in.
    dismissed.current = retryableRows();
    const keep = new Set(dismissed.current.map((row) => row.id));
    for (const [id, job] of jobsRef.current) if (!keep.has(id)) {
      if (!job.resuming) releaseShare(job);
      jobsRef.current.delete(id);
    }
    setUploadEntries(null);
    setUploadMinimized(false);
  }

  function openOrAppendEntries(entries: FileUploadEntry[], opts?: { minimizeIfIdle?: boolean }) {
    const existing = entriesRef.current ?? [];
    const hasActiveExisting = existing.some((e) => e.status === 'uploading' || e.status === 'paused' || e.status === 'pending');
    if (hasActiveExisting) {
      setUploadEntries([...existing, ...entries]);
      return;
    }
    const retained = retryableRows();
    const keep = new Set(retained.map((row) => row.id));
    for (const old of entriesRef.current ?? dismissed.current) if (old.id && !keep.has(old.id)) jobsRef.current.delete(old.id);
    dismissed.current = [];
    setUploadMinimized(Boolean(opts?.minimizeIfIdle));
    setUploadEntries([...retained, ...entries]);
  }

  const editorEnv = () => ({
    supabase, t, canPauseFile, isAbortError, patchEntry, removeEntry, beginNoteWrite,
    refresh, runSync, refreshStorage, isNoteProtected, flushEditingBody, onNoteBodyUpdated,
    isCurrentStore: (s: AttachmentStore) => attachmentStoreRef.current === s,
  });

  function runEditorJob(entryId: string, store: AttachmentStore) {
    const job = jobsRef.current.get(entryId);
    return job ? executeEditorUpload(job, store, editorEnv()) : Promise.resolve(null);
  }

  // Editor, paperclip and Vault uploads share the Upload Manager for large
  // streaming transfers and error reporting, keeping sequential queueing,
  // pause/resume, retry and cancel without creating separate Files notes.
  useEffect(() => {
    const store = attachmentStoreRef.current;
    if (!store) return;
    return bindEditorUploadHandlers(store, {
      nextId: () => `up-${nextEntryIdRef.current++}`,
      registerJob: (id, job) => {
        jobsRef.current.set(id, Object.assign(job, { filters: { folderId: null, tags: [] } }));
      },
      openOrAppendEntry: (entry, opts) => openOrAppendEntries([entry], opts),
      slowTimers: slowTimersRef.current,
      enqueue: (fn) => {
        const next = editorQueueRef.current.catch(() => undefined).then(fn);
        editorQueueRef.current = next;
        return next;
      },
      env: editorEnv(),
    });
  });

  // Files-pillar upload: when the user picks .md/.zip files, ask whether
  // to import-as-notes (or restore, for our own backup .zip) or store as
  // encrypted attachments before proceeding.
  const noticeTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);
  function clearNoticeLater() {
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setImportToast(null), 4000);
  }

  const [pendingImportableFiles, setPendingImportableFiles] = useState<PendingFilesPrompt | null>(null);
  const filesUploadRef = useRef<HTMLInputElement | null>(null);

  /** Trigger file upload from the Files view. The picker accepts every
   *  type the vault does: the type tabs choose what the list shows, never
   *  what may be added. */
  function handleFilesUpload() {
    if (!entriesRef.current && dismissed.current.length) {
      const rows = retryableRows();
      dismissed.current = [];
      if (rows.length) setUploadEntries(rows);
      else jobsRef.current.clear();
    }
    filesUploadRef.current?.click();
  }

  async function handleFilesSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    await handleFilesDropped(files);
  }

  // Sharing this decision across both drop targets and the picker keeps
  // a backup at the end of a mixed selection out of the upload queue.
  async function handleFilesDropped(files: File[], onCreated?: (id: string) => void) {
    const store = attachmentStoreRef.current;
    if (!store || !files.length) return;
    const stamp = signInStamp();
    const selection = ++selectionId.current;
    setPendingImportableFiles(null);
    try {
      const { classifyFilesZip } = await import('../import/privacynotes');
      let markdown = true;
      for (const file of files) {
        const kind = ENCRYPTED_BACKUP_EXT.test(file.name) ? 'backup' : await classifyFilesZip(file);
        if (selection !== selectionId.current || signedOutSince(stamp)) return;
        if (kind === 'backup') {
          if (files.length === 1) setPendingImportableFiles({ kind, file, onCreated });
          else {
            await ensureImportLogLoaded();
            if (selection !== selectionId.current || signedOutSince(stamp)) return;
            setImportToast(t('importLog:shared.backupUseRestore'));
            clearNoticeLater();
          }
          return;
        }
        if (kind !== 'markdown' && !SUPPORTED_EXT.test(file.name)) markdown = false;
      }
      if (markdown) setPendingImportableFiles({ kind: 'markdown', files, onCreated });
      else await doAttachmentUpload(files, store, undefined, undefined, onCreated);
    } catch (err) {
      if (selection !== selectionId.current || signedOutSince(stamp)) return;
      setImportToast(t('importExport:errors.importNothingChanged', { detail: err instanceof Error ? err.message : String(err) }));
      clearNoticeLater();
    }
  }

  /** Run the import pipeline on markdown/.zip files from the Files pillar.
   *
   *  Runs through `runImport` (`import/importRun.ts`) under `holdLockReload`
   *  with the same defaults as `ImportModal`: the batch's default destination
   *  (undone if no notes land), folder tags for free accounts, oversize-note
   *  splitting, and the `markdown` source tag. */
  async function handleImportFromFiles(files: File[]) {
    const selection = selectionId.current;
    const stamp = signInStamp();
    const session = importSession(auth.pubkey);
    setPendingImportableFiles(null);
    const releaseLockReload = holdLockReload();
    try {
      let firstImported: string | undefined;
      let totalImported = 0;
      let anyWritten = false;
      let totalSkipped = 0;
      let lastFailure: { fileName: string; detail: string } | null = null;
      let lastMediaError: string | null = null;
      let unprocessedImages = 0;
      const isPro = (auth.status === undefined || auth.status === 'authenticated') && auth.isPro;
      const folderTags = !proUnlocked(isPro);
      // Bind the destination now. Only the returned function creates a folder.
      const makeTarget = importDestination?.() ?? null;
      let target: string | null = null;
      let createdTarget = false;
      let targetResolved = false;

      for (const file of files) {
        try {
          const [{ parseMarkdown }] = await Promise.all([import('../import/markdown'), ensureImportLogLoaded()]);
          if (!session.current()) return;
          const parsed = await parseMarkdown(file);
          if (!session.current()) return;
          if (!targetResolved) {
            const resolved = makeTarget ? makeTarget() : null;
            if (makeTarget && resolved === null) {
              // Parsing can outlive the prompt. Never replace a newer selection.
              if (selection === selectionId.current && !signedOutSince(stamp)) {
                setPendingImportableFiles(current => current ?? pendingImportableFiles);
              }
              return;
            }
            if (typeof resolved === 'string') {
              target = resolved;
              createdTarget = false;
            } else if (resolved !== null) {
              target = resolved.id;
              createdTarget = resolved.created;
            }
            targetResolved = true;
          }
          const { runImport } = await import('../import/importRun');
          // A multi-file batch shares `target`; if zero files write anything,
          // the batch undo below removes `target` only when `createdTarget` is true.
          const run = await runImport(
            parsed,
            {
              target,
              folderTags,
              browserTags: false,
              splitOversize: true,
              dropContactPhotos: false,
              sourceTag: 'markdown',
            },
            {
              mergeFolders: onImportFolders ? (folders, _originalIds, rootParent) => onImportFolders(folders, rootParent) : undefined,
              undoFolders: onUndoImportFolders,
              blobsStored: onBlobsRestored,
            },
            session,
          );
          if (!session.current()) return;
          if (run.kind === 'refused') {
            const detail = run.errors.join('\n');
            console.warn('[Files->Import] write failed for', file.name, run.errors);
            lastFailure = { fileName: file.name, detail };
            continue;
          }
          if (run.kind === 'failed') {
            if (run.written) anyWritten = true;
            const detail = run.error instanceof Error ? run.error.message : String(run.error);
            console.warn('[Files->Import] failed for', file.name, run.error);
            lastFailure = { fileName: file.name, detail };
            continue;
          }
          if (run.result.imported > 0 || run.result.noteIds.length > 0) {
            anyWritten = true;
          }
          if (run.mediaError) {
            console.warn('[Files->Import] media failed for', file.name, run.mediaError);
            lastMediaError = run.mediaError;
          }
          unprocessedImages += run.unprocessedImages ?? 0;
          firstImported ??= run.result.noteIds[0];
          totalImported += run.result.imported;
          totalSkipped += run.result.skippedDuplicates ?? 0;
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          console.warn('[Files->Import] failed for', file.name, err);
          lastFailure = { fileName: file.name, detail };
        }
      }

      if (!session.current()) return;
      if (!anyWritten && totalImported === 0 && createdTarget && target !== null) {
        onUndoImportFolders?.([target]);
      }

      if (anyWritten || totalImported > 0) {
        const failure = lastMediaError
          ? t('importExport:errors.blobImportFailed', { detail: lastMediaError })
          : lastFailure
            ? t('toast.uploadFailedFor', { filename: lastFailure.fileName, error: lastFailure.detail })
            : '';
        const mediaWarning = unprocessedImages
          ? t('importExport:errors.unprocessedImages', { count: unprocessedImages })
          : '';
        const notice = [failure, mediaWarning].filter(Boolean).join(' ');
        const summary = totalSkipped > 0
          ? [totalImported > 0 ? t('toast.importedSyncing', { count: totalImported }) : '', t('shell:bookmarks.importSkipped', { count: totalSkipped })].filter(Boolean).join(' ')
          : t('toast.importedSyncing', { count: totalImported });
        setImportToast(notice || summary);
        await refresh();
        if (!session.current()) return;
        void runSync();
        // Switch to Notes so the user sees the imported content immediately
        // instead of staring at the Files pillar wondering if it worked.
        if (pendingImportableFiles?.onCreated && firstImported) pendingImportableFiles.onCreated(firstImported);
        else setView('all');
        clearNoticeLater();
      } else if (totalSkipped > 0) {
        setImportToast(t('shell:bookmarks.importSkipped', { count: totalSkipped }));
        clearNoticeLater();
      } else if (lastFailure) {
        setImportToast(
          t('importExport:errors.importNothingChanged', { detail: lastFailure.detail }),
        );
        clearNoticeLater();
      }
    } catch (err) {
      if (!session.current()) return;
      setImportToast(t('importExport:errors.importNothingChanged', { detail: err instanceof Error ? err.message : String(err) }));
      clearNoticeLater();
    } finally {
      releaseLockReload();
    }
  }

  /** Proceed with normal encrypted-attachment upload for selected files.
   *  Called explicitly via ConfirmModal's onCancel ("Store as files"). */
  async function handleAttachFromFiles<T extends UploadSource>(
    files: T[],
    isCurrent?: () => boolean,
    overrideFilters?: { folderId?: string | null; tags?: string[] },
    onCreated?: (id: string) => void,
  ): Promise<T[]> {
    const store = attachmentStoreRef.current;
    if (!store) return [];
    const busy = new Set((entriesRef.current ?? []).flatMap((entry) => {
      const source = entry.id && jobsRef.current.get(entry.id)?.shared?.source;
      return source && ['uploading', 'paused', 'pending'].includes(entry.status) ? [source.id] : [];
    }));
    const waiting = files.filter((file) => file instanceof File || !file.source || !busy.has(file.source.id));
    if (!waiting.length) return [];
    const sources = waiting.flatMap((file) => file instanceof File || !file.source ? [] : [file.source]);
    for (const source of sources) reservedShares.add(source);
    try {
      return await doAttachmentUpload(waiting, store, isCurrent, overrideFilters, onCreated);
    } finally {
      for (const source of sources) releaseUnlessRetained(source);
    }
  }

  function beginNoteWrite(jobs: EditorUploadJob[]) {
    // Once the note write starts, removing a row cannot remove its line from the note.
    const ids = new Set(jobs.map((job) => job.id));
    for (const job of jobs) job.controller = undefined;
    if (entriesRef.current) setUploadEntries(entriesRef.current.map((row) =>
      row.id && ids.has(row.id) ? { ...row, committing: true, canPause: false, canRetry: false } : row));
  }

  async function saveFileNote(title: string, body: string, filters: UploadJobRuntime['filters'], jobs: UploadJobRuntime[], current: () => boolean) {
    const write = () => createNote(title, body, filters.tags, undefined, 'file', filters.folderId);
    const sources = jobs.flatMap((job) => job.shared?.source ? [job.shared.source] : []);
    if (!sources.length) return write();
    const id = await commitShare(sources, async () => current() ? (await write()).id : null);
    if (!id) throw new Error('share changed');
    return { id };
  }

  function prepareUpload(job: UploadJobRuntime, file: File, current: () => boolean): UploadAttachmentOptions {
    const controller = new AbortController();
    job.controller = controller;
    job.abortReason = undefined;
    job.lastAt = 0;
    job.lastBytes = 0;
    job.speedBps = 0;
    patchEntry(job.id, {
      status: 'uploading',
      ...(job.resuming && { error: undefined, errorCode: undefined, speedBps: undefined, etaSec: undefined }),
      canPause: canPauseFile(file),
    });
    return {
      signal: controller.signal,
      onProgress: (fraction, info) => {
        if (!current() || job.cancelled) return;
        updateChunkProgress(job, patchEntry, fraction, info);
      },
    };
  }

  function pauseOrFail(job: UploadJobRuntime, store: AttachmentStore, err: unknown, { saved = false, later = false }: { saved?: boolean; later?: boolean }) {
    if (job.abortReason === 'pause' && isAbortError(err)) {
      patchEntry(job.id, { status: 'paused', speedBps: undefined, etaSec: undefined, canPause: true });
      return;
    }
    patchEntry(job.id, {
      status: 'failed',
      committing: false,
      ...uploadFailure(err, store.inOwnStorageNow(), saved),
      speedBps: undefined,
      etaSec: undefined,
      canRetry: !saved && !later && Boolean(job.file) && !(err as { refusedForGood?: boolean } | null)?.refusedForGood,
    });
  }

  async function runSingleFileRetry(entryId: string, store: AttachmentStore) {
    const job = jobsRef.current.get(entryId);
    if (!job?.file || job.cancelled || job.controller || job.resuming || signedOutSince(job.stamp)) return;
    if (job.editor) {
      await runEditorJob(entryId, store);
      return;
    }
    job.resuming = true;
    if (job.shared?.source) reservedShares.add(job.shared.source);
    const current = () => !signedOutSince(job.stamp);
    const file = job.file;
    const options = prepareUpload(job, file, current);
    let saved = false;
    try {
      const result = await store.uploadAttachment(file, options);
      void result.uploaded.catch(() => {});
      if (!current() || job.cancelled) return;
      const { uuid, meta, uploaded } = result;
      const line = attachmentLine(meta.name, formatFileSize(meta.size), meta.mime, uuid);
      beginNoteWrite([job]);
      const note = await saveFileNote(meta.name, line, job.filters, [job], current);
      if (current() && job.shared) {
        if (!job.shared.source?.acknowledge) await job.shared.discard?.().catch(() => {});
        patchEntry(entryId, { discard: undefined });
      }
      saved = true;
      job.file = undefined;
      patchEntry(entryId, { committing: false, noteId: note.id });
      if (!current()) return;
      await refresh().catch((err) => console.warn('[upload] list refresh failed:', err));
      if (!current()) return;
      void runSync();
      (job.onCreated ?? setSelectedId)(note.id);
      await uploaded;
      if (!current()) return;
      patchEntry(entryId, {
        status: 'done',
        progress: 1,
        bytesSent: meta.size,
        speedBps: undefined,
        etaSec: undefined,
        canPause: false,
        canRetry: false,
        noteId: note.id,
      });
      refreshStorage();
    } catch (err) {
      if (!current()) return;
      job.controller = undefined;
      if (job.abortReason === 'cancel' || job.cancelled) {
        removeEntry(entryId);
        return;
      }
      pauseOrFail(job, store, err, { saved });
    } finally {
      job.resuming = false;
      if (job.shared?.source) releaseUnlessRetained(job.shared.source);
    }
  }

  function pauseUpload(entryId: string) {
    const job = jobsRef.current.get(entryId);
    if (!job?.controller) return;
    job.abortReason = 'pause';
    job.controller.abort();
  }

  function resumeUpload(entryId: string): Promise<void> {
    const store = attachmentStoreRef.current;
    if (!store) return Promise.resolve();
    // Like the initial batch, keep just one retry's buffers live. A second
    // Resume All joins the same jobs. Cancel can still remove a waiting job.
    const queue = retries.current;
    const started = queue.get(entryId);
    if (started) return started;
    const previous = [...queue.values()].at(-1) ?? Promise.resolve();
    const next: Promise<void> = previous.catch(() => {}).then(async () => {
      if (queue.get(entryId) === next && attachmentStoreRef.current === store) await runSingleFileRetry(entryId, store);
    }).finally(() => {
      if (queue.get(entryId) === next) queue.delete(entryId);
    });
    queue.set(entryId, next);
    return next;
  }

  function cancelUpload(entryId: string) {
    const row = entriesRef.current?.find((entry) => entry.id === entryId);
    if (row?.committing || (row?.noteId && row.status !== 'failed')) return;
    const job = jobsRef.current.get(entryId);
    const store = attachmentStoreRef.current;
    if (job) {
      job.abortReason = 'cancel';
      job.cancelled = true;
      job.controller?.abort();
      const file = job.file;
      job.file = undefined;
      if (file && store?.cancelChunkedUpload) {
        void store.cancelChunkedUpload(file).catch(() => {});
      }
    }
    removeEntry(entryId);
  }

  function pauseAllUploads() {
    retries.current.clear();
    for (const e of entriesRef.current ?? []) {
      if (e.id && e.status === 'uploading' && e.canPause) pauseUpload(e.id);
    }
  }

  function resumeAllUploads() {
    for (const e of entriesRef.current ?? []) {
      if (e.id && e.status === 'paused') resumeUpload(e.id);
    }
  }

  /** Core attachment upload logic (extracted from handleFilesSelected).
   *  Answers the files that are handled: stored on this device, or refused
   *  for good on their size. A file that failed for a reason that can pass
   *  (no room yet, a failed read, a failed local store) is left out, so the
   *  share inbox keeps it. */
  async function doAttachmentUpload<T extends UploadSource>(
    fileArr: T[],
    store: AttachmentStore,
    isCurrent?: () => boolean,
    overrideFilters?: { folderId?: string | null; tags?: string[] },
    onCreated?: (id: string) => void,
  ): Promise<T[]> {
    const uploadStamp = signInStamp();
    const current = () => !signedOutSince(uploadStamp) && (isCurrent ? isCurrent() : true);
    if (!current()) return [];
    let handled: T[] = [];
    const multi = fileArr.length > 1;
    // A slow batch still belongs to the list where the upload began.
    const inherited = inheritFilters?.() ?? { tags: [], folderId: null };
    const folderId = overrideFilters?.folderId !== undefined ? overrideFilters.folderId : inherited.folderId;
    if (folderId === false) return [];
    if (pendingImportableFiles) setPendingImportableFiles(null);
    const filters = { folderId, tags: overrideFilters?.tags ?? inherited.tags };

    const batchIds: string[] = [];
    const batchEntries: FileUploadEntry[] = fileArr.map((f) => {
      const id = `up-${nextEntryIdRef.current++}`;
      batchIds.push(id);
      const job: UploadJobRuntime = {
        id,
        stamp: uploadStamp,
        file: f instanceof File ? f : undefined,
        shared: f instanceof File ? undefined : f,
        filters, onCreated,
        lastBytes: 0,
        lastAt: 0,
        speedBps: 0,
      };
      jobsRef.current.set(id, job);
      return {
        id,
        name: f.name,
        size: f.size,
        mime: f instanceof File ? f.type || undefined : undefined,
        status: 'pending' as const,
        canPause: canPauseFile(f),
      };
    });

    openOrAppendEntries(batchEntries);

    // Stored files survive unmount while the rest of their batch is still being read.
    const placed: { job: UploadJobRuntime; index: number; line: string; name: string; size: number; uploaded: Promise<void> }[] = [];
    const serverUploads: Promise<void>[] = [];

    // A row is saved only after the note write succeeds.
    async function finishSaved(job: UploadJobRuntime, noteId: string, size: number, uploaded: Promise<void>) {
      job.file = undefined;
      patchEntry(job.id, { committing: false, noteId });
      try {
        await uploaded;
        if (current()) patchEntry(job.id, {
          status: 'done', progress: 1, bytesSent: size, speedBps: undefined, etaSec: undefined,
        });
      } catch (err) {
        if (!current()) return;
        patchEntry(job.id, {
          status: 'failed', ...uploadFailure(err, store.inOwnStorageNow(), true), speedBps: undefined, etaSec: undefined,
        });
      }
    }

    // Refuse files that cannot fit before caching them. The server still checks races.
    let freeBytes: number | null = null;
    let maxTotalBytes: number | null = null;
    if (!isUnsyncedLocalVault()) {
      try {
        const q = await fetchQuotaUsage(supabase, true);
        freeBytes = Math.max(0, q.maxTotalBytes - q.totalBytes - q.imageBytes);
        maxTotalBytes = q.maxTotalBytes;
      } catch {
        freeBytes = null;
      }
      // Files of an account in its own storage use none of our room; the per-file cap above still reads our plan (O2).
      if (freeBytes !== null && (await store.inOwnStorage())) freeBytes = null;
    }
    if (!current()) return [];

    for (let i = 0; i < fileArr.length; i++) {
      if (!current()) return multi ? [] : handled;
      const source = fileArr[i]!;
      const entryId = batchIds[i]!;
      const job = jobsRef.current.get(entryId);
      if (!job || job.cancelled) continue;

      // Per-file cap from the fresh server read when we have one - quotaRef
      // is null before the first sync, which validated an add-on holder
      // against the plain Pro limit while the pane hint said otherwise.
      // Checked on the size alone, so a file read later is refused unread.
      const v = validateAttachment(source, proUnlocked(auth.isPro), (maxTotalBytes ?? quotaRef.current?.maxBytes ?? 0) > PRO_BASE_STORAGE_BYTES);
      if (!v.ok) {
        patchEntry(entryId, { status: 'failed', error: v.error, canPause: false, canRetry: false });
        // Refused for good only on a limit that was read: before the first
        // quota answer an add-on holder meets the plain limit.
        if (maxTotalBytes !== null || quotaRef.current !== null) handled.push(source);
        continue;
      }
      const later = !(source instanceof File);
      let file: File;
      try {
        file = later ? await source.read(() => current() && !job.cancelled) : source;
      } catch {
        if (!current()) return multi ? [] : handled;
        if (job.cancelled) continue;
        patchEntry(entryId, { status: 'failed', error: t('shell:shareInbox.readRetry'), canPause: false });
        continue;
      }
      if (!current()) return multi ? [] : handled;
      if (job.cancelled) continue;
      // Images obey the two image switches at this door too, and the row
      // then shows the file that is actually stored. A picture the module
      // cannot read is stored as it arrived, the way every non-image is.
      let upload = file;
      if (isSupportedImage(file)) {
        const processed = await processImage(file, currentImageOptions());
        if (!current()) return multi ? [] : handled;
        if (job.cancelled) continue;
        if (!processed.ok && processed.tooLarge && currentImageOptions().stripMetadata) {
          patchEntry(entryId, { status: 'failed', error: processed.error, canPause: false, canRetry: false });
          continue;
        }
        if (processed.ok) {
          upload = new File([processed.image.data as BlobPart], processed.image.name, { type: processed.image.mime });
          patchEntry(entryId, { name: upload.name, size: upload.size, mime: upload.type || undefined });
        }
      }
      job.file = upload;
      if (freeBytes !== null) {
        if (upload.size > freeBytes) {
          patchEntry(entryId, { status: 'failed', errorCode: 'storage-full', canPause: false, canRetry: !later });
          continue;
        }
        // Reserve headroom so a batch cannot collectively overshoot.
        freeBytes -= upload.size;
      }
      const options = prepareUpload(job, upload, current);
      try {
        const result = await store.uploadAttachment(upload, options);
        void result.uploaded.catch(() => {});
        if (!current()) return multi ? [] : handled;
        if (job.cancelled) {
          if (freeBytes !== null) freeBytes += upload.size;
          continue;
        }
        job.stored = true;
        const { uuid, meta, uploaded } = result;
        const line = attachmentLine(meta.name, formatFileSize(meta.size), meta.mime, uuid);

        if (multi) {
          placed.push({ job, index: handled.length, line, name: meta.name, size: meta.size, uploaded });
          job.controller = undefined;
          patchEntry(entryId, { canPause: false });
          handled.push(source);
          serverUploads.push(uploaded);
          // A file read later waits for its server upload before the next one
          // is read, so the batch holds one file's bytes at a time.
          if (later) {
            await uploaded.catch(() => {});
            job.file = undefined;
          }
          if (!current()) return [];
        } else {
          beginNoteWrite([job]);
          const note = await saveFileNote(meta.name, line, filters, [job], current);
          // Saved from here on, whatever the refresh answers, or the next
          // drain of the share inbox saves the file a second time.
          handled.push(source);
          if (!current()) return handled;
          await refresh().catch((err) => console.warn('[upload] list refresh failed:', err));
          if (!current()) return handled;
          void runSync();
          (onCreated ?? setSelectedId)(note.id);
          await finishSaved(job, note.id, meta.size, uploaded);
        }
      } catch (err) {
        if (!current()) return multi ? [] : handled;
        job.controller = undefined;
        if (job.abortReason === 'cancel' || job.cancelled) {
          if (freeBytes !== null) freeBytes += upload.size;
          removeEntry(entryId);
          continue;
        }
        pauseOrFail(job, store, err, { later });
      }
    }

    // Multi-file: create one note containing all successfully uploaded files.
    if (!current()) return multi ? [] : handled;
    const survivors = placed.filter(({ job }) => !job.cancelled);
    if (survivors.length !== placed.length) {
      const canceled = new Set(placed.filter(({ job }) => job.cancelled).map(({ index }) => index));
      handled = handled.filter((_, index) => !canceled.has(index));
    }
    if (multi && survivors.length > 0) {
      // One survivor of a batch is a single file and is named like one.
      const title = survivors.length === 1
        ? survivors[0]!.name
        : t('importExport:upload.batchTitle', { count: survivors.length });
      const body = survivors.map(({ line }) => line).join('\n');
      beginNoteWrite(survivors.map(({ job }) => job));
      const note = await saveFileNote(title, body, filters, survivors.map(({ job }) => job), current).catch((error) => {
        for (const { job } of survivors) patchEntry(job.id, {
          status: 'failed', committing: false, ...uploadFailure(error, store.inOwnStorageNow()),
          canRetry: Boolean(job.file),
        });
        throw error;
      });
      if (!current()) return handled;
      for (const { job, size, uploaded } of survivors) void finishSaved(job, note.id, size, uploaded);
      await refresh().catch((err) => console.warn('[upload] list refresh failed:', err));
      if (!current()) return handled;
      void runSync();
      (onCreated ?? setSelectedId)(note.id);
    }

    // Refresh the storage bar once the bytes have actually been charged.
    // uploadAttachment resolves as soon as the blob is in the local cache;
    // the Storage write and its adjust_blob_bytes call happen in the promise
    // it hands back. Reading the counter before those settle rendered the
    // pre-upload total, so a multi-file drop looked like it consumed nothing.
    void Promise.allSettled(serverUploads).then(() => {
      if (current()) refreshStorage();
    });

    // A file from the share inbox that this upload keeps comes back on every
    // drain until it fits; its row lets the person drop it instead.
    fileArr.forEach((source, i) => {
      if (handled.includes(source) || source instanceof File || !source.discard) return;
      const entryId = batchIds[i]!;
      const drop = source.discard;
      patchEntry(entryId, {
        discard: async () => {
          await drop();
          patchEntry(entryId, { discard: undefined, discarded: true });
        },
      });
    });
    return handled;
  }

  return {
    uploadEntries,
    setUploadEntries,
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
    handleFilesDropped,
    handleImportFromFiles,
    handleAttachFromFiles,
  };
}
