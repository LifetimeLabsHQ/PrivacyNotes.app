/**
 * Lazy-loaded Edit PDF modal (Pro).
 *
 * One calm window that covers:
 * - Single PDF editing (`kind: 'edit'`): Pages (reorder, rotate, delete,
 *   extract/split selected, + Add PDF to merge), Compress (Standard / Small /
 *   Tiny with exact before/after size), and To images (JPEG / PNG -> Download
 *   or Insert into note).
 * - Multi-PDF merge (`kind: 'merge'`): opens directly on the Pages grid with
 *   every selected PDF pre-loaded so pages can be arranged before saving.
 * - Images to PDF (`kind: 'imagesToPdf'`): reorder selected images, pick
 *   Fit / A4 / Letter, and save or download one combined PDF.
 *
 * Never statically imported on the boot path (`MediaOverlays` loads it lazily
 * via `settingsCategories.tsx`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  CaretLeft,
  CaretRight,
  Check,
  Copy,
  Download,
  FilePdf,
  Image as ImageGlyph,
  Scissors,
  Trash,
} from '../icons';
import {
  Button,
  Callout,
  Checkbox,
  DashedAddButton,
  IconButton,
  ModalFooter,
  ProgressBar,
  SettingsSegmented,
  StatusLine,
} from '../ui';
import { DockableWindow } from '../ui/DockableWindow';
import { formatFileSize } from '../attachmentValidation';
import { saveBlob, saveFailureText } from '../saveFile';
import { cleanFileName } from '../fileNames';
import {
  PDF_COMPRESS_PRESETS,
  buildCompressedPdf,
  buildPdfFromPages,
  derivePdfCopyName,
  imagesToPdfBytes,
  pageRangeLabel,
  rotateClockwise,
  type PdfCompressLevel,
  type PdfImageInput,
  type PdfImagePageSize,
  type PdfPageOp,
  type PdfRotation,
} from './pdfEdit';
import type {
  ImagesToPdfRequest,
  PdfEditSingleRequest,
  PdfEditorRequest,
  PdfMergeRequest,
  PdfSaveOutcome,
} from './pdfEditorBridge';

type EditTab = 'pages' | 'compress' | 'images';

type PageTile = {
  id: string;
  sourceIndex: number;
  pageIndex: number;
  rotation: PdfRotation;
  thumbUrl: string | null;
  aspect: number;
};

type ImageTile = {
  id: string;
  name: string;
  bytes: Uint8Array;
  mime: string;
  url: string;
};

type CompressedPreview = {
  level: PdfCompressLevel;
  bytes: Uint8Array;
  originalSize: number;
  compressedSize: number;
};

const COMPRESS_LEVELS: readonly PdfCompressLevel[] = ['standard', 'small', 'tiny'];
const PAGE_SIZES: readonly PdfImagePageSize[] = ['fit', 'a4', 'letter'];

/** Convert any browser-decodable image bytes to JPEG or PNG for pdf-lib embedding. */
async function normalizeImageForPdf(bytes: Uint8Array, mime: string): Promise<PdfImageInput> {
  const lower = mime.split(';')[0]!.trim().toLowerCase();
  if (lower === 'image/jpeg' || lower === 'image/jpg') {
    return { bytes, mime: 'image/jpeg' };
  }
  if (lower === 'image/png') {
    return { bytes, mime: 'image/png' };
  }
  // WebP / BMP / GIF / AVIF: draw once to canvas and encode PNG to preserve transparency.
  const blob = new Blob([bytes as BlobPart], { type: lower || 'image/png' });
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(bitmap, 0, 0);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    canvas.width = 0;
    canvas.height = 0;
    if (!png) throw new Error('Could not convert image');
    return { bytes: new Uint8Array(await png.arrayBuffer()), mime: 'image/png' };
  } finally {
    bitmap.close();
  }
}

function pdfErrorMessage(err: unknown, t: (key: string) => string): string {
  if (err instanceof Error && err.name === 'PasswordException') {
    return t('viewer.pdfPassword');
  }
  return t('pdfEdit.loadFailed');
}

export function PdfEditorModal({
  request,
  onSaveNewFile,
  onNotify,
  onClose,
}: {
  request: PdfEditorRequest;
  /** Default saver that stores a new file note in Files when the caller has no note-level saver. */
  onSaveNewFile: (file: File) => Promise<PdfSaveOutcome>;
  onNotify: (message: string) => void;
  onClose: () => void;
}) {
  if (request.kind === 'imagesToPdf') {
    return (
      <ImagesToPdfModal
        request={request}
        onSaveNewFile={onSaveNewFile}
        onNotify={onNotify}
        onClose={onClose}
      />
    );
  }
  return (
    <PdfDocumentModal
      request={request}
      onSaveNewFile={onSaveNewFile}
      onNotify={onNotify}
      onClose={onClose}
    />
  );
}

// ------------------------------------------------------------------
// Single PDF edit + Multi-PDF merge modal
// ------------------------------------------------------------------

function PdfDocumentModal({
  request,
  onSaveNewFile,
  onNotify,
  onClose,
}: {
  request: PdfEditSingleRequest | PdfMergeRequest;
  onSaveNewFile: (file: File) => Promise<PdfSaveOutcome>;
  onNotify: (message: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(['media', 'settings', 'editor', 'shell', 'security', 'common']);
  const isMerge = request.kind === 'merge';
  const baseFilename = isMerge ? t('pdfEdit.mergedName') : request.filename;

  const [tab, setTab] = useState<EditTab>('pages');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyText, setBusyText] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const sourcesRef = useRef<Uint8Array[]>([]);
  const initialPagesRef = useRef<PageTile[]>([]);
  const thumbUrlsRef = useRef<string[]>([]);
  const nextIdRef = useRef(1);
  const addInputRef = useRef<HTMLInputElement>(null);

  const [sourceBytesTotal, setSourceBytesTotal] = useState(0);
  const [pages, setPages] = useState<PageTile[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [dirty, setDirty] = useState(false);

  // Compress tab state
  const [compressLevel, setCompressLevel] = useState<PdfCompressLevel>('small');
  const [compressing, setCompressing] = useState(false);
  const [compressed, setCompressed] = useState<CompressedPreview | null>(null);
  const compressAbortRef = useRef<AbortController | null>(null);

  // To-images tab state
  const [exportFormat, setExportFormat] = useState<'image/jpeg' | 'image/png'>('image/jpeg');
  const [exportSelectedOnly, setExportSelectedOnly] = useState(false);

  const trackThumbUrl = useCallback((url: string) => {
    thumbUrlsRef.current.push(url);
  }, []);

  // Revoke every generated thumbnail URL on unmount.
  useEffect(() => () => {
    compressAbortRef.current?.abort();
    for (const url of thumbUrlsRef.current) URL.revokeObjectURL(url);
    thumbUrlsRef.current = [];
  }, []);

  /** Append one PDF's bytes and stream its page thumbnails into state. */
  const appendSourcePdf = useCallback(async (
    bytes: Uint8Array,
    signal: AbortSignal,
    recordInitial: boolean,
  ): Promise<number> => {
    const sourceIndex = sourcesRef.current.length;
    sourcesRef.current.push(bytes);
    const { renderPdfThumbnails } = await import('../PdfPages');
    const createdIds: string[] = [];

    // Seed placeholder tiles as soon as we learn pageCount? renderPdfThumbnails
    // calls onThumb sequentially; create tiles lazily per page so even large PDFs
    // stay responsive and stream cleanly.
    const { pageCount } = await renderPdfThumbnails(
      bytes,
      (pageIndex, url, aspect) => {
        if (signal.aborted) {
          URL.revokeObjectURL(url);
          return;
        }
        trackThumbUrl(url);
        const id = `p-${nextIdRef.current++}`;
        createdIds.push(id);
        const tile: PageTile = { id, sourceIndex, pageIndex, rotation: 0, thumbUrl: url, aspect };
        setPages((prev) => [...prev, tile]);
        if (recordInitial) initialPagesRef.current.push(tile);
      },
      signal,
    );
    return pageCount;
  }, [trackThumbUrl]);

  // Initial load of the source PDF(s).
  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    setLoading(true);
    setLoadError(null);
    sourcesRef.current = [];
    initialPagesRef.current = [];
    setPages([]);
    setSelectedIds(new Set());
    setDirty(false);

    void (async () => {
      try {
        if (request.kind === 'edit') {
          const bytes = await request.load();
          if (!alive) return;
          if (!bytes) {
            setLoadError(t('pdfEdit.loadFailed'));
            return;
          }
          setSourceBytesTotal(bytes.byteLength);
          await appendSourcePdf(bytes, controller.signal, true);
        } else {
          let totalBytes = 0;
          for (const item of request.items) {
            if (!alive) return;
            const bytes = await item.load();
            if (!bytes) continue;
            totalBytes += bytes.byteLength;
            await appendSourcePdf(bytes, controller.signal, true);
          }
          if (!alive) return;
          if (sourcesRef.current.length === 0) {
            setLoadError(t('pdfEdit.loadFailed'));
            return;
          }
          setSourceBytesTotal(totalBytes);
          // Merge mode always produces a new merged output, so allow saving right away.
          setDirty(true);
        }
      } catch (err) {
        if (alive && !controller.signal.aborted) {
          setLoadError(pdfErrorMessage(err, t));
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();

    return () => {
      alive = false;
      controller.abort();
    };
  }, [request, appendSourcePdf, t]);

  // Build the current document bytes (either the untouched source or rebuilt from page ops).
  const currentWorkingBytes = useCallback(async (): Promise<Uint8Array> => {
    if (!dirty && sourcesRef.current.length === 1) {
      return sourcesRef.current[0]!;
    }
    const ops: PdfPageOp[] = pages.map((p) => ({
      sourceIndex: p.sourceIndex,
      pageIndex: p.pageIndex,
      rotation: p.rotation,
    }));
    return buildPdfFromPages(sourcesRef.current, ops);
  }, [dirty, pages]);

  // Invalidate any cached compression result whenever the page list changes.
  useEffect(() => {
    setCompressed(null);
  }, [pages]);

  // Run honest compression preview whenever the Compress tab is active and level changes.
  useEffect(() => {
    if (tab !== 'compress' || loading || loadError || pages.length === 0) return;
    if (compressed && compressed.level === compressLevel) return;

    compressAbortRef.current?.abort();
    const controller = new AbortController();
    compressAbortRef.current = controller;
    setCompressing(true);
    setActionError(null);
    setProgress({ done: 0, total: pages.length });

    void (async () => {
      try {
        const baseBytes = await currentWorkingBytes();
        if (controller.signal.aborted) return;
        const { renderPdfPagesToBlobs } = await import('../PdfPages');
        const preset = PDF_COMPRESS_PRESETS[compressLevel];
        const pageNumbers = Array.from({ length: pages.length }, (_, i) => i + 1);
        const rendered = await renderPdfPagesToBlobs(
          baseBytes,
          pageNumbers,
          { scale: preset.scale, mime: 'image/jpeg', quality: preset.quality },
          (done, total) => {
            if (!controller.signal.aborted) setProgress({ done, total });
          },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const rasterPages = await Promise.all(
          rendered.map(async (r) => ({
            jpegBytes: new Uint8Array(await r.blob.arrayBuffer()),
            widthPt: r.widthPt,
            heightPt: r.heightPt,
          })),
        );
        if (controller.signal.aborted) return;
        const outBytes = await buildCompressedPdf(rasterPages);
        if (controller.signal.aborted) return;
        setCompressed({
          level: compressLevel,
          bytes: outBytes,
          originalSize: baseBytes.byteLength,
          compressedSize: outBytes.byteLength,
        });
      } catch (err) {
        if (!controller.signal.aborted) {
          setActionError(err instanceof Error ? err.message : t('pdfEdit.saveFailed'));
        }
      } finally {
        if (!controller.signal.aborted) {
          setCompressing(false);
          setProgress(null);
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [tab, compressLevel, loading, loadError, pages.length, compressed, currentWorkingBytes, t]);

  // Keep exportSelectedOnly off if user deselects everything.
  useEffect(() => {
    if (selectedIds.size === 0) setExportSelectedOnly(false);
  }, [selectedIds.size]);

  const busy = busyText !== null || compressing;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const rotatePage = (id: string) => {
    setPages((prev) => prev.map((p) => (p.id === id ? { ...p, rotation: rotateClockwise(p.rotation) } : p)));
    setDirty(true);
  };

  const removePage = (id: string) => {
    setPages((prev) => prev.filter((p) => p.id !== id));
    setSelectedIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setDirty(true);
  };

  const movePage = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= pages.length) return;
    setPages((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      if (moved) next.splice(target, 0, moved);
      return next;
    });
    setDirty(true);
  };

  const rotateSelected = () => {
    if (selectedIds.size === 0) return;
    setPages((prev) => prev.map((p) => (selectedIds.has(p.id) ? { ...p, rotation: rotateClockwise(p.rotation) } : p)));
    setDirty(true);
  };

  const removeSelected = () => {
    if (selectedIds.size === 0) return;
    setPages((prev) => prev.filter((p) => !selectedIds.has(p.id)));
    setSelectedIds(new Set());
    setDirty(true);
  };

  const resetPages = () => {
    setPages(initialPagesRef.current.map((p) => ({ ...p })));
    setSelectedIds(new Set());
    setDirty(isMerge);
    setActionError(null);
  };

  const handleAddPdfFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    e.target.value = '';
    setActionError(null);
    setBusyText(t('security:connectedAccounts.working'));
    const controller = new AbortController();
    try {
      for (const file of list) {
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          await appendSourcePdf(bytes, controller.signal, false);
          setDirty(true);
        } catch {
          setActionError(t('pdfEdit.addFailed', { name: file.name }));
        }
      }
    } finally {
      setBusyText(null);
    }
  };

  const saveCopyVia = useCallback(async (file: File): Promise<PdfSaveOutcome> => {
    if (request.kind === 'edit' && request.onSaveCopy) return request.onSaveCopy(file);
    if (request.kind === 'merge' && request.onSavePdf) return request.onSavePdf(file);
    return onSaveNewFile(file);
  }, [request, onSaveNewFile]);

  const handleExtractSelected = async () => {
    if (selectedIds.size === 0 || busy) return;
    setActionError(null);
    setBusyText(t('common:state.saving'));
    try {
      const selectedEntries: Array<{ pos1: number; op: PdfPageOp }> = [];
      pages.forEach((p, idx) => {
        if (selectedIds.has(p.id)) {
          selectedEntries.push({
            pos1: idx + 1,
            op: { sourceIndex: p.sourceIndex, pageIndex: p.pageIndex, rotation: p.rotation },
          });
        }
      });
      const bytes = await buildPdfFromPages(sourcesRef.current, selectedEntries.map((e) => e.op));
      const range = pageRangeLabel(selectedEntries.map((e) => e.pos1));
      const outName = derivePdfCopyName(baseFilename, range ? `pages ${range}` : 'extract');
      const file = new File([bytes as BlobPart], outName, { type: 'application/pdf' });
      const res = await saveCopyVia(file);
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      onNotify(t('pdfEdit.savedCopy'));
      setSelectedIds(new Set());
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t('pdfEdit.saveFailed'));
    } finally {
      setBusyText(null);
    }
  };

  const handleExportImages = async (destination: 'download' | 'insert') => {
    if (pages.length === 0 || busy) return;
    setActionError(null);
    const chosenIndices = exportSelectedOnly && selectedIds.size > 0
      ? pages.map((p, i) => (selectedIds.has(p.id) ? i + 1 : -1)).filter((n) => n > 0)
      : pages.map((_, i) => i + 1);
    if (chosenIndices.length === 0) return;

    setBusyText(t('pdfEdit.exportProgress', { done: 0, total: chosenIndices.length }));
    setProgress({ done: 0, total: chosenIndices.length });
    try {
      const baseBytes = await currentWorkingBytes();
      const { renderPdfPagesToBlobs } = await import('../PdfPages');
      const rendered = await renderPdfPagesToBlobs(
        baseBytes,
        chosenIndices,
        { scale: 2, mime: exportFormat, quality: 0.9 },
        (done, total) => {
          setProgress({ done, total });
          setBusyText(t('pdfEdit.exportProgress', { done, total }));
        },
      );
      const ext = exportFormat === 'image/png' ? 'png' : 'jpg';
      const stem = cleanFileName(baseFilename.replace(/\.pdf$/i, ''), 'page');
      const pad = String(pages.length).length;

      if (destination === 'insert' && request.kind === 'edit' && request.onInsertImages) {
        const files = rendered.map((r) =>
          new File([r.blob], `${stem}-page-${String(r.pageNumber).padStart(pad, '0')}.${ext}`, { type: exportFormat }),
        );
        const res = await request.onInsertImages(files);
        if (!res.ok) {
          setActionError(res.error);
          return;
        }
        onNotify(t('pdfEdit.insertedImages', { count: files.length }));
        onClose();
        return;
      }

      if (rendered.length === 1) {
        const only = rendered[0]!;
        const saved = await saveBlob(only.blob, `${stem}-page-${only.pageNumber}.${ext}`);
        if (!saved.ok && saved.reason === 'failed') {
          setActionError(saveFailureText(saved, t('viewer.saveFailed')));
        }
        return;
      }

      const { default: JSZip } = await import('jszip');
      const zip = new JSZip();
      for (const r of rendered) {
        zip.file(`${stem}-page-${String(r.pageNumber).padStart(pad, '0')}.${ext}`, r.blob);
      }
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const saved = await saveBlob(zipBlob, `${stem}-pages.zip`);
      if (!saved.ok && saved.reason === 'failed') {
        setActionError(saveFailureText(saved, t('viewer.saveFailed')));
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t('pdfEdit.saveFailed'));
    } finally {
      setBusyText(null);
      setProgress(null);
    }
  };

  const handleOutput = async (mode: 'replace' | 'copy' | 'download') => {
    if (pages.length === 0 || busy) return;
    setActionError(null);
    setBusyText(t('common:state.saving'));
    try {
      let outBytes: Uint8Array;
      let outName: string;
      if (tab === 'compress') {
        if (!activeCompressed) return;
        outBytes = activeCompressed.bytes;
        outName = mode === 'replace' ? baseFilename : derivePdfCopyName(baseFilename, 'compressed');
      } else {
        outBytes = await currentWorkingBytes();
        outName = mode === 'replace'
          ? baseFilename
          : isMerge
            ? baseFilename
            : derivePdfCopyName(baseFilename, 'edited');
      }

      if (mode === 'download') {
        const saved = await saveBlob(new Blob([outBytes as BlobPart], { type: 'application/pdf' }), outName);
        if (!saved.ok && saved.reason === 'failed') {
          setActionError(saveFailureText(saved, t('viewer.saveFailed')));
        }
        return;
      }

      const file = new File([outBytes as BlobPart], outName, { type: 'application/pdf' });
      if (mode === 'replace' && request.kind === 'edit' && request.onReplace) {
        const res = await request.onReplace(file);
        if (!res.ok) {
          setActionError(res.error);
          return;
        }
        onClose();
        return;
      }

      const res = await saveCopyVia(file);
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      onNotify(t('pdfEdit.savedCopy'));
      onClose();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t('pdfEdit.saveFailed'));
    } finally {
      setBusyText(null);
    }
  };

  const activeCompressed = compressed && compressed.level === compressLevel ? compressed : null;
  const compressSmaller = activeCompressed !== null && activeCompressed.compressedSize < activeCompressed.originalSize;
  const compressPct = activeCompressed && activeCompressed.originalSize > 0
    ? Math.max(0, Math.round((1 - activeCompressed.compressedSize / activeCompressed.originalSize) * 100))
    : 0;
  const canReplace = !isMerge && request.editable && Boolean(request.onReplace);
  const canSavePagesOrCompress = !loading && !loadError && pages.length > 0 && !busy && (
    tab === 'compress'
      ? activeCompressed !== null && compressSmaller
      : (dirty || isMerge)
  );
  const canDownloadCurrent = !loading && !loadError && pages.length > 0 && !busy && (
    tab === 'compress' ? activeCompressed !== null : true
  );

  const exportCount = exportSelectedOnly && selectedIds.size > 0 ? selectedIds.size : pages.length;

  const tabOptions = useMemo(() => [
    { value: 'pages' as const, label: t('pdfEdit.tabPages') },
    { value: 'compress' as const, label: t('pdfEdit.tabCompress') },
    { value: 'images' as const, label: t('pdfEdit.tabImages') },
  ], [t]);

  const compressOptions = useMemo(() => COMPRESS_LEVELS.map((lvl) => ({
    value: lvl,
    label: t(`settings:images.level.${lvl}`),
  })), [t]);

  const compressDesc = compressLevel === 'standard'
    ? t('pdfEdit.compressDescStandard')
    : compressLevel === 'small'
      ? t('pdfEdit.compressDescSmall')
      : t('pdfEdit.compressDescTiny');

  const headingText = isMerge ? t('pdfEdit.mergeTitle') : t('pdfEdit.title');
  const sizeText = sourceBytesTotal > 0 ? formatFileSize(sourceBytesTotal) : null;
  const headerTitle = (
    <span className="flex min-w-0 items-baseline gap-1.5">
      <span className="shrink-0">{headingText}:</span>
      <span className="min-w-0 truncate font-medium text-pn" title={baseFilename}>{baseFilename}</span>
      {sizeText && (
        <span className="shrink-0 text-body font-normal text-pn-soft tabular-nums">· {sizeText}</span>
      )}
    </span>
  );

  const safeClose = () => {
    if (!busy) onClose();
  };

  return (
    <DockableWindow
      storagePrefix="privacynotes.pdfEditor"
      title={headerTitle}
      icon={<FilePdf />}
      onClose={safeClose}
      normalClassName="max-w-3xl h-[min(88vh,48rem)]"
      noAppMenu
    >
      {({ docked, wide }) => (
        <div
          data-wide={!docked || undefined}
          className="group/window flex-1 min-h-0 flex flex-col"
        >
          <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-4">
            {loadError ? (
              <Callout tone="danger">{loadError}</Callout>
            ) : loading ? (
              <StatusLine busy>{t('viewer.pdfLoading')}</StatusLine>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <SettingsSegmented
                    value={tab}
                    options={tabOptions}
                    onChange={setTab}
                    label={t('pdfEdit.tabsAria')}
                  />
                  <div className="flex items-center gap-2">
                    <span className="text-small text-pn-muted tabular-nums">
                      {t('viewer.pageCount', { count: pages.length })}
                    </span>
                    {dirty && !isMerge && (
                      <Button
                        icon={<ArrowCounterClockwise aria-hidden="true" />}
                        onClick={resetPages}
                        disabled={busy}
                      >
                        {t('pdfEdit.resetChanges')}
                      </Button>
                    )}
                  </div>
                </div>

                {actionError && <Callout tone="danger">{actionError}</Callout>}

                {tab === 'pages' && (
                  <div className="space-y-3">
                    {pages.length === 0 ? (
                      <Callout tone="warning">{t('pdfEdit.allPagesRemoved')}</Callout>
                    ) : (
                      <p className="text-small text-pn-muted">{t('pdfEdit.pagesHint')}</p>
                    )}

                    <div
                      className={`grid gap-3 ${
                        docked
                          ? 'grid-cols-2'
                          : wide
                            ? 'grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-7'
                            : 'grid-cols-2 sm:grid-cols-4 md:grid-cols-5'
                      }`}
                    >
                      {pages.map((page, index) => {
                        const selected = selectedIds.has(page.id);
                        return (
                          <div
                            key={page.id}
                            className={`group rounded-lg border p-2 flex flex-col gap-1.5 transition ${
                              selected ? 'border-accent bg-accent/8' : 'border-divider bg-track/40'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <Checkbox
                                checked={selected}
                                onChange={() => toggleSelect(page.id)}
                                aria-label={t('pdfEdit.pageSelectAria', { page: index + 1 })}
                                label={<span className="text-meta tabular-nums text-pn-muted">{index + 1}</span>}
                              />
                              <div className="flex items-center gap-0.5">
                                <IconButton
                                  label={t('pdfEdit.rotate')}
                                  onClick={() => rotatePage(page.id)}
                                  disabled={busy}
                                  className="!h-7 !w-7"
                                >
                                  <ArrowClockwise aria-hidden="true" />
                                </IconButton>
                                <IconButton
                                  label={t('common:actions.remove')}
                                  tone="danger"
                                  onClick={() => removePage(page.id)}
                                  disabled={busy}
                                  className="!h-7 !w-7"
                                >
                                  <Trash aria-hidden="true" />
                                </IconButton>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => toggleSelect(page.id)}
                              className="relative flex items-center justify-center rounded-md bg-white border border-divider/60 overflow-hidden aspect-[3/4] w-full cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            >
                              {page.thumbUrl && (
                                <img
                                  src={page.thumbUrl}
                                  alt=""
                                  draggable={false}
                                  className="max-w-full max-h-full object-contain transition-transform"
                                  style={page.rotation ? { transform: `rotate(${page.rotation}deg)` } : undefined}
                                />
                              )}
                            </button>

                            <div className="flex items-center justify-between">
                              <IconButton
                                label={t('shell:dashboard.moveEarlier')}
                                onClick={() => movePage(index, -1)}
                                disabled={busy || index === 0}
                                className="!h-7 !w-7"
                              >
                                <CaretLeft aria-hidden="true" />
                              </IconButton>
                              <IconButton
                                label={t('shell:dashboard.moveLater')}
                                onClick={() => movePage(index, 1)}
                                disabled={busy || index === pages.length - 1}
                                className="!h-7 !w-7"
                              >
                                <CaretRight aria-hidden="true" />
                              </IconButton>
                            </div>
                          </div>
                        );
                      })}

                      <DashedAddButton
                        onClick={() => addInputRef.current?.click()}
                        disabled={busy}
                        className="min-h-[150px] flex-col"
                      >
                        <span>{t('pdfEdit.addPdf')}</span>
                        <span className="text-meta text-pn-muted font-normal">{t('pdfEdit.addPdfHint')}</span>
                      </DashedAddButton>
                    </div>

                    <input
                      ref={addInputRef}
                      type="file"
                      accept="application/pdf,.pdf"
                      multiple
                      className="hidden"
                      onChange={(e) => void handleAddPdfFiles(e)}
                    />

                    {selectedIds.size > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-divider bg-track/50 px-3 py-2">
                        <span className="text-small font-medium text-pn tabular-nums">
                          {t('pdfEdit.selectedCount', { count: selectedIds.size })}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            icon={<Scissors aria-hidden="true" />}
                            onClick={() => void handleExtractSelected()}
                            disabled={busy}
                          >
                            {t('pdfEdit.extractSelected')}
                          </Button>
                          <Button
                            icon={<ArrowClockwise aria-hidden="true" />}
                            onClick={rotateSelected}
                            disabled={busy}
                          >
                            {t('pdfEdit.rotate')}
                          </Button>
                          <Button
                            action="remove"
                            onClick={removeSelected}
                            disabled={busy}
                          />
                          <Button
                            icon={<ArrowCounterClockwise aria-hidden="true" />}
                            onClick={() => setSelectedIds(new Set())}
                            disabled={busy}
                          >
                            {t('editor:doodle.clear')}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {tab === 'compress' && (
                  <div className="space-y-3">
                    <div className="rounded-lg border border-divider bg-track/40 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-row font-medium text-pn">{t('settings:images.compressionTitle')}</div>
                          <p className="text-small text-pn-muted">{compressDesc}</p>
                        </div>
                        <SettingsSegmented
                          value={compressLevel}
                          options={compressOptions}
                          onChange={setCompressLevel}
                          label={t('pdfEdit.compressLevelAria')}
                        />
                      </div>

                      {compressing && progress && (
                        <div className="space-y-1.5">
                          <StatusLine busy>
                            {t('pdfEdit.compressProgress', { done: progress.done, total: progress.total })}
                          </StatusLine>
                          <ProgressBar
                            value={progress.total > 0 ? progress.done / progress.total : undefined}
                            label={t('pdfEdit.compressProgress', { done: progress.done, total: progress.total })}
                          />
                        </div>
                      )}

                      {!compressing && activeCompressed && (
                        compressSmaller ? (
                          <div className="space-y-1.5 rounded-md border border-divider bg-surface-2 px-3 py-2.5">
                            <p className="text-small font-medium text-pn tabular-nums">
                              {t('pdfEdit.compressSaved', {
                                before: formatFileSize(activeCompressed.originalSize),
                                after: formatFileSize(activeCompressed.compressedSize),
                                percent: compressPct,
                              })}
                            </p>
                            <ProgressBar
                              value={activeCompressed.originalSize > 0 ? activeCompressed.compressedSize / activeCompressed.originalSize : 1}
                              tone="success"
                              label={t('settings:images.compressionTitle')}
                            />
                          </div>
                        ) : (
                          <Callout tone="info">
                            {t('pdfEdit.compressNoSmaller', { size: formatFileSize(activeCompressed.originalSize) })}
                          </Callout>
                        )
                      )}
                    </div>

                    <Callout tone="info">{t('pdfEdit.compressRasterWarn')}</Callout>
                  </div>
                )}

                {tab === 'images' && (
                  <div className="space-y-3">
                    <div className="rounded-lg border border-divider bg-track/40 p-4 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-row font-medium text-pn">{t('pdfEdit.tabImages')}</div>
                          <p className="text-small text-pn-muted">
                            {exportSelectedOnly && selectedIds.size > 0
                              ? t('pdfEdit.exportScopeSelected', { count: selectedIds.size })
                              : t('pdfEdit.exportScopeAll', { count: pages.length })}
                          </p>
                        </div>
                        <SettingsSegmented
                          value={exportFormat}
                          options={[
                            { value: 'image/jpeg' as const, label: t('pdfEdit.formatJpeg') },
                            { value: 'image/png' as const, label: t('pdfEdit.formatPng') },
                          ]}
                          onChange={setExportFormat}
                          label={t('pdfEdit.formatAria')}
                        />
                      </div>

                      {selectedIds.size > 0 && (
                        <Checkbox
                          checked={exportSelectedOnly}
                          onChange={(e) => setExportSelectedOnly(e.target.checked)}
                          label={t('pdfEdit.exportScopeSelected', { count: selectedIds.size })}
                        />
                      )}

                      {busyText && progress && (
                        <div className="space-y-1.5">
                          <StatusLine busy>{busyText}</StatusLine>
                          <ProgressBar
                            value={progress.total > 0 ? progress.done / progress.total : undefined}
                            label={busyText}
                          />
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-divider">
                        {request.kind === 'edit' && request.editable && request.onInsertImages && (
                          <Button
                            icon={<ImageGlyph aria-hidden="true" />}
                            onClick={() => void handleExportImages('insert')}
                            disabled={busy || exportCount === 0}
                          >
                            {t('pdfEdit.insertIntoNote')}
                          </Button>
                        )}
                        <Button
                          variant="primary"
                          icon={<Download aria-hidden="true" />}
                          onClick={() => void handleExportImages('download')}
                          disabled={busy || exportCount === 0}
                        >
                          {exportCount === 1 ? t('image.downloadAria') : t('pdfEdit.downloadZip')}
                        </Button>
                      </div>
                    </div>
                  </div>
                )}

                {busyText && !progress && <StatusLine busy>{busyText}</StatusLine>}
              </>
            )}
          </div>

          {tab !== 'images' && (
            <ModalFooter bar>
              <Button action="cancel" onClick={safeClose} disabled={busy} />
              <Button
                icon={<Download aria-hidden="true" />}
                onClick={() => void handleOutput('download')}
                disabled={!canDownloadCurrent}
              >
                {t('common:updateToast.download')}
              </Button>
              {canReplace ? (
                <>
                  <Button
                    icon={<Copy aria-hidden="true" />}
                    onClick={() => void handleOutput('copy')}
                    disabled={!canSavePagesOrCompress}
                  >
                    {t('pdfEdit.saveCopy')}
                  </Button>
                  <Button
                    variant="primary"
                    icon={<Check aria-hidden="true" />}
                    onClick={() => void handleOutput('replace')}
                    disabled={!canSavePagesOrCompress}
                  >
                    {t('editor:find.replace')}
                  </Button>
                </>
              ) : (
                <Button
                  variant="primary"
                  icon={<Check aria-hidden="true" />}
                  onClick={() => void handleOutput('copy')}
                  disabled={!canSavePagesOrCompress}
                >
                  {isMerge ? t('pdfEdit.savePdf') : t('pdfEdit.saveCopy')}
                </Button>
              )}
            </ModalFooter>
          )}
        </div>
      )}
    </DockableWindow>
  );
}

// ------------------------------------------------------------------
// Images -> PDF modal (from Files multi-select)
// ------------------------------------------------------------------

function ImagesToPdfModal({
  request,
  onSaveNewFile,
  onNotify,
  onClose,
}: {
  request: ImagesToPdfRequest;
  onSaveNewFile: (file: File) => Promise<PdfSaveOutcome>;
  onNotify: (message: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(['media', 'shell', 'security', 'common']);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pageSize, setPageSize] = useState<PdfImagePageSize>('fit');
  const [images, setImages] = useState<ImageTile[]>([]);
  const urlsRef = useRef<string[]>([]);

  useEffect(() => () => {
    for (const url of urlsRef.current) URL.revokeObjectURL(url);
    urlsRef.current = [];
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const loaded: ImageTile[] = [];
        for (let i = 0; i < request.items.length; i++) {
          const item = request.items[i]!;
          const res = await item.load();
          if (!alive) return;
          if (!res) continue;
          const url = URL.createObjectURL(new Blob([res.bytes as BlobPart], { type: res.mime || 'image/png' }));
          urlsRef.current.push(url);
          loaded.push({ id: `img-${i}`, name: item.name, bytes: res.bytes, mime: res.mime, url });
        }
        if (!alive) return;
        if (loaded.length === 0) setError(t('pdfEdit.loadFailed'));
        setImages(loaded);
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : t('pdfEdit.loadFailed'));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [request, t]);

  const move = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= images.length) return;
    setImages((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      if (moved) next.splice(target, 0, moved);
      return next;
    });
  };

  const remove = (id: string) => {
    setImages((prev) => prev.filter((item) => item.id !== id));
  };

  const handleBuild = async (mode: 'save' | 'download') => {
    if (images.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const normalized = await Promise.all(images.map((img) => normalizeImageForPdf(img.bytes, img.mime)));
      const pdfBytes = await imagesToPdfBytes(normalized, pageSize);
      const outName = t('pdfEdit.imagesPdfName');
      if (mode === 'download') {
        const saved = await saveBlob(new Blob([pdfBytes as BlobPart], { type: 'application/pdf' }), outName);
        if (!saved.ok && saved.reason === 'failed') {
          setError(saveFailureText(saved, t('viewer.saveFailed')));
        }
        return;
      }
      const file = new File([pdfBytes as BlobPart], outName, { type: 'application/pdf' });
      const res = request.onSavePdf ? await request.onSavePdf(file) : await onSaveNewFile(file);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onNotify(t('pdfEdit.savedCopy'));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('pdfEdit.saveFailed'));
    } finally {
      setBusy(false);
    }
  };

  const pageSizeOptions = useMemo(() => PAGE_SIZES.map((size) => ({
    value: size,
    label: size === 'fit' ? t('pdfEdit.pageSizeFit') : size === 'a4' ? t('pdfEdit.pageSizeA4') : t('pdfEdit.pageSizeLetter'),
  })), [t]);

  const safeClose = () => {
    if (!busy) onClose();
  };

  const hint = t('pdfEdit.imagesHint', { count: images.length });

  return (
    <DockableWindow
      storagePrefix="privacynotes.pdfEditor"
      title={t('pdfEdit.makeTitle')}
      icon={<FilePdf />}
      headerExtra={<span className="hidden sm:inline text-small text-pn-muted truncate max-w-[260px] me-2">{hint}</span>}
      onClose={safeClose}
      normalClassName="max-w-2xl h-[min(85vh,44rem)]"
      noAppMenu
    >
      {({ docked, wide }) => (
        <div
          data-wide={!docked || undefined}
          className="group/window flex-1 min-h-0 flex flex-col"
        >
          <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-4">
            <p className="sm:hidden text-small text-pn-muted">{hint}</p>
            {error && <Callout tone="danger">{error}</Callout>}
            {loading ? (
              <StatusLine busy>{t('security:connectedAccounts.working')}</StatusLine>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-row font-medium text-pn">{t('pdfEdit.pageSizeTitle')}</span>
                  <SettingsSegmented
                    value={pageSize}
                    options={pageSizeOptions}
                    onChange={setPageSize}
                    label={t('pdfEdit.pageSizeAria')}
                  />
                </div>

                <div
                  className={`grid gap-3 ${
                    docked
                      ? 'grid-cols-2'
                      : wide
                        ? 'grid-cols-2 sm:grid-cols-4 md:grid-cols-6'
                        : 'grid-cols-2 sm:grid-cols-4'
                  }`}
                >
                  {images.map((img, index) => (
                    <div key={img.id} className="rounded-lg border border-divider bg-track/40 p-2 flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-meta tabular-nums text-pn-muted">{index + 1}</span>
                        <IconButton
                          label={t('common:actions.remove')}
                          tone="danger"
                          onClick={() => remove(img.id)}
                          disabled={busy}
                          className="!h-7 !w-7"
                        >
                          <Trash aria-hidden="true" />
                        </IconButton>
                      </div>
                      <div className="flex items-center justify-center rounded-md bg-surface-2 border border-divider/60 overflow-hidden aspect-[3/4]">
                        <img src={img.url} alt={img.name} draggable={false} className="max-w-full max-h-full object-contain" />
                      </div>
                      <div className="flex items-center justify-between">
                        <IconButton
                          label={t('shell:dashboard.moveEarlier')}
                          onClick={() => move(index, -1)}
                          disabled={busy || index === 0}
                          className="!h-7 !w-7"
                        >
                          <CaretLeft aria-hidden="true" />
                        </IconButton>
                        <IconButton
                          label={t('shell:dashboard.moveLater')}
                          onClick={() => move(index, 1)}
                          disabled={busy || index === images.length - 1}
                          className="!h-7 !w-7"
                        >
                          <CaretRight aria-hidden="true" />
                        </IconButton>
                      </div>
                    </div>
                  ))}
                </div>

                {busy && <StatusLine busy>{t('common:state.saving')}</StatusLine>}
              </>
            )}
          </div>

          <ModalFooter bar>
            <Button action="cancel" onClick={safeClose} disabled={busy} />
            <Button
              icon={<Download aria-hidden="true" />}
              onClick={() => void handleBuild('download')}
              disabled={loading || images.length === 0 || busy}
            >
              {t('common:updateToast.download')}
            </Button>
            <Button
              variant="primary"
              icon={<Check aria-hidden="true" />}
              onClick={() => void handleBuild('save')}
              disabled={loading || images.length === 0 || busy}
            >
              {t('pdfEdit.savePdf')}
            </Button>
          </ModalFooter>
        </div>
      )}
    </DockableWindow>
  );
}
