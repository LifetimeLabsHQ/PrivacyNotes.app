import { Annotation, MapMode, type ChangeDesc, type Text } from '@codemirror/state';
import type { JumpEntry, LastVisualState, MarkPos } from './types';
import type { VimEngineState, VimPatch } from './state';
import { followByLines, followLine, followSaved, lineChanges, linesChanged, markAt, placeOf, type Joins, type LineChange, type LinePlace, type SavedLines } from './lineChanges';
import { moveParagraph, moveSentence } from './textWalk';
import { visualEnd, visualMark } from './visualArea';

/** The change beside it moves lines `first` to `last` below line `dest` (`:m`): what is on them goes along. */
export const linesMoved = Annotation.define<{ first: number; last: number; dest: number }>();
type LinesMoved = { first: number; last: number; dest: number };

/** The change beside it breaks `line` at these blanks, by column ('textwidth'): what stands behind them goes along, which a break that was typed leaves. */
export const linesWrapped = Annotation.define<LinesWrapped>();
export interface LinesWrapped { line: number; breaks: readonly { to: number; indent: number }[] }

const LIST_SIZE = 100;
const isNamed = (name: string) => /^[a-z]$/.test(name);
/** The marks there can be. */
export const MARK_NAMES = /^[a-zA-Z0-9'`"[\]<>^.(){}]$/;

/** Where the mark `name` is, or null when it is not set. */
export function markPos(doc: Text, head: number, vim: VimEngineState, name: string): number | null {
  if (name === '<' || name === '>') return vim.lastVisual ? visualMark(doc, vim.lastVisual, name) : null;
  if (name === '{' || name === '}') return moveParagraph(doc, head, name === '}' ? 1 : -1, 1)?.pos ?? null;
  if (name === '(' || name === ')') return moveSentence(doc, head, name === ')' ? 1 : -1, 1);
  const mark = vim.marks[name === '`' ? "'" : name];
  return mark && !mark.beyond ? Math.min(mark.pos, doc.length) : null;
}

/** The marks `m` and `:mark` set, `<` and `>` as an end of the last selection. */
export const MARK_SET_TAKES = /^[a-zA-Z0-9'`"[\]<>]$/;

export function markAs(doc: Text, vim: VimEngineState, name: string, pos: number): VimPatch {
  if (name === "'" || name === '`') {
    // It is a place in the jump list, and holds also when the caret stays there.
    const { jumplist, jumpIndex, marks } = pushJump(vim, pos);
    return marks ? { jumplist, jumpIndex, marks: { ...marks, [BEFORE]: null } } : {};
  }
  if (name !== '<' && name !== '>') return { marks: { [name]: { pos } } };
  const line = doc.lineAt(pos);
  const last = vim.lastVisual ?? { mode: 'visual' as const, startLine: 0, startCol: 0, endLine: 0, endCol: 0, dollarSticky: false };
  const [at, col] = [line.number, pos - line.from];
  return { lastVisual: name === '<' ? { ...last, startLine: at, startCol: col } : { ...last, endLine: at, endCol: col } };
}

/** Whether a mark stays when its line goes, at the one that takes its place. */
export const outlivesLine = (name: string): boolean => !/^[a-z^.'`"]$/.test(name);

/** Whether the mark is on a line that is gone. */
export const isBeyond = (doc: Text, vim: VimEngineState, name: string) =>
  (name === '<' || name === '>' ? ((vim.lastVisual && visualEnd(vim.lastVisual, name)?.line) ?? 0) > doc.lines : (vim.marks[name]?.beyond ?? 0) > 0);

export interface EditKind {
  joins: Joins;
  moved?: LinesMoved;
  wrapped?: LinesWrapped;
  saved?: readonly SavedLines[] | null;
  /** The lines that count as changed, one after the other, when they are not those the change shows. */
  counted: readonly number[] | null;
}

/**
 * The change list with one more place, or the last one moved: a step has one place, and so have changes close together
 * on a line. `newChange` stays until the step has its place: a command that changed nothing leaves it to the next one.
 */
export function withChange(doc: Text, { changelist: list, newChange, options }: Pick<VimEngineState, 'changelist' | 'newChange' | 'options'>, point: MarkPos): Pick<VimEngineState, 'changelist' | 'changeIndex' | 'newChange'> {
  const last = list.at(-1);
  const [here, there] = [placeOf(doc, point), last && placeOf(doc, last)];
  const near = there?.line === here.line && Math.abs(here.col - there.col) <= (options.textwidth || 79);
  const adds = !last || (newChange && !near);
  const changelist = [...(adds ? list : list.slice(0, -1)), point].slice(-LIST_SIZE);
  return { changelist, changeIndex: changelist.length, newChange: newChange && !adds };
}

/** The marks, jumps and changes after an edit. */
export function followEdit(vim: VimEngineState, before: Text, after: Text, changes: ChangeDesc, { joins, moved, wrapped, saved: told, counted }: EditKind): Partial<VimEngineState> {
  const forMarks = told?.filter(({ only }) => only !== 'undo');
  const saved = forMarks?.length ? forMarks : null;
  const list = saved ? [] : lineChanges(before, after, changes, joins);
  const along = (at: LinePlace, keep: boolean) => (moved ? followMove(moved, at, before.lines) : wrapped ? followWrap(wrapped, at) : saved ? followSaved(saved, at, keep) : followLine(before, after, changes, list, at, keep, joins));
  const follow = (at: LinePlace, keep: boolean) => (vim.locksMarks ? at : along(at, keep));
  const byLines = !moved && !wrapped && !saved && !vim.locksMarks;
  const marks: Record<string, MarkPos> = {};
  for (const [name, mark] of Object.entries(vim.marks)) {
    const was = placeOf(before, mark);
    // The first two stay at their line and column until something sets them, and `"` where it is before anything set it.
    const stays = name === '[' || name === ']' || (name === '"' && was.line === 1 && was.col === 0);
    const at = stays ? was : name === '"' && byLines ? followByLines(list, was) : (/['`]/.test(name) ? along : follow)(was, outlivesLine(name));
    if (at) marks[name] = markAt(after, at);
  }
  const kept = (entries: readonly JumpEntry[]) => entries.map((e) => markAt(after, follow(placeOf(before, e), true)!));
  // One after the other, as vim makes them: the last is the mark `.`.
  const lines = counted ?? (moved ? [Math.min(moved.first, moved.dest + 1)] : saved ? linesChanged(saved) : null);
  const points = lines ? lines.map((line) => markAt(after, { line, col: 0 })) : changePoints(before, after, list);
  let changed: Pick<VimEngineState, 'changelist' | 'changeIndex' | 'newChange'> = { changelist: kept(vim.changelist), changeIndex: vim.changeIndex, newChange: vim.newChange };
  if (points.length > 0 && !vim.keepsJumps) {
    marks['.'] = points.at(-1)!;
    // Once the step has its place each one after it only moves that: the last is enough, and a `:%s` has thousands.
    for (let i = 0; i < points.length; i = changed.newChange ? i + 1 : Math.max(i + 1, points.length - 1)) {
      changed = withChange(after, { ...changed, options: vim.options }, points[i]!);
    }
  }
  let { lastVisual } = vim;
  if (lastVisual) {
    const end = (line: number, col: number) => follow({ line, col }, true)!;
    const [a, b] = [end(lastVisual.startLine, lastVisual.startCol), end(lastVisual.endLine, lastVisual.endCol)];
    lastVisual = { ...lastVisual, startLine: a.line, startCol: a.col, endLine: b.line, endCol: b.col };
  }
  return { marks, jumplist: kept(vim.jumplist), ...changed, lastVisual };
}

function followMove({ first, last, dest }: LinesMoved, { line: at, col }: LinePlace, lines: number): LinePlace {
  const [count, down] = [last - first + 1, dest > last];
  // Vim holds the moved lines behind the last one for a moment, and takes along a place left there when its line went.
  const line = at > lines && at <= lines + count ? first + at - lines - 1 : at;
  let to = line;
  if (line >= first && line <= last) to += down ? dest - last : dest + 1 - first;
  else if (down && line > last && line <= dest) to -= count;
  else if (!down && line > dest && line < first) to += count;
  return { line: to, col };
}

function followWrap({ line: on, breaks }: LinesWrapped, { line, col }: LinePlace): LinePlace {
  if (line !== on) return { line: line < on ? line : line + breaks.length, col };
  const passed = breaks.filter(({ to }) => to <= col);
  const last = passed.at(-1);
  return last ? { line: line + passed.length, col: col - last.to + last.indent } : { line, col };
}

/**
 * Where a place goes with a change from outside the editor: behind text put right there. At the end of a line it
 * stays at the end of that line, else lines put below the last one would take the caret and what is typed along.
 */
export function placeThrough(before: Text, after: Text, changes: ChangeDesc, place: number): number {
  const pos = Math.min(place, before.length);
  const line = before.lineAt(pos);
  let to = changes.mapPos(pos, 1);
  if (pos === line.to) changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    const last = after.lineAt(toB);
    const number = after.lineAt(fromB).number + line.number - before.lineAt(fromA).number;
    // Whole lines that come above an empty one push it down.
    const pushed = line.length === 0 && fromA === toA && last.from === toB;
    if (toA === pos && number < last.number && !pushed) to = after.line(number).to;
  }, true);
  return to;
}

/** The last selection with its ends on the characters they were on, or on their lines when it took whole ones. Null when nothing is left of it. */
function selectionThrough(last: LastVisualState, before: Text, after: Text, changes: ChangeDesc): LastVisualState | null {
  const isLines = last.mode === 'visual-line';
  const lineOf = (number: number) => before.line(Math.max(1, Math.min(before.lines, number)));
  const placeOf = (number: number, col: number) => lineOf(number).from + (isLines ? 0 : Math.min(col, lineOf(number).length));
  const gone = (number: number) => number > before.lines;
  if (last.startLine && last.endLine && !(gone(last.startLine) && gone(last.endLine))) {
    const [from, to] = [placeOf(last.startLine, last.startCol), placeOf(last.endLine, last.endCol)].sort((a, b) => a - b) as [number, number];
    const end = isLines ? before.lineAt(to).to : Math.min(to + 1, before.length);
    if (end > from && changes.mapPos(from, -1) === changes.mapPos(end, 1)) return null;
  }
  const along = (number: number, col: number): [number, number] => {
    if (!number) return [number, col];
    // On a line that is gone it stays as far below the last, and `gv` has nothing to select.
    if (gone(number)) return [number + after.lines - before.lines, col];
    const pos = placeThrough(before, after, changes, placeOf(number, col));
    const line = after.lineAt(pos);
    return [line.number, isLines ? col : pos - line.from + Math.max(0, col - lineOf(number).length)];
  };
  const [startLine, startCol] = along(last.startLine, last.startCol);
  const [endLine, endCol] = along(last.endLine, last.endCol);
  return { ...last, startLine, startCol, endLine, endCol };
}

/** The same after a change from outside the editor (sync, the split preview): every place stays with its text. */
export function followOutside(vim: VimEngineState, before: Text, after: Text, changes: ChangeDesc): Partial<VimEngineState> {
  // One on a line that is gone stays as far below the last.
  const at = (mark: MarkPos): MarkPos => (mark.beyond ? { ...mark, pos: after.length } : { pos: placeThrough(before, after, changes, mark.pos) });
  const marks: Record<string, MarkPos> = {};
  for (const [name, mark] of Object.entries(vim.marks)) {
    if (isNamed(name) && changes.mapPos(Math.min(mark.pos, before.length), 1, MapMode.TrackDel) === null) continue;
    marks[name] = at(mark);
  }
  return {
    marks,
    jumplist: vim.jumplist.map(at),
    changelist: vim.changelist.map(at),
    lastVisual: vim.lastVisual && selectionThrough(vim.lastVisual, before, after, changes),
  };
}

/** Where vim puts the mark `.`: at the change, or at the start of the line when whole lines changed. */
function changePoint(after: Text, list: readonly LineChange[]): MarkPos {
  let delta = 0;
  for (const c of list.slice(0, -1)) delta += c.countB - c.countA;
  const c = list.at(-1)!;
  // Of lines joined, vim's last change is the first one that went.
  if (!c.whole && c.countB === 1 && c.countA > 1) return markAt(after, { line: c.first + delta + 1, col: 0 });
  return c.whole ? markAt(after, { line: c.first + delta, col: 0 }) : { pos: c.fromB };
}

/** With lines joined, the end of the line that the first of them comes to changes before they go. */
function changePoints(before: Text, after: Text, list: readonly LineChange[]): MarkPos[] {
  let delta = 0;
  for (const { first, countA, countB, whole, fromA } of list) {
    if (!whole && countB === 1 && countA > 1) return [markAt(after, { line: first + delta, col: fromA - before.line(first).from }), changePoint(after, list)];
    delta += countB - countA;
  }
  return [changePoint(after, list)];
}

/** The nearest of the marks `a` to `z` after `pos` or before it, `count` times on; `lines` when only their lines count. */
export function nextMark(doc: Text, vim: VimEngineState, pos: number, dir: 1 | -1, count: number, lines: boolean): number {
  const places = Object.entries(vim.marks).filter(([name]) => isNamed(name)).map(([, mark]) => Math.min(mark.pos, doc.length));
  let at = pos;
  for (let left = count; left > 0; left--) {
    const { from, to } = doc.lineAt(at);
    const next = places.filter((p) => (dir === 1 ? p > (lines ? to : at) : p < (lines ? from : at)));
    if (next.length === 0) break;
    at = dir === 1 ? Math.min(...next) : Math.max(...next);
  }
  return at;
}

/** The mark before the one a jump has just set, kept under this name until the command is over. */
const BEFORE = '`';

/** Remembers `from` as the place a jump left (vim's `setpcmark`); all of a `:g` is one jump. See `afterJump` for one to where the caret is. */
export function pushJump(vim: VimEngineState, from: number | MarkPos): VimPatch & { jumplist: JumpEntry[] } {
  if (vim.globalMarks || vim.keepsJumps) return { jumplist: vim.jumplist };
  const left = typeof from === 'number' ? { pos: from } : from;
  const jumplist = [...vim.jumplist, left].slice(-LIST_SIZE);
  // Where there is none before, it is the place itself, also when the caret stayed there.
  return { jumplist, jumpIndex: jumplist.length, marks: { "'": left, [BEFORE]: vim.marks["'"] ?? null } };
}

/** At the end of a command that jumped: the mark is the one before when the caret is where it was, or when its line is gone. */
export function afterJump(doc: Text, { marks }: VimEngineState, head: number): VimPatch | null {
  const { [BEFORE]: before, "'": left } = marks;
  if (!before) return null;
  const [was, is] = [left && placeOf(doc, left), placeOf(doc, { pos: head })];
  return { marks: { [BEFORE]: null, ...(!was || (was.line === is.line && was.col === is.col) ? { "'": before } : {}) } };
}

/** Of the jumps to one line only the last stays. */
export function oneJumpPerLine(doc: Text, vim: VimEngineState): { list: JumpEntry[]; index: number } {
  const row = (e: JumpEntry) => placeOf(doc, e).line;
  const lastOn = new Map(vim.jumplist.map((e, i) => [row(e), i]));
  const list: JumpEntry[] = [];
  let index = vim.jumpIndex;
  vim.jumplist.forEach((e, i) => {
    if (vim.jumpIndex === i) index = list.length;
    if (lastOn.get(row(e)) === i) list.push(e);
  });
  return { list, index: vim.jumpIndex >= vim.jumplist.length ? list.length : index };
}

/** `<C-o>` and `<C-i>`: `count` places back (negative) or on in the jump list; `to` is null at its end. */
export function moveInJumps(doc: Text, vim: VimEngineState, head: number, count: number): { patch: VimPatch; to: number | null } {
  let { list, index } = oneJumpPerLine(doc, vim);
  let patch: VimPatch = { jumplist: list, jumpIndex: index };
  if (list.length === 0 || index + count < 0 || index + count >= list.length) return { patch, to: null };
  const leaves = index === list.length;
  if (leaves) {
    // The first step back adds the place it leaves.
    const pushed = pushJump({ ...vim, jumplist: list }, head);
    list = pushed.jumplist;
    patch = pushed;
    index = list.length - 1;
    if (index + count < 0) return { patch: { ...patch, jumpIndex: index }, to: null };
  }
  index += count;
  const { pos, beyond } = list[index]!;
  const message = { text: 'E19: Mark has invalid line number', isError: true, timestamp: Date.now() };
  // Only a jump to another place moves the mark.
  const marks = leaves && (beyond || pos !== head) ? { marks: { "'": { pos: head } } } : {};
  return { patch: { ...patch, ...marks, jumpIndex: index, ...(beyond ? { message } : {}) }, to: beyond ? null : pos };
}

/** `g;` and `g,`: `count` places back or on in the change list; null at its end. */
export function moveInChanges(vim: VimEngineState, count: number): { patch: VimPatch; to: MarkPos } | 'none' | 'start' | 'end' {
  const { changelist, changeIndex: at } = vim;
  if (changelist.length === 0) return 'none';
  const last = changelist.length - 1;
  let to = at + count;
  if (to < 0) {
    if (at === 0) return 'start';
    to = 0;
  } else if (to > last) {
    if (at === last) return 'end';
    to = last;
  }
  return { patch: { changeIndex: to }, to: changelist[to]! };
}

/** The lower-case marks as an undo step keeps them, by line and column. */
export function namedMarks(doc: Text, vim: VimEngineState): Record<string, { line: number; col: number }> {
  const kept: Record<string, { line: number; col: number }> = {};
  for (const [name, { pos }] of Object.entries(vim.marks)) {
    if (!isNamed(name)) continue;
    const line = doc.lineAt(Math.min(pos, doc.length));
    kept[name] = { line: line.number, col: Math.min(pos, doc.length) - line.from };
  }
  return kept;
}

/** A place on a line, no further right than the line goes. */
export function placeAt(doc: Text, line: number, col: number): number {
  const l = doc.line(Math.max(1, Math.min(doc.lines, line)));
  return l.from + Math.min(col, l.length);
}
