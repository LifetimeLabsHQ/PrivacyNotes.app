import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { changedRanges } from './changedRanges';

/**
 * Syntax colors for code blocks, redone only for the blocks a change touches:
 * `@tiptap/extension-code-block-lowlight`'s own plugin re-highlights every block
 * per key with the caret in one, which swamps a note with hundreds of fences.
 * Same colors as it.
 */

type HastNode = { type: string; value?: string; children?: HastNode[]; properties?: { className?: string[] } };
type HastRoot = { children: HastNode[] };
export type Lowlight = {
  highlight(language: string, value: string): HastRoot;
  highlightAuto(value: string): HastRoot;
  listLanguages(): string[];
  registered?(aliasOrLanguage: string): boolean;
};

function leaves(nodes: HastNode[], classes: string[] = []): { text: string; classes: string[] }[] {
  return nodes.flatMap((node) => {
    const own = [...classes, ...(node.properties?.className ?? [])];
    return node.children ? leaves(node.children, own) : [{ text: node.value ?? '', classes: own }];
  });
}

function blockDecorations(node: ProseMirrorNode, pos: number, lowlight: Lowlight, defaultLanguage: string | null): Decoration[] {
  const language = (node.attrs['language'] as string | null) || defaultLanguage;
  const known = !!language && (lowlight.listLanguages().includes(language) || !!lowlight.registered?.(language));
  const tree = known ? lowlight.highlight(language, node.textContent) : lowlight.highlightAuto(node.textContent);
  const out: Decoration[] = [];
  let from = pos + 1;
  for (const leaf of leaves(tree.children)) {
    const to = from + leaf.text.length;
    if (leaf.classes.length) out.push(Decoration.inline(from, to, { class: leaf.classes.join(' ') }));
    from = to;
  }
  return out;
}

export function codeHighlightPlugin(name: string, lowlight: Lowlight, defaultLanguage: string | null): Plugin {
  const blocksIn = (doc: ProseMirrorNode, from: number, to: number, found: Map<number, ProseMirrorNode>) => {
    doc.nodesBetween(Math.max(0, from - 1), Math.min(doc.content.size, to + 1), (node, pos) => {
      if (node.type.name !== name) return true;
      found.set(pos, node);
      return false;
    });
  };
  const all = (doc: ProseMirrorNode) => {
    const decos: Decoration[] = [];
    doc.descendants((node, pos) => {
      if (node.type.name !== name) return true;
      decos.push(...blockDecorations(node, pos, lowlight, defaultLanguage));
      return false;
    });
    return DecorationSet.create(doc, decos);
  };
  const key = new PluginKey<DecorationSet>('codeHighlight');
  return new Plugin<DecorationSet>({
    key,
    state: {
      init: (_config, { doc }) => all(doc),
      apply: (tr, set) => {
        if (!tr.docChanged) return set;
        // A code block holds no marks.
        const ranges = changedRanges(tr, { marks: false });
        if (!ranges) return all(tr.doc);
        const touched = new Map<number, ProseMirrorNode>();
        for (const [from, to] of ranges) blocksIn(tr.doc, from, to, touched);
        let next = set.map(tr.mapping, tr.doc);
        for (const [pos, node] of touched) {
          next = next.remove(next.find(pos, pos + node.nodeSize));
          next = next.add(tr.doc, blockDecorations(node, pos, lowlight, defaultLanguage));
        }
        return next;
      },
    },
    props: { decorations: (state) => key.getState(state) },
  });
}
