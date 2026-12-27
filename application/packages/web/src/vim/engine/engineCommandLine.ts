import { EditorSelection } from '@codemirror/state';
import { applyMotion } from './engineMotion';
import type { EngineHost } from './engineHost';
import { handleVisualModeKey } from './engineVisual';
import { executeExCommandLine } from './ex';
import { handleConfirmSubstituteKey } from './exConfirm';
import { standsBehind } from './lineNotes';
import { endUndoGroup, vimStateEffect } from './state';
import type { OperatorOver, SubstituteConfirmState } from './types';
import { executeScrollCommand } from './viewport';
import { operateOnSelection } from './visualOperators';

/** Runs what was typed at `:`. Behind an operator it is a motion, from where the caret was to where the command takes it, or a text object when it leaves a selection. */
export function runPrompted(host: EngineHost, line: string, measures?: boolean): void {
  const { pending, desiredCol: wanted } = host.vim();
  const { full, hasCount } = host.getEffectiveCount(host.vim());
  const { doc, selection } = host.view.state;
  const from = doc.lineAt(selection.main.head);
  const col = selection.main.head - from.from;
  if (pending.operator) host.resetPending();
  host.setLastCommandOk(executeExCommandLine(line, { ...host.exContext(), measures, ...(pending.operator ? { backwards: 'refuse' as const } : {}) }, host.isKeyTyped()).ok);
  if (!pending.operator || host.isAborted()) return;
  const over = () => operateOver(host, { pending, count: full, hasCount, line: from.number, col, wanted, keys: [':', ...line, '<CR>'] });
  if (!host.waits((before) => { before(); over(); })) over();
}

/** The key that answers `:s///c`. After the last answer comes what stood behind the command, and the operator in front of it. */
export function answerSubstitute(host: EngineHost, asked: SubstituteConfirmState, key: string): void {
  const { view } = host;
  const { undoGroupDepth, undoGroupStarted } = host.vim();
  if (key === '<C-e>' || key === '<C-y>') return void executeScrollCommand(view, host.vim(), key, 1, host.callbacks?.viewport);
  const { doc } = view.state;
  handleConfirmSubstituteKey(view, asked, key);
  const { after, over, stepLine, place } = asked;
  if ((after === null && !over) || host.vim().confirmSub) return;
  // The changes of the last line asked about and this are one undo step, and what the answers came to stays to be read.
  const { message } = host.vim();
  view.dispatch({ effects: vimStateEffect.of({ undoGroupDepth: undoGroupDepth + 1, undoGroupStarted: undoGroupStarted || doc !== view.state.doc || stepLine === place.line }) });
  if (after !== null) host.setLastCommandOk(executeExCommandLine(after, host.exContext(), false).ok);
  if (over && !host.isAborted()) operateOver(host, over);
  if (message && !host.vim().message) view.dispatch({ effects: vimStateEffect.of({ message }) });
  endUndoGroup(view);
}

/** The operator goes over what the command did. */
function operateOver(host: EngineHost, over: OperatorOver): void {
  const { confirmSub, message: said } = host.vim();
  // `:s///c` has its answers first.
  if (confirmSub) return host.view.dispatch({ effects: vimStateEffect.of({ confirmSub: { ...confirmSub, over } }) });
  const { doc } = host.view.state;
  // An error told on the way ends the operator, in a `:norm` too.
  if (said?.isError || over.line > doc.lines || over.col > doc.line(over.line).length) return host.setLastCommandOk(false);
  operateFrom(host, over);
  const { message: now, mode } = host.vim();
  const message = standsBehind(said, now, mode === 'insert');
  if (message !== now) host.view.dispatch({ effects: vimStateEffect.of({ message }) });
}

function operateFrom(host: EngineHost, { pending, count, hasCount, line, col, wanted, keys }: OperatorOver): void {
  const { doc, selection: { main: { head } } } = host.view.state;
  const { visual, desiredCol } = host.vim();
  if (visual) {
    const op = pending.operator!;
    const mode = pending.force === '<C-v>' ? 'visual-block' : visual.mode;
    host.setPending({ register: pending.register });
    host.view.dispatch({ effects: vimStateEffect.of({ mode, visual: { ...visual, mode, dollarSticky: desiredCol === Infinity } }) });
    if (op === '!') handleVisualModeKey(host, op);
    else operateOnSelection(host, op, count, false, { keys: [...op, ...(pending.force ? [pending.force] : []), ...keys], forced: { count: hasCount ? count : null }, exclusive: pending.force === '<C-v>' });
    return;
  }
  host.view.dispatch({ selection: EditorSelection.cursor(doc.line(line).from + col), effects: vimStateEffect.of({ pending }) });
  // A block still goes to the line's end when that was wanted before, and the command took no other column.
  applyMotion(host, { head, inclusive: false, linewise: false, desiredCol, failed: false, isJump: false, byEnd: (desiredCol ?? wanted) === Infinity }, keys);
}
