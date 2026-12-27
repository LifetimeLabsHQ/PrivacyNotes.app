import { EditorSelection } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { afterJump } from './marks';
import { insertLike, vimStateEffect, vimStateField } from './state';
import type { InsertSessionState } from './types';
import { charEndAt, displayColOf } from './unicode';

/** Back to the insertion that i_CTRL-O left, once what ran instead of its command is over. Of the column wanted nothing stays. */
export function goBack(view: EditorView, outer: InsertSessionState): void {
  const { mode } = view.state.field(vimStateField);
  if (insertLike(mode)) return;
  leaveTo(view, outer);
  finishOneShot(view);
}

/** The same before the last step, which `finishOneShot` takes once nothing is left to type. */
export function leaveTo(view: EditorView, outer: InsertSessionState): void {
  const { desiredCol } = view.state.field(vimStateField);
  view.dispatch({ effects: vimStateEffect.of({ desiredCol: desiredCol === null ? null : 0, insertSession: { ...outer, ended: true, startPos: view.state.selection.main.head, startCol: undefined, replaceSnapshots: [] } }) });
}

/** After a key of an i_CTRL-O command: back to insert (or replace) mode once nothing waits. */
export function finishOneShot(view: EditorView): void {
  const vim = view.state.field(vimStateField);
  const { insertSession: session, pending, message } = vim;
  if (vim.mode !== 'normal' || !session?.oneShotNormal || vim.prompt) return;
  if (pending.operator !== null || pending.waitingFor !== null || pending.count !== '' || pending.times || pending.register !== null) return;
  const { head } = view.state.selection.main;
  const { from, to, number, text } = view.state.doc.lineAt(head);
  // Behind the last character once more, when it stood there before or the column it keeps to lies further on.
  const onLast = head < to && from + charEndAt(text, head - from) === to;
  const beyond = vim.desiredCol !== null && vim.desiredCol > displayColOf(text, head - from, vim.options.tabstop);
  const atEnd = onLast && (vim.oneShotLine === number || beyond);
  // Only what went there itself begins the insertion behind the text; `<C-w>` stops where it began.
  const went = session.oneShotToEnd || number !== vim.oneShotLine;
  const began = atEnd && went && beyond ? to : head;
  const wrapped = message?.text.startsWith('search hit ') === true;
  // The command is over here, and with it its jump, not when the insertion ends.
  const jumped = afterJump(view.state.doc, vim, head);
  view.dispatch({
    ...(atEnd ? { selection: EditorSelection.cursor(to) } : {}),
    effects: vimStateEffect.of({
      mode: session.isReplace ? 'replace' : 'insert',
      oneShotLine: null,
      desiredCol: vim.desiredCol ?? (atEnd ? displayColOf(text, head - from, vim.options.tabstop) : null),
      insertSession: { ...session, oneShotNormal: false, firstStop: began, startPos: began, startCol: undefined },
      ...(wrapped ? { message: null } : {}),
      ...jumped,
    }),
  });
}
