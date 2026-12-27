/**
 * An icon or logo inside a note's text, from the look picker's catalog, stored
 * as `:icon[heart]` or `:logo[github]`. The name alphabet has no character
 * Markdown escapes, so the stored text is what the parse rule reads back.
 */
import { mergeAttributes, Node, type Editor } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { Shapes } from './icons';
import { atomDeleteKeys } from './editorAtomKeys';
import { PathGlyph } from './looks/LookGlyph';
import { emojiChar, useLookPaths } from './looks/lookIconsLoader';
import { shouldFocusEditorOnAction } from './softKeyboard';
import { INLINE_ICON_RE, isInlineIconId, inlineIconId, inlineIconMarkdown } from './editorIconSyntax';

/** Minimal typing for the markdown-it inline state the rule touches. */
interface IconParseState {
  src: string;
  pos: number;
  posMax: number;
  push: (type: string, tag: string, nesting: number) => { content: string };
}

const STORED = new RegExp(INLINE_ICON_RE.source, 'y');

/** `:icon[name]` or `:logo[name]` -> the span parseHTML reads, right after a
 *  word too: an icon inserted after a letter is stored that way. The same
 *  letters typed as text are stored as `:icon\[...]`, because the serializer
 *  escapes a typed `[`, so they stay text. */
function inlineIconRule(state: IconParseState, silent: boolean): boolean {
  if (state.src.charCodeAt(state.pos) !== 0x3a) return false;
  STORED.lastIndex = state.pos;
  const m = STORED.exec(state.src);
  if (!m || STORED.lastIndex > state.posMax) return false;
  const id = inlineIconId(m[1]!, m[2]!);
  if (!isInlineIconId(id)) return false;
  if (!silent) state.push('html_inline', '', 0).content = `<span data-pn-inline-icon="${id}"></span>`;
  state.pos += m[0].length;
  return true;
}

function InlineIconView({ node }: ReactNodeViewProps) {
  const id = String(node.attrs.id ?? '');
  const paths = useLookPaths(id);
  // Inline in the line: the base styles make every svg a block.
  const style = { display: 'inline-block', width: '1.1em', height: '1.1em', verticalAlign: '-0.18em' };
  return (
    <NodeViewWrapper as="span" className="pn-inline-icon" data-pn-inline-icon={id}>
      {paths ? (
        <PathGlyph paths={paths} style={style} />
      ) : (
        <Shapes style={style} className="text-pn-muted" aria-hidden="true" />
      )}
    </NodeViewWrapper>
  );
}

export const InlineIcon = Node.create({
  name: 'inlineIcon',
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes() {
    return { id: { default: '' } };
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-pn-inline-icon]',
        getAttrs: (el) => {
          const id = (el as HTMLElement).getAttribute('data-pn-inline-icon') ?? '';
          return isInlineIconId(id) ? { id } : false;
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const { id, ...rest } = HTMLAttributes;
    return ['span', mergeAttributes(rest, { 'data-pn-inline-icon': id })];
  },

  renderText({ node }) {
    return inlineIconMarkdown(String(node.attrs.id));
  },

  addNodeView() {
    return ReactNodeViewRenderer(InlineIconView);
  },

  addKeyboardShortcuts() {
    return atomDeleteKeys(this.editor, this.type);
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: { write: (s: string) => void }, node: { attrs: { id?: string } }) {
          state.write(inlineIconMarkdown(node.attrs.id ?? ''));
        },
        parse: {
          setup(md: { inline: { ruler: { push: (name: string, fn: typeof inlineIconRule) => void } } }) {
            md.inline.ruler.push('pnInlineIcon', inlineIconRule);
          },
        },
      },
    };
  },
});

/** Put an icon, logo or emoji at the caret with the marks a typed letter there
 *  would take (a text color, bold), so it matches the words around it. An
 *  emoji inserts as plain Unicode text so the Markdown stays portable. */
export function insertInlineIcon(editor: Editor, id: string): void {
  const { storedMarks, selection } = editor.state;
  const marks = (storedMarks ?? selection.$from.marks()).map((m) => m.toJSON());
  const emoji = emojiChar(id);
  const chain = editor.chain();
  const runChain = shouldFocusEditorOnAction(editor.view?.dom) ? chain.focus() : chain;
  if (emoji) {
    runChain.insertContent({ type: 'text', text: emoji, marks }).run();
    return;
  }
  runChain.insertContent({ type: 'inlineIcon', attrs: { id }, marks }).run();
}
