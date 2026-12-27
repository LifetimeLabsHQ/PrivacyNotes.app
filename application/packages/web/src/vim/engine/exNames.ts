import { mapCommandNamed } from './mappings';
import { skipPattern } from './patternParse';

/**
 * The commands of the command line: how much of each name must be typed (`d[elete]`) and what it takes.
 * `%` is lines (`0` line 0 too, `a` all of them when none are given), `r` a register, `c` a count,
 * `f` the flags `p`, `l` and `#`, `x` anything (`"` a quote that begins no comment), `s` a pattern and
 * its replacement, `p` a pattern behind flags, `b` the rest of the line with any `|`, `n` a number that is no line, and `m` another command.
 */
const COMMANDS = new Map(
  `as[cii]|ce[nter] %x|changes|cle[arjumps]|co[py] %x|d[elete] %rc|delm[arks] !x|di[splay] x"|ea[rlier] x|g[lobal] %a!b|go[to] %cn|his[tory] x
ip[ut] %0!r|j[oin] %!cf|ju[mps]|k %x|lat[er] x|l[ist] %cf|le[ft] %x|let b|m[ove] %x|ma[rk] %x|marks x|noh[lsearch]
norm[al] %!b|nu[mber] %cf|p[rint] %cf|P[rint] %cf|pu[t] %0!r|red[o]|reg[isters] x"|ret[ab] %a!x|ri[ght] %x
s[ubstitute] %s|se[t] x|setg[lobal] x|setl[ocal] x|sm[agic] %s|sno[magic] %s|sor[t] %a!xp|star[tinsert] !
startg[replace] !|startr[eplace] !|stopi[nsert]|t %x|u[ndo] %0cn|undol[ist]|uni[q] %a!xp|v[global] %ab|y[ank] %rc|z %!x
# %cf|& %x|~ %x|< %cf|> %cf|= %af|@ %x"
bro[wse] m|conf[irm] m|hid[e] m|kee[pmarks] m|keepa[lt] m|keepj[umps] m|keepp[atterns] m|leg[acy] m|loc[kmarks] m
noa[utocmd] m|nos[wapfile] m|san[dbox] m|sil[ent] !m|uns[ilent] m|verb[ose] m`
    .split(/[|\n]/)
    .map((entry) => {
      const [, min, rest, takes] = /^(\S[^\s[]*)(?:\[(\w+)\])? ?(.*)$/.exec(entry)!;
      return [min! + (rest ?? ''), { min: min!.length, takes: takes! }] as const;
    }),
);

export interface ExName {
  /** The whole name, or null for one that is not in the list: the app's own, or none at all. */
  name: string | null;
  typed: string;
  takes: string;
  bang: boolean;
  /** The `l` or `p` in the names `:dl` and `:dp`. */
  flags?: string;
  /** What stands behind the name and its `!`. */
  rest: string;
}

/** Reads the name at the start of `text`. */
export function readName(text: string): ExName | null {
  const word = /^[&~<>=#@]/.exec(text)?.[0] ?? /^[a-zA-Z]+/.exec(text)?.[0];
  if (!word) return null;
  const of = (name: string, length: number, rest = text.slice(length)): ExName => {
    const { takes } = COMMANDS.get(name)!;
    // `:s!a!b!` has `!` for a delimiter.
    const bang = rest.startsWith('!') && !/[sm]/.test(takes.replace('!m', ''));
    return { name, typed: text.slice(0, length), takes, bang, rest: bang ? rest.slice(1) : rest };
  };
  // The name of a mark may follow `:k` at once, the flags `:s`, and `l` or `p` `:d`.
  if (/^k(?!ee)/.test(word)) return of('k', 1);
  if (/^s(?:c(?![sr])|g|i(?![mlg])|I|r(?!e))/.test(word)) return of('substitute', 1);
  if (/^d[elt]*[lp]$/.test(word) && 'delete'.startsWith(word.slice(0, -1)) && !'delete'.startsWith(word)) {
    return { ...of('delete', word.length), flags: word.at(-1)! };
  }
  for (const [name, { min }] of COMMANDS) {
    if (word.length >= min && name.startsWith(word)) return of(name, word.length);
  }
  const rest = text.slice(word.length);
  const bang = rest.startsWith('!');
  return { name: null, typed: word, takes: '', bang, rest: bang ? rest.slice(1) : rest };
}

/** What the numbers before a command mean: lines, some other number, or nothing at all, and then a search or a mark there is refused before it is looked for. */
export type Counts = 'lines' | 'other' | 'none';

export function countsOf(name: ExName | null): Counts {
  if (!name) return 'lines';
  if (name.name === null) return /^(?:wal?l?|wqa(?:ll?)?|xa(?:ll?)?|qa(?:ll?)?|quital?l?)$/.test(name.typed) || mapCommandNamed(name.typed) ? 'none' : 'lines';
  return name.takes.includes('n') ? 'other' : name.takes.includes('%') ? 'lines' : 'none';
}

/** Where the pattern that begins at `from` ends: at `delim`, or the end of `text`. */
export const patternEnd = (text: string, from: number, delim: string, magic = true): number => skipPattern(text, from, delim, magic).end;

/** The pattern of a search. In one for `?` a `\?` stands for `?`, though not in `[...]`, where the backslash is a character too. */
export function readPattern(text: string, from: number, delim: '/' | '?', magic: boolean): { pattern: string; end: number } {
  const { end, quoted } = skipPattern(text, from, delim, magic);
  let [pattern, at] = ['', from];
  for (const quote of delim === '?' ? quoted : []) {
    pattern += text.slice(at, quote);
    at = quote + 1;
  }
  return { pattern: pattern + text.slice(at, end), end };
}

/** Whether the pattern of `:s`, `:sm` or `:sno` is read with 'magic'. */
export const isMagic = (name: string | null, magic: boolean): boolean => name === 'smagic' || (name !== 'snomagic' && magic);

export interface SubstituteParts { pattern: string | null; replacement: string | null; tail: string }

/** Takes `/pattern/replacement/tail` apart. Without a delimiter all of it is the tail. */
export function readSubstitute(text: string, magic: boolean): SubstituteParts {
  const delim = text[0] ?? '';
  if (!/^(?:_|[^\w\s"|])/.test(delim)) return { pattern: null, replacement: null, tail: text };
  // `\/new/` is the last search pattern, `\&new&` that of the last `:s`.
  const again = delim === '\\' && /[/?&]/.test(text[1] ?? '');
  const by = again ? text[1]! : delim;
  const to = again ? 1 : patternEnd(text, 1, by, magic);
  let i = to + 1;
  while (i < text.length && text[i] !== by) i += text[i] === '\\' ? 2 : 1;
  return { pattern: again ? '' : text.slice(1, to), replacement: text.slice(to + 1, i), tail: text.slice(i + 1) };
}

/** Parts a command's arguments from the command behind `|`. */
export function splitArgs({ name, typed, takes, rest }: ExName, magic: boolean): { args: string; next: string | null } {
  // Nothing ends a command that takes commands, nor one the user named: vim's have no `-bar`.
  if (takes.includes('b') || (name === null && /^[A-Z]/.test(typed))) return { args: rest, next: null };
  const text = rest.replace(/^[ \t]+/, '');
  let args = '';
  // The pattern of `:sort` may stand behind flags.
  const at = takes.includes('p') ? text.search(/[^a-zA-Z\s]/) : -1;
  if (at >= 0 && !/["|]/.test(text[at]!)) args = text.slice(0, patternEnd(text, at + 1, text[at]!) + 1);
  if (takes.includes('s')) {
    const { pattern, tail } = readSubstitute(text, isMagic(name, magic));
    if (pattern !== null) args = text.slice(0, text.length - tail.length);
  }
  // In a mapping a `"` is one of the keys.
  const mapping = mapCommandNamed(typed);
  const comments = !takes.includes('"') && (!mapping || mapping.kind === 'mapclear');
  for (let i = args.length; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '|') return { args, next: text.slice(i + 1) };
    if (ch === '"' && comments) break;
    if (name === null && (ch === '\x16' || (ch === '\\' && text[i + 1] === '|'))) {
      // A mapping reads its own backslashes and CTRL-V.
      args += ch;
      i++;
    } else if (ch === '\\' && (text[i + 1] === '|' || (comments && text[i + 1] === '"'))) i++;
    args += text[i] ?? '';
  }
  return { args, next: null };
}
