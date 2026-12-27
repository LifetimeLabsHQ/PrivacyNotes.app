import { MapMode, RangeSet, RangeValue, type ChangeDesc, type Range, type Text } from '@codemirror/state';
import type { SavedLines } from './lineChanges';

class LineMark extends RangeValue {
  override startSide = 1;
  override endSide = 1;
  override mapMode = MapMode.Simple;
}
const MARK = new LineMark();

/** The lines a running `:g` still has to go to, each by its start. A set: an edit costs what it touches, not what the note holds. */
export type GlobalMarks = RangeSet<LineMark>;

export const markLines = (doc: Text, lines: readonly number[]): GlobalMarks => RangeSet.of(lines.map((n) => MARK.range(doc.line(n).from)));

/** The first of them, and those behind it. There are none any more once a command on the line before had the app lock. */
export function takeFirst(marks: GlobalMarks | null): { at: number; rest: GlobalMarks } | null {
  const first = marks?.iter();
  if (!marks || !first?.value) return null;
  const at = first.from;
  return { at, rest: unmark(marks, at, at) };
}

export const unmark = (marks: GlobalMarks, from: number, to: number): GlobalMarks => marks.update({ filter: () => false, filterFrom: from, filterTo: to });

interface Edit { fromA: number; toA: number; fromB: number }

/** What a change does to the lines: `saved` one step after another, whether it writes them all `anew`, and for a `:s` the text it leaves. */
export interface MarkedChange { saved: readonly SavedLines[]; anew: boolean; substituted?: Text }

/** A line that is taken out loses its mark, also when `:m` puts it elsewhere; one that is changed or moved along keeps it. */
export function marksThrough(marks: GlobalMarks, doc: Text, after: Text, changes: ChangeDesc, { saved, anew, substituted }: MarkedChange): GlobalMarks {
  const edits: Edit[] = [];
  changes.iterChangedRanges((fromA, toA, fromB) => edits.push({ fromA, toA, fromB }));
  if (edits.length === 0 || marks.size === 0) return marks;
  const steps = saved.filter(({ countA, countB }) => anew || countA !== countB);
  const none = steps.reduce((n, { countA, countB }) => n + countB - countA, doc.lines) === 0;
  const touched = new Set<number>();
  const kept: Range<LineMark>[] = [];
  let behind = 0;
  for (const [i, { fromA, toA }] of edits.entries()) {
    const [first, last] = [Math.max(behind, doc.lineAt(fromA).from), doc.lineAt(toA).to];
    marks.between(first, last, (at) => {
      behind = at + 1;
      touched.add(at);
      if (substituted) {
        // The lines it parts one into are put above it.
        if (!isTaken(doc, at, edits, i)) kept.push(MARK.range(substituted.lineAt(changes.mapPos(doc.lineAt(at).to, 1)).from));
        return;
      }
      const line = lineAfter(doc.lineAt(at).number, steps, anew);
      // Of all lines gone it is the last one that is left empty.
      if (line !== null || (none && doc.lineAt(at).number === doc.lines)) kept.push(MARK.range(none ? 0 : after.line(line!).from));
    });
  }
  if (touched.size === 0) return marks.map(changes);
  let rest = marks;
  // `:m` edits at two places: the marks between them are not looked at.
  for (const { fromA, toA } of edits.length > 4 ? [{ fromA: edits[0]!.fromA, toA: edits.at(-1)!.toA }] : edits) {
    rest = rest.update({ filter: (from) => !touched.has(from), filterFrom: doc.lineAt(fromA).from, filterTo: doc.lineAt(toA).to });
  }
  return rest.map(changes).update({ add: kept, sort: true });
}

/** The number a line has after these steps, or null when it is gone. Of lines that become fewer the first ones stay. */
function lineAfter(line: number, steps: readonly SavedLines[], anew: boolean): number | null {
  for (const { first, countA, countB } of steps) {
    if (line >= first + countA) line += countB - countA;
    else if (line >= first && (anew || line >= first + countB)) return null;
  }
  return line;
}

/** Whether a `:s`, from its `i`-th edit on, takes the line at `at` out: with a match that begins above it or takes in its break. */
function isTaken(doc: Text, at: number, edits: readonly Edit[], i: number): boolean {
  const { from, to } = doc.lineAt(at);
  for (let edit = edits[i]; edit && edit.fromA <= to; edit = edits[++i]) {
    if (edit.fromA < from && edit.toA >= from) return true;
  }
  return false;
}
