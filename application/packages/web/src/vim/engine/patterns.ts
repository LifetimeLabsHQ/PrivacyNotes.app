import { Text, type EditorState } from '@codemirror/state';
import type { LinePlace } from './lineChanges';
import { markPos } from './marks';
import { PatternProgram, PatternScan, type PatternMatch, type PatternScene } from './patternMatch';
import { hasCapital, PatternError, readPattern } from './patternParse';
import type { VimEngineState } from './state';
import { vimStateField } from './state';
import type { VimOptions, VisualState } from './types';
import { charDisplayWidth, charEndAt } from './unicode';
import { visualBounds } from './visualArea';

export { PatternError, type PatternMatch };

/** What a pattern needs to know of the editor. */
export interface PatternContext extends PatternScene {
  options: VimOptions;
  /** The last string `:s` put in, for `~`. */
  lastPut: string | null;
  /** The last search was `*` or the like. */
  byWord: boolean;
  /** What `selected` goes by, for a text that is not the note as it stands. */
  selection: SelectedPlaces | null;
}

/** The selection, or the last one, by lines and columns: from `first` up to `last`, or for a block between two display columns. */
export interface SelectedPlaces {
  mode: VisualState['mode'];
  first: LinePlace;
  last: LinePlace;
  left: number;
  right: number;
}

export function isSelected({ mode, first, last, left, right }: SelectedPlaces, { line, col }: LinePlace, column: () => number): boolean {
  if (line < first.line || line > last.line) return false;
  if (mode === 'visual') return (line > first.line || col >= first.col) && (line < last.line || col < last.col);
  return mode === 'visual-line' || (column() >= left && column() <= right);
}

export interface VimPattern {
  /** A match may take in a line break: it needs more than one line to look at. */
  crossesLines: boolean;
  seeksBreak: boolean;
  /** It asks about the caret, the selection or a mark. */
  asksPlace: boolean;
  /** What stands before a match makes a difference. */
  looksBack: boolean;
  /** `sawEnd` tells that more text might have made another match. */
  scan: (text: string, base: number, scene: PatternScene) => { sawEnd?: boolean; find: (from: number, last: number) => PatternMatch | null };
}

export function patternContext(doc: Text, vim: VimEngineState, caret: number): PatternContext {
  const { options } = vim;
  const vis: VisualState | null = vim.visual ?? (vim.lastVisual && lastSelection(doc, vim.lastVisual));
  const bounds = vis && visualBounds(doc, vis, options.tabstop);
  // The end of a line counts too, after `V` and where the selection goes up to it.
  const selection = vis && bounds && {
    mode: bounds.mode, left: bounds.left, right: bounds.dollarSticky ? Infinity : bounds.right,
    first: { line: bounds.startLine, col: bounds.from - doc.line(bounds.startLine).from },
    last: { line: bounds.endLine, col: Math.max(bounds.to, Math.min(doc.length, Math.max(vis.anchor, vis.head)) + 1) - doc.line(bounds.endLine).from },
  };
  const fuel = { left: 10_000_000 + 40 * doc.length };
  const columnAt = columnsBy((pos) => doc.lineAt(pos), options.tabstop, fuel);
  /** Some marks take a walk through the note, and a pattern asks at every place. */
  const marks = new Map<string, number | null>();
  return {
    doc,
    caret,
    fuel,
    options,
    lastPut: vim.lastSubstitute?.expanded || null,
    byWord: vim.search.byWord === true,
    selection,
    mark(name) {
      let at = marks.get(name);
      if (at === undefined) {
        // After `V` the last one stands behind its line's text.
        at = name === '>' && selection?.mode === 'visual-line' ? doc.line(selection.last.line).to : markPos(doc, caret, vim, name);
        marks.set(name, at);
      }
      return at;
    },
    selected(pos) {
      if (!selection || pos > doc.length) return false;
      const { number, from } = doc.lineAt(pos);
      return isSelected(selection, { line: number, col: pos - from }, () => columnAt(pos, 'v') - 1);
    },
    count(pos, unit, isCaret = false) {
      // Behind the last line's break.
      if (pos > doc.length) return unit === 'l' ? doc.lines + 1 : 1;
      const line = doc.lineAt(pos);
      if (unit === 'l') return line.number;
      if (!isCaret || unit !== 'v' || pos === line.to) return columnAt(pos, unit);
      // On a wide letter or a tab the caret counts by the last of its columns.
      return Math.max(columnAt(pos, unit), columnAt(line.from + charEndAt(line.text, pos - line.from), unit) - 1);
    },
  };
}

/**
 * For a text that is not in the note: no place in it has a line, a mark, the caret or the selection,
 * and `.` is the column of the note's caret.
 */
export function outsideNote({ doc, caret, options, count }: PatternContext, vim: VimEngineState, text: string): PatternContext {
  const own = patternContext(Text.of([text]), vim, -1);
  return {
    ...own,
    options,
    mark: () => null,
    selected: () => false,
    count: (pos, unit, isCaret) => (isCaret ? count(Math.min(caret, doc.length), unit, true) : unit === 'l' ? Number.NaN : own.count(pos, unit)),
  };
}

/** The byte (`c`) or the display column (`v`), from 1, of a place in a text. A pattern asks at every place: the lines asked about last are kept. */
export function columnsBy(lineAt: (pos: number) => { from: number; to: number; text: string }, tabstop: number, fuel: PatternScene['fuel']): (pos: number, unit: string) => number {
  let known: Array<{ from: number; to: number; unit: string; columns: Int32Array }> = [];
  return (pos, unit) => {
    for (const one of known) if (pos >= one.from && pos <= one.to && one.unit === unit) return one.columns[pos - one.from]!;
    const { from, to, text } = lineAt(pos);
    const columns = columnsOf(text, unit, tabstop);
    fuel.left -= text.length;
    known = [{ from, to, unit, columns }, ...known.slice(0, 3)];
    return columns[pos - from]!;
  };
}

function columnsOf(text: string, unit: string, tabstop: number): Int32Array {
  const columns = new Int32Array(text.length + 1).fill(1);
  for (let at = 0, column = 1; at < text.length; ) {
    const end = unit === 'v' ? charEndAt(text, at) : at + 1;
    const code = text.charCodeAt(at);
    column += unit === 'v' ? charDisplayWidth(text.slice(at, end), column - 1, tabstop) : code < 0x80 ? 1 : code < 0x800 || (code & 0xf800) === 0xd800 ? 2 : 3;
    columns.fill(column, at + 1, end + 1);
    at = end;
  }
  return columns;
}

/** While a pattern is typed it is looked for at every key: then it has to be quick. */
export function hasty(context: PatternContext): PatternContext {
  context.fuel.left = 3_000_000 + 10 * context.doc.length;
  return context;
}

export const contextOf = (state: EditorState): PatternContext => patternContext(state.doc, state.field(vimStateField), state.selection.main.head);

function lastSelection(doc: Text, last: NonNullable<VimEngineState['lastVisual']>): VisualState {
  const at = (n: number, col: number) => {
    const line = doc.line(Math.max(1, Math.min(doc.lines, n)));
    return line.from + Math.min(col, line.length);
  };
  return { mode: last.mode, anchor: at(last.startLine, last.startCol), head: at(last.endLine, last.endCol), dollarSticky: last.dollarSticky };
}

/** What is kept of the last searches so that the next is quick. It goes when a view does and when the app locks. */
export const searchMemory = {
  patterns: new Map<string, VimPattern>(),
  found: null as { doc: Text; pattern: VimPattern; matches: PatternMatch[] } | null,
  forget(): void {
    this.patterns.clear();
    this.found = null;
  },
};

/** Makes a pattern ready, or throws a `PatternError` with vim's message. `ignoreCase` goes before the options. */
export function compilePattern(pattern: string, { options, lastPut }: Pick<PatternContext, 'options' | 'lastPut'>, ignoreCase?: boolean): VimPattern {
  const { magic } = options;
  const folds = ignoreCase ?? (options.ignorecase && !(options.smartcase && hasCapital(pattern, magic)));
  const key = JSON.stringify([pattern, folds, magic, pattern.includes('~') ? lastPut : '']);
  const { patterns: recent } = searchMemory;
  const known = recent.get(key);
  if (known) return known;
  const made = compileVim(pattern, { magic, ignoreCase: folds, lastPut });
  if (recent.size > 20) recent.delete(recent.keys().next().value!);
  recent.set(key, made);
  return made;
}

function compileVim(pattern: string, options: Parameters<typeof readPattern>[1]): VimPattern {
  const parsed = readPattern(pattern, options);
  const program = new PatternProgram(parsed);
  return { crossesLines: parsed.crossesLines, seeksBreak: parsed.seeksBreak, asksPlace: parsed.asksPlace, looksBack: parsed.looksBack, scan: (text, base, scene) => new PatternScan(program, text, base, scene) };
}

const texts = new WeakMap<Text, string>();

/** The whole text, with a line break behind the last line too, as vim sees it. */
export function wholeText(doc: Text): string {
  let text = texts.get(doc);
  if (text === undefined) texts.set(doc, (text = `${doc.toString()}\n`));
  return text;
}

/** Looks for matches that begin in a line, from place `from` to its end. */
export function lineFinder(pattern: VimPattern, context: PatternContext): (line: number, from?: number) => PatternMatch | null {
  const { doc } = context;
  if (pattern.crossesLines) {
    const scan = pattern.scan(wholeText(doc), 0, context);
    return (n, from) => scan.find(from ?? doc.line(n).from, doc.line(n).to);
  }
  let scan: ReturnType<VimPattern['scan']>;
  let at = 0;
  return (n, from) => {
    const line = doc.line(n);
    if (at !== n) scan = pattern.scan(line.text, line.from, context);
    at = n;
    return scan.find((from ?? line.from) - line.from, line.length);
  };
}
