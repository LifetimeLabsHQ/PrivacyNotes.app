import i18n from './i18n';
import { TASK_CHECK_PATH } from './ui/TaskCheckbox';
import type { Editor as TipTapEditor } from '@tiptap/react';
import TaskItem, { type TaskItemOptions } from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { Extension, InputRule, getHTMLFromFragment, type NodeViewRendererProps } from '@tiptap/core';
import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, NodeSelection, TextSelection, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { isSoftKeyboardDevice, suppressSoftKeyboard } from './softKeyboard';
import { isImeComposing } from './editorIndent';
import { isStoredAlignment } from './editorAlignment';
import { dragCard, kanbanCardOf, markCardGrip, openCardMenu } from './kanbanDrag';
import { isPlaceholderTask, syncKanbanCardOnToggle } from './kanban';
import { scrollParentOf } from './scrollParent';
import { toLocalIso } from './intlFormat';
import { completeRepeatingTaskItem, hasTaskReminderInItem } from './editorTaskReminder';
import { hasTaskPriorityInItem } from './editorTaskPriority';
import { stampTaskItemDone } from './editorTaskDone';
import { taskDoneNow } from './taskDoneSyntax';
import { COMPLETED_FOLD_META, isCompletedFoldCallout } from './calloutKeywords';
import { hasRunningCheckboxEffects, triggerCheckboxEffectAt, whenCheckboxEffectsIdle } from './checkboxConfetti';

/**
 * Markdown autoformatting for task lists. StarterKit ships input rules for
 * bold/italic/strike/code/headings/lists/quote/codeBlock, but TaskItem has
 * none - so typing "[] " or "[ ] " at the start of a line converts the
 * current block into a task list, matching the rest of the markdown
 * shortcuts. "[x] " starts a checked item.
 */
export const TaskListInputRule = Extension.create({
  name: 'taskListInputRule',
  addInputRules() {
    return [
      new InputRule({
        find: /^\[([ xX]?)\]\s$/,
        handler: ({ chain, range, match }) => {
          // One chain: a separate command after it ran against the document
          // before the task list existed, so "[x] " made an unticked task.
          const checked = match[1] === 'x' || match[1] === 'X';
          chain().deleteRange(range).toggleTaskList().updateAttributes('taskItem', { checked }).run();
        },
      }),
    ];
  },
});

/**
 * Moves the task item at `pos` to sit right after the last open task among
 * its siblings, or to the top of the list when no other task is open. A
 * checked task lands at the top of the done group and an unchecked one at
 * the end of the open group. The move is in the document, not only on
 * screen, so the caret, a selection, the markdown and an export all see the
 * order the reader sees. Returns the item's new position, or null when it is
 * already in place.
 */
function moveTaskToGroupEdge(tr: Transaction, pos: number): number | null {
  const $pos = tr.doc.resolve(pos);
  const list = $pos.parent;
  const self = $pos.index();
  const item = list.child(self);
  let target = $pos.start();
  let offset = $pos.start();
  list.forEach((child, _, index) => {
    offset += child.nodeSize;
    if (index !== self && !child.attrs.checked) target = offset;
  });
  if (target === pos || target === pos + item.nodeSize) return null;
  const deleteStep = tr.steps.length;
  tr.delete(pos, pos + item.nodeSize);
  const insertAt = tr.mapping.slice(deleteStep).map(target);
  tr.insert(insertAt, item);
  return insertAt;
}

/** True when `node` is a collapsible Completed fold (`> [!fold|completed]`). */
function isCompletedFold(node: ProseMirrorNode | null | undefined): boolean {
  return !!node && node.type.name === 'callout' && isCompletedFoldCallout(node.attrs.type, node.attrs.meta);
}

/** An empty paragraph, or one holding only `&nbsp;` spaces. */
function isBlankParagraphNode(node: ProseMirrorNode): boolean {
  if (node.type.name !== 'paragraph') return false;
  let blank = true;
  node.content.forEach((child) => {
    if (!child.isText || child.text!.replace(/\u00a0/g, '').trim() !== '') blank = false;
  });
  return blank;
}

/** Last Completed fold among `parent`'s direct children, or null. */
function findCompletedFold(
  parent: ProseMirrorNode,
  parentStart: number,
): { node: ProseMirrorNode; pos: number; index: number } | null {
  let found: { node: ProseMirrorNode; pos: number; index: number } | null = null;
  let offset = parentStart;
  parent.forEach((child, _o, index) => {
    if (isCompletedFold(child)) found = { node: child, pos: offset, index };
    offset += child.nodeSize;
  });
  return found;
}

/** Where a new Completed fold lands: after the last non-blank body block,
 *  ahead of trailing blank paragraphs and any terminal `footnotes` section. */
function bottomInsertTarget(
  parent: ProseMirrorNode,
  parentStart: number,
): { index: number; pos: number } {
  let index = parent.childCount;
  if (index > 0 && parent.child(index - 1).type.name === 'footnotes') index--;
  while (index > 0 && isBlankParagraphNode(parent.child(index - 1))) index--;
  let pos = parentStart;
  for (let k = 0; k < index; k++) pos += parent.child(k).nodeSize;
  return { index, pos };
}

/** Keep the caret out of a folded callout's hidden body after its source list collapses. */
function keepSelectionOutOfFoldedBody(tr: Transaction, foldStart: number) {
  const fold = tr.doc.nodeAt(foldStart);
  if (!fold || !fold.attrs.folded) return;
  const title = fold.firstChild;
  if (!title || title.type.name !== 'calloutTitle') return;
  const bodyStart = foldStart + 1 + title.nodeSize;
  const foldEnd = foldStart + fold.nodeSize;
  const { from, to } = tr.selection;
  if (from >= bodyStart && to <= foldEnd) {
    tr.setSelection(TextSelection.create(tr.doc, foldStart + 1 + title.content.size));
  }
}

/**
 * Moves a toggled task item according to the active checked-item mode:
 * - `group = false`: moves to the open/done boundary within its own list.
 * - `group = true`: checking a top-level task moves it into the container's
 *   single collapsible `Completed` fold (`> [!fold|completed]+ Completed`) at
 *   the bottom below all other content (creating the fold expanded on first
 *   check, or prepending into an existing one while preserving its open/folded
 *   state); unchecking a task inside that fold moves it back to the open list
 *   above it (or a fresh list in place) and removes the fold once empty. Nested
 *   sub-tasks, table-cell tasks and Kanban column cards stay in their own list
 *   and sink normally.
 *
 * Returns the moved item's new position for slide animation, or null when no
 * animation should run (already in place or moved into a collapsed fold).
 */
type TaskToggleMove = {
  /** Position of the moved task when it landed somewhere visible. */
  movedTo: number | null;
  /** Position of the collapsed Completed fold when the task moved into one. */
  foldedAt: number | null;
};

const NO_MOVE: TaskToggleMove = { movedTo: null, foldedAt: null };

function moveTaskOnToggle(tr: Transaction, pos: number, checked: boolean, group: boolean): TaskToggleMove {
  if (!group) return { movedTo: moveTaskToGroupEdge(tr, pos), foldedAt: null };
  const $pos = tr.doc.resolve(pos);
  const list = $pos.parent;
  const listDepth = $pos.depth;
  if (list.type.name !== 'taskList' || listDepth < 1) return { movedTo: moveTaskToGroupEdge(tr, pos), foldedAt: null };
  const listParent = $pos.node(listDepth - 1);
  // Nested sub-tasks, table-cell tasks and Kanban column cards never leave their own container.
  if (
    listParent.type.name === 'taskItem' ||
    listParent.type.name === 'listItem' ||
    listParent.type.name === 'tableCell' ||
    listParent.type.name === 'tableHeader'
  ) {
    return { movedTo: moveTaskToGroupEdge(tr, pos), foldedAt: null };
  }
  if (listParent.type.name === 'callout' && listParent.attrs.type === 'column') {
    return { movedTo: moveTaskToGroupEdge(tr, pos), foldedAt: null };
  }

  const item = list.child($pos.index());
  const listStart = $pos.before(listDepth);
  const listEnd = $pos.after(listDepth);
  const listIndex = $pos.index(listDepth - 1);
  const parentStart = $pos.start(listDepth - 1);
  const onlyItem = list.childCount === 1;
  const { callout: calloutType, calloutTitle: titleType, taskList: taskListType } = tr.doc.type.schema.nodes;

  if (checked) {
    // Already inside a Completed fold: just keep open/done ordered inside it.
    if (isCompletedFold(listParent)) return { movedTo: moveTaskToGroupEdge(tr, pos), foldedAt: null };
    if (!calloutType || !titleType || !taskListType) return { movedTo: moveTaskToGroupEdge(tr, pos), foldedAt: null };

    const existing = findCompletedFold(listParent, parentStart);
    if (existing) {
      const foldStart = existing.pos;
      const wasFolded = Boolean(existing.node.attrs.folded);
      let destListPos: number | null = null;
      let blankBody: { from: number; to: number } | null = null;
      let afterTitlePos = foldStart + 1;
      let childPos = foldStart + 1;
      existing.node.forEach((child, _offset, idx) => {
        if (idx === 0 && child.type.name === 'calloutTitle') {
          afterTitlePos = childPos + child.nodeSize;
        } else if (destListPos === null && child.type.name === 'taskList') {
          destListPos = childPos;
        } else if (existing.node.childCount === 2 && idx === 1 && isBlankParagraphNode(child)) {
          blankBody = { from: childPos, to: childPos + child.nodeSize };
        }
        childPos += child.nodeSize;
      });

      const delStep = tr.steps.length;
      if (onlyItem) tr.delete(listStart, listEnd);
      else tr.delete(pos, pos + item.nodeSize);
      const map = tr.mapping.slice(delStep);
      const mappedFold = map.map(foldStart);
      let insertAt: number;
      if (destListPos !== null) {
        insertAt = map.map(destListPos) + 1;
        tr.insert(insertAt, item);
      } else if (blankBody !== null) {
        const at = map.map((blankBody as { from: number; to: number }).from);
        const end = map.map((blankBody as { from: number; to: number }).to);
        tr.replaceWith(at, end, taskListType.create(null, item));
        insertAt = at + 1;
      } else {
        const at = map.map(afterTitlePos);
        tr.insert(at, taskListType.create(null, item));
        insertAt = at + 1;
      }
      if (wasFolded) {
        keepSelectionOutOfFoldedBody(tr, mappedFold);
        return { movedTo: null, foldedAt: mappedFold };
      }
      return { movedTo: insertAt, foldedAt: null };
    }

    const dest = bottomInsertTarget(listParent, parentStart);
    if (!listParent.contentMatchAt(dest.index).matchType(calloutType)) {
      return { movedTo: moveTaskToGroupEdge(tr, pos), foldedAt: null };
    }
    const titleText = i18n.t('editor:completedTasks.title', { defaultValue: 'Completed' });
    const titleNode = titleType.create(null, titleText ? tr.doc.type.schema.text(titleText) : null);
    const foldNode = calloutType.create(
      { type: 'fold', meta: COMPLETED_FOLD_META, folded: false },
      [titleNode, taskListType.create(null, item)],
    );
    let foldPos: number;
    if (onlyItem && dest.index === listIndex + 1) {
      tr.replaceWith(listStart, listEnd, foldNode);
      foldPos = listStart;
    } else {
      const delStep = tr.steps.length;
      if (onlyItem) tr.delete(listStart, listEnd);
      else tr.delete(pos, pos + item.nodeSize);
      foldPos = tr.mapping.slice(delStep).map(dest.pos);
      tr.insert(foldPos, foldNode);
    }
    // Position of `item` inside `[callout, calloutTitle, taskList, item]`.
    const insertedItemPos = foldPos + 1 + titleNode.nodeSize + 1;
    return { movedTo: insertedItemPos, foldedAt: null };
  }

  // Unchecking: move back out of a Completed fold into the list above it.
  if (!isCompletedFold(listParent)) return { movedTo: moveTaskToGroupEdge(tr, pos), foldedAt: null };
  const foldDepth = listDepth - 1;
  if (foldDepth < 1 || !taskListType) return { movedTo: moveTaskToGroupEdge(tr, pos), foldedAt: null };
  const foldParent = $pos.node(foldDepth - 1);
  const foldIndex = $pos.index(foldDepth - 1);
  const foldStart = $pos.before(foldDepth);
  const foldEnd = $pos.after(foldDepth);
  const prevSibling = foldIndex > 0 ? foldParent.child(foldIndex - 1) : null;
  const foldBodyCount = listParent.childCount - (listParent.firstChild?.type.name === 'calloutTitle' ? 1 : 0);
  const removeWholeFold = onlyItem && foldBodyCount === 1;

  if (prevSibling?.type.name === 'taskList') {
    const prevListStart = foldStart - prevSibling.nodeSize;
    let insertAt = prevListStart + 1;
    let offset = prevListStart + 1;
    prevSibling.forEach((child) => {
      offset += child.nodeSize;
      if (!child.attrs.checked) insertAt = offset;
    });
    if (removeWholeFold) tr.delete(foldStart, foldEnd);
    else if (onlyItem) tr.delete(listStart, listEnd);
    else tr.delete(pos, pos + item.nodeSize);
    tr.insert(insertAt, item);
    return { movedTo: insertAt, foldedAt: null };
  }

  if (!foldParent.contentMatchAt(foldIndex).matchType(taskListType)) {
    return { movedTo: moveTaskToGroupEdge(tr, pos), foldedAt: null };
  }
  const freshList = taskListType.create(null, item);
  if (removeWholeFold) {
    tr.replaceWith(foldStart, foldEnd, freshList);
  } else {
    if (onlyItem) tr.delete(listStart, listEnd);
    else tr.delete(pos, pos + item.nodeSize);
    tr.insert(foldStart, freshList);
  }
  return { movedTo: foldStart + 1, foldedAt: null };
}

/**
 * Slides a moved task from where it was to where it is, so the reader sees
 * where the task went instead of a different task under the pointer.
 * Returns the running Animation so callers can wait for it to settle before
 * anchoring effects at the landed coordinates.
 */
function slideIn(dom: Node | null, rectBefore: { left: number; top: number }): Animation | null {
  if (!(dom instanceof HTMLElement) || typeof dom.animate !== 'function') return null;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return null;
  const r = dom.getBoundingClientRect();
  const dx = Math.round(rectBefore.left - r.left);
  const dy = Math.round(rectBefore.top - r.top);
  if (!dx && !dy) return null;
  return dom.animate(
    [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
    { duration: dx ? 240 : 180, easing: 'ease-out' },
  );
}

/**
 * Tracks task items checked in place whose move to the bottom / Completed fold
 * is waiting for their completion animation to finish (GitHub #1211). Positions
 * are mapped through every transaction so edits above them stay accurate and
 * unchecking or deleting a pending task cancels its move automatically.
 */
const DEFERRED_TASK_MOVE_KEY = new PluginKey<number[]>('deferredTaskMove');

type DeferredMoveController = {
  timer: number | null;
  unsubIdle: (() => void) | null;
  flush: (() => void) | null;
};

const deferredMoveControllers = new WeakMap<TipTapEditor, DeferredMoveController>();

function clearDeferredMoveSchedule(editor: TipTapEditor) {
  const ctrl = deferredMoveControllers.get(editor);
  if (!ctrl) return;
  if (ctrl.timer !== null) {
    clearTimeout(ctrl.timer);
    ctrl.timer = null;
  }
  if (ctrl.unsubIdle) {
    ctrl.unsubIdle();
    ctrl.unsubIdle = null;
  }
}

/**
 * Returns true when checking the task at `pos` will relocate it (either to the
 * open/done boundary in Move to bottom mode, or into a Completed fold in
 * Grouped mode). Used to avoid scheduling a deferred flush for a no-op move.
 */
function willTaskMoveOnCheck(doc: ProseMirrorNode, pos: number, group: boolean): boolean {
  if (pos < 0 || pos >= doc.content.size) return false;
  const $pos = doc.resolve(pos);
  const list = $pos.parent;
  const listDepth = $pos.depth;
  if (list.type.name !== 'taskList' || listDepth < 1) return false;
  const listParent = $pos.node(listDepth - 1);
  const staysInOwnList =
    !group ||
    listParent.type.name === 'taskItem' ||
    listParent.type.name === 'listItem' ||
    listParent.type.name === 'tableCell' ||
    listParent.type.name === 'tableHeader' ||
    (listParent.type.name === 'callout' && listParent.attrs.type === 'column') ||
    isCompletedFold(listParent);

  if (staysInOwnList) {
    const self = $pos.index();
    for (let i = self + 1; i < list.childCount; i++) {
      if (!list.child(i).attrs.checked) return true;
    }
    return false;
  }

  // Top-level task in Grouped mode always moves into an existing or new Completed fold.
  return true;
}

function scheduleDeferredMove(
  editor: TipTapEditor,
  sinkChecked: () => boolean,
  groupChecked: () => boolean,
  waitForEffects: boolean,
) {
  let ctrl = deferredMoveControllers.get(editor);
  if (!ctrl) {
    ctrl = { timer: null, unsubIdle: null, flush: null };
    deferredMoveControllers.set(editor, ctrl);
  }
  clearDeferredMoveSchedule(editor);

  const flush = () => {
    clearDeferredMoveSchedule(editor);
    if (editor.isDestroyed || !editor.isEditable) return;
    const pending = DEFERRED_TASK_MOVE_KEY.getState(editor.state);
    if (!pending || pending.length === 0) return;
    const sink = sinkChecked();
    const group = sink && groupChecked();
    const tr = editor.state.tr.setMeta(DEFERRED_TASK_MOVE_KEY, { clear: true });
    const slides: Array<{ pos: number; rectBefore: { left: number; top: number } }> = [];
    if (sink) {
      let remaining = [...pending];
      while (remaining.length > 0) {
        const pos = remaining.shift()!;
        const n = tr.doc.nodeAt(pos);
        if (!n || n.type.name !== 'taskItem' || !n.attrs.checked) continue;
        let rectBefore: { left: number; top: number } | null = null;
        try {
          const domBefore = editor.view.nodeDOM(pos);
          if (domBefore instanceof HTMLElement) {
            const r = domBefore.getBoundingClientRect();
            if (r.height > 0 || r.width > 0) rectBefore = { left: r.left, top: r.top };
          }
        } catch {
          // Ignore stale DOM lookups
        }
        const stepBefore = tr.steps.length;
        const result = moveTaskOnToggle(tr, pos, true, group);
        if (tr.steps.length > stepBefore) {
          const map = tr.mapping.slice(stepBefore);
          for (const s of slides) s.pos = map.map(s.pos, 1);
          if (result.movedTo !== null && rectBefore) {
            slides.push({ pos: result.movedTo, rectBefore });
          }
          if (remaining.length > 0) {
            remaining = remaining.flatMap((p) => {
              const r = map.mapResult(p, 1);
              return r.deleted ? [] : [r.pos];
            });
          }
        }
      }
    }
    editor.view.dispatch(tr);
    for (const { pos, rectBefore } of slides) {
      try {
        const movedDom = editor.view.nodeDOM(pos);
        slideIn(movedDom, rectBefore);
      } catch {
        // Ignore if destination is inside a collapsed or unmounted node view
      }
    }
  };
  ctrl.flush = flush;

  if (waitForEffects && hasRunningCheckboxEffects()) {
    ctrl.unsubIdle = whenCheckboxEffectsIdle(flush);
  } else {
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    ctrl.timer = window.setTimeout(flush, reduced ? 300 : 850);
  }
}

/**
 * Plays the tick's draw on the task that moved. ProseMirror keeps the
 * clicked item's DOM where it was and hands it to the task that slides into
 * that place, so the CSS draw runs there, on a task that was already ticked,
 * and the moved task arrives drawn. Finish the stray draw and run the same
 * one, the `.pn-task-checkbox:checked` transition, on the moved task.
 */
function drawMovedTick(clicked: HTMLInputElement, moved: Node | null) {
  if (!(moved instanceof HTMLElement)) return;
  const box = moved.querySelector<HTMLInputElement>(':scope > label > .pn-task-checkbox');
  if (!box || box === clicked || !box.checked) return;
  const stray = clicked.parentElement?.querySelector('.pn-check path');
  if (stray && typeof stray.getAnimations === 'function') stray.getAnimations().forEach((a) => a.finish());
  const path = box.parentElement?.querySelector('.pn-check path');
  if (!path || typeof path.animate !== 'function') return;
  path.animate(
    [{ strokeDashoffset: 14 }, { strokeDashoffset: 0 }],
    { duration: 750, delay: 60, easing: 'ease-out', fill: 'backwards' },
  );
}

/**
 * Moves the node at `pos` so it sits before its sibling at `toIndex`, counted
 * among the siblings without the node itself; `toIndex` equal to that count
 * puts it last. A selection inside the node moves with it (#14): mapped, it
 * would land at the deletion point, in the sibling that took the node's place.
 */
export function moveWithinParent(tr: Transaction, pos: number, toIndex: number): Transaction {
  const $pos = tr.doc.resolve(pos);
  const parent = $pos.parent;
  const self = $pos.index();
  const node = parent.child(self);
  const before = toIndex < self ? toIndex : toIndex + 1;
  let target = $pos.start();
  for (let k = 0; k < before && k < parent.childCount; k++) target += parent.child(k).nodeSize;
  const { from, to } = tr.selection;
  const inside = from > pos && to < pos + node.nodeSize;
  const deleteStep = tr.steps.length;
  tr.delete(pos, pos + node.nodeSize);
  const at = tr.mapping.slice(deleteStep).map(target);
  tr.insert(at, node);
  if (inside) tr.setSelection(TextSelection.between(tr.doc.resolve(at + from - pos), tr.doc.resolve(at + to - pos)));
  return tr;
}

export type TaskDropTarget =
  | { kind: 'in-list'; listPos: number; toIndex: number }
  | { kind: 'new-list'; containerStart: number; beforeIndex: number };

/**
 * Moves the task item at `pos` either to another position in its own list, into
 * another task list, or into a fresh task list at a section boundary in the same
 * container (#1029). Deletes the source task list when its last item leaves so
 * the document stays schema-valid, and carries an interior caret/selection along
 * with the moved task in one undoable transaction.
 */
export function moveTaskItem(tr: Transaction, pos: number, target: TaskDropTarget): Transaction {
  const $pos = tr.doc.resolve(pos);
  const srcList = $pos.parent;
  if (srcList.type.name !== 'taskList') return tr;
  const srcListPos = $pos.before();
  const self = $pos.index();
  const item = srcList.child(self);

  if (target.kind === 'in-list' && target.listPos === srcListPos) {
    return moveWithinParent(tr, pos, target.toIndex);
  }

  let targetOffset: number;
  if (target.kind === 'in-list') {
    const destList = tr.doc.nodeAt(target.listPos);
    if (!destList || destList.type.name !== 'taskList') return tr;
    targetOffset = target.listPos + 1;
    for (let k = 0; k < target.toIndex && k < destList.childCount; k++) {
      targetOffset += destList.child(k).nodeSize;
    }
  } else {
    const containerDepth = $pos.depth - 1;
    if (containerDepth < 0) return tr;
    const container = $pos.node(containerDepth);
    if ($pos.start(containerDepth) !== target.containerStart) return tr;
    if (!container.contentMatchAt(target.beforeIndex).matchType(srcList.type)) return tr;
    targetOffset = target.containerStart;
    for (let k = 0; k < target.beforeIndex && k < container.childCount; k++) {
      targetOffset += container.child(k).nodeSize;
    }
  }

  const { from, to } = tr.selection;
  const inside = from > pos && to < pos + item.nodeSize;
  const deleteStep = tr.steps.length;
  if (srcList.childCount === 1) tr.delete(srcListPos, srcListPos + srcList.nodeSize);
  else tr.delete(pos, pos + item.nodeSize);
  const at = tr.mapping.slice(deleteStep).map(targetOffset);

  if (target.kind === 'in-list') {
    tr.insert(at, item);
    if (inside) tr.setSelection(TextSelection.between(tr.doc.resolve(at + from - pos), tr.doc.resolve(at + to - pos)));
  } else {
    tr.insert(at, srcList.type.create(null, item));
    if (inside) {
      tr.setSelection(TextSelection.between(tr.doc.resolve(at + 1 + from - pos), tr.doc.resolve(at + 1 + to - pos)));
    }
  }
  return tr;
}

/** Distance from a scroll edge, in px, inside which a drag scrolls the note. */
const DRAG_EDGE = 48;

type TaskDropSlot = {
  target: TaskDropTarget | null;
  measure: () => { top: number; bottom: number; left: number; width: number } | null;
};

function edgeSlot(
  el: HTMLElement,
  boxEl: HTMLElement,
  edge: 'top' | 'bottom',
  target: TaskDropTarget,
): TaskDropSlot {
  return {
    target,
    measure: () => {
      const r = el.getBoundingClientRect();
      const b = boxEl.getBoundingClientRect();
      if (r.height === 0 || b.width === 0) return null;
      const y = edge === 'top' ? r.top : r.bottom;
      return { top: y, bottom: y, left: b.left, width: b.width };
    },
  };
}

/**
 * Shared pointer-drag loop for `dragBlock` and `dragTaskItem`: captures the
 * pointer, auto-scrolls near viewport/scroller edges, draws the drop bar, and
 * commits or cancels on release / Escape.
 */
function runPointerDrag(
  event: PointerEvent,
  item: HTMLElement,
  place: (lastY: number, marker: HTMLElement) => void,
  commit: () => void,
) {
  event.preventDefault();
  // Capture keeps a touch drag from turning into a scroll. The listeners sit on
  // the window, so the drag also survives a capture the browser refuses.
  try {
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  } catch {
    /* the window listeners below still follow the pointer */
  }
  const pointerId = event.pointerId;
  const scroller = scrollParentOf(item);
  const startY = event.clientY;
  const startScroll = scroller.scrollTop;
  const marker = document.createElement('div');
  marker.className = 'pn-task-drop';
  document.body.append(marker);
  item.classList.add('pn-task-dragging');
  document.documentElement.classList.add('pn-task-drag-active');
  let lastY = startY;
  let frame = 0;

  const update = () => {
    item.style.transform = `translateY(${lastY - startY + scroller.scrollTop - startScroll}px)`;
    place(lastY, marker);
  };

  const tick = () => {
    const box = scroller === document.scrollingElement
      ? { top: 0, bottom: window.innerHeight }
      : scroller.getBoundingClientRect();
    const step = lastY < box.top + DRAG_EDGE ? -8 : lastY > box.bottom - DRAG_EDGE ? 8 : 0;
    if (step) {
      scroller.scrollTop += step;
      update();
    }
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);

  const onMove = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    lastY = e.clientY;
    update();
  };
  const finish = (drop: boolean) => {
    cancelAnimationFrame(frame);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('keydown', onKey, true);
    marker.remove();
    item.classList.remove('pn-task-dragging');
    item.style.transform = '';
    document.documentElement.classList.remove('pn-task-drag-active');
    if (drop) commit();
  };
  const onUp = (e: PointerEvent) => { if (e.pointerId === pointerId) finish(true); };
  const onCancel = (e: PointerEvent) => { if (e.pointerId === pointerId) finish(false); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    finish(false);
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('keydown', onKey, true);
}

/**
 * Drags a top-level task item by its grip within its own list, into any other
 * task list in the same container (e.g. under another heading), or directly
 * under an empty section heading (#1029). Sub-tasks inside another task or list
 * item fall back to `dragBlock` so they stay within their parent sub-list.
 */
function dragTaskItem(event: PointerEvent, getPos: () => number | undefined, editor: TipTapEditor) {
  const pos = getPos();
  if (!editor.isEditable || event.button !== 0 || typeof pos !== 'number') return;
  const { view } = editor;
  const $pos = view.state.doc.resolve(pos);
  const srcList = $pos.parent;
  if (srcList.type.name !== 'taskList' || $pos.depth < 1) {
    dragBlock(event, getPos, editor);
    return;
  }
  const containerDepth = $pos.depth - 1;
  const container = $pos.node(containerDepth);
  // Sub-tasks stay inside their parent task/list item.
  if (container.type.name === 'taskItem' || container.type.name === 'listItem') {
    dragBlock(event, getPos, editor);
    return;
  }

  const item = view.nodeDOM(pos);
  const srcListPos = $pos.before();
  const srcListDom = view.nodeDOM(srcListPos);
  if (!(item instanceof HTMLElement) || !(srcListDom instanceof HTMLElement)) return;

  const home = $pos.index();
  const containerStart = $pos.start(containerDepth);
  const slots: TaskDropSlot[] = [];

  let blockPos = containerStart;
  for (let blockIndex = 0; blockIndex < container.childCount; blockIndex++) {
    const block = container.child(blockIndex);
    const blockDom = view.nodeDOM(blockPos);
    const visible = blockDom instanceof HTMLElement && blockDom.getBoundingClientRect().height > 0;

    if (visible && block.type.name === 'taskList') {
      if (blockPos === srcListPos) {
        let prevDom: HTMLElement | null = null;
        let nextDom: HTMLElement | null = null;
        const afterSlots: TaskDropSlot[] = [];
        let itemPos = blockPos + 1;
        for (let k = 0; k < block.childCount; k++) {
          const child = block.child(k);
          if (k !== home) {
            const dom = view.nodeDOM(itemPos);
            if (dom instanceof HTMLElement && dom.getBoundingClientRect().height > 0) {
              if (k === home - 1) prevDom = dom;
              if (k === home + 1) nextDom = dom;
              if (k < home) {
                slots.push(edgeSlot(dom, blockDom, 'top', { kind: 'in-list', listPos: blockPos, toIndex: k }));
              } else {
                afterSlots.push(edgeSlot(dom, blockDom, 'bottom', { kind: 'in-list', listPos: blockPos, toIndex: k }));
              }
            }
          }
          itemPos += child.nodeSize;
        }
        // Home occupies the dragged item's own un-translated vertical band.
        slots.push({
          target: null,
          measure: () => {
            const listRect = blockDom.getBoundingClientRect();
            const top = prevDom ? prevDom.getBoundingClientRect().bottom : listRect.top;
            const bottom = nextDom ? nextDom.getBoundingClientRect().top : listRect.bottom;
            return { top: Math.min(top, bottom), bottom: Math.max(top, bottom), left: listRect.left, width: listRect.width };
          },
        });
        slots.push(...afterSlots);
      } else {
        let itemPos = blockPos + 1;
        let lastDom: HTMLElement | null = null;
        for (let k = 0; k < block.childCount; k++) {
          const child = block.child(k);
          const dom = view.nodeDOM(itemPos);
          if (dom instanceof HTMLElement && dom.getBoundingClientRect().height > 0) {
            slots.push(edgeSlot(dom, blockDom, 'top', { kind: 'in-list', listPos: blockPos, toIndex: k }));
            lastDom = dom;
          }
          itemPos += child.nodeSize;
        }
        if (lastDom) {
          slots.push(edgeSlot(lastDom, blockDom, 'bottom', { kind: 'in-list', listPos: blockPos, toIndex: block.childCount }));
        }
      }
    } else if (visible && block.type.name !== 'footnotes') {
      const beforeIndex = blockIndex + 1;
      const nextBlock = beforeIndex < container.childCount ? container.child(beforeIndex) : null;
      const prevBlock = blockIndex > 0 ? container.child(blockIndex - 1) : null;
      const isTrailingEmptyAfterTaskList =
        blockIndex === container.childCount - 1 &&
        block.type.name === 'paragraph' &&
        block.content.size === 0 &&
        prevBlock?.type.name === 'taskList';
      if (
        nextBlock?.type.name !== 'taskList' &&
        !isTrailingEmptyAfterTaskList &&
        container.contentMatchAt(beforeIndex).matchType(srcList.type)
      ) {
        slots.push(edgeSlot(blockDom, blockDom, 'bottom', { kind: 'new-list', containerStart, beforeIndex }));
      }
    }

    blockPos += block.nodeSize;
  }

  if (!slots.some((s) => s.target !== null)) return;
  let chosen: TaskDropTarget | null = null;

  runPointerDrag(
    event,
    item,
    (lastY, marker) => {
      let bestSlot: TaskDropSlot | null = null;
      let bestRect: { top: number; bottom: number; left: number; width: number } | null = null;
      let bestDist = Infinity;
      for (const slot of slots) {
        const m = slot.measure();
        if (!m) continue;
        const dist = lastY < m.top ? m.top - lastY : lastY > m.bottom ? lastY - m.bottom : 0;
        // On an exact tie, prefer staying home over jumping to an adjacent edge.
        if (dist < bestDist || (dist === bestDist && slot.target === null)) {
          bestDist = dist;
          bestSlot = slot;
          bestRect = m;
        }
      }
      chosen = bestSlot?.target ?? null;
      if (!chosen || !bestRect) {
        marker.style.display = 'none';
        return;
      }
      marker.style.display = 'block';
      marker.style.top = `${bestRect.top - 1}px`;
      marker.style.left = `${bestRect.left}px`;
      marker.style.width = `${bestRect.width}px`;
    },
    () => {
      const now = getPos();
      if (chosen && typeof now === 'number') {
        editor.view.dispatch(moveTaskItem(editor.state.tr, now, chosen));
      }
    },
  );
}

/**
 * Drags a block by its grip to another place among its siblings: a sub-task in
 * its own sub-list, a callout or a Kanban board among the blocks around it (#628).
 * Pointer events, so a mouse, a pen and a finger take the same path. The block
 * moves in one transaction on release, so undo takes it back, and what it holds
 * travels with it. A block never leaves its parent: the grip of a sub-task
 * reorders the sub-tasks.
 */
export function dragBlock(event: PointerEvent, getPos: () => number | undefined, editor: TipTapEditor) {
  const pos = getPos();
  if (!editor.isEditable || event.button !== 0 || typeof pos !== 'number') return;
  const { view } = editor;
  const $pos = view.state.doc.resolve(pos);
  const home = $pos.index();
  const item = view.nodeDOM(pos);
  const area = item instanceof HTMLElement ? item.parentElement : null;
  if (!(item instanceof HTMLElement) || !area) return;
  // The siblings come from the document, not the DOM: a widget the editor
  // draws between blocks (the gap cursor) is no place to drop on.
  const siblings: HTMLElement[] = [];
  let offset = $pos.start();
  $pos.parent.forEach((child, _, index) => {
    const dom = index === home ? null : view.nodeDOM(offset);
    if (dom instanceof HTMLElement) siblings.push(dom);
    offset += child.nodeSize;
  });
  if (siblings.length !== $pos.parent.childCount - 1 || siblings.length === 0) return;

  let target = home;
  runPointerDrag(
    event,
    item,
    (lastY, marker) => {
      target = siblings.findIndex((el) => {
        const r = el.getBoundingClientRect();
        return r.top + r.height / 2 > lastY;
      });
      if (target < 0) target = siblings.length;
      if (target === home) {
        marker.style.display = 'none';
        return;
      }
      const areaBox = area.getBoundingClientRect();
      const edge = target < siblings.length
        ? siblings[target]!.getBoundingClientRect().top
        : siblings[siblings.length - 1]!.getBoundingClientRect().bottom;
      marker.style.display = 'block';
      marker.style.top = `${edge - 1}px`;
      marker.style.left = `${areaBox.left}px`;
      marker.style.width = `${areaBox.width}px`;
    },
    () => {
      const now = getPos();
      if (target !== home && typeof now === 'number') {
        editor.view.dispatch(moveWithinParent(editor.state.tr, now, target));
      }
    },
  );
}

export const GRIP_SVG =
  '<svg viewBox="0 0 10 16"><circle cx="2.5" cy="3" r="1.4"/><circle cx="7.5" cy="3" r="1.4"/><circle cx="2.5" cy="8" r="1.4"/><circle cx="7.5" cy="8" r="1.4"/><circle cx="2.5" cy="13" r="1.4"/><circle cx="7.5" cy="13" r="1.4"/></svg>';
const CHECK_SVG = `<svg viewBox="0 0 12 12"><path d="${TASK_CHECK_PATH}"/></svg>`;
const CALENDAR_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>';
const FLAG_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>';

/** Each icon is parsed once and cloned for every task: a note with thousands
 *  of tasks otherwise parses the same markup thousands of times on open. */
const parsedSvgs = new Map<string, Node>();
export function svgCopy(markup: string): Node {
  let svg = parsedSvgs.get(markup);
  if (!svg) {
    const host = document.createElement('span');
    host.innerHTML = markup;
    svg = host.firstChild!;
    parsedSvgs.set(markup, svg);
  }
  return svg.cloneNode(true);
}

/**
 * TaskItem whose checkbox doesn't open the on-screen keyboard on mobile.
 *
 * Takes TWO things, and the first alone is not enough - v0.223.5 shipped it
 * on its own and the bug came straight back for anyone with a caret in the
 * note:
 *
 * 1. Stock @tiptap/extension-task-item focuses the editor inside the checkbox
 *    `change` handler (`.focus(...)`). On touch devices that focus lands on
 *    the contenteditable and the keyboard slides up on every (un)check. We
 *    replicate the stock node view but skip the focus on touch-first devices
 *    - setNodeMarkup needs no focus to run. Desktop keeps it so caret /
 *    selection behaviour is unchanged.
 * 2. That only covers an UNFOCUSED editor. Once the editor already holds
 *    focus - caret blinking, keyboard dismissed with the Back button - the
 *    tap itself re-raises the IME and no handler of ours is consulted. The
 *    touchstart below parks `inputmode="none"` for the gesture, which is the
 *    only thing that suppresses it without blurring (and blurring would cost
 *    the caret). See softKeyboard.ts.
 *
 * Fix: GitHub #153 (keyboard opens on checklist toggle, web on Android)
 */
export const TaskItemMobileSafe = TaskItem.extend<TaskItemOptions & {
  /** Whether a ticked task moves below the open ones. Read at each tick, so
   *  the setting applies to an editor that is already open. */
  sinkChecked: () => boolean;
  /** When `sinkChecked` is on, whether checked tasks move into a single
   *  collapsible `Completed` fold at the bottom of the container. */
  groupChecked: () => boolean;
  /** Whether ticking a task stamps a `:done[...]` completion date chip (#1080). */
  stampDone: () => boolean;
  /** Opens the per-checkbox reminder picker anchored to the row's bell button. */
  onOpenReminder?: (anchor: HTMLElement, taskPos: number) => void;
  /** Opens the per-checkbox priority picker anchored to the row's flag button. */
  onOpenPriority?: (anchor: HTMLElement, taskPos: number) => void;
}>({
  addOptions() {
    return {
      ...(this.parent?.() as TaskItemOptions),
      sinkChecked: () => true,
      groupChecked: () => false,
      stampDone: () => true,
      onOpenReminder: undefined,
      onOpenPriority: undefined,
    };
  },

  addStorage() {
    return {
      markdown: {
        parse: {
          // tiptap-markdown's own updateDOM, plus one trim. markdown-it leaves
          // the space after `[ ]` at the front of the task's text. A load
          // collapses it, but a paste keeps whitespace, so a pasted task
          // would begin with a space that the next save writes as `&nbsp;`.
          updateDOM(element: HTMLElement) {
            element.querySelectorAll('.task-list-item').forEach((item) => {
              const input = item.querySelector('input');
              item.setAttribute('data-type', 'taskItem');
              if (input) {
                item.setAttribute('data-checked', String(input.checked));
                input.remove();
              }
              const first = document.createTreeWalker(item, NodeFilter.SHOW_TEXT).nextNode();
              if (first?.textContent) first.textContent = first.textContent.replace(/^[ \t]+/, '');
            });
          },
        },
      },
    };
  },

  // The content sits in the div after the checkbox label only in the editor's
  // own HTML. Markdown parses a task to `<li><p>…</p>…</li>`, and the library
  // rule takes the FIRST div anywhere in the item as its content, so a task
  // holding a callout or a maths block (both drawn as divs) would reload as
  // that block's inside alone, and the task's own text would be lost.
  parseHTML() {
    return [
      {
        tag: `li[data-type="${this.name}"]`,
        priority: 51,
        contentElement: (element: HTMLElement) => element.querySelector(':scope > label + div') ?? element,
      },
    ];
  },

  addKeyboardShortcuts() {
    const parent = this.parent?.() ?? {};
    const wrapped: typeof parent = {};
    for (const [key, handler] of Object.entries(parent)) {
      wrapped[key] = (props) => (isImeComposing(props.editor.view) ? false : handler(props));
    }
    return wrapped;
  },

  addProseMirrorPlugins() {
    const name = this.name;
    return [
      ...(this.parent?.() ?? []),
      new Plugin({
        key: new PluginKey('taskCaretDrawn'),
        props: {
          // A task item skips layout until the browser decides at its next
          // frame that it is on screen (content-visibility in index.css). A
          // key that arrives before that frame, right after Enter made the
          // task, was typed into the next block the browser had drawn: the
          // words fell below the list or into the task after, and an empty
          // task stayed behind. The class keeps every task around the caret
          // drawn from the moment the caret enters it. It is a decoration,
          // never a classList change on the item: ProseMirror redraws an item
          // whose attributes change under it, and the redraw re-ran the
          // change without end, freezing the tab.
          decorations: (state) => {
            const { $head } = state.selection;
            const decorations: Decoration[] = [];
            for (let depth = $head.depth; depth > 0; depth--) {
              const node = $head.node(depth);
              if (node.type.name !== name) continue;
              const from = $head.before(depth);
              decorations.push(Decoration.node(from, from + node.nodeSize, { class: 'pn-task-caret' }));
            }
            // Null when the caret is in no task, so the view skips this plugin.
            return decorations.length ? DecorationSet.create(state.doc, decorations) : null;
          },
        },
      }),
      new Plugin<number[]>({
        key: DEFERRED_TASK_MOVE_KEY,
        state: {
          init: () => [],
          apply: (tr, pending) => {
            const meta = tr.getMeta(DEFERRED_TASK_MOVE_KEY) as { add?: number; clear?: boolean } | undefined;
            if (meta?.clear) return [];
            if (!tr.docChanged && meta?.add === undefined) return pending;
            const next: number[] = [];
            for (const pos of pending) {
              const res = tr.mapping.mapResult(pos, 1);
              if (res.deleted) continue;
              const n = tr.doc.nodeAt(res.pos);
              if (n?.type.name === name && n.attrs.checked && !next.includes(res.pos)) {
                next.push(res.pos);
              }
            }
            if (typeof meta?.add === 'number') {
              const n = tr.doc.nodeAt(meta.add);
              if (n?.type.name === name && n.attrs.checked && !next.includes(meta.add)) {
                next.push(meta.add);
              }
            }
            return next;
          },
        },
        view: () => {
          const onPageHide = () => {
            deferredMoveControllers.get(this.editor as TipTapEditor)?.flush?.();
          };
          const onVisibility = () => {
            if (document.visibilityState === 'hidden') onPageHide();
          };
          if (typeof window !== 'undefined') window.addEventListener('pagehide', onPageHide);
          if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
          return {
            destroy: () => {
              if (typeof window !== 'undefined') window.removeEventListener('pagehide', onPageHide);
              if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
              clearDeferredMoveSchedule(this.editor as TipTapEditor);
            },
          };
        },
      }),
      new Plugin({
        key: new PluginKey('taskTextDrag'),
        props: {
          handleDOMEvents: {
            // A drag of a task's whole text is a drag of the task. The browser
            // would carry only the words, leave an empty checkbox behind and
            // drop them into a new unchecked task. Turning the selection into
            // the item before ProseMirror reads it makes the drag move the
            // item, with its checked state and its sub-tasks.
            dragstart: (view) => {
              const { $from, $to, empty } = view.state.selection;
              if (empty || $from.parent !== $to.parent || !$from.parent.isTextblock || $from.depth < 2) return false;
              if ($from.node(-1).type.name !== name || $from.index(-1) !== 0) return false;
              if ($from.parentOffset !== 0 || $to.parentOffset !== $from.parent.content.size) return false;
              view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, $from.before(-1))));
              return false;
            },
          },
        },
      }),
    ];
  },

  addNodeView() {
    return ({ node, HTMLAttributes, getPos, editor }: NodeViewRendererProps) => {
      const listItem = document.createElement('li');
      // The drag grip ends the row (see the pn-task-grip rules in index.css).
      // It is never part of the document.
      const grip = document.createElement('span');
      grip.className = 'pn-task-grip';
      grip.contentEditable = 'false';
      grip.setAttribute('aria-hidden', 'true');
      grip.append(svgCopy(GRIP_SVG));
      grip.addEventListener('mousedown', (event) => event.preventDefault());
      grip.addEventListener('pointerdown', (event) => {
        if (typeof getPos !== 'function') return;
        // A Kanban card can also move to another column, and a tap on its
        // grip opens Move to.
        if (kanbanCardOf(listItem)) dragCard(event, listItem, getPos, editor as TipTapEditor);
        else dragTaskItem(event, getPos, editor as TipTapEditor);
      });
      // Once the item is in the document, a card's grip becomes a button.
      requestAnimationFrame(() => markCardGrip(grip, listItem));
      // VoiceOver and other assistive tech activate with a click and no
      // pointer press (detail 0); on a card that opens Move to.
      grip.addEventListener('click', (event) => {
        if (event.detail !== 0 || typeof getPos !== 'function' || !kanbanCardOf(listItem)) return;
        openCardMenu(grip, getPos, editor as TipTapEditor);
      });
      const priorityLabel = i18n.t('shell:taskPriority.set', { defaultValue: 'Set priority' });
      const priorityBtn = document.createElement('button');
      priorityBtn.type = 'button';
      priorityBtn.tabIndex = -1;
      priorityBtn.className = 'pn-task-priority-btn';
      priorityBtn.contentEditable = 'false';
      priorityBtn.setAttribute('aria-label', priorityLabel);
      priorityBtn.dataset.pnTip = priorityLabel;
      priorityBtn.append(svgCopy(FLAG_SVG));
      priorityBtn.addEventListener('mousedown', (event) => event.preventDefault());
      priorityBtn.addEventListener(
        'touchstart',
        () => suppressSoftKeyboard(editor.view.dom as HTMLElement),
        { passive: true },
      );
      priorityBtn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!editor.isEditable || typeof getPos !== 'function') return;
        const pos = getPos();
        if (typeof pos === 'number') this.options.onOpenPriority?.(priorityBtn, pos);
      });
      const remindLabel = i18n.t('shell:taskReminder.set', { defaultValue: 'Set date' });
      const remindBtn = document.createElement('button');
      remindBtn.type = 'button';
      remindBtn.tabIndex = -1;
      remindBtn.className = 'pn-task-remind-btn';
      remindBtn.contentEditable = 'false';
      remindBtn.setAttribute('aria-label', remindLabel);
      remindBtn.dataset.pnTip = remindLabel;
      remindBtn.append(svgCopy(CALENDAR_SVG));
      remindBtn.addEventListener('mousedown', (event) => event.preventDefault());
      remindBtn.addEventListener(
        'touchstart',
        () => suppressSoftKeyboard(editor.view.dom as HTMLElement),
        { passive: true },
      );
      remindBtn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!editor.isEditable || typeof getPos !== 'function') return;
        const pos = getPos();
        if (typeof pos === 'number') this.options.onOpenReminder?.(remindBtn, pos);
      });
      const checkboxWrapper = document.createElement('label');
      const checkboxStyler = document.createElement('span');
      const checkbox = document.createElement('input');
      const content = document.createElement('div');

      let lastA11yLabel = '';
      const updateA11Y = (current: ProseMirrorNode) => {
        const next = `Task item checkbox for ${current.textContent || 'empty task item'}`;
        if (next !== lastA11yLabel) {
          lastA11yLabel = next;
          checkbox.setAttribute('aria-label', next);
        }
      };
      updateA11Y(node);

      checkboxWrapper.contentEditable = 'false';
      // The shared task checkbox styles follow the native checked state.
      checkboxStyler.className = 'pn-check';
      checkboxStyler.setAttribute('aria-hidden', 'true');
      checkboxStyler.append(svgCopy(CHECK_SVG));
      checkbox.type = 'checkbox';
      checkbox.tabIndex = -1;
      checkbox.className = 'pn-task-checkbox';
      checkbox.dataset.pnEditorTask = '1';
      checkbox.addEventListener('mousedown', (event) => event.preventDefault());
      // Skipping `.focus()` below is not enough once the editor already holds
      // focus: the tap itself is what re-raises the IME. Arm the suppression
      // as the touch starts, while there is still time for it to count.
      checkbox.addEventListener(
        'touchstart',
        () => suppressSoftKeyboard(editor.view.dom as HTMLElement),
        { passive: true },
      );
      checkbox.addEventListener('change', (event) => {
        // Undo the change when the editor isn't editable and nothing handles
        // read-only checks - identical to the stock node view.
        if (!editor.isEditable && !this.options.onReadOnlyChecked) {
          checkbox.checked = !checkbox.checked;
          return;
        }
        const { checked } = event.target as HTMLInputElement;
        if (editor.isEditable && typeof getPos === 'function') {
          const rectBefore = listItem.getBoundingClientRect();
          const prePos = getPos();
          const sinkNow = this.options.sinkChecked();
          const groupNow = sinkNow && this.options.groupChecked();
          // Unchecking a task that was still waiting in place for its completion
          // animation should simply cancel the pending move and leave it where it is.
          const wasPendingMove =
            !checked &&
            typeof prePos === 'number' &&
            (DEFERRED_TASK_MOVE_KEY.getState(editor.state)?.includes(prePos) ?? false);
          // Always let the completion animation finish in place before moving the
          // task to the bottom or Completed fold (GitHub #1211), regardless of
          // list length or viewport height. Headless/jsdom runs without layout
          // rects keep immediate moves.
          const edRect = (editor.view.dom as HTMLElement).getBoundingClientRect();
          const hasLayout = edRect.height > 0 || edRect.width > 0;
          const deferMove =
            checked &&
            sinkNow &&
            hasLayout &&
            !kanbanCardOf(listItem) &&
            typeof prePos === 'number' &&
            willTaskMoveOnCheck(editor.state.doc, prePos, groupNow);
          let move: TaskToggleMove = NO_MOVE;
          let deferredPos: number | null = null;
          const chain = editor.chain();
          // Skip the focus on touch devices so toggling a checkbox doesn't
          // pop the soft keyboard (#153). The setNodeMarkup command below
          // needs no focus to run; desktop keeps focus for caret parity.
          if (!isSoftKeyboardDevice()) {
            chain.focus(undefined, { scrollIntoView: false });
          }
          chain
            .command(({ tr }) => {
              const position = getPos();
              if (typeof position !== 'number') {
                return false;
              }
              const sink = this.options.sinkChecked();
              const group = sink && this.options.groupChecked();
              const stamp = this.options.stampDone();
              if (checked) {
                const donePos = completeRepeatingTaskItem(tr, position, toLocalIso(new Date()), stamp ? taskDoneNow() : null);
                if (donePos !== null) {
                  const kanbanMoved = syncKanbanCardOnToggle(tr, donePos, true);
                  if (kanbanMoved !== null) {
                    move = { movedTo: kanbanMoved, foldedAt: null };
                  } else if (sink && deferMove) {
                    deferredPos = donePos;
                    tr.setMeta(DEFERRED_TASK_MOVE_KEY, { add: donePos });
                  } else if (sink) {
                    move = moveTaskOnToggle(tr, donePos, true, group);
                  }
                  return true;
                }
              }
              const currentNode = tr.doc.nodeAt(position);
              const wasPlaceholder = !!currentNode && isPlaceholderTask(currentNode);
              tr.setNodeMarkup(position, undefined, {
                ...currentNode?.attrs,
                checked,
              });
              // Ticking writes when it was done (when enabled); unticking always clears it.
              stampTaskItemDone(tr, position, checked && stamp ? taskDoneNow() : null);
              const kanbanMoved = wasPlaceholder ? null : syncKanbanCardOnToggle(tr, position, checked);
              if (kanbanMoved !== null) {
                move = { movedTo: kanbanMoved, foldedAt: null };
              } else if (wasPendingMove) {
                // Keep the unchecked task right where it sat; DEFERRED_TASK_MOVE_KEY drops it automatically.
                move = NO_MOVE;
              } else if (sink && deferMove && !wasPlaceholder) {
                deferredPos = position;
                tr.setMeta(DEFERRED_TASK_MOVE_KEY, { add: position });
              } else if (sink) {
                move = moveTaskOnToggle(tr, position, checked, group);
              }
              return true;
            })
            .run();
          const safeNodeDom = (pos: number): HTMLElement | null => {
            if (editor.isDestroyed) return null;
            try {
              const el = editor.view.nodeDOM(pos);
              return el instanceof HTMLElement ? el : null;
            } catch {
              return null;
            }
          };
          if (deferredPos !== null) {
            const targetPos = deferredPos;
            const resolveDeferredRow = () => (targetPos === prePos && listItem.isConnected ? listItem : safeNodeDom(targetPos));
            const resolveDeferredBox = () => {
              if (targetPos === prePos && checkbox.isConnected) return checkbox;
              const el = resolveDeferredRow();
              if (!el) return null;
              return el.querySelector<HTMLElement>(':scope > label > .pn-task-checkbox') ?? el;
            };
            const effectStarted = triggerCheckboxEffectAt(resolveDeferredBox, { rowEl: resolveDeferredRow });
            scheduleDeferredMove(editor as TipTapEditor, this.options.sinkChecked, this.options.groupChecked, effectStarted);
          } else if (move.movedTo !== null) {
            const movedPos = move.movedTo;
            const moved = safeNodeDom(movedPos);
            const slideAnim = slideIn(moved, rectBefore);
            if (checked) {
              drawMovedTick(checkbox, moved);
              // Fire the special effect only after the slide animation settles
              // at the card's final position (never mid-flight between columns).
              const resolveMovedRow = () => (moved && moved.isConnected ? moved : safeNodeDom(movedPos));
              const resolveMovedBox = () => {
                const el = resolveMovedRow();
                if (!el) return null;
                return el.querySelector<HTMLElement>(':scope > label > .pn-task-checkbox') ?? el;
              };
              if (slideAnim?.finished) {
                void slideAnim.finished.catch(() => {}).finally(() => {
                  triggerCheckboxEffectAt(resolveMovedBox, {
                    rowEl: resolveMovedRow,
                    waitFrames: 2,
                  });
                });
              } else {
                triggerCheckboxEffectAt(resolveMovedBox, {
                  rowEl: resolveMovedRow,
                  delayMs: slideAnim ? 260 : 0,
                  waitFrames: slideAnim ? 2 : 4,
                });
              }
            }
          } else if (checked && move.foldedAt !== null) {
            // Task folded into a collapsed Completed section: play the effect
            // on the Completed fold toggle once its node view has mounted.
            const foldPos = move.foldedAt;
            const safeFoldDom = (): HTMLElement | null => {
              if (editor.isDestroyed) return null;
              try {
                const el = editor.view.nodeDOM(foldPos);
                return el instanceof HTMLElement ? el : null;
              } catch {
                return null;
              }
            };
            const resolveFoldAnchor = () => {
              const el = safeFoldDom();
              if (!el) return null;
              return el.querySelector<HTMLElement>('.pn-callout-toggle') ?? el;
            };
            const resolveFoldRow = () => {
              const el = safeFoldDom();
              if (!el) return null;
              return el.querySelector<HTMLElement>('.pn-callout') ?? el;
            };
            triggerCheckboxEffectAt(resolveFoldAnchor, {
              rowEl: resolveFoldRow,
              waitFrames: 4,
            });
          } else if (checked) {
            triggerCheckboxEffectAt(checkbox, { rowEl: listItem });
          }
        }
        if (!editor.isEditable && this.options.onReadOnlyChecked) {
          if (!this.options.onReadOnlyChecked(node, checked)) {
            checkbox.checked = !checkbox.checked;
          }
        }
      });

      Object.entries(this.options.HTMLAttributes).forEach(([key, value]) => {
        listItem.setAttribute(key, value as string);
      });
      // Match `parseHTML()` (`li[data-type="taskItem"]`) so any browser/IME DOM
      // re-parse of this node view recognizes it as a taskItem instead of
      // falling back to a plain listItem and dropping the checkbox (#1102).
      listItem.setAttribute('data-type', this.name);
      listItem.dataset.checked = String(node.attrs.checked);
      listItem.dataset.hasReminder = hasTaskReminderInItem(node) ? 'true' : 'false';
      listItem.dataset.hasPriority = hasTaskPriorityInItem(node) ? 'true' : 'false';
      checkbox.checked = node.attrs.checked;
      checkboxWrapper.append(checkbox, checkboxStyler);
      listItem.append(checkboxWrapper, content, priorityBtn, remindBtn, grip);
      Object.entries(HTMLAttributes).forEach(([key, value]) => {
        listItem.setAttribute(key, value as string);
      });

      return {
        dom: listItem,
        contentDOM: content,
        // Ignore attribute mutations on the item itself (drag styles, dir,
        // checked) and any mutation inside its non-editable chrome (checkbox,
        // buttons, grip). Letting ProseMirror observe chrome mutations marks
        // the entire taskItem dirty and triggers DOM re-parsing mid-IME (#1102).
        ignoreMutation: (mutation) => {
          if (mutation.type === 'selection') return false;
          if (mutation.target === listItem) return mutation.type === 'attributes';
          return !content.contains(mutation.target);
        },
        update: (updatedNode: typeof node) => {
          if (updatedNode.type !== this.type) {
            return false;
          }
          const nextChecked = String(updatedNode.attrs.checked);
          if (listItem.dataset.checked !== nextChecked) listItem.dataset.checked = nextChecked;
          const nextReminder = hasTaskReminderInItem(updatedNode) ? 'true' : 'false';
          if (listItem.dataset.hasReminder !== nextReminder) listItem.dataset.hasReminder = nextReminder;
          const nextPriority = hasTaskPriorityInItem(updatedNode) ? 'true' : 'false';
          if (listItem.dataset.hasPriority !== nextPriority) listItem.dataset.hasPriority = nextPriority;
          if (checkbox.checked !== updatedNode.attrs.checked) checkbox.checked = updatedNode.attrs.checked;
          updateA11Y(updatedNode);
          return true;
        },
      };
    };
  },
});

/**
 * Fix empty task items that don't survive markdown round-trip.
 *
 * tiptap-markdown serializes empty task items as `- [ ] ` (no text after
 * the checkbox marker). On re-parse, markdown-it-task-lists fails to
 * recognize them because tight-list mode omits the paragraph_open token
 * that isTodoItem() requires. The item renders as a plain <li> with
 * literal `[ ]` text instead of a checkbox.
 *
 * Adding a zero-width space gives the parser the text content it needs.
 * cleanEmptyTaskItems() strips it on save so stored markdown stays clean.
 *
 * Fix: GitHub #88
 */
const ZWS = '​';

// The indent takes no line break: `^\s*` reached the marker across blank lines
// from every line start before it, which was quadratic on a long run of them
// (bug report 23.3). The marker's own line start reaches it the same way, and
// the lines skipped are kept as they were.
const TASK_INDENT = '[^\\S\\n\\r\\u2028\\u2029]*';

export function fixEmptyTaskItems(md: string): string {
  return md.replace(new RegExp(`^(${TASK_INDENT}[-*+]\\s+\\[[ xX]\\])[^\\S\\n]*$`, 'gm'), `$1 ${ZWS}`);
}

/** Strip zero-width spaces added by fixEmptyTaskItems before persisting. */
export function cleanEmptyTaskItems(md: string): string {
  return md.replace(
    new RegExp(`^(${TASK_INDENT}[-*+]\\s+\\[[ xX]\\] )${ZWS}`, 'gm'),
    '$1',
  );
}

/**
 * Task list that serializes as raw HTML once one of its items is aligned.
 *
 * serializeAlignedBlock (editorAlignment.ts) works because markdown-it reads `<p style>` as
 * an HTML BLOCK, which it only does when the tag starts a line. The first
 * paragraph of a task item never does: it shares the `- [ ] ` marker line, so
 * the tag lands in INLINE context, and a `<p>` inside the item's own paragraph
 * is auto-closed by the HTML parser on the way back in. The item came back as
 * three paragraphs - an empty one, the aligned text, another empty one - so
 * centering a checklist quietly rewrote it into blank lines on the next open.
 *
 * Bullet and ordered items are not affected and stay plain markdown: their
 * content does start the line, so the same `<p style>` is a clean HTML block.
 *
 * Writing the whole list as HTML is the escape hatch tables already take when
 * they cannot be expressed as a pipe table. It costs the list its markdown
 * shape - in the source view and in other apps - which is why it happens only
 * when an item is actually aligned, and never for an ordinary checklist.
 */
export const TaskListWithMarkdown = TaskList.extend({
  addStorage() {
    return {
      markdown: {
        // Deliberately no `parse` key: tiptap-markdown merges its own spec
        // underneath this one, and its parse half is what registers
        // markdown-it-task-lists. Declaring even an empty `parse` here would
        // replace it and turn every checklist back into literal "[ ]" text.
        serialize(this: { editor: TipTapEditor }, state: any, node: ProseMirrorNode) {
          let aligned = false;
          node.forEach((item) => {
            if (isStoredAlignment(item.firstChild?.attrs?.['textAlign'])) aligned = true;
          });
          if (aligned) {
            state.write(getHTMLFromFragment(Fragment.from(node), node.type.schema));
            state.closeBlock(node);
            return;
          }
          // tiptap-markdown's own task-list serializer, verbatim - it borrows
          // the bullet-list one, and overriding `serialize` replaces it.
          const mdStorage = (this.editor.storage as unknown as Record<string, { options?: { bulletListMarker?: string } }>)['markdown'];
          const marker = mdStorage?.options?.bulletListMarker || '-';
          state.renderList(node, '  ', () => `${marker} `);
        },
      },
    };
  },
});
