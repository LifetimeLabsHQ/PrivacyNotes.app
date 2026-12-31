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
 * App-wide right-click menu; editable text keeps the native one (Editor.tsx and
 * EncryptedImage.tsx add exceptions). A touch long press is the platform's
 * (isTouchContextMenu); touch opens it via a button calling `open`, a note-link
 * or URL link long press (NoteLink.tsx, Editor.tsx), and useLongPressContextMenu.
 */

export type ContextMenuItem =
  | {
      type?: 'item';
      label: ReactNode;
      onSelect: () => void;
      shortcut?: string;
      /** Trailing text that is not a key, like a version. Unlike `shortcut`,
       *  it stays on touch screens. */
      detail?: string;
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
      /** Keep the menu open after `onSelect` (used for in-place menu pages). */
      stayOpen?: boolean;
      /** Show a trailing chevron for an item that opens another page. */
      trailingCaret?: boolean;
      /** Mark this row as the Back action for reverse-arrow navigation. */
      isBack?: boolean;
      /** Highlight this row when the menu opens or swaps pages in place. */
      initialFocus?: boolean;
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
    'input, textarea, [contenteditable="true"]:not([data-pn-ro-select="1"]), [contenteditable=""]:not([data-pn-ro-select="1"])',
  );
}

/**
 * True when the native menu wins: editable text (paste, spellcheck), a note
 * body even when read-only (Copy), images, and links (Open in new tab, Copy
 * link). Everywhere else, the app menu wins.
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
 * True when a `contextmenu` came from a touch long press, which belongs to the
 * platform and multi-select. Without `pointerType` (WebKit, Firefox), no hover
 * means touch. Android's echo counts too: taking it cancels the word selection.
 */
export function isTouchContextMenu(e: React.MouseEvent): boolean {
  if (isLongPressEcho(e.nativeEvent)) return true;
  const pointerType = (e.nativeEvent as PointerEvent).pointerType;
  if (pointerType) return pointerType !== 'mouse';
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(hover: none)').matches;
}

/** The second `contextmenu` Android's WebView sends, as "mouse" with button -1, after a long press selects a word. */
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
  const setItems = (items: ContextMenuItem[], keyboard?: boolean) => {
    if (items.length === 0) {
      setState(null);
      return;
    }
    setState((prev) => (prev ? { ...prev, items, ...(keyboard !== undefined ? { keyboard } : {}) } : prev));
  };
  const close = () => setState(null);
  return { state, open, setItems, close };
}

/** Delay before a touch hold opens a row menu (iOS standard, matches useMultiSelect). */
export const LONG_PRESS_MS = 500;
/** Finger travel that cancels a long press so scrolling and drawer swipes win. */
const LONG_PRESS_MOVE_PX = 10;
/** Window after touchend in which a synthetic click from the long press is dropped. */
const LONG_PRESS_CLICK_GUARD_MS = 500;

/**
 * One row menu for right-click and touch long press: iOS never fires
 * `contextmenu` on a long press. The menu opens clear of the pressed row and
 * the trailing click is dropped, so lifting the finger taps nothing. An Android
 * `contextmenu` cancels a pending hold, or re-anchors to the row just after.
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
    if (isPhone) setActiveIdx(-1);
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
    const band = st.clear?.();
    let left = st.alignEnd ? (rtl ? st.x : st.x - rect.width) : !band && rtl ? st.x - rect.width : st.x;
    let top = st.y;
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
    const preferred = state.items.findIndex((it) => isSelectable(it) && !it.disabled && it.initialFocus === true);
    // A dropdown opened from the keyboard starts on its checked row, as a select's list does.
    const checked = state.maxHeight ? state.items.findIndex((it) => isSelectable(it) && !it.disabled && it.checked === true) : -1;
    setActiveIdx(preferred >= 0 ? preferred : state.keyboard ? (checked >= 0 ? checked : first) : -1);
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
    const index = isPhone && openSub ? subActiveIdx : activeIdx;
    const row = menu?.querySelector<HTMLElement>(`[data-menu-index="${index}"]`);
    if (!menu || !row) return;
    const list = listOf(row, menu);
    const top = topIn(row, list);
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + row.offsetHeight - list.clientHeight;
  }, [activeIdx, isPhone, openSub, subActiveIdx]);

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
        // whatever link or row sits underneath. Swallow only the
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
      // A long search field resets its horizontal scroll on blur without moving the menu anchor.
      if (e.target instanceof HTMLInputElement) return;
      if (isInsideMenu(e.target)) return;
      if (performance.now() - keyboardMovedAt.current < 600) {
        if (state.clear) place(state);
        return;
      }
      onClose();
    };
    // A soft keyboard sliding in or out changes only the viewport height: chrome
    // moving, not the page. On a phone a long press takes focus off the editor and
    // the keyboard retracts about 20ms after the menu opens; closing on that makes
    // the menu flash and vanish. A width change (rotation, window resize) closes it.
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
      // Tab leaves the menu. Otherwise Enter on the next control runs the
      // old highlight through this window listener.
      if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (isInsideMenu(e.target)) openerRef.current?.focus({ preventScroll: true });
        onClose();
        return;
      }
      if (e.defaultPrevented) return;
      if ((e.key === 'Enter' || e.key === ' ') && e.target instanceof Element && e.target.matches('[data-close-button]')) return;
      const rtl = document.documentElement.dir === 'rtl';
      const openKey = rtl ? 'ArrowLeft' : 'ArrowRight';
      const backKey = rtl ? 'ArrowRight' : 'ArrowLeft';

      if (openSub && e.key === backKey) {
        e.preventDefault();
        if (isPhone) setActiveIdx(openSub.index);
        setOpenSub(null);
        setSubPos(null);
        setSubActiveIdx(-1);
        return;
      }
      if (!openSub && e.key === backKey) {
        const backItem = state.items.find((it) => isSelectable(it) && !it.disabled && it.isBack === true);
        if (backItem && isSelectable(backItem)) {
          e.preventDefault();
          backItem.onSelect();
          if (!backItem.stayOpen) onClose();
          return;
        }
      }
      if (openSub && !isPhone) {
        const subSelectable: number[] = [];
        openSub.items.forEach((it, idx) => {
          if (isSelectable(it) && !it.disabled) subSelectable.push(idx);
        });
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

      // On a phone only one level is visible. Letters and Enter must
      // index the same rows as the arrow keys, including after Back.
      const level = isPhone ? openSub : null;
      const items = level?.items ?? state.items;
      const index = level ? subActiveIdx : activeIdx;
      const highlight = level ? setSubActiveIdx : setActiveIdx;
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
          highlight((cur) => starts.find((i) => i > cur) ?? starts[0]!);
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
        highlight((cur) => {
          const curPos = selectableIdx.indexOf(cur);
          const nextPos =
            curPos < 0 ? 0 : (curPos + 1) % selectableIdx.length;
          return selectableIdx[nextPos] ?? cur;
        });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        highlight((cur) => {
          const curPos = selectableIdx.indexOf(cur);
          const nextPos =
            curPos < 0
              ? selectableIdx.length - 1
              : (curPos - 1 + selectableIdx.length) % selectableIdx.length;
          return selectableIdx[nextPos] ?? cur;
        });
      } else if (e.key === openKey || e.key === 'Enter' || e.key === ' ') {
        if (index < 0) return;
        const it = items[index];
        if (it && isSelectable(it) && !it.disabled) {
          if (it.submenu) {
            e.preventDefault();
            const row = ref.current?.querySelector<HTMLElement>(`[data-menu-index="${index}"]`);
            if (row) openSubmenuAt(index, it.label, row.getBoundingClientRect(), it.submenu, true);
            return;
          }
          if (e.key === openKey && !it.trailingCaret) return;
          e.preventDefault();
          it.onSelect();
          if (!it.stayOpen) onClose();
        }
      } else if (e.key === 'Home') {
        e.preventDefault();
        const first = selectableIdx[0];
        if (first !== undefined) highlight(first);
      } else if (e.key === 'End') {
        e.preventDefault();
        const last = selectableIdx[selectableIdx.length - 1];
        if (last !== undefined) highlight(last);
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

  const renderRows = (items: ContextMenuItem[], sub = false) => {
    const prefix = sub ? 'sub-' : '';
    return items
      .map((it, i) => {
        if ('type' in it && it.type === 'separator') {
          return (
            <div
              key={`${prefix}sep-${i}`}
              className="my-1 border-t border-divider"
            />
          );
        }
        if ('type' in it && it.type === 'header') {
          return (
            <div
              key={`${prefix}hdr-${i}`}
              className={`px-3 pt-1.5 pb-0.5 text-meta font-semibold tracking-wider text-pn-muted ${it.keepCase ? '' : 'uppercase'}`}
            >
              {it.label}
            </div>
          );
        }
        // A submenu is a single level of plain actions. Its rows always close on click.
        const item: typeof it = sub
          ? { label: it.label, icon: it.icon, shortcut: it.shortcut, disabled: it.disabled, onSelect: it.onSelect }
          : it;
        const active = (sub ? subActiveIdx === i : activeIdx === i || (!isPhone && openSub?.index === i)) && !item.disabled;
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
            key={`${prefix}item-${i}`}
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
              if (sub) return setSubActiveIdx(i);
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
              if (sub) setSubActiveIdx(-1);
              else if (openSub?.index !== i) setActiveIdx(-1);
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
              it.onSelect();
              if (!item.stayOpen) onClose();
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
            <span dir="auto" className={`flex-1 ${item.wrap ? 'min-w-0 whitespace-normal break-words' : 'truncate'} [text-align:-webkit-match-parent] [text-align:match-parent]`}>{item.label}</span>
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
            {(item.more || item.submenu || item.trailingCaret) && (
              <span className={`shrink-0 ms-2 ${active ? 'text-white/70' : 'text-pn-muted'}`}>
                <CaretRight aria-hidden="true" />
              </span>
            )}
            {item.detail && (
              <span className={`text-meta ms-4 tabular-nums ${active ? 'text-white/70' : 'text-pn-muted'}`}>
                {item.detail}
              </span>
            )}
            {item.shortcut && (
              <span
                className={`text-meta ms-4 tabular-nums ${sub ? 'font-mono' : '[@media(hover:none)]:hidden'} ${active ? 'text-white/70' : 'text-pn-muted'}`}
              >
                <span dir="ltr">{item.shortcut}</span>
              </span>
            )}
          </button>
        );
      });
  };

  const rows = renderRows(state.items);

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
              onClick={() => {
                setSubActiveIdx(-1);
                setActiveIdx(openSub.index);
                setOpenSub(null);
              }}
              className={`w-full text-start flex items-center gap-2 px-3 py-2.5 ${TOUCH_ROW} font-medium text-pn outline-none`}
            >
              <CaretLeft aria-hidden="true" className="text-pn-muted" />
              <span>{openSub.label}</span>
            </button>
            <div className="my-1 border-t border-divider" />
            {renderRows(openSub.items, true)}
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
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
        className="z-[1000] min-w-[160px] max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)] overflow-y-auto py-1 outline-none rounded-md border border-divider bg-surface-2/95 backdrop-blur shadow-xl text-compact [@media(hover:none)]:text-body text-pn select-none"
      >
        {rows}
      </div>
      {openSub && (
        <div
          ref={subRef}
          role="menu"
          style={{ position: 'fixed', top: subPos?.top ?? openSub.anchor.top, left: subPos?.left ?? openSub.anchor.right + 2, visibility: subPos ? 'visible' : 'hidden' }}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
          className="z-[1001] min-w-[180px] max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)] overflow-y-auto py-1 outline-none rounded-md border border-divider bg-surface-2/95 backdrop-blur shadow-xl text-compact text-pn select-none"
        >
          {renderRows(openSub.items, true)}
        </div>
      )}
    </>
  );

  return createPortal(content, document.body);
}
