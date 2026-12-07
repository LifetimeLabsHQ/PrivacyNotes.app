/**
 * Single-transaction TipTap template insertion and `{{cursor}}` caret placement.
 *
 * - Keeps `/query` deletion + parsed template insertion + sentinel removal +
 *   caret placement in ONE single ProseMirror transaction (one Cmd/Ctrl+Z
 *   undoes the whole operation).
 * - Preserves empty Markdown blocks and inline marks (`# {{cursor}}`,
 *   `- [ ] {{cursor}}`, `> {{cursor}}`, `**{{cursor}}**`, `| A | {{cursor}} |`)
 *   by parsing with `TEMPLATE_CURSOR_SENTINEL` and deleting the sentinel inside
 *   the same transaction while copying its marks to `storedMarks`.
 * - For `New -> From template`, computes the ProseMirror position in memory
 *   without ever persisting a sentinel into `db.notes`.
 * Spec: docs/internal/specs/templates.md (sections 4.1, 5.1)
 */
import type { Editor as TipTapEditor } from '@tiptap/core';
import { DOMParser as PMDOMParser, Slice, type Mark, type Node as PMNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { collapseMediaGaps } from '../editorCleanup';
import { fixEmptyTaskItems } from '../editorTasks';
import { TEMPLATE_CURSOR_SENTINEL } from './templateEngine';

type MarkdownStorage = {
  parser?: {
    parse(content: string, opts?: { inline?: boolean }): string;
  };
};

function parseMarkdownToDoc(editor: TipTapEditor, markdown: string): PMNode {
  const prepared = collapseMediaGaps(fixEmptyTaskItems(markdown));
  const parser = (editor.storage as { markdown?: MarkdownStorage }).markdown?.parser;
  const html = parser ? parser.parse(prepared) : prepared;
  // Parsed in a detached document, which loads and runs nothing; the schema decides what is kept.
  const wrapper = document.implementation.createHTMLDocument('').createElement('div');
  wrapper.innerHTML = html;
  return PMDOMParser.fromSchema(editor.schema).parse(wrapper);
}

/** Find the first `TEMPLATE_CURSOR_SENTINEL` inside `node`, returning its offset and marks. */
function findSentinelInNode(node: PMNode): { pos: number; marks: readonly Mark[] } | null {
  let found: { pos: number; marks: readonly Mark[] } | null = null;
  node.descendants((child, pos) => {
    if (found) return false;
    if (child.isText && child.text) {
      const idx = child.text.indexOf(TEMPLATE_CURSOR_SENTINEL);
      if (idx !== -1) {
        found = { pos: pos + idx, marks: child.marks };
        return false;
      }
    }
    return true;
  });
  return found;
}

/**
 * Insert resolved template Markdown (optionally carrying `TEMPLATE_CURSOR_SENTINEL`)
 * into an open TipTap editor in ONE single undoable transaction.
 *
 * When `replaceRange` is supplied (deferred `/` slash insertion), deleting
 * `/query` happens inside the exact same transaction as the insert.
 */
export function insertTemplateMarkdownInEditor(
  editor: TipTapEditor | null | undefined,
  markdownWithSentinel: string,
  replaceRange?: { from: number; to: number } | null,
): boolean {
  if (!editor || editor.isDestroyed || !editor.isEditable) return false;

  const { state, view } = editor;
  const maxPos = state.doc.content.size;
  const from = replaceRange
    ? Math.max(0, Math.min(replaceRange.from, maxPos))
    : state.selection.from;
  const to = replaceRange
    ? Math.max(from, Math.min(replaceRange.to, maxPos))
    : state.selection.to;

  const parsedDoc = parseMarkdownToDoc(editor, markdownWithSentinel);
  const tr = state.tr;

  const $from = state.doc.resolve(from);
  const blockStart = $from.start();
  const blockEnd = $from.end();
  const wholeBlock = from === blockStart && to === blockEnd;
  const isSingleParagraph =
    parsedDoc.childCount === 1 && parsedDoc.firstChild?.type.name === 'paragraph';

  let slice: Slice;
  if (isSingleParagraph && !wholeBlock) {
    // Mid-line single-paragraph snippet inserts inline without forcing a block split.
    slice = new Slice(parsedDoc.firstChild!.content, 0, 0);
  } else if (wholeBlock && $from.depth === 1 && $from.parent.type.name === 'paragraph') {
    // Replacing an entire top-level empty/slash paragraph directly with parsed blocks.
    const before = $from.before(1);
    const after = $from.after(1);
    tr.replaceRange(before, after, new Slice(parsedDoc.content, 0, 0));
    slice = Slice.empty;
  } else {
    slice = new Slice(parsedDoc.content, 0, 0);
  }

  if (slice !== Slice.empty) {
    tr.replaceRange(from, to, slice);
  }

  // Locate and remove the PUA cursor sentinel inside the same transaction.
  const sentinel = findSentinelInNode(tr.doc);
  if (sentinel) {
    tr.delete(sentinel.pos, sentinel.pos + TEMPLATE_CURSOR_SENTINEL.length);
    const safePos = Math.max(0, Math.min(sentinel.pos, tr.doc.content.size));
    tr.setSelection(TextSelection.near(tr.doc.resolve(safePos)));
    if (sentinel.marks.length > 0) {
      tr.setStoredMarks([...sentinel.marks]);
    }
  }

  view.dispatch(tr.scrollIntoView());
  view.focus();
  return true;
}

/**
 * Place the caret at the ProseMirror position corresponding to `cursorOffset`
 * inside `cleanMarkdown` on a freshly mounted editor (e.g. `New -> From template`).
 * Computes the position in memory so no sentinel is ever written to `db.notes`.
 */
export function placePendingCursorInEditor(
  editor: TipTapEditor | null | undefined,
  cleanMarkdown: string,
  cursorOffset: number,
): boolean {
  if (!editor || editor.isDestroyed || !editor.isEditable) return false;
  if (cursorOffset < 0 || cursorOffset > cleanMarkdown.length) return false;

  const withSentinel =
    cleanMarkdown.slice(0, cursorOffset) +
    TEMPLATE_CURSOR_SENTINEL +
    cleanMarkdown.slice(cursorOffset);
  const parsedWithSentinel = parseMarkdownToDoc(editor, withSentinel);
  const sentinel = findSentinelInNode(parsedWithSentinel);
  if (!sentinel) return false;

  const { state, view } = editor;
  const safePos = Math.max(0, Math.min(sentinel.pos, state.doc.content.size));
  const tr = state.tr
    .setSelection(TextSelection.near(state.doc.resolve(safePos)))
    .setMeta('addToHistory', false);
  if (sentinel.marks.length > 0) {
    tr.setStoredMarks([...sentinel.marks]);
  }
  view.dispatch(tr.scrollIntoView());
  view.focus();
  return true;
}
