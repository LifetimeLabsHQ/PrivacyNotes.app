/**
 * Table formulas: the engine, with no editor and no DOM anywhere in it.
 *
 * A formula IS the cell's text. The note on disk keeps `=SUM(B2:B7)`, and
 * whoever draws the table paints the number over it. That is the only shape a
 * pipe table can carry: a GFM cell holds text and nothing else, so an
 * attribute on the cell node would not merely be dropped - it would push the
 * whole table out of `tableIsPipeSerializable` in editorTables.ts and store it
 * as a raw HTML blob from the next save onwards.
 *
 * Keeping the formula in the text buys three more things. The document needs
 * no schema change, so nothing migrates. The source cannot be lost, because
 * the source is all there is. And the drawn number can follow the reader's
 * language, because the stored bytes never hold a formatted result.
 *
 * Two callers draw from this one engine: the editor plugin
 * (editorTableFormula.ts) and the export renderer (markdownRender.ts), which
 * never loads TipTap. Both hand it the same thing, a grid of cell strings, and
 * get back a grid of results.
 *
 */

/** A1 reference: column letters then a row number, as Capacities writes them. */
const REF_RE = /^([A-Za-z]+)(\d+)$/;

/**
 * What counts as a number in a cell.
 *
 * Deliberately narrow. `1,234.50` is accepted because a budget table is the
 * reported use and that is how English writes one; the comma must sit in
 * strict groups of three, so a German `1.234,56` fails the test and is SKIPPED
 * rather than read as 1.234. A skipped cell gives a total that is visibly too
 * low. A tolerant parser that guessed the separator would give a total that
 * looks right and is wrong, which is the worse failure by a long way.
 *
 * A leading or trailing currency symbol is allowed for the same reason: a
 * column of `$1,200` is the common case and nothing about it is ambiguous.
 * A minus sign may sit on either side of a leading symbol: `-$400` and
 * `$-400` are both -400 (#853). The group keeps the minus when the symbol
 * after it is dropped.
 */
const CURRENCY = /^(-?)[$€£¥]\s?|\s?[$€£¥]$/g;
const NUMBER_RE = /^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/;

/**
 * The function set, matching Capacities name for name.
 *
 * Matching their list is what makes a Capacities importer a straight mapping
 * rather than a formula rewrite, so a name here is their name even where
 * another spreadsheet would call it something else: `AVG`, not Excel's
 * `AVERAGE`, and `CEIL`, not Excel's `CEILING`. `AVERAGE` is accepted as well,
 * because it is what a person types.
 *
 * Capacities documents the names and nothing else. Its behaviour was measured
 * on a real Capacities Pro account (lab run 2026-11-19, 41 formulas). Where
 * Capacities gives a number that the maths does not, these rules keep the
 * mathematical one, because a wrong one is a silently wrong number rather
 * than a failure. Capacities exports a formula as its result, so no imported
 * formula depends on its quirks:
 *
 * - `LOG` is base 10 (`LOG(100)` is 2), as on a calculator and in Excel.
 *   Capacities gives the natural log. A second argument gives another base,
 *   so `LOG(x, E)` is the natural log.
 * - `ROUND` rounds half away from zero, so -2.5 rounds to -3 (Capacities
 *   uses `Math.round` and gives -2). A second argument gives decimal places.
 * - `COUNT` counts the numbers in its arguments. Capacities counts every
 *   cell a range covers, text and empty ones too.
 * - `CEIL` and `FLOOR` are plain `Math.ceil` and `Math.floor`, which is what
 *   Capacities describes. Excel's own CEILING and FLOOR take a significance
 *   argument and return an error without one, and that is NOT what is wanted.
 *
 */

/** Takes every value in its arguments, ranges flattened. Non-numeric cells never arrive. */
const AGGREGATES: Record<string, (values: number[]) => number | null> = {
  SUM: (v) => v.reduce((a, b) => a + b, 0),
  PRODUCT: (v) => (v.length ? v.reduce((a, b) => a * b, 1) : null),
  AVG: (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null),
  AVERAGE: (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null),
  MEDIAN: (v) => {
    if (!v.length) return null;
    const sorted = v.sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  },
  MIN: (v) => (v.length ? v.reduce((a, b) => Math.min(a, b)) : null),
  MAX: (v) => (v.length ? v.reduce((a, b) => Math.max(a, b)) : null),
  COUNT: (v) => v.length,
};

/**
 * Takes a fixed count of single values. A range handed to one of these is a
 * mistake rather than a shorthand, so it fails instead of quietly using the
 * first cell.
 */
const SCALARS: Record<string, { min: number; max: number; fn: (args: number[], random: () => number) => number | null }> = {
  ABS: { min: 1, max: 1, fn: ([x]) => Math.abs(x!) },
  SQRT: { min: 1, max: 1, fn: ([x]) => (x! < 0 ? null : Math.sqrt(x!)) },
  SIGN: { min: 1, max: 1, fn: ([x]) => Math.sign(x!) },
  CEIL: { min: 1, max: 1, fn: ([x]) => Math.ceil(x!) },
  FLOOR: { min: 1, max: 1, fn: ([x]) => Math.floor(x!) },
  ROUND: {
    min: 1,
    max: 2,
    fn: ([x, digits]) => {
      const places = digits === undefined ? 0 : Math.trunc(digits);
      if (places < 0 || places > 15) return null;
      return Number(x!.toFixed(places));
    },
  },
  LOG: {
    min: 1,
    max: 2,
    fn: ([x, base]) => {
      if (x! <= 0) return null;
      if (base === undefined) return Math.log10(x!);
      if (base <= 0 || base === 1) return null;
      return Math.log(x!) / Math.log(base);
    },
  },
  RAND: { min: 0, max: 0, fn: (_args, random) => random() },
};

/**
 * RAND has to hold still.
 *
 * Every other function is a pure reading of the grid, so re-running the whole
 * evaluation on each keystroke and each caret move costs nothing visible.
 * RAND has no inputs, so the same re-run would re-roll it constantly and the
 * number would never settle long enough to read. Each call site therefore
 * keeps its roll, keyed by the cell it sits in, the formula text and which
 * RAND in that formula it is. The number is then stable while the note is
 * open and rolls again on reload, which is the closest thing to a sensible
 * answer for a function whose honest output changes every time it is asked.
 *
 * The cap exists because the key includes the formula TEXT, so every
 * keystroke inside a formula containing RAND writes a new entry.
 */
const randomRolls = new Map<string, number>();

function stableRandom(key: string): number {
  const held = randomRolls.get(key);
  if (held !== undefined) return held;
  if (randomRolls.size > 500) randomRolls.clear();
  const rolled = Math.random();
  randomRolls.set(key, rolled);
  return rolled;
}

/**
 * Usable bare (`=PI*2`), as Capacities writes them, and as a call (`=PI()`),
 * which Capacities refuses and we accept because it is what a person types.
 */
const CONSTANTS: Record<string, number> = {
  PI: Math.PI,
  E: Math.E,
  TAU: Math.PI * 2,
  // The golden ratio. Excel's PHI is the normal distribution's density
  // function and returns a completely different number under the same name,
  // which is why no Excel function library can be used here as-is.
  PHI: (1 + Math.sqrt(5)) / 2,
};

/** Every name the parser knows, for the insert menu and for error messages. */
export const FORMULA_NAMES: readonly string[] = [
  ...Object.keys(AGGREGATES),
  ...Object.keys(SCALARS),
  ...Object.keys(CONSTANTS),
];

export type FormulaCurrency = { symbol: string; position: 'prefix' | 'suffix'; space: boolean };
type FormulaValue = { value: number; currency?: FormulaCurrency };
export type FormulaResult = FormulaValue | { error: true };

function amount(value: number, currency?: FormulaCurrency): FormulaValue {
  return currency ? { value, currency } : { value };
}

/** A cell's text is a formula when it starts with `=` and carries something after it. */
export function isFormulaText(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 1 && trimmed.startsWith('=');
}

// Keep number recognition and currency inference on the same input grammar.
function cellAmount(text: string): FormulaValue | null {
  const raw = text.trim();
  const cleaned = raw.replace(CURRENCY, '$1');
  if (!NUMBER_RE.test(cleaned)) return null;
  const value = Number(cleaned.replace(/,/g, ''));
  if (!Number.isFinite(value)) return null;
  if (cleaned === raw) return { value };
  const marks = raw.match(CURRENCY);
  if (marks?.length !== 1) return { value };
  const mark = marks[0]!;
  return amount(value, {
    symbol: mark.replace('-', '').trim(),
    position: raw.startsWith(mark) ? 'prefix' : 'suffix',
    space: /\s/.test(mark),
  });
}

export function cellNumber(text: string): number | null {
  return cellAmount(text)?.value ?? null;
}

export function cellCurrency(text: string): FormulaCurrency | null {
  return cellAmount(text)?.currency ?? null;
}

/** Bijective base 26: A is 0, Z is 25, AA is 26. */
function columnIndex(letters: string): number {
  let index = 0;
  for (const ch of letters.toUpperCase()) index = index * 26 + (ch.charCodeAt(0) - 64);
  return index - 1;
}

export function columnLetters(index: number): string {
  let letters = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

const MAX_SOURCE = 8192;
const MAX_TOKENS = 2048;
const MAX_ARGS = 256;
const MAX_DEPTH = 64;
const MAX_VISITS = 100_000;

export type TableStructureEdit =
  | { kind: 'insertRow'; at: number }
  | { kind: 'deleteRow'; at: number; count: number }
  | { kind: 'insertCol'; at: number }
  | { kind: 'deleteCol'; at: number; count: number };

type Reference = { row: number; col: number };

// Keep the spelling of untouched coordinates, including spaces around a colon.
function mapReferences(source: string, change: (a: Reference, b?: Reference) => void): string {
  const reference = /"[^"]*"|\b([a-z]+)(\d+)\b(?:(\s*:\s*)([a-z]+)(\d*)\b)?(?!\s*\()/gi;
  const write = ({ row, col }: Reference, letters: string, digits: string) => {
    if (col !== columnIndex(letters) && Number.isSafeInteger(col)) {
      const next = columnLetters(col);
      letters = letters === letters.toLowerCase() ? next.toLowerCase() : next;
    }
    if (digits && row !== Number(digits) - 1 && Number.isSafeInteger(row)) digits = String(row + 1);
    return letters + digits;
  };
  return source.replace(reference, (match, col, row, colon, endCol, endRow) => {
    if (!col) return match;
    const a = { row: Number(row) - 1, col: columnIndex(col) };
    const b = colon ? { row: endRow ? Number(endRow) - 1 : Infinity, col: columnIndex(endCol) } : undefined;
    change(a, b);
    return write(a, col, row) + (b ? colon + write(b, endCol, endRow) : '');
  });
}

export function rewriteFormulaForEdit(source: string, edit: TableStructureEdit): string {
  if (!isFormulaText(source) || source.length > MAX_SOURCE) return source;
  const rows = edit.kind === 'insertRow' || edit.kind === 'deleteRow';
  const axis = rows ? 'row' : 'col';
  const { at } = edit;
  return mapReferences(source, (a, b) => {
    if (!b) {
      if ('count' in edit) {
        if (a[axis] >= at + edit.count) a[axis] -= edit.count;
      } else if (a[axis] >= at) a[axis]++;
      return;
    }
    const [lo, hi] = a[axis] <= b[axis] ? [a, b] : [b, a];
    if ('count' in edit) {
      const end = at + edit.count;
      if (at <= lo[axis] && end > hi[axis]) return;
      if (lo[axis] >= at) lo[axis] = lo[axis] >= end ? lo[axis] - edit.count : at;
      if (hi[axis] >= at) hi[axis] = hi[axis] >= end ? hi[axis] - edit.count : at - 1;
    } else {
      // A row total must stay on one row when the next row is added, and vice versa.
      const other = rows ? 'col' : 'row';
      const extend = lo[axis] < hi[axis] || a[other] === b[other];
      if (at <= lo[axis]) lo[axis]++;
      if (at <= hi[axis] || (at === hi[axis] + 1 && extend)) hi[axis]++;
    }
  });
}

export function carryRowFormulas(sourceRowCells: readonly string[], fromRow: number, toRow: number): (string | null)[] {
  const result = Array<string | null>(sourceRowCells.length).fill(null);
  for (const [index, source] of sourceRowCells.entries()) {
    if (!isFormulaText(source)) continue;
    if (source.length > MAX_SOURCE) return result.fill(null);
    let referenced = false;
    let summary = false;
    const next = mapReferences(source, (a, b) => {
      referenced = true;
      if (a.row !== fromRow || (b && b.row !== fromRow)) summary = true;
      a.row = toRow;
      if (b) b.row = toRow;
    });
    if (summary) return result.fill(null);
    if (referenced) result[index] = next;
  }
  return result;
}

type Token = { kind: 'num'; value: number } | { kind: 'ref'; row: number; col: number } | { kind: 'name'; value: string } | { kind: 'op'; value: string };

/**
 * Split a formula into tokens, or return null on any character we do not know.
 *
 * Returning null rather than throwing keeps one failure mode: the caller draws
 * the cell's own text, which is exactly what a reader without the feature
 * sees.
 */
function tokenize(source: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (tokens.length >= MAX_TOKENS) throw new FormulaLimit();
    if ('+-*/^(),:'.includes(ch)) {
      tokens.push({ kind: 'op', value: ch });
      i++;
      continue;
    }
    const number = /^(\d+(\.\d+)?|\.\d+)/.exec(source.slice(i));
    if (number) {
      tokens.push({ kind: 'num', value: Number(number[0]) });
      i += number[0].length;
      continue;
    }
    const word = /^[A-Za-z]+\d*/.exec(source.slice(i));
    if (!word) return null;
    const ref = REF_RE.exec(word[0]);
    // A word with a row number on it is a cell; a bare word is a function
    // name. `SUM` and `B2` are told apart by nothing else, which is why a
    // function may never end in a digit.
    tokens.push(ref ? { kind: 'ref', row: Number(ref[2]) - 1, col: columnIndex(ref[1]!) } : { kind: 'name', value: word[0].toUpperCase() });
    i += word[0].length;
  }
  return tokens;
}

/** Thrown inside the parser and the walk, never out of this module. */
class FormulaFailure extends Error {}

// A limit must reach dependent totals so they cannot skip a failed input.
class FormulaLimit extends Error {}
class CycleError extends Error {}

// A conflict must survive later inputs in the same sum, even if their symbols agree.
function combineCurrency(left: FormulaCurrency | null | undefined, right?: FormulaCurrency) {
  if (left === null || (left && right && left.symbol !== right.symbol)) return null;
  return left ?? right;
}

/**
 * Recursive-descent parser and evaluator in one pass.
 *
 * One pass is enough because nothing here re-reads a sub-expression: there is
 * no assignment, no condition and no loop in the grammar. Building an AST
 * first would be a second representation with no reader.
 */
class Evaluator {
  private pos = 0;

  constructor(
    private readonly tokens: Token[],
    private readonly scalar: (row: number, col: number) => FormulaValue,
    private readonly range: (a: Reference, b: Reference) => FormulaValue[],
    private readonly random: () => number,
    private readonly budget: { depth: number },
  ) {}

  run(): FormulaValue {
    const value = this.expression();
    if (this.pos !== this.tokens.length) throw new FormulaFailure();
    return value;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private eatOp(value: string): boolean {
    const token = this.peek();
    if (token?.kind === 'op' && token.value === value) {
      this.pos++;
      return true;
    }
    return false;
  }

  private expression(): FormulaValue {
    const first = this.term();
    let value = first.value;
    let currency: FormulaCurrency | null | undefined = first.currency;
    for (;;) {
      const subtract = this.eatOp('-');
      if (!subtract && !this.eatOp('+')) return amount(value, currency ?? undefined);
      const right = this.term();
      value = subtract ? value - right.value : value + right.value;
      currency = combineCurrency(currency, right.currency);
    }
  }

  private term(): FormulaValue {
    let left = this.factor();
    for (;;) {
      if (this.eatOp('*')) {
        const right = this.factor();
        left = amount(left.value * right.value, left.currency && right.currency ? undefined : left.currency ?? right.currency);
      } else if (this.eatOp('/')) {
        const divisor = this.factor();
        // A division by zero has no number to show, so the cell falls back to
        // its own text rather than printing Infinity.
        if (divisor.value === 0) throw new FormulaFailure();
        left = amount(left.value / divisor.value, divisor.currency ? undefined : left.currency);
      } else return left;
    }
  }

  private factor(): FormulaValue {
    if (this.budget.depth >= MAX_DEPTH) throw new FormulaLimit();
    this.budget.depth++;
    try {
      if (this.eatOp('-')) {
        const operand = this.factor();
        return amount(-operand.value, operand.currency);
      }
      if (this.eatOp('+')) return this.factor();
      return this.power();
    } finally {
      this.budget.depth--;
    }
  }

  /** `^` binds tighter than `*` and to the right: `2^3^2` is 2^9. */
  private power(): FormulaValue {
    const base = this.primary();
    return this.eatOp('^') ? amount(base.value ** this.factor().value) : base;
  }

  private primary(): FormulaValue {
    const token = this.peek();
    if (!token) throw new FormulaFailure();
    if (token.kind === 'num') {
      this.pos++;
      return amount(token.value);
    }
    if (token.kind === 'ref') {
      this.pos++;
      // A range is only ever a function argument, so a `:` reached here (as in
      // `=B2:B7`) is a formula with no single value to show.
      if (this.eatOp(':')) throw new FormulaFailure();
      return this.scalar(token.row, token.col);
    }
    if (token.kind === 'name') {
      this.pos++;
      return this.call(token.value);
    }
    if (this.eatOp('(')) {
      const value = this.expression();
      if (!this.eatOp(')')) throw new FormulaFailure();
      return value;
    }
    throw new FormulaFailure();
  }

  private call(name: string): FormulaValue {
    const constant = Object.hasOwn(CONSTANTS, name) ? CONSTANTS[name] : undefined;
    if (constant !== undefined) {
      // `PI` and `PI()` are the same thing. An argument is not.
      if (this.eatOp('(') && !this.eatOp(')')) throw new FormulaFailure();
      return amount(constant);
    }

    const aggregate = Object.hasOwn(AGGREGATES, name) ? AGGREGATES[name] : undefined;
    if (aggregate) {
      if (!this.eatOp('(')) throw new FormulaFailure();
      const values: number[] = [];
      let currency: FormulaCurrency | null | undefined;
      if (!this.eatOp(')')) {
        let count = 0;
        do {
          if (++count > MAX_ARGS) throw new FormulaLimit();
          for (const input of this.argument()) {
            values.push(input.value);
            currency = combineCurrency(currency, input.currency);
          }
        } while (this.eatOp(','));
        if (!this.eatOp(')')) throw new FormulaFailure();
      }
      return this.finish(aggregate(values), name === 'COUNT' || name === 'PRODUCT' ? undefined : currency ?? undefined);
    }

    const scalar = Object.hasOwn(SCALARS, name) ? SCALARS[name] : undefined;
    if (!scalar || !this.eatOp('(')) throw new FormulaFailure();
    const args: number[] = [];
    let currency: FormulaCurrency | undefined;
    if (!this.eatOp(')')) {
      do {
        if (args.length >= scalar.max) throw new FormulaFailure();
        const values = this.argument();
        // A range inside ABS or ROUND is a mistake, not a shorthand for its
        // first cell. Failing here shows the formula, which says so.
        if (values.length !== 1) throw new FormulaFailure();
        if (!args.length) currency = values[0]!.currency;
        args.push(values[0]!.value);
      } while (this.eatOp(','));
      if (!this.eatOp(')')) throw new FormulaFailure();
    }
    if (args.length < scalar.min || args.length > scalar.max) throw new FormulaFailure();
    const keepsCurrency = name === 'ABS' || name === 'ROUND' || name === 'CEIL' || name === 'FLOOR';
    return this.finish(scalar.fn(args, this.random), keepsCurrency ? currency : undefined);
  }

  /**
   * A function with no answer (MIN of nothing numeric, SQRT of a negative)
   * fails the whole formula, so the cell shows the text the user wrote.
   */
  private finish(result: number | null, currency?: FormulaCurrency): FormulaValue {
    if (result === null || !Number.isFinite(result)) throw new FormulaFailure();
    return amount(result, currency);
  }

  /** One argument: a range, which contributes many numbers, or an expression, which contributes one. */
  private argument(): FormulaValue[] {
    const span = this.span();
    return span ? this.range(span.a, span.b) : [this.expression()];
  }

  /**
   * `B2:B7`, or `B2:B` for the column down to the table's last row, which
   * keeps covering rows added later. Null when the next tokens are no range.
   */
  private span(): { a: Reference; b: Reference } | null {
    const first = this.peek();
    const second = this.tokens[this.pos + 1];
    if (first?.kind !== 'ref' || second?.kind !== 'op' || second.value !== ':') return null;
    const end = this.tokens[this.pos + 2];
    this.pos += 3;
    if (end?.kind === 'ref') return { a: first, b: end };
    if (end?.kind === 'name' && /^[A-Z]+$/.test(end.value)) return { a: first, b: { row: Number.MAX_SAFE_INTEGER, col: columnIndex(end.value) } };
    throw new FormulaFailure();
  }
}

/**
 * Evaluate every formula in a grid of cell strings.
 *
 * The returned grid is the same shape as the input. A cell that holds no
 * formula is null; a formula that cannot produce a number is `{ error: true }`,
 * and every caller draws those two the same way, as the cell's own text.
 *
 * Cells may reference cells that are themselves formulas. The walk memoises
 * each cell and marks the ones it is inside, so a cycle fails rather than
 * recursing until the stack ends.
 */
export function evaluateTable(
  grid: readonly (readonly string[])[],
  visits?: { remaining: number },
): (FormulaResult | null)[][] {
  const budget = { depth: 0 };
  // A workbook supplies the same allowance across sheets and passes.
  const ranges = visits ?? { remaining: MAX_VISITS };
  const cached = new Map<string, FormulaValue | null>();
  // Repeated totals over the same inputs need one walk. RAND and a range
  // that skips its own cell give a result specific to its position.
  const totals = new Map<string, FormulaValue>();
  let selfSkips = 0;
  const visiting = new Set<string>();
  // Every path through a known cycle fails. Remember it so column totals
  // do not retrace the same loop for each cell.
  const cycled = new Set<string>();
  // The cells whose formulas we are inside, innermost last. `visiting` answers
  // "is this a cycle"; the last entry answers "is this the cell that wrote the
  // range we are expanding", which is a different question with a different
  // answer. See the self-reference note on `range`.
  const chain: string[] = [];

  const textAt = (row: number, col: number): string | undefined => grid[row]?.[col];

  /** The numeric value of one cell, or null when it has none. */
  const valueAt = (row: number, col: number): FormulaValue | null => {
    const key = `${row}:${col}`;
    if (visiting.has(key) || cycled.has(key)) throw new CycleError();
    const memo = cached.get(key);
    if (memo !== undefined) return memo;
    const text = textAt(row, col);
    if (text === undefined) return null;
    let result: FormulaValue | null;
    if (isFormulaText(text)) {
      visiting.add(key);
      chain.push(key);
      try {
        result = compute(text, key);
      } catch (err) {
        if (err instanceof CycleError) cycled.add(key);
        throw err;
      } finally {
        visiting.delete(key);
        chain.pop();
      }
    } else {
      result = cellAmount(text);
    }
    cached.set(key, result);
    return result;
  };

  /**
   * A single reference used as a number. An empty cell is zero here, the way
   * every spreadsheet reads `=B2-B3` with B3 blank; text has no number and
   * fails the whole formula. Inside a range both are skipped instead, which is
   * the rule that lets a column with a header and a note in it still total.
   */
  const scalar = (row: number, col: number): FormulaValue => {
    if (visits && --visits.remaining < 0) throw new FormulaLimit();
    const text = textAt(row, col);
    if (text === undefined) throw new FormulaFailure();
    if (text.trim() === '') return amount(0);
    const value = valueAt(row, col);
    if (value === null) throw new FormulaFailure();
    return value;
  };

  const range = (a: Reference, b: Reference): FormulaValue[] => {
    const values: FormulaValue[] = [];
    // A range skips the cell that wrote it. `=SUM(B2:B99)` in B5, to leave
    // room for rows the user has not added yet, covers B5 itself, and reading
    // that as a cycle would break the most natural way to write a running
    // total. Only the innermost formula is skipped, so a range reaching a
    // DIFFERENT formula that points back still fails as the cycle it is.
    const self = chain[chain.length - 1];
    // Bound the work to cells that exist, even for enormous A1 references.
    const lastRow = Math.min(Math.max(a.row, b.row), grid.length - 1);
    for (let row = Math.max(0, Math.min(a.row, b.row)); row <= lastRow; row++) {
      const lastCol = Math.min(Math.max(a.col, b.col), (grid[row]?.length ?? 0) - 1);
      const firstCol = Math.max(0, Math.min(a.col, b.col));
      // A row beyond the referenced column still costs a visit, even in a ragged table.
      ranges.remaining -= Math.max(1, lastCol - firstCol + 1);
      if (ranges.remaining < 0) throw new FormulaLimit();
      for (let col = firstCol; col <= lastCol; col++) {
        if (textAt(row, col) === undefined) continue;
        if (`${row}:${col}` === self) {
          selfSkips++;
          continue;
        }
        const value = valueAt(row, col);
        if (value !== null) values.push(value);
        else if (isFormulaText(textAt(row, col)!)) throw new FormulaFailure();
      }
    }
    return values;
  };

  const compute = (text: string, cellKey: string): FormulaValue | null => {
    if (text.length > MAX_SOURCE) throw new FormulaLimit();
    const previous = totals.get(text);
    if (previous !== undefined) return previous;
    const before = selfSkips;
    const remaining = ranges.remaining;
    const tokens = tokenize(text.trim().slice(1));
    if (!tokens || tokens.length === 0) return null;
    let roll = 0;
    const random = () => stableRandom(`${cellKey}|${text}|${roll++}`);
    try {
      const value = new Evaluator(tokens, scalar, range, random, budget).run();
      if (!Number.isFinite(value.value)) return null;
      if (!visits && remaining !== ranges.remaining && before === selfSkips && roll === 0) totals.set(text, value);
      return value;
    } catch (err) {
      if (err instanceof CycleError || err instanceof FormulaLimit) throw err;
      return null;
    }
  };

  return grid.map((row, rowIndex) =>
    row.map((text, colIndex) => {
      if (!isFormulaText(text)) return null;
      try {
        const value = valueAt(rowIndex, colIndex);
        return value ?? { error: true };
      } catch {
        // Neither a cycle nor an interrupted range can contribute a partial total.
        return { error: true } as const;
      }
    }),
  );
}

/**
 * How a computed number is shown.
 *
 * Two separate roundings, for two separate problems. The first kills binary
 * floating point, which prints `0.30000000000000004` under a column of `0.1`
 * and `0.2`. The second caps the display at four decimals, because an average
 * of three numbers otherwise fills the cell with a repeating decimal and a
 * budget column stops lining up. Four is past anything money or a unit price
 * needs, and nothing is lost either way: the document keeps the formula, so
 * the exact value is always one click away and nothing rounded is ever
 * written back.
 *
 * Formatting for the reader's language is safe for the same reason.
 */
export function formatFormulaValue(value: number, locale?: string, currency?: FormulaCurrency): string {
  const rounded = Number(value.toFixed(10));
  const number = (currency ? Math.abs(rounded) : rounded).toLocaleString(locale, { maximumFractionDigits: 4 });
  if (!currency) return number;
  const sign = rounded < 0 ? '-' : '';
  const gap = currency.space ? ' ' : '';
  return sign + (currency.position === 'prefix' ? currency.symbol + gap + number : number + gap + currency.symbol);
}
