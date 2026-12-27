import { executeExCommandLine } from './ex';
import { finishOneShot, goBack } from './insertExit';
import { beginRun, keysOf, nextKey, partsOf, playInside, startMacroRecording, stopMacroRecording, type KeyRun } from './macros';
import { beginUndoGroup, endUndoGroup, vimStateEffect } from './state';
import { applyMotion, caretOf, failCommand } from './engineMotion';
import { waitFor } from './engineMotionKeys';
import { openPrompt } from './prompt';
import { errorNote } from './lineNotes';
import { writtenBy } from './keyNotation';
import { placeAt } from './marks';
import { nothingIn } from './put';
import { leaveForCommand, updateVisualHead } from './visual';
import { canPlay, playedAs, RegisterBank } from './registers';
import type { EngineHost } from './engineHost';
import type { Rest } from './pause';
import type { InsertSessionState } from './types';

/** `q` and `@`, and the register they wait for. False when the key is none of theirs. */
export function takesMacro(host: EngineHost, key: string, count: number): boolean {
  const { pending, macro } = host.vim();
  const { waitingFor } = pending;
  if (waitingFor === null) {
    if (key === '@') return waitFor(host, key, 'macro-play');
    if (key !== 'q') return false;
    // In a macro that runs it does nothing, and takes no register.
    if (macro.replayDepth > 0) {
      host.resetPending();
      return true;
    }
    if (!macro.recordingReg) return waitFor(host, key, 'macro-record');
    host.dropTypedKeys();
    stopMacroRecording(host.view, host.registers, host.callbacks);
    host.resetPending();
    return true;
  }
  if (waitingFor === 'macro-record') {
    host.dropTypedKeys();
    host.resetPending();
    if (!startMacroRecording(host.view, key, host.callbacks)) host.setLastCommandOk(false);
    return true;
  }
  if (waitingFor !== 'macro-play') return false;
  if (key === '=') {
    host.setPending({ waitingFor: null });
    openPrompt(host.view, 'expression', '', { use: 'macro' });
  } else playMacro(host, key, count);
  return true;
}

const complain = ({ view }: EngineHost, text: string) => view.dispatch({ effects: vimStateEffect.of({ message: errorNote(text) }) });

/** `g&`: the last substitution again, on every line. */
export function repeatEverywhere(host: EngineHost): void {
  host.resetPending();
  const { visual } = host.vim();
  const begun = visual && host.view.state.doc.lineAt(visual.anchor);
  host.setLastCommandOk(executeExCommandLine('%s//~/&', host.exContext(), false).ok);
  // A selection goes from the line and column where it began to where that left the caret.
  if (!begun || !host.vim().visual) return;
  const { doc, selection } = host.view.state;
  updateVisualHead(host.view, host.vim(), selection.main.head, undefined, { anchor: placeAt(doc, begun.number, visual.anchor - begun.from) });
}

/** `@` with its register. */
export function playMacro(host: EngineHost, name: string, count: number): void {
  host.resetPending();
  const { view, callbacks } = host;
  const register = name === '@' ? host.vim().macro.lastPlayedReg : name;
  const play = () => { playRegister(host, register, count); return host.getLastCommandOk(); };
  if ((register !== '+' && register !== '*') || !callbacks?.onAsyncRead) return void play();
  const ask = () => host.askClipboard((goOn) => callbacks.onAsyncRead!({ view, regName: register, goOn }), play);
  const { insertSession: session } = host.vim();
  const goTo = (insertSession: InsertSessionState | null) => view.dispatch({ effects: vimStateEffect.of({ insertSession }) });
  const later = () => {
    const { insertSession: open } = host.vim();
    const back = session?.oneShotNormal ? session : null;
    if (back && !open) goTo(back);
    ask();
    const end: Rest = (before) => {
      before();
      const isOk = host.getLastCommandOk();
      if (!isOk) host.resetPending();
      if (back && !open) finishOneShot(view);
      else if (back && isOk) goBack(view, back);
    };
    if (!host.waits(end)) end(() => {});
  };
  if (!host.isPlayedLater(later)) ask();
  // The keys behind it are commands, not typed into the insertion.
  else if (session?.oneShotNormal) goTo(null);
}

function playRegister(host: EngineHost, register: string | null, count: number): void {
  const { view, registers } = host;
  const { visual, insertSession } = host.vim();
  const played = (lastPlayedReg: string) => vimStateEffect.of({ macro: { ...host.vim().macro, lastPlayedReg } });
  const session = insertSession?.oneShotNormal ? insertSession : undefined;
  if (register === ':') {
    view.dispatch({ effects: played(':') });
    if (registers.get(':')?.text) registers.wasRecalled = true;
    const back = registers.get(':')?.text ? session : undefined;
    if (back) view.dispatch({ effects: vimStateEffect.of({ insertSession: null }) });
    const play = () => host.setLastCommandOk(playCommand(host, visual !== null, count, back));
    if (!host.isPlayedLater(play)) play();
    return;
  }
  const content = register === null ? null : registers.get(playedAs(register));
  const keys = keysOf(content);
  const isValid = register !== null && canPlay(register);
  if (isValid) view.dispatch({ effects: played(register) });
  if (register === null || keys.length === 0) {
    if (register === null) complain(host, 'E748: No previously used register');
    else if (register === '.') nothingIn(view, registers, register, registers.get(register));
    else if (writtenBy(register).length === 1 && !isValid) complain(host, `E354: Invalid register name: '${writtenBy(register)}'`);
    // One that holds nothing, as after `qaq`, plays nothing, and that is no failure.
    host.setLastCommandOk(isValid && content !== null);
    return;
  }
  if (session) view.dispatch({ effects: vimStateEffect.of({ insertSession: null }) });
  const parts = partsOf(keys, count, register !== '=', session);
  if (!host.isPlayedLater(() => playKeys(host, parts))) playKeys(host, parts);
}

function playKeys(host: EngineHost, parts: KeyRun['parts']): void {
  const { view, keyRun: outer } = host;
  if (outer?.ofMacro && host.level() === outer.level + 1) {
    if (!playInside(outer, view.state, parts)) host.abortExecution();
    return;
  }
  playParts(host, parts);
}

/**
 * What vim types when the register `.` is put: `first` and then the keys of the last insertion. They are an
 * insertion of their own; `behind`: the caret comes to stand behind what they typed.
 */
export function typeInsertion(host: EngineHost, first: 'a' | 'i', count = 1, behind = false): void {
  const { view, registers } = host;
  const { insertSession } = host.vim();
  const session = insertSession?.oneShotNormal ? insertSession : undefined;
  if (session) view.dispatch({ effects: vimStateEffect.of({ insertSession: null }) });
  const { head } = view.state.selection.main;
  const most = Math.max(1, Math.floor(100_000 / Math.max(1, registers.lastInsertKeys.length)));
  const typed = registers.insertionKeys(Math.min(count, most), false);
  playParts(host, partsOf([first, ...typed, '<Esc>', ...(behind && head < view.state.doc.lineAt(head).to ? ['l'] : [])], 1, false, session));
  // At the end of the line that `l` fails, which ends no insertion.
  if (session && !host.getLastCommandOk() && !host.isAborted()) goBack(view, session);
}

/** Plays keys, after what they waited for. */
function playParts(host: EngineHost, parts: KeyRun['parts'], before?: () => void): void {
  const { view, keyRun: outer } = host;
  const run = beginRun(view.state, parts, true, host.level(), outer);
  const replaying = (by: 1 | -1) => view.dispatch({ effects: vimStateEffect.of({ macro: { ...host.vim().macro, replayDepth: host.vim().macro.replayDepth + by } }) });
  let ok = true;
  replaying(1);
  beginUndoGroup(view);
  host.keyRun = run;
  try {
    host.setLastCommandOk(true);
    before?.();
    ok = !host.isAborted() && host.getLastCommandOk();
    while (ok && !host.waits((first) => playParts(host, run.parts, first))) {
      const next = nextKey(run);
      host.setLastCommandOk(true);
      const back = next?.outer;
      if (next && !back) host.playKey(next.key, next.mapped);
      else host.playWaitingKeys();
      ok = !host.isAborted() && host.getLastCommandOk();
      if (!next) break;
      if (!back || !ok) continue;
      const { operator, waitingFor } = host.vim().pending;
      if (waitingFor !== null) ok = !failCommand(host);
      else if (operator) {
        // It gets a motion that goes nowhere.
        goBack(view, back);
        applyMotion(host, { head: caretOf(host), inclusive: false, linewise: false, desiredCol: null, failed: false, isJump: false }, []);
        finishOneShot(view);
      } else {
        host.resetPending();
        goBack(view, back);
      }
    }
  } finally {
    host.keyRun = outer;
    endUndoGroup(view);
    replaying(-1);
  }
  host.setLastCommandOk(ok);
}

/** `@:`. Typed in visual mode, where `:` gives the range `'<,'>`. */
function playCommand(host: EngineHost, hadSelection: boolean, count: number, session?: InsertSessionState): boolean {
  beginUndoGroup(host.view);
  try {
    const ok = playCommandTimes(host, hadSelection, count);
    if (ok && session) typeOn(host, session);
    return ok;
  } finally {
    endUndoGroup(host.view);
  }
}

/** Back to insert mode, but not before what waits for the clipboard is done. */
function typeOn(host: EngineHost, session: InsertSessionState): void {
  if (!host.waits((before) => { before(); if (host.getLastCommandOk()) typeOn(host, session); })) goBack(host.view, session);
}

function playCommandTimes(host: EngineHost, hadSelection: boolean, count: number): boolean {
  for (let i = 0; i < count; i++) {
    const last = host.registers.get(':')?.text ?? '';
    if (!last) complain(host, 'E30: No previous command line');
    if (host.isAborted() || !last) return false;
    const selected = host.vim().visual !== null;
    if (selected) leaveForCommand(host.view, host.vim());
    const line = hadSelection ? last.replace(/^'<,'>/, '') : last;
    if (!executeExCommandLine(selected ? `'<,'>${line}` : line, { ...host.exContext(), unseen: true }, false).ok || host.isAborted()) return false;
    const goesOn = (before: () => void) => {
      before();
      if (host.getLastCommandOk()) host.setLastCommandOk(playCommandTimes(host, hadSelection, count - i - 1));
    };
    if (host.waits(goesOn)) return true;
  }
  return true;
}

/** The register behind `"`. A count before it multiplies with the one behind it. */
export function nameRegister(host: EngineHost, name: string): void {
  const vim = host.vim();
  const { pending } = vim;
  const { count, hasCount } = host.getEffectiveCount(vim);
  if (!RegisterBank.isValidRegister(name)) failCommand(host);
  else host.setPending({ register: name, waitingFor: null, keys: pending.keys + name, ...(hasCount && !pending.operator ? { count: '', times: count } : {}) });
}

/** The character after `"`: a register's name, or `=` for an expression still to be typed. */
export function takeRegisterName(host: EngineHost, key: string): true {
  if (key === '=') {
    host.setPending({ waitingFor: null });
    openPrompt(host.view, 'expression', '', { use: 'register' });
  } else nameRegister(host, key);
  return true;
}
