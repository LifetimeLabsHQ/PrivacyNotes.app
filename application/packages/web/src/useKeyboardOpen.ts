/**
 * useKeyboardOpen - detects whether the on-screen keyboard is visible.
 *
 * Uses the Visual Viewport API: stores the maximum observed viewport
 * height as a baseline, then checks if the current height is
 * significantly smaller (keyboard eating space). This works on iOS
 * Safari where `window.innerHeight` also shrinks when the keyboard
 * opens, making a simple `innerHeight - vv.height` delta unreliable.
 *
 * Returns `false` on desktop or when the API isn't available.
 *
 * The same baseline is published as `--pn-stable-vh`, the viewport height with
 * no keyboard in the way. Anything sized against the viewport that must not
 * move while someone types reads that instead of a viewport unit, because
 * `interactive-widget=resizes-content` in index.html resizes the layout
 * viewport itself: on Android every unit, `svh` included, follows the keyboard
 * down.
 *
 * While the keyboard is open it also publishes `--pn-app-h`, the height
 * left above the keyboard, which the app shell takes as its height. Android
 * resizes the layout itself (`interactive-widget=resizes-content`), so there
 * it changes nothing. iOS lays the keyboard over the layout and then moves
 * the whole page up to show the caret, which carried the header and the
 * format bar off the screen (GitHub #449). With the shell cut to the visible
 * area the page has nothing to move: it is put back at the top, and the
 * caret is kept in view by scrolling the note instead.
 * In the iOS app the native side also pins the page (`scroll_pin.rs`): the
 * move and the reset here made the whole view jump in a short note (GitHub #767).
 */

import { useEffect, useRef, useState, type RefObject } from 'react';
import { detectPlatform } from './devices/platform';
import { scrollParentOf } from './scrollParent';
import { isSoftKeyboardUp, setSoftKeyboardUp } from './softKeyboard';

/**
 * True on Android (native app or Android browser), where
 * `interactive-widget=resizes-content` resizes the layout viewport itself when
 * the soft keyboard rises. Guarded for non-DOM environments.
 */
export function isAndroidViewport(): boolean {
  return (
    (typeof window !== 'undefined' && detectPlatform() === 'android') ||
    (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent))
  );
}

/**
 * Full-viewport height class for top-level scrollable shells (onboarding, lock
 * screen). On iOS the webview pins document scroll (`scroll_pin.rs`) and
 * overlays the keyboard without shrinking `100dvh`, so the shell scrolls
 * internally and tracks `--pn-app-h` while the keyboard is up. On Android
 * `interactive-widget=resizes-content` already resizes `100dvh`, and also
 * tracking `--pn-app-h` closes the keyboard on input (`SettingsWindow.tsx`).
 */
export function keyboardViewportHeightClass(): string {
  return isAndroidViewport() ? 'h-dvh' : 'h-[var(--pn-app-h,100dvh)]';
}

/** Number of currently mounted `useKeyboardOpen` consumers. Only the last one
 *  to unmount clears `--pn-app-h` and `softKeyboardUp`, so transient shells
 *  (onboarding, lock screen) never leak keyboard state after unmount while
 *  secondary consumers inside `NotesView` never clobber the main shell. */
let activeKeyboardHooks = 0;

const THRESHOLD = 150;

/** Styles that decide where a textarea wraps its text, copied onto the measuring copy. */
const MIRROR_STYLES = [
  'box-sizing', 'width', 'direction', 'font-family', 'font-size', 'font-weight', 'font-style',
  'letter-spacing', 'word-spacing', 'line-height', 'text-transform', 'text-indent', 'tab-size',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
];

/**
 * The caret's line inside a textarea, in viewport coordinates. A textarea has
 * no range to measure, so an invisible copy with the same width and font lays
 * out the text up to the caret, and a marker at its end gives the line.
 */
function textareaCaretRect(el: HTMLTextAreaElement): { top: number; bottom: number } {
  const cs = getComputedStyle(el);
  // A title scrolls horizontally. Wrapping its text would invent another line.
  if (cs.whiteSpace === 'nowrap') return el.getBoundingClientRect();
  const mirror = document.createElement('div');
  for (const p of MIRROR_STYLES) mirror.style.setProperty(p, cs.getPropertyValue(p));
  mirror.style.cssText += ';position:absolute;top:0;left:-9999px;visibility:hidden;white-space:pre-wrap;overflow-wrap:break-word;border-style:solid';
  mirror.textContent = el.value.slice(0, el.selectionDirection === 'backward' ? el.selectionStart : el.selectionEnd);
  const mark = document.createElement('span');
  mark.textContent = '​';
  mirror.appendChild(mark);
  document.body.appendChild(mirror);
  const line = mark.getBoundingClientRect();
  const offset = line.top - mirror.getBoundingClientRect().top;
  mirror.remove();
  const top = el.getBoundingClientRect().top + offset - el.scrollTop;
  return { top, bottom: top + line.height };
}

const STICKY_BAR_VARS = ['--pn-tagrow-h', '--pn-editor-toolbar-h', '--pn-notice-h'] as const;

const KEYBOARD_LIFT = '--pn-keyboard-lift';
const KEYBOARD_OVERHANG = '--pn-keyboard-overhang';
let caretColumnObserver: ResizeObserver | undefined;
let caretObservedColumn: HTMLElement | undefined;

function resetKeyboardPan() {
  caretColumnObserver?.disconnect();
  caretColumnObserver = undefined;
  caretObservedColumn = undefined;
  document.documentElement.style.removeProperty(KEYBOARD_LIFT);
  document.documentElement.style.removeProperty(KEYBOARD_OVERHANG);
}

function handleKeyboardFocusOut(e: FocusEvent) {
  const next = e.relatedTarget;
  const shell = next instanceof HTMLElement ? next.closest('.pn-shell-root') : null;
  if (next instanceof HTMLElement && shell && next.closest('.pn-shell-root .pn-shell-panes') && !insideFixedOverlay(next, shell)) return;
  resetKeyboardPan();
}

function resetKeyboardFrame() {
  document.documentElement.style.removeProperty('--pn-app-h');
  resetKeyboardPan();
}

// Fixed overlays (Settings, modals) do not move when the background shell lifts.
function insideFixedOverlay(el: HTMLElement, shell: Element): boolean {
  if (el.closest('.pn-mac-modal-backdrop, [role="dialog"]')) return true;
  for (let node: HTMLElement | null = el; node && node !== shell; node = node.parentElement) {
    if (getComputedStyle(node).position === 'fixed') return true;
  }
  return false;
}

// Landscape Safari can leave less room than the header alone. Make space for
// one line inside the clipped shell. A deep field still scrolls in its column.
function makeCaretRoom(el: HTMLElement, rect: { top: number; bottom: number }, columnTop?: number, col?: HTMLElement) {
  const style = document.documentElement.style;
  const height = parseFloat(style.getPropertyValue('--pn-app-h'));
  const line = rect.bottom - rect.top;
  const shell = el.closest('.pn-shell-root');
  if (!height || line <= 0 || el !== document.activeElement || !shell || !el.closest('.pn-shell-root .pn-shell-panes')) return 0;
  if (insideFixedOverlay(el, shell)) return 0;

  // The bottom format bar lives outside the scroller. If even one line and
  // the bar cannot both fit, let the keyboard cover the bar until dismissal.
  const row = col?.parentElement?.lastElementChild;
  const bar = row && row !== col && row.querySelector('.pn-toolbar-bottom') ? row.getBoundingClientRect().height : 0;
  const overhang = height < bar + line + 2 ? bar : 0;
  const available = height - bar + overhang;
  const previous = parseFloat(style.getPropertyValue(KEYBOARD_LIFT)) || 0;
  const needed = previous + (columnTop ?? rect.top) + line;
  let lift = 0;
  if (needed > available) {
    const gap = Math.max(0, Math.min(12, Math.floor((available - line) / 2)));
    const banners = shell.querySelector('.pn-mac-banners');
    lift = Math.max(banners?.getBoundingClientRect().height ?? 0, Math.ceil(needed - available + (col ? 2 * gap : gap)));
  }
  if (lift === previous && overhang === (parseFloat(style.getPropertyValue(KEYBOARD_OVERHANG)) || 0)) return 0;
  const before = el.getBoundingClientRect().top;
  style.setProperty(KEYBOARD_LIFT, lift ? `${lift}px` : '');
  style.setProperty(KEYBOARD_OVERHANG, overhang ? `${overhang}px` : '');
  const delta = el.getBoundingClientRect().top - before;
  // Never leave the shell lifted if lifting did not move the active field.
  if (lift > previous && delta === 0) {
    style.setProperty(KEYBOARD_LIFT, previous ? `${previous}px` : '');
    return 0;
  }
  // The footer can leave after the first keyboard layout, resizing the column.
  if (col && lift && typeof ResizeObserver !== 'undefined') {
    if (caretObservedColumn !== col) {
      caretColumnObserver?.disconnect();
      caretColumnObserver = new ResizeObserver(keepCaretVisible);
      caretColumnObserver.observe(col);
      caretObservedColumn = col;
    }
  } else if (!lift && caretColumnObserver) {
    caretColumnObserver.disconnect();
    caretColumnObserver = undefined;
    caretObservedColumn = undefined;
  }
  return delta;
}

// Only sticky bars written on wrappers strictly inside `col` cover `col`
// (outer pane bars do not cover nested scrollers such as split preview).
// Sticky or fixed descendants of `col` stay put when `col` scrolls, so skip them.
export function scrollKeyboardCaret(el: HTMLElement, rect: { top: number; bottom: number }) {
  if (!el.parentElement) return;
  const col = scrollParentOf(el.parentElement);
  // Scrolling the page fires another visualViewport scroll and shakes the page.
  const page = col === document.scrollingElement || col === document.documentElement || col === document.body;
  const heights: Partial<Record<(typeof STICKY_BAR_VARS)[number], number>> = {};
  for (let node: HTMLElement | null = el; node && node !== col; node = node.parentElement) {
    const pos = getComputedStyle(node).position;
    if (pos === 'fixed') return;
    if (pos === 'sticky') {
      makeCaretRoom(el, rect, undefined, page ? undefined : col);
      return;
    }
    if (page) continue;
    for (const name of STICKY_BAR_VARS) {
      if (heights[name] !== undefined) continue;
      const value = node.style.getPropertyValue(name).trim();
      if (value) heights[name] = parseFloat(value) || 0;
    }
  }
  if (page) {
    makeCaretRoom(el, rect);
    return;
  }
  const bars = (heights['--pn-tagrow-h'] ?? 0)
    + (heights['--pn-editor-toolbar-h'] ?? 0)
    + (heights['--pn-notice-h'] ?? 0);
  let box = col.getBoundingClientRect();
  const shift = makeCaretRoom(el, rect, box.top + bars, col);
  if (shift) {
    box = col.getBoundingClientRect();
    rect = { top: rect.top + shift, bottom: rect.bottom + shift };
  }
  const top = box.top + bars;
  if (top >= box.bottom || rect.bottom <= rect.top) return;

  // Leave room for the line itself even in a one-line pane. Round away from
  // the covered edge because WebKit can quantize scrollTop to whole pixels.
  const spare = box.bottom - top - (rect.bottom - rect.top);
  const margin = Math.max(0, Math.min(24, Math.floor(spare / 2)));
  if (rect.top < top || spare < 1) col.scrollTop = Math.max(0, col.scrollTop + Math.floor(rect.top - top - margin));
  else if (rect.bottom > box.bottom - margin) col.scrollTop += Math.ceil(rect.bottom - box.bottom + margin);
}

function keepCaretVisible() {
  if (!isSoftKeyboardUp()) return;
  const el = document.activeElement as HTMLElement | null;
  if (!el || el === document.body || el.closest('[inert]')) {
    resetKeyboardPan();
    return;
  }
  let rect: { top: number; bottom: number };
  if (el instanceof HTMLTextAreaElement) {
    rect = textareaCaretRect(el);
  } else if (el instanceof HTMLInputElement) {
    rect = el.getBoundingClientRect();
  } else if (el.isContentEditable) {
    const sel = window.getSelection();
    if (!sel?.rangeCount || !sel.focusNode || !el.contains(sel.focusNode)) return;
    // A selection can span the entire note. Only its moving end needs to fit.
    const range = document.createRange();
    range.setStart(sel.focusNode, sel.focusOffset);
    range.collapse(true);
    let caret = range.getBoundingClientRect();
    // A caret on an empty line has no box, so the line's own element is
    // measured instead: its `<br>`, or the node the caret sits in (GitHub #624).
    if (!caret.height) {
      const node = sel.focusNode;
      const child = node?.childNodes[sel.focusOffset];
      const line = child instanceof Element ? child : node instanceof Element ? node : node?.parentElement;
      // The editable root is the whole note, not a line.
      if (!line || line === el) return;
      caret = line.getBoundingClientRect();
      if (!caret.height) return;
    }
    rect = caret;
  } else {
    return;
  }
  scrollKeyboardCaret(el, rect);
}

export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  const maxHeight = useRef(0);
  const lastWidth = useRef(0);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;

    const publish = () => {
      document.documentElement.style.setProperty('--pn-stable-vh', `${maxHeight.current}px`);
    };

    // Seed with the largest of innerHeight, current viewport height, and any
    // previously measured stable height so lazily mounted overlays (like Ninja)
    // still recognize an already-open Android keyboard where innerHeight shrunk.
    const stableVh = parseFloat(document.documentElement.style.getPropertyValue('--pn-stable-vh')) || 0;
    maxHeight.current = Math.max(window.innerHeight, vv.height, stableVh);
    lastWidth.current = vv.width;
    publish();

    const check = () => {
      // The on-screen keyboard only changes viewport HEIGHT, never width. A
      // width change is a window resize / orientation change, so re-baseline to
      // the new height. Without this, dragging a desktop
      // window shorter reads as a keyboard opening and hides mobile chrome (the
      // header hamburger), since the now-narrow window also counts as mobile.
      // A turn of the device with the keyboard up is a width change too, and
      // the height it leaves is the keyboard's: the new baseline is the
      // layout viewport, which iOS does not shrink for the keyboard. The
      // keyboard then still counts as up, the shell keeps its cut, and iOS
      // does not push the page up to the caret (GitHub #778). Where the two
      // are equal (a desktop window, Android, which resizes the layout with
      // the keyboard) nothing changes.
      if (vv.width !== lastWidth.current) {
        lastWidth.current = vv.width;
        maxHeight.current = Math.max(vv.height, window.innerHeight);
        publish();
      }
      const h = vv.height;
      if (h > maxHeight.current) {
        // Viewport grew (e.g. browser toolbar hide) - update baseline.
        maxHeight.current = h;
        publish();
      }
      const nativeImeUp = Boolean(window.__pnKeyboard?.isVisible?.());
      const up = nativeImeUp || maxHeight.current - h > THRESHOLD;
      setSoftKeyboardUp(up);
      setOpen(up);
    };

    const fit = (moved: boolean) => {
      const root = document.documentElement;
      // Only a keyboard counts: the same baseline as `check`, so a desktop
      // zoom or a scrollbar never cuts the shell.
      if (maxHeight.current - vv.height <= THRESHOLD) {
        resetKeyboardFrame();
        return;
      }
      const h = `${Math.round(vv.height)}px`;
      const grew = root.style.getPropertyValue('--pn-app-h') !== h;
      root.style.setProperty('--pn-app-h', h);
      if (window.scrollY !== 0) window.scrollTo(0, 0);
      if (grew || moved) requestAnimationFrame(keepCaretVisible);
    };
    // A pinch zoom shrinks the visual viewport like a keyboard does, but a
    // keyboard never changes the scale. While zoomed in, leave the shell whole
    // and the baseline alone (GitHub #854: the footer filled the screen in
    // Firefox on macOS).
    const zoomed = () => {
      if (!((vv.scale ?? 1) > 1.01)) return false;
      resetKeyboardFrame();
      setSoftKeyboardUp(false);
      setOpen(false);
      return true;
    };
    const onResize = () => {
      if (zoomed()) return;
      const widthChanged = vv.width !== lastWidth.current;
      check();
      fit(widthChanged);
    };
    const onScroll = () => { if (zoomed()) return; fit(true); };
    // Focus moving to another field while the keyboard stays up (the next
    // PIN box, the confirm row) changes no viewport size, so it is asked here.
    const onFocusIn = () => {
      if (document.documentElement.style.getPropertyValue('--pn-app-h')) requestAnimationFrame(keepCaretVisible);
    };

    activeKeyboardHooks += 1;
    vv.addEventListener('resize', onResize);
    vv.addEventListener('scroll', onScroll);
    window.addEventListener('resize', onResize);
    document.addEventListener('focusin', onFocusIn);
    if (activeKeyboardHooks === 1) document.addEventListener('focusout', handleKeyboardFocusOut);
    onResize();
    return () => {
      vv.removeEventListener('resize', onResize);
      vv.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('focusin', onFocusIn);
      activeKeyboardHooks = Math.max(0, activeKeyboardHooks - 1);
      if (activeKeyboardHooks === 0) {
        document.removeEventListener('focusout', handleKeyboardFocusOut);
        resetKeyboardFrame();
        setSoftKeyboardUp(false);
      }
    };
  }, []);

  return open;
}

/**
 * The part of the screen a soft keyboard leaves visible, or null while no
 * keyboard is up. Read from the visual viewport, which shrinks for the
 * keyboard both where the page is resized with it and where the keyboard
 * only covers the page.
 */
export function useKeyboardRect(enabled: boolean): { top: number; height: number } | null {
  const open = useKeyboardOpen();
  const [rect, setRect] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!enabled || !open || !vv) {
      setRect(null);
      return;
    }
    const read = () => setRect({ top: vv.offsetTop, height: vv.height });
    read();
    vv.addEventListener('resize', read);
    vv.addEventListener('scroll', read);
    return () => {
      vv.removeEventListener('resize', read);
      vv.removeEventListener('scroll', read);
    };
  }, [enabled, open]);
  return rect;
}

// Keep an inline form/input inside its own scroll parent when the soft keyboard
// rises (#1192, #1469). Never scrolls window so iOS visualViewport stays stable (#509).
export function useRevealOnKeyboard(active: boolean, ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (!active) return;
    const reveal = () => {
      const el = ref.current;
      if (!el) return;
      const col = scrollParentOf(el.parentElement ?? el);
      const isPage = col === document.scrollingElement || col === document.documentElement || col === document.body;
      if (isPage) {
        el.scrollIntoView?.({ block: 'center', behavior: 'instant' });
        return;
      }
      const box = col.getBoundingClientRect();
      const rect = el.getBoundingClientRect();
      if (box.bottom <= box.top || rect.bottom <= rect.top) return;
      const targetTop = box.top + Math.max(0, (box.height - rect.height) / 2);
      const delta = rect.top - targetTop;
      if (Math.abs(delta) > 1) {
        col.scrollTop = Math.max(0, col.scrollTop + Math.round(delta));
      }
    };
    const raf = requestAnimationFrame(reveal);
    const timer = window.setTimeout(reveal, 280);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', reveal);
    window.addEventListener('resize', reveal);
    let ro: ResizeObserver | undefined;
    const el = ref.current;
    if (el && typeof ResizeObserver !== 'undefined') {
      const col = scrollParentOf(el.parentElement ?? el);
      if (col && col !== document.scrollingElement && col !== document.documentElement && col !== document.body) {
        ro = new ResizeObserver(reveal);
        ro.observe(col);
      }
    }
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      vv?.removeEventListener('resize', reveal);
      window.removeEventListener('resize', reveal);
      ro?.disconnect();
    };
  }, [active, ref]);
}
