import { useState, useEffect } from 'react';

/** Matches Tailwind's `lg` breakpoint (1024px). Below that = mobile. */
const MQ = '(max-width: 1023px)';

/**
 * Matches a touch-first device. Same `(hover: none)` heuristic as
 * `isSoftKeyboardDevice()` in `softKeyboard.ts` and the `(hover: hover)`
 * blocks in `index.css`, so one device means one thing across the app.
 */
const TOUCH_MQ = '(hover: none)';

export function useMediaQuery(query: string): boolean {
  // A place with no matchMedia (a test's jsdom) reads as no match.
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false
  );

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(query);
    if (!mql || typeof mql.addEventListener !== 'function') return;
    const handler = (e: MediaQueryListEvent) => setMatches(e.matches);
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }, [query]);

  return matches;
}

/**
 * A width test below `lg`. A narrow desktop window counts too.
 */
export function useIsMobile(): boolean {
  return useMediaQuery(MQ);
}

/** Keep narrow touch screens out of the iOS form assistant's field chain.
 *  A narrow desktop window still needs its normal keyboard navigation. */
export function useMobileTabIndex(): -1 | undefined {
  return useMediaQuery(`${MQ} and ${TOUCH_MQ}`) ? -1 : undefined;
}

/** The phone layout: below the md breakpoint, where an open item fills the
 *  screen, at any height. */
export function useIsPhoneLayout(): boolean {
  return useMediaQuery('(max-width: 767px)');
}

/** True inside a desktop browser extension page/popup (`chrome-extension:`,
 *  `moz-extension:`, `safari-web-extension:`). The popup is narrow by design
 *  (~380 px), so phone-width checks must keep its anchored desktop dropdowns. */
export function isBrowserExtension(protocol?: string): boolean {
  const proto = protocol ?? (typeof location !== 'undefined' ? location.protocol : '');
  return /(?:-|^)extension:$/.test(proto);
}

/** Matches Tailwind's `sm` breakpoint (640px). Below that, floating windows already fill the screen.
 *  Always `false` inside the desktop browser extension, which is desktop-only. */
export function useIsSmallScreen(): boolean {
  const small = useMediaQuery('(max-width: 639px)');
  return small && !isBrowserExtension();
}

/** The phone bar is on screen: below the md breakpoint, and taller than the 320px
 *  at which the bar hides. */
export function useHasPhoneBar(): boolean {
  return useMediaQuery('(max-width: 767px) and (min-height: 321px)');
}

/** The bottom bar holds Menu and Ninja: wherever the sidebar is a drawer
 *  (under 1024 px) and the window is tall enough for a bar at all. The list
 *  headers then draw neither. */
export function useMenuInBar(): boolean {
  return useMediaQuery('(max-width: 1023px) and (min-height: 321px)');
}

/** A mouse or trackpad is the main pointer: the test the editor's own
 *  touch-only controls hide on (the undo and redo pair of the tag row). */
export function useHasFinePointer(): boolean {
  return useMediaQuery('(hover: hover) and (pointer: fine)');
}

/** A window with the desktop footer: wide and tall enough for it (the
 *  breakpoint FullFooter and the pinned counts line share). */
export function useHasDesktopFooter(): boolean {
  return useMediaQuery('(min-width: 768px) and (min-height: 501px)');
}

/**
 * True on a touch-first device. Use it for an affordance only a finger has: a chip
 * row with a hidden sideways scrollbar, which a pointer cannot scroll.
 */
export function useIsTouchDevice(): boolean {
  return useMediaQuery(TOUCH_MQ);
}

/**
 * The same question outside React, asked at the moment it matters: a DOM
 * listener and a ProseMirror plugin both decide what a click means, and
 * neither can hold a hook. Asking per event also means a tablet that gains
 * a mouse is not stuck with the answer from boot.
 */
export function isTouchPointer(): boolean {
  try {
    return window.matchMedia(TOUCH_MQ).matches;
  } catch {
    return false;
  }
}
