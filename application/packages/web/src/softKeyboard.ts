/**
 * Keyboard control for touch devices. Android Chrome raises the IME on any tap
 * inside an already-focused contenteditable, so skipping `.focus()` is not
 * enough. `inputmode="none"` suppresses it with focus kept, and removing it
 * reopens nothing, so it can be armed for one gesture.
 */

import { detectPlatform } from './devices/platform';

/**
 * Whether the on-screen keyboard is up, as `useKeyboardOpen` last measured it.
 * The hook is mounted for the life of the app shell, so this stays current.
 */
let keyboardUp = false;

export function setSoftKeyboardUp(up: boolean): void {
  keyboardUp = up;
}

export function isSoftKeyboardUp(): boolean {
  return keyboardUp;
}

/**
 * True only where the runtime lacks a system keyboard-dismiss control: the
 * native iOS app, where `keyboard_accessory.rs` strips the iOS `^ v Done` bar.
 * Mobile Safari draws its own Done bar and Android has Back, so our button
 * there would duplicate the OS control and eat toolbar width.
 */
export function needsInAppKeyboardDismiss(): boolean {
  if (typeof window === 'undefined') return false;
  return detectPlatform() === 'ios';
}

/**
 * Fold the on-screen keyboard consistently from any surface: blur the active
 * element (when it is not the document body) and ask the Android native bridge
 * to hide the IME if present.
 */
export function dismissSoftKeyboard(): void {
  if (typeof document !== 'undefined') {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body && active !== document.documentElement) {
      active.blur();
    }
  }
  if (typeof window !== 'undefined') {
    window.__pnKeyboard?.hide?.();
  }
}

/**
 * True on touch-first devices where focusing a contenteditable pops the
 * on-screen keyboard (the `(hover: none)` test the toolbar / code-block copy
 * button use). Not `useIsMobile()`: that is a width test, and a narrowed
 * desktop window still has a hardware keyboard.
 */
export function isSoftKeyboardDevice(): boolean {
  try {
    return window.matchMedia('(hover: none)').matches;
  } catch {
    return false;
  }
}

/**
 * How long `inputmode="none"` stays on after a suppressed gesture. Long enough
 * to outlast Chrome's own show-keyboard decision, which trails the tap by a
 * frame or two, and short enough that the next deliberate tap types normally.
 */
const RESTORE_MS = 400;

let restoreTimer: number | null = null;
let suppressed: HTMLElement | null = null;

/**
 * Suppress the on-screen keyboard for the gesture happening now; call it at
 * touchstart, before the browser decides to show the IME. No-op while the
 * keyboard is up (Android 16 closes an open one on `inputmode="none"`). No
 * `(hover: none)` test: an Android with a stylus or mouse still needs it.
 */
export function suppressSoftKeyboard(el: HTMLElement | null | undefined): void {
  if (!el || keyboardUp || (typeof window !== 'undefined' && window.__pnKeyboard?.isVisible?.())) return;
  if (restoreTimer !== null) {
    window.clearTimeout(restoreTimer);
    // A different element may still be holding the attribute if the previous
    // gesture landed elsewhere (editor, then title). Put it back either way.
    if (suppressed && suppressed !== el) suppressed.removeAttribute('inputmode');
  }
  suppressed = el;
  el.setAttribute('inputmode', 'none');
  restoreTimer = window.setTimeout(() => {
    el.removeAttribute('inputmode');
    restoreTimer = null;
    suppressed = null;
  }, RESTORE_MS);
}

/** True while `suppressSoftKeyboard` is currently holding `inputmode="none"` on `el` (or any element). */
export function isSoftKeyboardSuppressed(el?: HTMLElement | null): boolean {
  return el ? suppressed === el : suppressed !== null;
}

/**
 * Whether a toolbar or editor action should move DOM focus into `el`. True
 * with a pointer or hardware keyboard and on touch while the soft keyboard is
 * open; false on touch with it closed, so toolbar taps never pop the keyboard
 * on iOS WebKit or Android Chromium.
 */
export function shouldFocusEditorOnAction(el?: HTMLElement | null): boolean {
  if (isSoftKeyboardSuppressed(el)) return false;
  return !isSoftKeyboardDevice() || isSoftKeyboardUp();
}

/**
 * How long a touch stays put before it counts as a long press: under Android's
 * own threshold (~500ms) so the suppression is in place when it is recognized,
 * far above a tap (50-150ms) so typing is unaffected.
 */
const LONG_PRESS_MS = 350;

/**
 * Slop around a character's box when deciding whether a long press landed on
 * text: fingers are imprecise, but the caret lookup snaps to the NEAREST text
 * position, so a loose box would count a press far below the last line.
 */
const TEXT_HIT_SLOP_PX = 12;

/**
 * Did the touch land on actual text, as opposed to empty space? A press on a
 * word selects it and Backspace comes next, so the keyboard is wanted; on
 * empty space it means the Paste bubble, so it is not.
 */
function pressOnText(x: number, y: number): boolean {
  let node: Node | null = null;
  let offset = 0;
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  try {
    if (doc.caretPositionFromPoint) {
      const pos = doc.caretPositionFromPoint(x, y);
      if (pos) {
        node = pos.offsetNode;
        offset = pos.offset;
      }
    } else if (doc.caretRangeFromPoint) {
      const range = doc.caretRangeFromPoint(x, y);
      if (range) {
        node = range.startContainer;
        offset = range.startOffset;
      }
    }
  } catch {
    return false;
  }
  if (!node) return false;
  const solid = (ch: string | undefined) => !!ch && !/\s/.test(ch);
  // Text controls (the note title): the caret API reports the control itself
  // with an offset into `value`. There are no character boxes to measure, so
  // settle for the adjacent characters; the cost is that a press PAST the end
  // of the title's text counts as on-text and keeps the old keyboard-opens
  // behavior for that strip. An empty title still suppresses.
  if (node instanceof HTMLTextAreaElement || node instanceof HTMLInputElement) {
    return solid(node.value[offset - 1]) || solid(node.value[offset]);
  }
  if (node.nodeType !== Node.TEXT_NODE) return false;
  const text = node.textContent ?? '';
  const after = solid(text[offset]);
  if (!after && !solid(text[offset - 1])) return false;
  // The caret lookup snaps to the nearest position: a press well below the
  // last line, or right of a line's end, still reports a character. Only
  // count the press as on-text when it falls inside that character's box.
  const probe = document.createRange();
  const start = after ? offset : offset - 1;
  try {
    probe.setStart(node, start);
    probe.setEnd(node, start + 1);
  } catch {
    return false;
  }
  const rect = probe.getBoundingClientRect();
  return (
    x >= rect.left - TEXT_HIT_SLOP_PX &&
    x <= rect.right + TEXT_HIT_SLOP_PX &&
    y >= rect.top - TEXT_HIT_SLOP_PX &&
    y <= rect.bottom + TEXT_HIT_SLOP_PX
  );
}

/**
 * Long-press detector for the keyboard guard, one per surface (editor body,
 * note title). `start` arms it on touchstart; `cancel` disarms it on a lift, a
 * scroll, a second finger and unmount. It must bet on the press at 350ms: after
 * the fact the browser has already shown the keyboard.
 */
export function createLongPressGuard(): {
  start: (el: HTMLElement | null | undefined, touch?: { clientX: number; clientY: number }) => void;
  cancel: () => void;
} {
  let timer: number | null = null;
  const cancel = () => {
    if (timer === null) return;
    window.clearTimeout(timer);
    timer = null;
  };
  return {
    start: (el, touch) => {
      cancel();
      timer = window.setTimeout(() => {
        timer = null;
        // Selection intent: a long press on a word selects it, and Backspace
        // follows, so let the keyboard come up. A touchmove disarms us, so the
        // touchstart point is still where the finger is.
        if (touch && pressOnText(touch.clientX, touch.clientY)) return;
        suppressSoftKeyboard(el);
      }, LONG_PRESS_MS);
    },
    cancel,
  };
}

const CONTROL_SELECTOR = 'button, input[type="checkbox"], label';

function matchControl(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null;
  const hit = target.closest(CONTROL_SELECTOR);
  if (!hit) return null;
  if (hit.tagName === 'LABEL' && !hit.querySelector('input[type="checkbox"]')) return null;
  return hit;
}

/** Nearest ancestor (or `el` itself) that scrolls vertically. */
function verticalScroller(el: HTMLElement): HTMLElement | null {
  let cur: HTMLElement | null = el;
  while (cur) {
    const oy = getComputedStyle(cur).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight) return cur;
    cur = cur.parentElement;
  }
  return null;
}

/**
 * Whether the DOM caret/selection inside `el` lies fully inside its scroll
 * container and the visual viewport. If not, leaving `el` focused across a tap
 * makes Android Chromium call `ScrollFocusedEditableNodeIntoView` at the end of
 * `GestureTap` and jump the note back to the off-screen caret.
 */
export function isSelectionVisible(el: HTMLElement): boolean {
  const sel = el.ownerDocument.getSelection?.();
  if (!sel || sel.rangeCount === 0) return false;
  if (!sel.anchorNode || !el.contains(sel.anchorNode)) return false;
  const range = sel.getRangeAt(0);
  let rect = range.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) {
    const anchor =
      range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
    if (anchor && el.contains(anchor)) rect = anchor.getBoundingClientRect();
  }
  if (rect.width === 0 && rect.height === 0) return false;
  const scroller = verticalScroller(el);
  const scrollerRect = scroller ? scroller.getBoundingClientRect() : null;
  const vv = window.visualViewport;
  const viewTop = Math.max(scrollerRect ? scrollerRect.top : 0, vv ? vv.offsetTop : 0);
  const viewBottom = Math.min(
    scrollerRect ? scrollerRect.bottom : window.innerHeight,
    vv ? vv.offsetTop + vv.height : window.innerHeight,
  );
  return rect.top >= viewTop && rect.bottom <= viewBottom;
}

/**
 * Stops a touch tap on a non-typing editor control (fold chevrons, checkboxes,
 * code block buttons...) from raising a dismissed keyboard (touchstart arms
 * `suppressSoftKeyboard`) or jumping the scroll to an off-screen caret (blur on
 * the tap's synthesized `mousedown`, which never fires during a scroll drag).
 */
export function guardEditorControlTouch(
  container: HTMLElement,
  getEditorDom: () => HTMLElement | null | undefined,
  isControl?: (el: Element) => boolean,
): () => void {
  let lastPointerType = 'mouse';

  const controlFor = (target: EventTarget | null): Element | null => {
    const hit = matchControl(target);
    return hit && (!isControl || isControl(hit)) ? hit : null;
  };

  const onPointerDown = (e: PointerEvent) => {
    lastPointerType = e.pointerType;
  };

  const onTouchStart = (e: TouchEvent) => {
    lastPointerType = 'touch';
    if (!controlFor(e.target)) return;
    suppressSoftKeyboard(getEditorDom());
  };

  const onMouseDown = (e: MouseEvent) => {
    if (lastPointerType === 'mouse') return;
    if (!controlFor(e.target)) return;
    const editorDom = getEditorDom();
    if (!editorDom || editorDom.ownerDocument.activeElement !== editorDom) return;
    if (!isSelectionVisible(editorDom)) editorDom.blur();
  };

  container.addEventListener('pointerdown', onPointerDown, true);
  container.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
  container.addEventListener('mousedown', onMouseDown, true);
  return () => {
    container.removeEventListener('pointerdown', onPointerDown, true);
    container.removeEventListener('touchstart', onTouchStart, true);
    container.removeEventListener('mousedown', onMouseDown, true);
  };
}

const NON_TEXT_INPUT_TYPES = new Set([
  'button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit',
]);

function isTextInput(el: Element | null): el is HTMLInputElement {
  if (!(el instanceof HTMLInputElement)) return false;
  return !NON_TEXT_INPUT_TYPES.has((el.type || 'text').toLowerCase());
}

function isEditableElement(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (isTextInput(el) || el instanceof HTMLTextAreaElement) return true;
  return el.isContentEditable;
}

const KEEP_KEYBOARD_SELECTOR = [
  'input', 'textarea', 'select', 'button', 'a', 'label', 'summary',
  '[contenteditable="true"]', '[contenteditable=""]',
  '[role="button"]', '[role="menuitem"]', '[role="option"]', '[role="tab"]',
  '[role="switch"]', '[role="checkbox"]', '[role="radio"]', '[role="slider"]',
  '.pn-editor-toolbar', '[data-pn-keep-keyboard]',
].join(',');

/**
 * App-wide touch keyboard dismissal. A tap on non-interactive chrome outside
 * the focused field folds it (iOS WebKit keeps focus on plain divs); so does a
 * vertical drag outside a focused single-line `<input>`, never in multi-line
 * note editing, where writers scroll while typing.
 */
export function installSoftKeyboardDismiss(): () => void {
  if (typeof document === 'undefined') return () => {};

  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let startTarget: Element | null = null;
  let moved = false;
  let tracking = false;

  const elementFrom = (target: EventTarget | null): Element | null =>
    target instanceof Element ? target : target instanceof Node ? target.parentElement : null;

  const onTouchStart = (e: TouchEvent) => {
    if (e.touches.length !== 1) {
      tracking = false;
      return;
    }
    const active = document.activeElement;
    if (!isEditableElement(active)) {
      tracking = false;
      return;
    }
    const touch = e.touches[0]!;
    startX = touch.clientX;
    startY = touch.clientY;
    startTime = performance.now();
    startTarget = elementFrom(e.target);
    moved = false;
    tracking = true;
  };

  const onTouchMove = (e: TouchEvent) => {
    if (!tracking || e.touches.length !== 1) return;
    const touch = e.touches[0]!;
    const dx = Math.abs(touch.clientX - startX);
    const dy = Math.abs(touch.clientY - startY);
    if (dx > 10 || dy > 10) moved = true;
    // Drag-scrolling outside a focused single-line input folds the keyboard,
    // unless the touch started inside a keep-keyboard container (e.g. Duress
    // PIN setup) or the focused input is currently scrolled out of view.
    if (dy > 12 && dy > dx) {
      const active = document.activeElement;
      if (isTextInput(active) && startTarget && !active.contains(startTarget)) {
        if (startTarget.closest(KEEP_KEYBOARD_SELECTOR)) return;
        const rect = active.getBoundingClientRect();
        const vh = window.visualViewport?.height ?? window.innerHeight;
        if (rect.bottom > vh || rect.top < 0) return;
        tracking = false;
        dismissSoftKeyboard();
      }
    }
  };

  const onTouchEnd = (e: TouchEvent) => {
    if (!tracking) return;
    tracking = false;
    if (moved) return;
    // A long-press (e.g. pasting on Android) must never dismiss the keyboard.
    if (performance.now() - startTime >= 300) return;
    const active = document.activeElement;
    if (!isEditableElement(active)) return;
    const target = elementFrom(e.target) ?? startTarget;
    if (!target || active.contains(target)) return;
    if (target.closest(KEEP_KEYBOARD_SELECTOR)) return;
    dismissSoftKeyboard();
  };

  const onTouchCancel = () => {
    tracking = false;
  };

  document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
  document.addEventListener('touchmove', onTouchMove, { capture: true, passive: true });
  document.addEventListener('touchend', onTouchEnd, { capture: true, passive: true });
  document.addEventListener('touchcancel', onTouchCancel, { capture: true, passive: true });
  return () => {
    document.removeEventListener('touchstart', onTouchStart, true);
    document.removeEventListener('touchmove', onTouchMove, true);
    document.removeEventListener('touchend', onTouchEnd, true);
    document.removeEventListener('touchcancel', onTouchCancel, true);
  };
}
