import type { EditorState, Text } from '@codemirror/state';
import type { RegisterBank } from './registers';
import type { SearchOffset, SearchState } from './types';
import { compilePattern, contextOf, lineFinder, wholeText, type PatternContext, type PatternMatch, type VimPattern, searchMemory } from './patterns';
import { charAt, charStartAt, isKeywordChar, nextCharPos, prevCharPos, vimCharClass } from './unicode';
import { readPattern } from './exNames';
import { Walk } from './textWalk';

export interface SearchStep {
  pattern: string;
  /** Null when none was typed. */
  offset: SearchOffset | null;
  direction: 1 | -1;
}

export interface SearchMatch {
  from: number;
  to: number;
  targetPos: number;
  wrapped: boolean;
  linewise: boolean;
  /** With the offset `e` an operator takes the character it lands on. */
  inclusive: boolean;
  /** Going there leaves the mark `'` as it is. */
  leavesMark?: boolean;
}

export const NO_OFFSET: SearchOffset = { kind: 'none', delta: 0 };

/**
 * Reads what was typed after `/` or `?`: a pattern, an offset (`/pat/e+1`), and behind `;` another
 * search that goes on from there. `rest` is what cannot be read.
 */
export function readSearch(typed: string, direction: 1 | -1, magic: boolean): { steps: SearchStep[]; rest: string } {
  const steps: SearchStep[] = [];
  let at = 0;
  for (;;) {
    const delim = direction === 1 ? '/' : '?';
    const { pattern, end } = readPattern(typed, at, delim, magic);
    if (end >= typed.length) return { steps: [...steps, { pattern, offset: null, direction }], rest: '' };
    const m = /^(?:([esb])([+-]?\d*)|([+-]\d*|\d+))?/.exec(typed.slice(end + 1))!;
    steps.push({ pattern, offset: readOffset(m), direction });
    at = end + 1 + m[0].length;
    const next = typed[at + 1];
    if (typed[at] !== ';' || (next !== '/' && next !== '?')) return { steps, rest: typed[at] === ';' ? typed.slice(at) : '' };
    direction = next === '/' ? 1 : -1;
    at += 2;
  }
}

function readOffset([, letter, chars, lines]: RegExpExecArray): SearchOffset {
  const number = (text: string) => (/^[+-]$/.test(text) ? Number(`${text}1`) : Number(text));
  if (letter) return { kind: letter === 'e' ? 'end' : 'start', delta: chars ? number(chars) : 0 };
  return lines ? { kind: 'line', delta: number(lines) } : NO_OFFSET;
}

/**
 * The last pattern for `n` and an empty `/`, from then on looked for by a search of its own. That of a `:sm` or `:sno`
 * is kept with `\m` or `\M` before it: with no search before that command vim reads it `anew`, by 'magic' as it is now.
 */
export function lastSearch(search: SearchState, registers: RegisterBank, anew = search.own?.pattern === ''): Pick<SearchState, 'pattern' | 'byWord' | 'own'> {
  const pattern = (anew ? registers.get('/')?.text : search.pattern) || registers.searchPattern;
  return { pattern, byWord: !anew && search.byWord === true, own: undefined };
}

/** For the last search pattern: after `*` 'smartcase' does not count. */
export const forSearch = (context: PatternContext): PatternContext =>
  context.byWord ? { ...context, options: { ...context.options, smartcase: false } } : context;

/** For the pattern of a command: `byWord` when it stands for one that came from `*`. */
export const forCommand = (state: EditorState, byWord: boolean): PatternContext => forSearch({ ...contextOf(state), byWord });

type Scan = ReturnType<VimPattern['scan']>;

/** The whole text, for a pattern that lines will not do for, or null. All of a search goes through one, which keeps what it has tried. */
const scanOfAll = (pattern: VimPattern, context: PatternContext): Scan | null =>
  (pattern.crossesLines ? pattern.scan(wholeText(context.doc), 0, context) : null);

/** The matches that begin in the lines from `first` to `last`: in every line each goes on behind the one before. */
function* matchesIn(pattern: VimPattern, context: PatternContext, first: number, last: number, all = scanOfAll(pattern, context)): Generator<PatternMatch> {
  const { doc } = context;
  // Some lines at a time, more each time: the text is not read to its end for a match nearby.
  for (let top = first, size = all ? doc.lines : 8; top <= last; top += size, size = Math.min(size * 2, 4096)) {
    const bottom = Math.min(last, top + size - 1);
    const end = doc.line(bottom).to;
    let from = doc.line(top).from;
    const base = all ? 0 : from;
    const scan = all ?? pattern.scan(`${doc.sliceString(from, end)}\n`, base, context);
    for (let match = scan.find(from - base, end - base); match; match = scan.find(from - base, end - base)) {
      yield match;
      const line = doc.lineAt(match.begin);
      from = match.to > match.from ? match.to : line.from + nextCharPos(line.text, match.to - line.from);
      // None at a line's end behind another, and after one that ends further down the next line is next.
      if (from >= line.to) {
        if (line.number >= bottom) break;
        from = doc.line(line.number + 1).from;
      }
    }
  }
}

/** All matches in the text, or none when the pattern is no good. */
export function allMatches(pattern: string, context: PatternContext): PatternMatch[] {
  const { doc } = context;
  const found: PatternMatch[] = [];
  try {
    const compiled = compilePattern(pattern, context);
    const last = searchMemory.found;
    if (last?.doc === doc && last.pattern === compiled) return last.matches;
    for (const match of matchesIn(compiled, context, 1, doc.lines)) found.push(match);
    searchMemory.found = compiled.asksPlace ? null : { doc, pattern: compiled, matches: found };
  } catch {
    return [];
  }
  return found;
}

/** The matches in the lines from `first` to `last` that begin before `until`, line by line; none when the pattern is no good, fewer when it takes too long. */
export function matchesOn(pattern: string, context: PatternContext, first: number, last: number, until = Infinity): PatternMatch[] {
  const { doc } = context;
  const found: PatternMatch[] = [];
  try {
    const find = lineFinder(compilePattern(pattern, context), context);
    for (let n = first; n <= last; n++) {
      const line = doc.line(n);
      let from = line.from;
      for (let match = find(n, from); match && match.from < until; match = from < line.to ? find(n, from) : null) {
        found.push(match);
        from = match.to > match.from ? match.to : line.from + nextCharPos(line.text, match.to - line.from);
      }
    }
  } catch {
    // What was found so far.
  }
  return found;
}

/** The last character of a match, or its start when it is empty. */
function lastOf(doc: Text, { from, to }: { from: number; to: number }): number {
  if (to <= from) return from;
  const walk = new Walk(doc, Math.min(to, doc.length));
  if (to <= doc.length) walk.stepBack();
  return walk.pos;
}

/** The next match from `start`; with `atEnd` its last character counts. `start` may lie outside the text. Back it goes to line `top`. */
function nextMatch(pattern: VimPattern, context: PatternContext, start: number, direction: 1 | -1, atEnd: boolean, top = 1): { match: PatternMatch; wrapped: boolean } | null {
  const { doc, options } = context;
  const all = scanOfAll(pattern, context);
  const line = doc.lineAt(Math.max(0, Math.min(doc.length, start)));
  const inside = start >= 0 && start <= doc.length;
  if (direction === 1) {
    if (start <= doc.length) {
      for (const match of matchesIn(pattern, context, line.number, line.number, all)) {
        const at = atEnd ? match.to : match.from;
        // One at a line's end is as good as on its last character.
        const lands = atEnd || at === line.to ? (at > line.from ? line.from + prevCharPos(line.text, at - line.from) : -1) : at;
        if (start < 0 || at > line.to || lands > start) return { match, wrapped: false };
      }
      if (line.number < doc.lines) for (const match of matchesIn(pattern, context, line.number + 1, doc.lines, all)) return { match, wrapped: false };
    }
    if (options.wrapscan) for (const match of matchesIn(pattern, context, 1, inside ? line.number : doc.lines, all)) return { match, wrapped: true };
    return null;
  }
  const lastIn = (n: number, before: number) => {
    let last: PatternMatch | null = null;
    for (const match of matchesIn(pattern, context, n, n, all)) {
      if (atEnd ? match.to > before : match.from >= before) break;
      last = match;
    }
    return last;
  };
  if (start >= 0) {
    for (let n = start === line.from ? line.number - 1 : line.number; n >= top; n--) {
      const match = lastIn(n, start);
      if (match) return { match, wrapped: false };
    }
  }
  if (options.wrapscan) {
    for (let n = doc.lines; n >= (inside ? line.number : 1); n--) {
      const match = lastIn(n, Infinity);
      if (match) return { match, wrapped: true };
    }
  }
  return null;
}

/** Where an offset leads from a match (`/e`, `/e+1`, `/b+2`, `/+1`). */
function withOffset(doc: Text, match: PatternMatch, { kind, delta }: SearchOffset): { pos: number; linewise: boolean } {
  const at = Math.min(doc.length, kind === 'end' ? lastOf(doc, match) : match.from);
  if (kind === 'line') return { pos: doc.line(Math.max(1, Math.min(doc.lines, doc.lineAt(at).number + delta))).from, linewise: true };
  const walk = new Walk(doc, at);
  for (let left = Math.abs(delta); left > 0 && (delta > 0 ? walk.next() : walk.prev()); left--);
  return { pos: walk.pos, linewise: false };
}

/**
 * The `count`-th match from `start`, or null when there is none. Throws a `PatternError` when the
 * pattern is no good.
 */
export function findMatch(pattern: string, context: PatternContext, start: number, direction: 1 | -1, offset: SearchOffset, count = 1): SearchMatch | null {
  const { doc } = context;
  const compiled = compilePattern(pattern, context);
  const atEnd = offset.kind === 'end';
  let from = start;
  if (offset.kind !== 'line' && offset.delta !== 0) {
    // Back by the offset first, or it would find the same match again.
    const walk = new Walk(doc, start);
    let left = Math.abs(offset.delta);
    while (left > 0 && (offset.delta > 0 ? walk.prev() : walk.next())) left--;
    from = left === 0 ? walk.pos : offset.delta > 0 ? -1 : doc.length + 1;
  }
  const hit = nthMatch(compiled, context, from, direction, atEnd, count);
  if (!hit) return null;
  const { match, wrapped } = hit;
  const { pos, linewise } = withOffset(doc, match, offset);
  // `\n\zs` finds a place behind the last line too.
  return { from: Math.min(doc.length, match.from), to: Math.min(doc.length, match.to), targetPos: pos, wrapped, linewise, inclusive: atEnd };
}

/** The `count`-th match from `start`. */
function nthMatch(pattern: VimPattern, context: PatternContext, start: number, direction: 1 | -1, atEnd: boolean, count: number): { match: PatternMatch; wrapped: boolean } | null {
  const { doc } = context;
  const found: PatternMatch[] = [];
  /** Which of them begins at a place. */
  const known = new Map<number, number>();
  let from = start;
  let wrapped = false;
  while (found.length < count) {
    const next = nextMatch(pattern, context, from, direction, atEnd && (direction === -1 || found.length === 0));
    if (!next) return null;
    const { match } = next;
    wrapped ||= next.wrapped;
    const first = known.get(match.from);
    // Round again: the rest of the count needs no more looking.
    if (first !== undefined) return { match: found[first + ((count - 1 - first) % (found.length - first))]!, wrapped };
    known.set(match.from, found.length);
    found.push(match);
    from = Math.min(doc.length, atEnd ? lastOf(doc, match) : match.from);
  }
  return { match: found.at(-1)!, wrapped };
}

/**
 * The match `gn` (`direction` 1) or `gN` takes: the one at `pos`, or the next one that way, or the
 * `count`th from there. `skip` leaves out the one at `pos`.
 */
export function findGnMatch(pattern: string, context: PatternContext, pos: number, direction: 1 | -1, count: number, skip: boolean): PatternMatch | null {
  const { doc, options } = context;
  const compiled = compilePattern(pattern, context);
  const first = nextMatch(compiled, context, -1, 1, false)?.match;
  if (!first) return null;
  // First the other way and then back, so that the one at `pos` counts.
  const byEnd = direction === 1 && first.to > first.from;
  let from = pos;
  if (!skip) {
    // One at `pos` begins on its line, unless it takes in line breaks: the lines above need no look.
    const line = compiled.crossesLines ? doc.line(1) : doc.lineAt(pos);
    const other = nextMatch(compiled, { ...context, options: { ...options, wrapscan: false } }, pos, direction === 1 ? -1 : 1, byEnd, line.number)?.match;
    from = other ? Math.min(doc.length, byEnd ? lastOf(doc, other) : other.from) : direction === 1 ? line.from - 1 : doc.length;
  }
  return nthMatch(compiled, context, from, direction, direction === -1 && first.to > first.from, count)?.match ?? null;
}

/**
 * The keyword at the caret or the next one on its line, for `*` and its like; without one the next
 * run of other characters. A character of another class (CJK beside Latin) ends a keyword.
 */
export function wordUnderOrAfterCursor(doc: Text, head: number): { word: string; startPos: number; isKeyword: boolean } | null {
  const line = doc.lineAt(head);
  const { text } = line;
  const classAt = (col: number) => vimCharClass(charAt(text, col));
  for (const least of [2, 1]) {
    let start = Math.min(head - line.from, text.length);
    while (start < text.length && classAt(start) < least) start = nextCharPos(text, start);
    if (start === text.length) continue;
    const cls = classAt(start);
    while (start > 0 && classAt(prevCharPos(text, start)) === cls) start = prevCharPos(text, start);
    let end = start;
    while (end < text.length && (least === 2 ? classAt(end) === cls : classAt(end) > 0)) end = nextCharPos(text, end);
    return { word: text.slice(start, end), startPos: line.from + start, isKeyword: isKeywordChar(charAt(text, start)) };
  }
  return null;
}

/** What stands between blanks at the caret, or the next of it on its line, for `<C-r><C-a>` and `<cWORD>`. */
export function bigWordAt(doc: Text, head: number): string {
  const { text, from } = doc.lineAt(head);
  let at = charStartAt(text, head - from);
  while (at < text.length && /\s/.test(text[at]!)) at++;
  while (at > 0 && at < text.length && /\S/.test(text[at - 1]!)) at--;
  return /^\S*/.exec(text.slice(at))![0];
}

/** The name of a file or an address at the caret or the next one on its line, for `<cfile>`; empty without one. */
export function fileNameAt(doc: Text, head: number): string {
  const { text, from } = doc.lineAt(head);
  const inName = /[\w/.\-+,#$%~=]|[\u0080-\uffff]/;
  let at = charStartAt(text, head - from);
  while (at < text.length && !inName.test(text[at]!)) at++;
  if (at === text.length) return '';
  while (at > 0 && (inName.test(text[at - 1]!) || text.startsWith('://', at - 1))) at--;
  // Behind `http://` there may be a port and questions too.
  const name = /^(?:[a-zA-Z]+:\/\/(?:[\w/.\-+,#$%~=:?&]|[\u0080-\uffff]|\\ )*|(?:[\w/.\-+,#$%~=]|[\u0080-\uffff]|:(?=\/\/)|\\ )*)/.exec(text.slice(at))![0];
  return /[^.][.,:;!]$/.test(name) && name.length > 2 ? name.slice(0, -1) : name;
}

/** The pattern of `*`, `#`, `g*` and `g#`. */
export function buildWordSearchPattern(word: string, wholeWord: boolean, magic: boolean): string {
  const special = magic ? /[/.*~[^$\\]/g : /[/^$\\]/g;
  const escaped = word.replace(special, '\\$&');
  return wholeWord ? `\\<${escaped}\\>` : escaped;
}
