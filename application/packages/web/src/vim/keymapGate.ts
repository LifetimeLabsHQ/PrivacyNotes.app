import {
  cursorCharLeft,
  cursorCharRight,
  cursorLineBoundaryBackward,
  cursorLineBoundaryForward,
  cursorLineDown,
  cursorLineUp,
  deleteCharForward,
  indentLess,
  indentMore,
  deleteGroupForward,
  selectCharLeft,
  selectCharRight,
  selectDocEnd,
  selectDocStart,
  selectGroupLeft,
  selectGroupRight,
  selectLineBoundaryBackward,
  selectLineBoundaryForward,
  selectLineDown,
  selectLineUp,
  selectPageDown,
  selectPageUp,
} from '@codemirror/commands';
import type { Extension } from '@codemirror/state';
import { keymap, type Command, type EditorView } from '@codemirror/view';

/**
 * CodeMirror's own editing keys, gated to Vim's insert/replace mode only (spec 6.2).
 * Outside insert mode these bindings return false and do not prevent the key, so
 * Tab moves focus in normal and visual mode and standard keymaps never mutate text
 * on keys Vim leaves alone.
 */
export function insertOnlyKeymaps(isInsert: (view: EditorView) => boolean): Extension {
  const only = (command: Command): Command => (view) => isInsert(view) && command(view);
  return keymap.of([
    { key: 'Delete', run: only(deleteCharForward) },
    { key: 'ArrowLeft', run: only(cursorCharLeft), shift: only(selectCharLeft) },
    { key: 'ArrowRight', run: only(cursorCharRight), shift: only(selectCharRight) },
    { key: 'ArrowUp', run: only(cursorLineUp), shift: only(selectLineUp) },
    { key: 'ArrowDown', run: only(cursorLineDown), shift: only(selectLineDown) },
    { key: 'Home', run: only(cursorLineBoundaryBackward), shift: only(selectLineBoundaryBackward) },
    { key: 'End', run: only(cursorLineBoundaryForward), shift: only(selectLineBoundaryForward) },
    // The browser's own way of selecting ends with the lines that are drawn.
    { key: 'PageUp', shift: only(selectPageUp) },
    { key: 'PageDown', shift: only(selectPageDown) },
    { key: 'Ctrl-Shift-ArrowLeft', mac: 'Alt-Shift-ArrowLeft', run: only(selectGroupLeft) },
    { key: 'Ctrl-Shift-ArrowRight', mac: 'Alt-Shift-ArrowRight', run: only(selectGroupRight) },
    { key: 'Ctrl-Shift-Home', mac: 'Cmd-Shift-ArrowUp', run: only(selectDocStart) },
    { key: 'Ctrl-Shift-End', mac: 'Cmd-Shift-ArrowDown', run: only(selectDocEnd) },
    { mac: 'Cmd-Shift-ArrowLeft', run: only(selectLineBoundaryBackward) },
    { mac: 'Cmd-Shift-ArrowRight', run: only(selectLineBoundaryForward) },
    { key: 'Ctrl-Delete', mac: 'Alt-Delete', run: only(deleteGroupForward) },
    { key: 'Tab', run: only(indentMore), shift: only(indentLess) },
  ]);
}
