import {
  Annotation,
  Facet,
  StateEffect,
  StateField,
  type ChangeDesc,
  type EditorState,
  type Text,
  Transaction,
} from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { isolateHistory } from '@codemirror/commands';
import type {
  EditRecord,
  FindCharState,
  InsertSessionState,
  JumpEntry,
  LastVisualState,
  LineUndoState,
  MacroState,
  MarkPos,
  PendingState,
  SearchState,
  SubstituteConfirmState,
  VimMessage,
  VimMode,
  VimOptions,
  VimPromptState,
  VimStateSnapshot,
  VisualSize,
  VisualState,
} from './types';
import { DEFAULT_VIM_OPTIONS } from './options';
import { lineChanges, oneByOne, linesSubstituted, savedLines } from './lineChanges';
import { marksThrough, type GlobalMarks } from './globalMarks';
import { followLineUndo } from './lineUndo';
import { followEdit, followOutside, linesMoved, linesWrapped, withChange } from './marks';
import type { Joins } from './lineChanges';

export interface VimEngineState {
  mode: VimMode;
  pending: PendingState;
  visual: VisualState | null;
  lastVisual: LastVisualState | null;
  /** What `v` with a count goes by. */
  lastSize: VisualSize | null;
  /** See `areaCols`. */
  areaCols: [number, number];
  marks: Record<string, MarkPos>;
  jumplist: JumpEntry[];
  jumpIndex: number;
  /** Where the last changes were, for `g;` and `g,`; the index is the length when at none of them. */
  changelist: JumpEntry[];
  changeIndex: number;
  /** An undo step began, and none of its changes has a place of its own in the change list yet. */
  newChange: boolean;
  search: SearchState;
  lastFindChar: FindCharState | null;
  lastEdit: EditRecord | null;
  /**
   * The last `:s`: `shown` is its pattern as typed, `expanded` what it put with the text before it
   * for each `~`, `byWord` as for a search. A `:g` leaves a pattern alone, a refused `:s` a replacement.
   */
  lastSubstitute: { pattern: string; shown: string; byWord: boolean; replacement: string | null; expanded: string | null; flags: string } | null;
  macro: MacroState;
  prompt: VimPromptState | null;
  confirmSub: SubstituteConfirmState | null;
  /** While `:g` runs, the lines it still has to go to. */
  globalMarks: GlobalMarks | null;
  /** While `:keepjumps` runs: jumps, changes and the marks `'`, `.` and `^` stay. */
  keepsJumps: boolean;
  /** While `:lockmarks` runs: marks stay at their line and column, whatever the text does, and `[` and `]` are not set. */
  locksMarks: boolean;
  undoGroupDepth: number;
  undoGroupStarted: boolean;
  message: VimMessage | null;
  desiredCol: number | null;
  insertSession: InsertSessionState | null;
  /** The line at whose end i_CTRL-O stood, or the last insertion that ended behind a line since: there the caret goes behind the end again. */
  oneShotLine: number | null;
  lineUndo: LineUndoState | null;
  options: VimOptions;
  defaultColumns: number;
  defaultRows: number;
}

export function createEmptyPending(): PendingState {
  return {
    count: '',
    opCount: '',
    operator: null,
    register: null,
    keys: '',
    force: null,
    waitingFor: null,
  };
}

export function createInitialVimState(
  options?: Partial<VimOptions>,
  defaultColumns = 80,
  defaultRows = 24,
): VimEngineState {
  return {
    mode: 'normal',
    pending: createEmptyPending(),
    visual: null,
    lastVisual: null,
    lastSize: null,
    areaCols: [0, 0],
    marks: { "'": { pos: 0 }, '"': { pos: 0 } },
    jumplist: [],
    jumpIndex: 0,
    changelist: [],
    changeIndex: 0,
    newChange: false,
    search: {
      pattern: '',
      direction: 1,
      offset: { kind: 'none', delta: 0 },
      hlActive: false,
      incsearchRange: null,
    },
    lastFindChar: null,
    lastEdit: null,
    lastSubstitute: null,
    macro: {
      recordingReg: null,
      recordingKeys: [],
      lastPlayedReg: null,
      replayDepth: 0,
    },
    prompt: null,
    confirmSub: null,
    globalMarks: null,
    keepsJumps: false,
    locksMarks: false,
    undoGroupDepth: 0,
    undoGroupStarted: false,
    message: null,
    desiredCol: null,
    insertSession: null,
    oneShotLine: null,
    lineUndo: null,
    options: { ...DEFAULT_VIM_OPTIONS, ...options },
    defaultColumns,
    defaultRows,
  };
}

/** A partial update. Its `marks` join the ones there are, moved by the change beside them; null takes a mark away. */
export type VimPatch = Omit<Partial<VimEngineState>, 'marks'> & { marks?: Record<string, MarkPos | null> };

export const vimStateEffect = StateEffect.define<VimPatch>();

/** StateEffect to reset the entire VimEngineState (for wipeAll). */
export const vimResetEffect = StateEffect.define<VimEngineState>();

/** Names what a change in vim comes from, a command or typing. One of the app or a sync has none. */
export const vimTransactionAnnotation = Annotation.define<string>();

/** Whether keys go into the text in this mode. */
export const insertLike = (mode: VimEngineState['mode']): boolean => mode === 'insert' || mode === 'replace';

/** Marks text an input method only shows for now (`heldText.ts`): vim and undo know nothing of it. */
export const passing = Annotation.define<true>();

export function historyBefore(): Annotation<string> {
  return isolateHistory.of('before');
}

/** Begin a composite undo group (used by macros and `:g`/`:v`) so all nested edits undo in one `u`. */
export function beginUndoGroup(view: EditorView): void {
  const vim = view.state.field(vimStateField);
  const nextDepth = vim.undoGroupDepth + 1;
  // In the middle of an insertion it goes on with that step.
  const { insertSession: s } = vim;
  const goesOn = !!s && !s.ended && !s.oneShotNormal && s.pendingUndoBreak !== true;
  view.dispatch({
    effects: [
      vimStateEffect.of({
        undoGroupDepth: nextDepth,
        undoGroupStarted: nextDepth === 1 ? goesOn : vim.undoGroupStarted,
      }),
    ],
  });
}

/** End a composite undo group. */
export function endUndoGroup(view: EditorView): void {
  const vim = view.state.field(vimStateField);
  const nextDepth = Math.max(0, vim.undoGroupDepth - 1);
  // What is typed on after a mapping such as `dwi` belongs to its step; behind `:star` a new one begins.
  const { insertSession: s } = vim;
  const goesOn = nextDepth === 0 && vim.undoGroupStarted && !!s?.pendingUndoBreak && !s.ended && !s.typed;
  view.dispatch({
    effects: [
      vimStateEffect.of({
        undoGroupDepth: nextDepth,
        undoGroupStarted: nextDepth === 0 ? false : vim.undoGroupStarted,
        ...(goesOn ? { insertSession: { ...s, pendingUndoBreak: false } } : {}),
      }),
    ],
  });
}

/** Whether the change `tr` begins an undo step, rather than going on with the last one. */
export function beginsStep(tr: Transaction, vim: VimEngineState): boolean {
  if (tr.isUserEvent('undo') || tr.isUserEvent('redo')) return false;
  if (vim.undoGroupDepth > 0) return !vim.undoGroupStarted;
  // An indent nobody typed after goes with the step that brought it. `c` saved the lines of its block when
  // it deleted that, so what the ones below get is no step of its own either, also right behind `<C-g>u`.
  if (/^(?:insert-move|block-fill)$/.test(tr.annotation(vimTransactionAnnotation) ?? '')) return false;
  // `commitChange` said that it goes on.
  if ((!vim.insertSession || vim.insertSession.oneShotNormal) && tr.annotation(vimTransactionAnnotation) && tr.isUserEvent('input.type.compose')) return false;
  const isolated = tr.annotation(isolateHistory);
  return isolated === 'before' || isolated === 'full' || !vim.insertSession || vim.insertSession.oneShotNormal || vim.insertSession.pendingUndoBreak === true;
}

/** How a change goes into the undo history: in a running macro or `:g` it goes on with that step, whatever it asked for. */
export function historyMeta(
  state: EditorState,
  defaultIsolate: 'before' | 'after' | 'full' | 'none',
  isDocChange: boolean,
): {
  annotations: Annotation<string>[];
  effects: StateEffect<VimPatch>[];
  userEvent?: string;
} {
  const vim = state.field(vimStateField, false);
  if (vim && vim.undoGroupDepth > 0) {
    if (!isDocChange) {
      return { annotations: [], effects: [] };
    }
    if (!vim.undoGroupStarted) {
      return {
        annotations: [historyBefore()],
        effects: [vimStateEffect.of({ undoGroupStarted: true })],
      };
    }
    return {
      annotations: [],
      effects: [],
      userEvent: 'input.type.compose',
    };
  }
  return { annotations: defaultIsolate === 'none' ? [] : [isolateHistory.of(defaultIsolate)], effects: [] };
}

/** Whether only blanks before the first word of lines change. */
function onlyIndents(tr: Transaction): boolean {
  const { doc } = tr.startState;
  let only = tr.newDoc.lines === doc.lines;
  tr.changes.iterChangedRanges((from, to) => {
    const line = doc.lineAt(from);
    // A line that lost its indent was joined and broken off again.
    const lost = /^\s+\S/.test(line.text) && only && /^\S/.test(tr.newDoc.line(line.number).text);
    only &&= !lost && to <= line.to && !/\S/.test(doc.sliceString(line.from, to));
  });
  return only;
}

/** Whether the change joins the lines whose break it deletes. */
export function joinsOf(tr: Transaction): Joins {
  const name = tr.annotation(vimTransactionAnnotation);
  if (name === 'J' || name === 'gJ') return 'lines';
  if (name === 'delete-char' || name === 'change-char') return 'text';
  if (name === 'open-o') return 'below';
  if ((name === 'gq' || name === 'gw') && !onlyIndents(tr)) return 'flow';
  return (name === 'insert' || name === 'put-char') && tr.newDoc.lines !== tr.startState.doc.lines ? 'lines' : null;
}

function mapPositionThroughChanges(pos: number, changes: ChangeDesc, docLength: number): number {
  const mapped = changes.mapPos(Math.min(pos, changes.length), 1);
  return Math.max(0, Math.min(mapped, docLength));
}

export interface VimInitConfig {
  options?: Partial<VimOptions>;
}

/** Facet supplying initial Vim options to `vimStateField.create`. */
export const vimInitConfigFacet = Facet.define<VimInitConfig, VimInitConfig>({
  combine(values) {
    const mergedOptions: Partial<VimOptions> = {};
    for (const v of values) Object.assign(mergedOptions, v.options);
    return { options: mergedOptions };
  },
});

function applyPatch(doc: Text, vim: VimEngineState, { marks: set, ...patch }: VimPatch): VimEngineState {
  const next = { ...vim, ...patch };
  if (!set) return next;
  next.marks = { ...vim.marks };
  for (const [name, mark] of Object.entries(set)) {
    if (((name === '.' || name === '^') && vim.keepsJumps) || (vim.locksMarks && (name === '[' || name === ']'))) continue;
    if (mark) next.marks[name] = mark;
    else delete next.marks[name];
  }
  // The last change is where the mark `.` says it is.
  return set['.'] && !vim.keepsJumps ? { ...next, ...withChange(doc, next, set['.']) } : next;
}

/** A match along with its text; null once that is gone. */
function matchThrough<T extends { from: number; to: number }>(match: T, changes: ChangeDesc): T | null {
  const [from, to] = [changes.mapPos(Math.min(match.from, changes.length), 1), changes.mapPos(Math.min(match.to, changes.length), -1)];
  return to > from || (to === from && match.to === match.from) ? { ...match, from, to } : null;
}

/** The places an open prompt has in the text go along with an edit that is not its own, and so do those of the one it was opened from. */
function promptThrough(prompt: VimPromptState, changes: ChangeDesc): VimPromptState {
  const { begins, at, match, outer } = prompt;
  if (begins === undefined && at === undefined && !match && !outer) return prompt;
  const through = (pos: number | undefined) => (pos === undefined ? undefined : changes.mapPos(Math.min(Math.max(0, pos), changes.length), 1));
  return {
    ...prompt,
    begins: through(begins),
    at: through(at),
    match: (match && matchThrough(match, changes)) ?? undefined,
    outer: outer && promptThrough(outer, changes),
  };
}

export const vimStateField = StateField.define<VimEngineState>({
  create(state) {
    return createInitialVimState(state.facet(vimInitConfigFacet).options);
  },
  update(value, tr) {
    if (tr.annotation(passing)) return value;
    let next = value;

    const undone = tr.isUserEvent('undo') || tr.isUserEvent('redo');
    const saved = tr.annotation(savedLines);
    const keeps = !!saved?.length;
    const outside = tr.annotation(vimTransactionAnnotation) === undefined && tr.annotation(Transaction.addToHistory) === false;
    if ((tr.docChanged || keeps) && !outside && beginsStep(tr, value)) next = { ...next, newChange: true };
    // An undo writes the lines of its step anew also where they come out as they were.
    if (tr.docChanged || (undone && keeps) || saved?.some(({ countA, countB, loses }) => countA !== countB || loses !== undefined)) {
      const docLen = tr.newDoc.length;
      const ann = tr.annotation(vimTransactionAnnotation);
      const { doc } = tr.startState;
      let mappedVisual = next.visual;
      if (mappedVisual) {
        mappedVisual = {
          ...mappedVisual,
          anchor: mapPositionThroughChanges(mappedVisual.anchor, tr.changes, docLen),
          head: mapPositionThroughChanges(mappedVisual.head, tr.changes, docLen),
        };
      }
      const forMarks = saved?.filter(({ only }) => only !== 'undo');
      const cancelConfirm = next.confirmSub !== null && !ann?.startsWith('substitute');
      next = {
        ...next,
        ...(outside ? followOutside(next, doc, tr.newDoc, tr.changes) : followEdit(next, doc, tr.newDoc, tr.changes, { joins: joinsOf(tr), moved: tr.annotation(linesMoved), wrapped: tr.annotation(linesWrapped), saved, counted: saved && /^substitute(-confirm)?$/.test(ann ?? '') ? linesSubstituted(saved, ann !== 'substitute') : null })),
        lineUndo: undone ? next.lineUndo : ann === undefined ? null : followLineUndo(next, tr, ann),
        visual: mappedVisual,
        globalMarks: next.globalMarks && marksThrough(next.globalMarks, doc, tr.newDoc, tr.changes, { anew: undone, substituted: ann === 'substitute' ? tr.newDoc : undefined, saved: forMarks?.length ? forMarks : oneByOne(lineChanges(doc, tr.newDoc, tr.changes, joinsOf(tr))) }),
        prompt: next.prompt && promptThrough(next.prompt, tr.changes),
        ...(next.search.incsearchRange ? { search: { ...next.search, incsearchRange: matchThrough(next.search.incsearchRange, tr.changes) } } : {}),
        ...(cancelConfirm
          ? {
              confirmSub: null,
              prompt: next.prompt?.kind === 'confirm' ? null : next.prompt,
              search: { ...next.search, incsearchRange: null },
            }
          : {}),
      };
    } else if (keeps) {
      next = { ...next, lineUndo: followLineUndo(next, tr, tr.annotation(vimTransactionAnnotation) ?? '') };
    }

    for (const eff of tr.effects) {
      if (eff.is(vimResetEffect)) {
        next = eff.value;
      } else if (eff.is(vimStateEffect)) {
        next = applyPatch(tr.newDoc, next, eff.value);
      }
    }

    // The wanted column holds only until something else moves the caret: a click, typing.
    const moved = tr.docChanged ? tr.annotation(Transaction.addToHistory) !== false : tr.newSelection.main.head !== tr.startState.selection.main.head;
    if (moved && next.desiredCol !== null && !tr.effects.some((e) => e.is(vimResetEffect) || (e.is(vimStateEffect) && 'desiredCol' in e.value))) {
      next = { ...next, desiredCol: null };
    }

    const session = next.insertSession;
    const old = value.insertSession;
    if (session && old && tr.docChanged) {
      // The insertion's start keeps its column, and so does an earlier one <C-w> stops at, unless text before it goes.
      const was = tr.startState.doc.lineAt(Math.min(old.startPos, tr.changes.length));
      const line = tr.newDoc.lineAt(tr.changes.mapPos(was.from, -1));
      const col = session.startPos === old.startPos && session.startCol === old.startCol ? old.startCol ?? old.startPos - was.from : null;
      const startPos = col === null ? session.startPos : Math.min(line.from + col, line.to);
      const startCol = col === null ? session.startCol : line.from + col > line.to ? col : undefined;
      const stopPos = old.stopPos !== undefined && session.stopPos === old.stopPos ? stopAfter(tr, old.stopPos) : session.stopPos;
      if (startPos !== session.startPos || startCol !== session.startCol || stopPos !== session.stopPos) next = { ...next, insertSession: { ...session, startPos, startCol, stopPos } };
    }
    // In a block insert what the app writes elsewhere would count as typed, and go into the other lines.
    if (next.insertSession?.blockInsert && !undone && !outside && writesElsewhere(tr)) next = { ...next, insertSession: { ...next.insertSession, blockInsert: null } };
    // Only a contiguous Replace edit updates the restoration stack itself.
    if (session?.replaceSnapshots.length && session.replaceSnapshots === value.insertSession?.replaceSnapshots
      && (tr.docChanged || (tr.selection && !tr.selection.eq(tr.startState.selection)))) {
      next = { ...next, insertSession: { ...next.insertSession!, replaceSnapshots: [] } };
    }
    return next;
  },
});

/** An edit that is neither vim's own nor typed, away from the caret: a drop, a text that the app replaces. */
function writesElsewhere(tr: Transaction): boolean {
  if (!tr.docChanged || tr.annotation(vimTransactionAnnotation) !== undefined || tr.isUserEvent('input.type')) return false;
  const { from, to } = tr.startState.selection.main;
  let hit = false;
  tr.changes.iterChangedRanges((a, b) => { if (b < from || a > to) hit = true; }, true);
  return hit;
}

function stopAfter(tr: Transaction, stop: number): number {
  const was = tr.startState.doc.lineAt(Math.min(stop, tr.changes.length));
  const line = tr.newDoc.lineAt(tr.changes.mapPos(was.from, -1));
  return Math.min(tr.changes.mapPos(Math.min(stop, tr.changes.length), -1), line.from + stop - was.from, line.to);
}

/** Build a public read-only snapshot of Vim state for host UI statuslines. */
export function buildSnapshot(state: EditorState, pendingMappingKeys = ''): VimStateSnapshot {
  const vim = state.field(vimStateField);
  return {
    mode: vim.mode,
    oneShotNormal: vim.insertSession?.oneShotNormal === true,
    pendingKeys: vim.pending.keys,
    pendingMappingKeys,
    pendingCount: vim.pending.count,
    pendingOperator: vim.pending.operator,
    pendingRegister: vim.pending.register,
    hasPendingWaiting: vim.pending.waitingFor !== null,
    recordingReg: vim.macro.recordingReg,
    prompt: vim.prompt ? { ...vim.prompt } : null,
    confirmActive: vim.confirmSub !== null,
    message: vim.message ? { ...vim.message } : null,
    visual: vim.visual ? { ...vim.visual } : null,
    searchPattern: vim.search.pattern,
    hlsearch: vim.search.hlActive && vim.options.hlsearch,
    options: { ...vim.options },
  };
}
