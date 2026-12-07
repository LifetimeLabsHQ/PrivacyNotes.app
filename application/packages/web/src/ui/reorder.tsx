import { useCallback, useEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { HoverLabel } from '../HoverLabel';
import { DotsSix, DotsSixVertical } from '../icons';
import { SIDEBAR_DROP_INSIDE } from '../sidebarUI';
import { pushEscapeHandler } from '../useEscapeToClose';

/**
 * Drag to reorder: one engine and one look for every list a person arranges
 * (the folder tree, the sidebar rows, the toolbar board, the tab strip), so
 * they all feel the same. GitHub #621.
 *
 * Pointer events, not HTML5 drag: they work with a finger, they fire no
 * dragleave on child elements, and Firefox exposes no data mid-drag. A list
 * whose rows must also take something from outside (a note dropped on a tab)
 * keeps an HTML5 drop target for that alone.
 *
 * The engine owns what every list got wrong once: a threshold before a press
 * becomes a drag, pointer capture only from then on (an earlier capture eats
 * the click on a control in the row), the move and release listened for on
 * the window (a release outside the list still ends the drag), Escape and
 * pointercancel abort and never drop, a move with no button held ends a drag
 * that lost its release, the edge auto-scroll, no text selection, and a
 * re-render only when the target changes. The site says only where a point
 * lands (`resolve`) and what a drop does (`onDrop`).
 * Spec: docs/internal/design/patterns/151-160.md (section 158)
 */

/** Pointer travel before a press is a drag, not a shaky click. */
const THRESHOLD_PX = 8;
/** Hold duration on a touch grip before a press becomes a drag, so fast thumb
 *  swipes over the grip still scroll the list natively (#1175). */
export const TOUCH_HOLD_MS = 250;
/** How near a scroll edge the drag pulls the list, and how fast. */
const AUTOSCROLL_EDGE_PX = 36;
const AUTOSCROLL_STEP_PX = 8;

/** The dragged row. */
export const DRAG_SOURCE = 'opacity-40';
/** A row that a drop goes INTO (a folder), not between. */
export const DROP_INSIDE = SIDEBAR_DROP_INSIDE;

export interface ReorderDrag<T> {
  id: string;
  /** Where a release now lands; null means nowhere (or a refused spot). */
  target: T | null;
  /** Past the threshold. Before that, the press may still be a click. */
  active: boolean;
}

export interface PointerReorderOptions<T> {
  /** Where a point lands for the dragged id, or null when it does not. */
  resolve: (id: string, x: number, y: number) => T | null;
  /** A string that changes when the target does; the list re-renders only then. */
  targetKey: (target: T) => string;
  onDrop: (id: string, target: T) => void;
  /** Live pointer coordinates while a drag is active (null on end/cancel), for floating previews. */
  onMove?: (pos: { id: string; x: number; y: number } | null) => void;
  /** Off for a read-only list. */
  enabled?: boolean;
  /**
   * Milliseconds a finger must hold still on a grip before dragging starts.
   * When > 0, touch grips use `touch-action: pan-y` so a fast vertical thumb
   * swipe scrolls the list natively instead of grabbing the row (#1175).
   * Mouse and pen stay instant.
   */
  touchHoldMs?: number;
}

export interface PressOptions {
  /**
   * A grip owns no click, so it captures at once and takes touch: a row
   * that swallowed a vertical swipe would stop its list scrolling.
   */
  grip?: boolean;
}

export interface DragPreviewHandle {
  /** Ref callback for the floating portal wrapper; updated at 60fps via translate3d. */
  ref: (el: HTMLDivElement | null) => void;
  /** Pointer coordinates when the preview mounts so frame 1 starts under the cursor. */
  pos: () => { x: number; y: number };
  /** Anchor offset from pointer to preview top-left corner. */
  setOffset: (offset: { x: number; y: number }) => void;
}

interface LiveDrag<T> {
  id: string;
  target: T | null;
  active: boolean;
  /** True while a touch press is waiting for `touchHoldMs` before dragging. */
  holding: boolean;
  holdTimer: number | null;
  pointerId: number;
  el: HTMLElement;
  startX: number;
  startY: number;
  x: number;
  y: number;
  scroller: HTMLElement | null;
}

export function usePointerReorder<T>({ resolve, targetKey, onDrop, onMove, enabled = true, touchHoldMs = 0 }: PointerReorderOptions<T>) {
  const [drag, setDrag] = useState<ReorderDrag<T> | null>(null);
  const ghostEl = useRef<HTMLDivElement | null>(null);
  const ghostPos = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const ghostOffset = useRef<{ x: number; y: number }>({ x: 24, y: 18 });
  const moveGhost = useCallback((x: number, y: number) => {
    ghostPos.current = { x, y };
    if (ghostEl.current) {
      const off = ghostOffset.current;
      ghostEl.current.style.transform = `translate3d(${Math.round(x - off.x)}px, ${Math.round(y - off.y)}px, 0)`;
    }
  }, []);
  const preview = useMemo<DragPreviewHandle>(
    () => ({
      ref: (el) => {
        ghostEl.current = el;
        if (el) {
          const { x, y } = ghostPos.current;
          const off = ghostOffset.current;
          el.style.transform = `translate3d(${Math.round(x - off.x)}px, ${Math.round(y - off.y)}px, 0)`;
        }
      },
      pos: () => ghostPos.current,
      setOffset: (offset) => {
        ghostOffset.current = offset;
      },
    }),
    [],
  );
  const live = useRef<LiveDrag<T> | null>(null);
  /** Set by a drag, so the click it ends on does not also select. */
  const dragged = useRef(false);
  const opts = useRef({ resolve, targetKey, onDrop, onMove });
  opts.current = { resolve, targetKey, onDrop, onMove };

  const publish = useCallback(() => {
    const d = live.current;
    setDrag((prev) => {
      if (!d) return null;
      const key = d.target === null ? null : opts.current.targetKey(d.target);
      const prevKey = prev?.target == null ? null : opts.current.targetKey(prev.target);
      if (prev && prev.id === d.id && prev.active === d.active && prevKey === key) return prev;
      return { id: d.id, target: d.target, active: d.active };
    });
    document.documentElement.classList.toggle('pn-reorder-refused', !!d?.active && d.target === null);
  }, []);

  /** Removes the window listeners of the current press. */
  const detach = useRef<(() => void) | null>(null);

  const finish = useCallback((drop: boolean) => {
    detach.current?.();
    detach.current = null;
    const d = live.current;
    live.current = null;
    if (d?.holdTimer !== null && d?.holdTimer !== undefined) clearTimeout(d.holdTimer);
    document.documentElement.classList.remove('pn-reorder-active', 'pn-reorder-refused');
    try {
      if (d && d.el.hasPointerCapture(d.pointerId)) d.el.releasePointerCapture(d.pointerId);
    } catch {
      // Already released.
    }
    setDrag(null);
    opts.current.onMove?.(null);
    if (drop && d?.active && d.target !== null) opts.current.onDrop(d.id, d.target);
    // The click after this release must not select, but a release over empty
    // space makes no click, and a flag left standing would eat the next real
    // one. A timer runs after the click, so it covers both.
    setTimeout(() => {
      dragged.current = false;
    }, 0);
  }, []);

  const aim = useCallback(() => {
    const d = live.current;
    if (!d) return;
    d.target = opts.current.resolve(d.id, d.x, d.y);
    publish();
  }, [publish]);

  /** Promote the current press into an active drag (either past THRESHOLD_PX
   *  for mouse/pen/instant grips, or when the touch hold timer fires). */
  const activate = useCallback(
    (d: LiveDrag<T>) => {
      d.holding = false;
      d.active = true;
      dragged.current = true;
      document.documentElement.classList.add('pn-reorder-active');
      // Capture from here on, and only from here: before this a click or
      // native touch scroll is still possible, and capture would hijack it.
      try {
        d.el.setPointerCapture(d.pointerId);
      } catch {
        // The window listeners still see the drag.
      }
      window.getSelection()?.removeAllRanges();
      // On the app's Escape stack, so Escape cancels the drag and not the
      // window the list sits in.
      const pop = pushEscapeHandler(() => finish(false));
      const off = detach.current;
      detach.current = () => {
        pop();
        off?.();
      };
      moveGhost(d.x, d.y);
      opts.current.onMove?.({ id: d.id, x: d.x, y: d.y });
      aim();
    },
    [aim, finish, moveGhost],
  );

  // Window listeners for the life of a press: a release or a move outside the
  // list still reaches the drag. Added in the press handler itself, not in an
  // effect after the next render, or a fast first move is lost.
  const attach = useCallback((watchTouchHold: boolean) => {
    const move = (e: PointerEvent) => {
      const d = live.current;
      if (!d || e.pointerId !== d.pointerId) return;
      // The release happened where no listener heard it (another window, a
      // native drag): end without a drop rather than drag on with no button.
      if (e.buttons === 0 && e.pointerType === 'mouse') return finish(false);
      d.x = e.clientX;
      d.y = e.clientY;
      if (!d.active) {
        if (Math.hypot(d.x - d.startX, d.y - d.startY) <= THRESHOLD_PX) return;
        // Moved before the touch hold elapsed: the user is scrolling, not
        // reordering, so cancel the hold and let native scroll continue (#1175).
        if (d.holding) return finish(false);
        activate(d);
        return;
      }
      moveGhost(d.x, d.y);
      opts.current.onMove?.({ id: d.id, x: d.x, y: d.y });
      aim();
    };
    const up = (e: PointerEvent) => {
      if (live.current && e.pointerId === live.current.pointerId) finish(true);
    };
    const cancel = (e: PointerEvent) => {
      if (live.current && e.pointerId === live.current.pointerId) finish(false);
    };
    const blur = () => finish(false);
    // Once a touch hold activates drag, prevent native vertical scroll so the
    // finger drags the row instead of scrolling the list. Before activation,
    // leave touchmove alone so fast thumb swipes scroll natively.
    const touchMove = (e: TouchEvent) => {
      if (live.current?.active && e.cancelable) e.preventDefault();
    };
    const contextMenu = (e: MouseEvent) => {
      if (live.current?.active || live.current?.holding) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', blur);
    if (watchTouchHold) {
      window.addEventListener('touchmove', touchMove, { passive: false });
      // Capture phase runs before React's root listener so a long-press on a
      // grip never bubbles into the row's own onContextMenu sheet (#1175).
      window.addEventListener('contextmenu', contextMenu, { capture: true });
    }
    detach.current = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', blur);
      if (watchTouchHold) {
        window.removeEventListener('touchmove', touchMove);
        window.removeEventListener('contextmenu', contextMenu, { capture: true });
      }
    };
  }, [activate, aim, finish, moveGhost]);

  // Auto-scroll near either edge of the list's scroller. The target is aimed
  // again each frame, because the rows move under a pointer that holds still.
  const active = !!drag?.active;
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const step = () => {
      const d = live.current;
      const el = d?.scroller;
      if (d?.active && el) {
        const box = el.getBoundingClientRect();
        const before = [el.scrollTop, el.scrollLeft];
        if (el.scrollHeight > el.clientHeight) {
          if (d.y < box.top + AUTOSCROLL_EDGE_PX) el.scrollTop -= AUTOSCROLL_STEP_PX;
          else if (d.y > box.bottom - AUTOSCROLL_EDGE_PX) el.scrollTop += AUTOSCROLL_STEP_PX;
        }
        // A sideways strip (the tabs) scrolls along its own axis.
        if (el.scrollWidth > el.clientWidth) {
          if (d.x < box.left + AUTOSCROLL_EDGE_PX) el.scrollLeft -= AUTOSCROLL_STEP_PX;
          else if (d.x > box.right - AUTOSCROLL_EDGE_PX) el.scrollLeft += AUTOSCROLL_STEP_PX;
        }
        if (el.scrollTop !== before[0] || el.scrollLeft !== before[1]) aim();
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [active, aim]);

  // A list that unmounts mid-drag leaves no listener, timer or class behind.
  useEffect(
    () => () => {
      if (live.current?.holdTimer != null) clearTimeout(live.current.holdTimer);
      detach.current?.();
      document.documentElement.classList.remove('pn-reorder-active', 'pn-reorder-refused');
    },
    [],
  );

  /** Spread on a row (mouse and pen) or a grip (every pointer). */
  const pressProps = (id: string, { grip = false }: PressOptions = {}) =>
    enabled
      ? {
          onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
            // Left button only: a right-click opens the row menu.
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            if (!grip && e.pointerType === 'touch') return;
            // A control that owns its own click (a caret, a "..." menu).
            if (!grip && (e.target as HTMLElement).closest('[data-no-drag]')) return;
            // The grip sits inside the row: one press, one drag.
            if (live.current) return;
            const el = e.currentTarget;
            const holdTouch = grip && e.pointerType === 'touch' && touchHoldMs > 0;
            if (grip && !holdTouch) {
              try {
                el.setPointerCapture(e.pointerId);
              } catch {
                // The window listeners still see the drag.
              }
            }
            const state: LiveDrag<T> = {
              id,
              target: null,
              active: false,
              holding: holdTouch,
              holdTimer: null,
              pointerId: e.pointerId,
              el,
              startX: e.clientX,
              startY: e.clientY,
              x: e.clientX,
              y: e.clientY,
              scroller: findScroller(el),
            };
            live.current = state;
            dragged.current = false;
            attach(holdTouch);
            if (holdTouch) {
              state.holdTimer = window.setTimeout(() => {
                state.holdTimer = null;
                if (live.current !== state || state.active) return;
                try {
                  navigator.vibrate?.(10);
                } catch {
                  // Haptics are optional.
                }
                activate(state);
              }, touchHoldMs);
            }
          },
          // A press that moves over text starts the browser's own drag, which
          // ends the pointer stream with a pointercancel: the reorder died
          // mid-gesture, or (before this engine) dropped wherever the line
          // was. No native drag starts from a row that reorders.
          onDragStart: (e: React.DragEvent<HTMLElement>) => e.preventDefault(),
          ...(grip && touchHoldMs > 0
            ? {
                onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
                  e.preventDefault();
                  e.stopPropagation();
                },
              }
            : {}),
          ...(grip ? { style: { touchAction: touchHoldMs > 0 ? 'pan-y' : 'none' } as CSSProperties } : {}),
        }
      : {};

  return {
    drag: drag?.active ? drag : null,
    pressProps,
    /** True for the click that ends a drag: skip its selection. */
    endedDrag: () => dragged.current,
    /** Live 60fps pointer handle for `<DragPreview>`. */
    preview,
  };
}

/**
 * Before or after a row, from which half of it the point is in. `axis` 'x'
 * is a sideways strip; RTL flips which half is "before".
 */
export function halfOf(el: Element, x: number, y: number, axis: 'x' | 'y' = 'y'): 'before' | 'after' {
  const box = el.getBoundingClientRect();
  if (axis === 'y') return y < box.top + box.height / 2 ? 'before' : 'after';
  const rtl = getComputedStyle(el).direction === 'rtl';
  const firstHalf = x < box.left + box.width / 2;
  return firstHalf !== rtl ? 'before' : 'after';
}

/**
 * The row of a list nearest to a point along `axis`, by its `data-reorder-id`.
 * A point in the gap between two rows takes the nearer one, so the line never
 * blinks off while it crosses a gap.
 */
export function nearestRow(root: Element | null, x: number, y: number, axis: 'x' | 'y' = 'y'): HTMLElement | null {
  if (!root) return null;
  let best: HTMLElement | null = null;
  let bestGap = Infinity;
  for (const el of root.querySelectorAll<HTMLElement>('[data-reorder-id]')) {
    const box = el.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) continue;
    const [lo, hi, p] = axis === 'y' ? [box.top, box.bottom, y] : [box.left, box.right, x];
    const gap = p < lo ? lo - p : p > hi ? p - hi : 0;
    if (gap < bestGap) {
      best = el;
      bestGap = gap;
    }
  }
  return best;
}

/**
 * The landing line, drawn ON a row, never in the flow: in the flow it adds
 * its own height mid-drag, moves the rows it is measured against, and
 * flickers between two slots. The row must be `relative`.
 */
export function DropLine({ edge, inset = 0 }: { edge: 'top' | 'bottom' | 'start' | 'end'; inset?: number }) {
  const sideways = edge === 'start' || edge === 'end';
  const place = {
    top: 'top-0 -mt-px h-0.5',
    bottom: 'bottom-0 -mb-px h-0.5',
    start: 'start-0 -ms-px w-0.5 top-1 bottom-1',
    end: 'end-0 -me-px w-0.5 top-1 bottom-1',
  }[edge];
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute z-10 rounded-full bg-accent-fill ${place}`}
      style={sideways ? undefined : { insetInlineStart: inset, insetInlineEnd: 4 }}
    />
  );
}

/**
 * The canonical drag handle for every reorderable surface in the app:
 * - `variant="card"` (default): the Home-screen floating pill straddling the
 *   top-center border of a `relative group/drag` card (`DotsSix`). Hidden on
 *   desktop until hover/focus so cards stay quiet at rest; always shown on
 *   touch (`pn-card-grip` also opts out of pull-to-sync).
 * - `variant="row"`: a compact hover-revealed pill at the start of a
 *   `group/drag` list or table row (`DotsSixVertical`).
 *
 * Pair with `usePointerReorder`'s `pressProps(id, { grip: true })` and a
 * click `ContextMenu` (Move up / Move down) for keyboard and touch. Never draw
 * a raw `<DotsSix>` / `<DotsSixVertical>` grip by hand (enforced by ui-lint).
 */
type DragGripBaseProps = {
  /** `card`: floating top-center pill on a bordered card; `row`: compact inline pill in a list/table row. */
  variant?: 'card' | 'row';
  /** `hover`: hidden on desktop until `group/drag` hover or focus, always shown on touch; `always`: caller controls visibility. */
  reveal?: 'hover' | 'always';
  /** Highlighted and kept visible while this item is actively dragged. */
  active?: boolean;
  /** Non-interactive visual grip (drag ghost preview or inside an already-clickable button row). */
  decorative?: boolean;
  /** Instant CSS tooltip shown above the grip on hover (never use native `title`). */
  tooltip?: string;
};

type DragGripProps =
  | (DragGripBaseProps & { as?: 'button' } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'title'>)
  | (DragGripBaseProps & { as: 'span' } & Omit<HTMLAttributes<HTMLSpanElement>, 'children' | 'title'>);

export function DragGrip(props: DragGripProps) {
  const {
    variant = 'card',
    reveal = 'hover',
    active = false,
    decorative = false,
    tooltip,
    as = decorative ? 'span' : 'button',
    className = '',
    ...rest
  } = props;
  const revealCls =
    reveal === 'hover' && !active
      ? '[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/drag:opacity-100 [@media(hover:hover)]:group-focus-within/drag:opacity-100 focus-visible:opacity-100'
      : '';
  const hasTip = !!tooltip && !decorative;
  const cardPosCls = 'absolute -top-2.5 left-1/2 z-10 -translate-x-1/2 [@media(hover:none)]:-top-3';
  const skin =
    variant === 'card'
      ? `pn-card-grip ${hasTip ? '' : cardPosCls} flex h-5 w-10 items-center justify-center rounded-full border bg-surface-2 shadow-sm transition focus-visible:outline-2 focus-visible:outline-accent [@media(hover:none)]:h-6 [@media(hover:none)]:w-12 ${
          active ? 'border-accent text-accent' : 'border-divider text-pn-muted hover:border-accent hover:text-accent'
        } ${decorative ? 'pointer-events-none' : 'cursor-grab active:cursor-grabbing'}`
      : `pn-card-grip inline-flex h-6 w-5 shrink-0 items-center justify-center rounded-md border transition focus-visible:outline-2 focus-visible:outline-accent ${
          active
            ? 'border-accent/50 bg-surface-2 text-accent shadow-xs'
            : 'border-transparent text-pn-muted/70 hover:border-divider hover:bg-surface-2 hover:text-accent hover:shadow-xs [@media(hover:none)]:opacity-80'
        } ${decorative ? '' : 'cursor-grab active:cursor-grabbing'}`;
  const glyph = variant === 'card' ? <DotsSix aria-hidden="true" /> : <DotsSixVertical aria-hidden="true" />;
  const cls = [skin, hasTip ? '' : revealCls, hasTip ? '' : className].filter(Boolean).join(' ');
  const node =
    as === 'span' ? (
      <span aria-hidden={decorative ? true : undefined} {...(rest as HTMLAttributes<HTMLSpanElement>)} className={cls}>
        {glyph}
      </span>
    ) : (
      <button type="button" data-no-drag {...(rest as ButtonHTMLAttributes<HTMLButtonElement>)} className={cls}>
        {glyph}
      </button>
    );
  if (!hasTip) return node;
  if (variant === 'card') {
    const wrapCls = [cardPosCls, 'flex', revealCls, className].filter(Boolean).join(' ');
    return (
      <div className={wrapCls}>
        <HoverLabel label={tooltip} position="above" disabled={active}>
          {node}
        </HoverLabel>
      </div>
    );
  }
  return (
    <HoverLabel label={tooltip} position="above" disabled={active} className={[revealCls, className].filter(Boolean).join(' ')}>
      {node}
    </HoverLabel>
  );
}

/**
 * The canonical 60fps floating preview that follows the pointer while an item
 * is being dragged (matching the Home screen's tilted accent-framed card).
 * Renders into `document.body` via portal with `pointer-events-none` so hit
 * testing underneath is never blocked.
 */
export function DragPreview({
  active,
  preview,
  variant = 'row',
  width,
  className = '',
  children,
  ...rest
}: {
  active: boolean;
  preview: DragPreviewHandle;
  /** `card`: tilted card frame with active top DragGrip pill; `row`: compact tilted pill with active leading row DragGrip. */
  variant?: 'card' | 'row';
  /** Optional width in px (`card` defaults to 264; `row` sizes to content up to 280px). */
  width?: number;
  className?: string;
  children: ReactNode;
} & Omit<HTMLAttributes<HTMLDivElement>, 'children'>) {
  const cardWidth = width ?? 264;
  const offset = variant === 'card' ? { x: Math.round(cardWidth / 2), y: 12 } : { x: 20, y: 18 };
  preview.setOffset(offset);
  if (!active || typeof document === 'undefined') return null;
  const { x, y } = preview.pos();
  return createPortal(
    <div
      ref={preview.ref}
      aria-hidden="true"
      data-drag-preview=""
      {...rest}
      className={`pointer-events-none fixed z-[70] ${variant === 'card' ? '' : 'max-w-[280px]'} ${className}`.trim()}
      style={{
        left: 0,
        top: 0,
        ...(variant === 'card' ? { width: cardWidth } : width ? { width } : {}),
        transform: `translate3d(${Math.round(x - offset.x)}px, ${Math.round(y - offset.y)}px, 0)`,
        ...rest.style,
      }}
    >
      {variant === 'card' ? (
        <div className="relative flex flex-col gap-2 rounded-xl border-2 border-accent bg-surface-2/95 p-2.5 shadow-2xl backdrop-blur-sm rotate-[1deg]">
          <DragGrip variant="card" reveal="always" decorative active />
          {children}
        </div>
      ) : (
        <div className="relative flex items-center gap-2 rounded-lg border-2 border-accent bg-surface-2/95 px-2.5 py-1.5 text-body text-pn shadow-2xl backdrop-blur-sm rotate-[1deg]">
          <DragGrip as="span" variant="row" reveal="always" decorative active className="-ms-1" />
          {children}
        </div>
      )}
    </div>,
    document.body,
  );
}

/**
 * Nearest scrollable ancestor, so a drag can pull a long list past its pane.
 * The walk stops at a dialog: a list too short to scroll would otherwise hand
 * the auto-scroll to the app behind the modal.
 */
function findScroller(el: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = el.parentElement;
  const scrolls = (v: string) => v === 'auto' || v === 'scroll';
  while (node) {
    const style = getComputedStyle(node);
    if (scrolls(style.overflowY) && node.scrollHeight > node.clientHeight) return node;
    if (scrolls(style.overflowX) && node.scrollWidth > node.clientWidth) return node;
    if (node.getAttribute('role') === 'dialog') return null;
    node = node.parentElement;
  }
  return null;
}
