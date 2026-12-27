import { logException, type EditorView } from '@codemirror/view';
import { getVimController, keyFromKeyboardEvent, type VimController } from './engine/index';
import { altGrChar, cancelHeldKeys, clipboardCancels, holdKey } from './clipboardRegisters';
import { isAppChord } from './ctrlKeys';
import { cancelRead } from './escapeGuard';
import { isPasteKey } from './systemKeys';

/**
 * The keys of a prompt that go to vim besides plain characters. Tab, Ctrl+F, H, K, L and S stay with
 * the browser and the app, as in insert mode, and so does selecting with Shift.
 */
const PROMPT_KEYS = new Set([
  '<Esc>', '<C-c>', '<C-[>', '<CR>', '<C-j>', '<BS>', '<Del>', '<Insert>',
  '<Left>', '<Right>', '<Up>', '<Down>', '<Home>', '<End>', '<PageUp>', '<PageDown>',
  '<C-Left>', '<C-Right>', '<C-Home>', '<C-End>', '<S-Up>', '<S-Down>',
  '<C-b>', '<C-e>', '<C-g>', '<C-n>', '<C-p>', '<C-q>', '<C-r>', '<C-t>', '<C-u>', '<C-v>', '<C-w>', '<C-\\>',
]);

/** The field cannot hold a line break and shows nothing of a control character: it gets the sign for it, `\u241b` for an escape. */
const inField = (value: string) => Array.from(value, (c) => {
  const code = c.charCodeAt(0);
  return code < 0x20 ? String.fromCharCode(0x2400 + code) : c;
}).join('');
const fromField = (value: string) => value.replace(/[\u2400-\u241f]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x2400));

const isCharacter = (key: string) => !/^<.+>$/s.test(key);

/** Whether an open prompt takes the key. */
export function promptTakes(ctrl: VimController, key: string): boolean {
  const { prompt } = ctrl.getState();
  return !!prompt && (!!prompt.spelled || !!prompt.awaitsRegister || !!prompt.leaves || isCharacter(key) || PROMPT_KEYS.has(key));
}

function takenByVim(event: KeyboardEvent, key: string, input: HTMLInputElement, ctrl: VimController): boolean {
  const { prompt } = ctrl.getState();
  if (prompt?.spelled || prompt?.awaitsRegister || prompt?.leaves) return true;
  // Over a selection made in the field the browser types and deletes, and Shift+Delete cuts.
  if ((isCharacter(key) || key === '<BS>' || key === '<Del>') && (input.selectionStart !== input.selectionEnd || (key === '<Del>' && event.shiftKey))) return false;
  return promptTakes(ctrl, key);
}

/**
 * Gives a prompt's field its keys; `closed` is called when one ends the prompt. What the browser puts
 * in itself, as from an input method or a paste, goes to vim afterwards. Returns what shows a prompt.
 */
export function promptField(input: HTMLInputElement, view: EditorView, closed: () => void): (prompt: { value: string; cursor: number }) => void {
  const sync = (ctrl: VimController) => ctrl.setPromptValue(fromField(input.value), input.selectionStart ?? input.value.length);
  const synced = () => {
    const ctrl = getVimController(view);
    if (ctrl?.getState().prompt && fromField(input.value) !== ctrl.getState().prompt!.value) sync(ctrl);
  };
  input.addEventListener('keydown', (event) => {
    const ctrl = getVimController(view);
    if (!ctrl || event.isComposing || event.keyCode === 229 || isAppChord(view, event)) return;
    const key = altGrChar(event) ? event.key : keyFromKeyboardEvent(event);
    if (clipboardCancels(view) && key && /^<(?:Esc|C-c|C-\[)>$/.test(key)) {
      event.preventDefault();
      event.stopPropagation();
      cancelRead(view);
      closed();
      return;
    }
    if (holdKey(view, event) || isPasteKey(event)) return;
    if (!key || !takenByVim(event, key, input, ctrl)) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      sync(ctrl);
      ctrl.handleKey(key);
    } catch (e) {
      // The prompt may be gone all the same, and the keyboard must not go with it.
      logException(view.state, e);
    }
    const after = ctrl.getState();
    if (!after.prompt && !after.confirmActive) closed();
  });
  // An input method would write beside the text that is still to come.
  input.addEventListener('compositionstart', () => cancelHeldKeys(view));
  input.addEventListener('input', synced);
  input.addEventListener('keyup', synced);

  let shown = { value: '', cursor: 0 };
  return ({ value: line, cursor }) => {
    const value = inField(line);
    // The caret the reader placed in the field stays while the line is the same.
    if (value === shown.value && cursor === shown.cursor && value === input.value) return;
    shown = { value, cursor };
    if (input.value !== value) input.value = value;
    if (input.selectionStart !== cursor) input.setSelectionRange(cursor, cursor);
  };
}
