import { EditorSelection, type ChangeSpec } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { desiredColumn, keptCol, lineCaret } from './motions';
import { inGlobal } from './lineNotes';
import { followSaved, linesChanged, linesFrom, markAt, placeOf, savedLines, type SavedLines } from './lineChanges';
import { placeAt, pushJump } from './marks';
import { historyMeta, vimStateEffect, vimStateField, vimTransactionAnnotation, type VimPatch } from './state';
import type { MarkPos } from './types';
import { clampNormalCol } from './unicode';
import { changesOf, changeStart, linesCrossed, redoTo, stateOf, undoTree } from './undoTree';

interface CommandChange {
  changes: ChangeSpec;
  /** As in `changeStart`. */
  start?: number | MarkPos;
  /** Where the caret goes with it: a move of its own would end the undo step that is to go on. */
  caret?: number;
  /** `none` goes on with the step before it. */
  isolate?: 'before' | 'full' | 'none';
  /** As in `savedLines`. */
  lines?: readonly SavedLines[];
  patch?: VimPatch;
}

/** A command's change: an undo step of its own, or part of that of its macro or `:g`. */
export function commitChange(view: EditorView, name: string, { changes, start, caret, isolate = 'full', lines, patch }: CommandChange): void {
  const meta = historyMeta(view.state, isolate, true);
  view.dispatch({
    changes,
    ...(caret === undefined ? {} : { selection: EditorSelection.cursor(caret) }),
    userEvent: meta.userEvent ?? (isolate === 'none' ? 'input.type.compose' : undefined),
    annotations: [vimTransactionAnnotation.of(name), ...(start === undefined ? [] : [changeStart.of(typeof start === 'number' ? { pos: start } : start)]), ...(lines ? [savedLines.of(lines)] : []), ...meta.annotations],
    effects: [...meta.effects, ...(patch ? [vimStateEffect.of(patch)] : [])],
  });
}

/** The caret to `pos`, on a character unless it may stand `pastEnd`, as in insert mode and in a command after i_CTRL-O. */
export function placeCaret(view: EditorView, pos: number, patch: VimPatch = {}, pastEnd = false): void {
  const { from, text } = view.state.doc.lineAt(pos);
  const { insertSession, visual, globalMarks } = view.state.field(vimStateField);
  const { message, ...others } = patch;
  const free = pastEnd || insertSession;
  const to = free ? pos : from + clampNormalCol(text, pos - from);
  const { main, ranges } = view.state.selection;
  view.dispatch({
    ...(ranges.length === 1 && main.empty && main.head === to ? {} : { selection: EditorSelection.cursor(to) }),
    // A selection's moving end is the caret (`:%norm vl`).
    effects: vimStateEffect.of({ desiredCol: null, ...(visual ? { visual: { ...visual, head: to } } : {}), ...others, ...(message === undefined ? {} : globalMarks ? inGlobal(message) : { message }) }),
  });
}

/** A command that found nothing to change in its lines: they are kept as if it had, for `u` and `U` (undo.c). */
export function changeNothing(view: EditorView, name: string, first: number, last: number, start?: number): void {
  commitChange(view, name, { changes: [], start, lines: [linesFrom(first, last)] });
}

/** A command on one line keeps it for `U`, even when it changed nothing. The caret goes back to column `col`. */
export function keepLine(view: EditorView, pos = view.state.selection.main.head, col?: number): void {
  const { number, text, from } = view.state.doc.lineAt(pos);
  if (view.state.field(vimStateField).lineUndo?.lineNumber === number) return;
  view.dispatch({ effects: vimStateEffect.of({ lineUndo: { lineNumber: number, originalText: text, originalCol: col ?? pos - from } }) });
}

/** A step of undo or redo, and how many lines came in the place of how many. */
export interface Stepped {
  kind: 'u' | 'redo';
  gone: number;
  came: number;
}

/**
 * One step of `u` or `<C-r>`, with the caret and the marks where vim puts them; to the state `child`
 * when the step is to go on in another branch. Those two set the wanted column anew: else it stays, as
 * long as the caret goes back to its place. Null when there is none.
 */
export function stepHistory(view: EditorView, kind: 'u' | 'redo', { child, setsWanted = true }: { child?: number; setsWanted?: boolean } = {}): Stepped | null {
  const { doc: was, selection } = view.state;
  const { head } = selection.main;
  const [kept, wanted] = [keptCol(view.state), desiredColumn(view.state, head)];
  const tree = view.state.field(undoTree, false);
  const here = tree && stateOf(tree, tree.at);
  const there = here && stateOf(tree, kind === 'u' ? here.parent : child ?? here.next);
  const way = kind === 'u' ? 'back' : 'forth';
  const crossed = kind === 'u' ? here : there;
  const changes = there && crossed ? changesOf(crossed, way) : null;
  if (!there || !crossed || !changes) return null;
  const blocks = linesCrossed(crossed, way, was);
  view.dispatch({ changes, userEvent: kind === 'u' ? 'undo' : 'redo', annotations: [redoTo.of(there.seq), savedLines.of(blocks)] });
  const { step } = crossed;
  const { doc } = view.state;
  const vim = view.state.field(vimStateField);
  const marks: Record<string, MarkPos> = {};
  for (const [name, at] of Object.entries(step?.marks ?? {})) marks[name] = { pos: placeAt(doc, at.line, at.col) };

  let [line, taking] = [0, Infinity];
  const steady = blocks.length === 1 || blocks.every(({ countA, countB }) => countA === countB);
  let [opStart, opEnd] = [was.lines, 0];
  blocks.forEach((b, i) => {
    const top = b.first - 1;
    if (step && step.line >= top && step.line <= top + b.countB + 1) [line, taking] = [step.line, -1];
    else if (top < taking) {
      // To the first of its lines that is not as it was, and to its first when the last of them brings nothing new.
      let same = 0;
      while (steady && same < Math.min(b.countA, b.countB) && was.line(b.first + same).text === doc.line(b.first + same).text) same++;
      if (same < b.countB) [line, taking] = [top + 1 + same, top + same];
      else if (taking === Infinity && i === blocks.length - 1) line = top + 1;
    }
    const delta = b.countB - b.countA;
    if (opStart > top + b.countA) opStart += delta;
    if (opEnd > top + b.countA) opEnd += delta;
    opStart = Math.min(opStart, top + 1);
    opEnd = Math.max(opEnd, b.countB === 0 ? top + 1 : top + b.countB);
  });
  const lineStart = (n: number) => ({ pos: placeAt(doc, n, 0) });
  const changed = linesChanged(blocks).at(-1) ?? null;
  Object.assign(marks, { '[': lineStart(opStart), ']': lineStart(opEnd), ...(changed === null ? {} : { '.': markAt(doc, { line: changed, col: 0 }) }) });

  line = Math.max(1, Math.min(doc.lines, line));
  // One line off is the line itself: `o` began on the line above the one it opened.
  if (step && step.line + 1 === line) line--;
  const { from, text } = doc.line(line);
  const col = step?.line === line ? step.col : lineCaret(view.state, line, kept) - from;
  // In insert mode, for the app's own undo or after i_CTRL-O, the caret may stand past the last character.
  const to = from + (vim.insertSession ? Math.min(col, text.length) : clampNormalCol(text, col));
  // The place it left goes along with its line; the mark is gone with that, and at the end of the command the one before it is back.
  const left = placeOf(was, { pos: head });
  const jump = pushJump(vim, markAt(doc, followSaved(blocks, left, true)!));
  const isGone = followSaved(blocks, left, false) === null;
  view.dispatch({
    selection: EditorSelection.cursor(to),
    effects: vimStateEffect.of({ ...jump, undoGroupStarted: false, marks: { ...marks, ...jump.marks, ...(isGone ? { "'": null } : {}) }, desiredCol: setsWanted || step?.line !== line ? null : wanted, ...(step?.visual ? { lastVisual: step.visual } : {}) }),
  });
  return { kind, gone: blocks.reduce((n, b) => n + b.countA, 0), came: blocks.reduce((n, b) => n + b.countB, 0) };
}

/**
 * The app shows undo as a button too, which is not to do nothing: it passes the steps that changed nothing.
 * A block insert ends there, or the text that came back would count as typed and go into its other lines.
 */
export function stepByButton(view: EditorView, kind: 'u' | 'redo'): boolean {
  const was = view.state.doc;
  let done = false;
  while (!done && stepHistory(view, kind)) done = !view.state.doc.eq(was);
  const { insertSession } = view.state.field(vimStateField);
  if (done && insertSession?.blockInsert) view.dispatch({ effects: vimStateEffect.of({ insertSession: { ...insertSession, blockInsert: null } }) });
  return done;
}
