import type { VimMode } from './types';
import { tokenizeKeys } from './keyNotation';

export type MapMode = 'normal' | 'visual' | 'operatorPending' | 'insert';

export interface StoredMapping {
  mode: MapMode;
  noremap: boolean;
  lhsTokens: string[];
  rhsTokens: string[];
}

/** Ctrl with these letters sends the same as the key beside it, as in vim. */
const SAME_KEY: Record<string, string> = { '<C-[>': '<Esc>', '<C-i>': '<Tab>', '<C-m>': '<CR>' };
export const sameKey = (token: string) => SAME_KEY[token] ?? token;

export interface MappingMatchResult {
  kind: 'exact' | 'prefix' | 'none';
  mapping?: StoredMapping;
}

/** The mappings there are. Keys are looked up in it as they come. */
export class MappingRegistry {
  private entries: StoredMapping[] = [];

  add(mode: MapMode, lhsRaw: string, rhsRaw: string, noremap: boolean): void {
    const lhsTokens = tokenizeKeys(lhsRaw).map(sameKey);
    const rhsTokens = tokenizeKeys(rhsRaw);
    if (lhsTokens.length === 0) return;

    // Key by key: `<lt>C-a>` is five of them and `<C-a>` one, though both read the same.
    const existingIdx = this.entries.findIndex((e) => e.mode === mode && e.lhsTokens.length === lhsTokens.length && e.lhsTokens.every((token, i) => token === lhsTokens[i]));
    // Only alone does <Nop> stand for nothing, as in vim.
    const isNothing = rhsTokens.length === 1 && rhsTokens[0] === '<Nop>';
    const entry: StoredMapping = {
      mode,
      noremap,
      lhsTokens,
      rhsTokens: isNothing ? [] : rhsTokens.flatMap((token) => (token === '<Nop>' ? [...token] : [token])),
    };

    if (existingIdx >= 0) {
      this.entries[existingIdx] = entry;
    } else {
      this.entries.push(entry);
    }
  }

  clear(): void { this.entries = []; }

  /** Match buffered key tokens against mappings active for the current Vim mode. */
  match(vimMode: VimMode, operatorPending: boolean, buffer: string[]): MappingMatchResult {
    const mode = operatorPending ? 'operatorPending' : vimMode === 'replace' ? 'insert' : vimMode.startsWith('visual') ? 'visual' : vimMode;
    let exact: StoredMapping | undefined;
    let hasLongerPrefix = false;

    for (const entry of this.entries) {
      if (entry.mode !== mode) continue;
      if (entry.lhsTokens.length < buffer.length) continue;

      let matchesPrefix = true;
      for (let i = 0; i < buffer.length; i++) {
        if (entry.lhsTokens[i] !== sameKey(buffer[i]!)) {
          matchesPrefix = false;
          break;
        }
      }
      if (!matchesPrefix) continue;

      if (entry.lhsTokens.length === buffer.length) {
        exact = entry;
      } else {
        hasLongerPrefix = true;
      }
    }

    if (hasLongerPrefix) {
      return { kind: 'prefix', mapping: exact };
    }
    if (exact) {
      return { kind: 'exact', mapping: exact };
    }
    return { kind: 'none' };
  }

  /** Find the longest proper prefix of `tokens` that has an exact mapping. */
  findLongestExactPrefix(
    vimMode: VimMode,
    operatorPending: boolean,
    tokens: readonly string[],
  ): { mapping: StoredMapping; length: number } | null {
    for (let len = tokens.length - 1; len >= 1; len--) {
      const res = this.match(vimMode, operatorPending, tokens.slice(0, len));
      if (res.mapping) return { mapping: res.mapping, length: len };
    }
    return null;
  }
}

const NVO: MapMode[] = ['normal', 'visual', 'operatorPending'];
const N: MapMode[] = ['normal'];
const V: MapMode[] = ['visual'];
const O: MapMode[] = ['operatorPending'];
const I: MapMode[] = ['insert'];

export interface MapCommand {
  name: string;
  kind: 'map' | 'unmap' | 'mapclear';
  modes: MapMode[];
  noremap: boolean;
  allowsBang: boolean;
}

/** Each name, how much of it must be typed, and its modes. */
const MAP_FORMS: Array<[name: string, min: number, modes: MapMode[]]> = [
  ['map', 3, NVO], ['nmap', 2, N], ['vmap', 2, V], ['xmap', 2, V], ['omap', 2, O], ['imap', 2, I],
  ['noremap', 2, NVO], ['nnoremap', 2, N], ['vnoremap', 2, V], ['xnoremap', 2, V], ['onoremap', 3, O], ['inoremap', 3, I],
  ['unmap', 3, NVO], ['nunmap', 3, N], ['vunmap', 2, V], ['xunmap', 2, V], ['ounmap', 2, O], ['iunmap', 2, I],
  ['mapclear', 4, NVO], ['nmapclear', 5, N], ['vmapclear', 5, V], ['xmapclear', 5, V], ['omapclear', 5, O], ['imapclear', 5, I],
];

/** The mapping command a word names, in full or as short as vim takes it. */
export function mapCommandNamed(word: string): MapCommand | null {
  for (const [name, min, modes] of MAP_FORMS) {
    if (word.length < min || !name.startsWith(word)) continue;
    const kind = name.endsWith('mapclear') ? 'mapclear' : name.endsWith('unmap') ? 'unmap' : 'map';
    // A name with the letter of a mode takes no `!`.
    return { name, kind, modes, noremap: name.endsWith('noremap'), allowsBang: modes === NVO };
  }
  return null;
}
