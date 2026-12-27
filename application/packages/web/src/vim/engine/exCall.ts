import type { Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { remember } from './promptKeys';
import type { ExCommandHandler, PromptHistories, SearchState, VimHostCallbacks, VimMessage } from './types';
import type { RegisterBank } from './registers';
import type { EngineHost } from './engineHost';
import { errorNote, isPassed, sizeNote, spelled } from './lineNotes';
import { pushJump } from './marks';
import { keptCol, lineCaret } from './motions';
import { firstNonBlankInText } from './wordMotions';
import { vimStateEffect, vimStateField, type VimPatch } from './state';
import { placeCaret } from './undoStep';

export interface ExResult {
  ok: boolean;
  message: string | null;
  isError: boolean;
  /** An app-defined command ended the run: nothing after it runs. */
  stopped?: true;
  /** It failed with no more than a beep: what stands behind `|` runs all the same. */
  beeped?: true;
  /** It ended before it looked for a `|`: nothing behind it runs, and the whole line is done with. */
  whole?: true;
  /** What is left to run once the user says yes to a backwards range. */
  asks?: string;
}

export interface ExExecutionContext {
  view: EditorView;
  registers: RegisterBank;
  histories: PromptHistories;
  callbacks?: VimHostCallbacks;
  customExCommands?: ReadonlyMap<string, ExCommandHandler>;
  /** Callback injected by engine.ts for `:norm` / `:norm!` (keeps module graph acyclic). */
  runNormalKeys: (keys: string, remap: boolean, quiet?: boolean) => void;
  /** Types the last insertion again after `a` or `i`. */
  typeInsertion: (first: 'a' | 'i') => void;
  /** Shared execution abort check/trigger so nested `:normal` / `:g` / mapping loops unwind immediately. */
  isAborted?: () => boolean;
  abortExecution?: () => void;
  /**
   * Ends the running mapping, macro or command line with no message of its own (no
   * "Interrupted"); `failed` when the command that ended it gave an error.
   */
  stopExecution?: (failed: boolean) => void;
  stopFailed?: () => boolean;
  setBatchRunning?: (delta: 1 | -1) => void;
  /** `EngineHost.askClipboard`. */
  askClipboard: EngineHost['askClipboard'];
  /** `EngineHost.waits`. */
  waits: EngineHost['waits'];
  /** When a command waits for the clipboard these lines of `run` go on after it, and true comes back. */
  leavesFor: (lines: () => readonly string[], run: ExRun) => boolean;
  /** Gives the question of a `:s///c` a key. */
  answer: (key: string) => void;
  /** The command line that goes on here, after what it waited for. */
  goesOn?: ExRun;
  /** What to do with a backwards range: ask, swap its ends, or refuse it. */
  backwards: 'ask' | 'swap' | 'refuse';
  /** Not typed just now, but played: a refusal names the command, as it does in a `:g`. */
  unseen?: boolean;
  /** A line of a register at work: a command nobody knows is named with all of its line. */
  sourced?: boolean;
  /** A match was shown while it was typed: the wanted column is taken anew once a command needs it or all are done. */
  measures?: boolean;
}

/** A pattern written in a command comes back at the `/` prompt too. */
export function rememberPattern({ histories }: ExExecutionContext, run: ExRun, pattern: string | null | undefined): void {
  if (pattern && !run.keepsPatterns) remember(histories.search, `\0${pattern}`, histories.tick);
}

/** What the commands of one command line share. */
export interface ExRun {
  /** Behind `:keeppatterns`: brings the last pattern back as it was. */
  keepsPatterns?: () => void;
  ctx: ExExecutionContext;
  /** The lines printed so far, shown together at the end, and the last message that is among them. */
  printed: string[];
  told: VimMessage | null;
  /** What stood there before the line ran, as `@:` leaves it. */
  before: VimMessage | null;
  /** `":` as it was when the command line was typed. */
  lastCommand: string;
  /** The command at work and all behind it, as typed. */
  line: string;
  /** Behind `:silent`: nothing is asked. */
  silent?: boolean;
  /** `:silent!`: no error ends anything. */
  quiet?: boolean;
  /** Another command stands behind the one at work. */
  followed?: boolean;
  /** In a `:g`, the same for the register at work, or more lines are left of it. */
  goesOn?: boolean;
  /** A command failed with others behind it: `":` stays what it was. */
  unfinished?: boolean;
  /** `:@` has run a line of its register to the end, which makes the line it stands in the last command whatever becomes of that. */
  isKept?: boolean;
  /** Told when a search in the range went round. */
  wrapped?: VimMessage;
  /** The range of the command at work has a search in it. */
  searched?: boolean;
  /** The column wanted when the command at work began, and the caret when the first did. */
  wanted?: number;
  from?: number;
  /** Behind `:startinsert` and its like: the mode that begins once the whole line has run. */
  starts?: 'i' | 'R' | 'gR';
  runLine: (line: string, run: ExRun, inGlobal: boolean) => ExResult;
}

/** One command, with its arguments read. */
export interface ExCall {
  run: ExRun;
  ctx: ExExecutionContext;
  view: EditorView;
  registers: RegisterBank;
  name: string;
  bang: boolean;
  register: string | null;
  count: number | null;
  /** `p`, `l` and `#`: print the caret's line afterwards. */
  flags: string;
  args: string;
  /** All that stands behind its name, also behind a `|`. */
  rest: string;
  /** How many lines were named, and the first and last to work on. */
  given: number;
  first: number;
  last: number;
  /** The text, the caret and its line as they were before it. */
  doc: Text;
  head: number;
  line: number;
  inGlobal: boolean;
}

/** Lines for the user to read, below what the command line has printed so far. */
export function show(c: ExCall, lines: readonly string[]): ExResult {
  c.run.printed.push(...lines);
  return DONE;
}

export const DONE: ExResult = { ok: true, message: null, isError: false };

export const vimOf = (c: { view: EditorView }) => c.view.state.field(vimStateField);

/** Adds what a command said to what is printed, so the next one does not take its place. In a `:g` the same words stand there once. */
export function keepMessage(run: ExRun, inGlobal = false): void {
  const { message } = vimOf(run.ctx);
  if (message && message !== run.told && !message.isError && !isPassed(message) && !(inGlobal && run.printed.at(-1) === message.text)) run.printed.push(message.text);
  run.told = message;
}

export function setExMessage(view: EditorView, text: string | null, isError: boolean): ExResult {
  view.dispatch({
    effects: [
      vimStateEffect.of({
        message: !text ? null : isError ? errorNote(text) : { text, isError, timestamp: Date.now() },
      }),
    ],
  });
  return { ok: !isError, message: text, isError };
}

/** A mistake found before the command looked for a `|`. */
export const refuseLine = (view: EditorView, why: string): ExResult => ({ ...setExMessage(view, why, true), whole: true });

/** A command that vim refuses before it runs. */
export function refuse({ ctx, line }: ExRun, inGlobal: boolean, why: string): ExResult {
  return setExMessage(ctx.view, inGlobal || ctx.unseen ? `${why}: ${line}` : why, true);
}

/** What a command looks for is what `n` and `//` look for next, the way the search before went. */
export function noteSearch({ view, registers }: Pick<ExExecutionContext, 'view' | 'registers'>, searched: Partial<SearchState> & { pattern: string; byWord: boolean }, shown?: string): void {
  const { search } = vimOf({ view });
  registers.setLastSearch(searched.pattern, shown);
  view.dispatch({ effects: vimStateEffect.of({ search: { ...search, own: undefined, ...searched, hlActive: true } }) });
}

/** The place of the first character that is not blank on a line, the nearest line there is. */
export function lineStart(doc: Text, line: number): number {
  const { from, text } = doc.line(Math.max(1, Math.min(doc.lines, line)));
  return from + firstNonBlankInText(text);
}

export function caretToLine(c: ExCall, line: number, patch: VimPatch = {}): void {
  placeCaret(c.view, lineStart(c.view.state.doc, line), patch);
}

/** What the commands that heed 'startofline' go by without it: the column to keep to, and the one wanted afterwards. */
export function keptBy(c: ExCall): { kept: number | null; desiredCol: number | null } {
  const { desiredCol, options } = vimOf(c);
  const kept = options.startofline ? null : c.run.wanted ?? keptCol(c.view.state);
  // One that is to be taken anew stays so, though the command goes by the one from before.
  return { kept, desiredCol: desiredCol === null ? null : kept };
}

/** The caret to a line, as those commands do. */
export function keepToLine(c: ExCall, line: number): void {
  const { kept, desiredCol } = keptBy(c);
  placeCaret(c.view, lineCaret(c.view.state, line, kept), { desiredCol });
}

/** The command jumps from where the caret is; those of a `:g` are one jump together. */
export function noteJump(c: ExCall): void {
  if (!c.inGlobal) c.view.dispatch({ effects: vimStateEffect.of(pushJump(vimOf(c), c.head)) });
}

export const linesMessage = (before: Text, after: Text): VimPatch => ({ message: sizeNote(before, after) });

export function printLines(c: ExCall, first: number, last: number, how: string): void {
  const { doc } = c.view.state;
  for (let n = first; n <= Math.min(last, doc.lines); n++) {
    show(c, [asPrinted(c.view, n, how)]);
  }
}

/** A line as `:p` shows it, and with `l` and `#` in `how` as `:l` and `:#` do. */
export function asPrinted(view: EditorView, n: number, how: string): string {
  const line = view.state.doc.line(n).text;
  const text = how.includes('l') ? `${spelled(line, 0)}$` : spelled(line, vimOf({ view }).options.tabstop);
  return how.includes('#') ? `${String(n).padStart(3)} ${text}` : text;
}
