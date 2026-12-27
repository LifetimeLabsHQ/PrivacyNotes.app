import { EditorSelection, type EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { vimStateField } from './state';
import { charAt, charDisplayWidth, colFromDisplayCol, displayColOf, isBlankChar, prevCharPos } from './unicode';

/**
 * The rows a long line is wrapped into: what `gj`, `gk`, `g0`, `g^`, `gm` and
 * `g$` go by. They come from the browser's layout; text that is not drawn, and
 * all of it without a layout, is wrapped by its characters' widths.
 */
export interface ScreenRow {
  from: number;
  /** Where the next row begins, or the line's end. */
  to: number;
}

/** How many characters fit in a row. */
export function columnsOf(view: EditorView | undefined, fallback: number): number {
  const width = view?.contentDOM?.clientWidth ?? 0;
  return width > 0 ? Math.max(1, Math.floor(width / (view!.defaultCharacterWidth || 8) + 0.01)) : fallback;
}

/** Where the rows of a line begin: words stay whole when `byWords`, as the browser keeps them. */
function rowStarts(text: string, columns: number, tabstop: number, byWords: boolean): number[] {
  const starts = [0];
  let col = 0;
  let word = 0;
  for (let i = 0; i < text.length;) {
    const ch = charAt(text, i);
    const width = charDisplayWidth(ch, col, tabstop);
    const row = starts.at(-1)!;
    if (col + width > columns && i > row) {
      starts.push(byWords && word > row ? word : i);
      i = starts.at(-1)!;
      col = 0;
      continue;
    }
    col += width;
    i += ch.length;
    if (isBlankChar(ch)) word = i;
  }
  return starts;
}

/** The row `pos` is on. */
export function rowAt(state: EditorState, view: EditorView | undefined, pos: number): ScreenRow {
  const line = state.doc.lineAt(pos);
  // Plain text that fits the width is one row: nothing has to be drawn to tell, which a macro would pay for each time.
  if (line.length < columnsOf(view, 0) - 2 && /^[ -~]*$/.test(line.text)) return { from: line.from, to: line.to };
  const isLaidOut = (view?.scrollDOM?.clientHeight ?? 0) > 0;
  if (isLaidOut && view!.coordsAtPos(pos)) {
    const at = EditorSelection.cursor(pos, 1);
    const from = view!.moveToLineBoundary(at, false).head;
    const to = view!.moveToLineBoundary(at, true).head;
    if (from <= pos && to >= pos && from >= line.from && to <= line.to) return { from, to };
  }
  const { options, defaultColumns } = state.field(vimStateField);
  const starts = rowStarts(line.text, columnsOf(isLaidOut ? view : undefined, defaultColumns), options.tabstop, isLaidOut);
  const n = starts.filter((start) => start <= pos - line.from).length - 1;
  return { from: line.from + starts[n]!, to: line.from + (starts[n + 1] ?? line.length) };
}

/** The place at column `col` of a row, or its last one. `free` may stand behind the line's last character. */
export function placeInRow(state: EditorState, row: ScreenRow, col: number, free: boolean): number {
  const { from, to, text } = state.doc.lineAt(row.from);
  const { tabstop } = state.field(vimStateField).options;
  const at = colFromDisplayCol(text, displayColOf(text, row.from - from, tabstop) + col, tabstop, !free);
  return from + (row.to < to && from + at >= row.to ? prevCharPos(text, row.to - from) : at);
}

/**
 * `gj` and `gk`: `count` rows down or up from `head` for a caret that wants
 * column `wanted` of its line. One that wants the end keeps to the end of the
 * rows. Too far, it goes as far as it can and fails.
 */
export function moveByRows(state: EditorState, view: EditorView | undefined, head: number, down: boolean, count: number, wanted: number, free: boolean): { head: number; desiredCol: number; failed: boolean } {
  const { doc } = state;
  const { options, defaultColumns } = state.field(vimStateField);
  const columnOf = (pos: number) => {
    const { from, text } = doc.lineAt(pos);
    return displayColOf(text, pos - from, options.tabstop);
  };
  let row = rowAt(state, view, head);
  const last = columnsOf(view, defaultColumns) - 1;
  const col = Math.max(0, Math.min(last, wanted - columnOf(row.from)));
  let left = count;
  for (; left > 0; left--) {
    const line = doc.lineAt(row.from);
    const inLine = down ? row.to < line.to : row.from > line.from;
    if (!inLine && line.number === (down ? doc.lines : 1)) break;
    const next = down ? (inLine ? row.to : line.to + 1) : inLine ? line.from + prevCharPos(line.text, row.from - line.from) : line.from - 1;
    const to = rowAt(state, view, next);
    if (to.from === row.from) break;
    row = to;
  }
  return { head: placeInRow(state, row, col, free), desiredCol: wanted === Number.POSITIVE_INFINITY ? wanted : columnOf(row.from) + col, failed: left > 0 };
}
