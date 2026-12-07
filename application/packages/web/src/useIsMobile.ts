import { useState, useEffect } from 'react';

/** Matches Tailwind's `lg` breakpoint (1024px). Below that = mobile. */
const MQ = '(max-width: 1023px)';

/**
 * Matches a touch-first device. Same `(hover: none)` heuristic as
 * `isSoftKeyboardDevice()` in `softKeyboard.ts` and the `(hover: hover)`
 * blocks in `index.css`, so one device means one thing across the app.
 */
const TOUCH_MQ = '(hover: none)';

function useMediaQuery(query: string): boolean {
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
 * Returns `true` when the viewport is below the `lg` breakpoint.
 *
 * Primary use: set `tabIndex={-1}` on inputs so iOS Safari doesn't
 * show the prev/next form-assistant toolbar above the keyboard.
 * Users can still tap to focus - only the automatic tab chain is
 * removed.
 *
 * This is a WIDTH test, so a desktop window narrowed below `lg` counts as
 * mobile. For an affordance that needs a finger rather than a small
 * viewport, use `useIsTouchDevice()` instead.
 */
export function useIsMobile(): boolean {
  return useMediaQuery(MQ);
}

/**
 * Returns `true` on a touch-first device (phone, tablet), `false` wherever
 * there is a mouse or a trackpad.
 *
 * Use it for an affordance only a finger has. The case it was built for:
 * a chip row that scrolls sideways with its scrollbar hidden. A finger
 * swipes it; a pointer cannot reach it at all, because the scrollbar is
 * gone and a vertical wheel does not move a horizontal scroller.
 * Spec: docs/internal/design/ui-patterns.md section 85 (hidden sideways scroll).
 */
/** The phone bar is on screen: below the md breakpoint, where an open item
 *  fills the screen, and taller than the 320px at which the bar hides. */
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

export function useHasPhoneBar(): boolean {
  return useMediaQuery('(max-width: 767px) and (min-height: 321px)');
}

/** The bottom bar holds Menu and Ninja: wherever the sidebar is a drawer
 *  (under 1024 px) and the window is tall enough for a bar at all. The list
 *  headers then draw neither. Spec: docs/internal/design/ui-patterns.md section 137 */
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
