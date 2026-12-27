import type { OperatorKind } from './types';
import { executeReplaceChar } from './operators';
import { enterOrToggleVisual, restoreLastVisual } from './visual';
import { goInTime } from './undoCommands';
import { enterInsertMode, typeKeys } from './insert';
import { executeExCommandLine } from './ex';
import { isKeyName } from './keyNotation';
import { charEndAt } from './unicode';
import { applyMotion, failCommand } from './engineMotion';
import { takesMotionArg, takesSpelling, waitFor } from './engineMotionKeys';
import { putByKey } from './enginePut';
import { repeatEverywhere, takeRegisterName, takesMacro } from './engineMacro';
import { G_TAKEN, windowKey, zKey } from './engineZ';
import { goInChangeList } from './engineSearchJump';
import type { EngineHost } from './engineHost';
import { joinByKey, operateOnLines } from './engineNormal';
import { operateOnSelection } from './visualOperators';
import { setMarkKey } from './engineMarks';
import { sayCharacter } from './charInfo';
import { placeCaret } from './undoStep';

/** The keys after `r` that stand for something else than a character. */
const R_KEYS = new Set(['<CR>', '<Tab>', '<C-e>', '<C-y>']);
/** Vim takes these by their character, so `<C-v>` in front changes nothing. A `Map`, as JavaScript remembers what an object was last asked for: a character of the note, also after a lock. */
const AS_KEYS = new Map([['<C-j>', '<CR>'], ['\x05', '<C-e>'], ['\x19', '<C-y>']]);

/** Handle waiting-for sub-states in Normal and Operator-pending modes (`r`, `f`, `m`, `'`, `` ` ``, `q`, `@`, `i`/`a`, `z`, `[`, `]`, `g`). */
export function handleNormalWaitingKey(
  host: EngineHost,
  key: string,
  count: number,
  hasCount: boolean,
): boolean {
  const vim = host.vim();
  const pending = vim.pending;
  const wait = pending.waitingFor!;
  const head = host.view.state.selection.main.head;
  const op = pending.operator;

  if (wait === 'swap-range') {
    if (key === 'y') {
      host.resetPending({ message: null });
      host.setLastCommandOk(executeExCommandLine(pending.asked!, { ...host.exContext(), backwards: 'swap' }, false).ok);
    } else if (key === 'n') host.resetPending({ message: null });
    return true;
  }
  if (takesSpelling(host, key, (char) => handleNormalWaitingKey(host, char, count, hasCount))) return true;
  if (takesMotionArg(host, key, count, hasCount)) return true;

  if (wait === 'register') return takeRegisterName(host, key);

  if (wait === 'replace-char') {
    host.resetPending();
    const char = AS_KEYS.get(key) ?? key;
    // r<Right>, r<C-Down>, r<Del>: cancelled, as in vim 9.2.
    if (!R_KEYS.has(char) && isKeyName(char)) return failCommand(host);
    if (char === '<Tab>' && vim.options.expandtab) {
      // As `R` with a tab typed.
      const { from, text } = host.view.state.doc.lineAt(head);
      let end = head - from;
      for (let left = count; left > 0; left--) {
        if (end >= text.length) return failCommand(host);
        end = charEndAt(text, end);
      }
      enterInsertMode(host.view, host.vim(), 'R', count, ['R'], true);
      typeKeys(host.view, host.registers, [char, '<Esc>'], host.callbacks);
      return true;
    }
    const ok = executeReplaceChar(host.view, host.vim(), char, count);
    host.setLastCommandOk(ok);
    if (ok) {
      host.registers.setLastInsert(char === '<CR>' ? '\n' : char === '<Tab>' ? '\t' : char, [char]);
      host.recordEdit({ keys: ['r', char], count: hasCount ? count : null, register: null });
    }
    return true;
  }

  if (wait === 'replace-virtual') {
    if (op) return failCommand(host);
    if (key !== '<CR>' && key !== '<Tab>' && isKeyName(key)) return failCommand(host);
    host.resetPending();
    // As `gR` with one character typed, a tab and a line break as they are.
    enterInsertMode(host.view, host.vim(), 'gR', count, ['g', 'r'], true);
    typeKeys(host.view, host.registers, [...(key === '<Tab>' || key === '<CR>' ? ['<C-v>'] : []), key, '<Esc>'], host.callbacks);
    return true;
  }

  if (wait === 'mark-set') {
    host.resetPending();
    setMarkKey(host, key, head);
    return true;
  }

  if (takesMacro(host, key, count)) return true;

  if (wait === 'z-prefix' || wait === 'z-number' || wait === 'z-spell') return zKey(host, key, count, hasCount);

  if (wait === 'window' || wait === 'window-g') return windowKey(host, key);

  if (wait === 'z-upper-prefix') {
    host.resetPending();
    if (key === 'Z') host.callbacks?.onWriteQuit?.('', false);
    else if (key === 'Q') host.callbacks?.onQuit?.(true);
    else return failCommand(host);
    host.exContext().stopExecution?.(false);
    return true;
  }

  if (wait === 'bracket-open' || wait === 'bracket-close') {
    if (!op && (key === 'p' || key === 'P')) return putByKey(host, wait === 'bracket-open' ? '[' : ']', key, count, hasCount);
    return failCommand(host);
  }

  return handleGPrefixKey(host, key, count, hasCount);
}

function handleGPrefixKey(host: EngineHost, key: string, count: number, hasCount: boolean): boolean {
  const vim = host.vim();
  const op = vim.pending.operator;
  const head = host.view.state.selection.main.head;
  const doc = host.view.state.doc;

  if (op && op === `g${key}`) {
    operateOnLines(host, op, count);
    return true;
  }
  const says = key === 'a' || key === '8';
  if (says || (G_TAKEN.test(key) && !(op && /^[tT]$/.test(key)))) {
    if (says) sayCharacter(host.view, key);
    // These move nowhere, and an operator works there.
    if (op) applyMotion(host, { head, inclusive: false, linewise: false, desiredCol: null, failed: false, isJump: false }, ['g', key]);
    else host.resetPending();
    return true;
  }
  if (op && key === 'r') return waitFor(host, key, 'replace-virtual');
  // No commands behind an operator, but vim has gone to where they would type.
  if (op && key === 'I') placeCaret(host.view, doc.lineAt(head).from);
  if (op && key === 'i') placeCaret(host.view, Math.min(vim.marks['^']?.pos ?? head, doc.length));
  if (op && op !== '!' && key === 'v') {
    if (restoreLastVisual(host.view, vim)) {
      // `d<C-v>gv` takes it as a block.
      if (vim.pending.force === '<C-v>' && host.vim().mode !== 'visual-block') enterOrToggleVisual(host.view, host.vim(), 'visual-block');
      operateOnSelection(host, op, count, hasCount);
    } else {
      // With nothing selected before, the operator works where the caret is, and the rest of a mapping is dropped.
      applyMotion(host, { head, inclusive: false, linewise: false, desiredCol: null, failed: false, isJump: false }, ['g', 'v']);
      host.setLastCommandOk(false);
    }
    return true;
  }
  if (!op) {
    if (key === 'u' || key === 'U' || key === '~' || key === '?' || key === 'q' || key === 'w' || key === '@') {
      host.setPending({ operator: `g${key}` as OperatorKind, waitingFor: null, keys: vim.pending.keys + key });
      return true;
    }
    if (key === 'I' || key === 'i' || key === 'R') {
      host.resetPending();
      // `.` types where the caret is then.
      enterInsertMode(host.view, host.vim(), `g${key}`, count, key === 'i' ? ['i'] : ['g', key], host.isTypingOn());
      return true;
    }
    if (key === 'v') {
      host.resetPending();
      return restoreLastVisual(host.view, host.vim()) || failCommand(host);
    }
    if (key === 'J') return joinByKey(host, 'g', count, hasCount);
    if (key === 'p' || key === 'P') return putByKey(host, 'g', key, count, hasCount);
    if (key === 'r') return waitFor(host, key, 'replace-virtual');
    if (key === '&') {
      repeatEverywhere(host);
      return true;
    }
    if (key === '-' || key === '+') {
      host.resetPending();
      goInTime(host.view, key === '-' ? -count : count);
      return true;
    }
    if (key === ';' || key === ',') {
      host.resetPending();
      goInChangeList(host, key === ';' ? -count : count);
      return true;
    }
  }

  return failCommand(host);
}
