import type { Text } from '@codemirror/state';
import type { VimEngineState } from './state';
import { compilePattern, outsideNote, patternContext, type PatternMatch } from './patterns';
import { expandReplacement } from './replacement';
import { bigWordAt, fileNameAt, wordUnderOrAfterCursor } from './search';
import { cased, charDisplayWidth, charEndAt, displayColOf, foldOf, inCase } from './unicode';

/** What an expression can ask about the note and the editor. */
export interface ExpressionScope {
  doc: Text;
  head: number;
  /** The caret's line where a `:s` has put in or taken out others above it. */
  line?: number;
  vim: VimEngineState;
  mark: (name: string) => number | null;
  register: (name: string) => string | null;
  option: (name: string) => string | number | boolean | undefined;
  /** What `:s` found, for `\\=`: all of it at 0, then its groups. */
  submatch?: (index: number) => string;
  /** How deep in brackets and arguments this is worked out. */
  depth?: number;
}

/** A string as its characters; a key such as `"\<Esc>"` stands in it by its name. */
export type Characters = readonly string[];
/** A float is a `number`, as in vim apart from the whole ones. */
export type Value = bigint | number | Characters;

export const LARGEST = 2n ** 63n - 1n;
export const whole = (n: bigint) => BigInt.asIntN(64, n);
export const isText = (v: Value): v is Characters => typeof v === 'object';

/** More than any note holds. A text of a hundred times that ends the tab, not only the command. */
const MOST_TEXT = 5_000_000;
/** The widest and longest that `printf()` prints one value. */
const MOST_WIDE = 1_048_576;

/** Refuses a text of so many characters before it is made. Vim also says how many bytes it is short of. */
export function withRoom(size: number, bytes?: number): void {
  if (size > MOST_TEXT) throw new Error(`E342: Out of memory!${bytes === undefined ? '' : `  (allocating ${bytes + 1} bytes)`}`);
}

/** Which of two texts comes first, by the numbers of their characters. Below 0 it is `a`. */
export function orderOf(a: Characters, b: Characters, folds: boolean): number {
  const [left, right] = [a, b].map((v) => v.join('')) as [string, string];
  for (let i = 0; i < left.length && i < right.length; ) {
    const [x, y] = [left.codePointAt(i)!, right.codePointAt(i)!];
    const by = folds ? foldOf(x) - foldOf(y) : x - y;
    if (by !== 0) return by;
    i += x > 0xffff ? 2 : 1;
  }
  return left.length - right.length;
}

/** `n` with `digits` behind the point, or with a power of ten. Halves go to the even digit, as in C. */
function rounded(n: number, digits: number, power: boolean): string {
  const print = (places: number) => {
    if (power) return n.toExponential(places);
    return Math.abs(n) >= 1e21 ? `${BigInt(n)}${places > 0 ? `.${'0'.repeat(places)}` : ''}` : n.toFixed(places);
  };
  const [long = '', size = ''] = print(Math.min(100, digits + 30)).split('e');
  const at = long.indexOf('.') + 1 + digits;
  const kept = long.slice(0, digits === 0 ? at - 1 : at);
  if (digits > 70 || !/^50*$/.test(long.slice(at)) || !/[02468]$/.test(kept)) return print(digits);
  return power ? `${kept}e${size}` : kept;
}

/** `%g` as vim prints it: always with a digit behind the point, or as many as asked for. */
function floatText(n: number, precision?: number): string {
  if (!Number.isFinite(n)) return Number.isNaN(n) ? 'nan' : n > 0 ? 'inf' : '-inf';
  const size = Math.abs(n);
  const plain = size === 0 || (size >= 0.001 && size < 1e7);
  const [digits = '', power] = rounded(size, precision ?? 6, !plain).split('e');
  const short = precision === undefined ? digits.replace(/(\.\d+?)0+$/, '$1') : digits;
  return `${n < 0 || Object.is(n, -0) ? '-' : ''}${short}${power === undefined ? '' : `e${Number(power)}`}`;
}

/** Reads a number as vim does: hex, binary and octal by what is in front, and what is too large as the largest. */
export function readNumber(text: string): { value: bigint; length: number } {
  const [digits = ''] = /^(?:0[xX][0-9a-fA-F]+|0[bB][01]+|0[oO][0-7]+|\d+)/.exec(text) ?? [];
  const old = /^0[0-7]+$/.test(digits);
  const value = digits === '' ? 0n : BigInt(old ? `0o${digits.slice(1)}` : digits);
  return { value: value > LARGEST ? LARGEST : value, length: digits.length };
}

export function asNumber(v: Value): bigint {
  if (typeof v === 'number') throw new Error('E805: Using a Float as a Number');
  if (!isText(v)) return v;
  const text = v.join('');
  return text.startsWith('-') ? -readNumber(text.slice(1)).value : readNumber(text).value;
}

export function asText(v: Value): Characters {
  return isText(v) ? v : [...(typeof v === 'number' ? floatText(v) : String(v))];
}

export const asFloat = (v: Value): number => (typeof v === 'number' ? v : Number(asNumber(v)));

const textOf = (v: Value) => asText(v).join('');
const sizeOf = (v: Value) => Number(asNumber(v));
/** Of a number that is too large only the lower 32 bits count in some places. */
const smallOf = (v: Value) => Number(BigInt.asIntN(32, asNumber(v)));
/** A number that says yes or no. */
function yesOf(v: Value | undefined): boolean {
  const n = v === undefined ? 0n : asNumber(v);
  if (n !== 0n && n !== 1n) throw new Error(`E1023: Using a Number as a Bool: ${n}`);
  return n === 1n;
}
const flag = (yes: boolean) => (yes ? 1n : 0n);

const utf8 = new TextEncoder();
const bytesIn = (text: string) => utf8.encode(text).length;

/** Vim counts in bytes here. Half a character comes out as `�`. */
export function byBytes(text: string, from: number, to?: number): string {
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(utf8.encode(text).slice(Math.max(0, from), to === undefined ? undefined : Math.max(0, to)));
}

/** The characters of a text, a mark with the letter it stands on. */
function lettersOf(text: string): string[] {
  const out: string[] = [];
  for (let at = 0; at < text.length; ) {
    const end = charEndAt(text, at);
    out.push(text.slice(at, end));
    at = end;
  }
  return out;
}

const two = (n: number, by = '0') => String(n).padStart(2, by);

/** The short name of the time zone, as `CET`. A language has only the names its readers know, and some zones go by their hours. */
function zoneName(at: Date, hours: string): string {
  // date-ok: the short name of the time zone, not a date
  const names = ['en-US', 'en-GB', 'en-AU', 'en-IN', 'en-CA', 'en-IE', 'en-NZ', 'en-ZA'].map((language) => new Intl.DateTimeFormat(language, { timeZoneName: 'short' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? '');
  return names.find((name) => name !== '' && !/^(?:GMT|UTC)[-+\u2212]/.test(name)) ?? hours.replace(/00$/, '');
}

/** `strftime()`, the names in the reader's language, as Vim takes them from the system. */
function formatTime(format: string, at: Date): string {
  // date-ok: the user's own strftime() format asks for one part of the date
  const name = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, options).format(at);
  // By the calendar: a day may have 23 hours, or be left out where the zone changed.
  const dayIn = (year: number, date: number) => (date - Date.UTC(year, 0, 1)) / 86_400_000;
  const today = Date.UTC(at.getFullYear(), at.getMonth(), at.getDate());
  const day = dayIn(at.getFullYear(), today);
  const zone = -at.getTimezoneOffset();
  const offset = `${zone < 0 ? '-' : '+'}${two(Math.floor(Math.abs(zone) / 60))}${two(Math.abs(zone) % 60)}`;
  const thursday = today + (3 - ((at.getDay() + 6) % 7)) * 86_400_000;
  const isoYear = new Date(thursday).getUTCFullYear();
  const twelve = at.getHours() % 12 || 12;
  const parts: Record<string, () => string> = {
    Y: () => String(at.getFullYear()), y: () => two(at.getFullYear() % 100), C: () => two(Math.floor(at.getFullYear() / 100)),
    m: () => two(at.getMonth() + 1), d: () => two(at.getDate()), e: () => two(at.getDate(), ' '), j: () => String(day + 1).padStart(3, '0'),
    H: () => two(at.getHours()), I: () => two(twelve), k: () => two(at.getHours(), ' '), l: () => two(twelve, ' '),
    M: () => two(at.getMinutes()), S: () => two(at.getSeconds()), p: () => (at.getHours() < 12 ? 'AM' : 'PM'), P: () => (at.getHours() < 12 ? 'am' : 'pm'),
    a: () => name({ weekday: 'short' }), A: () => name({ weekday: 'long' }), b: () => name({ month: 'short' }), h: () => name({ month: 'short' }), B: () => name({ month: 'long' }),
    u: () => String(at.getDay() || 7), w: () => String(at.getDay()), V: () => two(1 + Math.floor(dayIn(isoYear, thursday) / 7)), G: () => String(isoYear), g: () => two(isoYear % 100),
    U: () => two(Math.floor((day + 7 - at.getDay()) / 7)), W: () => two(Math.floor((day + 7 - ((at.getDay() + 6) % 7)) / 7)),
    F: () => formatTime('%Y-%m-%d', at), T: () => formatTime('%H:%M:%S', at), R: () => formatTime('%H:%M', at), D: () => formatTime('%m/%d/%y', at), r: () => formatTime('%I:%M:%S %p', at),
    // date-ok: %c, %x and %X are the system's own forms by definition
    c: () => at.toLocaleString(), x: () => at.toLocaleDateString(), X: () => at.toLocaleTimeString(),
    s: () => String(Math.floor(at.getTime() / 1000)), z: () => offset,
    Z: () => zoneName(at, offset),
    n: () => '\n', t: () => '\t', '%': () => '%',
  };
  // `%-d` without the zero in front, `%_d` with a blank there, `%^a` in capitals, and `%5d` as wide as that.
  return format.replace(/%([-_0^#]*)(\d*)[EO]?(.)/gs, (all, flags: string, width: string, letter: string) => {
    const part = parts[letter]?.();
    if (part === undefined) return all;
    const text = flags.includes('^') ? part.toUpperCase() : flags.includes('#') ? (/[A-Z][a-z]/.test(part) ? part.toUpperCase() : part.toLowerCase()) : part;
    if (!/[-_0]/.test(flags) && width === '') return text;
    const isNumber = /^ *-?\d+$/.test(part);
    const fill = /[-_0]/.exec(flags)?.[0] ?? (isNumber && !/[ekls]/.test(letter) ? '0' : ' ');
    const bare = isNumber ? text.replace(/^[ 0]+(?=\d)/, '') : text;
    const size = Math.min(1000, Math.max(Number(width), isNumber ? text.length : 0));
    return fill === '-' && isNumber ? bare : bare.padStart(size, fill === '0' ? '0' : ' ');
  });
}

/** One `%` of `printf()`: `2$`, flags, a width, a precision, a size and a kind. Of a kind there is not only its letter stays. */
const FORMAT = /%(?:(\d+)\$)?([-+ 0#']*)(\*(?:\d+\$)?|\d+)?(?:\.(\*(?:\d+\$)?|\d*))?(ll?|h)?([^])?/gu;
const KINDS = 'diDuUxXoObBcsSfFeEgG';

/** What a kind takes, as vim names it when one argument is used as two of them. */
function takenBy(kind: string, long: string): string {
  if (/[sS]/.test(kind)) return 'string';
  if (kind === 'c') return 'char';
  if (/[fFeEgG]/.test(kind)) return 'float';
  const size = /[bB]/.test(kind) || long === 'll' ? 'long long ' : /[DUO]/.test(kind) || long === 'l' ? 'long ' : '';
  return `${/[diD]/.test(kind) ? '' : 'unsigned '}${size}int`;
}

/** Whether a format names its arguments by their places, after a look at all of it for what cannot be. */
function byPlaces(format: string, count: number): boolean {
  const taken = new Map<number, { type: string; isSize: boolean }>();
  let [inOrder, named] = [false, false];
  const mixed = () => new Error(`E1500: Cannot mix positional and non-positional arguments: ${format}`);
  const take = (place: string, type: string, isSize: boolean) => {
    named = true;
    const n = numberUpTo(place);
    if (isSize ? n === 0 : place.startsWith('0')) throw new Error(`E1505: Invalid format specifier: ${format}`);
    const old = taken.get(n);
    if (old && (old.isSize || isSize) && (isSize ? old.type : type) !== 'int') throw new Error(`E1502: Positional argument ${n} used as field width reused as different type: ${old.type}/${type}`);
    if (old && old.type !== type) throw new Error(`E1504: Positional argument ${n} type used inconsistently: ${type}/${old.type}`);
    taken.set(n, { type, isSize });
  };
  for (const [, place, , width, precision, long = '', kind = ''] of format.matchAll(FORMAT)) {
    for (const size of [width, precision]) {
      if (size === '*') inOrder = true;
      else if (size?.startsWith('*')) take(size.slice(1, -1), 'int', true);
      else numberUpTo(size ?? '');
    }
    const isKind = kind !== '' && KINDS.includes(kind);
    if (place === undefined) inOrder ||= isKind;
    else if (kind === '$') throw new Error(`E1505: Invalid format specifier: ${format}`);
    else if (!isKind) throw mixed();
    else take(place, takenBy(kind, long), false);
    if (named && inOrder) throw mixed();
  }
  const last = Math.max(0, ...taken.keys());
  for (let n = 1; n <= last; n++) if (!taken.has(n)) throw new Error(`E1501: format argument ${n} unused in $-style format: ${format}`);
  if (last > count) throw new Error(`E1503: Positional argument ${count + 1} out of bounds: ${format}`);
  if (named && last < count) throw new Error(TOO_MANY);
  return named;
}

const TOO_MANY = 'E767: Too many arguments for printf()';

function numberUpTo(digits: string): number {
  if (Number(digits) > MOST_WIDE) throw new Error(`E1510: Value too large: ${digits}`);
  return Number(digits);
}

/** `printf()`. */
function formatValues(format: string, args: readonly Value[]): string {
  const named = byPlaces(format, args.length);
  let used = 0;
  const value = (place: string | undefined) => {
    if (place) return args[Number(place) - 1]!;
    if (used >= args.length) throw new Error('E766: Insufficient arguments for printf()');
    return args[used++]!;
  };
  /** What a `*` stands for. */
  const sizeIn = (place: string) => {
    const n = smallOf(value(place));
    if (n > MOST_WIDE) throw new Error('E1510: Value too large: ');
    return n;
  };
  let made = 0;
  const size = (given: string) => (given.startsWith('*') ? sizeIn(given.slice(1, -1)) : numberUpTo(given));
  const out = format.replace(FORMAT, (_all, place: string | undefined, flags: string, width: string | undefined, precision: string | undefined, long: string | undefined, kind: string | undefined) => {
    const wide = size(width ?? '');
    const asked = precision === undefined ? -1 : size(precision);
    // One below nothing is none.
    const digits = asked < 0 ? null : asked;
    withRoom(made += Math.abs(wide));
    if (kind === '%') return printed('%', '', flags, wide, null, kind);
    if (kind === undefined || !KINDS.includes(kind)) return kind ?? '';
    const plain = { D: 'd', U: 'u', O: 'o' }[kind] ?? kind;
    const v = value(place);
    return printed(...inKind(long === 'h' ? shortened(v, plain) : v, plain, flags, digits), flags, wide, digits, plain);
  });
  if (!named && used < args.length) throw new Error(TOO_MANY);
  return out;
}

/** `%hd` and its like take the lower 16 bits of a number. */
function shortened(v: Value, kind: string): Value {
  if (/[di]/.test(kind)) return BigInt.asIntN(16, asNumber(v));
  return /[uxXo]/.test(kind) ? BigInt.asUintN(16, asNumber(v)) : v;
}

/** A value as one kind of `%` has it, and what goes before it: a sign, or `0x`. */
function inKind(v: Value, kind: string, flags: string, digits: number | null): [text: string, sign: string] {
  const signed = (minus: boolean) => (minus ? '-' : flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : '');
  if (/[sS]/.test(kind)) return [cut(textOf(v), digits, kind === 's'), ''];
  // One byte, and one of a longer character is none.
  if (kind === 'c') return [(charOf(asNumber(v) & 255n) || '\0').replace(/[^\0-\x7f]/, '\ufffd'), ''];
  if (/[fFeEgG]/.test(kind)) {
    if (isText(v)) throw new Error('E807: Expected Float argument for printf()');
    const n = asFloat(v);
    const places = digits === null ? undefined : Math.min(100, digits);
    const more = '0'.repeat(Math.max(0, Math.min(340, digits ?? 0) - 100));
    const text = !Number.isFinite(n) || /[gG]/.test(kind) ? floatText(Math.abs(n), places) : rounded(Math.abs(n), places ?? 6, /[eE]/.test(kind)).replace(/e([-+])(\d)$/, 'e$10$2').replace(/$|(?=e)/, more);
    return [/[FEG]/.test(kind) ? text.toUpperCase() : text, Number.isNaN(n) ? '' : signed(n < 0 || Object.is(n, -0))];
  }
  const n = asNumber(v);
  const base = { x: 16, X: 16, o: 8, b: 2, B: 2 }[kind];
  const unsigned = base !== undefined || kind === 'u';
  const plain = n === 0n && digits === 0 ? '' : (unsigned ? BigInt.asUintN(64, n) : n < 0n ? -n : n).toString(base);
  const text = plain.padStart(Math.min(10_000, digits ?? 0), '0');
  const before = !unsigned ? signed(n < 0n) : base && flags.includes('#') && n !== 0n ? (base === 8 ? '0' : `0${kind}`) : '';
  return [kind === 'X' ? text.toUpperCase() : text, before];
}

/** Text filled up to its width: on the right with `-`, and with zeros for `0`. */
function printed(text: string, sign: string, flags: string, wide: number, digits: number | null, kind: string): string {
  const size = kind === 'c' ? 1 : kind === 'S' ? cellsOf(text) : bytesIn(text);
  const room = Math.max(0, Math.abs(wide) - sign.length - size);
  if (flags.includes('-') || wide < 0) return sign + text + ' '.repeat(room);
  const zeros = flags.includes('0') && (digits === null || !/[diuxXobB]/.test(kind)) && !/^(?:inf|nan)$/i.test(text);
  return zeros ? sign + '0'.repeat(room) + text : ' '.repeat(room) + sign + text;
}

/** The character of a number. Half of a pair, which no note can hold, is `�`. */
export function charOf(v: Value): string {
  const code = smallOf(v);
  return code <= 0 ? '' : String.fromCodePoint(code >= 0xd800 && code < 0xe000 ? 0xfffd : Math.min(0x10ffff, code));
}

/** The start of a text: so many bytes for `%s`, so many columns for `%S`. */
function cut(text: string, size: number | null, bytes: boolean): string {
  if (size === null) return text;
  if (bytes) return byBytes(text, 0, size);
  let out = '';
  for (const letter of lettersOf(text)) {
    if (cellsOf(out + letter) > size) break;
    out += letter;
  }
  return out;
}

const cellsOf = (text: string) => lettersOf(text).reduce((sum, letter) => sum + (letter < '\x80' ? 1 : charDisplayWidth(letter, 0, 8)), 0);

/** `str2nr()`: the number at the start of `text` in base 2, 8, 10 or 16. */
function numberIn(text: string, base: bigint): bigint {
  const digits = { 2: /^(?:0[bB])?([01]+)/, 8: /^(?:0[oO]?)?([0-7]+)/, 10: /^(\d+)/, 16: /^(?:0[xX])?([0-9a-fA-F]+)/ }[Number(base)];
  if (!digits) throw new Error('E474: Invalid argument');
  const [, sign, rest] = /^\s*([-+]?)(.*)$/s.exec(text)!;
  const found = digits.exec(rest!)?.[1] ?? '0';
  const n = BigInt(({ 2: '0b', 8: '0o', 10: '', 16: '0x' }[Number(base)] ?? '') + found);
  return (sign === '-' ? -1n : 1n) * (n > LARGEST ? LARGEST : n);
}

/** `str2float()`: the number at the start of `text`. */
function floatIn(text: string): number {
  const [, sign, rest = ''] = /^[ \t]*([-+]?)[ \t]*(.*)$/s.exec(text)!;
  const [found = '0'] = /^(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/.exec(rest) ?? [];
  const size = /^inf/i.test(rest) ? Infinity : /^nan/i.test(rest) ? NaN : Number(found);
  return sign === '-' ? -size : size;
}

/** The functions on floats take no text for a number. */
function givenFloat(v: Value): number {
  if (isText(v)) throw new Error('E808: Number or Float required');
  return Number(v);
}

/** Some functions give a list when asked to, and there are none here. */
function noList(wanted: Value | undefined): void {
  if (wanted !== undefined && asNumber(wanted) !== 0n) throw new Error('E730: Using a List as a String');
}

/** `expand()`: words at the caret. The app has no names of files, and a text without a special name stands for itself. */
function expanded({ doc, head }: ExpressionScope, [name, , inLines]: Value[]): Characters {
  noList(inLines);
  const text = asText(name!).join('');
  if (text.startsWith('<cword>')) return [...(wordUnderOrAfterCursor(doc, head)?.word ?? '')];
  if (text.startsWith('<cWORD>')) return [...bigWordAt(doc, head)];
  if (text === '<cfile>') return [...fileNameAt(doc, head)];
  // The parts of a name, and what C takes for an expression.
  if (/^<(?:cfile|cexpr)>/.test(text)) throw new Error(`E15: Invalid expression: "${text}"`);
  return /^[%#<]/.test(text) ? [] : [...text.replace(/\\(.)/gsu, '$1')];
}

type Run = (scope: ExpressionScope, args: Value[]) => Value;
/** `base` is where `x->name()` puts the `x`. */
type Known = [least: number, most: number, run: Run, base?: 2];

const ofFloat = (run: (n: number) => number): Known => [1, 1, (_scope, [n]) => run(givenFloat(n!))];
const ofFloats = (run: (a: number, b: number) => number): Known => [2, 2, (_scope, [a, b]) => run(givenFloat(a!), givenFloat(b!))];
const ofText = (run: (text: string) => string): Known => [1, 1, (_scope, [text]) => [...run(textOf(text!))]];
const ofBits = (run: (a: bigint, b: bigint) => bigint): Known => [2, 2, (_scope, [a, b]) => whole(run(asNumber(a!), asNumber(b!)))];

/** The place that `.`, `$` or `'a` names, whatever stands behind that. Null for a mark that is not set. */
function placeOf({ doc, head, mark }: ExpressionScope, v: Value): { pos: number; end: boolean } | null {
  const name = textOf(v);
  if (name.startsWith('.')) return { pos: head, end: false };
  if (name.startsWith('$')) return { pos: doc.length, end: true };
  // These ask about the window and the selection.
  if (/^(?:v|w[0$])$/.test(name)) throw new Error(`E15: Invalid expression: "${name}"`);
  const [, letter = ''] = /^'(\S)/u.exec(name) ?? [];
  const pos = mark(letter);
  return pos === null ? null : { pos, end: false };
}

/** The line that a number, `.`, `$` or `'a` stands for, or 0. */
function lineOf(scope: ExpressionScope, v: Value): number {
  const { doc } = scope;
  const place = isText(v) && !/^-?\d/.test(v.join('')) ? placeOf(scope, v) : undefined;
  const n = place === undefined ? sizeOf(v) : place ? doc.lineAt(place.pos).number : 0;
  return n >= 1 && n <= doc.lines ? n : 0;
}

/** The text before `.`, `$` or `'a` in its line, and the character there. */
function before(scope: ExpressionScope, v: Value): { text: string; at: string } | null {
  const place = placeOf(scope, v);
  if (!place) return null;
  const { from, text } = scope.doc.lineAt(place.end ? scope.head : place.pos);
  const col = place.end ? text.length : place.pos - from;
  return { text: text.slice(0, col), at: text.slice(col, charEndAt(text, col)) };
}

const isBlankLine = (text: string) => /^[ \t]*$/.test(text);

/** Looks for a pattern in a text, from one of its places on. Capitals count unless 'ignorecase' is on. */
export function finderIn(scope: ExpressionScope, text: string, pattern: string, ignoreCase = !!scope.option('ignorecase')): (from: number) => PatternMatch | null {
  const context = { ...outsideNote(patternContext(scope.doc, scope.vim, scope.head), scope.vim, text), flat: true };
  const scan = compilePattern(pattern, { options: { ...context.options, magic: true }, lastPut: context.lastPut }, ignoreCase).scan(text, 0, context);
  return (from) => scan.find(from, text.length);
}

/** `match()` and its like: the match of a pattern in a text, counted from `start` in bytes. */
function matchIn(scope: ExpressionScope, [text, pattern, start, count]: Value[]): { from: number; to: number; text: string } | null {
  const all = textOf(text!);
  const skipped = Math.max(0, start === undefined ? 0 : sizeOf(start));
  if (skipped > bytesIn(all)) return null;
  const cutOff = byBytes(all, 0, skipped).length;
  // With a count `^` is the start of the whole text, else of what is left.
  const base = count === undefined ? cutOff : 0;
  const find = finderIn(scope, all.slice(base), textOf(pattern!));
  let found = find(cutOff - base);
  for (let left = count === undefined ? 1 : sizeOf(count); found && left > 1; left--) {
    const next = found.from + Math.max(1, charEndAt(all, base + found.from) - base - found.from);
    found = find(next);
  }
  return found && { from: base + found.from, to: base + found.to, text: all.slice(base + found.from, base + found.to) };
}

/** `substitute()`: `\=` in `put` is worked out by `evaluate`. */
function substituted(scope: ExpressionScope, args: Value[], evaluate: (text: string, scope: ExpressionScope) => Characters): string {
  const [text = '', pattern = '', put = '', flags = ''] = args.map(textOf);
  const find = finderIn(scope, text, pattern);
  let out = '';
  let at = 0;
  let empty = -1;
  while (at <= text.length) {
    const found = find(at);
    if (!found) break;
    if (found.from === found.to && found.from === empty) {
      const end = charEndAt(text, at);
      out += text.slice(at, end);
      at = end;
      continue;
    }
    if (found.from === found.to) empty = found.from;
    out += text.slice(at, found.from) + (put.startsWith('\\=') ? evaluate(put.slice(2), { ...scope, submatch: found.group }).join('') : expandReplacement(put, found.group));
    withRoom(out.length);
    at = found.to;
    if (at >= text.length || !flags.includes('g')) break;
  }
  return out + text.slice(at);
}

/** The byte a text is at from `start` on, first or last, or -1. */
function byteOf([text, part, start]: Value[], last: boolean): bigint {
  // One character for each byte.
  const [all, wanted] = [text, part].map((v) => Array.from(utf8.encode(textOf(v!)), (byte) => String.fromCharCode(byte)).join('')) as [string, string];
  const from = start === undefined ? (last ? all.length : 0) : smallOf(start);
  if (last) return BigInt(from < 0 ? -1 : wanted === '' ? from : all.lastIndexOf(wanted, from));
  return BigInt(start !== undefined && from >= all.length ? -1 : all.indexOf(wanted, from));
}

/** How many UTF-16 units a letter has, its marks not counted. */
const unitsOf = (letter: string) => (letter.codePointAt(0)! > 0xffff ? 2 : 1);
const byteAt = (text: string, at: number) => BigInt(bytesIn(text.slice(0, at)));

/** The characters from `start` on, `size` of them. What is before the text counts too. */
function someOf(letters: readonly string[], start: number, size?: number): Characters {
  const end = size === undefined ? letters.length : Math.max(0, start + size);
  return [...letters.slice(Math.max(0, start), end).join('')];
}

const lettersBy = (text: Value, joinMarks: Value | undefined) => (yesOf(joinMarks) ? lettersOf(textOf(text)) : [...textOf(text)]);

/** `trim()`: at both ends, or with 1 at the start and with 2 at the end. */
function trimmed([text, mask, side]: Value[]): Characters {
  if (mask !== undefined && !isText(mask)) throw new Error('E1174: String required for argument 2');
  const given = mask === undefined ? '' : textOf(mask);
  const first = (letter: string) => String.fromCodePoint(letter.codePointAt(0)!);
  const wanted = lettersOf(given).map(first);
  const goes = (letter: string) => (given === '' ? first(letter) <= ' ' || first(letter) === '\xa0' : wanted.includes(first(letter)));
  const at = side === undefined ? 0n : asNumber(side);
  if (at < 0n || at > 2n) throw new Error(`E475: Invalid argument: ${at}`);
  const letters = lettersOf(textOf(text!));
  let [from, to] = [0, letters.length];
  if (at !== 2n) while (from < to && goes(letters[from]!)) from++;
  if (at !== 1n) while (to > from && goes(letters[to - 1]!)) to--;
  return [...letters.slice(from, to).join('')];
}

/** `tr()`: each character of `from` in a text becomes the one at its place in `to`. */
function translated([text, from, to]: Value[]): Characters {
  const [wanted, instead] = [lettersOf(textOf(from!)), lettersOf(textOf(to!))];
  return [...lettersOf(textOf(text!)).map((ch) => {
    const at = wanted.indexOf(ch);
    // Vim looks at the lengths only when it comes to a character that shows them.
    if (at < 0 ? wanted.length !== instead.length : at >= instead.length) throw new Error(`E475: Invalid argument: ${textOf(from!)}`);
    return instead[at] ?? ch;
  }).join('')];
}

/** The functions there are, with how few and how many arguments each takes. */
export const functionsWith = (evaluate: (text: string, scope: ExpressionScope) => Characters, value: (text: string, scope: ExpressionScope) => Value): Record<string, Known> => ({
  // The caret's place and the note.
  line: [1, 1, (scope, [at]) => {
    const place = placeOf(scope, at!);
    return BigInt(!place ? 0 : textOf(at!).startsWith('.') && scope.line !== undefined ? scope.line : scope.doc.lineAt(place.pos).number);
  }],
  col: [1, 1, (scope, [at]) => {
    if (!isText(at!)) throw new Error('E1222: String or List required for argument 1');
    const place = before(scope, at!);
    return BigInt(place ? bytesIn(place.text) + 1 : 0);
  }],
  virtcol: [1, 1, (scope, [at]) => {
    const place = before(scope, at!);
    const tabstop = Number(scope.option('tabstop') ?? 8);
    return BigInt(!place ? 0 : displayColOf(place.text + place.at, place.text.length + place.at.length, tabstop) + (place.at === '' ? 1 : 0));
  }],
  getline: [1, 1, (scope, [at]) => {
    const n = lineOf(scope, at!);
    return n === 0 ? [] : [...scope.doc.line(n).text];
  }],
  indent: [1, 1, (scope, [at]) => {
    const n = lineOf(scope, at!);
    const [blanks = ''] = n === 0 ? [] : /^[ \t]*/.exec(scope.doc.line(n).text) ?? [];
    return n === 0 ? -1n : BigInt(displayColOf(blanks, blanks.length, Number(scope.option('tabstop') ?? 8)));
  }],
  nextnonblank: [1, 1, (scope, [at]) => {
    let n = lineOf(scope, at!);
    while (n > 0 && n <= scope.doc.lines && isBlankLine(scope.doc.line(n).text)) n++;
    return BigInt(n > scope.doc.lines ? 0 : n);
  }],
  prevnonblank: [1, 1, (scope, [at]) => {
    let n = lineOf(scope, at!);
    while (n > 0 && isBlankLine(scope.doc.line(n).text)) n--;
    return BigInt(n);
  }],
  getreg: [0, 3, (scope, [name, source, inLines]) => {
    if (source !== undefined) asNumber(source);
    noList(inLines);
    return [...(scope.register([...(name === undefined ? '"' : textOf(name) || '"')][0]!) ?? '')];
  }],
  expand: [1, 3, expanded],
  submatch: [1, 2, ({ submatch }, [index, inLines]) => {
    const n = smallOf(index!);
    if (n < 0 || n > 9) throw new Error(`E935: Invalid submatch number: ${n}`);
    noList(inLines);
    return [...(submatch?.(n) ?? '')];
  }],
  // Text.
  strlen: [1, 1, (_scope, [text]) => BigInt(bytesIn(textOf(text!)))],
  len: [1, 1, (_scope, [text]) => {
    if (typeof text === 'number') throw new Error('E701: Invalid type for len()');
    return BigInt(bytesIn(textOf(text!)));
  }],
  strchars: [1, 2, (_scope, [text, joinMarks]) => BigInt(lettersBy(text!, joinMarks).length)],
  strcharlen: [1, 1, (_scope, [text]) => BigInt(lettersOf(textOf(text!)).length)],
  strwidth: [1, 1, (_scope, [text]) => BigInt(cellsOf(textOf(text!)))],
  strdisplaywidth: [1, 2, (scope, [text, col]) => {
    const start = col === undefined ? 0 : smallOf(col);
    const tabstop = Number(scope.option('tabstop') ?? 8);
    return BigInt(lettersOf(textOf(text!)).reduce((at, letter) => at + charDisplayWidth(letter, at, tabstop), start) - start);
  }],
  strpart: [2, 4, (_scope, [text, start, size, letters]) => {
    const from = smallOf(start!);
    // With a fourth argument, whatever it is, the size is in letters. What is before the text still counts in bytes.
    if (letters !== undefined) return [...lettersOf(byBytes(textOf(text!), from)).slice(0, Math.max(0, smallOf(size!) + Math.min(0, from))).join('')];
    return [...byBytes(textOf(text!), from, size === undefined ? undefined : from + Math.max(0, smallOf(size)))];
  }],
  strcharpart: [2, 4, (_scope, [text, start, size, joinMarks]) => someOf(lettersBy(text!, joinMarks), smallOf(start!), size === undefined ? undefined : smallOf(size))],
  slice: [2, 3, (_scope, [text, start, end]) => (typeof text === 'number' ? 0n : [...lettersOf(textOf(text!)).slice(sizeOf(start!), end === undefined ? undefined : sizeOf(end)).join('')])],
  strgetchar: [2, 2, (_scope, [text, at]) => BigInt([...textOf(text!)][smallOf(at!)]?.codePointAt(0) ?? -1)],
  stridx: [2, 3, (_scope, args) => byteOf(args, false)],
  strridx: [2, 3, (_scope, args) => byteOf(args, true)],
  byteidx: [2, 3, (_scope, [text, at, inUnits]) => {
    let left = sizeOf(at!);
    if (left < 0) return -1n;
    const units = yesOf(inUnits);
    let bytes = 0;
    for (const letter of lettersOf(textOf(text!))) {
      if (units) left -= unitsOf(letter) - 1;
      if (left <= 0) break;
      bytes += bytesIn(letter);
      left--;
    }
    return BigInt(left > 0 ? -1 : bytes);
  }],
  charidx: [2, 4, (_scope, [text, at, countMarks, inUnits]) => {
    if (!isText(text!)) throw new Error('E1174: String required for argument 1');
    if (typeof at !== 'bigint') throw new Error('E1210: Number required for argument 2');
    [countMarks, inUnits].forEach((v, i) => {
      if (v !== undefined && v !== 0n && v !== 1n) throw new Error(`E1212: Bool required for argument ${i + 3}`);
    });
    const letters = countMarks === 1n ? [...text] : lettersOf(textOf(text));
    let end = 0;
    const index = letters.findIndex((letter) => (end += inUnits === 1n ? unitsOf(letter) : bytesIn(letter)) > at);
    return BigInt(at < 0n ? -1 : index >= 0 ? index : at === BigInt(end) ? letters.length : -1);
  }],
  match: [2, 4, (scope, args) => {
    const found = matchIn(scope, args);
    return found ? byteAt(textOf(args[0]!), found.from) : -1n;
  }],
  matchend: [2, 4, (scope, args) => {
    const found = matchIn(scope, args);
    return found ? byteAt(textOf(args[0]!), found.to) : -1n;
  }],
  matchstr: [2, 4, (scope, args) => [...(matchIn(scope, args)?.text ?? '')]],
  substitute: [4, 4, (scope, args) => [...substituted(scope, args, evaluate)]],
  printf: [1, 19, (_scope, [format, ...args]) => [...formatValues(textOf(format!), args).split('\0', 1)[0]!], 2],
  repeat: [2, 2, (_scope, [text, count]) => {
    const once = asText(text!);
    const times = Math.max(0, smallOf(count!));
    withRoom(once.length * times, new TextEncoder().encode(once.join('')).length * times);
    return Array.from({ length: once.length === 0 ? 0 : times }, () => once).flat();
  }],
  escape: [2, 2, (_scope, [text, chars]) => lettersOf(textOf(text!)).flatMap((ch) => (ch.length === 1 && ch < '\x80' && textOf(chars!).includes(ch) ? ['\\', ch] : [...ch]))],
  reverse: [1, 1, (_scope, [text]) => {
    if (!isText(text!)) throw new Error('E1253: String, List, Tuple or Blob required for argument 1');
    return [...lettersOf(textOf(text)).reverse().join('')];
  }],
  trim: [1, 3, (_scope, args) => trimmed(args)],
  tr: [3, 3, (_scope, args) => translated(args)],
  toupper: ofText((text) => [...text].map((ch) => (ch === 'ß' ? ch : inCase(ch, 'upper'))).join('')),
  // `ǅ` too, which stays as it is with `gu`.
  tolower: ofText((text) => Array.from(text, (ch) => String.fromCodePoint(cased(ch.codePointAt(0)!, 'lower'))).join('')),
  char2nr: [1, 2, (_scope, [text, inUtf8]) => {
    if (inUtf8 !== undefined) asNumber(inUtf8);
    return BigInt(textOf(text!).codePointAt(0) ?? 0);
  }],
  nr2char: [1, 2, (_scope, [n, inUtf8]) => {
    if (inUtf8 !== undefined) asNumber(inUtf8);
    return [...charOf(n!)];
  }],
  // Numbers.
  str2nr: [1, 3, (_scope, [text, base = 10n, quoted]) => numberIn(quoted !== undefined && asNumber(quoted) !== 0n ? textOf(text!).replace(/'/g, '') : textOf(text!), asNumber(base))],
  str2float: [1, 2, (_scope, [text, quoted]) => floatIn(quoted !== undefined && asNumber(quoted) !== 0n ? textOf(text!).replace(/'/g, '') : textOf(text!))],
  float2nr: [1, 1, (_scope, [n]) => {
    const size = Math.trunc(givenFloat(n!));
    return Number.isNaN(size) ? -LARGEST - 1n : size >= Number(LARGEST) ? LARGEST : size <= -Number(LARGEST) ? -LARGEST : BigInt(size);
  }],
  abs: [1, 1, (_scope, [n]) => (typeof n === 'number' ? Math.abs(n) : asNumber(n!) < 0n ? whole(-asNumber(n!)) : asNumber(n!))],
  and: ofBits((a, b) => a & b),
  or: ofBits((a, b) => a | b),
  xor: ofBits((a, b) => a ^ b),
  invert: [1, 1, (_scope, [n]) => whole(~asNumber(n!))],
  acos: ofFloat(Math.acos),
  asin: ofFloat(Math.asin),
  atan: ofFloat(Math.atan),
  atan2: ofFloats(Math.atan2),
  ceil: ofFloat(Math.ceil),
  cos: ofFloat(Math.cos),
  cosh: ofFloat(Math.cosh),
  exp: ofFloat(Math.exp),
  floor: ofFloat(Math.floor),
  fmod: ofFloats((a, b) => a % b),
  log: ofFloat(Math.log),
  log10: ofFloat(Math.log10),
  // As in C these are 1, where a browser says NaN.
  pow: ofFloats((a, b) => (a === 1 || (a === -1 && Math.abs(b) === Infinity) ? 1 : a ** b)),
  round: ofFloat((n) => (n > 0 ? Math.floor(n + 0.5) : Math.ceil(n - 0.5))),
  sin: ofFloat(Math.sin),
  sinh: ofFloat(Math.sinh),
  sqrt: ofFloat(Math.sqrt),
  tan: ofFloat(Math.tan),
  tanh: ofFloat(Math.tanh),
  trunc: ofFloat(Math.trunc),
  isinf: [1, 1, (_scope, [n]) => (n === Infinity ? 1n : n === -Infinity ? -1n : 0n)],
  isnan: [1, 1, (_scope, [n]) => flag(typeof n === 'number' && Number.isNaN(n))],
  // Any value.
  empty: [1, 1, (_scope, [v]) => flag(isText(v!) ? v.length === 0 : Number(v) === 0)],
  type: [1, 1, (_scope, [v]) => (isText(v!) ? 1n : typeof v === 'number' ? 5n : 0n)],
  string: [1, 1, (_scope, [v]) => (isText(v!) ? [..."'", ...v.flatMap((ch) => (ch === "'" ? [ch, ch] : [ch])), "'"] : asText(v!))],
  eval: [1, 1, (scope, [text]) => value(textOf(text!), scope)],
  // The time.
  localtime: [0, 0, () => BigInt(Math.floor(Date.now() / 1000))],
  strftime: [1, 2, (_scope, [format, at]) => {
    const time = at === undefined ? new Date() : new Date(sizeOf(at) * 1000);
    return [...(Number.isNaN(time.getTime()) ? '(Invalid)' : formatTime(textOf(format!), time))];
  }],
});
