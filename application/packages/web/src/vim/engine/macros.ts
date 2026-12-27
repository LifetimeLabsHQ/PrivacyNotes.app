import type { EditorState, Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { RegisterBank } from './registers';
import type { InsertSessionState, RegisterContent, VimHostCallbacks } from './types';
import type { StoredMapping } from './mappings';
import { vimStateEffect, vimStateField } from './state';
import { typedChars } from './keyNotation';

/** After so many rounds in which nothing changed, a macro or mapping that plays itself has no end. */
const MOST_IDLE = 1000;

/** Start recording a macro into register `reg` (`A-Z` append to theirs). */
export function startMacroRecording(view: EditorView, reg: string, callbacks?: VimHostCallbacks): boolean {
  if (!/^[a-zA-Z0-9"]$/.test(reg)) return false;
  const vim = view.state.field(vimStateField);
  view.dispatch({
    effects: [
      vimStateEffect.of({
        macro: {
          ...vim.macro,
          recordingReg: reg,
          recordingKeys: [],
        },
      }),
    ],
  });
  callbacks?.onMacroStart?.(view, reg);
  return true;
}

/** Stop recording the current macro and commit keys to the RegisterBank. */
export function stopMacroRecording(view: EditorView, registers: RegisterBank, callbacks?: VimHostCallbacks): void {
  const vim = view.state.field(vimStateField);
  const reg = vim.macro.recordingReg!;
  const isAppend = reg >= 'A' && reg <= 'Z';
  registers.setMacro(reg, vim.macro.recordingKeys, isAppend);
  view.dispatch({
    effects: [
      vimStateEffect.of({
        macro: {
          ...vim.macro,
          recordingReg: null,
          recordingKeys: [],
        },
        message: null,
      }),
    ],
  });
  callbacks?.onMacroStop?.(view, reg);
}

/** Adds typed keys to the recording. */
export function recordMacroKeys(view: EditorView, keys: readonly string[]): void {
  const vim = view.state.field(vimStateField);
  view.dispatch({
    effects: [
      vimStateEffect.of({
        macro: {
          ...vim.macro,
          recordingKeys: [...vim.macro.recordingKeys, ...keys],
        },
      }),
    ],
  });
}

/** The keys of a register or a mapping, or the insertion to go back to after those that i_CTRL-O ran. */
interface KeyPart {
  keys: readonly string[];
  at: number;
  left: number;
  /** For so many of its first keys no mapping is looked up. */
  plain: number;
  outer?: InsertSessionState;
}

/** What `@` after i_CTRL-O has to do at its end: until then its keys know nothing of the insertion. */
export const partsOf = (keys: readonly string[], count: number, mapped: boolean, outer?: InsertSessionState): KeyPart[] =>
  [...(outer ? [{ keys: [], at: 0, left: 1, plain: 0, outer }] : []), { keys, at: 0, left: count, plain: mapped ? 0 : Infinity }];

/** What a mapping stands for. Where that begins with the mapping's own keys, its first key is not mapped again (`:help recursive_mapping`). */
export function mappedKeys({ lhsTokens, rhsTokens, noremap }: StoredMapping): KeyPart[] {
  const [part] = partsOf(rhsTokens, 1, !noremap);
  return [{ ...part!, plain: noremap ? Infinity : lhsTokens.every((key, i) => rhsTokens[i] === key) ? 1 : 0 }];
}

/** What a running macro or mapping still has to type. What it plays goes before its own keys, itself too, however often. */
export interface KeyRun {
  parts: KeyPart[];
  ofMacro: boolean;
  /** `EngineHost.level()` where its keys are pressed. */
  level: number;
  /** The text when the last part came, where the caret has been in it, and how often it came back to such a place. */
  doc: Text;
  places: Set<number>;
  idle: number;
  /** The run it was started in. */
  outer: KeyRun | null;
}

/** A run that begins with these. */
export const beginRun = (state: EditorState, parts: KeyPart[], ofMacro: boolean, level: number, outer: KeyRun | null): KeyRun =>
  ({ parts, ofMacro, level, doc: state.doc, places: new Set([state.selection.main.head]), idle: 0, outer });

/** Whether a run or one it was started in has keys left. */
export const hasKeys = (run: KeyRun | null): boolean =>
  !!run && (run.parts.some(({ outer, at, keys, left }) => !outer && (at < keys.length || left > 1)) || hasKeys(run.outer));

/** The keys a register gives a macro. */
export function keysOf(content: RegisterContent | null): string[] {
  return content?.text ? typedChars(content.keys ?? content.text) : [];
}

/** Puts keys before what a run still has to type. False once it goes round and round and changes nothing. */
export function playInside(run: KeyRun, state: EditorState, parts: readonly KeyPart[]): boolean {
  const { doc, selection: { main: { head } } } = state;
  if (run.doc !== doc) Object.assign(run, { doc, places: new Set<number>() });
  run.idle = run.places.has(head) ? run.idle + 1 : 0;
  run.places.add(head);
  for (let last = run.parts.at(-1); last && !last.outer && last.left <= 1 && last.at === last.keys.length; last = run.parts.at(-1)) run.parts.pop();
  run.parts.push(...parts);
  return run.idle < MOST_IDLE;
}

/** The next key of a run, or the insertion to go back to first, or null at its end. */
export function nextKey({ parts }: KeyRun): { key: string; mapped: boolean; outer?: InsertSessionState } | null {
  for (let part = parts.at(-1); part; part = parts.at(-1)) {
    if (part.outer) return { key: '', mapped: false, outer: parts.pop()!.outer };
    if (part.at < part.keys.length) return { key: part.keys[part.at]!, mapped: part.at++ >= part.plain };
    part.at = 0;
    if (--part.left <= 0) parts.pop();
  }
  return null;
}
