import { EditorSelection } from '@codemirror/state';
import { pushJump } from './marks';
import { vimStateEffect } from './state';
import { desiredColumn, lineCaret } from './motions';
import { executeZScrollCommand, getViewportMetrics, scrollFrom } from './viewport';
import { operateOnSelection } from './visualOperators';
import { exitVisualToNormal, leaveForCommand, updateVisualHead } from './visual';
import { caretOf, failCommand } from './engineMotion';
import { waitFor } from './engineMotionKeys';
import { handleNormalModeKey, operateOnLines } from './engineNormal';
import { handleVisualModeKey } from './engineVisual';
import { wordUnderOrAfterCursor } from './search';
import { putByKey } from './enginePut';
import type { EngineHost } from './engineHost';

const SCROLLS = new Set(['t', 'z', 'b', '.', '-', '+', '^', '<CR>']);
/** Those that work without a fold and without a spelling mark. The others fail where there is none. */
const NOTHING_TO_DO = /^(?:[eEhHilLmMnNrRsvxX]|<(?:Left|Right)>)$/;

/** For a command that takes a word: one in the line, or the selection, which ends then. False where there is none, as over several lines. */
function takesWord(host: EngineHost): boolean {
  const { visual } = host.vim();
  const { doc } = host.view.state;
  if (!visual) return !!wordUnderOrAfterCursor(doc, caretOf(host))?.isKeyword;
  if (doc.lineAt(visual.anchor).number !== doc.lineAt(visual.head).number) return false;
  exitVisualToNormal(host.view, host.vim());
  return true;
}

/** `zg`, `zw`, `zug` and `zuw` fail, as there is no file of words; the ones in capitals keep to vim's memory and go through. */
function wordKey(host: EngineHost, key: string): true {
  if (!takesWord(host) || /[gw]/.test(key)) return failCommand(host);
  host.resetPending();
  return true;
}

/**
 * What comes after `z`, in normal and visual mode. A note has no folds, no spelling marks and no
 * sideways scrolling: the keys for those are read, `zf` with its motion, and do nothing.
 */
export function zKey(host: EngineHost, typed: string, count: number, hasCount: boolean): true {
  const key = typed === '<C-j>' ? '<CR>' : typed;
  const { pending, visual } = host.vim();
  const { operator, waitingFor } = pending;
  if (waitingFor !== 'z-prefix') {
    // `z12<CR>` sets a window's height; `zug` and `zuw` are the ones with a third key.
    if (waitingFor === 'z-number' && /^(?:\d|<Del>)$/.test(key)) return true;
    if (waitingFor === 'z-spell' && /^[gGwW]$/.test(key)) return wordKey(host, key);
    if (key !== '<CR>' || waitingFor !== 'z-number') return failCommand(host);
    host.resetPending();
    return true;
  }
  if (operator) {
    if (operator !== 'zf' || key !== 'f') return failCommand(host);
    operateOnLines(host, operator, count);
    return true;
  }
  if (/^\d$/.test(key)) return waitFor(host, key, 'z-number');
  if (key === 'u') return waitFor(host, key, 'z-spell');
  if (/^[ypPf]$/.test(key)) {
    if (visual) operateOnSelection(host, `z${key}`, count, hasCount);
    else if (key === 'p' || key === 'P') putByKey(host, 'z', key, count, hasCount);
    // With a motion `zy` keeps the blanks behind a block's lines, though vim's help says otherwise.
    else host.setPending({ operator: key === 'y' ? 'y' : 'zf', waitingFor: null, keys: pending.keys + key });
    return true;
  }
  if (/^[gGwW]$/.test(key)) return wordKey(host, key);
  if (!SCROLLS.has(key) && !NOTHING_TO_DO.test(key)) {
    // Vim is done with the selection before it looks for a fold.
    if (visual && /^[cCdDoO]$/.test(key)) leaveForCommand(host.view, host.vim());
    if (visual && key === '=' && !takesWord(host)) {
      // At several lines vim only beeps: they stay selected, and a macro goes on.
      host.resetPending();
      return true;
    }
    return failCommand(host);
  }
  host.resetPending();
  if (SCROLLS.has(key)) scrollTo(host, key, hasCount ? count : null);
  return true;
}

/** Those behind `<C-w>` that go to another window or change a size: with one window vim does nothing and goes on. */
const ONE_WINDOW = /^(?:[-hjkltbo_+=<>|zT]|<(?:Up|Down|Left|Right|Esc|BS|CR|C-[hjkltbo_z])>|g[tT])$/;
/** Those that end visual mode before they look for a window: vim opens, closes or turns them around. */
const LEAVES_VISUAL = /^(?:[sSvcoqrRzn^]|<C-[svcoqrzn^]>)$/;
/** Those that open a window for the word or the file's name under the caret, or the one selected. */
const OPENS_WORD = /^g?(?:[fF\]}]|<C-[f\]]>)$/;

/** `<C-w>`, whose own count may come behind it: `2<C-w>3:` is for six lines. */
export function awaitWindowKey(host: EngineHost): true {
  const { count, hasCount } = host.getEffectiveCount(host.vim());
  return waitFor(host, '<C-w>', 'window', { count: '', times: hasCount ? count : undefined });
}

/** What comes after `<C-w>`: there is one window, but its second key is not to run as a command. */
export function windowKey(host: EngineHost, key: string): true {
  const { pending, visual } = host.vim();
  const { count } = pending;
  const isFirst = pending.waitingFor === 'window';
  if (isFirst && (/^[1-9]$/.test(key) || (key === '0' && count))) return waitFor(host, key, 'window', { count: (count + key).slice(0, 9) });
  if (isFirst && key === 'g') return waitFor(host, key, 'window-g');
  if (isFirst && key === ':') {
    host.setPending({ waitingFor: null });
    if (visual) handleVisualModeKey(host, key);
    else handleNormalModeKey(host, key);
    return true;
  }
  const name = isFirst ? key : `g${key}`;
  if (visual && LEAVES_VISUAL.test(name)) exitVisualToNormal(host.view, host.vim());
  if (visual && OPENS_WORD.test(name)) takesWord(host);
  if (!ONE_WINDOW.test(name)) return failCommand(host);
  host.resetPending();
  return true;
}

/**
 * `<C-d>` and its kin. A page that goes nowhere is a command that failed, but for half a page when the column wanted
 * lies elsewhere on that line, behind its end in visual mode or after i_CTRL-O. Returns where the caret goes.
 */
export function scrollByKey(host: EngineHost, key: '<C-d>' | '<C-u>' | '<C-f>' | '<C-b>' | '<C-e>' | '<C-y>', count: number | null): number {
  const { view, callbacks } = host;
  const { desiredCol, visual, insertSession } = host.vim();
  const from = caretOf(host);
  const wanted = lineCaret(view.state, view.state.doc.lineAt(from).number, desiredColumn(view.state, from), !!visual || !!insertSession?.oneShotNormal);
  const { head, still } = scrollFrom(view, host.vim(), from, key, count, callbacks?.viewport);
  const failed = still && (!/[du]/.test(key[3]!) || wanted === from);
  if (!failed) {
    if (insertSession?.oneShotNormal && (/[dufb]/.test(key[3]!) || head !== from)) view.dispatch({ effects: vimStateEffect.of({ insertSession: { ...insertSession, oneShotToEnd: true } }) });
    return head;
  }
  host.setLastCommandOk(false);
  if (!visual) view.dispatch({ selection: EditorSelection.cursor(from), effects: vimStateEffect.of({ desiredCol }) });
  return from;
}

/** After `g`: the next page of windows, the last messages, where the caret is. */
export const G_TAKEN = /^(?:[tTV<]|<C-g>)$/;

/** Keys vim takes and that have nothing to show here: a new drawing, the name of the file, the other file. */
const TAKEN = new Set(['<C-l>', '<C-g>', '<C-s>', '<C-c>', '<C-z>']);

/** A key that is no command. Vim drops what comes after it in a macro or a mapping; one that was typed goes on to the app. */
export function unknownKey(host: EngineHost, key: string): boolean {
  const { count, register } = host.vim().pending;
  const taken = TAKEN.has(key) || key === (host.vim().visual ? 'Q' : '<C-^>');
  if (!taken) host.setLastCommandOk(false);
  if (!count && !register) return false;
  host.resetPending();
  return true;
}

/** Puts a line at the top, the middle or the bottom of the window: the caret's or the `count`th, or for `z+` and `z^` the one next to the window. */
function scrollTo(host: EngineHost, key: string, count: number | null): void {
  const { view, callbacks } = host;
  const { doc } = view.state;
  const hooks = callbacks?.viewport;
  /** The first or the last line in sight. */
  const edge = (which: 'H' | 'L') => {
    const line0 = hooks?.windowLine?.(view, which, 1, true);
    const { topLine, bottomLine } = getViewportMetrics(view, host.vim());
    return typeof line0 === 'number' ? line0 + 1 : which === 'H' ? topLine : bottomLine;
  };
  const from = caretOf(host);
  const line = count && Math.min(count, doc.lines);
  if (line && line !== doc.lineAt(from).number) host.view.dispatch({ effects: vimStateEffect.of(pushJump(host.vim(), from)) });

  let to = line;
  if (key === '+' && !line) to = Math.min(doc.lines, edge('L') + 1);
  if (key === '^') {
    // With a count: the line at the top of the window that has that one at its bottom.
    if (line) executeZScrollCommand(view, host.vim(), 'b', line, hooks);
    to = line ? edge('H') : Math.max(1, edge('H') - 1);
  }
  const place = key === '+' ? '<CR>' : key === '^' ? '-' : (key as 't');
  // `zt`, `zz` and `zb` keep to the column, over a shorter line too, and a selection may end behind its last character.
  const desiredCol = place === '<CR>' || place === '-' || key === '.' ? null : desiredColumn(view.state, from);
  let head = executeZScrollCommand(view, host.vim(), place, to, hooks);
  const { visual } = host.vim();
  if (visual && line && desiredCol !== null) head = doc.line(line).from + Math.min(from - doc.lineAt(from).from, doc.line(line).length);
  if (visual) updateVisualHead(view, host.vim(), head, { desiredCol });
  else view.dispatch({ effects: vimStateEffect.of({ desiredCol }) });
}
