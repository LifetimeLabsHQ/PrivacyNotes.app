import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import { type Editor as TipTapEditor } from '@tiptap/react';
import { getActiveMatchRange } from './editorSearch';
import { isImeComposing } from './imeComposing';
import { APP_KEYS, matchesKey } from './shortcutMatch';
import { isEditableTarget } from './ContextMenu';
import { hasOpenOverlay } from './useEscapeToClose';
import { getEditorCommand, insertDateText, registerEditorCommand, type EditorCommandScope } from './editorCommands';
import { readConnectionsPref, readOutlinePref, writeConnectionsPref, writeOutlinePref } from './editorPrefs';
import { proUnlocked } from './demo';
import { FormatBarContext } from './formatBarContext';
import { SLOT_PILL_HEIGHT, SLOT_PILL_WIDTH } from './EditorSlotPill';
import { stepEditorFontSize } from './editorToolbarParts';
import { isAndroidViewport } from './useKeyboardOpen';

/** First non-empty text position inside `container`, falling back to the start of `container`. */
function firstTextPoint(container: HTMLElement): [Node, number] {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if ((node.textContent?.length ?? 0) > 0) return [node, 0];
  }
  return [container, 0];
}

/** Last non-empty text position inside `container`, falling back to the end of `container`. */
function lastTextPoint(container: HTMLElement): [Node, number] {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let last: Text | null = null;
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if ((node.textContent?.length ?? 0) > 0) last = node as Text;
  }
  if (last) return [last, last.data.length];
  return [container, container.childNodes.length];
}

/**
 * Selects the note text inside `el`. Used for Cmd/Ctrl+A in a read-only
 * note, where `.ProseMirror` has `contenteditable="false"` so the browser
 * has no editing host to scope Select All to (#901).
 */
function selectElementContents(el: HTMLElement) {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  const [startNode, startOffset] = firstTextPoint(el);
  const [endNode, endOffset] = lastTextPoint(el);
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  sel.removeAllRanges();
  sel.addRange(range);
}

/**
 * Keeps a browser-native "Select all" (mobile long-press -> Select all,
 * Edit -> Select All, Firefox) inside a read-only note body.
 *
 * App chrome carries `select-none`, so Chrome and WebKit already land inside
 * `.ProseMirror` without mutating the selection (critical on mobile, where
 * rewriting a selection can dismiss the floating Copy toolbar). This clamps
 * the remaining escapes - Firefox, side-by-side notes, or any sibling text -
 * only when a selection that started inside `container` expands past it.
 *
 * Returns whether the resulting selection lives inside `container`.
 */
export function clampReadOnlySelection(
  sel: Selection | null,
  container: HTMLElement,
  wasInside: boolean,
): boolean {
  if (!sel || sel.rangeCount === 0) return false;
  const range = sel.getRangeAt(0);
  const startIn = container.contains(range.startContainer);
  const endIn = container.contains(range.endContainer);
  if (startIn && endIn) return true;
  if (!wasInside || sel.isCollapsed) return false;
  let overlaps = startIn || endIn;
  if (!overlaps) {
    try {
      overlaps = range.comparePoint(container, 0) <= 0
        && range.comparePoint(container, container.childNodes.length) >= 0;
    } catch {
      overlaps = false;
    }
  }
  if (!overlaps) return false;
  const clamped = document.createRange();
  if (startIn) clamped.setStart(range.startContainer, range.startOffset);
  else {
    const [startNode, startOffset] = firstTextPoint(container);
    clamped.setStart(startNode, startOffset);
  }
  if (endIn) clamped.setEnd(range.endContainer, range.endOffset);
  else {
    const [endNode, endOffset] = lastTextPoint(container);
    clamped.setEnd(endNode, endOffset);
  }
  sel.removeAllRanges();
  sel.addRange(clamped);
  return true;
}

/** True on Android (native app or Android browser), where Blink's native
 *  "Select all" ignores `select-none` for handle bounds and disabled
 *  `<textarea>` highlights whenever the selection has no editing host (#901). */
export const isAndroidSelectionHostNeeded = isAndroidViewport;

/**
 * Temporarily gives Android Blink a read-only editing host on `.ProseMirror`
 * while a non-collapsed text selection sits inside a read-only note (#901).
 *
 * Without an editing host (`contenteditable="false"`), Android's native
 * ActionMode "Select all" selects all of `document.body`, highlighting the
 * disabled title `<textarea>` and dropping the end handle onto the bottom bar
 * while hiding those leaked endpoints from `window.getSelection()`. Promoting
 * `.ProseMirror` only after a non-collapsed selection starts keeps normal taps
 * non-editable (no caret, teardrop handle, or keyboard), while scoping native
 * "Select all" cleanly inside `.ProseMirror` with both handles and the
 * floating Copy toolbar intact. `inputmode="none"` keeps the soft keyboard
 * closed, `data-pn-ro-select="1"` keeps edit-only CSS chrome hidden, and
 * capture-phase edit guards keep the note strictly read-only.
 */
export function createReadOnlySelectHost(
  pm: HTMLElement,
  canEdit: () => boolean,
): { sync: (active: boolean) => void; dispose: () => void } {
  let promoted = false;
  let prevSpellcheck: string | null = null;

  const blockEdit = (e: Event) => {
    if (!promoted) return;
    e.preventDefault();
  };
  const blockEditKey = (e: KeyboardEvent) => {
    if (!promoted) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Backspace' || e.key === 'Delete' || e.key === 'Enter' || e.key.length === 1) {
      e.preventDefault();
    }
  };

  pm.addEventListener('beforeinput', blockEdit, true);
  pm.addEventListener('cut', blockEdit, true);
  pm.addEventListener('paste', blockEdit, true);
  pm.addEventListener('drop', blockEdit, true);
  pm.addEventListener('keydown', blockEditKey, true);

  const release = () => {
    if (!promoted) return;
    promoted = false;
    pm.removeAttribute('data-pn-ro-select');
    pm.removeAttribute('inputmode');
    if (prevSpellcheck === null) pm.removeAttribute('spellcheck');
    else pm.setAttribute('spellcheck', prevSpellcheck);
    prevSpellcheck = null;
    pm.setAttribute('contenteditable', canEdit() ? 'true' : 'false');
  };

  const sync = (active: boolean) => {
    if (active) {
      if (promoted) return;
      promoted = true;
      prevSpellcheck = pm.getAttribute('spellcheck');
      pm.setAttribute('data-pn-ro-select', '1');
      pm.setAttribute('inputmode', 'none');
      pm.setAttribute('spellcheck', 'false');
      pm.setAttribute('contenteditable', 'true');
    } else {
      release();
    }
  };

  const dispose = () => {
    release();
    pm.removeEventListener('beforeinput', blockEdit, true);
    pm.removeEventListener('cut', blockEdit, true);
    pm.removeEventListener('paste', blockEdit, true);
    pm.removeEventListener('drop', blockEdit, true);
    pm.removeEventListener('keydown', blockEditKey, true);
  };

  return { sync, dispose };
}

/** The note body's top padding (`.ProseMirror` in index.css). The corner
 * pills and the outline panel start at the top of that padding, so the
 * float that keeps text beside them only covers what hangs below it.
 */
const EDITOR_TOP_PAD_PX = 16;

/** Breathing room (px) kept below the sticky pill cluster when exposing a focused body control. */
const FOCUSED_CONTROL_CLEARANCE_PX = 8;
/** Grace window (ms) after manual downward input so scrolling never fights the reader. */
const MANUAL_DOWN_GRACE_MS = 220;
/** Extension (ms) per strictly downward scroll frame while inertial or smooth coasting continues. */
const MOMENTUM_EXTEND_MS = 240;

function isSpaceNonScrollTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable && !target.closest('[data-pn-ro-select="1"]')) return true;
  return !!target.closest(
    'input, textarea, select, button, summary, [role="button"], [role="textbox"], [role="combobox"]',
  );
}

function findVerticalScroller(start: HTMLElement): HTMLElement | null {
  let cur: HTMLElement | null = start;
  while (cur) {
    const oy = getComputedStyle(cur).overflowY;
    if (oy === 'auto' || oy === 'scroll') return cur;
    cur = cur.parentElement;
  }
  return null;
}

function stickyPillsBounds(pillsEl: HTMLElement): { left: number; top: number; right: number; bottom: number } | null {
  const pills = pillsEl.querySelectorAll<HTMLElement>('[data-pn-slot-pill]');
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const pill of pills) {
    const r = pill.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (r.left < left) left = r.left;
    if (r.top < top) top = r.top;
    if (r.right > right) right = r.right;
    if (r.bottom > bottom) bottom = r.bottom;
  }
  if (!Number.isFinite(left)) return null;
  const hostTop = pillsEl.getBoundingClientRect().top;
  return { left, top: Math.min(hostTop, top), right, bottom };
}

function exposeFocusedBodyControl(
  root: HTMLElement,
  pillsEl: HTMLElement,
  scroller: HTMLElement,
  fromFocus: boolean,
): boolean {
  const active = document.activeElement;
  if (!(active instanceof Element) || pillsEl.contains(active)) return false;
  const pm = root.querySelector('.ProseMirror');
  if (!pm || active === pm || !pm.contains(active)) return false;
  if (scroller.scrollHeight <= scroller.clientHeight + 1) return false;

  const rect = active.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const pills = stickyPillsBounds(pillsEl);
  if (!pills) return false;

  const noticeEl = root.querySelector<HTMLElement>('.pn-notice-row');
  const noticeRect = noticeEl ? noticeEl.getBoundingClientRect() : null;
  const hasNotice = !!noticeRect && noticeRect.height > 0;
  const obstacleBottom = hasNotice ? Math.max(pills.bottom, noticeRect.bottom) : pills.bottom;

  const hitsPills =
    rect.right > pills.left - 2
    && rect.left < pills.right + 2
    && rect.bottom > pills.top
    && rect.top < pills.bottom + 2;
  const hitsNotice = hasNotice && rect.bottom > noticeRect.top && rect.top < noticeRect.bottom + 2;
  const scrollerTop = scroller.getBoundingClientRect().top;
  const behindTopChrome = fromFocus && rect.bottom > scrollerTop && rect.top < pills.top;

  if (!hitsPills && !hitsNotice && !behindTopChrome) return false;
  const needDown = Math.ceil(obstacleBottom + FOCUSED_CONTROL_CLEARANCE_PX - rect.top);
  if (needDown <= 0) return false;
  const nextTop = Math.max(0, scroller.scrollTop - needDown);
  if (Math.abs(nextTop - scroller.scrollTop) < 1) return false;
  scroller.scrollTop = nextTop;
  return true;
}

/**
 * Keeps focused controls inside `.ProseMirror` clear of the sticky corner pills
 * on focus and programmatic scroll without fighting manual downward scrolls.
 */
export function useStickyPillFocusClearance(
  rootRef: RefObject<HTMLDivElement | null>,
  pills: HTMLDivElement | RefObject<HTMLDivElement | null> | null,
  disabled = false,
): void {
  useEffect(() => {
    const pillsEl = pills && 'current' in pills ? pills.current : pills;
    if (disabled || !pillsEl) return;
    const root = rootRef.current;
    if (!root) return;
    const scroller = findVerticalScroller(root);
    if (!scroller) return;

    let lastScrollTop = scroller.scrollTop;
    let manualDownUntil = 0;
    let continueDown = false;
    let touchActive = false;
    let touchMovedUp = false;
    let scrollbarActive = false;
    let scrollbarMovedUp = false;

    const armManualDown = (ms: number) => {
      manualDownUntil = Math.max(manualDownUntil, performance.now() + ms);
      continueDown = true;
    };
    const clearManualDown = () => {
      manualDownUntil = 0;
      continueDown = false;
    };

    const check = (fromFocus: boolean) => {
      if (!fromFocus && (touchActive || scrollbarActive || performance.now() < manualDownUntil)) return;
      if (exposeFocusedBodyControl(root, pillsEl, scroller, fromFocus)) {
        lastScrollTop = scroller.scrollTop;
      }
    };

    const onScrollbarRelease = () => releaseScrollbar(true);
    const onWindowBlur = () => releaseScrollbar(false);
    function releaseScrollbar(keepGrace: boolean) {
      if (!scrollbarActive) return;
      scrollbarActive = false;
      window.removeEventListener('pointerup', onScrollbarRelease);
      window.removeEventListener('pointercancel', onScrollbarRelease);
      window.removeEventListener('blur', onWindowBlur);
      if (!keepGrace) {
        scrollbarMovedUp = false;
        return;
      }
      if (scrollbarMovedUp) {
        scrollbarMovedUp = false;
        clearManualDown();
        check(false);
      } else {
        armManualDown(MANUAL_DOWN_GRACE_MS);
      }
    }

    const onFocusIn = () => {
      clearManualDown();
      check(true);
    };
    const onScroll = () => {
      const curTop = scroller.scrollTop;
      const delta = curTop - lastScrollTop;
      lastScrollTop = curTop;

      if (touchActive) {
        if (delta < -0.5) touchMovedUp = true;
        else if (delta > 0.5) touchMovedUp = false;
        return;
      }
      if (scrollbarActive) {
        if (delta < -0.5) scrollbarMovedUp = true;
        else if (delta > 0.5) scrollbarMovedUp = false;
        return;
      }

      if (delta < -0.5) {
        clearManualDown();
      } else if (delta > 0.5 && continueDown && performance.now() < manualDownUntil) {
        manualDownUntil = performance.now() + MOMENTUM_EXTEND_MS;
        return;
      }
      check(false);
    };
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY > 0) armManualDown(MANUAL_DOWN_GRACE_MS);
      else if (e.deltaY < 0) clearManualDown();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (isImeComposing(e) || e.defaultPrevented) return;
      const isSpace = e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.altKey && !isSpaceNonScrollTarget(e.target);
      if (e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === 'End' || (isSpace && !e.shiftKey)) {
        armManualDown(MANUAL_DOWN_GRACE_MS);
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Home' || (isSpace && e.shiftKey)) {
        clearManualDown();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.target !== scroller || e.button !== 0 || e.pointerType === 'touch') return;
      scrollbarMovedUp = false;
      if (!scrollbarActive) {
        scrollbarActive = true;
        window.addEventListener('pointerup', onScrollbarRelease, { passive: true });
        window.addEventListener('pointercancel', onScrollbarRelease, { passive: true });
        window.addEventListener('blur', onWindowBlur);
      }
    };
    const onTouchStart = () => {
      touchActive = true;
      touchMovedUp = false;
      clearManualDown();
    };
    const onTouchEnd = (e: Event) => {
      if ('touches' in e && (e as TouchEvent).touches.length > 0) return;
      if (!touchActive) return;
      touchActive = false;
      if (touchMovedUp) {
        touchMovedUp = false;
        clearManualDown();
        check(false);
      } else {
        armManualDown(MANUAL_DOWN_GRACE_MS);
      }
    };

    const ro = new ResizeObserver(() => check(false));
    ro.observe(pillsEl);
    ro.observe(scroller);
    const pm = root.querySelector('.ProseMirror');
    if (pm) ro.observe(pm);

    root.addEventListener('focusin', onFocusIn);
    scroller.addEventListener('scroll', onScroll, { passive: true });
    scroller.addEventListener('wheel', onWheel, { passive: true });
    scroller.addEventListener('keydown', onKeyDown);
    scroller.addEventListener('pointerdown', onPointerDown, { passive: true });
    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    scroller.addEventListener('touchend', onTouchEnd, { passive: true });
    scroller.addEventListener('touchcancel', onTouchEnd, { passive: true });

    return () => {
      releaseScrollbar(false);
      ro.disconnect();
      root.removeEventListener('focusin', onFocusIn);
      scroller.removeEventListener('scroll', onScroll);
      scroller.removeEventListener('wheel', onWheel);
      scroller.removeEventListener('keydown', onKeyDown);
      scroller.removeEventListener('pointerdown', onPointerDown);
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchend', onTouchEnd);
      scroller.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [rootRef, pills, disabled]);
}

type PillsReserve = { width: number; height: number };
const NO_PILLS: PillsReserve = { width: 0, height: 0 };

/**
 * The values the root variables below last took in a note editor. Every
 * note opens in a new Editor, and a CSS variable that changes on an element
 * above the note body restyles every block in it: on WebKitGTK (the Linux
 * app) about half a second per change for a table of a few thousand cells
 * (#806). A new root starts on the values the last note ended with, which
 * nearly always are the ones it measures, so its own writes change nothing.
 * The history preview has no pills and no bar, so it neither reads nor
 * writes them.
 */
const lastRootVars: Record<string, string> = {};

function setRootVar(root: HTMLElement, name: string, value: string, remember: boolean): void {
  if (remember) lastRootVars[name] = value;
  root.style.setProperty(name, value);
}

/** Which bar holds the editor's top-right slot. */
type EditorBar = 'none' | 'find' | 'replace';

/**
 * The two panels of the top-right corner, the outline and Connections: one
 * at a time, each remembered on this device. `onOpen` runs when Connections
 * opens (the formatted editor closes its find bar there; the outline's
 * callers close it themselves). Shared by the formatted editor and the
 * preview beside the Markdown view (SourcePreviewPane.tsx).
 */
export function useCornerPanels(onOpen?: () => void) {
  const [outlineOpen, setOutlineOpenRaw] = useState(readOutlinePref);
  const [connectionsOpen, setConnectionsOpenRaw] = useState(() => !readOutlinePref() && readConnectionsPref());
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const setOutlineOpen = useCallback((next: boolean | ((v: boolean) => boolean)) => {
    setOutlineOpenRaw((v) => {
      const open = typeof next === 'function' ? next(v) : next;
      if (open) setConnectionsOpenRaw(false);
      return open;
    });
  }, []);
  const setConnectionsOpen = useCallback((open: boolean) => {
    setConnectionsOpenRaw(open);
    if (open) {
      setOutlineOpenRaw(false);
      onOpenRef.current?.();
    }
  }, []);
  const closePanels = useCallback(() => {
    setOutlineOpenRaw(false);
    setConnectionsOpenRaw(false);
  }, []);
  // Persist the open/closed choices.
  useEffect(() => {
    writeOutlinePref(outlineOpen);
  }, [outlineOpen]);
  useEffect(() => {
    writeConnectionsPref(connectionsOpen);
  }, [connectionsOpen]);
  return { outlineOpen, setOutlineOpen, connectionsOpen, setConnectionsOpen, closePanels };
}

export function useEditorPanels({
  rootRef,
  editorRef,
  editor,
  readOnly,
  preview,
  toolbarVisible,
  isPro,
  onOpenUpgrade,
  idle = false,
  pillsSticky = true,
  commandScope = 'private',
}: {
  rootRef: RefObject<HTMLDivElement | null>;
  editorRef: RefObject<TipTapEditor | null>;
  editor: TipTapEditor | null;
  readOnly: boolean;
  /** The note history preview: no bars, no outline, no shortcuts. */
  preview: boolean;
  toolbarVisible: boolean;
  isPro: boolean;
  /** Opens the upgrade modal when a free account asks for replace. */
  onOpenUpgrade?: (trigger: 'replace') => void;
  /** The other side of two items side by side: its bars stay, but it takes
   *  no keys and registers no commands, so they reach the focused side only. */
  idle?: boolean;
  /** False on phones where corner pills scroll away with the top of the note. */
  pillsSticky?: boolean;
  /** Command registry bucket isolating private and Shared Space editors. */
  commandScope?: EditorCommandScope;
}) {
  // The find bar (Cmd/Ctrl+F) and the replace bar (Option/Alt+Cmd/Ctrl+F).
  // One value rather than two flags: the bars share the slot and the
  // search plugin, so opening one is closing the other. focusTick bumps on
  // every open so the bar's input takes focus and selects its text.
  const [bar, setBar] = useState<EditorBar>('none');
  const [barFocusTick, setBarFocusTick] = useState(0);
  // The word a search result opened the find bar on, or null for a bar the
  // reader opened. The tick changes on every seeded open and keys the bar in
  // Editor.tsx, so a repeat takes the new word even while the bar is up.
  const [findSeed, setFindSeed] = useState<{ term: string; exactTag?: boolean; tick: number } | null>(null);
  // The term a bar starts on when the reader swaps find for replace or back
  // with the button in the bar, so the swap keeps what they typed.
  const [swapTerm, setSwapTerm] = useState('');
  // Document outline panel. Opened via the top-right toggle or Cmd/Ctrl+Shift+O;
  // shares the top-right slot with the find bar, so only one is open at a time.
  // The Connections panel opens there too, and closes the bar.
  const { outlineOpen, setOutlineOpen, connectionsOpen, setConnectionsOpen, closePanels } =
    useCornerPanels(useCallback(() => setBar('none'), []));
  // The row of corner pills (find, the outline), measured so the note's
  // first lines wrap beside it instead of under it. The footprint is the
  // collapsed row whether the outline is open or not: the open panel covers
  // the note below that row, so opening or closing it moves no text.
  const [pillsEl, setPillsEl] = useState<HTMLDivElement | null>(null);
  // Null until the row is first measured: the root keeps the values it
  // started on (lastRootVars) instead of passing through zero.
  const [pillsReserve, setPillsReserve] = useState<PillsReserve | null>(null);
  const [rootStyle] = useState(() => (preview ? undefined : ({ ...lastRootVars } as CSSProperties)));
  useLayoutEffect(() => {
    if (!pillsEl) {
      // The row's ref reaches state one render after the row itself: while
      // the row is on the page, that render measures it.
      if (rootRef.current?.querySelector('[data-pn-pills]')) return;
      setPillsReserve(NO_PILLS);
      return;
    }
    const report = () => {
      // Counted, never measured: a pill's label slides out on hover and the
      // open panel stands where the outline pill was, and neither may move
      // the text. Each slot is one collapsed pill, plus 8px of air.
      const slots = [...pillsEl.children].filter((k) => (k as HTMLElement).offsetWidth > 0).length;
      const gap = parseFloat(getComputedStyle(pillsEl).columnGap) || 0;
      const width = slots ? slots * SLOT_PILL_WIDTH + (slots - 1) * gap + 8 : 0;
      const height = slots ? SLOT_PILL_HEIGHT : 0;
      setPillsReserve((r) => (r && r.width === width && r.height === height ? r : { width, height }));
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(pillsEl);
    return () => ro.disconnect();
  }, [pillsEl]);

  /** Mirror of `bar` for the capture-phase Esc guard, which is registered
   *  once and must not re-subscribe on every open/close. */
  const barRef = useRef<EditorBar>('none');
  useEffect(() => { barRef.current = bar; }, [bar]);

  /**
   * Close whichever bar is open, leaving the caret ON the match the reader
   * was looking at rather than wherever it was before the search.
   *
   * Highlighting is decoration-only - it highlights and scrolls without ever
   * moving the selection - so on close the caret is still at the top of the
   * note, and focusing it scrolled the whole view back there, undoing the
   * search. Parking the selection on the active hit first is what a
   * browser's own find does.
   *
   * Shared by each bar's X button (via onClose) and both keyboard toggles,
   * so none of them can drift apart.
   */
  const closeBar = useCallback(() => {
    setBar('none');
    if (!editorRef.current) return;
    const ed = editorRef.current;
    const hit = getActiveMatchRange(ed.view);
    if (hit) ed.chain().focus().setTextSelection(hit).run();
    else ed.commands.focus();
  }, []);

  const openFind = useCallback((term = '') => {
    setFindSeed(null);
    setSwapTerm(term);
    setBar('find');
    setBarFocusTick((t) => t + 1);
    closePanels();
  }, [closePanels]);

  /**
   * Open the find bar on a word the list search matched in this note, so the
   * open note shows its hits as the query is typed (GitHub #288). No focus
   * tick: the reader is in the list search box or clicked a result, never
   * the bar, and the caret stays put. On a phone that is the difference
   * between a highlight and a keyboard.
   */
  const openFindWith = useCallback((term: string, exactTag = false) => {
    setFindSeed((s) => ({ term, exactTag, tick: (s?.tick ?? 0) + 1 }));
    setBar('find');
    closePanels();
  }, [closePanels]);

  /** Mirror of `findSeed` for closeSeededFind, which fires from an effect in
   *  NotesView and must not re-subscribe on every seed. */
  const findSeedRef = useRef(findSeed);
  useEffect(() => { findSeedRef.current = findSeed; }, [findSeed]);

  /**
   * Close the find bar only if the list search opened it. Runs when that
   * search is emptied, so the bar leaves with the query that brought it.
   * Neither parks the caret nor focuses the note the way closeBar does: the
   * reader is in the list search box, and must stay there.
   */
  const closeSeededFind = useCallback(() => {
    if (findSeedRef.current && barRef.current === 'find') setBar('none');
    setFindSeed(null);
  }, []);

  /**
   * Replace is the Pro half of search, and this is its one gate: the
   * shortcut and the "..." menu row both land here, so a free account meets
   * the same upgrade pitch from either. `proUnlocked`, so the public demo
   * hands the feature out like every other client-side gate. A read-only
   * note refuses before the pitch: it cannot take the action at all.
   */
  const openReplace = useCallback((term = '') => {
    if (readOnly) return;
    if (!proUnlocked(isPro)) {
      onOpenUpgrade?.('replace');
      return;
    }
    setSwapTerm(term);
    setBar('replace');
    setBarFocusTick((t) => t + 1);
    closePanels();
  }, [readOnly, isPro, onOpenUpgrade, closePanels]);

  // Turning read-only on under an open replace bar closes it. The find bar
  // stays: finding is reading, and a read-only note keeps it.
  useEffect(() => {
    if (readOnly) setBar((b) => (b === 'replace' ? 'none' : b));
  }, [readOnly]);

  /**
   * The single open/close path, shared by Cmd/Ctrl+F and the corner magnifier
   * so the two cannot drift: whichever one you reach for, pressing it again
   * closes the bar. Reads the mirror ref rather than state because both callers
   * fire from event handlers, long after the effect above has synced it.
   * Pressed while the replace bar is up, it swaps to the find bar.
   */
  const toggleFind = useCallback(() => {
    if (barRef.current === 'find') closeBar();
    else openFind();
  }, [closeBar, openFind]);

  /** The swap button in either bar: find grows into replace, replace
   *  shrinks back to find, and the term the reader typed goes along. */
  const swapBar = useCallback((term: string) => {
    if (barRef.current === 'find') openReplace(term);
    else openFind(term);
  }, [openFind, openReplace]);

  /** Same shape for replace: the shortcut and the menu row both toggle. */
  const toggleReplace = useCallback(() => {
    if (barRef.current === 'replace') closeBar();
    else openReplace();
  }, [closeBar, openReplace]);

  // The same three toggles for command mode in the search field. Command
  // mode offers a command only while it is registered, so a read-only note,
  // which refuses replace, does not offer it.
  useEffect(() => {
    if (preview || idle) return;
    const off = [
      registerEditorCommand('find', toggleFind, commandScope),
      ...(readOnly ? [] : [registerEditorCommand('findReplace', toggleReplace, commandScope)]),
      registerEditorCommand('outline', () =>
        setOutlineOpen((v) => {
          if (!v) setBar('none');
          return !v;
        }), commandScope,
      ),
    ];
    return () => off.forEach((f) => f());
  }, [preview, idle, readOnly, toggleFind, toggleReplace, commandScope]);

  // The date inserts, while the note can be edited. The Markdown source view
  // registers its own (MarkdownSourceEditor.tsx), since this editor is not
  // mounted there.
  useEffect(() => {
    if (preview || idle || readOnly || !editor) return;
    const off = [
      registerEditorCommand('insertDate', () => insertDateText(editor, 'date'), commandScope),
      registerEditorCommand('insertDateTime', () => insertDateText(editor, 'dateTime'), commandScope),
    ];
    return () => off.forEach((f) => f());
  }, [preview, idle, readOnly, editor, commandScope]);

  // Cmd/Ctrl+F opens find, Option/Alt+Cmd/Ctrl+F opens replace, and
  // Cmd/Ctrl+Shift+O toggles the outline. One document-level capture listener
  // catches all three, and the date keys, whether the caret is in the editor
  // body or the editor is merely on screen. We stand down when focus is
  // in some other input/textarea (e.g. the note-list search) so we don't hijack
  // their shortcuts; our own UI lives inside rootRef so it still counts.
  useEffect(() => {
    if (preview || idle) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isImeComposing(e)) return;
      const root = rootRef.current;
      if (!root) return;
      const ae = document.activeElement as HTMLElement | null;
      const inEditor = !!ae && root.contains(ae);
      // Stand down whenever focus is in an input/textarea that is NOT ours -
      // the note-list search box being the one that matters. This check has to
      // come FIRST, before the Escape branch: the find bar being open must not
      // give us a claim on Escape typed into somebody else's field, or Esc
      // stops clearing the list search.
      const inForeignField = !!ae && /^(input|textarea)$/i.test(ae.tagName) && !inEditor;

      // Swallow Escape while one of OUR bars is open and focus is ours, so it
      // neither closes the bar nor reaches the global Esc cascade in
      // useKeyboardShortcuts.
      //
      // That cascade calls handleCloseEditor(), which does setSelectedId(null)
      // - and on desktop the auto-select effect immediately re-selects the
      // same note, REMOUNTING the editor (it is keyed by note id). That is the
      // "Esc scrolls every note to the top" behaviour: not a scroll at all, a
      // deselect and remount, which also wiped searchOpen. Removing Esc from
      // the bar's own handler was therefore not enough on its own.
      //
      // This listener is capture-phase on `document` and the cascade is
      // bubble-phase on `window`, so stopPropagation here wins. Esc with the
      // bar closed, or with focus in the list search, is untouched.
      if (e.key === 'Escape') {
        if (barRef.current !== 'none' && !inForeignField) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }

      // Select all in a read-only note: without contenteditable="true" the
      // browser has no editing host and selects the whole page (#901). Keep
      // it inside this note's body unless a text field, an overlay, or list
      // multi-select owns the shortcut.
      if (readOnly && matchesKey(e, APP_KEYS.selectAll)) {
        const pm = editorRef.current?.view.dom;
        if (!pm || hasOpenOverlay() || isEditableTarget(e.target) || isEditableTarget(ae)) return;
        if (document.querySelector('[data-selection-mode]')) return;
        e.preventDefault();
        selectElementContents(pm);
        return;
      }

      // The date keys run the insert registered while the note can be
      // edited; with none registered, the key is left to the browser.
      const insert = matchesKey(e, APP_KEYS.insertDate)
        ? getEditorCommand('insertDate', commandScope)
        : matchesKey(e, APP_KEYS.insertDateTime)
          ? getEditorCommand('insertDateTime', commandScope)
          : null;
      if (insert !== null) {
        if (inForeignField || !insert) return;
        e.preventDefault();
        insert();
        return;
      }

      // Font size step shortcuts (Mod+> / Mod+<) run only while the note body
      // itself is editable and focused, never inside Find/Replace or overlays.
      const sizeStep = matchesKey(e, APP_KEYS.fontSizeIncrease)
        ? 1
        : matchesKey(e, APP_KEYS.fontSizeDecrease)
          ? -1
          : 0;
      if (sizeStep !== 0) {
        const ed = editorRef.current;
        if (!readOnly && ed && !ed.isDestroyed && !hasOpenOverlay() && !!ae && ed.view.dom.contains(ae)) {
          e.preventDefault();
          e.stopPropagation();
          stepEditorFontSize(ed, sizeStep);
        }
        return;
      }

      // Option+Cmd+F opens replace (Alt+Ctrl+F off the Mac). On macOS Option
      // turns F into ƒ, which the matcher reads back as F. Off the Mac,
      // Ctrl+Alt is also AltGr, and a keyboard that types a character there
      // ("[" is AltGr+F in Czech) keeps the character.
      if (matchesKey(e, APP_KEYS.findReplace)) {
        if (inForeignField) return;
        e.preventDefault();
        toggleReplace();
        return;
      }
      // The Connections panel registers its toggle only while its pill is
      // shown, so on a note with no links the key does nothing.
      if (matchesKey(e, APP_KEYS.connections)) {
        const toggle = getEditorCommand('connections', commandScope);
        if (inForeignField || !toggle) return;
        e.preventDefault();
        toggle();
        return;
      }

      const isOutline = matchesKey(e, APP_KEYS.outline);
      const isFind = matchesKey(e, APP_KEYS.find);
      if (!isOutline && !isFind) return;
      if (inForeignField) return;
      e.preventDefault();
      if (isOutline) {
        // The outline and the bars share the top-right slot - one at a time.
        setOutlineOpen((v) => {
          if (!v) setBar('none');
          return !v;
        });
        return;
      }
      // Cmd/Ctrl+F TOGGLES. It is the only key that closes the bar: Esc used
      // to, but Esc is a global "get me out" that scrolls the note back to the
      // top, so it fought the caret-parking in closeFind - the bar closed
      // correctly and the note jumped anyway. Closing with the same key that
      // opened it is also the more discoverable pairing.
      //
      // The toggle has to live HERE rather than in FindBar's own keydown: this
      // listener is capture-phase on `document`, so it sees Cmd+F before any
      // handler inside the bar could.
      toggleFind();
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [preview, idle, readOnly, toggleFind, toggleReplace, commandScope]);

  // Keep browser-native "Select all" inside a read-only note body (even in
  // `preview`, e.g. version history or split preview) without touching
  // selections that already sit inside `.ProseMirror`.
  useEffect(() => {
    if (!readOnly || !editor || editor.isDestroyed) return;
    const pm = editor.view.dom;
    const selectHost = isAndroidSelectionHostNeeded()
      ? createReadOnlySelectHost(pm, () => !editor.isDestroyed && editor.isEditable)
      : null;
    let wasInside = false;
    const onPointerDown = (e: Event) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (pm.contains(target)) {
        wasInside = true;
      } else if (
        target instanceof Element
        && target.closest('.ProseMirror, input, textarea, [contenteditable="true"], [role="dialog"], [aria-modal="true"]')
      ) {
        wasInside = false;
        selectHost?.sync(false);
      }
    };
    const onSelectionChange = () => {
      if (editor.isDestroyed) return;
      const inOverlay = !!pm.closest('[role="dialog"], [aria-modal="true"]');
      if (hasOpenOverlay() && !inOverlay) {
        wasInside = false;
        selectHost?.sync(false);
        return;
      }
      const sel = window.getSelection();
      // Mobile browsers (Android Chrome / WebView) can briefly emit an empty
      // selectionchange when the user taps "Select all" in the OS ActionMode
      // menu before expanding to the full document. Keep `wasInside` across
      // that empty gap so the clamp still runs; only a real selection outside
      // `pm` clears it (#901).
      if (!sel || sel.rangeCount === 0) {
        selectHost?.sync(false);
        return;
      }
      wasInside = clampReadOnlySelection(sel, pm, wasInside);
      selectHost?.sync(wasInside && !sel.isCollapsed);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('selectionchange', onSelectionChange);
      selectHost?.dispose();
    };
  }, [readOnly, editor]);


  // The pill row's footprint becomes a top-right spacer (see
  // .ProseMirror::before), so the first line wraps beside it. The spacer
  // starts at the top of the body's padding, so it only has to cover what
  // hangs BELOW that.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const reserve = pillsReserve;
    if (!root || !reserve) return;
    const fh = Math.max(0, reserve.height - EDITOR_TOP_PAD_PX);
    setRootVar(root, '--pn-outline-fw', `${fh > 0 ? reserve.width : 0}px`, !preview);
    setRootVar(root, '--pn-outline-fh', `${fh}px`, !preview);
    // A note that starts with a box (a callout, a code block) cannot wrap
    // beside the pills, so it starts below them instead (pn-top-line-pad).
    setRootVar(root, '--pn-pills-clear', `${reserve.height}px`, !preview);
  }, [pillsReserve, preview]);

  useStickyPillFocusClearance(rootRef, pillsEl, preview || !pillsSticky);

  // Pin the find and replace bars just below the formatting toolbar. The toolbar height
  // varies (one row, or two when the overflow row is expanded), so measure it
  // live and expose it as a CSS var the bar's sticky `top` reads. Falls back
  // to 0 when the toolbar is hidden so the bar pins under the tag row instead,
  // and when it sits at the bottom, outside this root. Moving the bar to the
  // top or the bottom re-measures, so the pills never cover it.
  const barPosition = useContext(FormatBarContext).position;
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const toolbarEl = root.querySelector('.pn-editor-toolbar') as HTMLElement | null;
    if (!toolbarEl) {
      setRootVar(root, '--pn-editor-toolbar-h', '0px', !preview);
      return;
    }
    const apply = () =>
      setRootVar(root, '--pn-editor-toolbar-h', `${toolbarEl.offsetHeight}px`, !preview);
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(toolbarEl);
    return () => ro.disconnect();
  }, [editor, toolbarVisible, readOnly, barPosition, preview]);

  return {
    rootStyle,
    bar,
    setBar,
    barFocusTick,
    outlineOpen,
    setOutlineOpen,
    connectionsOpen,
    setConnectionsOpen,
    setPillsEl,
    findSeed,
    openFindWith,
    closeSeededFind,
    closeBar,
    toggleFind,
    toggleReplace,
    swapBar,
    swapTerm,
  };
}
