import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { computeScrollPage, type ScrollPage } from '../pageNumbers';

/** Travel that counts as a scroll in one direction; less is a jitter. */
const STEP_PX = 8;
/** Near the top of a note the bar is always on screen. */
const TOP_PX = 8;
/** A scroll the arrow started ends on `scrollend`; this only covers a browser
 *  that never sends it. A smooth scroll down a long note runs for seconds. */
const HOLD_MS = 5000;
/** The desktop jump pill fades out this long after the last scroll. */
const SHOWN_MS = 2000;

type BarState = { away: boolean; lastY: number };

/**
 * One scroll position in, the phone bar's next state out. Down sends the bar
 * away, up brings it back, and so do the top and the end of the note.
 *
 * The bar floats over the note and slides, so leaving never changes the
 * column's height (#1255). It still only leaves while more than its own
 * height of text remains below: in the last stretch, and in the bounce past
 * the end, it stays on screen instead of flickering away and back.
 */
export function stepBarAway(s: BarState, y: number, maxY: number, barH: number): BarState {
  if (y <= TOP_PX) return { away: false, lastY: y };
  if (s.away && maxY - y <= 2) return { away: false, lastY: y };
  const dy = y - s.lastY;
  if (Math.abs(dy) < STEP_PX) return s;
  if (dy < 0) return { away: false, lastY: y };
  return { away: s.away || maxY - y > barH + STEP_PX, lastY: y };
}

/** The one jump arrow on offer: none ('short'), Go to end ('reading') or
 *  Go to top ('end'). */
export type NoteSpot = 'short' | 'reading' | 'end';

type SpotState = { spot: NoteSpot; lastY: number };

/**
 * One scroll position in, the arrow's next state out. A note taller than one
 * and a half screens offers an arrow; a shorter one has little to jump over.
 * The screen is the window (`screenH`), as a reader counts it, not the
 * editor's scroll area, which the header and the bars make smaller. `viewH`
 * is that scroll area, and it sizes the half-screen zones at the two ends.
 * The arrow points the way the reader is heading: up offers the top, down
 * offers the end. The two ends decide on their own: the last half screen
 * always offers the top and the first half screen the end, where the other
 * jump would go nowhere. A move under the step keeps the arrow, so a jitter
 * never flips it.
 */
export function stepNoteSpot(s: SpotState, y: number, maxY: number, viewH: number, screenH: number): SpotState {
  if (maxY + viewH <= screenH * 1.5) return { spot: 'short', lastY: y };
  if (maxY - y <= viewH / 2) return { spot: 'end', lastY: y };
  if (y <= viewH / 2) return { spot: 'reading', lastY: y };
  const dy = y - s.lastY;
  if (Math.abs(dy) < STEP_PX) return { spot: s.spot === 'short' ? 'reading' : s.spot, lastY: s.lastY };
  return { spot: dy < 0 ? 'end' : 'reading', lastY: y };
}

/**
 * The open note's scroll, read for the chrome around it:
 * - `away`: the phone bar has stepped aside while the note is read (only
 *   with `hideBar`). `bar` is the bar's box, measured as it would leave.
 * - `spot`: which jump arrow the note offers, if any.
 * - `scrolling`: the note moved in the last two seconds, or `keepShown`
 *   holds the desktop pill on screen (the pointer is on it).
 * - `scrollTo`: the arrow's jump. It keeps the bar on screen while it runs: a
 *   scroll asked for from the bar is not a sign that the bar should go.
 * `resetKey` starts over for the next note.
 */
export function useNoteScroll(
  scroller: HTMLElement | null,
  hideBar: boolean,
  resetKey: unknown,
  bar: RefObject<HTMLElement | null>,
): {
  away: boolean;
  vimBar: boolean;
  spot: NoteSpot;
  scrolling: boolean;
  keepShown: (on: boolean) => void;
  scrollTo: (where: 'top' | 'end') => void;
} {
  const [away, setAway] = useState(false);
  const [vimBar, setVimBar] = useState(false);
  const [spot, setSpot] = useState<NoteSpot>('short');
  const holdUntil = useRef(0);
  const [scrolling, setScrolling] = useState(false);
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pinned = useRef(false);
  const settle = useCallback(() => {
    clearTimeout(idle.current);
    idle.current = setTimeout(() => { if (!pinned.current) setScrolling(false); }, SHOWN_MS);
  }, []);
  const keepShown = useCallback((on: boolean) => {
    pinned.current = on;
    if (on) { clearTimeout(idle.current); setScrolling(true); } else settle();
  }, [settle]);
  useEffect(() => () => clearTimeout(idle.current), []);
  useEffect(() => {
    setAway(false);
    setScrolling(false);
    pinned.current = false;
    if (!scroller) {
      setSpot('short');
      setVimBar(false);
      return;
    }
    const parent = scroller.parentElement;
    let s: BarState = { away: false, lastY: scroller.scrollTop };
    let j: SpotState = { spot: 'short', lastY: scroller.scrollTop };
    const syncVimBar = () => {
      const shown = hideBar && !!parent?.querySelector('[data-pn-vim-bar]');
      setVimBar(shown);
      if (shown) {
        s = { away: false, lastY: scroller.scrollTop };
        setAway(false);
      }
    };
    syncVimBar();
    // Only watch for the vim mode bar when the phone bar can hide, and ignore
    // mutations inside the scrolling text column so typing never queries DOM.
    const mo = hideBar && parent && typeof MutationObserver !== 'undefined'
      ? new MutationObserver((records) => {
        if (records.some((r) => !scroller.contains(r.target))) syncVimBar();
      })
      : null;
    if (mo && parent) mo.observe(parent, { childList: true, subtree: true });
    const measure = () => {
      j = stepNoteSpot(j, scroller.scrollTop, scroller.scrollHeight - scroller.clientHeight, scroller.clientHeight, window.innerHeight);
      setSpot(j.spot);
    };
    const onScroll = () => {
      measure();
      setScrolling(true);
      settle();
      if (!hideBar) return;
      // Under the vim mode bar (its holder beside the column) the bar stays:
      // leaving moved the pane's foot, and vim's last line never moves.
      if (Date.now() < holdUntil.current || scroller.parentElement?.querySelector('[data-pn-vim-bar]')) {
        if (s.away) setAway(false);
        s = { away: false, lastY: scroller.scrollTop };
        return;
      }
      const next = stepBarAway(s, scroller.scrollTop, scroller.scrollHeight - scroller.clientHeight, bar.current?.offsetHeight ?? 0);
      if (next.away !== s.away) setAway(next.away);
      s = next;
    };
    const onScrollEnd = () => { holdUntil.current = 0; };
    // Typing makes a note long without a scroll, and a pane resize changes how
    // long it is, so both boxes are watched too.
    const ro = new ResizeObserver(measure);
    ro.observe(scroller);
    if (scroller.firstElementChild) ro.observe(scroller.firstElementChild);
    measure();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    scroller.addEventListener('scrollend', onScrollEnd);
    return () => {
      mo?.disconnect();
      ro.disconnect();
      scroller.removeEventListener('scroll', onScroll);
      scroller.removeEventListener('scrollend', onScrollEnd);
    };
  }, [scroller, hideBar, resetKey, bar, settle]);
  const scrollTo = useCallback((where: 'top' | 'end') => {
    if (!scroller) return;
    holdUntil.current = Date.now() + HOLD_MS;
    scroller.scrollTo({ top: where === 'top' ? 0 : scroller.scrollHeight, behavior: 'smooth' });
  }, [scroller]);
  return { away: hideBar && away && !vimBar, vimBar: hideBar && !!scroller && vimBar, spot: scroller ? spot : 'short', scrolling, keepShown, scrollTo };
}

/**
 * Live viewport-based page position (`{ current, total }`) for a scrolling
 * note pane (editor footer and Full screen mode, GitHub #944). Attaches no
 * listeners when `enabled` is false.
 */
export function useScrollPage(
  scroller: HTMLElement | null,
  enabled: boolean,
  resetKey: unknown,
): ScrollPage | null {
  const [page, setPage] = useState<ScrollPage | null>(null);

  useEffect(() => {
    if (!enabled || !scroller) {
      setPage(null);
      return;
    }
    let frame = 0;
    const measure = () => {
      const next = computeScrollPage(scroller.scrollTop, scroller.clientHeight, scroller.scrollHeight);
      setPage((prev) => (prev && prev.current === next.current && prev.total === next.total ? prev : next));
    };
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    ro?.observe(scroller);
    if (scroller.firstElementChild) ro?.observe(scroller.firstElementChild);
    scroller.addEventListener('scroll', schedule, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      ro?.disconnect();
      scroller.removeEventListener('scroll', schedule);
    };
  }, [scroller, enabled, resetKey]);

  return enabled && scroller ? page : null;
}
