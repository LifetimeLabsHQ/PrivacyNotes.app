import { NO_SUBSTITUTE, notFound } from './lineNotes';
import type { Text } from '@codemirror/state';
import { isBeyond, MARK_NAMES, markPos } from './marks';
import type { VimEngineState } from './state';
import { findMatch, forSearch, NO_OFFSET } from './search';
import type { SearchOffset } from './types';
import { compilePattern, lineFinder, patternContext, type PatternContext } from './patterns';
import { readName, readPattern, type Counts } from './exNames';

interface Sought { pattern: string; byWord: boolean }

export interface ParsedExRange {
  /** How many lines were named: none leaves the choice to the command. */
  given: number;
  startLine: number;
  endLine: number;
  /** Where a `;` put the caret. */
  caretLine: number;
  rest: string;
  error?: string;
  /** The command takes no such address: vim says it at once, and never names the command. */
  misplaced?: boolean;
  /** The last `/pat/` or `?pat?` in it: a search like any other. */
  searched?: { pattern: string; byWord: boolean; direction: 1 | -1; offset: SearchOffset };
  /** Which way the last search that went round was going. */
  wrapped?: 1 | -1;
  /** The patterns written out in it. */
  patterns: readonly string[];
}

export const INVALID_RANGE = 'E16: Invalid range';
export const NO_RANGE = 'E481: No range allowed';

/** Tells which lines have a match beginning in them. */
export function lineMatcher(pattern: string, context: PatternContext): (line: number) => boolean {
  const find = lineFinder(compilePattern(pattern, context), context);
  return (n) => find(n) !== null;
}

/** The lines before a command: `%`, `*`, and `.`, `$`, `5`, `'a`, `/pat/`, `?pat?`, `\/`, `\?` or `\&` with `+1` behind them, between `,` or `;`.
 * `single` reads one of them, as `:m` and `:t` do. */
export function parseExRange(input: string, doc: Text, curLine: number, vim: VimEngineState, lastSearch: string, single = false, counts: Counts = 'lines'): ParsedExRange {
  let pos = 0;
  let caretLine = curLine;
  let searched: ParsedExRange['searched'];
  let wrapped: ParsedExRange['wrapped'];
  let misplaced = false;
  const patterns: string[] = [];
  const blanks = () => { while (/[ \t]/.test(input[pos] ?? '')) pos++; };

  /** Why the mark `name` gives no line. */
  const notHere = (name: string) => (isBeyond(doc, vim, name) ? 'E19: Mark has invalid line number' : 'E20: Mark not set');
  /** What `//` stands for: an address before it may have looked for something. */
  const newest = (): Sought => searched ?? { pattern: lastSearch, byWord: vim.search.byWord === true };
  const search = ({ pattern, byWord }: Sought, from: number, direction: 1 | -1, isTyped = true, delta: number | null = null): number => {
    if (!pattern) throw new Error('E35: No previous regular expression');
    if (isTyped) searched = { pattern, byWord, direction, offset: delta === null ? NO_OFFSET : { kind: 'line', delta } };
    // From a line before the first there is nothing on the way: vim goes round at once.
    const found = from < 0 && !vim.options.wrapscan ? null : lineWithMatch(doc, Math.max(0, from), { pattern, byWord }, direction, vim);
    // And says that it came to the end, also of a search upwards.
    if (found === null) throw new Error(notFound(pattern, from < 0 ? 1 : direction, vim.options.wrapscan));
    if (from < 0 || direction * (found - from) <= 0) wrapped = direction;
    return found;
  };

  const address = (): number | null => {
    let line: number | null = null;
    // Behind an address a search begins at its line; one of 0 or less does not count, only `0;` begins before the first.
    const origin = () => (line !== null && line > 0 ? line : caretLine);
    do {
      blanks();
      const ch = input[pos] ?? '';
      misplaced = counts !== 'lines' && (counts === 'none' ? /[.$'/?\\]/ : /['/?\\]/).test(ch);
      if (misplaced) throw new Error(counts === 'none' ? NO_RANGE : INVALID_RANGE);
      if (ch === '.' || ch === '$') {
        pos++;
        line = ch === '.' ? caretLine : doc.lines;
      } else if (ch === "'") {
        const mark = markPos(doc, doc.line(Math.max(1, Math.min(doc.lines, caretLine))).from, vim, input[pos + 1] ?? '');
        pos += 2;
        if (mark === null) throw new Error(!MARK_NAMES.test(input[pos - 1] ?? '') ? 'E78: Unknown mark' : notHere(input[pos - 1] ?? ''));
        line = doc.lineAt(mark).number;
      } else if (ch === '/' || ch === '?') {
        const { pattern, end } = readPattern(input, pos + 1, ch, vim.options.magic);
        pos = Math.min(input.length, end + 1);
        if (pattern) patterns.push(pattern);
        // An offset right behind the pattern is part of the search, also of one that fails: it stops at the first and the last line.
        const [all, sign, digits] = /^([+-]?)(\d*)/.exec(input.slice(pos))!;
        const delta = all ? (sign === '-' ? -1 : 1) * (digits === '' ? 1 : Number(digits)) : null;
        pos += all.length;
        line = search(pattern ? { pattern, byWord: false } : newest(), origin(), ch === '/' ? 1 : -1, true, delta);
        if (delta !== null) line = Math.max(1, Math.min(doc.lines, line + delta));
      } else if (ch === '\\') {
        const kind = input[pos + 1] ?? '';
        if (!/[/?&]/.test(kind)) throw new Error('E10: \\ should be followed by /, ? or &');
        pos += 2;
        if (kind === '&' && !vim.lastSubstitute?.pattern) throw new Error(NO_SUBSTITUTE);
        const sought = kind === '&' ? vim.lastSubstitute! : searched ?? vim.search.own ?? newest();
        line = search({ pattern: sought.pattern, byWord: sought.byWord === true }, origin(), kind === '?' ? -1 : 1, kind === '&');
      } else {
        const digits = /^\d+/.exec(input.slice(pos))?.[0];
        if (digits) {
          pos += digits.length;
          line = Number(digits);
        }
      }
      for (;;) {
        blanks();
        const [all, sign, digits] = /^(?:([+-])(\d*)|(?=\d))/.exec(input.slice(pos)) ?? [];
        if (all === undefined) break;
        const plain = sign === undefined ? /^\d+/.exec(input.slice(pos))![0] : digits!;
        pos += (sign ?? '').length + plain.length;
        line = (line ?? caretLine) + (sign === '-' ? -1 : 1) * (plain === '' ? 1 : Number(plain));
      }
    } while (/[/?]/.test(input[pos] ?? ''));
    return line;
  };

  let [startLine, endLine, given] = [curLine, curLine, 0];
  try {
    for (;;) {
      startLine = endLine;
      endLine = caretLine;
      const line = address();
      given++;
      if (line !== null) endLine = line;
      else if (single) throw new Error(INVALID_RANGE);
      else if (input[pos] === '%') {
        pos++;
        [startLine, endLine, given] = [1, doc.lines, given + 1];
      } else if (input[pos] === '*' && given === 1) {
        if (counts !== 'lines') throw new Error(INVALID_RANGE);
        const ends = ['<', '>'].map((name) => markPos(doc, 0, vim, name));
        // The end is never before the start: it is gone whenever that is.
        if (ends[1] === null) throw new Error(notHere('>'));
        pos++;
        [startLine, endLine, given] = [doc.lineAt(ends[0]!).number, doc.lineAt(ends[1]!).number, 2];
      } else if (given === 1 && input[pos] !== ',' && input[pos] !== ';') given = 0;
      if (single) break;
      blanks();
      // Before a command that takes no lines, none given is the first.
      if (input[pos] === ';') caretLine = line === null && counts === 'none' ? 1 : Math.min(doc.lines, endLine);
      else if (input[pos] !== ',') break;
      pos++;
    }
    if (given === 1) startLine = endLine;
    // Of a command the lines are checked after its name, and for none only the last one counts.
    if (single && startLine < 0) throw new Error(INVALID_RANGE);
  } catch (e) {
    return { given: 0, startLine: curLine, endLine: curLine, caretLine: Math.max(1, caretLine), rest: '', error: (e as Error).message, misplaced, searched, wrapped, patterns };
  }
  return { given, startLine, endLine, caretLine: Math.max(1, caretLine), rest: input.slice(pos), searched, wrapped, patterns };
}

/** Skips what a range is made of where it stands in no order (`:2,3$d`), as vim does to find the command. */
export function skipRange(text: string): string {
  let pos = 0;
  for (;;) {
    const ch = text[pos] ?? '';
    // A quote names a mark at the start and behind a `,` or `;` only.
    if (ch === '\\' ? /[/?&]/.test(text[pos + 1] ?? '') : ch === "'" && /(?:^|[,;])[ \t]*$/.test(text.slice(0, pos))) pos = Math.min(text.length, pos + 2);
    else if (ch === '/' || ch === '?') {
      // Here Vim takes no notice of a `[...]` that the delimiter stands in.
      pos += (ch === '/' ? /^\/(?:\\[^]|[^\\/])*\/?/ : /^\?(?:\\[^]|[^\\?])*\??/).exec(text.slice(pos))![0].length;
    }
    else if (ch !== '' && ' \t0123456789.$%+-,;'.includes(ch)) pos++;
    else return text.slice(pos).replace(/^[\s:]+/, '').replace(/^\*\s*/, '');
  }
}

/** The range that `:` begins with in visual mode belongs to the command behind `:silent` and its like, and `:verbose` takes any for itself. */
export function modifiersFirst(line: string): string {
  const start = line.replace(/^[\s:]+/, '');
  const visual = /^'<,'>[\s:]*/.exec(start)?.[0];
  let rest = start.slice(visual?.length ?? 0);
  for (;;) {
    const named = skipRange(rest);
    const name = readName(rest);
    if (name?.takes.includes('m')) rest = name.rest.replace(/^[\s:]+/, '');
    else if (named !== rest && readName(named)?.name === 'verbose') rest = named;
    else break;
  }
  if (!visual) return line;
  const modifiers = start.slice(visual.length, start.length - rest.length).replace(/[\s:]$/, '');
  return modifiers ? `${modifiers}:'<,'>${rest}` : line;
}

function lineWithMatch(doc: Text, from: number, { pattern, byWord }: { pattern: string; byWord: boolean }, dir: 1 | -1, vim: VimEngineState): number | null {
  const caret = doc.line(Math.max(1, Math.min(from, doc.lines))).from;
  // Forward it begins behind the end of the line, where no character is: `\%#` finds nothing.
  const context = forSearch({ ...patternContext(doc, vim, caret), byWord, ...(dir === 1 ? { isCaret: () => false } : {}) });
  if (compilePattern(pattern, context).crossesLines) {
    // The match can lie in another line than the one it begins in.
    const match = findMatch(pattern, context, dir === -1 ? caret : from < 1 ? -1 : doc.lineAt(caret).to, dir, NO_OFFSET);
    return match && doc.lineAt(match.from).number;
  }
  const matches = lineMatcher(pattern, context);
  const start = Math.min(dir === -1 ? Math.max(1, from) : from, doc.lines);
  for (let step = 1; step <= doc.lines; step++) {
    const line = start + dir * step;
    if ((line > doc.lines || line < 1) && !vim.options.wrapscan) return null;
    const n = ((line - 1 + 2 * doc.lines) % doc.lines) + 1;
    if (matches(n)) return n;
  }
  return null;
}
