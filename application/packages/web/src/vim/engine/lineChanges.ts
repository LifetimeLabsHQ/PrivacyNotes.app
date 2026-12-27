import { Annotation, type ChangeDesc, type Text } from '@codemirror/state';
import type { MarkPos } from './types';

/**
 * One change as vim sees it: `countA` lines from line `first` on become
 * `countB` lines. `whole` when lines came, went or were swapped entire; else
 * the change lies within its lines, from `fromB` on.
 */
export interface LineChange {
  first: number;
  countA: number;
  countB: number;
  whole: boolean;
  fromA: number;
  toA: number;
  fromB: number;
}

/** What a change does to the lines it joins: `text` deletes from the one into the other, `lines` only what is between them. `below` opened a line below the one it is on, and in a `flow` only the blanks between the words change. */
export type Joins = 'text' | 'lines' | 'below' | 'flow' | null;

/** The changes from top to bottom, each with the lines it touches. With `joins` a break that went joined two lines, else its line went. */
export function lineChanges(before: Text, after: Text, changes: ChangeDesc, joins: Joins): LineChange[] {
  const found: LineChange[] = [];
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    const first = before.lineAt(fromA);
    const last = before.lineAt(toA);
    const newFirst = after.lineAt(fromB);
    const newLast = after.lineAt(toB);
    const lost = last.number - first.number;
    const added = newLast.number - newFirst.number;
    const at = { fromA, toA, fromB };
    if ((joins && joins !== 'below') || lost === added) {
      found.push({ ...at, first: first.number, countA: lost + 1, countB: added + 1, whole: false });
    } else if (joins !== 'below' && fromA === first.from && toA === last.from && fromB === newFirst.from && toB === newLast.from) {
      found.push({ ...at, first: first.number, countA: lost, countB: added, whole: true });
    } else if (fromA === first.to && toA === last.to && fromB === newFirst.to && toB === newLast.to) {
      found.push({ ...at, first: first.number + 1, countA: lost, countB: added, whole: true });
    } else {
      found.push({ ...at, first: first.number, countA: lost + 1, countB: added + 1, whole: fromA === first.from && toA === last.to });
    }
  });
  return found;
}

/**
 * `countA` lines from line `first` on become `countB`. Of several each has the numbers its lines have when
 * its turn comes. `only` when undo keeps other lines than those the marks follow; `loses` is a line whose marks go although it stays.
 */
export interface SavedLines { first: number; countA: number; countB: number; only?: 'marks' | 'undo'; loses?: number }

/** The lines a change takes and brings, in the order vim does, where the text alone leaves it open: a line put beside an empty one. */
export const savedLines = Annotation.define<readonly SavedLines[]>();

/** Lines kept, and as many there afterwards. */
export const linesFrom = (first: number, last = first): SavedLines => ({ first, countA: last - first + 1, countB: last - first + 1 });

/** All lines gone, the last `countA` at once: for undo an empty one takes their place. */
export const noneLeft = (countA: number): SavedLines[] => [{ first: 1, countA, countB: 1, only: 'undo' }, { first: 1, countA, countB: 0, only: 'marks' }];

/**
 * The lines a `:s` brings and takes with one match on `line`: the marks there stay on its first part, and those of
 * the lines the match took go, or with `whole` those of the first one, when it took the last one's break too.
 */
export function linesBroken(line: number, breaks: number, taken: number, whole: boolean): SavedLines[] {
  const brought: SavedLines = { first: line + 1, countA: 0, countB: breaks, only: 'marks' };
  if (taken === 0) return [brought];
  return [brought, { ...(whole ? { first: line + breaks, countA: 1, countB: 1 - taken } : { first: line + breaks + 1, countA: taken, countB: 0 }), only: 'marks' }];
}

/** The places of one line as one change: tens of thousands of small ones are dear to draw and to take back. */
export function lineByLine(doc: Text, changes: readonly { from: number; to: number; insert: string }[]): { from: number; to: number; insert: string }[] {
  const out: { from: number; to: number; insert: string }[] = [];
  let end = -1;
  for (const change of changes) {
    const before = out.at(-1);
    if (before && change.from <= end) {
      before.insert += doc.sliceString(before.to, change.from) + change.insert;
      before.to = change.to;
    } else {
      out.push({ ...change });
      end = doc.lineAt(change.from).to;
    }
  }
  return out;
}

/** The lines vim keeps for substitutions, one by one: a line for each break put in, the line itself, and those a match took with it. */
export function linesReplaced(doc: Text, changes: readonly { from: number; to: number; insert: string }[]): SavedLines[] {
  const out: SavedLines[] = [];
  let delta = 0;
  let down = 0;
  // Most stand on the line of the one before.
  let at = doc.line(1);
  const lineOf = (pos: number) => (pos >= at.from && pos <= at.to ? at : (at = doc.lineAt(pos)));
  const moves = changes.some(({ from, to, insert }) => insert.includes('\n') || to > lineOf(from).to);
  changes.forEach(({ from, to, insert }, i) => {
    const line = lineOf(from).number;
    const taken = lineOf(to).number - line;
    const breaks = insert.includes('\n') ? insert.split('\n').length - 1 : 0;
    if (moves) {
      out.push(...linesBroken(line + down, breaks, taken, to === lineOf(to).from));
      down += breaks - taken;
    }
    for (const until = breaks + delta; delta < until; delta++) out.push({ first: line + delta, countA: 0, countB: 1, only: 'undo' });
    if (taken === 0 && i + 1 < changes.length && lineOf(changes[i + 1]!.from).number === line) return;
    out.push({ ...linesFrom(line + delta), only: 'undo' });
    if (taken > 0) out.push({ first: line + delta + 1, countA: taken, countB: 0, only: 'undo' });
    delta -= taken;
  });
  return out;
}

/** The first line each of them changed. */
export const linesChanged = (saved: readonly SavedLines[]): number[] => saved.filter((b) => b.countA + b.countB > 0 && b.loses === undefined).map((b) => b.first);

/** The same for a `:s`. It is one change however many lines it takes, and sets the mark `.` itself when it is done; one that asks makes a change of each answer. */
export function linesSubstituted(saved: readonly SavedLines[], asks: boolean): number[] {
  if (!asks) return [];
  // The lines a match took go before the line it is on changes.
  return linesChanged(saved.filter(({ only }) => only === 'undo').flatMap((b, i, all) => (b.countB === 0 ? [] : all[i + 1]?.countB === 0 ? [all[i + 1]!, b] : [b])));
}

/** Changes from top to bottom as if each were made after the last. */
export function oneByOne(list: readonly LineChange[]): SavedLines[] {
  let delta = 0;
  return list.map(({ first, countA, countB }) => {
    const at = { first: first + delta, countA, countB };
    delta += countB - countA;
    return at;
  });
}

export interface LinePlace { line: number; col: number }

/** Where a mark is, with the column it wants when its line became shorter than that. */
export function placeOf(doc: Text, { pos, col, beyond }: MarkPos): LinePlace {
  if (beyond) return { line: doc.lines + beyond, col: col ?? 0 };
  const line = doc.lineAt(Math.min(pos, doc.length));
  return { line: line.number, col: col ?? Math.min(pos, doc.length) - line.from };
}

export function markAt(doc: Text, { line, col }: LinePlace): MarkPos {
  if (line > doc.lines) return { pos: doc.length, col, beyond: line - doc.lines };
  const { from, length } = doc.line(Math.max(1, line));
  return col > length ? { pos: from + length, col } : { pos: from + col };
}

/**
 * Where a place in the text goes, as vim's marks do: it keeps its line and its
 * column, whatever is typed before it on that line. On a deleted line it is
 * lost (`null`), or with `keep` moves to where the first of them was.
 */
export function followLine(before: Text, after: Text, changes: ChangeDesc, list: readonly LineChange[], { line, col }: LinePlace, keep: boolean, joins: Joins): LinePlace | null {
  if (joins === 'flow') return followFlow(before, after, changes, { line, col });
  let number = line;
  for (const c of list) {
    if (c.first > line) break;
    const index = line - c.first;
    const start = number - index;
    if (index >= c.countA) {
      number += c.countB - c.countA;
    } else if (c.whole && index >= c.countB) {
      return keep ? { line: start + c.countB, col } : null;
    } else if (!c.whole && c.countA !== c.countB) {
      if (joins === 'text' && index > 0) {
        if (index < c.countA - 1 && !keep) return null;
        return { line: start, col: c.fromA - before.line(c.first).from + col };
      }
      // A line split or joined takes the places after the break with it.
      const { from, to, length } = before.line(line);
      const at = from + Math.min(col, length);
      if (index > 0 && c.countB < c.countA) {
        if (at < c.toA && col <= length) return inBlanks(after, changes, c, at - from, { from, to });
        // One right of a line that got shorter stays as far right of what is left of it.
        const joined = placeOf(after, { pos: changes.mapPos(at, 1) });
        return { ...joined, col: joined.col + Math.max(0, col - length) };
      }
    }
  }
  return { line: number, col };
}

/** The same for the mark `"`, which only lines that come and go move: its column stays, and a line joined to another is gone. */
export function followByLines(list: readonly LineChange[], { line, col }: LinePlace): LinePlace | null {
  let number = line;
  for (const { first, countA, countB } of list) {
    if (line >= first + countA) number += countB - countA;
    else if (line >= first + countB) return null;
  }
  return { line: number, col };
}

/** A place in the blanks taken from the front of a line joined: as far before its text as it was, but on the join at least. */
function inBlanks(after: Text, changes: ChangeDesc, { fromA, toA }: LineChange, col: number, line: { from: number; to: number }): LinePlace {
  const join = changes.mapPos(fromA, -1);
  const { number, from } = after.lineAt(join);
  // Of a line with nothing else all went, and what the change does behind it belongs to the next one.
  const less = toA > line.to ? line.to - line.from : toA - line.from - (changes.mapPos(toA, 1) - join);
  const end = join - from;
  return { line: number, col: less > end && col <= less - end ? 0 : Math.max(end, end - less + col) };
}

const indentOf = (text: string) => text.length - text.trimStart().length;

/** The same when lines are filled anew: a line's indent changes without the places on it. */
function followFlow(before: Text, after: Text, changes: ChangeDesc, { line, col }: LinePlace): LinePlace {
  const { from, length, text } = before.line(Math.min(line, before.lines));
  const start = changes.mapPos(from, -1);
  const first = after.lineAt(start);
  const indent = indentOf(text);
  // Only a line that was joined and broken off again loses its indent, and its places move left by as much.
  if (first.from === start && col <= first.length && (indent === 0 || indentOf(first.text) > 0)) return { line: first.number, col };
  // The blanks before a line that was joined became the space there.
  const to = col < indent && indent < length ? changes.mapPos(from + indent, 1) - 1 : changes.mapPos(from + Math.min(col, length), 1);
  const now = after.lineAt(to);
  const was = before.lineAt(changes.invertedDesc.mapPos(now.from, -1));
  const shift = changes.mapPos(was.from, -1) === now.from && indentOf(now.text) > 0 ? indentOf(now.text) - indentOf(was.text) : 0;
  return { line: now.number, col: Math.max(0, to - now.from - shift) + Math.max(0, col - length) };
}

/** The same through `saved`, where a place is lost with its line and with any block whose number of lines changes. */
export function followSaved(saved: readonly SavedLines[], { line, col }: LinePlace, keep: boolean): LinePlace | null {
  for (const { first, countA, countB, loses } of saved) {
    if (line >= first + countA) line += countB - countA;
    else if (line >= first && (countA !== countB || line === loses)) {
      if (!keep) return null;
      line = loses ?? first;
    }
  }
  return { line, col };
}
