import { EditorSelection, type EditorState, type Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { EditRecord, OperatorKind, RegisterContent, VisualState } from './types';
import { FILLED_BY_VIM, RegisterBank } from './registers';
import { beginUndoGroup, endUndoGroup, vimStateEffect, vimStateField, type VimEngineState } from './state';
import { charEndAt, clampNormalCol } from './unicode';
import { colAfterVisual } from './visual';
import { blockRows, measured, visualArea, visualBounds, type VisualBounds } from './visualArea';
import { applyOperatorRange, changeCase, executeJoinLines, lastBefore } from './operators';
import { addToNumber } from './numbers';
import { isPassed, linesNote, noLinesNote, saying, yankNote } from './lineNotes';
import { linesFrom } from './lineChanges';
import { typeInsertion } from './engineMacro';
import { nothingIn, putText } from './put';
import { desiredColumn } from './motions';
import { blockText, changeInBlock, deleteBlock, openBlock, replaceBlock, shiftBlock } from './visualBlock';
import { attachInsertSession } from './insert';
import { changeNothing, commitChange, keepLine, placeCaret } from './undoStep';
import { hasNoLines } from './undoTree';
import { failCommand, refuseFunction } from './engineMotion';
import type { EngineHost } from './engineHost';

const OPERATORS: Record<string, OperatorKind> = {
  d: 'd', x: 'd', X: 'd', D: 'd', '<Del>': 'd',
  c: 'c', s: 'c', C: 'c', S: 'c', R: 'c', gR: 'c',
  y: 'y', Y: 'y', zy: 'y', zf: 'zf', 'g@': 'g@',
  u: 'gu', gu: 'gu', U: 'gU', gU: 'gU', '~': 'g~', 'g~': 'g~', 'g?': 'g?',
  '>': '>', '<': '<', '=': '=', gq: 'gq', gw: 'gw',
};
const PUTS = new Set(['p', 'P', 'gp', 'gP', ']p', ']P', '[p', '[P', 'zp', 'zP']);
const OTHERS = new Set(['I', 'A', 'J', 'gJ', '<C-a>', '<C-x>', 'g<C-a>', 'g<C-x>']);
/** After `v` these work on whole lines, and `S` and `R` do over a block too. */
const TAKES_LINES = new Set(['D', 'C', 'X', 'S', 'Y', 'R', 'I', 'A']);

export const worksOnSelection = (key: string) => key in OPERATORS || PUTS.has(key) || OTHERS.has(key);

/** The selection as the operator `key` takes it, and that as vim remembers it. */
function takeSelection(state: EditorState, key: string) {
  const { doc } = state;
  const vim = state.field(vimStateField);
  const vis = vim.visual!;
  const { tabstop } = vim.options;
  const isBlock = vis.mode === 'visual-block';
  const toLines = key === 'S' || key === 'R' || key === 'gR' || (vis.mode === 'visual' && TAKES_LINES.has(key));
  const dollarSticky = vis.dollarSticky || (isBlock && (key === 'D' || key === 'C'));
  const area: VisualState = { ...vis, mode: toLines ? 'visual-line' : vis.mode, dollarSticky };
  const b = visualBounds(doc, area, tabstop);
  const { lastSize, areaCols } = measured(doc, area, b, vim);
  // `.` keeps the size it goes by, also where there was less to take.
  const size = (vis.again === undefined ? null : vim.lastEdit?.area) ?? lastSize;
  // `.` leaves the last selection and its size as they are.
  const kept = vis.again === undefined ? { lastVisual: visualArea(doc, { ...vis, dollarSticky }, dollarSticky ? Infinity : desiredColumn(state, vis.head)), lastSize: size } : {};
  return { b, size, leave: { mode: 'normal' as const, visual: null, ...kept, areaCols } };
}

interface OnSelection {
  /** The character `r` puts. */
  ch?: string;
  /** The keys `.` repeats it with, when that is not the operator's alone. */
  keys?: string[];
  /** The selection is a motion made a block: `.` repeats that, with this count. */
  forced?: Pick<EditRecord, 'count'>;
  /** What it takes goes to register 1 even when it is short. */
  toNumbered?: boolean;
  /** It was no selection before: the caret counts as in normal mode. */
  made?: boolean;
  /** That motion is an exclusive one: `d` and `c` take nothing when it went nowhere, and `]` stands before its end. */
  exclusive?: boolean;
}

/** An operator key in visual mode. */
export function operateOnSelection(host: EngineHost, key: string, count: number, hasCount: boolean, on: OnSelection = {}): void {
  const { state } = host.view;
  const col = on.made ? null : colAfterVisual(state, host.vim());
  const { head } = host.vim().visual!;
  operate(host, key, count, hasCount, on);
  // One that leaves the text and the caret as they are leaves the column too.
  const now = host.view.state;
  if (col !== null && now.doc === state.doc && now.selection.main.head === head) host.view.dispatch({ effects: vimStateEffect.of({ desiredCol: col }) });
}

function operate(host: EngineHost, key: string, count: number, hasCount: boolean, { ch, keys = [key], forced, toNumbered, exclusive = false }: OnSelection): void {
  const { view, registers, callbacks } = host;
  const vim = host.vim();
  const { register } = vim.pending;
  const { doc } = view.state;

  if (PUTS.has(key)) {
    putOnSelection(host, key, count);
    return;
  }
  const { b, size, leave } = takeSelection(view.state, key);
  host.resetPending();
  view.dispatch({ effects: vimStateEffect.of(leave) });
  const op = OPERATORS[key];
  const edit: EditRecord = forced ? { keys, count: forced.count, register } : { keys, count: hasCount ? count : null, register, area: size };
  if (op === 'g@') return refuseFunction(host, b.start);
  // With `.` they leave the caret where that was typed, not at the end of what it takes.
  if ((op === 'gq' || op === 'gw') && vim.visual!.again !== undefined) placeCaret(view, vim.visual!.anchor);
  // An insertion is kept for `.` once it ends: a `.` behind i_CTRL-O repeats what came before it.
  if (!/^(?:c|I|A|y|zf)$/.test(op ?? key)) host.recordEdit(edit);

  if (exclusive && vim.visual!.anchor === vim.visual!.head && !vim.visual!.dollarSticky && (op === 'c' || (op === 'd' && !hasNoLines(view.state)))) {
    commitChange(view, 'delete-char', { changes: [], start: b.start, lines: [linesFrom(b.startLine)] });
    placeCaret(view, b.start, {}, op === 'c');
    if (op === 'c') attachInsertSession(view, b.start, { originKeys: keys, originCount: edit.count, originRegister: register, changed: true, goesBack: !host.isKeyTyped() });
    return;
  }
  const typeAt = (pos: number, over: Partial<Parameters<typeof attachInsertSession>[2]>) => {
    placeCaret(view, pos, {}, true);
    attachInsertSession(view, pos, { originKeys: keys, originCount: edit.count, originRegister: register, originArea: edit.area, changed: op === 'c' || view.state.doc !== doc, goesBack: op !== 'c' || !host.isKeyTyped(), ...over });
  };

  if (ch !== undefined) {
    if (hasNoLines(view.state) || (b.mode === 'visual' && b.to === b.from)) placeCaret(view, b.start);
    else if (b.mode === 'visual-block') replaceBlock(view, vim, b, ch);
    else replaceSelected(view, b, ch);
  } else if (key === 'I' || key === 'A') {
    if (b.mode === 'visual-block') {
      const { pos, block } = openBlock(view, vim, b, key);
      typeAt(pos, { blockInsert: block, repeatCount: count });
    } else typeAt(besideSelection(doc, vim.visual!, leave.areaCols, key), { repeatCount: count });
  } else if (key === 'J' || key === 'gJ') {
    const last = Math.max(b.endLine, b.startLine + 1);
    if (last > doc.lines) {
      placeCaret(view, b.start);
      failCommand(host);
    }
    else executeJoinLines(view, vim, b.startLine, last, key === 'J', b.start);
  } else if (!op) {
    addToSelection(view, vim, b, (key.endsWith('<C-a>') ? 1 : -1) * count, key.startsWith('g'));
  } else if (b.mode !== 'visual-block') {
    const { from, to, startLine, endLine, start } = b;
    const { anchor, head } = vim.visual!;
    const end = Math.max(b.mode === 'visual-line' ? doc.lineAt(anchor).from : anchor, head);
    const range = { from, to, linewise: b.mode === 'visual-line', start, end, exact: true, ...(startLine === endLine ? {} : { endLine }) };
    const outcome = applyOperatorRange(view, vim, registers, op, range, register, count, callbacks);
    const { enterInsert, insertPos, refused = false, ...opened } = outcome;
    if (refused) host.setLastCommandOk(false);
    if (enterInsert) typeAt(insertPos, { ...opened, changed: !refused });
  } else if (op === '>' || op === '<') shiftBlock(view, vim, b, op, count);
  else if (op === 'gu' || op === 'gU' || op === 'g~' || op === 'g?') changeInBlock(view, vim, b, op, (text) => changeCase(op, text));
  else if (op === '=' || op === 'gq' || op === 'gw' || op === 'zf') {
    applyOperatorRange(view, vim, registers, op, { from: b.from, to: b.to, linewise: true, start: b.start, end: b.to }, register, count, callbacks);
  } else if ((op === 'y' && register === '_') || (op === 'd' && b.startLine === b.endLine && doc.line(b.startLine).length === 0)) placeCaret(view, b.start);
  else if (!RegisterBank.isWritable(register)) {
    placeCaret(view, b.start, {}, op === 'c');
    host.setLastCommandOk(false);
    if (op === 'c') {
      const { pos, block } = openBlock(view, vim, b, 'c');
      typeAt(pos, { blockInsert: block, changed: false });
    }
  } else {
    const { text, width } = blockText(doc, b, vim.options.tabstop);
    if (op === 'y') {
      registers.recordYank(key === 'zy' ? text.replace(/[ \t]+$/gm, '') : text, 'blockwise', register, width);
      const end = b.dollarSticky || vim.desiredCol === Infinity ? doc.line(b.endLine).to : b.to;
      placeCaret(view, b.start, { marks: { '[': { pos: b.start }, ']': { pos: exclusive ? lastBefore(doc, end) : end } }, ...saying(yankNote(b.endLine - b.startLine + 1, register, true)) });
      return;
    }
    // A note without lines has nothing that a register could hold.
    if (!hasNoLines(view.state)) registers.recordDelete(text, 'blockwise', register, width, toNumbered);
    deleteBlock(view, vim, b, op === 'c');
    if (op === 'c') {
      const { pos, block } = openBlock(view, vim, b, 'c');
      typeAt(pos, { blockInsert: block });
    }
  }
}

/**
 * Where `I` or `A` after `v` or `V` types: before the upper end or behind the lower one, the end it was begun
 * at counting as column 0, but not for `.`. `A` stays before the lower one when its area has but one column.
 */
function besideSelection(doc: EditorView['state']['doc'], { anchor, head, dollarSticky, again }: VisualState, [first, last]: [number, number], key: 'I' | 'A'): number {
  const { from } = doc.lineAt(anchor);
  const begun = again === undefined ? from : anchor;
  const [lo, hi] = begun <= head ? [begun, head] : [head, begun];
  if (key === 'I') return lo;
  const line = doc.lineAt(hi);
  // `.` keeps to the same character further down.
  const rel = clampNormalCol(line.text, again === undefined || dollarSticky ? hi - line.from : anchor - from);
  return line.from + (first === last || line.length === 0 ? rel : charEndAt(line.text, rel));
}

/** `r` over a selection by characters or lines: every one but the line breaks. */
function replaceSelected(view: EditorView, b: VisualBounds, ch: string): void {
  const { doc } = view.state;
  let insert = '';
  const text = doc.sliceString(b.from, b.to);
  for (let i = 0; i < text.length; i = charEndAt(text, i)) insert += text[i] === '\n' ? '\n' : ch;
  if (insert === text) changeNothing(view, 'visual-replace', b.startLine, lastTaken(doc, b), b.start);
  else commitChange(view, 'visual-replace', { changes: { from: b.from, to: b.to, insert }, start: b.start });
  // An empty line at its end is the last place itself, but by characters not the last one of the note.
  const last = doc.line(b.endLine);
  const to = last.from === b.to && (b.mode === 'visual-line' || b.endLine < doc.lines) ? b.from + insert.length : Math.max(b.from, Math.min(view.state.doc.length, b.from + insert.length) - 1);
  placeCaret(view, topOf(b), { marks: { '[': { pos: b.from }, ']': { pos: to }, '.': { pos: b.from } } });
}

/** Where `r` and `<C-a>` leave the caret: over lines at the start of the first, wherever the selection was begun. */
const topOf = (b: VisualBounds) => b.mode === 'visual-line' ? b.from : b.start;

/** The last line it works on: characters that end in a line break take in the line behind it. */
const lastTaken = (doc: Text, b: VisualBounds) => b.mode === 'visual' ? doc.lineAt(b.to).number : b.endLine;

/** `<C-a>` and `<C-x>`: the first number the selection has on each line; with `growing` the next one gets more each time. */
function addToSelection(view: EditorView, vim: VimEngineState, b: VisualBounds, by: number, growing: boolean): void {
  const { doc } = view.state;
  const changes: { from: number; to: number; insert: string }[] = [];
  const parts = b.mode === 'visual-block'
    ? blockRows(doc, b, vim.options.tabstop).map((r) => [r.line.from + r.innerFrom, r.line.from + r.innerTo])
    : Array.from({ length: b.endLine - b.startLine + 1 }, (_, i) => [Math.max(doc.line(b.startLine + i).from, b.from), Math.min(doc.line(b.startLine + i).to, b.to)]);
  for (const [from, to] of parts as [number, number][]) {
    // What stands before the selection still tells whether a `-` is a sign.
    const start = doc.lineAt(from).from;
    const found = addToNumber(doc.sliceString(start, to), from - start, by * (growing ? changes.length + 1 : 1), vim.options, true);
    if (found) changes.push({ from: start + found.from, to: start + found.to, insert: found.insert });
  }
  const count = lastTaken(doc, b) - b.startLine + 1;
  if (changes.length === 0) {
    changeNothing(view, 'visual-add', b.startLine, b.startLine + count - 1, b.start);
    placeCaret(view, topOf(b));
    return;
  }
  commitChange(view, 'visual-add', { changes, start: b.start, lines: [{ first: b.startLine, countA: count, countB: count }] });
  const last = changes.at(-1)!;
  const grown = changes.slice(0, -1).reduce((n, c) => n + c.insert.length - (c.to - c.from), 0);
  placeCaret(view, topOf(b), { marks: { '[': { pos: changes[0]!.from }, ']': { pos: last.from + grown + last.insert.length - 1 }, '.': { pos: doc.line(b.startLine).from } }, ...saying(linesNote(changes.length, 'lines changed')) });
}

function putOnSelection(host: EngineHost, key: string, count: number): void {
  const { view, registers, callbacks } = host;
  const vim = host.vim();
  const { register } = vim.pending;
  const afterEnd = key[0] === 'g';
  const adjustIndent = key[0] === '[' || key[0] === ']';
  const before = key.endsWith('P');
  const keep = key === 'P';
  host.resetPending();
  // `.` does what the put begins with: it deletes as much again.
  const { size } = takeSelection(view.state, key);
  host.recordEdit({ keys: ['d'], count: null, register: keep ? '_' : null, area: size });
  const put = (): boolean => {
    const found = registers.get(register);
    const content = found?.text === '' && FILLED_BY_VIM.test(register ?? '') ? null : found;
    const typed = register === '.' && found !== null;
    beginUndoGroup(view);
    try {
      const forward = replaceSelection(view, registers, typed ? null : content, { before, keep, afterEnd, adjustIndent, count, unpadded: key[0] === 'z' });
      if (typed) typeInsertion(host, forward ? 'a' : 'i', count, afterEnd);
    } finally {
      endUndoGroup(view);
    }
    const { message } = host.vim();
    if (!nothingIn(view, registers, register, found)) return true;
    // That no line is left vim says last of all.
    if (message && isPassed(message)) view.dispatch({ effects: vimStateEffect.of({ message }) });
    return false;
  };
  if ((register === '+' || register === '*') && callbacks?.onAsyncPut) host.askClipboard((goOn) => callbacks.onAsyncPut!({ view, regName: register, visual: { ...vim.visual! }, goOn }), put);
  else if (!put()) host.setLastCommandOk(false);
}

/**
 * Puts `content` in the place of the selection, as one undo step. What was there goes to the unnamed
 * register, but not with `before` (`P`). The text put is the last selection from then on. Returns whether
 * it went after the caret: with nothing left behind the place.
 */
export function replaceSelection(
  view: EditorView,
  registers: RegisterBank,
  content: RegisterContent | null,
  { before, keep = before, afterEnd = false, adjustIndent = false, count = 1, unpadded = false }: { before: boolean; keep?: boolean; afterEnd?: boolean; adjustIndent?: boolean; count?: number; unpadded?: boolean },
): boolean {
  const now = () => view.state.field(vimStateField);
  const vim = now();
  const hadNone = hasNoLines(view.state);
  // `gv` takes the text put, but with the column that the selection wanted.
  const wanted = desiredColumn(view.state, vim.visual!.head);
  const movingLine = view.state.doc.lineAt(Math.min(vim.visual!.head, view.state.doc.length)).number;
  const { b, leave } = takeSelection(view.state, 'p');
  beginUndoGroup(view);
  try {
    view.dispatch({ effects: vimStateEffect.of(leave) });
    deleteSelected(view, now(), registers, b, keep ? '_' : null);
    // Vim does not tell of the lines it takes out here.
    if (now().message !== vim.message) view.dispatch({ effects: vimStateEffect.of({ message: null }) });
    const isLines = b.mode === 'visual-line';
    // Without 'startofline' vim puts lines from the first column on, whatever column was wanted.
    if (isLines && !vim.options.startofline) placeCaret(view, view.state.doc.lineAt(view.state.selection.main.head).from);
    const { doc, selection } = view.state;
    const { head } = selection.main;
    const isBlock = b.mode === 'visual-block';
    const forward = isLines ? b.startLine > doc.lines : head < b.start;
    const emptied = hasNoLines(view.state);
    // The line that lines are put into is what `U` brings back, joined as the deletion left it.
    if (content && !isLines && (content.text === '' || (!isBlock && content.type === 'linewise'))) keepLine(view);
    if (content && (content.text !== '' || isLines || content.type === 'blockwise')) {
      putText(view, now(), content, {
        before: !forward,
        afterEnd,
        adjustIndent,
        unpadded,
        count,
        asLines: isLines,
        splitLine: b.mode === 'visual',
        alone: emptied && !(isBlock && !before),
        ...(isBlock ? { lastLine: b.endLine, below: before ? undefined : movingLine } : {}),
      });
      const { doc: filled } = view.state;
      const last = filled.line(filled.lines);
      if (emptied && filled.lines > 1 && last.length === 0) {
        // The empty line that was left goes unsaid.
        commitChange(view, 'visual-put', { changes: { from: last.from - 1, to: last.to }, lines: [{ first: last.number, countA: 1, countB: 0, only: 'marks' }] });
        placeCaret(view, view.state.selection.main.head);
      }
    } else commitChange(view, 'visual-put', { changes: [], lines: [content && (hadNone || (isBlock && b.startLine < b.endLine)) ? linesFrom(doc.lineAt(head).number) : { first: doc.lineAt(head).number + 1, countA: 0, countB: 0 }], patch: { marks: { '[': { pos: head }, ']': { pos: head }, ...(emptied || hadNone ? { '.': { pos: 0, beyond: 1 } } : {}) }, ...(emptied ? { message: noLinesNote() } : {}) } });
    const { marks } = now();
    const area = { anchor: marks['[']!.pos, head: marks[']']!.pos, mode: b.mode, dollarSticky: isBlock && wanted === Infinity };
    if (vim.visual!.again === undefined) view.dispatch({ effects: vimStateEffect.of({ lastVisual: visualArea(view.state.doc, area, wanted) }) });
    return forward;
  } finally {
    endUndoGroup(view);
  }
}

/** What `y` takes of a selection. */
export function selectedText(doc: Text, b: VisualBounds, tabstop: number): string {
  if (b.mode === 'visual-block') return blockText(doc, b, tabstop).text;
  return doc.sliceString(b.from, b.to) + (b.mode === 'visual-line' ? '\n' : '');
}

/** Takes what is selected out, into `register`. Returns the text. */
function deleteSelected(view: EditorView, vim: VimEngineState, registers: RegisterBank, b: VisualBounds, register: string | null): string {
  const { doc } = view.state;
  if (b.mode === 'visual-block') {
    // In one empty line there is nothing to delete; behind the end of another one a block takes an empty text.
    if (b.startLine === b.endLine && doc.line(b.startLine).length === 0) return '';
    const { text, width } = blockText(doc, b, vim.options.tabstop);
    registers.recordDelete(text, 'blockwise', register, width);
    deleteBlock(view, vim, b);
    return text;
  }
  const { from, to, start, endLine } = b;
  const linewise = b.mode === 'visual-line';
  applyOperatorRange(view, vim, registers, 'd', { from, to, linewise, start, endLine, exact: true }, register);
  return selectedText(doc, b, vim.options.tabstop);
}

/** The app's cut: takes the selection out, into no register, and leaves visual mode. `.` repeats it as `"+d`, which gVim's Cut is. */
export function cutSelection(view: EditorView, registers: RegisterBank): string {
  const vim = view.state.field(vimStateField);
  if (!vim.visual) return '';
  const { b, size, leave } = takeSelection(view.state, 'd');
  view.dispatch({ effects: vimStateEffect.of({ ...leave, lastEdit: { keys: ['d'], count: null, register: '+', area: size } }), selection: EditorSelection.cursor(b.start) });
  return deleteSelected(view, view.state.field(vimStateField), registers, b, '_');
}
