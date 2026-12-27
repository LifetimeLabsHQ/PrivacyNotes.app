import { chordChar } from './engine/index';

/** Keys a system moves and deletes with, by words and by lines, and what they are in vim. */
type SystemKey = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey'>;

export const IS_MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || '');

// As MacVim has them (`macmap.vim`). The browser's own go no further than the lines that are drawn.
const MAC_MOVES: Record<string, readonly string[]> = {
  'Cmd+ArrowLeft': ['<Home>'],
  'Cmd+ArrowRight': ['<End>'],
  'Cmd+ArrowUp': ['<C-Home>'],
  'Cmd+ArrowDown': ['<C-End>'],
  'Opt+ArrowLeft': ['<C-Left>'],
  'Opt+ArrowRight': ['<C-Right>'],
  'Opt+ArrowUp': ['{'],
  'Opt+ArrowDown': ['}'],
};
const TYPING: Record<string, readonly string[]> = IS_MAC
  ? { ...MAC_MOVES, 'Opt+ArrowUp': ['<C-o>', '{'], 'Opt+ArrowDown': ['<C-o>', '}'], 'Opt+Backspace': ['<C-w>'], 'Cmd+Backspace': ['<C-u>'] }
  : { 'Ctrl+Backspace': ['<C-w>'] };

/** Ctrl+Shift+V pastes in a browser as in a terminal, and is not the `<C-v>` it would be by its letter. */
export const isPasteKey = (event: SystemKey & Pick<KeyboardEvent, 'code'>): boolean => !IS_MAC && event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey && chordChar(event) === 'v';

/** The vim keys for one of the system's, or null. While typing, Shift selects with them, which is not vim's. */
export function systemKeys({ key, ctrlKey, altKey, metaKey, shiftKey }: SystemKey, typing: boolean): readonly string[] | null {
  if ([ctrlKey, altKey, metaKey].filter(Boolean).length !== 1 || (shiftKey && typing)) return null;
  const table = typing ? TYPING : IS_MAC ? MAC_MOVES : {};
  return table[`${ctrlKey ? 'Ctrl' : altKey ? 'Opt' : 'Cmd'}+${key}`] ?? null;
}
