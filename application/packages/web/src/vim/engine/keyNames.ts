/**
 * The names Vim has for keys (`:help key-notation`) and what each is here. A mapping's right side and
 * `"\<...>"` may hold any of them. Read letter by letter `<kPlus>` would run as commands
 * or get into the note.
 */

/** Names of a character, in lowercase like all names here, with the second ones Vim reads. */
const CHARACTERS = new Map(Object.entries({
  space: ' ', lt: '<', bar: '|', bslash: '\\', tab: '\t', esc: '\x1b', csi: '\x9b', osc: '\x9d', nul: '\0',
  cr: '\r', enter: '\r', return: '\r', kenter: '\r', nl: '\n', lf: '\n', newline: '\n', linefeed: '\n',
  kplus: '+', kminus: '-', kmultiply: '*', kdivide: '/', kpoint: '.',
}));

/** Names of a key without one. */
const KEYS = new Map(Object.entries({
  bs: 'BS', backspace: 'BS', del: 'Del', delete: 'Del', kdel: 'Del', insert: 'Insert', ins: 'Insert', kinsert: 'Insert',
  up: 'Up', xup: 'Up', down: 'Down', xdown: 'Down', left: 'Left', xleft: 'Left', right: 'Right', xright: 'Right',
  home: 'Home', khome: 'Home', xhome: 'Home', zhome: 'Home', end: 'End', kend: 'End', xend: 'End', zend: 'End',
  pageup: 'PageUp', kpageup: 'PageUp', pagedown: 'PageDown', kpagedown: 'PageDown',
  help: 'Help', undo: 'Undo', drop: 'Drop', xcsi: 'xCSI',
}));

/** Those that are no use in any mode, or only for help. */
const WITHOUT_USE = /^(?:F\d+|Help|Undo|Drop|xCSI)$/;

/** The mouse, and what Vim sends itself: nothing comes of them here. */
const SILENT = /^(?:(?:left|middle|right|x[12])(?:mouse|drag|release)|left(?:mouse|release)nm|mouse(?:up|down|move)|scrollwheel(?:up|down|left|right)|ignore|paste(?:start|end)|xosc|cursorhold)$/;

/** The key that makes a control character. */
export const controlKey = (code: number): string => `<C-${String.fromCharCode(code + (code > 0 && code < 27 ? 0x60 : 0x40))}>`;

const CONTROL_NAMES: Record<string, string> = { '\r': '<CR>', '\n': '<C-j>', '\x1b': '<Esc>', '\t': '<Tab>', '\x7f': '<BS>', '\b': '<BS>' };
const keyOfCharacter = (char: string): string => CONTROL_NAMES[char] ?? (char < ' ' ? controlKey(char.charCodeAt(0)) : char);

/** The character that `space`, `k5`, `char-233` or, behind a modifier, `x` names, or null. */
function characterOf(name: string, modified: boolean): string | null {
  const lower = name.toLowerCase();
  if (modified && [...name].length === 1) return name;
  const digits = /^char-(0x[\da-f]+|0b[01]+|0o[0-7]+|\d+)$/.exec(lower)?.[1];
  // As in C a zero in front makes it octal.
  const code = digits === undefined ? 0 : /^0[0-7]+$/.test(digits) ? parseInt(digits, 8) : Number(digits);
  if (code > 0 && code <= 0x10ffff) return String.fromCodePoint(code);
  return CHARACTERS.get(lower) ?? /^k(\d)$/.exec(lower)?.[1] ?? null;
}

/** Ctrl makes a control character, Shift a capital, and Alt sets the eighth bit. Elsewhere Ctrl and Shift are not heard. */
function modifiedCharacter(char: string, modifiers: ReadonlySet<string>): string {
  const [ctrl, shift] = [modifiers.has('C'), modifiers.has('S')];
  if (ctrl && char === '?') return '<Del>';
  const code = !ctrl ? null : char === '6' ? 0x1e : /^[a-z@[\\\]^_{}~]$/i.test(char) ? char.charCodeAt(0) & 0x1f : null;
  const made = code !== null ? String.fromCharCode(code) : shift && /^[a-z]$/i.test(char) ? char.toUpperCase() : char;
  if (modifiers.has('M') || modifiers.has('T')) return made < '\x80' ? String.fromCharCode(made.charCodeAt(0) | 0x80) : made;
  if (code !== null) return made === '\r' ? '<CR>' : controlKey(code);
  if (char === ' ' && (ctrl || shift)) return ctrl ? '<C-Space>' : '<S-Space>';
  if (char === '\r' && shift) return '<S-CR>';
  return char === '\t' && shift && !ctrl ? '<S-Tab>' : keyOfCharacter(made);
}

/**
 * The key that `<C-Down>`, `<kPlus>` or `<Char-233>` names: a character, or `<...>` in Vim's
 * letters. Empty for one that does nothing here, null for text that names none (`<b>`).
 */
export function namedKey(raw: string): string | null {
  const [, before = '', name = ''] = /^<((?:[SCMADT234]-)*)(\S+)>$/i.exec(raw) ?? [];
  const lower = name.toLowerCase();
  if (SILENT.test(lower)) return '';
  if (!name || /\d/.test(before)) return null;
  const written = before.toUpperCase().replaceAll('A', 'M');
  const modifiers = new Set(written.replaceAll('-', ''));
  const char = characterOf(name, before !== '');
  if (char !== null) return modifiers.has('D') ? `<${written}${name}>` : modifiedCharacter(char, modifiers);
  const key = KEYS.get(lower) ?? /^(?:x(?=f[1-4]$))?(f(?:[1-9]|[12]\d|3[0-7]))$/.exec(lower)?.[1]?.toUpperCase();
  if (!key) return null;
  // Alt is heard only where the key is written by its name.
  const heard = [...(WITHOUT_USE.test(key) ? 'MTCSD' : 'CSD')].filter((one) => modifiers.has(one)).map((one) => `${one}-`).join('');
  if (key === 'BS' && heard === 'C-S-') return '<C-BS>';
  return heard === 'C-' && (key === 'Del' || key === 'Insert') ? `<${key}>` : `<${heard}${key}>`;
}

const WRITTEN = /^<(?:(?:[MTCSD]-)*(?:F\d+|Undo|Drop|xCSI)|(?:[MTCSD]-)+Help|(?:[MTCS]-)*D-.+|(?:C-)?S-(?:Del|Insert))>$/;

/** True for a key that means nothing while text is typed, and writes its name there as in Vim: `<F5>`, `<Undo>`, `<D-x>`. */
export const writesItsName = (key: string): boolean => WRITTEN.test(key);
