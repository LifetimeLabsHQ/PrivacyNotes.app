import { asFloat, asNumber, asText, byBytes, charOf, type Characters, type ExpressionScope, finderIn, functionsWith, isText, LARGEST, orderOf, readNumber, type Value, whole, withRoom } from './exprFunctions';
import { keyText } from './keyNotation';

export type { ExpressionScope };

/**
 * Expressions as `<C-r>=`, `"=`, `@=`, `:put =`, `:let` and `\=` take them: numbers, strings and parts of
 * them, registers, options, brackets, vim's operators, and the functions in `functionsWith`. There are no
 * lists and no variables, and nothing of it runs as script.
 */
const FUNCTIONS = functionsWith(evaluate, (text, scope) => {
  const reader = new Reader(text, scope);
  let v: Value;
  try {
    v = reader.whole();
  } catch (error) {
    const invalid = `E15: Invalid expression: "${text.trimStart()}"`;
    throw new Error(error instanceof NoValue ? invalid : andSo(error as Error, invalid));
  }
  const end = text.slice(0, reader.at).trimEnd().length;
  if (end < text.length) throw new Error(leftOver(text, end));
  return v;
});

/** There is no value where one has to be. */
class NoValue extends Error {}

/** Vim goes on for a thousand. Here the script's own stack ends before that. */
const MOST_NESTED = 200;

/** Each function around a fault has something to say as well, which is enough at some point. */
const andSo = ({ message }: Error, more: string) => (message.length > 2000 ? message : `${message}\n${more}`);

class Reader {
  at = 0;
  private depth: number;
  constructor(readonly text: string, private readonly scope: ExpressionScope) {
    this.depth = scope.depth ?? 0;
  }

  /** Of a number that is none, and of arguments, Vim says nothing in a part that is not run. */
  private fail(silent = false): never {
    const rest = this.text.slice(this.at);
    const invalid = `E15: Invalid expression: "${(silent ? '' : rest) || this.text}"`;
    throw silent ? new NoValue(invalid) : /^(?:,|$)/.test(rest) ? new NoValue(invalid) : new Error(invalid);
  }

  private take(pattern: RegExp): string | null {
    const found = pattern.exec(this.text.slice(this.at))?.[0];
    if (found === undefined) return null;
    this.at += found.length;
    return found;
  }

  private blanks(): void {
    this.take(/^[ \t]*/);
  }

  /** Above nothing: what is behind `? :` and not taken is read, and not run. */
  private idle = 0;

  private read(run: () => Value, idle: boolean): Value {
    this.idle += Number(idle);
    try {
      return run();
    } finally {
      this.idle -= Number(idle);
    }
  }

  private isYes(v: Value): boolean {
    return this.idle === 0 && asNumber(v) !== 0n;
  }

  /** `a ? b : c` and `a ?? b`, and `||`, `&&` and the comparisons, which bind tighter in this order. */
  whole(): Value {
    if (++this.depth > MOST_NESTED) throw new Error(`E1169: Expression too recursive: ${this.text.slice(this.at)}`);
    const { idle } = this;
    let found: Value | undefined;
    for (;;) {
      const test = this.either();
      let yes: boolean;
      let then = test;
      if (this.take(/^\?\?/) !== null) yes = isText(test) ? test.length > 0 : Number(test) !== 0;
      else if (this.take(/^\?/) !== null) {
        yes = this.isYes(test);
        then = this.read(() => this.whole(), !yes);
        if (this.take(/^:/) === null) throw new Error("E109: Missing ':' after '?'");
      } else {
        this.idle = idle;
        this.depth--;
        return found ?? test;
      }
      // The rest is only read.
      if (yes) {
        found ??= then;
        this.idle++;
      }
    }
  }

  private either(): Value {
    let left = this.both();
    while (this.take(/^\|\|/) !== null) {
      const yes = this.isYes(left);
      const right = this.read(() => this.both(), yes);
      left = yes || this.isYes(right) ? 1n : 0n;
    }
    return left;
  }

  private both(): Value {
    let left = this.comparison();
    while (this.take(/^&&/) !== null) {
      const no = !this.isYes(left);
      const right = this.read(() => this.comparison(), no);
      left = !no && this.isYes(right) ? 1n : 0n;
    }
    return left;
  }

  private comparison(): Value {
    const left = this.shifted();
    const op = this.take(/^(?:[=!][=~]|[<>]=?|is(?:not)?(?!\w))[#?]?/);
    if (op === null) return left;
    const right = this.shifted();
    if (this.idle > 0) return 0n;
    if (op[1] === '~') {
      const fold = op.endsWith('?') || (!op.endsWith('#') && !!this.scope.option('ignorecase'));
      const found = finderIn(this.scope, asText(left).join(''), asText(right).join(''), fold)(0);
      return (found !== null) === op.startsWith('=') ? 1n : 0n;
    }
    // `is` tells the kinds of value apart too.
    if (op.startsWith('is') && (typeof left !== typeof right)) return op.startsWith('isnot') ? 1n : 0n;
    let order: number;
    if (isText(left) && isText(right)) {
      const folds = op.endsWith('?') || (!op.endsWith('#') && !!this.scope.option('ignorecase'));
      order = orderOf(left, right, folds);
    } else if (typeof left === 'number' || typeof right === 'number') {
      if (isText(left) || isText(right)) throw new Error('E892: Using a String as a Float');
      const [a, b] = [asFloat(left), asFloat(right)];
      order = a === b ? 0 : a > b ? 1 : a < b ? -1 : NaN;
    }
    else order = Number(asNumber(left) > asNumber(right)) - Number(asNumber(left) < asNumber(right));
    const holds = { '=': order === 0, '!': order !== 0, '<': order < 0, '>': order > 0, i: (order === 0) !== op.startsWith('isnot') }[op[0]!]!;
    return holds || (/^[<>]=/.test(op) && order === 0) ? 1n : 0n;
  }

  private shifted(): Value {
    let left = this.sum();
    for (;;) {
      const op = this.take(/^(?:<<|>>)/);
      if (op === null) return left;
      const none = 'E1282: Bitshift operands must be numbers';
      if (this.idle === 0 && typeof left !== 'bigint') throw new Error(none);
      const by = this.sum();
      if (this.idle > 0) continue;
      if (typeof left !== 'bigint' || typeof by !== 'bigint') throw new Error(none);
      if (by < 0n) throw new Error('E1283: Bitshift amount must be a positive number');
      const bits = BigInt.asUintN(64, left);
      left = by > 63n ? 0n : whole(op === '<<' ? bits << by : bits >> by);
    }
  }

  /** `+`, `-`, `.` and `..`, from left to right. */
  private sum(): Value {
    let left = this.product(false);
    /** What is joined so far, which one after another is put behind. */
    let joined: string[] | null = null;
    for (;;) {
      const op = this.take(/^(?:[+-]|\.\.?)/);
      if (op === null) return left;
      const right = this.product(op.startsWith('.'));
      if (this.idle > 0) continue;
      if (op.startsWith('.')) {
        const more = asText(right);
        joined ??= [...asText(left)];
        withRoom(joined.length + more.length);
        for (const ch of more) joined.push(ch);
        left = joined;
        continue;
      }
      joined = null;
      if (typeof left === 'number' || typeof right === 'number') {
        const [a, b] = [asFloat(left), asFloat(right)];
        left = op === '+' ? a + b : a - b;
      } else left = whole(op === '+' ? asNumber(left) + asNumber(right) : asNumber(left) - asNumber(right));
    }
  }

  /** `*`, `/` and `%`. It takes the blanks behind it as well, so that all above it finds its sign at once. */
  private product(joined: boolean): Value {
    let left = this.unary(joined);
    for (;;) {
      this.blanks();
      const op = this.take(/^[*/%]/);
      if (op === null) return left;
      const right = this.unary(false);
      if (this.idle > 0) continue;
      if (typeof left === 'number' || typeof right === 'number') {
        if (op === '%') throw new Error("E804: Cannot use '%' with Float");
        left = op === '*' ? asFloat(left) * asFloat(right) : asFloat(left) / asFloat(right);
        continue;
      }
      const [a, b] = [asNumber(left), asNumber(right)];
      if (op === '*') left = whole(a * b);
      else if (b === 0n) left = op === '%' ? 0n : a === 0n ? -LARGEST - 1n : a < 0n ? -LARGEST : LARGEST;
      else if (op === '/' && b === -1n && a === -LARGEST - 1n) left = LARGEST;
      else left = whole(op === '/' ? a / b : a % b);
    }
  }

  private unary(joined: boolean): Value {
    const ops: string[] = [];
    let signs: string | null;
    for (;;) {
      this.blanks();
      // A sign belongs to the number, whatever stands behind it: `-5->abs()`.
      signs = this.take(/^[-+][-+ \t]*(?=\d)/);
      const op = signs === null ? this.take(/^[!+-]/) : null;
      if (op === null) break;
      ops.push(op);
    }
    let v = this.primary(joined);
    if (signs !== null && this.idle === 0 && signs.replace(/[^-]/g, '').length % 2 === 1) v = typeof v === 'number' ? -v : whole(-asNumber(v));
    v = this.partsOf(v);
    if (this.idle > 0) return v;
    for (const op of ops.reverse()) {
      if (op === '!') v = typeof v === 'number' ? (v === 0 ? 1n : 0n) : asNumber(v) === 0n ? 1n : 0n;
      else if (typeof v === 'number') v = op === '-' ? -v : v;
      else v = op === '-' ? whole(-asNumber(v)) : asNumber(v);
    }
    return v;
  }

  /** What stands right behind a value: `[1]`, `[1:2]` and `->name()`. */
  private partsOf(all: Value): Value {
    let v = all;
    for (;;) {
      if (this.take(/^\[/) !== null) v = this.part(v);
      else if (this.take(/^[ \t]*->/) !== null) v = this.method(v);
      else return v;
    }
  }

  /** What stands behind `->`: a name and its parenthesis, with no blanks. */
  private method(v: Value): Value {
    const rest = this.text.slice(this.at);
    const [name = ''] = /^\w*/.exec(rest)!;
    if (/^(?:[ \t]|\w+[ \t]+\()/.test(rest)) throw new Error('E274: No white space allowed before parenthesis');
    if (name === '') throw new Error(`E15: Invalid expression: "${rest}"\nE260: Missing name after ->`);
    if (rest[name.length] === '(') return this.call([v]);
    throw new Error(rest.includes('(') ? `E121: Undefined variable: ${name}` : `E107: Missing parentheses: ${rest}`);
  }

  /** `[1]` and `[1:2]`, counted in bytes. */
  private part(v: Value): Value {
    const index = (end: RegExp, otherwise: number): number => {
      this.blanks();
      if (end.test(this.text.slice(this.at))) return otherwise;
      const n = this.whole();
      return this.idle > 0 ? 0 : Number(asNumber(n));
    };
    if (this.idle === 0 && typeof v === 'number') throw new Error('E806: Using a Float as a String');
    const first = index(/^:/, 0);
    const isSlice = this.take(/^:/) !== null;
    const last = isSlice ? index(/^\]/, -1) : first;
    const isClosed = this.take(/^\]/) !== null;
    if (this.idle > 0) return isClosed ? 0n : this.fail(true);
    if (!isClosed) throw new Error("E111: Missing ']'");
    const text = asText(v).join('');
    if (!isSlice) return [...byBytes(text, first, first + 1)];
    const size = new TextEncoder().encode(text).length;
    const from = first < 0 ? Math.max(0, size + first) : first;
    const to = last < 0 ? size + last + 1 : last + 1;
    return [...byBytes(text, from, to)];
  }

  /** `joined`: behind a `.`, where `2.3` are two numbers. */
  private primary(joined: boolean): Value {
    const rest = this.text.slice(this.at);
    const float = joined ? null : /^\d+\.\d+(?:[eE][+-]?\d+)?(?![\w.])/.exec(rest)?.[0];
    if (float) {
      this.at += float.length;
      return Number(float);
    }
    if (/^\d/.test(rest)) {
      const { value, length } = readNumber(rest);
      if (/^[0-9a-zA-Z]/.test(rest.slice(length))) return this.fail(this.idle > 0);
      this.at += length;
      return value;
    }
    if (rest.startsWith('(')) {
      this.at++;
      const v = this.whole();
      if (this.take(/^\)/) === null) throw new Error("E110: Missing ')'");
      return v;
    }
    if (rest.startsWith("'")) {
      const quoted = this.take(/^'(?:[^']|'')*'(?!')/);
      if (quoted === null) throw new Error(`E115: Missing single quote: ${rest}`);
      return [...quoted.slice(1, -1).replace(/''/g, "'")];
    }
    if (rest.startsWith('"')) return this.quoted();
    const register = this.take(/^@.?/su);
    if (register !== null) return [...(this.scope.register(register.slice(1) || '"') ?? '')];
    // The app has no environment: every name is one that is not set.
    if (this.take(/^\$\w+/) !== null) return [];
    if (/^&(?!(?:[gl]:)?[a-zA-Z])/.test(rest) || /^&[gl]:(?![a-zA-Z])/.test(rest)) throw new Error(`E112: Option name missing: ${rest}`);
    const option = this.take(/^&(?:[gl]:)?[a-zA-Z]+/);
    if (option !== null) {
      const v = this.scope.option(option.replace(/^&(?:[gl]:)?/, ''));
      if (v === undefined && this.idle > 0) return 0n;
      if (v === undefined) throw new Error(`E113: Unknown option: ${option.replace(/^&(?:[gl]:)?/, '')}`);
      return typeof v === 'string' ? [...v] : BigInt(v);
    }
    return this.call();
  }

  private call(args: Value[] = []): Value {
    const { at: from, idle } = this;
    const given = args.length;
    const name = this.take(/^(?:[a-z]:)?[a-z_]\w*/i);
    if (name === null) return this.fail();
    if (this.take(/^[ \t]*\(/) === null) {
      if (this.idle > 0) return 0n;
      throw new Error(`E121: Undefined variable: ${name}`);
    }
    const wrong = () => `E116: Invalid arguments for function ${this.text.slice(from)}`;
    for (this.blanks(); this.take(/^\)/) === null; this.blanks()) {
      if (this.at === this.text.length || (args.length > given && this.take(/^,/) === null)) {
        if (this.idle > 0) return this.fail(true);
        throw new Error(wrong());
      }
      // A comma may stand behind the last one too.
      this.blanks();
      if (args.length > given && this.take(/^\)/) !== null) break;
      try {
        args.push(this.whole());
      } catch (error) {
        if (idle > 0) throw error;
        throw new Error(error instanceof NoValue ? wrong() : andSo(error as Error, wrong()));
      }
    }
    if (this.idle > 0) return 0n;
    const known = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
    if (!known) throw new Error(`E117: Unknown function: ${name}`);
    const [least, most, run, base] = known;
    if (given && most === 0) throw new Error(`E276: Cannot use function as a method: ${name}`);
    if (given && base === 2) args.splice(0, 2, ...args.slice(0, 2).reverse());
    if (args.length < (given ? base ?? least : least)) throw new Error(`E119: Not enough arguments for function: ${name}`);
    if (args.length > most) throw new Error(`E118: Too many arguments for function: ${name}`);
    return run({ ...this.scope, depth: this.depth }, args);
  }

  /** A string in double quotes, with vim's escapes. It goes no further than a character with the number 0. */
  private quoted(): Characters {
    const out: string[] = [];
    let end = Infinity;
    const code = (n: number) => {
      if (n === 0) end = Math.min(end, out.length);
      out.push(...keyText(charOf(BigInt(Math.min(n, 0x10ffff)))));
    };
    const from = this.at++;
    for (;;) {
      const ch = this.take(/^[^]/u);
      if (ch === null) throw new Error(`E114: Missing double quote: ${this.text.slice(from)}`);
      if (ch === '"') return out.slice(0, end);
      if (ch !== '\\') {
        out.push(ch);
        continue;
      }
      const key = this.take(/^<[^<>\s]+>/);
      if (key !== null) {
        const named = keyText(key);
        const isKey = named.length === 1;
        // Of what names no key only the `\` goes, and the escapes in it are read like any other.
        if (!isKey) this.at -= key.length - 1;
        // A number right behind it is text of its own.
        out.push(isKey ? named[0]! : '<');
        continue;
      }
      const hex = this.take(/^(?:[xX][0-9a-fA-F]{1,2}|u[0-9a-fA-F]{1,4}|U[0-9a-fA-F]{1,8})/);
      const octal = hex === null ? this.take(/^[0-7]{1,3}/) : null;
      if (hex !== null) code(Number.parseInt(hex.slice(1), 16));
      else if (octal !== null) code(Number.parseInt(octal, 8) & 255);
      else {
        const letter = this.take(/^[^]/u);
        if (letter === null) throw new Error(`E114: Missing double quote: ${this.text.slice(from)}`);
        out.push(...keyText({ n: '\n', t: '\t', r: '\r', e: '\x1b', b: '\b', f: '\f' }[letter] ?? letter));
      }
    }
  }
}

/**
 * What the expression at the start of `text` gives, as text, and where it ends. Throws an error with
 * vim's message when it is none.
 */
export function readExpression(text: string, scope: ExpressionScope): { value: Characters; end: number; isFloat: boolean } {
  const reader = new Reader(text, scope);
  const v = reader.whole();
  return { value: asText(v), end: reader.at, isFloat: typeof v === 'number' };
}

/** The same for a text that is nothing else. A `|` or `"` ends it, as it ends a command. */
export function evaluate(text: string, scope: ExpressionScope): Characters {
  const { value, end } = readExpression(text, scope);
  if (end < text.length && !/[|"]/.test(text[end]!)) throw new Error(leftOver(text, end));
  return value;
}

const leftOver = (text: string, at: number) => `E488: Trailing characters: ${text.slice(at)}`;
