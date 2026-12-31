import { diffArrays } from 'diff';
import { diffMiddle } from './diffMiddle';
import type { SourceRange } from './types';

export type Edit = NonNullable<ReturnType<typeof diffMiddle>>;

// Split large edits at unchanged lines before comparing words. Matching
// individual letters across words can turn Winter → January into two edits,
// leaving the last letter outside a selection. Markers stay separate tokens.
const LINES = /[^\n]+\n*|\n+/g;
const WORDS = /[\p{L}\p{M}\p{N}]+|[^\S\n]+|./gsu;

function tokens(text: string, pattern: RegExp) {
  const parts: string[] = [];
  for (const [part] of text.matchAll(pattern)) {
    if (parts.length === 10_000) return;
    parts.push(part);
  }
  return parts;
}

function split(base: string, edit: Edit, pattern: RegExp, deadline: number): Edit[] {
  if (!edit.insert || edit.from === edit.to || performance.now() >= deadline) return [edit];
  const before = tokens(base.slice(edit.from, edit.to), pattern);
  const after = tokens(edit.insert, pattern);
  const timeout = deadline - performance.now();
  if (!before || !after || timeout <= 0) return [edit];
  const runs = diffArrays(before, after, { maxEditLength: 1000, timeout });
  if (!runs) return [edit];
  const edits: Edit[] = [];
  let at = edit.from;
  for (const run of runs) {
    const text = run.value.join('');
    if (run.added || run.removed) {
      const last = edits.at(-1);
      const change = last?.to === at ? last : { from: at, to: at, insert: '' };
      if (change !== last) edits.push(change);
      if (run.added) change.insert += text;
      else change.to += text.length;
    }
    if (!run.added) at += text.length;
  }
  if (pattern === LINES) return edits;
  // An edit to one word can be just a prefix or a suffix.
  return edits.flatMap(({ from, to, insert }) => {
    const inner = diffMiddle(base.slice(from, to), insert);
    return inner ? [{ from: from + inner.from, to: from + inner.to, insert: inner.insert }] : [];
  });
}

export function sourceChanges(base: string, edit: Edit): Edit[] {
  const deadline = performance.now() + 50;
  const multiLine = edit.insert.includes('\n') || base.slice(edit.from, edit.to).includes('\n');
  const lines = multiLine ? split(base, edit, LINES, deadline) : [edit];
  return lines.flatMap(line => split(base, line, WORDS, deadline));
}

export function mapSourceRange(before: string, after: string, range: SourceRange): SourceRange {
  const change = diffMiddle(before, after);
  if (!change) return range;
  const overlaps = change.from < range.to && range.from < change.to;
  // Inserting "family " before "fares" leaves a shared prefix of "fa".
  // Compare the whole selection when a change starts or ends inside it.
  const left = Math.min(change.from, range.from);
  const right = Math.max(change.to, range.to);
  const edits = overlaps ? sourceChanges(before, {
    from: left, to: right, insert: after.slice(left, right + after.length - before.length),
  }) : [change];
  const map = (pos: number, start: boolean) => {
    let delta = 0;
    for (const { from, to, insert } of edits) {
      // An opening marker goes before a selected word, a closing one after it.
      if (pos < from || (pos === from && (!start || from !== to))) break;
      if (pos < to) {
        const at = Math.min(pos, from + insert.length) + delta;
        // A replacement can put the caret between the halves of an emoji.
        return at > 0 && after.codePointAt(at - 1)! > 0xffff ? at - 1 : at;
      }
      delta += insert.length - (to - from);
    }
    return pos + delta;
  };
  return { from: map(range.from, range.from !== range.to), to: map(range.to, false) };
}
