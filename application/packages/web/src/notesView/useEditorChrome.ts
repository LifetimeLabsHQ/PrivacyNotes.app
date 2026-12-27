import { useHasPhoneBar } from '../useIsMobile';
import { canOpenFullScreen, startOsFullScreen } from '../fullScreen';
import { useRef, useCallback, useEffect, useMemo, useState, useLayoutEffect, type Dispatch, type SetStateAction, type RefObject } from 'react';
import { useNoteScroll } from './useNoteScroll';
import { headerLayoutForWidth } from './NoteQuickActions';
import { createLongPressGuard, suppressSoftKeyboard, isSoftKeyboardDevice } from '../softKeyboard';
import { focusedSourceSurface, sourceSurfaceIn } from '../sourceSurface/registry';
import type { LocalNote } from '../db';
import type { EditorHandle } from '../Editor';
import type { UserSettings } from '../userSettings';
import type { useShellState } from './useShellState';
import type { useEditorPaneState } from './useEditorPaneState';

/**
 * The editor's chrome: hidden chrome and the footer, the phone bar, full screen, note scroll and jump, the New slots,
 * the editor mode of the open note and the header row observer.
 */
export function useEditorChrome(args: {
  shell: ReturnType<typeof useShellState>;
  paneState: ReturnType<typeof useEditorPaneState>;
  zenMode: boolean;
  fullScreenMode: boolean;
  selected: LocalNote | null;
  isNoteLocked: (n: LocalNote) => boolean;
  setFullScreenMode: Dispatch<SetStateAction<boolean>>;
  editorRef: RefObject<EditorHandle | null>;
  editorModeOverrides: Record<string, "formatted" | "markdown">;
  userSettings: UserSettings;
  editorRevision: number;
}) {
  const {
    shell, paneState, zenMode, fullScreenMode, selected, isNoteLocked, setFullScreenMode, editorRef, editorModeOverrides,
    userSettings, editorRevision,
  } = args;
  const { view, removeProtectionFor, selectedId } = shell;
  const {
    softKeyboardUp, noteScrollerEl, measureBodyOverflow, setQuickActionsTier, setHeaderCompact, setHeaderShowCalendar,
  } = paneState;
  /** True when either app footer is on screen. Both footers gate on this, and
   *  so does the editor column's bottom padding: with a footer below, the
   *  column only needs the small gap that seats the word-count row on the
   *  footer's divider; without one the column IS the bottom of the screen and
   *  has to clear the home indicator itself. */
  const chromeHidden = zenMode || fullScreenMode;
  const footerVisible = !softKeyboardUp && !(chromeHidden && selected);
  // On a phone the bar steps aside while a note is read: down sends it away,
  // up, the top and the end bring it back. It never leaves a list, where it
  // holds New.
  const hasPhoneBar = useHasPhoneBar();
  const canFullScreen = !hasPhoneBar && canOpenFullScreen(
    selected,
    view,
    selected ? isNoteLocked(selected) : false,
    selected ? removeProtectionFor === selected.id : false,
  );
  const flushBeforeFullScreenRef = useRef<(() => void) | null>(null);
  const exitFullScreen = useCallback(() => setFullScreenMode(false), []);
  const toggleFullScreen = useCallback(() => {
    if (!fullScreenMode) {
      editorRef.current?.flushPendingSave();
      flushBeforeFullScreenRef.current?.();
    }
    setFullScreenMode((v) => !v);
  }, [fullScreenMode]);
  useEffect(() => {
    if (fullScreenMode && !canFullScreen) setFullScreenMode(false);
  }, [fullScreenMode, canFullScreen]);
  useEffect(() => {
    if (!fullScreenMode) return;
    return startOsFullScreen(() => setFullScreenMode(false));
  }, [fullScreenMode]);
  const phoneBarRef = useRef<HTMLDivElement | null>(null);
  const barHideable = hasPhoneBar && !!selected && footerVisible;
  const { away: barAway, vimBar: vimBarShown, spot: noteSpot, scrolling: noteScrolling, keepShown: keepJumpShown, scrollTo: scrollNoteTo } = useNoteScroll(noteScrollerEl, barHideable, selectedId, phoneBarRef);
  // While a note is read, the phone bar floats over the column and slides with
  // a transform so scrolling never resizes it. Notes showing the vim mode bar
  // keep the bar in normal flow so it never overlaps the pinned vim bar.
  // Height comes from --pn-phone-bar-h.
  const barOver = barHideable && !!noteScrollerEl && !vimBarShown;
  useLayoutEffect(() => {
    const bar = phoneBarRef.current;
    if (!barOver || !bar) return;
    const root = bar.closest<HTMLElement>('.pn-shell-root') ?? document.documentElement;
    const put = () => root.style.setProperty('--pn-phone-bar-h', `${bar.offsetHeight}px`);
    put();
    const ro = new ResizeObserver(put);
    ro.observe(bar);
    return () => ro.disconnect();
  }, [barOver]);
  // The one jump a long open note offers: to its end while it is read, to its
  // top near the end. In the phone bar, or as a pill at the foot of the text
  // column where the desktop footer shows.
  const noteJump = useMemo(
    () => (selected && noteSpot !== 'short'
      ? { toTop: noteSpot === 'end', go: scrollNoteTo, scrolling: noteScrolling, keepShown: keepJumpShown }
      : undefined),
    [selected, noteSpot, scrollNoteTo, noteScrolling, keepJumpShown],
  );
  // The box in the phone bar a list's New button moves into.
  const [newSlot, setNewSlot] = useState<HTMLDivElement | null>(null);
  // The box in the sidebar (open or collapsed) it moves into from lg up.
  const [sideNewSlot, setSideNewSlot] = useState<HTMLDivElement | null>(null);

  // The selected note's editor mode: its session override if the user hit
  // "Show markdown" on this note, otherwise the synced default.
  // Precedence: per-note override beats the synced global default.
  const selectedEditorMode: 'formatted' | 'markdown' =
    (selected ? editorModeOverrides[selected.id] : undefined) ?? userSettings.editorMode;

  /**
   * Re-measure the open note when the note under the scroller changes. The
   * ResizeObserver misses a SWAP (the column is exchanged, the observer holds a
   * detached element). A layout effect, not rAF alone: rAF beat React's commit
   * and re-observed the OLD column. The frame after catches late settling.
   */
  useLayoutEffect(() => {
    measureBodyOverflow();
    const a = requestAnimationFrame(measureBodyOverflow);
    return () => cancelAnimationFrame(a);
  }, [selectedId, selectedEditorMode, editorRevision, measureBodyOverflow]);

  // Which of the editor header's icon groups fit, measured on the header row
  // rather than the viewport: the sidebar and notes list are drag-resizable,
  // so a narrow editor pane under a wide window must collapse them too.
  // A CALLBACK ref, not an effect over a ref object: the header row is a new
  // DOM node after a remount, and an effect keyed on `selectedId` kept watching
  // the OLD node. Same pattern as stickyTagRow in notesView/useEditorPaneState.ts.
  const headerObserverRef = useRef<ResizeObserver | null>(null);
  const measureHeaderRef = useRef<() => void>(() => {});
  const setHeaderRow = useCallback((node: HTMLDivElement | null) => {
    headerObserverRef.current?.disconnect();
    headerObserverRef.current = null;
    if (!node) return;
    const measure = () => {
      const next = headerLayoutForWidth(node.clientWidth);
      setQuickActionsTier(next.quickActionsTier);
      setHeaderCompact(next.compact);
      setHeaderShowCalendar(next.showCalendar);
    };
    measureHeaderRef.current = measure;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    headerObserverRef.current = ro;
  }, []);
  // The observer alone is not reliable on a window resize in WKWebView (the
  // macOS app), so the window event drives the same measurement.
  useEffect(() => {
    const onResize = () => requestAnimationFrame(() => measureHeaderRef.current());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return {
    chromeHidden, footerVisible, hasPhoneBar, canFullScreen, flushBeforeFullScreenRef, exitFullScreen, toggleFullScreen,
    phoneBarRef, barHideable, barOver, barAway, noteJump, newSlot, setNewSlot, sideNewSlot, setSideNewSlot, selectedEditorMode, setHeaderRow,
  };
}

/**
 * The title's long-press guard and the handler that opens a note's history.
 */
export function useHeaderHistory(args: {
  editorRef: RefObject<EditorHandle | null>;
}) {
  const { editorRef } = args;
  /**
   * The title's own long-press guard, twin of the editor body's. Pasting into
   * the title is the common case there, and the keyboard is never wanted for it.
   */
  const titleLongPress = useMemo(createLongPressGuard, []);
  useEffect(() => titleLongPress.cancel, [titleLongPress]);

  /**
   * Undo/redo for the header buttons, routed to `pane`'s Markdown view (even
   * when focus sits in the other side's pane) or its focused title textarea.
   * Both branches suppress the keyboard first: Android re-asserts the IME for
   * a focused editable that changes.
   */
  const handleHistory = useCallback((action: 'undo' | 'redo', pane?: HTMLElement | null) => {
    // The Markdown view lives outside TipTap's history for the same reason
    // the title does; its surface steps its own history. The focused one
    // counts only inside the pressed pane.
    const focused = focusedSourceSurface();
    if (focused && (!pane || pane.contains(focused.root))) {
      focused[action]();
      return;
    }
    // Any other focused textarea: the title, only in the pressed side when
    // two items are side by side.
    const active = document.activeElement;
    const side = pane?.closest('[data-side]');
    if (active instanceof HTMLTextAreaElement && !focused && (!side || side.contains(active))) {
      suppressSoftKeyboard(active);
      document.execCommand(action);
      return;
    }
    // The pressed pane's Markdown view with focus elsewhere, before the rich
    // editor, which may be the other pane's. The surface focuses its text
    // first, as the rich branch below does through `chain.focus()`, with the
    // touch keyboard kept down.
    const source = sourceSurfaceIn(pane);
    if (source) {
      source[action]();
      return;
    }
    const editor = editorRef.current?.getEditor();
    if (!editor) return;
    suppressSoftKeyboard(editor.view.dom as HTMLElement);
    const chain = editor.chain();
    if (!isSoftKeyboardDevice()) chain.focus();
    if (action === 'undo') chain.undo().run();
    else chain.redo().run();
  }, []);
  return { titleLongPress, handleHistory };
}
