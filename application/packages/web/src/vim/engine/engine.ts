import { EditorSelection } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type {
  EditRecord,
  ExCommandHandler,
  MarkPos,
  MotionResult,
  OperatorKind,
  OperatorRange,
  PromptHistories,
  RegisterContent,
  VimClipboardRequest,
  VimController,
  VimExtensionConfig,
  VimOptions,
  VimStateSnapshot,
  VisualState,
} from './types';
import { BatchedView } from './batch';
import type { ExpressionScope } from './expression';
import { optionValue } from './options';
import { RegisterBank } from './registers';
import { MappingRegistry, type StoredMapping } from './mappings';
import { afterJump, markPos, pushJump } from './marks';
import { literalKeys, normalizeKeyToken, tokenizeKeys, typedChars, unmappedModifiedKey } from './keyNotation';
import {
  buildSnapshot,
  createEmptyPending,
  createInitialVimState,
  vimResetEffect,
  beginUndoGroup,
  endUndoGroup,
  insertLike,
  vimStateEffect,
  vimStateField,
  type VimEngineState,
  type VimPatch,
} from './state';
import { applyOperatorRange } from './operators';
import { exitVisualToNormal, isVisualMode, selectAgain } from './visual';
import { cutSelection, operateOnSelection } from './visualOperators';
import { attachInsertSession, exitInsertToNormal, handleInsertKey, typeKeys, typeRegister } from './insert';
import { moveInInsert, newInsertSession } from './insertSession';
import { finishOneShot } from './insertExit';
import { prevCharPos } from './unicode';
import { placeCaret, stepByButton } from './undoStep';
import { executeExCommandLine, type ExExecutionContext } from './ex';
import type { ExRun } from './exCall';
import { columnSearched, failHere, refuseFunction, tabKept } from './engineMotion';
import { answerSubstitute, runPrompted } from './engineCommandLine';
import { MOST_COUNTED } from './engineMotionKeys';
import { nameRegister, playMacro, typeInsertion } from './engineMacro';
import { errorNote } from './lineNotes';
import { searchMemory } from './patterns';
import { beginRun, mappedKeys, nextKey, partsOf, playInside, recordMacroKeys, stopMacroRecording, type KeyRun } from './macros';
import { HeldKeys } from './heldKeys';
import { endStep, Pause, type Rest } from './pause';
import { askFilter, handlePromptKey, openPrompt, placeAtPrompt, showPrompt } from './prompt';
import type { EngineHost } from './engineHost';
import { handleVisualModeKey } from './engineVisual';
import { handleNormalModeKey } from './engineNormal';
import { goToMatch } from './engineSearchJump';

/** So many mappings in a row, with no key pressed in between, have no end: vim's 'maxmapdepth'. */
const MOST_MAPPED = 1_000;
/** So many registers typed one inside the other are one that types itself, which has no end. */
const MOST_INSIDE = 200;

export class VimEngine implements VimController, EngineHost {
  /** Commands at work now, in whichever editor. */
  static running = 0;
  readonly view: EditorView;
  /** What `view` stands for: a command's steps are drawn together. */
  private readonly drawn: BatchedView;
  readonly registers: RegisterBank;
  readonly callbacks?: VimExtensionConfig['callbacks'];
  private mappings: MappingRegistry;
  private customExCommands = new Map<string, ExCommandHandler>();
  private config: VimExtensionConfig;
  private listeners = new Set<(snapshot: VimStateSnapshot) => void>();
  readonly histories: PromptHistories;
  private mapBuffer: string[] = [];
  private readonly held = new HeldKeys();
  private mapTimer: ReturnType<typeof setTimeout> | null = null;
  private mapDepth = 0;
  private entryDepth = 0;
  private batchDepth = 0;
  private execAborted: boolean | 'stopped' = false; // 'stopped': ended by a command, no "Interrupted"
  private stopFailed = false; // the command that stopped it gave an error
  /** Keys run since the last look at the clock. */
  private execOps = 0;
  /** Mappings run since the last key was pressed. */
  private mapped = 0;
  private execStartMs = 0;
  /** Whether `.` is at work, and whether the change it repeats came as far as to be kept for the next one. */
  private replayingDot: false | 'begun' | 'recorded' = false;
  /** How many registers `<C-r>` types at the moment, each inside the one before. */
  private typingForReader = 0;
  private hasMoreToType = false;
  /** Macros that wait until all that a register types is typed, and the `level()` its keys are pressed at. */
  private later: (() => void)[] = [];
  private typesAt = -1;
  private lastCommandOk = true;
  /** `dispatchCore` calls running. */
  private coreDepth = 0;
  keyRun: KeyRun | null = null;
  /** Typed keys that a waiting mapping held up, read one after another: what a mapping of theirs leaves waiting goes in front again. Letters among them go into the text at once. */
  private toRead: { keys: string[]; level: number } | null = null;
  /** The commands of the key at work that wait for the clipboard. */
  private pause: Pause | null = null;
  /** Keys typed while a macro is recorded that have not all run yet: a recording has what was typed, not what its mappings made of it. */
  private toRecord: string[] = [];
  /** Where the keys of each open prompt begin in a recording, an outer one first. */
  private promptRecordStarts: number[] = [];

  constructor(view: EditorView, config: VimExtensionConfig = {}) {
    this.drawn = new BatchedView(view);
    this.view = this.drawn.view;
    this.config = config;
    this.callbacks = this.drawn.callbacks(config.callbacks);
    this.registers = config.registers ?? new RegisterBank();
    this.mappings = config.mappings ?? new MappingRegistry();
    this.histories = config.histories ?? { ex: [], search: [], expr: [] };
    if (config.exCommands) {
      for (const [name, fn] of Object.entries(config.exCommands)) this.customExCommands.set(name, this.drawn.forApp(fn));
    }
  }

  destroy(): void {
    this.clearMapTimer();
    this.listeners.clear();
    searchMemory.forget();
    if (this.registers.scope === this.expressionScope) this.registers.scope = null;
  }
  getState(): VimStateSnapshot { return buildSnapshot(this.view.state, this.formatMapBuffer()); }
  getRegister(name: string): RegisterContent | null { return this.registers.get(name); }
  setRegister(name: string, content: RegisterContent): void { this.registers.set(name, content); }
  getMark(name: string): MarkPos | null { const { doc, selection } = this.view.state; const pos = markPos(doc, selection.main.head, this.vim(), name); return pos === null ? null : { pos }; }

  setOptionsDirect(opts: Partial<VimOptions>): void {
    const cur = this.vim();
    this.view.dispatch({ effects: [vimStateEffect.of({ options: { ...cur.options, ...opts } })] });
    this.notify();
  }

  hasPendingMapping(): boolean {
    return this.mapBuffer.length > 0;
  }

  getPendingMappingKeys(): string {
    return this.mapBuffer.join('');
  }

  /** Whatever runs keys or a command line, from the first step to the last. */
  private operation<T>(run: () => T, typed = false): T {
    const { onOperationStart, onOperationEnd } = this.config.callbacks ?? {};
    const inserting = insertLike(this.vim().mode);
    onOperationStart?.();
    VimEngine.running++;
    try {
      return this.drawn.run(() => {
        const result = run();
        if (this.entryDepth === 0 && this.execAborted === true) this.dispatchInterrupted();
        return result;
      });
    } catch (error) {
      if (this.entryDepth === 0) this.startAfresh();
      throw error;
    } finally {
      VimEngine.running--;
      if (this.entryDepth === 0) this.pause = null;
      onOperationEnd?.(typed && this.mapBuffer.length === 0 && !this.waitsForKey(inserting));
    }
  }

  startAfresh(): void {
    // Whatever was running is not any more, also where its own end was the step that failed.
    this.mapDepth = this.batchDepth = this.coreDepth = this.typingForReader = 0;
    this.hasMoreToType = false;
    this.cancelPendingMapping();
    this.keyRun = this.toRead = null;
    const { macro, prompt } = this.vim();
    if (!prompt) this.promptRecordStarts = [];
    this.view.dispatch({ effects: vimStateEffect.of({ pending: createEmptyPending(), confirmSub: null, globalMarks: null, keepsJumps: false, locksMarks: false, undoGroupDepth: 0, undoGroupStarted: false, macro: { ...macro, replayDepth: 0 } }) });
  }

  continuesMapping(key: string): boolean {
    return this.operation(() => {
      if (this.mapBuffer.length > 0 && this.entryDepth === 0) this.resetBudget();
      for (let v = this.vim(); this.mapBuffer.length > 0 && !this.execAborted; v = this.vim()) {
        if (this.mappings.match(v.mode, v.pending.operator !== null, [...this.mapBuffer, key]).kind !== 'none') {
          this.notify();
          return true;
        }
        this.stepPendingMapBuffer();
      }
      this.recordTyped();
      this.notify();
      return false;
    });
  }

  flushPendingMapping(): void {
    this.operation(() => { this.flushPendingMapBuffer(); this.recordTyped(); this.notify(); });
  }

  cancelPendingMapping(): void {
    this.dropMapBuffer();
    this.recordTyped();
    this.notify();
  }

  clearPending(): void {
    this.dropMapBuffer();
    this.recordTyped();
    this.view.dispatch({ effects: [vimStateEffect.of({ pending: createEmptyPending() })] });
    this.notify();
  }

  clearMessage(): void {
    if (this.vim().message === null) return;
    this.view.dispatch({ effects: [vimStateEffect.of({ message: null })] });
    this.notify();
  }

  setMessage(text: string, isError = false): void {
    this.view.dispatch({
      effects: [vimStateEffect.of({ message: { text, isError, timestamp: Date.now() } })],
    });
    this.notify();
  }

  stopRecording(): void {
    // The recording has no use for a key that waits for the rest of its mapping.
    this.toRecord = [];
    if (this.vim().macro.recordingReg) {
      stopMacroRecording(this.view, this.registers, this.callbacks);
      this.notify();
    }
  }

  isRecording(): boolean {
    return this.vim().macro.recordingReg !== null;
  }

  setPromptValue(value: string, cursor = value.length): void {
    const { prompt, macro } = this.vim();
    const place = Math.max(0, Math.min(value.length, cursor));
    if (!prompt || (value === prompt.value && place === prompt.cursor)) return;
    const recordedFrom = this.promptRecordStarts.at(-1);
    if (macro.recordingReg !== null && macro.replayDepth === 0 && recordedFrom !== undefined) {
      const recordingKeys = [...macro.recordingKeys.slice(0, recordedFrom), ...Array.from(value).flatMap(literalKeys), ...Array.from(value.slice(place), () => '<Left>')];
      this.view.dispatch({ effects: vimStateEffect.of({ macro: { ...macro, recordingKeys } }) });
    }
    const sameLine = value === prompt.value;
    showPrompt(this, { ...prompt, value, cursor: place, ...(sameLine ? {} : { lookFor: null, spelled: undefined, awaitsRegister: false }) }, sameLine);
    this.notify();
  }

  enterVisualSelection(from: number, to: number, mode?: VisualState['mode']): void {
    const { doc } = this.view.state;
    this.cancelPendingMapping(); // Keys that wait were not meant for it.
    const [start, end] = [from, to].map((pos) => Math.max(0, Math.min(pos, doc.length))) as [number, number];
    // The last character selected: vim's selections hold both ends.
    const before = (pos: number) => {
      const line = doc.lineAt(pos);
      return pos > line.from ? line.from + prevCharPos(line.text, pos - line.from) : pos - 1;
    };
    const anchor = end > start ? start : before(start);
    const head = end > start ? before(end) : end;
    const kind = mode ?? 'visual';
    this.view.dispatch({
      ...(mode ? {} : { selection: EditorSelection.cursor(head) }),
      effects: vimStateEffect.of({ mode: kind, message: null, visual: { anchor, head, mode: kind, dollarSticky: false }, pending: createEmptyPending() }),
    });
    this.notify();
  }

  selectFromTo(anchor: number, head: number, mode: VisualState['mode'], col: number): void {
    this.view.dispatch({ effects: vimStateEffect.of({ mode, message: null, visual: { anchor, head, mode, dollarSticky: false }, desiredCol: col }) });
    this.notify();
  }

  exitVisual(): void {
    const vim = this.vim();
    if (!isVisualMode(vim.mode)) return;
    exitVisualToNormal(this.view, vim);
    this.notify();
  }

  exitInsert(): void {
    const vim = this.vim();
    if (!insertLike(vim.mode)) return;
    exitInsertToNormal(this.view, vim, { ...vim.insertSession!, outer: undefined }, this.registers);
    this.notify();
  }

  endCommand(keepVisual: boolean): void {
    this.flushPendingMapping();
    const { insertSession } = this.vim();
    this.view.dispatch({ effects: vimStateEffect.of({
      pending: createEmptyPending(),
      insertSession: insertSession && { ...insertSession, spelled: null, ctrlRWaiting: false, ctrlGWaiting: false, leaving: false },
    }) });
    if (!keepVisual) this.exitVisual();
    finishOneShot(this.view);
    this.notify();
  }

  caretMovedInInsert(end: number): void {
    const { insertSession } = this.vim();
    if (!insertSession || insertSession.oneShotNormal || insertSession.ended) return;
    moveInInsert(this.view, this.registers, insertSession, { end });
  }

  undoOrRedo(kind: 'u' | 'redo'): boolean {
    return this.entry(() => {
      this.clearPending();
      this.closePrompt();
      this.exitVisual();
      // It ends what is being typed, as an arrow key does.
      this.caretMovedInInsert(this.view.state.selection.main.head);
      const done = stepByButton(this.view, kind);
      this.notify();
      return done;
    });
  }

  private closePrompt(): void {
    const { prompt, confirmSub, search } = this.vim();
    if (prompt || confirmSub) this.view.dispatch({ effects: vimStateEffect.of({ prompt: null, confirmSub: null, search: { ...search, incsearchRange: null } }) });
  }

  executeBuiltInDeleteVisual(): string {
    return this.entry(() => {
      this.clearPending();
      const cut = cutSelection(this.view, this.registers);
      finishOneShot(this.view);
      this.notify();
      return cut;
    });
  }

  registerExCommand(name: string, handler: ExCommandHandler): void {
    this.customExCommands.set(name, this.drawn.forApp(handler));
  }

  clearSearchHighlight(): void {
    const vim = this.vim();
    this.view.dispatch({ effects: [vimStateEffect.of({ search: { ...vim.search, hlActive: false } })] });
    this.notify();
  }
  wipeAll(preserveMode = false): void {
    this.dropMapBuffer();
    this.resetBudget(0);
    // A command that had the app lock ends with that.
    if (VimEngine.running > 0) this.execAborted = 'stopped';
    this.lastCommandOk = true;
    this.toRecord = [];
    this.registers.wipeAll();
    searchMemory.forget();
    this.histories.ex = [];
    this.histories.search = [];
    this.histories.expr = [];
    const cur = this.vim();
    const fresh = createInitialVimState(cur.options, cur.defaultColumns, cur.defaultRows);
    if (preserveMode) {
      fresh.mode = cur.mode;
      if (insertLike(cur.mode)) {
        const head = this.view.state.selection.main.head;
        const isReplace = cur.mode === 'replace';
        fresh.insertSession = newInsertSession(head, { isReplace, originKeys: [isReplace ? 'R' : 'i'] });
      } else if (cur.visual) {
        fresh.visual = { ...cur.visual };
      }
    }
    this.view.dispatch({
      effects: [vimResetEffect.of(fresh)],
    });
    this.notify();
  }

  subscribe(listener: (snapshot: VimStateSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private resetBudget(startMs = Date.now()): void {
    this.execAborted = this.stopFailed = false;
    this.execOps = this.mapped = 0;
    this.execStartMs = startMs;
    if (this.mapBuffer.length === 0) this.held.drop();
  }

  /** As vim after CTRL-C: in normal mode, whatever the keys had begun. */
  private dispatchInterrupted(): void {
    const { insertSession } = this.vim();
    // The run is over: what the app calls next is no part of it.
    this.execAborted = false;
    this.closePrompt();
    if (insertSession) this.view.dispatch({ effects: vimStateEffect.of({ insertSession: { ...insertSession, repeatCount: 1, blockInsert: null, oneShotNormal: false } }) });
    this.exitInsert();
    this.exitVisual();
    this.view.dispatch({
      effects: [vimStateEffect.of({ pending: createEmptyPending(), message: { text: 'Interrupted', isError: true, timestamp: Date.now() } })],
    });
    this.notify();
  }

  private entry<T>(run: () => T, typed = false): T {
    if (this.entryDepth === 0) this.histories.tick = (this.histories.tick ?? 0) + 1;
    return this.operation(() => {
      this.entryDepth++;
      try {
        return run();
      } finally {
        this.entryDepth--;
      }
    }, typed);
  }

  runEx(commandLine: string): boolean {
    if (this.entryDepth === 0) this.resetBudget();
    return this.entry(() => {
      const res = executeExCommandLine(commandLine, this.exContext(), true);
      this.endJump();
      this.notify();
      return this.execAborted !== true && res.ok;
    });
  }

  handleKeys(sequence: string): void {
    const top = this.entryDepth === 0;
    if (top) this.resetBudget();
    this.entry(() => {
      for (const tok of tokenizeKeys(sequence)) {
        if (this.execAborted) break;
        this.handleKey(tok);
        // Keys after a failed command go on, as typed keys do (vim 9.2).
        if (top && this.isFailedStop()) this.execAborted = false;
      }
      this.flushPendingMapBuffer();
      this.recordTyped();
      this.notify();
    });
  }

  handleKey(rawKey: string): boolean {
    const key = normalizeKeyToken(rawKey);
    if (!key || key === '<Nop>') return true;
    const top = this.entryDepth === 0;
    if (top) this.resetBudget();
    return this.entry(() => {
      // What one key gives goes in together, not what the next one does.
      if (top) this.endRun();
      if (this.coreDepth === 0 && this.vim().macro.recordingReg !== null) this.toRecord.push(key);
      const handled = this.dispatchWithMappings(key, true);
      this.recordTyped();
      this.notify();
      return handled;
    }, top);
  }

  /** What is typed next goes in by itself, and not with what the key before typed. */
  private endRun(): void {
    const { insertSession: s } = this.vim();
    if (s?.run) this.view.dispatch({ effects: vimStateEffect.of({ insertSession: { ...s, run: undefined } }) });
  }

  askClipboard(ask: (goOn: VimClipboardRequest['goOn']) => boolean, work: () => boolean): boolean {
    const pause = this.pause ?? new Pause(this.view);
    const asked = ask((ready, last) => {
      this.resetBudget();
      const isReady = this.drawn.forApp(ready);
      this.entry(() => {
        pause.end(() => { this.lastCommandOk = isReady() && work(); }, last);
        this.endJump();
        this.notify();
      });
    });
    if (asked) this.pause = pause;
    else this.lastCommandOk = false;
    return asked;
  }

  waits(rest: Rest): boolean {
    this.pause?.rest.push(rest);
    return this.pause !== null;
  }

  /** Command lines, after what they waited for. One that fails is the last. */
  private readonly runLines = (lines: readonly string[], goesOn: ExRun, { unseen, sourced }: Pick<ExExecutionContext, 'unseen' | 'sourced'> = goesOn.ctx): Rest => (before) => {
    before();
    const [line, ...others] = lines;
    if (line === undefined || !this.lastCommandOk || this.waits(this.runLines(lines, goesOn, { unseen, sourced }))) return;
    this.runLines(others, goesOn, { unseen, sourced })(() => { this.lastCommandOk = executeExCommandLine(line, { ...this.exContext(), unseen, sourced, goesOn }, false).ok; });
  };

  vim(): VimEngineState { return this.view.state.field(vimStateField); }
  setLastCommandOk(ok: boolean): void { this.lastCommandOk = ok; }
  getLastCommandOk(): boolean { return this.lastCommandOk; }

  isRepeating(): boolean { return !!this.replayingDot; }
  isTypingOn(): boolean { return !!this.replayingDot || this.hasMoreToType; }

  /** A command that waits for the clipboard is not over before that is read. */
  private finishOneShot(): void { if (!this.hasMoreToType && !(this.vim().insertSession?.oneShotNormal && this.waits((before) => { before(); this.finishOneShot(); }))) finishOneShot(this.view); }

  typeForReader(keys: readonly string[], before?: () => void, inside = this.typesAt === this.level(), later = inside ? this.later : []): void {
    if (this.typingForReader >= MOST_INSIDE) return this.abortExecution();
    const { hasMoreToType: outerHasMore, typesAt: outerAt, later: outerLater } = this;
    let at = 0;
    this.typingForReader++;
    [this.typesAt, this.later] = [this.level() + 1, later];
    // `<C-o>` lasts until all of it is typed.
    [this.lastCommandOk, this.hasMoreToType] = [true, outerHasMore || keys.length > 0];
    beginUndoGroup(this.view);
    try {
      before?.();
      // As in a mapping, a key that fails drops the rest.
      while (at < keys.length && this.lastCommandOk && !this.waits((first) => this.typeForReader(keys.slice(at), first, inside, later))) {
        this.hasMoreToType = outerHasMore || at < keys.length - 1;
        this.dispatchCore(keys[at++]!);
      }
      [this.typesAt, this.later, this.hasMoreToType] = [outerAt, outerLater, outerHasMore];
      if (!inside && !this.pause) this.playLater(later);
    } finally {
      endUndoGroup(this.view);
      this.typingForReader--;
      [this.typesAt, this.later, this.hasMoreToType] = [outerAt, outerLater, outerHasMore];
    }
    if (!this.lastCommandOk) this.finishOneShot();
  }

  isPlayedLater(play: () => void): boolean {
    return this.typesAt === this.level() && this.later.push(play) > 0;
  }

  /** The last one first: vim puts the keys of each before all others. One that fails drops the rest. */
  private playLater(plays: (() => void)[], before?: () => void): void {
    before?.();
    while (plays.length > 0 && this.lastCommandOk && !this.waits((first) => this.playLater(plays, first))) plays.pop()!();
  }

  /** Keys a macro types: they are mapped like typed ones, but for those of `@=`. */
  playKey(key: string, mapped: boolean): void { this.dispatchWithMappings(key, mapped); }
  playWaitingKeys(): void { this.flushPendingMapBuffer(); }

  level(): number { return this.coreDepth + this.mapDepth; }

  isAborted(): boolean {
    return !!this.execAborted;
  }

  /** Whether the running command is to stop: a long `:g` or `:normal` is, after ten seconds. */
  private outOfTime(): boolean {
    if (!this.execAborted && this.execStartMs > 0 && Date.now() - this.execStartMs > 10_000) this.abortExecution();
    return !!this.execAborted;
  }

  abortExecution(): void {
    this.execAborted = true;
    this.lastCommandOk = false;
    this.dropMapBuffer();
  }

  dropTypedKeys(): void { this.toRecord = []; }

  private recordTyped(): void {
    if (this.toRecord.length === 0 || this.mapBuffer.length > 0) return;
    const keys = this.toRecord;
    this.toRecord = [];
    recordMacroKeys(this.view, keys);
  }

  exContext(): ExExecutionContext {
    this.registers.scope = this.expressionScope;
    return {
      view: this.view,
      registers: this.registers,
      histories: this.histories,
      callbacks: this.callbacks,
      customExCommands: this.customExCommands,
      isAborted: () => this.outOfTime(),
      abortExecution: () => this.abortExecution(),
      stopExecution: (failed: boolean) => { this.execAborted = 'stopped'; this.stopFailed = failed; this.dropMapBuffer(); },
      stopFailed: () => this.stopFailed,
      backwards: 'ask',
      unseen: !this.isTyped(),
      askClipboard: (ask, work) => this.askClipboard(ask, work),
      waits: (rest) => this.waits(rest),
      leavesFor: (lines, run) => this.waits((before) => this.runLines(lines(), run)(before)),
      answer: (key) => { this.dispatchCore(key); },
      setBatchRunning: (delta: 1 | -1) => { this.batchDepth = Math.max(0, this.batchDepth + delta); },
      typeInsertion: (first) => typeInsertion(this, first),
      runNormalKeys: (keys: string, remap: boolean, quiet?: boolean): void => {
        const { insertSession: outer, message } = this.vim();
        let keptMsg = message;
        // The keys know nothing of an insertion that a command after i_CTRL-O goes back to.
        const oneShot = outer?.oneShotNormal ? outer : null;
        if (oneShot) {
          this.view.dispatch({ effects: vimStateEffect.of({ insertSession: null }) });
          placeCaret(this.view, this.view.state.selection.main.head, { desiredCol: this.vim().desiredCol });
        }
        for (const key of typedChars(keys)) {
          if (this.execAborted) break;
          this.lastCommandOk = true;
          this.dispatchWithMappings(key, remap);
          const curMsg = this.vim().message;
          if (curMsg) keptMsg = curMsg;
          // What follows a command that failed is not typed.
          if (!this.lastCommandOk && !quiet) break;
        }
        // A failed command drops the keys after it and still ends the mode they began (vim 9.2).
        const failed = this.isFailedStop();
        if (failed) this.execAborted = false;
        else this.flushPendingMapBuffer();
        if (this.execAborted) return;
        // What waits for more gets <Esc>, a prompt or a question <C-c>, as in vim; a selection stays (`:norm! gv`).
        for (let n = 0; n < 5 && (this.waitsForKey() || this.vim().confirmSub); n++) this.dispatchCore(this.vim().prompt ? '<C-c>' : '<Esc>');
        if (oneShot) {
          const { head } = this.view.state.selection.main;
          this.view.dispatch({ effects: vimStateEffect.of({ insertSession: { ...oneShot, ended: true, startPos: head, startCol: undefined, stopPos: undefined, replaceSnapshots: [] } }) });
        } else if (failed) this.execAborted = 'stopped';
        if (keptMsg && !this.vim().message) {
          this.view.dispatch({ effects: [vimStateEffect.of({ message: keptMsg })] });
        }
      },
    };
  }

  /** In the middle of a command, of a prompt or of an insertion; the key that began that one is a whole command. */
  private waitsForKey(wasInserting = true): boolean {
    const { mode, prompt, confirmSub, pending } = this.vim();
    return (insertLike(mode) && wasInserting) || (!!prompt && !confirmSub)
      || pending.operator !== null || pending.waitingFor !== null || pending.register !== null || pending.keys !== '' || pending.count !== '';
  }

  getEffectiveCount(vim: VimEngineState): { count: number; hasCount: boolean; full: number } {
    const c1 = vim.pending.count ? Number.parseInt(vim.pending.count, 10) : null;
    const c2 = vim.pending.opCount ? Number.parseInt(vim.pending.opCount, 10) : null;
    const { times } = vim.pending;
    if (c1 === null && c2 === null && !times) return { count: 1, hasCount: false, full: 1 };
    const { doc, selection } = this.view.state;
    const maxCount = Math.max(9999, doc.lines, doc.lineAt(selection.main.head).length);
    const full = Math.min(MOST_COUNTED, Math.max(1, (c1 ?? 1) * (c2 ?? 1) * (times ?? 1)));
    return { count: Math.min(maxCount, full), hasCount: true, full };
  }

  setPending(patch: Partial<VimEngineState['pending']>): void {
    this.view.dispatch({ effects: vimStateEffect.of({ pending: { ...this.vim().pending, ...patch } }) });
  }

  resetPending(extra?: VimPatch): void {
    this.view.dispatch({
      effects: [vimStateEffect.of({ ...extra, pending: createEmptyPending() })],
    });
  }

  recordEdit(record: EditRecord): void {
    const { lastEdit, insertSession } = this.vim();
    // What `.` repeats stays, but for a count that was more than there was.
    const again = this.replayingDot && lastEdit && record.keys.join() === lastEdit.keys.join() ? { ...lastEdit, count: record.count } : lastEdit;
    // Between the keys of one i_CTRL-O, as a register types them, `.` goes back to the change before the last.
    const before = !this.replayingDot && insertSession?.oneShotNormal && insertSession.dotBefore !== undefined ? { insertSession: { ...insertSession, dotBefore: lastEdit } } : {};
    this.view.dispatch({ effects: [vimStateEffect.of({ lastEdit: this.replayingDot ? again : record, ...before })] });
    if (this.replayingDot) this.replayingDot = 'recorded';
  }

  finishOperatorExecution(
    op: OperatorKind,
    range: OperatorRange,
    reg: string | null,
    count: number,
    editKeys: string[],
  ): void {
    const { selection } = this.view.state;
    if (op === '!') {
      this.resetPending();
      askFilter(this.view, range);
      return;
    }
    if (op === 'g@') return void refuseFunction(this, range.start ?? range.from);
    if (range.isJump) {
      this.view.dispatch({ effects: [vimStateEffect.of(pushJump(this.vim(), selection.main.head))] });
    }
    const outcome = applyOperatorRange(this.view, this.vim(), this.registers, op, range, reg, 1, this.callbacks);
    this.resetPending();
    if (outcome.refused) this.setLastCommandOk(false);
    if (outcome.enterInsert) {
      attachInsertSession(this.view, outcome.insertPos, {
        autoIndentLine: outcome.autoIndentLine,
        autoIndentUntouched: outcome.autoIndentUntouched,
        originKeys: editKeys,
        originCount: count > 1 ? count : null,
        originRegister: reg,
        changed: !outcome.refused,
        goesBack: !this.isKeyTyped(),
      });
    } else if (op !== 'y' && op !== 'zf') {
      this.recordEdit({ keys: editKeys, count: count > 1 ? count : null, register: reg });
    }
  }

  operateOnBlock(key: string, from: number, motion: MotionResult, editKeys: string[], toNumbered: boolean): void {
    const vim = this.vim();
    const { count, hasCount } = this.getEffectiveCount(vim);
    const visual = { anchor: motion.start ?? from, head: motion.head, mode: 'visual-block' as const, dollarSticky: motion.byEnd || (motion.desiredCol ?? vim.desiredCol) === Infinity };
    this.view.dispatch({ effects: vimStateEffect.of({ ...(motion.isJump ? pushJump(vim, from) : {}), mode: 'visual-block', visual, desiredCol: motion.desiredCol }) });
    operateOnSelection(this, key, 1, false, { keys: editKeys, made: true, toNumbered, forced: { count: hasCount ? count : null }, exclusive: !motion.inclusive && !motion.linewise });
  }

  /** What an expression may read here. */
  private readonly expressionScope = (): ExpressionScope => ({
    doc: this.view.state.doc,
    head: placeAtPrompt(this),
    vim: this.vim(),
    mark: (name) => markPos(this.view.state.doc, this.view.state.selection.main.head, this.vim(), name),
    register: (name) => (name === '=' ? this.registers.expressionSource : this.registers.get(name === '@' ? '"' : name)?.text ?? null),
    option: (name) => optionValue(this.vim().options, name),
  });

  dispatchCore(key: string): boolean {
    if (this.execAborted) return true;
    this.registers.scope = this.expressionScope;
    this.mapped = 0;
    if ((++this.execOps & 63) === 0 && this.outOfTime()) return true;
    this.lastCommandOk = true;
    this.coreDepth++;
    let handled: boolean; try { handled = this.dispatchInner(key); } finally { this.coreDepth--; }
    this.endJump();
    let open = 0;
    for (let { prompt } = this.vim(); prompt; prompt = prompt.outer ?? null) open++;
    this.promptRecordStarts.length = Math.min(this.promptRecordStarts.length, open);
    if (this.promptRecordStarts.length < open) this.promptRecordStarts.push(this.vim().macro.recordingKeys.length + this.toRecord.length);
    return handled;
  }

  /** After a command the mark of a jump that went nowhere goes back. An operator or a register's name counts as a command here, though it waits for more. */
  private endJump(): void {
    const [{ doc, selection }, { pending }] = [this.view.state, this.vim()];
    const patch = this.pause || (this.waitsForKey() && !pending.operator && !pending.register) || this.vim().confirmSub ? null : afterJump(doc, this.vim(), selection.main.head);
    if (patch) this.view.dispatch({ effects: vimStateEffect.of(patch) });
  }

  replayLastEdit(overrideCount: number | null, given: string | null): void {
    const { insertSession, lastEdit } = this.vim();
    const edit = insertSession?.oneShotNormal && insertSession.dotBefore !== undefined ? insertSession.dotBefore : lastEdit;
    if (!edit?.keys.length) return this.setLastCommandOk(false);

    // A register given to it counts when the change had none. From a numbered one it goes on to the next: `"1p...` puts the last four deletes.
    const register = /^[1-8]$/.test(edit.register ?? '') ? String(Number(edit.register) + 1) : edit.register ?? given;
    const count = edit.area ? edit.count : overrideCount ?? edit.count;
    if (edit !== lastEdit || count !== edit.count || register !== edit.register) this.view.dispatch({ effects: vimStateEffect.of({ lastEdit: { ...edit, count, register } }) });
    this.replayingDot = 'begun';
    try {
      const tokens: string[] = [];
      // An expression is worked out anew.
      if (register === '=') nameRegister(this, register);
      else if (register) tokens.push('"', register);
      if (edit.area) selectAgain(this.view, this.vim(), edit.area);
      // After an operator on a selection the count is the operator's own.
      if (count && count > 1) tokens.push(...String(count));
      tokens.push(...edit.keys);
      for (const [i, tok] of tokens.entries()) {
        const { mode } = this.vim();
        if (i > 0 && insertLike(mode)) {
          typeKeys(this.view, this.registers, tokens.slice(i), this.callbacks);
          break;
        }
        this.dispatchCore(tok);
        // `cgnX` without a match: the X is no command. What failed at once leaves the count and the register of the change before.
        if (!this.lastCommandOk && this.replayingDot === 'begun') this.view.dispatch({ effects: vimStateEffect.of({ lastEdit }) });
        if (!this.lastCommandOk) break;
      }
    } finally {
      this.replayingDot = false;
    }
  }

  private formatMapBuffer(): string {
    return this.mapBuffer.map((k) => (k === ' ' ? '<Space>' : k)).join('');
  }

  private notify(): void {
    this.drawn.draw();
    const snap = buildSnapshot(this.view.state, this.formatMapBuffer());
    for (const fn of this.listeners) fn(snap);
  }

  private clearMapTimer(): void {
    if (this.mapTimer !== null) {
      clearTimeout(this.mapTimer);
      this.mapTimer = null;
    }
  }

  /** The keys that wait for the rest of a mapping are not run. */
  private dropMapBuffer(): void {
    this.clearMapTimer();
    this.mapBuffer = [];
  }

  private flushMapTokens(tokens: string[]): boolean {
    if (tokens.length === 1) return this.held.run(1, () => this.dispatchCore(tokens[0]!));
    const vim = this.vim();
    const shorter = this.mappings.findLongestExactPrefix(vim.mode, vim.pending.operator !== null, tokens);
    const rest = tokens.slice(shorter?.length ?? 1);
    const typed = this.isTyped() && this.level() === 0 ? this.held.typed(shorter?.length ?? 1, rest.length) : 0;
    const run = this.runHere();
    if (run) run.parts.push(...partsOf(rest, 1, true));
    let handled = true;
    const first = (): void => {
      if (shorter) this.held.run(shorter.length, () => this.executeMapping(shorter.mapping));
      else handled = this.held.run(1, () => this.dispatchCore(tokens[0]!));
    };
    const outer = this.toRead;
    if (run || outer?.level === this.level()) {
      first();
      if (!run) outer!.keys.unshift(...rest);
      return handled;
    }
    const read = (before?: () => void): void => {
      const reading = this.toRead;
      this.toRead = { keys: rest, level: this.level() };
      try {
        before?.();
        // A command that failed drops the keys behind it, but not those the reader typed.
        while (rest.length > 0 && !this.execAborted && (this.lastCommandOk || this.isTyped()) && !this.waits(read)) { if (rest.length <= typed) endStep(this.view); handled = this.dispatchWithMappings(rest.shift()!, true) || handled; }
      } finally {
        this.toRead = reading;
      }
    };
    read(first);
    return handled;
  }

  private flushPendingMapBuffer(): void {
    if (this.mapBuffer.length > 0 && this.entryDepth === 0) this.resetBudget();
    const outer = this.keyRun;
    this.keyRun = null;
    try { while (this.mapBuffer.length > 0 && !this.execAborted) this.stepPendingMapBuffer(); } finally { this.keyRun = outer; }
  }

  /** One step of vim's reading of waiting keys: their mapping, else a shorter one or the first key, then the rest again. */
  private stepPendingMapBuffer(): void {
    this.clearMapTimer();
    const [buffered, vim] = [this.mapBuffer, this.vim()];
    this.mapBuffer = [];
    const m = this.mappings.match(vim.mode, vim.pending.operator !== null, buffered).mapping;
    if (m) this.held.run(buffered.length, () => this.executeMapping(m));
    else this.flushMapTokens(buffered);
  }

  private isFailedStop(): boolean { return this.execAborted === 'stopped' && this.stopFailed; }

  /** The macro or mapping whose key this is, and not one that a command of it presses. */
  private runHere(): KeyRun | null { return this.keyRun?.level === this.level() ? this.keyRun : null; }

  private executeMapping(mapping: StoredMapping): void {
    if (this.execAborted) return;
    if (++this.mapped >= MOST_MAPPED) {
      this.lastCommandOk = false;
      this.view.dispatch({ effects: vimStateEffect.of({ message: errorNote('E223: Recursive mapping') }) });
      return;
    }
    const [parts, inside] = [mappedKeys(mapping), this.runHere()];
    if (!inside) this.playMapping(parts);
    else if (!playInside(inside, this.view.state, parts)) this.abortExecution();
  }

  /** The keys of a mapping, after what they waited for. */
  private playMapping(parts: KeyRun['parts'], before?: () => void): void {
    const outer = this.keyRun;
    // All that a typed key stands for is one undo step.
    const whole = this.mapDepth === 0;
    if (whole) beginUndoGroup(this.view);
    this.mapDepth++;
    const run = this.keyRun = beginRun(this.view.state, parts, false, this.level(), outer);
    try {
      this.lastCommandOk = true;
      before?.();
      // A command that failed drops the rest of the mapping.
      while (!this.execAborted && this.lastCommandOk && !this.waits((first) => this.playMapping(run.parts, first))) {
        const next = nextKey(run);
        if (!next) return;
        this.lastCommandOk = true;
        this.dispatchWithMappings(next.key, next.mapped);
      }
    } finally {
      this.keyRun = outer;
      this.mapDepth--;
      if (whole) { this.held.hold(this.view, this.mapBuffer.length); endUndoGroup(this.view); }
      // A command that failed in it ends this mapping, not the keys after it (vim 9.2).
      if (this.isFailedStop()) this.execAborted = false;
    }
  }

  private dispatchWithMappings(key: string, allowRemap: boolean): boolean {
    if (this.execAborted) return true;
    const vim = this.vim();
    // A key that a command waits for is read as typed, also the one behind `g`, `z`, `i` and `a`.
    const isLiteralArg = vim.pending.waitingFor !== null;
    // So is a `0` in a count, or what insert mode waits for after `<C-v>`, `<C-r>` and the like.
    const { operator, count, opCount } = vim.pending;
    const inCount = key === '0' && this.mapBuffer.length === 0 && (operator ? opCount : count) !== '';
    const s = vim.insertSession;
    const inInsert = insertLike(vim.mode) && !!s && !!(s.spelled || s.ctrlRWaiting || s.ctrlGWaiting || s.leaving);
    if (!allowRemap || vim.prompt || isLiteralArg || inCount || inInsert) {
      return this.held.run(1, () => this.dispatchCore(key));
    }

    this.mapBuffer.push(key);
    this.clearMapTimer();
    const match = this.mappings.match(vim.mode, vim.pending.operator !== null, this.mapBuffer);

    if (match.kind === 'none') { const flush = this.mapBuffer; this.mapBuffer = []; return this.flushMapTokens(flush); }

    if (match.kind === 'exact' && match.mapping) {
      this.held.run(this.mapBuffer.splice(0).length, () => this.executeMapping(match.mapping!));
      return true;
    }

    this.mapTimer = setTimeout(() => this.flushPendingMapping(), Math.max(0, vim.options.timeoutlen));
    return true;
  }

  /** `"=` has its register now, and `@=` runs what the expression gave. */
  private useExpression(use: 'register' | 'macro'): void {
    if (use === 'macro') playMacro(this, '=', this.getEffectiveCount(this.vim()).count);
    else nameRegister(this, '=');
  }

  isTyped(): boolean { return this.isKeyTyped() && !this.replayingDot && !this.typingForReader; }
  isKeyTyped(): boolean { return this.mapDepth === 0 && this.batchDepth === 0 && this.vim().macro.replayDepth === 0; }

  private dispatchInner(typed: string): boolean {
    const vim = this.vim();
    // An unmapped Ctrl or Shift arrow or paging key: vim's default, or the plain key.
    const inserting = insertLike(vim.mode);
    const commandKey = !vim.confirmSub && !vim.prompt && !inserting && vim.pending.waitingFor === null;
    // At a prompt and right after i_CTRL-V it goes by its own name, as in vim.
    const literal = vim.prompt !== null || (inserting && (!!vim.insertSession?.spelled || !!vim.insertSession?.ctrlGWaiting));
    const inserts = typed === '<Insert>' && commandKey && vim.mode === 'normal' && !vim.pending.operator;
    const key = literal ? unmappedModifiedKey(typed, 'literal') : inserts ? 'i' : unmappedModifiedKey(typed, commandKey ? 'command' : inserting && !vim.confirmSub ? 'insert' : 'other');
    if (vim.confirmSub) {
      answerSubstitute(this, vim.confirmSub, key);
      this.finishOneShot();
      return true;
    }
    if (vim.prompt) {
      const res = handlePromptKey(this, key, this.isKeyTyped());
      if (res.action === 'ex' && res.value !== undefined) {
        // An operator and the command it goes over are one undo step.
        const step = vim.pending.operator !== null;
        if (step) beginUndoGroup(this.view);
        try { runPrompted(this, res.value, res.measures); } finally { if (step) endUndoGroup(this.view); }
      } else if (res.action === 'search') {
        if (!res.searchMatch) {
          failHere(this, vim.options.incsearch && this.isTyped() ? columnSearched(this, res.value ?? '') : tabKept(this));
        } else {
          goToMatch(this, res.searchMatch, [vim.prompt.kind === 'search-forward' ? '/' : '?', ...(res.value ?? ''), '<CR>']);
        }
      }
      if (res.action === 'expression' && vim.prompt.use) this.useExpression(vim.prompt.use);
      if (!inserting) this.finishOneShot();
      return true;
    }

    if (inserting) {
      const out = handleInsertKey(this.view, vim, this.registers, key, this.callbacks, !this.isTyped() || this.toRead !== null);
      if (out.openExpressionPrompt) openPrompt(this.view, 'expression', '');
      if (out.types) this.typeForReader(out.types);
      if (out.left) this.finishOneShot();
      if (out.failed) this.lastCommandOk = false;
      if (out.reads) {
        const { name, way } = out.reads;
        const type = () => { const { types, failed } = typeRegister(this.view, this.registers, name, way); if (types) this.typeForReader(types); return !failed && (!types || this.lastCommandOk); };
        this.askClipboard((goOn) => this.callbacks!.onAsyncRead!({ view: this.view, regName: name, goOn }), type);
      }
      return out.handled;
    }

    const result = isVisualMode(vim.mode)
      ? handleVisualModeKey(this, key)
      : handleNormalModeKey(this, key);

    // An i_CTRL-O that a macro ended with still waits for its command.
    if (vim.insertSession?.oneShotNormal) this.finishOneShot();
    return result;
  }
}
