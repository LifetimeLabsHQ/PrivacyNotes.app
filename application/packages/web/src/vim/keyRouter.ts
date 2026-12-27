import type { Extension } from '@codemirror/state';
import { EditorView, logException, ViewPlugin } from '@codemirror/view';
import { getVimController, APP_OWNED_KEY, chordChar, insertLike, keyFromKeyboardEvent, vimStateField } from './engine/index';
import { altGrChar, clipboardHolds, MODIFIER, setActiveClipboardView } from './clipboardRegisters';
import { isAppChord } from './ctrlKeys';
import { APP_KEYS, matchesKey } from '../shortcutMatch';
import { vimInputPending } from './escapeGuard';
import { IS_MAC, isPasteKey, systemKeys } from './systemKeys';
import { isMappedInMode } from './mappings';
import { awaitsCharacter, typeOutPending, typeOutText, vimTakesKey } from './optionalKeys';
import { promptTakes } from './promptField';

/** Insert-mode Ctrl keys owned by Vim per `CTRL_TABLE`. */
const INSERT_VIM_CTRL = new Set([
  '<C-w>', '<C-u>', '<C-t>', '<C-d>', '<C-o>', '<C-r>', '<C-a>', '<C-y>', '<C-e>', '<C-v>', '<C-q>', '<C-g>', '<C-j>', '<CR>', '<C-@>', '<C-\\>',
  '<C-Left>', '<C-Right>', '<C-Home>', '<C-End>',
]);

/**
 * Ctrl arrows with a vim 9.2 default in normal and visual mode (`:help
 * <C-Left>`, `<C-Home>`, `<C-End>`; `<C-Up>` and `<C-Down>` move as the
 * plain arrows). Ctrl+Shift+Up and Down and Ctrl+PageUp and PageDown have
 * none here and stay with the browser unless mapped.
 */
const VIM_CTRL_ARROWS = [
  '<C-Left>', '<C-Right>', '<C-S-Left>', '<C-S-Right>', '<C-Up>', '<C-Down>',
  '<C-Home>', '<C-End>', '<C-S-Home>', '<C-S-End>',
];

/** A page that closes takes no focus away, so nothing else types out what waits. Before the listeners that save the note. */
const closing = ViewPlugin.define((view) => {
  const leave = () => typeOutText(view);
  const events = ['beforeunload', 'pagehide'];
  for (const name of events) window.addEventListener(name, leave, true);
  return { destroy: () => { for (const name of events) window.removeEventListener(name, leave, true); } };
});

/** Ctrl or Shift with an arrow or paging key. */
const MODIFIED_NAMED = /^<(?:C-S-|C-|S-)(?:Up|Down|Left|Right|Home|End|PageUp|PageDown)>$/;

/** Normal-mode Ctrl keys owned by Vim per `CTRL_TABLE`, and the Ctrl arrows vim 9.2 moves with. */
const NORMAL_VIM_CTRL = new Set([
  '<C-f>', '<C-b>', '<C-d>', '<C-u>', '<C-e>', '<C-y>', '<C-r>', '<C-v>', '<C-q>',
  '<C-o>', '<C-i>', '<C-a>', '<C-x>', '<C-n>', '<C-p>', '<C-j>', '<CR>', '<C-\\>', ...VIM_CTRL_ARROWS, ...(IS_MAC ? ['<C-w>'] : []),
]);

/** Visual-mode Ctrl keys owned by Vim per `CTRL_TABLE`, and the Ctrl arrows vim 9.2 moves with. `<C-r>` does nothing there, but the browser would load the page again. */
const VISUAL_VIM_CTRL = new Set([
  '<C-f>', '<C-b>', '<C-d>', '<C-u>', '<C-e>', '<C-y>', '<C-r>', '<C-v>', '<C-q>', '<C-x>', '<C-a>', '<C-n>', '<C-p>', '<C-j>', '<CR>', '<C-\\>', ...VIM_CTRL_ARROWS, ...(IS_MAC ? ['<C-w>'] : []),
]);

const defaultComposing = (event: KeyboardEvent): boolean => event.isComposing || event.keyCode === 229;

/** The app's undo and redo as the formatted view has them; Ctrl+Y is a key of vim's. */
function undoKey(event: KeyboardEvent): 'u' | 'redo' | null {
  const { ctrlKey, metaKey, altKey, shiftKey } = event;
  if (altKey || chordChar(event) !== 'z' || metaKey !== IS_MAC || ctrlKey === IS_MAC) return null;
  return shiftKey ? 'redo' : 'u';
}

/**
 * Gives each key pressed to vim, the app or the browser: by the mode, by what is
 * mapped or awaited, and never while an input method is composing.
 */
export function vimKeyRouter(isComposing: (event: KeyboardEvent) => boolean = defaultComposing): Extension {
  const handlers = {
    keydown(event: KeyboardEvent, view: EditorView): boolean {
      const ctrl = getVimController(view);
      if (!ctrl || MODIFIER.test(event.key)) return false;
      if (isComposing(event)) {
        // No mapping goes on with a composed character: what waits for one is typed first.
        typeOutPending(ctrl);
        return false;
      }
      if (event.key === 'Escape' && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) return false;
      if (isAppChord(view, event)) {
        if (!ctrl.getState().prompt) ctrl.endCommand(true);
        return false;
      }
      setActiveClipboardView(view);
      const snap = ctrl.getState();
      const typing = insertLike(snap.mode);
      if (isPasteKey(event)) {
        if (typing) typeOutPending(ctrl);
        return false;
      }

      // The browser has nothing to undo: every edit here is one of vim's.
      const kind = undoKey(event);
      if (kind && !snap.prompt && !isMappedInMode(snap.mode, snap.pendingOperator !== null, '<C-z>') && !awaitsCharacter(view.state.field(vimStateField).insertSession)) {
        ctrl.undoOrRedo(kind);
        event.preventDefault();
        event.stopPropagation();
        return true;
      }

      // A prompt is open, and the focus still in the text.
      if (snap.prompt && !snap.confirmActive) {
        const tok = altGrChar(event) ? event.key : keyFromKeyboardEvent(event);
        if (!tok || !promptTakes(ctrl, tok)) return false;
        event.preventDefault();
        event.stopPropagation();
        ctrl.handleKey(tok);
        return true;
      }

      const own = systemKeys(event, typing);
      if (own && !isMappedInMode(snap.mode, snap.pendingOperator !== null, keyFromKeyboardEvent(event) ?? '')) {
        event.preventDefault();
        event.stopPropagation();
        for (const key of own) ctrl.handleKey(key);
        return true;
      }

      const dispatch = (tok: string, alwaysConsume = false): boolean => {
        if (!ctrl.handleKey(tok) && !alwaysConsume) return false;
        event.preventDefault();
        event.stopPropagation();
        return true;
      };

      if (typing) {
        if (snap.message && !clipboardHolds(view)) ctrl.clearMessage();
        // A key vim does not take types a begun mapping out first, as its
        // timeout would; if that left insert mode, the key is read again there.
        const toBrowser = (): boolean => (insertLike(typeOutPending(ctrl)) ? false : handlers.keydown(event, view));
        if (event.metaKey) return toBrowser();

        const waitingLiteral = awaitsCharacter(view.state.field(vimStateField).insertSession);
        // A Ctrl or Shift arrow or paging key that is mapped, or goes on with
        // a begun mapping (`<Leader><S-Up>`), goes to vim, as in normal mode.
        const vimNamed = (tok: string) => MODIFIED_NAMED.test(tok) && vimTakesKey(view, ctrl, snap.mode, false, tok, false);

        // The browser types what AltGr or Option make, unless vim waits for a key, has it mapped or writes over the old text.
        const char = altGrChar(event);
        if (char && !waitingLiteral && snap.mode !== 'replace' && !vimTakesKey(view, ctrl, snap.mode, false, event.key, false)) return toBrowser();
        if (!char && event.altKey && !event.ctrlKey) return toBrowser();

        if (event.ctrlKey && !event.altKey) {
          const tok = keyFromKeyboardEvent(event);
          if (!tok) return toBrowser();
          // A modified arrow or paging key is judged after the waiting keys ran, in the mode they leave.
          const vimTakes = MODIFIED_NAMED.test(tok) ? vimNamed(tok) : isMappedInMode(snap.mode, false, tok);
          if (!waitingLiteral && !INSERT_VIM_CTRL.has(tok) && !vimTakes) {
            return toBrowser();
          }
          return dispatch(tok);
        }

        // Shift+Arrow / Shift+Home / Shift+End go to insertOnlyKeymaps for selection, unless mapped.
        const tok = char ? event.key : keyFromKeyboardEvent(event);
        if (!tok) return toBrowser();
        const mappedNamed = !waitingLiteral && vimNamed(tok);
        if (event.shiftKey && !mappedNamed && /^(?:ArrowLeft|ArrowRight|ArrowUp|ArrowDown|Home|End)$/.test(event.key)) {
          return toBrowser();
        }

        if (
          waitingLiteral
          || char
          || mappedNamed
          || tok === '<CR>'
          || tok === '<BS>'
          || tok === '<Del>'
          || tok === '<Tab>'
          || tok === '<S-Tab>'
          || tok === '<Left>'
          || tok === '<Right>'
          || tok === '<Up>'
          || tok === '<Down>'
          || tok === '<Home>'
          || tok === '<End>'
          || tok === '<PageUp>'
          || tok === '<PageDown>'
          || tok === '<Insert>'
          || ([...event.key].length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey)
          || (APP_OWNED_KEY.test(tok) && vimTakesKey(view, ctrl, snap.mode, false, tok, false))
        ) {
          return dispatch(tok);
        }
        return toBrowser();
      }

      // Normal, visual, operator-pending, prompt, or confirm mode
      if (event.metaKey) return false;
      // A listing covers the text until the next key, which does its own work as well.
      if (snap.message?.text.includes('\n') && !clipboardHolds(view)) ctrl.clearMessage();
      // After a begun mapping was typed out for a key vim does not take, read the key again in the
      // state it left: another mode, an operator pending (`d`) or a key awaited (`f`).
      const readAgain = (): boolean => {
        const s = ctrl.getState();
        const same = s.mode === snap.mode && s.pendingOperator === snap.pendingOperator && s.hasPendingWaiting === snap.hasPendingWaiting;
        return same ? false : handlers.keydown(event, view);
      };

      // A character typed with AltGr or a Mac's Option (`@`, `ą`) is that character.
      if (altGrChar(event)) {
        try {
          ctrl.handleKey(event.key);
        } catch (e) {
          logException(view.state, e);
        } finally {
          event.preventDefault();
          event.stopPropagation();
        }
        return true;
      }

      // Leave Tab / Shift+Tab for focus navigation unless user-mapped, or vim
      // awaits a key (`r<Tab>`, `f<Tab>`) or a begun mapping's next one.
      if (event.key === 'Tab' && !event.ctrlKey && !event.altKey) {
        const tok = event.shiftKey ? '<S-Tab>' : '<Tab>';
        if (!vimTakesKey(view, ctrl, snap.mode, snap.pendingOperator !== null, tok, true)) return readAgain();
        try {
          ctrl.handleKey(tok);
        } finally {
          event.preventDefault();
          event.stopPropagation();
        }
        return true;
      }

      // Ctrl chords in normal/visual mode
      if (event.ctrlKey && !event.altKey && !event.metaKey) {
        const tok = keyFromKeyboardEvent(event);
        if (!tok) return false;
        const isVis = snap.mode === 'visual' || snap.mode === 'visual-line' || snap.mode === 'visual-block';
        const allowed = isVis ? VISUAL_VIM_CTRL : NORMAL_VIM_CTRL;
        const mapped = isMappedInMode(snap.mode, snap.pendingOperator !== null, tok);
        const hasPending = vimInputPending(view) || ctrl.hasPendingMapping();
        // The command list opens in the middle of a command too, or what is typed for it would go to the note.
        if (hasPending && !allowed.has(tok) && !mapped && !snap.hasPendingWaiting && matchesKey(event, APP_KEYS.quickSwitcher, true)) {
          ctrl.endCommand(true);
          return false;
        }
        if (!allowed.has(tok) && !mapped && !hasPending) return false;
        return dispatch(tok, allowed.has(tok));
      }

      // The rest with Alt has no name in vim: it is the app's and the browser's (Ctrl+Alt+F).
      if (event.altKey) return false;

      const tok = keyFromKeyboardEvent(event);
      if (!tok) return false;
      if (APP_OWNED_KEY.test(tok) && !vimTakesKey(view, ctrl, snap.mode, snap.pendingOperator !== null, tok, true)) return readAgain();

      // Plain single printable character in normal/visual mode: always prevent browser typing.
      const isPlainChar = [...event.key].length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey;
      return dispatch(tok, isPlainChar);
    },
    blur(_event: FocusEvent, view: EditorView): boolean {
      typeOutText(view);
      return false;
    },
  };
  return [closing, EditorView.domEventHandlers({
    ...handlers,
    keydown(event, view) {
      try {
        return handlers.keydown(event, view);
      } catch (error) {
        // After an error of our own the browser would type the key into the text.
        event.preventDefault();
        event.stopPropagation();
        logException(view.state, error);
        return true;
      }
    },
  })];
}
