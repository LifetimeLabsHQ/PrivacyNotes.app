/**
 * Render a generous first slice of a long list and extend it as the end comes into
 * view, bounding the initial work apart from item windowing. It is NOT a cap: every
 * row stays reachable, and the list's own `length` still drives empty states and totals.
 */
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

const INITIAL = 100;
const STEP = 100;
/** Distance from the end, in px, that pulls in the next slice. Roughly two
 *  screens, so rows commit before the user can scroll past where they end. */
const MARGIN_PX = 1200;

export interface ProgressiveReveal {
  /** How many rows to render. Slice the list with this. */
  visible: number;
  /** Pixels reserved by one spacer for the unrevealed rows. */
  reserved: number;
  /** Attach to the scroll container's `onScroll`. */
  onScroll: (el: HTMLElement, total: number) => void;
  /** Call when the list becomes a DIFFERENT list - a new view, search or
   *  filter. Not on content changes: that array is rebuilt on every edit, and
   *  resetting there would yank a user scrolled deep back to the first slice
   *  because they typed a character. An optional saved count restores that
   *  slice exactly, without the extra buffer used by ensure. */
  reset: (count?: number) => void;
  /** Grow to cover a row that must be on screen, e.g. an already-selected one.
   *  Only ever grows, so it cannot undo a reset. */
  ensure: (index: number) => void;
}

export function useProgressiveReveal(initialCount?: () => number | undefined, tailHeights?: Float64Array): ProgressiveReveal {
  const [visible, setVisible] = useState(() => Math.max(INITIAL, initialCount?.() ?? INITIAL));

  // Keep a thumb dragged to the end there when measured rows replace their estimates.
  const end = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (end.current) end.current.scrollTop = end.current.scrollHeight - end.current.clientHeight;
    end.current = null;
  }, [visible]);
  const reserved = tailHeights?.[visible] ?? 0;
  const onScroll = useCallback((el: HTMLElement, total: number) => {
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    end.current = reserved > 0 && distance <= 1 ? el : null;
    if (distance >= reserved + MARGIN_PX) return;
    // A thumb drag can cross several slices without another scroll event.
    setVisible((c) => {
      if (c >= total) return c;
      let next = c + STEP;
      while (tailHeights && next < total && distance < tailHeights[next]! + MARGIN_PX) next += STEP;
      return next;
    });
  }, [reserved, tailHeights]);

  const reset = useCallback((count = INITIAL) => setVisible(Math.max(INITIAL, count)), []);
  const ensure = useCallback((index: number) => {
    setVisible((c) => (index >= c ? index + STEP : c));
  }, []);

  return { visible, reserved, onScroll, reset, ensure };
}
