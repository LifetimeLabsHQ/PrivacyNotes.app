import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { dismissSoftKeyboard } from './softKeyboard';
import { findTouch, prefersReducedMotion, pxStr } from './usePhoneNoteTransition';

const SWIPE_DOWN_LOCK_PX = 6;
const SWIPE_DOWN_DOMINANCE = 1.3;
export const SWIPE_DOWN_COMMIT_RATIO = 0.24;
export const SWIPE_DOWN_COMMIT_MAX_PX = 140;
export const SWIPE_DOWN_FLICK_VELOCITY = 0.35;
const SWIPE_DOWN_EASING = 'cubic-bezier(0.32, 0.72, 0, 1)';
const SWIPE_DOWN_CANCEL_MS = 200;
const SWIPE_DOWN_EXIT_MS = 210;

/** Decide whether a released downward sheet drag commits dismiss or springs back. */
export function resolveSwipeDownRelease(
  offsetPx: number,
  panelHeight: number,
  velocityPxPerMs: number,
): boolean {
  if (panelHeight <= 0) return false;
  if (velocityPxPerMs >= SWIPE_DOWN_FLICK_VELOCITY && offsetPx >= 24) return true;
  if (velocityPxPerMs <= -SWIPE_DOWN_FLICK_VELOCITY) return false;
  const threshold = Math.min(SWIPE_DOWN_COMMIT_MAX_PX, panelHeight * SWIPE_DOWN_COMMIT_RATIO);
  return offsetPx >= threshold;
}

/** True when an ancestor inside `boundary` disables browser touch gestures (drawing or canvas surfaces). */
function hasTouchNoneInside(target: Element | null, boundary: HTMLElement): boolean {
  let node: Element | null = target;
  while (node && node !== boundary.parentElement) {
    if (window.getComputedStyle(node).touchAction === 'none') return true;
    if (node === boundary) break;
    node = node.parentElement;
  }
  return false;
}

/** True when any scrollable ancestor inside `boundary` is scrolled down past the top. */
function isScrolledDownInside(target: Element | null, boundary: HTMLElement, explicitScroll?: HTMLElement | null): boolean {
  if (explicitScroll && explicitScroll.scrollTop > 1) return true;
  let node: Element | null = target;
  while (node && node !== boundary.parentElement) {
    if (node.scrollHeight > node.clientHeight + 2) {
      const style = window.getComputedStyle(node);
      if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && node.scrollTop > 1) {
        return true;
      }
    }
    if (node === boundary) break;
    node = node.parentElement;
  }
  return false;
}

interface DownDrag {
  id: number;
  startX: number;
  startY: number;
  lockOriginY: number;
  lastY: number;
  lastTime: number;
  velocity: number;
  dy: number;
  locked: null | 'v' | 'h';
}

export interface UseSwipeDownDismissArgs {
  enabled: boolean;
  panelRef: RefObject<HTMLElement | null>;
  backdropRef?: RefObject<HTMLElement | null>;
  scrollRef?: RefObject<HTMLElement | null>;
  /** Selector for a header/handle region that always accepts swipe-down even while the body is scrolled. */
  handleSelector?: string;
  /** Optional dynamic block check (e.g. a child modal sits above this sheet). */
  isBlocked?: () => boolean;
  onDismiss: () => void;
}

/**
 * Interactive 1:1 swipe-down-to-dismiss for phone sheets and modals.
 * Drags from `[data-sheet-handle]` anytime, or from the body when scrolled to the top.
 * Runs imperatively with zero React re-renders and clears every transform at rest.
 */
export function useSwipeDownDismiss({
  enabled,
  panelRef,
  backdropRef,
  scrollRef,
  handleSelector = '[data-sheet-handle]',
  isBlocked,
  onDismiss,
}: UseSwipeDownDismissArgs) {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const isBlockedRef = useRef(isBlocked);
  isBlockedRef.current = isBlocked;
  const animsRef = useRef<Animation[]>([]);

  const cancelAnims = useCallback(() => {
    for (const a of animsRef.current.splice(0)) {
      a.onfinish = null;
      a.cancel();
    }
  }, []);

  const clearInline = useCallback(() => {
    const panel = panelRef.current;
    const backdrop = backdropRef?.current;
    if (panel) {
      panel.style.transform = '';
      panel.style.willChange = '';
    }
    if (backdrop) {
      backdrop.style.opacity = '';
    }
  }, [panelRef, backdropRef]);

  useEffect(() => {
    if (!enabled) {
      cancelAnims();
      clearInline();
      return;
    }
    const panel = panelRef.current;
    if (!panel) return;
    let drag: DownDrag | null = null;

    function detach() {
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchCancel);
    }

    function animateTo(fromY: number, toY: number, fromOp: number, toOp: number, durationMs: number, onFinish: () => void) {
      cancelAnims();
      const curPanel = panelRef.current;
      const curBackdrop = backdropRef?.current;
      if (!curPanel || prefersReducedMotion() || typeof curPanel.animate !== 'function') {
        clearInline();
        onFinish();
        return;
      }
      const timing: KeyframeAnimationOptions = {
        duration: durationMs,
        easing: SWIPE_DOWN_EASING,
        fill: 'both',
      };
      const pAnim = curPanel.animate(
        [
          { transform: `translate3d(0, ${pxStr(fromY)}, 0)` },
          { transform: `translate3d(0, ${pxStr(toY)}, 0)` },
        ],
        timing,
      );
      curPanel.style.transform = '';
      const list: Animation[] = [pAnim];
      if (curBackdrop && typeof curBackdrop.animate === 'function') {
        list.push(
          curBackdrop.animate([{ opacity: fromOp }, { opacity: toOp }], timing),
        );
        curBackdrop.style.opacity = '';
      }
      animsRef.current = list;
      pAnim.onfinish = () => {
        if (animsRef.current[0] !== pAnim) return;
        onFinish();
      };
    }

    function onTouchStart(e: TouchEvent) {
      if (e.touches.length !== 1 || isBlockedRef.current?.()) return;
      const t = e.touches[0];
      if (!t) return;
      const target = t.target instanceof Element ? t.target : null;
      const onHandle = !!target?.closest(handleSelector);
      if (!onHandle) {
        if (target?.closest('input, textarea, select, [contenteditable="true"], [role="slider"], [data-swipe-step], [data-no-swipe-dismiss]')) return;
        if (hasTouchNoneInside(target, panel!)) return;
        if (isScrolledDownInside(target, panel!, scrollRef?.current)) return;
      }
      drag = {
        id: t.identifier,
        startX: t.clientX,
        startY: t.clientY,
        lockOriginY: t.clientY,
        lastY: t.clientY,
        lastTime: performance.now(),
        velocity: 0,
        dy: 0,
        locked: null,
      };
      window.addEventListener('touchmove', onTouchMove, { passive: false });
      window.addEventListener('touchend', onTouchEnd, { passive: true });
      window.addEventListener('touchcancel', onTouchCancel, { passive: true });
    }

    function onTouchMove(e: TouchEvent) {
      const d = drag;
      if (!d) return;
      const t = findTouch(e.changedTouches, d.id);
      if (!t) return;
      const rawDy = t.clientY - d.startY;
      const absDx = Math.abs(t.clientX - d.startX);

      if (d.locked === null) {
        if (Math.abs(rawDy) < SWIPE_DOWN_LOCK_PX && absDx < SWIPE_DOWN_LOCK_PX) return;
        if (rawDy <= 0 || rawDy <= absDx * SWIPE_DOWN_DOMINANCE) {
          d.locked = 'h';
          drag = null;
          detach();
          return;
        }
        d.locked = 'v';
        d.lockOriginY = t.clientY - Math.min(rawDy, SWIPE_DOWN_LOCK_PX);
        cancelAnims();
        dismissSoftKeyboard();
      }

      if (d.locked !== 'v') return;
      if (e.cancelable) e.preventDefault();

      const now = performance.now();
      const dt = now - d.lastTime;
      if (dt > 0) {
        d.velocity = (t.clientY - d.lastY) / dt;
        d.lastY = t.clientY;
        d.lastTime = now;
      }
      const dy = Math.max(0, t.clientY - d.lockOriginY);
      d.dy = dy;
      const curPanel = panelRef.current;
      const curBackdrop = backdropRef?.current;
      const h = Math.max(1, curPanel?.offsetHeight || window.innerHeight);
      if (curPanel) {
        curPanel.style.willChange = 'transform';
        curPanel.style.transform = `translate3d(0, ${pxStr(dy)}, 0)`;
      }
      if (curBackdrop) {
        curBackdrop.style.opacity = Math.max(0.15, 1 - (dy / h) * 0.85).toFixed(3);
      }
    }

    function finish(cancelled: boolean) {
      const d = drag;
      drag = null;
      detach();
      if (!d || d.locked !== 'v') return;

      const curPanel = panelRef.current;
      const h = Math.max(1, curPanel?.offsetHeight || window.innerHeight);
      const velocity = performance.now() - d.lastTime > 80 ? 0 : d.velocity;
      const commit = !cancelled && resolveSwipeDownRelease(d.dy, h, velocity);
      const currentOp = Math.max(0.15, 1 - (d.dy / h) * 0.85);

      if (commit) {
        const remaining = Math.max(0, h - d.dy);
        const dur = Math.max(120, Math.min(SWIPE_DOWN_EXIT_MS, Math.round((remaining / h) * SWIPE_DOWN_EXIT_MS)));
        animateTo(d.dy, h, currentOp, 0, dur, () => {
          onDismissRef.current();
        });
      } else {
        animateTo(d.dy, 0, currentOp, 1, SWIPE_DOWN_CANCEL_MS, () => {
          cancelAnims();
          clearInline();
        });
      }
    }

    function onTouchEnd(e: TouchEvent) {
      if (drag && findTouch(e.changedTouches, drag.id)) finish(false);
    }
    function onTouchCancel() {
      finish(true);
    }

    panel.addEventListener('touchstart', onTouchStart, { passive: true });
    return () => {
      panel.removeEventListener('touchstart', onTouchStart);
      detach();
      cancelAnims();
      clearInline();
    };
  }, [enabled, panelRef, backdropRef, scrollRef, handleSelector, cancelAnims, clearInline]);
}
