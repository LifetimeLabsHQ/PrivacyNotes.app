import { useHasPhoneBar } from '../useIsMobile';
import { canOpenFullScreen, startOsFullScreen } from '../fullScreen';
import { useRef, useCallback, useEffect, useMemo, useState, useLayoutEffect, type Dispatch, type SetStateAction, type RefObject } from 'react';
import { useNoteScroll } from './useNoteScroll';
import { headerLayoutForWidth } from './NoteQuickActions';
import { createLongPressGuard, suppressSoftKeyboard, isSoftKeyboardDevice } from '../softKeyboard';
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
  // holds New. Spec: docs/internal/design/ui-patterns.md section 137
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
  const { away: barAway, spot: noteSpot, scrolling: noteScrolling, keepShown: keepJumpShown, scrollTo: scrollNoteTo } = useNoteScroll(noteScrollerEl, barHideable, selectedId, phoneBarRef);
  // The one jump a long open note offers: to its end while it is read, to its
  // top near the end. In the phone bar, or as a pill at the foot of the text
  // column where the desktop footer shows. Spec: docs/internal/design/ui-patterns.md section 137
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
  // Spec: docs/internal/specs/editor-mode-toggle.md (precedence: per-note override beats the synced global default)
  const selectedEditorMode: 'formatted' | 'markdown' =
    (selected ? editorModeOverrides[selected.id] : undefined) ?? userSettings.editorMode;

  /**
   * Re-measure the open note whenever the note under the scroller changes.
   * The ResizeObserver covers a note GROWING as it is typed. It cannot cover
   * a SWAP: the scroller keeps its own box while its contents are replaced,
   * and the column is exchanged rather than resized, so the observer is left
   * holding a detached element that will never report again.
   *
   * A LAYOUT effect, not a plain one, and this is the whole reason. The first
   * build read the DOM inside `requestAnimationFrame` and measured the note
   * that was on its way out: the callback beat React's commit, re-observed
   * the OLD column, and the pill then stayed on a short note forever, because
   * nothing was watching the new one either. A layout effect runs after the
   * commit, so the column it finds is the one on screen. The frame after is a
   * second pass for whatever settles later, an image being the usual one.
   */
  useLayoutEffect(() => {
    measureBodyOverflow();
    const a = requestAnimationFrame(measureBodyOverflow);
    return () => cancelAnimationFrame(a);
  }, [selectedId, selectedEditorMode, editorRevision, measureBodyOverflow]);

  // Which of the editor header's icon groups fit, measured on the header
  // row itself rather than the viewport: the sidebar and the notes list are
  // drag-resizable, so a narrow editor pane under a wide window has to
  // collapse them too. That is the macOS case where the two left columns
  // squeeze the editor while the window stays wide.
  //
  // A CALLBACK ref, not an effect over a ref object. The header row is a
  // different DOM node after a remount, and an observer opened in an effect
  // keyed on `selectedId` went on watching the OLD node: the row visibly
  // changed width and no group ever appeared or left until the next reload.
  // A callback ref is handed the node every time it changes, which is the
  // only signal that cannot go stale. Same pattern as stickyTagRow in notesView/useEditorPaneState.ts.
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
    phoneBarRef, barHideable, barAway, noteJump, newSlot, setNewSlot, sideNewSlot, setSideNewSlot, selectedEditorMode, setHeaderRow,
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
   * the title is exactly how #222's reporter kept clobbering it, so it is the
   * one field where long-press-to-paste is the common case rather than the
   * rare one - and the keyboard is never wanted for it.
   * Fix: GitHub #223 (avoid opening keyboard for a long press)
   */
  const titleLongPress = useMemo(createLongPressGuard, []);
  useEffect(() => titleLongPress.cancel, [titleLongPress]);

  /**
   * Undo/redo for the note header buttons, routed to whichever field the user
   * is actually in. The title is a plain textarea and lives outside TipTap's
   * history, so the editor's undo could never touch it - pressing the button
   * with the title focused silently undid a body edit instead, and yanked the
   * caret into the body doing it. `execCommand` drives the textarea's own
   * native undo stack, which already holds the title edits (a paste restores
   * in a single step; typing unwinds a character at a time, which is the
   * browser's granularity, not ours).
   *
   * Both branches suppress the keyboard first, because both raise it on touch
   * and NEITHER does so by focusing - skipping `.focus()` is necessary and not
   * sufficient here, same as at the checklist checkbox. Whichever field holds
   * focus gets an edit applied to it, and Android re-asserts the IME for a
   * focused editable that changes underneath it. Mid-typing the call does
   * nothing, because `suppressSoftKeyboard` leaves an open keyboard alone.
   * Fix: GitHub #222 (undo/redo on note title, and undo/redo opening the keyboard)
   */
  const handleHistory = useCallback((action: 'undo' | 'redo') => {
    // Any focused textarea, not just the title: the markdown source view is
    // one too, and it lives outside TipTap's history for the same reason the
    // title does.
    const active = document.activeElement;
    if (active instanceof HTMLTextAreaElement) {
      suppressSoftKeyboard(active);
      document.execCommand(action);
      return;
    }
    const editor = editorRef.current?.getEditor();
    if (!editor) {
      // Markdown source view with focus elsewhere. execCommand acts on the
      // focused editable, so the field has to be focused first - the rich
      // branch below does the same thing through `chain.focus()`.
      const source = document.querySelector<HTMLTextAreaElement>('textarea[data-pn-source]');
      if (!source) return;
      suppressSoftKeyboard(source);
      source.focus();
      document.execCommand(action);
      return;
    }
    suppressSoftKeyboard(editor.view.dom as HTMLElement);
    const chain = editor.chain();
    if (!isSoftKeyboardDevice()) chain.focus();
    if (action === 'undo') chain.undo().run();
    else chain.redo().run();
  }, []);
  return { titleLongPress, handleHistory };
}
