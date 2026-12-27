import type { ChangeSpec, Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { RegisterContent, VimOptions } from './types';
import { FILLED_BY_VIM, type RegisterBank } from './registers';
import { vimStateEffect, type VimEngineState } from './state';
import { charDisplayWidth, charEndAt, displayColOf, lastCharStart, openColumn } from './unicode';
import { firstNonBlankInText } from './motions';
import { indentLike, lastCharOn, leadingWhitespace } from './formatters';
import { linesFrom, type SavedLines } from './lineChanges';
import { errorNote, saysSize } from './lineNotes';
import { commitChange, placeCaret, keepLine } from './undoStep';

export interface PutOptions {
  /** Before the caret or above its line (`P`). */
  before: boolean;
  count: number;
  /** The caret goes behind the text (`gp`). */
  afterEnd?: boolean;
  /** Lines get the indent of the caret's (`]p`). */
  adjustIndent?: boolean;
  /** No spaces behind a block's short lines (`zp`). */
  unpadded?: boolean;
  /** In the place of whole lines: any text is lines. */
  asLines?: boolean;
  /** In the place of part of a line: lines go between its two parts. */
  splitLine?: boolean;
  /** In the place of a block down to this line: text of one line goes into each. */
  lastLine?: number;
  /** Lines go below this one: for `p` over a block vim takes the line of the end that moved, also when that is the first. */
  below?: number;
  /** In the place of all lines: an empty one that is left behind the text goes. */
  alone?: boolean;
}

const EMPTY: Record<string, string> = { ':': 'E30: No previous command line', '.': 'E29: No inserted text yet', '/': 'E35: No previous regular expression', '%': 'E32: No file name', '#': 'E23: No alternate file' };

/** Says why the register gave nothing: nothing was ever written to it, or its expression is wrong. False when it is only empty. */
export function nothingIn(view: EditorView, registers: RegisterBank, regName: string | null, content: RegisterContent | null): boolean {
  if (regName === '_' || (content !== null && !(content.text === '' && /^[:/]$/.test(regName ?? '')))) return false;
  let text = EMPTY[regName ?? ''] ?? `E353: Nothing in register ${regName ?? '"'}`;
  if (regName === '=') {
    text = '';
    try {
      registers.expression();
    } catch (e) {
      text = (e as Error).message;
    }
  }
  if (text) view.dispatch({ effects: vimStateEffect.of({ message: errorNote(text) }) });
  return text !== '';
}

/** What a put without any text leaves: its marks, and an undo step, but not for a register without a place of its own. */
export function putNothing(view: EditorView, regName: string | null, content: RegisterContent | null): void {
  const { doc, selection } = view.state;
  const { head: pos } = selection.main;
  const line = doc.lineAt(pos);
  if (!FILLED_BY_VIM.test(regName ?? '') && (content || regName !== '=')) commitChange(view, 'put-nothing', { changes: [], lines: [{ first: line.number + 1, countA: 0, countB: 0 }, ...(content ? [linesFrom(line.number)] : [])] });
  if (content) keepLine(view);
  view.dispatch({ effects: vimStateEffect.of({ marks: { '[': { pos }, ']': { pos } }, ...(content ? { desiredCol: null } : {}) }) });
}

/** Puts a register's contents at the caret. False when the register does not hold any. */
export function executePut(
  view: EditorView,
  vim: VimEngineState,
  registers: RegisterBank,
  regName: string | null,
  opts: PutOptions,
): boolean {
  const content = registers.get(regName);
  if (!content || (content.text === '' && content.type !== 'blockwise')) {
    putNothing(view, regName, content);
    return !nothingIn(view, registers, regName, content);
  }
  putText(view, vim, content, opts);
  return true;
}

/** A register's text as a note can hold it: no line has a carriage return in it, so one ends the line. Places are counted from this text, not from the register's. */
export const textForNote = (text: string): string => text.replace(/\r\n?/g, '\n');

/** Puts text at the caret, with the caret and the marks `[` and `]` as vim leaves them. */
export function putText(view: EditorView, vim: VimEngineState, register: RegisterContent, opts: PutOptions): void {
  const content = { ...register, text: textForNote(register.text) };
  const most = Math.max(1, Math.floor(1_000_000 / Math.max(1, content.text.length)));
  const count = Math.max(1, Math.min(opts.count, 9999, most));
  // Characters that end in a line break are an empty line more.
  if (content.type === 'linewise' || opts.asLines) putLines(view, vim, content.type === 'linewise' ? content.text : `${content.text}\n`, { ...opts, count });
  else if (content.type === 'blockwise') putBlock(view, vim, content, { ...opts, count });
  else putCharacters(view, vim, content.text, { ...opts, count });
}

function putLines(view: EditorView, vim: VimEngineState, text: string, { before, count, afterEnd, adjustIndent, splitLine, below, alone }: PutOptions): void {
  const { doc, selection } = view.state;
  const { head } = selection.main;
  const line = below ? doc.line(Math.min(doc.lines, below)) : doc.lineAt(head);
  const above = before && !below;
  const once = (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n');
  let lines = Array.from({ length: count }, () => once).flat();

  const rel = head - line.from;
  const split = line.from + (before || line.length === 0 ? rel : charEndAt(line.text, rel));
  if (adjustIndent) lines = indentLike(lines, splitLine ? line.text.slice(0, split - line.from) : line.text, vim.options);
  const joined = lines.join('\n');
  const [at, insert] = splitLine ? [split, `\n${joined}\n`] : above ? [line.from, `${joined}\n`] : [line.to, `\n${joined}`];
  const saved: SavedLines[] = splitLine ? [{ first: line.number, countA: 1, countB: 1 }, { first: line.number + 1, countA: 0, countB: lines.length + (alone ? 0 : 1) }] : [{ first: line.number + (above ? 0 : 1), countA: 0, countB: lines.length }];
  // Into an empty text vim keeps the empty line for undo and `U` too.
  if (doc.length === 0 && !splitLine) keepLine(view);
  if (doc.length === 0 && !splitLine) saved.splice(0, 1, { first: 1, countA: 1, countB: (alone ? 0 : 1) + lines.length, only: 'undo' }, { ...saved[0]!, only: 'marks' });
  commitChange(view, 'put-line', { changes: { from: at, insert }, lines: saved });

  const after = view.state.doc;
  const first = after.line(line.number + (above && !splitLine ? 0 : 1));
  const last = first.number + lines.length - 1;
  const caret = afterEnd ? after.line(Math.min(after.lines, last + 1)).from : first.from + firstNonBlankInText(first.text);
  placeCaret(view, caret, {
    marks: { '[': { pos: first.from }, ']': { pos: lastCharOn(after, last) }, '.': { pos: first.from } },
    ...saysSize(doc, after),
  });
}

/** What puts a block at `head`: the changes, where its text begins, and the line and column of its last character. */
function blockChanges(doc: Text, head: number, { tabstop }: VimOptions, content: RegisterContent, { before, count, unpadded }: PutOptions): { changes: ChangeSpec[]; start: number; line: number; end: number } {
  const line = doc.lineAt(head);
  const rows = content.text.split('\n');
  const widthOf = (text: string) => {
    let width = 0;
    for (let i = 0, end = 0; i < text.length; i = end) {
      end = charEndAt(text, i);
      width += charDisplayWidth(text.slice(i, end), 0, tabstop);
    }
    return width;
  };
  const width = content.blockWidth ?? Math.max(...rows.map(widthOf));
  const col = displayColOf(line.text, before || line.length === 0 ? head - line.from : charEndAt(line.text, head - line.from), tabstop);

  const changes: ChangeSpec[] = [];
  let start = head;
  let end = 0;
  let below = '';
  rows.forEach((row, i) => {
    const n = line.number + i;
    const at = openColumn(n <= doc.lines ? doc.line(n).text : '', col, tabstop);
    // Spaces make the block straight where text stands behind it.
    const pad = ' '.repeat(Math.max(0, width - widthOf(row)));
    const chunk = (row + pad).repeat(count - 1) + row + (at.behind && !unpadded ? pad : '');
    const insert = ' '.repeat(at.before) + chunk + ' '.repeat(at.after);
    if (n <= doc.lines) changes.push({ from: doc.line(n).from + at.from, to: doc.line(n).from + at.to, insert });
    else below += `\n${insert}`;
    if (i === 0) start = line.from + at.from + at.before;
    end = at.from + insert.length - 1;
  });
  if (below) changes.push({ from: doc.length, insert: below });
  return { changes, start, line: line.number + rows.length - 1, end };
}

function putBlock(view: EditorView, vim: VimEngineState, content: RegisterContent, opts: PutOptions): void {
  const { doc, selection } = view.state;
  const first = doc.lineAt(selection.main.head);
  const { changes, start, line, end } = blockChanges(doc, selection.main.head, vim.options, content, opts);
  // Undo keeps one line more than the block has.
  const rows = content.text.split('\n').length + 1;
  const had = Math.min(rows, doc.lines - first.number + 1);
  const came = view.state.changes(changes).apply(doc).lines - doc.lines;
  // On the last line that is one line, which `U` can bring back.
  if (first.number === doc.lines) keepLine(view);
  // The lines that come below the last one leave the marks of that where they are.
  commitChange(view, 'put-block', { changes, lines: [{ first: first.number, countA: had, countB: had + came, only: 'undo' }, { first: doc.lines + 1, countA: 0, countB: came, only: 'marks' }] });

  const last = view.state.doc.line(line);
  const to = last.from + Math.max(0, Math.min(end, last.length));
  placeCaret(view, opts.afterEnd ? Math.min(to + 1, last.to) : start, { marks: { '[': { pos: start }, ']': { pos: to }, '.': { pos: first.from } }, ...saysSize(doc, view.state.doc) });
}

/**
 * Characters over several lines put `count` times in front of `rest`, with the lines after the first indented like
 * `like` (`]p`). The last of them goes on with `rest`, whose blanks may be part of that indent: `taken` says how many
 * go. `shorter` is what the last line of the text itself loses. Vim puts the last copy first, and indents by that.
 */
function indentInside(text: string, count: number, like: string, rest: string, options: VimOptions): { insert: string; taken: number; shorter: number } {
  const [first = '', ...more] = text.split('\n');
  const plain = Array.from({ length: count }, (_, i) => more.map((row, k) => (k === more.length - 1 ? row + (i === 0 ? rest : first) : row)));
  const rows = indentLike(plain.flat(), like, options);
  const copies = plain.map((_, i) => rows.slice(i * more.length, (i + 1) * more.length)).reverse();
  const last = more.at(-1)!;
  const taken = /\S/.test(last) ? 0 : leadingWhitespace(rest).length;
  const all = [first, ...copies.flat()].join('\n');
  return { insert: all.slice(0, all.length - (rest.length - taken)), taken, shorter: plain.at(-1)!.at(-1)!.length - copies[0]!.at(-1)!.length };
}

function putCharacters(view: EditorView, vim: VimEngineState, text: string, { before, count, afterEnd, adjustIndent, lastLine }: PutOptions): void {
  const { doc, selection } = view.state;
  const { tabstop } = vim.options;
  const { head } = selection.main;
  const line = doc.lineAt(head);
  const rel = head - line.from;
  const start = line.from + (before || line.length === 0 ? rel : charEndAt(line.text, rel));
  const indents = !!adjustIndent && text.includes('\n');
  const { insert, taken, shorter } = indents
    ? indentInside(text, count, line.text, line.text.slice(start - line.from), vim.options)
    : { insert: text.repeat(count), taken: 0, shorter: 0 };
  const changes: ChangeSpec[] = [{ from: start, to: start + taken, insert }];
  if (lastLine && !insert.includes('\n')) {
    const col = displayColOf(line.text, start - line.from, tabstop);
    for (let n = line.number + 1; n <= Math.min(lastLine, doc.lines); n++) {
      const other = doc.line(n);
      const at = openColumn(other.text, col, tabstop);
      if (at.from < other.length || at.before === 0) changes.push({ from: other.from + at.from, insert });
    }
  }
  // Over a block vim keeps only the first of its lines.
  commitChange(view, 'put-char', { changes, ...(changes.length > 1 ? { lines: [{ first: line.number, countA: 1, countB: 1, only: 'undo' as const }] } : {}) });

  const tail = insert.slice(insert.lastIndexOf('\n') + 1);
  // What another indent took from the last line, vim takes from the end of the text that was put too.
  const last = !indents ? tail : (tail + line.text.slice(start - line.from + taken)).slice(0, Math.max(0, text.length - text.lastIndexOf('\n') - 1 - shorter));
  const end = start + insert.length - tail.length + last.length;
  const ends = end - (last.length - lastCharStart(last));
  // After i_CTRL-O the typing goes on behind the text.
  const goesOn = !!vim.insertSession?.oneShotNormal;
  const caret = afterEnd || (goesOn && !insert.includes('\n')) ? end : insert.includes('\n') ? start : ends;
  placeCaret(view, caret, { ...saysSize(doc, view.state.doc), marks: { '[': { pos: insert[0] === '\n' ? Math.min(head, start) : start }, ']': { pos: insert.includes('\n') && last.length < 2 ? (afterEnd ? end : end - last.length) : ends } } }, goesOn);
}
