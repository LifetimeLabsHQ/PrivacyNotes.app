/**
 * On-page capture-first screenshot crop overlay (`/crop.js`), injected into
 * frame 0 AFTER the background has already taken `captureVisibleTab`. Dims the
 * viewport, lets the user drag a rectangle or keep the whole view, and reports
 * only the CSS-pixel coordinates back to the background.
 */
import { browser } from 'wxt/browser';
import type { CropCancelMessage, CropDoneMessage, CropLabels, CropRect, OverlayScript } from '../src/clipStudioWire';
import { mountOverlay, type OverlayHost } from '../src/overlayHost';

const CSS = `
:host { all: initial; }
.dim { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.45); cursor: crosshair; touch-action: none; user-select: none; }
.dim.has-cut { background: transparent; }
.cut { position: fixed; inset-block-start: 0; inset-inline-start: 0; box-sizing: border-box; outline: 2px solid #fff; box-shadow: 0 0 0 1px #2563eb, 0 0 0 9999px rgba(15, 23, 42, 0.45); background: transparent; pointer-events: none; }
.bar { position: fixed; inset-block-start: 16px; inset-inline: 0; margin-inline: auto; width: max-content; display: flex; gap: 8px; align-items: center; padding: 8px 10px; border-radius: 10px; background: #111827; color: #f9fafb; font: 13px/1.4 system-ui, sans-serif; user-select: none; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.3); max-width: 90vw; }
.bar button { font: inherit; border: 0; border-radius: 6px; padding: 4px 10px; cursor: pointer; }
.whole { background: #2563eb; color: #fff; font-weight: 600; }
.stop { background: #374151; color: #f9fafb; }
`;

const MIN_EDGE = 4;
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

export default defineUnlistedScript(() => {
  const scope = globalThis as { __pnCrop?: OverlayScript<CropLabels> };
  if (scope.__pnCrop) return;
  let overlay: OverlayHost | null = null;
  let runId = '';
  let from: { x: number; y: number } | null = null;
  let cut: HTMLElement | null = null;
  let dimEl: HTMLElement | null = null;
  let rect: CropRect | null = null;

  const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });

  function send(message: CropDoneMessage | CropCancelMessage): void {
    try {
      void browser.runtime.sendMessage(message).catch(() => undefined);
    } catch {
      // Extension reloaded while crop overlay was open.
    }
  }

  function done(chosen: CropRect): void {
    if (!overlay) return;
    const id = runId;
    stop();
    send({ type: 'cropDone', runId: id, rect: chosen, dpr: window.devicePixelRatio || 1, viewport: viewport() });
  }

  function cancel(): void {
    if (!overlay) return;
    const id = runId;
    stop();
    send({ type: 'cropCancel', runId: id });
  }

  function paint(): void {
    if (!cut) return;
    cut.style.display = rect ? 'block' : 'none';
    dimEl?.classList.toggle('has-cut', Boolean(rect));
    if (!rect) return;
    cut.style.width = `${rect.width}px`;
    cut.style.height = `${rect.height}px`;
    cut.style.transform = `translate(${rect.x}px, ${rect.y}px)`;
  }

  function onDown(e: PointerEvent): void {
    if (!e.isTrusted || e.button !== 0) return;
    e.preventDefault();
    try {
      (e.currentTarget as Element | null)?.setPointerCapture?.(e.pointerId);
    } catch {
      // Pointer ended before capture.
    }
    from = { x: e.clientX, y: e.clientY };
    rect = null;
    paint();
  }

  function onMove(e: PointerEvent): void {
    if (!e.isTrusted || !from) return;
    rect = {
      x: Math.min(from.x, e.clientX),
      y: Math.min(from.y, e.clientY),
      width: Math.abs(e.clientX - from.x),
      height: Math.abs(e.clientY - from.y),
    };
    paint();
  }

  function onUp(e: PointerEvent): void {
    if (!e.isTrusted || !from) return;
    onMove(e);
    from = null;
    if (rect && rect.width >= MIN_EDGE && rect.height >= MIN_EDGE) done(rect);
    else {
      rect = null;
      paint();
    }
  }

  function onCancelDrag(): void {
    from = null;
    rect = null;
    paint();
  }

  function onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      if (!e.isTrusted) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      cancel();
    } else if (SCROLL_KEYS.has(e.key) && !(e.key === ' ' && overlay && e.composedPath().includes(overlay.host))) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }

  const hold = (e: Event) => e.preventDefault();
  const onScroll = (e: Event) => {
    const at = e.target;
    if (!(at instanceof Element) || at === document.documentElement || at === document.body) cancel();
  };
  const onLeave = () => cancel();

  function stop(): void {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('wheel', hold, true);
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('pagehide', onLeave, true);
    overlay?.remove();
    overlay = null;
    cut = null;
    dimEl = null;
    from = null;
    rect = null;
    runId = '';
  }

  function start(id: string, labels: CropLabels): void {
    stop();
    runId = id;
    overlay = mountOverlay(CSS, false);
    const dim = document.createElement('div');
    dim.className = 'dim';
    dimEl = dim;
    dim.addEventListener('pointerdown', onDown);
    dim.addEventListener('pointermove', onMove);
    dim.addEventListener('pointerup', onUp);
    dim.addEventListener('pointercancel', onCancelDrag);
    cut = document.createElement('div');
    cut.className = 'cut';
    const bar = document.createElement('div');
    bar.className = 'bar';
    bar.dir = labels.dir;
    bar.setAttribute('role', 'toolbar');
    const hint = document.createElement('span');
    hint.dir = 'auto';
    hint.textContent = labels.hint;
    const whole = document.createElement('button');
    whole.type = 'button';
    whole.className = 'whole';
    whole.textContent = labels.whole;
    whole.addEventListener('click', (e) => {
      if (e.isTrusted) done({ x: 0, y: 0, ...viewport() });
    });
    const no = document.createElement('button');
    no.type = 'button';
    no.className = 'stop';
    no.textContent = labels.cancel;
    no.addEventListener('click', (e) => {
      if (e.isTrusted) cancel();
    });
    bar.append(hint, whole, no);
    overlay.root.append(dim, cut, bar);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('wheel', hold, { capture: true, passive: false });
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('pagehide', onLeave, true);
    paint();
  }

  scope.__pnCrop = { start, stop };
});
