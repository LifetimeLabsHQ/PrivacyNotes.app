import { EditorSelection } from '@codemirror/state';
import { errorNote } from './lineNotes';
import { placeCaret } from './undoStep';
import { vimStateEffect, type VimPatch } from './state';
import { pushJump } from './marks';
import { columnAtPrompt, motionToRange } from './motions';
import { clampNormalCol, displayColOf } from './unicode';
import { colOnTab, updateVisualHead } from './visual';
import type { MotionResult } from './types';
import type { EngineHost } from './engineHost';

/** Where a motion starts: the selection's moving end in visual mode. */
export function caretOf(host: EngineHost): number {
  return host.vim().visual?.head ?? host.view.state.selection.main.head;
}

/** The command does not go through: what comes after it in a macro or mapping is dropped. */
export function failCommand(host: EngineHost, extra?: VimPatch): true {
  host.setLastCommandOk(false);
  host.resetPending(extra);
  return true;
}

/**
 * `<Esc>` or `<C-c>` instead of a key that a command waits for. As its second key `<Esc>` takes the
 * command back; anywhere else both are keys that it does not know, and it fails. Only a mark is named so.
 * Where none is waited for `<C-c>` ends the insertion too that i_CTRL-O left.
 */
export function giveUp(host: EngineHost, key: string): void {
  const { pending: { waitingFor: wait }, insertSession } = host.vim();
  const cancel = key === '<C-c>';
  host.resetPending({
    message: cancel && /^mark-(?:goto|look)/.test(wait ?? '') ? errorNote('E78: Unknown mark') : null,
    ...(cancel && !wait && insertSession?.oneShotNormal ? { insertSession: null } : {}),
  });
  if (wait && (cancel ? !/replace|swap/.test(wait) : /^(?:z-number|z-spell|window-g)$/.test(wait))) host.setLastCommandOk(false);
}

/** `g@`: there are no functions, so no 'operatorfunc' either. */
export function refuseFunction(host: EngineHost, start: number): void {
  placeCaret(host.view, start);
  failCommand(host, { message: errorNote("E774: 'operatorfunc' is empty") });
}

/** The same for a command that takes the wanted column anew before it fails. */
export function failHere(host: EngineHost, extra: VimPatch = {}): true {
  const { visual } = host.vim();
  return failCommand(host, { desiredCol: null, ...(visual ? { visual: { ...visual, dollarSticky: false } } : {}), ...extra });
}

/** For a command that failed in a selection just begun: a tab's last cell that normal mode had stays the column. */
export function tabKept(host: EngineHost): VimPatch {
  const { visual, desiredCol } = host.vim();
  return visual && desiredCol !== null ? { desiredCol: colOnTab(host.view.state, visual) } : {};
}

/** The column where a search typed with 'incsearch' leaves the caret: a tab counts from its first cell. An empty pattern measures nothing anew. */
export function columnSearched(host: EngineHost, pattern: string): VimPatch {
  const column = columnAtPrompt(host.view.state, caretOf(host));
  return pattern || host.vim().desiredCol === column ? { desiredCol: column } : tabKept(host);
}

/**
 * Carries out a motion: moves the caret or the selection's end, or gives an operator what it went over.
 * One that failed leaves the caret where it came to, and the operator does nothing. `keys` are those
 * `.` repeats it with.
 */
export function applyMotion(host: EngineHost, motion: MotionResult, keys: string[], toNumbered = false): void {
  const { view } = host;
  const vim = host.vim();
  const { operator, register, force } = vim.pending;
  const { count } = host.getEffectiveCount(vim);
  const head = caretOf(host);
  if (motion.failed) host.setLastCommandOk(false);

  // After i_CTRL-O these leave the place behind the last character, on a line of one character too, or go to it.
  // But not `g$` where the last character fills its row.
  const inRow = keys.join('') === 'g$' && motion.head < view.state.doc.lineAt(motion.head).to;
  const ends = !inRow && /^(?:0|\^|<Home>|(<C-End>|g\$))$/.exec(keys.join(''));

  if (operator && !motion.failed) {
    if (ends && !ends[1]) view.dispatch({ effects: vimStateEffect.of({ oneShotLine: null }) });
    const editKeys = [...operator, ...(force ? [force] : []), ...keys];
    if (force === '<C-v>') {
      host.operateOnBlock(operator, head, motion, editKeys, toNumbered);
      return;
    }
    const behind = !inRow && !force && !!vim.insertSession?.oneShotNormal && /^(?:\$|g\$|<End>|<C-End>)$/.test(keys.join(''));
    // Behind it a `v` leaves the last character in.
    const past = force === 'v' && vim.insertSession?.oneShotNormal && keys.join('') === '<C-End>' ? { ...motion, head: view.state.doc.lineAt(motion.head).to } : motion;
    host.finishOperatorExecution(operator, { ...motionToRange(view.state.doc, head, past, { toNumbered, force }), behind }, register, count, editKeys);
    return;
  }
  // These start their column anew before they fail; after the others the old one stays.
  if (motion.failed && vim.insertSession?.oneShotNormal && /^g[jk]$/.test(keys.join(''))) {
    view.dispatch({ effects: vimStateEffect.of({ insertSession: { ...vim.insertSession, oneShotToEnd: true } }) });
  }
  if (motion.failed && !/^(?:[wWbBeE(){}$]|<End>|g(?:[eE_$jk]|<End>)|\[[[\]]|\][[\]]|[ai].|<(?:C|S|C-S)-(?:Left|Right)>)$/.test(keys.join(''))) {
    host.resetPending();
    return;
  }
  const patch: VimPatch = { desiredCol: motion.desiredCol };
  if (motion.isJump) Object.assign(patch, pushJump(vim, head));
  if (vim.insertSession?.oneShotNormal && !motion.failed) {
    // `<C-End>` goes behind the text at once and wants the column there, not the end of every line.
    const behind = keys.join('') === '<C-End>' ? view.state.doc.lineAt(motion.head) : null;
    if (behind) {
      patch.desiredCol = displayColOf(behind.text, behind.length, vim.options.tabstop);
      patch.insertSession = { ...vim.insertSession, oneShotToEnd: true };
    }
    if (ends && ends[1]) patch.oneShotLine = view.state.doc.lineAt(motion.head).number;
  }
  if (ends && !ends[1]) patch.oneShotLine = null;
  host.resetPending();
  if (vim.visual) {
    const { start: anchor, mode } = motion;
    // One that did not move keeps the tab's last cell that normal mode had.
    if (motion.head === head && patch.desiredCol === null && vim.desiredCol !== null) patch.desiredCol = colOnTab(view.state, vim.visual);
    updateVisualHead(view, host.vim(), motion.head, patch, { anchor, mode });
    return;
  }
  const { from: start, text } = view.state.doc.lineAt(motion.head);
  // One that failed at the end of the text may have come to rest behind the last character.
  const to = motion.failed ? start + clampNormalCol(text, motion.head - start) : motion.head;
  view.dispatch({ selection: EditorSelection.cursor(to), effects: [vimStateEffect.of(patch)], scrollIntoView: true });
}
