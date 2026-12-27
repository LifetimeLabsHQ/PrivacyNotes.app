import type { Text } from '@codemirror/state';
import type { VisualState } from './types';
import { isBlankChar, prevCharPos } from './unicode';
import { Walk, moveSentence, parts } from './textWalk';
import { bracketAround } from './pairs';
import { wholeText } from './patterns';

type VisualMode = VisualState['mode'];

/** Where a text object starts from: the caret, and in visual mode the selection. */
export interface ObjectOrigin {
  head: number;
  /** The selection's other end; the same as `head` when nothing is selected. */
  anchor: number;
  mode: VisualMode | null;
}

/** A text object from `start` to `end`, the caret's place on it (`inclusive`) or just behind it. */
export interface TextObject {
  start: number;
  end: number;
  inclusive: boolean;
  linewise: boolean;
  /** The visual mode it leaves. */
  mode: VisualMode;
  /** There are not that many: nothing is done, but vim leaves the caret at `end`. */
  failed?: boolean;
  /** An exclusive end at a line's start stays there. */
  exact?: boolean;
  /** The places it left as a jump does, in turn. */
  jumps?: number[];
}

const isBlank = (ch: string | undefined) => !!ch && isBlankChar(ch);
const BRACKETS: Record<string, string> = { '(': '()', ')': '()', b: '()', '[': '[]', ']': '[]', '{': '{}', '}': '{}', B: '{}', '<': '<>', '>': '<>' };

/** The text object `key` with `i` or (`around`) `a`; null when there is none here. */
export function resolveTextObject(doc: Text, from: ObjectOrigin, around: boolean, key: string, count: number): TextObject | null {
  if (key === 'w' || key === 'W') return wordObject(doc, from, around, key === 'W', count);
  if (key === 's') return sentenceObject(doc, from, around, count);
  if (key === 'p') return paragraphObject(doc, from, around, count);
  if (key === '"' || key === "'" || key === '`') return quoteObject(doc, from, around, key, count);
  if (key === 't') return tagObject(doc, from, around, count);
  const pair = BRACKETS[key];
  return pair ? bracketObject(doc, from, around, pair[0]!, pair[1]!, count) : null;
}

const isFresh = (from: ObjectOrigin) => from.mode === null || from.anchor === from.head;
const byCharacters = (mode: VisualMode | null): VisualMode => (mode === null || mode === 'visual-line' ? 'visual' : mode);

function wordObject(doc: Text, from: ObjectOrigin, around: boolean, big: boolean, count: number): TextObject {
  const at = new Walk(doc, from.head);
  let start = from.anchor;
  let inclusive = true;
  let blanksBehind = false;
  let selected = from.anchor;
  const result = (failed = false): TextObject =>
    ({ start: failed ? selected : start, end: at.pos, inclusive, linewise: false, mode: failed ? from.mode ?? 'visual' : byCharacters(from.mode), failed });

  let left = count;
  if (isFresh(from)) {
    at.toRunStart(big);
    start = at.pos;
    if ((at.wordClass(big) === 0) === around) {
      if (at.toWordEnd(big, true, false) === 'none') return result(true);
    } else {
      at.toNextWord(big, true);
      at.prev();
      blanksBehind = around;
    }
    selected = start;
    left--;
  }
  for (; left > 0; left--) {
    inclusive = true;
    if (from.mode && at.pos < start) {
      if (!at.prev()) return result(true);
      if (around !== (at.wordClass(big) !== 0)) {
        if (at.backToWordStart(big, true) === 'none') return result(true);
      } else {
        if (at.backToWordEnd(big, true) === 'none') return result(true);
        at.next();
      }
    } else {
      if (!at.next()) return result(true);
      if (around !== (at.wordClass(big) === 0)) {
        if (at.toNextWord(big, true) === 'none' && left > 1) return result(true);
        if (at.atLineStart) inclusive = false;
        else at.stepBack();
      } else if (at.toWordEnd(big, true, false) === 'none') return result(true);
    }
  }

  // With no blanks behind the word, those before it go, but never the indent.
  if (blanksBehind && (at.wordClass(big) !== 0 || (at.atLineStart && !inclusive))) {
    const before = new Walk(doc, start);
    if (!before.atLineStart) {
      before.stepBack();
      before.toRunStart(big);
      if (before.wordClass(big) === 0 && !before.atLineStart) start = before.pos;
    }
  }
  return result();
}

/** Sentences and the blanks between them count alike: `is` takes one of them, `as` two. */
function sentenceObject(doc: Text, from: ObjectOrigin, around: boolean, count: number): TextObject {
  const at = new Walk(doc, from.head);
  const jumps: number[] = [];
  const sentence = (dir: 1 | -1) => {
    const to = moveSentence(doc, at.pos, dir, 1);
    if (to === null) return;
    jumps.push(at.pos);
    at.to(to);
  };
  const forward = (n: number, atStart: boolean) => {
    for (let left = n; left > 0; left--, atStart = !atStart) {
      sentence(1);
      if (atStart) at.toFirstBlank();
      if (left === 1 || atStart) at.prev();
    }
  };
  const allBlank = (probe: Walk) => {
    while (probe.pos < at.pos) if (!isBlank(probe.char) || !probe.next()) return false;
    return true;
  };
  const extend = (origin: number, probe: Walk): TextObject => {
    let pieces = around ? count * 2 : count;
    if (origin < from.anchor) {
      probe.prev();
      let atStart = allBlank(probe);
      if (!atStart) {
        sentence(-1);
        if (at.pos === origin) atStart = true;
        else sentence(1);
      }
      for (; pieces > 0; pieces--, atStart = !atStart) {
        if (atStart) at.toFirstBlank();
        if (!atStart || (!around && !isBlank(at.char))) sentence(-1);
      }
    } else {
      probe.next();
      const justBefore = probe.pos === at.pos;
      const atStart = justBefore || !allBlank(probe);
      if (!justBefore) {
        if (atStart) sentence(-1);
        else at.to(origin);
      }
      forward(pieces, atStart);
    }
    return { start: from.anchor, end: at.pos, inclusive: true, linewise: false, mode: from.mode!, jumps };
  };

  sentence(1);
  const probe = new Walk(doc, from.head);
  if (!isFresh(from)) return extend(from.head, probe);

  let start = from.head;
  probe.skipBlanks();
  const onBlanks = probe.pos === at.pos;
  const first = new Walk(doc, start);
  if (onBlanks) first.toFirstBlank();
  else {
    sentence(-1);
    first.to(at.pos);
  }
  const pieces = around ? count * 2 : count - (onBlanks ? 1 : 0);
  if (pieces > 0) forward(pieces, true);
  else at.prev();
  if (around && onBlanks) {
    at.toFirstBlank();
    if (isBlank(at.char)) at.prev();
  } else if (around && !isBlank(at.char)) first.toFirstBlank();
  start = first.pos;

  if (from.mode) {
    if (start === at.pos) return extend(start, probe);
    return { start, end: at.pos, inclusive: true, linewise: false, mode: 'visual', jumps };
  }
  const more = at.next();
  // At the end of the text the last character is part of it.
  if (!more && !at.atLineStart) at.prev();
  return { start, end: at.pos, inclusive: !more, linewise: false, mode: 'visual', jumps };
}

/** Paragraphs and the blank lines between them. A line of blanks alone counts as empty here, as it does not for `}`. */
function paragraphObject(doc: Text, from: ObjectOrigin, around: boolean, count: number): TextObject | null {
  const isWhite = (n: number) => /^[ \t]*$/.test(doc.line(n).text);
  const begins = (n: number) => parts(doc.line(n).text);
  const caretLine = doc.lineAt(from.head).number;
  const anchorLine = doc.lineAt(from.anchor).number;

  const extend = (): TextObject => {
    const dir = caretLine < anchorLine ? -1 : 1;
    const edge = dir === 1 ? doc.lines : 1;
    let line = caretLine;
    let failed = false;
    for (let left = count; left > 0; left--) {
      if (line === edge) {
        failed = true;
        break;
      }
      let whiteBefore: boolean | null = null;
      for (let part = 0; part < (around ? 2 : 1); part++) {
        const white = isWhite(line + dir);
        if (white === whiteBefore) break;
        line += dir;
        while (line !== edge && isWhite(line + dir) === white && (white || !begins(line + (dir === 1 ? 1 : 0)))) line += dir;
        if (line === edge) break;
        whiteBefore = white;
      }
    }
    return { start: from.anchor, end: doc.line(line).from, inclusive: true, linewise: true, mode: from.mode!, failed };
  };
  if (from.mode && caretLine !== anchorLine) return extend();

  const onWhite = isWhite(caretLine);
  let first = caretLine;
  while (first > 1 && (onWhite ? isWhite(first - 1) : !isWhite(first - 1) && !begins(first))) first--;
  let last = first - 1;
  while (last < doc.lines && isWhite(last + 1)) last++;
  for (let left = !around && onWhite ? count - 1 : count; left > 0; left--) {
    if (last === doc.lines) return null;
    const white = !around && isWhite(last + 1);
    if (!white) {
      last++;
      while (last < doc.lines && !isWhite(last + 1) && !begins(last + 1)) last++;
    }
    if (left === 1 && onWhite && around) break;
    if (around || white) while (last < doc.lines && isWhite(last + 1)) last++;
  }
  if (around && !onWhite && !isWhite(last)) while (first > 1 && isWhite(first - 1)) first--;

  if (from.mode === 'visual-line' && first === caretLine) return extend();
  const start = from.mode && anchorLine === first ? from.anchor : doc.line(first).from;
  return { start, end: doc.line(last).from, inclusive: true, linewise: true, mode: 'visual-line' };
}

/** The next quote from `col` on, or -1; `escaped` ones do not count. */
function quoteAfter(text: string, col: number, quote: string, escapes: boolean): number {
  for (let i = col; i < text.length; i++) {
    if (escapes && text[i] === '\\') i++;
    else if (text[i] === quote) return i;
  }
  return -1;
}

/** The quote before `col`, or the line's first character, whatever that is. */
function quoteBefore(text: string, col: number, quote: string, escapes: boolean): number {
  for (let i = col - 1; i >= 0; i--) {
    let slashes = 0;
    while (escapes && text[i - slashes - 1] === '\\') slashes++;
    if (slashes % 2 === 0 && text[i] === quote) return i;
  }
  return 0;
}

function quoteObject(doc: Text, from: ObjectOrigin, around: boolean, quote: string, count: number): TextObject | null {
  const { text, from: lineFrom, to: lineTo } = doc.lineAt(from.head);
  if (from.mode && (from.anchor < lineFrom || from.anchor > lineTo)) return null;
  const [caret, anchor] = [from.head - lineFrom, from.anchor - lineFrom];
  const fresh = isFresh(from);
  const forward = anchor < caret;
  const [low, high] = forward ? [anchor, caret] : [caret, anchor];
  // `i"` was typed before: the next one takes the quotes too.
  const inside = !fresh && text[low - 1] === quote && text[high + 1] === quote;
  const holdsQuote = !fresh && text.slice(low, high + 1).includes(quote);

  let open: number;
  let close: number;
  if (!fresh && text[caret] === quote) {
    // On a quote with something selected: the next string that way.
    if (forward) {
      open = quoteAfter(text, caret + 1, quote, false);
      if (open < 0) return null;
      close = quoteAfter(text, open + 1, quote, true);
      if (close < 0) [open, close] = [caret, open];
    } else {
      close = quoteBefore(text, caret, quote, false);
      if (text[close] !== quote) return null;
      open = quoteBefore(text, close, quote, true);
      if (text[open] !== quote) [open, close] = [close, caret];
    }
  } else if (!fresh || text[caret] === quote) {
    // Which quotes open and which close is told from the start of the line.
    const target = fresh ? caret : forward ? quoteAfter(text, caret, quote, false) : quoteBefore(text, caret, quote, false);
    open = quoteAfter(text, 0, quote, false);
    for (;;) {
      if (open < 0 || open > target) return null;
      close = quoteAfter(text, open + 1, quote, true);
      if (close < 0) return null;
      if (target <= close) break;
      open = quoteAfter(text, close + 1, quote, false);
    }
  } else {
    open = quoteBefore(text, caret, quote, true);
    if (text[open] !== quote) open = quoteAfter(text, 0, quote, false);
    if (open < 0) return null;
    close = quoteAfter(text, open + 1, quote, true);
    if (close < 0) return null;
  }

  if (around) {
    if (isBlank(text[close + 1])) while (isBlank(text[close + 1])) close++;
    else while (open > 0 && isBlank(text[open - 1])) open--;
  }
  const withQuotes = around || count > 1;
  if (!withQuotes && !inside) open++;
  // One past the end, as an exclusive motion.
  const end = close + (withQuotes || inside ? 1 : 0);
  if (!from.mode) return { start: lineFrom + open, end: lineFrom + end, inclusive: false, linewise: false, mode: 'visual' };

  const last = prevCharPos(text, end);
  const mode = byCharacters(from.mode);
  const place = (start: number, head: number): TextObject => ({ start: lineFrom + start, end: lineFrom + head, inclusive: true, linewise: false, mode });
  const loose = (beside: number) => !holdsQuote && (inside || (text[anchor] !== quote && text[beside] !== quote));
  if (fresh) return place(open, last);
  if (forward) return place(loose(anchor - 1) ? open : anchor, last);
  // Backwards what `i"` took grows at both ends, also with an escaped quote in it.
  return place(inside || loose(anchor + 1) ? last : anchor, open);
}

/** The nearest `target` from `pos` (not counting what is there) whose partner is not on the way. A `\` before one hides it. */
function unclosed(doc: Text, pos: number, target: string, partner: string, dir: 1 | -1): number {
  const [wanted, other] = [target.charCodeAt(0), partner.charCodeAt(0)];
  let depth = 0;
  // Whole lines at a time, more each time: most are near.
  for (let at = pos + dir, size = 500; at >= 0 && at < doc.length; size *= 2) {
    const from = doc.lineAt(dir === 1 ? at : Math.max(0, at - size)).from;
    const text = doc.sliceString(from, dir === 1 ? doc.lineAt(Math.min(doc.length, at + size)).to : at + 1);
    for (let i = at - from; i >= 0 && i < text.length; i += dir) {
      const ch = text.charCodeAt(i);
      if (ch !== wanted && ch !== other) continue;
      let slashes = 0;
      while (text[i - slashes - 1] === '\\') slashes++;
      if (slashes % 2 === 1) continue;
      if (ch === other) depth++;
      else if (depth-- === 0) return from + i;
    }
    at = dir === 1 ? from + text.length : from - 1;
  }
  return -1;
}

const inIndent = (at: Walk) => at.pos - at.line.from < /^[ \t]*/.exec(at.line.text)![0].length;

function bracketObject(doc: Text, from: ObjectOrigin, around: boolean, open: string, close: string, count: number): TextObject | null {
  const fresh = isFresh(from);
  const jumps = fresh ? [from.head] : [];
  const none: TextObject | null = fresh ? { start: from.anchor, end: from.head, inclusive: true, linewise: false, mode: from.mode ?? 'visual', failed: true, jumps } : null;
  const [low, high] = [Math.min(from.anchor, from.head), Math.max(from.anchor, from.head)];
  const at = new Walk(doc, low);
  if (fresh) {
    if (open === '{') while (inIndent(at) && at.step() === 'char');
    if (at.char === open) at.pos++;
  }

  // Outwards; where there is no such block, the next one on.
  let start = at.pos;
  const dir = unclosed(doc, start, open, close, -1) < 0 ? 1 : -1;
  for (let left = count; left > 0; left--) {
    start = unclosed(doc, start, open, close, dir);
    if (start < 0) return none;
  }
  // Its end is found as `])` does it: a bracket between quotes is none.
  let end = bracketAround(doc, start, close, 1) ?? -1;
  if (end < 0) return none;
  if (around) return { start, end, inclusive: true, linewise: false, mode: 'visual', jumps };

  for (;;) {
    const first = new Walk(doc, start);
    first.next();
    at.to(end);
    // A closing bracket behind nothing but indent is left with its line.
    let ownLine = at.atLineStart;
    at.prev();
    while (inIndent(at)) {
      ownLine = true;
      at.prev();
    }
    if (from.mode) {
      if (first.pos === end) return none;
      if (first.pos >= low && at.pos <= high && first.pos !== at.pos) {
        // That much is selected already: the block around it.
        const before = new Walk(doc, low);
        before.prev();
        start = bracketAround(doc, before.pos, open, 1) ?? -1;
        end = start < 0 ? -1 : bracketAround(doc, start, close, 1) ?? -1;
        if (end < 0) return none;
        continue;
      }
      if (ownLine && at.char !== '') at.step();
      return { start: first.pos, end: at.pos, inclusive: true, linewise: false, mode: 'visual', jumps };
    }
    if (ownLine) at.next();
    else if (first.pos <= at.pos) return { start: first.pos, end: at.pos, inclusive: true, linewise: false, mode: 'visual', jumps };
    else at.to(first.pos);
    return { start: first.pos, end: at.pos, inclusive: false, linewise: false, mode: 'visual', jumps };
  }
}

interface Tag { from: number; to: number; name: string; closes: boolean }

const tagsIn = new WeakMap<Text, Tag[]>();

/** Start and end tags; `<br/>` and `<!-- -->` are neither, but `<br` at a line's end is. */
function tagsOf(doc: Text): Tag[] {
  const known = tagsIn.get(doc);
  if (known) return known;
  const text = wholeText(doc);
  const tags: Tag[] = [];
  const re = /<(?:\/([^>\n]*)>|([^ \t\n>/!]+)(?:[ \t\n][^>]*?[^/\n]>|(?=\n)|[ \t\n]?>))/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    tags.push({ from: m.index, to: m.index + m[0].length, name: (m[1] ?? m[2]!).toLowerCase(), closes: m[1] !== undefined });
    re.lastIndex = m.index + 1;
  }
  tagsIn.set(doc, tags);
  return tags;
}

/** Whether `pos` stands in a start or an end tag. This goes by the nearest `<` alone, so `<!--` begins one too. */
function tagAt(doc: Text, pos: number): 'start' | 'end' | null {
  const { from, text } = doc.lineAt(pos);
  const begin = Math.max(text.lastIndexOf('<', pos - from), 0);
  if (text[begin] !== '<' || text.slice(begin, pos - from).includes('>')) return null;
  if (text[begin + 1] === '/') return 'end';
  const whole = wholeText(doc);
  const end = whole.indexOf('>', from + begin);
  return end < 0 || whole[end - 1] === '/' ? null : 'start';
}

/** Behind the `>` of the start tag at `from`; one between quotes does not end it. */
function behindStartTag(text: string, from: number): number {
  let quoted = false;
  for (let i = from + 1; i < text.length; i++) {
    if (text[i] === '>' && !quoted) return i + 1;
    if (text[i] === '"' || text[i] === "'") quoted = !quoted;
  }
  return from;
}

function tagObject(doc: Text, from: ObjectOrigin, around: boolean, count: number): TextObject | null {
  const tags = tagsOf(doc);
  const fresh = isFresh(from);
  const jumps = fresh ? [from.head] : [];
  let low = Math.min(from.anchor, from.head);
  let high = Math.max(from.anchor, from.head);
  const none: TextObject | null = fresh ? { start: from.anchor, end: from.head, inclusive: true, linewise: false, mode: from.mode ?? 'visual', failed: true, jumps } : null;
  if (fresh) {
    if (!from.mode) high = Math.max(0, high - 1);
    const at = new Walk(doc, low);
    while (inIndent(at) && at.step() === 'char');
    const under = tagAt(doc, at.pos);
    low = at.pos;
    if (under === 'start') low = wholeText(doc).indexOf('>', low);
    else if (under) low = high = Math.max(0, doc.lineAt(low).from + doc.lineAt(low).text.lastIndexOf('<', low - doc.lineAt(low).from) - 1);
  }
  const [oldLow, oldHigh] = [Math.min(from.anchor, from.head), high];

  /** The `n`th start tag before `pos` with no end tag of its own on the way. */
  const openBefore = (pos: number, n: number): Tag | null => {
    let [depth, left] = [0, n];
    for (let i = tags.length - 1; i >= 0; i--) {
      const tag = tags[i]!;
      if (tag.from >= pos) continue;
      if (tag.closes) depth++;
      else if (depth > 0) depth--;
      else if (--left === 0) return tag;
    }
    return null;
  };
  const closeOf = (open: Tag): Tag | null => {
    let depth = 0;
    for (const tag of tags) {
      if (tag.from <= open.from || tag.name !== open.name) continue;
      if (!tag.closes) depth++;
      else if (depth-- === 0) return tag;
    }
    return null;
  };

  let withTags = around;
  let open = openBefore(low, count);
  for (;;) {
    if (!open) return none;
    const end = closeOf(open);
    if (!end || end.from < oldHigh) {
      open = openBefore(open.from, 1);
      continue;
    }
    if (withTags) return { start: open.from, end: end.to - 1, inclusive: true, linewise: false, mode: 'visual', exact: true, jumps };
    const at = new Walk(doc, end.from);
    const startsLine = at.atLineStart && !from.mode;
    if (!startsLine) at.stepBack();
    const start = behindStartTag(wholeText(doc), open.from);
    if (from.mode && start === oldLow && at.pos === oldHigh) {
      // The same again: with its tags this time.
      withTags = true;
      continue;
    }
    if (at.pos < start) return { start, end: start, inclusive: from.mode !== null, linewise: false, mode: 'visual', exact: true, jumps };
    return { start, end: at.pos, inclusive: !startsLine, linewise: false, mode: 'visual', exact: true, jumps };
  }
}
