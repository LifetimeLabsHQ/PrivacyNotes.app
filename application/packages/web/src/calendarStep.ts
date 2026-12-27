import { useEffect, useLayoutEffect, useRef } from 'react';
import { EDGE_START_PX, OPEN_DISTANCE_PX, SWIPE_DOMINANCE } from './useEdgeSwipe';
import { hasOpenOverlay } from './useEscapeToClose';
import { swallowNextTouchClick } from './usePopoverPosition';

/**
 * How a calendar steps to the next or the previous month, week or day besides
 * its arrows: the wheel and a finger's swipe. Both go through the host's own
 * step, so the title and Show today follow as for an arrow.
 */

/** Only a new Today press should move a month the user can scroll by hand. */
export function useMonthToday(gridRef: React.RefObject<HTMLElement | null>, todaySignal?: number) {
  const lastTodaySignal = useRef(todaySignal);
  useLayoutEffect(() => {
    if (lastTodaySignal.current === todaySignal) return;
    lastTodaySignal.current = todaySignal;
    const grid = gridRef.current;
    const cell = grid?.querySelector('[data-cell][aria-current="date"]');
    if (!grid || !cell) return;
    // The sticky weekday row covers the top of a scrolled month.
    const top = grid.firstElementChild!.getBoundingClientRect().bottom;
    const bottom = grid.getBoundingClientRect().bottom;
    const row = cell.getBoundingClientRect();
    if (row.top < top || row.height > bottom - top) grid.scrollTop += row.top - top;
    else if (row.bottom > bottom) grid.scrollTop += row.bottom - bottom;
  }, [gridRef, todaySignal]);
}

// One wheel turn is one step. A trackpad flick sends a long run of small
// deltas; the run must add up to a step, and after a step the rest of the run
// is ignored until a short pause. A mouse wheel turned on and on repeats after
// WHEEL_REPEAT_MS; a flick's momentum, whose deltas fade under half of the
// run's largest delta, does not.
const WHEEL_STEP_PX = 40;
const WHEEL_PAUSE_MS = 120;
const WHEEL_REPEAT_MS = 450;

/**
 * The wheel over a calendar steps it: down or away is next, up is previous.
 * `canStep` lets a host keep the wheel for its own scroll (a large month taller
 * than its pane, or an overflowing popover). `enabled = false` adds no
 * non-passive listener, so an inline mini-calendar never blocks column scrolling.
 */
export function useWheelStep(ref: React.RefObject<HTMLElement | null>, onStep: (n: 1 | -1) => void, canStep?: (el: HTMLElement) => boolean, enabled = true) {
  const latest = useRef({ onStep, canStep });
  latest.current = { onStep, canStep };
  useEffect(() => {
    if (!enabled) return;
    const el = ref.current;
    if (!el) return;
    let sum = 0;
    let last = -Infinity;
    let stepped = -Infinity;
    let stepDelta = 0;
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      // A part inside the header that is no place to change the month (the
      // day counter's strip) is marked and left alone.
      if (e.target instanceof Element && e.target.closest('[data-no-wheel-step]')) return;
      if (latest.current.canStep && !latest.current.canStep(el)) return;
      e.preventDefault();
      const now = e.timeStamp;
      const delta = e.deltaMode === 0 ? e.deltaY : e.deltaY * 16;
      if (now - last > WHEEL_PAUSE_MS) { sum = 0; stepped = -Infinity; stepDelta = 0; }
      last = now;
      stepDelta = Math.max(stepDelta, Math.abs(delta));
      if (now - stepped < WHEEL_REPEAT_MS || (stepped > -Infinity && Math.abs(delta) < stepDelta / 2)) return;
      sum += delta;
      if (Math.abs(sum) < WHEEL_STEP_PX) return;
      latest.current.onStep(sum > 0 ? 1 : -1);
      sum = 0;
      stepped = now;
    };
    // Not passive: the page under the calendar must not scroll as well.
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [ref, enabled]);
}

// The swipe decides on release, then the new period slides in; nothing
// follows the finger and no neighbor peeks.
/** The new period's slide in, from the side the finger came from. */
const SLIDE_MS = 180;
const SLIDE_PX = 32;

/** Parts that keep a touch for themselves: fields, sliders and a bar's end grip. */
const OWN_TOUCH = 'input, textarea, select, [contenteditable="true"], [role="slider"], [data-drag-handle]';

type Point = { x: number; y: number };

/** What a released touch asks for: 1 the next period, -1 the previous one, 0
 *  nothing. Left is next and right is previous, mirrored in a right-to-left
 *  document. A start near either screen edge belongs to the drawer and the
 *  system Back gesture; the travel must be long and mostly sideways, so a
 *  scroll never steps. */
export function swipeStep(from: Point, to: Point, width: number, rtl = false): -1 | 0 | 1 {
  if (from.x <= EDGE_START_PX || from.x >= width - EDGE_START_PX) return 0;
  const dx = to.x - from.x;
  const dy = Math.abs(to.y - from.y);
  if (Math.abs(dx) < OPEN_DISTANCE_PX || Math.abs(dx) <= dy * SWIPE_DOMINANCE) return 0;
  return (dx < 0) !== rtl ? 1 : -1;
}

/** True when a part from the touched one up to the surface scrolls sideways. */
function scrollsSideways(from: Element, surface: HTMLElement): boolean {
  for (let node: Element | null = from; node; node = node.parentElement) {
    const { overflowX } = getComputedStyle(node);
    if ((overflowX === 'auto' || overflowX === 'scroll') && node.scrollWidth > node.clientWidth + 1) return true;
    if (node === surface) break;
  }
  return false;
}

/** `side` 1: the new period comes in from the right. No slide under reduced motion. */
function slideIn(el: HTMLElement, side: 1 | -1) {
  if (typeof el.animate !== 'function' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  el.animate(
    [{ transform: `translateX(${side * SLIDE_PX}px)`, opacity: 0.4 }, { transform: 'none', opacity: 1 }],
    { duration: SLIDE_MS, easing: 'ease-out' },
  );
}

/**
 * Steps the calendar whose days are `ref` on a finger's sideways swipe, touch
 * only. The surface carries `data-swipe-step`, which the list pane's drawer
 * swipe leaves alone. No step under an overlay, from a dragged or held item, or
 * when `canStep` says no. The click after a swipe is swallowed.
 */
export function useSwipeStep(ref: React.RefObject<HTMLElement | null>, onStep: (n: 1 | -1) => void, canStep?: () => boolean) {
  const latest = useRef({ onStep, canStep });
  latest.current = { onStep, canStep };
  // The surface can change under one host: the phone's strip and month share
  // one MonthGrid, whose grid element changes with the view. Every commit
  // checks which element it is and moves the listeners along.
  const bound = useRef<{ el: HTMLElement; off: () => void } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (bound.current?.el === el) return;
    bound.current?.off();
    bound.current = el ? { el, off: listen(el, latest) } : null;
  });
  useEffect(() => () => {
    bound.current?.off();
    bound.current = null;
  }, []);
}

function listen(el: HTMLElement, latest: { current: { onStep: (n: 1 | -1) => void; canStep?: () => boolean } }): () => void {
  el.dataset.swipeStep = '';
  el.style.touchAction = 'pan-y';
  let start: (Point & { id: number }) | null = null;
  const free = () => !hasOpenOverlay() && (latest.current.canStep?.() ?? true);
  const cancel = () => { start = null; };
  const down = (e: TouchEvent) => {
    start = null;
    // One finger: a second one cancels.
    const t = e.touches[0];
    if (e.touches.length !== 1 || !t || !(e.target instanceof Element)) return;
    if (e.target.closest(OWN_TOUCH) || scrollsSideways(e.target, el) || !free()) return;
    start = { x: t.clientX, y: t.clientY, id: t.identifier };
  };
  const up = (e: TouchEvent) => {
    const s = start;
    start = null;
    const t = s && Array.from(e.changedTouches).find((c) => c.identifier === s.id);
    if (!s || !t) return;
    const n = swipeStep(s, { x: t.clientX, y: t.clientY }, window.innerWidth, getComputedStyle(el).direction === 'rtl');
    if (!n || !free()) return;
    swallowNextTouchClick();
    latest.current.onStep(n);
    slideIn(el, t.clientX < s.x ? 1 : -1);
  };
  el.addEventListener('touchstart', down, { passive: true });
  el.addEventListener('touchend', up, { passive: true });
  el.addEventListener('touchcancel', cancel, { passive: true });
  // An item dragged, or held into its menu, is no swipe.
  el.addEventListener('dragstart', cancel);
  el.addEventListener('contextmenu', cancel);
  return () => {
    el.removeEventListener('touchstart', down);
    el.removeEventListener('touchend', up);
    el.removeEventListener('touchcancel', cancel);
    el.removeEventListener('dragstart', cancel);
    el.removeEventListener('contextmenu', cancel);
    delete el.dataset.swipeStep;
    el.style.touchAction = '';
  };
}
