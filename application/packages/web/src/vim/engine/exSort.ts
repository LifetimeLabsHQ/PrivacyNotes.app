import type { Text } from '@codemirror/state';
import { caretToLine, DONE, linesMessage, refuseLine, setExMessage, vimOf, type ExCall, type ExResult } from './exCall';
import { patternEnd } from './exNames';
import { compilePattern, contextOf, outsideNote } from './patterns';
import { unmark } from './globalMarks';
import { linesNote } from './lineNotes';
import { linesFrom, noneLeft, type SavedLines } from './lineChanges';
import { vimStateEffect } from './state';
import { changeNothing, commitChange, placeCaret } from './undoStep';

interface SortOptions {
  flags: string;
  /** The part of a line that counts. `:uni` takes `all` of a line without a match. */
  part: (text: string, all?: boolean) => string;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Reads `[flags] [/pattern/] [flags]`: what counts of a line is what follows the pattern, with `r` its match. */
function readOptions(c: ExCall, known: string): SortOptions | string {
  let flags = '';
  let pattern: string | null = null;
  for (let i = 0; i < c.args.length; i++) {
    const ch = c.args[i]!;
    if (/\s/.test(ch)) continue;
    if (known.includes(ch)) flags += ch;
    else if (/[a-zA-Z]/.test(ch) || pattern !== null) return `E475: Invalid argument: ${c.rest.slice(i)}`;
    else {
      const end = patternEnd(c.args, i + 1, ch);
      if (end === c.args.length) return `E654: Missing delimiter after search pattern: ${c.args.slice(i + 1)}`;
      pattern = c.args.slice(i + 1, end) || c.registers.searchPattern;
      if (!pattern) return 'E35: No previous regular expression';
      i = end;
    }
  }
  if ((flags.match(/[nfxob]/g) ?? []).length > 1) return 'E474: Invalid argument';
  if (pattern === null) return { flags, part: (text) => text };
  try {
    const context = contextOf(c.view.state);
    // 'smartcase' is not for this command, and it has 'magic' always.
    const compiled = compilePattern(pattern, { ...context, options: { ...context.options, magic: true } }, context.options.ignorecase);
    return {
      flags,
      part: (text, all = false) => {
        const found = compiled.scan(text, 0, { ...outsideNote(context, vimOf(c), text), fuel: context.fuel }).find(0, text.length);
        if (!found || (all && flags.includes('r') && found.to === 0)) return all ? text : '';
        return flags.includes('r') ? text.slice(found.from, found.to) : text.slice(found.to);
      },
    };
  } catch (e) {
    return (e as Error).message;
  }
}

/** The number a line is sorted by: null, before all others, for a line without one. A `-` at its end is a 0. */
function numberOf(text: string, flags: string): number | null {
  if (flags.includes('f')) {
    const rest = text.trimStart().replace(/^\+\s*/, '');
    return rest === '' ? null : Number.parseFloat(/^-?(?:\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+)/.exec(rest)?.[0] ?? '0');
  }
  const none = text.endsWith('-') ? 0 : null;
  if (flags.includes('x')) {
    const hex = /(-?)(?:0[xX])?([0-9a-fA-F]+)/.exec(text);
    return hex ? Number.parseInt(hex[1]! + hex[2]!, 16) : none;
  }
  const digits = /-?\d+/.exec(text)?.[0];
  if (flags.includes('b')) {
    const binary = /(-?)(?:0[bB])?([01]+)/.exec(text);
    return binary ? Number.parseInt(binary[1]! + binary[2]!, 2) : none;
  }
  if (digits === undefined) return none;
  return flags.includes('o') ? Number.parseInt(digits, 8) || 0 : Number(digits);
}

/** Vim keeps the lines for undo before it reads the rest. */
function refused(c: ExCall, name: string, why: string): ExResult {
  changeNothing(c.view, name, c.first, c.last);
  // Two kinds of numbers are found out about once all is read.
  return why === 'E474: Invalid argument' ? setExMessage(c.view, why, true) : refuseLine(c.view, why);
}

/** `:sor`. */
export function sortLines(c: ExCall): ExResult {
  if (c.first === c.last) return { ...DONE, whole: true };
  const options = readOptions(c, 'nfxobiulr');
  if (typeof options === 'string') return refused(c, 'sort', options);
  const { flags, part } = options;
  const byNumber = /[nfxob]/.test(flags);
  const plain = flags.includes('i') ? (text: string) => text.toLowerCase() : (text: string) => text;
  const order = flags.includes('l') ? (a: string, b: string) => a.localeCompare(b) : (a: string, b: string) => compare(plain(a), plain(b));
  const rows = textOf(c.doc, c.first, c.last).map((text, at) => ({ at, text, key: byNumber ? '' : part(text), number: byNumber ? numberOf(part(text), flags) : 0 }));
  rows.sort((a, b) => (byNumber ? (a.number ?? -Infinity) - (b.number ?? -Infinity) || 0 : order(a.key, b.key)));
  // `:sor!` turns the whole order round, equal lines too.
  if (c.bang) rows.reverse();
  const kept = rows.filter(({ text }, i) => !flags.includes('u') || i === 0 || order(text, rows[i - 1]!.text) !== 0);
  replaceLines(c, 'sort', kept.map(({ text }) => text), kept.some(({ at }, i) => at !== i));
  return DONE;
}

/** `:uni`: of equal lines that follow each other one, with `u` none, with `!` one and no other lines. */
export function uniqueLines(c: ExCall): ExResult {
  if (c.first === c.last) return { ...DONE, whole: true };
  const options = readOptions(c, 'ilru');
  if (typeof options === 'string') return refused(c, 'uniq', options);
  const { flags, part } = options;
  const key = flags.includes('i') ? (text: string) => part(text, true).toLowerCase() : (text: string) => part(text, true);
  const groups: Array<{ key: string; lines: string[] }> = [];
  for (const text of textOf(c.doc, c.first, c.last)) {
    const last = groups.at(-1);
    if (last?.key === key(text)) last.lines.push(text);
    else groups.push({ key: key(text), lines: [text] });
  }
  // Of an odd number of equal lines at the top `u` leaves one, as Vim does.
  let first = true;
  const kept = groups.filter(({ lines }) => {
    const stays = c.bang ? lines.length > 1 : !flags.includes('u') || lines.length === 1 || (first && lines.length % 2 === 1);
    first &&= !stays;
    return stays;
  });
  replaceLines(c, 'uniq', kept.map(({ lines }) => lines[0]!));
  return DONE;
}

const textOf = (doc: Text, first: number, last: number) => Array.from({ length: last - first + 1 }, (_, i) => doc.line(first + i).text);

/** `moved`: lines changed places, which is a change also when they are all the same. */
function replaceLines(c: ExCall, name: 'sort' | 'uniq', lines: string[], moved = false): void {
  const { view, doc, first, last } = c;
  const insert = lines.join('\n');
  const [from, to] = [doc.line(first).from, doc.line(last).to];
  const all = last - first + 1;
  if (lines.length === 0) {
    // The marks on the line above go too, as those of the last lines do below, but not the one of the change.
    const patch = { marks: { '.': last < doc.lines ? { pos: from } : null } };
    commitChange(view, name, { changes: last < doc.lines ? { from, to: doc.line(last + 1).from } : { from: Math.max(0, from - 1), to }, lines: all === doc.lines ? noneLeft(last) : first === 1 ? [{ first, countA: all, countB: 0 }] : [{ first, countA: all, countB: 0, only: 'undo' }, { first: first - 1, countA: all + 1, countB: 1, only: 'marks' }], ...(all < doc.lines ? { patch } : {}) });
  } else {
    // The marks on the last lines go, whichever lines went.
    const came = lines.length;
    const gone = all - came;
    const saved: SavedLines[] = [
      { first, countA: gone + came, countB: came, only: 'undo' },
      { first: last - gone, countA: gone + 1, countB: 1, only: 'marks' },
      { first, countA: came, countB: came, only: 'marks' },
    ];
    const { globalMarks } = vimOf(c);
    // To sort lines is to write them all anew, also where they stood right.
    if (globalMarks && name === 'sort') view.dispatch({ effects: vimStateEffect.of({ globalMarks: unmark(globalMarks, from, to) }) });
    const same = insert === doc.sliceString(from, to);
    commitChange(view, name, { changes: same ? [] : { from, to, insert }, ...(same && moved ? { patch: { marks: { '.': { pos: from } } } } : {}), lines: gone > 0 ? saved : [{ ...linesFrom(first, last), loses: name === 'uniq' ? last : undefined }] });
  }
  const { doc: now } = view.state;
  const patch = lines.length === 0 ? { message: linesNote(all, 'fewer lines') } : linesMessage(doc, now);
  // With no line left to go to the caret is at the start of the one above, before its blanks.
  if (first > now.lines) placeCaret(view, now.line(now.lines).from, patch);
  else caretToLine(c, first, patch);
}
