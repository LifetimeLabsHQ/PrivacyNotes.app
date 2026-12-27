import type { Extension } from '@codemirror/state';
import { highlightSpecialChars } from '@codemirror/view';

const SPECIAL_CHARS = new RegExp(`[${String.fromCharCode(0x00)}-${String.fromCharCode(0x08)}${String.fromCharCode(0x0b)}-${String.fromCharCode(0x1f)}${String.fromCharCode(0x7f)}-${String.fromCharCode(0x9f)}]`, 'g');

/** Shows control characters as vim does, `^[` and `<80>`: the text would seem to have nothing there. */
export const controlChars = (): Extension => highlightSpecialChars({
  specialChars: SPECIAL_CHARS,
  render(code) {
    const shown = document.createElement('span');
    shown.className = 'pn-vim-control';
    shown.textContent = code < 0x80 ? `^${String.fromCharCode(code ^ 0x40)}` : `<${code.toString(16)}>`;
    return shown;
  },
});
