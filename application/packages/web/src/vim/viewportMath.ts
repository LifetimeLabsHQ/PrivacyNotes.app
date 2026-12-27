/**
 * Viewport motion maths in px with no DOM (spec 6.5): pane scrolls beneath
 * `inset` px sticky bars; text y starts `contentOffset` px into the pane.
 */
export type Viewport = {
  /** The pane's top edge on screen. */
  paneHeight: number;
  scrollTop: number;
  contentOffset: number;
  /** The sticky bars' height. */
  inset: number;
  /** The mode bar's height, with any space below it, over the pane's bottom. */
  bottomInset: number;
  lineHeight: number;
};

/** Text y at the top of the part the bars leave clear, and at the bottom. */
export const clearTop = (v: Viewport) => v.scrollTop - v.contentOffset + v.inset;
const clearBottom = (v: Viewport) => v.scrollTop - v.contentOffset + v.paneHeight - v.bottomInset;
/** The height of the part the bars leave clear. */
export const clearHeight = (v: Viewport) => v.paneHeight - v.inset - v.bottomInset;
/** That height in whole rows, vim's window height. */
export const clearRows = (v: Viewport) => Math.max(1, Math.floor(clearHeight(v) / v.lineHeight));
/** The pane's `scrollTop` that puts text y at the clear top. */
export const scrollTopFor = (v: Viewport, y: number) => y + v.contentOffset - v.inset;

/** A line's top and bottom in the text, px. */
export type LineBox = (line: number) => { top: number; bottom: number };
/** A line's height in rows. */
export type LineRows = (line: number) => number;
/** The first and last line in sight. */
export type LineRange = { first: number; last: number };
const oneRow: LineRows = () => 1;

export function lineAtY(y: number, box: LineBox, lineCount: number): number {
  let lo = 0;
  let hi = lineCount - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (box(mid).top <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The lines the clear part shows whole, or the one line it holds a part of,
 *  as vim counts them (up to half a row under an edge still counts). Binary
 *  search, so a 20,000-line note stays cheap. */
export function visibleLineRange(v: Viewport, box: LineBox, lineCount: number): LineRange {
  const half = v.lineHeight / 2;
  let first = lineAtY(clearTop(v) + half, box, lineCount);
  let last = Math.max(first, lineAtY(clearBottom(v) - half, box, lineCount));
  if (last > first && box(first).top < clearTop(v) - half) first++;
  if (last > first && box(last).bottom > clearBottom(v) + half) last--;
  return { first, last };
}

/** `scrolloff` in px above and below a line, in whole lines as vim counts:
 *  at most the clear part's other lines split in two, the upper share the
 *  smaller, so a large value leaves the caret on vim's middle line. */
export function scrolloffMargins(v: Viewport, scrolloff: number): { top: number; bottom: number } {
  const free = Math.max(0, clearRows(v) - 1);
  const so = Math.max(0, scrolloff);
  return { top: Math.min(so, Math.floor(free / 2)) * v.lineHeight, bottom: Math.min(so, Math.ceil(free / 2)) * v.lineHeight };
}

/** The pane's new `scrollTop` that shows the caret with `scrolloffPx` clear
 *  above and below it, or null when it already shows. */
export function scrollForCaret(v: Viewport, caretTop: number, caretBottom: number, scrolloffPx: number): number | null {
  const margin = Math.max(0, Math.min(scrolloffPx, (clearHeight(v) - (caretBottom - caretTop)) / 2));
  if (caretTop - margin < clearTop(v)) return scrollTopFor(v, caretTop - margin);
  if (caretBottom + margin > clearBottom(v)) return v.scrollTop + caretBottom + margin - clearBottom(v);
  return null;
}

/** How `centerTopLine` fills the window: past the text's end, `zz` counts empty
 *  rows (`atEnd`); a far jump shows more text above instead. */
export type Centre = { atEnd: boolean; preferAbove?: boolean };

/** How a jump to `line` shows it: null when the pane scrolls just enough, or how
 *  to put it in the middle, for one vim calls far. Upwards that is about half a
 *  window; downwards, when the lines up to it and as many below it no longer
 *  fit. `height` is the window's rows. */
export function farJump(line: number, range: LineRange, lineCount: number, height: number, scrolloff: number, rows: LineRows = oneRow): Centre | null {
  const so = Math.max(0, scrolloff);
  if (line >= range.first && line <= range.last) return null;
  if (line < range.first) {
    return range.first + so - line >= Math.max(2, Math.floor(height / 2) - 1) ? { atEnd: false } : null;
  }
  let up = line;
  let down = line;
  let used = rows(line);
  let below = 0;
  while (used <= height && up > 0 && !(up <= range.last + 1 && (below >= so || down + 1 >= lineCount))) {
    used += rows(--up);
    if (used <= height && down + 1 < lineCount) {
      const more = rows(++down);
      used += more;
      below += more;
    }
  }
  // Up to a window below the last line, an even window's spare row goes above.
  return used > height ? { atEnd: false, preferAbove: line - range.last + so <= height + 1 } : null;
}

/** The top line that leaves `line` in the middle: lines are added below and
 *  above it in turn until the window is full. */
export function centerTopLine(line: number, lineCount: number, height: number, how: Centre, rows: LineRows = oneRow): number {
  let top = line;
  let down = line;
  let used = rows(line);
  let above = 0;
  let below = 0;
  while (top > 0 && used <= height) {
    if (above < below || (how.preferAbove && above === below)) {
      const more = rows(top - 1);
      used += more;
      if (used > height) break;
      above += more;
      top--;
    } else if (down + 1 < lineCount) {
      const more = rows(++down);
      used += more;
      below += more;
    } else {
      below++;
      if (how.atEnd) used++;
    }
  }
  return top;
}

/** The top line that shows `line` at the top under `scrolloff` rows, as `zt`; in
 *  the middle where those rows and as many below do not fit. */
export function topLineFor(line: number, lineCount: number, height: number, scrolloff: number, rows: LineRows = oneRow): number {
  let top = line;
  let bottom = line + 1;
  let used = rows(line);
  let extra = 0;
  while (top > 0 && extra < scrolloff) {
    const more = rows(top - 1);
    used += more;
    if (extra + more <= scrolloff && bottom < lineCount) used += rows(bottom);
    if (used > height) return centerTopLine(line, lineCount, height, { atEnd: false }, rows);
    extra += more;
    top--;
    bottom++;
  }
  return top;
}

/** The rows `<C-f>` and `<C-b>` go: the window less the two lines vim keeps in
 *  sight, or less one or none where those are wrapped lines that would not fit. */
export function pageRows(forward: boolean, range: LineRange, lineCount: number, height: number, rows: LineRows = oneRow): number {
  const most = height - 2;
  if (forward && range.last >= lineCount - 1) return height;
  const at = (i: number) => {
    const line = forward ? range.last + 1 - i : range.first - 1 + i;
    return line < 0 || line >= lineCount ? Infinity : rows(line);
  };
  const [a, b, c, d] = [at(0), at(1), at(2), at(3)];
  if (a > most || a + b > most || b + c > most) return height;
  return b + c + d > most || a + b + c > most ? height - 1 : most;
}

/** vim's cursor correction: the caret line kept `scrolloff` rows inside the
 *  visible lines, with no margin where the text begins or ends. A large
 *  `scrolloff` leaves vim's middle line, the upper of two. */
export function keepCaretInside(line: number, range: LineRange, scrolloff: number, lastLine: number, height = range.last - range.first + 1, rows: LineRows = oneRow): number {
  const so = Math.max(0, scrolloff);
  const atEnd = range.last >= lastLine;
  const wantBelow = atEnd ? 0 : range.first > 0 ? so : Math.min(so, Math.floor(height / 2));
  const wantAbove = range.first === 0 ? 0 : atEnd ? Math.min(so, Math.floor((height - 1) / 2)) : so;
  let { first, last } = range;
  if (line >= first + wantAbove && line <= last - wantBelow) return line;
  let above = 0;
  let below = 0;
  while ((above < wantAbove || below < wantBelow) && first < last) {
    if (below < wantBelow && (below <= above || above >= wantAbove)) below += rows(last--);
    if (above < wantAbove && (above < below || below >= wantBelow)) above += rows(first++);
  }
  return Math.max(Math.min(first, last), Math.min(last, line));
}

/** `H`, `M` and `L`: `count` lines from the top or bottom edge, or the line on
 *  the middle row, then kept `scrolloff` rows inside (not for an operator,
 *  which passes 0). */
export function hmlLine(which: 'H' | 'M' | 'L', range: LineRange, scrolloff: number, count = 1, lastLine = Infinity, height = range.last - range.first + 1, rows: LineRows = oneRow): number {
  let line = which === 'L' ? range.last - count + 1 : range.first + count - 1;
  if (which === 'M') {
    let shown = 0;
    for (let n = range.first; n <= range.last; n++) shown += rows(n);
    line = range.first;
    for (let used = rows(line); line < range.last && used < Math.floor((shown + 1) / 2); used += rows(line)) line++;
  }
  return keepCaretInside(Math.min(line, lastLine), range, scrolloff, lastLine, height, rows);
}
