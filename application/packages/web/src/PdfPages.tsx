/**
 * PDF rendering for the shared viewer and the file card, on pdf.js.
 *
 * This module is the only importer of pdf.js, and every caller reaches it
 * through a dynamic import, so the library is fetched the first time somebody
 * opens a PDF and never on the way to the first render.
 *
 * Three decisions, each measured against what the app ships on:
 * - The LEGACY build. The modern one calls newer built-ins than the WebKit on
 *   our oldest supported iOS and macOS provides.
 * - No WebAssembly. Our content security policy does not allow it, so the
 *   JBIG2 and JPEG 2000 decoders that scanned documents use run from the
 *   JavaScript fallbacks the build copies to `pdfjs/<version>/`
 *   (vite.config.ts, pdfjsDecoders).
 * - Pages are drawn onto canvases, one per page, only while a page is near
 *   the screen. No text or link layer: a PDF is read here, not clicked
 *   through, so nothing inside one can navigate the app.
 *
 * Spec: docs/internal/design/ui-patterns.md (section 98, the picture viewer)
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  GlobalWorkerOptions,
  PDFWorker,
  getDocument,
  version as pdfjsVersion,
  type PDFDocumentProxy,
  type RenderTask,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { cachedPdfCover, cachedPdfStrip, loadPdfCover, loadPdfStrip, type PdfCoverImage } from './EncryptedAttachment';
import { useNearScreen } from './useNearScreen';
import { clampViewerZoom, doubleTapZoom, dragZoomValue, pdfScrollDelta, wheelZoomFactor } from './viewerZoom';

GlobalWorkerOptions.workerSrc = workerUrl;

/**
 * One worker for every document, the viewer's and each cover's. Without it
 * each `getDocument` starts a worker of its own, so a note of many PDFs would
 * run one per file at once. Made on first use, so importing this module starts
 * nothing, and kept for the session: destroying a document leaves a worker it
 * was handed running.
 */
let sharedWorker: PDFWorker | null = null;

function pdfWorker(): PDFWorker {
  sharedWorker ??= new PDFWorker();
  return sharedWorker;
}

/** Where the build puts the image decoders. The version is in the path, so a
 *  new pdf.js never meets a decoder cached from the old one. */
function decoderDir(): string {
  return new URL(`pdfjs/${pdfjsVersion}/`, document.baseURI).href;
}

/**
 * The largest canvas one page may use, in device pixels. iOS refuses a canvas
 * much past this, and a zoomed page on a wide screen would otherwise ask for
 * several times the memory it can show.
 */
const MAX_CANVAS_PIXELS = 16_000_000;

export type PdfLoader = () => Promise<Uint8Array | null>;

type Opened =
  | { status: 'loading' }
  | { status: 'ready'; doc: PDFDocumentProxy }
  | { status: 'password' }
  | { status: 'failed' };

/**
 * Open a document. The bytes are handed to the worker, so pass a copy. One
 * that will not open is closed here, because its caller never receives the
 * task, and a locked PDF would otherwise stay in the shared worker for the
 * session, once for every chip that asks for its cover again.
 */
async function openPdf(bytes: Uint8Array) {
  const task = getDocument({
    data: bytes,
    worker: pdfWorker(),
    useWasm: false,
    wasmUrl: decoderDir(),
  });
  try {
    return { task, doc: await task.promise };
  } catch (err) {
    void task.destroy();
    throw err;
  }
}

function failureStatus(err: unknown): 'password' | 'failed' {
  return err instanceof Error && err.name === 'PasswordException' ? 'password' : 'failed';
}

/** Draw one page onto a canvas at `cssWidth` CSS pixels. When the canvas
 *  already holds a drawn page (a zoom step), render into an offscreen buffer
 *  first and swap on completion so zooming never flashes the page blank. */
function drawPage(
  doc: PDFDocumentProxy,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  cssWidth: number,
  onAspect: (aspect: number) => void,
): { promise: Promise<void>; cancel: () => void } {
  let task: RenderTask | null = null;
  let cancelled = false;
  let buffer: HTMLCanvasElement | null = null;
  const releaseBuffer = () => {
    if (!buffer) return;
    buffer.width = 0;
    buffer.height = 0;
    buffer = null;
  };
  const promise = (async () => {
    const page = await doc.getPage(pageNumber);
    if (cancelled) return;
    const base = page.getViewport({ scale: 1 });
    onAspect(base.height / base.width);
    let scale = (cssWidth * (window.devicePixelRatio || 1)) / base.width;
    const area = base.width * base.height * scale * scale;
    if (area > MAX_CANVAS_PIXELS) scale *= Math.sqrt(MAX_CANVAS_PIXELS / area);
    const viewport = page.getViewport({ scale });
    const nextW = Math.floor(viewport.width);
    const nextH = Math.floor(viewport.height);
    const doubleBuffer = canvas.width > 0 && canvas.height > 0;
    const target = doubleBuffer ? (buffer = document.createElement('canvas')) : canvas;
    target.width = nextW;
    target.height = nextH;
    task = page.render({ canvas: target, viewport });
    await task.promise;
    if (cancelled) {
      releaseBuffer();
      return;
    }
    if (buffer) {
      canvas.width = nextW;
      canvas.height = nextH;
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(buffer, 0, 0);
      releaseBuffer();
    }
  })();
  return {
    promise: promise.catch(() => { releaseBuffer(); }),
    cancel: () => {
      cancelled = true;
      task?.cancel();
      releaseBuffer();
    },
  };
}

/** Delay before redrawing canvases sharply after a continuous zoom gesture pauses. */
const ZOOM_REDRAW_DELAY_MS = 120;

/** Max time between taps for a double-tap or double-tap-drag zoom gesture (#1134). */
const DOUBLE_TAP_MS = 280;
/** Max distance between first and second tap to count as a double-tap. */
const DOUBLE_TAP_DIST_PX = 36;
/** Max finger travel for a touch press to still count as a tap (not a scroll/drag). */
const TAP_SLOP_PX = 12;

type PageAnchor = {
  pageEl: HTMLElement;
  fx: number;
  fy: number;
  targetX: number;
  targetY: number;
};

/** Capture the normalized point under `(clientX, clientY)` on the closest PDF page. */
function capturePageAnchor(pagesEl: HTMLElement, clientX: number, clientY: number): PageAnchor | null {
  const pages = pagesEl.querySelectorAll<HTMLElement>('[data-pdf-page]');
  let best: HTMLElement | null = null;
  let bestRect: DOMRect | null = null;
  let bestDist = Infinity;
  for (const page of pages) {
    const r = page.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const dist = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
    if (dist < bestDist) {
      bestDist = dist;
      best = page;
      bestRect = r;
      if (dist === 0) break;
    }
  }
  if (!best || !bestRect) return null;
  return {
    pageEl: best,
    fx: (clientX - bestRect.left) / bestRect.width,
    fy: (clientY - bestRect.top) / bestRect.height,
    targetX: clientX,
    targetY: clientY,
  };
}

// ── The viewer: every page, drawn as it nears the screen ────────────

export function PdfPages({ load, zoom, onZoom, maxZoom = 3, fitMax = Infinity, edgeToEdge = false, onSingleTap, label }: {
  load: PdfLoader;
  /** 1 fits the page to the pane; larger values scroll sideways. */
  zoom: number;
  /** Called by Ctrl+wheel, trackpad pinch, two-finger touch pinch, or double-tap zoom. */
  onZoom?: (zoom: number) => void;
  /** Upper bound for interactive zoom gestures (matches viewer zoom buttons). */
  maxZoom?: number;
  /** The widest a page draws at zoom 1, in CSS pixels. */
  fitMax?: number;
  /** Full-screen reading mode: drops horizontal margins so pages use every pixel (#1135). */
  edgeToEdge?: boolean;
  /** Called when a clean single tap/click settles without a second tap (toggles full-screen chrome). */
  onSingleTap?: () => void;
  /** The file name, for each page's accessible label. */
  label: string;
}) {
  const { t } = useTranslation('media');
  const scrollRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  // The viewer mounts one of these per file (it is keyed by the file), so the
  // loader is read once; a ref keeps a new closure from reopening the file.
  const loadRef = useRef(load);
  loadRef.current = load;
  const onZoomRef = useRef(onZoom);
  onZoomRef.current = onZoom;
  const onSingleTapRef = useRef(onSingleTap);
  onSingleTapRef.current = onSingleTap;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const pendingAnchorRef = useRef<PageAnchor | null>(null);
  const prevCssWidthRef = useRef(0);
  const [opened, setOpened] = useState<Opened>({ status: 'loading' });
  const [fitWidth, setFitWidth] = useState(0);
  // The first page's shape stands in for every page until each one is drawn,
  // so the scroll height is close to right before anything renders.
  const [firstAspect, setFirstAspect] = useState(Math.SQRT2);

  useEffect(() => {
    let alive = true;
    let destroy: (() => void) | null = null;
    void (async () => {
      try {
        const bytes = await loadRef.current();
        if (!alive) return;
        if (!bytes) { setOpened({ status: 'failed' }); return; }
        const { task, doc } = await openPdf(bytes);
        destroy = () => { void task.destroy(); };
        if (!alive) { destroy(); return; }
        const first = await doc.getPage(1);
        const base = first.getViewport({ scale: 1 });
        if (!alive) return;
        setFirstAspect(base.height / base.width);
        setOpened({ status: 'ready', doc });
      } catch (err) {
        if (alive) setOpened({ status: failureStatus(err) });
      }
    })();
    return () => {
      alive = false;
      destroy?.();
    };
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setFitWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 12px of gutter on each side at fit in normal mode; 0 in full-screen edge-to-edge mode (#1135).
  const baseWidth = Math.max(0, Math.min(fitWidth - (edgeToEdge ? 0 : 24), fitMax));
  const cssWidth = Math.max(0, Math.floor(baseWidth * zoom));
  const baseWidthRef = useRef(baseWidth);
  baseWidthRef.current = baseWidth;
  const cssWidthRef = useRef(cssWidth);
  cssWidthRef.current = cssWidth;

  // Delay crisp canvas redraws briefly while zooming continuously so the GPU
  // scales already-drawn canvases smoothly instead of thrashing pdf.js on
  // every wheel tick. First layout draws immediately.
  const [renderWidth, setRenderWidth] = useState(cssWidth);
  useEffect(() => {
    if (cssWidth <= 0) {
      setRenderWidth(0);
      return;
    }
    if (renderWidth === 0) {
      setRenderWidth(cssWidth);
      return;
    }
    if (renderWidth === cssWidth) return;
    const timer = window.setTimeout(() => setRenderWidth(cssWidth), ZOOM_REDRAW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [cssWidth, renderWidth]);

  // Keep the page point under the pointer/pinch midpoint anchored after zoom
  // resizes the pages, and clear any live pinch preview transform in the same
  // commit frame so there is no visual jump.
  useLayoutEffect(() => {
    const scrollEl = scrollRef.current;
    const pagesEl = pagesRef.current;
    if (pagesEl && pagesEl.style.transform) {
      pagesEl.style.transform = '';
      pagesEl.style.transformOrigin = '';
    }
    const anchor = pendingAnchorRef.current;
    pendingAnchorRef.current = null;
    const prevW = prevCssWidthRef.current;
    prevCssWidthRef.current = cssWidth;
    if (!scrollEl || cssWidth <= 0) return;
    if (anchor && anchor.pageEl.isConnected) {
      const { dx, dy } = pdfScrollDelta(
        anchor.pageEl.getBoundingClientRect(),
        anchor.fx,
        anchor.fy,
        anchor.targetX,
        anchor.targetY,
      );
      scrollEl.scrollLeft += dx;
      scrollEl.scrollTop += dy;
      return;
    }
    // External zoom or container width change (toolbar +/-, full-screen toggle,
    // rotation): stay pinned to the top when already at the top of page 1,
    // otherwise preserve the viewport center.
    if (prevW > 0 && prevW !== cssWidth) {
      const k = cssWidth / prevW;
      const cx = scrollEl.clientWidth / 2;
      const cy = scrollEl.clientHeight / 2;
      const oldCenterX = scrollEl.scrollWidth / 2;
      const nextScrollLeft = oldCenterX + (scrollEl.scrollLeft + cx - oldCenterX) * k - cx;
      const nextScrollTop = scrollEl.scrollTop <= 2 ? 0 : (scrollEl.scrollTop + cy) * k - cy;
      scrollEl.scrollLeft = nextScrollLeft;
      scrollEl.scrollTop = nextScrollTop;
    }
  }, [cssWidth, zoom]);

  // Interactive PDF zoom: Ctrl+wheel (also how Chrome/Firefox send trackpad
  // pinch), Safari gesture events, two-finger touch pinch (#1138), double-tap
  // toggle, and double-tap + drag up/down (#1134).
  useEffect(() => {
    const scrollEl = scrollRef.current;
    if (!scrollEl || opened.status !== 'ready') return;
    let gestureStart = 1;
    let pinch: {
      startZoom: number;
      startDist: number;
      startMid: { x: number; y: number };
      lastMid: { x: number; y: number };
      lastScale: number;
      anchor: PageAnchor | null;
    } | null = null;
    let firstTouch: { id: number; startX: number; startY: number; moved: boolean } | null = null;
    let lastTap: { x: number; y: number; at: number } | null = null;
    let secondTap: {
      id: number;
      startX: number;
      startY: number;
      startZoom: number;
      dragging: boolean;
      lastScale: number;
      anchor: PageAnchor | null;
    } | null = null;
    let singleTapTimer: number | null = null;
    let lastTouchEndAt = 0;

    const clearSingleTap = () => {
      if (singleTapTimer !== null) {
        window.clearTimeout(singleTapTimer);
        singleTapTimer = null;
      }
    };

    const applyZoomAt = (nextZoom: number, clientX: number, clientY: number) => {
      if (!onZoomRef.current) return;
      const clamped = clampViewerZoom(nextZoom, maxZoom);
      if (Math.abs(clamped - zoomRef.current) < 0.0005) return;
      const pagesEl = pagesRef.current;
      if (pagesEl && !pendingAnchorRef.current) {
        pendingAnchorRef.current = capturePageAnchor(pagesEl, clientX, clientY);
      }
      zoomRef.current = clamped;
      onZoomRef.current(clamped);
    };

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey || !onZoomRef.current) return;
      e.preventDefault();
      applyZoomAt(zoomRef.current * wheelZoomFactor(e.deltaY, e.deltaMode), e.clientX, e.clientY);
    };

    type GestureEvent = UIEvent & { scale: number; clientX: number; clientY: number };
    const onGestureStart = (e: Event) => {
      if (!onZoomRef.current) return;
      e.preventDefault();
      gestureStart = zoomRef.current;
    };
    const onGestureChange = (e: Event) => {
      if (!onZoomRef.current) return;
      e.preventDefault();
      if (pinch || secondTap?.dragging) return;
      const g = e as GestureEvent;
      applyZoomAt(gestureStart * g.scale, g.clientX, g.clientY);
    };

    const touchGeometry = (touches: TouchList) => {
      const a = touches[0]!;
      const b = touches[1]!;
      return {
        dist: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY),
        mid: { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 },
      };
    };

    const resetTransform = () => {
      const pagesEl = pagesRef.current;
      if (!pagesEl) return;
      pagesEl.style.willChange = '';
      pagesEl.style.transform = '';
      pagesEl.style.transformOrigin = '';
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        clearSingleTap();
        firstTouch = null;
        lastTap = null;
        if (secondTap) {
          secondTap = null;
          resetTransform();
        }
        if (!onZoomRef.current) return;
        const pagesEl = pagesRef.current;
        if (!pagesEl) return;
        const { dist, mid } = touchGeometry(e.touches);
        if (dist < 1) return;
        e.preventDefault();
        const pagesRect = pagesEl.getBoundingClientRect();
        pagesEl.style.transformOrigin = `${mid.x - pagesRect.left}px ${mid.y - pagesRect.top}px`;
        pagesEl.style.willChange = 'transform';
        pinch = {
          startZoom: zoomRef.current,
          startDist: dist,
          startMid: mid,
          lastMid: mid,
          lastScale: 1,
          anchor: capturePageAnchor(pagesEl, mid.x, mid.y),
        };
        return;
      }
      if (e.touches.length !== 1 || pinch) return;
      const touch = e.touches[0]!;
      const now = Date.now();
      if (
        onZoomRef.current
        && lastTap
        && now - lastTap.at <= DOUBLE_TAP_MS
        && Math.hypot(touch.clientX - lastTap.x, touch.clientY - lastTap.y) <= DOUBLE_TAP_DIST_PX
      ) {
        clearSingleTap();
        lastTap = null;
        firstTouch = null;
        const pagesEl = pagesRef.current;
        secondTap = {
          id: touch.identifier,
          startX: touch.clientX,
          startY: touch.clientY,
          startZoom: zoomRef.current,
          dragging: false,
          lastScale: 1,
          anchor: pagesEl ? capturePageAnchor(pagesEl, touch.clientX, touch.clientY) : null,
        };
        return;
      }
      firstTouch = { id: touch.identifier, startX: touch.clientX, startY: touch.clientY, moved: false };
    };

    const onTouchMove = (e: TouchEvent) => {
      if (pinch && e.touches.length === 2) {
        const pagesEl = pagesRef.current;
        if (!pagesEl) return;
        e.preventDefault();
        const { dist, mid } = touchGeometry(e.touches);
        const targetZoom = clampViewerZoom(pinch.startZoom * (dist / pinch.startDist), maxZoom);
        const scale = targetZoom / pinch.startZoom;
        const tx = mid.x - pinch.startMid.x;
        const ty = mid.y - pinch.startMid.y;
        pagesEl.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`;
        pinch.lastMid = mid;
        pinch.lastScale = scale;
        return;
      }
      if (secondTap && e.touches.length === 1) {
        const touch = e.touches[0]!;
        if (touch.identifier !== secondTap.id) return;
        // Stop native scrolling immediately on the second tap so double-tap +
        // vertical swipe smoothly zooms on both iOS WebKit and Android Chrome.
        e.preventDefault();
        const dy = touch.clientY - secondTap.startY;
        const dx = touch.clientX - secondTap.startX;
        const pagesEl = pagesRef.current;
        if (!secondTap.dragging && Math.hypot(dx, dy) > TAP_SLOP_PX) {
          secondTap.dragging = true;
          if (pagesEl) {
            const pagesRect = pagesEl.getBoundingClientRect();
            pagesEl.style.transformOrigin = `${secondTap.startX - pagesRect.left}px ${secondTap.startY - pagesRect.top}px`;
            pagesEl.style.willChange = 'transform';
          }
        }
        if (secondTap.dragging && pagesEl) {
          const targetZoom = dragZoomValue(secondTap.startZoom, dy, maxZoom);
          const scale = targetZoom / secondTap.startZoom;
          pagesEl.style.transform = `scale(${scale})`;
          secondTap.lastScale = scale;
        }
        return;
      }
      if (firstTouch && e.touches.length === 1) {
        const touch = e.touches[0]!;
        if (touch.identifier === firstTouch.id
          && Math.hypot(touch.clientX - firstTouch.startX, touch.clientY - firstTouch.startY) > TAP_SLOP_PX) {
          firstTouch.moved = true;
        }
      }
    };

    const finishTouch = (e: TouchEvent) => {
      lastTouchEndAt = Date.now();
      const cancelled = e.type === 'touchcancel';
      if (pinch) {
        if (e.touches.length >= 2) return;
        const active = pinch;
        pinch = null;
        const pagesEl = pagesRef.current;
        if (pagesEl) pagesEl.style.willChange = '';
        const finalZoom = clampViewerZoom(active.startZoom * active.lastScale, maxZoom);
        const nextCssW = Math.max(0, Math.floor(baseWidthRef.current * finalZoom));
        if (cancelled || !onZoomRef.current || (Math.abs(finalZoom - active.startZoom) < 0.001 && nextCssW === cssWidthRef.current)) {
          resetTransform();
          return;
        }
        pendingAnchorRef.current = active.anchor
          ? { ...active.anchor, targetX: active.lastMid.x, targetY: active.lastMid.y }
          : null;
        zoomRef.current = finalZoom;
        onZoomRef.current(finalZoom);
        return;
      }
      if (secondTap && e.touches.length === 0) {
        const active = secondTap;
        secondTap = null;
        const pagesEl = pagesRef.current;
        if (pagesEl) pagesEl.style.willChange = '';
        if (cancelled || !onZoomRef.current) {
          resetTransform();
          return;
        }
        if (active.dragging) {
          const finalZoom = clampViewerZoom(active.startZoom * active.lastScale, maxZoom);
          const nextCssW = Math.max(0, Math.floor(baseWidthRef.current * finalZoom));
          if (Math.abs(finalZoom - active.startZoom) < 0.001 && nextCssW === cssWidthRef.current) {
            resetTransform();
            return;
          }
          pendingAnchorRef.current = active.anchor;
          zoomRef.current = finalZoom;
          onZoomRef.current(finalZoom);
          return;
        }
        // Clean double-tap without drag: toggle 1x <-> 2x at the tapped spot.
        const nextZoom = doubleTapZoom(active.startZoom, maxZoom);
        if (Math.abs(nextZoom - active.startZoom) < 0.001) return;
        pendingAnchorRef.current = active.anchor;
        zoomRef.current = nextZoom;
        onZoomRef.current(nextZoom);
        return;
      }
      if (firstTouch && e.touches.length === 0) {
        const active = firstTouch;
        firstTouch = null;
        if (cancelled || active.moved) {
          lastTap = null;
          return;
        }
        lastTap = { x: active.startX, y: active.startY, at: Date.now() };
        if (onSingleTapRef.current) {
          clearSingleTap();
          singleTapTimer = window.setTimeout(() => {
            singleTapTimer = null;
            onSingleTapRef.current?.();
          }, DOUBLE_TAP_MS);
        }
      }
    };

    // Desktop mouse single-click (full-screen chrome toggle) and double-click (1x <-> 2x).
    const onMouseClick = (e: MouseEvent) => {
      if (Date.now() - lastTouchEndAt < 500) return;
      if (!onSingleTapRef.current) return;
      if (e.detail === 1) {
        clearSingleTap();
        singleTapTimer = window.setTimeout(() => {
          singleTapTimer = null;
          onSingleTapRef.current?.();
        }, DOUBLE_TAP_MS);
      } else {
        clearSingleTap();
      }
    };

    const onDblClick = (e: MouseEvent) => {
      if (Date.now() - lastTouchEndAt < 500) return;
      clearSingleTap();
      if (!onZoomRef.current) return;
      applyZoomAt(doubleTapZoom(zoomRef.current, maxZoom), e.clientX, e.clientY);
    };

    scrollEl.addEventListener('wheel', onWheel, { passive: false });
    scrollEl.addEventListener('gesturestart', onGestureStart);
    scrollEl.addEventListener('gesturechange', onGestureChange);
    scrollEl.addEventListener('touchstart', onTouchStart, { passive: false });
    scrollEl.addEventListener('touchmove', onTouchMove, { passive: false });
    scrollEl.addEventListener('touchend', finishTouch);
    scrollEl.addEventListener('touchcancel', finishTouch);
    scrollEl.addEventListener('click', onMouseClick);
    scrollEl.addEventListener('dblclick', onDblClick);
    return () => {
      clearSingleTap();
      scrollEl.removeEventListener('wheel', onWheel);
      scrollEl.removeEventListener('gesturestart', onGestureStart);
      scrollEl.removeEventListener('gesturechange', onGestureChange);
      scrollEl.removeEventListener('touchstart', onTouchStart);
      scrollEl.removeEventListener('touchmove', onTouchMove);
      scrollEl.removeEventListener('touchend', finishTouch);
      scrollEl.removeEventListener('touchcancel', finishTouch);
      scrollEl.removeEventListener('click', onMouseClick);
      scrollEl.removeEventListener('dblclick', onDblClick);
    };
  }, [opened.status, maxZoom]);

  const [currentPage, setCurrentPage] = useState(1);

  // Track which page sits closest to the middle of the scroll viewport so
  // multi-page PDFs always show their own page position (SE-23).
  useEffect(() => {
    setCurrentPage(1);
    const el = scrollRef.current;
    if (!el || opened.status !== 'ready' || opened.doc.numPages <= 1) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const mid = el.scrollTop + el.clientHeight * 0.4;
      const nodes = el.querySelectorAll<HTMLElement>('[data-pdf-page]');
      let best = 1;
      for (const node of nodes) {
        if (node.offsetTop <= mid) best = Number(node.dataset.pdfPage) || best;
        else break;
      }
      setCurrentPage(best);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [opened]);

  // No background of its own: the pages sit on the viewer's dark stage.
  // touch-pan-x touch-pan-y keeps native 1-finger scrolling while letting our
  // pinch and double-tap-drag listeners handle zoom without fighting the browser.
  return (
    <div ref={scrollRef} className="relative h-full overflow-auto touch-pan-x touch-pan-y">
      {opened.status === 'ready' ? (
        <div ref={pagesRef} className={`flex flex-col items-center w-max min-w-full ${edgeToEdge ? 'gap-2 px-0 pt-[var(--pn-safe-top)] pb-[var(--pn-safe-bottom)]' : 'gap-3 p-3 pb-12'}`}>
          {Array.from({ length: opened.doc.numPages }, (_, i) => (
            <PdfPage
              key={i}
              doc={opened.doc}
              pageNumber={i + 1}
              cssWidth={cssWidth}
              renderWidth={renderWidth}
              initialAspect={firstAspect}
              root={scrollRef}
              label={t('viewer.pageLabel', { name: label, page: i + 1, count: opened.doc.numPages })}
            />
          ))}
        </div>
      ) : (
        <div className="h-full flex items-center justify-center p-6 text-body text-white/70 text-center">
          {opened.status === 'loading'
            ? t('viewer.pdfLoading')
            : opened.status === 'password'
              ? t('viewer.pdfPassword')
              : t('viewer.pdfFailed')}
        </div>
      )}
      {opened.status === 'ready' && opened.doc.numPages > 1 && (
        <div
          aria-live="polite"
          className="pointer-events-none sticky bottom-3 mx-auto w-fit rounded-full bg-black/70 px-3 py-1 text-small font-medium tabular-nums text-white/90 shadow-sm backdrop-blur-sm"
        >
          {t('viewer.pageOf', { page: currentPage, count: opened.doc.numPages })}
        </div>
      )}
    </div>
  );
}

function PdfPage({ doc, pageNumber, cssWidth, renderWidth, initialAspect, root, label }: {
  doc: PDFDocumentProxy;
  pageNumber: number;
  cssWidth: number;
  renderWidth: number;
  initialAspect: number;
  root: React.RefObject<HTMLDivElement | null>;
  label: string;
}) {
  const holderRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [aspect, setAspect] = useState(initialAspect);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const el = holderRef.current;
    if (!el) return;
    // A screen's height of margin above and below: drawn just before it is
    // seen, and let go once it is a screen away.
    const io = new IntersectionObserver(
      (entries) => setNear(entries.some((e) => e.isIntersecting)),
      { root: root.current, rootMargin: '100% 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!near || renderWidth <= 0) {
      // Width 0 releases the backing store; an off-screen page costs nothing.
      canvas.width = 0;
      canvas.height = 0;
      return;
    }
    const draw = drawPage(doc, pageNumber, canvas, renderWidth, setAspect);
    return () => draw.cancel();
  }, [doc, pageNumber, renderWidth, near]);

  return (
    <div
      ref={holderRef}
      data-pdf-page={pageNumber}
      className="shrink-0 bg-white shadow-sm"
      style={{ width: cssWidth || undefined, aspectRatio: `1 / ${aspect}` }}
    >
      <canvas ref={canvasRef} role="img" aria-label={label} className="block w-full h-full" />
    </div>
  );
}

// ── The first page as a picture: the file card, the chip and Files ─────

/** Pixel width the cover is drawn at: sharp on a phone at 2x and on a
 *  desktop note column at 1x, and a fraction of a full page's memory. */
const COVER_WIDTH_PX = 900;

/**
 * A page read for Text in pictures: its text layer, or the page as a PNG.
 * `total` is the pages this run reads, `pages` the file's own count.
 */
export type PdfPageForOcr = { page: number; total: number; pages: number; text: string | null; png: ArrayBuffer | null };

/** A scanned page is drawn at this many pixels per PDF point (about 150 dpi) before OCR. */
const OCR_SCALE = 2;

/**
 * Pages one run reads: a scanned page is an OCR run of seconds and a drawn
 * page's memory, so a long file stops here and the sheet names the pages
 * read (beta #240 item 12).
 * Spec: docs/internal/plans/plugins.md (section 6.4)
 */
export const OCR_MAX_PAGES = 50;

/**
 * Fewer visible characters than this in a page's text layer is a scan with
 * a stamp, a page number or a fax header on it: the page is read as a
 * picture (beta #240 item 11).
 * Spec: docs/internal/plans/plugins.md (section 6.4)
 */
const OCR_SPARSE_TEXT = 50;

/** The longest side of a page drawn for OCR: a browser refuses a canvas side far past this, area cap or not. */
const OCR_MAX_SIDE = 8192;

/**
 * Each page of a PDF for Text in pictures, up to `OCR_MAX_PAGES`: a page
 * with a text layer gives its text and needs no OCR; a page without one, or
 * with a nearly empty one, is drawn and handed over as a PNG. Each page is
 * let go once read, so a long scan does not hold every page drawn.
 * Spec: docs/internal/plans/plugins.md (section 6.4)
 */
export async function* readPdfForOcr(bytes: Uint8Array): AsyncGenerator<PdfPageForOcr> {
  const { task, doc } = await openPdf(bytes);
  const pages = doc.numPages;
  const total = Math.min(pages, OCR_MAX_PAGES);
  try {
    for (let n = 1; n <= total; n++) {
      const page = await doc.getPage(n);
      try {
        const content = await page.getTextContent();
        const text = content.items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : ' ') : '')).join('').replace(/[ \t]+\n/g, '\n').trim();
        if (text.replace(/\s/g, '').length >= OCR_SPARSE_TEXT) {
          yield { page: n, total, pages, text, png: null };
          continue;
        }
        const base = page.getViewport({ scale: 1 });
        let scale = OCR_SCALE;
        const area = base.width * base.height * scale * scale;
        if (area > MAX_CANVAS_PIXELS) scale *= Math.sqrt(MAX_CANVAS_PIXELS / area);
        const side = Math.max(base.width, base.height) * scale;
        if (side > OCR_MAX_SIDE) scale *= OCR_MAX_SIDE / side;
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        await page.render({ canvas, viewport }).promise;
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
        // The canvas's pixels go now, not when the collector gets to them.
        canvas.width = 0;
        canvas.height = 0;
        const png = blob ? await blob.arrayBuffer() : null;
        // A page that would not draw keeps what its text layer had.
        yield { page: n, total, pages, text: png || !text ? null : text, png };
      } finally {
        // pdf.js keeps a drawn page's operators and pictures until this.
        page.cleanup();
      }
    }
  } finally {
    void task.destroy();
  }
}

/** Pixel width of the strip's further pages: sharp at 2x in a 220 px tall
 *  strip, where a page is about 155 px wide. */
const STRIP_WIDTH_PX = 360;

/** Pixel width of a thumbnail in the Edit PDF page grid. */
const EDIT_THUMB_WIDTH_PX = 260;

/**
 * Render thumbnails for every page of a PDF sequentially using the shared
 * CSP-safe pdf.js worker. Calls `onThumb` as each page finishes so the grid
 * fills progressively. Caller owns revoking the object URLs.
 */
export async function renderPdfThumbnails(
  bytes: Uint8Array,
  onThumb: (pageIndex: number, url: string, aspect: number) => void,
  signal?: AbortSignal,
): Promise<{ pageCount: number }> {
  const { task, doc } = await openPdf(new Uint8Array(bytes));
  const pageCount = doc.numPages;
  try {
    for (let n = 1; n <= pageCount; n++) {
      if (signal?.aborted) break;
      const page = await doc.getPage(n);
      try {
        const base = page.getViewport({ scale: 1 });
        const aspect = base.height / base.width;
        const viewport = page.getViewport({ scale: EDIT_THUMB_WIDTH_PX / base.width });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        await page.render({ canvas, viewport }).promise;
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
        canvas.width = 0;
        canvas.height = 0;
        if (signal?.aborted) break;
        if (blob) onThumb(n - 1, URL.createObjectURL(blob), aspect);
      } finally {
        page.cleanup();
      }
    }
    return { pageCount };
  } finally {
    void task.destroy();
  }
}

export type RenderedPdfBlob = {
  pageNumber: number;
  blob: Blob;
  /** Logical page width in PDF points at scale 1. */
  widthPt: number;
  /** Logical page height in PDF points at scale 1. */
  heightPt: number;
};

/**
 * Render specific 1-based pages of a PDF to image blobs (for PDF compression
 * and PDF-to-images export). Caps canvas area at MAX_CANVAS_PIXELS and cleans
 * up every page immediately so mobile WebKit stays within memory limits.
 */
export async function renderPdfPagesToBlobs(
  bytes: Uint8Array,
  pageNumbers: readonly number[],
  opts: { scale: number; mime: 'image/jpeg' | 'image/png'; quality?: number },
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<RenderedPdfBlob[]> {
  const { task, doc } = await openPdf(new Uint8Array(bytes));
  const out: RenderedPdfBlob[] = [];
  const total = pageNumbers.length;
  try {
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const n = pageNumbers[i]!;
      const page = await doc.getPage(n);
      try {
        const base = page.getViewport({ scale: 1 });
        let scale = opts.scale;
        const area = base.width * base.height * scale * scale;
        if (area > MAX_CANVAS_PIXELS) scale *= Math.sqrt(MAX_CANVAS_PIXELS / area);
        const side = Math.max(base.width, base.height) * scale;
        if (side > OCR_MAX_SIDE) scale *= OCR_MAX_SIDE / side;
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        await page.render({ canvas, viewport }).promise;
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, opts.mime, opts.mime === 'image/jpeg' ? opts.quality : undefined),
        );
        canvas.width = 0;
        canvas.height = 0;
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        if (!blob) throw new Error(`Failed to render page ${n}.`);
        out.push({ pageNumber: n, blob, widthPt: base.width, heightPt: base.height });
        onProgress?.(i + 1, total);
      } finally {
        page.cleanup();
      }
    }
    return out;
  } finally {
    void task.destroy();
  }
}

/** One page as a PNG object URL, drawn `width` pixels wide. */
async function drawPagePng(doc: Awaited<ReturnType<typeof openPdf>>['doc'], n: number, width: number): Promise<string> {
  const page = await doc.getPage(n);
  try {
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: width / base.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    await page.render({ canvas, viewport }).promise;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    canvas.width = 0;
    canvas.height = 0;
    if (!blob) throw new Error('cover');
    return URL.createObjectURL(blob);
  } finally {
    page.cleanup();
  }
}

/** The first page as a PNG, with the page count. One per file per session:
 *  the cache lives beside the attachment URLs (`loadPdfCover`). */
export async function drawCover(bytes: Uint8Array): Promise<PdfCoverImage> {
  const { task, doc } = await openPdf(bytes);
  try {
    return { url: await drawPagePng(doc, 1, COVER_WIDTH_PX), pages: doc.numPages };
  } finally {
    void task.destroy();
  }
}

/** Pages 2 to `last` as small PNGs, for the file card's strip
 *  (`loadPdfStrip`). A page that will not draw ends the strip there. */
export async function drawStrip(bytes: Uint8Array, last: number): Promise<string[]> {
  const { task, doc } = await openPdf(bytes);
  const urls: string[] = [];
  try {
    for (let n = 2; n <= Math.min(last, doc.numPages); n++) {
      try {
        urls.push(await drawPagePng(doc, n, STRIP_WIDTH_PX));
      } catch {
        break;
      }
    }
    return urls;
  } finally {
    void task.destroy();
  }
}

export function PdfCover({ uuid, name }: { uuid: string; name: string }) {
  const { t } = useTranslation('media');
  const [cover, setCover] = useState<PdfCoverImage | null>(() => cachedPdfCover(uuid));
  const [failed, setFailed] = useState<'password' | 'failed' | null>(null);
  // Read and drawn once the card comes near the screen, like the chip's tile:
  // a card further down a long note may never be looked at.
  const placeholderRef = useRef<HTMLSpanElement>(null);
  const near = useNearScreen(placeholderRef, !cover && !failed);

  useEffect(() => {
    if (!near) return;
    // Another reader (the chip's tile, a Files tile) may have drawn it
    // since this mounted: take it, or the card waits forever.
    const drawn = cachedPdfCover(uuid);
    if (drawn) {
      setCover(drawn);
      return;
    }
    let alive = true;
    loadPdfCover(uuid).then(
      (drawn) => { if (alive) setCover(drawn); },
      (err: unknown) => { if (alive) setFailed(failureStatus(err)); },
    );
    return () => { alive = false; };
  }, [near, uuid]);

  // Spans, because the file card renders this inside a button.
  if (failed) {
    return (
      <span className="block px-4 py-8 text-body text-center text-pn-muted">
        {failed === 'password' ? t('viewer.pdfPassword') : t('viewer.pdfFailed')}
      </span>
    );
  }
  if (!cover) {
    return (
      <span ref={placeholderRef} className="block px-4 py-16 text-body text-center text-pn-muted">
        {t('viewer.pdfLoading')}
      </span>
    );
  }
  return cover.pages > 1 ? <PdfStrip uuid={uuid} name={name} cover={cover} /> : (
    // One page: the top of it at the card's full width, cut off at a fixed
    // height with a fade, so the heading reads and the card has no empty
    // sides (owner, 2026-11-20).
    <span className="relative block max-h-[260px] overflow-hidden px-3 pt-3">
      <img
        src={cover.url}
        alt={name}
        draggable={false}
        className="block w-full !my-0 bg-white shadow-sm"
      />
      <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-b from-transparent to-surface-1" />
    </span>
  );
}

/** How many pages the strip shows: two on a narrow card, three from 30rem. */
const STRIP_PAGES_WIDE = 3;

/**
 * Several pages: the first ones side by side, sharing the width (each up to
 * 220 px), so a card has no empty sides until it is very wide. The last page
 * shown carries "+N" for the pages after it; the page count itself is on
 * the meta line under the card.
 */
function PdfStrip({ uuid, name, cover }: { uuid: string; name: string; cover: PdfCoverImage }) {
  const [rest, setRest] = useState<string[]>(() => cachedPdfStrip(uuid) ?? []);
  useEffect(() => {
    if (cachedPdfStrip(uuid)) return;
    let alive = true;
    loadPdfStrip(uuid, STRIP_PAGES_WIDE).then((urls) => { if (alive) setRest(urls); }, () => {});
    return () => { alive = false; };
  }, [uuid]);
  const pages = [cover.url, ...rest];
  const more = (shown: number) => cover.pages - shown;
  const badge = 'absolute bottom-2 end-2 rounded-md bg-black/60 text-white text-meta font-medium px-1.5 py-0.5';
  return (
    <span className="flex justify-center items-start gap-2.5 p-3">
      {pages.map((url, i) => (
        <span key={url} className={`relative min-w-0 flex-1 max-w-[220px] ${i >= 2 ? 'hidden @[30rem]/chip:block' : 'block'}`}>
          <img src={url} alt={i === 0 ? name : ''} draggable={false} className="block w-full h-auto !my-0 bg-white shadow-sm" />
          {/* "+N" on the last page shown: page 2 on a narrow card, page 3 on a wide one. */}
          {i === 1 && more(2) > 0 && (
            <span aria-hidden="true" className={`${badge} ${pages.length > 2 ? '@[30rem]/chip:hidden' : ''}`}>+{more(2)}</span>
          )}
          {i === 2 && more(3) > 0 && (
            <span aria-hidden="true" className={badge}>+{more(3)}</span>
          )}
        </span>
      ))}
    </span>
  );
}
