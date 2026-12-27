import type { SupabaseClient } from '@notes/shared';
import type { TFunction } from 'i18next';
import { fetchQuotaUsage } from '../devices';
import { isUnsyncedLocalVault } from '../localOnly';
import type { AttachmentMeta, AttachmentStore, EditorBackgroundUploadNotice, EditorUploadFailureNotice, EditorUploadRequest } from '../attachmentStore';
import type { ChunkedUploadProgress } from '../chunkedUpload';
import { formatFileSize } from '../attachmentValidation';
import { attachmentLine } from '../fileNames';
import type { LocalNote } from '../db';
import { signInStamp, signedOutSince } from '../liveSignIn';
import { getNote, updateNote } from '../notesRepo';
import { isMarkdownEditorType } from '../noteTypes';
import type { FileUploadEntry } from '../UploadProgressModal';
import { uploadFailure } from '../uploadFailure';

export interface EditorUploadJob {
  id: string;
  file?: File;
  stamp: ReturnType<typeof signInStamp>;
  controller?: AbortController;
  signal?: AbortSignal;
  editor?: boolean;
  privateName?: boolean;
  noteId?: string;
  place?: EditorUploadRequest['place'];
  abortReason?: 'pause' | 'cancel';
  cancelled?: boolean;
  resuming?: boolean;
  lastBytes: number;
  lastAt: number;
  speedBps: number;
}

export interface EditorUploadEnv {
  supabase: SupabaseClient;
  t: TFunction<'notes', undefined>;
  isCurrentStore: (store: AttachmentStore) => boolean;
  canPauseFile: (file: File) => boolean;
  isAbortError: (err: unknown) => boolean;
  patchEntry: (id: string, patch: Partial<FileUploadEntry>) => void;
  removeEntry: (id: string) => void;
  beginNoteWrite: (jobs: EditorUploadJob[]) => void;
  refresh: () => Promise<LocalNote[]>;
  runSync: () => Promise<void>;
  refreshStorage: () => void;
  isNoteProtected?: (noteId: string) => boolean;
  flushEditingBody?: (noteId: string) => void;
  onNoteBodyUpdated?: (noteId: string) => void;
}

export function applyChunkProgress(
  job: Pick<EditorUploadJob, 'id' | 'lastBytes' | 'lastAt' | 'speedBps'>,
  patchEntry: (id: string, patch: Partial<FileUploadEntry>) => void,
  fraction: number,
  info?: ChunkedUploadProgress,
) {
  if (!info) {
    patchEntry(job.id, { progress: fraction });
    return;
  }
  const now = Date.now();
  if (job.lastAt === 0 || info.bytesSent < job.lastBytes) {
    job.lastAt = now;
    job.lastBytes = info.bytesSent;
  } else if (info.bytesSent > job.lastBytes) {
    const dt = (now - job.lastAt) / 1000;
    if (dt >= 0.05) {
      const inst = (info.bytesSent - job.lastBytes) / dt;
      job.speedBps = job.speedBps > 0 ? job.speedBps * 0.6 + inst * 0.4 : inst;
      job.lastAt = now;
      job.lastBytes = info.bytesSent;
    }
  }
  const rem = Math.max(0, info.totalBytes - info.bytesSent);
  const etaSec = job.speedBps > 0 && rem > 0 ? rem / job.speedBps : undefined;
  patchEntry(job.id, {
    progress: fraction,
    bytesSent: info.bytesSent,
    partNumber: info.partNumber,
    totalParts: info.totalParts,
    completedParts: info.completedParts,
    resumed: info.resumed,
    ...(job.speedBps > 0 ? { speedBps: job.speedBps } : {}),
    etaSec,
  });
}

async function appendAttachmentToClosedNote(
  noteId: string,
  meta: AttachmentMeta,
  uuid: string,
  current: () => boolean,
  env: EditorUploadEnv,
): Promise<boolean> {
  env.flushEditingBody?.(noteId);
  const note = await getNote(noteId);
  if (
    !current()
    || !note
    || note.trashed === 1
    || note.locked === 1
    || note.pinProtected === 1
    || env.isNoteProtected?.(noteId)
    || !isMarkdownEditorType(note.type)
  ) {
    return false;
  }
  const line = attachmentLine(meta.name, formatFileSize(meta.size), meta.mime, uuid);
  const nextBody = note.body.trim() ? `${note.body.replace(/\s+$/, '')}\n\n${line}\n` : `${line}\n`;
  await updateNote(noteId, { body: nextBody });
  if (!current()) return true;
  await env.refresh().catch((err) => console.warn('[upload] list refresh failed:', err));
  if (!current()) return true;
  env.onNoteBodyUpdated?.(noteId);
  void env.runSync();
  return true;
}

/** Delay before a slow <= 50 MB background note upload surfaces in the corner Upload Manager toast. */
export const SLOW_UPLOAD_SHOW_MS = 1500;

export function bindEditorUploadHandlers(
  store: AttachmentStore,
  hooks: {
    nextId: () => string;
    registerJob: (id: string, job: EditorUploadJob) => void;
    openOrAppendEntry: (entry: FileUploadEntry, opts?: { minimizeIfIdle?: boolean }) => void;
    enqueue: (run: () => Promise<{ uuid: string; meta: AttachmentMeta; uploaded: Promise<void>; src?: string | null } | null>) => Promise<{ uuid: string; meta: AttachmentMeta; uploaded: Promise<void>; src?: string | null } | null>;
    slowTimers: Set<number>;
    env: EditorUploadEnv;
  },
): () => void {
  const { nextId, registerJob, openOrAppendEntry, enqueue, slowTimers, env } = hooks;
  store.onEditorUpload = (req: EditorUploadRequest) => {
    if (req.signal?.aborted) return Promise.resolve(null);
    const id = nextId();
    const hideName = Boolean(req.privateName || (req.noteId && env.isNoteProtected?.(req.noteId)));
    const job: EditorUploadJob = {
      id,
      file: req.file,
      editor: true,
      privateName: hideName,
      noteId: req.noteId,
      place: req.place,
      signal: req.signal,
      stamp: signInStamp(),
      lastBytes: 0,
      lastAt: 0,
      speedBps: 0,
    };
    const onAbort = () => {
      job.cancelled = true;
      job.abortReason = 'cancel';
      job.file = undefined;
      job.controller?.abort();
      env.removeEntry(id);
    };
    req.signal?.addEventListener('abort', onAbort, { once: true });
    registerJob(id, job);
    openOrAppendEntry({
      id,
      name: hideName ? env.t('media:attachment.fallbackName') : req.file.name,
      size: req.file.size,
      mime: hideName ? undefined : (req.file.type || undefined),
      status: 'pending',
      canPause: Boolean(req.place) && env.canPauseFile(req.file),
    });
    return enqueue(() => executeEditorUpload(job, store, env)).finally(() => {
      req.signal?.removeEventListener('abort', onAbort);
    });
  };
  store.onEditorUploadError = (file: File, failure: EditorUploadFailureNotice) => {
    const id = nextId();
    const hideName = Boolean(failure.privateName || (failure.noteId && env.isNoteProtected?.(failure.noteId)));
    openOrAppendEntry({
      id,
      name: hideName ? env.t('media:attachment.fallbackName') : file.name,
      size: file.size,
      mime: hideName ? undefined : (file.type || undefined),
      status: 'failed',
      error: failure.error,
      errorCode: failure.errorCode,
      canPause: false,
      canRetry: false,
    });
  };
  store.onEditorBackgroundUpload = (notice: EditorBackgroundUploadNotice) => {
    const stamp = signInStamp();
    const hideName = Boolean(notice.privateName || (notice.noteId && env.isNoteProtected?.(notice.noteId)));
    let settled = false;
    let shownId: string | null = null;
    const timer = window.setTimeout(() => {
      slowTimers.delete(timer);
      if (settled || signedOutSince(stamp) || !env.isCurrentStore(store)) return;
      shownId = nextId();
      openOrAppendEntry({
        id: shownId,
        name: hideName ? env.t('media:attachment.fallbackName') : notice.file.name,
        size: notice.file.size,
        mime: hideName ? undefined : (notice.file.type || undefined),
        status: 'uploading',
        committing: true,
        canPause: false,
      }, { minimizeIfIdle: true });
    }, SLOW_UPLOAD_SHOW_MS);
    slowTimers.add(timer);
    const clear = () => {
      settled = true;
      if (slowTimers.delete(timer)) window.clearTimeout(timer);
    };
    void notice.uploaded.then(
      () => {
        clear();
        if (!shownId || signedOutSince(stamp) || !env.isCurrentStore(store)) return;
        env.patchEntry(shownId, {
          status: 'done',
          committing: false,
          progress: 1,
          bytesSent: notice.file.size,
          noteId: hideName ? undefined : notice.noteId,
        });
        env.refreshStorage();
      },
      (err) => {
        clear();
        if (!shownId || signedOutSince(stamp) || !env.isCurrentStore(store)) return;
        const refused = (err as { refusedForGood?: boolean } | null)?.refusedForGood === true;
        env.patchEntry(shownId, {
          status: 'failed',
          committing: false,
          ...uploadFailure(err, store.inOwnStorageNow?.() ?? false, !refused),
          canRetry: false,
        });
      },
    );
  };
  return () => {
    store.onEditorUpload = undefined;
    store.onEditorUploadError = undefined;
    store.onEditorBackgroundUpload = undefined;
  };
}

/**
 * Runs one editor, paperclip or Vault streaming upload attempt inside the
 * Upload Manager. Used for both the initial queued transfer and any Resume or
 * Retry click, placing the attachment into the live editor or appending it to
 * the target unlocked note if the user navigated away mid-upload.
 */
export async function executeEditorUpload(
  job: EditorUploadJob,
  store: AttachmentStore,
  env: EditorUploadEnv,
): Promise<{ uuid: string; meta: AttachmentMeta; uploaded: Promise<void>; src?: string | null } | null> {
  if (!job.file || job.cancelled || job.signal?.aborted || job.controller || job.resuming || signedOutSince(job.stamp)) return null;
  job.resuming = true;
  job.abortReason = undefined;
  const entryId = job.id;
  const current = () => !signedOutSince(job.stamp) && env.isCurrentStore(store);
  const file = job.file;
  const canRetryOrPause = Boolean(job.place);

  try {
    if (!isUnsyncedLocalVault()) {
      let freeBytes: number | null = null;
      try {
        const q = await fetchQuotaUsage(env.supabase, true);
        freeBytes = Math.max(0, q.maxTotalBytes - q.totalBytes - q.imageBytes);
      } catch {
        freeBytes = null;
      }
      if (!current() || job.cancelled || job.signal?.aborted) return null;
      if (freeBytes !== null && !(await store.inOwnStorage?.())) {
        if (!current() || job.cancelled || job.signal?.aborted) return null;
        if (file.size > freeBytes) {
          env.patchEntry(entryId, {
            status: 'failed',
            errorCode: 'storage-full',
            canPause: false,
            canRetry: canRetryOrPause,
          });
          return null;
        }
      }
    }

    const controller = new AbortController();
    job.controller = controller;
    job.lastAt = 0;
    job.lastBytes = 0;
    job.speedBps = 0;
    env.patchEntry(entryId, {
      status: 'uploading',
      error: undefined,
      errorCode: undefined,
      speedBps: undefined,
      etaSec: undefined,
      canPause: canRetryOrPause && env.canPauseFile(file),
    });

    const result = await store.uploadAttachment(file, {
      signal: controller.signal,
      onProgress: (fraction, info) => {
        if (!current() || job.cancelled) return;
        applyChunkProgress(job, env.patchEntry, fraction, info);
      },
    });
    void result.uploaded.catch(() => {});
    if (!current() || job.cancelled) return null;

    const { uuid, meta, uploaded } = result;
    let src: string | null = null;
    let placedNoteId: string | undefined;

    if (job.place) {
      env.beginNoteWrite([job]);
      const outcome = job.place(result);
      if (outcome.placed) {
        src = outcome.src;
        placedNoteId = job.privateName ? undefined : job.noteId;
      } else if (outcome.reason === 'closed' && job.noteId && !job.privateName) {
        const appended = await appendAttachmentToClosedNote(job.noteId, meta, uuid, current, env);
        if (!current()) return null;
        if (appended) {
          src = `pn:file/${uuid}`;
          placedNoteId = job.noteId;
        }
      }
      if (src === null) {
        job.file = undefined;
        env.patchEntry(entryId, {
          status: 'failed',
          committing: false,
          error: env.t('importExport:upload.interrupted'),
          speedBps: undefined,
          etaSec: undefined,
          canPause: false,
          canRetry: false,
        });
        return null;
      }
    }

    job.file = undefined;
    job.controller = undefined;
    await uploaded;
    if (!current()) return null;
    env.patchEntry(entryId, {
      status: 'done',
      committing: false,
      progress: 1,
      bytesSent: meta.size,
      speedBps: undefined,
      etaSec: undefined,
      canPause: false,
      canRetry: false,
      noteId: placedNoteId,
    });
    env.refreshStorage();
    return { ...result, src };
  } catch (err) {
    if (!current()) return null;
    job.controller = undefined;
    if (job.abortReason === 'cancel' || job.cancelled) {
      env.removeEntry(entryId);
      return null;
    }
    if (job.abortReason === 'pause' && env.isAbortError(err)) {
      env.patchEntry(entryId, {
        status: 'paused',
        speedBps: undefined,
        etaSec: undefined,
        canPause: true,
      });
      return null;
    }
    env.patchEntry(entryId, {
      status: 'failed',
      committing: false,
      ...uploadFailure(err, store.inOwnStorageNow?.() ?? false),
      speedBps: undefined,
      etaSec: undefined,
      canRetry: canRetryOrPause && Boolean(job.file) && !(err as { refusedForGood?: boolean } | null)?.refusedForGood,
    });
    return null;
  } finally {
    job.resuming = false;
  }
}
