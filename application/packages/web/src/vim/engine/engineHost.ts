import type { EditorView } from '@codemirror/view';
import type { EditRecord, MotionResult, OperatorKind, OperatorRange, PromptHistories, VimClipboardRequest, VimHostCallbacks } from './types';
import type { RegisterBank } from './registers';
import type { VimEngineState, VimPatch } from './state';
import type { ExExecutionContext } from './exCall';
import type { KeyRun } from './macros';
import type { Rest } from './pause';

/** Narrow callback bridge between `VimEngine` and mode-specific key handlers (keeps module graph strictly acyclic). */
export interface EngineHost {
  readonly view: EditorView;
  readonly registers: RegisterBank;
  readonly histories: PromptHistories;
  readonly callbacks?: VimHostCallbacks;
  vim(): VimEngineState;
  /** The count typed. `count` is no more than there can be a use for: a command may do its work that often. `full` is the number itself. */
  getEffectiveCount(vim: VimEngineState): { count: number; hasCount: boolean; full: number };
  setPending(patch: Partial<VimEngineState['pending']>): void;
  resetPending(extra?: VimPatch): void;
  recordEdit(record: EditRecord): void;
  finishOperatorExecution(
    op: OperatorKind,
    range: OperatorRange,
    reg: string | null,
    count: number,
    editKeys: string[],
  ): void;
  /** The operator `key` over the block between `from` and where `motion` went (`:help o_CTRL-V`). */
  operateOnBlock(key: string, from: number, motion: MotionResult, editKeys: string[], toNumbered: boolean): void;
  setLastCommandOk(ok: boolean): void;
  getLastCommandOk(): boolean;
  /** Runs the keys `<C-r>` gives, one after the other, behind `before`: what the key ahead of them waited for. */
  typeForReader(keys: readonly string[], before?: () => void): void;
  /** Whether a register is typing: vim plays a macro in it once all of it is typed. */
  isPlayedLater(play: () => void): boolean;
  /** The key comes from the keyboard, not from a mapping, a macro, `.`, `<C-r>` or `:normal`. */
  isTyped(): boolean;
  /** The same, with `.` and `<C-r>` as typed when they were. */
  isKeyTyped(): boolean;
  /** `.` is running. */
  isRepeating(): boolean;
  /** `.` or `<C-r>` has more to type: an insertion begun now goes back to the one that i_CTRL-O left. */
  isTypingOn(): boolean;
  isAborted(): boolean;
  abortExecution(): void;
  /** The keys that began or ended a recording are no part of it. */
  dropTypedKeys(): void;
  /** The macro that is running, the innermost. */
  keyRun: KeyRun | null;
  /** How deep keys run in keys: of a mapping, of `:normal`, of a macro. */
  level(): number;
  dispatchCore(key: string): boolean;
  /** A key of a running macro, or `null` at its end. */
  playKey(key: string, mapped: boolean): void;
  /** Runs the keys that waited for more of a mapping. */
  playWaitingKeys(): void;
  /** Has the app read the clipboard. `work` is done once the register has the text, and says whether it went well. False when the app cannot wait, which is a failed command. */
  askClipboard(ask: (goOn: VimClipboardRequest['goOn']) => boolean, work: () => boolean): boolean;
  /** Whether a command waits for the clipboard since the last key; `rest` follows it then. */
  waits(rest: Rest): boolean;
  exContext(): ExExecutionContext;
  replayLastEdit(overrideCount: number | null, given: string | null): void;
}
