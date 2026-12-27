import { evaluate, type ExpressionScope } from './expression';
import { writtenBy } from './keyNotation';
import { listed, visible } from './lineNotes';
import type { RegisterContent, RegisterType } from './types';

const VALID_NAMED_RE = /^[a-zA-Z]$/;
const VALID_DIGIT_RE = /^[0-9]$/;
/** The registers vim fills itself. A put of one that holds nothing does not even begin. */
export const FILLED_BY_VIM = /^[.:/%#]$/;

/** Whether `@` and `:@` take the register. */
export const canPlay = (name: string): boolean => RegisterBank.isValidRegister(name) && !/^[%#]$/.test(name);

/** The register played for `name`: for the last pattern Vim plays `"0`. */
export const playedAs = (name: string): string => (name === '/' ? '0' : name);

const copyOf = (entry: RegisterContent | null | undefined): RegisterContent | null => (entry ? { ...entry } : null);

/** A register's contents from characters and the names of keys that have none. */
function contentOf(characters: readonly string[]): RegisterContent {
  const text = characters.join('');
  const hasKeys = characters.some((c) => c.length > 1 && c.startsWith('<'));
  return { text, type: text.endsWith('\n') ? 'linewise' : 'charwise', ...(hasKeys ? { keys: characters } : {}) };
}

/**
 * Vim register bank: unnamed `""`, yank `"0`, numbered ring `"1`-`"9`, small
 * delete `"-`, named `"a`-`"z` / append `"A`-`"Z`, blackhole `"_`, read-only
 * `"/` `":` `".` `"=`, `"%` and `"#` for the names of files there are not, `"+` and `"*` with what the app read from the clipboard or is to write there, and `wipeAll()`. One that was never written
 * is null, which is not the same as one that holds the text of an empty line.
 */
export class RegisterBank {
  /** The register written last: `""` is another name for it (vim's `y_previous`). */
  private latest = '0';
  private yankZero: RegisterContent | null = null;
  private numbered: (RegisterContent | null)[] = Array.from({ length: 9 }, () => null);
  private smallDelete: RegisterContent | null = null;
  private named = new Map<string, RegisterContent>();
  private lastSearch = '';
  private shownSearch = '';
  private lastCommand = '';
  /** `@:` ran since the last command line was typed: what it ran stays the last one. */
  wasRecalled = false;
  /** Null until something was inserted. */
  private lastInsert: string | null = null;
  /** The keys typed last, which `<C-a>` in insert mode types again. */
  lastInsertKeys: readonly string[] = [];
  private lastExpression: string | null = null;
  /** What an expression may read, given by the engine at work. */
  scope: (() => ExpressionScope) | null = null;
  private clipboardCache: RegisterContent | null = null;

  /** `toClipboard` gets what is written to `"+` and `"*`. */
  constructor(private readonly toClipboard?: (text: string) => void) {}

  static isValidRegister(name: string): boolean {
    if (name.length !== 1) return false;
    return (
      name === '"' ||
      name === '-' ||
      name === '_' ||
      name === '/' ||
      name === ':' ||
      name === '.' ||
      name === '%' ||
      name === '#' ||
      name === '=' ||
      name === '+' ||
      name === '*' ||
      VALID_NAMED_RE.test(name) ||
      VALID_DIGIT_RE.test(name)
    );
  }

  /** Whether an operator may write to the register: not to `"/`, `":` and `".`, which vim keeps itself. */
  static isWritable(name: string | null): boolean {
    return name === null || /^[a-zA-Z0-9"_+*-]$/.test(name);
  }

  /** Record a yank: into `"0`, or the register named. */
  recordYank(text: string, type: RegisterType, regName: string | null, blockWidth?: number): void {
    this.store(regName ?? '0', blockWidth !== undefined ? { text, type, blockWidth } : { text, type });
  }

  /**
   * Record a delete (vim's `op_delete`): into the register named; and into `"1`,
   * moving `"1`-`"9` on, when it takes lines or `toNumbered` says so; and, with
   * no register named, into `"-` when it stays within a line.
   */
  recordDelete(text: string, type: RegisterType, regName: string | null, blockWidth?: number, toNumbered = false): void {
    if (regName === '_') return;
    const entry: RegisterContent = blockWidth !== undefined ? { text, type, blockWidth } : { text, type };
    const small = type !== 'linewise' && !text.includes('\n');
    if (regName !== null) this.store(regName, entry);
    if (!small || toNumbered) {
      this.numbered.pop();
      this.numbered.unshift({ ...entry });
      if (regName === null || !/^[A-Z]$/.test(regName)) this.latest = '1';
    }
    if (regName === null && small) this.store('-', entry);
  }

  /** Write a register and make it the one `""` names. */
  private store(name: string, entry: RegisterContent): void {
    const key = name === '"' ? '0' : name.toLowerCase();
    this.latest = key;
    if (key === '0') this.yankZero = { ...entry };
    else if (key === '-') this.smallDelete = { ...entry };
    else if (key === '+' || key === '*') {
      this.clipboardCache = { ...entry };
      this.toClipboard?.(entry.text);
    }
    else if (VALID_DIGIT_RE.test(key)) this.numbered[Number(key) - 1] = { ...entry };
    else if (VALID_NAMED_RE.test(key)) this.writeNamed(name, entry);
  }

  /** Directly set a register (used for macros, `:let @a=...`, and controller API); `""` goes on naming the one it did. */
  set(name: string, content: RegisterContent): void {
    const { latest } = this;
    this.store(name, content);
    if (name !== '"') this.latest = latest;
  }

  /** What the app read from the clipboard, for `"+` and `"*`. */
  setClipboard(content: RegisterContent | null): void {
    this.clipboardCache = content;
  }

  /**
   * Store a recording (`qa`, or `qA` to append) as the characters its keys write, `<Esc>` a `\\x1b`. A
   * key without a character stands in the text by its name, and `keys` tells it from the same name typed.
   */
  setMacro(name: string, keys: readonly string[], append: boolean): void {
    const reg = name === '"' ? '0' : name.toLowerCase();
    const before = append ? this.named.get(reg) : undefined;
    const had = [...(before?.keys ?? before?.text ?? '')];
    // Lines and a block stay what they are: it goes to the end of the last one.
    const isLines = before?.type === 'linewise' && had.at(-1) === '\n';
    const all = [...(isLines ? had.slice(0, -1) : had), ...keys.map(writtenBy), ...(isLines ? ['\n'] : [])];
    const recording: RegisterContent = { ...contentOf(all), type: before?.type ?? 'charwise', ...(before?.blockWidth === undefined ? {} : { blockWidth: before.blockWidth }) };
    if (VALID_NAMED_RE.test(reg)) this.named.set(reg, recording);
    else if (reg === '0') this.yankZero = recording;
    else if (VALID_DIGIT_RE.test(reg)) this.numbered[Number(reg) - 1] = recording;
  }

  /** `pattern` as it is searched for; `shown` as it was typed, and used again it stays so. */
  setLastSearch(pattern: string, shown = pattern === this.lastSearch ? this.shownSearch : pattern): void {
    this.lastSearch = pattern;
    this.shownSearch = shown;
  }

  /** The last search pattern as `n` and `//` use it. */
  get searchPattern(): string {
    return this.lastSearch;
  }

  setLastCommand(cmd: string): void {
    this.lastCommand = cmd;
  }

  /** The keys that type the last insertion so many times. A `0` or `^` at its end is quoted where a `<C-d>` comes after it, or may: with `more` to type. */
  insertionKeys(count: number, more: boolean): string[] {
    const keys = this.lastInsertKeys;
    const last = keys.at(-1);
    const quotes = (last === '0' || last === '^') && (more || (count > 1 && keys[0] === '<C-d>'));
    const once = quotes ? [...keys.slice(0, -1), '<C-v>', ...(last === '0' ? '048' : '^')] : keys;
    return Array.from({ length: count }, () => once).flat();
  }

  setLastInsert(text: string, keys: readonly string[]): void {
    this.lastInsert = text;
    this.lastInsertKeys = keys;
  }

  setLastExpression(source: string | null): void {
    this.lastExpression = source;
  }

  get expressionSource(): string {
    return this.lastExpression ?? '';
  }

  /** What the last expression gives now, as each use of `"=` works it out anew. Throws when it is wrong. */
  expression(): RegisterContent | null {
    return this.lastExpression === null || !this.scope ? null : contentOf(evaluate(this.lastExpression, this.scope()));
  }

  /** `:let @a = …`: the text is lines when it ends in a line break, also when it is added to others. An Enter at its end has the break of its line behind it, so it is pressed twice. */
  assign(name: string, value: readonly string[], joins: boolean): void {
    const lower = name.toLowerCase();
    const before = joins || lower !== name ? this.get(lower) : null;
    const had = [...(before?.keys ?? before?.text ?? '')];
    // `.=` with a capital joins, and what comes of it is added again.
    const added = [...(joins ? had : []), ...value, ...(value.at(-1) === '\r' ? ['\n'] : [])];
    const all = lower === name ? added : [...had, ...(before?.type === 'blockwise' ? ['\n'] : []), ...added];
    this.set(lower, { ...contentOf(all), type: contentOf(added).type });
  }

  get(name: string | null): RegisterContent | null {
    const key = !name || name === '"' ? '"' : name;
    if (key === '_') return { text: '', type: 'charwise' };
    // The clipboard is read only when it is asked for by name.
    if (key === '"') return this.latest === '+' || this.latest === '*' ? copyOf(this.clipboardCache) : this.get(this.latest);
    if (key === '0') return copyOf(this.yankZero);
    if (key === '-') return copyOf(this.smallDelete);
    if (key === '/') return { text: this.shownSearch, type: 'charwise' };
    if (key === ':') return { text: this.lastCommand, type: 'charwise' };
    if (key === '.') return this.lastInsert === null ? null : { text: this.lastInsert, type: 'charwise' };
    if (key === '=') {
      try {
        return this.expression();
      } catch {
        return null;
      }
    }
    if (key === '+' || key === '*') {
      return copyOf(this.clipboardCache);
    }
    if (VALID_DIGIT_RE.test(key)) {
      return copyOf(this.numbered[Number(key) - 1]);
    }
    if (VALID_NAMED_RE.test(key)) {
      return copyOf(this.named.get(key.toLowerCase()));
    }
    return null;
  }

  /** Format registers for `:reg` / `:display`, each cut where the row of a screen `columns` wide ends. */
  formatDisplay(filter?: string, colonOverride?: string, columns = 80): string {
    const requested = filter ? new Set(filter.replace(/\s+/g, '').split('')) : null;
    const order = [...'"0123456789', ...[...this.named.keys()].sort(), ...'-+.:/='];
    const lines: string[] = ['Type Name Content'];
    for (const reg of order) {
      if (requested && !requested.has(reg)) continue;
      const val = reg === ':' && colonOverride !== undefined
        ? { text: colonOverride, type: 'charwise' as const }
        : reg !== '=' ? this.get(reg) : this.lastExpression === null ? null : { text: this.lastExpression, type: 'charwise' as const };
      // One that was given an empty text is listed too; these two are empty until something is.
      if (!val || (!val.text && (reg === ':' || reg === '/'))) continue;
      const typeTag = val.type === 'linewise' ? 'l' : val.type === 'blockwise' ? 'b' : 'c';
      // Of those vim fills itself a line break shows as a zero byte, and an inserted control character with the key that quoted it.
      const own = /[.:/=]/.test(reg);
      const shown = (c: string) => (own && c === '\n' ? '^@' : `${reg === '.' && /[^\t -~\x80-\uffff]/.test(c) ? '^V' : ''}${visible(c)}`);
      lines.push(`  ${typeTag}  "${reg}   ${listed(val.text, columns - (own ? 6 : 11), shown)}`);
    }
    return lines.join('\n');
  }

  /** Zero-leak reset of all register contents (for host session clearing / lock). */
  wipeAll(): void {
    this.latest = '0';
    this.yankZero = null;
    this.numbered = Array.from({ length: 9 }, () => null);
    this.smallDelete = null;
    this.named.clear();
    this.lastSearch = '';
    this.shownSearch = '';
    this.lastCommand = '';
    this.lastInsert = null;
    this.lastInsertKeys = [];
    this.lastExpression = null;
    this.clipboardCache = null;
    this.scope = null;
  }

  private writeNamed(regName: string, entry: RegisterContent): void {
    const lower = regName.toLowerCase();
    const isAppend = regName !== lower;
    if (!isAppend) {
      this.named.set(lower, { ...entry });
      return;
    }
    const existing = this.named.get(lower);
    if (!existing) {
      this.named.set(lower, { ...entry });
      return;
    }
    const type: RegisterType = entry.type === 'linewise' ? 'linewise' : existing.type;
    // Only to characters are more joined: behind lines and a block they begin a line, and lines do so behind characters.
    // Lines end with a break: a look at the text would copy all of it, for every line of a `:g/x/y A`.
    const between = existing.type === 'linewise' || (existing.type === 'charwise' && type === 'charwise') ? '' : '\n';
    const joined = `${existing.text}${between}${entry.text}${type === 'linewise' && entry.type !== 'linewise' ? '\n' : ''}`;
    // A block stays as wide as it was.
    const next: RegisterContent = { text: joined, type, ...(type === 'blockwise' ? { blockWidth: existing.blockWidth } : {}) };
    // Text added to a recording joins it as typed characters.
    const keys = existing.keys && [...existing.keys, ...Array.from(joined.slice(existing.text.length))];
    this.named.set(lower, keys ? { ...next, keys } : next);
  }
}
