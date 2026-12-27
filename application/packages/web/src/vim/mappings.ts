import type { EditorView } from '@codemirror/view';
import { isKeyName, mapCommandNamed, MappingRegistry, modifiedNamedKey, namedKey, sameKey, tokenizeKeys, type MapCommand, type MapMode, type SaidByApp, type VimMode } from './engine/index';
import i18n from './vimLocale';

export { mapCommandNamed, type MapMode };
export type MapSource = 'vimrc' | 'prompt';

export type MapEntry = {
  lhs: string;
  rhs: string;
  modes: MapMode[];
  noremap: boolean;
  source: MapSource;
};

export type LedgerEntry = {
  lhs: string;
  rhs: string;
  mode: MapMode;
  noremap: boolean;
  source: MapSource;
  shadow?: true;
  /** By a name such as `<C-i>`, while Tab has been mapped or unmapped since: it is in the list, and no key runs it. */
  spent?: true;
  /** Those of one command are one row of the list, and later rows have a higher number. */
  row: number;
};

const I: MapMode[] = ['insert'];

/** Shared native MappingRegistry used by all live and future Vim editors. */
export const sharedMappings = new MappingRegistry();

/** Global ledger of user-added mappings (and built-in unmap shadows). */
let ledger: LedgerEntry[] = [];
let rows = 0;
let currentLeader = '\\';
let localLeader = '\\';

/** What `<leader>` and `<LocalLeader>` stand for from here on. Each is a backslash of its own unless it is set. */
export function setLeader(leader: string, local = '\\'): void {
  currentLeader = leader || '\\';
  localLeader = local || '\\';
}

const leaderNamed = (name: string) => (/^<leader>$/i.test(name) ? currentLeader : localLeader);

export function mappingLedger(): readonly LedgerEntry[] {
  return ledger;
}

let together = false;

/** Several changes in one go: what the keys go by is built once, after the last. A vimrc may have hundreds. */
export function changeTogether(changes: () => void): void {
  together = true;
  try {
    changes();
  } finally {
    together = false;
    syncRegistry();
  }
}

function syncRegistry(): void {
  if (together) return;
  sharedMappings.clear();
  for (const entry of ledger) {
    if (!entry.spent) sharedMappings.add(entry.mode, entry.lhs, entry.rhs, entry.noremap);
  }
}

/** Built-in Vim keys that `:unmap` may shadow with `<Nop>` when not user-mapped. */
const BUILTIN_KEYS = new Set([
  'h', 'j', 'k', 'l', 'w', 'W', 'e', 'E', 'b', 'B', '0', '^', '$', '|', '+', '-', '_', '%',
  '{', '}', '(', ')', 'H', 'M', 'L', 'G', 'gg', 'g_', 'ge', 'gE', 'gj', 'gk', 'g0', 'g^', 'g$', 'gm',
  'i', 'a', 'I', 'A', 'o', 'O', 'R', 'gI', 'gi', 'x', 'X', 's', 'S', 'D', 'C', 'Y', 'J', 'gJ', '~',
  'p', 'P', 'gp', 'gP', ']p', '[p', 'u', 'U', '.', 'n', 'N', '*', '#', 'g*', 'g#', 'gn', 'gN', ';', ',',
  'v', 'V', 'gv', 'd', 'c', 'y', '>', '<', '=', 'gu', 'gU', 'g~', 'gq', 'gw', 'r', 'f', 'F', 't', 'T',
  'm', '`', "'", 'q', '@', '/', '?', 'z', 'ZZ', 'ZQ', ']]', '[[', ']m', '[m',
  '<C-a>', '<C-b>', '<C-d>', '<C-e>', '<C-f>', '<C-i>', '<C-n>', '<C-o>', '<C-p>', '<C-q>', '<C-r>',
  '<C-u>', '<C-v>', '<C-w>', '<C-x>', '<C-y>', '<C-t>', '<C-g>', '<C-c>', '<C-[>', '<Esc>', '<CR>',
  '<BS>', '<Del>', '<Space>', '<Tab>',
]);

// A `<...>` name never spans a `<`: in `<<C-Down>` the first `<` is the key `<`.
const CTRL_V = String.fromCharCode(0x16);
const MAP_KEY_TOKEN_RE = new RegExp(`${CTRL_V}[\\s\\S]?|<[^<>]+>|\\\\\\|`, 'gi');
/** CTRL-V and the character that it takes the meaning of. */
const QUOTED = new RegExp(`${CTRL_V}[\\s\\S]?`, 'g');

/** Canonicalize Vim key notation tokens while preserving display form (`<Space>`, `<C-w>`, `<lt>`, `|`). */
function normalizeMapKeys(raw: string): string {
  const expanded = raw.replace(MAP_KEY_TOKEN_RE, (tok) => {
    if (tok === '\\|') return '|';
    // CTRL-V goes, and what stands behind it is a character.
    if (tok.startsWith('\x16')) return { ' ': '<Space>', '<': '<lt>' }[tok[1]!] ?? tokenizeKeys(tok.slice(1)).join('');
    const lower = tok.toLowerCase();
    if (lower === '<leader>' || lower === '<localleader>') {
      const leader = leaderNamed(lower);
      return leader === ' ' ? '<Space>' : leader === '<' ? '<lt>' : leader;
    }
    if (lower === '<space>') return '<Space>';
    if (lower === '<esc>') return '<Esc>';
    if (lower === '<cr>' || lower === '<enter>' || lower === '<return>') return '<CR>';
    if (lower === '<bs>' || lower === '<backspace>') return '<BS>';
    if (lower === '<del>' || lower === '<delete>') return '<Del>';
    if (lower === '<tab>') return '<Tab>';
    if (/^<(?:nl|newline|linefeed|lf)>$/.test(lower)) return '<NL>';
    if (lower === '<s-tab>') return '<S-Tab>';
    if (lower === '<bar>') return '|';
    if (lower === '<bslash>') return '\\';
    if (lower === '<lt>') return '<lt>';
    if (lower === '<nop>') return '<Nop>';
    if (lower === '<left>') return '<Left>';
    if (lower === '<right>') return '<Right>';
    if (lower === '<up>') return '<Up>';
    if (lower === '<down>') return '<Down>';
    if (lower === '<home>') return '<Home>';
    if (lower === '<end>') return '<End>';
    if (lower === '<pageup>') return '<PageUp>';
    if (lower === '<pagedown>') return '<PageDown>';
    const modified = modifiedNamedKey(tok);
    if (modified) return modified;
    if (/^<f\d{1,2}>$/.test(lower)) return `<F${lower.slice(2, -1)}>`;
    if (lower === '<insert>' || lower === '<ins>') return '<Insert>';
    if (/^<c-[a-z[\]\\@^_]>$/.test(lower)) return `<C-${lower.slice(3, 4)}>`;
    // `<Char-65>` and `<C-S-a>` are other names for a key.
    const [key, more] = tokenizeKeys(tok);
    if (!more && /^<(?:char-|c-s-|s-c-)/.test(lower)) return { ' ': '<Space>', '<': '<lt>' }[key!] ?? key!;
    if (/^<m-.+>$/.test(lower)) return `<M-${tok.slice(3, -1)}>`;
    // Shift and a letter is the capital, as in Vim.
    if (/^<s-[a-z]>$/.test(lower)) return lower[3]!.toUpperCase();
    if (/^<s-[a-z]+>$/.test(lower)) return `<S-${tok.slice(3, 4).toUpperCase()}${tok.slice(4, -1).toLowerCase()}>`;
    return tok;
  });
  return expanded;
}

/** Names in `<...>` that are no key, and stand for something else in a mapping. */
const NO_KEY = /^<(?:nop|leader|localleader|plug|sid|snr|cmd|scriptcmd)>$/i;

/** Key names the app reads and its keys can send (`<Nop>` is no key: only a right side). */
const APP_KEY_RE = /^<(?:esc|cr|return|enter|bs|backspace|tab|s-tab|del|delete|space|lt|bar|bslash|leader|localleader|up|down|left|right|home|end|pageup|pagedown|nl|newline|linefeed|lf|char-(?:\d+|0x[\da-f]+|0b[01]+|0o[0-7]+)|f(?:1[0-2]|[1-9])|ins(?:ert)?|c-[[\]\\@^_]|(?:c-|c-s-|s-c-|s-)[a-z])>$/i;

/**
 * The vim key names in a mapping's left side that no key here can send, so
 * the mapping could never run (`<F13>`, `<C-Space>`, `<Plug>`, and `<M-foo>`,
 * `<S-foo>`, `<M-<>` or `<C->>`, read here as one key), each once. Other text
 * in `<...>` stays out: vim maps it as typed; `\` escapes no `<`, `<lt>` does.
 */
function unknownKeyNames(lhs: string): string[] {
  const out: string[] = [];
  for (const [tok] of lhs.matchAll(/<(?:(?:[scmadt2-4]-)+[<>]|[^<>\s]+)>/gi)) {
    const isKey = namedKey(tok) !== null || NO_KEY.test(tok) || /^<(?:m-.+|s-[a-z]+|char-.*)>$/i.test(tok);
    const seen = out.some((t) => t.toLowerCase() === tok.toLowerCase());
    if (isKey && !seen && !APP_KEY_RE.test(tok) && !modifiedNamedKey(tok)) out.push(tok);
  }
  return out;
}

const byCtrlName = (lhs: string): boolean => /<C-[ijm[]>/.test(lhs);
const OTHER_NAME: Record<string, string> = { '<Tab>': '<C-i>', '<NL>': '<C-j>', '<CR>': '<C-m>', '<Esc>': '<C-[>', '<C-i>': '<Tab>', '<C-j>': '<NL>', '<C-m>': '<CR>', '<C-[>': '<Esc>' };
/** Keys with Ctrl by the names of the keys they send too: `:unmap <CR>` finds a mapping of `<C-m>`, though not the other way round. */
export const plainKeys = (lhs: string): string => lhs.replace(/<C-[ijm[]>/g, (key) => OTHER_NAME[key]!);

/** The same keys by the other name: `<C-i>`, `<C-j>`, `<C-m>` and `<C-[>` send what Tab, NL, Enter and Esc do. A mapping by such a name is one for both. */
function isOtherName(e: LedgerEntry, lhs: string): boolean {
  const sent = (keys: string) => tokenizeKeys(keys).map(sameKey).join('');
  return !e.spent && byCtrlName(e.lhs) !== byCtrlName(lhs) && sent(e.lhs) === sent(lhs);
}
const otherName = (lhs: string, mode: MapMode) => ledger.find((e) => e.mode === mode && isOtherName(e, lhs));

/** Check if a user mapping exists for `key` in the given Vim mode. */
export function isMappedInMode(vimMode: VimMode, operatorPending: boolean, key: string): boolean {
  const match = sharedMappings.match(vimMode, operatorPending, [key]);
  return match.kind !== 'none';
}

/** The row for a new mapping: as in vim that of the newest one it takes the place of in all its modes, if there is one. Tab's comes right behind that of `<C-i>`. */
function rowFor({ lhs, modes }: MapEntry): number {
  const there = ledger.filter((e) => e.lhs === lhs || (!byCtrlName(lhs) && isOtherName(e, lhs))).map((e) => ({ mode: e.mode, row: e.lhs === lhs ? e.row : e.row - 0.5 }));
  const gone = there.filter(({ row }) => there.every((e) => e.row !== row || modes.includes(e.mode)));
  return gone.length > 0 ? Math.max(...gone.map((e) => e.row)) : ++rows;
}

export function addMapping(entry: MapEntry): void {
  const row = rowFor(entry);
  for (const mode of entry.modes) {
    const other = otherName(entry.lhs, mode);
    ledger = ledger.filter((e) => !(e.mode === mode && e.lhs === entry.lhs) && !(e === other && byCtrlName(entry.lhs)));
    if (other) other.spent = true;
    ledger.push({
      lhs: entry.lhs,
      rhs: entry.rhs,
      mode,
      noremap: entry.noremap,
      source: entry.source,
      row,
    });
  }
  syncRegistry();
}

export function removeMapping(lhs: string, modes: MapMode[], source: MapSource = 'prompt'): boolean {
  let changed = false;
  const row = ++rows;
  for (const mode of modes) {
    const idx = ledger.findIndex((e) => e.mode === mode && e.lhs === lhs);
    const other = otherName(lhs, mode);
    // A key that is off already stays off.
    if (ledger[idx]?.shadow || other?.shadow) continue;
    if (idx >= 0) {
      ledger.splice(idx, 1);
      changed = true;
    } else if (other) {
      // The Ctrl name finds nothing under the plain one, which finds the mapping but not its row in the list.
      if (byCtrlName(lhs)) continue;
      other.spent = true;
      changed = true;
    } else if (isBuiltinKey(lhs, mode)) {
      ledger.push({ lhs, rhs: '<Nop>', mode, noremap: true, source, shadow: true, row });
      changed = true;
    }
  }
  if (changed) syncRegistry();
  return changed;
}

export function clearMappings(modes: MapMode[], source?: MapSource): void {
  const set = new Set(modes);
  ledger = ledger.filter((e) => !(set.has(e.mode) && (!source || e.source === source)));
  syncRegistry();
}

export function removeAllAdded(source?: MapSource): void {
  if (!source) {
    ledger = [];
  } else {
    ledger = ledger.filter((e) => e.source !== source);
  }
  syncRegistry();
}

export function isBuiltinKey(lhs: string, mode: MapMode): boolean {
  // In insert mode the others are text, or the way out of it.
  return BUILTIN_KEYS.has(lhs) && (mode !== 'insert' || (lhs.startsWith('<C-') && lhs !== '<C-[>'));
}

/** Splits a command's arguments at the first `|` that neither a backslash nor CTRL-V stands before. */
export function splitBar(rest: string): [head: string, next: string | null] {
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '\x16') i++;
    else if (rest[i] === '|' && rest[i - 1] !== '\\') return [rest.slice(0, i), rest.slice(i + 1)];
  }
  return [rest, null];
}

export type ReadMapStep =
  /** `noKeys`: key names in the left side no key here sends; such a mapping is not added. */
  | { kind: 'map'; lhs: string; rhs: string; modes: MapMode[]; noremap: boolean; noKeys: string[] }
  | { kind: 'unmap'; lhs: string; modes: MapMode[] }
  | { kind: 'mapclear'; modes: MapMode[] }
  | { error: 'map.invalid' | 'map.none' | 'set.value' | 'unsupported'; input?: string };

const MAP_FLAGS = /^<(silent|buffer|nowait|unique|special|script|expr)>[ \t]*/i;

function readFlags(args: string): { flags: string[]; rest: string } {
  const flags: string[] = [];
  let rest = args.replace(/^[ \t]+/, '');
  for (let m = MAP_FLAGS.exec(rest); m; m = MAP_FLAGS.exec(rest)) {
    flags.push(m[1]!.toLowerCase());
    rest = rest.slice(m[0].length);
  }
  return { flags, rest };
}

/** The keys and what they do. Only a space or a tab parts them, and behind CTRL-V it is one of the keys. */
function splitKeys(args: string): [keys: string, does: string] {
  let end = 0;
  while (end < args.length) {
    const ch = args[end];
    if (ch === '\x16') end += Math.min(2, args.length - end);
    else if (ch === ' ' || ch === '\t') break;
    else end++;
  }
  const keys = args.slice(0, end);
  return [keys, args.slice(end).replace(/^[ \t]+/, '')];
}

export function readMapCommand(
  spec: MapCommand & { name: string },
  bang: boolean,
  rawArgs: string,
): ReadMapStep {
  if (bang && !spec.allowsBang) {
    return { error: 'map.invalid' };
  }
  const modes = bang ? I : spec.modes;

  if (spec.kind === 'mapclear') {
    const rest = rawArgs.trim();
    if (rest) return { error: 'set.value', input: rest };
    return { kind: 'mapclear', modes };
  }

  const { flags, rest } = readFlags(rawArgs);
  if (flags.includes('expr')) return { error: 'unsupported', input: '<expr>' };

  if (spec.kind === 'unmap') {
    if (!rest) return { error: 'map.invalid' };
    // Blanks, one at the end too, are keys here.
    const lhs = normalizeMapKeys(rest).replace(/ /g, '<Space>');
    return { kind: 'unmap', lhs, modes };
  }

  const [lhsRaw, rhsRaw] = splitKeys(rest);
  if (!lhsRaw || !rhsRaw) {
    return { error: 'map.invalid' };
  }
  const lhs = normalizeMapKeys(lhsRaw);
  // The leader as it stands, so `let mapleader = "<C-Space>"` is read too.
  const lhsKeys = lhsRaw.replace(QUOTED, '').replace(/<(?:local)?leader>/gi, (name) => (leaderNamed(name) === '<' ? '<lt>' : leaderNamed(name)));
  const unsupportedRhs = /(<(?:Plug|SID|SNR|Cmd)>)/i.exec(rhsRaw.replace(QUOTED, ''));
  if (unsupportedRhs) {
    return { error: 'unsupported', input: unsupportedRhs[1]! };
  }
  const rhs = normalizeMapKeys(rhsRaw);
  return { kind: 'map', lhs, rhs, modes, noremap: spec.noremap, noKeys: unknownKeyNames(lhsKeys) };
}

const MODE_LETTERS: [MapMode, string][] = [['insert', 'i'], ['normal', 'n'], ['operatorPending', 'o'], ['visual', 'v']];

const CHARACTER_KEYS: Record<string, number> = { '<Tab>': 9, '<C-j>': 10, '<CR>': 13, '<Esc>': 27, '<Space>': 32 };

/** Vim's lists have the mappings by the first byte of their keys, where a key without a character has 0x80; those of insert mode have the upper half first. */
function placeInList({ lhs, mode }: LedgerEntry): number {
  const key = tokenizeKeys(lhs)[0]!;
  const byte = lhs.startsWith('<C-') ? 0x80 : CHARACTER_KEYS[key] ?? (isKeyName(key) ? 0x80 : new TextEncoder().encode(key)[0]!);
  return mode === 'insert' ? byte ^ 0x80 : byte;
}

/** Keys as vim's lists have them; what a mapping types is characters, also where it was written with Ctrl. */
const shownKeys = (keys: string) => keys.replace(/<lt>|<C-([a-z])>/g, (_, letter?: string) => (letter ? `<C-${letter.toUpperCase()}>` : '<'));
const typedKeys = (keys: string) => shownKeys(keys).replace(/<C-[IJM[]>/g, (key) => ({ '<C-I>': '<Tab>', '<C-J>': '<NL>', '<C-M>': '<CR>' })[key] ?? '<Esc>');

/** The mappings of some modes that `start` begins, or that begin with it, in the columns vim has: modes, keys, `*` for one that is not mapped again, and what they do. */
function listMappings(modes: readonly MapMode[], start: string): string {
  // Each by its own name.
  const named = (keys: string) => keys.split(/(<C-m>|<NL>)/).flatMap((part) => (/^<(?:C-m|NL)>$/.test(part) ? part : tokenizeKeys(part)));
  const typed = named(start);
  const listed = new Map<number, LedgerEntry[]>();
  for (const e of ledger) {
    if (named(e.lhs).every((key, i) => i >= typed.length || key === typed[i])) listed.set(e.row, [...(listed.get(e.row) ?? []), e]);
  }
  return [...listed.values()]
    .filter((group) => group.some((e) => modes.includes(e.mode)))
    .sort(([a], [b]) => placeInList(a!) - placeInList(b!) || b!.row - a!.row)
    .map((group) => {
      const letters = MODE_LETTERS.filter(([mode]) => group.some((e) => e.mode === mode)).map(([, letter]) => letter).join('');
      const [{ lhs, rhs, noremap }] = group as [LedgerEntry];
      return `${(letters === 'nov' ? '' : letters).padEnd(3)}${`${shownKeys(lhs)} `.padEnd(12)}${noremap ? '*' : ' '} ${typedKeys(rhs)}`;
    })
    .join('\n');
}

/** Ex command hook for `:map`, `:noremap`, `:unmap`, `:*mapclear` at the prompt. */
export function executeExMap(
  _view: EditorView,
  spec: MapCommand,
  cmd: string,
  bang: boolean,
  rawArgs: string,
): SaidByApp {
  const shown = `${cmd}${bang ? '!' : ''}${rawArgs ? ` ${rawArgs.trimEnd()}` : ''}`;
  const { flags, rest } = readFlags(rawArgs);
  const [keys, does] = splitKeys(rest);
  if (spec.kind === 'map' && (spec.allowsBang || !bang) && !does) {
    // No mapping here is one of the note's own.
    const found = flags.includes('buffer') ? '' : listMappings(bang ? I : spec.modes, normalizeMapKeys(keys));
    return { message: found || i18n.t('vim:map.empty') };
  }
  const step = readMapCommand(spec, bang, rawArgs);
  if ('error' in step) {
    return {
      message: i18n.t(`vim:${step.error}`, { input: step.input ?? shown }),
      isError: true,
    };
  }
  if (step.kind === 'mapclear') {
    clearMappings(step.modes);
    return {};
  }
  if (step.kind === 'unmap') {
    const removed = removeMapping(step.lhs, step.modes, 'prompt');
    if (!removed) {
      return {
          message: i18n.t('vim:map.none', { input: shown }),
        isError: true,
      };
    }
    return {};
  }
  // A left side no key sends is not added: its name would be read as the
  // characters `<`, `C`, `-`, ..., and hold up typing a plain `<`.
  if (step.noKeys.length > 0) {
    return { message: i18n.t('vim:map.noKey', { input: step.noKeys[0] }), isError: true };
  }
  addMapping({
    lhs: step.lhs,
    rhs: step.rhs,
    modes: step.modes,
    noremap: step.noremap,
    source: 'prompt',
  });
  return {};
}
