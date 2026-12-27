import { ChangeSet, EditorSelection, Transaction, type ChangeSpec, type Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { RegisterBank } from './registers';
import { historyBefore, historyMeta, vimStateEffect, vimStateField, vimTransactionAnnotation, type VimPatch } from './state';
import type { EditRecord, InsertSessionState, MarkPos } from './types';
import { linesFrom, savedLines, type SavedLines } from './lineChanges';
import { linesWrapped, type LinesWrapped } from './marks';
import type { LineBreak } from './wrapTyped';

/**
 * One insertion, as vim counts it (edit.c): what `.` types again, one undo step
 * however long it takes, and where `<C-w>` and `<C-u>` stop. An arrow key, a
 * click or i_CTRL-O ends it, and the next edit begins a new one.
 */
export function newInsertSession(pos: number, over: Partial<InsertSessionState>): InsertSessionState {
  return {
    startPos: pos,
    insertedKeys: [],
    insertedText: '',
    repeatCount: 1,
    autoIndentLine: null,
    autoIndentUntouched: false,
    isReplace: false,
    replaceSnapshots: [],
    oneShotNormal: false,
    ctrlRWaiting: false,
    spelled: null,
    blockInsert: null,
    originKeys: ['i'],
    originCount: null,
    originRegister: null,
    ...over,
  };
}

/** What `.` does after this insertion. */
export function insertionRecord(session: InsertSessionState): EditRecord {
  // `gr` is over with its one character: an `<Esc>` more would end the insertion that i_CTRL-O left.
  const end = session.originKeys.join('') === 'gr' ? [] : ['<Esc>'];
  return { keys: [...session.originKeys, ...session.insertedKeys, ...end], count: session.originCount, register: session.originRegister, ...(session.originArea ? { area: session.originArea } : {}) };
}

/** Whether leaving now makes this insertion the last one: not when the caret moved since, nor when nothing came of a new one. */
export function recorded(session: InsertSessionState): boolean {
  return !session.ended && (!session.typed || session.insertedKeys.length > 0);
}

/** The autoindent nobody typed after, to take out when the caret leaves it. */
export function untouchedIndent(doc: Text, session: InsertSessionState): { from: number; to: number } | null {
  if (!session.autoIndentUntouched || session.autoIndentLine === null) return null;
  const line = doc.line(Math.min(doc.lines, session.autoIndentLine));
  return /^[ \t]+$/.test(line.text) ? { from: line.from, to: line.to } : null;
}

/** Moves the caret within insert mode, which ends the insertion made so far (vim's `start_arrow`). */
export function moveInInsert(
  view: EditorView,
  registers: RegisterBank,
  session: InsertSessionState,
  /** `head` left out: the caret was moved already, from `end`. */
  move: { head?: number; desiredCol?: number | null; end?: number },
  vimPatch: VimPatch = {},
  sessionPatch: Partial<InsertSessionState> = {},
): void {
  const { doc } = view.state;
  const patch: VimPatch = { ...vimPatch };
  if ('desiredCol' in move) patch.desiredCol = move.desiredCol ?? null;
  const { main } = view.state.selection;
  const end = move.end ?? main.head;
  const sameLine = doc.lineAt(end).number === doc.lineAt(move.head ?? main.head).number;
  let changes: { from: number; to: number } | undefined;
  if (recorded(session)) {
    registers.setLastInsert(session.insertedText, session.insertedKeys);
    patch.lastEdit = insertionRecord(session);
    if (!sameLine || sessionPatch.oneShotNormal) changes = untouchedIndent(doc, session) ?? undefined;
    // The indent that goes takes the marks on it to its start, but `[` keeps its column, and for a move `]` too.
    const set = view.state.changes(changes ?? []);
    const at = (mark: MarkPos): MarkPos => ({ ...mark, pos: set.mapPos(mark.pos) });
    const given = Object.entries(patch.marks ?? {}).map(([name, mark]) => [name, mark && at(mark)] as const);
    const col = changes && !sessionPatch.oneShotNormal ? end - doc.lineAt(end).from : undefined;
    if (changes && sessionPatch.oneShotNormal && session.repeatCount > 1) patch.desiredCol = null;
    const start = Math.min(session.startPos, doc.length);
    patch.marks = { '[': at({ pos: start, col: session.startCol ?? (changes ? start - doc.lineAt(start).from : undefined) }), ']': at({ pos: end, col }), ...Object.fromEntries(given) };
  }
  const head = move.head === undefined || (move.head === main.head && main.empty) ? null : move.head;
  view.dispatch({
    changes,
    selection: head === null ? undefined : EditorSelection.cursor(changes ? view.state.changes(changes).mapPos(head) : head),
    annotations: [vimTransactionAnnotation.of('insert-move'), savedLines.of([])],
    effects: vimStateEffect.of({
      ...patch,
      insertSession: {
        ...session,
        ended: true,
        typed: session.typed || (!session.ended && session.insertedKeys.length > 0),
        repeatCount: 1,
        autoIndentLine: null,
        autoIndentUntouched: false,
        autoIndentCol: undefined,
        replaceSnapshots: [],
        desiredCol: undefined,
        firstStop: undefined,
        ...sessionPatch,
      },
    }),
  });
}

/** The column of the insertion's start, which stays when its line gets shorter. */
const startColumn = (session: InsertSessionState, doc: Text) => {
  const start = Math.min(session.startPos, doc.length);
  return session.startCol ?? start - doc.lineAt(start).from;
};

/** Where `<C-w>` and `<C-u>` stop, or null while the line does not reach that far. */
export function stopOf(session: InsertSessionState): number | null {
  if (session.firstStop !== undefined) return session.firstStop;
  if (session.stopPos !== undefined) return session.stopPos;
  return session.startCol === undefined ? session.startPos : null;
}

/** The block of an insertion that now begins at column `col` of that line. */
export const blockFrom = (block: InsertSessionState['blockInsert'], line: number, col: number): InsertSessionState['blockInsert'] =>
  block && !block.held ? { ...block, at: { line, col } } : block;

/** The insertion once an edit at `pos` begins it, left of where it was to: an arrow behind `<C-g>U` went there. */
export function beginEarlier(session: InsertSessionState, doc: Text, pos: number): InsertSessionState {
  if (pos >= session.startPos || (session.edited && !session.pendingUndoBreak)) return session;
  const { number, from } = doc.lineAt(pos);
  return { ...session, startPos: pos, startCol: undefined, blockInsert: blockFrom(session.blockInsert, number, pos - from) };
}

/** The insertion an edit at `pos` belongs to: a new one where the caret moved since the last (vim's `stop_arrow`). */
export function resumeInsertion(session: InsertSessionState, doc: Text, pos: number): InsertSessionState {
  if (!session.ended) return session;
  const col = (at: number) => at - doc.lineAt(Math.min(at, doc.length)).from;
  // `<C-w>` goes on stopping at the first insertion's start once the caret went right of it.
  const { stopPos: kept } = session;
  const right = !!session.typed && col(pos) > (kept === undefined ? startColumn(session, doc) : col(kept));
  const stop = stopOf(session);
  const { blockInsert: block } = session;
  const held = !!block && (block.held || (!!session.typed && col(pos) > block.at.col));
  return {
    ...session,
    startCol: undefined,
    blockInsert: block && { ...block, held, at: held ? block.at : { line: doc.lineAt(pos).number, col: col(pos) } },
    ended: false,
    edited: false,
    typed: true,
    stopPos: kept ?? (right ? stop ?? doc.lineAt(session.startPos).to : undefined),
    firstStop: stop ?? undefined,
    startPos: pos,
    lineCount: doc.lines,
    insertedKeys: [],
    insertedText: '',
    run: undefined,
    originKeys: ['i'],
    originCount: null,
    originRegister: null,
    originArea: undefined,
    pendingUndoBreak: true,
  };
}

type InsertEdit = Parameters<typeof insertEdit>[2];

/** An insertion with its line breaks made in the same change. */
function broken(view: EditorView, session: InsertSessionState, edit: InsertEdit, breaks: readonly LineBreak[]): InsertEdit {
  const typed = view.state.changes(edit.changes);
  const more = ChangeSet.of(breaks, typed.newLength);
  const on = (pos: number) => more.mapPos(pos, 1);
  const { doc } = view.state;
  const { number, from } = doc.lineAt(view.state.selection.main.from);
  const next = { ...session, ...edit.session };
  return {
    ...edit,
    breaks: undefined,
    ...(typed.apply(doc).lines === doc.lines ? { wrapped: { line: number, breaks: breaks.map((one) => ({ to: one.to - from, indent: one.insert.length - 1 })) } } : {}),
    changes: typed.compose(more),
    head: on(edit.head),
    mark: on(typeof edit.mark === 'number' ? edit.mark : edit.head),
    session: {
      ...edit.session,
      run: next.run && { from: on(next.run.from), to: on(next.run.to) },
      replaceSnapshots: givenBack(next, typed.apply(doc), breaks, more),
    },
  };
}

/**
 * What replace mode gives back once its line is broken: a break gives the blanks it took the place of,
 * which are then as if they had been there. Where the word behind it was there before, it gives nothing.
 */
function givenBack({ replaceSnapshots, isReplace, startPos }: InsertSessionState, doc: Text, breaks: readonly LineBreak[], more: ChangeSet): InsertSessionState['replaceSnapshots'] {
  const found: InsertSessionState['replaceSnapshots'] = [];
  let left = replaceSnapshots;
  const take = (until: number) => {
    found.push(...left.filter((one) => one.end <= until).map((one) => ({ ...one, pos: more.mapPos(one.pos, 1), end: more.mapPos(one.end, -1) })));
    left = left.filter((one) => one.end > until);
  };
  for (const { from, to, insert } of breaks) {
    take(from);
    left = left.filter((one) => one.end > to);
    if (!isReplace || startPos > to) continue;
    const at = more.mapPos(from, -1);
    found.push({ pos: at, end: at + 1, oldChar: doc.sliceString(from, to) });
    for (let i = 1; i < insert.length; i++) found.push({ pos: at + i, end: at + i + 1, oldChar: '' });
  }
  take(Infinity);
  return found;
}

/** The one way insert mode changes the text: recorded for `.`, and part of the insertion's undo step. */
export function insertEdit(
  view: EditorView,
  given: InsertSessionState,
  edit: {
    changes?: ChangeSpec;
    head: number;
    key: string | readonly string[];
    session?: Partial<InsertSessionState>;
    /** The mark `.`, when it is not where the change begins. */
    mark?: number | MarkPos;
    /** The lines kept for undo, when they are not the one the insertion is on. */
    lines?: readonly SavedLines[];
    /** What 'textwidth' breaks once the change is made: all the places given move with it. */
    breaks?: readonly LineBreak[];
    wrapped?: LinesWrapped;
    /** `<C-g>U` before an arrow, which only moves the caret: the line is kept for undo by what is typed next, and no step begins. */
    moves?: true;
  },
): void {
  if (edit.breaks) return insertEdit(view, given, broken(view, given, edit, edit.breaks));
  const changed = !!edit.changes && !view.state.changes(edit.changes).empty;
  // The first key keeps the line for undo, also when it changes nothing; later ones that only move stay out of it.
  const first = !edit.moves && (given.pendingUndoBreak || !given.edited);
  const session = edit.moves ? given : beginEarlier(given, view.state.doc, view.state.selection.main.head);
  // The state follows the start of a new insertion through the change only once it knows of it.
  if (session !== given || (view.state.field(vimStateField).insertSession?.ended && !session.ended)) view.dispatch({ effects: vimStateEffect.of({ insertSession: session }) });
  const kept = [...(first && (!changed || edit.lines) ? [linesFrom(view.state.doc.lineAt(view.state.selection.main.head).number)] : []), ...(edit.lines ?? [])];
  const inGroup = view.state.field(vimStateField).undoGroupDepth > 0;
  const hm = first && session.pendingUndoBreak && !inGroup
    ? { annotations: [historyBefore()], effects: [], userEvent: undefined }
    : historyMeta(view.state, 'none', !edit.moves);
  view.dispatch({
    changes: edit.changes,
    selection: EditorSelection.cursor(edit.head),
    userEvent: hm.userEvent ?? 'input.type',
    annotations: [vimTransactionAnnotation.of('insert'), ...(edit.wrapped ? [linesWrapped.of(edit.wrapped)] : []), ...(changed || kept.length > 0 ? hm.annotations : [Transaction.addToHistory.of(false)]), ...(kept.length > 0 ? [savedLines.of(kept.map((one) => ({ ...one, only: 'undo' })))] : [])],
    scrollIntoView: true,
    effects: [
      ...hm.effects,
      vimStateEffect.of({
        ...(edit.mark === undefined ? {} : { marks: { '.': typeof edit.mark === 'number' ? { pos: edit.mark } : edit.mark } }),
        insertSession: {
          ...session,
          ...(edit.moves ? {} : { pendingUndoBreak: false, edited: true }),
          autoIndentUntouched: false,
          keepsUndo: false,
          firstStop: undefined,
          copied: undefined,
          run: undefined,
          insertedKeys: [...session.insertedKeys, ...(typeof edit.key === 'string' ? [edit.key] : edit.key)],
          ...edit.session,
        },
      }),
    ],
  });
}
