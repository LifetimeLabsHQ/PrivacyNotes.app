import { useState, useRef, useEffect, useLayoutEffect, useMemo, type RefObject } from 'react';
import { useSteppedWidth } from '../useElementSize';
import { isStandaloneType } from '../tasks/standaloneType';
import { fitsSourcePreview } from '../sourcePreviewButtons';
import { type Side, pairView, usePaneRevision, pairWith, otherSide } from './sideBySide';
import { hasPendingEditorSave, requestLeaveVaultEdit } from '../editorMergeGuard';
import { openEditorBody } from '../flushStash';
import type { useNoteLists } from './useNoteLists';
import type { LocalNote } from '../db';
import type { EditorHandle } from '../Editor';
import type { useShellState } from './useShellState';

/**
 * Two notes side by side: the room for it, the pair, each pane's revision, and open, focus and close.
 */
export function useSideBySide(args: {
  shell: ReturnType<typeof useShellState>;
  noteLists: ReturnType<typeof useNoteLists>;
  tabsShown: boolean;
  isMobile: boolean;
  selected: LocalNote | null;
  notes: LocalNote[];
  editorRevision: number;
  editingBodyRef: { readonly current: Map<string, string> };
  sideEditorRef: RefObject<EditorHandle | null>;
  sideDrawingFlushRef: RefObject<(() => void) | null>;
  selectBookmarkForEditNow: (id: string) => Promise<void>;
}) {
  const {
    shell, noteLists, tabsShown, isMobile, selected, notes, editorRevision, editingBodyRef, sideEditorRef, sideDrawingFlushRef,
    selectBookmarkForEditNow,
  } = args;
  const { view, selectedId } = shell;
  const { openTabs, spaceTabIds } = noteLists;
  // Two items side by side ("Open side by side"). The open item is the
  // focused side; the pair's other id is drawn beside it. Every path that
  // opens an item keeps acting on `selectedId`, so it lands on the focused
  // side, and a click in the other side selects that side's item.
  const [editorAreaEl, setEditorAreaEl] = useState<HTMLElement | null>(null);
  const [editorAreaWidth] = useSteppedWidth(editorAreaEl, (w) => (fitsSourcePreview(w) ? 'wide' : 'narrow'));
  const lastFocusRef = useRef<Side>('left');
  const inTaskDetail = view === 'tasks' && isStandaloneType(selected?.type);
  const sideRoom = tabsShown && !isMobile && !inTaskDetail && fitsSourcePreview(editorAreaWidth) && view !== 'trash' && view !== 'markdown';
  const sideView = pairView(openTabs.pair, selectedId, lastFocusRef.current);
  const sideNote = sideView && sideRoom && selected
    ? notes.find((n) => n.id === sideView.otherId && n.trashed === 0 && spaceTabIds.has(n.id)) ?? null
    : null;
  const sideNoteId = sideNote?.id ?? null;
  const paired = sideNote !== null;
  const focusAt: Side = sideView?.focusAt ?? lastFocusRef.current;
  const [leftRevision, bumpLeft] = usePaneRevision(focusAt === 'left', editorRevision);
  const [rightRevision, bumpRight] = usePaneRevision(focusAt === 'right', editorRevision);
  // The pair as drawn is the pair kept: an item opened from the list takes
  // the focused side's place in it.
  useEffect(() => {
    if (!paired || !sideView) return;
    lastFocusRef.current = sideView.focusAt;
    openTabs.setPair(sideView.pair);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paired, sideView?.pair.left, sideView?.pair.right, sideView?.focusAt]);
  // The keyboard follows the focus mark: a side that loses it lets go of the
  // caret, or keys typed after "Open side by side" would land in the side
  // that is no longer focused, and a menu or dialog that hands the caret back
  // on close would move the focus there again.
  useLayoutEffect(() => {
    if (!paired) return;
    const active = document.activeElement;
    const side = active instanceof HTMLElement ? active.closest('[data-side]') : null;
    if (side && side.getAttribute('data-side') !== focusAt) (active as HTMLElement).blur();
  }, [paired, focusAt, selectedId]);
  // The side beside reads a body another device wrote by remounting, as the
  // open editor does in useSyncOrchestrator; a body its own editor wrote is
  // no reason to.
  const sideBodyRef = useRef<{ id: string; body: string } | null>(null);
  useEffect(() => {
    const prev = sideBodyRef.current;
    sideBodyRef.current = sideNote ? { id: sideNote.id, body: sideNote.body } : null;
    if (!sideNote || !prev || prev.id !== sideNote.id || prev.body === sideNote.body) return;
    if (editingBodyRef.current.has(sideNote.id) || hasPendingEditorSave(sideNote.id) || sideNote.body === openEditorBody(sideNote.id)) return;
    if (focusAt === 'left') bumpRight(); else bumpLeft();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sideNote?.id, sideNote?.body]);
  const idlePaneRefs = useMemo(() => ({
    titleInputRef: { current: null },
    tagInputRef: { current: null },
    editorRef: sideEditorRef,
    drawingFlushRef: sideDrawingFlushRef,
    noteOptionsButtonRef: { current: null },
    setHeaderRow: () => {},
    setNoteScroller: () => {},
  }), []);

  /** "Open side by side" is offered for an item that is not on screen yet. */
  function offersSideBySide(id: string): boolean {
    return sideRoom && selectedId !== null && id !== selectedId && id !== sideNote?.id;
  }

  /** The item opens on the side away from the open one, replacing what that
   *  side showed, and takes the focus. Both items get a tab (setPair). */
  function openSideBySide(id: string) {
    if (!selectedId || !offersSideBySide(id)) return;
    const open = () => {
      openTabs.setPair(pairWith(selectedId, id, paired ? sideView : null, lastFocusRef.current));
      void selectBookmarkForEditNow(id);
    };
    if (sideNoteId && requestLeaveVaultEdit(open, (key) => key === sideNoteId)) return;
    open();
  }

  /** A click or a focus in the side that is not focused moves the focus there. */
  function focusSide(id: string) {
    if (id !== selectedId) void selectBookmarkForEditNow(id);
  }

  /** The X of one side. The other side fills the area; closing the focused
   *  side gives the focus to the other. Both items keep their tabs. */
  function closeSide(at: Side) {
    if (!sideView) return;
    if (requestLeaveVaultEdit(() => closeNow(at), (id) => id === sideView.pair[at])) return;
    closeNow(at);
  }

  function closeNow(at: Side) {
    if (!sideView) return;
    if (at === sideView.focusAt) {
      lastFocusRef.current = otherSide(at);
      void selectBookmarkForEditNow(sideView.otherId);
    } else {
      lastFocusRef.current = sideView.focusAt;
    }
    openTabs.setPair(null);
  }
  return {
    setEditorAreaEl, lastFocusRef, sideRoom, sideView, sideNote, sideNoteId, paired, focusAt, leftRevision, bumpLeft, rightRevision,
    bumpRight, idlePaneRefs, offersSideBySide, openSideBySide, focusSide, closeSide,
  };
}
