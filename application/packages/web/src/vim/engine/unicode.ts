/**
 * Unicode scalar-value, combining-mark, CJK word-class, and tab-expanded
 * display column utilities matching Vim 9.2 semantics.
 */
import { CLASS_NUMBERS, CLASS_RUNS, WIDTH_RUNS } from './vimTables';

const MARK_RE = /[\p{Mn}\p{Me}]/u;
let marks: Uint8Array | null = null;

/** Whether a character is drawn on the one before it and counts as a part of it. */
export function isMark(code: number): boolean {
  if (code < 0x300) return false;
  if (code > 0xffff) return MARK_RE.test(String.fromCodePoint(code));
  if (!marks) {
    marks = new Uint8Array(0x10000);
    for (let c = 0x300; c < 0x10000; c++) if (MARK_RE.test(String.fromCharCode(c))) marks[c] = 1;
  }
  return marks[code] === 1;
}

/** Reads runs from `vimTables`: where each begins, and what it is. */
function readRuns<T>(runs: string, valueOf: (letter: number) => T): { starts: number[]; values: T[] } {
  let at = 0;
  const [starts, values]: [number[], T[]] = [[], []];
  for (const [, step, letter] of runs.matchAll(/([0-9a-z]+)([A-Z])/g)) {
    starts.push((at += Number.parseInt(step!, 36)));
    values.push(valueOf(letter!.charCodeAt(0) - 65));
  }
  return { starts, values };
}

function valueAt<T>({ starts, values }: { starts: number[]; values: T[] }, code: number): T {
  let [low, high] = [0, starts.length - 1];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle]! <= code) low = middle;
    else high = middle - 1;
  }
  return values[low]!;
}

const classes = readRuns(CLASS_RUNS, (letter) => CLASS_NUMBERS[letter]!);
/** The cells a character takes, or 0 for one that vim shows by its number. */
const widths = readRuns(WIDTH_RUNS, (letter) => [1, 2, 0][letter]!);
const asciiClasses = Uint8Array.from({ length: 128 }, (_, code) => valueAt(classes, Math.max(1, code)));

/** Vim's class of a character: 0 for a blank, 1 for punctuation, above that for the kinds of words. */
export function charClass(code: number): number {
  return code < 128 ? asciiClasses[code]! : valueAt(classes, code);
}

export const isKeywordCode = (code: number): boolean => charClass(code) > 1;
export const isPrintable = (code: number): boolean => valueAt(widths, code) > 0;

/** True if the UTF-16 index is the high surrogate of a valid surrogate pair. */
function isSurrogatePairAt(text: string, idx: number): boolean {
  if (idx < 0 || idx + 1 >= text.length) return false;
  const hi = text.charCodeAt(idx);
  const lo = text.charCodeAt(idx + 1);
  return hi >= 0xd800 && hi <= 0xdbff && lo >= 0xdc00 && lo <= 0xdfff;
}

/** Length in UTF-16 code units of one Unicode code point at idx. */
const codePointLenAt = (text: string, idx: number): number => (isSurrogatePairAt(text, idx) ? 2 : 1);

/**
 * End UTF-16 index of the Vim character cell starting at `idx`
 * (one base code point plus any immediately following Unicode combining marks).
 * Matches Vim 9.2 `utf_ptr2len` behavior on emoji, surrogate pairs, ZWJ, flags, and combining marks.
 */
export function charEndAt(text: string, idx: number): number {
  if (idx < 0) return 0;
  if (idx >= text.length) return text.length;
  let end = idx + codePointLenAt(text, idx);
  while (end < text.length) {
    const len = codePointLenAt(text, end);
    if (!isMark(text.codePointAt(end)!)) break;
    end += len;
  }
  return end;
}

/** Start UTF-16 index of the Vim character cell containing `idx`. */
export function charStartAt(text: string, idx: number): number {
  if (idx <= 0) return 0;
  if (idx >= text.length) return text.length;
  let pos = idx;
  // If pointing at a low surrogate, step back to its high surrogate.
  if (isSurrogatePairAt(text, pos - 1)) pos -= 1;
  // Walk back over combining marks to reach the base character.
  while (pos > 0) {
    if (!isMark(text.codePointAt(pos)!)) break;
    let prev = pos - 1;
    if (prev > 0 && isSurrogatePairAt(text, prev - 1)) {
      prev -= 1;
    }
    pos = prev;
  }
  return pos;
}

/** Advance one Vim character cell forward inside `text`. */
export function nextCharPos(text: string, idx: number): number {
  if (idx >= text.length) return text.length;
  return charEndAt(text, charStartAt(text, idx));
}

/** Step one Vim character cell backward inside `text`. */
export function prevCharPos(text: string, idx: number): number {
  if (idx <= 0) return 0;
  const start = charStartAt(text, Math.min(idx, text.length));
  if (start <= 0) return 0;
  let p = start - 1;
  if (p > 0 && isSurrogatePairAt(text, p - 1)) {
    p -= 1;
  }
  return charStartAt(text, p);
}

/** Start index of the last character on `text`, or 0 for empty string. */
export function lastCharStart(text: string): number {
  if (text.length === 0) return 0;
  return prevCharPos(text, text.length);
}

/** Clamp a column to valid Normal-mode character start on `text`. */
export function clampNormalCol(text: string, col: number): number {
  if (text.length === 0) return 0;
  const last = lastCharStart(text);
  if (col <= 0) return 0;
  if (col >= last) return last;
  return charStartAt(text, col);
}

/** Read one Vim character cell (base code point + combining marks) at `idx`. */
export function charAt(text: string, idx: number): string {
  if (idx < 0 || idx >= text.length) return '';
  const start = charStartAt(text, idx);
  return text.slice(start, charEndAt(text, start));
}

/** Vim's class of the character `ch`, 0 for none. */
export function vimCharClass(ch: string): number {
  return ch ? charClass(ch.codePointAt(0)!) : 0;
}

/** True if character is a Vim keyword character (`iskeyword` default). */
export function isKeywordChar(ch: string): boolean {
  return vimCharClass(ch) > 1;
}

/** True if character is horizontal whitespace (space or tab). */
export function isBlankChar(ch: string): boolean {
  return ch === ' ' || ch === '\t';
}

/** Display cell width of a single character at display column `vcol`. */
export function charDisplayWidth(ch: string, vcol: number, tabstop: number): number {
  if (ch === '\t') {
    const ts = Math.max(1, tabstop);
    return ts - (vcol % ts);
  }
  const code = ch.codePointAt(0)!;
  // As they are shown: `^[` and `<80>`.
  if (code < 0x20 || (code >= 0x7f && code < 0xa0)) return code < 0x80 ? 2 : 4;
  return code < 0x1100 ? 1 : valueAt(widths, code) || 1;
}

/** 0-based visual display column of UTF-16 offset `col` in `lineText`. */
export function displayColOf(lineText: string, col: number, tabstop: number): number {
  const target = Math.min(Math.max(0, col), lineText.length);
  let vcol = 0;
  let i = 0;
  while (i < target) {
    const end = charEndAt(lineText, i);
    const ch = lineText.slice(i, end);
    vcol += charDisplayWidth(ch, vcol, tabstop);
    i = end;
  }
  return vcol;
}

/**
 * UTF-16 offset in `lineText` corresponding to 0-based display column `targetVcol`.
 * If `clampEnd` is true, returns at most `lastCharStart(lineText)` (Normal mode);
 * otherwise may return `lineText.length` (Insert/Block slice boundaries).
 */
export function colFromDisplayCol(
  lineText: string,
  targetVcol: number,
  tabstop: number,
  clampEnd = true,
): number {
  if (lineText.length === 0 || targetVcol <= 0) return 0;
  let vcol = 0;
  let i = 0;
  while (i < lineText.length) {
    const end = charEndAt(lineText, i);
    const ch = lineText.slice(i, end);
    const w = charDisplayWidth(ch, vcol, tabstop);
    if (vcol + w > targetVcol) {
      return i;
    }
    vcol += w;
    i = end;
  }
  return clampEnd ? lastCharStart(lineText) : lineText.length;
}

export interface BlockSlice {
  /** The characters a block touches, and those of them it has whole. */
  from: number;
  to: number;
  innerFrom: number;
  innerTo: number;
  /** Of a first and last character it has in part: the cells outside, and those inside. */
  before: number;
  after: number;
  first: number;
  last: number;
  /** How wide the line is, as far as the block's right edge. */
  width: number;
}

/** What a block from display column `left` to `right` has of a line. */
export function blockSlice(text: string, left: number, right: number, tabstop: number): BlockSlice {
  const none = { from: text.length, to: text.length, innerFrom: text.length, innerTo: text.length };
  const slice: BlockSlice = { ...none, before: 0, after: 0, first: 0, last: 0, width: 0 };
  for (let i = 0, end = 0; i < text.length && slice.width <= right; i = end) {
    end = charEndAt(text, i);
    const col = slice.width;
    const next = col + charDisplayWidth(text.slice(i, end), col, tabstop);
    slice.width = next;
    if (next <= left) continue;
    if (slice.to === text.length && slice.from === text.length) slice.from = slice.innerFrom = slice.innerTo = i;
    slice.to = end;
    const inside = Math.min(next, right + 1) - Math.max(col, left);
    slice.after = Math.max(0, next - right - 1);
    if (col < left) {
      slice.before = left - col;
      slice.first = inside;
      slice.innerFrom = slice.innerTo = end;
    } else if (slice.after > 0) slice.last = inside;
    else slice.innerTo = end;
  }
  return slice;
}

/**
 * How text gets in at display column `col` of a line: `[from, to)` goes, and spaces come `before` and
 * `after` the text. A tab there is split, and a short line filled up. `behind`: more of the line follows.
 */
export function openColumn(text: string, col: number, tabstop: number): { from: number; to: number; before: number; after: number; behind: boolean } {
  let at = 0;
  for (let i = 0, end = 0; i < text.length; i = end) {
    if (at === col) return { from: i, to: i, before: 0, after: 0, behind: true };
    end = charEndAt(text, i);
    const next = at + charDisplayWidth(text.slice(i, end), at, tabstop);
    if (next > col) {
      const isTab = text[i] === '\t';
      return { from: i, to: isTab ? end : i, before: col - at, after: isTab ? next - col : 0, behind: true };
    }
    at = next;
  }
  return { from: text.length, to: text.length, before: col - at, after: 0, behind: false };
}

type LetterCase = 'lower' | 'upper' | 'other';

const oneChar = (text: string, otherwise: number): number => {
  const code = text.codePointAt(0)!;
  // One that would become several letters stays as it is.
  return text.length > (code > 0xffff ? 2 : 1) ? otherwise : code;
};

/** A letter in lower or upper case. */
export function cased(code: number, to: 'lower' | 'upper'): number {
  if (code < 128) {
    if (to === 'upper') return code >= 97 && code <= 122 ? code - 32 : code;
    return code >= 65 && code <= 90 ? code + 32 : code;
  }
  if (to === 'upper' && code === 0xdf) return 0x1e9e;
  if (code === 0x130) return to === 'lower' ? 0x69 : code;
  // Greek letters with a small iota below: their capitals follow eight or nine places on.
  if (code >= 0x1f80 && code <= 0x1ffc) {
    const row = code & 0xf;
    if (code < 0x1fb0) return to === 'upper' ? (row < 8 ? code + 8 : code) : row < 8 ? code : code - 8;
    if (row === 3 && code !== 0x1fd3 && code !== 0x1fe3) return to === 'upper' ? code + 9 : code;
  }
  const text = String.fromCodePoint(code);
  return oneChar(to === 'upper' ? text.toUpperCase() : text.toLowerCase(), code);
}

/** What stands for a letter in any case, to compare it by. */
export function foldOf(code: number): number {
  if (code < 128) return cased(code, 'lower');
  return code === 0x130 || code === 0x131 ? code : cased(cased(code, 'upper'), 'lower');
}

/** Text in lower or upper case, or each letter in the `other` one, letter by letter. One between the two (`ǅ`) counts as lower case. */
export function inCase(text: string, to: LetterCase): string {
  return Array.from(text, (ch) => {
    const code = ch.codePointAt(0)!;
    const upper = cased(code, 'upper');
    return String.fromCodePoint(upper !== code ? (to === 'lower' ? code : upper) : to === 'upper' ? code : cased(code, 'lower'));
  }).join('');
}
