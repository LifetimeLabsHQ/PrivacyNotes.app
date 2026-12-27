import type { Line, Text } from '@codemirror/state';
import { charAt, colFromDisplayCol, isBlankChar, lastCharStart, nextCharPos, prevCharPos, vimCharClass } from './unicode';

const ENDS = '.!?';
const CLOSES = ')]"\'';
const oneOf = (chars: string, ch: string) => ch !== '' && chars.includes(ch);
const isBlank = (ch: string) => ch !== '' && isBlankChar(ch);

/** Whether a walk came where it was going, only to the end of the line or the text, or found nothing on from the start. */
type Went = 'on' | 'edge' | 'none';

/** The character of line `n` at the display column `col`, empty where there is none. */
export function charBeside(doc: Text, n: number, col: number, tabstop: number): string {
  if (n < 1 || n > doc.lines) return '';
  const { text } = doc.line(n);
  return charAt(text, colFromDisplayCol(text, col, tabstop, false));
}

/** A place that moves through the text by characters. At the end of a line there is none under it (`''`). */
export class Walk {
  line: Line;
  constructor(readonly doc: Text, public pos: number) {
    this.line = doc.lineAt(pos);
  }

  to(pos: number): this {
    this.pos = pos;
    if (pos < this.line.from || pos > this.line.to) this.line = this.doc.lineAt(pos);
    return this;
  }

  get char(): string {
    return charAt(this.line.text, this.pos - this.line.from);
  }

  get atLineStart(): boolean {
    return this.pos === this.line.from;
  }

  /** One on, the place after a line's last character included. What it came to, or null at the end of the text. */
  step(): 'char' | 'line end' | 'line' | null {
    const { line } = this;
    if (this.pos < line.to) {
      this.pos = line.from + nextCharPos(line.text, this.pos - line.from);
      return this.pos < line.to ? 'char' : 'line end';
    }
    if (line.number === this.doc.lines) return null;
    this.line = this.doc.line(line.number + 1);
    this.pos = this.line.from;
    return 'line';
  }

  /** One back, to the place after the last character of the line before from a line's start. */
  stepBack(): 'char' | 'line' | null {
    const { line } = this;
    if (this.pos > line.from) {
      this.pos = line.from + prevCharPos(line.text, this.pos - line.from);
      return 'char';
    }
    if (line.number === 1) return null;
    this.line = this.doc.line(line.number - 1);
    this.pos = this.line.to;
    return 'line';
  }

  /** On to the next character or empty line. False at the end of the text, where it stands after the last character. */
  next(): boolean {
    const came = this.step();
    return (came === 'line' || came === 'line end') && !this.atLineStart ? this.step() !== null : came !== null;
  }

  /** Back to the character or empty line before. */
  prev(): boolean {
    const came = this.stepBack();
    return came === 'line' && !this.atLineStart ? this.stepBack() !== null : came !== null;
  }

  /** 0 for a blank or a line's end; words and WORDS have a class above it. */
  wordClass(big: boolean): number {
    const cls = vimCharClass(this.char);
    return big && cls !== 0 ? 1 : cls;
  }

  /** To the first of the word or the blanks it stands in, on this line. */
  toRunStart(big: boolean): void {
    const cls = this.wordClass(big);
    while (!this.atLineStart) {
      const here = this.pos;
      this.stepBack();
      if (this.wordClass(big) !== cls) {
        this.pos = here;
        return;
      }
    }
  }

  /** To the next word. With `inLine` no further than this line's end. */
  toNextWord(big: boolean, inLine: boolean): Went {
    const cls = this.wordClass(big);
    const lastLine = this.line.number === this.doc.lines;
    let came = this.step();
    if (came === null || (came !== 'char' && lastLine)) return 'none';
    const stops = () => came === null || (inLine && came !== 'char');
    if (stops()) return 'edge';
    if (cls !== 0) {
      while (this.wordClass(big) === cls) {
        came = this.step();
        if (stops()) return 'edge';
      }
    }
    while (this.wordClass(big) === 0 && this.line.length > 0) {
      came = this.step();
      if (stops()) return 'edge';
    }
    return 'on';
  }

  /**
   * To the last character of this word, or from there or from blanks to that of the next. With `stays`
   * a word's last character is far enough, and `overEmpty` does not stop at an empty line.
   */
  toWordEnd(big: boolean, stays: boolean, overEmpty: boolean): Went {
    const cls = this.wordClass(big);
    if (this.step() === null) return 'none';
    if (cls === 0 || (this.wordClass(big) !== cls && !stays)) {
      while (this.wordClass(big) === 0) {
        if (!overEmpty && this.line.length === 0) return 'on';
        if (this.step() === null) return 'none';
      }
      const word = this.wordClass(big);
      while (this.wordClass(big) === word) this.step();
    } else while (this.wordClass(big) === cls) this.step();
    this.stepBack();
    return 'on';
  }

  /** To the start of this word, or from there or from blanks to that of the word before. With `stays` a word's start is far enough. */
  backToWordStart(big: boolean, stays: boolean): Went {
    const cls = this.wordClass(big);
    if (this.stepBack() === null) return 'none';
    if (cls === 0 || !stays || this.wordClass(big) === cls) {
      while (this.wordClass(big) === 0) {
        if (this.line.length === 0) return 'on';
        if (this.stepBack() === null) return 'edge';
      }
      const word = this.wordClass(big);
      while (this.wordClass(big) === word) if (this.stepBack() === null) return 'edge';
    }
    this.step();
    return 'on';
  }

  /** Before this word and its blanks, to the last character of the word before. With `inLine` no further than the line's start. */
  backToWordEnd(big: boolean, inLine: boolean): Went {
    const cls = this.wordClass(big);
    let came = this.stepBack();
    if (came === null) return 'none';
    const stops = () => came === null || (inLine && came !== 'char');
    if (stops()) return 'edge';
    if (cls !== 0) {
      while (this.wordClass(big) === cls) {
        came = this.stepBack();
        if (stops()) return 'edge';
      }
    }
    while (this.wordClass(big) === 0 && this.line.length > 0) {
      came = this.stepBack();
      if (stops()) return 'edge';
    }
    return 'on';
  }

  /** Back over the blanks before it. */
  toFirstBlank(): void {
    while (this.prev()) {
      if (!isBlank(this.char)) {
        this.next();
        return;
      }
    }
  }

  /** Over the blanks under and after it. */
  skipBlanks(): void {
    while (isBlank(this.char)) if (!this.next()) return;
  }
}

/**
 * `w`, `e`, `b` and `ge` and their WORD forms. When there are not `count` of them it `failed` where it
 * came to; an operator takes what `w` and `e` went over all the same.
 */
export function moveWords(doc: Text, from: number, key: string, count: number, operator: string | null, visual: boolean): { pos: number; inclusive: boolean; failed: boolean } {
  const at = new Walk(doc, from);
  const kind = key.toLowerCase();
  const big = kind !== key;
  // `cw` on a word changes to its end.
  const change = kind === 'w' && operator === 'c' && at.wordClass(big) !== 0;
  let inclusive = change || kind === 'e' || kind === 'ge';
  let went: Went = 'on';
  for (let left = count; left > 0 && went === 'on'; left--) {
    if (kind === 'b') went = at.backToWordStart(big, false);
    else if (kind === 'ge') went = at.backToWordEnd(big, false);
    else if (inclusive) went = at.toWordEnd(big, change && left === count, true);
    else went = at.toNextWord(big, operator !== null && left === 1);
  }
  if (!visual && at.pos > from && at.char === '' && !at.atLineStart) {
    at.stepBack();
    inclusive = true;
  }
  return { pos: at.pos, inclusive, failed: went === 'none' && (operator === null || kind === 'b' || kind === 'ge') };
}

const SECTION = /^\.(?:SH|NH|HU|nh|sh|IP|LP|PP|QP|TP|HP|LI|Pp|Lp|It|pp|lp|ip|bp|[HP](?: |$))/;

/** A line that `]]` and the like stop at: it begins with one of `braces`, a form feed or an nroff macro. */
export const bordersSection = (text: string, braces: string): boolean => (text !== '' && braces.includes(text[0]!)) || /^(?:\f|\.(?:SH|NH|HU|nh|sh|H(?: |$)))/.test(text);

/** Whether a paragraph ends before this line: an empty line, a form feed or an nroff macro. */
export function parts(text: string): boolean {
  return text === '' || text[0] === '\f' || (text[0] === '.' && SECTION.test(text));
}

/** `)` and `(`: `count` sentences on or back (`:help sentence`). Null when there are not that many. */
export function moveSentence(doc: Text, from: number, dir: 1 | -1, count: number): number | null {
  const at = new Walk(doc, from);
  const go = () => (dir === 1 ? at.next() : at.prev());
  let left = count;
  while (left > 0) {
    left--;
    const began = at.pos;
    let found = false;
    let ended = false;
    if (at.char === '') {
      while (at.char === '' && go());
      found = dir === 1;
    } else if (dir === 1 && at.atLineStart && parts(at.line.text)) {
      if (at.line.number === doc.lines) return null;
      at.to(at.line.to + 1);
      found = true;
    } else if (dir === -1) at.prev();

    if (!found) {
      leaveSentenceEnd(at, dir);
      const firstLine = at.line.number;
      while (!found) {
        const { char } = at;
        if (char === '' || (at.atLineStart && parts(at.line.text))) {
          if (dir === -1 && at.line.number !== firstLine) at.to(at.line.to + 1);
          found = true;
        } else if (oneOf(ENDS, char) && afterSentenceEnd(at)) {
          found = true;
        } else if (!go()) {
          if (left > 0) return null;
          found = ended = true;
        }
      }
    }
    if (!ended) at.skipBlanks();
    if (at.pos === began) {
      if (go()) left++;
      else if (left > 0) return null;
    }
  }
  return at.pos;
}

/** Back from the blanks, brackets and quotes behind a sentence into the sentence, so that its end is found again. */
function leaveSentenceEnd(at: Walk, dir: 1 | -1): void {
  let sawEnd = false;
  while (isBlank(at.char) || oneOf(ENDS + CLOSES, at.char)) {
    const { char } = at;
    const before = new Walk(at.doc, at.pos);
    if (!before.prev() || (dir === 1 && before.line.length === 0) || sawEnd) return;
    if (oneOf(ENDS, char)) sawEnd = true;
    if (oneOf(CLOSES, char) && !oneOf(ENDS + CLOSES, before.char)) return;
    at.to(before.pos);
  }
}

/** From a `.`, `!` or `?` to just after the sentence, if that is what it ends. */
function afterSentenceEnd(at: Walk): boolean {
  const after = new Walk(at.doc, at.pos);
  do after.step(); while (oneOf(CLOSES, after.char));
  if (after.char !== '' && !isBlank(after.char)) return false;
  at.to(after.pos);
  if (at.char === '') at.step();
  return true;
}

/** `}` and `{`: over `count` paragraphs. Null when there are not that many. */
export function moveParagraph(doc: Text, from: number, dir: 1 | -1, count: number): { pos: number; inclusive: boolean } | null {
  let number = doc.lineAt(from).number;
  for (let left = count - 1; left >= 0; left--) {
    let sawText = doc.line(number).length > 0;
    for (;;) {
      number += dir;
      if (number < 1 || number > doc.lines) {
        if (left > 0) return null;
        number -= dir;
        break;
      }
      const { text } = doc.line(number);
      if (text !== '') sawText = true;
      if (sawText && parts(text)) break;
    }
  }
  const line = doc.line(number);
  if (dir === 1 && number === doc.lines && line.length > 0) return { pos: line.from + lastCharStart(line.text), inclusive: true };
  return { pos: line.from, inclusive: false };
}
