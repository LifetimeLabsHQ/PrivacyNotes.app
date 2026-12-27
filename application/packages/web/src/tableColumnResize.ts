import { mergeAttributes } from '@tiptap/core';
import { TableView } from '@tiptap/extension-table';
import type { DOMOutputSpec, Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { TableMap } from '@tiptap/pm/tables';
import type { EditorView } from '@tiptap/pm/view';
import i18n from './i18n';
import type { RectBox } from './TableControls';
import { commitWidths, dragColumn, dragTableWidth, dragWidths, effectiveWidths, mirrorEdge, widthsFromTableLines } from './tableColumnWidths';
import { fillAt, tableFillsFromMarker, tableWidthFromMarker, type TableFills } from './tableDelimiterRow';
import { fitsTableGrid, tableCells } from './tableCells';

/**
 * Column widths in the editor: reading them out of the markdown, drawing
 * them, and dragging a border to change them. The storage rules live in
 * tableColumnWidths.ts; this file is the part that touches ProseMirror.
 */

/**
 * The stored weight of each column: the first cell from the top that carries
 * one. prosemirror-tables copies a column's width into every cell of it after
 * each change, so the first row normally answers, but a row added above the
 * old first row starts out without one.
 */
function tableColumnWeights(table: ProseMirrorNode): (number | null)[] {
  const map = TableMap.get(table);
  const cells = tableCells(table);
  const out: (number | null)[] = [];
  for (let col = 0; col < map.width; col++) {
    let weight: number | null = null;
    for (let row = 0; row < map.height && weight === null; row++) {
      const pos = map.map[row * map.width + col]!;
      const cell = cells.get(pos);
      const value = cell?.attrs['colwidth']?.[col - map.colCount(pos)];
      if (typeof value === 'number' && value > 0) weight = value;
    }
    out.push(weight);
  }
  return out;
}

/** The column percentages a table shows, or null when its columns are equal. */
export function tableWidths(table: ProseMirrorNode): number[] | null {
  return fitsTableGrid(table) ? effectiveWidths(tableColumnWeights(table)) : null;
}

/** The `<colgroup>` for a table: a percentage per column, or bare cols for equal ones. */
function colSpecs(table: ProseMirrorNode): DOMOutputSpec[] {
  if (!fitsTableGrid(table)) return [];
  const widths = tableWidths(table);
  const count = TableMap.get(table).width;
  return Array.from({ length: count }, (_, i) => (widths ? ['col', { style: `width: ${widths[i]}%` }] : ['col', {}]));
}

/**
 * `renderHTML` for the table: the same percentages the node view draws, and
 * never a pixel width on the table. This is the output of `getHTML`, of the
 * clipboard, and of the HTML the serializer writes for a table that cannot be
 * a pipe table.
 */
export function renderTableHTML(node: ProseMirrorNode, attrs: Record<string, unknown>): DOMOutputSpec {
  const width = tableWidthOf(node);
  const own = width ? { 'data-table-width': String(width), style: `width: ${width}%` } : {};
  return ['table', mergeAttributes(attrs, own), ['colgroup', {}, ...colSpecs(node)], ['tbody', 0]];
}

/** The table's own width in percent of the note, or null for full width. */
export function tableWidthOf(table: ProseMirrorNode): number | null {
  const width = table.attrs['tableWidth'];
  return typeof width === 'number' && width > 0 && width < 100 ? width : null;
}

function applyColumnWidths(node: ProseMirrorNode, table: HTMLTableElement, colgroup: HTMLElement, cellMinWidth: number): void {
  if (!fitsTableGrid(node)) {
    table.style.width = '';
    table.style.minWidth = '';
    return;
  }
  const count = TableMap.get(node).width;
  while (colgroup.children.length < count) colgroup.appendChild(document.createElement('col'));
  while (colgroup.children.length > count) colgroup.lastElementChild!.remove();
  const widths = tableWidths(node);
  Array.from(colgroup.children).forEach((col, i) => {
    (col as HTMLElement).style.cssText = widths ? `width: ${widths[i]}%` : '';
  });
  const width = tableWidthOf(node);
  table.style.width = width ? `${width}%` : '';
  table.style.minWidth = `${count * cellMinWidth}px`;
}

/**
 * The table node view. TipTap's own view reads `colwidth` as pixels and pins
 * the table to their sum; here it is a share of a table that is always as
 * wide as the note.
 */
export class ColumnWidthTableView extends TableView {
  constructor(node: ProseMirrorNode, cellMinWidth: number, view?: EditorView, HTMLAttributes: Record<string, any> = {}) {
    super(fitsTableGrid(node) ? node : node.copy(), cellMinWidth, view, HTMLAttributes);
    this.node = node;
    applyColumnWidths(node, this.table, this.colgroup, cellMinWidth);
  }

  override update(node: ProseMirrorNode): boolean {
    if (!super.update(fitsTableGrid(node) ? node : node.copy())) return false;
    this.node = node;
    applyColumnWidths(node, this.table, this.colgroup, this.cellMinWidth);
    return true;
  }
}

/* ------------------------------------------------------------------ */
/* Markdown: the delimiter row becomes `colwidth` on every cell, and   */
/* the marker lines the table width and the cell colors                */
/* ------------------------------------------------------------------ */

interface MdToken {
  type: string;
  attrSet(name: string, value: string): void;
}
interface MdBlockState {
  src: string;
  line: number;
  bMarks: number[];
  tShift: number[];
  eMarks: number[];
  tokens: MdToken[];
}
type MdBlockRule = ((state: MdBlockState, startLine: number, endLine: number, silent: boolean) => boolean) & { pnWidths?: true };
interface MdInstance {
  block: {
    ruler: {
      __find__(name: string): number;
      __rules__: { fn: MdBlockRule; alt: string[] }[];
      at(name: string, fn: MdBlockRule, options: { alt: string[] }): void;
    };
  };
}

function sourceLine(state: MdBlockState, line: number): string {
  return state.src.slice(state.bMarks[line]! + state.tShift[line]!, state.eMarks[line]!);
}

/**
 * Wrap markdown-it's `table` rule so each table gets its widths from the
 * delimiter row in the live block state; inside a callout, whose body is parsed
 * again as a separate string, that is the only place the row is right. It marks
 * itself because tiptap-markdown runs `setup` on each parse.
 */
export function registerTableWidthsMarkdown(md: MdInstance): void {
  const index = md.block.ruler.__find__('table');
  const rule = md.block.ruler.__rules__[index];
  if (!rule || rule.fn.pnWidths) return;
  const original = rule.fn;
  const wrapped: MdBlockRule = (state, startLine, endLine, silent) => {
    const first = state.tokens.length;
    const ok = original(state, startLine, endLine, silent);
    if (!ok || silent) return ok;
    const widths = widthsFromTableLines(sourceLine(state, startLine), sourceLine(state, startLine + 1));
    // The marker lines sit right under the table, where an HTML comment ends
    // the table: the width one, then the cell colors one. They are consumed
    // here so no comment block is left.
    let tableWidth: number | null = null;
    let fills: TableFills | null = null;
    for (let n = 0; n < 2 && state.line < endLine; n++) {
      const line = sourceLine(state, state.line);
      const width: number | null = tableWidth === null && !fills ? tableWidthFromMarker(line) : null;
      const fill: TableFills | null = width === null && !fills ? tableFillsFromMarker(line) : null;
      if (width === null && !fill) break;
      if (width !== null) tableWidth = width;
      if (fill) fills = fill;
      state.line += 1;
    }
    let row = -1;
    let col = 0;
    for (const token of widths || fills ? state.tokens.slice(first) : []) {
      if (token.type === 'tr_open') { row++; col = 0; }
      if (token.type === 'th_open' || token.type === 'td_open') {
        const width = widths?.[col];
        const fill = fillAt(fills, row, col);
        col++;
        if (width) token.attrSet('colwidth', String(width));
        if (fill) token.attrSet('data-fill', fill);
      }
    }
    if (tableWidth) state.tokens[first]?.attrSet('data-table-width', String(tableWidth));
    return ok;
  };
  wrapped.pnWidths = true;
  md.block.ruler.at('table', wrapped, { alt: rule.alt });
}

/* ------------------------------------------------------------------ */
/* Drag a border                                                       */
/* ------------------------------------------------------------------ */

/** How close to a border, in CSS pixels, the pointer has to be to grab it. */
const HANDLE_REACH = 5;

interface Handle {
  table: number;
  border: number;
  edge: boolean;
  cell: HTMLElement;
  tableEl: HTMLTableElement;
  wrapper: HTMLElement | null;
  x: number;
  rtl: boolean;
}

const resizeKey = new PluginKey('pnColumnResize');

/** A transaction that stores `widths` (null for equal) on every cell of the table at `tablePos`. */
function setTableWidths(tr: Transaction, tablePos: number, widths: readonly number[] | null): Transaction {
  const table = tr.doc.nodeAt(tablePos);
  if (!table || !fitsTableGrid(table)) return tr;
  const map = TableMap.get(table);
  const cells = tableCells(table);
  const seen = new Set<number>();
  for (const pos of map.map) {
    if (seen.has(pos)) continue;
    seen.add(pos);
    const cell = cells.get(pos);
    if (!cell) continue;
    const start = map.colCount(pos);
    const colspan: number = cell.attrs['colspan'] ?? 1;
    const colwidth = widths ? Array.from({ length: colspan }, (_, i) => widths[start + i]!) : null;
    tr.setNodeMarkup(tablePos + 1 + pos, null, { ...cell.attrs, colwidth });
  }
  return tr;
}

/** Set the columns of the table at `tablePos` back to equal widths. */
export function clearTableWidths(view: EditorView, tablePos: number): void {
  view.dispatch(setTableWidths(view.state.tr, tablePos, null));
}

/** The border under the pointer: the end edge of a cell, or its start edge (the border before it). */
function borderAt(view: EditorView, event: PointerEvent): Handle | null {
  const cellEl = (event.target as Element | null)?.closest?.('td, th') as HTMLElement | null;
  if (!cellEl || !view.dom.contains(cellEl)) return null;
  const rect = cellEl.getBoundingClientRect();
  // Most pointer moves sit inside a cell, away from its borders: bail before
  // touching computed styles or ProseMirror positions.
  const nearLeft = Math.abs(event.clientX - rect.left) <= HANDLE_REACH;
  const nearRight = Math.abs(event.clientX - rect.right) <= HANDLE_REACH;
  if (!nearLeft && !nearRight) return null;

  const tableEl = cellEl.closest('table');
  if (!tableEl) return null;
  const rtl = getComputedStyle(tableEl).direction === 'rtl';
  const nearEnd = rtl ? nearLeft : nearRight;
  const nearStart = rtl ? nearRight : nearLeft;

  let $pos;
  try { $pos = view.state.doc.resolve(view.posAtDOM(cellEl, 0)); } catch { return null; }
  for (let depth = $pos.depth; depth > 2; depth--) {
    const role = $pos.node(depth).type.spec['tableRole'];
    if (role !== 'cell' && role !== 'header_cell') continue;
    const tablePos = $pos.before(depth - 2);
    const table = view.state.doc.nodeAt(tablePos);
    if (!table || table.type.spec['tableRole'] !== 'table' || !fitsTableGrid(table)) return null;
    const map = TableMap.get(table);
    const cellPos = $pos.before(depth) - tablePos - 1;
    const first = map.colCount(cellPos);
    const last = first + ($pos.node(depth).attrs['colspan'] ?? 1) - 1;
    const wrapperNode = view.nodeDOM(tablePos);
    const wrapper = wrapperNode instanceof HTMLElement && wrapperNode !== tableEl
      ? wrapperNode
      : tableEl.closest<HTMLElement>('.tableWrapper');
    if (nearEnd) {
      return { table: tablePos, border: last, edge: last === map.width - 1, cell: cellEl, tableEl, wrapper, x: rtl ? rect.left : rect.right, rtl };
    }
    if (nearStart && first > 0) {
      return { table: tablePos, border: first - 1, edge: false, cell: cellEl, tableEl, wrapper, x: rtl ? rect.right : rect.left, rtl };
    }
    return null;
  }
  return null;
}

export function clipToAncestors(element: HTMLElement, box: RectBox) {
  let { top, bottom, left, right } = box;
  let scrollEl: HTMLElement | null = null;
  for (let el = element.parentElement; el && el !== document.documentElement; el = el.parentElement) {
    const cs = getComputedStyle(el);
    const clipX = cs.overflowX !== 'visible';
    const clipY = cs.overflowY !== 'visible';
    if (clipX || clipY) {
      const b = el.getBoundingClientRect();
      if (clipX) {
        left = Math.max(left, b.left + el.clientLeft);
        right = Math.min(right, b.left + el.clientLeft + el.clientWidth);
      }
      if (clipY) {
        top = Math.max(top, b.top + el.clientTop);
        bottom = Math.min(bottom, b.top + el.clientTop + el.clientHeight);
      }
    }
    if (!scrollEl && (cs.overflowY === 'auto' || cs.overflowY === 'scroll' || cs.overflowY === 'overlay')) {
      scrollEl = el;
    }
    if (cs.position === 'fixed') break;
  }
  return { top, bottom, left, right, scrollEl };
}

/** The visible viewport rectangle of a table, clipped to scroll containers and sticky top bars. */
function visibleTableBounds(tableEl: HTMLTableElement): { top: number; bottom: number; left: number; right: number; tableHeight: number } {
  const r = tableEl.getBoundingClientRect();
  let { top, bottom, left, right, scrollEl } = clipToAncestors(tableEl, r);
  if (scrollEl) {
    for (const sticky of scrollEl.querySelectorAll<HTMLElement>('.pn-editor-toolbar, .pn-tagrow, .pn-notice-row')) {
      const cs = getComputedStyle(sticky);
      if (cs.position !== 'sticky' || cs.top === 'auto') continue;
      const sr = sticky.getBoundingClientRect();
      if (sr.height > 0 && sr.bottom > top && sr.bottom < bottom) top = sr.bottom;
    }
  }
  return { top, bottom, left, right, tableHeight: r.height };
}

/** Position the single fixed hover/drag accent line over a table border. */
function placeHandleLine(el: HTMLElement, x: number, edge: boolean, rtl: boolean, tableEl: HTMLTableElement): void {
  const bounds = visibleTableBounds(tableEl);
  if ((bounds.tableHeight > 0 && bounds.bottom <= bounds.top) || x < bounds.left - 2 || x > bounds.right + 2) {
    el.style.display = 'none';
    return;
  }
  const left = edge ? (rtl ? x : x - 3) : x - 1.5;
  el.style.display = '';
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(bounds.top)}px`;
  el.style.height = `${Math.max(0, Math.round(bounds.bottom - bounds.top))}px`;
  el.classList.toggle('is-edge', edge);
}

/** What a drag shows: the column percentages and the table's own width (100 is the note's width). */
interface DragLayout {
  widths: readonly number[];
  tableWidth: number;
  /** pair: a border trades width between its two columns; edge: the whole table scales; column: one column and the table edge move. */
  kind: 'pair' | 'edge' | 'column';
  fine: boolean;
}

/** The key hint that follows the pointer during a drag. */
function dragHint(): HTMLElement {
  const hint = document.createElement('div');
  hint.className = 'pn-col-drag-hint';
  // Read at drag time: editorLinks.ts has the same test, but reads the window as it loads.
  const mac = /Mac|iP(hone|[oa]d)/.test(navigator.platform);
  hint.textContent = i18n.t('editor:table.resizeHint', { shift: 'Shift', alt: mac ? 'Option' : 'Alt' });
  document.body.appendChild(hint);
  return hint;
}

/**
 * Drag a border; each move re-reads the keys. Plain on a border: the pair trades
 * width (dragWidths). Plain on the end edge: the table resizes, columns keep
 * their shares (dragTableWidth). Shift: only the column before the border
 * changes (dragColumn). Alt: whole-percent steps.
 */
function startDrag(
  view: EditorView,
  handle: Handle,
  event: PointerEvent,
  handleEl: HTMLElement | null,
  onDone: () => void,
): (() => void) | null {
  const tableEl = handle.tableEl;
  const table = view.state.doc.nodeAt(handle.table);
  if (!tableEl.isConnected || !table || !fitsTableGrid(table)) return null;
  const count = TableMap.get(table).width;
  const edge = handle.border === count - 1;
  // The table's own width is a share of the wrapper, which is as wide as the note.
  const note = handle.wrapper;
  if (edge && !note) return null;
  const cols = Array.from(tableEl.querySelectorAll<HTMLElement>(':scope > colgroup > col'));
  const stored = tableWidths(table);
  const storedTable = tableWidthOf(table);
  const start = stored ?? Array.from({ length: count }, () => 100 / count);
  const startTable = storedTable ?? 100;
  const rtl = handle.rtl;
  const tablePx = tableEl.getBoundingClientRect().width;
  const notePx = note ? note.getBoundingClientRect().width : tablePx;
  const startX = event.clientX;
  let lastX = startX;
  let lastY = event.clientY;
  // A press with no move is not a drag: committing it would snap an untouched table to the grid.
  let moved = false;
  let finished = false;
  let current: DragLayout = { widths: start, tableWidth: startTable, kind: edge ? 'edge' : 'pair', fine: false };

  // The symmetry guide: dashed where this border would mirror its partner across
  // the table's middle, solid while it sits there. Drawn on document.body because
  // appending into .tableWrapper restyled every cell on WebKitGTK. Only a pair
  // drag has one.
  const target = edge ? null : mirrorEdge(start, handle.border);
  const partner = count - 2 - handle.border;
  const partnerEdge = start.slice(0, partner + 1).reduce((a, w) => a + w, 0);
  const guides: HTMLElement[] = [];
  const guideAt = (percent: number, className: string): HTMLElement | null => {
    if (!note) return null;
    const bounds = visibleTableBounds(tableEl);
    if (bounds.tableHeight > 0 && bounds.bottom <= bounds.top) return null;
    const tableRect = tableEl.getBoundingClientRect();
    const fraction = rtl ? 1 - percent / 100 : percent / 100;
    const x = tableRect.left + fraction * tableRect.width;
    if (x < bounds.left - 2 || x > bounds.right + 2) return null;
    const line = document.createElement('div');
    line.className = className;
    line.style.left = `${Math.round(x)}px`;
    line.style.top = `${Math.round(bounds.top)}px`;
    line.style.height = `${Math.max(0, Math.round(bounds.bottom - bounds.top))}px`;
    document.body.appendChild(line);
    guides.push(line);
    return line;
  };
  if (target !== null) {
    guideAt(target, 'pn-col-guide');
    if (partner !== handle.border) guideAt(partnerEdge, 'pn-col-guide pn-col-guide-partner');
  }
  // A fixed backdrop holds the col-resize cursor and blocks text selection; a
  // cursor class on <html> would restyle every table cell on WebKitGTK.
  const backdrop = document.createElement('div');
  backdrop.className = 'pn-col-resize-backdrop';
  document.body.appendChild(backdrop);
  const hint = dragHint();

  const show = (layout: { widths: readonly number[] | null; tableWidth: number }) => {
    cols.forEach((col, i) => { col.style.cssText = layout.widths ? `width: ${layout.widths[i]}%` : ''; });
    tableEl.style.width = layout.tableWidth < 100 ? `${layout.tableWidth}%` : '';
  };
  const layoutAt = (x: number, keys: { shiftKey: boolean; altKey: boolean }): DragLayout => {
    const dx = (x - startX) * (rtl ? -1 : 1);
    const fine = keys.altKey;
    if (keys.shiftKey && note) {
      const next = dragColumn(start, startTable, handle.border, (dx / notePx) * 100, fine);
      return { ...next, kind: 'column', fine };
    }
    if (edge) return { widths: start, tableWidth: dragTableWidth(startTable, (dx / notePx) * 100, fine) ?? 100, kind: 'edge', fine };
    return { widths: dragWidths(start, handle.border, (dx / tablePx) * 100, target, fine), tableWidth: startTable, kind: 'pair', fine };
  };
  const placeHint = () => {
    hint.style.left = `${Math.max(8, Math.min(lastX + 14, window.innerWidth - hint.offsetWidth - 8))}px`;
    hint.style.top = `${Math.min(lastY + 18, window.innerHeight - hint.offsetHeight - 8)}px`;
  };
  const update = (keys: { shiftKey: boolean; altKey: boolean }) => {
    current = layoutAt(lastX, keys);
    show(current);
    const edgeAt = current.widths.slice(0, handle.border + 1).reduce((a, w) => a + w, 0);
    const matched = current.kind === 'pair' && target !== null && Math.abs(edgeAt - target) < 0.01;
    for (const line of guides) {
      line.style.display = current.kind === 'pair' ? '' : 'none';
      line.classList.toggle('is-matched', matched);
    }
    if (handleEl) {
      const tr = tableEl.getBoundingClientRect();
      const dragX = edge
        ? (rtl ? tr.left : tr.right)
        : tr.left + (rtl ? 1 - edgeAt / 100 : edgeAt / 100) * tr.width;
      placeHandleLine(handleEl, dragX, edge, rtl, tableEl);
    }
    placeHint();
  };
  const move = (ev: PointerEvent) => {
    lastX = ev.clientX;
    lastY = ev.clientY;
    moved = true;
    update(ev);
  };
  const finish = (commit: boolean) => {
    if (finished) return;
    finished = true;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
    backdrop.remove();
    for (const line of guides) line.remove();
    hint.remove();
    onDone();
    let widths = stored;
    let width = storedTable;
    if (commit && current.kind === 'pair') widths = commitWidths(current.widths, current.fine);
    if (commit && current.kind === 'column') widths = effectiveWidths(current.widths);
    if (commit && current.kind !== 'pair') width = current.tableWidth < 100 ? current.tableWidth : null;
    const widthsChanged = JSON.stringify(widths) !== JSON.stringify(stored);
    if (!widthsChanged && width === storedTable) {
      show({ widths: stored, tableWidth: startTable });
      return;
    }
    if (view.isDestroyed) return;
    const tr = view.state.tr;
    if (widthsChanged) setTableWidths(tr, handle.table, widths);
    if (width !== storedTable) {
      const node = tr.doc.nodeAt(handle.table);
      if (node) tr.setNodeMarkup(handle.table, null, { ...node.attrs, tableWidth: width });
    }
    view.dispatch(tr);
  };
  const onUp = () => finish(moved);
  const onCancel = () => finish(false);
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape' && ev.type === 'keydown') {
      ev.preventDefault();
      ev.stopPropagation();
      finish(false);
      return;
    }
    if (ev.key !== 'Shift' && ev.key !== 'Alt') return;
    // A lone Alt press would otherwise move the focus to a browser's menu bar on Windows.
    ev.preventDefault();
    update(ev);
  };

  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  placeHint();
  return () => finish(false);
}

/**
 * Drag a column border or the table's end edge (startDrag has the keys). Mouse
 * and pen only: a finger drag in the editor scrolls. Hover puts one accent line
 * on document.body and the cursor on the hovered cell alone, never per-cell
 * decorations or a `.ProseMirror` class (they restyled every cell on WebKitGTK).
 */
export function columnResizePlugin(): Plugin {
  let active: Handle | null = null;
  let cursorCell: HTMLElement | null = null;
  let handleEl: HTMLElement | null = null;
  let abortDrag: (() => void) | null = null;

  const setCursorCell = (cell: HTMLElement | null) => {
    if (cursorCell === cell) return;
    cursorCell?.classList.remove('pn-col-resize-cell');
    cell?.classList.add('pn-col-resize-cell');
    cursorCell = cell;
  };

  const clearHover = () => {
    active = null;
    setCursorCell(null);
    if (handleEl) handleEl.style.display = 'none';
  };

  const showHover = (next: Handle | null) => {
    if (!next) {
      if (active || cursorCell) clearHover();
      return;
    }
    const sameBorder = active?.table === next.table && active?.border === next.border && Math.abs(active.x - next.x) < 1;
    active = next;
    setCursorCell(next.cell);
    if (!sameBorder && handleEl) {
      placeHandleLine(handleEl, next.x, next.edge, next.rtl, next.tableEl);
    }
  };

  return new Plugin({
    key: resizeKey,
    view() {
      const el = document.createElement('div');
      el.className = 'pn-col-resize-handle';
      el.setAttribute('aria-hidden', 'true');
      el.style.display = 'none';
      document.body.appendChild(el);
      handleEl = el;
      const onScroll = () => {
        if (!abortDrag && active) clearHover();
      };
      window.addEventListener('scroll', onScroll, true);
      return {
        update(_view, prevState) {
          if (!abortDrag && active && _view.state.doc !== prevState.doc) clearHover();
        },
        destroy() {
          window.removeEventListener('scroll', onScroll, true);
          abortDrag?.();
          clearHover();
          el.remove();
          if (handleEl === el) handleEl = null;
        },
      };
    },
    props: {
      handleDOMEvents: {
        pointermove(view, event) {
          if (!view.editable || event.pointerType === 'touch' || abortDrag) return false;
          showHover(borderAt(view, event));
          return false;
        },
        pointerleave() {
          if (!abortDrag) clearHover();
          return false;
        },
        pointerdown(view, event) {
          if (!view.editable || event.pointerType === 'touch' || event.button !== 0 || !active || abortDrag) return false;
          event.preventDefault();
          const current = active;
          setCursorCell(null);
          abortDrag = startDrag(view, current, event, handleEl, () => {
            abortDrag = null;
            clearHover();
          });
          return true;
        },
        mousedown(_view, event) {
          if (!active && !abortDrag) return false;
          event.preventDefault();
          return true;
        },
      },
    },
  });
}
