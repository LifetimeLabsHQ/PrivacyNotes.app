import type { ChangeSpec, Line, Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { InsertSessionState, MarkPos, OperatorKind } from './types';
import { vimStateEffect, type VimEngineState } from './state';
import { charDisplayWidth, charEndAt, clampNormalCol, colFromDisplayCol, displayColOf, isBlankChar, openColumn, prevCharPos } from './unicode';
import { placeAt } from './marks';
import { linesNote, saying } from './lineNotes';
import { blanks, lastCharOn, leadingWhitespace, lineIndentCols, shiftNote } from './formatters';
import { markAt, type SavedLines } from './lineChanges';
import { changeNothing, commitChange, placeCaret } from './undoStep';
import { hasNoLines } from './undoTree';
import { blockRows, type VisualBounds } from './visualArea';

/** What insert mode keeps of the block whose first line is typed on. */
export type Block = NonNullable<InsertSessionState['blockInsert']>;

const spaces = (n: number) => ' '.repeat(Math.max(0, n));

/** The block as a register holds it: a character it has only in part is spaces, and so is all of a line that ends before it. */
export function blockText(doc: Text, b: VisualBounds, tabstop: number): { text: string; width: number } {
  const full = b.right - b.left + 1;
  const rows = blockRows(doc, b, tabstop).map((r) =>
    r.width < b.left ? spaces(full) : spaces(r.first) + r.line.text.slice(r.innerFrom, r.innerTo) + spaces(r.last));
  return { text: rows.join('\n'), width: b.dollarSticky && full > 1 ? full - 1 : full };
}

/**
 * One change for the whole block, the caret at its start. `end` is the column of the mark `]` on the last
 * line, when it is not the block's; `dot` is the mark `.`, when it is not the start of the first line. The
 * lines `broken` in two by `r<CR>` push the marks below them down, one after the other, but in vim not
 * those on the very next line.
 */
function changeBlock(view: EditorView, b: VisualBounds, name: string, changes: ChangeSpec[], { end, dot, broken = [], always = false, isolate, message = null }: { end?: number; dot?: number; broken?: number[]; always?: boolean; isolate?: 'before'; message?: VimEngineState['message'] }): void {
  const { doc } = view.state;
  const first = doc.line(b.startLine);
  const col = end ?? b.to - doc.line(b.endLine).from;
  const added = broken.length;
  if (changes.length > 0) {
    const lines = b.endLine - b.startLine + 1;
    commitChange(view, name, { changes, start: b.start, isolate, lines: [{ first: b.startLine, countA: lines, countB: lines + added, ...(added > 0 ? { only: 'undo' } : {}) }, ...broken.map((n, i): SavedLines => ({ first: n + i + 2, countA: 0, countB: 1, only: 'marks' }))] });
  } else changeNothing(view, name, b.startLine, b.endLine, b.start);
  const after = view.state.doc;
  const last = b.endLine + added;
  placeCaret(view, b.start, {
    marks: {
      '[': { pos: b.start },
      ']': { pos: col === Infinity ? lastCharOn(after, last) : placeAt(after, last, col) },
      ...(changes.length > 0 || always ? { '.': { pos: dot ?? first.from } } : {}),
    },
    ...saying(message),
  });
}

/** Takes the block out. A tab or a wide character it has in part leaves spaces. `toType` when text goes in its place. */
export function deleteBlock(view: EditorView, vim: VimEngineState, b: VisualBounds, toType = false): void {
  const rows = blockRows(view.state.doc, b, vim.options.tabstop);
  // Also where all lines end before the block, vim takes it for a change.
  const changes = rows.filter((r) => r.to > r.from).map((r) => ({ from: r.line.from + r.from, to: r.line.from + r.to, insert: spaces(r.before + r.after) }));
  // From a note without lines nothing goes, and no mark is set.
  if (hasNoLines(view.state)) return changeNothing(view, 'block-delete', b.startLine, b.endLine, b.start);
  changeBlock(view, b, 'block-delete', changes, { end: b.start - rows[0]!.line.from, ...(toType ? { isolate: 'before' } : {}) });
  const at = b.start + rows[0]!.before;
  const { from, text } = view.state.doc.lineAt(at);
  placeCaret(view, at, { marks: { '.': { pos: vim.insertSession && !toType ? at : from + clampNormalCol(text, at - from) } } }, toType);
}

/** `r` over a block: the character over every cell the lines have there. */
export function replaceBlock(view: EditorView, vim: VimEngineState, b: VisualBounds, ch: string): void {
  const rows = blockRows(view.state.doc, b, vim.options.tabstop).filter((r) => r.to > r.from);
  const changes = rows.map((r) => {
    const cells = Math.min(b.right + 1, r.width) - b.left;
    const wide = charDisplayWidth(ch, 0, vim.options.tabstop) > 1 && ch > '\x7f';
    const odd = wide && cells % 2 === 1 && r.width > b.right ? 1 : 0;
    const insert = ch === '\n' ? spaces(r.before) + ch : spaces(r.before) + ch.repeat(wide ? Math.floor(cells / 2) : cells) + spaces(r.after + odd);
    return { from: r.line.from + r.from, to: r.line.from + r.to, insert };
  });
  changeBlock(view, b, 'block-replace', changes, { dot: b.start, always: true, broken: ch === '\n' ? rows.map((r) => r.line.number) : [] });
}

/** Changes the characters the block has whole, as `gU` does. */
export function changeInBlock(view: EditorView, vim: VimEngineState, b: VisualBounds, name: OperatorKind, change: (text: string) => string): void {
  const changes = blockRows(view.state.doc, b, vim.options.tabstop).flatMap((r) => {
    const text = r.line.text.slice(r.innerFrom, r.innerTo);
    const insert = change(text);
    return insert === text ? [] : [{ from: r.line.from + r.innerFrom, to: r.line.from + r.innerTo, insert }];
  });
  changeBlock(view, b, name, changes, { message: linesNote(b.endLine - b.startLine + 1, 'lines changed') });
}

/** `>` and `<` over a block: the text from its left edge on moves, over the blanks there. */
export function shiftBlock(view: EditorView, vim: VimEngineState, b: VisualBounds, op: '>' | '<', count: number): void {
  const { tabstop, shiftwidth } = vim.options;
  const amount = count * (shiftwidth || tabstop);
  const changes = blockRows(view.state.doc, b, tabstop).flatMap(({ line, from, width }) => {
    const { text } = line;
    if (width < b.left || text === '') return [];
    let end = from;
    while (isBlankChar(text[end] ?? '')) end++;
    const textCol = displayColOf(text, end, tabstop);
    let start = op === '>' ? from : end;
    if (op === '>') {
      while (start > 0 && isBlankChar(text[start - 1]!)) start--;
      const col = displayColOf(text, start, tabstop);
      return [{ from: line.from + start, to: line.from + end, insert: blanks(col, textCol - col + amount, vim.options) }];
    }
    // What stands before the new column stays as it is; a tab over it becomes spaces.
    const col = textCol - Math.min(Math.max(0, textCol - b.left), amount);
    if (col === textCol) return [];
    while (start > 0 && displayColOf(text, start, tabstop) > col) start--;
    return [{ from: line.from + start, to: line.from + end, insert: spaces(col - displayColOf(text, start, tabstop)) }];
  });
  changeBlock(view, b, op, changes, { end: Infinity, message: shiftNote(b.endLine - b.startLine + 1, op, count) });
  if (changes.length === 0) view.dispatch({ effects: vimStateEffect.of({ marks: { '.': { pos: view.state.doc.line(b.startLine).from } } }) });
}

/** Where `I`, `A` or `c` over a block types, and what its other lines need when insert mode ends. */
export function openBlock(view: EditorView, vim: VimEngineState, b: VisualBounds, kind: 'I' | 'A' | 'c'): { pos: number; block: Block } {
  let line = view.state.doc.line(b.startLine);
  let pos = kind === 'c' ? view.state.selection.main.head : b.start;
  if (kind === 'A') {
    const [row] = blockRows(view.state.doc, { ...b, endLine: b.startLine }, vim.options.tabstop);
    pos = line.from + row!.to;
    if (!b.dollarSticky && row!.width <= b.right) {
      const fill = b.right + 1 - row!.width;
      // Vim types these spaces one by one: the mark `.` is at the last.
      commitChange(view, 'block-append', { changes: { from: line.to, insert: spaces(fill) }, start: pos, isolate: 'before', patch: { marks: { '.': { pos: line.to + fill - 1 } } } });
      line = view.state.doc.line(b.startLine);
      pos = line.to;
    }
  }
  const { startLine, endLine, left, right, dollarSticky } = b;
  const col = pos - line.from;
  const { doc } = view.state;
  const width = Math.max(...Array.from({ length: endLine - startLine + 1 }, (_, i) => doc.line(startLine + i)).map(({ text }) => displayColOf(text, text.length, vim.options.tabstop)));
  return { pos, block: { mode: kind, startLine, endLine, left, right, dollarSticky, start: b.start - line.from, indent: leadingWhitespace(line.text).length, indentCols: lineIndentCols(line.text, vim.options.tabstop), col, length: line.length, width, at: { line: startLine, col } } };
}

type FirstLine = Pick<Line, 'from' | 'number' | 'text' | 'length'>;

/** The lines the block has. */
export const linesOfBlock = ({ lines, startLine, endLine }: Block): number[] =>
  lines ?? Array.from({ length: endLine - startLine + 1 }, (_, i) => startLine + i);

/** How much further the first line's text starts: an indent that changed meanwhile is no part of what was typed. */
export function indentShift(block: Block, first: FirstLine, startPos: number): number {
  const wider = leadingWhitespace(first.text).length - block.indent;
  return (block.mode === 'c' ? block.col > block.indent : wider > 0 && startPos > first.from + block.indent) ? wider : 0;
}

/** The characters of `text` that have cells in the columns `left` to `right`; `beyond` when the last one goes on after them, or the text ends before. */
function charsIn(text: string, left: number, right: number, tabstop: number): { from: number; size: number; beyond: boolean } {
  const from = colFromDisplayCol(text, left, tabstop, false);
  let to = from;
  while (to < text.length && displayColOf(text, to, tabstop) <= right) to = charEndAt(text, to);
  return { from, size: to - from, beyond: displayColOf(text, to, tabstop) !== right + 1 };
}

/**
 * What was typed on the block's first line: `grown` long from the column `from` on, for the display column
 * `col` of the others. Vim looks for the block again on the line as it is now, and takes what is there more than there was.
 */
export function typedOnFirst(block: Block, first: FirstLine, startPos: number, tabstop: number): { mode: Block['mode']; start: number; from: number; col: number; grown: number } | null {
  const { text, length } = first;
  const { start, at, dollarSticky, drift = 0 } = block;
  const shift = indentShift(block, first, startPos);
  const begun = startPos - first.from;
  const here = block.mode !== 'c' && at.line === first.number;
  let { mode } = block;
  let from = block.mode === 'c' ? block.col + shift : start + shift;
  let behind = block.length - block.col;
  let col = mode === 'A' ? block.right + 1 : block.left;
  let back = 0;
  let moved = false;
  if (mode !== 'c') {
    let size = (mode === 'A' ? block.col : block.length) - start;
    let left = block.left + drift;
    if (here && !dollarSticky && shift === 0 && (mode === 'I' ? at.col > start : at.col <= start)) {
      // An arrow key took the typing elsewhere before it began, or to the block's start: there the others get it.
      const t = displayColOf(text, at.col, tabstop);
      behind += (mode === 'A' ? size : 0) - (t - left);
      moved = true;
      mode = 'I';
      left = t;
      col = t - drift;
    }
    // A wider indent takes the block along when the typing was behind it.
    const indent = leadingWhitespace(text).length;
    const wider = shift > 0 && from > indent ? displayColOf(text, indent, tabstop) - block.indentCols : 0;
    const area = charsIn(text, left + wider, (dollarSticky ? block.width : block.right) + drift + wider, tabstop);
    if (!dollarSticky || area.size < size) {
      if (mode === 'A') behind += area.size - size;
      from = area.from;
      size = area.size - (mode === 'A' && area.beyond ? 1 : 0);
    }
    if (mode === 'A') {
      from += size;
      if (dollarSticky) {
        // Behind `$` the others get it at their ends, or as far before the end of the longest as the typing went back.
        back = begun >= 0 && begun <= length ? Math.max(0, block.col - begun) : 0;
        if (back > 0 && block.width <= back) return null;
        from -= back;
        col = back > 0 ? block.width - back : Infinity;
      }
    }
    from = Math.min(from, length);
  }
  const grown = length - from - behind - back;
  return behind < 0 || grown <= 0 ? null : { mode, start: moved ? at.col : here ? Math.min(start, at.col) : start, from, col, grown };
}

/**
 * Whether the block's lines are where an edit from outside left them, and nothing but typing happened on
 * the first one since it was changed. After any other key its columns are not those vim would count in,
 * and text nobody typed would be copied.
 */
export function onlyTyped({ around, total }: Block, { text }: Line, { lines }: Text, typed: ReturnType<typeof typedOnFirst>): boolean {
  if (total !== undefined && lines !== total) return false;
  if (!around) return true;
  const { before, behind, off } = around;
  const grown = typed?.grown ?? 0;
  return (!typed || typed.from === before.length + off) && text.length === before.length + grown + behind.length && text.startsWith(before) && text.endsWith(behind);
}

/**
 * When insert mode ends: what the block's first line grew by goes into its other lines too. Null when
 * there is nothing to copy, or after `I` and `A` with the caret on another line. The caret `stepsBack` first.
 */
export function fillBlock(view: EditorView, vim: VimEngineState, { blockInsert: block, startPos, ended }: InsertSessionState, head: number, stepsBack: boolean): { caret: number | null; end: number | null; dot: MarkPos | null } | null {
  const { doc } = view.state;
  const { tabstop } = vim.options;
  if (!block) return null;
  const first = doc.line(Math.min(block.startLine, doc.lines));
  const isChange = block.mode === 'c';
  if (!isChange && doc.lineAt(head).number !== first.number) return null;
  const what = typedOnFirst(block, first, startPos, tabstop);
  if (!what || !onlyTyped(block, first, doc, what)) return null;
  const { mode, from, col, grown } = what;
  const typed = first.text.slice(from, from + grown);
  // With lines joined meanwhile the block may end behind the text: then nothing is copied, and only the caret goes back.
  if (!isChange && block.endLine > doc.lines) return { caret: first.from + clampNormalCol(first.text, what.start), end: null, dot: null };
  const changes: { from: number; to: number; insert: string }[] = [];
  let end: number | null = null;
  for (const n of linesOfBlock(block).slice(1)) {
    if (n > doc.lines) break;
    const line = doc.line(n);
    const width = displayColOf(line.text, line.length, tabstop);
    const place = openColumn(line.text, mode === 'A' && block.dollarSticky ? Math.min(col, width) : col, tabstop);
    end = null;
    if (mode !== 'A' && place.from === line.length && place.before > 0) continue;
    changes.push({ from: line.from + place.from, to: line.from + place.to, insert: spaces(place.before) + typed + spaces(place.after) });
    end = place.from + place.before + grown + place.after;
  }
  // `c` saved all its lines when it deleted the block; else those behind the first are saved now, short ones too, and also when there is none.
  const count = isChange ? 1 : Math.min(block.endLine, doc.lines) - first.number;
  // After a move that is an undo step of its own.
  const start = stepsBack ? first.from + prevCharPos(first.text, head - first.from) : head;
  const isolate = ended && !isChange ? 'before' : 'none';
  if (changes.length > 0 || !isChange) commitChange(view, isChange ? 'block-fill' : 'block-insert', { changes, start, isolate, lines: [{ first: first.number + (isChange ? 0 : 1), countA: count, countB: count, only: 'undo' }] });
  const after = view.state.doc;
  return {
    caret: isChange ? null : first.from + clampNormalCol(first.text, what.start),
    end: isChange || end === null ? null : placeAt(after, block.endLine, end),
    // One line changed is a change like any other.
    dot: isChange && block.endLine === first.number ? null : markAt(after, { line: first.number + 1, col: 0 }),
  };
}
