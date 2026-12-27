import type { Line, Text } from '@codemirror/state';
import type { VimEngineState } from './state';
import type { LastVisualState, VisualSize, VisualState } from './types';
import { blockSlice, charEndAt, colFromDisplayCol, displayColOf, type BlockSlice } from './unicode';

/** A selection as operators need it. */
export interface VisualBounds {
  mode: VisualState['mode'];
  startLine: number;
  endLine: number;
  /** The upper end, where the caret goes first. After `V` that is the line's start when the selection was begun there. */
  start: number;
  /** `[from, to)`: whole lines after `V`, and from `v` the line break too when it ends past the last character. For a block its two corners. */
  from: number;
  to: number;
  /** A block's first and last display column; after `$` the last is the end of its longest line. */
  left: number;
  right: number;
  dollarSticky: boolean;
}

/** The first and the last display column of the character at `pos`; a line's end has one. */
function columnsAt(doc: Text, pos: number, tabstop: number): [number, number] {
  const { from, text } = doc.lineAt(pos);
  const first = displayColOf(text, pos - from, tabstop);
  if (pos - from >= text.length) return [first, first];
  return [first, Math.max(first, displayColOf(text, charEndAt(text, pos - from), tabstop) - 1)];
}

/** The display columns a block goes over: endless after `$`. */
export function blockColumns(doc: Text, vis: VisualState, tabstop: number): { left: number; right: number } {
  const [anchor, head] = [vis.anchor, vis.head].map((pos) => columnsAt(doc, Math.min(pos, doc.length), tabstop)) as [[number, number], [number, number]];
  const left = vis.again !== undefined ? anchor[0] : Math.min(anchor[0], head[0]);
  if (vis.dollarSticky) return { left, right: Infinity };
  return { left, right: vis.again ? left + vis.again - 1 : Math.max(anchor[1], head[1]) };
}

/** What a block has of each of its lines. */
export function blockRows(doc: Text, { startLine, endLine, left, right }: Pick<VisualBounds, 'startLine' | 'endLine' | 'left' | 'right'>, tabstop: number): (BlockSlice & { line: Line })[] {
  const rows = [];
  for (let n = startLine; n <= Math.min(endLine, doc.lines); n++) {
    const line = doc.line(n);
    rows.push({ line, ...blockSlice(line.text, left, right, tabstop) });
  }
  return rows;
}

export function visualBounds(doc: Text, vis: VisualState, tabstop: number): VisualBounds {
  const [anchor, head] = [Math.min(vis.anchor, doc.length), Math.min(vis.head, doc.length)];
  const [lo, hi] = [Math.min(anchor, head), Math.max(anchor, head)];
  const [first, last] = [doc.lineAt(lo), doc.lineAt(hi)];
  const { mode, dollarSticky } = vis;
  const lines = { mode, dollarSticky, startLine: first.number, endLine: last.number, left: 0, right: 0 };
  if (mode === 'visual-line') {
    // Selected again for `.`, it begins at the caret.
    return { ...lines, start: vis.again === undefined && doc.lineAt(anchor).number === first.number ? first.from : lo, from: first.from, to: last.to };
  }
  if (mode === 'visual') {
    const past = hi === last.to;
    return { ...lines, start: lo, from: lo, to: past ? Math.min(hi + 1, doc.length) : last.from + charEndAt(last.text, hi - last.from) };
  }
  const { left, right } = blockColumns(doc, vis, tabstop);
  let end = right;
  if (dollarSticky) {
    end = 0;
    for (let n = first.number; n <= last.number; n++) end = Math.max(end, displayColOf(doc.line(n).text, doc.line(n).length, tabstop));
  }
  const from = first.from + colFromDisplayCol(first.text, left, tabstop, false);
  const to = last.from + colFromDisplayCol(last.text, end, tabstop, false);
  return { ...lines, start: from, from, to, left, right: end };
}

/** The size vim goes by when it selects as much again: lines, and columns (see `VisualSize`). */
function sizeOf(doc: Text, vis: VisualState, b: VisualBounds, tabstop: number): VisualSize {
  const lines = b.endLine - b.startLine + 1;
  if (b.dollarSticky) return { mode: b.mode, lines, cols: Infinity };
  if (b.mode === 'visual-block') return { mode: b.mode, lines, cols: b.right - b.left + 1 };
  const [lo, hi] = [Math.min(vis.anchor, vis.head), Math.max(vis.anchor, vis.head)];
  const last = columnsAt(doc, Math.min(hi, doc.length), tabstop)[1];
  return { mode: b.mode, lines, cols: lines > 1 ? last : last - columnsAt(doc, Math.min(lo, doc.length), tabstop)[0] + 1 };
}

/**
 * The first and the last column of what an operator works on, as vim has them, which `A` asks for. After `$`
 * and for `.` they stay those of the last one, and over several lines the first one does.
 */
function areaCols(doc: Text, vis: VisualState, b: VisualBounds, { areaCols: before, options: { tabstop } }: { areaCols: [number, number]; options: { tabstop: number } }): [number, number] {
  if (b.mode === 'visual-block') return [b.left, b.right];
  if (b.dollarSticky || vis.again !== undefined) return before;
  const anchor = b.mode === 'visual-line' ? doc.lineAt(vis.anchor).from : vis.anchor;
  const last = columnsAt(doc, Math.max(anchor, vis.head), tabstop)[1];
  return [b.startLine === b.endLine ? columnsAt(doc, Math.min(anchor, vis.head), tabstop)[0] : before[0], last];
}

/** What stays of an area an operator took. A `$` before `v` counts as one within it. */
export function measured(doc: Text, vis: VisualState, bounds: VisualBounds, vim: Pick<VimEngineState, 'areaCols' | 'desiredCol' | 'options'>): Pick<VimEngineState, 'areaCols'> & { lastSize: VisualSize } {
  const b = { ...bounds, dollarSticky: bounds.dollarSticky || (vim.desiredCol === Infinity && vis.again === undefined) };
  return { lastSize: sizeOf(doc, vis, b, vim.options.tabstop), areaCols: areaCols(doc, vis, b, vim) };
}

/** The selection as `gv` and the marks `<` and `>` need it: lines and columns, and the column wanted when it ended. */
export function visualArea(doc: Text, vis: VisualState, desiredCol: number): LastVisualState {
  const [a, h] = [Math.min(vis.anchor, doc.length), Math.min(vis.head, doc.length)];
  const [aLine, hLine] = [doc.lineAt(a), doc.lineAt(h)];
  return { mode: vis.mode, startLine: aLine.number, startCol: a - aLine.from, endLine: hLine.number, endCol: h - hLine.from, dollarSticky: vis.dollarSticky, desiredCol };
}

/** The line and the column of a mark `<` or `>`, as vim tells them apart; the line may be gone. */
export function visualEnd(last: LastVisualState, name: '<' | '>'): { line: number; col: number } | null {
  const [a, b] = [{ line: last.startLine, col: last.startCol }, { line: last.endLine, col: last.endCol }];
  const forward = a.line < b.line || (a.line === b.line && a.col < b.col);
  const at = a.line > 0 && ((name === '<') === forward || b.line === 0) ? a : b;
  return at.line > 0 ? at : null;
}

/** The first and the last place of the last selection: whole lines after `V`. */
export function visualMark(doc: Text, last: LastVisualState, name: '<' | '>'): number | null {
  const at = visualEnd(last, name);
  if (!at || at.line > doc.lines) return null;
  const { from, to, length } = doc.line(Math.max(1, at.line));
  if (last.mode === 'visual-line') return name === '<' ? from : to;
  return from + Math.min(at.col, length);
}

const utf8 = new TextEncoder();

/**
 * What vim shows of a selection ('showcmd'): its lines, `lines`x`columns` of a block, and within one line
 * the characters, then the bytes where those are more. A line's end counts as one.
 */
export function selectionSize(doc: Text, vis: VisualState, tabstop: number): string {
  const [anchor, head] = [Math.min(vis.anchor, doc.length), Math.min(vis.head, doc.length)];
  const [lo, hi] = [Math.min(anchor, head), Math.max(anchor, head)];
  const [{ number, from, text }, last] = [doc.lineAt(lo), doc.lineAt(hi)];
  const lines = last.number - number + 1;
  if (vis.mode === 'visual-block') {
    // `$` takes the longest line, and shows how far the caret's goes.
    const corner = vis.dollarSticky ? doc.lineAt(head).to : head;
    const { left, right } = blockColumns(doc, { ...vis, head: corner, dollarSticky: false }, tabstop);
    return `${lines}x${right - left + 1}`;
  }
  if (vis.mode === 'visual-line' || lines > 1) return String(lines);
  let [chars, at] = [0, lo - from];
  for (; at <= hi - from && at < text.length; at = charEndAt(text, at)) chars++;
  const end = hi === last.to ? 1 : 0;
  const bytes = utf8.encode(text.slice(lo - from, at)).length;
  return bytes === chars ? String(chars + end) : `${chars + end}-${bytes + end}`;
}
