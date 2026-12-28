/**
 * TipTap block node for Obsidian-style callouts (`> [!warning]+ Heads up`).
 * We always write `+`/`-`; the keyword and the
 * `|meta` save back as the file wrote them. A markdown-it block rule parses
 * them, so load, import, AND paste all go through it.
 */

import { useEffect, useState } from 'react';
import { Node, mergeAttributes, InputRule, type Editor } from '@tiptap/core';
import { ReactNodeViewRenderer, NodeViewWrapper, NodeViewContent, type NodeViewProps } from '@tiptap/react';
import { Fragment, Slice, type Node as ProseMirrorNode, type NodeType } from '@tiptap/pm/model';
import { Plugin, PluginKey, Selection, TextSelection, type EditorState } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { nodeDirection } from './editorDirection';
import { caretAtGap } from './editorGapCaret';
import { useTranslation } from 'react-i18next';
import { CaretDown, CaretRight } from './icons';
import { CALLOUT_BY_TYPE, canonicalCalloutType, type CalloutType } from './calloutTypes';
import { shouldFocusEditorOnAction } from './softKeyboard';
import { calloutAccent, calloutColorOf, isCompletedFoldCallout } from './calloutKeywords';
import type { LookColor } from './itemStyles';
import { renderInlineWithBadges } from './editorTextNodes';
import { KanbanBoardView, KanbanColumnView, type KanbanOptions } from './KanbanBoard';
import { BlockGrip } from './BlockGrip';
import { isBoard, isColumn, leadIconOf, setLeadIcon, kanbanNormalizePlugin } from './kanban';
import { canInsertColumns, insertColumnsInTr } from './columns';
import { formatColumnBorder, parseColumnBorder, parseColumnWidth } from './columnBorders';
import { calloutSuggestion } from './CalloutSuggestion';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    callout: {
      /** Insert a fresh callout of the given type (or change the current one). */
      insertCallout: (type?: CalloutType) => ReturnType;
      /** Change the type of the callout the selection is inside. */
      setCalloutType: (type: CalloutType) => ReturnType;
      /** Remove the callout the selection is inside, keeping its content as plain blocks. */
      removeCallout: () => ReturnType;
    };
  }
}

/* ------------------------------------------------------------------ */
/* Leading-node escape                                                */
/* ------------------------------------------------------------------ */

/**
 * Place a gap cursor just before a callout, even when it is the first node in
 * the document; insert an empty paragraph only if a gap cursor is not valid there.
 * `requireStart` limits ArrowLeft to the very start of the title; ArrowUp fires
 * from anywhere on the title's top visual line.
 */
function escapeAboveCallout(state: EditorState, view: EditorView, requireStart: boolean, horizontalDir?: 'left' | 'right'): boolean {
  const sel = state.selection;
  if (!sel.empty) return false;
  const $from = sel.$from;
  if ($from.parent.type.name !== 'calloutTitle') return false;
  if (horizontalDir) {
    const dir = nodeDirection($from.parent) ?? (getComputedStyle(view.dom).direction === 'rtl' ? 'rtl' : 'ltr');
    const isStartArrow = dir === 'rtl' ? horizontalDir === 'right' : horizontalDir === 'left';
    if (!isStartArrow) return false;
  }
  if (requireStart ? $from.parentOffset !== 0 : !view.endOfTextblock('up')) return false;
  const calloutDepth = $from.depth - 1;
  const callout = $from.node(calloutDepth);
  if (!callout || callout.type.name !== 'callout') return false;
  const before = $from.before(calloutDepth);
  const nodeBefore = state.doc.resolve(before).nodeBefore;
  // If a normal typeable block sits above, let the default arrow move into it.
  if (nodeBefore && nodeBefore.isTextblock) return false;
  return caretAtGap(view, before);
}

/** An empty paragraph, or one holding only the no-break space a saved blank line reloads as. */
function isBlankParagraph(node: ProseMirrorNode): boolean {
  if (node.type.name !== 'paragraph') return false;
  let blank = true;
  node.content.forEach((child) => {
    if (!child.isText || child.text!.replace(/ /g, '').length !== 0) blank = false;
  });
  return blank;
}

const SELECTION_TITLE_MAX = 80;

/**
 * A selection that becomes a callout gives its first line to the title and the
 * rest to the body, when the first line is a heading or at most
 * SELECTION_TITLE_MAX characters, with more after it. Else all of it is the body.
 */
function splitSelectionTitle(slice: Slice, titleType: NodeType): { title: Fragment; body: Slice } | null {
  let content = slice.content;
  while (content.childCount > 1 && isBlankParagraph(content.firstChild!)) content = content.cut(content.firstChild!.nodeSize);
  const first = content.firstChild;
  if (!first || (first.type.name !== 'paragraph' && first.type.name !== 'heading')) return null;
  let breakAt = -1;
  first.forEach((child, offset) => {
    if (breakAt < 0 && child.type.name === 'hardBreak') breakAt = offset;
  });
  const title = breakAt < 0 ? first.content : first.content.cut(0, breakAt);
  if (title.size === 0 || !titleType.validContent(title)) return null;
  if (first.type.name !== 'heading' && [...title.textBetween(0, title.size, ' ', ' ')].length > SELECTION_TITLE_MAX) return null;
  let rest = content.cut(first.nodeSize);
  if (breakAt >= 0 && breakAt + 1 < first.content.size) {
    rest = rest.addToStart(first.copy(first.content.cut(breakAt + 1)));
  }
  if (rest.size === 0) return null;
  // Cut from the front only, so the slice's open end still describes its tail.
  return { title, body: new Slice(rest, 0, slice.openEnd) };
}

/**
 * Enter on a blank last line of a callout or a quote. The box ends on the third
 * Enter, the code block rule, so one blank line between paragraphs stays inside.
 * The box always keeps one body block. Everything else falls through to the default
 * Enter. Enter leaves a callout or a quote on the third press.
 */
function enterAtEndOfBox(state: EditorState, view: EditorView): boolean {
  const { $from, empty } = state.selection;
  if (!empty || !isBlankParagraph($from.parent)) return false;
  const boxDepth = $from.depth - 1;
  if (boxDepth < 0) return false;
  const box = $from.node(boxDepth);
  if (box.type.name !== 'callout' && box.type.name !== 'blockquote') return false;
  const index = $from.index(boxDepth);
  if (index !== box.childCount - 1) return false;
  const firstBody = box.type.name === 'callout' ? 1 : 0;
  const paragraph = state.schema.nodes.paragraph;
  if (!paragraph) return false;
  const lineStart = $from.before();
  const prev = index > firstBody ? box.child(index - 1) : null;
  // A column ends into the text after its board, never between columns.
  const exitDepth = isColumn(box) && boxDepth > 0 && isBoard($from.node(boxDepth - 1)) ? boxDepth - 1 : boxDepth;
  const tr = state.tr;
  if (!prev || !isBlankParagraph(prev)) {
    tr.insert($from.after(), paragraph.create());
    tr.setSelection(TextSelection.create(tr.doc, $from.after() + 1));
  } else {
    const removeFrom = index - 1 > firstBody ? lineStart - prev.nodeSize : lineStart;
    tr.delete(removeFrom, $from.end(boxDepth));
    const after = tr.mapping.map($from.after(exitDepth));
    tr.insert(after, paragraph.create());
    tr.setSelection(TextSelection.create(tr.doc, after + 1));
  }
  view.dispatch(tr.scrollIntoView());
  return true;
}

/* ------------------------------------------------------------------ */
/* Node view                                                          */
/* ------------------------------------------------------------------ */

function CalloutView(props: NodeViewProps) {
  const { node, editor, getPos } = props;
  const { t } = useTranslation('editor');
  // Tracked across `setEditable`, as map and file blocks do: a read-only or
  // full-screen fold toggles on screen only and leaves `node.attrs.folded`
  // untouched so leaving read-only cannot overwrite the saved fold marker.
  const [editable, setEditable] = useState(editor.isEditable);
  const [viewFold, setViewFold] = useState<{ base: boolean; folded: boolean } | null>(null);
  useEffect(() => {
    const sync = () => {
      setEditable(editor.isEditable);
      if (editor.isEditable) setViewFold(null);
    };
    sync();
    editor.on('update', sync);
    return () => { editor.off('update', sync); };
  }, [editor]);
  const type = node.attrs.type as CalloutType;
  if (type === 'kanban' || type === 'matrix') return <KanbanBoardView {...props} />;
  if (type === 'column') return <KanbanColumnView {...props} />;
  const nodeFolded = node.attrs.folded as boolean;
  const folded = !editor.isEditable && viewFold?.base === nodeFolded ? viewFold.folded : nodeFolded;
  const def = CALLOUT_BY_TYPE[type] ?? CALLOUT_BY_TYPE.info;
  const Icon = def.icon;
  // Plain types keep their caret even when the title has a custom color.
  const isPlain = !def.color;
  const { color, rgb } = calloutColorOf(type, node.attrs.meta);
  const accent = !color
    ? { ['--cs' as string]: 'rgb(var(--pn-text))', ['--cc' as string]: 'var(--pn-text)' }
    : { ['--cc' as string]: rgb, ['--cs' as string]: color };
  const caret = folded ? <CaretRight weight="bold" /> : <CaretDown weight="bold" />;

  // Show the type name as a placeholder while the title is empty (Obsidian
  // shows the type as the default title). The title is the first child.
  const titleEmpty =
    node.firstChild?.type.name === 'calloutTitle' && node.firstChild.content.size === 0;
  const isCompletedFold = isCompletedFoldCallout(type, node.attrs.meta);
  let completedCount = 0;
  if (isCompletedFold) {
    node.forEach((child) => {
      if (child.type.name === 'taskList') completedCount += child.childCount;
    });
  }
  const label = isCompletedFold
    ? completedCount > 0
      ? `${t('completedTasks.title')} (${completedCount})`
      : t('completedTasks.title')
    : t(`callout.types.${type}`);
  const wrapperStyle = isCompletedFold && completedCount > 0 && !titleEmpty
    ? { ...accent, ['--pn-completed-count' as string]: `" (${completedCount})"` }
    : accent;

  return (
    <NodeViewWrapper
      as="div"
      className={`pn-callout pn-callout-${type}${isCompletedFold ? ' pn-callout-completed' : ''}${folded ? ' pn-callout-folded' : ''}`}
      data-callout=""
      data-type={type}
      style={wrapperStyle as React.CSSProperties}
    >
      <button
        type="button"
        className="pn-callout-toggle"
        contentEditable={false}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (!editor.isEditable) {
            setViewFold({ base: nodeFolded, folded: !folded });
            return;
          }
          setViewFold(null);
          const pos = getPos();
          if (pos === undefined) return;
          const { tr, selection } = editor.state;
          tr.setNodeAttribute(pos, 'folded', !folded);
          const titleEnd = pos + node.firstChild!.nodeSize;
          if (!folded && [selection.head, selection.anchor].some((p) => p > titleEnd && p < pos + node.nodeSize)) {
            tr.setSelection(TextSelection.create(tr.doc, titleEnd));
          }
          editor.view.dispatch(tr);
        }}
        aria-label={folded ? t('callout.expand') : t('callout.collapse')}
        aria-expanded={!folded}
      >
        {isPlain || leadIconOf(node) ? (
          caret
        ) : (
          <>
            <span className="pn-callout-type-icon"><Icon weight="bold" /></span>
            <span className="pn-callout-caret">{folded ? <CaretRight weight="bold" /> : <CaretDown weight="bold" />}</span>
          </>
        )}
      </button>
      {titleEmpty && (
        <span className="pn-callout-placeholder" contentEditable={false} aria-hidden="true">
          {label}
        </span>
      )}
      {editable && <BlockGrip editor={editor} getPos={getPos} className="pn-callout-grip" />}
      <NodeViewContent className="pn-callout-content" />
    </NodeViewWrapper>
  );
}

/* ------------------------------------------------------------------ */
/* markdown-it block rule: > [!type] ... -> callout HTML               */
/* ------------------------------------------------------------------ */

// Loose typing for the slice of markdown-it's block state we touch.
interface MdBlockState {
  src: string;
  bMarks: number[];
  eMarks: number[];
  tShift: number[];
  sCount: number[];
  blkIndent: number;
  line: number;
  env: unknown;
  tokens: unknown[];
  md: {
    block: { parse: (src: string, md: unknown, env: unknown, out: unknown[]) => void };
  };
  push: (type: string, tag: string, nesting: number) => {
    attrs: [string, string][] | null;
    map: number[] | null;
    content: string;
    children: unknown[] | null;
    block: boolean;
  };
}

/** A keyword read back from HTML: the same shape the block rule accepts. */
function validKeyword(raw: string | null): string | null {
  return raw && /^[\w-]+$/.test(raw) ? raw : null;
}

function calloutBlockRule(state: MdBlockState, startLine: number, endLine: number, silent: boolean): boolean {
  // Not while inside indented code.
  if (state.sCount[startLine]! - state.blkIndent >= 4) return false;

  const start = state.bMarks[startLine]! + state.tShift[startLine]!;
  const max = state.eMarks[startLine]!;
  if (state.src.charCodeAt(start) !== 0x3e /* > */) return false;

  const firstLine = state.src.slice(start, max);
  const m = firstLine.match(/^>\s?\[!([\w-]+)(?:\|([\w-]+))?\]([+-]?)\s?(.*)$/);
  if (!m) return false;
  if (silent) return true;

  // Consume consecutive blockquote lines (every callout line is `>`-prefixed
  // in both Obsidian and our serializer). A non-`>` line ends the callout.
  let nextLine = startLine + 1;
  const bodyLines: string[] = [];
  for (; nextLine < endLine; nextLine++) {
    const pos = state.bMarks[nextLine]! + state.tShift[nextLine]!;
    if (state.src.charCodeAt(pos) !== 0x3e /* > */) break;
    const text = state.src.slice(pos, state.eMarks[nextLine]!);
    bodyLines.push(text.replace(/^>\s?/, ''));
  }

  const rawType = m[1]!.trim().toLowerCase();
  const meta = m[2] ?? null;
  const folded = m[3] === '-';
  const title = m[4] ?? '';

  // Side-by-side borderless columns: parsed as dedicated columnsBlock /
  // columnsCol nodes so there is no phantom calloutTitle for the caret to enter.
  if (rawType === 'columns' || rawType === 'col') {
    const isWrap = rawType === 'columns';
    if (isWrap && title.trim()) {
      state.push('paragraph_open', 'p', 1);
      const inline = state.push('inline', '', 0);
      inline.content = title;
      inline.children = [];
      state.push('paragraph_close', 'p', -1);
    }
    const open = state.push(isWrap ? 'columns_open' : 'columns_col_open', 'div', 1);
    open.block = true;
    open.map = [startLine, nextLine];
    const width = isWrap ? null : parseColumnWidth(meta);
    const borderMeta = isWrap ? formatColumnBorder(parseColumnBorder(meta)) : null;
    open.attrs = isWrap
      ? [['data-columns', ''], ...(borderMeta ? [['data-border', borderMeta] as [string, string]] : []), ['class', 'pn-columns']]
      : [['data-columns-col', ''], ...(width ? [['data-width', String(width)] as [string, string]] : []), ['class', 'pn-columns-col']];
    const allLines = isWrap ? bodyLines : title.trim() !== '' ? [title, ...bodyLines] : bodyLines;
    const bodyStr = allLines.join('\n');
    if (bodyStr.trim() !== '') {
      state.md.block.parse(bodyStr, state.md, state.env, state.tokens);
    }
    state.push(isWrap ? 'columns_close' : 'columns_col_close', 'div', -1);
    state.line = nextLine;
    return true;
  }

  const type = canonicalCalloutType(m[1]!);

  const open = state.push('callout_open', 'div', 1);
  open.block = true;
  open.map = [startLine, nextLine];
  open.attrs = [
    ['data-callout', ''],
    ['data-type', type],
    // Only a keyword that differs from the type name is worth keeping.
    ...(m[1] === type ? [] : [['data-keyword', m[1]!] as [string, string]]),
    ...(meta ? [['data-meta', meta] as [string, string]] : []),
    ['data-folded', String(folded)],
    ['class', 'pn-callout'],
  ];

  const titleOpen = state.push('callout_title_open', 'div', 1);
  titleOpen.attrs = [['data-callout-title', '']];
  const inline = state.push('inline', '', 0);
  inline.content = title;
  inline.map = [startLine, startLine + 1];
  inline.children = [];
  state.push('callout_title_close', 'div', -1);

  const bodyStr = bodyLines.join('\n');
  if (bodyStr.trim() !== '') {
    // Re-tokenize the de-prefixed body as normal markdown. Nested callouts
    // (`> > [!x]`) fall out for free since this same rule runs on the body.
    state.md.block.parse(bodyStr, state.md, state.env, state.tokens);
  }

  state.push('callout_close', 'div', -1);

  state.line = nextLine;
  return true;
}

interface MdInstance {
  block: { ruler: { before: (ref: string, name: string, fn: typeof calloutBlockRule) => void } };
  renderer: { rules: Record<string, (tokens: { attrGet: (n: string) => string | null }[], idx: number) => string> };
}

function registerCalloutMarkdown(md: MdInstance) {
  md.block.ruler.before('blockquote', 'pn_callout', calloutBlockRule);
  md.renderer.rules.callout_open = (tokens, idx) => {
    const type = tokens[idx]!.attrGet('data-type') || 'info';
    const folded = tokens[idx]!.attrGet('data-folded') || 'false';
    // The keyword matched [\w-]+ in the block rule, so it is safe in an attribute.
    const keyword = tokens[idx]!.attrGet('data-keyword');
    const kw = keyword ? ` data-keyword="${keyword}"` : '';
    // The metadata matched [\w-]+ in the block rule too.
    const meta = tokens[idx]!.attrGet('data-meta');
    const mt = meta ? ` data-meta="${meta}"` : '';
    return `<div data-callout data-type="${type}"${kw}${mt} data-folded="${folded}" class="pn-callout">`;
  };
  md.renderer.rules.callout_close = () => '</div>';
  md.renderer.rules.callout_title_open = () => '<div data-callout-title>';
  md.renderer.rules.callout_title_close = () => '</div>';
  md.renderer.rules.columns_open = (tokens, idx) => {
    const border = tokens[idx]!.attrGet('data-border');
    return `<div data-columns${border ? ` data-border="${border}"` : ''} class="pn-columns">`;
  };
  md.renderer.rules.columns_close = () => '</div>';
  md.renderer.rules.columns_col_open = (tokens, idx) => {
    const width = tokens[idx]!.attrGet('data-width');
    return `<div data-columns-col${width ? ` data-width="${width}"` : ''} class="pn-columns-col">`;
  };
  md.renderer.rules.columns_col_close = () => '</div>';
}

/* ------------------------------------------------------------------ */
/* Callout title node                                                 */
/* ------------------------------------------------------------------ */

export const CalloutTitle = Node.create({
  name: 'calloutTitle',
  content: 'inline*',
  defining: true,
  selectable: false,

  parseHTML() {
    return [{ tag: 'div[data-callout-title]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-callout-title': '', class: 'pn-callout-title' }), 0];
  },

  addStorage() {
    return {
      markdown: {
        // Never reached in the normal path (the callout serializer renders the
        // title inline). Defensive: render inline if invoked standalone.
        serialize(state: { renderInline: (n: unknown) => void }, node: unknown) {
          state.renderInline(node);
        },
        parse: {},
      },
    };
  },
});

/* ------------------------------------------------------------------ */
/* Callout node                                                       */
/* ------------------------------------------------------------------ */

// A join at either edge would edit hidden text before the reader can see it.
function revealBeforeJoin(view: EditorView, backward: boolean): boolean {
  const { state } = view;
  const { $head, empty } = state.selection;
  if (!view.editable || !empty || !$head.parent.isTextblock) return false;
  if ($head.parentOffset !== (backward ? 0 : $head.parent.content.size)) return false;
  let pos: number;
  if ($head.parent.type.name === 'calloutTitle' && $head.depth > 1) {
    pos = $head.before($head.depth - 1);
  } else {
    if (!backward) return false;
    const before = $head.before();
    const prev = state.doc.resolve(before).nodeBefore;
    if (!prev) return false;
    pos = before - prev.nodeSize;
  }
  const box = state.doc.nodeAt(pos);
  if (box?.type.name !== 'callout' || !box.attrs.folded || isBoard(box) || isColumn(box)) return false;
  view.dispatch(state.tr.setNodeAttribute(pos, 'folded', false));
  return true;
}

export const Callout = Node.create<KanbanOptions>({
  name: 'callout',
  group: 'block',
  content: 'calloutTitle block+',
  defining: true,

  addOptions() {
    return {
      kanbanUnlocked: () => false,
      onUpgrade: () => {},
    };
  },

  addAttributes() {
    return {
      type: {
        default: 'info',
        parseHTML: (el) => canonicalCalloutType(el.getAttribute('data-type') || 'info'),
        renderHTML: (attrs) => ({ 'data-type': attrs.type }),
      },
      folded: {
        default: false,
        parseHTML: (el) => el.getAttribute('data-folded') === 'true',
        renderHTML: (attrs) => ({ 'data-folded': attrs.folded ? 'true' : 'false' }),
      },
      keyword: {
        default: null,
        parseHTML: (el) => {
          const keyword = validKeyword(el.getAttribute('data-keyword'));
          return keyword === canonicalCalloutType(el.getAttribute('data-type') || 'info') ? null : keyword;
        },
        renderHTML: (attrs) => (attrs.keyword ? { 'data-keyword': attrs.keyword } : {}),
      },
      meta: {
        default: null,
        parseHTML: (el) => validKeyword(el.getAttribute('data-meta')),
        renderHTML: (attrs) => (attrs.meta ? { 'data-meta': attrs.meta } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-callout]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-callout': '', class: 'pn-callout' }), 0];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalloutView as never, {
      // On Android, React mounting this node view's contentEditable DOM is a
      // foreign mutation that readDOMChange takes for Enter: the split
      // re-renders the view and the document grows forever. Only consulted for
      // the wrapper and the content container; the title and body text has
      // its own descs, so real edits (and IME input) are still read.
      // Any future React node view with editable content needs this too.
      ignoreMutation: ({ mutation }) => mutation.type !== 'selection',
    });
  },

  addCommands() {
    return {
      insertCallout:
        (type: CalloutType = 'info') =>
        ({ state, dispatch, tr }) => {
          const { schema } = state;
          const titleType = schema.nodes.calloutTitle;
          const paragraph = schema.nodes.paragraph;
          if (!titleType || !paragraph) return false;
          // Selected text goes into the callout instead of being thrown away -
          // dropping an EMPTY box over the selection would read as data loss.
          // A first line that looks like a title becomes the title.
          // Grabbed from `state` because the transaction below deletes the
          // selection before we can use it.
          const selected = state.selection.empty ? null : unwrapUntitledCallout(state.selection.content());
          const split = selected ? splitSelectionTitle(selected, titleType) : null;
          const wrapped = split ? split.body : selected;
          const title = split ? titleType.create(null, split.title) : titleType.createAndFill();
          const body = paragraph.createAndFill();
          if (!title || !body) return false;
          const callout = this.type.create({ type, folded: false }, [title, body]);
          const replaceSelected = !state.selection.empty;
          if (dispatch) {
            const from = tr.selection.from;
            if (replaceSelected) {
              // replaceRange, not replaceSelectionWith: a selection that
              // covers a whole block leaves that block behind EMPTY under
              // replaceSelectionWith, so wrapping a heading left a blank
              // heading above the new callout. replaceRange drops a parent
              // the selection fully covered, which is the WYSIWYG answer.
              tr.replaceRangeWith(from, tr.selection.to, callout);
            } else {
              tr.replaceSelectionWith(callout);
            }
            // Drop the cursor into the new callout's title. Search for the
            // calloutTitle near the insertion instead of doing position
            // arithmetic, which breaks when the insert splits the
            // surrounding block (offsetting everything after it). The start
            // is mapped because replaceRange can widen the replaced range
            // backwards, putting the callout BEFORE the old `from`.
            const start = tr.mapping.map(from, -1);
            let titlePos = -1;
            tr.doc.nodesBetween(start, Math.min(tr.doc.content.size, start + callout.nodeSize + 4), (node, pos) => {
              if (titlePos === -1 && node.type.name === 'calloutTitle') { titlePos = pos + 1; return false; }
              return true;
            });
            if (titlePos >= 0 && wrapped) {
              // Re-insert the slice through replaceSelection rather than
              // building the body node by hand: that is the same fitter the
              // paste path uses, so a selection that cuts across list items
              // or spans several blocks lands re-wrapped instead of throwing
              // on `block+`. The caret sits in the empty body paragraph, and
              // replaceRange drops that paragraph when block content arrives.
              const $title = tr.doc.resolve(titlePos);
              tr.setSelection(TextSelection.create(tr.doc, $title.after($title.depth) + 1));
              tr.replaceSelection(wrapped);
            }
            // Title last: it sits before the body, so the paste above never
            // moves it, and the user lands at the end of the name.
            if (titlePos >= 0) tr.setSelection(TextSelection.create(tr.doc, titlePos + title.content.size));
            tr.scrollIntoView();
            dispatch(tr);
          }
          return true;
        },
      // A type picked by hand always wins over the keyword the file had.
      setCalloutType:
        (type: CalloutType) =>
        ({ commands }) =>
          commands.updateAttributes(this.name, { type, keyword: null }),
      // Unwrap the callout the selection is in: the title becomes a normal
      // paragraph and the body blocks are lifted out, so removing the box
      // never loses the text. This is the single "get rid of it" path shared
      // by the toolbar Remove button and Backspace at the start of the title.
      removeCallout:
        () =>
        ({ state, dispatch, tr }) => {
          const { $from } = state.selection;
          let depth = $from.depth;
          while (depth > 0 && $from.node(depth).type.name !== this.name) depth--;
          if (depth < 1 || $from.node(depth).type.name !== this.name) return false;
          const callout = $from.node(depth);
          const start = $from.before(depth);
          const end = $from.after(depth);
          const paragraph = state.schema.nodes.paragraph;
          if (!paragraph) return false;
          const replacement: ProseMirrorNode[] = [];
          callout.forEach((child, _offset, index) => {
            if (index === 0) {
              // Title -> paragraph, but only when it has content, so an empty
              // title does not leave a stray blank line above the body.
              if (child.content.size > 0) replacement.push(paragraph.create(null, child.content));
            } else {
              replacement.push(child);
            }
          });
          // Body is `block+`, so there is normally a block to keep; guard the
          // all-empty case so we never replace the callout with nothing.
          if (replacement.length === 0) {
            const empty = paragraph.createAndFill();
            if (empty) replacement.push(empty);
          }
          if (dispatch) {
            tr.replaceWith(start, end, Fragment.fromArray(replacement));
            tr.setSelection(TextSelection.create(tr.doc, start + 1));
            dispatch(tr.scrollIntoView());
          }
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('calloutCopy'),
        props: {
          transformCopied: unwrapUntitledCallout,
          handleDOMEvents: {
            beforeinput(view, event) {
              const type = (event as InputEvent).inputType;
              if (type !== 'deleteContentBackward' && type !== 'deleteContentForward') return false;
              if (!revealBeforeJoin(view, type === 'deleteContentBackward')) return false;
              event.preventDefault();
              return true;
            },
          },
        },
      }),
      kanbanNormalizePlugin(),
      // `[!` at the start of an empty line opens the type grid.
      calloutSuggestion(this.editor),
    ];
  },

  addInputRules() {
    // Typing `[!type] ` (optionally `+`/`-`) at the start of a paragraph turns
    // it into a callout of that type.
    return [
      new InputRule({
        find: /^\[!([\w-]+)\]([+-]?)\s$/,
        handler: ({ state, range, match, chain }) => {
          const typed = match[1] || 'info';
          const lower = typed.toLowerCase();
          if (lower === 'columns') {
            if (!canInsertColumns(state)) return null;
            chain()
              .deleteRange(range)
              .command(({ state: s, tr, dispatch }) => {
                if (!s.schema.nodes.columnsBlock || !s.schema.nodes.columnsCol || !s.schema.nodes.paragraph) return false;
                return dispatch ? insertColumnsInTr(tr, s.schema) : true;
              })
              .run();
            return;
          }
          if (lower === 'col') return null;
          const type = canonicalCalloutType(typed);
          const keyword = typed === type ? null : typed;
          const folded = match[2] === '-';
          chain()
            .deleteRange(range)
            .insertCallout(type)
            .command(({ commands }) => commands.updateAttributes(this.name, { keyword, folded }))
            .run();
        },
      }),
    ];
  },

  addKeyboardShortcuts() {
    return {
      Delete: ({ editor }) => revealBeforeJoin(editor.view, false),
      // Enter in the title jumps to the body instead of trying to split the
      // (single, required) title node. A folded callout hides its body, so
      // there Enter opens a new line below the callout instead.
      Enter: ({ editor }) => {
        const { state } = editor;
        const { $from, empty } = state.selection;
        if (!empty) return false;
        if ($from.parent.type.name !== 'calloutTitle') return enterAtEndOfBox(state, editor.view);
        const callout = $from.node($from.depth - 1);
        const paragraph = state.schema.nodes.paragraph;
        if (callout.attrs.folded && paragraph) {
          const below = $from.after($from.depth - 1);
          const tr = state.tr.insert(below, paragraph.create());
          tr.setSelection(TextSelection.create(tr.doc, below + 1));
          editor.view.dispatch(tr.scrollIntoView());
          return true;
        }
        // Skip images, but never let the search for text escape into the next block.
        const body = $from.after();
        const end = $from.end($from.depth - 1);
        const caret = Selection.findFrom(state.doc.resolve(body), 1, true);
        const tr = state.tr;
        if (caret && caret.from < end) {
          tr.setSelection(caret);
        } else {
          if (!paragraph) return false;
          tr.insert(end, paragraph.create());
          tr.setSelection(TextSelection.create(tr.doc, end + 1));
        }
        editor.view.dispatch(tr.scrollIntoView());
        return true;
      },
      // Backspace at the very start of the title removes the callout, unwrapping
      // its content back to plain blocks - the natural "get rid of it" gesture
      // (there is also a Remove button in the toolbar picker). Two removal paths by design, the toolbar one requested in GitHub #170.
      Backspace: ({ editor }) => {
        if (revealBeforeJoin(editor.view, true)) return true;
        const { $from, empty } = editor.state.selection;
        if (!empty) return false;
        if ($from.parent.type.name !== 'calloutTitle') return false;
        if ($from.parentOffset !== 0) return false;
        // A board and its columns change only through their menus, so a
        // Backspace never merges one column into the next by accident.
        const box = $from.node($from.depth - 1);
        if (isBoard(box) || isColumn(box)) return true;
        return editor.commands.removeCallout();
      },
      // Escape above a leading callout: ArrowUp from the title's top line, or
      // ArrowLeft from its very start, drops a gap cursor before the callout so
      // content can be added in front of it. Uses tiptap's gap cursor, only falls back to a paragraph if invalid.
      ArrowUp: ({ editor }) => escapeAboveCallout(editor.state, editor.view, false),
      ArrowLeft: ({ editor }) => escapeAboveCallout(editor.state, editor.view, true, 'left'),
      ArrowRight: ({ editor }) => escapeAboveCallout(editor.state, editor.view, true, 'right'),
      // Select all in a title (a callout's, or a Kanban column's) selects the
      // title first and the note on a second press, as in a code block
      // (editorCodeBlock.ts): one press and a keystroke must not replace the
      // whole note. An empty title falls through to the stock select-all.
      'Mod-a': ({ editor }) => {
        const { $from, $to, from, to } = editor.state.selection;
        if ($from.parent.type.name !== 'calloutTitle' || !$from.sameParent($to)) return false;
        const start = $from.start();
        const end = $from.end();
        if (start === end || (from === start && to === end)) return false;
        return editor.commands.setTextSelection({ from: start, to: end });
      },
    };
  },

  addStorage() {
    return {
      markdown: {
        serialize(
          state: {
            wrapBlock: (delim: string, first: string | null, node: unknown, f: () => void) => void;
            write: (s: string) => void;
            ensureNewLine: () => void;
            marks: Record<string, unknown>;
            renderInline: (n: unknown) => void;
            render: (n: unknown, parent: unknown, i: number) => void;
          },
          node: {
            attrs: { type: CalloutType; folded: boolean; keyword: string | null; meta: string | null };
            firstChild: ProseMirrorNode | null;
            forEach: (f: (child: { type: { name: string } }, offset: number, index: number) => void) => void;
          },
        ) {
          const type = node.attrs.type || 'info';
          const { keyword } = node.attrs;
          const word = keyword && canonicalCalloutType(keyword) === type ? keyword : type;
          const marker = node.attrs.folded ? '-' : '+';
          state.wrapBlock('> ', null, node, () => {
            state.write(`[!${word}${node.attrs.meta ? `|${node.attrs.meta}` : ''}]${marker}`);
            const title = node.firstChild;
            if (title && title.type.name === 'calloutTitle' && title.content.size > 0) {
              state.write(' ');
              renderInlineWithBadges(state, title);
            }
            state.ensureNewLine();
            node.forEach((child, _offset, index) => {
              // A copy of body lines holds a callout with no title in it.
              if (index === 0 && child.type.name === 'calloutTitle') return;
              state.render(child, node, index);
            });
          });
        },
        parse: {
          setup(md: MdInstance) {
            registerCalloutMarkdown(md);
          },
        },
      },
    };
  },
});

// The title edits its own callout. In the body the toolbar inserts a nested one.
function titleCallout(editor: Editor) {
  const { $from, $to } = editor.state.selection;
  const depth = $from.depth - 1;
  if ($from.parent.type.name !== 'calloutTitle' || depth < 1 || $from.node(depth).type.name !== 'callout') return null;
  return $to.depth >= depth && $to.before(depth) === $from.before(depth) ? $from.node(depth) : null;
}

export function prepareCalloutLook(editor: Editor) {
  const box = titleCallout(editor);
  const { doc, selection } = editor.state;
  return {
    icon: box ? leadIconOf(box) : null,
    color: calloutAccent(box?.attrs.meta).color,
    onApply(icon?: string | null, color?: LookColor | null) {
      if (editor.isDestroyed || !editor.isEditable || editor.state.doc !== doc) return;
      if (!selection.eq(editor.state.selection)) editor.view.dispatch(editor.state.tr.setSelection(selection));
      applyToolbarCallout(editor, 'info', icon, color);
    },
  };
}

export function applyToolbarCallout(editor: Editor, type: CalloutType, icon?: string | null, color?: LookColor | null): boolean {
  const box = titleCallout(editor);
  if (box && (isBoard(box) || isColumn(box))) return false;
  const chain = editor.chain();
  if (shouldFocusEditorOnAction(editor.view?.dom)) chain.focus();
  if (!box) chain.insertCallout(type);
  if (icon === undefined && color === undefined) return box ? chain.setCalloutType(type).run() : chain.run();
  return chain.command(({ tr }) => {
    const title = tr.selection.$from;
    if (title.parent.type.name !== 'calloutTitle') return false;
    const pos = title.before(-1);
    const node = title.node(-1);
    if (color !== undefined) {
      const { base } = calloutAccent(node.attrs.meta);
      tr.setNodeAttribute(pos, 'meta', color ? `${base ? base + '-' : ''}pncolor_${color}` : base);
    }
    if (icon !== undefined && icon !== leadIconOf(node)) setLeadIcon(tr, pos, node, icon);
    return true;
  }).run();
}

/**
 * A copy keeps every parent of the selection, so lines copied from a callout's
 * body arrive inside a callout. When the title is not in the copy, the copy is
 * the body blocks alone, so a paste never makes a callout with an empty title.
 * Only the open start can cut a title off, so only that edge is walked.
 */
function unwrapUntitledCallout(slice: Slice): Slice {
  let cur = slice;
  while (true) {
    const walk = (content: Fragment, depth: number, onEnd: boolean): { content: Fragment; onEnd: boolean } | null => {
      const first = content.firstChild;
      if (!first || depth >= cur.openStart) return null;
      const alsoEnd = onEnd && content.childCount === 1 && depth < cur.openEnd;
      if (first.type.name === 'callout' && first.firstChild?.type.name !== 'calloutTitle') {
        return { content: first.content.append(content.cut(first.nodeSize)), onEnd: alsoEnd };
      }
      const inner = walk(first.content, depth + 1, alsoEnd);
      return inner && { content: content.replaceChild(0, first.copy(inner.content)), onEnd: inner.onEnd };
    };
    const out = walk(cur.content, 0, true);
    if (!out) return cur;
    cur = new Slice(out.content, cur.openStart - 1, out.onEnd ? cur.openEnd - 1 : cur.openEnd);
  }
}
