import { Markdown } from 'tiptap-markdown';
import type { Fragment, Node as ProseMirrorNode } from '@tiptap/pm/model';

/**
 * One top-level block at a time: the serializer re-reads all of `state.out` per
 * block, so a save cost the note's length squared. Past `MOVE_AT`, text moves
 * out after each block, all but its last `KEEP` characters (all a rule reads
 * back across a boundary); same output.
 */
const MOVE_AT = 32 * 1024;
const KEEP = 64;

type Content = ProseMirrorNode | Fragment;
type SerializerState = {
  out: string;
  inlines: unknown[];
  render(node: ProseMirrorNode, parent: Content, index: number): void;
};
type StateClass = new (nodes: unknown, marks: unknown, options: { hardBreakNodeName: string }) => SerializerState;
type Serialize = (this: MarkdownSerializer, content: Content) => string;
type MarkdownSerializer = { nodes: unknown; marks: unknown; serialize(content: Content): string };

let stateClass: StateClass | null = null;

/** tiptap-markdown keeps its state class to itself; a serialize whose one
 * rule only looks at the state it is handed gives it up. */
function stateClassOf(original: Serialize, serializer: MarkdownSerializer): StateClass {
  if (stateClass) return stateClass;
  const rules = { probe: (state: SerializerState) => { stateClass = state.constructor as StateClass; } };
  const probe = Object.create(serializer, { nodes: { value: rules }, marks: { value: {} } }) as MarkdownSerializer;
  const stub = { forEach: (f: (node: unknown, offset: number, index: number) => void) => f({ type: { name: 'probe' } }, 0, 0) };
  original.call(probe, stub as unknown as Content);
  if (!stateClass) throw new Error('tiptap-markdown serializer state not found');
  return stateClass;
}

/** Swaps one serializer's `serialize` for the block-by-block one. */
function writeMarkdownByBlock(serializer: MarkdownSerializer): void {
  const original = serializer.serialize as Serialize;
  serializer.serialize = function (this: MarkdownSerializer, content: Content): string {
    const State = stateClassOf(original, this);
    // As tiptap-markdown's own serialize: `hardBreak` is TipTap's node name.
    const state = new State(this.nodes, this.marks, { hardBreakNodeName: 'hardBreak' });
    const written: string[] = [];
    content.forEach((node, _offset, index) => {
      state.render(node, content, index);
      // An open bold or italic holds offsets into `out`; never move under it.
      if (state.out.length > MOVE_AT && state.inlines.length === 0) {
        written.push(state.out.slice(0, -KEEP));
        state.out = state.out.slice(-KEEP);
      }
    });
    return written.join('') + state.out;
  };
}

/** tiptap-markdown's `Markdown` with the block-by-block serializer. */
export const MarkdownByBlock = Markdown.extend({
  onBeforeCreate(event) {
    this.parent?.(event);
    writeMarkdownByBlock((this.editor.storage as unknown as { markdown: { serializer: MarkdownSerializer } }).markdown.serializer);
  },
});
