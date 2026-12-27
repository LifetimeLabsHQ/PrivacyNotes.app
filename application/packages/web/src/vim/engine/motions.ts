import type { EditorState, Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { FindCharState, MotionResult, OperatorRange, PendingState, VimHostCallbacks } from './types';
import { vimStateField, type VimEngineState } from './state';
import {
  charAt,
  charEndAt,
  colFromDisplayCol,
  displayColOf,
  lastCharStart,
  nextCharPos,
  prevCharPos,
} from './unicode';
import { columnsOf, moveByRows, placeInRow, rowAt } from './screenRows';
import { getViewportMetrics } from './viewport';
import { crossesLines } from './options';
import { firstNonBlankInText, lastNonBlankInText } from './wordMotions';
import { matchPair } from './pairs';
import { Walk, bordersSection, moveParagraph, moveSentence, moveWords } from './textWalk';

export { firstNonBlankInText };

const utf8 = new TextEncoder();

export interface MotionContext {
  state: EditorState;
  view: EditorView;
  vim: VimEngineState;
  head: number;
  count: number;
  hasCount: boolean;
  operator: string | null;
  visual: boolean;
  callbacks?: VimHostCallbacks;
}

const fail = (head: number): MotionResult => ({ head, inclusive: false, linewise: false, desiredCol: null, failed: true, isJump: false });

function ok(head: number, opts?: Partial<Omit<MotionResult, 'head'>>): MotionResult {
  return { head, inclusive: false, linewise: false, desiredCol: null, failed: false, isJump: false, ...opts };
}

/** The display column of the caret at `head`: on a tab its last cell, but its first where text is typed or a selection ends. */
export function wantedCol(state: EditorState, head: number): number {
  const { mode, visual, options } = state.field(vimStateField);
  const { from, text } = state.doc.lineAt(head);
  const onEnd = text[head - from] === '\t' && mode !== 'insert' && mode !== 'replace' && (!visual || head > visual.anchor);
  return displayColOf(text, head - from + (onEnd ? 1 : 0), options.tabstop) - (onEnd ? 1 : 0);
}

/** The same when it is taken while a prompt is open, where a tab counts from its first cell. */
export function columnAtPrompt(state: EditorState, head: number): number {
  const { from, text } = state.doc.lineAt(head);
  return displayColOf(text, head - from, state.field(vimStateField).options.tabstop);
}

export const desiredColumn = (state: EditorState, head: number) => state.field(vimStateField).desiredCol ?? wantedCol(state, head);

/**
 * A move by lines from `head` to line `lineNumber`: vim aims for the display
 * column the last sideways move left (`desiredCol`), over shorter lines too.
 * `pastEnd` lets the caret stand after the last character, as insert mode does.
 */
export function sameColumn(state: EditorState, head: number, lineNumber: number, pastEnd = false, desiredCol = desiredColumn(state, head)): { head: number; desiredCol: number } {
  const vim = state.field(vimStateField);
  const to = state.doc.line(lineNumber);
  const end = pastEnd ? to.length : lastCharStart(to.text);
  const col = desiredCol === Number.POSITIVE_INFINITY ? end : colFromDisplayCol(to.text, desiredCol, vim.options.tabstop, !pastEnd);
  return { head: to.from + col, desiredCol };
}

/** The column a move to another line keeps, or null with 'startofline'. */
export function keptCol(state: EditorState, head = state.selection.main.head): number | null {
  const { options } = state.field(vimStateField);
  return options.startofline ? null : desiredColumn(state, head);
}

/** Where such a move lands on line `lineNumber`: in the column kept, else on the first character that is no blank. */
export function lineCaret(state: EditorState, lineNumber: number, kept: number | null, pastEnd = false): number {
  const { from, text } = state.doc.line(Math.max(1, Math.min(state.doc.lines, lineNumber)));
  if (kept === null) return from + firstNonBlankInText(text);
  if (kept === Number.POSITIVE_INFINITY) return from + (pastEnd ? text.length : lastCharStart(text));
  return from + colFromDisplayCol(text, kept, state.field(vimStateField).options.tabstop, !pastEnd);
}

/** Find-char motion (`f`, `F`, `t`, `T`, `;`, `,`). An accent put on a letter as a character of its own does not count, unless it was typed too. */
export function resolveFindCharMotion(
  doc: Text,
  head: number,
  find: FindCharState,
  count: number,
  isRepeat: boolean,
): MotionResult {
  const line = doc.lineAt(head);
  const text = line.text;
  let rel = head - line.from;
  const forward = find.kind === 'f' || find.kind === 't';
  const till = find.kind === 't' || find.kind === 'T';

  if (isRepeat && till) {
    if (forward) {
      const nextRel = nextCharPos(text, rel);
      if (nextRel < text.length && charAt(text, nextRel).startsWith(find.char)) {
        rel = nextRel;
      }
    } else if (rel > 0) {
      const prevRel = prevCharPos(text, rel);
      if (charAt(text, prevRel).startsWith(find.char)) {
        rel = prevRel;
      }
    }
  }

  let matchRel = -1;
  let remaining = count;

  if (forward) {
    let cur = nextCharPos(text, rel);
    while (cur < text.length) {
      if (charAt(text, cur).startsWith(find.char)) {
        remaining--;
        if (remaining === 0) {
          matchRel = cur;
          break;
        }
      }
      cur = nextCharPos(text, cur);
    }
  } else {
    let cur = rel;
    while (cur > 0) {
      cur = prevCharPos(text, cur);
      if (charAt(text, cur).startsWith(find.char)) {
        remaining--;
        if (remaining === 0) {
          matchRel = cur;
          break;
        }
      }
    }
  }

  if (matchRel === -1) return fail(head);

  let targetRel = matchRel;
  if (till) {
    targetRel = forward ? prevCharPos(text, matchRel) : nextCharPos(text, matchRel);
  }
  return ok(line.from + targetRel, {
    inclusive: forward,
    linewise: false,
    desiredCol: null,
  });
}

/** Resolve any standard Vim motion key. */
export function resolveMotion(key: string, ctx: MotionContext): MotionResult {
  const doc = ctx.state.doc;
  const head = Math.max(0, Math.min(ctx.head, doc.length));
  const line = doc.lineAt(head);
  const tabstop = ctx.vim.options.tabstop;
  const count = Math.max(1, ctx.count);
  // A selection's end may stand behind the last character, and so may the caret after i_CTRL-O.
  const free = ctx.visual || !!ctx.vim.insertSession?.oneShotNormal;

  const toLine = (n: number): MotionResult => {
    const kept = keptCol(ctx.state, head);
    return ok(lineCaret(ctx.state, n, kept, free), { linewise: true, isJump: true, desiredCol: kept });
  };

  switch (key) {
    case 'h':
    case '<Left>':
    case '<BS>': {
      const at = new Walk(doc, head);
      let exact = false;
      for (let left = count; left > 0; left--) {
        if (!at.atLineStart) at.stepBack();
        else if (crossesLines(ctx.vim.options, key) && at.line.number > 1) {
          // From a line's start on to the character before the break; an operator that deletes stops behind it.
          at.stepBack();
          if (at.atLineStart) continue;
          if (ctx.operator === 'd' || ctx.operator === 'c') exact = true;
          else if (!free) at.stepBack();
        } else break;
      }
      return at.pos === head && !ctx.operator ? fail(head) : ok(at.pos, { exact });
    }

    case 'l':
    case '<Right>':
    case ' ': {
      const at = new Walk(doc, head);
      const atEnd = () => at.char === '' || (!ctx.visual && at.pos === at.line.from + lastCharStart(at.line.text));
      let inclusive = false;
      for (let left = count; left > 0; left--) {
        if (!atEnd()) at.step();
        else if (crossesLines(ctx.vim.options, key) && at.line.number < doc.lines) {
          // For an operator the line's last character comes first, then the break.
          const takesLast: boolean = ctx.operator !== null && !inclusive && at.char !== '';
          if (!takesLast) at.to(at.line.to + 1);
          inclusive = takesLast;
        } else {
          if (ctx.operator) inclusive = at.line.length > 0;
          else if (at.pos === head) return fail(head);
          break;
        }
      }
      return ok(at.pos, { inclusive });
    }

    case 'j':
    case '<Down>':
    case '<C-n>': {
      const targetLineNum = Math.min(doc.lines, line.number + count);
      if (targetLineNum === line.number) return fail(head);
      const to = sameColumn(ctx.state, head, targetLineNum, free);
      return ok(to.head, { linewise: true, desiredCol: to.desiredCol });
    }

    case 'k':
    case '<Up>':
    case '<C-p>': {
      const targetLineNum = Math.max(1, line.number - count);
      if (targetLineNum === line.number) return fail(head);
      const to = sameColumn(ctx.state, head, targetLineNum, free);
      return ok(to.head, { linewise: true, desiredCol: to.desiredCol });
    }

    case 'gj':
    case 'gk': {
      const wanted = desiredColumn(ctx.state, head);
      return ok(head, { ...moveByRows(ctx.state, ctx.view, head, key === 'gj', count, wanted, free), inclusive: wanted === Number.POSITIVE_INFINITY });
    }

    case 'g0':
      return ok(rowAt(ctx.state, ctx.view, head).from);

    case '0':
    case '<Home>': {
      // On a tab `0` wants the column of its end, as the caret is shown there.
      return ok(line.from, { inclusive: false, desiredCol: key === '<Home>' ? 0 : null });
    }

    case '^':
    case 'g^': {
      const start = key === 'g^' ? rowAt(ctx.state, ctx.view, head).from : line.from;
      const text = line.text.slice(start - line.from);
      return ok(start + firstNonBlankInText(text), { inclusive: false });
    }

    case 'g$':
      // Alone it keeps the column it comes to, and goes behind the text only where its row has a cell left.
      if (count === 1) {
        const row = rowAt(ctx.state, ctx.view, head);
        const [from, to] = [row.from, row.to].map((pos) => displayColOf(line.text, pos - line.from, tabstop)) as [number, number];
        return ok(placeInRow(ctx.state, row, Number.POSITIVE_INFINITY, free && (head === line.to || to - from < columnsOf(ctx.view, ctx.vim.defaultColumns))), { inclusive: true });
      }
      return ok(head, { ...moveByRows(ctx.state, ctx.view, head, true, count - 1, Number.POSITIVE_INFINITY, free), inclusive: true });

    case '$':
    case '<End>': {
      // Too far down they fail, but `j` and `k` keep to the end from then on.
      if (count > 1 && line.number === doc.lines) return { ...fail(head), desiredCol: Number.POSITIVE_INFINITY };
      const targetLine = doc.line(Math.min(doc.lines, line.number + count - 1));
      const targetPos = free ? targetLine.to : targetLine.from + lastCharStart(targetLine.text);
      return ok(targetPos, { inclusive: true, desiredCol: Number.POSITIVE_INFINITY });
    }

    case 'g_': {
      if (count > 1 && line.number === doc.lines) return { ...fail(head), desiredCol: Number.POSITIVE_INFINITY };
      const targetLine = doc.line(Math.min(doc.lines, line.number + count - 1));
      return ok(targetLine.from + lastNonBlankInText(targetLine.text), { inclusive: true, byEnd: true });
    }

    case '|': {
      const targetVcol = Math.max(0, count - 1);
      return ok(line.from + colFromDisplayCol(line.text, targetVcol, tabstop, !free), {
        inclusive: false,
        desiredCol: targetVcol,
      });
    }

    case 'gm': {
      const half = Math.floor(columnsOf(ctx.view, ctx.vim.defaultColumns) / 2);
      return ok(placeInRow(ctx.state, rowAt(ctx.state, ctx.view, head), half, free), { inclusive: false });
    }

    case 'gM': {
      const share = ctx.hasCount && count <= 100 ? count / 100 : 1 / 2;
      const col = Math.floor(displayColOf(line.text, line.length, tabstop) * share);
      return ok(line.from + colFromDisplayCol(line.text, col, tabstop, !free));
    }

    case '+':
    case '<CR>': {
      if (line.number >= doc.lines) return fail(head);
      const targetLine = doc.line(Math.min(doc.lines, line.number + count));
      return ok(targetLine.from + firstNonBlankInText(targetLine.text), { linewise: true });
    }

    case '-': {
      if (line.number <= 1) return fail(head);
      const targetLine = doc.line(Math.max(1, line.number - count));
      return ok(targetLine.from + firstNonBlankInText(targetLine.text), { linewise: true });
    }

    case '_': {
      if (count > 1 && line.number >= doc.lines) return fail(head);
      const targetLine = doc.line(Math.min(doc.lines, line.number + count - 1));
      // For a yank it keeps to its column.
      if (ctx.operator === 'y') return ok(sameColumn(ctx.state, head, targetLine.number).head, { linewise: true });
      return ok(targetLine.from + firstNonBlankInText(targetLine.text), { linewise: true });
    }

    case 'go': {
      // Byte `count` of the text, a line break being one.
      let left = Math.max(0, count - 1);
      for (let n = 1; ; n++) {
        const { from, text } = doc.line(n);
        let at = 0;
        while (at < text.length && left > 0) {
          const next = nextCharPos(text, at);
          left -= utf8.encode(text.slice(at, next)).length;
          if (left < 0) break;
          at = next;
        }
        if (at < text.length || left <= 0 || n === doc.lines) {
          // Past the end `j` and `k` keep to the end from then on, as after `$`.
          return ok(from + (free ? at : Math.min(at, lastCharStart(text))), { isJump: true, desiredCol: left > 0 ? Number.POSITIVE_INFINITY : null });
        }
        left--;
      }
    }

    case 'gg':
    case '<C-Home>': {
      return toLine(ctx.hasCount ? count : 1);
    }

    case 'G': {
      return toLine(ctx.hasCount ? count : doc.lines);
    }

    // Vim 9.2 `:help <C-End>`: line [count], default the last, on its last
    // character. Unlike `$` it keeps that column for `j` and `k`, not the
    // line's end. In visual mode the caret goes just past that character, as
    // `$` puts it there, and the column is kept the same way: a block stays a
    // rectangle up to that column and does not reach every line's end.
    case '<C-End>': {
      const targetLine = doc.line(ctx.hasCount ? Math.max(1, Math.min(doc.lines, count)) : doc.lines);
      if (ctx.visual) return ok(targetLine.to, { inclusive: true, isJump: true });
      return ok(targetLine.from + lastCharStart(targetLine.text), { inclusive: true, isJump: true });
    }

    case 'w':
    case 'W':
    case 'e':
    case 'E':
    case 'b':
    case 'B':
    case 'ge':
    case 'gE': {
      const { pos, inclusive, failed } = moveWords(doc, head, key, count, ctx.operator, ctx.visual);
      return ok(pos, { inclusive, failed });
    }

    case '%': {
      if (ctx.hasCount) {
        if (count > 100) return fail(head);
        return toLine(Math.floor((count * doc.lines + 99) / 100));
      }
      const matched = matchPair(doc, head);
      return matched ? ok(matched.at, { inclusive: !matched.linewise, linewise: matched.linewise, isJump: true }) : fail(head);
    }

    case '}':
    case '{': {
      const to = moveParagraph(doc, head, key === '}' ? 1 : -1, count);
      return to ? ok(to.pos, { inclusive: to.inclusive, isJump: true }) : fail(head);
    }

    case ')':
    case '(': {
      const to = moveSentence(doc, head, key === ')' ? 1 : -1, count);
      if (to === null) return fail(head);
      // The text's end is its last character, but for a selection.
      const { from, text, length } = doc.lineAt(to);
      const atEnd = !ctx.visual && to > from && to === from + length;
      return ok(atEnd ? from + lastCharStart(text) : to, { inclusive: atEnd, isJump: true });
    }

    case 'H':
    case 'M':
    case 'L': {
      const shown = ctx.callbacks?.viewport?.windowLine?.(ctx.view, key, count, ctx.operator !== null);
      if (typeof shown === 'number') return toLine(shown + 1);
      // Nothing is drawn: as in a window of the usual size.
      const { topLine, bottomLine } = getViewportMetrics(ctx.view, ctx.vim);
      if (key === 'M') return toLine(Math.floor((topLine + bottomLine) / 2));
      return toLine(key === 'H' ? Math.min(bottomLine, topLine + count - 1) : Math.max(topLine, bottomLine - count + 1));
    }

    case ']]':
    case '[[':
    case ']m':
    case '[m':
    case '][':
    case '[]': {
      // To a heading, or in a note without any to a line with a brace. Behind the last one `]]` goes to
      // the text's end, and `]m` nowhere.
      const dir = key[0] === ']' ? 1 : -1;
      const ends = key === '][' || key === '[]';
      const method = key[1] === 'm';
      const headings = ends ? null : ctx.callbacks?.headingLines?.(doc);
      // On its way forward an operator stops below a `}` too.
      const braces = ends ? '}' : ctx.operator && key === ']]' ? '{}' : '{';
      let at = line.number;
      for (let left = count; left > 0; left--) {
        let next = at;
        do next += dir; while (next >= 1 && next <= doc.lines && !(headings ? headings.has(next) : bordersSection(doc.line(next).text, braces)));
        if (next >= 1 && next <= doc.lines) {
          at = next;
          continue;
        }
        if (method ? at === line.number : left > 1) return fail(head);
        if (!method) at = next - dir;
        break;
      }
      const target = doc.line(at);
      if (!ctx.operator) return ok(target.from + firstNonBlankInText(target.text), { isJump: true });
      const below = !headings && braces === '{}' && target.text[0] === '}';
      const stop = below && at < doc.lines ? doc.line(at + 1) : target;
      const inclusive = key === ']]' && stop.number === doc.lines && stop.length > 0 && !(below && stop === target);
      return ok(inclusive ? stop.from + lastCharStart(stop.text) : stop.from, { inclusive, isJump: true });
    }

    default:
      return fail(head);
  }
}

/** Whether `pos` stands in its line's indent (vim's `inindent`). */
export function inIndent(doc: Text, pos: number): boolean {
  const line = doc.lineAt(pos);
  return pos - line.from <= /^[ \t]*/.exec(line.text)![0].length;
}

/**
 * What an operator takes from `head` with this motion. `force` is the `v` or `V` typed between them,
 * which makes it go by characters or by lines (`:help o_v`).
 */
export function motionToRange(doc: Text, head: number, result: MotionResult, { toNumbered, force }: { toNumbered: boolean; force: PendingState['force'] }): OperatorRange {
  const { isJump } = result;
  const startHead = result.start ?? head;
  const linewise = force === 'V' || (result.linewise && force !== 'v');
  const inclusive = force === 'v' ? !result.linewise && !result.inclusive : result.inclusive;

  const lo = Math.min(startHead, result.head);
  let hi = Math.max(startHead, result.head);
  // An inclusive motion takes the line it ends on, an empty one too, and so does one that goes back over a line's start.
  const more = { start: lo, end: hi, inclusive, isJump, toNumbered, exact: force === 'v', ...(inclusive || result.exact ? { endLine: doc.lineAt(hi).number } : {}) };
  if (linewise) {
    return { from: doc.lineAt(lo).from, to: doc.lineAt(hi).to, linewise: true, ...more };
  }

  if (inclusive && hi <= doc.length) {
    const hiLine = doc.lineAt(hi);
    if (hi < hiLine.to) {
      hi = hiLine.from + charEndAt(hiLine.text, hi - hiLine.from);
    }
  }

  // An exclusive motion to the start of a line stops at the end of the one before,
  // and takes whole lines when it began in the indent (`:help exclusive-linewise`).
  if (!inclusive && !result.exact) {
    const hiLine = doc.lineAt(hi);
    if (hi === hiLine.from && hiLine.number > doc.lineAt(lo).number) {
      const prevLine = doc.line(hiLine.number - 1);
      if (inIndent(doc, lo)) return { from: doc.lineAt(lo).from, to: prevLine.to, linewise: true, ...more, madeLines: true };
      return { from: lo, to: prevLine.to, linewise: false, endLine: prevLine.number, ...more };
    }
  }

  const starts = (pos: number) => doc.lineAt(pos).from === pos;
  return { from: lo, to: hi, linewise: false, ...more, storedAsLines: !!result.exact && !force && hi > lo && starts(lo) && starts(hi) };
}
