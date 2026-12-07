import { useState, useRef, useCallback, useMemo, type RefObject } from 'react';
import type { QuickActionsTier } from './NoteQuickActions';
import { readToolbarPref, writeToolbarPref } from '../editorPrefs';
import type { EditorHandle } from '../Editor';

/**
 * How far a note has to run past its scroller before the editor's find pill
 * appears. One comfortable line, so a note hovering on the boundary does not
 * flicker the pill while somebody types.
 * Spec: docs/internal/design-decisions.md (the editor corner holds only controls that can hide themselves)
 */
const NOTE_OVERFLOW_SLACK_PX = 40;

/**
 * The tag row (undo and redo, the Hide/Show toggle) is pinned to the top, and
 * the editor's own sticky toolbar is pushed down by its height so the two bars
 * stack instead of overlapping. The height is measured live (tags wrap) and
 * written to `--pn-tagrow-h` on the content column, which the toolbar reads
 * for its sticky `top`. One per editor side.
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
  /** Where to put the caret once the editor remounts after a refused stale
   *  save (#497) or a pull of another device's version (#760), or null for a
   *  remount that leaves the focus alone. `atEnd` keeps a caret at the end of
   *  the note pinned to the end even if a synced version grew above it (#1142). */
  const refocusAfterRemountRef = useRef<{ source: boolean; at: number; atEnd: boolean } | null>(null);
  /** The caret of the open note's editor, rich or source, when it has focus. */
  function caretInOpenEditor(noteId: string): { source: boolean; at: number; atEnd: boolean } | null {
    if (noteId !== latestSelectedIdRef.current) return null;
    const active = document.activeElement;
    if (active instanceof HTMLTextAreaElement && active.hasAttribute('data-pn-source')) {
      return { source: true, at: active.selectionStart, atEnd: active.selectionStart >= active.value.length };
    }
    const editor = editorRef.current?.getEditor();
    if (!editor || !editor.isFocused) return null;
    const from = editor.state.selection.from;
    const endPos = Math.max(0, editor.state.doc.content.size - 1);
    return { source: false, at: from, atEnd: from >= endPos };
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
   * Whether the open note runs past its own scroller. The editor's find pill
   * floats over the note text, so it draws itself only when the note is long
   * enough to have somewhere to scroll to; on a note that fits, the corner is
   * empty. Nothing else keys off this.
   *
   * The gap is a hysteresis band, not a rounding guard. A note sitting on the
   * boundary grows and shrinks by a line as the caret wraps, and a bare
   * `scrollHeight > clientHeight` test makes the pill blink on and off while
   * somebody types. One comfortable line of slack costs nothing: a note that
   * only just overflows has nothing worth finding in it either.
   * Spec: docs/internal/design/ui-patterns.md (section 80)
   */
  const [bodyOverflows, setBodyOverflows] = useState(false);
  const scrollerObserverRef = useRef<ResizeObserver | null>(null);
  const scrollerNodeRef = useRef<HTMLDivElement | null>(null);
  // The same node as state, for the phone bar's scroll listener.
  const [noteScrollerEl, setNoteScrollerEl] = useState<HTMLDivElement | null>(null);
  /**
   * Read the open note's height against its scroller, and make sure we are
   * watching whatever is currently inside it.
   *
   * The column is re-resolved on every pass rather than captured once. The
   * scroller survives a note switch, so the callback ref fires only on the
   * first note; a column captured then can be replaced underneath us, and a
   * ResizeObserver holding the old one reports a note that never changes
   * size. `observe` on an element already watched is a no-op, so re-asking
   * costs nothing and self-heals after a swap.
   */
  const measureBodyOverflow = useCallback(() => {
    const node = scrollerNodeRef.current;
    const ro = scrollerObserverRef.current;
    if (!node || !ro) return;
    const col = node.querySelector('[data-content-col]');
    if (col) ro.observe(col);
    setBodyOverflows(node.scrollHeight - node.clientHeight > NOTE_OVERFLOW_SLACK_PX);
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
  // a journal entry and a task list open in the body: the words come first,
  // and the first line names the note when no title is typed. A bookmark and
  // a vault item open in the title, the one field their form leaves empty.
  // A ref, not a call: the header and the editor only mount after React
  // re-renders with the new selectedId, so the effect below consumes it.
  // Fix: GitHub #329 (a new note opens in the body, not the title)
  const pendingFocus = useRef<'title' | 'body' | null>(null);
  /**
   * Put the caret in the body of the open note. The rich editor is the usual
   * home; the markdown source view has no handle, so its textarea is reached
   * by name, the way handleHistory reaches it.
   */
  const focusBody = useCallback(() => {
    if (editorRef.current) {
      editorRef.current.focus();
      return;
    }
    document.querySelector<HTMLTextAreaElement>('textarea[data-pn-source]')?.focus();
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
    softKeyboardUp, pendingFocus, focusBody, pendingTaskInputFocus, taskInputRef,
  };
}
