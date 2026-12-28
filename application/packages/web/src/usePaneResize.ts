/**
 * Drag-to-resize for the sidebar and notes-list panes: the expanded collapse strips
 * double as drag handles. The width is written as a CSS variable during a drag and
 * committed to state once, on release. A drag always ends; only a RELEASE collapses.
 */
import { useEffect, useRef, type RefObject } from 'react';
import { closeTopAnchoredOverlay } from './useEscapeToClose';

// Clamps. The sidebar floor is 200: below 230 the `pn-sb-wide` extras leave through a
// container query in index.css, so every label keeps its words. The vw caps keep the
// editor a usable column; they are duplicated in NotesView's pane classNames
// (min(var(...), 420px, 30vw) / min(var(...), 620px, 40vw)).
export const SIDEBAR_WIDTH_DEFAULT = 240;
export const SIDEBAR_WIDTH_MIN = 200;
export const SIDEBAR_WIDTH_MAX = 420;
export const SIDEBAR_VIEWPORT_CAP = 0.3;
export const LIST_WIDTH_DEFAULT = 288;
// The list floor is the narrowest row that still reads: a title of a few
// words, one line of preview, the date. The SelectionToolbar does not set it:
// its actions fold into a "more" menu as the pane narrows, and at 200 the row
// holds the exit X, the menu, Move and Delete.
export const LIST_WIDTH_MIN = 200;
export const LIST_WIDTH_MAX = 620;
export const LIST_VIEWPORT_CAP = 0.4;
// Docked grid mode (>=1400px with a note open): the editor is the fixed pane and the
// GRID takes the remainder. Editor DEFAULT 830 shows the TipTap toolbar in full
// (ui-patterns section 32); GRID_DOCK_MIN 320 seats two tiles (the pn-list query flips
// at 320). The sidebar's cap subtracts the editor MIN and the grid floor, the editor's
// the grid floor and the sidebar's ACTUAL width, so the grid never falls below its floor.
export const EDITOR_DOCK_DEFAULT = 830;
export const EDITOR_DOCK_MIN = 480;
export const EDITOR_DOCK_STORE_MAX = 1600;
export const GRID_DOCK_MIN = 320;
// The rendered width of one divider strip, expanded or collapsed - it must
// match the `w-3` on all six strip buttons in NotesView (Tailwind only sees
// literal class strings, so the number cannot be interpolated there). The
// docked-grid clamp system reserves TWO of them, hence STRIPS_W.
const STRIP_W = 12;
export const STRIPS_W = STRIP_W * 2;
// Derived reserves for the docked-grid clamp system. DOCK_SIDEBAR_RESERVE caps
// the sidebar (strips + full grid floor + editor min); DOCK_GRID_RESERVE is what
// the grid-floor formula subtracts (sidebar min + strips + editor min).
export const DOCK_SIDEBAR_RESERVE = STRIPS_W + GRID_DOCK_MIN + EDITOR_DOCK_MIN;
export const DOCK_GRID_RESERVE = SIDEBAR_WIDTH_MIN + STRIPS_W + EDITOR_DOCK_MIN;
const DRAG_THRESHOLD_PX = 4;
const KEY_STEP_PX = 16;
// How far past the limit the pointer travels before a release collapses.
const SNAP_PX = 56;

function inlineDelta(dx: number): number {
  return document.documentElement.dir === 'rtl' ? -dx : dx;
}

type DragState = {
  pointerId: number;
  startX: number;
  startWidth: number;
  moved: boolean;
  lastWidth: number | null;
  /** The pointer is past the limit: a release collapses. */
  snap: boolean;
  /** The strip element captured at pointerdown - cleanup must not depend
      on a later event delivering the same currentTarget. */
  el: HTMLElement;
  removeWindowListeners: () => void;
};

export type PaneResizeStripProps = {
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerUp: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerCancel: (e: React.PointerEvent<HTMLElement>) => void;
  onLostPointerCapture: (e: React.PointerEvent<HTMLElement>) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => void;
};

// This hook never persists a collapse boolean, and the collapse code never rewrites a width.
export function usePaneResize(cfg: {
  /** NotesView's root div - carries the CSS variable and the drag cursor class. */
  rootRef: RefObject<HTMLDivElement | null>;
  /** The fixed-position live-width badge (shared by both panes). */
  badgeRef: RefObject<HTMLDivElement | null>;
  cssVar: '--pn-sidebar-w' | '--pn-list-w' | '--pn-editor-w';
  min: number;
  /** Live drag ceiling - re-evaluated per clamp so it can depend on the
      viewport and sibling panes (the editor dock cap does). */
  getMax: () => number;
  /** The editor-dock divider sits LEFT of its pane, so dragging right
      SHRINKS it - set invert to flip the axis (pointer and arrows). */
  invert?: boolean;
  /** Committed width from state (the strip only renders while expanded). */
  width: number;
  onCommitWidth: (w: number) => void;
  onCollapse: () => void;
  /** The badge text while a release would collapse the pane. */
  snapLabel: string;
  /** Which end collapses: 'min' for a pane that shrinks away (sidebar,
      list), 'max' when growing this pane squeezes out its neighbour (the
      docked editor, whose growth collapses the grid). */
  snapAt: 'min' | 'max';
}): { stripProps: PaneResizeStripProps } {
  const dragRef = useRef<DragState | null>(null);

  const clampWidth = (raw: number) =>
    Math.round(Math.max(cfg.min, Math.min(cfg.getMax(), raw)));
  // The width is written imperatively on NotesView's root div, so it never re-renders
  // mid-drag. The rendered width is `min(var(--pn-*-w), <max>px, <vw cap>)` in the pane's
  // className: a viewport shrink clamps declaratively and the stored width survives it.
  const setVar = (px: number) =>
    cfg.rootRef.current?.style.setProperty(cfg.cssVar, `${px}px`);

  const badge = (e: React.PointerEvent<HTMLElement>, text: string) => {
    const el = cfg.badgeRef.current;
    if (!el) return;
    el.dataset.on = '1';
    el.textContent = text;
    el.style.left = `${e.clientX + 14}px`;
    el.style.top = `${e.clientY - 30}px`;
  };

  /** Tear down ALL drag state and visuals; idempotent. Returns the drag
      that was active so callers can decide what to commit. */
  const teardown = (): DragState | null => {
    const drag = dragRef.current;
    if (!drag) return null;
    dragRef.current = null;
    drag.removeWindowListeners();
    delete drag.el.dataset.dragging;
    delete drag.el.dataset.snap;
    cfg.rootRef.current?.classList.remove('pn-col-dragging');
    const b = cfg.badgeRef.current;
    if (b) delete b.dataset.on;
    try {
      drag.el.releasePointerCapture(drag.pointerId);
    } catch {
      /* capture already gone */
    }
    return drag;
  };

  /** Normal end: commit the width (or treat as click if never moved).
      A press that never moved collapses only when the pointer was
      RELEASED. A pointer the platform cancels is not a click, and on
      touch the platform cancels the finger resting on the strip every
      time the device rotates, where a collapse is both unasked for and
      persisted. Termination is unconditional either way; only the
      collapse waits for a real release. */
  const finishDrag = (released: boolean) => {
    const drag = teardown();
    if (!drag) return;
    if (!drag.moved) {
      // Clean click: the strip's historical collapse toggle.
      if (released) cfg.onCollapse();
      return;
    }
    if (drag.snap) {
      setVar(cfg.width);
      if (released) cfg.onCollapse();
      return;
    }
    if (drag.lastWidth !== null) cfg.onCommitWidth(drag.lastWidth);
  };

  /** Escape: abandon the drag, restore the committed width. */
  const cancelDrag = () => {
    const drag = teardown();
    if (!drag) return;
    if (drag.moved) setVar(cfg.width);
  };

  // A drag must never outlive the strip: if this hook instance unmounts
  // mid-drag (view switch, zen), end it gracefully.
  const finishRef = useRef(finishDrag);
  finishRef.current = finishDrag;
  useEffect(() => () => finishRef.current(false), []);

  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || dragRef.current) return;
    const el = e.currentTarget;
    const pointerId = e.pointerId;
    // Window-level finishers: a release the strip never hears about
    // (focus steal, release outside the window, DOM churn) must still
    // end the drag, or the col-resize cursor stays stuck globally.
    const onWinEnd = (ev: PointerEvent) => {
      if (dragRef.current?.pointerId === ev.pointerId) finishDrag(ev.type === 'pointerup');
    };
    const onWinKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        cancelDrag();
      }
    };
    window.addEventListener('pointerup', onWinEnd, true);
    window.addEventListener('pointercancel', onWinEnd, true);
    window.addEventListener('keydown', onWinKey, true);
    dragRef.current = {
      pointerId,
      startX: e.clientX,
      startWidth: cfg.width,
      moved: false,
      lastWidth: null,
      snap: false,
      el,
      removeWindowListeners: () => {
        window.removeEventListener('pointerup', onWinEnd, true);
        window.removeEventListener('pointercancel', onWinEnd, true);
        window.removeEventListener('keydown', onWinKey, true);
      },
    };
    try {
      el.setPointerCapture(pointerId);
    } catch {
      /* synthetic or already-released pointer - the window listeners
         still terminate the drag */
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const rawDx = inlineDelta(e.clientX - drag.startX);
    const dx = cfg.invert ? -rawDx : rawDx;
    if (!drag.moved) {
      if (Math.abs(dx) <= DRAG_THRESHOLD_PX) return;
      drag.moved = true;
      // Anchored popovers only reposition on window resize, which a pane
      // drag never fires - close them instead of letting them float.
      closeTopAnchoredOverlay();
      cfg.rootRef.current?.classList.add('pn-col-dragging');
      drag.el.dataset.dragging = '1';
    }
    const raw = drag.startWidth + dx;
    const w = clampWidth(raw);
    // Past the limit by SNAP_PX the badge names the collapse and a release collapses;
    // the width itself stays at the limit.
    drag.snap = cfg.snapAt === 'min' ? raw < cfg.min - SNAP_PX : raw > cfg.getMax() + SNAP_PX;
    if (drag.snap) drag.el.dataset.snap = '1';
    else delete drag.el.dataset.snap;
    drag.lastWidth = w;
    setVar(w);
    badge(e, drag.snap ? cfg.snapLabel : `${w}px`);
  };

  const onRelease = () => finishDrag(true);
  // The capture can die for any reason, e.g. the strip unmounting mid-drag (zen).
  const onAbandon = () => finishDrag(false);

  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      cfg.onCollapse();
      return;
    }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const rawStep = inlineDelta((e.key === 'ArrowRight' ? 1 : -1) * KEY_STEP_PX);
    const delta = cfg.invert ? -rawStep : rawStep;
    cfg.onCommitWidth(clampWidth(cfg.width + delta));
  };

  return {
    stripProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: onRelease,
      onPointerCancel: onAbandon,
      onLostPointerCapture: onAbandon,
      onKeyDown,
    },
  };
}

/**
 * A collapsed pane's strip: a click expands it, and so does a drag outward past the
 * snap distance, released. The pane is not mounted, so the strip's accent line says
 * "let go and it opens"; it opens at its stored width.
 */
export function useExpandDrag(onExpand: () => void, direction: 1 | -1) {
  const drag = useRef<{ pointerId: number; startX: number; el: HTMLElement; ready: boolean } | null>(null);
  const dragged = useRef(false);
  const end = (release: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    delete d.el.dataset.dragging;
    try {
      d.el.releasePointerCapture(d.pointerId);
    } catch {
      /* capture already gone */
    }
    if (release && d.ready) {
      dragged.current = true;
      onExpand();
    }
  };
  return {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      dragged.current = false;
      drag.current = { pointerId: e.pointerId, startX: e.clientX, el: e.currentTarget, ready: false };
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* the release still ends the drag */
      }
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d || d.pointerId !== e.pointerId) return;
      d.ready = inlineDelta(e.clientX - d.startX) * direction > SNAP_PX / 2;
      if (d.ready) d.el.dataset.dragging = '1';
      else delete d.el.dataset.dragging;
    },
    onPointerUp: () => end(true),
    onPointerCancel: () => end(false),
    onLostPointerCapture: () => end(false),
    onClick: () => {
      // The release of a drag already expanded; its click must not act twice.
      if (dragged.current) {
        dragged.current = false;
        return;
      }
      onExpand();
    },
  };
}
