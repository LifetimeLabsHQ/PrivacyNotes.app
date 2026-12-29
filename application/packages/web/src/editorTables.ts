import { normalizeSpan, normalizeSpans } from './tableGrid';
import type { Editor as TipTapEditor } from '@tiptap/react';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { Table, type TableOptions } from '@tiptap/extension-table';
import { getHTMLFromFragment, type Command } from '@tiptap/core';
import { Fragment, type Node as PMNode } from '@tiptap/pm/model';
import { Plugin, Selection } from '@tiptap/pm/state';
import { blockContains, touchesTopBlock } from './editorDirection';
import { fitsTableGrid } from './tableCells';
import { CellSelection, isInTable, selectionCell, TableMap, type Rect } from '@tiptap/pm/tables';
import { TABLE_MIN_WIDTH, delimiterRow } from './tableColumnWidths';
import { tableFillMarker, tableWidthMarker } from './tableDelimiterRow';
import { cellFillColor } from './editorColors';
import { ColumnWidthTableView, columnResizePlugin, registerTableWidthsMarkdown, renderTableHTML, tableWidthOf, tableWidths } from './tableColumnResize';
import { isStoredAlignment } from './editorAlignment';
import { nodeDirection } from './editorDirection';
import { renderInlineWithBadges } from './editorTextNodes';
import { tableFormulaPlugin, tableTargets } from './editorTableFormula';
import { tableSortPlugin } from './editorTableSort';
import { formulaSuggestion } from './FormulaSuggestion';
import { carryRowFormulas, isFormulaText, rewriteFormulaForEdit, type TableStructureEdit } from './tableFormula';

/**
 * A cell holding only a formula, as one unmarked text run, is written verbatim:
 * the inline escaper turns `=B2*C2` into `=B2\*C2`, which reads as broken in
 * "Show markdown". Safe only in the formula alphabet and with at most one `*`
 * (two can pair as emphasis: `=A2*B2*2`); anything else takes the escaping path.
 */
const FORMULA_ALPHABET = /^[A-Za-z0-9\s.,:()+\-*/=]*$/;

function plainFormulaCell(cell: any): string | null {
  if (cell.type.name !== 'paragraph' || cell.childCount !== 1) return null;
  const text = cell.firstChild;
  if (!text?.isText || text.marks.length) return null;
  const value: string = text.text ?? '';
  if (!isFormulaText(value) || !FORMULA_ALPHABET.test(value)) return null;
  return value.indexOf('*') === value.lastIndexOf('*') ? value : null;
}

/**
 * Added to the table's options so Editor.tsx can hand over the Pro state.
 * It gates the insert MENU only: formulas compute for every account, because
 * the export renderer has no account to ask. See `tableFormulaPlugin`.
 */
type TableFormulaOptions = { formulasUnlocked: () => boolean };

/**
 * tiptap-markdown's table serializer skips a cell whose `textContent` is empty,
 * so an image-only cell (an atom) is dropped at save. Images are emitted as
 * `![alt](src){width=N}`; other cells ask `cellHasContent`.
 * Spec: GitHub #105 (image added to table not visible in print/pdf/html export)
 */
function cellHasSpan(cell: any): boolean {
  return cell.attrs.colspan > 1 || cell.attrs.rowspan > 1;
}

function cellsByRow(table: any): any[][] {
  const rows: any[][] = [];
  table.forEach((row: any) => rows.push(cellsOf(row)));
  return rows;
}

function cellsOf(row: any): any[] {
  const cells: any[] = [];
  row.forEach((cell: any) => cells.push(cell));
  return cells;
}

/**
 * Whether a cell holds anything worth writing. `textContent` alone is the
 * wrong question: an inline ATOM (a note-link, an inline formula) carries its
 * content in attributes and reports an empty string, so the cell is written
 * out blank.
 */
function cellHasContent(cell: any): boolean {
  if (cell.textContent.trim()) return true;
  let found = false;
  cell.descendants((child: any) => {
    if (found) return false;
    if (!child.isText) found = true;
    return !found;
  });
  return found;
}

/**
 * Escape every `|` the cell wrote since `from`. An unescaped pipe ENDS the
 * cell and adds a column (a note-link label `[[target|label]]`, plain text).
 * Nothing upstream escapes it; markdown-it un-escapes `\|` before any inline
 * rule runs, so the round trip is stable.
 */
function escapeCellPipes(state: any, from: number): void {
  const written: string = state.out.slice(from);
  if (!written.includes('|')) return;
  state.out = state.out.slice(0, from) + written.replace(/\|/g, '\\|');
  // tiptap-markdown remembers where each mark opened and closed, as offsets
  // into `out`, and trims the run after the next node renders. Each inserted
  // backslash moves the text after it, so the offsets move with it and a
  // delimiter written in this cell is the escaped one. Left stale, the trim
  // read a one-letter spoiler as an empty mark and deleted the letter.
  const shift = (pos: number) =>
    pos < from ? pos : pos + (written.slice(0, pos - from).match(/\|/g)?.length ?? 0);
  for (const inline of (state.inlines ?? []) as { start?: number; end?: number; delimiter?: unknown }[]) {
    if (typeof inline.start === 'number' && inline.start >= from && typeof inline.delimiter === 'string') {
      inline.delimiter = inline.delimiter.replace(/\|/g, '\\|');
    }
    if (typeof inline.start === 'number') inline.start = shift(inline.start);
    if (typeof inline.end === 'number') inline.end = shift(inline.end);
  }
  // That trim moves a delimiter until markdown-it's emphasis check says it
  // may open there, and an escaped spoiler "\|\|" after a letter never may:
  // "abc||Nantes||" would lose its marks and save as "abcNantes\".
  // A spoiler takes no emphasis rule and prosemirror-markdown has already
  // moved its edge spaces out, so a finished one in this cell is not trimmed.
  if (Array.isArray(state.inlines)) {
    state.inlines = (state.inlines as { start?: number; end?: number; delimiter?: unknown }[]).filter((inline) =>
      !(typeof inline.start === 'number' && inline.start >= from && typeof inline.end === 'number'
        && typeof inline.delimiter === 'string' && inline.delimiter.includes('|')));
  }
}

/**
 * A pipe row holds one line of inline content per cell. A cell of several
 * blocks, or one block that is not a paragraph or image, breaks the row and
 * spills out under the table on reload; so does a paragraph aligned on its
 * own, since a pipe table aligns whole columns only.
 */
const PIPE_CELL_BLOCKS = new Set(['paragraph', 'image']);

function cellIsPipeSafe(cell: any): boolean {
  const first = cell.firstChild;
  if (cellHasSpan(cell) || cell.childCount > 1) return false;
  if (!first) return true;
  return PIPE_CELL_BLOCKS.has(first.type.name) && !(first.type.name === 'paragraph' && isStoredAlignment(first.attrs.textAlign, nodeDirection(first) === 'rtl'));
}

/** tiptap-markdown's isMarkdownSerializable, plus the cell rule above. */
function tableIsPipeSerializable(node: any): boolean {
  const rows: any[] = [];
  node.forEach((row: any) => rows.push(row));
  const firstRow = rows[0];
  if (!firstRow) return false;
  if (cellsOf(firstRow).some((cell) => cell.type.name !== 'tableHeader' || !cellIsPipeSafe(cell))) {
    return false;
  }
  if (rows.slice(1).some((row) => cellsOf(row).some((cell) => cell.type.name === 'tableHeader' || !cellIsPipeSafe(cell)))) {
    return false;
  }
  return true;
}

function serializeTableToMarkdown(this: any, state: any, node: any, _parent: any): void {
  // Tables with spans or multi-block cells aren't representable as a GFM
  // pipe table - fall back to HTML, identical to tiptap-markdown's default.
  if (!tableIsPipeSerializable(node)) {
    if (this?.editor?.storage?.markdown?.options?.html ?? true) {
      // A blank line in a code cell would terminate Markdown's raw HTML block.
      const html = getHTMLFromFragment(Fragment.from(node), node.type.schema);
      state.text(html.replace(/\n/g, '&#10;'), false);
    }
    if (node.isBlock) state.closeBlock(node);
    return;
  }

  state.inTable = true;
  const widths = tableWidths(node);
  node.forEach((row: any, _p: number, i: number) => {
    const rowStart: number = state.out.length;
    state.write('| ');
    row.forEach((col: any, _p2: number, j: number) => {
      if (j) state.write(' | ');
      const cell = col.firstChild;
      const cellStart: number = state.out.length;
      if (cell?.type.name === 'image') {
        const alt = state.esc(cell.attrs.alt || '');
        const widthSuffix =
          cell.attrs.width && cell.attrs.width !== 100 ? `{width=${cell.attrs.width}}` : '';
        state.write(`![${alt}](${cell.attrs.src || ''})${widthSuffix}`);
      } else if (cell && plainFormulaCell(cell)) {
        state.text(plainFormulaCell(cell)!, false);
      } else if (cell && cellHasContent(cell)) {
        renderInlineWithBadges(state, cell);
      }
      escapeCellPipes(state, cellStart);
    });
    state.write(' |');
    const written: string = state.out.slice(rowStart);
    state.ensureNewLine();
    if (!i) {
      // The delimiter row is the only place a pipe table can say how its
      // columns align (the cell's `align` attr, which the tiptap table cell
      // parses off the `text-align` markdown-it writes for `:---:`) and how
      // wide they are (dash counts, see tableColumnWidths.ts). A bare `---`
      // here would drop both on the first edit after an import.
      const aligns = cellsOf(row).map((col) => col.attrs?.['align']);
      state.write(delimiterRow(written.slice(written.indexOf('|')), widths, aligns));
      state.ensureNewLine();
    }
  });
  const tableWidth = tableWidthOf(node);
  if (tableWidth) {
    state.write(tableWidthMarker(tableWidth));
    state.ensureNewLine();
  }
  // Cell colors cannot live in a pipe row either, so they get a marker line
  // of their own under the width one. An HTML table carries them as data-fill.
  const fills = tableFillMarker(cellsByRow(node).map((row) => row.map((cell) => cellFillColor(cell.attrs['fill']) ? cell.attrs['fill'] : null)));
  if (fills) {
    state.write(fills);
    state.ensureNewLine();
  }
  state.closeBlock(node);
  state.inTable = false;
}

const overBudget = (node: PMNode) => blockContains(node, (n) => n.type.name === 'table' && !fitsTableGrid(n));

function editFormulas(tr: Transaction, pos: number, edit: TableStructureEdit, carry: boolean) {
  const table = tr.doc.nodeAt(pos);
  if (!table || table.type.name !== 'table' || !fitsTableGrid(table)) return;
  const { targets, grid } = tableTargets(table);
  if (!targets.length) return;
  const changes: { from: number; to: number; text: string }[] = [];
  for (const { row, col, relFrom, relTo, text } of targets) {
    const next = rewriteFormulaForEdit(text, edit);
    if (next === text) continue;
    grid[row]![col] = next;
    changes.push({ from: pos + relFrom, to: pos + relTo, text: next });
  }
  if (carry) {
    const to = edit.at;
    const from = to - 1;
    const map = TableMap.get(table);
    const source = table.child(from);
    // A spanning cell can occupy the new row too. Only fill a clean one-to-one row.
    if (source.childCount === map.width && table.child(to).childCount === map.width &&
        !cellsOf(source).some((cell) => cell.type.name === 'tableHeader' || cellHasSpan(cell))) {
      const formulas = carryRowFormulas(grid[from]!, from, to);
      for (const target of targets) {
        if (target.row !== from) continue;
        const text = formulas[target.col];
        if (!text) continue;
        const start = pos + map.map[to * map.width + target.col]! + 3;
        changes.push({ from: start, to: start, text });
      }
    }
  }
  // Work backwards so earlier coordinates stay valid as reference lengths change.
  for (const { from, to, text } of changes.sort((a, b) => b.from - a.from)) {
    tr.replaceWith(from, to, tr.doc.type.schema.text(text));
  }
}

function withFormulaEdit(parent: () => Command, describe: (rect: Rect) => TableStructureEdit, carry = false): () => Command {
  return () => (props) => {
    const { state, dispatch } = props;
    if (!isInTable(state)) return false;
    const cell = selectionCell(state);
    const table = cell.node(-1);
    if (!fitsTableGrid(table)) return false;
    if (!dispatch) return parent()(props);
    const start = cell.start(-1);
    // CellSelection can come from a different module instance than TableMap.
    const { $anchorCell = cell, $headCell = cell } = state.selection as Partial<CellSelection>;
    const edit = describe(TableMap.get(table).rectBetween($anchorCell.pos - start, $headCell.pos - start));
    return parent()({ ...props, dispatch: (tr) => {
      editFormulas(tr, start - 1, edit, carry);
      dispatch(tr);
    } });
  };
}

// Table editing pads every short row to the widest one. Intercept its repair
// before it allocates a TableMap, even for a paste with no merged cells.
function guardTableRepair(plugin: Plugin): Plugin {
  const append = plugin.spec.appendTransaction;
  if (!append) return plugin;
  return new Plugin({
    ...plugin.spec,
    appendTransaction(transactions, old, state) {
      if (transactions.some((tr) => touchesTopBlock(tr, overBudget)) && overBudget(state.doc)) return null;
      return append.call(this, transactions, old, state);
    },
  });
}

/**
 * Our serializer is merged over tiptap-markdown's table spec (empty `parse`;
 * ours reads the widths). `colwidth` is a relative weight, so the view and
 * `renderHTML` are replaced; `resizable` stays false to keep prosemirror-tables' own
 * pixel resizer out.
 */
export const TableWithMarkdown = Table.extend<TableOptions & TableFormulaOptions>({
  addOptions() {
    // `formulasUnlocked` is a callback, not a flag: Editor.tsx reads the Pro
    // state through a ref, so an upgrade mid-session opens the menu without
    // rebuilding the extension set. `cellMinWidth: 80` replaces TipTap's 25px
    // default (narrower than a sortable header's padding) and matches the
    // 80px cell floor in index.css so wide tables scroll in `.tableWrapper`
    // instead of crushing columns on narrow viewports or split panes.
    return { ...this.parent!(), cellMinWidth: 80, View: ColumnWidthTableView, formulasUnlocked: () => false };
  },
  parseHTML() {
    return [{
      tag: 'table',
      getAttrs: (element) => {
        normalizeSpans(element as HTMLTableElement);
        return {};
      },
    }];
  },
  addCommands() {
    const parent = this.parent!();
    return {
      ...parent,
      addRowBefore: withFormulaEdit(parent.addRowBefore!, (r) => ({ kind: 'insertRow', at: r.top })),
      addRowAfter: withFormulaEdit(parent.addRowAfter!, (r) => ({ kind: 'insertRow', at: r.bottom }), true),
      deleteRow: withFormulaEdit(parent.deleteRow!, (r) => ({ kind: 'deleteRow', at: r.top, count: r.bottom - r.top })),
      addColumnBefore: withFormulaEdit(parent.addColumnBefore!, (r) => ({ kind: 'insertCol', at: r.left })),
      addColumnAfter: withFormulaEdit(parent.addColumnAfter!, (r) => ({ kind: 'insertCol', at: r.right })),
      deleteColumn: withFormulaEdit(parent.deleteColumn!, (r) => ({ kind: 'deleteCol', at: r.left, count: r.right - r.left })),
      fixTables: () => (props) => !overBudget(props.state.doc) && parent.fixTables!()(props),
    };
  },
  addKeyboardShortcuts() {
    // TipTap's own handler deletes the table when every cell is selected;
    // any other cell selection is emptied here, ahead of prosemirror-tables.
    const parent = this.parent?.() ?? {};
    const clear = (key: string) => (props: { editor: TipTapEditor }) =>
      Boolean(parent[key]?.(props as never)) || clearSelectedCells(props.editor.state, (tr) => props.editor.view.dispatch(tr));
    return { ...parent, Backspace: clear('Backspace'), 'Mod-Backspace': clear('Mod-Backspace'), Delete: clear('Delete'), 'Mod-Delete': clear('Mod-Delete') };
  },
  addAttributes() {
    return {
      ...this.parent?.(),
      // The table's width in percent of the note, null for full width.
      // Written as a marker line under a pipe table, as data-table-width on
      // the HTML one; renderTableHTML draws it.
      tableWidth: {
        default: null,
        parseHTML: (element: HTMLElement) => {
          const width = Number(element.getAttribute('data-table-width'));
          return width >= TABLE_MIN_WIDTH && width < 100 ? width : null;
        },
        renderHTML: () => ({}),
      },
    };
  },
  addGlobalAttributes() {
    return [
      {
        // A cell's color, a palette name. Drawn inline so a copied
        // table keeps it in another app; data-fill is what parsing reads
        // back.
        types: ['tableCell', 'tableHeader'],
        attributes: {
          // A clipboard fragment can start at a cell, without a table parse rule.
          colspan: { default: 1, rendered: false, parseHTML: (el) => normalizeSpan(el, 'colspan') },
          rowspan: { default: 1, rendered: false, parseHTML: (el) => normalizeSpan(el, 'rowspan') },
          fill: {
            default: null,
            parseHTML: (element: HTMLElement) => (cellFillColor(element.getAttribute('data-fill')) ? element.getAttribute('data-fill') : null),
            renderHTML: (attributes: Record<string, unknown>) => {
              const color = cellFillColor(attributes['fill']);
              return color ? { 'data-fill': attributes['fill'], style: `background-color: ${color}` } : {};
            },
          },
        },
      },
    ];
  },
  renderHTML({ node, HTMLAttributes }) {
    return renderTableHTML(node, { ...this.options.HTMLAttributes, ...HTMLAttributes });
  },
  addProseMirrorPlugins() {
    type Serializer = { serialize(n: unknown): string; nodes: unknown; marks: unknown };
    let cellSerializer: Serializer | null = null;
    return [
      ...(this.parent?.() ?? []).map(guardTableRepair),
      columnResizePlugin(),
      tableFormulaPlugin(),
      // The cell's own markdown, read when a sort needs it: the serializer
      // is set up after the plugins are. tiptap-markdown rebuilds its node
      // and mark rules from every extension on each `serialize`, and a sort
      // reads every cell, so this copy reads the rules once per editor: a
      // 1,000-row table spent about a second rebuilding them as it opened
      tableSortPlugin((node) => {
        const storage = (this.editor.storage as unknown as Record<string, unknown>)['markdown'] as { serializer?: Serializer } | undefined;
        const serializer = storage?.serializer;
        if (!serializer) return null;
        cellSerializer ??= Object.create(serializer, { nodes: { value: serializer.nodes }, marks: { value: serializer.marks } }) as Serializer;
        return cellSerializer.serialize(node);
      }),
      formulaSuggestion(this.editor, this.options.formulasUnlocked),
    ];
  },
  addStorage() {
    return {
      markdown: {
        serialize: serializeTableToMarkdown,
        parse: {
          setup: registerTableWidthsMarkdown,
        },
      },
    };
  },
});

/**
 * Tab / Shift+Tab to the adjacent cell. Replaces `goToNextCell`, whose text-only
 * `TextSelection.between` snaps back from an image-only cell, so Tab looks dead;
 * `Selection.near` lands on the atom. False at the first/last cell.
 * Spec: GitHub #145 (Tab does not move to next cell when a cell holds an image)
 */
function findAdjacentCellPos($cell: any, dir: number): number | null {
  if (dir < 0) {
    const before = $cell.nodeBefore;
    if (before) return $cell.pos - before.nodeSize;
    for (let row = $cell.index(-1) - 1, rowEnd = $cell.before(); row >= 0; row--) {
      const rowNode = $cell.node(-1).child(row);
      const lastChild = rowNode.lastChild;
      if (lastChild) return rowEnd - 1 - lastChild.nodeSize;
      rowEnd -= rowNode.nodeSize;
    }
    return null;
  }
  if ($cell.index() < $cell.parent.childCount - 1) {
    return $cell.pos + $cell.nodeAfter.nodeSize;
  }
  const table = $cell.node(-1);
  for (let row = $cell.indexAfter(-1), rowStart = $cell.after(); row < table.childCount; row++) {
    const rowNode = table.child(row);
    if (rowNode.childCount) return rowStart + 1;
    rowStart += rowNode.nodeSize;
  }
  return null;
}

function goToAdjacentCell(editor: TipTapEditor, dir: number): boolean {
  const { state, dispatch } = editor.view;
  let $cell: any;
  try {
    $cell = selectionCell(state);
  } catch {
    return false; // not inside a table cell
  }
  const cellPos = findAdjacentCellPos($cell, dir);
  if (cellPos == null) return false;
  // +1 steps inside the cell; Selection.near lands on the first child -
  // a caret in a paragraph, or a NodeSelection on an atom (image).
  const sel = Selection.near(state.doc.resolve(cellPos + 1), 1);
  dispatch(state.tr.setSelection(sel).scrollIntoView());
  editor.view.focus();
  return true;
}

/**
 * What Tab (dir 1) and Shift+Tab (dir -1) do inside a table: step to the
 * adjacent cell, and from the last cell add a row and step into it. Shift+Tab
 * in the first cell stays put.
 */
export function stepTableCell(editor: TipTapEditor, dir: number): void {
  if (goToAdjacentCell(editor, dir) || dir !== 1 || !editor.can().addRowAfter()) return;
  editor.chain().addRowAfter().run();
  goToAdjacentCell(editor, 1);
}

/**
 * Color the selected cells, or the caret's cell, with a palette name; null
 * clears. Not TipTap's `setCellAttribute`: it gives up when the first cell
 * already has the value and colors one cell of a cell selection. One undo step.
 */
export function setCellFill(editor: TipTapEditor, name: string | null): void {
  const { state } = editor;
  const tr = state.tr;
  const paint = (node: any, pos: number) => {
    if ((node.attrs['fill'] ?? null) !== name) tr.setNodeMarkup(pos, null, { ...node.attrs, fill: name });
  };
  if (state.selection instanceof CellSelection) {
    state.selection.forEachCell(paint);
  } else {
    let $cell: any;
    try {
      $cell = selectionCell(state);
    } catch {
      return;
    }
    paint($cell.nodeAfter, $cell.pos);
  }
  if (tr.docChanged) editor.view.dispatch(tr);
}

/**
 * Empty every selected cell, keeping its first block's kind and alignment:
 * prosemirror-tables' `deleteCellSelection` puts a bare paragraph in, so a
 * centered cell went back to the left (#1287). Fill and width live on the
 * cell; marks leave with the text. False when no cells are selected.
 */
function clearSelectedCells(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const sel = state.selection;
  if (!(sel instanceof CellSelection)) return false;
  const tr = state.tr;
  sel.forEachCell((cell, pos) => {
    const first = cell.firstChild;
    const empty = first?.isTextblock ? first.type.create(first.attrs) : state.schema.nodes['paragraph']!.create();
    if (cell.childCount === 1 && first!.eq(empty)) return;
    tr.replaceWith(tr.mapping.map(pos + 1), tr.mapping.map(pos + cell.nodeSize - 1), empty);
  });
  if (tr.docChanged) dispatch?.(tr);
  return true;
}

/** The color name of the caret's cell (the anchor cell of a cell selection), or null. */
export function caretCellFill(editor: TipTapEditor): string | null {
  try {
    return selectionCell(editor.state).nodeAfter?.attrs['fill'] ?? null;
  } catch {
    return null;
  }
}
