import type { Transaction } from '@codemirror/state';
import type { VimEngineState } from './state';
import { savedLines } from './lineChanges';
import { changeStart } from './undoTree';
import type { LineUndoState } from './types';

/** Commands after which there is no line for `U`: they open lines or take whole ones. */
const FORGETS = /^(open-[oO]|replace-cr|retab|ex-copy|ex-move|delete-line|ex-delete)$/;
/** Commands that change a single line and leave the one `U` has. */
const PASSES = /^(put-line|put-block|visual-put|block-fill|substitute|substitute-confirm|insert-move|=)$/;

/**
 * The line `U` brings back: the one changed last, as it was before the first of the changes made to it in a
 * row. Vim keeps it by its number. A change of several lines at once leaves it as it is.
 */
export function followLineUndo({ lineUndo, insertSession }: VimEngineState, tr: Transaction, name: string): LineUndoState | null {
  if (FORGETS.test(name)) return null;
  if (PASSES.test(name)) return lineUndo;
  const { doc } = tr.startState;
  const opens = tr.newDoc.lines > doc.lines;

  // Of several lines it may be that only one changed, or that vim keeps only one.
  const saved = tr.annotation(savedLines);
  const kept = saved?.length === 1 && saved[0]!.countA === saved[0]!.countB ? saved[0] : undefined;
  if (kept && kept.countA > 1) return lineUndo;
  if (name === 'tilde' && saved && saved.length > 1) return null;
  let [from, to] = kept?.countA === 1 ? [doc.line(kept.first).from, 0] : [Infinity, 0];
  if (from === Infinity) {
    tr.changes.iterChangedRanges((a, b) => {
      from = Math.min(from, a);
      to = Math.max(to, b);
    });
  }
  if (from === Infinity && name !== 'insert') return lineUndo;
  const { head } = tr.startState.selection.main;
  const line = doc.lineAt(name === 'insert' ? head : from);
  const alone = name === 'insert' || to <= line.to;
  if (!alone && name === 'change-line') return null;
  if (name === 'insert') {
    // Opening a line in insert mode forgets it, and the insertion keeps no other one before the caret is moved.
    if (opens) return null;
    if (insertSession && !insertSession.ended && !insertSession.pendingUndoBreak && insertSession.edited) return lineUndo;
  }
  if (!alone || lineUndo?.lineNumber === line.number) return lineUndo;
  const start = Math.min(tr.annotation(changeStart)?.pos ?? head, doc.length);
  return { lineNumber: line.number, originalText: line.text, originalCol: start >= line.from && start <= line.to ? start - line.from : 0 };
}
