import type { PatternScan } from './patternMatch';
import { cased, foldOf, isKeywordCode, isMark, isPrintable } from './unicode';

/** What a character class holds: a table for the first 128 characters, a test for the others. */
export interface CharSet {
  ascii: Uint8Array;
  other: (code: number) => boolean;
}

/** What a pattern is made of. */
export type PatternNode =
  | { kind: 'char'; code: number }
  /** A character with marks on it, or with no `code` any character that has them. */
  | { kind: 'marked'; code: number | null; marks: number[] }
  | { kind: 'set'; set: CharSet }
  | { kind: 'seq' | 'either'; parts: PatternNode[] }
  /** As many of these as match, one after another. */
  | { kind: 'some'; parts: PatternNode[] }
  | { kind: 'group'; index: number; body: PatternNode }
  | { kind: 'repeat'; body: PatternNode; min: number; max: number; greedy: boolean }
  /** `\@=`, `\@!`, `\@<=` and `\@<!`, the last two from at most `reach` bytes back. */
  | { kind: 'look'; body: PatternNode; behind: boolean; wanted: boolean; reach: number }
  | { kind: 'atomic'; body: PatternNode }
  | { kind: 'again'; index: number }
  /** Matches nothing, where it `holds`. */
  | { kind: 'place'; holds: (scan: PatternScan, pos: number) => boolean; lineStart?: boolean }
  | { kind: 'edge'; end: boolean };

export interface ParsedPattern {
  root: PatternNode;
  groups: number;
  ignoreCase: boolean;
  /** `\Z`: marks on letters make no difference. */
  ignoreMarks: boolean;
  /** A match may take in a line break. */
  crossesLines: boolean;
  /** One may be a line break alone: `:s` looks for it behind a match at a line's end. */
  seeksBreak: boolean;
  /** It asks about the caret, the selection, a mark or a line's number. */
  asksPlace: boolean;
  /** What stands before a match makes a difference: `\@<=`, `\<`, `^`, or the number of a line or a column. */
  looksBack: boolean;
  repeatsGroup: boolean;
}

export class PatternError extends Error {}

const fail = (text: string): never => {
  throw new PatternError(text);
};

const cp = (text: string): number => text.codePointAt(0)!;
const isDigit = (code: number) => code >= 48 && code <= 57;
const isUpper = (code: number) => code >= 65 && code <= 90;
const isLower = (code: number) => code >= 97 && code <= 122;
const isAlpha = (code: number) => isUpper(code) || isLower(code);
const isHex = (code: number) => isDigit(code) || (code >= 65 && code <= 70) || (code >= 97 && code <= 102);
const isWord = (code: number) => isAlpha(code) || isDigit(code) || code === 95;
const isBlank = (code: number) => code === 32 || code === 9;
const isGraph = (code: number) => code > 32 && code < 127;
const isPrint = (code: number) => (code >= 32 && code < 127) || (code >= 160 && isPrintable(code));
const isIdent = (code: number) => isWord(code) || code === 0xb5 || (code >= 0xc0 && code <= 0xff);
const isFname = (code: number) => isWord(code) || (code < 128 && '#$%+,-./=~'.includes(String.fromCodePoint(code))) || code >= 160;
const not = (has: (code: number) => boolean) => (code: number) => !has(code);
const noDigit = (has: (code: number) => boolean) => (code: number) => has(code) && !isDigit(code);

/** `\i`, `\K` and the like. */
const CLASSES: Record<string, (code: number) => boolean> = {
  '.': () => true,
  i: isIdent, I: noDigit(isIdent), k: isKeywordCode, K: noDigit(isKeywordCode), f: isFname, F: noDigit(isFname), p: isPrint, P: noDigit(isPrint),
  s: isBlank, S: not(isBlank), d: isDigit, D: not(isDigit), x: isHex, X: not(isHex), o: (code) => code >= 48 && code < 56, O: (code) => code < 48 || code >= 56,
  w: isWord, W: not(isWord), h: noDigit(isWord), H: not(noDigit(isWord)), a: isAlpha, A: not(isAlpha), l: isLower, L: not(isLower), u: isUpper, U: not(isUpper),
};

/** `[:alpha:]` and the like. */
const NAMED: Record<string, (code: number) => boolean> = {
  alnum: (code) => isAlpha(code) || isDigit(code), alpha: isAlpha, blank: isBlank, digit: isDigit, xdigit: isHex, punct: (code) => isGraph(code) && !isAlpha(code) && !isDigit(code), graph: isGraph,
  cntrl: (code) => code < 32 || code === 127, space: (code) => code === 32 || (code >= 9 && code <= 13), print: isPrint,
  lower: (code) => cased(code, 'upper') !== code || isLower(code), upper: (code) => cased(code, 'lower') !== code || isUpper(code),
  tab: (code) => code === 9, return: (code) => code === 13, backspace: (code) => code === 8, escape: (code) => code === 27,
  ident: isIdent, keyword: isKeywordCode, fname: isFname,
};

/** `[:alpha:]`, `[=a=]` or `[.a.]`. */
const NAMED_PART = new RegExp(`^\\[(?::(${Object.keys(NAMED).join('|')}):|=(.)=|\\.(.)\\.)\\]`, 'u');

/** Letters `[=a=]` takes for each other though none is the other with a mark on it. */
const ALIKE = 'AȺ BƁɃ CƇȻꞒ DĐƊ EɆ FƑꞘ GƓǤꞠ HĦⱧ IƗ JɈ KƘⱩꝀ LĿŁȽⱠ NꞤ OØƟǾ PƤⱣ QɊ RɌⱤꞦ SⱾꞨ TŦƬƮȾ UɄ VƲ YƳɎ ZƵⱫ aᶏẚⱥ bƀɓᵬᶀ cƈȼꞓꞔ dđɗᵭᶁᶑ eɇᶒ fƒᵮᶂꞙ gǥɠᶃꞡ hħⱨꞕ iɨᶖ jɉ kƙᶄⱪꝁ lŀłƚⱡ mᵯ nŉᵰᶇꞥ oøǿɵ pƥᵱᵽᶈ qɋʠ rɍɽᵲᵳᶉꞧ sȿᵴᶊꞩ tŧƫƭʈᵵⱦ uʉᵾᶙ vʋᶌ yƴɏ zƶᵶᶎⱬ'.split(' ');
const bareOf = (letter: string): string => ALIKE.find((row) => row.includes(letter))?.[0] ?? letter.normalize('NFD')[0]!;

const startsMark = (text: string) => text !== '' && isMark(cp(text));
/** Characters a backslash gives a meaning, or takes theirs from. */
const TURNED = new Set('%&()*+.123456789<=>?@ACDFHIKLMOPSUVWXZ[_acdfhiklmnopsuvwxz{|~');
const CONTROL: Record<string, number> = { r: 13, t: 9, n: 10, e: 27, b: 8 };
/** How deep groups may stand in groups: each takes some of the stack. */
const MOST_DEPTH = 200;
const TOO_MUCH = "E363: Pattern uses more memory than 'maxmempattern'";
const ERRORS = { nothing: 'E866: (NFA regexp) Misplaced ', group: 'E65: Illegal back reference', twice: "E871: (NFA regexp) Can't have a multi follow a multi" };
/** How magic a pattern is: `\V`, `\M`, `\m` and `\v`. */
const MAGIC = { V: 0, M: 1, m: 2, v: 3 };

/** Behind one of these a branch starts. */
const OPENS = new Set('(|&');

function charSet(has: (code: number) => boolean, newline = false): CharSet {
  const ascii = new Uint8Array(128);
  for (let code = 0; code < 128; code++) if (code !== 10 && has(code)) ascii[code] = 1;
  if (newline) ascii[10] = 1;
  return { ascii, other: has };
}

interface Token {
  ch: string;
  /** It has a meaning of its own here. */
  magic: boolean;
  /** Where the pattern goes on. */
  next: number;
}

/** Reads a pattern as vim does. */
class PatternReader {
  private at = 0;
  /** Nothing was read yet: here `^` is the start of a line, and `*` a star. */
  private atStart = true;
  /** The sign before was read at the start. */
  private wasAtStart = false;
  /** The sign before, when it had a meaning: `(`, `|`, `&` and `^` make a star of a `*` too. */
  private before = '';
  /** Where `\%23l` was read at the start, the start is behind it. */
  private staysAtStart = false;
  private groups = 0;
  private depth = 0;
  /** How much was read for the ends of collections, or came from a `~`. */
  private work = 0;
  private readonly closed = new Set<number>();
  private caseAs: 'ignore' | 'match' | null = null;
  private ignoreMarks = false;
  private crossesLines = false;
  private seeksBreak = false;
  private asksPlace = false;
  private looksBack = false;
  private repeatsGroup = false;

  constructor(
    private readonly text: string,
    private level: number,
    private readonly ignoreCase: boolean,
    private readonly lastPut: string | null,
  ) {}

  read(): ParsedPattern {
    const engine = /^\\%#=(.?)/.exec(this.text);
    if (engine) {
      if (!/[012]/.test(engine[1]!)) fail('E864: \\%#= can only be followed by 0, 1, or 2. The automatic engine will be used');
      this.at = engine[0].length;
    }
    const root = this.either();
    if (this.at < this.text.length) fail(`E55: Unmatched ${this.shown(')')}`);
    // Only what is known at the end counts for the whole pattern.
    const ignoreCase = this.caseAs === null ? this.ignoreCase : this.caseAs === 'ignore';
    return { root, groups: this.groups, ignoreCase, ignoreMarks: this.ignoreMarks, crossesLines: this.crossesLines, seeksBreak: this.seeksBreak, asksPlace: this.asksPlace, looksBack: this.looksBack, repeatsGroup: this.repeatsGroup };
  }

  private shown(ch: string): string {
    return this.level === MAGIC.v ? ch : `\\${ch}`;
  }

  private charAt(at: number): string {
    return at < this.text.length ? String.fromCodePoint(this.text.codePointAt(at)!) : '';
  }

  private peek(): Token | null {
    const { text, at, level } = this;
    const ch = this.charAt(at);
    if (!ch) return null;
    const next = at + ch.length;
    if (ch !== '\\') return { ch, magic: this.isMagic(ch), next };
    const second = this.charAt(next);
    if (!second) return { ch, magic: false, next };
    const behind = next + second.length;
    if (TURNED.has(second)) {
      const plain = second === '.' || second === '*' || second === '[' || second === '~' ? level >= MAGIC.m : level === MAGIC.v && !/\w/.test(second);
      return { ch: second, magic: !plain, next: behind };
    }
    if (CONTROL[second] !== undefined) return { ch: String.fromCodePoint(CONTROL[second]), magic: false, next: behind };
    return { ch: second, magic: level === MAGIC.V && (second === '^' || second === '$') && text[at] === '\\', next: behind };
  }

  /** Whether a character without a backslash has a meaning here. */
  private isMagic(ch: string): boolean {
    const { level } = this;
    if (ch === '.' || ch === '[' || ch === '~') return level >= MAGIC.m;
    if (ch === '*') return level >= MAGIC.m && !this.atStart && !(this.wasAtStart && this.before === '^') && !OPENS.has(this.before);
    if (ch === '^') return level === MAGIC.v || (level >= MAGIC.M && (this.atStart || OPENS.has(this.before) || this.before === '%(' || this.before === 'n'));
    if (ch === '$') return level === MAGIC.v || (level >= MAGIC.M && this.endsBranch(this.at + 1));
    return level === MAGIC.v && '(){%|&+=?@<>'.includes(ch);
  }

  /** `$` is the end of a line before one of these. */
  private endsBranch(at: number): boolean {
    let { level } = this;
    for (let m; (m = /^\\([cCmMvVZ])/.exec(this.text.slice(at, at + 2))); at += 2) {
      if (m[1] === 'v') level = MAGIC.v;
      else if ('mMV'.includes(m[1]!)) level = MAGIC.m;
    }
    const rest = this.text.slice(at, at + 2);
    return rest === '' || /^\\[|&)n]/.test(rest) || (level === MAGIC.v && /^[|&)]/.test(rest));
  }

  /**
   * Goes behind a sign. A `^` that means the start of a line counts as read at the start wherever it is; what has a
   * backslash does not. So `\%23l` asks about itself with one, and about the sign before it in a very magic pattern.
   */
  private take({ ch, magic, next }: Token): void {
    const turned = this.text[this.at] === '\\' && TURNED.has(this.charAt(this.at + 1));
    this.staysAtStart = turned ? this.atStart : this.wasAtStart;
    this.wasAtStart = !turned && (this.atStart || (magic && ch === '^'));
    this.atStart = false;
    this.before = magic ? ch : '';
    this.at = next;
  }

  /** The same for the second part of `\_x` and `\%x`. */
  private went(ch: string): void {
    this.wasAtStart = ch === '^' && this.level === MAGIC.v;
    this.before = ch;
  }

  private either(): PatternNode {
    const parts = [this.branch()];
    for (let token = this.peek(); token?.magic && token.ch === '|'; token = this.peek()) {
      this.take(token);
      parts.push(this.branch());
    }
    return parts.length === 1 ? parts[0]! : { kind: 'either', parts };
  }

  /** `a\&b`: `b`, where `a` matches too. */
  private branch(): PatternNode {
    const parts = [this.concat()];
    for (let token = this.peek(); token?.magic && token.ch === '&'; token = this.peek()) {
      const body = parts.pop()!;
      parts.push({ kind: 'look', body, behind: false, wanted: true, reach: 0 });
      this.take(token);
      parts.push(this.concat());
    }
    return parts.length === 1 ? parts[0]! : { kind: 'seq', parts };
  }

  private concat(): PatternNode {
    const parts: PatternNode[] = [];
    for (let token = this.peek(); token; token = this.peek()) {
      const { ch, magic, next } = token;
      if (magic && '|&)'.includes(ch)) break;
      if (magic && /[cCvmMVZ]/.test(ch)) {
        this.at = next;
        this.wasAtStart = false;
        if (ch === 'Z') this.ignoreMarks = true;
        else if (ch === 'c') this.caseAs = 'ignore';
        else if (ch === 'C') this.caseAs ??= 'match';
        else this.level = MAGIC[ch as keyof typeof MAGIC];
        continue;
      }
      parts.push(this.piece(token));
    }
    return parts.length === 1 ? parts[0]! : { kind: 'seq', parts };
  }

  private piece(token: Token): PatternNode {
    let node = this.atom(token);
    const multi = this.peek();
    if (!multi?.magic || !'*+=?{@'.includes(multi.ch)) return node;
    if (node.kind === 'edge' && '*+{'.includes(multi.ch)) fail(`E888: (NFA regexp) cannot repeat ${node.end ? '\\ze' : '\\zs'}`);
    this.take(multi);
    node = this.repeated(node, multi.ch);
    const more = this.peek();
    if (more?.magic && '*+=?{@'.includes(more.ch)) fail(ERRORS.twice);
    return node;
  }

  private repeated(body: PatternNode, multi: string): PatternNode {
    if (multi === '*') return { kind: 'repeat', body, min: 0, max: Infinity, greedy: true };
    if (multi === '+') return { kind: 'repeat', body, min: 1, max: Infinity, greedy: true };
    if (multi === '=' || multi === '?') return { kind: 'repeat', body, min: 0, max: 1, greedy: true };
    if (multi === '{') {
      const m = /^(\\?-)?(-?)(\d*)(,?)(\d*)\\?\}/.exec(this.text.slice(this.at)) ?? fail(`E554: Syntax error in ${this.shown('{')}...}`);
      this.at += m[0].length;
      let min = Number(m[3] || 0);
      let max = m[5] ? Number(m[5]) : m[4] || !m[3] ? Infinity : min;
      if (min > max) [min, max] = [max, min];
      // A second `-` turns the limits round once more, which leaves the lower one.
      if (m[2]) max = min;
      // No note has room for so many rounds.
      if (max > 1e7) max = Infinity;
      return { kind: 'repeat', body, min, max, greedy: !m[1] };
    }
    // A backslash before one of these changes nothing.
    const m = /^(\d*)\\?(?:(?:(<)\\?)?([=!])|>)/.exec(this.text.slice(this.at));
    if (!m) {
      const op = this.charAt(this.at + /^\d*<?(?:\\(?!$))?/.exec(this.text.slice(this.at))![0].length);
      return fail(`E869: (NFA regexp) Unknown operator '\\@${op && `${op}'`}`);
    }
    this.at += m[0].length;
    if (!m[3]) return { kind: 'atomic', body };
    if (m[2]) this.looksBack = true;
    return { kind: 'look', body, behind: m[2] === '<', wanted: m[3] === '=', reach: Number(m[1] || 0) || Infinity };
  }

  /** The rest of `\(…\)`, or of `\%(…\)` when it has no index. */
  private group(open: string, index: number | null): PatternNode {
    if (++this.depth > MOST_DEPTH) fail('E74: Command too complex');
    // Behind `\%(` a star is no star but in a very magic pattern.
    this.before = index === null && this.level !== MAGIC.v ? '%(' : '(';
    const body = this.either();
    const token = this.peek();
    if (!token) fail(`${index === null ? 'E53' : 'E54'}: Unmatched ${this.shown(open)}`);
    this.take(token!);
    this.depth--;
    if (index === null) return body.kind === 'seq' || body.kind === 'either' ? body : { kind: 'seq', parts: [body] };
    this.closed.add(index);
    return { kind: 'group', index, body };
  }

  private atom(token: Token): PatternNode {
    const { ch, magic, next } = token;
    this.take(token);
    if (!magic) return this.literal(ch);
    if ('^<>'.includes(ch)) this.looksBack = true;
    if (ch === '^') return LINE_START;
    if (ch === '$') return LINE_END;
    if (ch === '<') return { kind: 'place', holds: (scan, pos) => scan.wordStarts(pos) };
    if (ch === '>') return { kind: 'place', holds: (scan, pos) => scan.wordEnds(pos) };
    if (ch === 'n') {
      this.crossesLines = this.seeksBreak = true;
      return { kind: 'set', set: charSet(() => false, true) };
    }
    if (ch === '(') {
      const index = ++this.groups;
      if (index > 9) fail(`E872: (NFA regexp) Too many '('`);
      return this.group('(', index);
    }
    if (ch === '[') return this.collection(false);
    if (ch === '_') return this.withNewline();
    if (ch === '%') return this.percent();
    if (ch === 'z') {
      // A backslash before it changes nothing, but for the letters that are characters of their own then.
      if (/^\\[^ebrt]/.test(this.text.slice(this.at, this.at + 2))) this.at++;
      const which = this.charAt(this.at);
      if (/[1-9]/.test(which)) fail('E67: \\z1 - \\z9 not allowed here');
      if (which === '(') fail('E66: \\z( not allowed here');
      if (which !== 's' && which !== 'e') {
        fail(`E867: (NFA regexp) Unknown operator '\\z${which && `${which}'`}`);
      }
      this.at++;
      return { kind: 'edge', end: which === 'e' };
    }
    if (ch === '~') {
      if (this.lastPut === null) fail('E33: No previous substitute regular expression');
      if ((this.work += 10 * this.lastPut!.length) > 1_000_000) fail(TOO_MUCH);
      return { kind: 'seq', parts: Array.from(this.lastPut!, (one): PatternNode => ({ kind: 'char', code: cp(one) })) };
    }
    if (/[1-9]/.test(ch)) {
      const index = Number(ch);
      // Before its group only when something is looked for backwards further on.
      if (!this.closed.has(index) && !/@<[=!]/.test(this.text.slice(next))) fail(ERRORS.group);
      this.repeatsGroup = true;
      return { kind: 'again', index };
    }
    if ('*+=?{@'.includes(ch)) fail(ERRORS.nothing + ch);
    const has = CLASSES[ch]!;
    if (ch === '.' && startsMark(this.charAt(this.at))) return { kind: 'marked', code: null, marks: this.marks() };
    return { kind: 'set', set: charSet(has) };
  }

  private marks(): number[] {
    const marks: number[] = [];
    for (let mark = this.charAt(this.at); startsMark(mark); mark = this.charAt(this.at)) {
      marks.push(cp(mark));
      this.at += mark.length;
    }
    return marks;
  }

  private literal(ch: string): PatternNode {
    if (startsMark(ch)) return { kind: 'marked', code: null, marks: [cp(ch), ...this.marks()] };
    const marks = this.marks();
    return marks.length ? { kind: 'marked', code: cp(ch), marks } : { kind: 'char', code: cp(ch) };
  }

  /** `\_s`, `\_[a-z]`, `\_^`: with a line break too. */
  private withNewline(): PatternNode {
    // `\_\s` is `\_s`.
    if (this.charAt(this.at) === '\\' && this.at + 1 < this.text.length) this.at++;
    const ch = this.charAt(this.at) || fail('E865: (NFA) Regexp end encountered prematurely');
    this.at += ch.length;
    this.went(ch);
    if (ch === '^') this.looksBack = true;
    if (ch === '^') return LINE_START;
    if (ch === '$') return LINE_END;
    this.crossesLines = true;
    if (ch === '[') return this.collection(true);
    this.seeksBreak = true;
    const has = CLASSES[ch] ?? fail(`E877: (NFA regexp) Invalid character class: ${cp(ch)}`);
    return { kind: 'set', set: charSet(has, true) };
  }

  private percent(): PatternNode {
    // A backslash before it changes nothing.
    if (this.text[this.at] === '\\' && this.at + 1 < this.text.length) this.at++;
    const ch = this.charAt(this.at);
    const from = this.at;
    this.at += ch.length;
    this.went(ch);
    if (ch === '(') return this.group('%(', null);
    if (/^(?:\^|[<>]?[\d.])/.test(this.text.slice(from))) this.looksBack = true;
    if (ch === '^') return { kind: 'place', holds: (scan, pos) => scan.startsLine(pos) && !(scan.scene.count(scan.base + pos, 'l') > 1) };
    if (ch === '$') return { kind: 'place', holds: (scan, pos) => scan.base + pos === scan.scene.doc.length };
    if (ch === 'C') return { kind: 'repeat', body: { kind: 'set', set: charSet(isMark) }, min: 0, max: 1, greedy: true };
    if (ch === '[') return this.optionalAtoms();
    if (ch && 'dxuUo'.includes(ch)) {
      const code = this.charCode(ch) ?? fail(`E678: Invalid character after ${this.shown('%')}[dxouU]`);
      // No line has a line break in it, and no text a character beyond Unicode.
      // Only in a text of its own is a line break a character.
      if (code === 10) return { kind: 'set', set: charSet((one) => one === 10) };
      return code > 0x10ffff ? { kind: 'either', parts: [] } : this.literal(String.fromCodePoint(code));
    }
    const engine = /^#=([012])/.exec(this.text.slice(from));
    if (engine) fail(`E1281: Atom '\\%#=${engine[1]}' must be at the start of the pattern`);
    this.asksPlace = true;
    if (ch === '#') return { kind: 'place', holds: ({ base, scene }, pos) => scene.isCaret?.(base + pos) ?? base + pos === scene.caret };
    if (ch === 'V') return { kind: 'place', holds: (scan, pos) => scan.scene.selected(scan.base + pos) };
    // Vim names the character it could not go on with.
    const [, missing = ''] = /^[<>]?([lcv])/.exec(this.text.slice(from)) ?? [];
    if (missing) fail(`E1273: (NFA regexp) missing value in '\\%${missing}'`);
    const op = ch === '\\' ? ch : /^[<>]?(?:\d+|\.)?(?:\\(?!$))?([^]?)/u.exec(this.text.slice(from))![1];
    const m = /^([<>]?)(?:(\d+|\.)([lcv])|\\?'(.?))/u.exec(this.text.slice(from)) ?? fail(`E867: (NFA regexp) Unknown operator '\\%${op && `${op}'`}`);
    this.at = from + m[0].length;
    this.atStart = m[3] === 'l' && this.staysAtStart;
    const [, side, wanted, unit, mark] = m;
    const holds = (is: number, to: number) => (side === '<' ? is < to : side === '>' ? is > to : is === to);
    if (mark !== undefined) {
      return { kind: 'place', holds: ({ base, scene }, pos) => { const to = mark ? scene.mark(mark) : null; return to !== null && holds(base + pos, to); } };
    }
    return { kind: 'place', holds: ({ base, scene }, pos) => holds(scene.count(base + pos, unit!), wanted === '.' ? scene.count(scene.caret, unit!, true) : Number(wanted)) };
  }

  /** `\%[abc]`: as many of these as match, one after another. */
  private optionalAtoms(): PatternNode {
    const atoms: PatternNode[] = [];
    if (++this.depth > MOST_DEPTH) fail('E74: Command too complex');
    for (let token = this.peek(); ; token = this.peek()) {
      if (!token) fail(`E69: Missing ] after ${this.shown('%')}[`);
      // With a backslash before it too.
      if (token!.ch === ']') {
        this.take(token!);
        this.depth--;
        break;
      }
      if (token!.magic && '|&)'.includes(token!.ch)) fail(ERRORS.nothing + token!.ch);
      atoms.push(this.atom(token!));
    }
    if (!atoms.length) fail(`E70: Empty ${this.shown('%')}[]`);
    return { kind: 'some', parts: atoms };
  }

  /** The number behind `\%d`, `\%x`, `\%u`, `\%U`, `\%o`, or the same in `[]`. */
  private charCode(kind: string): number | null {
    const read = { d: /^\d+/, x: /^[\da-f]{1,2}/i, u: /^[\da-f]{1,4}/i, U: /^[\da-f]{1,8}/i, o: /^(?:[0-3]?[0-7]{1,2})/ }[kind]!;
    const digits = read.exec(this.text.slice(this.at))?.[0];
    if (!digits) return null;
    const code = Number.parseInt(digits, kind === 'd' ? 10 : kind === 'o' ? 8 : 16);
    if (code > 0x7fffffff) return null;
    this.at += digits.length;
    return code;
  }

  /** Where the `]` of a collection stands, or -1. */
  private closing(at: number): number {
    const { text } = this;
    if (!text.includes(']', at)) return -1;
    if (text[at] === '^') at++;
    if (text[at] === ']' || text[at] === '-') at++;
    while (at < text.length && text[at] !== ']') {
      if (++this.work > 1_000_000) fail(TOO_MUCH);
      const ch = this.charAt(at);
      if (ch === '-') at += text[at + 1] === ']' ? 1 : 1 + this.charAt(at + 1).length;
      else if (ch === '\\' && ']^-n\\rtebdoxuU'.includes(text[at + 1] ?? ' ')) at += 2;
      else at += ch === '[' ? NAMED_PART.exec(text.slice(at))?.[0].length ?? 1 : ch.length;
    }
    return at < text.length ? at : -1;
  }

  /** `[a-z]`, or a `[` when nothing closes it. */
  private collection(newline: boolean): PatternNode {
    const close = this.closing(this.at);
    if (close < 0) return { kind: 'char', code: 91 };
    const inverted = this.text[this.at] === '^';
    if (inverted) this.at++;
    const isAscii = isAsciiClass(this.text.slice(this.at, close));
    const tests: Array<(code: number) => boolean> = [];
    /** The letters in `[=a=]`, without their marks. */
    const alikes: string[] = [];
    const marked: PatternNode[] = [];
    const ranges: Array<[number, number]> = [];
    /** What a range could begin with. */
    let start: number | null = null;
    while (this.at < close) {
      const { text, at } = this;
      if (text[at] === '-' && start !== null) {
        // More of them change nothing, and one that ends the list stands for itself.
        while (text[this.at] === '-') this.at++;
        if (this.at === close) {
          ranges.push([45, 45]);
          break;
        }
        const named = NAMED_PART.exec(text.slice(this.at));
        if (named && named[3] === undefined) continue;
        const end = this.listed();
        if (start > end) fail('E944: Reverse range in character class');
        ranges.push([start, end]);
        start = null;
        continue;
      }
      const part = text[at] === '[' ? NAMED_PART.exec(text.slice(at)) : null;
      if (part) {
        this.at += part[0].length;
        const [, name, alike, single] = part;
        // `[x[.a.]-c]` is a range from the `x`.
        if (single && start !== null && text[this.at] === '-') continue;
        start = null;
        if (single && this.at < close) {
          // Vim does not look at what stands behind `[.a.]`, or takes an escape there instead of it.
          if (/^\\[\]^\-n\\rtebdoxuU]/.test(text.slice(this.at))) continue;
          // Only a `-` that ends the list counts all the same.
          if (text[this.at] !== '-' || this.at + 1 < close) this.at += this.charAt(this.at).length;
        }
        if (name) tests.push(NAMED[name]!);
        else if (alike) alikes.push(bareOf(alike));
        else ranges.push([(start = cp(single!)), start]);
        continue;
      }
      // Before a `-` it is the character 10 and no line break: `[\n-a]` is a range.
      if (text.startsWith('\\n', at) && text[at + 2] !== '-') {
        this.at += 2;
        if (!inverted) newline = this.crossesLines = true;
        start = null;
        continue;
      }
      start = this.listed();
      const marks = this.marks();
      if (marks.length) marked.push({ kind: 'marked', code: start, marks });
      else ranges.push([start, start]);
    }
    this.at = close + 1;
    const spelled = (code: number) => ranges.some(([from, to]) => code >= from && code <= to);
    const isAlike = (code: number) => alikes.length > 0 && alikes.includes(bareOf(String.fromCodePoint(code)));
    let folds: Set<number> | null = null;
    // Case counts for what is spelled out, not for the classes.
    const has = (code: number) => {
      if (spelled(code) || isAlike(code) || tests.some((test) => test(code))) return true;
      if (!this.foldsCase() || (isAscii && code > 127)) return false;
      folds ??= foldsOf(ranges);
      const fold = foldOf(code);
      const capital = cased(fold, 'upper');
      // `I` is not the capital of a dotless one here.
      const upper = foldOf(capital) === fold ? capital : fold;
      return isAlike(fold) || isAlike(upper) || folds.has(fold) || spelled(fold) || spelled(upper);
    };
    const set: PatternNode = { kind: 'set', set: lazySet(inverted ? not(has) : has, newline) };
    return marked.length && !inverted ? { kind: 'either', parts: [...marked, set] } : set;
  }

  /** Known only once the whole pattern is read. */
  private foldsCase(): boolean {
    return this.caseAs === null ? this.ignoreCase : this.caseAs === 'ignore';
  }

  /** The next character in `[]`: with a backslash before it another, but only some. */
  private listed(): number {
    const single = /^\[\.(.)\.\]/u.exec(this.text.slice(this.at));
    if (single) {
      this.at += single[0].length;
      return cp(single[1]!);
    }
    const ch = this.charAt(this.at);
    this.at += ch.length;
    if (ch !== '\\') return cp(ch);
    const next = this.text[this.at] ?? '';
    const from = this.at++;
    if (next && ']^-\\'.includes(next)) return cp(next);
    if (CONTROL[next] !== undefined) return CONTROL[next];
    const code = next && 'doxuU'.includes(next) ? this.charCode(next) : null;
    if (code !== null) return code;
    this.at = from;
    return 92;
  }
}

/**
 * Whether vim reads what stands in `[]` as `\l`, `\u`, `\a`, `\h` or `\w`: `[a-z]`, `[A-Z]`, both,
 * both with `_`, or all of it with the digits. No letter beyond ASCII is in these, whatever case does.
 */
function isAsciiClass(list: string): boolean {
  if (!/^(?:a-z|A-Z|0-9|_|\\n)+$/.test(list)) return false;
  const both = list.includes('a-z') && list.includes('A-Z');
  return list.includes('0-9') ? both && list.includes('_') : both || !list.includes('_');
}

/** What the letters in some ranges are compared by; long ranges, of letters without case, are left out. */
function foldsOf(ranges: Array<[number, number]>): Set<number> {
  const folds = new Set<number>();
  for (const [from, to] of ranges) if (to - from < 2000) for (let code = from; code <= to; code++) folds.add(foldOf(code));
  return folds;
}

/** A set whose table is made when it is first used: by then it is known whether case counts. Of a character beyond the table it is asked once. */
function lazySet(has: (code: number) => boolean, newline: boolean): CharSet {
  let made: Uint8Array | null = null;
  const known = new Map<number, boolean>();
  const other = (code: number) => {
    const before = known.get(code);
    if (before !== undefined) return before;
    const is = has(code);
    known.set(code, is);
    return is;
  };
  return { get ascii() { return (made ??= charSet(has, newline).ascii); }, other };
}

const LINE_START: PatternNode = { kind: 'place', holds: (scan, pos) => scan.startsLine(pos), lineStart: true };
const LINE_END: PatternNode = { kind: 'place', holds: (scan, pos) => scan.endsLine(pos) };

/** Goes over the pattern that begins at `from`, to `delim` or the end of `text`. It is `very` magic when its last `\v` or `\V` is a `\v`. A backslash stands before a delimiter at each place of `quoted`. */
export function skipPattern(text: string, from: number, delim: string, magic: boolean): { end: number; magic: boolean; very: boolean; quoted: number[] } {
  const quoted: number[] = [];
  let i = from;
  let very = false;
  for (; i < text.length && text[i] !== delim; i++) {
    const escaped = text[i] === '\\';
    if (escaped) i++;
    if (escaped && text[i] === delim) quoted.push(i - 1);
    // Without magic it is `\[` that begins a collection. Vim heeds only `\v` and `\V` here.
    if (escaped && (text[i] === 'v' || text[i] === 'V')) magic = very = text[i] === 'v';
    else if (text[i] === '[' && escaped !== magic) {
      // The delimiter is plain text in `[...]`.
      i++;
      if (text[i] === '^') i++;
      if (text[i] === ']' || text[i] === '-') i++;
      while (i < text.length && text[i] !== ']') {
        if (text[i] === '[') i += NAMED_PART.exec(text.slice(i))?.[0].length ?? 1;
        else if (text[i] === '-') i += text[i + 1] === ']' ? 1 : 2;
        else i += text[i] === '\\' && ']^-n\\rtebdoxuU'.includes(text[i + 1] ?? ' ') ? 2 : 1;
      }
    }
  }
  return { end: Math.min(i, text.length), magic, very, quoted };
}

/** What `:sm` or `:sno` puts before its pattern, behind a choice of engine. Nobody types `\m\M`, so it is told from a typed `\M`. */
export const madeMagic = (pattern: string, magic: boolean): string => pattern.replace(/^(?:\\%#=[0-2])?/, (engine) => `${engine}${magic ? '\\m' : '\\m\\M'}`);

/** Whether 'smartcase' sees a capital in a pattern. One behind a backslash is none, but in a very magic pattern only one behind `%` or `_` is not. */
export function hasCapital(asked: string, magic: boolean): boolean {
  const pattern = asked.replace('\\m\\M', '');
  const { very } = skipPattern(pattern, 0, '', magic);
  for (let i = 0; i < pattern.length; i++) {
    const ch = String.fromCodePoint(pattern.codePointAt(i)!);
    if (very ? /[%_]/.test(ch) : ch === '\\') i += !very && /[_%]/.test(pattern[i + 1] ?? '') ? 2 : 1;
    else if (ch.length > 1 || ch > '\x7f' ? cased(cp(ch), 'lower') !== cp(ch) : isUpper(cp(ch))) return true;
    else i += ch.length - 1;
  }
  return false;
}

export function readPattern(pattern: string, options: { magic: boolean; ignoreCase: boolean; lastPut: string | null }): ParsedPattern {
  return new PatternReader(pattern, options.magic ? MAGIC.m : MAGIC.M, options.ignoreCase, options.lastPut).read();
}
