import { firstNonBlankInText, sameColumn } from './motions';
import type { OperatorKind } from './types';
import { executeExCommandLine } from './ex';
import {
  executeDeleteChars,
  executeJoinLines,
  executeToggleCaseChars,
} from './operators';
import { executeAddSubtract } from './numbers';
import { enterOrToggleVisual } from './visual';
import { undoLine, undoOrRedo } from './undoCommands';
import { enterInsertMode } from './insert';
import { openPrompt } from './prompt';
import { remember } from './promptKeys';
import { errorNote } from './lineNotes';
import { takesMacro } from './engineMacro';
import { handleNormalWaitingKey } from './engineWaiting';
import { applyMotion, caretOf, failCommand, giveUp } from './engineMotion';
import { changeNothing, placeCaret } from './undoStep';
import { takesMotion, takesPrefix, waitFor } from './engineMotionKeys';
import { goInJumpList } from './engineSearchJump';
import { putByKey } from './enginePut';
import { awaitWindowKey, scrollByKey, unknownKey } from './engineZ';
import type { EngineHost } from './engineHost';
import { crossesLines } from './options';
import { vimStateEffect } from './state';
import { charEndAt } from './unicode';

/** Dispatch a key token in Normal or Operator-pending mode. */
export function handleNormalModeKey(host: EngineHost, key: string): boolean {
  const vim = host.vim();
  const pending = vim.pending;
  const { count, hasCount, full } = host.getEffectiveCount(vim);
  const head = host.view.state.selection.main.head;

  if (!pending.spelled && (key === '<Esc>' || key === '<C-c>' || key === '<C-[>')) {
    giveUp(host, key);
    return true;
  }

  if (pending.waitingFor) {
    return handleNormalWaitingKey(host, key, count, hasCount);
  }

  if (takesPrefix(host, key)) return true;
  if (key === ':') {
    // A count is that many lines from the caret on; an operator waits for where the command takes the caret.
    if (!pending.operator) host.resetPending();
    openPrompt(host.view, 'ex', pending.operator || !hasCount ? '' : count > 1 ? `.,.+${count - 1}` : '.');
    return true;
  }
  if (pending.operator) return handleOperatorPendingKey(host, key, count, hasCount, full);

  if (key === '"') return waitFor(host, key, 'register');
  if (key === 'Z') return waitFor(host, key, 'z-upper-prefix');
  if (key === '<C-w>') return awaitWindowKey(host);
  if (key === 'r') return waitFor(host, key, 'replace-char');
  if (key === 'm') return waitFor(host, key, 'mark-set');
  if (takesMacro(host, key, count)) return true;

  if (key === 'd' || key === 'c' || key === 'y' || key === '>' || key === '<' || key === '=' || key === '!') {
    host.setPending({ operator: key, keys: pending.keys + key });
    return true;
  }

  if (key === 'v' || key === 'V' || key === '<C-v>' || key === '<C-q>') {
    host.resetPending();
    if (!enterOrToggleVisual(host.view, host.vim(), key === 'v' ? 'visual' : key === 'V' ? 'visual-line' : 'visual-block', hasCount ? count : null)) host.setLastCommandOk(false);
    return true;
  }

  if (key === 'i' || key === 'a' || key === 'I' || key === 'A' || key === 'o' || key === 'O' || key === 'R') {
    host.resetPending();
    enterInsertMode(host.view, host.vim(), key, count, [key], host.isTypingOn());
    return true;
  }

  // With 'whichwrap' they go over line ends, as `l` and `h` do.
  if (/^(?:[xXs]|<Del>)$/.test(key) && crossesLines(vim.options, key === 'X' ? 'h' : 'l')) {
    host.setPending({ operator: key === 's' ? 'c' : 'd', keys: pending.keys + key, ...(key === '<Del>' ? { register: null } : {}) });
    return takesMotion(host, key === 'X' ? 'h' : 'l', count, hasCount);
  }

  if (key === 'x' || key === 'X' || key === '<Del>') {
    // Vim drops the register before `<Del>`, though its help says otherwise.
    const reg = key === '<Del>' ? null : pending.register;
    host.resetPending();
    if (executeDeleteChars(host.view, host.vim(), host.registers, key === 'X', count, reg).refused) host.setLastCommandOk(false);
    host.recordEdit({ keys: [key === '<Del>' ? 'x' : key], count: hasCount ? count : null, register: reg });
    return true;
  }

  if (key === 's') {
    const reg = pending.register;
    const line = host.view.state.doc.lineAt(head);
    let endRel = head - line.from;
    for (let i = 0; i < count && endRel < line.length; i++) endRel = charEndAt(line.text, endRel);
    host.finishOperatorExecution('c', { from: head, to: line.from + endRel, linewise: false }, reg, count, ['s']);
    return true;
  }

  if (key === 'S' || key === 'Y') {
    operateOnLines(host, key === 'S' ? 'c' : 'y', count, key);
    return true;
  }

  // `:s` again on this line, or on `count` lines.
  if (key === '&') {
    host.resetPending();
    const line = hasCount ? `.${count > 1 ? `,.+${count - 1}` : ''}s` : 's';
    if (host.isTyped()) remember(host.histories.ex, line);
    host.setLastCommandOk(executeExCommandLine(line, host.exContext(), host.isTyped()).ok);
    return true;
  }

  if (key === 'D' || key === 'C') {
    const reg = pending.register;
    const doc = host.view.state.doc;
    const startLn = doc.lineAt(head).number;
    if (count > 1 && startLn >= doc.lines) {
      host.setLastCommandOk(false);
      host.resetPending();
      // It is `d$` and `c$`, and that `$` wants the end of the line before it fails.
      host.view.dispatch({ effects: vimStateEffect.of({ desiredCol: Infinity }) });
      return true;
    }
    const endLn = Math.min(doc.lines, startLn + count - 1);
    host.finishOperatorExecution(key === 'D' ? 'd' : 'c', { from: head, to: doc.line(endLn).to, linewise: false, inclusive: true, endLine: endLn }, reg, count, [key]);
    return true;
  }

  if (key === 'J') return joinByKey(host, '', count, hasCount);

  if (key === '~' && vim.options.tildeop) {
    host.setPending({ operator: 'g~', keys: pending.keys + key });
    return true;
  }
  if (key === '~') {
    host.resetPending();
    if (!executeToggleCaseChars(host.view, host.vim(), count)) return failCommand(host);
    host.recordEdit({ keys: ['~'], count: hasCount ? count : null, register: null });
    return true;
  }

  if (key === 'p' || key === 'P') return putByKey(host, '', key, count, hasCount);

  if (key === '<C-a>' || key === '<C-x>') {
    host.resetPending();
    host.setLastCommandOk(executeAddSubtract(host.view, host.vim(), key === '<C-a>' ? full : -full));
    host.recordEdit({ keys: [key], count: hasCount ? full : null, register: null });
    return true;
  }

  if (key === 'u' || key === '<C-r>' || key === '<Undo>') {
    host.resetPending();
    host.setLastCommandOk(undoOrRedo(host.view, key === '<C-r>' ? 'redo' : 'u', count));
    return true;
  }
  if (key === 'U') {
    host.resetPending({ desiredCol: null });
    return undoLine(host.view, host.vim()) || failCommand(host);
  }

  if (key === '.') {
    host.resetPending();
    host.replayLastEdit(hasCount ? count : null, pending.register);
    return true;
  }

  if (key === '<C-o>' || key === '<C-i>') {
    host.resetPending();
    goInJumpList(host, key === '<C-o>' ? -count : count);
    return true;
  }

  if (key === '<C-d>' || key === '<C-u>' || key === '<C-f>' || key === '<C-b>' || key === '<C-e>' || key === '<C-y>') {
    host.resetPending();
    scrollByKey(host, key, hasCount ? count : null);
    return true;
  }

  return takesMotion(host, key, count, hasCount) || unknownKey(host, key);
}

export function joinByKey(host: EngineHost, prefix: '' | 'g', count: number, hasCount: boolean): true {
  const { doc, selection } = host.view.state;
  const startLn = doc.lineAt(selection.main.head).number;
  const keys = prefix ? ['g', 'J'] : ['J'];
  if (startLn === doc.lines) return joinsNothing(host, keys, count);
  host.resetPending();
  const last = Math.min(doc.lines, startLn + Math.max(2, count) - 1);
  executeJoinLines(host.view, host.vim(), startLn, last, !prefix);
  // With fewer lines left `.` takes over how many there were.
  host.recordEdit({ keys, count: hasCount ? Math.min(count, last - startLn + 1) : null, register: null });
  return true;
}

/** `J` and `gJ` on the last line fail, but not with a count over two, which only takes the caret to the line's start. */
function joinsNothing(host: EngineHost, keys: string[], count: number): true {
  if (count <= 2) return failCommand(host);
  host.resetPending();
  const { number, from, to } = host.view.state.doc.lineAt(caretOf(host));
  changeNothing(host.view, 'J', number, number);
  placeCaret(host.view, from, { marks: { '[': { pos: to }, ']': { pos: to }, '.': { pos: to } } });
  host.recordEdit({ keys, count: 1, register: null });
  return true;
}

function handleOperatorPendingKey(host: EngineHost, key: string, count: number, hasCount: boolean, full: number): boolean {
  const vim = host.vim();
  const pending = vim.pending;
  const op = pending.operator!;

  // Not `gww`, where `w` is a motion, nor `g@@`.
  if (key === op || (op.length === 2 && op !== 'zf' && op !== 'gw' && op !== 'g@' && key === op[1])) {
    operateOnLines(host, op, count);
    return true;
  }

  if (key === 'i' || key === 'a') return waitFor(host, key, key === 'i' ? 'textobj-i' : 'textobj-a');
  if (key === 'v' || key === 'V' || key === '<C-v>' || key === '<C-q>') {
    // The counts so far are multiplied by one that comes behind it.
    host.setPending({ force: key === '<C-q>' ? '<C-v>' : key, keys: pending.keys + key, ...(hasCount ? { count: '', opCount: '', times: full } : {}) });
    return true;
  }
  // Vim forgets the operator here and goes on.
  if (key === '<C-a>' || key === '<C-x>') {
    host.resetPending();
    return true;
  }
  // `do` and `dp` are about two texts side by side.
  if (op === 'd' && (key === 'o' || key === 'p')) return failCommand(host, { message: errorNote('E99: Current buffer is not in diff mode') });
  return takesMotion(host, key, count, hasCount) || failCommand(host);
}

/** An operator typed twice (`dd`, `gUU`, `gUgU`): `count` lines from the caret's. */
export function operateOnLines(host: EngineHost, op: OperatorKind, count: number, lineKey?: string): void {
  const { doc, selection } = host.view.state;
  const { head } = selection.main;
  const first = doc.lineAt(head);
  if (count > 1 && first.number >= doc.lines) {
    failCommand(host);
    return;
  }
  const last = doc.line(Math.min(doc.lines, first.number + count - 1));
  const { pending: { force, register }, options: { startofline } } = host.vim();
  const [inColumn, onText] = [sameColumn(host.view.state, head, last.number).head, last.from + firstNonBlankInText(last.text)];
  // `y` goes to the wanted column of the last line, and without 'startofline' `>>` and `<<` do too.
  const keeps = op === 'y' || (!startofline && /^[<>]$/.test(op));
  if (force) {
    // Made to go by characters: from the caret to there.
    applyMotion(host, { head: keeps ? inColumn : onText, inclusive: false, linewise: true, desiredCol: null, failed: false, isJump: false }, [op.at(-1)!]);
    return;
  }
  // The caret goes there, or stays before it. A `dd` keeps the column as well.
  const start = Math.min(head, keeps || (!startofline && op === 'd') ? inColumn : onText);
  host.finishOperatorExecution(op, { from: first.from, to: last.to, linewise: true, start, end: Math.max(head, onText) }, register, count, lineKey ? [lineKey] : [...op, op.at(-1)!]);
}
