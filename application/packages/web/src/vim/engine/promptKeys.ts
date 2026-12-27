import { writesItsName } from './keyNames';
import { findCharOf } from './keyNotation';
import { spell } from './literalKey';
import type { PromptHistories, PromptKind, VimPromptState } from './types';
import { charAt, charEndAt, nextCharPos, prevCharPos, vimCharClass } from './unicode';

/** As many lines as vim keeps of each kind with its own defaults.vim. */
const KEPT = 200;

export const historyOf = (histories: PromptHistories, kind: PromptKind): string[] =>
  kind === 'ex' ? histories.ex : kind === 'expression' ? histories.expr : histories.search;

/** The number of each line of a history: every line gets the next one, and a line typed again a new one. `tick` is that of a newest line which was new. */
const counts = new WeakMap<readonly string[], { numbers: number[]; last: number; tick?: number }>();

/** Keeps a line; one that is there already becomes the newest. */
export function remember(list: string[], line: string, tick?: number): void {
  const numbers = numbered(list).map(({ number }) => number);
  const known = counts.get(list);
  let last = known?.numbers.length === list.length ? known.last : list.length;
  if (tick !== undefined && known?.tick === tick && list.length > 0) {
    list.pop();
    numbers.pop();
    last--;
  }
  const at = list.indexOf(line);
  for (const kept of [list, numbers]) if (at >= 0) kept.splice(at, 1);
  list.push(line);
  numbers.push(++last);
  if (list.length > KEPT) for (const kept of [list, numbers]) kept.shift();
  counts.set(list, { numbers, last, tick: at < 0 ? tick : undefined });
}

export function numbered(list: readonly string[]): { number: number; line: string }[] {
  const counted = counts.get(list)?.numbers;
  return list.map((line, i) => ({ number: (counted?.length === list.length ? counted[i] : undefined) ?? i + 1, line }));
}

/** A search as it is typed at the prompt `prefix`: `a?b` behind `/` is `a\?b` behind `?`. */
function searchAt(prefix: string, [typed, ...text]: string): string {
  if (typed === prefix) return text.join('');
  return text.map((ch, i) => (text[i - 1] === '\\' ? ch : ch === typed ? prefix : ch === prefix ? `\\${ch}` : ch)).join('');
}

const OLDER = new Set(['<Up>', '<C-p>', '<PageUp>', '<S-Up>']);
const NEWER = new Set(['<Down>', '<C-n>', '<PageDown>', '<S-Down>']);

export const recalls = (key: string): boolean => OLDER.has(key) || NEWER.has(key);

/** An older or newer line. The arrows want it to begin with what stood before the caret when they began. */
function recall(prompt: VimPromptState, list: readonly string[], key: string): VimPromptState {
  const isSearch = prompt.kind === 'search-forward' || prompt.kind === 'search-backward';
  const lookFor = prompt.lookFor ?? prompt.value.slice(0, prompt.cursor);
  const step = OLDER.has(key) ? -1 : 1;
  const any = key !== '<Up>' && key !== '<Down>';
  const begun = prompt.historyIndex ?? list.length;
  for (let at = begun + step; at >= 0 && at <= list.length; at += step) {
    const line = list[at];
    if (line !== undefined && !any && !line.startsWith(lookFor, isSearch ? 1 : 0)) continue;
    const value = line === undefined ? lookFor : isSearch ? searchAt(prompt.prefix, line) : line;
    return { ...prompt, lookFor, historyIndex: line === undefined ? null : at, value, cursor: value.length };
  }
  return { ...prompt, lookFor };
}

/** Puts `text` in at the caret, or over what stands there. */
export function typeAtPrompt(prompt: VimPromptState, text: string): VimPromptState {
  const { value, cursor } = prompt;
  let end = cursor;
  if (prompt.overtype) for (let i = 0; i < text.length && end < value.length; i = charEndAt(text, i)) end = charEndAt(value, end);
  return { ...prompt, value: value.slice(0, cursor) + text + value.slice(end), cursor: cursor + text.length, lookFor: null };
}

/** Where `<C-w>` deletes back to: over blanks, then over characters of one class. */
function wordBefore(value: string, cursor: number): number {
  const classAt = (at: number) => vimCharClass(charAt(value, at));
  let at = prevCharPos(value, cursor);
  while (at > 0 && /\s/.test(value[at]!)) at = prevCharPos(value, at);
  const cls = classAt(at);
  while (at > 0 && classAt(prevCharPos(value, at)) === cls) at = prevCharPos(value, at);
  return at;
}

const MOVES: Record<string, (value: string, cursor: number) => number> = {
  '<Left>': prevCharPos,
  '<Right>': nextCharPos,
  '<Home>': () => 0,
  '<End>': (value) => value.length,
  // To the character behind a space, and to the next space.
  '<S-Left>': (value, cursor) => {
    let at = cursor;
    do at = prevCharPos(value, at); while (at > 0 && value[at - 1] !== ' ');
    return at;
  },
  '<S-Right>': (value, cursor) => {
    let at = cursor;
    do at = nextCharPos(value, at); while (at < value.length && value[at] !== ' ');
    return at;
  },
};

const SAME_MOVE: Record<string, string> = {
  '<C-Left>': '<S-Left>', '<C-S-Left>': '<S-Left>', '<C-Right>': '<S-Right>', '<C-S-Right>': '<S-Right>',
  '<C-b>': '<Home>', '<C-Home>': '<Home>', '<S-Home>': '<Home>', '<C-S-Home>': '<Home>',
  '<C-e>': '<End>', '<C-End>': '<End>', '<S-End>': '<End>', '<C-S-End>': '<End>',
};

/** Two more keys that Vim types by their name at a prompt. */
const NAMED = /^<(?:Help|S-Tab)>$/;

/** The prompt after a key that edits its line or moves in it (`:help cmdline-editing`), or null when `key` does neither. */
export function editPrompt(prompt: VimPromptState, histories: PromptHistories, key: string): VimPromptState | null {
  const { value, cursor } = prompt;
  const cut = (from: number, to: number): VimPromptState => ({ ...prompt, value: value.slice(0, from) + value.slice(to), cursor: from, lookFor: null });
  if (recalls(key)) return recall(prompt, historyOf(histories, prompt.kind), key);
  const move = MOVES[SAME_MOVE[key] ?? key];
  if (move) return { ...prompt, cursor: move(value, cursor), ...(move === MOVES['<Home>'] || move === MOVES['<End>'] ? { lookFor: null } : {}) };
  if (key === '<Del>' && cursor < value.length) return cut(cursor, charEndAt(value, cursor));
  if (key === '<BS>' || key === '<C-h>' || key === '<Del>') return cut(prevCharPos(value, cursor), cursor);
  if (key === '<C-w>') return cut(wordBefore(value, cursor), cursor);
  if (key === '<C-u>') return cut(0, cursor);
  if (key === '<Insert>') return { ...prompt, overtype: !prompt.overtype };
  if (writesItsName(key) || NAMED.test(key) || !/^<.+>$/s.test(key)) return typeAtPrompt(prompt, key);
  return null;
}

/** As `editPrompt`, for a key that nobody typed: one that edits nothing is a character there, but Ctrl+F, Ctrl+] and Ctrl+^. */
export function playAtPrompt(prompt: VimPromptState, histories: PromptHistories, key: string): VimPromptState | null {
  const char = /^<C-[f\]^]>$/.test(key) ? null : findCharOf(key);
  return editPrompt(prompt, histories, key) ?? (char === null ? null : typeAtPrompt(prompt, char));
}

/**
 * The next command line that `keys` types at a prompt, as `:@` does with a register; the last key
 * comes first and what is read is taken off. Enter ends a line, and so does Esc, which nobody typed.
 * `textOf` gives what a register holds. Null when nothing is left, also for a line without an end.
 */
export function typedLine(keys: string[], histories: PromptHistories, textOf: (name: string) => string | undefined): string | null {
  const empty: VimPromptState = { kind: 'ex', prefix: ':', value: '', cursor: 0, historyIndex: null, lookFor: null };
  let prompt = empty;
  for (let key = keys.pop(); key !== undefined; key = keys.pop()) {
    if (key === '<C-v>' || key === '<C-q>' || key === '<C-k>') {
      const spelled = [key];
      let came = spell(spelled);
      while (came && 'more' in came && keys.length > 0) {
        spelled.push(keys.pop()!);
        came = spell(spelled);
      }
      if (!came || 'more' in came) continue;
      prompt = typeAtPrompt(prompt, 'name' in came ? came.name : came.text);
      if ('after' in came && came.after !== undefined) keys.push(came.after);
    } else if (key === '<C-r>') prompt = typeAtPrompt(prompt, textOf(keys.pop()!)?.replace(/\n/g, '\r') ?? '');
    else if (key === '<C-c>') prompt = empty;
    else if (/^<(?:CR|C-j|Esc)>$/.test(key)) return prompt.value;
    else {
      const next = playAtPrompt(prompt, histories, key) ?? prompt;
      // No such line in the history: vim drops the rest.
      if (recalls(key) && next.historyIndex === prompt.historyIndex) keys.length = 0;
      prompt = next;
    }
  }
  return null;
}
