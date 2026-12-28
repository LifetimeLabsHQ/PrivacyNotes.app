import { useEffect, useRef } from 'react';
import { isImeComposing } from './imeComposing';

/**
 * Escape-to-close for modals: a capture-phase keydown, so it beats other
 * Escape handlers; a LIFO stack lets only the topmost overlay act.
 * `inline`: the overlay sits in the page flow (the calendar's day list), so
 * a pane drag has nothing to reposition and leaves it open.
 */
type EscEntry = { id: symbol; close: () => void; inline: boolean; keyboardOnly: boolean };

const escStack: EscEntry[] = [];

/**
 * Close the topmost open overlay (modal, popover, sheet, drawer, ...)
 * exactly as Escape would. Returns true when one was open. Lets the
 * Android back button walk the same LIFO stack without synthesizing
 * keyboard events. See androidBack.ts.
 */
export function closeTopOverlay(): boolean {
  const top = escStack[escStack.length - 1];
  if (!top || top.keyboardOnly) return false;
  top.close();
  return true;
}

/** Close the topmost overlay when it is anchored to the page (a popover, a
 *  menu), which a pane drag would leave floating; an inline one stays. */
export function closeTopAnchoredOverlay(): void {
  const top = escStack[escStack.length - 1];
  if (top && !top.inline) top.close();
}

/** True while an Escape-dismissible overlay is open in front of the page: a
 *  modal, a popover, a menu, a sheet. An inline entry (the calendar card's
 *  open day) is part of the page: Escape folds it and the Android back button
 *  walks it, but it blocks no shortcut and takes no focus from a new item. */
export function hasOpenOverlay(): boolean {
  return escStack.some((entry) => !entry.inline);
}

/**
 * The canvas handles Escape itself, so false registers only device Back.
 * The Tasks menu handles device Back separately, so 'keyboard' registers
 * only Escape. Other overlays share one dismiss action for both.
 */
export function pushEscapeHandler(onEscape: () => void, inline = false, key: boolean | 'keyboard' = true, id = Symbol('esc')): () => void {
  escStack.push({ id, close: onEscape, inline, keyboardOnly: key === 'keyboard' });
  if (!key) {
    return () => {
      const i = escStack.findIndex((entry) => entry.id === id);
      if (i !== -1) escStack.splice(i, 1);
    };
  }
  function handler(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    // An Escape that cancels a conversion belongs to the input method.
    if (isImeComposing(e)) return;
    if (e.defaultPrevented) return;
    // A search field with text takes its own Escape: it clears, and the next
    // Escape closes the overlay. The overlay listens in the capture phase, so
    // the field can never claim the key first.
    if (e.target instanceof HTMLInputElement && e.target.hasAttribute('data-search-field') && e.target.value) return;
    // Only the topmost open handler responds.
    if (escStack[escStack.length - 1]?.id !== id) return;
    e.stopPropagation();
    e.preventDefault();
    onEscape();
  }
  window.addEventListener('keydown', handler, true);
  return () => {
    window.removeEventListener('keydown', handler, true);
    const i = escStack.findIndex((entry) => entry.id === id);
    if (i !== -1) escStack.splice(i, 1);
  };
}

/** Returns a check that is true while this overlay is the topmost one, so a
 *  gesture that walks it back (the Settings edge swipe) never acts under a
 *  dialog opened on top of it. */
export function useEscapeToClose(onClose: () => void, enabled: boolean | 'keyboard' = true, inline = false): () => boolean {
  // Keep the latest callback in a ref so the effect only re-runs (and
  // re-orders the stack) when `enabled` flips, not on every render.
  const cbRef = useRef(onClose);
  cbRef.current = onClose;
  const idRef = useRef(Symbol('esc'));

  useEffect(() => {
    if (!enabled) return;
    return pushEscapeHandler(() => cbRef.current(), inline, enabled, idRef.current);
  }, [enabled, inline]);

  return () => escStack[escStack.length - 1]?.id === idRef.current;
}
