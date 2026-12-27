import type { ChangeSpec } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { caretToLine, DONE, noteJump, keptBy, lineStart, noteSearch, printLines, refuseLine, rememberPattern, setExMessage, vimOf, type ExCall, type ExResult } from './exCall';
import { asTyped, linesNote, wrapNote } from './lineNotes';
import { INVALID_RANGE, parseExRange } from './exRange';
import { executeJoinLines, leadingWhitespace, makeIndent, shiftLines } from './formatters';
import { linesFrom, markAt, savedLines, type SavedLines } from './lineChanges';
import { linesMoved, placeAt } from './marks';
import { desiredColumn, lineCaret, sameColumn } from './motions';
import { applyOperatorRange } from './operators';
import { nothingIn, putNothing, putText } from './put';
import { historyMeta, vimStateField, vimTransactionAnnotation, type VimPatch } from './state';
import type { RegisterContent } from './types';
import { charAt, charDisplayWidth, colFromDisplayCol, displayColOf } from './unicode';
import { changeNothing, commitChange, placeCaret } from './undoStep';
import { hasNoLines } from './undoTree';

const messageOf = (c: ExCall) => vimOf(c).message?.text ?? null;

/** Behind an operator the command line is a motion. */
const isMotion = (c: ExCall): boolean => c.ctx.backwards === 'refuse';

/** The caret on a line in the column it had on another. Once the command line is done, a line too short for that gives the first one. */
function placeKept(c: ExCall, line: number, col: number): number {
  const { doc } = c.view.state;
  return placeAt(doc, line, col > doc.line(line).length && !c.run.followed && !isMotion(c) ? 0 : col);
}

/** `:d` and `:y`. */
export function deleteOrYank(c: ExCall): ExResult {
  const { view, doc, first, last, head } = c;
  const lines = { from: doc.line(first).from, to: doc.line(last).to, linewise: true };
  if (c.name === 'yank') {
    const { desiredCol } = vimOf(c);
    applyOperatorRange(view, vimOf(c), c.registers, 'y', { ...lines, start: head }, c.register);
    placeCaret(view, head, { message: vimOf(c).message, desiredCol });
    return { ok: true, message: messageOf(c), isError: false };
  }
  const start = lineCaret(view.state, first, keptBy(c).kept);
  noteJump(c);
  const none = hasNoLines(view.state);
  applyOperatorRange(view, vimOf(c), c.registers, 'd', { ...lines, start }, c.register);
  const mark = markAt(view.state.doc, { line: first, col: 0 });
  const { message } = vimOf(c);
  placeCaret(view, lineStart(view.state.doc, Math.min(view.state.doc.lines, first)), { ...(none ? {} : { marks: { '[': mark, ']': mark } }), message });
  return { ok: true, message: message?.text ?? null, isError: false };
}

/** `:>` and `:<`, once for each of the signs. */
export function shift(c: ExCall): ExResult {
  const more = /^[<>]*/.exec(c.args)![0].length;
  const { kept, desiredCol } = keptBy(c);
  const start = lineCaret(c.view.state, c.first, kept);
  noteJump(c);
  const message = shiftLines(c.view, vimOf(c), c.first, c.last, c.name === '>' ? 1 : -1, 1 + more, start);
  const { doc } = c.view.state;
  // From line to line the column stays, and becomes that of the text where a line got another indent.
  let col = start - c.doc.line(c.first).from;
  for (let n = c.first; n <= c.last; n++) {
    const { text } = doc.line(n);
    if (text !== c.doc.line(n).text) col = leadingWhitespace(text).length;
    else if (text === '') col = 0;
  }
  placeCaret(c.view, placeKept(c, c.last, col), { desiredCol, marks: { '[': { pos: doc.line(c.first).from } }, message: vimOf(c).message }, isMotion(c));
  return { ok: true, message, isError: false };
}

/** Puts lines beside the caret's, and the caret on the last of them. */
function putAsLines(view: EditorView, content: RegisterContent, options: { before: boolean; adjustIndent: boolean }): void {
  const { doc, selection } = view.state;
  const { number } = doc.lineAt(selection.main.head);
  putText(view, view.state.field(vimStateField), content, { ...options, count: 1, asLines: true });
  const last = number - (options.before ? 1 : 0) + view.state.doc.lines - doc.lines;
  placeCaret(view, lineStart(view.state.doc, last), { message: view.state.field(vimStateField).message });
}

/** `:pu` and `:ip`. */
export function putLines(c: ExCall): ExResult {
  const { view, doc, last, bang } = c;
  const before = bang || last === 0;
  const target = Math.max(1, last);
  const name = c.register ?? '"';
  // The caret goes to the line first, and an undo brings it back there.
  placeCaret(view, placeAt(doc, target, c.head - doc.line(c.line).from), { desiredCol: desiredColumn(view.state, c.head) });
  const { onAsyncPut } = c.ctx.callbacks ?? {};
  if ((name !== '+' && name !== '*') || !onAsyncPut) return putRegister(c, name, before);
  if (c.inGlobal && (c.run.followed || c.run.goesOn)) return setExMessage(view, 'Behind :g, a put from the clipboard must stand alone', true);
  return { ...DONE, ok: c.ctx.askClipboard((goOn) => onAsyncPut({ view, regName: name, goOn }), () => putRegister(c, name, before).ok) };
}

function putRegister(c: ExCall, name: string, before: boolean): ExResult {
  const { view } = c;
  let content: RegisterContent | null = c.registers.get(name);
  if (name === '=' && c.args) {
    c.registers.setLastExpression(c.args);
    try {
      content = c.registers.expression();
    } catch (e) {
      putNothing(view, name, null);
      return setExMessage(view, (e as Error).message, true);
    } finally {
      c.registers.setLastExpression(null);
    }
  }
  if (content && name === '.') {
    // It is typed at the caret, not as lines.
    c.ctx.typeInsertion(before ? 'i' : 'a');
    return DONE;
  }
  if (!content || (content.text === '' && /^[:/]$/.test(name))) {
    putNothing(view, name, content);
    // Before any expression was typed `"=` has nothing to complain about, and what stands behind it runs.
    return { ...DONE, ok: !nothingIn(view, c.registers, name, content) };
  }
  putAsLines(view, content, { before, adjustIndent: c.name === 'iput' });
  return DONE;
}

/** `:j`. */
export function joinLines(c: ExCall): ExResult {
  const { view, doc, first } = c;
  let { last } = c;
  if (first === last) {
    // `:2,2j` names one line and joins nothing.
    placeCaret(view, placeKept(c, first, c.head - doc.line(c.line).from), { desiredCol: desiredColumn(view.state, c.head) }, isMotion(c));
    if (c.given + (c.count === null ? 0 : 1) >= 2) return DONE;
    if (last === doc.lines) return { ...DONE, ok: false, beeped: true };
    last++;
  }
  const start = placeAt(doc, first, c.head - doc.line(c.line).from);
  executeJoinLines(view, vimOf(c), first, last, !c.bang, start);
  caretToLine(c, first);
  return DONE;
}

/** `:le`, `:ce` and `:ri`: indent lines by a number, or to the middle or the end of a width. */
export function align(c: ExCall): ExResult {
  const { view, doc } = c;
  const { options } = vimOf(c);
  const { tabstop } = options;
  const given = Number.parseInt(c.args, 10) || 0;
  // As a put: what goes in has an end, or `:%ri 99999999` would take all the memory there is.
  const most = Math.max(1000, Math.floor(1_000_000 / (c.last - c.first + 1)));
  const width = Math.min(most, given > 0 ? given : options.textwidth || 80);
  const widthOf = (text: string) => displayColOf(text, text.length, tabstop);
  const changes: ChangeSpec[] = [];
  for (let n = c.first; n <= c.last; n++) {
    const { from, text } = doc.line(n);
    const blanks = leadingWhitespace(text);
    const rest = text.slice(blanks.length);
    const kept = rest.trimEnd();
    let cols = Math.min(most, Math.max(0, given));
    if (c.name !== 'left') {
      if (kept === '') continue;
      const size = widthOf(blanks + kept) - widthOf(blanks);
      cols = Math.max(0, c.name === 'center' ? Math.trunc((width - size) / 2) : width - size);
      // A tab in the text is narrower or wider at its new place.
      if (c.name === 'right' && kept.includes('\t')) {
        const reach = (n2: number) => widthOf(makeIndent(n2, options) + kept);
        while (cols > 0 && reach(cols) > width) cols--;
        while (cols > 0 && reach(cols + 1) <= width) cols++;
      }
    }
    const indent = makeIndent(cols, options);
    if (indent !== blanks) changes.push({ from, to: from + blanks.length, insert: indent });
  }
  const patch: VimPatch = { marks: { '.': { pos: doc.line(c.first).from } } };
  if (changes.length > 0) commitChange(view, 'align', { changes, lines: [linesFrom(c.first, c.last)] });
  else changeNothing(view, 'align', c.first, c.last, c.head);
  caretToLine(c, c.line, patch);
  return DONE;
}

/** `:ret`: the white space of lines written anew, with spaces or for another width of tabs. */
export function retab(c: ExCall): ExResult {
  const { view, doc } = c;
  const { options } = vimOf(c);
  // None, as Vim reads it, is the same as no number.
  const given = c.args === '' || c.args === '0' ? null : Number(c.args);
  if (given !== null && !(given > 0 && given < 10_000)) return setExMessage(view, !(given <= 0) ? `E475: Invalid argument: ${c.args}` : 'E487: Argument must be positive', true);
  const to = given ?? options.tabstop;
  // The column is that from before the command line, or of the last command that took it anew.
  const wanted = c.run.wanted ?? sameColumn(view.state, c.head, c.line).desiredCol;
  const desiredCol = c.inGlobal ? vimOf(c).desiredCol : wanted;
  const changes: ChangeSpec[] = [];
  const lines: SavedLines[] = [];
  for (let n = c.first; n <= c.last; n++) {
    const line = doc.line(n);
    let vcol = 0;
    for (let i = 0; i < line.length;) {
      if (line.text[i] !== ' ' && line.text[i] !== '\t') {
        const ch = charAt(line.text, i);
        vcol += charDisplayWidth(ch, vcol, options.tabstop);
        i += ch.length;
        continue;
      }
      const [from, start] = [i, vcol];
      for (; line.text[i] === ' ' || line.text[i] === '\t'; i++) vcol += charDisplayWidth(line.text[i]!, vcol, options.tabstop);
      const run = line.text.slice(from, i);
      if (!run.includes('\t') && !(c.bang && run.length > 1)) continue;
      const insert = options.expandtab ? ' '.repeat(vcol - start) : tabsBetween(start, vcol, to);
      if (!run.includes('\t') && !options.expandtab && insert.length >= run.length) continue;
      // For undo and the mark `.` a line counts that vim writes again as it was.
      if (lines.at(-1)?.first !== n) lines.push(linesFrom(n));
      if (insert !== run) changes.push({ from: line.from + from, to: line.from + i, insert });
    }
  }
  if (lines.length > 0) commitChange(view, 'retab', { changes, lines });
  const { from, text } = view.state.doc.line(c.line);
  placeCaret(view, from + colFromDisplayCol(text, wanted, to), {
    desiredCol,
    lineUndo: null,
    ...(given === null ? {} : { options: { ...options, tabstop: to } }),
    ...(lines.length === 0 ? {} : { marks: { '.': { pos: view.state.doc.line(lines[0]!.first).from } } }),
  });
  return DONE;
}

function tabsBetween(start: number, end: number, tabstop: number): string {
  const first = tabstop - (start % tabstop);
  if (end - start < first) return ' '.repeat(end - start);
  const rest = end - start - first;
  return '\t'.repeat(1 + Math.floor(rest / tabstop)) + ' '.repeat(rest % tabstop);
}

/** `:m`, `:t` and `:co`. */
export function moveOrCopy(c: ExCall): ExResult {
  const { view, doc, first, last } = c;
  const vim = vimOf(c);
  const dest = parseExRange(c.args, doc, c.line, vim, c.registers.searchPattern, true);
  if (dest.searched) noteSearch(c, dest.searched);
  for (const pattern of dest.patterns) rememberPattern(c.ctx, c.run, pattern);
  if (dest.error) return dest.error === INVALID_RANGE ? setExMessage(view, dest.error, true) : refuseLine(view, asTyped(dest.error, c.registers));
  if (dest.wrapped) c.run.wrapped = wrapNote(dest.wrapped);
  // What stands behind them counts for nothing, as in Vim.
  const flags = /^\s*([pl#]*)/.exec(dest.rest)![1]!;
  const to = dest.endLine;
  if (to > doc.lines) return setExMessage(view, INVALID_RANGE, true);
  const isCopy = c.name !== 'move';
  if (!isCopy && to >= first && to < last) return setExMessage(view, 'E134: Cannot move a range of lines into itself', true);

  const count = last - first + 1;
  const { kept, desiredCol } = keptBy(c);
  // Lines that stay where they are move the caret only.
  if (!isCopy && (to === first - 1 || to === last)) {
    placeCaret(view, lineCaret(view.state, last, kept), { desiredCol, lineUndo: null });
  } else {
    const chunk = doc.sliceString(doc.line(first).from, doc.line(last).to);
    const changes: ChangeSpec[] = [to === 0 ? { from: 0, insert: `${chunk}\n` } : { from: doc.line(to).to, insert: `\n${chunk}` }];
    if (!isCopy) changes.push(last < doc.lines ? { from: doc.line(first).from, to: doc.line(last + 1).from } : { from: doc.line(first).from - 1, to: doc.length });
    const above = !isCopy && to > last ? to - count : to;
    const meta = historyMeta(view.state, 'full', true);
    const came = { first: to + 1, countA: 0, countB: count };
    const moved = isCopy ? [savedLines.of([came])] : [linesMoved.of({ first, last, dest: to }), savedLines.of([came, { first: to < first ? last + 1 : first, countA: count, countB: 0 }])];
    view.dispatch({
      changes,
      userEvent: meta.userEvent,
      annotations: [vimTransactionAnnotation.of(isCopy ? 'ex-copy' : 'ex-move'), ...moved, ...meta.annotations],
      effects: meta.effects,
    });
    const after = view.state.doc;
    const marks = { '[': { pos: after.line(above + 1).from }, ']': { pos: after.line(above + count).from } };
    placeCaret(view, lineCaret(view.state, above + count, kept), {
      desiredCol,
      marks,
      message: linesNote(count, isCopy ? 'more lines' : 'lines moved'),
    });
  }
  if (flags) {
    const { doc: now, selection } = view.state;
    const { number } = now.lineAt(selection.main.head);
    printLines(c, number, number, flags);
  }
  return DONE;
}
