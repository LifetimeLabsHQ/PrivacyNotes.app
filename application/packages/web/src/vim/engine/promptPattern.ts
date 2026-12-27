import type { Text } from '@codemirror/state';
import { isMagic, patternEnd, readName } from './exNames';
import { modifiersFirst, parseExRange, skipRange } from './exRange';
import { madeMagic, skipPattern } from './patternParse';
import type { VimEngineState } from './state';

/** The pattern in a command line, and where it counts. */
export interface TypedPattern {
  /** Empty for the last one again (`:s//`). */
  pattern: string;
  /** The first and last of its lines, from the caret on when the first is line 0; null when it looks from the caret on in all of them. */
  lines: [number, number] | null;
  /** Nothing is typed behind it yet. */
  open: boolean;
}

/** Whether a pattern matches everywhere, as `foo\|` does before the rest of it is typed. */
export function matchesAll(pattern: string, isMagic: boolean): boolean {
  const { magic, very } = skipPattern(pattern, 0, '', isMagic);
  const left = pattern.replace(/(?:\\[mMvVcCZ])+$/, '');
  return left === '' || (very ? /[^\\]\|$/.test(left) : magic && left.endsWith('\\|'));
}

/** What `:s/pat`, `:g/pat`, `:v/pat`, `:sort /pat` or `:uniq /pat` looks for while it is typed, or null for any other command. */
export function patternTyped(typed: string, doc: Text, line: number, vim: VimEngineState, lastSearch: string): TypedPattern | null {
  let start = modifiersFirst(typed).replace(/^[\s:]+/, '');
  for (let name; (name = readName(start))?.takes.includes('m'); ) start = name.rest.replace(/^[\s:]+/, '');
  const command = skipRange(start);
  const name = /^[sgvu][a-zA-Z]*/.exec(command)?.[0];
  if (!name) return null;
  let rest = command.slice(name.length);
  const is = (full: string, least = 1) => name.length >= least && full.startsWith(name);
  const substitutes = is('substitute') || is('smagic') || is('snomagic', 3);
  if (is('sort', 3) || is('uniq', 3)) rest = rest.replace(/^!?[a-zA-Z\s]*/, '');
  else if (is('global')) rest = rest.replace(/^!/, '');
  else if (!substitutes && !is('vglobal')) return null;
  rest = rest.trimStart();
  if (rest === '') return null;
  const delim = rest[0]!;
  const own = is('smagic') && name !== 's' ? 'smagic' : is('snomagic', 3) ? 'snomagic' : null;
  const magic = isMagic(own, vim.options.magic);
  const end = patternEnd(rest, 1, delim, magic);
  const pattern = rest.slice(1, end);
  if (pattern === '' ? rest[end] !== delim : matchesAll(pattern, magic)) return null;
  const range = parseExRange(start, doc, line, vim, lastSearch);
  const lines: [number, number] | null = range.given > 0
    ? [Math.min(range.startLine, range.endLine), Math.max(range.startLine, range.endLine)]
    : substitutes ? [range.caretLine, range.caretLine] : null;
  return { pattern: pattern === '' || !own ? pattern : madeMagic(pattern, magic), lines, open: end >= rest.length };
}
