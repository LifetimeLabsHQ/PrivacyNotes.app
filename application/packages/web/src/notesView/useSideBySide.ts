import { useState, useRef, useEffect, useLayoutEffect, useMemo, type RefObject } from 'react';
import { useElementHeight, useSteppedWidth } from '../useElementSize';
import { useMediaQuery } from '../useIsMobile';
import { isStandaloneType } from '../tasks/standaloneType';
import { canSplitScreen, fitsSourcePreview } from '../sourcePreviewButtons';
import { type Side, pairView, usePaneRevision, pairWith, otherSide } from './sideBySide';
import { hasPendingEditorSave, requestLeaveVaultEdit } from '../editorMergeGuard';
import { openEditorBody } from '../flushStash';
import { isTaskSplitPair, isViewTabId, taskViewFromTabId, taskViewTabId, type ViewTabId } from './tabTargets';
import type { TaskPort } from './useStandalone';
import type { TaskView } from '../tasks/taskViews';
import type { useNoteLists } from './useNoteLists';
import type { LocalNote } from '../db';
import type { EditorHandle } from '../Editor';
import type { useShellState } from './useShellState';

const STACK_MIN_WIDTH = 300;
const STACK_MIN_HEIGHT = 600;

export function useSideBySide(args: {
  shell: ReturnType<typeof useShellState>;
  noteLists: ReturnType<typeof useNoteLists>;
  taskPort: TaskPort;
  tabsShown: boolean;
  activeListViewTab?: ViewTabId | null;
  selected: LocalNote | null;
  notes: LocalNote[];
  editorRevision: number;
  editingBodyRef: { readonly current: Map<string, string> };
  sideEditorRef: RefObject<EditorHandle | null>;
  sideDrawingFlushRef: RefObject<(() => void) | null>;
  selectBookmarkForEditNow: (id: string) => Promise<void>;
}) {
  const {
    shell, noteLists, taskPort, tabsShown, activeListViewTab, selected, notes, editorRevision, editingBodyRef, sideEditorRef, sideDrawingFlushRef,
    selectBookmarkForEditNow,
  } = args;
  const { view, selectedId } = shell;
  const { openTabs, spaceTabIds } = noteLists;
  // A sidebar cannot change the window's orientation. Use the editor
  // dimensions only to rule out a layout that does not fit.
  const [editorAreaEl, setEditorAreaEl] = useState<HTMLElement | null>(null);
  const portrait = useMediaQuery('(orientation: portrait)');
  const [width] = useSteppedWidth(editorAreaEl, w => fitsSourcePreview(w) ? 'wide' : w >= STACK_MIN_WIDTH ? 'single' : 'narrow');
  const height = useElementHeight(editorAreaEl);
  const columnsFit = fitsSourcePreview(width);
  const stackFits = canSplitScreen() && width >= STACK_MIN_WIDTH && height >= STACK_MIN_HEIGHT;
  const lastFocusRef = useRef<Side>('left');
  const inTaskDetail = view === 'tasks' && isStandaloneType(selected?.type);
  const sideRoom = tabsShown && (columnsFit || stackFits) && !inTaskDetail && view !== 'trash' && view !== 'markdown';
  const pair = openTabs.pair;
  const notePair = !activeListViewTab && pair && !isViewTabId(pair.left) && !isViewTabId(pair.right) ? pair : null;
  const sideView = pairView(notePair, selectedId, lastFocusRef.current);
  function available(view: TaskView) {
    if (!view.startsWith('group/')) return true;
    const group = noteLists.spaceTabs.taskGroupsById.get(view.slice(6));
    return !!group && !taskPort.gated(group) && !group.archived;
  }
  const activeTaskView: TaskView | null = view === 'tasks' && !selected && taskPort?.open && taskPort.page !== 'sources'
    ? (available(taskPort.activeView) ? taskPort.activeView : 'all') : null;
  const taskId = activeTaskView ? taskViewTabId(activeTaskView) : null;
  const taskPair = taskId && sideRoom && pair && isTaskSplitPair(pair) &&
    (taskId === pair.left || taskId === pair.right) && spaceTabIds.has(pair.left) && spaceTabIds.has(pair.right)
    ? pair : null;
  const left = taskPair && taskViewFromTabId(taskPair.left);
  const right = taskPair && taskViewFromTabId(taskPair.right);
  const taskSides = left && right && available(left) && available(right) ? { left, right } : null;
  const sideNote = sideView && sideRoom && selected
    ? notes.find((n) => n.id === sideView.otherId && n.trashed === 0 && spaceTabIds.has(n.id)) ?? null
    : null;
  const sideNoteId = sideNote?.id ?? null;
  const paired = sideNote !== null;
  const layoutPair = taskSides ? taskPair : paired ? sideView?.pair : null;
  const preferred = layoutPair?.layout ?? (portrait ? 'stacked' : 'columns');
  const stacked = stackFits && (!columnsFit || preferred === 'stacked');
  const paneLayout = layoutPair && columnsFit && stackFits ? {
    stacked,
    flip: () => openTabs.setPair({ ...layoutPair, layout: stacked ? 'columns' : 'stacked' }),
  } : undefined;
  const focusAt: Side = taskPair && taskSides ? (taskId === taskPair.left ? 'left' : 'right') : sideView?.focusAt ?? lastFocusRef.current;
  const taskSplit = taskSides ? {
    ...taskSides, focusAt, stacked,
    onFocus(side: Side) {
      if (side !== focusAt) taskPort.openView(taskSides[side]);
    },
    onCloseSide(side: Side) {
      lastFocusRef.current = otherSide(side);
      openTabs.setPair(null);
      if (side === focusAt) taskPort.openView(taskSides[otherSide(side)]);
    },
  } : undefined;
  const [leftRevision, bumpLeft] = usePaneRevision(focusAt === 'left', editorRevision);
  const [rightRevision, bumpRight] = usePaneRevision(focusAt === 'right', editorRevision);
  // The pair as drawn is the pair kept: an item opened from the list takes
  // the focused side's place in it.
  useEffect(() => {
    if (taskSides) lastFocusRef.current = focusAt;
    if (!paired || !sideView) return;
    lastFocusRef.current = sideView.focusAt;
    openTabs.setPair(sideView.pair);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paired, taskSides?.left, taskSides?.right, focusAt, sideView?.pair.left, sideView?.pair.right, sideView?.focusAt]);
  // The keyboard follows the focus mark: a side that loses it lets go of the
  // caret, or keys typed after opening another pane would land in the side
  // that is no longer focused, and a menu or dialog that hands the caret back
  // on close would move the focus there again.
  const splitShown = paired || !!taskSides;
  useLayoutEffect(() => {
    if (!splitShown) return;
    const active = document.activeElement;
    const side = active instanceof HTMLElement ? active.closest('[data-side]') : null;
    if (side && side.getAttribute('data-side') !== focusAt) (active as HTMLElement).blur();
  }, [splitShown, focusAt, selectedId]);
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
  }), [sideEditorRef, sideDrawingFlushRef]);

  /** The two editors must never write to the same item. */
  function offersSideBySide(id: string): boolean {
    if (!sideRoom) return false;
    if (isViewTabId(id)) {
      const next = taskViewFromTabId(id);
      return !!taskId && !!next && available(next) &&
        id !== taskId && (!taskSplit || id !== taskPair?.[otherSide(focusAt)]);
    }
    return !activeListViewTab && selectedId !== null && id !== selectedId && id !== sideNote?.id;
  }

  function openTaskSplit(next: TaskView) {
    const id = taskViewTabId(next);
    if (!taskId || !id || !sideRoom || id === taskId || !available(next)) return;
    if (!taskSplit || id !== taskPair?.[otherSide(focusAt)]) {
      openTabs.setPair(pairWith(taskId, id, taskPair ? { focusAt, pair: taskPair } : null, taskPair ? lastFocusRef.current : 'left'));
    }
    taskPort.openView(next);
  }

  /** The item opens on the side away from the open one, replacing what that
   *  side showed, and takes the focus. Both items get a tab (setPair). */
  function openSideBySide(id: string) {
    if (!offersSideBySide(id)) return;
    const task = taskViewFromTabId(id);
    if (task) return openTaskSplit(task);
    if (!selectedId) return;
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
    setEditorAreaEl, lastFocusRef, sideRoom, sideView, sideNote, sideNoteId, paired, stacked, paneLayout, focusAt, leftRevision, bumpLeft, rightRevision,
    bumpRight, idlePaneRefs, taskSplit, openTaskSplit, offersSideBySide, openSideBySide, focusSide, closeSide,
  };
}
