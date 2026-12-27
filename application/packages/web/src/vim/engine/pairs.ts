import type { Text } from '@codemirror/state';
import { charEndAt, prevCharPos } from './unicode';

const PAIRS: readonly [string, string][] = [['(', ')'], ['[', ']'], ['{', '}'], ['<', '>']];

/** An odd number of backslashes before a character makes it another one than without them. */
function isEscaped(text: string, col: number): boolean {
  let n = 0;
  while (text[col - n - 1] === '\\') n++;
  return n % 2 === 1;
}

/** Whether the quotes on a line pair up, or those before `end`, so that what is between them can be told. `\"` and `'"'` are none. */
function quotesPairUp(text: string, end = text.length): boolean {
  let n = 0;
  for (let i = 0; i < end; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '"' && !(text[i - 1] === "'" && text[i + 1] === "'")) n++;
  }
  return n % 2 === 0;
}

/** Where `'x'` or `'\x'` ends, seen from one of its quotes. */
function pastLiteral(text: string, col: number, dir: 1 | -1): number {
  if (text[col + 2 * dir] === "'") return col + 2 * dir;
  const slash = dir === 1 ? col + 1 : col - 2;
  return text[slash] === '\\' && text[col + 3 * dir] === "'" ? col + 3 * dir : col;
}

/**
 * The nearest bracket `target` from `pos` that `partner` does not belong to (vim's `findmatch`). One
 * between quotes does not count, nor one behind a backslash when the other has none. A string goes on
 * behind a line that ends in a backslash; from inside one the brackets in it do count.
 */
function findUnpaired(doc: Text, pos: number, target: string, partner: string, dir: 1 | -1, escaped: boolean): number | null {
  let line = doc.lineAt(pos);
  let col = pos - line.from;
  /** Whether quotes count on this line, or null before the first look at it. */
  let quotes: boolean | null = null;
  let quoted = false;
  let beganInside: boolean | null = null;
  let depth = 0;
  for (;;) {
    const atEdge = dir === 1 ? col >= line.length : col === 0;
    if (!atEdge) col = dir === 1 ? charEndAt(line.text, col) : prevCharPos(line.text, col);
    else {
      if (line.number === (dir === 1 ? doc.lines : 1)) return null;
      line = doc.line(line.number + dir);
      col = dir === 1 ? 0 : line.length;
      quotes = null;
    }
    const { text } = line;
    if (quotes === null) {
      quotes = quotesPairUp(text);
      if (!quotes) {
        const above = line.number > 1 && doc.line(line.number - 1).text.endsWith('\\');
        const below = text.endsWith('\\');
        quotes = above || below;
        const at = dir === 1 ? col : col + 1;
        if (beganInside !== null) quoted = dir === 1 ? above : below;
        else quoted = beganInside = quotes && (at >= text.length || isEscaped(text, at) || quotesPairUp(text, at));
      }
      beganInside ??= false;
    }
    const ch = text[col];
    if (ch === undefined) {
      if (text[col - 1] !== '\\') quoted = beganInside = false;
    } else if (ch === '"') {
      if (quotes && !isEscaped(text, col)) {
        quoted = !quoted;
        beganInside = false;
      }
    } else if (ch === "'") col = pastLiteral(text, col, dir);
    else if ((!quoted || beganInside) && (ch === target || ch === partner) && isEscaped(text, col) === escaped) {
      if (ch === partner) depth++;
      else if (depth-- === 0) return line.from + col;
    }
  }
}

const DIRECTIVE = /^\s*#\s*(if|el|endif)/;

/** From line `n` the next `#if` or `#endif` that belongs to none on the way, or with `stopsAtElse` its `#else`. */
function nextDirective(doc: Text, n: number, dir: 1 | -1, stopsAtElse: boolean): number | null {
  const [opens, closes] = dir === 1 ? ['if', 'endif'] : ['endif', 'if'];
  let depth = 0;
  for (n += dir; n >= 1 && n <= doc.lines; n += dir) {
    const { from, text } = doc.line(n);
    const kind = DIRECTIVE.exec(text)?.[1];
    if (kind === opens) depth++;
    else if (depth === 0 && (kind === closes || (kind === 'el' && stopsAtElse))) return from + text.indexOf('#');
    else if (kind === closes) depth--;
  }
  return null;
}

/** From `pos` on to the `count`th place that `next` finds, or the last there is. */
function repeated(pos: number, count: number, next: (from: number) => number | null): number | null {
  let at: number | null = null;
  for (let left = count; left > 0; left--) {
    const to = next(at ?? pos);
    if (to === null) break;
    at = to;
  }
  return at;
}

/** `[#` and `]#`. */
export const directiveAround = (doc: Text, pos: number, dir: 1 | -1, count: number): number | null =>
  repeated(pos, count, (from) => nextDirective(doc, doc.lineAt(from).number, dir, true));

/** `[*` and `]*`, or `[/` and `]/`. */
export const commentAround = (doc: Text, pos: number, dir: 1 | -1, count: number): number | null =>
  repeated(pos, count, (from) => commentEdge(doc, from, dir, true));

const STRING = /"(?:\\.|[^"\\])*"?|'(?:\\(?:\d+|.)|[^\\])'/g;

/** Where the rest of a line is a comment, outside quotes: a `/*` behind that begins none. */
function lineCommentAt(text: string): number {
  const at = text.replace(STRING, (quoted) => ' '.repeat(quoted.length)).search(/(?<!\*)\/\/|\/\/(?!\*)/);
  return at < 0 ? text.length : at;
}

/** The `/` that ends the comment around `pos`, or the one that begins it; with `past` ends of others before it are passed. */
function commentEdge(doc: Text, pos: number, dir: 1 | -1, past = false): number | null {
  let first: number | null = null;
  for (let line = doc.lineAt(pos), col = pos - line.from; ; ) {
    if (dir === 1) {
      const end = line.text.indexOf('*/', col + 1);
      if (end >= 0) return line.from + end + 1;
    } else for (let i = Math.min(col, line.length) - 1, rest = lineCommentAt(line.text); i > 0; i--) {
      const two = line.text.slice(i - 1, i + 1);
      if (two === '/*' && line.text[i - 2] !== '*' && i < rest) first = line.from + i - 1;
      else if (two === '*/') {
        // A comment can begin with `/*/`.
        if (first === null && line.text[i - 2] === '/' && i <= rest) return line.from + i - 2;
        if (first !== null || !past) return first;
      }
    }
    if (line.number === (dir === 1 ? doc.lines : 1)) return first;
    line = doc.line(line.number + dir);
    col = dir === 1 ? -1 : line.length;
  }
}

/** `%`: the partner of the bracket under or after `pos` on its line, of a comment's `/*` and its end, or of an `#if`: that one goes by lines. */
export function matchPair(doc: Text, pos: number): { at: number; linewise: boolean } | null {
  const { from, number, text } = doc.lineAt(pos);
  const col = pos - from;
  const kind = DIRECTIVE.exec(text)?.[1];
  const onHash = !!kind && col <= text.indexOf('#');
  const at = onHash ? null : pairAt(doc, from, text, col);
  if (!onHash && (at !== undefined || !kind)) return typeof at === 'number' ? { at, linewise: false } : null;
  const directive = nextDirective(doc, number, kind === 'endif' ? -1 : 1, kind !== 'endif');
  return directive === null ? null : { at: directive, linewise: true };
}

/** The partner of a comment's edge or a bracket. Null when it has none, and undefined when the rest of the line has neither. */
function pairAt(doc: Text, from: number, text: string, col: number): number | null | undefined {
  const on = (start: number, what: string) => text.startsWith(what, start) ? start : -1;
  // In `/*/` the edge that begins at the place counts.
  const [begin, end] = ['/*', '*/'].map((what) => Math.max(on(col, what), col > 0 ? on(col - 1, what) : -1)) as [number, number];
  if (begin > end) return commentEdge(doc, from + begin + 1, 1);
  if (end >= 0) return commentEdge(doc, from + end, -1);
  for (let i = col === text.length ? prevCharPos(text, col) : col; i < text.length; i++) {
    const pair = PAIRS.find((p) => p.includes(text[i]!));
    if (!pair || pair[0] === '<') continue;
    const [open, close] = pair;
    return text[i] === open ? findUnpaired(doc, from + i, close, open, 1, isEscaped(text, i)) : findUnpaired(doc, from + i, open, close, -1, isEscaped(text, i));
  }
  return undefined;
}

/** `[(`, `[{`, `])` and `]}`: the `count`th bracket out from `pos`, or the last there is. */
export function bracketAround(doc: Text, pos: number, bracket: string, count: number): number | null {
  const [open, close] = PAIRS.find((p) => p.includes(bracket))!;
  return repeated(pos, count, (from) => bracket === open
    ? findUnpaired(doc, from, open, close, -1, false)
    : findUnpaired(doc, from, close, open, 1, false));
}
