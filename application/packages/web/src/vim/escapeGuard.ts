import { Prec, type Extension } from '@codemirror/state';
import { EditorView, logException } from '@codemirror/view';
import { getVimController, recordMacroKeys, vimStateField } from './engine/index';
import { cancelHeldKeys, clipboardCancels, clipboardHolds, holdKey } from './clipboardRegisters';
import { isMappedInMode } from './mappings';

const defaultComposing = (event: KeyboardEvent): boolean => event.isComposing || event.keyCode === 229;

/** True when Vim has a half-typed command (operator, count, register, or prefix). */
export function vimInputPending(view: EditorView): boolean {
  const ctrl = getVimController(view);
  if (!ctrl) return false;
  const s = ctrl.getState();
  return !!(s.pendingOperator || s.pendingCount || s.pendingRegister || s.pendingKeys || s.hasPendingWaiting);
}

/**
 * True when Esc cancels something inside Vim:
 * half-typed command, pending multi-key mapping, insert `<C-o>`, open prompt/confirm,
 * open status/error message, active search highlight, or a pending clipboard read.
 */
export function vimPending(view: EditorView): boolean {
  const ctrl = getVimController(view);
  if (!ctrl) return false;
  const s = ctrl.getState();
  return (
    vimInputPending(view)
    || ctrl.hasPendingMapping()
    || s.oneShotNormal
    || !!s.prompt
    || s.confirmActive
    || !!s.message
    || (s.hlsearch && s.options.hlsearch)
    || clipboardHolds(view)
  );
}

/**
 * A pending Vim action has priority over the find bar. With neither
 * active, the guard still consumes Escape to keep the note open.
 */
export function vimTakesEscape(view: EditorView): boolean {
  const ctrl = getVimController(view);
  if (!ctrl) return false;
  const s = ctrl.getState();
  return s.mode !== 'normal' || s.recordingReg !== null || vimPending(view) || isMappedInMode('normal', false, '<Esc>');
}

/**
 * Dispatch an Escape-equivalent key (`<Esc>`, `<C-c>`, or `<C-[>`) into Vim,
 * clearing pending mappings, messages, and search highlight even if a handler throws.
 * False when a mapping that it completes reads the clipboard: the key waits behind that.
 */
export function escapeIntoVim(view: EditorView, key: '<Esc>' | '<C-c>' | '<C-[>' = '<Esc>'): boolean {
  const ctrl = getVimController(view);
  if (!ctrl) return true;
  try {
    // Keys held back for a mapping are typed first, but for Ctrl+C, which drops them.
    if (key === '<C-c>') ctrl.cancelPendingMapping();
    else if (!ctrl.continuesMapping(key) && clipboardHolds(view)) return false;
    ctrl.handleKey(key);
    return true;
  } finally {
    ctrl.clearMessage();
    ctrl.clearSearchHighlight();
  }
}

/**
 * Cancel a pending clipboard read cleanly on Esc or Ctrl+C without triggering user mappings.
 * A macro being recorded gets the key only where it ends an insertion.
 */
export function cancelRead(view: EditorView): void {
  cancelHeldKeys(view);
  const ctrl = getVimController(view);
  if (!ctrl) return;
  const s = ctrl.getState();
  try {
    ctrl.cancelPendingMapping();
    if (s.prompt) ctrl.handleKey('<Esc>');
    else if (s.mode === 'insert' || s.mode === 'replace') {
      ctrl.exitInsert();
      // Played again there is a text to wait for, and nothing else would end the insertion.
      if (view.state.field(vimStateField).macro.recordingReg !== null) recordMacroKeys(view, ['<Esc>']);
    } else if (s.mode === 'visual' || s.mode === 'visual-line' || s.mode === 'visual-block') ctrl.exitVisual();
  } finally {
    ctrl.clearMessage();
    ctrl.clearSearchHighlight();
  }
}

/**
 * Esc on the Vim editor's content (spec 6.5, "The Escape guard").
 * Runs at highest precedence before Vim's keydown router so it sees pending
 * state before anything clears it.
 */
export function escapeGuard(isComposing: (event: KeyboardEvent) => boolean = defaultComposing): Extension {
  return Prec.highest(
    EditorView.domEventHandlers({
      keydown(event, view) {
        if (event.key !== 'Escape' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
        const ctrl = getVimController(view);
        if (!ctrl) return false;
        if (isComposing(event)) return true;

        if (clipboardCancels(view)) {
          try {
            cancelRead(view);
          } catch (e) {
            logException(view.state, e);
          } finally {
            event.preventDefault();
            event.stopPropagation();
          }
          return true;
        }
        if (clipboardHolds(view)) return false;

        // Idle normal mode: as in vim, Esc stays in the editor and does
        // nothing. :q, ZZ, Tab or the mouse leave it.
        if (!vimTakesEscape(view)) {
          event.preventDefault();
          event.stopPropagation();
          return true;
        }

        try {
          if (!escapeIntoVim(view, '<Esc>')) holdKey(view, event);
        } catch (e) {
          logException(view.state, e);
        } finally {
          event.preventDefault();
          event.stopPropagation();
        }
        return true;
      },
    }),
  );
}
