import { isolateHistory } from '@codemirror/commands';
import { Annotation, ChangeSet, StateField, Transaction, type EditorState, type Text } from '@codemirror/state';
import { namedMarks } from './marks';
import { lineChanges, oneByOne, savedLines, type Joins, type SavedLines } from './lineChanges';
import { beginsStep, joinsOf, passing, vimStateField, vimTransactionAnnotation } from './state';
import type { LastVisualState, MarkPos } from './types';

/**
 * What vim keeps with an undo step beside the text (undo.c): where the caret
 * was when the change began, the lower-case marks and the last selection.
 */
interface UndoStep {
  line: number;
  col: number;
  marks: Record<string, { line: number; col: number }>;
  visual: LastVisualState | null;
}

/** The edits of one undo step, the last first, each with the one that takes it back. */
interface Edits {
  forth: ChangeSet;
  back: ChangeSet;
  /** The lines it takes and brings, where it says so itself. */
  lines: readonly SavedLines[] | undefined;
  joins: Joins;
  typed: boolean;
  /** An insertion begins with it, or it is a command's own. */
  begins: boolean;
  /** It puts a register into an insertion that has text already. */
  inside: boolean;
  /** The line a put was made from. */
  put: number | null;
  before: Edits | null;
}

/** A state the text was in. Undo goes to the one it was made from, and that way none is ever lost. */
interface UndoState {
  /** Vim counts the changes from 1 on; 0 is the text before the first. */
  seq: number;
  parent: number | null;
  /** The state made from it that redo goes to: the one made or gone through last. */
  next: number | null;
  edits: Edits | null;
  step: UndoStep | null;
  /** When its change began, in seconds. */
  time: number;
  /** As in the tree, from when it was left. */
  noLines?: boolean;
}

/** Vim's undo tree. `states` are in the order of their numbers, with none left out. */
export interface UndoTree {
  states: readonly UndoState[];
  /** The number of the state the text is in. */
  at: number;
  /** The change that `:earlier 10s` went to before. `g-` and `g+` count from there, also when that is in another branch. */
  before?: number;
  /** Whether the last change may still go on, as an insertion does. */
  open: boolean;
  /** From when `:earlier 10s` counts. */
  time: number;
  /** Whether an empty text has no line at all, as after `dd` on the last one, and not an empty one, as after `x`. */
  noLines: boolean;
}

/** Vim tells a buffer without lines from one with an empty line: in the first there is nothing to delete. */
export const hasNoLines = (state: EditorState): boolean => state.doc.length === 0 && (state.field(undoTree, false)?.noLines ?? true);

/** Vim's 'undolevels'. It makes room before a step comes and not after, so one more can be taken back. */
const UNDO_LEVELS = 1000;

/** Where the caret counts as being when a change begins: an operator goes to the start of its text first. */
export const changeStart = Annotation.define<MarkPos>();

/** Where the caret goes with the undo of the newest step, when that is known only after its change. */
export const stepColumn = Annotation.define<number>();

/** The state a redo goes to, when that is not the one gone through last. Alone it says that the text is as before that one. */
export const redoTo = Annotation.define<number>();

const freshTree = (time: number): UndoTree => ({ states: [{ seq: 0, parent: null, next: null, edits: null, step: null, time }], at: 0, open: false, time, noLines: true });

export const stateOf = ({ states }: UndoTree, seq: number | null): UndoState | undefined => (seq === null ? undefined : states[seq - states[0]!.seq]);

/** All that the step to a state changed, or what takes it back. */
export function changesOf({ edits }: UndoState, way: 'forth' | 'back'): ChangeSet | null {
  const parts: ChangeSet[] = [];
  for (let e = edits; e; e = e.before) parts.push(e[way]);
  return composed(way === 'forth' ? parts.reverse() : parts);
}

function composed(parts: ChangeSet[]): ChangeSet | null {
  while (parts.length > 1) parts = Array.from({ length: Math.ceil(parts.length / 2) }, (_, i) => (parts[2 * i + 1] ? parts[2 * i]!.compose(parts[2 * i + 1]!) : parts[2 * i]!));
  return parts[0] ?? null;
}

/**
 * The lines that crossing a step takes and brings in the text `was`, in vim's order: an undo goes from the
 * last of its changes to the first. Changes that do not say theirs count as one.
 */
export function linesCrossed({ edits, step }: UndoState, way: 'forth' | 'back', was: Text): SavedLines[] {
  const list: Edits[] = [];
  for (let e = edits; e; e = e.before) list.push(e);
  if (way === 'forth') list.reverse();
  const oldest = list[way === 'forth' ? 0 : list.length - 1];
  const out: (readonly SavedLines[])[] = [];
  let doc = was;
  let grown = 0;
  for (let i = 0; i < list.length;) {
    let to = i + 1;
    const alone = ({ lines, put }: Edits) => !!lines || put !== null;
    // What is typed goes together from the start of its insertion on; other changes are commands of their own.
    const parts = (at: number) => alone(list[at]!) || list[way === 'forth' ? at : at - 1]!.begins || !(list[at]!.typed || list[at - 1]!.typed);
    if (!alone(list[i]!)) while (to < list.length && !parts(to)) to++;
    const run = list.slice(i, to);
    let made = run[0]!.lines;
    // Behind the last of them nobody asks for the text.
    const next = made && to === list.length ? doc : composed(run.map((e) => e[way]))!.apply(doc);
    const { put } = run[0]!;
    const more = grown;
    grown = 0;
    // Once an insertion kept lines, typing on keeps no others: what it adds goes with those.
    const kept = way === 'forth' ? list[i - 1] : list[to];
    if (!made && kept && (kept.inside || (kept.typed && kept.lines?.length)) && run.every(({ typed, begins }) => typed && !begins)) {
      made = [];
      if (way === 'forth') out.push(longer(out.pop()!, next.lines - doc.lines));
      else grown = doc.lines - next.lines;
    }
    if (!made) {
      const [before, after] = way === 'forth' ? [doc, next] : [next, doc];
      const forth = composed((way === 'forth' ? run : run.slice().reverse()).map((e) => e.forth))!;
      made = brokenOff(run, before, after, forth) ?? oneByOne(lineChanges(before, after, forth, run.length === 1 ? run[0]!.joins : null));
      // An insertion keeps the line it began on first, whatever it does to the one above.
      const first = run[way === 'forth' ? 0 : run.length - 1]!;
      const line = first === oldest ? step?.line : first.begins ? firstLine(first.forth, before) : undefined;
      if (line && first.typed && (made.length === 0 || made[0]!.first === line - 1)) made = [{ first: line, countA: 1, countB: 1 }, ...made];
    }
    if (more) made = longer(made, more);
    // Vim begins a put by keeping none of the lines below the caret, which the mark `]` tells afterwards.
    if (put !== null) made = [{ first: put + 1, countA: 0, countB: 0 }, ...made];
    out.push(way === 'forth' ? made : made.slice().reverse());
    doc = next;
    i = to;
  }
  if (way === 'forth') return keptOnce(out.flat());
  return keptOnce(out.flat().reverse()).map(({ first, countA, countB }) => ({ first, countA: countB, countB: countA })).reverse();
}

/** The lines with the last of them grown by so many. */
const longer = (lines: readonly SavedLines[], by: number): SavedLines[] => lines.map((one, i) => (i === lines.length - 1 ? { ...one, countB: one.countB + by } : one));

/** The line the first of the changes is on. */
function firstLine(changes: ChangeSet, doc: Text): number | undefined {
  let line: number | undefined;
  changes.iterChangedRanges((from) => { line ??= doc.lineAt(from).number; });
  return line;
}

/** Text with line breaks typed in one place: its line becomes so many more, also when none of it is left there. */
function brokenOff(run: readonly Edits[], before: Text, after: Text, forth: ChangeSet): SavedLines[] | null {
  const came = after.lines - before.lines;
  if (came <= 0 || !run.every(({ typed }) => typed)) return null;
  const lines = new Set<number>();
  forth.iterChangedRanges((fromA, toA) => lines.add(before.lineAt(fromA).number).add(before.lineAt(toA).number));
  const [first] = lines;
  return lines.size === 1 ? [{ first: first!, countA: 1, countB: came + 1 }] : null;
}

/** Vim keeps a line once in a step however often it changes, as long as it is among the last ten kept and no line came or went since. */
function keptOnce(made: readonly SavedLines[]): SavedLines[] {
  const kept: SavedLines[] = [];
  for (const one of made) {
    let same = -1;
    for (let i = kept.length - 1; one.countA === 1 && i >= Math.max(0, kept.length - 10); i--) {
      const { first, countA, countB } = kept[i]!;
      if (countA !== countB || (countA > 1 && one.first >= first && one.first < first + countA)) break;
      if (countA === 1 && first === one.first) {
        same = i;
        break;
      }
    }
    if (same >= 0) kept.splice(same, 1);
    kept.push(one);
  }
  return kept;
}

/** Whether `changes` make `after` of `before`. */
const leadsTo = (changes: ChangeSet | null, before: Text, after: Text): boolean =>
  !!changes && changes.length === before.length && changes.newLength === after.length && changes.apply(before).eq(after);


/** The tree after an undo or redo. An insertion that took back all it typed is a step too, though it changes nothing. */
function crossed(tree: UndoTree, tr: Transaction, undone: boolean, now: number): UndoTree {
  const here = stateOf(tree, tree.at)!;
  const there = stateOf(tree, undone ? here.parent : tr.annotation(redoTo) ?? here.next);
  const crossing = undone ? here : there;
  const changes = there && crossing ? changesOf(crossing, undone ? 'back' : 'forth') : null;
  if (!there || !crossing || (tr.changes !== changes && !leadsTo(changes, tr.startState.doc, tr.newDoc))) return tr.docChanged ? freshTree(now) : tree;
  const vim = tr.startState.field(vimStateField, false);
  const states = tree.states.slice();
  const put = (state: UndoState) => { states[state.seq - states[0]!.seq] = state; };
  const [upper] = undone ? [there] : [here];
  put({ ...upper, next: crossing.seq });
  const left = states[here.seq - states[0]!.seq]!;
  put({ ...left, noLines: tree.noLines });
  // The marks and the selection there are now come back when it is crossed again.
  if (vim && crossing.step) put({ ...states[crossing.seq - states[0]!.seq]!, step: { ...crossing.step, marks: namedMarks(tr.startState.doc, vim), visual: crossing.step.visual && vim.lastVisual } });
  return { states, at: there.seq, open: false, time: crossing.time, noLines: there.noLines ?? true };
}

export const undoTree = StateField.define<UndoTree>({
  create: () => freshTree(Math.floor(Date.now() / 1000)),
  update(tree, tr) {
    if (tr.annotation(passing)) return tree;
    const kept = tr.annotation(savedLines)?.filter(({ only }) => only !== 'marks').map(({ first, countA, countB }) => ({ first, countA, countB }));
    const now = Math.floor((tr.annotation(Transaction.time) ?? Date.now()) / 1000);
    const undone = tr.isUserEvent('undo');
    if (undone || tr.isUserEvent('redo')) return crossed(tree, tr, undone, now);
    const col = tr.annotation(stepColumn);
    if (col !== undefined) return { ...tree, states: tree.states.map((s) => (s.seq === tree.at && s.step ? { ...s, step: { ...s.step, col } } : s)) };
    const next = tr.annotation(redoTo);
    if (next !== undefined) return { ...tree, before: next, states: tree.states.map((s) => (s.seq === tree.at ? { ...s, next } : s)) };
    // A command keeps its lines when it changes none of them too, and that is a step like any other.
    if (!tr.docChanged && !kept?.length) return tree;
    if (tr.annotation(Transaction.addToHistory) === false) return freshTree(now);

    const { doc } = tr.startState;
    const vim = tr.startState.field(vimStateField, false);
    const last = tree.states.at(-1)!;
    const name = tr.annotation(vimTransactionAnnotation);
    const { insertSession: session } = vim ?? {};
    const inserting = !!session && !session.oneShotNormal && !session.ended;
    const begins = !inserting || (name === 'insert' && !session.edited);
    const inside = inserting && !!name?.startsWith('put-') && session.insertedKeys.length > 0;
    const edits = (before: Edits | null): Edits => ({ forth: tr.changes, back: tr.changes.invert(doc), lines: kept, joins: joinsOf(tr), typed: name === 'insert', begins, inside, put: name?.startsWith('put-') ? doc.lineAt(tr.startState.selection.main.head).number : null, before });
    const left = tr.annotation(savedLines)?.reduce((n, { countA, countB, only }) => (only === 'undo' ? n : n + countB - countA), doc.lines);
    // A `:s` that puts nothing in place of nothing makes a line all the same, and so does `U`.
    const noLines = tr.docChanged || left === 0 || name === 'substitute' || name === 'line-undo' ? name === undefined || left === 0 : tree.noLines;
    if (tree.open && tree.at === last.seq && vim && !beginsStep(tr, vim)) {
      return { ...tree, noLines, states: [...tree.states.slice(0, -1), { ...last, edits: edits(last.edits) }] };
    }
    const start = tr.annotation(changeStart) ?? { pos: tr.startState.selection.main.head };
    const pos = Math.min(start.pos, doc.length);
    const line = doc.lineAt(pos);
    const step = vim ? { line: line.number, col: start.col ?? pos - line.from, marks: namedMarks(doc, vim), visual: vim.lastVisual?.startLine ? vim.lastVisual : null } : null;
    const seq = last.seq + 1;
    const states = tree.states.map((s) => (s.seq === tree.at ? { ...s, next: seq, noLines: tree.noLines } : s));
    states.push({ seq, parent: tree.at, next: null, edits: edits(null), step, time: now });
    // What the app puts in is a step by itself, in the middle of an insertion too.
    const alone = name === undefined && tr.annotation(isolateHistory) === 'full';
    return { states: states.slice(-UNDO_LEVELS - 2), at: seq, open: !alone, time: now + 1, noLines };
  },
});
