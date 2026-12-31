import { useCallback, useLayoutEffect, useState } from 'react';
import type { RefObject } from 'react';

export interface PopoverPos {
  top: number;
  left: number;
  /** Set only with `shrink`, when the popover fits on neither side. */
  maxHeight?: number;
}

interface PopoverPositionOptions {
  /** Gap between the trigger and the popover, in px. */
  gap?: number;
  /** Minimum distance the popover keeps from every viewport edge, in px. */
  margin?: number;
  /**
   * Horizontal alignment to the trigger: 'start' aligns their left edges
   * (default), 'end' aligns their right edges, 'center' centers the popover
   * over the trigger. Either way the popover then
   * shifts inward so it never spills off a viewport edge.
   */
  align?: 'start' | 'end' | 'center';
  /**
   * For a popover that scrolls: when it cannot fit in the viewport without
   * scrolling, keep it on the side with more room and return a `maxHeight`
   * for that room, instead of sliding it over the trigger. With an on-screen
   * keyboard up the viewport is short, and a menu laid over its own button
   * hides the toolbar it belongs to. Use 'field' to keep a text input visible
   * even when the full menu would fit by covering it.
   */
  shrink?: boolean | 'field';
  /**
   * Optional key (e.g. a multi-view menu's active view) whose change triggers
   * a synchronous recompute before paint, even if an active `maxHeight` keeps
   * the popover's rendered box size unchanged.
   */
  contentKey?: string | number;
  /** Open above the trigger first when room allows (e.g. a bottom-pinned bar). */
  preferAbove?: boolean;
  /**
   * 'vertical' (default): open below/above the trigger, falling back to beside it.
   * 'side': open beside the trigger (to its inline-end edge, flipping to inline-start
   * when room runs out), aligned with its top and clamped inside the viewport.
   * 'list': beside the list pane when it fits, otherwise at the trigger.
   */
  placement?: 'vertical' | 'side' | 'list';
}

/** A dismissing tap can click the control underneath. Pass the pointer ID
 *  on pointerdown to wait for its release and ignore keyboard activation. */
export function swallowNextTouchClick(pointerId?: number): void {
  const cleanup = () => {
    window.removeEventListener('click', swallowClick, true);
    window.removeEventListener('pointerdown', cleanup, true);
    window.removeEventListener('pointerup', finish, true);
    window.removeEventListener('pointercancel', finish, true);
    window.clearTimeout(timer);
  };
  const finish = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    if (ev.type === 'pointercancel') cleanup();
    else if (ev.pointerType === 'touch') window.addEventListener('click', swallowClick, true);
  };
  const swallowClick = (ev: MouseEvent) => {
    if (pointerId !== undefined && ev.detail === 0) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    cleanup();
  };
  const timer = window.setTimeout(cleanup, 500);
  window.addEventListener('pointerdown', cleanup, true);
  if (pointerId === undefined) window.addEventListener('click', swallowClick, true);
  else {
    window.addEventListener('pointerup', finish, true);
    window.addEventListener('pointercancel', finish, true);
  }
}

/**
 * The bottom of what can be seen. iOS lays the keyboard over the layout
 * without shrinking `innerHeight`, so a menu under a bar that sits on the
 * keyboard opened behind it (GitHub #623).
 */
export function visibleBottom(): number {
  const vv = window.visualViewport;
  return vv ? Math.min(window.innerHeight, vv.offsetTop + vv.height) : window.innerHeight;
}

let insetProbe: HTMLDivElement | null = null;

/**
 * The top of what can be seen: under the iOS status bar (the safe-area inset,
 * 0 everywhere else), and under the part of the page iOS scrolled out of view
 * to show a focused field over the keyboard. A menu that fits neither below
 * nor above its button was pushed to the window's top edge, which sat under
 * the clock (GitHub #707).
 */
function visibleTop(): number {
  if (!insetProbe) {
    insetProbe = document.createElement('div');
    insetProbe.setAttribute('aria-hidden', 'true');
    insetProbe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:var(--pn-safe-top);visibility:hidden;pointer-events:none';
    document.body.appendChild(insetProbe);
  }
  const vv = window.visualViewport;
  return Math.max(vv ? vv.offsetTop : 0, insetProbe.getBoundingClientRect().height);
}

/**
 * Place an editor suggestion list (`[[`, `=`) at the caret: below it, nudged
 * left off the right edge, and above it when it would not fit below (the
 * keyboard counts, through `visibleBottom`). With no room on either side it
 * sits on the bottom edge. Measured after the list is drawn.
 */
export function placeAtCaret(popup: HTMLElement, rect: DOMRect, rtl?: boolean): void {
  const isRtl = rtl ?? document.documentElement.dir === 'rtl';
  popup.style.top = `${rect.bottom + window.scrollY + 4}px`;
  popup.style.left = `${Math.max(8, rect.left) + window.scrollX}px`;
  requestAnimationFrame(() => {
    const popupRect = popup.getBoundingClientRect();
    let left = isRtl ? rect.right - popupRect.width : rect.left;
    if (left + popupRect.width > window.innerWidth - 8) {
      left = window.innerWidth - popupRect.width - 8;
    }
    popup.style.left = `${Math.max(8, left) + window.scrollX}px`;
    const bottom = visibleBottom();
    if (popupRect.bottom <= bottom - 8) return;
    const top = rect.top - popupRect.height - 4 >= 8
      ? rect.top - popupRect.height - 4
      : Math.max(8, bottom - 8 - popupRect.height);
    popup.style.top = `${top + window.scrollY}px`;
  });
}

/**
 * Position a portal-rendered popover anchored under a trigger button so it can
 * never be clipped by the viewport, no matter where the trigger sits.
 *
 * It measures the *rendered* popover (so there are no hardcoded widths to keep
 * in sync), shifts horizontally to stay on-screen, and flips above the trigger
 * when there is no room below. Recomputes on scroll/resize while open.
 *
 * Returns null until the first measurement. Render the popover while `open` is
 * true and give it `visibility: pos ? 'visible' : 'hidden'` so it never flashes
 * at a stale position before it is placed. Scroll listener uses capture phase to catch scrollable ancestors, not just window.
 */
export function usePopoverPosition<A extends HTMLElement, P extends HTMLElement>(
  open: boolean,
  anchorRef: RefObject<A | null>,
  popoverRef: RefObject<P | null>,
  { gap = 4, margin = 8, align = 'start', shrink = false, contentKey, preferAbove = false, placement = 'vertical' }: PopoverPositionOptions = {},
): PopoverPos | null {
  const [pos, setPos] = useState<PopoverPos | null>(null);

  const compute = useCallback(() => {
    const anchor = anchorRef.current;
    const pop = popoverRef.current;
    if (!anchor || !pop) return;
    const a = anchor.getBoundingClientRect();
    // If the anchor node was detached while the popover stayed open (e.g. a
    // ProseMirror node view rebuilt mid-edit), keep the last valid placement
    // instead of teleporting to the top-left corner from an all-zero rect.
    if (!anchor.isConnected && a.width === 0 && a.height === 0 && a.top === 0 && a.left === 0) return;
    const p = pop.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = visibleBottom();
    const minTop = visibleTop() + margin;
    const maxBottom = vh - margin;
    const availH = maxBottom - minTop;

    const sideLeft = a.left - gap - p.width;
    const sideRight = a.right + gap;
    // An anchor can sit outside either edge while its strip scrolls on resize.
    const fitsBeside = (x: number) => x >= margin && x + p.width <= vw - margin;
    const fitsLeft = fitsBeside(sideLeft);
    const fitsRight = fitsBeside(sideRight);
    // A shrinking popover is measured at its full content height, because the
    // height it renders at is the room it was given last time.
    const height = shrink ? pop.scrollHeight + (p.height - pop.clientHeight) : p.height;

    if (placement === 'list') {
      const pane = anchor.closest<HTMLElement>('.pn-list-panel');
      const rect = pane?.getBoundingClientRect();
      if (pane && rect?.width) {
        const rtl = getComputedStyle(pane).direction === 'rtl';
        const left = rtl ? rect.left - margin - p.width : rect.right + margin;
        if (left >= margin && left + p.width <= vw - margin) {
          // Keep the rows in sight as their settings change. On a short
          // screen lift the panel before shrinking it below 240px.
          const top = Math.max(minTop, Math.min(a.top, maxBottom - 240));
          const maxHeight = maxBottom - top;
          setPos((prev) =>
            prev && prev.top === top && prev.left === left && prev.maxHeight === maxHeight
              ? prev
              : { top, left, maxHeight },
          );
          return;
        }
      }
    }

    if (placement === 'side') {
      const rtl = document.documentElement.dir === 'rtl';
      const preferredX = rtl
        ? (fitsLeft ? sideLeft : fitsRight ? sideRight : Math.max(margin, Math.min(a.left - gap - p.width, vw - p.width - margin)))
        : (fitsRight ? sideRight : fitsLeft ? sideLeft : Math.max(margin, Math.min(a.right + gap, vw - p.width - margin)));
      const left = Math.max(margin, Math.min(preferredX, vw - p.width - margin));
      let top: number;
      let maxHeight: number | undefined;
      if (height <= availH) {
        top = Math.max(minTop, Math.min(a.top, maxBottom - height));
      } else {
        top = minTop;
        maxHeight = availH;
      }
      setPos((prev) =>
        prev && prev.top === top && prev.left === left && prev.maxHeight === maxHeight
          ? prev
          : { top, left, maxHeight },
      );
      return;
    }

    // Horizontal: align to the trigger's chosen logical edge, then slide inward to fit.
    const rtl = document.documentElement.dir === 'rtl';
    const alignRightEdge = align === 'end' ? !rtl : align === 'start' ? rtl : false;
    let left = align === 'center'
      ? a.left + (a.width - p.width) / 2
      : alignRightEdge ? a.right - p.width : a.left;
    if (left + p.width > vw - margin) left = vw - p.width - margin;
    left = Math.max(margin, left);

    // Side placement candidate when the popover fits neither below nor above
    // the trigger: prefer left for right-edge triggers and right otherwise.
    const sideX = alignRightEdge
      ? (fitsLeft ? sideLeft : fitsRight ? sideRight : null)
      : (fitsRight ? sideRight : fitsLeft ? sideLeft : null);

    // Vertical: open below the trigger (or above when `preferAbove` is set);
    // flip to the other side when the preferred side would clip.
    const above = a.top - height - gap;
    let top = preferAbove && above >= minTop ? above : a.bottom + gap;
    let maxHeight: number | undefined;
    // A bottom-pinned bar (`preferAbove`) with a scrollable popover (`shrink`)
    // that exceeds the room above it shrinks inside that room instead of
    // sliding down over the toolbar itself (GitHub #1146).
    if (preferAbove && shrink && above < minTop) {
      const roomAbove = a.top - gap - minTop;
      const roomBelow = maxBottom - (a.bottom + gap);
      if (roomAbove >= roomBelow && roomAbove > 0) {
        top = minTop;
        maxHeight = roomAbove;
      }
    }
    if (maxHeight === undefined && top + height > maxBottom) {
      if (above >= minTop) {
        top = above;
      } else if (height <= availH && (shrink !== 'field' || sideX !== null)) {
        // Fits in the viewport, just not purely above or below a mid-screen
        // trigger (GitHub #1047). Place beside the trigger when horizontal
        // room allows so the trigger stays uncovered; otherwise slide
        // vertically within the viewport so the full popover shows without
        // scrolling or jumping to the top edge.
        if (sideX !== null) left = sideX;
        top = Math.max(minTop, Math.min(a.top, maxBottom - height));
      } else if (shrink) {
        const roomBelow = maxBottom - top;
        const roomAbove = a.top - gap - minTop;
        if (sideX !== null && Math.max(roomBelow, roomAbove) < availH * 0.75) {
          left = sideX;
          top = minTop;
          maxHeight = availH;
        } else if (roomBelow >= roomAbove) {
          maxHeight = roomBelow;
        } else {
          top = minTop;
          maxHeight = roomAbove;
        }
      } else {
        top = Math.max(minTop, maxBottom - height);
      }
    }

    setPos((prev) =>
      prev && prev.top === top && prev.left === left && prev.maxHeight === maxHeight
        ? prev
        : { top, left, maxHeight },
    );
  }, [anchorRef, popoverRef, gap, margin, align, shrink, preferAbove, placement]);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    compute();
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && popoverRef.current?.contains(e.target)) return;
      compute();
    };
    window.addEventListener('resize', compute);
    window.addEventListener('scroll', onScroll, true);
    // The iOS keyboard opens and closes without a window resize. A menu
    // placed while it was up kept its short maxHeight after it closed, and
    // its last rows were cut off (GitHub #745).
    const vv = window.visualViewport;
    vv?.addEventListener('resize', compute);
    vv?.addEventListener('scroll', compute);
    // Re-place when the popover's own size changes (e.g. a menu whose items
    // toggle while open) so it stays anchored and on-screen without callers
    // wiring content into the dep array.
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined' && popoverRef.current) {
      ro = new ResizeObserver(() => compute());
      ro.observe(popoverRef.current);
      const pane = placement === 'list' && anchorRef.current?.closest('.pn-list-panel');
      if (pane) ro.observe(pane);
    }
    return () => {
      window.removeEventListener('resize', compute);
      window.removeEventListener('scroll', onScroll, true);
      vv?.removeEventListener('resize', compute);
      vv?.removeEventListener('scroll', compute);
      ro?.disconnect();
    };
  }, [open, compute, popoverRef, contentKey, placement, anchorRef]);

  return pos;
}

/**
 * Position a fixed menu anchored to a *point* (a right-click location or a
 * computed corner) so it can never be clipped: it measures the rendered menu
 * and shifts it inward on both axes to stay within the viewport. Use this for
 * cursor/coordinate-anchored context menus - where there is no trigger element
 * to hand to usePopoverPosition. Mirrors the clamp in `ContextMenu.tsx`.
 *
 * `point` is the desired top-left corner in viewport coordinates (pass null
 * when the menu is closed). Returns null until measured; render the menu and
 * set `visibility: pos ? 'visible' : 'hidden'` to avoid a flash at the raw,
 * pre-clamp point. Measure the real menu rather than a hardcoded height/width guess.
 */
export function usePointMenuPosition<P extends HTMLElement>(
  point: { x: number; y: number; back?: boolean } | null,
  menuRef: RefObject<P | null>,
  { margin = 8 }: { margin?: number } = {},
): PopoverPos | null {
  const px = point?.x ?? null;
  const py = point?.y ?? null;
  const back = Boolean(point?.back);
  const [pos, setPos] = useState<PopoverPos | null>(null);

  const compute = useCallback(() => {
    const menu = menuRef.current;
    if (px == null || py == null || !menu) return;
    const m = menu.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = visibleBottom();
    let left = back ? px - m.width : px;
    let top = py;
    if (left + m.width > vw - margin) left = Math.max(margin, vw - m.width - margin);
    if (left < margin) left = margin;
    if (top + m.height > vh - margin) top = Math.max(margin, vh - m.height - margin);
    setPos({ top, left });
  }, [px, py, back, menuRef, margin]);

  useLayoutEffect(() => {
    if (px == null || py == null) {
      setPos(null);
      return;
    }
    compute();
    window.addEventListener('resize', compute);
    return () => window.removeEventListener('resize', compute);
  }, [px, py, compute]);

  return pos;
}
