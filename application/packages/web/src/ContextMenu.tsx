import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useEscapeToClose } from './useEscapeToClose';
import { useIsSmallScreen } from './useIsMobile';
import { IconUpgrade } from './proMark';
import { CaretLeft, CaretRight, Check } from './icons';
import { matchesKey } from './shortcutMatch';
import { TOUCH_ROW } from './touchTarget';
import { PhoneSheet } from './ui/misc';
import { swallowNextTouchClick } from './usePopoverPosition';

/**
 * App-wide right-click context menu primitive.
 *
 * Why this exists: on native (Tauri) the default browser right-click
 * menu makes the app feel like a website. We take over right-click on
 * app chrome and list rows, but *intentionally* leave it alone on
 * editable text (inputs, textareas, contenteditable) so copy/paste,
 * spellcheck, and dictionary lookups still work. The note body makes two
 * exceptions of its own in Editor.tsx: a link, and a click inside a
 * selection the reader made before the click. A picture in the desktop app
 * is a third, in EncryptedImage.tsx (#719).
 *
 * On touch a long-press is the platform's own gesture (select + copy) and
 * the app's multi-select gesture on list rows, so it does not open this
 * menu there - see isTouchContextMenu. Touch reaches it four ways: an
 * explicit button that calls `open` from its click (the "..." a bookmark
 * row wears on touch), a note-link's long press (NoteLink.tsx), a long
 * press on a URL link in the note body (Editor.tsx), which leaves the
 * platform's word selection in place, and a sidebar section row's long
 * press via `useLongPressContextMenu` (iOS WebKit never fires `contextmenu`
 * on touch long press).
 *
 * Usage:
 *   const ctx = useContextMenu();
 *   <div onContextMenu={(e) => ctx.open(e, buildMenu())}>…</div>
 *   <ContextMenu state={ctx.state} onClose={ctx.close} />
 */

export type ContextMenuItem =
  | {
      type?: 'item';
      label: ReactNode;
      onSelect: () => void;
      shortcut?: string;
      destructive?: boolean;
      success?: boolean;
      disabled?: boolean;
      icon?: ReactNode;
      /** When true, show Pro badge (rocket icon + "Pro" text). */
      pro?: boolean;
      /** A toggle that is currently on. Marked with a check on the trailing
       *  edge, so one label serves both states. */
      checked?: boolean;
      /** A letter that picks this row while the menu is open. */
      pick?: string;
      /** The row opens a further menu beside it, on hover or a click, with
       *  a caret at its end; this menu stays open under it. `onSelect` is the
       *  keyboard's way in (Enter), which opens it in this menu's place. */
      more?: { open: (anchor: DOMRect) => void; close: () => void };
      /** A nested submenu rendered beside this row on desktop (or drilled into
       *  on phones), keeping the parent row highlighted while open. */
      submenu?: ContextMenuItem[];
      /** A long label wraps instead of being cut, for a row whose words must be read whole (a security question). */
      wrap?: boolean;
    }
  | { type: 'separator' }
  /** `keepCase` shows the label as written, for a name such as a username. */
  | { type: 'header'; label: string; keepCase?: boolean };

/** Where a menu sits while it is measured, before it is placed. A menu whose rows
 *  wrap is measured from the screen's start, so its rows take their own width
 *  rather than the room left right of where it opens; every other menu is
 *  measured where it opens. */
export function measureLeft(st: NonNullable<ContextMenuState>): number {
  return st.items.some((it) => (it.type === undefined || it.type === 'item') && 'wrap' in it && it.wrap) ? 0 : st.x;
}

export type ContextMenuState = {
  x: number;
  y: number;
  items: ContextMenuItem[];
  /** Opened from the keyboard: the first row starts highlighted, so Enter picks it. */
  keyboard?: boolean;
  /** A band of the viewport the menu must not cover, such as a touch
   *  selection and its handles. The menu goes below it, or above it when
   *  there is no room below. Read again when the soft keyboard moves the
   *  page, so the menu follows the band instead of staying behind the keys. */
  clear?: () => { top: number; bottom: number };
  /** The menu's end edge sits at `x` instead of its start edge, for a menu
   *  opened from a button in a corner that should open beside it. */
  alignEnd?: boolean;
  /** A dropdown's height in px (MenuSelect): a long list scrolls inside it
   *  instead of growing to the screen's height. A menu with one is a
   *  dropdown of choices and behaves as a select's list: it opens beside its
   *  field (`clear`) and, where neither side has its height, on the larger
   *  side, shorter; from the keyboard it opens on its checked row; a letter
   *  moves the highlight to the next row it starts and picks nothing. */
  maxHeight?: number;
  /** A dropdown's least width in px: its field's. */
  minWidth?: number;
  /** A dropdown's most width in px, so a long row is cut instead of stretching it across the window. */
  maxWidth?: number;
} | null;

function isSelectable(it: ContextMenuItem): it is Extract<
  ContextMenuItem,
  { onSelect: () => void }
> {
  return !('type' in it && (it.type === 'separator' || it.type === 'header'));
}

/**
 * Treat the target as "editable" if it accepts character input -
 * inputs, textareas, the TipTap editor body. Used by useKeyboardShortcuts
 * to gate global hotkeys so typing chars never collides with hotkeys.
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  return !!target.closest(
    'input, textarea, [contenteditable="true"], [contenteditable=""]',
  );
}

/**
 * Right-click suppression rule (Strategy B - partial).
 * Returns true when the browser's native menu should win - editable
 * text (paste, spellcheck), a note body even when it is read-only
 * (Copy), images (Save image as…), and links (Open in new tab, Copy
 * link). Everywhere else, the app menu wins. Spec:
 * docs/internal/backlog.md #74.
 */
export function shouldUseBrowserDefault(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  return !!target.closest(
    // `.ProseMirror` covers a read-only note body, which is
    // contenteditable="false" and still text a reader wants to copy.
    'input, textarea, [contenteditable="true"], [contenteditable=""], .ProseMirror, img, a[href]',
  );
}

/**
 * True when a `contextmenu` event came from a touch long-press rather
 * than a mouse right-click. Long-press already belongs to the platform
 * (select text, copy) and to the app's multi-select gesture, so the app
 * menu must stay out of its way. Chromium reports `pointerType` on the
 * event; WebKit and Firefox fire a plain MouseEvent, so fall back to
 * asking whether the device has a pointer that can right-click at all.
 *
 * Android's WebView fires a second `contextmenu` after the long press has
 * selected a word, from its own selection controller, and labels that one
 * `pointerType: "mouse"` with `button: -1`. A mouse right-click reports
 * button 2, so on a device that cannot hover the second event is the same
 * long press. Taking it opened the link menu over the new selection and
 * cancelled it, so a note of links alone could not be selected (issue #454).
 * Spec: docs/internal/backlog.md #74 (issue #208).
 */
export function isTouchContextMenu(e: React.MouseEvent): boolean {
  if (isLongPressEcho(e.nativeEvent)) return true;
  const pointerType = (e.nativeEvent as PointerEvent).pointerType;
  if (pointerType) return pointerType !== 'mouse';
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(hover: none)').matches;
}

/** The second `contextmenu` of an Android long press, described above. */
export function isLongPressEcho(e: MouseEvent): boolean {
  return (e as PointerEvent).pointerType === 'mouse' && e.button === -1
    && typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(hover: none)').matches;
}

/**
 * True when the target sits inside a subtree that opted out of the app
 * menu with `data-no-app-menu`. Overlays use it - the global "New note /
 * Sign out" menu is app chrome and means nothing on top of a settings
 * dialog, where it only blocks selecting text. Spec: issue #208.
 */
export function optsOutOfAppMenu(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  return !!target.closest('[data-no-app-menu]');
}

/** The press that last closed a menu from outside it. A button that opens a
 *  menu reads it on click: the press on that button already closed its own
 *  menu, and opening it again would make the button unable to close it. */
let lastDismiss: { target: Node; at: number } | null = null;

export function closedMenuJustNow(button: Element): boolean {
  const hit = !!lastDismiss && performance.now() - lastDismiss.at < 1000 && button.contains(lastDismiss.target);
  if (hit) lastDismiss = null;
  return hit;
}

export type ContextMenuAnchorEvent = {
  clientX: number;
  clientY: number;
  preventDefault: () => void;
  stopPropagation: () => void;
  /** Optional band to stay clear of (e.g. the pressed row on touch). */
  clear?: () => { top: number; bottom: number };
};

export function useContextMenu() {
  const [state, setState] = useState<ContextMenuState>(null);
  const open = (
    e: { clientX: number; clientY: number; preventDefault: () => void; stopPropagation: () => void },
    items: ContextMenuItem[],
    keyboard = false,
    clear?: () => { top: number; bottom: number },
    alignEnd = false,
    maxHeight?: number,
    minWidth?: number,
    maxWidth?: number,
  ) => {
    if (items.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    setState({ x: e.clientX, y: e.clientY, items, keyboard, clear, alignEnd, maxHeight, minWidth, maxWidth });
  };
  const close = () => setState(null);
  return { state, open, close };
}

/** Delay before a touch hold opens a row menu (iOS standard, matches useMultiSelect). */
const LONG_PRESS_MS = 500;
/** Finger travel that cancels a long press so scrolling and drawer swipes win. */
const LONG_PRESS_MOVE_PX = 10;
/** Window after touchend in which a synthetic click from the long press is dropped. */
const LONG_PRESS_CLICK_GUARD_MS = 500;

/**
 * Bind right-click (`contextmenu`) and touch long-press to one row menu.
 *
 * iOS Safari and WKWebView never fire `contextmenu` on a touch long press, so
 * a row whose only way into its menu is `onContextMenu` cannot be reached on
 * iPhone or iPad. Desktop right-click and the Menu key run `onContextMenu`
 * directly; a 500ms touch hold (within 10px of travel) opens the menu clear of
 * the pressed row so lifting the finger cannot tap a menu item, and drops the
 * trailing click so the row itself does not also navigate. On Android, a native
 * `contextmenu` cancels any pending timer when it arrives first, or re-anchors
 * to the same row band when it arrives just after.
 */
export function useLongPressContextMenu<T>(
  open: (e: ContextMenuAnchorEvent, target: T) => void,
  canOpen?: (target: T) => boolean,
) {
  const stateRef = useRef<{
    timer: number | null;
    touchId: number | null;
    startX: number;
    startY: number;
    fired: boolean;
    suppressClickUntil: number;
  }>({
    timer: null,
    touchId: null,
    startX: 0,
    startY: 0,
    fired: false,
    suppressClickUntil: 0,
  });

  const openRef = useRef(open);
  openRef.current = open;
  const canOpenRef = useRef(canOpen);
  canOpenRef.current = canOpen;

  const cancelTimer = () => {
    const s = stateRef.current;
    if (s.timer !== null) {
      window.clearTimeout(s.timer);
      s.timer = null;
    }
    s.touchId = null;
  };

  useEffect(() => cancelTimer, []);

  const bandFor = (el: HTMLElement) => () => {
    const r = el.getBoundingClientRect();
    return { top: r.top - 4, bottom: r.bottom + 4 };
  };

  return (target: T) => ({
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      cancelTimer();
      const s = stateRef.current;
      if (s.fired || isTouchContextMenu(e)) {
        const el = e.currentTarget;
        openRef.current({
          clientX: e.clientX,
          clientY: e.clientY,
          preventDefault: () => e.preventDefault(),
          stopPropagation: () => e.stopPropagation(),
          clear: bandFor(el),
        }, target);
        return;
      }
      openRef.current(e, target);
    },
    onTouchStart: (e: React.TouchEvent<HTMLElement>) => {
      cancelTimer();
      const s = stateRef.current;
      s.fired = false;
      s.suppressClickUntil = 0;
      if (e.touches.length !== 1) return;
      if (canOpenRef.current && !canOpenRef.current(target)) return;
      const touch = e.touches[0];
      if (!touch) return;
      const el = e.currentTarget;
      const x = touch.clientX;
      const y = touch.clientY;
      s.touchId = touch.identifier;
      s.startX = x;
      s.startY = y;
      s.timer = window.setTimeout(() => {
        s.timer = null;
        s.fired = true;
        s.suppressClickUntil = Infinity;
        openRef.current({
          clientX: x,
          clientY: y,
          preventDefault() {},
          stopPropagation() {},
          clear: bandFor(el),
        }, target);
      }, LONG_PRESS_MS);
    },
    onTouchMove: (e: React.TouchEvent<HTMLElement>) => {
      const s = stateRef.current;
      if (s.timer === null || s.touchId === null) return;
      if (e.touches.length > 1) {
        cancelTimer();
        return;
      }
      let touch: React.Touch | undefined;
      for (let i = 0; i < e.touches.length; i++) {
        if (e.touches[i]?.identifier === s.touchId) {
          touch = e.touches[i];
          break;
        }
      }
      if (!touch) {
        cancelTimer();
        return;
      }
      const dx = touch.clientX - s.startX;
      const dy = touch.clientY - s.startY;
      if (dx * dx + dy * dy > LONG_PRESS_MOVE_PX * LONG_PRESS_MOVE_PX) {
        cancelTimer();
      }
    },
    onTouchEnd: (e: React.TouchEvent<HTMLElement>) => {
      cancelTimer();
      const s = stateRef.current;
      if (s.fired) {
        s.fired = false;
        s.suppressClickUntil = performance.now() + LONG_PRESS_CLICK_GUARD_MS;
        if (e.cancelable) e.preventDefault();
      }
    },
    onTouchCancel: () => {
      cancelTimer();
      const s = stateRef.current;
      if (s.fired) {
        s.fired = false;
        s.suppressClickUntil = performance.now() + LONG_PRESS_CLICK_GUARD_MS;
      }
    },
    onClickCapture: (e: React.MouseEvent<HTMLElement>) => {
      const s = stateRef.current;
      if (performance.now() < s.suppressClickUntil) {
        s.suppressClickUntil = 0;
        e.preventDefault();
        e.stopPropagation();
      }
    },
  });
}

export function ContextMenu({
  state,
  onClose,
}: {
  state: ContextMenuState;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const subRef = useRef<HTMLDivElement | null>(null);
  /** What had the focus when the keyboard opened the menu. */
  const openerRef = useRef<HTMLElement | null>(null);
  // Outlives the listener effect below, which runs again on every render.
  const keyboardMovedAt = useRef(-Infinity);
  // A dropdown with no room for its height on either side of its field gets a shorter one (maxHeight).
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight?: number } | null>(null);
  const [activeIdx, setActiveIdx] = useState<number>(-1);
  const [openSub, setOpenSub] = useState<{
    index: number;
    label: ReactNode;
    anchor: DOMRect;
    items: ContextMenuItem[];
  } | null>(null);
  const [subPos, setSubPos] = useState<{ top: number; left: number } | null>(null);
  const [subActiveIdx, setSubActiveIdx] = useState<number>(-1);
  // The highlight moved by a key: the menu scrolls to keep it in sight (a hovered row is in sight already).
  const keyMoved = useRef(false);
  // A dropdown scrolls its checked row into sight once, when it is first placed.
  const shownChecked = useRef(false);
  // Opened from the keyboard, the menu takes the focus once it is placed and seen: a hidden element cannot take it.
  const wantsFocus = useRef(false);
  // A row with a further menu opens it after a short rest of the pointer, so
  // a pointer crossing the row on its way down does not open it.
  const moreTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(moreTimer.current), [state]);
  const closeMores = () => {
    window.clearTimeout(moreTimer.current);
    setOpenSub(null);
    setSubPos(null);
    setSubActiveIdx(-1);
    for (const it of state?.items ?? []) if (isSelectable(it) && it.more) it.more.close();
  };
  const openSubmenuAt = (
    index: number,
    label: ReactNode,
    anchor: DOMRect,
    items: ContextMenuItem[],
    focusFirst = false,
  ) => {
    for (const it of state?.items ?? []) if (isSelectable(it) && it.more) it.more.close();
    setOpenSub({ index, label, anchor, items });
    setSubPos(null);
    const first = focusFirst ? items.findIndex((it) => isSelectable(it) && !it.disabled) : -1;
    setSubActiveIdx(first);
  };
  // On the shared Escape stack, which runs before the app's Escape cascade:
  // a listener of the menu's own would run after it and close the open note
  // as well.
  useEscapeToClose(onClose, !!state);
  const isPhone = useIsSmallScreen();

  const place = (st: NonNullable<ContextMenuState>) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const m = 8;
    const rtl = document.documentElement.dir === 'rtl';
    let left = st.alignEnd && !rtl ? st.x - rect.width : st.x;
    let top = st.y;
    const band = st.clear?.();
    if (left + rect.width > vw - m) left = Math.max(m, vw - rect.width - m);
    if (left < m) left = m;
    if (band && st.maxHeight) {
      // A dropdown: below its field, or above it, and where neither side has its height, on the larger side,
      // shorter; never over the field.
      const height = Math.min(Math.max(rect.height, el.scrollHeight), st.maxHeight);
      const below = vh - m - band.bottom, above = band.top - m;
      if (height <= below) setPos({ top: band.bottom, left });
      else if (height <= above) setPos({ top: band.top - height, left });
      else if (below >= above) setPos({ top: band.bottom, left, maxHeight: below });
      else setPos({ top: m, left, maxHeight: above });
      return;
    }
    if (band) {
      top = band.bottom;
      if (top + rect.height > vh - m && band.top - rect.height >= m) top = band.top - rect.height;
    }
    if (top + rect.height > vh - m) top = Math.max(m, vh - rect.height - m);
    setPos({ top, left });
  };

  // For each new menu: reset the highlighted row + measure/flip near
  // viewport edges. Both jobs stay in one layout effect on purpose:
  // resetting `pos` in a separate post-paint effect clobbers the
  // just-measured position and makes the menu flash then vanish.
  useLayoutEffect(() => {
    setOpenSub(null);
    setSubPos(null);
    setSubActiveIdx(-1);
    if (!state) {
      setActiveIdx(-1);
      setPos(null);
      // The focus goes back to where the keyboard opened the menu, unless the
      // chosen row moved it on (a field, a window).
      const opener = openerRef.current;
      openerRef.current = null;
      const now = document.activeElement;
      if (opener?.isConnected && (!now || now === document.body || ref.current?.contains(now))) opener.focus({ preventScroll: true });
      return;
    }
    const first = state.items.findIndex((it) => isSelectable(it) && !it.disabled);
    // A dropdown opened from the keyboard starts on its checked row, as a select's list does.
    const checked = state.maxHeight ? state.items.findIndex((it) => isSelectable(it) && !it.disabled && it.checked === true) : -1;
    setActiveIdx(state.keyboard ? (checked >= 0 ? checked : first) : -1);
    shownChecked.current = false;
    // Opened from the keyboard, the menu takes the focus, so Enter and the
    // arrows reach it and not the editor behind it.
    if (state.keyboard) {
      const now = document.activeElement;
      if (now instanceof HTMLElement && !ref.current?.contains(now)) openerRef.current = now;
    }
    wantsFocus.current = !!state.keyboard;
    place(state);
  }, [state]);

  useLayoutEffect(() => {
    if (!pos || !wantsFocus.current) return;
    wantsFocus.current = false;
    ref.current?.focus({ preventScroll: true });
  }, [pos]);

  // Measure and position an open desktop submenu beside its triggering row.
  useLayoutEffect(() => {
    if (!openSub || isPhone) return;
    const box = subRef.current?.getBoundingClientRect();
    if (!box) return;
    const m = 8;
    const rtl = document.documentElement.dir === 'rtl';
    const after = rtl ? openSub.anchor.left - box.width - 2 : openSub.anchor.right + 2;
    const before = rtl ? openSub.anchor.right + 2 : openSub.anchor.left - box.width - 2;
    const fits = (x: number) => x >= m && x + box.width <= window.innerWidth - m;
    const rawX = fits(after) ? after : fits(before) ? before : after;
    setSubPos({
      left: Math.max(m, Math.min(rawX, window.innerWidth - box.width - m)),
      top: Math.max(m, Math.min(openSub.anchor.top - 5, window.innerHeight - box.height - m)),
    });
  }, [openSub, isPhone]);

  // The list a row scrolls in: the menu itself, or on a phone the body of the bottom sheet (the panel that carries
  // `ref` does not scroll there). The row's top is measured within that list, from the boxes as drawn.
  const listOf = (row: HTMLElement, menu: HTMLElement) => row.closest<HTMLElement>('.overflow-y-auto') ?? menu;
  const topIn = (row: HTMLElement, list: HTMLElement) => row.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;

  // A dropdown, once placed, shows its checked row in the middle of its list.
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!state?.maxHeight || !pos || !menu || shownChecked.current) return;
    shownChecked.current = true;
    const at = state.items.findIndex((it) => isSelectable(it) && it.checked === true);
    const row = menu.querySelector<HTMLElement>(`[data-menu-index="${at}"]`);
    if (!row) return;
    const list = listOf(row, menu);
    list.scrollTop = Math.max(0, topIn(row, list) - (list.clientHeight - row.offsetHeight) / 2);
  }, [state, pos]);

  // The row a key lit stays in sight in a menu that scrolls.
  useLayoutEffect(() => {
    if (!keyMoved.current) return;
    keyMoved.current = false;
    const menu = ref.current;
    const row = menu?.querySelector<HTMLElement>(`[data-menu-index="${activeIdx}"]`);
    if (!menu || !row) return;
    const list = listOf(row, menu);
    const top = topIn(row, list);
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + row.offsetHeight - list.clientHeight;
  }, [activeIdx]);

  // Dismiss on outside mousedown, scroll, resize, or another contextmenu
  // elsewhere (Escape is the hook above). Capture phase so we win over list
  // clicks.
  useEffect(() => {
    if (!state) return;

    const isInsideMenu = (target: EventTarget | null) =>
      target instanceof Node && (Boolean(ref.current?.contains(target)) || Boolean(subRef.current?.contains(target)));

    const onPointerDown = (e: PointerEvent) => {
      // On phones PhoneSheet renders a full-screen backdrop that closes on
      // click/swipe; closing on pointerdown would let the trailing click fall
      // through onto items underneath.
      if (isPhone) return;
      if (ref.current && !isInsideMenu(e.target)) {
        lastDismiss = { target: e.target as Node, at: performance.now() };
        // On touch, tapping outside the menu dismisses it without activating
        // whatever link or row sits underneath (#1090). Swallow only the
        // trailing click of this gesture; clear on the next press or timeout
        // so a scroll-dismiss never eats the following tap.
        if (e.pointerType !== 'mouse') swallowNextTouchClick();
        onClose();
      }
    };
    // The long press that opened the menu fires again on Android.
    const onCtx = (e: MouseEvent) => {
      if (isLongPressEcho(e)) return;
      if (ref.current && !isInsideMenu(e.target)) onClose();
    };
    // A scroll inside the menu is the menu being read, not the page moving
    // under it: a long menu on a short screen scrolls itself.
    // The keyboard also scrolls the page to keep the caret in view, just
    // after it resizes the viewport, and that scroll is the same chrome move.
    const onScroll = (e: Event) => {
      if (isPhone) return;
      if (isInsideMenu(e.target)) return;
      if (performance.now() - keyboardMovedAt.current < 600) {
        if (state.clear) place(state);
        return;
      }
      onClose();
    };
    // A soft keyboard sliding in or out changes the viewport height and leaves
    // the width alone. That is chrome moving, not the page under the menu, and
    // it is the ordinary case on a phone: a long press takes focus off the
    // editor, the keyboard retracts, and the resize lands about 20ms after the
    // menu opened. Closing on it makes the menu flash and vanish on the first
    // try, then work on the second, once the keyboard is already down. A
    // rotation or a real window resize changes the width, and still closes.
    let lastWidth = window.innerWidth;
    const onResize = () => {
      if (window.innerWidth === lastWidth) {
        keyboardMovedAt.current = performance.now();
        if (state.clear) place(state);
        return;
      }
      lastWidth = window.innerWidth;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const rtl = document.documentElement.dir === 'rtl';
      const openKey = rtl ? 'ArrowLeft' : 'ArrowRight';
      const backKey = rtl ? 'ArrowRight' : 'ArrowLeft';

      if (openSub && !isPhone) {
        const subSelectable: number[] = [];
        openSub.items.forEach((it, idx) => {
          if (isSelectable(it) && !it.disabled) subSelectable.push(idx);
        });
        if (e.key === backKey) {
          e.preventDefault();
          setOpenSub(null);
          setSubPos(null);
          setSubActiveIdx(-1);
          return;
        }
        if (e.key === 'ArrowDown' && subSelectable.length > 0) {
          e.preventDefault();
          setSubActiveIdx((cur) => {
            const posIn = subSelectable.indexOf(cur);
            return subSelectable[posIn < 0 ? 0 : (posIn + 1) % subSelectable.length] ?? cur;
          });
          return;
        }
        if (e.key === 'ArrowUp' && subSelectable.length > 0) {
          e.preventDefault();
          setSubActiveIdx((cur) => {
            const posIn = subSelectable.indexOf(cur);
            return subSelectable[posIn < 0 ? subSelectable.length - 1 : (posIn - 1 + subSelectable.length) % subSelectable.length] ?? cur;
          });
          return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
          const picked = subActiveIdx >= 0 ? openSub.items[subActiveIdx] : undefined;
          if (picked && isSelectable(picked) && !picked.disabled) {
            e.preventDefault();
            picked.onSelect();
            onClose();
          }
          return;
        }
      }

      const items = state.items;
      const selectableIdx: number[] = [];
      items.forEach((it, i) => {
        if (isSelectable(it) && !it.disabled) selectableIdx.push(i);
      });
      if (selectableIdx.length === 0) return;

      // In a dropdown a letter moves the highlight to the next row it starts (another press, the one after),
      // as a select's list does; Enter picks. Several countries start with one letter.
      if (state.maxHeight) {
        const starts = selectableIdx.filter((i) => {
          const it = items[i];
          return !!it && isSelectable(it) && !!it.pick && matchesKey(e, [{ key: it.pick }]);
        });
        if (starts.length) {
          e.preventDefault();
          keyMoved.current = true;
          setActiveIdx((cur) => starts.find((i) => i > cur) ?? starts[0]!);
          return;
        }
      }
      const picked = state.maxHeight ? undefined : items.find(
        (it) => isSelectable(it) && !it.disabled && it.pick && matchesKey(e, [{ key: it.pick }]),
      );
      if (picked && isSelectable(picked)) {
        e.preventDefault();
        picked.onSelect();
        onClose();
        return;
      }

      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) keyMoved.current = true;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((cur) => {
          const curPos = selectableIdx.indexOf(cur);
          const nextPos =
            curPos < 0 ? 0 : (curPos + 1) % selectableIdx.length;
          return selectableIdx[nextPos] ?? cur;
        });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((cur) => {
          const curPos = selectableIdx.indexOf(cur);
          const nextPos =
            curPos < 0
              ? selectableIdx.length - 1
              : (curPos - 1 + selectableIdx.length) % selectableIdx.length;
          return selectableIdx[nextPos] ?? cur;
        });
      } else if (e.key === openKey || e.key === 'Enter' || e.key === ' ') {
        if (activeIdx < 0) return;
        const it = state.items[activeIdx];
        if (it && isSelectable(it) && !it.disabled) {
          if (it.submenu) {
            e.preventDefault();
            const row = ref.current?.querySelector<HTMLElement>(`[data-menu-index="${activeIdx}"]`);
            if (row) openSubmenuAt(activeIdx, it.label, row.getBoundingClientRect(), it.submenu, true);
            return;
          }
          if (e.key === openKey) return;
          e.preventDefault();
          it.onSelect();
          onClose();
        }
      } else if (e.key === 'Home') {
        e.preventDefault();
        const first = selectableIdx[0];
        if (first !== undefined) setActiveIdx(first);
      } else if (e.key === 'End') {
        e.preventDefault();
        const last = selectableIdx[selectableIdx.length - 1];
        if (last !== undefined) setActiveIdx(last);
      }
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('contextmenu', onCtx, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('contextmenu', onCtx, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [state, onClose, activeIdx, isPhone, openSub, subActiveIdx]);

  if (!state) return null;

  const style: React.CSSProperties = {
    position: 'fixed',
    top: pos?.top ?? state.y,
    left: pos?.left ?? measureLeft(state),
    // Hide until we've measured + flipped so it doesn't flash offscreen.
    visibility: pos ? 'visible' : 'hidden',
    ...(state.maxHeight ? { maxHeight: pos?.maxHeight ? `${pos.maxHeight}px` : `min(${state.maxHeight}px, calc(100dvh - 16px))` } : {}),
    ...(state.minWidth ? { minWidth: `min(${state.minWidth}px, calc(100vw - 16px))` } : {}),
    ...(state.maxWidth ? { maxWidth: `min(${state.maxWidth}px, calc(100vw - 16px))` } : {}),
  };

  const rows = state.items.map((it, i) => {
        if ('type' in it && it.type === 'separator') {
          return (
            <div
              key={`sep-${i}`}
              className="my-1 border-t border-divider"
            />
          );
        }
        if ('type' in it && it.type === 'header') {
          return (
            <div
              key={`hdr-${i}`}
              className={`px-3 pt-1.5 pb-0.5 text-meta font-semibold tracking-wider text-pn-muted ${it.keepCase ? '' : 'uppercase'}`}
            >
              {it.label}
            </div>
          );
        }
        const item = it;
        const active = (activeIdx === i || (!isPhone && openSub?.index === i)) && !item.disabled;
        const base =
          `w-full text-start flex items-center gap-2.5 px-3 py-1.5 [@media(hover:none)]:py-2.5 ${TOUCH_ROW} outline-none`;
        const tone = item.disabled
          ? 'opacity-40 cursor-default'
          : active
            ? item.destructive
              ? 'bg-red-500 text-white dark:bg-red-600'
              : item.success
                ? 'bg-emerald-500 text-white dark:bg-emerald-600'
                : 'bg-accent-fill text-white'
            : item.destructive
              ? 'text-danger cursor-pointer'
              : item.success
                ? 'text-success cursor-pointer'
                : 'cursor-pointer';
        return (
          <button
            key={`item-${i}`}
            data-menu-index={i}
            // A dropdown's choices are radio rows, so a screen reader says which one is current.
            role={state.maxHeight && item.checked !== undefined ? 'menuitemradio' : 'menuitem'}
            aria-checked={state.maxHeight && item.checked !== undefined ? item.checked : undefined}
            aria-haspopup={item.more || item.submenu ? 'menu' : undefined}
            aria-expanded={item.submenu ? openSub?.index === i : undefined}
            type="button"
            disabled={item.disabled}
            onMouseEnter={(e) => {
              if (item.disabled) return;
              setActiveIdx(i);
              if (item.submenu) {
                const anchor = e.currentTarget.getBoundingClientRect();
                const submenu = item.submenu;
                const label = item.label;
                window.clearTimeout(moreTimer.current);
                moreTimer.current = window.setTimeout(() => openSubmenuAt(i, label, anchor, submenu), 120);
              } else if (item.more) {
                const anchor = e.currentTarget.getBoundingClientRect();
                const more = item.more;
                setOpenSub(null);
                window.clearTimeout(moreTimer.current);
                moreTimer.current = window.setTimeout(() => more.open(anchor), 120);
              } else closeMores();
            }}
            onMouseLeave={() => {
              if (openSub?.index !== i) setActiveIdx(-1);
            }}
            // Preserve the selection / focus in whatever element the
            // user right-clicked on. Without this, clicking Cut/Copy
            // would blur the editor and collapse the selection, so
            // execCommand would fire with nothing selected.
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              if (item.disabled) return;
              if (item.submenu) {
                window.clearTimeout(moreTimer.current);
                openSubmenuAt(i, item.label, e.currentTarget.getBoundingClientRect(), item.submenu);
                return;
              }
              if (item.more) {
                window.clearTimeout(moreTimer.current);
                item.more.open(e.currentTarget.getBoundingClientRect());
                return;
              }
              item.onSelect();
              onClose();
            }}
            className={`${base} ${tone}`}
          >
            {/* Accent, like every other menu in the app. Three cases keep the
                row's own colour instead, because there the colour IS the
                message: a hovered row (white on a filled band), a destructive
                row (red) and a success row (green). A glyph that sets its own
                colour, such as the burn flame, wins over this from inside. */}
            <span
              className={`w-4 h-4 shrink-0 inline-flex items-center justify-center ${
                active || item.destructive || item.success ? '' : 'text-accent'
              }`}
            >
              {item.icon}
            </span>
            <span className={`flex-1 ${item.wrap ? 'min-w-0 whitespace-normal break-words' : 'truncate'}`}>{item.label}</span>
            {/* The word and the rocket turn white on a hovered row for the
                same reason the check mark does: the band underneath it IS the
                accent, so an accent word or a Pro colour on it is invisible. */}
            {item.pro && (
              <span className={`shrink-0 inline-flex items-center gap-1 text-meta font-semibold ${active ? 'text-white' : 'text-accent'}`}>
                <IconUpgrade size={12} onFill={active} /> Pro
              </span>
            )}
            {/* A toggle keeps the tick's place while it is off, so the menu
                is as wide either way and its longest row has room for it.
                Skip the invisible placeholder on unchecked Pro rows so Pro
                badges align flush with non-toggle Pro rows in the same menu. */}
            {item.checked !== undefined && (item.checked || !item.pro) && (
              <span className={`shrink-0 ${item.checked ? '' : 'invisible'} ${active ? 'text-white' : 'text-accent'}`}>
                <Check />
              </span>
            )}
            {(item.more || item.submenu) && (
              <span className={`shrink-0 ms-2 ${active ? 'text-white/70' : 'text-pn-muted'}`}>
                <CaretRight className="rtl:-scale-x-100" aria-hidden="true" />
              </span>
            )}
            {item.shortcut && (
              <span
                className={`text-meta ms-4 tabular-nums [@media(hover:none)]:hidden ${
                  active
                    ? 'text-white/70'
                    : 'text-pn-muted'
                }`}
              >
                {item.shortcut}
              </span>
            )}
          </button>
        );
      });

  const renderSubRows = (subItems: ContextMenuItem[]) =>
    subItems.map((it, idx) => {
      if ('type' in it && it.type === 'separator') {
        return <div key={`sub-sep-${idx}`} className="my-1 border-t border-divider" />;
      }
      if ('type' in it && it.type === 'header') {
        return (
          <div
            key={`sub-hdr-${idx}`}
            className={`px-3 pt-1.5 pb-0.5 text-meta font-semibold tracking-wider text-pn-muted ${it.keepCase ? '' : 'uppercase'}`}
          >
            {it.label}
          </div>
        );
      }
      const item = it;
      const active = subActiveIdx === idx && !item.disabled;
      const base =
        `w-full text-start flex items-center gap-2.5 px-3 py-1.5 [@media(hover:none)]:py-2.5 ${TOUCH_ROW} outline-none`;
      const tone = item.disabled
        ? 'opacity-40 cursor-default'
        : active
          ? 'bg-accent-fill text-white'
          : 'cursor-pointer';
      return (
        <button
          key={`sub-item-${idx}`}
          role="menuitem"
          type="button"
          disabled={item.disabled}
          onMouseEnter={() => { if (!item.disabled) setSubActiveIdx(idx); }}
          onMouseLeave={() => setSubActiveIdx(-1)}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (item.disabled) return;
            item.onSelect();
            onClose();
          }}
          className={`${base} ${tone}`}
        >
          <span className={`w-4 h-4 shrink-0 inline-flex items-center justify-center ${active ? '' : 'text-accent'}`}>
            {item.icon}
          </span>
          <span className="flex-1 truncate">{item.label}</span>
          {item.shortcut && (
            <span className={`text-meta font-mono ms-4 tabular-nums ${active ? 'text-white/70' : 'text-pn-muted'}`}>
              {item.shortcut}
            </span>
          )}
        </button>
      );
    });

  if (isPhone) {
    return (
      <PhoneSheet
        onClose={onClose}
        layer="z-[1000]"
        role="menu"
        panelRef={ref}
        panelProps={{
          tabIndex: -1,
          onContextMenu: (e) => {
            e.preventDefault();
            e.stopPropagation();
          },
        }}
        panelClassName="text-compact [@media(hover:none)]:text-body select-none"
        bodyClassName="py-1"
      >
        {openSub ? (
          <>
            <button
              type="button"
              onClick={() => setOpenSub(null)}
              className={`w-full text-start flex items-center gap-2 px-3 py-2.5 ${TOUCH_ROW} font-medium text-pn outline-none`}
            >
              <CaretLeft aria-hidden="true" className="text-pn-muted" />
              <span>{openSub.label}</span>
            </button>
            <div className="my-1 border-t border-divider" />
            {renderSubRows(openSub.items)}
          </>
        ) : (
          rows
        )}
      </PhoneSheet>
    );
  }

  const content = (
    <>
      <div
        ref={ref}
        role="menu"
        tabIndex={-1}
        style={style}
        // React bubbles a portal's events to the owner's ancestors, so without
        // the stop a right click on the menu opens the app menu behind it.
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        // A floor, not a width: no ceiling, so a long translation widens the menu.
        // Touch opens it from a tap (a bookmark row's "..." button), so the rows
        // grow to a finger's size there, and a menu taller than the screen
        // scrolls instead of running off it.
        className="z-[1000] min-w-[160px] max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)] overflow-y-auto py-1 outline-none rounded-md border border-divider bg-surface-2/95 backdrop-blur shadow-xl text-compact [@media(hover:none)]:text-body text-pn select-none"
      >
        {rows}
      </div>
      {openSub && (
        <div
          ref={subRef}
          role="menu"
          style={{
            position: 'fixed',
            top: subPos?.top ?? openSub.anchor.top,
            left: subPos?.left ?? openSub.anchor.right + 2,
            visibility: subPos ? 'visible' : 'hidden',
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          className="z-[1001] min-w-[180px] max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)] overflow-y-auto py-1 outline-none rounded-md border border-divider bg-surface-2/95 backdrop-blur shadow-xl text-compact text-pn select-none"
        >
          {renderSubRows(openSub.items)}
        </div>
      )}
    </>
  );

  return createPortal(content, document.body);
}
