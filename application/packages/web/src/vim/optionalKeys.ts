import type { EditorView } from '@codemirror/view';
import { getVimController, insertLike, type VimController, type VimEngineState, type VimMode } from './engine/index';
import { vimInputPending } from './escapeGuard';
import { isMappedInMode } from './mappings';

/**
 * Whether vim takes a key the browser keeps otherwise (F keys, Insert, a
 * modified arrow in insert mode): mapped, awaited (`r`, `f`) or going on with
 * a begun mapping. Waiting keys that make no mapping with it run first, as
 * in vim, and the key is judged in the mode they leave.
 */
export function vimTakesKey(view: EditorView, ctrl: VimController, mode: VimMode, operator: boolean, tok: string, awaited: boolean): boolean {
  if (ctrl.hasPendingMapping()) {
    if (ctrl.continuesMapping(tok)) return true;
    // An operator they leave needs no second look: `awaited` counts it, or
    // the normal-mode path a key not taken goes on to asks again.
    mode = ctrl.getState().mode;
  }
  return isMappedInMode(mode, operator, tok) || (awaited && vimInputPending(view));
}

/** Whether insert mode takes the next key for something else than text: after `<C-v>`, `<C-r>`, `<C-g>` or `<C-\\>`. */
export const awaitsCharacter = (ins: VimEngineState['insertSession']): boolean =>
  !!ins && (!!ins.spelled || !!ins.ctrlRWaiting || !!ins.ctrlGWaiting || !!ins.leaving);

/** Types a begun mapping out, as its timeout would, before a key vim does not take; the mode it leaves. */
export function typeOutPending(ctrl: VimController): VimMode {
  if (ctrl.hasPendingMapping()) ctrl.flushPendingMapping();
  return ctrl.getState().mode;
}

/**
 * Before the text is left or sent for the last time: a character that waits
 * for the rest of a mapping is in the note already for whoever typed it. A
 * command that waits in normal mode is no text, and is not run.
 */
export function typeOutText(view: EditorView): void {
  const ctrl = getVimController(view);
  if (!ctrl) return;
  const { mode, prompt } = ctrl.getState();
  if (insertLike(mode) && !prompt) typeOutPending(ctrl);
}
