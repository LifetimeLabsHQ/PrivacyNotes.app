/**
 * Side-by-side columns, stored as nested Obsidian callouts (`> [!columns]+`
 * holding `> > [!col|33]+`) and parsed by Callout.tsx's markdown-it rule, so
 * load, import, paste, export, Markdown folder and older clients keep every word.
 */

import { useCallback, useEffect, useRef } from 'react';
import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { nodeDirection } from './editorDirection';
import { caretAtGap } from './editorGapCaret';
import { TextSelection, type EditorState } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { useTranslation } from 'react-i18next';
import { isBlank } from './kanban';
import { dragWidths, mirrorEdge } from './tableColumnWidths';
import {
  columnLayoutSummary,
  columnsPlugin,
  isColumnsBlock,
  isColumnsCol,
  runColumnCommand,
  unwrapNestedColumns,
} from './columns';
import {
  columnBorderGapCss,
  columnContainerStyle,
  columnsGridTemplate,
  formatColumnBorder,
  parseColumnBorder,
  parseColumnWidth,
} from './columnBorders';

/** CSS `inset-inline-start` of gap `border` (between col `border` and `border + 1`). */
function gapCenterCss(weights: readonly number[], border: number, gapCss: string): string {
  const n = weights.length;
  let before = 0;
  for (let i = 0; i <= border; i++) before += weights[i]!;
  if (gapCss === '0px') return `${before}%`;
  return `calc((100% - ${n - 1} * ${gapCss}) * ${before / 100} + ${border + 0.5} * ${gapCss})`;
}

/**
 * ArrowUp from the top line of a leading columns block (or ArrowLeft from the
 * very start of its first column) drops a gap cursor before the block so text
 * can be typed above it, matching escapeAboveCallout in Callout.tsx.
 */
function escapeAboveColumns(state: EditorState, view: EditorView, requireStart: boolean, horizontalDir?: 'left' | 'right'): boolean {
  const sel = state.selection;
  if (!sel.empty) return false;
  const { $from } = sel;
  if (horizontalDir) {
    const dir = nodeDirection($from.parent) ?? (getComputedStyle(view.dom).direction === 'rtl' ? 'rtl' : 'ltr');
    const isStartArrow = dir === 'rtl' ? horizontalDir === 'right' : horizontalDir === 'left';
    if (!isStartArrow) return false;
  }
  if (requireStart ? $from.parentOffset !== 0 : !view.endOfTextblock('up')) return false;
  let blockDepth = -1;
  let colDepth = -1;
  for (let d = $from.depth; d > 0; d--) {
    if (colDepth < 0 && isColumnsCol($from.node(d))) colDepth = d;
    if (isColumnsBlock($from.node(d))) {
      blockDepth = d;
      break;
    }
  }
  if (blockDepth < 1 || colDepth !== blockDepth + 1) return false;
  // Must be on the first block of the first column (or first block of any column for ArrowUp).
  if ($from.index(colDepth) !== 0) return false;
  if (requireStart && $from.index(blockDepth) !== 0) return false;
  // Only intercept when directly inside the column's first textblock (not nested in a list/callout).
  if ($from.depth !== colDepth + 1) return false;

  const before = $from.before(blockDepth);
  const nodeBefore = state.doc.resolve(before).nodeBefore;
  if (nodeBefore && nodeBefore.isTextblock) return false;

  return caretAtGap(view, before);
}

/**
 * Third Enter on a blank last line of a column exits to a new paragraph below
 * the entire columns block, matching enterAtEndOfBox in Callout.tsx.
 */
function enterAtEndOfColumn(state: EditorState, view: EditorView): boolean {
  const { $from, empty } = state.selection;
  if (!empty || !isBlank($from.parent)) return false;
  const colDepth = $from.depth - 1;
  if (colDepth < 1) return false;
  const col = $from.node(colDepth);
  const block = $from.node(colDepth - 1);
  if (!isColumnsCol(col) || !isColumnsBlock(block)) return false;
  const index = $from.index(colDepth);
  if (index !== col.childCount - 1) return false;
  const paragraph = state.schema.nodes.paragraph;
  if (!paragraph) return false;
  const prev = index > 0 ? col.child(index - 1) : null;
  const lineStart = $from.before();
  const tr = state.tr;
  if (!prev || !isBlank(prev)) {
    tr.insert($from.after(), paragraph.create());
    tr.setSelection(TextSelection.create(tr.doc, $from.after() + 1));
  } else {
    const removeFrom = index - 1 > 0 ? lineStart - prev.nodeSize : lineStart;
    tr.delete(removeFrom, $from.end(colDepth));
    const after = tr.mapping.map($from.after(colDepth - 1));
    tr.insert(after, paragraph.create());
    tr.setSelection(TextSelection.create(tr.doc, after + 1));
  }
  view.dispatch(tr.scrollIntoView());
  return true;
}

/* ------------------------------------------------------------------ */
/* Node view                                                          */
/* ------------------------------------------------------------------ */

function ColumnsBlockView({ node, editor, getPos }: NodeViewProps) {
  const { t } = useTranslation('editor');
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const { weights, border: borderCfg } = columnLayoutSummary(node);
  const borderAttr = formatColumnBorder(borderCfg);
  const gapCss = columnBorderGapCss(borderCfg.style);
  const count = weights.length;
  const editable = editor.isEditable;

  useEffect(() => () => { dragCleanupRef.current?.(); }, []);

  const startDrag = useCallback((border: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (!editor.isEditable) return;
    // Mouse and pen only (touch scrolls/selects; preset bar handles mobile).
    if (e.pointerType === 'touch' || e.button !== 0) return;
    const wrap = wrapRef.current;
    if (!wrap) return;
    e.preventDefault();
    e.stopPropagation();

    const { weights: startWeights, border: startBorder } = columnLayoutSummary(node);
    if (border < 0 || border >= startWeights.length - 1) return;
    const activeGap = columnBorderGapCss(startBorder.style);
    const magnet = mirrorEdge(startWeights, border);
    const startX = e.clientX;
    const rtl = getComputedStyle(wrap).direction === 'rtl';
    const rect = wrap.getBoundingClientRect();
    const totalPx = rect.width;
    if (totalPx <= 0) return;

    const handle = e.currentTarget;
    handle.classList.add('pn-columns-dragging');
    document.documentElement.classList.add('pn-col-resizing');

    const pill = document.createElement('span');
    pill.className = 'pn-columns-drag-pill';
    pill.textContent = `${startWeights[border]}% · ${startWeights[border + 1]}%`;
    handle.appendChild(pill);

    let live = startWeights.slice();
    let fine = e.altKey;

    const applyLive = (next: number[]) => {
      live = next;
      wrap.style.setProperty('--pn-cols-template', columnsGridTemplate(live));
      handle.style.insetInlineStart = gapCenterCss(live, border, activeGap);
      pill.textContent = `${live[border]}% · ${live[border + 1]}%`;
    };

    let lastClientX = startX;
    const onMove = (ev: PointerEvent) => {
      lastClientX = ev.clientX;
      fine = ev.altKey;
      const rawDelta = ((ev.clientX - startX) / totalPx) * 100;
      const delta = rtl ? -rawDelta : rawDelta;
      applyLive(dragWidths(startWeights, border, delta, magnet, fine));
    };

    const cleanup = (commit: boolean) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKeyDown);
      handle.classList.remove('pn-columns-dragging');
      document.documentElement.classList.remove('pn-col-resizing');
      pill.remove();
      dragCleanupRef.current = null;

      if (commit && !editor.isDestroyed && editor.isEditable) {
        const pos = getPos();
        if (typeof pos === 'number') {
          runColumnCommand(editor, { type: 'commitResize', weights: live, fine }, { pos });
        }
      }
      const pos = !editor.isDestroyed ? getPos() : undefined;
      const cur =
        typeof pos === 'number' &&
        Number.isInteger(pos) &&
        pos >= 0 &&
        pos <= editor.state.doc.content.size
          ? editor.state.doc.nodeAt(pos)
          : null;
      const liveSummary = cur && isColumnsBlock(cur) ? columnLayoutSummary(cur) : null;
      const restoreWeights = liveSummary?.weights ?? startWeights;
      const restoreGap = columnBorderGapCss(liveSummary?.border.style ?? startBorder.style);
      wrap.style.setProperty('--pn-cols-template', columnsGridTemplate(restoreWeights));
      if (border < restoreWeights.length - 1) {
        handle.style.insetInlineStart = gapCenterCss(restoreWeights, border, restoreGap);
      }
    };

    const onUp = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        cleanup(false);
      } else if (ev.key === 'Alt') {
        fine = true;
        const rawDelta = ((lastClientX - startX) / totalPx) * 100;
        applyLive(dragWidths(startWeights, border, rtl ? -rawDelta : rawDelta, magnet, true));
      }
    };

    dragCleanupRef.current = () => cleanup(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKeyDown);
  }, [editor, getPos, node]);

  const wrapperStyle = columnContainerStyle(weights, borderCfg);

  return (
    <NodeViewWrapper
      ref={wrapRef}
      as="div"
      className="pn-columns"
      data-columns=""
      data-cols={count}
      data-border={borderAttr ?? undefined}
      data-border-style={borderCfg.style !== 'none' ? borderCfg.style : undefined}
      role="group"
      aria-label={t('kanban.columns')}
      style={wrapperStyle as React.CSSProperties}
    >
      <NodeViewContent className="pn-columns-content" />
      {editable && count >= 2 && weights.slice(0, -1).map((_, border) => (
        <div
          key={border}
          className="pn-columns-handle"
          contentEditable={false}
          role="separator"
          aria-orientation="vertical"
          aria-label={t('columns.resizeColumn')}
          style={{ insetInlineStart: gapCenterCss(weights, border, gapCss) }}
          onPointerDown={(e) => startDrag(border, e)}
        />
      ))}
    </NodeViewWrapper>
  );
}

/* ------------------------------------------------------------------ */
/* TipTap Nodes                                                       */
/* ------------------------------------------------------------------ */

export const ColumnsCol = Node.create({
  name: 'columnsCol',
  content: 'block+',
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      width: {
        default: null,
        parseHTML: (el) => parseColumnWidth(el.getAttribute('data-width')),
        renderHTML: (attrs) => (typeof attrs.width === 'number' ? { 'data-width': String(attrs.width) } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-columns-col]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-columns-col': '', class: 'pn-columns-col' }), 0];
  },

  addStorage() {
    return {
      markdown: {
        serialize(
          state: {
            wrapBlock: (delim: string, first: string | null, node: unknown, f: () => void) => void;
            write: (s: string) => void;
            ensureNewLine: () => void;
            render: (n: unknown, parent: unknown, i: number) => void;
          },
          node: {
            attrs: { width: number | null };
            forEach: (f: (child: unknown, offset: number, index: number) => void) => void;
          },
        ) {
          const w = typeof node.attrs.width === 'number' ? `|${node.attrs.width}` : '';
          state.wrapBlock('> ', null, node, () => {
            state.write(`[!col${w}]+`);
            state.ensureNewLine();
            node.forEach((child, _offset, index) => {
              state.render(child, node, index);
            });
          });
        },
        parse: {},
      },
    };
  },
});

export const ColumnsBlock = Node.create({
  name: 'columnsBlock',
  group: 'block',
  content: 'columnsCol+',
  defining: true,

  addAttributes() {
    return {
      border: {
        default: null,
        parseHTML: (el) => formatColumnBorder(parseColumnBorder(el.getAttribute('data-border'))),
        renderHTML: (attrs) => (typeof attrs.border === 'string' && attrs.border ? { 'data-border': attrs.border } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-columns]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-columns': '', class: 'pn-columns' }), 0];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ColumnsBlockView as never, {
      // Same Android WebView safeguard as Callout.tsx.
      ignoreMutation: ({ mutation }) => mutation.type !== 'selection',
    });
  },

  onBeforeCreate() {
    // Initial content bypasses appendTransaction. Opening a layout must
    // neither queue a save nor leave the invalid layout in undo history.
    this.editor.once('mount', ({ editor }) => {
      const tr = unwrapNestedColumns(editor.state);
      if (tr) editor.view.dispatch(tr.setMeta('preventUpdate', true).setMeta('addToHistory', false));
    });
  },

  addProseMirrorPlugins() {
    return [columnsPlugin()];
  },

  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => enterAtEndOfColumn(editor.state, editor.view),
      ArrowUp: ({ editor }) => escapeAboveColumns(editor.state, editor.view, false),
      ArrowLeft: ({ editor }) => escapeAboveColumns(editor.state, editor.view, true, 'left'),
      ArrowRight: ({ editor }) => escapeAboveColumns(editor.state, editor.view, true, 'right'),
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
            render: (n: unknown, parent: unknown, i: number) => void;
          },
          node: {
            attrs: { border?: string | null };
            forEach: (f: (child: unknown, offset: number, index: number) => void) => void;
          },
        ) {
          const borderMeta = formatColumnBorder(parseColumnBorder(node.attrs.border));
          state.wrapBlock('> ', null, node, () => {
            state.write(borderMeta ? `[!columns|${borderMeta}]+` : '[!columns]+');
            state.ensureNewLine();
            node.forEach((child, _offset, index) => {
              state.render(child, node, index);
            });
          });
        },
        parse: {},
      },
    };
  },
});
