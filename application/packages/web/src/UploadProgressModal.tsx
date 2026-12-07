/**
 * Upload manager - dockable, fullscreen-capable, minimizable window for file
 * uploads (Format 1 <= 50 MB and streaming Format 2 up to 5 GB / 2 GB web).
 *
 * Defaults to normal centered `DockableWindow` (`privacynotes.uploads`), with
 * optional side docking (left/right) and full-window mode matching Settings,
 * Graph, and Templates. Minimizing collapses into the shared corner
 * `UpdateToast` with a live progress bar so multi-GB uploads never block the
 * workspace or crowd the app footer.
 */

import { useEffect, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { formatFileLimit, formatFileSize, perFileLimit } from './attachmentValidation';
import {
  CheckCircle,
  File as FileIcon,
  FileArchive,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  Minus,
  Pause,
  Play,
  Trash,
  Upload,
  WarningCircle,
} from './icons';
import { isStorageConfigured } from './paddle';
import { isTouchOnly } from './touchOnly';
import { proUnlocked } from './demo';
import { UpdateToast } from './UpdateToast';
import {
  Button,
  Callout,
  IconButton,
  IconTile,
  IconUpgrade,
  KindChips,
  ProgressBar,
  type KindChip,
} from './ui';
import type { Tone } from './ui/feedback';
import { DockableWindow } from './ui/DockableWindow';

type FileUploadStatus = 'pending' | 'uploading' | 'paused' | 'done' | 'failed';
type UploadFilter = 'all' | 'active' | 'failed' | 'done';

export interface FileUploadEntry {
  /** Stable per-entry id (optional for static test/catalog callers). */
  id?: string;
  name: string;
  size: number;
  mime?: string;
  status: FileUploadStatus;
  /** Fraction complete (0..1) during streaming multipart uploads; omitted for indeterminate bar. */
  progress?: number;
  /** Bytes sent so far for streaming multipart uploads. */
  bytesSent?: number;
  /** Current 1-based part number during multipart upload. */
  partNumber?: number;
  /** Total multipart parts for a chunked Format 2 upload. */
  totalParts?: number;
  /** Count of multipart parts safely persisted on the server. */
  completedParts?: number;
  /** Rolling throughput in bytes/sec while actively streaming. */
  speedBps?: number;
  /** Estimated remaining seconds while actively streaming. */
  etaSec?: number;
  /** True when this entry supports Pause / Resume (chunked Format 2 upload). */
  canPause?: boolean;
  /** True when a failed entry retains its File ref for one-click Retry/Resume. */
  canRetry?: boolean;
  /** True when this upload resumed previously uploaded parts. */
  resumed?: boolean;
  /** Note id created once the file stored; enables Open note. */
  noteId?: string;
  error?: string;
  /** Structured failure class - preferred over sniffing `error` text.
   *  'storage-full' = refused up-front, nothing was created;
   *  'storage-full-kept' = server rejected mid-race, blob + note stay
   *  on this device until space frees (backlog #143). */
  errorCode?: 'storage-full' | 'storage-full-kept';
  /** Set on a shared file the upload kept: drops it from the share inbox. */
  discard?: () => Promise<void>;
  /** The kept file was dropped; its name is struck through. */
  discarded?: boolean;
}

interface Props {
  entries: FileUploadEntry[];
  isPro: boolean;
  hasStorageSub: boolean;
  /** Current vault storage usage for the footer indicator when known. */
  storageUsedBytes?: number;
  storageMaxBytes?: number;
  /** When true, collapses into the shared bottom-right UpdateToast. */
  minimized?: boolean;
  onMinimize?: () => void;
  onRestore?: () => void;
  onAddFiles?: () => void;
  onDropFiles?: (files: File[]) => void;
  onPause?: (entryId: string) => void;
  onResume?: (entryId: string) => void;
  onRetry?: (entryId: string) => void;
  onCancel?: (entryId: string) => void;
  onPauseAll?: () => void;
  onResumeAll?: () => void;
  onOpenNote?: (noteId: string) => void;
  onOpenUpgrade: () => void;
  onManageStorage: () => void;
  onClose: () => void;
}

function formatDuration(sec: number): string {
  const s = Math.max(1, Math.round(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) {
    const rem = s % 60;
    return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
  }
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM > 0 ? `${h}h ${remM}m` : `${h}h`;
}

function fileGlyph(name: string, mime?: string) {
  const lower = name.toLowerCase();
  const m = (mime ?? '').toLowerCase();
  if (m.startsWith('video/') || /\.(mp4|mov|mkv|webm|avi|m4v)$/.test(lower)) return FileVideo;
  if (m.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|heic|svg)$/.test(lower)) return FileImage;
  if (m.startsWith('audio/') || /\.(mp3|wav|flac|m4a|ogg|aac)$/.test(lower)) return FileAudio;
  if (m.includes('zip') || m.includes('tar') || m.includes('gzip') || /\.(zip|tar|gz|7z|rar|dmg|iso)$/.test(lower)) return FileArchive;
  if (m.includes('pdf') || m.startsWith('text/') || /\.(pdf|md|txt|csv|json|docx?|xlsx?|pptx?)$/.test(lower)) return FileText;
  return FileIcon;
}

function entrySentBytes(entry: FileUploadEntry): number {
  if (entry.status === 'done') return entry.size;
  if (entry.bytesSent !== undefined) return Math.min(entry.size, entry.bytesSent);
  if (entry.progress !== undefined) return Math.round(entry.size * Math.min(1, Math.max(0, entry.progress)));
  return 0;
}

export function UploadProgressModal({
  entries,
  isPro,
  hasStorageSub,
  storageUsedBytes,
  storageMaxBytes,
  minimized = false,
  onMinimize,
  onRestore,
  onAddFiles,
  onDropFiles,
  onPause,
  onResume,
  onRetry,
  onCancel,
  onPauseAll,
  onResumeAll,
  onOpenNote,
  onOpenUpgrade,
  onManageStorage,
  onClose,
}: Props) {
  const { t } = useTranslation(['importExport', 'common', 'notes', 'shell', 'editor', 'media', 'settings', 'trackers', 'notesChrome', 'auth']);
  const [filter, setFilter] = useState<UploadFilter>('all');
  const [dragActive, setDragActive] = useState(false);

  const counts = { done: 0, uploading: 0, paused: 0, pending: 0, failed: 0 };
  for (const e of entries) counts[e.status]++;
  const activeCount = counts.uploading + counts.paused + counts.pending;
  const allDone = entries.length > 0 && activeCount === 0;
  const hasStorageError = entries.some((e) => e.errorCode === 'storage-full' || e.errorCode === 'storage-full-kept');
  const proLimitLabel = formatFileLimit(perFileLimit(true, hasStorageSub));

  // Aggregate progress & speed across the queue.
  const totalBytes = entries.reduce((sum, e) => sum + Math.max(0, e.size), 0);
  const sentBytes = entries.reduce((sum, e) => sum + entrySentBytes(e), 0);
  const hasKnownFraction = entries.some((e) => e.status === 'done' || e.progress !== undefined || e.bytesSent !== undefined);
  const overallFraction = totalBytes > 0 && hasKnownFraction ? Math.min(1, sentBytes / totalBytes) : undefined;
  const overallPercent = overallFraction !== undefined ? Math.round(overallFraction * 100) : undefined;
  const totalSpeedBps = entries.reduce((sum, e) => sum + (e.status === 'uploading' && e.speedBps ? e.speedBps : 0), 0);
  const remainingBytes = entries
    .filter((e) => e.status === 'uploading' || e.status === 'pending')
    .reduce((sum, e) => sum + Math.max(0, e.size - entrySentBytes(e)), 0);
  const overallEtaSec = totalSpeedBps > 0 && remainingBytes > 0 ? remainingBytes / totalSpeedBps : undefined;

  const canPauseAny = entries.some((e) => e.status === 'uploading' && e.canPause);
  const canResumeAny = entries.some((e) => e.status === 'paused' && e.canPause);

  // Reset filter automatically if the chosen bucket empties out.
  useEffect(() => {
    if (filter === 'active' && activeCount === 0) setFilter('all');
    else if (filter === 'failed' && counts.failed === 0) setFilter('all');
    else if (filter === 'done' && counts.done === 0) setFilter('all');
  }, [filter, activeCount, counts.failed, counts.done]);

  const title = allDone
    ? counts.failed > 0
      ? counts.done > 0
        ? t('importExport:upload.partialTitle', { done: counts.done, failed: counts.failed })
        : t('importExport:upload.failedTitle')
      : t('importExport:upload.completeTitle')
    : counts.uploading === 0 && counts.paused > 0
      ? t('importExport:upload.pausedTitle')
      : t('importExport:upload.uploadingTitle', { count: entries.length });

  // Minimized state: reuse the shared corner UpdateToast with live progress bar.
  if (minimized && onRestore) {
    const isPausedOnly = !allDone && counts.uploading === 0 && counts.paused > 0;
    const toastTone: Tone = allDone
      ? counts.failed > 0
        ? 'danger'
        : 'success'
      : isPausedOnly
        ? 'warning'
        : 'info';

    const toastTitle = allDone
      ? counts.failed > 0
        ? t('importExport:upload.toastFailed', { count: counts.failed })
        : t('importExport:upload.toastDone', { count: counts.done })
      : isPausedOnly
        ? t('importExport:upload.toastPaused', { percent: overallPercent ?? 0 })
        : overallPercent !== undefined
          ? t('importExport:upload.toastUploading', { count: counts.uploading + counts.pending, percent: overallPercent })
          : t('importExport:upload.uploadingTitle', { count: counts.uploading + counts.pending });

    const metaParts: string[] = [];
    if (allDone && counts.failed === 0) {
      metaParts.push(t('importExport:upload.toastReady', { size: formatFileSize(totalBytes) }));
    } else if (allDone && counts.failed > 0) {
      const firstFailed = entries.find((e) => e.status === 'failed');
      if (firstFailed?.completedParts && firstFailed.totalParts) {
        metaParts.push(t('importExport:upload.partsSaved', { saved: firstFailed.completedParts, total: firstFailed.totalParts }));
      } else if (firstFailed?.error) {
        metaParts.push(firstFailed.error);
      } else {
        metaParts.push(t('importExport:upload.summaryFailed', { count: counts.failed }));
      }
    } else {
      if (totalBytes > 0) metaParts.push(`${formatFileSize(sentBytes)} / ${formatFileSize(totalBytes)}`);
      if (totalSpeedBps > 0) metaParts.push(`${formatFileSize(totalSpeedBps)}/s`);
      if (overallEtaSec !== undefined) metaParts.push(t('importExport:upload.etaRemaining', { time: formatDuration(overallEtaSec) }));
      if (isPausedOnly) {
        const pausedItem = entries.find((e) => e.status === 'paused' && e.completedParts && e.totalParts);
        if (pausedItem) {
          metaParts.push(t('importExport:upload.partsSaved', { saved: pausedItem.completedParts, total: pausedItem.totalParts }));
        }
      }
    }

    const toastIcon = toastTone === 'success'
      ? <CheckCircle className="w-4 h-4 text-success" aria-hidden="true" />
      : toastTone === 'danger'
        ? <WarningCircle className="w-4 h-4 text-danger" aria-hidden="true" />
        : toastTone === 'warning'
          ? <Pause className="w-4 h-4 text-warning" aria-hidden="true" />
          : <Upload className="w-4 h-4 text-accent" aria-hidden="true" />;

    return (
      <UpdateToast
        title={toastTitle}
        meta={metaParts.join(' · ')}
        icon={toastIcon}
        tone={toastTone}
        progress={allDone ? (counts.failed > 0 ? (overallFraction ?? 0) : 1) : (overallFraction ?? null)}
        actionLabel={t('shell:filesList.menuShow')}
        onAction={onRestore}
        secondary={
          isPausedOnly && canResumeAny && onResumeAll
            ? { label: t('trackers:config.resume'), onAction: onResumeAll }
            : undefined
        }
        onDismiss={allDone ? onClose : undefined}
      />
    );
  }

  // Filter chips (only visible when entries span >= 2 buckets).
  const filterKinds: KindChip<UploadFilter>[] = [
    { key: 'all', label: t('shell:filesList.filterAll'), Icon: null, count: entries.length },
    { key: 'active', label: t('settings:storage.active'), Icon: Upload, count: activeCount },
    { key: 'failed', label: t('importExport:upload.statusFailed'), Icon: WarningCircle, count: counts.failed },
    { key: 'done', label: t('importExport:upload.statusDone'), Icon: CheckCircle, count: counts.done },
  ];

  const visibleEntries = entries.filter((e) => {
    if (filter === 'all') return true;
    if (filter === 'active') return e.status === 'uploading' || e.status === 'paused' || e.status === 'pending';
    return e.status === filter;
  });

  // Closing while active minimizes to UpdateToast (never strands or traps the user).
  const handleWindowClose = allDone ? onClose : (onMinimize ?? onClose);

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!onDropFiles || !e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!dragActive) setDragActive(true);
  };
  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragActive(false);
  };
  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    setDragActive(false);
    if (!onDropFiles) return;
    e.preventDefault();
    const dropped = Array.from(e.dataTransfer.files);
    if (dropped.length > 0) onDropFiles(dropped);
  };

  const summaryParts: string[] = [];
  if (counts.done > 0) summaryParts.push(t('importExport:upload.summaryDone', { count: counts.done }));
  if (counts.uploading + counts.pending > 0) summaryParts.push(t('importExport:upload.summaryUploading', { count: counts.uploading + counts.pending }));
  if (counts.paused > 0) summaryParts.push(t('importExport:upload.summaryPaused', { count: counts.paused }));
  if (counts.failed > 0) summaryParts.push(t('importExport:upload.summaryFailed', { count: counts.failed }));

  const summaryTone: Tone = allDone
    ? counts.failed > 0
      ? 'danger'
      : 'success'
    : counts.uploading === 0 && counts.paused > 0
      ? 'warning'
      : 'info';

  const visibleFilterCount = filterKinds.filter((k) => k.Icon === null || (k.count ?? 0) > 0 || k.key === filter).length;
  const showFilterChips = visibleFilterCount >= 3;
  const showToolbar = showFilterChips || (Boolean(onAddFiles) && entries.length >= 4);

  return (
    <DockableWindow
      storagePrefix="privacynotes.uploads"
      title={title}
      icon={<Upload aria-hidden="true" />}
      headerExtra={
        !allDone && onMinimize ? (
          <IconButton label={t('importExport:upload.minimize')} position="below" onClick={onMinimize}>
            <Minus aria-hidden="true" />
          </IconButton>
        ) : undefined
      }
      normalClassName="max-w-xl sm:max-h-[min(86vh,46rem)]"
      backdropTone="dim"
      onClose={handleWindowClose}
      onEscape={handleWindowClose}
    >
      {({ wide }) => (
        <div
          className="flex flex-1 min-h-0 flex-col"
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {/* Overall transfer summary strip */}
          <div className="shrink-0 border-b border-divider bg-track/50 px-5 py-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-small">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-pn-muted tabular-nums min-w-0">
                {totalBytes > 0 && (
                  <span className="shrink-0">
                    <strong className="font-semibold text-pn">{formatFileSize(sentBytes)}</strong>
                    {' / '}
                    {formatFileSize(totalBytes)}
                  </span>
                )}
                {summaryParts.length > 0 && (
                  <>
                    {totalBytes > 0 && <span className="hidden sm:inline" aria-hidden="true">·</span>}
                    <span>{summaryParts.join(', ')}</span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2 tabular-nums shrink-0">
                {totalSpeedBps > 0 && (
                  <span className="font-medium text-accent">{formatFileSize(totalSpeedBps)}/s</span>
                )}
                {overallEtaSec !== undefined && (
                  <span className="text-pn-muted">{t('importExport:upload.etaRemaining', { time: formatDuration(overallEtaSec) })}</span>
                )}
              </div>
            </div>
            <ProgressBar
              label={title}
              value={allDone ? (counts.failed > 0 ? (overallFraction ?? 1) : 1) : overallFraction}
              tone={summaryTone}
            />
          </div>

          {/* Filter bar + Add files */}
          {showToolbar && (
            <div className="shrink-0 border-b border-divider px-5 py-2 flex items-center justify-between gap-3">
              {showFilterChips ? (
                <div className="min-w-0 flex-1 sm:max-w-md">
                  <KindChips
                    kinds={filterKinds}
                    value={filter}
                    onChange={setFilter}
                    variant="surface"
                    bare
                    expandActive
                  />
                </div>
              ) : (
                <div />
              )}
              {onAddFiles && (
                <Button action="add" variant="secondary" onClick={onAddFiles} className="shrink-0">
                  {t('importExport:upload.addFiles')}
                </Button>
              )}
            </div>
          )}

          {/* Queue list */}
          <div className={`flex-1 min-h-0 overflow-y-auto px-5 py-4 ${dragActive ? 'bg-accent/5' : ''}`}>
            <div className={wide ? 'grid grid-cols-1 md:grid-cols-2 gap-3' : 'flex flex-col gap-2.5'}>
              {visibleEntries.map((entry, idx) => {
                const key = entry.id ?? `${entry.name}-${idx}`;
                const Glyph = fileGlyph(entry.name, entry.mime);
                const barTone: Tone = entry.status === 'done'
                  ? 'success'
                  : entry.status === 'failed'
                    ? 'danger'
                    : entry.status === 'paused'
                      ? 'warning'
                      : 'info';

                const statusLabel = entry.status === 'done'
                  ? t('importExport:upload.statusDone')
                  : entry.status === 'failed'
                    ? t('importExport:upload.statusFailed')
                    : entry.status === 'paused'
                      ? entry.progress !== undefined
                        ? `${Math.round(entry.progress * 100)}% · ${t('trackers:config.paused')}`
                        : t('trackers:config.paused')
                      : entry.status === 'uploading'
                        ? entry.progress !== undefined
                          ? `${Math.round(entry.progress * 100)}%`
                          : t('importExport:upload.statusUploading')
                        : t('importExport:upload.statusWaiting');

                const detailParts: string[] = [];
                if (entry.status === 'uploading' || entry.status === 'paused') {
                  if (entry.bytesSent !== undefined) {
                    detailParts.push(`${formatFileSize(entry.bytesSent)} / ${formatFileSize(entry.size)}`);
                  } else {
                    detailParts.push(formatFileSize(entry.size));
                  }
                  if (entry.totalParts && entry.totalParts > 1) {
                    if (entry.status === 'paused' && entry.completedParts !== undefined) {
                      detailParts.push(t('importExport:upload.partsSaved', { saved: entry.completedParts, total: entry.totalParts }));
                    } else if (entry.partNumber) {
                      detailParts.push(t('importExport:upload.partProgress', { current: entry.partNumber, total: entry.totalParts }));
                    }
                  }
                  if (entry.status === 'uploading' && entry.speedBps && entry.speedBps > 0) {
                    detailParts.push(`${formatFileSize(entry.speedBps)}/s`);
                  }
                } else {
                  detailParts.push(formatFileSize(entry.size));
                  if (entry.status === 'failed' && entry.completedParts && entry.totalParts) {
                    detailParts.push(t('importExport:upload.partsSaved', { saved: entry.completedParts, total: entry.totalParts }));
                  }
                }

                const errorText = entry.status === 'failed' && (entry.errorCode || entry.error)
                  ? entry.errorCode === 'storage-full'
                    ? `${t('importExport:upload.errorStorageFull')} ${t('notesChrome:quota.deletedSpace')}`
                    : entry.errorCode === 'storage-full-kept'
                      ? t('importExport:upload.errorStorageFullKept')
                      : entry.error && /quota exceeded/i.test(entry.error)
                        ? t('importExport:upload.errorStorageFullKept')
                        : entry.error
                  : null;

                const hasRowActions = Boolean(
                  entry.discard
                  || (entry.id && entry.status === 'uploading' && entry.canPause && onPause)
                  || (entry.id && entry.status === 'paused' && onResume)
                  || (entry.id && entry.status === 'failed' && entry.canRetry && onRetry)
                  || (entry.id && (entry.status === 'uploading' || entry.status === 'paused' || entry.status === 'pending' || (entry.status === 'failed' && !entry.discard)) && onCancel)
                  || (entry.status === 'done' && entry.noteId && onOpenNote),
                );

                return (
                  <div
                    key={key}
                    className={`rounded-lg border p-3 space-y-2 ${
                      entry.status === 'failed'
                        ? 'border-danger/40 bg-danger/5'
                        : 'border-divider bg-surface-2'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <IconTile tone={barTone} size="sm">
                        <Glyph aria-hidden="true" />
                      </IconTile>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-compact font-medium truncate ${
                              entry.discarded
                                ? 'text-pn-muted line-through'
                                : entry.status === 'failed'
                                  ? 'text-danger'
                                  : 'text-pn'
                            }`}
                          >
                            {entry.name}
                          </span>
                          <span
                            className={`text-small font-medium tabular-nums shrink-0 ${
                              entry.status === 'done'
                                ? 'text-success'
                                : entry.status === 'failed'
                                  ? 'text-danger'
                                  : entry.status === 'paused'
                                    ? 'text-warning'
                                    : entry.status === 'uploading'
                                      ? 'text-accent'
                                      : 'text-pn-muted'
                            }`}
                          >
                            {statusLabel}
                          </span>
                        </div>
                        <p className="text-meta text-pn-muted truncate tabular-nums">
                          {detailParts.join(' · ')}
                        </p>
                      </div>
                    </div>

                    <ProgressBar
                      label={entry.name}
                      value={
                        entry.status === 'pending'
                          ? 0
                          : entry.status === 'uploading' || entry.status === 'paused'
                            ? entry.progress
                            : entry.status === 'failed'
                              ? (entry.progress ?? 1)
                              : 1
                      }
                      tone={barTone}
                    />

                    {(errorText || entry.etaSec !== undefined || (entry.status === 'paused' && entry.completedParts) || hasRowActions) && (
                      <div className="flex flex-col gap-2 pt-0.5 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0 flex-1">
                          {errorText ? (
                            <p className="text-meta text-danger leading-snug">{errorText}</p>
                          ) : entry.status === 'uploading' && entry.etaSec !== undefined ? (
                            <p className="text-meta text-pn-muted tabular-nums">
                              {t('importExport:upload.etaRemaining', { time: formatDuration(entry.etaSec) })}
                            </p>
                          ) : entry.status === 'paused' && entry.completedParts ? (
                            <p className="text-meta text-pn-muted">{t('importExport:upload.resumableHint')}</p>
                          ) : null}
                        </div>

                        {hasRowActions && (
                          <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                            {entry.discard && (
                              <Button
                                icon={<Trash aria-hidden="true" />}
                                onClick={() => {
                                  void entry.discard?.().catch((err) => console.warn('[upload] discard failed:', err));
                                }}
                              >
                                {t('importExport:upload.discard')}
                              </Button>
                            )}
                            {entry.id && entry.status === 'uploading' && entry.canPause && onPause && (
                              <Button icon={<Pause aria-hidden="true" />} onClick={() => onPause(entry.id!)}>
                                {t('media:attachment.pause')}
                              </Button>
                            )}
                            {entry.id && entry.status === 'paused' && onResume && (
                              <Button variant="primary" icon={<Play aria-hidden="true" />} onClick={() => onResume(entry.id!)}>
                                {t('trackers:config.resume')}
                              </Button>
                            )}
                            {entry.id && entry.status === 'failed' && entry.canRetry && onRetry && (
                              <Button action="retry" onClick={() => onRetry(entry.id!)}>
                                {entry.completedParts ? t('trackers:config.resume') : t('auth:tryAgain')}
                              </Button>
                            )}
                            {entry.id && (entry.status === 'uploading' || entry.status === 'paused') && onCancel && (
                              <Button action="cancel" onClick={() => onCancel(entry.id!)} />
                            )}
                            {entry.id && (entry.status === 'pending' || (entry.status === 'failed' && !entry.discard)) && onCancel && (
                              <Button action="remove" variant="secondary" onClick={() => onCancel(entry.id!)} />
                            )}
                            {entry.status === 'done' && entry.noteId && onOpenNote && (
                              <Button action="open" onClick={() => onOpenNote(entry.noteId!)}>
                                {t('editor:noteLink.open')}
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {((onDropFiles && !isTouchOnly()) || (!showToolbar && onAddFiles)) && (
              <div
                className={`mt-3 rounded-lg border border-dashed px-4 py-3 flex flex-wrap items-center justify-center gap-3 text-center text-small transition-colors ${
                  dragActive
                    ? 'border-accent bg-accent/10 text-pn'
                    : 'border-divider bg-track/40 text-pn-muted'
                }`}
              >
                {onDropFiles && !isTouchOnly() && <span>{t('importExport:upload.dropToAdd')}</span>}
                {!showToolbar && onAddFiles && (
                  <Button action="add" variant="secondary" onClick={onAddFiles} className="shrink-0">
                    {t('importExport:upload.addFiles')}
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* Footer: optional upsell callout + quota hint + window controls */}
          <div className="shrink-0 border-t border-divider bg-surface-2 px-5 py-3 space-y-2.5">
            {!proUnlocked(isPro) ? (
              <Callout
                tone="info"
                action={
                  <Button variant="upgrade" icon={<IconUpgrade aria-hidden="true" />} onClick={onOpenUpgrade}>
                    {t('importExport:upload.proPitchCta')}
                  </Button>
                }
              >
                {t('importExport:upload.proPitchSize', { limit: proLimitLabel })}
              </Callout>
            ) : hasStorageError && isStorageConfigured() ? (
              <Callout
                tone="warning"
                action={
                  <Button variant="upgrade" icon={<IconUpgrade aria-hidden="true" />} onClick={onManageStorage}>
                    {t('importExport:upload.storagePitchCta')}
                  </Button>
                }
              >
                {t('importExport:upload.errorStorageFull')}
              </Callout>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-pn-muted tabular-nums min-w-0">
                {storageUsedBytes !== undefined && storageMaxBytes !== undefined && storageMaxBytes > 0 && (
                  <>
                    <span>{formatFileSize(storageUsedBytes)} / {formatFileSize(storageMaxBytes)}</span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span>{t('importExport:upload.maxPerFile', { limit: proLimitLabel })}</span>
              </div>

              <div className="ms-auto flex flex-wrap items-center justify-end gap-2 shrink-0">
                {!allDone && canPauseAny && onPauseAll && (
                  <Button icon={<Pause aria-hidden="true" />} onClick={onPauseAll}>
                    {t('importExport:upload.pauseAll')}
                  </Button>
                )}
                {!allDone && !canPauseAny && canResumeAny && onResumeAll && (
                  <Button icon={<Play aria-hidden="true" />} onClick={onResumeAll}>
                    {t('importExport:upload.resumeAll')}
                  </Button>
                )}
                {allDone ? (
                  <Button action="done" onClick={onClose} />
                ) : onMinimize ? (
                  <Button action="hide" variant="primary" onClick={onMinimize}>
                    {t('notes:editor.hide')}
                  </Button>
                ) : (
                  <Button action="done" onClick={onClose} disabled />
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </DockableWindow>
  );
}
