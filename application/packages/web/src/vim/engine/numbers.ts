import type { EditorView } from '@codemirror/view';
import type { VimOptions } from './types';
import type { VimEngineState } from './state';
import { hasNrFormat } from './options';
import { isBlankChar } from './unicode';
import { changeNothing, commitChange, placeCaret } from './undoStep';

const DIGIT = /^\d$/;
const HEX = /^[\da-f]$/i;
const LETTER = /^[a-z]$/i;
/** Vim counts in 64 bits. */
const MOST = (1n << 64n) - 1n;

/** The start of a number like `0x1f` or `0b101` with `at` behind its first character, or null. */
function insidePrefixed(text: string, at: number, digits: RegExp, letter: string, first: RegExp): number | null {
  let i = at;
  while (i > 0 && digits.test(text[i] ?? '')) i--;
  return i > 0 && text[i]?.toLowerCase() === letter && text[i - 1] === '0' && first.test(text[i + 1] ?? '') ? i - 1 : null;
}

/** Where the number at `at` or the next one begins, without its sign. `selected`: nothing before `at` counts. */
function numberStart(text: string, at: number, options: VimOptions, selected: boolean): number | null {
  if (!selected) {
    const inside = (hasNrFormat(options, 'hex') ? insidePrefixed(text, at, HEX, 'x', HEX) : null)
      ?? (hasNrFormat(options, 'bin') ? insidePrefixed(text, at, DIGIT, 'b', /^[01]$/) : null);
    if (inside !== null) return inside;
  }
  const isLetter = (i: number) => hasNrFormat(options, 'alpha') && LETTER.test(text[i] ?? '');
  let i = at;
  while (i < text.length && !DIGIT.test(text[i]!) && !isLetter(i)) i++;
  if (i === text.length) return null;
  if (!selected && !isLetter(i)) while (i > 0 && DIGIT.test(text[i - 1]!)) i--;
  return i;
}

/** `<C-a>` and `<C-x>`: what goes in the place of the number at `at` or after it when `by` is added, or null when there is none. */
export function addToNumber(text: string, at: number, by: number, options: VimOptions, selected = false): { from: number; to: number; insert: string } | null {
  const from = numberStart(text, at, options, selected);
  if (from === null) return null;
  if (LETTER.test(text[from]!)) {
    const a = text[from]! <= 'Z' ? 65 : 97;
    const letter = Math.max(0, Math.min(25, text.charCodeAt(from) - a + by));
    return { from, to: from + 1, insert: String.fromCharCode(a + letter) };
  }

  const rest = text.slice(from);
  const prefix = (hasNrFormat(options, 'hex') && /^0x(?=[\da-f])/i.exec(rest)?.[0]) || (hasNrFormat(options, 'bin') && /^0b(?=[01])/i.exec(rest)?.[0]) || '';
  const isHex = /x/i.test(prefix);
  const digits = (prefix === '' ? /^\d+/ : isHex ? /^[\da-f]+/i : /^[01]+/).exec(rest.slice(prefix.length))![0];
  const isOctal = prefix === '' && hasNrFormat(options, 'octal') && /^0[0-7]+$/.test(digits);
  const to = from + prefix.length + digits.length;
  const old = BigInt(prefix ? prefix.toLowerCase() + digits : isOctal ? `0o${digits}` : digits);
  // One too big to count with becomes the biggest there is.
  const add = old > MOST ? 0n : BigInt(by);
  const start = old > MOST ? MOST : old;

  if (prefix || isOctal) {
    const base = isHex ? 16 : isOctal ? 8 : 2;
    let out = BigInt.asUintN(64, start + add).toString(base);
    if (/[A-Z]/.test((prefix + digits).replace(/[^a-z]/gi, '').slice(-1))) out = out.toUpperCase();
    const width = isOctal ? digits.length - 1 : digits.length;
    return { from, to, insert: (isOctal ? '0' : prefix) + out.padStart(width, '0') };
  }

  const signed = text[from - 1] === '-' && from > (selected ? at : 0);
  const unsigned = hasNrFormat(options, 'unsigned') || (signed && hasNrFormat(options, 'blank') && from >= 2 && !isBlankChar(text[from - 2]!));
  const wasNegative = signed && !unsigned;
  const sum = (wasNegative ? -start : start) + add;
  let negative = sum < 0n;
  let size = negative ? -sum : sum;
  if (unsigned && (negative || size > MOST)) [negative, size] = [false, by < 0 ? 0n : MOST];
  // Past the biggest one vim comes back with the other sign.
  else if (size > MOST) [negative, size] = [!negative, 2n * MOST + 1n - size];
  const zeros = digits[0] === '0' && !hasNrFormat(options, 'octal') ? digits.length : 0;
  const out = size.toString().padStart(zeros, '0');
  // In a selection the sign stays as it is while the number keeps it.
  if (selected && wasNegative && negative) return { from, to, insert: out };
  return { from: wasNegative ? from - 1 : from, to, insert: (negative ? '-' : '') + out };
}

/** `<C-a>` and `<C-x>` in normal mode. False when the line has no number at the caret or after it; on an empty one that is no failure. */
export function executeAddSubtract(view: EditorView, vim: VimEngineState, by: number): boolean {
  const { doc, selection } = view.state;
  const { head } = selection.main;
  const line = doc.lineAt(head);
  const found = head === line.to ? null : addToNumber(line.text, head - line.from, by, vim.options);
  if (!found) {
    changeNothing(view, 'ctrl-a', line.number, line.number);
    return line.length === 0;
  }
  const from = line.from + found.from;
  commitChange(view, by >= 0 ? 'ctrl-a' : 'ctrl-x', { changes: { from, to: line.from + found.to, insert: found.insert } });
  const last = from + found.insert.length - 1;
  placeCaret(view, last, { marks: { '[': { pos: from }, ']': { pos: last }, '.': { pos: line.from } } });
  return true;
}
