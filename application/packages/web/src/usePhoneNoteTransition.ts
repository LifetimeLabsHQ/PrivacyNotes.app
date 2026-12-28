import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { pushAndroidPredictiveBackHandlers } from './androidBack';
import { requestLeaveVaultEdit } from './editorMergeGuard';
import { dismissSoftKeyboard } from './softKeyboard';

/** Width of the screen-edge hit zone for interactive swipe-back on touch devices. */
export const BACK_SWIPE_EDGE_PX = 36;
/** Horizontal travel required before claiming a touch over scroll/tap. */
const BACK_SWIPE_LOCK_PX = 6;
/** Horizontal-to-vertical ratio required to lock into swipe-back. */
const BACK_SWIPE_DOMINANCE = 1.3;
/** Fraction of viewport width past which releasing commits back navigation. */
export const BACK_SWIPE_COMMIT_RATIO = 0.3;
/** Flick velocity (px/ms) that commits or cancels even short of the distance threshold. */
export const BACK_SWIPE_FLICK_VELOCITY = 0.32;

const ENTER_DURATION_MS = 260;
const EXIT_DURATION_MS = 240;
const CANCEL_DURATION_MS = 220;
const LIST_PARALLAX_PCT = 24;
const SCRIM_MAX_OPACITY = 0.14;
/** Native iOS navigation push/pop deceleration curve: instant takeoff, smooth landing. */
const SLIDE_EASING = 'cubic-bezier(0.32, 0.72, 0, 1)';

export type PhoneTransitionPhase = 'idle' | 'enter' | 'drag' | 'exit' | 'cancel';

/** Decide whether a released swipe-back commits or snaps back. */
export function resolveBackSwipeRelease(
  offsetPx: number,
  viewportWidth: number,
  velocityPxPerMs: number,
): boolean {
  if (viewportWidth <= 0) return false;
  if (velocityPxPerMs >= BACK_SWIPE_FLICK_VELOCITY && offsetPx >= 18) return true;
  if (velocityPxPerMs <= -BACK_SWIPE_FLICK_VELOCITY) return false;
  return offsetPx >= viewportWidth * BACK_SWIPE_COMMIT_RATIO;
}

/** Scale the remaining slide-out time to the remaining distance and flick speed. */
export function finishSwipeDurationMs(
  offsetPx: number,
  viewportWidth: number,
  velocityPxPerMs: number,
): number {
  if (viewportWidth <= 0) return EXIT_DURATION_MS;
  const remaining = Math.max(0, viewportWidth - Math.max(0, offsetPx));
  const proportional = Math.round((remaining / viewportWidth) * EXIT_DURATION_MS);
  const byVelocity = velocityPxPerMs > 0.5 ? Math.round(remaining / velocityPxPerMs) : proportional;
  return Math.max(120, Math.min(260, Math.min(proportional, byVelocity)));
}

/** Map Android predictive-back progress (0..1) to an editor slide offset in px. */
export function predictiveBackOffsetPx(progress: number, viewportWidth: number): number {
  if (viewportWidth <= 0) return 0;
  const clamped = Math.max(0, Math.min(1, progress));
  return Math.round(viewportWidth * 0.78 * clamped);
}

/** True when the user's OS or browser prefers reduced motion. */
export function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** True when the document root is laid out right-to-left. */
export function isRtlDoc(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
}

function hasScrolledHorizontalAncestor(el: Element | null, _rtl: boolean): boolean {
  let node: Element | null = el;
  while (node && node !== document.body) {
    if (node.scrollWidth > node.clientWidth + 2) {
      const style = window.getComputedStyle(node);
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') {
        // Check this scroller's own direction so LTR islands (e.g. code blocks)
        // inside an RTL document still block swipe-back when scrolled.
        const nodeRtl = style.direction === 'rtl';
        if (nodeRtl ? node.scrollLeft < -1 : node.scrollLeft > 1) return true;
      }
    }
    node = node.parentElement;
  }
  return false;
}

/** Format a sub-pixel CSS px string cleanly for `translate3d`. */
export function pxStr(n: number): string {
  return `${Number(n.toFixed(2))}px`;
}

export function findTouch(list: TouchList, id: number): Touch | undefined {
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c && c.identifier === id) return c;
  }
  return undefined;
}

interface TouchDragState {
  id: number;
  startX: number;
  startY: number;
  lockOriginX: number;
  lastX: number;
  lastTime: number;
  velocity: number;
  dx: number;
  dir: 1 | -1;
  locked: null | 'h' | 'v';
}

interface AnimationSpec {
  fromDx: number;
  toDx: number;
  dir: 1 | -1;
  durationMs: number;
  onFinish: () => void;
}

export interface UsePhoneNoteTransitionArgs {
  enabled: boolean;
  paneOccupied: boolean;
  localReadDone: boolean;
  blocked: boolean;
  /** Dynamic block check run at touch/back start (e.g. open overlay or non-topmost modal). */
  isBlocked: () => boolean;
  canPredictiveBack: () => boolean;
  onCloseImmediate: () => void;
  shellRef: RefObject<HTMLDivElement | null>;
  listRef: RefObject<HTMLElement | null>;
  scrimRef: RefObject<HTMLDivElement | null>;
  editorRef: RefObject<HTMLElement | null>;
}

/**
 * Interactive edge swipe-back, Android predictive-back progress, and crisp
 * slide transitions between the list and open editor on phones (< md).
 * Runs entirely imperatively through `data-pn-slide` and Web Animations so
 * gestures trigger zero React re-renders and leave zero transforms at rest.
 */
export function usePhoneNoteTransition({
  enabled,
  paneOccupied,
  localReadDone,
  blocked,
  isBlocked,
  canPredictiveBack,
  onCloseImmediate,
  shellRef,
  listRef,
  scrimRef,
  editorRef,
}: UsePhoneNoteTransitionArgs) {
  const phaseRef = useRef<PhoneTransitionPhase>('idle');
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const occupiedRef = useRef(paneOccupied);
  occupiedRef.current = paneOccupied;
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  const isBlockedRef = useRef(isBlocked);
  isBlockedRef.current = isBlocked;
  const canPredictiveBackRef = useRef(canPredictiveBack);
  canPredictiveBackRef.current = canPredictiveBack;
  const closeRef = useRef(onCloseImmediate);
  closeRef.current = onCloseImmediate;

  const runningAnimsRef = useRef<Animation[]>([]);
  const predictiveRef = useRef<{ active: boolean; dx: number; dir: 1 | -1 }>({ active: false, dx: 0, dir: 1 });

  const setSlideAttr = useCallback((on: boolean) => {
    const shell = shellRef.current;
    if (!shell) return;
    if (on) shell.dataset.pnSlide = 'on';
    else delete shell.dataset.pnSlide;
  }, [shellRef]);

  const cancelAnimations = useCallback(() => {
    for (const anim of runningAnimsRef.current.splice(0)) {
      anim.onfinish = null;
      anim.cancel();
    }
  }, []);

  const clearInlineStyles = useCallback(() => {
    const editor = editorRef.current;
    const list = listRef.current;
    const scrim = scrimRef.current;
    if (editor) {
      editor.style.transform = '';
      editor.style.willChange = '';
      editor.style.boxShadow = '';
    }
    if (list) {
      list.style.transform = '';
      list.style.willChange = '';
    }
    if (scrim) {
      scrim.style.opacity = '';
    }
  }, [editorRef, listRef, scrimRef]);

  const resetToIdle = useCallback(() => {
    phaseRef.current = 'idle';
    cancelAnimations();
    clearInlineStyles();
    setSlideAttr(false);
  }, [cancelAnimations, clearInlineStyles, setSlideAttr]);

  const applyDragPose = useCallback((dx: number, dir: 1 | -1) => {
    const editor = editorRef.current;
    const list = listRef.current;
    const scrim = scrimRef.current;
    const width = Math.max(1, editor?.offsetWidth || window.innerWidth);
    const p = Math.max(0, Math.min(1, dx / width));
    if (editor) {
      editor.style.willChange = 'transform';
      editor.style.transform = `translate3d(${pxStr(dir * dx)}, 0, 0)`;
      editor.style.boxShadow = dir > 0
        ? '-10px 0 28px rgba(0, 0, 0, 0.14)'
        : '10px 0 28px rgba(0, 0, 0, 0.14)';
    }
    if (list) {
      list.style.willChange = 'transform';
      const parallax = -dir * LIST_PARALLAX_PCT * (1 - p);
      list.style.transform = `translate3d(${parallax.toFixed(2)}%, 0, 0)`;
    }
    if (scrim) {
      scrim.style.opacity = ((1 - p) * SCRIM_MAX_OPACITY).toFixed(3);
    }
  }, [editorRef, listRef, scrimRef]);

  const playAnimation = useCallback((spec: AnimationSpec) => {
    cancelAnimations();
    setSlideAttr(true);
    const editor = editorRef.current;
    const list = listRef.current;
    const scrim = scrimRef.current;
    if (!editor || typeof editor.animate !== 'function') {
      spec.onFinish();
      return;
    }
    const width = Math.max(1, editor.offsetWidth || window.innerWidth);
    const fromP = Math.max(0, Math.min(1, spec.fromDx / width));
    const toP = Math.max(0, Math.min(1, spec.toDx / width));

    editor.style.willChange = 'transform';
    editor.style.boxShadow = spec.dir > 0
      ? '-10px 0 28px rgba(0, 0, 0, 0.14)'
      : '10px 0 28px rgba(0, 0, 0, 0.14)';

    const timing: KeyframeAnimationOptions = {
      duration: spec.durationMs,
      easing: SLIDE_EASING,
      fill: 'both',
    };
    const editorAnim = editor.animate(
      [
        { transform: `translate3d(${pxStr(spec.dir * spec.fromDx)}, 0, 0)` },
        { transform: `translate3d(${pxStr(spec.dir * spec.toDx)}, 0, 0)` },
      ],
      timing,
    );
    // Clear inline drag transform after starting the Web Animation so there is no gap frame.
    editor.style.transform = '';

    const anims: Animation[] = [editorAnim];
    if (list && typeof list.animate === 'function') {
      list.style.willChange = 'transform';
      const fromPar = (-spec.dir * LIST_PARALLAX_PCT * (1 - fromP)).toFixed(2);
      const toPar = (-spec.dir * LIST_PARALLAX_PCT * (1 - toP)).toFixed(2);
      anims.push(
        list.animate(
          [
            { transform: `translate3d(${fromPar}%, 0, 0)` },
            { transform: `translate3d(${toPar}%, 0, 0)` },
          ],
          timing,
        ),
      );
      list.style.transform = '';
    }
    if (scrim && typeof scrim.animate === 'function') {
      anims.push(
        scrim.animate(
          [
            { opacity: Number(((1 - fromP) * SCRIM_MAX_OPACITY).toFixed(3)) },
            { opacity: Number(((1 - toP) * SCRIM_MAX_OPACITY).toFixed(3)) },
          ],
          timing,
        ),
      );
      scrim.style.opacity = '';
    }
    runningAnimsRef.current = anims;
    editorAnim.onfinish = () => {
      if (runningAnimsRef.current[0] !== editorAnim) return;
      spec.onFinish();
    };
  }, [cancelAnimations, editorRef, listRef, scrimRef, setSlideAttr]);

  const animateCancel = useCallback((fromDx: number, dir: 1 | -1) => {
    if (prefersReducedMotion()) {
      resetToIdle();
      return;
    }
    phaseRef.current = 'cancel';
    playAnimation({
      fromDx,
      toDx: 0,
      dir,
      durationMs: CANCEL_DURATION_MS,
      onFinish: () => resetToIdle(),
    });
  }, [playAnimation, resetToIdle]);

  const runSlideOut = useCallback((startDx: number, dir: 1 | -1, velocity: number) => {
    const width = Math.max(1, editorRef.current?.offsetWidth || window.innerWidth);
    const durationMs = startDx > 0
      ? finishSwipeDurationMs(startDx, width, velocity)
      : EXIT_DURATION_MS;
    phaseRef.current = 'exit';
    playAnimation({
      fromDx: startDx,
      toDx: width,
      dir,
      durationMs,
      onFinish: () => {
        // Keep the finished off-screen pose until `paneOccupied` flips false, or reset if unchanged.
        closeRef.current();
        if (!occupiedRef.current) resetToIdle();
        else phaseRef.current = 'idle';
      },
    });
  }, [editorRef, playAnimation, resetToIdle]);

  const requestAnimatedClose = useCallback(() => {
    const pred = predictiveRef.current;
    const fromPredictive = pred.active;
    const predDx = pred.dx;
    const predDir = pred.dir;
    pred.active = false;
    pred.dx = 0;

    if (!enabledRef.current || !occupiedRef.current || prefersReducedMotion()) {
      resetToIdle();
      closeRef.current();
      return;
    }
    if (phaseRef.current === 'exit') return;
    const dir: 1 | -1 = fromPredictive ? predDir : isRtlDoc() ? -1 : 1;
    const startDx = fromPredictive ? predDx : 0;

    if (requestLeaveVaultEdit(() => runSlideOut(0, dir, 0))) {
      if (fromPredictive) animateCancel(predDx, dir);
      return;
    }
    dismissSoftKeyboard();
    runSlideOut(startDx, dir, 0);
  }, [animateCancel, resetToIdle, runSlideOut]);

  // Enter transition when opening a note from a live phone list, and cleanup on close.
  const prevOccupiedRef = useRef(paneOccupied);
  const prevLoadedRef = useRef(localReadDone);
  useLayoutEffect(() => {
    const wasOccupied = prevOccupiedRef.current;
    const wasLoaded = prevLoadedRef.current;
    prevOccupiedRef.current = paneOccupied;
    prevLoadedRef.current = localReadDone;

    if (!enabled || !paneOccupied) {
      predictiveRef.current.active = false;
      resetToIdle();
      return;
    }
    if (!wasOccupied && wasLoaded && !prefersReducedMotion()) {
      const dir: 1 | -1 = isRtlDoc() ? -1 : 1;
      const width = Math.max(1, editorRef.current?.offsetWidth || window.innerWidth);
      phaseRef.current = 'enter';
      playAnimation({
        fromDx: width,
        toDx: 0,
        dir,
        durationMs: ENTER_DURATION_MS,
        onFinish: () => resetToIdle(),
      });
    }
  }, [enabled, paneOccupied, localReadDone, editorRef, playAnimation, resetToIdle]);

  // Touch left-edge swipe-back (iOS and mobile browsers).
  useEffect(() => {
    if (!enabled || !paneOccupied || blocked) return;
    let drag: TouchDragState | null = null;

    function detachMoveListeners() {
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchCancel);
    }

    function onTouchStart(e: TouchEvent) {
      if (e.touches.length !== 1) return;
      if (phaseRef.current === 'exit' || isBlockedRef.current()) return;
      const t = e.touches[0];
      if (!t) return;
      const rtl = isRtlDoc();
      const inEdge = rtl
        ? t.clientX >= window.innerWidth - BACK_SWIPE_EDGE_PX
        : t.clientX <= BACK_SWIPE_EDGE_PX;
      if (!inEdge) return;
      const target = t.target instanceof Element ? t.target : null;
      if (target?.closest('[role="slider"], [data-swipe-step], .pn-cover--positioning')) return;
      if (hasScrolledHorizontalAncestor(target, rtl)) return;

      drag = {
        id: t.identifier,
        startX: t.clientX,
        startY: t.clientY,
        lockOriginX: t.clientX,
        lastX: t.clientX,
        lastTime: performance.now(),
        velocity: 0,
        dx: 0,
        dir: rtl ? -1 : 1,
        locked: null,
      };
      // Attach non-passive touchmove only for edge touches so normal scrolling stays native-fast.
      window.addEventListener('touchmove', onTouchMove, { passive: false });
      window.addEventListener('touchend', onTouchEnd, { passive: true });
      window.addEventListener('touchcancel', onTouchCancel, { passive: true });
    }

    function onTouchMove(e: TouchEvent) {
      const d = drag;
      if (!d) return;
      const t = findTouch(e.changedTouches, d.id);
      if (!t) return;
      const rawDx = (t.clientX - d.startX) * d.dir;
      const absDy = Math.abs(t.clientY - d.startY);

      if (d.locked === null) {
        if (Math.abs(rawDx) < BACK_SWIPE_LOCK_PX && absDy < BACK_SWIPE_LOCK_PX) return;
        if (rawDx <= 0 || rawDx <= absDy * BACK_SWIPE_DOMINANCE) {
          d.locked = 'v';
          drag = null;
          detachMoveListeners();
          return;
        }
        d.locked = 'h';
        // Anchor drag origin where horizontal motion locked so the pane moves from 0 without a jump.
        d.lockOriginX = t.clientX - d.dir * Math.min(rawDx, BACK_SWIPE_LOCK_PX);
        cancelAnimations();
        dismissSoftKeyboard();
        phaseRef.current = 'drag';
        setSlideAttr(true);
      }

      if (d.locked !== 'h') return;
      if (e.cancelable) e.preventDefault();

      const now = performance.now();
      const dt = now - d.lastTime;
      if (dt > 0) {
        d.velocity = ((t.clientX - d.lastX) * d.dir) / dt;
        d.lastX = t.clientX;
        d.lastTime = now;
      }
      const dx = Math.max(0, (t.clientX - d.lockOriginX) * d.dir);
      d.dx = dx;
      applyDragPose(dx, d.dir);
    }

    function finish(cancelled: boolean) {
      const d = drag;
      drag = null;
      detachMoveListeners();
      if (!d || d.locked !== 'h') return;
      const width = Math.max(1, editorRef.current?.offsetWidth || window.innerWidth);
      // A finger that paused to peek before lifting is not a flick.
      const velocity = performance.now() - d.lastTime > 80 ? 0 : d.velocity;
      const shouldCommit = !cancelled && resolveBackSwipeRelease(d.dx, width, velocity);
      if (!shouldCommit) {
        animateCancel(d.dx, d.dir);
        return;
      }
      if (requestLeaveVaultEdit(() => runSlideOut(0, d.dir, 0))) {
        animateCancel(d.dx, d.dir);
        return;
      }
      runSlideOut(d.dx, d.dir, velocity);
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
      detachMoveListeners();
    };
  }, [enabled, paneOccupied, blocked, animateCancel, applyDragPose, cancelAnimations, editorRef, runSlideOut, setSlideAttr]);

  // Android predictive-back progress from MainActivity.kt (API 34+ gesture nav).
  useEffect(() => {
    if (!enabled) return;
    return pushAndroidPredictiveBackHandlers({
      onStart: (swipeEdge) => {
        if (!occupiedRef.current || blockedRef.current || phaseRef.current === 'exit') return;
        if (isBlockedRef.current() || !canPredictiveBackRef.current()) return;
        cancelAnimations();
        dismissSoftKeyboard();
        const dir: 1 | -1 = swipeEdge === 1 ? -1 : 1;
        predictiveRef.current = { active: true, dx: 0, dir };
        phaseRef.current = 'drag';
        setSlideAttr(true);
        applyDragPose(0, dir);
      },
      onProgress: (progress, swipeEdge) => {
        const pred = predictiveRef.current;
        if (!pred.active) return;
        const dir: 1 | -1 = swipeEdge === 1 ? -1 : 1;
        const width = Math.max(1, editorRef.current?.offsetWidth || window.innerWidth);
        const dx = predictiveBackOffsetPx(progress, width);
        pred.dir = dir;
        pred.dx = dx;
        applyDragPose(dx, dir);
      },
      onCancel: () => {
        const pred = predictiveRef.current;
        if (!pred.active) return;
        const { dx, dir } = pred;
        pred.active = false;
        pred.dx = 0;
        animateCancel(dx, dir);
      },
    });
  }, [enabled, animateCancel, applyDragPose, cancelAnimations, editorRef, setSlideAttr]);

  useEffect(() => () => {
    resetToIdle();
  }, [resetToIdle]);

  return {
    getPhase: () => phaseRef.current,
    requestAnimatedClose,
  };
}
