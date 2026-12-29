/**
 * CRDT-safe checkbox helpers operating directly on a shared note's TipTap
 * `Y.XmlFragment` so toggling or appending tasks from `TasksList` never
 * clobbers concurrent edits from collaborators.
 */

import * as Y from 'yjs';
import { KANBAN_BODY } from '../tasks/kanbanSync';
import { bodyFragmentName, isMarkdownSharedKind, readSharedBody, type SharedItemMeta } from './sharedSpaceModel';

interface TaskXmlRef {
  el: Y.XmlElement;
  parentList: Y.XmlElement;
  checked: boolean;
  text: string;
}

export function inlineText(node: Y.XmlElement | Y.XmlText): string {
  if (node instanceof Y.XmlText) return String(node.toString());
  let out = '';
  for (let i = 0; i < node.length; i++) {
    const child = node.get(i);
    if (child instanceof Y.XmlElement || child instanceof Y.XmlText) {
      out += inlineText(child);
    }
  }
  return out;
}

export function readXmlTaskItem(item: Y.XmlElement) {
  const raw: unknown = item.getAttribute('checked');
  const checked = raw === true || raw === 'true';
  const parts: string[] = [];
  const nested: Y.XmlElement[] = [];
  for (let i = 0; i < item.length; i++) {
    const child = item.get(i);
    if (child instanceof Y.XmlElement && child.nodeName === 'taskList') {
      nested.push(child);
    } else if (child instanceof Y.XmlElement || child instanceof Y.XmlText) {
      const text = inlineText(child).trim();
      if (text) parts.push(text);
    }
  }
  return { checked, text: parts.join(' '), nested };
}

function collectTaskRefs(frag: Y.XmlFragment): TaskXmlRef[] {
  const out: TaskXmlRef[] = [];
  const walkList = (list: Y.XmlElement) => {
    for (let i = 0; i < list.length; i++) {
      const child = list.get(i);
      if (!(child instanceof Y.XmlElement)) continue;
      if (child.nodeName === 'taskItem') {
        const { checked, text, nested } = readXmlTaskItem(child);
        out.push({ el: child, parentList: list, checked, text });
        for (const nl of nested) walkList(nl);
      } else if (child.nodeName === 'taskList') {
        walkList(child);
      }
    }
  };
  for (let i = 0; i < frag.length; i++) {
    const child = frag.get(i);
    if (child instanceof Y.XmlElement && child.nodeName === 'taskList') {
      walkList(child);
    }
  }
  return out;
}

function touchItemUpdatedAt(doc: Y.Doc, noteId: string): void {
  const items = doc.getMap<SharedItemMeta>('items');
  const prev = items.get(noteId);
  if (prev && !prev.deleted) items.set(noteId, { ...prev, updatedAt: Date.now() });
}

function canEditTasks(doc: Y.Doc, noteId: string): boolean {
  const item = doc.getMap<SharedItemMeta>('items').get(noteId);
  return !!item && !item.deleted && !item.trashed && !item.locked && isMarkdownSharedKind(item.kind) && !hasSharedXmlBoard(doc, noteId);
}

/** Toggle one checkbox directly on its `Y.XmlElement` inside `body:<noteId>`. */
export function toggleSharedXmlTask(
  doc: Y.Doc,
  noteId: string,
  opts: { lineIdx: number; text: string; checked: boolean },
): boolean {
  if (!canEditTasks(doc, noteId)) return false;
  const frag = doc.getXmlFragment(bodyFragmentName(noteId));
  const refs = collectTaskRefs(frag);
  if (refs.length === 0) return false;

  // Prefer exact text match near the expected ordinal, falling back to ordinal or first text match.
  const needle = opts.text.trim();
  let target = refs[opts.lineIdx];
  if (!target || (needle && target.text.trim() !== needle)) {
    const byText = refs.find((r) => r.text.trim() === needle && r.checked !== opts.checked)
      ?? refs.find((r) => r.text.trim() === needle);
    if (byText) target = byText;
  }
  if (!target) return false;

  doc.transact(() => {
    target!.el.setAttribute('checked', opts.checked as unknown as string);
    touchItemUpdatedAt(doc, noteId);
  });
  return true;
}

function insertSharedXmlLines(
  doc: Y.Doc,
  noteId: string,
  cleanLines: readonly string[],
  asTasks: boolean,
): boolean {
  if (!canEditTasks(doc, noteId)) return false;
  const frag = doc.getXmlFragment(bodyFragmentName(noteId));
  doc.transact(() => {
    if (asTasks) {
      let targetList: Y.XmlElement | null = null;
      for (let i = frag.length - 1; i >= 0; i--) {
        const child = frag.get(i);
        if (child instanceof Y.XmlElement && child.nodeName === 'taskList') {
          targetList = child;
          break;
        }
      }
      const items = cleanLines.map((clean) => {
        const li = new Y.XmlElement('taskItem');
        li.setAttribute('checked', false as unknown as string);
        const p = new Y.XmlElement('paragraph');
        p.insert(0, [new Y.XmlText(clean)]);
        li.insert(0, [p]);
        return li;
      });
      if (targetList) {
        targetList.insert(targetList.length, items);
      } else {
        const list = new Y.XmlElement('taskList');
        list.insert(0, items);
        frag.insert(frag.length, [list]);
      }
    } else {
      const paragraphs = cleanLines.map((clean) => {
        const p = new Y.XmlElement('paragraph');
        p.insert(0, [new Y.XmlText(clean)]);
        return p;
      });
      frag.insert(frag.length, paragraphs);
    }
    touchItemUpdatedAt(doc, noteId);
  });
  return true;
}

/** True when a shared markdown item holds a Kanban or Matrix callout board. */
export function hasSharedXmlBoard(doc: Y.Doc, noteId: string): boolean {
  const walk = (node: Y.XmlFragment | Y.XmlElement): boolean => {
    for (let i = 0; i < node.length; i++) {
      const child = node.get(i);
      if (!(child instanceof Y.XmlElement)) continue;
      if (child.nodeName === 'callout') {
        const type = child.getAttribute('type');
        if (type === 'kanban' || type === 'matrix') return true;
      }
      if (walk(child)) return true;
    }
    return false;
  };
  if (walk(doc.getXmlFragment(bodyFragmentName(noteId)))) return true;
  return KANBAN_BODY.test(readSharedBody(doc, noteId) ?? '');
}

/** Append one or more task checkboxes or plain paragraphs directly to a live,
 *  writable markdown shared item's `Y.XmlFragment` in one CRDT transaction. */
export function appendSharedXmlLines(
  doc: Y.Doc,
  noteId: string,
  lines: readonly string[],
  asTasks: boolean,
): boolean {
  const cleanLines = lines.map((line) => line.trim()).filter(Boolean);
  if (cleanLines.length === 0) return false;
  return insertSharedXmlLines(doc, noteId, cleanLines, asTasks);
}

/** Append a new unchecked task item to the last `taskList` (or create one) in `body:<noteId>`. */
export function appendSharedXmlTask(doc: Y.Doc, noteId: string, text: string): boolean {
  return appendSharedXmlLines(doc, noteId, [text], true);
}

/** Task counts for `NoteOptionsMenu` task helper visibility inside Shared Spaces. */
export function sharedXmlTaskStats(doc: Y.Doc, noteId: string): { total: number; checked: number; unsorted: boolean } {
  const refs = collectTaskRefs(doc.getXmlFragment(bodyFragmentName(noteId)));
  let checked = 0;
  let seenChecked = false;
  let unsorted = false;
  for (const r of refs) {
    if (r.checked) {
      checked++;
      seenChecked = true;
    } else if (seenChecked) {
      unsorted = true;
    }
  }
  return { total: refs.length, checked, unsorted };
}

/** Uncheck every task checkbox in `body:<noteId>` without rewriting prose. */
export function uncheckAllSharedXmlTasks(doc: Y.Doc, noteId: string): void {
  if (!canEditTasks(doc, noteId)) return;
  const refs = collectTaskRefs(doc.getXmlFragment(bodyFragmentName(noteId)));
  if (!refs.some((r) => r.checked)) return;
  doc.transact(() => {
    for (const r of refs) {
      if (r.checked) r.el.setAttribute('checked', false as unknown as string);
    }
    touchItemUpdatedAt(doc, noteId);
  });
}

/** Delete every checked top-level/nested task item in `body:<noteId>`. */
export function deleteCheckedSharedXmlTasks(doc: Y.Doc, noteId: string): void {
  if (!canEditTasks(doc, noteId)) return;
  const frag = doc.getXmlFragment(bodyFragmentName(noteId));
  const refs = collectTaskRefs(frag).filter((r) => r.checked);
  if (refs.length === 0) return;
  doc.transact(() => {
    // Delete bottom-up so indices inside each parent list stay stable.
    for (let idx = refs.length - 1; idx >= 0; idx--) {
      const { el, parentList } = refs[idx]!;
      for (let i = 0; i < parentList.length; i++) {
        if (parentList.get(i) === el) {
          parentList.delete(i, 1);
          break;
        }
      }
    }
    touchItemUpdatedAt(doc, noteId);
  });
}
