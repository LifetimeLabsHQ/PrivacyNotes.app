/**
 * One-shot signal so a newly inserted ABC block opens straight into edit mode,
 * and shared helper to insert an ABC block at the caret or around a selection.
 */
import type { Editor as TipTapEditor } from '@tiptap/react';
import { DEFAULT_ABC_SOURCE } from './abcFence';
import { shouldFocusEditorOnAction } from '../softKeyboard';

let pendingEditCode: string | null = null;

/** Mark the next newly mounted ABC view matching `code` to open in edit mode. */
export function markNextAbcAutoEdit(code: string): void {
  pendingEditCode = code;
}

/** Consume the auto-edit signal if it matches `code`. */
export function consumeAbcAutoEdit(code: string): boolean {
  if (pendingEditCode !== null && pendingEditCode === code) {
    pendingEditCode = null;
    return true;
  }
  return false;
}

/** Insert an ABC notation block at the current selection (using selected text if any). */
export function insertAbc(editor: TipTapEditor): void {
  const { from, to, empty } = editor.state.selection;
  const selected = empty ? '' : editor.state.doc.textBetween(from, to, '\n').trim();
  const code = selected || DEFAULT_ABC_SOURCE;
  markNextAbcAutoEdit(code);
  const chain = editor.chain();
  (shouldFocusEditorOnAction(editor.view?.dom) ? chain.focus() : chain)
    .deleteSelection()
    .insertContent({
      type: 'abcMusic',
      attrs: { code, tab: false },
    })
    .run();
}
