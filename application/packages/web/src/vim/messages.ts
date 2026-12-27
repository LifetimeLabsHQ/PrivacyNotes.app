import type { EditorView } from '@codemirror/view';
import { getVimController } from './engine/index';

/** CSS class for error messages shown in the mode bar (theme danger colour). */
export const VIM_ERROR = 'pn-vim-error';

/** CSS class for informational messages shown in the mode bar (muted colour). */
export const VIM_INFO = 'pn-vim-info';

/** Display a status/error message in the view's native Vim engine state. */
export function setVimMessage(view: EditorView, text: string, isError = false): void {
  const ctrl = getVimController(view);
  if (ctrl) ctrl.setMessage(text, isError);
}
