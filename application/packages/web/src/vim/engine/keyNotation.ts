/**
 * Vim key notation tokenizer and DOM KeyboardEvent normalizer.
 */

import { controlKey, namedKey } from './keyNames';

/** What may be the name of a key, or one character. */
const TOKEN_RE = /<(?:[SCMADT234]-)*(?:[^<>\s]+|[<>])>|[\s\S]/giu;

/** The arrow and paging keys that take Ctrl and Shift, by lowercase name. */
const NAMED_KEYS: Record<string, string> = {
  up: 'Up', down: 'Down', left: 'Left', right: 'Right', home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown',
};

const DOM_NAMED_KEYS: Record<string, string> = {
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
};

const MODIFIED_NAMED_RE = /^<(C-S-|S-C-|C-|S-)(up|down|left|right|home|end|pageup|pagedown)>$/i;

/**
 * `<C-Down>`, `<s-up>`, `<S-C-Left>` and the like (any case, either
 * modifier order) as `<C-x>`, `<S-x>` or `<C-S-x>`; null for any other key.
 */
export function modifiedNamedKey(raw: string): string | null {
  const m = MODIFIED_NAMED_RE.exec(raw);
  if (!m) return null;
  const mods = m[1]!.toUpperCase();
  const prefix = mods.length === 4 ? 'C-S-' : mods;
  return `<${prefix}${NAMED_KEYS[m[2]!.toLowerCase()]!}>`;
}

/**
 * What vim 9.2 does with an unmapped paging key, or an arrow with Ctrl or
 * Shift, in normal, visual and operator-pending mode (`:help <S-Left>`,
 * `<S-Up>`, `<C-Home>`, `<C-End>`, `<PageUp>`). The keys not listed act as the
 * plain key there, as `<C-Up>` does in vim, or have no default to give.
 */
const VIM_DEFAULTS: Record<string, string> = {
  '<S-Left>': 'b', '<C-S-Left>': 'b', '<C-Left>': 'B',
  '<S-Right>': 'w', '<C-S-Right>': 'w', '<C-Right>': 'W',
  '<S-Up>': '<C-b>', '<S-Down>': '<C-f>',
  '<PageUp>': '<C-b>', '<S-PageUp>': '<C-b>', '<PageDown>': '<C-f>', '<S-PageDown>': '<C-f>',
  '<C-Home>': '<C-Home>', '<C-S-Home>': '<C-Home>', '<C-End>': '<C-End>', '<C-S-End>': '<C-End>',
};

/** What they do in insert and replace mode: a word or a page at a time (`:help ins-special-special`). */
const INSERT_DEFAULTS: Record<string, string> = {
  '<S-Left>': '<C-Left>', '<C-S-Left>': '<C-Left>', '<C-Left>': '<C-Left>',
  '<S-Right>': '<C-Right>', '<C-S-Right>': '<C-Right>', '<C-Right>': '<C-Right>',
  '<S-Up>': '<PageUp>', '<S-Down>': '<PageDown>',
  '<C-Home>': '<C-Home>', '<C-S-Home>': '<C-Home>', '<C-End>': '<C-End>', '<C-S-End>': '<C-End>',
};

/** With Ctrl or Shift these move by a page or a word in a command (`:help <S-CR>`). Elsewhere they are the plain key. */
const BENT: Record<string, [string, string]> = { '<S-CR>': ['<C-f>', '<CR>'], '<S-BS>': ['b', '<BS>'], '<C-BS>': ['B', '<BS>'], '<S-Space>': ['w', ' '], '<C-Space>': ['W', ' '] };

/**
 * The key the engine runs for an unmapped `<C-j>`, arrow or paging key:
 * vim's default for a `command` (normal, visual, operator pending, nothing else
 * awaited) or in `insert` mode, or the plain key. Any other key comes back as it is,
 * and where keys are taken by their own name (`literal`) nearly all do.
 */
export function unmappedModifiedKey(key: string, where: 'command' | 'insert' | 'literal' | 'other'): string {
  const bent = BENT[key];
  if (bent) return bent[where === 'command' ? 0 : 1];
  if (where === 'literal') return key;
  if (key === '<C-j>' && where !== 'other') return where === 'command' ? 'j' : '<CR>';
  if (key === '<C-h>' && where === 'command') return '<BS>';
  const m = /^<(?:C-S-|C-|S-)?(\w+)>$/.exec(key);
  if (!m || !(m[1]!.toLowerCase() in NAMED_KEYS)) return key;
  // Where a command waits for more (`g`), `<S-End>` is a key of its own.
  if (where === 'other' && (key in VIM_DEFAULTS || /^<S-(?:Home|End)>$/.test(key))) return key;
  return (where === 'insert' ? INSERT_DEFAULTS : VIM_DEFAULTS)[key] ?? `<${m[1]!}>`;
}


/** `<F1>` to `<F12>`: keys a browser and the app keep unless vim maps or awaits them. */
export const APP_OWNED_KEY = /^<F(?:1[0-2]|[1-9])>$/;

/** What a key writes: `<CR>` a `\\r`, `<C-a>` a control character, and one without a character its name, as `<C-@>`: no zero gets into a note. */
export function writtenBy(key: string): string {
  const plain = { '<CR>': '\r', '<Esc>': '\x1b', '<Tab>': '\t', '<BS>': '\b' }[key];
  if (plain) return plain;
  return /^<C-[a-z[\\\]^_]>$/.test(key) ? String.fromCharCode(key.charCodeAt(3) & 0x1f) : key;
}

const keyCalled = (raw: string): string | null => (/^<nop>$/i.test(raw) ? '<Nop>' : namedKey(raw));

/** Normalize a single key token into canonical Vim notation; empty for a key that does nothing here. */
export function normalizeKeyToken(raw: string): string {
  if (raw === '\r' || raw === '\n') return '<CR>';
  if (raw === '\x1b') return '<Esc>';
  if (raw === '\t') return '<Tab>';
  if (raw === '\x7f' || raw === '\b') return '<BS>';
  if (raw.length === 1) return raw < ' ' ? controlKey(raw.charCodeAt(0)) : raw;
  return keyCalled(raw) ?? raw;
}

/**
 * The keys that type `text`, as `:normal` and a register run with `@` do: its characters, whatever
 * they spell. Of a register's `keys` those that have no character stand in it by their names.
 */
export const typedChars = (text: Iterable<string>): string[] =>
  Array.from(text, (c) => (c === '\n' ? '<C-j>' : c < ' ' || c === '\x7f' ? normalizeKeyToken(c) : c));

/** The keys that type `ch` as it is: a control character behind `<C-v>`. */
export function literalKeys(ch: string): string[] {
  if (ch >= ' ') return [ch];
  return ['<C-v>', { '\t': '<Tab>', '\r': '<CR>', '\x1b': '<Esc>' }[ch] ?? controlKey(ch.charCodeAt(0))];
}

/** Reads key notation, as a mapping has it: `<Esc>`, `<C-w>`, and single characters, also those of a `<b>` that names no key. */
export function tokenizeKeys(sequence: string): string[] {
  return (sequence.match(TOKEN_RE) ?? []).flatMap((raw) => {
    const key = raw.length > 2 ? keyCalled(raw) : normalizeKeyToken(raw);
    return key === null ? Array.from(raw, normalizeKeyToken) : key || [];
  });
}

/** What a character or `<Name>` in an expression's string gives: a character, or the name of a key without one. */
export function keyText(raw: string): string[] {
  if (raw.length < 2 || !raw.startsWith('<')) return [raw];
  const key = keyCalled(raw);
  return key === null || key === '<Nop>' ? [...raw] : [key ? writtenBy(key) : raw];
}

/** The punctuation with a control character, by its US place. */
const CONTROL_PLACES: Record<string, string> = { BracketLeft: '[', BracketRight: ']', Backslash: '\\' };

/**
 * What a key held with Ctrl or Cmd stands for, as a terminal has it: the character it types, and only
 * where that is not ASCII (`с` on a Russian keyboard, `ü` on a German one) the one of its US place. By
 * place alone, Ctrl+J on Dvorak would be Ctrl+C. Empty for a key with a name.
 */
export function chordChar({ key, code }: Pick<KeyboardEvent, 'key' | 'code'>): string {
  if (/^[ -~]$/.test(key)) return key.toLowerCase();
  if ([...key].length > 1 && key !== 'Dead') return '';
  return /^Key[A-Z]$/.test(code) ? code.slice(3).toLowerCase() : CONTROL_PLACES[code] ?? '';
}

/** Convert a browser KeyboardEvent into a canonical Vim key token, or null if ignored. */
export function keyFromKeyboardEvent(ev: KeyboardEvent): string | null {
  if (ev.isComposing || ev.key === 'Process') return null;
  if (ev.key === 'Shift' || ev.key === 'Control' || ev.key === 'Alt' || ev.key === 'Meta') {
    return null;
  }
  // Never steal OS Meta/Cmd shortcuts
  if (ev.metaKey) return null;

  if (ev.ctrlKey && !ev.altKey) {
    const char = chordChar(ev);
    if (char === 'm') return '<CR>';
    if (/^[a-z@[\\\]^_]$/.test(char)) return `<C-${char}>`;
  }

  if (ev.altKey || ev.key === 'Dead') return null;

  const named = DOM_NAMED_KEYS[ev.key];
  if (typeof named === 'string') {
    return `<${ev.ctrlKey ? 'C-' : ''}${ev.shiftKey ? 'S-' : ''}${named}>`;
  }

  switch (ev.key) {
    case 'Escape':
      return '<Esc>';
    case 'Enter':
      return '<CR>';
    case 'Backspace':
      return '<BS>';
    case 'Delete':
      return '<Del>';
    case 'Tab':
      return ev.shiftKey ? '<S-Tab>' : '<Tab>';
    default:
      // F1 to F12 and Insert as keys, alone (Shift+Insert pastes); any other
      // key the browser names (ContextMenu, F13, media keys) is no key here.
      if (/^F(?:1[0-2]|[1-9])$|^Insert$/.test(ev.key)) return ev.ctrlKey || ev.shiftKey ? null : `<${ev.key}>`;
      if (ev.key.length >= 1 && !ev.ctrlKey && !/^[A-Z][A-Za-z0-9]+$/.test(ev.key)) {
        return ev.key;
      }
      return null;
  }
}

/** True if a key token represents a printable character (not a special `<...>` key). */
export function isPrintableKey(key: string): boolean {
  if (key.startsWith('<') && key.endsWith('>') && key.length > 2) return false;
  return true;
}

/**
 * True for a key that has no character of its own: `<Right>`, `<C-Down>`,
 * `<Del>`, `<F2>`, or a key the browser names. As the character of
 * `r`, `f`, `t`, `F` or `T` it cancels the command, as in vim, rather than
 * putting its name into the text.
 */
export function isKeyName(key: string): boolean {
  return key.length > 1 && (/^<.+>$/.test(key) || /^[A-Z][A-Za-z0-9]+$/.test(key));
}

/**
 * The character `f`, `t`, `F` or `T` looks for after `key`, or null for a
 * key that has none (`<Right>`, `<Del>`, `<F2>`, `<C-@>`), which cancels the
 * command. `<Tab>`, `<CR>` and Ctrl with a letter are characters in vim 9.2:
 * the search runs, and one that fails is kept for `;` like any other.
 */
export function findCharOf(key: string): string | null {
  if (!isKeyName(key)) return key;
  if (key === '<Tab>') return '\t';
  if (key === '<CR>') return '\r';
  const ctrl = /^<C-([a-z\\\]^_])>$/.exec(key);
  return ctrl ? String.fromCharCode(ctrl[1]!.charCodeAt(0) & 0x1f) : null;
}
