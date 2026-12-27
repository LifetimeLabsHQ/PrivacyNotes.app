import { findCharOf } from './keyNotation';
import { DIGRAPHS } from './vimTables';

/**
 * What the keys after `<C-v>` or `<C-k>` come to: a character (empty when a note cannot hold it), with
 * the key that ended its number and is still to be run, or the name of a key without one. Null when
 * it was given up.
 */
export type Spelled = { more: true } | { text: string; after?: string } | { name: string } | null;

const MORE: Spelled = { more: true };

let pairs: Map<string, string> | null = null;

function digraphs(): Map<string, string> {
  if (pairs) return pairs;
  pairs = new Map();
  const runs = DIGRAPHS.split(' ');
  for (let i = 0; i + 1 < runs.length; i += 2) {
    let code = Number.parseInt(runs[i]!, 36);
    const keys = runs[i + 1]!;
    for (let at = 0; at < keys.length; at += 2) pairs.set(keys.slice(at, at + 2), String.fromCodePoint(code++));
  }
  return pairs;
}

let pairsBack: Map<string, string> | null = null;

/** The two keys that type a character, or none. */
export function digraphOf(char: string): string | undefined {
  if (!pairsBack) {
    pairsBack = new Map();
    for (const [keys, to] of digraphs()) if (!pairsBack.has(to)) pairsBack.set(to, keys);
  }
  return pairsBack.get(char);
}

/** The character of two keys in either order. A space gives the other one with its high bit set, two that are no pair the second. */
function digraph(a: string, b: string): string {
  const found = digraphs().get(a + b) ?? digraphs().get(b + a);
  if (found !== undefined) return found;
  const beside = a === ' ' ? b : b === ' ' ? a : null;
  return beside !== null && beside < '\x80' ? String.fromCharCode(beside.charCodeAt(0) | 0x80) : b;
}

const charOf = (key: string): string | null => (key === '<Esc>' || key === '<C-[>' ? '\x1b' : findCharOf(key));

/** The character of a number, or none for one a note cannot hold: NUL and its stand-in, half of a pair, one past the last. */
function characterOf(code: number): string {
  return code === 0 || code === 10 || code > 0x10ffff || (code >= 0xd800 && code < 0xe000) ? '' : String.fromCodePoint(code);
}

/** Reads `keys`, the first of which is `<C-v>`, `<C-q>` or `<C-k>` (`:help i_CTRL-V`, `:help i_CTRL-K`). */
export function spell([how, ...keys]: readonly string[]): Spelled {
  if (how === '<C-k>') {
    for (const key of keys) {
      if (key === '<Esc>' || key === '<C-[>' || key === '<C-c>') return null;
      if (charOf(key) === null) return { name: key };
    }
    return keys.length < 2 ? MORE : { text: digraph(charOf(keys[0]!)!, charOf(keys[1]!)!) };
  }
  let base = 10;
  let wide = '';
  let code = 0;
  let digits = 0;
  for (const key of keys) {
    if (/^[xX]$/.test(key)) base = 16;
    else if (/^[oO]$/.test(key)) base = base === 16 ? 16 : 8;
    else if (/^[uU]$/.test(key)) wide = key;
    else {
      const digit = /^[\da-f]$/i.test(key) ? Number.parseInt(key, 16) : Infinity;
      const by = wide ? 16 : base;
      if (digit >= by) {
        if (digits > 0) return { text: characterOf(code), after: key };
        if (key === '<C-@>') return { text: '' };
        const text = charOf(key);
        return text === null ? { name: key } : { text: text === '\n' ? '' : text };
      }
      code = code * by + digit;
      digits++;
    }
    if (!wide) code = Math.min(code, 255);
    if (digits >= (base === 16 ? 2 : wide === 'u' ? 4 : wide === 'U' ? 8 : 3)) return { text: characterOf(code) };
  }
  return MORE;
}
