import { EditorSelection } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { DONE, setExMessage, show, type ExCall, type ExResult } from './exCall';
import { historyMeta, vimStateEffect, vimStateField, vimTransactionAnnotation, type VimEngineState } from './state';
import { linesFrom, savedLines } from './lineChanges';
import { clampNormalCol } from './unicode';
import { stepHistory, type Stepped } from './undoStep';
import { hasNoLines, redoTo, stateOf, undoTree, type UndoTree } from './undoTree';

/** For how long, in ms, a command may go through steps: many large ones would keep the page from drawing. It says how far it came. */
const MOST_TIME = 4000;

const nowInSeconds = () => Math.floor(Date.now() / 1000);

/** When a change was made, as vim says it. */
function whenOf(time: number): string {
  const ago = nowInSeconds() - time;
  if (ago < 100) return `${ago} second${ago === 1 ? '' : 's'} ago`;
  const at = new Date(time * 1000);
  const two = (...parts: number[]) => parts.map((n) => String(n).padStart(2, '0'));
  const clock = two(at.getHours(), at.getMinutes(), at.getSeconds()).join(':');
  return ago < 12 * 3600 ? clock : `${[at.getFullYear(), ...two(at.getMonth() + 1, at.getDate())].join('/')} ${clock}`;
}

const say = (view: EditorView, text: string) => view.dispatch({ effects: vimStateEffect.of({ message: { text, isError: false, timestamp: Date.now() } }) });

/** What vim says after an undo or redo. `asked` when a change was named, which it is then after. */
function tell(view: EditorView, steps: readonly Stepped[], hadNone: boolean, asked = false): void {
  const tree = view.state.field(undoTree, false);
  const here = tree && stateOf(tree, tree.at);
  if (!tree || !here || view.state.field(vimStateField).globalMarks) return;
  const hasNone = hasNoLines(view.state);
  // A note without lines counts as none, though it has an empty one.
  const gone = steps.reduce((n, s) => n + s.gone, hadNone ? -1 : 0);
  const came = steps.reduce((n, s) => n + s.came, hasNone ? -1 : 0);
  const less = gone - came;
  const what = less === 0 ? `${Math.abs(came)} change${came === 1 ? '' : 's'}` : less < 0 ? `${-less} more line${less === -1 ? '' : 's'}` : less === 1 ? '1 line less' : `${less} fewer lines`;
  // Asked for the change it is after already, vim says it is before that, when it is the last one.
  const stays = here.seq > 0 && asked && steps.length === 0 && here.next === null;
  const after = here.seq > 0 && !stays && (asked || steps.at(-1)?.kind === 'redo');
  const change = after || stays ? here : stateOf(tree, here.next);
  say(view, `${what}; ${after ? 'after' : 'before'} #${change?.seq ?? 0}  ${change ? whenOf(change.time) : ''}`.trimEnd());
}

/** `u` and `<C-r>`. False when there were not as many steps as that. */
export function undoOrRedo(view: EditorView, kind: 'u' | 'redo', count: number, setsWanted = true): boolean {
  const hadNone = hasNoLines(view.state);
  const steps: Stepped[] = [];
  const until = Date.now() + MOST_TIME;
  while (steps.length < Math.max(1, count) && Date.now() < until) {
    const step = stepHistory(view, kind, { setsWanted });
    if (!step) break;
    steps.push(step);
  }
  if (steps.length > 0) tell(view, steps, hadNone);
  else say(view, `Already at ${kind === 'u' ? 'oldest' : 'newest'} change`);
  if (steps.length === 0 && setsWanted) view.dispatch({ effects: vimStateEffect.of({ desiredCol: null }) });
  return steps.length === Math.max(1, count);
}

/** The state `seq` and those it was made from, back to the first. */
function wayTo(tree: UndoTree, seq: number): number[] {
  const way: number[] = [];
  for (let s = stateOf(tree, seq); s; s = stateOf(tree, s.parent)) way.push(s.seq);
  return way;
}

/** Goes to the state after the change `target`: up the tree as far as needed, then down. */
function goTo(view: EditorView, target: number, setsWanted = false): Stepped[] {
  const steps: Stepped[] = [];
  const treeNow = () => view.state.field(undoTree);
  const way = wayTo(treeNow(), target);
  const onWay = new Set(way);
  const until = Date.now() + MOST_TIME;
  const goes = (kind: 'u' | 'redo', child?: number) => {
    if (Date.now() > until) return false;
    const { at } = treeNow();
    const step = stepHistory(view, kind, { child, setsWanted });
    if (step) steps.push(step);
    return !!step && treeNow().at !== at;
  };
  while (!onWay.has(treeNow().at)) if (!goes('u')) return steps;
  for (const seq of way.slice(0, way.indexOf(treeNow().at)).reverse()) if (!goes('redo', seq)) return steps;
  return steps;
}

/** `g-` and `g+`, `:earlier` and `:later`: `by` changes or seconds back or on, whichever branch they are in. */
export function goInTime(view: EditorView, by: number, inSeconds = false): void {
  const tree = view.state.field(undoTree, false);
  if (!tree) return;
  const first = tree.states[0]!.seq;
  const last = tree.states.at(-1)!.seq;
  const now = tree.before === undefined ? tree.at : tree.before - 1;
  const hadNone = hasNoLines(view.state);
  let target = Math.max(first, Math.min(last, now + by));
  let before: number | null = null;
  if (inSeconds && last > 0) {
    // The change nearest to that time; going back, to before it.
    const time = Math.min(tree.time + by, nowInSeconds());
    const away = (s: { time: number }) => Math.abs(s.time - time);
    const there = tree.states.filter((s) => (by < 0 ? s.seq > first && s.seq <= now : s.seq > now));
    const nearest = there.reduce<(typeof there)[number] | null>((best, s) => (!best || away(s) < away(best) || (by >= 0 && s.time === best.time) ? s : best), null);
    if (!nearest) return say(view, `Already at ${by < 0 ? 'oldest' : 'newest'} change`);
    target = by < 0 ? nearest.parent ?? first : nearest.seq;
    if (by < 0 && !wayTo(tree, tree.at).includes(nearest.seq)) before = nearest.seq;
  } else if (by > 0 && target === now) return say(view, 'Already at newest change');
  const steps = goTo(view, target);
  // Before a change in another branch: that one is the next to come back.
  if (before !== null && view.state.field(undoTree).at === target) view.dispatch({ annotations: redoTo.of(before) });
  tell(view, steps, hadNone, by === 0 && stateOf(tree, tree.at)?.next === null);
}

/** Whether a command before it took the caret away, so that the column is taken anew from where an undo leaves it. */
const movedBefore = (c: ExCall) => c.head !== c.run.from && c.view.state.field(vimStateField).desiredCol === null;

/** `:redo`. */
export const redoCommand = (c: ExCall): ExResult => step(c, 'redo');

/** One step back or on. Where there is none it beeps, which ends what played it but not what stands behind `|`. */
function step(c: ExCall, kind: 'u' | 'redo'): ExResult {
  return undoOrRedo(c.view, kind, 1, movedBefore(c)) ? DONE : { ...DONE, ok: false, beeped: true };
}

/** `:undo`, and with a number to the state after that change. */
export function undoCommand(c: ExCall): ExResult {
  // Two numbers name no state: `:%u` is `:u`.
  const target = c.given > 1 ? null : c.count ?? (c.given > 0 ? c.last : null);
  if (target === null) return step(c, 'u');
  const tree = c.view.state.field(undoTree, false);
  if (!tree || (target > 0 && !stateOf(tree, target))) return setExMessage(c.view, `E830: Undo number ${target} not found`, true);
  const hadNone = hasNoLines(c.view.state);
  tell(c.view, goTo(c.view, Math.max(target, tree.states[0]!.seq), movedBefore(c)), hadNone, true);
  return DONE;
}

/** `:earlier` and `:later`: a count, or a time as `10s`, `5m`, `2h` or `1d`. */
export function timeCommand(c: ExCall): ExResult {
  const read = /^(?:(\d+)([smhd]?))?$/.exec(c.args);
  if (!read) return setExMessage(c.view, `E475: Invalid argument: ${c.args}`, true);
  const unit = { s: 1, m: 60, h: 3600, d: 86_400 }[read[2] ?? ''];
  const by = Number(read[1] ?? 1) * (unit ?? 1);
  goInTime(c.view, c.name === 'earlier' ? -by : by, unit !== undefined);
  return DONE;
}

/** `:undolist`: the last state of each branch, and how many changes lead there. */
export function undoList(c: ExCall): ExResult {
  const tree = c.view.state.field(undoTree, false);
  const parents = new Set(tree?.states.map((s) => s.parent));
  const leaves = tree?.states.filter((s) => s.parent !== null && !parents.has(s.seq)) ?? [];
  if (!tree || leaves.length === 0) return setExMessage(c.view, 'Nothing to undo', false);
  const lines = leaves.map((leaf) => {
    let changes = 0;
    for (let s = stateOf(tree, leaf.parent); s; s = stateOf(tree, s.parent)) changes++;
    return `${String(leaf.seq).padStart(6)} ${String(changes).padStart(7)}  ${whenOf(leaf.time)}`;
  });
  return show(c, ['number changes  when               saved', ...lines]);
}

/** `U`: the line changed last as it was, and again as it is. False when there is none. */
export function undoLine(view: EditorView, vim: VimEngineState): boolean {
  const { doc, selection } = view.state;
  const { lineUndo } = vim;
  if (!lineUndo || lineUndo.lineNumber > doc.lines) return false;
  const { from, to, text, number } = doc.line(lineUndo.lineNumber);
  const { head } = selection.main;
  const col = doc.lineAt(head).number === number ? head - from : lineUndo.originalCol;
  const { originalText } = lineUndo;
  const meta = historyMeta(view.state, 'full', true);
  view.dispatch({
    changes: { from, to, insert: originalText },
    selection: EditorSelection.cursor(from + (vim.insertSession ? Math.min(originalText.length, lineUndo.originalCol) : clampNormalCol(originalText, lineUndo.originalCol))),
    userEvent: meta.userEvent,
    annotations: [vimTransactionAnnotation.of('line-undo'), savedLines.of([linesFrom(number)]), ...meta.annotations],
    effects: [
      ...meta.effects,
      vimStateEffect.of({
        marks: { '.': { pos: from } },
        lineUndo: { lineNumber: number, originalText: text, originalCol: col },
        desiredCol: null,
      }),
    ],
  });
  return true;
}
