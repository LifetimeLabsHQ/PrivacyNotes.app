import type { Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { OperatorKind, OperatorRange, VimHostCallbacks } from './types';
import { RegisterBank } from './registers';
import { vimStateEffect, type VimEngineState } from './state';
import { charEndAt, clampNormalCol, displayColOf, inCase, prevCharPos } from './unicode';
import { inIndent, keptCol, lineCaret } from './motions';
import { crossesLines } from './options';
import { charBeside, Walk } from './textWalk';
import { linesFrom, markAt, noneLeft } from './lineChanges';
import { placeAt } from './marks';
import { linesNote, noLinesNote, saying, saysSize, yankNote } from './lineNotes';
import { changeNothing, commitChange, keepLine, placeCaret } from './undoStep';
import { hasNoLines } from './undoTree';
import {
  lastCharOn,
  autoIndentLines,
  executeJoinLines,
  putFormatted,
  leadingWhitespace,
  lineIndentCols,
  makeIndent,
  shiftLines,
} from './formatters';

export { executeJoinLines };

export interface OperatorOutcome {
  enterInsert: boolean;
  insertPos: number;
  autoIndentLine?: number | null;
  autoIndentUntouched?: boolean;
  /** Its register takes no text: it left the note as it was, and the keys behind it are dropped. */
  refused?: boolean;
}

const rot13 = (text: string) => text.replace(/[a-z]/gi, (c) => {
  const a = c <= 'Z' ? 65 : 97;
  return String.fromCharCode(((c.charCodeAt(0) - a + 13) % 26) + a);
});

/** `gu`, `gU`, `g~` and `g?` on a piece of text. */
export function changeCase(op: 'gu' | 'gU' | 'g~' | 'g?', text: string): string {
  if (op === 'g?') return rot13(text);
  return inCase(text, op === 'gu' ? 'lower' : op === 'gU' ? 'upper' : 'other');
}

/** The last character before `to`: of a line break the one in front of it, but on an empty line. */
export function lastBefore(doc: Text, to: number): number {
  const at = new Walk(doc, to);
  at.stepBack();
  if (at.char === '' && !at.atLineStart) at.stepBack();
  return at.pos;
}

/** The place before `to`, as vim steps back: from a line's start to behind the last character of the one before. An empty line that is `taken` too is the end itself. */
function placeBefore(doc: Text, to: number, taken: boolean): number {
  const line = doc.lineAt(to);
  if (to > line.from) return line.from + prevCharPos(line.text, to - line.from);
  return line.number === 1 || taken ? to : to - 1;
}

/**
 * How far `g~` and its like go with a motion that went nowhere. Vim ends one place before: at a line's
 * start that is on the line above, which takes the whole line, and in the first line there is none.
 */
function endOfNothing(doc: Text, at: number): number {
  const { from, to, text, number } = doc.lineAt(at);
  if (at > from) return at;
  return number === 1 ? from + charEndAt(text, 0) : to;
}

const KEEPS_LINE: ReadonlySet<OperatorKind> = new Set<OperatorKind>(['d', 'c', '>', '<', 'gu', 'gU', 'g~', 'g?', 'gq', 'gw']);

/** Apply an operator (`d`, `c`, `y`, `>`, `<`, `=`, `gu`, `gU`, `g~`, `gq`) over a range. */
export function applyOperatorRange(
  view: EditorView,
  vim: VimEngineState,
  registers: RegisterBank,
  op: OperatorKind,
  range: OperatorRange,
  regName: string | null,
  shiftTimes = 1,
  callbacks?: VimHostCallbacks,
): OperatorOutcome {
  const { doc } = view.state;
  const lo = Math.max(0, Math.min(range.from, range.to));
  const hi = Math.min(doc.length, Math.max(range.from, range.to));
  const start = range.start ?? lo;
  const startLine = doc.lineAt(lo).number;
  const endLine = range.endLine ?? doc.lineAt(range.linewise || hi === lo ? hi : hi - 1).number;
  const done = (): OperatorOutcome => ({ enterInsert: false, insertPos: view.state.selection.main.head });
  const none = hasNoLines(view.state);
  const at = doc.lineAt(lo);
  const nothing = op === 'd' && !!range.inclusive && hi === lo && at.length === 0;
  // Behind the last character, after `<C-\\><C-o>`, there is an empty text to take.
  const takesEmpty = hi === lo && !range.linewise && !range.exact && at.length > 0 && lo === at.to;
  if (KEEPS_LINE.has(op) && !nothing && startLine === endLine && !none && (range.linewise || op === 'gq' || op === 'gw' || doc.lineAt(hi).number === startLine)) keepLine(view, op === 'gq' || op === 'gw' ? undefined : start);

  if (op === 'zf' || (op === 'd' && none)) {
    placeCaret(view, start);
    return done();
  }
  // `c` goes on to insert there. An empty stretch is taken before the register is looked at.
  const takes = op === 'y' || ((op === 'd' || op === 'c') && !none && !nothing && (!!range.linewise || hi > lo || !!range.inclusive || takesEmpty));
  if (takes && !RegisterBank.isWritable(regName)) {
    placeCaret(view, start, {}, op === 'c');
    return { ...done(), enterInsert: op === 'c', refused: true };
  }
  if (op === '>' || op === '<') shiftLines(view, vim, startLine, endLine, op === '>' ? 1 : -1, shiftTimes, start);
  else if (op === '=') {
    const { end } = range;
    autoIndentLines(view, vim, startLine, endLine, start, range.behind ? hi : end !== undefined && !range.linewise && doc.lineAt(end).number > endLine ? lastCharOn(doc, endLine) : end);
  }
  else if (op === 'gq' || op === 'gw') {
    const text = doc.toString().split('\n');
    const format = (textwidth: number) => (view.state.readOnly ? null : callbacks?.onFormatRange?.(text, startLine - 1, endLine - 1, { ...vim.options, textwidth }));
    const lines = format(vim.options.textwidth);
    const below = !!range.end && !range.inclusive && doc.lineAt(range.end).number > endLine;
    if (lines) {
      putFormatted(view, op, [startLine, endLine], lines, start, below);
      // Vim opens a line for each break it puts in, also where one stood before, and that forgets the line for `U`.
      if (lines.length > format(Infinity)!.length) view.dispatch({ effects: vimStateEffect.of({ lineUndo: null }) });
    }
  } else if (op === 'y') yankRange(view, registers, range, regName, lo, hi, startLine, endLine, start);
  else if (op === 'd' || op === 'c') {
    // `d` over several lines from the indent, with nothing left after it, takes the lines (`:help d-special`).
    const linewise = range.linewise || (!range.exact && op === 'd' && endLine > startLine && inIndent(doc, lo) && !doc.sliceString(hi, doc.line(endLine).to).trim());
    if (!linewise) return deleteCharacters(view, vim, registers, op, lo, hi, regName, takesEmpty ? { ...range, inclusive: true } : range);
    if (op === 'c') return changeLines(view, vim, registers, startLine, endLine, regName, start);
    deleteLines(view, vim, registers, startLine, endLine, regName, start, range.madeLines ? null : keptCol(view.state));
  } else if (op !== '!' && op !== 'g@') {
    const { from, to } = range.linewise ? { from: doc.line(startLine).from, to: doc.line(endLine).to } : { from: lo, to: hi === lo && !range.inclusive ? endOfNothing(doc, lo) : hi };
    const text = doc.sliceString(from, to);
    const insert = changeCase(op, text);
    if (insert !== text) commitChange(view, op, { changes: { from, to, insert }, start });
    else changeNothing(view, op, startLine, range.linewise ? endLine : doc.lineAt(hi).number, start);
    const after = view.state.doc;
    const last = range.linewise ? lastCharOn(after, endLine) : range.behind ? from + insert.length : placeBefore(after, hi === lo ? hi : from + insert.length, !!range.inclusive);
    placeCaret(view, start, { marks: { '[': { pos: from }, ']': { pos: last }, ...(insert === text ? {} : { '.': { pos: from } }) }, ...saying(linesNote((range.linewise ? endLine : Math.max(endLine, doc.lineAt(hi).number)) - startLine + 1, 'lines changed')) });
  }
  return done();
}

function yankRange(view: EditorView, registers: RegisterBank, { linewise, inclusive, behind }: OperatorRange, regName: string | null, lo: number, hi: number, startLine: number, endLine: number, start: number): void {
  if (regName === '_') return placeCaret(view, linewise ? start : lo);
  const { doc } = view.state;
  // A line break at the end takes in the line behind it.
  const message = yankNote((linewise ? endLine : doc.lineAt(hi).number) - startLine + 1, regName);
  if (!linewise) {
    registers.recordYank(doc.sliceString(lo, hi), 'charwise', regName);
    placeCaret(view, lo, { marks: { '[': { pos: lo }, ']': { pos: behind || (inclusive && (hi === lo || doc.lineAt(hi).length === 0)) ? hi : lastBefore(doc, hi) } }, ...saying(message) });
    return;
  }
  const [from, to] = [doc.line(startLine).from, doc.line(endLine).to];
  registers.recordYank(`${doc.sliceString(from, to)}\n`, 'linewise', regName);
  placeCaret(view, start, { marks: { '[': { pos: from }, ']': { pos: to, col: Infinity } }, ...saying(message) });
}

function deleteCharacters(view: EditorView, vim: VimEngineState, registers: RegisterBank, op: 'd' | 'c', lo: number, hi: number, regName: string | null, { start = lo, toNumbered, inclusive, storedAsLines }: OperatorRange): OperatorOutcome {
  const { doc } = view.state;
  const isChange = op === 'c';
  const none = hasNoLines(view.state);
  let took = false;
  if (hi > lo) {
    registers.recordDelete(doc.sliceString(lo, hi), storedAsLines ? 'linewise' : 'charwise', regName, undefined, toNumbered);
    commitChange(view, isChange ? 'change-char' : storedAsLines && hi === lo + 1 ? 'delete-line' : 'delete-char', { changes: { from: lo, to: hi }, start, ...(isChange ? { caret: lo, isolate: 'before' } : {}) });
  } else {
    // `D` finds nothing on an empty line, where `x` keeps the line and then takes nothing (`op_delete`).
    const { number, length } = doc.lineAt(lo);
    took = !!inclusive && !none && (isChange || length > 0);
    if (took) registers.recordDelete('', 'charwise', regName);
    if (isChange || (!none && !(inclusive && length === 0))) commitChange(view, isChange ? 'change-char' : 'delete-char', { changes: [], start, lines: [linesFrom(number)], ...(isChange ? { isolate: 'before' } : {}) });
  }
  // With no text to take, not even an empty one, the marks stay. After i_CTRL-O the caret may stand past the last character.
  placeCaret(view, lo, { ...(isChange ? {} : saysSize(doc, view.state.doc)), ...(hi > lo || took ? { marks: { '[': { pos: lo }, ']': { pos: lo } } } : {}) }, isChange || !!vim.insertSession?.oneShotNormal);
  return { enterInsert: isChange, insertPos: isChange ? lo : view.state.selection.main.head };
}

function changeLines(view: EditorView, vim: VimEngineState, registers: RegisterBank, startLine: number, endLine: number, regName: string | null, start: number): OperatorOutcome {
  const { doc } = view.state;
  const [first, last] = [doc.line(startLine), doc.line(endLine)];
  const none = hasNoLines(view.state);
  if (!none) registers.recordDelete(`${doc.sliceString(first.from, last.to)}\n`, 'linewise', regName);
  const indent = vim.options.autoindent ? leadingWhitespace(first.text) : '';
  const insertPos = first.from + indent.length;
  // Of several lines vim deletes all but the first one, and begins there.
  const col = start - doc.lineAt(start).from;
  const from = startLine === endLine ? start : { pos: placeAt(doc, startLine + 1, col), col };
  const lines = [...(startLine === endLine ? [] : [{ first: startLine + 1, countA: endLine - startLine, countB: 0 }]), linesFrom(startLine)];
  commitChange(view, 'change-line', { changes: { from: first.from, to: last.to, insert: indent }, lines, start: from, caret: insertPos, isolate: 'before' });
  // What goes is the text behind the indent. An empty line counts as changed too, but not that of an empty note.
  // Until the insertion ends, the marks are where the operator began.
  const began = { pos: first.from + Math.min(col, indent.length), col };
  placeCaret(view, insertPos, { marks: none ? {} : { '[': began, ']': began, '.': { pos: insertPos } } }, true);
  return { enterInsert: true, insertPos, autoIndentLine: vim.options.autoindent ? startLine : null, autoIndentUntouched: vim.options.autoindent };
}

function deleteLines(view: EditorView, vim: VimEngineState, registers: RegisterBank, startLine: number, endLine: number, regName: string | null, start: number, kept: number | null): void {
  const { doc } = view.state;
  const [first, last] = [doc.line(startLine), doc.line(endLine)];
  registers.recordDelete(`${doc.sliceString(first.from, last.to)}\n`, 'linewise', regName);
  const changes = last.number < doc.lines ? { from: first.from, to: last.to + 1 } : { from: Math.max(0, first.from - 1), to: last.to };
  const all = startLine === 1 && endLine === doc.lines;
  commitChange(view, 'delete-line', { changes, lines: all ? noneLeft(doc.lines) : [{ first: startLine, countA: endLine - startLine + 1, countB: 0 }], start });
  const after = view.state.doc;
  const line = after.line(Math.min(after.lines, startLine));
  // Of the last lines nothing is left there: the marks are on no line, and what goes to them fails.
  const mark = markAt(after, { line: startLine, col: start - doc.lineAt(start).from });
  placeCaret(view, lineCaret(view.state, line.number, kept), { marks: { '[': mark, ']': mark }, ...(all && !vim.insertSession ? saying(noLinesNote()) : saysSize(doc, after)) });
}

/** Delete `count` chars forward (`x`) or backward (`X`) on the current line. */
export function executeDeleteChars(view: EditorView, vim: VimEngineState, registers: RegisterBank, backward: boolean, count: number, regName: string | null): OperatorOutcome {
  const { head } = view.state.selection.main;
  const { from, text } = view.state.doc.lineAt(head);
  let [first, last] = [head - from, head - from];
  for (let i = 0; i < count; i++) {
    if (backward && first > 0) first = prevCharPos(text, first);
    else if (!backward && last < text.length) last = charEndAt(text, last);
  }
  return applyOperatorRange(view, vim, registers, 'd', { from: from + first, to: from + last, linewise: false }, regName);
}

/** Replace `count` chars under cursor with `ch` (`r`). */
export function executeReplaceChar(view: EditorView, vim: VimEngineState, ch: string, count: number): boolean {
  const { doc } = view.state;
  const { head } = view.state.selection.main;
  const line = doc.lineAt(head);
  const rel = head - line.from;
  let end = rel;
  for (let i = 0; i < count; i++) {
    if (end >= line.length) return false;
    end = charEndAt(line.text, end);
  }
  const pastEnd = !!vim.insertSession?.oneShotNormal;

  if (ch === '<CR>') {
    // As if typed in insert mode, and left with <Esc>.
    const { autoindent } = vim.options;
    const rest = line.text.slice(end);
    const indent = autoindent ? makeIndent(lineIndentCols(line.text.slice(0, rel), vim.options.tabstop), vim.options) : '';
    const skip = autoindent ? leadingWhitespace(rest).length : 0;
    const kept = skip < rest.length ? indent : '';
    commitChange(view, 'replace-cr', { changes: { from: head, to: line.from + end + skip, insert: `\n${kept}` } });
    const { from } = view.state.doc.line(line.number + 1);
    const mark = { pos: from + kept.length };
    placeCaret(view, from + Math.max(0, kept.length - 1), { marks: { '[': { pos: head }, ']': mark, '^': mark, ...(kept === indent ? {} : { '.': { pos: from } }) } });
    return true;
  }

  let insert = '';
  // Where the last one that is put in stands.
  let last: number | null = null;
  if (ch === '<C-e>' || ch === '<C-y>') {
    // Each one from the line below or above, or as it is where there is none. On a tab the caret stands at its end.
    const { tabstop } = vim.options;
    const before = line.text.slice(0, rel);
    for (let at = rel; at < end; at = charEndAt(line.text, at)) {
      const col = at === rel && line.text[at] === '\t' ? displayColOf(line.text, at + 1, tabstop) - 1 : displayColOf(before + insert, rel + insert.length, tabstop);
      const beside = charBeside(doc, line.number + (ch === '<C-e>' ? 1 : -1), col, tabstop);
      if (beside) last = insert.length;
      insert += beside || line.text.slice(at, charEndAt(line.text, at));
    }
  } else {
    insert = (ch === '<Tab>' ? '\t' : ch).repeat(count);
    last = prevCharPos(insert, insert.length);
  }
  if (last === null) changeNothing(view, 'replace-char', line.number, line.number, head);
  else commitChange(view, 'replace-char', { changes: { from: head, to: line.from + end, insert } });
  const caret = head + prevCharPos(insert, insert.length);
  placeCaret(view, caret, { marks: { '[': { pos: head }, ']': { pos: caret }, ...(last === null ? {} : { '.': { pos: head + last } }) } }, pastEnd);
  return true;
}

/** Toggles the case of `count` characters from the caret on (`~`). */
export function executeToggleCaseChars(view: EditorView, vim: VimEngineState, count: number): boolean {
  const { doc } = view.state;
  const { head } = view.state.selection.main;
  const line = doc.lineAt(head);
  const goesDown = crossesLines(vim.options, '~');
  if (line.length === 0 && !goesDown) return false;
  let end = head;
  // Each line is kept for undo when a character on it has its turn.
  const lines = [linesFrom(line.number)];
  for (let i = 0, at = line; i < count; i++) {
    if (at.number > line.number + lines.length - 1) lines.push(linesFrom(at.number));
    if (end < at.to) end = at.from + charEndAt(at.text, end - at.from);
    else if ((goesDown || i === 0) && at.number < doc.lines) {
      // From behind the last character it goes to the next line first, and on when that is empty too.
      at = doc.line(at.number + 1);
      end = at.from;
    }
    if (end < at.to) continue;
    if (!goesDown || at.number === doc.lines) break;
    at = doc.line(at.number + 1);
    end = at.from;
  }
  const text = doc.sliceString(head, end);
  const insert = changeCase('g~', text);
  commitChange(view, 'tilde', { changes: insert === text ? [] : { from: head, to: end, insert }, lines });
  const now = view.state.doc.lineAt(head + insert.length);
  // Vim's `]` is the place before the caret.
  const goesOn = !!vim.insertSession?.oneShotNormal;
  const to = goesOn ? head + insert.length - now.from : clampNormalCol(now.text, head + insert.length - now.from);
  const patch = insert === text ? {} : { marks: { '.': { pos: head }, '[': { pos: head }, ']': { pos: now.from + prevCharPos(now.text, to) } } };
  placeCaret(view, head + insert.length, patch, goesOn);
  return true;
}
