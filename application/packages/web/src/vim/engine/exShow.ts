import { DONE, noteJump, keepToLine, lineStart, printLines, setExMessage, show, vimOf, type ExCall, type ExResult } from './exCall';
import { placeOf } from './lineChanges';
import { listed } from './lineNotes';
import { MARK_SET_TAKES, markAs, oneJumpPerLine } from './marks';
import { desiredColumn, resolveMotion } from './motions';
import { numbered } from './promptKeys';
import { columnsOf } from './screenRows';
import { vimStateEffect } from './state';
import { placeCaret } from './undoStep';
import { hasNoLines } from './undoTree';
import type { MarkPos } from './types';
import { visualEnd } from './visualArea';

/** `:p`, `:P`, `:nu`, `:#` and `:l`. */
export function print(c: ExCall): ExResult {
  if (hasNoLines(c.view.state)) return setExMessage(c.view, 'E749: Empty buffer', true);
  printLines(c, c.first, c.last, (c.name === 'number' || c.name === '#' ? '#' : c.name === 'list' ? 'l' : '') + c.flags);
  noteJump(c);
  keepToLine(c, c.last);
  return DONE;
}

/** `:z`: a screen of lines around, below or above one. */
export function printScreen(c: ExCall): ExResult {
  const read = /^([lp#\s]*)([-+=^.]?)([-+]*)(?:(\d+).*)?$/.exec(c.args);
  const [how, kind, signs, digits] = [read?.[1] ?? '', read?.[2] ?? '', read?.[3] ?? '', read?.[4]];
  if (!read) return setExMessage(c.view, 'E144: Non-numeric argument to :z', true);
  const rows = vimOf(c).defaultRows;
  let size = digits ? Math.min(Number(digits), 2 * c.doc.lines) : Math.max(1, c.bang ? rows - 1 : 2 * Math.floor(rows / 2));
  if (digits && kind === '=') size += 2;
  const half = Math.floor((size + 1) / 2);
  const times = 1 + (signs.length > 0 && signs[0] === kind ? signs.length : 0);
  let first = c.last;
  let last: number;
  if (kind === '-') [first, last] = [c.last - size * times + 1, c.last - size * (times - 1)];
  else if (kind === '=' || kind === '.') [first, last] = [c.last - half + 1, c.last + half - 1];
  else if (kind === '^') [first, last] = [c.last - size * 2, c.last - size];
  else {
    if (kind === '+') first += size * (times - 1) + 1;
    else if (c.given === 0) first++;
    last = first + size - 1;
  }
  const caret = Math.max(1, Math.min(c.doc.lines, kind === '=' ? c.last : last));
  if (kind === '=') {
    // The line itself stands between two rules as wide as a screen of 80.
    printLines(c, Math.max(1, first), caret - 1, how);
    show(c, ['-'.repeat(79)]);
    printLines(c, caret, caret, how);
    show(c, ['-'.repeat(79)]);
    printLines(c, caret + 1, last, how);
  } else printLines(c, Math.max(1, first), last, how);
  if (caret !== c.line) placeCaret(c.view, c.doc.line(caret).from, { desiredCol: desiredColumn(c.view.state, c.head) });
  return DONE;
}

/** `:=` */
export function lineNumber(c: ExCall): ExResult {
  c.run.printed.push(String(c.given === 0 ? c.doc.lines : c.last));
  return DONE;
}

/** `:go`: the byte of that number. */
export function goToByte(c: ExCall): ExResult {
  const count = c.count ?? (c.given > 0 ? c.last : 1);
  const { head, desiredCol } = resolveMotion('go', { state: c.view.state, view: c.view, vim: vimOf(c), head: c.head, count, hasCount: true, operator: null, visual: false });
  noteJump(c);
  placeCaret(c.view, head, { desiredCol });
  return DONE;
}

/** Only lines: the caret goes there, and it is no jump. */
export function goToLine(c: ExCall): ExResult {
  keepToLine(c, c.last);
  return DONE;
}

const MARK_ORDER = "'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789\"[]^.<>";

/** The text of a line in a list, cut where the row would leave the screen; `before` are the cells in front of it. */
function shortText(c: ExCall, line: number, before: number): string {
  if (line > c.doc.lines) return '-invalid-';
  return listed(c.doc.line(line).text.replace(/^[ \t]+/, ''), columnsOf(c.view, vimOf(c).defaultColumns) - before - 1);
}

/** The line, the column and the text of a mark, as vim keeps them. */
function rowOf(c: ExCall, mark: MarkPos, before: number): [line: number, col: number, text: string] {
  const { line, col } = placeOf(c.doc, mark);
  return [line, col === Infinity ? 2 ** 31 - 1 : col, shortText(c, line, before)];
}

export function showMarks(c: ExCall): ExResult {
  const vim = vimOf(c);
  const lines: string[] = [];
  for (const name of MARK_ORDER) {
    if (c.args && !c.args.includes(name)) continue;
    const row = (line: number, col: number, text: string) => lines.push(` ${name} ${String(line).padStart(6)} ${String(col).padStart(4)} ${text}`);
    if (name === '<' || name === '>') {
      const at = vim.lastVisual && visualEnd(vim.lastVisual, name);
      if (at) row(at.line, at.col, shortText(c, at.line, 15));
      continue;
    }
    const mark = vim.marks[name];
    if (mark) row(...rowOf(c, mark, 15));
  }
  if (lines.length > 0) return show(c, ['mark line  col file/text', ...lines]);
  // There always is the mark `'`.
  return setExMessage(c.view, `E283: No marks matching "${c.args}"`, true);
}

/** `:ju` and `:changes`: how many steps each place is away, with `>` at the one the caret came back to. */
export function showPlaces(c: ExCall): ExResult {
  const vim = vimOf(c);
  const jumps = c.name === 'jumps';
  const { list, index } = jumps ? oneJumpPerLine(c.doc, vim) : { list: vim.changelist, index: vim.changeIndex };
  const lines = [jumps ? ' jump line  col file/text' : 'change line  col text'];
  list.forEach((place, i) => {
    const [line, col, text] = rowOf(c, place, jumps ? 16 : 17);
    const steps = String(Math.abs(index - i)).padStart(jumps ? 2 : 3);
    lines.push(`${i === index ? '>' : ' '} ${steps} ${String(line).padStart(5)} ${String(col).padStart(4)} ${text}`);
  });
  if (index >= list.length) lines.push('>');
  return show(c, lines);
}

const HISTORIES = [['cmd', ':'], ['search', '/?'], ['expr', '='], ['input', '@'], ['debug', '>']] as const;

/** `:his`: the lines typed at the prompt, of one kind or of all, from one number to another (`-1` is the newest). */
export function showHistory(c: ExCall): ExResult {
  const [all, kind = '', first, comma, last] = /^([a-zA-Z:=@>/?]*)\s*(-?\d+|-)?\s*(?:(,)\s*(-?\d+|-)?\s*)?/.exec(c.args) ?? [''];
  const found = HISTORIES.filter(([name, signs]) => (kind ? name.startsWith(kind.toLowerCase()) || (kind.length === 1 && signs.includes(kind)) : name === 'cmd'));
  const kinds = found.length === 0 && 'all'.startsWith(kind.toLowerCase()) ? HISTORIES : found;
  const left = kinds.length === 0 ? c.args : c.args.slice(all.length);
  if (left) return setExMessage(c.view, `E488: Trailing characters: ${left}`, true);
  if ((comma && first === undefined && last === undefined) || [first, last].some((n) => Math.abs(Number(n)) > 2 ** 31 - 1)) return setExMessage(c.view, `E1510: Value too large: ${c.args}`, true);
  for (const [name] of kinds) {
    const { ex, search, expr } = c.ctx.histories;
    const lines = numbered(name === 'cmd' ? ex : name === 'search' ? search : name === 'expr' ? expr : []);
    const place = (typed: string | undefined, none: number) => {
      const n = typed === undefined ? none : Number(typed) || 0;
      return n >= 0 ? n : lines.at(n)?.number ?? 0;
    };
    const from = place(first, 1);
    const to = place(last ?? (comma ? undefined : first), -1);
    show(c, [`      #  ${name} history`]);
    for (const { number, line } of lines) {
      if (number < from || number > to) continue;
      show(c, [`${number === lines.at(-1)!.number ? '>' : ' '}${String(number).padStart(6)}  ${name === 'search' ? line.slice(1) : line}`]);
    }
  }
  return DONE;
}

export function deleteMarks(c: ExCall): ExResult {
  const { bang, args, view } = c;
  if (!bang && !args) return setExMessage(view, 'E471: Argument required', true);
  const gone: Record<string, null> = {};
  let wrong: string | null = null;
  if (bang) {
    if (args) return setExMessage(view, 'E474: Invalid argument', true);
    // Those vim sets itself go too, and the list of changes with them; the last selection stays.
    for (const name of 'abcdefghijklmnopqrstuvwxyz[]^.') gone[name] = null;
  } else {
    for (let i = 0; i < args.length && wrong === null; i++) {
      const from = args[i]!;
      const kind = [/^[a-z]$/, /^[A-Z]$/, /^\d$/].find((re) => re.test(from));
      const isRange = !!kind && args[i + 1] === '-';
      const to = isRange ? args.charAt(i + 2) : from;
      if (kind ? !kind.test(to) || to < from : !/^["^.[\]<> ]$/.test(from)) wrong = args.slice(i);
      else for (let code = from.charCodeAt(0); code <= to.charCodeAt(0); code++) gone[String.fromCharCode(code)] = null;
      if (isRange) i += 2;
    }
  }
  const { lastVisual } = vimOf(c);
  const ends = { ...('<' in gone ? { startLine: 0 } : {}), ...('>' in gone ? { endLine: 0 } : {}) };
  view.dispatch({ effects: [vimStateEffect.of({ marks: gone, ...(bang ? { changelist: [], changeIndex: 0 } : {}), ...(lastVisual ? { lastVisual: { ...lastVisual, ...ends } } : {}) })] });
  // The marks named before the one that is none are gone all the same.
  return wrong === null ? DONE : setExMessage(view, `E475: Invalid argument: ${wrong}`, true);
}

/** `:ma` and `:k`. */
export function setMark(c: ExCall): ExResult {
  const { args, view } = c;
  if (!args) return setExMessage(view, 'E471: Argument required', true);
  // Vim counts bytes: a letter beyond the ASCII ones has more than one.
  if (args.length > 1 || args > '\x7f') return setExMessage(view, `E488: Trailing characters: ${args}`, true);
  if (!MARK_SET_TAKES.test(args)) return setExMessage(view, 'E191: Argument must be a letter or forward/backward quote', true);
  view.dispatch({ effects: vimStateEffect.of({ ...markAs(c.doc, vimOf(c), args, lineStart(c.doc, c.last)), desiredCol: null }) });
  return DONE;
}
