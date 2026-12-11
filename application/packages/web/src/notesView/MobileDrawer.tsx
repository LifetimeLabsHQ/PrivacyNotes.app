import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { hasOpenSwipeRow } from '../swipeRow';
import { dismissSoftKeyboard } from '../softKeyboard';
import { hasOpenOverlay, useEscapeToClose } from '../useEscapeToClose';
import { useIsMobile } from '../useIsMobile';
import {
  BACK_SWIPE_EDGE_PX,
  finishSwipeDurationMs,
  isRtlDoc,
  prefersReducedMotion,
  pxStr,
  resolveBackSwipeRelease,
} from '../usePhoneNoteTransition';

const DRAWER_LOCK_PX = 6;
const DRAWER_DOMINANCE = 1.3;
const DRAWER_FALLBACK_WIDTH = 288;
const DRAWER_EASING = 'cubic-bezier(0.32, 0.72, 0, 1)';
const DRAWER_SETTLE_MS = 200;

interface DrawerDrag {
  id: number;
  mode: 'open' | 'close';
  startX: number;
  startY: number;
  lockOriginX: number;
  lastX: number;
  lastTime: number;
  velocity: number;
  travel: number;
  width: number;
  rtl: boolean;
  locked: null | 'h' | 'v';
}

/**
 * Mobile sidebar drawer. Owns Escape, backdrop tap, and 1:1 finger-following
 * drag gestures to open (from the start edge or `[data-drawer-swipe]`) and
 * close (dragging the open drawer or backdrop). Renders null at lg+.
 */
export function MobileDrawer({
  open,
  onOpen,
  onClose,
  canDragOpen = false,
  hasContextMenu,
  children,
}: {
  open: boolean;
  onOpen?: () => void;
  onClose: () => void;
  canDragOpen?: boolean;
  hasContextMenu?: () => boolean;
  children: React.ReactNode;
}) {
  const isMobile = useIsMobile();
  useEscapeToClose(onClose, open && isMobile);

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const animsRef = useRef<Animation[]>([]);
  const fromDragRef = useRef(false);

  const openRef = useRef(open);
  openRef.current = open;
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const canDragOpenRef = useRef(canDragOpen);
  canDragOpenRef.current = canDragOpen;
  const hasContextMenuRef = useRef(hasContextMenu);
  hasContextMenuRef.current = hasContextMenu;

  const cancelAnims = useCallback(() => {
    for (const a of animsRef.current.splice(0)) {
      a.onfinish = null;
      a.cancel();
    }
  }, []);

  const clearInline = useCallback((instantCss = false) => {
    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (instantCss) {
      if (panel) panel.style.transition = 'none';
      if (backdrop) backdrop.style.transition = 'none';
    }
    if (panel) {
      panel.style.transform = '';
      panel.style.visibility = '';
      panel.style.willChange = '';
    }
    if (backdrop) {
      backdrop.style.opacity = '';
      backdrop.style.visibility = '';
    }
    if (instantCss && panel) {
      // Flush the settled pose without re-triggering the CSS exit transition or visibility delay.
      void panel.offsetWidth;
    }
    if (panel) panel.style.transition = '';
    if (backdrop) backdrop.style.transition = '';
  }, []);

  // Once React commits `open`, drop any active WAAPI/inline overrides so the open
  // panel carries zero `transform` (preserving `position: fixed` descendant menus).
  useLayoutEffect(() => {
    const instant = fromDragRef.current;
    fromDragRef.current = false;
    cancelAnims();
    clearInline(instant);
  }, [open, cancelAnims, clearInline]);

  // Remount children on every close so transient menu/rename state starts clean.
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    if (!open) setEpoch((e) => e + 1);
  }, [open]);

  const animateDrawer = useCallback((
    fromOffsetPx: number,
    toOffsetPx: number,
    fromOpacity: number,
    toOpacity: number,
    durationMs: number,
    onFinish: () => void,
  ) => {
    cancelAnims();
    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (!panel || prefersReducedMotion() || typeof panel.animate !== 'function') {
      clearInline();
      onFinish();
      return;
    }
    const timing: KeyframeAnimationOptions = {
      duration: durationMs,
      easing: DRAWER_EASING,
      fill: 'both',
    };
    const pAnim = panel.animate(
      [
        { transform: `translate3d(${pxStr(fromOffsetPx)}, 0, 0)` },
        { transform: `translate3d(${pxStr(toOffsetPx)}, 0, 0)` },
      ],
      timing,
    );
    panel.style.transform = '';
    const list: Animation[] = [pAnim];
    if (backdrop && typeof backdrop.animate === 'function') {
      list.push(
        backdrop.animate(
          [{ opacity: fromOpacity }, { opacity: toOpacity }],
          timing,
        ),
      );
      backdrop.style.opacity = '';
    }
    animsRef.current = list;
    pAnim.onfinish = () => {
      if (animsRef.current[0] !== pAnim) return;
      onFinish();
    };
  }, [cancelAnims, clearInline]);

  useEffect(() => {
    if (!isMobile) return;
    let drag: DrawerDrag | null = null;

    function detach() {
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchCancel);
    }

    function findTouch(list: TouchList, id: number): Touch | undefined {
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c && c.identifier === id) return c;
      }
      return undefined;
    }

    function onTouchStart(e: TouchEvent) {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      if (!t) return;
      const rtl = isRtlDoc();
      const target = t.target instanceof Element ? t.target : null;

      if (openRef.current) {
        if (target?.closest('[role="slider"]')) return;
        const width = panelRef.current?.offsetWidth || DRAWER_FALLBACK_WIDTH;
        drag = {
          id: t.identifier,
          mode: 'close',
          startX: t.clientX,
          startY: t.clientY,
          lockOriginX: t.clientX,
          lastX: t.clientX,
          lastTime: performance.now(),
          velocity: 0,
          travel: 0,
          width,
          rtl,
          locked: null,
        };
      } else {
        if (!canDragOpenRef.current || !onOpenRef.current) return;
        if (hasOpenOverlay() || hasContextMenuRef.current?.() || hasOpenSwipeRow()) return;
        const inEdge = rtl
          ? t.clientX >= window.innerWidth - BACK_SWIPE_EDGE_PX
          : t.clientX <= BACK_SWIPE_EDGE_PX;
        if (!inEdge) {
          if (!target || target.closest('input, textarea, [contenteditable="true"], [data-swipe-step]')) return;
          if (!target.closest('[data-drawer-swipe]')) return;
        }
        const width = panelRef.current?.offsetWidth || DRAWER_FALLBACK_WIDTH;
        drag = {
          id: t.identifier,
          mode: 'open',
          startX: t.clientX,
          startY: t.clientY,
          lockOriginX: t.clientX,
          lastX: t.clientX,
          lastTime: performance.now(),
          velocity: 0,
          travel: 0,
          width,
          rtl,
          locked: null,
        };
      }

      window.addEventListener('touchmove', onTouchMove, { passive: false });
      window.addEventListener('touchend', onTouchEnd, { passive: true });
      window.addEventListener('touchcancel', onTouchCancel, { passive: true });
    }

    function applyProgress(d: DrawerDrag) {
      const panel = panelRef.current;
      const backdrop = backdropRef.current;
      const clamped = Math.max(0, Math.min(d.width, d.travel));
      const closedSign = d.rtl ? 1 : -1;
      const offsetPx = d.mode === 'open'
        ? closedSign * (d.width - clamped)
        : closedSign * clamped;
      const opacity = d.mode === 'open'
        ? clamped / d.width
        : 1 - clamped / d.width;
      if (panel) {
        panel.style.transition = 'none';
        panel.style.visibility = 'visible';
        panel.style.willChange = 'transform';
        panel.style.transform = `translate3d(${pxStr(offsetPx)}, 0, 0)`;
      }
      if (backdrop) {
        backdrop.style.transition = 'none';
        backdrop.style.visibility = 'visible';
        backdrop.style.opacity = opacity.toFixed(3);
      }
    }

    function onTouchMove(e: TouchEvent) {
      const d = drag;
      if (!d) return;
      const t = findTouch(e.changedTouches, d.id);
      if (!t) return;
      // Positive `along` moves toward the gesture's goal (opening or closing).
      const goalSign = d.mode === 'open' ? (d.rtl ? -1 : 1) : (d.rtl ? 1 : -1);
      const rawAlong = (t.clientX - d.startX) * goalSign;
      const absDy = Math.abs(t.clientY - d.startY);

      if (d.locked === null) {
        if (Math.abs(rawAlong) < DRAWER_LOCK_PX && absDy < DRAWER_LOCK_PX) return;
        if (rawAlong <= 0 || rawAlong <= absDy * DRAWER_DOMINANCE) {
          d.locked = 'v';
          drag = null;
          detach();
          return;
        }
        d.locked = 'h';
        d.lockOriginX = t.clientX - goalSign * Math.min(rawAlong, DRAWER_LOCK_PX);
        cancelAnims();
        if (d.mode === 'open') dismissSoftKeyboard();
      }

      if (d.locked !== 'h') return;
      if (e.cancelable) e.preventDefault();

      const now = performance.now();
      const dt = now - d.lastTime;
      if (dt > 0) {
        d.velocity = ((t.clientX - d.lastX) * goalSign) / dt;
        d.lastX = t.clientX;
        d.lastTime = now;
      }
      d.travel = Math.max(0, Math.min(d.width, (t.clientX - d.lockOriginX) * goalSign));
      applyProgress(d);
    }

    function finish(cancelled: boolean) {
      const d = drag;
      drag = null;
      detach();
      if (!d || d.locked !== 'h') return;

      const velocity = performance.now() - d.lastTime > 80 ? 0 : d.velocity;
      const commit = !cancelled && resolveBackSwipeRelease(d.travel, d.width, velocity);
      const closedSign = d.rtl ? 1 : -1;
      const currentOffset = d.mode === 'open'
        ? closedSign * (d.width - d.travel)
        : closedSign * d.travel;
      const currentOpacity = d.mode === 'open'
        ? d.travel / d.width
        : 1 - d.travel / d.width;

      if (d.mode === 'open') {
        if (commit) {
          const dur = finishSwipeDurationMs(d.travel, d.width, velocity);
          animateDrawer(currentOffset, 0, currentOpacity, 1, dur, () => {
            fromDragRef.current = true;
            onOpenRef.current?.();
          });
        } else {
          animateDrawer(currentOffset, closedSign * d.width, currentOpacity, 0, DRAWER_SETTLE_MS, () => {
            cancelAnims();
            clearInline(true);
          });
        }
      } else if (commit) {
        const dur = finishSwipeDurationMs(d.travel, d.width, velocity);
        animateDrawer(currentOffset, closedSign * d.width, currentOpacity, 0, dur, () => {
          fromDragRef.current = true;
          onCloseRef.current();
        });
      } else {
        animateDrawer(currentOffset, 0, currentOpacity, 1, DRAWER_SETTLE_MS, () => {
          cancelAnims();
          clearInline(true);
        });
      }
    }

    function onTouchEnd(e: TouchEvent) {
      if (drag && findTouch(e.changedTouches, drag.id)) finish(false);
    }
    function onTouchCancel() {
      finish(true);
    }

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      detach();
      cancelAnims();
    };
  }, [isMobile, animateDrawer, cancelAnims, clearInline]);

  if (!isMobile) return null;
  return (
    // pointer-events-none so the full-viewport container never eats taps;
    // the backdrop and panel opt back in below.
    <div className="lg:hidden fixed inset-0 z-30 flex pointer-events-none select-none" aria-hidden={!open}>
      <div
        ref={backdropRef}
        className={`absolute inset-0 bg-black/50 backdrop-blur-sm ${
          open
            ? 'opacity-100 pointer-events-auto [transition:opacity_200ms_cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none'
            : 'opacity-0 invisible [transition:opacity_200ms_cubic-bezier(0.32,0.72,0,1),visibility_0s_200ms] motion-reduce:transition-none'
        }`}
        onClick={onClose}
      />
      {/* `relative` is required so the sidebar paints above the backdrop.
          Open, the panel carries no translate: even a zero one makes it the
          containing block of every `position: fixed` descendant, and the
          menus inside it (All options, a folder's "...", the tag menu) place
          themselves in viewport coordinates. */}
      <div
        ref={panelRef}
        className={`pn-mac-drawer relative flex h-full w-72 bg-surface-0 shadow-2xl flex-col pointer-events-auto ${
          open
            ? 'visible [transition:transform_200ms_cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none'
            : '[transform:translateX(-100%)] rtl:[transform:translateX(100%)] invisible [transition:transform_200ms_cubic-bezier(0.32,0.72,0,1),visibility_0s_200ms] motion-reduce:transition-none'
        }`}
      >
        <div key={epoch} className="flex h-full w-full flex-col">
          {children}
        </div>
      </div>
    </div>
  );
}
