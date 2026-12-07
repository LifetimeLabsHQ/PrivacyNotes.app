/**
 * ABC music notation block (issue #541): a ` ```abc ` (or ` ```abc tab `)
 * fenced code block that the editor renders as interactive sheet music via
 * lazy-loaded `AbcView.tsx` + `abcjs`. Mirrors `DoodleNode.tsx`: a parse rule
 * above the code block's own, keeping `abcjs` completely off the boot path and
 * leaving empty fences untouched as code blocks.
 */
import { lazy, Suspense } from 'react';
import { InputRule, Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { ABC_FENCE, DEFAULT_ABC_SOURCE, abcFenceTicks, formatAbcFenceInfo } from './abcFence';
import type { AbcAttrs } from './AbcView';
import { markNextAbcAutoEdit } from './insertAbc';

// Load `abcjs` and the interactive score view only when a note contains an `abc` block.
const AbcView = lazy(() => import('./AbcView').then((m) => ({ default: m.AbcView })));

function AbcViewLoader(props: NodeViewProps) {
  return (
    <Suspense fallback={<NodeViewWrapper className="pn-abc my-6 min-h-24 rounded-lg border border-divider bg-surface-2/40" />}>
      <AbcView {...props} />
    </Suspense>
  );
}

let pressInAbc = false;

export const AbcNode = Node.create({
  name: 'abcMusic',
  group: 'block',
  atom: true,
  draggable: false,
  selectable: true,

  addAttributes() {
    return {
      code: { default: '' },
      tab: { default: false },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'pre',
        priority: 60,
        getAttrs(dom) {
          const el = dom as HTMLElement;
          const code = el.querySelector('code');
          if (!code) return false;
          const isAbc = [...code.classList].some((c) => c.toLowerCase() === `language-${ABC_FENCE}`);
          if (!isAbc) return false;
          const text = (code.textContent ?? '').trim();
          if (!text) return false;
          return {
            code: text,
            tab: el.hasAttribute('data-abc-tab'),
          };
        },
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    const attrs = node.attrs as AbcAttrs;
    const extra = attrs.tab ? { 'data-abc-tab': '' } : {};
    return ['pre', mergeAttributes(HTMLAttributes, extra), ['code', { class: `language-${ABC_FENCE}` }, attrs.code]];
  },

  addInputRules() {
    const type = this.type;
    return [/^```abc(?:\s+(tab))?[\s\n]$/i, /^~~~abc(?:\s+(tab))?[\s\n]$/i].map(
      (find) =>
        new InputRule({
          find,
          handler: ({ range, match, chain }) => {
            const tab = Boolean(match[1]);
            markNextAbcAutoEdit(DEFAULT_ABC_SOURCE);
            chain()
              .deleteRange(range)
              .insertContent({
                type: type.name,
                attrs: { code: DEFAULT_ABC_SOURCE, tab },
              })
              .run();
          },
        }),
    );
  },

  addNodeView() {
    return ReactNodeViewRenderer(AbcViewLoader as never, {
      stopEvent: ({ event }) => {
        const target = event.target as Element | null;
        const inside = Boolean(target?.closest?.('[data-abc-interactive]'));
        if (event.type === 'mousedown' || event.type === 'touchstart') pressInAbc = inside;
        if (event.type === 'dragstart' && (inside || pressInAbc)) {
          event.preventDefault();
          return true;
        }
        if (/^(dragover|dragenter|dragleave|drop)$/.test(event.type)) return false;
        return inside;
      },
    });
  },

  addStorage() {
    return {
      markdown: {
        serialize(
          state: {
            write: (s: string) => void;
            text: (s: string, escape?: boolean) => void;
            ensureNewLine: () => void;
            closeBlock: (n: unknown) => void;
          },
          node: { attrs: AbcAttrs },
        ) {
          const code = (node.attrs.code ?? '').trim();
          if (!code) return;
          const fence = abcFenceTicks(code);
          const info = formatAbcFenceInfo(Boolean(node.attrs.tab));
          state.write(`${fence}${info}\n`);
          state.text(code, false);
          state.ensureNewLine();
          state.write(fence);
          state.closeBlock(node);
        },
        parse: {
          // Parsed from markdown-it's `pre > code.language-abc` via parseHTML above.
        },
      },
    };
  },
});
