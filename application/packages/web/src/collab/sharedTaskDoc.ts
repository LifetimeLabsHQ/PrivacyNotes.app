/**
 * CRDT-safe checkbox helpers operating directly on a shared note's TipTap
 * `Y.XmlFragment` so toggling or appending tasks from `TasksList` never
 * clobbers concurrent edits from collaborators.
 */

import * as Y from 'yjs';
import { bodyFragmentName, type SharedItemMeta } from './sharedSpaceModel';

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

/** Toggle one checkbox directly on its `Y.XmlElement` inside `body:<noteId>`. */
export function toggleSharedXmlTask(
  doc: Y.Doc,
  noteId: string,
  opts: { lineIdx: number; text: string; checked: boolean },
): boolean {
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

/** Append a new unchecked task item to the last `taskList` (or create one) in `body:<noteId>`. */
export function appendSharedXmlTask(doc: Y.Doc, noteId: string, text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  const frag = doc.getXmlFragment(bodyFragmentName(noteId));
  doc.transact(() => {
    let targetList: Y.XmlElement | null = null;
    for (let i = frag.length - 1; i >= 0; i--) {
      const child = frag.get(i);
      if (child instanceof Y.XmlElement && child.nodeName === 'taskList') {
        targetList = child;
        break;
      }
    }
    const item = new Y.XmlElement('taskItem');
    item.setAttribute('checked', false as unknown as string);
    const p = new Y.XmlElement('paragraph');
    p.insert(0, [new Y.XmlText(clean)]);
    item.insert(0, [p]);

    if (targetList) {
      targetList.insert(targetList.length, [item]);
    } else {
      const list = new Y.XmlElement('taskList');
      list.insert(0, [item]);
      frag.insert(frag.length, [list]);
    }
    touchItemUpdatedAt(doc, noteId);
  });
  return true;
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
