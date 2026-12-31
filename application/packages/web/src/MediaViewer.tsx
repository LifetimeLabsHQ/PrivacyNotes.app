/**
 * The shared viewer: one picture, PDF or saved email at a time. The bar and
 * arrows are pinned to the window so they hold still under the pointer; on a
 * phone zoom and list navigation move to a bottom bar so Close stays unclipped.
 */
import { listenForMediaWipe, mediaWipeSignal, useMediaRevision } from './mediaWipe';
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MAC_DRAG_PROPS } from './macTitlebar';
import { lazyPart } from './chunkLoad';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ArrowsInSimple, ArrowsOutSimple, CaretLeft, CaretRight, Download, Lock, MagnifyingGlassMinus, MagnifyingGlassPlus, SlidersHorizontal, TextT, X, iconCopy, iconDownload } from './icons';
import { startOsFullScreen } from './fullScreen';
import { pluginsShown } from './onDeviceAi';
import { openPluginSheet } from './plugins/pluginDoors';
import { planIsPro } from './plugins/pluginState';
import { openPdfEditor, type PdfSaveOutcome } from './pdf/pdfEditorBridge';
import { ContextMenu, isTouchContextMenu, useContextMenu } from './ContextMenu';
import { copyPictureToClipboard } from './EncryptedImage';
import { detectPlatform } from './devices';
import { useEscapeToClose } from './useEscapeToClose';
import { useIsSmallScreen } from './useIsMobile';
import { HoverLabel, type positionClasses } from './HoverLabel';
import { loadAttachmentData, ownPictureMiss } from './EncryptedAttachment';
import { isBlobDamaged } from './blobDamaged';
import { canSaveMedia, loadPictureUrl, readPictureUrl, saveMedia } from './mediaUrls';
import { saveFailureText } from './saveFile';
import { Button } from './ui/Button';
import { keepTabInside, useWindowFocus } from './ui/Modal';
import { FILE_REF_PREFIX, isSharedMediaRef, isDocumentRef, isMailRef, isPdfRef, isRichDocRef, isTextRef, type MediaRef } from './mediaRefs';
import { clampPan, clampViewerZoom, fittedBase, toTransform, wheelZoomFactor, zoomAround, type Size, type ZoomView } from './viewerZoom';

const PdfPages = lazyPart(() => import('./PdfPages').then((m) => m.PdfPages));
const MailView = lazyPart(() => import('./MailView').then((m) => m.MailView));
const TextView = lazyPart(() => import('./TextView').then((m) => m.TextView));

/** Zoom steps for the buttons, as multiples of the picture or PDF page at its
 *  fitted size. Pinch is off app-wide (`user-scalable=no`), so a picture runs
 *  its own pinch, between the same ends. */
const ZOOM_STEPS = [1, 1.5, 2, 3];
const MAX_ZOOM = ZOOM_STEPS[ZOOM_STEPS.length - 1]!;

function clampZoom(z: number): number {
  return clampViewerZoom(z, MAX_ZOOM);
}

/** The widest a PDF page draws before any zoom, in CSS pixels: a page of text
 *  still reads in one glance, and the zoom steps go wider. */
const PDF_FIT_MAX = 872;

/** How far a finger travels sideways, in CSS pixels, before it is a swipe. */
const SWIPE_PX = 50;

/** How much of a fling's speed is left after one 60 Hz frame. */
const FLING_DECAY = 0.95;

/** How far a press may travel and still count as a tap on the backdrop. */
const TAP_SLOP_PX = 10;

/** How long full-screen PDF controls stay visible after entering or tapping. */
const FS_CHROME_HIDE_MS = 2500;

function isRtl(): boolean {
  return document.documentElement.dir === 'rtl';
}

/** The empty stage around the item, marked `data-backdrop`. */
function isBackdrop(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.dataset.backdrop !== undefined;
}

export function MediaViewer({ items, index: startIndex, onClose, onSaveNewFile }: {
  items: MediaRef[];
  index: number;
  /** Told which item was on screen when the viewer closed. */
  onClose: (index: number) => void;
  onSaveNewFile?: (file: File) => Promise<PdfSaveOutcome>;
}) {
  const { t } = useTranslation('media');
  const [index, setIndex] = useState(startIndex);
  const [zoom, setZoom] = useState(1);
  const download = useRef<AbortController | null>(null);
  const [session] = useState(() => items[startIndex]?.localFile ? null : mediaWipeSignal());
  useEffect(() => listenForMediaWipe(() => download.current?.abort()), []);
  const [saving, setSaving] = useState<{ src: string; fraction?: number } | null>(null);
  const [fullScreen, setFullScreen] = useState(false);
  const [fsChrome, setFsChrome] = useState(false);
  const fsPinnedRef = useRef(false);
  const fsTimerRef = useRef<number | null>(null);
  const osFullScreenStopRef = useRef<(() => void) | null>(null);
  // The item whose save failed. A failed native save can leave an empty or
  // partial file, so the message stays until a save succeeds; a dismissed
  // dialog changes nothing.
  /** The item whose save failed, and the sentence that says why. */
  const [failedSave, setFailedSave] = useState<{ src: string; text: string } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const backdropPress = useRef<{ x: number; y: number } | null>(null);
  const swipe = useRef<{ x: number; y: number; id: number } | null>(null);

  const item = items[index]!;
  const source = item.localFile ?? (isSharedMediaRef(item.src) ? item.src : item.src.slice(FILE_REF_PREFIX.length));
  const count = items.length;
  const pdf = isPdfRef(item);
  const mail = isMailRef(item);
  const richDoc = isRichDocRef(item);
  const text = isTextRef(item) || richDoc;
  const title = item.name || (pdf ? 'PDF' : text ? t('text') : t('attachment.imageAlt'));

  const clearFsTimer = useCallback(() => {
    if (fsTimerRef.current !== null) {
      window.clearTimeout(fsTimerRef.current);
      fsTimerRef.current = null;
    }
  }, []);

  const scheduleFsHide = useCallback(() => {
    clearFsTimer();
    if (fsPinnedRef.current) return;
    fsTimerRef.current = window.setTimeout(() => {
      fsTimerRef.current = null;
      if (!fsPinnedRef.current) setFsChrome(false);
    }, FS_CHROME_HIDE_MS);
  }, [clearFsTimer]);

  const enterFullScreen = useCallback(() => {
    setFullScreen(true);
    setFsChrome(true);
    scheduleFsHide();
    // Invoked synchronously inside the click/tap gesture so browsers (Android
    // Chrome, desktop) allow requestFullscreen(). iOS Safari and native phone
    // apps ignore/reject silently and stay in the edge-to-edge stage.
    osFullScreenStopRef.current?.();
    osFullScreenStopRef.current = startOsFullScreen(() => {
      osFullScreenStopRef.current = null;
      clearFsTimer();
      setFullScreen(false);
      setFsChrome(false);
    });
  }, [clearFsTimer, scheduleFsHide]);

  const exitFullScreen = useCallback(() => {
    clearFsTimer();
    fsPinnedRef.current = false;
    osFullScreenStopRef.current?.();
    osFullScreenStopRef.current = null;
    setFullScreen(false);
    setFsChrome(false);
  }, [clearFsTimer]);

  const toggleFsChrome = useCallback(() => {
    setFsChrome((visible) => {
      const next = !visible;
      if (next) scheduleFsHide();
      else clearFsTimer();
      return next;
    });
  }, [clearFsTimer, scheduleFsHide]);

  useEffect(() => {
    if (!pdf && fullScreen) exitFullScreen();
  }, [pdf, fullScreen, exitFullScreen]);

  // At a list or zoom boundary, a focused button can disappear or stop
  // taking Tab. Keep the viewer active without taking focus from another dialog.
  const smallScreen = useIsSmallScreen();
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const active = document.activeElement;
    if (!stage || active === stage) return;
    if (!active || active === document.body || (stage.contains(active)
      && (active.matches(':disabled') || active.closest('[inert]') || !active.getClientRects().length))) {
      stage.focus({ preventScroll: true });
    }
  }, [fullScreen, fsChrome, index, zoom, saving, smallScreen]);

  useEffect(() => () => {
    clearFsTimer();
    osFullScreenStopRef.current?.();
    osFullScreenStopRef.current = null;
  }, [clearFsTimer]);

  const close = useCallback(() => {
    osFullScreenStopRef.current?.();
    osFullScreenStopRef.current = null;
    if (!session?.aborted) onClose(index);
  }, [onClose, index, session]);
  const handleEscape = useCallback(() => {
    if (fullScreen) exitFullScreen();
    else close();
  }, [fullScreen, exitFullScreen, close]);
  useEscapeToClose(handleEscape);

  // `F` toggles full-screen reading for PDFs on desktop keyboards.
  useEffect(() => {
    if (!pdf) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'f' && e.key !== 'F') return;
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (
        e.target instanceof HTMLInputElement
        || e.target instanceof HTMLTextAreaElement
        || (e.target instanceof HTMLElement && e.target.isContentEditable)
      ) return;
      e.preventDefault();
      e.stopPropagation();
      if (fullScreen) exitFullScreen();
      else enterFullScreen();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [pdf, fullScreen, enterFullScreen, exitFullScreen]);

  const go = useCallback((delta: number) => {
    setIndex((i) => Math.min(count - 1, Math.max(0, i + delta)));
    setZoom(1);
  }, [count]);

  // The arrow keys move through the list. In a right-to-left layout the list
  // runs leftward, so the keys follow the arrows drawn on screen. Skip when
  // focus sits inside a text input (such as the plain-text viewer's search box).
  useEffect(() => {
    if (count < 2) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (
        e.target instanceof HTMLInputElement
        || e.target instanceof HTMLTextAreaElement
        || (e.target instanceof HTMLElement && e.target.isContentEditable)
      ) return;
      e.preventDefault();
      e.stopPropagation();
      go((e.key === 'ArrowRight') !== isRtl() ? 1 : -1);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [count, go]);

  // Focus moves into the dialog, and back to whatever held it on close.
  useWindowFocus(stageRef, true);

  // The neighbours decrypt in the background, so an arrow answers at once.
  useEffect(() => {
    for (const i of [index - 1, index + 1]) {
      const near = items[i];
      if (near && !isDocumentRef(near)) void loadPictureUrl(near.src);
    }
  }, [index, items]);

  const loadPdf = useCallback(async () => {
    if (item.localFile) return new Uint8Array(await item.localFile.arrayBuffer());
    if (session?.aborted || (!item.src.startsWith(FILE_REF_PREFIX) && !isSharedMediaRef(item.src))) return null;
    const att = await loadAttachmentData(isSharedMediaRef(item.src) ? item.src : item.src.slice(FILE_REF_PREFIX.length));
    // pdf.js takes ownership of the bytes it is given, so it gets a copy.
    return att && !session?.aborted ? new Uint8Array(att.data) : null;
  }, [item.src, item.localFile, session]);

  const progress = saving?.src === item.src ? saving.fraction : undefined;
  const canCancel = progress !== undefined && progress < 1;
  const save = useCallback(async () => {
    if (session?.aborted || download.current) return;
    const controller = new AbortController();
    download.current = controller;
    const src = item.src;
    setSaving({ src });
    const failed = (text: string) => setFailedSave({ src, text });
    try {
      if (item.localFile && onSaveNewFile) {
        const result = await onSaveNewFile(item.localFile);
        if (!result.ok) failed(result.error);
        else if (stageRef.current) close();
        return;
      }
      const saved = await saveMedia(item, {
        signal: controller.signal,
        onProgress: fraction => { if (!controller.signal.aborted) setSaving({ src, fraction }); },
      });
      if (saved?.ok) setFailedSave(null);
      else if (controller.signal.aborted) failed(t('attachment.downloadStopped'));
      else if (!saved) failed(ownPictureMiss(false) ?? t('attachment.fileNotFound'));
      else if (saved.reason === 'failed') {
        failed(isBlobDamaged(saved.error) ? t('attachment.damaged') : saveFailureText(saved, t('viewer.saveFailed')));
      }
    } catch (err) {
      if (item.localFile) failed(t('viewer.saveToNotesFailed'));
      else if (controller.signal.aborted) failed(t('attachment.downloadStopped'));
      else failed(isBlobDamaged(err) ? t('attachment.damaged') : ownPictureMiss(true) ?? t('attachment.downloadFailed'));
    } finally {
      download.current = null;
      setSaving(null);
    }
  }, [item, onSaveNewFile, close, t, session]);

  // In the desktop app a right click on the picture opens the same menu as
  // in the note, not the webview's, whose Copy image pastes a blank box in
  // Word (#719).
  const menu = useContextMenu();
  const [failedCopy, setFailedCopy] = useState<string | null>(null);
  const openPictureMenu = (e: React.MouseEvent) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || pdf || mail || text || !canSaveMedia(item)) return;
    if (detectPlatform() !== 'desktop' || e.shiftKey || isTouchContextMenu(e)) return;
    const url = img.currentSrc || img.src;
    menu.open(e, [
      {
        label: t('image.copyAria'),
        icon: iconCopy(),
        onSelect: () => { void copyPictureToClipboard(item.src, url, item.name ?? '').then((ok) => setFailedCopy(ok ? null : item.src)); },
      },
      { label: t('image.downloadAria'), icon: iconDownload(), onSelect: () => { void save(); } },
      // Text in pictures: the viewer has no place in the note, so Copy only.
      ...(!isSharedMediaRef(item.src) && pluginsShown()
        ? [{
            label: t('copyText'),
            icon: <TextT size={14} />,
            pro: !planIsPro(),
            onSelect: () => openPluginSheet({ kind: 'ocr', noteId: item.noteId, source: 'picture', primary: 'copy', load: async () => new Uint8Array(await (await fetch(url)).arrayBuffer()) }),
          }]
        : []),
    ]);
  };

  // A swipe is a finger's gesture; a mouse drag over a picture is not one.
  const onPointerDown = (e: React.PointerEvent) => {
    swipe.current = e.pointerType === 'mouse' || count < 2 || zoom > 1
      ? null
      : { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start || start.id !== e.pointerId) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy)) return;
    // Pulling the picture leftward shows the next one, mirrored for RTL.
    go((dx < 0) !== isRtl() ? 1 : -1);
  };

  const hasZoom = !mail && !text;
  const hasPhoneBar = hasZoom || count > 1;
  const zoomOut = () => setZoom((z) => [...ZOOM_STEPS].reverse().find((s) => s < z - 0.01) ?? 1);
  const zoomIn = () => setZoom((z) => ZOOM_STEPS.find((s) => s > z + 0.01) ?? MAX_ZOOM);

  const zoomControls = (tip: keyof typeof positionClasses) => (
    <>
      <StageButton label={t('viewer.zoomOut')} tip={tip} disabled={zoom <= 1} onClick={zoomOut}>
        <MagnifyingGlassMinus />
      </StageButton>
      <StageButton label={t('viewer.zoomIn')} tip={tip} disabled={zoom >= MAX_ZOOM} onClick={zoomIn}>
        <MagnifyingGlassPlus />
      </StageButton>
    </>
  );

  const previous = (tip: keyof typeof positionClasses, edge: boolean) => (
    <StageButton label={t('viewer.previous')} tip={tip} edge={edge} disabled={index === 0} onClick={() => go(-1)}>
      <CaretLeft size={edge ? 22 : 18} />
    </StageButton>
  );
  const next = (tip: keyof typeof positionClasses, edge: boolean) => (
    <StageButton label={t('viewer.next')} tip={tip} edge={edge} disabled={index === count - 1} onClick={() => go(1)}>
      <CaretRight size={edge ? 22 : 18} />
    </StageButton>
  );

  return createPortal(
    <div
      ref={stageRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-no-app-menu=""
      data-backdrop=""
      data-fullscreen={fullScreen ? '' : undefined}
      onKeyDown={(e) => keepTabInside(e, stageRef.current)}
      // A tap on the empty stage closes it in normal mode, or toggles the
      // floating controls in full-screen mode. A swipe or button press does not.
      onPointerDown={(e) => {
        backdropPress.current = isBackdrop(e.target) ? { x: e.clientX, y: e.clientY } : null;
      }}
      onClick={(e) => {
        const press = backdropPress.current;
        backdropPress.current = null;
        if (!press || !isBackdrop(e.target)) return;
        if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > TAP_SLOP_PX) return;
        if (fullScreen) toggleFsChrome();
        else close();
      }}
      onContextMenu={openPictureMenu}
      className="fixed inset-0 z-50 flex flex-col bg-black/95 text-white outline-none"
    >
      <ContextMenu state={menu.state} onClose={menu.close} />
      {fullScreen && (
        <div
          data-pdf-fullscreen-controls=""
          inert={!fsChrome}
          onPointerEnter={() => {
            fsPinnedRef.current = true;
            clearFsTimer();
            setFsChrome(true);
          }}
          onPointerLeave={() => {
            fsPinnedRef.current = false;
            scheduleFsHide();
          }}
          onFocusCapture={() => {
            fsPinnedRef.current = true;
            clearFsTimer();
            setFsChrome(true);
          }}
          onBlurCapture={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              fsPinnedRef.current = false;
              scheduleFsHide();
            }
          }}
          className={`fixed top-[max(0.75rem,var(--pn-safe-top))] end-[max(0.75rem,var(--pn-safe-right),var(--pn-safe-left))] z-10 flex items-center gap-0.5 rounded-full bg-black/75 border border-white/15 px-1.5 py-1 shadow-lg backdrop-blur-md transition-opacity duration-200 motion-reduce:transition-none ${
            fsChrome ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          {zoomControls('below')}
          <StageButton label={t('notes:fullScreen.exit')} tip="below" onClick={exitFullScreen}>
            <ArrowsInSimple />
          </StageButton>
          <StageButton label={t('common:actions.close')} tip="below-end" onClick={close}>
            <X size={20} />
          </StageButton>
        </div>
      )}
      {!fullScreen && (
        <div className="shrink-0 pt-[var(--pn-safe-top)]">
          <div {...MAC_DRAG_PROPS} className="pn-mac-full-head h-14 flex items-center gap-1 px-2 sm:px-4">
            <h2 className="flex-1 min-w-0 px-2 text-body font-medium truncate" dir="auto">{title}</h2>
            {/* Mail and plain-text files scroll naturally; zoom is for pictures and pages.
                Below sm, zoom and list navigation move to the bottom bar so the title and Close never clip. */}
            <div inert={!hasZoom} className={`hidden sm:flex shrink-0 items-center${hasZoom ? '' : ' invisible'}`}>
              {zoomControls('below')}
            </div>
            {count > 1 && (
              <div className="hidden sm:flex shrink-0 items-center">
                <span className="px-1.5 text-small tabular-nums text-white/60 whitespace-nowrap">
                  {t('viewer.position', { index: index + 1, count })}
                </span>
              </div>
            )}
            {pdf && (
              <StageButton label={t('notes:drawing.fullScreen')} onClick={enterFullScreen}>
                <ArrowsOutSimple />
              </StageButton>
            )}
            {pdf && item.src.startsWith(FILE_REF_PREFIX) && (
              <StageButton
                label={t('pdfEdit.title')}
                onClick={() => {
                  if (session?.aborted) return;
                  const editFn = item.onEdit;
                  const uuid = item.src.slice(FILE_REF_PREFIX.length);
                  const filename = item.name || 'document.pdf';
                  close();
                  if (editFn) {
                    editFn();
                  } else {
                    openPdfEditor({
                      kind: 'edit',
                      uuid,
                      filename,
                      editable: false,
                      load: async () => (await loadAttachmentData(uuid))?.data ?? null,
                    });
                  }
                }}
              >
                <SlidersHorizontal />
              </StageButton>
            )}
            {item.localFile && onSaveNewFile && (
              <StageButton label={t('shell:markdown.saveToNotes')} tip="below-end" disabled={!!saving} onClick={() => void save()}>
                <Lock />
              </StageButton>
            )}
            {canSaveMedia(item) && (
              <StageButton label={t('common:updateToast.download')} disabled={!!saving} onClick={() => void save()}>
                <Download />
              </StageButton>
            )}
            <StageButton label={t('common:actions.close')} tip="below-end" onClick={close}>
              <X size={20} />
            </StageButton>
          </div>
          {progress !== undefined && (
            <div className="flex items-center gap-3 px-4 pb-2 text-small tabular-nums text-white/80">
              <span>{t('attachment.downloadingStatus')} {Math.floor(progress * 100)}%</span>
              {canCancel && <Button action="cancel" className="bg-surface-2" onClick={() => download.current?.abort()} />}
            </div>
          )}
          {failedSave?.src === item.src && (
            <p role="alert" className="px-4 pb-2 text-small text-red-400">{failedSave.text}</p>
          )}
          {failedCopy === item.src && (
            <p className="px-4 pb-2 text-small text-red-400">{t('image.copyFailed')}</p>
          )}
        </div>
      )}
      <div
        data-backdrop=""
        className={`flex-1 min-h-0 flex ${fullScreen ? 'pb-0' : hasPhoneBar ? 'pb-1 sm:pb-[max(1rem,var(--pn-safe-bottom))]' : 'pb-[max(1rem,var(--pn-safe-bottom))]'}`}
      >
        {!fullScreen && (
          <div data-backdrop="" className="hidden sm:flex w-16 shrink-0 items-center justify-center">
            {count > 1 && previous('end', true)}
          </div>
        )}
        {/* Two placements can share a source, but start on their own page or search. */}
        <div key={index} data-backdrop="" className="flex-1 min-w-0 min-h-0">
          {mail ? (
            <Suspense fallback={<Notice text={t('mail.loading')} />}>
              <MailView key={item.src} source={source} />
            </Suspense>
          ) : text ? (
            <Suspense fallback={<Notice text={t('textView.loading')} />}>
              <TextView
                key={item.src}
                source={source}
                rich={richDoc}
                filename={item.name}
                mime={item.mime}
              />
            </Suspense>
          ) : pdf ? (
            <Suspense fallback={<Notice text={t('viewer.pdfLoading')} />}>
              <PdfPages
                key={item.src}
                load={loadPdf}
                localFile={!!item.localFile}
                zoom={zoom}
                onZoom={setZoom}
                maxZoom={MAX_ZOOM}
                fitMax={fullScreen ? Infinity : PDF_FIT_MAX}
                edgeToEdge={fullScreen}
                onSingleTap={fullScreen ? toggleFsChrome : undefined}
                label={title}
              />
            </Suspense>
          ) : (
            <Picture
              key={item.src}
              src={item.src}
              alt={title}
              zoom={zoom}
              onZoom={setZoom}
              onPointerDown={onPointerDown}
              onPointerUp={onPointerUp}
              onPointerCancel={() => { swipe.current = null; }}
            />
          )}
        </div>
        {!fullScreen && (
          <div data-backdrop="" className="hidden sm:flex w-16 shrink-0 items-center justify-center">
            {count > 1 && next('start', true)}
          </div>
        )}
      </div>
      {!mail && !pdf && !text && item.caption && (
        <div
          data-backdrop=""
          className={`shrink-0 px-6 -mt-1 sm:-mt-2 text-center ${hasPhoneBar ? 'pb-1 sm:pb-[max(1rem,var(--pn-safe-bottom))]' : 'pb-[max(1rem,var(--pn-safe-bottom))]'}`}
        >
          <p dir="auto" className="mx-auto max-w-2xl text-small text-white/75 leading-relaxed">
            {item.caption}
          </p>
        </div>
      )}
      {hasPhoneBar && !fullScreen && (
        <div
          data-phone-bar=""
          className={`sm:hidden shrink-0 flex items-center gap-2 px-3 pt-1 pb-[max(0.75rem,var(--pn-safe-bottom))] ${hasZoom && count > 1 ? 'justify-between' : 'justify-center'}`}
        >
          {hasZoom && (
            <div className="shrink-0 flex items-center">
              {zoomControls('above')}
            </div>
          )}
          {count > 1 && (
            <div className="shrink-0 flex items-center">
              {previous('above', false)}
              <span className="px-1.5 text-small tabular-nums text-white/60 whitespace-nowrap">
                {t('viewer.position', { index: index + 1, count })}
              </span>
              {next('above', false)}
            </div>
          )}
        </div>
      )}
    </div>,
    document.body,
  );
}

/** A control on the stage: a square in the bar, or a round arrow in a gutter. */
function StageButton({ label, tip = 'below', edge = false, disabled = false, onClick, children }: {
  label: string;
  tip?: keyof typeof positionClasses;
  edge?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <HoverLabel label={label} position={tip} className="shrink-0">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        className={`flex items-center justify-center text-white/80 hover:text-white transition outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:opacity-30 disabled:pointer-events-none ${
          edge ? 'w-11 h-11 rounded-full bg-white/10 hover:bg-white/20' : 'w-9 h-9 rounded-md hover:bg-white/10'
        }`}
      >
        {children}
      </button>
    </HoverLabel>
  );
}

function Notice({ text }: { text: string }) {
  return (
    <div className="h-full flex items-center justify-center p-6 text-body text-center text-white/70">
      {text}
    </div>
  );
}

/**
 * The picture, fit to the stage and never scaled up on its own, laid out once
 * at its largest zoom and shown through one transform, so a pinch, pan or
 * flick causes no render or layout. A tap beside a small picture closes the viewer.
 */
function Picture({ src, alt, zoom, onZoom, onPointerDown, onPointerUp, onPointerCancel }: {
  src: string;
  alt: string;
  zoom: number;
  onZoom: React.Dispatch<React.SetStateAction<number>>;
  onPointerDown: (e: React.PointerEvent) => void;
  onPointerUp: (e: React.PointerEvent) => void;
  onPointerCancel: () => void;
}) {
  const { t } = useTranslation('media');
  const revision = useMediaRevision();
  const [session] = useState(mediaWipeSignal);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // The read failed, as against a picture that is not there: in own storage they read differently (fig 9).
  const [missLine, setMissLine] = useState<string | null>(null);
  // Bytes that came but do not open: neither a storage that did not answer nor a picture not there.
  const [damaged, setDamaged] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [box, setBox] = useState<Size>({ w: 0, h: 0 });
  const [natural, setNatural] = useState<Size>({ w: 0, h: 0 });
  const loaded = natural.w > 0;
  const measured = loaded && box.w > 0 && box.h > 0;
  const base = measured ? fittedBase(natural, box, MAX_ZOOM) : null;
  const view = useRef<ZoomView>({ zoom: 1, tx: 0, ty: 0 });
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; x: number; y: number } | null>(null);
  // The finger's speed in CSS pixels per millisecond, carried on after it
  // lifts so a flicked picture slides to a stop the way a scroll does.
  const velocity = useRef({ x: 0, y: 0, t: 0 });
  const fling = useRef(0);
  useEffect(() => () => cancelAnimationFrame(fling.current), []);

  /** Clamps the view to the stage and shows it. `animate` eases a button step. */
  const paint = (animate = false) => {
    const img = imgRef.current;
    if (!img || !base) return;
    view.current = clampPan(view.current, box, base, MAX_ZOOM);
    img.style.transition = animate ? 'transform 150ms ease-out' : '';
    img.style.transform = toTransform(view.current, MAX_ZOOM);
  };
  /** Hands a zoom a gesture settled on to the parent. */
  const commit = () => onZoom(view.current.zoom);
  /** A stage pixel from a client pixel. */
  const local = (clientX: number, clientY: number) => {
    const rect = boxRef.current!.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  };

  useEffect(() => {
    if (session.aborted) return;
    let alive = true;
    void readPictureUrl(src).then((u) => {
      if (!alive) return;
      if (u) setUrl(u);
      else {
        setMissLine(ownPictureMiss(false));
        setFailed(true);
      }
    }, (err: unknown) => {
      if (!alive) return;
      if (isBlobDamaged(err)) setDamaged(true);
      else setMissLine(ownPictureMiss(true, err));
      setFailed(true);
    });
    return () => { alive = false; };
  }, [src, revision, session]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el || !loaded) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [loaded]);

  // A new layout size (the first measure, a resize, a rotation) keeps the
  // point at the middle of the view where it was.
  const lastLayout = useRef<{ base: Size; box: Size } | null>(null);
  useLayoutEffect(() => {
    if (!base) return;
    const prev = lastLayout.current;
    if (prev) {
      const v = view.current;
      const k = base.w / prev.base.w;
      view.current = {
        zoom: v.zoom,
        tx: box.w / 2 - (prev.box.w / 2 - v.tx) * k,
        ty: box.h / 2 - (prev.box.h / 2 - v.ty) * k,
      };
    }
    lastLayout.current = { base, box };
    paint();
  }, [base?.w, base?.h, box.w, box.h]); // eslint-disable-line react-hooks/exhaustive-deps

  // The zoom buttons, and the reset when the list moves on, change the zoom
  // from outside; a zoom this component committed itself is already shown.
  useLayoutEffect(() => {
    if (!base || Math.abs(zoom - view.current.zoom) < 0.001) return;
    view.current = zoomAround(view.current, box.w / 2, box.h / 2, zoom);
    paint(true);
  }, [zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  // A trackpad pinch arrives as a wheel event with ctrlKey in Chrome and
  // Firefox, and as gesture events in Safari. Both must be stopped here, or
  // the page zooms. On a touch screen Safari sends gesture events beside the
  // pointer events, so they count only while no finger is down.
  useEffect(() => {
    const el = boxRef.current;
    if (!el || !measured) return;
    let gestureStart = 1;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const p = local(e.clientX, e.clientY);
      view.current = zoomAround(view.current, p.x, p.y, clampZoom(view.current.zoom * wheelZoomFactor(e.deltaY, e.deltaMode)));
      paint();
      commit();
    };
    type GestureEvent = UIEvent & { scale: number; clientX: number; clientY: number };
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      gestureStart = view.current.zoom;
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const g = e as GestureEvent;
      if (fingers.current.size > 0) return;
      const p = local(g.clientX, g.clientY);
      view.current = zoomAround(view.current, p.x, p.y, clampZoom(gestureStart * g.scale));
      paint();
      commit();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart);
    el.addEventListener('gesturechange', onGestureChange);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
    };
  }, [measured, box.w, box.h, base?.w]); // eslint-disable-line react-hooks/exhaustive-deps

  // Two fingers on the picture are a pinch: they never swipe, the zoom
  // follows the distance between them, and the picture follows the point
  // between them. One finger on a zoomed picture pans it.
  const spread = () => {
    const [a, b] = [...fingers.current.values()];
    return { dist: Math.hypot(a!.x - b!.x, a!.y - b!.y), x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 };
  };
  const startFling = () => {
    let { x: vx, y: vy } = velocity.current;
    let last = performance.now();
    const step = (now: number) => {
      const dt = now - last;
      last = now;
      view.current = { ...view.current, tx: view.current.tx + vx * dt, ty: view.current.ty + vy * dt };
      paint();
      const decay = FLING_DECAY ** (dt / 16);
      vx *= decay;
      vy *= decay;
      if (Math.hypot(vx, vy) > 0.02) fling.current = requestAnimationFrame(step);
    };
    fling.current = requestAnimationFrame(step);
  };
  const onFingerDown = (e: React.PointerEvent) => {
    cancelAnimationFrame(fling.current);
    if (e.pointerType === 'mouse') return onPointerDown(e);
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    velocity.current = { x: 0, y: 0, t: e.timeStamp };
    if (fingers.current.size !== 2) return onPointerDown(e);
    onPointerCancel();
    const { dist, x, y } = spread();
    const p = local(x, y);
    pinch.current = { dist, x: p.x, y: p.y };
  };
  const onFingerMove = (e: React.PointerEvent) => {
    const last = fingers.current.get(e.pointerId);
    if (!last) return;
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.current.size === 1 && view.current.zoom > 1) {
      const dx = e.clientX - last.x;
      const dy = e.clientY - last.y;
      view.current = { ...view.current, tx: view.current.tx + dx, ty: view.current.ty + dy };
      paint();
      const v = velocity.current;
      const dt = e.timeStamp - v.t;
      if (dt > 0) {
        // Smoothed, so one uneven sample does not set the speed.
        velocity.current = { x: 0.6 * dx / dt + 0.4 * v.x, y: 0.6 * dy / dt + 0.4 * v.y, t: e.timeStamp };
      }
      return;
    }
    const start = pinch.current;
    if (!start || fingers.current.size !== 2) return;
    const { dist, x, y } = spread();
    const p = local(x, y);
    const moved = { ...view.current, tx: view.current.tx + p.x - start.x, ty: view.current.ty + p.y - start.y };
    view.current = zoomAround(moved, p.x, p.y, clampZoom(view.current.zoom * dist / start.dist));
    pinch.current = { dist, x: p.x, y: p.y };
    paint();
  };
  const onFingerUp = (e: React.PointerEvent, cancelled: boolean) => {
    fingers.current.delete(e.pointerId);
    if (pinch.current) {
      if (fingers.current.size < 2) {
        pinch.current = null;
        commit();
      }
      return;
    }
    // A finger that stopped before it lifted leaves the picture where it is.
    if (!cancelled && view.current.zoom > 1 && fingers.current.size === 0 && e.timeStamp - velocity.current.t < 50) startFling();
    if (cancelled) onPointerCancel();
    else onPointerUp(e);
  };

  return (
    <div
      ref={boxRef}
      data-backdrop=""
      onPointerDown={onFingerDown}
      onPointerMove={onFingerMove}
      onPointerUp={(e) => onFingerUp(e, false)}
      onPointerCancel={(e) => onFingerUp(e, true)}
      // touch-none hands every finger movement here, for the swipe, the pinch
      // and the pan.
      className="relative h-full overflow-hidden select-none touch-none"
    >
      {url ? (
        <img
          ref={imgRef}
          src={url}
          alt={alt}
          onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          // Physical left and top on purpose: the transform is in physical
          // pixels, like the pointer coordinates it follows.
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: base?.w,
            height: base?.h,
            maxWidth: 'none',
            transformOrigin: '0 0',
            visibility: base ? 'visible' : 'hidden',
          }}
          draggable={false}
        />
      ) : (
        <Notice text={failed ? (damaged ? t('attachment.damaged') : missLine ?? t('image.notFound')) : t('image.loading')} />
      )}
    </div>
  );
}
