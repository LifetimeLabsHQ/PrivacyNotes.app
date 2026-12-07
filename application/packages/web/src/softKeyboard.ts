/**
 * On-screen keyboard control for touch devices.
 *
 * Android Chrome raises the IME whenever a tap lands inside a contenteditable
 * that ALREADY holds focus, no matter what our handlers do. Skipping
 * `.focus()` therefore only helps while the editor is unfocused, which is why
 * the v0.223.5 checkbox fix looked complete and wasn't: dismiss the keyboard
 * with the Back button, leave the caret blinking, tap a checkbox, and it slides
 * straight back up.
 *
 * Setting `inputmode="none"` on the element suppresses the IME without moving
 * focus, so the caret and the selection survive. Removing the attribute again
 * does not re-open the keyboard by itself - the next ordinary tap does. That
 * makes it safe to arm for a single gesture and drop.
 *
 * Verified on a Pixel 10 / Android 16 against `dumpsys input_method`
 * (`mInputShown`): checkbox toggle, long-press-to-paste (selection handles and
 * the Cut/Copy/Paste bubble still appear, and Paste still inserts), and the
 * toolbar undo/redo buttons all stop raising the keyboard, while an ordinary
 * tap still opens it.
 *
 * One refinement on top (#223 follow-up): a long press ON TEXT is selection
 * intent - the user is grabbing a word to delete or replace it, and the very
 * next thing they reach for is Backspace. Suppressing there strands them with
 * a selection and no keys. So the guard hit-tests the touch point and only
 * suppresses when the press lands on empty space (paste intent, or an
 * accidental press - the two cases #223 reported).
 *
 * The attribute is only ever set while the keyboard is down. On Android 16
 * `inputmode="none"` also CLOSES a keyboard that is up, so a long press to
 * paste mid-typing dropped the keyboard, the page grew under the finger, and
 * the paste landed somewhere else (GitHub #452).
 *
 * Fix: GitHub #153 (checkbox toggle), #222 (undo/redo), #223 (long press)
 */

import { detectPlatform } from './devices';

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
 * True only when the runtime removes or lacks a system keyboard-dismiss control
 * (the native iOS app, where `keyboard_accessory.rs` strips the iOS `^ v Done`
 * bar app-wide for #533). Mobile Safari always draws its own Done bar above the
 * keyboard, and Android always has its system down-chevron / Back gesture, so
 * showing our CaretLineDown button there duplicates the OS control and eats
 * toolbar width.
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
 * True on touch-first devices (phones, tablets) where moving focus into a
 * contenteditable pops the on-screen keyboard. Mirrors the `(hover: none)`
 * heuristic the toolbar / code-block copy button already use. Deliberately
 * NOT `useIsMobile()`, which is a width test: a desktop window narrowed below
 * `lg` is "mobile" by that measure but still has a hardware keyboard.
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
 * Spec: docs/internal/design-decisions.md (Soft keyboard suppression)
 */
const RESTORE_MS = 400;

let restoreTimer: number | null = null;
let suppressed: HTMLElement | null = null;

/**
 * Suppress the on-screen keyboard for the gesture happening right now. No-op
 * with a hardware keyboard, and no-op while the keyboard is already up: the
 * job is to keep a closed keyboard closed, never to close an open one.
 *
 * Call it as the gesture starts (a touchstart handler), not after: the
 * attribute has to be in place before the browser decides to show the IME.
 * A touch screen only reports one gesture at a time, so a single pending
 * restore is enough - a second call re-arms the same window.
 *
 * There is no device test here on purpose. `inputmode` reaches an on-screen
 * keyboard and nothing else, so it costs nothing where there is none, and
 * asking `(hover: none)` first would refuse the phones that need it most: an
 * Android with a stylus or a paired mouse reports a hover-capable pointer and
 * still raises a keyboard over the caller's selection.
 */
export function suppressSoftKeyboard(el: HTMLElement | null | undefined): void {
  if (!el || keyboardUp) return;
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
 * Whether a toolbar or editor action should move DOM focus into `el`.
 * True on pointer/hardware-keyboard devices (unless a touch/pen tap just armed
 * `suppressSoftKeyboard` on `el`) and true on touch devices while the soft
 * keyboard is already open so mid-typing formatting keeps it open. False on
 * touch while the keyboard is closed so tapping toolbar controls never pops
 * the keyboard on iOS WebKit or Android Chromium (#1173).
 */
export function shouldFocusEditorOnAction(el?: HTMLElement | null): boolean {
  if (isSoftKeyboardSuppressed(el)) return false;
  return !isSoftKeyboardDevice() || isSoftKeyboardUp();
}

/**
 * How long a touch has to stay put before we treat it as a long press. Under
 * Android's own long-press threshold (~500ms) on purpose, so the suppression
 * is already in place by the time the gesture is recognized, and far above an
 * ordinary tap (50-150ms) so typing is unaffected.
 * Spec: docs/internal/design-decisions.md (Soft keyboard suppression)
 */
const LONG_PRESS_MS = 350;

/**
 * Horizontal/vertical slop around a character's box when deciding whether a
 * long press landed on text. Fingers are imprecise; a press a few pixels off
 * a word still means that word. Kept small on purpose: the caret lookup
 * below snaps to the NEAREST text position, so without a tight box check a
 * press half a screen below the last line would still count as "on text".
 * Spec: docs/internal/design-decisions.md (Soft keyboard suppression)
 */
const TEXT_HIT_SLOP_PX = 12;

/**
 * Did the touch land on actual text, as opposed to empty space? Selection
 * intent vs paste intent, for the long-press guard: a press on a word selects
 * it and the user's next stop is Backspace, so the keyboard is wanted; a
 * press on empty space means the Paste bubble (or nothing at all), so it
 * is not.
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
 * Long-press detector for the keyboard guard, one instance per surface (the
 * editor body and the note title each own one). `start` arms it on touchstart;
 * `cancel` disarms it on anything proving the touch wasn't a long press - a
 * lift, a scroll, a second finger - and on unmount.
 *
 * The wait is the whole point: we cannot ask "was this a long press?" after
 * the fact, because by then the browser has already decided to show the
 * keyboard. So we bet on the press at 350ms and take the bet back if the
 * finger moves. The on-text check waits with it: it only runs for presses
 * that survive the 350ms, never on plain taps, and a touchmove has already
 * disarmed us by then so the touchstart point is still where the finger is.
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
        // is what follows. Let the keyboard come up for that one.
        // Fix: GitHub #223 (follow-up: keep the keyboard for word selection)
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
 * Whether the current DOM caret/selection inside `el` lies completely inside
 * the visible portion of its scroll container and visual viewport. When it
 * does not, leaving `el` focused across a touch tap makes Android Chromium
 * call `ScrollFocusedEditableNodeIntoView` at the end of `GestureTap` and
 * jump the note back to the off-screen caret (GitHub #1126).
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
 * Stops a touch tap on a non-typing editor control (fold chevrons, callout
 * toggles, code block buttons and language dropdown, table sort arrows,
 * corner slot pills, task checkboxes) from raising a dismissed keyboard or
 * jumping the scroll container back to an off-screen caret (GitHub #1126).
 *
 * Two Android Chromium behaviors combine here:
 *  1. Keyboard closed, editor still focused (e.g. dismissed via Back): any
 *     tap whose `mousedown` prevents default leaves the contenteditable
 *     focused at the end of `GestureTap`, so Chromium raises the IME and
 *     scrolls the caret into view. `suppressSoftKeyboard` on `touchstart`
 *     arms `inputmode="none"` without blurring.
 *  2. Caret scrolled off-screen (including while the keyboard is already up,
 *     where `inputmode="none"` cannot run because Android 16 closes an open
 *     IME on it, #452): Chromium still runs `ScrollFocusedEditableNodeIntoView`
 *     on tap. Blurring the editor on the tap's synthesized `mousedown` (which
 *     never fires during a scroll drag) stops the jump while leaving mouse
 *     clicks and on-screen caret folds untouched.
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
 * App-wide touch keyboard dismissal (all touch platforms: iOS app, iOS Safari,
 * Android app, Android Chrome):
 * - Tapping non-interactive whitespace/chrome outside the focused field folds
 *   the keyboard (fixes iOS WebKit keeping focus when tapping plain divs in
 *   modals, settings, forms, lists, and Ninja).
 * - Drag-scrolling (>12px vertical) outside a focused single-line `<input>`
 *   folds the keyboard (lists, Ninja, settings, vault/contact/bookmark forms)
 *   without disturbing multi-line note/Markdown editing where writers scroll
 *   while typing.
 */
export function installSoftKeyboardDismiss(): () => void {
  if (typeof document === 'undefined') return () => {};

  let startX = 0;
  let startY = 0;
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
    // Drag-scrolling outside a focused single-line input folds the keyboard.
    if (dy > 12 && dy > dx) {
      const active = document.activeElement;
      if (isTextInput(active) && startTarget && !active.contains(startTarget)) {
        tracking = false;
        dismissSoftKeyboard();
      }
    }
  };

  const onTouchEnd = (e: TouchEvent) => {
    if (!tracking) return;
    tracking = false;
    if (moved) return;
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
