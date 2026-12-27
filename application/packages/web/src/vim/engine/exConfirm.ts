import { EditorSelection, type ChangeSet } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { MarkPos, SubstituteConfirmMatch, SubstituteConfirmState, SubstituteRange } from './types';
import { vimStateEffect, vimStateField, type VimEngineState, type VimPatch } from './state';
import { globalSubs, sizeNote, substitutedMessage } from './lineNotes';
import { asPrinted, lineStart } from './exCall';
import { lineByLine, linesReplaced } from './lineChanges';
import { clampNormalCol } from './unicode';
import { commitChange } from './undoStep';
import { stepColumn } from './undoTree';

/** Asks about the place `cs` is at; null ends the asking. */
export function askAbout(vim: VimEngineState, cs: SubstituteConfirmState | null): VimPatch {
  if (!cs) return { confirmSub: null, prompt: null, search: { ...vim.search, incsearchRange: null } };
  return {
    confirmSub: cs,
    prompt: { kind: 'confirm', prefix: '', value: `replace with ${cs.shown} (y/n/a/q/l/^E/^Y)?`, cursor: 0, historyIndex: null, lookFor: null },
    search: { ...vim.search, incsearchRange: { from: cs.place.from, to: cs.place.to } },
  };
}

type Confirmed = Pick<SubstituteConfirmState, 'shown' | 'seek' | 'wrong' | 'first' | 'last' | 'wantsAll' | 'rest' | 'print' | 'wanted'>;

/** Begins to ask about places to change (`:s/.../.../c`): the caret goes to the first. */
export function startConfirmSubstitute(view: EditorView, place: SubstituteConfirmMatch, command: Confirmed): void {
  const vim = view.state.field(vimStateField);
  ask(view, { ...command, place, printed: [], before: { lines: view.state.doc.lines }, all: command.wantsAll, old: null, appliedCount: 0, changedLines: new Set(), marked: null, stepLine: 0, after: null, modifiers: { keepsJumps: vim.keepsJumps, locksMarks: vim.locksMarks } }, place, command.rest !== null);
}

/** Asks about `place`, which may be on the next line of a `:g`. */
function ask(view: EditorView, cs: SubstituteConfirmState, place: SubstituteConfirmMatch, isNextLine: boolean): void {
  const { doc } = view.state;
  const { from, line } = place;
  const turn = isNextLine ? { first: line, last: line, all: cs.wantsAll, rest: cs.rest!.filter((end) => doc.lineAt(end).number > line) } : {};
  // Its line is written back before one on another line is asked about.
  const open = isSameLine(cs, place) ? {} : { stepLine: 0, old: null };
  view.dispatch({ selection: EditorSelection.cursor(from), effects: vimStateEffect.of(askAbout(view.state.field(vimStateField), { ...cs, ...turn, ...open, place })) });
}

const isSameLine = (cs: SubstituteConfirmState, next: SubstituteConfirmMatch | undefined) => next?.line === cs.place.line && next.down === 0;

/** Goes on with `next`, or in `range`, then with the next line of `:g`, or ends with the caret at `caret`. */
function goOn(view: EditorView, cs: SubstituteConfirmState, next: SubstituteConfirmMatch | undefined, range: SubstituteRange | null, caret: number): void {
  const { doc } = view.state;
  let place = next ?? (range ? cs.seek(range, caret)[0] : undefined);
  // The line's changes are one step, made when the last place on it has its answer: the caret of `u` goes there.
  // One that `:norm` or a macro goes on with keeps the caret of its first line.
  const isOwnStep = view.state.field(vimStateField).undoGroupDepth === 0 || (cs.changedLines.size === 1 && cs.before.lines === doc.lines);
  if (isOwnStep && cs.stepLine === cs.place.line && !isSameLine(cs, place)) view.dispatch({ annotations: stepColumn.of(caret - doc.lineAt(caret).from) });
  if (!place && cs.print && [...cs.changedLines].some((n) => n >= cs.first)) cs = { ...cs, printed: [...cs.printed, asPrinted(view, doc.lineAt(caret).number, cs.print)] };
  const isNextLine = !place && !!cs.rest?.length;
  if (isNextLine) {
    const lines = cs.rest!.map((end) => doc.lineAt(end).number);
    [place] = cs.seek({ first: lines[0]!, last: lines.at(-1)!, all: cs.wantsAll, only: new Set(lines) }, caret);
  }
  if (place) ask(view, cs, place, isNextLine);
  // `:g` has gone on to the last of its lines, though there was nothing to ask about on it.
  else finish(view, cs, isNextLine ? doc.lineAt(cs.rest!.at(-1)!).from : caret);
}

/** The places behind the one asked about on its line, looked for as vim does: in the line as it was, with only what stands before a line break put in above it. */
function onLine(view: EditorView, cs: SubstituteConfirmState, isPut: boolean, enough: number): SubstituteConfirmMatch[] {
  const { from, to, line, text } = cs.place;
  const { doc } = view.state;
  const { from: start, number } = doc.lineAt(from);
  const head = doc.sliceString(start, from);
  const above = isPut && text.includes('\n') ? head + untilBreak(text) : '';
  const insert = above + (cs.old ?? head) + doc.sliceString(from, to);
  const pos = start + insert.length;
  const now = number + above.split('\n').length - 1;
  const range = { first: now, last: now, all: true, only: new Set([now]), from: { line: now, pos }, enough };
  const isOther = above !== '' || cs.old !== null;
  const places = cs.seek(range, isPut ? start + above.length : pos - (to - from), isOther ? { from: start, to, insert } : undefined);
  return places.map((place) => ({ ...place, line, from: place.from - pos + to, to: place.to - pos + to }));
}

/** An edit from outside took the place asked about: on with the next one, in `range` or on the next line of `:g`. */
export function askOn(view: EditorView, range: SubstituteRange): void {
  const { confirmSub } = view.state.field(vimStateField);
  if (confirmSub) goOn(view, confirmSub, undefined, range, view.state.selection.main.head);
}

const untilBreak = (text: string) => text.slice(0, text.lastIndexOf('\n') + 1);

/** Changes `places`; `end` is where the last of them now ends. With `next` the line has one more to ask about. */
function change(view: EditorView, cs: SubstituteConfirmState, places: SubstituteConfirmMatch[], kind: string, isolate: 'none' | 'before', next?: SubstituteConfirmMatch): { after: SubstituteConfirmState; next: SubstituteConfirmMatch | undefined; end: number } {
  const { doc } = view.state;
  const commit = (replaced: { from: number; to: number; insert: string }[], step: 'none' | 'before', isOnlyAbove = false) => {
    const { doc: now } = view.state;
    const made = view.state.changes(lineByLine(now, replaced));
    const lines = linesReplaced(now, replaced);
    commitChange(view, kind, { changes: made, lines: isOnlyAbove ? lines.slice(0, -1) : lines, start: now.lineAt(replaced[0]!.from).from, isolate: step });
    return made;
  };
  const last = places.at(-1)!;
  const old = (cs.old ?? doc.sliceString(doc.lineAt(last.from).from, last.from)) + doc.sliceString(last.from, last.to);
  const above = untilBreak(last.text);
  let changes: ChangeSet;
  if (next?.down === 0 && above !== '' && (isolate === 'before' || cs.stepLine === last.line)) {
    // The lines above are put in at once, the rest of this one behind its last answer: two steps.
    const at = last.from + above.length;
    changes = commit([{ from: last.from, to: last.from, insert: above + old.slice(0, old.length - (last.to - last.from)) }], isolate, true);
    changes = changes.compose(commit([{ from: at, to: at + old.length, insert: last.text.slice(above.length) }], 'before'));
  } else changes = commit(places.map(({ from, to, text }) => ({ from, to, insert: text })), isolate);
  const { doc: now } = view.state;
  const end = changes.mapPos(last.to, 1);
  // A line of `:g` that a match has taken up has no turn.
  const row = (pos: number) => doc.lineAt(pos).number;
  const gone = new Set(places.flatMap(({ from, breaks }) => Array.from({ length: breaks }, (_, i) => row(from) + 1 + i)));
  return {
    end,
    next: next && { ...next, from: changes.mapPos(next.from, 1), to: changes.mapPos(next.to, 1) },
    after: {
      ...cs,
      appliedCount: cs.appliedCount + places.length,
      changedLines: new Set([...cs.changedLines, ...places.map(({ line }) => line)]),
      last: cs.last + now.lines - doc.lines,
      rest: cs.rest && cs.rest.filter((to) => !gone.has(row(to))).map((to) => changes.mapPos(to, 1)),
      marked: { first: cs.first, last: cs.last + now.lines - doc.lines, change: now.lineAt(end).number },
      // A step that a mapping goes on with began on another line.
      stepLine: next && (isolate === 'before' || cs.stepLine === last.line) ? last.line : 0,
      old: next ? old + doc.sliceString(last.to, next.from) : null,
    },
  };
}

/** An answer: `y`, `n`, `a`, `l`, `q`, `<Esc>` or `<C-c>`. */
export function handleConfirmSubstituteKey(view: EditorView, cs: SubstituteConfirmState, key: string): void {
  const { keepsJumps, locksMarks } = view.state.field(vimStateField);
  view.dispatch({ effects: vimStateEffect.of(cs.modifiers) });
  answer(view, cs, key);
  view.dispatch({ effects: vimStateEffect.of({ keepsJumps, locksMarks }) });
}

function answer(view: EditorView, cs: SubstituteConfirmState, key: string): void {
  const cur = cs.place;
  const { doc } = view.state;
  const line = doc.lineAt(cur.from).number;
  if (key === 'q' || key === '<Esc>' || key === '<C-c>' || key === '<C-[>') return goOn(view, cs, undefined, null, cur.from);
  if (key !== 'y' && key !== 'l' && key !== 'a' && key !== 'n') return;
  const { last, all } = key === 'l' ? { last: line, all: false } : cs;
  const goesOn = all && cur.breaks === 0 && line <= last;
  const places = goesOn ? onLine(view, cs, key !== 'n', key === 'a' ? Infinity : 1) : [];
  // The line is done, or the one below where the place was looked for is next.
  const below = (on: number) => (goesOn ? on + 1 : on - cur.down + 1);
  if (key === 'n') {
    const old = cs.old === null || !places[0] ? null : cs.old + doc.sliceString(cur.from, places[0].from);
    return goOn(view, { ...cs, old }, places[0], { first: below(line), last, all }, cur.from);
  }
  // Those on one line are one undo step. A mapping has a step of its own around all of its answers.
  const isolate = cs.stepLine === cur.line ? 'none' : 'before';
  const put = key === 'a' ? [cur, ...places] : [cur];
  let { after, next, end } = change(view, { ...cs, last, all }, put, key === 'a' ? 'substitute' : 'substitute-confirm', isolate, key === 'a' ? undefined : places[0]);
  const at = () => view.state.doc.lineAt(end);
  // A line that a match has joined goes on, without `g` too; behind the last one there is no going on.
  const { from, breaks, down } = put.at(-1)!;
  const ends = doc.lineAt(from).number + breaks;
  if (breaks > 0 && ends > last) after = { ...after, all: false };
  const isJoined = (breaks > 0 || (put.length > 1 && down > 0)) && ends <= last;
  const range: SubstituteRange = { last: after.last, all: after.all, ...(isJoined ? { first: cur.line, from: { line: at().number, pos: end } } : { first: below(at().number) }) };
  if (key !== 'a') return goOn(view, after, next, range, at().from);
  // Without asking it is a plain `:s` from there on.
  const others = after.seek({ ...range, enough: Infinity }, at().from);
  if (others.length > 0) ({ after, end } = change(view, after, others, 'substitute', 'none'));
  const { doc: now } = view.state;
  if (after.rest?.length) view.dispatch({ effects: vimStateEffect.of({ marks: { '.': { pos: now.line(line).from } } }) });
  goOn(view, { ...after, wanted: null, marked: { ...after.marked!, change: line } }, undefined, null, lineStart(now, at().number));
}

function finish(view: EditorView, cs: SubstituteConfirmState, at: number): void {
  const vim = view.state.field(vimStateField);
  const { doc } = view.state;
  const { marked } = cs;
  const line = doc.lineAt(at);
  // `:g` leaves the caret on the first character that is no blank, and the column wanted next is that one's.
  const goesToText = cs.rest !== null && marked !== null;
  // Behind `:g` they count with those of its other lines.
  if (vim.globalMarks && marked) [globalSubs.count, globalSubs.lines, globalSubs.moved] = [globalSubs.count + cs.appliedCount, globalSubs.lines + cs.changedLines.size, true];
  const total = substitutedMessage(cs.appliedCount, cs.changedLines.size) ?? (cs.rest && sizeNote(cs.before, doc)?.text) ?? null;
  const said = [cs.rest || vim.globalMarks ? null : total, ...cs.printed, cs.rest ? total : null].filter((text) => text !== null).join('\n');
  const start = (n: number): MarkPos => ({ pos: doc.line(Math.max(1, Math.min(doc.lines, n))).from });
  view.dispatch({
    selection: EditorSelection.cursor(goesToText ? lineStart(doc, line.number) : vim.insertSession ? at : line.from + clampNormalCol(line.text, at - line.from)),
    effects: vimStateEffect.of({
      ...askAbout(vim, null),
      desiredCol: goesToText ? null : cs.wanted,
      ...(marked ? { marks: { '[': start(marked.first), ']': marked.last < 1 ? null : start(marked.last), '.': start(marked.change) } } : {}),
      message: said === '' && !cs.wrong() ? null : { text: cs.wrong() ?? said, isError: cs.wrong() !== null, timestamp: Date.now() },
    }),
  });
}
