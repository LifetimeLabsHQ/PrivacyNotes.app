import type { ChangeDesc, Line, Text } from '@codemirror/state';
import { askAbout } from './exConfirm';
import { leadingWhitespace, lineIndentCols } from './formatters';
import { placeThrough } from './marks';
import type { VimEngineState, VimPatch } from './state';
import type { InsertSessionState, SubstituteRange } from './types';
import { displayColOf } from './unicode';
import { indentShift, linesOfBlock, onlyTyped, typedOnFirst, type Block } from './visualBlock';

/** A change from outside vim (a sync, the other half of the split view) while a command is still going on. */
export interface OutsideEdit {
  doc: Text;
  newDoc: Text;
  changes: ChangeDesc;
}

/** Whether the edit takes away or writes over anything between the two places. */
function touches({ changes }: OutsideEdit, from: number, to: number): boolean {
  let hit = false;
  changes.iterChangedRanges((a, b) => {
    if (a < to && b > from) hit = true;
  }, true);
  return hit;
}

/** The number line `n` has afterwards, or null when it is gone. One past the end, where lines were joined, stays as far past it. */
export function lineAfter({ doc, newDoc, changes }: OutsideEdit, n: number): number | null {
  if (n > doc.lines) return newDoc.lines + n - doc.lines;
  const { from, to } = doc.line(n);
  let gone = false;
  changes.iterChangedRanges((a, b) => {
    if ((a <= from && b > to) || (n === doc.lines && a < from && b >= to)) gone = true;
  }, true);
  return gone ? null : newDoc.lineAt(changes.mapPos(to, -1)).number;
}

/**
 * The block's first line before and behind the insertion at `pos`, which is `grown` long or not begun yet.
 * Null when that is not on the line, or vim would copy text next to it that is other now.
 */
function textAround({ doc, newDoc, changes }: OutsideEdit, block: Block, startPos: number, pos: number, grown: number | null, now: Line, tabstop: number) {
  const { text, from, number, length } = doc.line(block.startLine);
  const [col, begins] = [pos - from, (grown === null ? placeThrough(doc, newDoc, changes, pos) : changes.mapPos(pos, 1)) - now.from];
  if (col < 0 || col > length || begins < 0 || begins > now.length) return null;
  const next = grown === null ? typedOnFirst(block, { from, number, text: `${text.slice(0, col)}x${text.slice(col)}`, length: length + 1 }, startPos, tabstop) : null;
  const off = next ? next.from - col : 0;
  const beside = (line: string, at: number) => line.slice(Math.max(0, at + Math.min(0, off)), at + Math.max(0, off));
  if (beside(text, col) !== beside(now.text, begins)) return null;
  const ends = grown ? changes.mapPos(pos + grown, -1) - now.from : begins;
  return { before: now.text.slice(0, begins), behind: now.text.slice(Math.max(begins, ends)), off };
}

/** A block insert goes on with the lines it had, and counts only what the reader types: its first line's text is copied to the others. */
function blockThrough(edit: OutsideEdit, block: Block, startPos: number, head: number, tabstop: number): InsertSessionState['blockInsert'] {
  const { doc, newDoc, changes } = edit;
  const lines = [...new Set(linesOfBlock(block).map((n) => lineAfter(edit, n)))];
  const [startLine] = lines;
  // Without its first line there is nothing to copy.
  if (!startLine || block.startLine > doc.lines) return null;
  const kept = lines.filter((n) => n !== null);
  const [was, now] = [doc.line(block.startLine), newDoc.line(startLine)];
  const shift = indentShift(block, was, startPos);
  const typed = typedOnFirst(block, was, startPos, tabstop);
  const from = was.from + (typed?.from ?? block.col + shift);
  const grown = typed?.grown ?? 0;
  // Nor when the edit writes between the block's edge and the caret: the others would get text nobody typed.
  const typedTo = from + grown;
  if (touches(edit, Math.min(from, was.from + block.start + shift), head > typedTo && head <= was.to ? head + 1 : typedTo)) return null;
  const grownNow = grown > 0 ? Math.max(0, changes.mapPos(from + grown, -1) - changes.mapPos(from, 1)) : 0;
  if (!onlyTyped(block, was, doc, typed)) return null;
  const around = was.text === now.text ? block.around : textAround(edit, block, startPos, typed ? from : head, typed ? grown : null, now, tabstop);
  // Nor when the caret is on another line meanwhile, or what vim would copy with it is other text now.
  if (around === null) return null;
  // A place on the line as it was before anything was typed there. Backspace may have left the line shorter than that.
  const moved = (col: number) => {
    const behind = was.from + col > from;
    const then = col + (behind ? grown : 0);
    const past = Math.max(0, then - was.length);
    return changes.mapPos(was.from + then - past, 1) + past - now.from - (behind ? grownNow : 0);
  };
  // An indent typed since stands before the block.
  const inBlock = (col: number) => moved(col + shift) - shift;
  const start = inBlock(block.start);
  return {
    ...block,
    startLine,
    endLine: kept.at(-1)!,
    lines: kept,
    start,
    indent: leadingWhitespace(now.text).length - (leadingWhitespace(was.text).length - block.indent),
    indentCols: lineIndentCols(now.text, tabstop) - (lineIndentCols(was.text, tabstop) - block.indentCols),
    col: inBlock(block.col),
    // What the insertion took from the line is no part of the edit.
    length: block.length + now.length - was.length - (grownNow - grown),
    at: { line: lineAfter(edit, block.at.line) ?? startLine, col: moved(block.at.col) },
    total: newDoc.lines,
    around,
    drift: (block.drift ?? 0) + displayColOf(now.text, start + shift, tabstop) - displayColOf(was.text, block.start + shift, tabstop),
  };
}

/** Where the caret goes in insert mode: as any place, but in a block insert behind what was typed so far. */
export function insertCaret(edit: OutsideEdit, { blockInsert: block, startPos }: InsertSessionState, head: number, tabstop: number): number {
  const { doc, newDoc, changes } = edit;
  const place = placeThrough(doc, newDoc, changes, head);
  if (!block || block.startLine > doc.lines) return place;
  const first = doc.line(block.startLine);
  const typed = typedOnFirst(block, first, startPos, tabstop);
  return typed && first.from + typed.from + typed.grown === head ? changes.mapPos(head, -1) : place;
}

/** Whether the edit changes what Enter parted from the block's first line, or the lines above that a caret there may have joined it to: that would count as typed. */
function changesParted(edit: OutsideEdit, { blockInsert: block, startPos }: InsertSessionState, head: number): boolean {
  const { doc } = edit;
  if (!block || block.startLine > doc.lines) return false;
  const { from, to } = doc.line(block.startLine);
  if (head < from) return touches(edit, doc.lineAt(head).from, from);
  return head > to && startPos >= from && startPos <= to && touches(edit, to, doc.lineAt(head).to + 1);
}

/** Whether the edit changes the lines the insertion is on. A count types its keys once more behind the caret, where those that delete would take other text, the lines next to it too. */
function changesLines(edit: OutsideEdit, { startPos, insertedKeys }: InsertSessionState, head: number): boolean {
  const { doc, newDoc } = edit;
  const [a, b] = [startPos, head].map((pos) => doc.lineAt(Math.min(pos, doc.length)).number) as [number, number];
  const beside = insertedKeys.some((key) => /^<(?:BS|Del|C-[wuh])>$/.test(key)) ? 1 : 0;
  const [first, last] = [Math.max(1, Math.min(a, b) - beside), Math.min(doc.lines, Math.max(a, b) + beside)];
  const [from, to] = [lineAfter(edit, first), lineAfter(edit, last)];
  return from === null || to === null || newDoc.sliceString(newDoc.line(from).from, newDoc.line(to).to) !== doc.sliceString(doc.line(first).from, doc.line(last).to);
}

/** Whether the edit takes the caret's line, or joins it to the block's first one: what is typed next was not meant for the block. */
function bringsCaret(edit: OutsideEdit, { startLine }: Block, head: number): boolean {
  const { number } = edit.doc.lineAt(Math.min(head, edit.doc.length));
  const now = lineAfter(edit, number);
  return now === null || (number !== startLine && now === lineAfter(edit, startLine));
}

/** The insertion with its places moved along: nothing of the edit counts as typed. */
export function insertionThrough(edit: OutsideEdit, session: InsertSessionState, head: number, tabstop: number): InsertSessionState {
  const { doc, newDoc, changes } = edit;
  const at = (pos: number) => placeThrough(doc, newDoc, changes, pos);
  const line = <T extends number | null | undefined>(n: T) => (typeof n === 'number' ? lineAfter(edit, n) : n);
  const { replaceSnapshots: covered } = session;
  // Backspace gives back what was typed over, up to where the edit wrote.
  const firstKept = covered.reduce((kept, s, i) => (touches(edit, s.pos, s.end) ? i + 1 : kept), 0);
  return {
    ...session,
    startPos: at(session.startPos),
    stopPos: session.stopPos === undefined ? undefined : at(session.stopPos),
    firstStop: session.firstStop === undefined ? undefined : at(session.firstStop),
    run: undefined,
    repeatCount: session.repeatCount > 1 && changesLines(edit, session, head) ? 1 : session.repeatCount,
    autoIndentLine: line(session.autoIndentLine),
    replaceSnapshots: covered.slice(firstKept).map((s) => ({ ...s, pos: at(s.pos), end: changes.mapPos(Math.min(s.end, doc.length), -1) })),
    blockInsert: session.blockInsert && !bringsCaret(edit, session.blockInsert, head) && !changesParted(edit, session, head) ? blockThrough(edit, session.blockInsert, session.startPos, head, tabstop) : null,
  };
}

/** `:s///c` goes on asking: about its place at `head`, or when the edit took that, about the next one in the lines `on`. */
export function confirmThrough(edit: OutsideEdit, vim: VimEngineState): { patch: VimPatch; head: number; on: SubstituteRange | null } | null {
  const { confirmSub } = vim;
  if (!confirmSub) return null;
  const { doc, newDoc, changes } = edit;
  const { place, first, last, all, marked, over, rest, before, changedLines } = confirmSub;
  const line = (n: number) => lineAfter(edit, n) ?? Math.min(n, newDoc.lines);
  const above = (n: number) => { while (n > 0 && lineAfter(edit, n) === null) n--; return n && lineAfter(edit, n)!; };
  const { number } = doc.lineAt(place.from);
  const now = lineAfter(edit, number);
  const isKept = now !== null && !touches(edit, place.from, place.to);
  const head = changes.mapPos(place.from, isKept ? 1 : -1);
  const begins = lineAfter(edit, place.line) ?? newDoc.lineAt(head).number;
  const [until, done] = [above(last), above(number)];
  const next = {
    ...confirmSub, first: line(first), last: until,
    place: { ...place, line: begins, from: head, to: Math.max(head, changes.mapPos(place.to, -1)) },
    // One that is joined to the line asked about has no turn of its own any more.
    rest: rest && rest.flatMap((end) => lineAfter(edit, doc.lineAt(end).number) ?? []).filter((n) => n > done).map((n) => newDoc.line(n).to),
    marked: marked && { first: line(marked.first), last: above(marked.last), change: line(marked.change) },
    over: over && { ...over, line: line(over.line) },
    before: { lines: before.lines + newDoc.lines - doc.lines },
    // A line that is gone still counts.
    changedLines: new Set([...changedLines].map((n) => (n < 0 ? n : lineAfter(edit, n) ?? -n))),
    // The undo history begins anew with such an edit, and so does the command's step.
    stepLine: 0,
    old: null,
  };
  const on = now === null ? { first: done + 1, last: until, all } : { first: begins, last: until, all, from: { line: now, pos: head } };
  return { patch: askAbout(vim, next), head, on: isKept ? null : on };
}
