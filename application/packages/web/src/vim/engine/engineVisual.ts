import { EditorSelection } from '@codemirror/state';
import { enterOrToggleVisual, exitVisualToNormal, getVisualBounds, leaveForCommand, restoreLastVisual, swapVisualCorner, updateVisualHead } from './visual';
import { operateOnSelection, worksOnSelection } from './visualOperators';
import { openPrompt } from './prompt';
import { findCharOf, isKeyName } from './keyNotation';
import type { EngineHost } from './engineHost';
import { setMarkKey } from './engineMarks';
import { sayCharacter } from './charInfo';
import { failCommand, giveUp } from './engineMotion';
import { takesMotion, takesMotionArg, takesPrefix, takesSpelling, waitFor } from './engineMotionKeys';
import { repeatEverywhere, takeRegisterName, takesMacro } from './engineMacro';
import { awaitWindowKey, G_TAKEN, scrollByKey, unknownKey, windowKey, zKey } from './engineZ';

/** Dispatch a key token while in `visual`, `visual-line`, or `visual-block` mode. */
export function handleVisualModeKey(host: EngineHost, key: string): boolean {
  const vim = host.vim();
  const pending = vim.pending;
  const { count, hasCount, full } = host.getEffectiveCount(vim);

  if (!pending.spelled && (key === '<Esc>' || key === '<C-c>' || key === '<C-[>')) {
    giveUp(host, key);
    // `<C-w><C-c>` is the key that closes a window, and those end visual mode.
    if (!pending.waitingFor || (pending.waitingFor === 'window' && key === '<C-c>')) exitVisualToNormal(host.view, host.vim());
    return true;
  }

  if (takesSpelling(host, key, (char) => handleVisualModeKey(host, char))) return true;
  if (pending.waitingFor === 'visual-replace') {
    // r<Right> and the like: cancelled, the selection kept, as in vim 9.2.
    if (key !== '<CR>' && key !== '<Tab>' && isKeyName(key)) {
      failCommand(host);
      // A Ctrl letter is a character in vim, which writes it over the selection
      // and leaves visual mode. Nothing is written here, but visual mode ends the
      // same way, the caret at the selection's start, so the next key means the same.
      if (findCharOf(key) !== null) {
        const { start } = getVisualBounds(host.view, host.vim());
        exitVisualToNormal(host.view, host.vim());
        host.view.dispatch({ selection: EditorSelection.cursor(start) });
      }
      return true;
    }
    operateOnSelection(host, 'r', count, hasCount, { ch: key === '<CR>' ? '\n' : key === '<Tab>' ? '\t' : key, keys: ['r', key] });
    return true;
  }

  if (pending.waitingFor === 'register') return takeRegisterName(host, key);

  if (takesMotionArg(host, key, count, hasCount)) return true;
  // m takes a mark name and keeps the selection; <Esc> cancels only the m (vim 9.2).
  if (pending.waitingFor === 'mark-set') {
    host.resetPending();
    setMarkKey(host, key, vim.visual!.head);
    return true;
  }

  if (pending.waitingFor === 'z-upper-prefix') return failCommand(host);
  if (pending.waitingFor?.startsWith('macro-')) return takesMacro(host, key, count);
  if (pending.waitingFor?.startsWith('z-')) return zKey(host, key, count, hasCount);
  if (pending.waitingFor?.startsWith('window')) return windowKey(host, key);

  if (pending.waitingFor === 'g-prefix' || pending.waitingFor?.startsWith('bracket')) {
    const command = (pending.waitingFor === 'g-prefix' ? 'g' : pending.waitingFor === 'bracket-open' ? '[' : ']') + key;
    if (command === 'gv') {
      host.resetPending();
      if (!restoreLastVisual(host.view, host.vim())) failCommand(host);
    } else if (command === 'gr') waitFor(host, key, 'visual-replace');
    else if (command === 'ga' || command === 'g8') {
      host.resetPending();
      sayCharacter(host.view, key);
    }
    else if (command === 'g&') repeatEverywhere(host);
    else if (command[0] === 'g' && G_TAKEN.test(key)) host.resetPending();
    else if (worksOnSelection(command)) operateOnSelection(host, command, /<C-[ax]>/.test(key) ? full : count, hasCount);
    else {
      // No commands here, but vim has gone to where they would type.
      if (command === 'gI') updateVisualHead(host.view, vim, host.view.state.doc.lineAt(vim.visual!.head).from);
      if (command === 'gi') updateVisualHead(host.view, vim, Math.min(vim.marks['^']?.pos ?? vim.visual!.head, host.view.state.doc.length));
      failCommand(host);
    }
    return true;
  }

  if (takesPrefix(host, key)) return true;
  if (key === '"') return waitFor(host, key, 'register');
  if (takesMacro(host, key, count)) return true;

  if (key === ':' || key === '!') {
    leaveForCommand(host.view, vim);
    openPrompt(host.view, 'ex', `'<,'>${key === '!' ? '!' : ''}`);
    return true;
  }

  if (key === 'v') {
    host.resetPending();
    enterOrToggleVisual(host.view, host.vim(), 'visual');
    return true;
  }
  if (key === 'V') {
    host.resetPending();
    enterOrToggleVisual(host.view, host.vim(), 'visual-line');
    return true;
  }
  if (key === '<C-v>' || key === '<C-q>') {
    host.resetPending();
    enterOrToggleVisual(host.view, host.vim(), 'visual-block');
    return true;
  }
  if (key === '<C-d>' || key === '<C-u>' || key === '<C-f>' || key === '<C-b>' || key === '<C-e>' || key === '<C-y>') {
    host.resetPending();
    const to = scrollByKey(host, key, hasCount ? count : null);
    updateVisualHead(host.view, host.vim(), to, { desiredCol: host.vim().desiredCol });
    return true;
  }
  if (key === 'o' || key === 'O') {
    host.resetPending();
    swapVisualCorner(host.view, vim, key === 'O');
    return true;
  }
  if (key === 'i' || key === 'a') return waitFor(host, key, key === 'i' ? 'textobj-i' : 'textobj-a');
  if (key === 'r') return waitFor(host, key, 'visual-replace');
  if (key === 'm') return waitFor(host, key, 'mark-set');
  if (key === 'Z') return waitFor(host, key, 'z-upper-prefix');
  if (key === '<C-w>') return awaitWindowKey(host);

  if (worksOnSelection(key)) {
    operateOnSelection(host, key, /<C-[ax]>/.test(key) ? full : count, hasCount);
    return true;
  }

  return takesMotion(host, key, count, hasCount) || unknownKey(host, key);
}
