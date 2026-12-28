import { TextAlign } from '@tiptap/extension-text-align';
import { getHTMLFromFragment } from '@tiptap/core';
import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { nodeDirection } from './editorDirection';

/**
 * Alignments the toolbar offers, in display order.
 *
 * 'left' is pickable but never STORED: choosing it unsets the attribute rather
 * than setting it, and serializeAlignedBlock ignores it if one arrives from
 * imported HTML anyway. Left is what unstyled text already does, so writing
 * `<p style="text-align: left">` would swap a clean paragraph for an HTML blob
 * in the markdown source and change nothing on screen. The accepted trade is
 * that explicit-left is not a state the toolbar can show as active.
 */
export const ALIGNMENT_VALUES = ['left', 'center', 'right', 'justify'] as const;

/**
 * Selection span (in ProseMirror positions, roughly characters) past which
 * setTextAlign switches to the single-step path below. The stock command
 * dispatches one attr-update step per block; on a select-all over a huge
 * note that bookkeeping dominated - measured 5.5 s for 4,201 blocks where
 * one ReplaceStep over the same blocks dispatches in ~0.95 s (#150).
 */
const BIG_ALIGN_SELECTION_SPAN = 50_000;

export const TextAlignOurLeft = TextAlign.extend({
  addKeyboardShortcuts() {
    // Toggle, never set (upstream only sets): pressing the active
    // alignment's combo again returns the block to the left default, so
    // keyboard-only users can un-align. Mod-Shift-l stays removed - it
    // collides with the app's theme toggle. Decided 2026-08-21 with the
    // hotkey audit; "align left" is these three keys pressed twice.
    return {
      'Mod-Shift-e': () => this.editor.commands.toggleTextAlign('center'),
      'Mod-Shift-r': () => this.editor.commands.toggleTextAlign('right'),
      'Mod-Shift-j': () => this.editor.commands.toggleTextAlign('justify'),
    };
  },
  addCommands() {
    return {
      ...this.parent?.(),
      setTextAlign: (alignment: string) => ({ state, dispatch, commands }: any) => {
        if (!this.options.alignments.includes(alignment)) return false;
        const { from, to } = state.selection;
        // A missing heading returns false even when a paragraph can align.
        // Try every type before checking for any success.
        if (to - from < BIG_ALIGN_SELECTION_SPAN) {
          return this.options.types
            .map((type: string) => commands.updateAttributes(type, { textAlign: alignment }))
            .some(Boolean);
        }
        // Huge selections: rebuild the covered blocks in ONE pass and
        // dispatch a single ReplaceStep. Untouched nodes are returned by
        // identity, so ProseMirror's view diff reuses their DOM instead of
        // redrawing them; overlap semantics mirror nodesBetween (any node
        // intersecting [from, to] of an aligned type gets the attr).
        if (dispatch) {
          const types = new Set<string>(this.options.types);
          const rebuild = (node: ProseMirrorNode, pos: number): ProseMirrorNode => {
            if (node.isText) return node;
            const overlaps = pos + node.nodeSize > from && pos < to;
            if (!overlaps) return node;
            let changed = false;
            const children: ProseMirrorNode[] = [];
            let childPos = pos + 1;
            node.content.forEach((child) => {
              const next = rebuild(child, childPos);
              if (next !== child) changed = true;
              children.push(next);
              childPos += child.nodeSize;
            });
            const aligns = types.has(node.type.name) && node.attrs['textAlign'] !== alignment;
            if (!aligns && !changed) return node;
            const attrs = aligns ? { ...node.attrs, textAlign: alignment } : node.attrs;
            return node.type.create(attrs, changed ? Fragment.from(children) : node.content, node.marks);
          };
          const replacement: ProseMirrorNode[] = [];
          state.doc.forEach((node: ProseMirrorNode, offset: number) => {
            replacement.push(rebuild(node, offset));
          });
          const bookmark = state.selection.getBookmark();
          const tr = state.tr.replaceWith(0, state.doc.content.size, replacement);
          // Attr-only changes keep every size, so the original offsets are
          // still valid in the new doc.
          tr.setSelection(bookmark.resolve(tr.doc));
          dispatch(tr);
        }
        return true;
      },
    };
  },
});

export function keepInnerRuns(child: ProseMirrorNode, text: string): ProseMirrorNode {
  const kept = child.marks.some((m) => m.type.spec.code)
    ? text
    : text.replace(/[ \u00a0]{2,}/g, (run) => ' ' + '\u00a0'.repeat(run.length - 1));
  return child.type.schema.text(kept, child.marks);
}

/**
 * Serialize a block as raw HTML when alignment or inline formatting requires it.
 *
 * Alignment has no markdown representation, and the trick our colored text
 * uses does not transfer: a `<span style>` is INLINE html, which markdown-it
 * passes through while still parsing the markdown around it, but a `<p style>`
 * is a BLOCK html token, and markdown-it stops parsing markdown inside one. So
 * emitting `<p style="text-align: center">**bold**</p>` would round-trip the
 * alignment and lose the bold.
 *
 * Rendering the whole node to HTML instead keeps both: marks come back as
 * `<strong>`/`<a>` tags that the DOM parser reads on load, and TextAlign's own
 * parseHTML picks the alignment back off `element.style.textAlign`. This is
 * the same escape hatch serializeTableToMarkdown already takes for tables that
 * cannot be expressed as a pipe table - the cost is that an aligned block
 * shows as HTML in the markdown source view, which is honest about what it is.
 *
 * An HTML block runs on to the next blank line, so a block after it always
 * gets one. A tight list item writes none between its paragraph and a nested
 * list, and the child line `  - Child` was read back as text inside the `<p>`.
 */
export function serializeAlignedBlock(state: any, node: ProseMirrorNode, parent?: any, index?: number, asHtml = false): boolean {
  const align = node.attrs?.textAlign;
  const rtl = nodeDirection(node) === 'rtl';
  if (!asHtml && !isStoredAlignment(align, rtl)) return false;
  const children: ProseMirrorNode[] = [];
  let lineStart = true;
  node.forEach((child) => {
    if (!child.isText || child.marks.some((mark) => mark.type.spec.code)) children.push(child);
    else {
      const text = child.text!;
      const leading = lineStart ? /^[ \u00a0]+/.exec(text)?.[0].length ?? 0 : 0;
      const rest = text.slice(leading);
      const kept = '\u00a0'.repeat(leading) + (rest ? keepInnerRuns(child, rest).text : '');
      children.push(child.type.schema.text(kept, child.marks));
    }
    lineStart = child.type.name === 'hardBreak';
  });
  const html = getHTMLFromFragment(Fragment.from(node.copy(Fragment.fromArray(children))), node.type.schema);
  state.write(html);
  state.closeBlock(node);
  if (parent && index !== undefined && index + 1 < parent.childCount) state.flushClose(2);
  return true;
}

/** An alignment that has to be written out: LTR defaults to left, RTL defaults to right. */
export function isStoredAlignment(align: unknown, rtl = false): boolean {
  if (typeof align !== 'string' || align === '') return false;
  return rtl ? align !== 'right' : align !== 'left';
}
