import { useState, useRef, useCallback, useMemo, type RefObject } from 'react';
import type { QuickActionsTier } from './NoteQuickActions';
import { readToolbarPref, writeToolbarPref } from '../editorPrefs';
import type { EditorHandle } from '../Editor';
import { sourceSurfaceIn } from '../sourceSurface/registry';
import type { RemountCaret } from './useEditorMode';

/**
 * How far a note has to run past its scroller before the editor's find pill
 * appears. One comfortable line, so a note hovering on the boundary does not
 * flicker the pill while somebody types.
 * The editor corner holds only controls that can hide themselves.
 */
const NOTE_OVERFLOW_SLACK_PX = 40;

/**
 * The tag row (undo and redo, the Hide/Show toggle) is pinned to the top, and
 * the editor's sticky toolbar is pushed down by its height so the two bars
 * stack. The height is measured live (tags wrap) into `--pn-tagrow-h` on the
 * content column, which the toolbar reads for its sticky `top`. One per side.
 */
function stickyTagRow(): (node: HTMLDivElement | null) => void {
  let observer: ResizeObserver | null = null;
  let column: HTMLElement | null = null;
  let queries: MediaQueryList[] = [];
  let onLine: (() => void) | null = null;
  return (node) => {
    observer?.disconnect();
    if (onLine) for (const mq of queries) mq.removeEventListener('change', onLine);
    queries = [];
    onLine = null;
    if (!node) {
      column?.style.removeProperty('--pn-tagrow-h');
      column = null;
      return;
    }
    const col = node.closest('[data-content-col]') as HTMLElement | null;
    column = col;
    // A row that scrolls with the note (a phone, a short screen) pushes
    // nothing down: the bars under it stick at the top, so the offset is 0.
    const apply = () => col?.style.setProperty('--pn-tagrow-h', getComputedStyle(node).position === 'sticky' ? `${node.offsetHeight}px` : '0px');
    apply();
    observer = new ResizeObserver(apply);
    observer.observe(node);
    // The window crossing the phone line or the short line changes the row's
    // position without changing its size; these are the row's own two tests.
    onLine = apply;
    queries = [window.matchMedia('(max-width: 767px)'), window.matchMedia('(max-height: 500px)')];
    for (const mq of queries) mq.addEventListener('change', apply);
  };
}

/**
 * State of the editor pane that lives outside the editor: focus flags, the header's width tiers, the overflow
 * measure, the sticky tag rows, the toolbar switch, and where the caret lands in a new item.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useEditorPaneState(args: {
  latestSelectedIdRef: RefObject<string | null>;
  editorRef: RefObject<EditorHandle | null>;
  isMobile: boolean;
  keyboardOpen: boolean;
  touchScreen: boolean;
}) {
  const { latestSelectedIdRef, editorRef, isMobile, keyboardOpen, touchScreen } = args;
  const [editorFocused, setEditorFocused] = useState(false);
  /** Caret to restore after a stale-save or sync remount (`atEnd` pins end of
   *  note even if synced text grew). `noteId` and `view` (`data-pn-source-view`)
   *  keep the caret scoped to the same mounted Markdown view across rebuilds. */
  const refocusAfterRemountRef = useRef<RemountCaret | null>(null);
  /** The caret of the open note's editor, rich or source, when it has focus. */
  function caretInOpenEditor(noteId: string): RemountCaret | null {
    if (noteId !== latestSelectedIdRef.current) return null;
    // The open note's own Markdown view, not one focused in the other pane.
    const source = sourceSurfaceIn(scrollerNodeRef.current);
    if (source?.hasFocus()) {
      const at = source.getSelection().from;
      return { source: true, at, atEnd: at >= source.getValue().length, noteId, view: source.root.closest('[data-pn-source-view]') };
    }
    const editor = editorRef.current?.getEditor();
    if (!editor || !editor.isFocused) return null;
    const from = editor.state.selection.from;
    const endPos = Math.max(0, editor.state.doc.content.size - 1);
    return { source: false, at: from, atEnd: from >= endPos, noteId };
  }
  const [titleFocused, setTitleFocused] = useState(false);
  // True when the editor header is too narrow to fit the pin/share/trash
  // shortcut icons without crowding the title; they collapse into the "..."
  // menu so the title keeps priority. Measured on the header row (below).
  // How much of the quick-action pill the header row can carry: nothing, the
  // three note-behavior icons, or all seven. The pill is a shortcut into the
  // "..." menu, which keeps every one of these rows at every width.
  const [quickActionsTier, setQuickActionsTier] = useState<QuickActionsTier>(0);
  const [headerCompact, setHeaderCompact] = useState(false);
  const [headerShowCalendar, setHeaderShowCalendar] = useState(true);

  /**
   * Whether the note runs past its scroller (only the find pill keys off it).
   * The gap is a hysteresis band: a note on the boundary changes by a line as
   * the caret wraps, and a bare `scrollHeight > clientHeight` test blinks the pill.
   */
  const [bodyOverflows, setBodyOverflows] = useState(false);
  const scrollerObserverRef = useRef<ResizeObserver | null>(null);
  const scrollerNodeRef = useRef<HTMLDivElement | null>(null);
  // The same node as state, for the phone bar's scroll listener.
  const [noteScrollerEl, setNoteScrollerEl] = useState<HTMLDivElement | null>(null);
  /**
   * Read the open note's height against its scroller and watch whatever is
   * inside it. The column is re-resolved every pass: the scroller survives a
   * note switch, so a column captured once can be replaced and the observer
   * would report a note that never changes size. Re-observing is a no-op.
   */
  const measureBodyOverflow = useCallback(() => {
    const node = scrollerNodeRef.current;
    const ro = scrollerObserverRef.current;
    if (!node || !ro) return;
    const col = node.querySelector('[data-content-col]');
    if (col) ro.observe(col);
    // The pill changes top padding a frame later. Keep it until the note fits
    // so that stale padding cannot flip it back on every resize (#1339).
    const overflow = node.scrollHeight - node.clientHeight;
    setBodyOverflows((visible) => overflow > (visible ? 0 : NOTE_OVERFLOW_SLACK_PX));
  }, []);
  const setNoteScroller = useCallback((node: HTMLDivElement | null) => {
    scrollerObserverRef.current?.disconnect();
    scrollerObserverRef.current = null;
    scrollerNodeRef.current = node;
    setNoteScrollerEl(node);
    if (!node) { setBodyOverflows(false); return; }
    // The scroller's own box stops changing once the pane is sized, so the
    // column inside it is what reports a note crossing the line as it is
    // written. Both are watched: the scroller for a pane resize, the column
    // for the text.
    const ro = new ResizeObserver(() => measureBodyOverflow());
    ro.observe(node);
    scrollerObserverRef.current = ro;
    measureBodyOverflow();
  }, [measureBodyOverflow]);
  // One per side of two items side by side, so a focus swap never takes the
  // height away from the side that loses the focus.
  const stickyTagRows = useMemo(() => ({ left: stickyTagRow(), right: stickyTagRow() }), []);
  // Formatting-toolbar visibility lives here (not in Editor) so the Hide/Show
  // toggle can render inline on the tag row instead of overlapping the note.
  const [toolbarVisible, setToolbarVisible] = useState<boolean>(() => readToolbarPref());
  const toggleToolbar = useCallback(() => {
    setToolbarVisible((v) => {
      const next = !v;
      writeToolbarPref(next);
      return next;
    });
  }, []);
  // Zen force-hides the formatting toolbar for a clean writing surface; to use
  // markdown formatting the user exits zen. No in-zen toggle by design.
  /** True when the body editor is focused on mobile - collapses tracker pills. */
  const mobileEditing = isMobile && editorFocused;
  /** True when any on-screen keyboard is up on mobile - hides footer/header. */
  const mobileKeyboard = isMobile && keyboardOpen;
  // The soft keyboard is up, on any touch screen: a tablet in landscape is
  // not "mobile" by width, and kept its footer above the keys. The footers
  // and the editor's bottom bar read this; the drawer's swipe keeps its own
  // narrower test.
  const softKeyboardUp = keyboardOpen && (isMobile || touchScreen);
  // Where the caret lands once a freshly created item has rendered. A note,
  // a journal entry and a task list open in the body, a bookmark and a vault
  // item in the title, the one field their form leaves empty.
  // A ref, not a call: the header and the editor only mount after React
  // re-renders with the new selectedId, so the effect below consumes it.
  const pendingFocus = useRef<'title' | 'body' | null>(null);
  // Target note opened from Ninja whose editor body should take focus without
  // scrolling once mounted (desktop / hardware keyboard only).
  const pendingNoteFocus = useRef<string | null>(null);
  const [noteFocusTick, setNoteFocusTick] = useState(0);
  const requestNoteFocus = useCallback((noteId: string) => {
    pendingNoteFocus.current = noteId;
    setNoteFocusTick((n) => n + 1);
  }, []);
  /**
   * Put the caret in the body of the open note. The rich editor is the usual
   * home; the markdown source view has no handle here, so its surface is
   * found in the open note's scroller, the way handleHistory finds it.
   */
  const focusBody = useCallback((opts?: { preventScroll?: boolean }): boolean => {
    if (editorRef.current) {
      if (opts?.preventScroll) {
        const editor = editorRef.current.getEditor();
        if (!editor || editor.isDestroyed || !editor.view.dom.isConnected) return false;
        if (!editor.isEditable) return true;
        editor.view.focus();
        return true;
      }
      return editorRef.current.focus();
    }
    const source = sourceSurfaceIn(scrollerNodeRef.current);
    if (!source) return false;
    if (opts?.preventScroll && source.kind === 'textarea') {
      (source.root as HTMLTextAreaElement).focus({ preventScroll: true });
      return true;
    }
    source.focus();
    return true;
  }, []);
  // Focus the Tasks quick-add input next render (used when "New Task" is
  // picked from the right-click menu - we swap the view and want the
  // cursor to land in the input so the user can just start typing).
  const pendingTaskInputFocus = useRef(false);
  const taskInputRef = useRef<HTMLInputElement | null>(null);
  return {
    setEditorFocused, refocusAfterRemountRef, caretInOpenEditor, titleFocused, setTitleFocused, quickActionsTier,
    setQuickActionsTier, headerCompact, setHeaderCompact, headerShowCalendar, setHeaderShowCalendar, bodyOverflows, noteScrollerEl,
    measureBodyOverflow, setNoteScroller, stickyTagRows, toolbarVisible, toggleToolbar, mobileEditing, mobileKeyboard,
    softKeyboardUp, pendingFocus, pendingNoteFocus, noteFocusTick, requestNoteFocus, focusBody, pendingTaskInputFocus, taskInputRef,
  };
}
