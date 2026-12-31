/**
 * The geometry of a zoomed picture in the viewer. The picture is laid out once
 * at its largest size and shown through one transform, so a pinch frame changes
 * no layout and no scroll position (iOS shows those a frame late).
 */

/** Where the picture sits: its zoom, and the stage pixel of its top left corner. */
export type ZoomView = { zoom: number; tx: number; ty: number };
export type Size = { w: number; h: number };

/**
 * The layout size: the picture fitted to the stage, never scaled up, times
 * the largest zoom. Every zoom then scales it down, so it stays sharp.
 */
export function fittedBase(natural: Size, box: Size, maxZoom: number): Size {
  const fit = Math.min(1, box.w / natural.w, box.h / natural.h);
  return { w: natural.w * fit * maxZoom, h: natural.h * fit * maxZoom };
}

/** Zooms to `zoom`, keeping the picture point under stage pixel (px, py) still. */
export function zoomAround(v: ZoomView, px: number, py: number, zoom: number): ZoomView {
  const k = zoom / v.zoom;
  return { zoom, tx: px - (px - v.tx) * k, ty: py - (py - v.ty) * k };
}

/** Centers an axis the picture does not fill, and keeps every edge of one it overflows reachable. */
export function clampPan(v: ZoomView, box: Size, base: Size, maxZoom: number): ZoomView {
  const s = v.zoom / maxZoom;
  const w = base.w * s;
  const h = base.h * s;
  return {
    zoom: v.zoom,
    tx: w <= box.w ? (box.w - w) / 2 : Math.min(0, Math.max(box.w - w, v.tx)),
    ty: h <= box.h ? (box.h - h) / 2 : Math.min(0, Math.max(box.h - h, v.ty)),
  };
}

export function toTransform(v: ZoomView, maxZoom: number): string {
  return `translate3d(${v.tx}px, ${v.ty}px, 0) scale(${v.zoom / maxZoom})`;
}

/** Clamp a viewer zoom value between fitted (1x) and `maxZoom`. */
export function clampViewerZoom(zoom: number, maxZoom: number): number {
  return Math.min(maxZoom, Math.max(1, zoom));
}

/** Zoom target for a double-tap / double-click on a fitted page. */
export const DOUBLE_TAP_ZOOM = 2;

/**
 * Next zoom level for a double-tap gesture: zooms in to `DOUBLE_TAP_ZOOM`
 * (clamped to `maxZoom`) from fitted size, or resets back to 1x when already
 * zoomed in.
 */
export function doubleTapZoom(currentZoom: number, maxZoom: number): number {
  return currentZoom > 1.05 ? 1 : clampViewerZoom(DOUBLE_TAP_ZOOM, maxZoom);
}

/**
 * Vertical pixels of drag for an e-fold (~2.72x) zoom change during
 * double-tap + swipe up/down. Dragging down zooms in, up zooms out.
 */
const DRAG_ZOOM_PX = 160;

export function dragZoomValue(startZoom: number, deltaY: number, maxZoom: number): number {
  return clampViewerZoom(startZoom * Math.exp(deltaY / DRAG_ZOOM_PX), maxZoom);
}

/**
 * Multiplier for one `Ctrl + wheel` (or trackpad pinch) event.
 * Normalizes line/page wheel modes (e.g. Firefox mouse wheel on Linux/Windows)
 * and caps a single discrete mouse notch so 1x -> 3x takes ~3 notches instead
 * of jumping straight to max zoom on one click.
 */
export function wheelZoomFactor(deltaY: number, deltaMode = 0): number {
  const px = deltaMode === 1 ? deltaY * 24 : deltaMode === 2 ? deltaY * 100 : deltaY;
  const clamped = Math.max(-80, Math.min(80, px));
  return Math.exp(-clamped / 180);
}

/** PDF pages stay in vertical order even when their canvases are idle.
 * Measuring only the search path keeps a scroll near the last page cheap. */
export function nearestPdfPage(y: number, count: number, bounds: (index: number) => DOMRect) {
  let lo = 0;
  let hi = count - 1;
  let best: { index: number; rect: DOMRect } | null = null;
  let distance = Infinity;
  while (lo <= hi) {
    const index = (lo + hi) >>> 1;
    const rect = bounds(index);
    if (rect.width <= 0 || rect.height <= 0) return null;
    const gap = Math.max(rect.top - y, y - rect.bottom, 0);
    if (gap < distance) {
      distance = gap;
      best = { index, rect };
      if (gap === 0) break;
    }
    if (y < rect.top) hi = index - 1;
    else lo = index + 1;
  }
  return best;
}

/**
 * Scroll adjustment needed after a PDF page resizes so the normalized point
 * `(fx, fy)` on that page lands back at viewport coordinates `(targetX, targetY)`.
 */
export function pdfScrollDelta(
  pageRect: { left: number; top: number; width: number; height: number },
  fx: number,
  fy: number,
  targetX: number,
  targetY: number,
): { dx: number; dy: number } {
  return {
    dx: pageRect.left + fx * pageRect.width - targetX,
    dy: pageRect.top + fy * pageRect.height - targetY,
  };
}
