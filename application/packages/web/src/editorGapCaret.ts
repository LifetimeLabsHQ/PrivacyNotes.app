import { TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { GapCursor } from '@tiptap/pm/gapcursor';

/**
 * Put the caret at the block boundary `pos`: a gap cursor where the parent
 * can hold a paragraph there (prosemirror-gapcursor's own check, which is
 * not exported), else a new empty paragraph with the caret in it. False when
 * neither fits.
 */
export function caretAtGap(view: EditorView, pos: number): boolean {
  const { state } = view;
  const $pos = state.doc.resolve(pos);
  const parent = $pos.parent;
  const deflt = parent.contentMatchAt($pos.index()).defaultType;
  if (!parent.isTextblock && parent.type.spec.allowGapCursor !== false && deflt?.isTextblock) {
    view.dispatch(state.tr.setSelection(new GapCursor($pos)).scrollIntoView());
    return true;
  }
  const paragraph = state.schema.nodes.paragraph?.createAndFill();
  if (!paragraph) return false;
  const tr = state.tr.insert(pos, paragraph);
  tr.setSelection(TextSelection.create(tr.doc, pos + 1));
  view.dispatch(tr.scrollIntoView());
  return true;
}
