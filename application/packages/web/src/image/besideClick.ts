import { NodeSelection, Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { caretAtGap } from '../editorGapCaret';

// The parts of a picture's row that belong to the picture: the photo frame
// with its handles, the caption, the cover banner, and any button (a retry
// in a load Callout). A click anywhere else in the full-width row is beside
// the picture.
const PICTURE_PARTS = '.pn-image-frame, [data-caption-shell], .pn-cover, button, a, input, textarea';

// Targets that own their own click when another node is selected (uneditable
// node views, links, controls, dividers).
const NON_TEXT_TARGETS = '[contenteditable="false"], .pn-image-node, a, button, input, textarea, select, label, hr';

/**
 * Click fixes around pictures and selected nodes: a beside-click puts the caret
 * after a narrow picture (#1256), and a click into editable text outside a
 * NodeSelection moves the caret there even when Chrome skips selectionchange
 * across a column or table boundary (3 doc tokens, past ProseMirror's 2, #1257).
 */
export function besideClickPlugin(): Plugin {
  return new Plugin({
    key: new PluginKey('imageBesideClick'),
    props: {
      handleClickOn(view: EditorView, _pos: number, node: PMNode, nodePos: number, event: MouseEvent, direct: boolean) {
        if (!direct || node.type.name !== 'image' || !view.editable) return false;
        const target = event.target instanceof Element ? event.target : null;
        if (!target || target.closest(PICTURE_PARTS)) return false;
        const after = nodePos + node.nodeSize;
        // Text right after the picture takes the caret; else the gap below it.
        const text = TextSelection.findFrom(view.state.doc.resolve(after), 1, true);
        if (text && text.from === after + 1) {
          view.dispatch(view.state.tr.setSelection(text).scrollIntoView());
          return true;
        }
        return caretAtGap(view, after);
      },
      handleClick(view: EditorView, pos: number, event: MouseEvent) {
        if (!view.editable || event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) {
          return false;
        }
        const sel = view.state.selection;
        if (!(sel instanceof NodeSelection) || sel.visible) return false;
        if (pos >= sel.from && pos <= sel.to) return false;
        const target = event.target instanceof Element ? event.target : null;
        if (!target || target.closest(NON_TEXT_TARGETS)) return false;
        const $pos = view.state.doc.resolve(pos);
        const nodeAt = view.state.doc.nodeAt(pos);
        if (nodeAt?.isAtom && NodeSelection.isSelectable(nodeAt) && !$pos.parent.inlineContent) return false;
        const bias = !$pos.parent.inlineContent && $pos.parentOffset === $pos.parent.content.size ? -1 : 1;
        const next = Selection.near($pos, bias);
        if (next.eq(sel)) return false;
        if (!view.hasFocus()) view.focus();
        view.dispatch(view.state.tr.setSelection(next).setMeta('pointer', true));
        return true;
      },
    },
  });
}
