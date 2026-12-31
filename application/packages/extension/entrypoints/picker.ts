/**
 * On-page closed-shadow element picker (`/picker.js`), injected into frame 0
 * only when the user invokes Pick. Click keeps a section; clicking inside a
 * kept section excludes that nested piece. Enter or Clip sends scrubbed HTML.
 */
import { browser } from 'wxt/browser';
import type { OverlayScript, PickCancelMessage, PickDoneMessage, PickLabels } from '../src/clipStudioWire';
import { mountOverlay, type OverlayHost } from '../src/overlayHost';
import { joinParts, outermost, partCounts, partsFit, scrubbed } from '../src/pickParts';

const CSS = `
:host { all: initial; }
.box { position: fixed; inset-block-start: 0; inset-inline-start: 0; box-sizing: border-box; pointer-events: none; border-radius: 3px; }
.hover { outline: 2px dashed #2563eb; background: rgba(37, 99, 235, 0.08); }
.keep { outline: 2px solid #16a34a; background: rgba(22, 163, 74, 0.12); }
.drop { outline: 2px solid #dc2626; background: rgba(220, 38, 38, 0.18); }
.bar { position: fixed; inset-block-end: 16px; inset-inline: 0; margin-inline: auto; width: max-content; display: flex; gap: 8px; align-items: center; padding: 8px 10px; border-radius: 10px; background: #111827; color: #f9fafb; font: 13px/1.4 system-ui, sans-serif; pointer-events: auto; user-select: none; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.3); max-width: 90vw; }
.bar.top { inset-block-end: auto; inset-block-start: 16px; }
.bar span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bar button { font: inherit; border: 0; border-radius: 6px; padding: 4px 10px; cursor: pointer; }
.go { background: #16a34a; color: #fff; font-weight: 600; }
.go:disabled { opacity: 0.5; cursor: default; }
.stop { background: #374151; color: #f9fafb; }
`;

const BAR_ZONE = 96;
const BAR_NEAR = 32;
const PRESSES = ['pointerdown', 'mousedown', 'pointerup', 'mouseup'] as const;

export default defineUnlistedScript(() => {
  const scope = globalThis as { __pnPicker?: OverlayScript<PickLabels> };
  if (scope.__pnPicker) return;
  let overlay: OverlayHost | null = null;
  let runId = '';
  let labels: PickLabels | null = null;
  let hover: Element | null = null;
  const kept = new Set<Element>();
  const leftOut = new Set<Element>();
  let layer: HTMLElement | null = null;
  let counts: HTMLElement | null = null;
  let go: HTMLButtonElement | null = null;
  let barEl: HTMLElement | null = null;
  let resize: ResizeObserver | null = null;
  let pointer: { x: number; y: number } | null = null;

  const ours = (e: Event): boolean => !!overlay && e.composedPath().includes(overlay.host);
  const copies = (): Element[] => outermost(kept).map((el) => scrubbed(el, leftOut));

  function box(el: Element, kind: string): HTMLElement {
    const r = el.getBoundingClientRect();
    const div = document.createElement('div');
    div.className = `box ${kind}`;
    div.style.width = `${r.width}px`;
    div.style.height = `${r.height}px`;
    div.style.transform = `translate(${r.x}px, ${r.y}px)`;
    return div;
  }

  function draw(): void {
    layer?.replaceChildren(
      ...[...kept].map((el) => box(el, 'keep')),
      ...[...leftOut].map((el) => box(el, 'drop')),
      ...(hover ? [box(hover, 'hover')] : []),
    );
  }

  function recount(): void {
    draw();
    if (!labels || !counts || !go) return;
    const list = copies();
    const { words, pictures } = partCounts(list);
    const fits = partsFit(list);
    counts.textContent = fits ? labels.counts.replace('{w}', String(words)).replace('{p}', String(pictures)) : labels.tooBig;
    go.disabled = kept.size === 0 || !fits;
    place();
  }

  function send(message: PickDoneMessage | PickCancelMessage): void {
    try {
      void browser.runtime.sendMessage(message).catch(() => undefined);
    } catch {
      // Extension reloaded while picker was open.
    }
  }

  function finish(): void {
    if (!overlay || kept.size === 0) return;
    const list = copies();
    if (!partsFit(list)) return;
    const id = runId;
    const html = joinParts(list);
    stop();
    if (html) send({ type: 'pickDone', runId: id, html, url: location.href, title: document.title });
    else send({ type: 'pickCancel', runId: id });
  }

  function cancel(): void {
    if (!overlay) return;
    const id = runId;
    stop();
    send({ type: 'pickCancel', runId: id });
  }

  function onMove(e: PointerEvent): void {
    if (ours(e)) return;
    const target = e.composedPath()[0];
    hover = target instanceof Element && target !== document.documentElement && target !== document.body ? target : null;
    pointer = { x: e.clientX, y: e.clientY };
    place();
    draw();
  }

  function overlap(parts: readonly Element[], top: number, bottom: number): number {
    let sum = 0;
    for (const el of parts) {
      const r = el.getBoundingClientRect();
      sum += Math.max(0, Math.min(r.bottom, bottom) - Math.max(r.top, top));
    }
    return sum;
  }

  function place(): void {
    if (!barEl) return;
    const b = barEl.getBoundingClientRect();
    if (
      pointer &&
      b.width > 0 &&
      pointer.x > b.left - BAR_NEAR &&
      pointer.x < b.right + BAR_NEAR &&
      pointer.y > b.top - BAR_NEAR &&
      pointer.y < b.bottom + BAR_NEAR
    ) {
      return;
    }
    const height = window.innerHeight;
    const keptParts = outermost(kept);
    const cost = (top: number, bottom: number): number[] => [
      overlap(keptParts, top, bottom),
      hover ? overlap([hover], top, bottom) : 0,
      pointer && pointer.y >= top && pointer.y <= bottom ? 1 : 0,
    ];
    const atBottom = cost(height - BAR_ZONE, height);
    const atTop = cost(0, BAR_ZONE);
    const differs = atBottom.findIndex((n, i) => n !== atTop[i]);
    if (differs >= 0) barEl.classList.toggle('top', atTop[differs]! < atBottom[differs]!);
  }

  function onPress(e: Event): void {
    if (ours(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  function onScroll(): void {
    draw();
    place();
  }

  function onLeave(): void {
    cancel();
  }

  function onClick(e: MouseEvent): void {
    if (ours(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.isTrusted) return;
    const target = e.composedPath()[0];
    if (!(target instanceof Element) || target === document.documentElement || target === document.body) return;
    if (kept.has(target)) kept.delete(target);
    else if (leftOut.has(target)) leftOut.delete(target);
    else if ([...kept].some((el) => el.contains(target))) leftOut.add(target);
    else kept.add(target);
    for (const el of leftOut) if (![...kept].some((k) => k !== el && k.contains(el))) leftOut.delete(el);
    recount();
  }

  function onKey(e: KeyboardEvent): void {
    if (!e.isTrusted) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      cancel();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopImmediatePropagation();
      finish();
    }
  }

  function stop(): void {
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('pagehide', onLeave, true);
    for (const type of PRESSES) window.removeEventListener(type, onPress, true);
    resize?.disconnect();
    resize = null;
    overlay?.remove();
    overlay = null;
    layer = counts = go = barEl = null;
    hover = null;
    pointer = null;
    kept.clear();
    leftOut.clear();
    runId = '';
  }

  function start(id: string, words: PickLabels): void {
    stop();
    runId = id;
    labels = words;
    overlay = mountOverlay(CSS, true);
    layer = document.createElement('div');
    const bar = document.createElement('div');
    bar.className = 'bar';
    bar.dir = words.dir;
    bar.setAttribute('role', 'toolbar');
    barEl = bar;
    const hint = document.createElement('span');
    hint.dir = 'auto';
    hint.textContent = words.hint;
    counts = document.createElement('span');
    counts.dir = 'auto';
    counts.setAttribute('role', 'status');
    go = document.createElement('button');
    go.type = 'button';
    go.className = 'go';
    go.textContent = words.done;
    go.addEventListener('click', (e) => {
      if (e.isTrusted) finish();
    });
    const no = document.createElement('button');
    no.type = 'button';
    no.className = 'stop';
    no.textContent = words.cancel;
    no.addEventListener('click', (e) => {
      if (e.isTrusted) cancel();
    });
    bar.append(hint, counts, go, no);
    overlay.root.append(layer, bar);
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('pagehide', onLeave, true);
    for (const type of PRESSES) window.addEventListener(type, onPress, true);
    if (typeof ResizeObserver === 'function') {
      resize = new ResizeObserver(() => draw());
      resize.observe(document.documentElement);
    }
    recount();
  }

  scope.__pnPicker = { start, stop };
});
