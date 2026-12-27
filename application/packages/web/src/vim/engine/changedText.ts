import type { Line } from '@codemirror/state';
import { followSaved, linesBroken, placeOf, type LinePlace, type SavedLines } from './lineChanges';
import { outlivesLine } from './marks';
import type { PatternMatch } from './patternMatch';
import { columnsBy, isSelected, lineFinder, wholeText, type PatternContext, type SelectedPlaces, type VimPattern } from './patterns';

/** How much text behind a line is looked at first where the text has changed. */
const NEARBY = 2000;

/**
 * The text as a running `:s` has left it, for a pattern that looks back or asks for the caret, the selection or a mark.
 * The note changes only at the end, but vim changes a line as soon as a match takes in its line break and
 * when it goes on to the next one, and puts a line in for each break at once. The marks go along.
 */
export class ChangedText {
  /** Whether the note has other text above or before the place the search goes on from. */
  private isOther = false;
  /** The line above, null for none, and what this line has before the note's text from `from` on. */
  private above: string | null = null;
  private start = '';
  private from = 0;
  /** This line so far, up to `copied` in the note, and its number there. */
  private made = '';
  private copied = 0;
  private line = 0;
  private hasPut = false;
  /** The last line something was put in on, 0 for none. */
  private lastPut = 0;
  /** How many lines there are more than in the note. */
  private more = 0;
  /** What came and went so far, and where that leaves the marks asked about and the selection. */
  private readonly saved: SavedLines[] = [];
  private readonly marks = new Map<string, LinePlace | null>();
  private selection: SelectedPlaces | null;
  /** Where the caret is: it stays until something is put in, and then stands at the start of that line. */
  private caret: number;
  private readonly isCaret = (pos: number) => pos === this.caret;
  private readonly plain: ReturnType<typeof lineFinder>;

  constructor(private readonly pattern: VimPattern, private readonly context: PatternContext) {
    this.selection = context.selection;
    this.caret = context.caret;
    this.plain = lineFinder(pattern, {
      ...context,
      isCaret: this.isCaret,
      count: (pos, unit, isCaret) => context.count(pos, unit, isCaret) + (unit === 'l' && !isCaret ? this.more : 0),
      mark: (name) => this.inNote(this.markNow(name)),
      selected: (pos) => this.hasSelected(this.placeNow(pos), () => context.count(pos, 'v') - 1),
    });
  }

  /** Goes to a line, or once more to the one that `\n\zs` led to. */
  begin({ from, number }: Line): void {
    const { doc } = this.context;
    if (this.line === number) {
      [this.start, this.from, this.isOther] = [this.made, this.copied, this.pattern.crossesLines];
      this.caret = this.from - this.start.length;
      return;
    }
    this.isOther = this.pattern.crossesLines && this.hasPut && this.line === number - 1;
    if (this.isOther) this.above = this.made + doc.sliceString(this.copied, from - 1);
    else this.above = number > 1 ? doc.line(number - 1).text : null;
    if (this.hasPut) this.lastPut = this.line;
    if (this.lastPut > 0) this.caret = this.isOther ? from - 1 - this.above!.length : doc.line(this.lastPut).from;
    [this.start, this.from, this.made, this.copied, this.line, this.hasPut] = ['', from, '', from, number, false];
  }

  /** Puts `text` in for a match that begins on a line and took so many line breaks. */
  put({ from, to }: PatternMatch, text: string, line: number, taken: number): void {
    const { doc } = this.context;
    const lines = (this.made + doc.sliceString(this.copied, from) + text).split('\n');
    const breaks = text.split('\n').length - 1;
    if (breaks > 0 || taken > 0) this.follow(linesBroken(line + this.more, breaks, taken, to <= doc.length && doc.lineAt(to).from === to));
    this.more += breaks - taken;
    if (lines.length > 1) this.above = lines.at(-2)!;
    [this.made, this.copied, this.line, this.hasPut] = [lines.at(-1)!, to, line + taken, true];
    const begins = doc.lineAt(Math.min(from, doc.length)).from;
    if (taken > 0) [this.start, this.from] = [this.made, to];
    // Behind `\n\zs` the search goes on in the line it led to, which is still as it was.
    else if (begins > this.from) [this.start, this.from] = ['', begins];
    this.caret = this.from - this.start.length;
    this.isOther ||= this.pattern.crossesLines && (taken > 0 || lines.length > 1);
  }

  private follow(saved: SavedLines[]): void {
    this.saved.push(...saved);
    for (const [name, at] of this.marks) if (at) this.marks.set(name, followSaved(saved, at, outlivesLine(name)));
    const { selection } = this;
    if (selection) this.selection = { ...selection, first: followSaved(saved, selection.first, true)!, last: followSaved(saved, selection.last, true)! };
  }

  private markNow(name: string): LinePlace | null {
    let at = this.marks.get(name);
    if (at === undefined) {
      const { doc, mark, selection } = this.context;
      const pos = mark(name);
      const place = pos === null ? null : placeOf(doc, { pos });
      // After `V` it stays behind the text of its line, whatever becomes of that.
      if (place && name === '>' && selection?.mode === 'visual-line') place.col = Infinity;
      at = place && followSaved(this.saved, place, outlivesLine(name));
      this.marks.set(name, at);
    }
    return at;
  }

  private hasSelected(at: LinePlace, column: () => number): boolean {
    return this.selection !== null && isSelected(this.selection, at, column);
  }

  /** The line and column of a place in the note, from the line the search is on. */
  private placeNow(pos: number): LinePlace {
    const { doc } = this.context;
    if (pos > doc.length) return { line: doc.lines + 1 + this.more, col: 0 };
    const { number, from } = doc.lineAt(pos);
    return { line: number + this.more, col: pos - from };
  }

  /** The other way round; for a place above that line only that it is above, and behind a line's end one between it and the next line. */
  private inNote(at: LinePlace | null): number | null {
    if (!at) return null;
    const { doc } = this.context;
    const number = at.line - this.more;
    if (number < 1) return -1;
    if (number > doc.lines) return doc.length + 1 + at.col;
    return inLine(doc.line(number), at.col);
  }

  find = (number: number, pos: number): PatternMatch | null => {
    if (!this.isOther) return this.plain(number, pos);
    const { above, start, from, more, context } = this;
    const whole = wholeText(context.doc);
    const { to } = context.doc.line(number);
    const head = above === null ? start : `${above}\n${start}`;
    const base = from - head.length;
    const here = { from: from - start.length, length: start.length + to - from };
    const near = whole.indexOf('\n', to + NEARBY) + 1 || whole.length;
    const placeNow = (at: number): LinePlace => {
      if (at < here.from) return { line: number + more - 1, col: at - base };
      return at <= to ? { line: number + more, col: at - here.from } : this.placeNow(at);
    };
    const mark = (name: string): number | null => {
      const at = this.markNow(name);
      const up = at && number + more - at.line;
      if (!at || up! < 0) return this.inNote(at);
      return up === 0 ? inLine(here, at.col) : up === 1 && above !== null ? inLine({ from: base, length: above.length }, at.col) : base - 1;
    };
    for (let end = near; ; end = whole.length) {
      const text = head + whole.slice(from, end);
      const columnAt = columnsBy((col) => {
        const lineFrom = col === 0 ? 0 : text.lastIndexOf('\n', col - 1) + 1;
        const lineTo = text.indexOf('\n', col);
        return { from: lineFrom, to: lineTo < 0 ? text.length : lineTo, text: text.slice(lineFrom, lineTo < 0 ? undefined : lineTo) };
      }, context.options.tabstop, context.fuel);
      const count = (at: number, unit: string, isCaret?: boolean) => {
        if (isCaret) return context.count(at, unit, true);
        return unit === 'l' ? placeNow(at).line : columnAt(at - base, unit);
      };
      const selected = (at: number) => this.hasSelected(placeNow(at), () => columnAt(at - base, 'v') - 1);
      const scan = this.pattern.scan(text, base, { ...context, isCaret: this.isCaret, count, mark, selected });
      const match = scan.find(pos - base, to - base);
      if (!scan.sawEnd || end === whole.length) return match;
    }
  };
}

/** A column in a line. One behind the line's end lies before the next line, and an endless one at the end. */
const inLine = ({ from, length }: { from: number; length: number }, col: number): number => from + (col === Infinity ? length : col > length ? length + 0.5 : col);
