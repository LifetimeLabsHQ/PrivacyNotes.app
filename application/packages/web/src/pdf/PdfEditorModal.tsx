/**
 * Lazy-loaded Edit PDF modal (Pro): single-PDF editing (`kind: 'edit'`: Pages,
 * Compress, To images), merge (`'merge'`, opens on the Pages grid) and Images
 * to PDF (`'imagesToPdf'`). Never statically imported on the boot path
 * (`MediaOverlays` loads it lazily via `settingsCategories.tsx`).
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
  ButtonRow,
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
import { useMediaQuery } from '../useIsMobile';
import { formatFileSize } from '../attachmentValidation';
import { saveBlob, saveFailureText } from '../saveFile';
import { mediaWipeSignal } from '../mediaWipe';
import { cleanFileName } from '../fileNames';
import {
  PDF_COMPRESS_PRESETS,
  buildCompressedPdf,
  buildPdfFromPages,
  derivePdfCopyName,
  imagesToPdfBytes,
  losesFormFields,
  pdfHasForm,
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

type PdfEditorCallbacks = {
  /** Default saver that stores a new file note in Files when the caller has no note-level saver. */
  onSaveNewFile: (file: File, signal?: AbortSignal) => Promise<PdfSaveOutcome>;
  onNotify: (message: string) => void;
  onClose: () => void;
};

export function PdfEditorModal({ request, ...props }: PdfEditorCallbacks & { request: PdfEditorRequest }) {
  return request.kind === 'imagesToPdf'
    ? <ImagesToPdfModal request={request} {...props} />
    : <PdfDocumentModal request={request} {...props} />;
}

// Single PDF edit + Multi-PDF merge modal

function PdfDocumentModal({
  request,
  onSaveNewFile,
  onNotify,
  onClose,
}: PdfEditorCallbacks & { request: PdfEditSingleRequest | PdfMergeRequest }) {
  const { t } = useTranslation(['media', 'settings', 'editor', 'shell', 'security', 'common']);
  const isMerge = request.kind === 'merge';
  const short = useMediaQuery('(max-height: 500px)');
  const [session] = useState(mediaWipeSignal);
  const baseFilename = isMerge ? t('pdfEdit.mergedName') : request.filename;

  const [tab, setTab] = useState<EditTab>('pages');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyText, setBusyText] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const sourcesRef = useRef<Uint8Array[]>([]);
  const initialPagesRef = useRef<PageTile[]>([]);
  const [formSizes, setFormSizes] = useState<Record<number, number>>({});
  const sourceCounts = useRef<number[]>([]);
  const addAbortRef = useRef<AbortController | null>(null);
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

  // To-images tab state
  const [exportFormat, setExportFormat] = useState<'image/jpeg' | 'image/png'>('image/jpeg');
  const [exportSelectedOnly, setExportSelectedOnly] = useState(false);

  const appendSourcePdf = useCallback(async (
    bytes: Uint8Array,
    signal: AbortSignal,
    recordInitial: boolean,
  ) => {
    const { renderPdfThumbnails } = await import('../PdfPages');
    const previews = new Map<number, string>();
    try {
      const { pageCount } = await renderPdfThumbnails(bytes, (index, url) => {
        previews.set(index, url);
      }, signal);
      const hasForm = await pdfHasForm(bytes);
      signal.throwIfAborted();
      if (!pageCount) throw new Error('Empty PDF');
      // A canvas can yield no thumbnail even for a valid page.
      const sourceIndex = sourcesRef.current.length;
      const tiles = Array.from({ length: pageCount }, (_, pageIndex): PageTile => ({
        id: `p-${nextIdRef.current++}`, sourceIndex, pageIndex, rotation: 0,
        thumbUrl: previews.get(pageIndex) ?? null,
      }));
      sourcesRef.current.push(bytes);
      sourceCounts.current.push(pageCount);
      if (hasForm) setFormSizes(prev => ({ ...prev, [sourceIndex]: pageCount }));
      if (recordInitial) initialPagesRef.current = initialPagesRef.current.concat(tiles);
      for (const url of previews.values()) thumbUrlsRef.current.push(url);
      setPages(prev => prev.concat(tiles));
    } catch (err) {
      for (const url of previews.values()) URL.revokeObjectURL(url);
      throw err;
    }
  }, []);

  // Initial load of the source PDF(s).
  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    setLoading(true);
    setLoadError(null);
    sourcesRef.current = [];
    sourceCounts.current = [];
    setFormSizes({});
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
          const failed: string[] = [];
          let totalBytes = 0;
          for (const item of request.items) {
            if (!alive) return;
            const bytes = await item.load().catch(() => null);
            if (!alive) return;
            if (!bytes) {
              failed.push(t('pdfEdit.addFailed', { name: item.filename }));
              continue;
            }
            totalBytes += bytes.byteLength;
            try {
              await appendSourcePdf(bytes, controller.signal, true);
            } catch (err) {
              failed.push(item.filename + ' - ' + pdfErrorMessage(err, t));
            }
          }
          if (!alive) return;
          if (failed.length || !sourcesRef.current.length) {
            setLoadError(failed.join(' ') || t('pdfEdit.loadFailed'));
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
      addAbortRef.current?.abort();
      for (const url of thumbUrlsRef.current) URL.revokeObjectURL(url);
      thumbUrlsRef.current = [];
    };
  }, [request, appendSourcePdf, t]);

  const currentWorkingBytes = useCallback((extract?: readonly PdfPageOp[]) =>
    buildPdfFromPages(sourcesRef.current, extract ?? pages, {
      counts: sourceCounts.current, error: t('pdfEdit.loadFailed'),
      mode: extract ? 'extract' : !dirty && sourcesRef.current.length === 1 ? 'untouched' : 'edit',
    }), [dirty, pages, t]);

  // Invalidate any cached compression result whenever the page list changes.
  useEffect(() => {
    setCompressed(null);
  }, [pages]);

  // Run honest compression preview whenever the Compress tab is active and level changes.
  useEffect(() => {
    if (tab !== 'compress' || loading || loadError || pages.length === 0) return;
    if (compressed && compressed.level === compressLevel) return;

    const controller = new AbortController();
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
      setCompressing(false);
      setProgress(null);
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
    addAbortRef.current = controller;
    try {
      for (const file of list) {
        if (controller.signal.aborted) return;
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          await appendSourcePdf(bytes, controller.signal, false);
          setDirty(true);
        } catch {
          if (controller.signal.aborted) return;
          setActionError(t('pdfEdit.addFailed', { name: file.name }));
        }
      }
    } finally {
      if (!controller.signal.aborted) setBusyText(null);
    }
  };

  const saveCopyVia = useCallback(async (file: File, explicitCopy = false): Promise<PdfSaveOutcome> => {
    const saveInFiles = async (copy: File): Promise<PdfSaveOutcome> =>
      session.aborted ? { ok: false, error: '' } : onSaveNewFile(copy, session);
    if (request.kind === 'edit' && request.onSaveCopy) return request.onSaveCopy(file, explicitCopy ? saveInFiles : undefined);
    if (request.kind === 'merge' && request.onSavePdf) return request.onSavePdf(file);
    return saveInFiles(file);
  }, [request, onSaveNewFile, session]);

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
      const bytes = await currentWorkingBytes(selectedEntries.map((e) => e.op));
      if (session.aborted) return;
      const range = pageRangeLabel(selectedEntries.map((e) => e.pos1));
      const outName = derivePdfCopyName(baseFilename, range ? `pages ${range}` : 'extract');
      const file = new File([bytes as BlobPart], outName, { type: 'application/pdf' });
      const res = await saveCopyVia(file);
      if (session.aborted) return;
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

  const pendingExport = useRef<{ pages: PageTile[]; key: string; files: File[] } | null>(null);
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
      const key = exportFormat + ':' + chosenIndices.join(',');
      const cached = pendingExport.current;
      const retry = cached?.pages === pages && cached.key === key ? cached.files : undefined;
      const { renderPdfPagesToBlobs } = await import('../PdfPages');
      const rendered = retry?.map((blob, i) => ({ blob, pageNumber: chosenIndices[i]! })) ?? await renderPdfPagesToBlobs(
        await currentWorkingBytes(),
        chosenIndices,
        { scale: 2, mime: exportFormat, quality: 0.9 },
        (done, total) => {
          setProgress({ done, total });
          setBusyText(t('pdfEdit.exportProgress', { done, total }));
        },
        session,
      );
      if (session.aborted) return;
      const ext = exportFormat === 'image/png' ? 'png' : 'jpg';
      const stem = cleanFileName(baseFilename.replace(/\.pdf$/i, ''), 'page');
      const pad = String(pages.length).length;

      if (destination === 'insert' && request.kind === 'edit' && request.onInsertImages) {
        const files = retry ?? rendered.map((r) =>
          new File([r.blob], `${stem}-page-${String(r.pageNumber).padStart(pad, '0')}.${ext}`, { type: exportFormat }),
        );
        pendingExport.current = { pages, key, files };
        const res = await request.onInsertImages(files);
        if (session.aborted) return;
        if (!res.ok) {
          setActionError(res.error);
          return;
        }
        onNotify(t('pdfEdit.insertedImages', { count: res.count }));
        onClose();
        return;
      }

      if (rendered.length === 1) {
        const only = rendered[0]!;
        const saved = await saveBlob(only.blob, `${stem}-page-${only.pageNumber}.${ext}`, session);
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
      if (session.aborted) return;
      const saved = await saveBlob(zipBlob, `${stem}-pages.zip`, session);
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

  const formLoss = tab !== 'images' && losesFormFields(pages, formSizes, tab === 'compress', !isMerge);
  const extractLoss = pages.some(p => selectedIds.has(p.id) && formSizes[p.sourceIndex]);
  const handleOutput = async (mode: 'replace' | 'copy' | 'download') => {
    if (pages.length === 0 || busy || (mode === 'replace' && formLoss)) return;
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

      if (session.aborted) return;
      if (mode === 'download') {
        const saved = await saveBlob(new Blob([outBytes as BlobPart], { type: 'application/pdf' }), outName, session);
        if (!saved.ok && saved.reason === 'failed') {
          setActionError(saveFailureText(saved, t('viewer.saveFailed')));
        }
        return;
      }

      const file = new File([outBytes as BlobPart], outName, { type: 'application/pdf' });
      if (mode === 'replace' && request.kind === 'edit' && request.onReplace) {
        const res = await request.onReplace(file);
        if (session.aborted) return;
        if (!res.ok) {
          setActionError(res.error);
          return;
        }
        onClose();
        return;
      }

      const res = await saveCopyVia(file, true);
      if (session.aborted) return;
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

  const pagesHint = <p className="min-w-24 flex-1 text-small text-pn-muted">{t('pdfEdit.pagesHint')}</p>;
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
    if (!busyText) onClose();
  };

  return (
    <DockableWindow
      storagePrefix="privacynotes.pdfEditor"
      title={headerTitle}
      compactHeader={short}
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
          <div className={`flex-1 min-h-0 overflow-y-auto ${short ? 'px-4 py-1 space-y-1' : 'px-6 py-4 space-y-4'}`}>
            {loadError ? (
              <Callout tone="danger">{loadError}</Callout>
            ) : loading ? (
              <StatusLine busy>{t('viewer.pdfLoading')}</StatusLine>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <SettingsSegmented
                    value={tab}
                    options={tabOptions}
                    onChange={setTab}
                    label={t('pdfEdit.tabsAria')}
                  />
                  {short && tab === 'pages' && pages.length > 0 && pagesHint}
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

                {formLoss && <Callout tone="warning">{t('pdfEdit.formLoss')}</Callout>}
                {actionError && <Callout tone="danger">{actionError}</Callout>}

                {tab === 'pages' && (
                  <div className="space-y-3">
                    {pages.length === 0 ? (
                      <Callout tone="warning">{t('pdfEdit.allPagesRemoved')}</Callout>
                    ) : !short && pagesHint}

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
                        const quarterTurn = page.rotation % 180 !== 0;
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
                              aria-label={t('pdfEdit.pageSelectAria', { page: index + 1 })}
                              aria-pressed={selected}
                              className="relative block rounded-md bg-white border border-divider/60 overflow-hidden aspect-[3/4] w-full cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            >
                              {page.thumbUrl && (
                                <span className="absolute inset-0 flex items-center justify-center [container-type:size]">
                                  <img
                                    src={page.thumbUrl}
                                    alt=""
                                    draggable={false}
                                    className={`object-contain transition-transform ${
                                      quarterTurn ? 'max-w-[100cqh] max-h-[100cqw] shrink-0' : 'max-w-full max-h-full'
                                    }`}
                                    style={page.rotation ? { transform: `rotate(${page.rotation}deg)` } : undefined}
                                  />
                                </span>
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

                      <ButtonRow className="pt-2 border-t border-divider">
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
                      </ButtonRow>
                    </div>
                  </div>
                )}

                {busyText && !progress && <StatusLine busy>{busyText}</StatusLine>}
              </>
            )}
          </div>

          {/* Keep the grid usable even if translated actions or a warning wrap onto more lines. */}
          {tab !== 'images' && (
            <div className="shrink-0 max-h-[max(52%,calc(100%_-_10rem))] [@media(max-height:300px)]:max-h-[max(52%,calc(100%_-_5rem))] overflow-y-auto">
              {tab === 'pages' && !loading && !loadError && selectedIds.size > 0 && (
                <div className={`border-t border-divider bg-surface-2 space-y-2 ${short ? 'px-3 py-1' : 'px-6 py-2.5'}`}>
                  {extractLoss && <Callout tone="warning">{t('pdfEdit.extractLoss')}</Callout>}
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    <span className="flex-1 min-w-min text-small font-medium text-pn tabular-nums">
                      {t('pdfEdit.selectedCount', { count: selectedIds.size })}
                    </span>
                    <div className={`flex flex-wrap items-center gap-1.5 ${short ? '[&>button]:px-2' : ''}`}>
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
                </div>
              )}
              <ModalFooter bar compact={short}>
                <Button action="cancel" onClick={safeClose} disabled={busyText !== null} />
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
                      disabled={!canSavePagesOrCompress || formLoss}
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
            </div>
          )}
        </div>
      )}
    </DockableWindow>
  );
}

// Images -> PDF modal (from Files multi-select)

function ImagesToPdfModal({
  request,
  onSaveNewFile,
  onNotify,
  onClose,
}: PdfEditorCallbacks & { request: ImagesToPdfRequest }) {
  const { t } = useTranslation(['media', 'shell', 'security', 'common']);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pageSize, setPageSize] = useState<PdfImagePageSize>('fit');
  const [session] = useState(mediaWipeSignal);
  const [images, setImages] = useState<ImageTile[]>([]);

  useEffect(() => {
    let alive = true;
    const urls: string[] = [];
    setLoading(true);
    setError(null);
    setImages([]);
    void (async () => {
      try {
        const loaded: ImageTile[] = [];
        const failed: string[] = [];
        for (let i = 0; i < request.items.length; i++) {
          const item = request.items[i]!;
          const res = await item.load().catch(() => null);
          if (!alive) return;
          if (!res) {
            failed.push(item.name);
            continue;
          }
          const url = URL.createObjectURL(new Blob([res.bytes as BlobPart], { type: res.mime || 'image/png' }));
          urls.push(url);
          loaded.push({ id: `img-${i}`, name: item.name, bytes: res.bytes, mime: res.mime, url });
        }
        if (!alive) return;
        if (failed.length) setError(failed.join(', ') + ' - ' + t('image.loadFailed'));
        else if (!loaded.length) setError(t('pdfEdit.loadFailed'));
        else setImages(loaded);
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : t('pdfEdit.loadFailed'));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
      for (const url of urls) URL.revokeObjectURL(url);
    };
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
      if (session.aborted) return;
      const outName = t('pdfEdit.imagesPdfName');
      if (mode === 'download') {
        const saved = await saveBlob(new Blob([pdfBytes as BlobPart], { type: 'application/pdf' }), outName, session);
        if (!saved.ok && saved.reason === 'failed') {
          setError(saveFailureText(saved, t('viewer.saveFailed')));
        }
        return;
      }
      const file = new File([pdfBytes as BlobPart], outName, { type: 'application/pdf' });
      const res = request.onSavePdf ? await request.onSavePdf(file) : await onSaveNewFile(file, session);
      if (session.aborted) return;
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
