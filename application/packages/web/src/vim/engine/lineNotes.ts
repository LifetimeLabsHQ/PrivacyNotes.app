import type { Text } from '@codemirror/state';
import type { VimMessage } from './types';
import { charDisplayWidth, charEndAt, isMark, isPrintable } from './unicode';

const note = (text: string) => ({ text, isError: false, timestamp: Date.now() });

/** A backslash that names none of the last patterns, as `\/`, `\?` and `\&` do. */
export const NO_SUCH_PATTERN = /^\\(?![/?&])/;
export const NO_LETTERS = "E146: Regular expressions can't be delimited by letters";
export const NO_PATTERN = 'E35: No previous regular expression';
export const NO_SUBSTITUTE = 'E33: No previous substitute regular expression';

/** An error, with what was typed in it as vim writes it. */
export const errorNote = (text: string) => ({ text: text.split('\n').map((line) => listed(line)).join('\n'), isError: true, timestamp: Date.now() });

/** A character as vim writes it in a message or a list: `^X`, `<200b>` for one that has no picture, and a mark alone on a blank. */
export function visible(ch: string): string {
  const code = ch.codePointAt(0)!;
  if (code < 0x20 || code === 0x7f) return `^${String.fromCharCode(code ^ 0x40)}`;
  if (code < 0x7f) return ch;
  return isMark(code) ? ` ${ch}` : isPrintable(code) ? ch : `<${code.toString(16)}>`;
}

/** As much of a text as `room` cells hold, written so. */
export function listed(text: string, room = Infinity, write = visible): string {
  let out = '';
  for (let at = 0, end = 0; at < text.length; at = end) {
    end = charEndAt(text, at);
    const ch = text.slice(at, end);
    const shown = write(ch);
    room -= shown === ch ? charDisplayWidth(ch, 0, 1) : shown.length;
    if (room < 0) break;
    out += shown;
  }
  return out;
}

/** A line as vim prints it: control characters by their names, and a tab as blanks up to its stop (`^I` without tab stops). */
export function spelled(text: string, tabstop: number): string {
  let out = '';
  let col = 0;
  for (let at = 0, end; at < text.length; at = end) {
    end = charEndAt(text, at);
    const ch = text.slice(at, end);
    const width = charDisplayWidth(ch, col, tabstop || 1);
    const code = ch.charCodeAt(0);
    if (ch === '\t' && tabstop > 0) out += ' '.repeat(width);
    else if (ch.length === 1 && (code < 0x20 || code === 0x7f)) out += `^${String.fromCharCode(code ^ 0x40)}`;
    else out += ch.length === 1 && code >= 0x80 && code <= 0x9f ? `<${code.toString(16)}>` : ch;
    col += width;
  }
  return out;
}

/** Why a search found nothing: without 'wrapscan' it may only have come to the end. */
export function notFound(pattern: string, direction: 1 | -1, wraps: boolean): string {
  if (wraps) return `E486: Pattern not found: ${pattern}`;
  return `${direction === 1 ? 'E385: Search hit BOTTOM' : 'E384: Search hit TOP'} without match for: ${pattern}`;
}

/** Such an error with the pattern as it was typed: one from a `:sm` or `:sno` is kept with `\m` or `\M` before it. */
export function asTyped(error: string, registers: { readonly searchPattern: string; get(name: string): { text: string } | null }): string {
  const { searchPattern } = registers;
  return searchPattern ? error.replace(searchPattern, () => registers.get('/')?.text ?? searchPattern) : error;
}

/** Tells that a search went round. */
export const wrapNote = (direction: 1 | -1) => note(direction === 1 ? 'search hit BOTTOM, continuing at TOP' : 'search hit TOP, continuing at BOTTOM');

/** Tells of lines that came or went, or of nothing. */
const isSize = (said: VimMessage | null) => said === null || /^\d+ (?:more|fewer) lines$/.test(said.text);

/** Whether a note still stands after what followed: of those vim keeps, lines that came or went do not take the place. */
export const staysAfter = (said: VimMessage | null, now: VimMessage | null): boolean =>
  said !== null && /^(?:search hit [BT]|--No lines|\d+ (?:lines [<>]ed|substitutions on) |[^;]*; (?:before|after) #)/.test(said.text) && isSize(now);

/** What stands behind an operator that went over a command line: what that `said`, unless the operator has more to tell. The mode of an insertion is written over lines that went. */
export const standsBehind = (said: VimMessage | null, now: VimMessage | null, inserting: boolean): VimMessage | null => {
  if (inserting && said && (isPassed(said) || said.text.endsWith(' fewer lines'))) return null;
  return now === null || staysAfter(said, now) ? said : now;
};

/** What is said in a `:g`: of its size it tells at the end, all lines together, and nothing takes down what stands there. */
export const inGlobal = (now: VimMessage | null) => (isSize(now) || /^\d+ lines moved$/.test(now!.text) ? {} : { message: now });

/** Shows a note, or leaves what is there. */
export const saying = (said: VimMessage | null) => (said ? { message: said } : {});

/** What vim says of the lines a command was over: only from the third on, as with its option 'report' at 2. */
export const linesNote = (count: number, what: string, before = '') => (count > 2 ? note(`${before}${count} ${what}`) : null);

/** The same for lines that came or went. */
export const sizeNote = (before: Pick<Text, 'lines'>, after: Text) =>
  linesNote(Math.abs(after.lines - before.lines), after.lines > before.lines ? 'more lines' : 'fewer lines');

/** What a command says that took lines away or added some. Too few to speak of, and it only takes down what stood there. */
export const saysSize = (before: Text, after: Text) => (before.lines === after.lines ? {} : { message: sizeNote(before, after) });

/** The substitutions of a `:g`, also those of a `:norm` in it, told of at its end. One that is a join leaves the caret where it is. */
export const globalSubs = { count: 0, lines: 0, moved: false };

/** On one line only a command just typed tells of them. */
export const substitutedMessage = (count: number, lines: number, typed = true) =>
  (count > 2 && (typed || lines > 1) ? `${count} substitutions on ${lines} line${lines === 1 ? '' : 's'}` : null);

const NO_LINES = '--No lines in buffer--';
export const noLinesNote = () => note(NO_LINES);

/** Whether a note goes as soon as anything else is said: Vim shows this one only when the command line is done. */
export const isPassed = (said: VimMessage) => said.text === NO_LINES;

/** About a yank: the register when it was named, and nothing for the black hole. */
export const yankNote = (count: number, register: string | null, block = false) =>
  linesNote(register === '_' ? 0 : count, `lines yanked${register === null ? '' : ` into "${register}`}`, block ? 'block of ' : '');
