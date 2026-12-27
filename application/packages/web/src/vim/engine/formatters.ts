import { EditorSelection, type ChangeDesc, type ChangeSpec, type Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { MarkPos, VimOptions } from './types';
import {
  historyMeta,
  vimStateEffect,
  vimStateField,
  vimTransactionAnnotation,
  type VimEngineState,
} from './state';
import { displayColOf, isBlankChar, lastCharStart } from './unicode';
import { firstNonBlankInText, keptCol, lineCaret } from './motions';
import { placeAt } from './marks';
import { linesFrom, markAt, savedLines } from './lineChanges';
import { linesNote, saying, saysSize } from './lineNotes';
import { commitChange, keepLine, placeCaret } from './undoStep';
import { changeStart } from './undoTree';

export function makeIndent(cols: number, opts: Pick<VimOptions, 'expandtab' | 'tabstop'>): string {
  if (cols <= 0) return '';
  if (opts.expandtab) return ' '.repeat(cols);
  const ts = Math.max(1, opts.tabstop);
  const tabs = Math.floor(cols / ts);
  const spaces = cols % ts;
  return '\t'.repeat(tabs) + ' '.repeat(spaces);
}

/** Blanks from display column `col` on, as wide as `width`: tabs where they fit, with noexpandtab. */
export function blanks(col: number, width: number, { expandtab, tabstop }: VimOptions): string {
  const over = (col % tabstop) + width;
  return expandtab || over < tabstop ? ' '.repeat(width) : '\t'.repeat(Math.floor(over / tabstop)) + ' '.repeat(over % tabstop);
}

export function lineIndentCols(text: string, tabstop: number): number {
  let i = 0;
  while (i < text.length && isBlankChar(text[i] ?? '')) i++;
  return displayColOf(text, i, tabstop);
}

export function leadingWhitespace(text: string): string {
  const m = /^[ \t]*/.exec(text);
  return m ? m[0] : '';
}

/** The lines moved so that the first with text gets the indent of the line `like`. */
export function indentLike(lines: readonly string[], like: string, options: VimOptions): string[] {
  const { tabstop } = options;
  const by = lineIndentCols(like, tabstop) - lineIndentCols(lines.find((l) => l !== '') ?? '', tabstop);
  return lines.map((l) => (l === '' ? '' : makeIndent(Math.max(0, lineIndentCols(l, tabstop) + by), options) + l.slice(leadingWhitespace(l).length)));
}

/** The place of the last character on a line, or its start when it is empty. */
export const lastCharOn = (doc: Text, line: number) => doc.line(Math.min(line, doc.lines)).from + lastCharStart(doc.line(Math.min(line, doc.lines)).text);

/** The lines a command keeps for undo, those it leaves alone too. */
const linesKept = (first: number, last: number) => savedLines.of([linesFrom(first, last)]);

const startedAt = (start: number | undefined) => (start === undefined ? [] : [changeStart.of({ pos: start })]);

/** What `>` and `<` say about their lines. */
export const shiftNote = (lines: number, sign: '>' | '<', times: number) => linesNote(lines, `lines ${sign}ed ${times} time${times === 1 ? '' : 's'}`);

/** Shift lines `[startLine..endLine]` right (`dir=1`) or left (`dir=-1`) by `times * shiftwidth`. */
export function shiftLines(
  view: EditorView,
  vim: VimEngineState,
  startLine: number,
  endLine: number,
  dir: 1 | -1,
  times = 1,
  start?: number,
): string | null {
  const doc = view.state.doc;
  const s = Math.max(1, Math.min(doc.lines, startLine));
  const e = Math.max(s, Math.min(doc.lines, endLine));
  const opts = vim.options;
  const sw = Math.max(1, opts.shiftwidth || opts.tabstop);
  const shifted = (cols: number) => {
    if (!opts.shiftround) return cols + dir * sw * times;
    return ((dir === 1 ? Math.floor(cols / sw) : Math.ceil(cols / sw)) + dir * times) * sw;
  };
  const kept = keptCol(view.state);
  const changes: ChangeSpec[] = [];

  for (let ln = s; ln <= e; ln++) {
    const line = doc.line(ln);
    if (line.length === 0) continue;
    const ws = leadingWhitespace(line.text);
    const curCols = displayColOf(line.text, ws.length, opts.tabstop);
    const nextIndent = makeIndent(Math.max(0, shifted(curCols)), opts);
    changes.push({ from: line.from, to: line.from + ws.length, insert: nextIndent });
  }

  const message = shiftNote(e - s + 1, dir === 1 ? '>' : '<', times);
  if (s === e) keepLine(view, start ?? doc.line(s).from);

  const hm = historyMeta(view.state, 'full', true);
  view.dispatch({
    changes,
    userEvent: hm.userEvent,
    annotations: [vimTransactionAnnotation.of('shift'), linesKept(s, e), ...startedAt(start), ...hm.annotations],
    effects: [
      ...hm.effects,
      vimStateEffect.of(saying(message)),
    ],
  });

  const newDoc = view.state.doc;
  const targetLine = newDoc.line(Math.min(s, newDoc.lines));
  view.dispatch({
    selection: EditorSelection.cursor(lineCaret(view.state, targetLine.number, kept)),
    effects: [
      vimStateEffect.of({
        marks: { '[': { pos: placeAt(newDoc, s, start === undefined ? 0 : start - doc.lineAt(start).from) }, ']': { pos: lastCharOn(newDoc, e) }, '.': { pos: targetLine.from } },
        desiredCol: null,
      }),
    ],
  });
  return message?.text ?? null;
}

/** Auto-indent (`=`) lines `[startLine..endLine]` using brace/bracket heuristics. */
export function autoIndentLines(
  view: EditorView,
  vim: VimEngineState,
  startLine: number,
  endLine: number,
  start?: number,
  end?: number,
): void {
  const doc = view.state.doc;
  const s = Math.max(1, Math.min(doc.lines, startLine));
  const e = Math.max(s, Math.min(doc.lines, endLine));
  const opts = vim.options;
  const sw = Math.max(1, opts.shiftwidth);
  const kept = keptCol(view.state);

  const computedCols = new Map<number, number>();
  const changes: ChangeSpec[] = [];

  for (let ln = s; ln <= e; ln++) {
    const line = doc.line(ln);
    const trimmed = line.text.trim();
    if (!trimmed) {
      if (line.length > 0) changes.push({ from: line.from, to: line.to });
      continue;
    }

    let prevCols = 0;
    let prevOpens = false;
    for (let p = ln - 1; p >= 1; p--) {
      const pl = doc.line(p);
      const pt = pl.text.trim();
      if (!pt) continue;
      prevCols = computedCols.get(p) ?? lineIndentCols(pl.text, opts.tabstop);
      prevOpens = /[{[(]$/.test(pt);
      break;
    }

    let targetCols = prevCols + (prevOpens ? sw : 0);
    if (/^[}\])]/.test(trimmed)) {
      targetCols = Math.max(0, targetCols - sw);
    }
    computedCols.set(ln, targetCols);

    const ws = leadingWhitespace(line.text);
    const nextIndent = makeIndent(targetCols, opts);
    if (nextIndent !== ws) {
      changes.push({ from: line.from, to: line.from + ws.length, insert: nextIndent });
    }
  }

  const hm = historyMeta(view.state, 'full', true);
  view.dispatch({
    changes,
    userEvent: hm.userEvent,
    annotations: [vimTransactionAnnotation.of('='), linesKept(s, e), ...startedAt(start), ...hm.annotations],
    effects: hm.effects,
  });

  const newDoc = view.state.doc;
  const firstL = newDoc.line(Math.min(s, newDoc.lines));
  const changed = changes[0] as { from: number } | undefined;
  view.dispatch({
    selection: EditorSelection.cursor(lineCaret(view.state, firstL.number, kept)),
    effects: vimStateEffect.of({ ...saying(linesNote(e - s + 1, 'lines indented')), desiredCol: null, ...(start === undefined ? {} : { marks: { ...(changed ? { '.': { pos: newDoc.line(doc.lineAt(changed.from).number).from } } : {}), '[': { pos: placeAt(newDoc, s, start - doc.lineAt(start).from) }, ']': { pos: placeAt(newDoc, e, end === undefined ? 0 : end - doc.lineAt(end).from) } } }) }),
  });
}

/** What differs between two texts of the same words, blank by blank; null when more than the blanks differs. */
function blanksChanged(before: string, after: string, at: number): ChangeSpec[] | null {
  const blanks = (text: string, from: number) => /\S|$/.exec(text.slice(from))!.index;
  const changes: ChangeSpec[] = [];
  let [i, j] = [0, 0];
  while (i < before.length || j < after.length) {
    const [to, end] = [i + blanks(before, i), j + blanks(after, j)];
    const [had, has] = [before.slice(i, to), after.slice(j, end)];
    // The lines between two paragraphs are no part of it.
    let same = 0;
    while (same < had.length && had[same] === has[same]) same++;
    const kept = had.slice(0, same).lastIndexOf('\n') + 1;
    if (had !== has) changes.push({ from: at + i + kept, to: at + to, insert: has.slice(kept) });
    [i, j] = [to, end];
    if (before[i] !== after[j]) return null;
    while (i < before.length && before[i] === after[j] && /\S/.test(before[i]!)) [i, j] = [i + 1, j + 1];
  }
  return changes;
}

/** The paragraphs in lines `first` to `last`. */
function paragraphsIn(doc: Text, first: number, last: number): [number, number][] {
  const found: [number, number][] = [];
  const blank = (n: number) => !/\S/.test(doc.line(n).text);
  for (let n = first; n <= last; n++) {
    if (blank(n)) continue;
    const from = n;
    while (n < last && !blank(n + 1)) n++;
    found.push([from, n]);
  }
  return found;
}

/**
 * Where vim changes a paragraph last. It joins the lines one by one, breaks what they have come to at three times the
 * width and at the end, and gives the first line its indent before that.
 */
function lastChangeIn(doc: Text, was: [number, number], now: Text, is: [number, number], width: number): { line: number; col: number } | null {
  const letters = (d: Text, n: number) => d.line(n).text.replace(/\s+/g, '').length;
  let done = is[0];
  let count = letters(doc, was[0]);
  for (let n = was[0] + 1; n < was[1]; n++) {
    count += letters(doc, n);
    let to = is[0];
    let sum = letters(now, to);
    while (sum < count && to < is[1]) sum += letters(now, ++to);
    const rest = now.sliceString(now.line(done).from, now.line(to).to);
    if (new TextEncoder().encode(rest).length - (sum - count) > 3 * width) done = to;
  }
  if (is[1] > done) return { line: is[1] - 1, col: now.line(is[1] - 1).length };
  const indented = done === is[0] && leadingWhitespace(doc.line(was[0]).text) !== leadingWhitespace(now.line(is[0]).text);
  if (indented) return { line: done, col: 0 };
  return was[1] > was[0] ? { line: is[1] + 1, col: 0 } : null;
}

/** Where a place goes. From the indent of a line that was joined it goes to the space there now, or to the end of the line before. */
function placeAfter(doc: Text, now: Text, set: ChangeDesc, head: number, first: number): number {
  const line = doc.lineAt(head);
  const from = line.from + leadingWhitespace(line.text).length;
  if (head >= from || from === line.to) return set.mapPos(head, 1);
  const to = set.mapPos(from, 1);
  const { from: start, text } = now.lineAt(to);
  const indent = leadingWhitespace(text).length;
  if (start + indent !== to) return isBlankChar(text[to - start - 1]!) ? to - 1 : to;
  return line.number > first && /\S/.test(doc.line(line.number - 1).text) ? start - 1 : start + Math.min(head - line.from, indent);
}

/**
 * `gq` and `gw`: `lines` in the place of lines `first` to `last`. `gw` leaves the caret on its character;
 * after `gq` it is on the last line, or the one `below` when the motion went to its start.
 */
export function putFormatted(view: EditorView, name: 'gq' | 'gw', [first, last]: [number, number], lines: readonly string[], start: number, below: boolean): void {
  const { doc, selection } = view.state;
  const { head } = selection.main;
  const { lastVisual, options } = view.state.field(vimStateField);
  const [from, to] = [doc.line(first).from, doc.line(last).to];
  const after = lines.join('\n');
  const changes = blanksChanged(doc.sliceString(from, to), after, from) ?? [{ from, to, insert: after }];
  const set = view.state.changes(changes);
  commitChange(view, name, { changes, start: head, lines: [{ first, countA: last - first + 1, countB: lines.length, only: 'undo' }] });

  const { doc: now } = view.state;
  const lastNow = first + lines.length - 1;
  const { from: lineFrom, text } = now.line(Math.min(now.lines, lastNow + (below ? 1 : 0)));
  const end = lineFrom + firstNonBlankInText(text);
  const line = doc.lineAt(start);
  const marks: Record<string, MarkPos> = { '[': markAt(now, { line: line.number, col: start - line.from }), ']': { pos: end } };
  const [before, behind] = [paragraphsIn(doc, first, last), paragraphsIn(now, first, lastNow)];
  const width = options.textwidth || 79;
  for (let i = Math.min(before.length, behind.length) - 1; i >= 0; i--) {
    const at = lastChangeIn(doc, before[i]!, now, behind[i]!, width);
    if (!at) continue;
    marks['.'] = markAt(now, at);
    break;
  }
  // The ends of the last selection in such an indent go along.
  const moved = (n: number, col: number) => {
    if (n <= first || n > last || col >= leadingWhitespace(doc.line(n).text).length) return null;
    const at = placeAfter(doc, now, set, doc.line(n).from + col, first);
    return { line: now.lineAt(at).number, col: at - now.lineAt(at).from };
  };
  const [a, b] = lastVisual ? [moved(lastVisual.startLine, lastVisual.startCol), moved(lastVisual.endLine, lastVisual.endCol)] : [];
  if (a || b) {
    const kept = view.state.field(vimStateField).lastVisual!;
    view.dispatch({ effects: vimStateEffect.of({ lastVisual: { ...kept, ...(a ? { startLine: a.line, startCol: a.col } : {}), ...(b ? { endLine: b.line, endCol: b.col } : {}) } }) });
  }
  placeCaret(view, name === 'gw' ? placeAfter(doc, now, set, head, first) : end, { marks, ...saysSize(doc, now) });
}

/** Join the lines from `startLine` to one further down (`J` or `gJ`), with the undo caret at `start`. */
export function executeJoinLines(
  view: EditorView,
  vim: VimEngineState,
  startLine: number,
  endLine: number,
  stripSpaces: boolean,
  start?: number,
): void {
  const { doc } = view.state;
  const first = doc.line(startLine);
  const changes: ChangeSpec[] = [];
  let before = first.text;
  let size = first.length;
  let caret = size;
  for (let n = startLine + 1; n <= endLine; n++) {
    const { from, text } = doc.line(n);
    const skip = stripSpaces ? leadingWhitespace(text).length : 0;
    const rest = text.slice(skip);
    let gap = '';
    if (stripSpaces && rest !== '' && rest[0] !== ')' && size > 0 && !before.endsWith('\t')) {
      const spaced = before.endsWith(' ');
      const ends = vim.options.joinspaces && /[.!?]$/.test(spaced ? before.slice(0, -1) : before);
      gap = (spaced ? '' : ' ') + (ends ? ' ' : '');
    }
    changes.push({ from: from - 1, to: from + skip, insert: gap });
    caret = size;
    size += gap.length + rest.length;
    before = rest;
  }
  commitChange(view, stripSpaces ? 'J' : 'gJ', { changes, start });
  placeCaret(view, first.from + caret, { marks: { '[': { pos: first.to }, ']': { pos: first.from + size } } });
}
